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

function finite(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function normalizeConventions(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const out = {};
  for (const key of Object.keys(value).sort()) {
    const item = value[key];
    if (item === undefined) continue;
    out[key] = typeof item === 'object' ? JSON.stringify(item) : String(item);
  }
  return out;
}

function conventionDifferences(local, benchmark) {
  const a = normalizeConventions(local);
  const b = normalizeConventions(benchmark);
  const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].sort();
  return keys
    .filter(key => a[key] !== b[key])
    .map(key => ({ key, local: a[key] ?? null, benchmark: b[key] ?? null }));
}

function domainKey(side) {
  if (!side) return '';
  if (side.domainId) return 'id:' + side.domainId;
  const domain = side.domain || side;
  return 'kind:' + String(domain.kind || '') + '/' + String(domain.fidelity || '');
}

function relativeGap(localValue, benchmarkValue, direction) {
  const scale = Math.abs(benchmarkValue);
  if (!scale) return null;
  const raw = (localValue - benchmarkValue) / scale;
  if (direction === 'LOWER_IS_BETTER') return -raw;
  return raw;
}

function sideOf(side, role) {
  if (!side || typeof side !== 'object') {
    return { role, valid: false, reason: 'BENCHMARK_SIDE_MISSING' };
  }
  const value = finite(side.value);
  if (value === null) return { role, valid: false, reason: 'BENCHMARK_VALUE_INVALID' };
  if (typeof side.unit !== 'string' || !side.unit.trim()) {
    return { role, valid: false, reason: 'BENCHMARK_UNIT_MISSING' };
  }
  return { role, valid: true, value };
}

function reconcileBenchmark(input, options = {}) {
  const local = input?.local || null;
  const benchmark = input?.benchmark || null;
  const normalizedLocal = input?.normalizedLocal || null;
  const localSide = sideOf(local, 'local');
  const benchmarkSide = sideOf(benchmark, 'benchmark');
  const differences = [];
  if (!localSide.valid || !benchmarkSide.valid) {
    return {
      schemaVersion: 'modeling-v3.benchmark-reconciliation.1',
      status: 'UNKNOWN',
      comparable: false,
      rankingAllowed: false,
      reason: !localSide.valid ? localSide.reason : benchmarkSide.reason,
      differences,
      gap: null,
      scope: 'A comparison requires both sides to declare a value, unit and semantics.',
    };
  }
  if (local.unit !== benchmark.unit) {
    differences.push({ kind: 'UNIT', local: local.unit, benchmark: benchmark.unit });
  }
  if (local.direction && benchmark.direction && local.direction !== benchmark.direction) {
    differences.push({ kind: 'DIRECTION', local: local.direction, benchmark: benchmark.direction });
  }
  if (local.metricDefinitionId && benchmark.metricDefinitionId
    && local.metricDefinitionId !== benchmark.metricDefinitionId) {
    differences.push({
      kind: 'DEFINITION',
      local: local.metricDefinitionId,
      benchmark: benchmark.metricDefinitionId,
    });
  }
  const localDomain = domainKey(local);
  const benchmarkDomain = domainKey(benchmark);
  if (localDomain && benchmarkDomain && localDomain !== benchmarkDomain) {
    differences.push({ kind: 'DOMAIN', local: localDomain, benchmark: benchmarkDomain });
  }
  const conventions = conventionDifferences(local.conventions, benchmark.conventions);
  for (const item of conventions) differences.push({ kind: 'CONVENTION', ...item });

  const gap = relativeGap(localSide.value, benchmarkSide.value, benchmark.direction || local.direction);
  const kinds = new Set(differences.map(item => item.kind));
  const comparable = differences.length === 0;
  const status = comparable
    ? 'COMPARABLE'
    : kinds.has('UNIT') || kinds.has('DIRECTION')
      ? 'INCOMPARABLE'
      : kinds.has('DEFINITION')
        ? 'DEFINITION_MISMATCH'
        : kinds.has('DOMAIN')
          ? 'DOMAIN_MISMATCH'
          : 'CONVENTION_MISMATCH';

  let decomposition = null;
  if (!comparable && normalizedLocal) {
    const normalizedSide = sideOf(normalizedLocal, 'normalizedLocal');
    const remaining = normalizedSide.valid
      ? differences.filter(item => {
        if (item.kind === 'DEFINITION') return normalizedLocal.metricDefinitionId !== benchmark.metricDefinitionId;
        if (item.kind === 'DOMAIN') return domainKey(normalizedLocal) !== benchmarkDomain;
        if (item.kind === 'CONVENTION') {
          const map = normalizeConventions(normalizedLocal.conventions);
          return map[item.key] !== item.benchmark;
        }
        return true;
      })
      : [{ kind: 'NORMALIZED_LOCAL_INVALID' }];
    if (normalizedSide.valid && remaining.length === 0) {
      const normalizedGap = relativeGap(normalizedSide.value, benchmarkSide.value, benchmark.direction || local.direction);
      decomposition = {
        rawGap: gap,
        normalizedGap,
        definitionGap: gap === null || normalizedGap === null ? null : gap - normalizedGap,
        residualGap: normalizedGap,
        normalizedComparisonAllowed: true,
      };
    } else {
      decomposition = {
        rawGap: gap,
        normalizedGap: null,
        definitionGap: null,
        residualGap: null,
        normalizedComparisonAllowed: false,
        remainingDifferences: remaining,
      };
    }
  }
  const rankingRequested = input?.claimsRanking === true
    || input?.ranking === true
    || String(input?.claim || '').trim().toUpperCase() === 'RANKING';
  return {
    schemaVersion: 'modeling-v3.benchmark-reconciliation.1',
    status,
    comparable,
    rankingAllowed: comparable,
    rankingViolation: rankingRequested && !comparable,
    label: String(input?.label || ''),
    local: { value: localSide.value, unit: local.unit, metricDefinitionId: local.metricDefinitionId || null },
    benchmark: { value: benchmarkSide.value, unit: benchmark.unit, metricDefinitionId: benchmark.metricDefinitionId || null },
    differences,
    gap,
    decomposition,
    treatment: comparable
      ? 'Values share definition, domain and conventions; a directional gap may be reported.'
      : 'Values are not comparable as delivered; report the definition/domain/convention gap separately and do not rank.',
    scope: options.scope || 'Definition-aware comparison. A mismatch is an audit finding, not a licence to restate one side under the other side\'s semantics.',
  };
}

