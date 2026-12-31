// parse — 提示词构建 + 恢复上下文 + 错误翻译
const path = require('path');
const fs = require('fs');
const CONFIG = require('../../core/config');

// 扫描工作区已存在的文件，生成清单注入 prompt
//   解决 agent 不知道哪些文件是装配时复制的模板、直接 Write 被拒的问题
function scanExistingFiles(workDir) {
  if (!workDir || !fs.existsSync(workDir)) return '';
  const files = [];
  const walk = (dir, rel) => {
    try {
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      for (const e of entries) {
        const full = path.join(dir, e.name);
        const r = rel ? rel + '/' + e.name : e.name;
        if (e.isDirectory()) {
          // 跳过深层目录和结果目录（太长），只扫一层子目录的根级文件
          if (!rel) walk(full, r);
        } else {
          files.push(r);
        }
      }
    } catch (_) {}
  };
  walk(workDir, '');
  if (!files.length) return '';
  // 按目录分组，便于阅读
  files.sort();
  return files.map(f => '   - ' + f).join('\n');
}

// 确保「修改索引.md」存在并有内容，再读取注入 prompt。
//   自愈：索引由系统在求解/修改完成时生成；但旧工作区/打包环境可能从未生成过，
//   若开工前发现索引缺失或为空，就现场调用 index-scanner 先生成一次，避免修改模式盲搜烧上下文。
function ensureModifyIndex(workDir) {
  if (!workDir) return '';
  try {
    const p = path.join(workDir, '修改索引.md');
    let need = !fs.existsSync(p);
    if (!need) {
      try { need = !fs.readFileSync(p, 'utf-8').trim(); } catch (_) { need = true; }
    }
    if (need) {
      try {
        const { generateModifyIndex } = require('./index-scanner');
        generateModifyIndex(workDir);
        try { require('../../core/logger').log('[Index] 开工前索引缺失，已现场生成 | dir=' + workDir); } catch {}
      } catch (_) {}
    }
    if (fs.existsSync(p)) return fs.readFileSync(p, 'utf-8').slice(0, 8000).trim();
  } catch (_) {}
  return '';
}

