'use strict';

// Pure source transformer: never writes kernel files. Caller must handle the
// returned preReadInputs warnings before launching a model (see index.js call).
const MARKER = '// AVERIS_SAFE_PREREAD_V1';

function patchPreReadLegacy(source) {
  if (typeof source !== 'string') throw new TypeError('pre-read source must be a string');
  const crlf = source.includes('\r\n');
  let s = source.replace(/\r\n/g, '\n');
  function replace(anchor, replacement) {
    const first = s.indexOf(anchor);
    if (first < 0 || s.indexOf(anchor, first + anchor.length) >= 0) {
      throw new Error('patchPreRead anchor mismatch: ' + anchor.slice(0, 100));
    }
    s = s.slice(0, first) + replacement + s.slice(first + anchor.length);
  }
  function range(start, end, replacement) {
    const a = s.indexOf(start), b = s.indexOf(end, a + start.length);
    if (a < 0 || b < 0) throw new Error('patchPreRead anchor mismatch: ' + start);
    replace(s.slice(a, b), replacement);
  }

  replace("const fs = require('fs');", "const fs = require('fs');\nconst os = require('os');\n" + MARKER);
  replace("  '      print(\" | \".join(cells))',\n].join('\\n');", `  '      print(" | ".join(cells))',
  'seen_parts = set()',
  'for section in doc.sections:',
  '  for part in (section.header, section.footer, section.first_page_header, section.first_page_footer, section.even_page_header, section.even_page_footer):',
  '    key = str(part.part.partname)',
  '    if key in seen_parts: continue',
  '    seen_parts.add(key)',
  '    texts = [p.text.strip() for p in part.paragraphs if p.text.strip()]',
  '    for table in part.tables:',
  '      for row in table.rows:',
  '        texts.append(" | ".join(" ".join(cell.text.split()) for cell in row.cells))',
  '    if texts: print("[页眉页脚] " + " | ".join(texts))',
  'for box in doc.element.body.iter(qn("w:txbxContent")):',
  '  text = " ".join((t.text or "") for t in box.iter(qn("w:t"))).strip()',
  '  if text: print("[文本框] " + text)',
  'for math in doc.element.body.iter(qn("m:oMath")):',
  '  text = "".join((t.text or "") for t in math.iter(qn("m:t"))).strip()',
  '  if text: print("[公式] " + text)',
].join('\\n');`);
  // Private scripts for DOCX too: never overwrite/delete a user's helper file.
  replace("  const scriptPath = path.join(scriptDir, '_pre_read_docx.py');\n  fs.writeFileSync(scriptPath, DOCX_EXTRACT_SCRIPT, 'utf-8');\n  try {",
    "  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'averis-preread-docx-'));\n  const scriptPath = path.join(tempDir, 'extract.py');\n  try {\n    fs.writeFileSync(scriptPath, DOCX_EXTRACT_SCRIPT, 'utf-8');");
  replace("    try { fs.unlinkSync(scriptPath); } catch {}", "    fs.rmSync(tempDir, { recursive: true, force: true });");

  replace('async function preReadInputs(workDir, pythonEnv) {', String.raw`async function extractPdfText(pythonExe, pyEnv, filePath) {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'averis-preread-pdf-'));
  const scriptPath = path.join(tempDir, 'extract.py');
  const outputPath = path.join(tempDir, 'output.txt');
  try {
    fs.writeFileSync(scriptPath, [
      'import pdfplumber, sys',
      'with pdfplumber.open(sys.argv[1]) as pdf, open(sys.argv[2], "w", encoding="utf-8") as output:',
      '  for i, page in enumerate(pdf.pages):',
      '    text = page.extract_text() or ""',
      '    output.write("=== 第" + str(i + 1) + "页 ===\\n")',
      '    output.write((text if text.strip() else "[EMPTY_PAGE_OR_SCAN_REQUIRED]") + "\\n")',
    ].join('\n'), 'utf-8');
    const run = await runPython(pythonExe, scriptPath, pyEnv, 30000, [filePath, outputPath]);
    if (run.code !== 0) throw new Error('PDF Python exit ' + run.code + ': ' + String(run.err || run.out || '进程失败或超时'));
    if (!fs.existsSync(outputPath)) throw new Error('PDF 未生成文字输出，原件保留');
    const text = fs.readFileSync(outputPath, 'utf-8').trim();
    const body = text.replace(/=== 第\d+页 ===/g, '').replace(/\[EMPTY_PAGE_OR_SCAN_REQUIRED\]/g, '').trim();
    return { text, error: !body || text.includes('[EMPTY_PAGE_OR_SCAN_REQUIRED]')
      ? 'PDF 无可读文字或含扫描/空白页，部分内容未读取；请 OCR 或人工检查，原件保留。' : '' };
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

function readableDocx(text) {
  return text.replace(/\[(?:表格|页眉页脚|文本框|公式)\]/g, '').replace(/[|\s]/g, '').length > 0;
}

async function preReadInputs(workDir, pythonEnv) {
  const warnings = [];
  const warn = (file, message) => {
    const warning = '[PRE_READ_WARNING] ' + file + ': ' + message;
    warnings.push(warning);
    return warning;
  };`);

  replace("  catch (error) { console.warn('[preRead] 工作簿模板快照失败:', error.message); }", "  catch (error) { warn(workDir, '工作簿模板快照失败: ' + error.message); }");
  // Deliberately re-read: legacy mtime cache contains no verifiable success state,
  // ignores text inputs, and can preserve failed/empty summaries indefinitely.
  range('  const sourceFiles = [];', '  const envDir =', '  // No legacy summariesFresh shortcut: retry failures and never ingest old summaries.\n');
  replace('    for (const file of fs.readdirSync(topicDir)) {', "    for (const file of fs.readdirSync(topicDir)) {\n      if (file === path.basename(topicOut)) continue;");
  range("          const pyScript = path.join(topicDir, '_pre_read_pdf.py');", "        } else if (ext === '.docx') {", `          const pdf = await extractPdfText(pythonExe, pyEnv, filePath);
          if (pdf.text) texts.push(pdf.text);
          if (pdf.error) texts.push(warn(file, pdf.error));
`);
  replace("          if (docx.text) texts.push(docx.text);\n          else if (docx.error) console.warn('[preRead] 题目 DOCX 解析失败:', file, docx.error);", `          if (readableDocx(docx.text)) texts.push(docx.text);
          else texts.push(warn(file, docx.error || 'DOCX 空文档或图片/扫描内容，未提取到可读文字，请人工检查。'));`);
  replace("          if (r.trim()) texts.push(r.trim());", "          if (r.trim()) texts.push(r.trim());\n          else texts.push(warn(file, '空文档，未提取到可读文字。'));");
  replace("        } else if (ext === '.txt' || ext === '.md') {", "        } else if (['.txt', '.md', '.json', '.tsv', '.tex', '.html', '.htm'].includes(ext)) {");
  replace("        }\n      } catch (e) { console.warn('[preRead] 题目预读失败:', file, e.message); }", "        } else {\n          texts.push(warn(file, '不支持自动预读此题目文件类型，请转换为 PDF/DOCX/TXT/MD 后重试。'));\n        }\n      } catch (e) { texts.push(warn(file, '题目预读失败: ' + e.message)); }");
  replace("    if (texts.length) fs.writeFileSync(topicOut, texts.join('\\n\\n'), 'utf-8');", "    fs.writeFileSync(topicOut, texts.join('\\n\\n'), 'utf-8');");
  replace("filter(f => /\\.(xlsx?|csv|docx)$/i.test(f))", "filter(f => f !== path.basename(dataOut))");
  replace("        if (ext === '.csv') {", String.raw`        if (ext === '.pdf') {
          const pdf = await extractPdfText(pythonExe, pyEnv, filePath);
          summaries.push('\n## ' + file + '（PDF）');
          if (pdf.text) summaries.push(pdf.text);
          if (pdf.error) summaries.push(warn(file, pdf.error));
        } else if (['.txt', '.md', '.json', '.tsv', '.tex', '.html', '.htm'].includes(ext)) {
          const text = fs.readFileSync(filePath, 'utf-8');
          summaries.push('\n## ' + file + '（文本）');
          if (text.trim()) {
            const lines = text.trim().split(/\r?\n/);
            summaries.push(lines.slice(0, 200).map(line => ext === '.tsv' ? line.replace(/\t/g, ' | ') : line).join('\n'));
            if (lines.length > 200) summaries.push('[TEXT_PARTIAL_SAMPLE] ' + file + ': 共 ' + lines.length + ' 行，仅展示前 200 行，其余内容未完整读取；模型必须使用代码按需读取原文件。');
          } else summaries.push(warn(file, '空文档，未提取到可读文字。'));
        } else if (ext === '.csv') {`);
  replace("          summaries.push(...summary.sampleRows.map(row => row.join(' | ')));", "          summaries.push(...summary.sampleRows.map(row => row.join(' | ')));\n          if (!summary.rowCount) summaries.push(warn(file, 'CSV 空文档或无数据行，请人工检查。'));");
  replace("          if (docx.text) summaries.push(docx.text);\n          else if (docx.error) summaries.push('[DOCX_PARSE_FAILED] ' + docx.error);\n          else summaries.push('[EMPTY_OR_IMAGE_ONLY_DOCX] 未提取到可读文字；请人工检查图片、公式或扫描内容。');", `          if (readableDocx(docx.text)) summaries.push(docx.text);
          else summaries.push(warn(file, docx.error || 'DOCX 空文档或图片/扫描内容，未提取到可读文字，请人工检查。'));`);

  replace("          const pyScript = path.join(dataDir, '_pre_read_excel.py');\n          fs.writeFileSync(pyScript, [", "          const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'averis-preread-excel-'));\n          const pyScript = path.join(tempDir, 'extract.py');\n          try {\n          fs.writeFileSync(pyScript, [");
  replace("            '      total = ws.max_row or 0',", "            '      if not any(_n_nonempty(r) for r in rows) and not any(_n_nonempty(r) for r in ws.iter_rows(min_row=11, values_only=True)):',\n            '        print(\"[EMPTY_EXCEL_SHEET] \" + sn)',\n            '      total = ws.max_row or 0',\n            '      column_total = ws.max_column or 0',\n            '      if total > len(rows) or column_total > 14:',\n            '        print(f\"[EXCEL_PARTIAL_SAMPLE] {sn}: 共 {total} 行、{column_total} 列；仅展示前 10 行（实际抽样 {len(rows)} 行）和前 14 列，其余内容未完整读取。模型必须使用代码按需读取原始工作簿，不得把抽样当作全量数据。\")',");
  replace("            '        best_n, best_row = max(scores)',", "            '        best_n, best_row = max(scores)',\n            '        if not any(_n_nonempty(r) for r in rows[best_row:]):',\n            '          print(\"[EXCEL_HEADER_ONLY] \" + sn)',");
  replace("            if (r.out.trim()) summaries.push(r.out.trim());", `            if (r.code !== 0) throw new Error('Excel Python exit ' + r.code + ': ' + String(r.err || r.out || '进程失败或超时'));
            if (r.out.trim()) summaries.push(r.out.trim());
            if (!r.out.trim() || /解析失败:|\\[EMPTY_EXCEL_SHEET\\]|\\[EXCEL_HEADER_ONLY\\]/.test(r.out)) {
              summaries.push(warn(file, 'Excel 解析失败、空工作簿/工作表或仅表头无数据，材料未完整读取。' + r.out.trim()));
            }`);
  replace("        } else {\n          // 异步 Python 解析 Excel（openpyxl），不阻塞主进程", "        } else if (ext === '.xlsx' || ext === '.xls') {\n          // 异步 Python 解析 Excel（openpyxl），不阻塞主进程");
  replace("          } catch (e) { console.warn('[preRead] Excel预读失败:', file, e.message); }\n          try { fs.unlinkSync(pyScript); } catch {}", "          } catch (e) { summaries.push(warn(file, 'Excel 预读失败: ' + e.message)); }\n          } finally { fs.rmSync(tempDir, { recursive: true, force: true }); }");
  replace("        }\n      } catch (e) { console.warn('[preRead] 数据预读失败:', file, e.message); }", "        } else {\n          summaries.push(warn(file, '不支持自动预读此数据文件类型，请转换为 CSV/XLSX/PDF/DOCX/JSON/TSV 后重试。'));\n        }\n      } catch (e) { summaries.push(warn(file, '数据预读失败: ' + e.message)); }");
  replace("    if (summaries.length) fs.writeFileSync(dataOut, summaries.join('\\n'), 'utf-8');", "    fs.writeFileSync(dataOut, summaries.join('\\n'), 'utf-8');");
  replace("  try { writeProblemSpec(workDir, buildProblemSpec(workDir)); } catch (e) { console.warn('[preRead] ProblemSpec 写入失败:', e.message); }", "  try { writeProblemSpec(workDir, buildProblemSpec(workDir)); } catch (e) { warn(workDir, 'ProblemSpec 写入失败: ' + e.message); }\n  return warnings;");
  return crlf ? s.replace(/\n/g, '\r\n') : s;
}

