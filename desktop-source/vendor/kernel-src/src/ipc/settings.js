// parse — 设置 IPC 路由
const { ipcMain } = require('electron');
const path = require('path');
const dbModule = require('../core/database');
const latexEnv = require('../env/latex');
const { localDateKey } = require('../core/date-key');

function register(ctx) {
  function outputRootConfig() {
    const workspace = ctx.workspace || {};
    let defaultRoot = '';
    let activeRoot = '';
    let roots = [];
    try { defaultRoot = workspace.getDefaultWorkspaceRoot ? workspace.getDefaultWorkspaceRoot() : (workspace.defaultWorkspaceDir || ''); } catch {}
    try { activeRoot = workspace.getWorkspaceRoot ? workspace.getWorkspaceRoot() : (workspace.workspaceDir || ''); } catch {}
    try { roots = workspace.getWorkspaceRoots ? workspace.getWorkspaceRoots() : []; } catch {}
    let configuredRoot = '';
    try { configuredRoot = String(dbModule.getSetting('solveOutputRoot', '') || '').trim(); } catch {}
    const samePath = (a, b) => {
      if (!a || !b) return false;
      const left = path.resolve(a);
      const right = path.resolve(b);
      return process.platform === 'win32'
        ? left.toLowerCase() === right.toLowerCase()
        : left === right;
    };
    return {
      success: true,
      defaultRoot,
      configuredRoot,
      activeRoot,
      isCustom: !!activeRoot && !!defaultRoot && !samePath(activeRoot, defaultRoot),
      roots,
      running: !!(ctx.isRunning && ctx.isRunning()),
      fallbackReason: workspace.initialRootError || ''
    };
  }

  function persistKnownRoots(extraRoots = []) {
    let roots = [];
    try {
      const raw = dbModule.getSetting('solveOutputRoots', []);
      if (Array.isArray(raw)) roots = raw;
    } catch {}
    try {
      const defaultRoot = ctx.workspace.getDefaultWorkspaceRoot();
      roots.push(defaultRoot);
      roots.push(ctx.workspace.getWorkspaceRoot());
    } catch {}
    for (const root of extraRoots) if (root) roots.push(root);
    const normalized = [];
    const seen = new Set();
    for (const root of roots) {
      if (typeof root !== 'string' || !path.isAbsolute(root)) continue;
      const abs = path.resolve(root);
      const key = process.platform === 'win32' ? abs.toLowerCase() : abs;
      if (seen.has(key)) continue;
      seen.add(key);
      normalized.push(abs);
    }
    dbModule.setSetting('solveOutputRoots', normalized);
    return normalized;
  }

  ipcMain.handle('db-get-settings', async () => {
    try { return { success: true, settings: dbModule.getAllSettings() }; }
    catch (err) { return { success: false, error: err.message }; }
  });

  ipcMain.handle('db-save-settings', async (event, settings) => {
    try {
      const protectedKeys = []; // 激活状态需要保存到数据库
      for (const [key, value] of Object.entries(settings)) {
        if (protectedKeys.includes(key)) continue;
        dbModule.setSetting(key, value);
      }
      return { success: true };
    } catch (err) { return { success: false, error: err.message }; }
  });

  ipcMain.handle('get-solve-output-config', async () => {
    try { return outputRootConfig(); }
    catch (err) { return { success: false, error: err.message }; }
  });

  ipcMain.handle('set-solve-output-root', async (event, rootPath) => {
    try {
      if (ctx.isRunning && ctx.isRunning()) {
        return { success: false, error: '任务运行中，不能切换保存位置' };
      }
      if (!ctx.workspace || typeof ctx.workspace.setWorkspaceRoot !== 'function') {
        return { success: false, error: '工作区服务不可用' };
      }
      const raw = String(rootPath || '').trim();
      if (!raw) return { success: false, error: '请选择保存位置' };
      const previousRoot = ctx.workspace.getWorkspaceRoot();
      const activeRoot = ctx.workspace.setWorkspaceRoot(raw, { create: true });
      const defaultRoot = ctx.workspace.getDefaultWorkspaceRoot();
      const isDefault = path.resolve(activeRoot).toLowerCase() === path.resolve(defaultRoot).toLowerCase();
      dbModule.setSetting('solveOutputRoot', isDefault ? '' : activeRoot);
      persistKnownRoots([previousRoot, activeRoot, defaultRoot]);
      try { ctx.setWorkspaceOverride(''); } catch {}
      return outputRootConfig();
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle('reset-solve-output-root', async () => {
    try {
      if (ctx.isRunning && ctx.isRunning()) {
        return { success: false, error: '任务运行中，不能切换保存位置' };
      }
      if (!ctx.workspace || typeof ctx.workspace.setWorkspaceRoot !== 'function') {
        return { success: false, error: '工作区服务不可用' };
      }
      const previousRoot = ctx.workspace.getWorkspaceRoot();
      const defaultRoot = ctx.workspace.getDefaultWorkspaceRoot();
      ctx.workspace.setWorkspaceRoot(defaultRoot, { create: true });
      dbModule.setSetting('solveOutputRoot', '');
      persistKnownRoots([previousRoot, defaultRoot]);
      try { ctx.setWorkspaceOverride(''); } catch {}
      return outputRootConfig();
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  
  ipcMain.handle('record-usage', async (event, entry) => {
    try {
      dbModule.recordUsage({
        date: entry.date || localDateKey(),
        inputTokens: entry.inputTokens || entry.input || 0,
        outputTokens: entry.outputTokens || entry.output || 0,
        durationMs: entry.durationMs || 0,
      });
      return { success: true };
    } catch (err) { return { success: false, error: err.message }; }
  });

  ipcMain.handle('get-usage-stats', async () => {
    try {
      const stats = dbModule.getUsageStats();
      const { inferProviderFromConfig } = require('../services/modeling-v3/provider-usage');
      const { estimateDailyCosts } = require('../services/modeling-v3/cost-recorder');
      const apiBase = String(dbModule.getSetting('apiBase', '') || '');
      const apiModel = String(dbModule.getSetting('apiModel', '') || '');
      const costEstimate = estimateDailyCosts(stats.daily, ctx.config.modelingCostRates || {}, {
        provider: inferProviderFromConfig({ baseURL: apiBase, model: apiModel }),
        model: apiModel,
      });
      return { success: true, ...stats, costEstimate };
    }
    catch (err) { return { success: false, error: err.message }; }
  });

  ipcMain.handle('get-hourly-stats', async () => {
    try { return { success: true, rows: dbModule.getHourlyStats() }; }
    catch (err) { return { success: false, rows: [] }; }
  });

  ipcMain.handle('get-billing-summary', async () => {
    try { return dbModule.getBillingSummary(); }
    catch (err) { return { success: false, error: err.message, balance: null, reconciliation: null }; }
  });

  

  // ── LaTeX 环境 ──
  
  
  
  // 环境配置：检测系统 LaTeX（宏包安装已迁移到 parse_env 面板）
  ipcMain.handle('latex-detect-system', async () => {
    return latexEnv.detectSystemLatex();
  });
}

module.exports = { register };
