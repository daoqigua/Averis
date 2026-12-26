// parse — 文件监听器（实时检测新生成的图片/表格）
const path = require('path');
const fs = require('fs');

let _fileWatcher = null;
let _watchedFiles = new Set();

function startFileWatcher(workDir, win) {
  stopFileWatcher();
  const solveDir = path.join(workDir, '求解');
  if (!fs.existsSync(solveDir)) fs.mkdirSync(solveDir, { recursive: true });

  const imageExts = new Set(['.png', '.jpg', '.jpeg', '.gif', '.svg', '.webp']);
  const tableExts = new Set(['.csv', '.xlsx', '.xls']);
  const codeExts = new Set(['.py', '.m', '.r']);

  try {
    _fileWatcher = fs.watch(solveDir, { recursive: true }, (eventType, filename) => {
      if (!filename) return;
      const ext = path.extname(filename).toLowerCase();
      const isImage = imageExts.has(ext);
      const isTable = tableExts.has(ext);
      const isCode = codeExts.has(ext);
      if (!isImage && !isTable && !isCode) return;

      const filePath = path.join(solveDir, filename);
      const fileKey = `${eventType}:${filename}`;
      if (_watchedFiles.has(fileKey)) return;
      _watchedFiles.add(fileKey);
      setTimeout(() => _watchedFiles.delete(fileKey), 1000);

      let fileExists = false, fileSize = 0;
      try {
        if (fs.existsSync(filePath)) {
          const stat = fs.statSync(filePath);
          fileExists = stat.isFile();
          fileSize = stat.size;
        }
      } catch {}
      if (!fileExists) return;

      if (win && !win.isDestroyed()) {
        win.webContents.send('agent-event', {
          type: 'file_update',
          payload: { name: path.basename(filename), path: filePath, size: fileSize, type: isImage ? 'image' : isTable ? 'table' : 'code' }
        });
      }
    });
  } catch (err) { console.error('[FileWatcher] 监听失败:', err); }
}

function stopFileWatcher() {
  if (_fileWatcher) {
    try { _fileWatcher.close(); } catch {}
    _fileWatcher = null;
    _watchedFiles.clear();
  }
}

module.exports = { startFileWatcher, stopFileWatcher };
