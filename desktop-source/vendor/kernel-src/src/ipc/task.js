// parse — 任务控制 IPC 路由
// 任务启动双门槛（串行）：①激活码（taskService.launch 内本地校验）②账号已登录（挂载）
//   已登录的挂载期内不强制联网验证 → 离线也能正常启动/继续任务
const { ipcMain } = require('electron');
const taskService = require('../services/task');
const userService = require('../services/user');
const { normalizeError } = require('../services/task/prompt');

function register(ctx) {
  taskService.init(ctx);
  require('../services/workbench-service').register(ctx,taskService);

  ipcMain.handle('launch-task', async (event, opts = {}) => {
    // 诊断：确认 launch-task 是否到达主进程（定位"任务启动不执行"）
    try { require('../core/logger').log('[Diag] launch-task 到达 | projectPath=' + (opts.projectPath || '') + ' | model=' + ((opts.apiConfig || {}).apiModel || '') + ' | login=' + (userService.getLoginStatus() || {}).loggedIn); } catch {}
    // 简化授权：账号登录不是运行任务的前置门槛 —— 真正的授权由 taskService.launch 内的
    //   verifySessionForOperation（设备授权/激活码，基于缓存+服务器同步）判定，未激活才拦。
    //   不再用登录态硬拦：渲染层与主进程的「已登录」本就可能漂移（见 services/user.js），
    //   硬拦会导致「明明已登录，跑任务却说请登录」（用户反复反馈）。此处只留授权门槛，不挡登录态。
    try {
      if(opts.apiConfig?.useStoredConnection) {
        const connection=require('../services/workbench-service').getPrivateConnection();
        if(!connection)throw Error('本机连接不存在，请重新配置');
        if(opts.apiConfig.connectionRevision!==connection.connectionRevision)throw Error('连接配置在提交期间发生变化，请确认新模型后重新发送；未启动调用');
        const model=opts.apiConfig.apiModel ?? '';
        if(typeof model!=='string'||model.length>200)throw Error('模型 ID 无效');
        opts={...opts,apiConfig:{...opts.apiConfig,...connection,apiModel:model.trim()||connection.apiModel}};
      }
      const r = await taskService.launch(opts);
      try { require('../core/logger').log('[Diag] launch-task 返回 success=' + (r && r.success) + ' | error=' + ((r && r.error) || '')); } catch {}
      return r;
    } catch (e) {
      try { require('../core/logger').log('[Diag] launch-task 异常: ' + (e && e.message || String(e))); } catch {}
      // 用 normalizeError 把原始英文错误翻译成中文，再弹给用户
      return { success: false, error: normalizeError(e) };
    }
  });

  ipcMain.handle('abort-task', async () => {
    return taskService.abort();
  });

  ipcMain.handle('get-task-state', async () => {
    return taskService.getState();
  });

  ipcMain.handle('reset-solve-paper', async () => {
    return taskService.resetSolvePaper();
  });

  // 主动压缩上下文：从「非运行」状态对已保存会话做独立 /compact
  ipcMain.handle('request-compact', async (event, opts = {}) => {
    try { return taskService.requestCompact(opts); }
    catch (e) { return { success: false, error: normalizeError(e) }; }
  });
}

module.exports = { register };