function assessBenchmarkReconciliation(workDir, options = {}) {
  const candidates = [
    path.join(workDir, '求解', 'benchmark-comparison.json'),
    path.join(workDir, '求解', '基准对比.json'),
  ];
  const file = candidates.find(candidate => fs.existsSync(candidate));
  if (!file) {
    return {
      schemaVersion: 'modeling-v3.benchmark-reconciliation-report.1',
      status: 'NOT_APPLICABLE',
      reason: 'BENCHMARK_FILE_ABSENT',
      comparisons: [],
      problems: [],
    };
  }
  const payload = readJson(file);
  const comparisons = Array.isArray(payload) ? payload : payload?.comparisons;
  if (!Array.isArray(comparisons)) {
    return {
      schemaVersion: 'modeling-v3.benchmark-reconciliation-report.1',
      status: 'FAIL',
      reason: 'BENCHMARK_PAYLOAD_INVALID',
      comparisons: [],
      problems: [{ status: 'FAIL', reason: 'BENCHMARK_PAYLOAD_INVALID' }],
    };
  }
  const reconciled = comparisons.map(item => reconcileBenchmark(item));
  const problems = [];
  for (const item of reconciled) {
    if (item.rankingViolation) {
      problems.push({
        status: 'FAIL',
        reason: 'RANKING_WITHOUT_COMPARABILITY',
        label: item.label,
        differences: item.differences,
      });
    } else if (!item.comparable) {
      problems.push({
        status: 'REVIEW_REQUIRED',
        reason: 'BENCHMARK_NOT_COMPARABLE',
        label: item.label,
        statusDetail: item.status,
        differences: item.differences,
      });
    }
  }
  const status = problems.some(item => item.status === 'FAIL')
    ? 'FAIL'
    : problems.length
      ? 'REVIEW_REQUIRED'
      : 'PASS';
  const report = {
    schemaVersion: 'modeling-v3.benchmark-reconciliation-report.1',
    generatedAt: new Date().toISOString(),
    status,
    file: path.relative(workDir, file).replace(/\\/g, '/'),
    comparisons: reconciled,
    problems,
    scope: 'External benchmarks are evidence only when definition, evaluation domain and conventions match. Otherwise only the decomposed gap may be reported.',
  };
  if (options.write !== false) {
    const out = path.join(workDir, '求解', 'benchmark-reconciliation.json');
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, JSON.stringify(report, null, 2) + '\n', 'utf8');
    report.reportPath = out;
  }
  return report;
}

module.exports = {
  normalizeConventions,
  conventionDifferences,
  reconcileBenchmark,
  assessBenchmarkReconciliation,
};
