/* SPDX-License-Identifier: AGPL-3.0-only */
(function (root) {
  'use strict';
  const PROVIDERS = [
    { id: 'custom', name: '自定义（中转 / 本地网关）', base: '', format: 'auto', def: '', models: [] },
    { id: 'deepseek', name: 'DeepSeek 深度求索', base: 'https://api.deepseek.com/anthropic', format: 'anthropic', def: 'deepseek-flash', models: [] },
    { id: 'moonshot', name: 'Moonshot Kimi', base: 'https://api.moonshot.cn/anthropic', format: 'anthropic', def: 'kimi-k3', models: [] },
    { id: 'zhipu', name: '智谱 GLM', base: 'https://open.bigmodel.cn/api/anthropic', format: 'anthropic', def: 'glm-4.7-flash', models: [] },
    { id: 'dashscope', name: '阿里百炼 Qwen', base: 'https://dashscope.aliyuncs.com/apps/anthropic', format: 'anthropic', def: 'qwen-plus', models: [] },
    { id: 'siliconflow', name: '硅基流动 SiliconFlow', base: 'https://api.siliconflow.cn/v1', format: 'openai', def: 'deepseek-ai/DeepSeek-V4.1-Flash', models: [] },
    { id: 'openai', name: 'OpenAI', base: 'https://api.openai.com/v1', format: 'openai', def: 'gpt-6.2-sol', models: [] },
    { id: 'anthropic', name: 'Anthropic Claude', base: 'https://api.anthropic.com', format: 'anthropic', def: 'claude-sonnet-5-5', models: [] },
    { id: 'gemini', name: 'Google Gemini', base: 'https://generativelanguage.googleapis.com/v1beta/openai', format: 'openai', def: 'gemini-3.8-flash', models: [] }
  ];
  const CATALOG_KEY = 'averis.api.catalog.v1';
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
  function mountConnection(host, ctx) {
    if (!host || !ctx) return () => {};
    const api = ctx.api || {}, cls = 'av-settings-connection';
    const sharedProviders = root.AverisApp?.modelProviders?.();
    const providers = Array.isArray(sharedProviders) && sharedProviders.length ? sharedProviders : PROVIDERS;
    let disposed = false, saving = false, current = null, tested = false, testing = false;
    let catalog = null, catalogExpanded = false, activeFetch = null, fetchGeneration = 0;
    let authRevision = 0, editRevision = 0, initialEdited = false;
    const catalogPanelId = 'av-s-model-list-' + Math.random().toString(36).slice(2);
    host.classList.add(cls);
    const notice = (msg, tone) => { if (!disposed && ctx.notice) ctx.notice(msg, tone || 'info'); };
    const call = async (action, payload) => {
      if (typeof api.averisWorkbench !== 'function') throw Error('安全连接存储在此环境不可用');
      const r = await api.averisWorkbench(action, payload);
      if (!r || r.success === false) throw Error(r && r.error || '操作失败');
      return r;
    };
    const val = name => host.querySelector('[name="' + name + '"]').value.trim();
    function provider(id) { return providers.find(p => p.id === id) || { id, name: '已保存服务商（' + id + '）', base: '', format: 'auto', models: [] }; }
    function render() {
      const c = current || {}, id = c.apiProvider || 'custom';
      const choices = providers.some(p => p.id === id) ? providers : [...providers, provider(id)];
      host.innerHTML = `<header class="av-s-head"><div><h2>模型连接</h2><p>${ctx.desktop?'先测试，再保存。密钥交给桌面端安全存储。':'浏览器仅预览配置，不会测试或保存密钥。请勿填写真实密钥。'}</p></div>${ctx.back ? '<button type="button" class="av-s-close" data-action="back" aria-label="关闭设置" title="关闭设置">×</button>' : ''}</header>
        <div class="av-s-card"><div class="av-s-step"><strong>服务端点</strong></div>
        <label class="av-s-label">服务商<select name="provider">${choices.map(p => `<option value="${esc(p.id)}" ${id === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></label>
        <div class="av-s-label"><label for="av-s-base-${catalogPanelId}">API Base URL</label><div class="av-s-inline"><select name="protocol" aria-label="端点协议"><option value="https:">HTTPS</option><option value="http:">HTTP（仅本机）</option></select><input id="av-s-base-${catalogPanelId}" name="base" type="url" autocomplete="url" placeholder="https://example.com/v1" value="${esc(c.apiBase || provider(id).base)}"></div><small>仅允许 HTTPS；HTTP 仅限本机回环地址。</small></div>
        <div class="av-s-step"><strong>认证与模型</strong></div>
        <label class="av-s-label">API Key<span class="av-s-inline"><input name="key" type="password" autocomplete="new-password" placeholder="${c.hasKey ? '已保存密钥；留空仅限同一端点复用' : '粘贴 API Key'}"><button type="button" class="av-s-secondary" data-action="reveal-key" aria-label="显示密钥" aria-pressed="false">显示</button></span></label>
        <div class="av-s-model-field"><label class="av-s-label" for="av-s-model-${catalogPanelId}">模型 ID<input id="av-s-model-${catalogPanelId}" name="model" type="text" autocomplete="off" value="${esc(c.apiModel || '')}" placeholder="例如服务商控制台提供的模型 ID" maxlength="200"></label>
        <div class="av-s-model-toolbar"><button type="button" class="av-s-secondary" data-action="models" ${typeof api.averisApiProbe !== 'function' ? 'disabled title="仅 Averis 桌面端可获取目录"' : ''}>获取模型目录</button><span class="av-s-model-count" data-model-count aria-live="polite">尚未获取</span><button type="button" class="av-s-quiet" data-action="toggle-models" aria-expanded="false" aria-controls="${catalogPanelId}" disabled>展开目录</button></div>
        <small class="av-s-model-note">获取目录仅发送 GET /models 请求，不调用模型。</small>
        <div class="av-s-model-panel" data-model-panel id="${catalogPanelId}" hidden><label class="av-s-model-search">搜索模型<input name="modelSearch" type="search" autocomplete="off" placeholder="按模型 ID 筛选" disabled></label><div class="av-s-model-list" data-model-list role="list" aria-label="可用模型"></div></div></div>
        <label class="av-s-label">接口格式<select name="format">${[['auto','自动识别'],['openai','OpenAI Chat Completions'],['responses','OpenAI Responses'],['anthropic','Anthropic Messages']].map(x => `<option value="${x[0]}" ${(c.apiFormat || provider(id).format) === x[0] ? 'selected' : ''}>${x[1]}</option>`).join('')}</select></label>
        <div class="av-s-actions"><div class="av-s-test" data-result role="status">${!api.averisWorkbench ? '请在桌面版测试并保存连接。' : c.hasKey ? '已找到安全保存的连接。修改配置后需重新测试。' : '填写端点、模型与密钥后，先实测连接再保存。'}</div><div class="av-s-action-buttons"><button type="button" class="av-s-secondary" data-action="test" ${typeof api.averisApiProbe !== 'function' ? 'disabled title="仅 Averis 桌面端可测试连接"' : ''}>测试连接</button><button type="button" class="av-s-quiet" data-action="cache" title="向当前服务商连续发送两次相同测试提示词，读取缓存用量" ${typeof api.averisApiProbe !== 'function' ? 'disabled' : ''}>测缓存命中</button><button type="button" class="av-s-primary" data-action="save" disabled>测试通过后保存</button></div></div></div>
        ${ctx.desktop ? '<p class="av-s-foot">测试会向所选端点发送请求。更换服务来源后需重新填写密钥。</p>' : ''}`;
      const base = host.querySelector('[name="base"]');
      host.querySelector('[name="provider"]').value = id;
      host.querySelector('[name="format"]').value = c.apiFormat || provider(id).format;
      const key = host.querySelector('[name="key"]'), reveal = host.querySelector('[data-action="reveal-key"]');
      function showKey(show) {
        key.type = show ? 'text' : 'password';
        reveal.textContent = show ? '隐藏' : '显示';
        reveal.setAttribute('aria-label', show ? '隐藏密钥' : '显示密钥');
        reveal.setAttribute('aria-pressed', String(show));
      }
      function endpointOrigin() {
        try {
          const url = new URL(base.value);
          host.querySelector('[name="protocol"]').value = url.protocol;
          return url.origin;
        } catch { return ''; }
      }
      showKey(false);
      let origin = endpointOrigin();
      function editEndpoint(providerChanged = false) {
        const next = endpointOrigin();
        const reset = providerChanged || !next || next !== origin;
        if (reset) {
          current = null;
          key.value = '';
          key.placeholder = '粘贴 API Key';
          showKey(false);
          authRevision++;
        }
        origin = next;
        markEdited(); clearCatalog(); invalidate(reset ? '服务来源已变化，请重新填写 API Key 并测试连接。' : undefined);
      }
      host.querySelector('[name="provider"]').addEventListener('change', e => {
        const p = provider(e.target.value);
        if (p.base) { base.value = p.base; host.querySelector('[name="model"]').value = p.def || ''; }
        host.querySelector('[name="format"]').value = p.format;
        editEndpoint(true);
      });
      base.addEventListener('input', () => editEndpoint());
      host.querySelector('[name="key"]').addEventListener('input', () => { markEdited(); authRevision++; clearCatalog(); invalidate(); });
      host.querySelector('[name="model"]').addEventListener('input', () => { markEdited(); invalidate(); renderCatalog(); });
      host.querySelector('[name="format"]').addEventListener('change', () => { markEdited(); clearCatalog(); invalidate(); });
      host.querySelector('[name="protocol"]').addEventListener('change', e => {
        base.value=e.target.value+'//'+base.value.replace(/^https?:\/\//i,'');
        editEndpoint();
      });
      host.querySelector('[name="modelSearch"]').addEventListener('input', renderCatalog);
      host.querySelector('[data-action="models"]').addEventListener('click', fetchModels);
      host.querySelector('[data-action="toggle-models"]').addEventListener('click', toggleCatalog);
      host.querySelector('[data-action="test"]').addEventListener('click', () => test('latency'));
      host.querySelector('[data-action="cache"]').addEventListener('click', () => test('cache'));
      reveal.addEventListener('click', () => showKey(key.type === 'password'));
      host.querySelector('[data-action="save"]').addEventListener('click', save);
      host.querySelector('[data-action="back"]')?.addEventListener('click', () => ctx.back && ctx.back());
      restoreCatalog(); renderCatalog(); syncButtons();
    }
    function markEdited() { initialEdited = true; }
    function scopeFor(c) { return JSON.stringify([c.apiBase, c.apiFormat]); }
    function catalogConfig() { return { apiBase: val('base').replace(/\/+$/, ''), apiFormat: val('format'), apiProvider: val('provider') }; }
    function cacheKey(c) { const p = provider(c.apiProvider); return c.apiBase === p.base.replace(/\/+$/, '') && c.apiFormat === p.format ? p.id : p.id + '|' + scopeFor(c); }
    function readCatalogCache() {
      try { const saved = JSON.parse(root.localStorage?.getItem(CATALOG_KEY) || '{}'); return saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {}; } catch { return {}; }
    }
    function restoreCatalog() {
      const c = catalogConfig(), p = provider(c.apiProvider), key = cacheKey(c), cache = readCatalogCache(), cached = cache[key] || cache[p.id];
      catalog = null;
      if (Array.isArray(cached?.models) && cached.models.length) catalog = { scope: scopeFor(c), auth: authRevision, models: cached.models.filter(m => m && typeof m.id === 'string' && m.id), source: '本机缓存' };
      else if (key === p.id && p.models?.length) catalog = { scope: scopeFor(c), auth: authRevision, models: p.models, source: '预设目录' };
    }
    function saveCatalogCache(c, models) {
      try { const saved = readCatalogCache(); saved[cacheKey(c)] = { at: new Date().toISOString(), base: c.apiBase, format: c.apiFormat, models: models.map(m => ({ id: m.id })) }; root.localStorage?.setItem(CATALOG_KEY, JSON.stringify(saved)); } catch {}
    }
    function syncButtons() {
      if (disposed) return;
      const testButton = host.querySelector('[data-action="test"]'), saveButton = host.querySelector('[data-action="save"]');
      const modelsButton = host.querySelector('[data-action="models"]'), toggle = host.querySelector('[data-action="toggle-models"]');
      if (testButton) testButton.disabled = typeof api.averisApiProbe !== 'function' || testing || saving;
      const cacheButton = host.querySelector('[data-action="cache"]'); if (cacheButton) cacheButton.disabled = typeof api.averisApiProbe !== 'function' || testing || saving;
      const revealButton = host.querySelector('[data-action="reveal-key"]'); if (revealButton) revealButton.disabled = saving;
      if (saveButton) saveButton.disabled = !tested || testing || saving;
      if (modelsButton) modelsButton.disabled = typeof api.averisApiProbe !== 'function' || !!activeFetch || saving;
      if (toggle) toggle.disabled = !catalog || !catalog.models.length || saving;
      const search = host.querySelector('[name="modelSearch"]'); if (search) search.disabled = !catalog || saving;
      host.querySelectorAll('[name="provider"],[name="protocol"],[name="base"],[name="key"],[name="model"],[name="format"]').forEach(el => { el.disabled = saving; });
    }
    function renderCatalog() {
      if (disposed) return;
      const list = host.querySelector('[data-model-list]'); if (!list) return;
      const models = catalog ? catalog.models : [], count = host.querySelector('[data-model-count]');
      const panel = host.querySelector('[data-model-panel]'), toggle = host.querySelector('[data-action="toggle-models"]');
      const search = host.querySelector('[name="modelSearch"]'), query = search ? search.value.trim().toLocaleLowerCase() : '';
      const selected = host.querySelector('[name="model"]').value.trim();
      if (count) count.textContent = catalog ? (catalog.source ? catalog.source + ' · ' : '') + models.length + ' 个模型' : '尚未获取';
      if (panel) panel.hidden = !catalogExpanded;
      if (toggle) { toggle.disabled = !models.length || saving; toggle.setAttribute('aria-expanded', String(catalogExpanded)); toggle.textContent = catalogExpanded ? '收起目录' : '展开目录'; }
      if (search) search.disabled = !catalog || saving;
      const visible = models.filter(m => !query || m.id.toLocaleLowerCase().includes(query));
      list.innerHTML = visible.length ? visible.map(m => `<div class="av-s-model-row" role="listitem"><button type="button" class="av-s-model-option" data-model-id="${esc(m.id)}" aria-pressed="${m.id === selected}" aria-label="选择模型 ${esc(m.id)}"><span>${esc(m.id)}</span><span class="av-s-model-check" aria-hidden="true">${m.id === selected ? '✓' : ''}</span></button></div>`).join('') : catalog ? '<p class="av-s-model-empty">' + (models.length ? '没有匹配的模型。' : '目录为空。') + '</p>' : '';
      list.querySelectorAll('[data-model-id]').forEach(button => button.addEventListener('click', () => selectModel(button.getAttribute('data-model-id'))));
    }
    function clearCatalog() { fetchGeneration++; activeFetch = null; catalogExpanded = false; restoreCatalog(); renderCatalog(); syncButtons(); }
    function toggleCatalog() {
      if (!catalog || !catalog.models.length) return;
      catalogExpanded = !catalogExpanded;
      const panel = host.querySelector('[data-model-panel]'); panel.hidden = !catalogExpanded;
      const toggle = host.querySelector('[data-action="toggle-models"]'); toggle.setAttribute('aria-expanded', String(catalogExpanded)); toggle.textContent = catalogExpanded ? '收起目录' : '展开目录';
    }
    function invalidate(message) {
      editRevision++; tested = false;
      host.querySelector('[aria-invalid]')?.removeAttribute('aria-invalid');
      const b = host.querySelector('[data-action="save"]'); if (b) b.disabled = true;
      const o = host.querySelector('[data-result]'); if (o) { o.className='av-s-test'; o.textContent = message || '配置已修改，请重新测试连接。'; }
      syncButtons();
    }
    function config(requireModel) {
      const rawBase = val('base'), model = val('model'), key = val('key'), format = val('format');
      if (!rawBase || (requireModel && !model)) throw Error(requireModel ? '请填写 API Base URL 与模型 ID' : '请填写 API Base URL');
      let u; try { u = new URL(rawBase); } catch { throw Error('API Base URL 格式无效'); }
      if (u.username || u.password || u.search || u.hash || !['https:','http:'].includes(u.protocol) || (u.protocol === 'http:' && !['127.0.0.1','localhost','[::1]'].includes(u.hostname))) throw Error('请使用 HTTPS 或本机 HTTP 回环端点，不含凭据、查询参数或片段');
      if (key && key.length > 20000) throw Error('API Key 长度无效');
      if (current && current.hasKey && !key && current.apiBase && new URL(current.apiBase).origin !== u.origin) throw Error('端点来源已变化，请重新填写该来源的 API Key');
      const c = { apiBase: rawBase.replace(/\/+$/, ''), apiModel: model, apiFormat: format, apiProvider: val('provider'), apiKey: key, useStoredConnection: !!(current && current.hasKey && !key) };
      if (!key && !c.useStoredConnection) throw Error('请填写 API Key，或使用同一端点已安全保存的密钥');
      return c;
    }
    function friendlyProbeError(message) {
      const raw = String(message || '未知错误');
      if (/only accepts streaming|stream\s*:\s*true|stream.{0,64}true|streaming.{0,40}(required|only)/i.test(raw)) return '服务端要求 SSE 流式输出；请确认网关支持并透传 text/event-stream。原始信息：' + raw;
      return raw;
    }
    async function fetchModels() {
      if (disposed || activeFetch || saving) return;
      const out = host.querySelector('[data-result]'); let id = null;
      try {
        if (typeof api.averisApiProbe !== 'function') throw Error('浏览器预览不可拉取模型目录：缺少 Averis 桌面端安全 API 通道。');
        const c = config(false); id = ++fetchGeneration; activeFetch = id;
        const scope = scopeFor(c), auth = authRevision;
        syncButtons(); out.className = 'av-s-test av-loading'; out.textContent = '正在通过 GET /models 获取目录，不会运行模型推理…';
        const r = await api.averisApiProbe({ mode: 'models', base: c.apiBase, key: c.apiKey, format: c.apiFormat, model: c.apiModel, useStoredConnection: c.useStoredConnection, connectionRevision: current?.connectionRevision });
        if (disposed || id !== fetchGeneration || auth !== authRevision || scope !== scopeFor(config(false))) return;
        if (!r || r.success !== true) throw Error(friendlyProbeError(r && r.error || '模型目录获取失败'));
        const models = Array.isArray(r.models) ? r.models.map(m => ({ id: String(m && typeof m === 'object' ? m.id || '' : m || '').trim() })).filter(m => m.id) : [];
        catalog = { scope, auth, models }; catalogExpanded = true;
        saveCatalogCache({ ...c, apiProvider: val('provider') }, models);
        renderCatalog(); syncButtons();
        out.className = 'av-s-test success'; out.textContent = '已获取 ' + models.length + ' 个模型。选择模型后仍需重新测试并保存，才会用于下一项任务。';
      } catch (e) {
        if (disposed || (id !== null && id !== fetchGeneration)) return;
        out.className = 'av-s-test error'; out.textContent = friendlyProbeError(e && e.message || '模型目录获取失败');
      } finally {
        if (!disposed && id !== null && activeFetch === id) { activeFetch = null; syncButtons(); }
      }
    }
    function selectModel(id) {
      if (disposed) return;
      host.querySelector('[name="model"]').value = id;
      markEdited(); invalidate('已选择模型：' + id + '；请重新测试连接并保存后用于下一项任务。');
      for(const button of host.querySelectorAll('[data-model-id]')){
        const selected=button.dataset.modelId===id;
        button.setAttribute('aria-pressed',String(selected));
        button.querySelector('.av-s-model-check').textContent=selected?'✓':'';
      }
    }
    async function test(mode) {
      if (disposed || testing || saving) return;
      const out = host.querySelector('[data-result]'), wasTested = tested; let revision;
      try {
        if (typeof api.averisApiProbe !== 'function') throw Error('此环境不支持真实连接测试，请在 Averis 桌面端操作');
        const c = config(true); revision = editRevision; testing = true;
        tested = mode === 'cache' && tested; syncButtons();
        out.className = 'av-s-test av-loading'; out.textContent = mode === 'cache' ? '正在发送两次相同测试提示词并读取缓存用量…' : '正在向服务商发送测试请求…';
        const r = await api.averisApiProbe({ mode, base: c.apiBase, key: c.apiKey, format: c.apiFormat, model: c.apiModel, useStoredConnection: c.useStoredConnection, connectionRevision: current?.connectionRevision });
        if (disposed || revision !== editRevision) return;
        if (!r || r.success !== true) throw Error(friendlyProbeError(r && r.error || '服务商测试未通过'));
        tested = tested || mode === 'latency'; out.className = 'av-s-test success';
        out.textContent = mode === 'cache' ? '缓存测试完成 · 首次 ' + r.ms1 + ' ms · 第二次 ' + r.ms2 + ' ms · ' + (r.hit == null ? '服务商未提供缓存命中用量' : '命中 ' + r.hit + ' Token' + (r.miss == null ? '' : ' · 未命中 ' + r.miss + ' Token')) : '连接测试通过 · HTTP ' + (r.status || 'OK') + (r.ms != null ? ' · ' + r.ms + ' ms' : '') + '。现在可以安全保存。';
      } catch (e) {
        if (disposed || (revision !== undefined && revision !== editRevision)) return;
        if (revision===undefined) {
          const name=/密钥|API Key/.test(e.message)?'key':!val('base')||val('model')?'base':'model';
          const input=host.querySelector('[name="'+name+'"]');
          input.setAttribute('aria-invalid','true');input.focus();
        }
        tested = mode === 'cache' && revision === editRevision && wasTested;
        out.className = 'av-s-test error'; out.textContent = friendlyProbeError(e && e.message || '连接测试失败');
      } finally { if (!disposed) { testing = false; syncButtons(); } }
    }
    async function save() {
      if (disposed || saving || !tested) return;
      let c;
      try { c = config(true); } catch (e) { tested = false; const out = host.querySelector('[data-result]'); if (out) { out.className = 'av-s-test error'; out.textContent = e.message || '连接配置无效'; } syncButtons(); return; }
      saving = true; tested = false; syncButtons();
      const btn = host.querySelector('[data-action="save"]'); if (btn) btn.innerHTML = '<span class="av-loading">正在安全保存…</span>';
      try {
        delete c.useStoredConnection;
        const r = await call('connectionSave', c);
        if (disposed) return;
        current = r.connection; notice('连接已安全保存。', 'success');
        if (ctx.onSaved) ctx.onSaved(current);
        render();
      } catch (e) {
        if (disposed) return;
        const out = host.querySelector('[data-result]'); if (out) { out.className = 'av-s-test error'; out.textContent = e.message || '未能保存，请重新测试后再试。'; }
      } finally {
        saving = false;
        if (!disposed) { const saveButton = host.querySelector('[data-action="save"]'); if (saveButton) saveButton.textContent = '测试通过后保存'; syncButtons(); }
      }
    }
    render();
    if (typeof api.averisWorkbench === 'function') {
      call('connectionLoad').then(r => {
        if (disposed || initialEdited || !r.connection) return;
        current = r.connection;
        render();
      }).catch(e => {
        if (disposed || initialEdited) return;
        const out = host.querySelector('[data-result]');
        if (out) { out.className = 'av-s-test error'; out.textContent = e.message || '读取连接设置失败'; }
      });
    }
    return () => { disposed = true; fetchGeneration++; activeFetch = null; host.classList.remove(cls); host.replaceChildren(); };
  }
  function mount(host, ctx) {
    if (!host || !ctx) return () => {};
    const appearance = root.AverisAppearance;
    if (!appearance) return mountConnection(host, ctx);
    let disposed = false, connectionDispose = null, connectionPane = null;
    let saved = appearance.normalize(ctx.appearance || appearance.load());
    let draft = appearance.normalize(saved);
    const categories={connection:'模型服务',api:'API 配置',solve:'求解配置',storage:'文件与存储',paper:'论文与模板',appearance:'外观',advanced:'高级设置',diagnostics:'诊断与日志'};
    let section = ctx.section || 'connection';
    host.classList.add('av-settings-ui');
    host.innerHTML=`<div class="av-s-layout"><div class="av-s-nav" id="avSettingsTabs" role="tablist" aria-label="设置分类">${Object.entries(categories).map(([key,label])=>`<button type="button" data-section="${key}">${label}</button>`).join('')}</div><div class="av-s-scroll"><div class="av-s-content"></div></div></div>`;
    const content = host.querySelector('.av-s-content');
    const dirty = () => JSON.stringify(draft) !== JSON.stringify(saved);
    function preview(value) {
      appearance.apply(value);
      ctx.onAppearanceChange?.(value, false);
    }
    function close() { if (ctx.back) ctx.back(); }
    const head = (title, description) => `<header class="av-s-head"><div><h2>${title}</h2><p>${description}</p></div>${ctx.back ? '<button type="button" class="av-s-close" data-setting="close" aria-label="关闭设置" title="关闭设置">×</button>' : ''}</header>`;
    function group(name, options, value) {
      const label = name === 'mode' ? '主题' : '材质';
      return `<div class="av-s-segment" role="group" aria-label="${label}">${options.map(([id,label]) => `<button type="button" data-pref="${name}" data-value="${id}" aria-pressed="${id === value}">${label}</button>`).join('')}</div>`;
    }
    function palette(mode, title) {
      const p = draft[mode];
      return `<section class="av-s-section"><div class="av-s-section-title"><h3>${title}</h3><span>独立配色</span></div><div class="av-s-rows"><label class="av-s-row"><span>主题预设</span><select data-preset="${mode}" aria-label="${title}预设"><option value="custom" ${p.preset === 'custom' ? 'selected' : ''}>自定义</option>${appearance.PRESETS[mode].map(v => `<option value="${v.id}" ${v.id === p.preset ? 'selected' : ''}>${esc(v.label)}</option>`).join('')}</select></label>${[['background','背景颜色'],['foreground','文字颜色'],['accent','强调颜色']].map(([key,label]) => `<label class="av-s-row"><span>${label}</span><span class="av-s-color"><input type="color" data-color="${mode}" data-key="${key}" value="${p[key]}" aria-label="${title}${label}"><code data-color-value="${mode}-${key}">${p[key].toUpperCase()}</code></span></label>`).join('')}<details class="av-s-code"><summary>代码预览 <span aria-hidden="true">›</span></summary><pre><code data-code="${mode}"></code></pre></details></div><div class="av-s-sample" data-sample="${mode}" aria-label="${title}效果预览"><div class="av-s-sample-top"><span class="av-s-sample-dot"></span><strong>Averis</strong><span>研究工作区</span></div><h4>让研究过程清晰。</h4><p>从问题与材料出发，让思路、证据与成果逐步汇合。</p><div class="av-s-sample-bottom"><span>阅读预览 · Aa 研究 0123</span><span class="av-s-sample-action">查看成果 →</span></div></div><p class="av-s-ratio" data-ratio="${mode}"></p></section>`;
    }
    function renderAppearance() {
      content.innerHTML = `${head('外观','调整主题、字体和对比度。预览满意后保存到本机。')}
        <section class="av-s-section"><div class="av-s-section-title"><h3>显示</h3></div>
          <div class="av-s-rows">
            <div class="av-s-row"><span>主题<small>选择“系统”时跟随设备切换</small></span>${group('mode',[['system','系统'],['light','浅色'],['dark','深色']],draft.mode)}</div>
            <div class="av-s-row"><span>材质<small>系统要求降低透明度时使用纯色</small></span>${group('material',appearance.MATERIALS.map(id => [id, appearance.MATERIAL_LABELS[id]]),draft.material)}</div>
            <label class="av-s-row"><span>增强对比度<small>加深分隔线和辅助文字</small></span><input type="checkbox" name="appearanceContrast" role="switch"></label>
          </div>
        </section>
        <section class="av-s-section"><div class="av-s-section-title"><h3>文字</h3></div>
          <div class="av-s-rows">
            <label class="av-s-row"><span>界面字体<small>仅使用本机字体，缺失时回退到系统默认</small></span><select name="appearanceFont" aria-label="界面字体">${appearance.FONTS.map(f => `<option value="${f.id}" ${f.id === draft.font ? 'selected' : ''}>${esc(f.label)}</option>`).join('')}</select></label>
            <label class="av-s-row"><span>字体大小</span><select name="appearanceSize" aria-label="字体大小">${appearance.SIZES.map(s => `<option value="${s}" ${s === draft.size ? 'selected' : ''}>${s} px${s === 15 ? ' · 推荐' : ''}</option>`).join('')}</select></label>
          </div>
        </section>
        ${palette('light','浅色主题')}${palette('dark','深色主题')}
        <div class="av-s-warning" data-appearance-warning role="status" hidden></div>
        <footer class="av-s-appearance-actions"><span data-appearance-status role="status"></span><div>
          <button type="button" class="av-s-quiet" data-setting="reset">恢复默认</button>
          <button type="button" class="av-s-secondary" data-setting="cancel">撤销修改</button>
          <button type="button" class="av-s-primary" data-setting="save">保存外观</button>
        </div></footer>`;
      syncAppearance();
      for(const group of content.querySelectorAll('.av-s-segment'))root.AverisMotion.tabs(null,group);
    }
    function syncAppearance(message) {
      if (section !== 'appearance' || disposed) return;
      content.querySelector('[name="appearanceContrast"]').checked = draft.contrast === 'strong';
      for (const b of content.querySelectorAll('[data-pref]')) b.setAttribute('aria-pressed', String(draft[b.dataset.pref] === b.dataset.value));
      for (const mode of ['light','dark']) {
        const p = draft[mode];
        const select = content.querySelector(`[data-preset="${mode}"]`);
        select.value = p.preset;
        for (const key of ['background','foreground','accent']) {
          content.querySelector(`[data-color="${mode}"][data-key="${key}"]`).value = p[key];
          content.querySelector(`[data-color-value="${mode}-${key}"]`).textContent = p[key].toUpperCase();
        }
        const sample = content.querySelector(`[data-sample="${mode}"]`);
        sample.style.setProperty('--sample-bg',p.background);
        sample.style.setProperty('--sample-fg',p.foreground);
        const tones = appearance.tones(p, draft.contrast==='strong');
        sample.style.setProperty('--sample-accent',tones['--av-blue']);
        sample.style.setProperty('--sample-on-accent',tones['--av-on-accent']);
        const adjusted = p.accent===tones['--av-blue'] ? '' : ' · 已调整强调色明度以保证文字可读';
        content.querySelector(`[data-ratio="${mode}"]`).textContent = `文字对比度 ${appearance.contrast(p.background,p.foreground).toFixed(2)}:1 · 原强调色 ${appearance.contrast(p.background,p.accent).toFixed(2)}:1${adjusted}`;
        content.querySelector(`[data-code="${mode}"]`).textContent = `/* ${mode === 'light' ? '浅色' : '深色'}主题 */\n--background: ${p.background};\n--foreground: ${p.foreground};\n--accent: ${p.accent};`;
      }
      const issues = appearance.validate(draft);
      const warning = content.querySelector('[data-appearance-warning]');
      warning.hidden = issues.length === 0;
      warning.textContent = issues.map(i => `${i.mode === 'light' ? '浅色主题' : '深色主题'}：${i.message}`).join('；');
      content.querySelector('[data-setting="save"]').disabled = !dirty() || issues.length > 0;
      content.querySelector('[data-setting="cancel"]').disabled = !dirty();
      content.querySelector('[data-appearance-status]').textContent = message || (dirty() ? '正在预览 · 尚未保存' : '外观已保存到本机');
    }
    function showSection(next,focusKey=true) {
      const nav = host.querySelector('.av-s-nav');
      const previous = root.AverisMotion.tabRect(nav);
      const contentChanged = section !== next;
      const connection=next==='connection'||next==='api';
      section = next;
      content.classList.toggle('is-connection',connection);
      for (const b of host.querySelectorAll('[data-section]')) b.setAttribute('aria-current', b.dataset.section === section ? 'page' : 'false');
      if (section === 'appearance') renderAppearance();
      else if(connection) {
        if(!connectionPane) {
          connectionPane=document.createElement('div');
          connectionPane.className='av-settings-connection';
          connectionDispose=mountConnection(connectionPane,{...ctx,back:ctx.back?close:null});
        }
        if(!connectionPane.isConnected)content.replaceChildren(connectionPane);
        if(next==='api'&&focusKey)connectionPane.querySelector('[name="key"]').focus();
      } else {
        const p=ctx.project, cfg=root.AverisApp.config(), api=ctx.api;
        const projectButton=p?'<button class="av-ghost" data-pref-action="project">编辑当前项目参数</button>':'';
        const defaults='<button class="av-ghost" data-pref-action="defaults">求解默认设置</button>';
        const sections={
          solve:['新建项目可在高级设置中覆盖默认值。',`<h3>${esc(p?.name||'未选择项目')}</h3><p>求解模型 · ${esc(p?.model||ctx.connection?.apiModel||'跟随模型服务')}</p><p>参赛组别 · ${esc(p?.group||cfg.group)}</p>${projectButton}${defaults}`],
          storage:['项目文件位于本机工作目录，显示名称不改变原始路径。',ctx.desktop?`<h3>工作目录</h3><p>${esc(p?.path||'请先打开项目')}</p>${p?'<button class="av-ghost" data-action="open-folder">打开工作目录</button>':''}<h3>输出目录</h3><p>${esc(p?.outDir||cfg.outDir||'跟随桌面端默认目录')}</p>${projectButton}${defaults}`:'<p>浏览器保留项目文字、附件名称和论文草稿。刷新页面后需重新选择附件。清除站点数据将移除本机草稿。</p>'],
          paper:['在项目参数里选择模板、语言和队伍号。编译设置位于编辑器底部。',`<h3>${esc(p?.paperTemplate||cfg.template)} · ${esc(p?.lang||cfg.lang)}</h3>${projectButton}${defaults}${p||!ctx.desktop?'<button class="av-ghost" data-action="editor">打开论文编辑器</button>':''}`],
          advanced:['联网检索与模型连接分别控制。关闭检索后仍会调用配置的模型。',`<h3>资料来源与环境自检</h3><p>可按项目设置联网策略、环境检查与自动打开目录。启动前仍会检查必要的运行条件。</p>${projectButton}${defaults}`],
          diagnostics:['读取本机环境信息，不发送模型请求。',`${api.checkEnvironment?'<button class="av-ghost" data-pref-action="check">检查运行环境</button>':'<p>当前环境没有桌面诊断接口。</p>'}<pre role="status"></pre>${p?'<button class="av-ghost" data-tab="overview">查看项目运行日志</button>':''}`]
        };
        const [description,body]=sections[next];
        content.innerHTML=head(categories[next],description)+`<div class="av-pref-body">${body}</div>`;
      }
      host.querySelector('.av-s-scroll').scrollTop=0;
      root.AverisMotion.tabs(contentChanged ? previous : null, nav, content);
    }
    async function checkEnvironment(button) {
      const out=content.querySelector('pre');
      button.disabled=true;out.textContent='正在检查…';
      try {
        const result=await ctx.api.checkEnvironment();
        if(result?.success===false)throw Error(result.error||'检查失败');
        out.textContent=Object.entries(result?.results||{}).map(([name,entry])=>
          [name,entry.ok===true?'可用':entry.ok===false?'需处理':'未知',entry.version||''].join(' · ')).join('\n')||'未返回组件状态。';
      }catch(error){out.textContent='检查失败，请重试。'+error.message;}
      finally{button.disabled=false;}
    }
    function onClick(e) {
      const shortcut=e.target.closest('[data-pref-action]');
      if(shortcut) {
        const key=shortcut.dataset.prefAction;
        if(key==='check')checkEnvironment(shortcut);
        else if(key==='project')ctx.configure();else ctx.defaults();
        return;
      }
      const nav = e.target.closest('[data-section]');
      const pref = e.target.closest('[data-pref]');
      const action = e.target.closest('[data-setting]');
      if (nav) { e.stopPropagation(); if(nav.dataset.section!==section)showSection(nav.dataset.section,e.detail>0); return; }
      if (pref) {
        e.stopPropagation();
        const group=pref.closest('.av-s-segment'), previous=root.AverisMotion.tabRect(group);
        draft[pref.dataset.pref] = pref.dataset.value;
        preview(draft);syncAppearance();
        root.AverisMotion.tabs(previous,group);
        return;
      }
      if (!action) return;
      e.stopPropagation();
      if (action.dataset.setting === 'close') close();
      if (action.dataset.setting === 'reset') { draft = appearance.defaults(); preview(draft); renderAppearance(); syncAppearance('已恢复默认预览 · 保存后生效'); }
      if (action.dataset.setting === 'cancel') { draft = appearance.normalize(saved); preview(draft); renderAppearance(); }
      if (action.dataset.setting === 'save') {
        try {
          saved = appearance.save(draft); draft = appearance.normalize(saved);
          preview(saved); ctx.onAppearanceChange?.(saved, true); syncAppearance('外观已保存');
        } catch (err) { syncAppearance(err.message || '保存失败，请重试'); ctx.notice?.(err.message || '无法保存外观', 'error'); }
      }
    }
    function onChange(e) {
      const t = e.target;
      if (t.name === 'appearanceFont') draft.font = t.value;
      else if (t.name === 'appearanceSize') draft.size = Number(t.value);
      else if (t.name === 'appearanceContrast') draft.contrast = t.checked ? 'strong' : 'default';
      else if (t.dataset.preset) {
        const mode = t.dataset.preset, p = appearance.PRESETS[mode].find(v => v.id === t.value);
        if (p) draft[mode] = {preset:p.id,background:p.background,foreground:p.foreground,accent:p.accent};
        else draft[mode].preset = 'custom';
      } else if (t.dataset.color) {
        if (!/^#[\da-f]{6}$/i.test(t.value)) return;
        draft[t.dataset.color][t.dataset.key] = t.value.toLowerCase(); draft[t.dataset.color].preset = 'custom';
      } else return;
      preview(draft); syncAppearance();
    }
    // Native color controls emit input continuously; select controls commit on change.
    function onInput(e) { if (e.target.dataset.color) onChange(e); }
    host.addEventListener('click',onClick);
    host.addEventListener('change',onChange);
    host.addEventListener('input',onInput);
    const unobserve = appearance.observe(() => { if (!disposed) preview(draft); });
    showSection(section);
    return () => {
      disposed = true; connectionDispose?.(); unobserve?.();
      host.removeEventListener('click',onClick); host.removeEventListener('change',onChange); host.removeEventListener('input',onInput);
      appearance.apply(saved); ctx.onAppearanceChange?.(saved, false);
      host.classList.remove('av-settings-ui'); host.replaceChildren();
    };
  }

  root.AverisSettings = { mount };
})(window);
