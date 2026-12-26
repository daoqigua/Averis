'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const vm = require('node:vm');
const patch = require('../window-material-patch');

function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'averis-window-material-'));
  const put = (relative, contents) => {
    const file = path.join(dir, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, contents, 'utf8');
  };
  put('src/core/window.js', `const { BrowserWindow, nativeTheme } = require('electron');
const path = require('path');
function createWindow(config, getIconPath) {
  const win = new BrowserWindow({
    frame: false,
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#fff', symbolColor: '#000', height: 40 },
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#1C1C1E' : '#F5F5F7',
    transparent: false,
  });
  win.loadFile(path.join(__dirname, '..', '..', 'renderer', 'index.html'));
  return win;
}
module.exports = { createWindow };
`);
  put('src/ipc/system.js', `const { ipcMain, shell, Notification, app, dialog } = require('electron');
const taskService = require('../services/task');
function register(ctx) {
  ipcMain.on('averis-set-titlebar', (event, mode) => {});
  ipcMain.handle('force-close-app', async () => {});
}
module.exports = { register };
`);
  put('preload.js', `const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('electronAPI', {
  setTitleBarTheme: (mode) => ipcRenderer.send('averis-set-titlebar', mode),
});
`);
  return dir;
}

test('native material patch is guarded, narrow, and build-layer idempotent', () => {
  const dir = fixture();
  try {
    assert.equal(patch.install(dir), 3);
    const read = relative => fs.readFileSync(path.join(dir, relative), 'utf8');
    const windowSource = read('src/core/window.js');
    const systemSource = read('src/ipc/system.js');
    const preloadSource = read('preload.js');

    for (const material of ['auto', 'none', 'mica', 'acrylic', 'tabbed']) assert.match(windowSource, new RegExp(`['"]${material}['"]`));
    assert.match(windowSource, /process\.platform !== 'win32'/);
    assert.match(windowSource, /process\.versions[\s\S]*electron/);
    assert.match(windowSource, /process\.getSystemVersion/);
    assert.match(windowSource, /setBackgroundMaterial/);
    assert.match(windowSource, /setWindowMaterial\(win, DEFAULT_WINDOW_MATERIAL\); \/\* averis-window-material-default-v1 \*\//);
    assert.match(windowSource, /backgroundColor:\s*'#00000000',\s*\/\* averis-window-material-alpha-bg-v1 \*\//);
    assert.match(windowSource, /transparent:\s*false/);
    assert.doesNotMatch(windowSource, /transparent:\s*true/);

    assert.match(systemSource, /ipcMain\.handle\('window-set-material'/);
    assert.match(systemSource, /getOwnerBrowserWindow/);
    assert.match(systemSource, /owner !== win/);
    assert.match(systemSource, /WINDOW_MATERIALS\.includes\(requestedMaterial\)/);
    assert.equal((systemSource.match(/window-set-material/g) || []).length, 1);
    assert.match(systemSource, /success: false, active: 'none', requested: safeRequested/);
    assert.match(preloadSource, /setWindowMaterial: \(requested\) => ipcRenderer\.invoke\('window-set-material', requested\)/);

    for (const relative of ['src/core/window.js', 'src/ipc/system.js', 'preload.js']) {
      const result = spawnSync(process.execPath, ['--check', path.join(dir, relative)], { encoding: 'utf8' });
      assert.equal(result.status, 0, `${relative}: ${result.stderr || result.stdout}`);
    }
    const once = ['src/core/window.js', 'src/ipc/system.js', 'preload.js'].map(read);
    assert.equal(patch.install(dir), 0);
    assert.deepEqual(['src/core/window.js', 'src/ipc/system.js', 'preload.js'].map(read), once);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('native material helper applies only on supported Windows and otherwise returns a safe fallback', () => {
  const dir = fixture();
  try {
    patch.install(dir);
    const source = fs.readFileSync(path.join(dir, 'src/core/window.js'), 'utf8');
    const module = { exports: {} };
    let platform = 'win32', electron = '33.4.11', system = '10.0.26100';
    const sandbox = {
      require(name) {
        if (name === 'electron') return { BrowserWindow: function BrowserWindow() {}, nativeTheme: { shouldUseDarkColors: false } };
        if (name === 'path') return require('node:path');
        throw new Error('unexpected require ' + name);
      },
      module, exports: module.exports,
      process: { platform, versions: { electron }, getSystemVersion: () => system },
      setTimeout, console
    };
    vm.runInNewContext(source, sandbox, { filename: 'window.js' });
    const setMaterial = module.exports.setWindowMaterial;
    const calls = [];
    const win = { isDestroyed: () => false, setBackgroundMaterial(value) { calls.push(value); } };
    assert.deepEqual(JSON.parse(JSON.stringify(setMaterial(win, 'mica'))), { success:true, active:'mica', requested:'mica' });
    assert.deepEqual(calls, ['mica']);
    assert.equal(setMaterial(win, 'bogus').active, 'none');
    system = '10.0.19045';
    assert.equal(setMaterial(win, 'mica').active, 'none', 'Windows 10 falls back to CSS material');
    system = '10.0.26100'; platform = 'linux'; sandbox.process.platform = platform;
    assert.equal(setMaterial(win, 'mica').active, 'none', 'non-Windows systems do not request native material');
    platform = 'win32'; sandbox.process.platform = platform; electron = '29.4.0'; sandbox.process.versions.electron = electron;
    assert.equal(setMaterial(win, 'mica').active, 'none', 'older Electron releases fall back safely');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('make.js invokes the generated-kernel patch and asserts its markers', () => {
  const make = fs.readFileSync(path.join(__dirname, '..', 'make.js'), 'utf8');
  assert.match(make, /require\('\.\/window-material-patch'\)\.install\(KERNEL\)/);
  for (const marker of [
    'averis-window-material-helper-v1',
    'averis-window-material-default-v1',
        'averis-window-material-ipc-v1',
    'averis-window-material-alpha-bg-v1',
    "backgroundColor: '#00000000'",
    'setWindowMaterial',
    'transparent: false',
  ]) assert.match(make, new RegExp(marker.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
});
