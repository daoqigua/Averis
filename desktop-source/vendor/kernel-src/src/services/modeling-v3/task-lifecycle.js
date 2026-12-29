'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const PHASES = Object.freeze([
  'INITIALIZED',
  'UNDERSTAND',
  'MODEL',
  'SOLVE',
  'VALIDATE',
  'REPORT',
  'FINALIZE',
  'COMPLETED',
  'FAILED',
  'STOPPED',
  'BLOCKED',
]);

const EXECUTION_STATUSES = Object.freeze([
  'PENDING',
  'RUNNING',
  'COMPLETED',
  'WAITING_MATERIAL',
  'FAILED',
  'CANCELLED',
]);

const QUALITY_STATUSES = Object.freeze([
  'PASS',
  'FAIL',
  'UNKNOWN',
  'REVIEW_REQUIRED',
]);

const COMPLETION_STATUSES = Object.freeze([
  'NONE',
  'INCOMPLETE',
  'NEEDS_MATERIAL',
  'PARTIAL',
  'COMPLETE',
]);

const TERMINAL_PHASES = new Set(['COMPLETED', 'FAILED', 'STOPPED', 'BLOCKED']);
const TRANSITIONS = Object.freeze({
  INITIALIZED: ['UNDERSTAND', 'FAILED', 'STOPPED'],
  UNDERSTAND: ['MODEL', 'FAILED', 'STOPPED', 'BLOCKED'],
  MODEL: ['SOLVE', 'FAILED', 'STOPPED', 'BLOCKED'],
  SOLVE: ['VALIDATE', 'FAILED', 'STOPPED'],
  VALIDATE: ['REPORT', 'FAILED', 'STOPPED', 'BLOCKED'],
  REPORT: ['FINALIZE', 'FAILED', 'STOPPED'],
  FINALIZE: ['COMPLETED', 'FAILED', 'STOPPED', 'BLOCKED'],
});

const SCHEMA_VERSION = 'modeling-v3.task-lifecycle.2';

function nowIso() {
  return new Date().toISOString();
}

function hashToken(value) {
  return crypto.createHash('sha256')
    .update(JSON.stringify(value == null ? null : value))
    .digest('hex')
    .slice(0, 24);
}

function createTaskLifecycle(options = {}) {
  const at = options.at || nowIso();
  return {
    schemaVersion: SCHEMA_VERSION,
    taskId: options.taskId || '',
    phase: 'INITIALIZED',
    executionStatus: 'PENDING',
    qualityStatus: 'UNKNOWN',
    scientificValidationStatus: 'UNKNOWN',
    // Compatibility field: never treat a quality PASS as a scientific PASS.
    conclusionStatus: 'UNKNOWN',
    completionStatus: 'NONE',
    attempt: 1,
    interrupted: false,
    resumable: false,
    interruptedAt: null,
    startedAt: at,
    updatedAt: at,
    transitions: [{ from: null, to: 'INITIALIZED', at, kind: 'create', reason: null }],
    executionEvidence: options.executionEvidence || null,
    qualityEvidence: options.qualityEvidence || null,
    scientificValidationEvidence: options.scientificValidationEvidence || null,
    evidence: options.evidence || null,
  };
}

function cloneLifecycle(state) {
  if (!state || typeof state !== 'object') return null;
  return {
    ...state,
    transitions: Array.isArray(state.transitions) ? state.transitions.slice() : [],
    attemptHistory: Array.isArray(state.attemptHistory) ? state.attemptHistory.slice() : [],
  };
}

function appendRecord(lifecycle, record) {
  lifecycle.transitions = Array.isArray(lifecycle.transitions) ? lifecycle.transitions : [];
  lifecycle.transitions.push(record);
}

