'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../ui-next/settings.js'), 'utf8');

class MiniElement {
  constructor(tag, attributes = {}) {
    this.tagName = tag.toUpperCase();
    this.attributes = { ...attributes };
    this.listeners = Object.create(null);
    this.disabled = Object.prototype.hasOwnProperty.call(attributes, 'disabled');
    this.hidden = Object.prototype.hasOwnProperty.call(attributes, 'hidden');
    this.value = attributes.value || '';
    this.textContent = '';
    this.className = attributes.class || '';
    this._innerHTML = '';
    this._children = [];
  }
  addEventListener(type, callback) { (this.listeners[type] ||= []).push(callback); }
  fire(type) { return (this.listeners[type] || []).map(fn => fn({ target: this }))[0]; }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  removeAttribute(name) { delete this.attributes[name]; }
  getAttribute(name) { return this.attributes[name] == null ? null : this.attributes[name]; }
  focus() { this.focused = true; }
  get dataset() {
    return Object.fromEntries(Object.entries(this.attributes)
      .filter(([name]) => name.startsWith('data-'))
      .map(([name, value]) => [name.slice(5).replace(/-([a-z])/g, (_, letter) => letter.toUpperCase()), value]));
  }
  matches(selector) {
    if (selector.startsWith('.')) return this.className.split(/\s+/).includes(selector.slice(1));
    const match = selector.match(/^\[([^=\]]+)(?:="([^"]*)")?\]$/);
    if (!match) return false;
    const [, key, value] = match;
    return Object.prototype.hasOwnProperty.call(this.attributes, key) && (value === undefined || this.attributes[key] === value);
  }
  querySelectorAll(selector) {
    const selectors = selector.split(',').map(part => part.trim());
    const found = [];
    for (const node of this._children) {
      if (selectors.some(part => node.matches(part))) found.push(node);
      found.push(...node.querySelectorAll(selector));
    }
    return found;
  }
  querySelector(selector) {
    const found = this.querySelectorAll(selector)[0];
    if (found) return found;
    if (selector === '.av-s-model-check' && this.className.split(/\s+/).includes('av-s-model-option')) {
      return this._selectionCheck ||= new MiniElement('span', { class: 'av-s-model-check' });
    }
    return null;
  }
  set innerHTML(html) {
    this._innerHTML = String(html);
    this._children = [];
    const tags = /<([a-z][\w-]*)\b([^>]*)>/gi;
    let match;
    while ((match = tags.exec(this._innerHTML))) {
      const attrs = {};
      const raw = match[2];
      const attrPattern = /([:\w-]+)(?:="([^"]*)")?/g;
      let attr;
      while ((attr = attrPattern.exec(raw))) attrs[attr[1]] = attr[2] === undefined ? '' : attr[2];
      this._children.push(new MiniElement(match[1], attrs));
    }
  }
  get innerHTML() { return this._innerHTML; }
}

class MiniHost extends MiniElement {
  constructor() {
    super('main');
    this._children = [];
    this.classes = new Set();
    this.classList = { add: name => this.classes.add(name), remove: name => this.classes.delete(name) };
  }
  replaceChildren() { this._children = []; this._innerHTML = ''; }
}

function deferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}
function fixture(api = {}, options = {}) {
  const host = new MiniHost();
  const window = { ...options.window };
  vm.runInNewContext(source, { window, URL, Math, Promise, Error, String, Array, JSON });
  const dispose = window.AverisSettings.mount(host, { api });
  const field = name => host.querySelector(`[name="${name}"]`);
  field('base').value = 'https://models.example/v1';
  field('key').value = 'fixture-api-key';
  return { host, field, dispose, window };
}

