'use strict';
// Averis 启动提速 + Win11 圆角窗口补丁（幂等字符串替换）。
// 1) 窗口改为 ready-to-show 再显示：用户第一眼即完整界面，不再先看空窗；
// 2) V8 代码缓存：重复启动跳过 JS 全量编译；
// 3) 完整性校验改为「后台异步 + size/mtime 缓存」：启动零哈希 IO，
//    且修复 asar 虚拟目录导致 readFileSync 永远 ENOENT 的失效问题；
//    --strict-integrity 仍同步 fail-closed；
// 4) Win11 DWM 圆角窗口（异步 powershell 调用，不阻塞启动）；
// 5) 原生窗口底色/标题栏按钮色对齐 Apple 风格新配色。

function patchWindowFastShow(source) {
  if (!source.includes('averis-fast-show-v1')) {
    source = source.replace('    show: true,', '    show: false, /* averis-fast-show-v1 */');
    source = source.replace(
      '  attachWindowState(win); /* averis-window-state-v1 */',
      '  attachWindowState(win); /* averis-window-state-v1 */\n' +
      '  win.once(\'ready-to-show\', () => { try { if (!win.isDestroyed()) { win.show(); setTimeout(() => roundWindowCorners(win), 1200); } } catch (_) {} }); /* averis-fast-show-v1 */\n' +
      '  setTimeout(() => { try { if (!win.isDestroyed() && !win.isVisible()) { win.show(); setTimeout(() => roundWindowCorners(win), 1200); } } catch (_) {} }, 2500); /* averis-fast-show-fallback */');
    source = source.replace(
      'function createWindow(config, getIconPath) {',
      '// Averis：隐藏窗口期间不节流渲染，保证 ready-to-show 尽快触发\n' +
      'require(\'electron\').app.commandLine.appendSwitch(\'disable-backgrounding-occluded-windows\'); /* averis-fast-show-v2 */\n' +
      'require(\'electron\').app.commandLine.appendSwitch(\'disable-renderer-backgrounding\'); /* averis-fast-show-v2 */\n\n' +
      '// Averis：Win11 圆角窗口（DWM 角偏好；异步执行，不阻塞启动）\n' +
      'function roundWindowCorners(win) {\n' +
      '  if (process.platform !== \'win32\') return;\n' +
      '  try {\n' +
      '    const buf = win.getNativeWindowHandle();\n' +
      '    const hwnd = Number(buf.readBigUInt64LE(0));\n' +
      '    const ps = \'Add-Type -Namespace W -Name D -MemberDefinition \\\'[DllImport("dwmapi.dll")] public static extern int DwmSetWindowAttribute(IntPtr h, int a, ref int v, int s);\\\'; $v = 2; [W.D]::DwmSetWindowAttribute([IntPtr]\' + hwnd + \', 33, [ref]$v, 4) | Out-Null\';\n' +
      '    require(\'child_process\').spawn(\'powershell.exe\', [\'-NoProfile\', \'-NonInteractive\', \'-Command\', ps], { stdio: \'ignore\', windowsHide: true }).unref();\n' +
      '  } catch (_) {}\n' +
      '} /* averis-round-corners-v1 */\n\n' +
      'function createWindow(config, getIconPath) {');
  }
  if (!source.includes('averis-v8-cache-v1')) {
    source = source.replace(
      '      plugins: true, // Averis：Chromium PDF 查看器，编辑器内联预览',
      '      plugins: true, // Averis：Chromium PDF 查看器，编辑器内联预览\n      v8CacheOptions: \'code\', /* averis-v8-cache-v1 */');
  }
  // 迁移：已含 v1 的缓存内核补上防节流与延迟圆角（v2）
  if (source.includes('averis-fast-show-v1') && !source.includes('averis-fast-show-v2')) {
    source = source.replace(
      '      v8CacheOptions: \'code\', /* averis-v8-cache-v1 */',
      '      v8CacheOptions: \'code\', /* averis-v8-cache-v1 */\n      backgroundThrottling: false, /* averis-fast-show-v2 */');
    source = source.split('win.show(); roundWindowCorners(win);').join('win.show(); setTimeout(() => roundWindowCorners(win), 1200);');
    source = source.replace(
      '// Averis：Win11 圆角窗口（DWM 角偏好；异步执行，不阻塞启动）',
      '// Averis：隐藏窗口期间不节流渲染，保证 ready-to-show 尽快触发\n' +
      'require(\'electron\').app.commandLine.appendSwitch(\'disable-backgrounding-occluded-windows\'); /* averis-fast-show-v2 */\n' +
      'require(\'electron\').app.commandLine.appendSwitch(\'disable-renderer-backgrounding\'); /* averis-fast-show-v2 */\n\n' +
      '// Averis：Win11 圆角窗口（DWM 角偏好；异步执行，不阻塞启动）');
  }
  if (!source.includes('backgroundThrottling: false')) {
    source = source.replace(
      '      v8CacheOptions: \'code\', /* averis-v8-cache-v1 */',
      '      v8CacheOptions: \'code\', /* averis-v8-cache-v1 */\n      backgroundThrottling: false, /* averis-fast-show-v2 */');
  }
  // 归一：实验期曾改回 show:true 的缓存内核恢复为整帧就绪后显示
  source = source.replace('show: true, /* averis-fast-show-v1 */', 'show: false, /* averis-fast-show-v1 */');
  // powershell 调用统一加 Bypass，避免执行策略拦截 DWM 圆角设置
  source = source.split("['-NoProfile', '-NonInteractive', '-Command', ps]").join("['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', ps]");
  return source;
}

