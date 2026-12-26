'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../ui-next/appearance.js'), 'utf8');
function loadApi(windowOverrides = {}) {
  const window = Object.assign({}, windowOverrides);
  const context = { window, console };
  vm.createContext(context);
  vm.runInContext(source, context, { filename: 'appearance.js' });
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
function mediaQuery(initial = false, legacy = false) {
  const listeners = new Set();
  return {
    matches: initial,
    addEventListener: legacy ? undefined : function (type, fn) { if (type === 'change') listeners.add(fn); },
    removeEventListener: legacy ? undefined : function (type, fn) { if (type === 'change') listeners.delete(fn); },
    addListener: legacy ? function (fn) { listeners.add(fn); } : undefined,
    removeListener: legacy ? function (fn) { listeners.delete(fn); } : undefined,
    emit(value) { this.matches = value; for (const fn of [...listeners]) fn({ matches: value }); },
    listenerCount() { return listeners.size; }
  };
}

test('API defaults to the cool-white workspace palette and solid material', () => {
  const api = loadApi();
  const config = api.defaults();
  assert.equal(api.KEY, 'averis.appearance.v1');
  assert.deepEqual(JSON.parse(JSON.stringify(config)), {
    version: 1, mode: 'light', contrast: 'default', font: 'system', size: 15, material: 'solid',
    light: { preset: 'pure', background: '#ffffff', foreground: '#0c2240', accent: '#114fb0' },
    dark: { preset: 'graphite', background: '#0f1115', foreground: '#f1f3f4', accent: '#8ab4f8' }
  });
  assert.deepEqual(Array.from(api.SIZES), [14, 15, 16, 18]);
  assert.deepEqual(Array.from(api.PRESETS.light, x => x.id), ['pure', 'paper']);
  assert.deepEqual(Array.from(api.PRESETS.dark, x => x.id), ['graphite', 'midnight']);
  assert.ok(api.FONTS.some(font => font.id === 'segoe'));
  assert.ok(api.contrast('#000000', '#ffffff') > 20.9);
});

test('normalize keeps only allowed schema fields and safely repairs invalid values', () => {
  const api = loadApi();
  const result = api.normalize({
    version: 99, mode: 'sepia', contrast: 'extra', font: 'Comic Sans', size: 17,
    surprise: 'discard me',
    light: { preset: 'paper', background: '#ABCDEF', foreground: 'red', accent: '#7048A8', script: 'discard me' },
    dark: { preset: 'unknown', background: '#00000000', foreground: '#FFFFFF', accent: '#000000' }
  });
  const plain = JSON.parse(JSON.stringify(result));
  assert.equal(plain.version, 1);
  assert.equal(plain.mode, 'light');
  assert.equal(plain.contrast, 'default');
  assert.equal(plain.font, 'system');
  assert.equal(plain.size, 15, 'invalid sizes fall back to the readable default');
  assert.equal(Object.hasOwn(plain, 'surprise'), false);
  assert.deepEqual(plain.light, { preset: 'custom', background: '#abcdef', foreground: '#29251f', accent: '#7048a8' });
  assert.equal(api.normalize({ light: { preset: 'paper' } }).light.preset, 'paper', 'an untouched palette keeps its selected preset');
  assert.deepEqual(plain.dark, { preset: 'custom', background: '#0f1115', foreground: '#ffffff', accent: '#000000' });
  const weak = api.normalize({ light: { preset: 'custom', background: '#ffffff', foreground: '#eeeeee', accent: '#ffffff' } });
  assert.equal(weak.light.foreground, '#eeeeee', 'preview normalization retains valid but low-contrast colors');
  assert.equal(weak.light.preset, 'custom', 'customized colors are not mislabeled as a preset');
  assert.equal(api.validate(weak).length, 2);
});

test('save/load round-trip, migration, and storage failure handling', () => {
  const api = loadApi();
  const store = storage();
  const saved = api.save({ ...api.defaults(), mode: 'dark', contrast: 'strong', size: 16 }, store);
  assert.equal(saved.mode, 'dark');
  assert.equal(saved.size, 16);
  assert.deepEqual(JSON.parse(JSON.stringify(api.load(store))), JSON.parse(JSON.stringify(saved)));

  const legacy = storage({ 'averis.ui.theme': 'dark' });
  assert.equal(api.load(legacy).mode, 'dark');
  assert.ok(legacy.values.has(api.KEY), 'migration writes the versioned schema');
  const presentButInvalid = storage({ [api.KEY]: '{broken', 'averis.ui.theme': 'dark' });
  assert.equal(api.load(presentButInvalid).mode, 'light', 'a present new schema blocks legacy fallback');

  assert.throws(() => api.save(api.defaults(), { setItem() { throw new Error('quota'); } }), /保存外观设置失败.*quota/);
  assert.throws(() => api.save(api.defaults(), null), /存储不可用/);
});

test('save rejects weak contrast and load restores defaults for untrusted weak colors', () => {
  const api = loadApi();
  const weak = api.defaults();
  weak.light = { preset: 'custom', background: '#ffffff', foreground: '#eeeeee', accent: '#ffffff' };
  assert.throws(() => api.save(weak, storage()), /对比度不足/);
  const hostileStore = storage({ [api.KEY]: JSON.stringify(weak) });
  assert.deepEqual(JSON.parse(JSON.stringify(api.load(hostileStore))), JSON.parse(JSON.stringify(api.defaults())));
});

test('apply handles system mode, accessibility marker, font and size variables', () => {
  const html = { dataset: {} };
  const api = loadApi({ document: { documentElement: html } });
  const body = fakeBody();
  const media = mediaQuery(true);
  const config = api.defaults();
  config.mode = 'system';
  config.contrast = 'strong';
  config.font = 'noto';
  config.size = 18;
  api.apply(config, body, media);
  assert.equal(body.dataset.theme, 'dark');
  assert.equal(html.dataset.theme, 'dark', 'the document root mirrors the resolved theme');
  assert.equal(body.dataset.contrast, 'strong');
  assert.equal(body.dataset.font, 'noto');
  assert.equal(body.values['--av-custom-light-bg'], '#ffffff');
  assert.equal(body.values['--av-custom-dark-fg'], '#f1f3f4');
  assert.equal(body.values['--av-font-size'], '18px');
  assert.equal(body.values['--av-font-scale'], '1.2');
  assert.match(body.values['--av-font-ui'], /Noto Sans/);
  assert.equal(body.values['--av-font-display'], body.values['--av-font-ui']);
  assert.equal(body.values['--av-on-accent'], '#000000', 'the light dark-mode accent uses a readable black label');
  assert.ok(api.contrast(body.values['--av-blue'], body.values['--av-on-accent']) >= 4.5);

  const preview = api.defaults();
  preview.light = { preset: 'custom', background: '#ffffff', foreground: '#202124', accent: '#ffff00' };
  api.apply(preview, body, media);
  assert.equal(body.values['--av-custom-light-accent'], '#ffff00', 'the saved palette remains available during preview');
  assert.notEqual(body.values['--av-blue'], preview.light.accent, 'low-contrast accents receive a readable rendering tone');
  assert.equal(body.values['--av-on-accent'], '#ffffff', 'the adjusted dark accent uses a readable white label');
  assert.ok(api.contrast(body.values['--av-blue'], preview.light.background) >= 4.5);
  assert.ok(api.contrast(body.values['--av-blue'], body.values['--av-on-accent']) >= 4.5);
  api.apply(api.defaults(), body, media);
  assert.equal(body.values['--av-on-accent'], '#ffffff', 'the deep-blue light-mode accent keeps a readable white label');
  assert.ok(api.contrast(api.defaults().light.accent, body.values['--av-on-accent']) >= 4.5);
  assert.equal(api.apply(api.defaults(), null, null).mode, 'light', 'applying without a DOM is harmless');
});

test('observe reapplies on system changes and cleanup supports modern and legacy listeners', () => {
  const api = loadApi();
  const body = fakeBody();
  const modern = mediaQuery(false);
  const config = api.defaults();
  config.mode = 'system';
  api.apply(config, body, modern);
  let calls = 0;
  const dispose = api.observe(() => { calls++; });
  assert.equal(modern.listenerCount(), 1);
  modern.emit(true);
  assert.equal(body.dataset.theme, 'dark');
  assert.equal(calls, 1);
  dispose();
  assert.equal(modern.listenerCount(), 0);

  const legacy = mediaQuery(false, true);
  api.apply(config, body, legacy);
  const disposeLegacy = api.observe(() => { calls++; });
  legacy.emit(true);
  assert.equal(body.dataset.theme, 'dark');
  disposeLegacy();
  assert.equal(legacy.listenerCount(), 0);
  assert.equal(calls, 2);
});
