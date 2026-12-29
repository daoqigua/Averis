'use strict';
/* SPDX-License-Identifier: MIT */
// Idempotent build-time patch for the optional desktop tray lifecycle.
const fs = require('node:fs');
const path = require('node:path');

function patchFile(file, transform) {
  if (!fs.existsSync(file)) throw new Error(`desktop-v5: missing ${path.relative(process.cwd(), file)}`);
  const before = fs.readFileSync(file, 'utf8');
  const after = transform(before);
  if (after !== before) fs.writeFileSync(file, after, 'utf8');
}

function replaceAnchor(source, marker, anchor, replacement, label) {
  if (source.includes(marker)) return source;
  if (!source.includes(anchor)) throw new Error(`desktop-v5: anchor missing (${label})`);
  return source.replace(anchor, replacement);
}

function install(KERNEL) {
  if (!KERNEL) throw new TypeError('desktop-v5: KERNEL path required');
  const base = path.resolve(KERNEL);
  const trayFile = path.join(base, 'src/core/averis-tray.js');
  if (!fs.existsSync(trayFile)) {
    fs.mkdirSync(path.dirname(trayFile), { recursive: true });
    fs.writeFileSync(trayFile, traySource, 'utf8');
  } else if (!fs.readFileSync(trayFile, 'utf8').includes('averis-tray-module-v1')) {
    throw new Error('desktop-v5: existing averis-tray.js has an unknown version');
  }

  patchFile(path.join(base, 'src/core/bootstrap.js'), source => {
    source = replaceAnchor(
      source,
      'averis-tray-state-v1',
      '  let taskIsRunning = false;',
      '  let taskIsRunning = false;\n  let trayWindowHidden = false; /* averis-tray-state-v1 */\n  let trayCloseExplained = false;\n  let tray = null;',
      'task state'
    );
    source = replaceAnchor(
      source,
      'averis-tray-bootstrap-v1',
      '    mainWindow = createWindow(config, getIconPath);',
      "    mainWindow = createWindow(config, getIconPath);\n    tray = require('./averis-tray').create({ app, dialog, getMainWindow: () => mainWindow, isRunning: () => taskIsRunning, quitApp: () => app.quit() }); /* averis-tray-bootstrap-v1 */\n    tray.attach(mainWindow);",
      'bootstrap window creation'
    );
    if (!source.includes('averis-tray-second-instance-v1')) {
      const secondInstance = /(if \(mainWindow\.isMinimized\(\)\) mainWindow\.restore\(\);\r?\n)([ \t]*)mainWindow\.focus\(\);/;
      const match = source.match(secondInstance);
      if (!match) throw new Error('desktop-v5: anchor missing (second-instance focus)');
      source = source.replace(secondInstance, `${match[1]}${match[2]}mainWindow.show(); /* averis-tray-second-instance-v1 */\n${match[2]}mainWindow.focus();`);
    }
    if (!source.includes('averis-tray-close-v1')) {
      const closeBlock = /if \(ctx\.isRunning\(\)\) \{\r?\n[\s\S]*?\r?\n\s{6}\}/;
      const match = source.match(closeBlock);
      if (!match || !match[0].includes('event.preventDefault()')) {
        throw new Error('desktop-v5: anchor missing (running close guard)');
      }
      const replacement = `if (ctx.isRunning()) {\n        event.preventDefault(); /* averis-tray-close-v1 */\n        if (!trayCloseExplained) {\n          trayCloseExplained = true;\n          try { dialog.showMessageBoxSync(mainWindow, { type: 'info', buttons: ['知道了'], title: 'Averis 在后台运行', message: '任务仍在运行。关闭窗口会将 Averis 收到系统托盘，任务将继续运行。' }); } catch (_) {}\n        }\n        trayWindowHidden = true;\n        try { mainWindow.hide(); } catch (_) {}\n        try { tray.ensureVisible(); } catch (_) {}\n        return;\n      }`;
      source = source.replace(match[0], replacement);
    }
    return source;
  });

  patchFile(path.join(base, 'src/services/task/runner.js'), source => {
    const lineEnding = source.includes('\r\n') ? '\r\n' : '\n';
    const normalizedSource = source.replace(/\r\n/g, '\n');
    const marker = 'averis-tray-notify-v1';
    if (normalizedSource.includes(marker)) return source;
    const anchors = [
      "        if(identity)payload={...identity};\n        const w = ctx.getMainWindow();\n        if (w && !w.isDestroyed()) w.webContents.send('agent-event', { type, payload });",
      "        if(identity)payload={...payload,...identity};\n        const w = ctx.getMainWindow();\n        if (w && !w.isDestroyed()) w.webContents.send('agent-event', { type, payload });",
    ];
    const anchor = anchors.find(candidate => normalizedSource.includes(candidate));
    const replacement = "        if(identity)payload={...payload,...identity};\n        const trayType = type === 'state' && payload && payload.status === 'waiting_material' ? 'waiting_material' : type === 'state' && payload && payload.status === 'stopped' && payload.completionStatus === 'TEAM_REVIEW_PENDING' ? 'TEAM_REVIEW_PENDING' : type;\n        if (trayType === 'done' || trayType === 'TEAM_REVIEW_PENDING' || trayType === 'error' || trayType === 'waiting_material') { try { require('../../core/averis-tray').notify(trayType, payload); } catch (_) {} } /* averis-tray-notify-v1 */\n        const w = ctx.getMainWindow();\n        if (w && !w.isDestroyed()) w.webContents.send('agent-event', { type, payload });";
    if (!anchor) throw new Error('desktop-v5: anchor missing (runner event send)');
    return normalizedSource.replace(anchor, replacement).replace(/\n/g, lineEnding);
  });

  patchFile(path.join(base, 'src/core/window.js'), source => {
    if (source.includes('averis-tray-titlebar-v1')) return source;
    const overlay = /(titleBarOverlay:\s*\{[^}]*\bheight:\s*)\d+(\s*\})/;
    const match = source.match(overlay);
    if (!match) throw new Error('desktop-v5: titleBarOverlay height anchor missing');
    const changed = source.replace(overlay, (_all, before, after) => `${before}40${after}`);
    return changed.replace('titleBarOverlay:', '/* averis-tray-titlebar-v1 */ titleBarOverlay:');
  });

  // make.js adds this theme-sync listener in patchKernel(); keep its overlay aligned.
  patchFile(path.join(base, 'src/ipc/system.js'), source => {
    if (source.includes('averis-tray-theme-overlay-v1')) return source;
    const start = source.indexOf("ipcMain.on('averis-set-titlebar'");
    if (start < 0) throw new Error('desktop-v5: averis-set-titlebar listener missing');
    const end = source.indexOf("  });", start);
    if (end < 0) throw new Error('desktop-v5: averis-set-titlebar listener end missing');
    const block = source.slice(start, end + 5);
    if (!/height:\s*(?:52|40)/.test(block)) throw new Error('desktop-v5: theme overlay height anchor missing');
    const patched = block.replace(/height:\s*(?:52|40)/, 'height: 40 /* averis-tray-theme-overlay-v1 */');
    return source.slice(0, start) + patched + source.slice(end + 5);
  });

  return true;
}

