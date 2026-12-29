// parse — 任务控制服务入口
const path = require('path');
const fs = require('fs');
const { app } = require('electron');
const authService = require('../auth');
const CONFIG = require('../../core/config');
const { isAnthropicEndpoint } = require('./prompt');
const { startFileWatcher, stopFileWatcher } = require('./watcher');
const { preReadInputs } = require('./pre-read');
const { inspectPriorWork } = require('./resume-guard');
const { buildProblemSpec } = require('../modeling-v3/problem-spec');
const { initializeTaskLifecycle } = require('../modeling-v3/task-lifecycle');
const { createRunner, buildAgentEnv } = require('./runner');
const { resolveClaudeCodeExecutable, resolveGitBashDirs, resolvePwshPath } = require('./executable');
const {
  normalizeTaskPreferences,
  buildPreferencePrompt,
  writeTaskPreferenceSnapshot,
} = require('./task-preferences');

let isRunning = false;
let abortController = null;
let agentSdk = null;
let _ctx = null;

// 当前运行任务的活动 Query（由 runner 创建后回填），用于主动压缩等控制操作
let activeQuery = null;
let compactInFlight = false;
let activeTaskIsModify = false;
// 与 runner 共享的压缩请求信号：requestCompact 置位，runner 主循环消费
let _compactSignal = null;
// 最近一次 SDK 启动上下文（apiConfig/effort/effectiveEnvPath）：
//   求解模式「暂停后压缩」没有 live runner，独立 /compact query 需要复用这套配置
let _lastSdkCtx = null;

const VALID_TASK_EFFORTS = new Set(['low', 'medium', 'high', 'xhigh']);

function normalizeTaskEffort(value) {
  const normalized = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return VALID_TASK_EFFORTS.has(normalized) ? normalized : '';
}

function resolveTaskEffort(explicitEffort, savedSettingsEffort, savedWorkspaceEffort) {
  return normalizeTaskEffort(explicitEffort)
    || normalizeTaskEffort(savedSettingsEffort)
    || normalizeTaskEffort(savedWorkspaceEffort)
    || 'high';
}

async function getAgentSdk() {
  if (agentSdk) return agentSdk;
  const _lg = (m) => { try { require('../../core/logger').log('[Diag] ' + m); } catch {} };
  _lg('getAgentSdk: 开始 import @anthropic-ai/claude-agent-sdk');
  const _t0 = Date.now();
  try {
    agentSdk = await import('@anthropic-ai/claude-agent-sdk');
    _lg('getAgentSdk: import 成功 ' + (Date.now() - _t0) + 'ms');
  } catch (e) {
    _lg('getAgentSdk: import 失败 ' + (Date.now() - _t0) + 'ms: ' + (e && e.message || e));
    throw e;
  }
  return agentSdk;
}

function getState() {
  return { isRunning, aborted: abortController?.signal.aborted || false };
}

function isUsablePathDir(dir) {
  if (!dir || typeof dir !== 'string') return false;
  if (dir.includes('.asar') && !dir.includes('.asar.unpacked')) return false;
  try { return fs.existsSync(dir) && fs.statSync(dir).isDirectory(); } catch { return false; }
}

function isExternalTexPath(dir) {
  if (!dir || typeof dir !== 'string') return false;
  const n = dir.replace(/\\/g, '/').toLowerCase();
  if (n.includes('/assets/tinytex/')) return false;
  return n.includes('/texlive/') || n.endsWith('/texbin') || n.includes('/tinytex/bin/') || n.includes('/miktex/') || n.includes('/texmf/');
}

function isExternalPythonPath(dir) {
  if (!dir || typeof dir !== 'string') return false;
  const n = dir.replace(/\\/g, '/').toLowerCase();
  if (n.includes('/assets/python-env/') || (n.includes('parse') && n.includes('python-env'))) return false;
  return n.includes('/python3') || n.includes('/python/python') || n.includes('/python310/') || n.includes('/python311/') || n.includes('/python312/') || n.includes('/python313/') || n.includes('/windowsapps/');
}

function buildEffectivePath(extraDirs = []) {
  const systemPath = process.env.PATH || process.env.Path || '';
  const systemDirs = systemPath.split(path.delimiter).filter(Boolean)
    .filter(dir => !isExternalTexPath(dir))
    .filter(dir => !isExternalPythonPath(dir));
  // claude.exe 需要一个可用的 shell：bash（Git for Windows）或 pwsh（PowerShell 7）。即使 Git 装了但没进系统 PATH，
  //   也把检测到的 Git Bash 目录注入 agent PATH；若没 bash 但有 pwsh 7，则注入 pwsh 目录——保证 claude 能 spawn 到 shell。
  const gitBashDirs = (typeof resolveGitBashDirs === 'function') ? resolveGitBashDirs() : [];
  const shellDirs = gitBashDirs.slice();
  try {
    const pwshPath = (typeof resolvePwshPath === 'function') ? resolvePwshPath() : '';
    if (pwshPath) shellDirs.push(path.dirname(pwshPath));
  } catch (_) {}
  const seen = new Set();
  const dirs = [];
  for (const dir of [...shellDirs, ...extraDirs, ...systemDirs]) {
    if (!isUsablePathDir(dir)) continue;
    const key = dir.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    dirs.push(dir);
  }
  return dirs.join(path.delimiter);
}

// 递归收集某个求解方案目录下的全部 .md 规则文件（相对路径，稳定排序）。
//   清单驱动：用户可把自定义规则以任意「文件夹式」目录结构放进 solve/<方案>/，
//   只要扩展名是 .md 都会被抓取注入，不再硬编码 modules/1-约束规则.md 等具体文件名。
function collectRuleMarkdown(dir) {
  const out = [];
  if (!dir || !fs.existsSync(dir)) return out;
  let st;
  try { st = fs.statSync(dir); } catch (_) { return out; }
  if (!st.isDirectory()) return out;
  const walk = (d, rel) => {
    let entries;
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch (_) { return; }
    for (const e of entries) {
      if (e.name.startsWith('.')) continue;
      const p = path.join(d, e.name);
      const r = rel ? rel + '/' + e.name : e.name;
      if (e.isDirectory()) walk(p, r);
      else if (e.name.toLowerCase().endsWith('.md')) out.push(r);
    }
  };
  walk(dir, '');
  out.sort();
  return out;
}