// A tiny DOM shim is sufficient here because the production UI uses native controls and delegates no model logic externally.
test('the catalog request allows an empty model ID and selected rows invalidate testing and saving', async () => {
  const calls = [], latency = [];
  const probe = payload => {
    calls.push(payload);
    if (payload.mode === 'models') return Promise.resolve({ success: true, models: [{ id: 'model-alpha' }, { id: 'model-beta' }] });
    return latency.shift()();
  };
  const h = fixture({ averisApiProbe: probe });
  assert.equal(h.field('model').value, '');
  await h.host.querySelector('[data-action="models"]').fire('click');
  assert.equal(calls[0].mode, 'models');
  assert.equal(calls[0].model, '');
  assert.equal(h.host.querySelector('[data-model-count]').textContent, '2 个模型');

  await h.host.querySelector('[data-model-id="model-alpha"]').fire('click');
  assert.equal(h.field('model').value, 'model-alpha');
  assert.equal(h.host.querySelector('[data-model-id="model-alpha"]').getAttribute('aria-pressed'), 'true');
  assert.equal(h.host.querySelector('[data-action="save"]').disabled, true);
  assert.match(h.host.querySelector('[data-result]').textContent, /重新测试连接并保存/);

  latency.push(() => Promise.resolve({ success: true, status: 200, ms: 4 }));
  await h.host.querySelector('[data-action="test"]').fire('click');
  assert.equal(h.host.querySelector('[data-action="save"]').disabled, false);

  const pendingTest = deferred();
  latency.push(() => pendingTest.promise);
  const testRun = h.host.querySelector('[data-action="test"]').fire('click');
  assert.equal(h.host.querySelector('[data-action="test"]').disabled, true);
  await h.host.querySelector('[data-model-id="model-beta"]').fire('click');
  pendingTest.resolve({ success: true, status: 200, ms: 2 });
  await testRun;
  assert.equal(h.field('model').value, 'model-beta');
  assert.equal(h.host.querySelector('[data-model-id="model-beta"]').getAttribute('aria-pressed'), 'true');
  assert.equal(h.host.querySelector('[data-action="save"]').disabled, true, 'the stale success must not enable save');
  assert.match(h.host.querySelector('[data-result]').textContent, /已选择模型：model-beta/);
});

test('editing the endpoint invalidates an in-flight model catalog response', async () => {
  const pending = deferred(), calls = [];
  const h = fixture({ averisApiProbe: payload => { calls.push(payload); return pending.promise; } });
  const fetching = h.host.querySelector('[data-action="models"]').fire('click');
  assert.equal(h.host.querySelector('[data-action="models"]').disabled, true);
  h.field('base').value = 'https://other.example/v1';
  h.field('base').fire('input');
  pending.resolve({ success: true, models: [{ id: 'stale-model' }] });
  await fetching;
  assert.equal(calls[0].mode, 'models');
  assert.equal(h.host.querySelector('[data-model-count]').textContent, '尚未获取');
  assert.equal(h.host.querySelector('[data-model-id="stale-model"]'), null);
  assert.equal(h.host.querySelector('[data-action="save"]').disabled, true);
});

test('credentials stay on their origin and become masked after a provider, host or protocol change', async () => {
  const calls = [];
  const h = fixture({ averisApiProbe: async payload => { calls.push(payload); return { success: true }; } });
  const reveal = h.host.querySelector('[data-action="reveal-key"]');
  const change = (name, value) => {
    h.field(name).value = value;
    h.field(name).fire(name === 'base' || name === 'key' ? 'input' : 'change');
  };
  change('base', 'https://models.example/v1');
  change('key', 'fixture-key');
  change('base', 'https://models.example:443/other');
  assert.equal(h.field('key').value, 'fixture-key');
  h.field('model').value = 'model';
  for (const [name, value] of [['base','https://localhost/v1'], ['protocol','http:'], ['provider','openai']]) {
    change('key', 'fixture-key');
    reveal.fire('click');
    change(name, value);
    assert.equal(h.field('key').value, '');
    assert.equal(h.field('key').type, 'password');
    assert.equal(reveal.getAttribute('aria-pressed'), 'false');
    await h.host.querySelector('[data-action="models"]').fire('click');
    await h.host.querySelector('[data-action="test"]').fire('click');
    assert.equal(calls.length, 0);
  }
});

test('preview disables catalog fetching and explains why; it does not expose a key in markup', () => {
  const h = fixture({});
  const button = h.host.querySelector('[data-action="models"]');
  assert.equal(button.disabled, true);
  assert.match(h.host.innerHTML, /浏览器仅预览配置，不会测试或保存密钥/);
  assert.match(h.host.innerHTML, /GET \/models/);
  assert.match(h.host.innerHTML, /获取目录仅发送 GET \/models 请求，不调用模型/);
  assert.doesNotMatch(h.host.innerHTML, /fixture-api-key/);
  assert.equal(h.host.querySelectorAll('[name="base"]').length, 1);
  assert.match(h.host.innerHTML, /<label for="av-s-base-[^"]+">API Base URL<\/label>/);
});