function normalizeTaskLifecycle(state) {
  const lifecycle = cloneLifecycle(state);
  if (!lifecycle) return null;
  lifecycle.transitions = Array.isArray(lifecycle.transitions) ? lifecycle.transitions : [];
  lifecycle.attemptHistory = Array.isArray(lifecycle.attemptHistory) ? lifecycle.attemptHistory : [];
  if (!EXECUTION_STATUSES.includes(lifecycle.executionStatus)) lifecycle.executionStatus = 'UNKNOWN';
  if (!QUALITY_STATUSES.includes(lifecycle.qualityStatus)) lifecycle.qualityStatus = 'UNKNOWN';
  if (!QUALITY_STATUSES.includes(lifecycle.scientificValidationStatus)) lifecycle.scientificValidationStatus = 'UNKNOWN';
  if (!QUALITY_STATUSES.includes(lifecycle.conclusionStatus)) lifecycle.conclusionStatus = 'UNKNOWN';
  if (!COMPLETION_STATUSES.includes(lifecycle.completionStatus)) {
    lifecycle.completionStatus = lifecycle.executionStatus === 'COMPLETED' ? 'COMPLETE' : 'NONE';
  }
  if (!Number.isFinite(Number(lifecycle.attempt)) || Number(lifecycle.attempt) < 1) lifecycle.attempt = 1;
  lifecycle.interrupted = lifecycle.interrupted === true;
  lifecycle.resumable = lifecycle.resumable === true;
  if (lifecycle.schemaVersion !== SCHEMA_VERSION) {
    lifecycle.legacySchemaVersion = lifecycle.schemaVersion || 'unknown';
    lifecycle.legacyStatusConflict = lifecycle.schemaVersion === 'modeling-v3.task-lifecycle.1'
      && lifecycle.phase === 'FAILED'
      && lifecycle.qualityStatus === 'FAIL';
    lifecycle.schemaVersion = SCHEMA_VERSION;
  }
  if (lifecycle.scientificValidationStatus === 'UNKNOWN' && lifecycle.scientificValidationEvidence?.status) {
    lifecycle.scientificValidationStatus = lifecycle.scientificValidationEvidence.status;
  }
  lifecycle.finalStatus = computeFinalStatus(lifecycle);
  return lifecycle;
}

function transitionTask(state, nextPhase, options = {}) {
  const lifecycle = state && typeof state === 'object'
    ? cloneLifecycle(state)
    : createTaskLifecycle(options);
  if (!Array.isArray(lifecycle.transitions)) lifecycle.transitions = [];
  const from = lifecycle.phase || 'INITIALIZED';
  const allowed = TRANSITIONS[from] || [];
  if (!allowed.includes(nextPhase)) {
    throw new Error('INVALID_LIFECYCLE_TRANSITION: ' + from + ' -> ' + nextPhase);
  }
  const at = options.at || nowIso();
  lifecycle.phase = nextPhase;
  lifecycle.updatedAt = at;
  appendRecord(lifecycle, {
    from,
    to: nextPhase,
    at,
    kind: options.kind || 'phase',
    reason: options.reason || null,
  });
  if (nextPhase === 'FAILED') {
    lifecycle.executionStatus = 'FAILED';
    lifecycle.completionStatus = 'NONE';
  } else if (nextPhase === 'STOPPED') {
    lifecycle.executionStatus = 'CANCELLED';
    lifecycle.completionStatus = 'NONE';
  } else if (nextPhase === 'BLOCKED') {
    // A blocked run terminates execution but is explicitly partial.  It must
    // not silently claim that the scientific validation passed.
    lifecycle.executionStatus = 'COMPLETED';
    lifecycle.completionStatus = 'PARTIAL';
    lifecycle.qualityStatus = 'REVIEW_REQUIRED';
  } else if (nextPhase === 'COMPLETED') {
    lifecycle.executionStatus = 'COMPLETED';
    lifecycle.completionStatus = options.completionStatus || 'COMPLETE';
  } else {
    lifecycle.executionStatus = 'RUNNING';
    lifecycle.completionStatus = 'NONE';
  }
  return lifecycle;
}

function deriveQualityStatus(checkStatuses) {
  const statuses = (Array.isArray(checkStatuses) ? checkStatuses : [])
    .map(x => typeof x === 'string' ? x : x?.status)
    .filter(Boolean);
  if (statuses.includes('FAIL')) return 'FAIL';
  if (statuses.includes('REVIEW_REQUIRED')) return 'REVIEW_REQUIRED';
  if (statuses.length === 0 || statuses.includes('UNKNOWN')) return 'UNKNOWN';
  return statuses.every(x => x === 'PASS') ? 'PASS' : 'UNKNOWN';
}

function computeFinalStatus(input) {
  const execution = String(input?.executionStatus || 'PENDING');
  const quality = String(input?.qualityStatus || 'UNKNOWN');
  const scientific = String(input?.scientificValidationStatus || 'UNKNOWN');
  if (execution === 'FAILED' || execution === 'CANCELLED') return 'FAIL';
  if (quality === 'FAIL' || scientific === 'FAIL') return 'FAIL';
  if (quality === 'REVIEW_REQUIRED' || scientific === 'REVIEW_REQUIRED') return 'CONDITIONAL';
  if (execution === 'COMPLETED' && quality === 'PASS' && scientific === 'PASS') return 'PASS';
  if (execution === 'COMPLETED' && quality === 'PASS' && scientific === 'UNKNOWN') return 'UNKNOWN';
  if (execution === 'RUNNING' || execution === 'PENDING') return 'UNKNOWN';
  return 'UNKNOWN';
}

function finalConclusionStatus(qualityStatus, scientificValidationStatus) {
  if (qualityStatus === 'FAIL' || scientificValidationStatus === 'FAIL') return 'FAIL';
  return 'REVIEW_REQUIRED';
}

