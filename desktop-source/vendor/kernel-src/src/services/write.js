// parse — 写作项目管理服务
const fs = require('fs');
const path = require('path');
const { execSync, spawnSync } = require('child_process');
const fileService = require('./file');  // 复用章节文件自然排序 chapterCompare

const WRITE_DIR_NAME = 'projects/write';

function getWriteDir(rootDir) {
  return path.join(rootDir || process.cwd(), WRITE_DIR_NAME);
}

// 确保 write 目录存在
function ensureWriteDir(rootDir) {
  const dir = getWriteDir(rootDir);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  return dir;
}

// 列出所有写作项目
function listProjects(rootDir) {
  const writeDir = getWriteDir(rootDir);
  if (!fs.existsSync(writeDir)) return [];
  return fs.readdirSync(writeDir)
    .filter(name => {
      const full = path.join(writeDir, name);
      return fs.statSync(full).isDirectory() && !name.startsWith('.');
    })
    .map(name => {
      const projPath = path.join(writeDir, name);
      const stat = fs.statSync(projPath);
      const texFile = findMainTex(projPath);
      const pdfFile = findMainPdf(projPath);
      return {
        name,
        path: projPath,
        createdAt: stat.birthtimeMs || stat.ctimeMs,
        texFile: texFile ? path.relative(projPath, texFile) : null,
        pdfFile: pdfFile ? path.relative(projPath, pdfFile) : null,
      };
    })
    .sort((a, b) => b.createdAt - a.createdAt);
}

