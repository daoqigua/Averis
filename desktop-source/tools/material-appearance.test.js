'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const appearanceSource = fs.readFileSync(path.join(root, 'ui-next/appearance.js'), 'utf8');
const settingsSource = fs.readFileSync(path.join(root, 'ui-next/settings.js'), 'utf8');
const workbenchSource = fs.readFileSync(path.join(root, 'ui-next/workbench.js'), 'utf8');
const workbenchCss = fs.readFileSync(path.join(root, 'ui-next/workbench.css'), 'utf8');
const visualTokens = fs.readFileSync(path.join(root, 'ui-next/visual-tokens.css'), 'utf8');
function loadApi(windowOverrides = {}) {
  const window = Object.assign({}, windowOverrides);
  const context = { window, console };
  vm.createContext(context);
  vm.runInContext(appearanceSource, context, { filename: 'appearance.js' });
  return window.AverisAppearance;
}
function storage(seed = {}) {
  const values = new Map(Object.entries(seed));
  return {
    values,
    getItem(key) { return values.has(key) ? values.get(key) : null; },
    setItem(key, value) { values.set(key, String(value)); }
  };
}
function fakeBody() {
  const values = {};
  return { dataset: {}, style: { setProperty(key, value) { values[key] = value; } }, values };
}
function mediaQuery(initial = false) {
  const listeners = new Set();
  return {
    matches: initial,
    addEventListener(type, listener) { if (type === 'change') listeners.add(listener); },
    removeEventListener(type, listener) { if (type === 'change') listeners.delete(listener); },
    set(value) {
      this.matches = value;
      for (const listener of [...listeners]) listener({ matches: value });
    },
    listenerCount() { return listeners.size; }
  };
}

const validPalette = {
  light: { preset: 'pure', background: '#ffffff', foreground: '#111111', accent: '#2563eb' },
  dark: { preset: 'graphite', background: '#0f1115', foreground: '#f1f3f4', accent: '#8ab4f8' }
};

test('material modes expose solid defaults and normalize invalid and legacy settings', () => {
  const api = loadApi();
  assert.equal(api.defaults().material, 'solid');
  assert.ok(Object.keys(api.defaults()).includes('material'), 'material is part of the serializable appearance schema');
  assert.deepEqual(Array.from(api.MATERIALS), ['glass', 'soft-glass', 'solid', 'performance']);
  for (const material of api.MATERIALS) assert.equal(api.normalize({ material }).material, material);
  assert.equal(api.normalize({ material: 'unknown' }).material, 'solid');
  assert.equal(api.normalize({ mode: 'dark', ...validPalette }).material, 'solid', 'old schemas migrate to the new default');
});

test('save and load persist an explicitly selected material and normalize old storage', () => {
  const api = loadApi();
  const store = storage();
  const saved = api.save({ ...api.defaults(), material: 'soft-glass' }, store);
  assert.equal(saved.material, 'soft-glass');
  assert.equal(JSON.parse(store.getItem(api.KEY)).material, 'soft-glass');
  assert.equal(api.load(store).material, 'soft-glass');

  const old = storage({ [api.KEY]: JSON.stringify({ mode: 'dark', ...validPalette }) });
  assert.equal(api.load(old).material, 'solid');
  const selectedGlass = storage({ [api.KEY]: JSON.stringify({ ...api.defaults(), material: 'glass' }) });
  assert.equal(api.load(selectedGlass).material, 'glass', 'an existing explicit glass preference survives the default change');
});

test('apply emits material dataset and CSS variables for each selected material', () => {
  const api = loadApi();
  const body = fakeBody();
  const expected = {
    glass: ['64%', '24px', '140%'],
    'soft-glass': ['76%', '12px', '120%'],
    solid: ['100%', '0px', '100%'],
    performance: ['100%', '2px', '100%']
  };
  for (const [material, values] of Object.entries(expected)) {
    api.apply({ ...api.defaults(), material }, body, null);
    assert.equal(body.dataset.material, material);
    assert.equal(body.values['--av-material-alpha'], values[0]);
    assert.equal(body.values['--av-material-blur'], values[1]);
    assert.equal(body.values['--av-material-saturate'], values[2]);
    assert.match(body.values['--av-material-shadow'], /^0 /);
  }
});

test('reduced transparency and forced colors safely apply solid material', () => {
  for (const queryToEnable of ['(prefers-reduced-transparency: reduce)', '(forced-colors: active)']) {
    const api = loadApi({
      matchMedia(query) { return { matches: query === queryToEnable }; }
    });
    const body = fakeBody();
    api.apply({ ...api.defaults(), material: 'glass' }, body, null);
    assert.equal(body.dataset.material, 'solid');
    assert.equal(body.dataset.materialPreference, 'glass');
    assert.equal(body.values['--av-material-blur'], '0px');
  }
});

test('observe reapplies when transparency and forced-colors preferences change and cleans up', () => {
  const queries = {
    '(prefers-color-scheme: dark)': mediaQuery(false),
    '(prefers-reduced-transparency: reduce)': mediaQuery(false),
    '(forced-colors: active)': mediaQuery(false)
  };
  const api = loadApi({ matchMedia(query) { return queries[query] || null; } });
  const body = fakeBody();
  const config = { ...api.defaults(), material: 'glass' };
  api.apply(config, body, queries['(prefers-color-scheme: dark)']);
  let calls = 0;
  const dispose = api.observe(() => { calls++; });
  for (const query of Object.keys(queries)) assert.equal(queries[query].listenerCount(), 1);

  queries['(prefers-reduced-transparency: reduce)'].set(true);
  assert.equal(body.dataset.material, 'solid');
  assert.equal(body.values['--av-material-blur'], '0px');
  assert.equal(calls, 1);
  queries['(prefers-reduced-transparency: reduce)'].set(false);
  assert.equal(body.dataset.material, 'glass', 'the selected material is restored when reduced transparency turns off');
  queries['(forced-colors: active)'].set(true);
  assert.equal(body.dataset.material, 'solid');
  assert.equal(calls, 3);

  dispose();
  for (const query of Object.keys(queries)) assert.equal(queries[query].listenerCount(), 0);
});

test('settings renders the four accessible material choices in its display section', () => {
  assert.match(settingsSource, /group\('material',appearance\.MATERIALS\.map/);
  assert.match(settingsSource, /role="group" aria-label="\$\{label\}"/);
  assert.match(settingsSource, /draft\[pref\.dataset\.pref\] = pref\.dataset\.value/);
  const api = loadApi();
  assert.deepEqual(Array.from(api.MATERIALS, id => api.MATERIAL_LABELS[id]), ['系统玻璃', '轻玻璃', '纯色', '高性能']);
});

test('selected material reaches native Mica bridge and CSS glass retains a solid fallback', () => {
  assert.match(workbenchSource, /api\.setWindowMaterial\(requestedMaterial\)/);
  assert.match(workbenchSource, /activeMaterial === 'glass' \|\| activeMaterial === 'soft-glass' \? 'mica' : 'none'/);
  assert.match(workbenchCss, /body\.av-next\[data-native-material="mica"\]/);
  assert.match(workbenchCss, /backdrop-filter: blur\(var\(--av-material-blur\)\)/);
  assert.match(workbenchCss, /prefers-reduced-transparency: reduce/);
  assert.match(workbenchCss, /forced-colors: active/);
  assert.match(visualTokens, /data-material="glass"/);
  assert.match(visualTokens, /data-material="performance"/);
});
