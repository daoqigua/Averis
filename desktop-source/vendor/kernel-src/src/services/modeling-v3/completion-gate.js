'use strict';

const REPAIR_GUIDANCE = Object.freeze({
  problem_contract: '修正 题目/problem-spec.json 的题面/附件来源与问题清单，确保每个问题有唯一 id，且 unresolved 已关闭。',
  method_contract: '修正 求解/model-plan.json：每个问题都要有模型、结构、假设、参数、数据输入和非空 evidence.caseIds；不得用族标签代替结构证据。',
  deliverable_contract: '按 数据/resultN.xlsx 的原始模板写回最终工作簿；不要覆盖模板后把它当模板。确保任务收尾生成的 workbook_contract 案例真实执行并通过固定 Sheet/表头检查。',
  semantic_contract: '修正 求解/评价域.json、求解/目标语义.json、求解/benchmark-comparison.json 及 求解/题意歧义.json，并让求解代码实际消费同一评价域/量词/基准口径；文件存在不等于通过。',
  solver_receipt: '为每问补齐 求解/问题X/结果/run-manifest.json，写真实 solver id/kind/version/command/exitCode、parametersSha256、inputs/outputs 与真实 SHA-256。',
  engine_participation: '要么在 求解/引擎输入.json 写出可执行 spec 并让求解器消费引擎输出，要么删除 model-plan 中未执行的 engine/engines 声明；不得只凭 family=simulation 声称专业引擎参与。',
  validation_integrity: '补齐/修正每问 validation-input.json 与独立验证证据；缺少独立实现、声明案例未执行或验证报告缺失时不能标 PASS。',
  paper_traceability: '补齐 论文/paper-consistency-input.json 中可机器复算的数值绑定，并修复 paper-consistency-report.json / paper-quality-report.json 的失败项。',
});

function blockingGaps(report) {
  if (!report?.enforced) return [];
  // Only machine-repairable gaps may trigger an automatic rework turn.  Items
  // such as human review / edit disclosure require a person, so letting them
  // drive the rework loop burns tokens without ever closing the gate.
  return Array.isArray(report.repairableGaps) ? report.repairableGaps : [];
}

function humanReviewGaps(report) {
  if (!report?.enforced) return [];
  return Array.isArray(report.humanReviewGaps) ? report.humanReviewGaps : [];
}

function summarizeGaps(report, limit = 8) {
  const gaps = blockingGaps(report);
  return gaps.slice(0, limit).map(item => {
    const capability = (report.capabilities || []).find(entry => entry.id === item.capabilityId);
    const detail = capability?.evidence ? JSON.stringify(capability.evidence).slice(0, 900) : '';
    return `- ${item.capabilityId}: ${item.status} / ${item.reason || 'UNKNOWN'}${detail ? '\n  证据: ' + detail : ''}`;
  }).join('\n');
}

function buildCapabilityContinuationPrompt(report, attempt = 1, maxAttempts = 5) {
  const gaps = blockingGaps(report);
  if (!gaps.length) return '';
  const guidance = gaps
    .map(item => REPAIR_GUIDANCE[item.capabilityId])
    .filter(Boolean)
    .filter((item, index, list) => list.indexOf(item) === index)
    .map((item, index) => `${index + 1}. ${item}`)
    .join('\n');
  return [
    `⚠️ 执行尚未通过软件的完成前证据门（第 ${attempt}/${maxAttempts} 次自动返工）。`,
    '',
    '系统已在当前工作区真实运行本地验证并生成以下缺口；这些不是“建议”，而是完成前必须补齐的证据：',
    summarizeGaps(report),
    '',
    '请直接修复并重新运行受影响的求解/验证/论文步骤：',
    guidance,
    '',
    '硬性要求：',
    '- 不得用文字声称“已通过”替代文件与数值证据。',
    '- 不得伪造命令、退出码、哈希、独立实现或引擎调用记录。',
    '- 无适用依据时保留 UNKNOWN / REVIEW_REQUIRED，并说明缺什么；不要编造 PASS。',
    '- 只修复缺口，不要重做已经通过的部分。',
  ].join('\n');
}

module.exports = {
  REPAIR_GUIDANCE,
  blockingGaps,
  humanReviewGaps,
  summarizeGaps,
  buildCapabilityContinuationPrompt,
};
