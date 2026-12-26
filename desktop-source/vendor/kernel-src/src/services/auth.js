'use strict';
// parse — 本地版（授权服务）
// 已停用：机器码、ed25519 验签、许可证缓存、会话/设备校验、事件与用量上报、
// 公告/头像拉取、兑换码、远程锁定、任务验证定时器、全部网络请求。
// 仅保留原有 IPC 接口与导出，返回默认值，界面与主流程零改动。
// 之后要接回自己的服务器：把 构建脚本 下本文件换成真实实现即可，
// 接口名与导出键已全部保留，无需改动渲染层或其他模块。
const { ipcMain } = require('electron');
const { getBackendBase } = require('../core/backend-url');

const OK = { success: true };
const LICENSE = { valid: true, activated: true, permanent: true, hasLicense: true, expiresAt: '' };

function isLicenseValid() { return true; }
function getSecurityHeaders() { return {}; }
function getMachineCode() { return ''; }
function getSessionToken() { return null; }
function isSessionValid() { return true; }
function verifySessionForOperation() { return true; }
function verifyOperation() { return Promise.resolve({ allowed: true, reason: '' }); }
function stopTaskVerifyTimer() {}
function recordAppClose() {}
function setUserUploadEnabled() {}
function getUserUploadEnabled() { return false; }
function httpPost() { return Promise.resolve(OK); }
function httpGet() { return Promise.resolve(OK); }
function verifyServerSignature() { return false; }

function register() {
  ipcMain.handle('get-machine-code', async () => ({ success: true, machineCode: '' }));
  ipcMain.handle('get-security-headers', async () => getSecurityHeaders());
  ipcMain.handle('request-session', async () => ({ authorized: true, expiresAt: '', data: {}, tokenVersion: 0 }));
  ipcMain.handle('verify-before-task', async () => ({ allowed: true, reason: '', serverExpiresAt: '' }));
  ipcMain.handle('start-task-verify', async () => OK);
  ipcMain.handle('stop-task-verify', async () => OK);
  ipcMain.handle('report-usage', async () => OK);
  ipcMain.handle('report-task-log', async () => OK);
  ipcMain.handle('report-event', async () => OK);
  ipcMain.handle('get-backend-url', async () => ({ success: true, url: getBackendBase() }));
  ipcMain.handle('fetch-announcements', async () => ({ success: false, announcements: [] }));
  ipcMain.handle('mark-announcement-read', async () => OK);
  ipcMain.handle('mark-announcement-dismissed', async () => OK);
  ipcMain.handle('fetch-avatars', async () => ({ success: false, avatars: [] }));
  ipcMain.handle('check-connection', async () => ({ connected: false, region: '' }));
  ipcMain.handle('check-activation', async () => ({ valid: true, expiresAt: '' }));
  ipcMain.handle('refresh-license', async () => ({ success: true, permanent: true, activated: true, expiresAt: '' }));
  ipcMain.handle('redeem-code', async () => ({ success: false, error: '兑换功能已移除' }));
  ipcMain.handle('get-license-status', async () => LICENSE);
  ipcMain.flushPendingReports = () => {};
}

module.exports = {
  register, stopTaskVerifyTimer,
  getMachineCode, recordAppClose, isSessionValid, getSessionToken,
  verifySessionForOperation, verifyOperation,
  getSecurityHeaders,
  httpPost, httpGet, verifyServerSignature,
  setUserUploadEnabled, getUserUploadEnabled,
};
