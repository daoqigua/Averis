// parse — 写作面板 IPC 处理器
const { ipcMain } = require('electron');
const writeService = require('../services/write');

function register(ctx) {
  // getRootDir 缺失时回退 userData（打包后 cwd 常是只读的 Program Files，不能写项目）
  const getRootDir = () => {
    if (ctx.getRootDir) return ctx.getRootDir();
    try {
      const { app } = require('electron');
      return app.isPackaged ? app.getPath('userData') : process.cwd();
    } catch { return process.cwd(); }
  };

  // 列出所有写作项目
  ipcMain.handle('write-list-projects', async () => {
    try {
      const projects = writeService.listProjects(getRootDir());
      return { success: true, projects };
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  // 创建新写作项目
  ipcMain.handle('write-create-project', async (event, { projectName }) => {
    try {
      const result = writeService.createProject(getRootDir(), projectName);
      return result;
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  // 打开文件对话框选择 ZIP 并解压
  ipcMain.handle('write-unzip-project', async (event, { projectName }) => {
    try {
      const { dialog } = require('electron');
      const win = ctx.getWindow ? ctx.getWindow() : null;
      const result = await dialog.showOpenDialog(win || require('electron').BrowserWindow.getAllWindows()[0], {
        title: '选择 LaTeX 项目 ZIP 文件',
        filters: [{ name: 'ZIP 压缩包', extensions: ['zip'] }],
        properties: ['openFile'],
      });
      if (result.canceled || !result.filePaths.length) return { success: false, error: '已取消' };
      const zipPath = result.filePaths[0];
      const unzipResult = writeService.unzipProject(getRootDir(), zipPath, projectName);
      return unzipResult;
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  // 获取项目文件树
  ipcMain.handle('write-get-file-tree', async (event, { projectPath }) => {
    try {
      const tree = writeService.getFileTree(projectPath);
      return { success: true, tree };
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  // 获取写作目录路径
  
  // 绘图流程图目录（软件内部专用目录，保存编辑好的流程图 .json）
  ipcMain.handle('flowcharts-get-dir', async () => {
    const fs = require('fs');
    const path = require('path');
    try {
      const root = getRootDir();
      // 绘图存到 Workspace-Extend/flowcharts（与 config.projectsDirName 同步）
      const dir = path.join(root, 'Workspace-Extend', 'flowcharts');
      fs.mkdirSync(dir, { recursive: true });
      return { success: true, path: dir };
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  // 在文件管理器中打开写作项目
  
  // 从任务工作区同步论文和求解目录到写作项目
  ipcMain.handle('write-sync-from-task', async (event, { taskPath, projectName }) => {
    try {
      const fs = require('fs');
      const path = require('path');
      const writeDir = writeService.ensureWriteDir(getRootDir());
      const safeName = (projectName || 'synced').replace(/[<>:"/\\|?*]/g, '_').trim();
      const destPath = path.join(writeDir, safeName);

      // 如果目标已存在，追加时间戳
      let finalPath = destPath;
      if (fs.existsSync(finalPath)) {
        finalPath = path.join(writeDir, safeName + '_' + Date.now().toString(36));
      }
      fs.mkdirSync(finalPath, { recursive: true });

      // 同步论文目录
      const paperDir = path.join(taskPath, '论文');
      if (fs.existsSync(paperDir)) {
        copyDir(paperDir, path.join(finalPath, '论文'));
      }

      // 同步求解目录
      const solveDir = path.join(taskPath, '求解');
      if (fs.existsSync(solveDir)) {
        copyDir(solveDir, path.join(finalPath, '求解'));
      }

      const texFile = writeService.findMainTex(finalPath);
      return {
        success: true,
        name: path.basename(finalPath),
        path: finalPath,
        texFile: texFile ? path.relative(finalPath, texFile) : null,
      };
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  // 全屏展示 PDF：弹出独立窗口，用 Chromium 内置 PDF 查看器显示
  ipcMain.handle('write-open-pdf-window', async (event, pdfPath) => {
    try {
      if (!pdfPath || typeof pdfPath !== 'string') return { success: false, error: '无 PDF 路径' };
      const { BrowserWindow } = require('electron');
      const url = 'file:///' + pdfPath.replace(/\\/g, '/');
      const win = new BrowserWindow({
        width: 900,
        height: 1200,
        title: 'PDF 预览',
        autoHideMenuBar: true,
        backgroundColor: '#525659',
        webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: false },
      });
      await win.loadURL(url);
      return { success: true };
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  // 导出 Word：选保存路径 → LaTeX→docx 管线 → 输出到所选路径（不污染工作区）
  ipcMain.handle('write-export-word', async (event, projectPath) => {
    try {
      if (!projectPath || typeof projectPath !== 'string') return { success: false, error: '缺少项目路径' };
      const { dialog, BrowserWindow } = require('electron');
      const win = event.sender ? event.sender.getOwnerBrowserWindow() : BrowserWindow.getAllWindows()[0];
      const r = await dialog.showSaveDialog(win, {
        title: '导出 Word',
        defaultPath: '论文.docx',
        filters: [{ name: 'Word 文档', extensions: ['docx'] }],
      });
      if (r.canceled || !r.filePath) return { success: false, error: '已取消' };
      const wordExport = require('../services/word-export');
      const sendLog = (m) => { try { if (win && !win.isDestroyed()) win.webContents.send('word-export-log', m); } catch {} };
      sendLog('开始导出...');
      const result = await wordExport.exportWord(projectPath, r.filePath, sendLog);
      if (result && result.success) sendLog('导出完成');
      return result;
    } catch (e) {
      return { success: false, error: e.message };
    }
  });
}

function copyDir(src, dest) {
  const fs = require('fs');
  const path = require('path');
  if (!fs.existsSync(dest)) fs.mkdirSync(dest, { recursive: true });
  const entries = fs.readdirSync(src, { withFileTypes: true });
  for (const entry of entries) {
    const s = path.join(src, entry.name);
    const d = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDir(s, d);
    } else {
      fs.copyFileSync(s, d);
    }
  }
}

module.exports = { register };
