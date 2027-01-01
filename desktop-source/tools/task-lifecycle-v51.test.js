'use strict';
/* SPDX-License-Identifier: MIT */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const execFileSync = require('node:child_process').execFileSync;
const vm = require('node:vm');
const patch = require('../task-lifecycle-v51-patch');

const repo = path.resolve(__dirname, '..');
const builtKernel = path.join(repo, 'dist', 'kernel');
const kernelSource = fs.existsSync(path.join(builtKernel, 'src', 'ipc', 'task.js'))
  ? builtKernel
  : path.join(repo, 'vendor', 'kernel-src');
const targets = [
  'src/ipc/task.js',
  'src/services/task/index.js',
  'src/services/task/runner.js',
  'src/services/workbench-service.js',
  'src/services/run-history.js',
  'src/ipc/settings.js',
  'src/core/task-status.js',
  'preload.js',
];
const temps = new Set();

test.afterEach(() => {
  for (const dir of temps) fs.rmSync(dir, { recursive: true, force: true });
  temps.clear();
});

function tempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'averis-v51-'));
  temps.add(dir);
  return dir;
}
function makeKernelFixture() {
  const base = tempDir();
  for (const rel of targets) {
    const destination = path.join(base, rel);
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    let source = fs.readFileSync(path.join(kernelSource, rel), 'utf8');
    if (rel === 'src/services/task/index.js' && !source.includes("apiConfig.dataSource = userCfg.dataSource === 'local' ? 'local' : 'agent';")) {
      const anchor = '  apiConfig.clientRunId = userCfg.clientRunId;';
      assert.ok(source.includes(anchor), 'fixture mirrors patchKernel clientRunId forwarding anchor');
      source = source.replace(anchor, `${anchor}\n  // averis-data-source-forward-v1\n  apiConfig.dataSource = userCfg.dataSource === 'local' ? 'local' : 'agent';`);
    }
    fs.writeFileSync(destination, source, 'utf8');
  }
  return base;
}

function shaProject(projectPath) {
  return crypto.createHash('sha256').update(Buffer.from(projectPath.toLowerCase())).digest('hex').slice(0, 24);
}

test('task modes map to legacy service flags and preserve legacy callers', () => {
  const solve = patch.normalizeTaskOptions({ apiConfig: { taskMode: 'solve', resumeExisting: true } });
  assert.equal(solve.mode, 'solve');
  assert.equal(solve.opts.modifyMode, false);
  assert.equal(solve.opts.apiConfig.resumeExisting, false);

  const resume = patch.normalizeTaskOptions({ apiConfig: { taskMode: 'resume' } });
  assert.equal(resume.mode, 'resume');
  assert.equal(resume.opts.modifyMode, false);
  assert.equal(resume.opts.apiConfig.resumeExisting, true);

  const modify = patch.normalizeTaskOptions({ apiConfig: { taskMode: 'modify' } });
  assert.equal(modify.mode, 'modify');
  assert.equal(modify.opts.modifyMode, true);
  assert.equal(modify.opts.apiConfig.resumeExisting, false);

  assert.equal(patch.normalizeTaskOptions({ modifyMode: true }).mode, 'modify');
  assert.equal(patch.normalizeTaskOptions({ apiConfig: { resumeExisting: true } }).mode, 'resume');
  assert.match(patch.normalizeTaskOptions({ apiConfig: { taskMode: 'surprise' } }).error, /模式/);
});

test('launch dedupe keys by project and client id, fingerprints payload and expires completed entries', async () => {
  let now = 1000;
  let launched = 0;
  const dedupe = patch.createLaunchDeduper({ ttlMs: 50, maxEntries: 8, now: () => now });
  const projectA = path.join(os.tmpdir(), 'project-a');
  const projectB = path.join(os.tmpdir(), 'project-b');
  const opts = { prompt: 'same request', apiConfig: { taskMode: 'resume', clientRunId: 'client-run-1', connectionRevision: 'rev-a' } };
  let resolveFirst;
  const firstGate = new Promise(resolve => { resolveFirst = resolve; });
  const first = dedupe(opts, projectA, () => { launched++; return firstGate; });
  const duplicate = dedupe({ ...opts, apiConfig: { ...opts.apiConfig } }, projectA, () => { launched++; return { success: true, duplicate: true }; });
  assert.equal(launched, 0, 'launch execution starts on a microtask');
  resolveFirst({ success: true, runId: 'same-result' });
  assert.deepEqual(await first, { success: true, runId: 'same-result' });
  assert.deepEqual(await duplicate, { success: true, runId: 'same-result' });
  assert.equal(launched, 1);

  const conflict = await dedupe({ ...opts, prompt: 'different prompt' }, projectA, () => { launched++; return { success: true }; });
  assert.equal(conflict.success, false);
  assert.match(conflict.error, /不同/);

  const otherProject = await dedupe(opts, projectB, () => { launched++; return { success: true, project: 'B' }; });
  assert.equal(otherProject.project, 'B');
  assert.equal(launched, 2, 'same client id never coalesces across projects');

  now += 51;
  const afterTtl = await dedupe(opts, projectA, () => { launched++; return { success: true, expired: true }; });
  assert.equal(afterTtl.expired, true);
  assert.equal(launched, 3);
});