const traySource = `'use strict';
// Averis tray lifecycle; task notifications contain no task/user payload. /* averis-tray-module-v1 */
const { Tray, Menu, nativeImage, Notification, dialog } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
let active = null;

function create(ctx) {
  let tray = null;
  const getWindow = () => { const win = ctx.getMainWindow(); return win && !win.isDestroyed() ? win : null; };
  const focus = () => {
    const win = getWindow();
    if (!win) return;
    try { if (win.isMinimized()) win.restore(); win.show(); win.focus(); } catch (_) {}
  };
  const quit = () => {
    const running = ctx.isRunning();
    if (running) {
      try {
        dialog.showMessageBoxSync(getWindow(), {
          type: 'warning', buttons: ['返回后台'], defaultId: 0, cancelId: 0,
          title: '任务仍在运行', message: '为避免丢失任务进度，暂不支持从托盘强制终止运行中的任务。任务将继续运行；请返回 Averis，在应用内停止任务后再退出。'
        });
      } catch (_) {}
      return false;
    }
    const win = getWindow();
    if (win) {
      try { win.show(); win.close(); return true; } catch (_) { return false; }
    }
    try { ctx.quitApp(); return true; } catch (_) { return false; }
  };
  const menu = () => Menu.buildFromTemplate([
    { label: '显示 Averis', click: focus },
    { type: 'separator' },
    { label: '退出 Averis…', click: quit }
  ]);
  function ensureVisible() {
    if (tray) return;
    try {
      const iconPath = path.join(__dirname, '..', '..', 'assets', 'icons', 'icon.ico');
      const icon = fs.existsSync(iconPath) ? nativeImage.createFromPath(iconPath) : nativeImage.createEmpty();
      tray = new Tray(icon);
      tray.setToolTip('Averis 正在后台运行');
      tray.setContextMenu(menu());
      tray.on('click', focus);
    } catch (_) { tray = null; }
  }
  function attach(win) { if (win) win.on('show', () => {}); }
  active = {
    notify(type) {
      if (!tray) return;
      const titles = { done: '任务已完成', error: '任务出错', TEAM_REVIEW_PENDING: '任务等待审核', waiting_material: '等待补充材料' };
      const title = titles[type];
      if (!title || !Notification.isSupported()) return;
      try {
        const notice = new Notification({ title, body: 'Averis 后台任务状态已更新。' });
        notice.on('click', focus);
        notice.show();
      } catch (_) {}
    }
  };
  return { attach, ensureVisible };
}
function notify(type, payload) { try { if (active) active.notify(type, payload); } catch (_) {} }
module.exports = { create, notify };
`;

module.exports = { install };
