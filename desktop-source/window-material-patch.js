'use strict';
/* SPDX-License-Identifier: MIT */
// Build-layer patch for the optional Windows 11 native window material.
// This file is copied nowhere: make.js applies the transforms to the generated kernel.
const fs = require('node:fs');
const path = require('node:path');

const MARKER = 'averis-window-material-helper-v1';
const DEFAULT_MARKER = 'averis-window-material-default-v1';
const IPC_MARKER = 'averis-window-material-ipc-v1';
const PRELOAD_MARKER = 'averis-window-material-preload-v1';
const MATERIALS = ['auto', 'none', 'mica', 'acrylic', 'tabbed'];

function patchFile(file, transform) {
  if (!fs.existsSync(file)) throw new Error(`window-material: missing ${path.relative(process.cwd(), file)}`);
  const before = fs.readFileSync(file, 'utf8');
  const after = transform(before);
  if (after !== before) fs.writeFileSync(file, after, 'utf8');
  return after !== before;
}

function patchWindow(source) {
  const ALPHA_MARKER = 'averis-window-material-alpha-bg-v1';
  let patched = source;
  // Electron's material API needs an alpha-zero BrowserWindow background to reveal the
  // compositor material. Keep transparent:false; this changes only the window backdrop color.
  if (!patched.includes(ALPHA_MARKER)) {
    const background = /^([ \t]*backgroundColor:\s*)[^,\r\n]+(,\s*(?:\/\/.*)?)$/m;
    if (!background.test(patched)) throw new Error('window-material: backgroundColor anchor missing');
    patched = patched.replace(background, `$1'#00000000'$2 /* ${ALPHA_MARKER} */`);
  }
  if (patched.includes(MARKER)) return patched;

  const helper = `
// Averis：Windows 原生材质（仅 best-effort；forced-colors/RDP 状态由渲染层决定，主进程不猜测） /* ${MARKER} */
const WINDOW_MATERIALS = Object.freeze(${JSON.stringify(MATERIALS)});
const DEFAULT_WINDOW_MATERIAL = 'mica';
const MIN_WINDOW_MATERIAL_ELECTRON = 30;
function _windowMaterialWindows11OrNewer() {
  let version = '';
  try { version = typeof process.getSystemVersion === 'function' ? String(process.getSystemVersion()) : ''; } catch (_) {}
  const match = /^(\\d+)\\.(\\d+)\\.(\\d+)/.exec(version);
  // Unknown system versions are treated as unsupported for mica/acrylic/tabbed.
  return !!match && Number(match[1]) >= 10 && Number(match[3]) >= 22000;
}
function _windowMaterialCapability(win, requested) {
  if (process.platform !== 'win32') return false;
  const electronMajor = Number(String(process.versions && process.versions.electron || '').split('.')[0]);
  if (!Number.isInteger(electronMajor) || electronMajor < MIN_WINDOW_MATERIAL_ELECTRON) return false;
  if (!win || typeof win.setBackgroundMaterial !== 'function') return false;
  return requested === 'auto' || requested === 'none' || _windowMaterialWindows11OrNewer();
}
function setWindowMaterial(win, requested = DEFAULT_WINDOW_MATERIAL) {
  const normalized = WINDOW_MATERIALS.includes(requested) ? requested : 'none';
  const inactive = { success: false, active: 'none', requested: normalized };
  try {
    if (!win || (typeof win.isDestroyed === 'function' && win.isDestroyed())) return inactive;
    if (!_windowMaterialCapability(win, normalized)) return inactive;
    win.setBackgroundMaterial(normalized);
    return { success: true, active: normalized, requested: normalized };
  } catch (_) {
    // Unsupported Windows builds, remote sessions, forced-colors, and vendor API differences
    // are intentionally a harmless fallback rather than a renderer-visible failure.
    return inactive;
  }
}
`;

  // Add the helper after the existing Electron import. The import shape differs between the
  // pristine kernel and the already-patched cached kernel, so use the first require line.
  const importMatch = patched.match(/^(const \{[^\n]+\} = require\('electron'\);\r?\n)/m);
  if (!importMatch) throw new Error('window-material: electron import anchor missing');
  patched = patched.replace(importMatch[1], importMatch[1] + helper + '\n');

  // Apply once per BrowserWindow instance, before navigation; the alpha backdrop is required
  // for material visibility but transparent remains false, with titlebar and corners untouched.
  const loadAnchor = "  win.loadFile(path.join(__dirname, '..', '..', 'renderer', 'index.html'));";
  if (!patched.includes(loadAnchor)) throw new Error('window-material: loadFile anchor missing');
  patched = patched.replace(loadAnchor,
    `  setWindowMaterial(win, DEFAULT_WINDOW_MATERIAL); /* ${DEFAULT_MARKER} */\n\n${loadAnchor}`);

  const exportAnchor = 'module.exports = { createWindow };';
  if (!patched.includes(exportAnchor)) throw new Error('window-material: exports anchor missing');
  patched = patched.replace(exportAnchor,
    'module.exports = { createWindow, setWindowMaterial, WINDOW_MATERIALS, DEFAULT_WINDOW_MATERIAL };');
  return patched;
}

