'use strict';
// 提供方真实账单采集与任务级对账。
//
// 现实约束：DeepSeek 只开放 GET /user/balance（返回当前余额），没有请求级计费
// 接口，也没有 usage/cost API。因此“真实花费”只能由任务前后的余额差得到，再用
// 控制台账单做第三方核对。本地 token 估算只作为参考值，不参与判定。
//
// 该模块不发起付费模型请求；余额查询本身免费，失败只记 UNKNOWN，绝不阻塞任务。

const DEFAULT_TIMEOUT_MS = 4000;
// 余额接口只到 0.01 元，小于半个分位的消耗无法观测
const BALANCE_PRECISION = 0.005;

function numberOrNull(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function round2(value) {
  const number = numberOrNull(value);
  return number === null ? null : Math.round(number * 100) / 100;
}

function normalizeBaseURL(baseURL) {
  return String(baseURL || '').trim().replace(/\/+$/, '');
}

// 兼容 Anthropic 兼容层写法（.../v1、.../anthropic），余额接口固定在站点根
function balanceEndpoint(baseURL) {
  const base = normalizeBaseURL(baseURL);
  if (!base) return '';
  return base.replace(/\/(v1|anthropic|anthropic\/v1)$/i, '') + '/user/balance';
}

// 统一解析 DeepSeek 返回：{ is_available, balance_infos: [{ currency, total_balance, granted_balance, topped_up_balance }] }
function parseBalance(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { status: 'UNKNOWN', reason: 'PAYLOAD_INVALID', currency: '', total: null, granted: null, toppedUp: null, available: null };
  }
  const infos = Array.isArray(payload.balance_infos) ? payload.balance_infos.filter(x => x && typeof x === 'object') : [];
  if (!infos.length) {
    return { status: 'UNKNOWN', reason: 'BALANCE_INFOS_EMPTY', currency: '', total: null, granted: null, toppedUp: null, available: payload.is_available === true ? true : null };
  }
  const info = infos.find(item => String(item.currency || '').toUpperCase() === 'CNY') || infos[0];
  const total = round2(info.total_balance);
  if (total === null) {
    return { status: 'UNKNOWN', reason: 'TOTAL_BALANCE_INVALID', currency: String(info.currency || '').toUpperCase(), total: null, granted: null, toppedUp: null, available: null };
  }
  return {
    status: 'OK',
    reason: '',
    currency: String(info.currency || '').toUpperCase(),
    total,
    granted: round2(info.granted_balance),
    toppedUp: round2(info.topped_up_balance),
    available: payload.is_available !== false,
  };
}

