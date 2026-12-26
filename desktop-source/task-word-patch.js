'use strict';

// Pure source transforms: callers apply these to build output, never user papers.
// Keep JS selection and both Python fallbacks generated from one ordered list.
const MAIN_CANDIDATES = ['论文/论文.tex', '论文/main.tex', '论文.tex', 'main.tex'];
const candidatesLiteral = JSON.stringify(MAIN_CANDIDATES);
const missingMessage = '未找到论文主文件，已依次检查：' + MAIN_CANDIDATES.join('、');

function apply(source, file, changes) {
  source = source.replace(/\r\n/g, '\n');
  for (const [before, after] of changes) {
    const count = text => source.split(text).length - 1;
    if (count(after) === 1) continue;
    if (count(before) !== 1) {
      throw new Error('Word 补丁锚点缺失或重复：' + file + ': ' + before.slice(0, 80));
    }
    source = source.replace(before, () => after);
  }
  return source;
}

const pythonSelector = `# averis-word-main-v1: explicit JS selection wins; standalone fallback uses the same order.
def find_main_tex():
    explicit = os.environ.get('AVERIS_WORD_MAIN_TEX')
    if explicit:
        if not os.path.isabs(explicit):
            raise ValueError('AVERIS_WORD_MAIN_TEX must be an absolute path: ' + explicit)
        if not os.path.isfile(explicit):
            raise FileNotFoundError('AVERIS_WORD_MAIN_TEX is not a file: ' + explicit)
        return os.path.abspath(explicit)
    candidates = ${candidatesLiteral}
    for relative in candidates:
        candidate = os.path.abspath(os.path.join(ROOT, *relative.split('/')))
        if os.path.isfile(candidate):
            return candidate
    raise FileNotFoundError(${JSON.stringify(missingMessage)} + ' (ROOT=' + ROOT + ')')

MAIN_TEX = find_main_tex()
PAPER = os.path.dirname(MAIN_TEX)`;

