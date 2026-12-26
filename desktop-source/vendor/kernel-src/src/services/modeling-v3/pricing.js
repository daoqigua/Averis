'use strict';

function numberOrNull(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : null;
}

function timestamp(value) {
  const time = Date.parse(String(value || ''));
  return Number.isFinite(time) ? time : null;
}

function normalizeRateEntry(entry) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null;
  const provider = String(entry.provider || '').trim().toLowerCase();
  const model = String(entry.model || '').trim();
  const currency = String(entry.currency || '').trim().toUpperCase();
  if (!provider || !model || !currency) return null;
  return {
    provider,
    model,
    currency,
    priceVersion: String(entry.priceVersion || entry.version || 'unversioned'),
    effectiveFrom: entry.effectiveFrom || entry.from || null,
    effectiveTo: entry.effectiveTo || entry.to || null,
    inputPer1k: numberOrNull(entry.inputPer1k ?? entry.input),
    outputPer1k: numberOrNull(entry.outputPer1k ?? entry.output),
    cacheReadPer1k: numberOrNull(entry.cacheReadPer1k ?? entry.cacheRead),
    cacheWritePer1k: numberOrNull(entry.cacheWritePer1k ?? entry.cacheWrite),
    reasoningPer1k: numberOrNull(entry.reasoningPer1k ?? entry.reasoning),
    source: entry.source || null,
  };
}

function normalizeCatalog(catalog) {
  const list = Array.isArray(catalog) ? catalog : (Array.isArray(catalog?.rates) ? catalog.rates : []);
  return list.map(normalizeRateEntry).filter(Boolean);
}

function selectRate(catalog, query = {}) {
  const provider = String(query.provider || '').trim().toLowerCase();
  const model = String(query.model || '').trim();
  const at = timestamp(query.at) ?? Date.now();
  if (!provider || !model) {
    return { status: 'UNKNOWN', reason: 'PROVIDER_OR_MODEL_MISSING', rate: null };
  }
  const matches = normalizeCatalog(catalog)
    .filter(rate => rate.provider === provider && rate.model === model)
    .filter(rate => {
      const from = timestamp(rate.effectiveFrom);
      const to = timestamp(rate.effectiveTo);
      return (from === null || from <= at) && (to === null || to > at);
    })
    .sort((a, b) => {
      const aFrom = timestamp(a.effectiveFrom) ?? -Infinity;
      const bFrom = timestamp(b.effectiveFrom) ?? -Infinity;
      if (aFrom !== bFrom) return bFrom - aFrom;
      return String(b.priceVersion).localeCompare(String(a.priceVersion));
    });
  if (!matches.length) {
    return { status: 'UNKNOWN', reason: 'RATE_NOT_CONFIGURED', rate: null };
  }
  return { status: 'PASS', reason: null, rate: matches[0] };
}

function estimateCostFromUsage(usage, rate) {
  if (!usage || !rate) {
    return { value: null, currency: null, reason: 'RATE_OR_USAGE_MISSING', completeness: 'UNKNOWN' };
  }
  const inputTokens = usage.inputIncludesCache === true
    ? numberOrNull(usage.uncachedInputTokens)
    : numberOrNull(usage.inputTokens);
  if (inputTokens === null || numberOrNull(usage.outputTokens) === null) {
    return { value: null, currency: rate.currency || null, reason: 'CORE_USAGE_INCOMPLETE', completeness: 'UNKNOWN' };
  }
  const inputRate = numberOrNull(rate.inputPer1k);
  const outputRate = numberOrNull(rate.outputPer1k);
  if (inputRate === null || outputRate === null) {
    return { value: null, currency: rate.currency || null, reason: 'RATE_INCOMPLETE', completeness: 'UNKNOWN' };
  }
  const cacheRead = numberOrNull(usage.cacheReadTokens);
  const cacheWrite = numberOrNull(usage.cacheWriteTokens);
  const cacheReadRate = numberOrNull(rate.cacheReadPer1k);
  const cacheWriteRate = numberOrNull(rate.cacheWritePer1k);
  const value = (inputTokens / 1000) * inputRate
    + (numberOrNull(usage.outputTokens) / 1000) * outputRate
    + (cacheRead !== null && cacheReadRate !== null ? (cacheRead / 1000) * cacheReadRate : 0)
    + (cacheWrite !== null && cacheWriteRate !== null ? (cacheWrite / 1000) * cacheWriteRate : 0);
  const missingCacheRate = (cacheRead !== null && cacheReadRate === null)
    || (cacheWrite !== null && cacheWriteRate === null);
  return {
    value: Math.round(value * 1e8) / 1e8,
    currency: rate.currency,
    reason: null,
    completeness: missingCacheRate ? 'PARTIAL' : 'COMPLETE',
  };
}

module.exports = {
  normalizeRateEntry,
  normalizeCatalog,
  selectRate,
  estimateCostFromUsage,
};