test('needs-data tracker only trusts final visible assistant text and bounds sanitized items', () => {
  const tracker = patch.createNeedsDataTracker();
  const marker = 'AVERIS_NEEDS_DATA_V1\n{"version":1,"missingItems":["  raw field  ","dataset"]}';
  tracker.startAssistantTurn();
  tracker.appendStreamText('thinking', marker);
  tracker.appendStreamText('tool_use', marker);
  tracker.appendStreamText('text', 'Earlier assistant turn: ' + marker);
  tracker.startAssistantTurn();
  tracker.appendBatchedText({ type: 'text', text: 'Final assistant answer without marker.' });
  assert.equal(tracker.parseFinal(), null, 'earlier assistant text is discarded at next turn');

  tracker.startAssistantTurn();
  tracker.appendStreamText('thinking', marker);
  tracker.appendStreamText('text', marker);
  assert.deepEqual(tracker.parseFinal(), ['raw field', 'dataset']);

  tracker.startAssistantTurn();
  const missingItems = Array.from({ length: 22 }, (_, i) => '材料' + i);
  tracker.appendStreamText('text', 'AVERIS_NEEDS_DATA_V1\n' + JSON.stringify({ version: 1, missingItems }));
  assert.deepEqual(tracker.parseFinal(), missingItems);

  tracker.startAssistantTurn();
  tracker.appendBatchedText({ type: 'text', text: 'AVERIS_NEEDS_DATA_V1\n{"version":2,"missingItems":["wrong version"]}' });
  assert.equal(tracker.parseFinal(), null, 'marker schema version is strict');

  tracker.startAssistantTurn();
  tracker.appendBatchedText({ type: 'text', text: 'AVERIS_NEEDS_DATA_V1\n{"version":1,"missingItems":["ok"],"extra":"not allowed"}' });
  assert.equal(tracker.parseFinal(), null, 'unknown JSON fields fail closed');

  tracker.startAssistantTurn();
  tracker.appendBatchedText({ type: 'text', text: 'x'.repeat(9000) + '\n' + marker });
  assert.equal(tracker.parseFinal(), null, 'a valid marker after an overlong prefix is rejected');
  tracker.startAssistantTurn();
  tracker.appendBatchedText({ type: 'text', text: marker + ' '.repeat(9000) });
  assert.equal(tracker.parseFinal(), null, 'an otherwise valid marker is rejected after collection overflow');
});

test('the final material request keeps all sources within the visible answer budget and flags oversize requests', () => {
  const tracker = patch.createNeedsDataTracker();
  const items = Array.from({ length: 40 }, (_, i) => '问题一 · 公开资料 · 县区编号' + i + '的逐月气温和降雨日数统计记录 · 各县区气象局年报月度表');
  items.push('项目'.repeat(125) + '甲', '项目'.repeat(125) + '乙');
  const marker = 'AVERIS_NEEDS_DATA_V1\n' + JSON.stringify({ version: 1, missingItems: items });
  tracker.appendBatchedText({ type: 'text', text: marker });
  assert.deepEqual(tracker.parseFinal(), items);
  tracker.startAssistantTurn();
  tracker.appendStreamText('text', 'AVERIS_NEEDS_');
  tracker.appendStreamText('text', 'DATA_V1\n' + 'x'.repeat(9000));
  assert.equal(tracker.parseFinal(), null);
  assert.equal(tracker.oversizedRequest(), true);
  for (const padding of ['   ', '\t'.repeat(60)]) {
    const request = 'AVERIS_NEEDS_DATA_V1' + padding + '\r\n' + JSON.stringify({ version: 1, missingItems: ['x'.repeat(9000)] });
    tracker.startAssistantTurn();
    for (const part of request.match(/.{1,23}/gs)) tracker.appendStreamText('text', part);
    assert.equal(tracker.oversizedRequest(), true);
  }
  tracker.startAssistantTurn();
  tracker.appendStreamText('text', 'x'.repeat(9000));
  assert.equal(tracker.oversizedRequest(), false);
});

test('an emoji split across chunks costs exactly four UTF-8 bytes at the material limit', () => {
  const tracker = patch.createNeedsDataTracker();
  const marker = 'AVERIS_NEEDS_DATA_V1\n{"version":1,"missingItems":["🌍年报"]}';
  for (const length of [8190, 8191, 8192, 8193]) {
    const reply = marker + ' '.repeat(length - Buffer.byteLength(marker));
    for (const offset of [0, 1, 2]) {
      tracker.startAssistantTurn();
      const cut = reply.indexOf('🌍') + offset;
      for (const part of [reply.slice(0, cut), reply.slice(cut)]) tracker.appendStreamText('text', part);
      assert.equal(tracker.oversizedRequest(), length > 8192);
      assert.deepEqual(tracker.parseFinal(), length > 8192 ? null : ['🌍年报']);
    }
  }
});

function launchHandler() {
  const kernel = makeKernelFixture();
  patch.install(kernel);
  const handlers = {}, mod = {};
  const dependencies = {
    electron: { ipcMain: { handle(name, fn) { handlers[name] = fn; } } },
    '../services/task': { init() {}, launch: opts => opts },
    '../services/task/prompt': { normalizeError: error => error.message },
    '../services/task-safety': { register() {} },
    '../services/workbench-service': {
      register() {},
      getPrivateConnection: () => ({ apiModel: 'default', apiKey: 'stored', apiBase: 'https://stored.example', connectionRevision: 'rev' }),
    },
    '../services/user': { getLoginStatus: () => ({}) },
    '../core/logger': { log() {} },
  };
  vm.runInNewContext(fs.readFileSync(path.join(kernel, 'src/ipc/task.js'), 'utf8'), {
    module: mod, AbortController, require: name => dependencies[name] || require(name),
  });
  mod.exports.register({ whenRulesReady: async () => {} });
  return apiConfig => handlers['launch-task']({}, { projectPath: kernel, apiConfig });
}

