'use strict';

// Persist the evidence state so repeated automatic attempts can stop when they
// have made no measurable progress. Changed inputs or instructions allow a new attempt.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const VOLATILE_FIELDS = new Set([
  'generatedAt', 'updatedAt', 'createdAt', 'checkedAt', 'startedAt', 'finishedAt',
  'timestamp', 'at', 'durationMs', 'durationSeconds', 'elapsedMs', 'process',
  'runId', 'attemptId', 'executionId', 'requestId', 'sessionId', 'solverRunId',
]);

function stableEvidence(value) {
  if (Array.isArray(value)) return value.map(stableEvidence);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.keys(value).sort()
    .filter(key => !VOLATILE_FIELDS.has(key))
    .map(key => [key, stableEvidence(value[key])]));
}

function buildReworkSignature(evidence) {
  return crypto.createHash('sha256').update(JSON.stringify(stableEvidence(evidence))).digest('hex');
}

function reworkGuardPath(workDir) {
  return path.join(workDir, '求解', '.parse-rework-guard.json');
}

function readReworkGuard(workDir) {
  if (!workDir) return {};
  try {
    return JSON.parse(fs.readFileSync(reworkGuardPath(workDir), 'utf8')) || {};
  } catch {
    return {};
  }
}

function writeReworkGuard(workDir, data) {
  if (!workDir) return;
  try {
    fs.mkdirSync(path.join(workDir, '求解'), { recursive: true });
    fs.writeFileSync(reworkGuardPath(workDir), JSON.stringify(data, null, 2) + '\n', 'utf8');
  } catch {}
}

function clearReworkGuard(workDir) {
  if (!workDir) return;
  try { fs.rmSync(reworkGuardPath(workDir), { force: true }); } catch {}
}

// A repeat of the same evidence state has already used its automatic attempt.
function reworkIsStuck(guard, signature) {
  if (!guard || !signature) return false;
  return guard.signature === signature && Number(guard.attempts || 0) >= 1;
}

module.exports = {
  reworkGuardPath,
  readReworkGuard,
  writeReworkGuard,
  clearReworkGuard,
  reworkIsStuck,
  buildReworkSignature,
};