test('fetching with a stored connection sends no saved key and keeps an empty model empty', async () => {
  const calls = [];
  const host = new MiniHost();
  const api = {
    averisWorkbench: async action => action === 'connectionLoad' ? ({ success: true, connection: {
      apiBase: 'https://stored.example/v1', apiModel: '', apiFormat: 'openai', apiProvider: 'custom', hasKey: true
    } }) : ({ success: true }),
    averisApiProbe: payload => { calls.push(payload); return Promise.resolve({ success: true, models: [] }); }
  };
  const window = {};
  vm.runInNewContext(source, { window, URL, Math, Promise, Error, String, Array, JSON });
  window.AverisSettings.mount(host, { api });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(host.querySelector('[name="key"]').value, '');
  assert.equal(host.querySelector('[name="model"]').value, '');
  await host.querySelector('[data-action="models"]').fire('click');
  assert.equal(calls[0].base, 'https://stored.example/v1');
  assert.equal(calls[0].key, '');
  assert.equal(calls[0].model, '');
  assert.equal(calls[0].useStoredConnection, true);
  assert.doesNotMatch(host.innerHTML, /localStorage|stored-secret/);
  const base = host.querySelector('[name="base"]');
  for (const url of ['https://other.example', 'https://stored.example/v1']) {
    base.value = url;
    base.fire('input');
    await host.querySelector('[data-action="models"]').fire('click');
  }
  assert.equal(calls.length, 1);
});

test('stream-required test errors are explained while preserving the server message', async () => {
  const h = fixture({ averisApiProbe: async () => ({ success: false, error: 'Gateway only accepts streaming requests' }) });
  h.field('model').value = 'test-model';
  h.field('model').fire('input');
  await h.host.querySelector('[data-action="test"]').fire('click');
  const message = h.host.querySelector('[data-result]').textContent;
  assert.match(message, /服务端要求 SSE 流式输出/);
  assert.match(message, /Gateway only accepts streaming requests/);
});

test('a late connection load does not replace fields the user has already edited', async () => {
  const load = deferred();
  const api = {
    averisWorkbench: action => action === 'connectionLoad' ? load.promise : Promise.resolve({ success: true }),
    averisApiProbe: async () => ({ success: true })
  };
  const host = new MiniHost(), window = {};
  vm.runInNewContext(source, { window, URL, Math, Promise, Error, String, Array, JSON });
  window.AverisSettings.mount(host, { api });
  host.querySelector('[name="base"]').value = 'https://draft.example/v1';
  host.querySelector('[name="base"]').fire('input');
  host.querySelector('[name="key"]').value = 'draft-key';
  host.querySelector('[name="key"]').fire('input');
  load.resolve({ success: true, connection: { apiBase: 'https://saved.example/v1', apiModel: 'saved-model', apiFormat: 'openai', apiProvider: 'custom', hasKey: true } });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(host.querySelector('[name="base"]').value, 'https://draft.example/v1');
  assert.equal(host.querySelector('[name="key"]').value, 'draft-key');
  assert.equal(host.querySelector('[name="model"]').value, '');
});

const legacySource = fs.readFileSync(path.join(__dirname, '../app.js'), 'utf8');
const legacyCatalog = {};
vm.runInNewContext(legacySource.slice(legacySource.indexOf('  var PROVIDERS = ['), legacySource.indexOf('  // 已下线（或即将下线）旧模型名')), legacyCatalog);
const providers = legacyCatalog.PROVIDERS;
function catalogWindow(initial = {}) {
  const entries = new Map(Object.entries(initial));
  return { AverisApp: { modelProviders: () => JSON.parse(JSON.stringify(providers)) }, localStorage: { getItem: key => entries.get(key) || null, setItem: (key,value) => entries.set(key,value) }, entries };
}

test('provider presets reuse the existing catalog and fill the original endpoint, format and model', () => {
  const h = fixture({}, { window: catalogWindow() });
  for (const original of providers) assert.match(h.host.innerHTML, new RegExp('value="' + original.id + '"'));
  const chosen = providers.find(p => p.id === 'deepseek');
  h.field('provider').value = chosen.id;
  h.field('provider').fire('change');
  assert.equal(h.field('base').value, chosen.base);
  assert.equal(h.field('format').value, chosen.format);
  assert.equal(h.field('model').value, chosen.def);
  assert.ok(h.host.querySelector('[data-model-id="' + chosen.models[1].id + '"]'));
  assert.match(h.host.querySelector('[data-model-count]').textContent, /预设目录/);
});

