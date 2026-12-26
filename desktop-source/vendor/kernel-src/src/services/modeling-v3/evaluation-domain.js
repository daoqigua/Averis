'use strict';

const fs = require('node:fs');
const path = require('node:path');

const DOMAIN_KINDS = Object.freeze([
  'POINT',
  'CURVE',
  'SURFACE',
  'VOLUME',
  'SET',
  'DISCRETE_SET',
]);

const FIDELITIES = Object.freeze([
  'EXACT',
  'CONSERVATIVE',
  'CONVERGED',
  'DISCRETIZED',
  'REDUCED',
]);

const BOUND_DIRECTIONS = Object.freeze(['UPPER', 'LOWER', 'NONE']);

const ERROR_ESTIMATOR_KINDS = Object.freeze([
  'MONOTONE',
  'RICHARDSON',
  'STOCHASTIC',
  'INTERVAL',
  'ANALYTIC',
  'REFERENCE',
  'CUSTOM',
]);

const ERROR_ESTIMATOR_ALIASES = Object.freeze({
  ANALYTIC_BOUND: 'ANALYTIC',
  A_PRIORI: 'ANALYTIC',
  A_POSTERIORI: 'ANALYTIC',
  EXTERNAL_BENCHMARK: 'REFERENCE',
  REFERENCE_BENCHMARK: 'REFERENCE',
  STATISTICAL: 'STOCHASTIC',
  MONTE_CARLO: 'STOCHASTIC',
  MC: 'STOCHASTIC',
});

const EXTENT_CUES = Object.freeze([
  '圆柱',
  '球体',
  '球面',
  '圆形',
  '圆盘',
  '区域',
  '曲面',
  '表面',
  '边界',
  '轮廓',
  '截面',
  '体积',
  '面积',
  '任意一点',
  '所有点',
  '整个',
  '内部',
  '多点',
  '集合',
  '区间族',
]);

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

function extentSignals(text) {
  const source = String(text || '');
  const terms = EXTENT_CUES.filter(term => source.includes(term));
  return { hasExtent: terms.length > 0, terms };
}

function claimCeilingOf(domain) {
  if (!domain || typeof domain !== 'object') return 'UNKNOWN';
  switch (domain.fidelity) {
    case 'EXACT':
      return 'FULL';
    case 'CONSERVATIVE':
      return 'BOUNDED';
    case 'CONVERGED':
      return 'FULL_WITH_TOLERANCE';
    case 'DISCRETIZED':
      return 'BOUNDED';
    case 'REDUCED':
      return 'CENTER_ONLY';
    default:
      return 'UNKNOWN';
  }
}

function normalizeEstimatorKind(value) {
  const raw = String(value || '').trim().toUpperCase();
  if (!raw) return '';
  return ERROR_ESTIMATOR_ALIASES[raw] || raw;
}

function checkResult(name, status, reason, detail) {
  return {
    name,
    status,
    ...(reason ? { reason } : {}),
    ...(detail ? { detail } : {}),
  };
}

function passCheck(name, detail) {
  return checkResult(name, 'PASS', null, detail);
}

function reviewCheck(name, reason, detail) {
  return checkResult(name, 'REVIEW_REQUIRED', reason, detail);
}

function failCheck(name, reason, detail) {
  return checkResult(name, 'FAIL', reason, detail);
}

function readSeries(sampling) {
  const raw = sampling?.convergence;
  if (!Array.isArray(raw)) return { present: false, points: 0, values: [], invalid: false };
  const values = raw.map(item => finite(item && typeof item === 'object' ? item.value : item));
  return { present: true, points: raw.length, values, invalid: values.some(value => value === null) };
}

function seriesRelativeChange(values) {
  if (!Array.isArray(values) || values.length < 2) return null;
  const last = values[values.length - 1];
  const previous = values[values.length - 2];
  const scale = Math.max(Math.abs(last), Math.abs(previous), 1e-9);
  return Math.abs(last - previous) / scale;
}

// Acklam's inverse normal CDF approximation. Used only to turn a declared
// confidence level and standard error into an auditable error bound.
function normalQuantile(p) {
  if (!(p > 0 && p < 1)) return null;
  const a = [-3.969683028665376e+01, 2.209460984245205e+02, -2.759285104469687e+02, 1.383577518672690e+02, -3.066479806614716e+01, 2.506628277459239e+00];
  const b = [-5.447609879822406e+01, 1.615858368580409e+02, -1.556989798598866e+02, 6.680131188771972e+01, -1.328068155288572e+01];
  const c = [-7.784894002430293e-03, -3.223964580411365e-01, -2.400758277161838e+00, -2.549732539343734e+00, 4.374664141464968e+00, 2.938163982698783e+00];
  const d = [7.784695709041462e-03, 3.224671290700398e-01, 2.445134137142996e+00, 3.754408661907416e+00];
  const pLow = 0.02425;
  const pHigh = 1 - pLow;
  let q;
  let r;
  if (p < pLow) {
    q = Math.sqrt(-2 * Math.log(p));
    return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5])
      / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  if (p > pHigh) {
    q = Math.sqrt(-2 * Math.log(1 - p));
    return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5])
      / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  q = p - 0.5;
  r = q * q;
  return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q
    / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
}

