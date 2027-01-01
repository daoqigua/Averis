// parse — 任务运行核心循环
const path = require('path');
const fs = require('fs');
const { app } = require('electron');
const { toShortPath } = require('../../core/safe-path');
const pythonEnv = require('../../env/python');
const latexEnv = require('../../env/latex');
const apiProxy = require('../proxy');
const { resolveClaudeCodeExecutable, isPackagedAsarRuntime, getClaudeExecutableDiagnostics } = require('./executable');
const { startFileWatcher, stopFileWatcher } = require('./watcher');
const {
  readReworkGuard,
  writeReworkGuard,
  clearReworkGuard,
  reworkIsStuck,
  buildReworkSignature,
} = require('./rework-guard');
const { normalizeError } = require('./prompt');
const dbModule = require('../../core/database');
const CONFIG = require('../../core/config');
const { buildArtifactManifest, writeArtifactManifest } = require('../modeling-v3/artifact-manifest');
const { createLedger, sanitizeError } = require('../modeling-v3/task-ledger');
const { readTaskStream, canResumeStream, streamFailureMessage } = require('./stream-recovery');
const { inferProviderFromConfig } = require('../modeling-v3/provider-usage');
const { normalizeUsage, buildUsageRecord } = require('../modeling-v3/cost-recorder');
const { runModelingPostRun, recordMaterialPause, recordReviewHandoff } = require('../modeling-v3/local-validation');
const { assessQuestionFirstPass, questionKey } = require('../modeling-v3/question-progress');
const { taskContractVersion } = require('../modeling-v3/general-capability');
const {
  blockingGaps,
  summarizeGaps,
  buildCapabilityContinuationPrompt,
  buildQuestionFirstPassContinuationPrompt,
} = require('../modeling-v3/completion-gate');
const { startAttempt, finishAttempt, listFiles, readProvenance, isImmutableInput } = require('../modeling-v3/provenance');
const { classifyApiError } = require('../modeling-v3/retry-policy');

// 稳定性：parse 是单代理流水线，用不到 Claude Code 的 Task(子代理) 工具，反而被它坑——
//   Windows 无 OS 级沙箱，CLI 派生子代理会触发「不支持创建子代理/砂箱」类报错并额外消耗多次模型调用，
//   扰动整条任务的进度与上下文。rules-library 与提示词均未使用 Task（见 ARCHITECTURE §10），
//   故在每次 query() 里显式禁用该工具，从根源消除这类报错。
const DISALLOW_TOOLS = ['Task'];

function canHandOffScientificReview(report, gaps, firstPassComplete, baseIncomplete) {
  if (!firstPassComplete || baseIncomplete || !Array.isArray(gaps) || !gaps.length) return false;
  if (!gaps.every(item => item.capabilityId === 'validation_integrity')) return false;
  const validation = (Array.isArray(report?.capabilities) ? report.capabilities : [])
    .find(item => item.id === 'validation_integrity');
  const questions = Array.isArray(validation?.evidence?.questions) ? validation.evidence.questions : [];
  if (!questions.length) return false;
  return questions.every(item => (
    ['PASS', 'UNKNOWN', 'REVIEW_REQUIRED'].includes(item.status)
    && item.caseExecutionStatus !== 'FAIL'
    && Number(item.failedCaseCount || 0) === 0
  )) && questions.some(item => ['UNKNOWN', 'REVIEW_REQUIRED'].includes(item.status));
}

