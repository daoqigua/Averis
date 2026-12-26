'use strict';

const { selectRate } = require('./pricing');

function toNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : 0;
}

function numberOrNull(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : null;
}

function normalizeUsage(raw) {
  let inputTokens = 0;
  let outputTokens = 0;
  let cacheReadTokens = 0;
  let cacheWriteTokens = 0;
  let real = false;
  const usage = raw && raw.session && raw.session.model_usage ? raw.session.model_usage : {};
  for (const item of Object.values(usage)) {
    if (!item || typeof item !== 'object') continue;
    const input = item.inputTokens ?? item.input_tokens;
    const output = item.outputTokens ?? item.output_tokens;
    const cacheRead = item.cacheReadInputTokens ?? item.cache_read_input_tokens
      ?? item.cacheReadTokens ?? item.cache_read_tokens;
    const cacheWrite = item.cacheCreationInputTokens ?? item.cache_creation_input_tokens
      ?? item.cacheWriteTokens ?? item.cache_write_tokens;
    if ([input, output, cacheRead, cacheWrite].some(value => value !== undefined)) real = true;
    inputTokens += toNumber(input);
    outputTokens += toNumber(output);
    cacheReadTokens += toNumber(cacheRead);
    cacheWriteTokens += toNumber(cacheWrite);
  }
  return { inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens, usageSource: real ? 'real' : 'estimated' };
}

function pickProviderUsage(input, requestTracking) {
  for (const candidate of [input.providerUsage, requestTracking && requestTracking.providerUsage]) {
    if (candidate && typeof candidate === 'object' && !Array.isArray(candidate)) return candidate;
  }
  return null;
}

function providerLayerFrom(providerUsage, requestTracking) {
  if (!providerUsage) {
    return { available: false, origin: null, usage: null, completeness: 'UNKNOWN', missingFields: [] };
  }
  const completeness = providerUsage.completeness || requestTracking?.completeness || 'UNKNOWN';
  const inputTokens = numberOrNull(providerUsage.inputTokens ?? providerUsage.input_tokens);
  const outputTokens = numberOrNull(providerUsage.outputTokens ?? providerUsage.output_tokens);
  const cacheReadTokens = numberOrNull(providerUsage.cacheReadTokens ?? providerUsage.cache_read_input_tokens);
  const cacheWriteTokens = numberOrNull(providerUsage.cacheWriteTokens ?? providerUsage.cache_creation_input_tokens);
  const reasoningTokens = numberOrNull(providerUsage.reasoningTokens);
  const inputIncludesCache = providerUsage.inputIncludesCache === true;
  let uncachedInputTokens = numberOrNull(providerUsage.uncachedInputTokens);
  if (uncachedInputTokens === null && inputTokens !== null && !inputIncludesCache) {
    uncachedInputTokens = inputTokens;
  }
  const usage = {
    inputTokens,
    outputTokens,
    cacheReadTokens,
    cacheWriteTokens,
    reasoningTokens,
    uncachedInputTokens,
    inputIncludesCache,
    usageSource: completeness === 'COMPLETE' ? 'provider' : 'provider_partial',
  };
  return {
    available: inputTokens !== null || outputTokens !== null,
    origin: 'provider_response',
    provider: providerUsage.provider || requestTracking?.billingProvider || null,
    completeness,
    missingFields: Array.isArray(providerUsage.missingFields) ? providerUsage.missingFields.slice() : [],
    rawSha256: providerUsage.rawSha256 || null,
    usage,
  };
}

