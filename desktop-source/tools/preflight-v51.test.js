'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'ui-next/preflight.js'), 'utf8');

function loadPreflight() {
  const window = {};
  vm.runInNewContext(source, { window, URL, console });
  return window.AverisPreflight;
}
function apiFixture(overrides = {}) {
  const calls = [];
  const api = {
    averisWorkbench: async action => {
      calls.push(action);
      if (action === 'connectionLoad') return { success: true, connection: { hasKey: true, apiModel: 'fixture-model', apiBase: 'https://fixture.local/v1', apiFormat: 'anthropic', connectionRevision: 'rev-1' } };
      return { success: true, files: [{ relative: '题目/题目说明.pdf', name: '题目说明.pdf', size: 10 }], approvals: [], run: null };
    },
    averisApiProbe: async options => { calls.push(['probe', options]); return { success: true, mode: 'latency', ms: 3 }; },
    checkEnvironment: async () => ({ success: true, results: { python: { ok: true, version: 'Python ready' }, latex: { ok: false, version: '未安装' }, pandoc: { ok: false, version: '未安装' } }, solverExecutableProbe: { candidateStatuses: [{ status: 'ok' }], hasShell: true } }),
    getAgentNetworkPolicy: async () => ({ success: true, enabled: true }),
    dbGetSettings: async () => { throw Error('unsafe broad settings API must not be called'); },
    calls,
    ...overrides,
  };
  return api;
}

test('preflight checks local data first, then sends only a fixed ping and never reads broad settings', async () => {
  const preflight = loadPreflight();
  let policyCalls = 0;
  const api = apiFixture({ getAgentNetworkPolicy: async () => { policyCalls++; return { success: true, enabled: false }; } });
  const result = await preflight.run({ api, path: 'C:/fixture/project', source: 'local', fileCount: 1 });
  assert.equal(result.success, true);
  assert.equal(policyCalls, 0);
  assert.equal(result.source, 'local');
  assert.ok(result.checks.some(x => x.label === '连接可用性' && x.status === 'ok'));
  assert.ok(result.checks.some(x => x.label === '数据策略' && x.status === 'ok'));
  assert.ok(result.warnings.some(x => x.label === 'LaTeX 导出'));
  const probe = api.calls.find(x => Array.isArray(x) && x[0] === 'probe');
  assert.equal(probe[1].mode, 'latency');
  assert.equal(probe[1].useStoredConnection, true);
  assert.equal(JSON.stringify(probe).includes('题目说明'), false);
  assert.equal(api.calls.findIndex(x => Array.isArray(x) && x[0] === 'probe') > api.calls.indexOf('projectRead'), true);
});

test('preflight never probes when no encrypted connection is saved', async () => {
  let probes = 0;
  const api = apiFixture({
    averisWorkbench: async action => action === 'connectionLoad' ? { success: true, connection: { hasKey: false } } : { success: true, files: [] },
    averisApiProbe: async () => { probes++; return { success: true }; },
  });
  const result = await loadPreflight().run({ api, path: 'C:/fixture/project', source: 'local', fileCount: 0 });
  assert.equal(result.success, false);
  assert.equal(probes, 0);
  assert.ok(result.blockers.some(item => item.label === '模型连接'));
});

test('preflight blocks a failed connection probe without sending project materials', async () => {
  const preflight = loadPreflight();
  let args = null;
  const api = apiFixture({ averisApiProbe: async options => { args = options; return { success: false, error: 'fixture unavailable' }; } });
  const result = await preflight.run({ api, path: 'C:/fixture/project', source: 'local', fileCount: 0 });
  assert.equal(args.mode, 'latency');
  assert.equal(args.useStoredConnection, true);
  assert.equal(JSON.stringify(args).includes('题目'), false);
  assert.equal(result.success, false);
  assert.ok(result.blockers.some(item => item.label === '连接可用性'));
});

