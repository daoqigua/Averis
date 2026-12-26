'use strict';

const fs = require('node:fs');
const path = require('node:path');

const ENTITY_QUANTIFIERS = Object.freeze(['ALL', 'ANY', 'SUM', 'COUNT', 'MEAN']);

const TIME_OPERATORS = Object.freeze(['UNION', 'INTERSECTION', 'SUM']);

const QUANTIFIER_CUES = Object.freeze({
  ALL: ['全部', '所有', '任意', '每一', '均', '都', '同时', '共同'],
  ANY: ['至少一个', '任一', '之一', '或'],
  SUM: ['总和', '累计', '总时长', '之和', '相加', '合计'],
});

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    return null;
  }
}

function finite(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function quantifierCues(text) {
  const source = String(text || '');
  const hits = {};
  for (const [quantifier, cues] of Object.entries(QUANTIFIER_CUES)) {
    hits[quantifier] = cues.filter(cue => source.includes(cue));
  }
  const families = Object.keys(hits).filter(key => hits[key].length);
  return {
    hits,
    families,
    ambiguous: families.length > 1,
  };
}

function intervalOf(item) {
  if (!item || typeof item !== 'object') return null;
  const source = item.interval || item;
  const start = finite(source.start ?? source.from ?? source.begin);
  const end = finite(source.end ?? source.to ?? source.finish);
  if (start === null || end === null || end < start) return null;
  return { start, end };
}

function merge(intervals) {
  const sorted = intervals.slice().sort((a, b) => a.start - b.start || a.end - b.end);
  const out = [];
  for (const interval of sorted) {
    const last = out[out.length - 1];
    if (!last || interval.start > last.end) out.push({ ...interval });
    else last.end = Math.max(last.end, interval.end);
  }
  return out;
}

function measure(intervals) {
  return intervals.reduce((total, item) => total + Math.max(0, item.end - item.start), 0);
}

function intersect(a, b) {
  const out = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    const start = Math.max(a[i].start, b[j].start);
    const end = Math.min(a[i].end, b[j].end);
    if (start < end) out.push({ start, end });
    if (a[i].end < b[j].end) i += 1;
    else j += 1;
  }
  return out;
}

function normalizeEntities(entities) {
  if (!Array.isArray(entities) || !entities.length) return null;
  return entities.map((entity, index) => {
    const key = String(entity?.key ?? entity?.entityKey ?? entity?.id ?? '').trim()
      || 'entity-' + (index + 1);
    const intervals = Array.isArray(entity?.intervals)
      ? entity.intervals.map(intervalOf).filter(Boolean)
      : null;
    if (intervals) return { key, intervals: merge(intervals) };
    const value = finite(entity?.value ?? entity?.amount ?? entity?.quantity);
    if (value === null) return null;
    return { key, value };
  });
}

function computeObjective(objective, entities) {
  if (!objective || typeof objective !== 'object') {
    return { status: 'FAIL', errors: ['OBJECTIVE_NOT_OBJECT'] };
  }
  const quantifier = objective.entityQuantifier;
  if (!ENTITY_QUANTIFIERS.includes(quantifier)) {
    return { status: 'REVIEW_REQUIRED', errors: ['OBJECTIVE_QUANTIFIER_AMBIGUOUS'] };
  }
  const list = normalizeEntities(entities);
  if (!list || list.some(item => !item)) {
    return { status: 'FAIL', errors: ['OBJECTIVE_ENTITIES_INVALID'] };
  }
  const intervalEntities = list.every(item => Array.isArray(item.intervals));
  const numericEntities = list.every(item => !Array.isArray(item.intervals));
  if (!intervalEntities && !numericEntities) {
    return { status: 'FAIL', errors: ['OBJECTIVE_ENTITY_KIND_MIXED'] };
  }
  if (!intervalEntities && (quantifier === 'ALL' || quantifier === 'ANY')) {
    return { status: 'FAIL', errors: ['OBJECTIVE_INTERVAL_QUANTIFIER_REQUIRES_INTERVALS'] };
  }
  const perEntity = {};
  let value = 0;
  if (intervalEntities) {
    for (const entity of list) perEntity[entity.key] = measure(entity.intervals);
    if (quantifier === 'ALL') {
      let current = list[0].intervals;
      for (const entity of list.slice(1)) current = intersect(current, entity.intervals);
      value = measure(current);
    } else if (quantifier === 'ANY') {
      value = measure(merge(list.flatMap(entity => entity.intervals)));
    } else {
      const durations = Object.values(perEntity);
      if (quantifier === 'SUM') value = durations.reduce((a, b) => a + b, 0);
      else if (quantifier === 'COUNT') value = durations.filter(item => item > 0).length;
      else value = durations.reduce((a, b) => a + b, 0) / durations.length;
    }
  } else {
    for (const entity of list) perEntity[entity.key] = entity.value;
    const values = Object.values(perEntity);
    if (quantifier === 'SUM') value = values.reduce((a, b) => a + b, 0);
    else if (quantifier === 'COUNT') value = values.filter(item => item > 0).length;
    else if (quantifier === 'MEAN') value = values.reduce((a, b) => a + b, 0) / values.length;
  }
  return {
    status: 'PASS',
    objectiveId: objective.objectiveId || null,
    entityQuantifier: quantifier,
    entityKey: objective.entityKey || null,
    value,
    perEntity,
    unit: objective.unit || null,
  };
}