test('changing providers clears the old key before a request can reach the new endpoint', async () => {
  const calls = [];
  const h = fixture({ averisApiProbe: async payload => {
    calls.push(payload);
    return { success: true, status: 200, ms: 1 };
  } }, { window: catalogWindow() });

  h.field('provider').value = 'openai';
  h.field('provider').fire('change');

  assert.equal(h.field('base').value, providers.find(provider => provider.id === 'openai').base);
  assert.equal(h.field('key').value, '');
  await h.host.querySelector('[data-action="test"]').fire('click');
  assert.equal(calls.length, 0, 'the new endpoint must not receive the previous provider key');
  assert.match(h.host.querySelector('[data-result]').textContent, /API Key/);
});

test('saved legacy and unknown provider IDs remain selectable without rewriting their connection', async () => {
  for (const id of ['moonshot', 'private-vendor']) {
    const calls = [], api = { averisWorkbench: async (action,payload) => {
      calls.push({ action,payload });
      return { success:true, connection:{ apiProvider:id, apiBase:'https://saved.example/v1', apiFormat:'responses', apiModel:'saved-model', hasKey:true } };
    } };
    const h = fixture(api, { window: catalogWindow() });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(h.field('provider').value, id);
    assert.equal(h.field('base').value, 'https://saved.example/v1');
    assert.equal(h.field('format').value, 'responses');
    assert.equal(h.field('model').value, 'saved-model');
    assert.match(h.host.innerHTML, new RegExp('value="' + id + '" selected'));
    assert.equal(calls.length, 1);
  }
});

test('provider catalogs reuse the existing cache and fresh discovery persists model IDs only', async () => {
  const chosen = providers.find(p => p.id === 'deepseek');
  const state = catalogWindow({ 'averis.api.catalog.v1': JSON.stringify({ deepseek:{ at:'2026-12-01T00:00:00Z',models:[{id:'cached-model'}] } }) });
  const h = fixture({ averisApiProbe: async () => ({success:true,models:[{id:'fresh-model'}]}) }, { window:state });
  h.field('provider').value = chosen.id;
  h.field('provider').fire('change');
  h.field('key').value = 'fixture-api-key-for-deepseek';
  h.field('key').fire('input');
  assert.ok(h.host.querySelector('[data-model-id="cached-model"]'));
  assert.match(h.host.querySelector('[data-model-count]').textContent, /本机缓存/);
  await h.host.querySelector('[data-action="models"]').fire('click');
  const saved = state.entries.get('averis.api.catalog.v1');
  assert.match(saved, /fresh-model/);
  assert.doesNotMatch(saved, /fixture-api-key/);
  assert.equal(JSON.parse(saved).deepseek.models[0].id, 'fresh-model');
});

test('a legacy provider-only cache key remains usable for a custom endpoint', () => {
  const state = catalogWindow({ 'averis.api.catalog.v1': JSON.stringify({ custom:{ at:'2026-12-01T00:00:00Z',models:[{id:'legacy-custom-model'}] } }) });
  const h = fixture({}, { window: state });
  h.field('base').value = 'https://gateway.example/v1';
  h.field('base').fire('input');
  assert.ok(h.host.querySelector('[data-model-id="legacy-custom-model"]'));
});