function auditMonotoneStrategy(estimator, sampling, estimate, tolerance) {
  const checks = [];
  const series = readSeries(sampling);
  if (!series.present || series.points < 3) {
    checks.push(reviewCheck('convergenceSeries', 'DOMAIN_MONOTONE_SERIES_REQUIRED', {
      points: series.points,
      minimum: 3,
    }));
    return { checks, evidence: null };
  }
  if (series.invalid) {
    checks.push(failCheck('convergenceSeries', 'DOMAIN_CONVERGENCE_VALUE_INVALID'));
    return { checks, evidence: null };
  }
  const values = series.values;
  for (let index = 1; index < values.length; index += 1) {
    if (values[index] > values[index - 1] + 1e-9) {
      checks.push(reviewCheck('monotoneSeries', 'DOMAIN_CONVERGENCE_NON_MONOTONE', { at: index }));
      return { checks, evidence: null };
    }
  }
  checks.push(passCheck('monotoneSeries', { points: values.length }));
  const relativeChange = seriesRelativeChange(values);
  if (relativeChange === null || relativeChange > tolerance + 1e-12) {
    checks.push(reviewCheck('convergenceTolerance', 'DOMAIN_SAMPLING_NOT_CONVERGED', {
      relativeChange,
      tolerance,
    }));
  } else {
    checks.push(passCheck('convergenceTolerance', { relativeChange, tolerance }));
  }
  const observedChange = Math.abs(values[values.length - 1] - values[values.length - 2]);
  if (estimate + 1e-12 < observedChange) {
    checks.push(reviewCheck('estimateCoversObservedChange', 'DOMAIN_ERROR_ESTIMATE_BELOW_OBSERVED_CHANGE', {
      estimate,
      observedChange,
    }));
  } else {
    checks.push(passCheck('estimateCoversObservedChange', { estimate, observedChange }));
  }
  return {
    checks,
    evidence: { strategy: 'MONOTONE', relativeChange, observedChange, points: values.length },
  };
}

function auditRichardsonStrategy(estimator, sampling, estimate) {
  const checks = [];
  const series = readSeries(sampling);
  if (!series.present || series.points < 3) {
    checks.push(reviewCheck('convergenceSeries', 'DOMAIN_RICHARDSON_SERIES_REQUIRED', {
      points: series.points,
      minimum: 3,
    }));
    return { checks, evidence: null };
  }
  if (series.invalid) {
    checks.push(failCheck('convergenceSeries', 'DOMAIN_CONVERGENCE_VALUE_INVALID'));
    return { checks, evidence: null };
  }
  const ratio = finite(estimator.refinementRatio ?? sampling?.refinementRatio);
  if (ratio === null || ratio <= 1) {
    checks.push(reviewCheck('refinementRatio', 'DOMAIN_RICHARDSON_RATIO_REQUIRED', {
      refinementRatio: ratio,
    }));
    return { checks, evidence: null };
  }
  checks.push(passCheck('refinementRatio', { refinementRatio: ratio }));
  const values = series.values.slice(-3);
  const coarseGap = Math.abs(values[1] - values[0]);
  const fineGap = Math.abs(values[2] - values[1]);
  if (!(coarseGap > 0) || !(fineGap > 0)) {
    checks.push(reviewCheck('observedOrder', 'DOMAIN_RICHARDSON_ORDER_UNDETERMINED', {
      coarseGap,
      fineGap,
    }));
    return { checks, evidence: null };
  }
  const order = Math.log(coarseGap / fineGap) / Math.log(ratio);
  if (!(order > 0.05) || !(order < 12)) {
    checks.push(reviewCheck('observedOrder', 'DOMAIN_RICHARDSON_ORDER_IMPLAUSIBLE', { order }));
  } else {
    checks.push(passCheck('observedOrder', { order }));
  }
  const declaredOrder = finite(estimator.order);
  if (declaredOrder !== null
    && Math.abs(declaredOrder - order) > Math.max(0.5, Math.abs(order) * 0.25)) {
    checks.push(reviewCheck('declaredOrder', 'DOMAIN_RICHARDSON_ORDER_MISMATCH', {
      declaredOrder,
      observedOrder: order,
    }));
  }
  const factor = Math.pow(ratio, order) - 1;
  const extrapolated = factor > 1e-9
    ? values[2] + (values[2] - values[1]) / factor
    : values[2];
  const richardsonError = Math.abs(extrapolated - values[2]);
  if (estimate + 1e-12 < richardsonError) {
    checks.push(reviewCheck('estimateCoversRichardsonError', 'DOMAIN_ERROR_ESTIMATE_BELOW_RICHARDSON_ERROR', {
      estimate,
      richardsonError,
    }));
  } else {
    checks.push(passCheck('estimateCoversRichardsonError', { estimate, richardsonError }));
  }
  return {
    checks,
    evidence: {
      strategy: 'RICHARDSON',
      refinementRatio: ratio,
      order,
      extrapolated,
      richardsonError,
    },
  };
}

