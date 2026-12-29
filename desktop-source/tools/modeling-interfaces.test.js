'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const kernel = path.resolve(__dirname, '../vendor/kernel-src');
const { runModelingPostRun } = require(path.join(kernel, 'src/services/modeling-v3/local-validation'));
const { assessGeneralCapabilities } = require(path.join(kernel, 'src/services/modeling-v3/general-capability'));
const { buildCapabilityContinuationPrompt } = require(path.join(kernel, 'src/services/modeling-v3/completion-gate'));
const { auditValidationCases } = require(path.join(kernel, 'src/services/modeling-v3/validation-audit'));

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'averis-interface-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  function write(file, data) {
    const name = path.join(root, file);
    fs.mkdirSync(path.dirname(name), { recursive: true });
    fs.writeFileSync(name, typeof data === 'string' ? data : JSON.stringify(data));
    return name;
  }
  function run(module, payload) {
    const python = 'import sys,json; from ' + module + '; print(json.dumps(validate(json.load(sys.stdin))))';
    return JSON.parse(execFileSync(process.env.PYTHON || 'python', ['-B', '-X', 'utf8', '-c', python], {
      cwd: path.join(kernel, 'assets/modeling'),
      input: JSON.stringify({ ...payload, workspace: root }), encoding: 'utf8',
    }));
  }
  const validate = cases => run('validate_results import validate_cases as validate', { cases });
  const paper = payload => run('paper_consistency import validate as check; validate=lambda p:check(p,p["workspace"])', payload);
  return { root, write, validate, paper };
}

test('accept legacy and current source locators without guessing ambiguous rows or cases', t => {
  const { write, validate } = fixture(t);
  write('observed.csv', 'site,flow\ns,4\ns,5\n');
  write('data.json', { 'a/b': [{ x: 4 }], k: 5 });
  const actual = { source: 'observed.csv', pointer: '0.flow' };
  const reference = { source: 'data.json', pointer: '/a~1b/0/x' };
  const report = validate([
    { id: 'a', type: 'source_comparison', actual, reference },
    { id: 'b', source_comparison: { actual: { ...actual, pointer: '1.flow' }, reference: { ...reference, pointer: 'k' } } },
    { id: 'c', type: 'source_comparison', actual: { source: 'observed.csv', filter: { site: 's' }, column: 'flow' }, reference },
    { id: 'd', type: 'source_comparison', actual: { ...actual, pointer: '9.flow' }, reference },
    { id: 'e', type: 'source_comparison', actual: { ...actual, source: '../outside.csv' }, reference },
    { id: 'f', type: 'source_comparison', actual: reference, reference },
  ]);
  assert.deepEqual(report.results.map(x => x.status), ['PASS', 'PASS', 'UNKNOWN', 'UNKNOWN', 'UNKNOWN', 'UNKNOWN']);
  assert.equal(validate([{ id: 's', type: 'file_exists', path: 'data.json' }]).verifiedCaseCount, 0);
});

test('decision examples must include both outcomes and expose a false positive', t => {
  const { write, validate } = fixture(t);
  const examples = [{ expected: true, actual: true }, { expected: false, actual: true }];
  const check = rows => {
    write('cases.json', { rows });
    return validate([{ id: 'test', type: 'decision_examples', source: 'cases.json', pointer: 'rows' }]).results[0];
  };
  assert.equal(check(examples).status, 'FAIL');
  assert.equal(check(examples.slice(0, 1)).status, 'UNKNOWN');
  assert.equal(check([]).status, 'UNKNOWN');
  examples[1].actual = false;
  assert.equal(check(examples).status, 'PASS');
});

test('an independent validation case needs auditable implementation, algorithm and input provenance', () => {
  const base = {
    id: 'independent-check',
    type: 'source_comparison',
    status: 'PASS',
    checks: ['value'],
    validation: {
      independentImplementation: true,
      solverProgramId: 'solver-main-v1',
      validationProgramId: 'validator-independent-v1',
      solverProgramHash: 'a'.repeat(64),
      validationProgramHash: 'b'.repeat(64),
      solverAlgorithmId: 'graph-main-v2',
      algorithmId: 'graph-reference-v1',
      inputProvenance: {
        origin: 'provided-dataset',
        source: '题目/附件.xlsx',
        sha256: 'c'.repeat(64),
      },
    },
  };
  const independent = auditValidationCases([base]);
  assert.equal(independent.status, 'PASS');
  assert.equal(independent.highestLevel, 'V2');
  assert.equal(independent.independentCaseCount, 1);

  const filenameOnly = auditValidationCases([{
    ...base,
    validation: undefined,
    provenancePath: '求解/问题一/结果/独立复核.json',
  }]);
  assert.equal(filenameOnly.status, 'REVIEW_REQUIRED');
  assert.equal(filenameOnly.highestLevel, 'V1');
  assert.equal(filenameOnly.independentCaseCount, 0);
  assert.ok(filenameOnly.cases[0].reasons.includes('INDEPENDENT_VALIDATION_NOT_ESTABLISHED'));
});

