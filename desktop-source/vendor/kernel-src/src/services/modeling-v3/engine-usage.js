'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {
  normalizeStatus,
  evidenceComplete,
  readEngineInputs,
} = require('./engine-runtime');

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    return null;
  }
}

const SUPPORTED_ENGINES = new Set(['optimization', 'prediction', 'evaluation', 'statistics', 'simulation']);

function engineOfDispatch(item) {
  if (!item || item.solverKind !== 'local-python') return null;
  const id = String(item.solverId || '');
  const engine = id.startsWith('local-') ? id.slice(6) : id;
  return SUPPORTED_ENGINES.has(engine) ? engine : null;
}

function declaredEngineValues(value) {
  const out = [];
  const visit = item => {
    if (item == null) return;
    if (typeof item === 'string') {
      const engine = String(item).trim();
      if (SUPPORTED_ENGINES.has(engine) && !out.includes(engine)) out.push(engine);
      return;
    }
    if (Array.isArray(item)) {
      item.forEach(visit);
      return;
    }
    if (typeof item === 'object') {
      for (const key of ['engine', 'id', 'family', 'name']) visit(item[key]);
    }
  };
  visit(value);
  return out;
}

function claimedEnginesFromModelPlan(modelPlanReport) {
  const claims = [];
  const models = Array.isArray(modelPlanReport?.models) ? modelPlanReport.models : [];
  for (const model of models) {
    if (model?.applicable === false || model?.applicability === 'NOT_APPLICABLE') continue;
    const engines = [
      ...declaredEngineValues(model?.engine),
      ...declaredEngineValues(model?.engines),
    ];
    for (const engine of [...new Set(engines)]) {
      claims.push({
        engine,
        question: String(model?.question || ''),
        modelId: String(model?.id || ''),
        source: 'model-plan',
      });
    }
  }
  return claims;
}

function claimedEnginesFromInputs(workDir) {
  const inputPath = path.join(workDir, '求解', '引擎输入.json');
  const present = fs.existsSync(inputPath);
  const { plan, errors } = readEngineInputs(workDir);
  const claims = [];
  for (const model of Array.isArray(plan?.models) ? plan.models : []) {
    if (model?.applicable === false || model?.applicability === 'NOT_APPLICABLE') continue;
    const engines = [
      ...declaredEngineValues(model?.engine),
      ...declaredEngineValues(model?.engines),
      ...declaredEngineValues(model?.family),
    ];
    for (const engine of [...new Set(engines)]) {
      claims.push({
        engine,
        question: String(model?.question || ''),
        modelId: String(model?.id || ''),
        source: 'engine-input',
      });
    }
  }
  return { claims, errors, present };
}

function normalizeInvocation(item) {
  if (!item || !SUPPORTED_ENGINES.has(String(item.engine || ''))) return null;
  const normalizedStatus = normalizeStatus(item.status);
  const usedBySolver = normalizedStatus === 'USED_BY_SOLVER' || item.usedBySolver === true;
  const status = usedBySolver && normalizedStatus === 'INVOKED_NOT_USED' ? 'USED_BY_SOLVER' : normalizedStatus;
  return {
    schemaVersion: item.schemaVersion || 'modeling-v3.engine-invocation.1',
    invocationId: item.invocationId || null,
    engine: String(item.engine),
    question: String(item.question || ''),
    modelId: item.modelId ? String(item.modelId) : '',
    taskId: item.taskId ? String(item.taskId) : '',
    modelPlanSha256: item.modelPlanSha256 || null,
    problemSpecSha256: item.problemSpecSha256 || null,
    solverId: item.solverId || null,
    solverKind: item.solverKind || null,
    status,
    legacyStatus: item.status || null,
    resultStatus: item.resultStatus || (['PASS', 'FAIL', 'UNKNOWN', 'REVIEW_REQUIRED'].includes(String(item.status)) ? String(item.status) : null),
    usedBySolver,
    consumedBy: Array.isArray(item.consumedBy) ? item.consumedBy.slice() : [],
    reason: item.reason || null,
    input: item.input || null,
    inputPath: item.inputPath || null,
    inputSha256: item.inputSha256 || null,
    specSha256: item.specSha256 || null,
    parameterSha256: item.parameterSha256 || null,
    outputPath: item.outputPath || null,
    outputSha256: item.outputSha256 || null,
    provenancePath: item.provenancePath || null,
    startedAt: item.startedAt || null,
    finishedAt: item.finishedAt || null,
    durationMs: Number.isFinite(Number(item.durationMs)) ? Number(item.durationMs) : null,
    processCode: Number.isFinite(Number(item.processCode)) ? Number(item.processCode) : null,
    errors: Array.isArray(item.errors) ? item.errors.slice() : [],
    objective: Number.isFinite(Number(item.objective)) ? Number(item.objective) : null,
    referencedBySolver: item.referencedBySolver === true,
    evidenceComplete: evidenceComplete(item),
  };
}

