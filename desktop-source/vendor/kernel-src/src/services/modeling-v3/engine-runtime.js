'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createLocalProfessionalSolverRegistry } = require('./solver-registry');
const { canonicalFamily } = require('./model-families');

const INVOCATION_STATUSES = Object.freeze([
  'NOT_APPLICABLE',
  'DECLARED_NOT_INVOKED',
  'INVOKED_NOT_USED',
  'USED_BY_SOLVER',
  'FAILED',
]);

function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (!value || typeof value !== 'object') return value;
  const out = {};
  for (const key of Object.keys(value).sort()) out[key] = canonicalize(value[key]);
  return out;
}

function hashValue(value) {
  return crypto.createHash('sha256')
    .update(JSON.stringify(canonicalize(value == null ? null : value)))
    .digest('hex');
}

function hashFile(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function normalizeStatus(value) {
  const status = String(value || '').trim();
  if (status === 'USED') return 'USED_BY_SOLVER';
  if (status === 'INVOKED_NOT_USED_BY_SOLVER') return 'INVOKED_NOT_USED';
  if (['PASS', 'FAIL', 'UNKNOWN', 'REVIEW_REQUIRED', 'COMPLETED', 'SUCCESS'].includes(status)) {
    return 'INVOKED_NOT_USED';
  }
  return INVOCATION_STATUSES.includes(status) ? status : 'FAILED';
}

function relativeOrAbsolute(workDir, file) {
  if (!file) return null;
  if (!workDir) return file;
  const relative = path.relative(workDir, file);
  return relative.startsWith('..') ? file : relative.split(path.sep).join('/');
}

function invocationId(input) {
  return 'INV-' + hashValue(input).slice(0, 24);
}

function buildInvocationRecord(input) {
  const usedBySolver = input.usedBySolver === true;
  return {
    schemaVersion: 'modeling-v3.engine-invocation.1',
    invocationId: input.invocationId || invocationId({
      taskId: input.taskId || '',
      modelId: input.modelId || '',
      engine: input.engine || '',
      startedAt: input.startedAt || '',
    }),
    taskId: input.taskId || '',
    question: input.question || '',
    modelId: input.modelId || '',
    modelPlanSha256: input.modelPlanSha256 || null,
    problemSpecSha256: input.problemSpecSha256 || null,
    engine: input.engine || '',
    family: input.family || input.engine || '',
    declaredFamily: input.declaredFamily || null,
    solverId: input.solverId || '',
    solverKind: input.solverKind || '',
    status: normalizeStatus(input.status),
    resultStatus: input.resultStatus || null,
    usedBySolver,
    consumedBy: Array.isArray(input.consumedBy) ? input.consumedBy.slice() : [],
    reason: input.reason || null,
    inputPath: input.inputPath || null,
    inputSha256: input.inputSha256 || null,
    specSha256: input.specSha256 || null,
    parameterSha256: input.parameterSha256 || null,
    outputPath: input.outputPath || null,
    outputSha256: input.outputSha256 || null,
    provenancePath: input.provenancePath || null,
    startedAt: input.startedAt || null,
    finishedAt: input.finishedAt || null,
    durationMs: Number.isFinite(Number(input.durationMs)) ? Number(input.durationMs) : null,
    processCode: Number.isFinite(Number(input.processCode)) ? Number(input.processCode) : null,
    errors: Array.isArray(input.errors) ? input.errors.slice() : [],
  };
}

function safeModelFileName(modelId) {
  const value = String(modelId || 'model').replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 120);
  return value || 'model';
}

function writeEngineOutput(workDir, modelId, payload) {
  const dir = path.join(workDir, '求解', '引擎结果');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, safeModelFileName(modelId) + '.json');
  fs.writeFileSync(file, JSON.stringify(payload, null, 2) + '\n', 'utf8');
  return file;
}

function readEngineInputs(workDir, options = {}) {
  const file = path.join(workDir, '求解', '引擎输入.json');
  if (!fs.existsSync(file)) return { plan: null, errors: [] };
  let payload;
  try {
    payload = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  } catch (error) {
    return { plan: null, errors: ['ENGINE_INPUT_UNPARSEABLE: ' + String(error.message || error)] };
  }
  const entries = Array.isArray(payload?.models)
    ? payload.models
    : (Array.isArray(payload?.inputs) ? payload.inputs : []);
  if (!entries.length) return { plan: null, errors: ['ENGINE_INPUT_EMPTY'] };
  const errors = [];
  const models = entries.map((entry, index) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      errors.push('ENGINE_INPUT_NOT_OBJECT:' + index);
      return { id: 'invalid-' + index, question: '', family: 'unknown' };
    }
    if (!entry.id || !entry.question || !entry.family) {
      errors.push('ENGINE_INPUT_ID_QUESTION_FAMILY_REQUIRED:' + (entry.id || index));
    }
    return {
      id: entry.id || 'invalid-' + index,
      question: entry.question || '',
      family: entry.family,
      applicable: entry.applicable,
      applicability: entry.applicability,
      notApplicableReason: entry.notApplicableReason,
      spec: entry.spec,
      usedBySolver: entry.usedBySolver === true,
      consumedBy: Array.isArray(entry.consumedBy) ? entry.consumedBy.slice() : [],
    };
  });
  return {
    plan: {
      schemaVersion: 'modeling-v3.engine-inputs.1',
      taskId: options.taskId || payload?.taskId || path.basename(workDir),
      models,
    },
    errors,
  };
}