async function fetchBalance({ baseURL, apiKey, fetchImpl, timeoutMs } = {}) {
  const endpoint = balanceEndpoint(baseURL);
  if (!endpoint || !apiKey) {
    return { status: 'UNKNOWN', reason: 'CONFIG_MISSING', endpoint, at: new Date().toISOString() };
  }
  const doFetch = fetchImpl || (typeof fetch === 'function' ? fetch : null);
  if (!doFetch) return { status: 'UNKNOWN', reason: 'FETCH_UNAVAILABLE', endpoint, at: new Date().toISOString() };

  let timer = null;
  let controller = null;
  try {
    if (typeof AbortController === 'function') {
      controller = new AbortController();
      timer = setTimeout(() => { try { controller.abort(); } catch {} }, Math.max(500, Number(timeoutMs) || DEFAULT_TIMEOUT_MS));
      if (timer.unref) timer.unref();
    }
    const response = await doFetch(endpoint, {
      method: 'GET',
      headers: { Authorization: 'Bearer ' + apiKey, Accept: 'application/json' },
      signal: controller ? controller.signal : undefined,
    });
    if (!response || response.ok !== true) {
      return {
        status: 'UNKNOWN',
        reason: 'HTTP_' + (response && response.status ? response.status : 'UNKNOWN'),
        httpStatus: response && response.status ? response.status : null,
        endpoint,
        at: new Date().toISOString(),
      };
    }
    const payload = await response.json();
    return Object.assign({ endpoint, at: new Date().toISOString() }, parseBalance(payload));
  } catch (error) {
    const aborted = error && (error.name === 'AbortError' || error.code === 'ABORT_ERR');
    return {
      status: 'UNKNOWN',
      reason: aborted ? 'TIMEOUT' : 'NETWORK_ERROR',
      message: String((error && error.message) || error || ''),
      endpoint,
      at: new Date().toISOString(),
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function insertSnapshot(db, { taskId, provider, phase, balance }) {
  const statement = db.prepare(`INSERT INTO provider_balance_snapshots
    (task_id, provider, currency, phase, status, reason, total_balance, granted_balance, topped_up_balance, endpoint, raw)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  statement.run(
    String(taskId || ''),
    String(provider || ''),
    String(balance.currency || ''),
    String(phase || 'manual'),
    String(balance.status || 'UNKNOWN'),
    String(balance.reason || ''),
    numberOrNull(balance.total),
    numberOrNull(balance.granted),
    numberOrNull(balance.toppedUp),
    String(balance.endpoint || ''),
    JSON.stringify({ at: balance.at || null, message: balance.message || '', httpStatus: balance.httpStatus ?? null, available: balance.available ?? null })
  );
}

// 取余额并落库；任何异常都吞掉，返回 balance 本身供调用方决定是否对账
async function recordSnapshot({ db, taskId, provider, phase, config, fetchImpl, timeoutMs } = {}) {
  const balance = await fetchBalance({
    baseURL: config && config.baseURL,
    apiKey: config && config.apiKey,
    fetchImpl,
    timeoutMs,
  });
  try {
    if (db && typeof db.prepare === 'function') insertSnapshot(db, { taskId, provider, phase, balance });
  } catch (error) {
    balance.persistError = String((error && error.message) || error || '');
  }
  return balance;
}

function readSnapshot(db, taskId, phase) {
  if (!db || typeof db.prepare !== 'function') return null;
  try {
    const row = db.prepare(`SELECT status, currency, total_balance, granted_balance, topped_up_balance
      FROM provider_balance_snapshots WHERE task_id = ? AND phase = ? ORDER BY id DESC LIMIT 1`).get(String(taskId || ''), String(phase));
    if (!row) return null;
    return {
      status: row.status,
      currency: row.currency,
      total: numberOrNull(row.total_balance),
      granted: numberOrNull(row.granted_balance),
      toppedUp: numberOrNull(row.topped_up_balance),
    };
  } catch {
    return null;
  }
}

// 纯函数：由前后快照判定这次任务真实扣了多少、可信度如何
function reconcileTask({ before, after, localEstimate = null, concurrentRuns = 0 } = {}) {
  const result = {
    status: 'UNKNOWN',
    reason: '',
    currency: '',
    beforeTotal: null,
    afterTotal: null,
    balanceDelta: null,
    grantedDelta: null,
    localEstimate: numberOrNull(localEstimate),
    variance: null,
    concurrentRuns: concurrentRuns === null ? null : Math.max(0, Number(concurrentRuns) || 0),
  };
  if (!before || !after || before.status !== 'OK' || after.status !== 'OK' || before.total === null || after.total === null) {
    result.reason = 'SNAPSHOT_MISSING';
    return result;
  }
  if (before.currency && after.currency && before.currency !== after.currency) {
    result.reason = 'CURRENCY_CHANGED';
    result.currency = after.currency;
    return result;
  }
  result.currency = after.currency || before.currency || '';
  result.beforeTotal = before.total;
  result.afterTotal = after.total;
  const delta = round2(before.total - after.total);
  result.balanceDelta = delta;
  if (before.granted !== null && before.granted !== undefined && after.granted !== null && after.granted !== undefined) {
    result.grantedDelta = round2(before.granted - after.granted);
  }
  if (delta < 0) {
    result.reason = 'TOPUP_OR_GRANT_CHANGE';
    return result;
  }
  if (result.localEstimate !== null) result.variance = round2(delta - result.localEstimate);
  if (delta === 0 && result.localEstimate !== null && result.localEstimate >= BALANCE_PRECISION) {
    result.reason = 'BELOW_BALANCE_PRECISION';
    return result;
  }
  if (result.concurrentRuns === null) {
    result.reason = 'CONCURRENT_RUNS_UNKNOWN';
    return result;
  }
  if (result.concurrentRuns > 0) {
    result.status = 'APPORTIONED';
    result.reason = 'CONCURRENT_RUNS';
    return result;
  }
  result.status = 'EXACT';
  return result;
}

function persistReconciliation(db, { taskId, provider, model, reconciliation }) {
  if (!db || typeof db.prepare !== 'function' || !taskId) return;
  db.prepare(`INSERT INTO task_cost_reconciliation
    (task_id, provider, model, currency, before_total, after_total, balance_delta, granted_delta, local_estimate, variance, concurrent_runs, status, reason)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(task_id) DO UPDATE SET
      currency = excluded.currency, before_total = excluded.before_total, after_total = excluded.after_total,
      balance_delta = excluded.balance_delta, granted_delta = excluded.granted_delta,
      local_estimate = excluded.local_estimate, variance = excluded.variance,
      concurrent_runs = excluded.concurrent_runs, status = excluded.status, reason = excluded.reason`).run(
    String(taskId),
    String(provider || ''),
    String(model || ''),
    String(reconciliation.currency || ''),
    reconciliation.beforeTotal,
    reconciliation.afterTotal,
    reconciliation.balanceDelta,
    reconciliation.grantedDelta,
    reconciliation.localEstimate,
    reconciliation.variance,
    reconciliation.concurrentRuns,
    reconciliation.status,
    reconciliation.reason
  );
}

function countConcurrentRuns(db, taskId) {
  if (!db || typeof db.prepare !== 'function') return null;
  try {
    const row = db.prepare("SELECT COUNT(*) AS c FROM task_logs WHERE status = 'running' AND id <> ?").get(String(taskId || ''));
    return numberOrNull(row?.c);
  } catch {
    return null;
  }
}

// 任务收尾：拍结束快照 → 与开始快照比对 → 落库
async function finishTask({ db, taskId, provider, model, config, localEstimate = null, fetchImpl, timeoutMs } = {}) {
  const concurrentRuns = countConcurrentRuns(db, taskId);
  const after = await recordSnapshot({ db, taskId, provider, phase: 'task_end', config, fetchImpl, timeoutMs });
  const before = readSnapshot(db, taskId, 'task_start');
  const reconciliation = reconcileTask({ before, after, localEstimate, concurrentRuns });
  try {
    persistReconciliation(db, { taskId, provider, model, reconciliation });
  } catch (error) {
    reconciliation.persistError = String((error && error.message) || error || '');
  }
  return reconciliation;
}

module.exports = {
  balanceEndpoint,
  parseBalance,
  fetchBalance,
  recordSnapshot,
  readSnapshot,
  reconcileTask,
  persistReconciliation,
  countConcurrentRuns,
  finishTask,
  BALANCE_PRECISION,
};
