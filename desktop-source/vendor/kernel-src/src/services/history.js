// parse — 历史记录服务
const path = require('path');
const fs = require('fs');
const account = require('../core/account');
const CONFIG = require('../core/config');
const taskStatus = require('../core/task-status');
const { isInsidePath } = require('../core/path-guard');

let _ctx = null;

function init(ctx) {
  _ctx = ctx;
}

// 同一物理目录可能以 Junction / 符号链接 / 大小写不同的盘符形式出现。
// 历史扫描必须按真实路径去重，否则同一任务会被当成两个工作区根下的两份记录。
function _canonicalPathKey(candidate) {
  const abs = path.resolve(String(candidate || ''));
  let real = abs;
  try { real = fs.realpathSync.native(abs); } catch {}
  return process.platform === 'win32' ? real.toLowerCase() : real;
}

function _workspaceRoots() {
  const ctx = _ctx || {};
  let roots = [];
  try {
    if (ctx.workspace && typeof ctx.workspace.getWorkspaceRoots === 'function') {
      roots = ctx.workspace.getWorkspaceRoots();
    }
  } catch {}
  if (!Array.isArray(roots) || roots.length === 0) {
    const fallback = ctx.projectsDir
      ? path.join(path.dirname(ctx.projectsDir), 'workspace')
      : '';
    roots = fallback ? [fallback] : [];
  }
  const seen = new Set();
  const unique = [];
  for (const root of roots.filter(Boolean)) {
    const abs = path.resolve(root);
    const key = _canonicalPathKey(abs);
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(abs);
  }
  return unique;
}

// owner = null → 全账号（清理保护用）；owner = 字符串 → 仅该账号（展示隔离用）
// 无论 owner 是否过滤，都扫描磁盘（.parse-ws.json inputLoaded 的目录）。
//   否则目录存在但 DB 无 history 行（账号切换、DB 损坏、任务未走到 saveHistoryEntry）→ 历史卡片不显示。
function _getCommittedNames(owner) {
  const ctx = _ctx;
  const db = ctx.db;
  const set = new Set();
  try {
    if (owner === null) {
      const entries = db.prepare('SELECT workspace_name FROM history').all();
      for (const e of entries) { if (e.workspace_name) set.add(e.workspace_name); }
      const overrides = db.prepare('SELECT workspace_name FROM name_overrides').all();
      for (const o of overrides) set.add(o.workspace_name);
    } else {
      const entries = db.prepare('SELECT workspace_name FROM history WHERE owner = ?').all(owner);
      for (const e of entries) { if (e.workspace_name) set.add(e.workspace_name); }
    }
    for (const wsRoot of _workspaceRoots()) {
      if (!fs.existsSync(wsRoot)) continue;
      const dirs = fs.readdirSync(wsRoot, { withFileTypes: true })
        .filter(d => d.isDirectory() && !d.name.startsWith('.') && !d.name.startsWith('_'));
      for (const d of dirs) {
        try {
          // 记忆独立：扫描时优先找 solve 版状态文件，老 .parse-ws.json 兜底
          let sf = '';
          for (const _f of CONFIG.wsStateScanFiles) {
            const _p = path.join(wsRoot, d.name, _f);
            if (fs.existsSync(_p)) { sf = _p; break; }
          }
          if (sf) {
            const ws = JSON.parse(fs.readFileSync(sf, 'utf-8'));
            if (ws.inputLoaded) set.add(d.name);
          } else {
            // 无状态文件但有实际内容（求解/论文 目录非空）→ 也视为已提交，避免被误清
            const dPath = path.join(wsRoot, d.name);
            let hasContent = false;
            for (const sub of ['求解', '论文']) {
              try {
                const subDir = path.join(dPath, sub);
                if (fs.existsSync(subDir) && fs.readdirSync(subDir).filter(f => !f.startsWith('.')).length > 0) { hasContent = true; break; }
              } catch {}
            }
            if (hasContent) set.add(d.name);
          }
        } catch {}
      }
    }
  } catch {}
  return set;
}

