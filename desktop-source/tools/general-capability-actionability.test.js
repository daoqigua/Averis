'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const kernel = path.resolve(__dirname, '..', 'vendor', 'kernel-src');
const {
  assessSolverReceipts,
  completionEligibility,
  unresolvedModelInputs,
  requiredUserInputs,
} = require(path.join(kernel, 'src/services/modeling-v3/general-capability.js'));

function writeJson(filePath, value) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(value, null, 2) + '\n', 'utf8');
}

function capabilitiesWithMissingInput() {
  return [
    {
      id: 'method_contract',
      status: 'UNKNOWN',
      reason: 'REQUIRED_MODEL_INPUTS_MISSING',
      evidence: {
        errors: [],
        missingQuestions: [],
        dispatch: [
          { question: '问题一', status: 'READY', reasons: [] },
          { question: '问题二', status: 'READY', reasons: [] },
        ],
        inputRequirements: [{
          question: '问题一',
          description: '恒温阶段环境温度',
          source: '题面或实验记录',
          sourceType: 'required_attachment',
          acquisitionStatus: 'ATTACHMENT_MISSING',
          impact: '缺少该值无法完成问题一恒温阶段计算',
          status: 'MISSING',
          blocking: true,
        }],
      },
    },
    {
      id: 'validation_integrity',
      status: 'UNKNOWN',
      reason: 'VALIDATION_INTEGRITY_NOT_CLOSED',
      evidence: {
        questions: [
          { question: '问题一', status: 'UNKNOWN', reason: 'VALIDATION_STATUS_UNKNOWN' },
          { question: '问题二', status: 'PASS' },
        ],
      },
    },
    { id: 'paper_traceability', status: 'PASS', reason: 'CLOSED' },
  ];
}

test('an analytical derivation is not treated as a missing executable solver receipt', () => {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'averis-analytic-receipt-'));
  try {
    writeJson(path.join(workDir, '题目', 'problem-spec.json'), {
      schemaVersion: 'modeling-v3.problem-spec.2',
      questions: [{ id: '问题一', index: 1 }],
    });
    writeJson(path.join(workDir, '求解', 'model-plan.json'), {
      models: [{ question: '问题一', solutionMode: 'analytical' }],
    });
    const artifact = path.join(workDir, '求解', '问题一', '结果', '解析推导.md');
    fs.mkdirSync(path.dirname(artifact), { recursive: true });
    fs.writeFileSync(artifact, '# 解析推导\n依据题设关系逐步推导。\n', 'utf8');
    writeJson(path.join(workDir, '求解', 'question-first-pass.json'), {
      schemaVersion: 'modeling-v3.question-first-pass.1',
      questions: [{
        question: '问题一',
        firstPassStatus: 'FIRST_PASS_ANALYTIC',
        reason: '闭式推导待复核',
        analytic: {
          method: '守恒关系闭式推导',
          artifactPath: '求解/问题一/结果/解析推导.md',
        },
      }],
    });

    const receipt = assessSolverReceipts(workDir);

    assert.equal(receipt.status, 'NOT_APPLICABLE');
    assert.equal(receipt.evidence.questions[0].reason, 'ANALYTIC_METHOD_NO_EXECUTABLE_SOLVER_REQUIRED');
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
});

test('an analytical first-pass label cannot waive a receipt without an analytical model-plan declaration', () => {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'averis-analytic-declaration-'));
  try {
    writeJson(path.join(workDir, '题目', 'problem-spec.json'), {
      schemaVersion: 'modeling-v3.problem-spec.2',
      questions: [{ id: '问题一', index: 1 }],
    });
    writeJson(path.join(workDir, '求解', 'model-plan.json'), {
      models: [{ question: '问题一', solutionMode: 'computational' }],
    });
    const artifact = path.join(workDir, '求解', '问题一', '结果', '解析推导.md');
    fs.mkdirSync(path.dirname(artifact), { recursive: true });
    fs.writeFileSync(artifact, '# 推导\n非空夹具。\n', 'utf8');
    writeJson(path.join(workDir, '求解', 'question-first-pass.json'), {
      schemaVersion: 'modeling-v3.question-first-pass.1',
      questions: [{
        question: '问题一',
        firstPassStatus: 'FIRST_PASS_ANALYTIC',
        analytic: { method: '闭式推导', artifactPath: '求解/问题一/结果/解析推导.md' },
      }],
    });

    const receipt = assessSolverReceipts(workDir);

    assert.equal(receipt.status, 'UNKNOWN');
    assert.equal(receipt.evidence.questions[0].reason, 'RUN_MANIFEST_MISSING');
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
});

test('shared output receipts must associate the output with the declared question', () => {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'averis-shared-output-receipt-'));
  try {
    const inputPath = path.join(workDir, '数据', 'input.json');
    const outputPath = path.join(workDir, '数据', 'result1.xlsx');
    fs.mkdirSync(path.dirname(inputPath), { recursive: true });
    fs.writeFileSync(inputPath, '{"input":1}\n', 'utf8');
    fs.writeFileSync(outputPath, 'shared workbook fixture', 'utf8');
    const hashFile = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
    writeJson(path.join(workDir, '题目', 'problem-spec.json'), {
      schemaVersion: 'modeling-v3.problem-spec.2',
      questions: [{ id: '问题一', index: 1 }],
    });
    const manifestPath = path.join(workDir, '求解', '问题一', '结果', 'run-manifest.json');
    const relativeInput = path.relative(workDir, inputPath).replace(/\\/g, '/');
    const relativeOutput = path.relative(workDir, outputPath).replace(/\\/g, '/');
    const manifest = {
      schemaVersion: 'modeling-v3.run-manifest.1',
      taskId: 'fixture-task',
      question: '问题一',
      solver: { id: 'fixture', kind: 'python', version: '3.12', command: 'python solve.py', exitCode: 0 },
      parametersSha256: hashFile(inputPath),
      inputs: [{ path: relativeInput, sha256: hashFile(inputPath) }],
      outputs: [{ path: relativeOutput, sha256: hashFile(outputPath) }],
    };
    writeJson(manifestPath, manifest);

    const unassociated = assessSolverReceipts(workDir);
    assert.equal(unassociated.status, 'REVIEW_REQUIRED');
    assert.equal(unassociated.evidence.questions[0].reason, 'RUN_MANIFEST_SHARED_OUTPUT_QUESTION_LINK_MISSING');

    manifest.outputs[0].question = '问题一';
    writeJson(manifestPath, manifest);
    const associated = assessSolverReceipts(workDir);
    assert.equal(associated.status, 'PASS');
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
});

