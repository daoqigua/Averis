#!/usr/bin/env node
/* SPDX-License-Identifier: MIT */
// Copyright (C) 2026 Averis authors — 核心代码采用 MIT License，第三方声明见 NOTICE / LICENSING.md

'use strict';
/* ============================================================
   Averis 一条龙构建 —— build + deploy + brand 合一（ponytail）
   内核（Parse 的 app/）只在首次或 --kernel 时准备，之后增量：
     覆盖 4 个前端文件 → 重打 asar → 部署 exe → rcedit 品牌化
   用法：node make.js [--kernel] [--build-only] [--native]
     --kernel  强制重新从 Parse 内核重建（改了 preload/src 时用）
     --build-only  只生成 dist/resources/app.asar，不写入当前 Averis-app
   ============================================================ */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');

// 完全自包含：构建只读项目自有 vendor/ 与成品目录，绝不读外部内核目录。
// vendor/ 为一次性拷贝的构建资产（内核 pristine 源码 / Electron 运行时 / rcedit / asar 依赖）。
const ROOT = __dirname;
const RELEASE_VERSION = '5.1.1';
const VENDOR = path.join(ROOT, 'vendor');
const PARSE = path.join(VENDOR, 'electron');   // Electron 运行时文件 + 基础 exe（自有副本）
const PARSE_SRC = VENDOR;
const KERNEL = path.join(ROOT, 'dist', 'kernel');      // 缓存内核（app/）
const RES = path.join(ROOT, 'dist', 'resources');      // asar 输出
const ASAR = path.join(RES, 'app.asar');
const APP = path.join(ROOT, 'Averis-app');             // 成品目录
const FRONT = ['index.html', 'styles.css', 'app.js', 'bridge.js', 'chart-library.js', 'tokens.css'];
const RCEDIT = path.join(VENDOR, 'rcedit-x64.exe');
const ICON = path.join(ROOT, 'brand', 'icon.ico');   // 单一图标源（与 brandAssets 同源）

const asar = require(require.resolve('@electron/asar', { paths: [path.join(VENDOR, 'node_modules')] }));
const sha256 = p => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
function buildReleaseManifest({ version, asarPath, exePath, builtAt = new Date().toISOString() }) {
  if (!asarPath || !fs.existsSync(asarPath) || !fs.statSync(asarPath).isFile()) throw new Error('发布清单缺少有效的 app.asar');
  if (!exePath || !fs.existsSync(exePath) || !fs.statSync(exePath).isFile()) throw new Error('发布清单缺少有效的可执行文件');
  return { name: 'Averis', version, asarSha256: sha256(asarPath), exeSha256: sha256(exePath), exePath, builtAt };
}
const kernelReady = () => fs.existsSync(path.join(KERNEL, 'preload.js')) && fs.existsSync(path.join(KERNEL, 'src'));