test('a successful cache check keeps the verified connection available for saving', async () => {
  const calls = [], saved = [], cache = deferred();
  const h = fixture({
    averisApiProbe: async payload => {
      calls.push(payload);
      return payload.mode === 'cache' ? cache.promise : { success: true, status: 200, ms: 5 };
    },
    averisWorkbench: async (action, payload) => {
      if (action === 'connectionSave') {
        saved.push(payload);
        return { success: true, connection: { ...payload, hasKey: true } };
      }
      return { success: true };
    }
  });
  h.field('model').value = 'test-model';
  const reveal = h.host.querySelector('[data-action="reveal-key"]');
  assert.ok(reveal);
  reveal.fire('click');
  assert.equal(h.field('key').type, 'text');
  reveal.fire('click');
  assert.equal(h.field('key').type, 'password');

  await h.host.querySelector('[data-action="test"]').fire('click');
  const pending = h.host.querySelector('[data-action="cache"]').fire('click');
  assert.equal(h.host.querySelector('[data-action="save"]').disabled, true, 'saving waits for the cache request to finish');
  cache.resolve({ success: true, ms1: 5, ms2: 2, hit: 128, miss: 4 });
  await pending;

  assert.deepEqual(calls.map(call => call.mode), ['latency', 'cache']);
  assert.match(h.host.querySelector('[data-result]').textContent, /128/);
  assert.equal(h.host.querySelector('[data-action="save"]').disabled, false);
  await h.host.querySelector('[data-action="save"]').fire('click');
  assert.equal(saved.length, 1);
  assert.equal(saved[0].apiModel, 'test-model');
  assert.equal(calls.length, 2, 'saving does not require another latency test');
});

test('a failed cache check does not revoke an unchanged successful connection test', async () => {
  const calls = [], saved = [];
  const h = fixture({
    averisApiProbe: async payload => {
      calls.push(payload.mode);
      return payload.mode === 'cache'
        ? { success: false, error: 'cache usage unavailable' }
        : { success: true, status: 200, ms: 5 };
    },
    averisWorkbench: async (action, payload) => {
      if (action === 'connectionSave') saved.push(payload);
      return { success: true, connection: { ...payload, hasKey: true } };
    }
  });
  for (let i = 0; i < 5; i++) await Promise.resolve();
  h.field('base').value = 'https://models.example/v1';
  h.field('key').value = 'fixture-api-key';
  h.field('model').value = 'test-model';
  const reveal = h.host.querySelector('[data-action="reveal-key"]');
  reveal.fire('click');
  reveal.fire('click');

  await h.host.querySelector('[data-action="test"]').fire('click');
  assert.deepEqual(calls, ['latency']);
  assert.match(h.host.querySelector('[data-result]').textContent, /连接测试通过/);
  assert.equal(h.host.querySelector('[data-action="save"]').disabled, false);
  assert.equal(h.host.querySelector('[data-action="cache"]').disabled, false);

  await h.host.querySelector('[data-action="cache"]').fire('click');

  assert.match(h.host.querySelector('[data-result]').textContent, /cache usage unavailable/);
  assert.deepEqual(calls, ['latency', 'cache']);
  assert.equal(h.host.querySelector('[data-result]').className, 'av-s-test error');
  assert.equal(h.host.querySelector('[data-action="save"]').disabled, false);
  await h.host.querySelector('[data-action="save"]').fire('click');
  assert.equal(saved.length, 1);
  assert.equal(saved[0].apiModel, 'test-model');
  assert.deepEqual(calls, ['latency', 'cache'], 'saving does not repeat the successful latency test');
});

test('a cache check alone does not establish connection verification', async () => {
  const saved = [];
  const h = fixture({
    averisApiProbe: async () => ({ success: true, ms1: 5, ms2: 2, hit: 128 }),
    averisWorkbench: async (action, payload) => {
      if (action === 'connectionSave') saved.push(payload);
      return { success: true };
    }
  });
  h.field('model').value = 'test-model';

  await h.host.querySelector('[data-action="cache"]').fire('click');
  await h.host.querySelector('[data-action="save"]').fire('click');

  assert.equal(saved.length, 0);
});

test('a late cache result cannot revalidate a model edited during the request', async () => {
  const cache = deferred(), saved = [];
  const h = fixture({
    averisApiProbe: async payload => payload.mode === 'cache' ? cache.promise : { success: true, status: 200 },
    averisWorkbench: async (action, payload) => {
      if (action === 'connectionSave') saved.push(payload);
      return { success: true };
    }
  });
  h.field('model').value = 'verified-model';
  await h.host.querySelector('[data-action="test"]').fire('click');
  const pending = h.host.querySelector('[data-action="cache"]').fire('click');
  h.field('model').value = 'changed-model';
  h.field('model').fire('input');
  cache.resolve({ success: true, ms1: 5, ms2: 2, hit: 128 });
  await pending;
  await h.host.querySelector('[data-action="save"]').fire('click');

  assert.equal(saved.length, 0);
  assert.match(h.host.querySelector('[data-result]').textContent, /重新测试/);
});
