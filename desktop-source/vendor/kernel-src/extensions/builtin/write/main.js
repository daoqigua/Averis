// parse — 写作面板（双栏 LaTeX 编辑器 + 向上展开的编译日志栏）
window.parse = window.parse || {};

parse._writeState = {
  projects: [], activeProject: null, activeFilePath: null, activeFileName: null,
  editor: null, compileBusy: false,
  _saveTimer: null, _initDone: false,
  mainTexFile: null, // 固定的编译主文件（用户手动设定）
  compileEngine: 'xelatex', // 编译引擎：xelatex / pdflatex / latexmk
  codeTheme: 'color', // 代码配色主题
  openFiles: [], // 已打开的文件标签页
  _dirtyFiles: {}, // 已修改但尚未落盘的文件内容缓存：规范化路径 -> content（编译前一次性刷盘）
};

// ═══════════════════════ Init ═══════════════════════
parse._writeInit = async function() {
  if (parse._writeState._initDone) { parse._writeLoadProjects(); return; }
  parse._writeState._initDone = true;
  await parse._writeLoadProjects();
  document.getElementById('writePanel').addEventListener('click', function(e) {
    if (!e.target.closest('.write-dropdown') && !e.target.closest('.write-menu-btn') && !e.target.closest('.write-newtask-btn')) {
      document.getElementById('writeProjectMenu').style.display = 'none';
      document.getElementById('writeOutlineMenu').style.display = 'none';
      var sMenu = document.getElementById('writeCompileSettingsMenu');
      if (sMenu) sMenu.style.display = 'none';
    }
    // 关闭工具栏下拉菜单
    if (!e.target.closest('.write-tb-dropdown')) {
      parse._writeCloseDropdowns();
    }
  });
  // 标签栏点击：切换 / 关闭
  var tabsEl = document.getElementById('writeTabs');
  if (tabsEl) {
    tabsEl.addEventListener('click', function(e) {
      var closeBtn = e.target.closest('.write-tab-close');
      if (closeBtn) {
        var tab = closeBtn.closest('.write-tab');
        if (tab) parse._writeCloseTab(tab.getAttribute('data-path'));
        return;
      }
      var nameEl = e.target.closest('.write-tab-name');
      if (nameEl) {
        var tab2 = nameEl.closest('.write-tab');
        if (tab2) parse._writeSwitchFile(tab2.getAttribute('data-path'));
      }
    });

    // 侧栏文件浏览器：点击文件项打开
    var filesTreeEl = document.getElementById('writeFilesTree');
    if (filesTreeEl) {
      filesTreeEl.addEventListener('click', function(e) {
        var item = e.target.closest('.write-files-item');
        if (!item) return;
        var fp = item.getAttribute('data-path');
        var fn = item.getAttribute('data-name');
        if (fp) parse._writeOpenFile(fp, fn);
      });
    }

    // 分隔拖拽条 + 恢复拖拽尺寸 + 侧栏/预览 开关状态
    parse._writeRestoreSizes();
    parse._writeInitResizers();
    parse._writeRestoreLayoutMode();
    parse._writeRestoreSidebarTab();

    // 恢复已安装插件的按钮
    if (parse._restorePluginBtns) parse._restorePluginBtns();

    // 标签拖拽排序（左右拖动切换位置）
    var writeDragPath = null;
    tabsEl.addEventListener('dragstart', function(e) {
      var tab = e.target.closest('.write-tab');
      if (tab) { writeDragPath = tab.getAttribute('data-path'); e.dataTransfer.effectAllowed = 'move'; }
    });
    tabsEl.addEventListener('dragover', function(e) {
      if (writeDragPath) e.preventDefault();
    });
    tabsEl.addEventListener('drop', function(e) {
      e.preventDefault();
      if (!writeDragPath) return;
      var targetTab = e.target.closest('.write-tab');
      if (!targetTab) return;
      var targetPath = targetTab.getAttribute('data-path');
      if (targetPath === writeDragPath) { writeDragPath = null; return; }
      var st = parse._writeState;
      var fromIdx = st.openFiles.findIndex(function(f) { return f.path === writeDragPath; });
      var toIdx = st.openFiles.findIndex(function(f) { return f.path === targetPath; });
      if (fromIdx < 0 || toIdx < 0) { writeDragPath = null; return; }
      var item = st.openFiles.splice(fromIdx, 1)[0];
      st.openFiles.splice(toIdx, 0, item);
      parse._writeRenderTabs();
      parse._writePersistTabs();
      writeDragPath = null;
    });
    tabsEl.addEventListener('dragend', function() { writeDragPath = null; });
  }

  // 关闭应用/切走前保存当前编辑内容
  window.addEventListener('beforeunload', function() {
    if (parse._writeState.editor && parse._writeState.activeFilePath) {
      try { window.electronAPI.writeFileContent(parse._writeState.activeFilePath, parse._writeGetContent()); } catch(e) {}
    }
  });
  // 切换面板（写→其他）前保存
  window.addEventListener('parse-panel-switch', function() {
    if (parse._writeState.editor && parse._writeState.activeFilePath) {
      parse._writeFlushDirtyFiles();
    }
  });

  // 首次进入：渲染初始「编辑器」占位标题
  parse._writeRenderTabs();
};

// ═══════════════════════ 下拉菜单 ═══════════════════════
// 协作模式：隐藏所有「新建/切换任务」按钮（写作/任务/绘图/代码），协作中不能切换任务/项目
parse._writeSetNewTaskCollabDisabled = function(disabled) {
  document.body.classList.toggle('collab-mode', !!disabled);
  var btn = document.getElementById('writeNewTaskBtn');
  if (btn) {
    btn.classList.toggle('collab-disabled', !!disabled);
    // 直接隐藏而非仅变灰：协作中不能点击它弹出任务列表/切换项目
    btn.style.display = disabled ? 'none' : '';
  }
};

parse._writeToggleProjectMenu = async function(anchor) {
  // 协作模式守卫：不能打开项目菜单/切换项目
  if (parse._collabState && parse._collabState.active) {
    if (typeof parse._showToast === 'function') parse._showToast('协作模式中不能切换项目，请先退出协作');
    return;
  }
  var menu = document.getElementById('writeProjectMenu');
  var btn = document.getElementById('writeNewTaskBtn');
  var anchorEl = (anchor && anchor.getBoundingClientRect) ? anchor : btn;
  document.getElementById('writeOutlineMenu').style.display = 'none';
  var sMenu = document.getElementById('writeCompileSettingsMenu');
  if (sMenu) sMenu.style.display = 'none';
  if (menu.style.display === 'block') {
    menu.style.display = 'none';
    if (anchorEl) anchorEl.setAttribute('aria-expanded', 'false');
    return;
  }
  var r = anchorEl.getBoundingClientRect(), pr = document.getElementById('writePanel').getBoundingClientRect();
  menu.style.left = (r.left - pr.left) + 'px'; menu.style.top = (r.bottom - pr.top + 8) + 'px';
  menu.style.display = 'block';
  if (anchorEl) anchorEl.setAttribute('aria-expanded', 'true');
  // 自动从任务同步刷新
  await parse._writeSyncProjectsFromTasks();
  parse._writeRenderProjectMenu();
};

// 从任务列表同步项目（自动去重）
parse._writeSyncProjectsFromTasks = async function() {
  try {
    var r = await window.electronAPI.scanWorkspaceProjects();
    if (r && r.success && r.projects) {
      var existing = parse._writeState.projects || [];
      var existingNames = {};
      existing.forEach(function(p) { existingNames[p.name] = true; });
      r.projects.forEach(function(tp) {
        var name = tp.projectName || tp.workspaceName || '未命名';
        // 去重：跳过带时间戳后缀的重复项（如 任务8_ms8qccxq）
        if (existingNames[name]) return;
        // 同步到 write 目录
        parse._writeState.projects.push({
          name: name,
          path: tp.projectPath || tp.workspacePath,
          texFile: null,
          createdAt: Date.now(),
        });
        existingNames[name] = true;
      });
    }
  } catch(e) {}
};

// 大纲：LaTeX 章节结构


// 章节命令级别
parse._writeSectionLevelMap = { part: 0, chapter: 1, section: 2, subsection: 3, subsubsection: 4, paragraph: 5, subparagraph: 6 };


// 打开文件并定位到指定行
parse._writeNavigateToLine = async function(filePath, line) {
  if (parse._writeState.activeFilePath !== filePath) {
    await parse._writeOpenFile(filePath, filePath.split(/[\\/]/).pop());
  }
  var tries = 0;
  var doIt = function() {
    var ed = parse._writeState.editor;
    if (ed && ed.lineCount() > line && tries < 30) {
      ed.setCursor({ line: line, ch: 0 });
      ed.scrollIntoView({ line: line, ch: 0 }, 100);
      ed.focus();
      return;
    }
    tries++;
    if (tries < 30) setTimeout(doIt, 60);
  };
  setTimeout(doIt, 120);
};

// 扫描单个 tex 文件中的章节命令（不递归 \input，仅本文件）
parse._writeScanFileSections = async function(filePath) {
  var text;
  // 若该文件就是编辑器当前打开的文件，用编辑器的实时内容（未保存的章节也生效，无需先点保存）
  if (parse._writeState.activeFilePath === filePath && parse._writeState.editor) {
    text = parse._writeState.editor.getValue();
  } else {
    var r;
    try { r = await window.electronAPI.readFileContent(filePath); } catch(e) { return []; }
    text = (r && r.text !== undefined) ? r.text : (typeof r === 'string' ? r : '');
  }
  var entries = [];
  var lines = String(text).split('\n');
  for (var i = 0; i < lines.length; i++) {
    var line = lines[i];
    if (/^\s*%/.test(line)) continue; // 跳过注释行
    var m = /^\s*\\(part|chapter|section|subsection|subsubsection|paragraph|subparagraph)\*?\{([^}]*)\}/.exec(line);
    if (m) entries.push({ level: parse._writeSectionLevelMap[m[1]], title: m[2].trim(), file: filePath, line: i });
  }
  return entries;
};

// 大纲：按文件分组列出项目内所有 tex 文件
//   不再依赖主编译文件的 \input 链——即使某个 tex 未被 论文.tex 引入、或文件内没有章节命令，
//   也会以"文件"节点的形式显示并可点击打开；文件节点下内嵌其章节命令，点击章节跳转到对应行。
//   target 可选：不传渲染到下拉菜单，传入渲染到左侧栏大纲区。
// 大纲渲染代数令牌：并发调用时只保留最新一次的结果，避免异步渲染互相追加导致内容重复两遍
parse._writeOutlineGen = 0;

parse._writeRenderOutlineMenu = async function(target) {
  var gen = ++parse._writeOutlineGen;
  var tree = target || document.getElementById('writeOutlineMenuTree');
  var p = parse._writeState.activeProject;
  if (!p) { tree.innerHTML = '<div class="write-dropdown-empty">请先选择项目</div>'; return; }
  tree.innerHTML = '<div class="write-dropdown-empty">加载中...</div>';
  try {
    var fr = await window.electronAPI.writeGetFileTree(p.path);
    var texFiles = [];
    var flatten = function(n) { if (!n) return; if (n.type === 'directory') (n.children || []).forEach(flatten); else if (/\.tex$/i.test(n.name)) texFiles.push(n); };
    if (fr && fr.success && fr.tree) {
      // 大纲只扫「论文」文件夹下的 tex —— 避免 转word/共享文件区/渲染 等软件生成目录里的
      //   论文转换.tex、流程图N.tex 混进大纲污染结构
      var paperDir = null;
      for (var pi = 0; pi < (fr.tree.children || []).length; pi++) {
        if (fr.tree.children[pi].type === 'directory' && fr.tree.children[pi].name === '论文') { paperDir = fr.tree.children[pi]; break; }
      }
      if (paperDir) (paperDir.children || []).forEach(flatten);
      else flatten(fr.tree); // 兜底：没有「论文」目录时再扫全项目
    }

    // 排序：数字前缀（0. 1. 5.1.1.…）按层级升序，其余按名称
    var numPrefix = function(name) { var m = /^(\d+(?:\.\d+)*)/.exec(name); return m ? m[1].split('.').map(Number) : null; };
    texFiles.sort(function(a, b) {
      var pa = numPrefix(a.name), pb = numPrefix(b.name);
      if (pa && pb) {
        var len = Math.max(pa.length, pb.length);
        for (var k = 0; k < len; k++) { var d = (pa[k] || 0) - (pb[k] || 0); if (d) return d; }
      } else if (pa) return -1; else if (pb) return 1;
      return a.name < b.name ? -1 : (a.name > b.name ? 1 : 0);
    });

    tree.innerHTML = '';
    if (!texFiles.length) { tree.innerHTML = '<div class="write-dropdown-empty">未找到 tex 文件</div>'; return; }

    // 所有文件的章节合并成一份层级大纲（不再每个文件一个顶层节点，避免与上方「文件」列表重复显示两遍）
    var roots = [];
    var stack = [{ level: -1, title: '', file: null, line: null, children: roots }];
    for (var i = 0; i < texFiles.length; i++) {
      var sections = await parse._writeScanFileSections(texFiles[i].path);
      sections.forEach(function(e) {
        var item = { title: e.title, level: e.level, file: e.file, line: e.line, children: [] };
        while (stack.length && stack[stack.length - 1].level >= e.level) stack.pop();
        stack[stack.length - 1].children.push(item);
        stack.push(item);
      });
    }
    // 完全没有章节命令时退回按文件列出（至少能点开文件）
    if (!roots.length) {
      texFiles.forEach(function(t) { roots.push({ title: t.name, level: 0, file: t.path, line: 0, children: [] }); });
    }
    // 计算最小标题层级，用于 一级/二级/三级 配色（一级=红、二级=蓝、三级=橙）
    var minLv = 99;
    (function calc(ns) { ns.forEach(function(n) { if (n.level < minLv) minLv = n.level; calc(n.children); }); })(roots);
    if (minLv === 99) minLv = 0;

    var renderNode = function(nodes, parentEl) {
      nodes.forEach(function(n) {
        var hasKids = n.children.length > 0;
        var row = document.createElement('div');
        var lvCls = n.level <= minLv ? 'lv1' : (n.level === minLv + 1 ? 'lv2' : 'lv3');
        row.className = 'write-tree-row ' + lvCls;
        // 记录该章节所属文件，用于按当前编辑文件高亮
        row.setAttribute('data-file', n.file || '');
        row.style.cssText = 'padding:0 8px;line-height:22px;font-size:12px';
        var kidsWrap = null;
        if (hasKids) {
          var toggle = document.createElement('span');
          toggle.className = 'write-tree-toggle open';
          // 展开/收起用共享图标包的 chevron 箭头（大纲是标题层级不是文件，不用文件夹图标）
          toggle.innerHTML = parse.ICONS.next;
          row.insertBefore(toggle, row.firstChild);
          kidsWrap = document.createElement('div');
          kidsWrap.className = 'write-tree-children';
          renderNode(n.children, kidsWrap);
          toggle.onclick = function(e) { e.stopPropagation(); var cl = kidsWrap.style.display === 'none'; kidsWrap.style.display = cl ? 'block' : 'none'; toggle.classList.toggle('open', cl); };
        } else {
          // 无子级的行补一个同宽占位，保证同一层级标题对齐（尤其全部折叠时）
          var spacer = document.createElement('span');
          spacer.style.cssText = 'width:13px;flex-shrink:0;display:inline-block';
          row.insertBefore(spacer, row.firstChild);
        }
        var nameSpan = document.createElement('span');
        nameSpan.className = 'write-tree-name';
        nameSpan.style.cursor = 'pointer';
        nameSpan.textContent = n.title || '(空标题)';
        row.appendChild(nameSpan);
        nameSpan.onclick = function() {
          var om = document.getElementById('writeOutlineMenu'); if (om) om.style.display = 'none';
          parse._writeNavigateToLine(n.file, n.line);
        };
        parentEl.appendChild(row);
        if (kidsWrap) parentEl.appendChild(kidsWrap);
      });
    };
    // 只渲染最新一次调用的结果（旧调用直接丢弃），渲染前先清空防止内容累积
    if (gen !== parse._writeOutlineGen) return;
    tree.innerHTML = '';
    renderNode(roots, tree);
    // 高亮当前编辑文件对应的章节
    try { parse._writeMarkActiveOutline(); } catch(e) {}
  } catch(e) { if (gen === parse._writeOutlineGen) tree.innerHTML = '<div class="write-dropdown-empty">读取失败</div>'; }
};

// 侧栏大纲：渲染到左侧栏大纲区（复用大纲构建逻辑）
parse._writeRenderOutlineTree = function() {
  var el = document.getElementById('writeOutlineTree');
  if (!el) return;
  return parse._writeRenderOutlineMenu(el);
};

// 大纲防抖刷新：编辑停笔 800ms 后重建（章节结构随代码实时更新）
parse._writeOutlineRefreshTimer = null;
parse._writeScheduleOutlineRefresh = function() {
  if (parse._writeOutlineRefreshTimer) clearTimeout(parse._writeOutlineRefreshTimer);
  parse._writeOutlineRefreshTimer = setTimeout(function() {
    parse._writeOutlineRefreshTimer = null;
    try { parse._writeRenderOutlineTree(); } catch(e) {}
  }, 800);
};

// 侧栏文件浏览器：展示当前任务「论文 / 图片」文件夹内的文件，点击打开
// 文件类型图标：统一用共享 vscode-icons 图标集（renderer/shared/file-icons.js，非手绘）
parse._writeFileIcon = function(name) {
  return parse.fileIcon(name);
};

// PDF 仅在编译预览区展示，不出现在文件卡片/侧栏文件列表里
parse._writeIsPdf = function(name) {
  return /\.pdf$/i.test(String(name || ''));
};
// 统一路径分隔符后再比对：同一文件可能因 / 与 \\ 混用导致被当成两个标签重复打开，
//   开关/激活态判定也依赖它，否则会出现重复标签、激活高亮错乱。
parse._writeNormPath = function(fp) { return String(fp || '').replace(/\\/g, '/'); };

// 判断文件路径是否属于当前项目目录（路径前缀防误判：projA 不应匹配 projAB）
//   用于恢复 .parse-write.json 时过滤掉指向其他任务/项目的绝对路径，避免「任务A 编译任务B」。
parse._writePathInProject = function(filePath, projectPath) {
  var fp = parse._writeNormPath(filePath);
  var pp = parse._writeNormPath(projectPath);
  if (!fp || !pp) return false;
  if (fp === pp) return true;
  var ppSlash = pp.endsWith('/') ? pp : pp + '/';
  return fp.indexOf(ppSlash) === 0;
};

// 绝对路径 → 相对项目根的相对路径（用 / 分隔）。
//   .parse-write.json 持久化时一律写相对路径：协作共享区会把项目复制到不同设备/不同路径，
//   绝对路径（盘符、用户名、目录）会随机器不同而失效；相对路径只要项目结构不变就跨设备有效。
//   若文件不在项目内（理不应发生），则原样返回绝对路径（保留旧行为）。
parse._writeToRelPath = function(absPath, projectPath) {
  if (!absPath) return '';
  var ap = parse._writeNormPath(absPath);
  var pp = parse._writeNormPath(projectPath);
  if (!parse._writePathInProject(ap, pp)) return ap;
  var rel = ap.substring(pp.length);
  return rel.replace(/^\/+/, '');
};

