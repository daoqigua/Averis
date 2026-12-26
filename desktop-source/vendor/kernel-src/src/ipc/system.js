// parse — 系统 IPC 路由
const { ipcMain, shell, Notification, app, dialog } = require('electron');
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');
const latexEnv = require('../env/latex');
const pythonEnv = require('../env/python');
const taskService = require('../services/task');
const wordExport = require('../services/word-export');

function readLatestWorkspaceState(wsRoots, currentWorkDir) {
  const candidates = [];
  const pushStatePath = (statePath, source) => {
    if (!statePath || !fs.existsSync(statePath)) return;
    try {
      const stat = fs.statSync(statePath);
      if (!stat.isFile()) return;
      candidates.push({ statePath, source, mtimeMs: stat.mtimeMs });
    } catch {}
  };

  // 记忆独立：扫描时优先 solve 版状态文件，老文件兜底
  const _scanFiles = require('../core/config').wsStateScanFiles;
  function _findState(dir) {
    for (const _f of _scanFiles) {
      const _p = path.join(dir, _f);
      try { if (fs.existsSync(_p)) return _p; } catch {}
    }
    return '';
  }
  pushStatePath(currentWorkDir ? _findState(currentWorkDir) : '', 'currentWorkDir');

  for (const wsRoot of (Array.isArray(wsRoots) ? wsRoots : [wsRoots]).filter(Boolean)) {
    try {
      if (fs.existsSync(wsRoot)) {
        fs.readdirSync(wsRoot, { withFileTypes: true })
          .filter(d => d.isDirectory() && !d.name.startsWith('.') && !d.name.startsWith('_'))
          .forEach(d => pushStatePath(_findState(path.join(wsRoot, d.name)), 'workspaceRoot'));
      }
    } catch {}
  }

  if (!candidates.length) return null;

  candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
  const selected = candidates[0];
  try {
    const raw = fs.readFileSync(selected.statePath, 'utf-8');
    return {
      path: selected.statePath,
      source: selected.source,
      mtime: new Date(selected.mtimeMs).toISOString(),
      raw,
      parsed: JSON.parse(raw)
    };
  } catch (err) {
    return {
      path: selected.statePath,
      source: selected.source,
      mtime: new Date(selected.mtimeMs).toISOString(),
      error: err.message
    };
  }
}