function saveHistoryEntry(entry) {
  const ctx = _ctx;
  const db = ctx.db;
  try {
    var wsName = entry.workspaceName || '';
    if (!wsName) {
      try { wsName = path.basename(ctx.getWorkDir()); } catch {}
    }
    // projectPath 为空时回退到工作区路径；两者都空则拒绝，
    //   避免 `DELETE FROM history WHERE project_path = ''` 把空路径行全删掉 + 插入新行 → 重复/错乱。
    let projectPath = entry.projectPath || '';
    if (!projectPath) {
      try { projectPath = ctx.getWorkDir() || ''; } catch {}
    }
    if (!projectPath && !wsName) {
      return { success: false, error: '缺少项目路径/工作区标识' };
    }

    // 优先使用用户设置的项目名称
    let displayName = null;
    if (entry.projectName && entry.projectName.trim()) {
      displayName = { display_name: entry.projectName.trim() };
      // 保存到 name_overrides 表
      if (wsName) {
        db.prepare('INSERT OR REPLACE INTO name_overrides (workspace_name, display_name) VALUES (?, ?)').run(wsName, displayName.display_name);
      }
    }

    // 如果没有用户设置的名称，才从数据库读取或生成默认名称
    if (!displayName) {
      displayName = db.prepare('SELECT display_name FROM name_overrides WHERE workspace_name = ?').get(wsName);
    }
    if (!displayName) {
      // 使用项目目录名作为默认名称
      const dirName = entry.projectPath ? path.basename(entry.projectPath) : '';
      displayName = { display_name: dirName || '未命名项目' };
      if (wsName) {
        db.prepare('INSERT OR REPLACE INTO name_overrides (workspace_name, display_name) VALUES (?, ?)').run(wsName, displayName.display_name);
      }
    }

    const newEntry = {
      id: Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
      project_name: displayName.display_name || displayName,
      workspace_name: wsName,
      project_path: projectPath,
      timestamp: entry.timestamp || new Date().toISOString(),
      output_path: entry.outputPath || '',
    };
    const owner = account.getOwner();

    // 去重按 workspace_name（更稳定）；空路径行只删属于本工作区的，绝不误删其他行
    if (wsName) {
      db.prepare('DELETE FROM history WHERE workspace_name = ? AND owner = ?').run(wsName, owner);
    }
    db.prepare('DELETE FROM history WHERE project_path = ? AND owner = ?').run(projectPath, owner);
    db.prepare(`INSERT INTO history (id, project_name, workspace_name, project_path, timestamp, output_path, owner)
      VALUES (?, ?, ?, ?, ?, ?, ?)`).run(newEntry.id, newEntry.project_name, newEntry.workspace_name, newEntry.project_path, newEntry.timestamp, newEntry.output_path, owner);

    const count = db.prepare('SELECT COUNT(*) AS c FROM history WHERE owner = ?').get(owner).c;
    if (count > 15) {
      db.prepare('DELETE FROM history WHERE owner = ? AND id NOT IN (SELECT id FROM history WHERE owner = ? ORDER BY created_at DESC LIMIT 15)').run(owner, owner);
    }

    return { success: true, entry: newEntry };
  } catch (err) {
    return { success: false, error: err.message };
  }
}

function listHistory() {
  const db = _ctx.db;
  try {
    const entries = db.prepare('SELECT * FROM history WHERE owner = ? ORDER BY created_at DESC LIMIT 15').all(account.getOwner());
    return { success: true, entries };
  } catch (err) {
    return { success: false, error: err.message, entries: [] };
  }
}

function deleteHistoryEntry(entryId) {
  try {
    _ctx.db.prepare('DELETE FROM history WHERE id = ? AND owner = ?').run(entryId, account.getOwner());
    return { success: true };
  } catch (err) { return { success: false, error: err.message }; }
}

function renameHistoryEntry(entryId, newName) {
  const db = _ctx.db;
  try {
    const entry = db.prepare('SELECT * FROM history WHERE id = ? AND owner = ?').get(entryId, account.getOwner());
    if (!entry) return { success: false, error: '条目不存在' };
    db.prepare('UPDATE history SET project_name = ? WHERE id = ? AND owner = ?').run(newName, entryId, account.getOwner());
    if (entry.workspace_name) {
      db.prepare('INSERT OR REPLACE INTO name_overrides (workspace_name, display_name) VALUES (?, ?)').run(entry.workspace_name, newName);
    }
    return { success: true };
  } catch (err) { return { success: false, error: err.message }; }
}

function clearHistory() {
  const db = _ctx.db;
  const owner = account.getOwner();
  try {
    db.prepare('DELETE FROM history WHERE owner = ?').run(owner);
    return { success: true };
  } catch (err) { return { success: false, error: err.message }; }
}