function auditStochasticStrategy(estimator, estimate) {
  const checks = [];
  const sampleSize = finite(estimator.sampleSize ?? estimator.replications ?? estimator.samples);
  if (sampleSize === null || sampleSize < 2) {
    checks.push(reviewCheck('sampleSize', 'DOMAIN_STOCHASTIC_SAMPLE_SIZE_REQUIRED', { sampleSize }));
  } else {
    checks.push(passCheck('sampleSize', { sampleSize }));
  }
  const confidenceLevel = finite(estimator.confidenceLevel ?? estimator.confidence);
  if (confidenceLevel === null || confidenceLevel <= 0.5 || confidenceLevel >= 1) {
    checks.push(reviewCheck('confidenceLevel', 'DOMAIN_STOCHASTIC_CONFIDENCE_REQUIRED', {
      confidenceLevel,
    }));
  } else {
    checks.push(passCheck('confidenceLevel', { confidenceLevel }));
  }
  const alpha = confidenceLevel !== null && confidenceLevel > 0.5 && confidenceLevel < 1
    ? 1 - confidenceLevel
    : 0.05;
  const z = normalQuantile(1 - alpha / 2) ?? 1.96;
  const standardError = finite(estimator.standardError ?? estimator.stdError ?? estimator.se);
  if (standardError !== null && !(standardError > 0)) {
    checks.push(reviewCheck('standardError', 'DOMAIN_STOCHASTIC_STANDARD_ERROR_INVALID', {
      standardError,
    }));
  }
  let bound = standardError !== null && standardError >= 0 ? z * standardError : null;
  let interval = null;
  const rawInterval = estimator.confidenceInterval ?? estimator.interval;
  if (Array.isArray(rawInterval) && rawInterval.length === 2) {
    const lower = finite(rawInterval[0]);
    const upper = finite(rawInterval[1]);
    if (lower !== null && upper !== null && upper >= lower) interval = [lower, upper];
  } else if (rawInterval && typeof rawInterval === 'object') {
    const lower = finite(rawInterval.lower ?? rawInterval.low);
    const upper = finite(rawInterval.upper ?? rawInterval.high);
    const halfWidth = finite(rawInterval.halfWidth);
    if (lower !== null && upper !== null && upper >= lower) interval = [lower, upper];
    else if (halfWidth !== null && halfWidth >= 0) interval = [-halfWidth, halfWidth];
  }
  if (interval) {
    const halfWidth = (interval[1] - interval[0]) / 2;
    bound = bound === null ? halfWidth : Math.max(bound, halfWidth);
  }
  if (bound === null) {
    checks.push(reviewCheck('errorBound', 'DOMAIN_STOCHASTIC_ERROR_EVIDENCE_REQUIRED', {
      required: 'standardError or confidenceInterval',
    }));
  } else {
    checks.push(passCheck('errorBound', { bound, z }));
    if (estimate + 1e-12 < bound) {
      checks.push(reviewCheck('estimateCoversConfidenceBound', 'DOMAIN_ERROR_ESTIMATE_BELOW_CONFIDENCE_BOUND', {
        estimate,
        bound,
      }));
    } else {
      checks.push(passCheck('estimateCoversConfidenceBound', { estimate, bound }));
    }
  }
  return {
    checks,
    evidence: { strategy: 'STOCHASTIC', sampleSize, confidenceLevel, z, bound, interval },
  };
}

