'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { dispatchModelPlan, createLocalProfessionalSolverRegistry } = require('./solver-registry');
const { modelQuestionLabels } = require('./question-progress');

const MODEL_PLAN_FILE = 'model-plan.json';

function emptyResult(reason, errors = [reason]) {
  return {
    schemaVersion: 'modeling-v3.model-plan-report.1',
    status: 'UNKNOWN',
    models: [],
    dispatch: [],
    unsupportedModels: [],
    errors,
    reason,
  };
}

function validateModelPlan(raw, options = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return emptyResult('MODEL_PLAN_NOT_OBJECT');
  if (!Array.isArray(raw.models) || raw.models.length === 0) return emptyResult('MODEL_PLAN_EMPTY');
  // Dispatch a shared model once. Keep the full list for question-level checks.
  const models = raw.models.map(model => {
    if (!model || typeof model !== 'object') return model;
    return { ...model, question: modelQuestionLabels(model)[0] };
  });
  const dispatch = dispatchModelPlan({ ...raw, models }, {
    registry: options.registry || createLocalProfessionalSolverRegistry(),
  });
  const unsupportedModels = dispatch
    .filter(x => x.reason === 'UNSUPPORTED_MODEL_FAMILY')
    .map(x => ({ modelId: x.modelId, declaredFamily: x.declaredFamily, reason: x.reason }));
  const errors = [];
  for (const model of models) {
    if (!model || typeof model !== 'object') {
      errors.push('MODEL_NOT_OBJECT');
      continue;
    }
    if (!model.id || !model.question) errors.push('MODEL_ID_OR_QUESTION_MISSING');
    if (!Array.isArray(model.assumptions) || model.assumptions.length === 0) {
      errors.push('MODEL_ASSUMPTIONS_MISSING:' + String(model.id || ''));
    }
    if (!Array.isArray(model.dataInputs) || model.dataInputs.length === 0) {
      errors.push('MODEL_DATA_INPUTS_MISSING:' + String(model.id || ''));
    }
  }
  const hasReview = dispatch.some(x => x.status === 'REVIEW_REQUIRED');
  const hasReviewReasons = dispatch.some(x => Array.isArray(x.reviewReasons) && x.reviewReasons.length);
  const hasUnknown = dispatch.some(x => x.status === 'UNKNOWN');
  const hasFail = dispatch.some(x => x.status === 'FAIL');
  const hasBlocked = dispatch.some(x => x.dispatch === 'BLOCKED');
  const status = hasFail
    ? 'FAIL'
    : errors.length || hasUnknown
      ? 'UNKNOWN'
      : hasReview || hasReviewReasons || hasBlocked
        ? 'REVIEW_REQUIRED'
        : 'PASS';
  return {
    schemaVersion: 'modeling-v3.model-plan-report.1',
    status,
    models,
    dispatch,
    unsupportedModels,
    errors: [...new Set(errors)],
    scope: 'Model-family organization and dispatch eligibility only; PASS is not scientific validation.',
  };
}

function readModelPlan(workDir) {
  const file = path.join(workDir, '求解', MODEL_PLAN_FILE);
  if (!fs.existsSync(file)) return emptyResult('MODEL_PLAN_MISSING', []);
  try {
    return validateModelPlan(JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')));
  } catch (error) {
    return emptyResult('MODEL_PLAN_UNPARSEABLE: ' + String(error.message || error));
  }
}

function writeModelPlanReport(workDir, report) {
  const out = path.join(workDir, '求解', 'model-plan-report.json');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify(report, null, 2) + '\n', 'utf8');
  return out;
}

module.exports = {
  MODEL_PLAN_FILE,
  validateModelPlan,
  readModelPlan,
  writeModelPlanReport,
};