function abort() {
  abortController?.abort();
  isRunning = false;
  stopFileWatcher();
  _compactSignal = null;
  // 真正杀死 SDK 派生的 claude.exe 进程树：abort 信号只是让 SDK 停止迭代，
  //   若不杀进程，claude 子进程（连带 bash/python/xelatex 子进程）仍在后台继续跑，
  //   用户暂停/退出后再进任务就发现"任务还在跑"。按可执行文件精确匹配并整树终止。
  try {
    const claudeExecutable = resolveClaudeCodeExecutable();
    if (claudeExecutable) require('../../core/process-manager').killExeProcessTree(claudeExecutable);
  } catch (e) { try { require('../../core/logger').log('[Task] abort 杀进程异常: ' + (e && e.message || e)); } catch {} }
  // 持久化非运行状态：用户主动暂停/终止时把工作区状态从 running 改为 stopped，
  //   避免退出重进后读到残留 running 而误判"任务还在跑"（保留 sessionId 以便继续恢复）
  try {
    if (_ctx?.workspace && _ctx.getProjectPath) {
      _ctx.workspace.markTaskStopped(_ctx.getProjectPath(), 'stopped');
    }
  } catch (e) { try { require('../../core/logger').log('[Task] abort 标记stopped异常: ' + (e && e.message || e)); } catch {} }
  if (_ctx?.setTaskState) _ctx.setTaskState(false, null);
  try { require('../../core/logger').log('[Task] 用户主动终止（abort）'); } catch {}
  return { success: true };
}

// 主动压缩上下文。
//   ⚠️ streamInput 注入 /compact 已被实测否决（时机敏感、压缩前回传假 error_during_execution、
//   无法可靠续跑）→ 改用官方可靠模式：独立 query({prompt:'/compact', options:{resume, continue:true,
//   maxTurns:1}})，从已保存的 sessionId 压缩后，由渲染层恢复。
//   模式统一（2026-08-07 定案）：**两种模式都从「任务不运行」状态压缩**——
//   - 求解模式：必须先**暂停任务**（暂停后会话已保存、live runner 已退出），压缩完渲染层
//     自动 onRun() 接回同一会话继续任务。
//   - 修改模式：任务不运行时（发送结束 runStatus='done'）压缩最后会话，压缩后跑一个短
//     continue query 输出进度摘要（不自动继续修改工作）。
function requestCompact(opts) {
  const w = _ctx?.getMainWindow ? _ctx.getMainWindow() : null;
  const notify = (type, payload) => { if (w && !w.isDestroyed()) w.webContents.send('agent-event', { type, payload: payload || {} }); };
  if (compactInFlight) return { success: false, error: '正在压缩中，请稍候' };
  // 两种模式都要求任务不在运行中（求解先暂停，修改先停止/等结束）
  if (isRunning) return { success: false, error: '请先暂停任务，再点击压缩' };

  const mode = (opts && opts.mode === 'modify') ? 'modify' : 'solve';
  compactInFlight = true;
  notify('context_compact_start', { mode });
  runStandaloneCompact(mode)
    .catch((e) => { try { require('../../core/logger').log('[Compact] 独立压缩异常: ' + (e && e.message || e)); } catch {} })
    .finally(() => { compactInFlight = false; });
  try { require('../../core/logger').log('[Task] 独立压缩已启动（任务不运行） mode=' + mode); } catch {}
  return { success: true };
}