function register(ctx) {
  ipcMain.handle('import-wallpaper', async (event, src) => {
    try {
      const source = String(src || '');
      const ext = path.extname(source).toLowerCase();
      if (['.jpg', '.jpeg', '.png', '.mp4'].indexOf(ext) < 0) {
        return { success: false, error: '仅支持 JPG / PNG / MP4' };
      }
      const stat = fs.statSync(source);
      if (!stat.isFile() || stat.size <= 0 || stat.size > 200 * 1024 * 1024) {
        return { success: false, error: '文件无效或超过 200 MB' };
      }
      const wallpaperDir = path.join(app.getPath('userData'), 'wallpapers');
      fs.mkdirSync(wallpaperDir, { recursive: true });
      const base = path.basename(source).replace(/[^\w\u4e00-\u9fa5.-]/g, '_').slice(0, 120);
      const target = path.join(wallpaperDir, Date.now() + '-' + base);
      fs.copyFileSync(source, target);
      return { success: true, path: target };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  // 内容预览（模板&规范编辑）未保存状态同步：供主进程在「直接退出主界面」时拦截提醒
  ipcMain.on('app-set-paper-dirty', (event, v) => {
    try { ctx.setPaperDirty(!!v); } catch {}
  });

  // ── 强制关闭应用（忽略任务状态）──
  ipcMain.handle('force-close-app', async () => {
    try {
      // 强制清除任务状态
      ctx.setTaskState(false, null);
      // 关闭主窗口
      const win = ctx.getMainWindow();
      if (win && !win.isDestroyed()) {
        win.destroy();
      }
      // 退出应用
      app.quit();
      return { success: true };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });
  ipcMain.handle('open-external', async (event, url) => {
    // 只放行现有的 http(s) 外链用法（/user/me、页面锚点）；拒绝 file:/javascript:/自定义 scheme。
    // 现有合法调用的结果不变，只拦截原本就会失败或存在风险的非 http(s) 输入。
    try {
      const parsed = new URL(String(url || ''));
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return { success: false, error: '仅支持 http/https 外部链接' };
      }
    } catch (_) {
      return { success: false, error: '无效的链接' };
    }
    try { await shell.openExternal(url); return { success: true }; }
    catch (err) { return { success: false, error: err.message }; }
  });

  
  ipcMain.handle('path-exists', async (event, p) => {
    try { return fs.existsSync(p); } catch { return false; }
  });

  ipcMain.handle('send-notification', async (event, { title, body }) => {
    if (Notification.isSupported()) new Notification({ title, body }).show();
    return { success: true };
  });

  
  // 主题切换时动态更新原生标题栏覆盖按钮（最小化/最大化/关闭）配色
  ipcMain.handle('set-titlebar-overlay', async (event, { color, symbolColor, height }) => {
    const win = ctx.getMainWindow();
    if (!win || win.isDestroyed()) return;
    try {
      win.setTitleBarOverlay({
        color: color || '#ffffff',
        symbolColor: symbolColor || '#18181b',
        height: height || 30
      });
      return { success: true };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle('export-diagnostics-log', async () => {
    try {
      const userData = app.getPath('userData');
      const wsRoots = ctx.workspace && typeof ctx.workspace.getWorkspaceRoots === 'function'
        ? ctx.workspace.getWorkspaceRoots()
        : [path.join(path.dirname(ctx.projectsDir), 'workspace')];
      const pythonStatus = pythonEnv.getStatus();
      const latexStatus = latexEnv.getStatus();
      const db = ctx.db;
      let taskLogs = [];
      let appState = {};
      let settings = {};
      try {
        if (db) {
          taskLogs = db.prepare(`SELECT id, task_type, status, project_name, workspace_name, started_at, finished_at, duration_ms, input_tokens, output_tokens, error_msg
            FROM task_logs ORDER BY started_at DESC LIMIT 30`).all();
          const rows = db.prepare('SELECT key, value FROM app_state').all();
          rows.forEach(function(row) { appState[row.key] = row.value; });
          const setRows = db.prepare('SELECT key, value FROM settings').all();
          const dbCrypto = require('../core/crypto');
          setRows.forEach(function(row) {
            if (row.key === 'apiKey' || row.key === 'inviteCode') return;
            settings[row.key] = dbCrypto.decrypt(row.value);
          });
        }
      } catch (_) {}

      let workspaceStates = [];
      const currentWorkDir = ctx.getWorkDir ? ctx.getWorkDir() : '';
      const latestWorkspaceState = readLatestWorkspaceState(wsRoots, currentWorkDir);
      const solverExecutableProbe = taskService.getSolverExecutableProbeResult
        ? taskService.getSolverExecutableProbeResult()
        : null;
      try {
        for (const wsRoot of wsRoots.filter(Boolean)) {
          if (!fs.existsSync(wsRoot)) continue;
          workspaceStates.push(...fs.readdirSync(wsRoot, { withFileTypes: true })
            .filter(d => d.isDirectory() && !d.name.startsWith('.') && !d.name.startsWith('_'))
            .map(d => {
              const wsPath = path.join(wsRoot, d.name);
              // 记忆独立：优先 solve 版，老文件兜底
              let statePath = '';
              for (const _f of require('../core/config').wsStateScanFiles) {
                const _p = path.join(wsPath, _f);
                try { if (fs.existsSync(_p)) { statePath = _p; break; } } catch {}
              }
              let state = null;
              try {
                if (statePath) {
                  state = JSON.parse(fs.readFileSync(statePath, 'utf-8'));
                }
              } catch (_) {}
              return {
                workspaceName: d.name,
                path: wsPath,
                status: state && state.status,
                progress: state && state.progress,
                runStartedAt: state && state.runStartedAt,
                runCompletedAt: state && state.runCompletedAt,
                updatedAt: state && state._updated
              };
            }));
        }
        workspaceStates = workspaceStates
          .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')))
          .slice(0, 50);
      } catch (_) {}

      const payload = {
        exportedAt: new Date().toISOString(),
        appVersion: app.getVersion(),
        platform: process.platform,
        arch: process.arch,
        userData,
        resourcesPath: process.resourcesPath || '',
        currentProjectPath: ctx.getProjectPath ? ctx.getProjectPath() : '',
        currentWorkDir,
        pythonStatus,
        latexStatus,
        solverExecutableProbe,
        appState,
        settings,
        latestWorkspaceState,
        workspaceStates,
        taskLogs
      };

      const win = ctx.getMainWindow();
      const defaultName = 'parse-diagnostics-' + new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19) + '.txt';
      const saveResult = await dialog.showSaveDialog(win, {
        defaultPath: path.join(app.getPath('desktop'), defaultName),
        filters: [{ name: 'Text Files', extensions: ['txt'] }]
      });
      if (saveResult.canceled || !saveResult.filePath) {
        return { success: false, canceled: true };
      }

      fs.writeFileSync(saveResult.filePath, JSON.stringify(payload, null, 2), 'utf-8');
      return { success: true, path: saveResult.filePath };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  // ── 环境检测 ──
  ipcMain.handle('check-environment', async () => {
    const { getAppEnvDir, setConfiguredAppEnvPath } = require('../env/assets');
    const dbModule = require('../core/database'); // ctx.db 是 better-sqlite3 实例（无 getSetting 方法），改用 dbModule.getSetting
    // 每次检测都同步用户手动指定的集成环境目录（存数据库；重装/换位置后仍生效）
    let cfgPath = '';
    try {
      cfgPath = String(dbModule.getSetting('appEnvPath', '') || '');
      setConfiguredAppEnvPath(cfgPath);
    } catch {}
    const appEnvRoot = getAppEnvDir() || '';
    const results = {
      python: { ok: false, version: '' },
      latex: { ok: false, version: '', source: 'none' },
      pandoc: { ok: false, version: '', path: '', source: 'none' }
    };

    // 检测 Python（内置 / 外部集成环境 parse_env）
    const pythonStatus = pythonEnv.getStatus();
    if (pythonStatus.ready) {
      const srcLabel = pythonStatus.source === 'appenv' ? '集成环境 Python' : '内置 Python';
      results.python = { ok: true, version: srcLabel + ' ' + (pythonStatus.version || 'unknown') };
    } else {
      results.python = { ok: false, version: 'Python 环境未就绪' };
    }

    // 检测 LaTeX（内置 / 外部集成环境 parse_env）
    const latexStatus = latexEnv.getStatus();
    if (latexStatus.installed) {
      const srcLabel = latexStatus.source === 'appenv' ? '集成环境 TinyTeX' : '内置 TinyTeX';
      results.latex = {
        ok: true,
        version: latexStatus.version ? (srcLabel + ' ' + latexStatus.version) : (srcLabel + ' 已就绪'),
        path: latexStatus.binDir || latexStatus.dir || '',
        packagesReady: latexStatus.packagesReady
      };
    } else {
      results.latex = { ok: false, version: '未安装' };
    }

    // 检测 pandoc（Word 导出必备工具，与 Python 必备库同级，依赖外部集成环境 parse_env）
    const pandocStatus = wordExport.getPandocStatus();
    results.pandoc = {
      ok: pandocStatus.ok,
      version: pandocStatus.version || '',
      path: pandocStatus.path || '',
      source: pandocStatus.source
    };

    // 中文/非英文路径检测：软件安装目录 + 集成环境目录，任一含非 ASCII（中文/空格类例外）都容易让
    //   python/xelatex/claude 子进程路径解析失败、运行报错。用户多半不自知，必须显式提示。
    //   判定：含任何 >0x7F 字符（中文/日文/韩文/带重音字母等）即视为危险。
    const _hasNonAscii = (p) => { try { return p ? /[^\x00-\x7F]/.test(String(p)) : false; } catch { return false; } };
    const installDir = (() => {
      try { return process.env.PORTABLE_EXECUTABLE_DIR || path.dirname(process.execPath) || app.getAppPath() || ''; }
      catch { try { return app.getAppPath() || ''; } catch { return ''; } }
    })();
    const envDir = appEnvRoot || '';
    const installBad = _hasNonAscii(installDir);
    const envBad = _hasNonAscii(envDir);
    const chinesePath = {
      ok: !installBad && !envBad,
      installDir,
      envDir,
      installBad,
      envBad,
      message: (installBad || envBad)
        ? '检测到路径含中文/非英文，可能导致环境无法运行：' +
          (installBad ? '软件安装目录「' + installDir + '」' : '环境目录「' + envDir + '」') +
          '。请把软件与 parse_env 移动到纯英文路径后重试。'
        : ''
    };

    // 求解引擎（claude.exe）探测：供运行前检测判断求解核心是否就绪（常见缺失源于杀毒软件拦截/隔离）
    const solverExecutableProbe = taskService.getSolverExecutableProbeResult
      ? taskService.getSolverExecutableProbeResult()
      : null;

    return {
      success: true,
      results,
      latexStatus,
      pythonStatus,
      pandocStatus,
      chinesePath,
      solverExecutableProbe,
      appEnv: {
        root: appEnvRoot,
        found: !!appEnvRoot,
        configured: cfgPath,   // 用户手动指定的目录（''=未指定，走自动检测）
        python: {
          dir: pythonStatus.envDir,
          pythonPath: pythonStatus.pythonPath,
          ready: pythonStatus.ready,
          version: pythonStatus.version,
          source: pythonStatus.source
        },
        latex: {
          dir: latexStatus.dir,
          binDir: latexStatus.binDir,
          xelatexPath: latexStatus.path,
          installed: latexStatus.installed,
          version: latexStatus.version,
          source: latexStatus.source
        },
        pandoc: {
          path: pandocStatus.path,
          ok: pandocStatus.ok,
          version: pandocStatus.version,
          source: pandocStatus.source
        },
        detectedAt: new Date().toISOString()
      }
    };
  });

  // ── Python 环境管理 ──
  
  
  
  // 环境配置：检测系统 Python（库安装已迁移到 parse_env 面板）
  ipcMain.handle('python-detect-system', async () => {
    return pythonEnv.detectSystemPython();
  });

  // ── 测试 API 连通性 ──
  ipcMain.handle('test-api', async (event, { baseURL, apiKey }) => {
    try {
      const https = baseURL.startsWith('https') ? require('https') : require('http');
      const url = new URL(baseURL);
      const startTime = Date.now();
      return new Promise((resolve) => {
        const req = https.request({
          hostname: url.hostname,
          port: url.port || (baseURL.startsWith('https') ? 443 : 80),
          path: url.pathname,
          method: 'GET',
          timeout: 10000,
          headers: apiKey ? { 'Authorization': 'Bearer ' + apiKey } : {},
        }, (res) => {
          const latency = Date.now() - startTime;
          resolve({ success: true, status: res.statusCode, latency });
        });
        req.on('error', (e) => resolve({ success: false, error: e.message }));
        req.on('timeout', () => { req.destroy(); resolve({ success: false, error: '超时' }); });
        req.end();
      });
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  // ── 查询提供方余额（免费接口，用于真实账单对账；不产生模型调用）──
  ipcMain.handle('query-provider-balance', async (event, { baseURL, apiKey } = {}) => {
    try {
      const billing = require('../services/modeling-v3/provider-billing');
      return await billing.fetchBalance({ baseURL, apiKey, timeoutMs: 8000 });
    } catch (error) {
      return { status: 'UNKNOWN', reason: 'PROBE_FAILED', message: String((error && error.message) || error || '') };
    }
  });
}

module.exports = { register };