function scanWorkspaceProjects() {
  const ctx = _ctx;
  const db = ctx.db;
  try {
    const projects = [];
    const roots = _workspaceRoots().filter(root => fs.existsSync(root));
    const latestRuns = new Map();
    const runCounts = new Map();
    try {
      const logs = db.prepare(`SELECT id, status, project_name, workspace_name, started_at, finished_at,
        duration_ms, input_tokens, output_tokens, error_msg
        FROM task_logs WHERE owner = ? ORDER BY started_at DESC`).all(account.getOwner());
      logs.sort((a, b) => String(b.started_at || '').localeCompare(String(a.started_at || '')));
      for (const log of logs) {
        const key = String(log.workspace_name || '').trim();
        if (!key) continue;
        if (!latestRuns.has(key)) latestRuns.set(key, log);
        runCounts.set(key, (runCounts.get(key) || 0) + 1);
      }
    } catch {}

    const committed = _getCommittedNames(account.getOwner());
    const overrides = {};
    const orRows = db.prepare('SELECT * FROM name_overrides').all();
    for (const r of orRows) overrides[r.workspace_name] = r.display_name;

    let needsSave = false;
    const dirs = [];
    const seenTaskPaths = new Set();
    for (const wsRoot of roots) {
      for (const d of fs.readdirSync(wsRoot, { withFileTypes: true })) {
        if (!d.isDirectory() || d.name.startsWith('.') || d.name.startsWith('_')) continue;
        if (!committed.has(d.name)) continue;
        const pp = path.join(wsRoot, d.name);
        const taskKey = _canonicalPathKey(pp);
        if (seenTaskPaths.has(taskKey)) continue;
        seenTaskPaths.add(taskKey);
        dirs.push({ name: d.name, root: wsRoot, pp });
      }
    }
    dirs.sort((a, b) => {
      try { return fs.statSync(b.pp).mtimeMs - fs.statSync(a.pp).mtimeMs; }
      catch { return 0; }
    });

    for (const d of dirs) {
      let displayName = overrides[d.name];
      const pp = d.pp;
      let wsState = null;
      try {
        // 记忆独立：优先读 solve 版，老文件兜底
        let sf = '';
        for (const _f of CONFIG.wsStateScanFiles) {
          const _p = path.join(pp, _f);
          if (fs.existsSync(_p)) { sf = _p; break; }
        }
        if (sf) {
          wsState = JSON.parse(fs.readFileSync(sf, 'utf-8'));
        }
      } catch {}
      if (!displayName) {
        displayName = wsState?.projectName || wsState?.displayName || '';
        if (!displayName) {
          // 最后才使用目录名作为默认名称（从目录名提取模板名）
          // 目录名格式：高教社杯_2026-07-10_19-29-57 → 高教社杯
          const match = d.name.match(/^(.+?)_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}$/);
          displayName = match ? match[1] : d.name;
        }
        overrides[d.name] = displayName;
        needsSave = true;
      }

      let status = '未完成';
      let statusMeta = { key: 'unknown', label: '未完成', failureKind: '' };
      let mtime = null;
      let inputCount = 0;
      let taskId = '';
      let runCount = runCounts.get(d.name) || 0;
      let latestRunAt = '';
      let failureKind = '';
      try {
        if (wsState) {
          // 三种状态：已完成、已修改、未完成
          // 只有明确的完成信号才算完成，progress>=100 不足以判定
          const hasCompletedSignal = !!(
            wsState.runCompletedAt ||
            wsState.status === 'completed' ||
            wsState.status === 'modify'
          );
          if (wsState.status === 'modify') status = '已修改';
          else if (hasCompletedSignal) status = '已完成';
          else status = '未完成';
          mtime = wsState._updated || wsState.createdAt || null;
        } else {
          // 没有状态文件，检查是否有实际内容（PDF 存在才算完成）
          const hasPaper = fs.existsSync(path.join(pp, '论文'));
          if (hasPaper) {
            const pdfFiles = fs.readdirSync(path.join(pp, '论文'), { withFileTypes: true })
              .filter(e => e.name.endsWith('.pdf')).length;
            if (pdfFiles > 0) status = '已完成';
          }
          mtime = fs.statSync(pp).mtime.toISOString();
        }
      } catch {}
      try {
        const taskJson = path.join(pp, 'task.json');
        if (fs.existsSync(taskJson)) {
          const task = JSON.parse(fs.readFileSync(taskJson, 'utf-8'));
          inputCount = (Array.isArray(task.topicFiles) ? task.topicFiles.length : 0)
            + (Array.isArray(task.dataFiles) ? task.dataFiles.length : 0);
        }
      } catch {}
      try {
        const latest = latestRuns.get(d.name);
        const liveRunning = (() => {
          try {
            if (!ctx.isRunning || !ctx.isRunning()) return false;
            return _canonicalPathKey(ctx.getWorkDir()) === _canonicalPathKey(pp);
          } catch { return false; }
        })();
        if (latest) {
          statusMeta = taskStatus.normalizeTaskStatus(latest);
          taskId = latest.id || '';
          latestRunAt = latest.started_at || '';
          failureKind = statusMeta.failureKind || '';
          if (statusMeta.key === 'running' && !liveRunning) {
            statusMeta = { ...statusMeta, key: 'interrupted', label: '已中断', terminal: true, running: false };
          }
        } else if (wsState) {
          const raw = String(wsState.status || '').toLowerCase();
          const hasCompleted = !!(wsState.runCompletedAt || raw === 'completed' || raw === 'modify');
          if (raw === 'running') {
            statusMeta = liveRunning
              ? { key: 'running', label: '运行中', terminal: false, failureKind: '' }
              : { key: 'interrupted', label: '已中断', terminal: true, failureKind: '' };
          } else if (raw === 'error') {
            statusMeta = { key: 'failed', label: '失败', terminal: true, failureKind: '' };
          } else if (raw === 'stopped' || raw === 'cancelled') {
            statusMeta = { key: 'cancelled', label: '已取消', terminal: true, failureKind: '' };
          } else if (hasCompleted) {
            statusMeta = { key: 'completed', label: raw === 'modify' ? '已修改' : '已完成', terminal: true, failureKind: '' };
          } else {
            statusMeta = { key: 'pending', label: '未完成', terminal: false, failureKind: '' };
          }
        }
        if (!runCount && statusMeta.key !== 'unknown') runCount = 1;
      } catch {}

      projects.push({
        id: pp,
        projectName: displayName,
        workspaceName: d.name,
        projectPath: pp,
        status: status,
        timestamp: mtime || new Date().toISOString(),
        effort: (wsState && wsState.effort) || '',
        statusKey: statusMeta.key,
        statusLabel: statusMeta.label,
        failureKind,
        taskId,
        runId: taskId,
        runCount,
        latestRunAt,
        inputCount,
        progress: Number((wsState && wsState.progress) || 0),
        isRunning: statusMeta.key === 'running',
      });
    }

    if (needsSave) {
      for (const [k, v] of Object.entries(overrides)) {
        db.prepare('INSERT OR REPLACE INTO name_overrides (workspace_name, display_name) VALUES (?, ?)').run(k, v);
      }
    }
    projects.sort((a, b) => (b.timestamp || '').localeCompare(a.timestamp || ''));
    return { success: true, projects };
  } catch (err) {
    return { success: false, error: err.message, projects: [] };
  }
}