test('launch uses the checked project model with the original saved credentials and revision', async () => {
  const launch = launchHandler();
  const base = { useStoredConnection: true, connectionRevision: 'rev', apiKey: 'ignored', apiBase: 'https://ignored.example' };
  const { apiConfig } = await launch({ ...base, apiModel: ' project ' });
  assert.equal(apiConfig.apiModel, 'project');
  assert.equal(apiConfig.apiKey, 'stored');
  assert.equal(apiConfig.apiBase, 'https://stored.example');
  assert.equal((await launch(base)).apiConfig.apiModel, 'default');
  assert.equal((await launch({ ...base, connectionRevision: 'old' })).success, false);
  assert.equal((await launch({ ...base, apiModel: 'x'.repeat(201) })).success, false);
});

test('discussion reaches launch in read-only mode and cannot replay the same ID as a solve', async () => {
  const launch = launchHandler();
  const request = { clientRunId: 'read-only-discussion', taskMode: 'discussion', resumeExisting: true };
  const result = await launch(request);
  assert.equal(result.apiConfig?.discussionMode, true);
  assert.equal(result.apiConfig.resumeExisting, false);
  assert.equal(result.modifyMode, false);
  assert.equal((await launch({ ...request, taskMode: 'solve' })).success, false);
});

test('installer patches isolated exact-source fixtures idempotently and generated JS parses', () => {
  const kernel = makeKernelFixture();
  assert.deepEqual(patch.install(kernel), { success: true, version: 1 });
  assert.deepEqual(patch.install(kernel), { success: true, version: 1 });
  for (const rel of targets) {
    const file = path.join(kernel, rel);
    execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' });
  }
  const taskService = fs.readFileSync(path.join(kernel, 'src/services/task/index.js'), 'utf8');
  assert.ok(taskService.includes("apiConfig.taskMode = ['solve', 'resume', 'modify', 'discussion'].includes(userCfg.taskMode) ? userCfg.taskMode : (opts.modifyMode === true ? 'modify' : userCfg.resumeExisting === true ? 'resume' : 'solve');"));
  assert.ok(!taskService.includes("apiConfig.taskMode = ['solve', 'resume', 'modify'].includes(userCfg.taskMode) ? userCfg.taskMode : (isModify ? 'modify'"));
  assert.ok(taskService.includes('AVERIS_NEEDS_DATA_V1'));
  assert.ok(taskService.includes('"version":1,"missingItems":["brief material description"]'));
  assert.ok(taskService.includes("prompt: typeof finalPromptWithNeedsData === 'undefined' ? finalPrompt : finalPromptWithNeedsData,"), 'only the runner prompt receives the protocol instruction and extraction fallback');
  assert.ok(!taskService.includes('promptWithContext +=') || taskService.indexOf('finalPromptWithNeedsData') > taskService.indexOf('const finalPrompt ='), 'protocol is appended after final prompt construction');

  const runner = fs.readFileSync(path.join(kernel, 'src/services/task/runner.js'), 'utf8');
  assert.ok(runner.includes('message_start'));
  assert.ok(runner.includes('appendStreamText(_blkByIndex.get(idx)?.type, event.delta.text)'));
  assert.ok(runner.includes('const _needsDataTracker = (function createNeedsDataTracker()'));
  assert.ok(runner.includes('})(); /* averis-task-lifecycle-v51-needs-data-instance-v3 */'));
  assert.ok(runner.includes('const agentMissingItems ='));
  assert.ok(runner.includes('const waitingForMaterial ='));
  assert.ok(!runner.includes("finish(true, 'waiting_material'"), 'native runner shares the terminal record');
  const promptModes = [
    { isModify: false, discussionMode: false, enabled: true },
    { isModify: false, discussionMode: true, enabled: false },
    { isModify: true, discussionMode: false, enabled: false },
    { isModify: true, discussionMode: true, enabled: false },
  ];
  for (const mode of promptModes) assert.equal(!mode.isModify && mode.discussionMode !== true, mode.enabled);
  const workbench = fs.readFileSync(path.join(kernel, 'src/services/workbench-service.js'), 'utf8');
  assert.ok(workbench.includes("if(action==='runSnapshot')"));
  assert.equal(workbench.match(/current\.status='waiting_material'/g)?.length, 1, 'install waiting-material handling exactly once');
  const settings = fs.readFileSync(path.join(kernel, 'src/ipc/settings.js'), 'utf8');
  assert.ok(settings.includes("ipcMain.handle('get-agent-network-policy'"));
  assert.ok(settings.includes("dbModule.getSetting('aiNetwork', '1')"));
  const policyStart = settings.indexOf("ipcMain.handle('get-agent-network-policy'");
  const policyEnd = settings.indexOf("ipcMain.handle('db-save-settings'", policyStart);
  const policyHandler = settings.slice(policyStart, policyEnd);
  assert.ok(!policyHandler.includes('getAllSettings'));
  const preload = fs.readFileSync(path.join(kernel, 'preload.js'), 'utf8');
  assert.ok(preload.includes("getAgentNetworkPolicy: () => ipcRenderer.invoke('get-agent-network-policy')"));
  const statusSource = fs.readFileSync(path.join(kernel, 'src/core/task-status.js'), 'utf8');
  assert.ok(statusSource.includes("waiting_material:'待补充材料'"));
  assert.ok(statusSource.includes("'waiting_user', 'waiting_material'"));
});

function makeLegacyKernelFixture() {
  const kernel = makeKernelFixture();
  const file = path.join(kernel, 'src/services/task/runner.js');
  const runner = fs.readFileSync(file, 'utf8');
  const start = runner.indexOf('        const agentMissingItems =');
  const end = runner.indexOf('        try {\n          const manifest = buildArtifactManifest', start);
  assert.ok(start >= 0 && end > start);
  fs.writeFileSync(file, runner.slice(0, start) + '        finish(!contractBlocked);\n' + runner.slice(end), 'utf8');
  return kernel;
}

