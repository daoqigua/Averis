'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

const kernel = path.resolve(__dirname, '../vendor/kernel-src');
const runnerSource = fs.readFileSync(path.join(kernel, 'src/services/task/runner.js'), 'utf8');
const { assessQuestionFirstPass } = require(path.join(kernel, 'src/services/modeling-v3/question-progress.js'));
const { completionEligibility } = require(path.join(kernel, 'src/services/modeling-v3/general-capability.js'));
const {
  blockingGaps,
  canHandOffScientificReview,
  summarizeGaps,
  buildCapabilityContinuationPrompt,
  buildQuestionFirstPassContinuationPrompt,
} = require(path.join(kernel, 'src/services/modeling-v3/completion-gate.js'));

function writeJson(filePath, value) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(value, null, 2) + '\n', 'utf8');
}

function writeOutputAndReceipt(workDir, questionDirectory, exitCode) {
  const resultDir = path.join(workDir, '求解', questionDirectory, '结果');
  fs.mkdirSync(resultDir, { recursive: true });
  const outputPath = path.join(resultDir, 'solution.json');
  if (exitCode === 0) fs.writeFileSync(outputPath, '{"localFixture":true}\n', 'utf8');
  writeJson(path.join(resultDir, 'run-manifest.json'), {
    schemaVersion: 'modeling-v3.run-manifest.1',
    solver: { id: 'test-fixture', kind: 'python', exitCode },
    outputs: [{ path: path.relative(workDir, outputPath).replace(/\\/g, '/') }],
    startedAt: '2026-12-28T14:26:14.935Z',
    finishedAt: '2026-12-28T14:26:15.035Z',
  });
}

function prepareWorkspace(workDir, statuses = {}) {
  const solveDir = path.join(workDir, '求解');
  const paperDir = path.join(workDir, '论文');
  fs.mkdirSync(solveDir, { recursive: true });
  fs.mkdirSync(paperDir, { recursive: true });
  writeJson(path.join(workDir, '题目', 'problem-spec.json'), {
    schemaVersion: 'modeling-v3.problem-spec.2',
    questions: [{ id: '问题一', index: 1 }, { id: '问题二', index: 2 }],
  });
  writeJson(path.join(solveDir, 'model-plan.json'), { models: [{ question: '问题一' }, { question: '问题二' }] });
  fs.writeFileSync(
    path.join(solveDir, '求解计划.md'),
    '问题一：独立处理输入并记录一次首轮执行。\n问题二：独立处理输入并记录一次首轮执行。\n'.padEnd(240, '计划内容'),
    'utf8',
  );
  for (const questionDirectory of ['问题一', '问题二']) {
    const questionDir = path.join(solveDir, questionDirectory);
    fs.mkdirSync(questionDir, { recursive: true });
    fs.writeFileSync(path.join(questionDir, '求解.py'), '# local test fixture\n', 'utf8');
  }
  fs.writeFileSync(path.join(paperDir, '论文.tex'), '%'.padEnd(1100, 'x'), 'utf8');
  fs.writeFileSync(path.join(paperDir, '1.问题重述.tex'), '% question\n', 'utf8');
  fs.writeFileSync(path.join(paperDir, '8.参考文献.tex'), '% references\n', 'utf8');
  fs.writeFileSync(path.join(paperDir, '论文.pdf'), Buffer.alloc(32, 1));

  for (const [questionDirectory, firstPassStatus] of Object.entries(statuses)) {
    if (firstPassStatus === 'FIRST_PASS_PASS') writeOutputAndReceipt(workDir, questionDirectory, 0);
    if (firstPassStatus === 'FIRST_PASS_FAIL') writeOutputAndReceipt(workDir, questionDirectory, 7);
  }
  if (Object.values(statuses).includes('FIRST_PASS_UNKNOWN')) {
    writeJson(path.join(solveDir, 'question-first-pass.json'), {
      schemaVersion: 'modeling-v3.question-first-pass.1',
      questions: Object.entries(statuses).map(([question, status]) => ({
        question,
        firstPassStatus: status,
        reason: '关键材料缺失',
        missingInputs: status === 'FIRST_PASS_UNKNOWN' ? [{
          description: '不可替代的用户实验附件',
          source: '用户提供的私有实验记录',
          sourceType: 'required_attachment',
          acquisitionStatus: 'ATTACHMENT_MISSING',
          impact: '缺少该记录无法核实这问的题设边界值',
        }] : [],
      })),
    });
  }
}