function auditIntervalStrategy(estimator, estimate) {
  const checks = [];
  const raw = estimator.interval;
  const readBound = (explicit, key) => finite(
    explicit ?? (Array.isArray(raw) ? raw[key === 'lower' ? 0 : 1] : raw?.[key] ?? (key === 'lower' ? raw?.low : raw?.high)),
  );
  let lower = readBound(estimator.lower, 'lower');
  let upper = readBound(estimator.upper, 'upper');
  let halfWidth = finite(estimator.halfWidth ?? estimator.radius
    ?? (raw && !Array.isArray(raw) ? raw.halfWidth : null));
  if (lower !== null && upper !== null) {
    if (upper < lower) {
      checks.push(failCheck('intervalBounds', 'DOMAIN_INTERVAL_BOUNDS_INVALID', { lower, upper }));
      return { checks, evidence: null };
    }
    halfWidth = (upper - lower) / 2;
  }
  if (halfWidth === null || halfWidth < 0) {
    checks.push(reviewCheck('intervalBound', 'DOMAIN_INTERVAL_EVIDENCE_REQUIRED', {
      required: 'lower+upper or halfWidth',
    }));
    return { checks, evidence: null };
  }
  if (halfWidth === 0 && estimator.exact !== true) {
    checks.push(reviewCheck('intervalWidth', 'DOMAIN_INTERVAL_ZERO_WIDTH_UNSUPPORTED', {
      hint: 'set exact=true only for an exact interval result',
    }));
  }
  checks.push(passCheck('intervalBound', { lower, upper, halfWidth }));
  const boundType = String(estimator.boundType || '').trim().toUpperCase();
  const enclosing = estimator.enclosure === true
    || estimator.rigorous === true
    || ['ENCLOSURE', 'RIGOROUS', 'A_PRIORI', 'A_POSTERIORI'].includes(boundType);
  if (!enclosing) {
    checks.push(reviewCheck('enclosure', 'DOMAIN_INTERVAL_NOT_ENCLOSING', {
      boundType: boundType || null,
    }));
  } else {
    checks.push(passCheck('enclosure', { boundType: boundType || null }));
  }
  if (estimate + 1e-12 < halfWidth) {
    checks.push(reviewCheck('estimateCoversHalfWidth', 'DOMAIN_ERROR_ESTIMATE_BELOW_INTERVAL_HALFWIDTH', {
      estimate,
      halfWidth,
    }));
  } else {
    checks.push(passCheck('estimateCoversHalfWidth', { estimate, halfWidth }));
  }
  return {
    checks,
    evidence: { strategy: 'INTERVAL', lower, upper, halfWidth, boundType: boundType || null },
  };
}

function auditAnalyticStrategy(estimator, estimate) {
  const checks = [];
  const references = Array.isArray(estimator.sourceReferences)
    ? estimator.sourceReferences.filter(Boolean)
    : [];
  const derivation = String(estimator.derivation || estimator.proof || '').trim();
  if (!references.length && !derivation) {
    checks.push(reviewCheck('derivation', 'DOMAIN_ANALYTIC_DERIVATION_REQUIRED', {
      required: 'sourceReferences or derivation',
    }));
  } else if (!references.length && estimator.reviewed !== true) {
    checks.push(reviewCheck('derivation', 'DOMAIN_ANALYTIC_DERIVATION_UNREVIEWED', {
      reviewed: false,
    }));
  } else {
    checks.push(passCheck('derivation', {
      references: references.length,
      reviewed: estimator.reviewed === true,
    }));
  }
  if (estimate === 0 && estimator.exact !== true) {
    checks.push(reviewCheck('exactness', 'DOMAIN_ERROR_ESTIMATE_ZERO_UNSUPPORTED', {
      hint: 'set exact=true only for an exact analytic result',
    }));
  }
  return {
    checks,
    evidence: {
      strategy: 'ANALYTIC',
      references: references.length,
      reviewed: estimator.reviewed === true,
      exact: estimator.exact === true,
    },
  };
}

function auditReferenceStrategy(estimator, estimate, tolerance) {
  const checks = [];
  const reference = estimator.reference && typeof estimator.reference === 'object'
    ? estimator.reference
    : {};
  const source = String(reference.source || estimator.source || '').trim();
  const identity = String(
    reference.id || reference.doi || reference.url || reference.datasetId
    || reference.snapshot || estimator.referenceId || '',
  ).trim();
  if (!source) {
    checks.push(reviewCheck('referenceSource', 'DOMAIN_REFERENCE_SOURCE_REQUIRED'));
  } else {
    checks.push(passCheck('referenceSource', { source }));
  }
  if (!identity) {
    checks.push(reviewCheck('referenceIdentity', 'DOMAIN_REFERENCE_IDENTITY_REQUIRED', {
      required: 'id/doi/url/datasetId/snapshot',
    }));
  } else {
    checks.push(passCheck('referenceIdentity', { identity }));
  }
  const difference = finite(
    estimator.difference ?? estimator.absoluteDifference ?? estimator.referenceDifference,
  );
  if (difference === null || difference < 0) {
    checks.push(reviewCheck('referenceDifference', 'DOMAIN_REFERENCE_DIFFERENCE_REQUIRED'));
  } else {
    checks.push(passCheck('referenceDifference', { difference }));
    if (difference > tolerance + 1e-12) {
      checks.push(reviewCheck('referenceTolerance', 'DOMAIN_REFERENCE_DIFFERENCE_EXCEEDS_TOLERANCE', {
        difference,
        tolerance,
      }));
    }
    if (estimate + 1e-12 < difference) {
      checks.push(reviewCheck('estimateCoversReferenceDifference', 'DOMAIN_ERROR_ESTIMATE_BELOW_REFERENCE_DIFFERENCE', {
        estimate,
        difference,
      }));
    }
  }
  return {
    checks,
    evidence: { strategy: 'REFERENCE', source, identity, difference },
  };
}

