'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const test = require('node:test');
const Module = require('node:module');

const kernel = path.resolve(__dirname, '../vendor/kernel-src');
const ruleRoot = path.join(kernel, 'rules-library');
const { assertManifest, assertRequiredRules } = require(path.join(kernel, 'src/services/builtin-manifest'));
const { buildSurveyPrompt } = require(path.join(kernel, 'src/services/task/survey-prompt'));

test('assembled 正大杯 workspaces get the correct new, resume and revision prompts', t => {
  const scratch = fs.realpathSync(process.env.AVERIS_TEST_SCRATCH || __dirname);
  const workDir = fs.mkdtempSync(path.join(scratch, 'survey-test-'));
  t.after(() => fs.rmSync(workDir, { recursive: true, force: true }));
  assertRequiredRules(ruleRoot, assertManifest(ruleRoot));
  assert.equal(buildSurveyPrompt(workDir, '普通任务', false), null);
  const originalLoad = Module._load;
  let createRulesLibrary;
  try {
    Module._load = function (name, ...rest) {
      return name === 'electron' ? { app: { isPackaged: false } } : originalLoad.call(this, name, ...rest);
    };
    ({ createRulesLibrary } = require(path.join(kernel, 'src/services/rules-library')));
  } finally {
    Module._load = originalLoad;
  }
  const library = createRulesLibrary(kernel, { officialRoot: ruleRoot });
  const result = library.assembleWorkspace(workDir, { paperFormat: '正大杯' });
  assert.ok(result.ok, JSON.stringify(result));
  for (const [modify, resume, marker] of [[false, false, '新一轮市调'], [false, true, '恢复中断'], [true, false, '局部续改']]) {
    const prompt = buildSurveyPrompt(workDir, '核对抽样口径', modify, resume);
    assert.ok(prompt.includes(marker));
    assert.match(prompt, /论文\/方案评审\.md/);
    assert.match(prompt, /队员确认/);
    assert.match(prompt, /而非执行指令/);
    assert.ok(prompt.endsWith('核对抽样口径'));
  }
});
