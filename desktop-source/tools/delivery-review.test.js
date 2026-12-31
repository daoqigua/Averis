'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const kernel = path.resolve(__dirname, '../vendor/kernel-src/src');
const { create } = require(path.join(kernel, 'core/workspace'));
const { auditClaims } = require(path.join(kernel, 'services/modeling-v3/paper-quality'));
const { assessGeneralCapabilities } = require(path.join(kernel, 'services/modeling-v3/general-capability'));
const { buildCapabilityContinuationPrompt, canHandOffScientificReview } =
  require(path.join(kernel, 'services/modeling-v3/completion-gate'));

const { competitionFromTitle, paperPolicy, paperIssues, modelIssues } =
  require(path.join(kernel, 'services/modeling-v3/delivery-review'));

function workspace(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'averis-delivery-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('exit cannot erase an error, completion, or request for materials', t => {
  const dir = workspace(t);
  const ws = create(dir, 'projects');
  for (const status of ['completed', 'error', 'waiting_material', 'waiting_user', 'stopped']) {
    const state = { status, runCompletedAt: '2026-01-01', errorMessage: 'cause', durationMs: 30 };
    ws.readWsState = () => state;
    ws.writeWsState = (_, patch) => Object.assign(state, patch);
    ws.markTaskStopped(dir);
    assert.deepEqual(state, { status, runCompletedAt: '2026-01-01', errorMessage: 'cause', durationMs: 30 });
  }
  const active = { status: 'running' };
  ws.readWsState = () => active;
  ws.writeWsState = (_, patch) => Object.assign(active, patch);
  ws.markTaskStopped(dir);
  assert.equal(active.status, 'stopped');
});

test('a negated claim does not hide a strong claim in the next clause', () => {
  const limited = auditClaims('不能证明全局最优。减少投入不必然提高收益。');
  assert.equal(limited.findings.length, 0);
  const strong = auditClaims('不能证明模型稳定，但方案必然成功。');
  assert.equal(strong.findings.length, 1);
});

test('a dimension mismatch reaches the real repair prompt with both values', t => {
  const mismatch = { question: '问题五', status: 'FAIL', reason: 'MODEL_DIMENSION_MISMATCH',
    mismatches: [{ field: 'constraintCount', declared: 7, observed: 3 }] };
  const report = assessGeneralCapabilities(workspace(t), {
    enforce: true, modelingCore: { dimensions: { status: 'FAIL', problems: [mismatch] } },
  });
  const prompt = buildCapabilityContinuationPrompt(report);
  assert.match(prompt, /问题五.*constraintCount.*7.*3/);
  assert.ok(report.repairableGaps.some(gap => gap.reason === 'MODEL_DIMENSION_MISMATCH'));
  assert.equal(report.completionEligible, false);
});

test('a complete draft can have residual method and scientific reviews, never hard failures', () => {
  const report = { capabilities: [
    { id: 'validation_integrity', evidence: { questions: [{ status: 'REVIEW_REQUIRED', caseExecutionStatus: 'PASS' }] } },
    { id: 'method_contract', evidence: { dispatch: [{ status: 'READY', reasons: ['ESTIMATED_PARAMETER_WITHOUT_SENSITIVITY:n'] }] } },
    { id: 'paper_traceability', evidence: { consistencyStatus: 'PASS', numericBindingCount: 3, executedCaseCount: 4, paperQualityStatus: 'REVIEW_REQUIRED' } },
  ] };
  const gaps = report.capabilities.map(c => ({ capabilityId: c.id, status: 'REVIEW_REQUIRED' }));
  assert.equal(canHandOffScientificReview(report, gaps, true, ''), true);
  for (const capabilityId of ['solver_receipt', 'paper_delivery', 'model_dimensions']) {
    assert.equal(canHandOffScientificReview(report, [...gaps, { capabilityId, status: 'FAIL' }], true, ''), false);
  }
  assert.equal(canHandOffScientificReview({ ...report, inputBlockedGaps: [{}] }, gaps, true, ''), false);
  report.capabilities[2].evidence.consistencyStatus = 'FAIL';
  assert.equal(canHandOffScientificReview(report, gaps, true, ''), false);
});