function statusForEngine(records, declared) {
  if (!records.length) return declared ? 'DECLARED_NOT_INVOKED' : 'NOT_APPLICABLE';
  const statuses = records.map(item => item.status);
  if (statuses.includes('FAILED')) return 'FAILED';
  if (statuses.includes('USED_BY_SOLVER')) return 'USED_BY_SOLVER';
  if (statuses.includes('INVOKED_NOT_USED')) return 'INVOKED_NOT_USED';
  if (statuses.includes('DECLARED_NOT_INVOKED')) return 'DECLARED_NOT_INVOKED';
  return 'NOT_APPLICABLE';
}

function aggregateStatus(engines) {
  const applicable = engines.filter(item => item.status !== 'NOT_APPLICABLE');
  if (!applicable.length) return 'NOT_APPLICABLE';
  const statuses = applicable.map(item => item.status);
  if (statuses.includes('FAILED')) return 'FAILED';
  if (statuses.includes('USED_BY_SOLVER')) return 'USED_BY_SOLVER';
  if (statuses.includes('INVOKED_NOT_USED')) return 'INVOKED_NOT_USED';
  if (statuses.includes('DECLARED_NOT_INVOKED')) return 'DECLARED_NOT_INVOKED';
  return 'NOT_APPLICABLE';
}

