'use strict';

const { canonicalFamily, getModelFamily } = require('./model-families');

const STATUS_ORDER = Object.freeze({
  FAIL: 0,
  REVIEW_REQUIRED: 1,
  UNKNOWN: 2,
  PASS: 3,
});

function list(value) {
  return Array.isArray(value) ? value.filter(Boolean) : [];
}

function positiveCount(value) {
  return Number.isFinite(Number(value)) && Number(value) > 0 ? Number(value) : 0;
}

function hasText(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function readFeatures(model) {
  const structure = model?.structure && typeof model.structure === 'object'
    ? model.structure
    : {};
  const quantities = structure.quantities || {};
  const relationships = structure.relationships || {};
  const data = structure.data || {};
  const evaluation = structure.evaluation || {};
  const prediction = structure.prediction || {};
  const statistics = structure.statistics || {};
  const objective = quantities.objective;
  const stateVariables = positiveCount(quantities.stateVariableCount || list(quantities.stateVariables).length);
  return {
    decisionVariables: positiveCount(quantities.decisionVariableCount || list(quantities.decisionVariables).length),
    objective: hasText(objective) || Boolean(objective && typeof objective === 'object'
      && !Array.isArray(objective) && Object.values(objective).some(hasText)),
    constraints: positiveCount(quantities.constraintCount || list(quantities.constraints).length),
    stateVariables,
    evaluationObjects: positiveCount(list(evaluation.objects).length || evaluation.objectCount),
    evaluationIndicators: positiveCount(list(evaluation.indicators).length || evaluation.indicatorCount),
    predictionTarget: hasText(prediction.target) || positiveCount(prediction.targetCount) > 0,
    predictionHorizon: positiveCount(prediction.horizon),
    historicalObservations: positiveCount(data.historicalObservationCount || data.observationCount),
    timeOrdered: data.timeOrdered === true,
    sampleSize: positiveCount(statistics.sampleSize || data.sampleSize),
    estimand: hasText(statistics.estimand),
    hypothesis: hasText(statistics.hypothesis),
    randomMechanism: relationships.randomness === true,
    dynamicTransition: relationships.dynamic === true
      || hasText(relationships.dynamic)
      || (relationships.dynamic !== false && stateVariables > 0 && hasText(relationships.transition))
      || positiveCount(relationships.differentialEquationCount) > 0,
    transition: relationships.transition,
    differentialEquations: positiveCount(relationships.differentialEquationCount),
    network: relationships.network === true || hasText(relationships.network),
    temporal: relationships.temporal === true,
    declaredRandomnessSource: hasText(relationships.randomnessSource)
      ? relationships.randomnessSource
      : hasText(structure.randomnessSource)
        ? structure.randomnessSource
        : hasText(data.randomnessSource)
          ? data.randomnessSource
          : null,
  };
}

function scoreCandidates(features) {
  const candidates = [];
  if (features.decisionVariables > 0 && (features.objective || features.constraints > 0)) {
    candidates.push({
      family: 'optimization',
      score: 0.55
        + (features.objective ? 0.2 : 0)
        + (features.constraints > 0 ? 0.15 : 0)
        + (features.network ? 0.1 : 0),
      evidence: {
        decisionVariables: features.decisionVariables,
        objective: features.objective,
        constraints: features.constraints,
        network: features.network,
      },
    });
  }
  if (features.predictionTarget && (features.historicalObservations > 0 || features.timeOrdered)) {
    candidates.push({
      family: 'prediction',
      score: 0.55
        + (features.timeOrdered ? 0.2 : 0)
        + (features.predictionHorizon > 0 ? 0.15 : 0)
        + (features.historicalObservations >= 10 ? 0.1 : 0),
      evidence: {
        target: features.predictionTarget,
        horizon: features.predictionHorizon,
        historicalObservations: features.historicalObservations,
        timeOrdered: features.timeOrdered,
      },
    });
  }
  if (features.evaluationObjects > 0 && features.evaluationIndicators > 0) {
    candidates.push({
      family: 'evaluation',
      score: 0.7 + (features.evaluationIndicators >= 2 ? 0.2 : 0) + (features.evaluationObjects >= 2 ? 0.1 : 0),
      evidence: {
        objects: features.evaluationObjects,
        indicators: features.evaluationIndicators,
      },
    });
  }
  if ((features.sampleSize > 0 && (features.estimand || features.hypothesis)) || (features.hypothesis && features.sampleSize > 0)) {
    candidates.push({
      family: 'statistics',
      score: 0.65 + (features.hypothesis ? 0.2 : 0) + (features.sampleSize >= 30 ? 0.15 : 0),
      evidence: {
        sampleSize: features.sampleSize,
        estimand: features.estimand,
        hypothesis: features.hypothesis,
      },
    });
  }
  const stateModel = features.stateVariables > 0 && (features.dynamicTransition || features.randomMechanism);
  const staticModel = !features.stateVariables && !features.dynamicTransition && !features.decisionVariables
    && features.objective && features.sampleSize > 0;
  const staticNetwork = staticModel && features.network && hasText(features.transition);
  const sampledScenario = staticModel && features.randomMechanism && Boolean(features.declaredRandomnessSource);
  if (stateModel || staticNetwork || sampledScenario) {
    candidates.push({
      family: 'simulation',
      score: 0.6
        + (features.dynamicTransition ? 0.2 : 0)
        + (features.differentialEquations > 0 ? 0.1 : 0)
        + (features.randomMechanism ? 0.1 : 0),
      evidence: {
        stateVariables: features.stateVariables,
        dynamicTransition: features.dynamicTransition,
        differentialEquations: features.differentialEquations,
        randomMechanism: features.randomMechanism,
        staticNetwork,
        sampledScenario,
      },
    });
  }
  return candidates.sort((a, b) => b.score - a.score || a.family.localeCompare(b.family));
}

function recognizeModelStructure(model) {
  const declaredFamily = canonicalFamily(model?.family);
  if (!model?.structure || typeof model.structure !== 'object') {
    return {
      status: 'UNKNOWN',
      declaredFamily: model?.family || null,
      canonicalFamily: declaredFamily,
      selectedFamilies: [],
      candidates: [],
      excluded: [],
      features: null,
      reasons: ['MODEL_STRUCTURE_MISSING'],
      limitations: ['未提供变量、目标、约束、数据关系或动态关系，不能仅凭模型族标签派发求解器。'],
      mismatch: false,
    };
  }
  const features = readFeatures(model);
  const candidates = scoreCandidates(features);
  const selectedFamilies = candidates.filter(x => x.score >= 0.6).map(x => x.family);
  const excluded = candidates
    .filter(x => x.score < 0.6)
    .map(x => ({ family: x.family, reason: 'STRUCTURAL_EVIDENCE_INSUFFICIENT', score: x.score }));
  const reasons = [];
  let status = 'PASS';
  let mismatch = false;
  if (!declaredFamily) {
    status = 'UNKNOWN';
    reasons.push('DECLARED_MODEL_FAMILY_UNKNOWN');
  } else if (!selectedFamilies.length) {
    status = 'UNKNOWN';
    reasons.push('NO_SUPPORTED_STRUCTURE_IDENTIFIED');
  } else if (!selectedFamilies.includes(declaredFamily)) {
    status = 'FAIL';
    mismatch = true;
    reasons.push('DECLARED_FAMILY_MISMATCH');
  }
  if (features.randomMechanism && !features.declaredRandomnessSource) {
    if (status === 'PASS') status = 'REVIEW_REQUIRED';
    reasons.push('RANDOM_MECHANISM_SOURCE_UNSPECIFIED');
  }
  if (features.evaluationObjects > 0 && features.evaluationIndicators === 0) {
    if (status === 'PASS') status = 'REVIEW_REQUIRED';
    reasons.push('EVALUATION_INDICATORS_MISSING');
  }
  return {
    status,
    declaredFamily: model.family,
    canonicalFamily: declaredFamily,
    selectedFamilies,
    candidates,
    excluded,
    features,
    reasons,
    limitations: status === 'PASS'
      ? ['结构识别只证明声明与已记录数学要素一致，不证明模型选择最优。']
      : ['结构证据不足或与声明不一致，不能直接派发求解器。'],
    mismatch,
    decision: {
      identifiedStructure: {
        decisionVariables: features.decisionVariables,
        objective: features.objective,
        constraints: features.constraints,
        stateVariables: features.stateVariables,
        evaluationObjects: features.evaluationObjects,
        evaluationIndicators: features.evaluationIndicators,
        predictionTarget: features.predictionTarget,
        sampleSize: features.sampleSize,
        dynamic: features.dynamicTransition,
        random: features.randomMechanism,
      },
      selectedFamily: declaredFamily,
      chosenBecause: candidates.find(x => x.family === declaredFamily)?.evidence || null,
      alternatives: candidates.filter(x => x.family !== declaredFamily).map(x => ({
        family: x.family,
        score: x.score,
        reason: x.score >= 0.6 ? 'POSSIBLE_COMODEL' : 'INSUFFICIENT_STRUCTURE',
      })),
      assumptions: list(model.assumptions).map(x => typeof x === 'string' ? x : x?.assumptionDescription || x?.description),
      parameterSources: list(model.parameters).map(x => x?.sourceType || 'unknown'),
      applicableConditions: list(model.structure.applicableConditions),
      limitations: list(model.structure.limitations),
    },
  };
}

function deriveStructureStatus(results) {
  const statuses = list(results).map(x => x.status);
  if (statuses.includes('FAIL')) return 'FAIL';
  if (statuses.includes('REVIEW_REQUIRED')) return 'REVIEW_REQUIRED';
  if (!statuses.length || statuses.includes('UNKNOWN')) return 'UNKNOWN';
  return statuses.every(x => x === 'PASS') ? 'PASS' : 'UNKNOWN';
}

function betterStatus(a, b) {
  return (STATUS_ORDER[a] ?? -1) <= (STATUS_ORDER[b] ?? -1) ? a : b;
}

module.exports = {
  recognizeModelStructure,
  deriveStructureStatus,
  betterStatus,
  readFeatures,
  scoreCandidates,
};