/** Transform src/services/word-export.js text; does not read or write files. */
function patchWordExport(source) {
  const hasMainPatch = source.includes('averis-word-main-v1');
  const selectionBefore = hasMainPatch ? `  // averis-word-main-v1: select once, share the absolute path with both Python scripts.
  const mainTex = ${candidatesLiteral}
    .map(relative => path.resolve(projectPath, relative))
    .find(candidate => {
      try { return fs.statSync(candidate).isFile(); } catch (_) { return false; }
    });
  if (!mainTex) {
    return { success: false, error: ${JSON.stringify(missingMessage)} };
  }
  const paperDir = path.dirname(mainTex);` : `  // 兼容两种项目结构：任务同步(论文/论文.tex) 与 写作面板直接创建(论文.tex 在项目根)
  const paperDir = fs.existsSync(path.join(projectPath, '论文', '论文.tex'))
    ? path.join(projectPath, '论文')
    : projectPath;
  if (!fs.existsSync(path.join(paperDir, '论文.tex'))) {
    return { success: false, error: '未找到 论文.tex（请先选择已完成的写作任务）' };
  }`;
  const selectionAfter = String.raw`  // averis-word-main-v2: never substitute another paper for an explicit selection.
  const explicit = typeof mainRelative !== 'undefined';
  if (explicit && (typeof mainRelative !== 'string' || !/\.tex$/i.test(mainRelative) ||
      /[:\\\0]/.test(mainRelative) || mainRelative.split('/').some(part => !part || part === '.' || part === '..'))) {
    return { success: false, error: '论文主文件路径无效' };
  }
  const candidates = explicit ? [mainRelative] : ${candidatesLiteral};
  const mainTex = candidates.map(relative => path.resolve(projectPath, relative)).find(candidate => {
    try {
      return fs.statSync(candidate).isFile() &&
        require('../core/path-guard').isInsidePath(fs.realpathSync(candidate), fs.realpathSync(projectPath));
    } catch (_) { return false; }
  });
  if (!mainTex) {
    return { success: false, error: explicit ? '所选论文主文件不存在或不在项目内' : ${JSON.stringify(missingMessage)} };
  }
  const paperDir = path.dirname(mainTex);
  const paperLang = getPaperLanguage(projectPath, mainTex);`;
  const envBefore = source.includes('env.AVERIS_WORD_MAIN_TEX = mainTex;')
    ? "  env.AVERIS_WORD_MAIN_TEX = mainTex;\n  env.PYTHONUTF8 = '1';"
    : "  env.PYTHONUTF8 = '1';";
  const pandocAnchor = '// ── pandoc 状态（必备工具，与 Python 必备库同级）：是否可用 + 版本 + 路径 + 来源 ──';
  const previousLanguage = `// averis-word-language-v1: prefer the saved task language; fall back to the main TeX content.
function getPaperLanguage(projectPath, mainTex) {
  try {
    const pref = JSON.parse(fs.readFileSync(path.join(projectPath, '求解', 'task-preferences.json'), 'utf-8'));
    if (pref.writingLang === 'en' || pref.writingLang === 'zh') return pref.writingLang;
  } catch {}
  try {
    return /[\\u3400-\\u9fff]/.test(fs.readFileSync(mainTex, 'utf-8')) ? 'zh' : 'en';
  } catch {
    return 'zh';
  }
}

${pandocAnchor}`;
  const recursiveLanguage = `// averis-word-language-v1: prefer the saved task language; inspect included chapters as a fallback.
function getPaperLanguage(projectPath, mainTex) {
  try {
    const pref = JSON.parse(fs.readFileSync(path.join(projectPath, '求解', 'task-preferences.json'), 'utf-8'));
    if (pref.writingLang === 'en' || pref.writingLang === 'zh') return pref.writingLang;
  } catch {}
  const seen = new Set();
  const pending = [mainTex];
  let readable = false;
  while (pending.length && seen.size < 200) {
    const file = path.resolve(pending.shift());
    if (seen.has(file)) continue;
    seen.add(file);
    let tex;
    try {
      tex = fs.readFileSync(file, 'utf-8');
      readable = true;
    } catch (_) { continue; }
    if (/[\\u3400-\\u9fff]/.test(tex)) return 'zh';
    tex = tex.replace(/(^|[^\\\\])%.*/g, '$1');
    const inputs = /\\\\(?:input|include)\\s*\\{([^}]+)\\}/g;
    let match;
    while ((match = inputs.exec(tex))) {
      const relative = match[1].trim();
      if (!relative || relative.includes('#')) continue;
      pending.push(path.resolve(path.dirname(file), /\\.tex$/i.test(relative) ? relative : relative + '.tex'));
    }
  }
  return readable ? 'en' : 'zh';
}

${pandocAnchor}`;
  const cjkBeforeComments = `    if (/[\\u3400-\\u9fff]/.test(tex)) return 'zh';
    tex = tex.replace(/(^|[^\\\\])%.*/g, '$1');`;
  const commentsBeforeCjk = `    tex = tex.replace(/(^|[^\\\\])%.*/g, '$1');
    if (/[\\u3400-\\u9fff]/.test(tex)) return 'zh';`;
  const localizedLanguage = recursiveLanguage.replace(cjkBeforeComments, commentsBeforeCjk);
  const languageBefore = source.includes('inspect included chapters as a fallback')
    ? recursiveLanguage
    : (source.includes('function getPaperLanguage(projectPath, mainTex)') ? previousLanguage : pandocAnchor);
  if (hasMainPatch && source.includes('  const paperLang = getPaperLanguage(projectPath, mainTex);')) {
    source = source.replace('  const paperLang = getPaperLanguage(projectPath, mainTex);\n', '');
  }
  return apply(source, 'word-export.js', [
    [languageBefore, localizedLanguage],
    [selectionBefore, selectionAfter],
    [envBefore, "  env.AVERIS_WORD_MAIN_TEX = mainTex;\n  env.AVERIS_WORD_LANG = paperLang;\n  env.PYTHONUTF8 = '1';"],
    [String.raw`function copyImagesForPandoc(mergedTex, workDir, paperDir) {
  const crypto = require('crypto');
  try {
    let tex = fs.readFileSync(mergedTex, 'utf-8');
    const imgDir = path.join(workDir, '图片', '外引');
    fs.mkdirSync(imgDir, { recursive: true });
    const re = /\\includegraphics(\[[^\]]*\])?\{([^}]+)\}/g;
    tex = tex.replace(re, function(m, opt, rel) {
      rel = String(rel).trim().replace(/^["']|["']$/g, '');   // 剥掉外围引号
      const src = path.isAbsolute(rel) ? rel : path.resolve(paperDir, rel);
      if (!fs.existsSync(src)) return m;   // 找不到的原样保留，pandoc 会提示
      try {
        const hash = crypto.createHash('md5').update(src + fs.statSync(src).mtimeMs).digest('hex').slice(0, 8);
        const ext = path.extname(src) || '.png';
        const name = 'img_' + hash + ext;
        const dst = path.join(imgDir, name);
        if (!fs.existsSync(dst)) fs.copyFileSync(src, dst);
        return '\\includegraphics' + (opt || '') + '{' + dst.replace(/\\/g, '/') + '}';
      } catch (_) { return m; }
    });
    fs.writeFileSync(mergedTex, tex, 'utf-8');
  } catch (_) {}
}`, String.raw`// averis-word-images-v1: unresolved images must fail the export, not disappear silently.
function copyImagesForPandoc(mergedTex, workDir, paperDir) {
  const crypto = require('crypto');
  const issues = [];
  let tex = fs.readFileSync(mergedTex, 'utf-8');
  const imgDir = path.join(workDir, '图片', '外引');
  fs.mkdirSync(imgDir, { recursive: true });
  const re = /\\includegraphics(\[[^\]]*\])?\{([^}]+)\}/g;
  tex = tex.replace(re, function(m, opt, rel) {
    rel = String(rel).trim().replace(/^["']|["']$/g, '');   // 剥掉外围引号
    const src = path.isAbsolute(rel) ? rel : path.resolve(paperDir, rel);
    try {
      const stat = fs.statSync(src);
      if (!stat.isFile()) {
        issues.push({ file: rel || m, reason: '源文件不存在或不是文件：' + src });
        return m;
      }
      const hash = crypto.createHash('md5').update(src + stat.mtimeMs).digest('hex').slice(0, 8);
      const ext = path.extname(src) || '.png';
      const name = 'img_' + hash + ext;
      const dst = path.join(imgDir, name);
      if (!fs.existsSync(dst)) fs.copyFileSync(src, dst);
      return '\\includegraphics' + (opt || '') + '{' + dst.replace(/\\/g, '/') + '}';
    } catch (e) {
      const reason = e.code === 'ENOENT'
        ? '源文件不存在：' + src
        : (e.code ? e.code + '：' : '') + (e.message || String(e));
      issues.push({ file: rel || m, reason });
      return m;
    }
  });
  fs.writeFileSync(mergedTex, tex, 'utf-8');
  return issues;
}`],
    [String.raw`    copyImagesForPandoc(mergedTex, workDir, paperDir);`, String.raw`    let imageIssues;
    try {
      imageIssues = copyImagesForPandoc(mergedTex, workDir, paperDir);
    } catch (e) {
      return { success: false, error: '整理引用图片失败：' + mergedTex + '：' + e.message };
    }
    if (imageIssues.length) {
      return { success: false, error: '整理引用图片失败：\n' + imageIssues.map(issue => '- ' + issue.file + '：' + issue.reason).join('\n') };
    }`],
    [`    if (r.status !== 0) { try { log('后处理警告: ' + (r.stderr || r.stdout || '').slice(-600)); } catch {} }`,
      `    if (r.status !== 0) {
      return { success: false, error: 'Word 后处理失败: ' + (r.stderr || r.stdout || '').slice(-1000) }; /* averis-word-postprocess-status-v1 */
    }`],
  ]);
}

