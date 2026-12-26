// parse — 代码工作台（三栏布局，与写作面板一致）
// 布局：左栏=项目文件（加载任务后指向「求解」文件夹，支持增删文件/文件夹）
//       中栏=代码/文件编辑器（图片·CSV·文本·代码均可打开）+ 运行终端(可展开收起)
//       右栏=输出记录（每次运行的输出历史）。
// 运行/停止/保存/新建 操作按钮收进中栏编辑器头部。顶栏左右开关控制左右栏。
window.parse = window.parse || {};

parse._codeState = {
  initDone: false, editor: null,
  currentFile: null, currentRoot: '', openTabs: [], activeTab: 0,
  runId: null, running: false, dirty: false,
  terminalOpen: true, runHistory: []
};

parse._codeE = function(id) { return document.getElementById(id); };

parse._codeInit = function() {
  var host = parse._codeE('writeModeCode');
  if (!host) return;
  if (parse._codeState.initDone) { parse._codeRefreshFiles(); if (parse._codeState.editor) setTimeout(function(){ parse._codeState.editor.refresh(); }, 60); return; }
  parse._codeState.initDone = true;
  host.innerHTML = [
    '<div class="cd-wb">',
      // 左栏：项目文件（标题栏「＋ 新建」按钮 = 加载任务；右键文件区：加载任务 / 新建 / 重命名 / 删除 / 复制路径）
      '<div class="cd-files-col">',
        '<div class="cd-col-head">',
          '<span class="cd-col-title"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>项目文件</span>',
          '<button class="panel-load-btn" onclick="parse._codeLoadTaskMenu()" title="新建文件">＋ 新建</button>',
        '</div>',
        '<div class="cd-files-body" id="cdFilesBody" oncontextmenu="parse._codeCtxMenu(event, null)"><div class="cd-empty">右键空白处「加载任务」</div></div>',
      '</div>',
      // 中栏：编辑器 + 运行终端
      '<div class="cd-center-col">',
        '<div class="cd-editor-card" id="cdEditorCard">',
          '<div class="cd-editor-head">',
            '<span class="cd-editor-taskname" id="cdTaskName" style="display:none"></span>',
            '<div class="cd-tabs" id="cdTabs"></div>',
            '<div class="cd-editor-actions">',
              '<button class="write-btn-save" onclick="parse._codeSave()" title="保存 Ctrl+S"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><polyline points="17 21 17 13 7 13 7 21"/><polyline points="7 3 7 8 15 8"/></svg></button>',
              '<button class="write-btn-stop" id="cdStopBtn" onclick="parse._codeStop()" title="停止" disabled><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><rect x="4" y="4" width="16" height="16" rx="2"/></svg></button>',
              '<button class="write-btn-compile" id="cdRunBtn" onclick="parse._codeRun()" title="运行 Ctrl+Enter"><svg class="write-compile-icon" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polygon points="5 3 19 12 5 21 5 3"/></svg><svg class="write-compile-spinner" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M21 12a9 9 0 1 1-6.219-8.56"/></svg></button>',
            '</div>',
          '</div>',
          '<div class="cd-editor-pane">',
            '<textarea id="cdEditorArea"></textarea>',
            '<div class="cd-editor-ph" id="cdEditorPh" style="display:none"><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#d4d4d8" stroke-width="1"><polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/></svg><p>点击左侧文件打开，或输入 Python 代码后「运行」</p></div>',
            '<div class="cd-preview-pane" id="cdPreviewPane" style="display:none"><div class="cd-preview-body" id="cdPreviewBody"></div></div>',
          '</div>',
        '</div>',
        // 运行终端（照搬写作编译输出结构）
        '<div class="cd-terminal" id="cdTerminal">',
          // 展开区：标题栏 + 输出内容
          '<div class="cd-terminal-expand">',
            '<div class="cd-terminal-head">',
              '<div class="cd-terminal-head-left">',
                '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/></svg>',
                '<span>运行输出</span>',
              '</div>',
              '<div class="cd-terminal-head-right">',
              '</div>',
            '</div>',
            '<div class="cd-terminal-body">',
              '<textarea class="cd-run-output" id="cdRunOutput" spellcheck="false"></textarea>',
            '</div>',
          '</div>',
          // 底部固定条
          '<div class="cd-terminal-bar" onclick="parse._codeToggleTerminal()" style="cursor:pointer">',
            '<span class="cd-terminal-bar-text"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/></svg>运行输出</span>',
            '<span class="cd-terminal-bar-right">',
              '<span class="cd-run-status" id="cdRunStatus"><span class="cd-dot idle"></span>就绪</span>',
              '<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" id="cdTerminalToggle" style="transform:rotate(180deg)"><polyline points="6 9 12 15 18 9"/></svg>',
            '</span>',
          '</div>',
        '</div>',
      '</div>',
      // 右栏：输出记录
      '<div class="cd-output-col">',
        '<div class="cd-col-head"><span class="cd-col-title"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/></svg>输出记录</span></div>',
        '<div class="cd-output-body" id="cdOutputBody"><div class="cd-empty">运行代码后，每次输出会记录在这里</div></div>',
      '</div>',
    '</div>',
  ].join('');

  // 标签栏边缘渐隐：挂滚动监听（只挂一次）
  var tbar = parse._codeE('cdTabs');
  if (tbar && !tbar.__parseFadeBound) {
    tbar.__parseFadeBound = true;
    tbar.addEventListener('scroll', function() { parse._applyTabBarFade(tbar); });
  }

  var ta = parse._codeE('cdEditorArea');
  function initCm() {
    // CodeMirror 已懒加载：注入成功后再建编辑器（加载失败则保持占位，不阻塞其它面板初始化）
    if (typeof CodeMirror === 'undefined') { parse._ensureCodeMirror().then(initCm); return; }
    parse._codeState.editor = CodeMirror.fromTextArea(ta, {
      mode: 'python', theme: 'default', lineNumbers: true, matchBrackets: true,
      autoCloseBrackets: true, styleActiveLine: true, lineWrapping: false,
      indentUnit: 4, tabSize: 4, autofocus: true,
      extraKeys: {
        'Ctrl-S': function(){ parse._codeSave(); }, 'Cmd-S': function(){ parse._codeSave(); },
        'Ctrl-Enter': function(){ parse._codeRun(); }, 'Cmd-Enter': function(){ parse._codeRun(); }
      }
    });
    parse._codeState.editor.setValue('# Python 代码\nimport matplotlib.pyplot as plt\n\nprint("你好，parse")\n');
    parse._codeState.editor.on('change', function() {
      parse._codeState.dirty = true;
      var ph = parse._codeE('cdEditorPh');
      if (ph) ph.style.display = parse._codeState.editor.getValue() ? 'none' : 'flex';
      parse._codeRenderTabs();
    });
    parse._codeState.editor.on('cursorActivity', function() { parse._codeUpdateStatus(); });
  }
  initCm();
  if (window.electronAPI && window.electronAPI.onCodeRunOutput) window.electronAPI.onCodeRunOutput(function(data){ parse._codeAppendOutput(data); });
  parse._codeSetFileActions('preset.py'); // 初始预设代码可运行：显示运行+停止
  // 终端初始为展开态
  var termInit = parse._codeE('cdTerminal');
  if (termInit) termInit.classList.add('expanded');
  parse._codeRefreshFiles();
  parse._codeAppendOutput({ stream: 'sys', text: '✓ 代码工作台就绪。右键文件区「加载任务」，或直接运行代码。\n' });
};

