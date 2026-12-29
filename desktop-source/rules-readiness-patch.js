'use strict';

const RULES_MARK = 'averis-rules-readiness-v1';

function replaceOnce(source, from, to, label) {
  if (!source.includes(from)) throw new Error('规则库启动补丁锚点缺失: ' + label);
  return source.replace(from, to);
}

function patchResourceResolution(source) {
  source = source.replace(/\r\n/g, '\n');
  if (source.includes('_averisVerifiedRulesManifest')) return source;
  source = replaceOnce(source,
    "function createResourceManager({officialRoot,cacheRoot,appVersion,appBuildId='source-unpackaged'}) {",
    "function createResourceManager({officialRoot,cacheRoot,appVersion,appBuildId='source-unpackaged',verifiedManifest=null}) {",
    'resource manager signature');
  source = replaceOnce(source,
    '  const manifest=assertManifest(officialRoot);',
    '  const manifest=verifiedManifest || assertManifest(officialRoot); /* _averisVerifiedRulesManifest */',
    'verified manifest');
  // Worker mode uses its verified manifest while the full inventory/hash/copy
  // still runs. Older kernels expose a fast syncCache plus fullSync, while the
  // current kernel performs the complete syncCache directly.
  const legacyFastSync = '  function syncCache() {\n    // 启动快路径：版本未变 + 缓存齐全 → 跳过启动关键路径上的逐文件哈希';
  if (source.includes(legacyFastSync)) {
    source = replaceOnce(source, legacyFastSync,
      '  function syncCache() {\n    if (verifiedManifest) return fullSync(); /* _averisVerifiedRulesManifest */\n    // 启动快路径：版本未变 + 缓存齐全 → 跳过启动关键路径上的逐文件哈希',
      'worker full sync');
    if (source.includes('function fullSync() {')) {
      source = replaceOnce(source,
        '  function fullSync() {\n    // Hash every cached file; timestamps cannot prove either ownership or content.\n    assertManifest(officialRoot);',
        '  function fullSync() {\n    // Hash every cached file; timestamps cannot prove either ownership or content.\n    if (!verifiedManifest) assertManifest(officialRoot); /* _averisVerifiedRulesManifest */',
        'full sync manifest');
    }
  } else {
    source = replaceOnce(source,
      '  function syncCache() {\n    // Hash every cached file; timestamps cannot prove either ownership or content.\n    assertManifest(officialRoot);',
      '  function syncCache() {\n    // Hash every cached file; timestamps cannot prove either ownership or content.\n    if (!verifiedManifest) assertManifest(officialRoot); /* _averisVerifiedRulesManifest */',
      'sync cache manifest');
  }
  const snapshotStart = source.indexOf('function snapshotTask(');
  const snapshotEnd = source.indexOf('function legacySelection(', snapshotStart + 1);
  if (snapshotStart < 0 || snapshotEnd < 0) throw new Error('规则库函数锚点缺失: snapshotTask');
  let block = source.slice(snapshotStart, snapshotEnd);
  block = replaceOnce(block, 'assertManifest(officialRoot);', 'if (!verifiedManifest) assertManifest(officialRoot); /* _averisVerifiedRulesManifest */', 'snapshotTask manifest');
  source = source.slice(0, snapshotStart) + block + source.slice(snapshotEnd);
  const migrateStart = source.indexOf('function migrateLegacyTask(');
  const migrateEnd = source.indexOf('  return {manifest,syncCache', migrateStart + 1);
  if (migrateStart < 0 || migrateEnd < 0) throw new Error('规则库函数锚点缺失: migrateLegacyTask');
  block = source.slice(migrateStart, migrateEnd);
  block = replaceOnce(block, 'assertManifest(officialRoot);', 'if (!verifiedManifest) assertManifest(officialRoot); /* _averisVerifiedRulesManifest */', 'migrateLegacyTask manifest');
  source = source.slice(0, migrateStart) + block + source.slice(migrateEnd);
  return source;
}

