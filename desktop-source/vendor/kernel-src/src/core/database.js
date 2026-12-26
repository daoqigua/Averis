// parse — 数据库核心（better-sqlite3 + AES-256-GCM 加密）
const path = require('path');
const fs = require('fs');
const dbCrypto = require('./crypto');
const account = require('./account');
const taskStatus = require('./task-status');
const { localDateKey } = require('./date-key');

let db = null;

// 完全不继承旧模板配置：当规则库升级到该版本时，一次性清空模板相关设置，
//   避免旧版本（2.5「完整调入」/ 旧2.6「拼接式」）残留的 solveScheme/paperFormat/current_project
//   指向已不存在的模板，导致新装用户「模板加载不出来 / 模板下载失败 / 运行代码路径不对」。
const TPL_RESET_VERSION = '2.6.6';

function init(rootDir) {
  let dataDir;
  try {
    const { app } = require('electron');
    dataDir = path.join(app.getPath('userData'), 'data');
  } catch(e) {
    dataDir = path.join(rootDir, '.parse-data');
  }
  if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });

  const Database = require('better-sqlite3');
  const dbPath = path.join(dataDir, 'parse.db');
  db = new Database(dbPath);

  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');

  // ── 建表 ──
  db.exec(`
    CREATE TABLE IF NOT EXISTS settings (
      key   TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS history (
      id             TEXT PRIMARY KEY,
      project_name   TEXT NOT NULL,
      workspace_name TEXT NOT NULL,
      project_path   TEXT NOT NULL,
      timestamp      TEXT NOT NULL,
      output_path    TEXT DEFAULT '',
      owner          TEXT DEFAULT '',
      created_at     TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS usage_daily (
      owner         TEXT DEFAULT '',
      date          TEXT NOT NULL,
      input_tokens  INTEGER DEFAULT 0,
      output_tokens INTEGER DEFAULT 0,
      tasks         INTEGER DEFAULT 0,
      duration_ms   INTEGER DEFAULT 0,
      PRIMARY KEY (owner, date)
    );

    CREATE TABLE IF NOT EXISTS usage_tasks (
      id            TEXT PRIMARY KEY,
      model         TEXT DEFAULT '',
      input_tokens  INTEGER DEFAULT 0,
      output_tokens INTEGER DEFAULT 0,
      duration_ms   INTEGER DEFAULT 0,
      status        TEXT DEFAULT '',
      owner         TEXT DEFAULT '',
      created_at    TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS usage_hourly (
      owner         TEXT DEFAULT '',
      date          TEXT NOT NULL,
      hour          INTEGER NOT NULL,
      input_tokens  INTEGER DEFAULT 0,
      output_tokens INTEGER DEFAULT 0,
      tasks         INTEGER DEFAULT 0,
      PRIMARY KEY (owner, date, hour)
    );

    CREATE TABLE IF NOT EXISTS name_overrides (
      workspace_name TEXT PRIMARY KEY,
      display_name   TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS app_state (
      key   TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS task_logs (
      id             TEXT PRIMARY KEY,
      task_type      TEXT NOT NULL,
      status         TEXT NOT NULL,
      project_name   TEXT DEFAULT '',
      workspace_name TEXT DEFAULT '',
      started_at     TEXT DEFAULT (datetime('now')),
      finished_at    TEXT,
      duration_ms    INTEGER DEFAULT 0,
      input_tokens   INTEGER DEFAULT 0,
      output_tokens  INTEGER DEFAULT 0,
      error_msg      TEXT DEFAULT '',
      owner          TEXT DEFAULT '',
      metadata       TEXT DEFAULT '{}'
    );

    CREATE TABLE IF NOT EXISTS file_operations (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      task_id     TEXT,
      operation   TEXT NOT NULL,
      file_path   TEXT NOT NULL,
      file_size   INTEGER DEFAULT 0,
      created_at  TEXT DEFAULT (datetime('now')),
      FOREIGN KEY (task_id) REFERENCES task_logs(id)
    );

    -- 提供方余额快照：真实账单只能靠余额差得到（DeepSeek 无请求级计费接口）
    CREATE TABLE IF NOT EXISTS provider_balance_snapshots (
      id             INTEGER PRIMARY KEY AUTOINCREMENT,
      task_id        TEXT DEFAULT '',
      provider       TEXT DEFAULT '',
      currency       TEXT DEFAULT '',
      phase          TEXT NOT NULL,
      status         TEXT NOT NULL,
      reason         TEXT DEFAULT '',
      total_balance  REAL,
      granted_balance REAL,
      topped_up_balance REAL,
      endpoint       TEXT DEFAULT '',
      raw            TEXT DEFAULT '{}',
      created_at     TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS task_cost_reconciliation (
      task_id        TEXT PRIMARY KEY,
      provider       TEXT DEFAULT '',
      model          TEXT DEFAULT '',
      currency       TEXT DEFAULT '',
      before_total   REAL,
      after_total    REAL,
      balance_delta  REAL,
      granted_delta  REAL,
      local_estimate REAL,
      variance       REAL,
      concurrent_runs INTEGER DEFAULT 0,
      status         TEXT NOT NULL,
      reason         TEXT DEFAULT '',
      created_at     TEXT DEFAULT (datetime('now'))
    );
  `);

  try { db.exec("CREATE INDEX IF NOT EXISTS idx_balance_snapshots_task ON provider_balance_snapshots(task_id, phase)"); } catch {}

  // 按账号隔离：旧库补 owner 列 + usage 表改复合主键（owner, date[, hour]）
  try { db.prepare("ALTER TABLE history ADD COLUMN owner TEXT DEFAULT ''").run(); } catch {}
  try { db.prepare("ALTER TABLE usage_tasks ADD COLUMN owner TEXT DEFAULT ''").run(); } catch {}
  try { db.prepare("ALTER TABLE task_logs ADD COLUMN owner TEXT DEFAULT ''").run(); } catch {}
  try {
    const dc = db.prepare("PRAGMA table_info(usage_daily)").all();
    if (!dc.some(c => c.name === 'owner')) {
      db.exec(`CREATE TABLE IF NOT EXISTS usage_daily_new (
        owner TEXT DEFAULT '', date TEXT NOT NULL,
        input_tokens INTEGER DEFAULT 0, output_tokens INTEGER DEFAULT 0,
        tasks INTEGER DEFAULT 0, duration_ms INTEGER DEFAULT 0,
        PRIMARY KEY (owner, date)
      );`);
      db.exec(`INSERT OR IGNORE INTO usage_daily_new (owner, date, input_tokens, output_tokens, tasks, duration_ms)
        SELECT '', date, input_tokens, output_tokens, tasks, duration_ms FROM usage_daily;`);
      db.exec(`DROP TABLE usage_daily;`);
      db.exec(`ALTER TABLE usage_daily_new RENAME TO usage_daily;`);
    }
  } catch {}
  try {
    const hc = db.prepare("PRAGMA table_info(usage_hourly)").all();
    if (!hc.some(c => c.name === 'owner')) {
      db.exec(`CREATE TABLE IF NOT EXISTS usage_hourly_new (
        owner TEXT DEFAULT '', date TEXT NOT NULL, hour INTEGER NOT NULL,
        input_tokens INTEGER DEFAULT 0, output_tokens INTEGER DEFAULT 0,
        tasks INTEGER DEFAULT 0,
        PRIMARY KEY (owner, date, hour)
      );`);
      db.exec(`INSERT OR IGNORE INTO usage_hourly_new (owner, date, hour, input_tokens, output_tokens, tasks)
        SELECT '', date, hour, input_tokens, output_tokens, tasks FROM usage_hourly;`);
      db.exec(`DROP TABLE usage_hourly;`);
      db.exec(`ALTER TABLE usage_hourly_new RENAME TO usage_hourly;`);
    }
  } catch {}

  // 回填 usage_hourly（从 usage_tasks 的 created_at + token 数据）
  try {
    // 清理旧的无效数据（全是0 token的）
    const hasBadData = db.prepare("SELECT COUNT(*) AS c FROM usage_hourly WHERE input_tokens = 0 AND output_tokens = 0").get().c;
    if (hasBadData > 0) {
      db.prepare("DELETE FROM usage_hourly").run();
    }
    const hasHourly = db.prepare("SELECT COUNT(*) AS c FROM usage_hourly").get().c;
    if (hasHourly === 0) {
      const tasks = db.prepare("SELECT created_at, input_tokens, output_tokens FROM usage_tasks WHERE created_at IS NOT NULL").all();
      for (const t of tasks) {
        if (!t.created_at) continue;
        const dt = new Date(t.created_at.replace(' ', 'T'));
        if (isNaN(dt.getTime())) continue;
        const date = dt.toISOString().split('T')[0];
        const hour = dt.getHours();
        const existing = db.prepare('SELECT * FROM usage_hourly WHERE date = ? AND hour = ?').get(date, hour);
        if (existing) {
          db.prepare('UPDATE usage_hourly SET input_tokens = input_tokens + ?, output_tokens = output_tokens + ?, tasks = tasks + 1 WHERE date = ? AND hour = ?')
            .run(t.input_tokens || 0, t.output_tokens || 0, date, hour);
        } else {
          db.prepare('INSERT INTO usage_hourly (date, hour, input_tokens, output_tokens, tasks) VALUES (?, ?, ?, ?, 1)')
            .run(date, hour, t.input_tokens || 0, t.output_tokens || 0);
        }
      }
    }
  } catch (e) { /* 静默 */ }

  // 把模块级 API 挂到 db 实例上（ctx.db.xxx 各处调用生效；prepare 等原生方法不受影响）
  Object.assign(db, {
    getSetting, setSetting, deleteSetting, getAllSettings,
    getState, setState,
    getDb,
  });

  return { db, dataDir };
}

