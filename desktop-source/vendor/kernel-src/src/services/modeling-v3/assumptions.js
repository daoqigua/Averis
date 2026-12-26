'use strict';

const ASSUMPTION_SOURCES = Object.freeze({
  problem: '题目明确给出',
  user: '用户提供',
  external: '外部可靠资料',
  'data-estimated': '数据估计',
  literature: '文献支持',
  modeler: '建模者自行假设',
  unknown: '系统无法确认',
});

const SOURCE_ALIASES = new Map([
  ['problem', 'problem'], ['题目', 'problem'], ['题面', 'problem'], ['given', 'problem'],
  ['user', 'user'], ['用户', 'user'], ['client', 'user'],
  ['external', 'external'], ['外部', 'external'], ['official', 'external'],
  ['data-estimated', 'data-estimated'], ['data', 'data-estimated'], ['数据估计', 'data-estimated'], ['estimated', 'data-estimated'],
  ['literature', 'literature'], ['文献', 'literature'],
  ['modeler', 'modeler'], ['assumption', 'modeler'], ['自行假设', 'modeler'], ['建模者', 'modeler'],
  ['unknown', 'unknown'], ['', 'unknown'], ['无法确认', 'unknown'],
]);

function canonicalSource(value) {
  return SOURCE_ALIASES.get(String(value || '').trim().toLowerCase()) || 'unknown';
}

function text(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function stringList(value) {
  return Array.isArray(value) ? value.map(String).map(x => x.trim()).filter(Boolean) : [];
}

function normalizeAssumption(raw, index, model) {
  if (typeof raw === 'string') {
    return {
      assumptionId: `${model?.id || 'model'}-A${index + 1}`,
      assumptionDescription: raw.trim(),
      assumptionSource: null,
      sourceType: 'unknown',
      justification: null,
      affectedQuestions: model?.question ? [model.question] : [],
      affectedParameters: [],
      validationMethod: null,
      sensitivityImpact: null,
      sourceDeclared: false,
    };
  }
  const item = raw && typeof raw === 'object' ? raw : {};
  const sourceType = canonicalSource(item.sourceType || item.assumptionSource);
  return {
    assumptionId: text(item.assumptionId) || `${model?.id || 'model'}-A${index + 1}`,
    assumptionDescription: text(item.assumptionDescription || item.description),
    assumptionSource: text(item.assumptionSource || item.source) || null,
    sourceType,
    justification: text(item.justification) || null,
    affectedQuestions: stringList(item.affectedQuestions).length ? stringList(item.affectedQuestions) : (model?.question ? [model.question] : []),
    affectedParameters: stringList(item.affectedParameters),
    validationMethod: text(item.validationMethod) || null,
    sensitivityImpact: text(item.sensitivityImpact) || null,
    sourceDeclared: true,
  };
}

function normalizeParameter(raw, index, model) {
  const item = typeof raw === 'string' ? { name: raw } : (raw && typeof raw === 'object' ? raw : {});
  const sourceType = canonicalSource(item.sourceType || item.parameterSource);
  return {
    parameterId: text(item.parameterId) || `${model?.id || 'model'}-P${index + 1}`,
    name: text(item.name || item.parameterName || item.id),
    value: item.value === undefined ? null : item.value,
    unit: text(item.unit) || null,
    sourceType,
    source: text(item.source || item.parameterSource) || null,
    justification: text(item.justification) || null,
    affectedQuestions: stringList(item.affectedQuestions).length ? stringList(item.affectedQuestions) : (model?.question ? [model.question] : []),
    sensitivityTested: item.sensitivityTested === true,
  };
}

function validateAssumptionsAndParameters(model) {
  const assumptions = (Array.isArray(model?.assumptions) ? model.assumptions : [])
    .map((item, index) => normalizeAssumption(item, index, model));
  const parameters = (Array.isArray(model?.parameters) ? model.parameters : [])
    .map((item, index) => normalizeParameter(item, index, model));
  const errors = [];
  const reviewReasons = [];
  if (!assumptions.length) errors.push('MODEL_ASSUMPTIONS_MISSING');
  for (const item of assumptions) {
    if (!item.assumptionDescription) errors.push(`ASSUMPTION_DESCRIPTION_MISSING:${item.assumptionId}`);
    if (!item.sourceDeclared) reviewReasons.push(`ASSUMPTION_SOURCE_NOT_DECLARED:${item.assumptionId}`);
    if (item.sourceType === 'unknown') reviewReasons.push(`ASSUMPTION_SOURCE_UNKNOWN:${item.assumptionId}`);
    if (item.sourceType === 'modeler' && !item.justification) {
      reviewReasons.push(`MODELER_ASSUMPTION_WITHOUT_JUSTIFICATION:${item.assumptionId}`);
    }
    if (item.sourceType === 'modeler' && !item.sensitivityImpact) {
      reviewReasons.push(`MODELER_ASSUMPTION_WITHOUT_SENSITIVITY:${item.assumptionId}`);
    }
    if (item.sourceType !== 'problem' && !item.validationMethod) {
      reviewReasons.push(`ASSUMPTION_WITHOUT_VALIDATION_METHOD:${item.assumptionId}`);
    }
  }
  for (const item of parameters) {
    if (!item.name) errors.push(`PARAMETER_NAME_MISSING:${item.parameterId}`);
    if (item.value === null) errors.push(`PARAMETER_VALUE_MISSING:${item.parameterId}`);
    if (item.sourceType === 'unknown') reviewReasons.push(`PARAMETER_SOURCE_UNKNOWN:${item.parameterId}`);
    if (item.sourceType === 'modeler' && !item.justification) {
      reviewReasons.push(`MODELER_PARAMETER_WITHOUT_JUSTIFICATION:${item.parameterId}`);
    }
    if (['modeler', 'data-estimated', 'external'].includes(item.sourceType) && !item.sensitivityTested) {
      reviewReasons.push(`ESTIMATED_PARAMETER_WITHOUT_SENSITIVITY:${item.parameterId}`);
    }
  }
  const status = errors.length
    ? 'UNKNOWN'
    : reviewReasons.length
      ? 'REVIEW_REQUIRED'
      : 'PASS';
  return {
    status,
    assumptions,
    parameters,
    errors: [...new Set(errors)],
    reviewReasons: [...new Set(reviewReasons)],
    scope: 'Assumption and parameter provenance only; PASS does not prove an assumption is true.',
  };
}

module.exports = {
  ASSUMPTION_SOURCES,
  canonicalSource,
  normalizeAssumption,
  normalizeParameter,
  validateAssumptionsAndParameters,
};
