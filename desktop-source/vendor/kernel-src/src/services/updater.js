'use strict';
// parse — 本地版（更新服务）
// 已停用：清单拉取、签名校验、补丁下载、负载替换、回滚与版本标记、
// 全部网络请求。仅保留原有 IPC 接口与导出。
const { ipcMain } = require('electron');
const VERSION = (() => { try { return require('../../package.json').version || '3.0.0'; } catch { return '3.0.0'; } })();
const NO_UPDATE = { success: true, updateAvailable: false, manifest: null };
const STATE = { state: 'none', updateAvailable: false, recordedVersion: VERSION, manifest: null };

function register() {
  ipcMain.handle('check-for-update', async () => NO_UPDATE);
  ipcMain.handle('apply-update', async () => ({ success: false, error: '在线更新已移除' }));
  ipcMain.handle('apply-local-patch', async () => ({ success: false, error: '在线更新已移除' }));
  ipcMain.handle('get-update-state', async () => STATE);
}
function checkForUpdate() { return Promise.resolve(NO_UPDATE); }
function downloadAndApply() { return Promise.resolve({ success: false, error: '在线更新已移除' }); }
function bootVerify() {}
function confirmUpdate() {}
function getUpdateState() { return STATE; }
function getRecordedVersion() { return VERSION; }

module.exports = { register, checkForUpdate, downloadAndApply, bootVerify, confirmUpdate, getUpdateState, getRecordedVersion };