function inspectEngineUsage(workDir, modelPlanReport) {
  const dispatch = Array.isArray(modelPlanReport?.dispatch) ? modelPlanReport.dispatch : [];
  const dispatchEligible = [];
  for (const item of dispatch) {
    const engine = engineOfDispatch(item);
    if (engine) {
      dispatchEligible.push({
        engine,
        question: item.question,
        modelId: item.modelId,
        dispatch: item.dispatch,
        status: item.status,
        solverId: item.solverId,
        solverKind: item.solverKind,
      });
    }
  }
  const inputClaims = claimedEnginesFromInputs(workDir);
  const claims = [
    ...claimedEnginesFromModelPlan(modelPlanReport),
    ...inputClaims.claims,
  ];
  const file = path.join(workDir, '求解', '引擎调用记录.json');
  const payload = fs.existsSync(file) ? readJson(file) : null;
  const rawInvocations = Array.isArray(payload?.invocations)
    ? payload.invocations
    : (Array.isArray(payload) ? payload : []);
  const invocations = rawInvocations.map(normalizeInvocation).filter(Boolean);
  const declaredEngines = [...new Set(claims.map(item => item.engine))];
  const dispatchEligibleEngines = [...new Set(dispatchEligible.map(item => item.engine))];
  const invokedEngines = [...new Set(invocations
    .filter(item => ['INVOKED_NOT_USED', 'USED_BY_SOLVER', 'FAILED'].includes(item.status))
    .map(item => item.engine))];
  const usedEngines = [...new Set(invocations
    .filter(item => item.status === 'USED_BY_SOLVER')
    .map(item => item.engine))];
  const failedEngines = [...new Set(invocations
    .filter(item => item.status === 'FAILED')
    .map(item => item.engine))];
  const claimedEngines = [...new Set([...declaredEngines, ...invokedEngines])];
  const engines = [...SUPPORTED_ENGINES].sort().map(engine => {
    const records = invocations.filter(item => item.engine === engine);
    const isDeclared = declaredEngines.includes(engine);
    const status = statusForEngine(records, isDeclared);
    const declaration = claims.filter(item => item.engine === engine);
    return {
      engine,
      status,
      declared: isDeclared,
      dispatchEligible: dispatchEligibleEngines.includes(engine),
      invocationCount: records.length,
      usedCount: records.filter(item => item.status === 'USED_BY_SOLVER').length,
      failedCount: records.filter(item => item.status === 'FAILED').length,
      declaredModelIds: declaration.map(item => item.modelId),
      declaredQuestions: [...new Set(declaration.map(item => item.question).filter(Boolean))],
      declarationSources: [...new Set(declaration.map(item => item.source))],
      evidence: records.map(item => ({
        invocationId: item.invocationId,
        status: item.status,
        modelId: item.modelId,
        taskId: item.taskId,
        inputSha256: item.inputSha256,
        outputSha256: item.outputSha256,
        usedBySolver: item.usedBySolver,
        evidenceComplete: item.evidenceComplete,
      })),
      evidenceComplete: records.every(item => item.evidenceComplete),
    };
  });
  const status = aggregateStatus(engines);
  const neverInvoked = declaredEngines.filter(engine => !invocations.some(item => item.engine === engine));
  const notUsedBySolver = invokedEngines.filter(engine => !usedEngines.includes(engine));
  return {
    schemaVersion: 'modeling-v3.engine-usage.3',
    status,
    stateVocabulary: ['NOT_APPLICABLE', 'DECLARED_NOT_INVOKED', 'INVOKED_NOT_USED', 'USED_BY_SOLVER', 'FAILED'],
    declaredEngines,
    claimedEngines,
    dispatchEligibleEngines,
    engineInputPresent: inputClaims.present,
    inputErrors: inputClaims.errors,
    invokedEngines,
    usedEngines,
    failedEngines,
    neverInvoked,
    notUsedBySolver,
    declaredCount: claims.length,
    declaredEngineCount: declaredEngines.length,
    claimedEngineCount: claimedEngines.length,
    dispatchEligibleEngineCount: dispatchEligibleEngines.length,
    invocationCount: invocations.length,
    passedInvocationCount: invocations.filter(item => item.status === 'USED_BY_SOLVER' || item.status === 'INVOKED_NOT_USED').length,
    engines,
    engineStatuses: Object.fromEntries(engines.map(item => [item.engine, item.status])),
    invocations,
    ledger: payload && !Array.isArray(payload) ? {
      schemaVersion: payload.schemaVersion || null,
      taskId: payload.taskId || null,
      modelPlanSha256: payload.modelPlanSha256 || null,
      problemSpecSha256: payload.problemSpecSha256 || null,
      evidenceStatus: payload.evidenceStatus || 'UNKNOWN',
    } : null,
    recordPath: fs.existsSync(file) ? path.relative(workDir, file).split(path.sep).join('/') : null,
    evidenceStatus: invocations.every(item => item.evidenceComplete) ? 'PASS' : 'REVIEW_REQUIRED',
    scope: 'DISPATCHED only means an engine adapter is eligible. A model family alone is not an engine claim. DECLARED requires an explicit model.engine/engines field or an executable 求解/引擎输入.json entry; USED_BY_SOLVER additionally requires a runtime invocation record whose output was consumed. A malformed engine-input file is an input error, never a silent non-claim.',
  };
}

module.exports = {
  inspectEngineUsage,
  engineOfDispatch,
  normalizeInvocation,
  statusForEngine,
  aggregateStatus,
  SUPPORTED_ENGINES,
};