function patchSystem(source) {
  if (source.includes(IPC_MARKER)) return source;
  const importAnchor = "const taskService = require('../services/task');";
  if (!source.includes(importAnchor)) throw new Error('window-material: system import anchor missing');
  const withImport = source.replace(importAnchor,
    `${importAnchor}\nconst { setWindowMaterial, WINDOW_MATERIALS } = require('../core/window');`);
  const registerAnchor = 'function register(ctx) {\n';
  if (!withImport.includes(registerAnchor)) throw new Error('window-material: register anchor missing');
  const handler = `function register(ctx) {
  // Narrow IPC: only the owner of the main BrowserWindow may request an allowlisted material.
  ipcMain.handle('window-set-material', async (event, requested) => {
    const requestedMaterial = typeof requested === 'string' ? requested : '';
    const safeRequested = WINDOW_MATERIALS.includes(requestedMaterial) ? requestedMaterial : 'none';
    const win = ctx.getMainWindow();
    let owner = null;
    try { owner = event && event.sender && typeof event.sender.getOwnerBrowserWindow === 'function' ? event.sender.getOwnerBrowserWindow() : null; } catch (_) {}
    if (!win || (typeof win.isDestroyed === 'function' && win.isDestroyed()) || owner !== win || !WINDOW_MATERIALS.includes(requestedMaterial)) {
      return { success: false, active: 'none', requested: safeRequested };
    }
    return setWindowMaterial(win, requestedMaterial);
  }); /* ${IPC_MARKER} */
`;
  return withImport.replace(registerAnchor, handler);
}

function patchPreload(source) {
  if (source.includes(PRELOAD_MARKER)) return source;
  const anchor = "  setTitleBarTheme: (mode) => ipcRenderer.send('averis-set-titlebar', mode),";
  if (!source.includes(anchor)) throw new Error('window-material: preload anchor missing');
  return source.replace(anchor,
    `${anchor}\n  setWindowMaterial: (requested) => ipcRenderer.invoke('window-set-material', requested), /* ${PRELOAD_MARKER} */`);
}

function install(KERNEL) {
  if (!KERNEL) throw new TypeError('window-material: KERNEL path required');
  const base = path.resolve(KERNEL);
  let changed = 0;
  changed += patchFile(path.join(base, 'src/core/window.js'), patchWindow) ? 1 : 0;
  changed += patchFile(path.join(base, 'src/ipc/system.js'), patchSystem) ? 1 : 0;
  changed += patchFile(path.join(base, 'preload.js'), patchPreload) ? 1 : 0;
  return changed;
}

module.exports = {
  install,
  patchWindow,
  patchSystem,
  patchPreload,
  MATERIALS,
  MARKER,
  DEFAULT_MARKER,
  IPC_MARKER,
  PRELOAD_MARKER,
};
