'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { runProfessionalEngine } = require('./professional-engines');
const {
  buildInvocationRecord,
  writeInvocationLedger,
  summarizeInvocations,
  aggregateStatus,
  hashValue,
  hashFile,
} = require('./engine-runtime');

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function getPath(value, accessor) {
  let current = value;
  for (const part of String(accessor || '').split('.').filter(Boolean)) {
    if (current == null) return undefined;
    if (Array.isArray(current) && /^\d+$/.test(part)) current = current[Number(part)];
    else current = current[part];
  }
  return current;
}

function setPath(value, accessor, replacement) {
  const parts = String(accessor || '').split('.').filter(Boolean);
  if (!parts.length) throw new Error('BINDING_TARGET_EMPTY');
  let current = value;
  for (const part of parts.slice(0, -1)) {
    if (current[part] == null || typeof current[part] !== 'object') current[part] = {};
    current = current[part];
  }
  current[parts[parts.length - 1]] = replacement;
}

function topologicalOrder(models) {
  const list = Array.isArray(models) ? models : [];
  const ids = new Set();
  const edges = new Map();
  for (const model of list) {
    if (!model?.id) throw new Error('HYBRID_MODEL_ID_MISSING');
    if (ids.has(model.id)) throw new Error('HYBRID_MODEL_ID_DUPLICATE: ' + model.id);
    ids.add(model.id);
    edges.set(model.id, []);
  }
  for (const model of list) {
    for (const source of model.dependsOn || []) {
      if (!ids.has(source)) throw new Error('HYBRID_DEPENDENCY_MISSING: ' + source);
      edges.get(model.id).push(source);
    }
  }
  const visited = new Map();
  const ordered = [];
  const visit = (id, stack) => {
    if (visited.get(id) === 'done') return;
    if (visited.get(id) === 'visiting') throw new Error('HYBRID_DEPENDENCY_CYCLE: ' + [...stack, id].join(' -> '));
    visited.set(id, 'visiting');
    for (const source of edges.get(id)) visit(source, [...stack, id]);
    visited.set(id, 'done');
    ordered.push(list.find(x => x.id === id));
  };
  for (const model of list) visit(model.id, []);
  return ordered;
}

function deriveHybridStatus(steps) {
  const statuses = steps.map(x => x.status);
  if (statuses.includes('FAIL')) return 'FAIL';
  if (statuses.includes('REVIEW_REQUIRED')) return 'REVIEW_REQUIRED';
  if (!statuses.length || statuses.includes('UNKNOWN') || statuses.includes('BLOCKED')) return 'UNKNOWN';
  return statuses.every(x => x === 'PASS') ? 'PASS' : 'UNKNOWN';
}

