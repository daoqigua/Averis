'use strict';
const fs = require('node:fs');
const path = require('node:path');

// Main-process adapter. Snapshot bytes stay outside the model's project directory.
function storeDir() {
  return path.join(require('electron').app.getPath('userData'), 'averis-revisions');
}
function projectRoot(projectPath) {
  if (typeof projectPath !== 'string' || !path.isAbsolute(projectPath)) throw new Error('请选择真实项目目录');
  if (!require('./file').isPathSafe(projectPath)) throw new Error('项目路径不在允许范围内');
  if (!fs.statSync(projectPath).isDirectory()) throw new Error('项目目录不存在');
  if (!['题目', '求解', '论文'].some(name => fs.existsSync(path.join(projectPath, name)))) throw new Error('目标不是可识别的任务项目');
  return projectPath;
}
function beforeTask(opts) {
  if (opts.modifyMode !== true && !(opts.apiConfig && opts.apiConfig.resumeExisting === true)) return null;
  return require('./task-revisions').createRevision(projectRoot(opts.projectPath), storeDir(), {
    reason: opts.modifyMode === true ? '修改前自动备份' : '继续求解前自动备份'
  });
}
function register(ctx, taskService) {
  const { ipcMain, dialog } = require('electron');
  const revisions = require('./task-revisions');
  const chatRevisions = new Map();
  function idle() {
    const s = taskService.getState();
    if (s.isRunning || s.settling) throw new Error('请等待当前任务收尾后操作项目版本');
  }
  function handle(name, fn) {
    ipcMain.handle(name, async (event, opts = {}) => {
      try { return await fn(opts); }
      catch (e) { return { success: false, error: e.message || String(e) }; }
    });
  }
  function saveChat(opts) {
    const root = projectRoot(opts.projectPath);
    const revision = opts.revision;
    if (revision != null && (!Number.isSafeInteger(revision) || revision < 0)) throw new Error('对话保存版本无效');
    const previous = chatRevisions.get(root);
    // A durable boundary write may overtake an older async autosave. Never let
    // that stale IPC payload replace the newer snapshot after it reaches main.
    if (Number.isSafeInteger(revision) && Number.isSafeInteger(previous) && revision < previous) {
      return { success: true, skipped: true };
    }
    const result = require('./task-chat').save(root, opts.messages, opts.mode);
    if (result && result.success && Number.isSafeInteger(revision)) chatRevisions.set(root, revision);
    return result;
  }
  handle('averis-save-chat', opts => saveChat(opts));
  ipcMain.on('averis-save-chat-sync', (event, opts = {}) => {
    try { event.returnValue = saveChat(opts); }
    catch (e) { event.returnValue = { success: false, error: e.message || String(e) }; }
  });
  handle('averis-load-chat', opts => require('./task-chat').load(projectRoot(opts.projectPath)));
  handle('averis-list-revisions', opts => {
    idle();
    return { success: true, revisions: revisions.listRevisions(projectRoot(opts.projectPath), storeDir()) };
  });
  handle('averis-create-revision', opts => {
    idle();
    const reason = typeof opts.reason === 'string' && opts.reason.trim() ? opts.reason.trim().slice(0, 240) : '手动编辑论文前自动快照';
    const revision = revisions.createRevision(projectRoot(opts.projectPath), storeDir(), { reason });
    return { success: true, revision };
  });
  handle('averis-import-paper-source', async opts => {
    idle();
    const root = projectRoot(opts.projectPath);
    const selected = await dialog.showOpenDialog({
      title:'选择论文 LaTeX 源文件', properties:['openFile'],
      filters:[{name:'LaTeX 源文件',extensions:['tex']}]
    });
    if (selected.canceled || !selected.filePaths?.length) return { success:false, cancelled:true };
    idle();
    const source = path.resolve(selected.filePaths[0]);
    if (path.extname(source).toLowerCase() !== '.tex') throw new Error('只能导入 .tex LaTeX 源文件');
    const sourceStat = fs.lstatSync(source);
    if (sourceStat.isSymbolicLink() || !sourceStat.isFile()) throw new Error('源文件必须是普通文件');
    const MAX_SOURCE = 16 * 1024 * 1024;
    if (sourceStat.size <= 0 || sourceStat.size > MAX_SOURCE) throw new Error('LaTeX 源文件需大于 0 且不超过 16 MB');
    const paperDir = path.join(root,'论文');
    const revision = revisions.createRevision(root,storeDir(),{reason:'导入 LaTeX 源文件前自动快照'});
    try {
      if (!fs.existsSync(paperDir)) fs.mkdirSync(paperDir);
      const dirStat=fs.lstatSync(paperDir);
      if(dirStat.isSymbolicLink()||!dirStat.isDirectory())throw new Error('论文目录不是普通目录');
      const target=path.join(paperDir,path.basename(source));
      if(fs.existsSync(target))throw new Error('论文目录中已有同名文件；未覆盖原文件');
      const crypto=require('node:crypto');
      const digest=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
      const sourceHash=digest(source),before=fs.lstatSync(source);
      if(before.size!==sourceStat.size||before.mtimeMs!==sourceStat.mtimeMs)throw new Error('源文件在导入前发生变化');
      fs.copyFileSync(source,target,fs.constants.COPYFILE_EXCL);
      const copied=fs.lstatSync(target),copiedHash=digest(target),afterSource=fs.lstatSync(source);
      if(copied.isSymbolicLink()||!copied.isFile()||copiedHash!==sourceHash||afterSource.size!==sourceStat.size||afterSource.mtimeMs!==sourceStat.mtimeMs){
        try{const current=fs.lstatSync(target);if(current.dev===copied.dev&&current.ino===copied.ino&&digest(target)===copiedHash)fs.unlinkSync(target);}catch(_){}
        throw new Error('导入后校验失败，源文件未通过验证');
      }
      return {success:true,relativePath:'论文/'+path.basename(source),path:target,revision};
    }catch(error){throw new Error('导入 LaTeX 源文件失败：'+error.message+'；已创建恢复快照 '+revision.id);}
  });
  handle('averis-revision-diff', opts => {
    idle();
    return { success: true, changes: revisions.diffRevision(projectRoot(opts.projectPath), storeDir(), opts.id) };
  });
  handle('averis-restore-revision', async opts => {
    idle();
    const root = projectRoot(opts.projectPath);
    const diff = revisions.diffRevision(root, storeDir(), opts.id);
    const answer = await dialog.showMessageBox({
      type: 'warning', title: '恢复项目版本',
      message: '恢复此版本会改变当前项目文件，是否继续？',
      detail: root + '\n将撤销新增 ' + diff.added.length + ' 项、还原修改 ' + diff.modified.length + ' 项、找回删除 ' + diff.deleted.length + ' 项。\n恢复前会自动保存当前版本，任务运行中不能恢复。\n\n恢复期间请关闭其他编辑器、同步工具和写入进程，避免外部改写。文件系统恢复不是事务级保证；检测到并发变化时可能拒绝恢复或无法安全回滚。即使回滚失败，也会保留已创建的恢复前安全版本，请根据错误信息核对。',
      buttons: ['取消', '保存当前版本并恢复'], defaultId: 0, cancelId: 0, noLink: true
    });
    if (answer.response !== 1) return { success: false, cancelled: true };
    idle(); // A task might have started while the native confirmation was open.
    return { success: true, ...revisions.restoreRevision(projectRoot(root), storeDir(), opts.id) };
  });
}
module.exports = { beforeTask, register };