/**
 * Finalize a run without rewriting execution history.
 *
 * Quality and scientific-validation failures are recorded in their own
 * dimensions.  The execution dimension only becomes FAILED when the caller
 * provides explicit execution evidence (for example a crashed process), never
 * merely because a paper check failed.
 */
function finalizeTaskLifecycle(state, options = {}) {
  let lifecycle = normalizeTaskLifecycle(state) || createTaskLifecycle(options);
  const checkStatuses = options.checkStatuses || [];
  lifecycle.qualityStatus = options.qualityStatus || deriveQualityStatus(checkStatuses);
  lifecycle.scientificValidationStatus = options.scientificValidationStatus
    || deriveQualityStatus(options.validationCheckStatuses || []);
  const explicitExecution = options.executionStatus
    || options.executionEvidence?.status;
  if (EXECUTION_STATUSES.includes(explicitExecution)) {
    lifecycle.executionStatus = explicitExecution;
  } else if (lifecycle.legacyStatusConflict === true) {
    // Legacy schema-1 records used phase=FAILED for a quality failure.  A
    // replay must not inherit that conflation; only new explicit execution
    // evidence may mark execution as failed.
    lifecycle.executionStatus = 'COMPLETED';
  } else if (['PENDING', 'RUNNING', 'UNKNOWN'].includes(lifecycle.executionStatus)) {
    lifecycle.executionStatus = 'COMPLETED';
  }
  lifecycle.incompleteReasons = Array.isArray(options.incompleteReasons)
    ? options.incompleteReasons.slice()
    : (Array.isArray(lifecycle.incompleteReasons) ? lifecycle.incompleteReasons.slice() : []);
  lifecycle.completionStatus = options.completionStatus
    || (lifecycle.executionStatus === 'COMPLETED'
      ? (lifecycle.incompleteReasons.length ? 'PARTIAL' : 'COMPLETE')
      : 'NONE');
  lifecycle.conclusionStatus = finalConclusionStatus(lifecycle.qualityStatus, lifecycle.scientificValidationStatus);
  lifecycle.evidence = options.evidence || lifecycle.evidence || null;
  lifecycle.executionEvidence = options.executionEvidence || lifecycle.executionEvidence || null;
  lifecycle.qualityEvidence = options.qualityEvidence || lifecycle.qualityEvidence || null;
  lifecycle.scientificValidationEvidence = options.scientificValidationEvidence
    || lifecycle.scientificValidationEvidence
    || null;
  const at = options.at || nowIso();
  const target = lifecycle.executionStatus === 'FAILED'
    ? 'FAILED'
    : lifecycle.executionStatus === 'CANCELLED'
      ? 'STOPPED'
      : lifecycle.executionStatus === 'WAITING_MATERIAL' ? 'BLOCKED' : 'COMPLETED';
  if (lifecycle.phase !== target) {
    const from = lifecycle.phase || 'INITIALIZED';
    appendRecord(lifecycle, {
      from,
      to: target,
      at,
      kind: 'terminal-finalize',
      reason: options.reason || 'finalize',
      intermediatePhasesRecorded: false,
    });
    lifecycle.phase = target;
  } else if (options.recordRefinalize === true || TERMINAL_PHASES.has(lifecycle.phase)) {
    appendRecord(lifecycle, {
      from: lifecycle.phase,
      to: lifecycle.phase,
      at,
      kind: 'refinalize',
      reason: options.reason || 'refinalize',
    });
  }
  lifecycle.updatedAt = at;
  lifecycle.finalStatus = computeFinalStatus(lifecycle);
  return lifecycle;
}

function interruptTaskLifecycle(state, options = {}) {
  const lifecycle = normalizeTaskLifecycle(state) || createTaskLifecycle(options);
  const at = options.at || nowIso();
  const resumable = options.resumable !== false;
  lifecycle.interrupted = true;
  lifecycle.resumable = resumable;
  lifecycle.interruptedAt = at;
  lifecycle.updatedAt = at;
  lifecycle.executionStatus = resumable ? 'PENDING' : 'CANCELLED';
  lifecycle.completionStatus = lifecycle.executionStatus === 'CANCELLED' ? 'NONE' : 'PARTIAL';
  lifecycle.resumeToken = options.resumeToken || ('resume-' + hashToken({
    taskId: lifecycle.taskId,
    phase: lifecycle.phase,
    at,
    attempt: lifecycle.attempt,
  }));
  lifecycle.finalStatus = computeFinalStatus(lifecycle);
  appendRecord(lifecycle, {
    from: lifecycle.phase,
    to: lifecycle.phase,
    at,
    kind: 'interrupt',
    reason: options.reason || null,
    resumable,
  });
  return lifecycle;
}

