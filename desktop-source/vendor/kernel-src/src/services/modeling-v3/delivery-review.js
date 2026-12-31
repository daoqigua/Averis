'use strict';

const fs = require('node:fs');
const path = require('node:path');

function competitionFromTitle(text) {
  const header = String(text || '').slice(0, 900).replace(/\s+/g, '');
  const quoted = header.match(/[“「《"]([^”」》"]{1,24}杯)[”」》"](?:全国|国际|大学生|中国|研究生|数学建模)/);
  if (quoted) return quoted[1];
  const plain = header.match(/(?:全国|国际|中国|第[一二三四五六七八九十\d]+届|年|^)([\u4e00-\u9fffA-Za-z0-9]{2,12}杯)(?:全国|国际|大学生|中国|研究生|数学建模)/);
  if (plain) return plain[1];
  if (/亚太地区大学生数学建模|\bAPMCM\b/i.test(String(text || '').slice(0, 900))) return '亚太赛';
  if (/\b(?:MCM\/ICM|ICM|MCM)\b|Mathematical Contest in Modeling/i.test(String(text || '').slice(0, 900))) return 'MCM/ICM';
  if (/全国大学生数学建模竞赛|\bCUMCM\b/i.test(String(text || '').slice(0, 900))) return '高教社杯';
  return null;
}

function readMetadata(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')) || {};
  } catch (error) {
    if (error.code === 'ENOENT' || error instanceof SyntaxError) return {};
    throw error;
  }
}

function paperPolicy(workDir, spec) {
  const project = workDir ? readMetadata(path.join(workDir, '.averis-project.json')) : {};
  const automatic = project.paperTemplate === '自动识别' || !project.paperTemplate;
  const format = automatic && workDir
    ? readMetadata(path.join(workDir, '.parse-resource-provenance.json')).paperFormat
    : project.paperTemplate;
  const topicFile = workDir && path.join(workDir, '题目', '题目内容.txt');
  const text = topicFile && fs.existsSync(topicFile) ? fs.readFileSync(topicFile, 'utf8') : '';
  const competition = spec?.task?.competition || competitionFromTitle(text);
  const policy = {
    automatic,
    format,
    competition,
    minPages: null,
    maxPages: null,
    // The PDF text layer provides a measurable body-length check. Page targets
    // remain separate because figures and tables still matter to presentation.
    bodyMinCharsPerPage: 750,
    bodySparsePageChars: 450,
    bodySparsePageRatio: 0.15,
  };
  const specialized = automatic && ['亚太赛', '数维杯秋季赛', '数维杯', 'MCM/ICM'].includes(competition);
  if (!specialized && (!format || format === '高教社杯' || format === '自动识别')) {
    policy.minPages = 16;
    policy.maxPages = 20;
  }
  const topic = text.replace(/\s+/g, '');
  const range = topic.match(/正文(?:篇幅|页数)?(?:应为|控制在|为|限)?(\d{1,3})[–—~～至-](\d{1,3})页/);
  const limit = topic.match(/(正文|论文全文|全文|论文)(?:总页数|篇幅|页数)?(?:不得超过|不超过|最多|上限为|限)(\d{1,3})页/);
  if (range && Number(range[1]) <= Number(range[2])) {
    policy.minPages = Number(range[1]);
    policy.maxPages = Number(range[2]);
  } else if (limit) {
    policy.minPages = null;
    policy.maxPages = Number(limit[2]);
    policy.wholePaper = limit[1] !== '正文';
  }
  policy.bodyMinTotalCharacters = policy.minPages == null
    ? null
    : policy.minPages * policy.bodyMinCharsPerPage;
  return policy;
}

