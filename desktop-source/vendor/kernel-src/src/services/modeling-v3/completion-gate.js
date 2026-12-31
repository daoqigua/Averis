'use strict';

const REPAIR_GUIDANCE = Object.freeze({
  model_dimensions: '逐问对照求解/model-plan.json、计算代码、结果/computation-evidence.json 和 run-manifest.json，查明维数冲突，按实际计算统一口径再运行。禁止删除字段来消除报错。',
  model_diagnostics: '先核对原题约束，修正会改变结论的求解代码，再运行受影响的问题及其下游。用原始输入做独立对照，保留修正前后结果与适用范围。',
  paper_delivery: '补齐论文中缺少的推导、对照图、解释和真实文献。每问至少6张有不同信息的图，流程图另计，图在问题目录内生成并由实际章节引用。按交付门给出的赛事页数、正文总字数、平均每页字数和稀疏页比例逐项达标，参考文献、附录及其后的补充文件不计入正文。每问正文都要写清输入口径、关键推导、算法步骤、定量结果、结果解释和敏感性或边界讨论，不能用图表、重复句子、放大图片或空白页凑页数。确认所有活跃 TeX 和图表源文件都已纳入最新 PDF 后，再重新编译并逐页检查。',
  problem_contract: '修正 题目/problem-spec.json 的题面/附件来源与问题清单，确保每个问题有唯一 id，且 unresolved 已关闭。',
  method_contract: '对未检验的估计参数实际做扰动、重复次数或搜索范围敏感性试验，记录变化对结果的影响。修正 求解/model-plan.json：每个问题都要有模型、结构、假设、参数、数据输入和非空 evidence.caseIds；不得用族标签代替结构证据。',
  deliverable_contract: '按 数据/resultN.xlsx 的原始模板写回最终工作簿；不要覆盖模板后把它当模板。确保任务收尾生成的 workbook_contract 案例真实执行并通过固定 Sheet/表头检查。',
  semantic_contract: '修正 求解/评价域.json、求解/目标语义.json、求解/benchmark-comparison.json 及 求解/题意歧义.json，并让求解代码实际消费同一评价域/量词/基准口径；文件存在不等于通过。',
  solver_receipt: '对实际运行了代码或求解器的问题补齐 求解/问题X/结果/run-manifest.json，写真实 solver id/kind/version/command/exitCode、parametersSha256、inputs/outputs 与真实 SHA-256。问题目录外的共享输出必须在对应 outputs 条目写 question/questionId。纯解析问题保留 question-first-pass.json 的 FIRST_PASS_ANALYTIC 方法说明和题目目录内推导产物，求解器回执标为不适用；科学验证状态仍由独立验证证据判定。',
  engine_participation: '要么在 求解/引擎输入.json 写出可执行 spec 并让求解器消费引擎输出，要么删除 model-plan 中未执行的 engine/engines 声明；不得只凭 family=simulation 声称专业引擎参与。',
  validation_integrity: '补齐/修正每问 validation-input.json 与独立验证证据；MISSING_CASE_TYPE 需按实际计算填写 type 和可执行字段，DUPLICATE_CASE_ID 需逐项核对唯一编号及 model-plan 引用。MISSING_THRESHOLD_RELATION 需按原题填写 relation（lt/le/gt/ge/eq），identical_source_locator 需使用独立复算结果。缺少独立实现、声明案例未执行或验证报告缺失时不能标 PASS。',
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

function inputBlockedGaps(report) {
  if (!report?.enforced) return [];
  return Array.isArray(report.inputBlockedGaps) ? report.inputBlockedGaps : [];
}

function canHandOffScientificReview(report, gaps, firstPassComplete, baseIncomplete) {
  if (!firstPassComplete || baseIncomplete || !Array.isArray(gaps) || !gaps.length) return false;
  if (!Array.isArray(report?.capabilities)) return false;
  const validation = report.capabilities.find(item => item.id === 'validation_integrity');
  const questions = Array.isArray(validation?.evidence?.questions) ? validation.evidence.questions : [];
  if (!questions.length || report.inputBlockedGaps?.length) return false;
  if (report.capabilities.some(item => item.status === 'FAIL' && item.id !== 'validation_integrity')) return false;
  // Only residual reviews may accompany a scientific handoff. Broken receipts,
  // missing paper content, and unexecuted local repairs remain blocking.
  for (const gap of gaps) {
    if (gap.capabilityId === 'validation_integrity') continue;
    if (gap.status !== 'REVIEW_REQUIRED' || gap.actionability === 'PUBLIC_RESEARCH') return false;
    const evidence = report.capabilities.find(item => item.id === gap.capabilityId)?.evidence;
    if (gap.capabilityId === 'method_contract' && evidence?.dispatch?.length
        && evidence.dispatch.every(entry => entry.status === 'READY')
        && !evidence.missingQuestions?.length && !evidence.errors?.length && !evidence.inputRequirements?.length) continue;
    if (gap.capabilityId === 'paper_traceability' && evidence?.consistencyStatus === 'PASS'
        && evidence.numericBindingCount > 0 && evidence.executedCaseCount > 0
        && evidence.paperQualityStatus === 'REVIEW_REQUIRED') continue;
    if (gap.capabilityId === 'model_diagnostics' && evidence?.issues?.length) continue;
    return false;
  }
  return questions.every(item => (
    ['PASS', 'FAIL', 'UNKNOWN', 'REVIEW_REQUIRED'].includes(item.status)
    && !item.caseIssues?.some(entry => !entry.executed)
    && item.caseExecutionStatus !== 'FAIL'
    && Number(item.failedCaseExecutionCount || 0) === 0
  )) && questions.some(item => ['FAIL', 'UNKNOWN', 'REVIEW_REQUIRED'].includes(item.status));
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

function summarizeGaps(report, limit = Infinity) {
  return blockingGaps(report).slice(0, limit).map(item => {
    const evidence = report.capabilities?.find(entry => entry.id === item.capabilityId)?.evidence;
    if (item.capabilityId === 'model_dimensions') {
      return (evidence?.problems || []).flatMap(problem => (problem.mismatches || []).map(diff =>
        problem.question + '的' + ({ stateVariableCount: '状态变量数', constraintCount: '约束数', decisionVariableCount: '决策变量数' }[diff.field] || '模型维数')
          + '（' + diff.field + '）在计划中为 ' + diff.declared + '，计算记录为 ' + diff.observed + '。'
      )).join('\n');
    }
    if (evidence?.issues?.length) return evidence.issues.join('\n');
    if (item.capabilityId === 'method_contract' && evidence?.dispatch?.length) {
      const issues = evidence.dispatch.flatMap(entry => (entry.reasons || []).map(reason =>
        entry.question + ' ' + reason.replace('ESTIMATED_PARAMETER_WITHOUT_SENSITIVITY:', '待做敏感性分析的参数为 ')));
      if (issues.length) return issues.join('\n');
    }
    if (item.capabilityId === 'solver_receipt' && evidence?.questions?.length) {
      const affected = evidence.questions.filter(q => !['PASS', 'NOT_APPLICABLE'].includes(q.status));
      return affected.map(q => q.question + '运行回执需要修复，检查 ' + (q.problems?.map(p => p.reason).join('、') || q.reason)).join('\n');
    }
    if (item.capabilityId === 'validation_integrity' && evidence?.questions?.length) {
      return evidence.questions.filter(q => q.status !== 'PASS' && (!item.questions?.length || item.questions.includes(q.question)))
        .map(q => q.question + ' ' + q.reason + ' ' + (q.caseIssues || []).map(entry =>
          entry.id + ' ' + entry.errors.join('、')).join('；')).join('\n');
    }
    if (item.capabilityId === 'paper_traceability') {
      return '核对论文与结果表中的数值、图表引用及结论表述。figure_predates_results 需按最新结果重绘或提供制图时保存的来源哈希，pdf_predates_source 需重编译。'
        + [...(evidence?.failedChecks || []), ...(evidence?.findings || [])].filter(Boolean).join('、');
    }
    return (item.questions || []).join('、') + ' ' + (REPAIR_GUIDANCE[item.capabilityId] || item.reason);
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
      '若会话未提供网络工具或检索无可靠结果，记录真实的工具限制、搜索词和已核对来源，并把该项留在 REVIEW_REQUIRED；不要要求用户上传公开数据，也不要声称已完成实际检索。',
    ].join('\n')
    : '';
  return [
    `⚠️ 执行尚未通过软件的完成前证据门（第 ${attempt}/${maxAttempts} 次自动返工）。`,
    '',
    '先处理模型、约束、计算和维数问题，重算后再检查论文。禁止仅调整声明、回执或验证格式。优先完成能改变结果或交付物的工作。',
    gaps.map(item => item.capabilityId).join('、'),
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
    '- 修复主程序后重算受影响的全部下游问题，按最新表头重新运行绘图程序，核对摘要、各问、检验表和结论的样本数与数值，更新来源哈希后重新编译 PDF。完成合理复核仍有科学局限时，在适用位置写清具体条件，交付饱满的竞赛论文和 PDF，再用自然语言说明各问结果和待改进点。',
  ].join('\n');
}

module.exports = {
  REPAIR_GUIDANCE,
  blockingGaps,
  humanReviewGaps,
  inputBlockedGaps,
  canHandOffScientificReview,
  summarizeGaps,
  buildCapabilityContinuationPrompt,
  buildQuestionFirstPassContinuationPrompt,
};
