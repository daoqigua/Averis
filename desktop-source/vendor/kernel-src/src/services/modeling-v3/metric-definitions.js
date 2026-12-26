'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const OPERATORS = Object.freeze([
  'SUM',
  'MEAN',
  'MIN',
  'MAX',
  'UNION',
  'INTERSECTION',
  'COUNT',
  'WEIGHTED_SUM',
]);

const DIRECTIONS = Object.freeze([
  'HIGHER_IS_BETTER',
  'LOWER_IS_BETTER',
  'NEUTRAL',
  'NONE',
]);

const OVERLAP_POLICIES = Object.freeze([
  'UNION',
  'INTERSECTION',
  'SUM',
  'MAX',
  'REPLACE',
  'ERROR',
  'NONE',
]);

const BOUNDARY_POLICIES = Object.freeze([
  'INCLUSIVE',
  'EXCLUSIVE',
  'HALF_OPEN',
  'NONE',
]);

const REQUIRED_FIELDS = Object.freeze([
  'metricDefinitionId',
  'metricName',
  'unit',
  'direction',
  'aggregationLevel',
  'aggregationOperator',
  'groupingKeys',
  'timeDomain',
  'overlapPolicy',
  'boundaryPolicy',
  'sourceReferences',
]);

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    return null;
  }
}

function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (!value || typeof value !== 'object') return value;
  const out = {};
  for (const key of Object.keys(value).sort()) out[key] = canonicalize(value[key]);
  return out;
}

function hashValue(value) {
  return crypto.createHash('sha256')
    .update(JSON.stringify(canonicalize(value)))
    .digest('hex');
}

function definitionFingerprint(definition) {
  return hashValue({
    metricName: definition.metricName,
    aggregationLevel: definition.aggregationLevel,
    aggregationOperator: definition.aggregationOperator,
    groupingKeys: definition.groupingKeys || [],
    timeDomain: definition.timeDomain || null,
    overlapPolicy: definition.overlapPolicy,
    boundaryPolicy: definition.boundaryPolicy,
  });
}

function normalizeDefinitions(payload) {
  if (Array.isArray(payload)) return payload;
  if (payload && Array.isArray(payload.definitions)) return payload.definitions;
  return null;
}

function normalizeResults(payload) {
  if (Array.isArray(payload)) return payload;
  if (payload && Array.isArray(payload.results)) return payload.results;
  return null;
}

function validateDefinition(definition) {
  const errors = [];
  if (!definition || typeof definition !== 'object' || Array.isArray(definition)) {
    return { status: 'FAIL', errors: ['METRIC_DEFINITION_NOT_OBJECT'] };
  }
  for (const field of REQUIRED_FIELDS) {
    if (definition[field] === undefined || definition[field] === null) {
      errors.push('METRIC_FIELD_MISSING:' + field);
    }
  }
  if (typeof definition.metricDefinitionId !== 'string' || !definition.metricDefinitionId.trim()) {
    errors.push('METRIC_DEFINITION_ID_INVALID');
  }
  if (typeof definition.metricName !== 'string' || !definition.metricName.trim()) {
    errors.push('METRIC_NAME_INVALID');
  }
  if (typeof definition.unit !== 'string') errors.push('METRIC_UNIT_INVALID');
  if (!DIRECTIONS.includes(definition.direction)) errors.push('METRIC_DIRECTION_INVALID');
  if (typeof definition.aggregationLevel !== 'string' || !definition.aggregationLevel.trim()) {
    errors.push('METRIC_AGGREGATION_LEVEL_INVALID');
  }
  if (!OPERATORS.includes(definition.aggregationOperator)) errors.push('METRIC_OPERATOR_INVALID');
  if (!Array.isArray(definition.groupingKeys)) errors.push('METRIC_GROUPING_KEYS_INVALID');
  if (!definition.timeDomain || typeof definition.timeDomain !== 'object' || Array.isArray(definition.timeDomain)) {
    errors.push('METRIC_TIME_DOMAIN_INVALID');
  }
  if (!OVERLAP_POLICIES.includes(definition.overlapPolicy)) errors.push('METRIC_OVERLAP_POLICY_INVALID');
  if (!BOUNDARY_POLICIES.includes(definition.boundaryPolicy)) errors.push('METRIC_BOUNDARY_POLICY_INVALID');
  if (!Array.isArray(definition.sourceReferences)) errors.push('METRIC_SOURCE_REFERENCES_INVALID');
  if (definition.aggregationOperator === 'WEIGHTED_SUM'
    && (!definition.weights || typeof definition.weights !== 'object')) {
    errors.push('METRIC_WEIGHTS_REQUIRED');
  }
  return { status: errors.length ? 'FAIL' : 'PASS', errors };
}

