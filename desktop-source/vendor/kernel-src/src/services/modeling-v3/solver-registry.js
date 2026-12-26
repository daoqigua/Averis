'use strict';

const { canonicalFamily, getModelFamily, isKnownModelFamily, FAMILY_IDS } = require('./model-families');
const { recognizeModelStructure } = require('./structure-recognition');
const { validateAssumptionsAndParameters } = require('./assumptions');
const { createProfessionalSolverRegistry } = require('./professional-engines');

function normalizeAdapter(id, adapter) {
  if (!adapter || typeof adapter !== 'object') {
    throw new TypeError('solver adapter must be an object');
  }
  if (typeof adapter.solve !== 'function') {
    throw new TypeError('solver adapter ' + id + ' must expose solve()');
  }
  return {
    ...adapter,
    id: adapter.id || id,
    family: canonicalFamily(adapter.family || id),
  };
}

function createSolverRegistry(initial = []) {
  const adapters = new Map();
  const registry = {
    register(family, adapter) {
      const id = canonicalFamily(family);
      if (!id) throw new Error('UNSUPPORTED_MODEL_FAMILY: ' + family);
      if (adapters.has(id)) throw new Error('SOLVER_ALREADY_REGISTERED: ' + id);
      adapters.set(id, normalizeAdapter(id, adapter));
      return this;
    },
    resolve(family) {
      const id = canonicalFamily(family);
      return id ? adapters.get(id) || null : null;
    },
    list() {
      return [...adapters.values()].map(x => ({ ...x }));
    },
  };
  for (const item of initial) {
    if (item && item.family) registry.register(item.family, item);
  }
  return registry;
}

function createAgentSolverRegistry() {
  return createSolverRegistry(FAMILY_IDS.map(family => ({
    id: 'agent-' + family,
    family,
    kind: 'agent',
    async solve() {
      throw new Error('AGENT_EXECUTION_REQUIRED');
    },
  })));
}

function createLocalProfessionalSolverRegistry() {
  return createProfessionalSolverRegistry(createSolverRegistry);
}

function dispatchModelPlan(plan, options = {}) {
  const registry = options.registry || createLocalProfessionalSolverRegistry();
  const models = Array.isArray(plan?.models) ? plan.models : [];
  return models.map(model => {
    if (!model?.id || !model?.question) {
      return {
        modelId: model?.id || '',
        question: model?.question || '',
        declaredFamily: model?.family || null,
        status: 'UNKNOWN',
        dispatch: 'BLOCKED',
        reason: 'MODEL_ID_OR_QUESTION_MISSING',
      };
    }
    const familyId = canonicalFamily(model?.family);
    if (!familyId || !isKnownModelFamily(model?.family)) {
      return {
        modelId: model?.id || '',
        question: model?.question || '',
        declaredFamily: model?.family || null,
        status: 'UNKNOWN',
        dispatch: 'BLOCKED',
        reason: 'UNSUPPORTED_MODEL_FAMILY',
      };
    }
    const family = getModelFamily(familyId);
    if (model.requiresProfessionalJudgment === true) {
      return {
        modelId: model.id || '',
        question: model.question || '',
        declaredFamily: model.family,
        family: familyId,
        status: 'REVIEW_REQUIRED',
        dispatch: 'BLOCKED',
        reason: 'PROFESSIONAL_JUDGMENT_REQUIRED',
      };
    }
    const structure = recognizeModelStructure(model);
    if (structure.status === 'UNKNOWN') {
      return {
        modelId: model.id || '',
        question: model.question || '',
        declaredFamily: model.family,
        family: familyId,
        status: 'UNKNOWN',
        dispatch: 'BLOCKED',
        reason: structure.reasons[0] || 'MODEL_STRUCTURE_UNKNOWN',
        structure,
      };
    }
    if (structure.status === 'FAIL') {
      return {
        modelId: model.id || '',
        question: model.question || '',
        declaredFamily: model.family,
        family: familyId,
        status: 'FAIL',
        dispatch: 'BLOCKED',
        reason: 'DECLARED_FAMILY_MISMATCH',
        structure,
      };
    }
    const assumptionAudit = validateAssumptionsAndParameters(model);
    if (assumptionAudit.status === 'UNKNOWN') {
      return {
        modelId: model.id || '',
        question: model.question || '',
        declaredFamily: model.family,
        family: familyId,
        status: 'UNKNOWN',
        dispatch: 'BLOCKED',
        reason: assumptionAudit.errors[0] || 'MODEL_ASSUMPTIONS_INVALID',
        structure,
        assumptions: assumptionAudit,
      };
    }
    const evidence = model.evidence || {};
    if (evidence.status !== 'AVAILABLE' || !Array.isArray(evidence.caseIds) || evidence.caseIds.length === 0) {
      return {
        modelId: model.id || '',
        question: model.question || '',
        declaredFamily: model.family,
        family: familyId,
        status: 'UNKNOWN',
        dispatch: 'BLOCKED',
        reason: 'EVIDENCE_MISSING',
        structure,
        assumptions: assumptionAudit,
      };
    }
    const adapter = registry.resolve(familyId);
    if (!adapter) {
      return {
        modelId: model.id || '',
        question: model.question || '',
        declaredFamily: model.family,
        family: familyId,
        status: 'UNKNOWN',
        dispatch: 'BLOCKED',
        reason: 'NO_SOLVER_ADAPTER',
        structure,
        assumptions: assumptionAudit,
      };
    }
    const requiresReview = structure.status === 'REVIEW_REQUIRED' || assumptionAudit.status === 'REVIEW_REQUIRED';
    return {
      modelId: model.id || '',
      question: model.question || '',
      declaredFamily: model.family,
      family: familyId,
      familyLabel: family.label,
      status: 'READY',
      dispatch: requiresReview ? 'DISPATCHED_WITH_REVIEW' : 'DISPATCHED',
      solverId: adapter.id,
      solverKind: adapter.kind || 'registered',
      acceptedCaseTypes: family.caseTypes.slice(),
      reviewReasons: [...structure.reasons, ...assumptionAudit.reviewReasons],
      structure,
      assumptions: assumptionAudit,
    };
  });
}

module.exports = {
  createSolverRegistry,
  createAgentSolverRegistry,
  createLocalProfessionalSolverRegistry,
  dispatchModelPlan,
};