test('material-dependent gaps are reported separately from local rework', () => {
  const eligibility = completionEligibility(capabilitiesWithMissingInput());

  assert.equal(eligibility.completionStatus, 'INCOMPLETE');
  assert.deepEqual(eligibility.repairableGaps, []);
  assert.deepEqual(eligibility.inputBlockedGaps.map(item => item.capabilityId), [
    'method_contract',
    'validation_integrity',
  ]);
  assert.deepEqual(eligibility.inputBlockedGaps[0].questions, ['问题一']);
  assert.deepEqual(eligibility.inputBlockedGaps[1].questions, ['问题一']);
});

test('a local issue on another question prevents unrelated missing material from hiding it', () => {
  const capabilities = capabilitiesWithMissingInput();
  capabilities[0].evidence.dispatch.push({
    question: '问题二',
    status: 'UNKNOWN',
    reasons: ['结构字段不完整'],
  });
  capabilities[1].evidence.questions.push({
    question: '问题二',
    status: 'FAIL',
    reason: 'MATHEMATICAL_VALIDATION_FAILED',
  });

  const eligibility = completionEligibility(capabilities);

  assert.ok(eligibility.inputBlockedGaps.some(item => item.capabilityId === 'method_contract'));
  assert.ok(eligibility.inputBlockedGaps.some(item => item.capabilityId === 'validation_integrity'));
  assert.deepEqual(eligibility.repairableGaps.map(item => item.capabilityId), [
    'method_contract',
    'validation_integrity',
  ]);
});

test('a V1 independent-validation review status stays repairable until one evidence repair attempt', () => {
  const eligibility = completionEligibility([{
    id: 'validation_integrity',
    status: 'REVIEW_REQUIRED',
    reason: 'VALIDATION_INTEGRITY_NOT_CLOSED',
    evidence: {
      questions: [{
        question: '问题一',
        status: 'REVIEW_REQUIRED',
        reason: 'INDEPENDENT_VALIDATION_MISSING',
        highestLevel: 'V1',
        caseExecutionStatus: 'PASS',
      }],
    },
  }]);

  assert.equal(eligibility.eligible, false);
  assert.equal(eligibility.completionStatus, 'INCOMPLETE');
  assert.deepEqual(eligibility.repairableGaps.map(item => item.questions), [['问题一']]);
  assert.deepEqual(eligibility.humanReviewGaps, []);
});

test('V0 mathematical validation with missing cases remains available for one local repair pass', () => {
  const eligibility = completionEligibility([{
    id: 'validation_integrity', status: 'UNKNOWN', reason: 'VALIDATION_INTEGRITY_NOT_CLOSED',
    evidence: { questions: [{ question: '问题一', status: 'UNKNOWN', reason: 'MATHEMATICAL_CASES_MISSING', highestLevel: 'V0', caseExecutionStatus: 'PASS' }] },
  }]);
  assert.equal(eligibility.eligible, false);
  assert.deepEqual(eligibility.repairableGaps.map(item => item.questions), [['问题一']]);
  assert.deepEqual(eligibility.humanReviewGaps, []);
});

test('a declared unavailable private experiment is handed to the user for review', () => {
  const eligibility = completionEligibility([{
    id: 'validation_integrity', status: 'REVIEW_REQUIRED', reason: 'VALIDATION_INTEGRITY_NOT_CLOSED',
    evidence: {
      questions: [{
        question: '问题一', status: 'REVIEW_REQUIRED', reason: 'INDEPENDENT_VALIDATION_EVIDENCE_UNRESOLVED',
        highestLevel: 'V1', caseExecutionStatus: 'PASS',
        declaredIndependentValidation: {
          status: 'REVIEW_REQUIRED', method: 'Independent experimental comparison',
          missing: 'The independent experiment has not been provided',
          sourceType: 'required_attachment', acquisitionStatus: 'ATTACHMENT_MISSING',
          source: '数据/实验对照记录.xlsx',
        },
      }],
    },
  }]);

  assert.equal(eligibility.eligible, true);
  assert.equal(eligibility.completionStatus, 'PARTIAL');
  assert.deepEqual(eligibility.repairableGaps, []);
  assert.deepEqual(eligibility.humanReviewGaps.map(item => item.capabilityId), ['validation_integrity']);
});

test('an executed mathematical validation failure remains eligible for automatic repair', () => {
  const eligibility = completionEligibility([{
    id: 'validation_integrity', status: 'FAIL', reason: 'VALIDATION_INTEGRITY_NOT_CLOSED',
    evidence: {
      questions: [{
        question: '问题一',
        status: 'FAIL',
        reason: 'MATHEMATICAL_VALIDATION_FAILED',
        caseExecutionStatus: 'FAIL',
        highestLevel: 'V1',
      }],
    },
  }]);

  assert.equal(eligibility.eligible, false);
  assert.deepEqual(eligibility.repairableGaps.map(item => item.capabilityId), ['validation_integrity']);
  assert.deepEqual(eligibility.humanReviewGaps, []);
});

test('a missing execution receipt on an input-blocked question does not demand an empty solver', () => {
  const capabilities = capabilitiesWithMissingInput();
  capabilities.push({
    id: 'solver_receipt', status: 'UNKNOWN', reason: 'SOLVER_RECEIPT_INCOMPLETE',
    evidence: { questions: [{ question: '问题一', status: 'UNKNOWN', reason: 'RUN_MANIFEST_MISSING' }] },
  });
  const eligibility = completionEligibility(capabilities);
  assert.deepEqual(eligibility.repairableGaps, []);
  assert.ok(eligibility.inputBlockedGaps.some(item => item.capabilityId === 'solver_receipt'));
});

test('mixed public and private input requirements preserve both agent research and user wait', () => {
  const capabilities = capabilitiesWithMissingInput();
  capabilities[0].evidence.inputRequirements.push({
    question: '问题二', description: '公开人口统计', source: '统计年鉴', sourceType: 'public_source',
    acquisitionStatus: 'RESEARCH_REQUIRED', status: 'MISSING', impact: '用于估计需求',
  });
  const eligibility = completionEligibility(capabilities);
  assert.ok(eligibility.repairableGaps.some(item => item.actionability === 'PUBLIC_RESEARCH'));
  assert.ok(eligibility.inputBlockedGaps.some(item => item.capabilityId === 'method_contract'));
});