function buildPrompt({ isModify, workDir, prompt, isResume, recentChat, preBlocks, preloadedRules, problemSpec, networkEnabled = true }) {
  const surveyPrompt = require('./survey-prompt').buildSurveyPrompt(workDir, prompt, isModify, isResume);
  if (surveyPrompt) return surveyPrompt;
  // 任务滚动记忆指令（C：应用级上下文管理）
  //   工作区根目录维护一个内部笔记文件「任务记忆.{mode}.md」，让 agent 自己滚动记录关键进度/决策。
  //   · 开工/恢复时先读它 → 即使底层上下文被 auto-compact 压缩，关键信息也不丢
  //   · 阶段完成时更新它 → 为压缩/中断恢复留存最新的任务状态
  //   记忆独立：solve/modify 各用各的记忆文件，互不串扰
  const memFile = CONFIG.getTaskMemoryFile(isModify ? 'modify' : 'solve');
  const memoryBlock = [
    '', '## 任务记忆',
    '1. 工作区根目录有一个内部笔记文件：' + memFile + '（已自动创建，勿删除、勿改名、勿写入最终成果）。',
    '2. 【开工前必读】每次开始干活前，先 Read ' + memFile + '；若感觉上下文不完整、或刚发生过"上下文压缩"，立即重新 Read 它恢复状态。',
    '3. 【阶段后更新】每完成一个阶段（读题/规划/求解/写论文/编译验证）或做出关键决策，就把当前进度精简成几行覆盖更新进该文件（保留：当前进度、已完成/待办、关键决策与结论、已生成的文件）。',
    '4. 该文件仅是你的内部笔记，不属于最终成果，不要把它写进论文或导出。',
  ].join('\n');

  // 扫描工作区已存在的文件清单（装配时复制的模板/规则文件）
  //   注入 prompt 让 agent 知道哪些文件已存在、Write 前要先 Read
  const existingFiles = scanExistingFiles(workDir);
  const existingFilesBlock = existingFiles
    ? ['', '## 工作区已存在的文件清单（装配时复制，覆盖写入前必须先 Read）', existingFiles].join('\n')
    : '';

  if (isModify) {
    // 修改模式：注入最近对话 + 任务记忆 + 工作区文件清单 + 修改规则，让 AI 有上下文记忆、知道文件、明确继续推进。
    //   修复：之前只拼 workDir + prompt，AI 完全没有记忆与上下文，导致——
    //   - 反应慢（每次像第一次看到任务，需重新读文件理解）
    //   - 不听话（不知道之前/其他修改意图）
    //   - 读了文件就停（不知道下一步该干什么，缺少「继续推进」指令）

    // 最近对话历史（前端已计算好，优先参考，避免重复问/回退）
    const modifyChat = (Array.isArray(recentChat) && recentChat.length)
      ? ['', '## 最近的对话历史（上下文记忆，围绕最新需求推进，勿重复、勿回退）',
         ...recentChat.map(m => '· ' + (m.role === 'user' ? '用户' : '你') + '：' + String(m.text || '').replace(/\s+/g, ' ').slice(0, 600)),
        ].join('\n')
      : '';

    // 任务记忆文件（modify 用自己的记忆文件，开工先读、阶段后更新；有内容则直接注入，省一次 Read 往返）
    let modifyMemContent = '';
    try {
      const memPath = path.join(workDir, memFile);
      if (fs.existsSync(memPath)) modifyMemContent = fs.readFileSync(memPath, 'utf-8').slice(0, 4000).trim();
    } catch {}
    const modifyMemoryBlock = [
      '', '## 任务记忆',
      '工作区根目录有内部笔记：' + memFile + '（已自动创建，勿删除、勿改名、勿写入最终成果）。',
      '这是你【跨轮次】的长期记忆：对话窗只保留上一轮，所以你前面几轮做过的修改、结论都必须靠这个文件记住。',
      '每次开工前先 Read ' + memFile + '；若上下文不完整、刚发生过压缩，立即重新 Read 恢复状态，并按其中的「原始修改目标/待办项」继续推进，不要停下、不要只输出摘要。',
      '完成本轮后，把当前进度精简成【覆盖式】整体替换全文件（保留：原始修改目标、当前进度、已改/待改、关键决策、涉及文件）。★ 只写当前最新状态，【绝不要】逐轮追加、累积历史——每次都用压缩后的最新版覆盖整个文件。',
      ...(modifyMemContent ? ['', '--- 当前任务记忆内容（已直接注入，优先参考）---', modifyMemContent] : []),
    ].join('\n');

    // 工作区已存在文件清单（装配时复制的，覆盖写入前必须先 Read）
    const modifyExistingBlock = existingFiles
      ? ['', '## 工作区已存在的文件清单（装配时复制，覆盖写入前必须先 Read）', existingFiles].join('\n')
      : '';

    // 修改索引：系统在求解/修改完成时自动生成的文件地图（脚本↔图片↔论文引用）
    //   · 开工前自愈：若索引缺失/为空（旧工作区/打包环境），先现场生成再注入
    //   · 有内容直接注入，省一次 Read 往返 + 让 agent 一开始就掌握全貌，避免盲搜烧上下文
    const modifyIndexContent = ensureModifyIndex(workDir);
    const modifyIndexBlock = modifyIndexContent
      ? ['', '## 修改索引（系统自动生成，文件定位地图）',
         '下表已列出每个脚本/章节/图片的定位与说明，直接按图索骥定位目标文件，禁止盲目全盘搜索。',
         '--- 修改索引.md 内容 ---', modifyIndexContent].join('\n')
      : '';

    // 执行准则：强行动导向，避免「读了就停/反问用户/不按意图执行」
    const modifyDo = [
      '', '## 执行准则（最高优先级，必须遵守）',
      '你是执行代理，不是答疑助手。用户已经下达明确的修改目标，你的职责是【自主完成修改】，而不是【询问用户该怎么做】。',
      '1. 【禁止反问】除非用户指令指的是根本不存在/无关的文件，否则严禁询问"要改什么/改哪些文件/具体怎么做"，直接基于已有信息动手。',
      '2. 【标准流程】对"改这张图/改这个文件"类指令：定位生成该产物的源码脚本 → Read 源码 → 按用户意图修改 → 重新运行脚本生成新产物 → 确认已覆盖 → 用中文汇报改动。',
      '3. 【看图不行就看代码】若无法直接查看图片/图表内容，就打开生成它的 .py 代码，从代码入手优化：图例信息更完整规范、字体与字号、网格线、坐标轴标签、配色、图幅尺寸、DPI 等，朝"更专业、更高级"的方向改。',
      '4. 【定位方法】优先用上面注入的「修改索引」定位：它已列出每个脚本/章节/图片的定位与说明，直接找到目标（如 图04_xxx.png 对应 求解/问题X/问题X.py 与论文章节），只改目标，别动其它问题。仅在索引没有命中时才用 Grep/Glob 补充定位。',
      '5. 【禁止回显】Read 文件是为了理解与修改，汇报时只讲"改了什么、为什么"，严禁把大段源码/文件内容原文回显到回复里（会浪费上下文）。',
      '6. 【必须落地】每个改动都要真正写入文件并重新运行生成产物，不允许只 Read 文件后就结束该轮。',
      '7. 【默认方向】拿不准"高级/更好看"的标准时，采用学术论文常用风格：清晰图例、完善坐标轴、字号一致、去多余边框、DPI≥300，这是默认可执行方向，无需向用户确认。',
      '8. 用户要求提升数值精度或科学结论时，围绕现有论文与求解结果增量复核：先确认需要改进的具体问题，再补算、更新受影响的结果和章节、重新编译 PDF。重算时按新表头重绘，核对摘要、正文、检验表、结论与最新结果，更新 paper-consistency-input.json 的数值和制图来源哈希。保留未受影响的部分，并在回复中说明改进后的结果和仍需处理的边界。',
    ].join('\n');

    // 修改规则：边界 + 先读后写 + 索引优先
    const modifyRules = [
      '', '## 修改模式规则',
      '1. 工作区边界：' + workDir + '，所有读写/命令限定在此目录内，禁止访问工作目录外。',
      '2. 与用户交流使用中文。',
      '3. 先读后写：已存在的文件必须先 Read 才能 Write/Edit；新建文件可直接 Write。',
      '4. 索引优先：开工先看「修改索引」区，按定位直接找目标文件，减少盲目搜索；索引内容会随每次求解/修改完成自动刷新。',
    ].join('\n');

    return [
      '【修改模式】工作目录：' + workDir,
      '',
      modifyDo,
      '', '## 用户指令', prompt,
      modifyChat,
      modifyMemoryBlock,
      modifyExistingBlock,
      modifyIndexBlock,
      modifyRules,
    ].filter(Boolean).join('\n');
  }

  const policy = require('../modeling-v3/delivery-review').paperPolicy(workDir, problemSpec);
  const formatNote = policy.automatic
    ? '题面赛事为' + (policy.competition || '待核实') + '。自动装配的' + (policy.format || '通用') + '模板只提供排版骨架。请先核对题面与附件中的赛事、语言、匿名和页数要求，模板不匹配时按实际赛事调整正文、封面和提交格式。'
    : '沿用用户选择的论文模板' + policy.format + '，核对题面格式要求。';
  const pageNote = policy.minPages
    ? '正文' + policy.minPages + '–' + policy.maxPages + '页'
    : policy.maxPages ? (policy.wholePaper ? '全文' : '正文') + '不超过' + policy.maxPages + '页' : '按赛事或指定模板控制篇幅';
  const lengthNote = [
    pageNote,
    Number.isFinite(policy.bodyMinTotalCharacters) ? '正文至少' + policy.bodyMinTotalCharacters + '字' : '',
    'PDF正文平均不少于' + policy.bodyMinCharsPerPage + '字/页',
    '少于' + policy.bodySparsePageChars + '字的正文页不超过' + Math.round(policy.bodySparsePageRatio * 100) + '%',
  ].filter(Boolean).join('；');
  const evidenceBlock = problemSpec ? [
    '', '## ProblemSpec 与结果证据契约',
    JSON.stringify(problemSpec, null, 2),
    '1. 题目、附件、Sheet、单位和关键公式必须以来源文件为准；无法提取或缺失时保持 UNKNOWN/REVIEW_REQUIRED。',
    '每个 model 必须声明 solutionMode:"analytical|computational|mixed"。FIRST_PASS_ANALYTIC 仅适用于 model-plan.json 中同一问题显式声明 solutionMode:"analytical"，且该题目录内有非空推导产物；computational 或 mixed 必须提供真实执行回执。不要为了通过文件检查选择不符合实际方法的模式。',
    '2. 先完成模型组织，再写求解代码。必须在 求解/model-plan.json 声明每个问题的模型：{schemaVersion:"modeling-v3.model-plan.1",models:[{id,question,family,name,structure,assumptions,parameters,dataInputs,inputRequirements:[{id,description,source,sourceType:"required_attachment|user_specific|public_source|derived|model_estimate",acquisitionStatus:"ATTACHMENT_MISSING|RESEARCH_REQUIRED|PUBLIC_SOURCE_UNAVAILABLE",impact,status:"MISSING",blocking:true,searchAttempt}],evidence:{status:"AVAILABLE",caseIds:[]}}]}。inputRequirements 只记录确实阻止当前问题给出有依据数值结果的输入。先判断输入是题面/附件缺失、用户私有材料、需要检索的公开数据、可由现有数据推导，还是可合理估计的模型参数。只有前两类在确实无法取得时才可能需要用户补材料；公开数据先检索，可推导量先计算，估计参数要注明依据并做敏感性分析。不得把一般方法不确定性冒充缺失输入。family 只允许 optimization、prediction、evaluation、statistics、simulation。不能归入这五类时必须写 family:"unknown" 并说明 unsupportedReason，不得强行套用已有关型或求解器。',
    '若某问适合本地优化/预测/评价/统计/仿真引擎，另写 求解/引擎输入.json：{schemaVersion:"modeling-v3.engine-inputs.1",models:[{id,question,family,spec,usedBySolver,consumedBy}]}；spec 必须含 assumptions、parameters 及该引擎所需数据。收尾会真实执行并写 求解/引擎调用记录.json 与 求解/引擎结果/<modelId>.json。没有可执行 spec 时不得声称专业引擎参与。',
    '模型结构不能只写族标签。structure 至少记录 quantities.decisionVariableCount/objective/constraintCount/stateVariableCount、data.sampleSize/historicalObservationCount/timeOrdered、relationships.dynamic/transition/differentialEquationCount、relationships.randomness/randomnessSource、relationships.network、evaluation.objects/indicators、prediction.target/horizon、statistics.estimand/hypothesis 中与本题相关者。dynamic 可用 true，或用非空文字描述状态随时间的变化；也可把演化说明放在非空 transition 或正数 differentialEquationCount。randomness 用 true 表示随机机制，并在 relationships.randomnessSource 写明非空分布或情景来源；network 可用 true 或简短非空文字描述网络结构。空字符串、false、null、空数组与空对象不构成结构证据。声明族必须由这些结构要素支持，结构冲突时保持 FAIL/REVIEW_REQUIRED，不能按题号、文件名或关键词派发。',
    '静态网络可用 simulation 记录真实 objective、data.sampleSize、network 和构边规则 transition，令 dynamic=false。无时间状态的随机试验记录 objective、data.sampleSize、randomness=true 与 randomnessSource。选择方法前写清题目判定条件、反例和边界，检查简化是否改变结论；不要为仿真虚构状态量。涉及概率或最优阈值时在 summary.json 写 inputs.probabilityThreshold、metrics.curve:[{probability}]、metrics.best、candidateCount、testedCount。核对首个可行点下方的不可行点或真实定义域边界。若用替代模型，写 inputs.proxy、calibrated、requestedSize、simulatedSize（同单位），多档则逐行写两种规模。先小规模校验，再按原要求运行；空结果要验证可行域与排除理由。',
    '每条 assumption 优先使用对象：{assumptionId,assumptionDescription,assumptionSource,sourceType,justification,affectedQuestions,affectedParameters,validationMethod,sensitivityImpact}。sourceType 只允许 problem、user、external、data-estimated、literature、modeler、unknown；自行假设必须说明理由和敏感性影响。parameter 使用 {parameterId,name,value,sourceType,source,justification,sensitivityTested}。不得把自行假设写成题面条件。',
    '3. 每个 求解/问题X/结果/ 必须在写完数值后生成 validation-input.json；任务收尾会自动运行本地 validator，并生成 validation-report.json 与 求解/validation-summary.json。缺少输入时系统会记录 UNKNOWN，不得把 UNKNOWN 写成 PASS，也不得伪造 PASS。每个关键 case 写 validation:{level,method,independentImplementation,solverProgramId,validationProgramId,referenceType,protocol,officialCaseCode,officialLog}；同一程序重跑最多 V1，自建仿真不能写 official，缺少官方编码/日志时不能声明 V4。',
    '验证输入必须使用非空 cases[] 或 artifactChecks[]（不得只写 metrics/checks 的 PASS 标签）。每个案例必须有唯一非空 id（兼容旧字段 caseId；两者同时出现时必须相同，冲突判 FAIL，缺失判 UNKNOWN，重复 id 判 FAIL）。model-plan.json 的 evidence.caseIds 必须逐一出现在 validation-input.json 并实际执行；声明但未执行的案例不得记为 PASS。示例为 {"id":"compare","type":"source_comparison","actual":{"source":"结果.json","pointer":"metrics.value"},"reference":{"source":"复算.json","pointer":"/value"},"absoluteTolerance":0.000001}。series_property 需 source、pointer、property（nonnegative 或 nonincreasing）；strict_threshold 需 source、pointer、threshold、errorBound、precision:"raw" 和明确的 relation（lt/le/gt/ge/eq）。JSON 用点分路径或 / 开头的 JSON Pointer，CSV 用唯一 filter 与 column 或从零开始的 行号.列名。按实际文件填写工作区相对路径，独立验证写 validation.inputProvenance:{origin,source,sha256}。只有同时记录 validation.independentImplementation:true、与主求解器不同的 solverProgramId/validationProgramId、不同的 solverProgramHash/validationProgramHash、不同的 solverAlgorithmId/algorithmId，以及真实独立输入来源和 SHA-256，才可判为 V2；仅把文件命名为“独立复核”或重复运行同一程序不得升级。缺少可执行检查时保留 UNKNOWN。',
    '涉及二元判据或代理分类时，在 summary.json 的 inputs.decisionRule 记录判定规则，并用 type:"decision_examples"、source、pointer 定位数组。每项为 {expected:布尔值,actual:布尔值}，expected 根据题意手算或独立实现，actual 必须由实际求解函数产生。至少各一项明确成立与明确不成立的样本，含临界情形。通过仅说明这些样本相符。',
    '严格阈值必须保留原始浮点值到独立 JSON，另记 relation、errorBound、threshold、margin、前后时间步；Excel 使用显示格式保留小数，不要先 round 后保存。误差区间跨越阈值时为 REVIEW_REQUIRED。',
    '领域专门约束只在 ProblemSpec.modelingCore.domainPack 显式声明时启用。核心不得根据题号、文件名或历史关键词猜测领域，也不得把某个历史题目的求解器复用于未知模型。',
    '模型需要未声明的专业判断、关键假设无法由题目/数据/公认方法支持时返回 REVIEW_REQUIRED；证据缺失或模型族未知时返回 UNKNOWN。',
    '科学状态与论文措辞分层：求解记录可保留 UNKNOWN、REVIEW_REQUIRED、FAIL 等真实机器状态；论文正文不写这些标签，也不写“证据不足”“未验证”这类笼统提示。应在模型假设、结果分析或模型缺点的合适位置，用自然语言写清具体数据范围、参数来源、尚未覆盖的情形、对结论的影响和适用条件。不得编造数据或把待复核结果写成已证实结论。',
    '问题之间复用 NPZ/CSV/JSON 时必须在结果或产物清单中记录 sourceQuestion、sourcePath、sourceSha256，并把它标为 linked_source；复用结果不等于独立交叉验证。',
    '论文一致性输入支持 values:[{key,value,source,pointer或sheet/cell,absoluteTolerance,anchors}]、paper:论文相对PDF路径、figures:[{path,captionToken,labelToken,sources:[{source,sha256}]}]、excelShapes:[{source,sheet,expected:[数据行数,总列数]}]、requiredSections:[章节词]；参数可用 codeParameters。每次重算后以最终数据统一更新摘要、正文、检验表和结论，重新运行绘图脚本并保存绘图时真实输入的哈希，重编译 PDF。绑定关键结论和试验次数，anchors 数组列出每处数值紧邻的前缀原文，逐处核对。value 使用原始量，百分比绑定小数，数组按连续出现顺序。后置检查仅验证确定性一致性，不能声称科学论证自动通过。',
    '优先在每问结果/保存 computation-evidence.json（真实计算原值，不是自报PASS）。kind=optimization: x,c,A,b,objective,lower,upper（线性A*x<=b）；prediction: actual,predicted,metrics:{rmse,mae},trainIds,testIds（时序附trainTimes/testTimes,timeSeries）；evaluation: normalizedMatrix,weights,scores,ranking（降序0起索引）；statistics: sample,nullMean,reported:{mean,variance,statistic,pValue}；simulation: state,lower,upper,initial。同时写 dimensions:{variables,constraints,stateVariables,allocatedVariables,basis}，数值必须直接取自求解器返回的规模或实际约束矩阵形状，不得按论文需要手写；model-plan.json 的 structure.quantities 必须复制该 dimensions，论文中的规模只能引用它。收尾自动读取生成cases与validation-generated-input.json；记录absoluteTolerance，不支持的模型保持UNKNOWN。',
    '每个需要运行代码或求解器的问题都必须写 求解/问题X/结果/run-manifest.json：{schemaVersion:"modeling-v3.run-manifest.1",taskId,question,solver:{id,kind,version,command,exitCode},parametersSha256,inputs:[{path,sha256}],outputs:[{path,sha256}],startedAt,finishedAt,dimensions}。parametersSha256 和每个输入/输出 sha256 都必须是真实文件内容的 64 位 SHA-256；inputs/outputs 必须覆盖真实计算输入和最终数值结果，禁止伪造回执、命令、退出码或哈希。实际运行前后分别计时，startedAt 和 finishedAt 用含时区和毫秒的真实时间，严禁在事后用同一时间填充。若该问可直接解析推导且不需要运行代码，不得为满足回执而强造脚本；在 question-first-pass.json 记录 FIRST_PASS_ANALYTIC、method 和 question-local analytic.artifactPath，并在该产物中写清推导、依据、假设与适用条件。解析型首轮记录只证明有可复核产物，不代表科学验证通过。',
    '如果某个运行输出在 求解/问题X/ 目录之外的共享路径，outputs 中该条必须额外标明 question 或 questionId，值须与当前问题 ID 或问题目录名一致；不能用同一个未关联的旧文件关闭多问首轮。',
    '若 数据/ 中存在题目提供的 result1.xlsx、result2.xlsx 等工作簿，最终交付仍按软件既有约定写回 数据/resultN.xlsx（也可在 求解/问题X/结果/ 保留同名副本）；软件在任务开始前会自动把原始工作簿快照到 .parse-inputs/workbook-templates/，收尾用快照比较，不能把已被覆盖的数据文件再当成模板。模板的工作表名、表头顺序和固定列是权威契约；不得因为数值更全就扩成内部网格列，也不得省略模板要求的固定列。缺失交付文件、没有模板快照、未执行模板比较或模板比较失败分别记 FAIL/REVIEW_REQUIRED/UNKNOWN/FAIL，不能只看工作簿存在。',
    'model family 只描述数学结构，不等于专业引擎已被选择；若声明专业引擎参与，必须在 求解/引擎输入.json 写出可执行 spec，或在该模型上显式声明 engine/engines，否则按自定义 Python 求解器记录 run-manifest，不能用 model family 冒充引擎调用。',
    '语义声明是可选插件，默认关闭：只有 task.json.semanticsContractEnabled = true 时才写 求解/评价域.json、求解/目标语义.json 和 求解/benchmark-comparison.json；未启用时不要创建这些文件，相关审计保持 NOT_APPLICABLE。启用后，题面出现区域/表面/所有点/各处/集合等评价对象时写评价域；出现 ALL/ANY/SUM/COUNT/MEAN、分别累计或同时满足等目标语义时写目标语义；使用外部基准时写基准比较，没有适用基准也要写 NOT_APPLICABLE 及理由。文件存在不等于语义正确，求解器必须实际使用同一口径。',
    '通用能力门会检查九类证据：题面与附件契约、模型/假设/参数契约、交付工作簿契约、语义与评价域、求解回执、专业引擎实际参与、独立验证、论文数值绑定、AI使用与费用披露。AI 使用与费用披露以附录或任务元数据中的真实记录为准，不要求新增固定一级章节；任何一项缺少证据只能记 UNKNOWN/REVIEW_REQUIRED，不得用“已实现”“已通过”“全部独立验证”等文字替代证据；论文中每条数值结论必须能回链到 results/run-manifest/validation 的字段或文件。',
    '同一问题存在多个候选方案（不同目标、约束、参数、情景或假设下的方案）时，必须写 求解/结果一致性.json：{schemaVersion:"modeling-v3.result-consistency.1",questions:[{question,delivered:{id,label,source,pointer,declaredValue},variants:[{id,role,label,source,pointer,objective,constraints,parameters,evidence,differenceExplanation}],recommended:{id,label,source,pointer},absoluteTolerance,differenceExplanation,paperValue:{source,pointer}}]}。每个方案必须有独立非空 id；缺失或重复 id 判 FAIL。交付值必须能从 source/pointer 复算；任一候选值与交付值不同时必须写明差异原因；摘要/正文主结果必须等于交付值。未解释的差异判 FAIL，不得用替换数字掩盖。',
    '题目存在多种合理解释（文字口径、指标定义、边界条件、结算基准等）时，必须写 求解/题意歧义.json：{schemaVersion:"modeling-v3.interpretation-audit.1",questions:[{question,ambiguities:[{id,description,interpretations:[{id,label,assumption,modelRef,resultRef,evidence}],selected,resolution,resolutionEvidence,difference,absoluteTolerance}]}]}。每个解释必须有独立 id；selected 必须引用已列出的解释；resolution=problem-text/external/literature 时必须有 resolutionEvidence；resolution=comparison 时必须记录可复算差异；无法确定时 selected 置空或 resolution=review，保持 REVIEW_REQUIRED，不得选择最有利于结果的解释。',
    '论文使用可追溯引用：values可指定row:last,column（Excel最后逻辑数据行）、headerRows；bindings使用source/pointer或sheet/row/column加macro，对比实际LaTeX数值宏；parameterBindings用code/name/paperPattern（捕获数值）核对代码字面参数。不要手写Excel末行坐标；表头行与数据行区分。图片实际输入链和参考文献身份会被单独核查。',
    '可用播种的公共函数 emit_bindings(workspaceRoot, bindings, 新tex相对路径) 从真实JSON/Excel生成数值宏（bindings含macro及来源locator）；先生成新fragment再由论文主tex显式input，正文用宏引用。函数拒绝覆盖已有文件。未采用图片列为REVIEW_REQUIRED，不自动塞入论文。AI人工审核只能记录明确提供的human-review-record.json，不得猜测人已审核。',
    '4. 论文关键数值必须可追溯到实际结果文件，核对数值、单位与适用范围，保留尚待复核的结论边界。论文/下应生成 paper-consistency-input.json，paper 字段写实际编译的 论文/论文.pdf，任务收尾会自动生成 paper-consistency-report.json。',
    '5. 完成前写出 建模产物清单.json，关联每个问题的代码、数据、结果、图表、验证、论文和依赖版本；失败时保留失败状态。',
  ].join('\n') : '';
  let domainBlock = '';
  if (problemSpec?.modelingCore?.domainPack?.id) {
    try {
      const { resolveDomainPack, loadDomainPackRules } = require('../modeling-v3/domain-packs');
      const pack = resolveDomainPack(problemSpec.modelingCore.domainPack.id);
      const rules = loadDomainPackRules(pack);
      domainBlock = rules
        ? ['', '## 显式领域包（不是核心默认规则）', '领域包：' + pack.id + '；仅因 ProblemSpec 显式声明而启用。', rules].join('\n')
        : ['', '## 领域包未加载', '声明了领域包 ' + problemSpec.modelingCore.domainPack.id + '，但规则文件不可用；相关未验证结论保持 UNKNOWN/REVIEW_REQUIRED。'].join('\n');
    } catch {
      domainBlock = ['', '## 领域包错误', '领域包解析失败；不得猜测或套用历史领域逻辑。'].join('\n');
    }
  }
  const publicDataPolicy = isModify ? '' : networkEnabled
    ? [
      '## 联网检索与数据来源',
      '联网检索已开启。题目未提供但解决问题确实需要的公开数据、材料参数或方法依据，应先使用当前 Agent 可用的网络检索工具查找官方、原始或可追溯来源。竞赛中需要自行收集的公开资料由 Agent 主动获取。',
      '记录来源链接、访问日期、字段/单位、取值方法和适用范围；区分题面给定值、公开来源值、由数据推导值和模型估计值。公开来源可作模型输入依据，不可冒充本题真值或官方答案。对估计量说明理由并做合理的范围或敏感性分析。',
      '先做针对性检索并判断来源是否适用。WebSearch/WebFetch 是否可调用以本次会话实际工具和返回结果为准。专用检索工具缺失或调用失败时，若当前 Bash/命令执行工具可用，可使用 Python 标准库或现有 HTTP 工具访问已知官方/原始公开站点、数据接口和公开检索页面，遵守联网开关及站点访问要求。记录真实请求和取得的内容，只有实际取得并核对的来源才可写成已检索依据。',
      '可选渠道仍无法取得适用数据时，评估可复算推导、参数估计/标定、合理假设或情景分析，并说明适用条件与敏感性；仅对确实依赖不可替代的私有材料或用户决定的部分请求补充。检索工具故障单独记录，继续其他可独立部分。',
    ].join('\n')
    : [
      '## 联网检索与数据来源',
      '联网检索已关闭。不要尝试外网请求。竞赛附件不完整不代表没有其他可解部分，继续使用题面、现有附件、可复算推导和明确标注的模型估计完成可独立部分，并记录尚无法获得的公开数据。不得将公开数据缺失默认写成需要用户补材料。',
    ].join('\n');
  return [
    '【求解模式】工作目录：' + workDir,
    '', '## 铁律',
    '1. 工作区边界：工作目录是 ' + workDir + '，所有读写/命令限定在此目录内，禁止cd ..或访问工作目录外',
    '2. 数据处理：数据/ 目录为空时，先检查题面内含数据、可推导量和所需公开资料。可按建模目标采用有依据的参数估计/标定、合理假设和情景或敏感性试验；逐项说明依据、范围及结论的适用条件。生成的合成样本或情景数据在 ProblemSpec、结果和论文中标注 synthetic=true，并与真实观测分别记录。',
    '3. 与用户交流使用中文',
    '4. 规则分阶段使用：① 读数据并解题——用下方「求解规则」区（已预注入，直接使用，不要另寻）；② 写论文——进入阶段② 再 Read 论文/写作规范.md 与各章 .tex 顶部 % 注释（每章写法=注释自述）。只按当前阶段的规则干活；未到阶段② 不要提前管论文排版，勿去翻找不存在的规则.md文件',
    '5. 本地文件与公开资料分开处理：工作区内找不到附件时，不得声称附件存在；需要公开数据时按联网检索策略处理，有限检索无可靠来源后记录限制并继续可独立部分，不得无限搜索或把估计值伪装成原始数据',
    '6. 先读后写：已存在的文件必须先 Read 才能 Write/Edit（工具强制）。新建文件可直接 Write。判断方法：求解/问题X/问题X.py 如果已存在就先 Read 再覆写；如果不存在直接 Write 创建。不要对新文件多此一举先 Read',
    '7. Bash路径：路径含中文/空格时用单引号包裹（如 ls \'求解/\'），优先cd到工作目录后用相对路径',
    '8. 先规划再动手：开工先在 求解/ 下创建求解计划.md（参考预注入的求解计划模板），写详细再逐题求解',
    '9. LaTeX特殊字符转义（写.tex和bibitem时必须执行）：&必须写成\\&，%必须写成\\%，#必须写成\\#，_必须写成\\_，^必须写成\\textasciicircum，~必须写成\\textasciitilde，$必须写成\\$，{必须写成\\{，}必须写成\\}。每条bibitem写完逐字检查，未转义直接编译报错',
    '10. 所有问题都完成首轮尝试后，按失败清单修复可处理问题，并复核受影响结果。科学验证经过合理修复尝试仍无法闭合时，保留真实状态与具体原因，继续交付文字充分、逻辑连贯、结构完整、篇幅符合赛制、图表清晰的论文和 PDF。逐问写明建模依据、关键推导、求解过程、定量结果与解释；不得因科学验证结果不可获得而省略论文，也不得把待复核结果伪装成通过。',
    '11. 保存图片：fig.savefig必须带.png后缀（如 fig.savefig(FIG_DIR + "/图01_xxx.png")），否则matplotlib会把中文当格式名报错。可复用求解/_common.py 里的 save_fig，也可自己实现同一效果',
    '12. 真假问题区分：题目有几个小问就建几个"问题X"目录。读题分析/制定求解计划/撰写论文/编译排版是流程步骤不是数学问题，严禁为其建"问题X"目录。每个"问题X"目录必须对应真实小问。需要数值计算时，保留所用语言的可执行求解文件与回执；纯解析推导不强制生成 .py，须保留题目目录内的推导产物和首轮状态。',
    '13. 论文与面向用户的交付说明分开：论文与 PDF 完整生成后，最终回复用自然中文逐问概括实际结果，说明论文已覆盖的内容、结论适用条件和仍可改进的部分。结果与状态必须对应真实产物；解释待复核项时写明具体缺少的对照、数据范围或推导环节，避免向用户直接抛出 UNKNOWN/REVIEW_REQUIRED 等内部标签。',
    publicDataPolicy,
    existingFilesBlock,
    '', isResume ? '## 继续模式\n从上次中断位置继续，不要重新读题。' : '',
    memoryBlock,
    '', preloadedRules ? '## 预注入规则（直接使用，不要用 Read 工具读取）\n' + preloadedRules : '',
    '', preBlocks ? preBlocks : '',
    domainBlock,
    formatNote,
    evidenceBlock,
    '全题首轮后先处理会改变结论的问题，再修记录。逐项检查定义、单位、边界、约束与目标，按每种对象组合分别推导判据。空间索引和包围体只做候选筛选，命中后按真实形状复判。用可手算正反例和临界反例测试，关键量另从原始输入复算，避免仅对导出结果做算术复核。',
    '概率各档全为0或1时先查判据和输入范围。阈值优化先找可行与不可行两侧或达到题设边界，再细化搜索、估计区间，验证解的每个约束。混合方案逐项检查零用量是否允许。将试验概率及对应自变量写入每问结果 summary.json 的 curve 数组，阈值写入 inputs.probabilityThreshold，近似方法写入 inputs.proxy。',
    '论文每问至少6张有实际信息的不同数据、结果或对照图，流程图另计。图放在求解/问题X/图片并在有效章节中引用解释，可用分面组合排版。逐页核实编译稿，遵循赛事规定，当前篇幅要求为' + lengthNote + '。正文页数只由摘要之后、参考文献和附录之前的主体章节计入，参考文献、附录以及其后的页数补充文件不能替代正文。每问正文必须有实质段落，依次覆盖输入与数据口径、关键推导、算法步骤、定量结果、结果解释和敏感性或边界讨论。图表数量达标仍不能代替文字论证，不得用重复句子、扩大图片、重复图注、空白页或把主体内容放到附录之后凑页数。编译后确认 PDF 晚于所有活跃 TeX 与图表源文件，再重新检查一致性。核对引用文献，禁止凑图、伪造出处或删掉引用规避核验。',
    '', isModify ? '' : '## 多问题首轮与修复顺序（硬约束）\n'
      + '首轮求解队列按题目题号顺序覆盖所有问题，并把每问状态写入 求解/求解计划.md，状态使用 PENDING、FIRST_PASS_PASS、FIRST_PASS_FAIL、FIRST_PASS_ANALYTIC 或 FIRST_PASS_UNKNOWN。\n'
      + '另维护机器可读文件 求解/question-first-pass.json，格式为 {schemaVersion:"modeling-v3.question-first-pass.1",questions:[{question,firstPassStatus,reason,missingInputs:[],analytic:{method,artifactPath}}]}。只有求解运行回执证明退出码为0且输出文件存在时才能记 FIRST_PASS_PASS；FIRST_PASS_FAIL 必须有真实非零退出码回执，不得仅写一句失败原因。纯解析推导可以记 FIRST_PASS_ANALYTIC，但必须有方法说明和题目目录内非空推导产物；它只证明做过首轮推导，不代表科学验证通过。没有关键输入、无法做出有依据的数值解时可记 FIRST_PASS_UNKNOWN，并在 missingInputs 每项写明 description、source、sourceType、acquisitionStatus 和 impact。公开数据应按联网检索策略先行研究，未尝试公开检索不能标成等待用户材料。首轮覆盖状态只表示该问题已尝试或明确记录了材料缺口，不代表科学验证通过。\n'
      + '第一轮按题号遍历所有问题。脚本报错、输出缺失、验证未通过或资料不足时，记录错误、已保留产物和 FAIL/UNKNOWN 后继续下一题；不要在全部问题首轮尝试前重复修当前题，也不要让单题科学验证失败阻断其余问题。\n'
      + '全部问题的首轮都已尝试后，先按失败清单进行有限、针对性的修复并复核受影响结果。若完成合理修复尝试后仍只有科学验证缺口无法闭合，保留真实结果、状态和具体原因，然后写完完整论文并编译 PDF；不要因无法得到科学验证结论而省略论文，也不得伪造 PASS。',
    '## 用户指令', prompt,
  ].filter(Boolean).join('\n');
}

