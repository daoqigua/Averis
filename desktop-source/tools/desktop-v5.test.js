'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { spawnSync } = require('node:child_process');
const { install } = require('../desktop-v5-patch');

function fixture() {
  const scratch = 'C:/Users/15PRO/.gemini/antigravity/brain/592af58c-9541-46b9-add1-3b06df577682/scratch';
  fs.mkdirSync(scratch, { recursive: true });
  const dir = fs.mkdtempSync(path.join(scratch, 'desktop-v5-'));
  const put = (relative, contents) => {
    const file = path.join(dir, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, contents);
  };
  put('src/core/bootstrap.js', `  let taskIsRunning = false;
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
    mainWindow = createWindow(config, getIconPath);
    mainWindow.on('close', (event) => {
      if (ctx.isRunning()) {
        event.preventDefault();
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('app-close-blocked', { reason: 'running' });
        }
        return;
      }
      /* averis-close-chat-v2 */
      event.preventDefault();
    });`);
  put('src/core/window.js', "titleBarOverlay: { color: '#fff', symbolColor: '#000', height: 40 }");
  put('src/ipc/system.js', `  ipcMain.on('averis-set-titlebar', (event, mode) => {
    const win = ctx.getMainWindow();
    if (win) win.setTitleBarOverlay({ color: '#fff', symbolColor: '#000', height: 40 });
  });
  ipcMain.handle('force-close-app', async () => { app.quit(); });`);
  put('src/services/task/runner.js', `        if(identity)payload={...payload,...identity};
        const w = ctx.getMainWindow();
        if (w && !w.isDestroyed()) w.webContents.send('agent-event', { type, payload });`);
  return dir;
}