function validateMetricDefinitions(payload) {
  const definitions = normalizeDefinitions(payload);
  if (!definitions) {
    return {
      schemaVersion: 'modeling-v3.metric-definition-set.1',
      status: 'UNKNOWN',
      definitions: [],
      errors: ['METRIC_DEFINITIONS_NOT_ARRAY'],
      index: {},
    };
  }
  const errors = [];
  const index = {};
  const fingerprints = new Map();
  definitions.forEach((definition, position) => {
    const check = validateDefinition(definition);
    for (const error of check.errors) errors.push(error + '@' + position);
    const id = definition?.metricDefinitionId;
    if (typeof id === 'string' && id.trim()) {
      if (index[id]) errors.push('METRIC_DEFINITION_ID_DUPLICATE:' + id);
      else index[id] = definition;
    }
    if (check.status === 'PASS') {
      const fingerprint = definitionFingerprint(definition);
      if (fingerprints.has(fingerprint) && fingerprints.get(fingerprint) !== id) {
        errors.push('METRIC_DEFINITION_FINGERPRINT_DUPLICATE:' + id);
      }
      fingerprints.set(fingerprint, id);
    }
  });
  return {
    schemaVersion: 'modeling-v3.metric-definition-set.1',
    status: errors.length ? 'FAIL' : 'PASS',
    definitions,
    index,
    fingerprints: Object.fromEntries([...fingerprints.entries()]),
    errors: [...new Set(errors)],
    scope: 'Definitions must exist before results; different aggregation scopes require different ids.',
  };
}