function sdkLayerFrom(input) {
  if (input.sdkUsage) {
    const usage = normalizeUsage(input.sdkUsage);
    const available = usage.usageSource === 'real';
    return {
      available,
      origin: 'sdk_usage',
      usage: available ? usage : null,
      completeness: available ? 'COMPLETE' : 'UNKNOWN',
      missingFields: [],
    };
  }
  if (input.usageSource === 'real' && (input.inputTokens !== undefined || input.outputTokens !== undefined)) {
    return {
      available: true,
      origin: 'runner_aggregate',
      usage: {
        inputTokens: toNumber(input.inputTokens),
        outputTokens: toNumber(input.outputTokens),
        cacheReadTokens: toNumber(input.cacheReadTokens),
        cacheWriteTokens: toNumber(input.cacheWriteTokens),
        reasoningTokens: null,
        uncachedInputTokens: null,
        inputIncludesCache: false,
        usageSource: 'real',
      },
      completeness: 'COMPLETE',
      missingFields: [],
    };
  }
  return { available: false, origin: null, usage: null, completeness: 'UNKNOWN', missingFields: [] };
}

function localEstimateLayerFrom(input) {
  const source = input.localEstimate && typeof input.localEstimate === 'object'
    ? input.localEstimate
    : input;
  const hasTokens = source.inputTokens !== undefined || source.outputTokens !== undefined;
  if (!hasTokens) {
    return { available: false, origin: null, usage: null, completeness: 'UNKNOWN', missingFields: [] };
  }
  const usage = {
    inputTokens: toNumber(source.inputTokens),
    outputTokens: toNumber(source.outputTokens),
    cacheReadTokens: toNumber(source.cacheReadTokens),
    cacheWriteTokens: toNumber(source.cacheWriteTokens),
    reasoningTokens: null,
    uncachedInputTokens: null,
    inputIncludesCache: false,
    usageSource: 'estimated',
  };
  return {
    available: true,
    origin: input.localEstimate ? 'local_estimate' : 'explicit_estimate',
    usage,
    completeness: 'ESTIMATED',
    missingFields: [],
  };
}

function costCompletenessFor(usageSource) {
  if (usageSource === 'provider' || usageSource === 'provider_partial' || usageSource === 'real') {
    return 'ESTIMATED_FROM_PROVIDER_USAGE';
  }
  if (usageSource === 'sdk') return 'ESTIMATED_FROM_SDK_USAGE';
  return 'ESTIMATED_FROM_LOCAL_ESTIMATE';
}

function resolveRate(rates, identity) {
  const catalog = rates && (rates.priceCatalog || rates.catalog);
  if (catalog) {
    const selection = selectRate(catalog, {
      provider: identity.provider,
      model: identity.model,
      at: identity.at,
    });
    if (selection.status === 'PASS') return { rate: selection.rate, reason: null };
    return { rate: null, reason: selection.reason || 'RATE_NOT_CONFIGURED' };
  }
  return {
    rate: {
      inputPer1k: rates ? rates.inputPer1k : null,
      outputPer1k: rates ? rates.outputPer1k : null,
      cacheReadPer1k: rates ? rates.cacheReadPer1k : null,
      cacheWritePer1k: rates ? rates.cacheWritePer1k : null,
      reasoningPer1k: rates ? rates.reasoningPer1k : null,
      currency: (rates && rates.currency) || null,
    },
    reason: null,
  };
}