function paperIssues(policy, layout, questions) {
  if (!layout || !layout.pages) return ['缺少可读取的编译稿，请将论文实际 PDF 路径写入一致性输入并重新编译。'];
  const issues = [];
  const count = policy.wholePaper ? layout.pages : layout.bodyPages;
  const section = policy.wholePaper ? '全文' : '正文';
  if (policy.maxPages != null) {
    if (count == null) issues.push('未识别正文起止位置，请核对摘要、正文、参考文献和附录的章节标题。');
    else if (policy.minPages && count < policy.minPages) {
      issues.push(section + '实测 ' + count + ' 页，至少 ' + policy.minPages + ' 页。补关键推导、数据依据、对照和结果解释。');
    } else if (count > policy.maxPages) {
      issues.push(section + '实测 ' + count + ' 页，上限 ' + policy.maxPages + ' 页。合并重复图表和背景，保留关键结果。');
    }
  }
  for (const item of questions) {
    if (['PENDING', 'FIRST_PASS_UNKNOWN', 'FIRST_PASS_FAIL'].includes(item.firstPassStatus)) continue;
    const actual = layout.figures?.[item.questionDirectory] || 0;
    if (actual < 6) issues.push(item.question + '已引用 ' + actual + ' 张有效候选图，还缺 ' + (6 - actual) + ' 张。');
  }
  if (!layout.references) issues.push('参考文献没有实际条目，请核对正文使用的方法和资料，补入可核实来源与对应引用。');
  if (layout.uncitedReferences?.length) issues.push('正文未引用的文献为 ' + layout.uncitedReferences.join('、') + '。在实际使用处补引用，移除无关条目。');
  if (layout.overfullPt > 0.1) issues.push('排版超宽 ' + Number(layout.overfullPt.toFixed(2)) + ' pt，检查表格列宽、列间距和长数字。');
  if (!Number.isFinite(layout.bodyPages) || layout.bodyPages <= 0) {
    issues.push('未能识别正文页数，无法核验正文篇幅；请检查正文起止标题并重新运行论文一致性检查。');
  } else if (Number.isFinite(policy.bodyMinCharsPerPage)) {
    const bodyCharacters = Number.isFinite(layout.bodyTextCharacters) ? layout.bodyTextCharacters : null;
    const charsPerPage = Number.isFinite(layout.bodyTextCharactersPerPage)
      ? layout.bodyTextCharactersPerPage
      : Number.isFinite(bodyCharacters) ? bodyCharacters / layout.bodyPages : null;
    if (!Number.isFinite(bodyCharacters) || !Number.isFinite(charsPerPage)) {
      issues.push('缺少 PDF 正文总字数或逐页文字统计，无法核验论文篇幅；请重新运行论文一致性检查。');
    } else {
      if (Number.isFinite(policy.bodyMinTotalCharacters) && bodyCharacters < policy.bodyMinTotalCharacters) {
        issues.push('正文实测 ' + Math.round(bodyCharacters) + ' 字，低于交付门槛 '
          + policy.bodyMinTotalCharacters + ' 字。该门槛按最少正文页数 × '
          + policy.bodyMinCharsPerPage + ' 字/页计算。补充真实的输入口径、关键推导、算法步骤、定量结果解释和敏感性分析。');
      }
      if (charsPerPage < policy.bodyMinCharsPerPage) {
        issues.push('正文平均文字量为 ' + Math.round(charsPerPage)
          + ' 字/页，低于交付门槛 ' + policy.bodyMinCharsPerPage
          + ' 字/页。补充真实论证，不用图表或重复句子代替正文。');
      }
    }
    const pageCounts = Array.isArray(layout.bodyPageCharacterCounts) ? layout.bodyPageCharacterCounts : null;
    const sparseBodyPageCount = Number.isFinite(layout.sparseBodyPageCount)
      ? layout.sparseBodyPageCount
      : Array.isArray(layout.sparseBodyPages) ? layout.sparseBodyPages.length
        : pageCounts ? pageCounts.filter(item => item.characters < policy.bodySparsePageChars).length : null;
    const sparseBodyPageRatio = Number.isFinite(layout.sparseBodyPageRatio)
      ? layout.sparseBodyPageRatio
      : Number.isFinite(sparseBodyPageCount) ? sparseBodyPageCount / layout.bodyPages : null;
    if (!Number.isFinite(sparseBodyPageCount) || !Number.isFinite(sparseBodyPageRatio)) {
      issues.push('缺少正文逐页字数分布，无法核验稀疏页比例；请重新运行论文一致性检查。');
    } else if (sparseBodyPageRatio > policy.bodySparsePageRatio) {
      issues.push('正文稀疏页为 ' + sparseBodyPageCount + '/' + layout.bodyPages
        + ' 页，稀疏页比例为 ' + Math.round(sparseBodyPageRatio * 100)
        + '%，超过 ' + Math.round(policy.bodySparsePageRatio * 100)
        + '%。图表不能代替正文论证，应在相应页面补写推导、方法选择和结果解释。');
    }
  }
  if (layout.pdfPredatesSource) {
    const count = Number.isFinite(layout.pdfPredatesSourceCount) ? layout.pdfPredatesSourceCount : 1;
    issues.push('论文 PDF 早于 ' + count + ' 个活跃 TeX 或图片源文件，必须用最新源文件重新编译后再检查一致性。');
  }
  if (Array.isArray(layout.bodySupplementAfterBackMatter) && layout.bodySupplementAfterBackMatter.length) {
    issues.push(layout.bodySupplementAfterBackMatter.join('、')
      + ' 位于参考文献或附录之后，不能计入正文。把主体分析放回参考文献之前，并重新编译。');
  }
  return issues;
}

