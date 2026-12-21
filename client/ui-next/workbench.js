/* Averis 5.0 desktop workbench. The classic renderer remains mounted for safe fallback. */
(function (window, document) {
  'use strict';
  const FLAG = 'averis.ui.vnext';
  // Keep the legacy DOM for compatibility services, but never expose a second user-facing workbench.
  try { localStorage.removeItem(FLAG); } catch (_) {}

  const api = window.electronAPI || {};
  let root;
  const $ = (selector, scope) => (scope || root || document).querySelector(selector);
  const escapeHtml = (value) => String(value == null ? '' : value).replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
  const pathsEqual = (a, b) => String(a || '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase() === String(b || '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  const paths = {
    panel: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/>',
    mark: '<g transform="scale(.75)"><path d="M6 8.67c6 0 9.07 2.93 11.73 8s4.27 8 9.6 8" stroke="var(--av-mark-path-1,#2856b5)" stroke-width="2.6" stroke-linecap="round"/><path d="M6 23.33c6 0 9.07-2.93 11.73-8s4.27-8 9.6-8" stroke="var(--av-mark-path-2,#2563eb)" stroke-width="2.6" stroke-linecap="round"/><circle cx="18" cy="16" r="3.1" fill="var(--av-mark-path-1,#2856b5)"/><circle cx="18" cy="16" r="1.1" fill="var(--av-blue-soft,#eef4ff)"/></g>',
    add: '<path d="M12 5v14M5 12h14"/>', search: '<circle cx="11" cy="11" r="6"/><path d="m16 16 4 4"/>',
    star: '<path d="m12 3 2.7 5.5 6.1.9-4.4 4.3 1 6.1L12 16.9 6.6 19.8l1-6.1-4.4-4.3 6.1-.9z"/>',
    settings: '<circle cx="12" cy="12" r="3"/><path d="M12 3v3m0 12v3M3 12h3m12 0h3M5.6 5.6l2 2m8.8 8.8 2 2m0-12.8-2 2m-10.8 10.8-2 2"/>',
    file: '<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v5h4"/>', spark: '<path d="m12 3 2 6 6 3-6 2-2 7-2-7-6-2 6-3z"/>',
    upload: '<path d="M12 16V4m0 0L7 9m5-5 5 5M4 18h16"/>', send: '<path d="m4 12 16-8-6 16-2.5-6.5z"/>',
    stop: '<rect x="7" y="7" width="10" height="10" rx="2"/>', close: '<path d="m6 6 12 12M18 6 6 18"/>',
    library: '<path d="M4 5h7v14H4zM13 5h7v14h-7z"/>', folder: '<path d="M3 7h6l2 2h10v9H3z"/>',
    profile: '<circle cx="12" cy="8.2" r="3.4"/><path d="M5 20c0-3.4 2.9-5.4 7-5.4s7 2 7 5.4"/><path d="m18.4 4.4.7 1.4 1.5.2-1.1 1.1.3 1.5-1.4-.7-1.3.7.2-1.5-1-1.1 1.5-.2z"/>',
    usage: '<path d="M4 19V12m5 7V8m5 11V5m5 14v-9"/><path d="M3 20h18"/><circle cx="9" cy="8" r="1" fill="currentColor" stroke="none"/><circle cx="14" cy="5" r="1" fill="currentColor" stroke="none"/>',
    chart: '<path d="M4 19V5M4 19h16"/><path d="m7 15 4-4 3 2 5-7"/><circle cx="19" cy="6" r="1.5" fill="currentColor" stroke="none"/>',
    globe: '<circle cx="12" cy="12" r="8"/><path d="M4 12h16m-8-8c2 2 3 5 3 8s-1 6-3 8c-2-2-3-5-3-8s1-6 3-8z"/>'
  };
  const icon = (name, size = 18) => `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name] || paths.file}</svg>`;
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
  let lastNativeMaterial = '';
  const state = {
    view: 'home', tab: 'conversation', theme: 'light', appearance: null, appearanceObserver: null, settingsSection: 'appearance', projects: [], active: null,
    run: null, snapshot: null, connection: null, currentRunId: null, events: [], messages: [], source: 'agent',
    draft: { title: '', material: '', goal: '', files: [], projectType: 'math', paperTemplate: '', group: '本科组', lang: '中文', team: '', model: '', outDir: '', envCheck: true, autoOpen: false, initialMode: 'solve' }, busy: false, panel: false,
    usage: null, projectPreferences: null,
    usageGeneration: 0,
    generation: 0, listGeneration: 0, readGeneration: 0, eventVersion: 0, mounted: false, awaitingRunSnapshot: false, knownRunByPath: new Map(), filePickerBusy: false, attachBusy: false, pendingPrompt: null, pendingTaskDurable: null, inspectorTab: 'results',
    taskMode: 'solve', preflight: null, eventSequence: 0, teamReviewCleared: false,
    noticeTimer: null, chatTimer: null, chatRevision: 0, settingsDispose: null, inspectorHandle: null, unsubEvents: null,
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
          <button class="av-icon" data-action="sidebar" aria-label="切换侧栏">${icon('panel')}</button>
          <div class="av-brand"><span class="av-logo">${icon('mark',21)}</span><span>Averis</span></div>
          <span class="av-divider"></span>
          <span id="avTitleProject" class="av-title-project">研究工作区</span>
        </div>
        <div class="av-title-right">
          <button id="avModel" class="av-model av-model-button" data-action="connection-settings" title="选择模型或设置模型连接" aria-label="设置模型连接">设置模型</button>
          <button id="avProfileButton" class="av-icon av-profile-button" data-action="profile" title="个人资料" aria-label="个人资料">${profileMark(17)}</button>
          <button class="av-icon" data-action="theme" title="切换主题" aria-label="切换主题">◐</button>
          <button class="av-icon" data-action="settings" title="设置" aria-label="设置">${icon('settings')}</button>
        </div>
      </header>
      <div class="av-body">
        <aside class="av-sidebar">
          <div class="av-side-head"><button class="av-primary av-new" data-action="new">${icon('add',16)} 新建项目</button></div>
          <label class="av-search">${icon('search',15)}<input id="avSearch" placeholder="搜索项目" aria-label="搜索项目"><kbd>Ctrl K</kbd></label>
          <div id="avProjects" class="av-projects"></div>
          <nav class="av-side-foot" aria-label="工作区功能">
            <div class="av-side-group">
              <span class="av-side-group-label">研究工具</span>
              <button data-action="library">${icon('library',17)}资源库</button>
              <button data-action="editor">${icon('file',17)}论文编辑</button>
              <button data-action="usage">${icon('usage',17)}用量统计</button>
            </div>
            <div class="av-side-group">
              <span class="av-side-group-label">个人与设置</span>
              <button data-action="profile">${icon('profile',17)}个人资料</button>
              <button data-action="settings">${icon('settings',17)}设置</button>
            </div>
          </nav>
        </aside>
        <main id="avMain" class="av-main"></main>
        <div class="av-inspector-resizer" data-action="resize-panel" role="separator" aria-orientation="vertical" tabindex="0"></div>
        <aside id="avInspector" class="av-inspector" hidden></aside>
      </div>`;
    bind();
    window.AverisNextWorkbench = {
      insertPrompt(prompt) {
        const text = String(prompt || '').trim();
        if (!text) return false;
        state.view = state.active ? 'home' : 'welcome';
        state.tab = 'conversation';
        state.panel = false;
        const inspector = $('#avInspector');
        if (inspector) inspector.hidden = true;
        render();
        const input = state.active ? $('#avInput') : $('#avWelcomePrompt');
        if (!input || input.disabled) return false;
        input.value = input.value.trim() ? `${input.value.trimEnd()}\n\n${text}` : text;
        resizeComposerInput(input);
        queueMicrotask(() => { try { input.focus(); input.setSelectionRange(input.value.length, input.value.length); } catch (_) {} });
        return true;
      },
      returnFromEditor() {
        if (!state.mounted || !root) return false;
        const editor = document.getElementById('view-editor');
        if (editor) {
          editor.classList.remove('active', 'preview-open');
          editor.hidden = true;
          editor.setAttribute?.('aria-hidden', 'true');
        }
        const classic=document.querySelector('.app-shell'); if(classic)classic.hidden=true;
        root.hidden=false; document.body.classList.add('av-next');
        state.view=state.active?'home':'welcome';
        render(); renderProjects();
        if(state.active) loadRunState(state.generation);
        return true;
      },
      closeLibrary() {
        state.view = state.active ? 'home' : 'welcome';
        render();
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
    if(['失败','启动失败','需要处理','failed','error'].includes(value))return 'failed';
    if(['已停止','已中断','stopped','interrupted'].includes(value))return 'stopped';
    if(['执行结束·待核查','执行结束','已完成','执行完成','finished','done','completed'].includes(value))return 'finished';
    return 'ready';
  }
  function projectStatusLabel(status) {
    const key=projectStatusKey(status);
    const labels={running:'运行中',team:'待团队确认',materials:'待补充材料',failed:'失败',stopped:'已停止',finished:'执行结束·待核查',ready:'就绪'};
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
    const names = Array.isArray(available) ? available : ['自动识别', '高教社杯', '数维杯秋季赛'];
    const options = names.filter(name => typeof name === 'string' && name.trim() && name !== '正大杯');
    if (!options.length) options.push('自动识别', '高教社杯');
    if (current && !options.includes(current)) options.push(current);
    return [...new Set(options)];
  }
  function draftMathConfig(draft, defaults = solveConfigSnapshot()) {
    const paperTemplate = String(draft?.paperTemplate || '').trim();
    const fallback = defaults.template && defaults.template !== '正大杯' ? defaults.template : '自动识别';
    return {
      paperTemplate: mathTemplateOptions(paperTemplate || fallback).includes(paperTemplate || fallback) ? (paperTemplate || fallback) : '自动识别',
      group: draft?.group === '研究生组' ? '研究生组' : (defaults.group || '本科组'),
      lang: draft?.lang === 'English' ? 'English' : (defaults.lang || '中文'),
      team: String(draft?.team ?? defaults.team ?? '').trim().slice(0, 24),
      model: String(draft?.model ?? defaults.model ?? '').trim(),
      outDir: String(draft?.outDir ?? defaults.outDir ?? '').trim(),
      envCheck: typeof draft?.envCheck === 'boolean' ? draft.envCheck : defaults.envCheck !== false,
      autoOpen: typeof draft?.autoOpen === 'boolean' ? draft.autoOpen : defaults.autoOpen === true
    };
  }
  async function persistProjectPreferences(path, cfg) {
    if (!path || typeof api.averisWorkbench !== 'function') return;
    const preferences = { lang: cfg.lang, group: cfg.group, team: cfg.team };
    try { await api.averisWorkbench('projectPreferences', { path, preferences }); } catch (_) {}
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
    return run?.status === 'finished' ? 'modify' : run ? 'resume' : 'solve';
  }

  function resizeComposerInput(input) {
    if (!input || (input.id !== 'avInput' && input.id !== 'avWelcomePrompt')) return;
    const min = input.id === 'avWelcomePrompt' ? 54 : 64;
    const max = input.id === 'avWelcomePrompt' ? 160 : 190;
    // Reset the previous inline height first; otherwise scrollHeight cannot shrink
    // when the user deletes text or clears a successfully sent prompt.
    input.style.height = 'auto';
    input.style.overflowY = 'hidden';
    const measured = Math.ceil(Number(input.scrollHeight) || min);
    input.style.height = Math.max(min, Math.min(max, measured)) + 'px';
    input.style.overflowY = measured > max ? 'auto' : 'hidden';
  }

  function bind() {
    root.addEventListener('click', e => {
      if (window.innerWidth <= 860 && document.body.classList.contains('av-mobile-sidebar-open') && !e.target.closest('.av-sidebar') && !e.target.closest('[data-action="sidebar"]')) document.body.classList.remove('av-mobile-sidebar-open');
    }, true);
    root.addEventListener('click', onClick);
    root.addEventListener('input', e => {
      if (e.target.id === 'avSearch') { state.query = e.target.value.trim().toLowerCase(); renderProjects(); return; }
      if (e.target.closest?.('.av-settings-ui') || e.target.closest?.('.av-profile-page')) return;
      resizeComposerInput(e.target);
      if (!['title','material','goal','source','projectType','paperTemplate','group','lang','team','model','outDir','envCheck','autoOpen','initialMode'].includes(e.target.name)) return;
      if (e.target.name === 'title') state.draft.title = e.target.value;
      if (e.target.name === 'material') state.draft.material = e.target.value;
      if (e.target.name === 'goal') state.draft.goal = e.target.value;
      if (e.target.name === 'source') {
        state.source = e.target.value;
        const hint = $('#avWelcomeSourceHint');
        if (hint) hint.textContent = welcomeSourceHint();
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
      if (e.target.id === 'avProfileAvatarInput') { const file=e.target.files?.[0]; e.target.value=''; if(file)saveProfileAvatar(file); return; }
      if (e.target.name === 'source') {
        state.source = e.target.value;
        const hint = $('#avWelcomeSourceHint');
        if (hint) hint.textContent = welcomeSourceHint();
        saveLocalDraft();
      }
      if (e.target.name === 'taskMode' && ['resume','modify','discussion'].includes(e.target.value)) state.taskMode=e.target.value;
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
    root.addEventListener('dragover', e => { if (e.target.closest('[data-dropzone]')) { e.preventDefault(); e.target.closest('[data-dropzone]').classList.add('dragover'); } });
    root.addEventListener('dragleave', e => { const zone=e.target.closest('[data-dropzone]'); if(zone&&!zone.contains(e.relatedTarget)) zone.classList.remove('dragover'); });
    root.addEventListener('drop', e => { const zone=e.target.closest('[data-dropzone]'); if(!zone)return; e.preventDefault(); zone.classList.remove('dragover'); addFiles(Array.from(e.dataTransfer?.files||[]).map(file=>api.getFilePath?.(file)).filter(Boolean)); });
    root.addEventListener('keydown', e => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') { e.preventDefault(); toggleSidebar(); }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); $('#avSearch')?.focus(); }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'j') { e.preventDefault(); togglePanel(); }
      const composing = e.isComposing || e.keyCode === 229 || e.which === 229;
      if (e.key === 'Enter' && e.target.id === 'avWelcomePrompt' && !e.shiftKey && !composing) { e.preventDefault(); handleAction('welcome-start',e); }
      if (e.key === 'Enter' && e.target.id === 'avInput' && !e.shiftKey && !composing) { e.preventDefault(); sendMessage(); }
      if (e.key === 'Escape' && state.panel) togglePanel(false);
    });
    root.addEventListener('pointerdown', e => {
      if (!e.target.closest('.av-inspector-resizer')) return;
      e.preventDefault();
      const panel = $('#avInspector'); const start = e.clientX; const width = panel.getBoundingClientRect().width;
      const move = ev => { const next = Math.max(320, Math.min(700, width + start - ev.clientX)); panel.style.width = next + 'px'; localStorage.setItem('averis.ui.panelWidth', String(next)); };
      const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
      window.addEventListener('pointermove', move); window.addEventListener('pointerup', up, { once:true });
    });
  }

  function onClick(e) {
    const button = e.target.closest('[data-action]');
    if (button) { e.preventDefault(); handleAction(button.dataset.action,e); return; }
    const favorite = e.target.closest('[data-project-favorite]');
    if (favorite) { e.preventDefault(); e.stopPropagation?.(); toggleProjectFavorite(favorite.dataset.projectFavorite); return; }
    const project = e.target.closest('[data-project]');
    if (project) { activateProject(project.dataset.project); return; }
    if (e.target.closest('#avInspector')) return;
    const tab = e.target.closest('[data-tab]');
    if (tab) {
      state.tab = ['overview', 'conversation', 'materials', 'results'].includes(tab.dataset.tab) ? tab.dataset.tab : 'conversation';
      if (state.tab === 'materials' || state.tab === 'results') state.inspectorTab = state.tab;
      render();
      if (state.tab === 'materials' || state.tab === 'results') togglePanel(true);
      return;
    }
  }

  function handleAction(action, event) {
    if (window.innerWidth <= 860 && ['settings','connection-settings','profile','usage','new','library'].includes(action)) document.body.classList.remove('av-mobile-sidebar-open');
    if (action === 'sidebar') toggleSidebar();
    if (action === 'toggle-project-list') { state.projectsExpanded = !state.projectsExpanded; renderProjects(); }
    if (action === 'welcome-start') {
      const prompt=$('#avWelcomePrompt')?.value.trim()||'';
      state.source=state.source==='local'?'local':'agent';
      state.draft={...state.draft,material:prompt,files:[...(state.draft.files||[])],source:state.source};
      state.view='new';
      saveLocalDraft();
      render();
    }
    if (action === 'suggest-prompt') {
      const button = event?.target?.closest?.('[data-prompt]');
      const input = $('#avInput') || $('#avWelcomePrompt');
      if (button && input && !input.disabled) {
        input.value = button.dataset.prompt || '';
        resizeComposerInput(input);
        input.focus();
        try { input.setSelectionRange(input.value.length, input.value.length); } catch (_) {}
      }
    }
    if (action === 'theme') { const value=window.AverisAppearance?.normalize(state.appearance||window.AverisAppearance.defaults())||null; state.theme=document.body.dataset.theme==='dark'?'light':'dark'; if(value){value.mode=state.theme;try{state.appearance=window.AverisAppearance.save(value);applyAppearance(state.appearance);}catch(_){}}else{document.body.dataset.theme=state.theme;api.setTitleBarTheme?.(state.theme);} }
    if (action === 'settings') { state.settingsSection='appearance'; state.view = 'settings'; render(); }
    if (action === 'connection-settings') { state.settingsSection='connection'; state.view='settings'; render(); }
    if (action === 'profile') { if(state.panel)togglePanel(false); state.view='profile'; render(); }
    if (action === 'usage') { if(state.panel)togglePanel(false); state.view='usage'; state.usage={status:'loading'}; render(); loadUsageStats(); }
    if (action === 'save-profile') saveProfile();
    if (action === 'pick-profile-avatar') $('#avProfileAvatarInput')?.click();
    if (action === 'remove-profile-avatar') removeProfileAvatar();
    if (action === 'cancel-profile') { state.view=state.projects.length?'home':'welcome'; render(); }
    if (action === 'refresh-usage') loadUsageStats();
    if (action === 'new') { state.view = 'new'; render(); }
    if (action === 'library' || action === 'open-library') {
      state.view = 'library';
      render();
      queueMicrotask(() => window.AverisCharts?.open?.());
    }
    if (action === 'solve-config') window.AverisApp?.openSolveConfig?.();
    if (action === 'open-folder') {
      const path = state.active?.path;
      if (path && typeof api.openInFinder === 'function') {
        Promise.resolve(api.openInFinder(path)).catch(() => window.AverisApp?.openCurrentFolder?.());
      } else window.AverisApp?.openCurrentFolder?.();
    }
    // The classic renderer remains a compatibility layer for editor/configuration
    // code. It is not exposed as a user-facing navigation destination.
    if (action === 'editor') openClassicEditor(event);
    if (action === 'attach') pickFiles(event?.target?.closest?.('[data-kind]')?.dataset.kind || '');
    if (action === 'attach-data') pickFiles('data');
    if (action === 'welcome-attach') pickFiles();
    if (action === 'pick-output-dir') pickOutputDirectory();
    if (action === 'attach-active') attachToActiveProject();
    if (action === 'remove-file') { const button = event?.target?.closest('[data-index]'); const index = Number(button?.dataset.index); if (Number.isInteger(index)) state.draft.files.splice(index,1); saveLocalDraft(); renderDraftView(); }
    if (action === 'start') startProject(true);
    if (action === 'save-draft') startProject(false);
    if (action === 'send') sendMessage();
    if (action === 'stop') stopTask();
    if (action === 'continue-run') { if(state.run?.status==='waiting_material') continueAfterMaterial(); else continueRun(); }
    if (action === 'resume-pending-task' && state.pendingTaskDurable) {
      const task=state.pendingTaskDurable;
      const mode=['resume','modify','discussion'].includes(task.mode)?task.mode:'solve';
      runPreflight({...task,mode});
    }

    if (action === 'continue-material') continueAfterMaterial();

    if (action === 'team-review') { state.inspectorTab='materials';togglePanel(true); }
    if (action === 'continue-offline') { const pending=state.preflight?.pendingTask; if(pending){state.source='local';pending.source='local';runPreflight(pending);} }
    if (action === 'retry-preflight') { if(state.preflight?.pendingTask) runPreflight(state.preflight.pendingTask); }
    if(action==='continue-warnings'){const pre=state.preflight;if(pre?.status==='warnings'&&pre.pendingTask){if(pre.needsNetworkChoice){pre.status='choice';state.busy=false;render();}else{pre.status='starting';state.busy=true;render();launchTaskNow(pre.pendingTask,state.connection);}}}
    if (action === 'cancel-preflight') { const projectPath=state.active?.path;state.busy=false;state.view='home';state.preflight=null;clearPendingTask(projectPath);render(); }
    if (action === 'edit-project-after-preflight') {
      const task=state.preflight?.pendingTask||state.pendingTaskDurable;
      if(!state.active?.path||!task)return;
      state.draft={title:state.active.name,material:task.prompt,goal:'',files:[],preparedPath:state.active.path,preparedTemplate:state.active.template||'高教社杯'};
      state.source=task.source||state.source;state.busy=false;state.preflight=null;state.view='new';render();
    }
    if (action === 'panel') togglePanel();
    if (action === 'close-panel') togglePanel(false);
    if (action === 'expand-panel') $('#avInspector')?.classList.toggle('expanded');
    if (action === 'cancel-new') { state.view = state.active ? 'home' : 'welcome'; render(); }
  }

  function toggleSidebar() {
    if (window.innerWidth <= 860) document.body.classList.toggle('av-mobile-sidebar-open');
    else document.body.classList.toggle('av-sidebar-off');
  }
  function showClassic() {
    const classic = document.querySelector('.app-shell');
    if (classic) classic.hidden = true;
    document.body.classList.add('av-next');
    if (root) root.hidden = false;
    state.view = state.active ? 'home' : 'welcome';
    render();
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
    const generation = ++state.listGeneration;
    if (typeof api.listWorkspaceTasks !== 'function') { state.projects = []; renderProjects(); return; }
    try {
      const result = await api.listWorkspaceTasks();
      if (generation !== state.listGeneration) return;
      const rows = Array.isArray(result) ? result : result?.tasks || [];
      state.projects = rows.filter(p => p && (p.started !== false || p.created === true) && (p.path || p.projectPath)).map(p => {
        const path=p.path||p.projectPath;
        const saved = loadProjectConfig(path);
        return { id:p.id||p.taskId||path, name:p.title||p.name||p.dirName||path.split(/[\/]/).pop(), path, status:p.status||'项目', template:p.template||saved.template||'', ...saved };
      });
      const saved = localStorage.getItem('averis.lastProject');
      if (!state.active && state.projects.length) activateProject(state.projects.find(p => pathsEqual(p.path,saved))?.path || state.projects[0].path);
      else render();
    } catch (error) { state.projects = []; render(); notice('读取本机项目失败：' + (error.message || '未知错误'), 'error'); }
  }

  function activateProject(path) {
    const generation = ++state.generation;
    state.preflight = null; state.pendingPrompt = null; state.busy = false;
    state.filePickerBusy = false; state.attachBusy = false; state.panel = false;
    state.inspectorHandle?.dispose?.(); state.inspectorHandle = null;
    const inspector = $('#avInspector'); if (inspector) inspector.hidden = true;
    const listed = state.projects.find(p => pathsEqual(p.path, path));
    const savedConfig = loadProjectConfig(path);
    state.active = { ...(listed || { id: path, path, name: path.split(/[\\/]/).pop() || '项目' }), ...savedConfig };
    state.active.template = state.active.template || projectTemplateFor(state.active.projectType === 'survey' ? 'survey' : 'math');
    state.active.projectType = projectTypeOf(state.active) === 'survey' ? 'survey' : 'math';
    rememberProject(state.active.path);
    state.run = null; state.snapshot = null; state.messages = []; state.events = [];
    state.currentRunId = null; state.eventSequence = 0; state.eventVersion++;
    state.awaitingRunSnapshot = true; state.teamReviewCleared = false; state.taskMode = 'solve'; state.tab = 'conversation';
    state.pendingTaskDurable = null; state.projectPreferences = null; state.view = 'home';
    localStorage.setItem('averis.lastProject', state.active.path);
    const session = (window.AverisApp?.sessions?.() || []).find(p => p.path && pathsEqual(p.path, state.active.path));
    if (session) window.AverisApp.activate?.(session.id);
    $('#avTitleProject').textContent = state.active.name;
    render(); loadRunState(generation); loadChat(generation);
  }

  async function loadRunState(generation = state.generation) {
    const project = state.active;
    if (!project?.path || typeof api.averisWorkbench !== 'function') return null;
    const path = project.path, serial = ++state.readGeneration, eventVersionAtStart = state.eventVersion;
    const current = () => generation === state.generation && serial === state.readGeneration && pathsEqual(state.active?.path, path);
    const seq = value => Number.isSafeInteger(Number(value)) && Number(value) >= 0 ? Number(value) : 0;
    try {
      const r = await api.averisWorkbench('projectRead', { path });
      if (!current() || !r?.success) return null;
      if (r.template) {
        state.active.template = String(r.template);
        state.active.paperTemplate = String(r.paperTemplate || r.template);
        if (r.template === '正大杯') state.active.projectType = 'survey';
        const listed = state.projects.find(item => pathsEqual(item.path, path));
        if (listed) { listed.template = String(r.template); listed.paperTemplate = String(r.paperTemplate || r.template); }
      }
      if (r.projectType === 'survey' || r.projectType === 'math') state.active.projectType = r.projectType;
      const savedConfig = loadProjectConfig(path);
      if (Object.keys(savedConfig).length) state.active = { ...state.active, ...savedConfig };
      state.projectPreferences = r.preferences || r.snapshot?.preferences || null;
      if (state.projectPreferences) window.AverisApp?.applyProjectPreferences?.(state.projectPreferences);
      const run = r.run || r.snapshot?.run || null, runId = run?.runId || null;
      if (state.currentRunId && runId && state.currentRunId !== runId) return null;
      if (state.currentRunId && !runId) return null;
      const snapshotSequence = Math.max(seq(r.sequence), seq(r.snapshot?.sequence), seq(run?.sequence));
      const eventAdvanced = state.eventVersion !== eventVersionAtStart || (runId && state.currentRunId === runId && state.eventSequence > snapshotSequence);
      if (!eventAdvanced) {
        state.snapshot = { ...r, sequence: snapshotSequence }; state.run = run;
        if (runId) { state.currentRunId = runId; state.knownRunByPath.set(path, runId); state.eventSequence = Math.max(state.eventSequence, snapshotSequence); state.events = state.events.filter(e => !e.runId || e.runId === runId); }
        state.busy = !!state.preflight || state.run?.status === 'running'; state.taskMode = defaultTaskMode(state.run);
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
            const newer = state.events.filter(e => e.runId === targetRun && seq(e.sequence ?? e.payload?.sequence) > replaySequence);
            const indexed = new Map();
            incoming.forEach(e => { const n=seq(e.sequence ?? e.payload?.sequence); if(n) indexed.set(n,{...e,runId:targetRun,sequence:n,payload:e.payload||{}}); });
            newer.forEach(e => indexed.set(seq(e.sequence ?? e.payload?.sequence),e));
            state.events=[...indexed.values()].sort((a,b)=>a.sequence-b.sequence).slice(-250);
            state.eventSequence=Math.max(state.eventSequence,replaySequence,...newer.map(e=>seq(e.sequence ?? e.payload?.sequence)));
            if (replayVersion === state.eventVersion && replaySequence >= state.eventSequence) { state.run=replayRun; state.snapshot={...(state.snapshot||{}),...replay,run:replayRun,sequence:replaySequence}; state.taskMode=defaultTaskMode(replayRun); }
            state.knownRunByPath.set(path,targetRun);
          }
        } catch (_) { /* 5.0 fallback: projectRead remains usable. */ }
      }
      if (!current()) return null;
      state.awaitingRunSnapshot=false;
      if (state.run?.dataSource==='local'||state.run?.dataSource==='agent') state.source=state.run.dataSource;
      const pending=await loadPendingTask(path); if(!current())return null;
      if(pending&&state.run&&pending.clientRunId===state.run.runId){await clearPendingTask(path);if(!current())return null;state.pendingTaskDurable=null;}
      else state.pendingTaskDurable=pending;
      if(pending?.mode)state.taskMode=pending.mode;
      state.teamReviewCleared=!!(state.run?.completionStatus==='TEAM_REVIEW_PENDING'&&(state.snapshot?.approvals||[]).some(a=>a.valid&&Date.parse(a.at||0)>Date.parse(state.run.updatedAt||0)));
      updateProjectStatus(path,state.run);render();if(state.panel)renderPanel();return state.snapshot;
    } catch(error) { if(current()){state.awaitingRunSnapshot=false;notice('读取任务状态失败：'+(error.message||'未知错误'),'error');}return null; }
  }

  async function loadChat(generation = state.generation) {
    const project = state.active;
    if (!project?.path || !api.averisLoadChat) return;
    try {
      const r = await api.averisLoadChat(project.path);
      if (generation !== state.generation || !pathsEqual(state.active?.path,project.path)) return;
      const rows = Array.isArray(r) ? r : r?.messages || [];
      state.messages = rows.map(m => ({ role:m.role === 'user' ? 'user':'agent', text:String(m.text || (Array.isArray(m.content) ? m.content.map(b => b.text || '').join('') : m.content || '')), at:m.at || Date.now() }));
      renderHome();
    } catch (_) { /* 新项目尚无对话记录是正常状态 */ }
  }

  async function loadConnection() {
    if (!api.averisWorkbench) return;
    try { const r = await api.averisWorkbench('connectionLoad'); state.connection = r?.connection || null; $('#avModel').textContent = state.connection?.apiModel || '设置模型'; }
    catch (_) { $('#avModel').textContent = '连接状态不可用'; }
  }

  function subscribeEvents() {
    const subscribe = api.onAverisAgentEvent;
    if (typeof subscribe === 'function') state.unsubEvents = subscribe.call(api,onRunEvent);
    else if (api.launchTask) notice('新版事件桥接缺失；需重建 5.0 桌面版后运行任务。','error');
    if (typeof api.onAppCloseBlocked === 'function') api.onAppCloseBlocked(() => notice('任务仍在运行，窗口已保护。请等待完成或在界面中停止任务。','warning'));
  }

  function updateProjectStatus(path, run) {
    if(!path||!run||!state.active?.path||!pathsEqual(path,state.active.path))return;
    const project=state.projects.find(p=>pathsEqual(p.path,path));if(!project)return;
    project.status=run.completionStatus==='TEAM_REVIEW_PENDING'||run.status==='waiting_user'?'待团队确认':run.status==='waiting_material'?'待补充材料':run.status==='running'?'运行中':run.status==='stopped'||run.status==='interrupted'?'已停止':run.status==='failed'||run.status==='error'?'失败':run.status==='finished'||run.status==='done'?'执行结束':project.status;
    renderProjects();
  }

  function onRunEvent(event) {
    const payload=event?.payload||{},type=event?.type||'event',eventPath=payload.projectPath||payload.workDir||event?.projectPath||null,activePath=state.active?.path;
    if(eventPath&&activePath&&!pathsEqual(eventPath,activePath))return;
    const runId=payload.runId||event?.runId||null;
    if(runId&&state.currentRunId&&runId!==state.currentRunId)return;
    if(runId&&!eventPath&&!state.currentRunId){const known=state.knownRunByPath.get(activePath);if((known&&known!==runId)||(!known&&state.awaitingRunSnapshot))return;}
    const rawSequence=payload.sequence??event?.sequence,sequence=Number(rawSequence);
    if(runId&&Number.isSafeInteger(sequence)){if(state.currentRunId===runId&&sequence<=state.eventSequence)return;if(state.currentRunId===runId&&state.eventSequence>0&&sequence>state.eventSequence+1){loadRunState();return;}state.eventSequence=sequence;}
    state.eventVersion++;if(runId){state.currentRunId=runId;if(activePath)state.knownRunByPath.set(activePath,runId);}
    state.events.push({...event,type,payload,runId,sequence:Number.isSafeInteger(sequence)?sequence:undefined,at:Date.now()});if(state.events.length>250)state.events.shift();
    const status=payload.status||(type==='done'?'finished':type==='error'?'failed':null);
    if(type==='state'||status){state.run={...(state.run||{}),...payload,...(status?{status}:{}),runId:runId||state.run?.runId};if(status==='running')state.busy=true;if(['stopped','waiting_user','waiting_material','error','failed','done','finished'].includes(status)||payload.completionStatus==='TEAM_REVIEW_PENDING')state.busy=false;if(status==='waiting_user'||payload.completionStatus==='TEAM_REVIEW_PENDING')state.teamReviewCleared=false;
      if(status==='waiting_material'){state.run={...state.run,status:'waiting_material',missingItems:payload.missingItems||[],dataSource:payload.dataSource||state.run?.dataSource};state.taskMode='resume';const last=state.messages.at(-1);if(last?.role==='agent'){last.text=last.text.replace(/(?:^|\n)AVERIS_NEEDS_DATA_V1\r?\n[\s\S]*$/,'').trimEnd();last.streaming=false;saveChat();}}
    }
    if(type==='error'){state.busy=false;notice(payload.message||'Agent 执行失败','error');}
    if(type==='done'){state.busy=false;const last=state.messages.at(-1);if(last?.streaming)last.streaming=false;saveChat();}
    const meta=payload.meta||{},blockType=payload.block_type||meta.block_type||meta.blockType,blockOp=payload.op||meta.op;let conversationDirty=false;
    if(type==='agent-block'&&blockType==='text'&&blockOp==='delta'&&payload.content&&payload.channel!=='thinking'&&payload.thinking!==true&&meta.channel!=='thinking'){
      const id=payload.block_id||runId||'live';let message=state.messages.find(m=>m.role==='agent'&&m.blockId===id&&m.streaming);if(!message){message={role:'agent',text:'',blockId:id,streaming:true,at:Date.now()};state.messages.push(message);}message.text=(message.text+String(payload.content)).slice(0,400000);saveChat();conversationDirty=true;
    }
    if(payload.status==='waiting_material')state.run={...(state.run||{}),status:'waiting_material',missingItems:payload.missingItems||[]};
    if((type==='state'&&status==='stopped'&&payload.completionStatus==='TEAM_REVIEW_PENDING')||payload.status==='waiting_user')notice('需要团队确认材料；SHA-256 阶段确认仍有效。','warning');
    if(payload.status==='waiting_material')notice('求解已暂停等待材料；已完成部分和项目文件已保留。','warning');
    updateProjectStatus(activePath,state.run);if(conversationDirty)renderConversationOnly();else renderHome();
  }

  async function loadPendingTask(projectPath){
    try{
      const result=await api.averisWorkbench('draftLoad',{key:'v51-task-intent:'+projectPath});
      if(!result?.success||!result.draft?.text)return null;
      const record=JSON.parse(result.draft.text);
      if(!record||record.version!==1||!['solve','resume','modify','discussion'].includes(record.mode)||!['agent','local'].includes(record.source)||typeof record.prompt!=='string'||record.prompt.length>160000||typeof record.clientRunId!=='string')return null;
      return {...record,projectPath};
    }catch(_){return null;}
  }
  async function savePendingTask(projectPath,task){
    const record={version:1,mode:task.mode,source:task.source,prompt:task.prompt,fileCount:task.fileCount||0,clientRunId:task.clientRunId,savedAt:new Date().toISOString()};
    const result=await api.averisWorkbench('draftSave',{key:'v51-task-intent:'+projectPath,text:JSON.stringify(record),uploads:{problem:[],data:[]}});
    if(!result?.success)throw Error(result?.error||'无法在本机安全保存本轮任务草稿');
  }
  async function clearPendingTask(projectPath){
    if(!projectPath)return;
    try{await api.averisWorkbench('draftSave',{key:'v51-task-intent:'+projectPath,text:'',uploads:{problem:[],data:[]}});}catch(_){}
    if(pathsEqual(state.pendingTaskDurable?.projectPath,projectPath))state.pendingTaskDurable=null;
  }

  function saveChat() {
    const projectPath=state.active?.path;
    if(!projectPath||!api.averisSaveChat)return;
    const rows=state.messages.map(m=>({role:m.role==='user'?'user':'ai',text:String(m.text||'')}));
    const revision=++state.chatRevision;
    clearTimeout(state.chatTimer);
    state.chatTimer=setTimeout(()=>Promise.resolve(api.averisSaveChat(projectPath,rows,null,revision)).catch(()=>{}),300);
  }

  async function stopTask() {
    if(!state.busy||!api.abortTask)return;
    if(!window.confirm('确定停止当前任务吗？Agent 会收到停止请求；已有文件会保留。'))return;
    const generation=state.generation,path=state.active?.path;
    try{
      const result=await api.abortTask();
      if(result===false||result?.success===false)throw Error(result?.error||'内核未确认停止');
      const started=Date.now();let taskState;
      do{
        if(generation!==state.generation||!pathsEqual(state.active?.path,path))return;
        taskState=await api.getTaskState?.();
        const settling=!!(taskState?.isRunning||taskState?.settling||taskState?.status==='running'||taskState?.state?.status==='running');
        if(!settling)break;
        if(Date.now()-started>8000)throw Error('任务仍在收尾，尚未确认停止');
        await new Promise(resolve=>setTimeout(resolve,100));
      }while(true);
      const snapshot=await loadRunState(generation);
      if(generation!==state.generation||!pathsEqual(state.active?.path,path))return;
      const status=snapshot?.run?.status||state.run?.status;
      if(taskState?.success===false||!['stopped','interrupted'].includes(status))throw Error('内核尚未确认任务已停止');
      state.busy=false;render();notice('任务已停止并由内核确认。','info');
    }catch(error){if(generation===state.generation)notice('停止失败：'+(error.message||'内核未确认'),'error');}
  }

  async function pickFiles(forcedKind = '') {
    if(state.filePickerBusy)return;
    if(!api.openFileDialog){notice('当前环境无法打开文件选择器','warning');return;}
    const generation=state.generation;state.filePickerBusy=true;
    try{const result=await api.openFileDialog({properties:['openFile','multiSelections'],title:forcedKind==='data'?'选择数据文件':'选择赛题或研究资料'});if(generation!==state.generation)return;const selected=Array.isArray(result)?result:result?.filePaths||[];addFiles(selected,generation,forcedKind);}
    catch(error){if(generation===state.generation)notice('选择附件失败：'+error.message,'error');}
    finally{if(generation===state.generation)state.filePickerBusy=false;}
  }
  async function pickOutputDirectory() {
    if (typeof api.openFolderDialog !== 'function') { notice('当前环境无法选择输出目录，请在「求解配置」中设置。','warning'); return; }
    try {
      const result = await api.openFolderDialog({ title: '选择论文生成目录' });
      const selected = Array.isArray(result) ? result[0] : result?.filePath || result?.path || '';
      if (!selected) return;
      state.draft.outDir = String(selected);
      saveLocalDraft();
      renderNew();
    } catch (error) { notice('选择输出目录失败：' + (error.message || '无法打开文件夹选择器'),'warning'); }
  }
  function addFiles(list,generation=state.generation,forcedKind=''){
    if(generation!==state.generation||!Array.isArray(list))return;
    list.forEach(filePath=>{if(typeof filePath!=='string'||!filePath||state.draft.files.some(file=>file.path===filePath))return;const name=filePath.split(/[\\/]/).pop(),kind=forcedKind==='data'||forcedKind==='problem'?forcedKind:/\.(?:csv|tsv|xlsx|xls|ods|parquet)$/i.test(name)?'data':'problem';state.draft.files.push({path:filePath,name,kind});});
    saveLocalDraft();renderDraftView();
  }
  function renderDraftView(){if(state.view==='welcome'||(!state.projects.length&&!state.active&&state.view==='home'))renderWelcome();else renderNew();}

  function projectConfigStorageKey(path) { return 'averis.project.config.' + projectPathKey(path); }
  function loadProjectConfig(path) {
    if (!path) return {};
    try {
      const value = JSON.parse(localStorage.getItem(projectConfigStorageKey(path)) || '{}');
      return value && typeof value === 'object' ? value : {};
    } catch (_) { return {}; }
  }
  function saveProjectConfig(path, value) {
    if (!path || !value || typeof value !== 'object') return;
    try { localStorage.setItem(projectConfigStorageKey(path), JSON.stringify(value)); } catch (_) {}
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
  function saveLocalDraft() { try { localStorage.setItem('averis.v5.draft',JSON.stringify({...state.draft,source:state.source})); } catch (_) {} }

  async function startProject(runNow = true) {
    if(state.busy)return;
    const draftRef=state.draft,source=state.source;
    const draft={...draftRef,files:(draftRef.files||[]).map(file=>({...file}))};
    const current=()=>state.draft===draftRef;
    if(!draft.title.trim())return notice('请填写项目名称','warning');
    if(runNow&&!draft.material.trim()&&!draft.files.length)return notice('请粘贴赛题或添加附件','warning');
    state.busy=true;state.view='new';render();notice('正在建立项目并导入资料…','info');
    const defaults = solveConfigSnapshot();
    const projectType = projectTypeOf(draft);
    const legacyTemplate = !draft.projectType && typeof draft.template === 'string' && draft.template.trim();
    const template = legacyTemplate || projectTemplateFor(projectType);
    const math = projectType === 'math' ? draftMathConfig(draft, defaults) : null;
    if (math && typeof window.AverisApp?.applySolveConfig === 'function') {
      window.AverisApp.applySolveConfig({ template: math.paperTemplate, lang: math.lang, group: math.group, team: math.team, model: math.model, envCheck: math.envCheck, autoOpen: math.autoOpen });
    }
    const preparedType = draft.preparedTemplate ? (draft.preparedTemplate === '正大杯' ? 'survey' : 'math') : (draft.template === '正大杯' ? 'survey' : null);
    let projectPath=preparedType && preparedType !== projectType ? '' : (draft.preparedPath||'');
    try{
      if(projectPath&&api.pathExists){const exists=await api.pathExists(projectPath);if(!current())return;if(!exists)projectPath='';}
      if(!projectPath){
        const created=await api.averisWorkbench('projectCreate',{title:draft.title.trim(),template,paperTemplate:projectType==='math'&&!legacyTemplate?math.paperTemplate:''});if(!current())return;
        if(!created?.success)throw Error(created?.error||'创建项目失败');projectPath=created.path;
        const project={id:projectPath,name:draft.title.trim(),path:projectPath,status:'资料待导入',template,projectType,paperTemplate:projectType==='math'?math.paperTemplate:'正大杯'};
        if(!state.projects.some(p=>pathsEqual(p.path,projectPath)))state.projects.unshift(project);
        renderProjects();
      }
      const projectConfig={projectType,paperTemplate:projectType==='math'?math.paperTemplate:'正大杯',lang:projectType==='math'?math.lang:defaults.lang,group:projectType==='math'?math.group:defaults.group,team:projectType==='math'?math.team:defaults.team,model:projectType==='math'?math.model:'',outDir:projectType==='math'?math.outDir:'',envCheck:projectType==='math'?math.envCheck:false,autoOpen:projectType==='math'?math.autoOpen:false};
      saveProjectConfig(projectPath,projectConfig);
      await persistProjectPreferences(projectPath, projectType==='math'?math:defaults);
      if(draft.files.length){
        const attached=await api.averisWorkbench('projectAttach',{path:projectPath,files:draft.files.map(file=>({path:file.path,kind:file.kind==='data'?'data':'problem'}))});
        if(!current())return;if(!attached?.success)throw Error((attached?.error||'附件导入失败')+'。项目与未导入的附件草稿已保留，可重试。');
      }
      state.draft=emptyDraft();saveLocalDraft();
      if(!runNow){
        state.busy=false;activateProject(projectPath);notice('项目已保存。需要时打开项目再开始运行。','success');return;
      }
      const prompt=[draft.material.trim(),draft.goal.trim()?'期望成果：'+draft.goal.trim():'',source==='agent'?'数据策略：遵循系统网络设置，只检索可核验公开资料并记录来源。不得编造数据；关键材料缺失时先完成独立部分，并在最终回答末尾使用 AVERIS_NEEDS_DATA_V1 协议说明缺项。':'数据策略：仅使用用户提供材料，不进行 Agent 外联网；材料缺失时先完成独立部分，并在最终回答末尾使用 AVERIS_NEEDS_DATA_V1 协议说明缺项；不得把模拟数据冒充真实数据。'].filter(Boolean).join('\n\n');
      const task={prompt,mode:draft.initialMode==='discussion'?'discussion':'solve',source,fileCount:draft.files.length,clientRunId:crypto.randomUUID?crypto.randomUUID():'av-'+Date.now()+'-'+Math.random().toString(16).slice(2)};
      await savePendingTask(projectPath,task);
      state.pendingTaskDurable={...task,projectPath};activateProject(projectPath);state.busy=false;
      state.projectPreferences={lang:projectConfig.lang,group:projectConfig.group,team:projectConfig.team};
      await runPreflight(task);
    }catch(error){state.busy=false;notice(error.message||'新建项目失败','error');if(projectPath){state.draft={...draft,preparedPath:projectPath,preparedTemplate:template};saveLocalDraft();state.view='new';}else state.view='home';render();}
  }

  async function submitTask(prompt,mode=state.taskMode,source=state.source,meta={}){
    if(!prompt||!state.active?.path||state.busy)return false;
    if(state.run?.completionStatus==='TEAM_REVIEW_PENDING'&&!state.teamReviewCleared){state.inspectorTab='materials';togglePanel(true);notice('请先在「资料」中确认本阶段真实材料，再继续。','warning');return false;}
    const task={prompt,mode:['solve','resume','modify','discussion'].includes(mode)?mode:'solve',source:source==='local'?'local':'agent',fileCount:Number(meta.fileCount)||0,clientRunId:crypto.randomUUID?crypto.randomUUID():'av-'+Date.now()+'-'+Math.random().toString(16).slice(2)};
    return runPreflight(task);
  }

  async function runPreflight(task){
    if(!task||!state.active?.path||state.busy)return false;
    if(!window.AverisPreflight?.run){notice('预检模块缺失；本轮未启动。请重建 5.1 桌面版。','error');return false;}
    const projectPath=state.active.path,generation=state.generation,current=()=>generation===state.generation&&pathsEqual(state.active?.path,projectPath);
    state.preflight={status:'checking',checks:[],warnings:[],blockers:[],pendingTask:task};state.view='preflight';state.busy=true;render();
    try{await savePendingTask(projectPath,task);if(!current()||state.preflight?.pendingTask!==task)return false;state.pendingTaskDurable={...task,projectPath};}
    catch(error){if(!current())return false;state.preflight={status:'blocked',checks:[],warnings:[],blockers:[{label:'本机任务草稿',detail:error.message}],pendingTask:task};state.busy=false;render();return false;}
    try{
      const result=await window.AverisPreflight.run({api,path:projectPath,source:task.source,fileCount:task.fileCount,projectType:projectTypeOf(state.active),taskMode:task.mode});
      if(!current()||state.preflight?.pendingTask!==task)return false;
      state.connection=result.connection||state.connection;
      const checks=result.checks||[],warnings=result.warnings||[],blockers=result.blockers||[];
      if(blockers.some(item=>item.label==='模型连接')){state.pendingPrompt=task;state.preflight=null;state.busy=false;state.settingsSection='connection';state.view='settings';render();notice('请先连接并测试模型服务；项目和附件已保留。','warning');return false;}
      state.snapshot=result.snapshot||state.snapshot;state.run=result.snapshot?.run||state.run;
      if(blockers.length){state.preflight={status:'blocked',checks,warnings,blockers,pendingTask:task};state.busy=false;render();return false;}
      const needsNetworkChoice=task.source==='agent'&&result.globalNetwork!==true;
      if(needsNetworkChoice){state.preflight={status:'choice',checks,warnings,blockers:[],pendingTask:task};state.busy=false;render();return false;}
      if(warnings.length){state.preflight={status:'warnings',checks,warnings,blockers:[],pendingTask:task,needsNetworkChoice:false};state.busy=false;render();return false;}
      state.preflight={status:'ready',checks,warnings,blockers:[],pendingTask:task};render();
      await new Promise(resolve=>setTimeout(resolve,350));if(!current()||state.preflight?.pendingTask!==task)return false;
      state.preflight.status='starting';render();return launchTaskNow(task,state.connection);
    }catch(error){if(!current())return false;state.preflight={status:'blocked',checks:[],warnings:[],blockers:[{label:'预检失败',detail:error.message||'无法完成预检。'}],pendingTask:task};state.busy=false;render();return false;}
  }

  async function launchTaskNow(task,connection){
    if(!api.launchTask){state.busy=false;notice('桌面任务接口不可用。','error');render();return false;}
    if(!connection?.hasKey){state.busy=false;state.pendingPrompt=task;state.settingsSection='connection';state.view='settings';render();return false;}
    const projectPath=state.active?.path,generation=state.generation;if(!projectPath)return false;
    const current=()=>generation===state.generation&&pathsEqual(state.active?.path,projectPath);
    const runId=task.clientRunId,userMessage={role:'user',text:task.prompt,at:Date.now()};
    state.currentRunId=runId;state.knownRunByPath.set(projectPath,runId);state.eventSequence=0;state.busy=true;state.messages.push(userMessage);saveChat();state.preflight=null;state.view='home';renderHome();
    const defaults = solveConfigSnapshot();
    const projectConfig = { ...loadProjectConfig(projectPath), ...(state.active || {}) };
    const projectType = projectTypeOf(projectConfig);
    const selectedTemplate = projectType === 'survey' ? '正大杯' : String(projectConfig.paperTemplate || defaults.template || '自动识别');
    const selectedLang = projectConfig.lang === 'English' ? 'English' : (projectConfig.lang || defaults.lang);
    const selectedGroup = projectConfig.group === '研究生组' ? '研究生组' : (projectConfig.group || defaults.group);
    const selectedTeam = String(projectConfig.team ?? defaults.team ?? '').trim().slice(0, 24);
    const preferences = state.projectPreferences || {};
    const taskMode=task.mode;
    const config={
      useStoredConnection:true,apiBase:connection.apiBase,apiModel:projectConfig.model||connection.apiModel,apiFormat:connection.apiFormat,
      connectionRevision:connection.connectionRevision,clientRunId:runId,taskMode,
      discussionMode:taskMode==='discussion',dataSource:task.source,
      _taskType:taskMode==='modify'?'modify':'solve',resumeExisting:taskMode==='resume',
      template:selectedTemplate,lang:preferences.lang||selectedLang,
      group:preferences.group||selectedGroup,team:preferences.team||selectedTeam,
      writingLang:(preferences.lang||selectedLang)==='English'?'en':'zh',
      envCheck:projectType==='survey'?false:(typeof projectConfig.envCheck==='boolean'?projectConfig.envCheck:defaults.envCheck),
      autoOpen:projectType==='survey'?false:(typeof projectConfig.autoOpen==='boolean'?projectConfig.autoOpen:defaults.autoOpen),
      outDir:projectType==='survey'?'':(projectConfig.outDir || defaults.outDir)
    };
    await persistProjectPreferences(projectPath, { ...defaults, lang:config.lang, group:config.group, team:config.team });
    try{
      const result=await api.launchTask(projectPath,config,task.prompt,taskMode==='modify');
      if(!result?.success)throw Error(result?.error||'内核未确认任务启动');
      await clearPendingTask(projectPath);
      if(current()){state.busy=true;updateProjectStatus(projectPath,{status:'running'});}
      return true;
    }catch(error){
      try{await savePendingTask(projectPath,task);}catch(_){}
      if(current()){state.busy=false;const i=state.messages.indexOf(userMessage);if(i>=0)state.messages.splice(i,1);state.pendingTaskDurable={...task,projectPath};saveChat();notice(error.message||'任务启动失败；任务草稿已保留。','error');renderHome();}
      return false;
    }
  }

  async function continueAfterMaterial(){
    if(state.busy||state.run?.status!=='waiting_material')return;
    const items=state.run.missingItems||[];
    const prompt='用户已补充或核对当前材料。请继续原求解会话，只处理剩余部分；若仍有缺项，请按 AVERIS_NEEDS_DATA_V1 协议重新列出。'+(items.length?'\n\n此前缺项：\n'+items.map(x=>typeof x==='string'?x:[x.item,x.reason,x.howToObtain].filter(Boolean).join('：')).join('\n'):'');
    await submitTask(prompt,'resume',state.run.dataSource||state.source);
  }
  async function attachToActiveProject(){
    if(state.attachBusy||!state.active?.path||state.busy)return;
    if(!api.openFileDialog||!api.averisWorkbench)return notice('当前环境无法选择或导入本机文件。','warning');
    const projectPath=state.active.path,generation=state.generation,current=()=>generation===state.generation&&pathsEqual(state.active?.path,projectPath);state.attachBusy=true;
    try{const result=await api.openFileDialog({properties:['openFile','multiSelections'],title:'选择补充到当前项目的资料'});if(!current())return;const files=Array.isArray(result)?result:result?.filePaths||[];if(!files.length)return;
      const attached=await api.averisWorkbench('projectAttach',{path:projectPath,files:files.map(filePath=>({path:filePath,kind:'data'}))});if(!current())return;if(!attached?.success)throw Error(attached?.error||'附件导入失败');notice('资料已导入当前项目；请核对后继续求解。','success');await loadRunState(generation);
    }catch(error){if(current())notice('补充资料失败：'+error.message,'error');}finally{if(generation===state.generation)state.attachBusy=false;}
  }

  async function continueRun(){
    if(state.busy||!state.active?.path)return;
    if(state.run?.status==='waiting_user'&&!state.teamReviewCleared){state.inspectorTab='materials';togglePanel(true);return notice('请先在资料检查器中完成当前阶段材料确认。','warning');}
    const mode=state.run?.completionStatus==='TEAM_REVIEW_PENDING'||state.run?.status==='waiting_user'?'resume':state.run?.status==='finished'?'modify':'resume';
    const prompt=mode==='resume'?'继续原求解会话，从上次停止的位置完成剩余部分。先检查现有成果，不要重复已完成计算。':'按我的要求修改现有成果。保留原始输入，先检查版本并说明受影响文件。';
    await submitTask(prompt,mode,state.run?.dataSource||state.source);
  }



  function sendMessage() {
    const input=$('#avInput'), text=input?.value.trim(), generation=state.generation;
    if (!text || state.busy) return;
    submitTask(text,state.taskMode,state.source).then(ok=>{if(!ok||generation!==state.generation)return;const current=$('#avInput');if(current?.value.trim()===text){current.value='';resizeComposerInput(current);}});
  }

  async function submitPendingPrompt() {
    const pending=state.pendingPrompt; if(!pending)return;
    state.pendingPrompt=null; state.view='home'; render();
    await submitTask(pending.prompt,pending.mode,pending.source,pending.meta||{});
  }

  function render() {
    if (!root) return;
    if (state.view !== 'settings' && state.settingsDispose) { state.settingsDispose(); state.settingsDispose=null; }
    if (state.view === 'new') renderNew();
    else if (state.view === 'settings') renderSettings();
    else if (state.view === 'profile') renderProfile();
    else if (state.view === 'usage') renderUsage();
    else if (state.view === 'preflight') renderPreflight();
    else if (state.view === 'library') renderLibrary();
    else if (!state.projects.length) renderWelcome();
    else renderHome();
    renderProjects();
  }
  function renderProjects() {
    const host=$('#avProjects');if(!host)return;
    const list=state.projects.filter(project=>!state.query||project.name.toLowerCase().includes(state.query));
    const rank=new Map(state.recentProjects.map((path,index)=>[path,index]));
    const sort=(a,b)=>(rank.get(projectPathKey(a.path))??9999)-(rank.get(projectPathKey(b.path))??9999)||a.name.localeCompare(b.name);
    const favorite=list.filter(project=>state.favorites.has(projectPathKey(project.path))).sort(sort);
    const recent=list.filter(project=>!state.favorites.has(projectPathKey(project.path))).sort(sort);
    const collapsed=!state.projectsExpanded&&!state.query;
    let favoriteVisible=collapsed?favorite.slice(0,3):favorite.slice();
    let recentVisible=collapsed?recent.slice(0,5):recent.slice();
    const active=state.active&&!state.query?list.find(project=>pathsEqual(project.path,state.active.path)):null;
    if(active){
      if(state.favorites.has(projectPathKey(active.path))&&!favoriteVisible.some(project=>pathsEqual(project.path,active.path))) favoriteVisible=[active,...favoriteVisible].slice(0,3);
      if(!state.favorites.has(projectPathKey(active.path))&&!recentVisible.some(project=>pathsEqual(project.path,active.path))) recentVisible=[active,...recentVisible].slice(0,5);
    }
    const visibleCount=favoriteVisible.length+recentVisible.length;
    const hiddenCount=Math.max(0,list.length-visibleCount);
    const row=project=>{
      const key=projectPathKey(project.path),pinned=state.favorites.has(key),activeProject=pathsEqual(state.active?.path,project.path),statusKey=projectStatusKey(project.status),templateLabel=project.paperTemplate||project.template;
      return `<div class="av-project-row"><button class="av-project ${activeProject?'active':''}" data-project="${escapeHtml(project.path)}" aria-current="${activeProject?'page':'false'}"><span class="av-project-main"><span class="av-project-name">${escapeHtml(project.name)}</span><span class="av-project-meta"><span class="av-project-status" data-status="${statusKey}"><i aria-hidden="true"></i>${escapeHtml(projectStatusLabel(project.status))}</span><span class="av-project-template">${escapeHtml(templateLabel||'项目')}</span></span></span></button><button class="av-project-favorite ${pinned?'active':''}" data-project-favorite="${escapeHtml(project.path)}" aria-label="${pinned?'取消收藏':'收藏'} ${escapeHtml(project.name)}" aria-pressed="${pinned}" title="${pinned?'取消收藏':'收藏项目'}">${icon('star',15)}</button></div>`;
    };
    const heading=`<div class="av-project-heading"><span>项目</span><span class="av-project-count">${list.length}</span></div>`;
    const sections=`${favoriteVisible.length?`<section class="av-project-section" aria-labelledby="avFavoritesLabel"><h2 id="avFavoritesLabel" class="av-project-section-label">已收藏 <span>${favorite.length}</span></h2>${favoriteVisible.map(row).join('')}</section>`:''}${recentVisible.length?`<section class="av-project-section" aria-labelledby="avRecentLabel"><h2 id="avRecentLabel" class="av-project-section-label">最近项目 <span>${recent.length}</span></h2>${recentVisible.map(row).join('')}</section>`:''}`;
    const toggle=hiddenCount?`<button type="button" class="av-project-list-toggle" data-action="toggle-project-list" aria-expanded="false">显示其余 ${hiddenCount} 个项目 <span aria-hidden="true">⌄</span></button>`:state.projectsExpanded&&!state.query&&list.length>5?`<button type="button" class="av-project-list-toggle" data-action="toggle-project-list" aria-expanded="true">收起项目列表 <span aria-hidden="true">⌃</span></button>`:'';
    host.innerHTML=`${heading}${list.length?sections+(state.query?'':toggle):`<p class="av-empty-small">${state.query?'没有符合条件的项目':'新建一个项目，开始研究。'}</p>`}`;
  }

  function renderPreflight(){
    const pre=state.preflight||{status:'checking',checks:[],warnings:[],blockers:[]};
    const rows=[...(pre.checks||[]),...(pre.warnings||[]),...(pre.blockers||[])];
    const heading=pre.status==='checking'?'正在检查项目':pre.status==='ready'?'审核通过':pre.status==='starting'?'正在启动 Agent':pre.status==='choice'?'联网检索不可用':pre.status==='warnings'?'请确认预检提示':'需要处理的问题';
    const body=rows.length?rows.map(item=>`<li class="av-check ${escapeHtml(item.status||'warning')}"><span class="av-check-mark">${item.status==='ok'?'✓':item.status==='error'?'!':'·'}</span><div><strong>${escapeHtml(item.label||'检查项')}</strong><p>${escapeHtml(item.detail||'')}</p></div></li>`).join(''):'<li class="av-check"><span class="av-check-mark">·</span><div><strong>正在读取模型、项目和运行环境信息</strong><p>如需可用性检查，仅发送最小连接探针，不附带项目材料。</p></div></li>';
    let actions='';
    if(pre.status==='choice') actions='<button class="av-ghost" data-action="cancel-preflight">取消本轮</button><button class="av-primary" data-action="continue-offline">离线继续</button>';
    else if(pre.status==='warnings') actions='<button class="av-ghost" data-action="cancel-preflight">取消本轮</button><button class="av-primary" data-action="continue-warnings">确认提示并继续</button>';
    else if(pre.status==='blocked') actions='<button class="av-ghost" data-action="cancel-preflight">取消任务草稿</button><button class="av-ghost" data-action="edit-project-after-preflight">回项目补充资料</button><button class="av-primary" data-action="retry-preflight">重新检查</button>';
    $('#avMain').innerHTML=`<div class="av-page"><header class="av-page-head"><div><span class="av-kicker">启动检查</span><h1>${heading}</h1><p>检查通过后自动启动；仅发送最小连接探针，不发送项目材料；审核通过才提交任务。</p></div><button class="av-icon" data-action="cancel-preflight" aria-label="取消">${icon('close')}</button></header><section class="av-preflight-card"><ul>${body}</ul>${actions?`<footer>${actions}</footer>`:''}</section></div>`;
  }

  function renderWelcome() {
    const promptInput=$('#avWelcomePrompt'),promptValue=promptInput?.value,hadPromptFocus=!!promptInput&&document.activeElement===promptInput;
    const suggestions=[
      ['先梳理研究问题','请先帮我梳理研究问题、目标与需要补充的材料。'],
      ['我有赛题或数据','我会提供赛题与数据，请先核对材料口径和研究任务。'],
      ['我想检查已有成果','请根据我的目标建议需要形成的成果与核验方式。']
    ];
    const files=state.draft.files||[];
    $('#avMain').innerHTML=`<section class="av-welcome-page"><div class="av-welcome-center"><h1>今天，想推进什么研究？</h1><p>点击建议会先填入输入框，可修改后再继续。</p><div class="av-welcome-suggestions" aria-label="开始方式">${suggestions.map(([label,prompt])=>`<button class="av-welcome-suggestion" data-action="suggest-prompt" data-prompt="${escapeHtml(prompt)}"><span>${escapeHtml(label)}</span><span class="av-suggestion-arrow" aria-hidden="true">↗</span></button>`).join('')}</div></div><div class="av-welcome-composer"><div class="av-composer-context"><span class="av-composer-project">${icon('folder',14)}<strong>新项目草稿</strong></span><span class="av-composer-source">尚未创建</span></div><div class="av-source-row" role="radiogroup" aria-label="研究资料来源"><label class="av-source-option" title="允许 Agent 检索公开资料，遵循系统网络设置。"><input type="radio" name="source" value="agent" ${state.source==='agent'?'checked':''}><span><strong>联网检索</strong><small>遵循系统网络设置</small></span></label><label class="av-source-option" title="不启用 Agent 外网检索，继续使用你添加的资料。"><input type="radio" name="source" value="local" ${state.source==='local'?'checked':''}><span><strong>仅本机资料</strong><small>不检索外网</small></span></label></div><p id="avWelcomeSourceHint" class="av-source-help" role="status">${escapeHtml(welcomeSourceHint())}</p><textarea id="avWelcomePrompt" name="material" rows="2" placeholder="写下你想解决的问题或研究目标" aria-label="研究问题或任务描述"></textarea><div class="av-file-actions"><button class="av-ghost" data-action="welcome-attach">${icon('upload',15)} 添加资料</button><span>${files.length?`${files.length} 个文件已添加`:'赛题、数据或参考文档'}</span></div>${files.length?`<div class="av-files">${files.map((file,index)=>`<span class="av-file-chip">${escapeHtml(file.name)}<button data-action="remove-file" data-index="${index}" aria-label="移除 ${escapeHtml(file.name)}">${icon('close',13)}</button></span>`).join('')}</div>`:''}<div class="av-welcome-composer-footer"><span>下一步检查项目设置，确认后才开始运行。</span><div><button class="av-primary av-hero-btn" data-action="welcome-start">下一步：设置项目 ${icon('open',14)}</button></div></div></div></section>`;
    const nextInput=$('#avWelcomePrompt');if(nextInput&&promptValue!==undefined){nextInput.value=promptValue;if(hadPromptFocus)nextInput.focus();}
    resizeComposerInput(nextInput);
  }

  function welcomeSourceHint() {
    return state.source === 'local'
      ? '不启用 Agent 外网检索；已添加资料会交给当前模型分析。'
      : 'Agent 可检索公开资料，是否联网遵循系统设置。已添加资料会交给当前模型分析。';
  }
  function renderProfile() {
    const profile=localProfile();
    $('#avMain').innerHTML=`<div class="av-page av-profile-page"><header class="av-page-head"><div><span class="av-kicker">本机资料</span><h1>个人资料</h1><p>管理此设备上的显示名称；这里不是服务商账户。</p></div><button class="av-icon" data-action="cancel-profile" aria-label="返回">${icon('close')}</button></header><section class="av-profile-hero"><button type="button" class="av-profile-avatar" data-action="pick-profile-avatar" aria-label="更换本机头像" title="更换本机头像">${profileMark(30)}<span class="av-profile-spark">${icon('spark',12)}</span></button><div class="av-profile-summary"><span class="av-profile-eyebrow">AVERIS · LOCAL PROFILE</span><h2>${escapeHtml(profile.name||'尚未设置显示名称')}</h2><p>本机显示资料 · 不会同步到云端</p><button type="button" class="av-profile-link" data-action="pick-profile-avatar">更换头像</button>${profile.avatar?'<button type="button" class="av-profile-link" data-action="remove-profile-avatar">移除头像</button>':''}</div></section><section class="av-profile-card"><div class="av-profile-card-heading"><span class="av-profile-icon">${icon('profile',18)}</span><div><h2>显示名称</h2><p>仅保存在这台电脑，不会发送给模型。</p></div></div><label class="av-profile-field"><span>名称</span><input id="avDisplayName" maxlength="40" autocomplete="nickname" value="${escapeHtml(profile.name)}" placeholder="输入一个显示名称"></label><div class="av-profile-actions"><span>最多 40 个字符</span><div><button class="av-s-secondary" data-action="cancel-profile">返回</button><button class="av-primary" data-action="save-profile">保存资料</button></div></div><input type="file" id="avProfileAvatarInput" accept="image/png,image/jpeg,image/webp" hidden></section><section class="av-profile-separate"><div><span class="av-profile-icon">${icon('usage',18)}</span><div><h2>用量统计单独查看</h2><p>本机记录的任务与 Token 使用情况，与个人资料分开呈现。</p></div></div><button class="av-ghost" data-action="usage">查看用量统计 ${icon('open',14)}</button></section><p class="av-profile-privacy">Averis 不提供云端个人账户。模型 API 密钥保存在系统安全存储中；服务商配额与账单需在服务商处查看。</p></div>`;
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
    $('#avMain').innerHTML=`<div class="av-page av-usage-page"><header class="av-page-head"><div><span class="av-kicker">本机记录</span><h1>用量统计</h1><p>任务与 Token 使用情况来自本机记录，不代表服务商剩余额度。</p></div><div class="av-usage-head-actions"><button class="av-ghost av-usage-refresh" data-action="refresh-usage">${icon('refresh',15)} 刷新</button><button class="av-icon" data-action="cancel-profile" aria-label="返回工作区" title="返回工作区">${icon('close')}</button></div></header><div id="avUsageContent" class="av-usage-content" aria-live="polite"></div></div>`;
    renderUsageContent();
  }
  function renderUsageContent() {
    const host=$('#avUsageContent');if(!host)return;
    const data=state.usage;
    if(!data||data.status==='loading') { host.innerHTML=`<div class="av-usage-state"><span class="av-usage-loader" aria-hidden="true"></span><p>正在读取本机用量记录…</p></div>`;return; }
    if(data.status!=='ready') { host.innerHTML=`<section class="av-usage-state av-usage-empty"><span class="av-usage-empty-icon">${icon('usage',24)}</span><h2>${escapeHtml(data.title||'本机用量暂不可用')}</h2><p>${escapeHtml(data.message||'无法读取记录；不会用演示数字替代真实用量。')}</p><button class="av-ghost" data-action="refresh-usage">${icon('refresh',15)} 重试</button></section>`;return; }
    const totals=data.totals, week=data.week, days=Object.keys(data.daily).filter(day=>data.daily[day].input+data.daily[day].output+data.daily[day].tasks>0).length;
    const terminal=data.tasks.filter(task=>['completed','failed','interrupted','cancelled'].includes(task.statusKey)), done=terminal.filter(task=>task.statusKey==='completed').length;
    const completion=terminal.length?Math.round(done/terminal.length*100)+'%':'—';
    const cards=[
      ['spark','累计任务',String(totals.tasks),'近 7 天新增 '+week.tasks+' 个'],
      ['usage','累计 Token',formatUsageTokens(totals.input+totals.output),'输入 '+formatUsageTokens(totals.input)+' · 输出 '+formatUsageTokens(totals.output)],
      ['chart','近 7 天 Token',formatUsageTokens(week.input+week.output),'输入 '+formatUsageTokens(week.input)+' · 输出 '+formatUsageTokens(week.output)],
      ['check','任务完成率',completion,terminal.length?'最近 '+terminal.length+' 条已结束任务':'暂无已结束任务']
    ];
    const max=Math.max(1,...week.rows.map(row=>row.input+row.output));
    const bars=week.rows.map((row,index)=>{
      const total=row.input+row.output, height=total?Math.max(4,total/max*100):0, inPart=total?row.input/total*100:0, outPart=total?row.output/total*100:0;
      const day=row.date.slice(5).replace('-','/');
      return `<div class="av-usage-column" style="--bar-order:${index}" title="${day} · 输入 ${formatUsageTokens(row.input)} · 输出 ${formatUsageTokens(row.output)}"><div class="av-usage-bar-area"><div class="av-usage-stack" style="height:${height}%"><i class="av-usage-input" style="height:${inPart}%"></i><i class="av-usage-output" style="height:${outPart}%"></i></div></div><span>${day}</span></div>`;
    }).join('');
    host.innerHTML=`<div class="av-usage-metrics">${cards.map(([ico,label,value,sub])=>`<article class="av-usage-metric"><span class="av-usage-metric-icon">${icon(ico,18)}</span><span class="av-usage-metric-label">${label}</span><strong>${value}</strong><small>${sub}</small></article>`).join('')}</div><section class="av-usage-chart-card"><header><div><span class="av-profile-eyebrow">ACTIVITY</span><h2>近 7 天用量</h2><p>${days} 天有本机记录</p></div><div class="av-usage-legend"><span><i class="av-usage-input"></i>输入</span><span><i class="av-usage-output"></i>输出</span></div></header><div class="av-usage-chart">${bars}</div></section><p class="av-usage-footnote">仅汇总 Averis 本机记录的输入 / 输出 Token 与任务状态；不代表模型服务商配额、余额或账单。</p>`;
  }
  async function loadUsageStats() {
    const generation=++state.usageGeneration;
    state.usage={status:'loading'};renderUsageContent();
    const finish=value=>{if(generation!==state.usageGeneration||state.view!=='usage')return;state.usage=value;renderUsageContent();};
    if(typeof api.getUsageStats!=='function') { finish({status:'unavailable',title:'桌面端才可读取用量',message:'当前预览没有本机模型调用记录；为避免误导，不显示演示数据。'});return; }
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
    } catch(error) { finish({status:'unavailable',title:'无法读取用量记录',message:error.message||'本机用量暂不可用。'}); }
  }

  function renderNew() {
    const d=state.draft, type=projectTypeOf(d), survey=type==='survey', defaults=solveConfigSnapshot(), math=draftMathConfig(d,defaults);
    const modelOptions=[math.model,...(window.AverisApp?.modelProviders?.()||[]).flatMap(provider=>(provider.models||[]).map(model=>model.id))].filter(Boolean).filter((value,index,list)=>list.indexOf(value)===index);
    const files=(d.files||[]).map((file,index)=>`<span class="av-file-chip"><small>${file.kind==='data'?'数据':'题目'}</small>${escapeHtml(file.name)}<button data-action="remove-file" data-index="${index}" aria-label="移除 ${escapeHtml(file.name)}">${icon('close',13)}</button></span>`).join('');
    const source=`<div class="av-source-row" role="radiogroup" aria-label="研究资料来源"><label class="av-source-option" title="允许 Agent 检索公开资料，遵循系统网络设置。"><input type="radio" name="source" value="agent" ${state.source==='agent'?'checked':''}><span><strong>联网检索</strong><small>遵循系统网络设置</small></span></label><label class="av-source-option" title="不启用 Agent 外网检索，继续使用你添加的资料。"><input type="radio" name="source" value="local" ${state.source==='local'?'checked':''}><span><strong>仅本机资料</strong><small>不检索外网</small></span></label></div>`;
    const typeCard=`<section class="av-card av-project-type-card"><span class="av-step">01</span><div class="av-card-body"><h2>先选择工作类型</h2><p>数学建模和正大杯市场调查使用不同的资料审核与求解流程。</p><div class="av-type-options" role="radiogroup" aria-label="项目工作类型"><label class="av-type-option ${!survey?'selected':''}"><input type="radio" name="projectType" value="math" ${!survey?'checked':''}><span><strong>数学建模</strong><small>赛题、数据、论文和求解配置</small></span></label><label class="av-type-option ${survey?'selected':''}"><input type="radio" name="projectType" value="survey" ${survey?'checked':''}><span><strong>正大杯 / 市场调查</strong><small>问卷、调查材料和团队阶段确认</small></span></label></div></div></section>`;
    const configCard=survey
      ? `<section class="av-card av-survey-config"><span class="av-step">03</span><div class="av-card-body"><h2>正大杯阶段确认</h2><p>按照调查阶段核对题目、数据、规则材料和团队文件，确认材料后再进入下一阶段。每次确认都会记录本机文件的 SHA-256。</p><div class="av-survey-stage-list"><span>1. 题目与调查目标</span><span>2. 问卷与调查数据</span><span>3. 规则材料与团队文件</span></div><p class="av-field-help">正大杯项目会使用市场调查专用提示和资料检查流程。</p></div></section>`
      : `<section class="av-card av-math-config"><span class="av-step">03</span><div class="av-card-body"><h2>数学建模配置</h2><p>这些设置只用于当前数学建模项目，创建后仍可从项目里的“求解配置”调整。</p><div class="av-config-grid"><label><span>赛题模板</span><select name="paperTemplate" aria-label="赛题模板">${mathTemplateOptions(math.paperTemplate).map(name=>`<option value="${escapeHtml(name)}" ${name===math.paperTemplate?'selected':''}>${escapeHtml(name)}</option>`).join('')}</select></label><label><span>参赛组别</span><select name="group" aria-label="参赛组别"><option value="本科组" ${math.group==='本科组'?'selected':''}>本科组</option><option value="研究生组" ${math.group==='研究生组'?'selected':''}>研究生组</option></select></label><label><span>论文语言</span><select name="lang" aria-label="论文语言"><option value="中文" ${math.lang==='中文'?'selected':''}>中文</option><option value="English" ${math.lang==='English'?'selected':''}>English</option></select></label><label><span>队伍号</span><input name="team" maxlength="24" value="${escapeHtml(math.team)}" placeholder="如 202601234"></label><label><span>求解模型</span><select name="model" aria-label="求解模型">${modelOptions.length?modelOptions.map(model=>`<option value="${escapeHtml(model)}" ${model===math.model?'selected':''}>${escapeHtml(model)}</option>`).join(''):'<option value="">使用当前连接模型</option>'}</select></label><label class="av-config-wide"><span>论文生成路径</span><div class="av-inline-field"><input name="outDir" value="${escapeHtml(math.outDir)}" placeholder="默认：应用数据目录 / workspace"><button type="button" class="av-ghost" data-action="pick-output-dir">选择…</button></div></label></div><div class="av-switches"><label><input type="checkbox" name="envCheck" ${math.envCheck?'checked':''}> <span><strong>求解前环境自检</strong><small>提交前检查 Python、XeLaTeX 和 Pandoc。</small></span></label><label><input type="checkbox" name="autoOpen" ${math.autoOpen?'checked':''}> <span><strong>完成后打开输出目录</strong><small>任务完成后打开论文生成位置。</small></span></label></div></div></section>`;
    const materialStep=survey?'04':'04';
    const materialHelp=survey?'添加题目、问卷、调查数据和规则材料。阶段确认会在项目检查器中继续。':'题目材料和数据分开添加，文件类型会保留在项目资料中。';
    const materialButtons=survey?`<button class="av-ghost" data-action="attach" data-kind="problem">${icon('upload',15)} 添加调查材料</button><button class="av-ghost" data-action="attach-data">${icon('upload',15)} 添加调查数据</button>`:`<button class="av-ghost" data-action="attach" data-kind="problem">${icon('upload',15)} 添加题目</button><button class="av-ghost" data-action="attach-data">${icon('upload',15)} 添加数据</button>`;
    const modeStep=survey?'06':'06';
    const modeCard=`<section class="av-card av-initial-mode"><span class="av-step">${modeStep}</span><div class="av-card-body"><h2>首次进入项目时</h2><p>你可以先让 Agent 执行任务，也可以只讨论方案和材料，不修改项目文件。</p><div class="av-source-row"><label><input type="radio" name="initialMode" value="solve" ${d.initialMode!=='discussion'?'checked':''}> 执行任务</label><label><input type="radio" name="initialMode" value="discussion" ${d.initialMode==='discussion'?'checked':''}> 只读讨论</label></div></div></section>`;
    $('#avMain').innerHTML=`<div class="av-page"><header class="av-page-head"><div><h1>新建项目 · ${survey?'正大杯 / 市场调查':'数学建模'}</h1><p>${survey?'先准备调查材料，再按阶段确认。':'按小白也能看懂的顺序完成数学建模设置。'} 每一步都可以返回修改。</p></div><button class="av-icon" data-action="cancel-new" aria-label="返回">${icon('close')}</button></header><div class="av-form">${typeCard}<section class="av-card"><span class="av-step">02</span><div class="av-card-body"><h2>项目名称</h2><input name="title" maxlength="100" placeholder="例如：校园低碳消费调查" value="${escapeHtml(d.title)}"></div></section>${configCard}<section class="av-card"><span class="av-step">${materialStep}</span><div class="av-card-body"><h2>${survey?'调查材料':'题目和数据'}</h2><p>${materialHelp}</p>${source}<textarea name="material" rows="5" placeholder="粘贴${survey?'调查题目、研究目标或规则':'赛题、研究问题或额外限制'}">${escapeHtml(d.material)}</textarea><div class="av-file-actions" data-dropzone>${materialButtons}<span>附件会导入到新项目，也可以拖放到这里</span></div><div class="av-files">${files}</div></div></section><section class="av-card"><span class="av-step">05</span><div class="av-card-body"><h2>期望成果</h2><textarea name="goal" rows="3" placeholder="例如：${survey?'调查报告、问卷分析和结论':'完整论文、代码、图表和支撑材料'}">${escapeHtml(d.goal)}</textarea></div></section>${modeCard}<div class="av-form-foot"><span>可以先保存项目，之后再连接模型或开始运行。</span><div><button class="av-ghost" data-action="save-draft" ${state.busy?'disabled':''}>保存项目，稍后运行</button><button class="av-primary" data-action="start" ${state.busy?'disabled':''}>${icon('spark',16)} 检查设置并运行</button></div></div></div></div>`;
  }
  function statusInfo() {
    const r=state.run||{};
    if(state.busy || r.status==='running')return {label:'运行中',cls:'running'};
    if(r.completionStatus==='TEAM_REVIEW_PENDING' || r.status==='waiting_user')return {label:'待团队确认',cls:'warning'};
    if(r.status==='waiting_material')return {label:'待补充材料',cls:'warning'};
    if(r.status==='interrupted')return {label:'运行中断',cls:'warning'};
    if(r.status==='stopped')return {label:'已停止',cls:'neutral'};
    if(r.status==='failed' || r.completionStatus==='INCOMPLETE')return {label:'需要处理',cls:'error'};
    if(r.status==='finished')return {label:'执行结束·待核查',cls:'warning'};
    return {label:'就绪',cls:'neutral'};
  }
  function renderComposer() {
    const teamBlocked=!!(state.run?.completionStatus==='TEAM_REVIEW_PENDING'&&!state.teamReviewCleared);
    const modePicker=state.run?`<label class="av-composer-mode"><span class="av-sr-only">下一步任务模式</span><select name="taskMode" aria-label="下一步任务模式" ${state.busy||teamBlocked?'disabled':''}><option value="resume" ${state.taskMode==='resume'?'selected':''}>继续求解</option><option value="modify" ${state.taskMode==='modify'?'selected':''}>修改成果</option><option value="discussion" ${state.taskMode==='discussion'?'selected':''}>只读讨论</option></select></label>`:`<span class="av-composer-mode is-static">${icon('spark',14)} 执行任务</span>`;
    const placeholder=state.run?.status==='waiting_material'?'补充说明（缺失材料可通过添加资料）…':state.taskMode==='resume'?'描述要继续完成的求解要求…':state.taskMode==='modify'?'描述希望修改的成果…':'描述任务…';
    const projectName=state.active?.name||'当前项目';
    const sourceLabel=(state.run?.dataSource||state.source)==='local'?'仅本机资料':'Agent 联网检索';
    const taskLabel=state.run?.status==='waiting_material'?'补充任务说明':state.run?'继续或修改当前任务':'研究任务';
    return `<div class="av-composer-wrap"><div class="av-composer"><div class="av-composer-context"><span class="av-composer-project">${icon('folder',14)}<strong>${escapeHtml(projectName)}</strong></span><span class="av-composer-source">${escapeHtml(sourceLabel)}</span></div><label class="av-sr-only" for="avInput">${taskLabel}</label><textarea id="avInput" rows="2" placeholder="${escapeHtml(placeholder)}" ${teamBlocked?'disabled':''}></textarea><div class="av-composer-footer"><div class="av-composer-tools"><button class="av-attach-tool" data-action="attach-active" aria-label="添加资料到当前项目" title="添加资料" ${!state.active?.path?'disabled':''}>${icon('add',15)}<span>添加资料</span></button>${modePicker}</div><div class="av-composer-actions"><span class="av-composer-note">${teamBlocked?'需先完成本阶段团队材料确认。':'Enter 发送 · Shift+Enter 换行'}</span>${state.busy?`<button class="av-stop" data-action="stop">${icon('stop',15)} 停止</button>`:`<button class="av-primary av-send" data-action="send" ${teamBlocked?'disabled':''}>${icon('send',15)} ${state.taskMode==='resume'?'继续':'发送'}</button>`}</div></div></div></div>`;
  }

  function togglePanel(force) {
    state.panel=typeof force==='boolean'?force:!state.panel;
    const host=$('#avInspector'); host.hidden=!state.panel;
    if(state.panel)renderPanel(); else if(state.inspectorHandle?.dispose){state.inspectorHandle.dispose();state.inspectorHandle=null;}
  }
  function renderPanel() {
    const host=$('#avInspector');
    if(!state.snapshot){loadRunState();}
    if(window.AverisInspector?.mount) {
      state.inspectorHandle?.dispose?.();
      state.inspectorHandle=window.AverisInspector.mount(host,{
        api,project:state.active,snapshot:state.snapshot,tab:state.inspectorTab,busy:state.busy,
        close:()=>togglePanel(false),expand:()=>host.classList.toggle('expanded'),
        editor:()=>openClassicEditor(),refresh:async()=>{const r=await loadRunState();return r;},
        reference:relative=>{const input=$('#avInput');if(input){input.value=(input.value?input.value+'\n\n':'')+'请检查项目文件：'+relative+'\n';resizeComposerInput(input);input.focus();}togglePanel(false);},
        attach:()=>attachToActiveProject(),confirmed:()=>{state.teamReviewCleared=true;loadRunState();},notice,esc:escapeHtml,icon
      });
      return;
    }
    host.innerHTML=`<header><h2>成果与项目文件</h2><button class="av-icon" data-action="close-panel">${icon('close')}</button></header><div class="av-panel-empty">${icon('folder',30)}<p>检查器模块尚不可用。可以在经典编辑器中打开项目。</p><button class="av-ghost" data-action="editor">打开编辑器</button></div>`;
  }

  function renderSettings() {
    if (state.settingsDispose) return;
    if(window.AverisSettings?.mount) {
      state.settingsDispose=window.AverisSettings.mount($('#avMain'),{
        api,connection:state.connection,firstRun:!state.connection?.hasKey,section:state.settingsSection,appearance:state.appearance,onAppearanceChange:(value)=>{state.appearance=value;state.theme=document.body.dataset.theme||'light';api.setTitleBarTheme?.(state.theme);},
        onSaved:connection=>{state.connection=connection;$('#avModel').textContent=connection?.apiModel||'设置模型';queueMicrotask(()=>{if(state.view!=='settings')return;state.settingsDispose?.();state.settingsDispose=null;if(state.pendingPrompt)submitPendingPrompt();else{state.view=state.active?'home':'welcome';render();}});},
        back:()=>{state.view=state.active?'home':'welcome';render();},classic:showClassic,theme:()=>handleAction('theme'),notice,esc:escapeHtml,icon
      });
    } else $('#avMain').innerHTML='<div class="av-page"><h1>连接模型</h1><p>当前版本缺少连接向导模块，请重启 Averis 后重试。</p><button class="av-ghost" data-action="cancel-profile">返回工作区</button></div>';
  }
  async function submitPendingPrompt(){const p=state.pendingPrompt;state.pendingPrompt=null;state.view='home';render();await submitTask(p.prompt,p.mode||p.modifyMode,p.source,p.meta||{});}
  function renderLibrary(){ $('#avMain').innerHTML=`<div class="av-page"><h1>资源库</h1><p>图表、模板与本机索引仍由 Averis 资源库管理。</p><button class="av-primary" data-action="library">打开资源库</button></div>`; }
  function detachEditorSurface() {
    const editor = document.getElementById('view-editor');
    if (!editor || !document.body?.appendChild) return;
    if (editor.closest?.('.app-shell')) document.body.appendChild(editor);
    editor.classList.add('av-editor-surface', 'active');
    editor.hidden = false;
    editor.setAttribute('aria-hidden', 'false');
  }
  function openClassicEditor(event){
    const project=state.active,bridge=window.AverisApp;
    if(project?.path&&typeof bridge?.openProjectInEditor==='function'){
      const target=event?.target?.closest?.('[data-pdf-file]');
      const opened=bridge.openProjectInEditor({title:project.name,name:project.name,path:project.path,pdfFile:target?.dataset?.pdfFile||''});
      if(opened===false)return;
      detachEditorSurface();
      showClassic();
      return;
    }
    const session=(bridge?.sessions?.()||[]).find(s=>s.path&&pathsEqual(s.path,project?.path));
    if(session)bridge.activate?.(session.id);
    detachEditorSurface();
    showClassic();
    if(session)bridge.editor?.(); else notice('此项目暂不能由经典编辑器定位。请先保存编辑器内容后重试，或使用「成果与文件」预览。','warning');
  }
  function notice(message,tone='info'){
    let host=document.querySelector('.av-notices');
    if(!host){host=document.createElement('div');host.className='av-notices';document.body.appendChild(host);}
    host.innerHTML=`<div class="av-notice ${escapeHtml(tone)}">${escapeHtml(message)}</div>`;
    clearTimeout(state.noticeTimer);state.noticeTimer=setTimeout(()=>host.remove(),4200);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => queueMicrotask(mount), { once: true });
  else queueMicrotask(mount);
  function renderHome() {
    const main=$('#avMain');if(!main)return;
    const input=$('#avInput'),inputValue=input?.value||'',selectionStart=input?.selectionStart,selectionEnd=input?.selectionEnd;
    const hadFocus=!!input&&document.activeElement===input,content=main.querySelector('.av-content'),scrollTop=content?.scrollTop||0;
    const status=statusInfo(),stage=state.events.filter(event=>event.type==='phase'||event.type==='stage').at(-1);
    const tabs = [['overview','概览'],['conversation','对话'],['materials','资料'],['results','成果']];
    const tabMarkup = tabs.map(([value,label]) => `<button type="button" data-tab="${value}" class="${state.tab === value ? 'active' : ''}" aria-current="${state.tab === value ? 'page' : 'false'}">${label}</button>`).join('');
    const page = state.tab === 'conversation'
      ? `<div class="av-content">${renderConversation(status,stage)}</div>${renderComposer()}`
      : `<div class="av-tab-content">${renderTab()}</div>`;
    main.innerHTML=`<header class="av-chat-head"><div><button class="av-icon" data-action="sidebar" aria-label="切换侧栏">${icon('panel')}</button><div class="av-chat-heading"><h1>${escapeHtml(state.active?.name||'项目')}</h1><span class="av-chat-template">${escapeHtml(state.active?.template||'项目')}</span></div><span class="av-status ${status.cls}" role="status"><i aria-hidden="true"></i>${status.label}</span></div><div class="av-project-actions"><button class="av-ghost" data-action="solve-config">${icon('settings',15)} 求解配置</button><button class="av-ghost" data-action="open-folder">${icon('folder',15)} 工作目录</button><button class="av-ghost av-results-open" data-action="panel">${icon('file',15)} 成果与文件</button></div></header><nav class="av-tabs av-project-tabs" aria-label="项目页面">${tabMarkup}</nav>${page}`;
    renderWaitBanner();
    const nextContent=main.querySelector('.av-content');if(nextContent)nextContent.scrollTop=scrollTop;
    const nextInput=$('#avInput');if(nextInput){if(inputValue)nextInput.value=inputValue;if(selectionStart!=null&&nextInput.setSelectionRange)try{nextInput.setSelectionRange(selectionStart,selectionEnd);}catch(_){}if(hadFocus)nextInput.focus();}
    resizeComposerInput(nextInput);
  }

  function renderConversationOnly() {
    if(state.view!=='home'||state.tab!=='conversation')return;
    const host=$('#avMain .av-content');if(!host)return;
    const scrollTop=host.scrollTop,status=statusInfo(),stage=state.events.filter(event=>event.type==='phase'||event.type==='stage').at(-1);
    host.innerHTML=renderConversation(status,stage);host.scrollTop=scrollTop;
  }

  function renderWaitBanner() {
    const host=$('#avMain .av-content')||$('#avMain');
    host.querySelector('.av-wait-banner')?.remove();
    if (state.run?.status === 'waiting_material') {
      const items = (state.run.missingItems || []).map(item => `<li>${escapeHtml(typeof item === 'string' ? item : [item.item, item.reason, item.howToObtain].filter(Boolean).join('：'))}</li>`).join('');
      host.insertAdjacentHTML('afterbegin', `<div class="av-wait-banner"><section class="av-pending"><div><strong>等待补充材料</strong><p>求解已暂停，已完成成果保留。补齐材料后可从原求解会话继续。</p>${items ? `<ul class="av-missing-items">${items}</ul>` : ''}<div class="av-pending-actions"><button class="av-ghost" data-action="attach-active">${icon('upload',14)} 添加资料</button><button class="av-primary" data-action="continue-run">确认并继续</button></div></div></section></div>`);
    } else if (state.pendingTaskDurable && !state.busy && state.pendingTaskDurable.projectPath && pathsEqual(state.pendingTaskDurable.projectPath,state.active?.path) && state.pendingTaskDurable.clientRunId!==state.run?.runId && !state.preflight) {
      host.insertAdjacentHTML('afterbegin', `<div class="av-wait-banner"><section class="av-pending"><div><strong>有一轮尚未启动的任务审核</strong><p>任务说明已保存在本机。继续前会重新检查连接、附件和运行环境，不会自动重放上次模型请求。</p><div class="av-pending-actions"><button class="av-ghost" data-action="cancel-preflight">取消任务草稿</button><button class="av-primary" data-action="resume-pending-task">继续审核并运行</button></div></div></section></div>`);
    } else if (state.run?.status === 'waiting_user' || state.run?.completionStatus === 'TEAM_REVIEW_PENDING') {
      const confirmed = state.teamReviewCleared;
      host.insertAdjacentHTML('afterbegin', `<div class="av-wait-banner"><section class="av-pending"><div><strong>${confirmed ? '阶段材料已确认' : '等待团队确认'}</strong><p>${confirmed ? '团队确认已记录；可以继续当前求解。' : '请先审核本阶段真实材料并完成 SHA-256 确认。联网检索不能替代团队审阅。'}</p><div class="av-pending-actions"><button class="av-ghost" data-action="team-review">查看阶段材料</button>${confirmed ? '<button class="av-primary" data-action="continue-run">继续求解</button>' : ''}</div></div></section></div>`);
    }
  }

  function renderConversation(status, stage) {
    const emptyState=state.run?.status==='finished'?{eyebrow:'成果已就绪',title:'接下来，由你决定方向',text:'先检查成果与证据，再提出修改要求。你的项目与文件都会留在本机工作区。',prompts:[['检查成果','请检查当前项目已生成的成果与证据，列出需要我确认的地方；先不要修改文件。'],['提出修改','我希望修改当前成果：请先检查相关文件，再告诉我拟修改内容与影响。']]}:state.busy?{eyebrow:'任务正在推进',title:'正在整理当前研究工作',text:'阶段进度与执行记录会显示在这里；你可以先准备下一步想确认的问题。',prompts:[]}: {eyebrow:'',mark:false,launch:true,title:'从研究任务开始',text:'添加赛题、上传数据，或描述这次研究要解决的问题。',prompts:[['先梳理赛题要求和研究目标','请先梳理当前项目的赛题要求、研究目标与需要补充的材料，并列出待确认问题。'],['检查数据字段并规划分析步骤','请检查当前项目已有资料，概括数据字段、可用信息和缺口，再提出分析步骤；不要修改文件。']]};
    const emptyEyebrow=emptyState.eyebrow?`<span class="av-empty-eyebrow">${escapeHtml(emptyState.eyebrow)}</span>`:'';
    const emptyMark=emptyState.mark===false?'':`<div class="av-empty-mark">${icon('spark',27)}</div>`;
    const launchEmptyState=!state.messages.length&&emptyState.launch===true;
    const messages = state.messages.length ? state.messages.map(message => `<article class="av-msg ${message.role === 'user' ? 'user' : 'agent'}"><div class="av-avatar">${message.role === 'user' ? '我' : 'A'}</div><div class="av-bubble">${escapeHtml(message.text)}</div></article>`).join('') : `<section class="av-thread-empty">${emptyEyebrow}${emptyMark}<h2>${escapeHtml(emptyState.title)}</h2><p>${escapeHtml(emptyState.text)}</p>${emptyState.prompts.length?`<div class="av-empty-actions">${emptyState.prompts.map(([label,prompt])=>`<button class="av-empty-action" data-action="suggest-prompt" data-prompt="${escapeHtml(prompt)}"><span class="av-empty-action-icon">${icon('spark',14)}</span><span>${escapeHtml(label)}</span><span class="av-suggestion-arrow" aria-hidden="true">↗</span></button>`).join('')}</div>`:''}</section>`;
    const progress = status.cls === 'running' ? `<div class="av-progress"><span class="av-pulse"></span><div><strong>${escapeHtml(stage?.payload?.label || stage?.payload?.phase || 'Agent 正在处理')}</strong><p>${escapeHtml(stage?.payload?.text || stage?.payload?.message || '任务正在运行')}</p></div></div>` : '';
    const tools = state.events.filter(event => event.type === 'agent-block' && ['tool_use','tool_result'].includes(event.payload?.block_type)).slice(-30);
    const activity = tools.length ? `<details class="av-log"><summary>执行记录 · ${tools.length}</summary><ul>${tools.map(event => `<li><span>${escapeHtml(event.payload?.meta?.toolName || '工具')}</span><code>${escapeHtml(event.payload?.op === 'end' ? '已完成' : '执行中')}</code></li>`).join('')}</ul></details>` : '';
    return `<div class="av-thread${launchEmptyState?' av-thread-launch':''}">${messages}${progress}${activity}</div>`;
  }

  function renderTab() {
    if (state.tab === 'overview') {
      const run = state.run || {}, files = state.snapshot?.files || [];
      return `<div class="av-summary"><h2>运行概览</h2><div class="av-summary-card"><span>当前状态</span><strong>${escapeHtml(statusInfo().label)}</strong><span>任务模式</span><strong>${escapeHtml(run.taskMode || run.action || 'solve')}</strong><span>当前阶段</span><strong>${escapeHtml(run.phase || '待开始')}</strong><span>项目文件</span><strong>${files.length}</strong><span>运行开始</span><strong>${escapeHtml(run.startedAt ? new Date(run.startedAt).toLocaleString() : '—')}</strong></div>${run.error ? `<p class="av-error">${escapeHtml(run.error)}</p>` : ''}<button class="av-ghost" data-action="panel">检查项目文件</button></div>`;
    }
    return `<div class="av-tab-empty"><h2>${state.tab === 'materials' ? '项目资料' : '项目成果'}</h2><p>右侧检查器显示本机真实文件、阶段确认和版本记录。</p><button class="av-ghost" data-action="panel">打开项目检查器</button></div>`;
  }

  })(window,document);
