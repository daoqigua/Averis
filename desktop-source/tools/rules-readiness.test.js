'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const patch = require('../rules-readiness-patch');
const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

const kernel = 'dist/kernel/src/';

test('rules readiness patches compose, parse, and stay idempotent on the packaged kernel sources', () => {
  const files = [
    ['services/resource-resolution.js', patch.patchResourceResolution],
    ['services/rules-library.js', patch.patchRulesLibrary],
    ['core/bootstrap.js', patch.patchBootstrap],
    ['ipc/task.js', patch.patchTaskIpc],
    ['ipc/project.js', patch.patchProjectIpc],
    ['ipc/health.js', patch.patchHealthIpc],
    ['services/task/index.js', patch.patchTaskService]
  ];
  for (const [file, transform] of files) {
    const first = transform(read(kernel + file));
    new vm.Script(first, { filename: file });
    assert.equal(transform(first), first, file + ' transform should be idempotent');
  }
});

test('worker validates and synchronizes cache using verified manifest without a main-thread fallback', () => {
  const resource = patch.patchResourceResolution(read(kernel + 'services/resource-resolution.js'));
  const rules = patch.patchRulesLibrary(read(kernel + 'services/rules-library.js'));
  assert.match(resource, /verifiedManifest=null/);
  assert.match(resource, /if \(!verifiedManifest\) assertManifest\(officialRoot\)/);
  assert.match(resource, /for\(const \[rel,info\] of Object\.entries\(manifest\.files\)\)/);
  assert.match(rules, /workerData\.manifestSource/);
  assert.match(rules, /workerData\.resourceSource/);
  assert.match(rules, /_verifiedManifest = value\.manifest/);
  assert.doesNotMatch(rules, /fallback[^\n]*ensureLibraries\(\)/i);
  assert.doesNotMatch(rules, /createRulesLibrary\(rootDir\)/);
});

test('bootstrap creates a pending barrier before IPC registration and shows window before starting rules work', () => {
  const source = patch.patchBootstrap(read(kernel + 'core/bootstrap.js'));
  const promise = source.indexOf('let rulesReady = new Promise');
  const registration = source.indexOf('registerAll(ctx)');
  const createWindow = source.indexOf('mainWindow = createWindow(config, getIconPath)');
  const afterPaint = source.indexOf('const startRulesAfterPaint');
  assert.ok(promise >= 0 && promise < registration);
  assert.ok(createWindow >= 0 && createWindow < afterPaint);
  assert.match(source, /resolveCurrentTemplate\(null, db\)/);
  assert.match(source, /whenRulesReady: \(\) => \{ if \(!rulesReadinessStarted\) startRulesReadiness\(\); return rulesReady; \}/);
  assert.match(source, /projectPathRevision\+\+/);
  assert.match(source, /StartupPerf/);
  assert.doesNotMatch(source, /rulesLib\.ensureLibraries\(\);/);
});

test('rules-dependent project IPC waits; template path no longer returns a pre-sync placeholder', () => {
  const source = patch.patchProjectIpc(read(kernel + 'ipc/project.js'));
  assert.match(source, /get-project-path', async \(\) => \{ const e = await _awaitRulesReady\(\)/);
  assert.match(source, /list-templates', async \(\) => \{ const e = await _awaitRulesReady\(\)/);
  for (const channel of ['list-solve-schemes','list-paper-formats','test-compile-template','download-template-zip']) {
    const i = source.indexOf("ipcMain.handle('" + channel + "'");
    const body = source.indexOf('const _rulesReadyError = await _awaitRulesReady();', i);
    assert.ok(i >= 0 && body > i, channel + ' must await rule sync');
  }
});

test('launch-task waits for background rules readiness and fails closed if initialization rejects', async () => {
  const source = patch.patchTaskIpc(read(kernel + 'ipc/task.js'));
  const handlers = Object.create(null);
  let launchCalls = 0;
  const ipcMain = { handle(name, fn) { handlers[name] = fn; } };
  const taskService = {
    init() {}, launch: async () => { launchCalls++; return { success: true }; },
    abort: async () => ({}), getState: () => ({}), resetSolvePaper: () => ({}), requestCompact: () => ({})
  };
  const userService = { getLoginStatus: () => ({ loggedIn: false }) };
  const mockRequire = id => {
    if (id === 'electron') return { ipcMain };
    if (id.startsWith('node:')) return require(id);
    if (id === '../services/task') return taskService;
    if (id === '../services/user') return userService;
    if (id === '../services/task-safety') return { register() {} };
    if (id === '../services/task/prompt') return { normalizeError: error => error.message };
    if (id === '../services/workbench-service') return { register() {}, getPrivateConnection: () => null };
    if (id === '../core/logger') return { log() {} };
    throw new Error('unexpected module ' + id);
  };
  const module = { exports: {} };
  vm.runInNewContext(source, { require: mockRequire, module, exports: module.exports, console }, { filename: 'task.js' });
  let release;
  const ready = new Promise(resolve => { release = resolve; });
  module.exports.register({ whenRulesReady: () => ready });
  const pending = handlers['launch-task']({}, {});
  await Promise.resolve();
  assert.equal(launchCalls, 0, 'the task service must not run before rule cache readiness');
  release();
  const result = await pending;
  assert.equal(result.success, true);
  assert.equal(launchCalls, 1);

  const rejectedHandlers = Object.create(null);
  const rejectedIpcMain = { handle(name, fn) { rejectedHandlers[name] = fn; } };
  const rejectedRequire = id => id === 'electron' ? { ipcMain: rejectedIpcMain } : mockRequire(id);
  const rejectedModule = { exports: {} };
  vm.runInNewContext(source, { require: rejectedRequire, module: rejectedModule, exports: rejectedModule.exports, console }, { filename: 'task.js' });
  rejectedModule.exports.register({ whenRulesReady: () => Promise.reject(new Error('manifest invalid')) });
  const failed = await rejectedHandlers['launch-task']({}, {});
  assert.equal(failed.success, false);
  assert.match(failed.error, /manifest invalid/);
  assert.equal(launchCalls, 1, 'failed readiness must never launch a task');
});

test('make.js wires readiness patches and checks their generated markers', () => {
  const make = read('make.js');
  assert.ok(make.includes('rulesReadiness.patchResourceResolution'));
  assert.ok(make.includes('rulesReadiness.patchBootstrap'));
  assert.ok(make.includes("'averis-rules-readiness-v1'"));
  assert.ok(make.includes("'_averisVerifiedRulesManifest'"));
  assert.ok(!make.includes('rules-sync-worker.js'), 'inline worker avoids a separate asar worker entry point');
});
