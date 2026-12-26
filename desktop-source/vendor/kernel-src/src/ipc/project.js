// parse — 项目管理 IPC 路由（增强状态查询和恢复）
const { ipcMain, dialog, shell } = require('electron');
const { exec } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const { resolveLatexCompileTarget } = require('../services/latex-compile-target');
const projectService = require('../services/project');
const historyService = require('../services/history');
const latexEnv = require('../env/latex');
const procMgr = require('../core/process-manager');
const { toShortPath } = require('../core/safe-path');
const CONFIG = require('../core/config');

function register(ctx) {
  projectService.init(ctx);
  historyService.init(ctx);

  ipcMain.handle('get-project-path', async () => ctx.getProjectPath());

  ipcMain.handle('set-workspace-override', async (event, wsPath) => {
    // 安全加固 P0-2c：workspaceOverride 会成为 getWorkDir() 的返回值，而 getWorkDir() 又是
    //   文件白名单前缀之一。若不做校验，任意路径都能借此被「合法化」，等于绕过全部路径限制。
    //   只接受已存在的目录，且必须位于默认或用户指定的 workspace 根目录之内。
    try {
      const guard = require('../core/path-guard');
      const p = require('path');
      const abs = p.resolve(String(wsPath || ''));
      const roots = ctx.workspace && typeof ctx.workspace.getWorkspaceRoots === 'function'
        ? ctx.workspace.getWorkspaceRoots()
        : (ctx.projectsDir ? [p.join(p.dirname(ctx.projectsDir), 'workspace')] : []);
      if (!roots.length || !guard.isInsideAny(abs, roots)) {
        return { success: false, error: '工作区路径不在允许范围内' };
      }
      if (!fs.existsSync(abs) || !fs.statSync(abs).isDirectory()) {
        return { success: false, error: '路径不存在' };
      }
      ctx.setWorkspaceOverride(abs);
      return { success: true };
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  // 新建任务/退出到上传页时清空后端 workspaceOverride，
  //   否则新任务的 getWorkDir() 仍会指向旧项目目录，导致"新任务跑进旧工作区"或误删已完成项目。
  ipcMain.handle('clear-workspace-override', async () => {
    try { ctx.setWorkspaceOverride(''); return { success: true }; }
    catch (e) { return { success: false, error: e.message }; }
  });

  
  // 模板（组合：主名 + 求解规则 + 论文规则，来自 rules-library/templates.json）
  ipcMain.handle('list-templates', async () => projectService.listTemplates());
  ipcMain.handle('get-template-description', async (event, name) => projectService.getTemplateDescription(name));
  ipcMain.handle('get-template-details', async (event, name) => projectService.getTemplateDetails(name));
    // 兼容旧名
    ipcMain.handle('switch-project', async (event, { projectPath: tplName }) => projectService.setCurrentTemplate(tplName));

  // 规则库（求解方案 / 论文格式）+ 模板配置
  ipcMain.handle('list-solve-schemes', async () => {
    try { return { success: true, schemes: ctx.rulesLib ? ctx.rulesLib.listSolveSchemes() : [] }; }
    catch (e) { return { success: false, error: e.message }; }
  });
  ipcMain.handle('list-paper-formats', async () => {
    try { return { success: true, formats: ctx.rulesLib ? ctx.rulesLib.listPaperFormats() : [] }; }
    catch (e) { return { success: false, error: e.message }; }
  });
  // 新建求解规则时以内置「parse内置」为起点：把内置规则内容拷进新建目录
  ipcMain.handle('seed-solve-from-builtin', async (event, { destDir } = {}) => {
    if (!ctx.rulesLib) return { ok: false, error: '规则库不可用' };
    try { return ctx.rulesLib.seedSolveFromBuiltin ? ctx.rulesLib.seedSolveFromBuiltin(destDir) : { ok: false, error: '未实现' }; }
    catch (e) { return { ok: false, error: e.message }; }
  });
  // 读取一个「模板格式」的组成（用户=templates.json composition，内置=system/default.template.json），
  //   供右栏拼接器打开已有模板格式时恢复章节组成，替代旧的 paper/custom/<名>/template.json 幽灵路径。
  ipcMain.handle('get-paper-composition', async (event, { paperFormat } = {}) => {
    if (!ctx.rulesLib) return { success: false, error: '规则库不可用' };
    try {
      const r = ctx.rulesLib.getPaperComposition ? ctx.rulesLib.getPaperComposition(paperFormat) : { ok: false };
      return { success: true, composition: r };
    } catch (e) { return { success: false, error: e.message }; }
  });
  ipcMain.handle('save-template', async (event, tpl) => {
    if (!ctx.rulesLib) return { success: false, error: '规则库不可用' };
    return ctx.rulesLib.saveTemplate(tpl);
  });
  ipcMain.handle('delete-template', async (event, { name }) => {
    if (!ctx.rulesLib) return { ok: false, error: '规则库不可用' };
    return ctx.rulesLib.deleteTemplate(name);
  });
  // 保存用户模板内容（新建模板表单：求解规范/论文章节规范 Markdown + LaTeX 主文件）
  //   已存在则更新，否则新建；结果写入 user-templates/ + 物化到 solve/paper
    // 导入求解规则：选文件夹 → 复制为 rules-library/solve/<文件夹名>/
    // 导入论文格式：选文件夹 → 复制为 rules-library/paper/<文件夹名>/
    // 打开规则库文件夹（模板库：内含 solve/paper/templates.json）
  //   路径由主进程可信来源提供（不走渲染端 isPathSafe 校验）
    // 获取规则库根路径及子目录（供右栏编辑器文件树读取规则/格式文件）
  ipcMain.handle('get-rules-library-dir', async () => {
    if (!ctx.rulesLib) return { success: false, error: '规则库不可用' };
    try {
      const base = ctx.rulesLib.getBaseDir();
      if (!base) return { success: false, error: '规则库路径不存在' };
      const solve = ctx.rulesLib.getSolveLibraryDir ? ctx.rulesLib.getSolveLibraryDir() : path.join(base, 'solve');
      const paper = ctx.rulesLib.getPaperLibraryDir ? ctx.rulesLib.getPaperLibraryDir() : path.join(base, 'paper');
      return { success: true, base, solve, paper, userPaper: path.join(paper, 'custom') };
    } catch (e) { return { success: false, error: e.message }; }
  });

  // 拼接模式：列出系统章节模块（key + 可选变体）供制作器「挑变体组成」
  ipcMain.handle('list-paper-sections', async () => {
    if (!ctx.rulesLib) return { success: false, error: '规则库不可用' };
    try { return { success: true, sections: ctx.rulesLib.listPaperSections ? ctx.rulesLib.listPaperSections() : [] }; }
    catch (e) { return { success: false, error: e.message }; }
  });
  // 拼接模式：按组成保存用户论文模板（生成 template.json + 复制章节变体，含递归 sub）
  ipcMain.handle('save-paper-template', async (event, { name, sections, main } = {}) => {
    if (!ctx.rulesLib) return { success: false, error: '规则库不可用' };
    try {
      const r = ctx.rulesLib.saveUserPaperComposition ? ctx.rulesLib.saveUserPaperComposition(name, sections, main) : null;
      if (!r || !r.ok) return { success: false, error: (r && r.error) || '保存失败' };
      return { success: true, name: r.name, sections: r.sections, main: r.main, copied: r.copied };
    } catch (e) { return { success: false, error: e.message }; }
  });
  // 内容库：读/存一个章节变体的 LaTeX（底部内容区展示/编辑）；templateRoot 标明来源库（缺省 system）
  ipcMain.handle('read-content-entry', async (event, { key, variant, templateRoot } = {}) => {
    if (!ctx.rulesLib) return { success: false, error: '规则库不可用' };
    try { return ctx.rulesLib.readContentEntry ? ctx.rulesLib.readContentEntry(key, variant, templateRoot) : { ok: false, error: '未实现' }; }
    catch (e) { return { ok: false, error: e.message }; }
  });
  ipcMain.handle('read-content-file', async (event, { key, variant, name, templateRoot } = {}) => {
    if (!ctx.rulesLib) return { success: false, error: '规则库不可用' };
    try { return ctx.rulesLib.readContentFile ? ctx.rulesLib.readContentFile(key, variant, name, templateRoot) : { ok: false, error: '未实现' }; }
    catch (e) { return { ok: false, error: e.message }; }
  });
  ipcMain.handle('read-paper-file', async (event, { relPath, templateRoot } = {}) => {
    if (!ctx.rulesLib) return { success: false, error: '规则库不可用' };
    try { return ctx.rulesLib.readPaperFile ? ctx.rulesLib.readPaperFile(relPath, templateRoot) : { ok: false, error: '未实现' }; }
    catch (e) { return { ok: false, error: e.message }; }
  });
  ipcMain.handle('save-paper-file', async (event, { relPath, content } = {}) => {
    if (!ctx.rulesLib) return { success: false, error: '规则库不可用' };
    try { return ctx.rulesLib.savePaperFile ? ctx.rulesLib.savePaperFile(relPath, content) : { ok: false, error: '未实现' }; }
    catch (e) { return { ok: false, error: e.message }; }
  });
  ipcMain.handle('save-content-entry', async (event, { key, variant, content, templateRoot } = {}) => {
    if (!ctx.rulesLib) return { success: false, error: '规则库不可用' };
    try { return ctx.rulesLib.saveContentEntry ? ctx.rulesLib.saveContentEntry(key, variant, content, templateRoot) : { ok: false, error: '未实现' }; }
    catch (e) { return { ok: false, error: e.message }; }
  });
  // 四列编辑器「分层新建」：第1列建空章节文件夹 / 第2-4列下沉到父级 subs 建内容块（内含同名裸名 .tex + 可选 subs/）
  ipcMain.handle('create-paper-section', async (event, { title, templateRoot } = {}) => {
    if (!ctx.rulesLib) return { success: false, error: '规则库不可用' };
    try { return ctx.rulesLib.createPaperSection ? ctx.rulesLib.createPaperSection(title, templateRoot) : { ok: false, error: '未实现' }; }
    catch (e) { return { ok: false, error: e.message }; }
  });
  ipcMain.handle('save-paper-block', async (event, { parentPath, blockName, content, withSubs, templateRoot } = {}) => {
    if (!ctx.rulesLib) return { success: false, error: '规则库不可用' };
    try { return ctx.rulesLib.savePaperBlock ? ctx.rulesLib.savePaperBlock(parentPath, blockName, content, !!withSubs, templateRoot) : { ok: false, error: '未实现' }; }
    catch (e) { return { ok: false, error: e.message }; }
  });
  ipcMain.handle('delete-content-entry', async (event, { key, variant, templateRoot } = {}) => {
    if (!ctx.rulesLib) return { success: false, error: '规则库不可用' };
    try { return ctx.rulesLib.deleteContentEntry ? ctx.rulesLib.deleteContentEntry(key, variant, templateRoot) : { ok: false, error: '未实现' }; }
    catch (e) { return { ok: false, error: e.message }; }
  });
  // v4 拼接器：整章级联删除（仅用户自建章节可删，系统内置章节保留）
  ipcMain.handle('delete-paper-section', async (event, { key, templateRoot } = {}) => {
    if (!ctx.rulesLib) return { success: false, error: '规则库不可用' };
    try { return ctx.rulesLib.deletePaperSection ? ctx.rulesLib.deletePaperSection(key, templateRoot) : { ok: false, error: '未实现' }; }
    catch (e) { return { ok: false, error: e.message }; }
  });
  // v4 拼接器：按层级路径级联删除任意内容节点（仅用户自建内容块可删）
  ipcMain.handle('delete-paper-node', async (event, { relPath, templateRoot } = {}) => {
    if (!ctx.rulesLib) return { success: false, error: '规则库不可用' };
    try { return ctx.rulesLib.deletePaperNode ? ctx.rulesLib.deletePaperNode(relPath, templateRoot) : { ok: false, error: '未实现' }; }
    catch (e) { return { ok: false, error: e.message }; }
  });
  // v4 拼接器：重命名章节（保留 NN 编号前缀；仅用户自建章节可改）
  ipcMain.handle('rename-paper-section', async (event, { key, newKey, templateRoot } = {}) => {
    if (!ctx.rulesLib) return { success: false, error: '规则库不可用' };
    try { return ctx.rulesLib.renamePaperSection ? ctx.rulesLib.renamePaperSection(key, newKey, templateRoot) : { ok: false, error: '未实现' }; }
    catch (e) { return { ok: false, error: e.message }; }
  });
  // v4 拼接器：重命名内容节点（保留（用户）来源后缀；仅用户自建内容块可改）
  ipcMain.handle('rename-paper-node', async (event, { relPath, newName, templateRoot } = {}) => {
    if (!ctx.rulesLib) return { success: false, error: '规则库不可用' };
    try { return ctx.rulesLib.renamePaperNode ? ctx.rulesLib.renamePaperNode(relPath, newName, templateRoot) : { ok: false, error: '未实现' }; }
    catch (e) { return { ok: false, error: e.message }; }
  });
    ipcMain.handle('set-template-config', async (event, { templateName, solveScheme, paperFormat }) => {
    try {
      const db = ctx.db;
      if (templateName) {
        if (db && typeof db.setState === 'function') db.setState('current_template', templateName);
      } else {
        // 清空当前模板引用（模板已删/不存在时，避免"当前使用"残留旧名字）
        if (db && typeof db.setState === 'function') db.setState('current_template', '');
      }
      if (db && typeof db.setSetting === 'function') { db.setSetting('solveScheme', solveScheme || 'parse内置'); db.setSetting('paperFormat', paperFormat || '高教社杯'); }
      console.log('[parse] set-template-config ->', templateName, '| solve=', solveScheme, '| paper=', paperFormat, '| db.getSetting paper=', db && db.getSetting ? db.getSetting('paperFormat') : 'N/A');
      return { success: true };
    } catch (e) { return { success: false, error: e.message }; }
  });

  ipcMain.handle('inject-team-info', async (event, { teamCode, problemNumber }) => projectService.injectTeamInfo(teamCode, problemNumber));
  ipcMain.handle('write-task', async (event, task) => projectService.writeTask(task));

  ipcMain.handle('update-ws-state', async (event, updates, targetPath) => {
    if (ctx.workspace) {
      // 任务隔离：targetPath 优先（渲染层带显式目标，防全局 override 被切走后串写别的任务）；
      //   未传时回退 getWorkDir()（工作区生命周期类调用：新建/装载输入，此刻主进程指向即正确）
      const workDir = (targetPath && typeof targetPath === 'string') ? targetPath
        : (ctx.getWorkDir ? ctx.getWorkDir() : ctx.getProjectPath());
      // 记忆独立：按当前模式（solve/modify）写入对应的状态文件
      ctx.workspace.writeWsState(workDir, updates, ctx.workspace.getCurrentMode());
    }
    return { success: true };
  });

  // 记忆独立：渲染层切换 solve/modify 模式时调用，设置后续 readWsState/writeWsState 的默认文件
  ipcMain.handle('set-ws-mode', async (event, mode) => {
    if (ctx.workspace && typeof ctx.workspace.setCurrentMode === 'function') {
      ctx.workspace.setCurrentMode(mode);
    }
    return { success: true, mode: ctx.workspace ? ctx.workspace.getCurrentMode() : 'solve' };
  });

  
  ipcMain.handle('get-ws-state', async () => {
    if (ctx.workspace) {
      const workDir = ctx.getWorkDir ? ctx.getWorkDir() : ctx.getProjectPath();
      // 记忆独立：按当前模式读取对应的状态文件
      return ctx.workspace.readWsState(workDir, ctx.workspace.getCurrentMode());
    }
    return null;
  });

  // 读取指定工作区的完整状态（用于历史恢复）
  //   记忆独立：历史恢复读取"最近活跃"的那个版本（solve 或 modify），
  //   避免修改模式的对话写入 .parse-ws.modify.json 后，重载却只读 .parse-ws.solve.json 导致对话丢失
  ipcMain.handle('read-ws-state-by-path', async (event, projectPath) => {
    if (ctx.workspace) {
      const solve = ctx.workspace.readWsState(projectPath, 'solve') || null;
      const modify = ctx.workspace.readWsState(projectPath, 'modify') || null;
      if (!solve) return modify;
      if (!modify) return solve;
      // 两个版本都存在时，比较更新时间，返回较新者（用户最近的工作阶段）
      const ts = (s) => (s && (s._updated || s.runCompletedAt || s.runStartedAt || s.createdAt)) || null;
      const tSolve = ts(solve);
      const tModify = ts(modify);
      return (tModify && (!tSolve || tModify >= tSolve)) ? modify : solve;
    }
    return null;
  });

  // 历史记录
  ipcMain.handle('save-history-entry', async (event, entry) => historyService.saveHistoryEntry(entry));
        ipcMain.handle('clear-history', async () => historyService.clearHistory());
  ipcMain.handle('scan-workspace-projects', async () => historyService.scanWorkspaceProjects());
    ipcMain.handle('delete-temp-workspace', async (event, options = {}) => historyService.deleteTempWorkspace(!!options.force));
    ipcMain.handle('delete-workspace-project', async (event, payload) => {
      const name = typeof payload === 'string' ? payload : (payload && payload.name);
      const projectPath = typeof payload === 'object' && payload ? payload.projectPath : '';
      return historyService.deleteWorkspaceProject(name, projectPath);
    });
  
  // 直接编译（绕过 AI，直接运行内置 TinyTeX xelatex）
  // 清理编译中间产物
  const cleanAuxFiles = (compileDir, texFile) => {
    const base = texFile.replace(/\.tex$/i, '');
    const exts = ['.log', '.aux', '.out', '.toc', '.synctex.gz', '.nav', '.snm', '.vrb', '.xdv', '.fls', '.fdb_latexmk'];
    exts.forEach(ext => {
      const fp = path.join(compileDir, base + ext);
      try { if (fs.existsSync(fp)) fs.unlinkSync(fp); } catch (_) {}
    });
  };

  // 并发编译锁（同一工作区同一时刻只允许一个编译进程）。
  //   用户手动点编译 + AI 自动 xelatex 若同时跑，会互相删 aux/写 PDF → 产物损坏。
  const activeCompileDirs = new Set();

  ipcMain.handle('direct-compile', async (event, { texPath, workDir, singlePass, engine }) => {
    return new Promise((resolve) => {
      if (!texPath || !fs.existsSync(texPath)) {
        resolve({ success: false, error: 'tex 文件不存在' });
        return;
      }

      // Keep the selected source and its generated PDF paired. Falling back to a
      // same-basename file at the project root can silently compile a different manuscript.
      const { texFile, compileDirRaw } = resolveLatexCompileTarget(texPath);

      // 加锁
      let lockKey = compileDirRaw;
      try { lockKey = fs.realpathSync(compileDirRaw) || compileDirRaw; } catch {}
      if (activeCompileDirs.has(lockKey)) {
        resolve({ success: false, error: '已有编译任务正在运行，请稍候再试' });
        return;
      }
      activeCompileDirs.add(lockKey);
      let settled = false;
      let compilePdfPath = '', compilePdfBackupPath = '', hadOriginalPdf = false;
      const finish = (v) => {
        if (settled) return;
        settled = true;
        let result = v || { success:false, error:'编译未完成' };
        if (result.success === false && hadOriginalPdf && compilePdfBackupPath) {
          try {
            const restoreTemp = compilePdfPath + '.averis-restore-' + crypto.randomUUID() + '.tmp';
            fs.copyFileSync(compilePdfBackupPath, restoreTemp, fs.constants.COPYFILE_EXCL);
            try { fs.renameSync(restoreTemp, compilePdfPath); }
            catch (renameError) { try { fs.unlinkSync(restoreTemp); } catch (_) {} throw renameError; }
            result = { ...result, error:(result.error || '编译失败') + '；已恢复编译前 PDF。' };
            fs.unlinkSync(compilePdfBackupPath); compilePdfBackupPath = '';
          } catch (restoreError) {
            result = { ...result, error:(result.error || '编译失败') + '；自动恢复 PDF 失败：' + restoreError.message + (compilePdfBackupPath ? '；恢复前副本保留于：' + compilePdfBackupPath : '') };
          }
        } else if (result.success === true && compilePdfBackupPath) {
          try { fs.unlinkSync(compilePdfBackupPath); compilePdfBackupPath = ''; }
          catch (_) { /* A successful compile remains successful; orphan cleanup is best-effort. */ }
        }
        activeCompileDirs.delete(lockKey);
        resolve(result);
      };

      // 中文路径转短路径，避免 xelatex 乱码
      const compileDir = toShortPath(compileDirRaw) || compileDirRaw;

      const { spawn } = require('child_process');

      // 编译引擎：xelatex（默认）/ pdflatex / latexmk
      const engineKey = (engine === 'pdflatex' || engine === 'latexmk') ? engine : 'xelatex';
      const binaryPath = path.join(latexEnv.getBinDir(),
        engineKey === 'pdflatex' ? 'pdflatex.exe' : engineKey === 'latexmk' ? 'latexmk.exe' : 'xelatex.exe');

      if (!fs.existsSync(binaryPath)) {
        finish({ success: false, error: '编译引擎 ' + engineKey + ' 未找到，请先在设置中安装/修复 LaTeX 环境' });
        return;
      }

      // 编译前确保 xelatex.fmt 有效（仅 xelatex 需要），避免中文路径下 fmtutil 自动重建乱码
      if (engineKey === 'xelatex' && !latexEnv.isFmtValid()) {
        console.log('[parse] xelatex.fmt 无效，编译前重建...');
        const rebuilt = latexEnv.rebuildFmt();
        if (!rebuilt) {
          console.log('[parse] fmt 重建失败，将尝试继续编译');
        }
      }

      // getLatexEnv() 已过滤外部 TeX 路径，直接使用
      const latexEnvVars = latexEnv.getLatexEnv();
      const env = {
        ...process.env,
        ...latexEnvVars,
        PATH: latexEnvVars.PATH,
        Path: latexEnvVars.PATH,
      };

      console.log('[parse] 编译目录:', compileDir, '| 引擎:', engineKey);

      const pdfPath = path.join(compileDirRaw, texFile.replace(/\.tex$/i, '.pdf'));
      compilePdfPath = pdfPath;
      const pdfMtimeBefore = fs.existsSync(pdfPath) ? fs.statSync(pdfPath).mtimeMs : 0;
      if (fs.existsSync(pdfPath)) {
        const oldPdfStat = fs.lstatSync(pdfPath);
        if (oldPdfStat.isSymbolicLink() || !oldPdfStat.isFile()) {
          finish({ success:false, error:'现有 PDF 不是普通文件；已拒绝编译覆盖。' });
          return;
        }
        compilePdfBackupPath = path.join(os.tmpdir(), 'averis-pdf-before-' + crypto.randomUUID() + '.pdf');
        try {
          fs.copyFileSync(pdfPath, compilePdfBackupPath, fs.constants.COPYFILE_EXCL);
          hadOriginalPdf = true;
        } catch (backupError) {
          try { if (fs.existsSync(compilePdfBackupPath)) fs.unlinkSync(compilePdfBackupPath); } catch (_) {}
          compilePdfBackupPath = '';
          finish({ success:false, error:'无法保存编译前 PDF 安全副本，已中止编译：' + backupError.message });
          return;
        }
      }

      // 首次编译清理中间文件；后续编译保留 .aux/.toc 等交叉引用数据（加速二次排版）
      const auxPath = path.join(compileDirRaw, texFile.replace(/\.tex$/i, '.aux'));
      if (!fs.existsSync(auxPath)) cleanAuxFiles(compileDirRaw, texFile);

      // latexmk 自带多轮编译；xelatex/pdflatex 需要手动跑两遍
      const useLatexmk = engineKey === 'latexmk';
      const args = useLatexmk
        ? ['-xelatex', '-interaction=nonstopmode', texFile]
        : ['-interaction=nonstopmode', '-halt-on-error', texFile];

      const checkPdf = (label) => {
        if (fs.existsSync(pdfPath) && fs.statSync(pdfPath).mtimeMs > pdfMtimeBefore) {
          finish({ success: true, pdfPath });
        } else if (fs.existsSync(pdfPath)) {
          finish({ success: false, error: label + '未生成新 PDF（源文件可能有 LaTeX 错误）' });
        } else {
          finish({ success: false, error: label + '未生成 PDF' });
        }
      };

      // 直接 spawn 引擎二进制 + cwd 选项（Node.js 通过 Unicode API 传路径，避免 cmd code page 乱码）
      const runOne = (cb) => {
        const proc = spawn(binaryPath, args, {
          // 编译超时 10 分钟：数模论文最多 50~60 页，正常几分钟内完成；放宽避免大论文被杀留下半截 PDF
          //   （"编译到一半就不编译了"）。内容是否损坏由下载/预览前的 isPdfValid（%PDF-+%%EOF）把关，这里避免误杀。
          timeout: 600000,
          env: env,
          cwd: compileDirRaw,
          stdio: ['pipe', 'pipe', 'pipe']
        });
        procMgr.track(proc);
        let stdout = '';
        let stderr = '';
        let settled = false;
        const done = (code, out) => { if (!settled) { settled = true; cb(code, out); } };
        proc.stdout.on('data', d => stdout += d);
        proc.stderr.on('data', d => stderr += d);
        proc.on('error', (err) => done(1, 'Fatal error: ' + err.message));
        proc.on('close', (code) => done(code, stderr || stdout));
      };

      runOne((code1, out1) => {
        // xelatex 有警告（Overfull \hbox、Missing character 等）时也会返回 exit code 1，
        //   但 PDF 可能已成功生成。非零退出码时先检查 PDF 是否存在，存在则视为成功。
        if (code1 !== 0) {
          // 检查是否有致命错误（真正导致 PDF 未生成的错误）
          const hasFatalError = (out1 || '').includes('! ') || (out1 || '').includes('Fatal error');
          if (hasFatalError || !fs.existsSync(pdfPath) || fs.statSync(pdfPath).mtimeMs <= pdfMtimeBefore) {
            finish({ success: false, error: (out1 || engineKey + ' 编译失败').trim().slice(-1200) });
            return;
          }
          console.log('[parse] 编译有警告但 PDF 已生成，继续处理');
        }
        // 快速编译 / latexmk：只跑一轮
        if (singlePass || useLatexmk) {
          checkPdf(engineKey + ' ');
          return;
        }
        // 完整编译跑第二次（用于最终输出）
        runOne((code2, out2) => {
          // 同样处理第二次编译的非零退出码
          if (code2 !== 0) {
            const hasFatalError2 = (out2 || '').includes('! ') || (out2 || '').includes('Fatal error');
            if (hasFatalError2 || !fs.existsSync(pdfPath) || fs.statSync(pdfPath).mtimeMs <= pdfMtimeBefore) {
              finish({ success: false, error: (out2 || engineKey + ' 第二次编译失败').trim().slice(-1200) });
              return;
            }
            console.log('[parse] 第二次编译有警告但 PDF 已生成，继续处理');
          }
          checkPdf(engineKey + ' 第二次');
        });
      });
    });
  });

  // 保存模板前「编译测试」：把选定的求解规则+模板格式组装成临时工作区，快速跑一遍 xelatex，
  //   编译能生成非空 PDF 才算通过，通了才允许保存模板（避免存进去一个编译不过的坏模板）。
  ipcMain.handle('test-compile-template', async (event, { solveScheme, paperFormat } = {}) => {
    let workDir = '';
    try {
      if (!ctx.rulesLib) return { ok: false, error: '规则库不可用' };
      const os = require('os');
      workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'parse-test-'));
      const as = ctx.rulesLib.assembleWorkspace(workDir, { solveScheme, paperFormat });
      if (!as || !as.ok) return { ok: false, error: (as && as.error) || '模板组装失败' };
      const paperDir = path.join(workDir, '论文');
      const texFile = '论文.tex';
      const texPath = path.join(paperDir, texFile);
      if (!fs.existsSync(texPath)) return { ok: false, error: '未找到主文件 ' + texFile };

      const bin = path.join(latexEnv.getBinDir(), 'xelatex.exe');
      if (!fs.existsSync(bin)) return { ok: false, error: 'LaTeX 编译引擎未找到，请先在设置中安装/修复' };
      if (!latexEnv.isFmtValid()) { try { latexEnv.rebuildFmt(); } catch (_) {} }

      const envVars = latexEnv.getLatexEnv();
      const env = { ...process.env, ...envVars, PATH: envVars.PATH, Path: envVars.PATH };
      const pdfPath = texPath.replace(/\.tex$/, '.pdf');
      try { if (fs.existsSync(pdfPath)) fs.rmSync(pdfPath); } catch (_) {} // 清旧 PDF，确保按新生成判定

      const { spawn } = require('child_process');
      const result = await new Promise((resolve) => {
        const proc = spawn(bin, ['-interaction=nonstopmode', '-halt-on-error', texFile], { env, cwd: paperDir, stdio: ['pipe', 'pipe', 'pipe'] });
        procMgr.track(proc);
        let out = '';
        let settled = false;
        const finish = (val) => { if (!settled) { settled = true; try { proc.kill(); } catch (_) {} resolve(val); } };
        proc.stdout.on('data', d => out += d);
        proc.stderr.on('data', d => out += d);
        proc.on('error', (err) => finish({ ok: false, error: err.message }));
        proc.on('close', () => {
          if (fs.existsSync(pdfPath) && fs.statSync(pdfPath).size > 0) { finish({ ok: true }); return; }
          finish({ ok: false, error: '编译测试未通过（未生成 PDF）。' + String(out).trim().slice(-700) });
        });
      });
      return result;
    } catch (e) { return { ok: false, error: e.message }; }
    finally { if (workDir) { try { fs.rmSync(workDir, { recursive: true, force: true }); } catch (_) {} } }
  });

  // 拼接器右上角「下载」：把当前模板（封面 + cls + fonts + 各章 .tex，按组成顺序）聚合后打成 zip 下载
  ipcMain.handle('download-template-zip', async (event, { name, main, sections, solveScheme } = {}) => {
    let workDir = '';
    try {
      if (!ctx.rulesLib) return { success: false, error: '规则库不可用' };
      const os = require('os');
      workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'parse-dl-'));
      const as = ctx.rulesLib.assembleWorkspace(workDir, { solveScheme: solveScheme || 'parse内置', paperFormat: main || name || '高教社杯', main, composition: sections });
      if (!as || !as.ok) return { success: false, error: (as && as.error) || '模板聚合失败' };
      const win = ctx.getMainWindow ? ctx.getMainWindow() : null;
      const saveOpts = { title: '保存模板压缩包', defaultPath: (name || '模板') + '.zip', buttonLabel: '保存', filters: [{ name: 'ZIP', extensions: ['zip'] }] };
      // win 可能为空（如后台/无主窗口），传给 showSaveDialog 时用缺省焦点窗口
      const save = win ? await dialog.showSaveDialog(win, saveOpts) : await dialog.showSaveDialog(saveOpts);
      if (save.canceled || !save.filePath) return { success: false, canceled: true };
      const archiver = require('archiver');
      const output = fs.createWriteStream(save.filePath);
      const archive = archiver('zip', { zlib: { level: 9 } });
      const done = new Promise((resolve, reject) => { output.on('close', resolve); output.on('error', reject); archive.on('error', reject); });
      archive.pipe(output);
      archive.directory(path.join(workDir, '论文'), false); // 聚合后的模板根（.tex + cls + fonts，平铺）
      await archive.finalize();
      await done;
      return { success: true, path: save.filePath };
    } catch (e) { return { success: false, error: e.message }; }
    finally { if (workDir) { try { fs.rmSync(workDir, { recursive: true, force: true }); } catch (_) {} } }
  });

  // 查找项目中的主 tex 文件（优先 论文.tex）
  // 搜索顺序：论文/ 子目录 → 项目根目录 → 递归子目录
  ipcMain.handle('find-tex-file', async (event, projectPath) => {
    try {
      // 辅助函数：在目录中找主 tex
      const findInDir = (dir) => {
        if (!fs.existsSync(dir)) return null;
        const files = fs.readdirSync(dir).filter(f => f.endsWith('.tex'));
        if (!files.length) return null;
        return files.find(f => f === '论文.tex') || files.find(f => f === 'main.tex') || files[0];
      };

      // 1. 优先在 论文/ 子目录找（任务同步的项目结构）
      const paperDir = path.join(projectPath, '论文');
      let mainFile = findInDir(paperDir);
      if (mainFile) return { success: true, texPath: path.join(paperDir, mainFile) };

      // 2. 在项目根目录找（手动新建的项目结构）
      mainFile = findInDir(projectPath);
      if (mainFile) return { success: true, texPath: path.join(projectPath, mainFile) };

      // 3. 递归搜索子目录（兼容其他结构）
      const searchRecursive = (dir, depth) => {
        if (depth > 3) return null;
        let entries;
        try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return null; }
        for (const entry of entries) {
          if (entry.name.startsWith('.') || entry.name === 'build' || entry.name === '求解') continue;
          const full = path.join(dir, entry.name);
          if (entry.isFile() && entry.name.endsWith('.tex')) return full;
          if (entry.isDirectory()) {
            const found = searchRecursive(full, depth + 1);
            if (found) return found;
          }
        }
        return null;
      };
      const found = searchRecursive(projectPath, 0);
      if (found) return { success: true, texPath: found };

      return { success: false, error: '未找到 tex 文件' };
    } catch(e) {
      return { success: false, error: e.message };
    }
  });

  // AI LaTeX 报错分析（流式推送，支持用户取消）
  let activeAiStream = null;
  let aiFixAborted = false;
  ipcMain.on('ai-analyze-latex', async (event, { prompt, apiBase, apiKey, apiModel }) => {
    const sender = event.sender;
    try {
      const Anthropic = require('@anthropic-ai/sdk');
      const client = new Anthropic({ baseURL: apiBase || 'https://api.anthropic.com', apiKey });
      const stream = client.messages.stream({
        model: apiModel || CONFIG.defaultModel,
        max_tokens: 4096,
        messages: [{ role: 'user', content: prompt }],
      });

      activeAiStream = stream;
      aiFixAborted = false;
      let fullText = '';

      const clearActive = () => { if (activeAiStream === stream) activeAiStream = null; };

      stream.on('text', (delta) => {
        if (aiFixAborted) return;
        fullText += delta;
        sender.send('ai-fix-chunk', { delta, fullText });
      });

      stream.on('end', () => {
        clearActive();
        if (aiFixAborted) return;
        sender.send('ai-fix-done', { text: fullText, success: true });
      });

      stream.on('error', (err) => {
        clearActive();
        const cancelled = aiFixAborted || /abort|cancel/i.test(err.message || '');
        sender.send('ai-fix-done', { text: fullText, success: !cancelled, error: cancelled ? '用户取消' : err.message });
      });
    } catch(e) {
      sender.send('ai-fix-done', { text: '', success: false, error: e.message });
    }
  });
  // 用户取消 AI 修复：中止正在运行的流，渲染端收到 success:false + error='用户取消'
  ipcMain.on('abort-ai-fix', () => {
    aiFixAborted = true;
    if (activeAiStream) { try { activeAiStream.abort(); } catch {} }
  });
}

module.exports = { register };
