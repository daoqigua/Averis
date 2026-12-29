'use strict';

const fs = require('node:fs');
const path = require('node:path');

const SCHEMA_VERSION = 'modeling-v3.question-first-pass.1';
const STATE_FILE = 'question-first-pass.json';
const FIRST_PASS_STATUSES = new Set([
  'PENDING',
  'FIRST_PASS_PASS',
  'FIRST_PASS_FAIL',
  'FIRST_PASS_ANALYTIC',
  'FIRST_PASS_UNKNOWN',
]);
const CHINESE_QUESTION_NUMBERS = new Map([
  ['一', 1], ['二', 2], ['三', 3], ['四', 4], ['五', 5],
  ['六', 6], ['七', 7], ['八', 8], ['九', 9], ['十', 10],
  ['十一', 11], ['十二', 12], ['十三', 13], ['十四', 14], ['十五', 15],
  ['十六', 16], ['十七', 17], ['十八', 18], ['十九', 19], ['二十', 20],
]);

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); }
  catch { return null; }
}

function solverExitCode(manifest) {
  const value = manifest?.solver?.exitCode ?? manifest?.exitCode;
  if (value === null || value === undefined) return null;
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  if (typeof value === 'string' && !value.trim()) return null;
  const exitCode = Number(value);
  return Number.isInteger(exitCode) ? exitCode : null;
}

function runManifestTimingIssue(manifest) {
  if (manifest?.schemaVersion !== 'modeling-v3.run-manifest.1') return null;
  if (typeof manifest.startedAt !== 'string' || !manifest.startedAt.trim()
    || typeof manifest.finishedAt !== 'string' || !manifest.finishedAt.trim()) {
    return 'RUN_MANIFEST_TIME_MISSING';
  }
  const hasTimezoneAndMilliseconds = value => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}(?:Z|[+-]\d{2}:\d{2})$/.test(value);
  if (!hasTimezoneAndMilliseconds(manifest.startedAt) || !hasTimezoneAndMilliseconds(manifest.finishedAt)) {
    return 'RUN_MANIFEST_TIME_INVALID';
  }
  const startedAt = Date.parse(manifest.startedAt);
  const finishedAt = Date.parse(manifest.finishedAt);
  if (!Number.isFinite(startedAt) || !Number.isFinite(finishedAt)) return 'RUN_MANIFEST_TIME_INVALID';
  if (finishedAt < startedAt) return 'RUN_MANIFEST_TIME_ORDER_INVALID';
  return null;
}

function missingInputIsDescribed(item) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return false;
  const description = String(item.description || item.name || item.material || '').trim();
  const source = String(item.source || item.neededSource || item.sourceReference || '').trim();
  const impact = String(item.impact || item.blockingEffect || '').trim();
  const sourceType = String(item.sourceType || '').trim().toLowerCase();
  const acquisitionStatus = String(item.acquisitionStatus || '').trim().toUpperCase();
  const userMaterial = ['required_attachment', 'user_specific'].includes(sourceType)
    && ['ATTACHMENT_MISSING', 'USER_INPUT_REQUIRED'].includes(acquisitionStatus);
  const publicSource = sourceType === 'public_source'
    && ['RESEARCH_REQUIRED', 'PUBLIC_SOURCE_FOUND', 'PUBLIC_SOURCE_UNAVAILABLE', 'NETWORK_DISABLED', 'SEARCH_TOOL_UNAVAILABLE'].includes(acquisitionStatus);
  return Boolean(description && source && impact && (userMaterial || publicSource));
}