function fingerprint(objective) {
  return JSON.stringify([
    objective?.entityKey || '',
    objective?.entityQuantifier || '',
    objective?.timeOperator || '',
    objective?.unit || '',
    objective?.direction || '',
  ]);
}

function validateObjective(objective) {
  const errors = [];
  const reviews = [];
  if (!objective || typeof objective !== 'object' || Array.isArray(objective)) {
    return { status: 'FAIL', errors: ['OBJECTIVE_NOT_OBJECT'], reviews: [] };
  }
  if (typeof objective.objectiveId !== 'string' || !objective.objectiveId.trim()) {
    errors.push('OBJECTIVE_ID_INVALID');
  }
  if (typeof objective.question !== 'string' || !objective.question.trim()) {
    errors.push('OBJECTIVE_QUESTION_INVALID');
  }
  if (typeof objective.entityKey !== 'string' || !objective.entityKey.trim()) {
    errors.push('OBJECTIVE_ENTITY_KEY_INVALID');
  }
  if (!ENTITY_QUANTIFIERS.includes(objective.entityQuantifier)) {
    reviews.push('OBJECTIVE_QUANTIFIER_AMBIGUOUS');
  }
  if (objective.timeOperator !== undefined && !TIME_OPERATORS.includes(objective.timeOperator)) {
    errors.push('OBJECTIVE_TIME_OPERATOR_INVALID');
  }
  if (typeof objective.unit !== 'string') errors.push('OBJECTIVE_UNIT_INVALID');
  if (!objective.evidence || typeof objective.evidence !== 'object') {
    reviews.push('OBJECTIVE_QUANTIFIER_UNJUSTIFIED');
  } else if (!String(objective.evidence.clause || '').trim() || !String(objective.evidence.source || '').trim()) {
    reviews.push('OBJECTIVE_QUANTIFIER_UNJUSTIFIED');
  }
  if (!Array.isArray(objective.sourceReferences) || !objective.sourceReferences.length) {
    reviews.push('OBJECTIVE_SOURCE_REFERENCES_REQUIRED');
  }
  const status = errors.length ? 'FAIL' : reviews.length ? 'REVIEW_REQUIRED' : 'PASS';
  return { status, errors, reviews };
}

function checkQuantifierEvidence(objective, problemText) {
  const cues = quantifierCues(problemText);
  if (!cues.ambiguous) return { status: 'PASS', cues };
  const clause = String(objective?.evidence?.clause || '');
  const own = QUANTIFIER_CUES[objective?.entityQuantifier] || [];
  if (own.some(cue => clause.includes(cue))) return { status: 'PASS', cues };
  return { status: 'REVIEW_REQUIRED', reason: 'OBJECTIVE_QUANTIFIER_EVIDENCE_AMBIGUOUS', cues };
}

function normalizeObjectives(payload) {
  if (!payload || typeof payload !== 'object') return null;
  if (Array.isArray(payload)) return { objectives: payload, results: [] };
  const objectives = Array.isArray(payload.objectives) ? payload.objectives : null;
  if (!objectives) return null;
  return {
    objectives,
    results: Array.isArray(payload.results) ? payload.results : [],
  };
}

