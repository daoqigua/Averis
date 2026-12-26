'use strict';
// 只读诊断接口：健康快照 + 按需规则库完整性校验。
// 校验是重操作（会读取并哈希内置资源），只在显式调用时执行，不进入启动路径。
const { ipcMain } = require('electron');
const health = require('../core/health');

function register(ctx) {
  ipcMain.handle('health-snapshot', async () => {
    try { return { success: true, data: health.snapshot() }; }
    catch (e) { return { success: false, error: e && e.message ? e.message : String(e) }; }
  });
  ipcMain.handle('rules-verify', async () => {
    try {
      const lib = ctx && ctx.rulesLib;
      if (!lib || typeof lib.verifyBuiltin !== 'function') {
        return { success: false, error: '规则库校验能力不可用' };
      }
      return { success: true, data: lib.verifyBuiltin() };
    } catch (e) { return { success: false, error: e && e.message ? e.message : String(e) }; }
  });
}

module.exports = { register };