// 独立压缩（任务不运行时调用，两种模式通用）：读已保存的 sessionId，跑官方 resume 模式
//   /compact query。不触碰任何 live runner，压缩完成发 context_compact_done {mode}。
//   求解模式由渲染层延迟自动 onRun() 恢复任务（resume 同一会话从断点续跑）；
//   修改模式额外跑一个短 continue query 输出进度摘要（不继续修改）。
async function runStandaloneCompact(mode) {
  const w = _ctx?.getMainWindow ? _ctx.getMainWindow() : null;
  const notify = (type, payload) => { if (w && !w.isDestroyed()) w.webContents.send('agent-event', { type, payload: payload || {} }); };
  try { require('../../core/logger').log('[Compact] 独立压缩开始 mode=' + mode); } catch {}

  // 读取已保存会话的 sessionId（暂停/结束后 runner 已写入，updateWsState 是 Object.assign 合并不会覆盖）
  const workDir = _ctx.getWorkDir ? _ctx.getWorkDir() : '';
  let sessionId = null;
  try {
    const wsState = _ctx.workspace.readWsState(workDir, mode) || {};
    sessionId = wsState.sessionId || null;
  } catch {}
  if (!sessionId) {
    notify('context_compact_done', { ok: false, saved: 0, mode, error: '找不到可压缩的会话（请先运行任务）' });
    return;
  }
  let sdkCtx = _lastSdkCtx;
  // 兜底：本会话从未运行过（如重启后任务仍暂停）→ 从 DB 设置重建 API 配置
  if (!sdkCtx || !sdkCtx.apiConfig) {
    try {
      const s = _ctx.db.getAllSettings() || {};
      const models = Array.isArray(s.apiModels) ? s.apiModels : [];
      const idx = s._activeModelIndex;
      const m = (idx >= 0 && models[idx]) ? models[idx] : null;
      const apiConfig = {
        baseURL: ((m && m.baseURL) || s.apiBase || '').trim(),
        apiKey: ((m && m.apiKey) || s.apiKey || '').trim(),
        model: ((m && m.name) || s.apiModel || '').trim(),
      };
      if (apiConfig.baseURL && apiConfig.apiKey && apiConfig.model) {
        sdkCtx = {
          apiConfig,
          effort: resolveTaskEffort('', s.effort, wsState.effort),
          effectiveEnvPath: buildEffectivePath([
            require('../../env/python').getPythonEnvDir ? require('../../env/python').getPythonEnvDir() : null,
            require('../../env/latex').getStatus().installed ? require('../../env/latex').getStatus().binDir : null,
          ]),
        };
      }
    } catch {}
  }
  if (!sdkCtx || !sdkCtx.apiConfig) {
    notify('context_compact_done', { ok: false, saved: 0, mode, error: '缺少 SDK 上下文，无法压缩' });
    return;
  }

  const { query } = await getAgentSdk();
  const cfg = _ctx.config || {};
  let networkEnabled = true;
  try {
    const netVal = _ctx.db?.getSetting('aiNetwork', '1');
    networkEnabled = (netVal === '1' || netVal === 1 || netVal === true || netVal === undefined || netVal === '');
  } catch {}
  if (sdkCtx.apiConfig.dataSource === 'local') networkEnabled = false;

  const claudeExecutable = resolveClaudeCodeExecutable();
  const latexStatus = require('../../env/latex').getStatus();
  const latexBinDir = latexStatus.installed ? latexStatus.binDir : null;
  const pythonEnv = require('../../env/python');
  const pythonBinDir = pythonEnv.getPythonEnvDir ? pythonEnv.getPythonEnvDir() : null;
  const env = buildAgentEnv(sdkCtx.apiConfig, latexBinDir, pythonBinDir, sdkCtx.effectiveEnvPath, networkEnabled, sdkCtx.effort, cfg);
  const baseOpts = {
    model: sdkCtx.apiConfig.model, cwd: workDir,
    pathToClaudeCodeExecutable: claudeExecutable || undefined,
    env,
    permissionMode: 'bypassPermissions', allowDangerouslySkipPermissions: true,
    // 稳定性：与 runner.js 一致禁用 Task(子代理)——Windows 无 OS 级沙箱，派生子代理会报错并多耗调用
    disallowedTools: ['Task'],
  };

  let compactOk = false, savedK = 0, compactError = '';
  try {
    const cq = query({ prompt: '/compact', options: { ...baseOpts, maxTurns: 1, resume: sessionId, continue: true } });
    // 超时兜底：/compact 理论上应短时间完成，防异常挂起锁死压缩按钮（180s 后 close 强制退出）
    const hardTimer = setTimeout(() => { try { require('../../core/logger').log('[Compact] 独立压缩超时中止'); } catch {} try { cq.close(); } catch {} }, 180000);
    for await (const m of cq) {
      if (m.type === 'system' && m.subtype === 'compact_boundary') {
        compactOk = true;
        compactError = '';
        const pre = m.compact_metadata?.pre_tokens || 0;
        const post = m.compact_metadata?.post_tokens || 0;
        savedK = pre > post ? Math.round((pre - post) / 1000) : 0;
      }
      if (m.type === 'system' && m.subtype === 'status' && m.compact_result === 'failed') {
        compactOk = false;
        compactError = m.compact_error || '压缩未能完成';
        try { require('../../core/logger').log('[Compact] 压缩失败: ' + compactError); } catch {}
      }
      if (m.type === 'result') break;
    }
    clearTimeout(hardTimer);
  } catch (e) {
    compactOk = false;
    compactError = (e && (e.message || e)) || '压缩未能完成';
    try { require('../../core/logger').log('[Compact] 独立 /compact 查询异常: ' + compactError); } catch {}
  }

  // 压缩结果立即通知渲染层：/compact 完成后即刻发送 context_compact_done 刷新压缩报告卡，
  //   避免修改模式续跑（可能数百轮）拖慢"压缩完成"事件，导致前端超时兜底误报"压缩超时未完成"。
  notify('context_compact_done', { ok: compactOk, saved: savedK, mode, error: compactOk ? '' : compactError });
  // final:true → 渲染层作为非流式通知（无后续流，避免残留闪烁光标）
  notify('text', {
    content: !compactOk
      ? '\n> ⚠️ 上下文压缩未完成：' + compactError + '\n\n'
      : (mode === 'modify'
          ? `\n> 📦 上下文已压缩（节省约 ${savedK}k tokens），正在继续完成修改任务…\n\n`
          : `\n> 📦 上下文已压缩（节省约 ${savedK}k tokens），即将自动继续任务…\n\n`),
    final: true,
  });

  // 修改模式：压缩后【继续完成修改任务】，而非之前"仅输出进度摘要"。
  //   修复：原实现压缩后让 agent"暂停修改工作，仅输出汇总摘要"，导致它 Read 任务记忆/索引/源码
  //   后只做分析就停——正是用户看到的"读了不干活"。现改为正式续跑：携带任务记忆 + 修改索引，
  //   用真实轮次预算继续落地修改，并把 agent 文本/工具事件流式转发给渲染层，让用户能看到它在干活。
  if (compactOk && mode === 'modify') {
    try {
      const intensityMap = { low: 0.6, medium: 1, high: 1.5, xhigh: 2 };
      const intensify = sdkCtx.effort && intensityMap[sdkCtx.effort] ? intensityMap[sdkCtx.effort] : 1;
      const contMaxTurns = Math.max(1, Math.round((cfg.modifyMaxTurns || cfg.maxTurns || 500) * intensify));
      const memFile = CONFIG.getTaskMemoryFile('modify');
      const contPrompt = '上下文压缩流程已结束。请立即重新 Read 工作区根目录的「' + memFile + '」恢复任务状态，并同时 Read「修改索引.md」获取文件定位地图，然后【继续完成之前的修改任务】——严格按照任务记忆里记录的「原始修改目标/当前修改目标、待办项」、按索引定位目标文件，用 Edit/Write 实际修改文件并重新运行生成产物。不要只输出摘要或分析就停，也不要重做已完成的部分。';
      const sq = query({ prompt: contPrompt, options: { ...baseOpts, maxTurns: contMaxTurns, resume: sessionId, continue: true } });
      let stepNo = 0;
      for await (const m of sq) {
        if (m.type === 'assistant' && m.message?.content) {
          const content = Array.isArray(m.message.content) ? m.message.content : [m.message.content];
          for (const b of content) {
            if (b.type === 'text' && b.text) notify('text', { content: b.text });
            else if (b.type === 'tool_use') { stepNo++; notify('tool_use', { toolName: b.name, input: b.input || {}, step: stepNo }); }
          }
        } else if (m.type === 'user' && m.message?.content) {
          const content = Array.isArray(m.message.content) ? m.message.content : [m.message.content];
          for (const b of content) {
            if (b.type === 'tool_result') {
              const o = typeof b.content === 'string' ? b.content : JSON.stringify(b.content || '');
              notify('tool_result', { toolName: 'Tool', output: o, isError: b.is_error || false });
            }
          }
        }
        if (m.type === 'result') break;
      }
      try { require('../../core/logger').log('[Compact] 修改模式压缩后继续修改 (maxTurns=' + contMaxTurns + ')'); } catch {}
    } catch (e) {
      try { require('../../core/logger').log('[Compact] 修改继续查询异常: ' + (e.message || e)); } catch {}
    }
  }

  try { require('../../core/logger').log('[Compact] 独立压缩结果 ok=' + compactOk + ' saved=' + savedK + 'k mode=' + mode); } catch {}
}