function numeric(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function observationValue(observation) {
  if (typeof observation === 'number') return observation;
  if (observation && typeof observation === 'object') {
    const value = numeric(observation.value ?? observation.amount ?? observation.quantity);
    return value;
  }
  return null;
}

function observationWeight(observation, definition, position) {
  if (observation && typeof observation === 'object' && observation.weight !== undefined) {
    return numeric(observation.weight) ?? 0;
  }
  if (definition.weights) {
    if (Array.isArray(definition.weights)) return numeric(definition.weights[position]) ?? 0;
    if (definition.weights.default !== undefined) return numeric(definition.weights.default) ?? 0;
  }
  return 1;
}

function intervalOf(observation) {
  if (!observation || typeof observation !== 'object') return null;
  const source = observation.interval || observation;
  const start = numeric(source.start ?? source.from ?? source.begin);
  const end = numeric(source.end ?? source.to ?? source.finish);
  if (start === null || end === null || end < start) return null;
  return { start, end };
}

function mergeIntervals(intervals) {
  const sorted = intervals.slice().sort((a, b) => a.start - b.start || a.end - b.end);
  const merged = [];
  for (const interval of sorted) {
    const last = merged[merged.length - 1];
    if (!last || interval.start > last.end) merged.push({ ...interval });
    else last.end = Math.max(last.end, interval.end);
  }
  return merged;
}

function intervalMeasure(intervals) {
  return intervals.reduce((total, item) => total + Math.max(0, item.end - item.start), 0);
}

function applyTimeDomain(intervals, definition) {
  const domain = definition.timeDomain || {};
  const start = numeric(domain.start ?? domain.from);
  const end = numeric(domain.end ?? domain.to);
  if (start === null && end === null) return intervals;
  return intervals
    .map(item => ({
      start: Math.max(item.start, start === null ? item.start : start),
      end: Math.min(item.end, end === null ? item.end : end),
    }))
    .filter(item => item.end >= item.start);
}

function computeMetric(definition, observations, options = {}) {
  const check = validateDefinition(definition);
  if (check.status !== 'PASS') {
    return { status: 'FAIL', errors: check.errors, metricDefinitionId: definition?.metricDefinitionId || null };
  }
  const list = Array.isArray(observations) ? observations : [];
  const operator = definition.aggregationOperator;
  const groupingKeys = Array.isArray(definition.groupingKeys) ? definition.groupingKeys : [];
  const tolerance = numeric(options.tolerance ?? definition.absoluteTolerance) ?? 0;

  const computeGroup = (subset) => {
    if (operator === 'UNION' || operator === 'INTERSECTION') {
      const intervals = subset.map(intervalOf).filter(Boolean);
      if (!intervals.length) return { value: 0, sampleCount: 0, intervals: [] };
      const clipped = applyTimeDomain(intervals, definition);
      if (operator === 'UNION') {
        const merged = mergeIntervals(clipped);
        return { value: intervalMeasure(merged), sampleCount: clipped.length, intervals: merged };
      }
      let start = clipped[0].start;
      let end = clipped[0].end;
      for (const item of clipped.slice(1)) {
        start = Math.max(start, item.start);
        end = Math.min(end, item.end);
        if (end < start) break;
      }
      return {
        value: Math.max(0, end - start),
        sampleCount: clipped.length,
        intervals: end >= start ? [{ start, end }] : [],
      };
    }
    const values = subset.map(observationValue).filter(value => value !== null);
    if (!values.length) return { value: 0, sampleCount: 0 };
    if (operator === 'SUM') return { value: values.reduce((a, b) => a + b, 0), sampleCount: values.length };
    if (operator === 'MEAN') return { value: values.reduce((a, b) => a + b, 0) / values.length, sampleCount: values.length };
    if (operator === 'MIN') return { value: Math.min(...values), sampleCount: values.length };
    if (operator === 'MAX') return { value: Math.max(...values), sampleCount: values.length };
    if (operator === 'COUNT') return { value: values.length, sampleCount: values.length };
    if (operator === 'WEIGHTED_SUM') {
      let numerator = 0;
      let denominator = 0;
      subset.forEach((observation, position) => {
        const value = observationValue(observation);
        if (value === null) return;
        const weight = observationWeight(observation, definition, position);
        numerator += value * weight;
        denominator += weight;
      });
      return {
        value: numerator,
        weightSum: denominator,
        normalizedValue: denominator ? numerator / denominator : null,
        sampleCount: values.length,
      };
    }
    return { value: 0, sampleCount: 0 };
  };

  const groups = {};
  if (groupingKeys.length) {
    for (const observation of list) {
      const key = groupingKeys
        .map(name => String(observation?.group?.[name] ?? observation?.[name] ?? ''))
        .join('|');
      if (!groups[key]) groups[key] = [];
      groups[key].push(observation);
    }
  } else {
    groups.__all__ = list;
  }
  const computedGroups = {};
  for (const [key, subset] of Object.entries(groups)) computedGroups[key] = computeGroup(subset);
  const all = computeGroup(list);
  return {
    status: 'PASS',
    errors: [],
    metricDefinitionId: definition.metricDefinitionId,
    metricName: definition.metricName,
    unit: definition.unit,
    direction: definition.direction,
    aggregationLevel: definition.aggregationLevel,
    aggregationOperator: operator,
    groupingKeys,
    overlapPolicy: definition.overlapPolicy,
    boundaryPolicy: definition.boundaryPolicy,
    tolerance,
    value: all.value,
    normalizedValue: all.normalizedValue ?? null,
    weightSum: all.weightSum ?? null,
    sampleCount: all.sampleCount,
    groups: Object.fromEntries(Object.entries(computedGroups).map(([key, value]) => [key, {
      value: value.value,
      sampleCount: value.sampleCount,
      intervals: value.intervals || null,
    }])),
    inputDigest: hashValue(list),
  };
}

function resultConsumers(result) {
  const consumers = [];
  if (Array.isArray(result?.consumers)) consumers.push(...result.consumers.filter(Boolean));
  if (Array.isArray(result?.references)) consumers.push(...result.references.filter(Boolean));
  return consumers;
}

function consumerMetricId(consumer) {
  if (!consumer || typeof consumer !== 'object') return '';
  return String(consumer.metricDefinitionId || consumer.metricId || '').trim();
}

function auditResults(definitions, results) {
  const problems = [];
  const audited = [];
  const index = definitions.index || {};
  for (const result of results) {
    const entry = {
      metricDefinitionId: String(result?.metricDefinitionId || ''),
      question: String(result?.question || ''),
      status: 'PASS',
      reasons: [],
      computed: null,
    };
    if (!entry.metricDefinitionId) {
      entry.status = 'FAIL';
      entry.reasons.push('METRIC_RESULT_DEFINITION_ID_MISSING');
    } else if (!index[entry.metricDefinitionId]) {
      entry.status = 'FAIL';
      entry.reasons.push('METRIC_RESULT_UNKNOWN_DEFINITION');
    }
    const definition = index[entry.metricDefinitionId];
    if (definition) {
      if (result?.aggregationLevel && result.aggregationLevel !== definition.aggregationLevel) {
        entry.status = 'FAIL';
        entry.reasons.push('METRIC_AGGREGATION_LEVEL_MISMATCH');
      }
      if (result?.aggregationOperator && result.aggregationOperator !== definition.aggregationOperator) {
        entry.status = 'FAIL';
        entry.reasons.push('METRIC_AGGREGATION_OPERATOR_MISMATCH');
      }
      if (Array.isArray(result?.observations)) {
        const computed = computeMetric(definition, result.observations);
        entry.computed = computed;
        if (computed.status !== 'PASS') {
          entry.status = 'FAIL';
          entry.reasons.push(...computed.errors);
        } else {
          const declared = numeric(result.value);
          const tolerance = numeric(result.absoluteTolerance ?? definition.absoluteTolerance) ?? 0;
          if (declared !== null && Math.abs(declared - computed.value) > tolerance) {
            entry.status = 'FAIL';
            entry.reasons.push('METRIC_RESULT_VALUE_MISMATCH');
            entry.detail = { declared, computed: computed.value, tolerance };
          }
        }
      }
      for (const consumer of resultConsumers(result)) {
        const referenced = consumerMetricId(consumer);
        if (!referenced) {
          entry.status = 'FAIL';
          entry.reasons.push('METRIC_CONSUMER_DEFINITION_ID_MISSING');
        } else if (referenced !== entry.metricDefinitionId) {
          entry.status = 'FAIL';
          entry.reasons.push('METRIC_CONSUMER_REFERENCE_MISMATCH');
          entry.detail = { ...(entry.detail || {}), consumer: consumer.kind || consumer.type || 'unknown', referenced };
        }
      }
      const compared = Array.isArray(result?.comparedWith) ? result.comparedWith : [];
      for (const otherId of compared) {
        const other = index[otherId];
        if (!other) {
          entry.status = 'FAIL';
          entry.reasons.push('METRIC_COMPARISON_UNKNOWN_DEFINITION');
          continue;
        }
        const sameMetric = other.metricName === definition.metricName;
        const differentScope = other.aggregationLevel !== definition.aggregationLevel
          || other.aggregationOperator !== definition.aggregationOperator
          || JSON.stringify(other.groupingKeys || []) !== JSON.stringify(definition.groupingKeys || []);
        if (sameMetric && differentScope && !String(result?.comparisonJustification || '').trim()) {
          entry.status = 'FAIL';
          entry.reasons.push('MIXED_AGGREGATION_COMPARISON_WITHOUT_JUSTIFICATION');
          entry.detail = { ...(entry.detail || {}), comparedWith: otherId };
        }
      }
    }
    entry.reasons = [...new Set(entry.reasons)];
    if (entry.status !== 'PASS') problems.push({ ...entry });
    audited.push(entry);
  }
  return { audited, problems };
}

function readOptional(workDir, names) {
  for (const name of names) {
    const file = path.join(workDir, ...name.split('/'));
    if (fs.existsSync(file)) return { file, payload: readJson(file) };
  }
  return null;
}

function assessMetricContract(workDir, options = {}) {
  const definitionFile = readOptional(workDir, [
    '求解/指标定义.json',
    '求解/metric-definitions.json',
  ]);
  const resultFile = readOptional(workDir, [
    '求解/指标结果.json',
    '求解/metric-results.json',
  ]);
  if (!definitionFile && !resultFile) {
    return {
      schemaVersion: 'modeling-v3.metric-contract-report.1',
      status: 'NOT_APPLICABLE',
      reason: 'METRIC_CONTRACT_FILES_ABSENT',
      definitions: [],
      results: [],
      problems: [],
      scope: 'Optional contract for tasks that deliver aggregated indicators.',
    };
  }
  if (!definitionFile || !resultFile) {
    const report = {
      schemaVersion: 'modeling-v3.metric-contract-report.1',
      status: 'FAIL',
      reason: 'METRIC_DEFINITION_OR_RESULT_MISSING',
      definitionsFile: definitionFile ? path.relative(workDir, definitionFile.file).replace(/\\/g, '/') : null,
      resultsFile: resultFile ? path.relative(workDir, resultFile.file).replace(/\\/g, '/') : null,
      definitions: [],
      results: [],
      problems: [{ status: 'FAIL', reason: 'METRIC_DEFINITION_OR_RESULT_MISSING' }],
    };
    if (options.write !== false) writeMetricReport(workDir, report);
    return report;
  }
  const definitionAudit = validateMetricDefinitions(definitionFile.payload);
  const results = normalizeResults(resultFile.payload);
  if (!results) {
    const report = {
      schemaVersion: 'modeling-v3.metric-contract-report.1',
      status: 'UNKNOWN',
      reason: 'METRIC_RESULTS_NOT_ARRAY',
      definitions: definitionAudit.definitions,
      results: [],
      problems: [{ status: 'UNKNOWN', reason: 'METRIC_RESULTS_NOT_ARRAY' }],
    };
    if (options.write !== false) writeMetricReport(workDir, report);
    return report;
  }
  const resultAudit = auditResults(definitionAudit, results);
  const errors = [...definitionAudit.errors, ...resultAudit.problems.flatMap(x => x.reasons)];
  const status = definitionAudit.status === 'FAIL' || resultAudit.problems.some(x => x.status === 'FAIL')
    ? 'FAIL'
    : resultAudit.problems.length
      ? 'UNKNOWN'
      : 'PASS';
  const report = {
    schemaVersion: 'modeling-v3.metric-contract-report.1',
    status,
    definitionsFile: path.relative(workDir, definitionFile.file).replace(/\\/g, '/'),
    resultsFile: path.relative(workDir, resultFile.file).replace(/\\/g, '/'),
    definitionCount: definitionAudit.definitions.length,
    resultCount: results.length,
    definitions: definitionAudit.definitions.map(item => ({
      metricDefinitionId: item.metricDefinitionId,
      metricName: item.metricName,
      aggregationLevel: item.aggregationLevel,
      aggregationOperator: item.aggregationOperator,
      fingerprint: definitionFingerprint(item),
    })),
    results: resultAudit.audited,
    problems: [
      ...definitionAudit.errors.map(reason => ({ status: 'FAIL', reason })),
      ...resultAudit.problems,
    ],
    errors: [...new Set(errors)],
    scope: 'A result is valid only when it references a pre-declared metricDefinitionId and the aggregation scope matches.',
  };
  if (options.write !== false) writeMetricReport(workDir, report);
  return report;
}

function writeMetricReport(workDir, report) {
  const out = path.join(workDir, '求解', 'metric-contract-report.json');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify(report, null, 2) + '\n', 'utf8');
  return out;
}

module.exports = {
  OPERATORS,
  DIRECTIONS,
  OVERLAP_POLICIES,
  BOUNDARY_POLICIES,
  definitionFingerprint,
  validateDefinition,
  validateMetricDefinitions,
  computeMetric,
  assessMetricContract,
  writeMetricReport,
};
