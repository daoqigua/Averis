'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const CATEGORY_KEYS = Object.freeze([
  'immutableInputs',
  'userAttachments',
  'intermediateArtifacts',
  'finalDeliverables',
  'runtimeTemp',
  'cache',
  'sourceCode',
  'other',
]);

const RUNTIME_BASENAMES = new Set([
  'problem-spec.json',
  'task-lifecycle.json',
  'quality-report.json',
  'provenance-envelope.json',
  'metric-contract-report.json',
  '引擎调用记录.json',
  'validation-summary.json',
  'validation-generated-input.json',
  '数据摘要.txt',
  '建模产物清单.json',
  'task-provenance.json',
]);

const CACHE_SEGMENTS = new Set([
  '__pycache__',
  '.parse-modeling-tools',
  '.parse-engine-runtime',
]);

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function listFiles(root) {
  const out = [];
  function walk(dir) {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith('.')) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else out.push({ relativePath: path.relative(root, full).replace(/\\/g, '/'), bytes: fs.statSync(full).size, sha256: sha256(full) });
    }
  }
  walk(root);
  return out.sort((a, b) => a.relativePath.localeCompare(b.relativePath, 'zh-CN'));
}

function normalizeRelative(relativePath) {
  return String(relativePath || '').replace(/\\/g, '/').replace(/^\.\//, '');
}

function hasCacheSegment(relativePath) {
  return normalizeRelative(relativePath).split('/').some(part => CACHE_SEGMENTS.has(part));
}

function basename(relativePath) {
  const parts = normalizeRelative(relativePath).split('/');
  return parts[parts.length - 1] || '';
}

function isRuntimeGenerated(relativePath) {
  const relative = normalizeRelative(relativePath);
  const name = basename(relative);
  if (RUNTIME_BASENAMES.has(name)) return true;
  if (name.startsWith('.parse-')) return true;
  if (/^validation-(?:input|report)\.json$/i.test(name)) return false;
  return false;
}

function isImmutableInput(relativePath) {
  const relative = normalizeRelative(relativePath);
  if (!relative) return false;
  if (hasCacheSegment(relative)) return false;
  if (isRuntimeGenerated(relative)) return false;
  if (relative.startsWith('题目/')) return true;
  if (relative.startsWith('数据/')) return true;
  return false;
}

function classifyArtifact(relativePath) {
  const relative = normalizeRelative(relativePath);
  const name = basename(relative);
  if (hasCacheSegment(relative) || /\.(pyc|pyo)$/i.test(name)) return 'cache';
  if (isRuntimeGenerated(relative)) return 'runtimeTemp';
  if (relative.startsWith('题目/')) return 'immutableInputs';
  if (relative.startsWith('数据/')) return 'userAttachments';
  if (relative.startsWith('论文/')) return 'finalDeliverables';
  if (relative.startsWith('求解/')) {
    if (/\/图片\//.test(relative) || /\.(png|jpg|jpeg|svg|pdf)$/i.test(name)) return 'intermediateArtifacts';
    if (/\/结果\//.test(relative) && /^result.*\.(xlsx|xls|csv)$/i.test(name)) return 'finalDeliverables';
    if (/\.(py|r|m|jl|js)$/i.test(name)) return 'sourceCode';
    return 'intermediateArtifacts';
  }
  return 'other';
}

function buildArtifactCategories(files) {
  const categories = Object.fromEntries(CATEGORY_KEYS.map(key => [key, []]));
  for (const file of Array.isArray(files) ? files : []) {
    const category = classifyArtifact(file.relativePath);
    categories[category].push(file.relativePath);
  }
  for (const key of CATEGORY_KEYS) categories[key].sort((a, b) => a.localeCompare(b, 'zh-CN'));
  return categories;
}

function hashMapFor(files, relativePaths) {
  const wanted = new Set(relativePaths);
  return Object.fromEntries(
    (Array.isArray(files) ? files : [])
      .filter(file => wanted.has(file.relativePath))
      .map(file => [file.relativePath, file.sha256]),
  );
}

function validateInputHashes(record, files) {
  const current = new Map((Array.isArray(files) ? files : []).map(file => [file.relativePath, file.sha256]));
  const mismatches = [];
  const missing = [];
  for (const [relativePath, expected] of Object.entries(record?.inputHashes || {})) {
    if (!current.has(relativePath)) missing.push(relativePath);
    else if (current.get(relativePath) !== expected) mismatches.push(relativePath);
  }
  return {
    status: missing.length || mismatches.length ? 'FAIL' : 'PASS',
    inputCount: Object.keys(record?.inputHashes || {}).length,
    mismatches,
    missing,
    scope: 'Only immutable inputs are compared. Runtime JSON and generated evidence are excluded by category.',
  };
}

function readProvenance(workDir) {
  const file = path.join(workDir, '求解', 'task-provenance.json');
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

function startAttempt(workDir, data) {
  const previous = readProvenance(workDir);
  const file = path.join(workDir, '求解', 'task-provenance.json');
  const files = Array.isArray(data.files) ? data.files : listFiles(workDir);
  const immutableInputs = files
    .filter(item => isImmutableInput(item.relativePath))
    .map(item => item.relativePath);
  const inputFiles = Array.isArray(data.inputFiles)
    ? data.inputFiles.map(normalizeRelative).filter(isImmutableInput)
    : immutableInputs;
  const runtimeEvidence = files
    .filter(item => !isImmutableInput(item.relativePath))
    .map(item => ({ relativePath: item.relativePath, sha256: item.sha256, category: classifyArtifact(item.relativePath) }));
  const record = {
    schemaVersion: 'modeling-v3.task-provenance.2',
    taskId: data.taskId || '',
    attemptId: data.attemptId || data.taskId || '',
    sourceTaskId: previous?.taskId || null,
    sourceAttemptId: previous?.attemptId || null,
    mode: data.resumeSessionId ? 'resume' : (previous ? 'rerun' : 'new'),
    startedAt: new Date().toISOString(),
    inputFiles,
    inputHashes: hashMapFor(files, inputFiles),
    inputFileCount: inputFiles.length,
    runtimeEvidence,
    artifactCategories: buildArtifactCategories(files),
    codeHashes: data.codeHashes || {},
    parameterHash: data.parameterHash || null,
    reusedFiles: [],
    status: 'running',
  };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(record, null, 2) + '\n', 'utf8');
  return record;
}

function finishAttempt(workDir, patch = {}) {
  const current = readProvenance(workDir) || {};
  const files = listFiles(workDir).filter(x => x.relativePath !== '求解/task-provenance.json');
  const artifactCategories = buildArtifactCategories(files);
  const record = {
    ...current,
    ...patch,
    finishedAt: new Date().toISOString(),
    files,
    artifactCategories,
    inputHashValidation: validateInputHashes(current, files),
    status: patch.status || current.status || 'completed',
  };
  fs.writeFileSync(path.join(workDir, '求解', 'task-provenance.json'), JSON.stringify(record, null, 2) + '\n', 'utf8');
  return record;
}

module.exports = {
  CATEGORY_KEYS,
  sha256,
  listFiles,
  normalizeRelative,
  isImmutableInput,
  classifyArtifact,
  buildArtifactCategories,
  validateInputHashes,
  readProvenance,
  startAttempt,
  finishAttempt,
};
