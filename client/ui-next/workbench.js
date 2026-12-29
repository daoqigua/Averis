/* Averis 5.0 desktop workbench. The classic renderer remains mounted for safe fallback. */
(function (window, document) {
  'use strict';
  const FLAG = 'averis.ui.vnext';
  // Keep the legacy DOM for compatibility services, but never expose a second user-facing workbench.
  try { localStorage.removeItem(FLAG); } catch (_) {}

  const api = window.electronAPI || {};
  const motion = window.AverisMotion;
  const narrow = matchMedia('(max-width:860px)');
  let root;
  const $ = (selector, scope) => (scope || root || document).querySelector(selector);
  const escapeHtml = (value) => String(value == null ? '' : value).replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
  const pathsEqual = (a, b) => String(a || '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase() === String(b || '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  const paths = {
    copy: '<rect x="8" y="8" width="13" height="13" rx="2"/><path d="M15 5V4a1 1 0 0 0-1-1H5a2 2 0 0 0-2 2v9a1 1 0 0 0 1 1h1"/>',
    edit: '<path d="m4 16 12-12a2.8 2.8 0 0 1 4 4L8 20l-5 1zM14 6l4 4"/>',
    row: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M3 15h18M7 12h10"/>',
    column: '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M9 3v18M15 3v18M12 7v10"/>',
    success: '<circle cx="12" cy="12" r="9"/><path d="m8 12 2.6 2.6L16 9"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-9v.5"/>',
    warning: '<path d="M10.4 4a1.85 1.85 0 0 1 3.2 0l8 14A1.9 1.9 0 0 1 20 21H4a1.9 1.9 0 0 1-1.6-3zM12 9v5m0 3v.2"/>',
    error: '<circle cx="12" cy="12" r="9"/><path d="M12 7v6m0 3v.4"/>',
    arrow: '<path d="M4 12h15m-6-6 6 6-6 6"/>',
    refresh: '<path d="M20 11a8 8 0 1 0-2 6M20 5v6h-6"/>',
    panel: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/>',
    mark: '<g transform="scale(.75)" stroke="none"><path d="M2.2 27 15.7 1.8 29.6 27h-6.3L15.7 12 8.2 27z" fill="currentColor"/><ellipse cx="16" cy="21.5" rx="15.1" ry="4.8" transform="rotate(-22 16 21.5)" fill="none" stroke="#5292ff" stroke-width="2.6"/></g>',
    grid: '<rect x="3" y="3" width="7" height="7" rx="1.4"/><rect x="14" y="3" width="7" height="7" rx="1.4"/><rect x="3" y="14" width="7" height="7" rx="1.4"/><rect x="14" y="14" width="7" height="7" rx="1.4"/>',
    moon: '<path d="M20.6 14A9 9 0 0 1 10 3.4 9 9 0 1 0 20.6 14Z"/>',
    model: '<path d="m12 2 9 5v10l-9 5-9-5V7zM3 7l9 5 9-5m-9 5v10m-4.5-17L16.5 10"/>',
    pulse: '<path d="M2 12h5l3-9 4 18 3-9h5"/>',
    desktop: '<rect x="2" y="4" width="20" height="13.5" rx="2"/><path d="M9 21h6m-3-3v3"/>',
    next: '<path d="m9 6 6 6-6 6"/>',
    add: '<path d="M12 5v14M5 12h14"/>', search: '<circle cx="11" cy="11" r="6"/><path d="m16 16 4 4"/>',
    star: '<path d="m12 3 2.7 5.5 6.1.9-4.4 4.3 1 6.1L12 16.9 6.6 19.8l1-6.1-4.4-4.3 6.1-.9z"/>',
    settings: '<path d="m10 2-.6 2.7-2.1 1.2-2.6-.8-2 3.5L4.8 11v2l-2.1 2.4 2 3.5 2.6-.8 2.1 1.2.6 2.7h4l.6-2.7 2.1-1.2 2.6.8 2-3.5-2.1-2.4v-2l2.1-2.4-2-3.5-2.6.8-2.1-1.2L14 2z"/><circle cx="12" cy="12" r="3.2"/>',
    file: '<path d="M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8zM14 3v5h5M9 12h6m-6 4h4"/>', spark: '<path d="m12 3 2 6 6 3-6 2-2 7-2-7-6-2 6-3z"/>',
    upload: '<path d="M12 16V4m0 0L7 9m5-5 5 5M4 18h16"/>', send: '<path d="m4 12 16-8-6 16-2.5-6.5z"/>',
    stop: '<rect x="7" y="7" width="10" height="10" rx="2"/>', close: '<path d="m6 6 12 12M18 6 6 18"/>',
    library: '<path d="M4 4v16M9 4v16m5-15 4-1 4 15-4 1z"/>', folder: '<path d="M3 18V6a2 2 0 0 1 2-2h5l2.5 3H19a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
    profile: '<circle cx="12" cy="8" r="4"/><path d="M4.5 21a7.5 6 0 0 1 15 0"/>',
    usage: '<path d="M4 19V12m5 7V8m5 11V5m5 14v-9"/><path d="M3 20h18"/><circle cx="9" cy="8" r="1" fill="currentColor" stroke="none"/><circle cx="14" cy="5" r="1" fill="currentColor" stroke="none"/>',
    chart: '<path d="M4 19V5M4 19h16"/><path d="m7 15 4-4 3 2 5-7"/><circle cx="19" cy="6" r="1.5" fill="currentColor" stroke="none"/>',
    globe: '<circle cx="12" cy="12" r="8"/><path d="M4 12h16m-8-8c2 2 3 5 3 8s-1 6-3 8c-2-2-3-5-3-8s1-6 3-8z"/>'
  };
  const icon = (name, size = 18) => `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name] || paths.file}</svg>`;
  function stateMessage(mark,title,detail='',action='') {
    return `<div class="av-state ${mark}" role="${mark==='error'?'alert':'status'}">
      ${mark==='loading'?'<span class="av-loading" aria-hidden="true"></span>':icon(mark,22)}
      <div><strong>${escapeHtml(title)}</strong>${detail?`<small>${escapeHtml(detail)}</small>`:''}</div>${action}</div>`;
  }
  const PROFILE_NAME_KEY = 'averis.profile.name', PROFILE_AVATAR_KEY = 'averis.profile.avatar';
  function localProfile() {
    let name = '', avatar = '';
    try {
      name = String(localStorage.getItem(PROFILE_NAME_KEY) || '').trim().slice(0, 40);
      const raw = String(localStorage.getItem(PROFILE_AVATAR_KEY) || '');
      if (raw.length <= 500000 && /^data:image\/(?:jpeg|png);base64,[A-Za-z0-9+/=]+$/.test(raw)) avatar = raw;
    } catch (_) {}
    return { name, avatar };
  }
  function profileMark(size = 18) {
    const p = localProfile();
    if (p.avatar) return `<img class="av-profile-image" src="${p.avatar}" alt="">`;
    if (p.name) return `<span class="av-profile-initial">${escapeHtml(p.name.slice(0,1))}</span>`;
    return icon('profile', size);
  }
  function formatUsageTokens(value) {
    const n = Number(value);
    if (!Number.isSafeInteger(n) || n < 0) return '—';
    if (n >= 1e6) return (n / 1e6).toFixed(1) + 'M';
    if (n >= 1e4) return (n / 1e4).toFixed(1) + '万';
    return String(n);
  }
  const desktop = typeof api.averisWorkbench === 'function';
  const browserFiles = new Map();
  const browserIndex = 'averis.browser.projects';
  const fileApi = desktop ? api : {
    async readFileContent(path, {maxBytes}) {
      const file = browserFiles.get(path);
      if (!file) throw new DOMException('浏览器只保留了文件信息。请重新选择同名原文件。','NotFoundError');
      if (file.size > maxBytes) throw Error('超过预览上限，请在本机打开。');
      if (file.type.startsWith('image/')) {
        const dataUrl = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result);
          reader.onerror = () => reject(reader.error);
          reader.readAsDataURL(file);
        });
        return {success:true, dataUrl};
      }
      return {success:true, text:await file.text()};
    }
  };
  let lastNativeMaterial = '';
  const state = {
    view: 'dashboard', tab: 'overview', theme: 'light', appearance: null, appearanceObserver: null, settingsSection: 'connection', projects: [], active: null,
    loading: true, filter: '', typeFilter: '', order: 'recent', shelf: 'current', inputs: new Map(),
    history: new Map(), fileViews:new Map(), logFilter: '', logQuery: '', working: false, listError: '', readError: '',
    run: null, snapshot: null, connection: null, currentRunId: null, events: [], messages: [], source: 'agent',
    draft: emptyDraft(), busy: false, stopPending:false, panel: false,
    usage: null, projectPreferences: null,
    usageGeneration: 0,
    backgroundChecks: new Map(), uncertainStarts: new Set(),
    generation: 0, listGeneration: 0, readGeneration: 0, eventVersion: 0, mounted: false, awaitingRunSnapshot: false, knownRunByPath: new Map(), pendingStarts: new Map(), stopRequests: new Map(), filePickerBusy: false, attachBusy: false, pendingPrompt: null, pendingTaskDurable: null, inspectorTab: 'results',
    taskMode: 'solve', preflight: null, eventSequence: 0, teamReviewCleared: false,
    chatWrites:new Map(), chatRevision:Date.now(), chatReady:false, chatError:'',
    settingsDispose: null, inspectorHandle: null, unsubEvents: null,
    favorites: loadPathSet('averis.projectFavorites'), recentProjects: loadPathList('averis.recentProjects').map(projectPathKey), projectsExpanded: false
  };

  function mount() {
    if (state.mounted) return;
    state.mounted = true;
    const classic = document.querySelector('.app-shell');
    if (classic) classic.hidden = true;
    document.body.classList.add('av-next');
    state.appearance = window.AverisAppearance?.load?.() || null;
    applyAppearance(state.appearance);
    state.appearanceObserver = window.AverisAppearance?.observe?.(() => applyAppearance(state.appearance)) || null;
    root = document.getElementById('avShell') || document.createElement('div');
    root.id = 'avShell';
    if (!root.isConnected) document.body.appendChild(root);
    detachLegacyOverlays();
    root.innerHTML = `
      <header class="av-titlebar">
        <div class="av-title-left">
          <div class="av-mast">
            <button class="av-brand" data-action="dashboard" title="返回项目首页">${icon('mark',30)}Averis</button>
            <button class="av-icon" data-action="sidebar" aria-controls="avSidebar" aria-label="切换侧栏">${icon('panel',17)}</button>
          </div>
          <span id="avTitleProject" class="av-title-project">项目工作台</span>
          <button id="avBackground" class="av-text-btn" hidden></button>
        </div>
        <div class="av-title-right" role="toolbar" aria-label="工作台工具">
          ${desktop?'':`<span class="av-preview-label" title="项目草稿保存在此浏览器，求解和编译需要桌面端">${icon('globe',16)} 浏览器预览</span>`}
          <button id="avModel" class="av-model av-model-button" data-action="connection-settings" title="选择模型或设置模型连接" aria-label="设置模型连接">${icon('model',16)}<span>设置模型</span></button>
          <span class="av-divider"></span>
          <button class="av-icon" data-action="theme" title="切换主题" aria-label="切换主题">${icon('moon')}</button>
          <button class="av-icon" data-action="settings" title="设置" aria-label="设置">${icon('settings',19)}</button>
          <button id="avProfileButton" class="av-icon av-profile-button" data-action="profile" title="个人资料" aria-label="个人资料">${profileMark(17)}</button>
        </div>
      </header>
      <div class="av-body">
        <div class="av-desk">
          <aside class="av-sidebar" id="avSidebar">
            <div class="av-side-head">
              <button class="av-primary av-new" data-action="new">${icon('add',16)} 新建项目</button>
              <button class="av-home-nav" data-action="dashboard">${icon('grid',17)} 项目工作台</button>
            </div>
            <label class="av-search">${icon('search',15)}<input id="avSearch" placeholder="搜索项目" aria-label="搜索项目"><kbd>Ctrl K</kbd></label>
            <div id="avProjects" class="av-projects"></div>
            <nav class="av-side-foot" aria-label="工作区功能">
              <div class="av-side-group">
                <span class="av-side-group-label">研究工具</span>
                <button data-action="library">${icon('library',17)}资源库</button>
                <button data-action="editor">${icon('file',17)}论文编辑</button>
                <button data-action="usage">${icon('usage',17)}用量统计</button>
              </div>
            </nav>
          </aside>
          <main id="avMain" class="av-main" tabindex="-1"></main>
        </div>
        <aside id="avInspector" class="av-inspector" hidden></aside>
      </div>
      <dialog class="av-dialog" id="avDialog" aria-labelledby="avDialogTitle"></dialog>
      <input id="avLocalFiles" type="file" multiple hidden>`;
    bind();
    let sampling=false;
    setInterval(() => {
      const metrics=$('#avSystem');
      if(desktop&&metrics&&!sampling){
        sampling=true;
        api.averisWorkbench('systemMetrics',{}).then(data=>{
          if(!data?.success||!metrics.isConnected)return;
          const gib=n=>(n/1024**3).toFixed(1);
          metrics.textContent='整机 CPU '+(data.cpu==null?'采样中':data.cpu+'%')+' · 内存 '+gib(data.usedBytes)+' / '+gib(data.totalBytes)+' GB';
        }).catch(()=>{metrics.textContent='资源采样暂不可用';}).finally(()=>{sampling=false;});
      }
      const output = $('#avElapsed');
      if (output && state.run?.status === 'running') output.textContent = duration(state.run);
    }, 1000);
    window.AverisNextWorkbench = {
      notice,
      insertPrompt(prompt) {
        const text = String(prompt || '').trim();
        if (!text) return false;
        if(state.view!=='new')state.view=state.active?'home':'new';
        state.tab = 'conversation';
        state.panel = false;
        const inspector = $('#avInspector');
        if (inspector) inspector.hidden = true;
        render();
        const input=state.view==='new'?$('[name="material"]'):$('#avInput');
        if (!input || input.disabled) return false;
        input.value = input.value.trim() ? `${input.value.trimEnd()}\n\n${text}` : text;
        input.dispatchEvent(new Event('input',{bubbles:true}));
        resizeComposerInput(input);
        queueMicrotask(() => { try { input.focus(); input.setSelectionRange(input.value.length, input.value.length); } catch (_) {} });
        return true;
      },
      returnFromEditor() {
        if (!state.mounted || !root) return false;
        const editor = document.getElementById('view-editor');
        if (editor) {
          if(editor.classList.contains('preview-open'))document.getElementById('edPreviewToggle').click();
          editor.classList.remove('active');
          editor.hidden = true;
          editor.setAttribute?.('aria-hidden', 'true');
        }
        const classic=document.querySelector('.app-shell'); if(classic)classic.hidden=true;
        root.hidden=false; document.body.classList.add('av-next');
        $('.av-body').inert = false;
        $('.av-titlebar').inert = false;
        state.view = state.beforeEditor || (state.active ? 'home' : 'dashboard');
        render();
        motion.enter($('#avMain'), 'translateY(-8px)');
        $('#avMain').focus({preventScroll:true});
        if(state.active) loadRunState(state.generation);
        return true;
      },
      closeLibrary() {
        if (state.view === 'library') { state.view = state.beforeLibrary || 'dashboard'; render(); }
      }
    };
    state.draft = loadLocalDraft();
    state.source = state.draft.source === 'local' ? 'local' : 'agent';
    render();
    loadProjects();
    loadConnection();
    subscribeEvents();
  }

  function applyAppearance(value) {
    if (!value || !window.AverisAppearance) { document.body.dataset.theme = state.theme || 'light'; return; }
    state.appearance = value;
    window.AverisAppearance.apply(value);
    state.theme = document.body.dataset.theme || 'light';
    api.setTitleBarTheme?.(state.theme);
    const activeMaterial = document.body.dataset.material || state.appearance?.material || 'glass';
    const requestedMaterial = activeMaterial === 'glass' || activeMaterial === 'soft-glass' ? 'mica' : 'none';
    if (requestedMaterial !== lastNativeMaterial && typeof api.setWindowMaterial === 'function') {
      lastNativeMaterial = requestedMaterial;
      Promise.resolve(api.setWindowMaterial(requestedMaterial)).then(result => {
        if (requestedMaterial === lastNativeMaterial && result?.active === 'mica') {
          document.body.dataset.nativeMaterial = 'mica';
          document.documentElement.dataset.nativeMaterial = 'mica';
        } else if (requestedMaterial === lastNativeMaterial) {
          delete document.body.dataset.nativeMaterial;
          delete document.documentElement.dataset.nativeMaterial;
        }
      }).catch(() => {
        if (requestedMaterial === lastNativeMaterial) {
          delete document.body.dataset.nativeMaterial;
          delete document.documentElement.dataset.nativeMaterial;
        }
      });
    }
  }

  function projectStatusKey(status) {
    const value=String(status||'').toLowerCase();
    if(['运行中','求解中','修改中','准备中','进行中','running','starting','preflight'].includes(value))return 'running';
    if(['待团队确认','待队员确认','waiting_user','team_review_pending'].includes(value))return 'team';
    if(['待补充材料','待补齐','waiting_material'].includes(value))return 'materials';
    if(['失败','启动失败','需要处理','failed','error','incomplete'].includes(value))return 'failed';
    if(['取消','已取消','cancelled','canceled'].includes(value))return 'cancelled';
    if(['已停止','已中断','stopped','interrupted'].includes(value))return 'stopped';
    if(['执行结束·待核查','执行结束','已完成','执行完成','finished','done','completed'].includes(value))return 'finished';
    return 'ready';
  }
  function projectStatusLabel(status) {
    if(status==='starting')return '等待启动确认';
    const key=projectStatusKey(status);
    const labels={running:'运行中',team:'待团队确认',materials:'待补充材料',failed:'需要处理',stopped:'已停止',cancelled:'已取消',finished:'执行结束·待核查',ready:'待开始'};
    return labels[key];
  }
  function solveConfigSnapshot() {
    const cfg = window.AverisApp?.config?.() || {};
    return {
      template: String(cfg.template || '').trim(),
      lang: cfg.lang === 'English' ? 'English' : '中文',
      group: cfg.group === '研究生组' ? '研究生组' : '本科组',
      team: String(cfg.team || '').trim().slice(0, 24),
      model: String(cfg.model || '').trim(),
      envCheck: cfg.envCheck !== false,
      autoOpen: cfg.autoOpen === true,
      outDir: String(cfg.outDir || '').trim()
    };
  }
  function projectTypeOf(draft) {
    if (draft?.projectType === 'math') return 'math';
    if (draft?.projectType === 'survey') return 'survey';
    return draft?.template === '正大杯' || draft?.preparedTemplate === '正大杯' ? 'survey' : 'math';
  }
  function projectTemplateFor(type) { return type === 'survey' ? '正大杯' : '高教社杯'; }
  function mathTemplateOptions(current) {
    const available = window.AverisApp?.solveTemplates?.();
    const names = Array.isArray(available) ? available : ['自动识别', '高教社杯', '数维杯秋季赛', '亚太赛'];
    const options = names.filter(name => typeof name === 'string' && name.trim() && name !== '正大杯');
    if (!options.length) options.push('自动识别', '高教社杯');
    if (current && current !== '正大杯' && !options.includes(current)) options.push(current);
    return [...new Set(options)];
  }
  function draftMathConfig(draft, defaults = solveConfigSnapshot()) {
    const paperTemplate = String(draft?.paperTemplate || '').trim();
    const fallback = defaults.template && defaults.template !== '正大杯' ? defaults.template : '自动识别';
    const selectedPaperTemplate = paperTemplate && paperTemplate !== '正大杯' ? paperTemplate : fallback;
    return {
      paperTemplate: mathTemplateOptions(selectedPaperTemplate).includes(selectedPaperTemplate) ? selectedPaperTemplate : '自动识别',
      group: ['研究生组','本科组'].includes(draft?.group) ? draft.group : defaults.group,
      lang: ['English','中文'].includes(draft?.lang) ? draft.lang : defaults.lang,
      team: String(draft?.team ?? defaults.team ?? '').trim().slice(0, 24),
      model: String(draft?.model ?? '').trim(),
      outDir: String(draft?.outDir ?? defaults.outDir ?? '').trim(),
      envCheck: typeof draft?.envCheck === 'boolean' ? draft.envCheck : defaults.envCheck !== false,
      autoOpen: typeof draft?.autoOpen === 'boolean' ? draft.autoOpen : defaults.autoOpen === true
    };
  }
  async function persistProjectPreferences(path, cfg) {
    if (!path || !desktop) return true;
    const {lang,group,team,brief,initialMode,model,source,envCheck,autoOpen}={...loadProjectConfig(path),...cfg};
    const preferences = {lang,group,team,brief,initialMode,model,source,envCheck,autoOpen};
    try { return !!(await withDeadline(api.averisWorkbench('projectPreferences',{path,preferences}),10000))?.success; }
    catch (_) { return false; }
  }

  function loadPathList(key) {
    try { const rows=JSON.parse(localStorage.getItem(key)||'[]'); return Array.isArray(rows)?rows.filter(x=>typeof x==='string').slice(0,100):[]; } catch (_) { return []; }
  }
  function loadPathSet(key) { return new Set(loadPathList(key).map(projectPathKey)); }
  function projectPathKey(value) { return String(value||'').split(String.fromCharCode(92)).join('/').replace(/[/]+$/,'').toLowerCase(); }
  function rememberProject(path) {
    const key=projectPathKey(path);if(!key)return;
    state.recentProjects=[key,...state.recentProjects.filter(value=>value!==key)].slice(0,100);
    try{localStorage.setItem('averis.recentProjects',JSON.stringify(state.recentProjects));}catch(_){}
  }
  function toggleProjectFavorite(path) {
    const key=projectPathKey(path);if(!key)return;
    if(state.favorites.has(key))state.favorites.delete(key);else state.favorites.add(key);
    try{localStorage.setItem('averis.projectFavorites',JSON.stringify([...state.favorites]));}catch(_){}
    renderProjects();
  }

  function defaultTaskMode(run) {
    if (run?.completionStatus === 'TEAM_REVIEW_PENDING' || run?.status === 'waiting_user') return 'resume';
    return ['done','finished','completed'].includes(run?.status) ? 'modify' : run ? 'resume' : 'solve';
  }

  function resizeComposerInput(input) {
    if(input?.id!=='avInput')return;
    const min=64,max=190;
    // Reset the previous inline height first; otherwise scrollHeight cannot shrink
    // when the user deletes text or clears a successfully sent prompt.
    input.style.height = 'auto';
    input.style.overflowY = 'hidden';
    const measured = Math.ceil(Number(input.scrollHeight) || min);
    input.style.height = Math.max(min, Math.min(max, measured)) + 'px';
    input.style.overflowY = measured > max ? 'auto' : 'hidden';
  }

  function bind() {
    syncSidebar();
    window.AverisControls.bind(icon,contextActions);
    window.AverisControls.split($('#avInspector'),'panelWidth','检查器',()=>410,340,w=>Math.min(700,w*.46));
    window.AverisControls.split(document.getElementById('edPreviewCol'),'paperWidth','论文预览',()=>340,240,w=>Math.min(w*.52,w-610));
    narrow.addEventListener('change', syncSidebar);
    root.addEventListener('click', e => {
      if (document.body.classList.contains('av-mobile-sidebar-open') && !e.target.closest('.av-sidebar,[data-action="sidebar"]')) toggleSidebar(false);
    }, true);
    root.addEventListener('click', onClick);
    root.addEventListener('input', e => {
      if (e.target.id === 'avSearch') {
        state.query = e.target.value.trim().toLowerCase(); renderProjects();
        if (state.view === 'dashboard') renderDashboard();
        return;
      }
      if (e.target.id === 'avInput') state.inputs.set(state.active.path, e.target.value);
      if (e.target.id === 'avLogQuery') { state.logQuery = e.target.value; renderLog(); return; }
      if (e.target.closest('dialog')) return;
      if (e.target.closest?.('.av-settings-ui') || e.target.closest?.('.av-profile-page')) return;
      resizeComposerInput(e.target);
      if (!['title','material','goal','source','projectType','paperTemplate','group','lang','team','model','outDir','envCheck','autoOpen','initialMode'].includes(e.target.name)) return;
      if (e.target.name === 'title' || e.target.name === 'material') {
        state.draft[e.target.name]=e.target.value;
        if(e.target.hasAttribute('aria-invalid')){
          e.target.removeAttribute('aria-invalid');
          e.target.removeAttribute('aria-describedby');
          $('#avFieldError').textContent='';
        }
      }
      if (e.target.name === 'goal') state.draft.goal = e.target.value;
      if (e.target.name === 'source') {
        state.draft.source = e.target.value;
      }
      if (e.target.name === 'projectType') state.draft.projectType = e.target.value === 'survey' ? 'survey' : 'math';
      if (e.target.name === 'paperTemplate') state.draft.paperTemplate = e.target.value;
      if (e.target.name === 'group') state.draft.group = e.target.value;
      if (e.target.name === 'lang') state.draft.lang = e.target.value;
      if (e.target.name === 'team') state.draft.team = e.target.value.slice(0, 24);
      if (e.target.name === 'model') state.draft.model = e.target.value;
      if (e.target.name === 'outDir') state.draft.outDir = e.target.value;
      if (e.target.name === 'envCheck') state.draft.envCheck = e.target.checked !== false;
      if (e.target.name === 'autoOpen') state.draft.autoOpen = e.target.checked === true;
      if (e.target.name === 'initialMode') state.draft.initialMode = e.target.value === 'discussion' ? 'discussion' : 'solve';
      saveLocalDraft();
    });
    root.addEventListener('change', e => {
      if (e.target.closest('dialog')) return;
      if (e.target.dataset.listFilter) {
        const filter=e.target.dataset.listFilter, focused=e.target.contains(document.activeElement);
        state[filter]=e.target.value; renderDashboard();
        if(focused) $('[data-list-filter="'+filter+'"]')?.focus({preventScroll:true});
        return;
      }
      if (e.target.id === 'avLogFilter') {state.logFilter = e.target.value; renderLog(); return;}
      if (e.target.dataset.fileKind) {
        const file = state.draft.files[Number(e.target.dataset.fileKind)];
        file.kind = e.target.value; saveLocalDraft(); return;
      }
      if (e.target.id === 'avProfileAvatarInput') { const file=e.target.files?.[0]; e.target.value=''; if(file)saveProfileAvatar(file); return; }
      if (e.target.name === 'source') {
        state.draft.source = e.target.value;
        saveLocalDraft();
      }
      if (e.target.name === 'taskMode' && ['solve','resume','modify','discussion'].includes(e.target.value)) {
        state.taskMode=e.target.value;
        const send = $('[data-action="send"]');
        if (send) send.textContent = sendLabel();
      }
      if (e.target.name === 'projectType') {
        const selectedType = e.target.value === 'survey' ? 'survey' : 'math';
        const preparedType = state.draft.preparedTemplate ? (state.draft.preparedTemplate === '正大杯' ? 'survey' : 'math') : null;
        const legacyType = state.draft.template === '正大杯' ? 'survey' : null;
        if (projectTypeOf(state.draft) !== selectedType || (preparedType && preparedType !== selectedType) || (legacyType && legacyType !== selectedType)) {
          delete state.draft.preparedPath;
          delete state.draft.preparedTemplate;
          delete state.draft.template;
          if (selectedType === 'math' && state.draft.paperTemplate === '正大杯') state.draft.paperTemplate = '';
        }
        state.draft.projectType = selectedType;
        if (state.draft.projectType === 'math' && !state.draft.paperTemplate) state.draft.paperTemplate = draftMathConfig(state.draft).paperTemplate;
        saveLocalDraft();
        renderNew();
      }
      if (e.target.name === 'paperTemplate') { state.draft.paperTemplate = e.target.value; saveLocalDraft(); }
      if (e.target.name === 'group') { state.draft.group = e.target.value; saveLocalDraft(); }
      if (e.target.name === 'lang') { state.draft.lang = e.target.value; saveLocalDraft(); }
      if (e.target.name === 'envCheck') { state.draft.envCheck = e.target.checked; saveLocalDraft(); }
      if (e.target.name === 'autoOpen') { state.draft.autoOpen = e.target.checked; saveLocalDraft(); }
      if (e.target.name === 'initialMode') { state.draft.initialMode = e.target.value === 'discussion' ? 'discussion' : 'solve'; saveLocalDraft(); }
    });
    let over;
    function clearDrop() {
      if(!over)return;
      delete over.dataset.release;
      over=null;
    }
    function fileDrag(e) {
      const transfer=e.dataTransfer;
      if(!transfer?.types.includes('Files'))return;
      e.preventDefault();
      const zone=e.target.closest?.('[data-dropzone]:enabled');
      if(!zone||!root.contains(zone)||zone.closest('[inert]')||state.working||state.attachBusy||state.filePickerBusy){
        transfer.dropEffect='none';clearDrop();return;
      }
      transfer.dropEffect='copy';
      if(e.type!=='drop'){
        if(over===zone)return;
        clearDrop();over=zone;
        const count=Array.from(transfer.items).filter(item=>item.kind==='file').length;
        const survey=state.view==='new'&&state.draft.projectType==='survey';
        const label=zone.dataset.dropzone==='problem'?(survey?'材料':'题目'):(survey?'数据':'附件');
        zone.dataset.release='松开添加'+label+(count>1?' × '+count:'');
        return;
      }
      clearDrop();
      if(Array.from(transfer.items).some(item=>item.webkitGetAsEntry?.()?.isDirectory))
        return notice('请打开文件夹，再选择其中的文件拖入。','warning');
      const files = Array.from(transfer.files);
      if(!files.length)return notice('未读取到文件，请点击添加后重新选择。','warning');
      const kind = zone.dataset.dropzone;
      if (state.view === 'new') addFiles(files,state.generation,kind);
      else if (state.view === 'home') attachToActiveProject(kind,files);
    }
    for(const type of ['dragenter','dragover','drop'])document.addEventListener(type,fileDrag);
    document.addEventListener('dragleave',e=>{
      if(over?.contains(e.target)&&!over.contains(e.relatedTarget))clearDrop();
    });
    window.addEventListener('dragend',clearDrop);
    window.addEventListener('blur',clearDrop);
    document.addEventListener('keydown', e => {
      if (e.defaultPrevented || $('.av-body').inert || e.target.closest('dialog,option') ||
          (e.target!==document.body && !root.contains(e.target))) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') { e.preventDefault(); toggleSidebar(); }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault(); toggleSidebar(true);
        $('#avSearch').focus({preventScroll:true}); $('#avSearch').select();
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'j' && state.view==='home') {
        e.preventDefault();
        if (narrow.matches) toggleSidebar(false);
        togglePanel();
      }
      const composing = e.isComposing || e.keyCode === 229 || e.which === 229;
      if (e.key === 'Enter' && e.target.id === 'avInput' && !composing && !e.shiftKey && (state.tab==='conversation'||e.ctrlKey||e.metaKey)) { e.preventDefault(); sendMessage(); }
      if (e.key === 'Escape') {
        if (over) clearDrop();
        else if (document.body.classList.contains('av-mobile-sidebar-open')) toggleSidebar(false);
        else if (state.panel) togglePanel(false);
        else if (state.view==='settings') $('[data-setting="close"],[data-action="back"]')?.click();
        else if (state.view==='new' && !state.working) handleAction('cancel-new');
      }
    });
  }

  function onClick(e) {
    if (state.working || e.target.closest('dialog')) return;
    const manage = e.target.closest('[data-manage]');
    if (manage) {manageProject(manage.dataset.manage);return;}
    const button = e.target.closest('[data-action]');
    if (button) { e.preventDefault(); handleAction(button.dataset.action,e); return; }
    const favorite = e.target.closest('[data-project-favorite]');
    if (favorite) { e.preventDefault(); e.stopPropagation?.(); toggleProjectFavorite(favorite.dataset.projectFavorite); return; }
    const project = e.target.closest('button[data-project]');
    if (project) { activateProject(project.dataset.project,project.dataset.destination); return; }
    // The inspector can replace its tab buttons before this click bubbles here.
    if (e.composedPath().includes($('#avInspector'))) return;
    const tab = e.target.closest('button[data-tab]');
    if (tab) {
      if (tab.dataset.tab===state.tab && !state.panel) return;
      const focused = document.activeElement===tab;
      togglePanel(false);
      state.tab = tab.dataset.tab;
      state.view = 'home';
      render();
      if (focused) $('.av-project-tabs [aria-current=page]')?.focus({preventScroll:true});
      return;
    }
  }

  function handleAction(action, event) {
    const target=event?.target?.closest?.('[data-action]');
    if (action!=='sidebar' && action!=='toggle-project-list' && document.body.classList.contains('av-mobile-sidebar-open')) toggleSidebar(false);
    if(action==='compare-runs'){compareRuns();return;}
    if(action==='more-history'){
      const path=state.active.path,limit=(state.history.get(path)?.length||0)+10;
      api.averisWorkbench('projectRead',{path,historyLimit:limit}).then(r=>{
        if(!pathsEqual(state.active?.path,path)||!r?.success)return;
        state.history.set(path,r.history);
        if(state.view==='home'){renderHome();const panel=$('.av-history');if(panel)panel.open=true;}
      }).catch(error=>notice(error.message,'error'));
      return;
    }
    if (action==='dashboard') { state.view='dashboard'; render(); }
    if (action==='sort-projects') {
      state.shelf=target.dataset.shelf;renderDashboard();
      $('.av-shelves [aria-pressed=true]')?.focus({preventScroll:true});
    }
    if (action==='clear-project-filters') {
      state.query=state.filter=state.typeFilter=$('#avSearch').value='';
      renderProjects();renderDashboard();$('#avSearch').focus({preventScroll:true});
    }
    if (action==='reload-projects'&&!state.loading) {state.loading=true;state.listError='';render();loadProjects();}
    if (action==='reload-project') {
      target.disabled=true;target.innerHTML='<span class="av-loading">正在重试…</span>';
      loadRunState();
    }
    if (action==='reload-chat') loadChat();
    if (action==='save-local') { if(saveLocalDraft())notice('草稿已保存在本机。','success'); }
    if (action==='go-editor') { activateProject(target.dataset.path); openClassicEditor(); }
    if (action==='log-errors') {state.logFilter='error';state.logQuery='';$('#avLogFilter').value='error';$('#avLogQuery').value='';renderLog();$('#avLogs').open=true;$('#avLogs').scrollIntoView();}
    if (action==='copy-log') copyText($('#avLogRows').innerText);
    if (action==='stage') {
      const changed=target.getAttribute('aria-pressed')!=='true';
      state.stage=target.dataset.stage;
      if(state.tab!=='overview')state.tab='overview';
      if(changed){
        renderHome();
        motion.enter($('.av-task .av-instruction'), 'translateY(5px)', 155);
      }
      $('#avInput')?.focus({preventScroll:true});
    }
    if (action === 'sidebar') toggleSidebar();
    if (action === 'toggle-project-list') {
      state.projectsExpanded=!state.projectsExpanded;
      target.setAttribute('aria-expanded',String(state.projectsExpanded));
      target.firstElementChild.textContent=state.projectsExpanded?'收起项目列表':target.dataset.more;
      const groups=$('#avProjects').querySelectorAll('.av-project-extra');
      for(const extra of groups)extra.inert=!state.projectsExpanded;
      if(state.projectsExpanded){
        const first=groups[0],transition=first.getAnimations().find(a=>a.transitionProperty==='opacity');
        const reveal=()=>first.querySelector('button').scrollIntoView({block:'nearest',behavior:transition?'smooth':'instant'});
        if(transition)transition.finished.then(reveal,()=>{});
        else reveal();
      }
    }
    if (action === 'suggest-prompt') {
      const button = event?.target?.closest?.('[data-prompt]');
      const input = $('#avInput') || $('[name="material"]');
      if (button && input && !input.disabled) {
        input.value = [input.value.trimEnd(),button.dataset.prompt].filter(Boolean).join('\n');
        input.dispatchEvent(new Event('input',{bubbles:true}));
        resizeComposerInput(input);
        input.focus();
        try { input.setSelectionRange(input.value.length, input.value.length); } catch (_) {}
      }
    }
    if (action === 'theme') { const value=window.AverisAppearance?.normalize(state.appearance||window.AverisAppearance.defaults())||null; state.theme=document.body.dataset.theme==='dark'?'light':'dark'; if(value){value.mode=state.theme;try{state.appearance=window.AverisAppearance.save(value);applyAppearance(state.appearance);}catch(_){}}else{document.body.dataset.theme=state.theme;api.setTitleBarTheme?.(state.theme);} }
    if (action==='settings'||action==='connection-settings') {
      const section=action==='settings'?'appearance':'connection';
      if (state.view==='settings') { $('[data-section="'+section+'"]')?.click(); return; }
      state.beforeSettings=state.view;
      state.settingsSection=section; state.view='settings'; render();
    }
    if (action === 'profile') { if(state.panel)togglePanel(false); state.view='profile'; render(); }
    if (action === 'usage') { if(state.panel)togglePanel(false); state.view='usage'; state.usage={status:'loading'}; render(); loadUsageStats(); }
    if (action === 'save-profile') saveProfile();
    if (action === 'pick-profile-avatar') $('#avProfileAvatarInput')?.click();
    if (action === 'remove-profile-avatar') removeProfileAvatar();
    if (action === 'cancel-profile') { state.view=state.active?'home':'dashboard'; render(); }
    if (action === 'refresh-usage') loadUsageStats();
    if (action === 'new') {
      // The sidebar button opens the start page. Type cards on that page
      // continue into the existing project details form.
      if (!target?.dataset.type && target?.classList?.contains('av-new')) {
        state.beforeNew=state.view==='home'?'home':state.view==='start'?'start':'dashboard';
        state.view='start';
        render();
        return;
      }
      const draft=state.draft;
      if(!draft.title&&!draft.material&&!draft.goal&&!draft.files.length&&!draft.preparedPath&&!draft.paperTemplate)
        Object.assign(draft,draftMathConfig({}));
      state.beforeNew=state.view==='home'?'home':state.view==='start'?'start':'dashboard';
      if (target?.dataset.type && !state.draft.preparedPath) state.draft.projectType=target.dataset.type;
      state.view='new'; render(); $('[name="title"]')?.focus();
    }
    if (action === 'library' || action === 'open-library') window.AverisCharts?.open?.();
    if (action === 'solve-config') projectSettings();
    if (action === 'defaults') window.AverisApp?.openSolveConfig?.();
    if (action === 'open-folder') {
      const path = state.active?.path;
      if (!path||typeof api.openInFinder!=='function')return notice('此环境不能打开工作目录。','warning');
      Promise.resolve(api.openInFinder(path)).then(result=>{
        if(result===false||result?.success===false)throw Error(result?.error||'请检查项目路径');
      }).catch(error=>notice('无法打开工作目录。'+error.message,'error'));
    }
    // The classic renderer remains a compatibility layer for editor/configuration
    // code. It is not exposed as a user-facing navigation destination.
    if (action === 'editor') openClassicEditor(event);
    if (action === 'attach') pickFiles(event?.target?.closest?.('[data-kind]')?.dataset.kind || '');
    if (action === 'pick-output-dir') pickOutputDirectory();
    if (action === 'attach-active') attachToActiveProject(target?.dataset.kind || 'data');
    if (action === 'remove-file') {
      const index=Number(target.dataset.index);
      if (state.draft.files[index]) {
        const [removed]=state.draft.files.splice(index,1);
        browserFiles.delete(removed.path);saveLocalDraft();renderNew();
      }
    }
    if (action === 'start') startProject(true);
    if (action === 'save-draft') startProject(false);
    if(action==='save-brief'&&!desktop&&updateMeta(state.active,{brief:$('#avInput').value}))notice('任务说明已保存在此浏览器。','success');
    if (action === 'send') sendMessage();
    if (action === 'stop') stopTask();
    if (action === 'continue-run') { if(state.run?.status==='waiting_material') continueAfterMaterial(); else continueRun(); }
    if(action==='restore-backup'&&desktop){
      if(!window.confirm('仅打开可信的项目备份。将恢复到新目录，不覆盖原项目。'))return;
      api.averisWorkbench('projectRestore',{}).then(async result=>{
        if(result?.canceled)return;
        if(!result?.success)throw Error(result?.error||'备份恢复失败');
        await loadProjects();
        activateProject(result.path);
        notice('项目备份已恢复到 '+result.path,'success');
      }).catch(error=>notice(error.message,'error'));
      return;
    }
    if(action==='view-check'){
      const check=state.backgroundChecks.values().next().value;
      if(!check)return;
      if(!pathsEqual(check.path,state.active?.path))activateProject(check.path);
      state.backgroundChecks.delete(projectPathKey(check.path));
      state.preflight=check;state.view='preflight';state.busy=false;render();return;
    }
    if (action === 'resume-pending-task' && state.pendingTaskDurable) {
      const task=state.pendingTaskDurable;
      const mode=['resume','modify','discussion'].includes(task.mode)?task.mode:'solve';
      runPreflight({...task,mode});
    }

    if (action === 'continue-material') continueAfterMaterial();

    if (action === 'team-review') {state.tab='materials';renderHome();}
    if (action === 'continue-offline') { const pending=state.preflight?.pendingTask; if(pending){state.source='local';pending.source='local';runPreflight(pending);} }
    if (action === 'retry-preflight') { if(state.preflight?.pendingTask) runPreflight(state.preflight.pendingTask); }
    if(action==='continue-warnings'){const pre=state.preflight;if(pre?.status==='warnings'&&pre.pendingTask){if(pre.needsNetworkChoice){pre.status='choice';state.busy=false;render();}else{pre.status='starting';state.busy=true;render();launchTaskNow(pre.pendingTask);}}}
    if (action === 'cancel-preflight' && window.confirm('取消本轮检查并清除本轮任务草稿？项目和资料会保留。')) {
      const projectPath=state.active?.path;
      state.busy=false;state.view='home';state.preflight=null;
      clearPendingTask(projectPath).then(()=>{if(pathsEqual(projectPath,state.active?.path)&&state.view==='home')renderHome();});
      render();
    }
    if (action === 'edit-project-after-preflight') {
      state.busy=false;state.preflight=null;state.view='home';state.tab='materials';render();
    }
    if (action === 'panel') togglePanel();
    if (action === 'close-panel') togglePanel(false);
    if (action === 'expand-panel') $('#avInspector')?.classList.toggle('expanded');
    if (action === 'cancel-new') { state.view=state.beforeNew || 'dashboard';render(); }
  }

  function syncSidebar() {
    const classes=document.body.classList;
    if (!narrow.matches) classes.remove('av-mobile-sidebar-open');
    const open=narrow.matches ? classes.contains('av-mobile-sidebar-open') : !classes.contains('av-sidebar-off');
    const toggle=$('[data-action="sidebar"]'), sidebar=$('#avSidebar');
    toggle.setAttribute('aria-expanded',String(open));
    toggle.title=(open?'收起':'展开')+'侧栏 Ctrl+B';
    if (!open && sidebar.contains(document.activeElement)) toggle.focus({preventScroll:true});
    sidebar.inert=!open;
    $('#avMain').inert=$('#avInspector').inert=narrow.matches && open;
  }

  function toggleSidebar(open = $('#avSidebar').inert) {
    if (narrow.matches) document.body.classList.toggle('av-mobile-sidebar-open',open);
    else document.body.classList.toggle('av-sidebar-off',!open);
    syncSidebar();
  }

  function detachLegacyOverlays() {
    if (!document.body?.appendChild) return;
    for (const id of ['cfgScrim', 'cfgDrawer', 'chartLibrary', 'toast']) {
      const node = document.getElementById(id);
      if (!node || node.parentElement === document.body) continue;
      document.body.appendChild(node);
    }
  }

  async function loadProjects() {
    const generation=++state.listGeneration;
    state.listError='';
    try {
      const result = desktop ? await api.listWorkspaceTasks() : JSON.parse(localStorage.getItem(browserIndex)||'[]');
      if (generation!==state.listGeneration) return;
      const rows=Array.isArray(result)?result:result?.tasks;
      if (!Array.isArray(rows) || result?.success===false) throw Error(result?.error||'未能读取项目清单');
      state.projects=rows.filter(p=>p&&(p.started!==false||p.created===true)&&(p.path||p.projectPath)).map(p=>{
        const path=p.path||p.projectPath, config=loadProjectConfig(path);
        return {id:p.id||path,path,name:p.title||p.name||p.dirName||path.split(/[\\/]/).pop(),status:p.status||'项目',
          template:p.template||'', updatedAt:p.updatedAt||p.createdAt, ...config};
      });
      state.loading=false;
      render();
    } catch(error) {
      if(generation!==state.listGeneration)return;
      state.loading=false;state.listError=error.message||'请检查项目目录或存储权限。';render();
    }
  }

  function activateProject(path,tab='overview') {
    if (state.working) return;
    if (document.body.classList.contains('av-mobile-sidebar-open')) toggleSidebar(false);
    if (state.active && pathsEqual(path,state.active.path) && !state.preflight) {
      state.tab=tab; state.view='home'; togglePanel(false); render(); loadRunState(); return;
    }
    parkPreflight();
    const generation = ++state.generation;
    const lockKey=projectPathKey(path),pendingStart=state.pendingStarts.get(lockKey);
    state.preflight = null; state.pendingPrompt = null; state.busy = !!pendingStart||state.stopRequests.has(lockKey);state.stopPending=state.stopRequests.has(lockKey);
    state.filePickerBusy = false; state.attachBusy = false; state.panel = false;
    state.inspectorHandle?.dispose?.(); state.inspectorHandle = null;
    const inspector = $('#avInspector'); if (inspector) inspector.hidden = true;
    const listed = state.projects.find(p => pathsEqual(p.path, path));
    const savedConfig = loadProjectConfig(path);
    state.active = { ...(listed || { id: path, path, name: path.split(/[\\/]/).pop() || '项目' }), ...savedConfig };
    state.active.template = state.active.template || projectTemplateFor(state.active.projectType === 'survey' ? 'survey' : 'math');
    state.active.projectType = projectTypeOf(state.active) === 'survey' ? 'survey' : 'math';
    rememberProject(state.active.path);
    state.logFilter='';state.logQuery='';state.stage='';state.readError='';
    state.source=state.active.source||'agent';
    state.run = pendingStart?{runId:pendingStart.clientRunId,status:'starting',taskMode:pendingStart.mode}:null; state.snapshot = null; state.messages = []; state.events = [];
    state.currentRunId = pendingStart?.clientRunId||null; state.eventSequence = 0; state.eventVersion++;
    state.awaitingRunSnapshot=desktop;state.teamReviewCleared=false;
    state.taskMode=state.active.initialMode||'solve';state.tab=tab;
    state.pendingTaskDurable = null; state.projectPreferences = null; state.view = 'home';
    updateMeta(state.active,{accessed:Date.now()});
    localStorage.setItem('averis.lastProject', state.active.path);
    state.chatReady=false;state.chatError='';
    if (!desktop) state.snapshot={files:state.active.files||[]};
    render(); loadRunState(generation); loadChat(generation);
  }

  function projectBusy(path) {
    const key=projectPathKey(path);
    return ['checking','ready','starting'].includes(state.preflight?.status) ||
      state.pendingStarts.has(key) || state.stopRequests.has(key) || ['starting','running'].includes(state.run?.status);
  }

  async function loadRunState(generation = state.generation) {
    const project = state.active;
    if (!project?.path || typeof api.averisWorkbench !== 'function') return null;
    const path = project.path, serial = ++state.readGeneration, eventVersionAtStart = state.eventVersion;
    const current = () => generation === state.generation && serial === state.readGeneration && pathsEqual(state.active?.path, path);
    const seq = value => Number.isSafeInteger(Number(value)) && Number(value) >= 0 ? Number(value) : 0;
    try {
      const r = await api.averisWorkbench('projectRead', { path,historyLimit:Math.max(10,state.history.get(path)?.length||0) });
      if (!current()) return null;
      if (!r?.success) throw Error(r?.error||'快照不可用');
      state.readError='';
      if (r.template) {
        state.active.template = String(r.template);
        state.active.paperTemplate = String(r.paperTemplate || r.template);
        if (r.template === '正大杯') state.active.projectType = 'survey';
        const listed = state.projects.find(item => pathsEqual(item.path, path));
        if (listed) { listed.template = String(r.template); listed.paperTemplate = String(r.paperTemplate || r.template); }
      }
      if (r.projectType === 'survey' || r.projectType === 'math') state.active.projectType = r.projectType;
      const savedConfig = {...r.preferences,...loadProjectConfig(path)};
      if(!state.active.source&&savedConfig.source)state.source=savedConfig.source;
      if(!state.active.initialMode&&!r.run&&savedConfig.initialMode)state.taskMode=savedConfig.initialMode;
      if (Object.keys(savedConfig).length) state.active = { ...state.active, ...savedConfig, paperTemplate:r.paperTemplate||savedConfig.paperTemplate };
      state.projectPreferences = savedConfig.lang
        ? {lang:savedConfig.lang,group:savedConfig.group,team:savedConfig.team}
        : r.preferences || r.snapshot?.preferences || null;
      if (state.projectPreferences) Object.assign(state.active,{
        lang:state.projectPreferences.lang,group:state.projectPreferences.group,team:state.projectPreferences.team
      });
      const run = r.run || r.snapshot?.run || null, runId = run?.runId || null;
      if (state.currentRunId && state.currentRunId !== runId) {
        state.awaitingRunSnapshot=false;
        if(state.view==='home')renderHome();
        return null;
      }
      const snapshotSequence = Math.max(seq(r.sequence), seq(r.snapshot?.sequence), seq(run?.sequence));
      const eventAdvanced = state.eventVersion !== eventVersionAtStart || (runId && state.currentRunId === runId && state.eventSequence > snapshotSequence);
      if (!eventAdvanced) {
        state.snapshot = { ...r, sequence: snapshotSequence }; state.run = run;
        if (runId) { state.currentRunId = runId; state.knownRunByPath.set(path, runId); state.eventSequence = Math.max(state.eventSequence, snapshotSequence); state.events = state.events.filter(e => !e.runId || e.runId === runId); }
        state.busy=projectBusy(path);
        if (run) state.taskMode = defaultTaskMode(run);
      } else state.snapshot = { ...(state.snapshot || {}), ...r, sequence: Math.max(snapshotSequence, seq(state.snapshot?.sequence)) };
      const targetRun = state.currentRunId || runId;
      if (targetRun) {
        const replayVersion = state.eventVersion;
        try {
          const replay = await api.averisWorkbench('runSnapshot', { path });
          if (!current()) return null;
          const replayRun = replay?.run || null, replayId = replayRun?.runId || replay?.runId;
          if (replay?.success && replayId === targetRun && state.currentRunId === targetRun) {
            const incoming = Array.isArray(replay.events) ? replay.events : [];
            const replaySequence = Math.max(seq(replay.sequence), seq(replay.snapshot?.sequence), ...incoming.map(e => seq(e.sequence ?? e.payload?.sequence)));
            const indexed = new Map();
            for(const e of [...state.events,...incoming]) {
              const n=seq(e.sequence ?? e.payload?.sequence);
              if(n&&(!e.runId||e.runId===targetRun))indexed.set(n,{...e,runId:targetRun,sequence:n,payload:e.payload||{}});
            }
            state.events=[...indexed.values()].sort((a,b)=>a.sequence-b.sequence).slice(-250);
            state.eventSequence=Math.max(state.eventSequence,replaySequence);
            if (replayRun && replayVersion === state.eventVersion && replaySequence >= state.eventSequence) {
              state.run=replayRun; state.snapshot={...state.snapshot,...replay,run:replayRun,sequence:replaySequence};
              state.taskMode=defaultTaskMode(replayRun);state.busy=projectBusy(path);
            }
            state.knownRunByPath.set(path,targetRun);
          }
        } catch (_) { /* 5.0 fallback: projectRead remains usable. */ }
      }
      if (!current()) return null;
      state.awaitingRunSnapshot=false;
      if (!state.active.source && (state.run?.dataSource==='local'||state.run?.dataSource==='agent')) state.source=state.run.dataSource;
      const pending=await loadPendingTask(path); if(!current())return null;
      if(pending&&state.run&&pending.clientRunId===state.run.runId){await clearPendingTask(path);if(!current())return null;state.pendingTaskDurable=null;}
      else state.pendingTaskDurable=pending;
      if(pending?.mode)state.taskMode=pending.mode;
      const review=state.run?.completionStatus==='TEAM_REVIEW_PENDING'||state.run?.status==='waiting_user';
      state.teamReviewCleared=!!(review&&(state.snapshot?.approvals||[]).some(a=>a.valid&&Date.parse(a.at)>Date.parse(state.run.updatedAt)));
      if(Array.isArray(r.history))state.history.set(path,r.history);
      updateProjectStatus(path,state.run);
      const outputs = window.AverisInspector.files(state.snapshot,'results').filter(f=>!state.active.fileInfo?.[f.relative]?.hidden);
      const paper = outputs.find(f=>/^(?:main|paper)\.tex$/i.test(f.name))||outputs.find(f=>/\.tex$/i.test(f.name));
      const output=outputs.find(f=>f!==paper);
      updateMeta(state.active,{paper:paper?.name||'',output:output?.name||'',phase:phaseName(state.run?.phase)});
      if(state.view==='home') {renderHome(); if(state.panel)renderPanel();}
      else if(state.view==='dashboard')renderDashboard();
      return state.snapshot;
    } catch(error) {
      if(current()) {
        state.awaitingRunSnapshot=false;state.readError=error.message||'读取失败';
        if(state.view==='home'){renderHome();if(state.panel)renderPanel();}
        else notice('读取任务状态失败：'+state.readError,'error');
      }
      return null;
    }
  }

  async function loadChat(generation=state.generation) {
    const path=state.active?.path;
    if(!path||!api.averisLoadChat||state.chatReady)return;
    const current=()=>generation===state.generation&&pathsEqual(state.active?.path,path)&&!state.chatReady;
    try {
      const cached=state.chatWrites.get(path);
      const result=cached?cached.rows:await api.averisLoadChat(path);
      if(!current())return;
      if(!result||result.success===false)throw Error(result?.error||'读取失败');
      let rows=Array.isArray(result)?result:result.messages;
      if(result.found===false)rows=api.readWsStateByPath?(await api.readWsStateByPath(path))?.chatHistory||[]:[];
      if(!current())return;
      if(!Array.isArray(rows)||rows.some(m=>!m||!['user','assistant','ai','agent'].includes(m.role)||
        (typeof m.text!=='string'&&typeof m.content!=='string'&&!Array.isArray(m.content))))throw Error('对话格式无法识别');
      const fresh=state.messages;
      state.messages=rows.map(m=>({
        role:m.role==='user'?'user':'agent',
        text:m.text??(Array.isArray(m.content)?m.content.map(b=>b.text||'').join(''):m.content),at:m.at
      })).concat(fresh);
      state.chatReady=true;state.chatError='';
      if(fresh.length)saveChat();
    } catch(error) {
      if(!current())return;
      state.chatError='历史对话未载入，本轮暂停写回。'+error.message;
      notice(state.chatError,'warning');
    }
    if(state.view==='home'&&state.tab==='conversation')renderConversationOnly();
  }

  async function loadConnection() {
    if (!api.averisWorkbench) return;
    try { const r = await api.averisWorkbench('connectionLoad'); state.connection = r?.connection || null; $('#avModel span').textContent = state.connection?.apiModel || '设置模型'; }
    catch (_) { $('#avModel span').textContent = '连接状态不可用'; }
    if (state.view==='dashboard') renderDashboard();
  }

  function subscribeEvents() {
    const subscribe = api.onAverisAgentEvent;
    if (typeof subscribe === 'function') state.unsubEvents = subscribe.call(api,onRunEvent);
    else if (api.launchTask) notice('新版事件桥接缺失；需重建 5.0 桌面版后运行任务。','error');
    if (typeof api.onAppCloseBlocked === 'function') api.onAppCloseBlocked(() => notice('任务仍在运行，窗口已保护。请等待完成或在界面中停止任务。','warning'));
  }

  function updateProjectStatus(path,run) {
    if(!path||!run)return;
    const project=state.projects.find(p=>pathsEqual(p.path,path));if(!project)return;
    const status=run.completionStatus==='TEAM_REVIEW_PENDING'?'waiting_user':run.completionStatus==='INCOMPLETE'?'failed':run.status;
    if (status) project.status=status;
    if (pathsEqual(state.active?.path,path)) state.active.status=project.status;
    if(run.runId) {
      const history=state.history.get(path)||[];
      const match=history.find(x=>run.attemptId?x.attemptId===run.attemptId:x.runId===run.runId)
        ||history.find(x=>!x.attemptId&&x.runId===run.runId);
      const summary={...match,runId:run.runId,attemptId:run.attemptId||match?.attemptId,status:project.status,phase:phaseName(run.phase),startedAt:run.startedAt||match?.startedAt,endedAt:run.endedAt||run.finishedAt||match?.endedAt,model:run.apiModel||run.model||match?.model};
      state.history.set(path,[summary,...history.filter(x=>x!==match)]);
    }
    renderProjects();
    if(state.view==='dashboard')renderDashboard();
  }

  function onRunEvent(event) {
    const payload=event?.payload||{},type=event?.type||'event',eventPath=payload.projectPath||payload.workDir||event?.projectPath||null,activePath=state.active?.path;
    const runId=payload.runId||event?.runId||null;
    if (!activePath || (eventPath&&!pathsEqual(eventPath,activePath))) {
      const project = state.projects.find(p=>pathsEqual(p.path,eventPath));
      if(project && runId && runId===state.knownRunByPath.get(project.path)) {
        const sequence=Number(payload.sequence??event.sequence);
        if(Number.isSafeInteger(sequence)&&sequence>(project.lastSequence||0)) {
          project.lastSequence=sequence;
          const previous=state.history.get(project.path)?.[0];
          updateProjectStatus(project.path,{...previous,...payload,runId,status:payload.status||(type==='done'?'finished':type==='error'?'failed':previous?.status)});
        }
      }
      return;
    }
    if(runId&&state.currentRunId&&runId!==state.currentRunId)return;
    if(payload.attemptId&&state.run?.attemptId&&payload.attemptId!==state.run.attemptId)return;
    if(runId&&!eventPath&&!state.currentRunId){const known=state.knownRunByPath.get(activePath);if((known&&known!==runId)||(!known&&state.awaitingRunSnapshot))return;}
    const rawSequence=payload.sequence??event?.sequence,sequence=Number(rawSequence);
    if(runId&&Number.isSafeInteger(sequence)){if(state.currentRunId===runId&&sequence<=state.eventSequence)return;if(state.currentRunId===runId&&state.eventSequence>0&&sequence>state.eventSequence+1){loadRunState();return;}state.eventSequence=sequence;}
    const listed=state.projects.find(p=>pathsEqual(p.path,activePath));
    if (listed) listed.lastSequence=state.eventSequence;
    state.eventVersion++;if(runId){state.currentRunId=runId;if(activePath)state.knownRunByPath.set(activePath,runId);}
    state.events.push({...event,type,payload,runId,sequence:Number.isSafeInteger(sequence)?sequence:undefined,at:Date.now()});if(state.events.length>250)state.events.shift();
    const status=payload.status||(type==='done'?'finished':type==='error'?'failed':null);
    if(type==='state'||status){state.run={...(state.run||{}),...payload,...(status?{status}:{}),runId:runId||state.run?.runId};if(status==='running')state.busy=true;if(['stopped','waiting_user','waiting_material','error','failed','done','finished'].includes(status)||payload.completionStatus==='TEAM_REVIEW_PENDING')state.busy=false;if(status==='waiting_user'||payload.completionStatus==='TEAM_REVIEW_PENDING')state.teamReviewCleared=false;
      if(status==='waiting_material'){state.run={...state.run,status:'waiting_material',missingItems:payload.missingItems||[],dataSource:payload.dataSource||state.run?.dataSource};state.taskMode='resume';const last=state.messages.at(-1);if(last?.role==='agent'){last.text=last.text.replace(/(?:^|\n)AVERIS_NEEDS_DATA_V1\r?\n[\s\S]*$/,'').trimEnd();last.streaming=false;saveChat();}}
    }
    if(type==='error'){state.busy=false;notice(payload.message||'执行失败，请查看运行日志','error');}
    if (['cancelled','canceled','interrupted','completed'].includes(status)) state.busy=false;
    if (status && !state.busy) state.taskMode=defaultTaskMode(state.run);
    if ((type==='phase'||type==='stage')&&state.run) state.run.phase=payload.label||payload.phase||state.run.phase;
    if(type==='done'){state.busy=false;const last=state.messages.at(-1);if(last?.streaming)last.streaming=false;saveChat();}
    const activeKey=projectPathKey(activePath);
    if(state.pendingStarts.has(activeKey)||state.stopRequests.has(activeKey))state.busy=true;
    const meta=payload.meta||{},blockType=payload.block_type||meta.block_type||meta.blockType,blockOp=payload.op||meta.op;let conversationDirty=false;
    if(type==='agent-block'&&blockType==='text'&&blockOp==='delta'&&payload.content&&payload.channel!=='thinking'&&payload.thinking!==true&&meta.channel!=='thinking'){
      const id=payload.block_id||runId||'live';let message=state.messages.find(m=>m.role==='agent'&&m.blockId===id&&m.streaming);if(!message){message={role:'agent',text:'',blockId:id,streaming:true,at:Date.now()};state.messages.push(message);}message.text=(message.text+String(payload.content)).slice(0,400000);saveChat();conversationDirty=true;
    }
    if(payload.status==='waiting_material')state.run={...(state.run||{}),status:'waiting_material',missingItems:payload.missingItems||[]};
    if((type==='state'&&status==='stopped'&&payload.completionStatus==='TEAM_REVIEW_PENDING')||payload.status==='waiting_user')notice('请先由团队核对本阶段材料。','warning');
    if(payload.status==='waiting_material')notice('求解已暂停等待材料；已完成部分和项目文件已保留。','warning');
    if (!conversationDirty) updateProjectStatus(activePath,state.run);
    if (state.view==='home') {
      if (conversationDirty) renderConversationOnly();
      else if (type==='state'||status||type==='phase'||type==='stage') {
        if(state.tab==='overview'||state.tab==='conversation'||status)renderHome();
        if(status&&state.panel)renderPanel();
      }
      else renderLog(logAnchor());
    }
    if (type==='done'||['finished','completed','failed','stopped','cancelled','waiting_material','waiting_user'].includes(status)) loadRunState();
  }

  const taskDraftLimit=200000;
  async function loadPendingTask(projectPath){
    try{
      const result=await api.averisWorkbench('draftLoad',{key:'v51-task-intent:'+projectPath});
      if(!result?.success||!result.draft?.text||result.draft.text.length>taskDraftLimit)return null;
      const record=JSON.parse(result.draft.text);
      if(!record||![1,2].includes(record.version)||!['solve','resume','modify','discussion'].includes(record.mode)||!['agent','local'].includes(record.source)||typeof record.prompt!=='string'||typeof record.clientRunId!=='string')return null;
      const expectedFiles=record.version===2&&Array.isArray(record.expectedFiles)
        ?record.expectedFiles.filter(file=>file&&typeof file.name==='string'&&file.name&&['problem','data'].includes(file.kind)&&typeof file.relative==='string'&&/^(题目|数据)\//.test(file.relative)).slice(0,200)
        :[];
      return {...record,expectedFiles,expectedFilesIncomplete:record.version===1&&Number(record.fileCount)>0,projectPath};
    }catch(_){return null;}
  }
  async function savePendingTask(projectPath,task){
    const record={version:2,mode:task.mode,source:task.source,prompt:task.prompt,fileCount:task.fileCount||0,expectedFiles:Array.isArray(task.expectedFiles)?task.expectedFiles:[],requireProblem:task.requireProblem===true,clientRunId:task.clientRunId,savedAt:new Date().toISOString()};
    const text=JSON.stringify(record);
    if(text.length>taskDraftLimit)throw Error('任务草稿含附件清单和格式信息，合计不能超过 '+taskDraftLimit+' 个字符。请缩短说明或将长文保存为附件。');
    const result=await withDeadline(api.averisWorkbench('draftSave',{key:'v51-task-intent:'+projectPath,text,uploads:{problem:[],data:[]}}),10000);
    if(!result?.success)throw Error(result?.error||'无法在本机安全保存本轮任务草稿');
  }
  async function clearPendingTask(projectPath){
    if(!projectPath)return;
    try {
      const result=await withDeadline(api.averisWorkbench('draftSave',{key:'v51-task-intent:'+projectPath,text:'',uploads:{problem:[],data:[]}}),10000);
      if(!result?.success)throw Error(result?.error||'未收到保存确认');
      if(pathsEqual(state.pendingTaskDurable?.projectPath,projectPath))state.pendingTaskDurable=null;
    } catch(error) { notice('未能清除任务草稿，请核实运行记录后再提交。'+error.message,'warning'); }
  }

  function saveChat() {
    const projectPath=state.active?.path;
    if(!state.chatReady||!projectPath||!api.averisSaveChat)return;
    const rows=state.messages.map(m=>({role:m.role==='user'?'user':'ai',text:String(m.text||'')}));
    const revision=++state.chatRevision;
    clearTimeout(state.chatWrites.get(projectPath)?.timer);
    const timer=setTimeout(async()=>{
      try {
        const r=await api.averisSaveChat(projectPath,rows,null,revision);
        if(!r?.success)throw Error(r?.error||'保存失败');
        if(state.chatWrites.get(projectPath)?.revision===revision)state.chatWrites.delete(projectPath);
      }catch(error){notice('对话记录未保存：'+error.message,'warning');}
    },300);
    state.chatWrites.set(projectPath,{timer,revision,rows});
  }

  async function withDeadline(request,ms) {
    let timer;
    try {
      return await Promise.race([request,new Promise((_,reject)=>{
        timer=setTimeout(()=>reject(Object.assign(Error('等待内核响应超时'),{timeout:true})),ms);
      })]);
    } finally {clearTimeout(timer);}
  }

  async function launchWithCheck(path,config,task) {
    const launch=api.launchTask(path,config,task.prompt,task.mode==='modify');
    const key=projectPathKey(path);
    let delay=15000;
    for(;;){
      try {
        const result=await withDeadline(launch,delay);
        state.uncertainStarts.delete(key);
        return result;
      }catch(error){
        if(!error.timeout)throw error;
      }
      state.uncertainStarts.add(key);
      const [kernel,snapshot]=await Promise.all([
        withDeadline(api.getTaskState?.(),5000).catch(()=>null),
        withDeadline(api.averisWorkbench('projectRead',{path,historyLimit:0}),5000).catch(()=>null)
      ]);
      const run=snapshot?.run;
      if(run?.runId===config.clientRunId&&run.status!=='failed'){state.uncertainStarts.delete(key);return {success:true,run};}
      // The SDK and input reader start before the new run has a snapshot.
      if(kernel?.isRunning||kernel?.settling){delay=2000;continue;}
      if(!snapshot?.success||kernel?.isRunning!==false)throw Error('暂时无法确认启动结果，请刷新运行状态再继续。');
      state.uncertainStarts.delete(key);
      throw Error('启动超时，未发现本轮运行，请重试。');
    }
  }

  async function stopTask() {
    if(!state.busy||!api.abortTask)return;
    const projectPath=state.active?.path;if(!projectPath)return;
    const lockKey=projectPathKey(projectPath),pending=state.stopRequests.get(lockKey);
    if(pending)return pending;
    if(!window.confirm('确定停止当前任务吗？Agent 会收到停止请求；已有文件会保留。'))return;
    const generation=state.generation,path=projectPath;
    state.stopPending=true;render();
    const request=(async()=>{
    try{
      const result=await withDeadline(api.abortTask(),8000).catch(error=>{
        if(!error.timeout)throw error;
        return null;
      });
      if(result===false||result?.success===false)throw Error(result?.error||'内核未确认停止');
      const started=Date.now();let taskState;
      do{
        if(generation!==state.generation||!pathsEqual(state.active?.path,path))return;
        taskState=await withDeadline(api.getTaskState?.(),4000);
        const settling=!!(taskState?.isRunning||taskState?.settling||taskState?.status==='running'||taskState?.state?.status==='running');
        if(!settling)break;
        if(result===null||Date.now()-started>8000)throw Error('任务仍在收尾，尚未确认停止');
        await new Promise(resolve=>setTimeout(resolve,100));
      }while(true);
      const snapshot=await withDeadline(loadRunState(generation),5000);
      if(generation!==state.generation||!pathsEqual(state.active?.path,path))return;
      const status=snapshot?.run?.status||state.run?.status;
      if(taskState?.success===false||!['stopped','interrupted','cancelled','canceled'].includes(status))throw Error('内核尚未确认任务已停止');
      state.busy=false;notice('任务已停止并由内核确认。','info');
    }catch(error){if(generation===state.generation&&pathsEqual(state.active?.path,path))notice('停止失败：'+(error.message||'内核未确认'),'error');}
    finally{
      state.stopRequests.delete(lockKey);
      if(pathsEqual(state.active?.path,path)){
        state.stopPending=state.stopRequests.has(lockKey);
        if(generation!==state.generation)await loadRunState();
        else {state.busy=!!state.pendingStarts.has(lockKey)||['starting','running'].includes(state.run?.status);render();}
      }
    }
    })();
    state.stopRequests.set(lockKey,request);
    return request;
  }

  async function chooseFiles(kind) {
    if (api.openFileDialog) {
      const result=await api.openFileDialog({properties:['openFile','multiSelections'],title:kind==='problem'?'选择题目或调查材料':'选择数据和附件'});
      return Array.isArray(result)?result:result?.filePaths||[];
    }
    if(desktop)throw Error('此版本没有文件选择接口，请拖入文件。');
    return new Promise(resolve=>{
      const input=$('#avLocalFiles');
      input.value='';
      input.onchange=()=>resolve([...input.files]);
      input.oncancel=()=>resolve([]);
      input.click();
    });
  }
  async function pickFiles(kind) {
    if(state.filePickerBusy)return;
    const generation=state.generation; state.filePickerBusy=true;
    try {addFiles(await chooseFiles(kind),generation,kind);}
    catch(error){notice('选择附件失败：'+error.message,'error');}
    finally{state.filePickerBusy=false;}
  }
  async function pickOutputDirectory() {
    if (typeof api.openFolderDialog !== 'function') { notice('当前环境无法选择输出目录，请在「求解配置」中设置。','warning'); return; }
    try {
      const result = await api.openFolderDialog({ title: '选择论文生成目录' });
      const selected = Array.isArray(result) ? result[0] : result?.filePath || result?.path || '';
      if (!selected) return;
      if(state.view!=='new')return;
      state.draft.outDir = String(selected);
      saveLocalDraft();
      renderNew();
    } catch (error) { notice('选择输出目录失败：' + (error.message || '无法打开文件夹选择器'),'warning'); }
  }
  function selectedFiles(list,kind,existing) {
    const rows=[], seen=new Set(existing.map(f=>f.name.toLowerCase()));
    const duplicates=[];
    for (const source of list) {
      const path=typeof source==='string'?source:desktop?api.getFilePath?.(source):'browser:'+crypto.randomUUID();
      if(!path){notice('无法获取文件路径，请用选择按钮添加。','error');continue;}
      const name=source.name||path.split(/[\\/]/).pop();
      if(seen.has(name.toLowerCase())) {duplicates.push(name);continue;}
      seen.add(name.toLowerCase());
      if(!desktop)browserFiles.set(path,source);
      rows.push({path,name,size:source.size,kind:kind||(/\.(pdf|docx?|txt|md)$/i.test(name)?'problem':'data')});
    }
    if(duplicates.length)notice('已跳过同名文件：'+duplicates.join('、')+'。需要保留两份时请先改名。','warning');
    return rows;
  }

  function addFiles(list,generation=state.generation,kind=''){
    if(generation!==state.generation||state.view!=='new'||state.working||!list.length)return;
    const added=selectedFiles(list,kind,state.draft.files);
    if(!added.length)return;
    state.draft.files.push(...added);
    saveLocalDraft();renderNew();
    motion.enter(root.querySelectorAll('.av-queued')[state.draft.files.length-added.length],'translateY(-4px)',160);
  }

  function previewFiles(path,files) {
    return files.map(file=>{
      const relative=(file.kind==='problem'?'题目/':'数据/')+file.name;
      const source=browserFiles.get(file.path);
      if(source){browserFiles.set(path+'/'+relative,source);browserFiles.delete(file.path);}
      return {name:file.name,relative,size:file.size};
    });
  }

  function projectConfigStorageKey(path) { return 'averis.project.config.' + projectPathKey(path); }
  function loadProjectConfig(path) {
    if (!path) return {};
    try {
      const value = JSON.parse(localStorage.getItem(projectConfigStorageKey(path)) || '{}');
      return value && typeof value === 'object' ? value : {};
    } catch (_) { return {}; }
  }
  function saveProjectConfig(path,value) {
    localStorage.setItem(projectConfigStorageKey(path),JSON.stringify(value));
  }
  function updateMeta(project,patch,form) {
    try {saveProjectConfig(project.path,{...loadProjectConfig(project.path),...patch});}
    catch (_) {
      const error=form?.querySelector('[role=alert]');
      const message='修改未保存。请检查本机存储空间和写入权限后重试。';
      if(error)error.textContent=message;
      else notice(message,'error');
      return false;
    }
    Object.assign(project,patch);
    const listed=state.projects.find(p=>pathsEqual(p.path,project.path));
    if(listed)Object.assign(listed,patch);
    if(pathsEqual(project.path,state.active?.path))Object.assign(state.active,patch);
    return true;
  }
  function emptyDraft() {
    return { title: '', material: '', goal: '', files: [], projectType: 'math', paperTemplate: '', group: '本科组', lang: '中文', team: '', model: '', outDir: '', envCheck: true, autoOpen: false, initialMode: 'solve' };
  }

  function loadLocalDraft() {
    try {
      const current = JSON.parse(localStorage.getItem('averis.v5.draft') || '{}');
      if (current && (current.title || current.material || current.files?.length || current.projectType)) return {...state.draft, ...current};
      const projects = JSON.parse(localStorage.getItem('averis.draft.projects') || '[]');
      const draft = Array.isArray(projects) ? projects.find(item => item && item.draftProject) : null;
      if (!draft) return {...state.draft};
      const key = projectPathKey(draft.path || draft.id || 'new');
      const journal = JSON.parse(localStorage.getItem('averis.draft.journal.' + key) || 'null');
      const uploads = journal?.uploads && typeof journal.uploads === 'object' ? journal.uploads : {};
      const files = ['problem', 'data'].flatMap(kind => Array.isArray(uploads[kind]) ? uploads[kind].map(file => ({...file, kind})) : []);
      return {...state.draft, title:String(draft.title || ''), material:String(journal?.text || ''), files, preparedPath:draft.preparedPath || draft.path || '', preparedTemplate:draft.template || '', projectType:draft.template==='正大杯'?'survey':'math'};
    } catch (_) { return {...state.draft}; }
  }
  function saveLocalDraft() {
    const status=$('#avDraftStatus');
    try {
      localStorage.setItem('averis.v5.draft',JSON.stringify({...state.draft,source:state.draft.source||'agent'}));
      if(status&&status.textContent!=='草稿已自动保存'){status.className='';status.textContent='草稿已自动保存';}
      return true;
    } catch (_) {
      const message='草稿保存失败，请复制原文备份。';
      if(!status)notice(message,'error');
      else if(status.textContent!==message){status.className='av-error';status.textContent=message;}
      return false;
    }
  }

  async function startProject(runNow = true) {
    if(state.working || (runNow && state.busy))return;
    const draftRef=state.draft,source=state.draft.source||'agent';
    const draft={...draftRef,files:[...draftRef.files]};
    const current=()=>state.draft===draftRef;
    const invalid=(name,msg)=>{
      const field=$('#avMain [name="'+name+'"]');
      const error=$('#avFieldError');
      field.closest('.av-field').querySelector('b').append(error);
      error.textContent=msg;
      field.setAttribute('aria-invalid','true');
      field.setAttribute('aria-describedby',error.id);
      field.focus();
    };
    if(!draft.title.trim())return invalid('title','请填写项目名称');
    if(runNow&&!draft.material.trim()&&!draft.files.some(f=>f.kind==='problem'))return invalid('material','运行前请粘贴题目或添加题目文件');
    state.working=true;state.view='new';render();
    const defaults = solveConfigSnapshot();
    const projectType = projectTypeOf(draft);
    const legacyTemplate = !draft.projectType && typeof draft.template === 'string' && draft.template.trim();
    const template = legacyTemplate || projectTemplateFor(projectType);
    const math = projectType === 'math' ? draftMathConfig(draft, defaults) : null;
    if(math?.paperTemplate==='自动识别'){
      const text=[draft.title,draft.material,...draft.files.map(file=>file.name)].join(' ');
      math.paperTemplate=/亚太赛|APMCM|亚太地区大学生数学建模/i.test(text)?'亚太赛':/数维杯|SWMCM/i.test(text)?'数维杯秋季赛':'高教社杯';
    }
    const preparedType = draft.preparedTemplate ? (draft.preparedTemplate === '正大杯' ? 'survey' : 'math') : (draft.template === '正大杯' ? 'survey' : null);
    let projectPath=preparedType && preparedType !== projectType ? '' : (draft.preparedPath||'');
    try{
      if(desktop && projectPath && api.pathExists && !await api.pathExists(projectPath))projectPath='';
      if(!desktop && !projectPath) {
        projectPath='browser:'+crypto.randomUUID();
        const rows=JSON.parse(localStorage.getItem(browserIndex)||'[]');
        rows.unshift({title:draft.title.trim(),path:projectPath,template,createdAt:Date.now()});
        localStorage.setItem(browserIndex,JSON.stringify(rows));
      }
      if(!projectPath){
        const created=await api.averisWorkbench('projectCreate',{title:draft.title.trim(),template,...(math?.outDir?{outDir:math.outDir}:{}),paperTemplate:projectType==='math'&&!legacyTemplate?math.paperTemplate:''});if(!current())return;
        if(!created?.success||!created.path)throw Error(created?.error||'创建项目失败');
        projectPath=created.path;
      }
      if(!state.projects.some(p=>pathsEqual(p.path,projectPath))) {
        state.projects.unshift({id:projectPath,name:draft.title.trim(),path:projectPath,status:'资料待导入',template,projectType,updatedAt:Date.now()});
        renderProjects();
      }
      const projectConfig={projectType,paperTemplate:projectType==='math'?math.paperTemplate:'正大杯',lang:projectType==='math'?math.lang:defaults.lang,group:projectType==='math'?math.group:defaults.group,team:projectType==='math'?math.team:defaults.team,model:projectType==='math'?math.model:'',outDir:projectType==='math'?math.outDir:'',envCheck:projectType==='math'?math.envCheck:false,autoOpen:projectType==='math'?math.autoOpen:false};
      const brief=[draft.material.trim(),draft.goal.trim()?'期望成果：'+draft.goal.trim():''].filter(Boolean).join('\n\n');
      Object.assign(projectConfig,{source,brief,initialMode:draft.initialMode||'solve'});
      if(!desktop)projectConfig.files=previewFiles(projectPath,draft.files);
      const listed=state.projects.find(p=>pathsEqual(p.path,projectPath));
      saveProjectConfig(projectPath,{...loadProjectConfig(projectPath),...projectConfig});
      Object.assign(listed,projectConfig,{status:'待开始'});
      const preferencesSynced=await persistProjectPreferences(projectPath,projectConfig);
      if(desktop && draft.files.length){
        const attached=await api.averisWorkbench('projectAttach',{path:projectPath,files:draft.files.map(file=>({path:file.path,kind:file.kind==='data'?'data':'problem'}))});
        if(!current())return;if(!attached?.success)throw Error((attached?.error||'附件导入失败')+'。项目与未导入的附件草稿已保留，可重试。');
      }
      const fileCount=draft.files.length;
      const expectedFiles=draft.files.map(file=>({name:file.name,kind:file.kind==='data'?'data':'problem',relative:(file.kind==='data'?'数据/':'题目/')+file.name}));
      const requireProblem=!brief;
      draft.files=[];
      if(!runNow){
        state.working=false;
        state.draft=emptyDraft();saveLocalDraft();state.inputs.delete(projectPath);
        if(pathsEqual(state.active?.path,projectPath))state.active=null;
        activateProject(projectPath);
        notice(!preferencesSynced&&desktop?'项目已保存在本机，但项目偏好同步失败。请打开项目参数重新保存。':desktop?'项目已保存，尚未启动求解。':'浏览器草稿已保存。文件内容仅在当前会话中可用。',!preferencesSynced&&desktop?'warning':'success');return;
      }
      const prompt = initialPrompt(brief,source);
      const task={prompt,mode:draft.initialMode==='discussion'?'discussion':'solve',source,fileCount,expectedFiles,requireProblem,clientRunId:crypto.randomUUID?crypto.randomUUID():'av-'+Date.now()+'-'+Math.random().toString(16).slice(2)};
      await savePendingTask(projectPath,task);
      state.working=false;
      state.draft=emptyDraft();saveLocalDraft();
      if(pathsEqual(state.active?.path,projectPath))state.active=null;
      activateProject(projectPath);state.pendingTaskDurable={...task,projectPath};
      state.projectPreferences={lang:projectConfig.lang,group:projectConfig.group,team:projectConfig.team};
      await runPreflight(task);
    } catch(error) {
      state.working=false;notice(error.message||'新建项目失败','error');
      if(projectPath) {state.draft={...draft,preparedPath:projectPath,preparedTemplate:template};saveLocalDraft();}
      state.view='new';render();
    }
  }

  function initialPrompt(brief,source) {
    return [brief,source==='agent'?'数据策略：遵循系统网络设置，只检索可核验公开资料并记录来源。不得编造数据；关键材料缺失时先完成独立部分，并在最终回答末尾使用 AVERIS_NEEDS_DATA_V1 协议说明缺项。':'数据策略：仅使用用户提供材料，不进行 Agent 外联网；材料缺失时先完成独立部分，并在最终回答末尾使用 AVERIS_NEEDS_DATA_V1 协议说明缺项；不得把模拟数据冒充真实数据。'].filter(Boolean).join('\n\n');
  }

  async function submitTask(prompt,mode=state.taskMode,source=state.source,meta={}){
    if(!desktop||!prompt||!state.active?.path||state.busy||state.attachBusy||state.awaitingRunSnapshot||state.readError)return false;
    if((state.run?.status==='waiting_user'||state.run?.completionStatus==='TEAM_REVIEW_PENDING')&&!state.teamReviewCleared){state.inspectorTab='materials';togglePanel(true);notice('请先在「资料」中确认本阶段真实材料，再继续。','warning');return false;}
    const task={prompt,mode:['solve','resume','modify','discussion'].includes(mode)?mode:'solve',source:source==='local'?'local':'agent',fileCount:Number(meta.fileCount)||0,clientRunId:crypto.randomUUID?crypto.randomUUID():'av-'+Date.now()+'-'+Math.random().toString(16).slice(2)};
    return runPreflight(task);
  }

  async function runPreflight(task){
    if(!task||!state.active?.path||state.busy)return false;
    if(state.pendingStarts.has(projectPathKey(state.active.path))||state.stopRequests.has(projectPathKey(state.active.path))||['starting','running'].includes(state.run?.status))return false;
    if((state.run?.status==='waiting_user'||state.run?.completionStatus==='TEAM_REVIEW_PENDING')&&!state.teamReviewCleared) {
      state.tab='materials';renderHome();notice('请先完成本阶段团队确认。','warning');return false;
    }
    if(!window.AverisPreflight?.run){notice('预检模块缺失；本轮未启动。请重建 5.1 桌面版。','error');return false;}
    task={...task};
    const projectPath=state.active.path,generation=state.generation,current=()=>generation===state.generation&&pathsEqual(state.active?.path,projectPath)&&state.view==='preflight'&&state.preflight?.pendingTask===task&&!state.preflight.paused;
    state.backgroundChecks.delete(projectPathKey(projectPath));
    state.preflight={status:'checking',checks:[],warnings:[],blockers:[],pendingTask:task};state.view='preflight';state.busy=true;render();
    try{await savePendingTask(projectPath,task);if(!current()||state.preflight?.pendingTask!==task)return false;state.pendingTaskDurable={...task,projectPath};}
    catch(error){if(!current())return false;state.preflight={status:'blocked',checks:[],warnings:[],blockers:[{label:'本机任务草稿',detail:error.message}],pendingTask:task};state.busy=false;render();return false;}
    try{
      const selectedConfig=loadProjectConfig(projectPath);
      const hiddenFiles=selectedConfig.fileInfo&&typeof selectedConfig.fileInfo==='object'
        ?Object.entries(selectedConfig.fileInfo).filter(([,info])=>info?.hidden).map(([relative])=>relative):[];
      const model=String(selectedConfig.model||state.active?.model||'').trim();
      const check=state.preflight;
      check.running=true;
      const result=await window.AverisPreflight.run({api,path:projectPath,source:task.source,fileCount:task.fileCount,expectedFiles:task.expectedFiles,hiddenFiles,requireProblem:task.requireProblem,model,envCheck:selectedConfig.envCheck??state.active.envCheck??solveConfigSnapshot().envCheck,teamReviewCleared:state.teamReviewCleared,projectType:projectTypeOf(state.active),taskMode:task.mode});
      if(!current()||state.preflight?.pendingTask!==task||check.paused){
        Object.assign(check,{running:false,status:'paused',checks:result.checks||[],warnings:result.warnings||[],blockers:result.blockers||[]});
        if(state.preflight===check)renderPreflight();
        renderProjects();return false;
      }
      task.checkedConnection=result.connection&&{...result.connection,apiModel:model||result.connection.apiModel};
      state.connection=result.connection||state.connection;
      const checks=result.checks||[],warnings=result.warnings||[],blockers=result.blockers||[];
      if(blockers.some(item=>item.label==='模型连接')) {
        state.preflight=null;state.busy=false;state.beforeSettings='home';
        state.settingsSection='connection';state.view='settings';render();
        notice('请先测试并保存模型连接。返回后可继续审核任务。','warning');return false;
      }
      state.snapshot=result.snapshot||state.snapshot;state.run=result.snapshot?.run||state.run;
      if(task.expectedFilesIncomplete)blockers.push({label:'附件导入',detail:'旧任务草稿没有保存附件核对清单，请在资料页重新核对后重新提交本轮任务。'});
      if(blockers.length){state.preflight={status:'blocked',checks,warnings,blockers,pendingTask:task};state.busy=false;render();return false;}
      const needsNetworkChoice=task.source==='agent'&&result.globalNetwork!==true;
      if(needsNetworkChoice){state.preflight={status:'choice',checks,warnings,blockers:[],pendingTask:task};state.busy=false;render();return false;}
      if(warnings.length){state.preflight={status:'warnings',checks,warnings,blockers:[],pendingTask:task,needsNetworkChoice:false};state.busy=false;render();return false;}
      state.preflight={status:'ready',checks,warnings,blockers:[],pendingTask:task};render();
      await new Promise(resolve=>setTimeout(resolve,350));if(!current()||state.preflight?.pendingTask!==task)return false;
      state.preflight.status='starting';render();return launchTaskNow(task);
    }catch(error){if(!current()){
      const bg=state.backgroundChecks.get(projectPathKey(projectPath));
      if(bg?.pendingTask===task){bg.running=false;bg.blockers=[{label:'预检失败',detail:error.message}];renderProjects();}
      return false;
    }state.preflight={status:'blocked',checks:[],warnings:[],blockers:[{label:'预检失败',detail:error.message||'无法完成预检。'}],pendingTask:task};state.busy=false;render();return false;}
  }

  async function launchTaskNow(task,connection=task.checkedConnection){
    if(!api.launchTask||!connection?.hasKey){
      state.busy=false;state.preflight=null;state.view='home';render();
      notice('桌面任务接口或模型连接不可用，已保留任务草稿。','error');return false;
    }
    const projectPath=state.active?.path,generation=state.generation;if(!projectPath)return false;
    const lockKey=projectPathKey(projectPath);
    if(state.pendingStarts.has(lockKey)||state.stopRequests.has(lockKey))return false;
    const current=()=>generation===state.generation&&pathsEqual(state.active?.path,projectPath);
    const preflight=state.preflight;
    function releaseStart(accepted=false){
      if(state.pendingStarts.get(lockKey)!==task)return;
      state.pendingStarts.delete(lockKey);
      if(generation===state.generation||!pathsEqual(state.active?.path,projectPath))return;
      // Reopening the project may have installed a placeholder for this request.
      if(!accepted&&state.currentRunId===task.clientRunId&&state.run?.status==='starting'){
        state.currentRunId=null;state.run=null;state.eventSequence=0;
        state.knownRunByPath.delete(projectPath);
        state.busy=projectBusy(projectPath);
        state.pendingTaskDurable={...task,projectPath};
        if(state.view==='home')renderHome();
      }
      loadRunState();
    }
    state.pendingStarts.set(lockKey,task);state.busy=true;
    try{
      const snapshot=await withDeadline(api.averisWorkbench('projectRead',{path:projectPath,historyLimit:0}),10000);
      if(!current()||(preflight&&(preflight.paused||state.view!=='preflight'||state.preflight!==preflight)))return false;
      if(!snapshot?.success)throw Error(snapshot?.error||'无法确认项目最新状态，本轮未启动。');
      const latestRun=snapshot.run||snapshot.snapshot?.run;
      if(state.uncertainStarts.has(lockKey)){
        const kernel=await withDeadline(api.getTaskState?.(),5000);
        if(kernel?.isRunning!==false||kernel.settling)throw Error('上次启动结果仍未确认，请查看任务状态。');
        state.uncertainStarts.delete(lockKey);
      }
      const review=latestRun?.status==='waiting_user'||latestRun?.completionStatus==='TEAM_REVIEW_PENDING';
      const reviewCleared=review&&(snapshot.approvals||[]).some(item=>item.valid&&Date.parse(item.at)>Date.parse(latestRun.updatedAt));
      const blocked=['starting','running'].includes(latestRun?.status)||(review&&!reviewCleared);
      if(blocked){
        state.snapshot=snapshot;state.run=latestRun;state.currentRunId=latestRun?.runId||null;state.teamReviewCleared=!!reviewCleared;
        if(latestRun?.runId)state.knownRunByPath.set(projectPath,latestRun.runId);
        state.preflight={status:'blocked',checks:preflight?.checks||[],warnings:preflight?.warnings||[],blockers:[{label:'已有任务',detail:review?'当前任务正在等待团队确认，请先核对本阶段材料。':'此项目已有任务正在启动或运行，请查看当前任务。'}],pendingTask:task};
        state.busy=false;render();return false;
      }
    }catch(error){
      if(current()&&state.preflight===preflight&&!preflight?.paused){state.preflight={status:'blocked',checks:[],warnings:[],blockers:[{label:'项目状态复核',detail:error.message}],pendingTask:task};state.busy=false;render();}
      return false;
    }finally{releaseStart();}
    if(!current()||(preflight&&(preflight.paused||state.view!=='preflight'||state.preflight!==preflight)))return false;
    state.pendingStarts.set(lockKey,task);
    const runId=task.clientRunId,userMessage={role:'user',text:task.prompt,at:Date.now()};
    const previous={run:state.run,events:state.events,currentRunId:state.currentRunId,eventSequence:state.eventSequence};
    const inputAtLaunch=state.inputs.get(projectPath);
    state.currentRunId=runId;state.knownRunByPath.set(projectPath,runId);state.eventSequence=0;state.events=[];
    const listed=state.projects.find(p=>pathsEqual(p.path,projectPath));
    if(listed)listed.lastSequence=0;
    state.run={runId,status:'starting',taskMode:task.mode};state.busy=true;
    state.messages.push(userMessage);saveChat();state.preflight=null;state.view='home';state.tab='overview';renderHome();
    const defaults = solveConfigSnapshot();
    const projectConfig = { ...loadProjectConfig(projectPath), ...(state.active || {}) };
    const projectType = projectTypeOf(projectConfig);
    const selectedTemplate = projectType === 'survey' ? '正大杯' : String(projectConfig.paperTemplate || defaults.template || '自动识别');
    const selectedLang = projectConfig.lang === 'English' ? 'English' : (projectConfig.lang || defaults.lang);
    const selectedGroup = projectConfig.group || defaults.group;
    const selectedTeam = String(projectConfig.team ?? defaults.team ?? '').trim().slice(0, 24);
    const preferences = state.projectPreferences || {};
    const taskMode=task.mode;
    const config={
      useStoredConnection:true,apiBase:connection.apiBase,apiModel:connection.apiModel,apiFormat:connection.apiFormat,
      connectionRevision:connection.connectionRevision,clientRunId:runId,taskMode,
      discussionMode:taskMode==='discussion',dataSource:task.source,
      _taskType:taskMode==='modify'?'modify':'solve',resumeExisting:taskMode==='resume',
      template:selectedTemplate,lang:preferences.lang||selectedLang,
      group:preferences.group||selectedGroup,team:preferences.team??selectedTeam,
      writingLang:(preferences.lang||selectedLang)==='English'?'en':'zh',
      envCheck:projectType==='survey'?false:(typeof projectConfig.envCheck==='boolean'?projectConfig.envCheck:defaults.envCheck),
      autoOpen:projectType==='survey'?false:(typeof projectConfig.autoOpen==='boolean'?projectConfig.autoOpen:defaults.autoOpen),
      outDir:projectType==='survey'?'':(projectConfig.outDir || defaults.outDir)
    };
    let accepted=false;
    const preferencesSynced=await persistProjectPreferences(projectPath,config);
    if(!preferencesSynced)notice('项目偏好同步失败，本轮仍会按当前已选参数运行。请在项目参数中重新保存。','warning');
    try{
      if(!current())return false;
      const result=await launchWithCheck(projectPath,config,task);
      if(result?.run&&current()&&state.run?.status==='starting'){state.run=result.run;state.busy=result.run.status==='running';}
      if(!result?.success)throw Error(result?.error||'内核未确认任务启动');
      accepted=true;
      await clearPendingTask(projectPath);
      if(current()){
        if(state.inputs.get(projectPath)===inputAtLaunch) {
          state.inputs.set(projectPath,'');
          if ($('#avInput')) $('#avInput').value='';
        }
        if(state.run?.status==='starting')updateProjectStatus(projectPath,state.run);
        if(state.view==='home')renderHome();
      }
      return true;
    }catch(error){
      try{await savePendingTask(projectPath,task);}catch(_){}
      if(current()){
        Object.assign(state,previous);
        state.knownRunByPath.set(projectPath,previous.currentRunId);
        state.busy=false;const i=state.messages.indexOf(userMessage);if(i>=0)state.messages.splice(i,1);
        state.pendingTaskDurable={...task,projectPath};saveChat();
        notice(error.message||'任务启动失败，任务草稿已保留。','error');
        if(state.view==='home')renderHome();
      }
      return false;
    }finally{
      releaseStart(accepted);
      if(current()&&state.currentRunId===runId&&state.busy&&!state.stopRequests.has(lockKey)&&!['starting','running'].includes(state.run?.status)){
        state.busy=false;if(state.view==='home')renderHome();
      }
    }
  }

  async function continueAfterMaterial(){
    if(state.busy||state.run?.status!=='waiting_material')return;
    const items=state.run.missingItems||[];
    const prompt='用户已补充或核对当前材料。请继续原求解会话，只处理剩余部分；若仍有缺项，请按 AVERIS_NEEDS_DATA_V1 协议重新列出。'+(items.length?'\n\n此前缺项：\n'+items.map(x=>typeof x==='string'?x:[x.item,x.reason,x.howToObtain].filter(Boolean).join('：')).join('\n'):'');
    await submitTask(prompt,'resume',state.run.dataSource||state.source);
  }
  async function attachToActiveProject(kind='data',dropped){
    if(state.attachBusy||!state.active?.path||state.busy)return;
    const project=state.active,generation=state.generation,current=()=>generation===state.generation;
    state.attachBusy=true;
    try {
      const selected=dropped||await chooseFiles(kind);
      if(!current())return;
      let existing=state.snapshot?.files||[];
      const folder=kind==='problem'?'题目/':'数据/';
      const files=selectedFiles(selected,kind,existing.filter(f=>f.relative===folder+f.name
        &&Number(f.size)!==0&&!project.fileInfo?.[f.relative]?.hidden
        &&(desktop||browserFiles.has(project.path+'/'+f.relative))));
      if(!files.length)return;
      if(desktop&&state.snapshot?.truncated){
        const snapshot=await api.averisWorkbench('projectRead',{path:project.path,expectedFiles:files.map(({name,kind})=>({name,kind}))});
        if(!current())return;
        if(!snapshot?.success)throw Error(snapshot?.error||'无法核对原附件');
        existing=snapshot.files;
      }
      const originals=new Map(existing.map(f=>[f.relative.toLowerCase(),f]));
      for(const file of files){
        const original=originals.get((folder+file.name).toLowerCase());
        if(!original||Number(original.size)!==0)continue;
        if(file.size===0)throw Error(file.name+' 仍为空文件');
        const detail=desktop?'原件将先备份到“资料备份”。':'仅替换本次预览中的文件。';
        if(!window.confirm('确认用新文件替换空附件“'+original.relative+'”？'+detail))return;
        file.replaceEmpty=true;
      }
      if (!desktop) {
        const linked=previewFiles(project.path,files);
        const next=[...new Map([...existing,...linked].map(f=>[f.relative,f])).values()];
        if(updateMeta(project,{files:next})) {state.snapshot.files=next;notice('已关联文件，本次会话可预览。','success');}
      } else {
        for(const button of root.querySelectorAll('[data-action=attach-active]')){
          button.disabled=true;
          if(button.dataset.kind===kind)button.innerHTML=`<span class="av-loading" role="status">正在导入 ${files.length} 个文件…</span>`;
        }
        const result=await api.averisWorkbench('projectAttach',{path:project.path,files:files.map(({path,kind,replaceEmpty})=>({path,kind,replaceEmpty}))});
        if(!current()||result?.cancelled||result?.canceled)return;
        if(!result?.success)throw Error(result?.error||'附件导入失败');
        const fileInfo={...(project.fileInfo||{})};
        let restoredHiddenFile=false;
        for(const file of files){
          const relative=originals.get((folder+file.name).toLowerCase())?.relative||folder+file.name;
          if(fileInfo[relative]?.hidden){fileInfo[relative]={...fileInfo[relative],hidden:false};restoredHiddenFile=true;}
        }
        if(restoredHiddenFile)updateMeta(project,{fileInfo});
        notice('已导入 '+files.length+' 个文件。','success');
        await loadRunState(generation);
      }
    } catch(error) {if(current())notice('导入失败，请重新选择：'+error.message,'error');}
    finally{
      if(current()){
        state.attachBusy=false;
        if(state.view==='home'){renderHome();if(state.panel)state.inspectorHandle?.refresh(state.snapshot);}
      }
    }
  }

  async function continueRun(){
    if(state.busy||!state.active?.path)return;
    if(state.run?.status==='waiting_user'&&!state.teamReviewCleared){state.inspectorTab='materials';togglePanel(true);return notice('请先在资料检查器中完成当前阶段材料确认。','warning');}
    const mode=state.run?.completionStatus==='TEAM_REVIEW_PENDING'||state.run?.status==='waiting_user'?'resume':state.run?.status==='finished'?'modify':'resume';
    const prompt=mode==='resume'?'继续原求解会话，从上次停止的位置完成剩余部分。先检查现有成果，不要重复已完成计算。':'按我的要求修改现有成果。保留原始输入，先检查版本并说明受影响文件。';
    await submitTask(prompt,mode,state.run?.dataSource||state.source);
  }

  function sendMessage() {
    const input=$('#avInput');
    if(!input||!desktop||state.busy)return;
    let text=input.value.trim();
    if(!text&&!state.run&&state.snapshot?.files?.some(f=>f.relative.startsWith('题目/')))text='请读取项目中的题目和附件，按题目要求完成任务。';
    if(!text) {input.focus();notice('请填写本次任务，或先在资料页导入题目。','warning');return;}
    submitTask(state.run?text:initialPrompt(text,state.source),state.taskMode,state.source);
  }

  function parkPreflight(){
    const check=state.preflight,path=state.active?.path;
    if(!path||!['checking','ready','starting','paused'].includes(check?.status))return;
    if(state.beforeSettings==='preflight')state.beforeSettings='home';
    Object.assign(check,{path,name:state.active.name,paused:true,status:'paused'});
    state.backgroundChecks.set(projectPathKey(path),check);
    state.preflight=null;state.busy=false;
    notice('已保留检查和任务草稿，本轮不会自动运行。可从标题栏查看状态。','info');
    return true;
  }

  function render() {
    if (!root) return;
    if(state.view!=='preflight')parkPreflight();
    const main=$('#avMain'), previous=main.dataset.view;
    const switched=state.view==='home' && previous==='home' && main.dataset.path!==state.active?.path;
    main.dataset.view=state.view;
    if (state.view !== 'settings' && state.settingsDispose) { state.settingsDispose(); state.settingsDispose=null; }
    if(state.view!=='home') {
      togglePanel(false);
      state.inlineInspector?.dispose();state.inlineInspector=null;
    }
    if(state.view!=='home')$('#avTitleProject').textContent=({settings:'设置',new:'项目工作台',profile:'本机资料',usage:'研究工具',preflight:'启动检查'})[state.view]||'项目工作台';
    $('.av-home-nav').setAttribute('aria-current',state.view==='dashboard'||state.view==='start'?'page':'false');
    if (state.view === 'new') renderNew();
    else if (state.view === 'settings') renderSettings();
    else if (state.view === 'profile') renderProfile();
    else if (state.view === 'usage') renderUsage();
    else if (state.view === 'preflight') renderPreflight();
    else if (state.view==='dashboard'||state.view==='start'||!state.active) renderDashboard();
    else renderHome();
    renderProjects();
    if(switched) motion.enter(main, 'translateY(7px)');
    else if(previous && previous!==state.view){
      const back=state.view==='dashboard' || (state.view==='home' && previous!=='dashboard');
      motion.enter(main, back?'translateX(-14px)':'translateX(14px)', 230);
    }
  }
  function renderProjects() {
    const host=$('#avProjects');if(!host)return;
    const background=state.projects.find(p=>projectStatusKey(p.status)==='running' &&
      (state.view!=='home'||!pathsEqual(p.path,state.active?.path)));
    const check=state.backgroundChecks.values().next().value,entry=$('#avBackground');
    entry.hidden=!background&&!check;
    delete entry.dataset.action;delete entry.dataset.project;
    if(check){
      entry.textContent=check.name+(check.running?' · 后台检查中':' · 检查完成，查看结果');
      entry.dataset.action='view-check';
    }
    if(background&&!check){$('#avBackground').textContent=background.name+' · '+projectStatusLabel(background.status);$('#avBackground').dataset.project=background.path;}
    const list=state.projects.filter(project=>!project.archived&&!project.removed&&(!state.query||project.name.toLowerCase().includes(state.query)));
    const rank=new Map(state.recentProjects.map((path,index)=>[path,index]));
    const sort=(a,b)=>(rank.get(projectPathKey(a.path))??9999)-(rank.get(projectPathKey(b.path))??9999)||a.name.localeCompare(b.name);
    const favorite=list.filter(project=>state.favorites.has(projectPathKey(project.path))).sort(sort);
    const recent=list.filter(project=>!state.favorites.has(projectPathKey(project.path))).sort(sort);
    const focus=host.contains(document.activeElement)?document.activeElement.dataset:null;
    const active=state.active&&!state.query?list.find(project=>pathsEqual(project.path,state.active.path)):null;
    const hiddenCount=Math.max(0,favorite.length-3)+Math.max(0,recent.length-5);
    const row=project=>{
      const key=projectPathKey(project.path),pinned=state.favorites.has(key),activeProject=state.view==='home'&&pathsEqual(state.active?.path,project.path),statusKey=projectStatusKey(project.status),templateLabel=project.paperTemplate||project.template;
      return `<div class="av-project-row"><button class="av-project ${activeProject?'active':''}" data-project="${escapeHtml(project.path)}" aria-current="${activeProject?'page':'false'}"><span class="av-project-main"><span class="av-project-name" title="${escapeHtml(project.name)}">${escapeHtml(project.name)}</span><span class="av-project-meta"><span class="av-project-status" data-status="${statusKey}"><i aria-hidden="true"></i>${desktop?escapeHtml(projectStatusLabel(project.status)):'浏览器草稿'}</span><span class="av-project-template">${escapeHtml(templateLabel||'项目')}</span></span></span></button><button class="av-project-favorite ${pinned?'active':''}" data-project-favorite="${escapeHtml(project.path)}" aria-label="${pinned?'取消收藏':'收藏'} ${escapeHtml(project.name)}" aria-pressed="${pinned}" title="${pinned?'取消收藏':'收藏项目'}">${icon('star',15)}</button></div>`;
    };
    const heading=state.query?`<div class="av-project-heading"><span>搜索结果</span><span class="av-project-count">${list.length}</span></div>`:'';
    const section=(items,limit,id,title)=>{
      if(!items.length)return '';
      if(state.query)limit=items.length;
      const current=items.indexOf(active);
      if(current>=limit)items.unshift(...items.splice(current,1));
      const extra=items.length>limit?`<div class="av-project-extra" ${state.projectsExpanded?'':'inert'}><div>${items.slice(limit).map(row).join('')}</div></div>`:'';
      return `<section class="av-project-section" aria-labelledby="${id}"><h2 id="${id}" class="av-project-section-label">${title} <span>${items.length}</span></h2>${items.slice(0,limit).map(row).join('')}${extra}</section>`;
    };
    const sections=section(favorite,3,'avFavoritesLabel','已收藏')+section(recent,5,'avRecentLabel','最近项目');
    const more=`显示其余 ${hiddenCount} 个项目`;
    const toggle=hiddenCount?`<button type="button" class="av-project-list-toggle" data-action="toggle-project-list" data-more="${more}" aria-expanded="${state.projectsExpanded}"><b>${state.projectsExpanded?'收起项目列表':more}</b>${icon('next',14)}</button>`:'';
    host.innerHTML=heading+(list.length?sections+(state.query?'':toggle):state.query?'<p class="av-empty-small">没有符合条件的项目</p>':
      `<section class="av-project-section"><h2 class="av-project-section-label">最近项目</h2><p class="av-empty-small">${state.loading?'正在读取…':state.listError?'未能读取项目':'尚未打开项目'}</p></section>`);
    if(focus){
      const button=focus.action?host.querySelector('.av-project-list-toggle'):Array.from(host.querySelectorAll('button')).find(b=>
        focus.project?b.dataset.project===focus.project:b.dataset.projectFavorite===focus.projectFavorite);
      button?.focus({preventScroll:true});
      button?.scrollIntoView({block:'nearest'});
    }
  }

  function renderPreflight(){
    const pre=state.preflight||{status:'checking',checks:[],warnings:[],blockers:[]};
    const rows=[...(pre.checks||[]),...(pre.warnings||[]),...(pre.blockers||[])];
    const heading=pre.status==='paused'?(pre.running?'正在后台检查':'检查已结束，重新检查后再启动'):pre.status==='checking'?'正在检查项目':pre.status==='ready'?'审核通过':pre.status==='starting'?'正在启动 Agent':pre.status==='choice'?'联网检索不可用':pre.status==='warnings'?'请确认预检提示':'需要处理的问题';
    const body=rows.length?rows.map(item=>`<li class="av-check ${escapeHtml(item.status||'warning')}"><span class="av-check-mark">${item.status==='ok'?'✓':item.status==='error'?'!':'·'}</span><div><strong>${escapeHtml(item.label||'检查项')}</strong><p>${escapeHtml(item.detail||'')}</p></div></li>`).join(''):'<li class="av-check"><span class="av-check-mark">·</span><div><strong>正在读取模型、项目和运行环境信息</strong><p>如需可用性检查，仅发送最小连接探针，不附带项目材料。</p></div></li>';
    let actions='<button class="av-ghost" data-action="cancel-preflight">取消本轮</button>';
    if(pre.status==='paused'&&!pre.running)actions+='<button class="av-primary" data-action="retry-preflight">重新检查并启动</button>';
    if(pre.status==='choice') actions='<button class="av-ghost" data-action="cancel-preflight">取消本轮</button><button class="av-primary" data-action="continue-offline">关闭检索并继续调用模型</button>';
    else if(pre.status==='warnings') actions='<button class="av-ghost" data-action="cancel-preflight">取消本轮</button><button class="av-primary" data-action="continue-warnings">确认提示并继续</button>';
    else if(pre.status==='blocked') actions='<button class="av-ghost" data-action="cancel-preflight">取消任务草稿</button><button class="av-ghost" data-action="edit-project-after-preflight">回项目补充资料</button><button class="av-primary" data-action="retry-preflight">重新检查</button>';
    $('#avMain').innerHTML=`<div class="av-page"><header class="av-page-head"><div><span class="av-kicker">启动检查</span><h1 class="${pre.status==='checking'||pre.status==='starting'?'av-loading':''}">${heading}</h1><p>${pre.status==='paused'?'本轮已暂停，重新检查前不会启动。':'检查通过后自动启动。'}预检只探测连接，任务开始后才会向模型服务发送材料。</p></div><button class="av-icon" data-action="cancel-preflight" aria-label="取消">${icon('close')}</button></header><section class="av-preflight-card"><ul>${body}</ul>${actions?`<footer>${actions}</footer>`:''}</section></div>`;
  }

  function choiceList(items,current) {
    return items.map(([value,label])=>`<option value="${escapeHtml(value)}" ${value===current?'selected':''}>${escapeHtml(label)}</option>`).join('');
  }
  function dateText(value) {
    const date=new Date(value||NaN);
    return isNaN(date)?'—':date.toLocaleString('zh-CN',{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'});
  }
  function renderDashboard() {
    const startPage=state.view==='start';
    const main=$('#avMain');
    const previous=motion.tabRect($('.av-shelves'));
    const top=$('.av-dashboard')?.scrollTop||0;
    const rank=new Map(state.recentProjects.map((path,i)=>[path,i]));
    const recent=state.projects.filter(p=>!p.removed&&!p.archived).sort((a,b)=>(rank.get(projectPathKey(a.path))??999)-(rank.get(projectPathKey(b.path))??999));
    const last=recent[0], d=state.draft, draft=d.title||d.files.length||d.material||d.goal;
    const status=p=>`<span class="av-status ${projectStatusKey(p.status)}"><i></i>${desktop?projectStatusLabel(p.status):'浏览器草稿'}</span>`;
    const filter=(key,label,items)=>`<select aria-label="${label}" data-list-filter="${key}">${choiceList(items,state[key])}</select>`;
    const rows=state.projects.filter(p=>(state.shelf==='removed'?p.removed:!p.removed&&Boolean(p.archived)===(state.shelf==='archived'))&&
      (!state.query||[p.name,p.template,p.paperTemplate].join(' ').toLowerCase().includes(state.query))&&
      (!state.typeFilter||projectTypeOf(p)===state.typeFilter)&&(!state.filter||projectStatusKey(p.status)===state.filter));
    rows.sort((a,b)=>{
      const time=p=>Number(p.accessed)||new Date(p.updatedAt||0).getTime()||0;
      return state.order==='old'?time(a)-time(b):state.order==='updated'?new Date(b.updatedAt||0)-new Date(a.updatedAt||0):time(b)-time(a);
    });
    const noRows=state.query||state.filter||state.typeFilter
      ?stateMessage('search','没有匹配的项目','试试更短的名称，或清除类型和状态限制。','<button class="av-ghost" data-action="clear-project-filters">清除筛选</button>')
      :stateMessage('folder',state.shelf==='archived'?'暂无已归档项目':'暂无已移出项目','','<button class="av-ghost" data-action="sort-projects" data-shelf="current">查看全部项目</button>');
    const table=`<div class="av-list-tools"><div class="av-shelves">${[['current','全部项目'],['archived','已归档'],['removed','已移出']].map(([key,name])=>`<button data-action="sort-projects" data-shelf="${key}" aria-pressed="${state.shelf===key}">${name}</button>`).join('')}</div>
      <div class="av-row">${filter('typeFilter','项目类型',[['','全部类型'],['math','数学建模'],['survey','市场调查']])}
      ${filter('filter','项目状态',[['','全部状态'],...['ready','running','materials','team','failed','stopped','cancelled','finished'].map(s=>[s,projectStatusLabel(s==='team'?'waiting_user':s==='materials'?'waiting_material':s)])])}
      ${filter('order','时间排序',[['recent','最近访问'],['updated','最近更新'],['old','最早访问']])}</div></div>
      <div class="av-list">${rows.length?`<div class="av-list-row av-list-header"><span>项目名称</span><span>类型</span><span>状态</span><span>${state.order==='updated'?'更新时间':'访问时间'}</span></div>`+rows.map(p=>`<div class="av-list-row">
        <button class="av-text-btn" data-project="${escapeHtml(p.path)}" aria-current="${pathsEqual(p.path,state.active?.path)}" ${p.removed?'disabled':''}>${icon('folder',17)}<b title="${escapeHtml(p.name)}">${escapeHtml(p.name)}</b></button>
        <span>${projectTypeOf(p)==='survey'?'市场调查':'数学建模'}</span>${status(p)}<time>${dateText(state.order==='updated'?p.updatedAt:p.accessed)}</time>
        <button class="av-text-btn" data-manage="${escapeHtml(p.path)}" aria-label="管理 ${escapeHtml(p.name)}">${p.removed?'恢复':'管理'}</button></div>`).join(''):noRows}</div>`;
    const proceed=(p,dest,label,mark)=>`<button class="av-text-btn" data-project="${escapeHtml(p.path)}" data-destination="${dest}">${mark?icon(mark,16):''}${label}</button>`;
    const resume=last?`<section class="av-continue">
       <div><span class="av-caption">${rank.has(projectPathKey(last.path))?'继续上次工作':'最近项目'}</span><h2 title="${escapeHtml(last.name)}">${escapeHtml(last.name)}</h2>
        <div class="av-row">${status(last)}<span>${escapeHtml(last.paperTemplate||last.template)}</span></div>
        ${last.phase?`<p>${escapeHtml(last.phase)}</p>`:''}</div>
       <button class="av-primary" data-project="${escapeHtml(last.path)}">打开项目 ${icon('arrow',16)}</button>
      <footer class="av-row">${proceed(last,'materials','题目与资料','folder')}${proceed(last,'overview','运行记录','usage')}${proceed(last,'results','检查成果','chart')}
        <button class="av-text-btn" data-action="go-editor" data-path="${escapeHtml(last.path)}">${icon('file',16)}编辑论文</button></footer>
      ${last.output?`<button class="av-text-btn av-latest" data-project="${escapeHtml(last.path)}" data-destination="results"><small>项目成果</small>${escapeHtml(last.output)}</button>`:''}
      ${last.paper?`<button class="av-text-btn av-latest" data-action="go-editor" data-path="${escapeHtml(last.path)}"><small>项目论文</small>${escapeHtml(last.paper)}</button>`:''}
      </section>`:'';
    const todo=recent.filter(p=>['materials','team','failed','running'].includes(projectStatusKey(p.status))).slice(0,4);
    const welcome=`<section class="av-intro" aria-label="选择项目类型">
      ${[['math','数学建模','导入赛题与数据','建模、求解与验证'],['survey','市场调查','整理问卷与样本','分析数据与团队审核']].map(([type,title,material,goal])=>`
        <button class="av-start-type" data-action="new" data-type="${type}">
          <img src="ui-next/${type}.svg?v=24" alt="">
          <strong>${title}</strong><span>${material}<br>${goal}</span>
          <b>创建项目 ${icon('arrow',17)}</b>
        </button>`).join('')}</section>`;
    const empty=`<section class="av-first-steps"><h2>项目流程</h2><ol>
      ${[['准备资料','导入题目与附件'],['配置求解','选择模型并检查环境'],['验证结果','核对数据、图表与代码'],['撰写论文','编辑、编译与导出']].map(([title,hint],i)=>`
        <li><span>0${i+1}</span><b>${title}</b><small>${hint}</small></li>`).join('')}</ol></section>`;
    const initial=!state.projects.length&&(state.loading||state.listError);
    main.innerHTML=`<div class="av-page av-dashboard"><div class="av-bound">
      <header class="av-page-head"><div><h1>${last&&!startPage||initial?'项目概览':'开始新项目'}</h1>${initial?'':`<p>${last&&!startPage?'继续最近的工作，或在下方查找项目。':'选择项目类型，创建后可随时补充资料。'}</p>`}</div>
      ${desktop&&!initial&&!state.listError?`<div class="av-row"><button class="av-text-btn" data-action="restore-backup">恢复备份</button><button class="av-text-btn" data-action="reload-projects" ${state.loading?'disabled':''}>${state.loading?'<span role="status" class="av-loading">刷新中…</span>':icon('refresh',16)+' 刷新项目'}</button></div>`:''}</header>
      ${state.listError?stateMessage('error',initial?'无法读取项目':'刷新失败，仍显示上次的项目',state.listError,'<button class="av-ghost" data-action="reload-projects">重试</button>'):''}
      ${initial?(state.loading?stateMessage('loading','正在读取项目…'):''):`
      ${draft?`<div class="av-draft-strip"><span>未完成的草稿 · ${escapeHtml(d.title||'尚未命名')}</span><button class="av-text-btn" data-action="new">继续填写 ${icon('arrow',15)}</button></div>`:''}
      <div class="av-dash-top">${last&&!startPage?resume:welcome}
        ${last&&!startPage?`<aside class="av-todo"><h2>待处理与运行中</h2>${todo.length?todo.map(p=>proceed(p,'overview',`<span title="${escapeHtml(p.name)}">${escapeHtml(p.name)}</span>${status(p)}`)).join(''):'<p>暂时没有需要跟进的任务。</p>'}
          ${!state.connection?.hasKey&&desktop?'<button class="av-text-btn" data-action="connection-settings">配置模型服务</button>':''}</aside>`:empty}
      </div>
      ${!startPage&&state.projects.length?table:`<section class="av-starters"><h2>常用工具</h2><div>
      <button data-action="connection-settings">${icon('model')}<span>模型连接<small>${state.connection?.hasKey?escapeHtml(state.connection.apiModel):'服务商与 API 配置'}</small></span>${icon('next',15)}</button>
      <button data-action="library">${icon('chart')}<span>图表资源库<small>浏览图种与示例</small></span>${icon('next',15)}</button>
      <button data-action="${desktop?'new':'editor'}">${icon('file')}<span>${desktop?'建立论文项目':'LaTeX 编辑器'}<small>${desktop?'先创建工作目录':'编写与保存源码'}</small></span>${icon('next',15)}</button></div></section>`}`}
      ${desktop?'':`<footer class="av-browser-note">${icon('desktop',18)}<span>草稿保存在当前浏览器。模型求解、论文编译与导出需使用桌面版。</span>
        <a class="av-text-btn" href="https://github.com/daoqigua/Averis/releases/latest" target="_blank" rel="noopener">下载桌面版 ${icon('arrow',15)}</a></footer>`}
    </div></div>`;
    if(top)$('.av-dashboard').scrollTop=top;
    const shelves=$('.av-shelves');
    if(shelves)motion.tabs(previous,shelves);
  }

  function showDialog(dialog) {
    dialog.insertAdjacentHTML('beforeend', `<button type="button" class="av-icon av-dismiss" aria-label="关闭" title="关闭 Esc">${icon('close',17)}</button>`);
    dialog.lastElementChild.onclick=()=>dialog.close('cancel');
    dialog.showModal();
  }

  function manageProject(path) {
    const project=state.projects.find(item=>pathsEqual(item.path,path));
    if(!project)return;
    const dialog=$('#avDialog');
    dialog.innerHTML=`<form method="dialog"><h2 id="avDialogTitle">管理项目</h2>
    <label class="av-field">本机显示名称<input name="alias" required maxlength="100" value="${escapeHtml(project.name)}"></label>
    <p>${desktop?escapeHtml(path):'草稿保存在此浏览器'}<br>改名、归档和移出只影响本机列表，原始文件和目录保持不变。</p>
    <p role="alert"></p><footer><button class="av-primary" value="save">保存名称</button>
    ${project.removed?'':'<button class="av-text-btn av-danger" value="remove">移出列表</button>'}
    <button class="av-ghost" value="archive">${project.removed||project.archived?'恢复到项目':'归档'}</button>
    <button value="cancel" formnovalidate class="av-ghost">取消</button></footer></form>`;
    dialog.querySelector('form').onsubmit=e=>{
      const action=e.submitter?.value;
      if(!action||action==='cancel')return;
      const name=e.target.elements.alias.value.trim();
      if(!name){e.preventDefault();e.target.elements.alias.focus();return;}
      if(action!=='save'&&projectStatusKey(project.status)==='running'){e.preventDefault();e.target.querySelector('[role=alert]').textContent='任务运行中，请等待任务结束后再操作。';return;}
      if(action==='remove'&&!confirm('从本机列表移出「'+project.name+'」？可以在“已移出”中恢复，磁盘文件会保留。')){e.preventDefault();return;}
      if(!updateMeta(project,action==='save'?{name}:action==='remove'?{removed:true}:{removed:false,archived:!project.archived&&!project.removed},e.target))return e.preventDefault();
      if(action!=='save'&&pathsEqual(state.active?.path,path)){state.active=null;state.generation++;state.snapshot=null;state.run=null;}
      render();notice(action==='save'?'项目名称已保存。':project.removed?'项目已移出，可在“已移出”中恢复。':project.archived?'项目已归档。':'项目已恢复。','success');
    };
    showDialog(dialog);
  }
  function renderProfile() {
    const profile=localProfile();
    $('#avMain').innerHTML=`<div class="av-page av-profile-page">
      <header class="av-page-head"><div><h1>个人资料</h1><p>头像和名称仅保存在本机，不会发送给模型。</p></div><button class="av-icon" data-action="cancel-profile" aria-label="返回">${icon('close')}</button></header>
      <section class="av-profile-hero"><button type="button" class="av-profile-avatar" data-action="pick-profile-avatar" aria-label="更换本机头像" title="更换本机头像">${profileMark(30)}</button>
        <div class="av-profile-summary"><h2>${escapeHtml(profile.name||'尚未设置显示名称')}</h2><button type="button" class="av-profile-link" data-action="pick-profile-avatar">更换头像</button>${profile.avatar?'<button type="button" class="av-profile-link" data-action="remove-profile-avatar">移除头像</button>':''}</div>
        <input type="file" id="avProfileAvatarInput" accept="image/png,image/jpeg,image/webp" hidden>
      </section>
      <section class="av-profile-card"><label class="av-profile-field"><span>显示名称</span><input id="avDisplayName" maxlength="40" autocomplete="nickname" value="${escapeHtml(profile.name)}" placeholder="输入一个显示名称"></label>
        <div class="av-profile-actions"><span>最多 40 个字符</span><div><button class="av-ghost" data-action="cancel-profile">返回</button><button class="av-primary" data-action="save-profile">保存资料</button></div></div>
      </section>
      <section class="av-profile-separate"><div><span class="av-profile-icon">${icon('usage',18)}</span><div><h2>用量统计</h2><p>查看本机记录的任务与 Token 用量。</p></div></div>
        <button class="av-text-btn" data-action="usage">查看用量统计 ${icon('arrow',14)}</button></section>
      <p class="av-profile-privacy">模型 API 密钥由桌面版保存在系统安全存储中。配额和账单请到服务商处查看。</p></div>`;
  }
  function saveProfile() {
    const input=$('#avDisplayName'), value=String(input?.value||'').trim().slice(0,40);
    try { if(value)localStorage.setItem(PROFILE_NAME_KEY,value);else localStorage.removeItem(PROFILE_NAME_KEY); }
    catch(e) { notice('资料未保存：'+(e.message||'本机存储不可用'),'error'); return; }
    const button=$('#avProfileButton'); if(button)button.innerHTML=profileMark(17);
    notice(value?'本机显示名称已保存。':'显示名称已清空。','success');
    renderProfile();
  }
  async function saveProfileAvatar(file) {
    if(!/^image\/(?:png|jpeg|webp)$/i.test(file.type)||file.size>5*1024*1024){notice('头像仅支持不超过 5MB 的 PNG / JPEG / WebP 图片。','warning');return;}
    const url=URL.createObjectURL(file), image=new Image();
    image.onload=()=>{
      try {
        const scale=Math.min(1,256/Math.max(image.width,image.height)),canvas=document.createElement('canvas');
        canvas.width=Math.max(1,Math.round(image.width*scale));canvas.height=Math.max(1,Math.round(image.height*scale));
        const context=canvas.getContext('2d');if(!context)throw Error('无法处理图片');
        context.fillStyle='#ffffff';context.fillRect(0,0,canvas.width,canvas.height);context.drawImage(image,0,0,canvas.width,canvas.height);
        const data=canvas.toDataURL('image/jpeg',0.82);if(data.length>500000)throw Error('压缩后的头像仍然过大');
        localStorage.setItem(PROFILE_AVATAR_KEY,data);const button=$('#avProfileButton');if(button)button.innerHTML=profileMark(17);
        notice('头像已保存到本机。','success');renderProfile();
      } catch(error) { notice('头像保存失败：'+(error.message||'本机存储不可用'),'error'); }
      finally { URL.revokeObjectURL(url); }
    };
    image.onerror=()=>{URL.revokeObjectURL(url);notice('无法读取这张图片，请换一张。','warning');};
    image.src=url;
  }
  function removeProfileAvatar() {
    try { localStorage.removeItem(PROFILE_AVATAR_KEY); }
    catch(error) { notice('无法移除本机头像：'+(error.message||'存储不可用'),'error');return; }
    const button=$('#avProfileButton');if(button)button.innerHTML=profileMark(17);
    notice('已移除本机头像。','success');renderProfile();
  }
  function renderUsage() {
    const refresh=typeof api.getUsageStats==='function'
      ? `<button class="av-ghost av-usage-refresh" data-action="refresh-usage">${icon('refresh',15)} 刷新</button>` : '';
    $('#avMain').innerHTML=`<div class="av-page av-usage-page"><header class="av-page-head"><div><h1>用量统计</h1><p>任务与 Token 使用情况来自本机记录，不代表服务商剩余额度。</p></div><div class="av-usage-head-actions">${refresh}<button class="av-icon" data-action="cancel-profile" aria-label="返回工作区" title="返回工作区">${icon('close')}</button></div></header><div id="avUsageContent" class="av-usage-content" aria-live="polite"></div></div>`;
    renderUsageContent();
  }
  function renderUsageContent() {
    const host=$('#avUsageContent');if(!host)return;
    const data=state.usage;
    const refresh=$('.av-usage-refresh');
    if(refresh)refresh.disabled=!data||data.status==='loading';
    if(!data||data.status==='loading') { host.innerHTML=stateMessage('loading','正在读取本机用量记录…');return; }
    if(data.status!=='ready') {host.innerHTML=stateMessage(data.status==='error'?'error':'usage',data.title,data.message);return;}
    const totals=data.totals, week=data.week, days=Object.keys(data.daily).filter(day=>data.daily[day].input+data.daily[day].output+data.daily[day].tasks>0).length;
    const terminal=data.tasks.filter(task=>['completed','failed','interrupted','cancelled'].includes(task.statusKey)), done=terminal.filter(task=>task.statusKey==='completed').length;
    const completion=terminal.length?Math.round(done/terminal.length*100)+'%':'—';
    const cards=[
      ['累计任务',String(totals.tasks),'近 7 天新增 '+week.tasks+' 个'],
      ['累计 Token',formatUsageTokens(totals.input+totals.output),'输入 '+formatUsageTokens(totals.input)+' · 输出 '+formatUsageTokens(totals.output)],
      ['近 7 天 Token',formatUsageTokens(week.input+week.output),'输入 '+formatUsageTokens(week.input)+' · 输出 '+formatUsageTokens(week.output)],
      ['任务完成率',completion,terminal.length?`已完成 ${done} / 已结束 ${terminal.length}`:'暂无已结束任务',
        terminal.length?`<meter aria-label="已结束任务中的完成比例" min="0" max="${terminal.length}" value="${done}">${completion}</meter>`:'']
    ];
    const max=Math.max(1,...week.rows.map(row=>row.input+row.output));
    const bars=week.rows.map((row,index)=>{
      const total=row.input+row.output, height=total?Math.max(4,total/max*100):0, inPart=total?row.input/total*100:0, outPart=total?row.output/total*100:0;
      const day=row.date.slice(5).replace('-','/');
      return `<div class="av-usage-column" style="--bar-order:${index}" tabindex="0" role="img" aria-label="${day} · 输入 ${formatUsageTokens(row.input)} · 输出 ${formatUsageTokens(row.output)}"><div class="av-usage-bar-area"><div class="av-usage-stack" style="height:${height}%"><i class="av-usage-input" style="height:${inPart}%"></i><i class="av-usage-output" style="height:${outPart}%"></i></div></div><span>${day}</span></div>`;
    }).join('');
    host.innerHTML=`<div class="av-usage-metrics">${cards.map(([label,value,sub,meter=''])=>`<article class="av-usage-metric"><span class="av-usage-metric-label">${label}</span><strong>${value}</strong><small>${sub}</small>${meter}</article>`).join('')}</div><section class="av-usage-chart-card"><header><div><h2>近 7 天用量</h2><p>${days} 天有本机记录</p></div><div class="av-usage-legend"><button type="button" aria-pressed="true" data-key="input"><i class="av-usage-input"></i>输入</button><button type="button" aria-pressed="true" data-key="output"><i class="av-usage-output"></i>输出</button></div></header><div class="av-usage-chart">${bars}</div></section><p class="av-usage-footnote">仅汇总 Averis 本机记录的输入 / 输出 Token 与任务状态；不代表模型服务商配额、余额或账单。</p>`;
    const chart=host.querySelector('.av-usage-chart'),subtitle=host.querySelector('.av-usage-chart-card header p'),summary=subtitle.textContent;
    window.AverisControls.legend(host.querySelector('.av-usage-legend'),(key,visible)=>{
      for(const part of chart.querySelectorAll('.av-usage-'+key))part.hidden=!visible;
    });
    for(const bar of chart.children){
      bar.onpointerenter=bar.onfocus=()=>{subtitle.textContent=bar.ariaLabel;};
      bar.onpointerleave=bar.onblur=()=>{subtitle.textContent=summary;};
    }
  }
  async function loadUsageStats() {
    const generation=++state.usageGeneration;
    state.usage={status:'loading'};renderUsageContent();
    const finish=value=>{if(generation!==state.usageGeneration||state.view!=='usage')return;state.usage=value;renderUsageContent();};
    if(typeof api.getUsageStats!=='function') { finish({status:'unavailable',title:'请在桌面版查看用量',message:'在运行任务的电脑上打开 Averis 桌面版，选择左下角的“用量统计”。'});return; }
    try {
      const result=await api.getUsageStats();
      if(!result||result.success!==true) throw Error(result?.error||'读取用量失败');
      const totals=result.totals, trend=result.trend, daily=result.daily, tasks=result.tasks;
      const validCount=n=>Number.isSafeInteger(n)&&n>=0;
      const validDate=s=>{if(typeof s!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(s))return false;const t=Date.parse(s+'T00:00:00Z');return Number.isFinite(t)&&new Date(t).toISOString().slice(0,10)===s;};
      const validTotals=totals&&validCount(totals.input)&&validCount(totals.output)&&validCount(totals.tasks)&&validCount(totals.input+totals.output);
      const validTrend=Array.isArray(trend)&&trend.length===7&&trend.every((row,index)=>row&&validDate(row.date)&&validCount(row.input)&&validCount(row.output)&&validCount(row.input+row.output)&&(index===0||Date.parse(row.date+'T00:00:00Z')-Date.parse(trend[index-1].date+'T00:00:00Z')===86400000));
      const validDaily=daily&&typeof daily==='object'&&!Array.isArray(daily)&&Object.entries(daily).every(([date,row])=>validDate(date)&&row&&validCount(row.input)&&validCount(row.output)&&validCount(row.tasks));
      const validTasks=Array.isArray(tasks)&&tasks.every(task=>task&&typeof task.status==='string');
      if(!validTotals||!validTrend||!validDaily||!validTasks) throw Error('用量记录格式不完整');
      const taskKey=task=>{let key=String(task.key||task.status).toLowerCase();if(key==='success'||key==='succeeded')key='completed';if(key==='error')key='failed';if(key==='stale')key='interrupted';if(key==='canceled'||key==='stopped')key='cancelled';return key;};
      const cleanTasks=tasks.map(task=>({statusKey:taskKey(task)}));
      const week={rows:trend,input:trend.reduce((sum,row)=>sum+row.input,0),output:trend.reduce((sum,row)=>sum+row.output,0),tasks:trend.reduce((sum,row)=>sum+(daily[row.date]?.tasks||0),0)};
      if(![totals.input,totals.output,totals.tasks,week.input,week.output,week.tasks].every(validCount)) throw Error('用量统计超出安全范围');
      finish({status:'ready',totals,week,daily,tasks:cleanTasks});
    } catch(error) { finish({status:'error',title:'无法读取用量记录',message:error.message||'本机用量暂不可用。'}); }
  }

  function configFields(math,existingPath) {
    const modelOptions=[math.model,...(window.AverisApp?.modelProviders?.()||[]).flatMap(provider=>(provider.models||[]).map(model=>model.id))].filter(Boolean).filter((value,index,list)=>list.indexOf(value)===index);
    return `<div class="av-config-grid">
      <label><span>论文模板</span><select name="paperTemplate">${choiceList(mathTemplateOptions(math.paperTemplate).map(x=>[x,x]),math.paperTemplate)}</select></label>
      <label><span>参赛组别</span><select name="group">${choiceList([['本科组','本科组'],['研究生组','研究生组']],math.group)}</select></label>
      <label><span>论文语言</span><select name="lang">${choiceList([['中文','中文'],['English','English']],math.lang)}</select></label>
      <label><span>队伍号</span><input name="team" maxlength="24" value="${escapeHtml(math.team)}" placeholder="选填"></label>
      <label class="av-config-wide"><span>求解模型 ID</span><input list="avModels" name="model" value="${escapeHtml(math.model)}" placeholder="跟随当前模型连接"><datalist id="avModels">${choiceList(modelOptions.map(x=>[x,x]))}</datalist></label>
      ${existingPath?'<label class="av-config-wide"><span>项目输出目录（创建时确定）</span><input readonly value="'+escapeHtml(existingPath)+'"></label>':`<label class="av-config-wide"><span>输出目录</span><div class="av-inline-field"><input name="outDir" value="${escapeHtml(math.outDir)}" placeholder="使用默认工作目录">${api.openFolderDialog?'<button type="button" class="av-ghost" data-action="pick-output-dir">选择…</button>':''}</div></label>`}
    </div><div class="av-switches">
      <label><span>求解环境自检<small>启动前检查本机运行环境</small></span><input role="switch" type="checkbox" name="envCheck" ${math.envCheck?'checked':''}></label>
      <label><span>自动打开输出目录<small>任务完成后查看生成的文件</small></span><input role="switch" type="checkbox" name="autoOpen" ${math.autoOpen?'checked':''}></label>
    </div>`;
  }

  function sourceFields(source) {
    return `<div class="av-row"><label><input type="radio" name="source" value="agent" ${source!=='local'?'checked':''}> 允许联网检索</label>
      <label><input type="radio" name="source" value="local" ${source==='local'?'checked':''}> 仅使用项目资料</label></div>
      <small>两种方式运行时都会向所选模型发送任务材料。仅使用项目资料会关闭外网检索。</small>`;
  }

  function projectSettings() {
    const project=state.active;
    if (!project || state.busy) return notice('请在任务空闲时打开项目参数。','warning');
    const math=projectTypeOf(project)==='math',dialog=$('#avDialog');
    dialog.innerHTML=`<form method="dialog"><h2 id="avDialogTitle">求解配置 · ${escapeHtml(project.name)}</h2>
      ${math?configFields(draftMathConfig(project),desktop?project.path:null):'<p>市场调查使用正大杯模板，按团队确认阶段推进。</p>'}
      ${desktop&&state.snapshot?.paperTemplate?'<button class="av-text-btn" type="button" data-template-update>检查当前模板更新</button>':''}
      ${sourceFields(state.source)}
    <p role="alert"></p><footer><button value="save" class="av-primary">保存项目参数</button><button value="cancel" class="av-ghost" formnovalidate>取消</button></footer></form>`;
    const form=dialog.querySelector('form');
    const upgrade=form.querySelector('[data-template-update]');
    if(upgrade)upgrade.onclick=async()=>{
      const args={path:project.path,paperTemplate:state.snapshot.paperTemplate};
      upgrade.disabled=true;
      const hint=form.querySelector('[role="alert"]');
      try{
        const info=await api.averisWorkbench('projectTemplate',{...args,preview:true});
        if(!info?.success)throw Error(info?.error||'检查模板失败');
        if(!dialog.contains(form)||!dialog.open||!pathsEqual(state.active?.path,project.path))return;
        if(info.previousVersion===info.currentVersion){hint.textContent='当前模板已是随应用提供的版本。';return;}
        if(!window.confirm(`${args.paperTemplate} 模板 ${info.previousVersion} → ${info.currentVersion}\n主稿章节引用 ${info.oldChapters} → ${info.newChapters}。\n请先保存并关闭论文。原稿将移入“资料备份”，新稿需要手动合并已有内容。题目、数据与求解文件保留。现在升级？`))return;
        const result=await api.averisWorkbench('projectTemplate',{...args,upgrade:true});
        if(!result?.success)throw Error(result?.error||'升级模板失败');
        if(result.backup)notice('模板已升级，原稿已保存到 '+result.backup,'success');
        if(dialog.contains(form))dialog.close();
        await loadRunState();
      }catch(error){hint.textContent=error.message;}
      finally{upgrade.disabled=false;}
    };
    const pick=form.querySelector('[data-action="pick-output-dir"]');
    if(pick)pick.onclick=async()=>{
      try {
        const r=await api.openFolderDialog({title:'选择论文生成目录'});
        const path=Array.isArray(r)?r[0]:r?.filePath||r?.path;
        if(path)form.elements.outDir.value=path;
      }catch(err){form.querySelector('[role="alert"]').textContent=err.message;}
    };
    form.onsubmit=async e=>{
      if(e.submitter?.value!=='save')return;
      e.preventDefault();
      const data=Object.fromEntries(new FormData(form));
      const patch=math?{...data,model:data.model.trim(),team:data.team.trim(),envCheck:!!data.envCheck,autoOpen:!!data.autoOpen}:data;
      if(math&&desktop&&patch.paperTemplate!==project.paperTemplate){
        if(patch.paperTemplate==='自动识别')patch.paperTemplate=project.paperTemplate;
        else{
          if(!window.confirm('请先保存并关闭当前论文。将原论文移到“资料备份”，按所选模板创建新稿。题目、数据与求解文件保留。继续切换？'))return;
          e.submitter.disabled=true;
          try{
            const result=await api.averisWorkbench('projectTemplate',{path:project.path,paperTemplate:patch.paperTemplate});
            if(!result?.success)throw Error(result?.error||'切换模板失败');
            if(result.backup)notice('原稿已保存到 '+result.backup,'info');
          }catch(error){form.querySelector('[role="alert"]').textContent=error.message;return;}
          finally{e.submitter.disabled=false;}
        }
      }
      if(!updateMeta(project,patch,form))return;
      state.source=data.source;
      if(math)state.projectPreferences={lang:data.lang,team:patch.team,group:data.group};
      e.submitter.disabled=true;
      e.submitter.innerHTML='<span class="av-loading" role="status">正在同步…</span>';
      const synced=await persistProjectPreferences(project.path,project);
      if(!dialog.contains(form))return;
      dialog.close();
      if(state.view==='home')renderHome();
      renderProjects();
      if(synced)notice('项目参数已保存在本机，下次启动时使用。','success');
      else notice('参数已保存在此设备，项目偏好同步失败。下次启动会重试。','warning');
    };
    showDialog(dialog);
  }

  function renderNew() {
    const d=state.draft, survey=projectTypeOf(d)==='survey';
    const old=$('.av-new-page'),scroll=old?.scrollTop||0,advanced=old?.querySelector('details')?.open;
    const previous=motion.tabRect($('.av-type-options'));
    const files=d.files.map((f,i)=>`<div class="av-queued"><select aria-label="文件用途 ${escapeHtml(f.name)}" data-file-kind="${i}">${choiceList([['problem','题目'],['data','附件']],f.kind)}</select>
      <span>${escapeHtml(f.name)}</span><small>${escapeHtml(f.name.split('.').pop().toUpperCase())} · ${f.size==null?'大小待导入后读取':window.AverisInspector.size(f.size)} · ${desktop?'待导入':browserFiles.has(f.path)?'本次可读':'请移除后重选'}</small>
      <button class="av-icon" data-action="remove-file" data-index="${i}" aria-label="移除 ${escapeHtml(f.name)}">${icon('close',15)}</button></div>`).join('');
    $('#avMain').innerHTML=`<div class="av-page av-new-page">
      <header class="av-page-head"><div><h1>新建项目</h1><p>${desktop?'只填项目名称即可保存，之后可以继续补充。':'文字草稿保存在此浏览器。文件只在本次会话中可读。'}</p></div><button class="av-icon" data-action="cancel-new" aria-label="返回工作台">${icon('close')}</button></header>
      <div class="av-form" ${state.working?'inert':''}>
        <div class="av-type-options" role="radiogroup" aria-label="项目类型">
          <label class="av-type-option ${survey?'':'selected'}"><input type="radio" name="projectType" value="math" ${survey?'':'checked'}><span><strong>数学建模</strong><small>赛题、数据、求解与论文</small></span></label>
          <label class="av-type-option ${survey?'selected':''}"><input type="radio" name="projectType" value="survey" ${survey?'checked':''}><span><strong>正大杯 / 市场调查</strong><small>问卷、调研数据与团队审核</small></span></label>
        </div>
        <label class="av-field"><b>项目名称 <small>必填</small><span role="alert" id="avFieldError"></span></b><input name="title" required maxlength="100" placeholder="例如，${survey?'校园低碳消费调查':'城市交通流量预测'}" value="${escapeHtml(d.title)}"></label>
        <label class="av-field"><b>${survey?'调研目标':'赛题与要求'} <small>运行前输入文字或添加题目文件</small></b>
          <textarea name="material" rows="3" placeholder="${survey?'描述调查对象、范围和规则':'粘贴题目，或写下需要解决的问题'}">${escapeHtml(d.material)}</textarea></label>
        <div class="av-drop-row">${dropButtons(survey,'attach')}</div>${files}
        <label class="av-field"><b>期望成果 <small>选填</small></b><textarea name="goal" rows="2" placeholder="${survey?'调查报告、问卷分析和结论':'例如，先完成第一问，给出模型假设与验证方法'}">${escapeHtml(d.goal)}</textarea></label>
        <details ${advanced?'open':''}><summary>高级设置 · ${survey?'阶段审核和资料来源':'模型、模板与运行方式'}</summary>
        ${survey?'<p>按选题、设计、回收、分析、报告、交付六个阶段审核实际材料，确认时记录文件指纹。</p>':configFields(draftMathConfig(d))}
        ${sourceFields(d.source)}
        <div class="av-row"><label><input type="radio" name="initialMode" value="solve" ${d.initialMode!=='discussion'?'checked':''}> 执行任务</label>
          <label><input type="radio" name="initialMode" value="discussion" ${d.initialMode==='discussion'?'checked':''}> 只读讨论，不修改文件</label></div></details>
      </div></div>
      <footer class="av-form-foot av-save-bar">
        <div><span id="avDraftStatus" role="status" class="${state.working?'av-loading':''}">${state.working?'正在保存项目并导入资料…':desktop?'保存项目不会启动求解':'求解需要 Windows 桌面版'}</span></div>
        <div><button class="av-text-btn" data-action="save-local">保存草稿</button>
          <button class="av-primary" data-action="save-draft">${desktop?'保存项目':'保存到工作台'}</button>
          ${desktop?`<button class="av-ghost" data-action="start" ${state.busy?'disabled':''}>检查并运行</button>`:''}</div>
      </footer>`;
    $('.av-new-page').scrollTop=scroll;
    motion.tabs(previous,$('.av-type-options'));
  }

  function dropButtons(survey,action) {
    return [['problem',survey?'调查材料':'题目文件'],['data',survey?'问卷与数据':'数据与附件']].map(([kind,label])=>
      `<button class="av-drop" data-dropzone="${kind}" data-kind="${kind}" data-action="${action}">${icon('upload',16)}<span>添加${label} <small>或拖入此处</small></span></button>`).join('');
  }
  function statusInfo() {
    const r=state.run||{};
    if(state.readError)return {label:'读取失败',cls:'error'};
    if(state.awaitingRunSnapshot)return {label:'读取中',cls:'neutral'};
    if(r.status==='starting')return {label:'等待启动确认',cls:'neutral'};
    if(r.status==='running')return {label:'运行中',cls:'running'};
    if(['cancelled','canceled'].includes(r.status))return {label:'已取消',cls:'neutral'};
    if(r.completionStatus==='DISCUSSION_COMPLETE')return {label:'讨论结束',cls:'success'};
    if(r.completionStatus==='TEAM_REVIEW_PENDING' || r.status==='waiting_user')return {label:'待团队确认',cls:'warning'};
    if(r.status==='waiting_material')return {label:'待补充材料',cls:'warning'};
    if(r.status==='interrupted')return {label:'运行中断',cls:'warning'};
    if(r.status==='stopped')return {label:'已停止',cls:'neutral'};
    if(['error','failed'].includes(r.status) || r.completionStatus==='INCOMPLETE')return {label:'需要处理',cls:'error'};
    if(['finished','done','completed'].includes(r.status))return {label:'执行结束·待核查',cls:'warning'};
    return {label:desktop?'尚未启动':'浏览器草稿',cls:'neutral'};
  }
  function sendLabel() {
    return ({solve:'检查并求解',resume:'继续求解',modify:'修改成果',discussion:'只读讨论'})[state.taskMode];
  }
  function renderComposer() {
    const blocked=(state.run?.completionStatus==='TEAM_REVIEW_PENDING'||state.run?.status==='waiting_user')&&!state.teamReviewCleared;
    const disabled=!desktop||blocked||state.awaitingRunSnapshot||state.readError||state.attachBusy;
    const modes=state.run&&state.run.status!=='starting'?[['resume','继续求解'],['modify','修改成果']]:[['solve','执行任务']];
    modes.push(['discussion','只读讨论']);
    const hint= !desktop?'仅编辑草稿，求解需桌面端':blocked?'先确认团队材料':state.tab==='conversation'?'Enter 发送 · Shift+Enter 换行':'Ctrl+Enter 提交';
    return `<div class="av-composer-wrap"><div class="av-composer">
      <label for="avInput" class="av-row"><strong>${state.run?'下一步任务':'任务说明'}</strong><small>${state.source==='local'?'仅项目资料':'允许联网检索'} · ${hint}</small></label>
      <textarea id="avInput" rows="3" placeholder="${state.run?'继续分析或提出修改要求…':'写下要解决的问题，或在资料中添加赛题…'}"></textarea>
      <div class="av-composer-footer"><div class="av-composer-tools">
        <button class="av-attach-tool" data-tab="materials">${icon('add',15)}资料</button>
        <select name="taskMode" aria-label="任务模式" ${state.busy||blocked?'disabled':''}>${choiceList(modes,state.taskMode)}</select></div>
        ${!desktop?'<button class="av-primary" data-action="save-brief">保存说明</button>':state.busy?`<button class="av-stop" data-action="stop" ${state.stopPending||!api.abortTask?'disabled':''} ${api.abortTask?'':'title="此桌面版本不支持停止任务"'}>${icon('stop',15)}${state.stopPending?'正在停止…':'停止'}</button>`:`<button class="av-primary" data-action="send" ${disabled?'disabled':''}>${sendLabel()}</button>`}
      </div></div></div>`;
  }

  function togglePanel(force) {
    if(force!==false&&state.view!=='home')return;
    state.panel=typeof force==='boolean'?force:!state.panel;
    const host=$('#avInspector'), restore=host.contains(document.activeElement)||document.activeElement.matches('.av-inspector-resizer');
    host.hidden=!state.panel;
    $('.av-results-open')?.setAttribute('aria-expanded',String(state.panel));
    if(state.panel) {
      renderPanel();
    } else if(state.inspectorHandle?.dispose){
      state.inspectorHandle.dispose();state.inspectorHandle=null;
      if(restore)$('.av-results-open')?.focus({preventScroll:true});
    }
  }
  function renderPanel() {
    const host=$('#avInspector');
    if (!state.active) return;
    if(window.AverisInspector?.mount) {
      state.inspectorHandle?.dispose?.();
      state.inspectorHandle=mountFiles(host,false);
      return;
    }
    host.innerHTML=`<header><h2>成果与项目文件</h2><button class="av-icon" data-action="close-panel">${icon('close')}</button></header><div class="av-panel-empty">${icon('folder',30)}<p>检查器模块尚不可用。可以在经典编辑器中打开项目。</p><button class="av-ghost" data-action="editor">打开编辑器</button></div>`;
  }

  function renameFile(name,save,physical=false) {
    const dialog=$('#avDialog');
    dialog.innerHTML=`<form method="dialog"><h2 id="avDialogTitle">${physical?'更改磁盘文件名':'更改文件显示名'}</h2>
      <label>${physical?'新文件名（保留扩展名）':'本机显示名称'}<input name="alias" maxlength="100" value="${escapeHtml(name)}" autofocus></label>
      <p>${physical?'请先保存编辑中的文件。将同步更新项目内的文本路径引用，完成后请核对。':'文件路径保持不变，留空恢复原名。'}</p>
      <p role="alert"></p><footer><button value="save" class="av-primary">保存名称</button><button value="cancel" class="av-ghost">取消</button></footer></form>`;
    dialog.querySelector('form').onsubmit=e=>{
      if(e.submitter?.value==='save'&&save(e.target.elements.alias.value.trim(),e.target)===false)e.preventDefault();
    };
    showDialog(dialog);
  }

  function mountFiles(host,inline) {
    const project=state.active,tab=inline?state.tab:state.inspectorTab;
    const key=project.path+(inline?'|main':'|panel');
    if(!state.fileViews.has(key))state.fileViews.set(key,{});
    return window.AverisInspector.mount(host,{
      panels:state.fileViews.get(key),changeTab:value=>{state.inspectorTab=value;},
      api:fileApi,desktop,inline,project,snapshot:state.snapshot,tab,busy:state.busy,
      close:()=>togglePanel(false),refresh:()=>loadRunState(),
      reference:relative=>{
        togglePanel(false);state.tab='conversation';renderHome();
        const input=$('#avInput');
        input.value=(input.value?input.value+'\n\n':'')+'请检查项目文件：'+relative+'\n';
        input.dispatchEvent(new Event('input',{bubbles:true}));input.focus();
      },
      renameFile,update:(patch,form)=>{
        if(!updateMeta(project,patch,form))return false;
        (inline?state.inspectorHandle:state.inlineInspector)?.refresh(state.snapshot);
        return true;
      },stateMessage,loading:state.awaitingRunSnapshot,readError:state.readError,
      confirmed:()=>{state.teamReviewCleared=true;},notice,esc:escapeHtml,icon
    });
  }

  function renderSettings() {
    if (state.settingsDispose) return;
    if(window.AverisSettings?.mount) {
      state.settingsDispose=window.AverisSettings.mount($('#avMain'),{
        api,connection:state.connection,firstRun:!state.connection?.hasKey,section:state.settingsSection,appearance:state.appearance,onAppearanceChange:(value)=>{state.appearance=value;state.theme=document.body.dataset.theme||'light';api.setTitleBarTheme?.(state.theme);},
        project:state.active, desktop, onSaved:connection=>{
          state.connection=connection;$('#avModel span').textContent=connection?.apiModel||'设置模型';
          queueMicrotask(()=>{if(state.view==='settings'){state.view=state.beforeSettings||'dashboard';render();}});
        },
        configure:projectSettings, defaults:()=>window.AverisApp?.openSolveConfig?.(),
        back:()=>{state.view=state.beforeSettings||'dashboard';render();},notice,esc:escapeHtml,icon
      });
    } else $('#avMain').innerHTML='<div class="av-page"><h1>连接模型</h1><p>当前版本缺少连接向导模块，请重启 Averis 后重试。</p><button class="av-ghost" data-action="cancel-profile">返回工作区</button></div>';
  }
  function detachEditorSurface() {
    const editor = document.getElementById('view-editor');
    if (!editor || !document.body?.appendChild) return;
    if (editor.closest?.('.app-shell')) document.body.appendChild(editor);
    editor.classList.add('av-editor-surface', 'active');
    editor.hidden = false;
    editor.setAttribute('aria-hidden', 'false');
    $('#avTitleProject').textContent=state.active?.name||'论文编辑';
    $('.av-body').inert = true;
    $('.av-titlebar').inert = true;
    motion.tabs(null,editor.querySelector('.ed-side-tabs'),editor.querySelector('[role=tabpanel]:not([hidden])'));
    motion.enter(editor);
  }
  function openClassicEditor(event){
    const project=state.active,bridge=window.AverisApp;
    if(state.busy || projectStatusKey(project?.status)==='running')return notice('任务正在执行，请等待结束后再编辑论文。','warning');
    state.beforeEditor=state.view;
    if(!desktop) {
      const files=(project&&state.snapshot?.files||[]).map(f=>({rel:f.relative,path:project.path+'/'+f.relative}));
      if(bridge.openBrowserPaper(project,{files,read:fileApi.readFileContent}))detachEditorSurface();
      return;
    }
    if(project?.path&&typeof bridge?.openProjectInEditor==='function'){
      const target=event?.target?.closest?.('[data-pdf-file]');
      const opened=bridge.openProjectInEditor({title:project.name,name:project.name,path:project.path,pdfFile:target?.dataset?.pdfFile||''});
      if(opened===false)return;
      detachEditorSurface();
      return;
    }
    notice('请先从工作台打开一个项目，再编辑论文。','warning');
  }
  function notice(message,tone='info'){
    let host=document.querySelector('.av-notices');
    if(!host){host=document.createElement('div');host.className='av-notices';document.body.appendChild(host);}
    const items=Array.from(host.querySelectorAll('.av-notice:not(.leaving)'));
    const duplicate=items.find(item=>item.classList.contains(tone)&&item.querySelector('span').textContent===message);
    if(duplicate)return duplicate.resume();
    if(items.length>=3){
      const oldest=items.find(item=>!item.classList.contains('error'));
      if(!oldest&&tone!=='error')return;
      (oldest||items[0]).remove();
    }
    const item=document.createElement('div');
    item.className='av-notice '+tone;
    item.innerHTML=`${icon(tone,18)}<span role="${tone==='error'?'alert':'status'}">${escapeHtml(message)}</span>
      <button class="av-icon" type="button" aria-label="关闭提示">${icon('close',15)}</button>`;
    let timer;
    const pause=()=>clearTimeout(timer);
    const dismiss=()=>{
      pause();
      item.classList.add('leaving');
      const fade=item.getAnimations().find(a=>a.transitionProperty==='opacity');
      if(fade)fade.finished.then(()=>item.remove(),()=>item.remove());
      else item.remove();
    };
    item.resume=()=>{
      pause();
      if(item.isConnected&&!item.matches(':hover,:focus-within,.leaving'))timer=setTimeout(dismiss,({success:3200,warning:6500,error:9000})[tone]||4200);
    };
    item.onpointerenter=pause;
    item.onpointerleave=item.resume;
    const close=item.querySelector('button');
    close.onclick=dismiss;close.onfocus=pause;close.onblur=item.resume;
    host.appendChild(item);
    motion.enter(item,'translateY(6px)',175);
    item.resume();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => queueMicrotask(mount), { once: true });
  else queueMicrotask(mount);
  function renderHome() {
    if(state.view!=='home'||!state.active)return;
    if(!$('.av-titlebar').inert)$('#avTitleProject').textContent=[projectTypeOf(state.active)==='survey'?'市场调查':'数学建模',
      state.active.paperTemplate||state.active.template].filter(Boolean).join('  /  ');
    const main=$('#avMain'), input=$('#avInput');
    const hadFocus=!!input&&document.activeElement===input;
    const same=main.dataset.path===state.active.path&&main.dataset.viewTab===state.tab;
    const oldNav=$('.av-project-tabs'), navScroll=oldNav?.scrollLeft||0;
    const tabFocused=oldNav?.contains(document.activeElement);
    const previous=!same && main.dataset.path===state.active.path ? motion.tabRect(oldNav) : null;
    const stages=$('.av-stages'), stepScroll=stages?.scrollLeft||0;
    const step=same && state.stage && stages?.querySelector('[aria-pressed=true]')?.dataset.stage!==state.stage ? motion.tabRect(stages) : null;
    if(main.dataset.path!==state.active.path)state.overview=null;
    else if($('#avLogs'))state.overview={scroll:$('.av-tab-content').scrollTop,logsOpen:$('#avLogs').open,historyOpen:$('.av-history').open,anchor:logAnchor()};
    const {logsOpen,historyOpen,anchor}=state.overview||{};
    const scroll=state.tab==='overview'?state.overview?.scroll:same?$('.av-content')?.scrollTop:0;
    const focused=same?document.activeElement?.id:'';
    const status=statusInfo(), stage=state.events.filter(e=>e.type==='phase'||e.type==='stage').at(-1);
    const tabs=[['overview','求解工作台'],['materials','题目与资料'],['conversation','对话'],['results','成果分析'],['versions','版本']];
    const files=['materials','results','versions'].includes(state.tab);
    const nav=tabs.map(([value,label])=>`<button data-tab="${value}" class="${state.tab===value?'active':''}" aria-current="${state.tab===value?'page':'false'}">${label}</button>`).join('');
    state.inlineInspector?.dispose();state.inlineInspector=null;
    main.dataset.path=state.active.path;main.dataset.viewTab=state.tab;
    main.innerHTML=`<header class="av-chat-head"><div><h1 title="${escapeHtml(state.active.name)}">${escapeHtml(state.active.name)}</h1>
      <span class="av-status ${status.cls}" role="status">${state.awaitingRunSnapshot?'<span class="av-loading"></span>':'<i></i>'}${status.label}</span></div>
      <div class="av-project-actions" role="toolbar" aria-label="项目工具">
        ${desktop?`<button class="av-ghost" data-action="open-folder">${icon('folder',16)}工作目录</button>`:''}
        <button class="av-ghost" data-action="editor" title="${state.busy?'等待本轮任务结束后编辑论文':'打开论文编辑器'}" ${state.busy?'disabled':''}>${icon('file',16)}论文编辑</button>
        <button class="av-ghost av-results-open" data-action="panel" aria-controls="avInspector" aria-expanded="${state.panel}" title="切换文件检查器 Ctrl+J">${icon('panel',16)}检查器</button>
      </div></header>
      <div id="avProjectTabs" class="av-tabs av-project-tabs" role="tablist" aria-label="项目页面">${nav}</div>
      ${state.readError?`<div role="alert" class="av-draft-strip">读取失败 · ${escapeHtml(state.readError)} <button class="av-ghost" data-action="reload-project">重试</button></div>`:''}
      ${files?`<div id="avFilesMain"></div>`:state.tab==='conversation'?`<div class="av-content">${renderConversation(status,stage)}</div>${renderComposer()}`:`<div class="av-tab-content">${renderTab()}</div>`}`;
    if(files)state.inlineInspector=mountFiles($('#avFilesMain'),true);
    const navBar=$('.av-project-tabs');
    navBar.scrollLeft=navScroll;
    motion.tabs(previous,navBar,main.querySelector('.av-content,.av-tab-content,#avFilesMain'));
    if(tabFocused)navBar.querySelector('.active').focus({preventScroll:true});
    const steps=$('.av-stages');
    if(steps){steps.scrollLeft=stepScroll;motion.tabs(step,steps);}
    if(!files)renderWaitBanner();
    if($('#avLogs')) {
      $('#avLogs').open=logsOpen!==false;
      $('.av-history').open=!!historyOpen;
      renderLog(anchor);
    }
    const nextContent=main.querySelector('.av-content,.av-tab-content');
    if(nextContent)nextContent.scrollTop=scroll||0;
    const nextInput=$('#avInput');
    if(nextInput){
      nextInput.value=state.inputs.get(state.active.path)??(state.run?'':state.active.brief||'');
      if(hadFocus && same){nextInput.focus({preventScroll:true}); nextInput.setSelectionRange(input.selectionStart,input.selectionEnd);}
      else if(focused==='avLogQuery')$('#avLogQuery')?.focus({preventScroll:true});
    }
    resizeComposerInput(nextInput);
  }

  function renderConversationOnly() {
    if(state.view!=='home'||state.tab!=='conversation')return;
    const host=$('#avMain .av-content');if(!host)return;
    const scrollTop=host.scrollTop,status=statusInfo(),stage=state.events.filter(event=>event.type==='phase'||event.type==='stage').at(-1);
    host.innerHTML=renderConversation(status,stage);renderWaitBanner();host.scrollTop=scrollTop;
  }

  function renderWaitBanner() {
    const host=$('#avMain .av-content, #avMain .av-tab-content')||$('#avMain');
    host.querySelector('.av-wait-banner')?.remove();
    if (state.run?.status === 'waiting_material') {
      const items = (state.run.missingItems || []).map(item => `<li>${escapeHtml(typeof item === 'string' ? item : [item.item, item.reason, item.howToObtain].filter(Boolean).join('：'))}</li>`).join('');
      host.insertAdjacentHTML('afterbegin', `<div class="av-wait-banner"><section class="av-pending"><div><strong>等待补充材料</strong><p>求解已暂停，已完成成果保留。补齐材料后可从原求解会话继续。</p>${items ? `<ul class="av-missing-items">${items}</ul>` : ''}<div class="av-pending-actions"><button class="av-ghost" data-action="attach-active">${icon('upload',14)} 添加资料</button><button class="av-primary" data-action="continue-run">确认并继续</button></div></div></section></div>`);
    } else if (state.pendingTaskDurable && !state.busy && state.pendingTaskDurable.projectPath && pathsEqual(state.pendingTaskDurable.projectPath,state.active?.path) && state.pendingTaskDurable.clientRunId!==state.run?.runId && !state.preflight) {
      host.insertAdjacentHTML('afterbegin', `<div class="av-wait-banner"><section class="av-pending"><div><strong>有一轮尚未启动的任务审核</strong><p>任务说明已保存在本机。继续前会重新检查连接、附件和运行环境，不会自动重放上次模型请求。</p><div class="av-pending-actions"><button class="av-ghost" data-action="cancel-preflight">取消任务草稿</button><button class="av-primary" data-action="resume-pending-task">继续审核并运行</button></div></div></section></div>`);
    } else if (state.run?.status === 'waiting_user' || state.run?.completionStatus === 'TEAM_REVIEW_PENDING') {
      const confirmed = state.teamReviewCleared;
      host.insertAdjacentHTML('afterbegin', `<div class="av-wait-banner"><section class="av-pending"><div><strong>${confirmed ? '阶段材料已确认' : '等待团队确认'}</strong><p>${confirmed ? '团队确认已记录；可以继续当前求解。' : '请在资料页勾选已审阅的文件，再确认本阶段材料。'}</p><div class="av-pending-actions"><button class="av-ghost" data-action="team-review">查看阶段材料</button>${confirmed ? '<button class="av-primary" data-action="continue-run">继续求解</button>' : ''}</div></div></section></div>`);
    }
  }

  function renderConversation(status, stage) {
    const emptyState=state.run?.status==='finished'?{eyebrow:'执行已结束，待核查',title:'接下来，由你决定方向',text:'先检查成果与证据，再提出修改要求。你的项目与文件都会留在本机工作区。',prompts:[['检查成果','请检查当前项目已生成的成果与证据，列出需要我确认的地方；先不要修改文件。'],['提出修改','我希望修改当前成果：请先检查相关文件，再告诉我拟修改内容与影响。']]}:state.busy?{eyebrow:'任务正在推进',title:'正在整理当前研究工作',text:'阶段进度与执行记录会显示在这里；你可以先准备下一步想确认的问题。',prompts:[]}: {eyebrow:'',mark:false,launch:true,title:'从研究任务开始',text:'添加赛题、上传数据，或描述这次研究要解决的问题。',prompts:[['先梳理赛题要求和研究目标','请先梳理当前项目的赛题要求、研究目标与需要补充的材料，并列出待确认问题。'],['检查数据字段并规划分析步骤','请检查当前项目已有资料，概括数据字段、可用信息和缺口，再提出分析步骤；不要修改文件。']]};
    const emptyEyebrow=emptyState.eyebrow?`<span class="av-empty-eyebrow">${escapeHtml(emptyState.eyebrow)}</span>`:'';
    const emptyMark=emptyState.mark===false?'':`<div class="av-empty-mark">${icon('spark',27)}</div>`;
    const launchEmptyState=!state.messages.length&&emptyState.launch===true;
    const messages = state.messages.length ? state.messages.map(message => `<article class="av-msg ${message.role === 'user' ? 'user' : 'agent'}"><div class="av-avatar">${message.role === 'user' ? '我' : 'A'}</div><div class="av-bubble">${escapeHtml(message.text)}</div></article>`).join('') : `<section class="av-thread-empty">${emptyEyebrow}${emptyMark}<h2>${escapeHtml(emptyState.title)}</h2><p>${escapeHtml(emptyState.text)}</p>${emptyState.prompts.length?`<div class="av-empty-actions">${emptyState.prompts.map(([label,prompt])=>`<button class="av-empty-action" data-action="suggest-prompt" data-prompt="${escapeHtml(prompt)}"><span class="av-empty-action-icon">${icon('spark',14)}</span><span>${escapeHtml(label)}</span><span class="av-suggestion-arrow" aria-hidden="true">↗</span></button>`).join('')}</div>`:''}</section>`;
    const progress = status.cls === 'running' ? `<div class="av-progress"><span class="av-pulse"></span><div><strong>${escapeHtml(stage?.payload?.label || stage?.payload?.phase || 'Agent 正在处理')}</strong><p>${escapeHtml(stage?.payload?.text || stage?.payload?.message || '任务正在运行')}</p></div></div>` : '';
    const warning=state.chatError?`<p class="av-error" role="alert">${escapeHtml(state.chatError)} <button class="av-ghost" data-action="reload-chat">重新读取</button></p>`:'';
    return `<div class="av-thread${launchEmptyState?' av-thread-launch':''}">${warning}${messages}${progress}</div>`;
  }

  const tasks=[
    ['UNDERSTAND','题目分析','梳理题意、已知条件、约束与待求量。','请先梳理题面、单位、约束和缺失的资料。'],
    ['SPLIT','问题拆解','列出各问目标、输入输出与依赖关系。','请按小问拆解任务，并标出相互依赖和验收条件。'],
    ['MODEL','模型规划','选择假设、变量、目标函数和备选方法。','请比较可能的模型、假设与适用范围，给出数学表达式。'],
    ['SOLVE','求解与代码','设置求解条件，在成果中核对代码和中间文件。','请说明参数来源和求解步骤，保留代码及中间结果。'],
    ['VALIDATE','结果验证','复核约束、误差、敏感性和可复现性。','请核查误差、约束和敏感性，标出还需要验证的结论。'],
    ['REPORT','论文写作','依据已核验的结果组织论文、图表和引用。','请检查论文中需要补充来源、图表或论证的地方。'],
    ['FINALIZE','交付检查','确认提交格式、附件和匿名要求。','请根据赛题规则核查交付清单。']
  ];
  function phaseName(value) {
    const id=String(value||'');
    return tasks.find(t=>t[0]===id.toUpperCase())?.[1]||window.AverisState.survey.find(t=>t.id===id)?.label||id;
  }
  function duration(run) {
    const start=+new Date(run.startedAt||NaN);
    const end=run.status==='running'?Date.now():+new Date(run.endedAt||run.finishedAt||NaN);
    if(!Number.isFinite(end-start)||end<start)return '—';
    const s=Math.floor((end-start)/1000);
    return Math.floor(s/60)+' 分 '+s%60+' 秒';
  }
  function contextActions(node) {
    if(state.working||!root.contains(node)||node.closest('dialog,[inert]'))return;
    const row=node.closest('.av-project-row,.av-list-row,.av-continue');
    const project=row?.querySelector('[data-project]:enabled');
    if(project){
      const path=project.dataset.project;
      const favorite=state.favorites.has(projectPathKey(path));
      return {anchor:project,title:state.projects.find(p=>pathsEqual(path,p.path))?.name,items:[
        ['grid','打开项目',()=>activateProject(path)],
        ['folder','题目与资料',()=>activateProject(path,'materials')],
        ['chart','成果分析',()=>activateProject(path,'results')],
        null,
        ['star',favorite?'取消收藏':'收藏项目',()=>toggleProjectFavorite(path)],
        ['settings','管理项目…',()=>manageProject(path)]
      ]};
    }
    const file=node.closest('.av-i-file');
    if(file){
      const use=action=>()=>{
        file.click();
        if(action)file.closest('.av-file-space')?.querySelector(`[data-preview] [data-act="${action}"]`)?.click();
      };
      return {anchor:file,title:$('strong',file).textContent,items:[
        ['file','预览文件',use()],
        ['arrow','引用到对话',use('reference')],
        ['copy','复制相对路径',()=>copyText(file.dataset.file)],
        null,
        ['edit','修改显示名…',use('rename')]
      ]};
    }
    const cell=node.closest('.av-table td');
    if(cell){
      const table=cell.closest('table'),col=cell.cellIndex;
      const line=row=>Array.from(row.cells,c=>c.textContent).join('\t');
      return {anchor:cell,title:table.tHead.rows[0].cells[col].textContent+' · 第 '+cell.parentElement.rowIndex+' 行',items:[
        ['copy','复制单元格',()=>copyText(cell.textContent)],
        ['row','复制整行',()=>copyText(line(cell.parentElement))],
        ['column','复制整列（含列名）',()=>copyText(Array.from(table.rows,row=>row.cells[col].textContent).join('\n'))],
        null,
        ['grid','复制表格',()=>copyText(Array.from(table.rows,line).join('\n'))]
      ]};
    }
  }

  async function copyText(value) {
    try{await navigator.clipboard.writeText(value);notice('已复制。','success');}
    catch(_){notice('无法访问剪贴板，请选择文字后手动复制。','warning');}
  }
  // Keep the first visible event stationary when newer entries arrive above it.
  function logAnchor() {
    const host=$('#avLogRows');
    if(!host?.scrollTop)return;
    const top=host.getBoundingClientRect().top;
    const row=Array.from(host.children).find(item=>item.getBoundingClientRect().bottom>top);
    if(row)return {id:row.dataset.event,offset:row.getBoundingClientRect().top-top,scroll:host.scrollTop};
  }
  function renderLog(anchor) {
    const host=$('#avLogRows');if(!host)return;
    const labels={error:'错误',state:'状态',phase:'阶段',stage:'阶段',done:'结束','agent-block':'工具'};
    const rows=state.events.flatMap(e=>{
      const p=e.payload||{};
      if(e.type==='agent-block'&&!['tool_use','tool_result'].includes(p.block_type))return [];
      if(p.channel==='thinking'||p.thinking||p.meta?.channel==='thinking')return [];
      const type=['failed','error'].includes(p.status)||p.is_error?'error':e.type;
      const label=labels[type]||type;
      const text=[p.meta?.toolName,p.label||phaseName(p.phase),p.status?projectStatusLabel(p.status):'',p.message||p.error||p.text,p.op==='end'?'事件结束':''].filter(Boolean).join(' · ')||label;
      if(state.logFilter&&state.logFilter!==type&&state.logFilter!==label)return [];
      const detail='#'+(e.sequence??'—')+' '+label+' '+text;
      if(!detail.toLowerCase().includes(state.logQuery.toLowerCase()))return [];
      return [`<li data-event="${escapeHtml(e.sequence??e.at)}" class="${type==='error'?'av-error':''}"><time>${escapeHtml(e.sequence?'#'+e.sequence:'—')} · ${dateText(e.at||p.at)}</time><b>${escapeHtml(label)}</b><span>${escapeHtml(text)}</span></li>`];
    });
    host.innerHTML=rows.reverse().join('')||`<li>${state.logQuery||state.logFilter?'没有匹配的记录。':'暂无执行记录。收到阶段、状态或工具事件后将在这里显示。'}</li>`;
    const row=anchor&&Array.from(host.children).find(item=>item.dataset.event===anchor.id);
    if(row)host.scrollTop+=row.getBoundingClientRect().top-host.getBoundingClientRect().top-anchor.offset;
    else host.scrollTop=anchor?.scroll||0;
  }
  function compareRuns(){
    const runs=state.history.get(state.active.path)||[];
    const a=runs[Number($('#avOlder').value)],b=runs[Number($('#avNewer').value)],host=$('#avRunDelta');
    if(!a||!b||a===b){host.textContent='请选择两次不同的运行。';return;}
    const list=run=>new Map((run.artifacts||[]).map(row=>[row.relative,row]));
    const before=list(a),after=list(b);
    const rows=[];
    for(const [file,item] of after){
      const old=before.get(file);
      if(!old){rows.push(`<p>仅本轮变动 · ${escapeHtml(file)}</p>`);continue;}
      const lines=[];
      for(const sheet of item.tables||[]){
        const prev=old.tables?.find(t=>t.sheet===sheet.sheet);
        if(!prev)continue;
        for(const col of window.AverisResults.compareColumns(prev.columns,sheet.columns,!!sheet.sheet)){
          const fmt=value=>Number(value.toPrecision(6));
          const label=[sheet.sheet,col.from!==col.label?col.from+' → '+col.label:col.label].filter(Boolean).join(' · ');
          if(col.unknownTimeUnit){
            lines.push(`<li>${escapeHtml(label)}　旧记录未保留时长格式，请对照原表核实单位。</li>`);
            continue;
          }
          lines.push(`<li>${escapeHtml(label)}　${fmt(col.previous)} → ${fmt(col.current)}　差值 ${fmt(col.delta)}（${col.beforeCount} / ${col.count} 个有效值）</li>`);
        }
      }
      rows.push(`<p>${escapeHtml(file)} · ${old.size} → ${item.size} 字节</p>${lines.length?'<ul>'+lines.join('')+'</ul>':''}`);
    }
    for(const file of before.keys())if(!after.has(file))rows.push(`<p>仅对照轮变动 · ${escapeHtml(file)}</p>`);
    host.innerHTML='<p>按相同路径和工作表比较变动文件。数值列显示全表均值，换算为本轮表头单位。</p>'+ (rows.join('')||'<p>没有已记录的文件变动。</p>');
  }

  function runHistory(history){
    const opts=history.map((row,n)=>[String(n),dateText(row.startedAt)+' · '+row.runId.slice(-8)+(row.attemptId?' / '+row.attemptId.slice(-6):'')]);
    const total=Math.max(history.length,state.snapshot?.historyCount||0);
    return `<details class="av-history"><summary>运行历史 <small>${total} 轮 · 本机记录</small></summary>
      ${total>history.length?'<button class="av-text-btn" data-action="more-history">加载更早的运行</button>':''}
      ${history.length>1?`<div class="av-row"><label>对照 <select id="avOlder">${choiceList(opts,'1')}</select></label>
        <label>本轮 <select id="avNewer">${choiceList(opts,'0')}</select></label>
        <button class="av-text-btn" data-action="compare-runs">比较两轮</button></div><div id="avRunDelta" aria-live="polite"></div>`:''}
      ${history.map(row=>`<div class="av-history-row"><time>${dateText(row.startedAt)}</time><code>${escapeHtml(row.runId)}${row.attemptId?' / '+escapeHtml(row.attemptId.slice(-6)):''}</code><span>${escapeHtml(row.model||'—')}</span><span>${escapeHtml(row.phase||'—')}</span><span>${projectStatusLabel(row.status)}</span></div>
      ${row.artifacts?.length?`<details><summary>运行期间变动的文件 · ${row.artifacts.length}</summary>
        ${row.artifacts.map(f=>`<p>${escapeHtml(f.relative)} · ${f.size} 字节</p>`).join('')}</details>`:''}`).join('')||'<p>当前没有可对照的运行。</p>'}
    </details>`;
  }

  function renderTab() {
    const project=state.active,run=state.run||{}, survey=projectTypeOf(project)==='survey';
    const stages=survey?window.AverisState.survey.map(t=>[t.id,t.label,t.description,'请核对本阶段材料：'+t.description+'。']):tasks;
    const e=state.events.filter(e=>e.type==='phase'||e.type==='stage').at(-1)?.payload;
    const stage=phaseName(e?.label||e?.phase||run.phase);
    const selected=stages.find(t=>t[0]===state.stage)||stages.find(t=>t[1]===stage)||stages[0];
    const files=window.AverisInspector.files(state.snapshot,'materials');
    const history=state.history.get(project.path)||[];
    const stats=[['当前阶段',stage||'尚未上报'],['开始时间',dateText(run.startedAt)],['运行时长',duration(run)],['运行模型',run.apiModel||run.model||'未上报']];
    if(Number.isFinite(run.usage?.totalTokens))stats.push(['已用 Token',run.usage.totalTokens]);
    return `<div class="av-solve">
      <div class="av-task-grid">
      <aside class="av-stages"><h2>${survey?'调研环节':'建模步骤'}</h2>${stages.map(([id,name],i)=>`<button data-action="stage" data-stage="${id}" aria-pressed="${id===selected[0]}"><span>0${i+1}</span>${name}</button>`).join('')}</aside>
      <section class="av-task"><div class="av-instruction"><div class="av-row"><h2>${selected[1]}</h2><button class="av-text-btn" data-tab="materials">${files.length} 份资料 ${icon('arrow',14)}</button></div>
        <p>${escapeHtml(selected[2])}</p><button class="av-prompt" data-action="suggest-prompt" data-prompt="${escapeHtml(selected[3])}">${icon('add',16)} 插入这一步的任务建议</button>
        </div>${renderComposer()}
        <div class="av-row"><button class="av-text-btn" data-tab="conversation">查看对话</button><button class="av-text-btn" data-tab="results">代码与结果 ${icon('arrow',15)}</button></div>
      </section>
      <aside class="av-monitor"><h2>${icon('pulse',18)} 运行信息</h2><dl>${stats.map(([label,value])=>`<dt>${label}</dt><dd ${label==='运行时长'?'id="avElapsed"':''}>${escapeHtml(value)}</dd>`).join('')}</dl>
        ${desktop?'<p id="avSystem" aria-live="off">正在读取整机 CPU 与内存…</p>':''}
        <hr><div class="av-row"><strong>下一次求解</strong><button class="av-text-btn" data-action="solve-config" ${state.busy?'disabled':''}>配置参数</button></div>
        <p>${escapeHtml([project.paperTemplate||project.template,project.lang,project.group].filter(Boolean).join(' · '))}</p>
        <button class="av-text-btn" data-action="connection-settings">${escapeHtml(project.model||state.connection?.apiModel||'设置模型连接')} ${icon('arrow',14)}</button>
      </aside></div>
      ${run.error||run.status==='failed'||run.status==='error'?`<p class="av-error" role="alert">${escapeHtml(run.error||run.message||'本轮执行失败')} <button class="av-text-btn" data-action="log-errors">查看错误记录</button></p>`:''}
      <details id="avLogs" open><summary>运行日志 <small>最近 250 条事件 · 新记录在前</small></summary>
        <div class="av-row"><input type="search" id="avLogQuery" placeholder="关键词或事件编号" aria-label="搜索日志" value="${escapeHtml(state.logQuery)}">
        <select id="avLogFilter" aria-label="日志类型">${choiceList([['','全部类型'],['阶段','阶段'],['工具','工具'],['状态','状态'],['error','错误']],state.logFilter)}</select>
        <button class="av-text-btn" data-action="copy-log">复制日志</button></div><ol id="avLogRows"></ol>
      </details>
      ${runHistory(history)}
    </div>`;
  }

  })(window,document);
