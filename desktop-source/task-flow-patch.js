'use strict';
// Kept outside the generated kernel so incremental and --kernel builds retain the fix.
function patchTaskFlow(source) {
  if (source.includes('/* averis-task-language-v1 */')) return source;
  const start = source.indexOf("  let preBlocks = '', preloadedRules = '', taskPreferences = null, preferencePrompt = '';");
  const end = source.indexOf('  // 工作区 CLAUDE.md', start);
  if (start < 0 || end < 0) throw new Error('任务语言补丁锚点缺失，停止构建');
  const block = `  let preBlocks = '', preloadedRules = '', taskPreferences = null, preferencePrompt = '';
  /* averis-task-language-v1 */
  if (!isDiscussion) try {
    const currentSettings = ctx.db?.getAllSettings ? ctx.db.getAllSettings() : {};
    let writingLang = currentSettings.writingLang;
    // A legacy continuation keeps its own language unless this request explicitly overrides it.
    if (isModify) {
      const snapshotPath = path.join(workDir, '求解', 'task-preferences.json');
      try {
        const saved = JSON.parse(fs.readFileSync(snapshotPath, 'utf8'));
        if (saved.writingLang === 'en' || saved.writingLang === 'zh') writingLang = saved.writingLang;
      } catch (_) {}
    }
    if (userCfg.writingLang === 'en' || userCfg.writingLang === 'zh') writingLang = userCfg.writingLang;
    taskPreferences = normalizeTaskPreferences({ ...currentSettings, writingLang }, isSurvey ? {} : userCfg);
    preferencePrompt = buildPreferencePrompt(taskPreferences);
    writeTaskPreferenceSnapshot(workDir, taskPreferences);
    if (isModify) {
      promptWithContext += '\\n\\n' + preferencePrompt + '\\n论文语言不改变中文对话汇报；只改用户指定内容。';
    } else {
      const loaded = require('./resource-rules').loadTaskRules(workDir, {
        effort: effectiveEffort, writingLang: taskPreferences.writingLang, preferencePrompt,
      });
      preBlocks = loaded.preBlocks;
      preloadedRules = loaded.preloadedRules;
      try { require('../../core/logger').log('[Resources] manifest=' + loaded.diagnostics.manifestVersion + ' template=' + loaded.diagnostics.template + ' scheme=' + loaded.diagnostics.solveScheme + ' helper=' + loaded.diagnostics.pythonCommon.sha256); } catch (_) {}
    }
  } catch (e) {
    isRunning = false; abortController = null;
    if (ctx.setTaskState) ctx.setTaskState(false, null);
    return { success: false, error: e.message };
  }

`;
  source = source.slice(0, start) + block + source.slice(end);
  const anchor = '  if (!isModify && hasProject && taskPreferences) {';
  const surveyAnchor = '  if (!isSurvey && !isModify && hasProject && taskPreferences) {';
  if (source.includes(surveyAnchor)) return source.replace(surveyAnchor, '  if (!isSurvey && hasProject && taskPreferences) {');
  if (!source.includes(anchor)) throw new Error('任务偏好写入补丁锚点缺失');
  // The SDK also reads CLAUDE.md, so keep its language in agreement in both modes.
  return source.replace(anchor, '  if (hasProject && taskPreferences) {');
}
function patchTaskCancellation(source) {
  source = source.replace(/\r\n/g, '\n');
  if (source.includes('/* averis-task-cancellation-v1 */')) return source;
  function replace(oldText, newText) {
    if (!source.includes(oldText)) throw new Error('任务取消补丁锚点缺失：' + oldText.slice(0, 60));
    source = source.replace(oldText, newText);
  }
  replace('let isRunning = false;', 'let isRunning = false;\nlet _averisRunnerPending = null; /* averis-task-cancellation-v1 */');
  replace('return { isRunning, aborted:', 'return { isRunning, settling: !!_averisRunnerPending, aborted:');
  replace('  abortController = new AbortController();', '  abortController = new AbortController();\n  const _averisLaunchAbort = abortController;');
  const guard = "\n  if (_averisLaunchAbort.signal.aborted || abortController !== _averisLaunchAbort) return { success: false, error: '任务已停止' };";
  const launchStart = source.indexOf('async function launch(opts = {})');
  const sdkAnchor = '  const { query } = await getAgentSdk();';
  if (!source.slice(launchStart).includes(sdkAnchor)) throw new Error('任务SDK启动锚点缺失');
  source = source.slice(0, launchStart) + source.slice(launchStart).replace(sdkAnchor, sdkAnchor + guard);
  // Both native and OpenAI proxy paths cross asynchronous boundaries.
  const proxyAnchor = 'await apiProxy.start();';
  const proxyStart = source.indexOf('async function launch(opts = {})');
  const proxyEnd = source.indexOf("  const rawPrompt =", proxyStart);
  source = source.slice(0, proxyStart) + source.slice(proxyStart, proxyEnd).split(proxyAnchor).join(proxyAnchor + guard) + source.slice(proxyEnd);
  replace("  _mark('preRead');", "  _mark('preRead');" + guard);
  replace('  const _thisAbort = abortController;', '  const _thisAbort = abortController;\n  _averisRunnerPending = _thisAbort;');
  const runStart = source.indexOf('  run({ query, apiConfig,');
  const runEnd = source.indexOf('\n\n  return { success: true };', runStart);
  if (runStart < 0 || runEnd < 0) throw new Error('任务收尾补丁锚点缺失');
  const run = source.slice(runStart, runEnd);
  if (!run.endsWith('    });')) throw new Error('任务收尾结构已变化');
  source = source.slice(0, runStart) + run.slice(0, -7) + `    }).finally(() => {
      if (_averisRunnerPending === _thisAbort) _averisRunnerPending = null;
    });` + source.slice(runEnd);
  return source;
}
function patchTaskResume(source) {
  source = source.replace(/\r\n/g, '\n');
  if (source.includes('/* averis-task-resume-v1 */')) return source;
  const start = source.indexOf('  // 新任务启动时清除旧会话ID');
  const end = source.indexOf("  _mark('beforeSdk');", start);
  if (start < 0 || end < 0) throw new Error('任务续接补丁锚点缺失');
  // New tasks already have fresh workspaces. Never erase a global pointer's
  // session here: it can name a different project or a resumable solve.
  return source.slice(0, start) + '  // 新任务启动时清除旧会话ID：已取消；新工作区天然隔离，保留原目录续接标识。\n  /* averis-task-resume-v1 */\n\n' + source.slice(end);
}
module.exports = { patchTaskFlow, patchTaskCancellation, patchTaskResume };
