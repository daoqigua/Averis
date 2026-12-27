'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const workbenchSource = fs.readFileSync(require.resolve('../ui-next/workbench.js'), 'utf8');

function sliceBetween(start, end) {
  const from = workbenchSource.indexOf(start);
  const to = workbenchSource.indexOf(end, from + start.length);
  assert.notEqual(from, -1, start);
  assert.notEqual(to, -1, end);
  return workbenchSource.slice(from, to);
}

function loadFunction(source, name, context) {
  if(context.state){
    context.state.pendingStarts ||= new Map();
    context.state.stopRequests ||= new Map();
    context.state.backgroundChecks ||= new Map();
    context.state.uncertainStarts ||= new Set();
    context.clearTimeout ||= clearTimeout;
    context.solveConfigSnapshot ||= () => ({});
    context.renderProjects ||= () => {};
  }
  if(source.includes('withDeadline(')&&!source.includes('function withDeadline(')){
    context.setTimeout ||= setTimeout;
    context.clearTimeout ||= clearTimeout;
    source=sliceBetween('  async function withDeadline(', '  async function launchWithCheck(')+source;
  }
  context.projectPathKey ||= value => String(value||'').replace(/\\/g,'/').replace(/\/+$/,'').toLowerCase();
  vm.createContext(context);
  vm.runInContext(source + '\n;globalThis.__tested=' + name + ';', context);
  return context.__tested;
}

test('a new project cannot run after its only queued problem was removed', async () => {
  const calls = [];
  const state = { working: false, busy: false, draft: { title: 'Need a problem', material: '', files: [], source: 'local' } };
  const field = { closest: () => ({ querySelector: () => ({ append() {} }) }), setAttribute() {}, focus() {} };
  const error = { id: 'avFieldError', textContent: '' };
  const startProject = loadFunction(
    sliceBetween('  async function startProject(runNow = true)', '  function initialPrompt('),
    'startProject',
    {
      state,
      desktop: true,
      api: { averisWorkbench: async (...args) => { calls.push(args); return { success: true, path: 'C:/created' }; } },
      solveConfigSnapshot: () => ({}),
      projectTypeOf: () => 'math',
      draftMathConfig: () => ({}),
      projectTemplateFor: () => '高教社杯',
      $: selector => selector === '#avFieldError' ? error : field,
    },
  );

  await startProject(true);

  assert.equal(calls.length, 0);
  assert.match(error.textContent, /运行前请粘贴题目或添加题目文件/);
});

test('a pending stop request is latched until the kernel responds', async () => {
  let finishAbort;
  let abortCalls = 0;
  const notices = [];
  const state = { busy: true, stopPending: false, generation: 1, active: { path: 'C:/A' }, run: { status: 'running' } };
  const stopTask = loadFunction(
    sliceBetween('  async function withDeadline(', '  async function chooseFiles('),
    'stopTask',
    {
      state,
      api: { abortTask: () => { abortCalls++; return new Promise(resolve => { finishAbort = resolve; }); } },
      window: { confirm: () => true },
      render() {},
      notice: message => notices.push(message),
      pathsEqual: (a, b) => a === b,
      loadRunState: async () => ({ run: { status: 'stopped' } }),
      Promise,
      setTimeout,
      Date,
    },
  );

  const first = stopTask();
  await Promise.resolve();
  const second = stopTask();
  assert.equal(abortCalls, 1);
  assert.equal(state.stopPending, true);

  finishAbort({ success: false, error: 'fixture timeout' });
  await Promise.all([first, second]);
  assert.equal(state.stopPending, false);
  assert.match(notices[0], /停止失败/);
});