function patchIntegrityAsync(source) {
  if (!source.includes('_averisAsarGuard') || source.includes('_averisAsarAsync')) return source;
  const block =
    '// Averis：完整性校验（默认后台异步 + size/mtime 缓存，不阻塞启动；--strict-integrity 同步 fail-closed）\n' +
    'function verifyAsarIntegrity() {\n' +
    '  if (process.argv.includes(\'--dev\')) return true;\n' +
    '  const strict = process.argv.includes(\'--strict-integrity\');\n' +
    '  const raw = (fn) => { const prev = process.noAsar; process.noAsar = true; try { return fn(); } finally { process.noAsar = prev; } };\n' +
    '  const check = () => {\n' +
    '    const asar = path.join(process.resourcesPath, \'app.asar\');\n' +
    '    const manifest = fs.readFileSync(asar + \'.sha256\', \'utf8\').trim().split(/\\s+/)[0];\n' +
    '    if (!/^[a-f0-9]{64}$/.test(manifest)) throw new Error(\'invalid manifest\');\n' +
    '    const st = raw(() => fs.statSync(asar));\n' +
    '    const cacheFile = path.join(app.getPath(\'userData\'), \'asar-integrity.json\');\n' +
    '    let cache = null;\n' +
    '    try { cache = JSON.parse(fs.readFileSync(cacheFile, \'utf8\')); } catch (_) {}\n' +
    '    if (cache && cache.size === st.size && cache.mtimeMs === st.mtimeMs && cache.sha === manifest) return true;\n' +
    '    const h = require(\'crypto\').createHash(\'sha256\').update(raw(() => fs.readFileSync(asar))).digest(\'hex\');\n' +
    '    if (h !== manifest) throw new Error(\'hash mismatch\');\n' +
    '    try { fs.writeFileSync(cacheFile, JSON.stringify({ size: st.size, mtimeMs: st.mtimeMs, sha: h })); } catch (_) {}\n' +
    '    return true;\n' +
    '  };\n' +
    '  if (strict) {\n' +
    '    try { return check(); } catch (e) {\n' +
    '      try { startupLog(\'[security] integrity check failed: \' + (e && e.message)); } catch (_) {}\n' +
    '      try { dialog.showErrorBox(\'完整性校验失败\', \'程序核心文件已损坏或被修改，出于安全考虑拒绝启动。\\n请重新安装 Averis（你的项目与数据不会被删除）。\'); } catch (_) {}\n' +
    '      return false;\n' +
    '    }\n' +
    '  }\n' +
    '  setTimeout(() => {\n' +
    '    try { check(); startupLog(\'[security] integrity ok (background)\'); }\n' +
    '    catch (e) { try { startupLog(\'[security] integrity check failed: \' + (e && e.message) + \' (non-strict: continue)\'); } catch (_) {} }\n' +
    '  }, 1500); /* _averisAsarAsync */\n' +
    '  return true;\n' +
    '} /* _averisAsarGuard */';
  return source.replace(/\/\/ Averis：完整性校验[\s\S]*?\/\* _averisAsarGuard \*\//, block);
}

function patchNativePalette(source) {
  return source
    .replace(/#121C30/g, '#1C1C1E')
    .replace(/#9DC0F8/g, '#F5F5F7')
    .replace(/#123A75/g, '#1D1D1F')
    .replace(/#0A1120/g, '#1C1C1E')
    .replace(/#F4F7FC/g, '#F5F5F7');
}

module.exports = { patchWindowFastShow, patchIntegrityAsync, patchNativePalette };