test('an unclassified input cannot be hidden behind another missing attachment', () => {
  const capabilities = capabilitiesWithMissingInput();
  capabilities[0].evidence.inputRequirements.push({
    question: '问题二', description: '待估参数', sourceType: 'unspecified', status: 'MISSING', impact: '参数标定',
  });
  const eligibility = completionEligibility(capabilities);
  assert.ok(eligibility.repairableGaps.some(item => item.capabilityId === 'method_contract'));
  assert.ok(eligibility.inputBlockedGaps.some(item => item.capabilityId === 'method_contract'));
});

test('a blocking material requirement does not hide a failed model or scientific validation', () => {
  const capabilities = capabilitiesWithMissingInput();
  capabilities[0].status = 'FAIL';
  capabilities[0].reason = 'MODEL_PLAN_INVALID';
  capabilities[0].evidence.dispatch[0] = {
    question: '问题一',
    status: 'FAIL',
    reasons: ['DECLARED_FAMILY_MISMATCH'],
  };
  capabilities[1].evidence.questions[0] = {
    question: '问题一',
    status: 'FAIL',
    reason: 'MATHEMATICAL_VALIDATION_FAILED',
  };

  const eligibility = completionEligibility(capabilities);

  assert.ok(eligibility.inputBlockedGaps.some(item => item.capabilityId === 'method_contract'));
  assert.deepEqual(eligibility.repairableGaps.map(item => item.capabilityId), [
    'method_contract',
    'validation_integrity',
  ]);
});

test('nonblocking or already-resolved model inputs do not become user material gaps', () => {
  const requirements = unresolvedModelInputs([{
    id: 'model-1',
    question: '问题一',
    inputRequirements: [
      { id: 'optional', description: 'Optional source', sourceType: 'required_attachment', status: 'MISSING', blocking: false },
      { id: 'known', description: 'Known source', sourceType: 'required_attachment', status: 'AVAILABLE', blocking: true },
      { id: 'unknown-flag', description: 'Unconfirmed source' },
      {
        id: 'missing', description: 'Required source', status: 'MISSING', blocking: true,
        sourceType: 'required_attachment', acquisitionStatus: 'ATTACHMENT_MISSING',
        source: '数据/指定附件.xlsx', impact: '不能完成依赖该数据的计算',
      },
    ],
  }]);

  assert.deepEqual(requirements.map(item => item.id), ['missing']);
});

test('public data still requests agent research instead of waiting for a user attachment', () => {
  const eligibility = completionEligibility([{
    id: 'method_contract',
    status: 'UNKNOWN',
    reason: 'REQUIRED_MODEL_INPUTS_MISSING',
    evidence: {
      errors: [],
      missingQuestions: [],
      dispatch: [{ question: '问题一', status: 'READY', reasons: [] }],
      inputRequirements: [{
        question: '问题一',
        description: '公开气象年鉴的日均温度序列',
        source: '中国气象数据网年度观测',
        sourceType: 'public_source',
        acquisitionStatus: 'RESEARCH_REQUIRED',
        impact: '用于驱动温度变化模型',
        status: 'MISSING',
      }],
    },
  }]);

  assert.deepEqual(eligibility.inputBlockedGaps, []);
  assert.equal(eligibility.repairableGaps[0].actionability, 'PUBLIC_RESEARCH');
  assert.equal(eligibility.repairableGaps[0].questions[0], '问题一');
});

test('a documented unsuccessful public search pauses for the required source', () => {
  const eligibility = completionEligibility([{
    id: 'method_contract',
    status: 'UNKNOWN',
    reason: 'REQUIRED_MODEL_INPUTS_MISSING',
    evidence: {
      errors: [],
      missingQuestions: [],
      dispatch: [{ question: '问题一', status: 'READY', reasons: [] }],
      inputRequirements: [{
        question: '问题一',
        description: '特定装置的恒温边界数据',
        source: '公开资料',
        sourceType: 'public_source',
        acquisitionStatus: 'PUBLIC_SOURCE_UNAVAILABLE',
        impact: '不能校准该阶段的传热模型',
        status: 'MISSING',
        searchAttempt: { query: '特定装置恒温边界', checkedAt: '2026-12-27', results: [] },
      }],
    },
  }]);

  assert.deepEqual(eligibility.repairableGaps, []);
  assert.equal(eligibility.inputBlockedGaps[0].reason, 'PUBLIC_SOURCE_UNAVAILABLE');
  assert.equal(eligibility.inputBlockedGaps[0].requirements[0].sourceType, 'public_source');
  assert.equal(eligibility.completionStatus, 'INCOMPLETE');
  assert.equal(eligibility.eligible, false);
});

test('a source path that exists in the workspace is not classified as missing user material', () => {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'averis-input-source-'));
  try {
    const file = path.join(workDir, '数据', '已有附件.xlsx');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, 'fixture', 'utf8');
    const requirements = [{
      question: '问题一',
      description: '附件中的温度数据',
      source: '数据/已有附件.xlsx',
      sourceType: 'required_attachment',
      acquisitionStatus: 'ATTACHMENT_MISSING',
      impact: '用于构建边界条件',
      status: 'MISSING',
    }];

    assert.deepEqual(requiredUserInputs(workDir, requirements), []);
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
});

test('a user-material wait does not mask a separate human-review gap', () => {
  const capabilities = capabilitiesWithMissingInput();
  capabilities.push({
    id: 'usage_disclosure',
    status: 'REVIEW_REQUIRED',
    reason: 'HUMAN_REVIEW_RECORD_MISSING',
  });

  const eligibility = completionEligibility(capabilities);

  assert.equal(eligibility.completionStatus, 'INCOMPLETE');
  assert.ok(eligibility.inputBlockedGaps.length > 0);
  assert.ok(eligibility.humanReviewGaps.some(item => item.capabilityId === 'usage_disclosure'));
});

