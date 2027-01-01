'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

const kernel = path.resolve(__dirname, '../vendor/kernel-src');
const { createStore } = require(path.join(kernel, 'src/services/workbench-service.js'));
const runnerSource = fs.readFileSync(path.join(kernel, 'src/services/task/runner.js'), 'utf8');
const { assessQuestionFirstPass, questionKey } = require(path.join(kernel, 'src/services/modeling-v3/question-progress.js'));
const { completionEligibility } = require(path.join(kernel, 'src/services/modeling-v3/general-capability.js'));
const {
  blockingGaps,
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

function makeEvidence({ repairGap = false, waitingForMaterial = false, scientificReview = false } = {}) {
  const validationEligibility = scientificReview
    ? completionEligibility([{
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
    validation: { status: scientificReview ? 'REVIEW_REQUIRED' : 'UNKNOWN' },
    lifecycle: {
      scientificValidationStatus: scientificReview ? 'REVIEW_REQUIRED' : 'UNKNOWN',
      completionStatus: waitingForMaterial ? 'INCOMPLETE' : 'PARTIAL',
      finalStatus: 'REVIEW_REQUIRED',
      executionStatus: 'COMPLETED',
    },
    quality: { status: 'PASS' },
    generalCapabilities: {
      enforced: true,
      completionEligible: validationEligibility ? validationEligibility.eligible : !repairGap && !waitingForMaterial,
      completionStatus: repairGap ? 'INCOMPLETE' : waitingForMaterial ? 'INCOMPLETE' : validationEligibility?.completionStatus || 'PARTIAL',
      status: repairGap ? 'FAIL' : waitingForMaterial ? 'INCOMPLETE' : 'REVIEW_REQUIRED',
      capabilities: scientificReview ? [{
        id: 'validation_integrity',
        status: 'REVIEW_REQUIRED',
        evidence: {
          questions: [{
            question: '问题一',
            status: 'REVIEW_REQUIRED',
            reason: 'INDEPENDENT_VALIDATION_MISSING',
            highestLevel: 'V1',
            caseExecutionStatus: 'PASS',
            failedCaseCount: 0,
          }],
        },
      }] : [],
      repairableGaps,
      humanReviewGaps,
      inputBlockedGaps,
    },
  };
}

function createRunnerFixture(workDir, queryPlan, evidenceForRun, assembled = false) {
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
    '../workbench-service': createStore(path.join(workDir, '.user-data'), { projectAllowed: candidate => candidate === workDir }),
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
      ...require(path.join(kernel, 'src/services/modeling-v3/local-validation')),
      runModelingPostRun: async (_directory, _pythonEnv, options) => evidenceForRun(options),
    },
    '../modeling-v3/question-progress': { assessQuestionFirstPass, questionKey },
    '../modeling-v3/general-capability': { taskContractVersion: () => 1 },
    '../modeling-v3/completion-gate': { blockingGaps, summarizeGaps, buildCapabilityContinuationPrompt, buildQuestionFirstPassContinuationPrompt },
    '../modeling-v3/provenance': {
      startAttempt: () => ({}), finishAttempt() {}, listFiles: () => [], readProvenance: () => ({}), isImmutableInput: () => false,
    },
    '../modeling-v3/retry-policy': { classifyApiError: () => ({ status: null, kind: 'unknown', retryable: false }) },
    './index-scanner': { generateModifyIndex() {} },
    '../modeling-v3/provider-billing': { finishTask: async () => {} },
    '../../core/logger': { log() {}, warn() {}, error() {} },
  };
  if (assembled) {
    for (const name of ['provenance', 'artifact-manifest']) {
      moduleByRequest['../modeling-v3/' + name] = require(path.join(kernel, 'src/services/modeling-v3', name));
    }
  }
  const taskContext = vm.createContext({
    Buffer,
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
  const file = path.resolve(__dirname, '../dist/kernel/src/services/task/runner.js');
  vm.runInContext(assembled ? fs.readFileSync(file, 'utf8') : runnerSource, taskContext, { filename: file });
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
    assert.ok(done.payload.runId && done.payload.attemptId && done.payload.sequence > 0);
    assert.equal(done.payload.finalStatus, 'REVIEW_REQUIRED');
    assert.notEqual(done.payload.scientificValidationStatus, 'PASS');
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

test('createRunner tries V1 evidence repair once, then delivers partial review if it makes no progress', async () => {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'averis-runner-science-review-'));
  try {
    prepareWorkspace(workDir, { '问题一': 'FIRST_PASS_PASS', '问题二': 'FIRST_PASS_PASS' });
    const fixture = createRunnerFixture(workDir, runNumber => {
      assert.ok(runNumber <= 2, 'a repeated scientific review gap must not cause an open retry loop');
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

test('a solver comment about reading data never triggers a directory removal request', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'averis-data-comment-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  prepareWorkspace(dir, { '问题一': 'FIRST_PASS_PASS', '问题二': 'FIRST_PASS_PASS' });
  fs.writeFileSync(path.join(dir, '求解/问题二/求解.py'), '# 读数据后按日统计订单\nprint(sum([1,2]))\n');
  const fixture = createRunnerFixture(dir, () => resultMessages('data'), () => makeEvidence());
  await fixture.run();
  assert.equal(fixture.wsState.status, 'completed');
  assert.equal(fixture.queryCalls.length, 1);
});

test('a scientific review handoff keeps a separate required attachment pending', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'averis-review-material-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  prepareWorkspace(dir, { '问题一': 'FIRST_PASS_UNKNOWN', '问题二': 'FIRST_PASS_PASS' });
  const fixture = createRunnerFixture(dir, () => resultMessages('mixed'), () => {
    const evidence = makeEvidence({ scientificReview: true, waitingForMaterial: true });
    evidence.generalCapabilities.capabilities[0].evidence.questions[0].question = '问题二';
    return evidence;
  });
  await fixture.run();
  assert.equal(fixture.wsState.status, 'waiting_material');
  assert.ok(!fixture.emitted.some(event => event.type === 'done'));
  assert.match(fixture.emitted.find(event => event.type === 'state').payload.missingItems[0], /用户实验附件/);
});

test('a new method gap in the final report cannot inherit an earlier review handoff', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'averis-final-gate-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  prepareWorkspace(dir, { '问题一': 'FIRST_PASS_PASS', '问题二': 'FIRST_PASS_PASS' });
  const fixture = createRunnerFixture(dir, () => resultMessages('changed'),
    options => makeEvidence(options.finalize ? { repairGap: true } : { scientificReview: true }));
  await fixture.run();
  assert.equal(fixture.wsState.status, 'error');
  assert.ok(!fixture.emitted.some(event => event.type === 'done'));
});

function materialMessages() {
  const messages = resultMessages('material');
  const text = 'AVERIS_NEEDS_DATA_V1\n{"version":1,"missingItems":["统计年鉴"]}';
  messages.splice(1, 0, { type: 'assistant', message: { content: [{ type: 'text', text }] } });
  return messages;
}

test('a streamed material request includes initial visible text from the block start', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'averis-streamed-material-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  prepareWorkspace(dir, { '问题一': 'FIRST_PASS_PASS', '问题二': 'FIRST_PASS_PASS' });
  const fixture = createRunnerFixture(dir, () => {
    const messages = materialMessages();
    const [header, data] = messages[1].message.content[0].text.split('\n');
    messages.splice(1, 0, ...[
      { type: 'message_start' },
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text: header } },
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: '\n' + data } },
      { type: 'content_block_stop', index: 0 },
    ].map(event => ({ type: 'stream_event', event })));
    return messages;
  }, () => makeEvidence(), true);
  await fixture.run();
  assert.equal(fixture.wsState.status, 'waiting_material');
  assert.deepEqual(Array.from(fixture.wsState.missingItems), ['统计年鉴']);
});