// 每次构建都对缓存内核打补丁，确保 Averis 与 Parse 完全隔离，--kernel 重建后也不丢失。
// 全部为字符串替换，幂等。
function patchKernel() {
  const edits = [];

  // 1) 窗口按钮：高度对齐 Averis 标题栏(52px)，底色随系统深/浅色，避免深色启动白闪
  const win = path.join(KERNEL, 'src/core/window.js');
  if (fs.existsSync(win)) {
    edits.push([win, s => s.replace(/const \{ BrowserWindow \} = require\('electron'\);/,
      "const { BrowserWindow, nativeTheme } = require('electron');")]);
    edits.push([win, s => s.replace(/titleBarOverlay:\s*\{[^}]*\}/,
      "titleBarOverlay: { color: '#ffffff', symbolColor: '#202124', height: 40 }")]);
    edits.push([win, s => s.replace(/backgroundColor: '#ffffff',/,
      "backgroundColor: '#ffffff',")]);
  }

  // 1b) 主题同步通道：渲染层切换深/浅色时更新原生窗口按钮底色（幂等）
  const sys = path.join(KERNEL, 'src/ipc/system.js');
  if (fs.existsSync(sys)) {
    edits.push([sys, s => s.includes('averis-set-titlebar') ? s : s.replace('function register(ctx) {',
      "function register(ctx) {\n" +
      "  // Averis：渲染层主题 → 原生标题栏按钮底色\n" +
      "  ipcMain.on('averis-set-titlebar', (event, mode) => {\n" +
      "    try {\n" +
      "      const win = ctx.getMainWindow();\n" +
      "      if (win && !win.isDestroyed() && typeof win.setTitleBarOverlay === 'function') {\n" +
      "        const dark = mode === 'dark';\n" +
      "        win.setTitleBarOverlay({ color: dark ? '#0f1115' : '#ffffff', symbolColor: dark ? '#f1f3f4' : '#202124', height: 40 });\n" +
      "      }\n" +
      "    } catch (e) { /* 忽略：不影响求解 */ }\n" +
      "  });\n")]);
  }
  const pre = path.join(KERNEL, 'preload.js');
  if (fs.existsSync(pre)) {
    edits.push([pre, s => s.includes('onAverisAgentEvent:') ? s : s.replace(
      "  onAgentEvent: (callback) => {",
      "  onAverisAgentEvent: (callback) => {\n    if (typeof callback !== 'function') return () => {};\n    const handler = (_event, data) => { try { callback(data); } catch (e) { console.error('[preload] Averis event listener error:', e); } };\n    ipcRenderer.on('agent-event', handler);\n    return () => ipcRenderer.removeListener('agent-event', handler);\n  },\n  onAgentEvent: (callback) => {"
    )]);
    edits.push([pre, s => s.includes('setTitleBarTheme') ? s : s.replace(
      "  setWsMode: (mode) => ipcRenderer.invoke('set-ws-mode', mode),",
      "  setWsMode: (mode) => ipcRenderer.invoke('set-ws-mode', mode),\n  setTitleBarTheme: (mode) => ipcRenderer.send('averis-set-titlebar', mode),")]);
    edits.push([pre, s => s.includes('averisApiProbe') ? s : s.replace(
      "  setTitleBarTheme: (mode) => ipcRenderer.send('averis-set-titlebar', mode),",
      "  setTitleBarTheme: (mode) => ipcRenderer.send('averis-set-titlebar', mode),\n  averisApiProbe: (cfg) => ipcRenderer.invoke('averis-api-probe', cfg),")]);
  }

  // 1.9) 编辑器工作台：主窗口启用 Chromium PDF 查看器（内联预览）+ 免对话框 Word/PDF 导出 IPC（幂等）
  if (fs.existsSync(win)) {
    edits.push([win, s => s.includes('plugins: true') ? s : s.replace(
      "      contextIsolation: true,\n      nodeIntegration: false,\n      sandbox: false,\n    },",
      "      contextIsolation: true,\n      nodeIntegration: false,\n      sandbox: false,\n      plugins: true, // Averis：Chromium PDF 查看器，编辑器内联预览\n    },")]);
  }
  const wr = path.join(KERNEL, 'src', 'ipc', 'write.js');
  if (fs.existsSync(wr)) {
    edits.push([wr, s => s.includes('averis-export-word') ? s : s.replace(
      "  ipcMain.handle('write-export-word', async (event, projectPath) => {",
      `  // Averis：免对话框 Word 导出（固定输出到项目 导出/论文.docx），日志复用 word-export-log 通道
  ipcMain.handle('averis-export-word', async (event, projectPath, mainRelative) => {
    try {
      if (!projectPath || typeof projectPath !== 'string') return { success: false, error: '缺少项目路径' };
      const fs = require('fs'); const path = require('path');
      const roots = [getRootDir(), ...(ctx.workspace?.getWorkspaceRoots?.() || []), require('electron').app.getPath('userData')];
      const guard = require('../core/path-guard');
      if (!guard.isInsideAny(fs.realpathSync(projectPath), roots)) return { success: false, error: '只能导出工作区内的项目' };
      const outDir = path.join(projectPath, '导出');
      if (fs.existsSync(outDir) && fs.lstatSync(outDir).isSymbolicLink()) return { success: false, error: '导出目录不能是链接' };
      fs.mkdirSync(outDir, { recursive: true });
      const dest = path.join(outDir, '论文.docx');
      const win = event.sender ? event.sender.getOwnerBrowserWindow() : null;
      const sendLog = (m) => { try { if (win && !win.isDestroyed()) win.webContents.send('word-export-log', m); } catch (e) {} };
      sendLog('开始导出（Averis 免对话框管线）...');
      const result = await require('../services/word-export').exportWord(projectPath, dest, sendLog, mainRelative);
      if (result && result.success) { result.path = result.outputPath || dest; sendLog('导出完成：' + result.path); }
      return result;
    } catch (e) { return { success: false, error: e.message }; }
  });
  // Averis：PDF 复制到系统下载目录（免选择文件夹对话框；同名自动 _1/_2 序号，不覆盖）
  ipcMain.handle('averis-download-pdf', async (_evt, pdfPath) => {
    try {
      const fs = require('fs'); const path = require('path');
      if (!pdfPath || !fs.existsSync(pdfPath)) return { success: false, error: 'PDF 不存在，请先编译' };
      let dest = path.join(require('electron').app.getPath('downloads'), path.basename(pdfPath));
      if (fs.existsSync(dest)) {
        const ext = path.extname(dest); const stem = dest.slice(0, dest.length - ext.length);
        let i = 1; while (fs.existsSync(stem + '_' + i + ext)) i++;
        dest = stem + '_' + i + ext;
      }
      fs.copyFileSync(pdfPath, dest);
      return { success: true, path: dest };
    } catch (e) { return { success: false, error: e.message }; }
  });
  ipcMain.handle('write-export-word', async (event, projectPath) => {`)]);
    // 迁移：早期补丁把 docx 输出到 转word（内核临时目录，导出后被整目录删除）→ 改到 导出/
    edits.push([wr, s => s.includes("path.join(projectPath, '转word')")
      ? s.replace("const outDir = path.join(projectPath, '转word');", "const outDir = path.join(projectPath, '导出'); // 不能放 转word：内核导出成功后会整目录删除该临时目录")
        .replace('（固定输出到项目 转word/论文.docx）', '（固定输出到项目 导出/论文.docx）')
      : s]);
    // 迁移：早期模板 result.path 固定 dest，忽略内核「目标被占用→另存 _导出」的真实路径（C4②）
    edits.push([wr, s => s.includes('result.path = dest;')
      ? s.replace("if (result && result.success) { result.path = dest; sendLog('导出完成：' + dest); }",
                  "if (result && result.success) { result.path = result.outputPath || dest; sendLog('导出完成：' + result.path); }")
      : s]);
    // 迁移：PDF 下载同名覆盖 → 自动 _1/_2 序号（C8③）
    edits.push([wr, s => s.includes("const dest = path.join(require('electron').app.getPath('downloads'), path.basename(pdfPath));")
      ? s.replace(`      const dest = path.join(require('electron').app.getPath('downloads'), path.basename(pdfPath));
      fs.copyFileSync(pdfPath, dest);`,
`      let dest = path.join(require('electron').app.getPath('downloads'), path.basename(pdfPath));
      if (fs.existsSync(dest)) {
        const ext = path.extname(dest); const stem = dest.slice(0, dest.length - ext.length);
        let i = 1; while (fs.existsSync(stem + '_' + i + ext)) i++;
        dest = stem + '_' + i + ext;
      }
      fs.copyFileSync(pdfPath, dest);`)
      : s]);
  }
  if (fs.existsSync(pre)) {
    edits.push([pre, s => s.includes('averisExportWord') ? s : s.replace(
      "  averisApiProbe: (cfg) => ipcRenderer.invoke('averis-api-probe', cfg),",
      "  averisApiProbe: (cfg) => ipcRenderer.invoke('averis-api-probe', cfg),\n  averisExportWord: (projectPath, mainRelative) => ipcRenderer.invoke('averis-export-word', projectPath, mainRelative),\n  averisDownloadPdf: (pdfPath) => ipcRenderer.invoke('averis-download-pdf', pdfPath),")]);
  }

  // 1.8) 端点探针 IPC：测延迟 / 测缓存命中（主进程发请求，避开渲染层 CORS；不记录用量）
  const set = path.join(KERNEL, 'src', 'ipc', 'settings.js');
  if (fs.existsSync(set)) {
    edits.push([set, s => s.includes('averis-api-probe') ? s : s.replace(
      "  ipcMain.handle('get-usage-stats', async () => {",
      `  // ── Averis 端点探针：latency = 最小请求计时；cache = 相同长提示连发两次读第二次 usage ──
  ipcMain.handle('averis-api-probe', async (_evt, cfg) => {
    if (cfg && cfg.useStoredConnection) {
      let c;
      try { c=require('../services/workbench-service').getPrivateConnection(cfg); }
      catch(e) { return {success:false,error:e.message}; }
      if(!c)return {success:false,error:'本机连接不存在'};
      // Keep the encrypted secret authoritative, but preserve non-empty draft endpoint/model/format values.\n      cfg={...cfg,base:cfg.base||c.apiBase,key:c.apiKey,model:cfg.model||c.apiModel,format:cfg.format||c.apiFormat};
    }
    const mode = cfg && cfg.mode === 'cache' ? 'cache' : 'latency';
    const base = String((cfg && cfg.base) || '').trim().replace(/\\/+$/, '');
    const key = String((cfg && cfg.key) || '').trim();
    const model = String((cfg && cfg.model) || '').trim();
    const anthropic = (cfg && cfg.format) === 'anthropic';
    const responses = (cfg && cfg.format) === 'responses';
    if (!base || !key || !model) return { success: false, error: '请先填写 Base URL、Key 与模型' };
    const pad = '数模缓存探针：请只回复 ok。' + '这是一段用于测试上下文缓存的重复背景资料。'.repeat(90);
    async function once(prompt) {
      const t0 = Date.now();
      const url = anthropic ? (base.endsWith('/v1') ? base + '/messages' : base + '/v1/messages') : base + (responses?'/responses':'/chat/completions');
      const headers = anthropic
        ? { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' }
        : { 'content-type': 'application/json', authorization: 'Bearer ' + key };
      const body = responses ? {model,input:prompt,max_output_tokens:16,stream:false,store:false} : anthropic
        ? { model, max_tokens: 1, messages: [{ role: 'user', content: prompt }] }
        : { model, max_tokens: 1, stream: false, messages: [{ role: 'user', content: prompt }] };
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), 30000);
      try {
        const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body), signal: ctl.signal });
        const ms = Date.now() - t0;
        const text = await res.text();
        let json = null; try { json = JSON.parse(text); } catch (e) {}
        if (!res.ok) {
          const em = json && json.error && (json.error.message || json.error.code);
          return { ok: false, ms, status: res.status, error: em || (json && json.message) || text.slice(0, 160) };
        }
        return { ok: true, ms, status: res.status, usage: (json && json.usage) || null };
      } catch (e) {
        return { ok: false, ms: Date.now() - t0, error: e && e.name === 'AbortError' ? '超时（30s）' : String((e && e.message) || e) };
      } finally { clearTimeout(timer); }
    }
    if (mode === 'latency') {
      const r = await once('ping');
      return r.ok ? { success: true, mode, ms: r.ms, status: r.status } : { success: false, mode, ms: r.ms, status: r.status, error: r.error };
    }
    const a = await once(pad);
    if (!a.ok) return { success: false, mode, error: a.error, status: a.status };
    const b = await once(pad);
    if (!b.ok) return { success: false, mode, error: b.error, status: b.status };
    const u = b.usage || {};
    let hit = null, miss = null;
    if (u.prompt_cache_hit_tokens != null) { hit = u.prompt_cache_hit_tokens; miss = u.prompt_cache_miss_tokens != null ? u.prompt_cache_miss_tokens : null; }
    else if (u.prompt_tokens_details && u.prompt_tokens_details.cached_tokens != null) { hit = u.prompt_tokens_details.cached_tokens; miss = u.prompt_tokens != null ? u.prompt_tokens - hit : null; }
    else if (u.cache_read_input_tokens != null) { hit = u.cache_read_input_tokens; miss = u.input_tokens != null ? u.input_tokens - hit : null; }
    return { success: true, mode, ms1: a.ms, ms2: b.ms, hit, miss, usage: u };
  });

  ipcMain.handle('get-usage-stats', async () => {`)]);
  }

  // 2) 数据目录：锁定 averis-1.0.0（显示版本升级不迁移用户数据，老用户配置/项目不丢失）
  const dv = path.join(KERNEL, 'src/core/display-version.js');
  if (fs.existsSync(dv)) {
    edits.push([dv, s => s
      .replace(/const DATA_DIR_NAME\s*=.*;/, "const DATA_DIR_NAME = 'averis-1.0.0'; // 数据目录锁定：显示版本升级不迁移用户数据")
      .replace(/const DISPLAY_VERSION\s*=.*;/, "const DISPLAY_VERSION = '5.1.1';")]);
  }

  // 3) 应用标识 / 日志前缀 / 数据目录 / 单实例目录：全部去 parse 化
  const bs = path.join(KERNEL, 'src/core/bootstrap.js');
  if (fs.existsSync(bs)) {
    edits.push([bs, s => s
      .replace(/com\.parse\.desktop/g, 'com.averis.desktop')
      .replace(/parse-startup\.log/g, 'averis-startup.log')
      .replace(/'parse-collab'/g, "'averis-local'")
      .replace(/'parse-' \+ internalVersion/g, "'averis-' + internalVersion")
      .replace(/dialog\.showErrorBox\('parse 启动失败'/g, "dialog.showErrorBox('Averis 启动失败'")]);
  }

  // 4) 运行日志文件名：parse-YYYY → averis-YYYY，清理也只删 averis 自己的
  const lg = path.join(KERNEL, 'src/core/logger.js');
  if (fs.existsSync(lg)) {
    edits.push([lg, s => s
      .replace(/'parse-' \+ hour \+ '\.log'/g, "'averis-' + hour + '.log'")
      .replace(/\^parse-\.\*\\\.log\$/g, '^averis-.*\\.log$')
      .replace(/parse-\$\{hour\}\.log/g, 'averis-${hour}.log')]);
  }

  // 5) .claude-home 兜底目录：parse-x → averis-x
  const ws = path.join(KERNEL, 'src/core/workspace.js');
  if (fs.existsSync(ws)) {
    edits.push([ws, s => s.replace(/'parse-' \+ \(require\('\.\.\/\.\.\/package\.json'\)/g,
      "'averis-' + (require('../../package.json')")]);
  }

  // 6) 启动提速：官方清单校验进程内 memo（asar 只读，一次启动内不变），避免重复全量哈希
  const bm = path.join(KERNEL, 'src/services/builtin-manifest.js');
  if (fs.existsSync(bm)) {
    edits.push([bm, s => s.includes('_manifestMemo') ? s : s.replace(
      "function assertManifest(root) {\n  let m;",
      "const _manifestMemo = new Map();\n" +
      "// 官方树内 symlink 已由 listFiles 全树检查；逐文件再做祖先 lstat walk 是纯冗余开销\n" +
      "function fastPath(root, rel) {\n" +
      "  if (typeof rel !== 'string' || !rel || rel.includes('\\\\') || path.isAbsolute(rel) || rel.split('/').some(x=>!x || x === '..' || x === '.')) throw new Error('RESOURCE_PATH_INVALID');\n" +
      "  const resolved = path.resolve(root, rel);\n" +
      "  if (!resolved.startsWith(path.resolve(root) + path.sep)) throw new Error('RESOURCE_PATH_ESCAPE');\n" +
      "  return resolved;\n" +
      "}\n" +
      "function assertManifest(root) {\n" +
      "  const _k = path.resolve(root);\n" +
      "  if (_manifestMemo.has(_k)) return _manifestMemo.get(_k);\n" +
      "  let m;")]);
    edits.push([bm, s => s.replace(
      "  if (!result.ok) throw new Error('RESOURCE_INTEGRITY: '+result.errors.join('; '));\n  return m;\n}",
      "  if (!result.ok) throw new Error('RESOURCE_INTEGRITY: '+result.errors.join('; '));\n  _manifestMemo.set(_k, m);\n  return m;\n}")]);
    edits.push([bm, s => s.replace(
      "        const file=safePath(prefix,rel);",
      "        const file=(prefix===root)?fastPath(prefix,rel):safePath(prefix,rel);")]);
  }

  // 7) 启动提速：syncCache 快路径。清单版本未变且缓存齐全时，启动不再逐文件哈希缓存；
  //    完整哈希校验在窗口创建后后台补跑，任务快照前强制先完成 → 完整性语义不降级。
  const rr = path.join(KERNEL, 'src/services/resource-resolution.js');
  if (fs.existsSync(rr)) {
    edits.push([rr, s => s.includes('function fullSync()') ? s : s.replace(
      "  function syncCache() {\n    // Hash every cached file; timestamps cannot prove either ownership or content.\n    assertManifest(officialRoot);",
      "  let _bgSync=null;\n" +
      "  function syncCache() {\n" +
      "    // 启动快路径：版本未变 + 缓存齐全 → 跳过启动关键路径上的逐文件哈希\n" +
      "    assertManifest(officialRoot);\n" +
      "    try {\n" +
      "      const prev=JSON.parse(fs.readFileSync(path.join(cacheRoot,'.resource-sync-report.json'),'utf8'));\n" +
      "      if(prev&&prev.manifestVersion===manifest.version&&Array.isArray(prev.conflicts)){\n" +
      "        let complete=true;\n" +
      "        for(const rel of Object.keys(manifest.files)){if(!fs.existsSync(path.join(cacheRoot,rel))){complete=false;break;}}\n" +
      "        if(complete){\n" +
      "          if(!_bgSync)_bgSync=setTimeout(()=>{_bgSync=null;try{fullSync();}catch(e){try{require('../core/logger').warn('[RulesSync] 后台校验失败: '+e.message);}catch(_){}}},6000);\n" +
      "          return Object.assign({},prev,{copied:0,fastPath:true});\n" +
      "        }\n" +
      "      }\n" +
      "    }catch(e){}\n" +
      "    return fullSync();\n" +
      "  }\n" +
      "  function fullSync() {\n    // Hash every cached file; timestamps cannot prove either ownership or content.\n    assertManifest(officialRoot);")]);
    edits.push([rr, s => s.replace(
      "  function snapshotTask(workDir,{solveScheme,paperFormat,templateName=paperFormat,templateSource='official-bundle',templateFiles=[]}) {\n    assertNoLinks(workDir);",
      "  function snapshotTask(workDir,{solveScheme,paperFormat,templateName=paperFormat,templateSource='official-bundle',templateFiles=[]}) {\n    if(_bgSync){clearTimeout(_bgSync);_bgSync=null;fullSync();}\n    assertNoLinks(workDir);")]);
  }

  // 8) 写作规范随任务刷新：老项目里已复制的旧版 论文/写作规范.md 在内容不一致时重写（规则升级即时生效）
  const ruleRes = path.join(KERNEL, 'src/services/task/resource-rules.js');
  if (fs.existsSync(ruleRes)) {
    edits.push([ruleRes, s => s.includes('_averisWritingRefresh') ? s : s.replace(
      "  if(!fs.existsSync(writingDst)){fs.mkdirSync(path.dirname(writingDst),{recursive:true});fs.writeFileSync(writingDst,writing,'utf8');}",
      "  try{const _prev=fs.existsSync(writingDst)?fs.readFileSync(writingDst,'utf8'):null;if(_prev!==writing){fs.mkdirSync(path.dirname(writingDst),{recursive:true});fs.writeFileSync(writingDst,writing,'utf8');}}catch(_){} /* _averisWritingRefresh */")]);
  }

  // 9) 模板精简：构建断言不再要求固定 15 个内置模板；缓存同步按成品清单清理已下架的 main 模板（用户模板不在 main/，不受影响）
  const rrPrune = path.join(KERNEL, 'src/services/resource-resolution.js');
  if (fs.existsSync(rrPrune)) {
    edits.push([rrPrune, s => s.includes('_averisPruneMainTemplates') ? s : s.replace(
      "    writeJson(path.join(cacheRoot,'.resource-sync-report.json'),report);",
      "    // Averis：内置论文主模板以成品清单为准，删除缓存中已下架的内置 main/*.tex\n" +
      "    try{const md=path.join(cacheRoot,'paper/system/main');if(fs.existsSync(md)){for(const f of fs.readdirSync(md)){const rel='paper/system/main/'+f;if(f.endsWith('.tex')&&!manifest.files[rel]){try{fs.rmSync(path.join(md,f),{force:true});}catch(_){}}}}}catch(_){} /* _averisPruneMainTemplates */\n" +
      "    writeJson(path.join(cacheRoot,'.resource-sync-report.json'),report);")]);
  }
  if (fs.existsSync(bm)) {
    edits.push([bm, s => s.includes('_averisTemplateCount') ? s : s.replace(
      "if (templates.length !== 15) throw new Error('RESOURCE_TEMPLATE_COUNT');",
      "if (templates.length < 1) throw new Error('RESOURCE_TEMPLATE_COUNT'); /* _averisTemplateCount */")]);
  }

  // 10) 完成校验：章节只做结构性检查，不再硬编码文件名（兼容 8/9.参考文献、Introduction/References）
  const rnDual = path.join(KERNEL, 'src/services/task/runner.js');
  if (fs.existsSync(rnDual)) {
    edits.push([rnDual, s => {
      if (s.includes('_averisChapterCheckGeneric')) return s;
      const start = s.indexOf('        const requiredChapters =');
      const end = s.indexOf('        if (missingChapters.length > 0)', start);
      if (start < 0 || end < 0) return s;
      const block = [
        "        const missingChapters = [];",
        "        try {",
        "          const _paperTex = fs.readdirSync(paperDir).filter(f => f.endsWith('.tex'));",
        "          const _hasIntro = _paperTex.some(f => /问题重述|问题分析|Introduction/i.test(f));",
        "          const _hasRefs = _paperTex.some(f => /参考文献|References/i.test(f));",
        "          if (_paperTex.length < 2) missingChapters.push('章节 .tex 文件（至少 2 个）');",
        "          if (!_hasIntro) missingChapters.push('问题重述/Introduction 章节');",
        "          if (!_hasRefs) missingChapters.push('参考文献/References 章节');",
        "        } catch (_e) {} /* _averisChapterCheckGeneric */",
        ""
      ].join('\n');
      return s.slice(0, start) + block + s.slice(end);
    }]);
  }

  // 11) 附件真实入库：launch 时把附件复制进 题目/ 与 数据/（此前只传文件名，导致求解无题面/无数据）
  const tiAttach = path.join(KERNEL, 'src/services/task/index.js');
  if (fs.existsSync(tiAttach)) {
    edits.push([tiAttach, s => {
      if (s.includes('_averisIngestAttachmentsV2')) return s;
      // 清掉旧版按扩展名猜目录的补丁，再写入按用户选择落盘的新版
      s = s.replace(/  \/\/ Averis：附件真实入库[\s\S]*?\/\* _averisIngestAttachments \*\/\r?\n/, '');
      return s.replace(
        "  startFileWatcher(workDir, win);",
        "  // Averis：附件真实入库（按用户选择的「题目 / 附件资料」分别落到 题目/ 与 数据/）\n" +
        "  try {\n" +
        "    const _att = (opts && opts.apiConfig && Array.isArray(opts.apiConfig.attachments)) ? opts.apiConfig.attachments : [];\n" +
        "    const _kinds = (opts && opts.apiConfig && opts.apiConfig.attachmentKinds && typeof opts.apiConfig.attachmentKinds === 'object') ? opts.apiConfig.attachmentKinds : {};\n" +
        "    const _isData = /\\.(csv|xlsx|xls|json|zip|rar|7z|tsv|parquet|mat|dat)$/i;\n" +
        "    let _n = 0;\n" +
        "    for (const _p of _att) {\n" +
        "      try {\n" +
        "        if (typeof _p !== 'string' || !fs.existsSync(_p) || !fs.statSync(_p).isFile()) continue;\n" +
        "        const _kind = _kinds[_p];\n" +
        "        const _dirName = _kind === 'data' ? '数据' : (_kind === 'problem' ? '题目' : (_isData.test(_p) ? '数据' : '题目'));\n" +
        "        const _dir = path.join(workDir, _dirName);\n" +
        "        fs.mkdirSync(_dir, { recursive: true });\n" +
        "        const _dst = path.join(_dir, path.basename(_p));\n" +
        "        if (!fs.existsSync(_dst) || fs.statSync(_dst).size !== fs.statSync(_p).size) fs.copyFileSync(_p, _dst);\n" +
        "        _n++;\n" +
        "      } catch (_e) {}\n" +
        "    }\n" +
        "    if (_n) { try { require('../../core/logger').log('[Attach] 复制附件 ' + _n + ' 个到工作区'); } catch (_e) {} }\n" +
        "  } catch (_e) {} /* _averisIngestAttachmentsV2 */\n" +
        "  startFileWatcher(workDir, win);");
    }]);
  }

  // 13) 卡死看门狗：20 分钟完全无响应才判卡死；单个工具放宽到 6 倍（2 小时），避免长优化/仿真被误杀
  //     不再修改代理 15 分钟超时，避免长工具执行期间被代理误杀（新内核已有上游错误转发与流恢复）
  const cfStuck = path.join(KERNEL, 'src/core/config.js');
  if (fs.existsSync(cfStuck)) {
    edits.push([cfStuck, s => s.includes('_averisStuckTimeout') ? s : s.replace(
      "  stuckTimeoutMs: 3 * 60 * 60 * 1000,",
      "  stuckTimeoutMs: 20 * 60 * 1000, /* _averisStuckTimeout */")]);
    // 同步注释，避免源码写 3h、实际 20min 的误导
    edits.push([cfStuck, s => s.replace(
      "  // 无响应超时（最后兜底）：3h 完全无任何消息才中止。",
      "  // 无响应超时（最后兜底）：20 分钟完全无任何消息才中止。")]);
    // 旧版 5 分钟阈值迁移（幂等）
    edits.push([cfStuck, s => s.includes('_averisStuckTimeoutV2') ? s : s.replace(
      "  stuckTimeoutMs: 5 * 60 * 1000, /* _averisStuckTimeout */",
      "  stuckTimeoutMs: 20 * 60 * 1000, /* _averisStuckTimeoutV2 */")]);
    const rnTool = path.join(KERNEL, 'src/services/task/runner.js');
    if (fs.existsSync(rnTool)) {
      edits.push([rnTool, s => s.includes('_averisToolTimeoutLong') ? s : s.replace(
        "if (elapsed > cfg.stuckTimeoutMs * 3) {",
        "if (elapsed > cfg.stuckTimeoutMs * 6) { /* _averisToolTimeoutLong */")]);
    }
  }

  // 18) 退出/崩溃诊断：记录 before-quit / window-all-closed / 未捕获异常
  const bsExit = path.join(KERNEL, 'src/core/bootstrap.js');
  if (fs.existsSync(bsExit)) {
    edits.push([bsExit, s => s.includes('_averisExitDbg') ? s : s.replace(
      "  app.on('before-quit', () => { cleanupOnExit(); });",
      "  app.on('before-quit', () => { try { console.log('[ExitDBG] before-quit'); } catch (_) {} cleanupOnExit(); }); /* _averisExitDbg */").replace(
      "  app.on('window-all-closed', () => {\n",
      "  app.on('window-all-closed', () => {\n    try { console.log('[ExitDBG] window-all-closed'); } catch (_) {}\n")]);
    edits.push([bsExit, s => s.includes('_averisFatalDbg') ? s : s.replace(
      "  process.on('SIGTERM', () => { cleanupOnExit(); process.exit(0); });",
      "  try { process.on('uncaughtException', (e) => { try { console.error('[ExitDBG] uncaughtException', (e && e.stack) || e); } catch (_) {} process.exit(1); }); process.on('unhandledRejection', (e) => { try { console.error('[ExitDBG] unhandledRejection', (e && (e.stack || e.message)) || e); } catch (_) {} }); } catch (_) {} /* _averisFatalDbg */\n  process.on('SIGTERM', () => { cleanupOnExit(); process.exit(0); });")]);
  }

  // 19) 安全加固：生产禁用 DevTools、关闭被动打开的调试器；完整性校验默认只记录警告，--strict-integrity 才拒绝启动
  const winJsSec = path.join(KERNEL, 'src/core/window.js');
  if (fs.existsSync(winJsSec)) {
    edits.push([winJsSec, s => s.includes('_averisDevToolsOff') ? s : s.replace(
      "      sandbox: false,",
      "      sandbox: false,\n      devTools: process.argv.includes('--dev'), /* _averisDevToolsOff */")]);
  }
  const bsSec = path.join(KERNEL, 'src/core/bootstrap.js');
  if (fs.existsSync(bsSec)) {
    edits.push([bsSec, s => s.includes('_averisAsarGuard') ? s : s.replace(
      "function applySecurity(win, isDev) {",
      "// Averis：完整性校验（默认仅警告，避免误判把软件锁死；--strict-integrity 才拒绝启动）\n" +
      "function verifyAsarIntegrity() {\n" +
      "  if (process.argv.includes('--dev')) return true;\n" +
      "  try {\n" +
      "    const asar = path.join(process.resourcesPath, 'app.asar');\n" +
      "    const manifest = fs.readFileSync(asar + '.sha256', 'utf8').trim().split(/\\s+/)[0];\n" +
      "    if (!/^[a-f0-9]{64}$/.test(manifest)) throw new Error('invalid manifest');\n" +
      "    const h = require('crypto').createHash('sha256').update(fs.readFileSync(asar)).digest('hex');\n" +
      "    if (h !== manifest) throw new Error('hash mismatch');\n" +
      "    return true;\n" +
      "  } catch (e) {\n" +
      "    try { startupLog('[security] integrity check failed: ' + (e && e.message)); } catch (_) {}\n" +
      "    if (!process.argv.includes('--strict-integrity')) { try { startupLog('[security] non-strict mode: continue'); } catch (_) {} return true; } /* _averisAsarWarn */\n" +
      "    try { dialog.showErrorBox('完整性校验失败', '程序核心文件已损坏或被修改，出于安全考虑拒绝启动。\\n请重新安装 Averis（你的项目与数据不会被删除）。'); } catch (_) {}\n" +
      "    return false;\n" +
      "  }\n" +
      "} /* _averisAsarGuard */\n\n" +
      "function applySecurity(win, isDev) {")]);
    edits.push([bsSec, s => s.includes('_averisDevToolsGuard') ? s : s.replace(
      "function applySecurity(win, isDev) {\n  if (isDev) return;",
      "function applySecurity(win, isDev) {\n  if (isDev) return;\n  try { win.webContents.on('devtools-opened', () => { try { win.webContents.closeDevTools(); } catch (_) {} }); } catch (_) {} /* _averisDevToolsGuard */")]);
    // 若缓存内核残留上一版“清单缺失也放行”的逻辑，构建时清掉，恢复 fail-closed
    edits.push([bsSec, s => {
      if (!s.includes('_averisAsarLenientMissing')) return s;
      return s.split('\n').filter(line =>
        !/_averisAsarLenientMissing/.test(line) &&
        !/checksum manifest missing/.test(line) &&
        !/const _im = String\(\(e && \(e\.code \|\| e\.message\)\) \|\| e\)/.test(line)
      ).join('\n');
    }]);
    edits.push([bsSec, s => s.includes('_averisAsarCall') ? s : s.replace(
      "    mainWindow = createWindow(config, getIconPath);",
      "    if (!verifyAsarIntegrity()) { app.quit(); return; } /* _averisAsarCall */\n    mainWindow = createWindow(config, getIconPath);")]);
    // 旧版“哈希不匹配直接拒绝启动”迁移为默认警告放行（--strict-integrity 才拒绝）
    edits.push([bsSec, s => {
      if (s.includes('_averisAsarWarn')) return s;
      s = s.replace(
        "// Averis：启动完整性校验（asar 哈希与构建清单比对；不匹配拒绝启动，不删除任何用户数据）",
        "// Averis：完整性校验（默认仅警告，避免误判把软件锁死；--strict-integrity 才拒绝启动）");
      return s.replace(
        "    try { dialog.showErrorBox('完整性校验失败'",
        "    if (!process.argv.includes('--strict-integrity')) { try { startupLog('[security] non-strict mode: continue'); } catch (_) {} return true; } /* _averisAsarWarn */\n    try { dialog.showErrorBox('完整性校验失败'");
    }]);
  }

  // ── C 组：内核逻辑加固（幂等；guard = 新文本独有子串；锚点失配由 assertPatched 兜底）──
  const pj = path.join(KERNEL, 'src/ipc/project.js');
  const fl = path.join(KERNEL, 'src/ipc/file.js');
  const we = path.join(KERNEL, 'src/services/word-export.js');
  const lx = path.join(KERNEL, 'src/env/latex.js');
  const sw = path.join(KERNEL, 'src/services/write.js');

  if (fs.existsSync(pj)) {
    // C1：pdfPath 跟随真实编译目录（449 行有同串，锚点必须带 353 行注释消歧）
    edits.push([pj, s => s.includes("path.join(compileDirRaw, texFile.replace(/\\.tex$/i, '.pdf'))") ? s : s.replace(
`      // 记录编译前 PDF 的修改时间，用于判断编译是否真的生成了新 PDF
      const pdfPath = texPath.replace(/\\.tex$/, '.pdf');`,
`      // 记录编译前 PDF 的修改时间，用于判断编译是否真的生成了新 PDF
      // Averis：PDF 生成在真实编译目录（workDir 优先），不是 tex 所在目录；扩展名大小写不敏感
      const pdfPath = path.join(compileDirRaw, texFile.replace(/\\.tex$/i, '.pdf'));`)]);
    // C2：致命错误常在 stdout（'! '），stderr||stdout 会把它丢掉
    edits.push([pj, s => s.includes('(stderr && stdout)') ? s : s.replace(
      "        proc.on('close', (code) => done(code, stderr || stdout));",
      "        proc.on('close', (code) => done(code, (stderr && stdout) ? (stderr + '\\n' + stdout) : (stderr || stdout)));")]);
    // C3：锁后同步 throw 会让 finish 永不执行 → 编译锁永久泄漏
    edits.push([pj, s => s.includes('try { compileDir = toShortPath') ? s : s.replace(
      "      const compileDir = toShortPath(compileDirRaw) || compileDirRaw;",
`      let compileDir = compileDirRaw;
      try { compileDir = toShortPath(compileDirRaw) || compileDirRaw; }
      catch (e) { finish({ success: false, error: '编译目录解析失败: ' + e.message }); return; }`)]);
    edits.push([pj, s => s.includes('let rebuilt = false;') ? s : s.replace(
      "        const rebuilt = latexEnv.rebuildFmt();",
`        let rebuilt = false;
        try { rebuilt = latexEnv.rebuildFmt(); } catch (e) { console.log('[parse] fmt 重建异常: ' + e.message); }`)]);
    // C8②：编译入口白名单（与 file.js isPathAllowed 同口径）
    edits.push([pj, s => {
      if (s.includes('编译路径不在允许范围内')) return s;
      const legacyAnchor = `      const texFile = path.basename(texPath);
      const compileDirRaw = workDir && fs.existsSync(path.join(workDir, texFile))`;
      const selectedSourceAnchor = `      // Keep the selected source and its generated PDF paired. Falling back to a
      // same-basename file at the project root can silently compile a different manuscript.
      const { texFile, compileDirRaw } = resolveLatexCompileTarget(texPath);`;
      const anchor = s.includes(selectedSourceAnchor) ? selectedSourceAnchor : legacyAnchor;
      if (!s.includes(anchor)) return s;
      const guard = `      // Averis：编译入口白名单，拒绝任意路径编译/读取
      {
        const guard = require('../core/path-guard');
        const roots = [];
        try { if (typeof ctx.getWorkDir === 'function') roots.push(ctx.getWorkDir()); } catch (_) {}
        try { if (typeof ctx.getProjectPath === 'function') roots.push(ctx.getProjectPath()); } catch (_) {}
        try { if (ctx.workspace && typeof ctx.workspace.getWorkspaceRoots === 'function') roots.push(...ctx.workspace.getWorkspaceRoots()); } catch (_) {}
        try {
          const { app } = require('electron');
          roots.push(app.isPackaged ? app.getPath('userData') : process.cwd());
          roots.push(app.getPath('userData'), app.getPath('desktop'), app.getPath('documents'));
        } catch (_) {}
        roots.push(path.resolve(__dirname, '../..'));
        const bad = [texPath].concat(workDir ? [workDir] : []).some(p => p && !guard.isInsideAny(p, roots));
        if (bad) { resolve({ success: false, error: '编译路径不在允许范围内' }); return; }
      }
`;
      return s.replace(anchor, guard + anchor);
    }]);
  }

  if (fs.existsSync(fl)) {
    // C6①：read-file-base64 默认走白名单（trusted 语义保留给内核既有扩展调用方）
    edits.push([fl, s => s.includes("read-file-base64', async (event, filePath, options)") ? s : s.replace(
`  ipcMain.handle('read-file-base64', async (event, filePath) => {
    try {
      const fs = require('fs');`,
`  ipcMain.handle('read-file-base64', async (event, filePath, options) => {
    try {
      // Averis：默认白名单校验；trusted 仅内核既有扩展调用方使用（语义不变）
      if (!(options && options.trusted) && !isPathAllowed(filePath)) return { success: false, error: '路径不在允许范围内' };
      const fs = require('fs');`)]);
    // C6③：copy-file-to-path 目标路径校验（白名单 ∪ 下载/桌面/文档）
    //   guard 必须用「新文本独有」子串：'目标路径不在允许范围内' 在 copy-folder-to-dir 里本就存在，
    //   用它做 guard 会让本补丁被误判为已应用而永久跳过（曾真实发生）。
    edits.push([fl, s => s.includes('Averis：目标也必须在白名单内') ? s : s.replace(
`    if (!isPathAllowed(src)) return { success: false, error: '源路径不在允许范围内' };
    try {
      const fs = require('fs');
      const path = require('path');
      if (!dest || typeof dest !== 'string') return { success: false, error: '目标路径无效' };`,
`    if (!isPathAllowed(src)) return { success: false, error: '源路径不在允许范围内' };
    try {
      const fs = require('fs');
      const path = require('path');
      if (!dest || typeof dest !== 'string') return { success: false, error: '目标路径无效' };
      // Averis：目标也必须在白名单内（或系统下载/桌面/文档），防止任意写
      {
        const extra = [];
        try { const { app } = require('electron'); for (const k of ['downloads', 'desktop', 'documents']) extra.push(app.getPath(k)); } catch (_) {}
        if (!isPathAllowed(dest) && !isInsideAny(dest, extra)) return { success: false, error: '目标路径不在允许范围内' };
      }`)]);
    // C6③-注释：原注释声称 dest 视为可信不拦截，与上面的白名单校验矛盾 → 改成与代码一致的说明
    edits.push([fl, s => s.includes('Averis：源与目标都做白名单校验') ? s : s.replace(
`    // 安全校验：仅校验源文件必须在允许范围内。
    //   dest 为用户通过系统"另存为"对话框明确选择的目标路径（已由用户确认），视为可信，不再拦截。
    //   （若用 isPathAllowed(dest) 拦截，用户把文件存到"下载"等不在白名单目录时会被拒，导致"已保存"却找不到文件。）`,
`    // Averis：源与目标都做白名单校验。
    //   dest 额外放行系统「下载/桌面/文档」，保证用户另存到这些目录不会被误拒；
    //   其余任意路径（如 C:/Windows）一律拒绝，避免 IPC 成为任意写入入口。`)]);
    // C6④：历史列表必须区分“已装配但未启动”和真正运行过的任务。
    edits.push([fl, s => s.includes('仅装配模板、尚未通过预读的工作区是 idle') ? s : s.replace(
`          // 尝试读状态文件里的项目名（优先 solve 版，老文件兜底）
          try {
            let sf = '';
            for (const _f of require('../core/config').wsStateScanFiles) {
              const _p = pathM.join(pp, _f);
              if (fsM.existsSync(_p)) { sf = _p; break; }
            }
            if (sf) {
              const ws = JSON.parse(fsM.readFileSync(sf, 'utf-8'));
              if (ws.projectName || ws.displayName) name = ws.projectName || ws.displayName;
            }
          } catch {}
          let status = '任务';
          try {
            const hasSolve = fsM.existsSync(pathM.join(pp, '求解'));
            const hasPaper = fsM.existsSync(pathM.join(pp, '论文'));
            status = hasPaper ? '已完成' : (hasSolve ? '进行中' : '任务');
          } catch {}
          return { name, dirName: d.name, path: pp, status };`,
`          // 尝试读状态文件里的项目名（优先 solve 版，老文件兜底）
          let ws = null;
          try {
            let sf = '';
            for (const _f of require('../core/config').wsStateScanFiles) {
              const _p = pathM.join(pp, _f);
              if (fsM.existsSync(_p)) { sf = _p; break; }
            }
            if (sf) {
              ws = JSON.parse(fsM.readFileSync(sf, 'utf-8'));
              if (ws.projectName || ws.displayName) name = ws.projectName || ws.displayName;
            }
          } catch {}
          // 仅装配模板、尚未通过预读的工作区是 idle，不能冒充历史任务或续改目标。
          const stateStatus = String((ws && ws.status) || '');
          const started = !!ws && (stateStatus !== 'idle' || !!(ws.runStartedAt || ws.runCompletedAt || ws.sessionId) || Number(ws.progress || 0) > 0);
          const summary=require('../services/workbench-service').getProjectSummary(pp);
          if(summary.created||summary.status||stateStatus==='waiting_user')return {...summary,name:summary.title||name,dirName:d.name,path:pp,started,status:summary.status||(stateStatus==='waiting_user'?'待队员确认':started?'待核查':'草稿')};
          const status = !started ? '未启动'
            : (stateStatus === 'running' ? '进行中'
              : (stateStatus === 'completed' || stateStatus === 'modify' ? '已完成'
                : (stateStatus === 'error' || stateStatus === 'stopped' ? '已停止' : '任务')));
          return { name, dirName: d.name, path: pp, status, started };`)]);
    // C7：delete-path 根目录保护
    edits.push([fl, s => s.includes('不能删除根目录本身') ? s : s.replace(
`      const base = require('path').resolve(targetPath);
      const wk = ctx.getWorkDir ? require('path').resolve(ctx.getWorkDir()) : '';`,
`      const base = require('path').resolve(targetPath);
      // Averis：桌面/文档/下载/home/userData/应用根/盘符根一律拒删
      {
        const roots = [];
        try {
          const { app } = require('electron');
          for (const k of ['desktop', 'documents', 'downloads', 'home', 'userData']) roots.push(require('path').resolve(app.getPath(k)));
          roots.push(require('path').resolve(app.getAppPath()));
        } catch (_) {}
        if (base === require('path').parse(base).root || roots.includes(base)) return { success: false, error: '不能删除根目录本身' };
      }
      const wk = ctx.getWorkDir ? require('path').resolve(ctx.getWorkDir()) : '';`)]);
  }

  if (fs.existsSync(pre)) {
    // C6②：preload 透传 options
    edits.push([pre, s => s.includes('readFileBase64: (filePath, options)') ? s : s.replace(
      "  readFileBase64: (filePath) => ipcRenderer.invoke('read-file-base64', filePath),",
      "  readFileBase64: (filePath, options) => ipcRenderer.invoke('read-file-base64', filePath, options),")]);
  }

  if (fs.existsSync(wr)) {
    // C8①：项目树白名单
    edits.push([wr, s => s.includes('项目树只允许读') ? s : s.replace(
`  ipcMain.handle('write-get-file-tree', async (event, { projectPath }) => {
    try {
      const tree = writeService.getFileTree(projectPath);`,
`  ipcMain.handle('write-get-file-tree', async (event, { projectPath }) => {
    try {
      // Averis：项目树只允许读工作区/项目根内的目录
      {
        const guard = require('../core/path-guard');
        const roots = [getRootDir()];
        try { if (ctx.workspace && typeof ctx.workspace.getWorkspaceRoots === 'function') roots.push(...ctx.workspace.getWorkspaceRoots()); } catch (_) {}
        try { roots.push(require('electron').app.getPath('userData')); } catch (_) {}
        if (!projectPath || !guard.isInsideAny(projectPath, roots)) return { success: false, error: '项目树只允许读取工作区内的项目' };
      }
      const tree = writeService.getFileTree(projectPath);`)]);
  }

  if (fs.existsSync(we)) {
    // C4①：Word 导出并发锁（共享临时目录，并发会互删中间产物）
    edits.push([we, s => s.includes('_averisWordBusy') ? s : s.replace(
      "async function exportWord(projectPath, outputPath, log) {",
`// Averis：同一时刻只允许一个 Word 导出
let _averisWordBusy = false;
async function exportWord(projectPath, outputPath, log, mainRelative) {
  if (_averisWordBusy) return { success: false, error: '已有 Word 导出正在进行，请等待完成后再试' };
  _averisWordBusy = true;
  try { return await _exportWordInner(projectPath, outputPath, log, mainRelative); }
  finally { _averisWordBusy = false; }
}

async function _exportWordInner(projectPath, outputPath, log, mainRelative) {`)]);
    // C5：子进程超时兜底 + lxml 依赖补装（postprocess.py 真 import lxml）
    edits.push([we, s => s.includes('timeout: 120000') ? s : s.replace(
      "    try { child = spawn(cmd, args, Object.assign({ encoding: 'utf-8' }, opts || {})); }",
      "    try { child = spawn(cmd, args, Object.assign({ encoding: 'utf-8', timeout: 120000, killSignal: 'SIGKILL' }, opts || {})); }")]);
    edits.push([we, s => s.includes("installPackage('lxml'") ? s : s.replace(
`  catch (e) { log('pymupdf 安装失败: ' + e.message); }
  const check2 = await run(py, ['-c', 'import lxml, fitz']);`,
`  catch (e) { log('pymupdf 安装失败: ' + e.message); }
  try { await pythonEnv.installPackage('lxml', (m) => log(m)); }
  catch (e) { log('lxml 安装失败: ' + e.message); }
  const check2 = await run(py, ['-c', 'import lxml, fitz']);`)]);
  }

  if (fs.existsSync(lx)) {
    // C9：下载非 200 不得把错误页当安装包落盘
    edits.push([lx, s => s.includes('下载失败 HTTP') ? s : s.replace(
`        response.pipe(file);
        file.on('finish', () => { file.close(cb); });`,
`        if (response.statusCode !== 200) {
          try { fsExtra.unlinkSync(dest); } catch (_) {}
          file.close(() => cb(new Error('下载失败 HTTP ' + response.statusCode)));
          return;
        }
        response.pipe(file);
        file.on('finish', () => { file.close(cb); });`)]);
  }

  if (fs.existsSync(win)) {
    // C10：渲染进程崩溃自愈（前端 edInit 会复位 paperDirty，配合关窗守卫）
    edits.push([win, s => s.includes('render-process-gone') ? s : s.replace(
`  win.webContents.on('did-fail-load', (event, code, desc, url) => {
    console.error('[parse] Page load failed:', code, desc, url);
  });`,
`  win.webContents.on('did-fail-load', (event, code, desc, url) => {
    console.error('[parse] Page load failed:', code, desc, url);
  });
  // Averis：渲染进程崩溃 → 800ms 后自动重载，避免永久白窗
  win.webContents.on('render-process-gone', (event, details) => {
    console.error('[parse] Renderer gone:', details && details.reason);
    if (!details || details.reason !== 'clean-exit') {
      setTimeout(() => { try { if (!win.isDestroyed()) win.reload(); } catch (_) {} }, 800);
    }
  });`)]);
  }

  if (fs.existsSync(sw)) {
    // C11：名为 x.tex 的目录不得被选为主 tex
    edits.push([sw, s => s.includes("e.isFile() && e.name.endsWith('.tex')") ? s : s.replace(
      "  const files = fs.readdirSync(projPath).filter(f => f.endsWith('.tex'));",
      "  const files = fs.readdirSync(projPath, { withFileTypes: true }).filter(e => e.isFile() && e.name.endsWith('.tex')).map(e => e.name);")]);
  }

  edits.push([path.join(KERNEL, 'src/services/task/index.js'), require('./task-flow-patch').patchTaskFlow]);
  edits.push([path.join(KERNEL, 'src/services/task/index.js'), require('./task-flow-patch').patchTaskCancellation]);
  edits.push([path.join(KERNEL, 'src/services/task/index.js'), require('./task-flow-patch').patchTaskResume]);
  const safety = require('./task-safety-patch');
  for (const name of ['task-revisions.js', 'task-safety.js', 'task-chat.js', 'task-attachments.js']) {
    fs.copyFileSync(path.join(ROOT, name), path.join(KERNEL, 'src/services', name));
  }
  edits.push([path.join(KERNEL, 'src/services/task/index.js'), safety.patchTaskSafety]);
  edits.push([path.join(KERNEL, 'src/services/task/index.js'), require('./task-attachments-patch').patchTaskAttachments]);
  edits.push([path.join(KERNEL, 'src/services/task/input-summary.js'), require('./task-input-summary-patch').patchInputSummary]);
  edits.push([path.join(KERNEL, 'src/services/task/pre-read.js'), require('./task-preread-patch').patchPreRead]);
  edits.push([path.join(KERNEL, 'src/services/modeling-v3/problem-spec.js'), require('./task-problem-spec-patch').patchProblemSpec]);
  edits.push([path.join(KERNEL, 'src/services/task/index.js'), require('./task-preread-patch').patchPreReadCaller]);
  const terminal = require('./task-terminal-patch');
  edits.push([path.join(KERNEL, 'src/services/task/index.js'), terminal.patchTaskContract]);
  edits.push([path.join(KERNEL, 'src/services/task/runner.js'), terminal.patchRunnerTerminal]);
  edits.push([path.join(KERNEL, 'src/services/task/runner.js'), terminal.patchRunnerAutoAbort]);
  edits.push([path.join(KERNEL, 'src/services/modeling-v3/artifact-manifest.js'), terminal.patchArtifactManifest]);
  edits.push([path.join(KERNEL, 'src/ipc/file.js'), require('./file-download-patch').patchProjectDownload]);
  edits.push([path.join(KERNEL, 'src/ipc/file.js'), require('./file-download-patch').patchOpenInFinder]);
  edits.push([win, require('./window-state-patch').patchWindowState]);
  const rulesReadiness = require('./rules-readiness-patch');
  edits.push([path.join(KERNEL, 'src/services/resource-resolution.js'), rulesReadiness.patchResourceResolution]);
  edits.push([path.join(KERNEL, 'src/services/rules-library.js'), rulesReadiness.patchRulesLibrary]);
  edits.push([path.join(KERNEL, 'src/core/bootstrap.js'), rulesReadiness.patchBootstrap]);
  edits.push([path.join(KERNEL, 'src/ipc/task.js'), rulesReadiness.patchTaskIpc]);
  edits.push([path.join(KERNEL, 'src/ipc/project.js'), rulesReadiness.patchProjectIpc]);
  edits.push([path.join(KERNEL, 'src/ipc/health.js'), rulesReadiness.patchHealthIpc]);
  edits.push([path.join(KERNEL, 'src/services/task/index.js'), rulesReadiness.patchTaskService]);

  const startupSpeed = require('./startup-speed-patch');
  edits.push([win, startupSpeed.patchWindowFastShow]);
  edits.push([win, startupSpeed.patchNativePalette]);
  edits.push([sys, startupSpeed.patchNativePalette]);
  edits.push([bsSec, startupSpeed.patchIntegrityAsync]);
  edits.push([set, require('./model-catalog-patch').patchModelCatalog]);
  edits.push([set, require('./api-probe-stream-patch').patchApiProbeStreaming]);
  edits.push([set, require('./api-probe-stream-patch').patchApiProbeStreaming]);
  edits.push([path.join(KERNEL, 'src/ipc/task.js'), safety.patchSafetyIpc]);
  edits.push([pre, safety.patchSafetyPreload]);
  edits.push([sys, safety.patchSafetySystem]);
  edits.push([bs, safety.patchSafetyBootstrap]);
  edits.push([path.join(KERNEL, 'src/services/task/runner.js'), s => {
    if (s.includes('averis-data-source-network-v1')) return s;
    const anchor = "      networkEnabled = (netVal === '1' || netVal === true || netVal === undefined || netVal === '');";
    if (!s.includes(anchor)) throw new Error('本地数据联网限制补丁锚点缺失');
    return s.replace(anchor, anchor + "\n      // averis-data-source-network-v1: preserve global policy; supplied-data runs cannot invoke web access.\n      if (apiConfig?.dataSource === 'local') networkEnabled = false;");
  }]);
  edits.push([path.join(KERNEL, 'src/services/task/index.js'), s => {
    if (s.includes('averis-data-source-forward-v1')) return s;
    const anchor = '  apiConfig.clientRunId = userCfg.clientRunId;';
    if (!s.includes(anchor)) throw new Error('数据模式透传补丁锚点缺失');
    return s.replace(anchor, anchor + "\n  // averis-data-source-forward-v1\n  apiConfig.dataSource = userCfg.dataSource === 'local' ? 'local' : 'agent';");
  }]);
  const word = require('./task-word-patch');
  edits.push([path.join(KERNEL, 'src/services/word-export.js'), word.patchWordExport]);
  edits.push([path.join(KERNEL, 'assets/word-export/merge_paper.py'), word.patchMergePaper]);
  edits.push([path.join(KERNEL, 'assets/word-export/render_flowcharts.py'), word.patchRenderFlowcharts]);
  edits.push([path.join(KERNEL, 'assets/word-export/layout.lua'), word.patchWordLayout]);
  edits.push([path.join(KERNEL, 'assets/word-export/postprocess.py'), word.patchWordPostprocess]);
  let changed = 0;
  for (const [file, fn] of edits) {
    const before = fs.readFileSync(file, 'utf8');
    const after = fn(before);
    if (after !== before) { fs.writeFileSync(file, after, 'utf8'); changed++; }
  }
  // Windows 原生材质通过构建层注入到生成内核；绝不直接修改 vendor/ 或 renderer 外观文件。
  const windowMaterialChanged = require('./window-material-patch').install(KERNEL);
  if (windowMaterialChanged) console.log('[patch] Windows 原生材质补丁已应用（' + windowMaterialChanged + ' 个文件）');
  if (changed) console.log('[patch] 内核隔离补丁已应用（' + changed + ' 个文件）：数据目录/应用标识/日志/窗口');
  assertPatched();

  // D1：补丁存在性断言 —— 锚点失配必须让构建失败，绝不静默跳过
  function assertPatched() {
    const must = [
      [pre, ['setTitleBarTheme', 'setWindowMaterial', 'averis-window-material-preload-v1', 'averisApiProbe', 'averisExportWord', 'averisDownloadPdf', 'readFileBase64: (filePath, options)']],
      [wr, ['averis-export-word', 'result.outputPath || dest', "stem + '_' + i + ext", '项目树只允许读']],
      [pj, ["path.join(compileDirRaw, texFile.replace(/\\.tex$/i, '.pdf'))", '(stderr && stdout)', '编译路径不在允许范围内', 'try { compileDir = toShortPath', 'let rebuilt = false;']],
      [fl, ['Averis：目标也必须在白名单内', '不能删除根目录本身', "read-file-base64', async (event, filePath, options)", '路径不在允许范围内', '仅装配模板、尚未通过预读的工作区是 idle']],
      [we, ['_averisWordBusy', 'timeout: 120000', "installPackage('lxml'"]],
      [win, ['plugins: true', 'render-process-gone', 'titleBarOverlay', "backgroundColor: '#00000000'", 'averis-window-material-alpha-bg-v1', 'transparent: false', 'averis-window-state-v1', 'averis-fast-show-v1', 'averis-v8-cache-v1', 'averis-round-corners-v1', 'averis-window-material-helper-v1', 'averis-window-material-default-v1', 'DEFAULT_WINDOW_MATERIAL']],
      [sys, ['averis-set-titlebar', 'window-set-material', 'averis-window-material-ipc-v1']],
      [set, ['averis-api-probe', 'averis-model-catalog-v1', 'averis-api-probe-stream-v2', 'stream: true']],
      [lx, ['下载失败 HTTP']],
      [sw, ["e.isFile() && e.name.endsWith('.tex')"]],
      [dv, ["const DATA_DIR_NAME = 'averis-1.0.0';"]],
      [bs, ['com.averis.desktop', 'averis-startup.log', 'averis-rules-readiness-v1']],
      [lg, ["'averis-' + hour + '.log'"]],
      [ws, ["'averis-' + (require('../../package.json')"]],
      [bm, ['_manifestMemo', 'fastPath', '_averisTemplateCount']],
      [rr, ['function fullSync()', '_bgSync', '_averisPruneMainTemplates', '_averisVerifiedRulesManifest']],
      [path.join(KERNEL, 'src/services/rules-library.js'), ['averis-rules-readiness-v1', 'ensureLibrariesAsync', '_verifiedManifest']],
      [path.join(KERNEL, 'src/core/bootstrap.js'), ['averis-rules-readiness-v1', 'startRulesReadiness', 'rulesReadyResolve', 'averis-startup-perf-v1']],
      [path.join(KERNEL, 'src/ipc/task.js'), ['averis-rules-readiness-v1', 'ctx.whenRulesReady']],
      [path.join(KERNEL, 'src/ipc/project.js'), ['averis-rules-readiness-v1', '_awaitRulesReady']],
      [path.join(KERNEL, 'src/ipc/health.js'), ['averis-rules-readiness-v1', 'ctx.whenRulesReady']],
      [path.join(KERNEL, 'src/services/task/resource-rules.js'), ['_averisWritingRefresh']],
      [path.join(KERNEL, 'src/services/task/runner.js'), ['_averisChapterCheckGeneric', '_averisToolTimeoutLong', 'averis-runner-auto-abort-v1']],
      [path.join(KERNEL, 'src/services/task/index.js'), ['averis-task-attachments-v3', 'averis-task-language-v1', 'averis-task-resume-v1', 'averis-preread-caller-v1', 'averis-rules-readiness-v1']],
      [path.join(KERNEL, 'src/services/task/input-summary.js'), ['AVERIS_TEXT_DECODE_SAFETY_V1']],
      [path.join(KERNEL, 'src/services/task/pre-read.js'), ['AVERIS_SAFE_PREREAD_V1', 'AVERIS_RESERVED_ATTACHMENTS_V1']],
      [path.join(KERNEL, 'src/services/modeling-v3/problem-spec.js'), ['AVERIS_PROBLEM_SPEC_ATTACHMENT_SAFETY_V1']],
      [path.join(KERNEL, 'src/services/word-export.js'), ['AVERIS_WORD_MAIN_TEX', 'AVERIS_WORD_LANG']],
      [path.join(KERNEL, 'assets/word-export/merge_paper.py'), ['averis-word-main-v1', 'averis-word-language-v1']],
      [path.join(KERNEL, 'assets/word-export/render_flowcharts.py'), ['averis-word-main-v1']],
      [path.join(KERNEL, 'assets/word-export/layout.lua'), ['averis-word-language-v1']],
      [path.join(KERNEL, 'assets/word-export/postprocess.py'), ['averis-word-language-v1']],
      [path.join(KERNEL, 'src/core/config.js'), ['_averisStuckTimeout']],
      [path.join(KERNEL, 'src/core/window.js'), ['_averisDevToolsOff']],
      [path.join(KERNEL, 'src/core/bootstrap.js'), ['_averisAsarGuard', '_averisDevToolsGuard', '_averisAsarCall', '_averisAsarAsync']],
    ];
    for (const [file, markers] of must) {
      if (!file || !fs.existsSync(file)) throw new Error('[assert] 补丁目标文件缺失: ' + file);
      const s = fs.readFileSync(file, 'utf8');
      for (const m of markers) {
        if (!s.includes(m)) throw new Error('[assert] 内核补丁缺失 marker「' + m + '」@ ' + path.basename(file) + '（锚点失配，构建终止）');
      }
    }
    // 上下文断言：marker 必须落在「它该在的那个 handler 块」里。
    //   仅做全文 includes 会被别处同串满足（C6③ 曾因 copy-folder-to-dir 里已有
    //   '目标路径不在允许范围内' 而假通过），这里按 handler 边界切片再断言。
    const handlerBlock = (file, channel) => {
      const s = fs.readFileSync(file, 'utf8');
      const i = s.indexOf("ipcMain.handle('" + channel + "'");
      if (i < 0) throw new Error('[assert] 未找到 handler「' + channel + '」@ ' + path.basename(file));
      const j = s.indexOf('ipcMain.handle(', i + 16);
      return s.slice(i, j < 0 ? s.length : j);
    };
    const ctxMust = [
      [fl, 'copy-file-to-path', ['Averis：目标也必须在白名单内', '目标路径不在允许范围内', 'Averis：源与目标都做白名单校验']],
      [fl, 'read-file-base64', ['options && options.trusted', '路径不在允许范围内']],
      [fl, 'delete-path', ['不能删除根目录本身']],
      [wr, 'write-get-file-tree', ['项目树只允许读']],
      [wr, 'averis-export-word', ['result.outputPath || dest']],
      [wr, 'averis-download-pdf', ["stem + '_' + i + ext"]],
      [pj, 'direct-compile', ['编译路径不在允许范围内']],
    ];
    for (const [file, channel, markers] of ctxMust) {
      const block = handlerBlock(file, channel);
      for (const m of markers) {
        if (!block.includes(m)) throw new Error('[assert] handler「' + channel + '」内缺失补丁「' + m + '」（marker 落在别处不算数，构建终止）');
      }
    }
    // averis-* 通道配对：preload 每个 averis invoke/send/sendSync 都有主进程 handler
    const ps = fs.readFileSync(pre, 'utf8');
    const chans = [...ps.matchAll(/ipcRenderer\.(?:invoke|send|sendSync)\('(averis-[^']+)'/g)].map(m => m[1]);
    let mainSrc = '';
    for (const f of [wr, set, sys]) { if (f && fs.existsSync(f)) mainSrc += fs.readFileSync(f, 'utf8'); }
    const safetySrc = fs.readFileSync(path.join(KERNEL, 'src/services/task-safety.js'), 'utf8');
    const taskIpc = fs.readFileSync(path.join(KERNEL, 'src/ipc/task.js'), 'utf8');
    const safetyRegistered = taskIpc.includes("require('../services/task-safety').register(ctx, taskService)") && safetySrc.includes('ipcMain.handle(name,');
    const workbenchSource=fs.readFileSync(path.join(KERNEL,'src/services/workbench-service.js'),'utf8');
    const workbenchRegistered=taskIpc.includes("require('../services/workbench-service').register(ctx,taskService)")&&workbenchSource.includes("ipcMain.handle('averis-workbench'");
    for (const c of chans) {
      const safetyChannel = safetyRegistered && (safetySrc.includes("handle('" + c + "'") || safetySrc.includes("ipcMain.on('" + c + "'"));
      if (!(workbenchRegistered && c==='averis-workbench') && !safetyChannel && !mainSrc.includes("ipcMain.handle('" + c + "'") && !mainSrc.includes("ipcMain.on('" + c + "'")) {
        throw new Error('[assert] averis 通道无主进程 handler: ' + c);
      }
    }
    console.log('[assert] 内核补丁全部就位（' + must.length + ' 个文件 / ' + chans.length + ' 个 averis 通道配对 ✔）');
  }
}

// 品牌资产：窗口/任务栏/Alt-Tab 的原生图标取自内核 assets/icons/icon.ico（window.js 的 icon 选项），
// 而非 exe 文件图标。每次构建都用 brand/ 下的 Averis 标识覆盖内核 icons/brand，
// 保证 --kernel 从 Parse 重建后也不会回退成 Parse 的 P 标。幂等。
function brandAssets() {
  const B = path.join(ROOT, 'brand');
  if (!fs.existsSync(path.join(B, 'icon.ico'))) throw new Error('缺少品牌资产 brand/icon.ico，请先生成 brand/ 目录');
  const icons = path.join(KERNEL, 'assets', 'icons');
  const brand = path.join(KERNEL, 'assets', 'brand');
  fs.mkdirSync(icons, { recursive: true });
  fs.mkdirSync(brand, { recursive: true });
  let n = 0;
  const put = (src, dst) => { fs.copyFileSync(path.join(B, src), dst); n++; };
  for (const s of [16, 32, 64, 128, 256, 512, 1024]) put('icon_' + s + '.png', path.join(icons, 'icon_' + s + '.png'));
  put('icon.ico', path.join(icons, 'icon.ico'));
  put('icon.svg', path.join(icons, 'icon.svg'));
  for (const s of [16, 24, 32, 48, 64, 128, 256, 512, 1024]) put('icon_' + s + '.png', path.join(brand, 'parse-logo-' + s + '.png'));
  put('icon.ico', path.join(brand, 'parse-logo.ico'));
  put('titlebar-light.png', path.join(brand, 'parse-logo-titlebar-light.png'));
  put('titlebar-dark.png', path.join(brand, 'parse-logo-titlebar-dark.png'));
  console.log('[brand] 内核窗口/任务栏图标已替换为 Averis 标识（' + n + ' 个资产）');
}

// 首次：从 Parse app/ 复制内核，替换身份，跳过旧 renderer
function prepareKernel() {
  const src = path.join(VENDOR, 'kernel-src');
  for (const need of ['package-lock.json', 'node_modules', 'preload.js', 'src', 'rules-library']) {
    if (!fs.existsSync(path.join(src, need))) throw new Error('vendor/kernel-src 缺少 ' + need + '（内核 pristine 源码副本缺失，构建不依赖 Parse）');
  }
  console.log('[kernel] 从自有 vendor/kernel-src 准备内核（不读外部目录）…');
  fs.mkdirSync(KERNEL, { recursive: true });
  fs.cpSync(src, KERNEL, {
    recursive: true, force: true, dereference: true,
    filter(s) {
      const rel = path.relative(src, s).replace(/\\/g, '/');
      if (/^native\/(?:target\/|Cargo\.|.*\.rs$)/.test(rel)) return false;
      if (rel.includes('__pycache__') || rel.endsWith('.pyc')) return false;
      if (rel === 'renderer' || rel.startsWith('renderer/')) return false;
      return true;
    }
  });
  const pkgPath = path.join(KERNEL, 'package.json');
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  Object.assign(pkg, { name: 'averis', productName: 'Averis', description: 'AI Modeling & Research Studio' });
  fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n', 'utf8');

  const dvPath = path.join(KERNEL, 'src/core/display-version.js');
  if (fs.existsSync(dvPath)) {
    let dv = fs.readFileSync(dvPath, 'utf8');
    dv = dv.replace(/const DISPLAY_LABEL\s*=.*;/, "const DISPLAY_LABEL = 'Averis — AI Modeling & Research Studio';");
    fs.writeFileSync(dvPath, dv, 'utf8');
  }
  const bsPath = path.join(KERNEL, 'src/core/bootstrap.js');
  if (fs.existsSync(bsPath)) {
    let bs = fs.readFileSync(bsPath, 'utf8');
    bs = bs.replace(/app\.setName\(['"][^'"]*['"]\)/, "app.setName('Averis')");
    fs.writeFileSync(bsPath, bs, 'utf8');
  }
  return pkg.version;
}

// 自包含断言：成品目录内任何符号链接/junction 都视为外部依赖风险，直接终止构建
function assertSelfContained(root) {
  const bad = [];
  (function walk(d) {
    let es; try { es = fs.readdirSync(d, { withFileTypes: true }); } catch (e) { return; }
    for (const e of es) {
      const p = path.join(d, e.name);
      if (e.isSymbolicLink()) { bad.push(p); continue; }
      if (e.isDirectory()) walk(p);
    }
  })(root);
  if (bad.length) throw new Error('成品存在符号链接/junction（可能依赖外部目录）: ' + bad.slice(0, 5).join(', '));
  console.log('[self-contained] 成品无符号链接/junction，运行环境自有 ✔');
}

function main() {
  const forceKernel = process.argv.includes('--kernel');
  for (const f of FRONT) if (!fs.existsSync(path.join(ROOT, f))) throw new Error('Averis 前端缺少 ' + f);

  // 1. 内核（仅首次 / --kernel）
  let version;
  if (forceKernel || !kernelReady()) version = prepareKernel();
  else {
    version = JSON.parse(fs.readFileSync(path.join(KERNEL, 'package.json'), 'utf8')).version;
    console.log('[kernel] 复用缓存内核（跳过复制）——改了 preload/src 请加 --kernel');
  }

  // 1.5 内核隔离 + 窗口补丁（每次都打，--kernel 重建后也生效）
  version = RELEASE_VERSION;
  const releasePkgPath = path.join(KERNEL, 'package.json');
  const releasePkg = JSON.parse(fs.readFileSync(releasePkgPath, 'utf8'));
  releasePkg.version = version;
  fs.writeFileSync(releasePkgPath, JSON.stringify(releasePkg, null, 2) + '\n', 'utf8');
  patchKernel();
  require('./desktop-v5-patch').install(KERNEL);
  require('./task-lifecycle-v51-patch').install(KERNEL);

  if (process.argv.includes('--native')) {
    execFileSync(process.execPath, [path.join(ROOT, 'tools/build-native.js')], { stdio:'inherit', windowsHide:true });
    fs.copyFileSync(path.join(ROOT,'dist/rust/averis-core.node'),path.join(KERNEL,'native/parse-core.win32-x64-msvc.node'));
  }

  // 1.6 品牌资产覆盖（窗口/任务栏原生图标，每次都覆盖）
  brandAssets();

  // 2. 增量覆盖前端 → 重打 asar（约 15 秒，不再 2 分钟）
  console.log('[build] 覆盖前端 + 重打 asar …');
  const rdir = path.join(KERNEL, 'renderer');
  fs.mkdirSync(rdir, { recursive: true });
  for (const f of FRONT) fs.copyFileSync(path.join(ROOT, f), path.join(rdir, f));
  fs.cpSync(path.join(ROOT,'ui'),path.join(rdir,'ui'),{recursive:true});
  fs.cpSync(path.join(ROOT,'ui-next'),path.join(rdir,'ui-next'),{recursive:true});
  for (const file of ['anime.waapi.min.js', 'anime.LICENSE.md']) {
    const stale = path.join(rdir, 'ui-next', file);
    if (fs.existsSync(stale)) fs.unlinkSync(stale);
  }
  const rendererVendor = path.join(rdir, 'vendor');
  fs.mkdirSync(rendererVendor, { recursive: true });
  for (const file of ['anime.waapi.min.js', 'anime.LICENSE.md']) {
    fs.copyFileSync(path.join(ROOT, 'vendor', file), path.join(rendererVendor, file));
  }
  fs.copyFileSync(path.join(ROOT,'modex-import/chart-index.json'),path.join(KERNEL,'assets/averis-chart-index.json'));
  fs.mkdirSync(RES, { recursive: true });
  asar.createPackageWithOptions(KERNEL, ASAR, {
    unpackDir: '{native,node_modules/better-sqlite3,node_modules/@img,node_modules/@anthropic-ai/claude-agent-sdk/node_modules/@anthropic-ai/claude-agent-sdk-win32-x64}'
  }).then(() => {
    console.log('[build] asar 完成: ' + (fs.statSync(ASAR).size / 1048576).toFixed(0) + ' MB');

    if (process.argv.includes('--build-only')) {
      console.log('[build-only] 已生成候选 app.asar，未部署到 Averis-app');
      return;
    }

    // 3. 部署运行时（增量：只覆盖变化文件）
    console.log('[deploy] 部署运行时 …');
    fs.mkdirSync(APP, { recursive: true });
    for (const lf of ['LICENSE', 'LICENSE-AGPL-3.0', 'NOTICE', 'LICENSING.md']) {
      try { const src = path.join(ROOT, lf); if (fs.existsSync(src)) fs.copyFileSync(src, path.join(APP, lf)); } catch (_) {}
    }
    const files = ['LICENSE.electron.txt', 'LICENSES.chromium.html', 'chrome_100_percent.pak',
      'chrome_200_percent.pak', 'd3dcompiler_47.dll', 'ffmpeg.dll', 'icudtl.dat', 'libEGL.dll',
      'libGLESv2.dll', 'resources.pak', 'snapshot_blob.bin', 'v8_context_snapshot.bin',
      'vk_swiftshader.dll', 'vk_swiftshader_icd.json', 'vulkan-1.dll'];
    // 运行时文件按大小增量复制：内容未变则跳过，避免客户端运行时被占用导致 EBUSY
    for (const f of files) {
      const s = path.join(PARSE, f);
      const d = path.join(APP, f);
      if (!fs.existsSync(s)) continue;
      try { if (fs.existsSync(d) && fs.statSync(d).size === fs.statSync(s).size) continue; } catch (_) {}
      fs.copyFileSync(s, d);
    }
    if (fs.existsSync(path.join(PARSE, 'locales'))) {
      fs.cpSync(path.join(PARSE, 'locales'), path.join(APP, 'locales'), {
        recursive: true, force: true,
        filter(src) {
          try { if (fs.statSync(src).isDirectory()) return true; const d = src.replace(path.join(PARSE, 'locales'), path.join(APP, 'locales')); return !fs.existsSync(d) || fs.statSync(d).size !== fs.statSync(src).size; } catch (_) { return true; }
        }
      });
    }
    // exe：首次从 parse.exe 复制；图标更新（ico 比 exe 新）时重新品牌化，保证图标同步
    let exe = path.join(APP, 'Averis.exe');
    try{const previous=JSON.parse(fs.readFileSync(path.join(ROOT,'dist/manifest.json'),'utf8'));if(previous.version===version&&path.dirname(previous.exePath)===APP&&fs.existsSync(previous.exePath))exe=previous.exePath;}catch{}
    let needBrand = !fs.existsSync(exe);
    try {
      needBrand = needBrand || JSON.parse(fs.readFileSync(path.join(ROOT, 'dist/manifest.json'), 'utf8')).version !== version;
    } catch (_) { needBrand = true; }
    if (!needBrand && fs.existsSync(ICON)) {
      needBrand = fs.statSync(ICON).mtimeMs > fs.statSync(exe).mtimeMs;
    }
    // asar + unpacked
    const resDst = path.join(APP, 'resources');
    fs.mkdirSync(resDst, { recursive: true });
    fs.copyFileSync(ASAR, path.join(resDst, 'app.asar'));
    try { const _h = require('crypto').createHash('sha256').update(fs.readFileSync(path.join(resDst, 'app.asar'))).digest('hex'); fs.writeFileSync(path.join(resDst, 'app.asar.sha256'), _h + '\n'); } catch (_) {} /* _averisAsarHash */
    const up = path.join(RES, 'app.asar.unpacked');
    if (fs.existsSync(up)) {
      // createPackageWithOptions 已生成在 KERNEL 旁 resources，用成品内的 unpacked 即可
      const appUp = path.join(resDst, 'app.asar.unpacked');
      // 强同步：--kernel 刷新后旧 .node 不再残留（按 size+mtime 增量覆盖，目录恒遍历）
      fs.cpSync(up, appUp, {
        recursive: true, force: true,
        filter(s, d) {
          try {
            const a = fs.statSync(s);
            if (a.isDirectory()) return true;
            const b = fs.statSync(d);
            return a.size !== b.size; // 大小相同视为未变，避免运行中被占用的 .node 触发 EIO
          } catch (e) { return true; }
        }
      });
    }
    // 运行环境：Averis 独立副本（不再 junction 到 Parse）。
    // 若历史遗留是 junction，先只删链接（不碰目标）；没有则真实复制一份，使成品自包含。
    const envDir = path.join(APP, 'parse_env');
    try {
      const st = fs.lstatSync(envDir);
      if (st.isSymbolicLink()) {
        fs.rmdirSync(envDir); // 只删链接本身，目标不受影响
        console.log('[deploy] 移除旧 junction 链接');
      }
    } catch (e) { /* 不存在 */ }
    // 运行环境（Python/TinyTeX/pandoc）是成品自有资产：缺失即报错，绝不回退去读外部目录
    if (!fs.existsSync(envDir)) throw new Error('成品缺少自有运行环境 Averis-app/parse_env：请从发行包恢复该目录（构建不依赖 Parse）');

    // 自包含断言：成品内不允许任何符号链接/junction（否则可能指回 Parse 等外部目录）
    assertSelfContained(APP);

    // 4. 品牌化（仅首次；已品牌化的 exe 不再动，避免 rcedit 重复提交失败）
    if (needBrand) {
      console.log('[brand] rcedit 品牌化 …');
      if (fs.existsSync(RCEDIT) && fs.existsSync(ICON)) {
        const stagingDir=process.env.AVERIS_BUILD_SCRATCH||path.join(ROOT,'.yanagent','build');
        fs.mkdirSync(stagingDir,{recursive:true});
        const stagingExe=path.join(stagingDir,'Averis-'+version+'-'+process.pid+'.exe');
        fs.copyFileSync(path.join(PARSE,'parse.exe'),stagingExe);
        try {
        execFileSync(RCEDIT, [stagingExe,
          '--set-icon', ICON, '--set-file-version', version, '--set-product-version', version + '.0',
          '--set-version-string', 'InternalName', 'Averis',
          '--set-version-string', 'ProductName', 'Averis',
          '--set-version-string', 'CompanyName', 'Averis',
          '--set-version-string', 'FileDescription', 'Averis v' + version + ' - AI Modeling & Research Studio',
          '--set-version-string', 'LegalCopyright', 'Copyright (c) 2026 Averis',
          '--set-version-string', 'OriginalFilename', 'Averis.exe'
        ], { stdio: 'pipe' });
        try {fs.copyFileSync(stagingExe,exe);}
        catch(e) {
          if(!['EBUSY','EPERM','EACCES'].includes(e.code))throw e;
          exe=path.join(APP,'Averis-'+version+'.exe');fs.copyFileSync(stagingExe,exe);
          console.log('[deploy] 原启动程序被占用，保留运行窗口；新版本入口：'+exe);
        }
        } finally {if(fs.existsSync(stagingExe))fs.unlinkSync(stagingExe);}
      } else throw Error('缺少 rcedit 或品牌图标，未生成发布清单');
    } else console.log('[brand] exe 已品牌化，跳过');

    const info = buildReleaseManifest({ version, asarPath: ASAR, exePath: exe });
    fs.writeFileSync(path.join(ROOT, 'dist/manifest.json'), JSON.stringify(info, null, 2) + '\n', 'utf8');
    console.log('\n[OK] ' + exe);
    console.log('     asar SHA-256: ' + info.asarSha256);
    console.log('     验证启动：先关 Parse，再双击 exe（或加 --multi-instance）');
  }).catch(e => { console.error('[make] 失败: ' + e.message); process.exitCode = 1; });
}

// Importing metadata must never rebuild or deploy; only the CLI entry point may run main().
if (require.main === module) main();
module.exports = { RELEASE_VERSION, buildReleaseManifest, main };