test('real post-run preserves duplicates, isolates structural cases and identifies malformed cases in repair prompts', async t => {
  const { root, write } = fixture(t);
  const dir = '求解/问题一/结果/';
  write('data.json', { x: 5 });
  const item = { id: 'dup', type: 'strict_threshold', source: 'data.json', pointer: 'x', threshold: 6, relation: 'lt' };
  write(dir + 'validation-input.json', { cases: [
    item, { ...item, threshold: 7 }, { id: 'only-meta', validation: { level: 'V2' } },
    { id: 'structure', type: 'file_exists', path: 'data.json' },
  ] });
  await runModelingPostRun(root, null, { finalize: false, contractVersion: 1 });
  const report = JSON.parse(fs.readFileSync(path.join(root, dir, 'validation-report.json')));
  assert.equal(report.declaredCaseCount, 4);
  assert.equal(report.caseContract.duplicateIdCount, 1);
  assert.equal(report.structuralCaseCount, 1);
  assert.equal(report.verifiedCaseCount, 0);
  assert.equal(report.validationAudit.status, 'FAIL');
  const prompt = buildCapabilityContinuationPrompt(assessGeneralCapabilities(root, { enforce: true }));
  assert.match(prompt, /only-meta.*MISSING_CASE_TYPE/);
  assert.match(prompt, /dup.*DUPLICATE_CASE_ID/);
});

test('numeric bindings respect percent units, sequence order, multiplicity and repeated claims', t => {
  const { write, paper } = fixture(t);
  const source = 'metrics.json';
  write(source, { p: [0.002, 0.002, 0.8], n: 17 });
  const values = [{ key: 'p', source, pointer: '/p', value: [0.002, 0.002, 0.8] },
    { key: 'n', source, pointer: 'n', value: 17, anchors: ['重复次数为'] }];
  const check = paperText => paper({ values, paperText }).results.map(x => x.status);
  assert.deepEqual(check('0.20%、0.20%、80%，重复次数为17。'), ['PASS', 'PASS']);
  assert.deepEqual(check('0.20%、80%，重复次数为17。重复次数为45。'), ['FAIL', 'FAIL']);
  assert.deepEqual(check('80%、0.20%、0.20%，其他值17。'), ['FAIL', 'FAIL']);
  assert.deepEqual(check('0.002%、0.002%、0.8%，重复次数为17。'), ['FAIL', 'PASS']);
});

test('figure checks detect old data even after an image is touched', t => {
  const { write, paper } = fixture(t);
  const source = '求解/问题五/结果/summary.json';
  const image = '求解/问题五/图片/chart.png';
  write(source, { value: 32 });
  write(image, 'image');
  write('论文/论文.tex', '\\includegraphics{../' + image + '}');
  const result = paper({ paperText: '32', figures: [{ path: image, sources: [{ source, sha256: '0'.repeat(64) }] }] });
  assert.ok(result.results.some(r => r.status === 'FAIL' && r.errors.includes('source_hash_mismatch')));
});

test('legacy check tables flag outdated counts and unanimous claims for the affected row only', t => {
  const { write, paper } = fixture(t);
  const summary = '求解/问题六/结果/summary.json';
  write(summary, { n: 2, results: [{ accepted: true }, { accepted: false }], metrics: { curve: [{ probability: 0.4 }, { probability: 0.8 }] } });
  write('求解/问题六/结果/rates.csv', 'group,trials\na,12\nb,12\n');
  const run = row => {
    write('论文/论文.tex', '\\begin{tabular}{lll}\n问题六 & ' + row + ' & 统计 \\\\\n\\end{tabular}');
    return paper({ paperText: '2', values: [{ key: 'n', value: 2, source: summary, pointer: 'n' }] })
      .results.filter(x => x.id.startsWith('table:'));
  };
  const reports = run('2组均未达标，5档，每档30次');
  assert.equal(reports.length, 1);
  assert.match(reports[0].errors.join(' '), /accepted.*5.*2.*30.*12/);
  assert.deepEqual(run('2组有1组达标，2档，每档12次'), []);
});

test('a malformed input cannot interrupt post-run of other questions', async t => {
  const { root, write } = fixture(t);
  write('求解/问题一/结果/validation-input.json', 'null');
  write('求解/问题二/结果/validation-input.json', { cases: [
    { id: 'range', type: 'strict_threshold', value: 3, relation: 'lt', threshold: 4 },
  ] });
  const { validation } = await runModelingPostRun(root, null, { finalize: false, contractVersion: 1 });
  assert.equal(validation.executedMathematicalCaseCount, 1);
  assert.equal(validation.questions.find(item => item.question === '问题一').status, 'UNKNOWN');
});