test('patched legacy runner executes tracker and terminal lifecycle branches with review priority and one finish', () => {
  const kernel = makeLegacyKernelFixture();
  patch.install(kernel);
  const runner = fs.readFileSync(path.join(kernel, 'src/services/task/runner.js'), 'utf8');

  const declarationStart = runner.indexOf('const _needsDataTracker = ');
  const instanceMarker = runner.indexOf('/* averis-task-lifecycle-v51-needs-data-instance-v3 */', declarationStart);
  const declarationEnd = runner.lastIndexOf(';', instanceMarker);
  assert.ok(declarationStart >= 0 && instanceMarker > declarationStart && declarationEnd > declarationStart);
  const sandbox = { Buffer };
  vm.runInNewContext(runner.slice(declarationStart, declarationEnd + 1) + '\nthis.tracker = _needsDataTracker;', sandbox);
  const tracker = sandbox.tracker;
  assert.equal(typeof tracker.startAssistantTurn, 'function', 'generated declaration creates a tracker instance');
  tracker.startAssistantTurn();
  tracker.appendStreamText('text', 'AVERIS_NEEDS_DATA_V1\n{"version":1,"missingItems":["dataset"]}');
  assert.deepEqual(Array.from(tracker.parseFinal()), ['dataset']);

  const waitingStart = runner.indexOf("if ((typeof isModify === 'undefined' || !isModify) && (typeof isDiscussion === 'undefined' || !isDiscussion) && !contractBlocked && (typeof completionStatus === 'undefined' || completionStatus !== 'TEAM_REVIEW_PENDING') && typeof needsMaterialItems !== 'undefined' && Array.isArray(needsMaterialItems)");
  const normalFinishWithMaterialStatus = runner.indexOf('finish(!contractBlocked,', waitingStart);
  const normalFinish = normalFinishWithMaterialStatus >= 0
    ? normalFinishWithMaterialStatus
    : runner.indexOf('finish(!contractBlocked);', waitingStart);
  assert.ok(waitingStart >= 0 && normalFinish > waitingStart, `waiting branch is before the ordinary terminal finish (start=${waitingStart}, finish=${normalFinish})`);
  const waitingBranch = runner.slice(waitingStart, normalFinish);
  const reviewStart = runner.indexOf('if (isSurvey || isDiscussion) {');
  const reviewEnd = runner.indexOf('if (requestTracking) {', reviewStart);
  assert.ok(reviewStart >= 0 && reviewEnd > reviewStart, 'existing TEAM_REVIEW_PENDING branch is present before material handling');
  const reviewBranch = runner.slice(reviewStart, reviewEnd);
  const body = `fixture.afterReview = false;\n${reviewBranch}\nfixture.afterReview = true;\n${waitingBranch}\nfinish(!contractBlocked);`;
  const execute = new Function('fixture','wb','workDir','isSurvey','isDiscussion','hasProject','ctx','projectPath','taskLogId','durationMs','inputTokens','outputTokens','usageRecord','completionStatus','contractBlocked','needsMaterialItems','isModify','closeOpenBlocks','send','finish',body);
  function runFixture(overrides = {}) {
    const states = [], sent = [], finishArgs = [], stopped = [], closed = [];
    const ctx = { workspace: { markTaskStopped: (...args) => stopped.push(args), writeWsState: (...args) => stopped.push(args) }, db: null };
    const defaults = { isSurvey:false, isDiscussion:false, hasProject:true, projectPath:'fixture-project', taskLogId:'fixture-task', durationMs:1, inputTokens:1, outputTokens:1, usageRecord:{ estimatedCost:0 }, completionStatus:'COMPLETE', contractBlocked:false, needsMaterialItems:['dataset'], isModify:false };
    const input = { ...defaults, ...overrides };
    const fixtureState = { afterReview: null };
    const result = execute(fixtureState,{reviewComplete:()=>!!input.reviewed},input.projectPath,input.isSurvey,input.isDiscussion,input.hasProject,ctx,input.projectPath,input.taskLogId,input.durationMs,input.inputTokens,input.outputTokens,input.usageRecord,input.completionStatus,input.contractBlocked,input.needsMaterialItems,input.isModify,kind=>closed.push(kind),(type,payload)=>{sent.push({type,payload});if(type==='state')states.push(payload);},ok=>{finishArgs.push(ok);return ok;});
    return { result, afterReview: fixtureState.afterReview, states, sent, finishArgs, stopped, closed };
  }

  const needsMaterial = runFixture();
  assert.equal(needsMaterial.afterReview, true);
  assert.deepEqual(needsMaterial.states.map(event=>event.status), ['waiting_material']);
  assert.deepEqual(needsMaterial.finishArgs, [true], 'waiting-material path calls finish exactly once');
  assert.deepEqual(needsMaterial.stopped[0], ['fixture-project','waiting_material']);

  const discussion = runFixture({ isDiscussion:true });
  assert.deepEqual(discussion.states.map(event=>event.completionStatus), ['DISCUSSION_COMPLETE']);
  assert.deepEqual(discussion.stopped[0], ['fixture-project','completed']);
  assert.deepEqual(discussion.finishArgs, [true]);

  const teamReview = runFixture({ isSurvey:true });
  assert.equal(teamReview.afterReview, false, 'TEAM_REVIEW_PENDING returns before the material branch');
  assert.deepEqual(teamReview.states.map(event=>event.completionStatus), ['TEAM_REVIEW_PENDING']);
  assert.deepEqual(teamReview.states.map(event=>event.status), ['stopped']);
  assert.deepEqual(teamReview.finishArgs, [true], 'team review retains its original single finish');
  assert.deepEqual(teamReview.stopped[0], ['fixture-project','waiting_user']);

  const reviewed = runFixture({isSurvey:true,reviewed:true});
  assert.deepEqual(reviewed.states.map(event=>event.completionStatus),['TEAM_REVIEW_COMPLETE']);
  assert.deepEqual(reviewed.stopped[0],['fixture-project','completed']);
  assert.deepEqual(reviewed.finishArgs,[true]);

  const structuredTeamReview = runFixture({ completionStatus:'TEAM_REVIEW_PENDING' });
  assert.equal(structuredTeamReview.afterReview, true);
  assert.equal(structuredTeamReview.states.length, 0, 'structured TEAM_REVIEW_PENDING is not overwritten by missing materials');
  assert.deepEqual(structuredTeamReview.finishArgs, [true]);

  const modify = runFixture({ isModify:true });
  assert.equal(modify.states.length, 0, 'modify tasks never enter waiting_material');
  assert.deepEqual(modify.finishArgs, [true]);
  const blocked = runFixture({ contractBlocked:true });
  assert.equal(blocked.states.length, 0, 'contractBlocked keeps precedence over the marker');
  assert.deepEqual(blocked.finishArgs, [false]);
});

