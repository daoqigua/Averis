// parse — IPC 路由统一注册
const { ipcMain } = require('electron');
const fileHandlers = require('./file');
const taskHandlers = require('./task');
const projectHandlers = require('./project');
const settingsHandlers = require('./settings');
const systemHandlers = require('./system');
const writeHandlers = require('./write');
const codeHandlers = require('./code');
const collabHandlers = require('./collab');
const extensionHandlers = require('./extension');
const healthHandlers = require('./health');

function registerAll(ctx) {
  fileHandlers.register(ctx);
  taskHandlers.register(ctx);
  projectHandlers.register(ctx);
  settingsHandlers.register(ctx);
  systemHandlers.register(ctx);
  writeHandlers.register(ctx);
  codeHandlers.register(ctx);
  collabHandlers.register(ctx);
  extensionHandlers.register(ctx);
  healthHandlers.register(ctx);
}

module.exports = { registerAll };