function resolveDisplayProjectName(ctx, opts, workDir, projectPath) {
  const fromOpts = opts?.apiConfig?.projectName || opts?.projectName || '';
  if (fromOpts && String(fromOpts).trim()) return String(fromOpts).trim();
  try {
    const sf = path.join(workDir, CONFIG.getWsStateFile('solve'));
    if (fs.existsSync(sf)) {
      const ws = JSON.parse(fs.readFileSync(sf, 'utf-8'));
      const name = ws.projectName || ws.displayName || '';
      if (name && String(name).trim()) return String(name).trim();
    }
  } catch {}
  try {
    const wsName = path.basename(workDir || '');
    const row = ctx.db?.prepare('SELECT display_name FROM name_overrides WHERE workspace_name = ?').get(wsName);
    if (row && row.display_name) return row.display_name;
  } catch {}
  return path.basename(projectPath || '') || '';
}

function resourceLaunchError(error) {
  const message=String(error&&error.message||error||'');
  if(/RESOURCE_LEGACY_SELECTION_MISSING/.test(message))return '该历史任务没有记录求解方案或论文模板，无法安全补全资源清单。原任务文件均已保留，请在“求解”中新建任务并重新导入原题与附件。';
  if(/RESOURCE_LEGACY_PARTIAL_MIGRATION/.test(message))return '该历史任务的资源迁移未完成，为避免覆盖文件已停止处理。原任务文件均已保留，请通过备份恢复后重试。';
  if(/RESOURCE_LEGACY_STATE_INVALID/.test(message))return '该历史任务的运行状态文件已损坏，无法确认原求解方案。原任务文件均已保留，请在“求解”中新建任务并重新导入原题与附件。';
  if(/RESOURCE_TASK_HASH_MISMATCH/.test(message))return '任务中的内置规则文件已被改动，资源校验未通过。请新建任务并在“编辑”中设置自定义规则；原任务不会被覆盖。';
  if(/RESOURCE_(?:PROVENANCE|TASK|INTEGRITY|MANIFEST|SCHEME|WORKSPACE)/.test(message))return '任务资源校验未通过，原任务文件均已保留。请重新载入该任务后重试，或新建任务继续。';
  return message||'任务资源准备失败，原任务文件均已保留。';
}

function upsertMarkdownSection(markdown, heading, body) {
  const marker = '## ' + heading;
  const start = markdown.indexOf(marker);
  if (start < 0) {
    return markdown.trimEnd() + '\n\n' + marker + '\n\n' + body.trim() + '\n';
  }
  const nextSection = markdown.indexOf('\n## ', start + marker.length);
  const before = markdown.slice(0, start).trimEnd();
  const after = nextSection >= 0 ? markdown.slice(nextSection).trimStart() : '';
  return before + (before ? '\n\n' : '') + marker + '\n\n' + body.trim() + '\n' +
    (after ? '\n' + after + (after.endsWith('\n') ? '' : '\n') : '');
}