test('first-pass and model-plan requirements produce one prompt per item and question', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'averis-input-union-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const method = capabilitiesWithMissingInput()[0];
  const input = method.evidence.inputRequirements[0];
  writeJson(path.join(dir, '题目/problem-spec.json'), { questions: [{ id: '问题一' }] });
  writeJson(path.join(dir, '求解/question-first-pass.json'), {
    schemaVersion: 'modeling-v3.question-first-pass.1',
    questions: [{ question: '问题一', firstPassStatus: 'FIRST_PASS_UNKNOWN', missingInputs: [input] }],
  });
  for (const capability of [{ id: 'method_contract', status: 'PASS' }, method]) {
    const report = completionEligibility([capability], dir);
    assert.equal(report.eligible, false);
    assert.deepEqual(report.inputBlockedGaps.flatMap(g => g.requirements).map(x => x.description), [input.description]);
    assert.deepEqual(report.repairableGaps, []);
  }
  const revised = { ...input, id: 'temp', source: '实验记录月表' };
  writeJson(path.join(dir, '求解/question-first-pass.json'), {
    schemaVersion: 'modeling-v3.question-first-pass.1',
    questions: [{ question: '问题一', firstPassStatus: 'FIRST_PASS_UNKNOWN', missingInputs: [{ ...input, id: revised.id }] }],
  });
  method.evidence.inputRequirements = [revised, { ...input, id: 'other', source: '实验记录副本' }];
  const current = completionEligibility([method], dir).inputBlockedGaps.flatMap(g => g.requirements);
  assert.deepEqual(current.map(item => item.source), [revised.source, '实验记录副本']);
});

test('each question needs six distinct nonblank charts referenced by the active manuscript', async t => {
  const sharp = require(path.join(kernel, 'node_modules/sharp'));
  const { runModelingPostRun } = require(path.join(kernel, 'src/services/modeling-v3/local-validation'));
  const { buildCapabilityContinuationPrompt } = require(path.join(kernel, 'src/services/modeling-v3/completion-gate'));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'averis-charts-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const tex = path.join(dir, '论文', '论文.tex');
  writeJson(path.join(dir, '论文', 'paper-consistency-input.json'), {});
  const refs = [];
  for (const question of ['问题一', '问题二']) {
    const figures = path.join(dir, '求解', question, '图片');
    fs.mkdirSync(figures, { recursive: true });
    const add = (name, bytes) => {
      fs.writeFileSync(path.join(figures, name + '.png'), bytes);
      refs.push('\\includegraphics{../求解/' + question + '/图片/' + name + '.png}');
    };
    for (let i = 1; i <= 7; i++) {
      const pixels = Buffer.alloc(64 * 64 * 3, 255);
      pixels.fill(0, 0, 64 * 3 * i);
      const image = await sharp(pixels, { raw: { width: 64, height: 64, channels: 3 } }).png().toBuffer();
      if (i === 1) {
        add('重复', image);
        add('损坏', Buffer.from('broken'));
        add('空白', await sharp({ create: { width: 64, height: 64, channels: 3, background: 'white' } }).png().toBuffer());
      }
      add(question === '问题二' && i === 7 ? '流程图' : '图' + i, image);
    }
  }
  const check = async () => {
    fs.writeFileSync(tex, refs.join('\n'), 'utf8');
    return (await runModelingPostRun(dir, null, { contractVersion: 1, finalize: false })).generalCapabilities;
  };
  const last = refs.at(-2);
  refs[refs.length - 2] = '% ' + last;
  const report = await check();
  const gap = report.repairableGaps.find(item => item.capabilityId === 'paper_figures');
  assert.ok(gap);
  assert.deepEqual(gap.questions, ['问题二']);
  assert.match(buildCapabilityContinuationPrompt(report), /问题二.*缺 1 张/);
  refs[refs.length - 2] = last;
  const fixed = await check();
  assert.equal(fixed.capabilities.find(item => item.id === 'paper_figures').status, 'PASS');
  assert.ok(!fixed.repairableGaps.some(item => item.capabilityId === 'paper_figures'));
});

test('public inputs require an actual search record or a documented restriction before pausing', () => {
  for (const [acquisitionStatus, searchAttempt, pause] of [
    ['NETWORK_DISABLED', null, true],
    ['SEARCH_TOOL_UNAVAILABLE', { unavailableReason: 'no search tool' }, true],
    ['SEARCH_TOOL_UNAVAILABLE', {}, false],
    ['PUBLIC_SOURCE_UNAVAILABLE', { results: [] }, false],
  ]) {
    const capabilities = capabilitiesWithMissingInput();
    Object.assign(capabilities[0].evidence.inputRequirements[0], { sourceType: 'public_source', acquisitionStatus, searchAttempt });
    capabilities.push({
      id: 'solver_receipt', status: 'UNKNOWN',
      evidence: { questions: [{ question: '问题一', status: 'UNKNOWN', reason: 'RUN_MANIFEST_MISSING' }] },
    });
    const result = completionEligibility(capabilities);
    if (pause) {
      assert.deepEqual(result.inputBlockedGaps.map(item => item.capabilityId), ['method_contract', 'validation_integrity', 'solver_receipt']);
      assert.deepEqual(result.repairableGaps, []);
    } else {
      assert.deepEqual(result.inputBlockedGaps, []);
      assert.equal(result.repairableGaps[0].actionability, 'PUBLIC_RESEARCH');
    }
  }
});

function receiptWorkspace(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'averis-resume-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = (name, value) => {
    writeJson(path.join(dir, name), value);
    return { path: name, sha256: crypto.createHash('sha256').update(fs.readFileSync(path.join(dir, name))).digest('hex') };
  };
  file('题目/problem-spec.json', { schemaVersion: 'modeling-v3.problem-spec.2', questions: [{ id: '问题一', index: 1 }] });
  const input = file('数据/input.json', { temperature: 24 });
  const manifest = {
    schemaVersion: 'modeling-v3.run-manifest.1', taskId: 'fixture', question: '问题一',
    solver: { id: 'local', kind: 'python', version: '1', command: 'python solve.py', exitCode: 0 },
    parametersSha256: input.sha256, inputs: [input], outputs: [file('求解/问题一/结果/out.json', { value: 1 })],
  };
  const model = {
    id: 'm1', question: '问题一', family: 'optimization',
    assumptions: [{ assumptionDescription: 'fixed sampling', sourceType: 'problem', validationMethod: 'Check baseline', justification: 'given' }],
    parameters: [{ name: 'target', value: 1, sourceType: 'problem', source: 'question', justification: 'given target' }],
    structure: { quantities: { decisionVariableCount: 1, objective: 'minimize count', constraintCount: 1 } },
    dataInputs: ['题面'], evidence: { status: 'AVAILABLE', caseIds: ['c1'] },
  };
  const receipt = () => file('求解/问题一/结果/run-manifest.json', manifest);
  const plan = inputs => file('求解/model-plan.json', { schemaVersion: 'modeling-v3.model-plan.1', models: [{ ...model, inputRequirements: inputs }] });
  return { dir, file, manifest, receipt, plan };
}