test('installer upgrades v1/v2 cached lifecycle patches and remains idempotent', () => {
  const kernel = makeLegacyKernelFixture();
  patch.install(kernel);
  const runnerFile = path.join(kernel, 'src/services/task/runner.js');
  let runner = fs.readFileSync(runnerFile, 'utf8');

  // Emulate an older cached runner: uncalled tracker, v2 visible-text marker,
  // and the guarded material branch placed after finish as in early patch builds.
  const declStart = runner.indexOf('const _needsDataTracker = ');
  const instanceV3 = runner.indexOf('/* averis-task-lifecycle-v51-needs-data-instance-v3 */', declStart);
  assert.ok(declStart >= 0 && instanceV3 > declStart);
  runner = runner.slice(0, instanceV3 - 3) + '/* averis-task-lifecycle-v51-needs-data-instance-v2 */' + runner.slice(instanceV3 + '/* averis-task-lifecycle-v51-needs-data-instance-v3 */'.length);
  runner = runner.replace('/* averis-task-lifecycle-v51-stream-text-v4 */', '/* averis-task-lifecycle-v51-stream-text-v2 */');

  const waitStart = runner.indexOf("if ((typeof isModify === 'undefined' || !isModify) && (typeof isDiscussion === 'undefined' || !isDiscussion) && !contractBlocked && (typeof completionStatus === 'undefined' || completionStatus !== 'TEAM_REVIEW_PENDING') && typeof needsMaterialItems !== 'undefined' && Array.isArray(needsMaterialItems)");
  const waitMarker = runner.indexOf('/* averis-task-lifecycle-v51-waiting-material-v8 */', waitStart);
  const waitLineStart = runner.lastIndexOf('\n', waitStart) + 1;
  const waitLineEnd = runner.indexOf('\n', waitMarker) + 1;
  const oldBranch = runner.slice(waitLineStart, waitLineEnd)
    .replace("completionStatus !== 'TEAM_REVIEW_PENDING' && typeof needsMaterialItems !== 'undefined' && ", '')
    .replace('/* averis-task-lifecycle-v51-waiting-material-v8 */', '/* averis-task-lifecycle-v51-waiting-material-v2 */');
  runner = runner.slice(0, waitLineStart) + runner.slice(waitLineEnd);
  const finishAnchor = runner.includes('        finish(!contractBlocked,')
    ? '        finish(!contractBlocked,'
    : '        finish(!contractBlocked);';
  const finishIndex = runner.indexOf(finishAnchor);
  assert.ok(finishIndex >= 0);
  const finishEnd = runner.indexOf('\n', finishIndex) + 1;
  runner = runner.slice(0, finishEnd) + oldBranch + runner.slice(finishEnd);
  fs.writeFileSync(runnerFile, runner, 'utf8');

  const workbenchFile = path.join(kernel, 'src/services/workbench-service.js');
  const wb = fs.readFileSync(workbenchFile, 'utf8').replace('/* averis-task-lifecycle-v51-snapshot-v3 */','/* averis-task-lifecycle-v51-snapshot-v2 */');
  fs.writeFileSync(workbenchFile, wb, 'utf8');

  patch.install(kernel);
  runner = fs.readFileSync(runnerFile, 'utf8');
  const upgradedWait = runner.indexOf("if ((typeof isModify === 'undefined' || !isModify) && (typeof isDiscussion === 'undefined' || !isDiscussion) && !contractBlocked && (typeof completionStatus === 'undefined' || completionStatus !== 'TEAM_REVIEW_PENDING') && typeof needsMaterialItems !== 'undefined' && Array.isArray(needsMaterialItems)");
  const upgradedFinish = runner.indexOf(finishAnchor, upgradedWait);
  assert.ok(upgradedWait >= 0 && upgradedFinish > upgradedWait, 'cached post-finish branch is moved before normal finish');
  assert.ok(runner.includes('})(); /* averis-task-lifecycle-v51-needs-data-instance-v3 */'));
  assert.ok(runner.includes('/* averis-task-lifecycle-v51-stream-text-v4 */'));
  assert.ok(fs.readFileSync(workbenchFile, 'utf8').includes('/* averis-task-lifecycle-v51-snapshot-v3 */'));

  const once = targets.map(rel => fs.readFileSync(path.join(kernel, rel), 'utf8'));
  patch.install(kernel);
  const twice = targets.map(rel => fs.readFileSync(path.join(kernel, rel), 'utf8'));
  assert.deepEqual(twice, once, 'second install is byte-for-byte idempotent after upgrading v2 cached markers');

  // Also exercise v1: the original branch lacked both mode and TEAM_REVIEW_PENDING guards.
  runner = fs.readFileSync(runnerFile, 'utf8');
  const instanceV3Again = runner.indexOf('/* averis-task-lifecycle-v51-needs-data-instance-v3 */');
  runner = runner.slice(0, instanceV3Again - 3) + '/* averis-task-lifecycle-v51-needs-data-instance-v1 */' + runner.slice(instanceV3Again + '/* averis-task-lifecycle-v51-needs-data-instance-v3 */'.length);
  runner = runner.replace(
    "_needsDataTracker.appendStreamText(_blkByIndex.get(idx)?.type, event.delta.text); /* averis-task-lifecycle-v51-stream-text-v4 */",
    "_needsDataTracker.appendStreamText(cur && cur.type, event.delta.text); /* averis-task-lifecycle-v51-stream-text-v1 */"
  );
  const waitStartV1 = runner.indexOf("if ((typeof isModify === 'undefined' || !isModify) && (typeof isDiscussion === 'undefined' || !isDiscussion) && !contractBlocked && (typeof completionStatus === 'undefined' || completionStatus !== 'TEAM_REVIEW_PENDING') && typeof needsMaterialItems !== 'undefined' && Array.isArray(needsMaterialItems)");
  const waitMarkerV1 = runner.indexOf('/* averis-task-lifecycle-v51-waiting-material-v8 */', waitStartV1);
  const waitLineStartV1 = runner.lastIndexOf('\n', waitStartV1) + 1;
  const waitLineEndV1 = runner.indexOf('\n', waitMarkerV1) + 1;
  const oldV1Branch = runner.slice(waitLineStartV1, waitLineEndV1)
    .replace("if ((typeof isModify === 'undefined' || !isModify) && (typeof isDiscussion === 'undefined' || !isDiscussion) && !contractBlocked && (typeof completionStatus === 'undefined' || completionStatus !== 'TEAM_REVIEW_PENDING') && typeof needsMaterialItems !== 'undefined' && Array.isArray(needsMaterialItems) && needsMaterialItems.length) {", "if (!contractBlocked && Array.isArray(needsMaterialItems) && needsMaterialItems.length) {")
    .replace('/* averis-task-lifecycle-v51-waiting-material-v8 */', '/* averis-task-lifecycle-v51-waiting-material-v1 */');
  runner = runner.slice(0, waitLineStartV1) + runner.slice(waitLineEndV1);
  const v1FinishIndex = runner.indexOf(finishAnchor);
  const v1FinishEnd = runner.indexOf('\n', v1FinishIndex) + 1;
  runner = runner.slice(0, v1FinishEnd) + oldV1Branch + runner.slice(v1FinishEnd);
  fs.writeFileSync(runnerFile, runner, 'utf8');
  const wbV1 = fs.readFileSync(workbenchFile, 'utf8').replace('/* averis-task-lifecycle-v51-snapshot-v3 */','/* averis-task-lifecycle-v51-snapshot-v1 */');
  fs.writeFileSync(workbenchFile, wbV1, 'utf8');

  patch.install(kernel);
  runner = fs.readFileSync(runnerFile, 'utf8');
  const fixedV1Guard = runner.indexOf("if ((typeof isModify === 'undefined' || !isModify) && (typeof isDiscussion === 'undefined' || !isDiscussion) && !contractBlocked && (typeof completionStatus === 'undefined' || completionStatus !== 'TEAM_REVIEW_PENDING') && typeof needsMaterialItems !== 'undefined' && Array.isArray(needsMaterialItems)");
  assert.ok(fixedV1Guard >= 0 && runner.indexOf(finishAnchor, fixedV1Guard) > fixedV1Guard, 'v1 branch is upgraded with scope/precedence guard and moved before finish');
  assert.ok(runner.includes('})(); /* averis-task-lifecycle-v51-needs-data-instance-v3 */'));
  const afterV1Upgrade = targets.map(rel => fs.readFileSync(path.join(kernel, rel), 'utf8'));
  patch.install(kernel);
  assert.deepEqual(targets.map(rel => fs.readFileSync(path.join(kernel, rel), 'utf8')), afterV1Upgrade, 'second v1-upgrade install is byte-for-byte idempotent');
});