function patchRulesLibrary(source) {
  source = source.replace(/\r\n/g, '\n');
  if (source.includes(RULES_MARK)) return source;
  const electronImport = "const { app } = require('electron');";
  if (source.includes(electronImport)) source = source.replace(electronImport,
    "let app; try { app = require('electron').app; } catch (_) { app = null; } // rules readiness non-Electron fallback");
  source = replaceOnce(source,
    '  let _resources;\n  let assemblyInputs = null;',
    '  let _resources;\n  let _verifiedManifest = null;\n  let assemblyInputs = null;',
    'resource manager state');
  source = replaceOnce(source,
    '_resources = createResourceManager({officialRoot,cacheRoot:baseDir,appVersion:pkg.version,appBuildId:pkg.parseBuild?.id});',
    '_resources = createResourceManager({officialRoot,cacheRoot:baseDir,appVersion:pkg.version,appBuildId:pkg.parseBuild?.id,verifiedManifest:_verifiedManifest});',
    'resource manager creation');
  const anchor = '  return {\n    getBaseDir: () => baseDir,';
  const workerLines = [
    "      const { parentPort, workerData } = require('node:worker_threads');",
    "      const path = require('node:path');",
    '      try {',
    "        const manifestModule = { exports: {} }; new Function('require', 'module', 'exports', workerData.manifestSource)(require, manifestModule, manifestModule.exports);",
    "        const resourceModule = { exports: {} }; const workerRequire = (name) => name === './builtin-manifest' ? manifestModule.exports : require(name); new Function('require', 'module', 'exports', workerData.resourceSource)(workerRequire, resourceModule, resourceModule.exports);",
    "        const { assertManifest, assertRequiredRules } = manifestModule.exports;",
    "        const { createResourceManager } = resourceModule.exports;",
    '        const manifest = assertManifest(workerData.officialRoot);',
    '        assertRequiredRules(workerData.officialRoot, manifest);',
    '        const manager = createResourceManager({ officialRoot: workerData.officialRoot, cacheRoot: workerData.cacheRoot, appVersion: workerData.appVersion, appBuildId: workerData.appBuildId, verifiedManifest: manifest });',
    '        const report = path.resolve(workerData.cacheRoot) === path.resolve(workerData.officialRoot) ? { manifestVersion: manifest.version, copied: 0, unchanged: 0, conflicts: [], backups: [] } : manager.syncCache();',
    "        parentPort.postMessage({ ok: true, manifest, resources: report }); parentPort.close();",
    "      } catch (error) { parentPort.postMessage({ ok: false, error: error && (error.stack || error.message) || String(error) }); parentPort.close(); }"
  ].join(String.fromCharCode(10));
  const readiness = `  // ${RULES_MARK}: expensive manifest validation/cache sync runs in an eval Worker after first paint.\n  let _readinessState = 'pending';\n  let _readinessPromise = null;\n  function isReady() { return _readinessState === 'ready'; }\n  function whenReady() { return _readinessPromise || Promise.reject(new Error('RULES_NOT_READY')); }\n  function ensureLibrariesAsync() {\n    if (_readinessPromise) return _readinessPromise;\n    const workerCode = ${JSON.stringify(workerLines)};\n    const run = new Promise((resolve, reject) => {\n      let worker;\n      try {\n        const { Worker } = require('node:worker_threads');\n        const pkg = require('../../package.json');\n        worker = new Worker(workerCode, { eval: true, workerData: { officialRoot, cacheRoot: baseDir, appVersion: pkg.version, appBuildId: pkg.parseBuild?.id, manifestSource: fs.readFileSync(path.join(__dirname, 'builtin-manifest.js'), 'utf8'), resourceSource: fs.readFileSync(path.join(__dirname, 'resource-resolution.js'), 'utf8') } });\n      } catch (error) { reject(error); return; }\n      let settled = false;\n      const finish = (fn, value) => { if (settled) return; settled = true; fn(value); try { worker.unref(); } catch (_) {} };\n      worker.once('message', (value) => value && value.ok ? finish(resolve, value) : finish(reject, new Error((value && value.error) || 'RULES_SYNC_FAILED')));\n      worker.once('error', (error) => finish(reject, error));\n      worker.once('exit', (code) => { if (code !== 0) finish(reject, new Error('RULES_SYNC_WORKER_EXIT_' + code)); });\n    });\n    _readinessPromise = run.then((value) => {\n      _verifiedManifest = value.manifest || null;\n      _resources = null;\n      _readinessState = 'ready';\n      try { require('../core/health').noteRulesSync(value.resources || {}); } catch (_) {}\n      try { require('../core/logger').log('[RulesSync] manifest=' + (value.resources && value.resources.manifestVersion || '') + ' copied=' + (value.resources && value.resources.copied || 0) + ' conflicts=' + ((value.resources && value.resources.conflicts || []).length)); } catch (_) {}\n      return value;\n    }).catch((error) => { _readinessState = 'failed'; throw error; });\n    _readinessPromise.catch(() => {});\n    return _readinessPromise;\n  }\n\n`;
  source = replaceOnce(source, anchor, readiness + anchor, 'rules readiness exports');
  source = replaceOnce(source, '    ensureLibraries,\n', '    ensureLibraries,\n    ensureLibrariesAsync,\n    whenReady,\n    isReady,\n', 'rules readiness exports');
  return source;
}