function buildResumeContext(wsState, workDir) {
  if (!wsState) return '';
  const lines = [];
  const progress = Number(wsState.progress || 0);
  const currentStage = wsState.currentStage || '';
  const taskSteps = Array.isArray(wsState.taskSteps) ? wsState.taskSteps : (Array.isArray(wsState.steps) ? wsState.steps : []);
  const fileOps = Array.isArray(wsState.fileOps) ? wsState.fileOps : [];
  const chatHistory = Array.isArray(wsState.chatHistory) ? wsState.chatHistory : [];

  // 任务滚动记忆：若存在「任务记忆.solve.md」（agent 维护的滚动笔记），其内容比
  //   "最近N条"启发式更完整、更能代表任务的真实进度与决策 → 优先整体注入。
  //   buildResumeContext 仅在求解模式调用 → 读 solve 版记忆文件
  let memoryContent = '';
  if (workDir) {
    try {
      const memPath = path.join(workDir, CONFIG.getTaskMemoryFile('solve'));
      if (fs.existsSync(memPath)) memoryContent = fs.readFileSync(memPath, 'utf-8').slice(0, 4000).trim();
    } catch {}
  }
  if (memoryContent) {
    lines.push('--- 任务记忆（agent 维护的滚动笔记，优先参考）---');
    lines.push(memoryContent);
  }

  if (progress > 0) lines.push('上次中断前的进度约为 ' + progress + '%。');
  if (currentStage) lines.push('当前记录的阶段：' + currentStage + '。');

  const recentSteps = taskSteps
    .filter(step => step && (step.name || step.label))
    .slice(-5).map(step => '- ' + (step.name || step.label || '未知步骤') + '（' + (step.status || 'unknown') + '）');
  if (recentSteps.length) { lines.push('最近操作步骤：'); lines.push(...recentSteps); }

  const recentFileOps = fileOps
    .filter(op => op && (op.filePath || op.file_path || op.label))
    .slice(-5).map(op => '- ' + (op.operation || op.op || '操作') + ' ' + String(op.filePath || op.file_path || op.label || '').slice(0, 160));
  if (recentFileOps.length) { lines.push('最近涉及文件：'); lines.push(...recentFileOps); }

  const recentUserRequests = chatHistory
    .filter(msg => msg && msg.role === 'user' && msg.text)
    .slice(-5).map(msg => '- ' + String(msg.text).replace(/\s+/g, ' ').slice(0, 220));
  if (recentUserRequests.length) { lines.push('最近用户要求：'); lines.push(...recentUserRequests); }

  if (!lines.length) return '';
  return [
    '--- 恢复执行上下文（精简版）---',
    '你现在是在继续一个中断的求解任务。请优先基于当前工作区里已经存在的文件、结果、操作进度继续执行，不要从零重新求解。',
    ...lines,
    '如果最新用户要求和历史记录冲突，以最新用户要求为准。',
  ].join('\n');
}

