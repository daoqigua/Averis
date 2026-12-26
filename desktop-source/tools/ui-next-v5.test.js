'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

test('5.1 renderer entry includes the workbench, settings, preflight, and inspector modules', () => {
  const html = read('index.html');
  for (const asset of ['ui-next/workbench.css','ui-next/settings.css','ui-next/inspector.css','ui-next/appearance.js','ui-next/settings.js','ui-next/inspector.js','ui-next/preflight.js','ui-next/workbench.js']) assert.ok(html.includes(asset), asset);
  assert.ok(read('make.js').includes("fs.cpSync(path.join(ROOT,'ui-next'),path.join(rdir,'ui-next'),{recursive:true})"));
});

test('5.1 main window preserves classic renderer and uses an independent lifecycle event subscriber', () => {
  const ui = read('ui-next/workbench.js');
  assert.ok(ui.includes("classic.hidden = true"));
  assert.ok(ui.includes('api.onAverisAgentEvent'));
  assert.ok(ui.includes('api.onAppCloseBlocked'));
  assert.ok(ui.includes('taskMode'));
  assert.ok(ui.includes('function defaultTaskMode(run)'));
  assert.ok(ui.includes("run?.completionStatus === 'TEAM_REVIEW_PENDING' || run?.status === 'waiting_user'"));
  assert.ok(ui.includes('runSnapshot'));
  assert.ok(ui.includes('savePendingTask(projectPath,task)'));
  assert.ok(ui.includes('continueAfterMaterial'));
  assert.ok(!ui.includes('api.onAgentEvent ||'));
  assert.ok(ui.includes("const meta=payload.meta||{}"));
  assert.ok(ui.includes("meta.channel!=='thinking'"));
  assert.match(ui, /function updateProjectStatus\(path,\s*run\)/);
  assert.ok(ui.includes('data-action="continue-warnings"'));
  assert.ok(ui.includes('仅发送最小连接探针，不附带项目材料'));
  assert.ok(ui.includes("const projectPath=state.active?.path,generation=state.generation"));
  assert.ok(ui.includes('const hadFocus=!!input&&document.activeElement===input'));
  assert.ok(ui.includes('submitTask(state.run?text:initialPrompt(text,state.source),state.taskMode,state.source)'));
});

test('user-supplied-only runs explicitly disable agent network access without overriding global policy', () => {
  const build = read('make.js');
  assert.ok(build.includes("apiConfig?.dataSource === 'local'"));
  assert.ok(build.includes('averis-data-source-forward-v1'));
});

test('5.0 scripts parse cleanly', () => {
  for (const file of ['ui-next/workbench.js','ui-next/settings.js','ui-next/inspector.js','bridge.js','make.js']) {
    const result = spawnSync(process.execPath, ['--check', path.join(root,file)], { encoding:'utf8' });
    assert.equal(result.status, 0, file + ': ' + (result.stderr || result.stdout));
  }
});