function evidenceComplete(record) {
  if (record.status !== 'USED_BY_SOLVER') return true;
  return Boolean(
    record.taskId
    && record.modelId
    && record.engine
    && record.inputSha256
    && record.outputSha256
    && record.solverId
  );
}

function summarizeInvocations(invocations) {
  const byEngine = {};
  for (const record of invocations) {
    if (!byEngine[record.engine]) byEngine[record.engine] = [];
    byEngine[record.engine].push(record);
  }
  const engines = {};
  for (const [engine, records] of Object.entries(byEngine)) {
    const statuses = records.map(record => record.status);
    const status = statuses.includes('FAILED')
      ? 'FAILED'
      : statuses.includes('USED_BY_SOLVER')
        ? 'USED_BY_SOLVER'
        : statuses.includes('INVOKED_NOT_USED')
          ? 'INVOKED_NOT_USED'
          : statuses.includes('DECLARED_NOT_INVOKED')
            ? 'DECLARED_NOT_INVOKED'
            : 'NOT_APPLICABLE';
    engines[engine] = {
      status,
      invocationCount: records.length,
      usedCount: records.filter(record => record.status === 'USED_BY_SOLVER').length,
      failedCount: records.filter(record => record.status === 'FAILED').length,
      evidenceComplete: records.every(evidenceComplete),
    };
  }
  return engines;
}

function aggregateStatus(engines) {
  const statuses = Object.values(engines).map(item => item.status);
  if (!statuses.length) return 'NOT_APPLICABLE';
  if (statuses.includes('FAILED')) return 'FAILED';
  if (statuses.includes('USED_BY_SOLVER')) return 'USED_BY_SOLVER';
  if (statuses.includes('INVOKED_NOT_USED')) return 'INVOKED_NOT_USED';
  if (statuses.includes('DECLARED_NOT_INVOKED')) return 'DECLARED_NOT_INVOKED';
  return 'NOT_APPLICABLE';
}

function writeInvocationLedger(workDir, payload) {
  const out = path.join(workDir, '求解', '引擎调用记录.json');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify(payload, null, 2) + '\n', 'utf8');
  return out;
}