function makeEvidence({ repairGap = false, waitingForMaterial = false, scientificReview = false, scientificFailure = false } = {}) {
  const scientificStatus = scientificFailure ? 'FAIL' : scientificReview ? 'REVIEW_REQUIRED' : 'UNKNOWN';
  const validationEligibility = scientificReview || scientificFailure
    ? completionEligibility([{
      id: 'validation_integrity',
      status: scientificStatus,
      reason: 'VALIDATION_INTEGRITY_NOT_CLOSED',
      evidence: {
        questions: [{
          question: '问题一',
          status: scientificStatus,
          reason: scientificFailure ? 'MATHEMATICAL_VALIDATION_FAILED' : 'INDEPENDENT_VALIDATION_MISSING',
          highestLevel: 'V1',
          caseExecutionStatus: 'PASS',
          failedCaseCount: scientificFailure ? 1 : 0,
        }],
      },
    }])
    : null;
  const humanReviewGaps = waitingForMaterial
    ? [{ capabilityId: 'paper_traceability', status: 'REVIEW_REQUIRED', reason: 'HUMAN_REVIEW_RECORD_MISSING', questions: ['问题一'] }]
    : validationEligibility?.humanReviewGaps || [];
  const inputBlockedGaps = waitingForMaterial
    ? [{
      capabilityId: 'method_contract',
      status: 'UNKNOWN',
      reason: 'REQUIRED_MODEL_INPUTS_MISSING',
      questions: ['问题一'],
      requirements: [{ description: '不可替代的用户实验附件', source: '用户提供的私有实验记录' }],
    }]
    : [];
  const repairableGaps = repairGap
    ? [{ capabilityId: 'method_contract', status: 'FAIL', reason: 'LOCAL_VALIDATION_CASE_FAILED', questions: ['问题一'] }]
    : validationEligibility?.repairableGaps || [];
  return {
    validation: { status: scientificStatus },
    lifecycle: {
      scientificValidationStatus: scientificStatus,
      completionStatus: waitingForMaterial ? 'INCOMPLETE' : scientificFailure ? 'FAIL' : 'PARTIAL',
      finalStatus: scientificFailure ? 'FAIL' : 'REVIEW_REQUIRED',
      executionStatus: 'COMPLETED',
    },
    quality: { status: scientificFailure ? 'FAIL' : 'PASS' },
    generalCapabilities: {
      enforced: true,
      completionEligible: validationEligibility ? validationEligibility.eligible : !repairGap && !waitingForMaterial,
      completionStatus: repairGap ? 'INCOMPLETE' : waitingForMaterial ? 'INCOMPLETE' : validationEligibility?.completionStatus || 'PARTIAL',
      status: repairGap || scientificFailure ? 'FAIL' : waitingForMaterial ? 'INCOMPLETE' : 'REVIEW_REQUIRED',
      capabilities: scientificReview || scientificFailure ? [{
        id: 'validation_integrity',
        status: scientificStatus,
        evidence: {
          questions: [{
            question: '问题一',
            status: scientificStatus,
            reason: scientificFailure ? 'MATHEMATICAL_VALIDATION_FAILED' : 'INDEPENDENT_VALIDATION_MISSING',
            highestLevel: 'V1',
            caseExecutionStatus: 'PASS',
            failedCaseCount: scientificFailure ? 1 : 0,
          }],
        },
      }] : [],
      repairableGaps,
      humanReviewGaps,
      inputBlockedGaps,
    },
  };
}

