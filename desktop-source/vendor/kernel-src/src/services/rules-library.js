// parse — 规则库服务（三层结构：common 公共 / solve 求解库 / paper 论文模板库）
//
// 顶层目录（项目内可见、可维护；打包后随应用分发并种入 userData）：
//   <rootDir>/rules-library/
//     common/主引导.md（求解流程主规则，注入prompt，不复制到工作区）
//     common/题目/读题规则.md（读题阶段规则，注入）
//     common/数据/读数据规则.md（读数据阶段规则，注入）
//     common/extensions/*（外挂规则：扩展组件）
//     solve/<方案名>/{求解规范.md, 求解计划模板.md, modules/}  内置方案，注入prompt
//     solve/用户-<名称>/{求解规范.md, 求解计划模板.md}  用户创建的方案，注入prompt
//     paper/{rules.md 共享全局约束} + paper/system/{main/<比赛>.tex, cls, fonts, sections/<章节>/<变体>/(+subs#), default.template.json}
//     paper/custom/{cls,fonts,cover + <名>/sections + template.json}  用户模板库（封面/摘要/格式复用系统）
//   外部外挂：
//     external/（index.md / solve-intensity.md / 01-solving/…）——由 loader 单独注入
//
// dev：rootDir = 项目根 → rules-library/ 直接就是项目里可见、可编辑的源；
// 打包：rootDir = userData → 首启把内置 app.asar/rules-library 种到 userData/rules-library（用户上传写这里）。
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { app } = require('electron');
const { createResourceManager, resolveTaskResources } = require('./resource-resolution');
const { assertRequiredRules } = require('./builtin-manifest');

const DEFAULT_SOLVE = 'parse内置';
const DEFAULT_PAPER = '高教社杯';

// paper 库仅一个物理文件夹：system/（所有模板共用，含系统默认变体 + 用户自建“用户-*”变体）
//   不再有 custom/；用户模板 = templates.json 里的命名组成（main + 每章选某个变体）。
const PAPER_BUILTIN_DIRS = ['system'];