test('one shared model validates and associates missing and resolved inputs with every distinct question', t => {
  const { assessMethodContract } = require(path.join(kernel, 'src/services/modeling-v3/general-capability'));
  const { dir, file, plan } = receiptWorkspace(t);
  const model = '求解/model-plan.json';
  plan([]);
  const base = JSON.parse(fs.readFileSync(path.join(dir, model))).models[0];
  fs.unlinkSync(path.join(dir, '题目/problem-spec.json'));
  const need = { id: 'annual', description: '气象年报', status: 'MISSING', blocking: true };
  for (const question of [undefined, '问题一']) {
    const save = item => file(model, { models: [{ ...base, question,
      questions: ['问题一', '第 1 问', '问题二'], inputRequirements: [item] }] });
    save(need);
    const missing = assessMethodContract(dir);
    assert.deepEqual(missing.evidence.errors, []);
    assert.deepEqual(missing.evidence.inputRequirements.map(row => row.question), ['问题一', '问题二']);
    save({ ...need, source: '数据/input.json', status: 'RESOLVED', blocking: false });
    const ready = assessMethodContract(dir);
    assert.equal(ready.status, 'PASS');
    assert.deepEqual(ready.evidence.resolvedInputs.map(row => row.question), ['问题一', '问题二']);
    assert.equal(ready.evidence.dispatch.length, 1);
  }
});

test('separate first-pass rows for one question retain each unverified source in either order', t => {
  const { assessMethodContract } = require(path.join(kernel, 'src/services/modeling-v3/general-capability'));
  const { dir, file, receipt, plan } = receiptWorkspace(t);
  const item = id => ({ id, description: '年报', source: id, sourceType: 'public_source',
    acquisitionStatus: 'NETWORK_DISABLED', impact: '核对用量' });
  const rows = ['问题1', '问题一'].map((question, i) => ({
    question, firstPassStatus: 'FIRST_PASS_UNKNOWN', missingInputs: [item(i ? '乙' : '甲')],
  }));
  receipt();
  plan([{ ...item('甲'), source: '数据/input.json', status: 'RESOLVED', blocking: false }]);
  for (const questions of [rows, rows.slice().reverse(), [...rows, rows[0]]]) {
    file('求解/question-first-pass.json', { schemaVersion: 'modeling-v3.question-first-pass.1', questions });
    const result = completionEligibility([assessMethodContract(dir), assessSolverReceipts(dir)], dir);
    assert.deepEqual(result.inputBlockedGaps.flatMap(g => g.requirements.map(r => r.source)), ['乙']);
  }
});

test('alternate names for the same question preserve missing inputs and accept only its verified receipt', t => {
  const { assessMethodContract } = require(path.join(kernel, 'src/services/modeling-v3/general-capability'));
  const { dir, file, manifest, receipt, plan } = receiptWorkspace(t);
  const need = { id: 'annual', description: '气象年报', sourceType: 'public_source', source: '甲市',
    acquisitionStatus: 'NETWORK_DISABLED', impact: '用于估算', status: 'MISSING', blocking: true };
  const eligible = () => completionEligibility([assessMethodContract(dir), assessSolverReceipts(dir)], dir).eligible;
  for (const question of ['问题1', '第 1 问']) {
    file('求解/question-first-pass.json', { schemaVersion: 'modeling-v3.question-first-pass.1',
      questions: [{ question, firstPassStatus: 'FIRST_PASS_UNKNOWN', missingInputs: [need] }] });
    plan([]);
    manifest.question = '问题一';
    receipt();
    assert.equal(eligible(), false);
    plan([{ ...need, source: '数据/input.json', status: 'RESOLVED', blocking: false, acquisitionStatus: 'AVAILABLE' }]);
    manifest.question = question;
    receipt();
    assert.equal(eligible(), true);
    manifest.question = '问题二';
    receipt();
    assert.equal(eligible(), false);
  }
});

for (const sourceType of ['required_attachment', 'public_source']) {
  test('only a matching plan and verified solver input clear a historical ' + sourceType, t => {
    const { assessMethodContract } = require(path.join(kernel, 'src/services/modeling-v3/general-capability'));
    const { dir, file, manifest, receipt, plan } = receiptWorkspace(t);
    const old = {
      id: 'annual', description: '年度温度', sourceType, source: sourceType === 'public_source' ? '气象年报' : '数据/input.json',
      acquisitionStatus: sourceType === 'public_source' ? 'NETWORK_DISABLED' : 'ATTACHMENT_MISSING',
      impact: '无法标定', status: 'MISSING', blocking: true,
    };
    const state = file('求解/question-first-pass.json', {
      schemaVersion: 'modeling-v3.question-first-pass.1',
      questions: [{ question: '问题一', firstPassStatus: 'FIRST_PASS_UNKNOWN', finalStatus: 'PASS', missingInputs: [old] }],
    });
    const current = { ...old, source: '数据/input.json', status: 'RESOLVED', blocking: false, acquisitionStatus: 'AVAILABLE' };
    const eligible = () => completionEligibility([assessMethodContract(dir), assessSolverReceipts(dir)], dir).eligible;
    plan([current]);
    assert.equal(eligible(), false);
    receipt();
    assert.equal(eligible(), true);
    file('求解/task-provenance.json', { taskId: 'resumed' });
    assert.equal(eligible(), false);
    assert.equal(assessSolverReceipts(dir).evidence.questions[0].reason, 'RUN_MANIFEST_TASK_ID_MISMATCH');
    manifest.taskId = 'resumed';
    receipt();
    assert.equal(eligible(), true);
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, state.path))).questions[0].firstPassStatus, 'FIRST_PASS_UNKNOWN');
    for (const other of [old, { ...current, id: 'different' }, { ...current, source: '数据/other.json' }]) {
      plan([other]);
      assert.equal(eligible(), false);
    }
    plan([current]);
    manifest.question = '问题二';
    receipt();
    assert.equal(eligible(), false);
    manifest.question = '问题一';
    manifest.inputs[0].sha256 = '0'.repeat(64);
    receipt();
    assert.equal(eligible(), false);
  });
}