function auditCustomStrategy(estimator) {
  const checks = [];
  const method = String(estimator.method || '').trim();
  if (!method) {
    checks.push(reviewCheck('method', 'DOMAIN_CUSTOM_ESTIMATOR_UNDOCUMENTED'));
  } else {
    checks.push(passCheck('method', { method }));
  }
  const references = Array.isArray(estimator.sourceReferences)
    ? estimator.sourceReferences.filter(Boolean)
    : [];
  if (!references.length && estimator.reviewed !== true) {
    checks.push(reviewCheck('verification', 'DOMAIN_CUSTOM_ESTIMATOR_UNVERIFIED'));
  } else {
    checks.push(passCheck('verification', {
      references: references.length,
      reviewed: estimator.reviewed === true,
    }));
  }
  return {
    checks,
    evidence: {
      strategy: 'CUSTOM',
      method,
      references: references.length,
      reviewed: estimator.reviewed === true,
    },
  };
}

const STRATEGY_AUDITS = Object.freeze({
  MONOTONE: auditMonotoneStrategy,
  RICHARDSON: auditRichardsonStrategy,
  STOCHASTIC: (estimator, sampling, estimate) => auditStochasticStrategy(estimator, estimate),
  INTERVAL: (estimator, sampling, estimate) => auditIntervalStrategy(estimator, estimate),
  ANALYTIC: (estimator, sampling, estimate) => auditAnalyticStrategy(estimator, estimate),
  REFERENCE: (estimator, sampling, estimate, tolerance) => auditReferenceStrategy(
    estimator,
    estimate,
    tolerance,
  ),
  CUSTOM: estimator => auditCustomStrategy(estimator),
});

function invalidEstimator(reason, extra = {}) {
  const problem = { status: 'FAIL', reason, ...extra };
  return {
    status: 'FAIL',
    reason,
    estimatorKind: extra.kind || null,
    kind: extra.kind || null,
    declared: true,
    strategyDeclared: true,
    checks: [problem],
    problems: [problem],
  };
}

function estimatorCheck(estimator, fallbackTolerance, sampling = null) {
  if (!estimator || typeof estimator !== 'object' || Array.isArray(estimator)) return null;
  const kind = normalizeEstimatorKind(estimator.kind ?? estimator.type ?? estimator.strategy);
  if (!ERROR_ESTIMATOR_KINDS.includes(kind)) {
    return invalidEstimator('DOMAIN_ERROR_ESTIMATOR_KIND_INVALID', { kind: kind || null });
  }
  const estimate = finite(estimator.estimate ?? estimator.error);
  const tolerance = finite(estimator.tolerance ?? fallbackTolerance);
  if (estimate === null || estimate < 0) {
    return invalidEstimator('DOMAIN_ERROR_ESTIMATE_INVALID', { kind });
  }
  if (tolerance === null || tolerance <= 0) {
    return invalidEstimator('DOMAIN_ERROR_TOLERANCE_INVALID', { kind });
  }
  const checks = [];
  if (estimate > tolerance + 1e-12) {
    checks.push(reviewCheck('estimateWithinTolerance', 'DOMAIN_ERROR_ESTIMATE_EXCEEDS_TOLERANCE', {
      estimate,
      tolerance,
    }));
  } else {
    checks.push(passCheck('estimateWithinTolerance', { estimate, tolerance }));
  }
  if (estimate === 0 && !['ANALYTIC', 'MONOTONE'].includes(kind)) {
    checks.push(reviewCheck('nonzeroEstimate', 'DOMAIN_ERROR_ESTIMATE_ZERO_UNSUPPORTED', { kind }));
  }
  const strategyAudit = STRATEGY_AUDITS[kind](estimator, sampling, estimate, tolerance);
  checks.push(...strategyAudit.checks);
  const problems = checks.filter(item => item.status !== 'PASS');
  const status = problems.some(item => item.status === 'FAIL')
    ? 'FAIL'
    : problems.length
      ? 'REVIEW_REQUIRED'
      : 'PASS';
  return {
    status,
    reason: problems[0]?.reason || null,
    estimatorKind: kind,
    kind,
    declared: true,
    strategyDeclared: true,
    estimate,
    tolerance,
    method: String(estimator.method || '').trim() || null,
    checks,
    problems,
    evidence: strategyAudit.evidence,
  };
}