// ── 通用 helpers ──

// 明文存储白名单：赛题信息 / 写作设置等非敏感字段。
//   这些值从界面到模板关键词全程明文传递（模板里 \group{} \tihao{} 等直接注入，
//   不走提示词）。若加密存储，读取路径漏解密时会把密文直接写进模板/CLAUDE.md，编译出来就是
//   一串 hex 乱码（见 P1 封面乱码修复）。敏感凭据（apiKey/inviteCode 等）仍保持加密。
const PLAINTEXT_SETTING_KEYS = new Set([
  'teamCode', 'group', 'problemNumber',
  'enableTeamCode', 'enableGroup', 'enableProblemNum',
  'enableStyle', 'stylePrompt', 'writingLang',
  'enableChartPalette', 'chartPalette',
]);

function _parse(v) {
  if (typeof v !== 'string') return v;
  if (v === 'true') return true;
  if (v === 'false') return false;
  if (v === 'null') return null;
  if ((v.startsWith('{') || v.startsWith('[')) && (v.endsWith('}') || v.endsWith(']'))) {
    try { return JSON.parse(v); } catch(e) { /* 普通字符串 */ }
  }
  return v;
}

function getSetting(key, fallback = '') {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  // decrypt() 对明文（无冒号/非三段密文）原样返回，对历史密文自动解密，两者兼容
  return row ? _parse(dbCrypto.decrypt(row.value)) : fallback;
}