test('post-run records per-question solver evidence and synchronizes the material pause', async t => {
  const { runModelingPostRun, recordMaterialPause } = require(path.join(kernel, 'src/services/modeling-v3/local-validation'));
  const { dir, manifest, receipt, plan } = receiptWorkspace(t);
  fs.writeFileSync(path.join(dir, '题目/题目内容.txt'), '[AVERIS_GENERATED_SUMMARY_V1]\n问题一：计算最小值。\n问题二：计算最大值。');
  fs.writeFileSync(path.join(dir, '题目/输入.txt'), '问题一：计算最小值。\n问题二：计算最大值。');
  plan([]);
  const spec = () => JSON.parse(fs.readFileSync(path.join(dir, '题目/problem-spec.json')));
  const run = () => runModelingPostRun(dir, null, { contractVersion: 1, finalize: true });
  const evidence = await run();
  assert.deepEqual(spec().questions.map(q => q.solutionStatus), ['UNKNOWN', 'UNKNOWN']);
  recordMaterialPause(dir, evidence);
  assert.equal(spec().lifecycle.phase, 'BLOCKED');
  assert.equal(spec().lifecycle.executionStatus, 'WAITING_MATERIAL');
  manifest.solver.exitCode = 7;
  receipt();
  await run();
  assert.deepEqual(spec().questions.map(q => q.solutionStatus), ['FAIL', 'UNKNOWN']);
  manifest.solver.exitCode = 0;
  receipt();
  await run();
  assert.deepEqual(spec().questions.map(q => q.solutionStatus), ['PASS', 'UNKNOWN']);
  assert.notEqual(spec().questions[0].validationStatus, 'PASS');
  manifest.question = '问题二';
  receipt();
  await run();
  assert.notEqual(spec().questions[0].solutionStatus, 'PASS');
});

test('solver receipts recognize a declared question id or its mapped directory', t => {
  const { dir, file, manifest, receipt } = receiptWorkspace(t);
  file('题目/problem-spec.json', { schemaVersion: 'modeling-v3.problem-spec.2', questions: [{ id: 'Q1', index: 1 }] });
  for (const label of ['Q1', '问题一', 'Q2']) {
    manifest.question = label;
    receipt();
    assert.equal(assessSolverReceipts(dir).status, label === 'Q2' ? 'REVIEW_REQUIRED' : 'PASS');
  }
});

test('recorded analytical derivations establish a solution independently of scientific validation', async t => {
  const { runModelingPostRun } = require(path.join(kernel, 'src/services/modeling-v3/local-validation'));
  const { dir, file } = receiptWorkspace(t);
  fs.writeFileSync(path.join(dir, '题目/题目内容.txt'), '问题一：解析推导。');
  const artifactPath = '求解/问题一/结果/推导.md';
  file('求解/model-plan.json', { schemaVersion: 'modeling-v3.model-plan.1', models: [{ question: '问题一', solutionMode: 'analytical' }] });
  file('求解/question-first-pass.json', {
    schemaVersion: 'modeling-v3.question-first-pass.1',
    questions: [{ question: '问题一', firstPassStatus: 'FIRST_PASS_ANALYTIC', analytic: { method: '守恒关系', artifactPath } }],
  });
  for (const [content, expected] of [['', 'UNKNOWN'], [' \n\t', 'UNKNOWN'], ['依据守恒关系推导。', 'PASS']]) {
    fs.writeFileSync(path.join(dir, artifactPath), content);
    const result = await runModelingPostRun(dir, null, { contractVersion: 1 });
    assert.equal(result.problemSpec.questions[0].solutionStatus, expected);
    assert.notEqual(result.problemSpec.questions[0].validationStatus, 'PASS');
  }
});

test('a complete topic needs no auxiliary data file and a missing topic still blocks', t => {
  const { buildProblemSpec, writeProblemSpec } = require(path.join(kernel, 'src/services/modeling-v3/problem-spec'));
  const { assessProblemContract } = require(path.join(kernel, 'src/services/modeling-v3/general-capability'));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'averis-topic-only-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, '题目'));
  fs.mkdirSync(path.join(dir, '数据'));
  const topic = '问题一：求不小于 24 的最小整数。';
  fs.writeFileSync(path.join(dir, '题目/题目内容.txt'), '[AVERIS_GENERATED_SUMMARY_V1]\n' + topic);
  assert.equal(buildProblemSpec(dir).summaryStatus, 'UNKNOWN');
  fs.writeFileSync(path.join(dir, '题目/输入.txt'), topic);
  const spec = buildProblemSpec(dir);
  assert.equal(spec.summaryStatus, 'PASS');
  assert.equal(spec.sources.some(item => item.kind === 'data'), false);
  writeProblemSpec(dir, spec);
  assert.equal(assessProblemContract(dir).status, 'PASS');
});