test('preflight blocks empty attachments before any provider request', async () => {
  let probes = 0;
  const preflight = loadPreflight();
  const api = apiFixture({
    averisApiProbe: async () => { probes++; return { success: true }; },
    averisWorkbench: async action => action === 'connectionLoad' ? { success: true, connection: { hasKey: true } } : { success: true, files: [{ relative: '题目/empty.pdf', name: 'empty.pdf', size: 0, scaffold: false }] },
  });
  const result = await preflight.run({ api, path: 'C:/fixture/project', source: 'local', fileCount: 1 });
  assert.equal(result.success, false);
  assert.equal(probes, 0);
  assert.ok(result.blockers.some(x => x.label === '附件可读性'));
});

test('preflight blocks missing Python, solver or shell before probing', async t => {
  for (const [name, environment] of [
    ['Python', { success: true, results: { python: { ok: false, version: 'Python 未就绪' } }, solverExecutableProbe: { candidateStatuses: [{ status: 'ok' }], hasShell: true } }],
    ['solver', { success: true, results: { python: { ok: true } }, solverExecutableProbe: { candidateStatuses: [{ status: 'missing' }], hasShell: true } }],
    ['shell', { success: true, results: { python: { ok: true } }, solverExecutableProbe: { candidateStatuses: [{ status: 'ok' }], hasShell: false } }],
  ]) {
    await t.test(name, async () => {
      let probes = 0;
      const api = apiFixture({ checkEnvironment: async () => environment, averisApiProbe: async () => { probes++; return { success: true }; } });
      const result = await loadPreflight().run({ api, path: 'C:/fixture/project', source: 'local', fileCount: 0 });
      assert.equal(result.success, false);
      assert.equal(probes, 0);
      assert.ok(result.blockers.length > 0);
    });
  }
});

test('preflight respects global network switch without silently switching source', async () => {
  const preflight = loadPreflight();
  const api = apiFixture({ getAgentNetworkPolicy: async () => ({ success: true, enabled: false }) });
  const result = await preflight.run({ api, path: 'C:/fixture/project', source: 'agent', fileCount: 0 });
  assert.equal(result.success, true);
  assert.equal(result.globalNetwork, false);
  assert.equal(result.source, 'agent');
  assert.ok(result.warnings.some(x => x.label === '全局联网'));
});

test('snapshot validates selected attachments are present in the project', async () => {
  const preflight = loadPreflight();
  const api = apiFixture({ averisWorkbench: async action => action === 'connectionLoad' ? { success: true, connection: { hasKey: true } } : { success: true, files: [] } });
  const result = await preflight.run({ api, path: 'C:/fixture/project', source: 'local', fileCount: 2 });
  assert.equal(result.success, false);
  assert.ok(result.blockers.some(x => x.label === '附件导入'));
});

test('preflight verifies every selected file instead of accepting a partial import', async () => {
  let probes = 0;
  const api = apiFixture({
    averisWorkbench: async action => action === 'connectionLoad'
      ? { success: true, connection: { hasKey: true, apiModel: 'default-model' } }
      : { success: true, files: [{ relative: '题目/赛题.md', name: '赛题.md', size: 12 }] },
    averisApiProbe: async () => { probes++; return { success: true }; },
  });
  const result = await loadPreflight().run({
    api,
    path: 'C:/fixture/project',
    source: 'local',
    fileCount: 2,
    expectedFiles: [{ name: '赛题.md', kind: 'problem' }, { name: '交通量.csv', kind: 'data' }],
  });
  assert.equal(result.success, false);
  assert.equal(probes, 0);
  const importBlocker = result.blockers.find(item => item.label === '附件导入');
  assert.match(importBlocker?.detail || '', /交通量\.csv/);
});

test('preflight requests exact attachment checks even when the project listing is truncated', async () => {
  const expectedFiles = [{ name: 'paper.pdf', kind: 'problem' }];
  const api = apiFixture({
    averisWorkbench: async (action, args) => action === 'connectionLoad'
      ? { success: true, connection: { hasKey: true } }
      : { success: true, truncated: true, files: args.expectedFiles === expectedFiles
          ? [{ relative: '题目/paper.pdf', name: 'paper.pdf', size: 18 }] : [] },
  });
  const result = await loadPreflight().run({ api, path: 'C:/fixture/project', source: 'local', expectedFiles, requireProblem: true });
  assert.equal(result.success, true);
  assert.ok(result.warnings.some(item => item.label === '项目文件扫描'));
});

