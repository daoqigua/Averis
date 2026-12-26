'use strict';

function patchProjectDownload(source) {
  source = source.replace(/\r\n/g, '\n');
  if (source.includes('/* averis-project-zip-v1 */')) return source;
  const startAnchor = '  // 打包下载整个求解项目';
  const endAnchor = '  // 打包下载整个求解规则';
  const start = source.indexOf(startAnchor);
  const end = source.indexOf(endAnchor, start);
  if (start < 0 || end <= start) throw new Error('项目 ZIP 补丁锚点缺失');
  const replacement = `  // 打包下载整个求解项目：求解、论文、结果数据与导出；隐藏/规则/原始输入不进入交付包。 /* averis-project-zip-v1 */
  ipcMain.handle('download-project', async (event, { projectPath } = {}) => {
    let dest = '';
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
      const subs = ['求解', '论文', '数据', '导出'].filter(function(s) {
        try { return fs.existsSync(pathModule.join(projectPath, s)) && fs.statSync(pathModule.join(projectPath, s)).isDirectory(); } catch (e) { return false; }
      });
      if (!subs.length) return { success: false, error: '该项目暂无可打包的求解、论文、结果数据或导出内容' };

      const filesToZip = [];
      let excludedCount = 0;
      function collectFiles(dirAbs, relDir, resultDataOnly) {
        const entries = fs.readdirSync(dirAbs, { withFileTypes: true });
        entries.sort((a, b) => (a.name || '').localeCompare(b.name || ''));
        for (const en of entries) {
          const name = en.name;
          if (name.startsWith('.') || /\\.md$/i.test(name) || /(规范|规则)/.test(name)) { excludedCount++; continue; }
          const abs = pathModule.join(dirAbs, name);
          const rel = relDir + '/' + name;
          if (en.isDirectory()) {
            collectFiles(abs, rel, resultDataOnly);
          } else if (en.isFile()) {
            if (resultDataOnly && !/^result[^/]*\\.(xlsx|xls|csv)$/i.test(name)) { excludedCount++; continue; }
            filesToZip.push({ abs, rel });
          } else {
            throw new Error('项目包含不支持的链接或特殊文件，已停止打包：' + rel);
          }
        }
      }
      for (const sub of subs) collectFiles(pathModule.join(projectPath, sub), rootName + '/' + sub, sub === '数据');
      if (!filesToZip.length) return { success: false, error: '该项目没有可打包文件（已排除隐藏、规则、说明和原始输入文件）' };

      dest = pathModule.join(folder, rootName + '.zip');
      let i = 1;
      while (fs.existsSync(dest)) { dest = pathModule.join(folder, rootName + '_' + i + '.zip'); i++; }
      const output = fs.createWriteStream(dest);
      const archive = archiver('zip', { zlib: { level: 9 } });
      const done = new Promise((resolve, reject) => {
        output.on('close', resolve);
        output.on('error', reject);
        archive.on('error', reject);
        archive.on('warning', reject);
      });
      archive.pipe(output);
      for (const file of filesToZip) archive.file(file.abs, { name: file.rel });
      await archive.finalize();
      await done;
      return { success: true, path: dest, folder: folder, fileCount: filesToZip.length, excludedCount };
    } catch (err) {
      if (dest) { try { require('fs').unlinkSync(dest); } catch (_) {} }
      return { success: false, error: err.message };
    }
  });

`;
  return source.slice(0, start) + replacement + source.slice(end);
}

function patchOpenInFinder(source) {
  source = source.replace(/\r\n/g, '\n');
  if (source.includes('/* averis-open-path-v1 */')) return source;
  const oldText = `    try { await shell.openPath(dirPath); return { success: true }; }
    catch (err) { return { success: false, error: err.message }; }`;
  const newText = `    try {
      const error = await shell.openPath(dirPath);
      if (error) return { success: false, error: String(error) }; /* averis-open-path-v1 */
      return { success: true };
    } catch (err) { return { success: false, error: err.message }; }`;
  if (!source.includes(oldText)) throw new Error('打开目录补丁锚点缺失');
  return source.replace(oldText, newText);
}

module.exports = { patchProjectDownload, patchOpenInFinder };