async function launch(opts = {}) {
  const ctx = _ctx;
  if (!ctx) throw new Error('TaskService not initialized');
  // Legacy tasks predate task-local resource snapshots. Migrate only a
  // recognizable task and preserve its existing outputs/helper bytes. The
  // normal resolver below remains the authority and still rejects tampering.
  if (opts.modifyMode !== true) {
    const requested = opts.projectPath && path.isAbsolute(opts.projectPath) ? opts.projectPath : ctx.getWorkDir();
    try {
      if(opts.apiConfig?.discussionMode!==true&&ctx.rulesLib&&typeof ctx.rulesLib.migrateLegacyTaskResources==='function')ctx.rulesLib.migrateLegacyTaskResources(requested);
      const {record}=require('../resource-resolution').resolveTaskResources(requested);
      const template=opts.apiConfig?.template;
      if(!opts.apiConfig?.discussionMode&&template&&template!=='自动识别'&&template!==record.paperFormat&&template!==record.template){
        return {success:false,error:'当前论文与所选模板不符，请在项目参数中确认切换后再启动。'};
      }
    }
    catch(e) { return {success:false,error:resourceLaunchError(e)}; }
  }


  // 性能诊断：记录启动链路各阶段耗时（定位"启动卡顿"）
  const _pt = Date.now();
  const _mark = (label) => { try { require('../../core/logger').log('[perf] launch:' + label + '=' + (Date.now() - _pt) + 'ms'); } catch {} };
  _mark('entry');
  try { require('../../core/logger').log('[Diag] launch() 已进入 | workDir=' + (ctx.getWorkDir ? ctx.getWorkDir() : '?') + ' | projectPath=' + (opts.projectPath || ctx.getProjectPath ? (ctx.getProjectPath ? ctx.getProjectPath() : '') : '')); } catch {}

  // 激活校验：用 authService 的许可证判定（基于缓存+服务器同步），不再依赖本地 inviteVerified 字段
  if (!authService.verifySessionForOperation()) {
    isRunning = false; abortController = null;
    if (ctx.setTaskState) ctx.setTaskState(false, null);
    return { success: false, error: '软件未激活，请先验证激活码' };
  }

  const projectPath = opts.projectPath || '';
  if (projectPath && (projectPath.includes('..') || projectPath.includes('~'))) {
    return { success: false, error: '非法项目路径' };
  }

  // 残留运行态自愈：正常流程运行按钮在 runStatus==='running' 时已被 UI 禁用，不会走到这里。
  //   能走到这（isRunning===true）说明是 renderer↔main 脱同步（如窗口崩溃后重载、旧任务未复位）
  //   留下的「僵尸任务」——用户已明确要点新任务，UI 又管控不了它。用 abort 安全收尾旧任务并复位，
  //   不再弹「任务正在运行」挡住新任务（曾导致"重载后莫名其妙不能开新任务"）。
  //   先 abort 旧任务并**等待其收尾**（旧任务的异步 run() 收尾会复位 isRunning/abortController），
  //   避免旧任务收尾与新任务状态互相覆盖；超时兜底 8s 后强制复位。
  if (isRunning) {
    try { abortController?.abort?.(); } catch(e) {}
    try { if (authService.stopTaskVerifyTimer) authService.stopTaskVerifyTimer(); } catch(e) {}
    await new Promise(function(_res) {
      var _t = setTimeout(function() { _res(); }, 8000);
      var _iv = setInterval(function() { if (!isRunning) { clearInterval(_iv); clearTimeout(_t); _res(); } }, 100);
    });
    isRunning = false; abortController = null; activeQuery = null; compactInFlight = false; activeTaskIsModify = false; _compactSignal = null;
    if (ctx.setTaskState) ctx.setTaskState(false, null);
    try { require('../../core/logger').log('[Task] 检测到残留运行态，已中止并复位，重新启动新任务'); } catch(e) {}
  }
  abortController = new AbortController();
  isRunning = true;
  if (ctx.setTaskState) ctx.setTaskState(true, abortController);

  // 新任务启动时清除旧会话ID，防止串任务
  try {
    const _wsPath = ctx.getProjectPath ? ctx.getProjectPath() : '';
    if (_wsPath && ctx.workspace) {
      const _old = ctx.workspace.readWsState(_wsPath, 'solve') || {};
      if (_old.sessionId) {
        ctx.workspace.writeWsState(_wsPath, { sessionId: '' }, 'solve');
      }
    }
  } catch {}

  _mark('beforeSdk');
  const { query } = await getAgentSdk();
  _mark('getAgentSdk');
  const userCfg = opts.apiConfig || {};
  const userBase = (userCfg.apiBase || '').trim();
  const userKey = (userCfg.apiKey || '').trim();
  const userModel = (userCfg.apiModel || '').trim();

  let apiConfig;
  if (!userKey && !userBase) {
    const sessionToken = authService.getSessionToken ? authService.getSessionToken() : '';
    // 通过本地代理转发，注入安全 headers
    const apiProxy = require('../proxy');
    const { getBackendBase } = require('../../core/backend-url');
    const proxyUrl = getBackendBase() + '/api/v1/proxy';
    apiProxy.setTarget(proxyUrl, sessionToken || 'parse-placeholder', userModel || CONFIG.defaultModel);
    // 启用服务端代理直通模式（只加安全头，不做 OpenAI 转换）
    apiProxy.enableServerProxyMode(
      proxyUrl,
      authService.getSecurityHeaders
    );
    await apiProxy.start();
    apiConfig = {
      baseURL: apiProxy.getProxyURL(),
      apiKey: sessionToken || 'parse-placeholder',
      model: userModel || CONFIG.defaultModel,
    };
  } else {
    apiConfig = { baseURL: userBase, apiKey: userKey, model: userModel };
    // 诊断日志：确认路由判定与端点（排查"模型不存在/无法转发"用），写入持久化日志
    const isAnth = isAnthropicEndpoint(apiConfig.baseURL, userCfg.apiFormat);
    const logLine = '[Task] 路由判定 | base=' + apiConfig.baseURL + ' | apiFormat=' + userCfg.apiFormat + ' | isAnthropic=' + isAnth;
    try { require('../../core/logger').log(logLine); } catch {}
    if (!isAnth && apiConfig.baseURL) {
      const targetBase = apiConfig.baseURL;
      try {
        const apiProxy = require('../proxy');
        apiProxy.setTarget(targetBase, apiConfig.apiKey, apiConfig.model, userCfg.apiFormat);
        // 必须先等代理真正监听成功再取端口（旧代码 start() 同步返回旧端口 → 连死端口 ECONNREFUSED）
        await apiProxy.start();
        apiConfig.baseURL = apiProxy.getProxyURL();
        try { require('../../core/logger').log('[Task] 启用 OpenAI 转换代理 | 代理=' + apiConfig.baseURL + ' | 目标=' + targetBase); } catch {}
      } catch (err) { return { success: false, error: '无法启动 API 代理：' + err.message }; }
    }
  }

  apiConfig.discussionMode = userCfg.discussionMode === true;
  apiConfig.clientRunId = userCfg.clientRunId;
  const prompt = opts.prompt?.trim() || '开始求解';
  const isModify = opts.modifyMode === true;
  const isDiscussion = userCfg.discussionMode === true;

  // 任务隔离：优先用「本次要跑的任务」显式传入的绝对工作区路径，绕开全局 currentTimestamp/workspaceOverride 的串任务
  //   （opts.projectPath 在历史装载/模板切换时是绝对路径；新建任务时 prepareWorkspace 已把 ctx 钉到绝对路径，此处兜底）。
  let workDir = (projectPath && path.isAbsolute(projectPath)) ? projectPath : ctx.getWorkDir();
  apiConfig.outDir = workDir;
  apiConfig.autoOpen = !isDiscussion && userCfg.autoOpen === true;
  if (!fs.existsSync(workDir)) {
    if (isDiscussion) return { success: false, error: '只读讨论需要现有项目目录' };
    try {
      fs.mkdirSync(workDir, { recursive: true });
      ['题目', '数据', '求解', '论文'].forEach(d => {
        const dir = path.join(workDir, d);
        if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      });
    } catch (e) { return { success: false, error: '无法创建工作区目录' }; }
  }
  let savedSettings = {};
  try { savedSettings = ctx.db?.getAllSettings?.() || {}; } catch {}
  // Pin the persisted policy once so prompts and every SDK continuation agree.
  let networkEnabled = true;
  try {
    const netVal = ctx.db?.getSetting('aiNetwork', '1');
    networkEnabled = (netVal === '1' || netVal === 1 || netVal === true || netVal === undefined || netVal === '');
  } catch {}
  if (userCfg.dataSource === 'local') networkEnabled = false;
  let savedWorkspaceState = {};
  try { savedWorkspaceState = ctx.workspace?.readWsState?.(workDir, isModify ? 'modify' : 'solve') || {}; } catch {}
  const effectiveEffort = resolveTaskEffort(userCfg.effort, savedSettings.effort, savedWorkspaceState.effort);
  try { require('../../core/logger').log('[Task] resolved effort=' + effectiveEffort); } catch {}
  _mark('workdir');

  // 任务滚动记忆：预创建内部笔记文件「任务记忆.{mode}.md」，保证 agent 开工即有笔记载体。
  //   agent 按提示词指令滚动维护它；应用侧在恢复/压缩场景把它注入上下文（见 prompt.js）。
  //   记忆独立：solve/modify 各用各的记忆文件，互不串扰。
  try {
    const memMode = isModify ? 'modify' : 'solve';
    const memPath = path.join(workDir, CONFIG.getTaskMemoryFile(memMode));
    if (!isDiscussion && !fs.existsSync(memPath)) {
      const memGoal = (isModify && prompt) ? ('- 原始修改目标：' + prompt + '\n') : '';
      fs.writeFileSync(memPath,
        '# 任务记忆\n\n' +
        '- 任务类型：' + (isModify ? '修改' : '求解') + '\n' +
        '- 启动时间：' + new Date().toLocaleString('zh-CN') + '\n' +
        '- 阶段：initializing（尚未开始）\n' +
        (memGoal) +
        '- 说明：agent 在每个阶段完成后，把当前进度与关键决策精简更新到这里；上下文一旦被压缩，必须立即重新 Read 本文件，按「原始修改目标」继续推进，不要停下/不要只输出摘要。\n',
        'utf-8');
    }
  } catch {}

  // 装配失败（模板引用的规则被删）→ 阻止任务空跑
  try {
    const _wsSt = ctx.workspace.readWsState(projectPath || ctx.getProjectPath(), 'solve');
    if (_wsSt && _wsSt.assemblyError) {
      return { success: false, error: '工作区装配失败：' + _wsSt.assemblyError + '（请在「设置-规则库」中重新选择求解方案/论文格式）' };
    }
  } catch {}

  let promptWithContext = prompt;
  let resumeSessionId = null;
  // 解耦后无模板目录：模板名/主名存在即视为有项目（不再依赖目录存在）
  const hasProject = !!(opts.projectPath || ctx.getProjectPath());
  const { buildResumeContext } = require('./prompt');

  // 续跑硬门：工作区里已经存在真实求解/论文产物时，这一轮只允许修补缺口。
  //   否则模型会从"读题"重新开工，把已完成的三问重跑一遍，持续消耗额度。
  const priorWork = !isDiscussion && !isModify ? inspectPriorWork(workDir) : null;

  if (!isDiscussion && !isModify && ctx.workspace) {
    try {
      const wsState = ctx.workspace.readWsState(projectPath || ctx.getProjectPath(), 'solve');
      if (wsState && (wsState.status === 'stopped' || wsState.status === 'error' || Number(wsState.progress || 0) > 0)) {
        if (wsState.sessionId) {
          resumeSessionId = wsState.sessionId;
          const errorMsg = wsState.errorMessage || '';
          const isApiError = /余额|欠费|402|401|429|500|502|503|Key|quota|insufficient|balance/i.test(errorMsg);
          const _memName = CONFIG.getTaskMemoryFile('solve');
          promptWithContext = [
            '═══ 【继续求解 — 不要从头开始！】 ═══',
            isApiError ? '上次因 API 问题中断，现在应已恢复，直接继续。' : '',
            '0. 先 Read ' + _memName + '（工作区根目录，若存在）恢复上下文',
            '1. 先 ls 查看求解/目录，确认已有哪些问题目录和文件',
            '2. 已完成的问题不要重做，只处理未完成的部分',
            '3. 直接从上次中断的位置继续',
            '═══ 用户指令 ═══', prompt,
          ].filter(Boolean).join('\n');
        } else {
          const resumeContext = buildResumeContext(wsState, workDir);
          if (resumeContext) {
            const _memName2 = CONFIG.getTaskMemoryFile('solve');
            promptWithContext = [
              '═══ 【继续求解 — 不要从头开始！】 ═══', resumeContext,
              '═══ 继续规则 ═══',
              '0. 先 Read ' + _memName2 + '（工作区根目录，若存在）恢复上下文',
              '1. 先 ls 查看求解/目录，确认已有哪些问题目录和文件',
              '2. 已完成的问题不要重做，只处理未完成的部分',
              '3. 直接从上次中断的位置继续，不要重新读题',
              '═══ 用户指令 ═══', prompt,
            ].filter(Boolean).join('\n');
          }
        }
      }
    } catch {}
  }

  if (priorWork) {
    promptWithContext = [
      '═══ 【续跑模式 — 禁止整题重做】 ═══',
      priorWork,
      '',
      '硬性规则（违反即视为本轮失败）：',
      '- 不要重新读题、不要重写求解计划、不要重跑已完成的问题。',
      '- 先检查 求解/求解计划.md 的逐问首轮状态。若仍有问题为 PENDING 或没有首轮记录，先按题号对每个未尝试问题各执行一次首轮求解并记录结果，不在此期间修复已完成问题。',
      '- 只有全部问题都有首轮状态后才进入修复轮；按失败清单逐题修复，改后复跑受影响验证并更新状态。无法闭合的缺口保留 UNKNOWN/REVIEW_REQUIRED。',
      '- 缺口报告在 求解/general-capability-report.json、求解/quality-report.json、求解/validation-summary.json。',
      '- 若某缺口无法在本地证据内闭合，保留 REVIEW_REQUIRED 并说明缺什么，不要伪造 PASS。',
      '',
      '═══ 用户指令 ═══',
      prompt,
    ].filter(Boolean).join('\n');
  }

  if (!isDiscussion) {
    if (!resumeSessionId && !isModify) {
      // 性能：preReadInputs 已异步化（python 提取用 spawn），且会按源文件 mtime 快速复用摘要。
      try { await preReadInputs(workDir, require('../../env/python')); } catch (e) { console.warn('[preRead] 预读失败:', e.message); }
    }
  }
  _mark('preRead');

  const problemSpec = !isDiscussion && !isModify ? (() => {
    try {
      const p = path.join(workDir, '题目', 'problem-spec.json');
      return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf-8')) : buildProblemSpec(workDir);
    } catch { return buildProblemSpec(workDir); }
  })() : null;
  if (!isDiscussion && !isModify) {
    try { initializeTaskLifecycle(workDir, { taskId: path.basename(workDir) }); } catch {}
  }

  const recentChat = isModify ? (opts._recentChat || []) : [];
  const { buildPrompt } = require('./prompt');

  // The same pinned snapshot feeds the real task and isolated Agent Mock.
  const isSurvey = require('./survey-prompt').isSurveyWorkspace(workDir);
  let preBlocks = '', preloadedRules = '', taskPreferences = null, preferencePrompt = '';
  if (!isDiscussion && !isModify) {
    try {
      const currentSettings = ctx.db?.getAllSettings ? ctx.db.getAllSettings() : {};
      taskPreferences = normalizeTaskPreferences(currentSettings, isSurvey ? {} : userCfg);
      preferencePrompt = buildPreferencePrompt(taskPreferences);
      writeTaskPreferenceSnapshot(workDir, taskPreferences);
      const loaded = require('./resource-rules').loadTaskRules(workDir, {
        effort:effectiveEffort,
        writingLang:taskPreferences.writingLang,
        preferencePrompt,
      });
      preBlocks = loaded.preBlocks;
      preloadedRules = loaded.preloadedRules;
      try { require('../../core/logger').log('[Resources] manifest=' + loaded.diagnostics.manifestVersion + ' template=' + loaded.diagnostics.template + ' scheme=' + loaded.diagnostics.solveScheme + ' helper=' + loaded.diagnostics.pythonCommon.sha256); } catch {}
    } catch(e) {
      isRunning=false;abortController=null;
      if(ctx.setTaskState)ctx.setTaskState(false,null);
      return {success:false,error:e.message};
    }
  }

  // 工作区 CLAUDE.md（SDK 会自动读，因此写简化版）
  //   完整规则不塞在这里，单独注入 prompt。这里只写当前工作目录和模式，
  //   防止 SDK 找不到 CLAUDE.md 时自己搜索。
  if (!isDiscussion) try {
    const mdPath = path.join(workDir, 'CLAUDE.md');
    const bakPath = path.join(workDir, '.CLAUDE.md.solve.bak');
    if (isSurvey) {
      const surveyGuide = '# 市调协作模式\n先读 `论文/市调交接.md`，按本轮提示词与队员确认推进。所有操作限定在工作区。\n';
      if (!fs.existsSync(mdPath)) fs.writeFileSync(mdPath, surveyGuide, 'utf8');
    } else if (isModify) {
      if (fs.existsSync(mdPath) && !fs.existsSync(bakPath)) {
        fs.copyFileSync(mdPath, bakPath);
      }
      fs.writeFileSync(mdPath, '# 修改模式\n工作目录：.\n按用户指令执行修改。\n工作区只在此目录下操作。\n收到用户修改指令后，主动读取相关文件并完成修改，不要只读文件不落地改动；改完向用户说明结果。\n', 'utf-8');
    } else {
      // 求解模式：如果有备份就恢复；没有就新建简化版
      if (fs.existsSync(bakPath)) {
        fs.copyFileSync(bakPath, mdPath);
        try { fs.unlinkSync(bakPath); } catch {}
      } else {
        fs.writeFileSync(mdPath,
          '# 求解模式\n工作目录：.' +
          '\n流程：读题 → 写求解计划 → 逐题求解 → 写论文 → 编译。\n' +
          '所有操作只在此目录下进行；题目存 题目/、数据存 数据/、代码写 求解/、论文放 论文/。\n',
          'utf-8');
      }
    }
  } catch (e) { console.warn('parse: CLAUDE.md 写入失败:', e.message); }

  const finalPrompt = userCfg.discussionMode === true
    ? ['【只读讨论】使用中文讨论和核对证据。只读取当前工作目录；本轮未授权模型创建或修改文件，不运行命令，不把讨论标记为已执行。', '工作目录：'+workDir, promptWithContext].join('\n\n')
    : buildPrompt({ isModify, workDir, prompt: promptWithContext, isResume: !isModify && !!resumeSessionId, recentChat, preBlocks, preloadedRules, problemSpec, networkEnabled });
  _mark('buildPrompt');

  // 写入并刷新本次任务的偏好快照。重跑旧任务时必须覆盖旧值，不能保留上次开关结果。
  if (!isSurvey && !isModify && hasProject && taskPreferences) {
    try {
      const mdPath = path.join(workDir, 'CLAUDE.md');
      if (fs.existsSync(mdPath)) {
        const md = fs.readFileSync(mdPath, 'utf-8');
        const updated = upsertMarkdownSection(md, '赛题信息', preferencePrompt);
        if (updated !== md) fs.writeFileSync(mdPath, updated, 'utf-8');
      }
    } catch (e) {
      try { require('../../core/logger').log('[Preferences] CLAUDE.md 写入失败: ' + (e.message || e)); } catch {}
    }
  }

  // 注入队伍信息到论文封面（论文模板已装配，确保封面显示本次设置的队伍信息，不被旧数据污染）
  if (!isDiscussion && !isSurvey && !isModify && hasProject) {
    const cover = require('../project').injectTeamInfo('', '', taskPreferences, workDir);
    if (!cover.success) require('../../core/logger').warn('[Preferences] ' + cover.error);
  }

  const win = ctx.getMainWindow();
  if (win && !win.isDestroyed()) {
    win.webContents.send('agent-event', { type: 'state', payload: { status: 'running', workDir } });
  }

  startFileWatcher(workDir, win);

  const taskLogId = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const displayProjectName = resolveDisplayProjectName(ctx, opts, workDir, projectPath);

  if (ctx.db) {
    ctx.db.prepare(`INSERT INTO task_logs (id, task_type, status, project_name, workspace_name, started_at) VALUES (?, ?, ?, ?, ?, datetime('now'))`)
      .run(taskLogId, isModify ? 'modify' : 'solve', 'running', displayProjectName, path.basename(workDir));
  }

  // 真实账单基线：任务开始拍一张提供方余额快照（免费接口；失败只记 UNKNOWN，不阻塞任务）
  try {
    const providerBilling = require('../modeling-v3/provider-billing');
    const { inferProviderFromConfig } = require('../modeling-v3/provider-usage');
    providerBilling.recordSnapshot({
      db: ctx.db,
      taskId: taskLogId,
      provider: inferProviderFromConfig(apiConfig || {}),
      phase: 'task_start',
      config: apiConfig || {},
    }).catch(() => {});
  } catch {}

  if (!isDiscussion && ctx.workspace) {
    ctx.workspace.markTaskStarted(projectPath || ctx.getProjectPath(), {
      taskType: isModify ? 'modify' : 'solve', model: apiConfig.model,
      projectName: displayProjectName, inputFiles: opts.inputFiles || [],
      effort: effectiveEffort
    });
  }

  // Discussion events go to the workbench, never to the solver's workspace checkpoint.
  const run = createRunner(isDiscussion ? { ...ctx, workspace: null } : ctx);
  const effectiveEnvPath = buildEffectivePath([
    require('../../env/python').getPythonEnvDir ? require('../../env/python').getPythonEnvDir() : null,
    require('../../env/latex').getStatus().installed ? require('../../env/latex').getStatus().binDir : null,
  ]);
  _mark('preRun');
  // 保存 SDK 启动上下文，供求解模式「暂停后独立压缩」复用（无 live runner）
  _lastSdkCtx = { apiConfig, effort: effectiveEffort, effectiveEnvPath };
  // 与 runner 共享的压缩请求信号（runner 主循环消费后置位 reset）
  const compactSignal = { requested: false, mode: 'solve' };
  _compactSignal = compactSignal;
  const _thisAbort = abortController;  // 本次运行实际拥有的 abort 控制器，供收尾时确认是否仍为本任务的
  run({ query, apiConfig, effort: effectiveEffort, networkEnabled, workDir, effectiveWorkDir: workDir, effectiveEnvPath, prompt: finalPrompt, isModify, hasProject, taskLogId, resumeSessionId,
        onQuery: (q) => { activeQuery = q; activeTaskIsModify = !!isModify; },
        onCompactDone: () => { compactInFlight = false; },
        compactSignal })
    .then(() => {
      // 只有仍占用本任务控制器的收尾才复位模块状态；已被新任务接管（残留自愈超时兜底）则不动，避免覆盖。
      if (abortController !== _thisAbort) return;
      // 正常完成也复位模块级 isRunning/abortController（runner 内部只复位了 ctx 状态），
      //   否则界面永远卡"运行中"、心跳一直报任务在跑。
      isRunning = false; abortController = null; activeQuery = null; compactInFlight = false; activeTaskIsModify = false; _compactSignal = null;
      // 保留 _lastSdkCtx：求解模式「暂停后压缩」需要复用本次 SDK 上下文（暂停会走到这里，清掉就压缩不了）
      if (ctx.setTaskState) ctx.setTaskState(false, null);
    })
    .catch(err => {
      // 已被新任务接管（残留自愈超时后旧任务才收尾）：本次错误无关紧要，跳过以免误杀新任务的子进程/状态。
      if (abortController !== _thisAbort) { console.warn('parse: 已过期的旧任务收尾被忽略'); return; }
      console.error('parse: 未捕获异常', err);
      const { normalizeError } = require('./prompt');
      const message = normalizeError(err);
      // 用户主动终止：SDK 在 abort 后可能抛 AbortError / "Operation aborted"，这不是真实失败。
      //   必须在下一次启动前先判定 aborted（后面会清空 abortController），否则被 normalizeError
      //   包装成「❌ 任务出错」，导致"用户主动终止却显示任务出错"的 bug。
      const wasAborted = !!(abortController?.signal?.aborted) || /abort|cancel|cancelled/i.test(err?.name || '' ) || /Operation aborted|abort/i.test(err?.message || '');
      isRunning = false; abortController = null; activeQuery = null; compactInFlight = false; activeTaskIsModify = false; _compactSignal = null;
      if (ctx.setTaskState) ctx.setTaskState(false, null);
      if (wasAborted) {
        // 用户主动终止：不标记错误、不弹「任务出错」，改为 stopped 状态与用户中断收尾
        try { if (!isDiscussion && ctx.workspace) ctx.workspace.markTaskStopped(projectPath || ctx.getProjectPath(), 'stopped'); } catch {}
        try { ctx.db.prepare("UPDATE task_logs SET status = 'cancelled', finished_at = datetime('now'), error_msg = ? WHERE id = ?").run('用户主动终止', taskLogId); } catch {}
        try { const _ce = resolveClaudeCodeExecutable(); if (_ce) require('../../core/process-manager').killExeProcessTree(_ce); } catch {}
        const w = ctx.getMainWindow();
        if (w && !w.isDestroyed()) w.webContents.send('agent-event', { type: 'state', payload: { status: 'idle' } });
        return;
      }
      if (!isDiscussion && ctx.workspace) ctx.workspace.markTaskError(projectPath, { message });
      const w = ctx.getMainWindow();
      if (w && !w.isDestroyed()) {
        const rawMessage = err?.message || String(err || '');
        const hint = /余额|402|insufficient|balance|quota/i.test(rawMessage) ? '（充值后可点击"继续"恢复）' : '';
        w.webContents.send('agent-event', { type: 'error', payload: { message: message + hint, fatal: true } });
      }
    });

  return { success: true };
}

function init(ctx) { _ctx = ctx; }

// In-place resets predate task-pinned resources. They must not delete history
// before discovering that its snapshot cannot be replaced. Allocate a new task
// through the existing template/upload flow; the renderer itself stays unchanged.
function resetSolvePaper() {
  if (!_ctx) return {success:false,error:'服务未初始化'};
  return {success:false,error:'RESOURCE_HISTORY_RESET_BLOCKED：为保留历史任务及其资源版本，请新建独立任务并导入原题与附件；原任务未被修改。'};
}

module.exports = {
  init, launch, abort, getState, resetSolvePaper, requestCompact,
  isUsablePathDir, isExternalTexPath, isExternalPythonPath, buildEffectivePath,
  resolveDisplayProjectName,
  inspectPriorWork,
  getSolverExecutableProbeResult: () => require('./executable').getSolverExecutableProbeResult(),
};