function createRunner(ctx) {
  return async function run({ query, apiConfig, effort, networkEnabled: providedNetworkEnabled, workDir, effectiveWorkDir, effectiveEnvPath, prompt, isModify, hasProject, taskLogId, resumeSessionId, onQuery, onCompactDone, compactSignal }) {
    if (!isModify) require('../resource-resolution').resolveTaskResources(workDir);
    const cfg = ctx.config;
    // The workspace state must be written to the task that is actually running.
    // ctx.getProjectPath() is a single global that can point at another task
    // when the user switches workspaces while a run is finishing; using it here
    // left the real task's .parse-ws.solve.json stuck on `status: running` while
    // the completion was written somewhere else.
    const projectPath = workDir || ctx.getProjectPath();
    const isSurvey = require('./survey-prompt').isSurveyWorkspace(workDir);
    const isDiscussion = apiConfig?.discussionMode === true;
    const deniedTools = isDiscussion ? [...DISALLOW_TOOLS,'Write','Edit','MultiEdit','NotebookEdit','Bash'] : DISALLOW_TOOLS;
    const wb = require('../workbench-service');
    const wbRun = wb.beginRun(workDir,apiConfig?.model || '',isDiscussion?'discussion':isModify?'revision':'continue',apiConfig?.clientRunId);
    const contractEnforcedAtStart = taskContractVersion(workDir) >= 1;
    const _ac = ctx.getAbortController();
    const startedAt = Date.now();
    let attemptProvenance = null;
    let modelingLedger;
    // Persist every new ledger event (responses, retries, failures, session totals)
    // to the append-only JSONL. Previously only the return value of observe() was
    // written, so request_failed and session_usage never reached the incremental
    // trail even though they existed in the final snapshot.
    const persistLedgerEvents = () => {
      if (isDiscussion || !modelingLedger || !workDir) return;
      try {
        const fresh = modelingLedger.drain();
        if (!fresh.length) return;
        const solveDir = path.join(workDir, '求解');
        fs.mkdirSync(solveDir, { recursive: true });
        fs.appendFileSync(
          path.join(solveDir, 'model-call-events.jsonl'),
          fresh.map(event => JSON.stringify(event)).join('\n') + '\n',
          'utf8',
        );
      } catch (e) {
        try { require('../../core/logger').warn('Model usage event write failed: ' + e.message); } catch {}
      }
    };
    let stepCount = 0, inputTokens = 0, outputTokens = 0, cacheReadTokens = 0, cacheWriteTokens = 0, usageSource = 'estimated', lastActivity = Date.now();
    // 实时用量广播：任务进行中每 4s 把账本累计值推给界面，
    // 让底部栏能像上游客户端那样实时看到 token 与缓存命中，而不是等任务结束才有数。
    let _lastUsageEmit = 0;
    const emitLiveUsage = (force) => {
      if (!modelingLedger) return;
      const now = Date.now();
      if (!force && now - _lastUsageEmit < 4000) return;
      _lastUsageEmit = now;
      try {
        // 用 liveUsage()：运行中只累加已观测到的响应，缺失字段保留 null。
        const s = typeof modelingLedger.liveUsage === 'function'
          ? modelingLedger.liveUsage()
          : modelingLedger.summary();
        const input = Number.isFinite(s.inputTokens) ? s.inputTokens : 0;
        const output = Number.isFinite(s.outputTokens) ? s.outputTokens : 0;
        // null = 上游没回传该字段；必须原样传 null，
        //   否则界面会把「未知」画成「0% 命中」，等于用 0 冒充真实观测。
        const cacheRead = Number.isFinite(s.cacheReadTokens) ? s.cacheReadTokens : null;
        const cacheWrite = Number.isFinite(s.cacheWriteTokens) ? s.cacheWriteTokens : null;
        send('tokens', { input, output, cacheRead, cacheWrite, live: true });
      } catch {}
    };
    let _autoAbort = false; // 自动中止（超时/无响应）≠ 用户主动终止，标记以区分状态归属
    let totalOutputChars = 0, activeTool = null, capturedSessionId = null, lastToolName = null;
    let preFinishEvidence = null;
    let preFinishBlockingGaps = [];
    let preFinishBaseIncomplete = '';
    const missingPdf = '论文/论文.pdf 未生成（还未编译）';
    const shortPaper = '论文主稿与引用章节内容过少（<1000字节，疑似未写完）';
    let bestEffortScientificReview = false;
    // 定时器句柄 + 收尾幂等标记：所有退出路径（含 SDK 中止/网络异常导致 run() reject）都必须清掉
    //   这两个定时器。否则旧任务的定时器会残留并持续触发，把**旧任务**的「超过180分钟无响应」误报
    //   打进**当前**窗口——表现为「刚启动新任务就报超过180分钟无响应」。
    let totalTimer = null, stuckTimer = null, _finished = false;
    if (!isDiscussion) try {
      const files = listFiles(workDir);
      // Only user/topic inputs are frozen.  Runtime evidence such as
      // problem-spec.json and task-lifecycle.json is written after the run
      // starts and must never be treated as an immutable input hash.
      const inputFiles = files.filter(x => isImmutableInput(x.relativePath)).map(x => x.relativePath);
      const codeHashes = Object.fromEntries(files.filter(x => x.relativePath.startsWith('求解/') && /\.(py|js|m|r|jl)$/.test(x.relativePath)).map(x => [x.relativePath, x.sha256]));
      attemptProvenance = startAttempt(workDir, { taskId: taskLogId, attemptId: taskLogId, resumeSessionId, inputFiles, files, codeHashes });
    } catch (e) { try { require('../../core/logger').warn('[Provenance] start failed: ' + e.message); } catch {} }

    // agent-block 协议：结构化流式区块（thinking/text/tool_use/tool_result/system）
    //   op: start=新建面板 / delta=同区块续写 / end=封口；seq 单调递增；
    //   中断/超时/错误由 closeOpenBlocks 统一兜底补 end，host 侧据此 flush 收尾。
    let _seq = 0, _blkSeq = 0, _lastToolUseId = null, _blockClosed = false, _streamedTurn = false;
    const _texAutoInstalled = new Set(); // 会话内去重：已尝试自动补装的 tex 宏包文件
    const _blkByIndex = new Map();     // content_block index -> { id, type, toolName }
    const _blkInputs = new Map();      // block_id -> 累积 partial_json
    const _finalizedTools = new Set(); // 已由 content_block_stop 收尾的 toolUseId（batched 路径跳过，防双卡）
    try { require('../../core/logger').log('[Task] 开始 | model=' + (apiConfig && apiConfig.model) + ' | workdir=' + (effectiveWorkDir || workDir) + ' | prompt=' + String(prompt || '').slice(0, 120) + ' | resume=' + (resumeSessionId ? 'yes' : 'no') + ' | modify=' + (isModify ? 'yes' : 'no')); } catch {}

    // 性能诊断：记录 runner 各阶段耗时（定位"启动卡顿"）
    const _mark = (label) => { try { require('../../core/logger').log('[perf] runner:' + label + '=' + (Date.now() - startedAt) + 'ms'); } catch {} };

    const send = (type, payload) => {
      // 包装 try/catch：窗口被关闭 / webContents 流已断时 send 会抛 EPIPE（日志里常见
      //   "未捕获的异常: EPIPE: broken pipe"），不能让它冒泡进主循环把整个任务打挂——
      //   否则表现为"任务莫名其妙中断"。这里吞掉并记日志。
      try {
        const identity=wbRun&&wb.runEvent(workDir,wbRun,type,payload);
        if(wbRun&&!identity)return;
        if(identity)payload={...payload,...identity};
        const w = ctx.getMainWindow();
        if (w && !w.isDestroyed()) w.webContents.send('agent-event', { type, payload });
      } catch (e) {
        try { require('../../core/logger').log('[Task] 事件发送失败(忽略): ' + (e.message || e)); } catch {}
      }
    };

    // agent-block 事件出口（在 agent-event 通道上，type='agent-block'）
    const sendBlock = (block_type, op, extra = {}) => {
      send('agent-block', {
        block_id: extra.block_id || '',
        block_type,
        op,
        seq: ++_seq,
        index: extra.index != null ? extra.index : -1,
        content: extra.content || '',
        meta: extra.meta || {},
      });
    };

    // 兜底收尾：把所有仍 open 的 thinking/text/tool_use 块补 end，再发 system end。
    //   幂等（_blockClosed 防止重复 system 结束块）；任务正常完成/错误/超时/中断都走这里。
    const closeOpenBlocks = (kind, message) => {
      try {
        if (_blockClosed) return;
        _blockClosed = true;
        for (const [idx, cur] of _blkByIndex.entries()) {
          _blkByIndex.delete(idx);
          if (cur.type === 'thinking' || cur.type === 'text') {
            sendBlock(cur.type, 'end', { block_id: cur.id, index: idx });
          } else if (cur.type === 'tool_use') {
            let input = {};
            const raw = _blkInputs.get(cur.id);
            if (raw) { try { input = JSON.parse(raw); } catch (e) { input = {}; } _blkInputs.delete(cur.id); }
            sendBlock('tool_use', 'end', { block_id: cur.id, index: idx, meta: { toolUseId: cur.id, toolName: cur.toolName, input } });
          }
        }
        sendBlock('system', 'end', { meta: { kind, message: message || '' } });
      } catch (e) {
        try { require('../../core/logger').log('[Block] closeOpenBlocks 异常: ' + (e.message || e)); } catch {}
      }
    };

    // 轻量收尾：压缩序列等"任务继续但当前会话被中断"的场景，把 in-flight 块封口
    //   （in-flight 工具标记为错误态，thinking/text 正常 end），但不发最终 system end、不置 _blockClosed。
    const flushOpenBlocks = () => {
      try {
        for (const [idx, cur] of _blkByIndex.entries()) {
          _blkByIndex.delete(idx);
          if (cur.type === 'thinking' || cur.type === 'text') {
            sendBlock(cur.type, 'end', { block_id: cur.id, index: idx });
          } else if (cur.type === 'tool_use') {
            sendBlock('tool_result', 'end', { block_id: cur.id, meta: { toolUseId: cur.id, toolName: cur.toolName, isError: true, output: '任务被上下文压缩中断' } });
          }
        }
      } catch (e) {
        try { require('../../core/logger').log('[Block] flushOpenBlocks 异常: ' + (e.message || e)); } catch {}
      }
    };

    const logStep = (label, status = 'running') => {
      if (ctx.workspace) ctx.workspace.recordStep(projectPath, { label, status, stepNumber: stepCount });
    };

    const logFileOp = (operation, filePath, fileSize = 0) => {
      if (ctx.workspace) ctx.workspace.recordFileOp(projectPath, { operation, filePath, fileSize });
      if (ctx.db) ctx.db.prepare('INSERT INTO file_operations (task_id, operation, file_path, file_size) VALUES (?, ?, ?, ?)').run(taskLogId, operation, filePath, fileSize);
    };

    const updateStage = (stage) => {
      if (ctx.workspace) ctx.workspace.markTaskStage(projectPath, stage);
    };

    // 真实账单收尾：拍结束余额快照并与开始快照对账（本地估算只作参考，异常一律忽略）
    const settleBilling = (localEstimate) => {
      try {
        const providerBilling = require('../modeling-v3/provider-billing');
        providerBilling.finishTask({
          db: ctx.db,
          taskId: taskLogId,
          provider: inferProviderFromConfig(apiConfig || {}),
          model: apiConfig?.model || '',
          config: apiConfig || {},
          localEstimate: typeof localEstimate === 'number' ? localEstimate : null,
        }).catch(() => {});
      } catch {}
    };

    if (!workDir || typeof workDir !== 'string') {
      send('error', { message: '无效的工作目录', fatal: true });
      return finish(false);
    }

    try {
      if (!fs.existsSync(workDir)) fs.mkdirSync(workDir, { recursive: true });
      if (!fs.statSync(workDir).isDirectory()) {
        send('error', { message: '工作目录不是有效目录: ' + workDir, fatal: true });
        return finish(false);
      }
    } catch (e) {
      send('error', { message: '工作目录验证失败: ' + e.message, fatal: true });
      return finish(false);
    }

    totalTimer = setTimeout(() => {
      if (ctx.isRunning()) {
        try { require('../../core/logger').log('[Task] 中止: 超过总时限 ' + Math.round(cfg.totalTimeoutMs / 60000) + ' 分钟'); } catch {}
        closeOpenBlocks('timeout', `超过 ${cfg.totalTimeoutMs / 60000} 分钟自动中止`);
        _autoAbort = true;
        try { if (claudeExecutable) require('../../core/process-manager').killExeProcessTree(claudeExecutable); } catch {}
        _ac.abort(); send('error', { message: `超过 ${cfg.totalTimeoutMs / 60000} 分钟自动中止`, fatal: true });
      }
    }, cfg.totalTimeoutMs);

    stuckTimer = setInterval(() => {
      if (!ctx.isRunning()) return;
      if (activeTool) {
        const elapsed = Date.now() - (activeTool.startedAt || lastActivity);
        if (elapsed > cfg.stuckTimeoutMs * 3) {
          try { require('../../core/logger').log('[Task] 中止: 工具 ' + (activeTool.name || '未知') + ' 运行超时 ' + Math.round(elapsed / 60000) + 'min'); } catch {}
          closeOpenBlocks('timeout', `工具 ${activeTool.name || '未知'} 运行超时，自动中止`);
          _autoAbort = true;
          try { if (claudeExecutable) require('../../core/process-manager').killExeProcessTree(claudeExecutable); } catch {}
          _ac.abort(); send('error', { message: `工具 ${activeTool.name || '未知'} 运行超时，自动中止`, fatal: true });
        }
        return;
      }
      if (Date.now() - lastActivity > cfg.stuckTimeoutMs) {
        try { require('../../core/logger').log('[Task] 中止: 超过 ' + Math.round(cfg.stuckTimeoutMs / 60000) + ' 分钟无响应（距上次活动 ' + Math.round((Date.now() - lastActivity) / 60000) + 'min）'); } catch {}
        closeOpenBlocks('timeout', `选中的模型 ${apiConfig?.model || ''} 已超过 ${cfg.stuckTimeoutMs / 60000} 分钟无响应（可能已卡住）`);
        _autoAbort = true;
        try { if (claudeExecutable) require('../../core/process-manager').killExeProcessTree(claudeExecutable); } catch {}
        _ac.abort(); send('error', { message: `选中的模型 ${apiConfig?.model || ''} 已超过 ${cfg.stuckTimeoutMs / 60000} 分钟无响应，建议切换模型或稍后重试`, fatal: true });
      }
    }, 30000);

    function finish(ok, terminalStatus = '') {
      if (_finished) return ok;          // 幂等：同一 run 只清一次定时器/状态，finally 兜底时不重复执行
      _finished = true;
      // Persist a pause once via the state event after the manifest is written.
      if (wbRun && terminalStatus !== 'waiting_material') try {
        wb.endRun(workDir, wbRun, ok, _ac?.signal?.aborted);
      } catch (e) { console.warn('运行快照收尾失败:', e.message); }
      clearTimeout(totalTimer); clearInterval(stuckTimer);
      if (typeof onQuery === 'function') onQuery(null);
      if (ctx.workspace) ctx.workspace.stopCheckpoint();
      try { apiProxy.disableServerProxyMode(); } catch {}
      // 不再 stop() 本地代理：任务结束保持代理存活（每次 launch 都会 setTarget 更新目标），
      //   彻底规避"stop 后立刻 start"的端口释放竞态 → SDK 连死端口 ECONNREFUSED（P: 连接被拒）。
      //   代理随应用退出由 bootstrap cleanupOnExit 统一关闭。
      ctx.setTaskState(false, null);
      stopFileWatcher();
      if (!isDiscussion) try { finishAttempt(workDir, { status: terminalStatus || (ok === true ? 'completed' : (_ac?.signal?.aborted ? 'stopped' : 'error')), taskId: taskLogId, attemptId: taskLogId }); } catch (e) { try { require('../../core/logger').warn('[Provenance] finish failed: ' + e.message); } catch {} }
      return ok;
    }

    // 主循环整体 try/finally 兜底：任何退出路径（正常 return / SDK 中止抛错 / 网络异常）都保证
    //   finish() 清掉上面两个定时器——修复「旧任务定时器残留，把旧任务的超时误报打进新任务」的问题。
    try {
      // 内层：Python 环境初始化单独 try/catch（失败可继续）；外层 try 用于 finally 兜底清定时器
      try {
        if(!isDiscussion)await pythonEnv.ensure((msg) => send('agent-event', { type: 'python-init', payload: { message: msg } }));
      } catch (e) { console.warn('Python 环境初始化失败（可继续）:', e.message); }
      _mark('pythonEnsure');

    const latexStatus = latexEnv.getStatus();
    const latexBinDir = latexStatus.installed ? latexStatus.binDir : null;
    const pythonBinDir = pythonEnv.getPythonEnvDir ? pythonEnv.getPythonEnvDir() : (pythonEnv.getStatus().ready ? pythonEnv.getStatus().binDir : null);
    const claudeExecutable = resolveClaudeCodeExecutable();
    _mark('envBuild');

    if (isPackagedAsarRuntime() && !claudeExecutable) {
      throw new Error('求解引擎启动失败：未找到 Claude 可执行文件。诊断：' + getClaudeExecutableDiagnostics());
    }
    if (claudeExecutable) console.log('parse: Claude executable resolved:', claudeExecutable);

    // 推理强度：更高强度 → 更大的求解轮数上限（让 AI 多跑几轮对比分析）
    const intensityMap = { low: 0.6, medium: 1, high: 1.5, xhigh: 2 };
    const intensity = effort && intensityMap[effort] ? intensityMap[effort] : 1;
    const baseMaxTurns = isModify ? (cfg.modifyMaxTurns || cfg.maxTurns) : cfg.maxTurns;

    // 联网 / 不联网：控制底层 AI 的网络权限（默认联网）
    //   联网与求解强度无关：任何强度档位都由用户通过「联网开关」控制，xhigh 不再强制离线
    let networkEnabled = providedNetworkEnabled;
    if (typeof networkEnabled !== 'boolean') try {
      const netVal = dbModule.getSetting('aiNetwork', '1');
      networkEnabled = (netVal === '1' || netVal === 1 || netVal === true);
    } catch (e) { networkEnabled = false; }
    if (apiConfig?.dataSource === 'local') networkEnabled = false;

    // 工作区边界（不再使用沙箱，也不做路径拦截）：
    //   Claude 的 OS 级沙箱仅支持 macOS/Linux/WSL2，Windows 原生不支持；旧版 CLI 会把"沙箱不可用"
    //   当作硬门槛拦截所有 Shell 命令（报 "Enterprise policy requires sandboxing..."），故整体移除。
    //   bypassPermissions 必须保留（无人值守管道不能卡在权限询问上）。
    //   工作区边界通过"指定工作路径"实现：cwd = effectiveWorkDir，AI 在每条任务构造的工作空间内
    //   工作，其余不干预；配合工作区 CLAUDE.md 铁律约束其不跳出工作区。
    const q = query({
      prompt,
      options: {
        model: apiConfig.model, cwd: effectiveWorkDir, includePartialMessages: true,
        ...(resumeSessionId ? { resume: resumeSessionId } : {}),
        ...(claudeExecutable ? { pathToClaudeCodeExecutable: claudeExecutable } : {}),
        env: buildAgentEnv(apiConfig, latexBinDir, pythonBinDir, effectiveEnvPath, networkEnabled, effort, cfg),
        permissionMode: 'bypassPermissions', allowDangerouslySkipPermissions: true,
        maxTurns: Math.max(1, Math.round(baseMaxTurns * intensity)),
        abortController: _ac,
        toolConfig: { bash: { timeout: cfg.bashToolTimeoutMs } },
        disallowedTools: deniedTools,
        ...(isDiscussion ? {tools:['Read','Glob','Grep']} : {}),
      },
    });
    // 主动压缩序列：close 当前会话 → 独立 /compact query(resume) → 返回 continue query。
    //   为何不用 streamInput 注入 /compact？实测：时机敏感（思维中段才触发、文本后即干净中止）、
    //   压缩前回传假 error_during_execution/aborted_streaming（app 因此误判任务失败）、无法可靠续跑。
    //   官方可靠模式：query({prompt:'/compact', options:{resume, continue:true, maxTurns:1}})
    //   在真实会话上实测 22555→1489 tokens 成功压缩，且 continue query 从断点无缝续跑。
    const totalMaxTurns = Math.max(1, Math.round(baseMaxTurns * intensity));
    async function runCompactSequence(currentQuery, mode) {
      const sessionId = capturedSessionId;
      // 压缩前封口当前会话遗留的 in-flight 块（工具→错误态，thinking/text→正常 end）
      flushOpenBlocks();
      // 触发渲染层进度条动画（与手动压缩 requestCompact 路径保持一致），否则运行中压缩只有文本提示无动画
      send('context_compact_start', { mode });
      sendBlock('system', 'start', { meta: { kind: 'compact_start', message: '正在压缩上下文…' } });
      try { require('../../core/logger').log('[Compact] 开始压缩序列 | session=' + sessionId + ' | mode=' + mode); } catch {}
      // 释放会话（break 已触发 iterator.return，这里兜底 close，幂等）
      try { await currentQuery.close(); } catch (e) { try { require('../../core/logger').log('[Compact] close 异常: ' + (e.message || e)); } catch {} }

      const baseOpts = {
        model: apiConfig.model, cwd: effectiveWorkDir,
        pathToClaudeCodeExecutable: claudeExecutable || undefined,
        env: buildAgentEnv(apiConfig, latexBinDir, pythonBinDir, effectiveEnvPath, networkEnabled, effort, cfg),
        permissionMode: 'bypassPermissions', allowDangerouslySkipPermissions: true,
        abortController: _ac,
        toolConfig: { bash: { timeout: cfg.bashToolTimeoutMs } },
        disallowedTools: deniedTools,
        ...(isDiscussion ? {tools:['Read','Glob','Grep']} : {}),
      };

      let compactOk = false;
      let savedK = 0;
      let compactError = '';
      try {
        const cq = query({ prompt: '/compact', options: { ...baseOpts, resume: sessionId, continue: true, maxTurns: 1 } });
        for await (const m of cq) {
          if (_ac.signal.aborted) break;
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
      } catch (e) {
        compactOk = false;
        compactError = (e && (e.message || e)) || '压缩未能完成';
        try { require('../../core/logger').log('[Compact] /compact 查询异常: ' + compactError); } catch {}
      }

      if (typeof onCompactDone === 'function') onCompactDone();
      send('context_compact_done', { ok: compactOk, saved: savedK, error: compactOk ? '' : compactError });
      send('text', {
        content: compactOk
          ? `\n> 📦 上下文已压缩（节省约 ${savedK}k tokens）\n\n`
          : '\n> ⚠️ 上下文压缩未完成：' + compactError + '\n\n',
      });
      sendBlock('system', 'end', { meta: { kind: 'compact_done', ok: compactOk, saved: savedK, error: compactOk ? '' : compactError, message: compactOk ? '上下文已压缩' : '上下文压缩未完成' } });
      try { require('../../core/logger').log('[Compact] 压缩结果 ok=' + compactOk + ' saved=' + savedK + 'k err=' + compactError); } catch {}

      if (_ac.signal.aborted) return null;

      const continuePrompt = mode === 'modify'
        ? '上下文压缩流程已结束。请立即重新 Read 工作区根目录的「' + CONFIG.getTaskMemoryFile('modify') + '」恢复任务状态，并同时 Read「修改索引.md」获取文件定位地图，然后【继续完成之前的修改任务】——严格按照任务记忆里记录的「原始修改目标/当前修改目标、待办项」、按索引定位目标文件继续推进，不要只输出摘要就停，也不要重做已完成的部分。'
        : '上下文压缩流程已结束。请基于当前上下文继续完成之前的任务，不要重做已完成的部分，直接从断点继续，最后给出完整结果。';
      const nq = query({
        prompt: continuePrompt,
        options: { ...baseOpts, resume: sessionId, continue: true, maxTurns: totalMaxTurns },
      });
      return nq;
    }

    // 把活动 Query 注册给任务服务，供「压缩」按钮控制
    if (typeof onQuery === 'function') onQuery(q);

    // 性能诊断：SDK 消息间隔检测（上下文压缩/重放等瞬时阻塞会表现为单条消息间隔暴涨）
    let _lastSdkAt = Date.now();
    let currentQ = q;
    let _sessionRetryCount = 0; // 防止无限重试
    let _transientRetryCount = 0; // 瞬时网络中断自动恢复计数，防无限重试
    let _continuationCount = 0; // 假完成续跑计数，防无限循环
    let _modifyLoops = 0;       // 修改模式"只读不干"自动续跑计数，防无限循环
    let _modifyDidWork = false; // 修改模式：本轮会话是否真正改过文件/跑过脚本（Edit/Write/run_python）
    const MAX_CONTINUATIONS = 5;
    const MAX_MODIFY_LOOPS = 2; // 修改模式只读不干最多自动续跑 2 次，避免死循环烧 token
    // 证据门返工的无进展保护：同一组缺口连续两次完全一致，说明模型这一轮没有
    // 改变任何可验证状态，再续跑只会重复消耗额度。
    let _lastGateSignature = '';
    let _gateNoProgressRounds = 0;

    async function runEnforcedCompletionGate(workspaceDir, materialRequested) {
      if (!contractEnforcedAtStart) return null;
      try {
        send('text', { content: '\n> 正在运行完成前证据门（本地验证、工作簿契约、论文追溯与通用能力检查）...\n\n' });
        const evidence = await runModelingPostRun(workspaceDir, pythonEnv, {
          finalize: false,
          taskId: taskLogId,
          contractVersion: 1,
        });
        const report = evidence?.generalCapabilities || null;
        return {
          evidence,
          report,
          gaps: blockingGaps(report, materialRequested),
        };
      } catch (error) {
        const detail = String(error?.message || error);
        try { require('../../core/logger').warn('[Task] 完成前证据门执行失败: ' + detail); } catch {}
        send('text', { content: '\n> ⚠️ 完成前证据门未能完整执行：' + detail + '\n> 本次不会被标记为质量通过。\n\n' });
        return { evidence: null, report: null, gaps: [], error: detail };
      }
    }

    // 假完成检测：agent 说"完成"但工作区没有关键产出
    //   弱模型常见问题：解一两题就报完成，论文没写、没编译
    function checkTaskCompletion(workDir) {
      // Older tasks retain their lightweight completion path. New tasks also
      // check first-pass coverage and the evidence contract below.
      const pdfPath = path.join(workDir, '论文', '论文.pdf');
      const enforcedContract = contractEnforcedAtStart;
      if (enforcedContract) {
        const firstPass = assessQuestionFirstPass(workDir);
        if (firstPass.expectedQuestionCount > 0 && !firstPass.complete) {
          return '首轮队列未覆盖全部问题。待处理：'
            + firstPass.pendingQuestions.map(item => item.question + '(' + item.reason + ')').join('、');
        }
      }
      if (!enforcedContract && fs.existsSync(pdfPath)) {
        try {
          if (fs.statSync(pdfPath).size > 5000) {
            const modelPlanPath = path.join(workDir, '求解', 'model-plan.json');
            if (fs.existsSync(modelPlanPath)) return '';
          }
        } catch (_) {
          return '';
        }
      }

      const missing = [];
      try {
        // 1. 求解计划.md 内容非空模板（>200字节说明 agent 填写过）
        const planPath = path.join(workDir, '求解', '求解计划.md');
        if (!fs.existsSync(planPath)) {
          missing.push('求解/求解计划.md 不存在');
        } else if (fs.statSync(planPath).size < 200) {
          missing.push('求解/求解计划.md 未填写');
        }

        const modelPlanPath = path.join(workDir, '求解', 'model-plan.json');
        if (!fs.existsSync(modelPlanPath)) {
          missing.push('求解/model-plan.json 不存在（必须先声明五类模型族、假设、输入与证据）');
        }

        // 2. 检测问题数量：统计求解/下"问题X"目录数
        const solveDir = path.join(workDir, '求解');
        const problemDirs = [];
        if (fs.existsSync(solveDir)) {
          for (const e of fs.readdirSync(solveDir, { withFileTypes: true })) {
            if (e.isDirectory() && /^问题[一二三四五六七八九十\d]/.test(e.name)) {
              problemDirs.push(e.name);
            }
          }
        }
        if (problemDirs.length === 0) {
          missing.push('求解/ 下无"问题X"目录');
        }

        // 3. 从求解计划.md解析真实问题数：仅统计"问题X："标题（排除流程步骤/伪问题）
        //   避免把"读题分析/制定求解计划/撰写论文/编译排版"等流程步骤误当数学问题，逼 agent 伪造目录
        let planContent = '';
        if (fs.existsSync(planPath)) {
          try { planContent = fs.readFileSync(planPath, 'utf-8'); } catch {}
        }
        const realProblems = new Set();
        if (planContent) {
          const m = planContent.match(/问题[一二三四五六七八九十\d]+[：:]/g);
          if (m) for (const x of m) realProblems.add(x);
        }
        const expectedCount = realProblems.size;
        if (expectedCount > 0 && problemDirs.length < expectedCount) {
          missing.push('求解计划题为 ' + expectedCount + ' 个问题，但只建了 ' + problemDirs.length + ' 个问题目录（' + problemDirs.join('、') + '）');
        }

        // 4. 计算型问题必须保留实现文件；声明为解析型的问题检查推导产物。
        const missingSolverImplementation = [];
        let modelPlanModels = [];
        try {
          const modelPlan = JSON.parse(fs.readFileSync(path.join(solveDir, 'model-plan.json'), 'utf8').replace(/^\uFEFF/, ''));
          modelPlanModels = Array.isArray(modelPlan?.models) ? modelPlan.models : [];
        } catch {}
        const firstPassByQuestion = new Map(assessQuestionFirstPass(workDir).questions.map(item => [item.questionDirectory, item]));
        for (const d of problemDirs) {
          const firstPass = firstPassByQuestion.get(d);
          // New tasks rely on validated execution receipts or analytical records, not a fixed file extension.
          if (enforcedContract && firstPass && firstPass.firstPassStatus !== 'PENDING') continue;
          if (firstPass?.firstPassStatus === 'FIRST_PASS_UNKNOWN') continue;
          const declaredAnalytical = firstPass?.firstPassStatus === 'FIRST_PASS_ANALYTIC'
            && modelPlanModels.some(model => model?.question === firstPass.question
              && String(model?.solutionMode || '').toLowerCase() === 'analytical');
          if (declaredAnalytical) continue;
          const dirPath = path.join(solveDir, d);
          let hasSolverSource = false;
          try {
            for (const f of fs.readdirSync(dirPath)) {
              if (/\.(py|m|r|jl)$/i.test(f)) { hasSolverSource = true; break; }
            }
          } catch {}
          if (!hasSolverSource) missingSolverImplementation.push(d);
        }
        if (missingSolverImplementation.length > 0) {
          missing.push(missingSolverImplementation.join('、') + ' 缺少与该题方法相符的可执行求解文件或可复核解析推导');
        }

        // 5. 主稿不足 1000 字节时，由论文检查补计实际引入的章节。
        const texPath = path.join(workDir, '论文', '论文.tex');
        if (!fs.existsSync(texPath)) {
          missing.push('论文/论文.tex 不存在');
        } else if (fs.statSync(texPath).size < 1000) {
          missing.push(shortPaper);
        }

        // 6. 论文/下必须有章节 .tex 文件（至少有问题重述和参考文献）
        const paperDir = path.join(workDir, '论文');
        const requiredChapters = ['1.问题重述.tex', '8.参考文献.tex'];
        const missingChapters = [];
        if (fs.existsSync(paperDir)) {
          for (const ch of requiredChapters) {
            if (!fs.existsSync(path.join(paperDir, ch))) missingChapters.push(ch);
          }
        }
        if (missingChapters.length > 0) {
          missing.push('论文/ 缺少章节文件：' + missingChapters.join('、'));
        }

        // 7. PDF 未生成则提示（复用顶部 pdfPath；PDF 存在时已在上方短路返回完成）
        if (!fs.existsSync(pdfPath)) {
          missing.push(missingPdf);
        }
      } catch {}
      return missing.length > 0 ? missing.join('；') : '';
    }

    // 主循环：压缩时先 close 当前会话，跑独立 /compact query，再用 continue query 接续
    let streamFailure;
    const resumeState = () => ({
      sessionId: capturedSessionId || resumeSessionId,
      retries: _transientRetryCount,
      aborted: _ac.signal.aborted,
      activeTool,
    });
    outerLoop: while (true) {
      streamFailure = null;
      let compactRequestedHere = false;
      let needsSessionRetry = false;
      let needsResumeRetry = false; // 瞬时网络中断：resume 原会话自动恢复标志
      let needsContinuation = false; // 假完成续跑标志
      let continuationPrompt = '';
      let firstMessage = true;
      for await (const msg of readTaskStream(currentQ, (error) => {
        streamFailure = [error?.status ? 'HTTP ' + error.status : '', error?.code, error?.message || String(error)].filter(Boolean).join(' ');
      })) {
        if (!modelingLedger) modelingLedger = createLedger({
          taskId: taskLogId || '',
          model: apiConfig?.model || '',
          provider: inferProviderFromConfig(apiConfig || {}),
        });
        try { modelingLedger.observe(msg); }
        catch (e) { try { require('../../core/logger').warn('Model usage observe failed: ' + e.message); } catch {} }
        persistLedgerEvents();
        emitLiveUsage(false);
        if (firstMessage) {
          firstMessage = false;
          _mark('queryFirst');
        }
        if (_ac.signal.aborted) break outerLoop;
      const _gap = Date.now() - _lastSdkAt;
      _lastSdkAt = Date.now();
      if (_gap > 1500) {
        try { require('../../core/logger').log('[perf] SDK消息间隔 ' + _gap + 'ms | type=' + (msg.type || '') + ' | subtype=' + (msg.subtype || '') + ' | step=' + stepCount); } catch {}
      }
      lastActivity = Date.now();

      // 收到「压缩」请求：先跳出当前 for-await，进入 resume 压缩序列（见 outerLoop 尾部）
      if (compactSignal && compactSignal.requested) {
        if (capturedSessionId) {
          compactRequestedHere = true;
          compactSignal.requested = false;
          break;
        }
        // 会话尚未建立：无法压缩，清掉请求并提示，任务继续
        compactSignal.requested = false;
        if (typeof onCompactDone === 'function') onCompactDone();
        send('context_compact_done', { ok: false, saved: 0, error: '会话尚未建立' });
      }

      if (msg.type === 'system' && msg.subtype === 'compact_boundary') {
        const pre = msg.compact_metadata?.pre_tokens || 0;
        const post = msg.compact_metadata?.post_tokens || 0;
        const saved = pre > post ? Math.round((pre - post) / 1000) : 0;
        // 自动压缩：SDK 直接回传压缩边界（不经过 runCompactSequence），之前只发 done 没发 start，
        //   导致自动压缩时渲染层"压缩中"进度条动画根本不出现。此处先补发 start 让动画同样生效。
        send('context_compact_start', { mode: isModify ? 'modify' : 'solve' });
        send('text', { content: `\n> 📦 上下文已压缩（节省约 ${saved}k tokens）\n\n` });
        // 主动压缩的结束信号：复位 in-flight 标志并通知渲染层收起"压缩中"进度条
        if (typeof onCompactDone === 'function') onCompactDone();
        send('context_compact_done', { ok: true, saved });
        sendBlock('system', 'end', { meta: { kind: 'compact_done', ok: true, saved, message: '上下文已压缩' } });
      }

      if (!isDiscussion && msg.type === 'system' && msg.subtype === 'init') {
        const tools = Array.isArray(msg.tools) ? msg.tools.filter(name => typeof name === 'string') : [];
        try {
          ctx.workspace.writeWsState(workDir, { agentCapabilities: { networkEnabled, tools } }, isModify ? 'modify' : 'solve');
          require('../../core/logger').log('[Task] Agent tools=' + tools.join(',') + ' | network=' + networkEnabled);
        } catch {}
      }
      if (!isDiscussion && msg.type === 'system' && ['init', 'status'].includes(msg.subtype) && msg.session_id) {
        capturedSessionId = msg.session_id;
        try {
          const _m = isModify ? 'modify' : 'solve';
          const wsState = ctx.workspace.readWsState(workDir, _m) || {};
          if (!wsState.sessionId) ctx.workspace.writeWsState(workDir, { sessionId: msg.session_id }, _m);
        } catch {}
      }

      if (msg.type === 'stream_event' && msg.event) {
        const event = msg.event;
        // 有流事件即认为本 assistant turn 已流式（batched 完整消息路径据此跳过，防重复）
        _streamedTurn = true;
        if (event.type === 'content_block_start' && event.content_block) {
          const idx = event.index || 0;
          const blk = event.content_block;
          if (blk.type === 'thinking') {
            const id = 'b' + (++_blkSeq);
            _blkByIndex.set(idx, { id, type: 'thinking' });
            sendBlock('thinking', 'start', { block_id: id, index: idx });
          } else if (blk.type === 'text') {
            const id = 'b' + (++_blkSeq);
            _blkByIndex.set(idx, { id, type: 'text' });
            sendBlock('text', 'start', { block_id: id, index: idx, content: blk.text || '' });
          } else if (blk.type === 'tool_use') {
            const id = blk.id || ('t' + (++_blkSeq));
            _blkByIndex.set(idx, { id, type: 'tool_use', toolName: blk.name });
            _finalizedTools.add(id);
            sendBlock('tool_use', 'start', { block_id: id, index: idx, meta: { toolUseId: id, toolName: blk.name } });
          }
        } else if (event.type === 'content_block_delta' && event.delta) {
          const idx = event.index || 0;
          const cur = _blkByIndex.get(idx);
          if (event.delta.type === 'text_delta' && event.delta.text) {
            // 兜底：若未收到 content_block_start，懒创建 text 块
            if (!cur) {
              const id = 'b' + (++_blkSeq);
              _blkByIndex.set(idx, { id, type: 'text' });
              sendBlock('text', 'start', { block_id: id, index: idx });
            }
            sendBlock('text', 'delta', { block_id: _blkByIndex.get(idx).id, index: idx, content: event.delta.text });
            send('stream_text', { content: event.delta.text, index: idx, deltaType: 'text' });
          } else if (event.delta.type === 'thinking_delta' && event.delta.thinking) {
            if (!cur) {
              const id = 'b' + (++_blkSeq);
              _blkByIndex.set(idx, { id, type: 'thinking' });
              sendBlock('thinking', 'start', { block_id: id, index: idx });
            }
            sendBlock('thinking', 'delta', { block_id: _blkByIndex.get(idx).id, index: idx, content: event.delta.thinking });
            send('stream_text', { content: event.delta.thinking, index: idx, deltaType: 'thinking' });
          } else if (event.delta.type === 'input_json_delta' && event.delta.partial_json != null) {
            const bid = cur ? cur.id : '';
            if (bid) {
              const prev = _blkInputs.get(bid) || '';
              _blkInputs.set(bid, prev + event.delta.partial_json);
              sendBlock('tool_use', 'delta', { block_id: bid, index: idx, content: event.delta.partial_json, meta: { toolUseId: bid, partialJson: event.delta.partial_json } });
            }
          }
        } else if (event.type === 'content_block_stop') {
          const idx = event.index || 0;
          const cur = _blkByIndex.get(idx);
          if (cur) {
            _blkByIndex.delete(idx);
            if (cur.type === 'thinking' || cur.type === 'text') {
              sendBlock(cur.type, 'end', { block_id: cur.id, index: idx });
            } else if (cur.type === 'tool_use') {
              let input = {};
              const raw = _blkInputs.get(cur.id);
              if (raw) { try { input = JSON.parse(raw); } catch (e) { input = {}; } _blkInputs.delete(cur.id); }
              sendBlock('tool_use', 'end', { block_id: cur.id, index: idx, meta: { toolUseId: cur.id, toolName: cur.toolName, input } });
            }
          }
        }
        continue;
      }

      if (msg.type === 'assistant' && msg.message?.content) {
        const content = Array.isArray(msg.message.content) ? msg.message.content : [msg.message.content];
        // 本 turn 是否已由 stream_event 流式发出（正常流式=true；恢复/非流式=false → batched 补发整块）
        const wasStreamed = _streamedTurn;
        _streamedTurn = false;   // 重置，供下一 turn 判断
        for (const block of content) {
          if (block.type === 'text' && block.text) {
            totalOutputChars += block.text.length;
            send('text', { content: block.text });
            if (!wasStreamed) {
              const bid = 'b' + (++_blkSeq);
              sendBlock('text', 'start', { block_id: bid, content: block.text });
              sendBlock('text', 'end', { block_id: bid });
            }
          } else if (block.type === 'tool_use') {
            stepCount++; lastToolName = block.name;
            _lastToolUseId = block.id || null;
            activeTool = { name: block.name, startedAt: Date.now() };
            totalOutputChars += JSON.stringify(block.input || '').length;

            const input = block.input || {};
            const filePath = input.file_path || input.filePath || input.path || '';
            const command = input.command || '';
            try { require('../../core/logger').log('[Agent] 工具调用 | ' + block.name + ' | ' + ((filePath || command || '').slice(0, 120) || JSON.stringify(input).slice(0, 120))); } catch {}

            if (filePath) {
              let opType = block.name;
              if (block.name === 'Bash') {
                if (command.indexOf('xelatex') !== -1) opType = 'compile';
                else if (/python|\bpy\b/i.test(command)) opType = 'run_python';
              }
              logFileOp(opType, filePath);
            }
            // 修改模式"只读不干"判定：一旦真正改了文件或跑脚本生成产物，就视为"干过活"
            //   （Windows 上用 py 指令运行 python 脚本，故用 /python|\bpy\b/i 同时匹配 python 与 py）
            if (isModify && (block.name === 'Edit' || block.name === 'Write' || block.name === 'MultiEdit' || block.name === 'NotebookEdit' || (block.name === 'Bash' && /python|\bpy\b/i.test(command)))) {
              _modifyDidWork = true;
            }

            // 两阶段进度对齐：阶段①读数据并解题 → reading/planning/solving；阶段②写论文 → writing/compiling
            if (command && command.indexOf('xelatex') !== -1) updateStage('compiling');
            else if (filePath.includes('题目') || filePath.includes('数据')) updateStage('reading');
            else if (filePath.includes('求解计划')) updateStage('planning');
            else if (filePath.includes('问题')) updateStage('solving');
            else if (filePath.includes('论文') && filePath.endsWith('.tex')) updateStage('writing');

            logStep(block.name + (filePath ? ': ' + path.basename(filePath) : ''), 'active');
            send('tool_use', { toolName: block.name, input: block.input, step: stepCount });
            // batched 路径：本 turn 未流式且未被 content_block_start/stop 收尾时才补发
            //   （_finalizedTools 已由 content_block_start 记录 → 正常流式下跳过，防双卡）
            if (!wasStreamed && block.id && !_finalizedTools.has(block.id)) {
              _finalizedTools.add(block.id);
              sendBlock('tool_use', 'start', { block_id: block.id, meta: { toolUseId: block.id, toolName: block.name } });
              sendBlock('tool_use', 'end', { block_id: block.id, meta: { toolUseId: block.id, toolName: block.name, input: block.input || {} } });
            }
          }
        }
      } else if (msg.type === 'user' && msg.message?.content) {
        const content = Array.isArray(msg.message.content) ? msg.message.content : [msg.message.content];
        for (const block of content) {
          if (block.type === 'tool_result') {
            const outputText = typeof block.content === 'string' ? block.content : JSON.stringify(block.content || '');
            const isError = block.is_error || false;
            activeTool = null;

            // ① Python 缺库自动补装（兼容 ModuleNotFoundError / ImportError: No module named）
            const missingModule = (isError && outputText) ? pythonEnv.parseMissingModule(outputText) : null;
            if (missingModule) {
              const pkg = pythonEnv.mapModuleToPackage(missingModule);
              if (pkg) {
                send('tool_result', { toolName: 'System', output: `检测到缺少 Python 库: ${missingModule} → 正在自动安装 ${pkg}...`, isError: false });
                try {
                  const installResult = await pythonEnv.installPackage(pkg, (m) => send('agent-event', { type: 'python-auto-install', payload: { message: m } }));
                  send('tool_result', { toolName: 'System', output: installResult.success ? `${pkg} 安装成功！请重新运行刚才的 Python 脚本。` : `${pkg} 自动安装失败: ${installResult.error}`, isError: !installResult.success });
                } catch (e) { send('tool_result', { toolName: 'System', output: `自动安装异常: ${e.message}`, isError: true }); }
              }
            }

            // ② LaTeX 缺宏包自动补装（检测 File 'xxx.sty/.cls' not found）
            const texMissing = (isError && outputText) ? outputText.match(/File\s+[‘'"]([^'’"`.]+\.(?:sty|cls))[’'"]\s+not found/i) : null;
            if (texMissing) {
              const texFile = texMissing[1];
              if (!_texAutoInstalled.has(texFile)) {
                _texAutoInstalled.add(texFile);
                send('tool_result', { toolName: 'System', output: `检测到缺少 LaTeX 宏包文件: ${texFile} → 正在自动安装...`, isError: false });
                try {
                  const texResult = await latexEnv.installPackage(texFile, (m) => send('agent-event', { type: 'latex-auto-install', payload: { message: m } }));
                  send('tool_result', { toolName: 'System', output: texResult.success ? `宏包 ${texFile} 安装成功！请重新运行编译命令。` : `宏包 ${texFile} 自动安装失败: ${texResult.error}`, isError: !texResult.success });
                } catch (e) { send('tool_result', { toolName: 'System', output: `自动安装宏包异常: ${e.message}`, isError: true }); }
              }
            }

            send('tool_result', { toolName: lastToolName || 'Bash', output: outputText, isError });
            // agent-block：tool_result 封口（优先用 SDK 自带的 tool_use_id 关联对应工具卡）
            const tId = block.tool_use_id || _lastToolUseId || '';
            if (tId) {
              sendBlock('tool_result', 'end', { block_id: tId, meta: { toolUseId: tId, toolName: lastToolName || 'Bash', isError, output: outputText } });
            }
            logStep(lastToolName || 'Bash', isError ? 'error' : 'completed');
            // 清理 agent 自发创建的 scripts/ 目录（scipilot 等 SDK 内置行为）
            try { if (ctx.workspace && ctx.workspace.purgeAgentScripts) ctx.workspace.purgeAgentScripts(projectPath); } catch (_) {}
          }
        }
      } else if (msg.type === 'result') {
        try {
          if (typeof currentQ.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET === 'function') {
            const sdkUsage = await currentQ.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET();
            if (modelingLedger) {
              const sdkModelUsage = sdkUsage?.session?.model_usage
                || sdkUsage?.model_usage
                || sdkUsage?.modelUsage;
              if (sdkModelUsage && typeof sdkModelUsage === 'object') {
                modelingLedger.recordSessionUsage({
                  modelUsage: sdkModelUsage,
                  scope: 'sdk_usage',
                  source: 'sdk_usage',
                });
                persistLedgerEvents();
              }
            }
            const normalized = normalizeUsage(sdkUsage);
            if (normalized.usageSource === 'real') usageSource = 'real';
            inputTokens += normalized.inputTokens;
            outputTokens += normalized.outputTokens;
            cacheReadTokens += normalized.cacheReadTokens;
            cacheWriteTokens += normalized.cacheWriteTokens;
          }
        } catch {}

        if (inputTokens === 0) inputTokens = Math.round(prompt.length / 3);
        if (outputTokens === 0) outputTokens = Math.round(totalOutputChars / 3);
        // 收尾时缓存口径以账本逐响应观测为准（SDK 的 session 汇总在部分上游不返回缓存字段，
        //   若直接用 0 会把真实命中覆盖掉）。
        let finalCacheRead = usageSource === 'real' ? cacheReadTokens : null;
        let finalCacheWrite = usageSource === 'real' ? cacheWriteTokens : null;
        if (modelingLedger && typeof modelingLedger.liveUsage === 'function') {
          try {
            const live = modelingLedger.liveUsage();
            if (Number.isFinite(live.cacheReadTokens)) finalCacheRead = live.cacheReadTokens;
            if (Number.isFinite(live.cacheWriteTokens)) finalCacheWrite = live.cacheWriteTokens;
          } catch {}
        }
        send('tokens', {
          input: inputTokens,
          output: outputTokens,
          cacheRead: finalCacheRead,
          cacheWrite: finalCacheWrite,
          usageSource,
          live: false,
        });

        const { getResultErrorMessage } = require('./prompt');
        let resultError = getResultErrorMessage(msg, apiConfig?.model || '');

        if (resultError) {
          // 用户主动终止：SDK 在中止时可能回传带错误标志的 result（如 Operation aborted /
          //   aborted_streaming / error_during_execution）。这不是真实任务失败，绝不能显示「任务出错」。
          //   改为与中止路径一致的「用户主动终止」收尾，并持久化 stopped 状态、杀死残留进程。
          if (_ac?.signal?.aborted) {
            try { require('../../core/logger').log('[Task] 用户主动终止(结果消息) | subtype=' + (msg.subtype || '') + ' | ' + String(resultError).slice(0, 80)); } catch {}
            if (ctx.workspace) ctx.workspace.markTaskStopped(projectPath, 'stopped');
            if (taskLogId && ctx.db) {
              try { ctx.db.prepare("UPDATE task_logs SET status = 'cancelled', finished_at = datetime('now'), error_msg = ? WHERE id = ?").run('用户主动终止', taskLogId); } catch {}
            }
            settleBilling(null);
            try { if (claudeExecutable) require('../../core/process-manager').killExeProcessTree(claudeExecutable); } catch {}
            closeOpenBlocks('user_interrupt', '用户主动终止');
            send('state', { status: 'idle' });
            return;
          }
          // 会话失效自动重试：SDK 报 "No conversation found"（恢复了一个服务端已不存在的会话）时，
          //   清掉工作区残留的 sessionId，自动重新开始新会话，避免用户手动重试。
          //   注意：需要检查原始错误（msg.errors），而不是映射后的 resultError
          const rawErrors = (Array.isArray(msg.errors) ? msg.errors.join(' ') : String(msg.error || msg.message || '')) + ' ' + (typeof msg.result === 'string' ? msg.result : '');
          const isSessionNotFound = /No conversation found|conversation found/i.test(rawErrors);
          const apiFailure = classifyApiError(rawErrors || resultError);
          if (apiFailure.status === 429 || apiFailure.kind === 'billing') {
            resultError = streamFailureMessage(rawErrors || resultError);
          }
          try { require('../../core/logger').log('[Task] 错误检查 | resultError=' + String(resultError).slice(0, 100) + ' | rawErrors=' + String(rawErrors).slice(0, 200) + ' | isSessionNotFound=' + isSessionNotFound + ' | retryCount=' + _sessionRetryCount); } catch {}
          if (modelingLedger && !_ac?.signal?.aborted) {
            modelingLedger.recordFailure({
              requestId: msg.uuid || msg.request_id || capturedSessionId,
              attempt: _sessionRetryCount + _transientRetryCount + 1,
              error: rawErrors || resultError,
              kind: apiFailure.kind !== 'unknown' ? apiFailure.kind : 'result_error',
              status: apiFailure.status ? String(apiFailure.status) : (msg.subtype || null),
              retryable: apiFailure.retryable,
            });
            persistLedgerEvents();
          }
          if (!isDiscussion && isSessionNotFound && _transientRetryCount === 0 && _sessionRetryCount < 2) {
            try {
              const _m = isModify ? 'modify' : 'solve';
              const _ws = (ctx.workspace && ctx.workspace.readWsState(workDir, _m)) || {};
              if (_ws.sessionId || resumeSessionId) {
                ctx.workspace.writeWsState(workDir, { sessionId: '', status: 'idle' }, _m);
                try { require('../../core/logger').log('[Task] 会话失效，已自动清除 sessionId，准备重新开始 (retry=' + (_sessionRetryCount + 1) + ')'); } catch {}
                // 通知用户正在自动重试
                send('text', { content: '\n> ⚠️ 检测到会话已过期，正在自动重新开始任务...\n\n' });
                // 重置状态，准备重试
                resumeSessionId = null;
                capturedSessionId = null;
                stepCount = 0;
                inputTokens = 0;
                outputTokens = 0;
                totalOutputChars = 0;
                lastActivity = Date.now();
                _sessionRetryCount++;
                needsSessionRetry = true;
                // 关闭当前失败的查询
                try { await currentQ.close(); } catch (e) {}
                break; // 跳出内层 for-await，进入外层循环重试
              }
            } catch (e) {}
          }
          // 瞬时网络中断自动恢复：SDK 恢复会话/流中途断连（Unexpected end of stream、no response、
          //   process exited、ECONNRESET 等）本可自愈，却被映射成"模型无响应/卡住"硬失败。这里检测到这类
          //   瞬时中断时，用已保存的 sessionId 以 resume+continue 恢复原会话（限 2 次），不清空会话。
          if (apiFailure.status) { try { require('../../core/logger').log('[Task] API 错误分类 | status=' + apiFailure.status + ' | kind=' + apiFailure.kind + ' | retryable=' + apiFailure.retryable); } catch {} }
          if (canResumeStream(rawErrors, resumeState())) {
            streamFailure = rawErrors;
            needsResumeRetry = true;
            break; // 跳出内层 for-await，外层循环用 resume 恢复同一会话
          }
          // 诊断日志：打印 SDK 原始错误字段，便于定位真实原因（同时写入持久化日志）
          const failDetail = 'parse: 任务失败 | subtype=' + (msg.subtype || '') + ' is_error=' + (msg.is_error ? 1 : 0) + '\n  sdk.error=' + String(msg.error || msg.message || '').slice(0, 1000) + '\n  result=' + String(msg.result || '').slice(0, 1000) + '\n  映射=' + String(resultError).slice(0, 500) + '\n  完整msg=' + JSON.stringify(msg).slice(0, 3000);
          try { console.error(failDetail); } catch (_) {}
          try { require('../../core/logger').error(failDetail); } catch {}
          if (ctx.workspace) ctx.workspace.markTaskError(projectPath, { message: resultError });
          if (taskLogId && ctx.db) {
            try { ctx.db.prepare("UPDATE task_logs SET status = ?, finished_at = datetime('now'), error_msg = ? WHERE id = ?").run('error', resultError, taskLogId); } catch {}
          }
          settleBilling(null);
          closeOpenBlocks('error', resultError);
          send('error', { message: resultError, fatal: true, step: stepCount, subtype: msg.subtype });
          send('state', { status: 'error', error: resultError });
          return;
        }

        // 假完成检测：先检查论文/求解基础产物，再对新任务运行真实完成前证据门。
        const requestedMaterial = typeof _needsDataTracker !== 'undefined' && _needsDataTracker.oversizedRequest()
          ? ['补件清单过长，未能读取。请继续求解并要求模型将完整清单写入模型计划，或缩短补件说明。']
          : typeof needsMaterialItems !== 'undefined' && Array.isArray(needsMaterialItems) ? needsMaterialItems : [];
        // 关键点：能力门必须在 Agent 结束前运行；否则报告只能在“已完成”之后追认，无法促成修复。
        if (!isSurvey && !isDiscussion && !isModify && hasProject) {
          let incomplete = checkTaskCompletion(workDir);
          preFinishEvidence = null;
          preFinishBlockingGaps = [];
          preFinishBaseIncomplete = incomplete;
          let gate = null;
          const checkChapters = contractEnforcedAtStart
            && (incomplete === shortPaper || incomplete === shortPaper + '；' + missingPdf);
          if (!incomplete || incomplete === missingPdf || checkChapters) {
            gate = await runEnforcedCompletionGate(workDir, requestedMaterial.length);
            if (checkChapters && gate?.evidence?.paper?.texSourceBytes >= 1000) {
              incomplete = incomplete === shortPaper ? '' : missingPdf;
              preFinishBaseIncomplete = incomplete;
            }
            // Defer compilation only for a material pause. Keep the PDF requirement for final delivery.
            if (incomplete === missingPdf && (requestedMaterial.length || gate?.report?.inputBlockedGaps?.length)) incomplete = '';
            if (gate?.report) {
              preFinishEvidence = gate.evidence;
              preFinishBlockingGaps = gate.gaps;
            }
          }
          const hasGateGaps = gate?.gaps?.length > 0;
          if (incomplete || hasGateGaps) {
            const detail = incomplete || summarizeGaps(gate.report, 8, gate.gaps);
            const questionFirstPass = contractEnforcedAtStart ? assessQuestionFirstPass(workDir) : null;
            const hasFirstPassGaps = questionFirstPass?.expectedQuestionCount > 0 && !questionFirstPass.complete;
            const repairIds = new Set((gate?.gaps || []).map(item => item.capabilityId));
            const repairEvidenceFiles = listFiles(workDir)
              .filter(item => (
                item.relativePath.startsWith('求解/')
                  && (item.relativePath === '求解/model-plan.json'
                    || item.relativePath === '求解/question-first-pass.json'
                    || /\.(py|m|r|jl|csv|xlsx|xls)$/i.test(item.relativePath)
                    || /\/run-manifest\.json$/i.test(item.relativePath)
                    || /\/validation-input\.json$/i.test(item.relativePath))
              ) || (item.relativePath.startsWith('论文/') && /\.tex$/i.test(item.relativePath)))
              .map(item => ({ path: item.relativePath, sha256: item.sha256 }));
            const gateSignature = buildReworkSignature({
              firstPass: hasFirstPassGaps ? questionFirstPass.questions : null,
              incomplete,
              gaps: gate?.gaps || [],
              capabilities: (gate?.report?.capabilities || []).filter(item => repairIds.has(item.id)),
              inputHashes: attemptProvenance?.inputHashes || {},
              repairEvidenceFiles,
              prompt,
            });
            if (gateSignature === _lastGateSignature) {
              _gateNoProgressRounds++;
            } else {
              _lastGateSignature = gateSignature;
              _gateNoProgressRounds = 0;
            }
            const noProgress = _gateNoProgressRounds >= 1;
            // Cross-run stop: if the same gap set already survived a previous
            // automatic rework attempt (persisted on the workspace), another
            // model turn will not change it.  Stop before spending again.
            const priorRework = readReworkGuard(workDir);
            const sameAsPriorRun = reworkIsStuck(priorRework, gateSignature);
            if (sameAsPriorRun) {
              bestEffortScientificReview = canHandOffScientificReview(
                gate?.report,
                gate?.gaps || [],
                questionFirstPass?.complete,
                incomplete,
              );
              try { require('../../core/logger').warn('[Task] 缺口跨轮未变化，停止自动返工 | ' + detail); } catch {}
              send('text', { content: bestEffortScientificReview
                ? '\n> 已尝试补充科学验证，仍有证据缺口。已保留 UNKNOWN / REVIEW_REQUIRED，交付当前结果供复核。\n\n'
                : '\n> ⚠️ 同一组缺口在上一轮自动返工后仍未改变，已停止自动返工以避免继续消耗额度。\n> 请查看缺口报告后手动处理。\n\n' });
            } else if (!noProgress && _continuationCount < MAX_CONTINUATIONS) {
              _continuationCount++;
              try { require('../../core/logger').log('[Task] 完成前检查未通过 | 缺失: ' + detail + ' | 续跑次数=' + _continuationCount); } catch {}
              send('text', { content: '\n> 检测到任务未完成或证据门未通过，自动返工第 ' + _continuationCount + '/' + MAX_CONTINUATIONS + ' 次...\n\n' });
              continuationPrompt = hasFirstPassGaps
                ? buildQuestionFirstPassContinuationPrompt(questionFirstPass)
                : hasGateGaps
                ? buildCapabilityContinuationPrompt(gate.report, _continuationCount, MAX_CONTINUATIONS, gate.gaps)
                : '';
              writeReworkGuard(workDir, {
                signature: gateSignature,
                attempts: Number(priorRework.attempts || 0) + 1,
                at: new Date().toISOString(),
              });
              // 不标记完成，直接 break 出 for-await，外层循环用 resume 续跑
              needsContinuation = true;
              break;
            }
            if (noProgress) {
              bestEffortScientificReview = canHandOffScientificReview(
                gate?.report,
                gate?.gaps || [],
                questionFirstPass?.complete,
                incomplete,
              );
              try { require('../../core/logger').warn('[Task] 完成前检查连续无进展，停止自动返工 | ' + detail); } catch {}
              send('text', { content: bestEffortScientificReview
                ? '\n> 已尝试补充科学验证，仍有证据缺口。已保留 UNKNOWN / REVIEW_REQUIRED，交付当前结果供复核。\n\n'
                : '\n> ⚠️ 上一轮返工没有改变任何缺口，已停止自动返工以避免继续消耗额度。\n> 请查看缺口报告后手动处理或调整方案。\n\n' });
            }
            // 已达自动返工上限：保留失败/待复核状态，绝不把仍有可修复缺口的运行标成 done/PASS。
            try { require('../../core/logger').warn('[Task] 完成前检查达到自动返工上限 | ' + detail); } catch {}
            preFinishBlockingGaps = gate?.gaps || [];
            preFinishBaseIncomplete = incomplete || (bestEffortScientificReview ? '' : detail);
          }
        }

        // 修改模式"读了不干"检测：agent 结束本轮却从未真正改文件/跑脚本 → 自动续跑落地修改。
        //   修复：之前修改模式没有兜底，agent Read 任务记忆/索引/源码后只做分析就报结果，用户看到"不干活"。
        if (!isSurvey && !isDiscussion && isModify && capturedSessionId && !_modifyDidWork && _modifyLoops < MAX_MODIFY_LOOPS) {
          _modifyLoops++;
          try { require('../../core/logger').log('[Task] 修改模式"只读不干"检测 | loop=' + _modifyLoops + ' | steps=' + stepCount); } catch {}
          send('text', { content: '\n> ⚠️ 检测到本轮只读取/分析了文件，尚未实际修改或运行生成。请立即按任务记忆目标落地改动，不要只分析。\n\n' });
          needsContinuation = true;
          break;
        }

        const outputTimestampDir = workDir || '';

        const durationMs = Date.now() - startedAt;
        try { require('../../core/logger').log('[Task] 完成 | steps=' + stepCount + ' | inputTok=' + inputTokens + ' | outputTok=' + outputTokens + ' | 耗时=' + Math.round(durationMs / 1000) + 's | outDir=' + (outputTimestampDir || '')); } catch {}
        // 修改索引：任务完成（求解或修改）时自动重建 修改索引.md，供修改模式按图索骥定位文件
        if (!isDiscussion) try {
          const { generateModifyIndex } = require('./index-scanner');
          generateModifyIndex(workDir);
          try { require('../../core/logger').log('[Index] 已刷新索引 | dir=' + workDir); } catch {}
        } catch (e) { try { require('../../core/logger').log('[Index] 刷新索引失败: ' + (e.message || e)); } catch {} }
        const requestTracking = modelingLedger ? modelingLedger.summary() : null;
        const usageRecord = buildUsageRecord({
          inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens,
          usageSource,
          retries: _sessionRetryCount + _transientRetryCount + _continuationCount,
          provider: inferProviderFromConfig(apiConfig || {}),
          billingProvider: requestTracking?.billingProvider,
          model: apiConfig?.model || '',
          providerUsage: requestTracking?.providerUsage || null,
          sdkCostUsd: requestTracking?.sdkCostUsd ?? null,
          requestTracking,
        }, cfg.modelingCostRates || {});
        settleBilling(usageRecord.estimatedCost);
        if (isSurvey || isDiscussion) {
          const reviewed = !isDiscussion && wb.reviewComplete(workDir);
          const message = isDiscussion ? '讨论结束，未授权模型修改文件。' : reviewed ? '本轮复核结束，六阶段材料仍已确认。需要修改时可在资料页重开相应阶段。' : '本轮市调协作结束。请核对「论文/市调交接.md」并继续确认下一阶段；此状态不代表参赛稿已验收。';
          const completionStatus = isDiscussion ? 'DISCUSSION_COMPLETE' : reviewed ? 'TEAM_REVIEW_COMPLETE' : 'TEAM_REVIEW_PENDING';
          const finalStatus = isDiscussion || reviewed ? 'completed' : 'waiting_user';
          if (ctx.workspace && hasProject) ctx.workspace.markTaskStopped(projectPath, finalStatus);
          if (taskLogId && ctx.db) {
            try { ctx.db.prepare("UPDATE task_logs SET status = ?, finished_at = datetime('now'), duration_ms = ?, input_tokens = ?, output_tokens = ?, metadata = ? WHERE id = ?").run(finalStatus, durationMs, inputTokens, outputTokens, JSON.stringify({ ...usageRecord, completionStatus }), taskLogId); } catch {}
          }
          closeOpenBlocks('done');
          send('text', { content: '\n\n' + message });
          send('state', { status: 'stopped', completionStatus, message });
          finish(true);
          return;
        }
        if (requestTracking) {
          usageRecord.requestTracking = requestTracking;
          usageRecord.retries = Math.max(usageRecord.retries, requestTracking.observedRetries || 0);
          try {
            fs.writeFileSync(path.join(workDir,'求解','ai-disclosure-record.json'), JSON.stringify({taskId:taskLogId || '',model:apiConfig?.model || '',at:new Date().toISOString(),purpose:'mathematical modeling, Python solving, plotting and paper generation',tracking:usageRecord.requestTracking,humanReview:null,humanEdits:null,note:'No human review is inferred from execution completion'},null,2),'utf8');
          } catch {}
        }
        let postRunEvidence = { validation: { status: 'UNKNOWN' }, paper: { status: 'UNKNOWN' }, plotUsage: { questions: [] } };
        let finalPostRunOk = true;
        try {
          postRunEvidence = await runModelingPostRun(workDir, pythonEnv, {
            finalize: true,
            taskId: taskLogId,
            contractVersion: contractEnforcedAtStart ? 1 : 0,
          });
        }
        catch (e) {
          finalPostRunOk = false;
          try { require('../../core/logger').warn('[ModelingV3] 本地验证收尾失败: ' + (e.message || e)); } catch {}
          if (preFinishEvidence) postRunEvidence = preFinishEvidence;
        }
        const capabilityReport = postRunEvidence.generalCapabilities || null;
        const finalGaps = capabilityReport?.enforced
          ? blockingGaps(capabilityReport, !isModify && requestedMaterial.length)
          : preFinishBlockingGaps;
        const pendingHumanReview = capabilityReport?.enforced
          ? [...(capabilityReport.humanReviewGaps || [])]
          : [];
        // Only the final validation gaps can be handed off. Material and method gates remain independent.
        bestEffortScientificReview = bestEffortScientificReview && finalPostRunOk
          && !pendingHumanReview.some(item => item.status === 'FAIL')
          && canHandOffScientificReview(capabilityReport, finalGaps, assessQuestionFirstPass(workDir).complete, preFinishBaseIncomplete);
        const capabilityGaps = bestEffortScientificReview ? [] : finalGaps;
        if (bestEffortScientificReview) {
          pendingHumanReview.push(...finalGaps.map(item => ({
            ...item,
            actionability: 'HUMAN_REVIEW_AFTER_BEST_EFFORT',
          })));
        }
        const missingUserInputs = capabilityReport?.enforced
          ? (capabilityReport.inputBlockedGaps || [])
          : [];
        const reviewSummary = pendingHumanReview.map(item => item.capabilityId + '(' + item.reason + ')');
        const contractEnforced = contractEnforcedAtStart;
        const qualityStatus = postRunEvidence.quality?.status || 'UNKNOWN';
        const contractBlocked = Boolean(preFinishBaseIncomplete)
          || (contractEnforced && (
            !capabilityReport
            || missingUserInputs.length > 0
            || capabilityGaps.length > 0
            || (!capabilityReport.completionEligible && !bestEffortScientificReview)
            || qualityStatus === 'FAIL'
            || !finalPostRunOk
          ));
        const scientificValidationStatus = postRunEvidence.lifecycle?.scientificValidationStatus
          || postRunEvidence.validation?.status
          || 'UNKNOWN';
        const completionStatus = bestEffortScientificReview && !contractBlocked
          ? 'PARTIAL'
          : contractBlocked
            ? 'INCOMPLETE'
            : (postRunEvidence.lifecycle?.completionStatus || 'COMPLETE');
        const materialLabel = value => value.trim().replace(/\s+/g, ' ').replace(/\s*·\s*/g, '·')
          .replace(/^([^·:：]+)[·:：]\s*/, (prefix, label) => {
            const key = questionKey(label);
            return /^问题\d+$/.test(key) || key === '公开资料' ? key + '·' : prefix;
          });
        const requested = [], describedMaterials = new Set();
        for (const item of missingUserInputs) {
          for (const requirement of item.requirements || []) {
            const question = requirement.question || item.questions?.join('、');
            const type = requirement.sourceType === 'public_source' ? '公开资料' : '';
            requested.push([question, type, requirement.description, requirement.source].filter(Boolean).join(' · '));
            const first = postRunEvidence.questionFirstPass?.questions?.find(row =>
              questionKey(row.questionDirectory || row.question) === questionKey(question));
            const previous = requirement.id && first?.missingInputs?.find(input =>
              input.id === requirement.id && input.sourceType === requirement.sourceType);
            for (const entry of [requirement, previous].filter(Boolean)) {
              for (const prefix of [[], [question], [type], [question, type]]) {
                const label = [...prefix, entry.description || entry.name || entry.material].filter(Boolean);
                describedMaterials.add(materialLabel(label.join('·')));
                const source = entry.source || entry.neededSource || entry.sourceReference;
                if (source) describedMaterials.add(materialLabel([...label, source].join('·')));
              }
            }
          }
        }
        const agentMissingItems = !isModify && !isDiscussion && completionStatus !== 'TEAM_REVIEW_PENDING'
          ? requestedMaterial.filter(item => {
            const label = materialLabel(item);
            if (describedMaterials.has(label)) return false;
            describedMaterials.add(label);
            return true;
          }) : [];
        const blockedReason = [
          agentMissingItems.length ? 'Agent 请求补充材料：' + agentMissingItems.join('、') : '',
          preFinishBaseIncomplete === missingPdf ? missingPdf : preFinishBaseIncomplete ? '基础交付缺失：' + preFinishBaseIncomplete : '',
          capabilityGaps.length
            ? '通用能力门未关闭：' + capabilityGaps.map(item => item.detail || item.capabilityId + '(' + item.reason + ')').join('、')
            : '',
          missingUserInputs.length
            ? '需补充外部材料：' + missingUserInputs.map(item => {
              const requirements = Array.isArray(item.requirements) ? item.requirements : [];
              const details = requirements.map(requirement => [
                requirement.description,
                requirement.source ? '来源：' + requirement.source : '',
              ].filter(Boolean).join('，'));
              const questions = Array.isArray(item.questions) ? item.questions.join('、') : '';
              return item.capabilityId + '(' + [questions, ...details].filter(Boolean).join('；') + ')';
            }).join('、')
            : '',
          reviewSummary.length ? '仍需人工复核：' + reviewSummary.join('、') : '',
          qualityStatus === 'FAIL' ? '质量报告为 FAIL' : '',
          contractEnforced && !finalPostRunOk ? '正式收尾验证未成功执行' : '',
          contractEnforced && !capabilityReport ? '完成前证据门没有生成通用能力报告' : '',
        ].filter(Boolean).join('；') || '完成前证据门未通过';
        const waitingForMaterial = !isModify && !isDiscussion && finalPostRunOk
          && (missingUserInputs.length > 0 || agentMissingItems.length > 0)
          && (!contractEnforced || capabilityReport?.enforced)
          && capabilityGaps.length === 0 && qualityStatus !== 'FAIL' && scientificValidationStatus !== 'FAIL'
          && !pendingHumanReview.some(item => item.status === 'FAIL')
          && (!preFinishBaseIncomplete || preFinishBaseIncomplete === missingPdf);
        if (waitingForMaterial && postRunEvidence.statusReport) {
          try { recordMaterialPause(workDir, postRunEvidence); }
          catch (error) { send('text', { content: '补件状态报告写入失败：' + error.message }); }
        } else if (bestEffortScientificReview && !contractBlocked && postRunEvidence.statusReport) {
          recordReviewHandoff(workDir, postRunEvidence);
        }
        const finalStatus = postRunEvidence.lifecycle?.finalStatus || 'UNKNOWN';
        const terminalCompletionStatus = waitingForMaterial ? 'NEEDS_MATERIAL' : completionStatus;
        const missingMaterialItems = [...new Set([...requested, ...agentMissingItems])];
        finish(!contractBlocked, waitingForMaterial ? 'waiting_material' : '');
        try {
          const manifest = buildArtifactManifest(workDir, {
            status: waitingForMaterial ? 'waiting_material' : contractBlocked ? 'blocked' : 'completed',
            taskId: taskLogId || '', model: apiConfig?.model || '',
            solveScheme: ctx.db?.getSetting ? ctx.db.getSetting('solveScheme', '') : '',
            paperFormat: ctx.db?.getSetting ? ctx.db.getSetting('paperFormat', '') : '',
            usageSource: usageRecord.usageSource,
            inputTokens: usageRecord.inputTokens, outputTokens: usageRecord.outputTokens,
            cacheReadTokens: usageRecord.cacheReadTokens, cacheWriteTokens: usageRecord.cacheWriteTokens,
            retries: usageRecord.retries, estimatedCost: usageRecord.estimatedCost, requestTracking: usageRecord.requestTracking,
            validation: postRunEvidence.validation, paper: postRunEvidence.paper, quality: postRunEvidence.quality, plotUsage: postRunEvidence.plotUsage,
            paperQuality: postRunEvidence.paperQuality,
            modelingCore: postRunEvidence.modelingCore,
            lifecycle: waitingForMaterial ? {
              ...postRunEvidence.lifecycle, executionStatus: 'WAITING_MATERIAL', completionStatus: terminalCompletionStatus,
            } : postRunEvidence.lifecycle,
            provenance: readProvenance(workDir),
            provenanceEnvelope: postRunEvidence.provenance || null,
          });
          writeArtifactManifest(workDir, manifest);
        } catch (e) { try { require('../../core/logger').warn('[ModelingV3] 产物清单写入失败: ' + (e.message || e)); } catch {} }
        if (contractBlocked || waitingForMaterial) {
          if (ctx.workspace) {
            if (waitingForMaterial) {
              ctx.workspace.markTaskStopped(projectPath, 'waiting_material');
              ctx.workspace.writeWsState(projectPath, { completionStatus: terminalCompletionStatus, missingItems: missingMaterialItems }, 'solve');
            } else ctx.workspace.markTaskError(projectPath, { message: blockedReason });
          }
          closeOpenBlocks(waitingForMaterial ? 'waiting_material' : 'error', blockedReason);
          const terminalMessage = (waitingForMaterial ? '⚠️ 首轮求解已结束，部分问题等待补充材料。' + (missingMaterialItems.length ? '共 ' + missingMaterialItems.length + ' 项。' : '') + '\n\n' : '⚠️ 任务执行结束，但完成前证据门未通过。\n\n')
            + blockedReason
            + '\n\n报告：求解/general-capability-report.json、求解/quality-report.json、求解/status-report.json';
          if (waitingForMaterial) send('text', { content: terminalMessage });
          else send('error', {
            message: terminalMessage,
            fatal: false,
            qualityGate: true,
            completionStatus,
            qualityStatus,
            scientificValidationStatus,
            finalStatus,
            blockingGaps: capabilityGaps,
            inputBlockedGaps: missingUserInputs,
            humanReviewGaps: pendingHumanReview,
          });
          send('state', {
            status: waitingForMaterial ? 'waiting_material' : 'error',
            ...(waitingForMaterial ? { message: blockedReason } : { error: blockedReason }),
            qualityGate: true,
            completionStatus: terminalCompletionStatus,
            qualityStatus,
            scientificValidationStatus,
            finalStatus,
            inputBlockedGaps: missingUserInputs,
            humanReviewGaps: pendingHumanReview,
            repairableGaps: capabilityGaps,
            missingItems: missingMaterialItems,
          });
        } else {
          if (ctx.workspace) {
            ctx.workspace.markTaskCompleted(projectPath, { durationMs, inputTokens, outputTokens, steps: stepCount, outputPath: outputTimestampDir || '' });
          }
          // The gap set closed, so the next run may auto-rework again if a new
          // gap appears.  Clearing here keeps the guard from blocking forever.
          clearReworkGuard(workDir);
          closeOpenBlocks('done');
          if (apiConfig.autoOpen && outputTimestampDir && completionStatus !== 'INCOMPLETE') {
            require('electron').shell.openPath(outputTimestampDir).catch(() => {});
          }
          send('done', {
            steps: stepCount,
            tokens: { input: inputTokens, output: outputTokens },
            subtype: msg.subtype,
            outputTimestampDir,
            completionStatus,
            completionEligible: capabilityReport?.completionEligible ?? true,
            qualityStatus,
            scientificValidationStatus,
            finalStatus,
            modelingCoreStatus: postRunEvidence.modelingCore?.status || 'UNKNOWN',
            lifecycleStatus: postRunEvidence.lifecycle?.executionStatus || 'COMPLETED',
            generalCapabilityStatus: capabilityReport?.status || 'NOT_APPLICABLE',
            blockingGaps: capabilityGaps,
            reviewGaps: bestEffortScientificReview ? finalGaps : [],
          });
          send('state', {
            status: 'done',
            completionStatus,
            qualityStatus,
            scientificValidationStatus,
            finalStatus,
          });
        }

        if (taskLogId && ctx.db) {
          const logStatus = waitingForMaterial ? 'waiting_material' : contractBlocked ? 'error' : 'completed';
          const metadata = {
            ...usageRecord,
            completionStatus: terminalCompletionStatus || completionStatus,
            completionEligible: !waitingForMaterial && !contractBlocked && (capabilityReport?.completionEligible ?? true),
            ...(waitingForMaterial ? { missingItems: missingMaterialItems } : {}),
            qualityStatus,
            scientificValidationStatus,
            finalStatus,
            blockingGaps: capabilityGaps,
            inputBlockedGaps: missingUserInputs,
            humanReviewGaps: pendingHumanReview,
            reviewGaps: bestEffortScientificReview ? finalGaps : [],
            ...(contractBlocked && !waitingForMaterial ? { errorMessage: blockedReason } : {}),
          };
          try { ctx.db.prepare("UPDATE task_logs SET status = ?, finished_at = datetime('now'), duration_ms = ?, input_tokens = ?, output_tokens = ?, metadata = ? WHERE id = ?").run(logStatus, durationMs, inputTokens, outputTokens, JSON.stringify(metadata), taskLogId); } catch {
            try { ctx.db.prepare("UPDATE task_logs SET status = ?, finished_at = datetime('now'), duration_ms = ?, input_tokens = ?, output_tokens = ? WHERE id = ?").run(logStatus, durationMs, inputTokens, outputTokens, taskLogId); } catch {}
          }
        }
        return;
      } else {
        // 诊断：SDK 发出的未知消息类型，原被静默跳过 → 可能掩盖首启错误
        try { require('../../core/logger').log('[Agent] 未处理消息 | type=' + (msg.type || '') + ' | subtype=' + (msg.subtype || '') + ' | ' + JSON.stringify(msg).slice(0, 400)); } catch {}
      }
      }

      // 外层循环尾部：处理「压缩」请求 → close 当前会话 → /compact query → continue query 接续
      if (_ac.signal.aborted) break outerLoop;

      // 假完成续跑：用 resume + continue 续跑同一会话，注入"你还没完成"指令
      if (needsContinuation && capturedSessionId) {
        try {
          let contPrompt;
          if (isModify) {
            // 修改模式续跑：强制落地改动，而非求解模式的全量验收清单
            contPrompt = '⚠️ 系统检测到你本轮【只读取/分析了文件，但没有实际修改】，尚未完成任务。\n\n' +
              '你必须【立刻落地改动】：\n' +
              '1. 重新 Read 工作区根目录的「' + CONFIG.getTaskMemoryFile('modify') + '」恢复「原始修改目标/当前修改目标、待办项」\n' +
              '2. 同时 Read「修改索引.md」定位目标文件（脚本/图片对应关系）\n' +
              '3. 用 Edit/Write 真正修改目标文件，并重新运行脚本生成新产物，确认已覆盖\n' +
              '4. 用中文简要汇报改了什么、为什么\n\n' +
              '不要只输出分析/摘要，不要询问用户，从断点继续，不要重做已完成部分。';
          } else {
            if (continuationPrompt) {
              contPrompt = continuationPrompt;
            } else {
              const incomplete = checkTaskCompletion(workDir);
              const queue = contractEnforcedAtStart ? assessQuestionFirstPass(workDir) : null;
              contPrompt = queue?.expectedQuestionCount > 0 && !queue.complete
                ? buildQuestionFirstPassContinuationPrompt(queue)
                : '⚠️ 你还没有完成全部任务！系统检测到以下缺失：\n' + incomplete + '\n\n' +
                '你必须继续执行，直到满足以下全部条件：\n' +
                '1. 每问根据解法保留真实执行回执与可执行求解文件，纯解析题保留题目目录内可复核的推导产物\n' +
                '2. 每题至少六张承载实际数据、结果或验证信息的图表并在论文引用，流程图另计。不得用重复、空白或无关图片凑数\n' +
                '3. 论文/论文.tex 已写入完整内容（包含所有章节：摘要、问题重述、问题分析、模型假设、符号说明、模型建立与求解、模型检验、模型优缺点评价、参考文献、附录）\n' +
                '4. xelatex 编译生成了 论文/论文.pdf\n\n' +
                '现在从断点继续，不要重做已完成的部分。';
            }
          }
          const contQ = query({
            prompt: contPrompt,
            options: {
              model: apiConfig.model, cwd: effectiveWorkDir, includePartialMessages: true,
              resume: capturedSessionId, continue: true,
              maxTurns: Math.max(1, Math.round(baseMaxTurns * intensity)),
              ...(claudeExecutable ? { pathToClaudeCodeExecutable: claudeExecutable } : {}),
              env: buildAgentEnv(apiConfig, latexBinDir, pythonBinDir, effectiveEnvPath, networkEnabled, effort, cfg),
              permissionMode: 'bypassPermissions', allowDangerouslySkipPermissions: true,
              abortController: _ac,
              toolConfig: { bash: { timeout: cfg.bashToolTimeoutMs } },
              disallowedTools: deniedTools,
              ...(isDiscussion ? {tools:['Read','Glob','Grep']} : {}),
            },
          });
          currentQ = contQ;
          if (typeof onQuery === 'function') onQuery(contQ);
          try { require('../../core/logger').log('[Task] 假完成续跑已启动 (continuation=' + _continuationCount + ')'); } catch {}
          continue outerLoop;
        } catch (e) {
          try { require('../../core/logger').log('[Task] 假完成续跑失败: ' + (e.message || e)); } catch {}
          // 续跑失败，按正常完成处理
        }
      }

      if (compactRequestedHere) {
        let nq = null;
        try {
          nq = await runCompactSequence(currentQ, compactSignal?.mode || 'solve');
        } catch (e) {
          try { require('../../core/logger').log('[Compact] 压缩序列异常: ' + (e.message || e)); } catch {}
          if (typeof onCompactDone === 'function') onCompactDone();
          send('context_compact_done', { ok: false, saved: 0 });
        }
        if (nq) {
          currentQ = nq;
          if (typeof onQuery === 'function') onQuery(nq);
          continue outerLoop;
        }
        break outerLoop;
      }
      // 会话失效自动重试：创建新查询（不带 resume）并继续外层循环
      if (needsSessionRetry) {
        try {
          const retryQ = query({
            prompt,
            options: {
              model: apiConfig.model, cwd: effectiveWorkDir, includePartialMessages: true,
              ...(claudeExecutable ? { pathToClaudeCodeExecutable: claudeExecutable } : {}),
              env: buildAgentEnv(apiConfig, latexBinDir, pythonBinDir, effectiveEnvPath, networkEnabled, effort, cfg),
              permissionMode: 'bypassPermissions', allowDangerouslySkipPermissions: true,
              maxTurns: Math.max(1, Math.round(baseMaxTurns * intensity)),
              abortController: _ac,
              toolConfig: { bash: { timeout: cfg.bashToolTimeoutMs } },
              disallowedTools: deniedTools,
              ...(isDiscussion ? {tools:['Read','Glob','Grep']} : {}),
            },
          });
          currentQ = retryQ;
          if (typeof onQuery === 'function') onQuery(retryQ);
          try { require('../../core/logger').log('[Task] 会话重试已启动 (retry=' + _sessionRetryCount + ')'); } catch {}
          continue outerLoop;
        } catch (e) {
          try { require('../../core/logger').log('[Task] 会话重试创建失败: ' + (e.message || e)); } catch {}
        }
      }
      if (!needsResumeRetry && !compactRequestedHere && !needsContinuation && !needsSessionRetry) {
        streamFailure ||= 'Unexpected end of stream';
        try { require('../../core/logger').warn('[Task] SDK 流中断 | tool=' + (activeTool?.name || '-') + ' | ' + sanitizeError(streamFailure)); } catch {}
        needsResumeRetry = canResumeStream(streamFailure, resumeState());
      }
      // 只恢复已存在的原会话；工具执行结果未知时不自动重跑。
      if (needsResumeRetry && !_ac.signal.aborted && (capturedSessionId || resumeSessionId)) {
        _transientRetryCount++;
        lastActivity = Date.now();
        try { await currentQ.close(); } catch {}
        if (_ac.signal.aborted) break outerLoop;
        send('text', { content: '\n> 检测到连接中断，正在从原会话续跑（第 ' + _transientRetryCount + '/2 次）。\n\n' });
        try {
          const _resumePrompt = isModify
            ? '网络波动导致任务中断，会话已恢复。请立即重新 Read 工作区根目录的「' + CONFIG.getTaskMemoryFile('modify') + '」恢复任务状态，同时 Read「修改索引.md」获取文件定位地图，然后从断点继续完成之前的修改任务。不要重做已完成的部分。'
            : '网络波动导致任务中断，会话已恢复。请从断点继续完成之前的任务，不要重做已完成的部分，最后给出完整结果。';
          const rq = query({
            prompt: _resumePrompt,
            options: {
              model: apiConfig.model, cwd: effectiveWorkDir, includePartialMessages: true,
              resume: (capturedSessionId || resumeSessionId), continue: true,
              maxTurns: Math.max(1, Math.round(baseMaxTurns * intensity)),
              ...(claudeExecutable ? { pathToClaudeCodeExecutable: claudeExecutable } : {}),
              env: buildAgentEnv(apiConfig, latexBinDir, pythonBinDir, effectiveEnvPath, networkEnabled, effort, cfg),
              permissionMode: 'bypassPermissions', allowDangerouslySkipPermissions: true,
              abortController: _ac,
              toolConfig: { bash: { timeout: cfg.bashToolTimeoutMs } },
              disallowedTools: deniedTools,
              ...(isDiscussion ? {tools:['Read','Glob','Grep']} : {}),
            },
          });
          currentQ = rq;
          if (typeof onQuery === 'function') onQuery(rq);
          try { require('../../core/logger').log('[Task] 瞬时中断恢复已启动 (retry=' + _transientRetryCount + ')'); } catch {}
          continue outerLoop;
        } catch (e) {
          try { require('../../core/logger').log('[Task] 瞬时中断恢复失败: ' + (e.message || e)); } catch {}
        }
      }
      break outerLoop;
    }

    finish(false);
    if (_ac?.signal.aborted) {
      try { require('../../core/logger').log('[Task] 用户主动终止 | steps=' + stepCount + ' | 耗时=' + Math.round((Date.now() - startedAt) / 1000) + 's'); } catch {}
      closeOpenBlocks('user_interrupt', '用户主动终止');
      // 用户主动终止才标记 stopped；自动中止（超时）已在前方发过 error，不应被覆盖为 stopped。
      //   杀死残留 claude 进程树：abort() 已处理，这里作双保险。
      try { if (ctx.workspace && !_autoAbort) ctx.workspace.markTaskStopped(projectPath, 'stopped'); } catch {}
      if (!_autoAbort && taskLogId && ctx.db) {
        try { ctx.db.prepare("UPDATE task_logs SET status = 'cancelled', finished_at = datetime('now'), error_msg = ? WHERE id = ?").run('用户主动终止', taskLogId); } catch {}
        settleBilling(null);
      }
      try { if (claudeExecutable) require('../../core/process-manager').killExeProcessTree(claudeExecutable); } catch {}
      send('state', { status: 'idle' });
      return;
    }

    const streamErrMsg = streamFailureMessage(streamFailure, activeTool?.name);
    try { require('../../core/logger').warn('[Task] 流式异常结束 | steps=' + stepCount + ' | 耗时=' + Math.round((Date.now() - startedAt) / 1000) + 's'); } catch {}
    if (modelingLedger) {
      modelingLedger.recordFailure({
        requestId: capturedSessionId || resumeSessionId || 'stream',
        error: streamFailure || streamErrMsg,
        kind: 'stream_error',
      });
      persistLedgerEvents();
    }
    closeOpenBlocks('error', streamErrMsg);
    send('error', { message: streamErrMsg, fatal: false, step: stepCount });
    send('state', { status: 'error', error: streamErrMsg });
    if (ctx.workspace) ctx.workspace.markTaskError(projectPath, { message: streamErrMsg });
    if (taskLogId && ctx.db) {
      try { ctx.db.prepare("UPDATE task_logs SET status = ?, finished_at = datetime('now'), error_msg = ? WHERE id = ?").run('error', streamErrMsg, taskLogId); } catch {}
      settleBilling(null);
    }
    } finally {
      try {
        if (!isDiscussion && modelingLedger && workDir) {
          persistLedgerEvents();
          const solveDir = path.join(workDir, '求解');
          fs.mkdirSync(solveDir, { recursive: true });
          fs.writeFileSync(
            path.join(solveDir, 'model-usage-ledger.json'),
            JSON.stringify(modelingLedger.snapshot(), null, 2) + '\n',
            'utf8'
          );
        }
      } catch (e) {
        try { require('../../core/logger').warn('Model usage ledger snapshot write failed: ' + e.message); } catch {}
      }
      finish();
    }
  };
}

function buildAgentEnv(apiConfig, latexBinDir, pythonBinDir, effectivePath, networkEnabled = true, effort, cfg = {}) {
  const isolatedHome = path.join(toShortPath(app.getPath('userData')), '.claude-home');
  if (!fs.existsSync(isolatedHome)) fs.mkdirSync(isolatedHome, { recursive: true });
  const cleanEnv = {};
  const blockedKeys = ['CLAUDE_', 'ANTHROPIC_'];
  for (const [k, v] of Object.entries(process.env)) {
    if (!blockedKeys.some(prefix => k.startsWith(prefix))) cleanEnv[k] = v;
  }
  const env = {
    ...cleanEnv,
    HOME: isolatedHome, USERPROFILE: isolatedHome,
    LANG: process.env.LANG || 'zh_CN.UTF-8',
    LC_ALL: process.env.LC_ALL || 'zh_CN.UTF-8',
    LC_CTYPE: process.env.LC_CTYPE || 'zh_CN.UTF-8',
    ANTHROPIC_BASE_URL: String(apiConfig.baseURL||'').replace(/\/+$/,'').replace(/\/v1$/i,''), ANTHROPIC_API_KEY: apiConfig.apiKey,
    ANTHROPIC_AUTH_TOKEN: apiConfig.apiKey, CLAUDE_API_KEY: apiConfig.apiKey,
    ANTHROPIC_MODEL: apiConfig.model,
    // 关键：Claude Code 内部按角色取模型（opus/sonnet/haiku/子代理），
    //   只设 ANTHROPIC_MODEL 不够——内部会用 claude-opus 等默认名请求第三方端点 → 报"模型不存在"。
    //   必须把所有角色默认模型都映射到所选模型（与官方 Claude Code 直连配置一致）
    ANTHROPIC_DEFAULT_OPUS_MODEL: apiConfig.model,
    ANTHROPIC_DEFAULT_SONNET_MODEL: apiConfig.model,
    ANTHROPIC_DEFAULT_HAIKU_MODEL: apiConfig.model,
    CLAUDE_CODE_SUBAGENT_MODEL: apiConfig.model,
    // 推理强度：与求解模式档位一致（low/medium/high/xhigh）
    CLAUDE_CODE_EFFORT_LEVEL: effort || 'medium',
    // 上下文压缩触发控制（B：拿回压缩主动权）
    //   CLAUDE_AUTOCOMPACT_PCT_OVERRIDE = 压缩触发阈值（%，1-100），claude-code 出厂默认约 95%
    //   CLAUDE_CODE_AUTO_COMPACT_WINDOW = 自定义上下文窗口（tokens）
    //   均已在 @anthropic-ai/claude-code 2.1.201 内置可执行文件中确认支持；
    //   cfg 里配 0 即不注入，交给 claude-code 默认行为。
    ...(cfg.contextCompactPct ? { CLAUDE_AUTOCOMPACT_PCT_OVERRIDE: String(cfg.contextCompactPct) } : {}),
    ...(cfg.contextCompactWindow ? { CLAUDE_CODE_AUTO_COMPACT_WINDOW: String(cfg.contextCompactWindow) } : {}),
    ...(latexBinDir ? latexEnv.getLatexEnv() : {}),
    ...(pythonBinDir ? pythonEnv.getPythonEnv() : {}),
    PATH: effectivePath, Path: effectivePath,
    PYTHONUTF8: '1',  // 强制 Python 用 UTF-8 处理文件路径（解决 Windows 中文路径乱码）
    PYTHONIOENCODING: 'utf-8',  // 强制 Python 标准流输出用 UTF-8（避免中文输出乱码/被重复包 stdout）
  };
  // 离线模式真正的断网实现：给 agent 注入指向死端口的 HTTP(S)/ALL 代理，
  //   WebFetch / Bash 联网 / 域安全校验等一切对外 HTTP 请求都会走该代理而被拒连；
  //   NO_PROXY 豁免本地 API（apiProxy 位于 127.0.0.1）及用户配置的远端接口，
  //   保证求解引擎与模型通信不受影响。（已验证：离线时 WebFetch 被拦、会话正常结束）
  if (networkEnabled === false) {
    let apiHost = '127.0.0.1';
    try { apiHost = new URL(apiConfig.baseURL || 'http://127.0.0.1').hostname; } catch {}
    env.HTTP_PROXY = 'http://127.0.0.1:1';
    env.HTTPS_PROXY = 'http://127.0.0.1:1';
    env.ALL_PROXY = 'http://127.0.0.1:1';
    env.NO_PROXY = ['localhost', '127.0.0.1', '::1', apiHost].join(',');
    env.no_proxy = env.NO_PROXY;
  }
  return env;
}

module.exports = { createRunner, buildAgentEnv };