function convergenceCheck(sampling, tolerance) {
  const estimator = sampling?.errorEstimator;
  if (!estimator || typeof estimator !== 'object' || Array.isArray(estimator)) {
    const series = readSeries(sampling);
    const problem = { status: 'REVIEW_REQUIRED', reason: 'DOMAIN_ERROR_STRATEGY_UNDECLARED' };
    return {
      status: 'REVIEW_REQUIRED',
      reason: 'DOMAIN_ERROR_STRATEGY_UNDECLARED',
      declared: false,
      strategyDeclared: false,
      legacyConvergence: series.present ? { points: series.points } : null,
      suggestion: 'declare sampling.errorEstimator.kind (MONOTONE/RICHARDSON/STOCHASTIC/INTERVAL/ANALYTIC/REFERENCE/CUSTOM) with its required evidence',
      checks: [],
      problems: [problem],
    };
  }
  return estimatorCheck(estimator, tolerance, sampling);
}

function validateDomain(domain) {
  const errors = [];
  if (!domain || typeof domain !== 'object' || Array.isArray(domain)) {
    return { status: 'FAIL', errors: ['DOMAIN_NOT_OBJECT'] };
  }
  if (typeof domain.domainId !== 'string' || !domain.domainId.trim()) {
    errors.push('DOMAIN_ID_INVALID');
  }
  if (typeof domain.question !== 'string' || !domain.question.trim()) {
    errors.push('DOMAIN_QUESTION_INVALID');
  }
  if (!DOMAIN_KINDS.includes(domain.kind)) errors.push('DOMAIN_KIND_INVALID');
  if (!FIDELITIES.includes(domain.fidelity)) errors.push('DOMAIN_FIDELITY_INVALID');
  if (!Array.isArray(domain.sourceReferences) || !domain.sourceReferences.length) {
    errors.push('DOMAIN_SOURCE_REFERENCES_REQUIRED');
  }
  return { status: errors.length ? 'FAIL' : 'PASS', errors };
}

function auditDomain(domain) {
  const validation = validateDomain(domain);
  const problems = validation.errors.map(reason => ({ status: 'FAIL', reason }));
  const ceiling = claimCeilingOf(domain);
  const sampling = domain?.sampling || null;
  let errorEstimator = null;
  let strategyAudit = {
    required: false,
    declared: false,
    kind: null,
    status: 'NOT_APPLICABLE',
    reason: null,
    checks: [],
  };
  if (domain && (domain.fidelity === 'CONVERGED' || domain.fidelity === 'DISCRETIZED')) {
    const check = convergenceCheck(sampling, sampling?.tolerance);
    strategyAudit = {
      required: true,
      declared: check.declared === true,
      kind: check.estimatorKind || check.kind || null,
      status: check.status,
      reason: check.reason || null,
      checks: Array.isArray(check.checks) ? check.checks : [],
    };
    if (check.status !== 'PASS') {
      const nested = Array.isArray(check.problems) && check.problems.length
        ? check.problems
        : [check];
      problems.push(...nested);
    }
    if (check.status === 'PASS' && check.estimatorKind) {
      errorEstimator = {
        kind: check.estimatorKind,
        strategy: check.estimatorKind,
        estimate: check.estimate,
        tolerance: check.tolerance,
        method: check.method || null,
        evidence: check.evidence || null,
      };
    }
  }
  if (domain?.fidelity === 'REDUCED' && !String(domain.reductionJustification || '').trim()) {
    problems.push({ status: 'REVIEW_REQUIRED', reason: 'DOMAIN_REDUCTION_UNJUSTIFIED' });
  }
  if (domain?.kind === 'POINT' && domain?.reducedFrom && !String(domain.reductionJustification || '').trim()) {
    problems.push({ status: 'REVIEW_REQUIRED', reason: 'DOMAIN_REDUCTION_UNJUSTIFIED' });
  }
  const usedBy = Array.isArray(domain?.usedBy) ? domain.usedBy : [];
  if (domain && domain.kind !== 'POINT' && domain.fidelity !== 'REDUCED') {
    const pointOnly = usedBy.filter(item => !item?.valueDomain || item.valueDomain === 'POINT');
    if (usedBy.length && pointOnly.length === usedBy.length) {
      problems.push({ status: 'REVIEW_REQUIRED', reason: 'DOMAIN_DECLARED_NOT_USED' });
    }
  }
  const status = problems.some(item => item.status === 'FAIL')
    ? 'FAIL'
    : problems.length
      ? 'REVIEW_REQUIRED'
      : 'PASS';
  const boundedStrategies = new Set(['STOCHASTIC', 'INTERVAL', 'CUSTOM']);
  const estimatorCeiling = errorEstimator
    && boundedStrategies.has(errorEstimator.kind)
    && ceiling === 'FULL_WITH_TOLERANCE'
    ? 'BOUNDED'
    : ceiling;
  const effectiveCeiling = status === 'FAIL'
    ? 'UNKNOWN'
    : status === 'REVIEW_REQUIRED' && ['FULL', 'FULL_WITH_TOLERANCE'].includes(estimatorCeiling)
      ? 'BOUNDED'
      : estimatorCeiling;
  return {
    domainId: domain?.domainId || null,
    question: domain?.question || null,
    kind: domain?.kind || null,
    fidelity: domain?.fidelity || null,
    claimCeiling: effectiveCeiling,
    errorEstimator,
    strategyAudit,
    status,
    problems,
  };
}