test('install wires the running-task tray path and scoped notifications', () => {
  const dir = fixture();
  try {
    assert.equal(install(dir), true);
    const read = relative => fs.readFileSync(path.join(dir, relative), 'utf8');
    const bootstrap = read('src/core/bootstrap.js');
    assert.match(bootstrap, /averis-tray-state-v1/);
    assert.match(bootstrap, /averis-tray-bootstrap-v1/);
    assert.match(bootstrap, /quitApp: \(\) => app\.quit\(\)/);
    assert.match(bootstrap, /averis-tray-second-instance-v1/);
    assert.match(bootstrap, /mainWindow\.show\(\); \/\* averis-tray-second-instance-v1 \*\//);
    assert.match(bootstrap, /averis-tray-close-v1/);
    assert.match(bootstrap, /event\.preventDefault\(\)/);
    assert.match(bootstrap, /trayWindowHidden = true/);
    assert.match(bootstrap, /averis-close-chat-v2/); // Keep the non-running dirty-save handshake.
    const tray = read('src/core/averis-tray.js');
    assert.match(tray, /const quit = \(\) => \{/);
    assert.match(tray, /任务仍在运行/);
      assert.match(tray, /return false/);
      assert.doesNotMatch(tray, /ctx\.setTaskState/);
      assert.doesNotMatch(tray, /退出并停止任务/);
      assert.match(tray, /win\.show\(\); win\.close\(\)/);
    assert.match(tray, /TEAM_REVIEW_PENDING/);
    assert.match(tray, /body: 'Averis 后台任务状态已更新。'/); // Do not expose task payloads.
    assert.match(read('src/services/task/runner.js'), /payload\.status === 'waiting_material'/);
    assert.match(read('src/services/task/runner.js'), /trayType === 'waiting_material'/);
    assert.match(read('src/services/task/runner.js'), /completionStatus === 'TEAM_REVIEW_PENDING'/);
    assert.match(read('src/services/task/runner.js'), /averis-tray-notify-v1/);
    assert.match(read('src/core/window.js'), /height: 40/);
    assert.match(read('src/ipc/system.js'), /height: 40 \/\* averis-tray-theme-overlay-v1 \*\//);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('tray menu callbacks resolve and never force-exit a running task', () => {
  const dir = fixture();
  try {
    install(dir);
    const moduleFile = path.join(dir, 'src/core/averis-tray.js');
    const fake = { menu: null, warningCalls: 0, quitCalls: 0, showCalls: 0, closeCalls: 0, notifications: [] };
    class MockTray {
      setToolTip() {}
      setContextMenu(menu) { fake.menu = menu; }
      on() {}
      destroy() {}
    }
    class MockNotification {
      constructor(options) { this.options = options; fake.notifications.push(this); }
      static isSupported() { return true; }
      on() {}
      show() { this.shown = true; }
    }
    const electron = {
      Tray: MockTray,
      Menu: { buildFromTemplate: items => items },
      nativeImage: { createEmpty: () => ({}) },
      Notification: MockNotification,
      dialog: { showMessageBoxSync() { fake.warningCalls++; return 0; } }
    };
    const module = { exports: {} };
    const code = fs.readFileSync(moduleFile, 'utf8');
    vm.runInNewContext(code, {
      module, exports: module.exports, __dirname: path.dirname(moduleFile),
      require: name => name === 'electron' ? electron : require(name)
    }, { filename: moduleFile });
    let running = true;
    const win = {
      isDestroyed: () => false, isMinimized: () => false,
      show() { fake.showCalls++; }, focus() {}, close() { fake.closeCalls++; }, restore() {}
    };
    const tray = module.exports.create({
      getMainWindow: () => win, isRunning: () => running,
      quitApp() { fake.quitCalls++; }
    });
    tray.ensureVisible();
    assert.equal(fake.menu.length, 3);
    assert.equal(fake.menu[2].label, '退出 Averis…');
    assert.equal(fake.menu[2].click(), false);
    assert.equal(fake.warningCalls, 1);
    assert.equal(fake.quitCalls, 0);
    assert.equal(fake.closeCalls, 0);
    module.exports.notify('waiting_material', { status: 'waiting_material' });
    assert.equal(fake.notifications.length, 1);
    assert.equal(fake.notifications[0].options.title, '等待补充材料');
    module.exports.notify('state', { status: 'running' });
    assert.equal(fake.notifications.length, 1);
    running = false;
    assert.equal(fake.menu[2].click(), true);
    assert.equal(fake.showCalls, 1);
    assert.equal(fake.closeCalls, 1); // Existing close/dirty-save handshake remains in charge.
    assert.equal(fake.quitCalls, 0);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('installer patches a synthetic fixture from the actual cached kernel sources', () => {
  const dir = fixture();
  try {
    const relatives = ['src/core/bootstrap.js', 'src/core/window.js', 'src/ipc/system.js', 'src/services/task/runner.js'];
    for (const relative of relatives) {
      fs.copyFileSync(path.join(__dirname, '..', 'dist', 'kernel', relative), path.join(dir, relative));
    }
    const read = relative => fs.readFileSync(path.join(dir, relative), 'utf8');
    const write = (relative, value) => fs.writeFileSync(path.join(dir, relative), value);

    // The checked-in cache may already have an earlier tray patch. Reconstruct the
    // actual post-make.js/pre-desktop-patch source in the isolated fixture only.
    let bootstrap = read('src/core/bootstrap.js');
    bootstrap = bootstrap.replace(/\n  let trayWindowHidden = false; \/\* averis-tray-state-v1 \*\/\n  let trayCloseExplained = false;\n  let tray = null;/, '');
    bootstrap = bootstrap.replace(/\n    tray = require\('\.\/averis-tray'\)[^\r\n]*\r?\n    tray\.attach\(mainWindow\); \/\* averis-tray-bootstrap-v1 \*\//, '');
    bootstrap = bootstrap.replace(/\n\s*mainWindow\.show\(\); \/\* averis-tray-second-instance-v1 \*\//, '');
    const closeStart = bootstrap.indexOf('      if (ctx.isRunning()) {', bootstrap.indexOf("mainWindow.on('close'"));
    let dirtyHandshake = bootstrap.indexOf('      if (ctx.hasPaperDirty()) {', closeStart);
    if (dirtyHandshake < 0) {
      const chatGuardStart = bootstrap.indexOf('      /* averis-close-chat-v2 */', closeStart);
      const closeListenerEnd = bootstrap.indexOf('\n    });', chatGuardStart);
      assert.ok(chatGuardStart > closeStart && closeListenerEnd > chatGuardStart, 'current cached close handshake can be reconstructed');
      const paperGuard = `      if (ctx.hasPaperDirty()) {
        event.preventDefault();
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('app-close-request', {});
        }
        return;
      }
`;
      bootstrap = bootstrap.slice(0, chatGuardStart) + paperGuard + bootstrap.slice(closeListenerEnd + 1);
      dirtyHandshake = bootstrap.indexOf('      if (ctx.hasPaperDirty()) {', closeStart);
    }
    assert.ok(closeStart >= 0 && dirtyHandshake > closeStart, 'actual close guard and dirty handshake exist');
    const originalGuard = `      if (ctx.isRunning()) {
        event.preventDefault();
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('app-close-blocked', { reason: 'running' });
        }
        return;
      }
`;
    bootstrap = bootstrap.slice(0, closeStart) + originalGuard + bootstrap.slice(dirtyHandshake);
    write('src/core/bootstrap.js', bootstrap);
    write('src/core/window.js', read('src/core/window.js').replace('/* averis-tray-titlebar-v1 */ ', ''));
    let system = read('src/ipc/system.js').replace(' /* averis-tray-theme-overlay-v1 */', '');
    if (!system.includes("ipcMain.on('averis-set-titlebar'")) {
      system = system.replace('function register(ctx) {', `function register(ctx) {
  ipcMain.on('averis-set-titlebar', (event, mode) => {
    const win = ctx.getMainWindow();
    if (win && !win.isDestroyed() && typeof win.setTitleBarOverlay === 'function') {
      const dark = mode === 'dark';
      win.setTitleBarOverlay({ color: dark ? '#0f1115' : '#ffffff', symbolColor: dark ? '#f1f3f4' : '#202124', height: 40 });
    }
  });`);
    }
    write('src/ipc/system.js', system);
    let taskRunner = read('src/services/task/runner.js').replace(/\n\s*const trayType =[^\r\n]*\r?\n\s*if \(trayType ===[^\r\n]*averis-tray-notify-v1[^\r\n]*\r?\n/, '\n');
    taskRunner = taskRunner.replace(/\r\n/g, '\n').replace(/\n/g, '\r\n');
    write('src/services/task/runner.js', taskRunner);
    const trayModule = path.join(dir, 'src/core/averis-tray.js');
    if (fs.existsSync(trayModule)) fs.rmSync(trayModule);

    assert.equal(install(dir), true);
    const patchedBootstrap = read('src/core/bootstrap.js');
    assert.ok(read('src/services/task/runner.js').includes('\r\n'), 'runner patch preserves Windows CRLF line endings');
    assert.match(patchedBootstrap, /if \(ctx\.isRunning\(\)\) \{\s*event\.preventDefault\(\); \/\* averis-tray-close-v1 \*\/[\s\S]*?trayWindowHidden = true;[\s\S]*?mainWindow\.hide\(\)/);
    assert.doesNotMatch(patchedBootstrap, /app-close-blocked/);
    assert.ok(patchedBootstrap.includes('if (ctx.hasPaperDirty()) {'), 'dirty-close handshake remains');
    assert.ok(patchedBootstrap.includes("send('app-close-request', {})"), 'dirty-close request remains');
    assert.match(patchedBootstrap, /mainWindow\.show\(\); \/\* averis-tray-second-instance-v1 \*\/[\s\S]*?mainWindow\.focus\(\)/);
    assert.match(read('src/core/window.js'), /titleBarOverlay:[^\n]*height:\s*40/);
    assert.match(read('src/ipc/system.js'), /height:\s*40 \/\* averis-tray-theme-overlay-v1 \*\//);
    assert.match(read('src/services/task/runner.js'), /payload\.status === 'waiting_material'/);
    assert.match(read('src/services/task/runner.js'), /completionStatus === 'TEAM_REVIEW_PENDING'/);

    const outputs = [...relatives, 'src/core/averis-tray.js'];
    for (const relative of outputs) {
      const result = spawnSync(process.execPath, ['--check', path.join(dir, relative)], { encoding: 'utf8' });
      assert.equal(result.status, 0, `${relative}: ${result.stderr || result.stdout}\n${read(relative).split(/\r?\n/).slice(320, 334).join('\n')}`);
    }
    const once = outputs.map(read);
    assert.equal(install(dir), true);
    assert.deepEqual(outputs.map(read), once, 'actual-source installation is idempotent');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});


test('install is idempotent', () => {
  const dir = fixture();
  try {
    install(dir);
    const files = [
      'src/core/bootstrap.js', 'src/core/window.js', 'src/ipc/system.js',
      'src/services/task/runner.js', 'src/core/averis-tray.js'
    ];
    const once = files.map(relative => fs.readFileSync(path.join(dir, relative), 'utf8'));
    install(dir);
    assert.deepEqual(files.map(relative => fs.readFileSync(path.join(dir, relative), 'utf8')), once);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('install rejects incomplete kernels without weakening the close guard', () => {
  const dir = fixture();
  try {
    const bootstrap = path.join(dir, 'src/core/bootstrap.js');
    const invalid = fs.readFileSync(bootstrap, 'utf8').replace('        event.preventDefault();', '        // missing preventDefault');
    fs.writeFileSync(bootstrap, invalid);
    assert.throws(() => install(dir), /running close guard/);
    assert.equal(fs.readFileSync(bootstrap, 'utf8'), invalid);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