function publicSearchIsRecorded(item) {
  if (String(item?.sourceType || '').toLowerCase() !== 'public_source') return true;
  const status = String(item?.acquisitionStatus || '').toUpperCase();
  if (status === 'NETWORK_DISABLED') return true;
  const attempt = item?.searchAttempt;
  if (!attempt || typeof attempt !== 'object') return false;
  if (status === 'SEARCH_TOOL_UNAVAILABLE') return Boolean(String(attempt.unavailableReason || '').trim());
  const queryPresent = (Array.isArray(attempt.queries) && attempt.queries.some(value => String(value || '').trim()))
    || Boolean(String(attempt.query || '').trim());
  const datePresent = Boolean(String(attempt.checkedAt || '').trim());
  return ['PUBLIC_SOURCE_FOUND', 'PUBLIC_SOURCE_UNAVAILABLE'].includes(status)
    && queryPresent
    && datePresent
    && Array.isArray(attempt.results);
}

function questionDirectoryOrder(name) {
  const match = String(name || '').match(/^问题([一二三四五六七八九十]+|\d+)$/);
  if (match) return /^\d+$/.test(match[1]) ? Number(match[1]) : CHINESE_QUESTION_NUMBERS.get(match[1]) || Number.MAX_SAFE_INTEGER;
  const customId = String(name || '').match(/^q(?:uestion)?[-_\s]*(\d+)$/i);
  return customId ? Number(customId[1]) : Number.MAX_SAFE_INTEGER;
}

function existingQuestionDirectories(workDir) {
  const solveRoot = path.join(workDir, '求解');
  try {
    return fs.readdirSync(solveRoot, { withFileTypes: true })
      .filter(item => item.isDirectory() && /^问题[一二三四五六七八九十\d]+$/.test(item.name))
      .map(item => item.name)
      .sort((a, b) => questionDirectoryOrder(a) - questionDirectoryOrder(b));
  } catch {
    return [];
  }
}

function resolveQuestionDirectory(question, index, directories, declaredDirectory) {
  if (directories.includes(question)) return question;
  const questionOrder = questionDirectoryOrder(question);
  const declaredLabel = String(declaredDirectory || '').trim();
  const declaredOrder = questionDirectoryOrder(declaredLabel);
  const order = questionOrder !== Number.MAX_SAFE_INTEGER
    ? questionOrder
    : declaredOrder !== Number.MAX_SAFE_INTEGER
      ? declaredOrder
      : index;
  const problemDirectory = /^问题(?:[一二三四五六七八九十]+|\d+)$/.test(question);
  const preferred = declaredOrder === order
    ? declaredLabel
    : problemDirectory
      ? question
      : `问题${order}`;
  return directories.find(name => questionDirectoryOrder(name) === order) || preferred;
}

function appendQuestionEntries(target, questions, directories, declaredDirectories, startIndex = 0) {
  const seen = new Set(target.map(item => item.question));
  questions.forEach((question, offset) => {
    const label = String(question || '').trim();
    if (!label || seen.has(label)) return;
    const index = startIndex + offset + 1;
    target.push({
      question: label,
      questionDirectory: resolveQuestionDirectory(label, index, directories, declaredDirectories[index - 1]),
    });
    seen.add(label);
  });
  return target;
}

function sortQuestionEntries(entries) {
  return entries.slice().sort((left, right) => {
    const leftOrder = questionDirectoryOrder(left.questionDirectory);
    const rightOrder = questionDirectoryOrder(right.questionDirectory);
    return leftOrder === rightOrder ? 0 : leftOrder - rightOrder;
  });
}