// 配置值 → 绝对路径：
//   - 相对路径：拼接项目根得到绝对路径（跨设备可移植）。
//   - 绝对路径（旧格式残留）：仅当属于当前项目才保留，否则返回 null 丢弃（避免「任务A 编译任务B」）。
parse._writeToAbsPath = function(value, projectPath) {
  if (!value) return null;
  var v = parse._writeNormPath(String(value).trim());
  var pp = parse._writeNormPath(projectPath);
  if (!pp) return null;
  var isAbs = (/^[a-zA-Z]:\//.test(v)) || v.indexOf('//') === 0;
  if (isAbs) return parse._writePathInProject(v, pp) ? v : null;
  var joined = (pp.endsWith('/') ? pp : pp + '/') + v.replace(/^\/+/, '');
  return joined;
};

// 判断路径是否为绝对路径（盘符 C:/ 或 UNC //）。
parse._writeIsAbsPath = function(v) {
  var s = parse._writeNormPath(String(v || ''));
  return (/^[a-zA-Z]:\//.test(s)) || s.indexOf('//') === 0;
};

// 计算从「tex 文件所在目录」到目标图片的相对路径（跨设备可移植）。
//   编译时工作目录 = tex 所在目录（见 direct-compile），LaTeX 相对引用均据此解析。
//   论文惯例「../求解/... / 共享文件区/...」都是从 tex 目录出发的相对路径，
//   绝对路径（盘符/用户名/目录）会随设备不同而失效。
parse._writeRelFromTex = function(imageSrc, texDecoAbs) {
  var img = parse._writeNormPath(imageSrc);
  var texBase = parse._writeNormPath(texDecoAbs || '').replace(/\/[^\/]*$/, '');
  if (!texBase) return img.split('/').pop() || img;
  var a = img.split('/');
  var b = texBase.split('/');
  var common = 0;
  while (common < a.length && common < b.length && a[common] === b[common]) common++;
  var ups = [];
  for (var i = common; i < b.length; i++) ups.push('..');
  var rel = ups.concat(a.slice(common)).join('/');
  return rel || a[a.length - 1];
};

// 把任意待插入图片规整为「项目内可被编译解析的相对路径」：
//   - 图片已在项目内 → 直接换算成相对 tex 目录的路径。
//   - 图片在项目外（本地选图）→ 先拷入项目「图片/」再换算，保证项目自包含、跨设备可移植。
parse._writePrepareImageForTex = async function(srcPath, projectPath, texDecoAbs) {
  var src = parse._writeNormPath(srcPath);
  var pp = parse._writeNormPath(projectPath);
  if (src && pp && !parse._writePathInProject(src, pp)) {
    var name = String(srcPath).split(/[\\/]/).pop();
    var dest = (pp.endsWith('/') ? pp : pp + '/') + '图片/' + name;
    try {
      var c = await window.electronAPI.copyFileToPath(src, dest);
      if (c && c.success) src = dest;
    } catch (e) {}
  }
  var texAbs = texDecoAbs || parse._writeState.activeFilePath;
  if (!texAbs && pp) {
    var mt = parse._writeState.mainTexFile;
    texAbs = mt ? (pp + '/' + mt) : '';
  }
  return parse._writeRelFromTex(src, texAbs);
};

parse._writeRenderFileBrowser = async function() {
  var el = document.getElementById('writeFilesTree');
  var title = document.getElementById('writeFilesTitle');
  var p = parse._writeState.activeProject;
  if (!el) return;
  if (title) title.textContent = p ? p.name : '文件';
  if (!p) { el.innerHTML = '<div class="write-sidebar-empty">未选择任务，点右上「＋ 新建」</div>'; return; }
  el.innerHTML = '<div class="write-sidebar-empty">加载中...</div>';
  try {
    var fr = await window.electronAPI.writeGetFileTree(p.path);
    if (!fr || !fr.success || !fr.tree) { el.innerHTML = '<div class="write-sidebar-empty">读取失败</div>'; return; }
    var html = '';
    var activePath = parse._writeState.activeFilePath;
    var emit = function(dir) {
      (dir.children || []).filter(function(n) { return n.type === 'file' && !parse._writeIsPdf(n.name); }).forEach(function(f) {
        var isTex = /\.tex$/i.test(f.name);
        var isActive = (f.path === activePath);
        // 图标类型类（配色对齐代码工作台 .cd-ficon）
        var icCls = 'file';
        if (isTex) icCls = 'tex';
        else if (/\.(png|jpe?g|gif|svg|webp|bmp)$/i.test(f.name)) icCls = 'img';
        else if (/\.csv$/i.test(f.name)) icCls = 'csv';
        else if (/\.(md|txt)$/i.test(f.name)) icCls = 'md';
        else if (/\.(py|js|ts|json)$/i.test(f.name)) icCls = 'py';
        html += '<div class="write-files-item' + (isTex ? ' tex' : '') + (isActive ? ' active' : '') + '" data-path="' + escAttr(f.path) + '" data-name="' + escAttr(f.name) + '" title="' + escAttr(f.name) + '" oncontextmenu="parse._writeFileCtx(event, this)">' +
          '<span class="write-file-ic ' + icCls + '">' + parse._writeFileIcon(f.name) + '</span>' +
          '<span class="write-file-name">' + escHtml(f.name) + '</span>' +
          '</div>';
      });
    };
    // UI3：按目录语义分组展示（论文/图表/图片/代码/数据），未知目录按原名成组，根目录文件单独成组
    var GROUP_LABELS = { '论文': '论文', '图表': '图表', '图片': '图片', '代码': '代码', '数据': '数据', 'code': '代码', '求解': '代码', 'data': '数据' };
    var GROUP_ORDER = ['论文', '图表', '图片', '代码', '数据'];
    var groups = []; // { label, dirs:[node], files:[node] }
    var byLabel = {};
    var pushGroup = function(label) {
      if (!byLabel[label]) { byLabel[label] = { label: label, dirs: [], files: [] }; groups.push(byLabel[label]); }
      return byLabel[label];
    };
    (fr.tree.children || []).forEach(function(n) {
      if (n.type === 'directory') {
        var label = GROUP_LABELS[n.name] || GROUP_LABELS[String(n.name).toLowerCase()] || n.name;
        pushGroup(label).dirs.push(n);
      } else if (n.type === 'file' && !parse._writeIsPdf(n.name)) {
        pushGroup('根目录').files.push(n);
      }
    });
    groups.sort(function(a, b) {
      var ia = GROUP_ORDER.indexOf(a.label), ib = GROUP_ORDER.indexOf(b.label);
      if (ia === -1 && ib === -1) return 0;
      if (ia === -1) return 1;
      if (ib === -1) return -1;
      return ia - ib;
    });
    groups.forEach(function(g) {
      if (g.label !== '根目录') html += '<div class="write-files-dir">' + escHtml(g.label) + '</div>';
      if (g.dirs.length) { g.dirs.forEach(function(dir) { emit(dir); }); }
      if (g.files.length) {
        var fe = { children: g.files };
        emit(fe);
      }
    });
    el.innerHTML = html || '<div class="write-sidebar-empty">（空）</div>';
    // 点击打开文件由 writeInit 里 #writeFilesTree 的委托处理负责，这里不再单独绑定，避免重复打开
  } catch(e) { el.innerHTML = '<div class="write-sidebar-empty">读取失败</div>'; }
};

// 当前编辑文件高亮（打开/切换文件后同步，不重读目录树）
parse._writeMarkActiveFile = function() {
  var el = document.getElementById('writeFilesTree');
  if (!el) return;
  var ap = parse._writeState.activeFilePath;
  el.querySelectorAll('.write-files-item').forEach(function(item) {
    item.classList.toggle('active', item.getAttribute('data-path') === ap);
  });
};

// 大纲高亮当前编辑文件对应的章节（按 data-file 匹配）
parse._writeMarkActiveOutline = function() {
  var el = document.getElementById('writeOutlineTree');
  if (!el) return;
  var ap = parse._writeState.activeFilePath;
  el.querySelectorAll('.write-tree-row').forEach(function(row) {
    row.classList.toggle('active', row.getAttribute('data-file') === ap);
  });
};

// ═══════════ 文件右键菜单：新建 tex / 重命名 / 删除 ═══════════
parse._writeFileCtx = function(e, el) {
  e.preventDefault(); e.stopPropagation();
  var old = document.getElementById('writeCtxMenu'); if (old) old.remove();
  var path = el.getAttribute('data-path') || '';
  var name = el.getAttribute('data-name') || '';
  var menu = document.createElement('div');
  menu.id = 'writeCtxMenu';
  menu.className = 'write-ctx-menu';
  menu.style.left = Math.min(e.clientX, window.innerWidth - 190) + 'px';
  menu.style.top = Math.min(e.clientY, window.innerHeight - 170) + 'px';
  var mk = function(label, cls, fn) {
    var it = document.createElement('div');
    it.className = 'write-ctx-item' + (cls ? ' ' + cls : '');
    it.textContent = label;
    it.addEventListener('click', function() { parse._writeCloseCtx(); fn(); });
    return it;
  };
  menu.appendChild(mk('新建文件 (.tex)', '', function() { parse._writeNewTexFile(path); }));
  menu.appendChild(document.createElement('div')).className = 'write-ctx-sep';
  menu.appendChild(mk('重命名', '', function() { parse._writeRenameFile(path); }));
  menu.appendChild(mk('删除', 'danger', function() { parse._writeDeleteFile(path, name); }));
  document.body.appendChild(menu);
  setTimeout(function() {
    document.addEventListener('mousedown', function h(ev) { if (!menu.contains(ev.target)) { menu.remove(); document.removeEventListener('mousedown', h); } });
  }, 0);
};
parse._writeCloseCtx = function() {
  var m = document.getElementById('writeCtxMenu');
  if (m) m.remove();
};

// 新建 tex 文件（右键文件所在目录 / 默认「论文」目录）
parse._writeNewTexFile = function(refPath) {
  var root = parse._writeState.activeProject && parse._writeState.activeProject.path;
  if (!root) { parse._showToast('请先选择任务'); return; }
  var sep = root.indexOf('\\') !== -1 ? '\\' : '/';
  var dir = root + sep + '论文';
  if (refPath) {
    var rs = refPath.indexOf('\\') !== -1 ? '\\' : '/';
    dir = refPath.substring(0, refPath.lastIndexOf(rs));
  }
  if (typeof parse._showPrompt !== 'function') { parse._showToast('输入弹窗不可用'); return; }
  parse._showPrompt({
    title: '新建文件',
    desc: '在「' + dir.replace(/[\\/]+$/, '').split(/[\\/]/).pop() + '」目录创建 .tex 文件',
    value: '新建章节.tex',
    confirmText: '创建'
  }).then(function(name) {
    if (!name) return;
    var nm = String(name).trim();
    if (!nm) return;
    if (!/\.tex$/i.test(nm)) nm += '.tex';
    var safe = nm.replace(/[<>:"/\\|?*]/g, '_');
    var full = dir.replace(/[\\/]+$/, '') + sep + safe;
    if (!window.electronAPI || !window.electronAPI.writeFileContent) return;
    window.electronAPI.writeFileContent(full, '% ' + safe + '\n').then(function(r) {
      parse._showToast(r && r.success ? '已创建 ' + safe : (r && r.error || '创建失败'));
      parse._writeRenderFileBrowser();
      parse._writeRenderOutlineTree();
      // 创建成功后自动打开编辑
      if (r && r.success) parse._writeOpenFile(full, safe);
    });
  });
};

// 重命名文件
parse._writeRenameFile = async function(path) {
  if (!path) return;
  var sep = path.indexOf('\\') !== -1 ? '\\' : '/';
  var oldName = path.substring(path.lastIndexOf(sep) + 1);
  if (typeof parse._showPrompt !== 'function') { parse._showToast('输入弹窗不可用'); return; }
  var newName = await parse._showPrompt({ title: '重命名文件', value: oldName, confirmText: '重命名' });
  if (!newName || newName === oldName) return;
  var safe = String(newName).trim().replace(/[<>:"/\\|?*]/g, '_');
  var newPath = path.substring(0, path.lastIndexOf(sep) + 1) + safe;
  if (!window.electronAPI || !window.electronAPI.renamePath) return;
  var r = await window.electronAPI.renamePath(path, newPath);
  parse._showToast(r && r.success ? '已重命名' : (r && r.error || '重命名失败'));
  // 同步已打开标签 + active 状态（含正在编辑的文件）
  parse._writeState.openFiles.forEach(function(f) { if (f.path === path) { f.path = newPath; f.name = safe; } });
  if (parse._writeState.activeFilePath === path) {
    parse._writeState.activeFilePath = newPath;
    parse._writeState.activeFileName = safe;
  }
  parse._writeRenderTabs();
  parse._writeRenderFileBrowser();
  parse._writeRenderOutlineTree();
};

// 删除文件（样式化二级确认）
parse._writeDeleteFile = function(path, name) {
  if (!path) return;
  if (typeof parse._showConfirm === 'function') {
    parse._showConfirm({
      title: '删除文件',
      desc: '确定要删除「' + name + '」吗？此操作不可恢复。',
      type: 'danger',
      confirmText: '删除',
      confirmClass: 'modal-btn-danger'
    }).then(function(ok) {
      if (ok) parse._writeDoDelete(path, name);
    });
  } else {
    if (window.confirm('确定删除「' + name + '」吗？此操作不可恢复。')) parse._writeDoDelete(path, name);
  }
};

parse._writeDoDelete = async function(path, name) {
  if (!window.electronAPI || !window.electronAPI.deletePath) return;
  var r = await window.electronAPI.deletePath(path);
  parse._showToast(r && r.success ? '已删除' : (r && r.error || '删除失败'));
  // 删除的是当前打开文件 → 关闭标签并清空编辑器（不退出项目）
  if (parse._writeState.activeFilePath === path) {
    parse._writeState.openFiles = parse._writeState.openFiles.filter(function(f) { return f.path !== path; });
    parse._writeState.activeFilePath = null;
    parse._writeState.activeFileName = null;
    parse._writeClearEditor();
    parse._writeRenderTabs();
  }
  // 删除的是预览区正在显示的 PDF → 预览区直接清空
  if (r && r.success && parse._writePdfState && parse._writePdfState._pdfPath === path) {
    parse._writeShowPdfPlaceholder();
  }
  parse._writeRenderFileBrowser();
  parse._writeRenderOutlineTree();
};

// ═══════════════════════ 分隔拖拽 + PDF 开关 ═══════════════════════
// 通用拖拽调整尺寸：dir='h' 竖条拖左右（改列宽），dir='v' 横条拖上下（改区块高度）
//   invert=true：目标在分隔条右侧/下方（拖左变宽 / 拖上变高）
parse._writeMakeResizer = function(handleId, opts) {
  var handle = document.getElementById(handleId);
  if (!handle) return;
  // 用 Pointer Events + setPointerCapture：鼠标拖出窗口也能捕获 pointerup，
  //   彻底修复"松手后还一直跟着鼠标拖、收不回来"的问题
  handle.addEventListener('pointerdown', function(e) {
    e.preventDefault();
    if (e.button !== 0) return; // 仅左键
    var target = document.getElementById(opts.target);
    if (!target) return;
    try { handle.setPointerCapture(e.pointerId); } catch(err) {}
    var startX = e.clientX, startY = e.clientY;
    var rect = target.getBoundingClientRect();
    var startSize = (opts.dir === 'v') ? rect.height : rect.width;
    var isV = (opts.dir === 'v');
    var cEl = opts.container ? document.getElementById(opts.container) : null;
    var cSize = cEl ? cEl.getBoundingClientRect()[isV ? 'height' : 'width'] : 0;
    var handleSize = isV ? handle.offsetHeight : handle.offsetWidth;
    // 动态最小：显式 min，或按容器比例（如 文件区/大纲区 各至少留 1/3）
    var minSize = opts.min;
    if (minSize == null && opts.containerMinPct != null) minSize = cSize * opts.containerMinPct;
    // 动态上限：显式 max 与 容器安全上限 取较小；
    //   另一区域按比例(containerOtherMinPct)或像素(otherMin)保留，防止被拖没
    var maxSize = opts.max;
    if (cEl) {
      var otherMin = (opts.containerOtherMinPct != null) ? cSize * opts.containerOtherMinPct : (opts.otherMin || 0);
      var cMax = cSize - otherMin - handleSize;
      maxSize = (maxSize == null) ? cMax : Math.min(maxSize, cMax);
    }
    var onMove = function(ev) {
      var delta = isV ? (ev.clientY - startY) : (ev.clientX - startX);
      if (opts.invert) delta = -delta;
      var newSize = startSize + delta;
      if (minSize != null) newSize = Math.max(newSize, minSize);
      if (maxSize != null) newSize = Math.min(newSize, maxSize);
      // 存成比例(%)而非固定像素：窗口缩放时各栏等比例变化，
      //   修复"放大窗口时拖宽、缩小后仍是绝对像素把编辑器挤没、拖半天才拉回"
      if (cEl && cSize > 0) {
        target.style.flexBasis = ((newSize / cSize) * 100) + '%';
      } else {
        target.style.flexBasis = newSize + 'px';
      }
    };
    var onUp = function() {
      try { handle.releasePointerCapture(e.pointerId); } catch(err) {}
      handle.removeEventListener('pointermove', onMove);
      handle.removeEventListener('pointerup', onUp);
      handle.removeEventListener('pointercancel', onUp);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      // 持久化拖拽后的尺寸，下次启动恢复
      parse._writePersistSizes();
    };
    document.body.style.cursor = (opts.dir === 'v') ? 'row-resize' : 'col-resize';
    document.body.style.userSelect = 'none';
    handle.addEventListener('pointermove', onMove);
    handle.addEventListener('pointerup', onUp);
    handle.addEventListener('pointercancel', onUp);
  });
};

parse._writeInitResizers = function() {
  // 侧栏宽度：flex-basis 百分比控制（目标在分隔条左侧：拖右变宽）
  parse._writeMakeResizer('wsDividerSidebar', { dir: 'h', target: 'writeSidebar', min: 160, container: 'writeMain', otherMin: 320 });
  // 预览宽度：flex-grow 比例控制（与编辑器共享，最多 1:1、最窄为预览最小宽 160px）
  parse._writeMakePreviewResizer('wsDividerPreview');
  // 文件区高度（目标在分隔条上方）：文件/大纲各至少保留总高度 1/3（大纲拖到顶文件留 1/3，反之亦然）
  parse._writeMakeResizer('wsDividerFilesOutline', { dir: 'v', target: 'writeFilesSection', container: 'writeSidebar', containerMinPct: 1 / 3, containerOtherMinPct: 1 / 3 });
};

// 侧栏标签：文件与大纲按需切换，把纵向空间让给当前正在使用的结构
parse._writeSetSidebarTab = function(tabName) {
  var activeTab = tabName === 'outline' ? 'outline' : 'files';
  var main = document.getElementById('writeMain');
  var filesSection = document.getElementById('writeFilesSection');
  var outlineSection = document.querySelector('.write-outline-section');
  var filesDivider = document.getElementById('wsDividerFilesOutline');
  var tabFiles = document.getElementById('writeSidebarTabFiles');
  var tabOutline = document.getElementById('writeSidebarTabOutline');
  if (!filesSection || !outlineSection) return;

  filesSection.classList.toggle('sidebar-hidden', activeTab !== 'files');
  outlineSection.classList.toggle('sidebar-hidden', activeTab !== 'outline');
  // 单区块显示时不再需要上下分隔条；同时清掉历史拖拽留下的固定 basis，让可见区块占满整列
  if (filesDivider) filesDivider.style.display = 'none';
  filesSection.style.flexBasis = '';
  if (tabFiles) tabFiles.classList.toggle('active', activeTab === 'files');
  if (tabOutline) tabOutline.classList.toggle('active', activeTab === 'outline');
  if (main) main.classList.toggle('sidebar-outline-tab', activeTab === 'outline');

  try { localStorage.setItem('parse_write_sidebar_tab', activeTab); } catch (_) {}
  if (activeTab === 'outline') parse._writeRenderOutlineTree();
};

parse._writeRestoreSidebarTab = function() {
  var savedTab = 'files';
  try { savedTab = localStorage.getItem('parse_write_sidebar_tab') || 'files'; } catch (_) {}
  parse._writeSetSidebarTab(savedTab);
};

// 预览宽度拖拽：用 flex-grow 比例控制「编辑器 : 预览」的共享比例
//   - 预览比例 0.1 ~ 0.5（0.5 = 1:1 平分；更窄由 min-width:160px 兜底）
//   - grow = ratio / (1 - ratio)
//   - 窗口/侧栏变化时比例不变 → 编辑器与预览始终等比例缩放，不再"缩窗后挤没、拖半天才拉回"
parse._writeMakePreviewResizer = function(handleId) {
  var handle = document.getElementById(handleId);
  if (!handle) return;
  handle.addEventListener('pointerdown', function(e) {
    e.preventDefault();
    if (e.button !== 0) return;
    var target = document.getElementById('writePreviewCol');
    var main = document.getElementById('writeMain');
    if (!target || !main) return;
    try { handle.setPointerCapture(e.pointerId); } catch(err) {}
    var startX = e.clientX;
    // 共享宽度 = 主区宽 - 侧栏宽 - 侧栏分隔条 - 预览分隔条
    var sb = document.getElementById('writeSidebar');
    var sbDiv = document.getElementById('wsDividerSidebar');
    var mainW = main.getBoundingClientRect().width;
    var sbW = sb ? sb.getBoundingClientRect().width : 0;
    var fixed = (sbDiv ? sbDiv.offsetWidth : 0) + handle.offsetWidth;
    var shared = Math.max(1, mainW - sbW - fixed);
    var startRatio = Math.min(0.5, Math.max(0.1, target.getBoundingClientRect().width / shared));
    var onMove = function(ev) {
      var delta = ev.clientX - startX;
      var newRatio = startRatio - (delta / shared); // 拖左(负 delta)→ 预览变宽
      newRatio = Math.max(0.1, Math.min(0.5, newRatio));
      target.style.flexGrow = (newRatio / (1 - newRatio));
    };
    var onUp = function() {
      try { handle.releasePointerCapture(e.pointerId); } catch(err) {}
      handle.removeEventListener('pointermove', onMove);
      handle.removeEventListener('pointerup', onUp);
      handle.removeEventListener('pointercancel', onUp);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      parse._writePersistSizes();
    };
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    handle.addEventListener('pointermove', onMove);
    handle.addEventListener('pointerup', onUp);
    handle.addEventListener('pointercancel', onUp);
  });
};

// 保存侧栏/预览/文件区 的拖拽尺寸（下次启动恢复，不再每次回到最窄默认）
parse._writePersistSizes = function() {
  try {
    var s = {};
    var sb = document.getElementById('writeSidebar');
    var pv = document.getElementById('writePreviewCol');
    var fs = document.getElementById('writeFilesSection');
    if (sb && sb.style.flexBasis) s.sidebar = sb.style.flexBasis;
    if (pv && pv.style.flexGrow) s.preview = pv.style.flexGrow;
    if (fs && fs.style.flexBasis) s.files = fs.style.flexBasis;
    localStorage.setItem('parse_write_sizes_v2', JSON.stringify(s));
  } catch(e) {}
};

parse._writeRestoreSizes = function() {
  try {
    var raw = localStorage.getItem('parse_write_sizes_v2');
    if (!raw) return;
    var s = JSON.parse(raw);
    if (s.sidebar) { var el = document.getElementById('writeSidebar'); if (el) el.style.flexBasis = s.sidebar; }
    if (s.preview) { var el2 = document.getElementById('writePreviewCol'); if (el2) el2.style.flexGrow = s.preview; }
    if (s.files) { var el3 = document.getElementById('writeFilesSection'); if (el3) el3.style.flexBasis = s.files; }
  } catch(e) {}
};

// 写作页三态布局：对照 / 专注编辑 / 独立阅读。
// 对照模式适合边写边看；专注模式最大化编辑区；阅读模式把 PDF 作为唯一主体。
parse._writeLayoutMode = 'compare';
parse._writeSetLayoutMode = function(mode) {
  var activeMode = ['compare', 'focus', 'read'].indexOf(mode) >= 0 ? mode : 'compare';
  var main = document.getElementById('writeMain');
  if (main) {
    main.classList.remove('write-no-sidebar', 'write-no-preview');
    main.classList.remove('write-layout-compare', 'write-layout-focus', 'write-layout-read');
    main.classList.add('write-layout-' + activeMode);
  }
  var buttons = { compare: 'writeLayoutCompare', focus: 'writeLayoutFocus', read: 'writeLayoutRead' };
  Object.keys(buttons).forEach(function(key) {
    var btn = document.getElementById(buttons[key]);
    if (btn) btn.classList.toggle('active', key === activeMode);
  });
  // 阅读模式预览独占整行：拖拽遗留的行内 flex-grow 会压过布局类规则，进入阅读时清除、离开时还原
  var pvCol = document.getElementById('writePreviewCol');
  if (pvCol) {
    if (activeMode === 'read') {
      pvCol.style.flexGrow = '';
    } else if (!pvCol.style.flexGrow) {
      try {
        var rawSizes = localStorage.getItem('parse_write_sizes_v2');
        var sizes = rawSizes ? JSON.parse(rawSizes) : {};
        if (sizes.preview) pvCol.style.flexGrow = sizes.preview;
      } catch (_) {}
    }
  }
  parse._writeLayoutMode = activeMode;
  parse._writeSyncWriteModeControls();
  try { localStorage.setItem('parse_write_layout_mode', activeMode); } catch (_) {}
  try {
    var editor = parse._writeState && parse._writeState.editor;
    if (editor) setTimeout(function() { editor.refresh(); }, 60);
  } catch (_) {}
};

parse._writeRestoreLayoutMode = function() {
  var savedMode = 'compare';
  try { savedMode = localStorage.getItem('parse_write_layout_mode') || 'compare'; } catch (_) {}
  parse._writeSetLayoutMode(savedMode);
};

// 写作模式使用三态布局器；绘图/代码扩展仍保留原先的侧栏与输出开关。
parse._writeSyncWriteModeControls = function() {
  var isWrite = ((parse._writeState && parse._writeState.currentMode) || 'write') === 'write';
  var sidebarBtn = document.getElementById('writeSidebarToggle');
  var previewBtn = document.getElementById('writeBtnPreviewToggle');
  var layoutGroup = document.getElementById('writeLayoutModes');
  if (sidebarBtn) sidebarBtn.style.display = isWrite ? 'none' : '';
  if (previewBtn) previewBtn.style.display = isWrite ? 'none' : '';
  if (layoutGroup) layoutGroup.style.display = isWrite ? 'flex' : 'none';
};

// 写作 / 绘图 / 代码 模式下，右栏开关（右侧按钮）：写作=PDF预览，绘图=图形图例，代码=输出记录
parse._writeTogglePreview = function() {
  var mode = (parse._writeState && parse._writeState.currentMode) || 'write';
  var btn = document.getElementById('writeBtnPreviewToggle');
  var hidden;
  if (mode === 'write') {
    var main = document.getElementById('writeMain');
    if (!main) return;
    hidden = main.classList.toggle('write-no-preview');
  } else if (mode === 'draw') {
    var p = document.querySelector('#writeModeDraw .dw-right-col');
    hidden = p ? p.classList.toggle('hidden') : false;
  } else {
    var o = document.querySelector('#writeModeCode .cd-output-col');
    hidden = o ? o.classList.toggle('hidden') : false;
  }
  if (btn) btn.classList.toggle('active', hidden);
  // 布局变化后刷新编辑器与 PDF
  try {
    var ed = parse._writeState && parse._writeState.editor;
    if (ed) setTimeout(function() { ed.refresh(); }, 60);
  } catch(e) {}
  try { localStorage.setItem('parse_write_no_preview', hidden ? '1' : '0'); } catch(e) {}
};

// 写作 / 绘图 / 代码 模式下，左栏开关（左侧按钮）：写作=文件/大纲侧栏，绘图/代码=项目文件区
parse._writeToggleSidebar = function() {
  var mode = (parse._writeState && parse._writeState.currentMode) || 'write';
  var btn = document.getElementById('writeSidebarToggle');
  var hidden;
  if (mode === 'write') {
    var main = document.getElementById('writeMain');
    if (!main) return;
    hidden = main.classList.toggle('write-no-sidebar');
  } else if (mode === 'draw') {
    var f = document.querySelector('#writeModeDraw .dw-files-col');
    hidden = f ? f.classList.toggle('hidden') : false;
  } else {
    var f2 = document.querySelector('#writeModeCode .cd-files-col');
    hidden = f2 ? f2.classList.toggle('hidden') : false;
  }
  if (btn) btn.classList.toggle('active', hidden);
  // 布局变化后刷新编辑器
  try {
    var ed = parse._writeState && parse._writeState.editor;
    if (ed) setTimeout(function() { ed.refresh(); }, 60);
  } catch(e) {}
  try { localStorage.setItem('parse_write_no_sidebar', hidden ? '1' : '0'); } catch(e) {}
};

// 写作 / 绘图 / 代码 模式切换（照 - ultra 实现 + 诊断写编译栏）
//   扩展化改造：_writeSwitchMode 改为扩展 dispatcher，不再硬编码 draw/code
//   - mode === 'write'：显示 writeMain（宿主自身）
//   - 其他 mode：查 window.parseExtension[mode]，调用 activate(api, container)
//     容器由 dispatcher 统一创建（id 兼容旧值：draw→writeModeDraw, code→writeModeCode）
//     这样 draw/code 的 _drawInit/_codeInit 内部 getElementById 仍可用，无需改动
parse._writeSwitchMode = function(mode) {
  var log = function(m) { if (console) console.log('[mode]', m); };
  parse._writeState = parse._writeState || {};
  var prevMode = parse._writeState.currentMode;
  parse._writeState.currentMode = mode;
  parse._writeSyncWriteModeControls();

  // 切换按钮高亮
  var btns = document.querySelectorAll('.write-mode-btn');
  for (var i = 0; i < btns.length; i++) {
    btns[i].classList.toggle('active', btns[i].getAttribute('data-mode') === mode);
  }

  var wm = document.getElementById('writeMain');
  var extHost = document.getElementById('writeExtHost');

  // deactivate 前一个扩展（切走时清理，如停止 Python 进程）
  function deactivatePrev() {
    if (prevMode && prevMode !== mode && prevMode !== 'write' &&
        window.parseExtension && window.parseExtension[prevMode] &&
        typeof window.parseExtension[prevMode].deactivate === 'function') {
      try { window.parseExtension[prevMode].deactivate(); }
      catch (e) { log('deactivate ' + prevMode + ' 失败: ' + (e && e.message || e)); }
    }
  }

  // 1) 回到写作：显示 writeMain，隐藏扩展宿主
  if (mode === 'write') {
    deactivatePrev();
    if (wm) wm.style.display = 'flex';
    if (extHost) extHost.style.display = 'none';
    parse._writeRestoreLayoutMode();
    try {
      var ed = parse._writeState && parse._writeState.editor;
      if (ed) setTimeout(function() { ed.refresh(); }, 60);
    } catch (e) {}
    return;
  }

  // 2) 扩展模式
  deactivatePrev();

  var ext = window.parseExtension && window.parseExtension[mode];
  if (!ext || typeof ext.activate !== 'function') {
    if (wm) wm.style.display = 'none';
    if (extHost) {
      extHost.style.display = 'flex';
      extHost.innerHTML = '<div style="padding:24px;color:#dc2626">扩展「' + mode + '」未安装或未启用</div>';
    }
    log('扩展未安装: ' + mode);
    return;
  }

  // 隐藏 writeMain，显示扩展宿主
  if (wm) wm.style.display = 'none';
  if (extHost) extHost.style.display = 'flex';

  // 隐藏宿主内所有扩展容器（兼容旧 id writeModeDraw/writeModeCode + 新 .write-ext-container）
  var allContainers = extHost.querySelectorAll('.write-ext-container, #writeModeDraw, #writeModeCode');
  for (var j = 0; j < allContainers.length; j++) {
    allContainers[j].style.display = 'none';
  }

  // 获取/创建该扩展的容器（兼容旧 id：draw→writeModeDraw, code→writeModeCode）
  var compatMap = { draw: 'writeModeDraw', code: 'writeModeCode' };
  var containerId = compatMap[mode] || ('writeMode_' + mode);
  var container = document.getElementById(containerId);
  if (!container) {
    container = document.createElement('div');
    container.id = containerId;
    container.className = 'write-ext-container';
    container.style.cssText = 'flex:1;min-height:0;display:none;flex-direction:column;gap:6px;overflow:hidden';
    extHost.appendChild(container);
  }
  container.style.display = 'flex';

  // 调用扩展 activate（传入基座 API 与容器）
  // 容器刚 display='flex'，用 requestAnimationFrame 等待浏览器 layout 完成后再 activate，
  //   否则 X6 等引擎初始化时读取容器尺寸为 0（画布 0x0、网格不显示）
  requestAnimationFrame(function() {
    try {
      var api = window.electronAPI || null;
      ext.activate(api, container);
      log('扩展激活: ' + mode + '，容器长度 ' + container.innerHTML.length);
    } catch (e) {
      log('扩展激活失败: ' + mode + ' - ' + (e && e.message || e));
      container.innerHTML = '<div style="padding:24px;color:#dc2626">扩展激活失败：' + (e && e.message || e) + '</div>';
    }
  });
};

// 初始化时恢复 PDF 预览开关状态
parse._writeRestorePreviewState = function() {
  try {
    var hidden = localStorage.getItem('parse_write_no_preview') === '1';
    var main = document.getElementById('writeMain');
    var btn = document.getElementById('writeBtnPreviewToggle');
    if (main && hidden) main.classList.add('write-no-preview');
    if (btn && hidden) btn.classList.add('active');
  } catch(e) {}
};

// 初始化时恢复侧栏开关状态（与预览开关对称）
parse._writeRestoreSidebarState = function() {
  try {
    var hidden = localStorage.getItem('parse_write_no_sidebar') === '1';
    var main = document.getElementById('writeMain');
    var btn = document.getElementById('writeSidebarToggle');
    if (main && hidden) main.classList.add('write-no-sidebar');
    if (btn && hidden) btn.classList.add('active');
  } catch(e) {}
  parse._writeRestoreSidebarTab();
};

// ═══════════════════════ 编译日志 ═══════════════════════
// 展开前的编辑器滚动位置，收起时还原初始视图
parse._writeCompileScrollState = null;
parse._writeCompileScrollBottom = null;
parse._writeCompilePinRaf = false;

parse._writeToggleCompileLog = function() {
  var bar = document.getElementById('writeCompileBar');
  var tog = document.getElementById('writeCompileBarToggle');
  var on = bar.classList.toggle('expanded');
  tog.style.transform = on ? '' : 'rotate(180deg)';
  parse._writeAnimateEditorPin(on);
};

// 展开：视口缩小时锁定「展开前视口底端那一行内容」始终贴着面板底边，上方内容向上推移、顶部被裁切；
//   收起：向下回滚还原到展开前的视图
parse._writeAnimateEditorPin = function(expanding) {
  var editor = parse._writeState.editor;
  if (!editor) return;
  var scroller = editor.getScrollerElement();
  if (!scroller) return;
  if (expanding) {
    if (parse._writeCompileScrollState == null) {
      parse._writeCompileScrollState = scroller.scrollTop;
      parse._writeCompileScrollBottom = scroller.scrollTop + scroller.clientHeight; // 展开前视口底端对应的内容位置
    }
    parse._writeCompilePinRaf = true;
    var start = Date.now();
    var DUR = 360;
    (function tick() {
      if (!parse._writeCompilePinRaf) return;
      // 底端内容位置不变，视口变小 → 滚动量随视口收缩同步增大，底端那行始终可见
      var t = parse._writeCompileScrollBottom - scroller.clientHeight;
      if (t < 0) t = 0;
      scroller.scrollTop = t;
      if (Date.now() - start < DUR) requestAnimationFrame(tick);
      else editor.refresh();
    })();
  } else {
    parse._writeCompilePinRaf = false;
    var target = (parse._writeCompileScrollState != null ? parse._writeCompileScrollState : 0);
    var from = scroller.scrollTop;
    var start = Date.now();
    var DUR = 360;
    (function tick() {
      var t = Math.min(1, (Date.now() - start) / DUR);
      scroller.scrollTop = from + (target - from) * t;
      if (t < 1) requestAnimationFrame(tick);
      else { editor.refresh(); parse._writeCompileScrollState = null; parse._writeCompileScrollBottom = null; }
    })();
  }
};

// 复制编译输出到剪贴板


// 编译/终止按钮状态（白色按钮+彩色图标）：busy 时编译按钮转圈、终止按钮点亮可点；空闲时终止按钮灰色禁用
parse._writeSetCompileBtn = function(busy) {
  var btn = document.getElementById('writeBtnCompile');
  if (btn) { btn.classList.toggle('compiling', busy); btn.disabled = busy; }
  var stopBtn = document.getElementById('writeBtnStop');
  if (stopBtn) stopBtn.disabled = !busy;
};

parse._writeSetCompileStatus = function(s, cls) {
  var el = document.getElementById('writeCompileBarStatus');
  if (el) {
    el.className = 'write-compile-bar-status ' + (cls || '');
    el.innerHTML = '<span class="cmp-dot"></span>' + escHtml(s || '就绪');
  }
};

parse._writeAppendLog = function(text) {
  var logEl = document.getElementById('writeCompileBarLog');
  if (!logEl) return;
  logEl.textContent = (logEl.textContent || '') + text + '\n';
  logEl.style.userSelect = 'text';
  logEl.scrollTop = logEl.scrollHeight;
  if (parse._writeUpdateAiFixBtnState) parse._writeUpdateAiFixBtnState();
};

// AI 优化报错按钮可用性：只有存在编译报错时才可点；无报错置灰禁用
parse._writeUpdateAiFixBtnState = function() {
  var btn = document.getElementById('writeAiFixBtn');
  if (!btn) return;
  var logEl = document.getElementById('writeCompileBarLog');
  var logText = (logEl && logEl.textContent) || '';
  var hasError = /error|错误|失败|Emergency|Fatal|undefined|异常/i.test(logText);
  btn.disabled = !hasError;
  btn.classList.toggle('disabled', !hasError);
};

// ═══════════════════════ 项目菜单 ═══════════════════════
parse._writeRenderProjectMenu = function() {
  var list = document.getElementById('writeProjectMenuList');
  var projects = parse._writeState.projects, active = parse._writeState.activeProject;
  if (!projects.length) {
    list.innerHTML = '<div class="write-project-empty">' +
      '<strong>还没有可编辑任务</strong>' +
      '<span>先在任务页上传赛题或数据，系统会自动建立工作区。</span>' +
      '<button type="button" onclick="parse._writeGoTask()">去任务页新建</button>' +
      '</div>';
    return;
  }
  var html = '';
  for (var i = 0; i < projects.length; i++) {
    var p = projects[i], sel = active && active.path === p.path;
    html += '<div class="write-dropdown-item' + (sel ? ' active' : '') + '" onclick="parse._writeOpenProject(\'' + escAttr(p.name) + '\')">';
    html += '<span>' + escHtml(p.name) + '</span>';
    if (sel) html += '<span style="color:#16a34a;font-weight:700;flex-shrink:0;">✓</span>';
    html += '</div>';
  }
  list.innerHTML = html;
};

// 空状态中的明确入口：跳转到任务页新建工作区。
parse._writeGoTask = function() {
  var menu = document.getElementById('writeProjectMenu');
  if (menu) menu.style.display = 'none';
  var guide = document.getElementById('writeCtxGuide');
  if (guide) guide.setAttribute('aria-expanded', 'false');
  try {
    if (typeof parse.togglePanel === 'function') parse.togglePanel('task');
    else if (typeof window._openPanel === 'function') window._openPanel('task');
  } catch (e) {}
};

// 选中状态气泡（绿色对勾圆点），设置菜单与结构菜单共用，保证设计一致、状态同步
parse._writeStatusBubble = function() {
  var span = document.createElement('span');
  span.style.cssText = 'flex:0 0 auto;display:inline-flex;align-items:center;justify-content:center;width:18px;height:18px;border-radius:50%;background:#d1fae5;color:#059669;flex-shrink:0';
  span.innerHTML = '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>';
  return span;
};


// ═══════════════════════ 项目管理 ═══════════════════════
parse._writeLoadProjects = async function() {
  try { var r = await window.electronAPI.writeListProjects(); if (r && r.success) parse._writeState.projects = r.projects || []; } catch(e) {}
};

parse._writeOpenProject = async function(projectName) {
  // 协作模式守卫：协作中不能切换项目，需先退出协作
  if (parse._collabState && parse._collabState.active) {
    if (typeof parse._showToast === 'function') parse._showToast('协作模式中不能切换项目，请先退出协作');
    return;
  }
  var p = parse._writeState.projects.find(function(x) { return x.name === projectName; });
  if (!p) return;
  parse._writeState.activeProject = p; parse._writeState.activeFilePath = null; parse._writeState.activeFileName = null;
  parse._writeUpdateTaskBtn();
  parse._writeState.mainTexFile = null; // 重置
  parse._writeState.compileEngine = 'xelatex'; // 默认引擎
  parse._writeState.codeTheme = 'color'; // 默认彩色
  document.getElementById('writeProjectMenu').style.display = 'none';
  var ctxGuide = document.getElementById('writeCtxGuide');
  if (ctxGuide) ctxGuide.setAttribute('aria-expanded', 'false');
  parse._writeClearEditor();
  parse._writeUpdateCardTitle('未打开文件');

  // 加载持久化的编译设置（主编译文件 / 编译引擎）
  try {
    var cfgPath = p.path + '/.parse-write.json';
    var cfgR = await window.electronAPI.readFileContent(cfgPath);
    if (cfgR && cfgR.text) {
      var cfg = JSON.parse(cfgR.text);
      // 只采纳属于当前项目的编译主文件：兼容新格式（相对路径）与旧格式（绝对路径残留），
      //   防止 .parse-write.json 残留其他任务/项目/其他设备的绝对路径导致「任务A 编译任务B」。
      var cfgMain = parse._writeToAbsPath(cfg.mainTexFile, p.path);
      if (cfgMain) {
        parse._writeState.mainTexFile = cfgMain;
        var relPath = parse._writeNormPath(cfgMain).substring(parse._writeNormPath(p.path).length).replace(/^[\/\\]/, '');
        var label = document.getElementById('writeMainTexLabel');
        if (label) { label.textContent = '入口: ' + relPath; label.style.display = ''; }
      }
      if (cfg.compileEngine === 'pdflatex' || cfg.compileEngine === 'latexmk') {
        parse._writeState.compileEngine = cfg.compileEngine;
      }
      if (cfg.codeTheme) parse._writeState.codeTheme = cfg.codeTheme;
    }
  } catch(e) {}

  // 若无持久化主编译文件，自动检测默认：论文.tex → main.tex → 第一个 .tex（与任务执行界面一致）
  if (!parse._writeState.mainTexFile) {
    try {
      var fr = await window.electronAPI.writeGetFileTree(p.path);
      var texCands = [];
      var flatTex = function(node) {
        if (!node) return;
        if (node.type === 'directory') { (node.children || []).forEach(flatTex); }
        else if (/\.tex$/i.test(node.name)) texCands.push(node);
      };
      if (fr && fr.success && fr.tree) flatTex(fr.tree);
      if (texCands.length) {
        var defMain = texCands.find(function(x) { return x.name === '论文.tex'; })
          || texCands.find(function(x) { return x.name === 'main.tex'; })
          || texCands[0];
        if (defMain) parse._writeState.mainTexFile = defMain.path;
      }
    } catch(e) {}
  }

  // 记忆恢复：优先恢复上次打开的标签页；否则默认打开主编译文件（论文.tex）
  parse._writeState.openFiles = [];
  // cfg 可能未定义：项目无 .parse-write.json 时走默认打开主文件分支，避免 TypeError 中断初始化
  if (cfg && cfg.openFiles && cfg.openFiles.length && cfg.activeFile && !parse._writeIsPdf(cfg.activeFile)) {
    var seen = {};
    cfg.openFiles.forEach(function(fp) {
      if (parse._writeIsPdf(fp)) return;
      // 只恢复属于当前项目的标签页：先转绝对路径（兼容新格式相对路径 + 旧格式绝对路径残留），丢弃跨任务/跨设备路径
      var fpAbs = parse._writeToAbsPath(fp, p.path);
      if (!fpAbs) return;
      var nk = parse._writeNormPath(fpAbs);
      if (seen[nk]) return; seen[nk] = true;
      var nm = (fpAbs.split(/[\\/]/).pop()) || '文件';
      parse._writeState.openFiles.push({ path: fpAbs, name: nm });
    });
    if (parse._writeState.openFiles.length) {
      // 修复启动恢复错位：activeFilePath 必须指向实际打开的标签页（act.path），
      //   不能直接取 cfg.activeFile——若它已被过滤/剔除，会造成「编辑器显示A、编译指向B」。
      var actAbs = parse._writeToAbsPath(cfg.activeFile, p.path);
      var act = parse._writeState.openFiles.find(function(f) { return parse._writeNormPath(f.path) === parse._writeNormPath(actAbs); }) || parse._writeState.openFiles[0];
      if (act) {
        parse._writeState.activeFilePath = act.path;
        parse._writeState.activeFileName = act.name;
        parse._writeRenderTabs();
        parse._writeLoadFileContent(act.path);
      }
    }
  } else {
    var mainTex = parse._writeState.mainTexFile || (p.texFile ? p.path + '/' + p.texFile : null);
    if (mainTex) {
      var mn = mainTex.split(/[\\/]/).pop();
      parse._writeOpenFile(mainTex, mn);
    }
  }

  // 自动加载项目已有 PDF（无需先编译）：找主编译文件对应 PDF / 「论文/」目录 PDF / 项目内任意 PDF
  try {
    var pdfFile = await parse._writeFindMainPdf(p);
    if (pdfFile) {
      parse._writePdfState._pdfPath = pdfFile.path;
      parse._writePdfRenderSingle(pdfFile.path);
    } else {
      // 当前项目无有效论文 PDF：清空预览，避免残留其他任务的 PDF
      parse._writePdfState._pdfPath = null;
      var pdfPane = document.getElementById('writePreviewPane');
      if (pdfPane) { pdfPane.innerHTML = ''; parse._writePdfUpdateUI(); }
    }
  } catch(e) {}

  // 侧栏：刷新文件浏览器 + 大纲
  try { await parse._writeRenderFileBrowser(); } catch(e) {}
  try { parse._writeRenderOutlineTree(); } catch(e) {}
  try { await parse._writeRenderCtxBar(); } catch(e) {}
};

parse._writeNewProject = async function() {
  var name = prompt('请输入项目名称：'); if (!name || !name.trim()) return;
  try {
    var r = await window.electronAPI.writeCreateProject(name.trim());
    if (r && r.success) { parse._showToast('项目已创建'); await parse._writeLoadProjects(); document.getElementById('writeProjectMenu').style.display = 'none'; parse._writeOpenProject(r.name); }
    else parse._showToast((r && r.error) || '创建失败');
  } catch(e) { parse._showToast('创建失败: ' + e.message); }
};

parse._writeUploadZip = async function() {
  var name = prompt('请输入项目名称：'); if (!name || !name.trim()) return;
  try {
    var r = await window.electronAPI.writeUnzipProject(name.trim());
    if (r && r.success) { parse._showToast('项目导入成功'); await parse._writeLoadProjects(); document.getElementById('writeProjectMenu').style.display = 'none'; parse._writeOpenProject(r.name); }
    else if (r && r.error !== '已取消') parse._showToast((r && r.error) || '导入失败');
  } catch(e) { parse._showToast('导入失败: ' + e.message); }
};

// ═══════════════════════ 设定编译主文件 ═══════════════════════
parse._writeSetMainTex = async function(texPath) {
  parse._writeState.mainTexFile = texPath || null;
  var project = parse._writeState.activeProject;
  var label = document.getElementById('writeMainTexLabel');

  if (texPath) {
    // 提取相对路径用于显示
    var relPath = texPath;
    if (project && texPath.startsWith(project.path)) {
      relPath = texPath.substring(project.path.length).replace(/^[\/\\]/, '');
    }
    if (label) { label.textContent = '入口: ' + relPath; label.style.display = ''; }
    parse._showToast('已设定编译主文件: ' + relPath);
  } else {
    if (label) label.style.display = 'none';
    parse._showToast('已取消编译主文件设定');
  }

  // 持久化到项目目录的 .parse-write.json（保留引擎配置）
  if (project) {
    try {
      var cfgPath = project.path + '/.parse-write.json';
      var cfgR = await window.electronAPI.readFileContent(cfgPath);
      var cfg = {};
      if (cfgR && cfgR.text) { try { cfg = JSON.parse(cfgR.text); } catch(e) {} }
      cfg.mainTexFile = parse._writeToRelPath(texPath, project.path);
      cfg.compileEngine = parse._writeState.compileEngine || 'xelatex';
      cfg.updatedAt = Date.now();
      await window.electronAPI.writeFileContent(cfgPath, JSON.stringify(cfg, null, 2));
    } catch(e) {}
  }
};

// ═══════════════════════ 编辑器标题栏 ═══════════════════════
// 标题栏渲染（标签栏）；顶部任务按钮本身保持不变
parse._writeUpdateCardTitle = function() {
  parse._writeRenderTabs();
};

// ═══════════════════════ 编译设置菜单 ═══════════════════════
parse._writeToggleCompileSettings = function() {
  var menu = document.getElementById('writeCompileSettingsMenu');
  var btn = document.getElementById('writeSettingsBtn');
  document.getElementById('writeProjectMenu').style.display = 'none';
  document.getElementById('writeOutlineMenu').style.display = 'none';
  if (!menu || !btn) return;
  if (menu.style.display === 'block') { menu.style.display = 'none'; return; }
  var r = btn.getBoundingClientRect(), pr = document.getElementById('writePanel').getBoundingClientRect();
  // 设置按钮已移到底部编译栏：下方空间不足时下拉向上展开，避免被窗口底部截断
  var menuH = 320;
  var top = (r.bottom - pr.top) + 8;
  if ((window.innerHeight - r.bottom - 8) < menuH && (r.top - pr.top) > menuH) {
    top = (r.top - pr.top) - menuH - 8;
  }
  if (top < 8) top = 8;
  menu.style.left = (r.left - pr.left) + 'px';
  menu.style.top = top + 'px';
  menu.style.display = 'block';
  parse._writeRenderCompileSettings();
};

// 渲染设置菜单：主编译文件列表 + 编译引擎（选中状态放最右，绿色对勾气泡 / 主编徽章）
// 渲染设置菜单：主编译文件 + 编译引擎（选中状态用绿色对勾气泡，与结构菜单一致）
parse._writeRenderCompileSettings = async function() {
  var p = parse._writeState.activeProject;
  var mainList = document.getElementById('writeSettingsMainList');
  var engineList = document.getElementById('writeSettingsEngineList');
  if (!mainList || !engineList) return;

  // 主编译文件
  if (!p) {
    mainList.innerHTML = '<div class="write-dropdown-empty">请先选择任务</div>';
  } else {
    mainList.innerHTML = '<div class="write-dropdown-empty">加载中...</div>';
    try {
      var r = await window.electronAPI.writeGetFileTree(p.path);
      var texList = [];
      var flatten = function(node) {
        if (!node) return;
        if (node.type === 'directory') { (node.children || []).forEach(flatten); }
        else if (/\.tex$/i.test(node.name)) texList.push(node);
      };
      if (r && r.success && r.tree) flatten(r.tree);
      texList.sort(function(a, b) { return naturalCompare(a.name, b.name); });
      mainList.innerHTML = '';
      if (!texList.length) { mainList.innerHTML = '<div class="write-dropdown-empty">项目内暂无 .tex 文件</div>'; return; }
      texList.forEach(function(n) {
        var isMain = parse._writeState.mainTexFile === n.path;
        var row = document.createElement('div');
        row.className = 'write-dropdown-file' + (isMain ? ' write-main-tex' : '');
        row.style.cssText = 'cursor:pointer;padding:6px 10px';
        var nameSpan = document.createElement('span');
        nameSpan.style.fontSize = '11px';
        nameSpan.textContent = n.name;
        row.appendChild(nameSpan);
        if (isMain) row.appendChild(parse._writeStatusBubble());
        // 闭包传真实路径，避免 onclick 字符串里反斜杠被吃掉
        row.onclick = function() { parse._writePickMainTex(isMain ? null : n.path); };
        mainList.appendChild(row);
      });
    } catch(e) { mainList.innerHTML = '<div class="write-dropdown-empty">读取失败</div>'; }
  }

  // 编译引擎
  var engines = [
    { key: 'xelatex', label: 'XeLaTeX' },
    { key: 'pdflatex', label: 'pdfLaTeX' },
    { key: 'latexmk', label: 'latexmk' }
  ];
  var cur = parse._writeState.compileEngine || 'xelatex';
  engineList.innerHTML = '';
  engines.forEach(function(en) {
    var sel = cur === en.key;
    var row = document.createElement('div');
    row.className = 'write-dropdown-file' + (sel ? ' write-main-tex' : '');
    row.style.cssText = 'cursor:pointer;padding:6px 10px';
    var labelSpan = document.createElement('span');
    labelSpan.style.fontSize = '11px';
    labelSpan.textContent = en.label;
    row.appendChild(labelSpan);
    if (sel) row.appendChild(parse._writeStatusBubble());
    row.onclick = function() { parse._writeSetCompileEngine(en.key); };
    engineList.appendChild(row);
  });

  // 代码配色主题
  var frameEl = document.getElementById('writeSettingsCodeFrameList');
  if (frameEl) {
    var frames = [
      { key: 'color',   label: '彩色标准' },
      { key: 'mono',    label: '黑白简洁' },
      { key: 'large',   label: '大字号易读' },
      { key: 'serif',   label: '论文衬线体' },
      { key: 'compact', label: '紧凑小字' },
      { key: 'minimal', label: '极简无框' },
      { key: 'shadow',  label: '阴影装饰框' },
      { key: 'dark',    label: '夜间暗色' },
      { key: 'noline',  label: '无行号清爽' }
    ];
    var curF = parse._writeState.codeTheme || 'color';
    frameEl.innerHTML = '';
    frames.forEach(function(fr) {
      var fsel = curF === fr.key;
      var frow = document.createElement('div');
      frow.className = 'write-dropdown-file' + (fsel ? ' write-main-tex' : '');
      frow.style.cssText = 'cursor:pointer;padding:6px 10px';
      var fspan = document.createElement('span');
      fspan.style.fontSize = '11px';
      fspan.textContent = fr.label;
      frow.appendChild(fspan);
      if (fsel) frow.appendChild(parse._writeStatusBubble());
      frow.onclick = function() { parse._writeSetCodeTheme(fr.key); };
      frameEl.appendChild(frow);
    });
  }
};

// 代码主题 → lstinputlisting 展示配置（字体族/字号/边框/行号/背景/配色 全维度区分，不只是颜色）
parse._writeThemeOptsFor = function(theme) {
  var T = {
    color:   { bs: '\\small\\ttfamily',            kw: '\\color{NavyBlue}',       co: '\\color{codegreen}',     st: '\\color{PineGreen}', fr: 'single',    nums: 'left', bg: '' },
    mono:    { bs: '\\small\\ttfamily',            kw: '\\color{black}\\bfseries',co: '\\color{black}\\itshape',st: '\\color{black}',      fr: 'single',    nums: 'left', bg: '' },
    large:   { bs: '\\normalsize\\ttfamily',       kw: '\\color{NavyBlue}',       co: '\\color{codegreen}',     st: '\\color{PineGreen}', fr: 'single',    nums: 'left', bg: '' },
    serif:   { bs: '\\small\\rmfamily',            kw: '\\color{black!80}\\bfseries', co: '\\color{gray!70}\\itshape', st: '\\color{black!70}', fr: 'single', nums: 'left', bg: '' },
    compact: { bs: '\\footnotesize\\ttfamily',     kw: '\\color{NavyBlue}',       co: '\\color{codegreen}',     st: '\\color{PineGreen}', fr: 'single',    nums: 'left', bg: '' },
    minimal: { bs: '\\footnotesize\\sffamily',     kw: '\\color{gray}\\bfseries', co: '\\color{gray}',         st: '\\color{gray}',      fr: 'none',      nums: 'none', bg: '' },
    shadow:  { bs: '\\small\\ttfamily',            kw: '\\color{NavyBlue}',       co: '\\color{codegreen}',     st: '\\color{PineGreen}', fr: 'shadowbox', nums: 'left', bg: '' },
    dark:    { bs: '\\small\\ttfamily',            kw: '\\color{cyan!80!white}',  co: '\\color{gray}',          st: '\\color{orange!80!white}', fr: 'single', nums: 'left', bg: 'black!90' },
    noline:  { bs: '\\small\\ttfamily',            kw: '\\color{NavyBlue}',       co: '\\color{codegreen}',     st: '\\color{PineGreen}', fr: 'single',    nums: 'none', bg: '' }
  };
  var t = T[theme] || T.color;
  var opts = [];
  opts.push('numbers=' + t.nums);
  opts.push('frame=' + t.fr);
  if (t.bg) opts.push('backgroundcolor=\\color{' + t.bg + '}');
  opts.push('basicstyle=' + t.bs);
  opts.push('keywordstyle=' + t.kw);
  opts.push('commentstyle=' + t.co);
  opts.push('stringstyle=' + t.st);
  return opts.join(',');
};

// 重写单个 \lstinputlisting[...]{...}，套用当前代码主题（保留 title / language / 引用路径）
parse._writeBuildListingReplacement = function(full) {
  var mm = /^\\lstinputlisting\[([\s\S]*?)\]\{([^}]*)\}$/.exec(full);
  if (!mm) return full;
  var opts = mm[1], path = mm[2];
  var theme = parse._writeState.codeTheme || 'color';
  var themeOpts = parse._writeThemeOptsFor(theme);
  var tm = /\btitle=\{([^}]*)\}/.exec(opts), title = tm ? tm[1] : '';
  var lm = /\blanguage=([A-Za-z0-9_]+)/.exec(opts), lang = lm ? lm[1] : '';
  var n = 'captionpos=t';
  if (title) n += ',title={' + title + '}';
  if (themeOpts) n += ',' + themeOpts;
  if (lang && theme !== 'mono') n += ',language=' + lang;
  return '\\lstinputlisting[' + n + ']{' + path + '}';
};

// 切换代码引用框风格并持久化；切换后立即把当前文档里已插入的 \lstinputlisting 重刷为新配色
parse._writeSetCodeTheme = async function(style) {
  parse._writeState.codeTheme = style || 'color';
  var ed = parse._writeState.editor;
  if (ed) {
    var cur = ed.getValue() || '';
    var re = /\\lstinputlisting\[([\s\S]*?)\]\{([^}]*)\}/g;
    var edits = [], m;
    while ((m = re.exec(cur)) !== null) {
      var repl = parse._writeBuildListingReplacement(m[0]);
      if (repl !== m[0]) edits.push({ from: m.index, to: m.index + m[0].length, text: repl });
    }
    if (edits.length) {
      ed.operation(function() {
        for (var i = edits.length - 1; i >= 0; i--) {
          var e = edits[i];
          ed.replaceRange(e.text, ed.posFromIndex(e.from), ed.posFromIndex(e.to));
        }
      });
    }
  }
  var project = parse._writeState.activeProject;
  if (project) {
    try {
      var cfgPath = project.path + '/.parse-write.json';
      var cfgR = await window.electronAPI.readFileContent(cfgPath);
      var cfg = {};
      if (cfgR && cfgR.text) { try { cfg = JSON.parse(cfgR.text); } catch(e) {} }
      cfg.mainTexFile = parse._writeToRelPath(parse._writeState.mainTexFile, project.path);
      cfg.compileEngine = parse._writeState.compileEngine || 'xelatex';
      cfg.codeTheme = parse._writeState.codeTheme;
      cfg.updatedAt = Date.now();
      await window.electronAPI.writeFileContent(cfgPath, JSON.stringify(cfg, null, 2));
    } catch(e) {}
  }
  parse._writeRenderCompileSettings();
  parse._showToast('代码主题: ' + (parse._writeState.codeTheme || 'color'));
};;

// 在设置菜单里选主编译文件
parse._writePickMainTex = function(texPath) {
  var isMain = parse._writeState.mainTexFile === texPath;
  parse._writeSetMainTex(isMain ? null : texPath);
  parse._writeRenderCompileSettings();
};

// 切换编译引擎并持久化
parse._writeSetCompileEngine = async function(engine) {
  parse._writeState.compileEngine = (engine === 'pdflatex' || engine === 'latexmk') ? engine : 'xelatex';
  var project = parse._writeState.activeProject;
  if (project) {
    try {
      var cfgPath = project.path + '/.parse-write.json';
      var cfgR = await window.electronAPI.readFileContent(cfgPath);
      var cfg = {};
      if (cfgR && cfgR.text) { try { cfg = JSON.parse(cfgR.text); } catch(e) {} }
      cfg.mainTexFile = parse._writeToRelPath(parse._writeState.mainTexFile, project.path);
      cfg.compileEngine = parse._writeState.compileEngine;
      cfg.updatedAt = Date.now();
      await window.electronAPI.writeFileContent(cfgPath, JSON.stringify(cfg, null, 2));
    } catch(e) {}
  }
  parse._writeRenderCompileSettings();
  parse._showToast('编译引擎: ' + parse._writeState.compileEngine);
};

// ═══════════════════════ 从任务同步 ═══════════════════════
parse._writeSyncFromTask = async function() {
  try {
    var r = await window.electronAPI.scanWorkspaceProjects();
    if (!r || !r.success || !r.projects || !r.projects.length) { parse._showToast('暂无任务工作区可同步'); return; }
    var projects = r.projects;
    var menu = document.getElementById('writeProjectMenuList');
    menu.innerHTML = '<div class="write-dropdown-section-title">选择要同步的任务工作区</div>';
    for (var i = 0; i < projects.length; i++) {
      (function(proj) {
        var row = document.createElement('div'); row.className = 'write-dropdown-item write-sync-item';
        row.innerHTML = '<span>' + escHtml(proj.projectName || proj.workspaceName || '未命名') + '</span><span style="font-size:10px;color:#a1a1aa">' + (proj.status || '') + '</span>';
        row.onclick = async function() {
          parse._showToast('正在同步...');
          try {
            var syncR = await window.electronAPI.writeSyncFromTask(proj.projectPath || proj.workspacePath, proj.projectName || proj.workspaceName);
            if (syncR && syncR.success) { parse._showToast('同步完成: ' + syncR.name); await parse._writeLoadProjects(); document.getElementById('writeProjectMenu').style.display = 'none'; parse._writeOpenProject(syncR.name); }
            else parse._showToast((syncR && syncR.error) || '同步失败');
          } catch(e) { parse._showToast('同步失败: ' + e.message); }
        };
        menu.appendChild(row);
      })(projects[i]);
    }
  } catch(e) { parse._showToast('加载任务列表失败'); }
};

// ═══════════════════════ 编辑器 ═══════════════════════
parse._writeOpenFile = async function(filePath, fileName) {
  if (parse._writeIsPdf(filePath)) return;
  await parse._writeFlushDirtyFiles();
  var st = parse._writeState;
  var name = fileName || (filePath.split(/[\\/]/).pop() || '文件');
  var np = parse._writeNormPath(filePath);
  if (!st.openFiles.some(function(f) { return parse._writeNormPath(f.path) === np; })) {
    st.openFiles.push({ path: filePath, name: name });
  }
  st.activeFilePath = filePath;
  st.activeFileName = name;
  parse._writeRenderTabs();
  parse._writePersistTabs();
  parse._writeLoadFileContent(filePath);
};

// 读取文件内容到编辑器（不改变标签页）
parse._writeLoadFileContent = async function(filePath) {
  try {
    var r = await window.electronAPI.readFileContent(filePath);
    var content = (r && r.text !== undefined) ? r.text : (typeof r === 'string' ? r : '');
    parse._writeState._lastDiskVersion = content;   // 记录已读取的磁盘版本，供协作冲突比对
    parse._writeClearDirty(filePath);                // 刚加载即与磁盘一致，清除脏标记
    parse._writeInitEditor(content);
  } catch(e) { parse._writeInitEditor(''); parse._writeState._lastDiskVersion = ''; }
  // 打开/切换文件 → 广播"我正在查看/编辑此文件"
  try { parse._writeNotifyCollabView(filePath); } catch(e) {}
  // 切换文件后刷新侧栏大纲（章节结构随当前文件变化）
  try { parse._writeRenderOutlineTree(); } catch(e) {}
  // 同步侧栏文件区高亮当前编辑文件
  try { parse._writeMarkActiveFile(); } catch(e) {}
  // 同步大纲高亮当前编辑文件对应的章节
  try { parse._writeMarkActiveOutline(); } catch(e) {}
};

// 切换到指定标签页
parse._writeSwitchFile = async function(filePath) {
  var np = parse._writeNormPath(filePath);
  var f = parse._writeState.openFiles.find(function(x) { return parse._writeNormPath(x.path) === np; });
  if (!f) return;
  await parse._writeFlushDirtyFiles();
  parse._writeState.activeFilePath = f.path;
  parse._writeState.activeFileName = f.name;
  parse._writeRenderTabs();
  parse._writePersistTabs();
  parse._writeLoadFileContent(f.path);
};

// 关闭标签页；全部关闭 → 退出到无文件状态
parse._writeCloseTab = async function(filePath) {
  var st = parse._writeState;
  var np = parse._writeNormPath(filePath);
  var idx = st.openFiles.findIndex(function(f) { return parse._writeNormPath(f.path) === np; });
  if (idx < 0) return;
  var wasActive = parse._writeNormPath(st.activeFilePath) === np;
  st.openFiles.splice(idx, 1);
  if (wasActive) {
    if (st.openFiles.length) {
      var next = st.openFiles[Math.min(idx, st.openFiles.length - 1)];
      await parse._writeSwitchFile(next.path);
    } else {
      // 所有标签关闭 → 任务也退出，回到「编辑器」初始状态，并清空该任务的记忆标签页。
      //   无论单人还是协作模式，关闭最后一个卡片都直接退出写作/编辑模式；协作模式下同时退出房间。
      var wasCollab = parse._collabState && parse._collabState.active;
      var oldProject = st.activeProject;
      st.activeFilePath = null;
      st.activeFileName = null;
      st.activeProject = null;
      parse._writeUpdateTaskBtn();
      var pjBtn = document.getElementById('writeTopProjectName');
      if (pjBtn) pjBtn.textContent = '任务';
      parse._writeClearEditor();
      // 退出任务后清空侧栏文件区与大纲区
      try { parse._writeRenderFileBrowser(); } catch(e) {}
      try { parse._writeRenderOutlineTree(); } catch(e) {}
      // 协作模式下关闭全部卡片 → 同时退出协作房间
      if (wasCollab) {
        try { if (parse._collabLeave) await parse._collabLeave(); } catch(e) {}
      }
      // 单人模式退出时清空记忆标签页；协作模式不落盘（避免成员误写主机配置）
      if (oldProject && !wasCollab) {
        try {
          var cfgPath = oldProject.path + '/.parse-write.json';
          var cfgR = await window.electronAPI.readFileContent(cfgPath);
          var cfg = {};
          if (cfgR && cfgR.text) { try { cfg = JSON.parse(cfgR.text); } catch(e) {} }
          cfg.openFiles = [];
          cfg.activeFile = '';
          cfg.updatedAt = Date.now();
          await window.electronAPI.writeFileContent(cfgPath, JSON.stringify(cfg, null, 2));
        } catch(e) {}
      }
    }
  } else {
    parse._writeRenderTabs();
  }
  parse._writePersistTabs();
};

// 渲染标签栏：任务名（纯文字，≤5字静态/＞5字滚动）+ 文件标签页
parse._writeRenderTabs = function() {
  var bar = document.getElementById('writeTabs');
  if (!bar) return;
  var st = parse._writeState;
  var p = st.activeProject;
  // 无任务时隐藏任务名（不再显示「编辑器」占位文字）；有任务时显示任务名
  var tn = document.getElementById('writeHeaderTaskName');
  if (tn) {
    if (!p) { tn.style.display = 'none'; }
    else {
      tn.style.display = '';
      tn.className = 'write-header-taskname' + (p.name.length > 5 ? ' scroll' : '');
      tn.innerHTML = '<span class="write-header-taskname-inner">' + escHtml(p.name) + '</span>';
    }
  }
  // 无任务时隐藏任务卡片栏（此时只有工具栏充当标题栏）；有任务时显示任务卡片
  var taskbar = document.getElementById('writeEditorTaskbar');
  if (taskbar) taskbar.style.display = p ? '' : 'none';
  var ecard = document.getElementById('writeEditorCard');
  if (ecard) ecard.classList.toggle('no-task', !p);
  // 文件标签页
  // 防残留：按规范化路径去重渲染，即使 openFiles 因历史/协作混入重复项，
  //   也保证同一文件只出现一张卡片（首次出现的为准），避免「两个同名卡片」。
  var html = '';
  var seenNk = {};
  st.openFiles.forEach(function(f) {
    if (parse._writeIsPdf(f.name)) return;
    var fk = parse._writeNormPath(f.path);
    if (seenNk[fk]) return;
    seenNk[fk] = true;
    var active = fk === parse._writeNormPath(st.activeFilePath);
    html += '<span class="write-tab' + (active ? ' active' : '') + '" data-path="' + escAttr(f.path) + '" draggable="true" title="拖动可排序">' +
      '<span class="write-tab-ic">' + parse._writeFileIcon(f.name) + '</span>' +
      '<span class="write-tab-name">' + escHtml(f.name) + '</span>' +
      '<button class="write-tab-close" title="关闭">×</button>' +
      '</span>';
  });
  bar.innerHTML = html;
  // 标签栏边缘渐隐（溢出时）：挂滚动监听（只一次）+ 渲染后重算
  if (!bar.__parseFadeBound) {
    bar.__parseFadeBound = true;
    bar.addEventListener('scroll', function() { parse._applyTabBarFade(bar); });
  }
  if (parse._applyTabBarFade) setTimeout(function() { parse._applyTabBarFade(bar); }, 0);
  parse._writeRenderCtxBar();
};

// 任务上下文条（UI3）：任务名 · 状态徽章（运行中/空闲）· 编辑进度 · 打开任务目录
parse._writeRenderCtxBar = async function() {
  var guide = document.getElementById('writeCtxGuide');
  var info = document.getElementById('writeCtxInfo');
  var create = document.getElementById('writeCtxCreate');
  if (!guide || !info) return;
  var p = parse._writeState.activeProject;
  if (!p) {
    guide.style.display = '';
    if (create) create.style.display = '';
    info.style.display = 'none';
    return;
  }
  guide.style.display = 'none';
  if (create) create.style.display = 'none';
  info.style.display = '';
  var nameEl = document.getElementById('writeCtxName');
  if (nameEl) { nameEl.textContent = p.name; nameEl.title = p.name + ' · ' + (p.path || ''); }
  // 运行状态：全局求解状态或主进程任务状态任一为运行即「运行中」
  var running = false;
  try {
    var st = parse.STATE || {};
    if (st.runStatus === 'running') running = true;
    var s = await window.electronAPI.getTaskState();
    if (s && s.isRunning) running = true;
  } catch (e) {}
  var badge = document.getElementById('writeCtxBadge');
  if (badge) {
    badge.className = 'write-ctx-badge' + (running ? ' running' : '');
    var em = badge.querySelector('em');
    if (em) em.textContent = running ? '运行中' : '空闲';
  }
  // 编辑进度：未保存更改优先，其次已打开文件数
  var prog = document.getElementById('writeCtxProgress');
  if (prog) {
    var dirtyN = 0;
    if (parse._writeState._dirtyFiles) dirtyN = Object.keys(parse._writeState._dirtyFiles).length;
    var openN = (parse._writeState.openFiles || []).length;
    prog.textContent = dirtyN > 0 ? (dirtyN + ' 个未保存更改') : (openN > 0 ? ('已打开 ' + openN + ' 个文件') : '未打开文件');
  }
};

parse._writeCtxOpenDir = function() {
  var p = parse._writeState.activeProject;
  if (!p || !p.path) { if (parse._showToast) parse._showToast('请先选择任务'); return; }
  window.electronAPI.openInFinder(p.path).catch(function() {});
};

// 研讨 / 评审 模式：图标已就位，面板开发中（点击只提示，不切换）
parse._writeModeTodo = function(name) {
  if (parse._showToast) parse._showToast(name + '功能开发中，敬请期待');
};

// 选中任务后，任务按钮文字/背景变色（无任务恢复默认）
parse._writeUpdateTaskBtn = function() {
  var btn = document.getElementById('writeMenuProjectBtn');
  if (!btn) return;
  var has = !!parse._writeState.activeProject;
  btn.style.color = has ? '#4f46e5' : '#52525b';
  btn.style.borderColor = has ? '#c7d2fe' : '#e5e7eb';
  btn.style.background = has ? '#eef2ff' : '#fff';
};

// 持久化标签页（当前任务 .parse-write.json）
parse._writePersistTabs = async function() {
  var project = parse._writeState.activeProject;
  if (!project) return;
  try {
    var cfgPath = project.path + '/.parse-write.json';
    var cfgR = await window.electronAPI.readFileContent(cfgPath);
    var cfg = {};
    if (cfgR && cfgR.text) { try { cfg = JSON.parse(cfgR.text); } catch(e) {} }
    cfg.mainTexFile = parse._writeToRelPath(parse._writeState.mainTexFile, project.path);
    cfg.compileEngine = parse._writeState.compileEngine || 'xelatex';
    cfg.codeTheme = parse._writeState.codeTheme || 'color';
    cfg.openFiles = parse._writeState.openFiles.map(function(f) { return parse._writeToRelPath(f.path, project.path); });
    cfg.activeFile = parse._writeToRelPath(parse._writeState.activeFilePath, project.path);
    cfg.updatedAt = Date.now();
    await window.electronAPI.writeFileContent(cfgPath, JSON.stringify(cfg, null, 2));
  } catch(e) {}
};

parse._writeInitEditor = function(content) {
  var ta = document.getElementById('writeCodeMirror'), ph = document.getElementById('writeEditorPlaceholder');
  if (!ta) return;
  if (parse._writeState.editor) { var w = parse._writeState.editor.getWrapperElement(); if (w && w.parentNode) w.parentNode.removeChild(w); parse._writeState.editor = null; }
  // 防止 textarea 因上次初始化被连带移除后脱离 DOM，导致 CodeMirror 空白：先挂回编辑器面板
  if (!ta.parentNode) {
    var ep = document.getElementById('writeEditorPane');
    if (ep) ep.appendChild(ta);
  }
  if (typeof CodeMirror === 'undefined') {
    // CodeMirror 已懒加载：注入成功后再初始化编辑器（加载失败保持占位提示）
    parse._ensureCodeMirror().then(function() { if (!parse._writeState.editor) parse._writeInitEditor(content); });
    return;
  }
  if (ph) ph.style.display = 'none'; ta.style.display = '';
  parse._writeState.editor = CodeMirror.fromTextArea(ta, {
    mode: 'stex', theme: 'default', lineNumbers: true, matchBrackets: true, autoCloseBrackets: true,
    styleActiveLine: true, lineWrapping: true, indentUnit: 2, tabSize: 2,
    extraKeys: { 'Ctrl-S': function() { parse._writeSaveFile(); }, 'Cmd-S': function() { parse._writeSaveFile(); },
                 'Ctrl-B': function() { parse._writeCompile(); }, 'Cmd-B': function() { parse._writeCompile(); },
                 'Ctrl-T': function(cm) { parse._writeToggleComment(cm); }, 'Cmd-T': function(cm) { parse._writeToggleComment(cm); } },
  });
  parse._writeState.editor.setValue(content || '');
  // 打开文件后清空撤销历史：setValue 默认会记一条"回到空文档"的撤销，导致没编辑过时撤销按钮也亮着。
  //   清空后 historySize() = {undo:0, redo:0} → 上一步/下一步正确禁用，只有真正编辑过才可用。
  parse._writeState.editor.clearHistory();
  parse._writeState.editor.on('change', function() {
    // 远端程序化 setValue（edit-stream / 同步重载）触发的 change：
    //   只读端不应把"收到的他人内容"当作自己的编辑 → 不标记脏、不自动保存、不反向实时流，
    //   否则会把陈旧内容回写权威盘、触发"读取异常"、导致 PDF 内容不跟编辑器一致。
    if (parse._writeState._remoteSetValue) {
      parse._writeState._remoteSetValue = false;
      parse._writeUpdateHistoryBtns();
      if (parse._writeScheduleOutlineRefresh) parse._writeScheduleOutlineRefresh();
      return;
    }
    parse._writeAutoSaveDebounce();
    parse._writeUpdateHistoryBtns();
    // 标记当前文件为脏（未落盘），供编译/切换前统一刷盘
    parse._writeMarkDirty(parse._writeState.activeFilePath, parse._writeGetContent());
    // 大纲随编辑内容实时刷新（防抖 800ms）
    parse._writeScheduleOutlineRefresh();
    // 协作实时流：持锁人编辑时推送内容给其他只读客户端（否则对方看不到改动）
    if (parse._collabOnEditorChange) parse._collabOnEditorChange();
  });
  // 协作远端光标：持锁人移动光标/选区时推送坐标（对方只读端叠加标签）
  parse._writeState.editor.on('cursorActivity', function(cm) {
    if (parse._collabOnCursorActivity) parse._collabOnCursorActivity(cm);
  });
  // 初始化后同步撤销/重做按钮可用态
  parse._writeUpdateHistoryBtns();
  setTimeout(function() { if (parse._writeState.editor) parse._writeState.editor.refresh(); }, 150);
};

// 上一步 / 下一步：更新撤销/重做按钮的可用态（依据 CodeMirror 内置历史）
parse._writeUpdateHistoryBtns = function() {
  var ed = parse._writeState && parse._writeState.editor;
  var u = document.getElementById('writeUndoBtn');
  var r = document.getElementById('writeRedoBtn');
  if (!ed) return;
  try {
    var h = ed.historySize();
    if (u) u.disabled = !(h && h.undo);
    if (r) r.disabled = !(h && h.redo);
  } catch(e) {}
};

// 「上一步」：撤销上一步编辑
parse._writeUndo = function() {
  if (parse._collabBlockedByPreview()) return;
  var ed = parse._writeState && parse._writeState.editor;
  if (ed) {
    ed.undo();
    parse._writeUpdateHistoryBtns();
  } else {
    parse._showToast('请先打开 .tex 文件');
  }
};

// 「下一步」：重做（反悔后前进）
parse._writeRedo = function() {
  if (parse._collabBlockedByPreview()) return;
  var ed = parse._writeState && parse._writeState.editor;
  if (ed) {
    ed.redo();
    parse._writeUpdateHistoryBtns();
  } else {
    parse._showToast('请先打开 .tex 文件');
  }
};

// Ctrl+T 注释/取消注释：选中行（或光标所在行）行首加 %；全是注释则去掉
parse._writeToggleComment = function(cm) {
  if (!cm) return;
  var from = cm.getCursor('from'), to = cm.getCursor('to');
  var first = from.line;
  var last = (from.line === to.line && from.ch === to.ch) ? from.line : to.line;
  var lines = [];
  var allCommented = true;
  for (var i = first; i <= last; i++) {
    var l = cm.getLine(i);
    lines.push(l);
    if (l.indexOf('%') !== 0) allCommented = false;
  }
  cm.operation(function() {
    for (var j = 0; j < lines.length; j++) {
      var ln = first + j;
      if (allCommented) {
        if (lines[j].indexOf('%') === 0) cm.replaceRange('', { line: ln, ch: 0 }, { line: ln, ch: 1 });
      } else {
        cm.replaceRange('%', { line: ln, ch: 0 }, { line: ln, ch: 0 });
      }
    }
  });
};

// 扩展中心：写作界面右上角「扩展」按钮 → 扩展插件面板（各模块均开发中）
parse._WRITE_EXTENSIONS = [
  { icon: '🔬', name: '科研写作', desc: '科研论文写作辅助' },
  { icon: '💾', name: '软著写作', desc: '软件著作权申请材料' },
  { icon: '📜', name: '专利写作', desc: '专利申请文书辅助' },
  { icon: '📚', name: '文献综述', desc: '文献调研与综述生成' },
  { icon: '💬', name: '摘要润色', desc: '摘要 / 结论润色改写' },
  { icon: '📖', name: '参考文献', desc: 'GB/T 7714 格式化' },
  { icon: '📊', name: '数据报告', desc: '数据可视化分析报告' },
  { icon: '🧪', name: '实验设计', desc: '实验方案与步骤设计' },
  { icon: '📄', name: '结题报告', desc: '项目结题报告生成' },
  { icon: '📋', name: '商业计划书', desc: 'BP 大纲与内容生成' },
  { icon: '🎓', name: '教学课件', desc: '课件大纲与内容生成' },
  { icon: '🔤', name: '代码注释', desc: '代码注释与文档生成' }
];


parse._writeClearEditor = function() {
  if (parse._writeState.editor) { var w = parse._writeState.editor.getWrapperElement(); if (w && w.parentNode) w.parentNode.removeChild(w); parse._writeState.editor = null; }
  var ta = document.getElementById('writeCodeMirror'); if (ta) ta.style.display = 'none';
  var ph = document.getElementById('writeEditorPlaceholder'); if (ph) ph.style.display = '';
  parse._writeShowPdfPlaceholder();
  document.getElementById('writeCompileBarLog').textContent = '暂无编译记录';
  document.getElementById('writeCompileBarTime').textContent = '';
  parse._writeSetCompileStatus('就绪', '');
  if (parse._writeUpdateAiFixBtnState) parse._writeUpdateAiFixBtnState();
  parse._writeState.openFiles = [];
  parse._writeState.activeFilePath = null;
  parse._writeState.activeFileName = null;
  parse._writeRenderTabs();
};

// PDF 预览空状态
parse._writeShowPdfPlaceholder = function() {
  var pane = document.getElementById('writePreviewPane');
  if (!pane) return;
  parse._writePdfState._pdfPath = null;
  pane.innerHTML = '<div class="write-preview-placeholder" id="writePreviewPlaceholder"><svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="#d4d4d8" stroke-width="1"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg><p>编译后 PDF 将在此显示</p></div>';
};

// 终止编译
parse._writeStopCompile = async function() {
  parse._writeState.compileBusy = false;
  parse._writeSetCompileBtn(false);
  parse._writeSetCompileStatus('已终止', 'cmp-stop');
  parse._writeAppendLog('编译已被用户终止');
};

parse._writeGetContent = function() { return parse._writeState.editor ? parse._writeState.editor.getValue() : ''; };
// 脏文件追踪：记录"已修改但尚未落盘"的文件内容，编译/切换前统一刷盘，避免只激活文件被保存、其余改动丢失
parse._writeMarkDirty = function(filePath, content) {
  if (!filePath) return;
  if (!parse._writeState._dirtyFiles) parse._writeState._dirtyFiles = {};
  parse._writeState._dirtyFiles[parse._writeNormPath(filePath)] = content;
};
parse._writeClearDirty = function(filePath) {
  if (!filePath) return;
  if (!parse._writeState._dirtyFiles) parse._writeState._dirtyFiles = {};
  delete parse._writeState._dirtyFiles[parse._writeNormPath(filePath)];
};
parse._writeIsDirty = function(filePath) {
  if (!filePath || !parse._writeState._dirtyFiles) return false;
  return Object.prototype.hasOwnProperty.call(parse._writeState._dirtyFiles, parse._writeNormPath(filePath));
};
// 把所有脏文件写入磁盘（活动文件以编辑器实时内容为准，其余用缓存内容），供编译/切换前调用
parse._writeFlushDirtyFiles = async function() {
  var st = parse._writeState;
  if (!st._dirtyFiles) st._dirtyFiles = {};
  var dirty = st._dirtyFiles;
  // 活动文件仅在确有“未落盘改动”（编辑器内容 ≠ 已读磁盘版本）时才以实时内容为准刷盘，
  // 避免只读端把“收到的他人内容”当作本地改动回写权威盘（否则会覆盖他在端新写入的内容 → PDF 陈旧）。
  if (st.activeFilePath) {
    var anp = parse._writeNormPath(st.activeFilePath);
    var nf = parse._writeNormText || function (x) { return x; };
    var cur = (parse._writeGetContent ? parse._writeGetContent() : '') || '';
    if (st._lastDiskVersion == null || nf(cur) !== nf(st._lastDiskVersion)) {
      dirty[anp] = cur;
    }
  }
  var keys = Object.keys(dirty);
  for (var i = 0; i < keys.length; i++) {
    var np = keys[i];
    var content = dirty[np];
    if (content == null) continue;
    // 规范化路径 → 真实路径（openFiles 存的是真实路径）
    var realPath = np;
    var openItem = st.openFiles.find(function(f) { return parse._writeNormPath(f.path) === np; });
    if (openItem) realPath = openItem.path;
    try {
      var r = await parse._writePersistContent(realPath, content);
      if (r && r.success !== false) {
        delete dirty[np];
        if (parse._writeNormPath(st.activeFilePath) === np) st._lastDiskVersion = content;
      } else if (r && r.success === false) {
        console.warn('[parse] 编译前保存失败:', realPath, r.error);
      }
    } catch(e) { console.warn('[parse] 编译前保存异常:', realPath, e); }
  }
};
// 协作感知持久化：协作激活且属于协作项目 → 走 collabWriteFile(主/被端) 以广播 file-updated；否则本地写
parse._writePersistContent = function(filePath, content) {
  var cs = parse._collabState;
  if (cs && cs.active && parse._writeState.activeProject && parse._collabInPath(filePath)) {
    // 只读预览方禁止写入（与顶部徽标同源判定），防止覆盖他人正在编辑的内容
    if (parse._collabIsReadonly && parse._collabIsReadonly(filePath)) {
      return Promise.resolve({ success: false, error: '该文件处于只读预览，不可保存' });
    }
    // 协作中：通过 collab-* IPC 写权威盘并广播 file-updated，对方收到后自动重载
    return window.electronAPI.collabWriteFile(filePath, content, false);
  }
  return window.electronAPI.writeFileContent(filePath, content);
};
// 打开/切换文件时，把"我当前正在查看/编辑的文件"广播给其他成员（区分 编辑/查看 的实时同步）
parse._writeNotifyCollabView = function(filePath) {
  var cs = parse._collabState;
  if (!cs || !cs.active || !filePath || !parse._collabInPath(filePath)) return;
  try { window.electronAPI.collabSendView(filePath); } catch (_) {}
};
// 自动保存：编辑后 20 秒未点编译则自动保存一次
parse._writeAutoSaveDebounce = function() {
  if (parse._writeState._saveTimer) clearTimeout(parse._writeState._saveTimer);
  parse._writeState._saveTimer = setTimeout(function() { parse._writeAutoSave(true); }, 20000);
};
// 保存到磁盘：检查写结果，失败时提示（方便发现路径/权限问题）
parse._writeAutoSave = async function(immediate) {
  if (immediate && parse._writeState._saveTimer) { clearTimeout(parse._writeState._saveTimer); parse._writeState._saveTimer = null; }
  if (!immediate) return;
  var fp = parse._writeState.activeFilePath;
  if (!fp) return;
  var content = parse._writeGetContent();
  try {
    var r = await parse._writePersistContent(fp, content);
    // 记下已落盘版本，供协作冲突比对
    if (r && r.success !== false) { parse._writeState._lastDiskVersion = content; parse._writeClearDirty(fp); }
    if (r && r.success === false) { console.warn('[parse] 自动保存失败:', r.error); }
  } catch(e) { console.warn('[parse] 自动保存异常:', e); }
};
// 手动保存：图标短暂变成绿色对勾（动画反馈），随后恢复
parse._writeSaveFile = async function() {
  if (!parse._writeState.activeFilePath) { parse._showToast('请先打开文件'); return; }
  // 协作中该文件对"我"只读 → 不可保存（与编辑器只读徽标同源判定）
  if (parse._collabIsReadonly && parse._collabIsReadonly(parse._writeState.activeFilePath)) {
    parse._showToast('该文件正被他人编辑，只读不可保存');
    return;
  }
  var btn = document.querySelector('.write-btn-save');
  var orig = btn ? btn.innerHTML : '';
  if (btn) {
    btn.style.color = '#16a34a';
    btn.innerHTML = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>';
  }
  var fp = parse._writeState.activeFilePath;
  var content = parse._writeGetContent();
  try {
    var r = await parse._writePersistContent(fp, content);
    // 记下已落盘版本，供协作冲突比对
    if (r && r.success !== false) { parse._writeState._lastDiskVersion = content; parse._writeClearDirty(fp); }
    if (r && r.success === false) { parse._showToast('保存失败: ' + (r.error || '未知')); }
    else parse._showToast('已保存');
  } catch(e) { parse._showToast('保存失败'); }
  if (btn) {
    setTimeout(function() {
      btn.style.color = '';
      btn.innerHTML = orig;
    }, 900);
  }
};

// ═══════════════════════ 编译（参照 agent-events.js _liveCompile）═══════════════════════
parse._writeCompile = async function() {
  var project = parse._writeState.activeProject;
  if (!project) { parse._showToast('请先选择项目'); return; }
  if (parse._writeState.compileBusy) return;
  await parse._writeFlushDirtyFiles();

  parse._writeState.compileBusy = true;
  var startTime = Date.now();
  document.getElementById('writeCompileBarLog').textContent = '';
  if (parse._writeUpdateAiFixBtnState) parse._writeUpdateAiFixBtnState();
  parse._writeSetCompileStatus('编译中', 'cmp-running');
  document.getElementById('writeCompileBarTime').textContent = '0s';
  parse._writeSetCompileBtn(true);

  // 不自动展开，保持用户设定

  parse._writeAppendLog('开始编译...');
  var timer = setInterval(function() { document.getElementById('writeCompileBarTime').textContent = Math.floor((Date.now() - startTime) / 1000) + 's'; }, 500);

  // 优先使用用户设定的编译主文件 → 项目默认 tex → 当前打开的 .tex 文件
  //   主文件必须属于当前项目（path-in-project），防止状态残留导致「任务A 编译任务B」
  var mainTex = parse._writeState.mainTexFile;
  if (mainTex && !parse._writePathInProject(mainTex, project.path)) mainTex = null;
  var texPath = mainTex
    || (project.texFile ? (project.path + '/' + project.texFile) : null)
    || ((parse._writeState.activeFilePath && parse._writePathInProject(parse._writeState.activeFilePath, project.path) && /\.tex$/i.test(parse._writeState.activeFilePath)) ? parse._writeState.activeFilePath : null);

  var doCompile = function(tp) {
    parse._writeAppendLog('编译: ' + tp.replace(/\\/g, '/'));
    return window.electronAPI.directCompile(tp, null, false, parse._writeState.compileEngine || 'xelatex').then(function(result) {
      clearInterval(timer); document.getElementById('writeCompileBarTime').textContent = Math.floor((Date.now() - startTime) / 1000) + 's';
      parse._writeState.compileBusy = false;
      parse._writeSetCompileBtn(false);
      if (result && result.success) {
        parse._writeSetCompileStatus('编译成功', 'cmp-ok');
        parse._writeAppendLog('编译成功！PDF 已生成');
        // 预览只认当前项目编译出的「论文.pdf」，其他 PDF 不预览
        if (parse._isPaperPdf(result.pdfPath)) { parse._writePdfRenderSingle(result.pdfPath); parse._writePdfState._pdfPath = result.pdfPath; }
        else { parse._writeShowPdfPlaceholder(); }
        parse._showToast('编译成功');
      }
      else {
        parse._writeSetCompileStatus('编译失败', 'cmp-err');
        parse._writeAppendLog(result && (result.stderr || result.error) ? (result.stderr || result.error) : '编译失败');
        parse._showToast('编译失败');
      }
    });
  };

  if (texPath) {
    doCompile(texPath).catch(function(err) {
      clearInterval(timer);
      parse._writeState.compileBusy = false;
      parse._writeSetCompileBtn(false);
      parse._writeSetCompileStatus('编译失败', 'cmp-err');
      parse._writeAppendLog('异常: ' + (err.message || err));
      parse._showToast('编译失败');
    });
  } else {
    window.electronAPI.findTexFile(project.path).then(function(r) {
      if (!r || !r.success || !r.texPath) {
        clearInterval(timer);
        parse._writeState.compileBusy = false;
        parse._writeSetCompileBtn(false);
        parse._writeSetCompileStatus('编译失败', 'cmp-err');
        parse._writeAppendLog('未找到 .tex 文件');
        parse._showToast('编译失败');
        return;
      }
      return doCompile(r.texPath);
    }).catch(function(err) {
      clearInterval(timer);
      parse._writeState.compileBusy = false;
      parse._writeSetCompileBtn(false);
      parse._writeSetCompileStatus('编译失败', 'cmp-err');
      parse._writeAppendLog('失败: ' + (err.message || '未找到 tex 文件'));
      parse._showToast('编译失败');
    });
  }
};


// ═══════════════════════ LaTeX 快捷插入 ═══════════════════════
parse._writeInsertLatex = function(type) {
  if (parse._collabBlockedByPreview()) return;
  var editor = parse._writeState.editor;
  if (!editor) { parse._showToast('请先打开 .tex 文件'); return; }

  // 内联命令（可用 {} 包裹选中文字）
  var inlineWraps = {
    'bold':      ['\\textbf{', '}'],
    'italic':    ['\\textit{', '}'],
    'underline': ['\\underline{', '}'],
    'large':     ['{\\large ', '}'],
    'small':     ['{\\small ', '}'],
  };

  // 块级环境（包裹选中行）
  var blockWraps = {
    'center':    ['\\begin{center}\n', '\n\\end{center}'],
    'left':      ['\\begin{flushleft}\n', '\n\\end{flushleft}'],
    'right':     ['\\begin{flushright}\n', '\n\\end{flushright}'],
    'enumerate': ['\\begin{enumerate}\n\t\\item ', '\n\\end{enumerate}'],
    'itemize':   ['\\begin{itemize}\n\t\\item ', '\n\\end{itemize}'],
    'math-display': ['\\[\n', '\n\\]'],
    'multicols':    ['\\begin{multicols}{2}\n', '\n\\end{multicols}'],
  };

  // 纯模板（无选中包裹逻辑，始终插入完整模板）
  var templates = {
    'section':       '\\section{}',
    'subsection':    '\\subsection{}',
    'table':         '\\begin{table}[ht]\n\t\\centering\n\t\\caption{}\n\t\\label{tab:}\n\t\\begin{tabular}{|c|c|c|}\n\t\t\\hline\n\t\t & & \\\\\n\t\t\\hline\n\t\t & & \\\\\n\t\t\\hline\n\t\\end{tabular}\n\\end{table}',
    'math-inline':   '$ $',
    'figure':        '\\begin{figure}[ht]\n\t\\centering\n\t\\includegraphics[width=0.7\\textwidth]{}\n\t\\caption{}\n\t\\label{fig:}\n\\end{figure}',
    'subsubsection': '\\subsubsection{}',
    'equation':      '\\begin{equation}\n\t\n\\end{equation}',
    'newpage':       '\\newpage',
  };

  var doc = editor.getDoc();
  var sel = doc.getSelection();

  // 引用类：表格/图表/文献，插入后光标置于填写处
  if (type === 'ref-table' || type === 'ref-figure' || type === 'ref-cite') {
    var refText = type === 'ref-table' ? '\\ref{tab:}' : type === 'ref-figure' ? '\\ref{fig:}' : '\\cite{}';
    doc.replaceSelection(refText);
    var rpos = doc.getCursor();
    doc.setCursor({ line: rpos.line, ch: Math.max(0, rpos.ch - 1) });
    editor.focus();
    return;
  }

  // ── 内联包裹：选中文字 → 裹在命令里 ──
  if (inlineWraps[type] && sel) {
    var w = inlineWraps[type];
    doc.replaceSelection(w[0] + sel + w[1]);
    editor.focus();
    return;
  }

  // ── 块级包裹：选中行 → 裹在环境里 ──
  if (blockWraps[type] && sel) {
    var bw = blockWraps[type];
    doc.replaceSelection(bw[0] + sel + bw[1]);
    editor.focus();
    return;
  }

  // ── 无选中 / 纯模板 → 插入模板，定位光标 ──
  var text = templates[type] || (inlineWraps[type] ? inlineWraps[type][0] + inlineWraps[type][1] : null) || (blockWraps[type] ? blockWraps[type][0] + blockWraps[type][1] : null) || '';
  if (!text) return;

  var cursorPos = text.indexOf('{}');
  if (cursorPos >= 0) cursorPos += 1;
  else if (text.indexOf('$ $') >= 0) cursorPos = text.indexOf('$ $') + 1;
  else cursorPos = text.length;

  var cursor = doc.getCursor();
  doc.replaceRange(text, cursor);

  if (cursorPos >= 0 && cursorPos < text.length) {
    doc.setCursor({ line: cursor.line, ch: cursor.ch + cursorPos });
  } else {
    var lines = text.split('\n');
    if (lines.length > 2) {
      doc.setCursor({ line: cursor.line + Math.floor(lines.length / 2), ch: cursor.ch + 4 });
    }
  }
  editor.focus();
};

// ═══════════════════════ AI 优化报错 ═══════════════════════
parse._writeAiFix = async function() {
  var logText = document.getElementById('writeCompileBarLog').textContent || '';
  var hasError = /error|错误|失败|Emergency|Fatal|undefined|异常/i.test(logText);
  var content = parse._writeGetContent();

  if (!content.trim()) { parse._showToast('请先打开 .tex 文件'); return; }
  // 没有编译报错时不可用：AI 只用于修复报错
  if (!hasError) { parse._showToast('当前没有编译报错，无需 AI 优化'); return; }
  // 防止重复触发（已有遮罩说明正在运行）
  if (document.getElementById('aiEditMask')) { parse._showToast('AI 修改正在进行中'); return; }

  var currentFile = parse._writeState.activeFileName || '论文.tex';
  var prompt = '你是 LaTeX 专家。以下编译报错，请直接输出修复后的完整代码。如果需要修改多个文件，请用 `## FILE: 文件名.tex` 标记每个文件，然后输出代码块。\n\n当前文件: ' + currentFile + '\n\n## 编译错误\n' + logText + '\n\n## 代码\n' + content;

  var apiCfg = parse._getActiveApiConfig ? parse._getActiveApiConfig() : {
    apiBase: parse.STATE.settings.apiBase || '',
    apiKey: parse.STATE.settings.apiKey || '',
    apiModel: parse.STATE.settings.apiModel || ''
  };
  if (!apiCfg.apiKey) { parse._showToast('请先在设置中配置 API Key'); return; }

  // 不自动展开，保持用户设定的状态

  // 遮罩只覆盖编辑区，不影响任何布局；带动态文字/加载效果
  if (!document.getElementById('aiEditMaskStyle')) {
    var maskStyle = document.createElement('style');
    maskStyle.id = 'aiEditMaskStyle';
    maskStyle.textContent =
      '@keyframes aiEditSpin{to{transform:rotate(360deg)}}' +
      '@keyframes aiEditPulse{0%,100%{opacity:1}50%{opacity:.45}}' +
      '@keyframes aiEditDots{0%{content:""}25%{content:"."}50%{content:".."}75%{content:"..."}}' +
      '@keyframes aiEditShine{0%{background-position:-120% 0}100%{background-position:220% 0}}' +
      '.ai-edit-dots::after{content:"";animation:aiEditDots 1.1s steps(1) infinite;display:inline-block;width:18px;text-align:left}' +
      '.ai-edit-badge{position:relative;overflow:hidden;background:linear-gradient(110deg,#18181b,#27272a,#3f3f46,#18181b);background-size:220% 100%;animation:aiEditShine 1.6s linear infinite}' +
      '.ai-edit-spinner{width:15px;height:15px;border:2px solid rgba(255,255,255,.28);border-top-color:#fff;border-radius:50%;animation:aiEditSpin .75s linear infinite;flex-shrink:0}' +
      '.ai-edit-cancel-btn{display:inline-flex;align-items:center;gap:6px;height:32px;padding:0 22px;border:1px solid #d4d4d8;border-radius:20px;background:#fff;color:#52525b;font-size:12px;font-weight:600;cursor:pointer;box-shadow:0 4px 14px rgba(0,0,0,.1);transition:all .15s;font-family:inherit}' +
      '.ai-edit-cancel-btn:hover{background:#fef2f2;border-color:#fca5a5;color:#dc2626}';
    document.head.appendChild(maskStyle);
  }
  var editorPane = document.getElementById('writeEditorPane');
  var mask = document.createElement('div');
  mask.id = 'aiEditMask';
  mask.style.cssText = 'position:absolute;inset:0;z-index:5;background:rgba(255,255,255,0.9);display:flex;align-items:center;justify-content:center;border-radius:4px;';
  mask.innerHTML = '<div style="display:flex;flex-direction:column;align-items:center;gap:18px;">' +
    '<div class="ai-edit-badge" style="display:flex;align-items:center;gap:10px;color:#fff;padding:9px 20px;border-radius:22px;font-size:12px;font-weight:600;box-shadow:0 6px 20px rgba(0,0,0,.18);">' +
      '<span class="ai-edit-spinner"></span>' +
      '<span id="aiEditMaskText" style="animation:aiEditPulse 1.3s ease-in-out infinite;min-width:150px;text-align:center;">AI 正在修复中<span class="ai-edit-dots"></span></span>' +
    '</div>' +
    '<button id="aiEditCancelBtn" class="ai-edit-cancel-btn">取消 AI 修改</button>' +
  '</div>';
  editorPane.appendChild(mask);
  // 取消 AI 修改：中断流式请求并移除遮罩，恢复界面
  var cancelBtn = document.getElementById('aiEditCancelBtn');
  if (cancelBtn) {
    cancelBtn.onclick = function() {
      if (window.electronAPI && window.electronAPI.abortAiFix) window.electronAPI.abortAiFix();
      if (parse._aiMaskTimer) { clearInterval(parse._aiMaskTimer); parse._aiMaskTimer = null; }
      var m = document.getElementById('aiEditMask');
      if (m) m.remove();
      parse._writeSetCompileStatus('已取消', 'cmp-stop');
      if (parse._writeUpdateAiFixBtnState) parse._writeUpdateAiFixBtnState();
      parse._showToast('已取消 AI 修改');
    };
  }
  // 动态轮换状态文字，让用户看到“正在运行”
  var _aiStatusTexts = ['AI 正在分析编译错误', 'AI 正在修复代码', 'AI 正在写入修改', 'AI 正在检查语法'];
  var _aiStatusIdx = 0;
  var _aiMaskTimer = setInterval(function() {
    var t = document.getElementById('aiEditMaskText');
    if (t) {
      _aiStatusIdx = (_aiStatusIdx + 1) % _aiStatusTexts.length;
      t.textContent = _aiStatusTexts[_aiStatusIdx] + '...';
    }
  }, 1400);
  parse._aiMaskTimer = _aiMaskTimer;

  var logEl = document.getElementById('writeCompileBarLog');
  // 保留原编译日志作为上下文（原色），下方 AI 底层输出用蓝色字体区分
  var baseLog = logText;
  function stream(text) {
    var aiTxt = text || '';
    var aiHtml = '<span style="color:#2563eb">' + escHtml(aiTxt) + '</span>';
    logEl.innerHTML = (baseLog ? escHtml(baseLog) + '\n\n' : '') + aiHtml;
    logEl.scrollTop = logEl.scrollHeight;
  }

  parse._writeSetCompileStatus('AI 修改中', 'cmp-ai');

  var done = false;
  var firstChunk = true;

  window.electronAPI.onAiFixChunk(function(data) {
    if (done) return;
    if (firstChunk) {
      firstChunk = false;
      parse._writeSetCompileStatus('AI 修改中', 'cmp-ai');
    }
    // AI 底层输出什么，就原样搬上来
    stream(data.fullText || data.delta || '');
  });

  window.electronAPI.onAiFixDone(function(data) {
    if (done) return;
    done = true;

    // 移除遮罩
    if (parse._aiMaskTimer) { clearInterval(parse._aiMaskTimer); parse._aiMaskTimer = null; }
    var maskEl = document.getElementById('aiEditMask');
    if (maskEl) maskEl.remove();

    // 用户主动取消：不算失败，界面回到可继续操作状态
    if (data && data.error === '用户取消') {
      stream('（已取消 AI 修改）');
      parse._writeSetCompileStatus('已取消', 'cmp-stop');
      if (parse._writeUpdateAiFixBtnState) parse._writeUpdateAiFixBtnState();
      return;
    }

    if (!data.success || !data.text) {
      stream('（请求失败: ' + (data.error || '未知') + '）');
      parse._writeSetCompileStatus('修改失败', 'cmp-err');
      if (parse._writeUpdateAiFixBtnState) parse._writeUpdateAiFixBtnState();
      return;
    }

    var text = data.text;

    if (/^OK\b|代码无问题|没有.*问题/i.test(text.trim())) {
      stream(text);
      parse._writeSetCompileStatus('修改成功', 'cmp-ok');
      if (parse._writeUpdateAiFixBtnState) parse._writeUpdateAiFixBtnState();
      return;
    }

    // 解析多文件
    var currentFile = parse._writeState.activeFileName || '论文.tex';
    var files = {};
    var fileBlocks = text.match(/##\s*FILE:\s*([^\n]+)\n([\s\S]*?)(?=##\s*FILE:|$)/g);
    if (fileBlocks) {
      fileBlocks.forEach(function(block) {
        var m = block.match(/##\s*FILE:\s*([^\n]+)\n([\s\S]*)/);
        if (m) {
          files[m[1].trim()] = m[2].replace(/```(?:tex|latex)?\s*|```/g, '').trim();
        }
      });
    } else {
      var cm = text.match(/```(?:tex|latex)?\s*([\s\S]*?)```/);
      files[currentFile] = cm ? cm[1].trim() : text;
    }

    var names = Object.keys(files);
    if (!names.length) { parse._writeSetCompileStatus('修改失败', 'cmp-err'); return; }

    // 应用到编辑器 + 保存其他文件
    var firstFile = names[0];
    if (parse._writeState.editor) {
      parse._writeState.editor.getDoc().setValue(files[firstFile]);
    }
    if (names.length > 1) {
      var project = parse._writeState.activeProject;
      if (project) {
        names.slice(1).forEach(function(fn) {
          window.electronAPI.writeFileContent(project.path + '/' + fn, files[fn]).catch(function(){});
        });
      }
    }
    if (firstFile !== parse._writeState.activeFileName && parse._writeState.activeProject) {
      var nfp = parse._writeState.activeProject.path + '/' + firstFile;
      var nfpK = parse._writeNormPath(nfp);
      if (!parse._writeState.openFiles.some(function(f) { return parse._writeNormPath(f.path) === nfpK; })) {
        parse._writeState.openFiles.push({ path: nfp, name: firstFile });
      }
      parse._writeState.activeFileName = firstFile;
      parse._writeState.activeFilePath = nfp;
      parse._writeRenderTabs();
      parse._writePersistTabs();
    }

    parse._writeSetCompileStatus('修改成功', 'cmp-ok');
    parse._showToast('修改成功' + (names.length > 1 ? '（' + names.length + ' 个文件）' : ''));
  });

  window.electronAPI.startAiAnalyze(prompt, apiCfg.apiBase, apiCfg.apiKey, apiCfg.apiModel);
};

// ═══════════════════════ 图片插入（选文件 + 配置弹窗）═══════════════════════
// 从指定路径插入图片（工作区选图用）：统一转成相对于 tex 目录的相对路径（跨设备可移植）
//   绝对路径随设备/盘符变化而失效；相对路径只要项目结构不变就跨设备有效。
parse._writeInsertImageFromPath = async function(srcPath) {
  var editor = parse._writeState.editor;
  if (!editor) { parse._showToast('请先打开项目'); return; }
  var project = parse._writeState.activeProject;

  var srcName = srcPath.split(/[\\/]/).pop();
  var baseName = srcName.replace(/\.[^.]+$/, '');
  var config = await parse._writeShowImageConfig(baseName);
  if (!config) return;

  // 绝对路径 → 换成相对 tex 目录的路径（项目外图片先拷入项目）；已是相对路径（如 共享文件区/<名>）则保持
  var relPath = parse._writeIsAbsPath(srcPath)
    ? await parse._writePrepareImageForTex(srcPath, project && project.path, parse._writeState.activeFilePath)
    : parse._writeNormPath(srcPath);
  var code = '\\begin{figure}[' + config.float + ']\n\t\\centering\n\t\\includegraphics[width=' + config.width + '\\textwidth]{"' + relPath + '"}\n\t\\caption{' + config.caption + '}\n\t\\label{fig:' + config.label + '}\n\\end{figure}';
  var doc = editor.getDoc();
  doc.replaceRange(code, doc.getCursor());
  editor.focus();
};

parse._writeInsertImage = async function() {
  if (parse._collabBlockedByPreview()) return;
  var editor = parse._writeState.editor;
  if (!editor) { parse._showToast('请先打开项目'); return; }

  // 1. 打开图片文件选择器
  var result;
  try {
    result = await window.electronAPI.openFileDialog({
      title: '选择图片文件',
      properties: ['openFile'],
      filters: [
        { name: '图片文件', extensions: ['png', 'jpg', 'jpeg', 'gif', 'svg', 'webp', 'pdf'] },
        { name: '所有文件', extensions: ['*'] }
      ]
    });
  } catch(e) { return; }
  if (!result || !result.length) return;

  var srcPath = result[0];
  var srcName = srcPath.split(/[\\/]/).pop();
  var baseName = srcName.replace(/\.[^.]+$/, '');

  // 2. 弹出配置弹窗
  var config = await parse._writeShowImageConfig(baseName);
  if (!config) return; // 用户取消

  // 3. 生成 LaTeX 代码并插入（换成相对 tex 目录的路径；项目外图片先拷入项目，保证跨设备可移植）
  var relPath = await parse._writePrepareImageForTex(srcPath, parse._writeState.activeProject && parse._writeState.activeProject.path, parse._writeState.activeFilePath);
  var code = '\\begin{figure}[' + config.float + ']\n' +
    '\t\\centering\n' +
    '\t\\includegraphics[width=' + config.width + '\\textwidth]{"' + relPath + '"}\n' +
    '\t\\caption{' + config.caption + '}\n' +
    '\t\\label{fig:' + config.label + '}\n' +
    '\\end{figure}';

  var doc = editor.getDoc();
  var cursor = doc.getCursor();
  doc.replaceRange(code, cursor);
  // 光标放到 caption 旁边方便编辑
  var capLine = code.indexOf('\\caption{');
  if (capLine >= 0) {
    var lineOffset = code.substring(0, capLine).split('\n').length - 1;
    doc.setCursor({ line: cursor.line + lineOffset, ch: cursor.ch + 10 });
  }
  editor.focus();
};

// 图片配置弹窗
parse._writeShowImageConfig = function(baseName) {
  return new Promise(function(resolve) {
    var overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.innerHTML =
      '<div class="modal-box" style="width:380px">' +
        '<div class="modal-title" style="margin-bottom:12px">图片设置</div>' +
        '<div class="write-img-config">' +
          '<label>图片宽度 <span style="font-weight:400;color:#a1a1aa">（填 0 ~ 1 的数字，按高宽比选档：方0.60/中0.65/宽0.70）</span></label>' +
          '<input id="imgCfgWidth" class="set-input" value="0.70" placeholder="如 0.65" style="width:100%;margin-bottom:10px">' +
          '<label>标签 <span style="font-weight:400;color:#a1a1aa">（引用时用 \\ref{fig:xxx}）</span></label>' +
          '<input id="imgCfgLabel" class="set-input" value="' + escAttr(baseName.replace(/[\{}%#$&\s]/g, '-')) + '" style="width:100%;margin-bottom:10px">' +
          '<label>标题 <span style="font-weight:400;color:#a1a1aa">（图片下方显示的文字）</span></label>' +
          '<input id="imgCfgCaption" class="set-input" value="' + escAttr(latexEscape(baseName)) + '" style="width:100%;margin-bottom:10px">' +
          '<label>浮动方式 <span style="color:#a1a1aa;font-weight:400">（禁止 H 强制定位）</span></label>' +
          '<div style="display:flex;gap:6px;margin-bottom:4px">' +
            '<button class="img-float-btn active" data-float="ht" onclick="parse._writeImgFloatClick(this)">ht 推荐</button>' +
            '<button class="img-float-btn" data-float="htbp" onclick="parse._writeImgFloatClick(this)">htbp 自动</button>' +
            '<button class="img-float-btn" data-float="t" onclick="parse._writeImgFloatClick(this)">t 顶部</button>' +
            '<button class="img-float-btn" data-float="b" onclick="parse._writeImgFloatClick(this)">b 底部</button>' +
          '</div>' +
        '</div>' +
        '<div class="modal-btns" style="margin-top:14px">' +
          '<button class="modal-btn modal-btn-cancel" id="imgCfgCancel">取消</button>' +
          '<button class="modal-btn modal-btn-primary" id="imgCfgOk">插入</button>' +
        '</div>' +
      '</div>';
    document.body.appendChild(overlay);

    var floatVal = 'ht';
    overlay.querySelector('#imgCfgOk').onclick = function() {
      var w = parseFloat(overlay.querySelector('#imgCfgWidth').value.trim());
      if (isNaN(w) || w <= 0 || w > 1) w = 0.8;
      var l = overlay.querySelector('#imgCfgLabel').value.trim() || baseName.replace(/[\{}%#$&\s]/g, '-');
      var c = overlay.querySelector('#imgCfgCaption').value.trim() || latexEscape(baseName);
      overlay.remove();
      resolve({ width: w, label: l, caption: c, float: floatVal });
    };
    overlay.querySelector('#imgCfgCancel').onclick = function() { overlay.remove(); resolve(null); };
    overlay.onclick = function(e) { if (e.target === overlay) { overlay.remove(); resolve(null); } };

    // 浮动方式按钮切换
    parse._writeImgFloatClick = function(btn) {
      overlay.querySelectorAll('.img-float-btn').forEach(function(b) { b.classList.remove('active'); });
      btn.classList.add('active');
      floatVal = btn.dataset.float;
    };
  });
};
parse._writePdfState = { fitMode: 'width', _pdfPath: null, _page: 1, _zoom: 100, spread: false };

// 工具栏下拉菜单
// 下拉菜单 fixed 定位：按触发按钮的视口坐标摆放，避免被横向滚动的工具栏裁剪
parse._writePositionDropdown = function(menu) {
  try {
    var wrap = menu.closest('.write-tb-dropdown');
    var btn = wrap ? wrap.querySelector('button') : null;
    if (!btn) return;
    var r = btn.getBoundingClientRect();
    menu.style.position = 'fixed';
    menu.style.top = (r.bottom + 4) + 'px';
    menu.style.left = (r.left + r.width / 2) + 'px';
    menu.style.transform = 'translateX(-50%)';
    // 夹紧：菜单右边缘不超出视口
    var mr = menu.getBoundingClientRect();
    if (mr.right > window.innerWidth - 4) {
      menu.style.left = (window.innerWidth - 4) + 'px';
      menu.style.transform = 'translateX(-100%)';
    }
    if (mr.left < 4) {
      menu.style.left = '4px';
      menu.style.transform = 'translateX(0)';
    }
  } catch(e) {}
};

parse._writeToggleDropdown = function(name) {
  var menu = document.querySelector('.write-tb-dropdown-menu[data-dropdown="' + name + '"]');
  if (!menu) return;
  var isOpen = menu.classList.contains('show');
  parse._writeCloseDropdowns();
  if (!isOpen) { menu.classList.add('show'); parse._writePositionDropdown(menu); }
};

parse._writeCloseDropdowns = function() {
  document.querySelectorAll('.write-tb-dropdown-menu').forEach(function(m) { m.classList.remove('show'); });
};

// 表格配置菜单


// 图片菜单
parse._writeToggleImageMenu = function() {
  var menu = document.querySelector('.write-tb-dropdown-menu[data-dropdown="image"]');
  if (!menu) return;
  var isOpen = menu.classList.contains('show');
  parse._writeCloseDropdowns();
  if (!isOpen) { menu.classList.add('show'); parse._writePositionDropdown(menu); }
};

// 表格：打开完整配置弹窗（行列 / 风格 / 浮动 / 名称 / 引用 / 上传 CSV）
parse._writeOpenTableDialog = async function() {
  if (parse._collabBlockedByPreview()) return;
  var editor = parse._writeState.editor;
  if (!editor) { parse._showToast('请先打开文件'); return; }
  var overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.innerHTML =
    '<div class="modal-box" style="width:460px;max-width:92vw;max-height:80vh;overflow-y:auto;">' +
      '<div class="modal-title" style="margin-bottom:12px">插入表格</div>' +
      '<div class="write-img-config">' +
        '<div style="display:flex;gap:10px;margin-bottom:10px">' +
          '<div style="flex:1"><label>行数</label><input id="tblDlgRows" type="text" inputmode="numeric" class="set-input" value="" placeholder="如 5" style="width:100%"></div>' +
          '<div style="flex:1"><label>列数</label><input id="tblDlgCols" type="text" inputmode="numeric" class="set-input" value="" placeholder="如 2" style="width:100%"></div>' +
        '</div>' +
        '<label>表格风格</label>' +
        '<div id="tblStyleRow" style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px">' +
          '<button class="img-float-btn active" data-style="symbol">符号说明</button>' +
          '<button class="img-float-btn" data-style="equal">等宽居中</button>' +
          '<button class="img-float-btn" data-style="label">左窄右宽</button>' +
        '</div>' +
        '<label>浮动形式</label>' +
        '<div style="display:flex;gap:6px;margin-bottom:10px">' +
          '<button class="img-float-btn active" data-float="H">H 固定</button>' +
          '<button class="img-float-btn" data-float="htbp">htbp 自动</button>' +
          '<button class="img-float-btn" data-float="t">t 顶部</button>' +
          '<button class="img-float-btn" data-float="b">b 底部</button>' +
        '</div>' +
        '<label>表格名字</label><input id="tblCaption" class="set-input" value="表标题" style="width:100%;margin-bottom:10px">' +
        '<label>表格引用</label><input id="tblLabel" class="set-input" value="表标题" style="width:100%;margin-bottom:10px">' +
        '<label>上传 CSV 创建表格</label>' +
        '<div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">' +
          '<button class="modal-btn modal-btn-primary" id="tblUploadCsv" style="padding:5px 12px;font-size:11px;">上传 CSV</button>' +
          '<span id="tblCsvChip" style="display:none;align-items:center;gap:6px;padding:3px 8px;border:1px solid #e5e7eb;border-radius:5px;background:#f4f4f5;font-size:11px;color:#3f3f46;"></span>' +
        '</div>' +
      '</div>' +
      '<div class="modal-btns" style="margin-top:14px">' +
        '<button class="modal-btn modal-btn-cancel" id="tblDialogCancel">取消</button>' +
        '<button class="modal-btn modal-btn-primary" id="tblDialogOk">插入表格</button>' +
      '</div>' +
    '</div>';
  document.body.appendChild(overlay);

  var styleVal = 'symbol';
  var floatVal = 'H';
  overlay.querySelector('#tblDialogCancel').onclick = function() { overlay.remove(); };
  overlay.onclick = function(e) { if (e.target === overlay) overlay.remove(); };

  overlay.querySelectorAll('#tblStyleRow .img-float-btn').forEach(function(b) {
    b.onclick = function() {
      overlay.querySelectorAll('#tblStyleRow .img-float-btn').forEach(function(x) { x.classList.remove('active'); });
      b.classList.add('active'); styleVal = b.dataset.style;
    };
  });
  overlay.querySelectorAll('[data-float]').forEach(function(b) {
    b.onclick = function() {
      overlay.querySelectorAll('[data-float]').forEach(function(x) { x.classList.remove('active'); });
      b.classList.add('active'); floatVal = b.dataset.float;
    };
  });

  var csvRows = null;
  overlay.querySelector('#tblUploadCsv').onclick = async function() {
    var r;
    try {
      r = await window.electronAPI.openFileDialog({
        title: '选择 CSV 文件', properties: ['openFile'],
        filters: [{ name: 'CSV 表格', extensions: ['csv'] }, { name: '所有文件', extensions: ['*'] }]
      });
    } catch(e) { return; }
    if (!r || !r.length) return;
    if (!/\.csv$/i.test(r[0])) { parse._showToast('仅支持 CSV 表'); return; }
    try {
      var c = await window.electronAPI.readFileContent(r[0]);
      var text = (c && c.text !== undefined) ? c.text : (typeof c === 'string' ? c : '');
      csvRows = parse._parseCsvTable(text);
      if (!csvRows || !csvRows.length) { parse._showToast('CSV 内容为空'); return; }
      document.getElementById('tblDlgRows').value = Math.max(1, csvRows.length - 1);
      document.getElementById('tblDlgCols').value = (csvRows[0] || []).length;
      var csvBase = r[0].split(/[\\/]/).pop().replace(/\.[^.]+$/, '');
      var capEl = document.getElementById('tblCaption');
      if (capEl) capEl.value = csvBase;
      var labEl = document.getElementById('tblLabel');
      if (labEl) labEl.value = csvBase;
      var chip = document.getElementById('tblCsvChip');
      if (chip) {
        chip.style.display = 'inline-flex';
        chip.innerHTML = '';
        var nspan = document.createElement('span');
        nspan.textContent = r[0].split(/[\\/]/).pop() + '（' + csvRows.length + '×' + (csvRows[0] || []).length + '）';
        chip.appendChild(nspan);
        var del = document.createElement('button');
        del.textContent = '×';
        del.title = '删除已上传的 CSV';
        del.style.cssText = 'border:none;background:transparent;color:#ef4444;cursor:pointer;font-size:14px;line-height:1;padding:0 2px;';
        del.onclick = function() { csvRows = null; chip.style.display = 'none'; document.getElementById('tblDlgRows').value = ''; document.getElementById('tblDlgCols').value = ''; };
        chip.appendChild(del);
      }
      parse._showToast('CSV 已载入');
    } catch(e) { parse._showToast('读取 CSV 失败'); }
  };

  overlay.querySelector('#tblDialogOk').onclick = function() {
    var rows = parseInt(document.getElementById('tblDlgRows').value);
    var cols = parseInt(document.getElementById('tblDlgCols').value);
    if (!rows || !cols || rows < 1 || cols < 1) { parse._showToast('请填写正确的行数和列数'); return; }
    var caption = document.getElementById('tblCaption').value.trim() || '表标题';
    var label = document.getElementById('tblLabel').value.trim() || caption;
    overlay.remove();
    parse._writeInsertTableFromDialog({ rows: rows, cols: cols, style: styleVal, float: floatVal, caption: caption, label: label, csv: csvRows });
  };
};

// 解析 CSV 文本（支持引号包裹）
parse._parseCsvTable = function(text) {
  var lines = String(text || '').split(/\r?\n/).filter(function(l) { return l.trim() !== ''; });
  var rows = [];
  for (var i = 0; i < lines.length; i++) rows.push(parse._splitCsvLine(lines[i]));
  var maxCols = 0;
  rows.forEach(function(r) { if (r.length > maxCols) maxCols = r.length; });
  rows.forEach(function(r) { while (r.length < maxCols) r.push(''); });
  return rows;
};
parse._splitCsvLine = function(line) {
  var out = [], cur = '', inQ = false;
  for (var i = 0; i < line.length; i++) {
    var ch = line[i];
    if (inQ) {
      if (ch === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else inQ = false; }
      else cur += ch;
    } else {
      if (ch === '"') inQ = true;
      else if (ch === ',') { out.push(cur.trim()); cur = ''; }
      else cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
};

// 生成 longtable（CSV 第一行做表头、数据从第二行起；支持风格 / 浮动 / 名称 / 引用 / 合并检测）
parse._writeInsertTableFromDialog = function(cfg) {
  var editor = parse._writeState.editor;
  if (!editor) return;
  // 标题/引用清洗：caption 转义 LaTeX 特殊字符，label 剔除空格与特殊符号
  var escTex = function(s) { return String(s || '').replace(/([%#&_{}])/g, '\\$1'); };
  cfg.caption = escTex(cfg.caption || '表标题');
  cfg.label = String(cfg.label || cfg.caption || 'tab').replace(/[\s%#&${}~^\\]/g, '') || 'tab';
  var rows = cfg.rows, cols = cfg.cols;
  var csvData = null, csvHeader = null;
  if (cfg.csv && cfg.csv.length) {
    csvHeader = cfg.csv[0] || [];
    csvData = cfg.csv.slice(1);
    cols = csvHeader.length;
    rows = csvData.length;
  }

  // 列规格 + 表头：CSV 用第一行作表头；否则按风格生成
  var colSpec = '', headers = [];
  if (csvHeader) {
    headers = csvHeader.map(function(h) { return escTex(h); });
    var w0 = Math.floor(96 / cols);
    var arrH = [];
    for (var h2 = 0; h2 < cols; h2++) arrH.push('>{\\centering\\arraybackslash}p{' + (w0 / 100) + '\\textwidth}');
    colSpec = arrH.join('');
  } else if (cfg.style === 'symbol' && cols === 2) {
    colSpec = '>{\\centering\\arraybackslash}p{0.18\\textwidth}>{\\centering\\arraybackslash}p{0.78\\textwidth}';
    headers = ['符号', '说明'];
  } else if (cfg.style === 'label') {
    var arr = ['>{\\centering\\arraybackslash}p{0.16\\textwidth}'];
    var rest = Math.round((0.80 / Math.max(1, cols - 1)) * 100) / 100;
    for (var i = 1; i < cols; i++) arr.push('>{\\centering\\arraybackslash}p{' + rest + '\\textwidth}');
    colSpec = arr.join('');
    for (var j = 0; j < cols; j++) headers.push('列' + (j + 1));
  } else {
    var w = Math.floor(96 / cols);
    var arr2 = [];
    for (var k = 0; k < cols; k++) arr2.push('>{\\centering\\arraybackslash}p{' + (w / 100) + '\\textwidth}');
    colSpec = arr2.join('');
    for (var h = 0; h < cols; h++) headers.push('列' + (h + 1));
  }

  var code = '% longtable：可跨页，居中，比例按内容调整\n';
  code += '\\begin{longtable}{' + colSpec + '}\n';
  code += '  \\caption{' + cfg.caption + '}\n';
  code += '  \\label{tab:' + cfg.label + '} \\\\\n';
  code += '  \\toprule\n';
  code += '  ' + headers.join(' & ') + ' \\\\\n';
  code += '  \\midrule\n';
  code += '  \\endfirsthead\n';
  code += '  \\caption{' + cfg.caption + '（续）} \\\\\n';
  code += '  \\toprule\n';
  code += '  ' + headers.join(' & ') + ' \\\\\n';
  code += '  \\midrule\n';
  code += '  \\endhead\n';
  code += '  \\bottomrule\n';
  code += '  \\endfoot\n';

  if (csvData && csvData.length) {
    // CSV 合并检测（非空单元格 + 右侧/下方连续空单元格 → 合并）
    var grid = [];
    for (var r = 0; r < rows; r++) {
      grid[r] = [];
      for (var c = 0; c < cols; c++) grid[r][c] = { text: (csvData[r] && csvData[r][c]) || '', rowspan: 1, colspan: 1 };
    }
    for (var r2 = 0; r2 < rows; r2++) {
      for (var c2 = 0; c2 < cols; c2++) {
        if (!grid[r2][c2]) continue;
        if (grid[r2][c2].text === '') continue;
        var span = 1;
        while (c2 + span < cols && grid[r2][c2 + span] && grid[r2][c2 + span].text === '') { grid[r2][c2 + span] = null; span++; }
        grid[r2][c2].colspan = span;
      }
    }
    for (var r3 = 0; r3 < rows; r3++) {
      for (var c3 = 0; c3 < cols; c3++) {
        if (!grid[r3][c3]) continue;
        if (grid[r3][c3].text === '') continue;
        var span2 = 1;
        while (r3 + span2 < rows && grid[r3 + span2][c3] && grid[r3 + span2][c3].text === '') { grid[r3 + span2][c3] = null; span2++; }
        grid[r3][c3].rowspan = span2;
      }
    }
    var escCell = function(t) { return String(t || '').replace(/([_%#$&{}])/g, '\\$1'); };
    for (var rr = 0; rr < rows; rr++) {
      var cells = [];
      for (var cc = 0; cc < cols; cc++) {
        var g = grid[rr][cc];
        if (!g) continue;
        var t = escCell(g.text);
        if (g.colspan > 1 && g.rowspan > 1) cells.push('\\multicolumn{' + g.colspan + '}{c}{\\multirow{' + g.rowspan + '}{*}{' + t + '}}');
        else if (g.colspan > 1) cells.push('\\multicolumn{' + g.colspan + '}{c}{' + t + '}');
        else if (g.rowspan > 1) cells.push('\\multirow{' + g.rowspan + '}{*}{' + t + '}');
        else cells.push(t);
      }
      code += '  ' + cells.join(' & ') + ' \\\\\n';
    }
  } else {
    for (var rd = 0; rd < rows; rd++) {
      var cds = [];
      for (var cd2 = 0; cd2 < cols; cd2++) cds.push('...');
      code += '  ' + cds.join(' & ') + ' \\\\\n';
    }
  }
  code += '\\end{longtable}';

  var doc = editor.getDoc();
  doc.replaceRange(code, doc.getCursor());
  editor.focus();
};;;

;;

// 从工作区选图片（直接用当前任务，区分已引用/未引用；每条 = 图片名 + 放大预览 + 添加）
parse._writeInsertImageWs = async function() {
  if (parse._collabBlockedByPreview()) return;
  var project = parse._writeState.activeProject;
  if (!project) { parse._showToast('请先选择项目'); return; }
  var imgs;
  try { imgs = await parse._writeScanWsImages(project.path); }
  catch(e) { imgs = []; }
  if (!imgs.length) { parse._showToast('当前任务下没有图片'); return; }

  // 已引用图片集合（按文件名小写）
  var referenced = {};
  try { referenced = await parse._writeScanReferencedImages(project.path); } catch(e) {}

  // 图片选择弹窗
  var overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.innerHTML =
    '<div class="modal-box" style="width:720px;max-width:92vw;max-height:70vh;display:flex;flex-direction:column;">' +
      '<div class="modal-title" style="margin-bottom:10px">选择图片（当前任务）</div>' +
      '<div style="flex:1;overflow-y:auto;padding:4px 2px;" id="wsImgList"></div>' +
      '<div class="modal-btns" style="margin-top:12px">' +
        '<button class="modal-btn modal-btn-cancel" id="wsImgClose">关闭</button>' +
      '</div>' +
    '</div>';
  document.body.appendChild(overlay);
  overlay.querySelector('#wsImgClose').onclick = function() { overlay.remove(); };
  overlay.onclick = function(e) { if (e.target === overlay) overlay.remove(); };

  var list = overlay.querySelector('#wsImgList');
  imgs.forEach(function(img) {
    var fileName = img.split(/[\\/]/).pop();
    var base = fileName.replace(/\.[^.]+$/, '').toLowerCase();
    var isRef = !!referenced[base];
    var encSrc = 'file:///' + img.replace(/\\/g, '/');

    var row = document.createElement('div');
    row.style.cssText = 'display:flex;align-items:center;gap:10px;padding:6px 8px;border:1px solid #f0f0f0;border-radius:6px;margin-bottom:6px;';

    var thumb = document.createElement('img');
    thumb.src = encSrc;
    thumb.style.cssText = 'width:44px;height:34px;object-fit:cover;border-radius:4px;background:#f4f4f5;flex-shrink:0;';
    thumb.onerror = function() { thumb.style.visibility = 'hidden'; };
    row.appendChild(thumb);

    var name = document.createElement('span');
    name.style.cssText = 'flex:1;font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;' + (isRef ? 'color:#a1a1aa;' : 'color:#3f3f46;font-weight:600;');
    name.textContent = fileName;
    name.title = fileName;
    row.appendChild(name);

    // 已引用标识
    if (isRef) {
      var chip = document.createElement('span');
      chip.style.cssText = 'flex:0 0 auto;font-size:9px;color:#059669;background:#d1fae5;border-radius:4px;padding:1px 6px;font-weight:600;flex-shrink:0;';
      chip.textContent = '已引用';
      row.appendChild(chip);
    }

    // 放大预览按钮
    var prevBtn = document.createElement('button');
    prevBtn.title = '放大预览';
    prevBtn.style.cssText = 'flex-shrink:0;display:inline-flex;align-items:center;justify-content:center;width:26px;height:26px;border:1px solid #e5e7eb;border-radius:5px;background:#fff;color:#52525b;cursor:pointer;';
    prevBtn.innerHTML = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/><line x1="8" y1="11" x2="14" y2="11"/><line x1="11" y1="8" x2="11" y2="14"/></svg>';
    prevBtn.onclick = function(e) { e.stopPropagation(); parse._writeShowImagePreview(img); };
    row.appendChild(prevBtn);

    // 添加按钮（已引用=灰色，未引用=绿色）
    var addBtn = document.createElement('button');
    addBtn.title = isRef ? '再次插入该图片' : '添加图片';
    addBtn.style.cssText = 'flex-shrink:0;display:inline-flex;align-items:center;justify-content:center;width:26px;height:26px;border:none;border-radius:5px;font-size:16px;line-height:1;cursor:pointer;font-weight:600;' + (isRef ? 'background:#e5e7eb;color:#71717a;' : 'background:#16a34a;color:#fff;');
    addBtn.textContent = '+';
    addBtn.onclick = function(e) {
      e.stopPropagation();
      parse._writeInsertImageFromPath(img);
      overlay.remove();
    };
    row.appendChild(addBtn);

    list.appendChild(row);
  });
};;

// 从图片共享文件区选图片（与「从任务」同款弹窗；插入用统一相对路径 共享文件区/<名>，跨设备一致）
//   无论共享区是否有图片都弹出选择窗，空/不可用时在窗内提示，避免"点击无反应"
parse._writeInsertImageShare = async function() {
  if (parse._collabBlockedByPreview()) return;
  var r;
  try { r = await window.electronAPI.collabListShared(); }
  catch (e) { r = null; }
  var dir = (r && r.dir) || '';
  var files = [];
  if (r && r.success) {
    files = (r.files || []).filter(function (f) { return !f.isDir && parse._collabIsImage(f.name); });
  }

  // 共享区图片选择弹窗（与「从任务」一致）
  var overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.innerHTML =
    '<div class="modal-box" style="width:720px;max-width:92vw;max-height:70vh;display:flex;flex-direction:column;">' +
      '<div class="modal-title" style="margin-bottom:10px">选择图片（共享文件区）</div>' +
      '<div style="flex:1;overflow-y:auto;padding:4px 2px;" id="wsShareImgList"></div>' +
      '<div class="modal-btns" style="margin-top:12px">' +
        '<button class="modal-btn modal-btn-cancel" id="wsShareImgClose">关闭</button>' +
      '</div>' +
    '</div>';
  document.body.appendChild(overlay);
  overlay.querySelector('#wsShareImgClose').onclick = function() { overlay.remove(); };
  overlay.onclick = function(e) { if (e.target === overlay) overlay.remove(); };

  var list = overlay.querySelector('#wsShareImgList');
  if (!r || !r.success) {
    list.innerHTML = '<div style="padding:20px;text-align:center;color:#a1a1aa;font-size:12px;">共享文件区暂不可用</div>';
    return;
  }
  if (!files.length) {
    list.innerHTML = '<div style="padding:20px;text-align:center;color:#a1a1aa;font-size:12px;">共享文件区暂无图片</div>';
    return;
  }
  files.forEach(function (f) {
    var fileName = f.name;
    var full = (dir ? String(dir).replace(/[\\/]+$/, '') + '/' : '') + fileName;
    var encSrc = parse._collabFileUrl(full);

    var row = document.createElement('div');
    row.style.cssText = 'display:flex;align-items:center;gap:10px;padding:6px 8px;border:1px solid #f0f0f0;border-radius:6px;margin-bottom:6px;';

    var thumb = document.createElement('img');
    thumb.src = encSrc;
    thumb.style.cssText = 'width:44px;height:34px;object-fit:cover;border-radius:4px;background:#f4f4f5;flex-shrink:0;';
    thumb.onerror = function() { thumb.style.visibility = 'hidden'; };
    row.appendChild(thumb);

    var name = document.createElement('span');
    name.style.cssText = 'flex:1;font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#3f3f46;font-weight:600;';
    name.textContent = fileName;
    name.title = fileName;
    row.appendChild(name);

    // 放大预览按钮
    var prevBtn = document.createElement('button');
    prevBtn.title = '放大预览';
    prevBtn.style.cssText = 'flex-shrink:0;display:inline-flex;align-items:center;justify-content:center;width:26px;height:26px;border:1px solid #e5e7eb;border-radius:5px;background:#fff;color:#52525b;cursor:pointer;';
    prevBtn.innerHTML = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/><line x1="8" y1="11" x2="14" y2="11"/><line x1="11" y1="8" x2="11" y2="14"/></svg>';
    prevBtn.onclick = function(e) { e.stopPropagation(); parse._writeShowImagePreview(full); };
    row.appendChild(prevBtn);

    // 添加按钮
    var addBtn = document.createElement('button');
    addBtn.title = '添加图片';
    addBtn.style.cssText = 'flex-shrink:0;display:inline-flex;align-items:center;justify-content:center;width:26px;height:26px;border:none;border-radius:5px;font-size:16px;line-height:1;cursor:pointer;font-weight:600;background:#16a34a;color:#fff;';
    addBtn.textContent = '+';
    addBtn.onclick = function(e) {
      e.stopPropagation();
      parse._writeInsertImageFromPath(parse._collabSharedRel(fileName));
      overlay.remove();
    };
    row.appendChild(addBtn);

    list.appendChild(row);
  });
};;

// 放大预览：全屏遮罩显示原图，点击关闭
parse._writeShowImagePreview = function(imgPath) {
  var ov = document.createElement('div');
  ov.style.cssText = 'position:fixed;inset:0;z-index:20000;background:rgba(0,0,0,0.75);display:flex;align-items:center;justify-content:center;cursor:zoom-out;';
  var img = document.createElement('img');
  img.src = 'file:///' + imgPath.replace(/\\/g, '/');
  img.style.cssText = 'max-width:92vw;max-height:92vh;border-radius:8px;box-shadow:0 20px 60px rgba(0,0,0,.5);';
  ov.appendChild(img);
  ov.onclick = function() { ov.remove(); };
  document.body.appendChild(ov);
};;;

parse._writeScanWsImages = async function(wsPath) {
  var imgs = [];
  try {
    // 用 listDirFiles（对应主进程 list-dir-files，递归扫描全部子目录，含「求解」等）
    var r = await window.electronAPI.listDirFiles(wsPath);
    if (r && r.files) {
      r.files.forEach(function(f) {
        if (/\.(png|jpg|jpeg|gif|svg|webp)$/i.test(f.name)) imgs.push(f.path);
      });
    }
  } catch(e) {}
  return imgs;
};

// 引用：表格/图片/文献 —— 扫描整个 LaTeX 项目，列出可引用的标签（可选引用风格）
parse._writeInsertRef = async function(kind) {
  if (parse._collabBlockedByPreview()) return;
  var project = parse._writeState.activeProject;
  if (!project) { parse._showToast('请先选择项目'); return; }
  var kindName = kind === 'cite' ? '文献' : kind === 'fig' ? '图片' : '表格';
  var items = [];
  try {
    var r = await window.electronAPI.listDirFiles(project.path);
    var texFiles = (r && r.files) ? r.files.filter(function(f) { return /\.tex$/i.test(f.name); }) : [];
    for (var i = 0; i < texFiles.length && i < 25; i++) {
      var c = await window.electronAPI.readFileContent(texFiles[i].path);
      var text = (c && c.text !== undefined) ? c.text : (typeof c === 'string' ? c : '');
      if (kind === 'cite') {
        var re = /\\bibitem\{([^}]+)\}([\s\S]*?)(?=\\bibitem\{|\\(?:end\{thebibliography\}|bibliography))/g;
        var m;
        while ((m = re.exec(text)) !== null) {
          var desc = (m[2] || '').replace(/\\(?:[a-zA-Z]+|\{|\}|\[|\])/g, ' ').replace(/\s+/g, ' ').trim();
          items.push({ label: m[1], name: desc ? desc.substring(0, 50) : m[1] });
        }
      } else {
        var capRe = new RegExp('\\\\caption\\{([^}]*)\\}\\s*\\\\label\\{' + kind + ':([^}]+)\\}', 'g');
        var m2;
        while ((m2 = capRe.exec(text)) !== null) items.push({ label: m2[2], name: m2[1] || m2[2] });
        var labelRe = new RegExp('\\\\label\\{' + kind + ':([^}]+)\\}', 'g');
        var m3;
        while ((m3 = labelRe.exec(text)) !== null) {
          var lb = m3[1];
          if (!items.some(function(it) { return it.label === lb; })) items.push({ label: lb, name: lb });
        }
      }
    }
  } catch(e) {}
  if (!items.length) { parse._showToast('项目中未找到可引用的' + kindName); return; }

  // 引用风格：表格/图片可选 \\ref（纯编号）或 \\cref（自动"表X/图X"，需 cleveref）；文献用 \\cite
  var styles = kind === 'cite'
    ? [{ key: 'cite', label: '\\cite{...} 编号引用' }]
    : [{ key: 'ref',  label: '\\ref{...} 纯编号' }, { key: 'cref', label: '\\cref{...} 自动表/图' }];
  var curStyle = styles[0].key;

  var overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.innerHTML =
    '<div class="modal-box" style="width:720px;max-width:92vw;max-height:70vh;display:flex;flex-direction:column;">' +
      '<div class="modal-title" style="margin-bottom:8px">引用' + kindName + '（点击选择）</div>' +
      '<div id="refStyleRow" style="display:flex;gap:6px;margin-bottom:8px;flex-wrap:wrap;"></div>' +
      '<div style="flex:1;overflow-y:auto;padding:4px 2px;" id="refItemList"></div>' +
      '<div class="modal-btns" style="margin-top:12px"><button class="modal-btn modal-btn-cancel" id="refClose">关闭</button></div>' +
    '</div>';
  document.body.appendChild(overlay);
  overlay.querySelector('#refClose').onclick = function() { overlay.remove(); };
  overlay.onclick = function(e) { if (e.target === overlay) overlay.remove(); };

  // 渲染风格选择按钮
  var styleRow = overlay.querySelector('#refStyleRow');
  var paintStyles = function() {
    styleRow.querySelectorAll('button').forEach(function(x) {
      var active = x.dataset.key === curStyle;
      x.style.borderColor = active ? '#6366f1' : '#e5e7eb';
      x.style.color = active ? '#4f46e5' : '#52525b';
      x.style.background = active ? '#eef2ff' : '#fff';
    });
  };
  styles.forEach(function(st) {
    var b = document.createElement('button');
    b.dataset.key = st.key;
    b.textContent = st.label;
    b.style.cssText = 'height:24px;padding:0 10px;border:1px solid #e5e7eb;border-radius:999px;background:#fff;color:#52525b;font-size:11px;cursor:pointer;';
    b.onclick = function() { curStyle = st.key; paintStyles(); };
    styleRow.appendChild(b);
  });
  paintStyles();

  var list = overlay.querySelector('#refItemList');
  items.forEach(function(it) {
    var row = document.createElement('div');
    row.style.cssText = 'display:flex;align-items:center;gap:8px;padding:6px 8px;border:1px solid #f0f0f0;border-radius:6px;margin-bottom:6px;cursor:pointer;';
    var ic = document.createElement('span');
    ic.style.cssText = 'display:inline-flex;color:#71717a;flex-shrink:0;';
    ic.innerHTML = kind === 'cite'
      ? '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg>'
      : '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>';
    row.appendChild(ic);
    var name = document.createElement('span');
    name.style.cssText = 'flex:1;font-size:12px;color:#3f3f46;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
    name.textContent = it.name;
    row.appendChild(name);
    var lbl = document.createElement('span');
    lbl.style.cssText = 'flex:0 0 auto;font-size:10px;color:#a1a1aa;flex-shrink:0;';
    lbl.textContent = it.label;
    row.appendChild(lbl);
    row.onclick = function() {
      var editor = parse._writeState.editor;
      if (editor) {
        var cmd;
        if (kind === 'cite') cmd = '\\cite{' + it.label + '}';
        else if (curStyle === 'cref') cmd = '\\cref{' + kind + ':' + it.label + '}';
        else cmd = '\\ref{' + kind + ':' + it.label + '}';
        editor.getDoc().replaceSelection(cmd);
        editor.focus();
      }
      overlay.remove();
    };
    list.appendChild(row);
  });
};

// 代码引用：列出当前任务所有可引用代码，区分已引用/未引用，无预览，点击以 \\lstinputlisting 调用形式插入
// 代码引用：按类型分组列出当前任务所有代码，区分已引用/未引用；点击以 \lstinputlisting 调用形式插入（附录展示）
parse._writeInsertCodeRef = async function() {
  if (parse._collabBlockedByPreview()) return;
  var project = parse._writeState.activeProject;
  if (!project) { parse._showToast('请先选择项目'); return; }
  // 只显示真实代码类型（不显示 md/txt 等"其他代码"）
  var types = [
    { key: 'py',   name: 'Python（开放代码）',    re: /\.py$/i },
    { key: 'm',    name: 'MATLAB',               re: /\.m$/i },
    { key: 'cpp',  name: 'C / C++',              re: /\.(c|cpp|h|hpp)$/i },
    { key: 'js',   name: 'JavaScript / TS',      re: /\.(js|ts)$/i },
    { key: 'java', name: 'Java',                 re: /\.java$/i },
    { key: 'r',    name: 'R',                    re: /\.r$/i },
    { key: 'sql',  name: 'SQL',                  re: /\.sql$/i }
  ];
  var grouped = {};
  var total = 0;
  try {
    var r = await window.electronAPI.listDirFiles(project.path);
    if (r && r.files) {
      r.files.forEach(function(f) {
        for (var t = 0; t < types.length; t++) {
          if (types[t].re.test(f.name)) {
            if (!grouped[types[t].key]) grouped[types[t].key] = [];
            grouped[types[t].key].push(f);
            total++;
            break;
          }
        }
      });
    }
  } catch(e) {}
  if (!total) { parse._showToast('当前任务下没有可引用的代码文件'); return; }

  // 已引用代码集合（\lstinputlisting{...} 引用的文件名小写）
  var referenced = {};
  try {
    var rr = await window.electronAPI.listDirFiles(project.path);
    var texFiles = (rr && rr.files) ? rr.files.filter(function(f) { return /\.tex$/i.test(f.name); }) : [];
    for (var i = 0; i < texFiles.length && i < 25; i++) {
      var c = await window.electronAPI.readFileContent(texFiles[i].path);
      var text = (c && c.text !== undefined) ? c.text : (typeof c === 'string' ? c : '');
      var re = /\\lstinputlisting\{([^}]+)\}/g;
      var m;
      while ((m = re.exec(text)) !== null) {
        var base = m[1].split(/[\\/]/).pop().replace(/\.[^.]+$/, '').toLowerCase();
        if (base) referenced[base] = true;
      }
    }
  } catch(e) {}

  var overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.innerHTML =
    '<div class="modal-box" style="width:720px;max-width:92vw;max-height:70vh;display:flex;flex-direction:column;">' +
      '<div class="modal-title" style="margin-bottom:10px">选择要引用的代码（附录展示）</div>' +
      '<div style="flex:1;overflow-y:auto;padding:4px 2px;" id="codeRefList"></div>' +
      '<div class="modal-btns" style="margin-top:12px"><button class="modal-btn modal-btn-cancel" id="codeRefClose">关闭</button></div>' +
    '</div>';
  document.body.appendChild(overlay);
  overlay.querySelector('#codeRefClose').onclick = function() { overlay.remove(); };
  overlay.onclick = function(e) { if (e.target === overlay) overlay.remove(); };

  var list = overlay.querySelector('#codeRefList');
  // 按类型分组展示
  types.forEach(function(tp) {
    var arr = grouped[tp.key];
    if (!arr || !arr.length) return;
    var head = document.createElement('div');
    head.style.cssText = 'font-size:10px;font-weight:600;color:#a1a1aa;padding:8px 4px 4px;text-transform:uppercase;';
    head.textContent = tp.name;
    list.appendChild(head);
    arr.forEach(function(f) {
      var fileName = f.name;
      var base = fileName.replace(/\.[^.]+$/, '').toLowerCase();
      var isRef = !!referenced[base];
      var row = document.createElement('div');
      row.style.cssText = 'display:flex;align-items:center;gap:10px;padding:6px 8px;border:1px solid #f0f0f0;border-radius:6px;margin-bottom:6px;cursor:pointer;';
      var ic = document.createElement('span');
      ic.style.cssText = 'display:inline-flex;color:#71717a;flex-shrink:0;';
      ic.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/></svg>';
      row.appendChild(ic);
      var name = document.createElement('span');
      name.style.cssText = 'flex:1;font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;' + (isRef ? 'color:#a1a1aa;' : 'color:#3f3f46;font-weight:600;');
      name.textContent = fileName;
      row.appendChild(name);
      if (isRef) {
        var chip = document.createElement('span');
        chip.style.cssText = 'flex:0 0 auto;font-size:9px;color:#059669;background:#d1fae5;border-radius:4px;padding:1px 6px;font-weight:600;flex-shrink:0;';
        chip.textContent = '已引用';
        row.appendChild(chip);
      }
      row.onclick = function() {
        var editor = parse._writeState.editor;
        if (editor) {
          // 用相对路径（相对论文目录，与图片 ../求解/... 一致），避免绝对路径含空格导致 lstinputlisting 找不到文件
          var paperDir = project.path + '/论文';
          var rel = f.path;
          if (rel.indexOf(paperDir) === 0) {
            rel = rel.substring(paperDir.length).replace(/^[\/\\]/, '');
          } else {
            rel = '../' + rel.substring(project.path.length).replace(/^[\/\\]/, '');
          }
          rel = rel.replace(/\\/g, '/');
          // 顶部显示文件名（下划线等特殊字符转义）
          var titleEsc = fileName.replace(/([_%#$&{}])/g, '\\$1');
          // 配色主题：黑白 / 彩色 / 暖色（共享主题表，见 _writeThemeOptsFor）
          var theme = parse._writeState.codeTheme || 'color';
          var themeOpts = parse._writeThemeOptsFor(theme);
          var ext = (f.name.split('.').pop() || '').toLowerCase();
          var lang = { py: 'Python', m: 'Matlab', cpp: 'C++', c: 'C', java: 'Java', r: 'R' }[ext] || '';
          var opts = 'captionpos=t,title={' + titleEsc + '}';
          if (themeOpts) opts += ',' + themeOpts;
          if (lang && theme !== 'mono') opts += ',language=' + lang;
          editor.getDoc().replaceSelection('\\lstinputlisting[' + opts + ']{' + rel + '}');
          editor.focus();
        }
        overlay.remove();
      };
      list.appendChild(row);
    });
  });
};

// 扫描已引用图片：读任务下所有 .tex，收集 \\includegraphics 引用的文件名
parse._writeScanReferencedImages = async function(projectPath) {
  var referenced = {};
  try {
    var r = await window.electronAPI.listDirFiles(projectPath);
    var texFiles = [];
    if (r && r.files) {
      r.files.forEach(function(f) { if (/\.tex$/i.test(f.name)) texFiles.push(f.path); });
    }
    for (var i = 0; i < texFiles.length && i < 25; i++) {
      try {
        var c = await window.electronAPI.readFileContent(texFiles[i]);
        var text = (c && c.text !== undefined) ? c.text : (typeof c === 'string' ? c : '');
        var re = /\\includegraphics(?:\[[^\]]*\])?\{([^}]+)\}/g;
        var m;
        while ((m = re.exec(text)) !== null) {
          var base = m[1].split(/[\\/]/).pop().replace(/\.[^.]+$/, '').toLowerCase();
          if (base) referenced[base] = true;
        }
      } catch(e) {}
    }
  } catch(e) {}
  return referenced;
};

parse._writePdfDownload = async function() {
  var pdfPath = parse._writePdfState._pdfPath;
  if (!pdfPath) {
    var project = parse._writeState.activeProject;
    if (!project) { parse._showToast('请先编译生成 PDF'); return; }
    pdfPath = project.path + '/论文.pdf';
  }
  try {
    var r = await window.electronAPI.saveFileDialog('论文.pdf');
    if (r && !r.canceled && r.filePath) {
      var res = await window.electronAPI.copyFileToPath(pdfPath, r.filePath);
      if (res && res.success) parse._showToast(res.path ? ('已保存：' + res.path) : 'PDF 已保存');
      else parse._showToast('保存失败' + (res && res.error ? '：' + res.error : ''));
    }
  } catch(e) { parse._showToast('保存失败'); }
};

parse._writePdfRefresh = function() {
  var frame = document.getElementById('writePdfFrame');
  if (frame) {
    frame.src = frame.src; // 强制刷新
    var shell = frame.parentElement;
    if (shell) { shell.classList.add('fv-pdf-loading'); setTimeout(function() { shell.classList.remove('fv-pdf-loading'); }, 500); }
    parse._showToast('已刷新');
  } else {
    parse._showToast('请先编译生成 PDF');
  }
};


// 宽度撑满 ⇔ 高度撑满：点击切换，图标在左右箭头 ↔ 与上下箭头 ↕ 间切换


// 更新撑满模式按钮图标：宽度=左右箭头，高度=上下箭头（按钮已换为全屏展示，此函数保留兜底）
parse._writePdfUpdateFitIcon = function() {
  var ic = document.getElementById('writePdfFitIcon');
  if (!ic) return;
  var isWidth = parse._writePdfState.fitMode === 'width';
  ic.innerHTML = isWidth
    ? '<line x1="3" y1="12" x2="21" y2="12"/><polyline points="14 6 20 12 14 18"/><polyline points="10 6 4 12 10 18"/>'
    : '<line x1="12" y1="3" x2="12" y2="21"/><polyline points="6 14 12 20 18 14"/><polyline points="6 10 12 4 18 10"/>';
  var btn = document.getElementById('writePdfFitBtn');
  if (btn) btn.title = isWidth ? '宽度撑满（点击切换高度撑满）' : '高度撑满（点击切换宽度撑满）';
};

// 全屏展示：弹出独立窗口显示当前 PDF
parse._writePdfFullscreen = function() {
  var pdfPath = parse._writePdfState && parse._writePdfState._pdfPath;
  if (!pdfPath) { parse._showToast('暂无可展示的 PDF'); return; }
  window.electronAPI.writeOpenPdfWindow(pdfPath).then(function(r) {
    if (r && r.success === false) parse._showToast((r.error) || '打开 PDF 失败');
  });
};

// 导出 Word：选保存路径 → 运行 LaTeX→docx 管线，输出到所选路径（不污染工作区）
//   导出进度与报错都会写进「编译输出」卡片，方便定位失败原因
parse._writeExportWord = function() {
  var p = parse._writeState && parse._writeState.activeProject;
  if (!p || !p.path) { parse._showToast('请先选择任务'); return; }

  // 展开编译输出卡片，日志写进去
  var bar = document.getElementById('writeCompileBar');
  if (bar) {
    bar.classList.add('expanded');
    var tog = document.getElementById('writeCompileBarToggle');
    if (tog) tog.style.transform = '';
  }
  var logEl = document.getElementById('writeCompileBarLog');
  if (logEl) logEl.textContent = '';
  parse._writeSetCompileStatus('导出中', 'cmp-running');
  parse._writeAppendLog('开始导出 Word...');

  // 订阅主进程流式导出日志，实时追加到输出区
  if (window.electronAPI && window.electronAPI.onWordExportLog) {
    window.electronAPI.onWordExportLog(function(m) {
      try { parse._writeAppendLog(String(m || '')); } catch(e) {}
    });
  }

  parse._showToast('正在准备导出 Word...');
  window.electronAPI.writeExportWord(p.path).then(function(r) {
    if (r && r.success) {
      parse._writeAppendLog('Word 已导出：' + r.outputPath);
      parse._writeSetCompileStatus('导出完成', 'cmp-ok');
      parse._showToast('Word 已导出：' + r.outputPath);
    } else {
      if (r && (r.canceled || r.error === '已取消')) {
        parse._writeAppendLog('已取消导出');
        parse._writeSetCompileStatus('就绪');
        return;
      }
      var err = (r && r.error) || '导出失败';
      parse._writeAppendLog('导出失败：' + err);
      parse._writeSetCompileStatus('导出失败', 'cmp-err');
      parse._showToast('导出失败');
    }
  }).catch(function(e) {
    parse._writeAppendLog('导出异常：' + (e && e.message || e));
    parse._writeSetCompileStatus('导出失败', 'cmp-err');
    parse._showToast('导出失败');
  });
};

// 判断是否为当前论文 PDF（放宽：项目内由主编译文件生成的任意 .pdf 均视为论文，
//   不再死磕「论文.pdf」这一种文件名，避免执行界面编译产物（如 paper.pdf / main.pdf）同步后无法预览）
parse._isPaperPdf = function(path) {
  if (!path) return false;
  var nm = String(path || '').split(/[\\/]/).pop() || '';
  if (!/\.pdf$/i.test(nm)) return false;
  var pPath = parse._writeState && parse._writeState.activeProject && parse._writeState.activeProject.path;
  if (pPath && !parse._writePathInProject(path, pPath)) return false;
  return true;
};

// 判断是否为「干扰 PDF」：AI 随手建的测试/草稿/临时文件（如 test.tex → test.pdf）、
//   隐藏文件，以及常见的非论文命名，一律排除，避免误识别为论文。
parse._writeIsNoisePdf = function(fileName) {
  if (!fileName) return true;
  var base = String(fileName).replace(/\.pdf$/i, '').toLowerCase();
  if (!base) return true;
  if (/^(test|tests|测试|tmp|temp|tempfile|debug|scratch|draft|草稿|backup|备份|copy|副本|sample|示例|demo|example|testfile|unit|benchmark)/.test(base)) return true;
  return false;
};

// 查找项目中最合适的「论文 PDF」：优先当前主编译文件对应的 .pdf，
//   其次「论文/」子目录下的 .pdf（优先论文.pdf），再回项目根常规命名，
//   最后仅当确为某个 .tex 的编译产物时才兜底（排除 AI 手欠建的测试 PDF）。
//   用于打开项目/同步任务后免重编直接展示已编译好的 PDF。
parse._writeFindMainPdf = async function(project) {
  var pPath = project && project.path;
  if (!pPath) return null;
  var r;
  try { r = await window.electronAPI.listDirFiles(pPath); } catch(e) { return null; }
  if (!r || !r.files || !r.files.length) return null;
  var inProject = function(f) { return parse._writePathInProject(f.path, pPath); };

  // 第一步：过滤干扰（非项目内 / 测试·草稿·临时命名）
  var pdfs = (r.files || []).filter(function(f) {
    return /\.pdf$/i.test(f.name || '') && inProject(f) && !parse._writeIsNoisePdf(f.name);
  });
  if (!pdfs.length) return null;

  // 收集项目内 .tex 基名，用于确认哪些 PDF 是「真实编译产物」
  var texNames = {};
  (r.files || []).forEach(function(f) {
    if (/\.tex$/i.test(f.name || '') && inProject(f)) texNames[String(f.name).replace(/\.tex$/i, '').toLowerCase()] = true;
  });
  var isTexProduct = function(f) { return !!texNames[String(f.name).replace(/\.pdf$/i, '').toLowerCase()]; };

  // 1) 当前主编译文件对应 PDF（最可信，如 论文/论文.tex → 论文/论文.pdf）
  var mainTex = parse._writeState.mainTexFile;
  if (mainTex && parse._writePathInProject(mainTex, pPath)) {
    var mainPdfName = String(mainTex).replace(/\.tex$/i, '') + '.pdf';
    var m = pdfs.find(function(f) { return parse._writeNormPath(f.path) === parse._writeNormPath(mainPdfName); });
    if (m) return m;
  }
  // 2) 「论文/」子目录下的 .pdf（次可信，优先论文.pdf）
  var pBase = parse._writeNormPath(pPath);
  var paperPrefix = (pBase.endsWith('/') ? pBase : pBase + '/') + '论文/';
  var paperPdfs = pdfs.filter(function(f) { return parse._writeNormPath(f.path).indexOf(paperPrefix) === 0; });
  if (paperPdfs.length) {
    var n = paperPdfs.find(function(f) { return /^论文\.pdf$/i.test(f.name); }) || paperPdfs[0];
    return n;
  }
  // 3) 项目根常规命名 论文.pdf / main.pdf
  var rootNamed = pdfs.find(function(f) { return /^论文\.pdf$/i.test(f.name) || /^main\.pdf$/i.test(f.name); });
  if (rootNamed) return rootNamed;
  // 4) 兜底：仅当项目里存在同名 .tex 编译产物时才认（否则视为干扰，返回 null 避免误识别）
  var product = pdfs.filter(isTexProduct);
  if (product.length) return product[0];
  return null;
};

// 渲染单页
parse._writePdfRenderSingle = function(pdfPath) {
  var pane = document.getElementById('writePreviewPane');
  if (!pane) return;
  var render = function() {
    var encPath = encodeURI('file:///' + pdfPath.replace(/\\/g, '/'));
    // FitH=撑满宽度，FitV=撑满高度（高度模式不再用 Fit 整页）
    var viewMode = parse._writePdfState.fitMode === 'width' ? 'FitH' : 'FitV';
    var p = parse._writePdfState._page || 1;
    var z = parse._writePdfState._zoom || 100;
    pane.innerHTML =
      '<div class="fv-pdf-wrap">' +
        '<div class="fv-pdf-shell">' +
          '<iframe id="writePdfFrame" src="' + encPath + '#page=' + p + '&toolbar=0&navpanes=0&view=' + viewMode + '&zoom=' + z + '" class="fv-pdf"></iframe>' +
        '</div>' +
      '</div>';
    parse._writePdfUpdateUI();
  };
  // PDF 完整性校验：损坏/编译中断的 PDF 不渲染 iframe（避免 Chromium 引擎报错页），显示空白
  if (window.electronAPI && window.electronAPI.checkPdfValid) {
    window.electronAPI.checkPdfValid(pdfPath).then(function(ok) {
      if (ok) { render(); return; }
      // 校验不过：不渲染损坏/未编译完的 PDF，改为占位提示「请编译后再预览」（而非白屏）
      parse._writeShowPdfPlaceholder();
    }).catch(function() { render(); });  // 校验异常时保守渲染（能开就开）
  } else {
    render();
  }
};

// 翻页


// 缩放


// 更新控制栏 UI
parse._writePdfUpdateUI = function() {
  var st = parse._writePdfState;
  var prevBtn = document.getElementById('pdfPrevBtn');
  var nextBtn = document.getElementById('pdfNextBtn');
  var pageInfo = document.getElementById('pdfPageInfo');
  var zoomOutBtn = document.getElementById('pdfZoomOutBtn');
  var zoomInBtn = document.getElementById('pdfZoomInBtn');
  var zoomInfo = document.getElementById('pdfZoomInfo');
  var hasPdf = !!st._pdfPath;
  if (prevBtn) prevBtn.disabled = !hasPdf || st._page <= 1;
  if (nextBtn) nextBtn.disabled = !hasPdf;
  if (pageInfo) pageInfo.textContent = hasPdf ? st._page : '—';
  if (zoomOutBtn) zoomOutBtn.disabled = !hasPdf || st._zoom <= 25;
  if (zoomInBtn) zoomInBtn.disabled = !hasPdf || st._zoom >= 400;
  if (zoomInfo) zoomInfo.textContent = (st._zoom || 100) + '%';
  parse._writePdfUpdateFitIcon();
};

// 渲染双栏瀑布流（左1右2、左3右4…从上到下连续滚动）


// ═══════════════════════ 辅助 ═══════════════════════
function escHtml(s) { if(!s) return ''; return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); }
function escAttr(s) { if(!s) return ''; return String(s).replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/</g,'&lt;'); }
// 自然排序：数字按数值比较（1,2,...9,10），避免 10 插到 2 前面
function naturalCompare(a, b) { return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' }); }

// LaTeX 文本转义：文件名含 _ % # & $ 等特殊字符时，图片默认标题不会导致 Missing $ inserted
function latexEscape(s) {
  return String(s).replace(/([_%#$&{}])/g, '\\$1');
}

// ── 扩展注册（改造追加）──
// 原 write.js 内容保持不变；以下把自身注册为基座扩展。
// 本扩展同时承担"写作编辑器"和"工坊宿主"（_writeSwitchMode 等）双重职责。
// 基座通过 file:// 协议注入本 main.js 后：
//   - window.parse._writeInit / _writeSwitchMode / _writeToggleSidebar 等照常可用
//   - 写作扩展的 activate 钩子调用 _writeInit 初始化编辑器
(function() {
  window.parseExtension = window.parseExtension || {};
  window.parseExtension.write = {
    id: 'write',
    activate: function(api, hostEl) {
      if (typeof parse._writeInit === 'function') parse._writeInit();
    },
    deactivate: function() {
      // 工坊宿主逻辑不在此停用；写作编辑器自身无运行态需清理
    }
  };
  try { console.log('[ext] write 已注册'); } catch (e) {}
})();