const ERROR_PATTERNS = [
  // ═══ 先放「高优先级 / 具体」的引擎级原因（它们最容易散落在底层，先命中才不会被下面的通用状态码盖掉）═══
  // 求解引擎（claude.exe）缺失/被安全软件拦截：单独、明确提示——「点了没反应→弹无响应/卡住」最常见的根因之一
  { match: /未找到 Claude|求解引擎启动失败|claude\.exe|Claude 可执行文件|executable not found/i, msg: '❌ **求解引擎（claude.exe）未就绪**\n\n通常是被安全软件/杀毒软件拦截或隔离，任务因此无法启动。\n\n💡 **解决方法：**\n1. 打开安全软件（Windows 安全中心 / 360 / 火绒 / 腾讯管家）→ 隔离区 → 恢复 claude.exe\n2. 把 parse 所在文件夹加入「信任 / 排除项 / 白名单」\n3. 重新解压安装（先加白名单再解压）\n4. 仍不行，到「设置 → 系统信息」看求解引擎诊断原文并反馈' },
  // 缺少 shell 依赖（bash / PowerShell 7）：claude.exe 需要「bash（Git for Windows）或 pwsh（PowerShell 7）」其一执行命令，
  //   两个都没有时会启动即报错退出，但被显示成「模型无响应/卡住」
  { match: /bash:.*(not found|No such file)|bash not found|sh: .*(not found|No such file)|git: not found|Please install Git|Git for Windows|Git Bash|bash\.exe|pwsh.*(not found|No such file|不存在)|powershell (7\+)?[^.]*required|no shell|shell.*not found/i, msg: '❌ **缺少 shell 依赖（bash 或 PowerShell 7）**\n\nclaude.exe 需要 bash（Git for Windows）或 PowerShell 7（pwsh）**之一**来执行命令，两个都没有时会在启动时直接退出，但被显示成「模型无响应/卡住」。\n\n💡 **解决方法：**\n1. 装 Git for Windows：https://git-scm.com/download/win（提供 bash）\n或 2. 装 PowerShell 7：https://aka.ms/powershell（提供 pwsh）\n装完重启软件，再点「运行」' },
  // 模型静默/进程退出（无 HTTP 状态码的卡死）→ 给出具体排查方向，别一刀切「切换模型」
  { match: /exited with code|process exited|unexpected end of stream|no response|无响应|卡住|stopped responding|进程.*退出/i, msg: '❌ **Claude 进程退出 / 模型无响应**\n\n💡 **解决方法：**\n- 重点排查：① 安全软件是否拦截了 claude.exe 求解进程；② 网络 / 代理是否中断；③ 模型服务是否超时、限流或余额不足\n- 点击「运行」重试；若反复出现，把本弹窗原样反馈给技术排查' },
  // ═══ 按 HTTP 状态码逐一分类（覆盖常见 4xx / 5xx）═══
  { match: /400|bad request|invalid_request/i, msg: '⚠️ **请求格式错误**\n\n💡 **解决方法：** 缩短或改写问题描述后重试，避免传入非法参数' },
  { match: /401|unauthorized|invalid.*key|api.*key|认证/i, msg: '❌ **API Key 无效或已过期**\n\n💡 **解决方法：** 进入「设置」检查并更新 API Key' },
  { match: /402|insufficient.*(balance|credit)|balance.*insufficient|余额/i, msg: '❌ **API 账户余额不足（402）**\n\n💡 **解决方法：**\n- 到模型服务商后台充值，确认账户有余额\n- 若已充值仍报 402，请到「设置 → API」核对当前使用的 Key / 账户是否就是有余额的那一个' },
  { match: /403|forbidden|permission/i, msg: '🔒 **API 访问被拒绝**\n\n💡 **解决方法：** 检查 API Key 是否有访问该模型的权限' },
  { match: /404|not.*found|model.*(not|invalid)|不存在/i, msg: '❌ **模型 / 端点不存在**\n\n💡 **解决方法：** 进入「设置」检查模型名称与 API 端点地址是否正确' },
  { match: /407|proxy.*auth/i, msg: '🔑 **代理服务器需要认证**\n\n💡 **解决方法：** 检查代理的用户名/密码配置是否正确' },
  { match: /413|too large|payload|显存|过大/i, msg: '🧳 **请求内容过大**\n\n💡 **解决方法：** 精简问题描述或拆分任务后重试' },
  { match: /422|invalid.*param|参数/i, msg: '⚠️ **参数校验失败**\n\n💡 **解决方法：** 检查求解设置里的模型参数/格式配置' },
  { match: /429|rate.*limit|too many|频繁/i, msg: '⚠️ **API 请求过于频繁（触发限流）**\n\n💡 **解决方法：** 等待 1-2 分钟后点击「运行」按钮继续重试' },
  { match: /500|internal.*error/i, msg: '🔧 **API 服务器内部错误**\n\n💡 **解决方法：** 等待几分钟后点击「运行」按钮继续重试' },
  { match: /502|bad.*gateway/i, msg: '🌉 **API 网关错误**\n\n💡 **解决方法：** 等待几分钟后点击「运行」按钮继续重试' },
  { match: /503|service.*unavailable/i, msg: '🔧 **API 服务暂时不可用**\n\n💡 **解决方法：** 等待几分钟后点击「运行」按钮继续重试' },
  { match: /504|gateway.*timeout/i, msg: '🌉 **API 网关超时**\n\n💡 **解决方法：** 检查网络后稍后重试，或拆分任务' },
  { match: /529|overloaded|过载/i, msg: '🔧 **API 服务器过载（繁忙）**\n\n💡 **解决方法：** 等待几分钟后点击「运行」按钮继续重试' },
  { match: /408|request.*timeout|超时/i, msg: '⏱️ **请求超时**\n\n💡 **解决方法：** 检查网络连接，稍后点击「运行」按钮继续重试' },
  { match: /model.*not.*available|deprecated|game over|use_up/i, msg: '❌ **模型不可用或已下线**\n\n💡 **解决方法：** 进入「设置」切换其他模型' },
  { match: /quota|exceeded|配额|用完/i, msg: '📊 **API 配额已用完**\n\n💡 **解决方法：** 登录 API 服务商后台升级套餐或充值' },
  { match: /ECONNREFUSED|ENOTFOUND|fetch.failed|network|连接失败/i, msg: '🌐 **网络连接失败**\n\n💡 **解决方法：**\n- 检查网络是否正常\n- 确认 API 端点地址是否正确' },
];

