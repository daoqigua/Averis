'use strict';
/* SPDX-License-Identifier: MIT */
// Copyright (C) 2026 Averis authors — 核心代码采用 MIT License，第三方声明见 NOTICE / LICENSING.md

// 窗口尺寸/位置记忆补丁（幂等）。
//   - 默认最小 960×640，取消宽高比锁定，允许自由缩放
//   - 记住 size / position / maximized，下次启动恢复
//   - 多显示器拔插后，把窗口收回可见工作区，避免“启动后找不到窗口”
function patchWindowState(source) {
  source = source.replace(/\r\n/g, '\n');
  function upgradeDefaultSize(text) {
    if (!text.includes('averis-window-default-size-v3')) {
      const heightAnchor='  const defH = Math.round(Number(config && config.windowHeightCollapsed) || 820);';
      if(!text.includes(heightAnchor))throw Error('窗口默认大小升级锚点缺失');
      const oldMigration="  // averis-window-default-size-v2: upgrade untouched legacy defaults only.\n  if(saved && !saved.schemaVersion && !saved.maximized && [1200,1280].includes(saved.width) && saved.height===820) saved={...saved,width:defW,height:defH};\n";
      text=text.replace(oldMigration,'');
      text=text.replace(heightAnchor,heightAnchor+"\n  // averis-window-default-size-v3: expand windows that still match an untouched prior default.\n  const untouchedPreviousDefault = !!(saved && !saved.maximized && ((saved.schemaVersion===2 && saved.width===1440 && saved.height===864) || (!saved.schemaVersion && [1200,1280].includes(saved.width) && saved.height===820)));\n  const useExpandedDefault = !saved || untouchedPreviousDefault;\n  if(untouchedPreviousDefault) saved={x:saved.x,y:saved.y};");
      text=text.replace('JSON.stringify({ schemaVersion:2, x: b.x, y: b.y, width: b.width, height: b.height, maximized: !!maximized })','JSON.stringify({ schemaVersion:3, x: b.x, y: b.y, width: b.width, height: b.height, maximized: !!maximized })');
    }
    const clampAnchor='  width = Math.min(width, best.width);\n  height = Math.min(height, best.height);';
    if (!text.includes('if (useExpandedDefault)')) {
      if (!text.includes(clampAnchor)) throw Error('窗口默认尺寸裁切锚点缺失');
      text=text.replace(clampAnchor,'  if (useExpandedDefault) {\n    width = Math.max(defW, Math.round(best.width * 0.98));\n    height = Math.max(defH, Math.round(best.height * 0.98));\n  }\n'+clampAnchor);
    }
    text=text.replace('best.width * 0.94','best.width * 0.98').replace('best.height * 0.92','best.height * 0.98');
    return text;
  }
  if (source.includes('averis-window-state-v1')) return upgradeDefaultSize(source);

  const importLine = "const { BrowserWindow } = require('electron');";
  const importLine2 = "const { BrowserWindow, nativeTheme } = require('electron');";
  if (source.includes(importLine2)) {
    source = source.replace(importLine2, "const { BrowserWindow, nativeTheme, screen, app } = require('electron');");
  } else if (source.includes(importLine)) {
    source = source.replace(importLine, "const { BrowserWindow, nativeTheme, screen, app } = require('electron');");
  } else {
    throw new Error('窗口记忆补丁：electron 导入锚点缺失');
  }
  if (!source.includes("const fs = require('fs');")) {
    const pathImport = "const path = require('path');";
    if (!source.includes(pathImport)) throw new Error('窗口记忆补丁：path 导入锚点缺失');
    source = source.replace(pathImport, pathImport + "\nconst fs = require('fs');");
  }

  const helpers = `/* Averis：窗口尺寸/位置记忆（多显示器拔插后自动收回可视区）· averis-window-state-v1 */
const WINDOW_STATE_FILE = () => path.join(app.getPath('userData'), 'window-state.json');
const WINDOW_MIN = { width: 960, height: 640 };
function readWindowState() {
  try { return JSON.parse(fs.readFileSync(WINDOW_STATE_FILE(), 'utf8')) || null; } catch (_) { return null; }
}
function windowBoundsFor(config, saved) {
  const defW = Math.round(Number(config && config.windowWidth) || 1280);
  const defH = Math.round(Number(config && config.windowHeightCollapsed) || 820);
  let width = Math.max(WINDOW_MIN.width, Math.round(Number(saved && saved.width) || defW));
  let height = Math.max(WINDOW_MIN.height, Math.round(Number(saved && saved.height) || defH));
  const hasPos = !!(saved && typeof saved.x === 'number' && typeof saved.y === 'number' && Number.isFinite(saved.x) && Number.isFinite(saved.y));
  const sx = hasPos ? Math.round(saved.x) : 0, sy = hasPos ? Math.round(saved.y) : 0;
  let displays = [];
  try { displays = screen.getAllDisplays() || []; } catch (_) {}
  let best = null, bestArea = 0;
  for (const d of displays) {
    const a = d && d.workArea;
    if (!a) continue;
    const overlapX = Math.max(0, Math.min(sx + width, a.x + a.width) - Math.max(sx, a.x));
    const overlapY = Math.max(0, Math.min(sy + height, a.y + a.height) - Math.max(sy, a.y));
    const area = hasPos ? overlapX * overlapY : 0;
    if (area > bestArea) { bestArea = area; best = a; }
  }
  if (!best) {
    try { best = screen.getPrimaryDisplay().workArea; } catch (_) { best = { x: 0, y: 0, width: 1440, height: 900 }; }
  }
  if (useExpandedDefault) {
    width = Math.max(defW, Math.round(best.width * 0.98));
    height = Math.max(defH, Math.round(best.height * 0.98));
  }
  width = Math.min(width, best.width);
  height = Math.min(height, best.height);
  // 保存位置几乎不可见（例如拔掉了副屏）时居中到主屏，而不是留在屏幕外
  let x, y;
  if (bestArea < 200 * 120) {
    x = best.x + Math.round((best.width - width) / 2);
    y = best.y + Math.round((best.height - height) / 2);
  } else {
    x = Math.max(best.x, Math.min(sx, best.x + best.width - width));
    y = Math.max(best.y, Math.min(sy, best.y + best.height - height));
  }
  return { width, height, x, y, maximized: !!(saved && saved.maximized) };
}
function saveWindowState(win) {
  try {
    const maximized = typeof win.isMaximized === 'function' && win.isMaximized();
    const b = maximized && typeof win.getNormalBounds === 'function' ? win.getNormalBounds() : win.getBounds();
    if (!b || !Number.isFinite(b.width) || !Number.isFinite(b.height)) return;
    fs.mkdirSync(path.dirname(WINDOW_STATE_FILE()), { recursive: true });
    fs.writeFileSync(WINDOW_STATE_FILE(), JSON.stringify({ x: b.x, y: b.y, width: b.width, height: b.height, maximized: !!maximized }));
  } catch (_) { /* 记忆失败不影响窗口使用 */ }
}
function attachWindowState(win) {
  let timer = null;
  const schedule = () => { clearTimeout(timer); timer = setTimeout(() => saveWindowState(win), 400); };
  ['resize', 'move', 'maximize', 'unmaximize'].forEach(ev => win.on(ev, schedule));
  win.on('close', () => saveWindowState(win));
  win.on('closed', () => { clearTimeout(timer); });
}

`;
  const createAnchor = 'function createWindow(config, getIconPath) {';
  if (!source.includes(createAnchor)) throw new Error('窗口记忆补丁：createWindow 锚点缺失');
  source = source.replace(createAnchor, helpers + createAnchor);
  source = source.replace('function createWindow(config, getIconPath) {\n  const win = new BrowserWindow({',
    'function createWindow(config, getIconPath) {\n  const restored = windowBoundsFor(config, readWindowState());\n  const win = new BrowserWindow({');

  const sizeAnchor = '    width: config.windowWidth,\n    height: config.windowHeightCollapsed,';
  if (!source.includes(sizeAnchor)) throw new Error('窗口记忆补丁：默认尺寸锚点缺失');
  source = source.replace(sizeAnchor, '    width: restored.width,\n    height: restored.height,');

  const minAnchor = '    // 最小尺寸：保证主页信息展示区（统计卡/热力图/曲线）完整显示，不被缩小遮蔽\n    minWidth: 1140,\n    minHeight: 780,';
  const minAnchorBare = '    minWidth: 1140,\n    minHeight: 780,';
  if (source.includes(minAnchor)) {
    source = source.replace(minAnchor, '    // 最小尺寸：保证主要信息区可用，同时允许小屏笔记本自由缩放\n    minWidth: WINDOW_MIN.width,\n    minHeight: WINDOW_MIN.height,');
  } else if (source.includes(minAnchorBare)) {
    source = source.replace(minAnchorBare, '    minWidth: WINDOW_MIN.width,\n    minHeight: WINDOW_MIN.height,');
  } else {
    throw new Error('窗口记忆补丁：最小尺寸锚点缺失');
  }

  if (!source.includes('    x: 40, y: 60,')) throw new Error('窗口记忆补丁：默认位置锚点缺失');
  source = source.replace('    x: 40, y: 60,', '    x: restored.x, y: restored.y,');

  const loadAnchor = '  win.loadFile(path.join(__dirname, \'..\', \'..\', \'renderer\', \'index.html\'));';
  if (!source.includes(loadAnchor)) throw new Error('窗口记忆补丁：loadFile 锚点缺失');
  source = source.replace(loadAnchor,
    '  attachWindowState(win); /* averis-window-state-v1 */\n' +
    '  if (restored.maximized) { try { win.maximize(); } catch (_) {} }\n' +
    loadAnchor);

  const aspectAnchor = '  win.setAspectRatio(config.windowWidth / config.windowHeightCollapsed);';
  if (!source.includes(aspectAnchor)) throw new Error('窗口记忆补丁：宽高比锚点缺失');
  source = source.replace('  // 等比例缩放（使用 Electron 原生 API，稳定可靠）\n', '');
  source = source.replace(aspectAnchor, '  // Averis：窗口可自由缩放（已移除宽高比锁定）。 /* averis-window-state-v1 */');

  return upgradeDefaultSize(source);
}

module.exports = { patchWindowState };