function estimateCostDetail(usage, rates = {}, identity = {}) {
  const resolved = resolveRate(rates || {}, identity);
  if (!resolved.rate) {
    return {
      value: null,
      currency: null,
      priceVersion: null,
      reason: resolved.reason || 'RATE_NOT_CONFIGURED',
      completeness: 'UNKNOWN',
    };
  }
  const rate = resolved.rate;
  const priceVersion = rate.priceVersion || null;
  const inputRate = numberOrNull(rate.inputPer1k);
  const outputRate = numberOrNull(rate.outputPer1k);
  const cacheReadRate = numberOrNull(rate.cacheReadPer1k);
  const cacheWriteRate = numberOrNull(rate.cacheWritePer1k);
  const configured = [inputRate, outputRate, cacheReadRate, cacheWriteRate]
    .some(value => value !== null && value > 0);
  if (!configured) {
    return {
      value: null,
      currency: rate.currency || null,
      priceVersion,
      reason: 'RATE_NOT_CONFIGURED',
      completeness: 'UNKNOWN',
    };
  }
  if (inputRate === null || outputRate === null) {
    return {
      value: null,
      currency: rate.currency || null,
      priceVersion,
      reason: 'RATE_INCOMPLETE',
      completeness: 'UNKNOWN',
    };
  }

  const inputIncludesCache = usage.inputIncludesCache === true;
  const ordinaryInput = inputIncludesCache
    ? numberOrNull(usage.uncachedInputTokens)
    : numberOrNull(usage.inputTokens);
  const outputTokens = numberOrNull(usage.outputTokens);
  if (ordinaryInput === null || outputTokens === null) {
    return {
      value: null,
      currency: rate.currency || null,
      priceVersion,
      reason: 'CORE_USAGE_INCOMPLETE',
      completeness: 'UNKNOWN',
    };
  }

  const cacheRead = numberOrNull(usage.cacheReadTokens);
  const cacheWrite = numberOrNull(usage.cacheWriteTokens);
  const value = (ordinaryInput / 1000) * inputRate
    + (outputTokens / 1000) * outputRate
    + (cacheRead !== null && cacheReadRate !== null ? (cacheRead / 1000) * cacheReadRate : 0)
    + (cacheWrite !== null && cacheWriteRate !== null ? (cacheWrite / 1000) * cacheWriteRate : 0);
  const missingCacheRate = (cacheRead !== null && cacheRead > 0 && cacheReadRate === null)
    || (cacheWrite !== null && cacheWrite > 0 && cacheWriteRate === null);
  return {
    value: Math.round(value * 1e8) / 1e8,
    currency: rate.currency || null,
    priceVersion,
    reason: null,
    completeness: missingCacheRate ? 'PARTIAL' : costCompletenessFor(usage.usageSource),
  };
}

function estimateCost(usage, rates = {}) {
  return estimateCostDetail(usage, rates).value;
}

function buildUsageRecord(input = {}, rates = {}) {
  const requestTracking = input.requestTracking && typeof input.requestTracking === 'object'
    ? input.requestTracking
    : null;
  const providerUsage = pickProviderUsage(input, requestTracking);
  const providerLayer = providerLayerFrom(providerUsage, requestTracking);
  const sdkLayer = sdkLayerFrom(input);
  const localEstimateLayer = input.usageSource === 'real' && (providerLayer.available || sdkLayer.available)
    ? { available: false, origin: null, usage: null, completeness: 'UNKNOWN', missingFields: [] }
    : localEstimateLayerFrom(input);

  let selected;
  if (providerLayer.available) selected = providerLayer.usage;
  else if (sdkLayer.available) selected = sdkLayer.usage;
  else if (localEstimateLayer.available) selected = localEstimateLayer.usage;
  else {
    selected = {
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      reasoningTokens: null,
      uncachedInputTokens: null,
      inputIncludesCache: false,
      usageSource: 'UNKNOWN',
    };
  }

  const identity = {
    provider: input.billingProvider || input.provider || requestTracking?.billingProvider || providerLayer.provider,
    model: input.model || requestTracking?.model,
    at: input.at,
  };
  const detail = estimateCostDetail(selected, rates, identity);
  const anomalies = [];
  if (selected.inputTokens > 0 && selected.outputTokens === 0) anomalies.push('OUTPUT_TOKENS_ZERO');
  if (selected.cacheReadTokens > 0 && selected.inputTokens === 0) anomalies.push('CACHE_READ_WITHOUT_INPUT');
  const billedCost = input.billedCost === null || input.billedCost === undefined || input.billedCost === ''
    ? null
    : (Number.isFinite(Number(input.billedCost)) ? Number(input.billedCost) : null);
  const sdkCostUsd = numberOrNull(input.sdkCostUsd ?? requestTracking?.sdkCostUsd);

  return {
    inputTokens: toNumber(selected.inputTokens),
    outputTokens: toNumber(selected.outputTokens),
    cacheReadTokens: toNumber(selected.cacheReadTokens),
    cacheWriteTokens: toNumber(selected.cacheWriteTokens),
    retries: toNumber(input.retries),
    usageSource: selected.usageSource,
    authoritativeSource: input.authoritativeSource
      || (input.providerUsage || providerLayer.available ? 'provider' : (input.sdkUsage ? 'sdk' : 'manual')),
    estimatedCost: detail.value,
    costReason: detail.reason,
    costCompleteness: detail.completeness,
    costScope: 'estimate',
    currency: detail.currency || null,
    priceVersion: detail.priceVersion || null,
    billedCost,
    billedCostStatus: billedCost === null ? 'UNKNOWN' : 'PROVIDED',
    sdkCostUsd,
    sdkCostStatus: sdkCostUsd === null ? 'UNKNOWN' : 'SDK_ESTIMATE',
    usageCompleteness: requestTracking?.completeness || providerLayer.completeness || 'UNKNOWN',
    providerUsage: requestTracking?.providerUsage
      || (providerUsage && typeof providerUsage === 'object' ? providerUsage : null),
    usageLayers: {
      provider: providerLayer,
      sdk: sdkLayer,
      localEstimate: localEstimateLayer,
    },
    anomalies,
    rates: {
      inputPer1k: Number(rates.inputPer1k || 0),
      outputPer1k: Number(rates.outputPer1k || 0),
      cacheReadPer1k: Number(rates.cacheReadPer1k || 0),
      cacheWritePer1k: Number(rates.cacheWritePer1k || 0),
      currency: rates.currency || null,
      priceVersion: detail.priceVersion || null,
    },
  };
}

