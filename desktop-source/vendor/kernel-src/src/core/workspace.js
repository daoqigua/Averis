// parse — 工作区管理（增强状态持久化与断点恢复）
const path = require('path');
const fs = require('fs');
const os = require('os');
const CONFIG = require('./config');

function create(rootDir, projectsDirName, rulesLib, options = {}) {
  const defaultWorkspaceDir = path.join(rootDir, 'workspace');
  let workspaceDir = defaultWorkspaceDir;
  const projectsDir = path.join(rootDir, projectsDirName);
  const knownWorkspaceRoots = new Set([path.resolve(defaultWorkspaceDir)]);
  let currentTimestamp = null;
  let checkpointInterval = null;
  let _rulesLib = rulesLib || null;
  // 记忆独立：当前任务模式（solve/modify），由 markTaskStarted 设置；
  //   内部方法（checkpoint/recordStep/...）默认用它，保证任务运行期间读写同一份状态文件
  let _currentMode = 'solve';
  function getRulesLib() {
    if (_rulesLib) return _rulesLib;
    try { _rulesLib = require('../services/rules-library').createRulesLibrary(rootDir); } catch {}
    return _rulesLib;
  }

  function makeTimestamp() {
    const now = new Date();
    return now.getFullYear() + '-' +
      String(now.getMonth() + 1).padStart(2, '0') + '-' +
      String(now.getDate()).padStart(2, '0') + '_' +
      String(now.getHours()).padStart(2, '0') + '-' +
      String(now.getMinutes()).padStart(2, '0') + '-' +
      String(now.getSeconds()).padStart(2, '0');
  }

  function normalizeWritableRoot(candidate, { create = true } = {}) {
    const raw = String(candidate || '').trim();
    if (!raw) throw new Error('保存位置不能为空');
    if (!path.isAbsolute(raw)) throw new Error('保存位置必须是绝对路径');
    const abs = path.resolve(raw);
    if (fs.existsSync(abs)) {
      const existing = fs.statSync(abs);
      if (!existing.isDirectory()) throw new Error('保存位置不是文件夹');
    } else if (create) {
      fs.mkdirSync(abs, { recursive: true });
    }
    let st;
    try { st = fs.statSync(abs); } catch (_) { throw new Error('保存位置不存在且无法创建'); }
    if (!st.isDirectory()) throw new Error('保存位置不是文件夹');
    const probe = path.join(abs, '.parse-write-test-' + process.pid + '-' + Date.now());
    try {
      fs.writeFileSync(probe, 'parse', 'utf-8');
      fs.unlinkSync(probe);
    } catch (e) {
      try { if (fs.existsSync(probe)) fs.unlinkSync(probe); } catch {}
      throw new Error('保存位置不可写：' + (e && e.message ? e.message : e));
    }
    return abs;
  }

  function addKnownRoot(candidate) {
    try {
      const abs = path.resolve(candidate);
      if (abs) knownWorkspaceRoots.add(abs);
      return abs;
    } catch (_) { return ''; }
  }

  function setWorkspaceRoot(candidate, opts = {}) {
    const abs = normalizeWritableRoot(candidate, opts);
    workspaceDir = abs;
    addKnownRoot(abs);
    currentTimestamp = null;
    return workspaceDir;
  }

  let initialRootError = '';
  if (Array.isArray(options.workspaceRoots)) {
    for (const root of options.workspaceRoots) {
      if (!root || !path.isAbsolute(String(root))) continue;
      addKnownRoot(root);
    }
  }
  if (options.workspaceRoot) {
    try {
      workspaceDir = normalizeWritableRoot(options.workspaceRoot);
      addKnownRoot(workspaceDir);
    } catch (e) {
      initialRootError = e && e.message ? e.message : String(e);
      workspaceDir = defaultWorkspaceDir;
    }
  }

  return {
    get workspaceDir() { return workspaceDir; },
    projectsDir,
    get defaultWorkspaceDir() { return defaultWorkspaceDir; },
    get workspaceRoots() { return Array.from(knownWorkspaceRoots); },
    get initialRootError() { return initialRootError; },

    getWorkspaceRoot() { return workspaceDir; },
    getDefaultWorkspaceRoot() { return defaultWorkspaceDir; },
    getWorkspaceRoots() { return Array.from(knownWorkspaceRoots); },
    validateWorkspaceRoot(candidate, opts = {}) { return normalizeWritableRoot(candidate, opts); },
    setWorkspaceRoot,

    resetWorkspacePointer() {
      currentTimestamp = null;
    },

    // 记忆独立：外部（渲染层切换模式时）设置当前模式，影响后续 readWsState/writeWsState 默认文件
    setCurrentMode(mode) { _currentMode = (mode === 'modify') ? 'modify' : 'solve'; },
    getCurrentMode() { return _currentMode; },

    getProjectName(projectPath) {
      return path.basename(projectPath);
    },

    // 双兼容：绝对的工作区路径（历史装载/override 传入）直接返回；
    //   否则视为"模板名/主名"字符串 → workspace/<名字>_<时间戳>
    getWorkDir(projectPath) {
      if (typeof projectPath === 'string' && projectPath && path.isAbsolute(projectPath)) {
        const normalized = path.resolve(projectPath);
        const insideKnownRoot = Array.from(knownWorkspaceRoots).some(root => {
          const base = path.resolve(root);
          if (normalized === base) return false;
          if (process.platform === 'win32') return normalized.toLowerCase().startsWith((base + path.sep).toLowerCase());
          return normalized.startsWith(base + path.sep);
        });
        if (insideKnownRoot) {
          const dirName = path.basename(normalized);
          const baseName = dirName.replace(/_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}$/, '');
          if (baseName !== dirName) {
            const ts = dirName.substring(baseName.length + 1);
            if (!currentTimestamp) currentTimestamp = ts;
          }
          return normalized;
        }
      }
      const baseName = (typeof projectPath === 'string' && projectPath ? path.basename(projectPath) : '默认') || '默认';
      if (currentTimestamp) {
        return path.join(workspaceDir, baseName + '_' + currentTimestamp);
      }
      return path.join(workspaceDir, baseName);
    },

    getWorkspaceTimestamp() {
      return currentTimestamp;
    },

    // 记忆独立：每个工作区下双文件，按 mode 分别存 .parse-ws.solve.json / .parse-ws.modify.json
    //   mode 省略（向后兼容）→ 默认 'solve'；老 .parse-ws.json 自动迁移到 .parse-ws.solve.json
    readWsState(projectPath, mode) {
      const wsDir = this.getWorkDir(projectPath);
      const m = (mode === 'modify') ? 'modify' : 'solve';
      const sf = path.join(wsDir, CONFIG.getWsStateFile(m));
      // 老文件迁移：旧 .parse-ws.json 存在但 .parse-ws.solve.json 不存在时，复制过去（仅一次）
      try {
        if (m === 'solve') {
          const oldSf = path.join(wsDir, '.parse-ws.json');
          if (fs.existsSync(oldSf) && !fs.existsSync(sf)) {
            try { fs.copyFileSync(oldSf, sf); } catch {}
          }
          // 任务记忆.md → 任务记忆.solve.md（仅一次，老 agent 笔记迁移到 solve 版本）
          const oldMem = path.join(wsDir, '任务记忆.md');
          const newMem = path.join(wsDir, CONFIG.getTaskMemoryFile('solve'));
          if (fs.existsSync(oldMem) && !fs.existsSync(newMem)) {
            try { fs.copyFileSync(oldMem, newMem); } catch {}
          }
        }
      } catch {}
      try {
        if (fs.existsSync(sf)) {
          const data = JSON.parse(fs.readFileSync(sf, 'utf-8'));
          return data;
        }
      } catch (e) {
        // 状态文件损坏时尝试从 .bak 恢复
        try {
          const bak = sf + '.bak';
          if (fs.existsSync(bak)) {
            const data = JSON.parse(fs.readFileSync(bak, 'utf-8'));
            fs.writeFileSync(sf, JSON.stringify(data, null, 2), 'utf-8');
            return data;
          }
        } catch {}
        console.error('parse: 读取工作区状态失败', e.message);
      }
      return null;
    },

    writeWsState(projectPath, updates, mode) {
      const wsDir = this.getWorkDir(projectPath);
      if (!fs.existsSync(wsDir)) return;
      const m = (mode === 'modify') ? 'modify' : 'solve';
      const sf = path.join(wsDir, CONFIG.getWsStateFile(m));
      try {
        let state = this.readWsState(projectPath, m) || {};
        const wasCompleted = (state.status === 'completed' || state.status === 'modify') && state.runCompletedAt;
        if (
          updates &&
          updates.status === 'stopped' &&
          wasCompleted
        ) {
          const { status, runStoppedAt, stoppedAt, ...rest } = updates;
          updates = rest;
        }
        // 完成态锁定：任务跑完（completed/modify + runCompletedAt）后 progress 永不回退。
        //   任何来源（DOM 反读偏低、旧任务迟到保存、错位覆盖）写入更小的 progress 一律忽略。
        //   例外：显式重置（runCompletedAt 清空 + status 改非完成态，如"重新运行"）放行
        const isIntentionalReset = updates && !updates.runCompletedAt &&
          updates.runCompletedAt !== undefined && updates.status &&
          updates.status !== 'completed' && updates.status !== 'modify';
        if (updates && wasCompleted && updates.progress !== undefined && !isIntentionalReset) {
          const cur = Number(state.progress) || 0;
          const inc = Number(updates.progress) || 0;
          if (inc < cur) delete updates.progress;
        }
        Object.assign(state, updates, { _updated: new Date().toISOString() });
        // 原子写 —— 先写临时文件再 rename，避免中途崩溃留下半截/损坏的 .parse-ws.json
        //   （否则 readWsState 返回 null，"继续"失效、任务卡"未完成"）。写前备份旧文件供恢复。
        const data = JSON.stringify(state, null, 2);
        const tmp = sf + '.tmp';
        fs.writeFileSync(tmp, data, 'utf-8');
        try { fs.copyFileSync(sf, sf + '.bak'); } catch {}
        fs.renameSync(tmp, sf);
      } catch (e) {
        console.error('parse: 写入工作区状态失败', e.message);
      }
    },

    startCheckpoint(projectPath, intervalMs = 30000) {
      this.stopCheckpoint();
      const m = _currentMode;
      checkpointInterval = setInterval(() => {
        try {
          const state = this.readWsState(projectPath, m);
          if (state && state.status === 'running') {
            this.writeWsState(projectPath, {
              lastCheckpoint: new Date().toISOString(),
              checkpointCount: (state.checkpointCount || 0) + 1
            }, m);
          }
        } catch {}
      }, intervalMs);
    },

    stopCheckpoint() {
      if (checkpointInterval) {
        clearInterval(checkpointInterval);
        checkpointInterval = null;
      }
    },

    recordStep(projectPath, stepInfo) {
      const m = _currentMode;
      const state = this.readWsState(projectPath, m) || {};
      const steps = Array.isArray(state.steps) ? state.steps : [];
      steps.push({
        ...stepInfo,
        timestamp: new Date().toISOString()
      });
      this.writeWsState(projectPath, { steps }, m);
    },

    recordFileOp(projectPath, op) {
      const m = _currentMode;
      const state = this.readWsState(projectPath, m) || {};
      const fileOps = Array.isArray(state.fileOps) ? state.fileOps : [];
      fileOps.push({
        ...op,
        timestamp: new Date().toISOString()
      });
      if (fileOps.length > 500) fileOps.shift();
      this.writeWsState(projectPath, { fileOps }, m);
    },

    getRecoveryState(projectPath) {
      const state = this.readWsState(projectPath, _currentMode);
      if (!state) return null;
      
      if (state.status === 'running' || state.status === 'error') {
        return {
          canRecover: true,
          status: state.status,
          startedAt: state.runStartedAt,
          lastCheckpoint: state.lastCheckpoint,
          projectTemplate: state.projectTemplate,
          steps: state.steps || [],
          fileOps: state.fileOps || [],
          inputFiles: state.inputFiles || [],
          currentStage: state.currentStage || 'unknown'
        };
      }
      return { canRecover: false };
    },

    // 拼装式装配：系统公共规则（主引导/读题/读数据）+ 选中求解方案 + 选中论文格式
    //   opts = { solveScheme, paperFormat }；装配失败或 rules-library 不可用时回退旧模板整包复制。
    prepareCleanWorkspace(projectPath, opts) {
      currentTimestamp = makeTimestamp();
      const templateName=(opts && opts.templateName) || (path.isAbsolute(projectPath || '') ? ((opts && opts.paperFormat) || path.basename(projectPath).replace(/_\d{4}-\d{2}-\d{2}_.*/,'')) : projectPath) || '默认';
      let workDir = path.join(workspaceDir,path.basename(templateName)+'_'+currentTimestamp);
      // A timestamp collision must allocate a new task, never erase an existing one.
      const timestampBase = currentTimestamp;
      let suffix = 0;
      while (fs.existsSync(workDir) || Array.from(knownWorkspaceRoots).some(root => {
        if (path.resolve(root) === path.resolve(workspaceDir)) return false;
        return fs.existsSync(path.join(root, path.basename(workDir)));
      })) {
        currentTimestamp = timestampBase + '-' + (++suffix);
        workDir = path.join(workspaceDir,path.basename(templateName)+'_'+currentTimestamp);
      }
      fs.mkdirSync(workDir, { recursive: true });
      const solveScheme = (opts && opts.solveScheme) || '';
      const paperFormat = (opts && opts.paperFormat) || '';
      const lib = getRulesLib();
      let assemblyError = '';
      if (lib) {
        try {
          const r = lib.assembleWorkspace(workDir, { solveScheme, paperFormat, templateName });
          if (r && r.ok === false && r.error) assemblyError = r.error;
        } catch (e) { assemblyError = e.message; console.warn('parse: 规则库装配失败:', e.message); }
      }
      // 清除装配时可能残留的 scripts/ 目录（agent SDK 自带的 scipilot 会生成无关脚本）
      try {
        const scriptsDir = path.join(workDir, '求解', 'scripts');
        if (fs.existsSync(scriptsDir)) fs.rmSync(scriptsDir, { recursive: true, force: true });
      } catch (_) {}
      const now = new Date().toISOString();
      // 记忆独立：新工作区写 solve 版状态文件（.parse-ws.solve.json）
      const sf = path.join(workDir, CONFIG.getWsStateFile('solve'));
      try {
        const state = {
          status: 'idle',
          inputLoaded: false,
          projectTemplate: paperFormat || path.basename(projectPath),
          solveScheme,
          paperFormat,
          createdAt: now,
          _updated: now,
          steps: [],
          fileOps: [],
          inputFiles: []
        };
        // 装配失败信息写入状态文件，前端据此提示用户
        if (assemblyError) state.assemblyError = assemblyError;
        fs.writeFileSync(sf, JSON.stringify(state, null, 2), 'utf-8');
      } catch {}
      return { workDir, assemblyError };
    },

    // 清理 agent 自发创建的 scripts/ 目录（scipilot 等 SDK 内置行为会生成无关脚本）
    purgeAgentScripts(projectPath) {
      try {
        const wd = this.getWorkDir(projectPath);
        const scriptsDir = path.join(wd, '求解', 'scripts');
        if (fs.existsSync(scriptsDir)) {
          fs.rmSync(scriptsDir, { recursive: true, force: true });
        }
      } catch (_) {}
    },

    markTaskStarted(projectPath, opts = {}) {
      // 记忆独立：按 taskType 切换当前模式，后续 checkpoint/recordStep/... 全跟着走
      _currentMode = (opts.taskType === 'modify') ? 'modify' : 'solve';
      const prevState = this.readWsState(projectPath, _currentMode) || {};
      const updates = {
        status: 'running',
        runStartedAt: new Date().toISOString(),
        taskType: opts.taskType || 'solve',
        model: opts.model || '',
        projectName: opts.projectName || '',
        displayName: opts.projectName || '',
        inputFiles: opts.inputFiles || [],
        currentStage: 'initializing',
        effort: opts.effort || ''
      };
      // 上一个任务是"已完成"→ 本次是全新任务，清空累计耗时（避免跨任务累加）
      if (prevState.status === 'completed') updates.durationMs = 0;
      // 上次是异常退出（进程被杀，状态残留 running）→ 补记被杀前那段的耗时
      else if (prevState.status === 'running' && prevState.runStartedAt) {
        const t = new Date(prevState.runStartedAt).getTime();
        if (!isNaN(t)) {
          const d = Date.now() - t;
          if (d > 0) updates.durationMs = (Number(prevState.durationMs || 0) || 0) + d;
        }
      }
      this.writeWsState(projectPath, updates, _currentMode);
      this.startCheckpoint(projectPath);
    },

    markTaskStage(projectPath, stage) {
      this.writeWsState(projectPath, {
        currentStage: stage,
        stageChangedAt: new Date().toISOString()
      }, _currentMode);
    },

    markTaskCompleted(projectPath, result = {}) {
      this.stopCheckpoint();
      const prevState = this.readWsState(projectPath, _currentMode) || {};
      const prevDur = Number(prevState.durationMs || 0) || 0;
      const segDur = Number(result.durationMs || 0) || 0;
      this.writeWsState(projectPath, {
        status: 'completed',
        completionStatus: result.completionStatus || 'COMPLETE',
        scientificValidationStatus: result.scientificValidationStatus || 'UNKNOWN',
        qualityStatus: result.qualityStatus || 'UNKNOWN',
        runCompletedAt: new Date().toISOString(),
        durationMs: prevDur + segDur, // 累加：总耗时 = 之前累计 + 本次段时长
        inputTokens: result.inputTokens || 0,
        outputTokens: result.outputTokens || 0,
        steps: result.steps || [],
        outputPath: result.outputPath || ''
      }, _currentMode);
    },

    markTaskError(projectPath, error = {}) {
      this.stopCheckpoint();
      const prevState = this.readWsState(projectPath, _currentMode) || {};
      const prevDur = Number(prevState.durationMs || 0) || 0;
      // 中断段耗时 = 本次 runStartedAt 到现在的时长，累加进总耗时（跨重启可恢复）
      let segDur = 0;
      if (prevState.runStartedAt) {
        const t = new Date(prevState.runStartedAt).getTime();
        if (!isNaN(t)) { const d = Date.now() - t; if (d > 0) segDur = d; }
      }
      this.writeWsState(projectPath, {
        status: 'error',
        completionStatus: error.completionStatus || 'INCOMPLETE',
        qualityStatus: error.qualityStatus || 'UNKNOWN',
        scientificValidationStatus: error.scientificValidationStatus || 'UNKNOWN',
        runCompletedAt: new Date().toISOString(),
        durationMs: prevDur + segDur, // 累加中断段耗时
        runStartedAt: '',             // 清空，避免重复累加
        errorMessage: error.message || '',
        errorStack: error.stack || ''
      }, _currentMode);
    },

    markTaskStopped(projectPath, statusLabel = 'stopped') {
      // 用户主动暂停/中止：把工作区状态从 running 改为非运行态，
      //   避免退出重进后界面读到残留 running 而误判"任务还在跑"。
      this.stopCheckpoint();
      const prevState = this.readWsState(projectPath, _currentMode) || {};
      if (statusLabel === 'stopped' && prevState.status !== 'running') return;
      const prevDur = Number(prevState.durationMs || 0) || 0;
      let segDur = 0;
      if (prevState.runStartedAt) {
        const t = new Date(prevState.runStartedAt).getTime();
        if (!isNaN(t)) { const d = Date.now() - t; if (d > 0) segDur = d; }
      }
      this.writeWsState(projectPath, {
        status: statusLabel,
        runStoppedAt: new Date().toISOString(),
        durationMs: prevDur + segDur, // 累加中断段耗时（跨重启可恢复）
        runCompletedAt: null,
        runStartedAt: '',             // 清空，避免重复累加
        errorMessage: ''
      }, _currentMode);
    },

    flattenNestedProblemDirs(projectPath) {
      const workDir = this.getWorkDir(projectPath);
      const solveDir = path.join(workDir, '求解');
      if (!fs.existsSync(solveDir)) return;

      function findNestedSolveDirs(baseDir, depth) {
        if (depth > 10) return [];
        const results = [];
        try {
          const entries = fs.readdirSync(baseDir, { withFileTypes: true });
          for (const entry of entries) {
            if (!entry.isDirectory()) continue;
            const fullPath = path.join(baseDir, entry.name);
            if (entry.name === '求解') {
              results.push({ nestedSolveDir: fullPath, parentDir: baseDir });
            }
            if (entry.name.startsWith('问题')) {
              results.push(...findNestedSolveDirs(fullPath, depth + 1));
            }
          }
        } catch {}
        return results;
      }

      let maxRounds = 10;
      while (maxRounds-- > 0) {
        const nested = findNestedSolveDirs(solveDir, 0);
        if (nested.length === 0) break;

        for (const { nestedSolveDir } of nested) {
          try {
            const innerEntries = fs.readdirSync(nestedSolveDir, { withFileTypes: true });
            for (const entry of innerEntries) {
              if (!entry.isDirectory()) continue;
              const srcDir = path.join(nestedSolveDir, entry.name);
              const dstDir = path.join(solveDir, entry.name);
              if (!fs.existsSync(dstDir)) {
                fs.renameSync(srcDir, dstDir);
              } else {
                this._mergeDir(srcDir, dstDir);
                fs.rmSync(srcDir, { recursive: true, force: true });
              }
            }
            try { fs.rmdirSync(nestedSolveDir); } catch {}
          } catch (e) {
            console.error('parse: 修正嵌套目录失败', e.message);
          }
        }
      }

      const paperDir = path.join(workDir, '论文');
      if (!fs.existsSync(paperDir)) {
        function findPaperDir(dir, depth) {
          if (depth > 10) return null;
          try {
            const entries = fs.readdirSync(dir, { withFileTypes: true });
            for (const entry of entries) {
              if (entry.isDirectory() && entry.name === '论文') {
                const candidate = path.join(dir, entry.name);
                try {
                  const files = fs.readdirSync(candidate);
                  if (files.some(f => f.endsWith('.tex'))) return candidate;
                } catch {}
              }
              if (entry.isDirectory() && entry.name.startsWith('问题')) {
                const found = findPaperDir(path.join(dir, entry.name), depth + 1);
                if (found) return found;
              }
            }
          } catch {}
          return null;
        }
        const nestedPaper = findPaperDir(solveDir, 0);
        if (nestedPaper) {
          try { fs.renameSync(nestedPaper, paperDir); } catch (e) {
            console.error('parse: 修正论文目录失败', e.message);
          }
        }
      }
    },

    _mergeDir(src, dst) {
      if (!fs.existsSync(dst)) fs.mkdirSync(dst, { recursive: true });
      try {
        const entries = fs.readdirSync(src, { withFileTypes: true });
        for (const entry of entries) {
          const srcPath = path.join(src, entry.name);
          const dstPath = path.join(dst, entry.name);
          if (entry.isDirectory()) {
            this._mergeDir(srcPath, dstPath);
          } else if (!fs.existsSync(dstPath)) {
            fs.copyFileSync(srcPath, dstPath);
          }
        }
      } catch {}
    },

    resetOutputSync(projectPath) {
      try {
        const workDir = this.getWorkDir(projectPath);
        if (fs.existsSync(workDir)) fs.rmSync(workDir, { recursive: true, force: true });
        // 只删 parse 自己的隔离会话目录（userData/.claude-home/projects），
        //   绝不触碰 os.homedir()/.claude —— 那是官方 Claude CLI 的会话数据，删除会造成用户数据丢失。
        let isolatedHome = '';
        try {
          const { app } = require('electron');
          isolatedHome = path.join(app.getPath('userData'), '.claude-home');
        } catch {}
        if (!isolatedHome) isolatedHome = path.join(os.homedir(), 'parse-' + (require('../../package.json').version || 'x'), '.claude-home');
        const claudeSessions = path.join(isolatedHome, 'projects');
        if (fs.existsSync(claudeSessions)) fs.rmSync(claudeSessions, { recursive: true, force: true });
      } catch {}
    },

    // 切换模板时清理旧模板的工作区，避免累积（按模板名前缀匹配，含时间戳变体）
    cleanupTemplateWorkspace(name) {
      const base = path.basename(String(name || '')).replace(/[/\\]/g, '');
      if (!base || base === '.' || base === '..' || base === '默认' || base === '默认') return;
      try {
        if (!fs.existsSync(workspaceDir)) return;
        const entries = fs.readdirSync(workspaceDir, { withFileTypes: true });
        for (const e of entries) {
          if (!e.isDirectory() || e.name.startsWith('.') || e.name.startsWith('_')) continue;
          if (e.name === base || e.name.indexOf(base + '_') === 0) {
            try { fs.rmSync(path.join(workspaceDir, e.name), { recursive: true, force: true }); } catch (_) {}
          }
        }
      } catch (_) {}
    },
  };
}

module.exports = { create };