function setSetting(key, value) {
  var serialized = (typeof value === 'string') ? value : JSON.stringify(value);
  // 白名单字段明文存储（明文传递的赛题信息），其余仍 AES-GCM 加密
  const stored = PLAINTEXT_SETTING_KEYS.has(key) ? serialized : dbCrypto.encrypt(serialized);
  db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(key, stored);
}

function deleteSetting(key) {
  db.prepare('DELETE FROM settings WHERE key = ?').run(key);
}

function getAllSettings() {
  const rows = db.prepare('SELECT key, value FROM settings').all();
  const out = {};
  for (const r of rows) out[r.key] = _parse(dbCrypto.decrypt(r.value));
  return out;
}

// ── app_state ──
function getState(key, fallback = '') {
  const row = db.prepare('SELECT value FROM app_state WHERE key = ?').get(key);
  return row ? row.value : fallback;
}

function setState(key, value) {
  db.prepare('INSERT OR REPLACE INTO app_state (key, value) VALUES (?, ?)').run(key, String(value));
}

// ── history（按账号隔离） ──
function getHistory(limit = 15) {
  return db.prepare('SELECT * FROM history WHERE owner = ? ORDER BY created_at DESC LIMIT ?').all(account.getOwner(), limit);
}

function addHistory(entry) {
  db.prepare(`INSERT OR REPLACE INTO history (id, project_name, workspace_name, project_path, timestamp, output_path, owner, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))`).run(
    entry.id, entry.projectName || entry.project_name,
    entry.workspaceName || entry.workspace_name,
    entry.projectPath || entry.project_path,
    entry.timestamp, entry.outputPath || entry.output_path || '',
    account.getOwner()
  );
}

function deleteHistory(id) {
  db.prepare('DELETE FROM history WHERE id = ? AND owner = ?').run(id, account.getOwner());
}

function renameHistory(id, newName) {
  db.prepare('UPDATE history SET project_name = ? WHERE id = ? AND owner = ?').run(newName, id, account.getOwner());
}

function clearHistory() {
  db.prepare('DELETE FROM history WHERE owner = ?').run(account.getOwner());
}

// ── name overrides ──
function getNameOverrides() {
  const rows = db.prepare('SELECT * FROM name_overrides').all();
  const out = {};
  for (const r of rows) out[r.workspace_name] = r.display_name;
  return out;
}

function setNameOverride(workspaceName, displayName) {
  db.prepare('INSERT OR REPLACE INTO name_overrides (workspace_name, display_name) VALUES (?, ?)').run(workspaceName, displayName);
}

function deleteNameOverride(workspaceName) {
  db.prepare('DELETE FROM name_overrides WHERE workspace_name = ?').run(workspaceName);
}

// ── usage（按账号隔离） ──
function getUsageStats() {
  const owner = account.getOwner();
  const daily = {};
  const dRows = db.prepare('SELECT * FROM usage_daily WHERE owner = ? ORDER BY date DESC').all(owner);
  for (const r of dRows) {
    daily[r.date] = { input: r.input_tokens, output: r.output_tokens, tasks: r.tasks, durationMs: r.duration_ms };
  }
  let tasks = [];
  try {
    tasks = db.prepare(`SELECT id, task_type, status, project_name, workspace_name,
      started_at AS created_at, input_tokens, output_tokens, duration_ms, error_msg
      FROM task_logs WHERE owner = ? ORDER BY started_at DESC LIMIT 100`).all(owner);
  } catch {}
  if (!tasks.length) {
    tasks = db.prepare('SELECT * FROM usage_tasks WHERE owner = ? ORDER BY created_at DESC LIMIT 100').all(owner);
  }
  tasks = tasks.map(task => ({ ...task, ...taskStatus.normalizeTaskStatus(task) }));
  const taskStats = taskStatus.summarizeTaskRows(tasks);
  const taskGroups = taskStatus.groupTaskRowsByWorkspace(tasks);
  const totals = db.prepare('SELECT COALESCE(SUM(input_tokens),0) AS input, COALESCE(SUM(output_tokens),0) AS output, COALESCE(SUM(tasks),0) AS tasks, COALESCE(SUM(duration_ms),0) AS durationMs FROM usage_daily WHERE owner = ?').get(owner);

  // 最近7天趋势数据
  const trend = [];
  const today = new Date();
  for (let i = 6; i >= 0; i--) {
    const d = new Date(today);
    d.setDate(d.getDate() - i);
    const dateStr = localDateKey(d);
    const row = daily[dateStr];
    trend.push({
      date: dateStr,
      input: row ? row.input : 0,
      output: row ? row.output : 0
    });
  }

  return { daily, tasks, taskGroups, taskStats, totals, trend };
}

