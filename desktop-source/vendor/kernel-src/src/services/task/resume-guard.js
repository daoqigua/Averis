'use strict';

// A resumed workspace is one that already contains real solver or paper
// output.  Re-entering such a workspace must repair gaps, not re-solve the
// problem from the topic statement: every re-solve is a full paid model run.
const fs = require('node:fs');
const path = require('node:path');

function inspectPriorWork(workDir) {
  if (!workDir) return '';
  const has = rel => {
    try { return fs.existsSync(path.join(workDir, rel)); } catch { return false; }
  };
  const pdf = path.join(workDir, '论文', '论文.pdf');
  let pdfBytes = 0;
  try { pdfBytes = fs.statSync(pdf).size; } catch { pdfBytes = 0; }
  let questionDirs = [];
  try {
    questionDirs = fs.readdirSync(path.join(workDir, '求解'), { withFileTypes: true })
      .filter(entry => entry.isDirectory() && /^问题/.test(entry.name))
      .map(entry => entry.name);
  } catch { questionDirs = []; }
  const solved = questionDirs.filter(name => {
    try {
      return fs.existsSync(path.join(workDir, '求解', name, '结果', 'run-manifest.json'));
    } catch { return false; }
  });
  const hasGapReport = ['求解/general-capability-report.json', '求解/quality-report.json',
    '求解/validation-summary.json'].some(has);
  const hasPaper = pdfBytes > 5000;
  if (!solved.length && !hasPaper && !hasGapReport) return '';
  return [
    '--- 已存在的真实产物（不要重做）---',
    solved.length ? ('- 已完成求解：' + solved.join('、') + '（含 run-manifest.json 回执）') : '',
    hasPaper ? ('- 论文已编译：论文/论文.pdf（' + pdfBytes + ' 字节）') : '',
    hasGapReport ? '- 已完成一次本地验证/质量检查，缺口报告可直接读取' : '',
  ].filter(Boolean).join('\n');
}

module.exports = { inspectPriorWork };
