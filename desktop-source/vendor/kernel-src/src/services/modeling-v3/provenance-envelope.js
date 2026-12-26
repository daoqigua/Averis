'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (!value || typeof value !== 'object') return value;
  const out = {};
  for (const key of Object.keys(value).sort()) out[key] = canonicalize(value[key]);
  return out;
}

function hashValue(value) {
  return crypto.createHash('sha256')
    .update(JSON.stringify(canonicalize(value)))
    .digest('hex');
}

function hashFile(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function aggregateHashes(items) {
  return hashValue((Array.isArray(items) ? items : [])
    .map(x => ({ relativePath: x.relativePath || x.path || '', sha256: x.sha256 || '' }))
    .sort((a, b) => a.relativePath.localeCompare(b.relativePath)));
}

function buildProvenanceEnvelope(input = {}) {
  const problemSpec = input.problemSpec || {};
  const modelPlan = input.modelPlan || {};
  const task = {
    taskId: input.taskId || problemSpec.task?.taskId || null,
    sourceTaskId: input.sourceTaskId || input.taskId || problemSpec.task?.taskId || null,
    competition: problemSpec.task?.competition || input.competition || null,
    year: problemSpec.task?.year ?? input.year ?? null,
    problemCode: problemSpec.task?.problemCode || input.problemCode || null,
  };
  const parameters = input.parameters || input.parameterRecords || [];
  const assumptions = input.assumptions || input.assumptionRecords || [];
  const sources = Array.isArray(problemSpec.sources) ? problemSpec.sources : [];
  const dataSources = sources.filter(x => x.kind === 'data');
  const problemSources = sources.filter(x => x.kind === 'topic');
  const validationDigest = input.validation == null ? null : hashValue(input.validation);
  const evidenceDigest = input.evidence == null && input.validation == null && !input.evidenceFiles
    ? null
    : hashValue({
      validation: input.validation || null,
      cases: input.evidenceCases || null,
      files: input.evidenceFiles || null,
    });
  return {
    schemaVersion: 'modeling-v3.provenance-envelope.1',
    generatedAt: new Date().toISOString(),
    task,
    sourceTaskId: task.sourceTaskId,
    parameterHash: hashValue({ parameters, assumptions }),
    problemHash: aggregateHashes(problemSources),
    modelPlanHash: hashValue(modelPlan),
    dataHash: aggregateHashes(dataSources),
    solverVersion: input.solverVersion || null,
    validationId: validationDigest ? 'VAL-' + validationDigest.slice(0, 20) : null,
    evidenceId: evidenceDigest ? 'EVD-' + evidenceDigest.slice(0, 20) : null,
    hashes: {
      parameters: hashValue(parameters),
      assumptions: hashValue(assumptions),
      validation: validationDigest,
      evidence: evidenceDigest,
    },
    status: task.taskId && (sources.length || input.allowMissingSources === true) ? 'PASS' : 'UNKNOWN',
    missing: [
      ...(!task.taskId ? ['sourceTaskId'] : []),
      ...(!problemSources.length && input.allowMissingSources !== true ? ['problemHash'] : []),
      ...(!modelPlan || !(Array.isArray(modelPlan.models) && modelPlan.models.length) ? ['modelPlanHash'] : []),
      ...(!dataSources.length && input.allowMissingSources !== true ? ['dataHash'] : []),
      ...(!validationDigest ? ['validationId'] : []),
      ...(!evidenceDigest ? ['evidenceId'] : []),
    ],
  };
}

function validateProvenanceEnvelope(record) {
  const errors = [];
  if (!record || record.schemaVersion !== 'modeling-v3.provenance-envelope.1') errors.push('PROVENANCE_SCHEMA_INVALID');
  for (const field of ['sourceTaskId', 'parameterHash', 'problemHash', 'modelPlanHash', 'dataHash', 'solverVersion', 'validationId', 'evidenceId']) {
    if (!record?.[field]) errors.push(`PROVENANCE_FIELD_MISSING:${field}`);
  }
  const status = errors.length ? 'UNKNOWN' : 'PASS';
  return { status, errors, scope: 'This validates envelope completeness, not the truth of the recorded values.' };
}

function writeProvenanceEnvelope(workDir, envelope) {
  const out = path.join(workDir, '求解', 'provenance-envelope.json');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify(envelope, null, 2) + '\n', 'utf8');
  return out;
}

module.exports = {
  canonicalize,
  hashValue,
  hashFile,
  buildProvenanceEnvelope,
  validateProvenanceEnvelope,
  writeProvenanceEnvelope,
};
