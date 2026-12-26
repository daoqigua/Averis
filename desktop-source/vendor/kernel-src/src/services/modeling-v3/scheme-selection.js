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

function text(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function numeric(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function metricOf(candidate, rule) {
  if (rule === 'worst-case') {
    return numeric(candidate?.robustness?.worstCase ?? candidate?.worstCase);
  }
  return numeric(candidate?.value ?? candidate?.objectiveValue);
}

function isFeasible(candidate) {
  return candidate?.feasible !== false;
}

function assessQuestion(item) {
  const question = text(item?.question);
  const sense = text(item?.objective?.sense || item?.sense || 'minimize').toLowerCase();
  const rule = text(item?.selectionRule || item?.rule || 'best-value').toLowerCase();
  const tolerance = numeric(item?.absoluteTolerance ?? item?.tolerance) ?? 0;
  const candidates = Array.isArray(item?.candidates) ? item.candidates.filter(Boolean) : [];
  const entry = {
    question,
    sense,
    rule,
    tolerance,
    status: 'PASS',
    reason: 'CANDIDATE_SELECTED',
    selected: null,
    ranking: [],
    problems: [],
  };
  if (!question) {
    entry.status = 'FAIL';
    entry.reason = 'QUESTION_MISSING';
    return entry;
  }
  if (!['minimize', 'maximize'].includes(sense)) {
    entry.status = 'FAIL';
    entry.reason = 'OBJECTIVE_SENSE_INVALID';
    return entry;
  }
  if (!['best-value', 'worst-case'].includes(rule)) {
    entry.status = 'FAIL';
    entry.reason = 'SELECTION_RULE_UNSUPPORTED';
    return entry;
  }
  if (!candidates.length) {
    entry.status = 'FAIL';
    entry.reason = 'CANDIDATES_MISSING';
    return entry;
  }
  const seen = new Set();
  const duplicates = [];
  for (const candidate of candidates) {
    const id = text(candidate?.id);
    if (!id) {
      entry.status = 'FAIL';
      entry.reason = 'CANDIDATE_ID_MISSING';
      continue;
    }
    if (seen.has(id)) duplicates.push(id);
    seen.add(id);
  }
  if (duplicates.length) {
    entry.status = 'FAIL';
    entry.reason = 'CANDIDATE_ID_DUPLICATE';
    entry.detail = { duplicateIds: [...new Set(duplicates)] };
    return entry;
  }
  if (entry.status === 'FAIL') return entry;

  const directional = (a, b) => (sense === 'minimize' ? a - b : b - a);
  const feasible = candidates.filter(isFeasible);
  if (!feasible.length) {
    entry.status = 'FAIL';
    entry.reason = 'NO_FEASIBLE_CANDIDATE';
    entry.ranking = candidates.map(candidate => ({
      id: text(candidate.id),
      feasible: false,
      metric: metricOf(candidate, rule),
      value: numeric(candidate.value ?? candidate.objectiveValue),
    }));
    return entry;
  }

  const scored = [];
  for (const candidate of feasible) {
    const metric = metricOf(candidate, rule);
    if (metric === null) {
      entry.status = 'FAIL';
      entry.reason = rule === 'worst-case' ? 'CANDIDATE_ROBUSTNESS_MISSING' : 'CANDIDATE_VALUE_MISSING';
      entry.detail = { candidateId: text(candidate.id) };
      return entry;
    }
    scored.push({
      id: text(candidate.id),
      feasible: true,
      metric,
      value: numeric(candidate.value ?? candidate.objectiveValue),
      round: candidate.round,
      preferred: candidate.preferred === true,
    });
  }
  scored.sort((a, b) => directional(a.metric, b.metric) || a.id.localeCompare(b.id));
  const best = scored[0].metric;
  const tied = scored.filter(candidate => Math.abs(candidate.metric - best) <= tolerance + 1e-12);
  let chosen = tied[0];
  if (tied.length > 1) {
    const preferred = tied.find(candidate => candidate.preferred) || tied.find(candidate => candidate.id === text(item.preferred));
    if (preferred) {
      chosen = preferred;
      entry.reason = 'CANDIDATE_SELECTED_BY_DECLARED_PREFERENCE';
    } else if (rule === 'worst-case') {
      const byValue = [...tied].sort((a, b) => directional(a.value ?? Infinity, b.value ?? Infinity));
      if (byValue.length > 1 && byValue[0].value !== null && byValue[0].value !== byValue[1].value) {
        chosen = byValue[0];
        entry.reason = 'CANDIDATE_SELECTED_BY_SECONDARY_VALUE';
      }
    }
    if (chosen === tied[0] && !preferred && !(rule === 'worst-case' && chosen.value !== null)) {
      entry.status = 'REVIEW_REQUIRED';
      entry.reason = 'CANDIDATE_TIE_UNRESOLVED';
      entry.detail = { tiedIds: tied.map(candidate => candidate.id), metric: best, tolerance };
    }
  }
  entry.selected = chosen.id;
  entry.ranking = [
    ...scored,
    ...candidates.filter(candidate => !isFeasible(candidate)).map(candidate => ({
      id: text(candidate.id),
      feasible: false,
      metric: metricOf(candidate, rule),
      value: numeric(candidate.value ?? candidate.objectiveValue),
    })),
  ];
  const declared = text(item.selected || item.selectedId);
  if (declared && declared !== chosen.id) {
    entry.status = 'FAIL';
    entry.reason = 'DECLARED_SELECTION_MISMATCH';
    entry.detail = { declared, computed: chosen.id };
  }
  return entry;
}

function assessSchemeSelection(workDir) {
  const file = path.join(workDir, '求解', '方案选择.json');
  if (!fs.existsSync(file)) {
    return {
      schemaVersion: 'modeling-v3.scheme-selection.1',
      status: 'NOT_APPLICABLE',
      reason: 'SCHEME_SELECTION_INPUT_MISSING',
      questions: [],
      problems: [],
      scope: 'Required only when a question declares more than one candidate scheme.',
    };
  }
  const payload = readJson(file);
  if (!payload || !Array.isArray(payload.questions) || !payload.questions.length) {
    return {
      schemaVersion: 'modeling-v3.scheme-selection.1',
      status: 'UNKNOWN',
      reason: 'SCHEME_SELECTION_INPUT_INVALID',
      questions: [],
      problems: [{ status: 'UNKNOWN', reason: 'SCHEME_SELECTION_INPUT_INVALID' }],
    };
  }
  const questions = payload.questions.map(assessQuestion);
  const problems = [];
  for (const entry of questions) {
    if (entry.status !== 'PASS') {
      problems.push({
        question: entry.question,
        status: entry.status,
        reason: entry.reason,
        detail: entry.detail || null,
      });
    }
  }
  const status = questions.some(entry => entry.status === 'FAIL')
    ? 'FAIL'
    : questions.some(entry => entry.status === 'REVIEW_REQUIRED')
      ? 'REVIEW_REQUIRED'
      : questions.some(entry => entry.status === 'UNKNOWN')
        ? 'UNKNOWN'
        : 'PASS';
  return {
    schemaVersion: 'modeling-v3.scheme-selection.1',
    status,
    questions,
    problems,
    scope: 'Selection must be feasible, reproducible from declared values, and explained when candidates tie.',
  };
}

module.exports = { assessSchemeSelection, assessQuestion, metricOf };