function createRunnerFixture(workDir, queryPlan, evidenceForRun) {
  const emitted = [];
  const queryCalls = [];
  const taskLogUpdates = [];
  const wsState = { status: 'running' };
  const abortController = new AbortController();
  const moduleByRequest = {
    electron: { app: { getPath: () => path.join(workDir, '.user-data') } },
    '../../core/safe-path': { toShortPath: value => value },
    '../../env/python': {
      ensure: async () => {},
      getPythonEnvDir: () => null,
      getStatus: () => ({ ready: false, binDir: null }),
      parseMissingModule: () => null,
      mapModuleToPackage: () => '',
      installPackage: async () => ({ success: false }),
    },
    '../../env/latex': { getStatus: () => ({ installed: false }), installPackage: async () => ({ success: false }) },
    '../proxy': { disableServerProxyMode() {} },
    '../resource-resolution': { resolveTaskResources() {} },
    '../workbench-service': { beginRun: () => 'fixture-run', runEvent: () => null, endRun() {} },
    './executable': { resolveClaudeCodeExecutable: () => null, isPackagedAsarRuntime: () => false, getClaudeExecutableDiagnostics: () => '' },
    './watcher': { startFileWatcher() {}, stopFileWatcher() {} },
    './rework-guard': { readReworkGuard: () => ({}), writeReworkGuard() {}, clearReworkGuard() {}, reworkIsStuck: () => false, buildReworkSignature: evidence => JSON.stringify(evidence) },
    './prompt': { normalizeError: String, getResultErrorMessage: () => '' },
    '../../core/database': {
      getSetting(key, fallback) {
        if (key === 'aiNetwork') return '1';
        return fallback;
      },
    },
    '../../core/config': { maxTurns: 50, modifyMaxTurns: 10, totalTimeoutMs: 60000, stuckTimeoutMs: 60000, bashToolTimeoutMs: 10000, modelingCostRates: {}, getTaskMemoryFile: () => '任务记忆.solve.md' },
    '../modeling-v3/artifact-manifest': { buildArtifactManifest: () => ({}), writeArtifactManifest() {} },
    '../modeling-v3/task-ledger': {
      createLedger: () => ({ observe() {}, recordFailure() {}, drain: () => [], summary: () => null, snapshot: () => ({}), liveUsage: () => ({ inputTokens: 1, outputTokens: 1 }) }),
      sanitizeError: value => String(value),
    },
    './stream-recovery': {
      readTaskStream: query => query,
      canResumeStream: () => false,
      streamFailureMessage: value => String(value),
    },
    '../modeling-v3/provider-usage': { inferProviderFromConfig: () => 'fixture' },
    './survey-prompt': { isSurveyWorkspace: () => false },
    '../modeling-v3/cost-recorder': {
      normalizeUsage: () => null,
      buildUsageRecord: ({ inputTokens, outputTokens, usageSource, retries, requestTracking }) => ({
        usageSource, inputTokens, outputTokens, cacheReadTokens: null, cacheWriteTokens: null, estimatedCost: 0, retries, requestTracking,
      }),
    },
    '../modeling-v3/local-validation': {
      runModelingPostRun: async (_directory, _pythonEnv, options) => evidenceForRun(options),
    },
    '../modeling-v3/question-progress': { assessQuestionFirstPass },
    '../modeling-v3/general-capability': { taskContractVersion: () => 1 },
    '../modeling-v3/completion-gate': { blockingGaps, canHandOffScientificReview, summarizeGaps, buildCapabilityContinuationPrompt, buildQuestionFirstPassContinuationPrompt },
    '../modeling-v3/provenance': {
      startAttempt: () => ({}), finishAttempt() {}, listFiles: require(path.join(kernel, 'src/services/modeling-v3/provenance')).listFiles, readProvenance: () => ({}), isImmutableInput: () => false,
    },
    '../modeling-v3/retry-policy': { classifyApiError: () => ({ status: null, kind: 'unknown', retryable: false }) },
    './index-scanner': { generateModifyIndex() {} },
    '../modeling-v3/provider-billing': { finishTask: async () => {} },
    '../../core/logger': { log() {}, warn() {}, error() {} },
  };
  const taskContext = vm.createContext({
    require(request) {
      if (request === 'path') return path;
      if (request === 'fs') return fs;
      if (Object.hasOwn(moduleByRequest, request)) return moduleByRequest[request];
      throw new Error('Unexpected runner dependency ' + request);
    },
    module: { exports: {} },
    exports: {},
    console: { log() {}, warn() {}, error() {} },
    process,
    URL,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    Date,
    Math,
    JSON,
    Map,
    Set,
    Promise,
  });
  vm.runInContext(runnerSource, taskContext, { filename: path.join(kernel, 'src/services/task/runner.js') });
  const runner = taskContext.module.exports.createRunner({
    config: { maxTurns: 20, modifyMaxTurns: 10, totalTimeoutMs: 60000, stuckTimeoutMs: 60000, bashToolTimeoutMs: 10000, modelingCostRates: {} },
    getProjectPath: () => workDir,
    getAbortController: () => abortController,
    isRunning: () => true,
    setTaskState() {},
    getMainWindow: () => ({ isDestroyed: () => false, webContents: { send: (_channel, event) => emitted.push(event) } }),
    workspace: {
      readWsState: () => ({ ...wsState }),
      writeWsState: (_directory, patch) => Object.assign(wsState, patch),
      recordStep() {}, recordFileOp() {}, markTaskStage() {}, stopCheckpoint() {}, purgeAgentScripts() {},
      markTaskStopped(_directory, status) { wsState.status = status; },
      markTaskError(_directory, { message }) { wsState.status = 'error'; wsState.errorMessage = message; },
      markTaskCompleted() { wsState.status = 'completed'; },
    },
    db: {
      getSetting(key, fallback) { return key === 'aiNetwork' ? '1' : fallback; },
      prepare(sql) { return { run: (...args) => taskLogUpdates.push({ sql, args }) }; },
    },
  });
  const query = ({ prompt, options }) => {
    queryCalls.push({ prompt, options });
    const messages = queryPlan(queryCalls.length, { prompt, options });
    return {
      close: async () => {},
      async *[Symbol.asyncIterator]() {
        for (const message of messages) yield message;
      },
    };
  };
  return {
    run: values => runner({
      query,
      apiConfig: { model: 'fixture-model', baseURL: 'https://model.fixture.example/v1', apiKey: 'fixture', discussionMode: false },
      effort: 'high',
      networkEnabled: false,
      workDir,
      effectiveWorkDir: workDir,
      effectiveEnvPath: null,
      prompt: 'Test complete queue and preserve scientific uncertainty',
      isModify: false,
      hasProject: true,
      taskLogId: 'fixture-task',
      resumeSessionId: null,
      ...values,
    }),
    queryCalls,
    emitted,
    taskLogUpdates,
    wsState,
  };
}