test('a stop request stays locked when the user switches away and back to the same project', async () => {
  let finishAbort;
  let abortCalls = 0;
  const state = { busy: true, stopPending: false, stopRequests: new Map(), generation: 1, active: { path: 'C:/A' }, run: { status: 'running' } };
  const stopTask = loadFunction(
    sliceBetween('  async function withDeadline(', '  async function chooseFiles('),
    'stopTask',
    {
      state,
      api: { abortTask: () => { abortCalls++; return new Promise(resolve => { finishAbort = resolve; }); } },
      window: { confirm: () => true },
      render() {},
      notice() {},
      pathsEqual: (a, b) => a === b,
      loadRunState: async () => ({ run: { status: 'stopped' } }),
      Promise,
      setTimeout,
      Date,
    },
  );

  const first = stopTask();
  await Promise.resolve();
  state.generation++;
  state.active = { path: 'C:/B' };
  state.stopPending = false;
  state.busy = false;
  state.generation++;
  state.active = { path: 'C:/A' };
  state.stopPending = false;
  state.busy = true;
  const second = stopTask();

  assert.equal(abortCalls, 1);
  finishAbort({ success: true });
  await Promise.all([first,second]);
  assert.equal(state.stopRequests.size, 0);
});

test('leaving startup preflight clears its launch authority and keeps the task draft', async () => {
  let finishProbe;
  let launches = 0;
  const notices = [];
  const task = { prompt: 'task', mode: 'solve', source: 'local', clientRunId: 'run-1', fileCount: 0 };
  const state = {
    active: { path: 'C:/A', projectType: 'math', template: '高教社杯' },
    generation: 1,
    busy: false,
    view: 'home',
    preflight: null,
    teamReviewCleared: false,
  };
  const context = {
    state,
    api: { averisWorkbench: async () => ({ success: true }) },
    window: { AverisPreflight: { run: () => new Promise(resolve => { finishProbe = resolve; }) } },
    projectTypeOf: () => 'math',
    pathsEqual: (a, b) => a === b,
    loadProjectConfig: () => ({}),
    savePendingTask: async () => {},
    clearPendingTask: async () => {},
    launchTaskNow: async () => { launches++; return true; },
    render() {},
    notice: message => notices.push(message),
    setTimeout: callback => { queueMicrotask(callback); return 1; },
    Promise,
  };
  const runPreflight = loadFunction(
    sliceBetween('  async function runPreflight(task)', '  async function launchTaskNow('),
    'runPreflight',
    context,
  );
  const parkPreflight = loadFunction(
    sliceBetween('  function parkPreflight()', '  function render()'),
    'parkPreflight',
    context,
  );

  const pending = runPreflight(task);
  for(let index=0;index<5;index++)await Promise.resolve();
  assert.equal(state.view, 'preflight');
  state.view = 'dashboard';
  assert.equal(parkPreflight(), true);
  finishProbe({ success: true, connection: { hasKey: true, apiBase: 'https://fixture/v1', apiModel: 'model' }, checks: [], warnings: [], blockers: [], globalNetwork: true, snapshot: { files: [] } });
  await pending;

  assert.equal(launches, 0);
  assert.equal(state.busy, false);
  assert.equal(state.preflight, null);
  assert.equal(state.pendingTaskDurable.projectPath, 'C:/A');
  assert.match(notices[0], /本轮不会自动运行/);
});

test('project preference sync failures have explicit save and run feedback', () => {
  assert.match(workbenchSource, /const preferencesSynced=await persistProjectPreferences\(projectPath, projectType==='math'\?math:defaults\)/);
  assert.match(workbenchSource, /项目偏好同步失败/);
  assert.match(workbenchSource, /本轮仍会按当前已选参数运行/);
});

