'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const rulesRoot = path.resolve(__dirname, '..', 'vendor', 'kernel-src', 'rules-library');
const readRule = relativePath => fs.readFileSync(path.join(rulesRoot, relativePath), 'utf8');

test('data rules allow modeling from supplied, derived, public, and estimated inputs', () => {
  const rule = readRule('common/数据/读数据规则.md');
  assert.match(rule, /题面.*推导.*公开.*估计/s);
  assert.match(rule, /参数估计|参数标定/);
  assert.match(rule, /情景.*敏感性/s);
  assert.match(rule, /私有.*不可替代/s);
  assert.doesNotMatch(rule, /目录为空或没有附件数据[^\n]*保持 UNKNOWN/);
});

test('public numerical sources are permitted with provenance and applicability checks', () => {
  const rule = readRule('external/01-solving/数学建模AI协作规范.md');
  assert.match(rule, /公开数据.*参数/);
  assert.match(rule, /来源.*访问日期.*单位.*适用/s);
  assert.doesNotMatch(rule, /搜框架，不搜数值/);
  assert.doesNotMatch(rule, /allowed_domains|blocked_domains/);
  assert.match(rule, /成品答案/);
});

test('optional collaboration rules preserve all-question coverage before repair', () => {
  const rule = readRule('external/01-solving/数学建模AI协作规范.md');
  assert.match(rule, /全部问题.*首轮.*修复/s);
  assert.match(rule, /按模型类型/);
  assert.doesNotMatch(rule, /不继续做下一个问题|全部5个子问题|跳过退化测试直接进入下一个问题/);
  assert.doesNotMatch(rule, /螺距|把手|盘入和盘出/);
});

test('both self-check schemes accept a complete text problem and recorded scenario assumptions', () => {
  for (const scheme of ['parse内置', 'parse绘图专精']) {
    const rule = readRule(`solve/${scheme}/0-执行自检.md`);
    assert.match(rule, /对话.*完整题面/);
    assert.match(rule, /估计|标定/);
    assert.match(rule, /情景.*敏感性/s);
  }
});

test('each question keeps its required six informative figures', () => {
  const codeRule = readRule('solve/parse内置/modules/2-代码模板.md');
  const plotRule = readRule('solve/parse内置/modules/3-绘图方法.md');
  const constraints = readRule('solve/parse内置/modules/1-约束规则.md');
  const planTemplate = readRule('solve/parse内置/求解计划模板.md');
  const rules = [codeRule, plotRule, constraints, planTemplate].join('\n');

  assert.match(codeRule, /每个问题至少 6 张/);
  assert.match(plotRule, /每个问题至少 6 张/);
  assert.match(planTemplate, /每问至少6张/);
  assert.match(readRule('solve/parse绘图专精/求解计划模板.md'), /每问至少6张/);
  assert.match(rules, /六张图都要承载实际数据、模型结果或验证信息/);
  assert.match(rules, /不能用重复、空白或与问题无关的图凑数/);
});