function resultMessages(sessionId, toolNames = ['Bash', 'WebSearch', 'WebFetch']) {
  return [
    { type: 'system', subtype: 'init', session_id: sessionId, tools: toolNames },
    { type: 'result', subtype: 'success', is_error: false, session_id: sessionId, num_turns: 1, duration_ms: 1, usage: { input_tokens: 1, output_tokens: 1 }, result: 'fixture turn complete' },
  ];
}

test('createRunner continues all question first passes, then repairs, while keeping network policy and scientific UNKNOWN', async () => {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'averis-runner-queue-'));
  try {
    prepareWorkspace(workDir);
    let postRunCalls = 0;
    const fixture = createRunnerFixture(workDir, (runNumber, { prompt, options }) => {
      assert.equal(options.env.HTTPS_PROXY, 'http://127.0.0.1:1', 'provided offline policy must override db fallback');
      if (runNumber === 1) {
        writeOutputAndReceipt(workDir, '问题一', 7);
        return resultMessages('session-1');
      }
      if (runNumber === 2) {
        assert.match(prompt, /全题首轮求解队列/);
        assert.match(prompt, /问题二/);
        assert.equal(assessQuestionFirstPass(workDir).questions[0].firstPassStatus, 'FIRST_PASS_FAIL');
        writeOutputAndReceipt(workDir, '问题二', 0);
        return resultMessages('session-2');
      }
      if (runNumber === 3) {
        assert.match(prompt, /完成前证据门/);
        assert.match(prompt, /method_contract/);
        assert.deepEqual(assessQuestionFirstPass(workDir).questions.map(item => item.firstPassStatus), ['FIRST_PASS_FAIL', 'FIRST_PASS_PASS']);
        writeOutputAndReceipt(workDir, '问题一', 0);
        return resultMessages('session-3');
      }
      assert.fail('Runner made an unexpected extra SDK call');
    }, options => {
      postRunCalls++;
      return makeEvidence({ repairGap: options.finalize !== true && postRunCalls === 1 });
    });

    await fixture.run();

    assert.equal(fixture.queryCalls.length, 3, JSON.stringify({ prompts: fixture.queryCalls.map(item => item.prompt), status: fixture.wsState, events: fixture.emitted.map(item => ({ type: item.type, status: item.payload?.status, message: item.payload?.message })) }));
    assert.deepEqual(fixture.queryCalls.map(item => item.options.resume), [undefined, 'session-1', 'session-2']);
    assert.equal(fixture.wsState.status, 'completed');
    assert.deepEqual(JSON.parse(JSON.stringify(fixture.wsState.agentCapabilities)), { networkEnabled: false, tools: ['Bash', 'WebSearch', 'WebFetch'] });
    assert.deepEqual(assessQuestionFirstPass(workDir).questions.map(item => item.firstPassStatus), ['FIRST_PASS_PASS', 'FIRST_PASS_PASS']);
    const done = fixture.emitted.find(event => event.type === 'done');
    assert.ok(done);
    assert.equal(done.payload.scientificValidationStatus, 'UNKNOWN');
    assert.equal(done.payload.finalStatus, 'REVIEW_REQUIRED');
    assert.notEqual(done.payload.scientificValidationStatus, 'PASS');
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
});

