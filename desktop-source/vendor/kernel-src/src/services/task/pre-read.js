// parse — 输入文件预读（PDF/Word/Excel/CSV → 文本摘要）
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');
const { summarizeCsvBuffer } = require('./input-summary');
const { buildProblemSpec, writeProblemSpec } = require('../modeling-v3/problem-spec');
const { snapshotWorkbookTemplates } = require('../modeling-v3/workbook-contract');

// 性能：python 提取（pdfplumber/docx）改用异步 spawn，不再 execSync 阻塞主进程事件循环。
//   大 PDF 提取可达 10~30s，原实现在主线程同步执行会让整个软件"未响应"。
function runPython(pythonExe, script, pyEnv, timeoutMs = 30000, args = []) {
  return new Promise((resolve) => {
    const proc = spawn(pythonExe, [script, ...args], { env: pyEnv, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    const timer = setTimeout(() => { try { proc.kill(); } catch {} }, timeoutMs);
    proc.stdout.on('data', d => out += d);
    let err = '';
    proc.stderr.on('data', d => err += d);
    proc.on('error', error => { clearTimeout(timer); resolve({ code: -1, out: '', err: String(error.message || error) }); });
    proc.on('close', (code) => { clearTimeout(timer); resolve({ code, out, err }); });
  });
}

const DOCX_EXTRACT_SCRIPT = [
  'import sys',
  'from docx import Document',
  'from docx.oxml.ns import qn',
  'from docx.table import Table',
  'from docx.text.paragraph import Paragraph',
  'def blocks(doc):',
  '  for child in doc.element.body.iterchildren():',
  '    if child.tag == qn("w:p"): yield Paragraph(child, doc)',
  '    elif child.tag == qn("w:tbl"): yield Table(child, doc)',
  'doc = Document(sys.argv[1])',
  'for block in blocks(doc):',
  '  if isinstance(block, Paragraph):',
  '    text = block.text.strip()',
  '    if text: print(text)',
  '  else:',
  '    print("\\n[表格]")',
  '    for row in block.rows:',
  '      cells = [" ".join(cell.text.split()) for cell in row.cells]',
  '      print(" | ".join(cells))',
].join('\n');

async function extractDocxText(pythonExe, pyEnv, filePath, scriptDir) {
  const scriptPath = path.join(scriptDir, '_pre_read_docx.py');
  fs.writeFileSync(scriptPath, DOCX_EXTRACT_SCRIPT, 'utf-8');
  try {
    const run = await runPython(pythonExe, scriptPath, pyEnv, 60000, [filePath]);
    return {
      text: run.code === 0 ? run.out.trim() : '',
      error: run.code === 0 ? '' : String(run.err || run.out || 'python exit ' + run.code).trim(),
    };
  } finally {
    try { fs.unlinkSync(scriptPath); } catch {}
  }
}

async function preReadInputs(workDir, pythonEnv) {
  const topicDir = path.join(workDir, '题目');
  const dataDir = path.join(workDir, '数据');
  const topicOut = path.join(topicDir, '题目内容.txt');
  const dataOut = path.join(dataDir, '数据摘要.txt');
  try { snapshotWorkbookTemplates(workDir, { onlyIfPristine: true }); }
  catch (error) { console.warn('[preRead] 工作簿模板快照失败:', error.message); }
  const sourceFiles = [];
  for (const base of [topicDir, dataDir]) {
    if (!fs.existsSync(base)) continue;
    for (const name of fs.readdirSync(base)) {
      const p = path.join(base, name);
      try {
        if (fs.statSync(p).isFile() && !name.endsWith('.txt') && !name.startsWith('_pre_read_')) sourceFiles.push(p);
      } catch {}
    }
  }
  const summaryMtime = Math.max(
    fs.existsSync(topicOut) ? fs.statSync(topicOut).mtimeMs : 0,
    fs.existsSync(dataOut) ? fs.statSync(dataOut).mtimeMs : 0,
  );
  let existingDataSummary = '';
  try {
    if (fs.existsSync(dataOut)) existingDataSummary = fs.readFileSync(dataOut, 'utf-8');
  } catch {}
  const dataDocxFiles = fs.existsSync(dataDir)
    ? fs.readdirSync(dataDir).filter(name => /\.docx$/i.test(name))
    : [];
  const docxCovered = dataDocxFiles.every(name => existingDataSummary.includes(`## ${name}（DOCX`));
  const summariesFresh = fs.existsSync(topicOut) && fs.existsSync(dataOut)
    && sourceFiles.every(p => fs.statSync(p).mtimeMs <= summaryMtime)
    && docxCovered;
  if (summariesFresh) {
    try { writeProblemSpec(workDir, buildProblemSpec(workDir)); } catch {}
    return;
  }

  const envDir = pythonEnv.getPythonEnvDir ? pythonEnv.getPythonEnvDir() : '';
  const pythonExe = envDir ? path.join(envDir, 'python.exe') : 'python';
  const pyEnv = envDir
    ? { ...process.env, PYTHONHOME: envDir, PYTHONNOUSERSITE: '1', PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1', LANG: 'zh_CN.UTF-8' }
    : { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1', LANG: 'zh_CN.UTF-8' };

  // 预读题目文件
  if (fs.existsSync(topicDir)) {
    const texts = [];
    for (const file of fs.readdirSync(topicDir)) {
      const filePath = path.join(topicDir, file);
      const ext = path.extname(file).toLowerCase();
      try {
        if (ext === '.pdf') {
          const pyScript = path.join(topicDir, '_pre_read_pdf.py');
          fs.writeFileSync(pyScript, [
            'import pdfplumber, sys',
            'pdf_path = sys.argv[1]',
            'out_path = pdf_path + ".txt"',
            'pdf = pdfplumber.open(pdf_path)',
            'o = open(out_path, "w", encoding="utf-8")',
            'for i, p in enumerate(pdf.pages):',
            '  t = p.extract_text() or ""',
            '  o.write("=== 第" + str(i+1) + "页 ===\\n" + (t if t.strip() else "[EMPTY_PAGE_OR_SCAN_REQUIRED]") + "\\n")',
            'pdf.close()',
            'o.close()',
          ].join('\n'), 'utf-8');
          try { await runPython(pythonExe, pyScript, pyEnv, 30000, [filePath]); } catch {}
          try { fs.unlinkSync(pyScript); } catch {}
          const tmpOut = filePath + '.txt';
          if (fs.existsSync(tmpOut)) {
            const r = fs.readFileSync(tmpOut, 'utf-8');
            if (r.trim()) texts.push(r.trim());
            try { fs.unlinkSync(tmpOut); } catch {}
          }
        } else if (ext === '.docx') {
          const docx = await extractDocxText(pythonExe, pyEnv, filePath, topicDir);
          if (docx.text) texts.push(docx.text);
          else if (docx.error) console.warn('[preRead] 题目 DOCX 解析失败:', file, docx.error);
        } else if (ext === '.txt' || ext === '.md') {
          const r = fs.readFileSync(filePath, 'utf-8');
          if (r.trim()) texts.push(r.trim());
        }
      } catch (e) { console.warn('[preRead] 题目预读失败:', file, e.message); }
    }
    if (texts.length) fs.writeFileSync(topicOut, texts.join('\n\n'), 'utf-8');
  }

  // 预读 Excel/CSV/DOCX
  if (fs.existsSync(dataDir)) {
    const dataFiles = fs.readdirSync(dataDir).filter(f => /\.(xlsx?|csv|docx)$/i.test(f));
    const summaries = [];
    for (const file of dataFiles) {
      try {
        const filePath = path.join(dataDir, file);
        const ext = path.extname(file).toLowerCase();
        if (ext === '.csv') {
          const summary = summarizeCsvBuffer(fs.readFileSync(filePath), file);
          summaries.push(`\n## ${file}（CSV，编码=${summary.encoding}，共 ${summary.rowCount} 行）`);
          summaries.push('表头: ' + summary.headers.join(' | '));
          summaries.push('缺失样本数: ' + summary.missingByColumn.join(', '));
          summaries.push(...summary.sampleRows.map(row => row.join(' | ')));
        } else if (ext === '.docx') {
          const docx = await extractDocxText(pythonExe, pyEnv, filePath, dataDir);
          summaries.push(`\n## ${file}（DOCX，Word 段落与表格）`);
          if (docx.text) summaries.push(docx.text);
          else if (docx.error) summaries.push('[DOCX_PARSE_FAILED] ' + docx.error);
          else summaries.push('[EMPTY_OR_IMAGE_ONLY_DOCX] 未提取到可读文字；请人工检查图片、公式或扫描内容。');
        } else {
          // 异步 Python 解析 Excel（openpyxl），不阻塞主进程
          //   增加复合/多级表头探测：打印带行号的前几行，并判定表头所在行与数据起始行，
          //   避免 agent 误把表头当数据（ValueError/IndexError）。
          const pyScript = path.join(dataDir, '_pre_read_excel.py');
          fs.writeFileSync(pyScript, [
            'import sys, os',
            'from openpyxl import load_workbook',
            'def _n_nonempty(r):',
            '  return sum(1 for c in r if c is not None and str(c).strip())',
            'data_dir = os.path.dirname(sys.argv[0])',
            'files = sys.argv[1:] or [os.path.join(data_dir, f) for f in os.listdir(data_dir) if f.endswith((".xlsx", ".xls"))]',
            'for fp in files:',
            '  f = os.path.basename(fp)',
            '  try:',
            '    wb = load_workbook(fp, read_only=True, data_only=True)',
            '    for sn in wb.sheetnames:',
            '      ws = wb[sn]',
            '      rows = list(ws.iter_rows(min_row=1, max_row=10, values_only=True))',
            '      total = ws.max_row or 0',
            '      state = getattr(ws, "sheet_state", "visible")',
            '      print(f"\\n## {f} → Sheet: {sn}（state={state}，共 {total} 行）")',
            '      for idx, r in enumerate(rows, start=1):',
            '        cells = ["" if c is None else str(c).strip() for c in r]',
            '        print("行%d: " % idx + " | ".join(cells[:14]))',
            '      scores = [( _n_nonempty(r), i+1 ) for i, r in enumerate(rows[:5])]',
            '      if scores:',
            '        best_n, best_row = max(scores)',
            '        above = [r for r in rows[:best_row-1] if _n_nonempty(r) > 0]',
            '        if above:',
            '          print("【表头】第%d行列数最多(%d)；上方仍有%d行为复合/多级表头，数据一般从第%d行开始，列名取第%d行" % (best_row, best_n, len(above), best_row+1, best_row))',
            '        else:',
            '          print("【表头】第%d行列数最多(%d)；表头在第%d行，数据从第%d行开始" % (best_row, best_n, best_row, best_row+1))',
            '    wb.close()',
            '  except Exception as e:',
            '    print(f"\\n## {f} 解析失败: {e}")',
          ].join('\n'), 'utf-8');
          try {
            const r = await runPython(pythonExe, pyScript, pyEnv, 60000, [filePath]);
            if (r.out.trim()) summaries.push(r.out.trim());
          } catch (e) { console.warn('[preRead] Excel预读失败:', file, e.message); }
          try { fs.unlinkSync(pyScript); } catch {}
        }
      } catch (e) { console.warn('[preRead] 数据预读失败:', file, e.message); }
    }
    if (summaries.length) fs.writeFileSync(dataOut, summaries.join('\n'), 'utf-8');
  }
  try { writeProblemSpec(workDir, buildProblemSpec(workDir)); } catch (e) { console.warn('[preRead] ProblemSpec 写入失败:', e.message); }
}

module.exports = { preReadInputs };