function createRulesLibrary(rootDir, options = {}) {
  const baseDir = path.join(rootDir, 'rules-library');
  const commonDir = path.join(baseDir, 'common');
  const solveDir = path.join(baseDir, 'solve');
  const paperDir = path.join(baseDir, 'paper');
  const extDir = path.join(baseDir, 'external');
  const systemPaperDir = path.join(paperDir, 'system'); // 唯一物理模板库（主文件/sections/cls/fonts）
  // v4 单一库：用户自建变体直接写进 system/sections/NN.标题/用户-*/，与系统默认变体同库同构，无独立 custom 库。
  //   userPaperDir 保留为 system 的别名，供旧的用户模板读写函数继续落到唯一库里；用户模板的「命名组成」存 templates.json。
  const userPaperDir = systemPaperDir;
  // Execution resolves from this module's APP, never a stale unpacked or userData shadow.
  const officialRoot = options.officialRoot || path.resolve(__dirname, '../../rules-library');
  let _resources;
  let assemblyInputs = null;
  function resources() {
    if (!_resources) {
      const pkg=require('../../package.json');
      _resources = createResourceManager({officialRoot,cacheRoot:baseDir,appVersion:pkg.version,appBuildId:pkg.parseBuild?.id});
    }
    return _resources;
  }
  function getSolveSchemeDir(scheme) { return resources().schemeDir(scheme || DEFAULT_SOLVE).dir; }
  function migrateLegacyTaskResources(workDir) { return resources().migrateLegacyTask(workDir); }


  // LaTeX 编译产物：装配到工作区时一律过滤，避免污染工作区 / 覆盖用户编译结果
  const COMPILE_JUNK = ['.aux', '.log', '.out', '.synctex.gz', '.fls', '.fdb_latexmk', '.bbl', '.blg', '.toc', '.lof', '.lot', '.idx', '.ilg', '.nav', '.snm', '.vrb'];
  function isCompileJunk(name) {
    const n = String(name || '').toLowerCase();
    return COMPILE_JUNK.some(ext => n.endsWith(ext));
  }

  // 逐文件复制（兼容 asar 内 src：读字节写目标）
  function copyDirSafe(src, dst) {
    if (!fs.existsSync(src)) return false;
    if (!fs.existsSync(dst)) fs.mkdirSync(dst, { recursive: true });
    for (const item of fs.readdirSync(src, { withFileTypes: true })) {
      if (item.name.startsWith('.')) continue;
      if (!item.isDirectory() && isCompileJunk(item.name)) continue; // 过滤 LaTeX 编译产物
      const s = path.join(src, item.name), d = path.join(dst, item.name);
      if (item.isDirectory()) copyDirSafe(s, d);
      else {
        if (assemblyInputs) assemblyInputs.push(s);
        if (!fs.existsSync(path.dirname(d))) fs.mkdirSync(path.dirname(d), { recursive: true });
        fs.copyFileSync(s, d);
      }
    }
    return true;
  }
  function copyFileSafe(src, dst) {
    if (!fs.existsSync(src)) return false;
    if (!fs.existsSync(path.dirname(dst))) fs.mkdirSync(path.dirname(dst), { recursive: true });
    if (assemblyInputs) assemblyInputs.push(src);
    fs.copyFileSync(src, dst);
    return true;
  }

  // 复制用户模板到工作区时——不复制 .md 规则文件（规则走 prompt 注入）
  //   规则文件：论文章节规范.md / 规则.md / desc.txt / 读题规则.md / 读数据规则.md / 求解规范.md / 求解计划模板.md / 主规则.md
  const RULE_MD_NAMES = new Set(['论文章节规范.md', '规则.md', 'desc.txt', '读题规则.md', '读数据规则.md', '求解规范.md', '求解计划模板.md', '主规则.md', 'index.md']);
  function isRuleMd(name) { return RULE_MD_NAMES.has(String(name || '').trim()); }
  function copyDirSafeNoMd(src, dst) {
    if (!fs.existsSync(src)) return false;
    if (!fs.existsSync(dst)) fs.mkdirSync(dst, { recursive: true });
    for (const item of fs.readdirSync(src, { withFileTypes: true })) {
      if (item.name.startsWith('.')) continue;
      if (!item.isDirectory() && isCompileJunk(item.name)) continue;
      if (!item.isDirectory() && isRuleMd(item.name)) continue; // 跳过规则 .md
      const s = path.join(src, item.name), d = path.join(dst, item.name);
      if (item.isDirectory()) copyDirSafeNoMd(s, d);
      else {
        if (!fs.existsSync(path.dirname(d))) fs.mkdirSync(path.dirname(d), { recursive: true });
        fs.copyFileSync(s, d);
      }
    }
    return true;
  }

  // 用户论文模板路径辅助：value="用户-名称" → paper/custom/名称/
  function userPaperPath(value) {
    const name = String(value || '').startsWith(USER_PREFIX)
      ? String(value).slice(USER_PREFIX.length)
      : String(value || '');
    return path.join(userPaperDir, name);
  }

  function getCommonRulesDir() { return path.join(officialRoot,'common'); }
  function getExternalRulesDir() { return path.join(officialRoot,'external'); }

  // 求解方案列表：统一从 solve/ 目录读取，按 USER_PREFIX 区分内置/用户
  //   返回 { name: 显示名, value: 目录名, source: builtin|user }
  function listSolveSchemes() {
    const result = [];
    if (fs.existsSync(solveDir)) {
      fs.readdirSync(solveDir, { withFileTypes: true })
        .filter(d => d.isDirectory() && !d.name.startsWith('.') && !d.name.startsWith('待命名-')) // 跳过新建未完成留下的「待命名-*」临时目录，避免显示成规则
        .forEach(d => {
          if (d.name.startsWith(USER_PREFIX)) {
            result.push({ name: d.name.slice(USER_PREFIX.length), value: d.name, source: 'user' });
          } else {
            result.push({ name: d.name, value: d.name, source: 'builtin' });
          }
        });
    }
    return result;
  }
  // 新建求解规则时以内置「parse内置」为起点：把内置规则的内容整份拷进新建目录，用户在副本上改
  //   （副本保存后带「用户-」前缀 → 可右键重命名/删除；内置本体仍只读）
  function seedSolveFromBuiltin(destDir) {
    const src = getSolveSchemeDir('parse内置');
    if (!fs.existsSync(src)) return { ok: false, error: '内置求解规则缺失' };
    try { copyDirSafe(src, destDir); return { ok: true }; }
    catch (e) { return { ok: false, error: e.message }; }
  }
  // 两库结构：
  //   内置 = paper/system/main/*.tex（文件名去 .tex 即比赛名）
  //   用户 = templates.json 里 source:'user' 的模板（命名组成：main + 每章选变体；物理变体在 system/sections，无独立 custom 库）
  function listPaperFormats() {
    const result = [];
    const systemDir = path.join(paperDir, 'system');
    const mainDir = path.join(systemDir, 'main');
    if (mainDir && fs.existsSync(mainDir)) {
      for (const f of fs.readdirSync(mainDir, { withFileTypes: true })) {
        if (f.isFile() && /\.tex$/i.test(f.name) && !f.name.startsWith('.')) {
          const name = f.name.replace(/\.tex$/i, '');
          result.push({ name, value: name, source: 'builtin' });
        }
      }
    }
    // 用户模板 = templates.json 中 source:'user' 的组成（命名模板），不再有物理 custom 目录
    try {
      getTemplates().filter(t => t.source === 'user' && t.paperFormat).forEach(t => {
        result.push({ name: t.name, value: t.paperFormat, source: 'user' });
      });
    } catch (_) {}
    // 把最常用的「高教社杯」排到第一个（默认比赛），其余保持原有顺序（稳定排序，不按名字打乱）
    result.sort((a, b) => {
      const aw = a.name === DEFAULT_PAPER ? 0 : 1;
      const bw = b.name === DEFAULT_PAPER ? 0 : 1;
      return aw - bw;
    });
    return result;
  }

  // Cache migration never removes files and never guesses ownership from mtime.
  function ensureLibraries() {
    const manager = resources();
    assertRequiredRules(officialRoot,manager.manifest);
    const report = path.resolve(baseDir) === path.resolve(officialRoot)
      ? {manifestVersion:manager.manifest.version,copied:0,unchanged:0,conflicts:[],backups:[]}
      : manager.syncCache();
    try { require('../core/logger').log('[RulesSync] manifest=' + report.manifestVersion + ' copied=' + report.copied + ' conflicts=' + report.conflicts.length + ' backups=' + report.backups.length); } catch {}
    return {baseDir,commonDir,solveDir,paperDir,extDir,userTemplatesRoot:userTemplatesRoot(),resources:report};
  }

  // ── 模板预设（组合：名称 + 求解规则 + 论文；论文按赛名命名）──
  // source 字段：builtin=系统内置（网页端不显示）；user=用户自建（网页端只显示这些）
  function templatesPath() { return path.join(baseDir, 'templates.json'); }
  const USER_PREFIX = '用户-'; // 用户模板物化到 solve/paper 的目录前缀
  function userTemplatesRoot() { return path.join(baseDir, 'user-templates'); }
  function sanitizeDirName(raw) {
    const n = String(raw || '').trim();
    return n.replace(/[\\/:*?"<>|\r\n]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40) || '未命名模板';
  }
  function readTextFile(p) { try { return fs.readFileSync(p, 'utf-8'); } catch { return ''; } }
  function writeTextFile(p, content) {
    if (!fs.existsSync(path.dirname(p))) fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, String(content == null ? '' : content), 'utf-8');
  }

  function getTemplates() {
    try {
      const p = templatesPath();
      if (fs.existsSync(p)) {
        const t = JSON.parse(fs.readFileSync(p, 'utf-8'));
        // 即使 templates 为空数组也返回（用户删光模板后不应再恢复默认）
        if (Array.isArray(t.templates)) return t.templates;
      }
    } catch (e) { console.warn('parse: templates.json 读取失败:', e.message); }
    // 兜底（仅 templates.json 缺失/损坏时）：由 paper 库派生
    return listPaperFormats().map(f => ({ name: f.name, solveScheme: DEFAULT_SOLVE, paperFormat: f.name }));
  }

  function listTemplates() {
    // 校验每个模板引用的求解/论文规则是否仍存在（用户删过规则 → 标记，前端提示"已删除"）
    const schemeValues = new Set(listSolveSchemes().map(s => s.value));
    const formatValues = new Set(listPaperFormats().map(f => f.value));
    const list = getTemplates().map(t => {
      const out = Object.assign({}, t);
      out.solveMissing = !schemeValues.has(String(t.solveScheme || ''));
      out.paperMissing = !formatValues.has(String(t.paperFormat || ''));
      return out;
    });
    // 展示顺序：把最常用的「高教社杯」模板排在第一；内置（builtin）模板优先，用户自建（user）模板排在下方；组内保持 templates.json 原顺序
    //   （ES2019+ Array.sort 稳定，组内相对顺序不变，不会按名字打乱）
    return list.sort((a, b) => {
      const aw = a.name === DEFAULT_PAPER ? 0 : 1;
      const bw = b.name === DEFAULT_PAPER ? 0 : 1;
      if (aw !== bw) return aw - bw;
      const au = a.source === 'user' ? 1 : 0;
      const bu = b.source === 'user' ? 1 : 0;
      return au - bu;
    });
  }

  // 校验模板：名称 + 求解规则 + 论文 齐全即可（论文按赛名命名，不强制主名绑定）
  function validateTemplate(tpl) {
    const name = tpl && tpl.name ? String(tpl.name).trim() : '';
    const solveScheme = (tpl && tpl.solveScheme) || DEFAULT_SOLVE;
    const paperFormat = (tpl && tpl.paperFormat) || '';
    if (!name || !paperFormat) return { ok: false, error: '模板信息不完整（需 名称/论文）' };
    // 模板名称最多 7 个字（用码点计数，中文/emoji 都算 1）
    if ([...name].length > 7) return { ok: false, error: '模板名称最多 7 个字' };
    return { ok: true, template: { name, solveScheme, paperFormat, source: tpl.source || 'builtin', desc: (tpl.desc || '').slice(0, 200) } };
  }

  function saveTemplate(tpl) {
    const v = validateTemplate(tpl);
    if (!v.ok) return v;
    const list = getTemplates();
    const idx = list.findIndex(x => x.name === v.template.name);
    // 保留既有 source/desc（网页端用户模板不会被此函数覆盖为 builtin）
    const prev = idx >= 0 ? list[idx] : null;
    // 组合保存（save-template）只管理「名称+求解规则+模板格式」这个组合，绝不能把拼接器已保存的 composition
    //   摸掉——否则会出现「保存的好好的，回去看模板内容全没了」。更新时显式保留 composition/updatedAt。
    if (idx >= 0) {
      // 更新：保留既有 source（内置模板保持内置；用户模板保持 user）+ 既有 composition/updatedAt
      list[idx] = { ...v.template, source: prev.source || 'user', desc: v.template.desc || prev.desc || '', composition: prev.composition, updatedAt: prev.updatedAt };
    } else {
      // 新建模板：桌面端创建的一律标记为 user（可删除）；仅 templates.json 预置的才是 builtin
      list.push({ ...v.template, source: 'user' });
    }
    try { fs.writeFileSync(templatesPath(), JSON.stringify({ templates: list }, null, 2), 'utf-8'); }
    catch (e) { return { ok: false, error: '写入 templates.json 失败: ' + e.message }; }
    return { ok: true, template: v.template };
  }

  // 删除模板（仅移除组合记录，不删除已生成的工作区目录）
  function deleteTemplate(name) {
    const n = String(name || '').trim();
    if (!n) return { ok: false, error: '缺少模板名称' };
    const list = getTemplates();
    const tpl = list.find(x => x.name === n);
    if (!tpl) return { ok: false, error: '模板不存在: ' + n };
    // 系统内置模板（source:'builtin'）不可删除
    if (tpl.source === 'builtin') return { ok: false, error: '「' + n + '」是系统内置模板，不可删除' };
    const next = list.filter(x => x.name !== n);
    try { fs.writeFileSync(templatesPath(), JSON.stringify({ templates: next }, null, 2), 'utf-8'); }
    catch (e) { return { ok: false, error: '写入 templates.json 失败: ' + e.message }; }
    return { ok: true };
  }

  // ════════════════════════════════════════════
  // 用户模板（source:'user'）—— 网页端模板编辑器读写
  // 内容区：rules-library/user-templates/<名称>/
  //   求解规范.md、论文章节规范.md、论文.tex、format.cls、章节*.tex
  // 物化区（运行时 assembleWorkspace 直接从库目录装配，必须落盘）：
  //   solve/用户-<名称>/求解规范.md   →  工作区 求解/
  //   paper/用户-<名称>/论文章节规范.md+论文.tex+format.cls+*.tex → 工作区 论文/
  // templates.json 条目 {name, source:'user', solveScheme:'用户-<名称>', paperFormat:'用户-<名称>'}
  // ════════════════════════════════════════════
  function userSlug(name) { return USER_PREFIX + sanitizeDirName(name); }
  function userRoot(name) { return path.join(userTemplatesRoot(), sanitizeDirName(name)); }

  // 默认 LaTeX 骨架（无参考格式时保证 论文.tex / format.cls 存在）
  function defaultLatexFiles() {
    return [
      { name: 'format.cls', content: '\\NeedsTeXFormat{LaTeX2e}\n\\ProvidesClass{format}[parse user template]\n\\LoadClass[12pt]{ctexart}\n\\RequirePackage{amsmath,amssymb,geometry,graphicx,booktabs,multirow,enumitem}\n\\geometry{a4paper,top=2.5cm,bottom=2.5cm,left=3cm,right=3cm}\n\\endinput\n' },
      { name: '论文.tex', content: '\\documentclass{format}\n\\begin{document}\n\n%%% 在这里编写你的论文模板骨架：\n%%% \\section{问题重述} ... \\input{章节文件} ...\n\n\\end{document}\n' }
    ];
  }

  function ensureLatexPresent(files) {
    const list = Array.isArray(files) ? files.filter(f => f && f.name) : [];
    const def = defaultLatexFiles();
    const out = list.slice();
    // CLS 由系统内置自动提供：即使已有 论文.tex，也始终补上默认 format.cls（缺则编译失败）
    if (!out.some(f => f.name === 'format.cls')) out.unshift(def[0]);
    if (!out.some(f => f.name === '论文.tex')) out.push(def[1]);
    return out;
  }

  // 分体结构：从主文件 论文.tex 里解析 \input{X} / \include{X}，
  //   为每个被引用但尚未存在的章节生成空占位 .tex 文件（AI 运行时填充）。
  function autoSectionFiles(files) {
    const list = Array.isArray(files) ? files.filter(f => f && f.name) : [];
    const main = list.find(f => f.name === '论文.tex');
    if (!main || !main.content) return list;
    const re = /\\(?:input|include)\{([^}]+)\}/g;
    const refs = [];
    let m;
    while ((m = re.exec(main.content)) !== null) {
      let n = (m[1] || '').trim().replace(/\.tex$/i, '');
      if (n && !refs.includes(n)) refs.push(n);
    }
    for (const n of refs) {
      const fname = n + '.tex';
      if (!list.some(f => f.name === fname)) list.push({ name: fname, content: '' });
    }
    return list;
  }

  function writeUserContent(slug, tpl) {
    // 直接写入统一目录（solve/用户-<slug>/ 和 paper/custom/<slug>/）
    const solvePath = path.join(solveDir, userSlug(slug));
    if (!fs.existsSync(userPaperDir)) fs.mkdirSync(userPaperDir, { recursive: true });
    const paperPath = path.join(userPaperDir, sanitizeDirName(slug));
    writeTextFile(path.join(solvePath, '求解规范.md'), tpl.solveMd || '');
    // 复制内置求解计划模板
    const builtinPlan = path.join(solveDir, 'parse内置', '求解计划模板.md');
    if (fs.existsSync(builtinPlan)) {
      fs.copyFileSync(builtinPlan, path.join(solvePath, '求解计划模板.md'));
    }
    writeTextFile(path.join(paperPath, '论文章节规范.md'), tpl.paperMd || '');
    const latex = autoSectionFiles(ensureLatexPresent(tpl.latexFiles));
    for (const f of latex) {
      const safe = path.basename(f.name);
      if (safe === '.' || safe.includes('..')) continue;
      writeTextFile(path.join(paperPath, safe), f.content);
    }
    return latex;
  }

  // 物化到 solve/、paper/custom/（运行时装配用）
  function materializeUser(slug, solveMd, paperMd, latex) {
    const solvePath = path.join(solveDir, userSlug(slug));
    if (!fs.existsSync(userPaperDir)) fs.mkdirSync(userPaperDir, { recursive: true });
    const paperPath = path.join(userPaperDir, sanitizeDirName(slug));
    if (fs.existsSync(solvePath)) fs.rmSync(solvePath, { recursive: true, force: true });
    if (fs.existsSync(paperPath)) fs.rmSync(paperPath, { recursive: true, force: true });
    fs.mkdirSync(paperPath, { recursive: true });
    writeTextFile(path.join(solvePath, '求解规范.md'), solveMd || '');
    // 复制内置求解计划模板
    const builtinPlan2 = path.join(solveDir, 'parse内置', '求解计划模板.md');
    if (fs.existsSync(builtinPlan2)) {
      fs.copyFileSync(builtinPlan2, path.join(solvePath, '求解计划模板.md'));
    }
    writeTextFile(path.join(paperPath, '论文章节规范.md'), paperMd || '');
    for (const f of latex) {
      const safe = path.basename(f.name);
      if (safe === '.' || safe.includes('..')) continue;
      writeTextFile(path.join(paperPath, safe), f.content);
    }
  }

  function listUserTemplates() {
    return getTemplates().filter(t => t.source === 'user');
  }

  // 新建用户模板；重名（含内置）拒绝
  function createUserTemplate(input) {
    const name = input && input.name ? String(input.name).trim() : '';
    if (!name) return { ok: false, error: '模板名称不能为空' };
    if ([...name].length > 7) return { ok: false, error: '模板名称最多 7 个字' };
    if (getTemplates().some(t => t.name === name)) return { ok: false, error: '模板名称已存在: ' + name };
    const slug = sanitizeDirName(name);
    writeUserContent(slug, input);
    const entry = {
      name, source: 'user',
      solveScheme: userSlug(slug), paperFormat: userSlug(slug),
      desc: (input.desc || '').slice(0, 200),
      updatedAt: new Date().toISOString(),
    };
    const list = getTemplates();
    list.push(entry);
    try { fs.writeFileSync(templatesPath(), JSON.stringify({ templates: list }, null, 2), 'utf-8'); }
    catch (e) { return { ok: false, error: '写入 templates.json 失败: ' + e.message }; }
    return { ok: true, template: { name, source: 'user', solveScheme: entry.solveScheme, paperFormat: entry.paperFormat } };
  }

  // 读取用户模板完整内容（含 latex 文件内容）
  function readUserTemplate(name) {
    const tpl = getTemplates().find(t => t.name === name && t.source === 'user');
    if (!tpl) return { ok: false, error: '用户模板不存在: ' + name };
    const solvePath = path.join(solveDir, userSlug(name));
    const paperPath = path.join(userPaperDir, sanitizeDirName(name));
    const latexFiles = [];
    if (fs.existsSync(paperPath)) {
      for (const f of fs.readdirSync(paperPath)) {
        if (f.startsWith('.') || f === '论文章节规范.md') continue;
        if (/\.(tex|cls|sty)$/i.test(f)) latexFiles.push({ name: f, content: readTextFile(path.join(paperPath, f)) });
      }
    }
    return {
      ok: true,
      template: {
        name, source: 'user',
        solveScheme: tpl.solveScheme, paperFormat: tpl.paperFormat,
        desc: tpl.desc || '',
        solveMd: readTextFile(path.join(solvePath, '求解规范.md')),
        paperMd: readTextFile(path.join(paperPath, '论文章节规范.md')),
        latexFiles, updatedAt: tpl.updatedAt || '',
      },
    };
  }

  // 更新用户模板内容
  function updateUserTemplate(name, input) {
    const tpl = getTemplates().find(t => t.name === name && t.source === 'user');
    if (!tpl) return { ok: false, error: '用户模板不存在: ' + name };
    const slug = sanitizeDirName(name);
    writeUserContent(slug, input);
    tpl.desc = (input.desc != null ? String(input.desc) : tpl.desc).slice(0, 200);
    tpl.updatedAt = new Date().toISOString();
    try { fs.writeFileSync(templatesPath(), JSON.stringify({ templates: getTemplates() }, null, 2), 'utf-8'); }
    catch (e) { return { ok: false, error: '写入 templates.json 失败: ' + e.message }; }
    return { ok: true };
  }

  // ════════════════════════════════════════════
  // 用户规则统一存储：直接存到 solve/ 和 paper/ 目录，用 USER_PREFIX 区分
  //   求解模板：rules-library/solve/用户-<名称>/求解规范.md
  //   论文模板：rules-library/paper/用户-<名称>/论文章节规范.md + *.tex/.cls/.sty
  // ════════════════════════════════════════════
  function userSolveRoot() { return solveDir; }
  function userPaperRoot() { return paperDir; }
  // 未保存模板的临时区（userData/tmp/parse-new-templates）：启动时整体清理
  function newTemplatesRoot() {
    let ud = '';
    try { ud = app.getPath('userData'); } catch (_) {}
    if (!ud) ud = require('os').homedir();
    return path.join(ud, 'tmp', 'parse-new-templates');
  }
  function newSolveRoot() { return path.join(newTemplatesRoot(), 'solve'); }
  function newPaperRoot() { return path.join(newTemplatesRoot(), 'paper'); }

  function statMtime(p) { try { return fs.statSync(p).mtime.toISOString(); } catch { return ''; } }

  function listUserSolveTemplates() {
    if (!fs.existsSync(solveDir)) return [];
    return fs.readdirSync(solveDir, { withFileTypes: true })
      .filter(d => d.isDirectory() && d.name.startsWith(USER_PREFIX))
      .map(d => {
        const dir = path.join(solveDir, d.name);
        const md = readTextFile(path.join(dir, '求解规范.md'));
        return { name: d.name.slice(USER_PREFIX.length), kind: 'solve', source: 'user', updatedAt: statMtime(dir), hasContent: !!md.trim(), desc: readTextFile(path.join(dir, 'desc.txt')) };
      })
      .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
  }

  function createUserSolveTemplate(input) {
    const name = input && input.name ? String(input.name).trim() : '';
    if (!name) return { ok: false, error: '模板名称不能为空' };
    const safe = sanitizeDirName(name);
    const slug = USER_PREFIX + safe;
    const dir = path.join(solveDir, slug);
    if (fs.existsSync(dir)) return { ok: false, error: '模板名称已存在: ' + name };
    fs.mkdirSync(dir, { recursive: true });
    writeTextFile(path.join(dir, '求解规范.md'), input.solveMd || '');
    // 复制内置求解计划模板
    const builtinPlan3 = path.join(solveDir, 'parse内置', '求解计划模板.md');
    if (fs.existsSync(builtinPlan3)) {
      fs.copyFileSync(builtinPlan3, path.join(dir, '求解计划模板.md'));
    }
    return { ok: true, template: { name: safe, kind: 'solve', source: 'user' } };
  }

  function readUserSolveTemplate(name) {
    const safe = sanitizeDirName(name);
    const dir = path.join(solveDir, USER_PREFIX + safe);
    if (!fs.existsSync(dir)) return { ok: false, error: '求解模板不存在: ' + name };
    return { ok: true, template: { name: safe, kind: 'solve', source: 'user', solveMd: readTextFile(path.join(dir, '求解规范.md')), desc: readTextFile(path.join(dir, 'desc.txt')), updatedAt: statMtime(dir) } };
  }

  function updateUserSolveTemplate(name, input) {
    const safe = sanitizeDirName(name);
    const dir = path.join(solveDir, USER_PREFIX + safe);
    if (!fs.existsSync(dir)) return { ok: false, error: '求解模板不存在: ' + name };
    writeTextFile(path.join(dir, '求解规范.md'), input.solveMd || '');
    return { ok: true };
  }

  // 删除规则后同步清理 templates.json 里的组合引用（指向已删物化名的组合模板一并移除）
  function pruneTemplatesBySlug(slug) {
    try {
      const p = templatesPath();
      if (!fs.existsSync(p)) return;
      const t = JSON.parse(fs.readFileSync(p, 'utf-8'));
      if (!Array.isArray(t.templates)) return;
      const next = t.templates.filter(x => !(x.solveScheme === slug && x.paperFormat === slug));
      if (next.length !== t.templates.length) {
        fs.writeFileSync(p, JSON.stringify({ templates: next }, null, 2), 'utf-8');
      }
    } catch (_) {}
  }

  function deleteUserSolveTemplate(name) {
    const safe = sanitizeDirName(name);
    const dir = path.join(solveDir, USER_PREFIX + safe);
    if (!fs.existsSync(dir)) return { ok: false, error: '求解模板不存在: ' + name };
    fs.rmSync(dir, { recursive: true, force: true });
    pruneTemplatesBySlug(USER_PREFIX + safe);
    return { ok: true };
  }

  // ── 论文模板库（支持子目录 + 二进制字体）──
  const BINARY_EXTS = ['.ttf','.otf','.woff','.woff2','.png','.jpg','.jpeg','.gif','.ico','.pdf','.bin','.dat'];
  function isBinaryExt(name) {
    const n = String(name||'').split('.').pop().toLowerCase();
    return BINARY_EXTS.indexOf('.' + n) >= 0;
  }
  // 相对路径清洗（防目录穿越）
  function relToSafe(rel) {
    return String(rel||'').replace(/\\/g,'/').split('/').filter(s => s && s !== '.' && s !== '..').join('/');
  }
  // 递归读取目录内所有文件，二进制转 base64
  function readDirAll(dir, base, out) {
    if (!fs.existsSync(dir)) return;
    for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
      if (f.name.startsWith('.')) continue;
      const full = path.join(dir, f.name);
      const rel = base ? base + '/' + f.name : f.name;
      if (f.isDirectory()) readDirAll(full, rel, out);
      else out.push({ name: rel, binary: isBinaryExt(f.name), content: isBinaryExt(f.name) ? fs.readFileSync(full).toString('base64') : readTextFile(full) });
    }
  }
  // 写一组文件（文本 utf-8 / 二进制 base64），自动建子目录
  function writeLatexFiles(dir, latex) {
    for (const f of latex || []) {
      const rel = relToSafe(f.name);
      if (!rel) continue;
      const target = path.join(dir, rel);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      if (f.binary || isBinaryExt(f.name)) fs.writeFileSync(target, Buffer.from(String(f.content||''), 'base64'));
      else writeTextFile(target, f.content || '');
    }
  }
  // 清理目录中不在新文件集合里的文件（递归）
  function listUserPaperTemplates() {
    if (!fs.existsSync(userPaperDir)) return [];
    return fs.readdirSync(userPaperDir, { withFileTypes: true })
      .filter(d => d.isDirectory() && !d.name.startsWith('.'))
      .map(d => {
        const dir = path.join(userPaperDir, d.name);
        const all = [];
        readDirAll(dir, '', all);
        return { name: d.name, kind: 'paper', source: 'user', updatedAt: statMtime(dir), fileCount: all.filter(x => x.name !== '论文章节规范.md' && x.name !== 'desc.txt').length, desc: readTextFile(path.join(dir, 'desc.txt')) };
      })
      .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
  }

  // 用户章节占位模板（新建章节无内容时播种一个干净的 \section 骨架）
  function userSectionPlaceholder(key) {
    return '\n% ═══ 用户章节「' + key + '」写作规则 —— 模板内嵌，AI 先读本文件再写 ═══\n' +
      '% 在本章节写入你的内容；% 注释即为写作指引，随模板自描述。\n' +
      '\\section{' + key + '}\n\n' +
      '...\n';
  }

  // 用户论文模板 = template.json + sections/<章节>/<变体>/main.tex（可带子文件）
  //   input = { name, desc?, sections: [{ key, variant?, newpage?, files?:[{name,content}] }] }
  function createUserPaperTemplate(input) {
    const name = input && input.name ? String(input.name).trim() : '';
    if (!name) return { ok: false, error: '模板名称不能为空' };
    const safe = sanitizeDirName(name);
    if (!fs.existsSync(userPaperDir)) fs.mkdirSync(userPaperDir, { recursive: true });
    const dir = path.join(userPaperDir, safe);
    if (fs.existsSync(dir)) return { ok: false, error: '模板名称已存在: ' + name };
    fs.mkdirSync(dir, { recursive: true });
    const raw = Array.isArray(input.sections) ? input.sections : [];
    const sections = raw.map(s => ({ key: String(s.key || '未命名章节').trim(), variant: s.variant || 'default', newpage: !!s.newpage }));
    writeTextFile(path.join(dir, 'template.json'), JSON.stringify({ name: safe, sections }, null, 2));
    for (const s of raw) {
      const key = String(s.key || '未命名章节').trim();
      const variant = s.variant || 'default';
      const vdir = path.join(dir, 'sections', key, variant);
      fs.mkdirSync(vdir, { recursive: true });
      if (Array.isArray(s.files) && s.files.length) {
        for (const f of s.files) { if (f && f.name) writeTextFile(path.join(vdir, f.name), String(f.content || '')); }
      } else {
        writeTextFile(path.join(vdir, 'main.tex'), userSectionPlaceholder(key));
      }
    }
    if (input.desc) writeTextFile(path.join(dir, 'desc.txt'), String(input.desc));
    return { ok: true, template: { name: safe, kind: 'paper', source: 'user', sections } };
  }

  function readUserPaperTemplate(name) {
    const safe = sanitizeDirName(name);
    const dir = path.join(userPaperDir, safe);
    if (!fs.existsSync(dir)) return { ok: false, error: '论文模板不存在: ' + name };
    let sections = [];
    try { const j = JSON.parse(readTextFile(path.join(dir, 'template.json'))); if (Array.isArray(j.sections)) sections = j.sections; } catch (_) {}
    const readSec = sections.map(s => {
      const key = String(s.key || '未命名章节').trim();
      const variant = s.variant || 'default';
      const vdir = path.join(dir, 'sections', key, variant);
      const files = [];
      if (fs.existsSync(vdir)) readDirAll(vdir, '', files);
      return { key, variant, newpage: !!s.newpage, files: files.filter(x => x.name !== 'desc.txt') };
    });
    return { ok: true, template: { name: safe, kind: 'paper', source: 'user', sections: readSec, desc: readTextFile(path.join(dir, 'desc.txt')), updatedAt: statMtime(dir) } };
  }

  function updateUserPaperTemplate(name, input) {
    const safe = sanitizeDirName(name);
    const dir = path.join(userPaperDir, safe);
    if (!fs.existsSync(dir)) return { ok: false, error: '论文模板不存在: ' + name };
    const raw = Array.isArray(input.sections) ? input.sections : [];
    const sections = raw.map(s => ({ key: String(s.key || '未命名章节').trim(), variant: s.variant || 'default', newpage: !!s.newpage }));
    writeTextFile(path.join(dir, 'template.json'), JSON.stringify({ name: safe, sections }, null, 2));
    // 重写 sections
    try { fs.rmSync(path.join(dir, 'sections'), { recursive: true, force: true }); } catch (_) {}
    for (const s of raw) {
      const key = String(s.key || '未命名章节').trim();
      const variant = s.variant || 'default';
      const vdir = path.join(dir, 'sections', key, variant);
      fs.mkdirSync(vdir, { recursive: true });
      if (Array.isArray(s.files) && s.files.length) {
        for (const f of s.files) { if (f && f.name) writeTextFile(path.join(vdir, f.name), String(f.content || '')); }
      } else {
        writeTextFile(path.join(vdir, 'main.tex'), userSectionPlaceholder(key));
      }
    }
    if (input.desc) writeTextFile(path.join(dir, 'desc.txt'), String(input.desc));
    return { ok: true };
  }

  // v4 拼接模式：按「NN.标题」编号顺序列出章节模块（key + 来源 + 变体递归 subs），供制作器分级选择。
  //   templateRoot = 模板根（system 或 custom/<名>），扫描 sections/NN.标题/<变体>/。
  //   key = NN. 后的标题（如“摘要”）；variants = 该章节的可选“变体文件夹”（如 模型建立求解（默认）），
  //   每个变体的 subs 递归 = 下一级“块文件夹”（如 问题#的模型建立与求解（默认）/），再下一级为 数据预处理/模型建立/模型求解/结果分析…
  function listPaperSections(templateRoot) {
    const libRoot = templateRoot || systemPaperDir;
    const sectionsDir = path.join(libRoot, 'sections');
    if (!fs.existsSync(sectionsDir)) return [];
    const isUserRoot = templateRoot && templateRoot !== systemPaperDir;
    const src = isUserRoot ? 'user' : 'system';
    // 统一递归扫描“块文件夹”：dir 下一层的每个子目录 = 一个块（可含 .tex + 可选 subs/）。
    //   返回 [{name, source, isDef, isUser, path, subs:[…递归]}]；path=从 sections/ 起的相对层级路径（供预览读 .tex）。
    function scanBlocks(dir, baseSegs) {
      if (!fs.existsSync(dir)) return [];
      const segs = baseSegs || [];
      return fs.readdirSync(dir, { withFileTypes: true })
        .filter(x => x.isDirectory() && !x.name.startsWith('.') && x.name !== 'subs')
        .map(b => {
          // 来源按「变体末尾识别符」判定：以「（用户）」结尾=用户，否则系统；用户自建即使中间含「默认」也按末尾识别
          const isUser = /（用户）|\(用户\)$/.test(b.name);
          const isDef = /（默认）|\(默认\)|（default）|\(default\)$/.test(b.name);
          return {
            name: b.name,
            source: isUser ? 'user' : 'system',
            isDef: isDef,
            isUser: isUser,
            path: segs.concat([b.name]),
            subs: scanBlocks(path.join(dir, b.name, 'subs'), segs.concat([b.name, 'subs'])),
          };
        });
    }
    const chapters = scanNumberedSections(sectionsDir);
    return chapters.map(ch => ({
      key: ch.key,
      dir: ch.dir,
      variants: scanBlocks(path.join(sectionsDir, ch.dir), [ch.dir]),
    }));
  }

  // v4 读某章节变体的内容文件 + 其 subs/ 下的子块（分级递归；按 NN.编号目录定位）。
  //   候选：[templateRoot]/sections/<NN.标题>/<变体>/ → system 同，templateRoot 缺省为 system。
  function variantDirFor(templateRoot, k, v) {
    function resolve(root) {
      const secDir = path.join(root, 'sections');
      if (!fs.existsSync(secDir)) return null;
      // 先试 key 作为直接目录名；否则按 NN.编号扫描定位到 key 对应的实际目录
      let target = path.join(secDir, k);
      if (!fs.existsSync(target)) {
        const found = scanNumberedSections(secDir).filter(s => s.key === k)[0];
        if (!found) return null;
        target = path.join(secDir, found.dir);
      }
      const vdir = path.join(target, v);
      return fs.existsSync(vdir) ? vdir : null;
    }
    if (templateRoot) { const p = resolve(templateRoot); if (p) return p; }
    return resolve(systemPaperDir);
  }

  function readContentEntry(key, variant, templateRoot) {
    const k = String(key || '').trim();
    const v = String(variant || 'default').trim();
    const vdir = variantDirFor(templateRoot, k, v);
    if (!vdir) return { ok: false, error: '未找到内容：' + k + '/' + v };
    // 内容文件：变体根第一个 .tex（无则空）；subs 子块按 NN 扫描
    let content = '';
    for (const f of fs.readdirSync(vdir, { withFileTypes: true })) {
      if (f.isFile() && /\.tex$/i.test(f.name)) { content = fs.readFileSync(path.join(vdir, f.name), 'utf-8'); break; }
    }
    const subs = scanNumberedSections(path.join(vdir, 'subs')).map(function(s) { return { name: s.key }; });
    return { ok: true, key: k, variant: v, content: content, subs: subs };
  }

  // v3 读某内容块内的指定子文件（层级子块，如 5.1.1分析与准备）
  function readContentFile(key, variant, fileName, templateRoot) {
    const k = String(key || '').trim(), v = String(variant || 'default').trim(), fn = String(fileName || '').trim();
    const vdir = variantDirFor(templateRoot, k, v);
    if (vdir && fs.existsSync(vdir) && /\.tex$/i.test(fn)) {
      const c = path.join(vdir, fn);
      if (fs.existsSync(c)) return { ok: true, key: k, variant: v, name: fn, content: fs.readFileSync(c, 'utf-8') };
    }
    return { ok: false, error: '未找到子内容：' + k + '/' + v + '/' + fn };
  }

  // v4 按「相对 system/sections/ 的层级路径」读某文件夹里唯一的 .tex（供组合器 2/3/4 列预览）。
  //   relPath = 层级段数组，如 ['05.模型建立与求解','模型建立求解（默认）','subs','数据预处理（默认）']；
  //   解析到目录后取其第一个 .tex（每个文件夹唯一一个 .tex）。templateRoot 缺省 system。
  function readPaperFile(relPath, templateRoot) {
    const segs = Array.isArray(relPath) ? relPath.map(s => String(s).trim()).filter(Boolean) : [];
    if (!segs.length) return { ok: false, error: '路径为空' };
    const root = templateRoot || systemPaperDir;
    let base = path.join(root, 'sections');
    for (const seg of segs) {
      if (seg === '..' || seg.includes('/') || seg.includes('\\') || seg.includes(':') || seg.includes('\0')) return { ok: false, error: '非法路径段' };
      base = path.join(base, seg);
    }
    // 目录：取其第一个 .tex；若 path 本身是 .tex 文件则直接读
    if (fs.existsSync(base) && fs.statSync(base).isFile() && /\.tex$/i.test(base)) {
      return { ok: true, path: segs.join('/'), content: fs.readFileSync(base, 'utf-8') };
    }
    if (fs.existsSync(base) && fs.statSync(base).isDirectory()) {
      for (const f of fs.readdirSync(base, { withFileTypes: true })) {
        if (f.isFile() && /\.tex$/i.test(f.name)) {
          return { ok: true, path: segs.join('/') + '/' + f.name, content: fs.readFileSync(path.join(base, f.name), 'utf-8') };
        }
      }
    }
    return { ok: false, error: '未找到 .tex：' + segs.join('/') };
  }

  // v4 按「相对 system/sections/ 的层级路径」写某文件夹里的 .tex（预览区保存）。
  //   relPath 指到文件夹（取第一个 .tex）或直接到 .tex 文件；content 覆盖写入。
  function savePaperFile(relPath, content) {
    const segs = Array.isArray(relPath) ? relPath.map(s => String(s).trim()).filter(Boolean) : [];
    if (!segs.length) return { ok: false, error: '路径为空' };
    const root = systemPaperDir;
    let base = path.join(root, 'sections');
    for (const seg of segs) {
      if (seg === '..' || seg.includes('/') || seg.includes('\\') || seg.includes(':') || seg.includes('\0')) return { ok: false, error: '非法路径段' };
      base = path.join(base, seg);
    }
    // 定位目标文件：目录 → 第一个 .tex；直接 .tex → 本身
    let target = null;
    if (fs.existsSync(base) && fs.statSync(base).isFile() && /\.tex$/i.test(base)) target = base;
    else if (fs.existsSync(base) && fs.statSync(base).isDirectory()) {
      for (const f of fs.readdirSync(base, { withFileTypes: true })) {
        if (f.isFile() && /\.tex$/i.test(f.name)) { target = path.join(base, f.name); break; }
      }
    }
    if (!target) return { ok: false, error: '未找到可保存的 .tex：' + segs.join('/') };
    writeTextFile(target, String(content != null ? content : ''));
    return { ok: true, path: segs.join('/') };
  }

  // 保存一个章节变体条目（新建章节/更新内容）——写入 templateRoot/sections/<章节>/<变体>/
  //   用户约定：新建 = 一个新文件夹（内容块名），内部放「同名 .tex」；若该层不为最末层级，再预建 subs/ 子块目录（下一级切换内容）。
  //   识别后缀（（用户）/（默认）等）只加在文件夹名上用于来源判定；.tex 文件名用去掉后缀的裸名。
  function saveContentEntry(key, variant, content, templateRoot) {
    const k = String(key || '').trim();
    if (!k) return { ok: false, error: '章节名不能为空' };
    const v = String(variant || 'default').trim();
    const dir = path.join(templateRoot || systemPaperDir, 'sections', k, v);
    fs.mkdirSync(dir, { recursive: true });
    // .tex 文件名：去掉末尾来源识别符（（用户）/（默认）/…），与 copySectionRecursive 的剥离规则一致。
    const fileBase = String(v).replace(/（默认）$|（用户）$|（default）$|（custom）$|\(默认\)$|\(用户\)$|\(default\)$|\(custom\)$/, '') || k;
    writeTextFile(path.join(dir, fileBase + '.tex'), String(content != null ? content : ''));
    // 非最末层级（一级标题变体下仍有二级/三级）：预建 subs/，供下一级切换内容存放。
    fs.mkdirSync(path.join(dir, 'subs'), { recursive: true });
    return { ok: true, key: k, variant: v };
  }

  // 新建一个「章节空壳」文件夹（第1列）：sections/NN.标题/ —— 仅建目录，无 .tex、无 subs（用户约定：第1层不配套产生内容）。
  //   NN = 现有章节最大编号 + 1；标题 = 用户输入（章节本身无识别后缀）。
  function createPaperSection(title, templateRoot) {
    const t = String(title || '').trim();
    if (!t) return { ok: false, error: '章节名不能为空' };
    const root = templateRoot || systemPaperDir;
    const sectionsDir = path.join(root, 'sections');
    if (!fs.existsSync(sectionsDir)) fs.mkdirSync(sectionsDir, { recursive: true });
    let maxNum = 0;
    for (const d of fs.readdirSync(sectionsDir, { withFileTypes: true })) {
      if (!d.isDirectory() || d.name.startsWith('.') || d.name === 'subs') continue;
      const m = d.name.match(/^(\d+)\./);
      if (m) maxNum = Math.max(maxNum, parseInt(m[1], 10));
    }
    // 重名校验：章节标题不能与已有章节重名（即使 NN 编号不同，也会出现两个同名标题导致区分/配置混乱）
    const dup = scanNumberedSections(sectionsDir).filter(s => s.key === t)[0];
    if (dup) return { ok: false, error: '已存在同名章节：' + t };
    const dirName = (maxNum + 1) + '.' + t;
    const dir = path.join(sectionsDir, dirName);
    if (fs.existsSync(dir)) return { ok: false, error: '章节已存在：' + dirName };
    fs.mkdirSync(dir, { recursive: true });
    return { ok: true, key: t, dir: dirName, path: [dirName] };
  }

  // 在指定父级下新建一个「内容块」（第2/3/4列）：<父级路径>/<块名（用户）>/同名.tex + （可选）subs/。
  //   parentPath = 层级路径段数组（从 sections/ 起，如 ['05.模型建立与求解','模型建立求解（默认）','subs']）；
  //   withSubs = 非最末层（还有下一级）才预建 subs/；blockName 自动补「（用户）」识别符；.tex 用去掉识别符的裸名。
  function savePaperBlock(parentPath, blockName, content, withSubs, templateRoot) {
    const segs = Array.isArray(parentPath) ? parentPath.map(s => String(s).trim()).filter(Boolean) : [];
    const name = String(blockName || '').trim();
    if (!name) return { ok: false, error: '内容块名不能为空' };
    if (!segs.length) return { ok: false, error: '父级路径为空' };
    const root = templateRoot || systemPaperDir;
    let base = path.join(root, 'sections');
    for (const seg of segs) {
      if (seg === '..' || seg.includes('/') || seg.includes('\\') || seg.includes(':') || seg.includes('\0')) return { ok: false, error: '非法路径段' };
      base = path.join(base, seg);
    }
    const folderName = /（用户）$|\(用户\)$|（默认）$|\(默认\)$|（default）$|\(default\)$/.test(name) ? name : name + '（用户）';
    const dir = path.join(base, folderName);
    if (fs.existsSync(dir)) return { ok: false, error: '内容块已存在：' + folderName };
    fs.mkdirSync(dir, { recursive: true });
    const fileBase = String(folderName).replace(/（默认）$|（用户）$|（default）$|（custom）$|\(默认\)$|\(用户\)$|\(default\)$|\(custom\)$/, '') || name;
    writeTextFile(path.join(dir, fileBase + '.tex'), String(content != null ? content : ''));
    if (withSubs) fs.mkdirSync(path.join(dir, 'subs'), { recursive: true });
    return { ok: true, name: folderName, folder: dir, path: segs.concat([folderName]), withSubs: !!withSubs };
  }

  // 删除一个章节变体条目（仅用户自建可删；系统库不可删，避免破坏内置）。
  //   v4 单一库：用户自建「用户-*」变体也存于 system/sections/ 下，故不再以「root===systemPaperDir」整库拒绝，
  //   改为「末段名称以（用户）结尾才可删」的判定，并按 NN.标题 定位目录（用裸 key 会找不到编号目录）。
  function deleteContentEntry(key, variant, templateRoot) {
    const k = String(key || '').trim(), v = String(variant || 'default').trim();
    if (!k) return { ok: false, error: '章节名不能为空' };
    const root = templateRoot || systemPaperDir;
    const sectionsDir = path.join(root, 'sections');
    if (!fs.existsSync(sectionsDir)) return { ok: false, error: '未找到章节库' };
    const ch = scanNumberedSections(sectionsDir).filter(s => s.key === k)[0];
    if (!ch) return { ok: false, error: '未找到章节：' + k };
    const dir = path.join(sectionsDir, ch.dir, v);
    if (!fs.existsSync(dir)) return { ok: false, error: '内容不存在：' + k + '/' + v };
    if (!/(（用户）|\(用户\))$/.test(v)) return { ok: false, error: '仅用户自建内容可删除' };
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) { return { ok: false, error: '删除失败' }; }
    pruneEmptyNodeDirs(root, [ch.dir]);
    return { ok: true };
  }

  // 向上清理空目录：删除节点后，把因此变空的 subs/、用户变体目录、纯空章节目录一并清掉；
  //   遇到系统（（默认）/裸名）变体目录或非空目录即停，不误删系统内容。
  function pruneEmptyNodeDirs(root, parentSegs) {
    const sectionsDir = path.join(root, 'sections');
    const segs = (parentSegs || []).slice();
    while (segs.length) {
      const cur = path.join(sectionsDir, ...segs);
      if (!fs.existsSync(cur) || !fs.statSync(cur).isDirectory()) break;
      const name = segs[segs.length - 1];
      const isSysNode = name !== 'subs' && /（默认）|（default）|\(默认\)|\(default\)$/.test(name);
      if (isSysNode) break;                       // 系统（默认）变体外壳：保留
      if (fs.readdirSync(cur).length > 0) break;  // 非空即停
      try { fs.rmdirSync(cur); } catch (_) { break; }
      segs.pop();
    }
  }

  // 级联删除一个「章节」：sections/NN.标题/ 整个文件夹（含所有变体与 subs 子树）。
  //   仅当该章节不含系统（默认）变体（=用户自建空壳或纯用户变体）才可删；系统内置章节保留。
  function deletePaperSection(key, templateRoot) {
    const k = String(key || '').trim();
    if (!k) return { ok: false, error: '章节名不能为空' };
    const root = templateRoot || systemPaperDir;
    const sectionsDir = path.join(root, 'sections');
    if (!fs.existsSync(sectionsDir)) return { ok: false, error: '未找到章节库' };
    const ch = scanNumberedSections(sectionsDir).filter(s => s.key === k)[0];
    if (!ch) return { ok: false, error: '未找到章节：' + k };
    if ((ch.variants || []).some(v => v.isDef)) return { ok: false, error: '系统内置章节不可删除' };
    const dir = path.join(sectionsDir, ch.dir);
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) { return { ok: false, error: '删除失败' }; }
    return { ok: true };
  }

  // 级联删除任意「内容节点」：按相对 system/sections/ 的层级路径定位到文件夹，整体递归删除。
  //   仅末段名称以（用户）结尾（=用户自建内容块）才可删；系统（默认）与裸名模板子块均拒绝。
  //   删除后向上清理空目录（pruneEmptyNodeDirs）。
  function deletePaperNode(relPath, templateRoot) {
    const segs = Array.isArray(relPath) ? relPath.map(s => String(s).trim()).filter(Boolean) : [];
    if (!segs.length) return { ok: false, error: '路径为空' };
    const root = templateRoot || systemPaperDir;
    let base = path.join(root, 'sections');
    for (const seg of segs) {
      if (seg === '..' || seg.includes('/') || seg.includes('\\') || seg.includes(':') || seg.includes('\0')) return { ok: false, error: '非法路径段' };
      base = path.join(base, seg);
    }
    if (!fs.existsSync(base) || !fs.statSync(base).isDirectory()) return { ok: false, error: '未找到内容：' + segs.join('/') };
    const name = segs[segs.length - 1];
    if (!/(（用户）|\(用户\))$/.test(name)) return { ok: false, error: '仅用户自建内容可删除' };
    try { fs.rmSync(base, { recursive: true, force: true }); } catch (_) { return { ok: false, error: '删除失败' }; }
    pruneEmptyNodeDirs(root, segs.slice(0, -1));
    return { ok: true };
  }

  // 重命名一个「章节」：改目录标题段，保留 NN 编号前缀（顺序由编号决定，不改编号）；仅用户自建章节可改。
  function renamePaperSection(key, newKey, templateRoot) {
    const k = String(key || '').trim(), nk = String(newKey || '').trim();
    if (!k) return { ok: false, error: '章节名不能为空' };
    if (!nk) return { ok: false, error: '新章节名不能为空' };
    const root = templateRoot || systemPaperDir;
    const sectionsDir = path.join(root, 'sections');
    if (!fs.existsSync(sectionsDir)) return { ok: false, error: '未找到章节库' };
    const ch = scanNumberedSections(sectionsDir).filter(s => s.key === k)[0];
    if (!ch) return { ok: false, error: '未找到章节：' + k };
    if ((ch.variants || []).some(v => v.isDef)) return { ok: false, error: '系统内置章节不可重命名' };
    const m = ch.dir.match(/^(\d+)\.(.+)$/);
    const newDirName = m ? (m[1] + '.' + nk) : nk;
    const oldDir = path.join(sectionsDir, ch.dir);
    const newDir = path.join(sectionsDir, newDirName);
    if (fs.existsSync(newDir)) return { ok: false, error: '已存在同名章节：' + newDirName };
    try { fs.renameSync(oldDir, newDir); } catch (e) { return { ok: false, error: '重命名失败：' + e.message }; }
    return { ok: true, key: nk, dir: newDirName };
  }

  // 重命名一个「内容节点」：改文件夹名（保留（用户）来源后缀），并同步改内部同名 .tex 的裸名；仅用户自建节点可改。
  function renamePaperNode(relPath, newName, templateRoot) {
    const segs = Array.isArray(relPath) ? relPath.map(s => String(s).trim()).filter(Boolean) : [];
    const name = String(newName || '').trim();
    if (!segs.length) return { ok: false, error: '路径为空' };
    if (!name) return { ok: false, error: '名称不能为空' };
    const root = templateRoot || systemPaperDir;
    let base = path.join(root, 'sections');
    for (const seg of segs) {
      if (seg === '..' || seg.includes('/') || seg.includes('\\') || seg.includes(':') || seg.includes('\0')) return { ok: false, error: '非法路径段' };
      base = path.join(base, seg);
    }
    if (!fs.existsSync(base) || !fs.statSync(base).isDirectory()) return { ok: false, error: '未找到内容：' + segs.join('/') };
    const oldName = segs[segs.length - 1];
    if (!/(（用户）|\(用户\))$/.test(oldName)) return { ok: false, error: '仅用户自建内容可重命名' };
    const newFolder = name + '（用户）';
    const newDir = path.join(path.dirname(base), newFolder);
    if (fs.existsSync(newDir)) return { ok: false, error: '已存在同名内容：' + newFolder };
    try { fs.renameSync(base, newDir); } catch (e) { return { ok: false, error: '重命名失败：' + e.message }; }
    // 同步改名内部同名 .tex（去掉来源后缀的裸名 → 新裸名）
    const oldBare = oldName.replace(/(（用户）|\(用户\))$/, '');
    const newTex = path.join(newDir, name + '.tex');
    const oldTex = path.join(newDir, oldBare + '.tex');
    if (fs.existsSync(oldTex) && oldTex !== newTex && !fs.existsSync(newTex)) {
      try { fs.renameSync(oldTex, newTex); } catch (_) {}
    }
    return { ok: true, name: newFolder, path: segs.slice(0, -1).concat([newFolder]) };
  }

  // v4 拼接模式：保存一个用户论文模板 = 把「命名组成」写进 templates.json（main + 每章选变体，可递归）。
  //   物理变体全部在 system/sections/（含用户自建“用户-*”），无独立 custom/ 目录。系统内置/用户模板统一从该库装配。
  function saveUserPaperComposition(name, sections, main) {
    const n = String(name || '').trim();
    if (!n) return { ok: false, error: '模板名称不能为空' };
    if ([...n].length > 7) return { ok: false, error: '模板名称最多 7 个字' };
    // 保护内置模板：用户保存的组成不能覆盖 source:'builtin' 的同名模板（否则国赛等内置会被盖掉）。
    const hitBuiltin = getTemplates().find(x => x.name === n && x.source === 'builtin');
    if (hitBuiltin) return { ok: false, error: '「' + n + '」是内置模板，不能覆盖，请换一个名称' };
    // 级联自动调用：剔除 _sel === false 的子块（保留勾选的），其余保留；未标 _sel 的默认保留（全勾）。
    function filterSel(subs) {
      return (Array.isArray(subs) ? subs : [])
        .filter(s => (s && s._sel !== false))
        .map(s => ({
          key: String(s.key || '未命名章节').trim(), variant: s.variant || 'default', newpage: !!s.newpage,
          subs: s._sel !== undefined ? filterSel(s.subs) : (Array.isArray(s.subs) ? s.subs : undefined),
        }));
    }
    const clean = (Array.isArray(sections) ? sections : []).map(s => ({
      key: String(s.key || '未命名章节').trim(), variant: (s.variant == null ? null : s.variant), newpage: !!s.newpage,
      subs: (Array.isArray(s.subs) && s.subs.length) ? filterSel(s.subs) : undefined,
    }));
    const comp = { main: main || DEFAULT_PAPER, sections: clean };
    const list = getTemplates();
    const idx = list.findIndex(x => x.name === n);
    const entry = {
      name: n, source: 'user',
      solveScheme: DEFAULT_SOLVE, paperFormat: n,
      desc: String(name || '').trim(),
      composition: comp,
      updatedAt: new Date().toISOString(),
    };
    if (idx >= 0) list[idx] = entry; else list.push(entry);
    try { fs.writeFileSync(templatesPath(), JSON.stringify({ templates: list }, null, 2), 'utf-8'); }
    catch (e) { return { ok: false, error: '写入 templates.json 失败: ' + e.message }; }
    return { ok: true, name: n, sections: clean, main: comp.main, copied: 0 };
  }

  // 读取一个「模板格式」的组成：
  //   用户 = templates.json 里带 composition 的条目（paperFormat 或 name 匹配）；
  //   内置 = system/default.template.json。供右栏拼接器「打开用户/内置模板格式」时恢复已有组成。
  function getPaperComposition(paperFormat) {
    const pf = String(paperFormat || '').replace(/^用户-/, '') || '';
    if (['数维杯秋季赛','正大杯','亚太赛'].includes(pf)) {
      try {
        const jp = path.join(officialRoot, 'paper', 'system', 'competitions', pf, 'composition.json');
        if (fs.existsSync(jp)) {
          const comp = JSON.parse(fs.readFileSync(jp, 'utf-8'));
          if (comp && Array.isArray(comp.sections)) {
            return { ok: true, source: 'builtin', main: comp.main || pf, sections: comp.sections };
          }
        }
      } catch (_) {}
    }
    const entry = getTemplates().find(t => t.composition && (String(t.paperFormat || '') === pf || String(t.name || '') === pf));
    if (entry && entry.composition) {
      const comp = entry.composition;
      return { ok: true, source: 'user', main: comp.main || pf,
        sections: (Array.isArray(comp.sections) ? comp.sections : []).map(s => ({ key: String(s.key || ''), variant: (s.variant == null ? null : s.variant), subs: s.subs })) };
    }
    try {
      const jp = path.join(systemPaperDir, 'default.template.json');
      if (fs.existsSync(jp)) {
        const comp = JSON.parse(fs.readFileSync(jp, 'utf-8'));
        if (comp && Array.isArray(comp.sections)) {
          // 系统模板：优先用「点击的赛名」作为主文件（与启动任务时的 assembleWorkspace 一致），
          //   仅当存在对应 system/main/<赛名>.tex 时采用；否则回退到 default.template.json 的 main。
          let m = comp.main || pf;
          if (pf && fs.existsSync(path.join(systemPaperDir, 'main', pf + '.tex'))) m = pf;
          return { ok: true, source: 'builtin', main: m,
            sections: comp.sections.map(s => ({ key: String(s.key || ''), variant: s.variant || 'default', subs: s.subs })) };
        }
      }
    } catch (_) {}
    return { ok: false };
  }

  // 上传 zip 解压后直接存到 paper/custom/ 目录
  function republishUserPaper(name) {
    // 已经在 paper/custom/<name>/ 中，无需额外操作
    return { ok: true };
  }

  function deleteUserPaperTemplate(name) {
    const safe = sanitizeDirName(name);
    const dir = path.join(userPaperDir, safe);
    if (!fs.existsSync(dir)) return { ok: false, error: '论文模板不存在: ' + name };
    fs.rmSync(dir, { recursive: true, force: true });
    pruneTemplatesBySlug(USER_PREFIX + safe);
    return { ok: true };
  }

  // ── 内置模板参考（网页端"从内置开始"复制用）──
  function listBuiltinSolveTemplates() {
    return listSolveSchemes().filter(s => s.source === 'builtin').map(s => ({
      name: s.name, kind: 'solve', source: 'builtin',
      solveMd: readTextFile(path.join(solveDir, s.value, '求解规范.md')),
    }));
  }
  // 列出内置论文模板：latexFiles = paper/common + paper/contests/<name>.tex(重命名为论文.tex)
  //   paperMd = paper/rules/论文章节规范.md（所有内置比赛共用同一份）
  function listBuiltinPaperTemplates() {
    const writingRulePath = path.join(paperDir, 'rules.md');
    const commonPaper = path.join(paperDir, 'system');
    return listPaperFormats().filter(f => f.source === 'builtin').map(f => {
      const latexFiles = [];
      // 1) common里所有 tex/cls/sty + 子目录 (fonts/)
      if (fs.existsSync(commonPaper)) {
        for (const x of fs.readdirSync(commonPaper, { withFileTypes: true })) {
          if (x.name.startsWith('.')) continue;
          const full = path.join(commonPaper, x.name);
          if (x.isDirectory()) {
            // fonts/ 等子目录：递归读取
            const sub = [];
            readDirAll(full, x.name, sub);
            sub.forEach(s => latexFiles.push(s));
          } else if (/\.(tex|cls|sty)$/i.test(x.name)) {
            latexFiles.push({ name: x.name, content: readTextFile(full) });
          }
        }
      }
      // 2) 主文件 wrapper：main/<比赛>.tex → 重命名为"论文.tex"
      const mainSrc = path.join(paperDir, 'system', 'main', f.value + '.tex');
      if (fs.existsSync(mainSrc)) {
        latexFiles.push({ name: '论文.tex', content: readTextFile(mainSrc) });
      }
      return {
        name: f.name, kind: 'paper', source: 'builtin',
        paperMd: readTextFile(writingRulePath),
        latexFiles,
      };
    });
  }

  // 读取内置模板内容（网页端"从内置开始"复制用）
  function readBuiltinTemplate(name) {
    const tpl = getTemplates().find(t => t.name === name && t.source !== 'user');
    if (!tpl) return { ok: false, error: '内置模板不存在: ' + name };
    const solveDirPath = path.join(solveDir, tpl.solveScheme || '');
    const paperFormat = tpl.paperFormat || '';
    // rules路径按内置/用户区分
    const writingRulePath = String(paperFormat).startsWith(USER_PREFIX)
      ? path.join(userPaperPath(paperFormat), '论文章节规范.md')
      : path.join(paperDir, 'rules.md');
    const commonPaper = path.join(paperDir, 'system');
    const latexFiles = [];
    // 1) common所有文件（含 fonts/ 子目录）
    if (fs.existsSync(commonPaper)) {
      readDirAll(commonPaper, '', latexFiles);
    }
    // 2) 用户选择的contests
    const isUserPaperBuiltin = !String(paperFormat).startsWith(USER_PREFIX);
    if (isUserPaperBuiltin) {
      const mainSrc = path.join(paperDir, 'system', 'main', paperFormat + '.tex');
      if (fs.existsSync(mainSrc)) {
        // 查重：latexFiles 里有没有同名"论文.tex"（common一般不带，带上就覆盖）
        const existIdx = latexFiles.findIndex(x => x.name === '论文.tex');
        const entry = { name: '论文.tex', binary: false, content: readTextFile(mainSrc) };
        if (existIdx >= 0) latexFiles[existIdx] = entry; else latexFiles.push(entry);
      }
    } else {
      // 用户化的内置模板极少，兜底：从 paper/custom/<名>/ 读
      const paperDirPath = userPaperPath(paperFormat);
      if (fs.existsSync(paperDirPath)) {
        const all = [];
        readDirAll(paperDirPath, '', all);
        // 过滤 md 规则文件（latex 文件不含规则）
        for (const x of all) {
          if (x.name === '论文章节规范.md' || x.name === '规则.md') continue;
          latexFiles.push(x);
        }
      }
    }
    return {
      ok: true,
      template: {
        name, source: 'builtin',
        solveScheme: tpl.solveScheme, paperFormat: tpl.paperFormat,
        desc: tpl.desc || '',
        solveMd: readTextFile(path.join(solveDirPath, '求解规范.md')),
        paperMd: readTextFile(writingRulePath),
        latexFiles,
      },
    };
  }

  // 删除用户模板：移除 templates.json 条目 + 规则目录
  function deleteUserTemplate(name) {
    const n = String(name || '').trim();
    if (!n) return { ok: false, error: '缺少模板名称' };
    const tpl = getTemplates().find(t => t.name === n && t.source === 'user');
    const list = getTemplates().filter(t => !(t.name === n && t.source === 'user'));
    if (!tpl) return { ok: false, error: '用户模板不存在: ' + n };
    for (const p of [userRoot(n), path.join(solveDir, userSlug(n)), path.join(userPaperDir, sanitizeDirName(n))]) {
      try { if (fs.existsSync(p)) fs.rmSync(p, { recursive: true, force: true }); } catch (_) {}
    }
    try { fs.writeFileSync(templatesPath(), JSON.stringify({ templates: list }, null, 2), 'utf-8'); }
    catch (e) { return { ok: false, error: '写入 templates.json 失败: ' + e.message }; }
    return { ok: true };
  }

  // 校验文件夹是否为 parse 规则包（加密文件或标准规则文件）
  function isValidRulePackage(folderPath, kind) {
    if (!fs.existsSync(folderPath)) return false;
    const expected = kind === 'solve'
      ? ['求解规范.md', '求解计划模板.md', '主规则.md', 'index.md']
      : ['论文章节规范.md', 'format.cls', 'main.tex', '论文.tex', 'index.md'];
    for (const f of expected) { if (fs.existsSync(path.join(folderPath, f))) return true; }
    // 加密包：任意文件以 //PARSE: 开头
    try {
      for (const e of fs.readdirSync(folderPath, { withFileTypes: true })) {
        if (e.isFile() && !e.name.startsWith('.')) {
          const head = fs.readFileSync(path.join(folderPath, e.name), 'utf-8').slice(0, 32);
          if (head.startsWith('//PARSE:')) return true;
        }
      }
    } catch (_) {}
    return false;
  }

  // 导入求解规则：直接存到 solve/用户-<名>/
  function importSolveScheme(folderPath) {
    if (!folderPath) return { ok: false, error: '未选择文件夹' };
    const name = path.basename(folderPath);
    if (!name || name.startsWith('.')) return { ok: false, error: '无效的规则文件夹名称' };
    if (!isValidRulePackage(folderPath, 'solve')) return { ok: false, error: '不是有效的 parse 求解规则包（需含 求解规范.md / 求解计划模板.md，或为加密规则包）' };
    const safe = sanitizeDirName(name);
    const dir = path.join(solveDir, USER_PREFIX + safe);
    try {
      if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
      fs.mkdirSync(dir, { recursive: true });
      copyDirSafe(folderPath, dir);
      // 用户模板缺 求解计划模板.md 时复制内置模板
      if (!fs.existsSync(path.join(dir, '求解计划模板.md'))) {
        const builtinTpl = path.join(solveDir, 'parse内置', '求解计划模板.md');
        if (fs.existsSync(builtinTpl)) {
          fs.copyFileSync(builtinTpl, path.join(dir, '求解计划模板.md'));
        }
      }
    } catch (e) { return { ok: false, error: '导入失败: ' + e.message }; }
    return { ok: true, name: safe, value: USER_PREFIX + safe };
  }

  // 导入论文格式：存到 paper/custom/<名>/（自包含目录）
  function importPaperFormat(folderPath) {
    if (!folderPath) return { ok: false, error: '未选择文件夹' };
    const name = path.basename(folderPath);
    if (!name || name.startsWith('.')) return { ok: false, error: '无效的规则文件夹名称' };
    if (!isValidRulePackage(folderPath, 'paper')) return { ok: false, error: '不是有效的 parse 论文格式包（需含 论文章节规范.md / .tex / format.cls，或为加密格式包）' };
    const safe = sanitizeDirName(name);
    if (!fs.existsSync(userPaperDir)) fs.mkdirSync(userPaperDir, { recursive: true });
    const dir = path.join(userPaperDir, safe);
    try {
      if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
      fs.mkdirSync(dir, { recursive: true });
      copyDirSafe(folderPath, dir);
    } catch (e) { return { ok: false, error: '导入失败: ' + e.message }; }
    return { ok: true, name: safe, value: USER_PREFIX + safe };
  }

  // 新装配流程：
  //   不复制任何规则 .md 到工作区（规则改为 prompt 构建阶段按需注入）；同时创建 题目/ 数据/ 求解/ 论文/ 四个空文件夹。

  // 扫描「NN.标题」编号顺序的章节目录：返回按数字排序的 [{num, key, dir, variants:[{name,isDef,isUser,contentFile,subs}]}]。
  //   NN 前缀即固定顺序（外章节标题必须按此顺序来）；标题 = NN. 后的文字。
  //   统一形态：每一级都是「变体文件夹列表」；一个变体文件夹 = 一个块，含根目录 .tex（contentFile）+ 可选 subs/（下一级）。
  //   章节目录（sections/ 或某块）/subs 直接是一组「块文件夹」；每个块文件夹里按「（默认）/用户-*」再分变体。
  function scanNumberedSections(root, orderKeys) {
    // 块列表：root 下的每个子目录是一个「块」（如 00.摘要 或 模型建立求解（默认）下的 subs/问题#…（默认）/）
    if (!fs.existsSync(root)) return [];
    const order = (orderKeys || []).map(o => String(o).trim()).filter(Boolean);
    const dirs = fs.readdirSync(root, { withFileTypes: true }).filter(x => x.isDirectory() && !x.name.startsWith('.') && x.name !== 'subs');
    const out = [];
    for (const d of dirs) {
      const m = d.name.match(/^(\d+)\.\s*(.+)$/);
      const num = m ? parseInt(m[1], 10) : null;
      const key = m ? m[2].trim() : d.name;
      const blockDir = path.join(root, d.name);
      // 一个块里的变体：直接子目录（如 模型建立求解（默认））。每个变体=一个「块」：根 .tex + 可选 subs/
      const variants = [];
      const vdirs = fs.readdirSync(blockDir, { withFileTypes: true }).filter(x => x.isDirectory() && !x.name.startsWith('.') && x.name !== 'subs');
      for (const v of vdirs) {
        // 只看名字末尾括号标记：默认(系统)/用户(用户)，用户自建不被误判
        const isDef = /（默认）|\(默认\)|（default）|\(default\)$/.test(v.name);
        const isUser = /（用户）|\(用户\)$/.test(v.name);
        const vdir = path.join(blockDir, v.name);
        let contentFile = '';
        for (const f of fs.readdirSync(vdir, { withFileTypes: true })) {
          if (f.isFile() && /\.tex$/i.test(f.name)) { contentFile = f.name; break; }
        }
        const subs = scanNumberedSections(path.join(vdir, 'subs'), order);
        variants.push({ name: v.name, isDef: isDef, isUser: isUser, contentFile: contentFile, subs: subs });
      }
      out.push({ num: num, key: key, dir: d.name, variants: variants });
    }
    // 排序：先按数字（NN 编号=外章节顺序），无数字的保持目录原序（准备/分析/建立/求解 天然顺序），
    //   若提供 orderKeys 再按该顺序兜底（大章节以目录编号为准）。
    out.sort((a, b) => {
      if (a.num != null && b.num != null) return a.num - b.num;
      if (a.num != null) return -1;
      if (b.num != null) return 1;
      const ai = order.indexOf(a.key), bi = order.indexOf(b.key);
      if (ai >= 0 && bi >= 0) return ai - bi;
      if (ai >= 0) return -1; if (bi >= 0) return 1;
      return 0; // 无编号、无 order：保持 readdir 原序
    });
    return out;
  }

  // 复刻一个「章节」到 论文/（分级递归版，按文件的 NN 顺序 + 变体选择）。
  //   spec = {key, variant, subs:[递归]};  srcBase = 章节根（内置 system/sections 或 用户模板 sections）。
  //   把所选变体根目录的内容 .tex 复制为 <key>.tex，若含 % __SUBS__ 则注入本层 subs 的 \input；再对每个 sub 递归。
  // 层级序号驱动 copy：chainNo = 当前块的层级序号（一级 "5"，二级 "5.1"，三级 "5.1.1"）。
  //   输出文件名 = chainNo + key（如 "5.模型建立与求解"、"5.1问题一"、"5.1.1数据预处理"）；
  //   父级 % __SUBS__ 自动注入 \input{<子块chainNo><子块key>.tex}，调用一律带序号。
  function copySectionRecursive(srcBase, spec, dstDir, problems, chainNo, depth) {
    const key = spec && spec.key ? String(spec.key).trim() : '';
    if (!key) return;
    const dep = depth || 0;
    // 定位章节目录：srcBase 下可能是「NN.标题」命名的文件夹，需按 key 找到实际目录
    let secDir = path.join(srcBase, key);
    let selectedVariant = spec.variant || '';
    if (!fs.existsSync(secDir)) {
      // 按 NN 前缀扫描定位（key 是标题，目录带 NN.）
      const found = scanNumberedSections(srcBase).filter(s => s.key === key)[0];
      if (found) { secDir = path.join(srcBase, found.dir); if (!selectedVariant) selectedVariant = found.variants.filter(v => v.isDef)[0] ? found.variants.filter(v => v.isDef)[0].name : (found.variants[0] ? found.variants[0].name : ''); }
    }
    if (!fs.existsSync(secDir)) { if (problems) problems.push('章节模块「' + key + '」缺失'); return; }
    // 选中变体：默认取（默认），否则取用户选中
    let variantDir = null;
    if (selectedVariant) {
      const vd = path.join(secDir, selectedVariant);
      if (fs.existsSync(vd)) variantDir = vd;
    }
    if (!variantDir) {
      // 兼容「模板式块」：secDir 本身就是变体（根目录直接含 .tex + 可选 subs/）
      const selfTex = fs.existsSync(secDir) ? fs.readdirSync(secDir, { withFileTypes: true }).some(x => x.isFile() && /\.tex$/i.test(x.name)) : false;
      if (selfTex) {
        variantDir = secDir;
      } else {
        const defV = fs.existsSync(secDir) ? fs.readdirSync(secDir, { withFileTypes: true }).filter(x => x.isDirectory() && !x.name.startsWith('.') && /（默认）|\(默认\)|（default）|\(default\)/.test(x.name))[0] : null;
        variantDir = defV ? path.join(secDir, defV.name) : (!fs.existsSync(secDir) ? null : (fs.readdirSync(secDir, { withFileTypes: true }).filter(x => x.isDirectory() && !x.name.startsWith('.'))[0] ? path.join(secDir, fs.readdirSync(secDir, { withFileTypes: true }).filter(x => x.isDirectory() && !x.name.startsWith('.'))[0].name) : null));
      }
    }
    if (!variantDir || !fs.existsSync(variantDir)) { if (problems) problems.push('章节「' + key + '」无可用变体'); return; }

    if (!fs.existsSync(dstDir)) fs.mkdirSync(dstDir, { recursive: true });
    const subSpecs = (spec.subs && spec.subs.length) ? spec.subs : [];
    // 复制变体根下的非 .tex 资源文件（subs/ 由递归展开）
    for (const item of fs.readdirSync(variantDir, { withFileTypes: true })) {
      if (item.name.startsWith('.')) continue;
      if (item.name === 'subs') continue;
      const s = path.join(variantDir, item.name);
      if (item.isDirectory()) copyDirSafe(s, path.join(dstDir, item.name));
      else if (item.isFile() && !/\.tex$/i.test(item.name)) copyFileSafe(s, path.join(dstDir, item.name));
    }
    // 级联自动调用：把每个子块的内容 .tex 复制为 <子块key>.tex，并在其 % __SUBS__ 注入它勾选的下一级。
    //   subSpecs 来自「勾选→组成」的级联树；若未提供 subSpecs，则按 subs/ 下 NN 编号顺序全取（默认全勾）。
    let subsHtml = '';
    const subDir = path.join(variantDir, 'subs');
    const orderedSubs = scanNumberedSections(subDir);
    const resolveSubs = subSpecs.length ? subSpecs : orderedSubs.map(o => ({ key: o.key, variant: (o.variants.filter(v => v.isDef)[0] || o.variants[0] || {}).name || '' }));
    const no = chainNo || '';
    for (let si = 0; si < resolveSubs.length; si++) {
      const subSec = resolveSubs[si];
      if (!subSec || !subSec.key) continue;
      // 子块层级序号 = 父序号 + '.' + (seq+1)；递归复制，并取回其输出文件名，父级 build \input 列表
      const subNo = (no ? (no + '.') : '') + (si + 1);
      const childOut = copySectionRecursive(path.join(variantDir, 'subs'), { key: subSec.key, variant: subSec.variant, subs: subSec.subs }, dstDir, problems, subNo, dep + 1);
      if (subSec.newpage) subsHtml += '\\newpage\n';
      subsHtml += '\\input{' + childOut + '}\n';
    }
    // 主内容：变体根的内容 .tex → <key>.tex，注入 % __SUBS__（仅当有可解析的编号子块时替换；
    //   若变体有 subs/ 但是「模板+按问题实例化」形态（如 5.X.问题X），则保留 % __SUBS__ 占位交给 AI 按题目问数展开）
    let content = '';
    const contentSrc = path.join(variantDir, (function() { const f = fs.existsSync(variantDir) ? fs.readdirSync(variantDir, { withFileTypes: true }).filter(x => x.isFile() && /\.tex$/i.test(x.name))[0] : null; return f ? f.name : 'main.tex'; })());
    // 输出文件名 = <层级序号>.<标题>；一级标题用 key，二级/三级用「内容文件名」（去掉（默认）/（用户）识别符）
    let baseName = key;
    if (contentSrc && dep > 0) { // 二级/三级子块用内容文件名（去识别符）；顶层一级用 key
      var bn = path.basename(contentSrc).replace(/\.tex$/i, '');
      bn = bn.replace(/（默认）$|（用户）$|（default）$|（custom）$|\(默认\)$|\(用户\)$|\(default\)$|\(custom\)$/, '');
      baseName = bn;
    }
    var outName = (chainNo || '') + '.' + baseName;
    if (fs.existsSync(contentSrc)) { if (assemblyInputs) assemblyInputs.push(contentSrc); content = fs.readFileSync(contentSrc, 'utf-8'); }
    const hasSubsDir = fs.existsSync(subDir);
    content = content.replace(/^[ \t]*% __SUBS__[ \t]*$/gm, function() {
      if (subsHtml) return subsHtml.replace(/\n$/, '');
      if (hasSubsDir) return '';
      return '';
    });
    writeTextFile(path.join(dstDir, outName + '.tex'), content);
    return outName + '.tex';
  }

  // v4 模板即规则：按「文件系统 NN.编号顺序 + 每章选变体」递归拼装工作区 论文/。
  //   统一只读 system 库（不再区分 custom 独立库）；外章节顺序 = sections/ 目录编号，内容可自定义（选变体）。
  //   内置/用户：main=库下 main/<比赛>.tex（wrapper），产出 论文.tex + 各章 <key>.tex + format.cls + fonts/。
  function assembleWorkspace(workDir, opts) {
    opts = opts || {};
    const solveScheme = (opts && opts.solveScheme) || DEFAULT_SOLVE;
    const paperFormat = (opts && opts.paperFormat) || DEFAULT_PAPER;
    const problems = [];
    // Loading a history task must not reassemble its paper or replace its helpers.
    if (['.parse-resource-provenance.json','.parse-ws.solve.json','求解/_common.py','论文/论文.tex'].some(rel=>fs.existsSync(path.join(workDir,rel)))) return {ok:false,error:'RESOURCE_WORKSPACE_EXISTS: existing task preserved'};
    const manager = resources();
    assertRequiredRules(officialRoot,manager.manifest);
    const templateName=opts.templateName || paperFormat;
    const officialTemplate=JSON.parse(fs.readFileSync(path.join(officialRoot,'templates.json'),'utf8')).templates.find(t=>t.name===templateName);
    const userTemplate = (!officialTemplate || opts.templateSource==='user') ? getTemplates().find(t=>t.source==='user'&&t.composition&&t.name===templateName) : null;
    const useUserPaper = !!(opts.composition || userTemplate);
    assemblyInputs = [];

    const systemDir = path.join(useUserPaper ? paperDir : path.join(officialRoot,'paper'), 'system');
    const commonGuide = path.join(getCommonRulesDir(), '主引导.md');
    const solveSrc = getSolveSchemeDir(solveScheme);

    // ── 资源定位：唯一物理库 = system（所有模板共用；用户模板只是 templates.json 里的「命名组成」） ──
    //   主文件=system/main/<赛名>.tex（wrapper）；章节变体全部在 system/sections/NN.标题/<变体>/。
    //   builtin：主文件赛名=paperFormat（如 高教社杯），组成=system/default.template.json。
    //   user：组成=templates.json 里该模板的 composition {main, sections}；主文件=该组成 main（赛名）。
    const tplRoot = systemDir;
    let composition = null;
    const tplEntry = String(paperFormat).startsWith(USER_PREFIX)
      ? null
      : getTemplates().find(t => t.paperFormat === paperFormat);
    const isUserComposition = userTemplate;
    let mainName = paperFormat; // builtin 默认赛名
    const officialComposition = paperFormat === '数维杯秋季赛' || (['正大杯','亚太赛'].includes(paperFormat) && !useUserPaper)
      ? getPaperComposition(paperFormat)
      : null;
    if (officialComposition && officialComposition.ok) {
      composition = officialComposition;
      mainName = composition.main || paperFormat;
    } else if (opts.composition) {
      // 下载「当前正在编辑/聚合」的组成时直接传入，覆盖从 templates.json 读取
      const c = Array.isArray(opts.composition) ? { main: opts.main, sections: opts.composition } : opts.composition;
      composition = { main: (c && c.main) || opts.main || DEFAULT_PAPER, sections: (c && Array.isArray(c.sections) ? c.sections : []) };
      mainName = composition.main;
    } else if (isUserComposition && isUserComposition.composition) {
      composition = isUserComposition.composition;
      mainName = composition.main || DEFAULT_PAPER;
    } else {
      // builtin：读 system/default.template.json（若无则用默认赛名，章节走文件扫描）
      const jp = path.join(systemDir, 'default.template.json');
      if (fs.existsSync(jp)) { try { composition = JSON.parse(fs.readFileSync(jp, 'utf-8')); } catch (_) {} }
      if (!fs.existsSync(path.join(systemDir, 'main', mainName + '.tex')) && composition?.main) mainName = composition.main;
    }
    // 主文件 wrapper：system/main/<赛名>.tex
    const mainFilePath = path.join(systemDir, 'main', mainName + '.tex');
    if (fs.existsSync(mainFilePath)) assemblyInputs.push(mainFilePath);
    const clsSrc = path.join(systemDir, 'cls', 'format.cls');
    const fontsSrc = path.join(systemDir, 'fonts');
    const sectionRoot = path.join(systemDir, 'sections');
    const customSupportSrc = path.join(systemDir, 'latex-support', paperFormat);

    // ── 校验 ──
    if (!fs.existsSync(mainFilePath)) problems.push('主文件（论文 wrapper）缺失');
    if (!fs.existsSync(clsSrc)) problems.push('论文格式文件缺失（format.cls）');
    if (!fs.existsSync(fontsSrc)) problems.push('字体目录缺失（fonts/）');
    if (!fs.existsSync(commonGuide)) problems.push('系统公共规则缺失（common/主引导.md）');
    if (!fs.existsSync(solveSrc)) problems.push('求解规则「' + solveScheme + '」不存在');
    if (!fs.existsSync(sectionRoot)) problems.push('章节目录缺失（sections/）');

    // 1) 确保 4 个空目录
    for (const d of ['题目', '数据', '求解', '论文']) {
      const p = path.join(workDir, d);
      if (!fs.existsSync(p)) fs.mkdirSync(p, { recursive: true });
    }
    const paperDst = path.join(workDir, '论文');

    // 2) 通用资源：format.cls + fonts/
    copyFileSafe(clsSrc, path.join(paperDst, 'format.cls'));
    copyDirSafe(fontsSrc, path.join(paperDst, 'fonts'));
    // 赛题专属 LaTeX 支持文件：与通用骨架并存，不影响其他模板。
    if (fs.existsSync(customSupportSrc)) copyDirSafe(customSupportSrc, paperDst);

    // 3) 按「组成顺序」复刻章节 → 生成一级 \input 列表（变体按组成指定，缺省取「（默认）」）
    //    组成同时决定章节顺序与每章变体：论文章节先后 = 编辑器里拖后的顺序，不再固化目录 NN 号。
    //      每章输出文件仍按 NN 号命名（chainNo，如 "5.模型建立与求解"），不改编号（避免打破 5.x 交叉引用）。
    //      无组成（残缺/旧数据）时回退目录 NN 扫描序。
    const orderedSections = scanNumberedSections(sectionRoot);
    const secByKey = {};
    for (const s of orderedSections) if (s && s.key) secByKey[s.key] = s;
    const compSections = (composition && Array.isArray(composition.sections)) ? composition.sections : null;
    const orderList = (compSections && compSections.length)
        ? compSections.filter(cs => cs && cs.key).map(cs => ({ key: cs.key, variant: cs.variant, subs: cs.subs, outputName: cs.outputName }))
        : orderedSections.map(s => ({ key: s.key, variant: '', subs: undefined }));
    let body = '';
    for (const ord of orderList) {
      if (ord.outputName) {
        const customSection = path.join(officialRoot, 'paper', 'system', 'competitions', paperFormat, 'sections', ord.outputName + '.tex');
        if (fs.existsSync(customSection)) {
          copyFileSafe(customSection, path.join(paperDst, ord.outputName + '.tex'));
          body += '\\input{' + ord.outputName + '.tex}\n';
          continue;
        }
        problems.push('章节模块「' + ord.key + '」缺失');
        continue;
      }
      const sec = secByKey[ord.key];
      if (!sec) {
        problems.push('章节模块「' + ord.key + '」缺失');
        continue;
      }
      const chainNo = (sec.num != null) ? String(sec.num) : '';
      const spec = { key: sec.key, variant: ord.variant || ((sec.variants.filter(v => v.isDef)[0] || sec.variants[0] || {}).name || ''), subs: ord.subs };
      copySectionRecursive(sectionRoot, spec, paperDst, problems, chainNo);
      body += '\\input{' + chainNo + '.' + sec.key + '.tex}\n';
    }

    // 4) 组装 论文.tex：main wrapper 替换 __SECTIONS__（仅匹配独占一行的注释标记）
    let mainTex = fs.existsSync(mainFilePath) ? fs.readFileSync(mainFilePath, 'utf-8') : '';
    if (/% __SECTIONS__/.test(mainTex)) {
      mainTex = mainTex.replace(/^[ \t]*% __SECTIONS__[ \t]*$/gm, body.replace(/\n$/, ''));
    } else {
      mainTex += '\n' + body;
    }
    fs.writeFileSync(path.join(paperDst, '论文.tex'), mainTex, 'utf-8');

    // 5) 复制求解脚本
    const scriptsSrc = path.join(solveSrc, 'scripts');
    if (fs.existsSync(scriptsSrc)) copyDirSafe(scriptsSrc, path.join(workDir, '求解', 'scripts'));
    // 6) 播种 求解/_common.py（若不存在）
    const commonPySrc = path.join(solveSrc, '_common.py');
    const commonPyDst = path.join(workDir, '求解', '_common.py');
    if (!fs.existsSync(commonPySrc) && manager.schemeDir(solveScheme).source==='official-bundle') problems.push('RESOURCE_COMMON_PY_MISSING');
    if (fs.existsSync(commonPySrc) && !fs.existsSync(commonPyDst)) copyFileSafe(commonPySrc, commonPyDst);
    const plotQualitySrc = path.resolve(__dirname, '../../assets/modeling/plot_quality.py');
    const plotQualityDst = path.join(workDir, '求解', 'plot_quality.py');
    if (fs.existsSync(plotQualitySrc) && !fs.existsSync(plotQualityDst)) copyFileSafe(plotQualitySrc, plotQualityDst);
    for (const name of ['paper_artifacts.py','modeling_checks.py','evidence_cases.py']) {
      const src = path.resolve(__dirname, '../../assets/modeling', name);
      const dst = path.join(workDir,'求解',name);
      if (fs.existsSync(src) && !fs.existsSync(dst)) copyFileSafe(src,dst);
    }

    if (!problems.length) manager.snapshotTask(workDir,{solveScheme,paperFormat,templateName,templateSource:useUserPaper?'user-selected':'official-bundle',templateFiles:[...new Set(assemblyInputs)]});
    assemblyInputs = null;
    return { solveScheme, paperFormat, ok: problems.length === 0, error: problems.join('；') };
  }

  // 模板说明：统一目录 rules-library/descriptions/<模板名>.md，按模板名读取
  //   说明文件是给用户在「模板说明」区快速了解比赛/结构/风格用的 Markdown 文档。
  function getTemplateDescription(name) {
    const n = String(name || '').trim();
    if (!n) return { ok: true, name: n, text: '' };
    try {
      const safe = sanitizeDirName(n);
      const descDirPath = path.join(baseDir, 'descriptions');
      const file = path.join(descDirPath, safe + '.md');
      if (fs.existsSync(file)) {
        const text = fs.readFileSync(file, 'utf-8');
        return { ok: true, name: n, text };
      }
      // 兜底：自建模板（source:user，如「国赛」）通常没有同名说明文件，但其 paperFormat / solveScheme 可能挂着一篇说明文章
      //   （例：「国赛」模板的 paperFormat=高教社杯 → 回退读取 descriptions/高教社杯.md）。
      //   这样模板预览区就有内容可撑满，不再只显示「暂无说明文档」占位。
      const tpl = getTemplates().find(t => t.name === n);
      const fallbacks = [tpl && tpl.paperFormat, tpl && tpl.solveScheme];
      for (const fb of fallbacks) {
        const fbName = String(fb || '').trim();
        if (!fbName || fbName === n) continue;
        const ffile = path.join(descDirPath, sanitizeDirName(fbName) + '.md');
        if (fs.existsSync(ffile)) {
          return { ok: true, name: n, text: fs.readFileSync(ffile, 'utf-8'), fallback: fbName };
        }
      }
      return { ok: true, name: n, text: '' };
    } catch (e) {
      return { ok: false, name: n, error: e.message };
    }
  }

  // 模板详情中心数据：全部来自真实文件与配置，不虚构比赛信息。
  //   聚合 = 模板组合(templates.json) + 说明文档(descriptions/*.md，含回退来源)
  //        + 求解规则模块目录(solve/<规则>/求解规范.md) + 论文组成(getPaperComposition)
  //        + 主文件存在性(paper/system/main/<main>.tex)
  function getTemplateDetails(name) {
    const n = String(name || '').trim();
    if (!n) return { ok: false, error: '缺少模板名称' };
    const tpl = getTemplates().find(t => t.name === n);
    if (!tpl) return { ok: false, error: '模板不存在: ' + n };

    // 说明文档（getTemplateDescription 内置 paperFormat/solveScheme 回退），标记回退来源供前端注明
    const desc = getTemplateDescription(n);

    // 求解规则：目录存在性 + 求解规范.md 中声明的模块目录（真实存在的模块清单）
    const schemeValue = tpl.solveScheme || '';
    const schemeDir = getSolveSchemeDir(schemeValue);
    const solveModules = [];
    const solveMd = readTextFile(path.join(schemeDir, '求解规范.md'));
    const modRe = /^\s*(\d+)\.\s*\[([^\]]+)\]\(([^)]+)\)\s*[—-]?\s*(.*)$/gm;
    let m;
    while ((m = modRe.exec(solveMd))) {
      solveModules.push({ order: Number(m[1]) || solveModules.length + 1, name: m[2].trim(), file: m[3].trim(), brief: String(m[4] || '').trim() });
    }

    // 论文组成：用户模板 = templates.json composition；内置 = system/default.template.json
    const comp = getPaperComposition(tpl.paperFormat);
    const mainName = (comp && comp.ok && comp.main) || tpl.paperFormat || '';
    const mainTexExists = !!(mainName && fs.existsSync(path.join(systemPaperDir, 'main', mainName + '.tex')));
    return {
      ok: true,
      name: n,
      source: tpl.source || 'builtin',
      desc: tpl.desc || '',
      solve: { scheme: schemeValue, exists: !!schemeValue && fs.existsSync(schemeDir), modules: solveModules },
      paper: {
        format: tpl.paperFormat || '',
        main: mainName,
        mainTexExists,
        compositionSource: (comp && comp.ok) ? (comp.source || '') : '',
        sections: (comp && comp.ok && Array.isArray(comp.sections)) ? comp.sections : [],
      },
      description: { ok: !!desc.ok, text: (desc && desc.text) || '', source: (desc && desc.fallback) ? 'fallback:' + desc.fallback : 'self' },
    };
  }

  // 按需完整性校验：以打包期清单为准，检查 userData 内置资源是否齐全且逐字节一致。
  // 供 health-snapshot 之外显式调用（读+哈希约 100MB），不进入启动路径，避免抵消增量同步收益。
  function verifyBuiltin() {
    try {
      const manager = resources();
      const {verifyManifest} = require('./builtin-manifest');
      const check = verifyManifest(officialRoot,manager.manifest);
      return {ok:check.ok,checked:check.checked,manifestVersion:check.version,errors:check.errors};
    } catch(e) { return {ok:false,reason:e.message}; }
  }

  return {
    getBaseDir: () => baseDir,
    getSolveSchemeDir,
    migrateLegacyTaskResources,
    resolveTaskResources,
    verifyBuiltin,
    getCommonRulesDir,
    getExternalRulesDir,
    getSolveLibraryDir: () => solveDir,
    getPaperLibraryDir: () => paperDir,
    getTemplateDescription,
    getTemplateDetails,
    listSolveSchemes,
    seedSolveFromBuiltin,
    listPaperFormats,
    ensureLibraries,
    assembleWorkspace,
    getTemplates, listTemplates, validateTemplate, saveTemplate, deleteTemplate, importSolveScheme, importPaperFormat, templatesPath,
    createUserTemplate, readUserTemplate, updateUserTemplate, deleteUserTemplate, listUserTemplates, userSlug, userRoot,
    readBuiltinTemplate,
    listUserSolveTemplates, createUserSolveTemplate, readUserSolveTemplate, updateUserSolveTemplate, deleteUserSolveTemplate,
    listUserPaperTemplates, createUserPaperTemplate, readUserPaperTemplate, updateUserPaperTemplate, deleteUserPaperTemplate, republishUserPaper, listPaperSections, saveUserPaperComposition, getPaperComposition, readContentEntry, readContentFile, readPaperFile, savePaperFile, saveContentEntry, createPaperSection, savePaperBlock, deleteContentEntry, deletePaperSection, deletePaperNode, renamePaperSection, renamePaperNode,
    listBuiltinSolveTemplates, listBuiltinPaperTemplates,
    // v3 两库同构：system/（main/ + sections/递归 + cls/fonts + default.template.json）+ custom/<名>/（同构克隆，用户可改）
    //   rules.md 为共享资源，统一位于 paper/rules.md（所有模板复用），章节细则随各变体 .tex 注释走
    //   getWritingRulePath：所有模板统一返回 paper/rules.md（机器可读全局约束）
    getCommonPaperPath: () => systemPaperDir,
    getWritingRulePath: () => path.join(officialRoot, 'paper/rules.md'),
    getPaperMainPath: (format) => {
      const f = format || DEFAULT_PAPER;
      // 用户模板 = templates.json 里的命名组成，其主文件由组成 main（赛名）指向 system/main/<赛名>.tex
      const t = getTemplates().find(x => x.composition && (x.paperFormat === f || x.name === f));
      const mainName = (t && t.composition && t.composition.main) || (String(f).startsWith(USER_PREFIX) ? DEFAULT_PAPER : f);
      return path.join(systemPaperDir, 'main', mainName + '.tex');     // 主文件 wrapper（system 唯一库）
    },
    DEFAULT_SOLVE, DEFAULT_PAPER,
  };
}

module.exports = { createRulesLibrary, DEFAULT_SOLVE, DEFAULT_PAPER };