test('network policy IPC returns only a fail-closed boolean and preload exposes only the narrow API', async () => {
  const kernel = makeKernelFixture();
  patch.install(kernel);
  const handlers = new Map();
  let rawValue = '1';
  let shouldThrow = false;
  const settingCalls = [];
  let getAllSettingsCalls = 0;
  const dbModule = {
    getSetting(key, fallback) {
      settingCalls.push([key, fallback]);
      if (shouldThrow) throw new Error('secret internal failure');
      return rawValue;
    },
    getAllSettings() { getAllSettingsCalls++; return { apiKey: 'never expose me', aiNetwork: rawValue }; },
  };
  const settingsModule = { exports: {} };
  const fakeRequire = request => {
    if (request === 'electron') return { ipcMain: { handle: (name, handler) => handlers.set(name, handler) } };
    if (request === '../core/database') return dbModule;
    if (request === '../env/latex') return {};
    if (request === '../core/date-key') return { localDateKey: () => 'test' };
    if (request === 'path') return path;
    throw new Error('Unexpected settings dependency: ' + request);
  };
  const settingsSource = fs.readFileSync(path.join(kernel, 'src/ipc/settings.js'), 'utf8');
  new Function('require', 'module', 'exports', settingsSource)(fakeRequire, settingsModule, settingsModule.exports);
  settingsModule.exports.register({ workspace: {} });
  const handler = handlers.get('get-agent-network-policy');
  assert.equal(typeof handler, 'function');
  for (const value of [true, 1, '1']) {
    rawValue = value;
    settingCalls.length = 0;
    const result = await handler();
    assert.deepEqual(Object.keys(result).sort(), ['enabled', 'success']);
    assert.deepEqual(result, { success: true, enabled: true });
    assert.deepEqual(settingCalls, [['aiNetwork', '1']]);
  }
  for (const value of [false, 0, '0', 'true', 'yes', null, undefined, '', {}, ['1']]) {
    rawValue = value;
    const result = await handler();
    assert.deepEqual(Object.keys(result).sort(), ['enabled', 'success']);
    assert.deepEqual(result, { success: true, enabled: false });
  }
  shouldThrow = true;
  const failed = await handler();
  assert.deepEqual(Object.keys(failed).sort(), ['enabled', 'success']);
  assert.deepEqual(failed, { success: false, enabled: false });
  assert.equal(getAllSettingsCalls, 0, 'policy lookup never reads/decrypts all settings');

  let exposed = null;
  const invokeCalls = [];
  const preloadSource = fs.readFileSync(path.join(kernel, 'preload.js'), 'utf8');
  const preloadModule = { exports: {} };
  new Function('require', 'module', 'exports', preloadSource)(request => {
    if (request === 'electron') return {
      clipboard: { writeText() {} },
      contextBridge: { exposeInMainWorld: (_name, api) => { exposed = api; } },
      ipcRenderer: { invoke: (...args) => { invokeCalls.push(args); return Promise.resolve({ success: true, enabled: false }); } },
      webUtils: { getPathForFile: () => '' },
    };
    if (request === './package.json') return { version: 'test' };
    throw new Error('Unexpected preload dependency: ' + request);
  }, preloadModule, preloadModule.exports);
  assert.equal(typeof exposed.getAgentNetworkPolicy, 'function');
  await exposed.getAgentNetworkPolicy();
  assert.deepEqual(invokeCalls, [['get-agent-network-policy']]);
});