// 运行输出上下拖拽：最小 = 代码区+输出总高的 1/5，最大 = 平分（1/2）
//   流畅关键：
//     1) 拖动期间给工作区加 cd-dragging 类，CSS 强制 transition:none，避免 .cd-terminal 的 height 过渡把拖动拖慢半拍
//     2) rAF 节流 + 编辑器每帧跟随（用 try/catch，CodeMirror 未就绪时忽略），松手后恢复正常
parse._codeBindRunResizer = function() {
  var rz = parse._codeE('cdRunResizer');
  if (!rz) return;
  rz.addEventListener('mousedown', function(e) {
    e.preventDefault();
    var startY = e.clientY;
    var term = parse._codeE('cdTerminal');
    var editor = parse._codeE('cdEditorCard');
    var wb = rz.closest ? rz.closest('.cd-wb') : null;
    var startH = term ? term.offsetHeight : 150;
    var lastY = startY, raf = null;
    if (wb) wb.classList.add('cd-dragging');
    var apply = function() {
      raf = null;
      // 方案 A：拖拽只改外层面板的 maxHeight；范围 [32px, 60vh]（与 CSS 约束一致）
      //   绝对不改 height、不改 transform（transform 只负责展开/收起切换）
      var col = rz.closest ? rz.closest('.cd-center-col') : null;
      var colH = col ? col.offsetHeight : 800;
      var min = 32;
      var max = Math.round(colH * 0.6);  // 60vh ≈ cd-center-col 高度的 60%
      var panelHeight = Math.max(min, Math.min(max, startH - (lastY - startY)));
      parse._codeState.termH = panelHeight;
      if (term) {
        // 只改 style.maxHeight，这是方案 A 指令的明确要求；同时确保处于展开态（没有 collapsed）
        term.style.maxHeight = panelHeight + 'px';
        term.classList.remove('collapsed');
      }
    };
    var onMove = function(ev) {
      lastY = ev.clientY;
      if (!raf) raf = requestAnimationFrame(apply);
    };
    var onUp = function() {
      if (raf) { cancelAnimationFrame(raf); raf = null; }
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      if (wb) wb.classList.remove('cd-dragging');
      // 松手后编辑器精确刷新一次
      try { if (parse._codeState.editor) setTimeout(function(){ parse._codeState.editor.refresh(); }, 20); } catch(e) {}
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  });
};

// 工作目录 = 当前任务的「求解」文件夹（优先），无则回退项目根
//   与写作面板解耦：代码工作台用自己独立的 _codeState.activeProject（在代码模式里加载任务才设置），
//   写作面板加载任务不影响这里。
parse._codeProjectRoot = function() {
  var p = parse._codeState && parse._codeState.activeProject;
  return (p && p.path) ? String(p.path).replace(/[\\/]+$/, '') : '';
};
parse._codeWorkDir = function() {
  var root = parse._codeProjectRoot();
  if (!root) return '';
  var sep = root.indexOf('\\') !== -1 ? '\\' : '/';
  return root + sep + '求解';
};

/* ═══════════════════ 左栏：文件管理（加载求解文件夹 + 增删文件） ═══════════════════ */
// 标题栏最左显示项目名（照搬 LaTeX 编辑器 _writeRenderTabs 的项目名实现：>5字滚动）
parse._codeUpdateTaskName = function() {
  var el = parse._codeE('cdTaskName');
  if (!el) return;
  var p = parse._codeState && parse._codeState.activeProject;
  if (!p) { el.style.display = 'none'; return; }
  el.style.display = '';
  el.className = 'cd-editor-taskname' + (String(p.name || '').length > 5 ? ' scroll' : '');
  el.innerHTML = '<span class="cd-editor-taskname-inner">' + parse._esc(p.name || '') + '</span>';
};

parse._codeRefreshFiles = function() {
  var body = parse._codeE('cdFilesBody');
  if (!body) return;
  parse._codeUpdateTaskName();
  var solve = parse._codeWorkDir();
  var root = parse._codeProjectRoot();
  if (!solve && !root) { body.innerHTML = '<div class="cd-empty">右键空白处「加载任务」</div>'; return; }
  if (!window.electronAPI || !window.electronAPI.readDirectoryTree) { body.innerHTML = '<div class="cd-empty">文件服务不可用</div>'; return; }
  var render = function(res, dir) {
    // readDirectoryTree 返回 { success, tree: { children } }，树在 res.tree
    var children = res && res.tree ? res.tree.children : null;
    if (!children || !children.length) { body.innerHTML = '<div class="cd-empty">（空文件夹）</div>'; return; }
    parse._codeState.currentRoot = dir;
    body.innerHTML = parse._codeRenderTree(children);
    body.querySelectorAll('.cd-dir').forEach(function(d) { d.addEventListener('click', function() { d.classList.toggle('open'); }); });
  };
  var tryRead = function(dir) {
    if (!dir) return Promise.resolve(null);
    return window.electronAPI.readDirectoryTree(dir, 5).then(function(res) {
      if (!res || res.success === false) return null;
      return { res: res, dir: dir };
    }).catch(function() { return null; });
  };
  // 优先求解文件夹，其次项目根
  tryRead(solve).then(function(ok) {
    if (ok) { render(ok.res, ok.dir); return; }
    if (root && root !== solve) {
      tryRead(root).then(function(ok2) {
        if (ok2) render(ok2.res, ok2.dir);
        else body.innerHTML = '<div class="cd-empty">（空文件夹）</div>';
      });
    } else {
      body.innerHTML = '<div class="cd-empty">（空文件夹）</div>';
    }
  });
};

parse._codeRenderTree = function(nodes) {
  // 完整渲染（不截断）：递归返回子级 HTML，保证二级/三级目录内容正常显示
  var html = '';
  (nodes || []).forEach(function(n) {
    var title = parse._escAttr2(n.path || (n.name || ''));
    if (n.type === 'directory') {
      // 开/闭双文件夹图标
      html += '<div class="cd-fnode cd-dir" data-path="' + parse._escAttr2(n.path) + '" data-name="' + parse._escAttr2(n.name) + '" title="' + title + '" oncontextmenu="parse._codeCtxMenu(event, this)">' +
        '<span class="cd-folder-ico">' +
          '<span class="cd-folder-closed">' + parse.folderIcon(false) + '</span>' +
          '<span class="cd-folder-open">' + parse.folderIcon(true) + '</span>' +
        '</span>' +
        '<span class="cd-fnode-name">' + parse._esc(n.name) + '</span>' +
        '</div>';
      if (n.children && n.children.length) html += '<div class="cd-fchildren">' + parse._codeRenderTree(n.children) + '</div>';
    } else {
      // 当前编辑文件在树里高亮（data-path 与 currentFile 匹配）
      var fActive = (n.path === parse._codeState.currentFile);
      html += '<div class="cd-fnode cd-file' + (fActive ? ' active' : '') + '" data-path="' + parse._escAttr2(n.path) + '" data-name="' + parse._escAttr2(n.name) + '" title="' + title + '" oncontextmenu="parse._codeCtxMenu(event, this)">' +
        parse._codeIcon(n.name) +
        '<span class="cd-fnode-name">' + parse._esc(n.name) + '</span>' +
        '</div>';
    }
  });
  return html;
};

// 文件类型图标：统一用共享 vscode-icons 图标集（renderer/shared/file-icons.js，非手绘）
parse._codeFileIcons = function(name) {
  return parse.fileIcon(name);
};
parse._codeIcon = function(name) {
  var cls = 'file';
  if (/\.py$/i.test(name)) cls = 'py';
  else if (/\.(png|jpe?g|gif|svg|webp)$/i.test(name)) cls = 'img';
  else if (/\.csv$/i.test(name)) cls = 'csv';
  else if (/\.tex$/i.test(name)) cls = 'tex';
  else if (/\.(json|xml|yaml|yml)$/i.test(name)) cls = 'cfg';
  else if (/\.(md|txt)$/i.test(name)) cls = 'md';
  return '<span class="cd-ficon ' + cls + '">' + parse._codeFileIcons(name) + '</span>';
};

/* ═══════════════════ 任务加载：同步历史任务的求解文件夹 ═══════════════════ */
parse._codeLoadTaskMenu = function(anchor) {
  // 代码模块不受协作模式限制：协作中仍可打开任务列表/切换任务
  var old = document.getElementById('cdTaskDropdown');
  if (old) { old.remove(); return; }
  if (!window.electronAPI || (!window.electronAPI.listWorkspaceTasks && !window.electronAPI.scanWorkspaceProjects)) { if (parse._showToast) parse._showToast('任务服务不可用'); return; }
  // 定位：优先取调用方锚点（右键点击位置），否则挂在文件区标题栏下
  var rect;
  if (anchor && typeof anchor.left === 'number') {
    rect = { bottom: anchor.bottom, left: anchor.left };
  } else {
    var head = document.querySelector('.cd-files-col .cd-col-head');
    var hr = head ? head.getBoundingClientRect() : null;
    rect = hr ? { bottom: hr.bottom, left: hr.left } : { bottom: 40, left: 20 };
  }
  // 右边缘防溢出（下拉宽 280px）
  rect.left = Math.max(8, Math.min(rect.left, window.innerWidth - 288));
  var open = function(list) {
    var d = document.createElement('div');
    d.id = 'cdTaskDropdown';
    d.className = 'cd-task-dropdown';
    d.style.top = (rect.bottom + 4) + 'px';
    d.style.left = (rect.left) + 'px';
    if (!list.length) {
      d.innerHTML = '<div class="cd-task-empty">暂无历史任务</div>';
    } else {
      var html = '<div class="cd-task-head">选择要加载的任务（同步其「求解」文件夹）</div>';
      // 用 data-* 属性 + 事件委托，避免 JSON 双引号破坏 onclick 属性
      list.forEach(function(p) {
        var statusCls = p.status === '已完成' ? 'done' : (p.status === '已修改' || p.status === '进行中' ? 'modify' : 'todo');
        html += '<div class="cd-task-item" data-name="' + parse._escAttr2(p.name || '') + '" data-path="' + parse._escAttr2(p.path || '') + '">' +
          '<span class="cd-task-name">' + parse._esc(p.name || '') + '</span>' +
          '<span class="cd-task-status ' + statusCls + '">' + parse._esc(p.status || '') + '</span>' +
          '</div>';
      });
      d.innerHTML = html;
      // 事件委托：点击任务项 → 加载
      d.addEventListener('click', function(ev) {
        var item = ev.target.closest ? ev.target.closest('.cd-task-item') : null;
        if (!item) return;
        parse._codeLoadTask(item.getAttribute('data-name'), item.getAttribute('data-path'));
      });
    }
    document.body.appendChild(d);
    setTimeout(function() {
      document.addEventListener('mousedown', function h(e) {
        if (!d.contains(e.target)) { d.remove(); document.removeEventListener('mousedown', h); }
      });
    }, 0);
  };
  // 优先直接扫描工作区目录（不依赖 DB），兜底 scanWorkspaceProjects
  if (window.electronAPI.listWorkspaceTasks) {
    window.electronAPI.listWorkspaceTasks().then(function(r) {
      var list = (r && r.success && r.tasks) || [];
      if (list.length) open(list);
      else if (window.electronAPI.scanWorkspaceProjects) {
        window.electronAPI.scanWorkspaceProjects().then(function(r2) {
          open((r2 && r2.success && r2.projects) || []);
        }).catch(function() { open([]); });
      } else open([]);
    }).catch(function() { open([]); });
  } else {
    window.electronAPI.scanWorkspaceProjects().then(function(r) {
      open((r && r.success && r.projects) || []);
    }).catch(function() { open([]); });
  }
};

parse._codeLoadTask = function(name, path) {
  var d = document.getElementById('cdTaskDropdown'); if (d) d.remove();
  // 代码模块不受协作模式限制：协作中仍可切换任务/项目
  // 与写作面板解耦：代码工作台用自己的 _codeState.activeProject（不写 _writeState，
  //   也不读取写作面板当前任务）。要加载哪个任务的「求解」文件夹，在代码模式里自己选。
  parse._codeState.activeProject = { name: name, path: path };
  // 清空已打开的标签，重新加载求解目录
  parse._codeState.openTabs = []; parse._codeState.activeTab = 0; parse._codeState.currentFile = null;
  parse._codeRenderTabs();
  parse._codeRefreshFiles();
  parse._codeAppendOutput({ stream: 'sys', text: '✓ 已加载任务「' + name + '」，工作目录：求解\n' });
  if (parse._showToast) parse._showToast('已加载任务：' + name);
};

/* ═══════════════════ 右键菜单（加载任务 / 新建文件/新建文件夹/复制路径/在文件夹中显示/重命名/删除） ═══════════════════ */
parse._codeCtxIcons = {
  loadtask: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/><path d="M12 10v6"/><path d="m15 13-3 3-3-3"/></svg>',
  newfile: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><path d="M12 11v6M9 14h6"/></svg>',
  newfolder: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/><path d="M12 10v6M9 13h6"/></svg>',
  copypath: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>',
  reveal: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>',
  rename: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M17 3a2.83 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5z"/></svg>',
  del: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>',
};

parse._codeCtxMenu = function(e, node) {
  e.preventDefault();
  e.stopPropagation();
  var old = document.getElementById('cdCtxMenu');
  if (old) old.remove();
  var path = node ? node.getAttribute('data-path') : '';
  var name = node ? node.getAttribute('data-name') : '';
  var isDir = node ? node.classList.contains('cd-dir') : false;
  var base = parse._codeState.currentRoot || '';
  // 新建目标目录：文件夹→该文件夹；文件→其父目录；空白→当前根
  var newDir = '';
  if (node) {
    if (isDir) newDir = path;
    else { var sep2 = path.indexOf('\\') !== -1 ? '\\' : '/'; newDir = path.substring(0, path.lastIndexOf(sep2)); }
  } else {
    newDir = base;
  }
  var menu = document.createElement('div');
  menu.id = 'cdCtxMenu';
  menu.className = 'cd-ctx-menu';
  menu.style.left = Math.min(e.clientX, window.innerWidth - 220) + 'px';
  menu.style.top = Math.min(e.clientY, window.innerHeight - 250) + 'px';

  // 只有右键「文件」才显示顶部信息区（显示文件名字，不是路径）；文件夹/空白处不显示
  if (node && !isDir) {
    var head = document.createElement('div');
    head.className = 'cd-ctx-head';
    head.innerHTML = '<span class="cd-ctx-head-label">文件</span><span class="cd-ctx-head-name" title="' + parse._escAttr2(name) + '">' + parse._esc(name) + '</span>';
    menu.appendChild(head);
    menu.appendChild(document.createElement('div')).className = 'cd-ctx-sep';
  }

  var mkItem = function(label, icon, fn, cls) {
    var el = document.createElement('div');
    el.className = 'cd-ctx-item' + (cls ? ' ' + cls : '');
    el.innerHTML = '<span class="cd-ctx-ic">' + (icon || '') + '</span><span>' + label + '</span>';
    el.addEventListener('click', function() { fn(); parse._codeCloseCtx(); });
    return el;
  };
  menu.appendChild(mkItem('加载任务', parse._codeCtxIcons.loadtask, function() { parse._codeLoadTaskMenu({ bottom: e.clientY, left: e.clientX }); }));
  menu.appendChild(document.createElement('div')).className = 'cd-ctx-sep';
  menu.appendChild(mkItem('新建文件', parse._codeCtxIcons.newfile, function() { parse._codeNewFileIn(newDir); }));
  menu.appendChild(mkItem('新建文件夹', parse._codeCtxIcons.newfolder, function() { parse._codeNewFolderIn(newDir); }));
  menu.appendChild(document.createElement('div')).className = 'cd-ctx-sep';
  menu.appendChild(mkItem('复制路径', parse._codeCtxIcons.copypath, function() { parse._codeCopyPath(path); }));
  menu.appendChild(mkItem('在文件夹中显示', parse._codeCtxIcons.reveal, function() { parse._codeReveal(path); }));
  menu.appendChild(mkItem('重命名', parse._codeCtxIcons.rename, function() { parse._codeRename(path); }));
  menu.appendChild(mkItem('删除', parse._codeCtxIcons.del, function() { parse._codeDeleteNode(path); }, 'danger'));
  document.body.appendChild(menu);
  setTimeout(function() {
    document.addEventListener('mousedown', function h2(ev) {
      if (!menu.contains(ev.target)) { menu.remove(); document.removeEventListener('mousedown', h2); }
    });
  }, 0);
};

parse._codeCloseCtx = function() {
  var m = document.getElementById('cdCtxMenu');
  if (m) m.remove();
};

/* ── 自定义输入框（Electron 不支持 window.prompt，用模态框替代） ── */
parse._codePrompt = function(title, placeholder, cb, initial) {
  parse._codeClosePrompt();
  var d = document.createElement('div');
  d.id = 'cdNamePrompt'; d.className = 'dw-modal'; d.style.display = 'flex';
  d.innerHTML = '<div class="dw-modal-box dw-prompt-box">' +
    '<div class="dw-modal-head"><span class="dw-modal-title">' + parse._esc(title) + '</span>' +
      '<button class="dw-btn" onclick="parse._codeClosePrompt()">✕</button></div>' +
    '<div class="dw-modal-body"><input id="cdNamePromptInput" class="dw-prompt-input" type="text" placeholder="' + parse._esc(placeholder || '') + '" autocomplete="off" maxlength="60"></div>' +
    '<div class="dw-modal-foot">' +
      '<button class="dw-btn" onclick="parse._codeClosePrompt()">取消</button>' +
      '<button class="dw-btn dw-btn-primary" id="cdNamePromptOk">确定</button>' +
    '</div></div>';
  document.body.appendChild(d);
  var done = false;
  var finish = function(ok) {
    if (done) return; done = true;
    var val = ok ? (d.querySelector('#cdNamePromptInput').value || '').trim() : '';
    d.remove(); parse._codePromptFinish = null;
    cb(val || null);
  };
  parse._codePromptFinish = finish;
  var input = d.querySelector('#cdNamePromptInput');
  if (initial) input.value = initial;
  input.addEventListener('keydown', function(e) { if (e.key === 'Enter') { e.preventDefault(); finish(true); } else if (e.key === 'Escape') { finish(false); } });
  d.querySelector('#cdNamePromptOk').addEventListener('click', function() { finish(true); });
  d.addEventListener('mousedown', function(e) { if (e.target === d) finish(false); });
  input.focus();
  if (initial) { try { input.select(); } catch(e) {} }
};
parse._codeClosePrompt = function() { if (parse._codePromptFinish) parse._codePromptFinish(false); };

/* ── 文件操作实现 ── */
parse._codeNewFileIn = function(dir) {
  var root = dir || parse._codeState.currentRoot || parse._codeWorkDir();
  if (!root) { if (parse._showToast) parse._showToast('请先加载任务'); return; }
  parse._codePrompt('新建文件', '请输入文件名（含扩展名，如 new.py）', function(name) {
    if (!name) return;
    var safe = name.replace(/[<>:"/\\|?*]/g, '_');
    if (!window.electronAPI || !window.electronAPI.writeFileContent) return;
    window.electronAPI.writeFileContent(root.replace(/[\\/]+$/, '') + '/' + safe, '').then(function(r) {
      if (parse._showToast) parse._showToast(r && r.success ? '已创建文件' : (r && r.error || '创建失败'));
      parse._codeRefreshFiles();
    });
  }, 'new.py');
};
parse._codeNewFolderIn = function(dir) {
  var root = dir || parse._codeState.currentRoot || parse._codeWorkDir();
  if (!root) { if (parse._showToast) parse._showToast('请先加载任务'); return; }
  parse._codePrompt('新建文件夹', '请输入文件夹名称', function(name) {
    if (!name) return;
    var safe = name.replace(/[<>:"/\\|?*]/g, '_');
    if (!window.electronAPI || !window.electronAPI.createFolder) return;
    window.electronAPI.createFolder(root.replace(/[\\/]+$/, '') + '/' + safe).then(function(r) {
      if (parse._showToast) parse._showToast(r && r.success ? '已创建文件夹' : (r && r.error || '创建失败'));
      parse._codeRefreshFiles();
    });
  }, '新文件夹');
};
parse._codeRename = function(path) {
  var sep = path.indexOf('\\') !== -1 ? '\\' : '/';
  var oldName = path.substring(path.lastIndexOf(sep) + 1);
  parse._codePrompt('重命名', '请输入新名称', function(name) {
    if (!name || name === oldName) return;
    var safe = name.replace(/[<>:"/\\|?*]/g, '_');
    var newPath = path.substring(0, path.lastIndexOf(sep) + 1) + safe;
    if (!window.electronAPI || !window.electronAPI.renamePath) return;
    window.electronAPI.renamePath(path, newPath).then(function(r) {
      if (parse._showToast) parse._showToast(r && r.success ? '已重命名' : (r && r.error || '重命名失败'));
      parse._codeRefreshFiles();
    });
  }, oldName);
};
// 复制路径 = 复制相对当前求解目录的相对路径
parse._codeCopyPath = function(path) {
  var base = parse._codeState.currentRoot || parse._codeWorkDir() || '';
  var rel = path;
  if (base) {
    var nb = base.replace(/[\\/]+$/, '');
    if (path.indexOf(nb) === 0) rel = path.substring(nb.length + 1);
  }
  navigator.clipboard.writeText(rel).then(function() { if (parse._showToast) parse._showToast('已复制路径：' + rel); });
};
parse._codeReveal = function(path) {
  var sep = path.indexOf('\\') !== -1 ? '\\' : '/';
  var dir = path;
  // 若路径以扩展名结尾（是文件）→ 打开其所在目录；文件夹 → 打开自身
  if (/\.\w{1,8}$/.test(path)) dir = path.substring(0, path.lastIndexOf(sep));
  if (window.electronAPI && window.electronAPI.openInFinder) window.electronAPI.openInFinder(dir);
};
parse._codeDeleteNode = function(path) {
  var d = document.getElementById('cdCtxMenu'); if (d) d.remove();
  if (!window.confirm('确定删除该文件/文件夹吗？此操作不可恢复。')) return;
  if (!window.electronAPI || !window.electronAPI.deletePath) return;
  window.electronAPI.deletePath(path).then(function(r) {
    if (parse._showToast) parse._showToast(r && r.success ? '已删除' : (r && r.error || '删除失败'));
    parse._codeRefreshFiles();
  });
};

/* 单击文件 → 打开（自动识别类型） */
document.addEventListener('click', function(e) {
  var f = e.target.closest ? e.target.closest('.cd-file') : null;
  if (!f) return;
  parse._codeOpenFile(f.getAttribute('data-path'), f.getAttribute('data-name'));
}, true);

/* ═══════════════════ 打开文件（代码 / 图片 / CSV / 文本） ═══════════════════ */
parse._codeOpenFile = function(path, name) {
  var s = parse._codeState;
  var ext = (name || '').split('.').pop().toLowerCase();
  var isImage = /^(png|jpe?g|gif|svg|webp|bmp)$/.test(ext);
  var isCsv = ext === 'csv' || ext === 'tsv';
  // 所有打开的文件都进标签栏（文件卡片），图片/表格也在标题栏显示
  var existing = s.openTabs.findIndex(function(t){ return t.path === path; });
  if (existing !== -1) { s.activeTab = existing; parse._codeSwitchTab(existing); return; }
  if (!window.electronAPI || !window.electronAPI.readFileContent) return;
  window.electronAPI.readFileContent(path).then(function(r) {
    if (!r || !r.success) { if (parse._showToast) parse._showToast('读取失败'); return; }
    var tab = { path: path, name: name || 'untitled', text: r.text || '', type: isImage ? 'image' : (isCsv ? 'csv' : 'code') };
    if (isImage) tab.dataUrl = (r.binary && r.binary.dataUrl) || r.dataUrl || '';
    s.openTabs.push(tab); s.activeTab = s.openTabs.length - 1; s.currentFile = path;
    parse._codeRenderTabs();
    parse._codeSwitchTab(s.activeTab);
  }).catch(function(){});
};

// 中间编辑器 vs 预览 切换
parse._codeShowEditor = function() {
  var pre = parse._codeE('cdPreviewPane');
  var ta = parse._codeE('cdEditorArea');
  if (pre) pre.style.display = 'none';
  var cm = parse._codeState.editor;
  if (cm) { cm.getWrapperElement().style.display = ''; setTimeout(function(){ cm.refresh(); }, 40); }
  if (ta) ta.style.display = 'none';
};
parse._codeShowPreview = function(html, name) {
  var pre = parse._codeE('cdPreviewPane');
  var body = parse._codeE('cdPreviewBody');
  var cm = parse._codeState.editor;
  if (pre) pre.style.display = 'flex';
  if (cm) cm.getWrapperElement().style.display = 'none';
  if (body) body.innerHTML = html || '';
  // Ctrl+滚轮缩放 + 鼠标拖动
  if (body && !body._zoomBound) {
    body._zoomBound = true;
    body._zoomScale = 1;
    body._panX = 0; body._panY = 0; body._dragging = false;
    body.addEventListener('wheel', function(e) {
      if (!e.ctrlKey) return;
      e.preventDefault();
      var img = body.querySelector('img');
      if (!img) return;
      body._zoomScale = Math.max(0.1, Math.min(10, body._zoomScale * (e.deltaY < 0 ? 1.1 : 0.9)));
      img.style.transform = 'translate(' + body._panX + 'px,' + body._panY + 'px) scale(' + body._zoomScale + ')';
      img.style.transformOrigin = 'center center';
      var caption = body.querySelector('.cd-preview-caption');
      if (caption) caption.textContent = (name || '') + ' (' + Math.round(body._zoomScale * 100) + '%)';
    }, { passive: false });
    body.addEventListener('mousedown', function(e) {
      if (e.button !== 0) return;
      var img = body.querySelector('img');
      if (!img || body._zoomScale <= 1) return;
      body._dragging = true;
      body._dragStartX = e.clientX - body._panX;
      body._dragStartY = e.clientY - body._panY;
      body.style.cursor = 'grabbing';
      e.preventDefault();
    });
    document.addEventListener('mousemove', function(e) {
      if (!body._dragging) return;
      var img = body.querySelector('img');
      if (!img) return;
      body._panX = e.clientX - body._dragStartX;
      body._panY = e.clientY - body._dragStartY;
      img.style.transform = 'translate(' + body._panX + 'px,' + body._panY + 'px) scale(' + body._zoomScale + ')';
    });
    document.addEventListener('mouseup', function() {
      if (body._dragging) { body._dragging = false; body.style.cursor = ''; }
    });
    body.addEventListener('dblclick', function() {
      var img = body.querySelector('img');
      if (!img) return;
      body._zoomScale = 1; body._panX = 0; body._panY = 0;
      img.style.transform = '';
      var caption = body.querySelector('.cd-preview-caption');
      if (caption) caption.textContent = name || '';
    });
  }
};

/* ═══════════════════ Markdown 渲染模式（打开 .md 时运行按钮变渲染） ═══════════════════ */
parse._codeRunIcon = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polygon points="5 3 19 12 5 21 5 3"/></svg>';
parse._codeRenderIcon = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-4-5H9z"/><circle cx="13" cy="11.5" r="2.5"/><path d="m15.5 14 2.5 2.5"/></svg>';
parse._codeEditIcon = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M17 3a2.83 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5z"/></svg>';

// 切换运行按钮 ⇄ 渲染按钮
parse._codeSetMdMode = function(on) {
  var btn = parse._codeE('cdRunBtn');
  if (!btn) return;
  parse._codeState.mdRender = false;
  if (on) {
    btn.onclick = function() { parse._codeToggleMdRender(); };
    btn.title = '渲染 Markdown（点击切换预览/编辑）';
    btn.innerHTML = parse._codeRenderIcon;
    btn.classList.add('render-mode');
  } else {
    btn.onclick = function() { parse._codeRun(); };
    btn.title = '运行 Ctrl+Enter';
    btn.innerHTML = parse._codeRunIcon;
    btn.classList.remove('render-mode');
  }
};

// 根据当前文件类型设置「运行/停止」按钮可用性：
//   .py 代码文件 → 运行 + 停止都可用；.md → 运行（渲染）可用、停止置灰；其余（图片/表格/数据等）→ 都置灰
//   三个按钮始终都在（保存/运行/停止），宽度恒定；不适用时置灰不可点（.na），而不是隐藏。
parse._codeSetFileActions = function(name) {
  var runBtn = parse._codeE('cdRunBtn'), stopBtn = parse._codeE('cdStopBtn');
  var ext = (name || '').split('.').pop().toLowerCase();
  var isCode = ext === 'py' || ext === 'pyw';
  var isMd = ext === 'md';
  if (runBtn) {
    runBtn.style.visibility = 'visible';
    var runUsable = isCode || isMd;
    runBtn.disabled = !runUsable;
    runBtn.classList.toggle('na', !runUsable);
  }
  if (stopBtn) {
    stopBtn.style.visibility = 'visible';
    var stopUsable = isCode;
    stopBtn.disabled = !stopUsable;
    stopBtn.classList.toggle('na', !stopUsable);
  }
};

// 渲染 Markdown 为可读文本 / 回到编辑
parse._codeToggleMdRender = function() {
  var s = parse._codeState;
  var btn = parse._codeE('cdRunBtn');
  if (!s.mdRender) {
    var text = s.editor ? s.editor.getValue() : '';
    var html = (typeof parse._renderMarkdown === 'function') ? parse._renderMarkdown(text) : '<pre>' + parse._esc(text) + '</pre>';
    parse._codeShowPreview('<article class="cd-md-render">' + html + '</article>', 'markdown 预览');
    s.mdRender = true;
    if (btn) { btn.innerHTML = parse._codeEditIcon; btn.title = '回到编辑'; }
  } else {
    parse._codeShowEditor();
    s.mdRender = false;
    if (btn) { btn.innerHTML = parse._codeRenderIcon; btn.title = '渲染 Markdown'; }
  }
};

/* ═══════════════════ CSV 表格编辑区 ═══════════════════ */
parse._codeShowCsvEditor = function(path, name, text) {
  var sep = /\.tsv$/i.test(name) ? '\t' : ',';
  var rows = parse._codeParseCsv(text, sep);
  parse._codeState.csv = { path: path, name: name, rows: rows, sep: sep, dirty: false };
  var pre = parse._codeE('cdPreviewPane');
  var body = parse._codeE('cdPreviewBody');
  var cm = parse._codeState.editor;
  if (pre) pre.style.display = 'flex';
  if (cm) cm.getWrapperElement().style.display = 'none';
  if (!body) return;
  // 类似任务卡片：不单独加标题栏/保存按钮，直接渲染表格（保存走 Ctrl+S）
  var html = '<div class="cd-csv-editor"><div class="cd-csv-scroll"><table class="cd-csv-table">';
  // 表头
  if (rows.length) {
    html += '<thead><tr>';
    rows[0].forEach(function(c, ci) {
      html += '<th><input data-r="0" data-c="' + ci + '" value="' + parse._escAttr2(c) + '"></th>';
    });
    html += '</tr></thead>';
  }
  // 数据行
  html += '<tbody>';
  for (var i = 1; i < rows.length; i++) {
    html += '<tr>';
    for (var j = 0; j < rows[i].length; j++) {
      html += '<td><input data-r="' + i + '" data-c="' + j + '" value="' + parse._escAttr2(rows[i][j]) + '"></td>';
    }
    html += '</tr>';
  }
  html += '</tbody></table></div></div>';
  body.innerHTML = html;
  // 编辑标记 dirty
  body.querySelectorAll('.cd-csv-table input').forEach(function(inp) {
    inp.addEventListener('input', function() { parse._codeState.csv.dirty = true; });
  });
};

// 简单 CSV/TSV 解析（支持引号字段）
parse._codeParseCsv = function(text, sep) {
  sep = sep || ',';
  var rows = [];
  var row = [], field = '', inQ = false;
  for (var i = 0; i < text.length; i++) {
    var ch = text[i];
    if (inQ) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; }
        else inQ = false;
      } else field += ch;
    } else {
      if (ch === '"') inQ = true;
      else if (ch === sep) { row.push(field); field = ''; }
      else if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && text[i + 1] === '\n') i++;
        row.push(field); field = '';
        if (row.length) { rows.push(row); row = []; }
      } else field += ch;
    }
  }
  if (field.length || row.length) { row.push(field); rows.push(row); }
  return rows;
};

// 保存 CSV 表格
parse._codeCsvSave = function() {
  var csv = parse._codeState.csv;
  if (!csv) return;
  var body = parse._codeE('cdPreviewBody');
  if (!body) return;
  var rows = [];
  var thead = body.querySelectorAll('.cd-csv-table thead tr');
  if (thead.length) {
    var hdr = [];
    thead[0].querySelectorAll('input').forEach(function(inp) { hdr.push(inp.value); });
    rows.push(hdr);
  }
  body.querySelectorAll('.cd-csv-table tbody tr').forEach(function(tr) {
    var r = [];
    tr.querySelectorAll('input').forEach(function(inp) { r.push(inp.value); });
    rows.push(r);
  });
  var text = parse._codeToCsv(rows, csv.sep);
  if (!window.electronAPI || !window.electronAPI.writeFileContent) return;
  window.electronAPI.writeFileContent(csv.path, text).then(function(r) {
    if (parse._showToast) parse._showToast(r && r.success ? '已保存表格' : (r && r.error || '保存失败'));
    if (r && r.success) parse._codeState.csv.dirty = false;
  });
};
parse._codeToCsv = function(rows, sep) {
  sep = sep || ',';
  return rows.map(function(row) {
    return row.map(function(c) {
      var s = String(c == null ? '' : c);
      if (/[",\n\r\t]/.test(s)) s = '"' + s.replace(/"/g, '""') + '"';
      return s;
    }).join(sep);
  }).join('\n');
};

// 当前编辑文件在左侧文件树里高亮（打开/切换标签后同步，不重读目录树）
parse._codeMarkActiveFile = function() {
  var body = parse._codeE('cdFilesBody');
  if (!body) return;
  var cur = parse._codeState.currentFile;
  body.querySelectorAll('.cd-file').forEach(function(item) {
    item.classList.toggle('active', item.getAttribute('data-path') === cur);
  });
};

parse._codeSwitchTab = function(i) {
  var s = parse._codeState;
  if (!s.openTabs[i]) return;
  var t = s.openTabs[i];
  s.activeTab = i; s.currentFile = t.path;
  parse._codeRenderTabs();
  // 左侧文件树同步高亮当前文件（与标签高亮对应）
  if (parse._codeMarkActiveFile) parse._codeMarkActiveFile();
  if (t.type === 'image') {
    // 图片 → 中间预览
    parse._codeShowPreview('<div class="cd-preview-img"><img src="' + t.dataUrl + '" alt=""><div class="cd-preview-caption">' + parse._esc(t.name) + '</div></div>', t.name);
  } else if (t.type === 'csv') {
    // 表格 → 可编辑表格
    parse._codeShowCsvEditor(t.path, t.name, t.text);
  } else {
    // 代码 → 编辑器
    var ext = (t.name || '').split('.').pop().toLowerCase();
    var mode = 'python';
    if (ext === 'tex') mode = 'stex';
    else if (!/^(py)$/.test(ext)) mode = ext === 'json' ? { name: 'javascript', json: true } : 'text';
    parse._codeShowEditor();
    if (parse._codeState.editor) {
      try { parse._codeState.editor.setOption('mode', mode); } catch(e) {}
      parse._codeState.editor.setValue(t.text); parse._codeState.editor.clearHistory(); parse._codeState.dirty = false;
    }
    var ph = parse._codeE('cdEditorPh'); if (ph) ph.style.display = 'none';
    parse._codeSetMdMode(/\.md$/i.test(t.name || ''));
  }
  // 按当前文件类型显隐运行/停止按钮（非代码/非 md 只留保存）
  parse._codeSetFileActions(t.name || '');
};
parse._codeCloseTab = function(i) {
  var s = parse._codeState;
  if (i < 0 || i >= s.openTabs.length) return;
  s.openTabs.splice(i, 1);
  if (s.openTabs.length === 0) {
    s.currentFile = null; s.activeTab = 0;
    parse._codeShowEditor();
    if (parse._codeState.editor) { parse._codeState.editor.setValue(''); parse._codeState.editor.clearHistory(); }
    var ph = parse._codeE('cdEditorPh'); if (ph) ph.style.display = 'flex';
    parse._codeSetFileActions(''); // 无文件：只保留保存
    // 所有文件标签关闭 → 项目自然退出（与写作面板一致）
    parse._codeUnloadProject();
  } else {
    if (s.activeTab >= s.openTabs.length) s.activeTab = s.openTabs.length - 1;
    parse._codeSwitchTab(s.activeTab);
  }
  parse._codeRenderTabs();
};

// 退出当前项目：清空工作目录与活动项目，文件栏回到「点击加载」
parse._codeUnloadProject = function() {
  var s = parse._codeState;
  s.currentRoot = '';
  s.csv = null;
  s.activeProject = null;   // 只清代码工作台自己的项目，不影响写作面板
  parse._codeSetMdMode(false);
  parse._codeRefreshFiles();
  parse._codeAppendOutput({ stream: 'sys', text: '\n已退出项目（右键文件区「加载任务」可载入其它任务）\n' });
};
parse._codeRenderTabs = function() {
  var s = parse._codeState;
  var bar = parse._codeE('cdTabs');
  if (!bar) return;
  if (!s.openTabs.length) { bar.innerHTML = '<span class="cd-tabs-empty">未打开文件</span>'; return; }
  var html = '';
  s.openTabs.forEach(function(t, i) {
    var active = i === s.activeTab;
    // 标签 = 文件卡片：带文件类型图标 + 名称 + 关闭
    //   脏点（未保存标记）只在确实 dirty 时占位，平时不渲染，避免把「图标-文件名」间距撑大
    html += '<div class="cd-tab' + (active ? ' active' : '') + '" onclick="parse._codeSwitchTab(' + i + ')" title="' + parse._escAttr2(t.name || '') + '">' +
      '<span class="cd-tab-ic">' + parse._codeIcon(t.name || '') + '</span>' +
      '<span class="cd-tab-name">' + parse._esc(t.name) + '</span>' +
      '<span class="cd-tab-close" onclick="event.stopPropagation();parse._codeCloseTab(' + i + ')">×</span>' +
      '</div>';
  });
  bar.innerHTML = html;
  // 标签栏边缘渐隐（溢出时，等布局稳定再算）
  if (parse._applyTabBarFade) setTimeout(function() { parse._applyTabBarFade(bar); }, 0);
  // 左侧文件树同步高亮当前文件（打开/切换/关闭后保持一致）
  if (parse._codeMarkActiveFile) parse._codeMarkActiveFile();
};
parse._codeNew = function() {
  var s = parse._codeState;
  s.openTabs.push({ path: null, name: 'untitled.py', text: '' });
  s.activeTab = s.openTabs.length - 1; s.currentFile = null;
  parse._codeRenderTabs();
  parse._codeShowEditor();
  if (parse._codeState.editor) { try { parse._codeState.editor.setOption('mode', 'python'); } catch(e) {} parse._codeState.editor.setValue(''); parse._codeState.editor.clearHistory(); parse._codeState.dirty = false; parse._codeState.editor.focus(); }
  parse._codeSetMdMode(false);
};
parse._codeSave = function() {
  var s = parse._codeState;
  // CSV 表格正在编辑 → 保存表格
  if (s.csv && s.csv.dirty) { parse._codeCsvSave(); return; }
  if (!parse._codeState.editor) return;
  var tab = s.openTabs[s.activeTab];
  var content = parse._codeState.editor.getValue();
  if (tab && tab.path && window.electronAPI) {
    window.electronAPI.writeFileContent(tab.path, content).then(function(r){
      parse._codeState.dirty = false; parse._codeRenderTabs();
      parse._showToast ? parse._showToast(r && r.success ? '已保存' : '保存失败') : null;
    });
  } else {
    var wd = parse._codeState.currentRoot || parse._codeWorkDir() || parse._codeProjectRoot();
    if (!wd) { if (parse._showToast) parse._showToast('请先加载一个任务'); return; }
    if (window.electronAPI && window.electronAPI.saveFileDialog) window.electronAPI.saveFileDialog('code.py').then(function(p){
      // saveFileDialog 返回 { canceled, filePath }；用户已确认的另存为路径视为可信，跳过白名单拦截
      if (p && !p.canceled && p.filePath) window.electronAPI.writeFileContent(p.filePath, content, { trusted: true }).then(function(r) {
        if (r && r.success && tab) { tab.path = p.filePath; s.dirty = false; s.currentFile = p.filePath; parse._codeRenderTabs(); }
        parse._showToast ? parse._showToast(r && r.success ? (r.path ? ('已保存：' + r.path) : '已保存') : ('保存失败' + (r && r.error ? '：' + r.error : ''))) : null;
      });
    });
  }
};

/* ═══════════════════ 运行 ═══════════════════ */
parse._codeRun = function() {
  if (!parse._codeState.editor || parse._codeState.running) return;
  var code = parse._codeState.editor.getValue();
  if (!code.trim()) { parse._codeAppendOutput({ stream: 'err', text: '请输入代码\n' }); return; }
  parse._codeAppendOutput({ stream: 'sys', text: '\n▶ 运行中…\n' });
  parse._codeSetRunning(true);
  var wd = parse._codeState.currentRoot || parse._codeWorkDir() || parse._codeProjectRoot() || undefined;
  // 传入当前编辑文件路径：让主进程把临时脚本写到同目录，`__file__` 相对路径（数据/结果）能正确解析
  var curPath = parse._codeState.currentFile || undefined;
  if (!window.electronAPI || !window.electronAPI.codeRun) { parse._codeAppendOutput({ stream: 'err', text: '[运行失败] 代码运行服务不可用\n' }); parse._codeSetRunning(false); parse._codeSetStatusError(); return; }
  window.electronAPI.codeRun({ code: code, cwd: wd || undefined, path: curPath, timeoutMs: 120000 }).then(function(r) {
    parse._codeSetRunning(false);
    if (r && !r.success && r.error) {
      parse._codeAppendOutput({ stream: 'err', text: '\n[错误] ' + r.error + '\n' });
      parse._codeSetStatusError();
    } else {
      parse._codeAppendOutput({ stream: 'sys', text: '\n✓ 运行结束（退出码 ' + (r ? r.code : '?') + '）\n' });
    }
    parse._codeSnapshotRun(r);
    if (parse._codeState.editor) parse._codeState.editor.focus();
  }).catch(function(e) {
    parse._codeSetRunning(false);
    parse._codeSetStatusError();
    parse._codeAppendOutput({ stream: 'err', text: '\n[运行失败] ' + (e && e.message || e) + '\n' });
  });
};
parse._codeStop = function() {
  if (parse._codeState.runId && window.electronAPI) window.electronAPI.codeStop(parse._codeState.runId);
  parse._codeAppendOutput({ stream: 'sys', text: '\n■ 已停止\n' });
  parse._codeSetRunning(false);
};
parse._codeSetRunning = function(run) {
  parse._codeState.running = run;
  var runBtn = parse._codeE('cdRunBtn'), stopBtn = parse._codeE('cdStopBtn');
  var status = parse._codeE('cdRunStatus');
  if (runBtn) {
    runBtn.disabled = run;
    runBtn.classList.toggle('compiling', run);
    // 替换按钮内容：运行中显示转圈SVG，结束恢复播放三角
    if (run) {
      runBtn.innerHTML = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" style="animation:cdRunSpin .7s linear infinite"><path d="M21 12a9 9 0 1 1-6.219-8.56"/></svg>';
    } else {
      runBtn.innerHTML = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polygon points="5 3 19 12 5 21 5 3"/></svg>';
    }
  }
  if (stopBtn) stopBtn.disabled = !run;
  if (status) status.innerHTML = run ? '<span class="cd-dot run"></span>运行中' : '<span class="cd-dot idle"></span>就绪';
};
parse._codeSetStatusError = function() {
  var status = parse._codeE('cdRunStatus');
  if (status) status.innerHTML = '<span class="cd-dot err"></span>失败';
};
parse._codeUpdateStatus = function() {
  var status = parse._codeE('cdRunStatus');
  if (!status || parse._codeState.running) return;
  status.innerHTML = '';
};
parse._codeAppendOutput = function(data) {
  var out = parse._codeE('cdRunOutput');
  if (!out) return;
  if (data && data.id) parse._codeState.runId = data.id;
  var text = data ? data.text : '';
  // textarea 模式：直接追加到 value
  out.value = (out.value || '') + text;
  // 输出上限（2MB）：截断最旧内容
  if (out.value.length > 2000000) out.value = out.value.slice(-2000000);
  out.scrollTop = out.scrollHeight;
};
parse._codeClearOutput = function() {
  var out = parse._codeE('cdRunOutput');
  if (out) out.value = '';
};

// 终端展开 / 收起（照搬写作编译输出逻辑）
parse._codeToggleTerminal = function() {
  var bar = parse._codeE('cdTerminal');
  var btn = parse._codeE('cdTerminalToggle');
  if (!bar) return;
  var on = bar.classList.toggle('expanded');
  parse._codeState.terminalOpen = on;
  if (btn) btn.style.transform = on ? '' : 'rotate(180deg)';
  if (parse._codeState.editor) setTimeout(function(){ parse._codeState.editor.refresh(); }, 50);
};


// 运行结束后快照到右栏「输出记录」，并扫描本次运行产生的图片/表格产物
parse._codeSnapshotRun = function(r) {
  var out = parse._codeE('cdRunOutput');
  var text = out ? (out.value || out.textContent || '') : '';
  var time = new Date();
  var hh = String(time.getHours()).padStart(2, '0') + ':' + String(time.getMinutes()).padStart(2, '0') + ':' + String(time.getSeconds()).padStart(2, '0');
  var ok = !r || r.success;
  var entry = { time: hh, ok: ok, code: r ? r.code : '?', text: text.slice(-2000), artifacts: [] };
  parse._codeState.runHistory.push(entry);
  if (parse._codeState.runHistory.length > 50) parse._codeState.runHistory.shift();
  parse._codeRenderHistory();
  // 异步扫描本次运行的输出产物（运行期间修改的 图片/CSV/Excel）
  var root = parse._codeState.currentRoot || (typeof parse._codeWorkDir === 'function' ? parse._codeWorkDir() : null);
  if (root && window.electronAPI && window.electronAPI.scanOutputFiles) {
    var since = Date.now() - 120000; // 最近 2 分钟内
    window.electronAPI.scanOutputFiles(root, since).then(function(res) {
      if (res && res.success && res.files && res.files.length) {
        entry.artifacts = res.files.slice(0, 20);
        parse._codeRenderHistory();
      }
    }).catch(function() {});
  }
};
parse._codeRenderHistory = function() {
  var body = parse._codeE('cdOutputBody');
  if (!body) return;
  var list = parse._codeState.runHistory;
  if (!list.length) { body.innerHTML = '<div class="cd-empty">运行代码后，每次输出会记录在这里</div>'; return; }
  var html = '';
  for (var i = list.length - 1; i >= 0; i--) {
    var h = list[i];
    var firstLine = (h.text.split('\n').filter(function(l){ return l.trim(); })[0] || '(空输出)').slice(0, 40);
    html += '<div class="cd-his-item ' + (h.ok ? 'ok' : 'fail') + '" onclick="this.classList.toggle(\'open\')">' +
      '<div class="cd-his-head"><span class="cd-his-time">' + h.time + '</span><span class="cd-his-status">' + (h.ok ? '✓ 完成' : '✗ 异常') + '（退出码 ' + h.code + '）</span></div>' +
      '<div class="cd-his-summary">' + parse._esc(firstLine) + '</div>';
    if (h.artifacts && h.artifacts.length) {
      html += '<div class="cd-his-art-label">本次输出产物（' + h.artifacts.length + '）</div>';
      html += '<div class="cd-his-artifacts">';
      h.artifacts.forEach(function(a) {
        var isImg = /\.(png|jpe?g|gif|svg|webp)$/i.test(a.name);
        var isTbl = /\.(csv|xlsx?)$/i.test(a.name);
        html += '<div class="cd-art-card" data-path="' + parse._escAttr2(a.path) + '" data-name="' + parse._escAttr2(a.name) + '" title="点击在中间打开">' +
          (isImg ? '<span class="cd-art-ic img">' + parse._codeFileIcons(a.name) + '</span>' : (isTbl ? '<span class="cd-art-ic tbl">' + parse._codeFileIcons(a.name) + '</span>' : '<span class="cd-art-ic">' + parse._codeFileIcons(a.name) + '</span>')) +
          '<span class="cd-art-name">' + parse._esc(a.name) + '</span>' +
          '</div>';
      });
      html += '</div>';
    }
    html += '<pre class="cd-his-detail">' + parse._esc(h.text) + '</pre>' +
      '</div>';
  }
  body.innerHTML = html;
  body.querySelectorAll('.cd-art-card').forEach(function(card) {
    card.addEventListener('click', function(e) {
      e.stopPropagation();
      parse._codeOpenFile(card.getAttribute('data-path'), card.getAttribute('data-name'));
    });
  });
};

parse._esc = function(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function(c){ return { '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]; }); };
parse._escAttr = function(s) { return String(s || '').replace(/'/g, "\\'").replace(/\\/g, '/'); };
// HTML 属性安全转义（保留路径原样，供 getAttribute 读回真实值）
parse._escAttr2 = function(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/'/g, '&#39;');
};

// ── 扩展注册（改造追加）──
// 原 code.js 内容保持不变；以下把自身注册为基座扩展。
// 基座通过 file:// 协议注入本 main.js 后，window.parse._codeInit 即可被 write.js 的 _writeSwitchMode 调用。
(function() {
  window.parseExtension = window.parseExtension || {};
  window.parseExtension.code = {
    id: 'code',
    activate: function(api, hostEl) {
      if (typeof parse._codeInit === 'function') parse._codeInit();
    },
    deactivate: function() {
      // 切走时停止运行中的 Python 进程（如有）
      try {
        if (parse._codeState && parse._codeState.running && parse._codeState.runId) {
          if (window.electronAPI && window.electronAPI.codeStop) {
            window.electronAPI.codeStop(parse._codeState.runId);
          }
        }
      } catch (e) {}
    }
  };
  try { console.log('[ext] code 已注册'); } catch (e) {}
})();
