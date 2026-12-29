'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { listModelFamilies } = require('./model-families');
const { resolveDomainPack } = require('./domain-packs');
const { competitionFromTitle } = require('./delivery-review');

const GENERATED = new Set(['题目内容.txt', '数据摘要.txt', 'problem-spec.json', '_pre_read_pdf.py', '_pre_read_docx.py', '_pre_read_excel.py']);
const TOPIC_EXT = new Set(['.pdf', '.docx', '.txt', '.md', '.png', '.jpg', '.jpeg', '.tif', '.tiff']);
const DATA_EXT = new Set(['.xlsx', '.xls', '.csv', '.tsv', '.docx', '.txt', '.json', '.parquet', '.feather']);

function sha256File(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function listFiles(root, include) {
  if (!fs.existsSync(root)) return [];
  const out = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith('.')) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (!GENERATED.has(entry.name) && include(path.extname(entry.name).toLowerCase(), entry.name)) out.push(full);
    }
  };
  walk(root);
  return out.sort((a, b) => a.localeCompare(b, 'zh-CN'));
}

function relative(workDir, filePath) {
  return path.relative(workDir, filePath).replace(/\\/g, '/');
}

function sourceEntry(workDir, filePath, kind) {
  const stat = fs.statSync(filePath);
  return {
    relativePath: relative(workDir, filePath),
    kind,
    extension: path.extname(filePath).toLowerCase(),
    bytes: stat.size,
    sha256: sha256File(filePath),
    synthetic: false,
  };
}

