'use strict';
// 启动健康自检：只采集与落盘，不参与任何业务判定，对主流程零影响。
const fs = require('fs');
const path = require('path');
const os = require('os');

const startedAt = Date.now();
const stages = [];
let rulesSync = null;

function mark(name) {
  try { stages.push({ name: String(name), atMs: Date.now() - startedAt }); } catch (_) {}
}
function noteRulesSync(stats) {
  try { rulesSync = Object.assign({}, stats || {}); } catch (_) {}
}
function snapshot() {
  return {
    generatedAt: new Date().toISOString(),
    pid: process.pid,
    platform: process.platform,
    arch: process.arch,
    node: process.versions && process.versions.node,
    electron: process.versions && process.versions.electron,
    uptimeMs: Date.now() - startedAt,
    stages: stages.slice(),
    rulesSync: rulesSync,
  };
}
function flush() {
  try {
    const s = snapshot();
    let dir = '';
    try { dir = require('electron').app.getPath('userData'); } catch (_) {}
    if (!dir) dir = os.tmpdir();
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'health.json'), JSON.stringify(s, null, 2), 'utf8');
    try {
      require('./logger').log('[Health] 启动自检: ' + stages.length + ' 阶段 / '
        + s.uptimeMs + 'ms / 规则库复用 ' + ((rulesSync && rulesSync.skipped) || 0)
        + ' · 复制 ' + ((rulesSync && rulesSync.copied) || 0));
    } catch (_) {}
    return s;
  } catch (_) { return null; }
}

module.exports = { mark, noteRulesSync, snapshot, flush };