test('createRunner retries when a later diagnostic changes outside the common summary fields', async () => {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'averis-runner-deep-result-progress-'));
  try {
    prepareWorkspace(workDir, { '问题一': 'FIRST_PASS_PASS', '问题二': 'FIRST_PASS_PASS' });
    let lastDiagnostic = 0;
    writeJson(path.join(workDir, '求解', '问题一', '结果', 'summary.json'), {
      metrics: { stableValue: 1 }, diagnostics: { stage: lastDiagnostic },
    });
    const fixture = createRunnerFixture(workDir, runNumber => {
      assert.ok(runNumber <= 4, 'the runner should stop after a repeated complete result state');
      if (runNumber >= 2) lastDiagnostic = Math.min(runNumber - 1, 2);
      writeJson(path.join(workDir, '求解', '问题一', '结果', 'summary.json'), {
        metrics: { stableValue: 1 }, diagnostics: { stage: lastDiagnostic },
      });
      return resultMessages('session-result-progress-' + runNumber);
    }, options => {
      return makeEvidence({ repairGap: options.finalize !== true });
    });

    await fixture.run();

    assert.equal(fixture.queryCalls.length, 3);
    assert.equal(fixture.wsState.status, 'completed');
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
});

test('createRunner accepts a recorded analytical derivation without forcing a Python script', async () => {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'averis-runner-analytic-'));
  try {
    prepareWorkspace(workDir);
    writeJson(path.join(workDir, '求解', 'model-plan.json'), {
      models: [
        { question: '问题一', solutionMode: 'analytical' },
        { question: '问题二', solutionMode: 'computational' },
      ],
    });
    fs.rmSync(path.join(workDir, '求解', '问题一', '求解.py'), { force: true });
    const artifact = path.join(workDir, '求解', '问题一', '结果', '解析推导.md');
    fs.mkdirSync(path.dirname(artifact), { recursive: true });
    fs.writeFileSync(artifact, '# 闭式推导\n写出关系式、边界条件和适用范围。\n', 'utf8');
    writeOutputAndReceipt(workDir, '问题二', 0);
    writeJson(path.join(workDir, '求解', 'question-first-pass.json'), {
      schemaVersion: 'modeling-v3.question-first-pass.1',
      questions: [
        {
          question: '问题一',
          firstPassStatus: 'FIRST_PASS_ANALYTIC',
          reason: '闭式推导已记录，尚待科学复核',
          analytic: {
            method: '由题设关系式进行解析推导',
            artifactPath: '求解/问题一/结果/解析推导.md',
          },
        },
        { question: '问题二', firstPassStatus: 'FIRST_PASS_PASS', reason: '脚本执行完成' },
      ],
    });
    const fixture = createRunnerFixture(workDir, runNumber => {
      assert.equal(runNumber, 1, 'analytic first-pass evidence should not trigger a false-incomplete continuation');
      return resultMessages('session-analytic');
    }, () => makeEvidence());

    await fixture.run();

    assert.equal(fixture.queryCalls.length, 1);
    assert.equal(fixture.wsState.status, 'completed');
    const done = fixture.emitted.find(event => event.type === 'done');
    assert.ok(done);
    assert.equal(done.payload.scientificValidationStatus, 'UNKNOWN');
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
});