/** Transform assets/word-export/merge_paper.py text. */
function patchMergePaper(source) {
  return apply(source, 'merge_paper.py', [
    [`def find_paper_dir():
    # Compatible with two layouts: task-synced (论文/论文.tex) and write-panel-created (论文.tex at project root)
    for cand in (os.path.join(ROOT, '论文'), ROOT):
        if os.path.exists(os.path.join(cand, '论文.tex')):
            return cand
    return os.path.join(ROOT, '论文')
PAPER = find_paper_dir()`, pythonSelector],
    ["main_tex = open(os.path.join(PAPER, '论文.tex'), encoding='utf-8').read()",
      "main_tex = open(MAIN_TEX, encoding='utf-8').read()"],
    [`MAIN_TEX = find_main_tex()
PAPER = os.path.dirname(MAIN_TEX)`, `MAIN_TEX = find_main_tex()
PAPER = os.path.dirname(MAIN_TEX)

# averis-word-language-v1: localize labels injected by the export pipeline.
LANG = 'en' if os.environ.get('AVERIS_WORD_LANG', '').lower() in ('en', 'english') else 'zh'
LABELS = {
    'abstract': 'Abstract' if LANG == 'en' else '摘要',
    'keywords': 'Keywords:' if LANG == 'en' else '关键词：',
    'figure': 'Figure' if LANG == 'en' else '图',
    'table': 'Table' if LANG == 'en' else '表',
    'equation': 'Equation' if LANG == 'en' else '式',
    'references': 'References' if LANG == 'en' else '参考文献',
}`],
    [`            label_map[lab] = ('图', counters['figure'])
        elif lab.startswith('tab:'):
            label_map[lab] = ('表', counters['table'])
        elif lab.startswith('eq:'):
            label_map[lab] = ('式', counters['equation'])`, `            label_map[lab] = (LABELS['figure'], counters['figure'])
        elif lab.startswith('tab:'):
            label_map[lab] = (LABELS['table'], counters['table'])
        elif lab.startswith('eq:'):
            label_map[lab] = (LABELS['equation'], counters['equation'])`],
    [String.raw`                prefix = ('图 %d ' % fig_no[0]) if cur == 'fig' else ('表 %d ' % tab_no[0])`, String.raw`                prefix = ('%s %d ' % (LABELS['figure'], fig_no[0])) if cur == 'fig' else ('%s %d ' % (LABELS['table'], tab_no[0]))`],
    [String.raw`                marker = '表 %d %s\n\n%s' % (cap_no[0], cap, marker)`, String.raw`                marker = '%s %d %s\n\n%s' % (LABELS['table'], cap_no[0], cap, marker)`],
    [String.raw`            caption = '表 %d %s' % (tbl_no[0], cap)`, String.raw`            caption = '%s %d %s' % (LABELS['table'], tbl_no[0], cap)`],
    [String.raw`    text = text.replace('\\begin{abstract}', '\\section*{摘要}')`, String.raw`    text = text.replace('\\begin{abstract}', '\\section*{' + LABELS['abstract'] + '}')`],
    [String.raw`    text = re.sub(r'\\keywords\{([^}]*)\}', r'\\par\\noindent\\textbf{关键词：}\1', text)`, String.raw`    text = re.sub(r'\\keywords\{([^}]*)\}', lambda mm: '\\par\\noindent\\textbf{' + LABELS['keywords'] + '}' + mm.group(1), text)`],
    [String.raw`        return bool(re.match(r'^(表|图)\s*\d+(\.\d+)*\s*\S', t))`, String.raw`        return bool(re.match(r'^(表|图|Figure|Table)\s*\d+(\.\d+)*\s*\S', t))`],
    [String.raw`        return '(%s)' % n if info[0] == '式' else n`, String.raw`        return '(%s)' % n if info[0] == LABELS['equation'] else n`],
    [String.raw`doc = doc.replace('\\begin{thebibliography}', '\\section*{参考文献}\n\n\\begin{thebibliography}')`, String.raw`doc = doc.replace('\\begin{thebibliography}', '\\section*{' + LABELS['references'] + '}\n\n\\begin{thebibliography}')`],
  ]);
}