for (const [name, expected] of [['hidden', 0], ['chapter', 6], ['spaced', 6], ['numbered', 6], ['casing', 6],
  ['literal', 0], ['draft', 0], ['package-draft', 0], ['final', 6], ['after-end', 6], ['stored-box', 0],
  ['demo', 0], ['gin-draft', 0], ['phantom', 0], ['save-box', 0], ['letter-verb', 0], ['comment-env', 0],
  ['gin-final', 6], ['local-path', 6], ['local-draft', 6], ['use-box', 6], ['use-save-box', 6],
  ['env-draft', 6], ['env-off', 0], ['demo-off', 0], ['repeat', 6],
  ['box-hide', 0], ['box-keep', 6], ['savebox-hidden', 0], ['savebox-used', 6], ['lrbox-hidden', 0], ['lrbox-used', 6],
  ['selection-file', 0], ['bare-save', 0], ['bare-use', 6], ['bare-lrbox', 0], ['consume-box', 0], ['copy-box', 6],
  ['child-end', 6], ['nested', 6], ['graphics-dir', 6], ['jpeg', 6], ['dotted', 6], ['double-option', 6], ['continued-input', 6]]) {
  test('active manuscript counts the displayed charts for ' + name, async t => {
    const sharp = require(path.join(kernel, 'node_modules/sharp'));
    const { runModelingPostRun } = require(path.join(kernel, 'src/services/modeling-v3/local-validation'));
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'Averis-CaseProbe-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const figures = path.join(dir, '求解/问题一/图片', name === 'nested' ? '分组' : '');
    fs.mkdirSync(figures, { recursive: true });
    writeJson(path.join(dir, '论文/paper-consistency-input.json'), {});
    const refs = [];
    for (let i = 1; i <= 6; i++) {
      const pixels = Buffer.alloc(64 * 64 * 3, 255);
      pixels.fill(0, 0, 64 * 3 * i);
      const stem = name === 'dotted' ? i + '.chart' : String(i);
      const jpeg = name === 'jpeg';
      const image = sharp(pixels, { raw: { width: 64, height: 64, channels: 3 } });
      await (jpeg ? image.jpeg() : image.png()).toFile(path.join(figures, stem + (jpeg ? '.jpg' : '.png')));
      const folder = ['graphics-dir', 'local-path'].includes(name) ? '' : '../求解/问题一/图片/';
      const target = folder + (name === 'nested' ? '分组/' : '') + stem + (jpeg || name === 'dotted' ? '' : '.png');
      refs.push('\\includegraphics[width=25pt]{' + target + '}');
    }
    if (name === 'nested') fs.copyFileSync(path.join(figures, '1.png'), path.join(figures, '../原图.png'));
    const all = refs.join('\n');
    let preamble = '';
    let body = all;
    if (name === 'graphics-dir') preamble = '\\graphicspath{{other/}{../求解/问题一/图片/}}\n';
    if (name === 'double-option') body = all.replaceAll('[width=25pt]', '[0,0][64,64]');
    if (name === 'selection-file') {
      fs.writeFileSync(path.join(dir, '论文/options.tex'), '\\includeonly{kept}');
      fs.writeFileSync(path.join(dir, '论文/omitted.tex'), all);
      preamble = '\\input{options}\n';
      body = '\\include{omitted}';
    }
    if (name === 'bare-save') body = '\\savebox\\store{' + all + '}';
    if (name === 'bare-use') body = '\\sbox{\\store}{' + all + '}\\usebox\\store';
    if (name === 'bare-lrbox') body = '\\begin{lrbox}\\store ' + all + '\\end{lrbox}';
    if (name === 'consume-box' || name === 'copy-box') {
      const command = name === 'consume-box' ? '\\box0' : '\\copy0';
      body = '\\setbox0=\\hbox{' + all + '}\\setbox1=\\hbox{' + command + '}\\box0';
    }
    if (name === 'child-end') {
      fs.writeFileSync(path.join(dir, '论文/last.tex'), all + '\\end{document}');
      body = '\\input{last}\\iffalse';
    }
    if (name === 'continued-input') {
      fs.writeFileSync(path.join(dir, '论文/Charts.tex'), all);
      body = '\\input% comment\n Charts.tex';
    }
    if (name === 'literal') body = '\\verb |' + refs[0] + '|\n\\begin {verbatim}\n' + all + '\n\\end{verbatim}';
    if (name === 'local-path') preamble = '\\graphicspath{{../求解/问题一/图片/}}\n{\\graphicspath{{other/}}}\n';
    if (name === 'local-draft') body = '{\\setkeys{Gin}{draft}' + all + '}\n' + all;
    if (name === 'gin-final') preamble = '\\usepackage[draft]{graphicx}\n\\setkeys{Gin}{draft=false}\n';
    if (name === 'use-box') body = '\\setbox0=\\hbox{' + all + '}\\box0';
    if (name === 'use-save-box') body = '\\newsavebox{\\store}\\sbox{\\store}{' + all + '}\\usebox{\\store}';
    if (name === 'demo') preamble = '\\usepackage[demo]{graphicx}\n';
    if (name === 'env-draft') body = '\\begin{center}\\setkeys{Gin}{draft}X\\end{center}' + all;
    if (name === 'env-off') {
      preamble = '\\usepackage[draft]{graphicx}\n';
      body = '\\begin{center}\\setkeys{Gin}{draft=false}X\\end{center}' + all;
    }
    if (name === 'demo-off') {
      preamble = '\\usepackage[demo]{graphicx}\n';
      body = all.replaceAll('[width', '[draft=false,width');
    }
    if (name === 'repeat') {
      fs.writeFileSync(path.join(dir, '论文/charts.tex'), all);
      body = '{\\setkeys{Gin}{draft}\\input{charts}}\\input{charts}';
    }
    if (name === 'box-hide' || name === 'box-keep') {
      const [outer, inner] = name === 'box-hide' ? ['text', all] : [all, 'text'];
      body = '\\sbox{\\store}{' + outer + '}{\\sbox{\\store}{' + inner + '}}\\usebox{\\store}';
    }
    if (name.startsWith('savebox-') || name.startsWith('lrbox-')) {
      body = name.startsWith('savebox-') ? '\\savebox{\\store}[8cm][c]{' + all + '}'
        : '\\begin{lrbox}{\\store}' + all + '\\end{lrbox}';
      if (name.endsWith('-used')) body += '\\usebox{\\store}';
    }
    if (name === 'gin-draft') body = '{\\setkeys{Gin}{draft}\n' + all + '}';
    if (name === 'phantom') body = '\\phantom{' + all + '}';
    if (name === 'save-box') body = '\\newsavebox{\\store}\\sbox{\\store}{' + all + '}';
    if (name === 'letter-verb') body = refs.map(ref => '\\verb X' + ref + 'X').join('\n');
    if (name === 'comment-env') body = '\\begin% comment\n{verbatim}\n' + all + '\n\\end{verbatim}';
    if (name === 'stored-box') body = '\\setbox0=\\hbox{' + all + '}';
    if (name === 'draft') body = all.replaceAll('[width', '[draft,width');
    if (name === 'package-draft' || name === 'final') preamble = '\\usepackage[draft]{graphicx}\n';
    if (name === 'final') body = all.replaceAll('[width', '[draft=false,width');
    if (name === 'hidden') {
      body = [
        '\\iffalse\\iftrue', refs[0], '\\fi\\else\\iftrue text\\else', refs[1], '\\fi\\fi',
        '\\verb|' + refs[2] + '|', '\\begin{verbatim}', refs[3], '\\end{verbatim}',
        '% ' + refs[4], '\\end{document}', refs[5],
      ].join('\n');
    } else if (name === 'chapter' || name === 'numbered') {
      const chapter = name === 'chapter' ? 'chapters/one' : '1.Introduction';
      const file = path.join(dir, '论文', chapter + '.tex');
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, all);
      body = '\\input{' + chapter + '}';
    } else if (name === 'spaced') {
      body = all.replaceAll(']{', '] {');
    }
    const tail = name === 'hidden' ? '' : '\n\\end{document}' + (name === 'after-end' ? '\n\\iffalse' : '');
    fs.writeFileSync(path.join(dir, '论文/论文.tex'), preamble + '\\begin{document}\n' + body + tail);
    const folder = name === 'casing' && process.platform === 'win32' ? dir.replace('CaseProbe', 'caseprobe') : dir;
    const result = await runModelingPostRun(folder, null, { contractVersion: 1, finalize: false });
    assert.equal(result.plotUsage.questions[0].includedDistinctCount, expected);
    assert.equal(result.generalCapabilities.capabilities.find(item => item.id === 'paper_figures').status,
      expected ? 'PASS' : 'REVIEW_REQUIRED');
    assert.equal(result.paper.status, expected ? 'PASS' : 'REVIEW_REQUIRED');
    if (name === 'nested') {
      fs.writeFileSync(path.join(figures, '../原图.png'), 'different image');
      const changed = await runModelingPostRun(folder, null, { contractVersion: 1, finalize: false });
      assert.equal(changed.plotUsage.questions[0].includedDistinctCount, 6);
      assert.equal(changed.paper.status, 'REVIEW_REQUIRED');
    }
  });
}

