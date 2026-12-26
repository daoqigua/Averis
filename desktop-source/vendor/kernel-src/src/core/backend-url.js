'use strict';
// parse — 后端地址（本地版，保留接回自己服务器的能力）
//
// 优先级：环境变量 PARSE_BACKEND_URL > 用户目录配置文件 ~/.parse-backend > 默认本地回环。
// 之后要用自己的服务器时，二选一即可，无需改动任何其他模块：
//   set PARSE_BACKEND_URL=https://your-server.example.com
//   或 echo https://your-server.example.com > %USERPROFILE%\.parse-backend
// 配置后重跑 `node 构建脚本 --apply`，或直接重启软件生效。
// 默认返回本地回环（合法 URL），保证依赖 new URL() 的调用不会抛 Invalid URL，
// 且源码与产物中不再出现官方服务器域名。
const fs = require('fs');
const path = require('path');
const os = require('os');

const DEFAULT = 'http://127.0.0.1';
const CONFIG_FILE = path.join(os.homedir(), '.parse-backend');

function getBackendBase() {
  const fromEnv = (process.env.PARSE_BACKEND_URL || '').trim().replace(/\/+$/, '');
  if (fromEnv) return fromEnv;
  try {
    const fromFile = fs.readFileSync(CONFIG_FILE, 'utf8').trim().replace(/\/+$/, '');
    if (fromFile) return fromFile;
  } catch {}
  return DEFAULT;
}

module.exports = { getBackendBase };