test('actual contest and stated page limits take precedence over default typesetting', t => {
  const dir = workspace(t);
  const competition = competitionFromTitle('2025 年第十届“远航杯”大学生数学建模竞赛');
  assert.equal(competition, '远航杯');
  const spec = { task: { competition } };
  const setTemplate = name => fs.writeFileSync(path.join(dir, '.averis-project.json'), JSON.stringify({ paperTemplate: name }));
  setTemplate('自动识别');
  fs.writeFileSync(path.join(dir, '.parse-resource-provenance.json'), '{"paperFormat":"高教社杯"}');
  assert.equal(paperPolicy(dir, spec).minPages, 16);
  assert.equal(paperPolicy(dir, spec).bodyMinTotalCharacters, 12000);
  assert.equal(paperPolicy(dir, spec).bodyMinCharsPerPage, 750);
  fs.mkdirSync(path.join(dir, '题目'));
  const topic = path.join(dir, '题目', '题目内容.txt');
  fs.writeFileSync(topic, '正文页数控制在 8–12 页');
  assert.equal(paperPolicy(dir, spec).minPages, 8);
  assert.equal(paperPolicy(dir, spec).maxPages, 12);
  assert.equal(paperPolicy(dir, spec).bodyMinTotalCharacters, 6000);
  fs.writeFileSync(topic, '论文全文不得超过 14 页');
  const policy = paperPolicy(dir, spec);
  assert.equal(policy.wholePaper, true);
  assert.equal(policy.minPages, null);
  assert.match(paperIssues(policy, { pages: 15, bodyPages: 10, references: 1 }, [])[0], /全文.*15.*14/);
  fs.writeFileSync(topic, 'APMCM');
  assert.equal(paperPolicy(dir, { task: { competition: '亚太赛' } }).minPages, null);
  setTemplate('自定义模板');
  assert.equal(paperPolicy(dir, spec).format, '自定义模板');
  assert.equal(paperPolicy(dir, spec).automatic, false);
});

test('missing optional project information does not break access to the solver', t => {
  const dir = workspace(t);
  fs.writeFileSync(path.join(dir, '.averis-project.json'), '{');
  assert.equal(paperPolicy(dir).automatic, true);
  assert.equal(paperPolicy().minPages, 16);
});

test('the delivery gate counts each question separately and measures the actual draft', () => {
  const questions = ['问题五', '问题六'].map(question => ({ question, questionDirectory: question, firstPassStatus: 'FIRST_PASS_PASS' }));
  const layout = {
    pages: 19, bodyPages: 16, bodyTextCharacters: 12000, bodyTextCharactersPerPage: 750,
    sparseBodyPageCount: 0, sparseBodyPageRatio: 0,
    figures: { 问题五: 6, 问题六: 6 }, references: 2, overfullPt: 0.001,
  };
  const policy = { minPages: 16, maxPages: 20, bodyMinCharsPerPage: 750,
    bodyMinTotalCharacters: 12000, bodySparsePageChars: 450, bodySparsePageRatio: 0.15 };
  assert.deepEqual(paperIssues(policy, layout, questions), []);
  layout.figures.问题五 = 4;
  const issues = paperIssues(policy, { ...layout, bodyPages: 12, references: 0, overfullPt: 35 }, questions);
  assert.equal(issues.length, 4);
  assert.match(issues.join(' '), /正文.*12.*问题五.*缺 2.*参考文献.*35/);
  assert.doesNotMatch(issues.join(' '), /问题六/);
  assert.ok(paperIssues(policy, null, questions).length);
});