function expectedQuestionEntries(workDir) {
  const spec = readJson(path.join(workDir, '题目', 'problem-spec.json'));
  const directories = existingQuestionDirectories(workDir);
  const specQuestions = Array.isArray(spec?.questions) ? spec.questions : [];
  const questionMarkers = Array.isArray(spec?.questionMarkers) ? spec.questionMarkers : [];
  const declaredDirectories = Array.isArray(spec?.questionDirectories)
    ? spec.questionDirectories.slice().sort((a, b) => questionDirectoryOrder(a) - questionDirectoryOrder(b))
    : [];
  const explicitLabelsByOrder = new Map();
  for (const item of [...questionMarkers, ...declaredDirectories]) {
    const label = String(item || '').trim();
    const order = questionDirectoryOrder(label);
    if (order !== Number.MAX_SAFE_INTEGER && !explicitLabelsByOrder.has(order)) explicitLabelsByOrder.set(order, label);
  }
  const declaredQuestionLabels = [...explicitLabelsByOrder.entries()]
    .sort(([left], [right]) => left - right)
    .map(([, label]) => label);
  const allQuestionLabelsByOrder = new Map(explicitLabelsByOrder);
  for (const directory of directories) {
    const order = questionDirectoryOrder(directory);
    if (!allQuestionLabelsByOrder.has(order)) allQuestionLabelsByOrder.set(order, directory);
  }
  const allQuestionLabels = [...allQuestionLabelsByOrder.entries()]
    .sort(([left], [right]) => left - right)
    .map(([, label]) => label);
  const additionalQuestionLabels = target => {
    const usedOrders = new Set(target.map(item => questionDirectoryOrder(item.questionDirectory))
      .filter(order => order !== Number.MAX_SAFE_INTEGER));
    const byOrder = new Map();
    for (const label of [...declaredQuestionLabels, ...directories]) {
      const order = questionDirectoryOrder(label);
      if (order !== Number.MAX_SAFE_INTEGER && !usedOrders.has(order) && !byOrder.has(order)) byOrder.set(order, label);
    }
    return [...byOrder.entries()].sort(([left], [right]) => left - right).map(([, label]) => label);
  };
  const plan = readJson(path.join(workDir, '求解', 'model-plan.json'));
  const modelQuestions = Array.isArray(plan?.models) ? plan.models.map(item => String(item?.question || '').trim()).filter(Boolean) : [];
  const entries = [];
  const declaredQuestions = [];
  specQuestions.forEach((item, position) => {
    const question = String(item?.id || '').trim();
    if (!question) return;
    const declaredIndex = Number(item?.index);
    const index = Number.isInteger(declaredIndex) && declaredIndex > 0 ? declaredIndex : position + 1;
    entries.push({
      question,
      questionDirectory: resolveQuestionDirectory(question, index, directories, declaredQuestionLabels[index - 1]),
    });
  });
  if (entries.length) {
    return sortQuestionEntries(appendQuestionEntries(entries, additionalQuestionLabels(entries), directories, declaredQuestionLabels, entries.length));
  }
  if (modelQuestions.length) {
    const uniqueModels = [...new Set(modelQuestions)];
    uniqueModels.forEach((question, index) => {
      entries.push({
        question,
        questionDirectory: resolveQuestionDirectory(question, index + 1, directories, declaredQuestionLabels[index]),
      });
    });
    appendQuestionEntries(entries, additionalQuestionLabels(entries), directories, declaredQuestionLabels, uniqueModels.length);
    return sortQuestionEntries(entries);
  }
  appendQuestionEntries(entries, allQuestionLabels, directories, declaredQuestionLabels);
  return sortQuestionEntries(entries);
}

function expectedQuestions(workDir) {
  return expectedQuestionEntries(workDir).map(item => item.question);
}

function safeQuestionDir(workDir, questionDirectory) {
  if (!questionDirectory || path.basename(questionDirectory) !== questionDirectory || /[\\/]/.test(questionDirectory)) return null;
  const root = path.resolve(workDir);
  const solveRoot = path.resolve(workDir, '求解');
  const candidate = path.resolve(solveRoot, questionDirectory);
  if (!candidate.startsWith(solveRoot + path.sep)) return null;
  try {
    const realRoot = fs.realpathSync(root);
    if (fs.existsSync(solveRoot) && !fs.realpathSync(solveRoot).startsWith(realRoot + path.sep)) return null;
    if (fs.existsSync(candidate) && (!fs.statSync(candidate).isDirectory()
      || !fs.realpathSync(candidate).startsWith(realRoot + path.sep))) return null;
    return candidate;
  } catch {
    return null;
  }
}

