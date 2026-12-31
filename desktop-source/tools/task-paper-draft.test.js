'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const kernelRoot = path.resolve(__dirname, '../vendor/kernel-src');
const completionGate = require(path.join(kernelRoot, 'src/services/modeling-v3/completion-gate'));

function read(relativePath) {
  return fs.readFileSync(path.join(kernelRoot, relativePath), 'utf8');
}

test('a complete first-pass paper can be handed off with only scientific validation gaps', () => {
  const report = {
    capabilities: [{
      id: 'validation_integrity',
      evidence: {
        questions: [{
          status: 'FAIL',
          caseExecutionStatus: 'COMPLETED',
          failedCaseCount: 1,
        }],
      },
    }],
  };

  assert.equal(typeof completionGate.canHandOffScientificReview, 'function');
  assert.equal(completionGate.canHandOffScientificReview(
    report,
    [{ capabilityId: 'validation_integrity' }],
    true,
    '',
  ), true);
  assert.equal(completionGate.canHandOffScientificReview(
    report,
    [{ capabilityId: 'validation_integrity' }, { capabilityId: 'paper_traceability' }],
    true,
    '',
  ), false);
  assert.equal(completionGate.canHandOffScientificReview({
    capabilities: [{
      id: 'validation_integrity',
      evidence: { questions: [{ status: 'FAIL', caseExecutionStatus: 'FAIL' }] },
    }],
  }, [{ capabilityId: 'validation_integrity' }], true, ''), false);
  assert.equal(completionGate.canHandOffScientificReview(
    report,
    [{ capabilityId: 'validation_integrity' }],
    false,
    '',
  ), false);
  assert.equal(completionGate.canHandOffScientificReview(
    report,
    [{ capabilityId: 'validation_integrity' }],
    true,
    '论文 PDF 尚未生成',
  ), false);
  assert.equal(completionGate.canHandOffScientificReview(
    { capabilities: [{ id: 'method_contract' }] },
    [{ capabilityId: 'validation_integrity' }],
    true,
    '',
  ), false);
});

test('the paper describes concrete limits without software-status wording', () => {
  const paperRules = read('rules-library/paper/rules.md');
  const abstract = read('rules-library/paper/system/sections/00.摘要/摘要(默认)/摘要.tex');
  const resultAnalysis = read('rules-library/paper/system/sections/05.模型建立与求解/模型建立求解（默认）/subs/问题#（默认）/subs/结果分析（默认）/结果分析.tex');
  const writingRules = [paperRules, abstract, resultAnalysis].join('\n');

  assert.doesNotMatch(writingRules, /没有证据.{0,30}(?:明确写|标).{0,10}未验证/);
  assert.match(writingRules, /不使用软件状态词/);
  assert.match(writingRules, /适用条件|适用范围/);
  assert.match(writingRules, /未覆盖|尚未.*对照|结论.*范围/);
});

test('the paper target has one page rule, keeps six meaningful figures, and requests a plain-language handoff', () => {
  const paperRules = read('rules-library/paper/rules.md');
  const abstract = read('rules-library/paper/system/sections/00.摘要/摘要(默认)/摘要.tex');
  const modeling = read('rules-library/paper/system/sections/05.模型建立与求解/模型建立求解（默认）/模型建立求解.tex');
  const plotRules = read('rules-library/solve/parse内置/modules/3-绘图方法.md');
  const prompt = read('src/services/task/prompt.js');
  const runner = read('src/services/task/runner.js');

  assert.match(paperRules, /16.?20/);
  assert.match(paperRules, /至少 12,000 字、平均每页不少于 750 字/);
  assert.match(paperRules, /少于 450 字的正文页不超过正文页数的 15%/);
  assert.match(paperRules, /建模依据、关键推导、求解过程、定量结果和结果解释/);
  assert.doesNotMatch(paperRules, /每题\s*6[–-]12\s*页/);
  assert.doesNotMatch(abstract, /30\s*页以上/);
  assert.doesNotMatch(modeling, /每题\s*6[–-]12\s*页/);
  assert.match(plotRules, /每个问题至少\s*6\s*张/);
  assert.match(plotRules, /流程图另计/);
  assert.match(prompt, /自然中文逐问概括实际结果/);
  assert.match(prompt, /文字充分、逻辑连贯、结构完整/);
  assert.match(prompt, /bodyMinTotalCharacters/);
  assert.match(prompt, /PDF正文平均不少于/);
  assert.match(prompt, /自然中文/);
  assert.match(runner, /finalScientificHandoff/);
  assert.match(runner, /qualityStatus === 'FAIL' && !finalScientificHandoff/);
  assert.match(runner, /if \(incomplete \|\| hasGateGaps\)/);
});
