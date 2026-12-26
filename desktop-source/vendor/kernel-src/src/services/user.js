'use strict';
// parse — 本地版（账号服务）
// 已停用：OAuth 本地回调服务器、账号登录、设备绑定、个人中心读写、会话文件、
// 全部网络请求。仅保留原有 IPC 接口与导出。
const { ipcMain } = require('electron');

function register() {
  ipcMain.handle('oauth-login-start', async () => ({ success: false, error: '账号登录已移除' }));
  ipcMain.handle('restore-user-session', async () => ({ valid: false, user: null }));
  ipcMain.handle('user-me', async () => ({ success: false, user: null }));
  ipcMain.handle('user-logout', async () => ({ success: true }));
}
function openOAuthLogin() { return Promise.resolve({ success: false, error: '账号登录已移除' }); }
function restoreUserSession() { return Promise.resolve({ valid: false, user: null }); }
function getUserProfile() { return Promise.resolve(null); }
function updateUserProfile() { return Promise.resolve({ success: true }); }
function logoutUser() { return Promise.resolve({ success: true }); }
function getLoginStatus() { return { loggedIn: false, user: null }; }

module.exports = { register, openOAuthLogin, restoreUserSession, getUserProfile, updateUserProfile, logoutUser, getLoginStatus };
