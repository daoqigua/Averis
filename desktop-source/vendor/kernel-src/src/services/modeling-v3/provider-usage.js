'use strict';

const crypto = require('node:crypto');

const PROVIDERS = Object.freeze(['anthropic', 'openai', 'deepseek', 'generic']);

function numberOrNull(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : null;
}

function hasOwn(object, key) {
  return Boolean(object) && Object.prototype.hasOwnProperty.call(object, key);
}

function firstValue(object, paths) {
  for (const entry of paths) {
    const parts = entry.split('.');
    let current = object;
    let found = true;
    for (const part of parts) {
      if (!current || typeof current !== 'object' || !hasOwn(current, part)) {
        found = false;
        break;
      }
      current = current[part];
    }
    if (found) {
      const value = numberOrNull(current);
      if (value !== null) return { value, source: entry };
    }
  }
  return { value: null, source: null };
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
    .update(JSON.stringify(canonicalize(value == null ? null : value)))
    .digest('hex');
}

function normalizeProviderId(value) {
  const id = String(value || '').trim().toLowerCase();
  if (!id || id === 'auto' || id === 'unknown') return null;
  if (id === 'openai-compatible' || id === 'openai_compatible' || id === 'azure-openai') return 'openai';
  return PROVIDERS.includes(id) ? id : null;
}

function inferProviderFromConfig(config = {}) {
  if (!config || typeof config !== 'object') return 'auto';
  const explicit = normalizeProviderId(config.provider || config.apiProvider || config.vendor);
  if (explicit) return explicit;

  const format = String(config.apiFormat || config.format || '').toLowerCase();
  const baseUrl = String(config.baseURL || config.baseUrl || '').toLowerCase();
  const model = String(config.model || '').toLowerCase();
  if (/deepseek/.test(format)) return 'deepseek';
  if (/deepseek/.test(baseUrl) || /deepseek/.test(model)) return 'deepseek';
  if (/anthropic|claude/.test(format)) return 'anthropic';
  if (/openai|azure|gpt/.test(format)) return 'openai';

  if (/anthropic|claude/.test(baseUrl) || /claude/.test(model)) return 'anthropic';
  if (/openai|azure/.test(baseUrl) || /^(gpt|o[0-9])/.test(model)) return 'openai';
  return 'auto';
}

function detectProvider(usage) {
  if (!usage || typeof usage !== 'object' || Array.isArray(usage)) return 'generic';
  if (hasOwn(usage, 'prompt_cache_hit_tokens') || hasOwn(usage, 'prompt_cache_miss_tokens')) {
    return 'deepseek';
  }
  if (hasOwn(usage, 'prompt_tokens')
    || hasOwn(usage, 'completion_tokens')
    || hasOwn(usage, 'prompt_tokens_details')
    || hasOwn(usage, 'completion_tokens_details')) {
    return 'openai';
  }
  if (hasOwn(usage, 'input_tokens')
    || hasOwn(usage, 'output_tokens')
    || hasOwn(usage, 'cache_read_input_tokens')
    || hasOwn(usage, 'cache_creation_input_tokens')) {
    return 'anthropic';
  }
  return 'generic';
}

function normalizeGeneric(usage) {
  const input = firstValue(usage, [
    'input_tokens', 'inputTokens', 'prompt_tokens', 'promptTokens',
  ]);
  const output = firstValue(usage, [
    'output_tokens', 'outputTokens', 'completion_tokens', 'completionTokens',
  ]);
  const cacheRead = firstValue(usage, [
    'cache_read_input_tokens', 'cacheReadInputTokens', 'cache_read_tokens',
    'cacheReadTokens', 'prompt_tokens_details.cached_tokens',
    'input_tokens_details.cached_tokens',
  ]);
  const cacheWrite = firstValue(usage, [
    'cache_creation_input_tokens', 'cacheCreationInputTokens',
    'cache_write_tokens', 'cacheWriteTokens',
  ]);
  return {
    inputTokens: input.value,
    outputTokens: output.value,
    cacheReadTokens: cacheRead.value,
    cacheWriteTokens: cacheWrite.value,
    reasoningTokens: null,
    inputIncludesCache: false,
    outputIncludesReasoning: false,
    fieldMap: {
      inputTokens: input.source,
      outputTokens: output.source,
      cacheReadTokens: cacheRead.source,
      cacheWriteTokens: cacheWrite.source,
      reasoningTokens: null,
    },
  };
}