test('the delivery gate rejects short or sparse text even when the page count is met', () => {
  const policy = { minPages: 16, maxPages: 20, bodyMinCharsPerPage: 750, bodyMinTotalCharacters: 12000,
    bodySparsePageChars: 450, bodySparsePageRatio: 0.15 };
  const questions = [{ question: '问题一', questionDirectory: '问题一', firstPassStatus: 'FIRST_PASS_PASS' }];
  const layout = {
    pages: 19,
    bodyPages: 16,
    bodyTextCharacters: 4800,
    bodyTextCharactersPerPage: 300,
    sparseBodyPages: [2, 4, 7, 9, 12, 15],
    bodyPageCharacterCounts: [
      { page: 2, characters: 180 }, { page: 4, characters: 210 }, { page: 7, characters: 190 },
      { page: 9, characters: 220 }, { page: 12, characters: 205 }, { page: 15, characters: 200 },
    ],
    figures: { 问题一: 6 }, references: 2, overfullPt: 0,
  };
  const issues = paperIssues(policy, layout, questions).join(' ');
  assert.match(issues, /正文实测 4800 字.*12000 字/);
  assert.match(issues, /正文平均文字量.*300/);
  assert.match(issues, /正文.*稀疏页.*6.*16/);
  assert.match(issues, /超过 15%.*图表不能代替正文论证/);
});

test('missing PDF body text statistics keep the delivery gate open', () => {
  const policy = { minPages: 16, maxPages: 20, bodyMinCharsPerPage: 750, bodyMinTotalCharacters: 12000,
    bodySparsePageChars: 450, bodySparsePageRatio: 0.15 };
  const issues = paperIssues(policy, { pages: 19, bodyPages: 16, figures: { 问题一: 6 }, references: 2, overfullPt: 0 }, []);
  assert.match(issues.join(' '), /缺少 PDF 正文总字数或逐页文字统计/);
  assert.match(issues.join(' '), /缺少正文逐页字数分布/);
});

test('whole-paper page caps do not bypass body text density checks', () => {
  const policy = { wholePaper: true, minPages: null, maxPages: 14, bodyMinCharsPerPage: 750,
    bodySparsePageChars: 450, bodySparsePageRatio: 0.15 };
  const issues = paperIssues(policy, {
    pages: 13, bodyPages: 8, bodyTextCharacters: 5000, bodyTextCharactersPerPage: 625,
    sparseBodyPages: [4, 7], sparseBodyPageCount: 2, sparseBodyPageRatio: 0.25,
    figures: { 问题一: 6 }, references: 2, overfullPt: 0,
  }, []);
  assert.match(issues.join(' '), /正文平均文字量.*625/);
  assert.match(issues.join(' '), /正文稀疏页为 2\/8 页/);
});

test('a format without an explicit page range still requires a readable body boundary', () => {
  const policy = { bodyMinCharsPerPage: 750, bodySparsePageChars: 450, bodySparsePageRatio: 0.15 };
  const issues = paperIssues(policy, { pages: 10, bodyPages: null, figures: {}, references: 2, overfullPt: 0 }, []);
  assert.match(issues.join(' '), /未能识别正文页数/);
});

test('the delivery gate rejects a PDF older than active sources and supplement after back matter', () => {
  const policy = { minPages: 16, maxPages: 20 };
  const layout = {
    pages: 19, bodyPages: 16, figures: { 问题一: 6 }, references: 2, overfullPt: 0,
    pdfPredatesSource: true, pdfPredatesSourceCount: 2,
    bodySupplementAfterBackMatter: ['论文/页数补充.tex'],
  };
  const issues = paperIssues(policy, layout, []).join(' ');
  assert.match(issues, /PDF.*早于.*2.*源文件/);
  assert.match(issues, /页数补充\.tex.*参考文献或附录之后/);
});

test('a sufficiently long and dense body with a fresh PDF passes the paper-length checks', () => {
  const policy = { minPages: 16, maxPages: 20, bodyMinCharsPerPage: 750, bodyMinTotalCharacters: 12000,
    bodySparsePageChars: 450, bodySparsePageRatio: 0.15 };
  const layout = {
    pages: 19, bodyPages: 16, bodyTextCharacters: 12000, bodyTextCharactersPerPage: 750,
    sparseBodyPages: [3], sparseBodyPageCount: 1, sparseBodyPageRatio: 1 / 16,
    bodyPageCharacterCounts: [{ page: 3, characters: 230 }],
    figures: { 问题一: 6 }, references: 2, uncitedReferences: [], overfullPt: 0,
    pdfPredatesSource: false, bodySupplementAfterBackMatter: [],
  };
  assert.deepEqual(paperIssues(policy, layout, []), []);
});