test('createRunner attempts an evidence repair before handing off a complete draft with V1 scientific review', async () => {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'averis-runner-science-review-'));
  try {
    prepareWorkspace(workDir, { '问题一': 'FIRST_PASS_PASS', '问题二': 'FIRST_PASS_PASS' });
    const fixture = createRunnerFixture(workDir, runNumber => {
      assert.ok(runNumber <= 2, 'scientific review receives a bounded evidence-repair attempt');
      if (runNumber === 2) assert.match(fixture.queryCalls[1].prompt, /validation_integrity/);
      return resultMessages(`session-science-review-${runNumber}`);
    }, () => makeEvidence({ scientificReview: true }));

    await fixture.run();

    assert.equal(fixture.queryCalls.length, 2);
    assert.equal(fixture.wsState.status, 'completed', JSON.stringify({ state: fixture.wsState, events: fixture.emitted.map(event => ({ type: event.type, status: event.payload?.status, message: event.payload?.message, completionStatus: event.payload?.completionStatus, reviewGaps: event.payload?.reviewGaps })) }));
    const done = fixture.emitted.find(event => event.type === 'done');
    assert.ok(done);
    assert.equal(done.payload.completionStatus, 'PARTIAL');
    assert.equal(done.payload.scientificValidationStatus, 'REVIEW_REQUIRED');
    assert.equal(done.payload.finalStatus, 'REVIEW_REQUIRED');
    assert.deepEqual(JSON.parse(JSON.stringify(done.payload.blockingGaps)), []);
    assert.equal(done.payload.reviewGaps[0].capabilityId, 'validation_integrity');
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
});

test('createRunner repairs a scientific failure before handing off the complete draft if validation stays unresolved', async () => {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'averis-runner-science-failure-'));
  try {
    prepareWorkspace(workDir, { '问题一': 'FIRST_PASS_PASS', '问题二': 'FIRST_PASS_PASS' });
    const fixture = createRunnerFixture(workDir, runNumber => {
      assert.ok(runNumber <= 2, 'a mathematical validation failure should receive a bounded repair attempt');
      if (runNumber === 2) assert.match(fixture.queryCalls[1].prompt, /validation_integrity/);
      return resultMessages('session-science-failure');
    }, () => makeEvidence({ scientificFailure: true }));

    await fixture.run();

    assert.equal(fixture.queryCalls.length, 2);
    assert.equal(fixture.wsState.status, 'completed');
    const done = fixture.emitted.find(event => event.type === 'done');
    assert.ok(done);
    assert.equal(done.payload.completionStatus, 'PARTIAL');
    assert.equal(done.payload.scientificValidationStatus, 'FAIL');
    assert.equal(done.payload.finalStatus, 'FAIL');
    assert.deepEqual(JSON.parse(JSON.stringify(done.payload.blockingGaps)), []);
    assert.equal(done.payload.reviewGaps[0].capabilityId, 'validation_integrity');
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
});

test('createRunner trusts a successful execution receipt instead of requiring a Python filename', async () => {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'averis-runner-other-solver-'));
  try {
    prepareWorkspace(workDir);
    fs.rmSync(path.join(workDir, '求解', '问题一', '求解.py'), { force: true });
    writeOutputAndReceipt(workDir, '问题一', 0);
    writeOutputAndReceipt(workDir, '问题二', 0);
    const fixture = createRunnerFixture(workDir, runNumber => {
      assert.equal(runNumber, 1, 'successful receipts should let the completion evidence gate inspect the task');
      return resultMessages('session-other-solver');
    }, () => makeEvidence());

    await fixture.run();

    assert.equal(fixture.queryCalls.length, 1);
    assert.equal(fixture.wsState.status, 'completed');
    assert.ok(fixture.emitted.some(event => event.type === 'done'));
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
});