function patchStartupPerf(source) {
  if (source.includes('averis-startup-perf-v1')) return source;
  const start = 'async function bootstrap() {\n  let mainWindow = null;';
  source = replaceOnce(source, start,
    "async function bootstrap() {\n  const _averisPerfAt = process.hrtime.bigint();\n  const _averisPerf = label => { try { startupLog('[StartupPerf] ' + label + ' +' + Math.round(Number(process.hrtime.bigint() - _averisPerfAt) / 1e6) + 'ms'); } catch (_) {} }; /* averis-startup-perf-v1 */\n  let mainWindow = null;",
    'startup perf start');
  source = source.replace('    rulesReadinessStarted = true;', "    rulesReadinessStarted = true;\n    _averisPerf('rules-worker-start');");
  source = source.replace("      startupLog('[RulesSync] 规则库就绪');", "      _averisPerf('rules-worker-ready');\n      startupLog('[RulesSync] 规则库就绪');");
  source = source.replace("    mainWindow.once('show', startRulesAfterPaint);", "    mainWindow.once('show', () => { _averisPerf('window-visible'); startRulesAfterPaint(); });");
  source = source.replace("    mainWindow.once('ready-to-show', startRulesAfterPaint);", "    mainWindow.once('ready-to-show', () => { _averisPerf('renderer-ready-to-show'); startRulesAfterPaint(); });");
  return source;
}