// 创建新写作项目（含标准 LaTeX 模板）
function createProject(rootDir, projectName) {
  if (!projectName || !projectName.trim()) return { success: false, error: '项目名称不能为空' };
  const safeName = projectName.replace(/[<>:"/\\|?*]/g, '_').trim();
  const writeDir = ensureWriteDir(rootDir);
  const projPath = path.join(writeDir, safeName);
  if (fs.existsSync(projPath)) return { success: false, error: '项目已存在' };

  fs.mkdirSync(projPath, { recursive: true });
  // 创建子目录
  fs.mkdirSync(path.join(projPath, 'figures'), { recursive: true });
  fs.mkdirSync(path.join(projPath, 'build'), { recursive: true });

  // 写入标准 LaTeX 模板
  const clsContent = `% parse 标准论文模板
\\NeedsTeXFormat{LaTeX2e}
\\ProvidesClass{format}[parse Standard Paper]
\\LoadClass[a4paper,12pt]{ctexart}

% ── 页面布局 ──
\\RequirePackage[top=2.5cm,bottom=2.5cm,left=2.5cm,right=2.5cm]{geometry}

% ── 数学与符号 ──
\\RequirePackage{amsmath,amssymb,amsfonts}
\\RequirePackage{bm}

% ── 图形与表格 ──
\\RequirePackage{graphicx}
\\RequirePackage{float}
\\RequirePackage{booktabs}
\\RequirePackage{array}
\\RequirePackage{longtable}
\\RequirePackage{multirow}

% ── 双栏 ──
\\RequirePackage{multicol}

% ── 超链接与书签 ──
\\RequirePackage[hidelinks]{hyperref}

% ── 代码列表 ──
\\RequirePackage{listings}
\\lstset{
  basicstyle=\\ttfamily\\small,
  breaklines=true,
  numbers=left,
  numberstyle=\\tiny,
  frame=single
}

% ── 引用 ──
\\RequirePackage{cite}

% ── 页眉页脚 ──
\\RequirePackage{fancyhdr}
\\pagestyle{fancy}
\\fancyhf{}
\\fancyhead[L]{\\leftmark}
\\fancyhead[R]{\\thepage}
\\renewcommand{\\headrulewidth}{0.4pt}

% ── 中文斜体用伪斜体（避免跳到楷体）──
\\setCJKmainfont{SimSun}[AutoFakeSlant=0.25]

\\endinput
`;

  const texContent = `% !TeX program = xelatex
\\documentclass{format}

\\usepackage{graphicx}
\\graphicspath{{figures/}}

% ── 标题信息 ──
\\title{论文标题}
\\author{作者姓名}
\\date{\\today}

\\begin{document}

\\maketitle

\\begin{abstract}
请在此处撰写摘要。
\\end{abstract}

\\section{问题重述}
请在此处撰写问题重述。

\\section{问题分析}
请在此处撰写问题分析。

\\section{模型假设}
请在此处撰写模型假设。

\\section{符号说明}
请在此处撰写符号说明。

\\section{模型建立与求解}
请在此处撰写模型建立与求解。

\\section{模型检验}
请在此处撰写模型检验。

\\section{模型优缺点评价}
请在此处撰写模型优缺点评价。

\\begin{thebibliography}{99}
\\bibitem{ref1} ...
\\end{thebibliography}

\\section*{附录}
请在此处撰写附录。

\\end{document}
`;

  fs.writeFileSync(path.join(projPath, 'format.cls'), clsContent, 'utf-8');
  fs.writeFileSync(path.join(projPath, '论文.tex'), texContent, 'utf-8');

  return {
    success: true,
    name: safeName,
    path: projPath,
    texFile: '论文.tex',
  };
}

// 解压 ZIP 项目
function unzipProject(rootDir, zipPath, projectName) {
  const writeDir = ensureWriteDir(rootDir);
  if (!fs.existsSync(zipPath)) return { success: false, error: 'ZIP 文件不存在' };
  if (!projectName || !projectName.trim()) return { success: false, error: '项目名称不能为空' };

  const safeName = projectName.replace(/[<>:"/\\|?*]/g, '_').trim();
  const projPath = path.join(writeDir, safeName);

  try {
    // 使用 PowerShell 解压（Windows 内置）
    if (process.platform === 'win32') {
      if (fs.existsSync(projPath)) fs.rmSync(projPath, { recursive: true, force: true });
      fs.mkdirSync(projPath, { recursive: true });
      // 用 spawnSync 数组传参，避免字符串插值在路径含单引号/& 时把命令搞错
      const r = spawnSync('powershell.exe', ['-NoProfile', '-Command', 'Expand-Archive', '-LiteralPath', zipPath, '-DestinationPath', projPath, '-Force'], {
        stdio: 'pipe', timeout: 60000, encoding: 'utf-8',
      });
      if (r.status !== 0) {
        throw new Error((r.stderr || r.stdout || '').trim().slice(0, 500) || '解压失败');
      }
    } else {
      // Unix: 使用 unzip
      if (fs.existsSync(projPath)) fs.rmSync(projPath, { recursive: true, force: true });
      fs.mkdirSync(projPath, { recursive: true });
      execSync(`unzip -o "${zipPath}" -d "${projPath}"`, { stdio: 'pipe', timeout: 60000 });
    }
  } catch (e) {
    return { success: false, error: '解压失败: ' + (e.message || e) };
  }

  // 检查解压后是否有嵌套的单目录，若有则扁平化
  try {
    const entries = fs.readdirSync(projPath).filter(n => !n.startsWith('.'));
    if (entries.length === 1) {
      const single = path.join(projPath, entries[0]);
      if (fs.statSync(single).isDirectory()) {
        // 扁平化：移动内容到项目根目录
        const children = fs.readdirSync(single);
        children.forEach(c => {
          fs.renameSync(path.join(single, c), path.join(projPath, c));
        });
        fs.rmdirSync(single);
      }
    }
  } catch (_) {}

  const texFile = findMainTex(projPath);
  return {
    success: true,
    name: safeName,
    path: projPath,
    texFile: texFile ? path.relative(projPath, texFile) : null,
  };
}

// 获取项目文件树
function getFileTree(projectPath) {
  if (!fs.existsSync(projectPath)) return null;
  return readTree(projectPath, projectPath, 4);
}

function readTree(fullPath, basePath, maxDepth) {
  const name = path.basename(fullPath);
  const stat = fs.statSync(fullPath);
  if (!stat.isDirectory()) {
    return { name, type: 'file', path: fullPath, size: stat.size };
  }
  const node = { name, type: 'directory', path: fullPath, children: [] };
  if (maxDepth <= 0) return node;
  try {
    const entries = fs.readdirSync(fullPath).filter(n => !n.startsWith('.') && n !== 'build' && n !== '转word' && !/(规范|规则|求解计划)/.test(n));
    entries.sort((a, b) => {
      const aIsDir = fs.statSync(path.join(fullPath, a)).isDirectory();
      const bIsDir = fs.statSync(path.join(fullPath, b)).isDirectory();
      if (aIsDir && !bIsDir) return -1;
      if (!aIsDir && bIsDir) return 1;
      return fileService.chapterCompare(a, b);  // 章节数字前缀自然排序（10 在 9 后、5.1 在 5 后）
    });
    node.children = entries.map(e => readTree(path.join(fullPath, e), basePath, maxDepth - 1));
  } catch (_) {}
  return node;
}

// 查找主 tex 文件
function findMainTex(projPath) {
  if (!fs.existsSync(projPath)) return null;
  const files = fs.readdirSync(projPath).filter(f => f.endsWith('.tex'));
  const main = files.find(f => f === '论文.tex') || files.find(f => f === 'main.tex') || files[0];
  return main ? path.join(projPath, main) : null;
}

// 查找主 PDF 文件
function findMainPdf(projPath) {
  if (!fs.existsSync(projPath)) return null;
  // 优先在 build 目录查找
  const buildDir = path.join(projPath, 'build');
  const searchDir = fs.existsSync(buildDir) ? buildDir : projPath;
  const files = fs.readdirSync(searchDir).filter(f => f.endsWith('.pdf'));
  const main = files.find(f => f === '论文.pdf') || files.find(f => f === 'main.pdf') || files[0];
  return main ? path.join(searchDir, main) : null;
}

module.exports = {
  getWriteDir,
  ensureWriteDir,
  listProjects,
  createProject,
  unzipProject,
  getFileTree,
  findMainTex,
  findMainPdf,
};