function recordMap(state) {
  const records = Array.isArray(state?.questions) ? state.questions : [];
  const map = new Map();
  for (const record of records) {
    const question = String(record?.question || '').trim();
    if (question && !map.has(question)) map.set(question, record);
  }
  return map;
}

function safeWorkspaceFile(workDir, relative) {
  if (!relative || path.isAbsolute(relative)) return null;
  const root = path.resolve(workDir);
  const file = path.resolve(root, relative);
  if (!file.startsWith(root + path.sep)) return null;
  try {
    if (fs.lstatSync(file).isSymbolicLink() || !fs.statSync(file).isFile()) return null;
    return fs.realpathSync(file).startsWith(fs.realpathSync(root) + path.sep) ? file : null;
  } catch {
    return null;
  }
}

function readQuestionReceipt(workDir, questionDir, question) {
  const relative = path.relative(workDir, path.join(questionDir, '结果', 'run-manifest.json'));
  const file = safeWorkspaceFile(workDir, relative);
  const receipt = file ? readJson(file) : null;
  const declaredQuestion = String(receipt?.question || '').trim();
  if (declaredQuestion && ![question, path.basename(questionDir)].includes(declaredQuestion)) return null;
  return receipt;
}

function currentAttemptContext(workDir) {
  const provenance = readJson(path.join(workDir, '求解', 'task-provenance.json'));
  if (!provenance || typeof provenance !== 'object' || Array.isArray(provenance)) return null;
  const startedAt = Date.parse(String(provenance.startedAt || ''));
  return {
    taskId: String(provenance.taskId || '').trim(),
    attemptId: String(provenance.attemptId || '').trim(),
    mode: String(provenance.mode || '').trim().toLowerCase(),
    startedAt: Number.isFinite(startedAt) ? startedAt : null,
  };
}

function receiptAttemptIssue(workDir, manifest) {
  const current = currentAttemptContext(workDir);
  if (!current) return null;
  const manifestTaskId = String(manifest?.taskId || '').trim();
  if (current.taskId && manifestTaskId && current.taskId !== manifestTaskId) {
    return 'RUN_MANIFEST_TASK_ID_MISMATCH';
  }
  // A resumed SDK session intentionally keeps its earlier question outputs.
  // A fresh or rerun attempt must execute each question again.  Without this
  // boundary, an untouched later-question receipt can close the new queue.
  if (current.mode === 'resume') return null;
  if (current.startedAt === null) return 'CURRENT_ATTEMPT_TIME_INVALID';
  if (manifest?.schemaVersion !== 'modeling-v3.run-manifest.1') return 'RUN_MANIFEST_ATTEMPT_UNKNOWN';
  const receiptStartedAt = Date.parse(String(manifest.startedAt || ''));
  if (!Number.isFinite(receiptStartedAt)) return 'RUN_MANIFEST_ATTEMPT_UNKNOWN';
  if (receiptStartedAt < current.startedAt) return 'STALE_RUN_MANIFEST';
  return null;
}

