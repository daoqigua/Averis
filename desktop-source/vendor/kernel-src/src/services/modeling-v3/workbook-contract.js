'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const CN_NUMBER = { '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9, '十': 10 };
const TEMPLATE_MANIFEST = path.join('.parse-inputs', 'workbook-templates.json');
const TEMPLATE_DIR = path.join('.parse-inputs', 'workbook-templates');

function questionNumber(name) {
  const m = String(name || '').match(/问题\s*([一二三四五六七八九十\d]+)/);
  if (!m) return '';
  return /^\d+$/.test(m[1]) ? m[1] : String(CN_NUMBER[m[1]] || '');
}

function resultName(name) {
  const n = questionNumber(name);
  return n ? 'result' + n + '.xlsx' : null;
}

function walkFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkFiles(full));
    else if (entry.isFile()) out.push(full);
  }
  return out;
}

function sha256File(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    return null;
  }
}

function readWorkbookTemplateManifest(workDir) {
  return readJson(path.join(workDir, TEMPLATE_MANIFEST));
}

function snapshotWorkbookTemplates(workDir, options = {}) {
  const manifestPath = path.join(workDir, TEMPLATE_MANIFEST);
  if (fs.existsSync(manifestPath)) {
    return { status: 'PASS', reused: true, manifestPath };
  }
  if (options.onlyIfPristine !== false) {
    const solveDir = path.join(workDir, '求解');
    const hasQuestionDirs = fs.existsSync(solveDir)
      && fs.readdirSync(solveDir, { withFileTypes: true })
        .some(entry => entry.isDirectory() && /^问题/.test(entry.name));
    if (hasQuestionDirs) {
      return { status: 'SKIPPED', reason: 'WORKBOOK_TEMPLATE_SNAPSHOT_TOO_LATE', manifestPath };
    }
  }
  const dataDir = path.join(workDir, '数据');
  const candidates = walkFiles(dataDir)
    .filter(file => /^result\d+(?:-\d+)?\.xlsx$/i.test(path.basename(file)))
    .sort((a, b) => {
      const depthA = path.relative(dataDir, a).split(path.sep).length;
      const depthB = path.relative(dataDir, b).split(path.sep).length;
      return depthA - depthB || a.localeCompare(b, 'zh-CN');
    });
  if (!candidates.length) {
    return { status: 'NOT_APPLICABLE', reason: 'NO_RESULT_WORKBOOKS_TO_SNAPSHOT', manifestPath };
  }
  const files = [];
  const seenNames = new Set();
  for (const source of candidates) {
    const name = path.basename(source);
    if (seenNames.has(name.toLowerCase())) continue;
    seenNames.add(name.toLowerCase());
    const relative = path.relative(workDir, source).replace(/\\/g, '/');
    const target = path.join(workDir, TEMPLATE_DIR, name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(source, target);
    files.push({
      name,
      source: relative,
      snapshot: path.relative(workDir, target).replace(/\\/g, '/'),
      sha256: sha256File(source),
      size: fs.statSync(source).size,
    });
  }
  fs.mkdirSync(path.dirname(manifestPath), { recursive: true });
  const manifest = {
    schemaVersion: 'modeling-v3.workbook-templates.1',
    capturedAt: new Date().toISOString(),
    files,
  };
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  return { status: 'PASS', reused: false, manifestPath, manifest };
}

function declaredTemplate(workDir, question) {
  const manifestPath = path.join(workDir, '数据', 'workbook-templates.json');
  if (!fs.existsSync(manifestPath)) return null;
  const manifest = readJson(manifestPath);
  const declared = manifest && manifest[question];
  if (!declared) return null;
  const candidate = path.resolve(workDir, declared);
  return candidate.startsWith(path.resolve(workDir) + path.sep) && fs.existsSync(candidate)
    ? candidate
    : null;
}

function resolveWorkbookTemplate(workDir, question) {
  const file = resultName(question);
  if (!file) {
    return { path: null, source: null, status: 'NOT_APPLICABLE', reason: 'QUESTION_RESULT_NAME_UNKNOWN' };
  }
  const snapshotManifest = readWorkbookTemplateManifest(workDir);
  const snapshot = (Array.isArray(snapshotManifest?.files) ? snapshotManifest.files : [])
    .find(item => String(item?.name || '').toLowerCase() === file.toLowerCase());
  if (snapshot?.snapshot) {
    const candidate = path.resolve(workDir, snapshot.snapshot);
    if (candidate.startsWith(path.resolve(workDir) + path.sep) && fs.existsSync(candidate)) {
      return {
        path: candidate,
        source: 'snapshot',
        status: 'PASS',
        reason: 'IMMUTABLE_TEMPLATE_SNAPSHOT',
        sha256: snapshot.sha256 || null,
      };
    }
  }
  const declared = declaredTemplate(workDir, question);
  if (declared) {
    return {
      path: declared,
      source: 'declared',
      status: 'PASS',
      reason: 'DECLARED_TEMPLATE',
      sha256: sha256File(declared),
    };
  }
  const dataDir = path.join(workDir, '数据');
  const candidates = walkFiles(dataDir).filter(filePath => path.basename(filePath).toLowerCase() === file.toLowerCase());
  candidates.sort((a, b) => {
    const aAttach = a.replace(/\\/g, '/').includes('/附件/') ? 0 : 1;
    const bAttach = b.replace(/\\/g, '/').includes('/附件/') ? 0 : 1;
    return aAttach - bAttach || a.localeCompare(b, 'zh-CN');
  });
  if (candidates[0]) {
    return {
      path: candidates[0],
      source: 'data-fallback',
      status: 'REVIEW_REQUIRED',
      reason: 'TEMPLATE_SNAPSHOT_MISSING',
      sha256: sha256File(candidates[0]),
    };
  }
  return { path: null, source: null, status: 'NOT_APPLICABLE', reason: 'NO_WORKBOOK_TEMPLATE' };
}

function templatePath(workDir, question) {
  return resolveWorkbookTemplate(workDir, question).path;
}

function findDeliverablePath(workDir, question) {
  const file = resultName(question);
  if (!file) return null;
  const candidates = [path.join(workDir, '数据', file)];
  const task = readJson(path.join(workDir, 'task.json'));
  for (const listed of Array.isArray(task?.dataFiles) ? task.dataFiles : []) {
    if (path.basename(String(listed || '')).toLowerCase() !== file.toLowerCase()) continue;
    const resolved = path.isAbsolute(String(listed))
      ? path.resolve(String(listed))
      : path.resolve(workDir, String(listed));
    if (resolved.startsWith(path.resolve(workDir) + path.sep)) candidates.push(resolved);
  }
  candidates.push(path.join(workDir, '求解', question, '结果', file));
  return candidates.find(filePath => fs.existsSync(filePath) && fs.statSync(filePath).isFile()) || null;
}

// The template is authoritative for sheet names and header columns. Row count
// is checked separately because a blank template intentionally has few rows.
function buildWorkbookCase(workDir, question, actualPath = null) {
  const template = resolveWorkbookTemplate(workDir, question);
  const actual = actualPath || findDeliverablePath(workDir, question);
  if (!template.path || !actual) return null;
  const base = {
    id: 'workbook-contract-' + question,
    type: 'workbook_contract',
    source: path.relative(workDir, actual).replace(/\\/g, '/'),
    template: path.relative(workDir, template.path).replace(/\\/g, '/'),
    templateSource: template.source,
    templateSha256: template.sha256 || sha256File(template.path),
    question,
  };
  if (path.resolve(template.path) === path.resolve(actual)) {
    return { ...base, invalidReason: 'TEMPLATE_OVERWRITTEN_WITHOUT_SNAPSHOT' };
  }
  const deliverableSha256 = sha256File(actual);
  if (deliverableSha256 === base.templateSha256) {
    return { ...base, deliverableSha256, invalidReason: 'DELIVERABLE_UNCHANGED_TEMPLATE' };
  }
  return { ...base, deliverableSha256 };
}

module.exports = {
  questionNumber,
  resultName,
  templatePath,
  resolveWorkbookTemplate,
  findDeliverablePath,
  snapshotWorkbookTemplates,
  readWorkbookTemplateManifest,
  buildWorkbookCase,
};