function recordUsage({ date, inputTokens, outputTokens, durationMs }) {
  const owner = account.getOwner();
  date = date || localDateKey();
  const dayRow = db.prepare('SELECT * FROM usage_daily WHERE owner = ? AND date = ?').get(owner, date);
  if (dayRow) {
    db.prepare(`UPDATE usage_daily SET input_tokens = input_tokens + ?, output_tokens = output_tokens + ?, tasks = tasks + 1, duration_ms = duration_ms + ? WHERE owner = ? AND date = ?`)
      .run(inputTokens, outputTokens, durationMs || 0, owner, date);
  } else {
    db.prepare('INSERT INTO usage_daily (owner, date, input_tokens, output_tokens, tasks, duration_ms) VALUES (?, ?, ?, ?, 1, ?)')
      .run(owner, date, inputTokens, outputTokens, durationMs || 0);
  }
  // 小时级记录
  const hour = new Date().getHours();
  const hourRow = db.prepare('SELECT * FROM usage_hourly WHERE owner = ? AND date = ? AND hour = ?').get(owner, date, hour);
  if (hourRow) {
    db.prepare('UPDATE usage_hourly SET input_tokens = input_tokens + ?, output_tokens = output_tokens + ?, tasks = tasks + 1 WHERE owner = ? AND date = ? AND hour = ?')
      .run(inputTokens, outputTokens, owner, date, hour);
  } else {
    db.prepare('INSERT INTO usage_hourly (owner, date, hour, input_tokens, output_tokens, tasks) VALUES (?, ?, ?, ?, ?, 1)')
      .run(owner, date, hour, inputTokens, outputTokens);
  }
}

function getHourlyStats() {
  // 近 30 天的小时级数据（按账号）
  const rows = db.prepare("SELECT date, hour, input_tokens, output_tokens, tasks FROM usage_hourly WHERE owner = ? AND date >= date('now', '-30 days') ORDER BY date, hour").all(account.getOwner());
  return rows;
}

function recordUsageTask(task) {
  db.prepare(`INSERT OR REPLACE INTO usage_tasks (id, model, input_tokens, output_tokens, duration_ms, status, owner, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))`).run(
    task.id, task.model || '', task.inputTokens || task.input_tokens || 0,
    task.outputTokens || task.output_tokens || 0,
    task.durationMs || task.duration_ms || 0,
    task.status || '', account.getOwner()
  );
}

function clearUsage() {
  const owner = account.getOwner();
  db.prepare('DELETE FROM usage_daily WHERE owner = ?').run(owner);
  db.prepare('DELETE FROM usage_tasks WHERE owner = ?').run(owner);
  db.prepare('DELETE FROM usage_hourly WHERE owner = ?').run(owner);
}