function normalizeProviderUsage(usage, options = {}) {
  const raw = usage && typeof usage === 'object' && !Array.isArray(usage) ? usage : null;
  const requested = normalizeProviderId(options.provider);
  const detected = detectProvider(raw);
  const provider = requested || detected;
  const errors = [];
  if (options.provider && String(options.provider).trim().toLowerCase() !== 'auto' && !requested) {
    errors.push('UNSUPPORTED_PROVIDER');
  }

  let values;
  if (provider === 'anthropic') {
    const input = firstValue(raw, ['input_tokens', 'inputTokens']);
    const output = firstValue(raw, ['output_tokens', 'outputTokens']);
    const cacheRead = firstValue(raw, ['cache_read_input_tokens', 'cacheReadInputTokens']);
    const cacheWrite = firstValue(raw, ['cache_creation_input_tokens', 'cacheCreationInputTokens']);
    const reasoning = firstValue(raw, ['reasoning_output_tokens', 'reasoning_tokens']);
    values = {
      inputTokens: input.value,
      outputTokens: output.value,
      cacheReadTokens: cacheRead.value,
      cacheWriteTokens: cacheWrite.value,
      reasoningTokens: reasoning.value,
      inputIncludesCache: false,
      outputIncludesReasoning: false,
      fieldMap: {
        inputTokens: input.source,
        outputTokens: output.source,
        cacheReadTokens: cacheRead.source,
        cacheWriteTokens: cacheWrite.source,
        reasoningTokens: reasoning.source,
      },
    };
  } else if (provider === 'openai') {
    const input = firstValue(raw, ['prompt_tokens', 'input_tokens', 'promptTokens', 'inputTokens']);
    const output = firstValue(raw, ['completion_tokens', 'output_tokens', 'completionTokens', 'outputTokens']);
    const cacheRead = firstValue(raw, [
      'prompt_tokens_details.cached_tokens',
      'input_tokens_details.cached_tokens',
      'cache_read_input_tokens',
    ]);
    const reasoning = firstValue(raw, [
      'completion_tokens_details.reasoning_tokens',
      'output_tokens_details.reasoning_tokens',
      'reasoning_tokens',
    ]);
    values = {
      inputTokens: input.value,
      outputTokens: output.value,
      cacheReadTokens: cacheRead.value,
      cacheWriteTokens: null,
      reasoningTokens: reasoning.value,
      inputIncludesCache: true,
      outputIncludesReasoning: reasoning.value !== null,
      fieldMap: {
        inputTokens: input.source,
        outputTokens: output.source,
        cacheReadTokens: cacheRead.source,
        cacheWriteTokens: null,
        reasoningTokens: reasoning.source,
      },
    };
  } else if (provider === 'deepseek') {
    const input = firstValue(raw, ['prompt_tokens', 'input_tokens', 'promptTokens', 'inputTokens']);
    const output = firstValue(raw, ['completion_tokens', 'output_tokens', 'completionTokens', 'outputTokens']);
    const cacheRead = firstValue(raw, ['prompt_cache_hit_tokens', 'cache_read_input_tokens']);
    const cacheMiss = firstValue(raw, ['prompt_cache_miss_tokens']);
    const reasoning = firstValue(raw, ['reasoning_tokens', 'completion_tokens_details.reasoning_tokens']);
    values = {
      inputTokens: input.value,
      outputTokens: output.value,
      cacheReadTokens: cacheRead.value,
      cacheWriteTokens: null,
      reasoningTokens: reasoning.value,
      inputIncludesCache: true,
      outputIncludesReasoning: reasoning.value !== null,
      fieldMap: {
        inputTokens: input.source,
        outputTokens: output.source,
        cacheReadTokens: cacheRead.source,
        cacheWriteTokens: null,
        reasoningTokens: reasoning.source,
        uncachedInputTokens: cacheMiss.source,
      },
      explicitUncachedInputTokens: cacheMiss.value,
    };
  } else {
    values = normalizeGeneric(raw);
  }

  const missingFields = [];
  if (values.inputTokens === null) missingFields.push('inputTokens');
  if (values.outputTokens === null) missingFields.push('outputTokens');
  const optionalMissingFields = [];
  if (values.cacheReadTokens === null) optionalMissingFields.push('cacheReadTokens');
  if (values.cacheWriteTokens === null) optionalMissingFields.push('cacheWriteTokens');

  let uncachedInputTokens = values.explicitUncachedInputTokens ?? null;
  if (uncachedInputTokens === null && values.inputTokens !== null) {
    if (values.inputIncludesCache) {
      uncachedInputTokens = values.cacheReadTokens === null
        ? null
        : Math.max(0, values.inputTokens - values.cacheReadTokens);
    } else {
      uncachedInputTokens = values.inputTokens;
    }
  }
  if (values.inputIncludesCache && uncachedInputTokens === null) {
    optionalMissingFields.push('uncachedInputTokens');
  }

  const totalValue = firstValue(raw, ['total_tokens', 'totalTokens']);
  const derivedTotal = values.inputTokens !== null && values.outputTokens !== null
    ? values.inputTokens + values.outputTokens
    : null;
  const error = options.error && typeof options.error === 'object' ? options.error : null;
  const errorStatusNumber = error && error.status !== null && error.status !== undefined
    ? Number(error.status)
    : null;
  // A provider that answers a non-empty prompt but reports zero output tokens is
  // far more likely to be withholding the count than to have produced nothing.
  // Treat it as partial so no downstream layer turns it into a completed record.
  const zeroOutputSuspected = !error
    && values.outputTokens === 0
    && values.inputTokens !== null
    && values.inputTokens > 0;
  const allZero = !error
    && values.inputTokens === 0
    && values.outputTokens === 0
    && (values.cacheReadTokens === null || values.cacheReadTokens === 0)
    && (values.cacheWriteTokens === null || values.cacheWriteTokens === 0);
  const zeroUsageSuspected = allZero;
  const suspectedFields = zeroOutputSuspected
    ? ['outputTokens']
    : (zeroUsageSuspected ? ['inputTokens', 'outputTokens'] : []);
  // An error response never counts as a completed usage observation, even when
  // every token field is present (or every field is zero).
  const completeness = error
    ? 'ERROR'
    : (zeroUsageSuspected
      ? 'UNKNOWN'
      : (missingFields.length === 0 && !zeroOutputSuspected
      ? 'COMPLETE'
      : (values.inputTokens !== null || values.outputTokens !== null ? 'PARTIAL' : 'UNKNOWN')));

  return {
    schemaVersion: 'modeling-v3.provider-usage.1',
    provider,
    detectedProvider: detected,
    providerWasExplicit: Boolean(requested),
    raw,
    rawSha256: raw ? hashValue(raw) : null,
    inputTokens: values.inputTokens,
    outputTokens: values.outputTokens,
    cacheReadTokens: values.cacheReadTokens,
    cacheWriteTokens: values.cacheWriteTokens,
    reasoningTokens: values.reasoningTokens,
    uncachedInputTokens,
    totalTokens: totalValue.value !== null ? totalValue.value : derivedTotal,
    inputIncludesCache: values.inputIncludesCache,
    outputIncludesReasoning: values.outputIncludesReasoning,
    fieldMap: values.fieldMap,
    missingFields,
    suspectedFields,
    zeroOutputSuspected,
    zeroUsageSuspected,
    optionalMissingFields,
    completeness,
    responseStatus: error ? 'ERROR' : 'OK',
    errorStatus: Number.isInteger(errorStatusNumber) && errorStatusNumber >= 100 ? errorStatusNumber : null,
    errorKind: error ? (String(error.kind || '').trim() || null) : null,
    retryable: error && typeof error.retryable === 'boolean' ? error.retryable : null,
    terminal: error && typeof error.terminal === 'boolean' ? error.terminal : null,
    errors,
  };
}

module.exports = {
  PROVIDERS,
  detectProvider,
  normalizeProviderId,
  normalizeProviderUsage,
  inferProviderFromConfig,
};