test('an assembled material pause writes one consistent terminal record and its manifest', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'averis-paused-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  prepareWorkspace(dir, { '问题一': 'FIRST_PASS_PASS', '问题二': 'FIRST_PASS_PASS' });
  const fixture = createRunnerFixture(dir, materialMessages, () => ({
    ...makeEvidence(), quality: { status: 'PASS', statusDimensions: {} }, statusReport: {},
  }), true);
  await fixture.run();
  assert.equal(fixture.wsState.status, 'waiting_material');
  assert.deepEqual(Array.from(fixture.wsState.missingItems), ['统计年鉴']);
  const load = name => JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
  assert.equal(load('求解/task-provenance.json').status, 'waiting_material');
  assert.equal(load('求解/status-report.json').completionStatus, 'NEEDS_MATERIAL');
  assert.equal(load('题目/task-lifecycle.json').executionStatus, 'WAITING_MATERIAL');
  const manifest = load('建模产物清单.json');
  assert.equal(manifest.status, 'waiting_material');
  assert.equal(manifest.quality.completion, 'NEEDS_MATERIAL');
  assert.equal(fixture.emitted.filter(event => event.type === 'state').length, 1);
  assert.equal(fixture.taskLogUpdates.filter(row => row.args[0] === 'waiting_material').length, 1);
});

