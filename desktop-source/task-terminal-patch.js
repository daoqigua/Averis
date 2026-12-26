'use strict';
// Reproducible terminal-state repairs. These patches never migrate historical tasks.
function patchTaskContract(source) {
  source = source.replace(/\r\n/g, '\n');
  if (source.includes('/* averis-task-contract-v1 */')) return source;
  const anchor = '  if (!isDiscussion && !isModify && ctx.workspace) {';
  if (!source.includes(anchor)) throw new Error('任务契约补丁锚点缺失');
  const block = `  /* averis-task-contract-v1 */
  // New solves opt into the evidence contract. Existing task.json and workspaces
  // with prior outputs are historical and must keep their original semantics.
  if (!isDiscussion && !isModify && !priorWork) {
    const taskFile = path.join(workDir, 'task.json');
    if (!fs.existsSync(taskFile)) {
      try {
        fs.writeFileSync(taskFile, JSON.stringify({
          generalCapabilityContractVersion: 1,
          semanticsContractEnabled: false,
        }, null, 2) + '\\n', 'utf8');
      } catch (e) {
        return { success: false, error: '任务质量契约初始化失败，未启动模型：' + e.message };
      }
    }
  }

`;
  return source.replace(anchor, block + anchor);
}

function patchRunnerTerminal(source) {
  source = source.replace(/\r\n/g, '\n');
  if (source.includes('/* averis-runner-terminal-v2 */')) return source;
  function replace(oldText, newText) {
    if (!source.includes(oldText)) throw new Error('终态补丁锚点缺失：' + oldText.slice(0, 80));
    source = source.replace(oldText, newText);
  }
  function replaceIfPresent(oldText, newText) {
    if (source.includes(oldText)) source = source.replace(oldText, newText);
  }
  const stateAnchor = `    let _modifyDidWork = false; // 修改模式：本轮会话是否真正改过文件/跑过脚本（Edit/Write/run_python）`;
  replace(stateAnchor, stateAnchor + `\n    const _modifyPendingAttempts = new Map(); // 按 tool_use_id 跟踪并行工具，避免后一个只读结果覆盖前一个写入`);
  const mutation = `isModify && (block.name === 'Edit' || block.name === 'Write' || block.name === 'MultiEdit' || block.name === 'NotebookEdit' || (block.name === 'Bash' && /python|\\bpy\\b/i.test(command)))`;
  const oldPatchedInvocation = `            /* averis-runner-terminal-v1 */
            _modifyLastAttempt = false;
            if (${mutation}) {
              _modifyLastAttempt = true;
            }`;
  const invocation = `            /* averis-runner-terminal-v2 */
            _modifyPendingAttempts.set(block.id || '', ${mutation});`;
  if (source.includes(oldPatchedInvocation)) replace(oldPatchedInvocation, invocation);
  else replace(`            if (${mutation}) {
              _modifyDidWork = true;
            }`, invocation);
  const oldPatchedResult = `            const isError = block.is_error || false;
            // A tool invocation is not evidence of work. Only a successful result
            // closes the pending mutation/generation attempt.
            if (isModify && !isError && _modifyLastAttempt) _modifyDidWork = true;
            _modifyLastAttempt = false;
            activeTool = null;`;
  const result = `            const isError = block.is_error || false;
            // A tool invocation is not evidence of work. Only its own successful
            // result closes the pending mutation/generation attempt.
            const attemptId = block.tool_use_id || '';
            if (isModify && !isError && _modifyPendingAttempts.get(attemptId)) _modifyDidWork = true;
            _modifyPendingAttempts.delete(attemptId);
            activeTool = null;`;
  if (source.includes(oldPatchedResult)) replace(oldPatchedResult, result);
  else replace(`            const isError = block.is_error || false;
            activeTool = null;`, result);
  replaceIfPresent(`        const contractBlocked = Boolean(preFinishBaseIncomplete)
          || (contractEnforced && (
            !capabilityReport
            || !capabilityReport.completionEligible
            || qualityStatus === 'FAIL'
            || !finalPostRunOk
          ));`, `        const contractBlocked = Boolean(preFinishBaseIncomplete)
          || !finalPostRunOk
          || (contractEnforced && (
            !capabilityReport
            || !capabilityReport.completionEligible
            || qualityStatus === 'FAIL'
          ));`);
  replaceIfPresent(`          contractEnforced && !finalPostRunOk ? '正式收尾验证未成功执行' : '',`, `          !finalPostRunOk ? '正式收尾验证未成功执行' : '',`);
  replaceIfPresent(`          const manifest = buildArtifactManifest(workDir, {
            taskId: taskLogId || '', model: apiConfig?.model || '',`, `          const manifest = buildArtifactManifest(workDir, {
            status: contractBlocked ? 'blocked' : 'completed',
            executionStatus: contractBlocked ? 'blocked' : 'completed',
            taskId: taskLogId || '', model: apiConfig?.model || '',`);
  return source;
}