function probability(row) {
  if (!row || typeof row !== 'object') return undefined;
  const key = Object.keys(row).find(name => /^(?:probability|success_?rate)$|概率估计$|成功率$/i.test(name));
  return row[key];
}

function reviewResults(question, summary, results, issues, failures) {
  const metrics = summary?.metrics || {};
  const inputs = summary?.inputs || {};
  const curve = [summary?.curve, metrics.curve, metrics].find(value => Array.isArray(value) && value.length) || [];
  const rates = curve.length ? curve.map(probability) : Array.isArray(metrics.probabilities) ? metrics.probabilities : [];
  const threshold = inputs.probabilityThreshold ?? metrics.probabilityThreshold ?? summary?.probabilityThreshold;
  const proxy = inputs.proxy || curve[0]?.近似模型;
  if (proxy && /center[- ]distance|bounding[- ](?:sphere|box)|中心距离|包围[盒球]|包络/i.test(proxy)) {
    issues.push(question + '用中心距离或包络近似。逐类核对真实接触条件、量纲和边界处理，用直接判定法重算临界样本。粗筛得到的邻居不能直接当成接触。');
  }
  if (proxy && (inputs.calibrated === false || /未标定|未经校准|uncalibrated/i.test(proxy))) {
    issues.push(question + '代理模型缺少标定。给出参数依据和留出样本误差，或改用题设的直接计算方法。');
  }
  const hasScale = row => Number.isFinite(row?.requestedSize) && Number.isFinite(row.simulatedSize);
  const mismatch = [inputs, ...curve].find(row => hasScale(row) && row.requestedSize !== row.simulatedSize);
  if (mismatch) {
    failures.push(question + '要求规模 ' + mismatch.requestedSize + '，实际模拟规模 ' + mismatch.simulatedSize
      + '。用要求规模复算，缩小规模的试验只能单列为近似对照。');
  } else if (proxy && /最多|上限|截断|缩小|降采样|抽样|subsampl|truncat|capped|at most/i.test(proxy)
      && !(curve.length > 1 ? curve.every(hasScale) : hasScale(inputs) || hasScale(curve[0]))) {
    issues.push(question + '有抽样或限量说明。逐档核对题设要求规模 requestedSize 和实际模拟规模 simulatedSize，'
      + '从运行记录读取实际值。检查不同输入是否被截成同一规模，必要时重算。');
  }
  const binaryResults = Array.isArray(summary?.results) && summary.results.some(row =>
    Object.entries(row || {}).some(([key, value]) => typeof value === 'boolean'
      && !/^(synthetic|estimated|simulated|calibrated|isSynthetic)$/i.test(key)));
  if (inputs.decisionRule || binaryResults || (proxy && (rates.length || metrics.best !== undefined))) {
    const file = path.join(results, 'validation-report.json');
    const checks = fs.existsSync(file) && fs.lstatSync(file).isFile() ? readMetadata(file).results : [];
    const examples = Array.isArray(checks) ? checks.filter(c => c?.type === 'decision_examples') : [];
    if (examples.some(c => c.status === 'FAIL')) {
      failures.push(question + '判据存在反例。按验证报告的样本下标查找误判，修正判据后重算。');
    } else if (!examples.some(c => c.status === 'PASS' && c.checks?.includes('decision_examples'))) {
      issues.push(question + '先用原始判据构造确定的正反例，包含边界或易误判情形。把实际判定与期望值交给 decision_examples 检查，核对简化前后的差异。');
    }
  }
  if (rates.some(value => Number.isFinite(value) && (value < 0 || value > 1))) {
    failures.push(question + '存在超出 [0,1] 的概率，核对分母、计数和百分数单位。');
  }
  if (rates.length > 1 && [0, 1].includes(rates[0]) && rates.every(value => value === rates[0])) {
    issues.push(question + '各档概率都为 ' + rates[0] + '。用可手算的正反例检查判据，改变输入范围并复跑，报告样本区间。');
  }
  if (rates.length && rates.every(Number.isFinite)) {
    if (Number.isFinite(threshold)) {
      if (rates.every(value => value >= threshold) && !inputs.atDomainMinimum) {
        issues.push(question + '搜索点全部满足概率阈值 ' + threshold + '。在允许范围内寻找不可行点或确认已达真实下界，再在临界区加密并重复试验。');
      } else if (rates.every(value => value < threshold) && !inputs.atDomainMaximum) {
        issues.push(question + '搜索点都低于概率阈值 ' + threshold + '。在约束范围内寻找可行点或核实上界与可行性。');
      }
    } else if (metrics.best && curve.length > 1 && !inputs.atDomainMinimum && !inputs.atDomainMaximum) {
      issues.push(question + '核对最优点与搜索边界。按阈值筛选时写明 inputs.probabilityThreshold，保留阈值两侧样本或给出定义域边界依据。');
    }
  }
  const candidates = summary?.candidateCount ?? summary?.candidate_count ?? metrics.candidateCount ?? metrics.candidate_count;
  const tested = summary?.testedCount ?? summary?.tested_count ?? metrics.testedCount ?? metrics.tested_count;
  if (candidates === 0) {
    if (metrics.best != null) failures.push(question + '候选数为零却报告了最优方案，核对筛选和输出。');
    else issues.push(question + (Number.isFinite(tested) ? '已测试 ' + tested + ' 个方案，' : '')
      + '可行候选为空。复核约束与目标的可达范围，验证排除理由，空表遍历不能证明无解。');
  }
  if (candidates > 1 && !Array.isArray(metrics)) {
    const quantities = Object.entries(metrics.best || metrics).filter(([key, value]) =>
      /数量$|^count[A-Z_]|[a-z]Count$|_count$/.test(key) && !/candidate|tested/i.test(key) && Number.isFinite(value));
    if (quantities.length > 1 && quantities.some(([, value]) => value === 0)) {
      issues.push(question + '候选方案有分量取零。对照题意核实是否要求各组分同时存在，按可行域重筛并复算目标与约束。');
    }
  }
}

