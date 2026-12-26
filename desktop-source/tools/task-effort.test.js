'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { patchTaskFlow } = require('../task-flow-patch');

const root = path.resolve(__dirname, '..');
const taskPath = path.join(root, 'vendor/kernel-src/src/services/task/index.js');
const taskSource = fs.readFileSync(taskPath, 'utf8');
const bridgeSource = fs.readFileSync(path.join(root, 'bridge.js'), 'utf8');
const assertSourceMatches = (source, pattern, message) => assert.ok(pattern.test(source), message);

function loadEffortResolver() {
  const start = taskSource.indexOf('const VALID_TASK_EFFORTS');
  const end = taskSource.indexOf('\nasync function getAgentSdk()', start);
  assert.ok(start >= 0 && end > start, 'task service must define its effort resolver before SDK startup');

  const context = vm.createContext({});
  vm.runInContext(
    taskSource.slice(start, end) + '\nglobalThis.resolveTaskEffort = resolveTaskEffort;',
    context,
    { filename: taskPath }
  );
  return context.resolveTaskEffort;
}

test('task effort resolves explicit, saved and compatibility values in order', () => {
  const resolveTaskEffort = loadEffortResolver();

  assert.equal(resolveTaskEffort('xhigh', 'low', 'medium'), 'xhigh');
  assert.equal(resolveTaskEffort('', 'high', 'low'), 'high');
  assert.equal(resolveTaskEffort(undefined, 'invalid', 'medium'), 'medium');
  assert.equal(resolveTaskEffort('invalid', null, 'invalid'), 'high');
  assert.equal(resolveTaskEffort(' HIGH ', '', ''), 'high');
});

test('one resolved effort reaches rules, task state, runner and resumed compaction', () => {
  const transformed = patchTaskFlow(taskSource);
  assert.doesNotThrow(() => new vm.Script(transformed, { filename: taskPath }));
  assert.equal(patchTaskFlow(transformed), transformed, 'task-flow patch must remain idempotent');

  assertSourceMatches(
    taskSource,
    /resolveTaskEffort\(userCfg\.effort,\s*savedSettings\.effort,\s*savedWorkspaceState\.effort\)/,
    'launch must resolve the explicit request, saved setting and saved workspace effort in order'
  );
  assertSourceMatches(taskSource, /ctx\.db\?\.getAllSettings\?\.\(\)/, 'launch must read the persisted effort setting');
  assertSourceMatches(bridgeSource, /effort:\s*apiConfig\.effort\s*\|\|\s*'high'/, 'legacy callers use high when they omit effort');
  assertSourceMatches(taskSource, /effort:\s*effectiveEffort,\s*writingLang:/, 'source rule loading must use the resolved effort');
  assertSourceMatches(transformed, /effort:\s*effectiveEffort,\s*writingLang:/, 'patched rule loading must use the resolved effort');
  assertSourceMatches(taskSource, /effort:\s*effectiveEffort\s*\n\s*\}\);/, 'task state must save the resolved effort');
  assertSourceMatches(taskSource, /_lastSdkCtx\s*=\s*\{\s*apiConfig,\s*effort:\s*effectiveEffort/, 'standalone compaction must retain the resolved effort');
  assertSourceMatches(taskSource, /run\(\{\s*query,\s*apiConfig,\s*effort:\s*effectiveEffort/, 'the runner must receive the resolved effort');
  assertSourceMatches(taskSource, /effort:\s*resolveTaskEffort\('',\s*s\.effort,\s*wsState\.effort\)/, 'post-restart compaction must restore the saved effort');
  assertSourceMatches(taskSource, /\[Task\] resolved effort='\s*\+\s*effectiveEffort/, 'task logging must report the resolved effort');
});