test('an analytical first pass does not waive a second computational or mixed model receipt', async t => {
  const { runModelingPostRun } = require(path.join(kernel, 'src/services/modeling-v3/local-validation'));
  const { dir, file, manifest, receipt } = receiptWorkspace(t);
  fs.writeFileSync(path.join(dir, '题目/题目内容.txt'), '问题一：先推导再验证。');
  const artifactPath = '求解/问题一/结果/推导.md';
  fs.writeFileSync(path.join(dir, artifactPath), '由约束可得下界。');
  file('求解/question-first-pass.json', {
    schemaVersion: 'modeling-v3.question-first-pass.1',
    questions: [{ question: '问题一', firstPassStatus: 'FIRST_PASS_ANALYTIC', analytic: { method: '推导下界', artifactPath } }],
  });
  for (const [question, mode, exitCode, expected] of [
    ['问题一', 'computational', null, 'UNKNOWN'], ['问题1', 'computational', null, 'UNKNOWN'],
    ['问题一', 'mixed', 7, 'FAIL'], ['问题1', 'computational', 7, 'FAIL'], ['第 1 问', 'mixed', 7, 'FAIL'],
    ['问题一', 'computational', 0, 'PASS'], ['问题1', 'mixed', 0, 'PASS'],
  ]) {
    file('求解/model-plan.json', { schemaVersion: 'modeling-v3.model-plan.1', models: [
      { id: 'a', question: '问题一', solutionMode: 'analytical' },
      { id: 'b', question, solutionMode: mode },
    ] });
    if (exitCode !== null) {
      manifest.solver.exitCode = exitCode;
      receipt();
    }
    const result = await runModelingPostRun(dir, null, { contractVersion: 1 });
    assert.equal(result.problemSpec.questions[0].solutionStatus, expected);
    assert.equal(result.questionFirstPass.questions[0].firstPassStatus, 'FIRST_PASS_ANALYTIC');
    assert.notEqual(result.problemSpec.questions[0].validationStatus, 'PASS');
  }
});

test('a hash cannot make an empty solver output count as evidence', t => {
  const { assessQuestionFirstPass } = require(path.join(kernel, 'src/services/modeling-v3/question-progress'));
  const { dir, manifest, receipt } = receiptWorkspace(t);
  for (const [ext, data, accepted] of [['csv', '', false], ['csv', '\uFEFF \n\t', false], ['json', '  ', false],
    ['txt', '\u3000'.repeat(4096), false], ['txt', '0', true], ['csv', 'value\n0\n', true], ['xlsx', '', false],
    ...['out', 'dat', 'text', 'markdown', 'rst', ''].map(ext => [ext, ' \n\t', false]),
    ['csv', Buffer.from('\ufeff \n\t', 'utf16le'), false], ['csv', Buffer.from(' \n\t', 'utf16le'), false],
    ['out', Buffer.from('\ufeff \u3000', 'utf16le').swap16(), false], ['dat', Buffer.from('0', 'utf16le'), true],
    ['xlsx', Buffer.from('504b0304', 'hex'), true]]) {
    const output = '求解/问题一/结果/result' + (ext ? '.' + ext : '');
    fs.writeFileSync(path.join(dir, output), data);
    manifest.outputs = [{ path: output, sha256: crypto.createHash('sha256').update(data).digest('hex') }];
    receipt();
    assert.equal(assessSolverReceipts(dir).status === 'PASS', accepted);
    assert.equal(assessQuestionFirstPass(dir).complete, accepted);
  }
});

test('one verified input cannot settle two same-name materials from different sources', t => {
  const { assessMethodContract } = require(path.join(kernel, 'src/services/modeling-v3/general-capability'));
  const { dir, file, receipt, plan } = receiptWorkspace(t);
  const need = { description: '气象年报', sourceType: 'public_source', acquisitionStatus: 'NETWORK_DISABLED',
    impact: '用于估算', source: '甲市', status: 'MISSING' };
  const pending = missingInputs => {
    file('求解/question-first-pass.json', { schemaVersion: 'modeling-v3.question-first-pass.1',
      questions: [{ question: '问题一', firstPassStatus: 'FIRST_PASS_UNKNOWN', missingInputs }] });
    return completionEligibility([assessMethodContract(dir), assessSolverReceipts(dir)], dir)
      .inputBlockedGaps.flatMap(gap => gap.requirements || []).map(x => x.source);
  };
  const other = { ...need, source: '乙市' };
  const current = { ...need, source: '数据/input.json', status: 'RESOLVED', acquisitionStatus: 'AVAILABLE' };
  receipt();
  plan([current]);
  assert.deepEqual(pending([need]), []);
  assert.deepEqual(pending([need, other]), ['甲市', '乙市']);
  assert.deepEqual(pending([{ ...need, id: 'a' }, { ...other, id: 'b' }]), ['甲市', '乙市']);
  plan([{ ...current, sourceReference: '甲市' }]);
  assert.deepEqual(pending([need, other]), ['乙市']);
  plan([{ ...current, id: 'a' }]);
  assert.deepEqual(pending([{ ...need, id: 'a' }, { ...other, id: 'b' }]), ['乙市']);
  plan([{ ...current, source: '数据/INPUT.json' }]);
  assert.deepEqual(pending([need]), process.platform === 'win32' ? [] : ['甲市']);
});
