// parse — 显式隔离运行路径（仅由环境变量启用；正式启动行为不变）。
const path = require('path');
const fs = require('fs');

const ROOT_ENV = 'PARSE_ISOLATED_ROOT';
const USER_DATA_ENV = 'PARSE_ISOLATED_USER_DATA';

function isolatedPathFrom(argv, name) {
  const prefix = '--' + name + '=';
  const entry = argv.find(item => item.startsWith(prefix));
  return entry ? entry.slice(prefix.length).replace(/^"|"$/g, '') : '';
}

function configure(app, argv = process.argv, env = process.env, cwd = process.cwd()) {
  const rootValue = isolatedPathFrom(argv, ROOT_ENV) || env[ROOT_ENV] || '';
  const userDataValue = isolatedPathFrom(argv, USER_DATA_ENV) || env[USER_DATA_ENV] || '';
  const root = rootValue ? path.resolve(cwd, rootValue) : '';
  const userData = userDataValue ? path.resolve(cwd, userDataValue) : (root ? path.join(root, 'userData') : '');
  if (!root || !userData || !path.isAbsolute(root) || !path.isAbsolute(userData)) {
    throw new Error('隔离模式需要绝对目录参数: ' + ROOT_ENV + ' 和 ' + USER_DATA_ENV);
  }
  const normalizedRoot = root + path.sep;
  if (userData !== root && !userData.startsWith(normalizedRoot)) {
    throw new Error('隔离 userData 必须位于隔离根目录内');
  }
  const appData = path.join(root, 'appData');
  const sessionData = path.join(root, 'sessionData');
  const temp = path.join(root, 'temp');
  const logs = path.join(userData, 'logs');
  for (const dir of [root, appData, sessionData, temp, userData, logs]) fs.mkdirSync(dir, { recursive: true });

  app.setPath('appData', appData);
  app.setPath('userData', userData);
  app.setPath('sessionData', sessionData);
  app.setPath('logs', logs);
  app.setPath('temp', temp);
  env.TEMP = temp;
  env.TMP = temp;
  env.APPDATA = appData;
  env.LOCALAPPDATA = path.join(root, 'localAppData');
  fs.mkdirSync(env.LOCALAPPDATA, { recursive: true });

  return { root, appData, userData, sessionData, logs, temp, localAppData: env.LOCALAPPDATA };
}

module.exports = { configure, isolatedPathFrom, ROOT_ENV, USER_DATA_ENV };