test('task status normalizes waiting_material and counts it as terminal without merging team review', () => {
  const kernel = makeKernelFixture();
  patch.install(kernel);
  const statusPath = path.join(kernel, 'src/core/task-status.js');
  delete require.cache[statusPath];
  const status = require(statusPath);
  const rawMaterial = status.normalizeTaskStatus({ status: 'waiting_material', metadata: '{"completionStatus":"NEEDS_MATERIAL"}' });
  assert.deepEqual(rawMaterial, {
    key: 'waiting_material', label: '待补充材料', raw: 'waiting_material',
    terminal: true, successful: false, failureKind: '',
  });
  const metadataMaterial = status.normalizeTaskStatus({ status: 'unknown', metadata: { completionStatus: 'NEEDS_MATERIAL' } });
  assert.equal(metadataMaterial.key, 'waiting_material');
  assert.equal(metadataMaterial.terminal, true);
  const teamReview = status.normalizeTaskStatus({ status: 'waiting_user', metadata: { completionStatus: 'TEAM_REVIEW_PENDING' } });
  assert.equal(teamReview.key, 'waiting_user');
  assert.equal(teamReview.label, '待队员确认');
  assert.equal(status.summarizeTaskRows([]).waiting_material, 0);
  const stats = status.summarizeTaskRows([
    { status: 'waiting_material', metadata: { completionStatus: 'NEEDS_MATERIAL' } },
    { status: 'waiting_user', metadata: { completionStatus: 'TEAM_REVIEW_PENDING' } },
    { status: 'completed' },
  ]);
  assert.equal(stats.waiting_material, 1);
  assert.equal(stats.terminal, 3);
  assert.equal(stats.successRate, 33);
});

test('workbench persists waiting_material distinctly and replays bounded lifecycle summaries', () => {
  const kernel = makeKernelFixture();
  patch.install(kernel);
  const workbenchPath = path.join(kernel, 'src/services/workbench-service.js');
  delete require.cache[workbenchPath];
  const workbench = require(workbenchPath);
  const root = tempDir();
  const project = path.join(root, 'project');
  const storage = path.join(root, 'storage');
  fs.mkdirSync(project, { recursive: true });
  const store = workbench.createStore(storage, { projectAllowed: candidate => candidate === project });
  const run = store.beginRun(project, 'model-id', 'continue', 'run-id-12345', { dataSource: 'local', taskMode: 'resume' });
  for (let i = 0; i < 140; i++) store.runEvent(project, run, 'phase', { phase: 'solve-' + i });
  const extra = Array.from({ length: 20 }, (_, i) => '附件' + i);
  const rawMissing = ['  raw\u0000 material  ', 'z'.repeat(400), 8, ...extra];
  store.runEvent(project, run, 'state', { status: 'waiting_material', completionStatus: 'NEEDS_MATERIAL', missingItems: rawMissing });

  let snapshot = store.dispatch('runSnapshot', { path: project });
  assert.equal(snapshot.success, true);
  assert.equal(snapshot.run.status, 'waiting_material');
  assert.equal(store.projectSummary(project).status, '待补充材料');
  assert.equal(snapshot.run.dataSource, 'local');
  assert.equal(snapshot.run.taskMode, 'resume');
  assert.equal(snapshot.run.completionStatus, 'NEEDS_MATERIAL');
  assert.deepEqual(snapshot.run.missingItems[0], 'raw material');
  const reopened = workbench.createStore(storage, { projectAllowed: candidate => candidate === project });
  assert.deepEqual(reopened.dispatch('runSnapshot', { path: project }).run.missingItems.slice(2), extra);
  assert.equal(reopened.dispatch('runSnapshot', { path: project }).run.missingItems[1], 'z'.repeat(400));
  assert.ok(snapshot.events.length <= 100);
  assert.deepEqual(Object.keys(snapshot.events[0]).sort(), ['at', 'phase', 'runId', 'sequence', 'status', 'type']);
  assert.ok(snapshot.events.every(event => !('input' in event) && !('params' in event) && !('thinking' in event)));

  const reviewRun = store.beginRun(project, 'model-id', 'discussion', 'run-id-67890', { dataSource: 'agent', taskMode: 'discussion' });
  store.runEvent(project, reviewRun, 'state', { status: 'stopped', completionStatus: 'TEAM_REVIEW_PENDING' });
  snapshot = store.dispatch('runSnapshot', { path: project });
  assert.equal(snapshot.run.taskMode, 'discussion');
  assert.equal(snapshot.run.status, 'waiting_user');
  assert.notEqual(snapshot.run.status, 'waiting_material');
  assert.equal(snapshot.run.dataSource, 'agent');
});

