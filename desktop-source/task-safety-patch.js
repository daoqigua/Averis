'use strict';
function replace(source, from, to) {
  if (!source.includes(from)) throw new Error('成果保护补丁锚点缺失：' + from.slice(0, 70));
  return source.replace(from, to);
}
function patchTaskSafety(source) {
  source = source.replace(/\r\n/g, '\n');
  if (source.includes('/* averis-task-safety-v2 */')) return source;
  // Upgrade already-patched inputs as well as fresh build inputs.
  const backup = "  let _averisRevision = null;\n  try { _averisRevision = require('../task-safety').beforeTask(opts); }\n  catch (e) { return { success: false, error: '修改前备份失败，未启动任务：' + e.message }; }\n";
  if (source.includes('/* averis-task-safety-v1 */')) {
    source = replace(source, "\n  /* averis-task-safety-v1 */\n  if (isRunning || _averisRunnerPending) return { success: false, error: '已有任务运行或收尾中，请先停止并等待结束' };", '');
    source = replace(source, backup, '');
    source = replace(source, '  return { success: true, revision: _averisRevision };', '  return { success: true };');
  }
  source = require('./task-flow-patch').patchTaskCancellation(source);
  source = replace(source, 'let isRunning = false;', 'let isRunning = false;\nlet _averisPreparing = null; /* averis-task-safety-v2 */');
  source = replace(source, 'settling: !!_averisRunnerPending', 'settling: !!(_averisPreparing || _averisRunnerPending)');

  // Only the live runner may compact: never create an untracked standalone query.
  const compactStart = source.indexOf('// 主动压缩上下文。');
  const compactEnd = source.indexOf('function resolveDisplayProjectName', compactStart);
  if (compactStart < 0 || compactEnd < 0) throw new Error('缺少压缩函数边界');
  source = source.slice(0, compactStart) + `// 压缩复用已有 runner 的信号与收尾锁，不在 idle 状态隐式续跑。
function requestCompact(opts) {
  if (_averisPreparing || !isRunning || abortController?.signal.aborted ||
      !activeQuery || !_compactSignal || _averisRunnerPending !== abortController) {
    return { success: false, error: '任务准备、停止或收尾中，无法压缩；请先启动任务' };
  }
  if (compactInFlight) return { success: false, error: '正在压缩中，请稍候' };
  compactInFlight = true;
  _compactSignal.mode = opts?.mode === 'modify' ? 'modify' : 'solve';
  _compactSignal.requested = true;
  return { success: true };
}

` + source.slice(compactEnd);
  const begin = source.indexOf('async function launch(opts = {})');
  const end = source.indexOf('\nfunction init(ctx)', begin);
  if (begin < 0 || end < 0) throw new Error('缺少任务启动函数边界');
  let launch = source.slice(begin, end);
  const migrationStart = launch.indexOf('  // Legacy tasks predate');
  const migrationEnd = launch.indexOf('  // 性能诊断', migrationStart);
  if (migrationStart < 0 || migrationEnd < 0) throw new Error('缺少资源迁移边界');
  const migration = launch.slice(migrationStart, migrationEnd);
  launch = launch.slice(0, migrationStart) + launch.slice(migrationEnd);
  const healingStart = launch.indexOf('  // 残留运行态自愈');
  const controllerStart = launch.indexOf('  abortController = new AbortController();', healingStart);
  if (healingStart < 0 || controllerStart < 0) throw new Error('缺少启动控制器边界');
  // This position is after license/path validation and before any project writes.
  launch = launch.slice(0, healingStart) + backup + migration + launch.slice(controllerStart);
  launch = replace(launch, '  abortController = new AbortController();', "  if (_averisOperation.signal.aborted) return { success: false, error: '任务已停止' };");
  launch = replace(launch, "  if (!ctx) throw new Error('TaskService not initialized');", `  if (!ctx) throw new Error('TaskService not initialized');
  if (isRunning || _averisPreparing || _averisRunnerPending) return { success: false, error: '已有任务运行或收尾中，请先停止并等待结束' };
  const _averisOperation = new AbortController();
  _averisPreparing = _averisOperation;
  abortController = _averisOperation;
  let _averisHandedOff = false;
  try {`);
  // Preparation failures have one token-checked cleanup path, including early returns.
  launch = launch.split('    isRunning = false; abortController = null;\n    if (ctx.setTaskState) ctx.setTaskState(false, null);\n').join('');
  launch = replace(launch, '  return { success: true };\n}', `  _averisHandedOff = true;
  return { success: true, revision: _averisRevision };
  } catch (e) {
    return { success: false, error: '任务启动失败：' + (e?.message || String(e)) };
  } finally {
    if (_averisPreparing === _averisOperation) {
      try {
        if (!_averisHandedOff && abortController === _averisOperation) {
          isRunning = false; abortController = null; activeQuery = null;
          compactInFlight = false; activeTaskIsModify = false; _compactSignal = null;
          if (_averisRunnerPending === _averisOperation) _averisRunnerPending = null;
          try { stopFileWatcher(); } catch (_) {}
          if (ctx.setTaskState) ctx.setTaskState(false, null);
        }
      } finally {
        if (_averisPreparing === _averisOperation) _averisPreparing = null;
      }
    }
  }
}`);
  return source.slice(0, begin) + launch + source.slice(end);
}
function patchSafetyIpc(source) {
  if (source.includes('/* averis-safety-ipc-v1 */')) return source;
  return replace(source, '  taskService.init(ctx);', "  taskService.init(ctx);\n  require('../services/task-safety').register(ctx, taskService); /* averis-safety-ipc-v1 */");
}
function patchSafetyPreload(source) {
  source = source.replace(/\r\n/g, '\n');
  if (source.includes('/* averis-safety-preload-v6 */')) return source;
  const revisionAnchor = "  averisRestoreRevision: (projectPath, id) => ipcRenderer.invoke('averis-restore-revision', { projectPath, id }),";
  const revisionApi = "  averisCreateRevision: (projectPath, reason) => ipcRenderer.invoke('averis-create-revision', { projectPath, reason }),";
  const importApi = "  averisImportPaperSource: (projectPath) => ipcRenderer.invoke('averis-import-paper-source', { projectPath }),";
  if (source.includes('/* averis-safety-preload-v5 */')) {
    if (!source.includes('averisImportPaperSource:')) source=replace(source,revisionApi,revisionApi+'\n'+importApi);
    return source.replace('/* averis-safety-preload-v5 */','/* averis-safety-preload-v6 */');
  }
  if (source.includes('/* averis-safety-preload-v4 */')) {
    if (!source.includes('averisCreateRevision:')) source=replace(source,revisionAnchor,revisionAnchor+'\\n'+revisionApi);
    if (!source.includes('averisImportPaperSource:')) source=replace(source,revisionApi,revisionApi+'\n'+importApi);
    return source.replace('/* averis-safety-preload-v4 */','/* averis-safety-preload-v6 */');
  }
  if (source.includes('/* averis-safety-preload-v3 */')) {
    source = replace(source, '/* averis-safety-preload-v3 */', '/* averis-safety-preload-v4 */');
  } else {
    if (source.includes('/* averis-safety-preload-v2 */')) {
      source = replace(source, '/* averis-safety-preload-v2 */', "/* averis-safety-preload-v3 */\n  setChatDirty: (v) => ipcRenderer.send('app-set-chat-dirty', !!v),");
    } else {
      if (source.includes('/* averis-safety-preload-v1 */')) {
        source = replace(source, "  averisSaveChat: (projectPath, messages) => ipcRenderer.invoke('averis-save-chat', { projectPath, messages }),",
          "  averisSaveChat: (projectPath, messages, mode) => ipcRenderer.invoke('averis-save-chat', { projectPath, messages, mode }),")
          .replace('/* averis-safety-preload-v1 */', '/* averis-safety-preload-v2 */');
      }
      if (!source.includes('/* averis-safety-preload-v2 */')) {
        source = replace(source, "  getTaskState: () => ipcRenderer.invoke('get-task-state'),", "  getTaskState: () => ipcRenderer.invoke('get-task-state'),\n  /* averis-safety-preload-v2 */\n  averisSaveChat: (projectPath, messages, mode) => ipcRenderer.invoke('averis-save-chat', { projectPath, messages, mode }),\n  averisLoadChat: (projectPath) => ipcRenderer.invoke('averis-load-chat', { projectPath }),\n  averisListRevisions: (projectPath) => ipcRenderer.invoke('averis-list-revisions', { projectPath }),\n  averisRevisionDiff: (projectPath, id) => ipcRenderer.invoke('averis-revision-diff', { projectPath, id }),\n  averisRestoreRevision: (projectPath, id) => ipcRenderer.invoke('averis-restore-revision', { projectPath, id }),");
      }
      source = replace(source, '/* averis-safety-preload-v2 */', "/* averis-safety-preload-v3 */\n  setChatDirty: (v) => ipcRenderer.send('app-set-chat-dirty', !!v),");
    }
  }
  const baseAnchor = "  getTaskState: () => ipcRenderer.invoke('get-task-state'),";
  const revisionBaseApis = [
    ["averisLoadChat:", "  averisLoadChat: (projectPath) => ipcRenderer.invoke('averis-load-chat', { projectPath }),"],
    ["averisListRevisions:", "  averisListRevisions: (projectPath) => ipcRenderer.invoke('averis-list-revisions', { projectPath }),"],
    ["averisRevisionDiff:", "  averisRevisionDiff: (projectPath, id) => ipcRenderer.invoke('averis-revision-diff', { projectPath, id }),"],
    ["averisRestoreRevision:", "  averisRestoreRevision: (projectPath, id) => ipcRenderer.invoke('averis-restore-revision', { projectPath, id }),"]
  ];
  for (const [marker, api] of revisionBaseApis) if (!source.includes(marker)) source = replace(source, baseAnchor, baseAnchor + '\n' + api);
  source = replace(source,
    "  averisSaveChat: (projectPath, messages, mode) => ipcRenderer.invoke('averis-save-chat', { projectPath, messages, mode }),",
    "  averisSaveChat: (projectPath, messages, mode, revision) => ipcRenderer.invoke('averis-save-chat', { projectPath, messages, mode, revision }),\n  averisSaveChatSync: (projectPath, messages, mode, revision) => ipcRenderer.sendSync('averis-save-chat-sync', { projectPath, messages, mode, revision }),");
  source = source.replace('/* averis-safety-preload-v3 */', '/* averis-safety-preload-v4 */');
  if (!source.includes('averisCreateRevision:')) source = replace(source, revisionAnchor, revisionAnchor + '\n' + revisionApi);
  if (!source.includes('averisImportPaperSource:')) source=replace(source,revisionApi,revisionApi+'\n'+importApi);
  return source.replace('/* averis-safety-preload-v4 */','/* averis-safety-preload-v6 */');
}
function patchSafetySystem(source) {
  source = source.replace(/\r\n/g, '\n');
  if (source.includes('/* averis-chat-dirty-ipc-v1 */')) return source;
  return replace(source, "  ipcMain.on('app-set-paper-dirty', (event, v) => {\n    try { ctx.setPaperDirty(!!v); } catch {}\n  });",
    "  ipcMain.on('app-set-paper-dirty', (event, v) => {\n    try { ctx.setPaperDirty(!!v); } catch {}\n  });\n\n  /* averis-chat-dirty-ipc-v1 */\n  ipcMain.on('app-set-chat-dirty', (event, v) => {\n    try { ctx.setChatDirty(!!v); } catch {}\n  });");
}
function patchSafetyBootstrap(source) {
  source = source.replace(/\r\n/g, '\n');
  if (source.includes('/* averis-close-chat-v4 */')) return source;
  if (!source.includes('/* averis-close-chat-v2 */')) {
    if (!source.includes('/* averis-close-chat-v1 */')) {
      source = replace(source, "    paperDirty: false,\n    setPaperDirty: (v) => { ctx.paperDirty = !!v; },\n    hasPaperDirty: () => !!ctx.paperDirty,",
        "    paperDirty: false,\n    setPaperDirty: (v) => { ctx.paperDirty = !!v; },\n    hasPaperDirty: () => !!ctx.paperDirty,\n    chatDirty: false, /* averis-close-chat-v1 */\n    setChatDirty: (v) => { ctx.chatDirty = !!v; },\n    hasChatDirty: () => !!ctx.chatDirty,");
      source = replace(source,
        "      // 内容预览有未保存修改：阻止关闭，交由渲染进程确认是否保存\n      if (ctx.hasPaperDirty()) {",
        "      // 对话或内容预览有未保存修改：阻止关闭，交由渲染进程刷新后再退出\n      if (ctx.hasPaperDirty() || ctx.hasChatDirty()) {");
    }
    source = replace(source,
      "      // 对话或内容预览有未保存修改：阻止关闭，交由渲染进程刷新后再退出\n      if (ctx.hasPaperDirty() || ctx.hasChatDirty()) {\n        event.preventDefault();\n        if (mainWindow && !mainWindow.isDestroyed()) {\n          mainWindow.webContents.send('app-close-request', {});\n        }\n        return;\n      }\n      cleanupUncommitted(rootDir, db, workspace.getWorkspaceRoots());",
      "      // 脏状态 IPC 可能晚于 close 事件；必须收到渲染层保存确认后才允许退出。\n      /* averis-close-chat-v2 */\n      event.preventDefault();\n      if (mainWindow && !mainWindow.isDestroyed()) {\n        mainWindow.webContents.send('app-close-request', {});\n      }");
  }
  // before-quit remains cancelable. Destructive cleanup belongs to will-quit,
  // which Electron emits only after every window has actually closed.
  const beforeStart = source.indexOf("  app.on('before-quit'");
  const beforeEnd = source.indexOf("  app.on('window-all-closed'", beforeStart);
  if (beforeStart < 0 || beforeEnd < 0) throw new Error('缺少退出事件边界');
  const beforeBlock = source.slice(beforeStart, beforeEnd);
  const debugLine = beforeBlock.includes('[ExitDBG] before-quit')
    ? "    try { console.log('[ExitDBG] before-quit'); } catch (_) {}\n" : '';
  const debugComment = beforeBlock.includes('/* _averisExitDbg */') ? ' /* _averisExitDbg */' : '';
  source = source.slice(0, beforeStart) +
    "  app.on('before-quit', () => {\n" + debugLine + '  });' + debugComment + '\n' +
    "  app.on('will-quit', () => {\n" +
    "    /* averis-close-chat-v4 */\n" +
    "    try { cleanupUncommitted(rootDir, db, workspace.getWorkspaceRoots()); } catch (_) {}\n" +
    "    cleanupOnExit();\n" +
    "  });\n" + source.slice(beforeEnd);
  const oldWindowCleanup = "    try { authService.recordAppClose?.(); } catch {}\n    cleanupOnExit();\n    app.quit();";
  if (source.includes(oldWindowCleanup)) {
    source = replace(source, oldWindowCleanup,
      "    try { authService.recordAppClose?.(); } catch {}\n    /* averis-close-chat-v3 */\n    app.quit();");
  } else if (!source.includes('/* averis-close-chat-v3 */')) {
    throw new Error('缺少最后窗口退出清理锚点');
  }
  return source;
}
module.exports = { patchTaskSafety, patchSafetyIpc, patchSafetyPreload, patchSafetySystem, patchSafetyBootstrap };
