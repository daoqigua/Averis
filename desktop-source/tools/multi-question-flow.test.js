'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const root = path.resolve(__dirname, '..');
const kernel = path.join(root, 'vendor', 'kernel-src');
const read = relative => fs.readFileSync(path.join(kernel, relative), 'utf8');

test('every solve scheme records a failed first pass and continues through the full question list', () => {
  const mainGuide = read('rules-library/common/主引导.md');
  assert.match(mainGuide, /首轮与修复顺序/);
  assert.match(mainGuide, /全部问题.*首轮.*修复/s);
  assert.doesNotMatch(mainGuide, /不通过不进入下一问/);

  for (const scheme of ['parse内置', 'parse绘图专精']) {
    const selfCheck = read(`rules-library/solve/${scheme}/0-执行自检.md`);
    const solveSpec = read(`rules-library/solve/${scheme}/求解规范.md`);
    assert.match(selfCheck, /首轮.*失败.*下一问/s, `${scheme} must continue after a failed first pass`);
    assert.match(selfCheck, /每一问.*首轮尝试记录后.*建立修复清单/s, `${scheme} must repair failed first passes before paper delivery`);
    assert.doesNotMatch(selfCheck, /不通过不进入下一问/);
    assert.match(solveSpec, /修复/);
    assert.match(solveSpec, /首轮/);
  }
});

test('the runtime prompt preserves the two-pass order when task history is resumed', () => {
  const promptSource = read('src/services/task/prompt.js');
  const taskSource = read('src/services/task/index.js');
  const runnerSource = read('src/services/task/runner.js');
  const selfCheck = read('rules-library/solve/parse内置/0-执行自检.md');
  const mainGuide = read('rules-library/common/主引导.md');
  assert.match(promptSource, /多问题首轮与修复顺序/);
  assert.match(promptSource, /relationships\.randomnessSource/);
  assert.match(taskSource, /逐问首轮状态/);
  assert.match(taskSource, /按失败清单集中修复/);
  assert.doesNotMatch(taskSource, /只修当前缺口，且每轮最多改一处缺口/);
  assert.match(runnerSource, /assessQuestionFirstPass\(workDir\)/);
  assert.match(runnerSource, /buildQuestionFirstPassContinuationPrompt\(questionFirstPass\)/);
  assert.match(runnerSource, /closeOpenBlocks\(waitingForMaterial \? 'waiting_material' : 'error', blockedReason\)/);
  assert.match(runnerSource, /if \(waitingForMaterial\) send\('text', \{ content: terminalMessage \}\)/);
  assert.match(selfCheck, /公开数据.*联网开关/);
  assert.match(mainGuide, /公开资料.*检索/);

  const { buildPrompt } = require(path.join(kernel, 'src/services/task/prompt.js'));
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'averis-multi-question-prompt-'));
  try {
    const built = buildPrompt({
      isModify: false,
      workDir,
      prompt: 'solve the full problem',
      isResume: true,
      preloadedRules: '',
      preBlocks: '',
      problemSpec: null,
    });
    assert.match(built, /首轮求解队列/);
    assert.match(built, /全部问题的首轮都已尝试后/);
    assert.match(built, /单题科学验证失败阻断其余问题/);
    assert.match(built, /先按失败清单进行有限、针对性的修复/);
    assert.match(built, /仍只有科学验证缺口无法闭合/);
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }

  const onlinePrompt = buildPrompt({
    isModify: false,
    workDir: 'fixture',
    prompt: 'solve',
    isResume: false,
    preloadedRules: '',
    preBlocks: '',
    problemSpec: null,
    networkEnabled: true,
  });
  const offlinePrompt = buildPrompt({
    isModify: false,
    workDir: 'fixture',
    prompt: 'solve',
    isResume: false,
    preloadedRules: '',
    preBlocks: '',
    problemSpec: null,
    networkEnabled: false,
  });
  assert.match(onlinePrompt, /联网检索已开启/);
  assert.match(onlinePrompt, /官方、原始或可追溯来源/);
  assert.match(offlinePrompt, /联网检索已关闭/);
  assert.doesNotMatch(offlinePrompt, /联网检索已开启/);
});
