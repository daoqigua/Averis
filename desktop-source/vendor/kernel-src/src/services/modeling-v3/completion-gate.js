'use strict';

const REPAIR_GUIDANCE = Object.freeze({
  problem_contract: '修正 题目/problem-spec.json 的题面/附件来源与问题清单，确保每个问题有唯一 id，且 unresolved 已关闭。',
  method_contract: '修正 求解/model-plan.json：每个问题都要有模型、结构、假设、参数、数据输入和非空 evidence.caseIds；不得用族标签代替结构证据。',
  deliverable_contract: '按 数据/resultN.xlsx 的原始模板写回最终工作簿；不要覆盖模板后把它当模板。确保任务收尾生成的 workbook_contract 案例真实执行并通过固定 Sheet/表头检查。',
  semantic_contract: '修正 求解/评价域.json、求解/目标语义.json、求解/benchmark-comparison.json 及 求解/题意歧义.json，并让求解代码实际消费同一评价域/量词/基准口径；文件存在不等于通过。',
  solver_receipt: '对实际运行了代码或求解器的问题补齐 求解/问题X/结果/run-manifest.json，写真实 solver id/kind/version/command/exitCode、parametersSha256、inputs/outputs 与真实 SHA-256。问题目录外的共享输出必须在对应 outputs 条目写 question/questionId。纯解析问题保留 question-first-pass.json 的 FIRST_PASS_ANALYTIC 方法说明和题目目录内推导产物，求解器回执标为不适用；科学验证状态仍由独立验证证据判定。',
  engine_participation: '要么在 求解/引擎输入.json 写出可执行 spec 并让求解器消费引擎输出，要么删除 model-plan 中未执行的 engine/engines 声明；不得只凭 family=simulation 声称专业引擎参与。',
  validation_integrity: '补齐/修正每问 validation-input.json 与独立验证证据；缺少独立实现、声明案例未执行或验证报告缺失时不能标 PASS。',
  paper_figures: '每题至少六张有实际信息的图表，存入对应题目的图片目录并在论文正文引用。流程图、空白、损坏或重复图片不计，图表内容需人工核对。',
  paper_traceability: '补齐 论文/paper-consistency-input.json 中可机器复算的数值绑定，并修复 paper-consistency-report.json / paper-quality-report.json 的失败项。',
});

function blockingGaps(report, materialRequested = false) {
  if (!report?.enforced) return [];
  // Only machine-repairable gaps may trigger an automatic rework turn.  Items
  // such as human review / edit disclosure require a person, so letting them
  // drive the rework loop burns tokens without ever closing the gate.
  const gaps = Array.isArray(report.repairableGaps) ? report.repairableGaps : [];
  if (!materialRequested && !report.inputBlockedGaps?.length) return gaps;
  // Final paper delivery is deferred until the inputs arrive. Failed checks still need repair.
  return gaps.filter(item => item.status === 'FAIL' || !['PAPER_MISSING', 'PAPER_FIGURES_INSUFFICIENT'].includes(item.reason));
}

function humanReviewGaps(report) {
  if (!report?.enforced) return [];
  return Array.isArray(report.humanReviewGaps) ? report.humanReviewGaps : [];
}

function inputBlockedGaps(report) {
  if (!report?.enforced) return [];
  return Array.isArray(report.inputBlockedGaps) ? report.inputBlockedGaps : [];
}

function buildQuestionFirstPassContinuationPrompt(queue) {
  const pending = Array.isArray(queue?.pendingQuestions) ? queue.pendingQuestions : [];
  if (!pending.length) return '';
  const rows = pending.map(item => `- ${item.question}: ${item.reason}`).join('\n');
  return [
    '⚠️ 全题首轮求解队列还没有覆盖全部问题。先完成队列首轮，不进入缺口修复轮。',
    '',
    `机器检查发现 ${pending.length} 个问题仍没有有效首轮状态。`,
    rows,
    '',
    '请按题号从上往下处理尚未首轮尝试的问题，并更新 求解/question-first-pass.json。',
    '- 计算型或混合型问题用合适方法完成首轮，并保留真实执行结果和 run-manifest.json。',
    '- model-plan 明确声明为 analytical 的解析推导问题，保留题目目录内的非空推导产物，并用 FIRST_PASS_ANALYTIC 记录方法与 artifactPath；此状态不代表结论通过科学验证。',
    '- 脚本失败时记录 FIRST_PASS_FAIL 和具体错误原因，再继续下一题。',
    '- 在判定材料缺失前，先检查题面、现有输出、可复算关系和公开来源，并尝试适用于题意的估计、标定、理论推导或带来源的情景分析。把估计/情景和实测数据区分开，报告其范围、依据与敏感性。',
    '- 确实存在不可替代的决定性输入时记录 FIRST_PASS_UNKNOWN。每项 missingInputs 必须列出 description、source、sourceType、acquisitionStatus 和 impact。只有明确缺失的用户私有必要材料才可分类为 required_attachment 或 user_specific。',
    '- 首轮覆盖只表示已尝试或已记录材料缺口，不表示科学验证 PASS。',
    '- 完成所有首轮状态前不要修复已尝试的问题。',
  ].join('\n');
}

function summarizeGaps(report, limit = 8) {
  const gaps = blockingGaps(report);
  return gaps.slice(0, limit).map(item => {
    if (item.detail) return '- ' + item.capabilityId + ' ' + item.detail;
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
  const publicResearchRequired = gaps.some(item => item.actionability === 'PUBLIC_RESEARCH');
  const publicResearchGuidance = publicResearchRequired
    ? [
      '联网检索缺口处理：当前 Agent 网络权限开启时，先用可用的网络检索工具查官方或原始公开来源，记录链接、访问时间、字段单位、适用范围与数据提取方法。来源数值要通过单位/范围/量纲核对，必要时做敏感性分析。',
      '不可替代的公开资料仍缺失时保留 public_source。记录 PUBLIC_SOURCE_UNAVAILABLE 和 searchAttempt 的 query、checkedAt、results。联网关闭时记录 NETWORK_DISABLED，工具不可用时记录 SEARCH_TOOL_UNAVAILABLE 和 searchAttempt.unavailableReason。禁止虚构检索，完成其余工作后等待补充。',
    ].join('\n')
    : '';
  return [
    `⚠️ 执行尚未通过软件的完成前证据门（第 ${attempt}/${maxAttempts} 次自动返工）。`,
    '',
    '系统已在当前工作区真实运行本地验证并生成以下缺口；这些不是“建议”，而是完成前必须补齐的证据：',
    summarizeGaps(report),
    '',
    '请直接修复并重新运行受影响的求解/验证/论文步骤：',
    guidance,
    publicResearchGuidance,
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
  inputBlockedGaps,
  summarizeGaps,
  buildCapabilityContinuationPrompt,
  buildQuestionFirstPassContinuationPrompt,
};