test('an outstanding material request can pause before PDF compilation without masking other failures', async t => {
  for (const [marker, options, expected] of [
    [true, {}, 'waiting_material'],
    [false, { waitingForMaterial: true }, 'waiting_material'],
    [true, { repairGap: true }, 'error'],
    [false, {}, 'error'],
  ]) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'averis-before-pdf-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    prepareWorkspace(dir, { '问题一': options.waitingForMaterial ? 'FIRST_PASS_UNKNOWN' : 'FIRST_PASS_PASS', '问题二': 'FIRST_PASS_PASS' });
    fs.unlinkSync(path.join(dir, '论文', '论文.pdf'));
    const fixture = createRunnerFixture(dir, marker ? materialMessages : () => resultMessages('no-pdf'), () => {
      const evidence = makeEvidence(options);
      evidence.generalCapabilities.repairableGaps.push(
        { capabilityId: 'paper_traceability', status: 'UNKNOWN', reason: 'PAPER_MISSING' },
        { capabilityId: 'paper_figures', status: 'REVIEW_REQUIRED', reason: 'PAPER_FIGURES_INSUFFICIENT' },
      );
      evidence.generalCapabilities.completionEligible = false;
      return evidence;
    }, true);
    await fixture.run();
    assert.equal(fixture.wsState.status, expected);
    assert.ok(!fixture.emitted.some(event => event.type === 'done'));
    if (expected === 'waiting_material') assert.equal(fixture.queryCalls.length, 1);
  }
});

test('reopening a project preserves incomplete delivery and the material pause independently of validation', async t => {
  const lifecycle = require(path.join(kernel, 'src/services/modeling-v3/task-lifecycle'));
  const { runModelingPostRun, recordMaterialPause } = require(path.join(kernel, 'src/services/modeling-v3/local-validation'));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'averis-reopen-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  prepareWorkspace(dir, { '问题一': 'FIRST_PASS_UNKNOWN', '问题二': 'FIRST_PASS_PASS' });
  const evidence = await runModelingPostRun(dir, null, { contractVersion: 1, finalize: true });
  const validation = evidence.lifecycle.scientificValidationStatus;
  assert.equal(lifecycle.readTaskLifecycle(dir).completionStatus, 'INCOMPLETE');
  recordMaterialPause(dir, evidence);
  const reopened = lifecycle.readTaskLifecycle(dir);
  assert.equal(reopened.completionStatus, 'NEEDS_MATERIAL');
  assert.equal(reopened.executionStatus, 'WAITING_MATERIAL');
  assert.equal(reopened.scientificValidationStatus, validation);
  const report = name => JSON.parse(fs.readFileSync(path.join(dir, '求解', name), 'utf8'));
  assert.equal(report('status-report.json').completionEligible, false);
  assert.equal(report('status-report.json').completionStatus, 'NEEDS_MATERIAL');
  assert.equal(report('quality-report.json').statusDimensions.completionStatus, 'NEEDS_MATERIAL');
});