function patchBootstrap(source) {
  source = source.replace(/\r\n/g, '\n');
  if (source.includes(RULES_MARK)) return patchStartupPerf(source);
  const oldCreate = "  let rulesLib = null;\n  try { rulesLib = require('../services/rules-library').createRulesLibrary(rootDir); } catch (e) { startupLog('WARN: 规则库模块加载失败 — ' + (e && e.message ? e.message : e)); }";
  source = replaceOnce(source, oldCreate, oldCreate + ' // ' + RULES_MARK, 'rules library creation');
  const oldReady = `  // 8.5 规则库就绪（打包态从内置 app.asar/rules-library 种入 userData；dev 直接用项目根 rules-library/）\n  //     必须在 resolveCurrentTemplate 之前执行：旧版规则库会被清空重种，避免据此解析出已失效的模板。\n  try { if (rulesLib) rulesLib.ensureLibraries(); } catch (e) { startupLog('WARN: 规则库初始化失败 — ' + (e && e.message ? e.message : e)); }\n  // 8. 初始化当前模板名（基于已就绪/已重置的规则库重新解析，回退到首个可用模板）\n  let projectPath = resolveCurrentTemplate(rulesLib, db);\n  let workspaceOverride = '';\n  let taskIsRunning = false;`;
  const newReady = `  // ${RULES_MARK}: provisional DB selection; never scan a partial cache.\n  let projectPath = resolveCurrentTemplate(null, db);\n  let projectPathRevision = 0;\n  let workspaceOverride = '';\n  let rulesReadinessStarted = false;\n  let rulesReadinessError = null;\n  let rulesReadyResolve, rulesReadyReject;\n  let rulesReady = new Promise((resolve, reject) => { rulesReadyResolve = resolve; rulesReadyReject = reject; });\n  rulesReady.catch(() => {});\n  const startRulesReadiness = () => {\n    if (rulesReadinessStarted) return rulesReady;\n    rulesReadinessStarted = true;\n    const capturedRevision = projectPathRevision;\n    if (!rulesLib || typeof rulesLib.ensureLibrariesAsync !== 'function') { const error = new Error('RULES_LIBRARY_UNAVAILABLE'); rulesReadinessError = error; rulesReadyReject(error); return rulesReady; }\n    rulesLib.ensureLibrariesAsync().then((result) => {\n      const reconciled = resolveCurrentTemplate(rulesLib, db);\n      if (capturedRevision === projectPathRevision && reconciled) { projectPath = reconciled; workspaceOverride = ''; try { workspace.resetWorkspacePointer(); } catch (_) {} }\n      startupLog('[RulesSync] 规则库就绪');\n      rulesReadyResolve(result);\n    }).catch((error) => {\n      rulesReadinessError = error;\n      startupLog('WARN: 规则库异步初始化失败 — ' + (error && (error.message || error) || error));\n      rulesReadyReject(error);\n    });\n    return rulesReady;\n  };\n  let taskIsRunning = false;`;
  source = replaceOnce(source, oldReady, newReady, 'sync removal / provisional project');
  const ctxAnchor = '    config, db, dataDir, rulesLib,\n';
  source = replaceOnce(source, ctxAnchor,
    ctxAnchor + '    whenRulesReady: () => { if (!rulesReadinessStarted) startRulesReadiness(); return rulesReady; },\n    isRulesReady: () => !!(rulesLib && rulesLib.isReady && rulesLib.isReady()),\n',
    'ctx readiness');
  const setPathAnchor = '    setProjectPath: (p) => {\n      projectPath = p;\n';
  source = replaceOnce(source, setPathAnchor, setPathAnchor + '      projectPathRevision++;\n', 'project revision');
  const windowAnchor = '    mainWindow = createWindow(config, getIconPath);\n';
  const afterPaint = `\n    // ${RULES_MARK}: worker creation is non-blocking; start after first paint when possible.\n    let rulesPaintStarted = false;\n    const startRulesAfterPaint = () => {\n      if (rulesPaintStarted) return;\n      rulesPaintStarted = true;\n      try { const pending = startRulesReadiness(); if (pending && pending.catch) pending.catch(() => {}); } catch (e) { rulesReadinessError = e; rulesReadyReject(e); }\n    };\n    mainWindow.once('show', startRulesAfterPaint);\n    mainWindow.once('ready-to-show', startRulesAfterPaint);\n    try { mainWindow.webContents.once('did-finish-load', () => setTimeout(() => { if (mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible()) startRulesAfterPaint(); }, 50)); } catch (_) {}\n`;
  source = replaceOnce(source, windowAnchor, windowAnchor + afterPaint, 'post-paint worker start');
  return patchStartupPerf(source);
}

function patchTaskIpc(source) {
  source = source.replace(/\r\n/g, '\n');
  if (source.includes(RULES_MARK)) return source;
  const anchor = "  ipcMain.handle('launch-task', async (event, opts = {}) => {\n";
  return replaceOnce(source, anchor, anchor + `    // ${RULES_MARK}: do not launch before the verified cache is complete.\n    const queuedAt = Date.now();\n    try { if (ctx.whenRulesReady) await ctx.whenRulesReady(); } catch (e) { return { success: false, error: '规则库尚未就绪：' + (e && e.message || e) }; }\n    if (Date.now() - queuedAt >= 15000) return {success:false,error:'规则准备超时，请重新检查'};\n`, 'launch-task gate');
}