function patchRunnerAutoAbort(source) {
  source = source.replace(/\r\n/g, '\n');
  if (source.includes('/* averis-runner-auto-abort-v1 */')) return source;
  function replace(oldText, newText) {
    if (!source.includes(oldText)) throw new Error('自动中止终态补丁锚点缺失：' + oldText.slice(0, 80));
    source = source.replace(oldText, newText);
  }
  replace(`    let _autoAbort = false; // 自动中止（超时/无响应）≠ 用户主动终止，标记以区分状态归属`,
    `    let _autoAbort = false; // 自动中止（超时/无响应）≠ 用户主动终止，标记以区分状态归属
    let _autoAbortReason = '';`);
  replace(`        closeOpenBlocks('timeout', \`超过 \${cfg.totalTimeoutMs / 60000} 分钟自动中止\`);
        _autoAbort = true;`,
    `        closeOpenBlocks('timeout', \`超过 \${cfg.totalTimeoutMs / 60000} 分钟自动中止\`);
        _autoAbort = true;
        _autoAbortReason = \`超过 \${cfg.totalTimeoutMs / 60000} 分钟自动中止\`;`);
  replace(`          closeOpenBlocks('timeout', \`工具 \${activeTool.name || '未知'} 运行超时，自动中止\`);
          _autoAbort = true;`,
    `          closeOpenBlocks('timeout', \`工具 \${activeTool.name || '未知'} 运行超时，自动中止\`);
          _autoAbort = true;
          _autoAbortReason = \`工具 \${activeTool.name || '未知'} 运行超时，自动中止\`;`);
  replace(`        closeOpenBlocks('timeout', \`选中的模型 \${apiConfig?.model || ''} 已超过 \${cfg.stuckTimeoutMs / 60000} 分钟无响应（可能已卡住）\`);
        _autoAbort = true;`,
    `        closeOpenBlocks('timeout', \`选中的模型 \${apiConfig?.model || ''} 已超过 \${cfg.stuckTimeoutMs / 60000} 分钟无响应（可能已卡住）\`);
        _autoAbort = true;
        _autoAbortReason = \`选中的模型 \${apiConfig?.model || ''} 已超过 \${cfg.stuckTimeoutMs / 60000} 分钟无响应，建议切换模型或稍后重试\`;`);
  const recordBlock = reason => `      /* averis-runner-auto-abort-v1 */
      if (_autoAbort) {
        const autoAbortMessage = _autoAbortReason || ${reason};
        try { if (ctx.workspace) ctx.workspace.markTaskError(projectPath, { message: autoAbortMessage }); } catch {}
        if (taskLogId && ctx.db) {
          try { ctx.db.prepare("UPDATE task_logs SET status = ?, finished_at = datetime('now'), error_msg = ? WHERE id = ?").run('error', autoAbortMessage, taskLogId); } catch {}
        }
        settleBilling(null);
        if (!isDiscussion) try {
          const manifest = buildArtifactManifest(workDir, {
            status: 'blocked', executionStatus: 'blocked',
            taskId: taskLogId || '', model: apiConfig?.model || '', error: autoAbortMessage,
          });
          writeArtifactManifest(workDir, manifest);
        } catch {}
        closeOpenBlocks('error', autoAbortMessage);
        send('error', { message: autoAbortMessage, fatal: true, completionStatus: 'INCOMPLETE', executionStatus: 'blocked' });
        send('state', { status: 'error', error: autoAbortMessage });
        return;
      }
`;
  replace(`          if (_ac?.signal?.aborted) {
            try { require('../../core/logger').log('[Task] 用户主动终止(结果消息)`,
    `          if (_ac?.signal?.aborted) {
${recordBlock(`resultError || '任务因自动超时中止，未完成'`)}            try { require('../../core/logger').log('[Task] 用户主动终止(结果消息)`);
  replace(`    if (_ac?.signal.aborted) {
      try { require('../../core/logger').log('[Task] 用户主动终止 |`,
    `    if (_ac?.signal.aborted) {
${recordBlock(`'任务因自动超时中止，未完成'`)}      try { require('../../core/logger').log('[Task] 用户主动终止 |`);
  return source;
}

function patchArtifactManifest(source) {
  source = source.replace(/\r\n/g, '\n');
  if (source.includes('/* averis-artifact-status-v1 */')) return source;
  function replace(oldText, newText) {
    if (!source.includes(oldText)) throw new Error('产物清单补丁锚点缺失：' + oldText.slice(0, 80));
    source = source.replace(oldText, newText);
  }
  replace(`  if (p.startsWith('数据/')) return 'input';`, `  if (p.startsWith('数据/')) return /(^|\\/)result[^/]*\\.(xlsx|xls|csv)$/i.test(p) ? 'result' : 'input'; /* averis-artifact-status-v1 */`);
  replace(`    status: options.status || 'completed',
    executionStatus: options.status || 'completed',`, `    status: options.status || 'unknown',
    executionStatus: options.executionStatus || options.status || 'unknown',`);
  replace(`      execution: options.lifecycle?.executionStatus || options.status || 'UNKNOWN',`, `      execution: options.lifecycle?.executionStatus || options.executionStatus || options.status || 'UNKNOWN',`);
  replace(`      executionStatus: options.status || 'completed',`, `      executionStatus: options.executionStatus || options.status || 'unknown',`);
  return source;
}

module.exports = { patchTaskContract, patchRunnerTerminal, patchRunnerAutoAbort, patchArtifactManifest };