function auditProblemAlignment(domains, problemText) {
  const signals = extentSignals(problemText);
  if (!signals.hasExtent) {
    return { status: 'PASS', signals, problems: [] };
  }
  const extended = (Array.isArray(domains) ? domains : [])
    .filter(domain => domain && domain.kind
      && (domain.kind !== 'POINT' || domain.reducedFrom || domain.fidelity === 'REDUCED'));
  if (extended.length) {
    return { status: 'PASS', signals, problems: [] };
  }
  return {
    status: 'REVIEW_REQUIRED',
    signals,
    problems: [{
      status: 'REVIEW_REQUIRED',
      reason: 'EXTENT_NOT_DECLARED',
      cues: signals.terms,
    }],
  };
}

function readDomains(workDir) {
  const candidates = [
    path.join(workDir, '求解', '评价域.json'),
    path.join(workDir, '求解', 'evaluation-domains.json'),
  ];
  const file = candidates.find(candidate => fs.existsSync(candidate));
  if (!file) return { file: null, payload: null };
  return { file, payload: readJson(file) };
}

function normalizeDomains(payload) {
  if (Array.isArray(payload)) return payload;
  if (payload && Array.isArray(payload.domains)) return payload.domains;
  // A single declaration is a valid payload; requiring a wrapper would reject a
  // file that carries every required field.
  if (payload && typeof payload === 'object' && (payload.domainId || payload.kind)) return [payload];
  return null;
}

function assessEvaluationDomains(workDir) {
  const { file, payload } = readDomains(workDir);
  if (!file) {
    return {
      schemaVersion: 'modeling-v3.evaluation-domain-audit.1',
      status: 'NOT_APPLICABLE',
      reason: 'EVALUATION_DOMAIN_FILE_ABSENT',
      domains: [],
      problems: [],
      errorStrategies: { required: 0, declared: 0, pass: 0, reviewRequired: 0, failed: 0, kinds: {} },
      scope: 'Optional declaration; absent files are not treated as evidence of a point-only model.',
    };
  }
  const domains = normalizeDomains(payload);
  if (!domains) {
    return {
      schemaVersion: 'modeling-v3.evaluation-domain-audit.1',
      status: 'FAIL',
      reason: 'EVALUATION_DOMAIN_PAYLOAD_INVALID',
      domains: [],
      problems: [{ status: 'FAIL', reason: 'EVALUATION_DOMAIN_PAYLOAD_INVALID' }],
      errorStrategies: { required: 0, declared: 0, pass: 0, reviewRequired: 0, failed: 0, kinds: {} },
    };
  }
  const audits = domains.map(auditDomain);
  const seen = new Set();
  for (const domain of domains) {
    const id = String(domain?.domainId || '').trim();
    if (id && seen.has(id)) {
      audits.push({ domainId: id, status: 'FAIL', problems: [{ status: 'FAIL', reason: 'DOMAIN_ID_DUPLICATE' }] });
    }
    if (id) seen.add(id);
  }
  const problemTextPath = path.join(workDir, '题目', '题目内容.txt');
  const problemText = fs.existsSync(problemTextPath) ? fs.readFileSync(problemTextPath, 'utf8') : '';
  const alignment = auditProblemAlignment(domains, problemText);
  const problems = [
    ...audits.flatMap(item => item.problems.map(problem => ({ domainId: item.domainId, ...problem }))),
    ...domains
      .filter(domain => domain && domain.kind !== 'POINT' && domain.fidelity !== 'REDUCED'
        && !(Array.isArray(domain.usedBy) && domain.usedBy.length))
      .map(domain => ({
        status: 'REVIEW_REQUIRED',
        reason: 'DOMAIN_USE_EVIDENCE_MISSING',
        domainId: domain.domainId || null,
        hint: 'declare a top-level usedBy array of { artifact, valueDomain }; model ids alone are not artifact evidence',
      })),
    ...alignment.problems,
  ];
  const status = problems.some(item => item.status === 'FAIL')
    ? 'FAIL'
    : problems.length
      ? 'REVIEW_REQUIRED'
      : 'PASS';
  let ceiling = audits.length
    ? audits.reduce((lowest, item) => {
      const order = ['UNKNOWN', 'CENTER_ONLY', 'BOUNDED', 'FULL_WITH_TOLERANCE', 'FULL'];
      return order.indexOf(item.claimCeiling) < order.indexOf(lowest) ? item.claimCeiling : lowest;
    }, 'FULL')
    : 'UNKNOWN';
  if (audits.some(item => item.status === 'FAIL')) ceiling = 'UNKNOWN';
  else if (audits.some(item => item.status !== 'PASS')
    && ['FULL', 'FULL_WITH_TOLERANCE'].includes(ceiling)) {
    ceiling = 'BOUNDED';
  }
  const sampled = audits.filter(item => item.strategyAudit?.required);
  const errorStrategies = {
    required: sampled.length,
    declared: sampled.filter(item => item.strategyAudit.declared).length,
    pass: sampled.filter(item => item.strategyAudit.status === 'PASS').length,
    reviewRequired: sampled.filter(item => item.strategyAudit.status === 'REVIEW_REQUIRED').length,
    failed: sampled.filter(item => item.strategyAudit.status === 'FAIL').length,
    kinds: sampled.reduce((counts, item) => {
      const kind = item.strategyAudit.kind;
      if (kind) counts[kind] = (counts[kind] || 0) + 1;
      return counts;
    }, {}),
  };
  return {
    schemaVersion: 'modeling-v3.evaluation-domain-audit.1',
    generatedAt: new Date().toISOString(),
    status,
    file: path.relative(workDir, file).replace(/\\/g, '/'),
    domains: audits,
    alignment,
    errorStrategies,
    claimCeiling: ceiling,
    problems,
    scope: 'Declares how an extended target or constraint domain is represented. Point-only reductions require justification; every CONVERGED or DISCRETIZED domain must declare sampling.errorEstimator.kind, and the validator audits the evidence required by that strategy. A bare convergence series without a strategy declaration is review-required. No task-specific geometry is encoded.',
  };
}