/** Transform assets/word-export/render_flowcharts.py text. */
function patchRenderFlowcharts(source) {
  return apply(source, 'render_flowcharts.py', [
    ["PAPER = os.path.join(ROOT, '论文')", pythonSelector],
    ["    main_file = os.path.join(PAPER, '论文.tex')", '    main_file = MAIN_TEX'],
  ]);
}

/** Transform assets/word-export/layout.lua text. */
function patchWordLayout(source) {
  return apply(source, 'layout.lua', [
    [`local ctr = {0, 0, 0, 0, 0, 0}`, `-- averis-word-language-v1: keep English exports free of Chinese-only labels.
local LANG = (os.getenv('AVERIS_WORD_LANG') or ''):lower()
local IS_EN = LANG == 'en' or LANG == 'english'
local KEYWORD_MARK = IS_EN and 'Keywords:' or '关键词：'

local ctr = {0, 0, 0, 0, 0, 0}`],
    [`      '<w:r><w:rPr><w:rFonts w:ascii="宋体" w:hAnsi="宋体" w:eastAsia="宋体"/><w:b/><w:bCs/></w:rPr>' ..`, `      '<w:r><w:rPr>' .. (IS_EN and '' or '<w:rFonts w:ascii="宋体" w:hAnsi="宋体" w:eastAsia="宋体"/>') .. '<w:b/><w:bCs/></w:rPr>' ..`],
    [`    if c.t == 'Str' and c.text == '关键词：' then
      txt = c.text
    elseif c.t == 'Strong' and #c.content == 1
           and c.content[1].t == 'Str' and c.content[1].text == '关键词：' then`, `    if c.t == 'Str' and c.text == KEYWORD_MARK then
      txt = c.text
    elseif c.t == 'Strong' and #c.content == 1
           and c.content[1].t == 'Str' and c.content[1].text == KEYWORD_MARK then`],
    [`  if h.level == 1 then
    prefix = (CN[ctr[1]] or tostring(ctr[1])) .. '、'
  else`, `  if h.level == 1 then
    prefix = IS_EN and (tostring(ctr[1]) .. ' ') or ((CN[ctr[1]] or tostring(ctr[1])) .. '、')
  else`],
    [`      '<w:t xml:space="preserve">目录</w:t></w:r></w:p>'),`, `      '<w:t xml:space="preserve">' .. (IS_EN and 'Contents' or '目录') .. '</w:t></w:r></w:p>'),`],
    [`      '<w:r><w:t xml:space="preserve">（右键此处 → 更新域，或 Ctrl+A 后 F9 生成目录）</w:t></w:r>' ..`, `      '<w:r><w:t xml:space="preserve">' .. (IS_EN and '(Right-click here and choose Update Field, or press Ctrl+A then F9 to generate the table of contents.)' or '（右键此处 → 更新域，或 Ctrl+A 后 F9 生成目录）') .. '</w:t></w:r>' ..`],
  ]);
}