function cleanupUncommitted() {
  const ctx = _ctx;
  const db = ctx.db;
  try {
    const committed = _getCommittedNames(null);
    let deleted = 0;
    // 24 小时冷静期 —— 刚创建、AI 还没写出文件的进行中工作区不删
    const graceMs = 24 * 3600 * 1000;
    const nowMs = Date.now();
    for (const wsRoot of _workspaceRoots()) {
      if (!fs.existsSync(wsRoot)) continue;
      const dirs = fs.readdirSync(wsRoot, { withFileTypes: true })
        .filter(d => d.isDirectory() && !d.name.startsWith('.') && !d.name.startsWith('_'));
      for (const d of dirs) {
        if (committed.has(d.name)) continue;
        if(fs.existsSync(path.join(wsRoot,d.name,'.averis-project.json')))continue;
        try {
          const st = fs.statSync(path.join(wsRoot, d.name));
          const ageMs = nowMs - (st.birthtimeMs || st.mtimeMs || 0);
          if (!isNaN(ageMs) && ageMs < graceMs) continue;
        } catch { continue; }
        try {
          fs.rmSync(path.join(wsRoot, d.name), { recursive: true, force: true });
          deleted++;
        } catch {}
      }
    }
    return { success: true, deleted };
  } catch (err) { return { success: false, error: err.message }; }
}

