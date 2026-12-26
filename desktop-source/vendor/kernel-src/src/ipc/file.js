// parse — 文件操作 IPC 路由
const { ipcMain, dialog, shell } = require('electron');
const fileService = require('../services/file');

function register(ctx) {
  fileService.init(ctx);

  // 协作态路径判定：与 ipc/collab.js 一致，用于把编辑器的保存/读取路由到协同同步链路
  const collabServerRef = require('../services/collab-server');
  const collabClientRef = require('../services/collab-client');
  const _collabNorm = (p) => String(p || '').replace(/\\/g, '/').toLowerCase();
  const _collabIsHosted = (filePath) => {
    try {
      const hs = collabServerRef.hostStatus && collabServerRef.hostStatus();
      return !!(hs && hs.active && hs.project && filePath && _collabNorm(filePath).indexOf(_collabNorm(hs.project.path)) === 0);
    } catch (_) { return false; }
  };
  const _collabIsJoined = (filePath) => {
    try {
      const cs = collabClientRef.getClientState && collabClientRef.getClientState();
      if (!cs || !cs.active || !filePath) return false;
      const p = _collabNorm(filePath);
      const work = cs.project ? _collabNorm(cs.project.path) : '';
      const server = cs.project ? _collabNorm(cs.project.serverPath) : '';
      return (work && p.indexOf(work) === 0) || (server && p.indexOf(server) === 0);
    } catch (_) { return false; }
  };

  // 路径安全校验（防止任意文件访问）— 在 register 内部定义以访问 ctx
  const pathModule = require('path');
  const osModule = require('os');
  const { isInsideAny } = require('../core/path-guard');
  function isPathAllowed(filePath) {
    if (!filePath || typeof filePath !== 'string') return false;
    const resolved = pathModule.resolve(filePath);
    // 允许的目录：工作区、项目目录、自定义输出、workspace 目录、应用目录、桌面/文档
    const appDir = pathModule.resolve(__dirname, '../..');
    // 桌面/文档用 Electron 的系统重定向路径（OneDrive/换盘后不再指向错误的固定路径），
    //   取不到时再回退 os.homedir() 拼接。
    let desktop = '', documents = '', userData = '';
    try {
      const { app } = require('electron');
      desktop = app.getPath('desktop') || '';
      documents = app.getPath('documents') || '';
      userData = app.getPath('userData') || '';
    } catch {}
    if (!desktop) desktop = pathModule.join(osModule.homedir(), 'Desktop');
    if (!documents) documents = pathModule.join(osModule.homedir(), 'Documents');
    const allowedPrefixes = [
      ctx?.getWorkDir?.(),
      appDir, // 应用根目录（包含 workspace）
      pathModule.join(appDir, 'workspace'),
      desktop,
      documents,
      userData,
      // 协同编译成员端需要把下发的 PDF(base64) 写入系统临时目录再渲染；
      //   若不放行临时目录，write-file-base64 会直接命中 isPathAllowed 拒绝，成员永远看不到 PDF。
      osModule.tmpdir(),
    ].filter(Boolean);
    // 扩展目录放行（打包态下 getBuiltinDir 在 process.resourcesPath，不在 appDir 内）
    try {
      const extService = require('../services/extension');
      allowedPrefixes.push(extService.getBuiltinDir());
      allowedPrefixes.push(extService.getUserExtDir());
    } catch {}
    // 工作区根目录（所有历史任务的父目录）始终放行。
    //   getWorkDir() 只覆盖"当前模板+当前时间戳"派生的单个路径，历史任务目录
    //   workspace/<模板>_<时间戳> 的绝对路径不在其前缀内 → 点击任务卡片时
    //   read-directory-tree / list-dir-files / read-file-content 全被 isPathAllowed
    //   拒绝，文件界面显示"暂无文件"。把 workspace 根目录纳入前缀即可覆盖全部历史任务。
    try {
      const wsRoots = ctx?.workspace && typeof ctx.workspace.getWorkspaceRoots === 'function'
        ? ctx.workspace.getWorkspaceRoots()
        : [(ctx?.workspace && ctx.workspace.workspaceDir) ||
          (ctx?.projectsDir ? pathModule.join(pathModule.dirname(ctx.projectsDir), 'workspace') : '')];
      for (const root of wsRoots) if (root) allowedPrefixes.push(root);
    } catch {}
    // 规则库（rules-library）路径放行：右栏编辑器需读/写/删求解规则与模板格式源文件。
    //   与 services/file.js 的 isPathSafe 白名单保持一致。
    try {
      const rlBase = ctx?.rulesLib && typeof ctx.rulesLib.getBaseDir === 'function' ? ctx.rulesLib.getBaseDir() : '';
      if (rlBase) allowedPrefixes.push(rlBase);
    } catch {}
    try {
      allowedPrefixes.push(pathModule.join(pathModule.resolve(__dirname, '..', '..'), 'rules-library'));
    } catch {}
    // 按路径段边界比较，避免 "D:\a\parse" 误放行 "D:\a\parse-evil\..." 这类前缀伪装路径。
    return isInsideAny(resolved, allowedPrefixes);
  }

  ipcMain.handle('open-file-dialog', async (event, options) => {
    const dialogOptions = {
      title: options.title || '选择文件',
      properties: options.properties || ['openFile', 'multiSelections'],
    };
    if (options.filters && options.filters.length > 0) {
      dialogOptions.filters = options.filters;
    }
    const result = await dialog.showOpenDialog(dialogOptions);
    return result.canceled ? [] : result.filePaths;
  });

  ipcMain.handle('open-folder-dialog', async (event, options) => {
    const dialogOptions = {
      title: options?.title || '选择文件夹',
      properties: ['openDirectory'],
      filters: options?.filters || [],
    };
    if (options?.defaultPath) dialogOptions.defaultPath = options.defaultPath;
    const result = await dialog.showOpenDialog(dialogOptions);
    return result.canceled ? [] : result.filePaths;
  });

  ipcMain.handle('prepare-workspace', async (_event, options) => {
    try { return fileService.prepareWorkspace(options); }
    catch (err) { return { success: false, error: err.message }; }
  });

  ipcMain.handle('copy-file-to-project', async (event, { filePath, targetDir }) => {
    try { return fileService.copyFileToProject(filePath, targetDir); }
    catch (err) { return { success: false, error: err.message }; }
  });

  ipcMain.handle('copy-folder-to-project', async (event, { folderPath, targetDir }) => {
    try { return fileService.copyFolderToProject(folderPath, targetDir); }
    catch (err) { return { success: false, error: err.message }; }
  });

  // 把「拖入的文件夹」复制到规则库内某一目录（求解规则/模板格式源库用）。
  //   供右栏求解规则编辑器拖拽导入用：源路径来自系统拖拽（用户明确意图），
  //   目标目录必须是允许的规则库路径。
  ipcMain.handle('copy-folder-to-dir', async (event, { folderPath, destDir } = {}) => {
    try {
      const fs = require('fs');
      const path = require('path');
      if (!folderPath || typeof folderPath !== 'string') return { success: false, error: '源路径无效' };
      if (!destDir || typeof destDir !== 'string') return { success: false, error: '目标目录无效' };
      if (!isPathAllowed(destDir)) return { success: false, error: '目标路径不在允许范围内' };
      if (!fs.existsSync(destDir) || !fs.statSync(destDir).isDirectory()) return { success: false, error: '目标目录不存在' };
      if (!fs.existsSync(folderPath) || !fs.statSync(folderPath).isDirectory()) return { success: false, error: '源文件夹不存在' };
      const folderName = path.basename(folderPath);
      if (!folderName || folderName.startsWith('.')) return { success: false, error: '无效的文件夹名称' };
      const destPath = path.join(destDir, folderName);
      if (fs.existsSync(destPath)) return { success: false, error: '已存在同名文件夹：' + folderName };
      fs.cpSync(folderPath, destPath, { recursive: true });
      let fileCount = 0;
      function count(d, depth) {
        if (depth > 8) return;
        for (const e of fs.readdirSync(d, { withFileTypes: true })) {
          if (e.name.startsWith('.')) continue;
          if (e.isFile()) fileCount++;
          else if (e.isDirectory()) count(path.join(d, e.name), depth + 1);
        }
      }
      count(destPath, 0);
      return { success: true, destPath, folderName, fileCount };
    } catch (err) { return { success: false, error: err.message }; }
  });

  
  
  ipcMain.handle('remove-project-file', async (event, { filePath, targetDir }) => {
    try { return fileService.removeProjectFile(filePath, targetDir); }
    catch (err) { return { success: false, error: err.message }; }
  });

  ipcMain.handle('read-directory-tree', async (event, { dirPath, maxDepth = 5, options }) => {
    // 安全校验：限制只能访问允许的目录
    if (!isPathAllowed(dirPath)) return { success: false, error: '路径不在允许范围内', files: [] };
    return fileService.readDirectoryTree(dirPath, maxDepth, options);
  });

  ipcMain.handle('list-dir-files', async (event, dirPath) => {
    // 安全校验：限制只能访问允许的目录
    if (!isPathAllowed(dirPath)) return { files: [], error: '路径不在允许范围内' };
    try {
      const fs = require('fs');
      const path = require('path');
      if (!fs.existsSync(dirPath)) return { files: [] };
      const files = [];
      let fileCount = 0;
      const MAX_FILES = 1000; // 限制最大文件数
      function scanDir(dir) {
        if (fileCount >= MAX_FILES) return;
        const entries = fs.readdirSync(dir, { withFileTypes: true });
        for (const entry of entries) {
          if (fileCount >= MAX_FILES) break;
          const full = path.join(dir, entry.name);
          if (entry.isFile()) {
            let size = 0;
            try { size = fs.statSync(full).size; } catch {}
            files.push({ name: entry.name, path: full, size });
            fileCount++;
          } else if (entry.isDirectory() && !entry.name.startsWith('.')) {
            scanDir(full);
          }
        }
      }
      scanDir(dirPath);
      return { files };
    } catch (err) {
      return { files: [], error: err.message };
    }
  });

  
  // 用 sharp 渲染 PDF 的多个页面为 base64 PNG
  
  ipcMain.handle('read-file-content', async (event, filePath, options) => {
    // 安全校验：限制只能访问允许的目录
    // trusted=true 时跳过检查（用于系统文件对话框选择的文件）
    if (!options?.trusted && !isPathAllowed(filePath)) return { success: false, error: '路径不在允许范围内' };
    const maxBytes = Number.isSafeInteger(options?.maxBytes) && options.maxBytes > 0
      ? Math.min(options.maxBytes, 8 * 1024 * 1024) : undefined;
    return fileService.readFileContent(filePath, maxBytes ? { maxBytes } : undefined);
  });

  // 按 base64 读任意用户选择的文件（绘图插入图片用；路径由系统对话框选择，视为可信）
  ipcMain.handle('read-file-base64', async (event, filePath) => {
    try {
      const fs = require('fs');
      const pathM = require('path');
      if (!filePath || !fs.existsSync(filePath)) return { success: false, error: '文件不存在' };
      const buf = fs.readFileSync(filePath);
      const ext = pathM.extname(filePath).slice(1).toLowerCase();
      const mime = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', bmp: 'image/bmp' }[ext] || 'image/png';
      return { success: true, dataUrl: 'data:' + mime + ';base64,' + buf.toString('base64') };
    } catch (e) { return { success: false, error: e.message }; }
  });

  ipcMain.handle('write-file-content', async (event, filePath, content, options) => {
    // 安全校验：仅校验"非用户确认"的路径。
    //   options.trusted=true 表示该路径来自系统"另存为"对话框（用户已确认），视为可信，不再拦截。
    //   （否则用户把新文件存到"下载"等不在白名单的目录时会被拒，导致"另存为"看似成功实际没落盘。）
    if (!options?.trusted && !isPathAllowed(filePath)) return { success: false, error: '路径不在允许范围内' };
    // 协作态下写入必须走协同同步链路（否则成员只写本地、主机收不到 save-file，数据永远不同步）
    //   若文件尚未存在（新建），走 create-file 广播；已存在（编辑保存）走 save-file。
    //   （用户另存为的可信路径，不参与协作路由。）
    if (!options?.trusted) {
      try {
        const fs = require('fs');
        if (_collabIsJoined(filePath)) {
          if (!fs.existsSync(filePath)) collabClientRef.createFile(filePath, content, false);
          else collabClientRef.saveFile(filePath, content, false);
          return { success: true };
        }
        if (_collabIsHosted(filePath)) {
          if (!fs.existsSync(filePath)) collabServerRef.hostCreateFile(filePath, content, false);
          else collabServerRef.hostSaveFile(filePath, content, false);
          return { success: true };
        }
      } catch (_) {}
    }
    return fileService.writeFileContent(filePath, content, options);
  });

  ipcMain.handle('write-file-base64', async (event, filePath, base64, options) => {
    if (!options?.trusted && !isPathAllowed(filePath)) return { success: false, error: '路径不在允许范围内' };
    // 协作态二进制写入同样走同步链路（新建走 create-file，已存在走 save-file）
    if (!options?.trusted) {
      try {
        const fs = require('fs');
        if (_collabIsJoined(filePath)) {
          if (!fs.existsSync(filePath)) collabClientRef.createFile(filePath, base64, true);
          else collabClientRef.saveFile(filePath, base64, true);
          return { success: true };
        }
        if (_collabIsHosted(filePath)) {
          if (!fs.existsSync(filePath)) collabServerRef.hostCreateFile(filePath, base64, true);
          else collabServerRef.hostSaveFile(filePath, base64, true);
          return { success: true };
        }
      } catch (_) {}
    }
    return fileService.writeFileBase64(filePath, base64, options);
  });

  
  ipcMain.handle('open-in-finder', async (event, dirPath) => {
    if (!fileService.isPathSafe(dirPath)) return { success: false, error: '路径不在允许范围内' };
    try { await shell.openPath(dirPath); return { success: true }; }
    catch (err) { return { success: false, error: err.message }; }
  });

  
  // 保存文件对话框
  ipcMain.handle('save-file-dialog', async (event, defaultName) => {
    const win = ctx.getMainWindow();
    const result = await dialog.showSaveDialog(win, {
      defaultPath: defaultName,
      filters: [{ name: 'All Files', extensions: ['*'] }]
    });
    return result;
  });

  // 保存二进制文件（对话框选路径 + 直接写入 base64/dataUrl）：绘图导出 PNG 用
  ipcMain.handle('save-binary-dialog', async (event, opts) => {
    try {
      const fs = require('fs');
      const win = ctx.getMainWindow();
      const ext = (opts && opts.extensions && opts.extensions[0]) || 'png';
      const result = await dialog.showSaveDialog(win, {
        defaultPath: (opts && opts.defaultName) || ('file.' + ext),
        filters: [{ name: '保存文件', extensions: [ext] }],
      });
      if (result.canceled || !result.filePath) return { success: false, error: '已取消' };
      let filePath = result.filePath;
      if (ext && !new RegExp('\\.' + ext + '$', 'i').test(filePath)) filePath += '.' + ext;
      const raw = String((opts && opts.base64) || '');
      const b64 = raw.indexOf('data:') === 0 ? (raw.split(',')[1] || '') : raw;
      const buf = Buffer.from(b64, 'base64');
      if (!buf.length) return { success: false, error: '导出内容为空' };
      fs.writeFileSync(filePath, buf);
      // 校验写入结果：防止"已保存"但文件实际未落盘/被写为空文件
      try {
        const st = fs.statSync(filePath);
        if (!st.isFile() || st.size <= 0) return { success: false, error: '保存内容为空或未写入' };
      } catch (e) { return { success: false, error: '保存写入失败：' + e.message }; }
      // 已通过系统"另存为"对话框选择路径，用户知道文件在哪，不再自动弹资源管理器
      return { success: true, path: filePath };
    } catch (err) { return { success: false, error: err.message }; }
  });

  // 保存文本文件（对话框选路径 + 直接写入）：路径由用户通过系统对话框选择，视为可信
  ipcMain.handle('save-text-dialog', async (event, opts) => {
    try {
      const fs = require('fs');
      const win = ctx.getMainWindow();
      const ext = (opts && opts.extensions && opts.extensions[0]) || 'svg';
      const result = await dialog.showSaveDialog(win, {
        defaultPath: (opts && opts.defaultName) || ('file.' + ext),
        filters: [{ name: '保存文件', extensions: [ext] }],
      });
      if (result.canceled || !result.filePath) return { success: false, error: '已取消' };
      let filePath = result.filePath;
      if (ext && !new RegExp('\\.' + ext + '$', 'i').test(filePath)) filePath += '.' + ext;
      const text = String((opts && opts.content) || '');
      if (!text.length) return { success: false, error: '导出内容为空' };
      fs.writeFileSync(filePath, text, 'utf-8');
      // 校验写入结果：防止"已保存"但文件实际未落盘/被写为空文件
      try {
        const st = fs.statSync(filePath);
        if (!st.isFile() || st.size <= 0) return { success: false, error: '保存内容为空或未写入' };
      } catch (e) { return { success: false, error: '保存写入失败：' + e.message }; }
      // 已通过系统"另存为"对话框选择路径，用户知道文件在哪，不再自动弹资源管理器
      return { success: true, path: filePath };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  // 复制文件到指定路径
  // 代码工作台：扫描输出文件（图片/表格）含修改时间，用于输出记录里展示产物卡片
  ipcMain.handle('scan-output-files', async (event, { dirPath, sinceMs }) => {
    if (!isPathAllowed(dirPath)) return { success: false, error: '路径不在允许范围内', files: [] };
    try {
      const fsM = require('fs');
      const pathM = require('path');
      const exts = /\.(png|jpe?g|gif|svg|webp|csv|xlsx?)$/i;
      const out = [];
      function scan(dir, depth) {
        if (depth > 4) return;
        let entries;
        try { entries = fsM.readdirSync(dir, { withFileTypes: true }); } catch { return; }
        for (const e of entries) {
          if (e.name.startsWith('.')) continue;
          const full = pathM.join(dir, e.name);
          if (e.isDirectory()) scan(full, depth + 1);
          else if (exts.test(e.name)) {
            try {
              const st = fsM.statSync(full);
              if (!sinceMs || st.mtimeMs >= sinceMs) out.push({ path: full, name: e.name, mtime: st.mtimeMs, size: st.size });
            } catch {}
          }
        }
      }
      scan(dirPath, 0);
      out.sort((a, b) => b.mtime - a.mtime);
      return { success: true, files: out.slice(0, 100) };
    } catch (e) { return { success: false, error: e.message, files: [] }; }
  });

  // 代码工作台「加载」：直接扫描工作区任务目录（不依赖 DB 提交记录，保证历史任务都可见）
  ipcMain.handle('list-workspace-tasks', async () => {
    try {
      const pathM = require('path');
      const fsM = require('fs');
      const wsRoots = ctx?.workspace && typeof ctx.workspace.getWorkspaceRoots === 'function'
        ? ctx.workspace.getWorkspaceRoots().slice()
        : [ctx?.projectsDir ? pathM.join(pathM.dirname(ctx.projectsDir), 'workspace') : ''];
      // Averis：默认工作区也扫描（设置自定义保存目录之前的原始求解任务）
      try {
        const dr = ctx?.workspace && typeof ctx.workspace.getDefaultWorkspaceRoot === 'function' ? ctx.workspace.getDefaultWorkspaceRoot() : '';
        if (dr && wsRoots.indexOf(dr) < 0) wsRoots.push(dr);
      } catch {}
      const dirs = [];
      for (const wsRoot of wsRoots.filter(Boolean)) {
        if (!fsM.existsSync(wsRoot)) continue;
        for (const d of fsM.readdirSync(wsRoot, { withFileTypes: true })) {
          if (!d.isDirectory() || d.name.startsWith('.') || d.name.startsWith('_')) continue;
          dirs.push({ d, pp: pathM.join(wsRoot, d.name) });
        }
      }
      const tasks = dirs.map(({ d, pp }) => {
          // 目录名格式：模板名_日期_时间 → 显示名取模板名
          const match = d.name.match(/^(.+?)_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}$/);
          let name = match ? match[1] : d.name;
          // 尝试读状态文件里的项目名（优先 solve 版，老文件兜底）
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
          return { name, dirName: d.name, path: pp, status };
        });
      tasks.sort((a, b) => {
        try { return fsM.statSync(b.path).mtime - fsM.statSync(a.path).mtime; } catch { return 0; }
      });
      return { success: true, tasks };
    } catch (e) { return { success: false, error: e.message, tasks: [] }; }
  });

  // 代码工作台文件管理：创建文件夹 / 删除文件或文件夹
  ipcMain.handle('create-folder', async (event, dirPath) => {
    if (!isPathAllowed(dirPath)) return { success: false, error: '路径不在允许范围内' };
    try {
      const fs = require('fs');
      if (fs.existsSync(dirPath)) return { success: false, error: '已存在同名文件夹' };
      fs.mkdirSync(dirPath, { recursive: false });
      return { success: true };
    } catch (err) { return { success: false, error: err.message }; }
  });

  // 重命名文件/文件夹
  ipcMain.handle('rename-path', async (event, { oldPath, newPath }) => {
    if (!isPathAllowed(oldPath) || !isPathAllowed(newPath)) return { success: false, error: '路径不在允许范围内' };
    try {
      const fs = require('fs');
      if (fs.existsSync(newPath)) return { success: false, error: '目标已存在' };
      fs.renameSync(oldPath, newPath);
      return { success: true };
    } catch (err) { return { success: false, error: err.message }; }
  });

  ipcMain.handle('delete-path', async (event, targetPath) => {
    if (!isPathAllowed(targetPath)) return { success: false, error: '路径不在允许范围内' };
    try {
      const fs = require('fs');
      // 保护：不允许删除工作区/求解等根目录本身
      const base = require('path').resolve(targetPath);
      const wk = ctx.getWorkDir ? require('path').resolve(ctx.getWorkDir()) : '';
      if (wk && (base === wk || base.startsWith(wk + require('path').sep))) {
        // 允许删除工作区内部，但禁止删工作区根
        if (base === wk) return { success: false, error: '不能删除工作区根目录' };
      }
      // 协作态删除必须走协同同步链路：成员侧在 collab-client.deleteFile 里落地镜像后上报
      //   delete-file，主机在 collab-server.handleDeleteFile 里删权威盘并广播 file-deleted
      if (_collabIsJoined(targetPath)) {
        collabClientRef.deleteFile(targetPath);
        return { success: true };
      }
      if (_collabIsHosted(targetPath)) {
        collabServerRef.hostDeleteFile(targetPath);
        return { success: true };
      }
      fs.rmSync(targetPath, { recursive: true, force: true });
      return { success: true };
    } catch (err) { return { success: false, error: err.message }; }
  });

  ipcMain.handle('check-pdf-valid', async (event, filePath) => {
    // PDF 完整性校验：损坏/编译中断的 PDF 预览前返回 false，渲染层改显示空白
    if (!isPathAllowed(filePath)) return false;
    return fileService.isPdfValid(filePath);
  });

  ipcMain.handle('copy-file-to-path', async (event, src, dest) => {
    // 安全校验：仅校验源文件必须在允许范围内。
    //   dest 为用户通过系统"另存为"对话框明确选择的目标路径（已由用户确认），视为可信，不再拦截。
    //   （若用 isPathAllowed(dest) 拦截，用户把文件存到"下载"等不在白名单目录时会被拒，导致"已保存"却找不到文件。）
    if (!isPathAllowed(src)) return { success: false, error: '源路径不在允许范围内' };
    try {
      const fs = require('fs');
      const path = require('path');
      if (!dest || typeof dest !== 'string') return { success: false, error: '目标路径无效' };
      // 确保目标目录存在
      const destDir = path.dirname(dest);
      if (!fs.existsSync(destDir)) fs.mkdirSync(destDir, { recursive: true });
      fs.copyFileSync(src, dest);
      // 校验复制结果：防止"已保存"但文件实际未落盘/被写为空文件
      let st;
      try {
        st = fs.statSync(dest);
        if (!st.isFile() || st.size <= 0) return { success: false, error: '保存内容为空或未写入' };
      } catch (e) { return { success: false, error: '保存写入失败：' + e.message }; }
      // 复制到目标路径是后台数据同步（扫描产物拷贝/规则落盘等），不再自动弹资源管理器
      return { success: true, path: dest };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  // 下载文件：弹「选择文件夹」→ 保留原文件名复制到所选目录（不要求输入文件名）
  ipcMain.handle('download-file', async (event, { src, fileName } = {}) => {
    try {
      const fs = require('fs');
      const path = require('path');
      if (!isPathAllowed(src)) return { success: false, error: '源路径不在允许范围内' };
      if (!fs.existsSync(src)) return { success: false, error: '文件不存在' };
      const win = ctx.getMainWindow();
      let desktop = '';
      try { desktop = require('electron').app.getPath('desktop') || ''; } catch {}
      if (!desktop) desktop = path.join(require('os').homedir(), 'Desktop');
      const folderResult = await dialog.showOpenDialog(win, {
        title: '选择下载文件夹',
        defaultPath: desktop,
        buttonLabel: '下载到这里',
        properties: ['openDirectory', 'createDirectory'],
      });
      if (folderResult.canceled || !folderResult.filePaths || !folderResult.filePaths.length) {
        return { success: false, canceled: true };
      }
      const folder = folderResult.filePaths[0];
      const name = (fileName && String(fileName).trim()) ? path.basename(String(fileName)) : path.basename(src);
      let dest = path.join(folder, name);
      // 同名文件追加序号，避免覆盖
      const ext = path.extname(dest);
      const base = path.basename(dest, ext);
      let i = 1;
      while (fs.existsSync(dest)) { dest = path.join(folder, base + '_' + i + ext); i++; }
      fs.copyFileSync(src, dest);
      // 校验复制结果：防止"下载成功"但文件实际未落盘/被写为空文件
      try {
        const st = fs.statSync(dest);
        if (!st.isFile() || st.size <= 0) return { success: false, error: '下载内容为空或未写入' };
      } catch (e) { return { success: false, error: '下载写入失败：' + e.message }; }
      console.log('[parse] download-file → src=', src, '| dest=', dest);
      // 在系统资源管理器中定位并选中该文件，让用户直接看到下载结果落在哪里
      try { shell.showItemInFolder(dest); } catch {}
      return { success: true, path: dest, folder: folder };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  // 打包下载整个求解项目（求解 + 论文），zip 名 = 项目文件夹名；去掉 Markdown / 规则文件 / 隐藏状态文件
  ipcMain.handle('download-project', async (event, { projectPath } = {}) => {
    try {
      const fs = require('fs');
      const archiver = require('archiver');
      if (!isPathAllowed(projectPath)) return { success: false, error: '项目路径不在允许范围内' };
      if (!fs.existsSync(projectPath)) return { success: false, error: '项目不存在' };
      const win = ctx.getMainWindow();
      let desktop = '';
      try { desktop = require('electron').app.getPath('desktop') || ''; } catch {}
      if (!desktop) desktop = pathModule.join(osModule.homedir(), 'Desktop');
      const folderResult = await dialog.showOpenDialog(win, {
        title: '选择下载文件夹',
        defaultPath: desktop,
        buttonLabel: '下载到这里',
        properties: ['openDirectory', 'createDirectory'],
      });
      if (folderResult.canceled || !folderResult.filePaths || !folderResult.filePaths.length) {
        return { success: false, canceled: true };
      }
      const folder = folderResult.filePaths[0];
      const rootName = pathModule.basename(projectPath);
      const subs = ['求解', '论文'].filter(function(s) {
        try { return fs.existsSync(pathModule.join(projectPath, s)) && fs.statSync(pathModule.join(projectPath, s)).isDirectory(); } catch (e) { return false; }
      });
      if (!subs.length) return { success: false, error: '该项目暂无可打包的求解/论文内容' };
      let dest = pathModule.join(folder, rootName + '.zip');
      let i = 1;
      while (fs.existsSync(dest)) { dest = pathModule.join(folder, rootName + '_' + i + '.zip'); i++; }

      const output = fs.createWriteStream(dest);
      const archive = archiver('zip', { zlib: { level: 9 } });
      const done = new Promise((resolve, reject) => {
        output.on('close', resolve);
        output.on('error', reject);
        archive.on('error', reject);
      });
      archive.pipe(output);

      function zipNode(dirAbs, relDir) {
        const entries = fs.readdirSync(dirAbs, { withFileTypes: true });
        entries.sort((a, b) => (a.name || '').localeCompare(b.name || ''));
        for (const en of entries) {
          const name = en.name;
          if (name.startsWith('.')) continue;
          if (/\.md$/i.test(name)) continue;
          if (/(规范|规则)/.test(name)) continue;
          const abs = pathModule.join(dirAbs, name);
          const rel = relDir ? relDir + '/' + name : name;
          if (en.isDirectory()) {
            archive.append('', { name: rel + '/' });
            zipNode(abs, rel);
          } else if (en.isFile()) {
            archive.file(abs, { name: rel });
          }
        }
      }

      for (const sub of subs) {
        const rel = rootName + '/' + sub;
        archive.append('', { name: rel + '/' });
        zipNode(pathModule.join(projectPath, sub), rel);
      }

      await archive.finalize();
      await done;
      return { success: true, path: dest, folder: folder };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  // 打包下载整个求解规则 / 模板格式文件夹，zip 名 = 文件夹名。
  //   与 download-project 的关键差别：规则库本身就是 Markdown，这里**不能**过滤 .md / 规则文件，
  //   否则打出来的 zip 是空的。只跳过隐藏文件（.git / .DS_Store 之类）。
  ipcMain.handle('download-rule-folder', async (event, { dirPath } = {}) => {
    try {
      const fs = require('fs');
      const archiver = require('archiver');
      if (!isPathAllowed(dirPath)) return { success: false, error: '路径不在允许范围内' };
      if (!fs.existsSync(dirPath)) return { success: false, error: '文件夹不存在' };
      try {
        if (!fs.statSync(dirPath).isDirectory()) return { success: false, error: '目标不是文件夹' };
      } catch (e) { return { success: false, error: '读取文件夹失败：' + e.message }; }

      const win = ctx.getMainWindow();
      let desktop = '';
      try { desktop = require('electron').app.getPath('desktop') || ''; } catch {}
      if (!desktop) desktop = pathModule.join(osModule.homedir(), 'Desktop');
      const folderResult = await dialog.showOpenDialog(win, {
        title: '选择下载文件夹',
        defaultPath: desktop,
        buttonLabel: '下载到这里',
        properties: ['openDirectory', 'createDirectory'],
      });
      if (folderResult.canceled || !folderResult.filePaths || !folderResult.filePaths.length) {
        return { success: false, canceled: true };
      }
      const folder = folderResult.filePaths[0];
      const rootName = pathModule.basename(dirPath);
      let dest = pathModule.join(folder, rootName + '.zip');
      let i = 1;
      while (fs.existsSync(dest)) { dest = pathModule.join(folder, rootName + '_' + i + '.zip'); i++; }

      const output = fs.createWriteStream(dest);
      const archive = archiver('zip', { zlib: { level: 9 } });
      const done = new Promise((resolve, reject) => {
        output.on('close', resolve);
        output.on('error', reject);
        archive.on('error', reject);
      });
      archive.pipe(output);

      let fileCount = 0;
      function zipNode(dirAbs, relDir) {
        const entries = fs.readdirSync(dirAbs, { withFileTypes: true });
        entries.sort((a, b) => (a.name || '').localeCompare(b.name || ''));
        for (const en of entries) {
          const name = en.name;
          if (name.startsWith('.')) continue;
          const abs = pathModule.join(dirAbs, name);
          const rel = relDir ? relDir + '/' + name : name;
          if (en.isDirectory()) {
            archive.append('', { name: rel + '/' });
            zipNode(abs, rel);
          } else if (en.isFile()) {
            archive.file(abs, { name: rel });
            fileCount++;
          }
        }
      }
      archive.append('', { name: rootName + '/' });
      zipNode(dirPath, rootName);

      await archive.finalize();
      await done;
      // 校验 zip 真的落盘了，防止「下载成功」但文件没写出来
      try {
        const zst = fs.statSync(dest);
        if (!zst.isFile() || zst.size <= 0) return { success: false, error: '打包内容为空或未写入' };
      } catch (e) { return { success: false, error: '打包写入失败：' + e.message }; }
      console.log('[parse] download-rule-folder → src=', dirPath, '| dest=', dest, '| files=', fileCount);
      try { shell.showItemInFolder(dest); } catch {}
      return { success: true, path: dest, folder: folder, fileCount: fileCount };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

}

module.exports = { register };