async function runHybridPlan(models, options = {}) {
  let order;
  try {
    order = topologicalOrder(models);
  } catch (error) {
    return {
      schemaVersion: 'modeling-v3.hybrid-run.1',
      status: 'FAIL',
      steps: [],
      edges: [],
      errors: [String(error.message || error)],
      aiCalls: 0,
      networkCalls: 0,
      scientificConclusionStatus: 'REVIEW_REQUIRED',
    };
  }
  const tempDir = fs.mkdtempSync(path.join(options.tempRoot || os.tmpdir(), 'parse-hybrid-'));
  const results = new Map();
  const steps = [];
  const edges = [];
  const invocations = [];
  const consumedBy = new Map();
  const planHash = hashValue(models || []);
  const taskId = options.taskId || '';
  const problemSpecSha256 = options.problemSpecSha256
    || (options.problemSpec ? hashValue(options.problemSpec) : null);
  const deliverableIds = new Set(Array.isArray(options.deliverableModelIds) ? options.deliverableModelIds : []);
  for (const model of order) {
    const dependencies = Array.isArray(model.dependsOn) ? model.dependsOn : [];
    const blocked = dependencies.find(id => {
      const value = results.get(id);
      return !value || !['PASS', 'REVIEW_REQUIRED'].includes(value.status);
    });
    if (blocked) {
      steps.push({ id: model.id, family: model.family, status: 'BLOCKED', reason: 'DEPENDENCY_NOT_AVAILABLE', dependsOn: dependencies });
      edges.push(...dependencies.map(source => ({ from: source, to: model.id, status: 'BLOCKED' })));
      invocations.push(buildInvocationRecord({
        taskId,
        question: model.question || '',
        modelId: model.id,
        modelPlanSha256: planHash,
        problemSpecSha256,
        engine: model.family,
        family: model.family,
        declaredFamily: model.family,
        status: 'DECLARED_NOT_INVOKED',
        reason: 'DEPENDENCY_NOT_AVAILABLE',
      }));
      continue;
    }
    const spec = clone(model.spec || {});
    const bindingErrors = [];
    for (const binding of model.inputBindings || []) {
      const source = results.get(binding.from);
      let value = getPath(source, binding.path);
      // Accept both the full report path (solverResult.x) and the natural
      // solver-output path (x); callers usually reason in solver outputs.
      if (value === undefined && source && source.solverResult) {
        value = getPath(source.solverResult, binding.path);
      }
      if (value === undefined) {
        bindingErrors.push(`BINDING_SOURCE_MISSING:${binding.from}:${binding.path}`);
        continue;
      }
      try {
        setPath(spec, binding.target, value);
      } catch (error) {
        bindingErrors.push(String(error.message || error));
      }
    }
    if (bindingErrors.length) {
      steps.push({ id: model.id, family: model.family, status: 'UNKNOWN', reason: 'INPUT_BINDING_FAILED', errors: bindingErrors, dependsOn: dependencies });
      edges.push(...dependencies.map(source => ({ from: source, to: model.id, status: 'UNKNOWN' })));
      invocations.push(buildInvocationRecord({
        taskId,
        question: model.question || '',
        modelId: model.id,
        modelPlanSha256: planHash,
        problemSpecSha256,
        engine: model.family,
        family: model.family,
        declaredFamily: model.family,
        status: 'DECLARED_NOT_INVOKED',
        reason: 'INPUT_BINDING_FAILED',
        errors: bindingErrors,
      }));
      continue;
    }
    for (const binding of model.inputBindings || []) {
      const list = consumedBy.get(binding.from) || [];
      list.push({ by: model.id, path: binding.path });
      consumedBy.set(binding.from, list);
    }
    const inputPath = path.join(tempDir, model.id + '.json');
    fs.writeFileSync(inputPath, JSON.stringify(spec), 'utf8');
    const startedAt = new Date().toISOString();
    const started = Date.now();
    try {
      const report = await runProfessionalEngine(model.family, spec, {
        inputPath,
        pythonExe: options.pythonExe,
        timeoutMs: options.timeoutMs,
      });
      results.set(model.id, report);
      const protocolFailed = report?.protocolAudit?.status === 'FAIL';
      invocations.push(buildInvocationRecord({
        taskId,
        question: model.question || '',
        modelId: model.id,
        modelPlanSha256: planHash,
        problemSpecSha256,
        engine: model.family,
        family: model.family,
        declaredFamily: model.family,
        solverId: 'local-' + model.family,
        solverKind: 'local-python',
        status: protocolFailed ? 'FAILED' : 'INVOKED_NOT_USED',
        resultStatus: report.status,
        usedBySolver: false,
        inputPath,
        inputSha256: hashFile(inputPath),
        specSha256: hashValue(spec),
        parameterSha256: hashValue(spec?.parameters || {}),
        outputSha256: hashValue(report?.solverResult || null),
        provenancePath: options.provenancePath || null,
        startedAt,
        finishedAt: new Date().toISOString(),
        durationMs: Date.now() - started,
        processCode: report?.process?.code ?? null,
        errors: [
          ...(Array.isArray(report?.errors) ? report.errors : []),
          ...(protocolFailed ? report.protocolAudit.errors : []),
        ],
      }));
      steps.push({
        id: model.id,
        family: model.family,
        status: report.status,
        dependsOn: dependencies,
        validationLevel: report.validation?.level || 'V0',
        evidence: report.evidence || null,
        provenance: report.provenance || null,
        errors: report.errors || [],
        consumedBy: [],
      });
      edges.push(...dependencies.map(source => ({ from: source, to: model.id, status: report.status })));
    } catch (error) {
      steps.push({ id: model.id, family: model.family, status: 'UNKNOWN', reason: 'ENGINE_EXECUTION_FAILED', errors: [String(error.message || error)], dependsOn: dependencies });
      edges.push(...dependencies.map(source => ({ from: source, to: model.id, status: 'UNKNOWN' })));
      invocations.push(buildInvocationRecord({
        taskId,
        question: model.question || '',
        modelId: model.id,
        modelPlanSha256: planHash,
        problemSpecSha256,
        engine: model.family,
        family: model.family,
        declaredFamily: model.family,
        solverId: 'local-' + model.family,
        solverKind: 'local-python',
        status: 'FAILED',
        reason: 'ENGINE_EXECUTION_FAILED',
        inputPath,
        inputSha256: fs.existsSync(inputPath) ? hashFile(inputPath) : null,
        specSha256: hashValue(spec),
        parameterSha256: hashValue(spec?.parameters || {}),
        startedAt,
        finishedAt: new Date().toISOString(),
        durationMs: Date.now() - started,
        errors: [String(error.message || error)],
      }));
    } finally {
      try { fs.rmSync(inputPath, { force: true }); } catch {}
    }
  }
  for (const step of steps) {
    const consumers = consumedBy.get(step.id) || [];
    step.consumedBy = consumers;
    const invocation = invocations.find(item => item.modelId === step.id);
    if (invocation && consumers.length) {
      invocation.consumedBy = consumers;
      if (invocation.resultStatus === 'PASS') {
        invocation.status = 'USED_BY_SOLVER';
        invocation.usedBySolver = true;
      }
    }
    if (invocation && deliverableIds.has(step.id) && invocation.resultStatus === 'PASS') {
      invocation.status = 'USED_BY_SOLVER';
      invocation.usedBySolver = true;
      invocation.consumedBy = [...consumers, { by: 'deliverable', path: step.id }];
    }
  }
  try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch {}
  const engines = summarizeInvocations(invocations);
  const ledger = {
    schemaVersion: 'modeling-v3.engine-invocation-ledger.1',
    generatedAt: new Date().toISOString(),
    taskId,
    modelPlanSha256: planHash,
    problemSpecSha256,
    invocations,
    engines,
    status: aggregateStatus(engines),
    evidenceStatus: invocations.every(item => item.status !== 'USED_BY_SOLVER'
      || Boolean(item.taskId && item.modelId && item.inputSha256 && item.outputSha256)) ? 'PASS' : 'REVIEW_REQUIRED',
    scope: 'Hybrid chain invocation evidence; a source output is USED_BY_SOLVER only when a downstream model consumes it or it is declared as a deliverable.',
  };
  let ledgerPath = null;
  if (options.workDir && options.writeLedger !== false) {
    ledgerPath = writeInvocationLedger(options.workDir, ledger);
  }
  return {
    schemaVersion: 'modeling-v3.hybrid-run.1',
    status: deriveHybridStatus(steps),
    steps,
    edges,
    results: Object.fromEntries([...results.entries()].map(([id, value]) => [id, value.solverResult])),
    invocations,
    engines,
    engineUsageStatus: ledger.status,
    ledgerPath,
    aiCalls: 0,
    networkCalls: 0,
    errors: steps.flatMap(x => x.errors || []),
    scientificConclusionStatus: 'REVIEW_REQUIRED',
    scope: 'Local data/parameter handoff across registered professional engines; PASS is not scientific approval.',
  };
}

module.exports = {
  clone,
  getPath,
  setPath,
  topologicalOrder,
  deriveHybridStatus,
  runHybridPlan,
};