function deleteTempWorkspace(force = false) {
  const ctx = _ctx;
  try {
    const workDir = ctx.getWorkDir();
    const wsName = path.basename(workDir);
    const committed = _getCommittedNames(null);
    // force 删除前必须确认该工作区"未在历史中提交/完成"。
    //   若 workDir 指向已完成项目（workspaceOverride 泄漏到旧项目），绝不能物理删除——
    //   否则点"清空/取消运行"会永久删掉用户已完成的项目（无二次确认）。
    if (committed.has(wsName)) {
      return { success: false, error: '当前工作区已保存到历史记录，不能清空删除（请在历史卡片中删除）', skipped: true, committed: true };
    }
    if ((force || !committed.has(wsName)) && fs.existsSync(workDir)) {
      fs.rmSync(workDir, { recursive: true, force: true });
      if (force) {
        const db = ctx.db;
        db.prepare('DELETE FROM name_overrides WHERE workspace_name = ?').run(wsName);
        db.prepare('DELETE FROM history WHERE workspace_name = ?').run(wsName);
      }
      return { success: true, deleted: wsName };
    }
    return { success: true, skipped: true };
  } catch (err) { return { success: false, error: err.message }; }
}

function deleteWorkspaceProject(workspaceName, projectPath = '') {
  const ctx = _ctx;
  const db = ctx.db;
  try {
    // 删除前校验 workspaceName 合法：非空、不含路径分隔符/../、必须是 workspace 根的直接子目录。
    //   否则空字符串时 path.join(wsRoot, '') === wsRoot → rmSync 会把整个 workspace 目录删掉（数据丢失）。
    const name = String(workspaceName || '').trim();
    if (!name || name === '.' || name === '..') return { success: false, error: '无效的工作区名称' };
    if (name.includes('/') || name.includes('\\') || name.includes('..')) return { success: false, error: '非法的工作区名称' };
    let pp = '';
    if (projectPath) {
      const requested = path.resolve(String(projectPath));
      const allowed = _workspaceRoots().some(root => {
        const base = path.resolve(root);
        return requested !== base && path.basename(requested) === name && isInsidePath(requested, base);
      });
      if (!allowed) return { success: false, error: '工作区路径不在允许范围内' };
      pp = requested;
    } else {
      const candidates = _workspaceRoots()
        .map(root => path.join(root, name))
        .filter(candidate => fs.existsSync(candidate));
      if (candidates.length > 1) {
        return { success: false, error: '同名工作区存在于多个保存位置，请刷新后按路径删除' };
      }
      pp = candidates[0] || '';
    }
    if (pp && !fs.existsSync(pp)) pp = '';
    if (fs.existsSync(pp)) {
      const st = fs.statSync(pp);
      if (!st.isDirectory()) return { success: false, error: '目标不是目录' };
      fs.rmSync(pp, { recursive: true, force: true });
    }
    db.prepare('DELETE FROM name_overrides WHERE workspace_name = ?').run(name);
    db.prepare('DELETE FROM history WHERE workspace_name = ?').run(name);
    return { success: true };
  } catch (err) { return { success: false, error: err.message }; }
}

// 只删除"未提交"的临时工作区（切换模板后的旧模板残留）；已提交/已完成的任务工作区绝不删
function deleteUncommittedWorkspace(workspaceName) {
  const ctx = _ctx;
  const base = path.basename(String(workspaceName || '')).replace(/[/\\]/g, '');
  if (!base || base === '.' || base === '..') return { success: true, skipped: true };
  try {
    const committed = _getCommittedNames(null);
    if (committed.has(base)) return { success: true, skipped: true };
    let deleted = false;
    for (const wsRoot of _workspaceRoots()) {
      if (!fs.existsSync(wsRoot)) continue;
      for (const e of fs.readdirSync(wsRoot, { withFileTypes: true })) {
        if (!e.isDirectory() || e.name.startsWith('.') || e.name.startsWith('_')) continue;
        if (e.name === base || e.name.indexOf(base + '_') === 0) {
          try { fs.rmSync(path.join(wsRoot, e.name), { recursive: true, force: true }); deleted = true; } catch (_) {}
        }
      }
    }
    return { success: true, deleted };
  } catch (err) { return { success: false, error: err.message }; }
}

function renameWorkspaceProject(oldName, newName) {
  const db = _ctx.db;
  try {
    db.prepare('INSERT OR REPLACE INTO name_overrides (workspace_name, display_name) VALUES (?, ?)').run(oldName, newName);
    db.prepare('UPDATE history SET project_name = ? WHERE workspace_name = ?').run(newName, oldName);
    return { success: true };
  } catch (err) { return { success: false, error: err.message }; }
}

module.exports = {
  init, saveHistoryEntry, listHistory, deleteHistoryEntry, renameHistoryEntry,
  clearHistory, scanWorkspaceProjects, cleanupUncommitted, deleteTempWorkspace,
  deleteWorkspaceProject, deleteUncommittedWorkspace, renameWorkspaceProject,
};