function patchPreReadCaller(source) {
  source = source.replace(/\r\n/g, '\n');
  if (source.includes('/* averis-preread-caller-v1 */')) return source;
  const anchor = "try { await preReadInputs(workDir, require('../../env/python')); } catch (e) { console.warn('[preRead] 预读失败:', e.message); }";
  if (!source.includes(anchor)) throw new Error('缺少预读调用锚点');
  source = source.replace('  if (!resumeSessionId && !isModify) {', '  if ((!resumeSessionId && !isModify) || (typeof _averisAttachments !== "undefined" && _averisAttachments.imported > 0)) {');
  return source.replace(anchor, `/* averis-preread-caller-v1 */
    const warnings = await preReadInputs(workDir, require('../../env/python'));
    if (Array.isArray(warnings) && warnings.length) throw new Error('材料预读不完整，模型尚未启动，原件保留。请处理后重试：' + warnings.join('；'));`);
}
const RESERVED_MARKER = '// AVERIS_RESERVED_ATTACHMENTS_V1';

function patchPreReadReservedNames(source) {
  if (source.includes(RESERVED_MARKER)) return source;
  let s = source.replace(/\r\n/g, '\n');
  if (!s.includes(RESERVED_MARKER)) {
    s = s.replace("const fs = require('fs');", "const fs = require('fs');\n" + RESERVED_MARKER);
  }
  function replace(anchor, replacement) {
    const first = s.indexOf(anchor);
    if (first < 0 || s.indexOf(anchor, first + anchor.length) >= 0) {
      throw new Error('patchPreRead reserved-name anchor mismatch: ' + anchor.slice(0, 100));
    }
    s = s.slice(0, first) + replacement + s.slice(first + anchor.length);
  }
  replace('async function preReadInputs(workDir, pythonEnv) {', String.raw`const GENERATED_SUMMARY_MARKER = '[AVERIS_GENERATED_SUMMARY_V1]';
function ownsGeneratedSummary(filePath) {
  if (!fs.existsSync(filePath)) return true;
  try {
    const text = fs.readFileSync(filePath, 'utf8');
    return text === GENERATED_SUMMARY_MARKER || text.startsWith(GENERATED_SUMMARY_MARKER + '\n');
  } catch (_) {
    return false;
  }
}

async function preReadInputs(workDir, pythonEnv) {`);
  replace("  const topicOut = path.join(topicDir, '题目内容.txt');\n  const dataOut = path.join(dataDir, '数据摘要.txt');", `  const topicOut = path.join(topicDir, '题目内容.txt');
  const dataOut = path.join(dataDir, '数据摘要.txt');
  const topicSummaryOwned = ownsGeneratedSummary(topicOut);
  const dataSummaryOwned = ownsGeneratedSummary(dataOut);
  if (fs.existsSync(topicOut) && !topicSummaryOwned) warn('题目/题目内容.txt', '与预读生成文件同名，已保留用户原件并不覆盖；请改名后重试。');
  if (fs.existsSync(dataOut) && !dataSummaryOwned) warn('数据/数据摘要.txt', '与预读生成文件同名，已保留用户原件并不覆盖；请改名后重试。');`);
  replace('      if (file === path.basename(topicOut)) continue;', '      if (file === path.basename(topicOut) && topicSummaryOwned) continue;');
  replace("    fs.writeFileSync(topicOut, texts.join('\\n\\n'), 'utf-8');", "    if (topicSummaryOwned) fs.writeFileSync(topicOut, GENERATED_SUMMARY_MARKER + '\\n' + texts.join('\\n\\n'), 'utf-8');");
  replace("    const dataFiles = fs.readdirSync(dataDir).filter(f => f !== path.basename(dataOut));", "    const dataFiles = fs.readdirSync(dataDir).filter(f => f !== path.basename(dataOut) || !dataSummaryOwned);");
  replace("    fs.writeFileSync(dataOut, summaries.join('\\n'), 'utf-8');", "    if (dataSummaryOwned) fs.writeFileSync(dataOut, GENERATED_SUMMARY_MARKER + '\\n' + summaries.join('\\n'), 'utf-8');");
  replace("  try { writeProblemSpec(workDir, buildProblemSpec(workDir)); } catch (e) { warn(workDir, 'ProblemSpec 写入失败: ' + e.message); }", "  if (topicSummaryOwned && dataSummaryOwned) {\n    try { writeProblemSpec(workDir, buildProblemSpec(workDir)); } catch (e) { warn(workDir, 'ProblemSpec 写入失败: ' + e.message); }\n  }");
  replace("const { summarizeCsvBuffer } = require('./input-summary');", "const { summarizeCsvBuffer, decodeTextBuffer } = require('./input-summary');");
  replace("          const r = fs.readFileSync(filePath, 'utf-8');", "          const r = decodeTextBuffer(fs.readFileSync(filePath));");
  replace("          const text = fs.readFileSync(filePath, 'utf-8');", "          const text = decodeTextBuffer(fs.readFileSync(filePath));");
  return s;
}

function patchPreRead(source) {
  if (typeof source !== 'string') throw new TypeError('pre-read source must be a string');
  const legacy = source.includes(MARKER) ? source : patchPreReadLegacy(source);
  return patchPreReadReservedNames(legacy);
}

module.exports = { patchPreRead, patchPreReadCaller };