function assessObjectiveSemantics(workDir) {
  const candidates = [
    path.join(workDir, '求解', '目标语义.json'),
    path.join(workDir, '求解', 'objective-semantics.json'),
  ];
  const file = candidates.find(candidate => fs.existsSync(candidate));
  if (!file) {
    return {
      schemaVersion: 'modeling-v3.objective-semantics-audit.1',
      status: 'NOT_APPLICABLE',
      reason: 'OBJECTIVE_SEMANTICS_FILE_ABSENT',
      objectives: [],
      problems: [],
      scope: 'Optional declaration; absent files do not change historical behavior.',
    };
  }
  const payload = normalizeObjectives(readJson(file));
  if (!payload) {
    return {
      schemaVersion: 'modeling-v3.objective-semantics-audit.1',
      status: 'FAIL',
      reason: 'OBJECTIVE_SEMANTICS_PAYLOAD_INVALID',
      objectives: [],
      problems: [{ status: 'FAIL', reason: 'OBJECTIVE_SEMANTICS_PAYLOAD_INVALID' }],
    };
  }
  const problemPath = path.join(workDir, '题目', '题目内容.txt');
  const problemText = fs.existsSync(problemPath) ? fs.readFileSync(problemPath, 'utf8') : '';
  const index = {};
  const prints = new Map();
  const problems = [];
  const audits = [];
  for (const objective of payload.objectives) {
    const validation = validateObjective(objective);
    const entry = {
      objectiveId: objective?.objectiveId || null,
      question: objective?.question || null,
      entityQuantifier: objective?.entityQuantifier || null,
      status: validation.status,
      problems: [
        ...validation.errors.map(reason => ({ status: 'FAIL', reason })),
        ...validation.reviews.map(reason => ({ status: 'REVIEW_REQUIRED', reason })),
      ],
    };
    if (entry.objectiveId) {
      if (index[entry.objectiveId]) entry.problems.push({ status: 'FAIL', reason: 'OBJECTIVE_ID_DUPLICATE' });
      index[entry.objectiveId] = objective;
    }
    if (validation.status !== 'FAIL') {
      const key = fingerprint(objective);
      if (prints.has(key) && prints.get(key) !== entry.objectiveId) {
        entry.problems.push({ status: 'FAIL', reason: 'OBJECTIVE_FINGERPRINT_DUPLICATE' });
      }
      prints.set(key, entry.objectiveId);
    }
    const evidence = checkQuantifierEvidence(objective, problemText);
    if (evidence.status !== 'PASS') entry.problems.push(evidence);
    if (entry.problems.some(item => item.status === 'FAIL')) entry.status = 'FAIL';
    else if (entry.problems.length) entry.status = 'REVIEW_REQUIRED';
    audits.push(entry);
    for (const problem of entry.problems) problems.push({ objectiveId: entry.objectiveId, ...problem });
  }
  for (const result of payload.results) {
    const id = String(result?.objectiveId || '').trim();
    const objective = index[id];
    if (!id || !objective) {
      problems.push({ status: 'FAIL', reason: 'OBJECTIVE_RESULT_UNKNOWN_ID', objectiveId: id || null });
      continue;
    }
    if (result.metricDefinitionId && objective.metricDefinitionId
      && result.metricDefinitionId !== objective.metricDefinitionId) {
      problems.push({ status: 'FAIL', reason: 'OBJECTIVE_RESULT_METRIC_MISMATCH', objectiveId: id });
    }
    if (Array.isArray(result.entities)) {
      const computed = computeObjective(objective, result.entities);
      if (computed.status !== 'PASS') {
        problems.push({ status: computed.status === 'REVIEW_REQUIRED' ? 'REVIEW_REQUIRED' : 'FAIL', reason: computed.errors[0], objectiveId: id });
      } else {
        const declared = finite(result.value);
        const tolerance = finite(result.tolerance) ?? finite(objective.absoluteTolerance) ?? 0;
        if (declared !== null && Math.abs(declared - computed.value) > tolerance) {
          problems.push({
            status: 'FAIL',
            reason: 'OBJECTIVE_RESULT_VALUE_MISMATCH',
            objectiveId: id,
            detail: { declared, computed: computed.value, tolerance },
          });
        }
      }
    }
    for (const consumer of Array.isArray(result.consumers) ? result.consumers : []) {
      if (String(consumer?.objectiveId || '') !== id) {
        problems.push({ status: 'FAIL', reason: 'OBJECTIVE_CONSUMER_REFERENCE_MISMATCH', objectiveId: id });
      }
    }
  }
  const status = problems.some(item => item.status === 'FAIL')
    ? 'FAIL'
    : problems.length
      ? 'REVIEW_REQUIRED'
      : 'PASS';
  return {
    schemaVersion: 'modeling-v3.objective-semantics-audit.1',
    generatedAt: new Date().toISOString(),
    status,
    file: path.relative(workDir, file).replace(/\\/g, '/'),
    objectives: audits,
    problems,
    scope: 'Declares how per-entity evidence combines into the headline objective. SUM, ALL and ANY are different objectives and require different ids; ambiguity is REVIEW_REQUIRED, never resolved in favor of the better number.',
  };
}

module.exports = {
  ENTITY_QUANTIFIERS,
  TIME_OPERATORS,
  QUANTIFIER_CUES,
  quantifierCues,
  computeObjective,
  validateObjective,
  checkQuantifierEvidence,
  assessObjectiveSemantics,
};
