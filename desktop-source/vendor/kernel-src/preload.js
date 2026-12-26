const { clipboard, contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  // ── 文件路径 ──
  getFilePath: (file) => {
    try { return webUtils.getPathForFile(file); }
    catch { return null; }
  },

  // ── 应用版本号（单一来源：package.json）──
  getAppVersion: () => {
    try { return require('./package.json').version || ''; } catch { return ''; }
  },

  // ── 文件对话框 ──
  openFileDialog: (options) => ipcRenderer.invoke('open-file-dialog', options),
  openFolderDialog: (options) => ipcRenderer.invoke('open-folder-dialog', options),
  copyText: (text) => { try { clipboard.writeText(String(text == null ? '' : text)); return true; } catch { return false; } },

  // ── 文件操作 ──
  prepareWorkspace: (options) => ipcRenderer.invoke('prepare-workspace', options),
  copyFileToProject: (filePath, targetDir) =>
    ipcRenderer.invoke('copy-file-to-project', { filePath, targetDir }),
  copyFolderToProject: (folderPath, targetDir) =>
    ipcRenderer.invoke('copy-folder-to-project', { folderPath, targetDir }),
  removeProjectFile: (filePath, targetDir) =>
    ipcRenderer.invoke('remove-project-file', { filePath, targetDir }),
  writeTask: (task) => ipcRenderer.invoke('write-task', task),

  // ── 目录树 ──
  readDirectoryTree: (dirPath, maxDepth, options) =>
    ipcRenderer.invoke('read-directory-tree', { dirPath, maxDepth, options }),
  readFileContent: (filePath, options) => ipcRenderer.invoke('read-file-content', filePath, options),
  readFileBase64: (filePath) => ipcRenderer.invoke('read-file-base64', filePath),
  writeFileContent: (filePath, content, options) => ipcRenderer.invoke('write-file-content', filePath, content, options),
  writeFileBase64: (filePath, base64, options) => ipcRenderer.invoke('write-file-base64', filePath, base64, options),
  listDirFiles: (dirPath) => ipcRenderer.invoke('list-dir-files', dirPath),
  saveFileDialog: (defaultName) => ipcRenderer.invoke('save-file-dialog', defaultName),
  saveTextDialog: (opts) => ipcRenderer.invoke('save-text-dialog', opts),
  saveBinaryDialog: (opts) => ipcRenderer.invoke('save-binary-dialog', opts),
  copyFileToPath: (src, dest) => ipcRenderer.invoke('copy-file-to-path', src, dest),
  copyFolderToDir: (folderPath, destDir) =>
    ipcRenderer.invoke('copy-folder-to-dir', { folderPath, destDir }),
  downloadFile: (src, fileName) => ipcRenderer.invoke('download-file', { src, fileName }),
  downloadProject: (projectPath) => ipcRenderer.invoke('download-project', { projectPath }),
  downloadRuleFolder: (dirPath) => ipcRenderer.invoke('download-rule-folder', { dirPath }),
  checkPdfValid: (filePath) => ipcRenderer.invoke('check-pdf-valid', filePath),
  listWorkspaceTasks: () => ipcRenderer.invoke('list-workspace-tasks'),
  scanOutputFiles: (dirPath, sinceMs) => ipcRenderer.invoke('scan-output-files', { dirPath, sinceMs }),
  createFolder: (dirPath) => ipcRenderer.invoke('create-folder', dirPath),
  deletePath: (targetPath) => ipcRenderer.invoke('delete-path', targetPath),
  renamePath: (oldPath, newPath) => ipcRenderer.invoke('rename-path', { oldPath, newPath }),
  updateWsState: (updates, targetPath) => ipcRenderer.invoke('update-ws-state', updates, targetPath),
  pathExists: (p) => ipcRenderer.invoke('path-exists', p),
  importWallpaper: (src) => ipcRenderer.invoke('import-wallpaper', src),
  getWsState: () => ipcRenderer.invoke('get-ws-state'),
  readWsStateByPath: (projectPath) => ipcRenderer.invoke('read-ws-state-by-path', projectPath),
  // 记忆独立：渲染层切换 solve/modify 模式时调用，设置工作区状态文件归属
  setWsMode: (mode) => ipcRenderer.invoke('set-ws-mode', mode),
  directCompile: (texPath, workDir, singlePass, engine) => ipcRenderer.invoke('direct-compile', { texPath, workDir, singlePass, engine }),
  findTexFile: (projectPath) => ipcRenderer.invoke('find-tex-file', projectPath),

  // ── 系统操作 ──
  openInFinder: (dirPath) => ipcRenderer.invoke('open-in-finder', dirPath),

  // ── 模板/规则库管理（模板=组合：主名+求解规则+论文规则）──
  listTemplates: () => ipcRenderer.invoke('list-templates'),
  getTemplateDescription: (name) => ipcRenderer.invoke('get-template-description', name),
  getTemplateDetails: (name) => ipcRenderer.invoke('get-template-details', name),
  listSolveSchemes: () => ipcRenderer.invoke('list-solve-schemes'),
  seedSolveFromBuiltin: (destDir) => ipcRenderer.invoke('seed-solve-from-builtin', { destDir }),
  listPaperFormats: () => ipcRenderer.invoke('list-paper-formats'),
  getPaperComposition: (paperFormat) => ipcRenderer.invoke('get-paper-composition', { paperFormat }),
  testCompileTemplate: (payload) => ipcRenderer.invoke('test-compile-template', payload),
  downloadTemplateZip: (payload) => ipcRenderer.invoke('download-template-zip', payload),
  listPaperSections: () => ipcRenderer.invoke('list-paper-sections'),
  savePaperTemplate: (name, sections, main) => ipcRenderer.invoke('save-paper-template', { name, sections, main }),
  readContentEntry: (key, variant) => ipcRenderer.invoke('read-content-entry', { key, variant }),
  readContentFile: (key, variant, name) => ipcRenderer.invoke('read-content-file', { key, variant, name }),
  readPaperFile: (relPath) => ipcRenderer.invoke('read-paper-file', { relPath }),
  savePaperFile: (relPath, content) => ipcRenderer.invoke('save-paper-file', { relPath, content }),
  saveContentEntry: (key, variant, content) => ipcRenderer.invoke('save-content-entry', { key, variant, content }),
  createPaperSection: (title) => ipcRenderer.invoke('create-paper-section', { title }),
  savePaperBlock: (parentPath, blockName, content, withSubs) => ipcRenderer.invoke('save-paper-block', { parentPath, blockName, content, withSubs }),
  deleteContentEntry: (key, variant) => ipcRenderer.invoke('delete-content-entry', { key, variant }),
  deletePaperSection: (key) => ipcRenderer.invoke('delete-paper-section', { key }),
  deletePaperNode: (relPath) => ipcRenderer.invoke('delete-paper-node', { relPath }),
  renamePaperSection: (key, newKey) => ipcRenderer.invoke('rename-paper-section', { key, newKey }),
  renamePaperNode: (relPath, newName) => ipcRenderer.invoke('rename-paper-node', { relPath, newName }),
  saveTemplate: (tpl) => ipcRenderer.invoke('save-template', tpl),
  deleteTemplate: (name) => ipcRenderer.invoke('delete-template', { name }),
  getRulesLibraryDir: () => ipcRenderer.invoke('get-rules-library-dir'),
  setTemplateConfig: (cfg) => ipcRenderer.invoke('set-template-config', cfg),
  // 兼容旧名
  switchProject: (projectPath) => ipcRenderer.invoke('switch-project', { projectPath }),
  setWorkspaceOverride: (wsPath) => ipcRenderer.invoke('set-workspace-override', wsPath),
  clearWorkspaceOverride: () => ipcRenderer.invoke('clear-workspace-override'),

  // ── 问题目录检测 ──
  checkEnvironment: () => ipcRenderer.invoke('check-environment'),
  // 只读诊断：启动健康快照 + 按需规则库完整性校验（不改变任何主流程）
  getHealthSnapshot: () => ipcRenderer.invoke('health-snapshot'),
  verifyRulesLibrary: () => ipcRenderer.invoke('rules-verify'),
	  testApi: (baseURL, apiKey) => ipcRenderer.invoke('test-api', { baseURL, apiKey }),
  queryProviderBalance: (baseURL, apiKey) => ipcRenderer.invoke('query-provider-balance', { baseURL, apiKey }),
  exportDiagnosticsLog: () => ipcRenderer.invoke('export-diagnostics-log'),

  // ── 软件授权 ──
  getMachineCode: () => ipcRenderer.invoke('get-machine-code'),
  reportUsage: (data) => ipcRenderer.invoke('report-usage', data),
  reportTaskLog: (data) => ipcRenderer.invoke('report-task-log', data),
  getBackendUrl: () => ipcRenderer.invoke('get-backend-url'),
  fetchAnnouncements: () => ipcRenderer.invoke('fetch-announcements'),
  markAnnouncementRead: (announcementId) => ipcRenderer.invoke('mark-announcement-read', announcementId),
  markAnnouncementDismissed: (announcementId) => ipcRenderer.invoke('mark-announcement-dismissed', announcementId),
  fetchAvatars: () => ipcRenderer.invoke('fetch-avatars'),
  checkConnection: () => ipcRenderer.invoke('check-connection'),
  reportEvent: (type, data) => ipcRenderer.invoke('report-event', { type, data }),
  checkActivation: () => ipcRenderer.invoke('check-activation'),
  getLicenseStatus: () => ipcRenderer.invoke('get-license-status'),

  // 用户账户（浏览器 OAuth 登录 / 个人中心）
  openOAuthLogin: () => ipcRenderer.invoke('oauth-login-start'),
  restoreUserSession: (token) => ipcRenderer.invoke('restore-user-session', token),
  getUserProfile: () => ipcRenderer.invoke('user-me'),
  logoutUser: () => ipcRenderer.invoke('user-logout'),
  checkForUpdate: () => ipcRenderer.invoke('check-for-update'),
  applyUpdate: () => ipcRenderer.invoke('apply-update'),
  applyLocalPatch: (filePath) => ipcRenderer.invoke('apply-local-patch', { filePath }),
  getUpdateState: () => ipcRenderer.invoke('get-update-state'),
  onUpdateAvailable: (callback) => {
    if (window._parseUpdateHandler) ipcRenderer.removeListener('update-available', window._parseUpdateHandler);
    window._parseUpdateHandler = (event, data) => callback(data);
    ipcRenderer.on('update-available', window._parseUpdateHandler);
  },

  // Session Token 模式（支持 userToken 账号登录制）
  requestSession: (inviteCodeOrToken, isUserToken) => ipcRenderer.invoke('request-session', isUserToken ? { userToken: inviteCodeOrToken } : { inviteCode: inviteCodeOrToken }),
  redeemCode: (code) => ipcRenderer.invoke('redeem-code', { code }),
  refreshLicense: () => ipcRenderer.invoke('refresh-license'),
  verifyBeforeTask: () => ipcRenderer.invoke('verify-before-task'),
  startTaskVerify: () => ipcRenderer.invoke('start-task-verify'),
  stopTaskVerify: () => ipcRenderer.invoke('stop-task-verify'),
  onAuthStateChanged: (callback) => {
    ipcRenderer.on('auth-state-changed', (event, data) => callback(data));
  },
  onTaskLicenseExpired: (callback) => {
    window._parseTaskLicenseHandlers = window._parseTaskLicenseHandlers || [];
    window._parseTaskLicenseHandlers.push(function(data) { callback(data); });
    if (!window._parseTaskLicenseMulticast) {
      window._parseTaskLicenseMulticast = function(event, data) {
        window._parseTaskLicenseHandlers.forEach(function(h) { try { h(data); } catch (e) { console.error('[preload] task-license-expired handler error:', e); } });
      };
      ipcRenderer.on('task-license-expired', window._parseTaskLicenseMulticast);
    }
  },

  // ── 任务控制（支持自定义 API 配置）──
  launchTask: (projectPath, apiConfig, prompt, modifyMode) => {
    // 根治「界面已登录、启动任务却说未登录」：渲染层把 localStorage 的登录 token 一并传给主进程，
    //   主进程 launch-task 门槛据此自愈登录态（渲染层与主进程登录存储本就可能漂移，见 services/user.js）。
    let _tok = '';
    try { const _raw = localStorage.getItem('parse-user-session'); if (_raw) { const _d = JSON.parse(_raw); _tok = (_d && _d.token) || ''; } } catch (e) {}
    return ipcRenderer.invoke('launch-task', { projectPath, apiConfig, prompt, modifyMode, userToken: _tok });
  },
  abortTask: () => ipcRenderer.invoke('abort-task'),
  getTaskState: () => ipcRenderer.invoke('get-task-state'),
  resetSolvePaper: () => ipcRenderer.invoke('reset-solve-paper'),
  requestCompact: (mode) => ipcRenderer.invoke('request-compact', { mode: mode || 'solve' }),
  injectTeamInfo: (info) => ipcRenderer.invoke('inject-team-info', info),

  // ── 复原 ──
  saveHistoryEntry: (entry) => ipcRenderer.invoke('save-history-entry', entry),
  clearHistory: () => ipcRenderer.invoke('clear-history'),
  scanWorkspaceProjects: () => ipcRenderer.invoke('scan-workspace-projects'),
  deleteWorkspaceProject: (name, projectPath) => ipcRenderer.invoke('delete-workspace-project', { name, projectPath: projectPath || '' }),
  deleteTempWorkspace: (force) => ipcRenderer.invoke('delete-temp-workspace', { force: !!force }),
  recordUsage: (entry) => ipcRenderer.invoke('record-usage', entry),
  getUsageStats: () => ipcRenderer.invoke('get-usage-stats'),
  getHourlyStats: () => ipcRenderer.invoke('get-hourly-stats'),
  getBillingSummary: () => ipcRenderer.invoke('get-billing-summary'),
  sendNotification: (title, body) =>
    ipcRenderer.invoke('send-notification', { title, body }),

  // ── 数据库设置同步 ──
  dbGetSettings: () => ipcRenderer.invoke('db-get-settings'),
  dbSaveSettings: (settings) => ipcRenderer.invoke('db-save-settings', settings),
  getSolveOutputConfig: () => ipcRenderer.invoke('get-solve-output-config'),
  setSolveOutputRoot: (rootPath) => ipcRenderer.invoke('set-solve-output-root', rootPath),
  resetSolveOutputRoot: () => ipcRenderer.invoke('reset-solve-output-root'),
  setTitleBarOverlay: (opts) => ipcRenderer.invoke('set-titlebar-overlay', opts),
  forceCloseApp: () => ipcRenderer.invoke('force-close-app'),

  // ── 外部链接 ──
  openExternal: (url) => ipcRenderer.invoke('open-external', url),

  // ── AI LaTeX 分析（流式）──
  startAiAnalyze: (prompt, apiBase, apiKey, apiModel) =>
    ipcRenderer.send('ai-analyze-latex', { prompt, apiBase, apiKey, apiModel }),
  abortAiFix: () => ipcRenderer.send('abort-ai-fix'),
  onAiFixChunk: (callback) => {
    if (window._aiFixChunkHandler) ipcRenderer.removeListener('ai-fix-chunk', window._aiFixChunkHandler);
    window._aiFixChunkHandler = (event, data) => callback(data);
    ipcRenderer.on('ai-fix-chunk', window._aiFixChunkHandler);
  },
  onAiFixDone: (callback) => {
    if (window._aiFixDoneHandler) ipcRenderer.removeListener('ai-fix-done', window._aiFixDoneHandler);
    window._aiFixDoneHandler = (event, data) => callback(data);
    ipcRenderer.on('ai-fix-done', window._aiFixDoneHandler);
  },

  // ── LaTeX 环境 ──
  latexDetectSystem: () => ipcRenderer.invoke('latex-detect-system'),
  pythonDetectSystem: () => ipcRenderer.invoke('python-detect-system'),
  codeRun: (opts) => ipcRenderer.invoke('code-run', opts),
  codeStop: (id) => ipcRenderer.invoke('code-stop', { id }),
  onCodeRunOutput: (callback) => {
    if (window._parseCodeOutputHandler) {
      ipcRenderer.removeListener('code-run-output', window._parseCodeOutputHandler);
    }
    window._parseCodeOutputHandler = (event, data) => callback(data);
    ipcRenderer.on('code-run-output', window._parseCodeOutputHandler);
  },

  // ── 事件监听（统一 agent-event 通道）──
  averisWorkbench: (action, payload) => ipcRenderer.invoke('averis-workbench', action, payload),
  onAgentEvent: (callback) => {
    // 移除旧监听后重新绑定，防止重复
    if (window._parseAgentHandler) {
      ipcRenderer.removeListener('agent-event', window._parseAgentHandler);
    }
    window._parseAgentHandler = (event, data) => callback(data);
    ipcRenderer.on('agent-event', window._parseAgentHandler);
  },

  onAppCloseBlocked: (callback) => {
    if (window._parseCloseHandler) {
      ipcRenderer.removeListener('app-close-blocked', window._parseCloseHandler);
    }
    window._parseCloseHandler = (event, data) => callback(data);
    ipcRenderer.on('app-close-blocked', window._parseCloseHandler);
  },

  // 内容预览（模板&规范编辑）未保存状态：主进程据此拦截「直接退出主界面」
  setPaperDirty: (v) => ipcRenderer.send('app-set-paper-dirty', !!v),
  onAppCloseRequest: (callback) => {
    if (window._parseCloseRequestHandler) {
      ipcRenderer.removeListener('app-close-request', window._parseCloseRequestHandler);
    }
    window._parseCloseRequestHandler = (event, data) => callback(data);
    ipcRenderer.on('app-close-request', window._parseCloseRequestHandler);
  },

  onVersionOutdated: (callback) => {
    if (window._parseVersionHandler) {
      ipcRenderer.removeListener('version-outdated', window._parseVersionHandler);
    }
    window._parseVersionHandler = (event, data) => callback(data);
    ipcRenderer.on('version-outdated', window._parseVersionHandler);
  },

  // ── 写作面板（LaTeX Editor）──
  writeListProjects: () => ipcRenderer.invoke('write-list-projects'),
  writeCreateProject: (projectName) => ipcRenderer.invoke('write-create-project', { projectName }),
  writeUnzipProject: (projectName) => ipcRenderer.invoke('write-unzip-project', { projectName }),
  writeGetFileTree: (projectPath) => ipcRenderer.invoke('write-get-file-tree', { projectPath }),
  flowchartsGetDir: () => ipcRenderer.invoke('flowcharts-get-dir'),
  writeSyncFromTask: (taskPath, projectName) => ipcRenderer.invoke('write-sync-from-task', { taskPath, projectName }),
  writeOpenPdfWindow: (pdfPath) => ipcRenderer.invoke('write-open-pdf-window', pdfPath),
  writeExportWord: (projectPath) => ipcRenderer.invoke('write-export-word', projectPath),
  onWordExportLog: (callback) => {
    if (window._parseWordExportHandler) {
      ipcRenderer.removeListener('word-export-log', window._parseWordExportHandler);
    }
    window._parseWordExportHandler = (event, data) => callback(data);
    ipcRenderer.on('word-export-log', window._parseWordExportHandler);
  },

  // ── 局域网协作 ──
  collabHostStart: (opts) => ipcRenderer.invoke('collab-host-start', opts),
  collabHostStop: () => ipcRenderer.invoke('collab-host-stop'),
  collabJoin: (opts) => ipcRenderer.invoke('collab-join', opts),
  collabLeave: () => ipcRenderer.invoke('collab-leave'),
  collabScan: () => ipcRenderer.invoke('collab-scan'),
  collabState: () => ipcRenderer.invoke('collab-state'),
  collabReadFile: (filePath) => ipcRenderer.invoke('collab-read-file', filePath),
  collabWriteFile: (filePath, content, binary) => ipcRenderer.invoke('collab-write-file', { filePath, content, binary }),
  collabFlush: (filePath, content, binary) => ipcRenderer.invoke('collab-flush', { filePath, content, binary }),
  collabSendEdit: (filePath, content, binary) => ipcRenderer.invoke('collab-send-edit', { filePath, content, binary }),
  collabSendCursor: (filePath, cursor) => ipcRenderer.invoke('collab-send-cursor', { filePath, cursor }),
  collabSendView: (filePath) => ipcRenderer.invoke('collab-send-view', filePath),
  collabGetFileTree: (projectPath) => ipcRenderer.invoke('collab-get-file-tree', projectPath),
  collabRequestLock: (filePath) => ipcRenderer.invoke('collab-request-lock', filePath),
  collabReleaseLock: (filePath) => ipcRenderer.invoke('collab-release-lock', filePath),
  collabCompileRequest: (projectPath) => ipcRenderer.invoke('collab-compile-request', projectPath),
  collabCompileVote: (voteId, agree) => ipcRenderer.invoke('collab-compile-vote', { voteId, agree }),
  collabCompileCancel: (voteId) => ipcRenderer.invoke('collab-compile-cancel', voteId),
  collabCompileAbort: (voteId) => ipcRenderer.invoke('collab-compile-abort', voteId),
  collabUploadShared: (filePath, name) => ipcRenderer.invoke('collab-upload-shared', { filePath, name }),
  collabDeleteShared: (name) => ipcRenderer.invoke('collab-delete-shared', { name }),
  collabDeviceName: () => ipcRenderer.invoke('collab-device-name'),
  collabWifiInfo: () => ipcRenderer.invoke('collab-wifi-info'),
  collabTmpPdf: () => ipcRenderer.invoke('collab-tmp-pdf'),
  collabKickMember: (n) => ipcRenderer.invoke('collab-kick-member', n),
  collabListShared: () => ipcRenderer.invoke('collab-list-shared'),
  onCollabEvent: (callback) => {
    if (window._parseCollabHandler) ipcRenderer.removeListener('collab-event', window._parseCollabHandler);
    window._parseCollabHandler = (event, data) => callback(data);
    ipcRenderer.on('collab-event', window._parseCollabHandler);
  },

  // ── 扩展系统（Extension）──
  // 基座提供给扩展的 API：扩展 main.js 通过 window.electronAPI 直接调用 fs/ai/workspace 等现有能力
  // 扩展管理 API：
  extensionList: () => ipcRenderer.invoke('extension:list'),
  extensionEnable: (id) => ipcRenderer.invoke('extension:enable', id),
  extensionDisable: (id) => ipcRenderer.invoke('extension:disable', id),
  extensionUninstall: (id) => ipcRenderer.invoke('extension:uninstall', id),
  extensionInstallFromDialog: () => ipcRenderer.invoke('extension:install-from-dialog'),
  extensionOpenUserDir: () => ipcRenderer.invoke('extension:open-user-dir'),
  extensionReload: () => ipcRenderer.invoke('extension:reload'),
  // 扩展安装进度推送（extension:install-progress，由 src/ipc/extension.js 发出）
  onExtensionInstallProgress: (callback) => {
    if (window._parseExtInstallHandler) ipcRenderer.removeListener('extension:install-progress', window._parseExtInstallHandler);
    window._parseExtInstallHandler = (event, data) => callback(data);
    ipcRenderer.on('extension:install-progress', window._parseExtInstallHandler);
  },
});