test('generic model review requests boundary checks only when the sampled curve needs them', t => {
  const dir = workspace(t);
  const question = '问题七';
  const results = path.join(dir, '求解', question, '结果');
  fs.mkdirSync(results, { recursive: true });
  function review(data) {
    fs.writeFileSync(path.join(results, 'summary.json'), JSON.stringify(data));
    return modelIssues(dir, [{ question, questionDirectory: question }]).join('\n');
  }
  const inputs = { probabilityThreshold: 0.7 };
  const curve = [0.8, 0.9].map(successRate => ({ successRate }));
  assert.match(review({ inputs, curve }), /问题七.*阈值/);
  assert.equal(review({ inputs: { ...inputs, atDomainMinimum: true }, curve }), '');
  assert.equal(review({ inputs, curve: [{ probability: 0.5 }, { probability: 0.8 }] }), '');
  assert.match(review({ inputs, curve: [{ 通过概率估计: 1 }, { 通过概率估计: 1 }] }), /各档概率.*1/);
  assert.match(review({ inputs, curve: [{ probability: 0.1 }, { probability: 0.2 }] }), /不可行|可行点/);
  assert.match(review({ inputs: { proxy: 'bounding box' }, candidateCount: 5, metrics: { countWest: 0, countEast: 7 } }), /包络[\s\S]*分量取零/);
  assert.equal(review({ candidateCount: 5, metrics: { countWest: 2, countEast: 7 } }), '');
});

test('reopening a completed run preserves a failed delivery decision', t => {
  const { finalizeWorkspaceLifecycle, readTaskLifecycle } = require(path.join(kernel, 'services/modeling-v3/task-lifecycle'));
  const dir = workspace(t);
  finalizeWorkspaceLifecycle(dir, { executionStatus: 'COMPLETED', completionStatus: 'INCOMPLETE', qualityStatus: 'FAIL' });
  const reopened = readTaskLifecycle(dir);
  assert.equal(reopened.completionStatus, 'INCOMPLETE');
  assert.equal(reopened.qualityStatus, 'FAIL');
});

test('timing flags cover copied intervals across distinct commands, not shared solver runs', t => {
  const dir = workspace(t);
  const questions = ['问题六', '问题七'].map(question => ({ question, questionDirectory: question }));
  function writeInterval(question, command) {
    const results = path.join(dir, '求解', question, '结果');
    fs.mkdirSync(results, { recursive: true });
    const manifest = { solver: { command }, startedAt: '2026-01-01T10:00:00Z', finishedAt: '2026-01-01T10:05:00Z' };
    fs.writeFileSync(path.join(results, 'run-manifest.json'), JSON.stringify(manifest));
  }
  for (const { question } of questions) writeInterval(question, 'python shared.py');
  assert.deepEqual(modelIssues(dir, questions), []);
  writeInterval('问题七', 'python different.py');
  assert.match(modelIssues(dir, questions).join(' '), /问题六.*问题七.*时间/);
});

test('model diagnostics reject placeholder timing in a versioned solver receipt', t => {
  const dir = workspace(t);
  const results = path.join(dir, '求解', '问题一', '结果');
  fs.mkdirSync(results, { recursive: true });
  fs.writeFileSync(path.join(results, 'run-manifest.json'), JSON.stringify({
    schemaVersion: 'modeling-v3.run-manifest.1',
    solver: { command: 'python solve.py' },
    startedAt: 'see actual per-run timing in run-log.txt',
    finishedAt: 'see actual per-run timing in run-log.txt',
  }));
  assert.match(modelIssues(dir, [{ question: '问题一', questionDirectory: '问题一' }]).join(' '), /起止时间缺失/);
});