test('createRunner finishes as waiting_material and persists that database state for missing required inputs', async () => {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'averis-runner-waiting-'));
  try {
    prepareWorkspace(workDir, { '问题一': 'FIRST_PASS_UNKNOWN', '问题二': 'FIRST_PASS_PASS' });
    const fixture = createRunnerFixture(workDir, () => resultMessages('session-waiting'), () => makeEvidence({ waitingForMaterial: true }));

    await fixture.run();

    assert.equal(fixture.queryCalls.length, 1);
    assert.equal(fixture.wsState.status, 'waiting_material');
    const stateEvent = fixture.emitted.find(event => event.type === 'state');
    assert.equal(stateEvent.payload.status, 'waiting_material');
    assert.deepEqual(JSON.parse(JSON.stringify(stateEvent.payload.humanReviewGaps)), [{ capabilityId: 'paper_traceability', status: 'REVIEW_REQUIRED', reason: 'HUMAN_REVIEW_RECORD_MISSING', questions: ['问题一'] }]);
    const databaseState = fixture.taskLogUpdates.find(item => item.sql.includes('UPDATE task_logs SET status = ?') && item.args[0] === 'waiting_material');
    assert.ok(databaseState, 'task_logs state must persist waiting_material rather than error');
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
});

test('runner sees real result changes, ignores receipt churn and saves usage before final checks', async t => {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'averis-runner-progress-'));
  t.after(() => fs.rmSync(workDir, { recursive: true, force: true }));
  prepareWorkspace(workDir, { '问题一': 'FIRST_PASS_PASS', '问题二': 'FIRST_PASS_PASS' });
  const solve = path.join(workDir, '求解');
  const results = path.join(solve, '问题二', '结果');
  let ledgerAtValidation = false;
  const fixture = createRunnerFixture(workDir, index => {
    fs.writeFileSync(path.join(results, 'summary.json'), JSON.stringify({ value: Math.min(index, 2) }));
    fs.writeFileSync(path.join(results, 'validation-input.json'), JSON.stringify({ generatedAt: index }));
    return resultMessages('session-change-' + index);
  }, options => {
    if (options.finalize) ledgerAtValidation = fs.existsSync(path.join(solve, 'model-usage-ledger.json'));
    return makeEvidence({ scientificReview: true });
  });
  await fixture.run();
  assert.equal(fixture.queryCalls.length, 3);
  assert.ok(ledgerAtValidation);
  assert.equal(fixture.emitted.find(event => event.type === 'done').payload.completionStatus, 'PARTIAL');
});

test('rewording the paper and solver comments cannot fund another identical repair', async t => {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'averis-text-churn-'));
  t.after(() => fs.rmSync(workDir, { recursive: true, force: true }));
  prepareWorkspace(workDir, { '问题一': 'FIRST_PASS_PASS', '问题二': 'FIRST_PASS_PASS' });
  const fixture = createRunnerFixture(workDir, round => {
    fs.appendFileSync(path.join(workDir, '论文', '论文.tex'), '% different wording ' + round);
    fs.appendFileSync(path.join(workDir, '求解', '问题一', '求解.py'), '# note ' + round);
    return resultMessages('churn-' + round);
  }, () => makeEvidence({ scientificReview: true }));
  await fixture.run();
  assert.equal(fixture.queryCalls.length, 2);
  assert.equal(fixture.emitted.find(event => event.type === 'done').payload.completionStatus, 'PARTIAL');
});

test('ongoing numerical jitter with identical unresolved checks allows only one extra comparison', async t => {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'averis-jitter-'));
  t.after(() => fs.rmSync(workDir, { recursive: true, force: true }));
  prepareWorkspace(workDir, { '问题一': 'FIRST_PASS_PASS', '问题二': 'FIRST_PASS_PASS' });
  const fixture = createRunnerFixture(workDir, round => {
    writeJson(path.join(workDir, '求解', '问题一', '结果', 'summary.json'), { metrics: { probability: round / 100 } });
    return resultMessages('random-' + round);
  }, () => makeEvidence({ scientificReview: true }));
  await fixture.run();
  assert.equal(fixture.queryCalls.length, 3);
});