function receiptTimingIssue(receipt) {
  if (receipt?.schemaVersion !== 'modeling-v3.run-manifest.1') return null;
  const valid = value => typeof value === 'string'
    && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}(?:Z|[+-]\d{2}:\d{2})$/.test(value)
    && Number.isFinite(Date.parse(value));
  if (!valid(receipt.startedAt) || !valid(receipt.finishedAt)) return '回执起止时间缺失或不是带时区毫秒的实际时间。';
  if (Date.parse(receipt.finishedAt) < Date.parse(receipt.startedAt)) return '回执结束时间早于开始时间。';
  return null;
}

function modelIssues(workDir, questions, failures = []) {
  const issues = [];
  const intervals = new Map();
  for (const { question, questionDirectory } of questions) {
    if (!/^问题[^/\\]*$/.test(questionDirectory)) continue;
    const results = path.join(workDir, '求解', questionDirectory, '结果');
    if (!fs.existsSync(results) || !fs.realpathSync(results).startsWith(fs.realpathSync(workDir) + path.sep)) continue;
    const receiptPath = path.join(results, 'run-manifest.json');
    if (fs.existsSync(receiptPath) && fs.lstatSync(receiptPath).isFile()) {
      const receipt = readMetadata(receiptPath);
      const command = receipt.solver?.command || receipt.command;
      const start = Date.parse(receipt.startedAt);
      const finish = Date.parse(receipt.finishedAt);
      const timingIssue = receiptTimingIssue(receipt);
      if (timingIssue) issues.push(question + timingIssue);
      if (Number.isFinite(start) && Number.isFinite(finish) && command) {
        const key = start + '/' + finish;
        const interval = intervals.get(key) || { commands: new Set(), questions: [] };
        interval.commands.add(String(command));
        interval.questions.push(question);
        intervals.set(key, interval);
        if (finish < start) issues.push(question + '回执结束时间早于开始时间，请按实际运行日志核对。');
      }
    }
    const file = path.join(results, 'summary.json');
    if (!fs.existsSync(file) || !fs.lstatSync(file).isFile()) continue;
    let summary;
    try {
      summary = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      issues.push(question + '的结果摘要读取失败，请检查 summary.json 格式。');
      continue;
    }
    reviewResults(question, summary, results, issues, failures);
  }
  for (const { commands, questions: names } of intervals.values()) {
    if (commands.size > 1) {
      issues.push(names.join('、') + '使用不同命令，回执起止时间却完全一致。核对实际运行日志或批处理记录，缺少记录时重跑计时，禁止估填。');
    }
  }
  return [...failures, ...issues];
}

module.exports = { competitionFromTitle, paperPolicy, paperIssues, modelIssues };
