'use strict';

const fs = require('node:fs');
const path = require('node:path');

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    return null;
  }
}

function positive(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
}

function nonNegative(value) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : null;
}

function firstPositive(...values) {
  for (const value of values) {
    const number = positive(value);
    if (number !== null) return number;
  }
  return null;
}

function lengthOf(value) {
  return Array.isArray(value) ? value.length : undefined;
}

// Dimensions are not an optimization-only concept. A model may record its
// free parameters, decision variables or state variables; at least one of the
// three must be present for the declaration to be checkable.
function recordedDimensions(evidence) {
  const explicit = evidence?.dimensions || evidence?.dimension;
  if (!explicit || typeof explicit !== 'object') return null;
  const variables = firstPositive(
    explicit.variables,
    explicit.decisionVariableCount,
    explicit.variableCount,
    explicit.parameterCount,
    explicit.unknownCount,
  );
  const constraints = nonNegative(explicit.constraints ?? explicit.constraintCount);
  const stateVariables = nonNegative(explicit.stateVariables ?? explicit.stateVariableCount);
  if (variables === null && constraints === null && stateVariables === null) return null;
  return {
    variables,
    constraints,
    stateVariables,
    allocatedVariables: nonNegative(explicit.allocatedVariables ?? explicit.allocatedVariableCount),
    basis: 'computation-evidence.dimensions',
  };
}

function inferredDimensions(evidence) {
  const arrays = evidence?.arrays;
  if (!arrays || typeof arrays !== 'object' || Array.isArray(arrays)) return null;
  const blocks = Object.entries(arrays)
    .map(([name, value]) => {
      const length = Array.isArray(value) ? value.length : positive(value);
      return length ? { name, length } : null;
    })
    .filter(Boolean);
  if (!blocks.length) return null;
  return {
    effectiveVariables: blocks.reduce((total, block) => total + block.length, 0),
    stateVariables: nonNegative(evidence?.stateVariables),
    timeSteps: Math.max(...blocks.map(block => block.length)),
    blocks,
    basis: 'computation-evidence.arrays(effective)',
  };
}

function declaredDimensions(model) {
  const quantities = model?.structure?.quantities || {};
  const variableCandidates = [
    ['decisionVariableCount', quantities.decisionVariableCount],
    ['variableCount', quantities.variableCount],
    ['parameterCount', quantities.parameterCount],
    ['unknownCount', quantities.unknownCount],
    ['decisionVariables', lengthOf(quantities.decisionVariables)],
    ['parameters', lengthOf(quantities.parameters)],
  ];
  let variables = null;
  let variableField = null;
  for (const [field, value] of variableCandidates) {
    const number = positive(value);
    if (number !== null) {
      variables = number;
      variableField = field;
      break;
    }
  }
  const constraints = nonNegative(
    quantities.constraintCount ?? lengthOf(quantities.constraints),
  );
  const stateVariables = nonNegative(
    quantities.stateVariableCount ?? lengthOf(quantities.stateVariables),
  );
  return { variables, variableField, constraints, stateVariables };
}

function hasDeclaredDimensions(declared) {
  return declared.variables !== null || declared.constraints !== null || declared.stateVariables !== null;
}

function fieldMismatch(declared, observed, field) {
  if (declared === null) return null;
  if (observed === null || observed === undefined) {
    return { field, declared, observed: null };
  }
  return declared === observed ? null : { field, declared, observed };
}

function assessModelDimensions(workDir, report) {
  const models = Array.isArray(report?.models) ? report.models : [];
  if (!models.length) {
    return { status: 'NOT_APPLICABLE', reason: 'MODEL_PLAN_MISSING', questions: [], problems: [] };
  }
  const questions = [];
  const problems = [];
  for (const model of models) {
    const question = String(model?.question || '');
    if (!question) continue;
    const declared = declaredDimensions(model);
    if (!hasDeclaredDimensions(declared)) {
      questions.push({
        question,
        modelId: model.id || '',
        status: 'NOT_APPLICABLE',
        reason: 'MODEL_DIMENSIONS_NOT_DECLARED',
        declared,
      });
      continue;
    }
    const evidencePath = path.join(workDir, '求解', question, '结果', 'computation-evidence.json');
    const evidence = fs.existsSync(evidencePath) ? readJson(evidencePath) : null;
    if (!evidence) {
      const entry = {
        question,
        modelId: model.id || '',
        status: 'UNKNOWN',
        reason: 'MODEL_DIMENSION_EVIDENCE_MISSING',
        declared,
      };
      questions.push(entry);
      problems.push({ question, modelId: entry.modelId, status: entry.status, reason: entry.reason, declared });
      continue;
    }
    const recorded = recordedDimensions(evidence);
    const inferred = inferredDimensions(evidence);
    if (!recorded) {
      const entry = {
        question,
        modelId: model.id || '',
        status: 'UNKNOWN',
        reason: 'MODEL_DIMENSION_NOT_RECORDED',
        declared,
        inferred,
        evidence: path.relative(workDir, evidencePath).split(path.sep).join('/'),
      };
      questions.push(entry);
      problems.push({ question, modelId: entry.modelId, status: entry.status, reason: entry.reason, declared, inferred });
      continue;
    }
    const mismatches = [
      fieldMismatch(declared.variables, recorded.variables, declared.variableField || 'variableCount'),
      fieldMismatch(declared.constraints, recorded.constraints, 'constraintCount'),
      fieldMismatch(declared.stateVariables, recorded.stateVariables, 'stateVariableCount'),
    ].filter(Boolean);
    const status = mismatches.length ? 'FAIL' : 'PASS';
    questions.push({
      question,
      modelId: model.id || '',
      status,
      reason: mismatches.length ? 'MODEL_DIMENSION_MISMATCH' : 'DIMENSIONS_AGREE',
      declared,
      observed: recorded,
      inferred,
      mismatches,
      evidence: path.relative(workDir, evidencePath).split(path.sep).join('/'),
    });
    if (mismatches.length) {
      problems.push({
        question,
        modelId: model.id || '',
        status: 'FAIL',
        reason: 'MODEL_DIMENSION_MISMATCH',
        mismatches,
        observed: recorded,
      });
    }
  }
  const applicable = questions.filter(item => item.status !== 'NOT_APPLICABLE');
  const status = applicable.some(item => item.status === 'FAIL')
    ? 'FAIL'
    : applicable.some(item => item.status === 'UNKNOWN')
      ? 'UNKNOWN'
      : applicable.length
        ? 'PASS'
        : 'NOT_APPLICABLE';
  return {
    schemaVersion: 'modeling-v3.model-dimensions.1',
    status,
    questions,
    problems,
    scope: 'Declared model dimensions must be copied from the solver-run evidence, not re-derived for the paper.',
  };
}

module.exports = { assessModelDimensions, declaredDimensions, recordedDimensions, inferredDimensions };
