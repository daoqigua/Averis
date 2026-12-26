// parse — 持久化运行日志
// 写入 userData/logs/parse-YYYY-MM-DD-HH.log，按小时分文件；保留最近 RETENTION_HOURS(24) 小时（即 1 天）。
// 记录主进程关键事件（启动/任务/路由/代理转发/agent/错误/保存落盘）+ 渲染层 console，方便事后排查。
// 保留 1 天：日志量通常只有几百 KB~几 MB（无心跳刷屏、渲染层 console 每条截断到 400 字符），
//   按小时分文件 + 每 5 分钟清理，全天最多 24 个文件、总量有上界，不会累积成单个大文件。
const { app } = require('electron');
const path = require('path');
const fs = require('fs');

let logDir = '';
let logFile = '';
let inited = false;
let pruneTimer = null;

// 保留窗口（小时）。改这一处即可调整日志保留时长。
const RETENTION_HOURS = 24;

function pad(n) { return String(n).padStart(2, '0'); }
function hourStr() {
  const d = new Date();
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + '-' + pad(d.getHours());
}

function getLogDir() {
  if (logDir) return logDir;
  try { logDir = path.join(app.getPath('userData'), 'logs'); }
  catch { logDir = path.join(process.env.APPDATA || '.', 'parse-logs'); }
  return logDir;
}

function ensureLogFile() {
  const hour = hourStr();
  if (inited && logFile && logFile.indexOf(hour) >= 0) return;
  try { fs.mkdirSync(getLogDir(), { recursive: true }); } catch {}
  logFile = path.join(getLogDir(), 'parse-' + hour + '.log');
  inited = true;
}

// 周期清理定时器：确保跨整点翻滚出的旧文件在运行中也能被清除，而不仅限于启动时。
//   用 unref() 让定时器不阻塞进程退出，无需专门在退出时清理。
function ensurePruneTimer() {
  if (pruneTimer) return;
  pruneTimer = setInterval(rotate, 5 * 60 * 1000);
  try { if (pruneTimer.unref) pruneTimer.unref(); } catch {}
}

// 轮转：删除超过 RETENTION_HOURS 小时的日志文件。启动时（bootstrap）与周期性都会调用。
function rotate() {
  try {
    ensureLogFile();
    const cutoff = Date.now() - RETENTION_HOURS * 3600 * 1000;
    if (!fs.existsSync(getLogDir())) return;
    fs.readdirSync(getLogDir()).forEach(function (f) {
      if (!/^parse-.*\.log$/.test(f)) return;
      const fp = path.join(getLogDir(), f);
      try {
        if (fs.statSync(fp).mtimeMs < cutoff) fs.unlinkSync(fp);
      } catch {}
    });
  } catch {}
  ensurePruneTimer();
}

function stop() {
  if (pruneTimer) { clearInterval(pruneTimer); pruneTimer = null; }
}

function write(level, msg) {
  try {
    ensureLogFile();
    const line = '[' + new Date().toISOString() + '][' + level + '] ' + msg;
    try { console.log(line); } catch {}
    try { fs.appendFileSync(logFile, line + '\n', 'utf-8'); } catch {}
  } catch {}
}

function log(msg) { write('INFO', msg); }
function warn(msg) { write('WARN', msg); }
function error(msg, err) {
  const detail = err && (err.stack || err.message) ? '\n  ' + (err.stack || err.message) : '';
  write('ERROR', msg + detail);
}

module.exports = { init: rotate, rotate, stop, log, warn, error, write, getLogDir, getLogFile: () => logFile };