// ── task_logs（新增，按账号隔离）──
function addTaskLog(log) {
  const id = log.id || (Date.now().toString(36) + Math.random().toString(36).slice(2, 8));
  db.prepare(`INSERT INTO task_logs (id, task_type, status, project_name, workspace_name, started_at, finished_at, duration_ms, input_tokens, output_tokens, error_msg, owner, metadata)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    id, log.taskType || 'solve', log.status || 'running',
    log.projectName || '', log.workspaceName || '',
    log.startedAt || new Date().toISOString(),
    log.finishedAt || null,
    log.durationMs || 0,
    log.inputTokens || 0, log.outputTokens || 0,
    log.errorMsg || '', account.getOwner(), JSON.stringify(log.metadata || {})
  );
  return id;
}

function updateTaskLog(id, updates) {
  const sets = [];
  const vals = [];
  for (const [k, v] of Object.entries(updates)) {
    const col = k.replace(/([A-Z])/g, '_$1').toLowerCase();
    sets.push(col + ' = ?');
    vals.push(v);
  }
  if (sets.length === 0) return;
  vals.push(id, account.getOwner());
  db.prepare('UPDATE task_logs SET ' + sets.join(', ') + ' WHERE id = ? AND owner = ?').run(...vals);
}

function getTaskLogs(limit = 50) {
  return db.prepare('SELECT * FROM task_logs WHERE owner = ? ORDER BY started_at DESC LIMIT ?').all(account.getOwner(), limit);
}

// 真实账单摘要：最近一次成功余额快照 + 最近一次任务对账（供首页只读展示）
function getBillingSummary() {
  try {
    const balance = db.prepare(`SELECT currency, total_balance, granted_balance, topped_up_balance, created_at
      FROM provider_balance_snapshots WHERE status = 'OK' ORDER BY id DESC LIMIT 1`).get();
    const reconciliation = db.prepare(`SELECT task_id, status, reason, currency, balance_delta, local_estimate,
      variance, concurrent_runs, created_at FROM task_cost_reconciliation
      ORDER BY created_at DESC LIMIT 1`).get();
    return { success: true, balance: balance || null, reconciliation: reconciliation || null };
  } catch (error) {
    return { success: false, error: String((error && error.message) || error || ''), balance: null, reconciliation: null };
  }
}

function getTaskLogStats() {
  const stats = db.prepare(`SELECT
    COUNT(*) AS total,
    SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) AS completed,
    SUM(CASE WHEN status = 'error' THEN 1 ELSE 0 END) AS errors,
    SUM(CASE WHEN status = 'interrupted' THEN 1 ELSE 0 END) AS interrupted,
    SUM(CASE WHEN status = 'cancelled' THEN 1 ELSE 0 END) AS cancelled,
    SUM(CASE WHEN status = 'running' THEN 1 ELSE 0 END) AS running,
    SUM(duration_ms) AS totalDuration,
    SUM(input_tokens) AS totalInput,
    SUM(output_tokens) AS totalOutput
  FROM task_logs WHERE owner = ?`).get(account.getOwner());
  const terminal = Number(stats.completed || 0) + Number(stats.errors || 0)
    + Number(stats.interrupted || 0) + Number(stats.cancelled || 0);
  return {
    ...stats,
    failed: Number(stats.errors || 0),
    terminal,
    successRate: terminal > 0 ? Math.round(Number(stats.completed || 0) / terminal * 100) : 0,
  };
}

// 启动时自愈：进程已经结束，task_logs 里仍为 running 的记录不可能是真实运行态。
// 只改执行状态，不改历史记录的 token / 质量结论。
function reconcileStaleTaskLogs(options = {}) {
  const reason = String(options.reason || '任务未正常结束，已标记为中断');
  const result = db.prepare(`UPDATE task_logs
    SET status = 'interrupted',
        finished_at = COALESCE(finished_at, datetime('now')),
        error_msg = CASE WHEN COALESCE(error_msg, '') = '' THEN ? ELSE error_msg END
    WHERE status = 'running'`).run(reason);
  return { updated: result.changes || 0 };
}

function _legacyRootsForRewrite(appDataDir, currentUserData, extraRoots) {
  const roots = new Set();
  const current = path.resolve(currentUserData || '');
  const add = (candidate) => {
    if (!candidate) return;
    const abs = path.resolve(candidate);
    if (!current || abs.toLowerCase() !== current.toLowerCase()) roots.add(abs);
  };
  for (const root of extraRoots || []) add(root);
  try {
    for (const item of fs.readdirSync(appDataDir, { withFileTypes: true })) {
      if (!item.isDirectory() || !/^parse-\d+(?:\.\d+)*$/.test(item.name)) continue;
      add(path.join(appDataDir, item.name));
    }
  } catch {}
  return Array.from(roots).sort((a, b) => b.length - a.length);
}

function _rewritePathValue(value, roots, currentUserData) {
  if (typeof value !== 'string' || !value) return value;
  const normalized = value.replace(/\//g, path.sep);
  for (const root of roots) {
    const from = path.resolve(root);
    const prefix = from + path.sep;
    const isSame = normalized.toLowerCase() === from.toLowerCase();
    const isInside = normalized.toLowerCase().startsWith(prefix.toLowerCase());
    if (!isSame && !isInside) continue;
    return path.resolve(currentUserData) + normalized.slice(from.length);
  }
  return value;
}

// 把旧版本 userData 根下的绝对路径迁到当前根。只重写路径，不删除、不改任务结果。
function rewriteLegacyPaths(database, options = {}) {
  const activeDb = database || db;
  const appDataDir = options.appDataDir || '';
  const currentUserData = options.currentUserData || '';
  if (!activeDb || !appDataDir || !currentUserData) return { history: 0, settings: 0, metadata: 0 };
  const roots = _legacyRootsForRewrite(appDataDir, currentUserData, options.legacyRoots);
  if (!roots.length) return { history: 0, settings: 0, metadata: 0 };
  let history = 0;
  let metadata = 0;
  const rows = activeDb.prepare('SELECT id, project_path, output_path FROM history').all();
  const updateHistory = activeDb.prepare('UPDATE history SET project_path = ?, output_path = ? WHERE id = ?');
  for (const row of rows) {
    const nextProject = _rewritePathValue(row.project_path, roots, currentUserData);
    const nextOutput = _rewritePathValue(row.output_path, roots, currentUserData);
    if (nextProject === row.project_path && nextOutput === row.output_path) continue;
    updateHistory.run(nextProject, nextOutput, row.id);
    history += 1;
  }
  for (const root of roots) {
    try {
      metadata += activeDb.prepare('UPDATE task_logs SET metadata = REPLACE(metadata, ?, ?) WHERE metadata LIKE ?')
        .run(root, path.resolve(currentUserData), '%' + root + '%').changes || 0;
    } catch {}
  }
  let settings = 0;
  try {
    const configured = String(getSetting('solveOutputRoot', '') || '');
    const nextConfigured = _rewritePathValue(configured, roots, currentUserData);
    if (nextConfigured !== configured) {
      setSetting('solveOutputRoot', nextConfigured);
      settings += 1;
    }
  } catch {}
  try {
    const known = getSetting('solveOutputRoots', []);
    if (Array.isArray(known)) {
      let changed = false;
      const nextKnown = known.map(item => {
        const next = _rewritePathValue(item, roots, currentUserData);
        if (next !== item) changed = true;
        return next;
      });
      if (changed) {
        setSetting('solveOutputRoots', Array.from(new Set(nextKnown)));
        settings += 1;
      }
    }
  } catch {}
  return { history, settings, metadata };
}

// 旧数据归属：把未归属（owner=''）的记录归给当前账号（第一个使用本软件的账号）
function adoptLegacyRecords(owner) {
  if (!owner || !db) return 0;
  const o = String(owner).toLowerCase();
  let n = 0;
  db.transaction(() => {
    n += db.prepare("UPDATE history SET owner = ? WHERE owner = ''").run(o).changes;
    n += db.prepare("UPDATE usage_daily SET owner = ? WHERE owner = ''").run(o).changes;
    n += db.prepare("UPDATE usage_hourly SET owner = ? WHERE owner = ''").run(o).changes;
    n += db.prepare("UPDATE usage_tasks SET owner = ? WHERE owner = ''").run(o).changes;
    n += db.prepare("UPDATE task_logs SET owner = ? WHERE owner = ''").run(o).changes;
  })();
  return n;
}

// ── file_operations（新增）──
function addFileOperation(op) {
  db.prepare('INSERT INTO file_operations (task_id, operation, file_path, file_size) VALUES (?, ?, ?, ?)')
    .run(op.taskId || null, op.operation, op.filePath, op.fileSize || 0);
}

function getFileOperations(taskId) {
  return db.prepare('SELECT * FROM file_operations WHERE task_id = ? ORDER BY created_at DESC').all(taskId);
}

// ── 数据迁移（一次性）──
function migrateIfNeeded(rootDir) {
  const projectsDir = path.join(rootDir, 'projects');
  const parentDir = path.dirname(projectsDir);
  const migratedKey = 'db_migrated_v1.8';

  // 目录改造：把老的 projects/ 改名为 Workspace-Extend/（独立键，与 迁移互不阻塞）
  //   必须放在 return 之前 —— 否则老用户（已迁移）永远跑不到这一步。
  const renameKey = 'db_renamed_workspace_extend';
  if (getSetting(renameKey) !== '1') {
    try {
      const oldDir = path.join(rootDir, 'projects');
      const newDir = path.join(rootDir, 'Workspace-Extend');
      if (fs.existsSync(oldDir) && !fs.existsSync(newDir)) {
        fs.renameSync(oldDir, newDir);
      } else if (fs.existsSync(oldDir) && fs.existsSync(newDir)) {
        // 老新都存在：把老目录里的子目录合并到新目录
        for (const name of fs.readdirSync(oldDir)) {
          const src = path.join(oldDir, name);
          const dst = path.join(newDir, name);
          if (!fs.existsSync(dst)) {
            try { fs.renameSync(src, dst); } catch {}
          }
        }
        try { fs.rmSync(oldDir, { recursive: true, force: true }); } catch {}
      }
      setSetting(renameKey, '1');
    } catch (e) { console.warn('parse: projects → Workspace-Extend 重命名失败:', e.message); }
  }



  if (getSetting(migratedKey) === '1') return;

  // 迁移 .parse-history.json
  const historyFile = path.join(parentDir, '.parse-history.json');
  if (fs.existsSync(historyFile)) {
    try {
      const entries = JSON.parse(fs.readFileSync(historyFile, 'utf-8'));
      for (const e of entries) addHistory(e);
      fs.renameSync(historyFile, historyFile + '.bak');
    } catch {}
  }

  // 迁移 .parse-names.json
  const namesFile = path.join(parentDir, '.parse-names.json');
  if (fs.existsSync(namesFile)) {
    try {
      const names = JSON.parse(fs.readFileSync(namesFile, 'utf-8'));
      for (const [k, v] of Object.entries(names)) setNameOverride(k, v);
      fs.renameSync(namesFile, namesFile + '.bak');
    } catch {}
  }

  // 迁移 .parse-usage.json
  const usageFile = path.join(parentDir, '.parse-usage.json');
  if (fs.existsSync(usageFile)) {
    try {
      const data = JSON.parse(fs.readFileSync(usageFile, 'utf-8'));
      if (data.daily) {
        for (const [date, d] of Object.entries(data.daily)) {
          db.prepare('INSERT OR REPLACE INTO usage_daily (date, input_tokens, output_tokens, tasks, duration_ms) VALUES (?, ?, ?, ?, ?)')
            .run(date, d.input || 0, d.output || 0, d.tasks || 0, d.durationMs || 0);
        }
      }
      if (data.tasks) {
        for (const t of data.tasks) recordUsageTask(t);
      }
      fs.renameSync(usageFile, usageFile + '.bak');
    } catch {}
  }

  // 迁移 .parse-project
  const stateFile = path.join(parentDir, '.parse-project');
  if (fs.existsSync(stateFile)) {
    try {
      const projectName = fs.readFileSync(stateFile, 'utf-8').trim();
      if (projectName) setState('current_project', projectName);
      fs.renameSync(stateFile, stateFile + '.bak');
    } catch {}
  }

  setSetting(migratedKey, '1');

  // 明文化迁移：把白名单字段的历史密文一次性解密后按明文重写。
  //   明文行（解密原样返回）写入不变，幂等；失败静默，留待下次 saveSettings 覆盖。
  try {
    if (getSetting('db_migrated_plaintext_v1') !== '1') {
      const plainRows = db.prepare('SELECT key, value FROM settings').all();
      for (const r of plainRows) {
        if (!PLAINTEXT_SETTING_KEYS.has(r.key)) continue;
        const decrypted = dbCrypto.decrypt(r.value);
        if (decrypted !== r.value) {
          db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(r.key, decrypted);
        }
      }
      setSetting('db_migrated_plaintext_v1', '1');
    }
  } catch (e) { /* 静默 */ }


  // 规则库目录结构迁移 + 旧比赛目录清理（幂等，只跑一次）
  //   - paper/ 下把「14 个比赛文件夹」改为三分层：common/ contests/ rules/
  //   - 把旧 14 个比赛目录下的公共文件（format.cls / sec*.tex / fonts/ / text/ / 各种 png/pdf 等）合并到 common/
  //   - 把 14 个比赛主文件（<比赛名>论文.tex）改名放到 contests/
  //   - 论文章节规范.md 写封面差异说明后移到 rules/
  //   - 最后删除旧的 14 个比赛文件夹（已无内容，防止误触 + 节省 ~292MB）
  //   - 同步迁移：公共库 common/ 主引导.md 求解库 solve/parse内置/ 三份模板
  try {
    const rlKey = 'db_migrated_ruleslib_v26';
    if (getSetting(rlKey) !== '1') {
      const rulesRoot = path.join(rootDir, 'rules-library');
      const paperDir = path.join(rulesRoot, 'paper');
      if (fs.existsSync(paperDir) && !fs.existsSync(path.join(paperDir, 'system'))) {
        // 新结构 system/ 已存在 → 本 迁移不再适用，跳过（system/custom 为保留目录）。
        // 1) 确保三分层目录
        const commonDir = path.join(paperDir, 'common');
        const mainDir   = path.join(paperDir, 'contests');
        const ruleDir   = path.join(paperDir, 'rules');
        for (const d of [commonDir, mainDir, ruleDir]) {
          if (!fs.existsSync(d)) fs.mkdirSync(d, { recursive: true });
        }

        // 2) 迁移：扫描 paper/ 下每个旧比赛目录（排除三分层目录名）
        const exclude = new Set(['common', 'contests', 'rules', 'custom', 'system']);
        for (const item of fs.readdirSync(paperDir, { withFileTypes: true })) {
          if (!item.isDirectory()) continue;
          if (exclude.has(item.name)) continue;
          const contDir = path.join(paperDir, item.name);

          // 主文件迁移：<比赛名>论文.tex → contests/<比赛名>.tex
          const oldMain = path.join(contDir, `${item.name}论文.tex`);
          if (fs.existsSync(oldMain)) {
            const newMain = path.join(mainDir, `${item.name}.tex`);
            if (!fs.existsSync(newMain)) {
              try { fs.copyFileSync(oldMain, newMain); } catch (e) { console.warn(`迁移主文件失败 ${item.name}:`, e.message); }
            }
          } else {
            // 回退：目录下唯一 .tex 当主文件
            const texes = fs.readdirSync(contDir, { withFileTypes: true }).filter(x => x.isFile() && /\.tex$/i.test(x.name));
            if (texes.length === 1) {
              const s = path.join(contDir, texes[0].name);
              const d = path.join(mainDir, `${item.name}.tex`);
              if (!fs.existsSync(d)) try { fs.copyFileSync(s, d); } catch {}
            }
          }

          // 公共文件迁移：除了主 .tex 和 论文章节规范.md 其他全合并进 common（只做首次）
          for (const f of fs.readdirSync(contDir, { withFileTypes: true })) {
            const src = path.join(contDir, f.name);
            // 跳过主文件（已单独处理）和 规则 md（改放 rules 目录）
            if (f.isFile() && /\.tex$/i.test(f.name)) continue;
            if (f.isFile() && f.name === '论文章节规范.md') continue;
            const dst = path.join(commonDir, f.name);
            try {
              if (!fs.existsSync(dst)) {
                if (f.isDirectory()) fs.cpSync(src, dst, { recursive: true });
                else fs.copyFileSync(src, dst);
              }
            } catch {}
          }

          // 写作规则：比赛目录里的论文章节规范.md → rules/论文章节规范.md（只留一份）
          const wSpec = path.join(contDir, '论文章节规范.md');
          const ruleTarget = path.join(ruleDir, '论文章节规范.md');
          if (fs.existsSync(wSpec) && !fs.existsSync(ruleTarget)) {
            try {
              let content = fs.readFileSync(wSpec, 'utf-8');
              if (!content.includes('【封面差异说明】')) {
                content = '> 【封面差异说明】\n> 各比赛之间唯一区别只在论文.tex的封面（封头）部分：包括documentclass参数（例如withoutpreface,bwprint）、标题格式、报名信息表、页眉页脚样式等。章节骨架与写作要求完全一致，不要因比赛不同而调整章节顺序或格式。\n\n' + content;
              }
              fs.writeFileSync(ruleTarget, content, 'utf-8');
            } catch {}
          }

          // 迁移完成：删除旧比赛目录（省空间）
          try { fs.rmSync(contDir, { recursive: true, force: true }); } catch {}
        }

        // 兜底：rules 没有就新建一份
        const ruleTarget = path.join(ruleDir, '论文章节规范.md');
        if (!fs.existsSync(ruleTarget)) {
          fs.writeFileSync(ruleTarget,
            '> 【封面差异说明】\n> 各比赛之间唯一区别只在论文.tex的封面（封头）部分：包括documentclass参数（例如withoutpreface,bwprint）、标题格式、报名信息表、页眉页脚样式等。章节骨架与写作要求完全一致，不要因比赛不同而调整章节顺序或格式。\n\n# 论文章节规范\n\n1. 摘要：不超过一页，逐问写清输入口径、关键建模决策及理由、求解方法、定量结果与证据/边界，并给出关键词。\n2. 固定章节骨架：摘要 → 问题重述 → 问题分析 → 模型假设 → 符号说明 → 模型建立与求解 → 模型检验 → 模型优缺点评价 → 参考文献 → 附录。\n3. 模型建立与求解：每问固定四个三级子块，顺序为数据预处理 → 模型建立 → 模型求解 → 结果分析。\n4. 模型优缺点评价：固定含模型的优点、模型的缺点、模型的改进三个小节，不另设「模型改进推广」或「AI说明」一级章节。\n5. 公式：行内公式用 $ $，行间公式用 equation 环境并编号。\n6. 图表：表用 longtable 定宽列，图用 figure+includegraphics；所有图表必须在正文引用且带中文标题与编号。\n7. 参考文献：用 \\cite{} 引用，采用 thebibliography 环境。\n8. 代码与附录：完整代码放附录，附录编号按附录A、附录B。\n',
            'utf-8');
        }
      }

      // 3) 公共库 common/ 和 求解库 solve/parse内置/：如果缺就按规则库.js里的 PAPER_BUILTIN_DIRS 自动建
      const commonDir = path.join(rulesRoot, 'common');
      if (!fs.existsSync(commonDir)) {
        try {
          fs.mkdirSync(path.join(commonDir, '公共求解规则'), { recursive: true });
          fs.mkdirSync(path.join(commonDir, '公共读题规则'), { recursive: true });
          fs.mkdirSync(path.join(commonDir, '公共写论文规则'), { recursive: true });
          // 主引导.md（精简版，完整的以部署时版本为准）
          fs.writeFileSync(path.join(commonDir, '主引导.md'),
            '# 求解总流程\n1. 读题：把题目 PDF/题干放到 题目/，整理关键信息。\n2. 数据：附件或外部数据放到 数据/，无数据就构造模拟数据。\n3. 求解：在 求解/ 下写求解计划.md，再逐题写代码/出图/出结果。\n4. 写论文：按模板写 论文/论文.tex，引用求解结果和图表。\n5. 编译：编译论文.tex，修复报错直到出完整 PDF。\n',
            'utf-8');
          fs.writeFileSync(path.join(commonDir, '题目', '读题规则.md'),
            '# 读题规则\n1. 把题目拆成题干+约束+输入输出三部分，提炼为要点清单。\n2. 记录所有数值参数、单位、约束条件，避免求解时反复回头读题。\n', 'utf-8');
          fs.writeFileSync(path.join(commonDir, '数据', '读数据规则.md'),
            '# 读数据规则\n1. 附件数据先列字段和样例行，再选读取方式（csv/xlsx/txt/json）。\n2. 缺字段或缺失值：说明填充/排除策略。\n', 'utf-8');
        } catch (e) { console.warn('common/ 初始化失败:', e.message); }
      }
      const solveBuiltin = path.join(rulesRoot, 'solve', 'parse内置');
      if (!fs.existsSync(solveBuiltin)) {
        try {
          fs.mkdirSync(solveBuiltin, { recursive: true });
          fs.writeFileSync(path.join(solveBuiltin, '求解规范.md'),
            '# 求解规范\n1. 每题先给模型 → 再给代码 → 再给结果（图/表/关键数值）。\n2. 代码尽量用 py 指令运行，避免环境依赖报错。\n3. 输出图：png 格式，中文标题不糊（设置 matplotlib 中文字体）。\n', 'utf-8');
          fs.writeFileSync(path.join(solveBuiltin, '求解计划模板.md'),
            '# 求解计划模板\n\n> 写计划时复制本文件到 求解/求解计划.md 再填写。\n\n## 一、题目总体方向\n## 二、各题求解思路\n## 三、各题输出清单\n## 四、操作步骤\n## 五、异常预案\n', 'utf-8');
        } catch (e) { console.warn('solve/parse内置 初始化失败:', e.message); }
      }

      // 4) 用户论文模板迁移：paper/用户-<名>/ → paper/custom/<名>/
      if (fs.existsSync(paperDir)) {
        const userPaperTarget = path.join(paperDir, 'custom');
        if (!fs.existsSync(userPaperTarget)) fs.mkdirSync(userPaperTarget, { recursive: true });
        for (const item of fs.readdirSync(paperDir, { withFileTypes: true })) {
          if (!item.isDirectory()) continue;
          if (item.name.startsWith('用户-') && !['common', 'contests', 'rules', 'custom'].includes(item.name)) {
            const src = path.join(paperDir, item.name);
            const realName = item.name.slice('用户-'.length);
            const dst = path.join(userPaperTarget, realName);
            if (!fs.existsSync(dst)) {
              try { fs.renameSync(src, dst); } catch {
                try { fs.cpSync(src, dst, { recursive: true }); fs.rmSync(src, { recursive: true, force: true }); } catch {}
              }
            } else {
              try { fs.rmSync(src, { recursive: true, force: true }); } catch {}
            }
          }
        }
      }

      setSetting(rlKey, '1');
    }
  } catch (e) { console.warn('parse: rules-library v2.6 迁移失败:', e.message); }

  // 完全不继承旧模板配置（幂等，只在版本升级到 TPL_RESET_VERSION 时清空一次）：
  //   旧版本残留在 settings 里的模板设置指向已不存在的模板 → 加载失败/路径错误/下载失败。
  //   ① 删除 solveScheme/paperFormat → getSetting 读取处回落内置默认（parse内置 / 高教社杯）
  //   ② 删除 app_state 中 current_project/current_template → resolveCurrentTemplate 回退首个可用模板
  //   保留：账号登录、使用历史、用户自建模板（custom/、用户-*、templates.json）。
  try {
    if (getSetting('db_reset_tpl_config_' + TPL_RESET_VERSION) !== '1') {
      deleteSetting('solveScheme');
      deleteSetting('paperFormat');
      try { db.prepare('DELETE FROM app_state WHERE key = ?').run('current_project'); } catch (e) {}
      try { db.prepare('DELETE FROM app_state WHERE key = ?').run('current_template'); } catch (e) {}
      setSetting('db_reset_tpl_config_' + TPL_RESET_VERSION, '1');
    }
  } catch (e) { console.warn('parse: 模板配置重置失败:', e.message); }

  // 求解设置不再包含学校、队员和指导老师。旧版本把这些字段作为明文保存，
  // 升级时清理残留，避免界面删除后数据仍留在本地设置库。
  try {
    for (const key of [
      'school', 'members', 'advisor',
      'enableSchool', 'enableMembers', 'enableAdvisor',
    ]) {
      deleteSetting(key);
    }
  } catch (e) { console.warn('parse: 旧求解设置清理失败:', e.message); }
}

function close() {
  if (db) { db.close(); db = null; }
}

function getDb() {
  return db;
}

module.exports = {
  init, close, migrateIfNeeded, getDb,
  getSetting, setSetting, deleteSetting, getAllSettings,
  getState, setState,
  getHistory, addHistory, deleteHistory, renameHistory, clearHistory,
  getNameOverrides, setNameOverride, deleteNameOverride,
  getUsageStats, getHourlyStats, recordUsage, recordUsageTask, clearUsage,
  addTaskLog, updateTaskLog, getTaskLogs, getTaskLogStats,
  reconcileStaleTaskLogs, rewriteLegacyPaths,
  getBillingSummary,
  addFileOperation, getFileOperations,
  adoptLegacyRecords,
};