function resumeTaskLifecycle(state, options = {}) {
  const lifecycle = normalizeTaskLifecycle(state) || createTaskLifecycle(options);
  if (!lifecycle.interrupted || !lifecycle.resumable) {
    throw new Error('LIFECYCLE_NOT_RESUMABLE');
  }
  if (options.resumeToken && lifecycle.resumeToken && options.resumeToken !== lifecycle.resumeToken) {
    throw new Error('RESUME_TOKEN_MISMATCH');
  }
  const at = options.at || nowIso();
  lifecycle.interrupted = false;
  lifecycle.resumable = false;
  lifecycle.resumedAt = at;
  lifecycle.updatedAt = at;
  lifecycle.executionStatus = 'RUNNING';
  lifecycle.completionStatus = 'NONE';
  lifecycle.finalStatus = computeFinalStatus(lifecycle);
  appendRecord(lifecycle, {
    from: lifecycle.phase,
    to: lifecycle.phase,
    at,
    kind: 'resume',
    reason: options.reason || null,
  });
  return lifecycle;
}

function retryTaskLifecycle(state, options = {}) {
  const lifecycle = normalizeTaskLifecycle(state) || createTaskLifecycle(options);
  const at = options.at || nowIso();
  const previousAttempt = Number(lifecycle.attempt) || 1;
  lifecycle.attemptHistory.push({
    attempt: previousAttempt,
    phase: lifecycle.phase,
    executionStatus: lifecycle.executionStatus,
    qualityStatus: lifecycle.qualityStatus,
    scientificValidationStatus: lifecycle.scientificValidationStatus,
    completionStatus: lifecycle.completionStatus,
    finalStatus: lifecycle.finalStatus || computeFinalStatus(lifecycle),
    endedAt: at,
    reason: options.reason || 'retry',
  });
  const from = lifecycle.phase;
  lifecycle.attempt = previousAttempt + 1;
  lifecycle.phase = 'INITIALIZED';
  lifecycle.executionStatus = 'RUNNING';
  lifecycle.qualityStatus = 'UNKNOWN';
  lifecycle.scientificValidationStatus = 'UNKNOWN';
  lifecycle.conclusionStatus = 'UNKNOWN';
  lifecycle.completionStatus = 'NONE';
  lifecycle.interrupted = false;
  lifecycle.resumable = false;
  lifecycle.updatedAt = at;
  lifecycle.retryOfAttempt = previousAttempt;
  lifecycle.finalStatus = computeFinalStatus(lifecycle);
  appendRecord(lifecycle, {
    from,
    to: 'INITIALIZED',
    at,
    kind: 'retry',
    reason: options.reason || 'retry',
    attempt: lifecycle.attempt,
  });
  return lifecycle;
}

function readTaskLifecycle(workDir) {
  const file = path.join(workDir, '题目', 'task-lifecycle.json');
  if (!fs.existsSync(file)) return null;
  try {
    return normalizeTaskLifecycle(JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')));
  } catch {
    return null;
  }
}

function writeTaskLifecycle(workDir, lifecycle, options = {}) {
  const locations = options.locations || [
    path.join(workDir, '题目', 'task-lifecycle.json'),
    path.join(workDir, '求解', 'task-lifecycle.json'),
  ];
  for (const out of locations) {
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, JSON.stringify(lifecycle, null, 2) + '\n', 'utf8');
  }
  return locations;
}

function initializeTaskLifecycle(workDir, options = {}) {
  const existing = readTaskLifecycle(workDir);
  if (existing) return existing;
  const lifecycle = createTaskLifecycle(options);
  writeTaskLifecycle(workDir, lifecycle);
  return lifecycle;
}

function advanceTaskLifecycle(workDir, nextPhase, options = {}) {
  const current = readTaskLifecycle(workDir) || createTaskLifecycle(options);
  const lifecycle = transitionTask(current, nextPhase, options);
  writeTaskLifecycle(workDir, lifecycle);
  return lifecycle;
}

function finalizeWorkspaceLifecycle(workDir, options = {}) {
  const current = readTaskLifecycle(workDir) || createTaskLifecycle(options);
  const lifecycle = finalizeTaskLifecycle(current, options);
  writeTaskLifecycle(workDir, lifecycle);
  return lifecycle;
}

module.exports = {
  PHASES,
  TERMINAL_PHASES,
  TRANSITIONS,
  EXECUTION_STATUSES,
  QUALITY_STATUSES,
  COMPLETION_STATUSES,
  SCHEMA_VERSION,
  createTaskLifecycle,
  normalizeTaskLifecycle,
  transitionTask,
  deriveQualityStatus,
  computeFinalStatus,
  finalizeTaskLifecycle,
  interruptTaskLifecycle,
  resumeTaskLifecycle,
  retryTaskLifecycle,
  readTaskLifecycle,
  writeTaskLifecycle,
  initializeTaskLifecycle,
  advanceTaskLifecycle,
  finalizeWorkspaceLifecycle,
};
