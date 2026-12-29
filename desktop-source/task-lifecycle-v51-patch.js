'use strict';
/* SPDX-License-Identifier: MIT */
// Build-time, source-anchored task lifecycle patch. Run after make.js patchKernel().
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const MODE_MARKER = '/* averis-task-lifecycle-v51-mode-v1 */';
const IPC_MARKER = '/* averis-task-lifecycle-v51-idempotency-v1 */';
const WORKBENCH_MARKER = '/* averis-task-lifecycle-v51-workbench-v1 */';
const WORKBENCH_STATUS_LABEL_MARKER = '/* averis-task-lifecycle-v51-workbench-status-label-v1 */';
const RUNNER_MARKER = '/* averis-task-lifecycle-v51-needs-data-v1 */';
const RUNNER_INSTANCE_MARKER = '/* averis-task-lifecycle-v51-needs-data-instance-v3 */';
const RUNNER_STREAM_TURN_MARKER = '/* averis-task-lifecycle-v51-stream-turn-v2 */';
const RUNNER_STREAM_TEXT_MARKER = '/* averis-task-lifecycle-v51-stream-text-v4 */';
const RUNNER_BATCH_RESET_MARKER = '/* averis-task-lifecycle-v51-batched-reset-v2 */';
const RUNNER_BATCH_TEXT_MARKER = '/* averis-task-lifecycle-v51-batched-text-v2 */';
const RUNNER_WAITING_MARKER = '/* averis-task-lifecycle-v51-waiting-material-v8 */';
const SNAPSHOT_MARKER = '/* averis-task-lifecycle-v51-snapshot-v3 */';
const OLD_SNAPSHOT_MARKERS = [
  '/* averis-task-lifecycle-v51-snapshot-v1 */',
  '/* averis-task-lifecycle-v51-snapshot-v2 */',
];
const NETWORK_POLICY_IPC_MARKER = '/* averis-task-lifecycle-v51-network-policy-ipc-v1 */';
const NETWORK_POLICY_PRELOAD_MARKER = '/* averis-task-lifecycle-v51-network-policy-preload-v1 */';
const TASK_STATUS_MARKER = '/* averis-task-lifecycle-v51-task-status-v1 */';

function normalizeTaskOptions(opts = {}) {
  if (!opts || typeof opts !== 'object' || Array.isArray(opts)) return { error: '任务参数无效' };
  const rawConfig = opts.apiConfig == null ? {} : opts.apiConfig;
  if (!rawConfig || typeof rawConfig !== 'object' || Array.isArray(rawConfig)) return { error: '任务连接参数无效' };
  const config = { ...rawConfig };
  let mode = config.taskMode;
  if (mode != null && !['solve', 'resume', 'modify', 'discussion'].includes(mode)) return { error: '任务模式无效' };
  if (mode == null) mode = opts.modifyMode === true ? 'modify' : (config.resumeExisting === true ? 'resume' : 'solve');
  if (mode === 'discussion' || config.discussionMode === true) {
    mode = config.taskMode = 'discussion';
    config.discussionMode = true;
  }
  if (config.taskMode != null) config.resumeExisting = mode === 'resume';
  return { mode, opts: { ...opts, modifyMode: mode === 'modify', apiConfig: config } };
}

// Per-process launch de-duplication. In-flight entries never expire or evict;
// completed entries are TTL bounded and the total cache has a hard capacity.
function createLaunchDeduper(options = {}) {
  const crypto = require('node:crypto');
  const path = require('node:path');
  const entries = new Map();
  const maxEntries = Number.isInteger(options.maxEntries) && options.maxEntries > 0 ? options.maxEntries : 128;
  const ttlMs = Number.isFinite(options.ttlMs) && options.ttlMs > 0 ? options.ttlMs : 5 * 60 * 1000;
  const now = typeof options.now === 'function' ? options.now : Date.now;
  return async function launchOnce(opts, projectPath, launch) {
    const api = opts && opts.apiConfig || {};
    const clientRunId = api.clientRunId;
    if (typeof clientRunId !== 'string' || !/^[A-Za-z0-9._:-]{1,128}$/.test(clientRunId) || typeof projectPath !== 'string' || !path.isAbsolute(projectPath)) {
      return launch();
    }
    let mode = api.taskMode;
    if (mode == null) mode = opts.modifyMode === true ? 'modify' : (api.resumeExisting === true ? 'resume' : 'solve');
    if (!['solve', 'resume', 'modify', 'discussion'].includes(mode)) return { success: false, error: '任务模式无效' };
    const fullPath = path.resolve(projectPath).toLowerCase();
    const key = fullPath + '\u0000' + clientRunId;
    const fingerprint = crypto.createHash('sha256').update(JSON.stringify({
      prompt: String(opts.prompt == null ? '' : opts.prompt).trim(),
      mode,
      connectionRevision: String(api.connectionRevision || ''),
      apiModel: String(api.apiModel || ''),
      dataSource: api.dataSource === 'local' ? 'local' : 'agent',
      attachments: Array.isArray(api.attachments) ? api.attachments.map(item => ({ path: String(item && item.path || ''), kind: String(item && item.kind || '') })).slice(0, 200) : [],
    })).digest('hex');
    const time = now();
    for (const [oldKey, entry] of entries) {
      if (entry.settledAt && time - entry.settledAt >= ttlMs) entries.delete(oldKey);
    }
    const prior = entries.get(key);
    if (prior) {
      if (prior.fingerprint !== fingerprint) return { success: false, error: 'clientRunId 已用于不同的任务内容；请使用新的 clientRunId' };
      if (prior.settledAt || time - prior.startedAt < 15000 || !options.isIdle?.()) return prior.promise;
      // Invalidate the old preparation before allowing an explicit retry.
      prior.controller.abort();
      entries.delete(key);
    }
    while (entries.size >= maxEntries) {
      let removed = false;
      for (const [oldKey, entry] of entries) {
        if (entry.settledAt) { entries.delete(oldKey); removed = true; break; }
      }
      if (!removed) return { success: false, error: '任务请求去重缓存已满，请稍后重试' };
    }
    const entry = { fingerprint, promise: null, startedAt: time, settledAt: 0, controller: new AbortController() };
    entry.promise = Promise.resolve().then(() => launch(entry.controller.signal)).then(
      result => {
        if (result?.success === false && entries.get(key) === entry) entries.delete(key);
        else entry.settledAt = now();
        return result;
      },
      error => { if (entries.get(key) === entry) entries.delete(key); throw error; }
    );
    entries.set(key, entry);
    return entry.promise;
  };
}