/** Transform assets/word-export/postprocess.py text. */
function patchWordPostprocess(source) {
  const paperDirAfter = `MAIN_TEX = os.environ.get('AVERIS_WORD_MAIN_TEX')
PAPER_DIR = os.path.dirname(os.path.abspath(MAIN_TEX)) if MAIN_TEX else os.path.join(ROOT, '论文')`;
  return apply(source, 'postprocess.py', [
    [`from lxml import etree`, `from lxml import etree

# averis-word-language-v1: localize labels and avoid Chinese caption fonts in English exports.
LANG = os.environ.get('AVERIS_WORD_LANG', '').lower()
IS_EN = LANG in ('en', 'english')
KEYWORD_LABEL = 'Keywords:' if IS_EN else '关键词：'`],
    [`PAPER_DIR = os.path.join(ROOT, '论文')`, paperDirAfter],
    [`    if content == '关键词：':`, `    if content == KEYWORD_LABEL:`],
    [`        rf.set(q('eastAsia'), '黑体')`, `        if not IS_EN:
            rf.set(q('eastAsia'), '黑体')`],
    [`        if '参考文献' in content:
            in_refs = True
            continue
        if '附录' in content:`, `        if '参考文献' in content or content.strip() == 'References':
            in_refs = True
            continue
        if '附录' in content or content.strip() in ('Appendix', 'Appendices'):`],
    [`              or (bool(re.match(r'^(图|表)\\s*\\d+', cap_text))`, `              or (bool(re.match(r'^(图|表|Figure|Table)\\s*\\d+', cap_text))`],
    [`        if heading and heading != '目录':`, `        if heading and heading not in ('目录', 'Contents'):`],
    [`        if has_pb and re.match(r'^[一二三四五六七八九十]+、', txt):`, `        if has_pb and re.match(r'^(?:[一二三四五六七八九十]+、|\\d+(?:\\.\\d+)*\\.?\\s+)', txt):`],
    [`    is_cap_text = (bool(re.match(r'^(图|表)\\s*\\d+', cap_text))`, `    is_cap_text = (bool(re.match(r'^(图|表|Figure|Table)\\s*\\d+', cap_text))`],
    [`            # 宋体 everywhere so the caption (and anything after it) is not 黑体
            rf.set(q('ascii'), '宋体')
            rf.set(q('hAnsi'), '宋体')
            rf.set(q('eastAsia'), '宋体')
            rf.set(q('cs'), '宋体')`, `            # Keep the reference font for English captions; Chinese captions use 宋体.
            if not IS_EN:
                rf.set(q('ascii'), '宋体')
                rf.set(q('hAnsi'), '宋体')
                rf.set(q('eastAsia'), '宋体')
                rf.set(q('cs'), '宋体')`],
  ]);
}

module.exports = { patchWordExport, patchMergePaper, patchRenderFlowcharts, patchWordLayout, patchWordPostprocess };