test('preflight ignores explicitly hidden zero-byte files but still checks visible files', async () => {
  const api = apiFixture({
    averisWorkbench: async action => action === 'connectionLoad'
      ? { success: true, connection: { hasKey: false } }
      : { success: true, files: [
          { relative: '题目/hidden-empty.md', name: 'hidden-empty.md', size: 0 },
          { relative: '题目/current.md', name: 'current.md', size: 18 },
        ] },
  });
  const result = await loadPreflight().run({
    api,
    path: 'C:/fixture/project',
    source: 'local',
    fileCount: 1,
    expectedFiles: [{ name: 'current.md', kind: 'problem' }],
    hiddenFiles: ['题目/hidden-empty.md'],
  });
  assert.equal(result.blockers.some(item => item.label === '附件可读性'), false);
  assert.equal(result.blockers.some(item => item.label === '附件导入'), false);
});

test('a start with no typed problem requires a non-empty problem file in the latest snapshot', async () => {
  let probes = 0;
  const api = apiFixture({
    averisWorkbench: async action => action === 'connectionLoad'
      ? { success: true, connection: { hasKey: true } }
      : { success: true, files: [{ relative: '数据/traffic.csv', name: 'traffic.csv', size: 20 }] },
    averisApiProbe: async () => { probes++; return { success: true }; },
  });
  const result = await loadPreflight().run({ api, path: 'C:/fixture/project', source: 'local', requireProblem: true });
  assert.equal(result.success, false);
  assert.equal(probes, 0);
  assert.ok(result.blockers.some(item => item.label === '题目材料'));
});

test('preflight probes the project-selected model instead of the saved connection default', async () => {
  let probeOptions = null;
  const api = apiFixture({ averisApiProbe: async options => { probeOptions = options; return { success: true, ms: 3 }; } });
  await loadPreflight().run({ api, path: 'C:/fixture/project', source: 'local', model: 'project-model' });
  assert.equal(probeOptions?.model, 'project-model');
});

test('latest project snapshot blocks a duplicate start while another run is starting or running', async t => {
  for (const run of [
    { status: 'starting' },
    { status: 'running' },
    { status: 'waiting_user', completionStatus: 'TEAM_REVIEW_PENDING' },
  ]) {
    await t.test(run.status + (run.completionStatus ? ' team review' : ''), async () => {
      let probes = 0;
      const api = apiFixture({
        averisWorkbench: async action => action === 'connectionLoad'
          ? { success: true, connection: { hasKey: true } }
          : { success: true, files: [], run },
        averisApiProbe: async () => { probes++; return { success: true }; },
      });
      const result = await loadPreflight().run({ api, path: 'C:/fixture/project', source: 'local', fileCount: 0 });
      assert.equal(result.success, false);
      assert.equal(probes, 0);
      assert.ok(result.blockers.some(item => item.label === '已有任务'));
    });
  }
});

test('survey and read-only discussion do not block on math runtime checks', async () => {
  const environment = { success: true, results: { python: { ok: false, version: 'Python 未就绪' } }, solverExecutableProbe: { candidateStatuses: [{ status: 'missing' }], hasShell: false } };
  for (const task of [{ projectType: 'survey', taskMode: 'solve' }, { projectType: 'math', taskMode: 'discussion' }]) {
    const result = await loadPreflight().run({ api: apiFixture({ checkEnvironment: async () => environment }), path: 'C:/fixture/project', source: 'local', fileCount: 0, ...task });
    assert.equal(result.success, true);
    assert.equal(result.blockers.some(item => ['Python 运行环境', 'Agent 求解器', '命令行环境'].includes(item.label)), false);
  }
});

test('UI presents explicit task modes, material wait and safe preflight controls', () => {
  const ui = fs.readFileSync(path.join(root, 'ui-next/workbench.js'), 'utf8');
  assert.ok(ui.includes('name="taskMode"'));
  assert.ok(ui.includes('继续求解'));
  assert.ok(ui.includes('修改成果'));
  assert.ok(ui.includes('waiting_material'));
  assert.ok(ui.includes('确认并继续'));
  assert.ok(ui.includes('继续原求解会话'));
  assert.ok(ui.includes('AverisPreflight.run'));
  assert.ok(!ui.includes('submitTask(text,!!state.run'));
});
