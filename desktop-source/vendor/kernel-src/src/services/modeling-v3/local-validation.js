'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { buildProblemSpec, writeProblemSpec } = require('./problem-spec');
const { buildWorkbookCase } = require('./workbook-contract');
const { assessModelingCore, caseIdOf } = require('./modeling-core');
const {
  initializeTaskLifecycle,
  finalizeWorkspaceLifecycle,
  readTaskLifecycle,
  createTaskLifecycle,
  writeTaskLifecycle,
} = require('./task-lifecycle');
const { buildProvenanceEnvelope, writeProvenanceEnvelope } = require('./provenance-envelope');
const { auditValidationCases } = require('./validation-audit');
const { assessPaperQuality } = require('./paper-quality');
const {
  assessGeneralCapabilities,
  writeGeneralCapabilityReport,
} = require('./general-capability');
const { readEngineInputs, executeModelPlan } = require('./engine-runtime');
const { assessQuestionFirstPass } = require('./question-progress');

function pythonScriptPath(name) {
  return path.resolve(__dirname, '../../../assets/modeling', name);
}

function ensureToolScript(workDir, name) {
  const toolRoot = path.join(workDir, '.parse-modeling-tools');
  const sourceRoot = path.resolve(__dirname, '../../../assets/modeling');
  const helpers = ['modeling_checks.py', 'evidence_cases.py', 'paper_artifacts.py', 'plot_gallery.py'];
  fs.mkdirSync(toolRoot, { recursive: true });
  for (const helper of helpers) {
    const src = path.join(sourceRoot, helper);
    if (fs.existsSync(src)) fs.copyFileSync(src, path.join(toolRoot, helper));
  }
  const domainSource = path.join(sourceRoot, 'domain_packs');
  const domainTarget = path.join(toolRoot, 'domain_packs');
  if (fs.existsSync(domainSource)) {
    fs.mkdirSync(domainTarget, { recursive: true });
    for (const entry of fs.readdirSync(domainSource, { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith('.py')) continue;
      fs.copyFileSync(path.join(domainSource, entry.name), path.join(domainTarget, entry.name));
    }
  }
  const engineSource = path.join(sourceRoot, 'engines');
  const engineTarget = path.join(toolRoot, 'engines');
  if (fs.existsSync(engineSource)) {
    fs.mkdirSync(engineTarget, { recursive: true });
    for (const entry of fs.readdirSync(engineSource, { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith('.py')) continue;
      fs.copyFileSync(path.join(engineSource, entry.name), path.join(engineTarget, entry.name));
    }
  }
  const src = pythonScriptPath(name);
  const dst = path.join(toolRoot, name);
  fs.writeFileSync(dst, fs.readFileSync(src));
  return dst;
}

function runPython(pythonExe, script, args, env, timeoutMs = 240000) {
  return new Promise((resolve) => {
    const startedAt = Date.now(); let timedOut = false;
    const proc = spawn(pythonExe, [script, ...args], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '', stderr = '';
    const timer = setTimeout(() => { timedOut = true; try { proc.kill(); } catch {} }, timeoutMs);
    proc.stdout.on('data', chunk => { stdout += chunk; });
    proc.stderr.on('data', chunk => { stderr += chunk; });
    proc.on('error', error => { clearTimeout(timer); resolve({ code: -1, stdout, stderr: String(error.message || error), timedOut, durationMs: Date.now() - startedAt, signal: null }); });
    proc.on('close', code => { clearTimeout(timer); resolve({ code, stdout, stderr, timedOut, durationMs: Date.now() - startedAt, signal: proc.signalCode || null }); });
  });
}

function parseJsonText(text) {
  if (typeof text !== 'string' || !text.trim()) return null;
  try {
    const value = JSON.parse(text.replace(/^\uFEFF/, '').trim());
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

function parseSubprocessJsonReport(run, reportPath, label) {
  let report = parseJsonText(run.stdout);
  if (!report && fs.existsSync(reportPath)) {
    try {
      report = parseJsonText(fs.readFileSync(reportPath, 'utf8'));
    } catch {}
  }
  if (!report) {
    throw new Error(`${label}_OUTPUT_UNPARSEABLE code=${run.code} signal=${run.signal || ''} stderr=${String(run.stderr || '').slice(0, 400)}`);
  }
  if (run.timedOut) throw new Error(`${label}_TIMEOUT after ${run.durationMs}ms`);
  if (run.code !== 0 && report.status === 'PASS') {
    throw new Error(`${label}_PROCESS_FAILED_WITH_PASS code=${run.code} signal=${run.signal || ''} stderr=${String(run.stderr || '').slice(0, 400)}`);
  }
  return report;
}

function processReceipt(run) {
  return {
    code: run.code,
    timedOut: !!run.timedOut,
    durationMs: run.durationMs,
    signal: run.signal || null,
    stderr: String(run.stderr || '').slice(0, 400),
  };
}

function inferStrictThresholdRelation(entry) {
  if (!entry || entry.type !== 'strict_threshold' || entry.relation) return;
  if (/above|greater|higher|exceed/i.test(String(entry.id || ''))) entry.relation = 'gt';
  else if (/below|less|lower|under/i.test(String(entry.id || ''))) entry.relation = 'lt';
}

function pythonContext(pythonEnv) {
  const envDir = pythonEnv?.getPythonEnvDir ? pythonEnv.getPythonEnvDir() : '';
  const pythonExe = envDir ? path.join(envDir, 'python.exe') : 'python';
  const env = envDir
    ? { ...process.env, PYTHONHOME: envDir, PYTHONNOUSERSITE: '1', PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8', LANG: 'zh_CN.UTF-8' }
    : { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8', LANG: 'zh_CN.UTF-8' };
  return { pythonExe, env };
}

function questionDirs(workDir) {
  const solveDir = path.join(workDir, '求解');
  if (!fs.existsSync(solveDir)) return [];
  return fs.readdirSync(solveDir, { withFileTypes: true })
    .filter(x => x.isDirectory() && /^问题/.test(x.name))
    .map(x => path.join(solveDir, x.name))
    .sort((a, b) => a.localeCompare(b, 'zh-CN'));
}

function sha256File(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function workspacePath(workDir, candidate) {
  const root = path.resolve(workDir);
  const resolved = path.resolve(candidate);
  if (resolved !== root && !resolved.startsWith(root + path.sep)) return null;
  let current = resolved;
  while (current !== root) {
    try {
      if (fs.lstatSync(current).isSymbolicLink()) return null;
    } catch {
      return null;
    }
    current = path.dirname(current);
  }
  try {
    const realRoot = fs.realpathSync(root);
    const realPath = fs.realpathSync(resolved);
    if (realPath !== realRoot && !realPath.startsWith(realRoot + path.sep)) return null;
    return { resolved, realPath, realRoot };
  } catch {
    return null;
  }
}

function manifestEntries(manifest, workDir, questionDir) {
  const resultDir = path.resolve(questionDir, '结果');
  return (Array.isArray(manifest?.outputs) ? manifest.outputs : []).flatMap((output, index) => {
    if (!output || typeof output !== 'object') return [];
    const relative = String(output.path || output.file || output.source || '').replace(/\\/g, '/').replace(/^\.\//, '');
    if (!relative || path.isAbsolute(relative)) return [];
    const file = path.resolve(workDir, relative);
    if (file !== resultDir && !file.startsWith(resultDir + path.sep)) return [];
    if (!['validation-input.json', 'validation-report.json'].includes(path.basename(file))) return [];
    return [{ output, index, file, relative, declaredHash: String(output.sha256 || output.hash || '').toLowerCase() }];
  });
}

function readManifestSnapshot(manifestPath, workDir) {
  const safe = workspacePath(workDir, manifestPath);
  if (!safe || !fs.statSync(safe.resolved).isFile()) return null;
  try {
    const content = fs.readFileSync(safe.resolved);
    const manifest = JSON.parse(content.toString('utf8').replace(/^\uFEFF/, ''));
    return { path: safe.resolved, realPath: safe.realPath, contentHash: crypto.createHash('sha256').update(content).digest('hex'), manifest };
  } catch {
    return null;
  }
}

function capturePostRunValidationArtifacts(workDir) {
  const snapshots = [];
  for (const questionDir of questionDirs(workDir)) {
    const safeQuestion = workspacePath(workDir, questionDir);
    if (!safeQuestion) continue;
    const manifestPath = path.join(questionDir, '结果', 'run-manifest.json');
    const snapshot = readManifestSnapshot(manifestPath, workDir);
    if (!snapshot) continue;
    const outputs = manifestEntries(snapshot.manifest, workDir, questionDir).map(entry => {
      const safeFile = workspacePath(workDir, entry.file);
      if (!safeFile || !fs.statSync(safeFile.resolved).isFile()) return null;
      return {
        index: entry.index,
        path: entry.relative,
        declaredHash: entry.declaredHash,
        preHash: sha256File(safeFile.resolved),
        realPath: safeFile.realPath,
      };
    }).filter(Boolean);
    snapshots.push({ question: path.basename(questionDir), ...snapshot, outputs });
  }
  return snapshots;
}

function sealPostRunValidationArtifacts(workDir, snapshots, changedFiles = new Set(), finalizedAt = new Date().toISOString()) {
  if (!Array.isArray(snapshots) || snapshots.length === 0) return [];
  const updates = [];
  const root = path.resolve(workDir);
  const changedSet = new Set([...changedFiles].map(file => path.resolve(String(file))));
  for (const snapshot of snapshots) {
    const manifestSafe = workspacePath(root, snapshot.path);
    if (!manifestSafe || manifestSafe.realPath !== snapshot.realPath) continue;
    let currentManifest;
    try {
      const manifestBytes = fs.readFileSync(manifestSafe.resolved);
      const currentManifestHash = crypto.createHash('sha256').update(manifestBytes).digest('hex');
      if (currentManifestHash !== snapshot.contentHash) continue;
      currentManifest = JSON.parse(manifestBytes.toString('utf8').replace(/^\uFEFF/, ''));
    } catch {
      continue;
    }
    const changed = [];
    for (const original of snapshot.outputs) {
      const output = currentManifest.outputs?.[original.index];
      if (!output || typeof output !== 'object') continue;
      const currentRelative = String(output.path || output.file || output.source || '').replace(/\\/g, '/').replace(/^\.\//, '');
      if (currentRelative !== original.path) continue;
      const file = path.resolve(root, currentRelative);
      if (!changedSet.has(file)) continue;
      if (!/^[a-f0-9]{64}$/.test(original.declaredHash) || original.preHash !== original.declaredHash) continue;
      if (String(output.sha256 || output.hash || '').toLowerCase() !== original.declaredHash) continue;
      const safeFile = workspacePath(root, file);
      if (!safeFile || safeFile.realPath !== original.realPath || !fs.statSync(safeFile.resolved).isFile()) continue;
      const currentHash = sha256File(safeFile.resolved);
      if (currentHash === original.declaredHash) continue;
      changed.push({ path: currentRelative, previousSha256: original.declaredHash, sha256: currentHash });
      output.sha256 = currentHash;
      delete output.hash;
    }
    if (!changed.length) continue;
    const prior = currentManifest.postRunFinalization && typeof currentManifest.postRunFinalization === 'object'
      ? currentManifest.postRunFinalization
      : {};
    const history = Array.isArray(prior.history) ? prior.history : [];
    currentManifest.postRunFinalization = {
      schemaVersion: 'modeling-v3.post-run-finalization.1',
      history: [...history, {
        finalizedAt,
        source: 'local-validation',
        reason: 'Only validation artifacts rewritten by this application stage, with a matching pre-write solver receipt, may be finalized.',
        updatedOutputs: changed,
      }].slice(-10),
    };
    const currentBeforeWrite = readManifestSnapshot(snapshot.path, root);
    if (!currentBeforeWrite || currentBeforeWrite.contentHash !== snapshot.contentHash) continue;
    fs.writeFileSync(snapshot.path, JSON.stringify(currentManifest, null, 2) + '\n', 'utf8');
    updates.push({ question: snapshot.question, manifestPath: snapshot.path, updatedOutputs: changed });
  }
  return updates;
}

function unknownReport(reason) {
  return { schemaVersion: 'modeling-v3.validation-report.1', status: 'UNKNOWN', summary: { total: 0, pass: 0, fail: 0, unknown: 1 }, errors: [reason] };
}

async function runQuestionValidation(workDir, questionDir, context) {
  const resultDir = path.join(questionDir, '结果');
  fs.mkdirSync(resultDir, { recursive: true });
  const inputPath = path.join(resultDir, 'validation-input.json');
  const reportPath = path.join(resultDir, 'validation-report.json');
  const postRunChangedFiles = [];
  const questionName = path.basename(questionDir);
  const provenancePath = path.join(workDir, '求解', 'task-provenance.json');
  let taskId = '';
  try {
    const provenance = JSON.parse(fs.readFileSync(provenancePath, 'utf8'));
    taskId = String(provenance.taskId || '');
  } catch {}
  if (!fs.existsSync(inputPath)) {
    fs.writeFileSync(inputPath, JSON.stringify({ schemaVersion: 'modeling-v3.validation-input.1', generatedBy: 'parse-post-run-scaffold', cases: [] }, null, 2) + '\n', 'utf8');
    postRunChangedFiles.push(inputPath);
  }
  let auditCases = [];
  try {
    const input = JSON.parse(fs.readFileSync(inputPath, 'utf8'));
    const q = path.basename(questionDir);
    const contract = buildWorkbookCase(workDir, q);
    input.workspace = path.resolve(workDir);
    try {
      const problemSpec = JSON.parse(fs.readFileSync(path.join(workDir, '题目', 'problem-spec.json'), 'utf8'));
      if (problemSpec?.modelingCore?.domainPack?.id) input.domainPack = problemSpec.modelingCore.domainPack.id;
    } catch {}
    if (Array.isArray(input.cases)) input.cases.forEach(inferStrictThresholdRelation);
    if (Array.isArray(input.artifactChecks)) input.artifactChecks.forEach(inferStrictThresholdRelation);
    const contractSource = contract?.source ? path.resolve(workDir, contract.source) : null;
    if (contract && !contract.invalidReason && contractSource && fs.existsSync(contractSource)) {
      input.cases = [...(Array.isArray(input.cases) ? input.cases : []), contract];
    }
    input.cases = [...new Map((input.cases || []).map(c => [caseIdOf(c) || JSON.stringify(c), c])).values()];
    fs.writeFileSync(inputPath, JSON.stringify(input, null, 2) + '\n', 'utf8');
    postRunChangedFiles.push(inputPath);
    const artifactCases = (input.artifactChecks || []).map(item => (
      item && typeof item === 'object' && !item.type && (item.checkId || item.path)
        ? { ...item, id: item.checkId || item.path, type: 'file_exists' }
        : item
    ));
    auditCases = [...(input.cases || []), ...artifactCases].filter(Boolean);
  } catch {}
  const script = ensureToolScript(workDir, 'validate_results.py');
  fs.rmSync(reportPath, { force: true });
  const run = await runPython(context.pythonExe, script, ['--input', inputPath, '--output', reportPath], context.env);
  let report;
  try {
    report = parseSubprocessJsonReport(run, reportPath, 'VALIDATOR');
  } catch (error) {
    report = unknownReport(String(error.message || error));
  }
  const resultById = new Map();
  for (const item of report.results || []) {
    for (const key of [item?.id, item?.caseId]) {
      const normalized = typeof key === 'string' ? key.trim() : '';
      if (normalized && !resultById.has(normalized)) resultById.set(normalized, item);
    }
  }
  const auditedCases = auditCases.map(item => {
    const result = resultById.get(caseIdOf(item));
    return {
      ...item,
      question: questionName,
      taskId,
      validationInput: inputPath,
      validationReport: reportPath,
      provenancePath: fs.existsSync(provenancePath) ? provenancePath : '',
      ...(result ? { status: result.status, checks: result.checks || [] } : {}),
    };
  });
  if (!auditedCases.length && Array.isArray(report.results)) {
    auditedCases.push(...report.results.map(item => ({
      ...item,
      question: questionName,
      taskId,
      validationInput: inputPath,
      validationReport: reportPath,
      provenancePath: fs.existsSync(provenancePath) ? provenancePath : '',
    })));
  }
  report.validationAudit = auditValidationCases(auditedCases.filter(item => item && typeof item.type === 'string'
    && !['file_exists', 'workbook_structure', 'workbook_contract'].includes(item.type)));
  report.validationLevel = report.validationAudit.highestLevel;
  report.independentValidationStatus = report.validationAudit.status;
  report.caseExecutionStatus = report.status || 'UNKNOWN';
  report.executionStatus = report.caseExecutionStatus;
  report.validationStatus = report.validationAudit.status;
  report.authoritativeStatus = report.validationAudit.status;
  // There is exactly one validation authority.  Raw case execution is kept in
  // caseExecutionStatus; the summary and the quality gate read this status.
  report.status = report.validationAudit.status;
  report.statusAuthority = 'validationAudit.status';
  report.process = processReceipt(run);
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n', 'utf8');
  postRunChangedFiles.push(reportPath);
  return {
    question: path.basename(questionDir),
    status: report.status || 'UNKNOWN',
    executionStatus: report.caseExecutionStatus || 'UNKNOWN',
    caseExecutionStatus: report.caseExecutionStatus || 'UNKNOWN',
    validationStatus: report.validationStatus || report.status || 'UNKNOWN',
    reportPath,
    postRunChangedFiles,
    verifiedCaseCount: report.verifiedCaseCount || 0,
    executedCaseCount: report.executedCaseCount || 0,
    declaredCaseCount: report.declaredCaseCount || report.summary?.total || 0,
    passedCaseCount: report.passedCaseCount || report.summary?.pass || 0,
    mathematicalCaseCount: auditCases.filter(item => item && typeof item.type === 'string'
      && !['file_exists', 'workbook_structure', 'workbook_contract'].includes(item.type)).length,
    structuralCaseCount: auditCases.filter(item => item && ['file_exists', 'workbook_structure', 'workbook_contract'].includes(item.type)).length,
    failedCaseCount: report.failedCaseCount || report.summary?.fail || 0,
    notExecutedCaseCount: report.notExecutedCaseCount || 0,
    validationLevel: report.validationLevel,
    independentValidationStatus: report.independentValidationStatus,
    validationAuthority: 'validation-audit',
    summary: report.summary || {},
    stderr: run.stderr.slice(0, 400),
    process: processReceipt(run),
  };
}

function figurePathKey(file) {
  const absolute = path.resolve(file);
  return process.platform === 'win32' ? absolute.toLowerCase() : absolute;
}

async function inspectPlotUsage(questionDir, includedFigures = new Set()) {
  const scripts = [];
  const walk = dir => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile() && entry.name.endsWith('.py')) scripts.push(full);
    }
  };
  if (fs.existsSync(questionDir)) walk(questionDir);
  let usesCommonPlotHelper = false;
  for (const file of scripts) {
    let text = '';
    try { text = fs.readFileSync(file, 'utf8'); } catch {}
    if (/from\s+_common\s+import|import\s+_common/.test(text)) usesCommonPlotHelper = true;
  }
  const figureDir = path.join(questionDir, '图片');
  const figures = fs.existsSync(figureDir) && fs.lstatSync(figureDir).isDirectory()
    ? fs.readdirSync(figureDir, { withFileTypes: true }).filter(x => x.isFile() && /\.(png|jpg|jpeg|svg|pdf)$/i.test(x.name))
    : [];
  const distinct = new Set();
  for (const { name } of figures) {
    const file = path.join(figureDir, name);
    if (!includedFigures.has(figurePathKey(file)) || /流程图|flow[-_ ]?chart/i.test(name)) continue;
    try {
      const { data, info } = await require('sharp')(file).flatten({ background: 'white' })
        .resize(512, 512, { fit: 'inside', withoutEnlargement: true }).raw().toBuffer({ resolveWithObject: true });
      if (!data.some((byte, i) => byte !== data[i % info.channels])) continue;
      distinct.add(crypto.createHash('sha256').update(data).digest('hex'));
    } catch {} // Unreadable images cannot satisfy the paper requirement.
  }
  return {
    question: path.basename(questionDir), usesCommonPlotHelper, scriptCount: scripts.length,
    figureCount: figures.length, includedDistinctCount: distinct.size,
  };
}

async function runPaperValidation(workDir, context, includedFigures) {
  const inputCandidates = [path.join(workDir, '论文', 'paper-consistency-input.json'), path.join(workDir, '论文', '论文一致性输入.json')];
  const inputPath = inputCandidates.find(x => fs.existsSync(x));
  const reportPath = path.join(workDir, '论文', 'paper-consistency-report.json');
  fs.mkdirSync(path.dirname(reportPath), { recursive: true });
  if (!inputPath) {
    const report = { schemaVersion: 'modeling-v3.paper-report.1', status: 'UNKNOWN', errors: ['paper-consistency-input.json 缺失，未执行论文数值一致性验证'] };
    fs.writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n', 'utf8');
    return { status: 'UNKNOWN', reportPath, reason: report.errors[0] };
  }
  try {
    const payload = JSON.parse(fs.readFileSync(inputPath, 'utf8'));
    if (payload.workspace && path.resolve(payload.workspace) !== path.resolve(workDir)) {
      payload.workspace = workDir;
      fs.writeFileSync(inputPath, JSON.stringify(payload, null, 2) + '\n', 'utf8');
    }
  } catch {}
  const script = ensureToolScript(workDir, 'paper_consistency.py');
  fs.rmSync(reportPath, { force: true });
  const run = await runPython(context.pythonExe, script, ['--input', inputPath, '--output', reportPath], context.env);
  let report;
  try {
    report = parseSubprocessJsonReport(run, reportPath, 'PAPER_VALIDATOR');
  } catch (error) {
    report = { schemaVersion: 'modeling-v3.paper-report.1', status: 'UNKNOWN', checks: [], errors: [String(error.message || error)] };
  }
  report.process = processReceipt(run);
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n', 'utf8');
  for (const check of report.results || []) {
    if (check.status === 'PASS' && check.id?.startsWith('included_figure:') && typeof check.details === 'string') {
      includedFigures.add(figurePathKey(check.details));
    }
  }
  return { status: report.status || 'UNKNOWN', reportPath, texSourceBytes: report.texSourceBytes,
    executedCaseCount: report.executedCaseCount || 0, verifiedCaseCount: report.verifiedCaseCount || 0, coverage: report.coverage || 0, errors: report.errors || [], stderr: run.stderr.slice(0, 400), process: processReceipt(run) };
}

function aggregateStatuses(statuses) {
  const list = (Array.isArray(statuses) ? statuses : []).filter(status => status && status !== 'NOT_APPLICABLE');
  if (!list.length) return 'UNKNOWN';
  if (list.includes('FAIL')) return 'FAIL';
  if (list.includes('REVIEW_REQUIRED')) return 'REVIEW_REQUIRED';
  if (list.includes('UNKNOWN')) return 'UNKNOWN';
  return list.every(status => status === 'PASS') ? 'PASS' : 'UNKNOWN';
}

async function runModelingPostRun(workDir, pythonEnv, options = {}) {
  const finalizing = options.finalize !== false;
  const context = pythonContext(pythonEnv);
  const taskId = path.basename(workDir);
  const receiptSnapshots = capturePostRunValidationArtifacts(workDir);
  const questionFirstPass = assessQuestionFirstPass(workDir);
  initializeTaskLifecycle(workDir, { taskId });
  const dirs = questionDirs(workDir);
  const questions = [];
  for (const dir of dirs) questions.push(await runQuestionValidation(workDir, dir, context));
  const postRunChangedFiles = new Set();
  for (const item of questions) {
    for (const file of item.postRunChangedFiles || []) postRunChangedFiles.add(file);
    delete item.postRunChangedFiles;
  }
  const receiptFinalizations = sealPostRunValidationArtifacts(workDir, receiptSnapshots, postRunChangedFiles);
  const validationStatus = aggregateStatuses(questions.map(x => x.status));
  const validationExecutionStatus = aggregateStatuses(questions.map(x => x.executionStatus));
  const validation = {
    declaredCaseCount: questions.reduce((n,q) => n + (q.declaredCaseCount || 0), 0),
    verifiedCaseCount: questions.reduce((n,q) => n + (q.verifiedCaseCount || 0), 0),
    executedCaseCount: questions.reduce((n,q) => n + (q.executedCaseCount || 0), 0),
    passedCaseCount: questions.reduce((n,q) => n + (q.passedCaseCount || 0), 0),
    mathematicalCaseCount: questions.reduce((n,q) => n + (q.mathematicalCaseCount || 0), 0),
    structuralCaseCount: questions.reduce((n,q) => n + (q.structuralCaseCount || 0), 0),
    failedCaseCount: questions.reduce((n,q) => n + (q.failedCaseCount || 0), 0),
    notExecutedCaseCount: questions.reduce((n,q) => n + (q.notExecutedCaseCount || 0), 0),
    schemaVersion: 'modeling-v3.validation-summary.2',
    authority: 'validation-audit',
    statusAuthority: 'validationAudit.status',
    status: validationStatus,
    validationStatus,
    scientificValidationStatus: validationStatus,
    executionStatus: validationExecutionStatus,
    caseExecutionStatus: validationExecutionStatus,
    highestValidationLevel: ['V4','V3','V2','V1','V0'].find(level => questions.some(q => q.validationLevel === level)) || 'UNKNOWN',
    independentValidationStatus: validationStatus,
    questions,
    receiptFinalizations,
    firstPassCoverage: {
      status: questionFirstPass.status,
      expectedQuestionCount: questionFirstPass.expectedQuestionCount,
      questions: questionFirstPass.questions,
    },
  };
  const validationSummaryPath = path.join(workDir, '求解', 'validation-summary.json');
  fs.mkdirSync(path.dirname(validationSummaryPath), { recursive: true });
  fs.writeFileSync(validationSummaryPath, JSON.stringify(validation, null, 2) + '\n', 'utf8');
  const includedFigures = new Set();
  const paper = await runPaperValidation(workDir, context, includedFigures);
  const plotQuestions = [];
  for (const dir of dirs) plotQuestions.push(await inspectPlotUsage(dir, includedFigures));
  const engineInput = readEngineInputs(workDir, { taskId });
  let engineRuntime = null;
  if (engineInput.plan) {
    try {
      engineRuntime = await executeModelPlan(engineInput.plan, {
        workDir,
        taskId,
        pythonExe: context.pythonExe,
        timeoutMs: 180000,
        mergeLedger: true,
        persistOutputs: true,
      });
    } catch (error) {
      engineRuntime = {
        schemaVersion: 'modeling-v3.engine-invocation-ledger.1',
        status: 'FAILED',
        errors: [String(error?.message || error)],
      };
    }
  }
  const core = assessModelingCore(workDir);
  const currentSpec = buildProblemSpec(workDir, {
    taskId,
    modelPlanReport: core.modelPlan,
    questionValidation: validation.questions,
  });
  let originalSpec;
  try { originalSpec = JSON.parse(fs.readFileSync(path.join(workDir, '题目', 'problem-spec.json'), 'utf8')); } catch {}
  const countConflict = originalSpec?.questionCount != null && originalSpec.questionCount !== currentSpec.questionCount;
  const parameterRecords = core.modelPlan.dispatch.flatMap(item => item.assumptions?.parameters || []);
  const assumptionRecords = core.modelPlan.dispatch.flatMap(item => item.assumptions?.assumptions || []);
  const provenanceEnvelope = buildProvenanceEnvelope({
    taskId,
    problemSpec: currentSpec,
    modelPlan: core.modelPlan,
    parameters: parameterRecords,
    assumptions: assumptionRecords,
    solverVersion: 'parse-3.0.0-next-stage',
    validation,
    evidenceFiles: questions.map(x => x.reportPath),
  });
  writeProvenanceEnvelope(workDir, provenanceEnvelope);
  // No phase backfill: the post-run may only record the terminal state and
  // its evidence.  It cannot claim that UNDERSTAND/MODEL/SOLVE ran in-process.
  const qualityInputs = [validation.status, paper.status, currentSpec.summaryStatus, core.status];
  const prePaperQuality = aggregateStatuses(qualityInputs);
  const paperQuality = assessPaperQuality(workDir, {
    validationStatus: validation.status,
    validationLevel: validation.highestValidationLevel,
    qualityStatus: prePaperQuality,
    domainAudit: core.evaluationDomains,
    objectiveAudit: core.objectiveSemantics,
    benchmarkAudit: core.benchmarkReconciliation,
  });
  const generalCapabilities = assessGeneralCapabilities(workDir, {
    taskId: options.taskId, plotQuestions,
    ...(Object.prototype.hasOwnProperty.call(options, 'contractVersion')
      ? { contractVersion: options.contractVersion }
      : {}),
  });
  const generalCapabilityReportPath = writeGeneralCapabilityReport(workDir, generalCapabilities);
  const enforcedCapabilityStatus = generalCapabilities.enforced ? generalCapabilities.status : null;
  const qualityStatus = aggregateStatuses([
    ...qualityInputs,
    paperQuality.status,
    ...(enforcedCapabilityStatus ? [enforcedCapabilityStatus] : []),
  ]);
  const quality = {
    schemaVersion: 'modeling-v3.quality-report.2',
    executionStatus: finalizing ? 'completed' : 'running',
    executionState: finalizing ? 'COMPLETED' : 'RUNNING',
    statusDimensions: {
      executionStatus: finalizing ? 'COMPLETED' : 'RUNNING',
      qualityStatus,
      scientificValidationStatus: validation.status,
      completionStatus: finalizing
        ? (generalCapabilities.enforced ? generalCapabilities.completionStatus : 'COMPLETE')
        : 'NONE',
    },
    artifactGenerationStatus: fs.existsSync(path.join(workDir,'论文','论文.pdf')) ? 'PDF_EXISTS_NOT_CERTIFIED' : 'UNKNOWN',
    pythonExecutionStatus: 'UNKNOWN', // validator exit is not a solver execution receipt
    mathematicalValidation: validation,
    paperConsistency: paper,
    paperQuality,
    generalCapabilities: {
      status: generalCapabilities.status,
      gateStatus: generalCapabilities.gateStatus,
      enforced: generalCapabilities.enforced,
      contractVersion: generalCapabilities.contractVersion,
      path: '求解/general-capability-report.json',
      findings: generalCapabilities.findings,
      completionEligible: generalCapabilities.completionEligible,
      repairableGaps: generalCapabilities.repairableGaps,
      humanReviewGaps: generalCapabilities.humanReviewGaps,
      inputBlockedGaps: generalCapabilities.inputBlockedGaps,
      firstPassCoverage: {
        status: questionFirstPass.status,
        expectedQuestionCount: questionFirstPass.expectedQuestionCount,
        pendingQuestions: questionFirstPass.pendingQuestions.map(item => item.question),
      },
    },
    engineRuntime: engineRuntime
      ? {
        status: engineRuntime.status,
        ledgerPath: engineRuntime.ledgerPath || null,
        inputErrors: engineInput.errors,
        evidenceStatus: engineRuntime.evidenceStatus || 'UNKNOWN',
      }
      : {
        status: 'NOT_APPLICABLE',
        ledgerPath: null,
        inputErrors: engineInput.errors,
        evidenceStatus: 'NOT_APPLICABLE',
      },
    problemSpec: { status: countConflict ? 'FAIL' : currentSpec.summaryStatus, originalCount: originalSpec?.questionCount, detectedCount: currentSpec.questionCount, unresolved: currentSpec.unresolved },
    provenance: { status: provenanceEnvelope.status, missing: provenanceEnvelope.missing, envelopePath: '求解/provenance-envelope.json' },
    modelingCore: core,
    scientificConclusionStatus: 'REVIEW_REQUIRED',
    status: qualityStatus,
    qualityStatus,
    scientificValidationStatus: validation.status,
  };
  fs.writeFileSync(path.join(workDir, '求解', 'quality-report.json'), JSON.stringify(quality, null, 2) + '\n', 'utf8');
  const lifecycleOptions = {
    checkStatuses: [quality.status],
    scientificValidationStatus: validation.status,
    executionStatus: finalizing ? 'COMPLETED' : 'RUNNING',
    completionStatus: generalCapabilities.enforced
      ? generalCapabilities.completionStatus
      : 'COMPLETE',
    incompleteReasons: generalCapabilities.enforced
      ? [
        ...generalCapabilities.repairableGaps.map(item => item.capabilityId + ':' + (item.reason || item.status)),
        ...generalCapabilities.inputBlockedGaps.map(item => item.capabilityId + ':USER_INPUT_REQUIRED'),
        ...generalCapabilities.humanReviewGaps.map(item => item.capabilityId + ':' + (item.reason || item.status)),
      ]
      : [],
    evidence: {
      problemSpec: quality.problemSpec.status,
      modelPlan: core.status,
      mathematics: validation.status,
      paper: paper.status,
      paperQuality: paperQuality.status,
      generalCapabilities: generalCapabilities.status,
      scientificConclusion: 'REVIEW_REQUIRED',
    },
    executionEvidence: {
      status: 'COMPLETED',
      postRunCompleted: true,
      questionExecutionStatuses: Object.fromEntries(questions.map(item => [item.question, item.executionStatus])),
    },
    qualityEvidence: {
      status: quality.status,
      completionStatus: quality.statusDimensions.completionStatus,
      completionEligible: generalCapabilities.completionEligible,
      repairableGaps: generalCapabilities.repairableGaps,
      problemSpec: quality.problemSpec.status,
      modelPlan: core.status,
      paper: paper.status,
      paperQuality: paperQuality.status,
      generalCapabilities: generalCapabilities.gateStatus,
      path: '求解/quality-report.json',
    },
    scientificValidationEvidence: {
      status: validation.status,
      authority: 'validation-audit',
      highestLevel: validation.highestValidationLevel,
      path: '求解/validation-summary.json',
    },
  };
  let lifecycle;
  if (finalizing) {
    lifecycle = finalizeWorkspaceLifecycle(workDir, lifecycleOptions);
  } else {
    const existing = readTaskLifecycle(workDir) || createTaskLifecycle({ taskId });
    lifecycle = {
      ...existing,
      executionStatus: 'RUNNING',
      completionStatus: 'NONE',
      qualityStatus,
      scientificValidationStatus: validation.status,
      conclusionStatus: qualityStatus === 'FAIL' || validation.status === 'FAIL'
        ? 'FAIL'
        : 'REVIEW_REQUIRED',
      incompleteReasons: lifecycleOptions.incompleteReasons,
      qualityEvidence: lifecycleOptions.qualityEvidence,
      scientificValidationEvidence: lifecycleOptions.scientificValidationEvidence,
      updatedAt: new Date().toISOString(),
      finalStatus: 'UNKNOWN',
    };
    writeTaskLifecycle(workDir, lifecycle);
  }
  const statusReport = {
    schemaVersion: 'modeling-v3.status-report.1',
    taskId,
    generatedAt: new Date().toISOString(),
    executionStatus: lifecycle.executionStatus,
    completionEligible: generalCapabilities.enforced
      ? generalCapabilities.completionEligible
      : null,
    repairableGaps: generalCapabilities.enforced
      ? generalCapabilities.repairableGaps
      : [],
    inputBlockedGaps: generalCapabilities.enforced ? generalCapabilities.inputBlockedGaps : [],
    firstPassCoverage: {
      status: questionFirstPass.status,
      expectedQuestionCount: questionFirstPass.expectedQuestionCount,
      complete: questionFirstPass.complete,
      questions: questionFirstPass.questions,
    },
    qualityStatus: lifecycle.qualityStatus,
    scientificValidationStatus: lifecycle.scientificValidationStatus,
    completionStatus: lifecycle.completionStatus,
    finalStatus: lifecycle.finalStatus,
    conclusionStatus: lifecycle.conclusionStatus,
    authority: {
      execution: 'lifecycle.executionStatus',
      quality: 'lifecycle.qualityStatus',
      scientificValidation: 'validation-summary.json (validation-audit)',
    },
    evidence: {
      lifecycle: '求解/task-lifecycle.json',
      quality: '求解/quality-report.json',
      validation: '求解/validation-summary.json',
      paperQuality: '论文/paper-quality-report.json',
      generalCapabilities: '求解/general-capability-report.json',
      metricContract: '求解/metric-contract-report.json',
      engineRuntime: '求解/引擎调用记录.json',
    },
    scope: 'Execution completion, quality and scientific validation are independent dimensions; no dimension overwrites another.',
  };
  if (finalizing) {
    fs.writeFileSync(path.join(workDir, '求解', 'status-report.json'), JSON.stringify(statusReport, null, 2) + '\n', 'utf8');
  } else {
    try { fs.rmSync(path.join(workDir, '求解', 'status-report.json'), { force: true }); } catch {}
  }
  const receipts = generalCapabilities.capabilities.find(item => item.id === 'solver_receipt').evidence.questions;
  for (const question of currentSpec.questions) {
    const directory = questionFirstPass.questions.find(item => item.question === question.id)?.questionDirectory || question.id;
    const receipt = receipts.find(item => item.question === directory);
    if (receipt?.status === 'PASS' || receipt?.reason === 'ANALYTIC_METHOD_NO_EXECUTABLE_SOLVER_REQUIRED') {
      question.solutionStatus = 'PASS';
    } else if (receipt?.status === 'FAIL') {
      question.solutionStatus = 'FAIL';
    }
  }
  Object.assign(currentSpec.lifecycle, { phase: lifecycle.phase, executionStatus: lifecycle.executionStatus, qualityStatus: lifecycle.qualityStatus });
  try { writeProblemSpec(workDir, currentSpec); }
  catch (error) { console.warn('[postRun] ProblemSpec 回写失败:', error.message); }
  return {
    validation,
    paper,
    paperQuality,
    problemSpec: currentSpec,
    generalCapabilities,
    generalCapabilityReportPath,
    questionFirstPass,
    quality,
    modelingCore: core,
    lifecycle,
    statusReport,
    provenance: provenanceEnvelope,
    engineRuntime,
    plotUsage: { schemaVersion: 'modeling-v3.plot-usage.1', questions: plotQuestions },
  };
}

// Persist the runner's final decision after independent validation has finished.
function recordTerminalDecision(workDir, evidence, states, reason) {
  const { quality, statusReport } = evidence;
  evidence.lifecycle = finalizeWorkspaceLifecycle(workDir, {
    ...evidence.lifecycle, ...states, reason,
    executionEvidence: { ...evidence.lifecycle.executionEvidence, status: states.executionStatus },
    qualityEvidence: { ...evidence.lifecycle.qualityEvidence, completionStatus: states.completionStatus, completionEligible: false },
  });
  if (states.executionStatus === 'WAITING_MATERIAL' && evidence.problemSpec) {
    Object.assign(evidence.problemSpec.lifecycle, { phase: evidence.lifecycle.phase, executionStatus: states.executionStatus });
    writeProblemSpec(workDir, evidence.problemSpec);
  }
  Object.assign(statusReport, states, { completionEligible: false, completionReason: reason, finalStatus: evidence.lifecycle.finalStatus });
  Object.assign(quality.statusDimensions, states);
  quality.executionStatus = states.executionStatus.toLowerCase();
  quality.executionState = states.executionStatus;
  for (const [name, value] of [['status-report', statusReport], ['quality-report', quality]]) {
    fs.writeFileSync(path.join(workDir, '求解', name + '.json'), JSON.stringify(value, null, 2) + '\n', 'utf8');
  }
}

function recordMaterialPause(workDir, evidence) {
  recordTerminalDecision(workDir, evidence, {
    executionStatus: 'WAITING_MATERIAL', completionStatus: 'NEEDS_MATERIAL',
  }, 'waiting_material');
}

function recordReviewHandoff(workDir, evidence) {
  recordTerminalDecision(workDir, evidence, {
    executionStatus: 'COMPLETED', completionStatus: 'PARTIAL',
  }, 'HUMAN_REVIEW_AFTER_BEST_EFFORT');
}

module.exports = {
  runModelingPostRun,
  recordMaterialPause,
  recordReviewHandoff,
  questionDirs,
  inspectPlotUsage,
  parseSubprocessJsonReport,
  capturePostRunValidationArtifacts,
  sealPostRunValidationArtifacts,
};