const CN = ['','一','二','三','四','五','六','七','八','九','十','十一','十二','十三','十四','十五','十六','十七','十八','十九','二十'];
function questionMarkers(text) {
  const found = new Set();
  for (const line of String(text || '').split(/\r?\n/)) {
    const m = line.match(/^\s*(?:#{1,4}\s*)?(?:问题\s*([一二三四五六七八九十百\d]+)|第\s*([一二三四五六七八九十百\d]+)\s*问)(?=\s|[：:、.．]|$)(.*)$/);
    if (!m || /^(?:[：:、.．]\s*)?(?:读题|读取题目|写论文|撰写论文|编译|求解计划|数据预读)/.test(m[3].trim())) continue;
    const token=m[1] || m[2]; const n=/^\d+$/.test(token) ? Number(token) : CN.indexOf(token);
    if (n>0) found.add(n);
  }
  return [...found].sort((a,b)=>a-b).map(n=>'问题'+(CN[n] || n));
}

function readProblemManifest(workDir) {
  const candidates = [
    path.join(workDir, '题目', 'problem-manifest.json'),
    path.join(workDir, '题目', 'problem.json'),
  ];
  const file = candidates.find(x => fs.existsSync(x));
  if (!file) return { file: null, value: null, errors: [] };
  try {
    const value = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
    return { file, value: value && typeof value === 'object' ? value : null, errors: [] };
  } catch (error) {
    return { file, value: null, errors: ['题目清单 problem-manifest.json 无法解析: ' + String(error.message || error)] };
  }
}

function descriptorQuestions(manifest) {
  const items = Array.isArray(manifest?.questions) ? manifest.questions : [];
  return items.map((item, index) => ({
    id: item.id || '问题' + (CN[index + 1] || index + 1),
    index: index + 1,
    title: item.title || '',
    prompt: item.prompt || '',
    dataSources: Array.isArray(item.dataSources) ? item.dataSources.map(String) : [],
    modelFamilies: Array.isArray(item.modelFamilies) ? item.modelFamilies.map(String) : [],
  }));
}

function resolveModelFamilies(questions, options = {}) {
  const declared = Array.isArray(options.modelFamilies) ? options.modelFamilies.map(String) : [];
  const report = options.modelPlanReport || null;
  const dispatched = Array.isArray(report?.dispatch) ? report.dispatch : [];
  return {
    available: listModelFamilies().map(x => x.id),
    declared: [...new Set([...declared, ...questions.flatMap(x => x.modelFamilies)])],
    selected: [...new Set(dispatched.filter(x => x.family).map(x => x.family))],
    status: report?.status || 'UNKNOWN',
    reason: report ? null : '模型组织尚未由 model-plan.json 声明',
  };
}

function buildProblemSpec(workDir, options = {}) {
  const topicDir = path.join(workDir, '题目');
  const dataDir = path.join(workDir, '数据');
  const manifestResult = readProblemManifest(workDir);
  const manifest = manifestResult.value || {};
  const sources = [
    ...listFiles(topicDir, ext => TOPIC_EXT.has(ext)).map(p => sourceEntry(workDir, p, 'topic')),
    ...listFiles(dataDir, ext => DATA_EXT.has(ext)).map(p => sourceEntry(workDir, p, 'data')),
  ].sort((a, b) => a.relativePath.localeCompare(b.relativePath, 'zh-CN'));
  const topicSummaryPath = path.join(topicDir, '题目内容.txt');
  const dataSummaryPath = path.join(dataDir, '数据摘要.txt');
  const topicSummary = fs.existsSync(topicSummaryPath) ? fs.readFileSync(topicSummaryPath, 'utf8') : '';
  const dataSummary = fs.existsSync(dataSummaryPath) ? fs.readFileSync(dataSummaryPath, 'utf8') : '';
  const markers = questionMarkers(topicSummary);
  const declaredQuestions = descriptorQuestions(manifest);
  const canonicalQuestionIds = declaredQuestions.length ? declaredQuestions.map(x => x.id) : markers;
  const unresolved = [];
  if (!canonicalQuestionIds.length) unresolved.push('未可靠识别主问题编号');
  const expected=markers.map((_,i)=>'问题'+(CN[i+1] || i+1));
  if (markers.length && JSON.stringify(expected)!==JSON.stringify(markers)) unresolved.push('主问题编号不连续，提取可能不完整');
  const subquestions = [...topicSummary.matchAll(/^\s*[（(](\d+|[一二三四五六七八九十]+)[)）]/gm)].map(x=>x[1]);
  const solveDir=path.join(workDir,'求解');
  const dirs=fs.existsSync(solveDir) ? fs.readdirSync(solveDir).filter(x=>/^问题[一二三四五六七八九十\d]+$/.test(x)).map(x=>questionMarkers(x)[0]).filter(Boolean) : [];
  if (dirs.length && JSON.stringify([...new Set(dirs)].sort())!==JSON.stringify([...canonicalQuestionIds].sort())) unresolved.push('题目主问题与求解目录不一致');
  if (options.extractionComplete===false || /无法提取|解析失败|扫描|提取不完整/.test(topicSummary)) unresolved.push('题目提取完整性不足');
  if (!sources.some(x => x.kind === 'topic')) unresolved.push('题目目录没有可识别的源文件');
  if (!sources.some(x => x.kind === 'data')) unresolved.push('数据目录没有可识别的附件，不能自动当作真实数据');
  if (!topicSummary.trim()) unresolved.push('题目文本摘要缺失或为空，可能需要人工检查扫描版/公式');
  if (/\[DOCX_PARSE_FAILED\]|\[EMPTY_OR_IMAGE_ONLY_DOCX\]/.test(dataSummary)) unresolved.push('数据目录 DOCX 提取不完整，图片/公式或损坏文件需要人工复核');
  if (sources.some(x => ['.png', '.jpg', '.jpeg', '.tif', '.tiff'].includes(x.extension))) unresolved.push('题目包含图片或扫描页，公式/文字完整性需要人工复核');
  unresolved.push(...manifestResult.errors);
  if (declaredQuestions.length && markers.length && declaredQuestions.length !== markers.length) {
    unresolved.push('题目清单问题数与正文识别结果不一致');
  }
  const domainPack = resolveDomainPack(manifest.domainPack || options.domainPack || null);
  if (domainPack?.status === 'UNKNOWN') unresolved.push('未知领域包，不能自动套用已有领域逻辑');
  if (domainPack && domainPack.status !== 'UNKNOWN' && !domainPack.rulesAvailable) unresolved.push('领域包规则缺失，相关结论保持 UNKNOWN');
  const report = options.modelPlanReport || null;
  const dispatchByQuestion = new Map();
  for (const item of Array.isArray(report?.dispatch) ? report.dispatch : []) {
    const current = dispatchByQuestion.get(item.question) || [];
    current.push(item);
    dispatchByQuestion.set(item.question, current);
  }
  const questions = (declaredQuestions.length ? declaredQuestions : markers.map((id, index) => ({
    id,
    index: index + 1,
    title: '',
    prompt: '',
    dataSources: [],
    modelFamilies: [],
  }))).map(question => {
    const models = dispatchByQuestion.get(question.id) || [];
    const statuses = models.map(x => x.dispatch === 'DISPATCHED' ? 'PASS' : x.status);
    const modelPlanStatus = statuses.includes('UNKNOWN')
      ? 'UNKNOWN'
      : statuses.includes('REVIEW_REQUIRED')
        ? 'REVIEW_REQUIRED'
        : statuses.length && statuses.every(x => x === 'PASS')
          ? 'PASS'
          : 'UNKNOWN';
    const validationStatus = (Array.isArray(options.questionValidation) ? options.questionValidation : [])
      .find(x => x.question === question.id)?.status || 'UNKNOWN';
    return {
      ...question,
      status: modelPlanStatus,
      modelPlanStatus,
      solutionStatus: options.solutionComplete === true && models.length ? 'PASS' : 'UNKNOWN',
      validationStatus,
      modelFamilies: models.length ? [...new Set(models.map(x => x.family).filter(Boolean))] : question.modelFamilies,
    };
  });
  const requestedLifecycle = options.lifecycle || {};
  const lifecycle = {
    phase: requestedLifecycle.phase || 'UNDERSTAND',
    executionStatus: requestedLifecycle.executionStatus || 'PENDING',
    qualityStatus: requestedLifecycle.qualityStatus || 'UNKNOWN',
  };
  const expectedQuestionCount = questions.length || markers.length || null;
  return {
    schemaVersion: 'modeling-v3.problem-spec.2',
    generatedAt: new Date().toISOString(),
    workDir: path.basename(path.resolve(workDir)),
    task: {
      taskId: options.taskId || manifest.taskId || null,
      mode: options.taskType || 'solve',
      competition: manifest.competition || options.competition || competitionFromTitle(topicSummary),
      year: manifest.year == null ? null : manifest.year,
      problemCode: manifest.problemCode || manifest.problem || options.problemCode || null,
      language: manifest.language || options.language || 'zh',
    },
    dataMode: options.dataMode || (sources.some(x => x.kind === 'data') ? 'real' : 'missing'),
    synthetic: options.synthetic === true,
    sources,
    manifest: manifestResult.file ? {
      relativePath: relative(workDir, manifestResult.file),
      sha256: sha256File(manifestResult.file),
    } : null,
    questionMarkers: markers,
    questions,
    questionCount: expectedQuestionCount,
    mainQuestionCount: expectedQuestionCount,
    subquestionCount: subquestions.length,
    questionDirectories: dirs,
    extractionCompleteness: options.extractionComplete === true ? "CONFIRMED" : "NOT_INDEPENDENTLY_CONFIRMED",
    modelingCore: {
      families: resolveModelFamilies(questions, { ...options, modelPlanReport: report }),
      domainPack: domainPack ? {
        id: domainPack.id,
        label: domainPack.label || null,
        status: domainPack.status,
        rulesAvailable: !!domainPack.rulesAvailable,
        reason: domainPack.reason || null,
      } : null,
    },
    lifecycle,
    summaryStatus: unresolved.length ? 'UNKNOWN' : 'PASS',
    unresolved,
    summaries: {
      topic: topicSummary ? { relativePath: '题目/题目内容.txt', sha256: sha256File(topicSummaryPath), bytes: Buffer.byteLength(topicSummary) } : null,
      data: dataSummary ? { relativePath: '数据/数据摘要.txt', sha256: sha256File(dataSummaryPath), bytes: Buffer.byteLength(dataSummary) } : null,
    },
  };
}

function writeProblemSpec(workDir, spec) {
  const out = path.join(workDir, '题目', 'problem-spec.json');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify(spec, null, 2) + '\n', 'utf8');
  return out;
}

module.exports = { buildProblemSpec, writeProblemSpec, questionMarkers };