test('a threshold needs an explicit direction even if its case name suggests one', t => {
  const { validate } = fixture(t);
  const base = { type: 'strict_threshold', value: 4, threshold: 5 };
  const report = validate([
    { ...base, id: 'above' },
    { ...base, id: 'lower', relation: 'gt' },
    { ...base, id: 'upper', relation: 'lt' },
    { ...base, id: 'near', relation: 'lt', errorBound: 1 },
  ]);
  assert.deepEqual(report.results.map(item => item.status), ['UNKNOWN', 'FAIL', 'PASS', 'REVIEW_REQUIRED']);
  assert.match(report.results[0].errors.join(' '), /MISSING_THRESHOLD_RELATION/);
  assert.equal(report.executedMathematicalCaseCount, 3);
  assert.equal(report.results[1].details.margin, -1);
  assert.equal(report.results[2].details.margin, 1);
});

test('aliases of a single observation cannot serve as an independent comparison', t => {
  const { write, validate } = fixture(t);
  write('data.csv', 'site,value\nalpha,4\nbeta,4\n');
  write('data.json', { values: [{ id: 'a', value: 4 }], 'values.0.value': 4 });
  function compare(id, source, actual, reference) {
    return { id, type: 'source_comparison', actual: { source, ...actual }, reference: { source, ...reference } };
  }
  const report = validate([
    compare('csv', 'data.csv', { pointer: '0.value' }, { filter: { site: 'alpha' }, column: 'value' }),
    compare('json', 'data.json', { pointer: 'values.a.value' }, { pointer: '/values/0/value' }),
    compare('extra', 'data.json', { pointer: 'values.0.value' }, { pointer: '/values/0/value', row: 2 }),
    compare('other', 'data.csv', { pointer: '0.value' }, { pointer: '1.value' }),
    compare('other-key', 'data.json', { pointer: 'values.0.value' }, { pointer: '/values.0.value' }),
  ]);
  assert.deepEqual(report.results.map(item => item.status), ['UNKNOWN', 'UNKNOWN', 'UNKNOWN', 'PASS', 'PASS']);
});

test('only bibliographic identity can move to human review, with checked numbers and actual citations', t => {
  const { root, write } = fixture(t);
  const input = { values: [{ key: 'p', source: 'data.json', pointer: 'p', value: 2 }] };
  write('论文/论文.pdf', 'test-only');
  write('论文/paper-consistency-input.json', input);
  write('论文/paper-quality-report.json', {
    status: 'REVIEW_REQUIRED', claimAudit: { status: 'PASS' },
    findings: [{ reason: 'REFERENCE_NOT_INDEPENDENTLY_VERIFIED' }],
  });
  const numerical = { id: 'value:p', status: 'PASS', checks: ['value:p'] };
  const reference = { id: 'reference:book', status: 'REVIEW_REQUIRED', checks: [] };
  function assess(uncitedReferences, results) {
    write('论文/paper-consistency-report.json', {
      status: 'REVIEW_REQUIRED', executedCaseCount: 1, verifiedCaseCount: 1,
      layout: { references: 1, uncitedReferences }, results,
    });
    const report = assessGeneralCapabilities(root, { enforce: true });
    const trace = item => item.capabilityId === 'paper_traceability';
    return [report.repairableGaps.some(trace), report.humanReviewGaps.some(trace)];
  }
  assert.deepEqual(assess([], [numerical, reference]), [false, true]);
  assert.deepEqual(assess(['book'], [numerical, reference]), [true, false]);
  assert.deepEqual(assess([], [numerical, reference, { id: 'table:4', status: 'REVIEW_REQUIRED' }]), [true, false]);
  assert.deepEqual(assess([], [reference, { id: 'active_tex_includes', status: 'PASS' }]), [true, false]);
});

test('bibliography objects match actual citation keys and never count nocite as a mention', t => {
  const { write, paper } = fixture(t);
  write('论文/论文.tex', '\\cite{alpha}\\nocite{beta}\n\\bibitem{alpha} Paper A 2020\n\\bibitem{beta} Paper B 2022');
  const report = paper({ paperText: 'Paper A 2020\nPaper B 2022', citations: [
    { key: 'alpha', title: 'Paper A' }, { key: 'beta', title: 'Paper B' },
    { key: 'gamma', title: 'Paper A' }, { key: 'alpha', title: 'Another title' }, 'Paper A',
  ] });
  const matches = report.results.filter(r => r.id.startsWith('citation:'));
  assert.deepEqual(matches.map(r => r.status), ['PASS', 'FAIL', 'FAIL', 'FAIL', 'PASS']);
  assert.match(matches[1].errors.join(' '), /citation_not_in_text/);
});
