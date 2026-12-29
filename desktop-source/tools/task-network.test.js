'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');

const kernel = path.resolve(__dirname, '../vendor/kernel-src');
const taskPath = path.join(kernel, 'src/services/task/index.js');
const taskSource = fs.readFileSync(taskPath, 'utf8');
const { buildPrompt } = require(path.join(kernel, 'src/services/task/prompt.js'));

function makeLaunchFixture(workDir, rawPolicy) {
  const taskRequire = createRequire(taskPath);
  const policyReads = [];
  let launched = null;
  const mocks = {
    electron: { app: {} },
    '../auth': { verifySessionForOperation: () => true },
    './watcher': { startFileWatcher() {}, stopFileWatcher() {} },
    './pre-read': { preReadInputs: async () => {} },
    './resume-guard': { inspectPriorWork: () => null },
    '../modeling-v3/problem-spec': { buildProblemSpec: () => null },
    '../modeling-v3/task-lifecycle': { initializeTaskLifecycle() {} },
    './runner': {
      createRunner: () => async options => { launched = options; },
      buildAgentEnv() {},
    },
    './executable': { resolveClaudeCodeExecutable: () => '', resolveGitBashDirs: () => [], resolvePwshPath: () => '' },
    './task-preferences': {
      normalizeTaskPreferences: () => ({}),
      buildPreferencePrompt: () => '',
      writeTaskPreferenceSnapshot() {},
    },
    '../resource-resolution': { resolveTaskResources: () => ({ record: {} }) },
    '../../core/logger': { log() {} },
    '../../env/python': { getPythonEnvDir: () => null },
    '../../env/latex': { getStatus: () => ({ installed: false }) },
    './resource-rules': { loadTaskRules: () => ({ preBlocks: '', preloadedRules: '', diagnostics: { pythonCommon: {} } }) },
    '../project': { injectTeamInfo: () => ({ success: true }) },
    '../modeling-v3/provider-billing': { recordSnapshot: async () => {} },
    '../modeling-v3/provider-usage': { inferProviderFromConfig: () => 'fixture' },
  };
  const moduleObject = { exports: {} };
  const sdkImport = "agentSdk = await import('@anthropic-ai/claude-agent-sdk');";
  assert.ok(taskSource.includes(sdkImport));
  const loadTask = new Function('require', 'module', 'exports', 'fixtureSdk', taskSource.replace(sdkImport, 'agentSdk = fixtureSdk;'));
  loadTask(request => Object.hasOwn(mocks, request) ? mocks[request] : taskRequire(request), moduleObject, moduleObject.exports, {
    query() { throw new Error('Launch fixture must not call a model'); },
  });
  const taskService = moduleObject.exports;
  taskService.init({
    getWorkDir: () => workDir,
    getProjectPath: () => workDir,
    getMainWindow: () => null,
    setTaskState() {},
    db: {
      // Intentionally stale to prove the prompt uses the same narrow policy lookup as the runner.
      getAllSettings: () => ({ aiNetwork: rawPolicy === '0' ? '1' : '0' }),
      getSetting(key, fallback) {
        policyReads.push([key, fallback]);
        if (rawPolicy instanceof Error) throw rawPolicy;
        return rawPolicy;
      },
      prepare: () => ({ run() {} }),
    },
    workspace: { readWsState: () => ({}), markTaskStarted() {} },
  });
  return { taskService, policyReads, launched: () => launched };
}

test('normal launch pins one saved network policy into both the prompt and runner', async () => {
  for (const rawPolicy of ['1', 1, true, undefined, '', '0', 0, false, null, new Error('unavailable')]) {
    const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'averis-network-launch-'));
    try {
      const fixture = makeLaunchFixture(workDir, rawPolicy);
      const result = await fixture.taskService.launch({
        projectPath: workDir,
        prompt: 'Run a generic modeling problem',
        apiConfig: { apiBase: 'http://127.0.0.1:1/anthropic', apiKey: 'fixture-only', apiModel: 'fixture-only', apiFormat: 'anthropic' },
      });
      const expected = ['1', 1, true].includes(rawPolicy);
      assert.equal(result.success, true);
      assert.deepEqual(fixture.policyReads, [['aiNetwork', '1']]);
      assert.equal(fixture.launched().networkEnabled, expected);
      assert.match(fixture.launched().prompt, expected ? /联网检索已开启/ : /联网检索已关闭/);
    } finally {
      fs.rmSync(workDir, { recursive: true, force: true });
    }
  }
});

test('an explicit local-data run stays offline even when the global network setting is enabled', async () => {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'averis-local-data-network-'));
  try {
    const fixture = makeLaunchFixture(workDir, '1');
    const result = await fixture.taskService.launch({
      projectPath: workDir,
      prompt: 'Solve using project data only',
      apiConfig: {
        apiBase: 'http://127.0.0.1:1/anthropic', apiKey: 'fixture-only',
        apiModel: 'fixture-only', apiFormat: 'anthropic', dataSource: 'local',
      },
    });
    assert.equal(result.success, true);
    assert.equal(fixture.launched().networkEnabled, false);
    assert.match(fixture.launched().prompt, /联网检索已关闭/);
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
});

test('agent environment honors the pinned policy and keeps the configured model endpoint reachable', () => {
  const runnerSource = fs.readFileSync(path.join(kernel, 'src/services/task/runner.js'), 'utf8');
  const scope = vm.createContext({
    path,
    app: { getPath: () => 'fixture' },
    toShortPath: value => value,
    fs: { existsSync: () => true },
    process: { env: { PATH: 'fixture' } },
    URL,
  });
  vm.runInContext(runnerSource.slice(runnerSource.indexOf('function buildAgentEnv('), runnerSource.indexOf('module.exports = { createRunner')), scope);
  const config = { baseURL: 'https://model.fixture.example/v1', apiKey: 'fixture', model: 'fixture' };
  const online = scope.buildAgentEnv(config, null, null, 'fixture', true, 'high');
  const offline = scope.buildAgentEnv(config, null, null, 'fixture', false, 'high');
  assert.equal(online.HTTPS_PROXY, undefined);
  assert.equal(offline.HTTPS_PROXY, 'http://127.0.0.1:1');
  assert.match(offline.NO_PROXY, /model\.fixture\.example/);
  assert.equal(offline.ANTHROPIC_MODEL, 'fixture');
});

test('online research has an executable public-source fallback and conditional modeling is allowed', () => {
  const options = { isModify: false, workDir: 'fixture', prompt: 'Solve', preloadedRules: '', preBlocks: '' };
  const online = buildPrompt({ ...options, networkEnabled: true });
  const offline = buildPrompt({ ...options, networkEnabled: false });
  assert.match(online, /WebSearch\/WebFetch.*实际工具和返回结果/);
  assert.match(online, /Bash\/命令执行工具.*Python 标准库/);
  assert.match(online, /记录真实请求和取得的内容/);
  assert.match(online, /有依据的参数估计\/标定、合理假设和情景或敏感性试验/);
  assert.match(online, /synthetic=true/);
  assert.doesNotMatch(online, /合成情景只有在题面或用户明确要求时才可生成/);
  assert.match(offline, /联网检索已关闭。不要尝试外网请求/);
  assert.doesNotMatch(offline, /可使用 Python 标准库或现有 HTTP 工具访问/);
});
