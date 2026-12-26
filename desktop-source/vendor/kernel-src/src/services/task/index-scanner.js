// parse — 修改索引生成器
// 用途：求解/修改任务完成时，自动扫描工作区生成「修改索引.md」，
//       建立「求解脚本 ↔ 产出图片/结果 ↔ 论文章节引用」的映射，
//       让修改模式（modify）开工就能按图索骥定位文件，避免盲搜烧上下文。
const path = require('path');
const fs = require('fs');

const INDEX_FILE = '修改索引.md';

function rel(p, base) {
  return path.relative(base, p).replace(/\\/g, '/');
}
function readText(p) {
  try { return fs.readFileSync(p, 'utf-8'); } catch (_) { return ''; }
}
function firstLine(s, fallback) {
  const t = String(s || '').trim().split(/\r?\n/)[0] || '';
  return t || fallback;
}

// 解析 .py：文件级 docstring + 函数清单（含简短说明）
function parsePy(abs, base) {
  const src = readText(abs);
  const lines = src.split(/\r?\n/);
  const funcs = [];
  let cur = null;

  for (let i = 0; i < lines.length; i++) {
    const ln = lines[i];
    const mDef = ln.match(/^def\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(/);
    if (mDef) {
      cur = { name: mDef[1], doc: '' };
      funcs.push(cur);
      for (let j = i + 1; j <= i + 3 && j < lines.length; j++) {
        const d = lines[j].trim();
        const mDoc = d.match(/^(?:"""|''')(.*?)(?:"""|''')?\s*$/);
        if (mDoc) { cur.doc = (mDoc[1] || '').trim(); break; }
        const mOpen = d.match(/^(?:"""|''')(.*)$/);
        if (mOpen) { cur.doc = (mOpen[1] || '').trim(); break; }
        if (d && !d.startsWith('#') && !d.startsWith('def ') && !d.startsWith('@')) break;
      }
    }
  }

  // 文件级 docstring：跳过编码声明/导入/注释，找到第一个 """ ''' 块
  let fileDoc = '';
  const top = lines.slice(0, Math.min(30, lines.length));
  for (let i = 0; i < top.length; i++) {
    const t = top[i].trim();
    const mOpen = t.match(/^(?:"""|''')\s*(.*)$/);
    if (mOpen) {
      fileDoc = (mOpen[1] || '').trim();
      if (!fileDoc) {
        for (let j = i + 1; j < top.length; j++) {
          const nx = top[j].trim();
          if (!nx) continue;
          const mClose = nx.match(/^(.*?)(?:"""|''')\s*$/);
          fileDoc = (mClose ? mClose[1] : nx).trim();
          break;
        }
      }
      break;
    }
    if (t && !t.startsWith('#') && !t.startsWith('import') && !t.startsWith('from')
        && !t.startsWith('sys.path') && !t.startsWith('__future__')) break;
  }

  const figs = [];
  const mRe = /([\w\u4e00-\u9fa5\\/._-]+\.png)/g;
  let mm; while ((mm = mRe.exec(src))) figs.push(mm[1]);

  return { rel: rel(abs, base), fileDoc, funcs, figs };
}

// 解析 .tex：章节标题 + 引用图片 + 图/表注
function parseTex(abs, base) {
  const src = readText(abs);
  const sections = [];
  const figs = [];
  const caps = [];
  const mSec = /\\(sub)?section\*?\{([^}]*)\}/g;
  let mm; while ((mm = mSec.exec(src))) sections.push(mm[2].trim());
  const mFig = /\\includegraphics(?:\[[^\]]*\])?\{([^}]*)\}/g;
  while ((mm = mFig.exec(src))) figs.push(mm[1].trim());
  const mCap = /\\caption\{([^}]*)\}/g;
  while ((mm = mCap.exec(src))) caps.push(mm[1].trim());
  return { rel: rel(abs, base), sections, figs, caps };
}

// 递归收集某目录下指定后缀文件（限制深度，避免扫进深层结果/缓存）
function collectByExt(dir, exts, maxDepth) {
  const out = [];
  const walk = (d, depth) => {
    if (depth > maxDepth) return;
    let entries;
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch (_) { return; }
    for (const e of entries) {
      if (e.name.startsWith('.')) continue;
      const full = path.join(d, e.name);
      if (e.isDirectory()) { walk(full, depth + 1); }
      else {
        const ext = path.extname(e.name).toLowerCase();
        if (exts.includes(ext)) out.push(full);
      }
    }
  };
  walk(dir, 0);
  return out;
}

// 主体：生成索引内容
function buildIndex(workDir) {
  const solveDir = path.join(workDir, '求解');
  const paperDir = path.join(workDir, '论文');
  const lines = [];
  lines.push('# 修改索引');
  lines.push('');
  lines.push('> 本文件由系统自动生成，供「修改模式」开工快速定位文件。每次求解/修改完成时自动刷新。');
  lines.push('> 修改模式开工前先 Read 本文件，直接按条目定位目标源码/章节，禁止盲目全盘搜索。');
  lines.push('');

  // ── 一、求解脚本 ──
  lines.push('## 一、求解脚本');
  lines.push('');
  const pyFiles = fs.existsSync(solveDir)
    ? collectByExt(solveDir, ['.py'], 3).filter(p => !p.includes('__pycache__'))
    : [];
  const pyInfos = pyFiles.map(p => parsePy(p, workDir));
  // _common.py 排最前
  pyInfos.sort((a, b) => (a.rel.includes('_common') ? -1 : b.rel.includes('_common') ? 1 : a.rel.localeCompare(b.rel)));
  if (!pyInfos.length) {
    lines.push('（暂无求解脚本）');
  } else {
    for (const info of pyInfos) {
      lines.push('### ' + info.rel);
      lines.push('- 说明：' + (info.fileDoc ? firstLine(info.fileDoc, '—') : '—'));
      if (info.funcs.length) {
        lines.push('- 函数：');
        for (const f of info.funcs.slice(0, 30)) {
          lines.push('  - `' + f.name + '()`' + (f.doc ? ' —— ' + firstLine(f.doc, '') : ''));
        }
        if (info.funcs.length > 30) lines.push('  - …（共 ' + info.funcs.length + ' 个函数）');
      }
      if (info.figs.length) lines.push('- 代码内引用图片：' + [...new Set(info.figs)].join('、'));
      lines.push('');
    }
  }

  // ── 二、论文 ──
  lines.push('## 二、论文');
  lines.push('');
  const texFiles = fs.existsSync(paperDir) ? collectByExt(paperDir, ['.tex'], 2).sort() : [];
  if (!texFiles.length) {
    lines.push('（暂无论文章节）');
  } else {
    for (const t of texFiles) {
      const info = parseTex(t, workDir);
      lines.push('### ' + info.rel);
      lines.push('- 章节：' + (info.sections.length ? info.sections.join(' \u2192 ') : '—'));
      if (info.figs.length) lines.push('- 引用图片：' + info.figs.join('、'));
      if (info.caps.length) lines.push('- 图/表注：' + [...new Set(info.caps)].slice(0, 10).join('；'));
      lines.push('');
    }
  }

  // ── 三、图片资源 ──
  lines.push('## 三、图片资源');
  lines.push('');
  const pngFiles = [];
  if (fs.existsSync(solveDir)) {
    for (const p of collectByExt(solveDir, ['.png'], 3)) {
      if (path.basename(p).includes('__pycache__')) continue;
      pngFiles.push(p);
    }
  }
  // 构建 图片basename → 来源脚本 映射（同问题目录的 .py 视为来源）
  const pngToScript = {};
  const scriptByDir = {};
  for (const info of pyInfos) {
    const dir = path.dirname(info.rel); // 如 求解/问题一
    scriptByDir[dir] = info.rel;
  }
  for (const p of pngFiles) {
    const r = rel(p, workDir);
    const dir = path.dirname(r); // 如 求解/问题一/图片
    // 向上找问题目录（去掉 /图片）
    const probDir = dir.replace(/\/图片$/, '');
    pngToScript[path.basename(p)] = scriptByDir[probDir] || '';
  }
  // 构造 图片basename → 引用它的tex 映射（去 _bw 后缀后按 basename 匹配）
  const pngToTex = {};
  for (const t of texFiles) {
    const info = parseTex(t, workDir);
    const texRel = info.rel;
    for (const f of info.figs) {
      const base = path.basename(f.trim()).replace(/\\/g, '/');
      (pngToTex[base] = pngToTex[base] || []).push(texRel);
    }
  }
  if (!pngFiles.length) {
    lines.push('（暂无图片）');
  } else {
    const sortedPng = pngFiles.map(p => rel(p, workDir)).sort();
    for (const r of sortedPng) {
      const base = path.basename(r);
      const isBw = base.includes('_bw');
      const mainBase = isBw ? base.replace(/_bw\.png$/, '.png') : base;
      lines.push('### ' + r);
      lines.push('- 是否黑白副图：' + (isBw ? '是（' + mainBase + ' 的配套版本）' : '否'));
      lines.push('- 来源脚本：' + (pngToScript[mainBase] || pngToScript[base] || '未定位，可能是外部/生成物'));
      const refs = pngToTex[mainBase] || pngToTex[base] || [];
      lines.push('- 论文引用：' + (refs.length ? refs.join('；') : '未在论文中引用'));
      lines.push('');
    }
  }

  // ── 四、数据结果 ──
  lines.push('## 四、数据结果');
  lines.push('');
  const csvFiles = fs.existsSync(solveDir) ? collectByExt(solveDir, ['.csv'], 3).filter(p => !p.includes('__pycache__')).map(p => rel(p, workDir)).sort() : [];
  if (!csvFiles.length) {
    lines.push('（暂无结果数据）');
  } else {
    for (const r of csvFiles) {
      lines.push('- ' + r);
    }
    lines.push('');
  }

  return lines.join('\n');
}

// 生成 / 覆盖 修改索引.md，返回文件路径；无有效内容返回 ''
function generateModifyIndex(workDir) {
  if (!workDir || !fs.existsSync(workDir)) return '';
  let content = '';
  try { content = buildIndex(workDir); } catch (_) { content = ''; }
  if (!content) return '';
  const out = path.join(workDir, INDEX_FILE);
  try { fs.writeFileSync(out, content, 'utf-8'); } catch (_) { return ''; }
  return out;
}

module.exports = { generateModifyIndex, buildIndex, INDEX_FILE };