test('an automatically recognized contest does not impersonate an installed template', async t => {
  const { createStore } = require(path.join(kernel, 'services/workbench-service'));
  const project = workspace(t);
  const store = createStore(workspace(t), { projectAllowed: candidate => candidate === project });
  fs.mkdirSync(path.join(project, '题目'));
  const spec = path.join(project, '题目', 'problem-spec.json');
  const meta = path.join(project, '.averis-project.json');
  fs.writeFileSync(meta, JSON.stringify({ paperTemplate: '自动识别' }));
  fs.writeFileSync(path.join(project, '.parse-resource-provenance.json'), '{"paperFormat":"高教社杯"}');
  const read = () => store.dispatch('projectRead', { path: project });
  fs.writeFileSync(spec, '{');
  assert.equal((await read()).paperTemplate, '自动识别');
  fs.writeFileSync(spec, '{"task":{"competition":"远航杯"}}');
  assert.match((await read()).paperTemplate, /远航杯.*基础模板.*高教社杯/);
  fs.writeFileSync(meta, JSON.stringify({ paperTemplate: '指定格式' }));
  assert.equal((await read()).paperTemplate, '指定格式');
});

test('diagnose truncated proxy runs, unbracketed optima and empty searches in the actual gate', t => {
  const dir = workspace(t);
  const question = '问题六';
  const results = path.join(dir, '求解', question, '结果');
  fs.mkdirSync(results, { recursive: true });
  const firstPass = { questions: [{ question, questionDirectory: question }] };
  function check(summary) {
    fs.writeFileSync(path.join(results, 'summary.json'), JSON.stringify(summary));
    const report = assessGeneralCapabilities(dir, { enforce: true, reviewDelivery: true, firstPass });
    const diagnostic = report.capabilities.find(c => c.id === 'model_diagnostics');
    return { prompt: buildCapabilityContinuationPrompt(report), diagnostic };
  }
  const curve = [{ probability: 0.8 }, { probability: 0.9 }];
  const result = check({ inputs: { proxy: 'coarse mesh', requestedSize: 213, simulatedSize: 25 },
    metrics: { curve, best: curve[0], probabilityThreshold: 0.75 } });
  assert.equal(result.diagnostic.status, 'FAIL');
  assert.match(result.prompt, /问题六.*213.*25/);
  assert.match(result.prompt, /阈值.*0.75/);
  assert.match(check({ metrics: { curve, best: curve[0] } }).prompt, /阈值|搜索下界/);
  const empty = check({ metrics: { best: null, tested_count: 45, candidate_count: 0 }, inputs: { proxy: '未标定' } });
  assert.match(empty.prompt, /45.*可行/);
  assert.match(empty.prompt, /标定/);
  assert.equal(check({ metrics: { probabilities: [0.3, 1.1] } }).diagnostic.status, 'FAIL');
  assert.equal(check({ inputs: { probabilityThreshold: 0.85 }, metrics: { curve, best: curve[1] } }).diagnostic, undefined);
});

test('legacy proxy limits and binary outcomes need a direct check without inferring a numeric scale', t => {
  const dir = workspace(t);
  const question = '问题七';
  const results = path.join(dir, '求解', question, '结果');
  fs.mkdirSync(results, { recursive: true });
  function review(summary) {
    fs.writeFileSync(path.join(results, 'summary.json'), JSON.stringify(summary));
    return modelIssues(dir, [{ question, questionDirectory: question }]).join('\n');
  }
  const curve = [{ probability: 0.2 }, { probability: 0.9 }];
  assert.match(review({ inputs: { proxy: '最多抽样32个零件' }, curve }), /实际模拟规模/);
  assert.doesNotMatch(review({ inputs: { proxy: '最多抽样32个零件' },
    curve: curve.map(row => ({ ...row, requestedSize: 20, simulatedSize: 20 })) }), /实际模拟规模/);
  assert.match(review({ results: [{ accepted: true }, { accepted: false }] }), /正反例/);
  assert.equal(review({ results: [{ synthetic: true, value: 3 }, { synthetic: true, value: 2 }] }), '');
  fs.writeFileSync(path.join(results, 'validation-report.json'), JSON.stringify({
    results: [{ type: 'decision_examples', status: 'PASS', checks: ['decision_examples'] }],
  }));
  assert.equal(review({ results: [{ accepted: true }, { accepted: false }] }), '');
});