async function executeModelPlan(plan, options = {}) {
  const registry = options.registry || createLocalProfessionalSolverRegistry();
  const models = Array.isArray(plan?.models) ? plan.models : [];
  const workDir = options.workDir || null;
  const tempRoot = options.tempRoot || (workDir ? path.join(workDir, '.parse-engine-runtime') : os.tmpdir());
  fs.mkdirSync(tempRoot, { recursive: true });
  const tempDir = fs.mkdtempSync(path.join(tempRoot, 'run-'));
  const modelPlanSha256 = hashValue(plan || {});
  let problemSpecSha256 = options.problemSpecSha256 || null;
  if (!problemSpecSha256 && options.problemSpec) problemSpecSha256 = hashValue(options.problemSpec);
  if (!problemSpecSha256 && workDir) {
    const specFile = path.join(workDir, '题目', 'problem-spec.json');
    if (fs.existsSync(specFile)) problemSpecSha256 = hashFile(specFile);
  }
  const provenancePath = workDir
    ? relativeOrAbsolute(workDir, path.join(workDir, '求解', 'task-provenance.json'))
    : null;
  const usedModelIds = new Set(Array.isArray(options.usedModelIds) ? options.usedModelIds : []);
  const invocations = [];
  for (const model of models) {
    const base = {
      taskId: options.taskId || plan?.taskId || '',
      question: model?.question || '',
      modelId: model?.id || '',
      modelPlanSha256,
      problemSpecSha256,
      engine: canonicalFamily(model?.family) || String(model?.family || ''),
      family: canonicalFamily(model?.family) || String(model?.family || ''),
      declaredFamily: model?.family || null,
      provenancePath,
    };
    if (model?.applicable === false || model?.applicability === 'NOT_APPLICABLE') {
      invocations.push(buildInvocationRecord({
        ...base,
        status: 'NOT_APPLICABLE',
        reason: model.notApplicableReason || 'MODEL_DECLARED_NOT_APPLICABLE',
      }));
      continue;
    }
    const adapter = registry.resolve(model?.family);
    if (!adapter) {
      invocations.push(buildInvocationRecord({
        ...base,
        status: 'DECLARED_NOT_INVOKED',
        reason: 'NO_SOLVER_ADAPTER',
      }));
      continue;
    }
    const spec = model?.spec || options.specByModel?.[model.id] || null;
    if (!spec || typeof spec !== 'object' || Array.isArray(spec)) {
      invocations.push(buildInvocationRecord({
        ...base,
        status: 'DECLARED_NOT_INVOKED',
        solverId: adapter.id,
        solverKind: adapter.kind || 'registered',
        reason: 'EXECUTABLE_SPEC_MISSING',
      }));
      continue;
    }
    const inputPath = path.join(tempDir, String(model.id || 'model') + '.json');
    fs.writeFileSync(inputPath, JSON.stringify(spec), 'utf8');
    const startedAt = new Date().toISOString();
    const started = Date.now();
    try {
      const report = await adapter.solve(spec, {
        inputPath,
        pythonExe: options.pythonExe,
        timeoutMs: options.timeoutMs,
      });
      const finishedAt = new Date().toISOString();
      const protocolFailed = report?.protocolAudit?.status === 'FAIL';
      const consumedBy = Array.isArray(model?.consumedBy) ? model.consumedBy.slice() : [];
      const usedBySolver = model?.usedBySolver === true
        || consumedBy.length > 0
        || usedModelIds.has(model.id);
      const status = protocolFailed
        ? 'FAILED'
        : usedBySolver && report?.status === 'PASS'
          ? 'USED_BY_SOLVER'
          : 'INVOKED_NOT_USED';
      invocations.push(buildInvocationRecord({
        ...base,
        solverId: adapter.id,
        solverKind: adapter.kind || 'registered',
        status,
        resultStatus: report?.status || 'UNKNOWN',
        usedBySolver,
        consumedBy,
        inputPath: relativeOrAbsolute(workDir, inputPath),
        inputSha256: hashFile(inputPath),
        specSha256: hashValue(spec),
        parameterSha256: hashValue(spec?.parameters || {}),
        outputPath: options.persistOutputs === true && workDir
          ? relativeOrAbsolute(workDir, writeEngineOutput(workDir, model.id, {
            schemaVersion: 'modeling-v3.engine-output.1',
            taskId: base.taskId,
            modelId: model.id,
            question: model.question,
            engine: base.engine,
            solverId: adapter.id,
            status: report?.status || 'UNKNOWN',
            result: report?.solverResult || null,
            validation: report?.validation || null,
            limitations: report?.limitations || [],
            provenance: report?.provenance || null,
            generatedAt: new Date().toISOString(),
          }))
          : null,
        outputSha256: hashValue(report?.solverResult || null),
        startedAt,
        finishedAt,
        durationMs: Date.now() - started,
        processCode: report?.process?.code ?? null,
        errors: [
          ...(Array.isArray(report?.errors) ? report.errors : []),
          ...(protocolFailed ? report.protocolAudit.errors : []),
        ],
      }));
    } catch (error) {
      invocations.push(buildInvocationRecord({
        ...base,
        solverId: adapter.id,
        solverKind: adapter.kind || 'registered',
        status: 'FAILED',
        usedBySolver: false,
        inputPath: relativeOrAbsolute(workDir, inputPath),
        inputSha256: fs.existsSync(inputPath) ? hashFile(inputPath) : null,
        specSha256: hashValue(spec),
        parameterSha256: hashValue(spec?.parameters || {}),
        startedAt,
        finishedAt: new Date().toISOString(),
        durationMs: Date.now() - started,
        errors: [String(error?.message || error)],
      }));
    } finally {
      try { fs.rmSync(inputPath, { force: true }); } catch {}
    }
  }
  try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch {}
  const engines = summarizeInvocations(invocations);
  let previousInvocations = [];
  if (workDir && options.mergeLedger === true) {
    const previousFile = path.join(workDir, '求解', '引擎调用记录.json');
    if (fs.existsSync(previousFile)) {
      const previous = JSON.parse(fs.readFileSync(previousFile, 'utf8').replace(/^\uFEFF/, ''));
      previousInvocations = Array.isArray(previous?.invocations) ? previous.invocations : [];
    }
  }
  const mergedInvocations = [...previousInvocations, ...invocations]
    .filter((item, index, list) => list.findIndex(other => other.invocationId === item.invocationId) === index);
  const mergedEngines = summarizeInvocations(mergedInvocations);
  const ledger = {
    schemaVersion: 'modeling-v3.engine-invocation-ledger.1',
    generatedAt: new Date().toISOString(),
    taskId: options.taskId || plan?.taskId || '',
    modelPlanSha256,
    problemSpecSha256,
    invocations: mergedInvocations,
    engines: mergedEngines,
    status: aggregateStatus(mergedEngines),
    evidenceStatus: mergedInvocations.every(evidenceComplete) ? 'PASS' : 'REVIEW_REQUIRED',
    scope: 'Only runtime invocation records can support USED_BY_SOLVER; declarations alone cannot.',
  };
  let ledgerPath = null;
  if (workDir && options.writeLedger !== false) ledgerPath = writeInvocationLedger(workDir, ledger);
  return { ...ledger, ledgerPath: relativeOrAbsolute(workDir, ledgerPath) };
}

module.exports = {
  INVOCATION_STATUSES,
  hashValue,
  hashFile,
  normalizeStatus,
  buildInvocationRecord,
  evidenceComplete,
  summarizeInvocations,
  aggregateStatus,
  writeInvocationLedger,
  readEngineInputs,
  executeModelPlan,
};