test('workbench runSnapshot preserves project path guard and caps the JSONL read window', () => {
  const kernel = makeKernelFixture();
  patch.install(kernel);
  const workbenchPath = path.join(kernel, 'src/services/workbench-service.js');
  delete require.cache[workbenchPath];
  const workbench = require(workbenchPath);
  const root = tempDir();
  const project = path.join(root, 'project');
  const storage = path.join(root, 'storage');
  fs.mkdirSync(project, { recursive: true });
  const store = workbench.createStore(storage, { projectAllowed: candidate => candidate === project });
  const run = store.beginRun(project, 'model-id', 'continue', 'run-id-12345');
  const eventFile = path.join(storage, `events-${shaProject(project)}.jsonl`);
  fs.mkdirSync(storage, { recursive: true });
  fs.appendFileSync(eventFile, JSON.stringify({ runId: 'legacy-run', projectId: run.projectId, attemptId: run.attemptId, sequence: 0, type: 'legacy', status: 'running', phase: null, at: 'old', raw: 'x'.repeat(300000) }) + '\n');
  fs.appendFileSync(eventFile, JSON.stringify({ runId: run.runId, projectId: run.projectId, attemptId: run.attemptId, sequence: 1, type: 'state', status: 'waiting_material', phase: null, at: new Date().toISOString(), raw: 'secret' }) + '\n');
  for (let sequence = 2; sequence <= 151; sequence++) {
    fs.appendFileSync(eventFile, JSON.stringify({ runId: run.runId, projectId: run.projectId, attemptId: run.attemptId, sequence, type: 'phase', status: 'running', phase: 'phase-' + sequence, at: new Date().toISOString(), toolInput: 'secret' }) + '\n');
  }
  fs.appendFileSync(eventFile, JSON.stringify({ runId: run.runId, projectId: 'other-project', attemptId: run.attemptId, sequence: 999, type: 'phase', status: 'running', phase: 'foreign-project', at: 'bad' }) + '\n');
  fs.appendFileSync(eventFile, JSON.stringify({ runId: run.runId, projectId: run.projectId, attemptId: 'other-attempt', sequence: 1000, type: 'phase', status: 'running', phase: 'foreign-attempt', at: 'bad' }) + '\n');
  fs.appendFileSync(eventFile, JSON.stringify({ runId: run.runId, projectId: run.projectId, attemptId: run.attemptId, sequence: '1001', type: 'phase', status: 'running', phase: 'invalid-sequence', at: 'bad' }) + '\n');
  const snapshot = store.dispatch('runSnapshot', { path: project });
  assert.equal(snapshot.success, true);
  assert.equal(snapshot.events.length, 100);
  assert.equal(snapshot.eventsTruncated, true);
  assert.ok(snapshot.events.some(event => event.status === 'waiting_material'), 'terminal waiting-material event is retained ahead of the recent-window cap');
  assert.equal(snapshot.events.at(-1).phase, 'phase-151');
  assert.equal(snapshot.earliestSequence, 1);
  assert.equal(snapshot.latestSequence, 151);
  assert.ok(snapshot.events.every(event => event.runId === run.runId));
  assert.ok(snapshot.events.every(event => !('projectId' in event) && !('attemptId' in event) && !('toolInput' in event) && !('raw' in event)));
  assert.throws(() => store.dispatch('runSnapshot', { path: path.join(root, 'outside') }), /允许范围/);
});

test('installer fails closed on a missing required anchor', () => {
  const kernel = makeKernelFixture();
  fs.writeFileSync(path.join(kernel, 'src/services/workbench-service.js'), 'module.exports = {};\n', 'utf8');
  assert.throws(() => patch.install(kernel), /anchor missing|missing target/);
});

test('an explicit rejection releases the client run id immediately', async () => {
  const once=patch.createLaunchDeduper();
  const opts={prompt:'retry',apiConfig:{clientRunId:'r1'}};
  assert.equal((await once(opts,os.tmpdir(),()=>({success:false}))).success,false);
  assert.equal((await once(opts,os.tmpdir(),()=>({success:true}))).success,true);
});

test('stale preparation is superseded only after an idle kernel check', async () => {
  let now=1, idle=false, calls=0, release;
  const once=patch.createLaunchDeduper({now:()=>now,isIdle:()=>idle});
  const opts={prompt:'prepare',apiConfig:{clientRunId:'pending'}};
  const start=once(opts,os.tmpdir(),signal=>new Promise(done=>{
    calls++;release=()=>done({success:!signal.aborted});
  }));
  await Promise.resolve();
  now+=16000;
  const waiting=once(opts,os.tmpdir(),()=>{calls++;return {success:false}});
  await Promise.resolve();assert.equal(calls,1);
  idle=true;
  const retry=once(opts,os.tmpdir(),()=>{calls++;return {success:true}});
  await Promise.resolve();assert.equal(calls,2);
  release();
  assert.equal((await start).success,false);
  assert.equal((await waiting).success,false);
  assert.equal((await retry).success,true);
  assert.equal((await once(opts,os.tmpdir(),()=>({success:false}))).success,true);
});