test('new-project preflight retains each selected attachment after clearing the draft', async () => {
  let capturedTask;
  const file = { path: 'C:/source/traffic.csv', name: 'traffic.csv', kind: 'data' };
  const state = {
    working: false,
    busy: false,
    draft: { title: 'Traffic study', material: 'Analyze the attached traffic data.', goal: '', files: [file], projectType: 'math', initialMode: 'solve' },
    projects: [],
    active: null,
    inputs: new Map(),
  };
  const context = {
    state,
    desktop: true,
    api: {
      averisWorkbench: async action => action === 'projectCreate'
        ? { success: true, path: 'C:/created' }
        : { success: true },
    },
    solveConfigSnapshot: () => ({ lang: '中文', group: '本科组', team: '', template: '高教社杯', envCheck: true, autoOpen: false }),
    projectTypeOf: () => 'math',
    draftMathConfig: () => ({ paperTemplate: '高教社杯', lang: '中文', group: '本科组', team: '', model: '', outDir: '', envCheck: true, autoOpen: false }),
    projectTemplateFor: () => '高教社杯',
    persistProjectPreferences: async () => true,
    saveProjectConfig() {},
    loadProjectConfig: () => ({}),
    renderProjects() {},
    saveLocalDraft() {},
    activateProject: path => { state.active = { path }; },
    savePendingTask: async (_path, task) => { capturedTask = task; },
    runPreflight: async () => false,
    initialPrompt: () => 'prompt',
    pathsEqual: (a, b) => a === b,
    projectPathKey: value => String(value).toLowerCase(),
    render() {},
    notice() {},
    $: () => ({ value: '', closest: () => ({ querySelector: () => ({ append() {} }) }), setAttribute() {}, focus() {} }),
    crypto: require('node:crypto').webcrypto,
    Date,
    Promise,
  };
  const startProject = loadFunction(
    sliceBetween('  async function startProject(runNow = true)', '  function initialPrompt('),
    'startProject',
    context,
  );

  await startProject(true);

  assert.equal(capturedTask.fileCount, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(capturedTask.expectedFiles)), [{ name: 'traffic.csv', kind: 'data', relative: '数据/traffic.csv' }]);
  assert.equal(capturedTask.requireProblem, false);
});

test('pending task records preserve attachment expectations and legacy records request a fresh check', async () => {
  const calls = [];
  const record = { version: 2, mode: 'solve', source: 'local', prompt: 'task', fileCount: 1, expectedFiles: [{ name: 'traffic.csv', kind: 'data', relative: '数据/traffic.csv' }], requireProblem: false, clientRunId: 'run-1' };
  const context = {
    api: { averisWorkbench: async (action, args) => {
      calls.push([action, args]);
      if (action === 'draftSave') return { success: true };
      return { success: true, draft: { text: JSON.stringify(record) } };
    } },
    pathsEqual: (a, b) => a === b,
    Date,
    JSON,
    Promise,
  };
  const savePendingTask = loadFunction(sliceBetween('  async function savePendingTask(', '  function saveChat('), 'savePendingTask', context);
  const loadPendingTask = loadFunction(sliceBetween('  async function loadPendingTask(', '  async function savePendingTask('), 'loadPendingTask', context);

  await savePendingTask('C:/A', record);
  const saved = JSON.parse(calls[0][1].text);
  assert.deepEqual(JSON.parse(JSON.stringify(saved.expectedFiles)), record.expectedFiles);
  assert.equal(saved.requireProblem, false);
  assert.deepEqual(JSON.parse(JSON.stringify(await loadPendingTask('C:/A'))).expectedFiles, record.expectedFiles);

  record.version = 1;
  delete record.expectedFiles;
  record.fileCount = 1;
  const legacy = await loadPendingTask('C:/A');
  assert.equal(legacy.expectedFilesIncomplete, true);
});

for(const latestRun of [{runId:'run-other',status:'running'},{runId:'run-other',status:'waiting_user',completionStatus:'TEAM_REVIEW_PENDING'}])test('launch confirmation refuses latest project state '+latestRun.status, async () => {
  let launchCalls = 0;
  const task = { prompt: 'task', mode: 'solve', source: 'local', clientRunId: 'run-new' };
  const state = {
    active: { path: 'C:/A', projectType: 'math' }, generation: 1, busy: true, view: 'preflight',
    preflight: { status: 'starting', pendingTask: task }, run: null, events: [], messages: [], currentRunId: null,
    eventSequence: 0, knownRunByPath: new Map(), projects: [], inputs: new Map(), pendingStarts: new Map(),
  };
  const context = {
    state,
    api: {
      averisWorkbench: async action => action === 'projectRead'
        ? { success: true, run: latestRun, files: [] }
        : { success: true },
      launchTask: async () => { launchCalls++; return { success: true }; },
    },
    pathsEqual: (a, b) => a === b,
    projectPathKey: value => String(value).toLowerCase(),
    loadProjectConfig: () => ({}),
    projectTypeOf: () => 'math',
    solveConfigSnapshot: () => ({}),
    renderHome() {}, render() {}, saveChat() {}, notice() {},
    savePendingTask: async () => {}, clearPendingTask: async () => {},
    persistProjectPreferences: async () => true,
    updateProjectStatus() {},
    $: () => ({ value: '' }),
    Date, Promise, String, Number, Math,
  };
  const launchTaskNow = loadFunction(sliceBetween('  async function launchTaskNow(', '  async function continueAfterMaterial('), 'launchTaskNow', context);

  const result = await launchTaskNow(task, { hasKey: true, apiBase: 'https://fixture/v1', apiModel: 'model', apiFormat: 'openai' });

  assert.equal(result, false);
  assert.equal(launchCalls, 0);
  assert.equal(state.run.runId, 'run-other');
  assert.equal(state.preflight.status, 'blocked');
});