function outputFilesExist(workDir, manifest, question, questionDirectory, requireQuestionAssociation = false) {
  if (!Array.isArray(manifest?.outputs) || !manifest.outputs.length) return false;
  return manifest.outputs.every(item => {
    const relative = String(typeof item === 'string' ? item : item?.path || item?.file || item?.source || '')
      .replace(/\\/g, '/').replace(/^\.\//, '');
    const file = safeWorkspaceFile(workDir, relative);
    if (!file) return false;
    const questionRoot = path.resolve(workDir, '求解', questionDirectory) + path.sep;
    if (!requireQuestionAssociation || path.resolve(file).startsWith(questionRoot)) return true;
    const declaredQuestion = String(item?.question || item?.questionId || '').trim();
    return [question, questionDirectory].includes(declaredQuestion);
  });
}

function inferFirstPass(workDir, question, questionDirectory) {
  const questionDir = safeQuestionDir(workDir, questionDirectory);
  if (!questionDir) return { question, questionDirectory, firstPassStatus: 'PENDING', reason: 'QUESTION_PATH_INVALID' };
  const manifest = readQuestionReceipt(workDir, questionDir, question);
  const exitCode = solverExitCode(manifest);
  if (manifest && exitCode !== null && exitCode !== 0) {
    return { question, questionDirectory, firstPassStatus: 'FIRST_PASS_FAIL', reason: 'SOLVER_EXIT_NONZERO', inferred: true };
  }
  const timingIssue = runManifestTimingIssue(manifest);
  if (timingIssue) {
    return { question, questionDirectory, firstPassStatus: 'PENDING', reason: timingIssue, inferred: true };
  }
  const attemptIssue = receiptAttemptIssue(workDir, manifest);
  if (attemptIssue) {
    return { question, questionDirectory, firstPassStatus: 'PENDING', reason: attemptIssue, inferred: true };
  }
  if (manifest && exitCode === 0 && outputFilesExist(workDir, manifest, question, questionDirectory, true)) {
    return { question, questionDirectory, firstPassStatus: 'FIRST_PASS_PASS', reason: 'SOLVER_OUTPUTS_PRESENT', inferred: true };
  }
  return { question, questionDirectory, firstPassStatus: 'PENDING', reason: 'FIRST_PASS_RECORD_MISSING', inferred: true };
}

function validateRecord(workDir, question, questionDirectory, record) {
  const status = String(record?.firstPassStatus || '').trim().toUpperCase();
  if (!FIRST_PASS_STATUSES.has(status)) {
    return { question, questionDirectory, firstPassStatus: 'PENDING', reason: 'FIRST_PASS_STATUS_INVALID' };
  }
  if (status === 'PENDING') {
    const inferred = inferFirstPass(workDir, question, questionDirectory);
    return inferred.firstPassStatus === 'PENDING'
      ? { question, questionDirectory, firstPassStatus: status, reason: 'FIRST_PASS_PENDING' }
      : inferred;
  }

  const questionDir = safeQuestionDir(workDir, questionDirectory);
  if (!questionDir) return { question, questionDirectory, firstPassStatus: 'PENDING', reason: 'QUESTION_PATH_INVALID' };
  if (status === 'FIRST_PASS_PASS') {
    const manifest = readQuestionReceipt(workDir, questionDir, question);
    const timingIssue = runManifestTimingIssue(manifest);
    if (timingIssue) return { question, questionDirectory, firstPassStatus: 'PENDING', reason: timingIssue };
    const attemptIssue = receiptAttemptIssue(workDir, manifest);
    if (attemptIssue) return { question, questionDirectory, firstPassStatus: 'PENDING', reason: attemptIssue };
    const exitCode = solverExitCode(manifest);
    if (exitCode !== 0 || !outputFilesExist(workDir, manifest, question, questionDirectory, true)) {
      return { question, questionDirectory, firstPassStatus: 'PENDING', reason: 'FIRST_PASS_SUCCESS_RECEIPT_MISSING' };
    }
    return { question, questionDirectory, firstPassStatus: status, reason: 'SOLVER_OUTPUTS_PRESENT' };
  }
  if (status === 'FIRST_PASS_FAIL') {
    const error = String(record?.reason || record?.error || '').trim();
    const manifest = readQuestionReceipt(workDir, questionDir, question);
    const attemptIssue = receiptAttemptIssue(workDir, manifest);
    if (attemptIssue) return { question, questionDirectory, firstPassStatus: 'PENDING', reason: attemptIssue };
    const exitCode = solverExitCode(manifest);
    return error && exitCode !== null && exitCode !== 0
      ? { question, questionDirectory, firstPassStatus: status, reason: error }
      : { question, questionDirectory, firstPassStatus: 'PENDING', reason: 'FIRST_PASS_FAILURE_RECEIPT_MISSING' };
  }
  if (status === 'FIRST_PASS_ANALYTIC') {
    const plan = readJson(path.join(workDir, '求解', 'model-plan.json'));
    const analyticalModelDeclared = Array.isArray(plan?.models) && plan.models.some(item => (
      String(item?.question || '').trim() === question
      && String(item?.solutionMode || '').trim().toLowerCase() === 'analytical'
    ));
    if (!analyticalModelDeclared) {
      return { question, questionDirectory, firstPassStatus: 'PENDING', reason: 'ANALYTIC_MODE_NOT_DECLARED' };
    }
    const method = String(record?.analytic?.method || '').trim();
    const artifactPath = String(record?.analytic?.artifactPath || '').replace(/\\/g, '/').replace(/^\.\//, '');
    const questionRoot = path.resolve(workDir, '求解', questionDirectory);
    const artifact = artifactPath ? safeWorkspaceFile(workDir, artifactPath) : null;
    const resolvedArtifact = artifact ? path.resolve(artifact) : '';
    let artifactExists = false;
    try { artifactExists = Boolean(artifact && resolvedArtifact.startsWith(questionRoot + path.sep) && fs.statSync(artifact).size > 0); } catch {}
    if (!method || !artifactExists) {
      return { question, questionDirectory, firstPassStatus: 'PENDING', reason: 'ANALYTIC_DERIVATION_RECEIPT_MISSING' };
    }
    return {
      question,
      questionDirectory,
      firstPassStatus: status,
      reason: 'ANALYTIC_DERIVATION_RECORDED',
      analytic: { method, artifactPath },
    };
  }
  const missingInputs = Array.isArray(record?.missingInputs)
    ? record.missingInputs
    : [];
  if (!missingInputs.length || !missingInputs.every(missingInputIsDescribed)) {
    return { question, questionDirectory, firstPassStatus: 'PENDING', reason: 'UNKNOWN_REQUIRES_MISSING_INPUTS' };
  }
  if (missingInputs.some(item => !publicSearchIsRecorded(item))) {
    return { question, questionDirectory, firstPassStatus: 'PENDING', reason: 'PUBLIC_RESEARCH_REQUIRED' };
  }
  return { question, questionDirectory, firstPassStatus: status, reason: 'REQUIRED_INPUTS_MISSING', missingInputs };
}

function assessQuestionFirstPass(workDir) {
  const expected = expectedQuestionEntries(workDir);
  const candidateState = readJson(path.join(workDir, '求解', STATE_FILE));
  const state = candidateState?.schemaVersion === SCHEMA_VERSION ? candidateState : null;
  const records = recordMap(state);
  const questions = expected.map(item => {
    const record = records.get(item.question);
    return record
      ? validateRecord(workDir, item.question, item.questionDirectory, record)
      : inferFirstPass(workDir, item.question, item.questionDirectory);
  });
  const pending = questions.filter(item => item.firstPassStatus === 'PENDING');
  const complete = expected.length > 0 && pending.length === 0;
  return {
    schemaVersion: SCHEMA_VERSION,
    statePath: path.join(workDir, '求解', STATE_FILE),
    status: complete ? 'COMPLETE' : expected.length ? 'INCOMPLETE' : 'UNKNOWN',
    expectedQuestionCount: expected.length,
    complete,
    nextQuestion: pending[0]?.question || null,
    pendingQuestions: pending,
    questions,
    source: state?.schemaVersion === SCHEMA_VERSION ? 'state-and-receipts' : 'inferred-receipts',
  };
}

module.exports = {
  SCHEMA_VERSION,
  STATE_FILE,
  FIRST_PASS_STATUSES,
  expectedQuestions,
  expectedQuestionEntries,
  solverExitCode,
  runManifestTimingIssue,
  assessQuestionFirstPass,
};
