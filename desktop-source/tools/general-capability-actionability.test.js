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
      startedAt: '2026-12-28T14:26:14.935Z',
      finishedAt: '2026-12-28T14:26:15.035Z',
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

test('versioned run receipts with placeholder timing require review', () => {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'averis-run-manifest-time-'));
  try {
    const inputPath = path.join(workDir, '数据', 'input.json');
    const outputPath = path.join(workDir, '求解', '问题一', '结果', 'result.json');
    fs.mkdirSync(path.dirname(inputPath), { recursive: true });
    fs.mkdirSync(path.dirname(outputPath), { recursive: true });
    fs.writeFileSync(inputPath, '{"input":1}\n', 'utf8');
    fs.writeFileSync(outputPath, '{"result":1}\n', 'utf8');
    const hashFile = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
    writeJson(path.join(workDir, '题目', 'problem-spec.json'), {
      schemaVersion: 'modeling-v3.problem-spec.2',
      questions: [{ id: '问题一', index: 1 }],
    });
    writeJson(path.join(workDir, '求解', '问题一', '结果', 'run-manifest.json'), {
      schemaVersion: 'modeling-v3.run-manifest.1',
      taskId: 'fixture-task',
      question: '问题一',
      solver: { id: 'fixture', kind: 'python', version: '3.12', command: 'python solve.py', exitCode: 0 },
      parametersSha256: hashFile(inputPath),
      inputs: [{ path: path.relative(workDir, inputPath).replace(/\\/g, '/'), sha256: hashFile(inputPath) }],
      outputs: [{ path: path.relative(workDir, outputPath).replace(/\\/g, '/'), sha256: hashFile(outputPath) }],
      startedAt: 'see actual per-run timing in run-log.txt',
      finishedAt: 'see actual per-run timing in run-log.txt',
    });

    const receipts = assessSolverReceipts(workDir);

    assert.equal(receipts.status, 'REVIEW_REQUIRED');
    assert.equal(receipts.evidence.questions[0].reason, 'RUN_MANIFEST_TIME_INVALID');
    assert.ok(receipts.evidence.questions[0].problems.some(item => item.reason === 'RUN_MANIFEST_TIME_INVALID'));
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

test('reported unavailable public data stays under review and is never shown as waiting for the user', () => {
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

  assert.deepEqual(eligibility.inputBlockedGaps, []);
  assert.deepEqual(eligibility.repairableGaps, []);
  assert.equal(eligibility.humanReviewGaps[0].reason, 'PUBLIC_SOURCE_UNAVAILABLE');
  assert.equal(eligibility.completionStatus, 'PARTIAL');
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