test('a starting snapshot restores the project submission lock', async () => {
  const run = { runId: 'run-starting', status: 'starting' };
  const state = {
    active: { path: 'C:/A' }, generation: 1, readGeneration: 0, eventVersion: 0,
    currentRunId: null, eventSequence: 0, run: null, events: [], knownRunByPath: new Map(),
    view: 'dashboard', busy: false, projectPreferences: null,
  };
  const context = {
    state,
    api: { averisWorkbench: async () => ({ success: true, run, files: [], sequence: 0 }) },
    pathsEqual: (a, b) => a === b,
    loadProjectConfig: () => ({}),
    defaultTaskMode: () => 'resume',
    loadPendingTask: async () => null,
    clearPendingTask: async () => {},
    updateProjectStatus() {}, updateMeta() {}, phaseName: () => '', renderDashboard() {}, notice() {},
    window: { AverisInspector: { files: () => [] } },
  };
  const loadRunState = loadFunction(sliceBetween('  async function loadRunState(', '  async function loadChat('), 'loadRunState', context);

  await loadRunState();

  assert.equal(state.run.status, 'starting');
  assert.equal(state.busy, true);
});

test('settings returns to the project when navigation cancelled its in-flight preflight', () => {
  const state = { view: 'settings', beforeSettings: 'preflight', active: { path: 'C:/A' }, busy: true, preflight: { status: 'checking' } };
  const cancel = loadFunction(sliceBetween('  function parkPreflight()', '  function render()'), 'parkPreflight', { state, notice() {} });
  assert.equal(cancel(), true);
  assert.equal(state.preflight, null);
  assert.equal(state.beforeSettings, 'home');
  assert.equal(state.busy, false);
});

test('leaving during the final snapshot confirmation cannot launch or reopen the old project', async () => {
  let finishRead;
  let launches = 0;
  const task = { prompt: 'task', mode: 'solve', source: 'local', clientRunId: 'run-new' };
  const state = { active: { path: 'C:/A' }, generation: 1, busy: true, view: 'preflight', preflight: { status: 'starting', pendingTask: task }, pendingTaskDurable: { ...task, projectPath: 'C:/A' } };
  const context = {
    state,
    api: { averisWorkbench: () => new Promise(resolve => { finishRead = resolve; }), launchTask: async () => { launches++; return { success: true }; } },
    pathsEqual: (a, b) => a === b,
    notice() {}, render() {},
  };
  const launchTaskNow = loadFunction(sliceBetween('  async function launchTaskNow(', '  async function continueAfterMaterial('), 'launchTaskNow', context);
  const parkPreflight = loadFunction(sliceBetween('  function parkPreflight()', '  function render()'), 'parkPreflight', context);

  const pending = launchTaskNow(task, { hasKey: true });
  state.view = 'dashboard';
  assert.equal(parkPreflight(), true);
  finishRead({ success: true, files: [], run: null });
  assert.equal(await pending, false);
  assert.equal(launches, 0);
  assert.equal(state.view, 'dashboard');
  assert.equal(state.pendingTaskDurable.projectPath, 'C:/A');
  assert.equal(state.pendingStarts.size, 0);
});