const MULTI_ENTITY_CUES = Object.freeze([
  '每架',
  '每个',
  '各',
  '多枚',
  '多个',
  '全部',
  '所有',
  '同时',
  '分别',
  '合计',
  '总和',
]);

function assessSemanticsCoverage(workDir) {
  const problemPath = path.join(workDir, '题目', '题目内容.txt');
  const text = fs.existsSync(problemPath) ? fs.readFileSync(problemPath, 'utf8') : '';
  const taskPath = path.join(workDir, 'task.json');
  let contractVersion = 0;
  if (fs.existsSync(taskPath)) {
    const task = readJson(taskPath);
    contractVersion = Number(task?.semanticsContractVersion) || 0;
  }
  if (!text.trim()) {
    return {
      schemaVersion: 'modeling-v3.semantics-coverage.1',
      status: 'NOT_APPLICABLE',
      contractVersion,
      enforced: contractVersion >= 1,
      findings: [],
    };
  }
  const extents = extentSignals(text);
  const entityTerms = MULTI_ENTITY_CUES.filter(term => text.includes(term));
  const domainFile = [
    path.join(workDir, '求解', '评价域.json'),
    path.join(workDir, '求解', 'evaluation-domains.json'),
  ].some(file => fs.existsSync(file));
  const objectiveFile = [
    path.join(workDir, '求解', '目标语义.json'),
    path.join(workDir, '求解', 'objective-semantics.json'),
  ].some(file => fs.existsSync(file));
  const findings = [];
  if (extents.hasExtent && !domainFile) {
    findings.push({
      reason: 'EXTENT_CUES_WITHOUT_DOMAIN_DECLARATION',
      cues: extents.terms,
    });
  }
  if (entityTerms.length && !objectiveFile) {
    findings.push({
      reason: 'MULTI_ENTITY_CUES_WITHOUT_OBJECTIVE_DECLARATION',
      cues: entityTerms,
    });
  }
  return {
    schemaVersion: 'modeling-v3.semantics-coverage.1',
    status: findings.length
      ? (contractVersion >= 1 ? 'REQUIRED_MISSING' : 'ADVISORY')
      : 'PASS',
    contractVersion,
    enforced: contractVersion >= 1,
    findings,
    scope: 'Tasks created with semanticsContractVersion>=1 must declare applicable semantics; legacy tasks remain advisory.',
  };
}

module.exports = {
  DOMAIN_KINDS,
  FIDELITIES,
  BOUND_DIRECTIONS,
  ERROR_ESTIMATOR_KINDS,
  ERROR_ESTIMATOR_ALIASES,
  EXTENT_CUES,
  extentSignals,
  claimCeilingOf,
  convergenceCheck,
  estimatorCheck,
  normalizeEstimatorKind,
  normalizeDomains,
  validateDomain,
  auditDomain,
  auditProblemAlignment,
  assessEvaluationDomains,
  assessSemanticsCoverage,
};