// This function is serialized into runner.js; keep all dependencies local.
function createNeedsDataTracker() {
  const MARKER = 'AVERIS_NEEDS_DATA_V1';
  const MAX_TEXT_BYTES = 8192;
  const MAX_JSON_BYTES = 4096;
  const MAX_ITEMS = 20;
  const MAX_ITEM_CHARS = 240;
  let text = '';
  let textBytes = 0;
  let overflow = false;
  function append(value) {
    if (typeof value !== 'string' || !value) return;
    const valueBytes = Buffer.byteLength(value, 'utf8');
    if (textBytes + valueBytes > MAX_TEXT_BYTES) {
      overflow = true;
      return;
    }
    text += value;
    textBytes += valueBytes;
  }
  function sanitize(value) {
    return value.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_ITEM_CHARS);
  }
  function parseFinal() {
    if (overflow || !text || textBytes > MAX_TEXT_BYTES) return null;
    const re = /(?:^|\n)[ \t]*AVERIS_NEEDS_DATA_V1[ \t]*\r?\n([\s\S]*)$/g;
    const matches = [...text.matchAll(re)];
    if (matches.length !== 1) return null;
    const raw = matches[0][1].trim();
    if (!raw || Buffer.byteLength(raw, 'utf8') > MAX_JSON_BYTES) return null;
    let value;
    try { value = JSON.parse(raw); } catch { return null; }
    if (!value || typeof value !== 'object' || Array.isArray(value) || value.version !== 1 || !Array.isArray(value.missingItems)) return null;
    if (Object.keys(value).some(key => !['version', 'missingItems'].includes(key)) || value.missingItems.length > MAX_ITEMS) return null;
    const seen = new Set(), items = [];
    for (const item of value.missingItems) {
      if (typeof item !== 'string') return null;
      const clean = sanitize(item);
      if (!clean) continue;
      const id = clean.toLocaleLowerCase();
      if (!seen.has(id)) { seen.add(id); items.push(clean); }
    }
    return items.length ? items : null;
  }
  return {
    startAssistantTurn() { text = ''; textBytes = 0; overflow = false; },
    appendStreamText(blockType, value) { if (blockType === 'text') append(value); },
    appendBatchedText(block) { if (block && block.type === 'text') append(block.text); },
    parseFinal,
  };
}

function replaceOnce(source, anchor, replacement, label) {
  const index = source.indexOf(anchor);
  if (index < 0 || source.indexOf(anchor, index + anchor.length) >= 0) throw new Error(`task-lifecycle-v51: anchor missing or ambiguous (${label})`);
  return source.slice(0, index) + replacement + source.slice(index + anchor.length);
}
function addAfter(source, marker, anchor, insertion, label) {
  if (source.includes(marker)) return source;
  if (!source.includes(anchor) || source.indexOf(anchor) !== source.lastIndexOf(anchor)) throw new Error(`task-lifecycle-v51: anchor missing or ambiguous (${label})`);
  return replaceOnce(source, anchor, anchor + insertion, label);
}
function patchFile(file, transform) {
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) throw new Error(`task-lifecycle-v51: missing target ${file}`);
  const before = fs.readFileSync(file, 'utf8');
  const after = transform(before.replace(/\r\n/g, '\n')).replace(/\r\n/g, '\n');
  if (after !== before) fs.writeFileSync(file, after, 'utf8');
}
function injectFunction(functionValue) { return `(${functionValue.toString()})`; }

