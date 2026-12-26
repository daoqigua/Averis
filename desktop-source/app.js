/* SPDX-License-Identifier: AGPL-3.0-only */
// Copyright (C) 2026 Averis authors — 核心代码采用 MIT License，第三方声明见 NOTICE / LICENSING.md

/* Averis 前端交互 —— 零依赖，直接运行。桥接逻辑全部在 bridge.js。
   v2.0：SVG 图标体系 · 实时会话搜索 · 删除可撤销 · 主题持久化 ·
         发送态联动 · 图表提示 · 拖入附件 · Ctrl+K · 修复欢迎态克隆 */
(function () {
  'use strict';

  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var bridge = window.AverisBridge;

  if (window.electronAPI || navigator.userAgent.indexOf('Electron') >= 0) {
    document.documentElement.classList.add('is-electron');
  }

  // ---------- SVG 图标库（替代 emoji，统一 1.7 线宽） ----------
  var P = {
    chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>',
    flask: '<path d="M9 3h6M10 3v6l-5 9a2 2 0 0 0 1.8 3h10.4A2 2 0 0 0 19 18l-5-9V3" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/><path d="M7.5 15h9" stroke="currentColor" stroke-width="1.7"/>',
    bolt: '<path d="M13 2L4 14h6l-1 8 9-12h-6z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>',
    clip: '<path d="M21 11.5l-8.8 8.8a5 5 0 0 1-7.1-7.1l9.2-9.2a3.4 3.4 0 1 1 4.8 4.8l-9.2 9.2a1.8 1.8 0 0 1-2.5-2.5l8.5-8.5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>',
    file: '<path d="M6 3h8l4 4v14H6z" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M14 3v5h4" fill="none" stroke="currentColor" stroke-width="1.7"/>',
    code: '<path d="M8 6l-5 6 5 6M16 6l5 6-5 6" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>',
    book: '<path d="M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>',
    table: '<rect x="3" y="4" width="18" height="16" rx="2" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M3 10h18M9 10v10" stroke="currentColor" stroke-width="1.7"/>',
    check: '<path d="M20 6L9 17l-5-5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>',
    info: '<circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M12 11v5M12 8h.01" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
    trash: '<path d="M4 7h16M9 7V5h6v2M6 7l1 13h10l1-13" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>',
    sun: '<path d="M12 3v2m0 14v2M3 12h2m14 0h2M5.6 5.6l1.4 1.4m10 10l1.4 1.4m0-12.8L17 7M7 17l-1.4 1.4" stroke="currentColor" stroke-width="1.6" fill="none" stroke-linecap="round"/><circle cx="12" cy="12" r="4" fill="none" stroke="currentColor" stroke-width="1.6"/>',
    moon: '<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/>',
    spark: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/>',
    target: '<circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" stroke-width="1.6"/><circle cx="12" cy="12" r="3.4" fill="none" stroke="currentColor" stroke-width="1.6"/>',
    coin: '<circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M12 7v10M9.5 9.5h4a1.8 1.8 0 0 1 0 3.6h-3a1.8 1.8 0 0 0 0 3.6h4" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>',
    cal: '<rect x="3" y="5" width="18" height="16" rx="2" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M3 10h18M8 3v4M16 3v4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>',
    open: '<path d="M14 4h6v6M20 4l-9 9M18 13v6H5V6h6" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>',
    sliders: '<path d="M4 7h10M18 7h2M4 17h4M12 17h8" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/><circle cx="16" cy="7" r="2.2" fill="none" stroke="currentColor" stroke-width="1.7"/><circle cx="10" cy="17" r="2.2" fill="none" stroke="currentColor" stroke-width="1.7"/>',
    users: '<circle cx="9" cy="8" r="3" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M3.5 19c0-3 2.5-5 5.5-5s5.5 2 5.5 5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/><path d="M16 8.5a2.6 2.6 0 1 1 1.8 4.5M17.5 14.4c2 .6 3.2 2.2 3.2 4.6" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>',
    globe: '<circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M3 12h18M12 3c2.8 2.6 4.2 5.6 4.2 9s-1.4 6.4-4.2 9c-2.8-2.6-4.2-5.6-4.2-9s1.4-6.4 4.2-9z" fill="none" stroke="currentColor" stroke-width="1.7"/>',
    hash: '<path d="M9 3L7 21M17 3l-2 18M4 8h17M3 16h17" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>',
    cpu: '<rect x="6" y="6" width="12" height="12" rx="2" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M10 10h4v4h-4z" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M9 3v3M15 3v3M9 18v3M15 18v3M3 9h3M3 15h3M18 9h3M18 15h3" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>',
    folder: '<path d="M3 7h6l2 2h10v9H3z" fill="none" stroke="currentColor" stroke-width="1.7"/>',
    undo: '<path d="M8 5L3 10l5 5M3 10h11a6 6 0 0 1 6 6v2" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>',
    redo: '<path d="M16 5l5 5-5 5M21 10H10a6 6 0 0 0-6 6v2" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>',
    alignL: '<path d="M4 6h16M4 10h10M4 14h16M4 18h10" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>',
    alignC: '<path d="M4 6h16M7 10h10M4 14h16M7 18h10" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>',
    quote: '<path d="M10 8c-3 0-5 2-5 5v3h5v-5H7c0-2 1-3 3-3zM20 8c-3 0-5 2-5 5v3h5v-5h-3c0-2 1-3 3-3z" fill="currentColor" stroke="none"/>',
    image: '<rect x="3" y="5" width="18" height="14" rx="2" fill="none" stroke="currentColor" stroke-width="1.7"/><circle cx="9" cy="10" r="1.6" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M5 17l5-5 3 3 4-4 2 2" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>',
    save: '<path d="M5 3h11l3 3v15H5zM8 3v5h7V3M8 21v-7h8v7" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>',
    stop: '<rect x="7" y="7" width="10" height="10" rx="1.5" fill="currentColor" stroke="none"/>',
    play: '<path d="M8 5l11 7-11 7z" fill="currentColor" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/>',
    gear: '<circle cx="12" cy="12" r="3.2" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M12 2.8v2.6M12 18.6v2.6M2.8 12h2.6M18.6 12h2.6M5.4 5.4l1.9 1.9M16.7 16.7l1.9 1.9M18.6 5.4l-1.9 1.9M7.3 16.7l-1.9 1.9" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>',
    terminal: '<path d="M4 17l6-5-6-5M12 19h8" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>',
    chev: '<path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>',
    refresh: '<path d="M20 11a8 8 0 1 0-2.3 6.3M20 5v6h-6" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>',
    expand: '<path d="M8 3H5a2 2 0 0 0-2 2v3M21 8V5a2 2 0 0 0-2-2h-3M3 16v3a2 2 0 0 0 2 2h3M16 21h3a2 2 0 0 0 2-2v-3" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>',
    download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>',
    edit: '<path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>'
  };
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; });
  }
  function svg(name, size) {
    return '<svg viewBox="0 0 24 24" width="' + (size || 16) + '" height="' + (size || 16) + '" aria-hidden="true">' + (P[name] || P.file) + '</svg>';
  }
  // select 赋值前先确保 option 存在：持久化的自定义模型/模板不在预设列表时，
  //   直接 .value= 会静默落空（selectedIndex=-1），导致配置显示与实际不一致。
  function ensureOption(sel, val) {
    if (!sel || val == null || val === '') return;
    // 只对真正的 <select> 补 option；#setApiModel 是 input+datalist，直接赋值即可（此处曾误判导致启动抛错）
    if (String(sel.tagName).toUpperCase() !== 'SELECT' || !sel.options) return;
    var v = String(val);
    var has = Array.prototype.some.call(sel.options, function (o) { return o.value === v; });
    if (!has) { var o = document.createElement('option'); o.value = v; o.textContent = v; sel.appendChild(o); }
  }
  var FILE_ICON = { tex: 'file', py: 'code', xlsx: 'table', pdf: 'file', word: 'file', code: 'code', data: 'table', img: 'file' };

  // ---------- 轻提示（支持图标与撤销动作） ----------
  var toastTimer;
  function toast(msg, opts) {
    opts = opts || {};
    if (window.AverisNextWorkbench?.notice && !opts.action) {
      return window.AverisNextWorkbench.notice(msg, opts.tone || (opts.icon === 'check' ? 'success' : 'info'));
    }
    var el = $('#toast');
    el.innerHTML = svg(opts.icon || 'info', 16) + '<span>' + esc(msg) + '</span>' +
      (opts.action ? '<button class="toast-action" type="button">' + esc(opts.action) + '</button>' : '');
    el.classList.add('show');
    if (opts.action && opts.onAction) {
      $('.toast-action', el).addEventListener('click', function () {
        opts.onAction(); el.classList.remove('show'); clearTimeout(toastTimer);
      });
    }
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove('show'); }, opts.action ? 5000 : 2200);
  }

  // ---------- 导航 ----------
  function switchView(v) {
    $$('.rail-item[data-view], #navResources').forEach(function (b) {
      var active = b.id === 'navResources' ? v === 'resources' : b.dataset.view === (v === 'models' ? 'me' : v === 'editor' ? 'workbench' : v);
      b.classList.toggle('active', active);
      if (active) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    });
    $$('.view').forEach(function (s) { s.classList.toggle('active', s.id === 'view-' + v); });
    if (v === 'me') renderMeReal();   // 每次进入「我的」刷新真实用量
    if (v === 'editor') {
      edInit();
      var current = selectedSession();
      if (current && current.real && current.path && !sameProjectPath(current.path, edProject && edProject.path)) edAttachProject({ name:current.title,path:current.path });
    }
    if (v === 'workbench') loadRealSessions(); // 回工作台刷新真实任务历史
  }
  $$('.rail-item[data-view]').forEach(function (btn) {
    btn.addEventListener('click', function () { switchView(btn.dataset.view==='me'?'models':btn.dataset.view); });
  });
  $('#btnAvatar').addEventListener('click', function () { switchView('me'); });
  $('#btnGoWorkbench').addEventListener('click', function () { switchView('workbench'); $('#chatInput').focus(); });
  $('#btnHelp').addEventListener('click', function () { toast('Averis：新建项目 → 添加资料 → 对话处理 → 核对成果。资源库用于查找图表参考；设置用于管理模型连接。', { icon: 'info' }); });
  // 顶栏模型徽标：未配置时直接进入 API 配置，已配置时也作为快捷入口
  $('#topModelChip').addEventListener('click', function () { openApiSettings(); });
  $('#topModelChip').addEventListener('keydown', function (e) {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openApiSettings(); }
  });

  // ---------- 主题（持久化 + 图标切换） ----------
  var THEME_KEY = 'averis.theme';
  function applyTheme(mode) {
    document.documentElement.setAttribute('data-theme', mode);
    $('#btnTheme').innerHTML = svg(mode === 'dark' ? 'sun' : 'moon', 17);
    $('#btnTheme').setAttribute('aria-label', mode === 'dark' ? '切换到浅色' : '切换到深色');
    $('#setTheme').value = mode === 'dark' ? '深色' : '浅色';
    // Electron 壳内：同步原生窗口按钮底色，避免深色下右上角出现白块
    if (window.electronAPI && typeof window.electronAPI.setTitleBarTheme === 'function') {
      window.electronAPI.setTitleBarTheme(mode);
    }
  }
  function toggleTheme() {
    var next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    applyTheme(next);
    try { localStorage.setItem(THEME_KEY, next); } catch (e) {}
    toast(next === 'dark' ? '已切换深色' : '已切换浅色', { icon: next === 'dark' ? 'moon' : 'sun' });
  }
  var savedTheme = 'light';
  try { savedTheme = localStorage.getItem(THEME_KEY) || 'light'; } catch (e) {}
  applyTheme(savedTheme);
  $('#btnTheme').addEventListener('click', toggleTheme);
  $('#setTheme').addEventListener('change', function () {
    var want = this.value === '深色' ? 'dark' : 'light';
    if (document.documentElement.getAttribute('data-theme') !== want) toggleTheme();
  });

  // ---------- 会话列表（实时搜索 + 删除可撤销） ----------
  var sessions = [
    { id: 's1', title: '城市共享单车夜间调度', badge: '已完成', time: '15 分钟前', icon: 'chart', demo: true },
    { id: 's2', title: '多孔膜光反射性能优化', badge: '已完成', time: '昨天', icon: 'flask', demo: true },
    { id: 's3', title: '微电网电力协调调度', badge: '求解中', time: '2 天前', icon: 'bolt', run: true, demo: true }
  ];
  var activeSessionId = null;
  var sessionQuery = '';

  function renderSessions() {
    if (window.AverisWorkspace) window.AverisWorkspace.refresh();
    var q = sessionQuery.trim().toLowerCase();
    var list = sessions.filter(function (s) { return !q || s.title.toLowerCase().indexOf(q) >= 0; });
    var box = $('#sessionList');
    if (!list.length) {
      box.innerHTML = '<div class="session-empty">' + (q ? '没有匹配「' + esc(sessionQuery.trim()) + '」的项目' : '还没有项目<br>点上方「新建」开始') + '</div>';
      return;
    }
    // 桌面端（live）里这三条是内置样例：徽标统一标「演示」，不挂假的「求解中」动画
    var isLiveNow = bridge.isLive();
    box.innerHTML = list.map(function (s) {
      var asDemo = !!(s.demo && isLiveNow);
      return '<div class="session-item' + (s.id === activeSessionId ? ' active' : '') + '" data-id="' + esc(s.id) + '" role="button" tabindex="0">' +
        '<span class="si-ico">' + svg(s.icon, 16) + '</span><div class="si-body">' +
        '<div class="si-title">' + esc(s.title) + '</div>' +
        '<div class="si-meta"><span class="si-badge' + (s.run && !asDemo ? ' run' : '') + '">' + esc(asDemo ? '演示' : s.badge) + '</span>' + esc(s.time) + '</div>' +
        (s.real && s.path ? '<div class="si-path" title="' + esc(s.path) + '">' + esc(s.path) + '</div>' : '') +
        '</div><button class="si-del" data-del="' + esc(s.id) + '" title="' + (s.real ? '从列表移除（磁盘文件保留）' : '删除会话') + '" aria-label="删除会话">' + svg('trash', 14) + '</button></div>';
    }).join('');

    $$('.session-item', box).forEach(function (el) {
      function activate() { activateSession(el.dataset.id); }
      el.addEventListener('click', function (e) { if (!e.target.closest('.si-del')) activate(); });
      el.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); activate(); } });
    });
    $$('.si-del', box).forEach(function (b) {
      b.addEventListener('click', function (e) {
        e.stopPropagation();
        if (busy()) { toast('请先停止当前任务，再移除会话', { icon: 'info' }); return; }
        var id = b.dataset.del;
        var idx = sessions.findIndex(function (s) { return s.id === id; });
        var removed = sessions[idx];
        if (!removed) return;
        function commitRemove() {
          sessions.splice(idx, 1);
          if (removed.real) { var h = hiddenSet(); h.push(removed.id); try { localStorage.setItem(HIDE_KEY, JSON.stringify(h)); } catch (e) {} }
          var wasActive = activeSessionId === id;
          if (wasActive) {
            // Never silently target another project while the deleted task's conversation remains visible.
            activeSessionId = null;
            $('#chatFlow').innerHTML = ''; renderOutputs([]); $('#stageBar').hidden = true;
            $('#chatInput').value = ''; syncSend();
            $('#chatTitle').textContent = '开始一个新的建模任务';
            $('#topProjectChip').textContent = '未选择项目';
          }
          renderSessions(); renderRecent();
          toast('已从列表移除「' + removed.title + '」' + (removed.real ? '（磁盘文件保留）' : ''), {
            icon: 'trash', action: '撤销',
            onAction: function () {
              if (removed.real) { try { localStorage.setItem(HIDE_KEY, JSON.stringify(hiddenSet().filter(function (x) { return x !== removed.id; }))); } catch (e) {} }
              sessions.splice(Math.min(idx, sessions.length), 0, removed); renderSessions(); renderRecent();
            }
          });
        }
        if (!removed.real) { commitRemove(); return; }
        pending = true; syncSend();
        flushChatSession(removed).then(commitRemove).catch(function (err) {
          toast('会话尚未保存，未从列表移除：' + err.message, { icon: 'info' });
        }).finally(function () { pending = false; syncSend(); });
      });
    });
  }
  $('#sessionSearch').addEventListener('input', function () { sessionQuery = this.value; renderSessions(); });
  renderSessions();

  // ---------- 真实任务历史：内核 list-workspace-tasks 扫描工作区，替换内置演示样例 ----------
  var HIDE_KEY = 'averisHiddenSessions';
  var SESSION_PATH_PREFIX = 'project:';
  function hiddenSet() { try { var h = JSON.parse(localStorage.getItem(HIDE_KEY) || '[]'); return Array.isArray(h) ? h : []; } catch (e) { return []; } }
  // Directory names are only unique inside one workspace root. The normalized
  // full project path is the stable identity across refreshes and restarts.
  function normalizeProjectPath(value) {
    return String(value || '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  }
  function sessionIdForPath(value) {
    var normalized = normalizeProjectPath(value);
    return normalized ? SESSION_PATH_PREFIX + normalized : '';
  }
  function sameProjectPath(a, b) {
    var left = normalizeProjectPath(a), right = normalizeProjectPath(b);
    return !!left && left === right;
  }
  function migrateHiddenSessions(tasks) {
    var hide = hiddenSet(), next = [], changed = false;
    hide.forEach(function (value) {
      if (typeof value !== 'string' || !value) { changed = true; return; }
      if (value.indexOf(SESSION_PATH_PREFIX) === 0) {
        if (next.indexOf(value) < 0) next.push(value); else changed = true;
        return;
      }
      var matches = tasks.filter(function (t) { return t && t.dirName === value && sessionIdForPath(t.path); });
      if (matches.length === 1) {
        var id = sessionIdForPath(matches[0].path);
        if (next.indexOf(id) < 0) next.push(id); else changed = true;
        changed = true;
      } else if (matches.length > 1) {
        // A legacy basename cannot say which same-name project was removed.
        // Show all candidates rather than silently hiding unrelated work.
        changed = true;
      } else next.push(value);
    });
    if (changed) { try { localStorage.setItem(HIDE_KEY, JSON.stringify(next)); } catch (e) {} }
    return next;
  }
  var historyRequest = 0;
  function selectedSession() { return sessions.find(function (s) { return s.id === activeSessionId; }); }
  var chatSaveTimer = null;
  // The main process keeps a per-project write watermark. A renderer reload
  // must continue above it, otherwise every new snapshot would be skipped.
  var chatSaveRevision = Date.now();
  try {
    var storedChatRevision = Number(window.sessionStorage && window.sessionStorage.getItem('averisChatSaveRevision'));
    if (Number.isSafeInteger(storedChatRevision) && storedChatRevision > chatSaveRevision) chatSaveRevision = storedChatRevision;
  } catch (_) {}
  var chatDirtySignaled = false;
  var appClosing = false;
  function syncChatDirty() {
    var api = window.electronAPI;
    if (!api || typeof api.setChatDirty !== 'function') return;
    var dirty = sessions.some(function (s) { return !s.demo && !!s.chatDirty; });
    if (dirty === chatDirtySignaled) return;
    try { api.setChatDirty(dirty); chatDirtySignaled = dirty; } catch (e) {}
  }
  function scheduleChatSave() {
    var api = window.electronAPI;
    if (!api || !api.averisSaveChat) return;
    var s = selectedSession();
    if (s && !s.demo && s.real && s.path) {
      s.chatDirty = true;
      s.chatSaveRevision = ++chatSaveRevision;
      syncChatDirty();
    }
    if (chatSaveTimer) return;
    var id = activeSessionId;
    chatSaveTimer = setTimeout(function () {
      chatSaveTimer = null;
      if (activeSessionId === id) saveSessionView(undefined, true);
    }, 1500);
  }
  function chatHasClass(node, name) {
    return !!node && !!node.classList && node.classList.contains(name);
  }
  function collectChatContent(body) {
    var content = [];
    function pushText(value) {
      if (typeof value !== 'string' || !value) return;
      var last = content[content.length - 1];
      if (last && last.type === 'text') last.text += value;
      else content.push({ type: 'text', text: value });
    }
    function push(block) { content.push(block); }
    function chipBlock(chip) {
      var text = (chip.textContent || '').replace(/\s+/g, ' ').trim();
      var icon = 'sliders';
      if (text.indexOf('题目：') === 0) icon = 'file';
      else if (text.indexOf('附件资料：') === 0) icon = 'clip';
      else if (text.indexOf('例题演示') === 0) icon = 'flask';
      else if (text.indexOf('文件将按') === 0) icon = 'info';
      return { type: 'chip', text: text, icon: icon, demo: chatHasClass(chip, 'demo') };
    }
    function visit(node) {
      if (!node) return;
      if (node.nodeType === 3) { pushText(node.textContent || ''); return; }
      if (node.nodeType !== 1) return;
      if (chatHasClass(node, 'typing')) return;
      if (chatHasClass(node, 'attach-chip')) { push(chipBlock(node)); return; }
      if (chatHasClass(node, 'agent-stage')) {
        var step = node.querySelector ? node.querySelector('.stage-step') : null;
        var ico = step && step.querySelector ? step.querySelector('.step-ico') : null;
        var label = step && step.querySelector ? step.querySelector('strong') : null;
        var desc = step && step.querySelector ? step.querySelector('.step-desc') : null;
        var index = ico ? Number(ico.textContent) - 1 : -1;
        if (step && index >= 0 && index <= 4 && index % 1 === 0 && label && desc) {
          push({ type: 'stage', index: index, label: label.textContent || '', desc: desc.textContent || '' });
        } else pushText(node.textContent || '');
        return;
      }
      if (chatHasClass(node, 'wb-run-trace')) {
        var summary = node.querySelector('summary');
        if (summary) push({ type: 'paragraph', text: summary.textContent || '', tone: 'default' });
        return;
      }
      if (chatHasClass(node, 'agent-stream')) { push({ type: 'stream', text: node.textContent || '' }); return; }
      if (node.tagName === 'P') {
        var tone = 'default';
        var style = node.getAttribute ? node.getAttribute('style') || '' : '';
        var strong = node.querySelector ? node.querySelector('strong') : null;
        if (strong && strong.getAttribute) style += ' ' + (strong.getAttribute('style') || '');
        if (style.indexOf('var(--err)') >= 0) tone = 'error';
        else if (style.indexOf('var(--ok)') >= 0) tone = 'success';
        push({ type: 'paragraph', text: node.textContent || '', tone: tone });
        return;
      }
      if (node.children && node.children.length === 1 && chatHasClass(node.children[0], 'attach-chip')) {
        push(chipBlock(node.children[0])); return;
      }
      var chip = node.querySelector ? node.querySelector('.attach-chip') : null;
      if (chip && (node.textContent || '').trim() === (chip.textContent || '').trim()) { push(chipBlock(chip)); return; }
      var children = node.childNodes || [];
      for (var i = 0; i < children.length; i++) visit(children[i]);
    }
    if (body && body.childNodes) {
      for (var i = 0; i < body.childNodes.length; i++) visit(body.childNodes[i]);
    }
    if (!content.length && body && body.textContent) pushText(body.textContent);
    return content;
  }
  function collectChatMessage(node) {
    var body = node.querySelector('.msg-text');
    var message = { role: node.classList.contains('user') ? 'user' : 'ai', text: body ? body.textContent : '' };
    if (body && body.childNodes) message.content = collectChatContent(body);
    return message;
  }
  function collectChatMessages() {
    return $$('#chatFlow .msg').filter(function (node) {
      return !chatHasClass(node, 'chat-transient');
    }).map(collectChatMessage);
  }
  function collectChatMessagesFromHtml(html) {
    var root = document.createElement('div');
    root.innerHTML = html || '';
    return Array.prototype.filter.call(root.querySelectorAll('.msg'), function (node) {
      return !chatHasClass(node, 'chat-transient');
    }).map(collectChatMessage);
  }
  function renderChatContent(content) {
    if (!Array.isArray(content) || content.length > 200) throw new Error('历史可见内容格式无效');
    return content.map(function (block) {
      if (!block || typeof block !== 'object' || Array.isArray(block)) throw new Error('历史可见内容块无效');
      if (block.type === 'text') {
        if (typeof block.text !== 'string') throw new Error('历史文本内容无效');
        return '<span class="chat-text-block">' + esc(block.text) + '</span>';
      }
      if (block.type === 'stream') {
        if (typeof block.text !== 'string') throw new Error('历史流式内容无效');
        return '<div class="agent-stream">' + esc(block.text) + '</div>';
      }
      if (block.type === 'chip') {
        if (typeof block.text !== 'string' || ['file', 'clip', 'sliders', 'flask', 'info'].indexOf(block.icon) < 0 || typeof block.demo !== 'boolean') {
          throw new Error('历史附件标签无效');
        }
        return '<div><span class="attach-chip' + (block.demo ? ' demo' : '') + '">' + svg(block.icon, 12) + ' ' + esc(block.text) + '</span></div>';
      }
      if (block.type === 'stage') {
        if (!Number.isInteger(block.index) || block.index < 0 || block.index > 4 || typeof block.label !== 'string' || typeof block.desc !== 'string') {
          throw new Error('历史阶段信息无效');
        }
        return '<div class="agent-stage"><div class="stage-step active"><span class="step-ico">' + (block.index + 1) + '</span>' +
          '<div><strong>' + esc(block.label) + '</strong></div><span class="step-desc">' + esc(block.desc) + '</span></div></div>';
      }
      if (block.type === 'paragraph') {
        if (typeof block.text !== 'string' || ['default', 'success', 'error'].indexOf(block.tone) < 0) throw new Error('历史状态内容无效');
        var color = block.tone === 'error' ? 'var(--err)' : block.tone === 'success' ? 'var(--ok)' : '';
        return '<p' + (color ? ' style="color:' + color + '"' : '') + '>' + esc(block.text) + '</p>';
      }
      throw new Error('历史包含不支持的可见内容块');
    }).join('');
  }
  function saveSessionView(target, durable) {
    var s = target || selectedSession();
    var isActive = !!s && s.id === activeSessionId;
    if (isActive && chatSaveTimer) { clearTimeout(chatSaveTimer); chatSaveTimer = null; }
    if (s && !s.demo) {
      s.chatHtml = isActive ? $('#chatFlow').innerHTML : (s.chatHtml || '');
      var api = window.electronAPI;
      if (s.real && s.path && !s.historyReadFailed && api && (api.averisSaveChat || (durable && api.averisSaveChatSync))) {
        var messages = isActive ? collectChatMessages() : collectChatMessagesFromHtml(s.chatHtml);
        if (messages.length || s.chatDirty || durable) {
          var revision = ++chatSaveRevision;
          try { if (window.sessionStorage) window.sessionStorage.setItem('averisChatSaveRevision', String(revision)); } catch (_) {}
          s.chatSaveRevision = revision;
          s.chatDirty = true;
          syncChatDirty();
          s.chatSaveError = null;
          var previous = Promise.resolve(s.savePromise).catch(function () {});
          var write;
          if (durable && typeof api.averisSaveChatSync === 'function') {
            // Critical boundaries must reach the main-process atomic write before
            // the UI switches tasks, launches a model, or reports completion.
            try { write = Promise.resolve(api.averisSaveChatSync(s.path, messages, s.mode, revision)); }
            catch (e) { write = Promise.reject(e); }
          } else {
            write = previous.then(function () { return api.averisSaveChat(s.path, messages, s.mode, revision); });
          }
          s.savePromise = previous.then(function () { return write; }).then(function (r) {
            if (!r || !r.success) throw new Error((r && r.error) || '保存失败');
            if (s.chatSaveRevision === revision) { s.chatDirty = false; s.chatSaveError = null; syncChatDirty(); }
          }).catch(function (e) {
            if (s.chatSaveRevision === revision) {
              s.chatSaveError = e.message; syncChatDirty(); toast('对话未保存到磁盘：' + e.message, { icon: 'info' });
            }
          });
        }
      }
    }
    return Promise.resolve(s && s.savePromise);
  }
  function flushChatSession(s) {
    if (!s || s.demo) return Promise.resolve();
    function verifySaved() {
      if (s.chatSaveError) throw new Error('对话尚未保存到磁盘：' + s.chatSaveError);
      if (s.historyReadFailed) throw new Error('历史对话读取失败，不能确认当前内容');
      if (s.chatDirty) throw new Error('仍有对话修改尚未确认保存');
    }
    // An unchanged in-flight write already contains the latest snapshot. Waiting
    // for it avoids enqueueing a duplicate IPC write that can never be released.
    return Promise.resolve(s.savePromise).then(function () {
      if (!s.historyReadFailed && (s.chatDirty || s.chatSaveError)) {
        return Promise.resolve(saveSessionView(s, true)).then(verifySaved);
      }
      verifySaved();
    });
  }
  function prepareAppClose() {
    if (appClosing) return Promise.resolve(false);
    if(edCompiling||edExporting){toast('请等待论文编译或导出完成后再关闭',{icon:'info'});return Promise.resolve(false);}
    if (running || pending || stopping) { toast('任务正在准备、运行或收尾，请先停止并等待结束', { icon: 'info' }); return Promise.resolve(false); }
    appClosing = true; syncSend();
    var pendingChats = sessions.filter(function (s) {
      return s && !s.demo && s.real && (s.id === activeSessionId || s.savePromise || s.chatDirty || s.chatSaveError);
    });
    var editorAttempts = 0;
    function flushEditor() {
      if (edSavePending) return Promise.resolve(edSavePromise).then(function (r) {
        if (r !== true) throw new Error('编辑器保存尚未成功');
        return flushEditor();
      });
      if (!edDirty) return Promise.resolve(true);
      if (++editorAttempts > 3) throw new Error('编辑器内容仍在变化，请停止输入后重试关闭');
      return edSave(true).then(function (ok) {
        if (ok !== true) throw new Error('编辑器自动保存失败');
        return flushEditor();
      });
    }
    return Promise.all(pendingChats.map(flushChatSession)).then(flushEditor).then(function () {
      var api = window.electronAPI || {};
      try { api.setPaperDirty(false); api.setChatDirty(false); } catch (e) {}
      return Promise.resolve(api.forceCloseApp()).then(function (r) {
        if (!r || r.success === false) throw new Error((r && r.error) || '关闭请求失败');
        return true;
      });
    }).catch(function (e) {
      appClosing = false; syncSend();
      toast('自动保存失败或尚未完成，已保持窗口打开：' + e.message, { icon: 'info' });
      return false;
    });
  }
  function prepareRevisionRestore(s) {
    return flushChatSession(s).catch(function (e) {
      throw new Error(e.message + '，不能恢复版本');
    });
  }
  function addTransientMsg(text) {
    var wrap = addMsg('ai', text);
    if (wrap && wrap.classList) wrap.classList.add('chat-transient');
    return wrap;
  }
  function loadSessionHistory(s) {
    if (s.historyLoaded) return Promise.resolve();
    var api = window.electronAPI || {};
    var preserveLocalState = !!s.historyReadFailed && !!s.chatDirty;
    var skipDiskHistory = false;
    return Promise.resolve(s.savePromise).then(function () {
      if (s.chatDirty && !s.historyReadFailed) return saveSessionView(s, true);
    }).then(function () {
      if (!s.historyReadFailed && (s.chatSaveError || s.chatDirty)) {
        skipDiskHistory = true;
        toast('当前对话尚未保存，暂不加载磁盘历史：' + (s.chatSaveError || '保存未完成'), { icon: 'info' });
        return null;
      }
      return api.averisLoadChat ? api.averisLoadChat(s.path) : { success: true, found: false };
    }).then(function (r) {
      if (skipDiskHistory) return;
      if (!r || !r.success) throw new Error((r && r.error) || '无法读取对话');
      if (r.found) {
        if (!preserveLocalState && ['按要求修改', '只改论文', '重做指定小问'].indexOf(r.mode) >= 0) s.mode = r.mode;
        return r.messages;
      }
      return api.readWsStateByPath ? Promise.resolve(api.readWsStateByPath(s.path)).then(function (st) { return (st && st.chatHistory) || []; }) : [];
    }).then(function (messages) {
      if (activeSessionId !== s.id) return;
      if (!Array.isArray(messages)) throw new Error('历史对话格式无效');
      var valid = messages.filter(function (m) { return m && ['user', 'ai', 'assistant'].indexOf(m.role) >= 0 && typeof m.text === 'string'; });
      if (valid.length !== messages.length) throw new Error('历史对话包含无法识别的消息，未覆盖原记录');
      var draft = [];
      if (preserveLocalState) {
        var current = collectChatMessages();
        var baseline = Array.isArray(s.historyFailureSnapshot) ? s.historyFailureSnapshot : [];
        var baselineMatches = baseline.every(function (m, i) {
          return current[i] && current[i].role === m.role && current[i].text === m.text &&
            JSON.stringify(current[i].content) === JSON.stringify(m.content);
        });
        // If the visible prefix changed unexpectedly, preserve every visible
        // message rather than risk discarding a draft during recovery.
        draft = baselineMatches ? current.slice(baseline.length) : current;
      }
      var restored = valid.concat(draft);
      var rendered = restored.map(function (m) {
        return { role: m.role === 'user' ? 'user' : 'ai', html: m.content === undefined ? '<div class="agent-stream">' + esc(m.text) + '</div>' : renderChatContent(m.content) };
      });
      $('#chatFlow').innerHTML = '';
      if (restored.length) {
        rendered.forEach(function (m) { addMsg(m.role, m.html); });
        addTransientMsg('已恢复保存的对话记录；续改仍以原项目文件为依据，历史记录不保证等于模型的完整上下文。');
      } else {
        addTransientMsg('原任务暂无已保存的对话；输入修改要求即可在原项目继续处理，本次会读取项目文件。');
      }
      s.historyLoaded = true;
      s.historyReadFailed = false;
      delete s.historyFailureSnapshot;
      if (preserveLocalState && (draft.length || s.chatDirty)) scheduleChatSave();
    }).catch(function (e) {
      s.historyLoaded = false;
      s.historyReadFailed = true;
      if (!Array.isArray(s.historyFailureSnapshot)) {
        s.historyFailureSnapshot = activeSessionId === s.id ? collectChatMessages() : collectChatMessagesFromHtml(s.chatHtml || '');
      }
      toast('历史对话未载入，将保留原记录不覆盖：' + e.message, { icon: 'info' });
    });
  }
  function resetSessionAfterRevisionRestore(s) {
    s.chatHtml = ''; s.chatSaveError = null; s.historyReadFailed = false; s.historyLoaded = false;
    delete s.historyFailureSnapshot;
    s.artifacts = []; s.result = null;
  }
  function activateSession(id) {
    if (busy()) { toast('请先停止当前任务，再切换会话', { icon: 'info' }); return; }
    var s = sessions.find(function (x) { return x.id === id; });
    if (!s) return;
    if (window.AverisWorkspace) window.AverisWorkspace.captureDraft();
    saveSessionView(undefined, true); activeSessionId = id; modeManual = false;
    if(s.template)cfg.template=s.template;
    if (s.real && modes.indexOf(s.mode) >= 0) modeIdx = modes.indexOf(s.mode);
    switchView('workbench');
    $('#chatTitle').textContent = s.title; $('#topProjectChip').textContent = s.title;
    $('#chatFlow').innerHTML = s.chatHtml || '';
    if (!s.chatHtml) addTransientMsg(s.real
      ? '已选择原任务：' + esc(s.title) + '。输入修改要求即可在原项目继续处理；本次未加载历史对话，修改时会读取项目文件。'
      : s.draftProject?'项目草稿已就绪，可以添加资料、讨论或提交本轮任务。':'这是演示会话；真实解题请点击「新任务」。');
    $('#stageBar').hidden = true;
    renderOutputs(s.artifacts || [], !!s.demo);
    $('#chatInput').value = ''; uploads = { problem: [], data: [] }; renderAttachments();
    if (window.AverisWorkspace) window.AverisWorkspace.restoreDraft();
    renderSessions(); syncSend(); $('#chatInput').focus();
    if (s.real) {
      pending = true; syncSend();
      var language = s.lang ? Promise.resolve(s.lang) : (window.electronAPI.readFileContent
        ? Promise.resolve(window.electronAPI.readFileContent(s.path.replace(/[\\/]+$/, '') + '/求解/task-preferences.json')).then(function (r) {
          if (!r || !r.success) return null;
          var pref = JSON.parse(r.text);
          return pref.writingLang === 'en' ? 'English' : pref.writingLang === 'zh' ? '中文' : null;
        }) : Promise.resolve(null));
      var artifacts = bridge.scanProject ? bridge.scanProject(s.path).then(function (r) {
        if (activeSessionId !== s.id) return;
        s.artifacts = r.artifacts; renderOutputs(s.artifacts, false);
        if (r.warning) toast(r.warning, { icon: 'info' });
      }).catch(function (e) { toast('产物扫描失败：' + e.message, { icon: 'info' }); }) : Promise.resolve();
      return Promise.all([language.catch(function () { return null; }), loadSessionHistory(s), artifacts]).then(function (values) {
        if (activeSessionId !== s.id) return;
        var lang = values[0];
        if (lang) { s.lang = lang; cfg.lang = lang; segSet('#cfgLang', lang); renderCfgStrip(); }
        if (modes.indexOf(s.mode) >= 0) modeIdx = modes.indexOf(s.mode);
        pending = false; syncSend();
      });
    }
    return Promise.resolve();
  }
  function loadRealSessions() {
    if (!bridge.isLive() || !window.electronAPI || !window.electronAPI.listWorkspaceTasks) return;
    var request = ++historyRequest;
    return window.electronAPI.listWorkspaceTasks().then(function (r) {
      if (request !== historyRequest || !r || !Array.isArray(r.tasks)) return;
      var tasks = Array.isArray(r.tasks) ? r.tasks.filter(function (t) { return t && typeof t.path === 'string' && t.path; }) : [];
      var hide = migrateHiddenSessions(tasks);
      var old = sessions;
      var local = old.filter(function (s) {
        var id = s.path ? sessionIdForPath(s.path) : s.id;
        return (s.local || (s.real && s.id === activeSessionId)) && hide.indexOf(id) < 0;
      });
      var history = tasks.filter(function (t) {
        return hide.indexOf(sessionIdForPath(t.path)) < 0 && (t.created || (t.started !== false && t.status !== '未启动'));
      }).map(function (t) {
        var id = sessionIdForPath(t.path);
        var existing = old.find(function (s) { return sameProjectPath(s.path, t.path); });
        if (existing && local.indexOf(existing) >= 0) { if(existing.real)existing.id = id; existing.path = t.path; return existing; }
        var m = String(t.dirName || '').match(/^(.+?)_(\d{4})-(\d{2})-(\d{2})_(\d{2})-(\d{2})/);
        return Object.assign({}, existing || {}, {
          id: id, title: t.title || (m ? m[1] : t.name), badge: t.status, real: t.started!==false, path: t.path,
          draftProject:t.started===false,preparedPath:t.started===false?t.path:null,template:t.template || (existing&&existing.template),
          time: m ? (m[3] + '-' + m[4] + ' ' + m[5] + ':' + m[6]) : '',
          icon: t.status === '已完成' ? 'chart' : (t.status === '进行中' ? 'bolt' : 'flask')
        });
      });
      sessions = local.concat(history.filter(function (s) { return local.indexOf(s) < 0; }));
      // Do not auto-select history: the welcome composer must remain a new task.
      if (!sessions.some(function (s) { return s.id === activeSessionId; })) activeSessionId = null;
      renderSessions(); renderRecent();
    }).catch(function () {});
  }
  function openTaskInEditor(s) {
    if (edDirty || edSavePending || edLoading || edCompiling || edExporting) { toast('请先保存并等待编辑器操作完成，再打开其他项目', { icon: 'info' }); return false; }
    if (busy()) { toast('任务运行或收尾期间不能进入手动论文编辑，请结束当前任务后再试', { icon: 'info' }); return false; }
    if (!s || typeof s.path !== 'string' || !s.path) { toast('当前项目没有可打开的本机路径', { icon: 'info' }); return false; }
    edReturnToNext = true;
    switchView('editor');
    edInit();
    edAttachProject({ name: s.title || s.name || '项目', path: s.path, texFile: null, pdfFile: s.pdfFile || null, manualPaperEdit: !!s.manualPaperEdit });
    if(s.pdfFile)toast('已打开只读 PDF 预览。如需手动修改，请创建或导入 LaTeX 源稿。',{icon:'info'});
    return true;
  }
  loadRealSessions();

  // Ctrl+K 聚焦搜索
  document.addEventListener('keydown', function (e) {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      if (document.body.classList.contains('av-next')) return;
      e.preventDefault(); switchView('workbench'); $('#sessionSearch').focus(); $('#sessionSearch').select();
    }
  });

  // ---------- 题目 / 附件资料（分开两个入口 + 拖入） ----------
  var uploads = { problem: [], data: [] };
  var DATA_EXT = /\.(csv|xlsx|xls|json|zip|rar|7z|tsv|parquet|mat|dat)$/i;
  function slotMeta(kind) {
    return kind === 'problem'
      ? { row: '#attachRowProblem', label: '题目' }
      : { row: '#attachRowData', label: '附件资料' };
  }
  function renderAttachments() {
    ['problem', 'data'].forEach(function (kind) {
      var meta = slotMeta(kind), row = $(meta.row), list = uploads[kind];
      row.hidden = list.length === 0;
      row.innerHTML = '<span class="attach-label">' + meta.label + '</span>' + list.map(function (f, i) {
        return '<span class="attach-tag">' + svg('clip', 13) + ' ' + esc(f.name) + '<button data-kind="' + kind + '" data-i="' + i + '" aria-label="移除 ' + esc(f.name) + '">×</button></span>';
      }).join('');
      $$(meta.row + ' button').forEach(function (b) {
        b.addEventListener('click', function () { uploads[b.dataset.kind].splice(+b.dataset.i, 1); renderAttachments(); });
      });
    });
    if (typeof syncSend === 'function') syncSend();
  }
  function addFiles(fileList, kind) {
    var list = uploads[kind], n = 0, rejected = [];
    Array.prototype.forEach.call(fileList, function (f) {
      var p = '';
      try { p = (window.electronAPI && window.electronAPI.getFilePath) ? (window.electronAPI.getFilePath(f) || '') : ''; } catch (e) {}
      if (bridge.isLive() && !p) { rejected.push(f.name + '：无法取得本机路径，请重新选择'); return; }
      var existing = list.find(function (x) { return x.name.toLowerCase() === f.name.toLowerCase(); });
      if (existing) {
        if (existing.path !== p) rejected.push(f.name + '：同名文件来自不同目录，请重命名后添加');
        return;
      }
      list.push({ name: f.name, path: p }); n++;
    });
    if (rejected.length) toast('未添加：' + rejected.join('；'), { icon: 'info' });
    if (n) {
      renderAttachments();
      var where = kind === 'problem' ? '题目/' : '数据/';
      toast(bridge.isLive()
        ? '已添加 ' + n + ' 个' + (kind === 'problem' ? '题目文件' : '附件资料') + '，将复制进 ' + where
        : '已添加 ' + n + ' 个' + (kind === 'problem' ? '题目文件' : '附件资料') + '（演示模式，仅记录文件名）', { icon: 'clip' });
    } else if (!rejected.length && Array.prototype.some.call(fileList, function () { return true; })) {
      toast('这些文件已在列表中', { icon: 'info' });
    }
  }
  function bindPicker(btn, input, kind) {
    $(btn).addEventListener('click', function () { $(input).click(); });
    $(input).addEventListener('change', function () { addFiles(this.files, kind); this.value = ''; });
  }
  bindPicker('#btnAttachProblem', '#problemInput', 'problem');
  bindPicker('#btnAttachData', '#dataInput', 'data');

  var composer = $('#composer');
  ['dragenter', 'dragover'].forEach(function (ev) {
    composer.addEventListener(ev, function (e) { e.preventDefault(); composer.style.borderColor = 'var(--brand-600)'; composer.style.boxShadow = '0 0 0 3px var(--brand-100)'; });
  });
  ['dragleave', 'drop'].forEach(function (ev) {
    composer.addEventListener(ev, function (e) { e.preventDefault(); composer.style.borderColor = ''; composer.style.boxShadow = ''; });
  });
  composer.addEventListener('drop', function (e) {
    if (!e.dataTransfer || !e.dataTransfer.files || !e.dataTransfer.files.length) return;
    var docs = [], data = [];
    Array.prototype.forEach.call(e.dataTransfer.files, function (f) { (DATA_EXT.test(f.name) ? data : docs).push(f); });
    if (docs.length) addFiles(docs, 'problem');
    if (data.length) addFiles(data, 'data');
    if (!docs.length && !data.length) toast('未识别拖入的文件', { icon: 'info' });
  });

  // ---------- 模式切换 ----------
  var modes = ['按要求修改', '只改论文', '重做指定小问']; var modeIdx = 0;
  var modeManual = false; // 用户手动点过模式后，不再被提示词自动改写
  function classifyPrompt(text) {
    var t = String(text || '').trim();
    if (!t) return 'new';
    var redo = /(重做|重新做|重新算|重算|重新求解|重新建模|重新跑|重跑|换.{0,4}模型|重新出图|重新画|重画)/.test(t);
    var paperVerb = /(改|修改|调整|补充|完善|替换|更新|修正|核对|检查|润色|统一|删|去掉|加上)/.test(t);
    var paperTarget = /(论文|摘要|正文|结论|参考文献|附录|致谢|排版|格式|措辞|语言|章节|第[一二三四五六七八九十\d]+(节|章)|图\s*\d|表\s*\d)/.test(t);
    var modify = /(改|修改|调整|补充|完善|替换|更新|修正|核对|检查|重命名|删除|去掉|加上|增加|减少|统一)/.test(t);
    var solve = /(求解|建模|做一下|完成|赛题|题目|附件|数据|分析)/.test(t);
    var projectRef = /(论文|项目|上次|刚才|已有|上面|之前|这个任务|该项目|已保存)/.test(t);
    if (redo) return 'redo';
    if (paperTarget && paperVerb) return 'paper';
    if (solve && !paperTarget && !projectRef && t.length > 60) return 'new';
    if (modify && !solve) return 'modify';
    if (modify && t.length <= 160) return 'modify';
    return solve ? 'new' : 'new';
  }
  function intentModeIndex(intent) { return intent === 'paper' ? 1 : (intent === 'redo' ? 2 : (intent === 'modify' ? 0 : -1)); }
  function latestRealSession() { var list = sessions.filter(function (x) { return x.real && x.path; }); return list.length ? list[0] : null; }
  function updateIntentChip() {
    var row = $('#intentRow'), pill = $('#intentPill'), change = $('#intentChange');
    if (!row || !pill) return;
    var text = ($('#chatInput').value || '').trim();
    var s = selectedSession();
    var selReal = !!(s && s.real && s.path);
    var intent = classifyPrompt(text);
    if (busy() || !text || intent === 'new') { row.hidden = true; return; }
    var target = selReal ? s : null;
    var label = modes[intentModeIndex(intent)];
    if (!target) {
      pill.className = 'intent-pill warn';
      pill.textContent = '请先从左侧选择要修改的项目；不会自动修改最近项目';
      if (change) change.hidden = true;
      row.hidden = false;
      return;
    }
    if (change) change.hidden = false;
    pill.className = 'intent-pill';
    pill.textContent = selReal
      ? ('将按「' + label + '」修改《' + target.title + '》')
      : ('将自动选中《' + target.title + '》并按「' + label + '」修改');
    row.hidden = false;
    if (selReal && !modeManual) {
      var idx = intentModeIndex(intent);
      if (idx >= 0 && idx !== modeIdx) {
        modeIdx = idx; s.mode = modes[modeIdx];
        $('#modeLabel').textContent = modes[modeIdx];
      }
    }
  }
  function cycleMode(manual) {
    if (busy()) return;
    modeIdx = (modeIdx + 1) % modes.length;
    if (manual) modeManual = true;
    var session = selectedSession();
    if (session && session.real) {
      session.mode = modes[modeIdx];
      $('#modeLabel').textContent = modes[modeIdx];
      if (session.historyReadFailed) scheduleChatSave();
      else saveSessionView(session, true);
    }
    updateIntentChip();
    toast('任务模式：' + modes[modeIdx], { icon: 'spark' });
  }
  $('#btnMode').addEventListener('click', function () { cycleMode(true); });

  var intentChangeBtn = $('#intentChange');
  if (intentChangeBtn) intentChangeBtn.addEventListener('click', function () { cycleMode(true); });

  // ---------- 输出面板 ----------
  function renderOutputs(list, demo) {
    outputsDemo = !!demo;
    var demoBadge = $('#outputDemoBadge');
    if (demoBadge) demoBadge.hidden = !outputsDemo;
    $('#outputEmpty').hidden = list.length > 0;
    $('#outputGroups').hidden = list.length === 0;
    $('#outputCount').textContent = list.length;
    var badge = $('#outputBadge');
    if (badge) { badge.textContent = list.length; badge.hidden = !list.length || panelState.output; }
    // 打包下载只对真实项目开放；演示清单没有磁盘文件
    var allowDownload = !outputsDemo && list.length > 0;
    var dlBtn = $('#btnDownloadProject');
    if (dlBtn) {
      var cur = selectedSession();
      dlBtn.hidden = !(allowDownload && cur && cur.path);
      dlBtn.disabled = false;
      dlBtn.title = '把「求解 / 论文 / 数据 / 导出」打成一个 ZIP 下载';
    }
    var groups = {};
    list.forEach(function (f) { (groups[f.group] = groups[f.group] || []).push(f); });
    $('#outputGroups').innerHTML = Object.keys(groups).map(function (g) {
      return '<div class="out-group"><div class="out-group-title">' + esc(g) + '</div>' +
        groups[g].map(function (f) {
          var canSave = !outputsDemo && !!f.path;
          return '<div class="out-file" data-name="' + esc(f.name) + '"' + (f.path ? ' data-path="' + esc(f.path) + '"' : '') + ' role="button" tabindex="0">' +
            '<span class="of-ico ' + esc(f.type) + '">' + svg(FILE_ICON[f.type] || 'file', 16) + '</span>' +
            '<div class="of-body"><div class="of-name">' + esc(f.relativePath || f.name) + '</div><div class="of-meta">' + esc(f.size) + (outputsDemo ? ' · 演示样例' : '') + '</div></div>' +
            '<span class="of-actions">' +
              (canSave ? '<button type="button" class="of-save" title="保存副本到…" aria-label="保存副本到所选文件夹">' + svg('download', 13) + '</button>' : '') +
              '<span class="of-dl">打开' + svg('open', 12) + '</span>' +
            '</span></div>';
        }).join('') + '</div>';
    }).join('');
    $$('.out-file').forEach(function (el) {
      function open() {
        if (outputsDemo) { toast('演示产出为样例清单，未生成真实文件', { icon: 'info' }); return; }
        var p = el.dataset.path;
        if (p && window.electronAPI && typeof window.electronAPI.openInFinder === 'function') {
          // 真实产出：交给系统默认程序打开（shell.openPath）
          Promise.resolve(window.electronAPI.openInFinder(p)).then(function (r) {
            if (r && r.success === false) toast('打开失败：' + (r.error || p), { icon: 'info' });
          }).catch(function (e) { toast('打开失败：' + e.message, { icon: 'info' }); });
          return;
        }
        toast('打开：' + el.dataset.name + '（未拿到文件路径，请到工作目录中查看）', { icon: 'open' });
      }
      el.addEventListener('click', open);
      el.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } });
      var saveEl = el.querySelector('.of-save');
      if (saveEl) {
        saveEl.addEventListener('click', function (e) { e.stopPropagation(); saveOutputFile(el, saveEl); });
        saveEl.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') e.stopPropagation(); });
      }
    });
  }

  // 单个产出保存副本：走内核 download-file（选文件夹、防覆盖、复制后校验非空）
  function saveOutputFile(row, btn) {
    if (outputsDemo) { toast('演示产出为样例清单，没有可保存的真实文件', { icon: 'info' }); return; }
    if (!live || !window.electronAPI || typeof window.electronAPI.downloadFile !== 'function') {
      toast('浏览器演示模式无法保存文件；请在 Averis 桌面端使用', { icon: 'info' }); return;
    }
    var p = row.dataset.path;
    if (!p) { toast('未拿到文件路径，请到工作目录中保存', { icon: 'info' }); return; }
    if (btn && btn.disabled) return;
    if (btn) btn.disabled = true;
    return Promise.resolve(window.electronAPI.downloadFile(p, row.dataset.name)).then(function (r) {
      if (r && r.canceled) return;
      if (r && r.success) toast('已保存：' + (r.path || row.dataset.name), { icon: 'download' });
      else toast('保存失败：' + ((r && r.error) || '未知错误'), { icon: 'info' });
    }).catch(function (e) {
      toast('保存失败：' + ((e && e.message) || e), { icon: 'info' });
    }).then(function () { if (btn) btn.disabled = false; });
  }

  // 整个项目打包下载：求解 / 论文 / 结果数据 / 导出
  $('#btnDownloadProject').addEventListener('click', function () {
    var btn = this;
    var s = selectedSession();
    if (!live || !window.electronAPI || typeof window.electronAPI.downloadProject !== 'function') {
      toast('浏览器演示模式无法打包；请在 Averis 桌面端使用', { icon: 'info' }); return;
    }
    if (outputsDemo || !s || !s.path) { toast('当前没有可打包的真实项目', { icon: 'info' }); return; }
    if (btn.disabled) return;
    btn.disabled = true;
    Promise.resolve(window.electronAPI.downloadProject(s.path)).then(function (r) {
      if (r && r.canceled) return;
      if (r && r.success) toast('已打包下载：' + (r.path || '所选文件夹') + (r.fileCount ? '（' + r.fileCount + ' 个文件）' : ''), { icon: 'download' });
      else toast('打包失败：' + ((r && r.error) || '未知错误'), { icon: 'info' });
    }).catch(function (e) {
      toast('打包失败：' + ((e && e.message) || e), { icon: 'info' });
    }).then(function () { btn.disabled = false; });
  });

  // ---------- 阶段进度条 ----------
  function showStageBar(activeIndex) {
    var bar = $('#stageBar'); bar.hidden = false;
    $('#stageTrack').innerHTML = bridge.STAGES.map(function (s, i) {
      var cls = i < activeIndex ? 'done' : (i === activeIndex ? 'active' : 'wait');
      return '<div class="stage-node ' + cls + '"><span class="dot"></span>' + s.label + '</div>';
    }).join('');
  }

  // ---------- 对话流 ----------
  function addMsg(who, html) {
    var follow = chatNearEnd();
    var ws = $('#welcomeState'); if (ws) ws.style.display = 'none';
    var wrap = document.createElement('div');
    wrap.className = 'msg ' + who;
    wrap.innerHTML = '<span class="msg-avatar">' + (who === 'user' ? '我' : 'A') + '</span>' +
      '<div class="msg-body">' + (who === 'ai' ? '<div class="msg-label">Averis</div>' : '') +
      '<div class="msg-text">' + html + '</div></div>';
    $('#chatFlow').appendChild(wrap);
    followChat(follow);
    return wrap;
  }
  var running = false;
  var pending = false;       // preflight 异步间隙同步上锁，防并发提交/演示标志污染
  var stopping = false;      // abort 收尾期间拒绝新提交
  var currentTaskId = null;
  var demoTask = false;      // 本次提交是否为例题演示（不接模型）
  var outputsDemo = false;   // 当前产出清单是否为演示样例
  function chatNearEnd() {
    var flow = $('#chatFlow');
    return !flow.clientHeight || flow.scrollHeight - flow.clientHeight - flow.scrollTop < 64;
  }
  function followChat(follow) {
    var flow = $('#chatFlow');
    if (follow) flow.scrollTop = flow.scrollHeight;
    updateChatJump();
  }
  function updateChatJump() { $('#btnChatLatest').hidden = chatNearEnd(); }
  function setChatStatus(text) {
    $('#chatStatus').textContent = text;
    $('#wbComposeStatus').textContent = text;
  }
  function logToolRequest(container, name) {
    var trace = container.querySelector('.wb-run-trace');
    if (!trace) {
      container.innerHTML = '<details class="wb-run-trace"><summary></summary><ul></ul></details>';
      trace = container.querySelector('.wb-run-trace');
    }
    var list = trace.querySelector('ul'), item = document.createElement('li');
    item.textContent = name;
    list.appendChild(item);
    var count = Number(trace.dataset.count || 0) + 1;
    trace.dataset.count = count;
    if (list.children.length > 50) list.firstElementChild.remove();
    trace.querySelector('summary').textContent = '工具请求 · ' + count + ' 次' + (count > 50 ? '（最近 50 次）' : '');
  }
  function busy() { return running || pending || stopping || appClosing; }
  function syncSend() {
    $('#btnSend').disabled = busy() || (!$('#chatInput').value.trim() && !(uploads && (uploads.problem.length || uploads.data.length)));
    var s = selectedSession(), real = !!(s && s.real && s.path);
    $('#taskContext').hidden = !real;
    $('#taskPath').textContent = real ? s.path : '';
    $('#btnTaskResume').disabled = busy() || !real;
    $('#btnTaskEditor').disabled = busy() || !real;
    $('#btnTaskVersions').disabled = busy() || !real;
    $('#btnMode').disabled = busy() || !real;
    $('#wbAction').disabled = busy();
    $('#btnStop').disabled = stopping;
    $('#modeLabel').textContent = real ? ((modes && modes[modeIdx]) || '按要求修改') : '新题求解';
    $('#btnMode').title = $('#modeLabel').textContent;
    $('#btnMode').setAttribute('aria-label', '修改范围：' + $('#modeLabel').textContent);
    updateIntentChip();
  }

  function send(text, internal) {
    text = (text || '').trim();
    if (!text && uploads && (uploads.problem.length || uploads.data.length)) text = '请检查本轮上传的材料，整理目标与缺失项，说明下一步。';
    if (!text || busy()) return;
    var selected = selectedSession();
    var modifying = !!(selected && selected.real && selected.path);
    var intent = classifyPrompt(text);
    // 已选真实项目：提示词自动选择修改范围（用户手动点过模式则尊重手动）
    if (modifying && !modeManual && intent !== 'new') {
      var autoIdx = intentModeIndex(intent);
      if (autoIdx >= 0 && autoIdx !== modeIdx) {
        modeIdx = autoIdx; selected.mode = modes[modeIdx];
        $('#modeLabel').textContent = modes[modeIdx];
      }
    }
    // 修改既有成果必须明确选择目标；新建的草稿可以先讨论或核对材料。
    if (!internal && live && !demoTask && !modifying && !(selected && selected.draftProject) && intent !== 'new') {
      toast('请先在左侧选择目标项目，再提交修改。输入和附件已保留。', { icon:'info' });
      return;
    }
    if (!internal && live && !demoTask && !modifying && !(window.AverisWorkspace && window.AverisWorkspace.discussion())) {
      var _hasProblem = uploads.problem.length > 0;
      if (cfg.template !== '正大杯' && !_hasProblem && !uploads.data.length && text.replace(/\s/g, '').length < 30) {
        toast('请先点「题目」添加赛题文件；或粘贴至少 30 字的完整题面。「附件资料」是可选的数据文件。', { icon: 'info' });
        return;
      }
    }
    pending = true; syncSend();
    preflight().then(function (ok) { pending = false; if (ok && !appClosing) startSend(text); else syncSend(); })
      .catch(function () { pending = false; syncSend(); });
  }

  function startSend(text, resumeExisting) {
    if (appClosing) return;
    if (window.AverisWorkspace) window.AverisWorkspace.clearDraft();
    $('#chatInput').value = ''; syncSend();
    var isDemo = demoTask || !live;
    var session = selectedSession();
    if(isDemo && !session){session={id:'demo-'+Date.now(),title:'界面演示',demo:true,local:true};sessions.unshift(session);activeSessionId=session.id;}
    var existing = !!(!isDemo && session && session.real && session.path);
    var reusePrepared = !!(!isDemo && !existing && session && !session.real && session.preparedPath);
    resumeExisting = resumeExisting === true && existing;
    var modifying = existing && !resumeExisting;
    var failedContinuation = existing && !resumeExisting && ['失败', '待补齐', '已停止'].indexOf(session.badge) >= 0;
    if (!isDemo && !existing && !reusePrepared && !(session && session.draftProject)) {
      saveSessionView(undefined, true);
      session = { id: 'pending-' + Date.now(), title: text.slice(0, 24), badge: '准备中',
        time: '刚刚', icon: 'bolt', run: true, local: true };
      sessions.unshift(session); activeSessionId = session.id;
    }
    session.mode = modes[modeIdx];
    modeManual = false;
    var recentChat = modifying ? collectChatMessages().slice(-20) : [];
    if (!isDemo) {
      session.local = true; session.run = true; session.badge = modifying ? '修改中' : '准备中';
      sessionQuery = ''; $('#sessionSearch').value = '';
      renderSessions(); renderRecent();
    }

    // 快照：下面会清空上传列表
    var problemNames = uploads.problem.map(function (a) { return a.name; });
    var dataNames = uploads.data.map(function (a) { return a.name; });
    var attNames = problemNames.concat(dataNames);
    var attachedFiles = uploads.problem.map(function (a) { return { name: a.name, path: a.path, kind: 'problem' }; })
      .concat(uploads.data.map(function (a) { return { name: a.name, path: a.path, kind: 'data' }; }));
    var attPaths = attachedFiles.map(function (a) { return a.path; }).filter(Boolean);
    var attachmentKinds = {};
    uploads.problem.forEach(function (a) { if (a.path) attachmentKinds[a.path] = 'problem'; });
    uploads.data.forEach(function (a) { if (a.path) attachmentKinds[a.path] = 'data'; });
    var att = '';
    if (problemNames.length) att += '<div><span class="attach-chip">' + svg('file', 12) + ' 题目：' + esc(problemNames.join('、')) + '</span></div>';
    if (dataNames.length) att += '<div><span class="attach-chip">' + svg('clip', 12) + ' 附件资料：' + esc(dataNames.join('、')) + '</span></div>';
    var cfgChip = '<div><span class="attach-chip">' + svg('sliders', 12) + ' ' + esc(cfg.template + ' · ' + cfg.group + ' · ' + cfg.lang + (cfg.team ? ' · 队伍 ' + cfg.team : '')) + '</span></div>';
    if (isDemo) cfgChip += '<div><span class="attach-chip demo">' + svg('flask', 12) + ' 例题演示 · 不接模型</span></div>';
    else if (attNames.length) cfgChip += '<div><span class="attach-chip demo">' + svg('info', 12) + ' 文件将按「题目 / 附件资料」复制进 题目/ 与 数据/ 参与求解</span></div>';
    addMsg('user', esc(text) + att + cfgChip);
    followChat(true);
    if (existing) saveSessionView(session, true);
    if (failedContinuation) addMsg('ai', '继续说明：将在原项目 ' + esc(session.path) + ' 继续未完成部分；本次会调用模型并消耗模型额度。若原模型会话不可用，将依据项目文件重建上下文。');
    uploads = { problem: [], data: [] }; renderAttachments();

    running = true; syncSend();
    $('#btnSend').hidden = true; $('#btnStop').hidden = false;
    var discussionMode = !!(window.AverisWorkspace && window.AverisWorkspace.discussion());
    setChatStatus(isDemo ? '演示中' : discussionMode ? '讨论中' : modifying ? '修改中' : '求解中');
    $('#chatStatus').classList.add('running');
    $('#chatFlow').setAttribute('aria-busy', 'true');
    $('#topProjectChip').textContent = existing ? session.title : text.slice(0, 14) + (text.length > 14 ? '…' : '');
    $('#chatTitle').textContent = existing ? session.title : text.slice(0, 24) + (text.length > 24 ? '…' : '');

    var aiMsg = addMsg('ai', '<span class="typing"><span></span><span></span><span></span></span>');
    var textEl = aiMsg.querySelector('.msg-text');
    var started = false;
    var taskStarted = false;

    var cfgBlock = '[求解配置] 赛题模板：' + cfg.template + '；参赛组别：' + cfg.group + '；论文语言：' + cfg.lang +
      (cfg.team ? '；队伍号：' + cfg.team : '') + '；求解模型：' + cfg.model +
      (cfg.outDir ? '；论文生成路径：' + cfg.outDir : '') +
      '。请严格按以上配置执行本次求解与论文写作。';
    // 演示流程不写真实目录：阶段解说里去掉 outDir，避免误导为已落盘
    var reqCfg = Object.assign({}, cfg, isDemo ? { outDir: '' } : {});
    reqCfg.projectTitle=session.title;
    if (modifying) {
      cfgBlock = '[修改配置] 论文语言：' + cfg.lang + '。只修改用户指定内容，保留其余已有结果；论文语言适用于正文、摘要和图表，不要求对话改用该语言。';
      if (modeIdx === 1) cfgBlock += ' 本次范围仅论文内容与排版；不修改原始数据、求解代码或模型计算结果，若必须改动这些内容请先说明并停止。';
      if (modeIdx === 2) cfgBlock += ' 只重做用户明确指定的小问及其关联论文章节；未指明小问时先询问，不自行扩大到整题。';
    }
    currentTaskId = (isDemo ? bridge.submitDemo : bridge.submit)({ prompt: text + '\n\n' + cfgBlock, mode: modes[modeIdx], projectPath: existing ? session.path : (reusePrepared ? session.preparedPath : ''), modifyMode: modifying, resumeExisting: resumeExisting, reusePrepared: reusePrepared, discussionMode: discussionMode, recentChat: recentChat, attachments: attNames, attachmentPaths: attPaths, attachmentKinds: attachmentKinds, config: reqCfg }, function (ev) {
      var follow = chatNearEnd();
      if (window.AverisWorkspace) window.AverisWorkspace.onRunEvent(ev);
      if (ev.artifactWarning) { addMsg('ai', esc(ev.artifactWarning)); }
      if (ev.languageCheck) { addMsg('ai', esc(ev.languageCheck)); }
      if (ev.type === 'prepared' || ev.type === 'started') {
        if (!isDemo && ev.projectPath) {
          session.path = ev.projectPath;
          if (ev.type === 'started') {
            taskStarted = true; session.real = true; session.preparedPath = null;
            session.id = sessionIdForPath(ev.projectPath);
            activeSessionId = session.id;
          } else if(!existing) {
            session.real = false; session.preparedPath = ev.projectPath;
          }
          session.lang = reqCfg.lang;session.template=reqCfg.template;
          session.badge = ev.type === 'started' ? (modifying ? '修改中' : '求解中') : '准备中';
          renderSessions(); renderRecent(); syncSend();
          if (ev.type === 'started') saveSessionView(session, true);
        }
      } else if (ev.type === 'protected') {
        session.revision = ev.revision;
        toast('已保存修改前版本，可在「版本与改动」核对或恢复', { icon: 'check' });
      } else if (ev.type === 'stage') {
        if (!started) {
          textEl.innerHTML = '<div class="agent-stage"></div><div class="agent-stream"></div>';
          started = true;
        }
        showStageBar(ev.index);
        var step = '<div class="stage-step active"><span class="step-ico">' + (ev.index + 1) + '</span>' +
          '<div><strong>' + esc(ev.label) + '</strong></div>' +
          '<span class="step-desc">' + esc(bridge.STAGES[ev.index].desc) + '</span></div>';
        textEl.querySelector('.agent-stage').innerHTML = step;
        if (ev.text) textEl.querySelector('.agent-stream').appendChild(document.createTextNode(ev.text + '\n'));
      } else if (ev.type === 'text') {
        // 流式追加用 Text 节点：天然免转义，且不再每帧重建整段 innerHTML
        if (!started) { textEl.innerHTML = '<div class="agent-stage"></div><div class="agent-stream"></div>'; started = true; }
        var streamEl = textEl.querySelector('.agent-stream');
        if (streamEl) streamEl.appendChild(document.createTextNode(ev.text));
        scheduleChatSave();
      } else if(ev.type==='activity') {
        if(!started){textEl.innerHTML='<div class="agent-stage"></div><div class="agent-stream"></div>';started=true;}
        logToolRequest(textEl.querySelector('.agent-stage'), String(ev.toolName || '工具'));
        scheduleChatSave();
      } else if (ev.type === 'settling') {
        setChatStatus('收尾未确认');
        toast(ev.text, { icon: 'info' });
      } else if (ev.type === 'error') {
        textEl.innerHTML += '<p style="color:var(--err)"><strong>未完成：</strong>' + esc(String(ev.text)) + '</p>';
        if (!isDemo) {
          $('#chatInput').value=text;
          uploads={problem:attachedFiles.filter(function(a){return a.kind==='problem';}),data:attachedFiles.filter(function(a){return a.kind==='data';})};renderAttachments();
          session.run = false;
          if (!taskStarted && session.preparedPath && !existing) {
            session.real = false; session.badge = '启动失败';
            uploads = { problem: attachedFiles.filter(function (a) { return a.kind === 'problem'; }),
              data: attachedFiles.filter(function (a) { return a.kind === 'data'; }) };
            renderAttachments();
          } else {
            session.badge = ev.result && ev.result.qualityGate ? '待补齐' : '失败';
          }
          session.result = ev.result || {};
          if (ev.artifacts) { session.artifacts = ev.artifacts; renderOutputs(ev.artifacts, false); }
        }
        finish();
      } else if (ev.type === 'team-review') {
        session.run = false;
        session.badge = '待队员确认';
        session.result = ev.result || {};
        session.artifacts = ev.artifacts || [];
        renderOutputs(session.artifacts, false);
        finish(false);
      } else if (ev.type === 'done') {
        var demo = isDemo || ev.demo;
        var arts = (ev.artifacts && ev.artifacts.length) ? ev.artifacts : [];
        textEl.innerHTML += demo
          ? '<p><strong style="color:var(--ok);display:inline-flex;align-items:center;gap:5px;vertical-align:middle">' + svg('check', 14) + ' 演示完成</strong>　以上为样例求解流程，未生成真实文件，也未调用任何模型。</p>'
          : '<p><strong style="color:var(--ok);display:inline-flex;align-items:center;gap:5px;vertical-align:middle">' + svg('check', 14) + ' 执行结束</strong>　' + (arts.length ? '实际生成的文件可在「成果」页面查看。' : '未扫描到产出文件，请打开项目工作目录核实。') + '</p>';
        if (!demo) {
          var result = ev.result || {};
          textEl.innerHTML += '<p><strong>结果待人工核查</strong>：执行结束不代表论文可直接提交。质量状态：' + esc(result.qualityStatus || 'UNKNOWN') +
            '；科学验证：' + esc(result.scientificValidationStatus || 'UNKNOWN') + '。请核对题目覆盖、数据与结论，以及全文语言。</p>';
          session.result = result; session.artifacts = arts;
          session.badge = '执行结束·待核查'; session.run = false;
        }
        renderOutputs(arts, demo);
        finish(true);
        if (cfg.autoOpen) {
          if (!demo && live && session.path) {
            try { window.electronAPI.openInFinder(session.path); } catch (e) {}
          } else {
            toast(demo ? '演示模式：无真实产出目录' : '求解完成，产出目录：' + (cfg.outDir || '默认工作区'), { icon: 'folder' });
          }
        }
      }
      followChat(follow);
    });
  }

  function finish(completed) {
    var session = selectedSession();
    if (session && session.local) {
      if (session.run) session.badge = completed ? '执行完成' : '已停止';
      session.run = false; saveSessionView(undefined, true); renderSessions(); renderRecent();
    }
    running = false;
    demoTask = false;
    $('#btnSend').hidden = false; $('#btnStop').hidden = true;
    setChatStatus(session && session.badge || '就绪'); $('#chatStatus').classList.remove('running');
    $('#chatFlow').removeAttribute('aria-busy');
    if (completed) showStageBar(bridge.STAGES.length);
    currentTaskId = null;
    syncSend();
  }

  $('#btnSend').addEventListener('click', function () { send($('#chatInput').value); });
  $('#chatFlow').addEventListener('scroll', updateChatJump, { passive: true });
  $('#btnChatLatest').addEventListener('click', function () { followChat(true); $('#chatInput').focus({ preventScroll: true }); });

  $('#btnStop').addEventListener('click', function () {
    if (stopping) return;
    var id = currentTaskId;
    stopping = true; syncSend();
    setChatStatus('停止中');
    Promise.resolve(id ? bridge.abort(id) : null).then(function () {
      stopping = false; currentTaskId = null;
      if(window.AverisWorkspace)window.AverisWorkspace.onRunEvent({type:'stopped'});
      toast('已停止当前任务', { icon: 'info' }); finish();
    }).catch(function (e) {
      stopping = false; running = true; syncSend();
      setChatStatus('停止未确认');
      toast((e && e.message) || '停止未确认，请重试停止，不要启动新任务', { icon: 'info' });
    });
  });
  $('#chatInput').addEventListener('input', syncSend);
  $('#chatInput').addEventListener('keydown', function (e) {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(this.value); }
  });
  syncSend();

  // 新任务：用模板克隆，重置 display，避免旧节点 display:none 被复制
  var welcomeTemplate = $('#welcomeState').cloneNode(true);
  $('#btnNewTask').addEventListener('click', function () {
    if (busy()) { toast('请先停止当前任务，再新建任务', { icon: 'info' }); return; }
    if (window.AverisWorkspace) window.AverisWorkspace.captureDraft();
    saveSessionView(undefined, true); activeSessionId = null; modeManual = false;
    uploads = { problem: [], data: [] }; renderAttachments();
    $('#chatInput').value = ''; renderSessions(); syncSend();
    if (window.AverisWorkspace) window.AverisWorkspace.restoreDraft();
    var flow = $('#chatFlow');
    flow.innerHTML = '';
    var fresh = welcomeTemplate.cloneNode(true);
    fresh.style.display = '';
    flow.appendChild(fresh);
    $('#stageBar').hidden = true; renderOutputs([]);
    $('#chatTitle').textContent = '开始一个新的建模任务';
    $('#topProjectChip').textContent = '未选择项目';
    bindQuickCards(); $('#chatInput').focus();
  });
  $('#btnTaskResume').addEventListener('click', function () {
    var s = selectedSession();
    if (busy() || !s || !s.real || !s.path) return;
    if (!window.confirm('将在原项目继续未完成部分，先备份当前文件。恢复模型会话若不可用，将依据项目文件重建上下文；本次会继续消耗模型额度。是否继续？\n\n' + s.path)) return;
    var text = $('#chatInput').value.trim() || '请检查原任务状态和已有成果，只继续未完成部分，不重跑已完成内容；先说明当前缺口再继续。';
    pending = true; syncSend();
    preflight().then(function (ok) { pending = false; if (ok && !appClosing) startSend(text, true); else syncSend(); })
      .catch(function () { pending = false; syncSend(); });
  });
  $('#btnTaskEditor').addEventListener('click', function () {
    var s = selectedSession();
    if (!busy() && s && s.real) openTaskInEditor(s);
  });
  $('#btnCloseRevisions').addEventListener('click', function () { $('#revisionDialog').close(); });
  function showRevisionChanges(changes) {
    var d = changes || {};
    $('#revisionChanges').textContent = ['新增（恢复时撤销）：\n' + (d.added || []).join('\n'),
      '已修改：\n' + (d.modified || []).join('\n'), '已删除（恢复时找回）：\n' + (d.deleted || []).join('\n')].join('\n\n');
  }
  $('#btnTaskVersions').addEventListener('click', function () {
    var s = selectedSession(), api = window.electronAPI;
    if (busy() || !s || !s.real) return;
    if (!api || !api.averisListRevisions) { toast('当前内核尚未提供版本保护接口，请使用更新后的客户端', { icon: 'info' }); return; }
    var panel = $('#revisionDialog');
    $('#revisionSafetyNotice').textContent = '恢复期间请关闭其他编辑器、同步工具和写入进程，避免外部改写。文件系统恢复不是事务级保证；检测到并发变化时可能拒绝恢复或无法安全回滚。恢复前会先保存安全版本，失败时请按错误提示核对。';
    $('#revisionList').textContent = '正在读取本项目版本…'; $('#revisionChanges').textContent = '';
    panel.showModal(); pending = true; syncSend();
    Promise.resolve().then(function () { return api.averisListRevisions(s.path); }).then(function (r) {
      if (!r || !r.success) throw new Error((r && r.error) || '读取版本失败');
      var list = Array.isArray(r.revisions) ? r.revisions : [];
      $('#revisionList').innerHTML = list.length ? list.map(function (v, i) {
        return '<div class="revision-row"><span>' + esc(v.createdAt + ' · ' + (v.reason || '项目快照') + ' · ' + v.fileCount + ' 个文件') +
          '</span><button class="ghost-btn" data-revision="' + i + '" data-action="diff">查看改动</button><button class="ghost-btn" data-revision="' + i + '" data-action="restore">恢复此版本</button></div>';
      }).join('') : '<p>暂无备份版本。此后每次续改前会自动备份；旧成果不会被追溯伪造为历史版本。</p>';
      $$('#revisionList button').forEach(function (button) {
        button.addEventListener('click', function () {
          if (busy()) return;
          var v = list[Number(button.dataset.revision)], restore = button.dataset.action === 'restore', reactivating = false;
          pending = true; syncSend();
          Promise.resolve().then(function () {
            if (!restore) return api.averisRevisionDiff(s.path, v.id);
            return Promise.all([prepareRevisionRestore(s), prepareEditorRestore(s.path)])
              .then(function () { return api.averisRestoreRevision(s.path, v.id); });
          }).then(function (response) {
            if (response && response.cancelled) return;
            if (!response || !response.success) throw new Error((response && response.error) || '版本操作失败');
            if (restore) {
              edResetAfterRestore(s.path);
              resetSessionAfterRevisionRestore(s);
              panel.close(); toast('已恢复；恢复前的内容已另存为一个版本', { icon: 'check' });
              $('#chatFlow').innerHTML = ''; s.lang = null;
              reactivating = true; pending = false; activateSession(s.id);
            } else showRevisionChanges(response.changes);
          }).catch(function (e) { $('#revisionChanges').textContent = e.message || String(e); })
            .finally(function () { if (!reactivating) { pending = false; syncSend(); } });
        });
      });
    }).catch(function (e) { $('#revisionList').textContent = e.message || String(e); })
      .finally(function () { pending = false; syncSend(); });
  });

  $('#btnOpenFolder').addEventListener('click', function () {
    var s = selectedSession();
    var folder = s && s.path || cfg.outDir;
    if (live && folder) {
      try { window.electronAPI.openInFinder(folder); return; } catch (e) {}
    }
    toast('论文生成目录：' + (cfg.outDir || '默认工作区（可在「求解配置」中修改）'), { icon: 'folder' });
  });

  function bindQuickCards() {
    $$('.quick-card').forEach(function (c) {
      c.addEventListener('click', function () { quickStart(c.dataset.action); });
    });
  }
  // 快捷卡只做「准备动作」，绝不直接发送：避免空附件/错会话的误提交。
  //   卡片1 → 打开赛题选择；卡片2/3 → 需要已有真实项目，并预设对应任务模式。
  function quickStart(action) {
    if (busy()) { toast('请先停止当前任务，再开始新的操作', { icon: 'info' }); return; }
    if (action === 'attach-problem') {
      var picker = $('#problemInput');
      if (picker) picker.click();
      $('#chatInput').focus();
      toast('选择赛题文件后点发送即可求解；也可以直接把题面粘贴到输入框', { icon: 'info' });
      return;
    }
    var s = selectedSession();
    if (!s || !s.real || !s.path) {
      toast('请从项目列表选择目标项目后再修改。', {icon:'info'}); return;
    }
    applyQuickMode(s, action);
  }
  function applyQuickMode(s, action) {
    if (!s || activeSessionId !== s.id || busy()) return;
    modeIdx = action === 'paper' ? 1 : 2;
    s.mode = modes[modeIdx];
    $('#modeLabel').textContent = modes[modeIdx];
    saveSessionView(s, true); renderSessions();
    $('#chatInput').value = action === 'paper'
      ? '请把论文的结果部分补充验证，并检查论文中的数值是否与结果文件一致；只改论文与排版，不动求解代码和原始数据。'
      : '请重新审视问题二的模型，给出更稳妥的求解方案并重做对应图表；只重做我指定的小问。';
    syncSend(); $('#chatInput').focus();
    toast('已选择《' + s.title + '》并切换为「' + modes[modeIdx] + '」，确认后发送', { icon: 'check' });
  }
  bindQuickCards();

  // ---------- 编辑器：LaTeX 工作台 ----------
  // exe：内核写作项目（真实磁盘文件 + TinyTeX 编译 + pandoc 导出 Word）；浏览器：内存演示样例，诚实标注。
  var edInited = false, edLive = false, edProject = null, edNodes = [], edActive = null;
  var edDirty = false, edUndoStack = [], edRedoStack = [], edPdf = '', edPdfStatus = 'none', edPdfRenderSeq = 0, edCanCompile = false, edCompiling = false, edExporting = false, edLoading = false;
  var edLastPushTs = 0, edEditTimer = null, edReturnToNext = false;
  var edAutoTimer, edBrowserKey = 'averis.ed.draft.';
  var edDemo = {};
  var edBrowserAssets;
  function openBrowserPaper(project,assets={files:[]}) {
    if (edDirty || edSavePending) return false;
    edBrowserAssets=assets;
    edReturnToNext = true;
    edResetPaper();
    edBrowserKey = 'averis.ed.draft.' + (project ? project.path + '/' : '');
    edDemo = { '论文/main.tex': '\\documentclass{ctexart}\n\\usepackage{graphicx,booktabs}\n\\begin{document}\n\\section{问题分析}\n\n\\section{模型建立}\n\n\\end{document}' };
    for (var i = 0; i < localStorage.length; i++) {
      var key = localStorage.key(i);
      if (key.startsWith(edBrowserKey + '论文/')) edDemo[key.slice(edBrowserKey.length)] = localStorage.getItem(key);
    }
    switchView('editor');
    edNodes = Object.keys(edDemo).map(function (rel) {
      var name = rel.split('/').pop();
      return { rel:rel, path:'demo:'+rel, name:name, type:edType(name), dir:'论文' };
    });
    $('#edPaperProjectName').textContent = project ? project.name : '浏览器草稿';
    edOpen(edNodes[0]);
    return true;
  }
  function edType(name) {
    var e = (name.split('.').pop() || '').toLowerCase();
    return e === 'tex' ? 'tex' : e === 'py' ? 'py' : e === 'xlsx' || e === 'csv' ? 'xlsx' : e === 'pdf' ? 'pdf' : 'file';
  }
  function edSetStatus(cls, text) { var p = $('#edStatus'); p.className = 'ed-pill ' + cls + (cls === 'run' ? ' av-loading' : ''); p.textContent = text; }
  function edLog(msg, cls) {
    const box=$('#edHistory'),line=document.createElement('div');
    const follow=box.scrollTop+box.clientHeight>=box.scrollHeight-8;
    if(cls)line.className=cls;
    line.innerHTML='<span class="lg-t">'+new Date().toTimeString().slice(0,8)+'</span> '+esc(msg);
    box.appendChild(line);
    while(box.children.length>400)box.firstChild.remove();
    if(follow)box.scrollTop=box.scrollHeight;
  }
  function edLogOpen(open) {
    $('#edLog').hidden=!open;
    $('#edConsoleToggle').setAttribute('aria-expanded',String(open));
    if(open&&!$('#edHistory').hidden)$('#edHistory').scrollTop=$('#edHistory').scrollHeight;
  }
  function edRaw(show){
    $('#edIssues').hidden=show;
    $('#edHistory').hidden=!show;
    $('#edRawToggle').textContent=show?'返回摘要':'原始日志';
    if(show)$('#edHistory').scrollTop=$('#edHistory').scrollHeight;
    window.AverisMotion?.enter($(show?'#edHistory':'#edIssues'),'translateY(3px)',145);
  }
  function edReport(title,detail,action,run){
    $('#edKeys').hidden=true;
    delete $('#edReport').dataset.main;
    delete $('#edReport').dataset.blocked;
    $('#edSummary').textContent=title;
    const button=$('#edReportAction');
    button.hidden=!action;button.textContent=action||'';button.onclick=run||null;
    $('#edIssues').textContent=detail;
    $('#edIssues').scrollTop=0;
    delete $('#edIssues').dataset.edited;
    edMarkIssues();
    $('#edRawToggle').hidden=false;
    edRaw(false);
  }
  // Only jump to a unique project file. Never open a path supplied by a compiler log.
  function edIssueFile(name){
    if(!name)return edActive;
    const path=name.replace(/\\/g,'/').replace(/^\.\//,'');
    const tex=edNodes.filter(n=>n.type==='tex');
    const files=tex.filter(n=>n.rel===path||n.path.replace(/\\/g,'/')===path);
    if(!files.length)files.push(...tex.filter(n=>n.rel.endsWith('/'+path)));
    return files.length===1?files[0]:null;
  }
  function edDiagnostics(text){
    const issues=$('#edIssues'),seen=new Set();
    let pending='',lastRef;
    for(const line of text.split(/\r?\n/)){
      const ref=line.match(/^\s*(?:error:\s*)?(.+?\.tex):(\d+):\s*(.*)/i);
      const loc=line.match(/^\s*(?:l\.|line\s+)(\d+)\b/i);
      if(/^!/.test(line)){pending=line.slice(1).trim();continue;}
      if(!ref&&!loc)continue;
      // TeX can echo the same error as both file:line and l.N.
      const row=Number(ref?ref[2]:loc[1]),file=edIssueFile(ref?.[1]);
      const message=ref?.[3]||pending||line.trim(),normalized=message.replace(/\.$/,'');
      if(loc&&lastRef?.row===row&&(!pending||lastRef.normalized===normalized)){
        lastRef=null;pending='';continue;
      }
      lastRef=ref?{row,normalized}:null;pending='';
      const name=file?.rel||ref?.[1]||'未知文件',key=name+':'+row+':'+message;
      if(!row||seen.has(key))continue;
      seen.add(key);
      let hint='';
      if(/Undefined control sequence/i.test(message))hint='检查命令拼写和导言区引入的宏包';
      else if(/Missing \$ inserted/i.test(message))hint='检查数学模式的起止符及下划线';
      else if(/Missing \}|Extra \}|Runaway argument/i.test(message))hint='检查本行及前文的花括号是否配对';
      const item=document.createElement('div');
      item.className='lg-err';
      item.innerHTML='<button type="button"><span></span><span>'+esc(message)+(hint?'<small>'+hint+'</small>':'')+'</span></button>';
      const jump=item.firstChild;
      jump.firstChild.textContent=name+' · '+row+' 行';
      if(!file){
        jump.disabled=true;jump.lastChild.append('（未匹配到唯一源文件）');
      }else{
        jump.dataset.rel=file.rel;jump.dataset.line=row;
        jump.onclick=()=>{
          const source=edNodes.find(n=>n.rel===file.rel);
          if(!source)return toast('当前项目未找到该文件');
          if(edLoading)return;
          if(edActive?.rel!==source.rel&&(edDirty||edSavePending))return toast('请先保存当前文件，再跳转到其他章节。',{icon:'info'});
          if($('#edIssues').hidden)edRaw(false);
          issues.querySelector('[aria-current]')?.removeAttribute('aria-current');
          jump.setAttribute('aria-current','true');
          jump.scrollIntoView({block:'nearest'});
          if(edActive?.rel===source.rel)edJumpLine(row-1);else edOpen(source,row-1);
        };
      }
      issues.append(item);
    }
    edMarkIssues();
    return seen.size;
  }
  function edMarkIssues(){
    for(const line of $$('#edGutter .has-error'))line.classList.remove('has-error');
    if($('#edIssues').hasAttribute('data-edited'))return;
    for(const b of $$('#edIssues button[data-line]')){
      if(edActive?.rel===b.dataset.rel)$('#edGutter').children[b.dataset.line-1]?.classList.add('has-error');
    }
  }
  function edShowErrors(raw,imported=false){
    edReport(imported?'本地日志':'编译失败','',imported?'':'重新编译',imported?null:edCompile);
    if(!imported)$('#edReport').dataset.main=edActive.rel;
    const count=edDiagnostics(raw);
    if(count)$('#edSummary').textContent+=' · '+count+' 处';
    $('#edKeys').hidden=!$('#edIssues button:enabled');
    if(!count)$('#edIssues').textContent=imported?'未识别到文件或行号，请查看原始日志。':raw.slice(0,600);
  }
  function edPathLabel() {
    $('#editorPath').innerHTML = edActive ? esc(edActive.rel) + (edDirty ? ' <span class="dirty-dot">●</span>' : '') : '—';
  }
  // Mirror source lines at the actual text width so a wrapped paragraph still has one line number.
  var edSections=[], edHere=null, edOlSeq=0, edRoot=null, edListMarkup='';
  function edGutter(resize=false) {
    const ta=$('#editorText'), gutter=$('#edGutter');
    gutter.style.setProperty('--text-width',ta.clientWidth+'px');
    if(!resize)gutter.innerHTML=ta.value.split('\n').map((s,i)=>'<div data-line="'+(i+1)+'">'+(esc(s)||'&#8203;')+'</div>').join('');
    if(!resize)edMarkIssues();
    gutter.scrollTop=ta.scrollTop;
    if(resize)edPosition();
  }
  function edPosition() {
    const ta=$('#editorText'),gutter=$('#edGutter');
    if(!edActive||edLoading||!ta.clientWidth)return;
    const pos=ta.selectionDirection==='backward'?ta.selectionStart:ta.selectionEnd;
    const lines=ta.value.slice(0,pos).split('\n'),row=lines.length-1,line=gutter.children[row];
    $('#edCursor').textContent=(row+1)+' 行  '+(lines[row].length+1)+' 列';
    if(line){
      gutter.querySelector('.current')?.classList.remove('current');
      line.classList.add('current');
      ta.style.setProperty('--line-y',line.offsetTop+'px');
      ta.style.setProperty('--line-h',line.offsetHeight+'px');
    }
    edMarkSection(edSections.findLast(s=>s.node.rel===edActive.rel&&s.line<=row));
  }
  function edMarkSection(section){
    if(edHere===section)return;
    edHere=section;
    const i=edSections.indexOf(section);
    const chapter=$('#edChapter'),title=section?.title||edActive.name;
    if(chapter.textContent!==title){
      chapter.textContent=title;
      window.AverisMotion?.enter(chapter,'translateY(3px)',145);
    }
    $('#edPrev').disabled=i<=0;
    $('#edNext').disabled=i+1>=edSections.length;
    $('#edHeadings [aria-current]')?.removeAttribute('aria-current');
    if(section){
      const b=$('#edHeadings').children[i];
      b.setAttribute('aria-current','location');
      if(b.offsetWidth&&document.activeElement!==$('#edFind'))b.scrollIntoView({block:'nearest'});
      if($('#edFollow').checked&&section.page)edGoPage(section.page);
    }
    if(!$('#edPaging').hidden)edPageBar();
  }
  function edJumpLine(line) {
    const ta=$('#editorText'), ls=ta.value.split('\n');
    if(line<0||line>=ls.length)return toast('行号已超出当前文件范围');
    const offset=line?ls.slice(0,line).join('\n').length+1:0;
    ta.focus({preventScroll:true});
    ta.setSelectionRange(offset,offset);
    edPosition();
    const target=$('#edGutter').children[line];
    if(target)ta.scrollTop=Math.max(0,target.offsetTop-Math.min(96,ta.clientHeight/4));
  }
  function edVisit(section){
    if(!section||edCompiling||edExporting||edLoading)return;
    if(section.node.rel!==edActive.rel)return edOpen(section.node,section.line);
    edJumpLine(section.line);
    if($('#edFollow').checked&&section.page)edGoPage(section.page);
  }
  function edFilter(){
    const term=$('#edFind').value.trim().toLowerCase();
    let hits=0;
    for(const b of $('#edHeadings').children){
      b.hidden=!b.firstChild.textContent.toLowerCase().includes(term);
      if(!b.hidden)hits++;
    }
    $('#edNoHeadings').textContent=hits?'':term?'没有匹配的章节':edActive?.type==='tex'?'插入节或小节后，标题会出现在这里。':'打开 .tex 文件查看章节。';
    $('#edNoHeadings').hidden=!!hits;
  }
  function edDrawOutline() {
    const list=$('#edHeadings');
    const html=edSections.map((s,i)=>{
      const page=s.page?' · PDF '+s.page+' 页':'';
      return '<button type="button" class="ol-item lv'+s.level+'" data-k="'+i+'" title="'+esc(s.node.rel)+' 第 '+(s.line+1)+' 行'+page+'"><span>'+esc(s.title)+'</span><small>'+(s.line+1)+'</small></button>';
    }).join('');
    if(edListMarkup!==html){
      list.innerHTML=html;
      edListMarkup=html;
    }
    edFilter();
    edHere=null;edPosition();
  }
  function edOutline() {
    const seq=++edOlSeq, ta=$('#editorText');
    $('#edLocation').hidden=!edActive;
    if(edActive?.type!=='tex'){edSections=[];edRoot=null;edDrawOutline();return;}
    const text=ta.value;
    if(!edRoot||!edRoot.files.has(edActive.rel)){
      edRoot={node:edActive,files:new Map()};
    }
    const root=edRoot;
    root.files.set(edActive.rel,text);
    const seen=new Set(), items=[], pending=[];
    function scan(node){
      if(seen.has(node.rel))return;
      seen.add(node.rel);
      const content=root.files.get(node.rel);
      if(content===undefined){
        if(edLive)pending.push(window.electronAPI.readFileContent(node.path).then(r=>{
          if(r?.success&&seq===edOlSeq)root.files.set(node.rel,String(r.text??r.content??''));
        }).catch(()=>{}));
        else if(edDemo[node.rel]!=null){root.files.set(node.rel,edDemo[node.rel]);seen.delete(node.rel);scan(node);}
        return;
      }
      let literal=false;
      content.split('\n').forEach((ln,line)=>{
        if(/^\s*\\begin\{(verbatim|lstlisting|minted)\}/.test(ln))literal=true;
        if(literal){if(/^\s*\\end\{(verbatim|lstlisting|minted)\}/.test(ln))literal=false;return;}
        const m=ln.match(/^\s*\\(chapter|section|subsection|subsubsection)\*?\s*(?:\[[^\]]*\]\s*)?\{((?:[^{}]|\{[^{}]*\})*)\}/);
        if(m){
          const level={chapter:0,section:1,subsection:2,subsubsection:3}[m[1]];
          items.push({node,line,level,title:m[2]||'未命名章节',key:m[1]+'|'+m[2].trim()});
          return;
        }
        const inc=ln.match(/^\s*\\(?:input|include)\s*\{([^}]+)\}/);
        if(!inc)return;
        let name=inc[1].trim().replace(/^\.\//,'');
        if(!/\.tex$/i.test(name))name+='.tex';
        const relative=n=>n.rel.slice(0,n.rel.lastIndexOf('/')+1)+name;
        const file=edNodes.find(n=>n.rel===relative(node))||edNodes.find(n=>n.rel===relative(root.node));
        if(file)scan(file);
      });
    }
    scan(root.node);
    root.seen=seen;
    edSections=items;
    edMapSections();
    edDrawOutline();
    if(pending.length){
      const count=root.files.size;
      Promise.all(pending).then(()=>{if(seq===edOlSeq&&root.files.size>count)edOutline();});
    }
  }
  function edRenderTree() {
    var groups = {}; var order = [];
    edNodes.forEach(function (n) { var g = n.dir || '项目根'; if (!groups[g]) { groups[g] = []; order.push(g); } groups[g].push(n); });
    var html = '';
    order.forEach(function (g) {
      html += '<div class="tree-folder">' + esc(g) + '</div>';
      groups[g].forEach(function (n) {
        var selectedNode = edActive ? edActive.rel === n.rel : n.type === 'pdf' && edPdf === n.path;
        html += '<div class="tree-file' + (selectedNode ? ' active' : '') + '" data-rel="' + esc(n.rel) + '" role="button" tabindex="0">' + svg(FILE_ICON[n.type] || 'file', 15) + '<span class="tf-name">' + esc(n.name) + '</span></div>';
      });
    });
    if (!edNodes.length) html = '<div class="ol-empty">' + (edProject && edProject.manualPaperEdit ? '此项目没有 LaTeX 源文件。添加原始 .tex 源文件，或点「＋ 新建」开始一份新的可编译论文；PDF 本身不能还原成源文件。' : '空项目：点「＋ 新建」创建第一个 .tex 文件。') + '</div>';
    $('#fileTree').innerHTML = html;
    $$('.tree-file', $('#fileTree')).forEach(function (el) {
      function go() { var n = edNodes.filter(function (x) { return x.rel === el.dataset.rel; })[0]; if (n) { if (n.type === 'pdf') edOpenPdf(n); else edOpen(n); } }
      el.addEventListener('click', go);
      el.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } });
    });
  }
  function edFlatten(node, dir, out) {
    (node.children || []).forEach(function (c) {
      if (c.type === 'directory') edFlatten(c, dir ? dir + '/' + c.name : c.name, out);
      else out.push({ rel: (dir ? dir + '/' : '') + c.name, path: c.path, name: c.name, type: edType(c.name), dir: dir });
    });
  }
  function edRefreshTree() {
    if (!edLive) { edRenderTree(); return Promise.resolve(); }
    var project = edProject;
    return window.electronAPI.writeGetFileTree(project.path).then(function (r) {
      if (edProject !== project) return;
      if (!r || !r.success || !r.tree) { edLog('文件树读取失败：' + ((r && r.error) || '未知错误'), 'lg-err'); return; }
      edNodes = []; edFlatten(r.tree, '', edNodes);
      edRenderTree();
      edUpdateCompileAvailability();
    }).catch(function (e) { edLog('文件树读取异常：' + e.message, 'lg-err'); toast('文件树刷新失败', { tone: 'error' }); });
  }
  function edPushUndo(prev) { edUndoStack.push(prev); if (edUndoStack.length > 200) edUndoStack.shift(); edRedoStack = []; }
  function edSyncDirty() { if (edLive && window.electronAPI && typeof window.electronAPI.setPaperDirty === 'function') { try { window.electronAPI.setPaperDirty(edDirty); } catch (e) {} } }
  function edHasDocumentClass(content) {
    const uncommented = String(content || '').split(/\r?\n/).map(function (line) {
      for (let i = 0; i < line.length; i++) {
        if (line[i] !== '%') continue;
        let backslashes = 0;
        for (let j = i - 1; j >= 0 && line[j] === '\\'; j--) backslashes++;
        if (backslashes % 2 === 0) return line.slice(0, i);
      }
      return line;
    }).join('\n');
    return /\\documentclass(?:\[[^\]]*\])?\s*\{/.test(uncommented);
  }
  function edUpdateCompileAvailability() {
    const busy=edLoading||edCompiling||edExporting;
    $('#btnEditorSave').disabled=busy||!edActive;
    $('#edPdfRefresh').disabled=busy||!edLive||!edPdf;
    $('#edPdfDownload').disabled=busy||!edLive||!edPdf||$('#edPdfFull').disabled;
    $('#edRetrySave').disabled=busy;
    var textarea = $('#editorText'), compileButton = $('#edCompile');
    edCanCompile = !!(edActive && edActive.type === 'tex' && textarea && edHasDocumentClass(textarea.value));
    $('#btnEditorExport').disabled=busy||!edLive||!edProject||!edCanCompile;
    if (compileButton) {
      compileButton.disabled = !edLive || !edCanCompile || busy;
      compileButton.title = !edLive ? '桌面端可编译 PDF' : edCanCompile ? '编译 Ctrl+B（本机 TinyTeX）' : '这是章节或文本文件；请打开含 \\documentclass 的论文主 .tex 文件';
    }
    return edCanCompile;
  }
  var edQueuedText=null;
  function edSaveState(text,failed=false){
    const state=$('#edSaveState');
    if(state.textContent!==text){
      state.textContent=text;
      window.AverisMotion?.enter(state,'translateY(2px)',135);
    }
    state.classList.toggle('failed',failed);
    state.classList.toggle('av-loading',text==='保存中');
    $('#edRetrySave').hidden=!failed;
    $('#edSavedAt').textContent=text.startsWith('已保存')?new Date().toTimeString().slice(0,8):'';
  }
  function schedulePaperSave() {
    clearTimeout(edAutoTimer);
    const node=edActive,enabled=$('#edAutosave').checked&&node?.type==='tex';
    if(!edDirty)return;
    if(edSavePending&&$('#editorText').value===edQueuedText)return edSaveState('保存中');
    edSaveState(enabled?'等待保存':'未保存');
    if(enabled)edAutoTimer=setTimeout(()=>{
      if(edActive===node&&edDirty&&!edLoading&&!edCompiling&&!edExporting)edSave(true);
    },3000);
  }
  function edAfterEdit() {
    edDirty = true; edPathLabel(); edSyncDirty();
    const issues=$('#edIssues');
    if(edPdfStatus==='compiled'&&$('#edSummary').textContent==='编译成功'){
      $('#edSummary').textContent='上次编译成功';
      edSetStatus('ready','待编译');
    }
    if(!issues.hasAttribute('data-edited')&&issues.querySelector('button[data-line]')){
      issues.dataset.edited='';
      $('#edSummary').textContent='上次错误 · 行号可能已变化';
      edMarkIssues();
    }
    schedulePaperSave();
    edUpdateCompileAvailability();
    if (edActive?.type === 'tex' && edPdf && !edLocalName && edPdfStatus !== 'stale') {
      edPdfStatus = 'stale';
      edNote();
    }
    // gutter/outline 防抖：避免每键入全量重建（大文件 O(n) 卡顿）
    clearTimeout(edEditTimer);
    edEditTimer = setTimeout(function () { edGutter(); edOutline(); }, 120);
  }
  var edOpenSeq = 0, edSavePending = 0, edSavePromise = null;
  function edChoosePdfForTex(node) {
    var pdfs = edNodes.filter(function (x) { return x.type === 'pdf'; });
    if (edProject && edProject.pdfFile) {
      var explicit = String(edProject.pdfFile).replace(/\\/g, '/').toLowerCase();
      var requested = pdfs.filter(function (x) { return x.rel.toLowerCase() === explicit; })[0];
      if (requested) return requested;
    }
    if (node) {
      var sibling = node.rel.replace(/\.tex$/i, '.pdf').toLowerCase();
      var match = pdfs.filter(function (x) { return x.rel.toLowerCase() === sibling; })[0];
      if (match) return match;
    }
    var pref = ['论文/论文.pdf', '论文/main.pdf', '论文.pdf', 'main.pdf'];
    for (var i = 0; i < pref.length; i++) {
      var match = pdfs.filter(function (x) { return x.rel.toLowerCase() === pref[i].toLowerCase(); })[0];
      if (match) return match;
    }
    return null;
  }
  function edOpenPdf(node) {
    if (!node || node.type !== 'pdf') return;
    if (edCompiling||edExporting) { toast('请等待编译或导出完成再切换 PDF 预览', { icon: 'info' }); return; }
    edPdf = node.path; edPdfStatus = edDirty && edActive?.type === 'tex' ? 'stale' : 'existing'; edRenderPdf();
    edLog('已切换到 PDF 只读预览：' + node.rel);
  }
  function edOpen(n, jumpLine) {
    if (!n) return;
    if (edLive && /\.(docx|xlsx|xls|pdf|png|jpe?g|gif|zip|exe)$/i.test(n.name)) { toast('二进制文件不在代码编辑器中打开：' + n.rel, { icon: 'info' }); return; }
    if (edLoading) { toast('请等待当前文件读取完成，再切换文件', { icon: 'info' }); return; }
    if (edCompiling||edExporting) { toast('请等待编译或导出完成再切换文件', { icon: 'info' }); return; }
    if (edDirty || edSavePending) { toast('请先保存当前修改并等待保存完成，再切换文件', { icon: 'info' }); return; }
    var seq = ++edOpenSeq, textarea = $('#editorText'), compileButton = $('#edCompile');
    edLoading = true;
    edUpdateCompileAvailability();
    if (textarea) textarea.disabled = true;
    if (compileButton) { compileButton.disabled = true; compileButton.title = '正在读取文件…'; }
    edSetStatus('run', '读取中');
    function fill(content) {
      if (seq !== edOpenSeq) return;
      edLoading = false;
      if (textarea) textarea.disabled = false;
      edActive = n; edDirty = false; edUndoStack = []; edRedoStack = []; edLastPushTs = 0; edSyncDirty();
      textarea.value = content; textarea.setSelectionRange(0,0); textarea.scrollTop = 0;
      edUpdateCompileAvailability();
      $('#edEmpty').hidden = true; $('#edCode').hidden = false;
      var manualActions = $('#edManualActions'); if (manualActions) manualActions.hidden = true;
      if (n.type === 'tex' && edLive) {
        var pdf = edChoosePdfForTex(n);
        if(pdf?.path!==edPdf&&!edRoot?.files.has(n.rel)){
          edPdf = pdf ? pdf.path : '';
          edPdfStatus = pdf ? 'existing' : 'none';
        }
        if (edProject && edProject.pdfFile) edProject.pdfFile = null;
      }
      edSaveState('');
      $('#edAutosave').disabled=n.type!=='tex';
      const main=$('#edReport').dataset.main;
      if(main){
        const action=$('#edReportAction');
        action.textContent=n.rel===main?'重新编译':'返回主文件';
        action.onclick=n.rel===main?edCompile:async()=>{
          if(await edFlushAutosave())edOpen(edNodes.find(file=>file.rel===main));
        };
      }
      edSetStatus('ready', !edLive ? '本地草稿' : edCanCompile ? '主文件已打开' : '章节 · 不可编译');
      edPathLabel(); edGutter(); edOutline(); edRenderTree();
      if(!edLive||edPreviewFile!==edPdf)edRenderPdf();
      if (jumpLine != null) edJumpLine(jumpLine);
    }
    function fail(error) {
      if (seq !== edOpenSeq) return;
      edLoading = false;
      if (textarea) textarea.disabled = false;
      edUpdateCompileAvailability();
      edSetStatus('err', '读取失败'); edPathLabel(); edRenderTree();
      edLog('读取文件失败：' + (error || '未知错误'), 'lg-err');
      toast('读取文件失败；未清空或覆盖当前内容。' + (error ? ' ' + error : ''), { tone: 'error' });
    }
    if (edLive) {
      window.electronAPI.readFileContent(n.path).then(function (r) {
        if (seq !== edOpenSeq) return;
        if (!r || !r.success || (r.text == null && r.content == null)) { fail((r && r.error) || '文件内容不可用'); return; }
        fill(String(r.text != null ? r.text : r.content));
      }).catch(function (e) { fail(e && e.message); });
    } else {
      var draft = null; try { draft = localStorage.getItem(edBrowserKey + n.rel); } catch (e) {}
      fill(draft != null ? draft : (edDemo[n.rel] || ''));
    }
  }
  async function edFlushAutosave(){
    if(edLoading||edCompiling||edExporting)return true;
    if(edDirty&&edActive?.type==='tex'&&$('#edAutosave').checked)return edSave(true);
    return edSavePending?edSavePromise:true;
  }
  function edSave(silent) {
    const node=edActive,val=$('#editorText').value;
    if(!node||edLoading){if(!silent)toast('先打开一个文件再保存',{icon:'info'});return Promise.resolve(false);}
    clearTimeout(edAutoTimer);
    if(edSavePending&&edQueuedText===val){edSaveState('保存中');return edSavePromise;}
    edLastPushTs=0;
    const fail=message=>{
      edLog('保存失败 · '+message,'lg-err');
      if(node===edActive&&$('#editorText').value===val){
        edSaveState('保存失败',true);
        toast(message,{tone:'error'});
      }
      return false;
    };
    if(!edLive){
      try{
        localStorage.setItem(edBrowserKey+node.rel,val);
        edDemo[node.rel]=val;edDirty=false;edPathLabel();edSaveState('已保存到浏览器');
        return Promise.resolve(true);
      }catch(_){return Promise.resolve(fail('浏览器未能保存，请先复制源码备份。'));}
    }
    edSaveState('保存中');
    edQueuedText=val;
    const snapshot=edDirty&&node.type==='tex',project=edProject?.path;
    edSavePending++;
    const operation=Promise.resolve(edSavePromise).then(async()=>{
      if(snapshot){
        const rev=await window.electronAPI.averisCreateRevision?.(project,'手动编辑论文前自动快照');
        if(!rev?.success)throw Error(rev?.error||'未能创建修改前快照，未写入文件');
        edLog('已创建修改前安全快照 '+(rev.revision?.id||''),'lg-ok');
      }
      const result=await window.electronAPI.writeFileContent(node.path,val);
      if(!result?.success)throw Error(result?.error||'写入失败，请检查文件权限后重试。');
      edLog('已保存 '+node.rel);
      if(edSavePromise===operation&&edActive===node&&$('#editorText').value===val){
        edDirty=false;edPathLabel();edSyncDirty();edSaveState('已保存');
        if($('#edReport').dataset.blocked){
          edSetStatus('ready','已保存');
          $('#edSummary').textContent='源码已保存';
          $('#edIssues').textContent='可以继续刚才的'+$('#edReport').dataset.blocked+'操作。';
          delete $('#edReport').dataset.blocked;
        }
      }
      return true;
    }).catch(err=>fail(err.message)).finally(()=>{
      edSavePending--;
      if(edSavePromise===operation){edSavePromise=null;edQueuedText=null;}
    });
    edSavePromise=operation;
    return operation;
  }
  function sameEditorProject(projectPath) {
    var norm = function (p) { return String(p || '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase(); };
    return !!edProject && norm(edProject.path) === norm(projectPath);
  }
  function prepareEditorRestore(projectPath) {
    if (!sameEditorProject(projectPath)) return Promise.resolve();
    if(edCompiling||edExporting)return Promise.reject(new Error('请等待论文编译或导出完成后再恢复版本'));
    if (!edSavePending) return edDirty ? Promise.reject(new Error('编辑器有未保存的修改，请先保存后再恢复版本')) : Promise.resolve();
    return Promise.resolve(edSavePromise).then(function (r) {
      if (r !== true) throw new Error('编辑器保存尚未成功，请重试保存后再恢复版本');
      if (edDirty || edSavePending) throw new Error('编辑器仍有修改或保存未完成，请稍后再恢复');
    });
  }
  function edResetAfterRestore(projectPath) {
    if (!sameEditorProject(projectPath)) return;
    edResetPaper();
    edOpenSeq++; edActive = null; edPdf = ''; edPdfStatus = 'none'; edNodes = []; edProject = null;
    edDirty = false; edUndoStack = []; edRedoStack = [];
    var compileButton = $('#edCompile'); if (compileButton) { compileButton.disabled = true; compileButton.title = '请先打开论文主 .tex 文件再编译'; }
    $('#editorText').value = ''; $('#edCode').hidden = true; $('#edEmpty').hidden = false;
    edRenderTree(); edRenderPdf(); edSyncDirty();
  }
  function edSnapshot() {
    const ta=$('#editorText');
    return {text:ta.value,start:ta.selectionStart,end:ta.selectionEnd,top:ta.scrollTop};
  }
  function edInsert(before, after, ph, replace=false) {
    const ta=$('#editorText');
    if(!edActive||ta.disabled||ta.readOnly){toast('请先打开可编辑文件',{icon:'info'});return;}
    const snapshot=edSnapshot(),{start,end,text,top}=snapshot;
    const body=replace?ph:text.slice(start,end)||ph;
    edPushUndo(snapshot);edLastPushTs=0;
    ta.setRangeText(before+body+after,start,end,'end');
    ta.focus({preventScroll:true});
    ta.setSelectionRange(start+before.length,start+before.length+body.length);
    ta.scrollTop=top;
    edAfterEdit();
  }
  function edEnv(env, ph) { edInsert('\\begin{' + env + '}\n', '\n\\end{' + env + '}\n', ph || '内容'); }
  function edHistory(from,to) {
    const ta=$('#editorText');
    if(!from.length||ta.disabled||ta.readOnly)return;
    to.push(edSnapshot());
    const prev=from.pop();
    ta.value=prev.text;
    ta.focus({preventScroll:true});ta.setSelectionRange(prev.start,prev.end);ta.scrollTop=prev.top;
    edLastPushTs=0;edAfterEdit();
  }
  function edUndo(){edHistory(edUndoStack,edRedoStack);}
  function edRedo(){edHistory(edRedoStack,edUndoStack);}
  function edOpenObject(kind){
    const ta=$('#editorText'),node=edActive;
    if(node?.type!=='tex'||ta.disabled||ta.readOnly)return toast('请先打开可编辑的 .tex 文件',{icon:'info'});
    const anchor=edSnapshot(),project=edProject,api=window.electronAPI;
    edOutline();
    const docs=new Map([...edRoot.files].filter(([rel])=>edRoot.seen.has(rel)));
    function restore(){
      if(node!==edActive)return;
      ta.focus({preventScroll:true});
      ta.setSelectionRange(anchor.start,anchor.end);
      ta.scrollTop=anchor.top;
    }
    const canAttach=edLive&&api.getFilePath&&api.averisWorkbench;
    window.AverisPaper.open(kind,{
      anchor,docs,rel:node.rel,main:edRoot.node.rel,restore,
      files:edLive?edNodes:edBrowserAssets.files,
      read:edLive?(path,options)=>api.readFileContent(path,options):edBrowserAssets.read,
      attach:canAttach?async file=>{
        const path=api.getFilePath(file);
        if(!path||project!==edProject)throw Error('无法添加图片，请先在工作台添加附件。');
        const result=await api.averisWorkbench('projectAttach',{path:project.path,files:[{path,kind:'data'}]});
        if(!result?.success)throw Error(result?.error||'图片添加未完成，请检查项目资料。');
        await edRefreshTree();
        const matches=edNodes.filter(n=>n.name===file.name&&n.rel.startsWith('数据/'));
        if(matches.length!==1)throw Error('请重新打开图片面板，从项目中选择刚添加的图片。');
        return matches[0].rel;
      }:null,
      jump(rel,line){
        if(rel===node.rel)edJumpLine(line);else edOpen(edNodes.find(n=>n.rel===rel),line);
      },
      apply(text,caret){
        if(edActive!==node||ta.value!==anchor.text||ta.readOnly)throw Error('源码已变化，请重新打开面板。');
        if(text===anchor.text)return restore();
        edPushUndo(anchor);edLastPushTs=0;
        ta.value=text;ta.setSelectionRange(caret,caret);ta.focus({preventScroll:true});
        edAfterEdit();edGutter();edPosition();
        const line=$('#edGutter .current');
        ta.scrollTop=anchor.top;
        if(line&&(line.offsetTop<anchor.top||line.offsetTop+line.offsetHeight>anchor.top+ta.clientHeight))
          ta.scrollTop=Math.max(0,line.offsetTop-ta.clientHeight*.6);
      }
    });
  }
  function edBindMath(){
    const modal=$('#edMathDialog'),form=$('form',modal),field=$('#edMathInput'),ta=$('#editorText');
    let anchor;
    function restoreSelection(){
      if(!anchor)return;
      ta.focus({preventScroll:true});
      ta.setSelectionRange(anchor.start,anchor.end);
      ta.scrollTop=anchor.top;
      anchor=null;
    }
    const delimiters={inline:['\\(','\\)'],display:['\\[','\\]'],number:['\\begin{equation}','\\end{equation}']};
    function update(){
      const mode=form.elements.layout.value;
      const [start,end]=delimiters[mode];
      field.previousElementSibling.textContent=start;
      field.nextElementSibling.textContent=end;
      $('#edApply').disabled=!field.value.trim();
    }
    for(const [label,symbol,before,after,sample] of [
      ['分式','a⁄b','\\frac{','}{b}','a'],['根式','√x','\\sqrt{','}','x'],['求和','∑','\\sum_{i=1}^{n} ','','x_i'],
      ['积分','∫','\\int_{a}^{b} ','\\,dx','f(x)'],['上标','x²','^{','}','2'],['下标','xᵢ','_{','}','i']
    ]){
      const button=document.createElement('button');
      button.type='button';button.textContent=label;button.dataset.symbol=symbol;button.title=before+sample+after;
      button.onclick=()=>{
        const a=field.selectionStart,b=field.selectionEnd,content=field.value.slice(a,b);
        const script=before==='^{'||before==='_{';
        const prefix=script?(content||(!a?'x':''))+before:before;
        const inner=script?sample:content||sample;
        field.setRangeText(prefix+inner+after,a,b,'end');
        field.focus();field.setSelectionRange(a+prefix.length,a+prefix.length+inner.length);
        update();
      };
      $('#edSymbols').append(button);
    }
    $('#edMath').onclick=()=>{
      if(edActive?.type!=='tex'||ta.disabled)return toast('请先打开可编辑的 .tex 文件',{icon:'info'});
      anchor=edSnapshot();
      field.value=anchor.text.slice(anchor.start,anchor.end);
      update();modal.showModal();field.focus();field.select();
    };
    form.onchange=e=>{
      update();
      if(e.target.name==='layout')window.AverisMotion?.enter($('#edExpression'),'translateY(3px)',145);
    };
    field.oninput=update;
    field.onkeydown=e=>{
      if(!e.isComposing&&e.key==='Enter'&&(e.ctrlKey||e.metaKey)){
        e.preventDefault();if(!$('#edApply').disabled)form.requestSubmit();
      }
    };
    form.onsubmit=e=>{
      e.preventDefault();
      const mode=form.elements.layout.value,[start,end]=delimiters[mode];
      const nl=mode==='inline'?'':'\n';
      modal.close();restoreSelection();
      edInsert(start+nl,nl+end,field.value,true);
    };
    for(const b of $$('[data-cancel]',modal))b.onclick=()=>modal.close();
    modal.onclose=restoreSelection;
    modal.addEventListener('keydown',e=>{if(e.key==='Escape')e.stopPropagation();});
  }
  // Native PDF viewers expose a target page, not a live scroll position or SyncTeX.
  var edPage=1, edLimit=0, edContents=new Map(), edPins=new Map(), edPreviewFile='', edLocalName='';
  function edClearPages(){
    edPage=1;edLimit=0;edContents.clear();edPins.clear();
    for(const s of edSections)delete s.page;
    $('#edPaging').hidden=$('#edPdfNote').hidden=true;
    $('#edPin').disabled=true;
  }
  function edResetPaper(){
    clearTimeout(edAutoTimer);edSaveState('');edLogOpen(false);
    $('#edHistory').replaceChildren();
    $('#edElapsed').textContent='';
    edReport('编译输出',edLive?'保存后按 Ctrl+B 编译当前主文件。':'浏览器可导入本地 .log 检查问题。编译与导出需桌面版。');
    clearTimeout(edEditTimer);edOlSeq++;edPdfRenderSeq++;edRoot=null;edSections=[];edHere=null;
    if(edLocalName)URL.revokeObjectURL(edPdf);
    edActive=null;edLocalName=edPreviewFile=edPdf='';
    edClearPages();
    $('#edFind').value='';$('#edLocation').hidden=true;
    edDrawOutline();
  }
  function edMapSections(){
    const seen=new Set(),duplicates=new Set();
    for(const s of edSections){
      if(seen.has(s.key))duplicates.add(s.key);
      seen.add(s.key);
    }
    for(const s of edSections){
      s.pin=s.node.rel+'|'+s.key+(duplicates.has(s.key)?'|'+s.line:'');
      s.page=edPins.get(s.pin)||(!duplicates.has(s.key)&&edContents.get(s.key))||0;
    }
  }
  function edReadToc(source) {
    edContents.clear();
    edLimit=Number(source.match(/\\@abspage@last\s*\{(\d+)\}/)?.[1]||0);
    // Only unambiguous titles and positive decimal page labels can be matched.
    if(!/\\(?:pagenumbering\b|setcounter\s*\{page\}|frontmatter\b)/.test($('#editorText').value)){
      for(const m of source.matchAll(/\\contentsline\s*\{(chapter|section|subsection|subsubsection)\}\s*\{\s*(?:\\numberline\s*\{[^}]*\})?((?:[^{}]|\{[^{}]*\})*)\}\s*\{([1-9]\d*)\}/g)){
        const key=m[1]+'|'+m[2].trim();
        edContents.set(key,edContents.has(key)?0:Number(m[3]));
      }
    }
    edMapSections();
    if($('#edFollow').checked&&edHere?.page)edPage=edHere.page;
    if(edLimit&&edPage>edLimit)edPage=1;
    edDrawOutline();
  }
  function edPageBar(){
    const input=$('#edPage');
    input.value=edPage;
    input.max=edLimit||'';
    $('#edPaging [data-step="-1"]').disabled=edPage<=1;
    $('#edPaging [data-step="1"]').disabled=!!edLimit&&edPage>=edLimit;
    const pin=$('#edPin'),linked=edHere?.page===edPage;
    const manual=linked&&edPins.has(edHere.pin);
    pin.textContent=manual?'解除':linked?'已关联':'关联';
    pin.disabled=!edHere||linked&&!manual;
    pin.title=manual?'取消本次手动关联':linked?'目录已关联到第 '+edPage+' 页':'先输入页码，再将当前章节关联到该页';
  }
  function edNote(){
    const note=$('#edPdfNote');
    note.hidden=false;
    note.classList.toggle('stale',edPdfStatus==='stale');
    note.textContent=edLocalName?'本地对照 · '+edLocalName:edPdfStatus==='stale'?'源码已修改 · 预览为上次生成的 PDF':
      edPdfStatus==='compiled'?'编译成功 · '+edPdf.split(/[\\/]/).pop():'项目 PDF · 只读预览';
  }
  function edShowPage(){
    const expanded=!$('#edFull').hidden;
    const pane=$(expanded?'#edFullPane':'#editorPreview'), frame=document.createElement('iframe');
    const path=edPdf.replace(/\\/g,'/');
    const url=edLocalName?edPdf:encodeURI('file:///'+path).replace(/#/g,'%23').replace(/\?/g,'%3F');
    frame.title='PDF 预览';
    pane.setAttribute('aria-busy','true');
    frame.onload=()=>{
      if(!frame.isConnected)return;
      pane.removeAttribute('aria-busy');
      window.AverisMotion?.enter(frame,'translateY(2px)',155);
    };
    frame.src=url+'#page='+edPage+'&toolbar=0&navpanes=0&'+(expanded&&innerWidth>=980?'zoom=115':'view=FitH');
    // A fragment-only navigation is ignored by Chromium's embedded PDF viewer.
    pane.replaceChildren(frame);
    $('#edPaging').hidden=false;edNote();edPageBar();
  }
  function edGoPage(page,reverse=false){
    if(!edPdf||$('#edPaging').hidden)return;
    if(!Number.isSafeInteger(page)||page<1||edLimit&&page>edLimit){
      edPageBar();return toast('请输入有效的 PDF 页码'+(edLimit?'（1–'+edLimit+'）':''),{icon:'info'});
    }
    if(page!==edPage||reverse){edPage=page;edShowPage();}
    if(reverse&&$('#edFollow').checked&&$('#edFull').hidden){
      const s=edSections.find(item=>item.page===page);
      if(s){
        const control=document.activeElement;
        edVisit(s);
        if($('#edPaging').contains(control))control.focus({preventScroll:true});
      }
    }
    edPageBar();
  }
  function edBindPaging(){
    const input=$('#edPage'),picker=$('#edLocalPdf');
    input.oninput=()=>{$('#edPin').textContent='关联';$('#edPin').disabled=!edHere;};
    input.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();edGoPage(input.valueAsNumber,true);}};
    for(const b of $$('#edPaging [data-step]'))b.onclick=()=>edGoPage(edPage+Number(b.dataset.step),true);
    $('#edFollow').onchange=e=>{if(e.target.checked&&edHere?.page)edGoPage(edHere.page);};
    $('#edPin').onclick=()=>{
      if(!edHere)return;
      const page=input.valueAsNumber;
      if(!input.validity.valid||!page)return edGoPage(page);
      if(edPins.get(edHere.pin)===page)edPins.delete(edHere.pin);
      else edPins.set(edHere.pin,page);
      edGoPage(page);edMapSections();edDrawOutline();edPageBar();
    };
    $('#edPick').hidden=edLive;
    $('#edPick').onclick=()=>picker.click();
    picker.onchange=async()=>{
      const files=Array.from(picker.files),pdfs=files.filter(f=>/\.pdf$/i.test(f.name));
      picker.value='';
      if(!files.length)return;
      if(pdfs.length!==1)return toast('请选择一份 PDF，可同时选择同名 .aux 或 .toc 文件',{tone:'error'});
      const pdf=pdfs[0],seq=++edPdfRenderSeq;
      const meta=files.find(f=>/\.(aux|toc)$/i.test(f.name)&&f.name.slice(0,-4)===pdf.name.slice(0,-4));
      try{
        const signature=await pdf.slice(0,5).text(),tail=await pdf.slice(-1024).text();
        const toc=meta&&meta.size<=2000000?await meta.text():'';
        if(seq!==edPdfRenderSeq)return;
        if(signature!=='%PDF-'||!tail.includes('%%EOF'))return toast('PDF 文件不完整，请重新选择。',{tone:'error'});
        if(edLocalName)URL.revokeObjectURL(edPdf);
        edClearPages();$('#edPdfFull').disabled=false;edLocalName=pdf.name;edPdf=URL.createObjectURL(pdf);
        edReadToc(toc);edShowPage();
        if(files.length>1&&!edContents.size)toast('没有可匹配的目录，可输入页码后手动关联。',{icon:'info'});
      }catch(err){toast('无法读取文件，请重新选择。',{tone:'error'});}
    };
  }
  function edOpenFull() {
    $('#edFullTitle').textContent=edLocalName||edPdf.split(/[\\/]/).pop();
    $('#edFull').hidden=false;
    // FitH resizes the preceding page's visible tail too. Keep the side reader intact.
    $('#editorPreview').hidden=true;
    $('#edFullPane').hidden=false;
    $('#edPreviewCol').classList.add('ed-expanded');
    edShowPage();
    for(const el of $$('#view-editor .ed-side,#view-editor .ed-main,#view-editor .av-split'))el.inert=true;
    $('#edFullClose').focus();
  }
  function edCloseFull() {
    $('#edFull').hidden=true;
    $('#edFullPane').replaceChildren();
    $('#edFullPane').hidden=true;
    $('#editorPreview').hidden=false;
    $('#edPreviewCol').classList.remove('ed-expanded');
    for(const el of $$('#view-editor .ed-side,#view-editor .ed-main,#view-editor .av-split'))el.inert=false;
    if(!$('#editorPreview iframe')?.src.includes('#page='+edPage+'&'))edGoPage(edPage,true);
    $('#edPdfFull').focus();
  }
  async function edRenderPdf(compiled=false) {
    const pane=$('#editorPreview'), seq=++edPdfRenderSeq, filePath=edPdf;
    if(!edLive){
      if(edLocalName)return;
      $('#edPdfFull').disabled=true;
      pane.innerHTML='<div class="preview-empty"><span>'+svg('file',30)+'</span><b>对照已有 PDF</b><button class="av-ghost" type="button">选择本地 PDF</button><small>可一同选择同名 .aux 或 .toc 关联章节<br>仅本次查看，不上传。编译和导出需桌面版。</small></div>';
      $('button',pane).onclick=()=>$('#edPick').click();
      return;
    }
    if(!filePath||edPreviewFile!==filePath||compiled){
      const target=compiled&&edPreviewFile===filePath?edPage:1;
      edClearPages();edPage=target;edPreviewFile=filePath;
      pane.innerHTML='<div class="preview-empty">'+(filePath?'正在检查 PDF…':'编译后 PDF 将在此显示')+'</div>';
    }
    $('#edPdfRefresh').disabled=!filePath||edCompiling||edExporting;
    $('#edPdfFull').disabled=$('#edPdfDownload').disabled=true;
    if(!filePath)return;
    try{
      const valid=compiled||await window.electronAPI.checkPdfValid(filePath);
      if(seq!==edPdfRenderSeq)return;
      if(!valid)throw Error('PDF 不完整，请重新编译');
    }catch(err){
      if(seq!==edPdfRenderSeq)return;
      $('#edPaging').hidden=$('#edPdfNote').hidden=true;
      pane.innerHTML='<div class="preview-empty">PDF 无法读取，请刷新或重新编译</div>';return;
    }
    // Resolve the chapter target before mounting the reader, including after a recompile.
    const main=edRoot?.node||edActive;
    const stem=main?.type==='tex'&&main.rel.slice(0,-4).toLowerCase();
    if(stem&&(compiled||edNodes.some(n=>n.path===filePath&&n.rel.toLowerCase()===stem+'.pdf'))){
      const sibling=ext=>edNodes.find(n=>n.rel.toLowerCase()===stem+ext);
      const meta=sibling('.aux')||sibling('.toc');
      if(meta||compiled){
        try{
          const r=await window.electronAPI.readFileContent(meta?.path||filePath.replace(/\.pdf$/i,'.aux'));
          if(seq===edPdfRenderSeq&&r?.success)edReadToc(String(r.text??r.content??''));
        }catch(_){/* The directory file is optional. */}
      }
    }
    if(seq!==edPdfRenderSeq)return;
    $('#edPdfFull').disabled=false;
    edUpdateCompileAvailability();
    edShowPage();
  }
  function edCompile(){return edRun('compile');}
  function edDownload(){
    if(!edLive||!edPdf||edCompiling||edExporting||edLoading)return;
    if(edPdfStatus==='compiled'||(edPdfStatus==='existing'&&!edActive))return edRun('pdf');
    const dialog=$('#edStaleDialog'),canCompile=edUpdateCompileAvailability();
    $('#edStaleText').textContent=edPdf.split(/[\\/]/).pop()+
      (edPdfStatus==='stale'?' 尚未同步最新源码。':' 是项目已有文件，未核对源码版本。')+
      (canCompile?'重新编译会先保存修改，检查通过后再导出到下载目录。':'要生成新版，请先打开论文主文件。');
    $('button[value=update]',dialog).hidden=!canCompile;
    dialog.returnValue='';
    dialog.onclose=()=>{
      if(dialog.returnValue==='update')edRun('update');
      if(dialog.returnValue==='previous')edRun('pdf');
    };
    dialog.showModal();
  }
  function edExportResult(word,path){
    const title=word?'Word 导出完成':'PDF 已复制到下载目录';
    const canOpen=typeof window.electronAPI.openInFinder==='function'&&(word?/\.docx$/i:/\.pdf$/i).test(path);
    edLog(title+' '+(path||''),'lg-ok');
    edSetStatus('ok',word?'Word 已导出':'PDF 已导出');
    edReport(title,path||(word?'请在项目的导出目录查看。':'请在系统下载目录查看。'),canOpen?'打开文件':'',async()=>{
      try{
        const result=await window.electronAPI.openInFinder(path);
        if(result===false||result?.success===false)throw Error(result?.error);
      }catch(_){toast('无法打开，请按下方路径查看文件。',{tone:'error'});}
    });
  }
  async function edRun(kind){
    if(edCompiling||edExporting||edLoading)return;
    if(!edLive){
      edLogOpen(true);
      toast('编译与导出需桌面版。可导入本地日志定位问题。',{icon:'info'});return;
    }
    const compile=kind==='compile'||kind==='update',word=kind==='word',source=edActive,project=edProject;
    if(!project?.path)return toast('写作项目未就绪',{icon:'info'});
    if((compile||word)&&!edUpdateCompileAvailability())return toast('请打开含 \\documentclass 的论文主文件',{icon:'info'});
    const api=window.electronAPI,ta=$('#editorText'),engine=$('#edEngine').value,single=$('#edSinglePass').checked;
    const cursor={start:ta.selectionStart,end:ta.selectionEnd,direction:ta.selectionDirection,scrollTop:ta.scrollTop};
    const start=performance.now(),elapsed=$('#edElapsed');
    const tick=()=>{
      const ms=performance.now()-start;
      elapsed.textContent=ms<100?'＜0.1 s':(ms/1000).toFixed(1)+' s';
    };
    const timer=setInterval(tick,250);
    const phase=(title,detail)=>{
      edSetStatus('run',title);
      edReport(title,detail);
      edLog(title+' · '+detail);
    };
    let stage=kind==='pdf'?'PDF 导出':'保存';
    edCompiling=compile;edExporting=!compile;
    ta.readOnly=true;
    $('.ed-tb-scroll').inert=true;
    $('#edSettings').hidden=true;
    $('#edSettingsBtn').disabled=true;
    if($('#view-editor').classList.contains('preview-open'))$('#edPreviewToggle').click();
    edUpdateCompileAvailability();
    edLogOpen(true);tick();
    try{
      if(kind!=='pdf'&&(edDirty||edSavePending)){
        phase('保存中',source.rel);
        const saved=await (edDirty?edSave(true):edSavePromise);
        if(!saved||edDirty)throw Error('源码未保存，已停止本次操作。请重试保存后继续。');
      }
      if(compile){
        stage='编译';
        phase('编译中',source.rel+'  ·  '+engine+'  ·  '+(single?'单轮':'双轮'));
        const r=await api.directCompile(source.path,project.path,single,engine);
        if(!r?.success||typeof r.pdfPath!=='string'||!r.pdfPath)throw Error(r?.error||'编译未返回有效 PDF');
        phase('检查 PDF',r.pdfPath);
        if(!await api.checkPdfValid(r.pdfPath))throw Error('生成的 PDF 不完整，请检查编译日志后重试。');
        if(project!==edProject||source!==edActive)return;
        edPdf=r.pdfPath;edPdfStatus='compiled';
        await edRenderPdf(true);
        await edRefreshTree();
        edLog('编译成功 · '+edPdf,'lg-ok');
        if(kind==='compile'){
          edSetStatus('ok','编译成功');
          edReport('编译成功',edPdf,'导出 PDF',edDownload);
          return;
        }
      }
      stage=word?'Word 导出':'PDF 导出';
      phase(stage+'中',word?project.name+'  ·  导出/论文.docx':edPdf+'  →  系统下载目录');
      if(kind==='pdf'&&!await api.checkPdfValid(edPdf))throw Error('PDF 无法读取，请先刷新预览或重新编译。');
      const result=word?await api.averisExportWord(project.path,source.rel):await api.averisDownloadPdf(edPdf);
      if(result?.canceled||result?.cancelled){
        edSetStatus('ready','已取消');edReport(stage+'已取消','未完成导出。');return;
      }
      if(!result?.success)throw Error(result?.error||'请检查输出目录是否可写，关闭正在使用文件的程序后重试。');
      if(word)await edRefreshTree();
      edExportResult(word,result.path);
    }catch(err){
      const message=String(err?.message||err),title=stage+'失败';
      edLog(title+' · '+message,'lg-err');
      edSetStatus('err',title);
      if(stage==='编译'){
        if(edPdf){edPdfStatus='stale';edNote();}
        edShowErrors(message);
      }else{
        const label=word?'Word 导出':kind==='update'?'编译并导出':'编译';
        edReport(title,message,stage==='保存'?'重试'+label:'重试导出',stage==='PDF 导出'?edDownload:()=>edRun(kind));
        if(stage==='保存')$('#edReport').dataset.blocked=label;
      }
      edLogOpen(true);
    }finally{
      clearInterval(timer);tick();
      edCompiling=edExporting=false;
      ta.readOnly=false;
      $('.ed-tb-scroll').inert=false;
      $('#edSettingsBtn').disabled=false;
      edUpdateCompileAvailability();
      if(source&&edActive===source&&typeof ta.setSelectionRange==='function'){
        ta.setSelectionRange(cursor.start,cursor.end,cursor.direction||'none');
        ta.scrollTop=cursor.scrollTop;
      }
      if(kind==='pdf'&&edDirty)schedulePaperSave();
      if(document.activeElement===document.body&&source)ta.focus({preventScroll:true});
    }
  }
  function edNewFile() {
    if (edDirty || edLoading || edCompiling || edExporting || edSavePending) { toast('请先保存修改并等待当前操作结束', { icon: 'info' }); return; }
    var name = ($('#edNewName').value || '').trim().replace(/[<>:"/\\|?*]/g, '_');
    if (!name) { toast('请输入文件名', { icon: 'info' }); return; }
    if (name.indexOf('.') < 0) name += '.tex';
    var rel = '论文/' + name;
    if (edNodes.some(function (n) { return n.rel.toLowerCase() === rel.toLowerCase(); })) { toast('已存在同名文件：' + rel + '（未覆盖）', { icon: 'info' }); return; }
    var firstManualSource = !!(edProject && edProject.manualPaperEdit) && !edNodes.some(function (n) { return n.type === 'tex'; }) && /\.tex$/i.test(name);
    var skeleton = firstManualSource
      ? '\\documentclass[UTF8,12pt]{ctexart}\n\\usepackage[a4paper,margin=2.5cm]{geometry}\n\\usepackage{graphicx}\n\\usepackage{booktabs}\n\\title{论文标题}\n\\author{}\n\\date{\\today}\n\\begin{document}\n\\maketitle\n\\begin{abstract}\n请在此填写摘要。\n\\end{abstract}\n\\section{引言}\n请在此开始撰写。\n\\end{document}\n'
      : '\\section{' + name.replace(/\.[^.]+$/, '') + '}\n\n';
    $('#edNewPop').hidden = true; $('#edNewName').value = '';
    if (edLive) {
      var project = edProject, dir = project.path + '\\论文', target = dir + '\\' + name;
      edLoading = true;
      var createFile = async function () {
        if (firstManualSource) {
          if (typeof window.electronAPI.averisCreateRevision !== 'function') throw new Error('当前版本没有项目快照保护，未创建 LaTeX 源文件');
          var before = await window.electronAPI.averisCreateRevision(project.path, '创建论文源文件前自动快照');
          if (!before || !before.success) throw new Error((before && before.error) || '创建前快照失败，未写入源文件');
          edLog('已创建新建论文前安全快照 ' + ((before.revision && before.revision.id) || ''), 'lg-ok');
        }
        if (edProject !== project) throw new Error('当前项目已切换，未创建文件');
        if (await window.electronAPI.pathExists(target)) throw new Error('已存在同名文件：' + rel + '（未覆盖）');
        await window.electronAPI.createFolder(dir);
        var result = await window.electronAPI.writeFileContent(target, skeleton);
        if (!result || !result.success) throw new Error((result && result.error) || '写入失败');
        return {rel:rel,target:target};
      };
      createFile().then(function(created) {
        if (!created || edProject !== project) { edLoading=false; return; }
        edLoading=false;
        edLog('新建文件 ' + created.rel, 'lg-ok'); edRefreshTree();
        var manualActions = $('#edManualActions'); if (manualActions) manualActions.hidden = true;
        if (firstManualSource) project.pdfFile=null;
        edOpen({ rel:created.rel, path:created.target, name:name, type:edType(name), dir:'论文' });
        toast(firstManualSource ? '已创建完整 LaTeX 论文稿，可编辑后保存并编译。' : '已创建 ' + created.rel, { icon:'check' });
      }).catch(function(e) { edLoading=false; if(edProject===project){toast('新建失败：'+e.message,{tone: 'error'});edLog('新建异常：'+e.message,'lg-err');} });
    } else {
      edDemo[rel] = skeleton;
      edNodes.push({ rel:rel, path:'demo:'+rel, name:name, type:edType(name), dir:'论文' });
      edRenderTree(); edOpen(edNodes[edNodes.length - 1]);
      edAfterEdit(); edSave(true);
    }
  }
  function edShowFiles() {
    if($('#edSide').hidden)$('#edSideToggle').click();
    if($('#fileTree').hidden)$('#edTabFiles').click();
  }
  function edAttachProject(p) {
    if (edDirty || edSavePending || edLoading || edCompiling || edExporting) { toast('请先保存并等待编辑器操作完成，再切换项目', { icon: 'info' }); return; }
    edResetPaper();
    edOpenSeq++; edActive = null; edPdf = null; edPdfStatus = 'none'; edNodes = [];
    var manualActions = $('#edManualActions'); if (manualActions) manualActions.hidden = true;
    var compileButton = $('#edCompile'); if (compileButton) { compileButton.disabled = true; compileButton.title = '请先打开论文主 .tex 文件再编译'; }
    var emptyText = $('#edEmpty p'); if (emptyText) emptyText.textContent = p.manualPaperEdit ? '正在检查项目中的 LaTeX 源文件与 PDF…' : '从左侧新建或选择任务，然后打开 .tex 文件';
    edCanCompile = false;
    $('#editorText').value = ''; $('#edCode').hidden = true; $('#edEmpty').hidden = false;
    edRenderTree(); edRenderPdf();
    edProject = p; edUpdateCompileAvailability(); var paperProjectName=$('#edPaperProjectName'); if(paperProjectName) paperProjectName.textContent=p.name||'当前项目'; edLog('打开写作项目：' + p.name, 'lg-ok');
    edRefreshTree().then(function () {
      if (edProject !== p) return;
      var texNodes = edNodes.filter(function (x) { return x.type === 'tex'; });
      var node = null;
      function findTex(rel) { var target = String(rel || '').replace(/\\/g, '/').toLowerCase(); return texNodes.filter(function (x) { return x.rel.toLowerCase() === target; })[0] || null; }
      if (p.texFile) {
        node = findTex(p.texFile);
        if (!node) edLog('指定的 LaTeX 源文件不存在：' + p.texFile, 'lg-err');
      } else {
        var pref = ['论文/论文.tex', '论文/main.tex', '论文.tex', 'main.tex'];
        for (var i = 0; i < pref.length && !node; i++) node = findTex(pref[i]);
        if (!node) {
          var rootTex = texNodes.filter(function (x) { return !x.dir; });
          if (rootTex.length === 1) node = rootTex[0];
        }
      }
      var pdfNode = null, projectPdfs = edNodes.filter(function (x) { return x.type === 'pdf'; });
      if (p.pdfFile) {
        var requestedPdf = p.pdfFile.replace(/\\/g, '/').toLowerCase();
        pdfNode = edNodes.filter(function (x) { return x.type === 'pdf' && x.rel.toLowerCase() === requestedPdf; })[0] || null;
      }
      if (!edPdf && node) {
        var sibling = node.rel.replace(/\.tex$/i, '.pdf').toLowerCase();
        pdfNode = edNodes.filter(function (x) { return x.type === 'pdf' && x.rel.toLowerCase() === sibling; })[0] || null;
      }
      if (!pdfNode && !edPdf) {
        var pdfPref = ['论文/论文.pdf', '论文/main.pdf', '论文.pdf', 'main.pdf'];
        for (var j = 0; j < pdfPref.length && !pdfNode; j++) pdfNode = edNodes.filter(function (x) { return x.type === 'pdf' && x.rel.toLowerCase() === pdfPref[j].toLowerCase(); })[0] || null;
        if (!pdfNode && projectPdfs.length === 1) pdfNode = projectPdfs[0];
      }
      if (pdfNode) { edPdf = pdfNode.path; edPdfStatus = 'existing'; }

      if (node) {
        edOpen(node);
        if (p.manualPaperEdit) edLog('已打开 LaTeX 源文件：' + node.rel + '。编辑后保存，再点击编译更新 PDF。', 'lg-ok');
      } else if (p.manualPaperEdit) {
        if (texNodes.length || (projectPdfs.length > 1 && !edPdf)) edShowFiles();
        var manualActions = $('#edManualActions'), createButton = $('#edManualCreateTex'), manualHelp = $('#edManualHelp');
        if (manualActions) manualActions.hidden = texNodes.length > 0;
         var importButton = $('#edManualImportTex'); if(importButton) importButton.hidden = texNodes.length > 0;
        if (createButton) createButton.textContent = edPdf ? '另起一份可编辑论文草稿' : '新建可编译论文草稿';
        if (manualHelp) manualHelp.textContent = edPdf
          ? '现有 PDF 保持只读；新建的是独立 LaTeX 稿，不会从 PDF 自动转换或覆盖原文件。'
          : '将创建独立、可编译的 LaTeX 论文主文件；不会覆盖现有文件。';
        var message = texNodes.length
          ? (edPdf ? '检测到 LaTeX 文件与 PDF，但无法确认哪个 .tex 是论文主文件。请选择主源文件；右侧 PDF 是现存只读预览。' : '检测到 LaTeX 文件，但无法确认哪一个是论文主文件。请从左侧选择真正的主 .tex 文件；章节文件通常不能单独编译。')
          : projectPdfs.length > 1 && !edPdf
            ? '项目包含多个 PDF。请从左侧选择要预览的文件；PDF 只读。手动改稿仍需要原始 .tex 源文件。'
            : edPdf
              ? '当前项目只有 PDF：右侧预览为只读。要手动修改论文，请导入原始 .tex 源文件；PDF 无法还原为 LaTeX。'
              : '当前项目没有 LaTeX 源文件或 PDF。请先导入原始 .tex 源文件；若没有原稿，可创建新的空白 LaTeX 文档，但不会从 PDF 自动恢复正文。';
        var emptyText = $('#edEmpty p'); if (emptyText) emptyText.textContent = message;
        edLog(message, edPdf ? 'lg-ok' : 'lg-err');
        if (!texNodes.length && edPdf) toast('当前只有只读 PDF。手动改稿需要原始 .tex 源文件。', { icon: 'info' });
        else if (texNodes.length) toast('请选择论文主 .tex 文件；章节文件不能自动判断主文档。', { icon: 'info' });
      }
      if (!node && edPdf) edRenderPdf();
    });
  }
  function edInit() {
    if (edInited) return; edInited = true;
    edLive = bridge.isLive();
    $('#edCompile').disabled = true;
    $('#edCompile').title = '请先打开论文主 .tex 文件再编译';
    $$('[data-ico]').forEach(function (el) { el.insertAdjacentHTML('afterbegin', svg(el.dataset.ico, +(el.dataset.icoSize || 15))); });
    $('#edDemoBadge').hidden = edLive;
    var ta = $('#editorText');
    const headings=$('#edHeadings'),find=$('#edFind');
    const side=$('#edSide'),sideToggle=$('#edSideToggle');
    function revealChapter() {
      headings.querySelector('[aria-current]:not([hidden])')?.scrollIntoView({block:'nearest'});
    }
    function showSide(open) {
      side.hidden=!open;
      sideToggle.setAttribute('aria-expanded',String(open));
      sideToggle.title=(open?'收起':'展开')+'文件与大纲';
      sideToggle.setAttribute('aria-label',sideToggle.title);
      if(open&&!$('#edOutline').hidden)revealChapter();
    }
    sideToggle.onclick=()=>showSide(side.hidden);
    headings.onclick=e=>edVisit(edSections[e.target.closest('button')?.dataset.k]);
    $('#edPrev').onclick=()=>edVisit(edSections[edSections.indexOf(edHere)-1]);
    $('#edNext').onclick=()=>edVisit(edSections[edSections.indexOf(edHere)+1]);
    $('#edChapter').onclick=()=>{
      if(side.hidden)showSide(true);
      if($('#edOutline').hidden)$('#edTabOutline').click();
      find.focus();find.select();
    };
    find.oninput=edFilter;
    $('#edOutline').onkeydown=e=>{
      if(e.isComposing)return;
      const links=Array.from(headings.querySelectorAll('button:not([hidden])'));
      const i=links.indexOf(e.target);
      if(e.key==='Escape'){e.stopPropagation();find.value='';edFilter();ta.focus();}
      else if(e.key==='ArrowDown')links[Math.min(i+1,links.length-1)]?.focus();
      else if(e.key==='ArrowUp')(links[i-1]||find).focus();
      else if(e.key==='Enter'&&e.target===find)links[0]?.click();
      else return;
      e.preventDefault();
    };
    ta.addEventListener('selectionchange',edPosition);
    new ResizeObserver(()=>{if(ta.clientWidth)edGutter(true);}).observe(ta);
    edBindMath();
    edBindPaging();
    ta.addEventListener('beforeinput', function () {
      if (Date.now() - edLastPushTs > 500) edPushUndo(edSnapshot());
    });
    ta.addEventListener('input', function () {
      edLastPushTs = Date.now();
      edAfterEdit();
    });
    ta.addEventListener('blur', function () { edLastPushTs = 0; });
    ta.addEventListener('scroll', function () { $('#edGutter').scrollTop = ta.scrollTop; });
    // Wait until scrolling settles. A visible caret always wins over the viewport.
    ta.addEventListener('scrollend',()=>{
      const gutter=$('#edGutter'),line=$('.current',gutter);
      if(!line||!edActive||!ta.clientHeight)return;
      const y=line.offsetTop-ta.scrollTop;
      if(y<ta.clientHeight&&y+line.offsetHeight>0)return edPosition();
      edMarkSection(edSections.findLast(s=>s.node.rel===edActive.rel&&gutter.children[s.line]?.offsetTop<=ta.scrollTop+48));
    });
    ta.addEventListener('keydown', function (e) {
      if(e.isComposing)return;
      if(e.key==='F8'){
        const links=$$('#edIssues button:enabled');
        if(!links.length)return;
        e.preventDefault();edLogOpen(true);
        const current=links.findIndex(b=>b.hasAttribute('aria-current'));
        links[(current<0?(e.shiftKey?links.length-1:0):current+(e.shiftKey?-1:1)+links.length)%links.length].click();
        return;
      }
      if(e.altKey&&['ArrowUp','ArrowDown','='].includes(e.key)){
        e.preventDefault();
        $(e.key==='='?'#edMath':e.key==='ArrowUp'?'#edPrev':'#edNext').click();
        return;
      }
      if (!(e.ctrlKey || e.metaKey)) return;
      var k = e.key.toLowerCase();
      if(k==='o'&&e.shiftKey){e.preventDefault();$('#edChapter').click();return;}
      if (k === 's') { e.preventDefault(); if(!ta.readOnly)edSave(); }
      else if (k === 'b') { e.preventDefault(); edCompile(); }
      else if (k === 'z' && !e.shiftKey) { e.preventDefault(); edUndo(); }
      else if (k === 'y' || (k === 'z' && e.shiftKey)) { e.preventDefault(); edRedo(); }
    });
    var backToProject = $('#edBackToProject');
    if(backToProject)backToProject.addEventListener('click',async()=>{
      backToProject.disabled=true;
      if(await edFlushAutosave())window.AverisApp?.returnFromEditor?.();
      backToProject.disabled=false;
    });
    $('#edUndo').addEventListener('click', edUndo);
    $('#edRedo').addEventListener('click', edRedo);
    $('#edBold').addEventListener('click', function () { edInsert('\\textbf{', '}', '加粗文字'); });
    $('#edAlignL').addEventListener('click', function () { edEnv('flushleft'); });
    $('#edAlignC').addEventListener('click', function () { edEnv('center'); });
    $('#edQuote').addEventListener('click', function () { edEnv('quote'); });
    $('#edImage').onclick=()=>edOpenObject('figure');
    $('#edTable').onclick=()=>edOpenObject('table');
    $('#edCite').onclick=()=>edOpenObject('cite');
    $('#edRef').onclick=()=>edOpenObject('ref');
    $('#edFormat').addEventListener('change', function () {
      var v = this.value; this.value = '';
      if (!v) return;
      if (v === 'section' || v === 'subsection' || v === 'subsubsection') edInsert('\\' + v + '{', '}', '标题');
      else if (v === 'itemize' || v === 'enumerate') edInsert('\\begin{' + v + '}\n\\item ', '\n\\end{' + v + '}\n', '第一条');
      else if (v === 'equation') edEnv('equation', 'E = mc^2');
      else if (['ref','label','cite','bibitem'].includes(v)) edOpenObject(v);
      else if (v === 'abstract') edEnv('abstract', '摘要内容');
    });
    $('#btnEditorSave').addEventListener('click', function () { edSave(); });
    $('#edCompile').addEventListener('click', edCompile);
    $('#btnEditorExport').addEventListener('click',()=>edRun('word'));
    $('#edAutosave').addEventListener('change', schedulePaperSave);
    $('#edRetrySave').onclick=()=>edSave();
    $('#edRawToggle').onclick=()=>edRaw($('#edHistory').hidden);
    $('#edReadLog').hidden=edLive;
    $('#edReadLog').onclick=()=>$('#edLogFile').click();
    $('#edLogFile').onchange=async e=>{
      const file=e.target.files[0],node=edActive;
      e.target.value='';
      if(!file||!node)return;
      try{
        const raw=await file.text();
        if(node!==edActive)return;
        edLog(file.name+'\n'+raw);edShowErrors(raw,true);
        edLogOpen(true);
      }catch(_){toast('无法读取日志，请重新选择文本文件。',{tone:'error'});}
    };
    $('#edManualImportTex').disabled = typeof window.electronAPI?.averisImportPaperSource !== 'function';
    if ($('#edManualImportTex').disabled) $('#edManualImportTex').title = '当前客户端缺少源文件导入接口，可在工作目录放入 .tex 文件后重开';
    $('#edConsoleToggle').addEventListener('click', function () { edLogOpen($('#edLog').hidden); });
    $('#edSettingsBtn').addEventListener('click', function (e) { e.stopPropagation(); $('#edSettings').hidden = !$('#edSettings').hidden; $('#edNewPop').hidden = true; });
    let newTrigger;
    function openNewFile(e) {
      e.stopPropagation();
      newTrigger=e.currentTarget;
      $('#edSettings').hidden=true;
      $('#edNewPop').hidden=false;
      $('#edNewName').focus();
    }
    $('#btnEdNew').addEventListener('click', function (e) {
      if ($('#edNewPop').hidden) openNewFile(e);
      else $('#edNewPop').hidden=true;
    });
    var importManualPaper=$('#edManualImportTex');
     if(importManualPaper)importManualPaper.addEventListener('click',async function(){
       if(!edProject||!edLive)return toast('请在 Averis.exe 的真实项目中导入 LaTeX 源文件。',{icon:'info'});
       if(busy()||edDirty||edSavePending||edLoading||edCompiling||edExporting)return toast('请先保存并等待当前操作完成。',{icon:'info'});
       if(typeof window.electronAPI?.averisImportPaperSource!=='function')return toast('当前版本暂不支持导入 LaTeX 源文件。',{icon:'info'});
       importManualPaper.disabled=true;
       try{
         var result=await window.electronAPI.averisImportPaperSource(edProject.path);
         if(!result||result.success!==true){if(!result?.cancelled)toast(result?.error||'导入失败，原文件未更改。',{tone: 'error'});return;}
         await edRefreshTree();
         var imported=edNodes.find(function(n){return n.rel===result.relativePath;});
         if(imported){$('#edManualActions').hidden=true;edOpen(imported);edLog('已导入并打开 LaTeX 源文件：'+imported.rel+'。','lg-ok');}
         else toast('文件已安全导入，但文件列表刷新失败；请刷新文件树后打开。',{tone: 'error'});
       }catch(error){toast('导入失败：'+(error?.message||String(error)),{tone: 'error'});}
       finally{importManualPaper.disabled=false;}
     });
     var createManualPaper=$('#edManualCreateTex');
    if(createManualPaper)createManualPaper.addEventListener('click',function(e){
      if(!edProject||!edLive)return toast('请在 Averis.exe 的真实项目中创建 LaTeX 草稿。',{icon:'info'});
      if(busy())return toast('请先结束当前项目任务，再创建论文草稿。',{icon:'info'});
      if(edDirty||edSavePending||edLoading||edCompiling||edExporting)return toast('请先保存并等待编辑器操作完成。',{icon:'info'});
      edShowFiles();
      $('#edNewName').value='论文.tex';
      openNewFile(e);
    });
    $('#edNewOk').addEventListener('click', edNewFile);
    $('#edNewName').addEventListener('keydown', function (e) { if (e.key === 'Enter') edNewFile(); });
    $('#view-editor').addEventListener('keydown', function (event) {
      if (event.key !== 'Escape' || event.target.matches('option')) return;
      if (!$('#edNewPop').hidden || !$('#edSettings').hidden) {
        event.stopPropagation();
        ($('#edNewPop').hidden ? $('#edSettingsBtn') : newTrigger).focus();
        $('#edNewPop').hidden = true; $('#edSettings').hidden = true;
      }
    });
    document.addEventListener('click', function (e) {
      if (!e.target.closest('#edSettings') && !e.target.closest('#edSettingsBtn')) $('#edSettings').hidden = true;
      if (!e.target.closest('#edNewPop') && !e.target.closest('#btnEdNew')) $('#edNewPop').hidden = true;
    });
    $('#edTabFiles').addEventListener('click', function () {
      var previous = window.AverisMotion?.tabRect(this.parentElement);
      this.classList.add('active'); this.setAttribute('aria-selected', 'true');
      $('#edTabOutline').classList.remove('active'); $('#edTabOutline').setAttribute('aria-selected', 'false');
      $('#fileTree').hidden = false; $('#edOutline').hidden = true; $('#edSideTitle').textContent = '文件';
      window.AverisMotion?.tabs(previous, this.parentElement, $('#fileTree'));
    });
    $('#edTabOutline').addEventListener('click', function () {
      var previous = window.AverisMotion?.tabRect(this.parentElement);
      this.classList.add('active'); this.setAttribute('aria-selected', 'true');
      $('#edTabFiles').classList.remove('active'); $('#edTabFiles').setAttribute('aria-selected', 'false');
      $('#fileTree').hidden = true; $('#edOutline').hidden = false; $('#edSideTitle').textContent = '大纲';
      edFilter();
      revealChapter();
      window.AverisMotion?.tabs(previous, this.parentElement, $('#edOutline'));
    });
    $('#edPdfRefresh').addEventListener('click', function () {
      if (!edPdf) { toast(edLive ? '先编译生成 PDF，再刷新预览' : '浏览器演示模式无 PDF 可刷新', { icon: 'info' }); return; }
      edRenderPdf();
    });
    $('#edPdfFull').addEventListener('click', function () {
      if (!edPdf) { toast(edLive ? '先编译生成 PDF，再全屏预览' : '浏览器演示模式无 PDF 可全屏', { icon: 'info' }); return; }
      edOpenFull();
    });
    $('#edFullClose').addEventListener('click', edCloseFull);
    $('#edPdfDownload').addEventListener('click',edDownload);
    if (edLive) {
      if (typeof window.electronAPI.onWordExportLog === 'function') window.electronAPI.onWordExportLog(function (m) { edLog('[word] ' + m); });
      edSetStatus('ready', '就绪');
      edLog('Averis 编辑器就绪 · 本机写作项目模式（真实磁盘文件）', 'lg-ok');
      window.electronAPI.latexDetectSystem().then(function (d) {
        edLog('系统 LaTeX：' + (d && d.success ? d.path : '未检测到') + ' · 编译使用内置 TinyTeX（编译时按需校验引擎）');
      }).catch(function () { edLog('系统 LaTeX 检测跳过 · 编译使用内置 TinyTeX（编译时按需校验引擎）'); });
      /* Project identity belongs to the selected workspace, not a separate writing project. */
      var selectedProject = selectedSession();
      if (selectedProject && selectedProject.real && selectedProject.path) edAttachProject({ name:selectedProject.title,path:selectedProject.path });
    } else {
      edSetStatus('na', '本地草稿');
      $('#edDemoBadge').textContent = '草稿';
      $('#edEngine').disabled = $('#edSinglePass').disabled = true;
      ['btnEditorExport','edPdfDownload','edPdfRefresh'].forEach(function (id) {
        $('#' + id).disabled = true; $('#' + id).title = '请在桌面端编译和导出';
      });
      edRenderPdf();
    }
    // 关窗守卫：live 由全局监听器统一刷新对话与编辑器；浏览器 demo 仅保护编辑器草稿。
    if (edLive) {
      try { window.electronAPI.setPaperDirty(false); } catch (e) {}   // 复位崩溃重载后的残留 dirty
    } else {
      window.addEventListener('beforeunload', function (e) { if (edDirty) { e.preventDefault(); e.returnValue = ''; } });
    }
    // 窄屏使用浮层，宽屏单独记住是否收起，不重建 PDF。
    var pvT = $('#edPreviewToggle');
    var compact = matchMedia('(max-width:860px)');
    function syncPreview() {
      var classes = $('#view-editor').classList;
      if (!compact.matches) classes.remove('preview-open');
      pvT.setAttribute('aria-expanded', String(compact.matches ? classes.contains('preview-open') : !classes.contains('preview-folded')));
    }
    pvT.addEventListener('click', function () {
      $('#view-editor').classList.toggle(compact.matches ? 'preview-open' : 'preview-folded');
      syncPreview();
      if (compact.matches && $('#view-editor').classList.contains('preview-open')) $('#edPreviewClose').focus();
    });
    $('#edPreviewClose').addEventListener('click', function () { pvT.click(); pvT.focus(); });
    compact.addEventListener('change', syncPreview);
    syncPreview();
    $$('.ed-tb-btn[title]').forEach(function (b) { b.setAttribute('aria-label', b.title); });
  }

  // 不依赖编辑器是否初始化：主进程每次正常关闭都先交给渲染层排空保存。
  if (window.electronAPI && typeof window.electronAPI.onAppCloseRequest === 'function') {
    try { window.electronAPI.setChatDirty(false); } catch (e) {}   // 渲染层重载后，内存脏状态已不可恢复
    window.electronAPI.onAppCloseRequest(prepareAppClose);
  }

  // ---------- 我的 ----------
  function fmtTok(n) { n = Number(n) || 0; if (n >= 1e6) return (n / 1e6).toFixed(1) + 'M'; if (n >= 1e4) return (n / 1e4).toFixed(1) + '万'; return String(n); }
  function paintMe(stats, bars, foot, demo) {
    $('#meStats').innerHTML = stats.map(function (s) {
      return '<div class="stat-card"><div class="stat-ico">' + svg(s.icon, 17) + '</div><div class="stat-num">' + s.num + '</div><div class="stat-label">' + s.label + '</div><div class="stat-sub">' + svg('check', 11) + ' ' + s.sub + '</div></div>';
    }).join('');
    $('#usageChart').innerHTML = bars.map(function (b) {
      return '<div class="bar-col"><span class="bar-tip">' + b.tip + '</span><div class="bar" style="height:' + b.v + '%" role="img" aria-label="' + b.label + ' ' + b.tip + '"></div><span>' + b.label + '</span></div>';
    }).join('');
    $('#usageFoot').innerHTML = foot;
    $('#meDemoNote').hidden = !demo;
  }
  // 浏览器直开（无后端）：保留样例数字，但明确标注演示
  function renderMeDemo() {
    var stats = [
      { num: '12', label: '累计任务', sub: '演示数据', icon: 'spark' },
      { num: '94%', label: '求解完成率', sub: '演示数据', icon: 'target' },
      { num: '8.6M', label: '累计 Token', sub: '演示数据', icon: 'coin' },
      { num: '7', label: '活跃天数', sub: '演示数据', icon: 'cal' }
    ];
    var bars = [32, 58, 41, 76, 55, 88, 64].map(function (v, i) {
      return { label: (i + 10) + '日', v: v, tip: (v / 10).toFixed(1) + '万 token' };
    });
    paintMe(stats, bars, '<span>近 7 天合计 <strong>3.2M token</strong>（演示）</span><span>估算费用 <strong>¥ 12.40</strong>（演示）</span>', true);
  }
  function renderMeUnknown() {
    var labels = ['累计任务', '求解完成率', '累计 Token', '活跃天数'];
    var icons = ['spark', 'target', 'coin', 'cal'];
    paintMe(labels.map(function (label, i) { return { num: '—', label: label, sub: '暂无法读取', icon: icons[i] }; }), [],
      '<span>无法读取本地用量，当前数值未知；请稍后重新打开此页。</span><span>费用以服务商账单为准</span>', false);
  }
  // 桌面端：读取内核真实用量统计（get-usage-stats）
  function renderMeReal() {
    if (!bridge.isLive()) { renderMeDemo(); return; }
    if (!(window.electronAPI && typeof window.electronAPI.getUsageStats === 'function')) { renderMeUnknown(); return; }
    return Promise.resolve().then(function () { return window.electronAPI.getUsageStats(); }).then(function (r) {
      if (!r || r.success !== true) { renderMeUnknown(); return; }
      var totals = r.totals, trend = r.trend, daily = r.daily, tasks = r.tasks;
      var validCount = function (n) { return typeof n === 'number' && Number.isSafeInteger(n) && n >= 0; };
      var validDate = function (value) {
        if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
        var ms = Date.parse(value + 'T00:00:00Z');
        return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === value;
      };
      var sumCounts = function (values) {
        var sum = 0;
        for (var i = 0; i < values.length; i++) {
          sum += values[i];
          if (!validCount(sum)) return null;
        }
        return sum;
      };
      var validTotals = totals && validCount(totals.input) && validCount(totals.output)
        && validCount(totals.tasks) && validCount(totals.input + totals.output);
      var validTrend = Array.isArray(trend) && trend.length === 7 && trend.every(function (d, i) {
        if (!d || !validDate(d.date) || !validCount(d.input) || !validCount(d.output)
            || !validCount(d.input + d.output)) return false;
        for (var j = 0; j < i; j++) if (trend[j].date === d.date) return false;
        return i === 0 || Date.parse(d.date + 'T00:00:00Z') - Date.parse(trend[i - 1].date + 'T00:00:00Z') === 86400000;
      });
      var validDaily = daily && typeof daily === 'object' && !Array.isArray(daily)
        && Object.keys(daily).every(function (key) {
          var d = daily[key];
          return validDate(key) && d && validCount(d.input) && validCount(d.output) && validCount(d.tasks);
        });
      var validTasks = Array.isArray(tasks) && tasks.every(function (t) { return t && typeof t.status === 'string'; });
      if (!validTotals || !validTrend || !validDaily || !validTasks) { renderMeUnknown(); return; }
      var taskKey = function (t) {
        var value = typeof t.key === 'string' && t.key ? t.key : t.status.toLowerCase();
        if (value === 'success' || value === 'succeeded') return 'completed';
        if (value === 'error') return 'failed';
        if (value === 'stale') return 'interrupted';
        if (value === 'canceled' || value === 'stopped') return 'cancelled';
        return value;
      };
      var terminalKeys = ['completed', 'failed', 'interrupted', 'cancelled'];
      var terminal = tasks.filter(function (t) { return terminalKeys.indexOf(taskKey(t)) >= 0; });
      var okN = tasks.filter(function (t) { return taskKey(t) === 'completed'; }).length;
      var rate = terminal.length ? Math.round(okN / terminal.length * 100) + '%' : '—';
      var weekTasks = sumCounts(trend.map(function (d) {
        return Object.prototype.hasOwnProperty.call(daily, d.date) ? daily[d.date].tasks : 0;
      }));
      var weekTok = sumCounts(trend.map(function (d) { return d.input + d.output; }));
      if (weekTasks === null || weekTok === null) { renderMeUnknown(); return; }
      var totalTokens = totals.input + totals.output;
      var stats = [
        { num: String(totals.tasks || 0), label: '累计任务', sub: '近 7 天 +' + weekTasks, icon: 'spark' },
        { num: rate, label: '求解完成率', sub: '最近 ' + terminal.length + ' 条记录', icon: 'target' },
        { num: fmtTok(totalTokens), label: '累计 Token', sub: '本地统计', icon: 'coin' },
        { num: String(Object.keys(daily).length), label: '活跃天数', sub: '有用量记录的天数', icon: 'cal' }
      ];
      var max = Math.max.apply(null, trend.map(function (d) { return d.input + d.output; }).concat([1]));
      var bars = trend.map(function (d) {
        var tok = d.input + d.output;
        return { label: d.date.slice(5).replace('-', '/'), v: Math.round(tok / max * 100), tip: fmtTok(tok) + ' token' };
      });
      paintMe(stats, bars, '<span>近 7 天合计 <strong>' + fmtTok(weekTok) + ' token</strong></span><span>本地真实统计</span>', false);
    }).catch(function () { renderMeUnknown(); });
  }

  function renderRecent() {
    $('#recentProjects').innerHTML = sessions.length ? sessions.map(function (s) {
      return '<div class="recent-item" data-id="' + esc(s.id) + '" role="button" tabindex="0"><span class="ri-ico">' + svg(s.icon, 15) + '</span><span class="ri-name">' + esc(s.title) + '</span><span class="ri-meta">' + esc(s.time) + '</span></div>';
    }).join('') : '<div class="session-empty">暂无项目，去工作台新建一个任务</div>';
    $$('#recentProjects .recent-item').forEach(function (el) {
      function go() { activateSession(el.dataset.id); }
      el.addEventListener('click', go);
      el.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } });
    });
  }
  renderRecent();

  renderMeReal();

  $('#btnEditProfile').addEventListener('click', function () { switchView('me'); $('#setName').focus(); toast('在下方「偏好设置」编辑资料', { icon: 'info' }); });
  // 显示名称与本地头像持久化（默认不填任何个人信息）
  var NAME_KEY = 'averis.profile.name';
  var AVATAR_KEY = 'averis.profile.avatar';
  function avatarFallbackSvg() {
    return '<svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true"><circle cx="12" cy="8.2" r="3.6" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M5 20c0-3.6 3.1-5.6 7-5.6s7 2 7 5.6" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>';
  }
  function renderAvatar() {
    var name = '', img = '';
    try { name = localStorage.getItem(NAME_KEY) || ''; img = localStorage.getItem(AVATAR_KEY) || ''; } catch (e) {}
    var fallback = name.trim() ? esc(name.trim().slice(0, 1)) : avatarFallbackSvg();
    ['btnAvatar', 'meAvatar'].forEach(function (id) {
      var el = document.getElementById(id); if (!el) return;
      if (img) {
        el.classList.add('has-img'); el.style.backgroundImage = 'url("' + img + '")'; el.innerHTML = '';
      } else {
        el.classList.remove('has-img'); el.style.backgroundImage = ''; el.innerHTML = fallback;
      }
    });
    var clear = document.getElementById('btnAvatarClear');
    if (clear) clear.hidden = !img;
  }
  function applyName(name) {
    var v = String(name == null ? '' : name).trim();
    var input = document.getElementById('setName');
    if (input) input.value = v;
    var h = document.getElementById('meName');
    if (h) h.textContent = v || '未设置';
    try {
      if (v) localStorage.setItem(NAME_KEY, v); else localStorage.removeItem(NAME_KEY);
    } catch (e) {}
    renderAvatar();
  }
  try {
    var savedName = localStorage.getItem(NAME_KEY) || '';
    applyName(savedName);
  } catch (e) { renderAvatar(); }
  $('#setName').addEventListener('change', function () {
    applyName(this.value);
    toast(this.value.trim() ? '显示名称已更新' : '显示名称已清空', { icon: 'check' });
  });
  // 本地图片头像：选图 → 缩放到 256px → 存 localStorage
  function pickAvatar() { var f = document.getElementById('avatarInput'); if (f) f.click(); }
  $('#btnAvatarPick').addEventListener('click', pickAvatar);
  $('#meAvatar').addEventListener('click', pickAvatar);
  $('#btnAvatarClear').addEventListener('click', function () {
    try { localStorage.removeItem(AVATAR_KEY); } catch (e) {}
    renderAvatar();
    toast('已恢复默认头像', { icon: 'info' });
  });
  $('#avatarInput').addEventListener('change', function () {
    var f = this.files && this.files[0]; this.value = '';
    if (!f) return;
    if (!/^image\/(png|jpeg|webp)$/i.test(f.type)) { toast('头像仅支持 PNG / JPEG / WebP 图片', { icon: 'info' }); return; }
    if (f.size > 5 * 1024 * 1024) { toast('头像图片过大（上限 5MB）', { icon: 'info' }); return; }
    var url = URL.createObjectURL(f);
    var img = new Image();
    img.onload = function () {
      try {
        var scale = Math.min(1, 256 / Math.max(img.width, img.height));
        var c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(img.width * scale));
        c.height = Math.max(1, Math.round(img.height * scale));
        var ctx = c.getContext('2d');
        ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
        ctx.drawImage(img, 0, 0, c.width, c.height);
        var data = c.toDataURL('image/jpeg', 0.85);
        try { localStorage.setItem(AVATAR_KEY, data); } catch (e) { toast('头像保存失败：本机存储不可用或已满', { icon: 'info' }); return; }
        renderAvatar();
        toast('头像已更新（仅保存在本机）', { icon: 'check' });
      } finally { URL.revokeObjectURL(url); }
    };
    img.onerror = function () { URL.revokeObjectURL(url); toast('图片读取失败，请换一张', { icon: 'info' }); };
    img.src = url;
  });
  $('#setModel').addEventListener('change', function () { ensureOption($('#setApiModel'), this.value); $('#setApiModel').value = this.value; syncApiConfig(); cfg.model = this.value; saveCfg(); renderCfgStrip(); toast('默认模型：' + this.value, { icon: 'spark' }); });
  $('#setTemplate').addEventListener('change', function () { cfg.template = this.value; saveCfg(); renderCfgStrip(); fillCfgControls(); applyTemplateLive(this.value); toast('论文模板：' + this.value, { icon: 'file' }); });

  // ---------- API 配置 ----------
  var API_KEY = 'averis.api.config';
  // 主流厂商预设：选厂商 → 自动填 Base/格式/推荐模型，用户只需粘贴 Key
  // models 为各厂商官方在售/仍可调用目录快照（CATALOG_DATE），含简短说明；已下线旧名见 RETIRED_MODELS 迁移表
  var CATALOG_DATE = '2026-11-26';
  var PROVIDERS = [
    { id: 'custom', name: '自定义（中转 / 本地网关）', base: '', format: 'auto', models: [], def: '' },
    { id: 'deepseek', name: 'DeepSeek 深度求索', base: 'https://api.deepseek.com/anthropic', format: 'anthropic', def: 'deepseek-flash', models: [
      { id: 'deepseek-flash', d: 'V4.1-Flash · 1M 上下文 · 视觉/思考可切换（推荐）' },
      { id: 'deepseek-v4-pro', d: 'V4-Pro · 1M 上下文 · 旗舰推理' },
      { id: 'deepseek-v4-flash', d: '兼容别名 · 路由到 V4.1-Flash' },
      { id: 'deepseek-v4-flash-vision-exp', d: '兼容别名 · 视觉实验版' }
    ] },
    { id: 'moonshot', name: 'Moonshot Kimi', base: 'https://api.moonshot.cn/anthropic', format: 'anthropic', def: 'kimi-k3', models: [
      { id: 'kimi-k3.1-pro', d: '旗舰 · 1M 上下文 · 常开思考' },
      { id: 'kimi-k3.1-pro-highspeed', d: 'K3.1 Pro 高速版 · 约 2~3 倍速度' },
      { id: 'kimi-k3', d: '上代旗舰 · 1M 上下文 · 原生视觉（推荐）' },
      { id: 'kimi-k2.7-code', d: '遗留 · 编程特化 · 2026-12 底全面下线' },
      { id: 'kimi-k2.7-code-highspeed', d: '遗留 · 高速版 · 2026-12 底全面下线' },
      { id: 'kimi-k2.6', d: '遗留 · 多模态 · 2026-12 底全面下线' }
    ] },
    { id: 'zhipu', name: '智谱 GLM', base: 'https://open.bigmodel.cn/api/anthropic', format: 'anthropic', def: 'glm-4.7-flash', models: [
      { id: 'glm-5.3', d: '旗舰 · 1M 上下文 / 128K 输出' },
      { id: 'glm-5.3-flash', d: '轻量 · 1M 上下文 · 多模态' },
      { id: 'glm-5.3-flashx', d: 'Flash 高速版' },
      { id: 'glm-5.2', d: '1M 上下文 · 长程 agent 工程' },
      { id: 'glm-5.1', d: '200K 上下文' },
      { id: 'glm-5-turbo', d: 'GLM-5 系列高速档' },
      { id: 'glm-5', d: '200K 上下文' },
      { id: 'glm-4.7', d: '上代旗舰 · 200K' },
      { id: 'glm-4.7-flashx', d: '4.7 高速轻量' },
      { id: 'glm-4.7-flash', d: '免费 · 轻量（推荐）' },
      { id: 'glm-4.6', d: '200K 上下文' },
      { id: 'glm-4.5', d: '混合推理' },
      { id: 'glm-4.5-air', d: '轻量混合推理' },
      { id: 'glm-4.5-airx', d: 'Air 高速版' },
      { id: 'glm-4.5-flash', d: '免费 · 轻量' },
      { id: 'glm-4-long', d: '1M 上下文 · 长文本' },
      { id: 'glm-4-plus', d: 'GLM-4 旗舰' },
      { id: 'glm-4-air-250414', d: 'GLM-4 轻量快照' },
      { id: 'glm-4-airx', d: 'GLM-4 极速轻量' },
      { id: 'glm-4-flashx-250414', d: 'GLM-4 极速快照' },
      { id: 'glm-4-flash-250414', d: '免费 · GLM-4 轻量快照' },
      { id: 'glm-z1-air', d: 'Z1 推理系列 · 轻量' },
      { id: 'glm-z1-airx', d: 'Z1 推理 · 高速' },
      { id: 'glm-z1-flashx', d: 'Z1 推理 · 极速' },
      { id: 'glm-z1-flash', d: 'Z1 推理 · 免费档' },
      { id: 'glm-5v-turbo', d: '视觉旗舰 · 200K 多模态' },
      { id: 'glm-4.6v', d: '视觉 · 200K' },
      { id: 'glm-4.6v-flash', d: '视觉轻量' },
      { id: 'glm-4.6v-flashx', d: '视觉极速' },
      { id: 'glm-4.5v', d: '视觉混合推理' },
      { id: 'glm-4.1v-thinking-flash', d: '视觉思考 · 轻量' },
      { id: 'glm-4.1v-thinking-flashx', d: '视觉思考 · 极速' },
      { id: 'glm-4v-plus-0111', d: '视觉旗舰快照' },
      { id: 'glm-4v-flash', d: '免费 · 视觉轻量' }
    ] },
    { id: 'dashscope', name: '阿里百炼 Qwen', base: 'https://dashscope.aliyuncs.com/apps/anthropic', format: 'anthropic', def: 'qwen-plus', models: [
      { id: 'qwen4-max', d: '旗舰 · 最强推理' },
      { id: 'qwen3.8-max', d: '3.8 代旗舰' },
      { id: 'qwen3.7-max', d: '3.7 代旗舰' },
      { id: 'qwen3.7-plus', d: '3.7 代均衡档' },
      { id: 'qwen3.8-flash', d: '1M 上下文 · 轻量高速' },
      { id: 'qwen3.7-flash', d: '3.7 代轻量' },
      { id: 'qwen3.6-plus', d: '3.6 代均衡档' },
      { id: 'qwen3.6-flash', d: '3.6 代轻量' },
      { id: 'qwen3.6-35b-a3b', d: '开源 MoE · 35B' },
      { id: 'qwen3.5-plus', d: '3.5 代均衡档' },
      { id: 'qwen3.5-flash', d: '3.5 代轻量' },
      { id: 'qwen3.5-397b-a17b', d: '开源旗舰 MoE' },
      { id: 'qwen3.5-122b-a10b', d: '开源 MoE · 122B' },
      { id: 'qwen3.5-27b', d: '开源稠密 · 27B' },
      { id: 'qwen3.5-35b-a3b', d: '开源 MoE · 35B' },
      { id: 'qwen3-coder-flash', d: '编程特化 · 轻量' },
      { id: 'qwen3-vl-plus', d: '视觉理解' },
      { id: 'qwen-max', d: '稳定别名 · 32K' },
      { id: 'qwen-plus', d: '稳定别名 · 1M（推荐）' },
      { id: 'qwen-flash', d: '稳定别名 · 1M 轻量' },
      { id: 'qwen-long', d: '10M 上下文 · 超长文档' },
      { id: 'qwen-mt-plus', d: '翻译特化' },
      { id: 'qwen-mt-flash', d: '翻译 · 轻量' },
      { id: 'qwen-mt-lite', d: '翻译 · 极速' },
      { id: 'deepseek-v4.1-flash-1017', d: '百炼托管 DeepSeek' },
      { id: 'deepseek-v4-pro-0813', d: '百炼托管 DeepSeek 旗舰' },
      { id: 'glm-5.3', d: '百炼托管智谱旗舰' },
      { id: 'kimi-k3.1-pro', d: '百炼托管 Kimi 旗舰' },
      { id: 'kimi-k3', d: '百炼托管 Kimi' },
      { id: 'MiniMax-M3.1-Flash', d: '百炼托管 MiniMax' },
      { id: 'mimo-v2.6-pro-ultraspeed', d: '百炼托管小米 MiMo' },
      { id: 'step-5-preview', d: '百炼托管阶跃星辰' }
    ] },
    { id: 'siliconflow', name: '硅基流动 SiliconFlow', base: 'https://api.siliconflow.cn/v1', format: 'openai', bridge: true, def: 'deepseek-ai/DeepSeek-V4.1-Flash', models: [
      { id: 'deepseek-ai/DeepSeek-V4.1-Flash', d: '1M · 多模态 · 高性价比（推荐）' },
      { id: 'deepseek-ai/DeepSeek-V4-Pro', d: '旗舰 MoE · 1M' },
      { id: 'deepseek-ai/DeepSeek-V4-Flash', d: '高速 MoE · 1M' },
      { id: 'deepseek-ai/DeepSeek-V4-Flash-Vision-Exp', d: '视觉实验版' },
      { id: 'deepseek-ai/DeepSeek-V4-Pro-0813', d: 'V4-Pro 正式快照' },
      { id: 'deepseek-ai/DeepSeek-V4-Flash-0731', d: 'V4-Flash 正式快照' },
      { id: 'deepseek-ai/DeepSeek-V3.2', d: 'DSA 稀疏注意力 · 164K' },
      { id: 'Pro/deepseek-ai/DeepSeek-V3.2', d: 'Pro 付费通道 · V3.2' },
      { id: 'deepseek-ai/DeepSeek-V3.2-Exp', d: 'V3.2 实验版' },
      { id: 'deepseek-ai/DeepSeek-V3.1-Terminus', d: 'V3.1 修订版' },
      { id: 'deepseek-ai/DeepSeek-V3.1', d: '混合思考模式' },
      { id: 'deepseek-ai/DeepSeek-V3', d: 'V3-0324' },
      { id: 'deepseek-ai/DeepSeek-R1', d: 'R1-0528 推理' },
      { id: 'Qwen/Qwen3.8-2.4T-A95B', d: 'Qwen3.8 开源旗舰 MoE' },
      { id: 'Qwen/Qwen3.6-27B', d: '稠密 27B · 视觉' },
      { id: 'Qwen/Qwen3.6-35B-A3B', d: 'MoE · 思考可切换' },
      { id: 'Qwen/Qwen3.5-9B', d: '轻量多模态' },
      { id: 'Qwen/Qwen3.5-27B', d: '稠密 27B 多模态' },
      { id: 'Qwen/Qwen3.5-35B-A3B', d: 'MoE 多模态' },
      { id: 'Qwen/Qwen3-VL-32B-Thinking', d: '视觉推理' },
      { id: 'Qwen/Qwen3-VL-32B-Instruct', d: '视觉指令' },
      { id: 'Qwen/Qwen3-VL-8B-Instruct', d: '视觉轻量' },
      { id: 'Qwen/Qwen3-Coder-480B-A35B', d: '编程旗舰 MoE' },
      { id: 'Qwen/Qwen3-32B', d: '思考可切换' },
      { id: 'Qwen/Qwen3-14B', d: '轻量' },
      { id: 'Qwen/Qwen3-8B', d: '极速轻量' },
      { id: 'Qwen/Qwen2.5-72B-Instruct', d: '上代 72B' },
      { id: 'Qwen/Qwen2.5-7B-Instruct', d: '上代 7B' },
      { id: 'zai-org/GLM-5.3', d: '智谱旗舰 · 1M' },
      { id: 'zai-org/GLM-5.3-Flash', d: '智谱轻量 · 1M 多模态' },
      { id: 'zai-org/GLM-5.2', d: '长程 agent · 1M' },
      { id: 'zai-org/GLM-5.1', d: '200K' },
      { id: 'zai-org/GLM-5', d: '200K' },
      { id: 'zai-org/GLM-4.7', d: '上代旗舰' },
      { id: 'zai-org/GLM-4.5-Air', d: '轻量混合推理' },
      { id: 'zai-org/GLM-5V-Turbo', d: '视觉旗舰' },
      { id: 'moonshotai/Kimi-K3', d: 'Kimi 旗舰 · 1M 视觉' },
      { id: 'moonshotai/Kimi-K2.7-Code', d: 'Kimi 编程特化' },
      { id: 'moonshotai/Kimi-K2.6', d: 'Kimi 多模态 agent' },
      { id: 'Pro/moonshotai/Kimi-K2.6', d: 'Pro 付费通道 · K2.6' },
      { id: 'MiniMaxAI/MiniMax-M3', d: 'MiniMax 旗舰 · 1M 多模态' },
      { id: 'meituan-longcat/LongCat-2.0', d: '美团 LongCat · agent' },
      { id: 'tencent/Hy4-preview', d: '腾讯 Hy4 预览 · 1M' },
      { id: 'tencent/Hy3', d: '腾讯 Hy3 · 256K' },
      { id: 'google/gemma-4-31B-it', d: 'Gemma 4 稠密 31B' },
      { id: 'google/gemma-4-26B-A4B-it', d: 'Gemma 4 MoE' },
      { id: 'openai/gpt-oss-120b', d: 'OpenAI 开源 120B' },
      { id: 'openai/gpt-oss-20b', d: 'OpenAI 开源 20B' },
      { id: 'ByteDance-Seed/Seed-OSS-36B-Instruct', d: '字节 Seed 开源 36B' },
      { id: 'inclusionAI/Ling-flash-2.0', d: '蚂蚁 Ling 轻量 MoE' }
    ] },
    { id: 'openai', name: 'OpenAI', base: 'https://api.openai.com/v1', format: 'openai', bridge: true, def: 'gpt-6.2-sol', models: [
      { id: 'gpt-6.2-astra', d: '6.2 旗舰 · 1.05M · 强推理/编程' },
      { id: 'gpt-6.2-sol', d: '6.2 均衡 · 1.05M · 高性价比（推荐）' },
      { id: 'gpt-6-astra', d: '6 代旗舰 · 1M 上下文' },
      { id: 'gpt-6.1-sol', d: '智能/成本均衡档' },
      { id: 'gpt-6.1-terra', d: '6.1 代中档 · 视觉推理/写作' },
      { id: 'gpt-6-luna', d: '高吞吐低成本档（推荐）' },
      { id: 'gpt-6-sol', d: 'GPT-6 均衡档' },
      { id: 'gpt-5.6-sol', d: '5.6 代旗舰' },
      { id: 'gpt-5.6-terra', d: '5.6 代中档' },
      { id: 'gpt-5.6-luna', d: '5.6 代轻量' },
      { id: 'gpt-5.5', d: '5.5 代旗舰' },
      { id: 'gpt-5.4', d: '5.4 代均衡' },
      { id: 'gpt-5.4-mini', d: '5.4 代轻量' },
      { id: 'gpt-5.4-nano', d: '5.4 代极速' },
      { id: 'gpt-5.2', d: '5.2 代均衡' },
      { id: 'gpt-5.2-codex', d: '5.2 编程特化' },
      { id: 'gpt-5.1', d: '5.1 代均衡' },
      { id: 'gpt-5.1-codex', d: '5.1 编程特化' },
      { id: 'gpt-5.1-codex-max', d: '5.1 编程长程档' },
      { id: 'gpt-5', d: 'GPT-5 基线' },
      { id: 'gpt-5-mini', d: 'GPT-5 轻量' },
      { id: 'gpt-5-nano', d: 'GPT-5 极速' },
      { id: 'gpt-5-pro', d: 'GPT-5 高算力档' },
      { id: 'gpt-4.1', d: '1M 上下文 · 长文本' },
      { id: 'gpt-4.1-mini', d: '4.1 轻量' },
      { id: 'gpt-4.1-nano', d: '4.1 极速' },
      { id: 'gpt-4o', d: '多模态经典' },
      { id: 'gpt-4o-mini', d: '多模态轻量经典' },
      { id: 'o3', d: '推理系列' },
      { id: 'o3-pro', d: '推理高算力档' },
      { id: 'o4-mini', d: '推理轻量' },
      { id: 'o1', d: '上代推理' },
      { id: 'gpt-oss-120b', d: '开源 120B' },
      { id: 'gpt-oss-20b', d: '开源 20B' }
    ] },
    { id: 'anthropic', name: 'Anthropic Claude', base: 'https://api.anthropic.com', format: 'anthropic', def: 'claude-sonnet-5-5', models: [
      { id: 'claude-fable-5-2', d: 'Fable 5.2 · 当前最强公开档 · 1M · 长程 agent' },
      { id: 'claude-fable-5-1', d: '上代 Fable · 1M' },
      { id: 'claude-opus-5-5', d: 'Opus 旗舰 · 1M · 常开思考' },
      { id: 'claude-sonnet-5-5', d: '均衡档 · 1M（推荐）' },
      { id: 'claude-haiku-5-5', d: '高速低成本 · 1M' },
      { id: 'claude-fable-5', d: '上代 Fable · 1M' },
      { id: 'claude-opus-5', d: '上代 Opus · 1M' },
      { id: 'claude-opus-4-8', d: 'Opus 4.8 · 1M' },
      { id: 'claude-opus-4-7', d: 'Opus 4.7 · 1M' },
      { id: 'claude-opus-4-6', d: 'Opus 4.6 · 1M' },
      { id: 'claude-sonnet-5', d: '上代 Sonnet · 1M' },
      { id: 'claude-sonnet-4-6', d: 'Sonnet 4.6 · 1M' },
      { id: 'claude-haiku-4-5', d: 'Haiku 4.5 · 200K' },
      { id: 'claude-opus-4-5', d: '遗留 Opus 4.5' },
      { id: 'claude-sonnet-4-5', d: '遗留 Sonnet 4.5' }
    ] },
    { id: 'gemini', name: 'Google Gemini', base: 'https://generativelanguage.googleapis.com/v1beta/openai', format: 'openai', bridge: true, def: 'gemini-3.8-flash', models: [
      { id: 'gemini-3.8-flash', d: '当前稳定主力 · 1M（推荐）' },
      { id: 'gemini-3.7-flash', d: '3.7 代 Flash · 1M' },
      { id: 'gemini-3.5-flash', d: '3.5 代 Flash · 1M' },
      { id: 'gemini-3.5-flash-lite', d: '3.5 代极速轻量' },
      { id: 'gemini-3.1-pro-preview', d: '3.1 Pro 预览 · 1M' },
      { id: 'gemini-3-pro-preview', d: '3 Pro 预览 · 2M' },
      { id: 'gemini-3-flash-preview', d: '3 Flash 预览' },
      { id: 'gemini-3.1-flash-lite', d: '3.1 代极速轻量' },
      { id: 'gemini-2.5-pro', d: '遗留 · 2026-12-01 起自动路由到 3.8-flash' },
      { id: 'gemini-2.5-flash', d: '遗留 Flash · 1M' },
      { id: 'gemini-2.5-flash-lite', d: '遗留极速轻量' },
      { id: 'gemini-4-carbon', d: 'Gemini 4 预览 · 旗舰' },
      { id: 'gemini-4-argon', d: 'Gemini 4 预览 · 均衡' },
      { id: 'gemini-4-hydrogen', d: 'Gemini 4 预览 · 轻量' }
    ] }
  ];
  // 已下线（或即将下线）旧模型名 → 迁移目标；加载旧配置时自动替换并提示
  var RETIRED_MODELS = {
    'deepseek-chat': 'deepseek-flash',
    'deepseek-reasoner': 'deepseek-flash',
    'kimi-latest': 'kimi-k3',
    'moonshot-v1-8k': 'kimi-k3',
    'moonshot-v1-32k': 'kimi-k3',
    'moonshot-v1-128k': 'kimi-k3',
    'moonshot-v1-auto': 'kimi-k3',
    'claude-opus-4-1': 'claude-opus-5-5',
    'gemini-3.6-flash': 'gemini-3.8-flash'
  };
  function providerById(id) { for (var i = 0; i < PROVIDERS.length; i++) if (PROVIDERS[i].id === id) return PROVIDERS[i]; return PROVIDERS[0]; }
  function guessProvider(base) {
    for (var i = 1; i < PROVIDERS.length; i++) if (PROVIDERS[i].base && base && base.indexOf(PROVIDERS[i].base.replace(/\/v1$/, '')) === 0) return PROVIDERS[i].id;
    return 'custom';
  }
  function fillModelSuggestions(p) {
    $('#modelSuggestions').innerHTML = effectiveModels(p).map(function (m) { return '<option value="' + esc(m.id) + '"></option>'; }).join('');
  }
  function modelIds(p) { return effectiveModels(p).map(function (m) { return m.id; }); }
  // ---------- 服务商实时模型目录（GET /models，按厂商缓存到本机） ----------
  var CATALOG_KEY = 'averis.api.catalog.v1';
  var liveCatalogs = {};
  try { liveCatalogs = JSON.parse(localStorage.getItem(CATALOG_KEY) || '{}') || {}; } catch (e) { liveCatalogs = {}; }
  function liveCatalogFor(p) { var e = liveCatalogs[p.id]; return e && e.models && e.models.length ? e : null; }
  function effectiveModels(p) {
    var live = liveCatalogFor(p);
    if (!live) return p.models;
    var byId = {};
    p.models.forEach(function (m) { byId[m.id] = m; });
    return live.models.map(function (m) {
      var st = byId[m.id];
      return { id: m.id, d: st && st.d ? st.d : ('实时目录' + (m.owned ? ' · ' + m.owned : '')) };
    });
  }
  function updateCatalogBadge() {
    var el = $('#catalogBadge'); if (!el) return;
    var p = providerById($('#setApiProvider').value);
    var live = liveCatalogFor(p);
    el.textContent = live ? ('实时目录 · ' + String(live.at || '').slice(0, 10) + ' · ' + live.models.length + ' 个') : ('目录快照 ' + CATALOG_DATE);
    el.classList.toggle('live', !!live);
  }
  function renderProviderGrid() {
    var grid = $('#providerGrid'); if (!grid) return;
    var list = PROVIDERS.filter(function (p) { return p.id !== 'custom'; }).concat(PROVIDERS.filter(function (p) { return p.id === 'custom'; }));
    grid.innerHTML = list.map(function (p) {
      return '<button type="button" class="provider-btn" data-provider="' + esc(p.id) + '" aria-pressed="false"><span>' + esc(p.name) + '</span></button>';
    }).join('');
    syncProviderGrid();
  }
  function syncProviderGrid() {
    var grid = $('#providerGrid'); if (!grid) return;
    var cur = $('#setApiProvider').value;
    Array.prototype.forEach.call(grid.querySelectorAll('.provider-btn'), function (b) {
      var on = b.getAttribute('data-provider') === cur;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }
  function renderApiStatus() {
    var ready = apiConfigured();
    var c = window.AVERIS_API_CONFIG || {};
    var test = window.AVERIS_CONNECTION_TEST;
    var tested = !!(test && test.signature === JSON.stringify([c.apiBase,c.apiModel,c.apiFormat]) && test.revision===c.connectionRevision && test.success);
    var p = providerById(c.apiProvider || $('#setApiProvider').value || 'custom');
    var badge = $('#apiStateBadge');
    if (badge) { badge.textContent = ready ? (tested ? '连接已验证' : '已保存，未验证') : '未配置'; badge.className = 'api-state ' + (tested ? 'ok' : 'warn'); }
    var dot = $('#apiStatusDot'); if (dot) dot.className = 'api-status-dot' + (ready ? ' ok' : '');
    var t = $('#apiStatusTitle'); if (t) t.textContent = ready ? (tested ? '最近一次连接测试成功' : '连接配置已保存，尚未验证可用性') : '尚未配置模型';
    var d = $('#apiStatusDesc'); if (d) d.textContent = ready ? ('服务商：' + p.name + '。更改端点或模型只影响下次运行；测试连接会发起最小请求。') : '填写端点、密钥和模型后测试连接。';
    var meta = $('#apiStatusMeta'); if (meta) meta.textContent = ready ? ((c.apiModel || '') + (c.apiBase ? (' · ' + c.apiBase) : '')) : '未选择服务商';
    var ed = $('#apiEntryDot'); if (ed) ed.className = 'api-entry-dot' + (ready ? ' ok' : '');
    var et = $('#apiEntryTitle'); if (et) et.textContent = ready ? (c.apiModel || '已配置模型') : '尚未配置模型';
    var es = $('#apiEntryDesc'); if (es) es.textContent = ready ? (p.name + ' · 点击管理可切换模型') : '配置服务商与 API Key 后即可开始真实求解';
    syncProviderGrid();
  }
  // 「默认模型」下拉与抽屉模型下拉共用 #setModel 选项：随厂商目录刷新，保留当前值
  function syncModelSelect(p, current) {
    var sel = $('#setModel'); var ids = modelIds(p);
    sel.innerHTML = ids.map(function (id) { return '<option value="' + esc(id) + '">' + esc(id) + '</option>'; }).join('');
    if (current && ids.indexOf(current) < 0) sel.innerHTML += '<option value="' + esc(current) + '">' + esc(current) + '</option>';
    sel.value = current || p.def || ids[0] || '';
  }
  // ---------- 厂商全量模型清单弹层 ----------
  function selectApiModel(id) {
    var model = String(id || '').trim(); if (!model) return;
    var provider = providerById($('#setApiProvider').value);
    $('#setApiModel').value = model;
    syncModelSelect(provider, model);
    if (!Array.prototype.some.call($('#modelSuggestions').options, function (option) { return option.value === model; })) {
      $('#modelSuggestions').insertAdjacentHTML('beforeend', '<option value="' + esc(model) + '"></option>');
    }
    syncApiConfig();
    if (!$('#modelPicker').hidden) renderModelPicker();
  }
  function renderModelPicker() {
    var p = providerById($('#setApiProvider').value);
    var q = ($('#modelPickerFilter').value || '').trim().toLowerCase();
    var models = effectiveModels(p);
    $('#modelPickerTitle').textContent = p.name + ' · ' + models.length + ' 个模型';
    var list = $('#modelPickerList');
    if (!models.length) {
      list.innerHTML = '<div class="model-picker-empty">自定义端点：模型 ID 由你的网关决定，请直接在上方输入框填写。</div>';
    } else {
      var currentId = $('#setApiModel').value.trim();
      var selectedIsInList = models.some(function (m) { return m.id === currentId; });
      var currentRow = currentId && !selectedIsInList
        ? '<div class="model-picker-current"><span><small>当前输入 / 不在目录列表</small><code>' + esc(currentId) + '</code></span><span class="current-check">' + svg('check', 14) + '</span></div>'
        : '';
      var rows = models.filter(function (m) { return !q || m.id.toLowerCase().indexOf(q) >= 0 || (m.d || '').toLowerCase().indexOf(q) >= 0; });
      list.innerHTML = currentRow + (rows.length
        ? rows.map(function (m) {
            var selected = m.id === currentId;
            return '<button type="button" class="model-picker-row' + (selected ? ' selected' : '') + '" data-id="' + esc(m.id) + '" aria-pressed="' + (selected ? 'true' : 'false') + '"><span class="model-picker-row-copy"><span class="mp-id">' + esc(m.id) + '</span><span class="mp-d">' + esc(m.d || '') + '</span></span><span class="model-picker-row-check">' + (selected ? svg('check', 15) : '') + '</span></button>';
          }).join('')
        : currentRow ? '' : '<div class="model-picker-empty">没有匹配「' + esc(q) + '」的模型，可清空筛选或直接输入模型 ID。</div>');
    }
    var live = liveCatalogFor(p);
    $('#modelPickerFoot').textContent = live ? ('实时目录 · ' + String(live.at || '').slice(0, 16).replace('T', ' ') + ' 获取 · 以厂商控制台为准') : ('目录快照 ' + CATALOG_DATE + ' · 以厂商控制台为准 · 也可在上方输入框手动填写任意模型 ID');
  }
  function openModelPicker() {
    $('#modelPickerFilter').value = '';
    renderModelPicker();
    var pop = $('#modelPicker');
    pop.hidden = false;
    // 下方空间不足时向上翻转，避免清单被视口底边裁切
    var r = pop.parentNode.getBoundingClientRect();
    var h = pop.offsetHeight;
    var below = window.innerHeight - r.bottom;
    pop.classList.toggle('up', below < h + 10 && r.top > below);
    $('#btnModelPick').setAttribute('aria-expanded', 'true');
    setTimeout(function () { $('#modelPickerFilter').focus(); }, 60);
  }
  function closeModelPicker() {
    $('#modelPicker').hidden = true;
    $('#btnModelPick').setAttribute('aria-expanded', 'false');
  }
  $('#btnModelPick').addEventListener('click', function () { if ($('#modelPicker').hidden) openModelPicker(); else closeModelPicker(); });
  $('#modelPickerClose').addEventListener('click', closeModelPicker);
  $('#modelPickerFilter').addEventListener('input', renderModelPicker);
  $('#modelPickerList').addEventListener('click', function (e) {
    var b = e.target && e.target.closest ? e.target.closest('.model-picker-row') : null;
    if (!b) return;
    var id = b.getAttribute('data-id');
    selectApiModel(id);
    closeModelPicker();
    toast('已选择模型：' + id + '；将用于下一次运行', { icon: 'check' });
  });
  document.addEventListener('click', function (e) {
    if ($('#modelPicker').hidden) return;
    if (e.target && e.target.closest && (e.target.closest('#modelPicker') || e.target.closest('#btnModelPick'))) return;
    closeModelPicker();
  });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !$('#modelPicker').hidden) closeModelPicker(); });
  function loadApiConfig() {
    var cfg = {};
    try { cfg = JSON.parse(localStorage.getItem(API_KEY) || '{}') || {}; } catch (e) {}
    var savedModel = cfg.apiModel || 'deepseek-flash';
    var migratedFrom = '';
    if (RETIRED_MODELS[savedModel]) { migratedFrom = savedModel; savedModel = RETIRED_MODELS[savedModel]; cfg.apiModel = savedModel; }
    $('#setApiBase').value = cfg.apiBase || '';
    $('#setApiKey').value = cfg.apiKey || '';
    $('#setApiModel').value = savedModel;
    $('#setApiFormat').value = cfg.apiFormat || 'auto';
    ensureOption($('#setTemplate'), cfg.paperFormat || '高教社杯');
    $('#setTemplate').value = cfg.paperFormat || '高教社杯';
    $('#setApiProvider').innerHTML = PROVIDERS.map(function (p) { return '<option value="' + p.id + '">' + p.name + '</option>'; }).join('');
    var pid = cfg.apiProvider || guessProvider(cfg.apiBase || '');
    $('#setApiProvider').value = pid;
    fillModelSuggestions(providerById(pid));
    syncModelSelect(providerById(pid), savedModel);
    renderProviderGrid();
    renderApiStatus();
    updateCatalogBadge();
    window.AVERIS_API_CONFIG = cfg;
    renderApiChip();
    if (migratedFrom) {
      try { localStorage.setItem(API_KEY, JSON.stringify(cfg)); } catch (e) {}
      toast('配置中的模型「' + migratedFrom + '」已下线或即将下线，已迁移为「' + savedModel + '」', { icon: 'info' });
    }
  }
  var apiSaveEpoch=0, apiSaveQueue=Promise.resolve();
  function syncApiConfig() {
    var out = {
      apiProvider: $('#setApiProvider').value,
      apiBase: $('#setApiBase').value.trim(),
      apiKey: $('#setApiKey').value.trim(),
      apiModel: $('#setApiModel').value.trim(),
      apiFormat: $('#setApiFormat').value,
      paperFormat: $('#setTemplate').value
    };
    var epoch=++apiSaveEpoch;
    window.AVERIS_CONNECTION_TEST=null;window.AVERIS_CONNECTION_ERROR='';
    function applied(connection) {
      if(epoch!==apiSaveEpoch)return true;
      window.AVERIS_API_CONFIG=connection;
      try{localStorage.setItem(API_KEY,JSON.stringify(connection));}catch(e){toast('连接已保存，但本机显示缓存写入失败：'+e.message,{icon:'info'});}
      if(connection.useStoredConnection&&$('#setApiKey').value===out.apiKey)$('#setApiKey').value='';
      if(connection.useStoredConnection)$('#setApiKey').placeholder='密钥已加密保存；留空保留原密钥';
      renderApiStatus();renderApiChip();if(window.AverisWorkspace)window.AverisWorkspace.refresh();return true;
    }
    if(window.electronAPI && window.electronAPI.averisWorkbench) {
      apiSaveQueue=apiSaveQueue.catch(function(){}).then(function(){return window.electronAPI.averisWorkbench('connectionSave',out);});
      window.AVERIS_CONNECTION_READY=apiSaveQueue.then(function(r){if(!r||!r.success)throw Error(r&&r.error||'连接保存失败');return applied(r.connection);}).catch(function(e){if(epoch===apiSaveEpoch){window.AVERIS_CONNECTION_ERROR=e.message;toast('配置未保存：'+e.message,{icon:'info'});}return false;});
    } else window.AVERIS_CONNECTION_READY=Promise.resolve(applied(out));
    renderApiChip();
    renderApiStatus();
    updateCatalogBadge();
    // 求解配置抽屉的模型与 API 模型保持同一概念：API 侧改模型时同步抽屉（启动时亦对齐）
    if (typeof cfg !== 'undefined' && cfg && cfg.model !== out.apiModel) { cfg.model = out.apiModel; saveCfg(); fillCfgControls(); }
    if (typeof cfg !== 'undefined' && cfg) renderCfgStrip();
    return window.AVERIS_CONNECTION_READY;
  }
  $('#setApiProvider').addEventListener('change', function () {
    var p = providerById(this.value);
    if (p.id !== 'custom') {
      $('#setApiBase').value = p.base;
      $('#setApiFormat').value = p.format;
      $('#setApiModel').value = p.def;
      fillModelSuggestions(p);
      syncModelSelect(p, p.def);
      toast('已填入「' + p.name + '」预设：' + p.models.length + ' 个模型可选（点「全部模型」查看），只需粘贴 API Key 即可求解' + (p.bridge ? '。注意：该厂商无原生 Anthropic 端点，工具调用经 OpenAI 转换，可能不稳定；建议优先 Kimi / GLM / DeepSeek / Claude' : ''), { icon: 'check' });
    } else {
      fillModelSuggestions(p);
      syncModelSelect(p, $('#setApiModel').value.trim());
      toast('自定义端点：手动填写 Base URL / 格式 / 模型', { icon: 'info' });
    }
    resetEndpointKey(true);
    if (!$('#modelPicker').hidden) renderModelPicker();
    syncApiConfig();
  });
  function apiOrigin() {
    try { return new URL($('#setApiBase').value).origin; } catch (_) { return ''; }
  }
  var apiDraftOrigin = apiOrigin();
  function resetEndpointKey(providerChanged) {
    var next = apiOrigin();
    if (!providerChanged && next && next === apiDraftOrigin) return;
    apiDraftOrigin = next;
    var key = $('#setApiKey'), reveal = $('#btnRevealKey');
    key.value = ''; key.type = 'password'; key.placeholder = '粘贴 API Key';
    if (reveal) { reveal.textContent = '显示'; reveal.setAttribute('aria-label', '显示密钥'); }
    window.AVERIS_CONNECTION_TEST = null;
  }
  $('#setApiBase').addEventListener('input', function () { resetEndpointKey(false); });
  ['#setApiBase', '#setApiKey', '#setApiFormat', '#setTemplate'].forEach(function (sel) {
    $(sel).addEventListener('change', function () { syncApiConfig(); });
  });
  $('#setApiModel').addEventListener('change', function () {
    syncModelSelect(providerById($('#setApiProvider').value), this.value.trim());
    if (!$('#modelPicker').hidden) renderModelPicker();
    syncApiConfig();
  });
  var providerGridEl = $('#providerGrid');
  if (providerGridEl) providerGridEl.addEventListener('click', function (e) {
    var b = e.target && e.target.closest ? e.target.closest('.provider-btn') : null;
    if (!b) return;
    var sel = $('#setApiProvider');
    sel.value = b.getAttribute('data-provider');
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  });
  var revealBtn = $('#btnRevealKey');
  if (revealBtn) revealBtn.addEventListener('click', function () {
    var input = $('#setApiKey');
    var show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    revealBtn.textContent = show ? '隐藏' : '显示';
    revealBtn.setAttribute('aria-label', show ? '隐藏密钥' : '显示密钥');
  });
  var refreshBtn = $('#btnRefreshModels');
  if (refreshBtn) refreshBtn.addEventListener('click', function () {
    var out = $('#modelRefreshResult');
    var c = probeCfg();
    if (!c.base || (!c.key && !(window.AVERIS_API_CONFIG||{}).hasKey)) { out.className = 'model-refresh-result err'; out.textContent = '先保存 Base URL 与 API Key，再拉取目录'; return; }
    if (!live || typeof window.electronAPI.averisApiProbe !== 'function') { out.className = 'model-refresh-result err'; out.textContent = '浏览器演示环境不支持拉取，请在桌面端使用'; return; }
    refreshBtn.disabled = true;
    out.className = 'model-refresh-result'; out.textContent = '正在向服务商拉取…';
    var catalogIdentity=JSON.stringify([c.base,c.model,c.format]);
    Promise.resolve(window.AVERIS_CONNECTION_READY).then(function(ok){if(ok===false)throw Error(window.AVERIS_CONNECTION_ERROR||'连接保存未完成');return window.electronAPI.averisApiProbe({ mode: 'models', base: c.base, key: c.key, format: c.format, model: c.model || 'x',useStoredConnection:!!(window.AVERIS_API_CONFIG||{}).useStoredConnection });})
      .then(function (r) {
        var now=probeCfg();if(catalogIdentity!==JSON.stringify([now.base,now.model,now.format]))return;
        if (!r || !r.success) throw new Error((r && r.error) || '拉取失败');
        var p = providerById($('#setApiProvider').value);
        liveCatalogs[p.id] = { at: new Date().toISOString(), models: (r.models || []).map(function (m) { return { id: m.id, owned: m.owned || '' }; }) };
        try { localStorage.setItem(CATALOG_KEY, JSON.stringify(liveCatalogs)); } catch (e) {}
        var cur = $('#setApiModel').value.trim();
        fillModelSuggestions(p); syncModelSelect(p, cur);
        if (!$('#modelPicker').hidden) renderModelPicker();
        updateCatalogBadge();
        out.className = 'model-refresh-result ok'; out.textContent = '已获取 ' + (r.count || (r.models || []).length) + ' 个模型；点「全部模型」选择后用于下一次运行。目录已保存在本机。';
        toast('已从服务商同步模型目录', { icon: 'check' });
      })
      .catch(function (e) { out.className = 'model-refresh-result err'; out.textContent = '拉取失败：' + ((e && e.message) || e); })
      .then(function () { refreshBtn.disabled = false; });
  });
  var openModelPageBtn = $('#btnOpenModelPage');
  if (openModelPageBtn) openModelPageBtn.addEventListener('click', function () { switchView('models'); });

  loadApiConfig();
  apiDraftOrigin = apiOrigin();

  // ---------- 端点探测：测延迟 / 测缓存命中（主进程发请求，避开浏览器 CORS） ----------
  function probeCfg() {
    return {
      base: $('#setApiBase').value.trim().replace(/\/+$/,''),
      key: $('#setApiKey').value.trim(),
      model: $('#setApiModel').value.trim(),
      format: $('#setApiFormat').value
    };
  }
  function friendlyProbeError(message) {
    var raw=String(message||'未知错误');
    if(/only accepts streaming|stream\s*:\s*true|stream.{0,64}true|streaming.{0,40}(required|only)/i.test(raw)) {
      return '该服务端要求 SSE 流式输出。Averis 已以 stream:true 请求；请确认网关支持 SSE 并透传 text/event-stream。原始响应：' + raw;
    }
    return raw;
  }
  function runProbe(mode) {
    var out = $('#apiProbeResult');
    var b1 = $('#btnProbeLatency'), b2 = $('#btnProbeCache');
    if (!live || typeof window.electronAPI.averisApiProbe !== 'function') {
      out.textContent = '浏览器演示模式无法实测网络：请在 Averis 桌面端使用探测。';
      out.className = 'api-probe-result err'; return;
    }
    var c = probeCfg();
    if (!c.base || (!c.key && !(window.AVERIS_API_CONFIG || {}).hasKey) || !c.model) {
      out.textContent = '请先填写 Base URL、API Key 与模型，再探测。';
      out.className = 'api-probe-result err'; return;
    }
    b1.disabled = b2.disabled = true;
    out.className = 'api-probe-result';
    out.textContent = mode === 'latency' ? '正在测延迟（最小请求，max_tokens=1）…' : '正在测缓存命中（连发两次相同长提示，读第二次 usage）…';
    var probeIdentity = JSON.stringify([c.base,c.model,c.format]),probeRevision;
    Promise.resolve(window.AVERIS_CONNECTION_READY).then(function(ok) {
      if(ok===false)throw Error(window.AVERIS_CONNECTION_ERROR || '连接保存未完成');
      probeRevision=(window.AVERIS_API_CONFIG||{}).connectionRevision;
      return window.electronAPI.averisApiProbe(Object.assign({ mode: mode, useStoredConnection:!!(window.AVERIS_API_CONFIG || {}).useStoredConnection }, c));
    }).then(function (r) {
      r = r || {};
      var now=probeCfg();
      if(probeIdentity!==JSON.stringify([now.base,now.model,now.format])||probeRevision!==(window.AVERIS_API_CONFIG||{}).connectionRevision)return;
      window.AVERIS_CONNECTION_TEST={signature:probeIdentity,revision:probeRevision,success:r.success===true,at:new Date().toISOString()};
      renderApiStatus();
      if (mode === 'latency') {
        out.textContent = r.success
          ? '延迟 ' + r.ms + ' ms · HTTP ' + r.status + ' · 模型 ' + c.model
          : '失败：' + friendlyProbeError(r.error || '未知错误') + (r.ms ? '（' + r.ms + ' ms）' : '');
      } else if (r.success) {
        if (r.hit == null) {
          out.textContent = '两次请求 ' + r.ms1 + ' / ' + r.ms2 + ' ms；该厂商未返回缓存字段（不支持或未启用上下文缓存）。';
        } else {
          var tot = (r.hit || 0) + (r.miss || 0);
          var pct = tot ? Math.round(r.hit / tot * 1000) / 10 : 0;
          out.textContent = '缓存命中 ' + r.hit + ' tokens / 未命中 ' + (r.miss == null ? '—' : r.miss) + '（命中率 ' + pct + '%）· 两次 ' + r.ms1 + ' / ' + r.ms2 + ' ms';
        }
      } else {
        out.textContent = '失败：' + friendlyProbeError(r.error || '未知错误');
      }
      out.className = 'api-probe-result ' + (r.success ? 'ok' : 'err');
    }).catch(function (e) {
      out.textContent = '探测异常：' + ((e && e.message) || e);
      out.className = 'api-probe-result err';
    }).then(function () { b1.disabled = b2.disabled = false; });
  }
  $('#btnProbeLatency').addEventListener('click', function () { runProbe('latency'); });
  $('#btnProbeCache').addEventListener('click', function () { runProbe('cache'); });

  // ---------- 面板收缩（会话栏 / 产出栏） ----------
  var live = !!(window.electronAPI && typeof window.electronAPI.launchTask === 'function');
  $('#topDemoBadge').hidden = live;   // 浏览器直开 = 演示模式；exe 内真实求解不挂演示牌
  var PANEL_KEY = 'averis.panels.v2';   // v2：旧键里混入过窄屏自动收起的状态，弃用一次
  var panelState = { sessions: true, output: true };
  try {
    var ps = JSON.parse(localStorage.getItem(PANEL_KEY) || '{}');
    if (typeof ps.sessions === 'boolean') panelState.sessions = ps.sessions;
    if (typeof ps.output === 'boolean') panelState.output = ps.output;
  } catch (e) {}

  function applyPanels(persist) {
    var wb = $('#view-workbench');
    wb.classList.toggle('sessions-collapsed', !panelState.sessions);
    wb.classList.toggle('output-collapsed', !panelState.output);
    var sp = $('#sessionPanel'), op = $('#outputPanel');
    sp.toggleAttribute('inert', !panelState.sessions);
    op.toggleAttribute('inert', !panelState.output);
    $('#btnToggleSessions').setAttribute('aria-pressed', String(panelState.sessions));
    $('#btnToggleOutput').setAttribute('aria-pressed', String(panelState.output));
    $('#btnToggleSessions').title = panelState.sessions ? '收起会话栏（Ctrl+B）' : '展开会话栏（Ctrl+B）';
    $('#btnToggleOutput').title = panelState.output ? '收起产出栏（Ctrl+J）' : '展开产出栏（Ctrl+J）';
    var badge = $('#outputBadge');
    badge.hidden = panelState.output || !Number($('#outputCount').textContent);
    if (persist !== false) { try { localStorage.setItem(PANEL_KEY, JSON.stringify(panelState)); } catch (e) {} }
  }
  function togglePanel(which) {
    panelState[which] = !panelState[which];
    applyPanels();
    toast(which === 'sessions'
      ? (panelState.sessions ? '会话栏已展开' : '会话栏已收起（Ctrl+B 恢复）')
      : (panelState.output ? '产出栏已展开' : '产出栏已收起（Ctrl+J 恢复）'), { icon: 'info' });
  }
  $('#btnToggleSessions').addEventListener('click', function () { togglePanel('sessions'); });
  $('#btnCollapseSessions').addEventListener('click', function () { togglePanel('sessions'); });
  $('#btnToggleOutput').addEventListener('click', function () { togglePanel('output'); });
  $('#btnCollapseOutput').addEventListener('click', function () { togglePanel('output'); });
  document.addEventListener('keydown', function (e) {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
    if (document.body.classList.contains('av-next')) return;
    if (!$('#view-workbench').classList.contains('active')) return;
    var k = e.key.toLowerCase();
    if (k === 'b') { e.preventDefault(); togglePanel('sessions'); }
    else if (k === 'j') { e.preventDefault(); togglePanel('output'); }
  });
  applyPanels();

  // 窄屏（≤1180px）：产出栏变为右侧浮层，进入窄屏自动收起、回到宽屏自动恢复，
  // 顶栏「产出」开关始终可见，保证任何宽度下产出文件都可达。
  var narrowMq = window.matchMedia('(max-width:1180px)');
  var autoCollapsedOutput = false;
  function syncNarrow(mq) {
    if (mq.matches) {
      if (panelState.output) { panelState.output = false; autoCollapsedOutput = true; applyPanels(false); }
    } else if (autoCollapsedOutput) {
      autoCollapsedOutput = false; panelState.output = true; applyPanels(false);
    }
  }
  if (typeof narrowMq.addEventListener === 'function') narrowMq.addEventListener('change', syncNarrow);
  else narrowMq.addListener(syncNarrow);
  syncNarrow(narrowMq);

  // ---------- 求解配置 ----------
  var CFG_KEY = 'averis.solve.config';
  var CFG_DEFAULT = { template: '自动识别', group: '本科组', lang: '中文', team: '', model: '', outDir: '', envCheck: true, autoOpen: false };
  var cfg = Object.assign({}, CFG_DEFAULT);
  try {
    var saved = JSON.parse(localStorage.getItem(CFG_KEY) || '{}');
    Object.keys(CFG_DEFAULT).forEach(function (k) { if (saved[k] !== undefined && saved[k] !== null) cfg[k] = saved[k]; });
  } catch (e) {}
  if (!cfg.model) cfg.model = (window.AVERIS_API_CONFIG && window.AVERIS_API_CONFIG.apiModel) || $('#setModel').value || 'deepseek-flash';
  var templateNames = ['自动识别'];
  try {
    templateNames = templateNames.concat(Array.prototype.slice.call($('#setTemplate').options).map(function (o) { return o.value; }).filter(function (v) { return v && v !== '自动识别'; }));
  } catch (e) {}

  function saveCfg() { try { localStorage.setItem(CFG_KEY, JSON.stringify(cfg)); } catch (e) {} }

  function applySolveConfig(value) {
    var next = value && typeof value === 'object' ? value : {};
    var previousTemplate = cfg.template;
    var previousModel = cfg.model;
    if (typeof next.template === 'string' && next.template.trim()) cfg.template = next.template.trim();
    if (['本科组', '研究生组'].indexOf(next.group) >= 0) cfg.group = next.group;
    if (['中文', 'English'].indexOf(next.lang) >= 0) cfg.lang = next.lang;
    if (typeof next.team === 'string') cfg.team = next.team.trim().slice(0, 24);
    if (typeof next.model === 'string' && next.model.trim()) cfg.model = next.model.trim();
    if (typeof next.envCheck === 'boolean') cfg.envCheck = next.envCheck;
    if (typeof next.autoOpen === 'boolean') cfg.autoOpen = next.autoOpen;
    // 输出目录沿用抽屉的后端确认流程，只有设置成功后才更新 cfg.outDir。
    saveCfg();
    fillCfgControls();
    renderCfgStrip();
    if (cfg.template !== previousTemplate) {
      ensureOption($('#setTemplate'), cfg.template);
      $('#setTemplate').value = cfg.template;
      applyTemplateLive(cfg.template);
    }
    if (cfg.model !== previousModel) {
      ensureOption($('#setModel'), cfg.model);
      ensureOption($('#setApiModel'), cfg.model);
      $('#setModel').value = cfg.model;
      $('#setApiModel').value = cfg.model;
    }
    if (cfg.template !== previousTemplate || cfg.model !== previousModel) syncApiConfig();
    return Object.assign({}, cfg);
  }

  function applyProjectPreferences(value) {
    var next = value && typeof value === 'object' ? value : {};
    if (['中文', 'English'].indexOf(next.lang) >= 0) cfg.lang = next.lang;
    if (['本科组', '研究生组'].indexOf(next.group) >= 0) cfg.group = next.group;
    if (typeof next.team === 'string') cfg.team = next.team.trim().slice(0, 24);
    // 项目偏好属于当前项目，避免覆盖全局求解默认。项目抽屉的显式修改仍由原控件保存。
    fillCfgControls();
    renderCfgStrip();
    return Object.assign({}, cfg);
  }

  function baseName(p) { return String(p || '').replace(/[\\/]+$/, '').split(/[\\/]/).pop() || p; }

  // 模型 API 是否可用于真实求解：只有 base + key 同时存在才算就绪。
  //   本机后端代理是有意留空配置的场景，由首次启动对话框的「仍然启动」放行。
  function apiConfigured() {
    var c = window.AVERIS_API_CONFIG || {};
    return !!(c.apiBase && (c.apiKey || c.hasKey));
  }
  function renderApiChip() {
    var chip = $('#topModelChip');
    if (!chip) return;
    var ready = apiConfigured();
    chip.textContent = ready ? ((window.AVERIS_API_CONFIG && window.AVERIS_API_CONFIG.apiModel) || 'deepseek-flash') : '未配置 API';
    if (chip.classList) chip.classList.toggle('warn', !ready);
    chip.title = ready ? '当前模型（点击修改 API 配置）' : '尚未配置模型 API，点击去配置';
    chip.setAttribute('role', 'button');
    chip.setAttribute('tabindex', '0');
  }
  function openApiSettings() {
    switchView('models');
    var key = $('#setApiKey');
    if (key) {
      try { key.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (e) {}
      setTimeout(function () { try { key.focus({ preventScroll: true }); } catch (e) {} }, 120);
    }
    toast('真实求解需要模型 API：选择服务商预设并粘贴 API Key，保存后回到工作台发送', { icon: 'info' });
  }

  function renderCfgStrip() {
    var ready = apiConfigured();
    var items = [
      { icon: 'file', label: '模板', value: cfg.template },
      { icon: 'users', label: '组别', value: cfg.group },
      { icon: 'globe', label: '语言', value: cfg.lang },
      { icon: 'hash', label: '队伍号', value: cfg.team || '未填写', missing: !cfg.team },
      { icon: 'cpu', label: '模型', value: ready ? cfg.model : '未配置 API', missing: !ready, cls: 'hide-sm', key: 'model' },
      { icon: 'folder', label: '输出', value: cfg.outDir ? baseName(cfg.outDir) : '默认目录', cls: 'hide-sm' }
    ];
    $('#configStrip').innerHTML = '<span class="strip-lead">' + svg('sliders', 13) + ' 求解配置</span>' +
      items.map(function (it) {
        return '<button type="button" class="cfg-chip' + (it.missing ? ' missing' : '') + (it.cls ? ' ' + it.cls : '') + '"' + (it.key ? ' data-key="' + it.key + '"' : '') + ' title="' + esc(it.label + '：' + it.value + '（点击修改）') + '">' +
          svg(it.icon, 12) + '<span>' + esc(it.label) + '</span><b>' + esc(it.value) + '</b></button>';
      }).join('');
    $$('#configStrip .cfg-chip').forEach(function (chip) {
      chip.addEventListener('click', function () {
        if (chip.dataset.key === 'model' && !apiConfigured()) { openApiSettings(); return; }
        openCfg();
      });
    });
  }

  function collectModels() {
    var set = [];
    Array.prototype.slice.call($('#setModel').options).forEach(function (o) { if (o.value && set.indexOf(o.value) < 0) set.push(o.value); });
    var cur = (window.AVERIS_API_CONFIG && window.AVERIS_API_CONFIG.apiModel) || '';
    if (cur && set.indexOf(cur) < 0) set.unshift(cur);
    if (cfg.model && set.indexOf(cfg.model) < 0) set.unshift(cfg.model);
    return set;
  }

  function segSet(sel, val) {
    $$(sel + ' button').forEach(function (b) {
      var on = b.dataset.val === val;
      b.classList.toggle('on', on);
      b.setAttribute('aria-checked', String(on));
    });
  }

  function fillCfgControls() {
    var tsel = $('#cfgTemplate');
    tsel.innerHTML = templateNames.map(function (n) { return '<option value="' + esc(n) + '">' + esc(n) + '</option>'; }).join('');
    if (templateNames.indexOf(cfg.template) < 0) { templateNames.push(cfg.template); tsel.innerHTML += '<option value="' + esc(cfg.template) + '">' + esc(cfg.template) + '</option>'; }
    tsel.value = cfg.template;
    tsel.disabled=!!(selectedSession() && selectedSession().real);
    segSet('#cfgGroup', cfg.group);
    segSet('#cfgLang', cfg.lang);
    $('#cfgTeam').value = cfg.team;
    var msel = $('#cfgModel');
    msel.innerHTML = collectModels().map(function (m) { return '<option value="' + esc(m) + '">' + esc(m) + '</option>'; }).join('');
    msel.value = cfg.model;
    $('#cfgOutDir').value = cfg.outDir;
    $('#cfgEnvCheck').setAttribute('aria-checked', String(cfg.envCheck));
    $('#cfgAutoOpen').setAttribute('aria-checked', String(cfg.autoOpen));
    $('#cfgLiveBadge').hidden = !live;
  }

  var cfgOpener;
  function openCfg() {
    cfgOpener = document.activeElement;
    fillCfgControls();
    $('#cfgDrawer').classList.add('open');
    $('#cfgDrawer').removeAttribute('inert');
    $('#cfgDrawer').setAttribute('aria-hidden', 'false');
    $('#cfgScrim').classList.add('open');
    $('#btnSolveConfig').setAttribute('aria-expanded', 'true');
    setTimeout(function () { $('#cfgTemplate').focus(); }, 120);
  }
  function closeCfg() {
    $('#cfgDrawer').classList.remove('open');
    $('#cfgDrawer').setAttribute('inert', '');
    $('#cfgDrawer').setAttribute('aria-hidden', 'true');
    $('#cfgScrim').classList.remove('open');
    $('#btnSolveConfig').setAttribute('aria-expanded', 'false');
    (cfgOpener || $('#btnSolveConfig')).focus();
  }
  $('#btnSolveConfig').addEventListener('click', function () {
    if ($('#cfgDrawer').classList.contains('open')) closeCfg(); else openCfg();
  });
  $('#btnCfgClose').addEventListener('click', closeCfg);
  $('#btnCfgDone').addEventListener('click', function () { closeCfg(); toast('求解配置已保存，将随下一次求解生效', { icon: 'check' }); });
  $('#cfgScrim').addEventListener('click', closeCfg);
  // 统一 Esc 栈：全屏预览 → 窄屏预览浮层 → 求解配置抽屉（逐层关闭，不互相穿透）
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape') return;
    if (!$('#edFull').hidden) { e.preventDefault(); edCloseFull(); return; }
    if ($('#view-editor').classList.contains('preview-open')) { e.preventDefault(); $('#edPreviewClose').click(); return; }
    if ($('#cfgDrawer').classList.contains('open')) closeCfg();
  });
  $('#cfgDrawer').setAttribute('inert', '');

  function applyTemplateLive(name) {
    if (!live || name === '自动识别') return;
    try {
      Promise.resolve(window.electronAPI.switchProject(name)).catch(function () {});
    } catch (e) {}
  }

  $('#cfgTemplate').addEventListener('change', function () {
    cfg.template = this.value; saveCfg(); renderCfgStrip();
    ensureOption($('#setTemplate'), this.value);
    $('#setTemplate').value = this.value;
    if (!window.AverisNextWorkbench) syncApiConfig();
    applyTemplateLive(this.value);
    toast('赛题模板：' + this.value, { icon: 'file' });
  });
  $$('#cfgGroup button').forEach(function (b) {
    b.addEventListener('click', function () { cfg.group = b.dataset.val; saveCfg(); segSet('#cfgGroup', cfg.group); renderCfgStrip(); });
  });
  $$('#cfgLang button').forEach(function (b) {
    b.addEventListener('click', function () {
      if (busy()) { toast('任务运行或载入中，请结束后再修改语言', { icon: 'info' }); return; }
      cfg.lang = b.dataset.val;
      var s = selectedSession(); if (s && s.real) s.lang = cfg.lang;
      saveCfg(); segSet('#cfgLang', cfg.lang); renderCfgStrip();
    });
  });
  $('#cfgTeam').addEventListener('input', function () {
    cfg.team = this.value.trim(); saveCfg(); renderCfgStrip();
  });
  $('#cfgModel').addEventListener('change', function () {
    cfg.model = this.value; saveCfg(); renderCfgStrip();
    ensureOption($('#setApiModel'), this.value); ensureOption($('#setModel'), this.value);
    $('#setApiModel').value = this.value; $('#setModel').value = this.value;
    if (!window.AverisNextWorkbench) syncApiConfig();
    toast('求解模型：' + this.value, { icon: 'cpu' });
  });

  function showOutDir(r) {
    if (r && r.defaultRoot) {
      $('#cfgOutDir').placeholder = r.defaultRoot;
      $('#cfgDirHelp').textContent = '默认：' + r.defaultRoot + '（求解产出的保存位置，任务运行中不可切换）';
    }
    if (r && r.activeRoot && !cfg.outDir) { cfg.outDir = r.activeRoot; saveCfg(); }
    $('#cfgOutDir').value = cfg.outDir;
    renderCfgStrip();
  }
  function applyOutDir(p) {
    if (!live) { cfg.outDir = p; saveCfg(); $('#cfgOutDir').value = p; renderCfgStrip(); toast('论文生成路径：' + (p || '默认目录'), { icon: 'folder' }); return; }
    Promise.resolve(window.electronAPI.setSolveOutputRoot(p)).then(function (r) {
      if (r && r.success) {
        cfg.outDir = r.activeRoot || p; saveCfg();
        $('#cfgOutDir').value = cfg.outDir; showOutDir(r);
        toast('论文生成路径：' + cfg.outDir, { icon: 'folder' });
      } else {
        toast((r && r.error) || '设置保存位置失败', { icon: 'info' });
        $('#cfgOutDir').value = cfg.outDir;
      }
    }).catch(function (e) { toast('设置保存位置失败：' + e.message, { icon: 'info' }); });
  }
  $('#btnPickDir').addEventListener('click', function () {
    if (!live) { toast('浏览器演示模式：在桌面端可直接选择目录', { icon: 'info' }); return; }
    Promise.resolve(window.electronAPI.openFolderDialog({ title: '选择论文生成目录' })).then(function (paths) {
      if (paths && paths.length) applyOutDir(paths[0]);
    }).catch(function () {});
  });
  $('#btnResetDir').addEventListener('click', function () {
    if (!live) { cfg.outDir = ''; saveCfg(); $('#cfgOutDir').value = ''; renderCfgStrip(); toast('已恢复默认输出目录', { icon: 'check' }); return; }
    Promise.resolve(window.electronAPI.resetSolveOutputRoot()).then(function (r) {
      if (r && r.success) {
        cfg.outDir = r.activeRoot || r.defaultRoot || ''; saveCfg();
        $('#cfgOutDir').value = cfg.outDir; showOutDir(r);
        toast('已恢复默认输出目录', { icon: 'check' });
      } else toast((r && r.error) || '恢复默认失败', { icon: 'info' });
    }).catch(function (e) { toast('恢复默认失败：' + e.message, { icon: 'info' }); });
  });
  $('#cfgOutDir').addEventListener('change', function () {
    var v = this.value.trim();
    if (v) applyOutDir(v);
  });
  $('#cfgEnvCheck').addEventListener('click', function () {
    cfg.envCheck = !cfg.envCheck; saveCfg();
    this.setAttribute('aria-checked', String(cfg.envCheck));
  });
  $('#cfgAutoOpen').addEventListener('click', function () {
    cfg.autoOpen = !cfg.autoOpen; saveCfg();
    this.setAttribute('aria-checked', String(cfg.autoOpen));
  });
  $('#btnCfgReset').addEventListener('click', function () {
    cfg = Object.assign({}, CFG_DEFAULT, { model: (window.AVERIS_API_CONFIG && window.AVERIS_API_CONFIG.apiModel) || 'deepseek-flash' });
    saveCfg(); fillCfgControls(); renderCfgStrip();
    // 恢复默认后同步「偏好设置」两个 select + API 配置，避免抽屉与设置页显示不一致
    ensureOption($('#setTemplate'), cfg.template); $('#setTemplate').value = cfg.template;
    ensureOption($('#setModel'), cfg.model); $('#setModel').value = cfg.model;
    ensureOption($('#setApiModel'), cfg.model); $('#setApiModel').value = cfg.model;
    if (!window.AverisNextWorkbench) syncApiConfig();
    if (live) { try { Promise.resolve(window.electronAPI.resetSolveOutputRoot()).then(showOutDir).catch(function () {}); } catch (e) {} }
    toast('求解配置已恢复默认', { icon: 'check' });
  });

  // 启动时与内核对齐：论文模板全量列表 / 模板列表 / 输出目录 / 持久化模型与模板
  function syncPaperFormatOptions(list) {
    var sel = $('#setTemplate'); if (!sel) return;
    var cur = sel.value || cfg.paperFormat || '高教社杯';
    var names = ['自动识别'];
    list.forEach(function (f) {
      var v = f && (f.value || f.name); if (typeof v !== 'string' || !v || v === '自动识别') return;
      if (names.indexOf(v) < 0) names.push(v);
    });
    if (cur && cur !== '自动识别' && names.indexOf(cur) < 0) names.push(cur);
    sel.innerHTML = names.map(function (n) { return '<option value="' + esc(n) + '">' + esc(n) + '</option>'; }).join('');
    sel.value = cur;
  }
  if (live) {
    try {
      Promise.resolve(window.electronAPI.listPaperFormats()).then(function (r) {
        var fmts = (r && r.formats) || [];
        if (Array.isArray(fmts) && fmts.length) syncPaperFormatOptions(fmts);
      }).catch(function () {});
    } catch (e) {}
    try {
      Promise.resolve(window.electronAPI.listTemplates()).then(function (r) {
        var list = (r && r.templates) || r || [];
        if (Array.isArray(list) && list.length) {
          templateNames = ['自动识别'].concat(list.map(function (t) { return (t && t.name) || t; }).filter(function (v) { return typeof v === 'string' && v && v !== '自动识别'; }));
          if (cfg.template !== '自动识别' && templateNames.indexOf(cfg.template) >= 0) applyTemplateLive(cfg.template);
          fillCfgControls(); renderCfgStrip();
        }
      }).catch(function () {});
      Promise.resolve(window.electronAPI.getSolveOutputConfig()).then(function (r) {
        if (r && r.success) showOutDir(r);
      }).catch(function () {});
    } catch (e) {}
    // 单一事实源 = API 配置（launchTask 实际用的就是它）。抽屉模型只向 API 配置对齐，
    //   绝不反向覆盖：否则用户在 API 面板选好的自定义模型会被抽屉里的旧值悄悄改掉。
    var apiModel = window.AVERIS_API_CONFIG && window.AVERIS_API_CONFIG.apiModel;
    if (apiModel && cfg.model !== apiModel) {
      cfg.model = apiModel;
      ensureOption($('#setModel'), apiModel);
      saveCfg(); fillCfgControls(); renderCfgStrip();
    }
  }
  renderCfgStrip();

  // ---------- 首次求解：模型就绪检查 ----------
  // 未配置 base+key 时先不启动任务，给出「去配置 / 先看演示 / 仍然启动」三选一，
  //   避免工作区建好、题面复制完才发现没有模型可用。仍然启动用于本机后端代理场景。
  var setupResolver = null;
  var apiGateAck = false;
  function apiSetupGate() {
    if (!live || apiGateAck || apiConfigured()) return Promise.resolve(true);
    return new Promise(function (resolve) {
      if (setupResolver) { resolve(false); return; }   // 已有对话框：本次提交直接放弃，避免叠加
      setupResolver = resolve;
      var d = $('#setupDialog');
      if (d && typeof d.showModal === 'function') {
        try { d.showModal(); } catch (e) { setupResolver = null; resolve(true); }
      } else {
        setupResolver = null;
        resolve(true);   // 无对话框能力（旧壳/自动化）不阻断
      }
    });
  }
  function settleSetup(ok) {
    var r = setupResolver; setupResolver = null;
    var d = $('#setupDialog');
    try { if (d && d.open) d.close(); } catch (e) {}
    if (r) r(ok);
    return !!r;
  }
  function startDemo() {
    if (busy()) { toast('请先停止当前任务，再查看演示', { icon: 'info' }); return; }
    saveSessionView(undefined, true);
    demoTask = true;
    var demo = { id: 'demo-' + Date.now(), title: '例题演示（不接模型）', badge: '演示中',
      time: '刚刚', icon: 'flask', run: true, local: true, demo: true, mode: modes[modeIdx] };
    sessions.unshift(demo); activeSessionId = demo.id;
    renderSessions(); renderRecent(); syncSend();
    startSend('例题演示：某酯化反应在 343–403 K、0.4–1.6 MPa 区间的饱和蒸气压建模与论文写作，请完整展示读题、建模、求解到论文的全流程。');
  }
  $('#setupGoConfig').addEventListener('click', function () { settleSetup(false); openApiSettings(); });
  $('#setupDemo').addEventListener('click', function () {
    var had = settleSetup(false);
    if (had) setTimeout(startDemo, 0);   // 等原提交的 pending 先释放
  });
  $('#setupSkip').addEventListener('click', function () {
    apiGateAck = true; settleSetup(true);
    toast('已跳过模型配置检查；若端点不可用，任务会在启动阶段报错', { icon: 'info' });
  });
  // ESC 关闭对话框 = 放弃本次提交（不清空输入框，配置后可再次发送）
  $('#setupDialog').addEventListener('cancel', function () {
    var r = setupResolver; setupResolver = null;
    if (r) r(false);
  });

  // 求解前环境自检（可在配置中关闭）
  function preflight() {
    var gate = !live ? Promise.resolve(true)
      : (typeof apiSetupGate === 'function' ? apiSetupGate() : Promise.resolve(true));
    return gate.then(function(ready) {return window.AVERIS_CONNECTION_READY ? Promise.resolve(window.AVERIS_CONNECTION_READY).then(function(ok){return ready && ok!==false;}) : ready;}).then(function (ready) {
      if (!ready) return false;
      if (!cfg.envCheck) return true;   // 环境自检可关闭，但模型就绪检查仍生效
      if (window.AverisWorkspace && !window.AverisWorkspace.requiredEnvironment().length) return true;
      return Promise.resolve().then(function () {
        if (typeof window.electronAPI.checkEnvironment !== 'function') throw new Error('自检接口不可用');
        return window.electronAPI.checkEnvironment();
      }).then(function (r) {
        var res = (r && r.results) || {};
        var required = window.AverisWorkspace ? window.AverisWorkspace.requiredEnvironment() : ['python', 'latex', 'pandoc'];
        var bad = required.filter(function (k) { return !res[k] || res[k].ok !== true; });
        if (bad.length) {
          toast('环境自检未通过：' + bad.join(' / ') + '，请先修复环境或在求解配置中关闭自检', { icon: 'info' });
          return false;
        }
        return true;
      }).catch(function (e) {
        toast('环境自检失败，尚未启动任务：' + ((e && e.message) || '无法读取环境状态'), { icon: 'info' });
        return false;
      });
    });
  }

  // ---------- 环境自检 ----------
  var env = bridge.environment();
  if (env && typeof env.then === 'function') {
    env.then(function (r) {
      var res = (r && r.results) || {};
      console.info('[Averis] 环境：', (res.python || {}).version || '', '|', (res.latex || {}).version || '', '|', (res.pandoc || {}).version || '');
    }).catch(function () {});
  } else if (env) {
    console.info('[Averis] 内置环境：', env.python, '|', env.latex, '|', env.pandoc);
  }

  // 只读调试口：供 CDP 自动化断言内部状态（无行为副作用）
  window.__averisDebug = {
    get edActive() { return edActive; }, get edDirty() { return edDirty; },
    get edOpenSeq() { return edOpenSeq; }, get edProject() { return edProject; },
    get edNodes() { return edNodes; }, get running() { return running; },
    get pending() { return pending; }, get stopping() { return stopping; },
    edOpen: edOpen, edSave: edSave, edRefreshTree: edRefreshTree, send: function (t) { return send(t, true); }, toast: toast
  };
  window.AverisApp = {
    openBrowserPaper:openBrowserPaper,
    selected: selectedSession,
    createDraft:function(title,template,projectPath){
      if(busy())return false;
      if(window.AverisWorkspace)window.AverisWorkspace.captureDraft();
      saveSessionView(undefined,true);
      var s={id:'draft-'+Date.now(),title:title,badge:'草稿',local:true,draftProject:true,template:template,real:false,path:projectPath||'',preparedPath:projectPath||''};
      sessions.unshift(s);activeSessionId=s.id;cfg.template=template;saveCfg();
      $('#chatTitle').textContent=title;$('#topProjectChip').textContent=title;
      $('#chatFlow').innerHTML='';$('#chatInput').value='';uploads={problem:[],data:[]};
      renderAttachments();renderSessions();syncSend();switchView('workbench');return true;
    },
    draftSessions:function(items){items.forEach(function(s){if(s.draftProject&&!sessions.some(function(x){return x.id===s.id;}))sessions.unshift(s);});renderSessions();},
    sessions:function(){return sessions;},
    busy:busy,
    chatRunning:function(){return running||stopping;},
    setChatStatus:setChatStatus,
    updateChatJump:updateChatJump,
    uploads:function(){return uploads;},
    restoreUploads:function(value){uploads=value||{problem:[],data:[]};renderAttachments();},
    config:function(){return cfg;},
    solveTemplates:function(){var names=templateNames.slice();if(cfg.template&&names.indexOf(cfg.template)<0)names.push(cfg.template);return names;},
    modelProviders:function(){
      return PROVIDERS.map(function (p) {
        return {
          id:p.id, name:p.name, base:p.base || '', format:p.format || 'auto', def:p.def || '',
          models:(p.models || []).map(function (m) { return { id:m.id, d:m.d || '' }; })
        };
      });
    },
    applySolveConfig:applySolveConfig,
    applyProjectPreferences:applyProjectPreferences,
    setTemplate:function(value){cfg.template=value;saveCfg();fillCfgControls();renderCfgStrip();},
    openSolveConfig:function(){if($('#cfgDrawer').classList.contains('open'))closeCfg();else openCfg();},
    openCurrentFolder:function(){
      var s=selectedSession(),folder=s&&s.path||cfg.outDir;
      if(live&&folder&&window.electronAPI&&typeof window.electronAPI.openInFinder==='function'){
        try{window.electronAPI.openInFinder(folder);return;}catch(e){}
      }
      toast('论文生成目录：'+(cfg.outDir||'默认工作区（可在求解配置中修改）'),{icon:'folder'});
    },
    activate:activateSession,
    view:switchView,
    newProject:function(){ $('#btnNewTask').click(); },
    submit:send,
    refreshConfig:function(){renderApiStatus();renderApiChip();renderCfgStrip();},
    returnFromEditor:function(){
      if(edDirty||edSavePending||edLoading||edCompiling||edExporting){toast('请先保存修改并等待编辑器操作完成，再返回项目',{icon:'info'});return false;}
      if(edReturnToNext&&window.AverisNextWorkbench&&typeof window.AverisNextWorkbench.returnFromEditor==='function'){
        const returned=window.AverisNextWorkbench.returnFromEditor();
        if(returned!==false){if(edLocalName){edResetPaper();$('#editorPreview').replaceChildren();}edReturnToNext=false;return true;}
      }
      edReturnToNext=false;switchView('workbench');return true;
    },
    openProjectInEditor:function(project){
      if(!project||typeof project.path!=='string'||!project.path){toast('当前项目没有可打开的本机路径',{icon:'info'});return false;}
      return openTaskInEditor({title:project.title||project.name||'项目',path:project.path,pdfFile:project.pdfFile||null,manualPaperEdit:true,real:true});
    },
    editor:function(){var s=selectedSession();if(s&&s.real)openTaskInEditor(s);else toast('请先选择真实项目',{icon:'info'});}
  };
})();
