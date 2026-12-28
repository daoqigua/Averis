/* SPDX-License-Identifier: AGPL-3.0-only */
/* Local, bounded preflight adapter. Never probes providers until local blockers pass. */
(function (root) {
  'use strict';

  async function run({ api, path, source = 'agent', fileCount = 0, expectedFiles = [], hiddenFiles = [], requireProblem = false, model = '', teamReviewCleared = false, envCheck = true, projectType = 'math', taskMode = 'solve' }) {
    const checks = [], warnings = [], blockers = [];
    const add = (target, label, status, detail) => target.push({ label, status, detail });
    if (!api?.averisWorkbench) throw Error('本机项目工作台接口不可用');

    let connectionResult = null;
    let snapshot = null;
    let environment = null;
    try {
      connectionResult = await api.averisWorkbench('connectionLoad');
    } catch (e) {
      add(blockers, '模型连接', 'error', '读取安全连接失败：' + (e.message || '未知错误'));
    }
    const connection = connectionResult?.connection || null;
    if (!connection?.hasKey) {
      add(blockers, '模型连接', 'error', '请先在设置中完成真实连接测试并安全保存模型连接。');
    } else {
      add(checks, '模型连接', 'ok', '已找到安全保存的 ' + (connection.apiModel || '模型') + ' 配置；任务启动时仍由内核校验连接版本。');
    }

    try {
      snapshot = await api.averisWorkbench('projectRead', { path, expectedFiles, historyLimit:0 });
    } catch (e) {
      add(blockers, '项目快照', 'error', '读取本机项目失败：' + (e.message || '未知错误'));
    }
    if (!snapshot?.success) {
      add(blockers, '项目快照', 'error', snapshot?.error || '内核未返回有效项目快照。');
    } else {
      const files = Array.isArray(snapshot.files) ? snapshot.files : [];
      const normalized = value => String(value || '').replace(/\\/g, '/').toLocaleLowerCase();
      const hidden = new Set((Array.isArray(hiddenFiles) ? hiddenFiles : []).map(normalized));
      const imported = files.filter(f => f && typeof f.relative === 'string' && /^(题目|数据)\//.test(f.relative) && !hidden.has(normalized(f.relative)));
      const empty = imported.filter(f => !f.scaffold && Number(f.size) === 0);
      const missingExpected = (Array.isArray(expectedFiles) ? expectedFiles : []).filter(file => {
        const name = String(file?.name || '').trim();
        if (!name) return true;
        const folder = file.kind === 'data' ? '数据' : '题目';
        const relative = normalized(file.relative || folder + '/' + name);
        return !imported.some(item => normalized(item.relative) === relative);
      });
      const hasProblem = imported.some(file => file.relative.startsWith('题目/') && !file.scaffold && Number(file.size) > 0);
      if (empty.length) {
        add(blockers, '附件可读性', 'error', '发现空附件：' + empty.slice(0, 5).map(f => f.relative).join('、') + '。请在“题目与资料”对应分区添加同名非空文件，确认替换后重新审核。');
      } else if (missingExpected.length) {
        add(blockers, '附件导入', 'error', '本轮选择的文件未全部出现在项目快照中：' + missingExpected.map(file => file.name).join('、') + '。项目仍保留，请补齐后重新审核。');
      } else if (fileCount > imported.length) {
        add(blockers, '附件导入', 'error', '本轮选择的附件没有全部出现在项目快照中；项目仍保留，请重新导入。');
      } else if (requireProblem && !hasProblem) {
        add(blockers, '题目材料', 'error', '本轮没有题目正文或可读取的题目文件。请补充题目材料后再运行。');
      } else {
        add(checks, '项目和附件', 'ok', `${files.length} 个项目文件可见，项目快照及附件导入检查通过。`);
      }
      if (snapshot.truncated) add(warnings, '项目文件扫描', 'warning', '文件扫描达到上限；Agent 仍可按项目路径读取，但请在成果检查器复核文件清单。');
      const run = snapshot.run || snapshot.snapshot?.run || null;
      const status = String(run?.status || '').toLowerCase();
      if (status === 'starting' || status === 'running') {
        add(blockers, '已有任务', 'error', '此项目已有任务正在启动或运行。请查看当前任务状态，确认结束后再提交。');
      } else if ((status === 'waiting_user' || run?.completionStatus === 'TEAM_REVIEW_PENDING') && !teamReviewCleared) {
        add(blockers, '已有任务', 'error', '当前任务正在等待团队确认。请先完成材料确认，再继续提交。');
      }
    }

    const skipMathRuntime = projectType === 'survey' || taskMode === 'discussion';
    if (skipMathRuntime) {
      add(checks, '本地运行环境', 'ok', projectType === 'survey' ? '正大杯按调查阶段推进，不要求数学建模运行环境。' : '只读讨论不会启动本地求解器。');
    } else if (envCheck === false) {
      add(checks, '本地运行环境', 'ok', '本项目已关闭可选环境自检。');
    } else if (typeof api.checkEnvironment === 'function') {
      try {
        environment = await api.checkEnvironment();
        const results = environment?.results || {};
        if (environment?.success === false && environment?.error) {
          add(warnings, '本地运行环境', 'warning', environment.error);
        } else {
          // Python input extraction, the bundled solver executable, and its shell are
          // needed to run; LaTeX/Pandoc are output-specific and remain actionable warnings.
          if (results.python?.ok === false) add(blockers, 'Python 运行环境', 'error', results.python.version || '必要的 Python 输入读取环境未就绪；请在设置中修复后重试。');
          else if (results.python?.ok === true) add(checks, 'Python 运行环境', 'ok', results.python.version || '输入读取环境已就绪。');
          else add(warnings, 'Python 运行环境', 'warning', '当前桌面壳未能明确检查 Python；实际运行仍由内核校验。');

          const solver = environment.solverExecutableProbe;
          if (solver && typeof solver === 'object') {
            const executableReady = Array.isArray(solver.candidateStatuses) && solver.candidateStatuses.some(item => item?.status === 'ok');
            if (!executableReady) add(blockers, 'Agent 求解器', 'error', '没有找到可用的 Agent 求解器可执行文件；请修复应用文件后重新审核。');
            else if (solver.hasShell === false) add(blockers, '命令行环境', 'error', '缺少 Bash 或 PowerShell 7，Agent 无法启动命令行任务。');
            else add(checks, 'Agent 求解器', 'ok', '求解器与命令行环境已就绪。');
          } else {
            add(warnings, 'Agent 求解器', 'warning', '此桌面壳未提供求解器自检；启动任务时仍由内核验证。');
          }

          for (const name of ['latex', 'pandoc']) {
            const item = results[name];
            if (item?.ok === false) add(warnings, name === 'latex' ? 'LaTeX 导出' : 'Word 导出', 'warning', `${item.version || '导出工具未就绪'}；运行后仍可查看已有文件，相关格式导出可能不可用。`);
          }
          if (environment.chinesePath?.ok === false) add(warnings, '安装路径', 'warning', environment.chinesePath.message || '应用或环境目录包含非 ASCII 字符，部分命令行工具可能无法正常启动。');
        }
      } catch (e) {
        add(warnings, '本地运行环境', 'warning', '环境自检不可用：' + (e.message || '未知错误'));
      }
    } else {
      add(warnings, '本地运行环境', 'warning', '当前桌面壳没有暴露环境自检接口。');
    }

    let globalNetwork = null;
    if (source === 'agent' && typeof api.getAgentNetworkPolicy === 'function') {
      try {
        const policy = await api.getAgentNetworkPolicy();
        if (policy?.success === true && typeof policy.enabled === 'boolean') globalNetwork = policy.enabled;
        else add(warnings, '联网策略', 'warning', '无法核实全局联网策略；内核设置仍是最终依据。');
      } catch (e) {
        add(warnings, '联网策略', 'warning', '无法核实全局联网策略：' + (e.message || '未知错误') + '；不会自动切换联网方式。');
      }
    } else if (source === 'agent') {
      add(warnings, '联网策略', 'warning', '当前桌面壳未提供安全的联网状态接口；最终由内核设置决定。');
    }
    if (source === 'local') add(checks, '数据策略', 'ok', '本轮仅使用用户材料；Agent 外网由内核关闭。');
    else if (globalNetwork === false) add(warnings, '全局联网', 'warning', '系统联网开关关闭，不能在线检索；可改为离线继续或先在系统设置开启联网。');
    else if (globalNetwork === true) add(checks, '联网策略', 'ok', '遵循全局联网设置；模型连接并不保证服务商具备网页检索工具。');
    else add(warnings, '联网策略', 'warning', '当前无法核实全局联网状态；内核仍会强制执行系统设置，不会自动绕过。');

    // Never spend tokens or contact a provider if local validation already found
    // a blocker. This probe sends only the fixed short "ping" prompt, not project data.
    if (blockers.length === 0 && connection?.hasKey) {
      if (typeof api.averisApiProbe === 'function') {
        try {
          const selectedModel = String(model || '').trim() || connection.apiModel;
          const probe = await api.averisApiProbe({ mode: 'latency', useStoredConnection: true, connectionRevision: connection.connectionRevision, base: connection.apiBase, model: selectedModel, format: connection.apiFormat });
          if (!probe?.success) add(blockers, '连接可用性', 'error', (probe?.error || '连接探针失败') + '；未提交研究任务。');
          else add(checks, '连接可用性', 'ok', `最小“ping”连接探针通过（${Number(probe.ms) || 0} ms；未发送赛题、附件或项目材料）。`);
        } catch (e) {
          add(blockers, '连接可用性', 'error', '最小连接探针失败：' + (e.message || '未知错误') + '；未提交研究任务。');
        }
      } else {
        add(warnings, '连接可用性', 'warning', '当前桌面壳不支持连接探针；审核后启动仍会由内核连接校验。');
      }
    }

    return { success: blockers.length === 0, connection, snapshot, checks, warnings, blockers, globalNetwork, source };
  }

  root.AverisPreflight = { run };
})(window);