test('a truncated snapshot with a missing selected file blocks before probing the provider', async () => {
  let probes = 0;
  const window = {};
  vm.runInNewContext(fs.readFileSync(require.resolve('../ui-next/preflight.js'), 'utf8'), { window });
  const result = await window.AverisPreflight.run({
    api: {
      averisWorkbench: async action => action === 'connectionLoad'
        ? { success: true, connection: { hasKey: true, apiModel: 'model' } }
        : { success: true, truncated: true, files: [{ name: 'problem.md', relative: '题目/problem.md', size: 12 }] },
      averisApiProbe: async () => { probes++; return { success: true }; },
    },
    path: 'C:/A', source: 'local', projectType: 'survey',
    expectedFiles: [{ name: 'problem.md', kind: 'problem' }, { name: 'traffic.csv', kind: 'data' }],
  });

  assert.equal(result.success, false);
  assert.equal(probes, 0);
  assert.match(result.blockers.map(item => item.detail).join('\n'), /traffic\.csv/);
});

function createProjectHarness(draft) {
  const calls = [], saved = new Map();
  const state = { working: false, busy: false, draft: { files: [], source: 'local', initialMode: 'solve', goal: '', ...draft }, projects: [], inputs: new Map(), active: null };
  const context = {
    state,
    window: { AverisApp: { solveTemplates: () => ['自动识别', '高教社杯', '数维杯秋季赛', '自定义竞赛'] } },
    desktop: true,
    api: { averisWorkbench: async (action, args) => { calls.push([action, args]); return action === 'projectCreate' ? { success: true, path: 'C:/created' } : { success: true }; } },
    solveConfigSnapshot: () => ({ template: '高教社杯', lang: '中文', group: '本科组', team: '', envCheck: true, autoOpen: false }),
    pathsEqual: (left, right) => String(left || '').toLowerCase() === String(right || '').toLowerCase(),
    persistProjectPreferences: async () => true,
    saveProjectConfig: (path, value) => saved.set(path, value),
    loadProjectConfig: path => saved.get(path) || {},
    render() {}, renderProjects() {}, saveLocalDraft() {},
    activateProject: path => { state.active = state.projects.find(project => project.path === path); },
    emptyDraft: () => ({ title: '', material: '', files: [], projectType: 'math' }),
    notice() {},
  };
  vm.createContext(context);
  vm.runInContext(sliceBetween('  function projectTypeOf(', '  async function persistProjectPreferences('), context);
  vm.runInContext(sliceBetween('  async function startProject(runNow = true)', '  function initialPrompt(') + '\n;globalThis.__tested=startProject;', context);
  return { startProject: context.__tested, state, calls, saved };
}

test('an explicitly mathematical old draft replaces the stale survey paper template with a valid math template', async () => {
  const harness = createProjectHarness({ title: 'Recovered math', material: 'Problem text', projectType: 'math', template: '正大杯', preparedTemplate: '正大杯', preparedPath: 'C:/old-survey', paperTemplate: '正大杯' });

  await harness.startProject(false);

  const create = harness.calls.find(([action]) => action === 'projectCreate')[1];
  assert.equal(create.template, '高教社杯');
  assert.equal(create.paperTemplate, '高教社杯');
  assert.equal(harness.saved.get('C:/created').paperTemplate, '高教社杯');
});

test('a registered custom mathematical paper template is retained when creating a math project', async () => {
  const harness = createProjectHarness({ title: 'Custom math', material: 'Problem text', projectType: 'math', paperTemplate: '自定义竞赛' });

  await harness.startProject(false);

  const create = harness.calls.find(([action]) => action === 'projectCreate')[1];
  assert.equal(create.template, '高教社杯');
  assert.equal(create.paperTemplate, '自定义竞赛');
});

test('a survey project keeps its independent Zhengda Cup template', async () => {
  const harness = createProjectHarness({ title: 'Survey project', material: 'Survey goal', projectType: 'survey', paperTemplate: '自定义竞赛' });

  await harness.startProject(false);

  const create = harness.calls.find(([action]) => action === 'projectCreate')[1];
  assert.equal(create.template, '正大杯');
  assert.equal(create.paperTemplate, '');
});

function loadActiveAttachment(context) {
  vm.createContext(context);
  vm.runInContext(sliceBetween('  function selectedFiles(', '  function addFiles('), context);
  vm.runInContext(sliceBetween('  function projectConfigStorageKey(', '  function emptyDraft('), context);
  vm.runInContext(sliceBetween('  async function attachToActiveProject(', '  async function continueRun(') + '\n;globalThis.__tested=attachToActiveProject;', context);
  return context.__tested;
}