test('resuming and completing a solve clear previous material requests on disk', t => {
  const create = require(path.join(kernel, 'src/core/workspace')).create;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'averis-material-resume-'));
  const open = () => create(root, 'projects', {});
  const store = open();
  t.after(() => {
    store.stopCheckpoint();
    fs.rmSync(root, { recursive: true, force: true });
  });
  const dir = path.join(root, 'workspace', 'Alpha_2026-12-22_12-00-00');
  fs.mkdirSync(dir, { recursive: true });
  const pause = () => store.writeWsState(dir, {
    status: 'waiting_material', completionStatus: 'NEEDS_MATERIAL', missingItems: ['统计年鉴'],
  }, 'solve');
  const read = () => open().readWsState(dir, 'solve');
  pause();
  assert.deepEqual(read().missingItems, ['统计年鉴']);
  store.markTaskStarted(dir);
  assert.equal(read().status, 'running');
  assert.equal(read().completionStatus, undefined);
  assert.equal(read().missingItems, undefined);
  pause();
  store.markTaskCompleted(dir);
  assert.equal(read().status, 'completed');
  assert.equal(read().completionStatus, undefined);
  assert.equal(read().missingItems, undefined);
});

test('marker-only material requests deduplicate question aliases and keep distinct sources and questions', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'averis-marker-labels-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  prepareWorkspace(dir, { '问题一': 'FIRST_PASS_PASS', '问题二': 'FIRST_PASS_PASS' });
  const items = ['问题1：年报', '问题一：年报', '第 1 问 · 年报', '问题二：年报', '问题一 · 年报 · 乙市'];
  const fixture = createRunnerFixture(dir, () => {
    const messages = materialMessages();
    const block = messages[1].message.content[0];
    block.text = block.text.replace('["统计年鉴"]', JSON.stringify(items));
    return messages;
  }, () => makeEvidence(), true);
  await fixture.run();
  assert.deepEqual(Array.from(fixture.wsState.missingItems), [items[0], items[3], items[4]]);
});

test('structured material requests replace bare duplicates and preserve other questions and items', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'averis-material-labels-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  prepareWorkspace(dir, { '问题一': 'FIRST_PASS_PASS', '问题二': 'FIRST_PASS_PASS' });
  const messages = () => {
    const result = materialMessages();
    result[1].message.content[0].text = result[1].message.content[0].text.replace('["统计年鉴"]', '["统计年鉴","问题一 · 统计年鉴","问题一·公开资料·统计年鉴","问题一：统计年鉴","问题1：统计年鉴","第 1 问：统计年鉴","Q1 · 公开资料 · 统计年鉴 · 旧版年报","公开资料 · 统计年鉴","问题一 · 公开资料 · 统计年鉴 · 旧版年报","问题三 · 统计年鉴","逐月实测值","问题一 · 公开资料 · 统计年鉴 · 其他来源"]');
    return result;
  };
  const fixture = createRunnerFixture(dir, messages, () => {
    const evidence = makeEvidence({ waitingForMaterial: true });
    evidence.generalCapabilities.inputBlockedGaps[0].requirements = [
      { id: 'stats', question: '问题一', description: '统计年鉴', source: '国家统计局', sourceType: 'public_source' },
      { question: '问题二', description: '统计年鉴', source: '地方档案' },
    ];
    evidence.questionFirstPass = { questions: [{ question: '第 1 问', missingInputs: [
      { id: 'stats', description: '统计年鉴', sourceType: 'public_source', source: '旧版年报' },
    ] }] };
    return evidence;
  }, true);
  await fixture.run();
  assert.deepEqual(Array.from(fixture.wsState.missingItems), [
    '问题一 · 公开资料 · 统计年鉴 · 国家统计局', '问题二 · 统计年鉴 · 地方档案', '问题三 · 统计年鉴', '逐月实测值', '问题一 · 公开资料 · 统计年鉴 · 其他来源',
  ]);
});

test('the repair prompt reuses the gaps filtered for a model material request', async t => {
  for (const marker of [true, false]) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'averis-material-repair-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    prepareWorkspace(dir, { '问题一': 'FIRST_PASS_PASS', '问题二': 'FIRST_PASS_PASS' });
    const fixture = createRunnerFixture(dir, marker ? materialMessages : () => resultMessages('control'), () => {
      const evidence = makeEvidence({ repairGap: true });
      evidence.generalCapabilities.repairableGaps.push({
        capabilityId: 'paper_figures', status: 'REVIEW_REQUIRED', reason: 'PAPER_FIGURES_INSUFFICIENT', detail: '问题一 已引用 3 张，缺 3 张',
      });
      return evidence;
    }, true);
    await fixture.run();
    const prompt = fixture.queryCalls[1].prompt;
    assert.match(prompt, /method_contract/);
    assert.equal(prompt.includes('paper_figures'), !marker);
    assert.equal(prompt.includes('缺 3 张'), !marker);
  }
});