function patchTaskService(source) {
  source = source.replace(/\r\n/g, '\n');
  if (source.includes(RULES_MARK)) return source;
  const anchor = "  if (!ctx) throw new Error('TaskService not initialized');\n";
  return replaceOnce(source, anchor, anchor + `  // ${RULES_MARK}: defense-in-depth for non-IPC callers.\n  if (ctx.whenRulesReady) { try { await ctx.whenRulesReady(); } catch (e) { return { success: false, error: '规则库尚未就绪：' + (e && e.message || e) }; } }\n  if (opts.preparationSignal?.aborted) return {success:false,error:'本轮启动已失效'};\n`, 'task service gate');
}

function patchProjectIpc(source) {
  source = source.replace(/\r\n/g, '\n');
  if (source.includes(RULES_MARK)) return source;
  const reg = 'function register(ctx) {\n';
  source = replaceOnce(source, reg, reg + `  // ${RULES_MARK}: all rules reads/writes await the worker barrier.\n  const _awaitRulesReady = async () => { try { if (ctx.whenRulesReady) await ctx.whenRulesReady(); return null; } catch (e) { return { success: false, error: '规则库尚未就绪：' + (e && e.message || e) }; } };\n`, 'project IPC helper');
  const simple = [
    ["ipcMain.handle('get-project-path', async () => ctx.getProjectPath());", "ipcMain.handle('get-project-path', async () => { const e = await _awaitRulesReady(); return e || ctx.getProjectPath(); });"],
    ["ipcMain.handle('list-templates', async () => projectService.listTemplates());", "ipcMain.handle('list-templates', async () => { const e = await _awaitRulesReady(); return e || projectService.listTemplates(); });"],
    ["ipcMain.handle('get-template-description', async (event, name) => projectService.getTemplateDescription(name));", "ipcMain.handle('get-template-description', async (event, name) => { const e = await _awaitRulesReady(); return e || projectService.getTemplateDescription(name); });"],
    ["ipcMain.handle('get-template-details', async (event, name) => projectService.getTemplateDetails(name));", "ipcMain.handle('get-template-details', async (event, name) => { const e = await _awaitRulesReady(); return e || projectService.getTemplateDetails(name); });"],
    ["ipcMain.handle('switch-project', async (event, { projectPath: tplName }) => projectService.setCurrentTemplate(tplName));", "ipcMain.handle('switch-project', async (event, { projectPath: tplName }) => { const e = await _awaitRulesReady(); return e || projectService.setCurrentTemplate(tplName); });"]
  ];
  for (const [from, to] of simple) source = replaceOnce(source, from, to, 'project IPC simple handler');
  const channels = ['list-solve-schemes','list-paper-formats','seed-solve-from-builtin','get-paper-composition','save-template','delete-template','get-rules-library-dir','list-paper-sections','save-paper-template','read-content-entry','read-content-file','read-paper-file','save-paper-file','save-content-entry','create-paper-section','save-paper-block','delete-content-entry','delete-paper-section','delete-paper-node','rename-paper-section','rename-paper-node','test-compile-template','download-template-zip'];
  for (const channel of channels) {
    const i = source.indexOf("ipcMain.handle('" + channel + "'");
    if (i < 0) throw new Error('规则 IPC 通道锚点缺失: ' + channel);
    const arrow = source.indexOf('=> {', i);
    if (arrow < 0) throw new Error('规则 IPC handler body 锚点缺失: ' + channel);
    const insert = '\n    const _rulesReadyError = await _awaitRulesReady();\n    if (_rulesReadyError) return _rulesReadyError;';
    source = source.slice(0, arrow + 4) + insert + source.slice(arrow + 4);
  }
  return source;
}

function patchHealthIpc(source) {
  source = source.replace(/\r\n/g, '\n');
  if (source.includes(RULES_MARK)) return source;
  const anchor = "  ipcMain.handle('rules-verify', async () => {\n";
  return replaceOnce(source, anchor, anchor + `    // ${RULES_MARK}: explicit verification must not race the worker.\n    try { if (ctx.whenRulesReady) await ctx.whenRulesReady(); } catch (e) { return { success: false, error: '规则库尚未就绪：' + (e && e.message || e) }; }\n`, 'rules verify gate');
}

module.exports = { RULES_MARK, patchResourceResolution, patchRulesLibrary, patchBootstrap, patchTaskIpc, patchTaskService, patchProjectIpc, patchHealthIpc };
