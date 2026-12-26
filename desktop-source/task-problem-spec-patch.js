'use strict';

// Pure source transform for modeling-v3/problem-spec.js.
const MARKER = '// AVERIS_PROBLEM_SPEC_ATTACHMENT_SAFETY_V1';
const SUMMARY_MARKER = '[AVERIS_GENERATED_SUMMARY_V1]';

function patchProblemSpec(source) {
  if (typeof source !== 'string') throw new TypeError('problem-spec source must be a string');
  if (source.includes(MARKER)) return source;
  let s = source.replace(/\r\n/g, '\n');
  function replace(anchor, replacement) {
    const first = s.indexOf(anchor);
    if (first < 0 || s.indexOf(anchor, first + anchor.length) >= 0) {
      throw new Error('problem-spec patch anchor mismatch: ' + anchor.slice(0, 100));
    }
    s = s.slice(0, first) + replacement + s.slice(first + anchor.length);
  }
  replace("const DATA_EXT = new Set(['.xlsx', '.xls', '.csv', '.tsv', '.docx', '.txt', '.json', '.parquet', '.feather']);", `const DATA_EXT = new Set(['.xlsx', '.xls', '.csv', '.tsv', '.docx', '.txt', '.json', '.parquet', '.feather']);
${MARKER}
const GENERATED_SUMMARY_MARKER = ${JSON.stringify(SUMMARY_MARKER)};
function isGeneratedSummary(filePath) {
  if (!fs.existsSync(filePath)) return false;
  try {
    const text = fs.readFileSync(filePath, 'utf8');
    return text === GENERATED_SUMMARY_MARKER || text.startsWith(GENERATED_SUMMARY_MARKER + '\\n');
  } catch (_) {
    return false;
  }
}
function isGeneratedProblemSpec(filePath) {
  if (!fs.existsSync(filePath)) return false;
  try {
    const value = JSON.parse(fs.readFileSync(filePath, 'utf8').replace(/^\\uFEFF/, ''));
    return typeof value?.schemaVersion === 'string' && value.schemaVersion.startsWith('modeling-v3.problem-spec.');
  } catch (_) {
    return false;
  }
}`);
  replace("const GENERATED = new Set(['题目内容.txt', '数据摘要.txt', 'problem-spec.json', '_pre_read_pdf.py', '_pre_read_docx.py', '_pre_read_excel.py']);", "const GENERATED = new Set(['_pre_read_pdf.py', '_pre_read_docx.py', '_pre_read_excel.py']);");
  replace("const TOPIC_EXT = new Set(['.pdf', '.docx', '.txt', '.md', '.png', '.jpg', '.jpeg', '.tif', '.tiff']);", "const TOPIC_EXT = new Set(['.pdf', '.docx', '.txt', '.md', '.json', '.png', '.jpg', '.jpeg', '.tif', '.tiff']);");
  replace("      else if (!GENERATED.has(entry.name) && include(path.extname(entry.name).toLowerCase(), entry.name)) out.push(full);", "      else if (!GENERATED.has(entry.name) && !isGeneratedSummary(full) && !isGeneratedProblemSpec(full) && include(path.extname(entry.name).toLowerCase(), entry.name)) out.push(full);");
  replace("  const topicSummary = fs.existsSync(topicSummaryPath) ? fs.readFileSync(topicSummaryPath, 'utf8') : '';\n  const dataSummary = fs.existsSync(dataSummaryPath) ? fs.readFileSync(dataSummaryPath, 'utf8') : '';", "  const topicSummary = isGeneratedSummary(topicSummaryPath) ? fs.readFileSync(topicSummaryPath, 'utf8') : '';\n  const dataSummary = isGeneratedSummary(dataSummaryPath) ? fs.readFileSync(dataSummaryPath, 'utf8') : '';");
  replace("function writeProblemSpec(workDir, spec) {\n  const out = path.join(workDir, '题目', 'problem-spec.json');\n  fs.mkdirSync(path.dirname(out), { recursive: true });", "function writeProblemSpec(workDir, spec) {\n  const out = path.join(workDir, '题目', 'problem-spec.json');\n  if (fs.existsSync(out) && !isGeneratedProblemSpec(out)) {\n    throw new Error('题目/problem-spec.json 与用户附件同名，已保留原件并不覆盖；请改名后重试。');\n  }\n  fs.mkdirSync(path.dirname(out), { recursive: true });");
  return s;
}

module.exports = { patchProblemSpec };
