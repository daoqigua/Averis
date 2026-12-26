'use strict';

const crypto = require('node:crypto');
const { normalizeProviderUsage, normalizeProviderId } = require('./provider-usage');
const { classifyApiError } = require('./retry-policy');

const SCHEMA_VERSION = 'modeling-v3.task-ledger.1';
const SECRET_PATTERNS = [
  /\bsk-[A-Za-z0-9_-]{8,}/g,
  /\b(?:bearer|basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi,
  /\b(?:api[-_]?key|access[-_]?token|auth[-_]?token|secret|password)\s*[:=]\s*["']?[^\s"',;]{4,}/gi,
];
const USAGE_FIELDS = [
  'inputTokens',
  'outputTokens',
  'cacheReadTokens',
  'cacheWriteTokens',
  'reasoningTokens',
  'uncachedInputTokens',
];
const CORE_FIELDS = ['inputTokens', 'outputTokens'];

function text(value) {
  if (value === null || value === undefined) return null;
  const valueText = String(value).trim();
  return valueText || null;
}

function integerOrNull(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isInteger(number) && number >= 0 ? number : null;
}

function booleanOrNull(value) {
  if (typeof value === 'boolean') return value;
  if (value === 'true') return true;
  if (value === 'false') return false;
  return null;
}

function sanitizeError(value, limit = 400) {
  let message = text(value);
  if (!message) return null;
  for (const pattern of SECRET_PATTERNS) message = message.replace(pattern, '[REDACTED]');
  if (message.length > limit) message = message.slice(0, limit - 3) + '...';
  return message;
}

function hashText(value) {
  return crypto.createHash('sha256').update(String(value || '')).digest('hex');
}

function firstInteger(...values) {
  for (const value of values) {
    if (value === null || value === undefined || value === '') continue;
    const number = Number(value);
    if (Number.isInteger(number) && number >= 100 && number <= 599) return number;
  }
  return null;
}

function contentTexts(value) {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(contentTexts);
  if (value && typeof value === 'object') {
    return typeof value.text === 'string' && value.text ? [value.text] : [];
  }
  return [];
}

function errorTextOf(value) {
  if (typeof value === 'string') return value;
  if (value && typeof value === 'object') {
    const candidate = value.message || value.error || value.text;
    return typeof candidate === 'string' ? candidate : '';
  }
  return '';
}

function providerRequestIdOf(value) {
  const match = String(value || '').match(/\brequest[_-]?id\s*[:=]\s*([A-Za-z0-9_-]{8,})/i);
  return match ? match[1] : null;
}

const ERROR_HINTS = /^\s*(?:API\s*Error|Error)\s*[:\-]|Insufficient Balance|insufficient_quota|payment required|invalid api key|authentication_error|余额不足|欠费/i;

function providerErrorOf(msg) {
  if (!msg || typeof msg !== 'object') return null;
  const explicit = msg.error && typeof msg.error === 'object' ? msg.error : null;
  const text = [
    errorTextOf(msg.error),
    ...(Array.isArray(msg.errors) ? msg.errors.map(errorTextOf) : [errorTextOf(msg.errors)]),
    ...contentTexts(msg.result),
    ...contentTexts(msg.message?.content ?? msg.message),
  ].filter(Boolean).join('\n');
  const status = firstInteger(
    msg.api_error_status,
    msg.statusCode,
    msg.status_code,
    explicit?.status,
    explicit?.statusCode,
    explicit?.code,
  ) ?? classifyApiError(text).status;
  const hinted = msg.is_error === true || Boolean(msg.error) || ERROR_HINTS.test(text);
  if (!hinted && status === null) return null;
  const classified = classifyApiError(text);
  const kind = classified.kind !== 'unknown'
    ? classified.kind
    : (msg.is_error === true ? 'result_error' : 'provider_error');
  const retryable = classified.retryable;
  return {
    status: status ?? classified.status ?? null,
    kind,
    retryable,
    terminal: retryable === false,
    message: text || null,
    providerRequestId: providerRequestIdOf(text),
  };
}

function pickUsage(normalized) {
  const usage = {};
  for (const field of USAGE_FIELDS) {
    const value = normalized[field];
    usage[field] = Number.isFinite(value) && value >= 0 ? value : null;
  }
  usage.inputIncludesCache = normalized.inputIncludesCache === true;
  usage.provider = normalized.provider;
  usage.completeness = normalized.completeness;
  usage.missingFields = Array.isArray(normalized.missingFields) ? normalized.missingFields.slice() : [];
  usage.suspectedFields = Array.isArray(normalized.suspectedFields) ? normalized.suspectedFields.slice() : [];
  usage.zeroOutputSuspected = normalized.zeroOutputSuspected === true;
  usage.zeroUsageSuspected = normalized.zeroUsageSuspected === true;
  usage.optionalMissingFields = Array.isArray(normalized.optionalMissingFields)
    ? normalized.optionalMissingFields.slice()
    : [];
  usage.fieldMap = normalized.fieldMap || null;
  usage.responseStatus = normalized.responseStatus || 'OK';
  usage.errorStatus = normalized.errorStatus ?? null;
  usage.errorKind = normalized.errorKind || null;
  usage.retryable = normalized.retryable ?? null;
  usage.terminal = normalized.terminal ?? null;
  return usage;
}

function boundedUsage(raw) {
  if (!raw || typeof raw !== 'object') return null;
  try {
    const text = JSON.stringify(raw);
    if (text.length <= 2000) return JSON.parse(text);
    return { truncated: true, sha256: hashText(text), length: text.length };
  } catch {
    return null;
  }
}

function hasUsageValue(usage) {
  return Boolean(usage) && USAGE_FIELDS.some(field => Number.isFinite(usage[field]));
}

function createLedger(options = {}) {
  const taskId = text(options.taskId) || '';
  const model = text(options.model) || '';
  const requestedProvider = text(options.provider);
  const billingProvider = requestedProvider && requestedProvider !== 'auto'
    ? (normalizeProviderId(requestedProvider) || requestedProvider.toLowerCase())
    : 'auto';
  const clock = typeof options.now === 'function' ? options.now : () => new Date();

  const events = [];
  const seen = new Map();
  const pendingRequests = [];
  const streams = new Map();
  const failureKeys = new Set();
  const terminalFailures = new Set();
  let drainedCount = 0;

  function resolveRequestId(explicit) {
    const id = text(explicit);
    if (id) {
      const index = pendingRequests.indexOf(id);
      if (index >= 0) pendingRequests.splice(index, 1);
      return { requestId: id, correlation: 'explicit' };
    }
    if (pendingRequests.length === 1) {
      return { requestId: pendingRequests.shift(), correlation: 'single_pending' };
    }
    if (pendingRequests.length > 1) {
      return { requestId: null, correlation: 'ambiguous' };
    }
    return { requestId: null, correlation: 'missing' };
  }

  function at() {
    try {
      const value = clock();
      return (value instanceof Date ? value : new Date(value)).toISOString();
    } catch {
      return new Date().toISOString();
    }
  }

  function baseEvent(kind, id) {
    return {
      schemaVersion: SCHEMA_VERSION,
      taskId,
      model,
      billingProvider,
      kind,
      id,
      at: at(),
    };
  }

  function pushOnce(kind, id, build) {
    const key = kind + ':' + id;
    if (seen.has(key)) return null;
    const event = build();
    seen.set(key, event);
    events.push(event);
    return event;
  }

  function recordResponse(input = {}) {
    const id = text(input.responseId || input.id || input.uuid);
    if (!id) return null;
    const error = input.error && typeof input.error === 'object' ? input.error : null;
    const existing = seen.get('response_observed:' + id);
    let rawUsage = input.usage && typeof input.usage === 'object' && !Array.isArray(input.usage)
      ? input.usage
      : null;
    if (existing && (error || existing.responseStatus === 'ERROR' || !rawUsage)) return null;
    if (existing) {
      const prior = existing.rawUsage || {};
      rawUsage = { ...prior };
      for (const [field, value] of Object.entries(input.usage)) {
        if (value != null && (input.streamUsage || prior[field] == null || prior[field] === 0)) {
          rawUsage[field] = value;
        }
      }
    }
    let normalized = null;
    if (rawUsage && Object.keys(rawUsage).length) {
      try {
        normalized = normalizeProviderUsage(rawUsage, { provider: 'auto', error });
      } catch {
        normalized = null;
      }
    }
    const usage = normalized && hasUsageValue(pickUsage(normalized)) ? pickUsage(normalized) : null;
    if (existing) {
      if (!usage || existing.rawSha256 === normalized.rawSha256) return null;
      const update = { usage, usageSource: 'provider', rawUsage: boundedUsage(rawUsage), rawSha256: normalized.rawSha256 };
      Object.assign(existing, update);
      const event = {
        ...baseEvent('response_usage_updated', id + ':' + events.length),
        responseId: id,
        requestId: existing.requestId,
        ...update,
      };
      events.push(event);
      return event;
    }
    const correlation = resolveRequestId(input.requestId || input.request_id);

    return pushOnce('response_observed', id, () => {
      const event = {
        ...baseEvent('response_observed', id),
        responseId: id,
        requestId: correlation.requestId,
        requestCorrelation: correlation.correlation,
        attempt: integerOrNull(input.attempt),
        usage,
        usageSource: usage ? 'provider' : 'UNKNOWN',
        responseStatus: error ? 'ERROR' : 'OK',
        errorStatus: error ? (integerOrNull(error.status) ?? null) : null,
        errorKind: error ? (text(error.kind) || null) : null,
        retryable: error && typeof error.retryable === 'boolean' ? error.retryable : null,
        terminal: error && typeof error.terminal === 'boolean' ? error.terminal : null,
        providerRequestId: error ? (text(error.providerRequestId) || null) : null,
        rawUsage: boundedUsage(rawUsage),
        rawSha256: usage ? normalized.rawSha256 : null,
      };
      return event;
    });
  }

  // A session result carries the provider's own totals for the whole run. When it
  // is present it outranks the sum of per-message observations, which may repeat
  // context tokens or omit output counts.
  function recordSessionUsage(input = {}) {
    const direct = input.usage && typeof input.usage === 'object' && !Array.isArray(input.usage)
      ? input.usage
      : null;
    const perModel = input.modelUsage && typeof input.modelUsage === 'object' && !Array.isArray(input.modelUsage)
      ? input.modelUsage
      : null;
    let merged = direct;
    if (!merged && perModel) {
      const totals = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
      let seen = false;
      for (const item of Object.values(perModel)) {
        if (!item || typeof item !== 'object') continue;
        seen = true;
        totals.input_tokens += Number(item.inputTokens ?? item.input_tokens ?? 0) || 0;
        totals.output_tokens += Number(item.outputTokens ?? item.output_tokens ?? 0) || 0;
        totals.cache_read_input_tokens += Number(item.cacheReadInputTokens ?? item.cache_read_input_tokens ?? 0) || 0;
        totals.cache_creation_input_tokens += Number(item.cacheCreationInputTokens ?? item.cache_creation_input_tokens ?? 0) || 0;
      }
      if (!seen) return null;
      merged = totals;
    }
    if (!merged) return null;
    let normalized;
    try {
      normalized = normalizeProviderUsage(merged, {
        provider: 'auto',
        error: input.error && typeof input.error === 'object' ? input.error : null,
      });
    } catch {
      return null;
    }
    // An all-zero or empty session total is not evidence of successful usage.
    // Keep the error record when one exists; otherwise do not let it override
    // request-level PARTIAL observations.
    if (normalized.completeness === 'UNKNOWN') return null;
    if (!hasUsageValue(pickUsage(normalized))) return null;
    const id = hashText(JSON.stringify(merged));
    return pushOnce('session_usage', id, () => ({
      ...baseEvent('session_usage', id),
      usage: pickUsage(normalized),
      rawUsage: boundedUsage(merged),
      rawSha256: normalized.rawSha256,
      scope: text(input.scope) || (perModel && !direct ? 'model_usage' : 'result_usage'),
      source: text(input.source) || 'result',
    }));
  }

  function recordFailure(input = {}) {
    const payload = typeof input === 'string' ? { error: input } : (input || {});
    const message = sanitizeError(payload.error || payload.message || payload.reason);
    const requestId = text(payload.requestId || payload.request_id);
    const attempt = integerOrNull(payload.attempt);
    const classified = classifyApiError(message || '');
    const explicitStatus = text(payload.status);
    const status = explicitStatus && /^\d{3}$/.test(explicitStatus)
      ? explicitStatus
      : (classified.status ? String(classified.status) : explicitStatus);
    const explicitKind = text(payload.kind || payload.errorKind);
    const errorKind = classified.kind !== 'unknown'
      ? classified.kind
      : (explicitKind || 'provider_error');
    const retryable = booleanOrNull(payload.retryable)
      ?? (classified.kind !== 'unknown' ? classified.retryable : null);
    const terminal = payload.terminal === true
      || (retryable === false && Boolean(status));
    const providerRequestId = text(payload.providerRequestId) || providerRequestIdOf(message);
    const terminalKey = terminal ? [status || '', errorKind].join('|') : null;
    if (terminalKey && terminalFailures.has(terminalKey)) return null;
    const failureKey = [status || '', errorKind, attempt === null ? '' : attempt, hashText(message || '')].join('|');
    if (failureKeys.has(failureKey)) return null;
    if (terminalKey) terminalFailures.add(terminalKey);
    failureKeys.add(failureKey);
    const id = text(payload.failureId || payload.id)
      || [requestId || 'unknown', attempt === null ? '' : attempt, errorKind, hashText(message || '')].join(':');
    return pushOnce('request_failed', id, () => ({
      ...baseEvent('request_failed', id),
      requestId,
      attempt,
      errorKind,
      status,
      retryable,
      terminal,
      providerRequestId,
      errorMessage: message,
      errorSha256: message ? hashText(message) : null,
    }));
  }

  function observe(msg) {
    if (!msg || typeof msg !== 'object') return null;

    if (msg.type === 'stream_event' && msg.event) {
      const event = msg.event;
      const lane = JSON.stringify([msg.session_id || null, msg.parent_tool_use_id || null]);
      if (event.type === 'message_start') {
        streams.delete(lane);
        if (event.message?.id) {
          streams.set(lane, {
            responseId: event.message.id,
            requestId: msg.request_id || msg.requestId || event.message.request_id,
            usage: event.message.usage,
          });
        }
      } else if (event.type === 'message_delta' || event.type === 'message_stop') {
        const stream = streams.get(lane);
        if (!stream) return null;
        if (event.type === 'message_stop') {
          streams.delete(lane);
          if (seen.has('response_observed:' + stream.responseId)) return null;
        }
        stream.usage = { ...stream.usage, ...event.usage };
        return recordResponse({ ...stream, streamUsage: true });
      }
      return null;
    }

    if (msg.type === 'system' && msg.subtype === 'status' && msg.status === 'requesting') {
      const id = text(msg.uuid || msg.request_id || msg.requestId);
      if (!id) return null;
      const event = pushOnce('request_observed', id, () => ({
        ...baseEvent('request_observed', id),
        requestId: id,
      }));
      if (event) pendingRequests.push(id);
      return event;
    }

    if (msg.type === 'system' && msg.subtype === 'api_retry') {
      const attempt = integerOrNull(msg.attempt);
      const requestId = text(msg.request_id || msg.requestId || msg.uuid);
      const id = text(msg.uuid) || [requestId || 'retry', attempt === null ? '' : attempt].join(':');
      return pushOnce('retry_observed', id, () => ({
        ...baseEvent('retry_observed', id),
        requestId,
        attempt,
        retryOf: text(msg.retry_of || msg.retryOf) || (attempt && attempt > 1 ? requestId : null),
        delayMs: integerOrNull(msg.delay_ms || msg.delayMs),
      }));
    }

    if (msg.type === 'assistant' && msg.message && typeof msg.message === 'object') {
      const error = providerErrorOf(msg);
      const responseId = text(msg.message.id)
        || (error ? 'error:' + hashText([msg.uuid, error.status, error.message].join('|')).slice(0, 24) : null);
      const response = recordResponse({
        responseId,
        requestId: msg.request_id || msg.requestId || msg.message.request_id,
        attempt: msg.attempt,
        usage: msg.message.usage,
        error,
      });
      if (error) {
        recordFailure({
          requestId: text(response?.requestId || msg.uuid || msg.request_id || msg.requestId),
          attempt: msg.attempt,
          error: error.message || 'provider error',
          status: error.status,
          kind: error.kind,
          retryable: error.retryable,
          terminal: error.terminal,
          providerRequestId: error.providerRequestId,
        });
      }
      return response;
    }

    if (msg.type === 'system' && (msg.subtype === 'api_error' || msg.subtype === 'error')) {
      const error = providerErrorOf(msg) || {
        status: null,
        kind: 'provider_error',
        retryable: null,
        terminal: null,
        message: null,
        providerRequestId: null,
      };
      return recordFailure({
        requestId: text(msg.uuid || msg.request_id || msg.requestId),
        attempt: msg.attempt,
        error: error.message || 'provider error',
        status: error.status,
        kind: error.kind,
        retryable: error.retryable,
        terminal: error.terminal,
        providerRequestId: error.providerRequestId,
      });
    }

    if (msg.type === 'result' && (msg.uuid || msg.session_id)) {
      const error = msg.is_error === true ? providerErrorOf(msg) : null;
      recordSessionUsage({
        usage: msg.usage || msg.total_usage || msg.totalUsage,
        modelUsage: msg.modelUsage || msg.model_usage,
        error,
      });
      if (error) {
        recordFailure({
          requestId: text(msg.session_id || msg.uuid),
          attempt: msg.attempt,
          error: error.message || 'result error',
          status: error.status,
          kind: error.kind,
          retryable: error.retryable,
          terminal: error.terminal,
          providerRequestId: error.providerRequestId,
        });
      }
      const id = text(msg.uuid) || 'result:' + hashText([
        msg.session_id,
        msg.num_turns,
        msg.duration_ms,
      ].join('|')).slice(0, 16);
      return pushOnce('result_observed', id, () => ({
        ...baseEvent('result_observed', id),
        requestId: text(msg.session_id),
        subtype: text(msg.subtype),
        isError: msg.is_error === true,
        errorStatus: error?.status ?? null,
        errorKind: error?.kind ?? null,
        retryable: error?.retryable ?? null,
        terminal: error?.terminal ?? null,
        numTurns: integerOrNull(msg.num_turns),
        durationMs: integerOrNull(msg.duration_ms || msg.duration_api_ms),
        sdkCostUsd: Number.isFinite(Number(msg.total_cost_usd)) ? Number(msg.total_cost_usd) : null,
      }));
    }

    return null;
  }

  function summary() {
    const responses = events.filter(event => event.kind === 'response_observed');
    const errorResponses = responses.filter(event => event.responseStatus === 'ERROR');
    const usageRecords = responses.filter(event => event.responseStatus !== 'ERROR' && hasUsageValue(event.usage));
    const failures = events.filter(event => event.kind === 'request_failed');
    const retries = events.filter(event => event.kind === 'retry_observed');
    const requests = events.filter(event => event.kind === 'request_observed');

    const aggregate = {};
    const missingFields = new Set();
    for (const field of USAGE_FIELDS) {
      if (!usageRecords.length) {
        aggregate[field] = null;
        continue;
      }
      let total = 0;
      let complete = true;
      for (const record of usageRecords) {
        const value = record.usage?.[field];
        if (!Number.isFinite(value)) {
          complete = false;
          break;
        }
        total += value;
      }
      if (!complete) {
        aggregate[field] = null;
        missingFields.add(field);
      } else {
        aggregate[field] = total;
      }
    }
    for (const field of CORE_FIELDS) {
      if (usageRecords.some(record => !Number.isFinite(record.usage?.[field]))) missingFields.add(field);
    }

    const providerUsage = usageRecords.length
      ? {
        inputTokens: aggregate.inputTokens,
        outputTokens: aggregate.outputTokens,
        cacheReadTokens: aggregate.cacheReadTokens,
        cacheWriteTokens: aggregate.cacheWriteTokens,
        reasoningTokens: aggregate.reasoningTokens,
        uncachedInputTokens: aggregate.uncachedInputTokens,
        totalTokens: aggregate.inputTokens !== null && aggregate.outputTokens !== null
          ? aggregate.inputTokens + aggregate.outputTokens
          : null,
        inputIncludesCache: usageRecords.every(record => record.usage?.inputIncludesCache === true),
      }
      : null;

    const sessionEvents = events.filter(event => event.kind === 'session_usage'
      && (event.usage?.completeness === 'COMPLETE' || event.usage?.completeness === 'PARTIAL'));
    // Prefer a complete session total over a partial one, regardless of which
    // message arrived first.
    const sessionEvent = sessionEvents.find(event => event.usage?.completeness === 'COMPLETE')
      || sessionEvents[0];
    const sessionUsage = sessionEvent ? sessionEvent.usage : null;
    const chosen = sessionUsage || providerUsage;

    const allComplete = usageRecords.length > 0
      && usageRecords.every(record => record.usage?.completeness === 'COMPLETE')
      && usageRecords.every(record => (record.usage?.optionalMissingFields || [])
        .every(field => field === 'cacheWriteTokens'))
      && aggregate.inputTokens !== null
      && aggregate.outputTokens !== null;
    const anyCore = aggregate.inputTokens !== null || aggregate.outputTokens !== null;
    const responseCompleteness = usageRecords.length
      ? (allComplete ? 'COMPLETE' : (anyCore ? 'PARTIAL' : 'UNKNOWN'))
      : 'UNKNOWN';
    const completeness = sessionUsage && sessionUsage.completeness !== 'UNKNOWN'
      ? sessionUsage.completeness
      : responseCompleteness;
    const partialResponseCount = usageRecords
      .filter(record => record.usage?.completeness !== 'COMPLETE').length;
    const requestCorrelation = responses.reduce((counts, event) => {
      const key = event.requestCorrelation || 'missing';
      counts[key] = (counts[key] || 0) + 1;
      return counts;
    }, {});
    const resultEvent = events.find(event => event.kind === 'result_observed');
    const sdkCostUsd = resultEvent && Number.isFinite(Number(resultEvent.sdkCostUsd))
      ? Number(resultEvent.sdkCostUsd)
      : null;

    return {
      schemaVersion: SCHEMA_VERSION,
      taskId,
      model,
      billingProvider,
      observedRequestEvents: requests.length,
      observedRetries: retries.length,
      observedResponses: responses.length,
      observedFailures: failures.length,
      observedSuccessfulResponses: usageRecords.length,
      errorResponseCount: errorResponses.length,
      clientRequestCount: requests.length || null,
      retryCount: retries.length,
      failureCount: failures.length,
      providerUsage,
      responseSumUsage: providerUsage,
      sessionUsage,
      aggregationScope: sessionUsage ? 'session_result' : (usageRecords.length ? 'response_sum' : 'none'),
      inputTokens: chosen ? chosen.inputTokens : null,
      outputTokens: chosen ? chosen.outputTokens : null,
      cacheReadTokens: chosen ? chosen.cacheReadTokens : null,
      cacheWriteTokens: chosen ? chosen.cacheWriteTokens : null,
      reasoningTokens: chosen ? chosen.reasoningTokens : null,
      uncachedInputTokens: chosen ? chosen.uncachedInputTokens : null,
      totalTokens: chosen && chosen.inputTokens !== null && chosen.outputTokens !== null
        ? chosen.inputTokens + chosen.outputTokens
        : null,
      inputIncludesCache: chosen ? chosen.inputIncludesCache : null,
      usageSource: chosen
        ? (completeness === 'COMPLETE' ? 'provider' : 'provider_partial')
        : 'UNKNOWN',
      usageRecordCount: usageRecords.length,
      partialResponseCount,
      requestCorrelation,
      providerRequestCount: null,
      successfulProviderRequests: usageRecords.length,
      failedProviderRequests: failures.length,
      completeness,
      missingFields: sessionUsage
        ? [...new Set([...(sessionUsage.missingFields || []), ...(sessionUsage.suspectedFields || [])])]
        : [...missingFields],
      suspectedFields: sessionUsage ? [...(sessionUsage.suspectedFields || [])] : [],
      sdkCostUsd,
      sdkCostStatus: sdkCostUsd === null ? 'UNKNOWN' : 'SDK_ESTIMATE',
      billedCost: null,
      billedCostStatus: 'UNKNOWN',
    };
  }

  // Incremental persistence: the ledger keeps the authoritative event list, and
  // the runner appends only events it has not written to the JSONL yet. This
  // keeps failures and session totals in the append-only trail without
  // duplicating response events.
  // 运行中的实时用量（给界面底部栏用）。
  // 与 summary() 的差别：summary 要求「所有响应都带同一字段」才给合计（账本口径严格），
  // 这里只要有一条响应带缓存字段就累计，并标记 partial；完全没回传则为 null，
  // 绝不把「未知」折算成 0，以免界面画出假的命中率。
  function liveUsage() {
    const responses = events.filter(event => event.kind === 'response_observed'
      && event.responseStatus !== 'ERROR'
      && hasUsageValue(event.usage));
    let inputTokens = 0;
    let outputTokens = 0;
    let cacheReadTokens = 0;
    let cacheWriteTokens = 0;
    let cacheReadSeen = false;
    let cacheWriteSeen = false;
    let cacheReadMissing = 0;
    let cacheWriteMissing = 0;
    for (const record of responses) {
      const usage = record.usage || {};
      if (Number.isFinite(usage.inputTokens)) inputTokens += usage.inputTokens;
      if (Number.isFinite(usage.outputTokens)) outputTokens += usage.outputTokens;
      if (Number.isFinite(usage.cacheReadTokens)) {
        cacheReadTokens += usage.cacheReadTokens;
        cacheReadSeen = true;
      } else {
        cacheReadMissing += 1;
      }
      if (Number.isFinite(usage.cacheWriteTokens)) {
        cacheWriteTokens += usage.cacheWriteTokens;
        cacheWriteSeen = true;
      } else {
        cacheWriteMissing += 1;
      }
    }
    return {
      inputTokens,
      outputTokens,
      cacheReadTokens: cacheReadSeen ? cacheReadTokens : null,
      cacheWriteTokens: cacheWriteSeen ? cacheWriteTokens : null,
      cacheReadPartial: cacheReadSeen && cacheReadMissing > 0,
      cacheWritePartial: cacheWriteSeen && cacheWriteMissing > 0,
      responseCount: responses.length,
    };
  }

  function drain() {
    const fresh = events.slice(drainedCount);
    drainedCount = events.length;
    return fresh.map(event => JSON.parse(JSON.stringify(event)));
  }

  function snapshot() {
    return {
      schemaVersion: SCHEMA_VERSION,
      taskId,
      model,
      billingProvider,
      generatedAt: at(),
      summary: summary(),
      events: events.map(event => JSON.parse(JSON.stringify(event))),
      responses: events.filter(event => event.kind === 'response_observed')
        .map(event => JSON.parse(JSON.stringify(event))),
      retries: events.filter(event => event.kind === 'retry_observed')
        .map(event => JSON.parse(JSON.stringify(event))),
      failures: events.filter(event => event.kind === 'request_failed')
        .map(event => JSON.parse(JSON.stringify(event))),
    };
  }

  return { observe, recordResponse, recordFailure, summary, liveUsage, snapshot, drain, events };
}

module.exports = { createLedger, sanitizeError };
