'use strict';

const TERMINAL = new Set(['completed', 'failed', 'interrupted', 'cancelled', 'waiting_user']);

function classifyFailure(message) {
  const text = String(message || '');
  if (!text.trim()) return '';
  if (/余额|欠费|insufficient|balance|402|quota|credit/i.test(text)) return 'billing';
  if (/401|403|unauthorized|invalid.*key|api key|鉴权|未授权/i.test(text)) return 'auth';
  if (/429|rate.?limit|too many requests|限流/i.test(text)) return 'rate_limit';
  if (/timeout|timed out|超时/i.test(text)) return 'timeout';
  if (/ECONNRESET|ECONNREFUSED|ENOTFOUND|network|socket|connection|网络|断线/i.test(text)) return 'network';
  if (/abort|cancel|取消|中止|暂停|stopped/i.test(text)) return 'cancelled';
  return 'runtime';
}

function normalizeTaskStatus(row = {}) {
  const raw = String(row.status || '').trim().toLowerCase();
  const errorMsg = row.errorMsg || row.error_msg || '';
  let key = 'unknown';
  let metadata={};try{metadata=typeof row.metadata==='string'?JSON.parse(row.metadata):row.metadata||{};}catch{}
  if(raw==='waiting_user'||metadata.completionStatus==='TEAM_REVIEW_PENDING')key='waiting_user';
  else if (raw === 'completed' || raw === 'success' || raw === 'succeeded') key = 'completed';
  else if (raw === 'failed' || raw === 'error') key = 'failed';
  else if (raw === 'interrupted' || raw === 'stale') key = 'interrupted';
  else if (raw === 'cancelled' || raw === 'canceled' || raw === 'stopped') key = 'cancelled';
  else if (raw === 'running') key = 'running';
  else if (raw === 'pending') key = 'pending';
  const failureKind = key === 'completed' ? '' : classifyFailure(errorMsg);
  const labels = {
    completed: '已完成',
    failed: failureKind === 'billing' ? '已中止 · 余额不足' : (failureKind === 'auth' ? '已中止 · 鉴权失败' : (failureKind === 'rate_limit' ? '已中止 · 限流' : '失败')),
    interrupted: '已中断',
    cancelled: '已取消',
    running: '运行中',
    pending: '等待中',
    waiting_user:'待队员确认',
    unknown: '未知',
  };
  return {
    key,
    label: labels[key],
    raw,
    terminal: TERMINAL.has(key),
    successful: key === 'completed',
    failureKind,
  };
}

function summarizeTaskRows(rows = []) {
  const stats = {
    total: 0,
    completed: 0,
    failed: 0,
    interrupted: 0,
    cancelled: 0,
    running: 0,
    pending: 0,
    unknown: 0,
    terminal: 0,
    durationMs: 0,
    completedDurationMs: 0,
    successRate: 0,
    failureKinds: {},
  };
  for (const row of rows) {
    const meta = normalizeTaskStatus(row);
    stats.total += 1;
    stats[meta.key] = (stats[meta.key] || 0) + 1;
    const duration = Number(row.duration_ms || row.durationMs || 0) || 0;
    stats.durationMs += duration;
    if (meta.successful) stats.completedDurationMs += duration;
    if (meta.terminal) stats.terminal += 1;
    if (meta.failureKind) stats.failureKinds[meta.failureKind] = (stats.failureKinds[meta.failureKind] || 0) + 1;
  }
  stats.successRate = stats.terminal > 0
    ? Math.round(stats.completed / stats.terminal * 100)
    : 0;
  return stats;
}

function groupTaskRowsByWorkspace(rows = []) {
  const groups = new Map();
  for (const row of rows) {
    const key = String(row.workspace_name || row.workspaceName || row.project_name || row.projectName || '').trim();
    if (!key) continue;
    if (!groups.has(key)) {
      groups.set(key, {
        workspaceName: key,
        projectName: row.project_name || row.projectName || key,
        runs: [],
      });
    }
    const group = groups.get(key);
    group.runs.push(row);
    if (row.project_name || row.projectName) group.projectName = row.project_name || row.projectName;
  }
  const out = [];
  for (const group of groups.values()) {
    group.runs.sort((a, b) => String(b.started_at || b.createdAt || '').localeCompare(String(a.started_at || a.createdAt || '')));
    const latest = group.runs[0] || {};
    out.push({
      workspaceName: group.workspaceName,
      projectName: group.projectName,
      runCount: group.runs.length,
      latest: {
        ...latest,
        ...normalizeTaskStatus(latest),
      },
      runs: group.runs,
    });
  }
  out.sort((a, b) => String(b.latest.started_at || b.latest.createdAt || '').localeCompare(String(a.latest.started_at || a.latest.createdAt || '')));
  return out;
}

module.exports = {
  TERMINAL,
  classifyFailure,
  normalizeTaskStatus,
  summarizeTaskRows,
  groupTaskRowsByWorkspace,
};
