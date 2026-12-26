'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { resolvePointer } = require('./result-consistency');

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    return null;
  }
}

function text(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function numeric(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

const EVIDENCE_RESOLUTIONS = new Set(['problem-text', 'external', 'literature']);

function auditAmbiguity(workDir, ambiguity) {
  const id = text(ambiguity?.id) || '';
  const interpretations = Array.isArray(ambiguity?.interpretations) ? ambiguity.interpretations.filter(Boolean) : [];
  const entry = {
    id,
    status: 'PASS',
    reason: 'AMBIGUITY_RESOLVED',
    selected: text(ambiguity?.selected) || null,
    resolution: text(ambiguity?.resolution) || null,
    interpretations: [],
    difference: null,
  };
  if (!id) {
    entry.status = 'FAIL';
    entry.reason = 'AMBIGUITY_ID_MISSING';
    return entry;
  }
  if (interpretations.length < 2) {
    entry.status = 'FAIL';
    entry.reason = 'INTERPRETATION_INSUFFICIENT';
    return entry;
  }
  const ids = new Set();
  for (const item of interpretations) {
    const interpretationId = text(item?.id);
    if (!interpretationId) {
      entry.status = 'FAIL';
      entry.reason = 'INTERPRETATION_ID_MISSING';
      return entry;
    }
    if (ids.has(interpretationId)) {
      entry.status = 'FAIL';
      entry.reason = 'INTERPRETATION_ID_DUPLICATE';
      return entry;
    }
    ids.add(interpretationId);
    let value = null;
    let valueError = null;
    if (item.resultRef) {
      const resolved = resolvePointer(workDir, item.resultRef);
      value = resolved.ok ? numeric(resolved.value) : null;
      valueError = resolved.ok ? (value === null ? 'VALUE_NOT_NUMERIC' : null) : (resolved.reason || 'RESULT_UNRESOLVED');
    }
    entry.interpretations.push({
      id: interpretationId,
      label: text(item.label) || '',
      assumption: text(item.assumption) || '',
      modelRef: text(item.modelRef) || '',
      resultRef: item.resultRef || null,
      resultValue: value,
      resultError: valueError,
      evidence: item.evidence || null,
    });
  }
  for (const item of entry.interpretations) {
    if (item.resultRef && item.resultValue === null) {
      entry.status = 'FAIL';
      entry.reason = 'INTERPRETATION_RESULT_UNRESOLVED';
      return entry;
    }
  }
  if (!entry.selected) {
    entry.status = 'REVIEW_REQUIRED';
    entry.reason = 'AMBIGUITY_UNRESOLVED';
    return entry;
  }
  if (!ids.has(entry.selected)) {
    entry.status = 'FAIL';
    entry.reason = 'SELECTED_INTERPRETATION_UNKNOWN';
    return entry;
  }
  if (entry.resolution === 'review') {
    entry.status = 'REVIEW_REQUIRED';
    entry.reason = 'AMBIGUITY_REQUIRES_REVIEW';
    return entry;
  }
  if (EVIDENCE_RESOLUTIONS.has(entry.resolution)) {
    if (!text(ambiguity?.resolutionEvidence)) {
      entry.status = 'REVIEW_REQUIRED';
      entry.reason = 'AMBIGUITY_RESOLUTION_WITHOUT_EVIDENCE';
    }
    return entry;
  }
  if (entry.resolution === 'comparison') {
    const values = entry.interpretations.map(item => item.resultValue).filter(value => value !== null);
    if (values.length < 2) {
      entry.status = 'REVIEW_REQUIRED';
      entry.reason = 'AMBIGUITY_COMPARISON_INCOMPLETE';
      return entry;
    }
    const observed = Math.max(...values) - Math.min(...values);
    entry.difference = observed;
    const tolerance = numeric(ambiguity?.absoluteTolerance) ?? 0.01;
    const declared = numeric(ambiguity?.difference);
    if (declared === null) {
      entry.status = 'REVIEW_REQUIRED';
      entry.reason = 'AMBIGUITY_DIFFERENCE_NOT_RECORDED';
    } else if (Math.abs(declared - observed) > tolerance) {
      entry.status = 'FAIL';
      entry.reason = 'AMBIGUITY_DIFFERENCE_MISMATCH';
      entry.declaredDifference = declared;
      entry.observedDifference = observed;
      entry.tolerance = tolerance;
    }
    return entry;
  }
  entry.status = 'REVIEW_REQUIRED';
  entry.reason = 'AMBIGUITY_RESOLUTION_UNSUPPORTED';
  return entry;
}

function assessInterpretations(workDir) {
  const file = path.join(workDir, '求解', '题意歧义.json');
  if (!fs.existsSync(file)) {
    return {
      schemaVersion: 'modeling-v3.interpretation-audit.1',
      status: 'NOT_APPLICABLE',
      reason: 'INTERPRETATION_INPUT_MISSING',
      questions: [],
      problems: [],
      scope: 'Required only when the problem statement admits more than one reasonable interpretation.',
    };
  }
  const payload = readJson(file);
  if (!payload || !Array.isArray(payload.questions) || !payload.questions.length) {
    return {
      schemaVersion: 'modeling-v3.interpretation-audit.1',
      status: 'UNKNOWN',
      reason: 'INTERPRETATION_INPUT_INVALID',
      questions: [],
      problems: [{ status: 'UNKNOWN', reason: 'INTERPRETATION_INPUT_INVALID' }],
    };
  }
  const questions = [];
  const problems = [];
  for (const item of payload.questions) {
    const question = text(item?.question);
    const ambiguities = (Array.isArray(item?.ambiguities) ? item.ambiguities : [])
      .filter(Boolean)
      .map(ambiguity => auditAmbiguity(workDir, ambiguity));
    const status = ambiguities.some(x => x.status === 'FAIL')
      ? 'FAIL'
      : ambiguities.some(x => x.status === 'REVIEW_REQUIRED')
        ? 'REVIEW_REQUIRED'
        : ambiguities.some(x => x.status === 'UNKNOWN')
          ? 'UNKNOWN'
          : 'PASS';
    questions.push({ question, status, ambiguities });
    if (status !== 'PASS') {
      problems.push({ question, status, ambiguities: ambiguities.filter(x => x.status !== 'PASS') });
    }
  }
  return {
    schemaVersion: 'modeling-v3.interpretation-audit.1',
    status: problems.some(x => x.status === 'FAIL')
      ? 'FAIL'
      : problems.some(x => x.status === 'REVIEW_REQUIRED')
        ? 'REVIEW_REQUIRED'
        : problems.some(x => x.status === 'UNKNOWN')
          ? 'UNKNOWN'
          : 'PASS',
    questions,
    problems,
    scope: 'Unresolved or unevidenced interpretations remain REVIEW_REQUIRED; PASS does not prove the selected reading is uniquely correct.',
  };
}

module.exports = { assessInterpretations, auditAmbiguity };