function attachmentHarness(attachResult, confirm = () => true) {
  const sourceFile = { path: 'C:/source/problem.md', name: 'problem.md', size: 42 };
  const relative = '题目/problem.md';
  const project = { path: 'C:/project', name: 'Fixture', fileInfo: { [relative]: { hidden: true, alias: '旧题目' } } };
  const listed = { ...project, fileInfo: { ...project.fileInfo } };
  const state = { active: project, projects: [listed], generation: 1, snapshot: { files: [{ name: sourceFile.name, relative, size: 0 }] }, busy: false, attachBusy: false, view: 'home', panel: false };
  const calls = [], notices = [], stored = new Map();
  const context = {
    window: { confirm },
    state,
    desktop: true,
    root: { querySelectorAll: () => [] },
    api: { getFilePath: file => file.path, averisWorkbench: async (action, args) => { calls.push([action, args]); return attachResult; } },
    pathsEqual: (left, right) => String(left || '').toLowerCase() === String(right || '').toLowerCase(),
    projectPathKey: value => String(value || '').toLowerCase(),
    loadProjectConfig: path => stored.get(path) || {},
    localStorage: { getItem: key => stored.get(key) || null, setItem: (key, value) => stored.set(key, String(value)) },
    notice: (message, tone) => notices.push([message, tone]),
    renderHome() {},
    loadRunState: async () => ({ files: state.snapshot.files }),
  };
  return { attachToActiveProject: loadActiveAttachment(context), sourceFile, relative, project, listed, state, calls, notices, stored };
}

test('visible and hidden empty files require confirmation before importing a replacement', async () => {
  for (const hidden of [true, false]) {
    const prompts = [];
    const h = attachmentHarness({ success: true }, message => { prompts.push(message); return false; });
    h.project.fileInfo[h.relative].hidden = hidden;
    await h.attachToActiveProject('problem', [h.sourceFile]);
    assert.match(prompts[0], /题目\/problem.md.*备份/);
    assert.equal(h.calls.length, 0);
    assert.equal(h.project.fileInfo[h.relative].hidden, hidden);
  }
});

test('a nonempty file remains protected while an empty file can be replaced directly', async () => {
  const h = attachmentHarness({ success: true });
  h.project.fileInfo[h.relative].hidden = false;
  h.state.snapshot.files[0].size = 8;
  await h.attachToActiveProject('problem', [h.sourceFile]);
  assert.equal(h.calls.length, 0);
  h.state.snapshot.files[0].size = 0;
  await h.attachToActiveProject('problem', [h.sourceFile]);
  assert.equal(h.calls[0][1].files[0].replaceEmpty, true);
});

test('successfully re-adding a hidden same-name attachment restores it in project metadata', async () => {
  const harness = attachmentHarness({ success: true, imported: 1, reused: 1 });

  await harness.attachToActiveProject('problem', [harness.sourceFile]);

  assert.deepEqual(JSON.parse(JSON.stringify(harness.calls[0][1].files)), [{ path: 'C:/source/problem.md', kind: 'problem', replaceEmpty: true }]);
  assert.equal(harness.project.fileInfo[harness.relative].hidden, false);
  assert.equal(harness.listed.fileInfo[harness.relative].hidden, false);
  assert.equal(harness.project.fileInfo[harness.relative].alias, '旧题目');
  const saved = JSON.parse(harness.stored.get('averis.project.config.c:/project'));
  assert.equal(saved.fileInfo[harness.relative].hidden, false);
});

test('a failed same-name attachment import leaves the existing hidden-file metadata unchanged', async () => {
  const harness = attachmentHarness({ success: false, error: '同名附件内容冲突' });

  await harness.attachToActiveProject('problem', [harness.sourceFile]);

  assert.equal(harness.calls[0][0], 'projectAttach');
  assert.equal(harness.project.fileInfo[harness.relative].hidden, true);
  assert.equal(harness.listed.fileInfo[harness.relative].hidden, true);
  assert.match(harness.notices[0][0], /导入失败/);
});