function normalizeError(err) {
  const raw = err?.message || String(err || '未知错误');
  if (err?.code === 'ENOTDIR' || raw.includes('ENOTDIR')) {
    return '⚙️ **求解引擎启动失败**\n\n原因：打包资源路径异常\n\n💡 **解决方法：** 重新安装软件';
  }
  for (const p of ERROR_PATTERNS) {
    if (p.match.test(raw)) return p.msg;
  }
  // 未匹配到已知错误 → 包装成中文提示，并引导点「运行」按钮继续
  return '❌ **任务出错**\n\n原因：' + (raw.split('\n')[0].slice(0, 200)) + '\n\n💡 **解决方法：** 点击「运行」按钮继续重试';
}

function getResultErrorMessage(msg, modelName) {
  const rawStr = String(msg?.error || msg?.message || '');
  // SDK 的 result 消息常在 error/message 里没有文本，先看 result 字段（Agent 最终输出）
  const resultText = msg?.result && typeof msg.result === 'string' ? msg.result.trim() : '';
  const reasonLine = rawStr.split('\n')[0] || resultText.split('\n')[0] || '';
  const genExecErr = (extra) => '❌ **任务执行出错**' + (extra ? '\n\n原因：' + extra : '') + '\n\n💡 **解决方法：** 点击「运行」按钮继续重试';

  // 求解引擎（claude.exe）缺失/被安全软件拦截：单独、明确地提示，别被「模型无响应/卡住」盖住
  const errSource = rawStr + ' ' + (typeof msg.result === 'string' ? msg.result : '') + ' ' + (Array.isArray(msg.errors) ? msg.errors.join(' ') : '');
  if (/未找到 Claude|求解引擎启动失败|claude\.exe|Claude 可执行文件|executable not found/i.test(errSource)) {
    return '❌ **求解引擎（claude.exe）未就绪**\n\n通常是被安全软件/杀毒软件拦截或隔离，任务因此无法启动。\n\n💡 **解决方法：**\n1. 打开安全软件（Windows 安全中心 / 360 / 火绒 / 腾讯管家）→ 隔离区 → 恢复 claude.exe\n2. 把 parse 所在文件夹加入「信任 / 排除项 / 白名单」\n3. 重新解压安装（先加白名单再解压）\n4. 仍不行，到「设置 → 系统信息」看求解引擎诊断原文并反馈';
  }
  // 缺少 Git Bash：新版 claude.exe 依赖 bash，找不到会启动即报错，但被显示成「模型无响应/卡住」
  if (/bash:.*(not found|No such file)|bash not found|sh: .*(not found|No such file)|git: not found|Please install Git|Git for Windows|Git Bash|bash\.exe|pwsh.*(not found|No such file|不存在)|powershell (7\+)?[^.]*required|no shell|shell.*not found/i.test(errSource)) {
    return '❌ **缺少 shell 依赖（bash 或 PowerShell 7）**\n\nclaude.exe 需要 bash（Git for Windows）或 PowerShell 7（pwsh）**之一**来执行命令，两个都没有时会在启动时直接退出，但被显示成「模型无响应/卡住」。\n\n💡 **解决方法：**\n1. 装 Git for Windows：https://git-scm.com/download/win（提供 bash）\n或 2. 装 PowerShell 7：https://aka.ms/powershell（提供 pwsh）\n装完重启软件，再点「运行」';
  }

  // 模型进程退出/无响应（常见于安全软件杀掉 claude.exe、或网络/服务中断）：给出具体排查方向，别笼统「切换模型」。
  //   放在 subtype 归类之前，让它对 subtype='error' 等也能生效；仅当结果确为错误（is_error / error subtype）才纳入 result。
  const isErrish = msg?.is_error === true || /error|abort|fail|cancel/i.test(String(msg?.subtype || ''));
  const hangText = rawStr + ' ' + resultText + ' ' + (Array.isArray(msg.errors) ? msg.errors.join(' ') : '');
  if (isErrish && /exited with code|process exited|unexpected end|no response|无响应|卡住|stopped responding|进程.*退出/i.test(hangText)) {
    const rawCause = (reasonLine && reasonLine !== rawStr && reasonLine.length <= 200) ? String(reasonLine).trim() : String(hangText).split('\n')[0].slice(0, 200).trim();
    const modelRef = modelName ? ('模型 `' + modelName + '` ') : '当前选中模型 ';
    return '❌ **' + modelRef + '响应异常（进程退出 / 无响应）**\n\n'
      + (rawCause ? '服务端返回：' + rawCause + '\n\n' : '')
      + '💡 **解决方法：**\n- 重点排查：① 安全软件是否拦截了 claude.exe 求解进程；② 网络 / 代理是否中断；③ 模型服务是否超时、限流或余额不足\n- 点击「运行」重试；若反复出现，请把本弹窗（含「服务端返回」原文）反馈给技术排查';
  }

  // 先按明确的 subtype 归类（is_error 时 error 字段常为空，别让"未知原因"吞掉真实原因）
  const subtype = msg?.subtype;
  if (subtype && subtype !== 'success') {
    if (subtype === 'error_max_turns') return '🔄 **任务达到最大轮数限制**' + (reasonLine && reasonLine !== rawStr ? '\n\n原因：' + reasonLine : '') + '\n\n💡 **解决方法：** 简化问题描述后重试，或分步求解';
    if (subtype === 'cancelled') return '任务已取消';
    if (subtype === 'aborted') return '任务已终止';
    if (subtype === 'error_during_execution' || subtype === 'error') {
      // 不立即返回：继续走下面的状态码/关键词匹配，命中更具体的提示（ENOTFOUND/404/ECONNREFUSED/429 等真原因
      //   别再被「任务执行出错」盖住）；未命中再由结尾的兜底 genExecErr 处理。
    }
  }

  // 状态码只信结构里的真实 status，或仅扫【错误】字段 —— 绝不扫描模型完成输出 result。
  //   曾因 result 里 "h/w≈0.409" 的 "409" 被 \b409\b 误配成「请求冲突」、把已完成汇报框成失败。
  const STATUS_RE = /^(400|401|402|403|404|407|408|409|413|422|429|500|502|503|504|529)$/;
  const statusOf = (v) => {
    if (!v) return '';
    if (typeof v === 'number') return String(v);
    if (typeof v === 'string' && /^\d{3}$/.test(v)) return v;
    if (typeof v === 'object' && v.status !== null && v.status !== undefined) return String(v.status);
    return '';
  };
  const realStatus = statusOf(msg?.error) || statusOf(msg?.status) || statusOf(msg?.api_error_status) ||
    (Array.isArray(msg?.errors) ? (msg.errors.map(statusOf).find(Boolean) || '') : '');
  // 兜底：仅从错误文本（error/errors，不含 result）里找裸 3 位状态码
  const errStr = [rawStr].concat(Array.isArray(msg?.errors) ? msg.errors : []).filter(Boolean).join('\n');
  const errCode = errStr.match(/\b(400|401|402|403|404|407|408|409|413|422|429|500|502|503|504|529)\b/);
  const codeHit = (realStatus && STATUS_RE.test(realStatus)) ? realStatus : (errCode ? errCode[1] : '');
  // 关键词兜底用的文本（不含 result，避免模型输出触发误判）
  const allStr = errStr;
  const STATUS_MSG = {
    '400': '⚠️ **请求格式错误**\n\n💡 **解决方法：** 缩短或改写问题描述后重试，避免传入非法参数',
    '401': '❌ **API Key 无效或已过期**\n\n💡 **解决方法：** 进入「设置」检查并更新 API Key',
    '402': '❌ **API 账户余额不足（402）**\n\n💡 **解决方法：**\n- 到模型服务商后台充值，确认账户有余额\n- 若已充值仍报 402，请到「设置 → API」核对当前使用的 Key / 账户是否就是有余额的那一个',
    '403': '🔒 **API 访问被拒绝**\n\n💡 **解决方法：** 检查 API Key 是否有访问该模型的权限',
    '404': '❌ **模型 / 端点不存在**\n\n💡 **解决方法：** 进入「设置」检查模型名称与 API 端点地址',
    '407': '🔑 **代理服务器需要认证**\n\n💡 **解决方法：** 检查代理的用户名/密码配置',
    '408': '⏱️ **请求超时**\n\n💡 **解决方法：** 检查网络连接，稍后点击「运行」按钮继续重试',
    '409': '⚠️ **请求冲突**\n\n💡 **解决方法：** 稍后点击「运行」按钮继续重试',
    '413': '🧳 **请求内容过大**\n\n💡 **解决方法：** 精简问题描述或拆分任务后重试',
    '422': '⚠️ **参数校验失败**\n\n💡 **解决方法：** 检查求解设置里的模型参数/格式配置',
    '429': '⚠️ **API 请求过于频繁（触发限流）**\n\n💡 **解决方法：** 等待 1-2 分钟后点击「运行」按钮继续重试',
    '500': '🔧 **API 服务器内部错误**\n\n💡 **解决方法：** 等待几分钟后点击「运行」按钮继续重试',
    '502': '🌉 **API 网关错误**\n\n💡 **解决方法：** 等待几分钟后点击「运行」按钮继续重试',
    '503': '🔧 **API 服务暂时不可用**\n\n💡 **解决方法：** 等待几分钟后点击「运行」按钮继续重试',
    '504': '🌉 **API 网关超时**\n\n💡 **解决方法：** 检查网络后稍后重试，或拆分任务',
    '529': '🔧 **API 服务器过载（繁忙）**\n\n💡 **解决方法：** 等待几分钟后点击「运行」按钮继续重试',
  };
  if (codeHit && STATUS_MSG[codeHit]) {
    const msgBody = STATUS_MSG[codeHit];
    // 仅当"原因"是短小的真实错误行时才附加；绝不把模型完成输出（result）当"原因"
    const shortReason = reasonLine && !resultText && reasonLine.length <= 60 && !/^\s*\d{3}\b/.test(reasonLine);
    if (shortReason) return msgBody.split('\n\n')[0] + '\n\n原因：' + reasonLine + '\n\n' + msgBody.split('💡')[1].trim();
    return msgBody;
  }

  // 无明确状态码 → 仍按关键词兜底
  if (/insufficient.*(balance|credit)|余额/i.test(allStr)) return STATUS_MSG['402'];
  if (/rate.*limit|too many/i.test(allStr)) return STATUS_MSG['429'];
  if (/unauthorized|invalid.*key/i.test(allStr)) return STATUS_MSG['401'];
  if (/forbidden/i.test(allStr)) return STATUS_MSG['403'];
  if (/model.*(not found|invalid|不存在)/i.test(allStr)) return STATUS_MSG['404'];
  if (/overloaded|过载/i.test(allStr)) return STATUS_MSG['529'];
  if (/timeout|超时|timed.out/i.test(allStr)) return STATUS_MSG['408'];
  if (/ECONNREFUSED|ENOTFOUND|fetch.failed|连接失败/i.test(allStr)) return '🌐 **网络连接失败**\n\n💡 **解决方法：**\n- 检查网络是否正常\n- 确认 API 端点地址是否正确';

  // 模型静默/进程退出（无 HTTP 状态码）已在函数开头统一处理（见「求解引擎缺失」与「进程退出/无响应」两段），此处不再重复。
  //   allStr 同上（错误字段，不含 result 完成输出，避免模型输出里的 3 位数字误配状态码）。

  if (msg?.is_error) return genExecErr(reasonLine);
  if (msg?.error) return genExecErr(reasonLine || String(msg.error));

  if (!subtype || subtype === 'success') return '';
  return '❌ **任务异常终止**（' + subtype + '）\n\n💡 **解决方法：** 点击「运行」按钮继续重试';
}

function isAnthropicEndpoint(baseURL, apiFormat) {
  if (!baseURL) return true;
  const url = baseURL.toLowerCase();
  // 明确的 Anthropic 格式：官方域名或路径含 /anthropic → 直连
  if (url.includes('api.anthropic.com') || url.includes('/anthropic')) return true;
  // 明确指定 Anthropic 格式 → 直连
  if (apiFormat === 'anthropic') return true;
  // 其余（openai / auto / 自定义）一律走本地代理转换：
  //   底层 claude.exe 只认 Anthropic 格式，OpenAI 格式端点必须经代理转换成 Claude 格式才能连上
  return false;
}

module.exports = { buildPrompt, buildResumeContext, normalizeError, getResultErrorMessage, isAnthropicEndpoint };