function patchTaskService(source) {
  source = addAfter(source, MODE_MARKER,
    "  if (!ctx) throw new Error('TaskService not initialized');",
    `\n  ${MODE_MARKER}\n  const _averisModeResult = (${normalizeTaskOptions.toString()})(opts);\n  if (_averisModeResult.error) return { success: false, error: _averisModeResult.error };\n  opts = _averisModeResult.opts;`,
    'task mode normalization');
  const resumeMarker = '/* averis-task-lifecycle-v51-resume-session-v1 */';
  if (!source.includes(resumeMarker)) {
    const re = /if \(wsState && \(wsState\.status === 'stopped' \|\| wsState\.status === 'error' \|\| Number\(wsState\.progress \|\| 0\) > 0\)\) \{/g;
    const hits = [...source.matchAll(re)];
    if (hits.length !== 1) throw new Error('task-lifecycle-v51: anchor missing or ambiguous (solve session resume condition)');
    const hit = hits[0];
    const replacement = `if (wsState && (userCfg.resumeExisting === true || wsState.status === 'stopped' || wsState.status === 'error' || Number(wsState.progress || 0) > 0)) { ${resumeMarker}`;
    source = source.slice(0, hit.index) + replacement + source.slice(hit.index + hit[0].length);
  }
  const forwardAnchor = "  apiConfig.dataSource = userCfg.dataSource === 'local' ? 'local' : 'agent';";
  source = addAfter(source, '/* averis-task-lifecycle-v51-config-forward-v1 */', forwardAnchor,
    `\n  /* averis-task-lifecycle-v51-config-forward-v1 */\n  apiConfig.taskMode = ['solve', 'resume', 'modify', 'discussion'].includes(userCfg.taskMode) ? userCfg.taskMode : (opts.modifyMode === true ? 'modify' : userCfg.resumeExisting === true ? 'resume' : 'solve');\n  apiConfig.resumeExisting = userCfg.resumeExisting === true;`,
    'task mode and data source forwarding');
  const oldTaskModeExpression = "apiConfig.taskMode = ['solve', 'resume', 'modify'].includes(userCfg.taskMode) ? userCfg.taskMode : (isModify ? 'modify' : userCfg.resumeExisting === true ? 'resume' : 'solve');";
  if (source.includes(oldTaskModeExpression)) source = replaceOnce(source, oldTaskModeExpression,
    "apiConfig.taskMode = ['solve', 'resume', 'modify', 'discussion'].includes(userCfg.taskMode) ? userCfg.taskMode : (opts.modifyMode === true ? 'modify' : userCfg.resumeExisting === true ? 'resume' : 'solve');",
    'cached task mode temporal-dead-zone fix');
  const needsDataPromptMarker = '/* averis-task-lifecycle-v51-model-instruction-v2 */';
  const oldNeedsDataPromptMarker = '/* averis-task-lifecycle-v51-model-instruction-v1 */';
  if (source.includes(oldNeedsDataPromptMarker) && !source.includes(needsDataPromptMarker)) {
    const oldPromptPrefix = '  const finalPromptWithNeedsData = finalPrompt + ';
    const oldPromptStart = source.indexOf(oldPromptPrefix);
    if (oldPromptStart < 0 || source.indexOf(oldPromptPrefix, oldPromptStart + oldPromptPrefix.length) >= 0) throw new Error('task-lifecycle-v51: anchor missing (legacy needs-data prompt)');
    const oldPromptEnd = source.indexOf('\n', oldPromptStart);
    const oldPromptLine = source.slice(oldPromptStart, oldPromptEnd < 0 ? source.length : oldPromptEnd);
    const oldSuffix = '; ' + oldNeedsDataPromptMarker;
    const oldSuffixIndex = oldPromptLine.lastIndexOf(oldSuffix);
    if (oldSuffixIndex < oldPromptPrefix.length || oldPromptLine.slice(oldSuffixIndex + oldSuffix.length).trim()) throw new Error('task-lifecycle-v51: anchor missing (legacy needs-data prompt suffix)');
    const oldExpression = oldPromptLine.slice(oldPromptPrefix.length, oldSuffixIndex);
    const updatedLine = `  const finalPromptWithNeedsData = (!isModify && userCfg.discussionMode !== true) ? finalPrompt + ${oldExpression} : finalPrompt; ${needsDataPromptMarker}`;
    source = source.slice(0, oldPromptStart) + updatedLine + source.slice(oldPromptEnd < 0 ? source.length : oldPromptEnd);
  }
  if (!source.includes(needsDataPromptMarker)) {
    const buildPromptMark = "  _mark('buildPrompt');";
    source = addAfter(source, needsDataPromptMarker, buildPromptMark,
      `\n  const finalPromptWithNeedsData = (!isModify && userCfg.discussionMode !== true) ? finalPrompt + '\\n\\n' + 'If and only if essential real-world materials are missing after you have completed all work possible, do not invent them. End your final visible answer with this exact marker on its own line, followed by one JSON object on the next line. Use version 1 and a missingItems array of concise strings; include no extra JSON fields. Do not emit the marker when no materials are missing.\\nAVERIS_NEEDS_DATA_V1\\n{"version":1,"missingItems":["brief material description"]}' : finalPrompt; ${needsDataPromptMarker}`,
      'model-side missing-material protocol');
  }
  const promptFallbackMarker = '/* averis-task-lifecycle-v51-prompt-fallback-v1 */';
  if (!source.includes(promptFallbackMarker)) {
    const legacyPrompt = 'prompt: finalPromptWithNeedsData,';
    const promptAnchor = source.includes(legacyPrompt) ? legacyPrompt : 'prompt: finalPrompt,';
    source = replaceOnce(source, promptAnchor,
      "prompt: typeof finalPromptWithNeedsData === 'undefined' ? finalPrompt : finalPromptWithNeedsData, " + promptFallbackMarker,
      'runner private prompt argument with extraction-safe fallback');
  }
  return source;
}

function patchIpc(source) {
  const helperAnchor = "const { normalizeError } = require('../services/task/prompt');";
  const helperBlock = `\nconst _averisLaunchOnce = (${createLaunchDeduper.toString()})({
  isIdle() {
    const state = taskService.getState?.();
    return state?.isRunning === false && !state.settling;
  }
});\n`;
  source = addAfter(source, IPC_MARKER, helperAnchor, helperBlock + IPC_MARKER, 'IPC idempotency cache declaration');
  const logAnchor = "    try { require('../core/logger').log('[Diag] launch-task 到达 | projectPath=' + (opts.projectPath || '') + ' | model=' + ((opts.apiConfig || {}).apiModel || '') + ' | login=' + (userService.getLoginStatus() || {}).loggedIn); } catch {}";
  source = addAfter(source, '/* averis-task-lifecycle-v51-ipc-mode-v1 */', logAnchor,
    `\n    /* averis-task-lifecycle-v51-ipc-mode-v1 */\n    const _averisModeResult = (${normalizeTaskOptions.toString()})(opts);\n    if (_averisModeResult.error) return { success: false, error: _averisModeResult.error };\n    opts = _averisModeResult.opts;`,
    'IPC task mode normalization');
  const launchAnchor = '      const r = await taskService.launch(opts);';
  if (!source.includes('/* averis-task-lifecycle-v51-launch-call-v1 */')) {
    source = replaceOnce(source, launchAnchor,
      `      const r = await _averisLaunchOnce(opts, opts.projectPath || (ctx.getProjectPath && ctx.getProjectPath()) || (ctx.getWorkDir && ctx.getWorkDir()) || '', signal => taskService.launch({ ...opts, preparationSignal: signal })); /* averis-task-lifecycle-v51-launch-call-v1 */`,
      'IPC launch deduplication');
  }
  return source;
}

function patchWorkbench(source) {
  const beginAnchor = "    const record={runId:id,projectId:identity(base),attemptId:crypto.randomUUID(),projectPath:base,model,action,status:'running',sequence:0,startedAt:new Date().toISOString()};";
  const beginMarker = '/* averis-task-lifecycle-v51-run-metadata-v1 */';
  if (!source.includes(beginMarker)) {
    source = replaceOnce(source, beginAnchor,
      `    const meta=metadata && typeof metadata==='object' ? metadata : {};\n    const record={runId:id,projectId:identity(base),attemptId:crypto.randomUUID(),projectPath:base,model,action,status:'running',sequence:0,startedAt:new Date().toISOString(),dataSource:['local','agent'].includes(meta.dataSource)?meta.dataSource:null,taskMode:['solve','resume','modify','discussion'].includes(meta.taskMode)?meta.taskMode:null}; ${beginMarker}`,
      'workbench run metadata');
  }
  const beginSignature = 'function beginRun(base,model,action,requestedId) {';
  if (!source.includes('/* averis-task-lifecycle-v51-run-signature-v1 */')) {
    source = replaceOnce(source, beginSignature,
      'function beginRun(base,model,action,requestedId,metadata={}) { /* averis-task-lifecycle-v51-run-signature-v1 */',
      'workbench beginRun signature');
  }

  const runEventAnchor = "    if(type==='state'&&['stopped','waiting_user'].includes(payload.status)&&current.status!=='failed')current.status=payload.completionStatus==='TEAM_REVIEW_PENDING'?'waiting_user':'stopped';";
  if (!source.includes(WORKBENCH_MARKER)) {
    if (!source.includes("payload.status==='waiting_material'")) {
      source = replaceOnce(source, runEventAnchor,
        `    if(type==='state'&&payload.status==='waiting_material'&&current.status!=='failed')current.status='waiting_material';\n    if(type==='state'&&['stopped','waiting_user'].includes(payload.status)&&current.status!=='failed')current.status=payload.completionStatus==='TEAM_REVIEW_PENDING'?'waiting_user':'stopped';\n    if(type==='state'&&payload.status==='waiting_material'){const items=Array.isArray(payload.missingItems)?payload.missingItems.slice(0,20).filter(x=>typeof x==='string').map(x=>x.replace(/[\\u0000-\\u001f\\u007f-\\u009f]/g,' ').replace(/\\s+/g,' ').trim().slice(0,240)).filter(Boolean):[];current.missingItems=items;current.completionStatus='NEEDS_MATERIAL';}\n    /* ${WORKBENCH_MARKER.slice(3, -3).trim()} */`,
        'workbench waiting-material status');
    } else {
      source = source.replace("payload.status==='waiting_material'", `payload.status==='waiting_material' /* ${WORKBENCH_MARKER.slice(3, -3).trim()} */`);
    }
  }
  const eventAnchor = "      fs.appendFileSync(target('events-'+identity(base)+'.jsonl'),JSON.stringify({runId:run.runId,projectId:current.projectId,attemptId:current.attemptId,sequence:current.sequence,type,status:current.status,phase:payload.phase||null,at:current.updatedAt})+'\\n');";
  const eventMarker = '/* averis-task-lifecycle-v51-event-summary-v1 */';
  if (!source.includes(eventMarker)) {
    source = replaceOnce(source, eventAnchor,
      `      const summary={runId:run.runId,projectId:current.projectId,attemptId:current.attemptId,sequence:current.sequence,type,status:current.status,phase:payload.phase||null,at:current.updatedAt};\n      if(current.status==='waiting_material')summary.missingItems=current.missingItems||[];\n      fs.appendFileSync(target('events-'+identity(base)+'.jsonl'),JSON.stringify(summary)+'\\n'); ${eventMarker}`,
      'workbench lifecycle event persistence');
  }

  const summaryAnchor = '  async function backupProject(base,preferences) {';
  const snapshotFn = `  function runSnapshot(rootPath) {
    const base=project(rootPath);
    const snapshot=dispatch('projectRead',{path:base,historyLimit:0});
    if(!snapshot || snapshot.success!==true) return snapshot;
    snapshot.events=[];snapshot.earliestSequence=null;snapshot.latestSequence=null;snapshot.eventsTruncated=false;
    const run=snapshot.run;
    if(!run||typeof run.runId!=='string'||typeof run.attemptId!=='string'||run.projectId!==identity(base))return snapshot;
    const file=target('events-'+identity(base)+'.jsonl');
    const maxBytes=256*1024;let text='';let readTruncated=false;
    if(fs.existsSync(file)) {
      const size=fs.statSync(file).size, length=Math.min(size,maxBytes), offset=Math.max(0,size-length);
      readTruncated=offset>0;
      if(length) { const fd=fs.openSync(file,'r');try { const buffer=Buffer.alloc(length);fs.readSync(fd,buffer,0,length,offset);text=buffer.toString('utf8'); } finally { fs.closeSync(fd); } }
      let lines=text.split(/\\r?\\n/);if(offset>0)lines=lines.slice(1);
      const bySequence=new Map();
      for(const line of lines) {
        if(!line||line.length>4096)continue;
        try {
          const e=JSON.parse(line);
          if(!e||typeof e!=='object'||e.projectId!==run.projectId||e.runId!==run.runId||e.attemptId!==run.attemptId||!Number.isSafeInteger(e.sequence)||e.sequence<1)continue;
          const clean=value=>typeof value==='string'?value.replace(/[\\u0000-\\u001f\\u007f-\\u009f]/g,' ').replace(/\\s+/g,' ').trim():'';
          bySequence.set(e.sequence,{runId:run.runId,sequence:e.sequence,type:clean(e.type).slice(0,40),status:clean(e.status).slice(0,40),phase:e.phase==null?null:clean(e.phase).slice(0,100),at:clean(e.at).slice(0,40)});
        }catch{}
      }
      const all=Array.from(bySequence.values()).sort((a,b)=>a.sequence-b.sequence);
      snapshot.eventsTruncated=readTruncated||all.length>100;
      let selected=all;
      if(all.length>100) {
        const terminalStatuses=['finished','failed','waiting_user','waiting_material','stopped','interrupted','cancelled'];
        const terminal=all.slice().reverse().find(e=>terminalStatuses.includes(e.status)||e.type==='done'||e.type==='error');
        const recent=all.filter(e=>!terminal||e.sequence!==terminal.sequence).slice(-(terminal?99:100));
        selected=(terminal?[...recent,terminal]:recent).sort((a,b)=>a.sequence-b.sequence);
      }
      snapshot.events=selected;
      if(selected.length){snapshot.earliestSequence=selected[0].sequence;snapshot.latestSequence=selected[selected.length-1].sequence;}
    }
    return snapshot;
  }

`;
  if (!source.includes(SNAPSHOT_MARKER)) {
    const oldSnapshotMarker=OLD_SNAPSHOT_MARKERS.find(marker=>source.includes(marker));
    if(oldSnapshotMarker) {
      const snapshotStart=source.indexOf('  function runSnapshot(rootPath) {');
      const backupStart=source.indexOf(summaryAnchor,snapshotStart);
      if(snapshotStart<0||backupStart<0)throw new Error('task-lifecycle-v51: anchor missing (legacy runSnapshot helper)');
      source=source.slice(0,snapshotStart)+snapshotFn+`  ${SNAPSHOT_MARKER}\n`+source.slice(backupStart);
    } else {
      source=replaceOnce(source,summaryAnchor,snapshotFn+`  ${SNAPSHOT_MARKER}\n`+summaryAnchor,'runSnapshot helper');
    }
  }
  const dispatchAnchor = "    if(action==='projectBackup')return backupProject(p.path,p.preferences);";
  source = addAfter(source, '/* averis-task-lifecycle-v51-snapshot-dispatch-v1 */', dispatchAnchor,
    "\n    if(action==='runSnapshot')return runSnapshot(p.path); /* averis-task-lifecycle-v51-snapshot-dispatch-v1 */",
    'runSnapshot dispatch');
  if (!source.includes(WORKBENCH_STATUS_LABEL_MARKER)) {
    const summaryLabelsAnchor = "    const labels={running:'运行中',waiting_user:'待队员确认',failed:'失败',stopped:'已停止',interrupted:'已中断',finished:'执行结束·待核查'};";
    if (source.includes(summaryLabelsAnchor)) {
      source = replaceOnce(source, summaryLabelsAnchor,
        "    const labels={running:'运行中',waiting_user:'待队员确认',waiting_material:'待补充材料',failed:'失败',stopped:'已停止',interrupted:'已中断',finished:'执行结束·待核查'}; " + WORKBENCH_STATUS_LABEL_MARKER,
        'workbench project summary status label');
    } else if (!source.includes("waiting_material:'待补充材料'")) {
      throw new Error('task-lifecycle-v51: anchor missing (workbench project summary status label)');
    }
    if (!source.includes(WORKBENCH_STATUS_LABEL_MARKER)) source = source.replace("waiting_material:'待补充材料'", `waiting_material:'待补充材料' /* ${WORKBENCH_STATUS_LABEL_MARKER.slice(3, -3).trim()} */`);
  }
  return source;
}

function patchRunner(source) {
  const beginRunAnchor = "    const wbRun = wb.beginRun(workDir,apiConfig?.model || '',isDiscussion?'discussion':isModify?'revision':'continue',apiConfig?.clientRunId);";
  const beginRunMarker = '/* averis-task-lifecycle-v51-run-begin-call-v1 */';
  if (!source.includes(beginRunMarker)) {
    source = replaceOnce(source, beginRunAnchor,
      "    const wbRun = wb.beginRun(workDir,apiConfig?.model || '',isDiscussion?'discussion':isModify?'revision':'continue',apiConfig?.clientRunId,{dataSource:apiConfig?.dataSource,taskMode:apiConfig?.taskMode}); " + beginRunMarker,
      'runner workbench metadata');
  }
  const streamStateAnchor = '    let _seq = 0, _blkSeq = 0, _lastToolUseId = null, _blockClosed = false, _streamedTurn = false;';
  const trackerDeclaration = 'const _needsDataTracker = ';
  if (!source.includes(RUNNER_INSTANCE_MARKER)) {
    const declarationStart = source.indexOf(trackerDeclaration);
    if (declarationStart >= 0) {
      const nextDeclaration = source.indexOf('    const _texAutoInstalled', declarationStart);
      if (nextDeclaration < 0) throw new Error('task-lifecycle-v51: anchor missing (needs-data tracker boundary)');
      source = source.slice(0, declarationStart) + `const _needsDataTracker = ${injectFunction(createNeedsDataTracker)}(); ${RUNNER_INSTANCE_MARKER}\n` + source.slice(nextDeclaration);
    } else {
      source = addAfter(source, RUNNER_MARKER, streamStateAnchor,
        `\n    ${RUNNER_MARKER}\n    const _needsDataTracker = ${injectFunction(createNeedsDataTracker)}(); ${RUNNER_INSTANCE_MARKER}`,
        'runner needs-data tracker');
    }
  }
  const oldTurn = "        if (event.type === 'message_start') _needsDataTracker.startAssistantTurn(); /* averis-task-lifecycle-v51-stream-turn-v1 */";
  if (source.includes(oldTurn) && !source.includes(RUNNER_STREAM_TURN_MARKER)) source = source.replace(oldTurn,
    "        if (event.type === 'message_start' && typeof _needsDataTracker !== 'undefined') _needsDataTracker.startAssistantTurn(); " + RUNNER_STREAM_TURN_MARKER);
  source = addAfter(source, RUNNER_STREAM_TURN_MARKER,
    '        const event = msg.event;',
    `\n        if (event.type === 'message_start' && typeof _needsDataTracker !== 'undefined') _needsDataTracker.startAssistantTurn(); ${RUNNER_STREAM_TURN_MARKER}`,
    'assistant stream turn reset');
  const oldStreamAppends = [
    "            _needsDataTracker.appendStreamText(cur && cur.type, event.delta.text); /* averis-task-lifecycle-v51-stream-text-v1 */",
    "            _needsDataTracker.appendStreamText(_blkByIndex.get(idx)?.type, event.delta.text); /* averis-task-lifecycle-v51-stream-text-v2 */",
    "            _needsDataTracker.appendStreamText(_blkByIndex.get(idx)?.type, event.delta.text); /* averis-task-lifecycle-v51-stream-text-v3 */",
  ];
  for (const oldStreamAppend of oldStreamAppends) {
    if (source.includes(oldStreamAppend)) source = source.replace(oldStreamAppend,
      `            if (typeof _needsDataTracker !== 'undefined') _needsDataTracker.appendStreamText(_blkByIndex.get(idx)?.type, event.delta.text); ${RUNNER_STREAM_TEXT_MARKER}`);
  }
  const streamTextSendAnchor = "            send('stream_text', { content: event.delta.text, index: idx, deltaType: 'text' });";
  if (!source.includes(RUNNER_STREAM_TEXT_MARKER)) {
    source = replaceOnce(source, streamTextSendAnchor,
      `            if (typeof _needsDataTracker !== 'undefined') _needsDataTracker.appendStreamText(_blkByIndex.get(idx)?.type, event.delta.text); ${RUNNER_STREAM_TEXT_MARKER}\n${streamTextSendAnchor}`,
      'visible text stream collection');
  }
  const batchedAnchor = '        const wasStreamed = _streamedTurn;';
  const oldBatchReset = "        if (!wasStreamed) _needsDataTracker.startAssistantTurn(); /* averis-task-lifecycle-v51-batched-reset-v1 */";
  if (source.includes(oldBatchReset) && !source.includes(RUNNER_BATCH_RESET_MARKER)) source = source.replace(oldBatchReset,
    `        if (!wasStreamed && typeof _needsDataTracker !== 'undefined') _needsDataTracker.startAssistantTurn(); ${RUNNER_BATCH_RESET_MARKER}`);
  source = addAfter(source, RUNNER_BATCH_RESET_MARKER, batchedAnchor,
    `\n        if (!wasStreamed && typeof _needsDataTracker !== 'undefined') _needsDataTracker.startAssistantTurn(); ${RUNNER_BATCH_RESET_MARKER}`,
    'batched assistant turn reset');
  const textBlockAnchor = "          if (block.type === 'text' && block.text) {";
  const oldBatchText = "            if (!wasStreamed) _needsDataTracker.appendBatchedText(block); /* averis-task-lifecycle-v51-batched-text-v1 */";
  if (source.includes(oldBatchText) && !source.includes(RUNNER_BATCH_TEXT_MARKER)) source = source.replace(oldBatchText,
    `            if (!wasStreamed && typeof _needsDataTracker !== 'undefined') _needsDataTracker.appendBatchedText(block); ${RUNNER_BATCH_TEXT_MARKER}`);
  source = addAfter(source, RUNNER_BATCH_TEXT_MARKER, textBlockAnchor,
    `\n            if (!wasStreamed && typeof _needsDataTracker !== 'undefined') _needsDataTracker.appendBatchedText(block); ${RUNNER_BATCH_TEXT_MARKER}`,
    'batched visible text collection');
  const finalResultAnchor = '        // 假完成检测：先检查论文/求解基础产物，再对新任务运行真实完成前证据门。';
  const oldFinalResult = "        const needsMaterialItems = _needsDataTracker.parseFinal(); /* averis-task-lifecycle-v51-final-result-v1 */";
  const finalResultMarker = '/* averis-task-lifecycle-v51-final-result-v2 */';
  if (source.includes(oldFinalResult) && !source.includes(finalResultMarker)) {
    source = replaceOnce(source, oldFinalResult,
      "        const needsMaterialItems = typeof _needsDataTracker === 'undefined' ? null : _needsDataTracker.parseFinal(); " + finalResultMarker,
      'runner tracker compatibility guard');
  } else if (!source.includes(finalResultMarker)) {
    source = replaceOnce(source, finalResultAnchor,
      finalResultAnchor + '\n' + "        const needsMaterialItems = typeof _needsDataTracker === 'undefined' ? null : _needsDataTracker.parseFinal(); " + finalResultMarker,
      'final result marker scan');
  } else {
    const squashed = finalResultAnchor + '        const needsMaterialItems =';
    if (source.includes(squashed)) source = source.replace(squashed, finalResultAnchor + '\n        const needsMaterialItems =');
  }
  const squashedFinalResult = finalResultAnchor + '        const needsMaterialItems =';
  if (source.includes(squashedFinalResult)) source = source.replace(squashedFinalResult, finalResultAnchor + '\n        const needsMaterialItems =');

  const terminalAnchor = '        finish(!contractBlocked);';
  const oldWaitingMarkers = [
    '/* averis-task-lifecycle-v51-waiting-material-v1 */',
    '/* averis-task-lifecycle-v51-waiting-material-v2 */',
    '/* averis-task-lifecycle-v51-waiting-material-v3 */',
    '/* averis-task-lifecycle-v51-waiting-material-v4 */',
    '/* averis-task-lifecycle-v51-waiting-material-v5 */',
    '/* averis-task-lifecycle-v51-waiting-material-v6 */',
    '/* averis-task-lifecycle-v51-waiting-material-v7 */',
  ];
  if (!source.includes(RUNNER_WAITING_MARKER)) {
    if (source.includes('        const waitingForMaterial =') && source.includes('        const terminalCompletionStatus =')) {
      if (!source.includes('        const needsDataItems = Array.isArray(needsMaterialItems)')) {
        source = replaceOnce(source, '        const blockedReason =',
          '        const needsDataItems = Array.isArray(needsMaterialItems) ? needsMaterialItems.slice(0, 20) : [];\n        const blockedReason =',
          'runner requested material declaration');
      }
      const blockedReasonAnchor = "          reviewSummary.length ? '仍需人工复核：' + reviewSummary.join('、') : '',";
      if (!source.includes("needsDataItems.length ? 'Agent 请求补充材料：'")) {
        source = replaceOnce(source, blockedReasonAnchor,
          blockedReasonAnchor + "\n          needsDataItems.length ? 'Agent 请求补充材料：' + needsDataItems.join('、') : '',",
          'runner requested material reason');
      }
      const waitingDeclarationStart = source.indexOf('        const waitingForMaterial =');
      const terminalStatusStart = source.indexOf('        const terminalCompletionStatus =', waitingDeclarationStart);
      if (waitingDeclarationStart < 0 || terminalStatusStart <= waitingDeclarationStart) throw new Error('task-lifecycle-v51: anchor missing (material status declaration)');
      source = source.slice(0, waitingDeclarationStart)
        + `        const waitingForMaterial = (contractBlocked && missingUserInputs.length > 0 && capabilityGaps.length === 0 && qualityStatus !== 'FAIL' && !preFinishBaseIncomplete)
          || (!contractBlocked && !isModify && !isDiscussion && needsDataItems.length > 0);\n`
        + source.slice(terminalStatusStart);

      const missingItemsStart = source.indexOf('        const missingMaterialItems =');
      const finishStart = source.indexOf('        finish(!contractBlocked', missingItemsStart);
      if (missingItemsStart < 0 || finishStart <= missingItemsStart) throw new Error('task-lifecycle-v51: anchor missing (missing material report)');
      source = source.slice(0, missingItemsStart)
        + `        const missingMaterialItems = needsDataItems.concat(
          missingUserInputs.flatMap(item => (Array.isArray(item.requirements) ? item.requirements : [])
            .map(requirement => [
              item.questions?.join('、') || '',
              requirement.description || '',
              requirement.source || '',
            ].filter(Boolean).join(' · '))),
        );\n`
        + source.slice(finishStart);

      const oldTerminalCondition = '        if (contractBlocked) {\n          if (ctx.workspace) {\n            if (waitingForMaterial)';
      if (source.includes(oldTerminalCondition)) {
        source = replaceOnce(source, oldTerminalCondition,
          '        if (contractBlocked || waitingForMaterial) {\n          if (ctx.workspace) {\n            if (waitingForMaterial)',
          'runner material terminal condition');
      }
      const waitingBranch = `        if ((typeof isModify === 'undefined' || !isModify) && (typeof isDiscussion === 'undefined' || !isDiscussion) && !contractBlocked && (typeof completionStatus === 'undefined' || completionStatus !== 'TEAM_REVIEW_PENDING') && typeof needsMaterialItems !== 'undefined' && Array.isArray(needsMaterialItems) && needsMaterialItems.length) {
          const missingItems = needsMaterialItems.slice(0, 20);
          const metadata = { ...usageRecord, completionStatus: 'NEEDS_MATERIAL', missingItems };
          if (ctx.workspace) {
            try { ctx.workspace.markTaskStopped(projectPath, 'waiting_material'); } catch {}
            try { ctx.workspace.writeWsState(projectPath, { completionStatus: 'NEEDS_MATERIAL', missingItems }, isModify ? 'modify' : 'solve'); } catch {}
          }
          if (taskLogId && ctx.db != null) {
            try { ctx.db.prepare("UPDATE task_logs SET status = 'waiting_material', finished_at = datetime('now'), duration_ms = ?, input_tokens = ?, output_tokens = ?, metadata = ? WHERE id = ?").run(durationMs, inputTokens, outputTokens, JSON.stringify(metadata), taskLogId); } catch {}
          }
          closeOpenBlocks('done');
          send('state', { status: 'waiting_material', completionStatus: 'NEEDS_MATERIAL', missingItems });
          finish(true);
          return;
        }
        ${RUNNER_WAITING_MARKER}\n`;
      source = replaceOnce(source, '        finish(!contractBlocked,', waitingBranch + '        finish(!contractBlocked,',
        'waiting material before terminal finish');
      return source;
    }
    const oldMarker = oldWaitingMarkers.find(marker => source.includes(marker));
    if (oldMarker) {
      const markerIndex = source.indexOf(oldMarker);
      const prefix = source.slice(0, markerIndex);
      const branchRegex = /if\s*\([^\r\n]*needsMaterialItems[^\r\n]*\)\s*\{/g;
      let branchMatch, branchStart = -1;
      while ((branchMatch = branchRegex.exec(prefix))) branchStart = branchMatch.index;
      const lineStart = branchStart >= 0 ? source.lastIndexOf('\n', branchStart) + 1 : -1;
      const markerLineEnd = source.indexOf('\n', markerIndex);
      if (branchStart < 0 || lineStart < 0 || markerLineEnd < 0) throw new Error('task-lifecycle-v51: anchor missing (legacy waiting-material branch)');
      source = source.slice(0, lineStart) + source.slice(markerLineEnd + 1);
    }
    const waitingBlock = `        if ((typeof isModify === 'undefined' || !isModify) && (typeof isDiscussion === 'undefined' || !isDiscussion) && !contractBlocked && (typeof completionStatus === 'undefined' || completionStatus !== 'TEAM_REVIEW_PENDING') && typeof needsMaterialItems !== 'undefined' && Array.isArray(needsMaterialItems) && needsMaterialItems.length) {\n          const missingItems = needsMaterialItems.slice(0,20);\n          const metadata = { ...usageRecord, completionStatus: 'NEEDS_MATERIAL', missingItems };\n          if (ctx.workspace) {\n            try { ctx.workspace.markTaskStopped(projectPath, 'waiting_material'); } catch {}\n            try { ctx.workspace.writeWsState(projectPath, { completionStatus: 'NEEDS_MATERIAL', missingItems }, isModify ? 'modify' : 'solve'); } catch {}\n          }\n          if (taskLogId && ctx.db != null) {\n            try { ctx.db.prepare(\"UPDATE task_logs SET status = 'waiting_material', finished_at = datetime('now'), duration_ms = ?, input_tokens = ?, output_tokens = ?, metadata = ? WHERE id = ?\").run(durationMs, inputTokens, outputTokens, JSON.stringify(metadata), taskLogId); } catch {}\n          }\n          closeOpenBlocks('done');\n          send('state', { status: 'waiting_material', completionStatus: 'NEEDS_MATERIAL', missingItems });\n          finish(true);\n          return;\n        }\n        ${RUNNER_WAITING_MARKER}\n`;
    const finishAnchor = source.includes('        finish(!contractBlocked,') ? '        finish(!contractBlocked,' : terminalAnchor;
    source = replaceOnce(source, finishAnchor, waitingBlock + finishAnchor,
      'waiting material before terminal finish');
  }
  return source;
}

function patchNetworkPolicyIpc(source) {
  const anchor = "  ipcMain.handle('db-get-settings', async () => {\n    try { return { success: true, settings: dbModule.getAllSettings() }; }\n    catch (err) { return { success: false, error: err.message }; }\n  });";
  return addAfter(source, NETWORK_POLICY_IPC_MARKER, anchor,
    `\n\n  ipcMain.handle('get-agent-network-policy', async () => {\n    try {\n      const raw = dbModule.getSetting('aiNetwork', '1');\n      const enabled = raw === true || raw === 1 || raw === '1';\n      return { success: true, enabled };\n    } catch (_) {\n      return { success: false, enabled: false };\n    }\n  }); ${NETWORK_POLICY_IPC_MARKER}`,
    'agent network policy IPC');
}

function patchNetworkPolicyPreload(source) {
  const anchor = "  dbGetSettings: () => ipcRenderer.invoke('db-get-settings'),";
  return addAfter(source, NETWORK_POLICY_PRELOAD_MARKER, anchor,
    `\n  getAgentNetworkPolicy: () => ipcRenderer.invoke('get-agent-network-policy'), ${NETWORK_POLICY_PRELOAD_MARKER}`,
    'agent network policy preload API');
}

function patchTaskStatus(source) {
  if (source.includes(TASK_STATUS_MARKER)) return source;
  const terminalAnchor = "const TERMINAL = new Set(['completed', 'failed', 'interrupted', 'cancelled', 'waiting_user']);";
  source = replaceOnce(source, terminalAnchor,
    "const TERMINAL = new Set(['completed', 'failed', 'interrupted', 'cancelled', 'waiting_user', 'waiting_material']); " + TASK_STATUS_MARKER,
    'terminal waiting-material status');
  const reviewAnchor = "  if(raw==='waiting_user'||metadata.completionStatus==='TEAM_REVIEW_PENDING')key='waiting_user';";
  source = replaceOnce(source, reviewAnchor,
    reviewAnchor + "\n  else if(raw==='waiting_material'||metadata.completionStatus==='NEEDS_MATERIAL')key='waiting_material';",
    'waiting-material normalization distinct from team review');
  const labelAnchor = "    waiting_user:'待队员确认',";
  source = replaceOnce(source, labelAnchor,
    labelAnchor + "\n    waiting_material:'待补充材料',",
    'waiting-material label');
  const statsAnchor = '    pending: 0,';
  source = replaceOnce(source, statsAnchor,
    statsAnchor + '\n    waiting_material: 0,',
    'waiting-material stats counter');
  return source;
}

function install(KERNEL) {
  if (!KERNEL) throw new TypeError('task-lifecycle-v51: KERNEL path required');
  const base = path.resolve(KERNEL);
  patchFile(path.join(base, 'src/services/task/index.js'), patchTaskService);
  patchFile(path.join(base, 'src/ipc/task.js'), patchIpc);
  patchFile(path.join(base, 'src/services/workbench-service.js'), patchWorkbench);
  patchFile(path.join(base, 'src/services/task/runner.js'), patchRunner);
  patchFile(path.join(base, 'src/ipc/settings.js'), patchNetworkPolicyIpc);
  patchFile(path.join(base, 'preload.js'), patchNetworkPolicyPreload);
  patchFile(path.join(base, 'src/core/task-status.js'), patchTaskStatus);
  return { success: true, version: 1 };
}

module.exports = {
  install,
  normalizeTaskOptions,
  createLaunchDeduper,
  createNeedsDataTracker,
};