test('material pause retains every structured item and an extra marker beyond twenty', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'averis-long-list-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  prepareWorkspace(dir, { '问题一': 'FIRST_PASS_UNKNOWN', '问题二': 'FIRST_PASS_PASS' });
  const requirements = Array.from({ length: 22 }, (_, i) => ({ question: '问题一', description: '附件' + (i + 1) }));
  const fixture = createRunnerFixture(dir, materialMessages, () => {
    const evidence = makeEvidence({ waitingForMaterial: true });
    evidence.generalCapabilities.inputBlockedGaps[0].requirements = requirements;
    return evidence;
  }, true);
  await fixture.run();
  const expected = [...requirements.map(item => '问题一 · ' + item.description), '统计年鉴'];
  assert.deepEqual(Array.from(fixture.wsState.missingItems), expected);
  assert.deepEqual(Array.from(fixture.emitted.find(e => e.type === 'state').payload.missingItems), expected);
});

test('best-effort review persists PARTIAL across reports, lifecycle and manifest without approving science', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'averis-partial-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  prepareWorkspace(dir, { '问题一': 'FIRST_PASS_PASS', '问题二': 'FIRST_PASS_PASS' });
  const fixture = createRunnerFixture(dir, () => resultMessages('partial'), () => {
    const evidence = makeEvidence({ scientificReview: true });
    evidence.lifecycle.completionStatus = 'INCOMPLETE';
    evidence.lifecycle.qualityStatus = 'REVIEW_REQUIRED';
    evidence.quality.statusDimensions = { ...evidence.lifecycle };
    evidence.statusReport = { ...evidence.lifecycle, completionEligible: false, repairableGaps: evidence.generalCapabilities.repairableGaps };
    return evidence;
  }, true);
  await fixture.run();
  const read = name => JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
  const manifest = read('建模产物清单.json');
  assert.equal(manifest.quality.completion, 'PARTIAL');
  const status = read('求解/status-report.json');
  assert.equal(status.completionEligible, false);
  assert.equal(status.repairableGaps[0].capabilityId, 'validation_integrity');
  assert.equal(status.completionReason, 'HUMAN_REVIEW_AFTER_BEST_EFFORT');
  for (const item of [fixture.emitted.find(e => e.type === 'done').payload, manifest.lifecycle,
    read('题目/task-lifecycle.json'), read('求解/quality-report.json').statusDimensions, status]) {
    assert.equal(item.completionStatus, 'PARTIAL');
    assert.equal(item.scientificValidationStatus, 'REVIEW_REQUIRED');
  }
});

test('a short main manuscript counts each active chapter once, never unused or disabled drafts', async t => {
  const { runModelingPostRun } = require(path.join(kernel, 'src/services/modeling-v3/local-validation'));
  for (const [section, expected] of [['\\input% continuation\n 1.Introduction.tex', 'completed'],
    ['\\iffalse\\input{1.Introduction}\\fi', 'error'], ['\\input{short}\\input{short}', 'error']]) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'averis-short-main-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    prepareWorkspace(dir, { '问题一': 'FIRST_PASS_PASS', '问题二': 'FIRST_PASS_PASS' });
    const paper = path.join(dir, '论文');
    fs.writeFileSync(path.join(paper, '论文.tex'), '\\begin{document}\n' + section + '\n\\end{document}');
    fs.writeFileSync(path.join(paper, '1.Introduction.tex'), 'Introduction. '.repeat(100));
    fs.writeFileSync(path.join(paper, 'short.tex'), 'Result. '.repeat(70));
    writeJson(path.join(paper, 'paper-consistency-input.json'), {});
    const report = await runModelingPostRun(dir, null, { contractVersion: 1 });
    const fixture = createRunnerFixture(dir, () => resultMessages('chapters'), () => ({
      ...makeEvidence(), paper: report.paper,
    }), true);
    await fixture.run();
    assert.equal(fixture.wsState.status, expected, section);
  }
});