function estimateDailyCosts(daily, rates = {}, identity = {}) {
  const rows = [];
  const totals = { inputTokens: 0, outputTokens: 0, cost: 0, days: 0 };
  const selection = rates && (rates.priceCatalog || rates.catalog)
    ? selectRate(rates.priceCatalog || rates.catalog, { provider: identity.provider, model: identity.model })
    : { status: 'PASS', rate: rates };
  const usable = selection && selection.status === 'PASS' && selection.rate
    && Number(selection.rate.inputPer1k) >= 0 && Number(selection.rate.outputPer1k) >= 0;

  for (const [date, row] of Object.entries(daily || {})) {
    const inputTokens = Number(row && row.input) || 0;
    const outputTokens = Number(row && row.output) || 0;
    if (!inputTokens && !outputTokens) continue;
    totals.inputTokens += inputTokens;
    totals.outputTokens += outputTokens;
    totals.days += 1;
    if (!usable) {
      rows.push({ date, inputTokens, outputTokens, cost: null, currency: null, status: 'RATE_NOT_CONFIGURED' });
      continue;
    }
    const result = estimateCostDetail({
      inputTokens,
      outputTokens,
      inputIncludesCache: false,
      usageSource: 'estimated',
    }, rates, identity);
    if (result.value === null) {
      rows.push({ date, inputTokens, outputTokens, cost: null, currency: result.currency, status: result.reason || 'UNKNOWN' });
      continue;
    }
    totals.cost += result.value;
    rows.push({
      date,
      inputTokens,
      outputTokens,
      cost: result.value,
      currency: result.currency || selection.rate.currency,
      status: 'ESTIMATE',
    });
  }

  const rowsByDate = Object.fromEntries(rows.map(row => [row.date, row]));
  return {
    rows: rowsByDate,
    totals: {
      inputTokens: totals.inputTokens,
      outputTokens: totals.outputTokens,
      cost: usable ? Math.round(totals.cost * 1000000) / 1000000 : null,
      currency: usable ? (selection.rate.currency || rates.currency || null) : null,
      days: totals.days,
    },
    status: usable ? 'ESTIMATED' : 'RATE_NOT_CONFIGURED',
    priceVersion: usable ? (selection.rate.priceVersion || 'unversioned') : null,
  };
}

module.exports = { normalizeUsage, estimateCost, estimateCostDetail, buildUsageRecord, estimateDailyCosts };
