'use strict';

// API failures are deliberately classified before the resume loop.  Billing,
// authentication and model errors are not transient network failures.
function classifyApiError(input) {
  const text = String(input || '');
  const m = text.match(/(?:API\s*Error|HTTP|status(?:Code)?|status)\s*[:=]?\s*(402|401|403|404|408|409|429|500|502|503|504)\b/i)
    || text.match(/^\s*(402|401|403|404|408|409|429|500|502|503|504)\b/);
  const status = m ? Number(m[1]) : null;
  if (status === 402) return { status, kind: 'billing', retryable: false };
  if (status === 401 || status === 403) return { status, kind: 'auth', retryable: false };
  if (status === 404 || status === 409) return { status, kind: 'request', retryable: false };
  if (status === 408 || status === 429 || (status >= 500 && status <= 504)) {
    return { status, kind: 'transient', retryable: true };
  }
  if (/insufficient balance|余额不足|quota|欠费|payment required|billing/i.test(text)) {
    return { status, kind: 'billing', retryable: false };
  }
  return { status: null, kind: 'unknown', retryable: false };
}

module.exports = { classifyApiError };
