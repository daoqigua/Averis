/* SPDX-License-Identifier: AGPL-3.0-only */
(function (root) {
  'use strict';

  const KEY = 'averis.appearance.v1';
  const FONTS = [
    { id: 'system', label: '系统默认', stack: '"Segoe UI Variable Text", "Segoe UI", "PingFang SC", "Microsoft YaHei UI", system-ui, sans-serif' },
    { id: 'segoe', label: 'Segoe UI', stack: '"Segoe UI", system-ui, sans-serif' },
    { id: 'noto', label: 'Noto Sans', stack: '"Noto Sans", "Noto Sans CJK SC", sans-serif' },
    { id: 'yahei', label: '微软雅黑', stack: '"Microsoft YaHei", "微软雅黑", sans-serif' }
  ];
  const SIZES = [14, 15, 16, 18];
  const MATERIALS = ['glass', 'soft-glass', 'solid', 'performance'];
  const MATERIAL_LABELS = {
    glass: '系统玻璃',
    'soft-glass': '轻玻璃',
    solid: '纯色',
    performance: '高性能'
  };
  // Material values are kept as CSS-ready strings so callers can apply them directly.
  const MATERIAL_STYLES = Object.freeze({
    glass: Object.freeze({ alpha: '64%', blur: '24px', saturate: '140%', shadow: '0 18px 48px rgba(20, 30, 55, .18)' }),
    'soft-glass': Object.freeze({ alpha: '76%', blur: '12px', saturate: '120%', shadow: '0 12px 32px rgba(20, 30, 55, .12)' }),
    solid: Object.freeze({ alpha: '100%', blur: '0px', saturate: '100%', shadow: '0 8px 24px rgba(20, 30, 55, .08)' }),
    performance: Object.freeze({ alpha: '100%', blur: '2px', saturate: '100%', shadow: '0 4px 12px rgba(20, 30, 55, .06)' })
  });
  const DEFAULT_MATERIAL = 'solid';
  const PRESETS = {
    light: [
      { id: 'pure', label: '晴空 · 澄蓝', background: '#ffffff', foreground: '#0c2240', accent: '#114fb0' },
      { id: 'paper', label: '暖纸', background: '#fffaf0', foreground: '#29251f', accent: '#7048a8' }
    ],
    dark: [
      { id: 'graphite', label: '石墨', background: '#0f1115', foreground: '#f1f3f4', accent: '#8ab4f8' },
      { id: 'midnight', label: '午夜', background: '#080d1a', foreground: '#e8eefc', accent: '#7dd3fc' }
    ]
  };
  const FALLBACK = {
    version: 1,
    mode: 'light',
    contrast: 'default',
    font: 'system',
    light: { preset: 'pure', background: '#ffffff', foreground: '#0c2240', accent: '#114fb0' },
    dark: { preset: 'graphite', background: '#0f1115', foreground: '#f1f3f4', accent: '#8ab4f8' }
  };
  const FONT_IDS = FONTS.map(font => font.id);
  const MODES = ['light', 'dark', 'system'];
  const CONTRASTS = ['default', 'strong'];
  let lastApplied = null;
  let lastTarget = null;
  let lastMedia = null;

  function defaults() {
    const result = {
      version: 1,
      mode: 'light',
      contrast: 'default',
      font: 'system',
      size: 15,
      material: DEFAULT_MATERIAL,
      light: Object.assign({}, FALLBACK.light),
      dark: Object.assign({}, FALLBACK.dark)
    };
    return result;
  }

  function storageValue(config) {
    const plain = {};
    Object.keys(config || {}).forEach(key => { plain[key] = config[key]; });
    plain.material = MATERIALS.includes(config && config.material) ? config.material : DEFAULT_MATERIAL;
    return plain;
  }

  function isObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
  }

  function validHex(value) {
    return typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value);
  }

  function presetFor(mode, id) {
    const presets = PRESETS[mode];
    return presets.find(item => item.id === id) || presets[0];
  }

  function normalizeGroup(input, mode) {
    const fallback = FALLBACK[mode];
    const source = isObject(input) ? input : {};
    const presetId = typeof source.preset === 'string' && (source.preset === 'custom' || PRESETS[mode].some(item => item.id === source.preset))
      ? source.preset : fallback.preset;
    const base = presetId === 'custom' ? fallback : presetFor(mode, presetId);
    // Recognize only complete defaults from previous releases.
    if (mode === 'light' && presetId === 'pure' && source.background === '#ffffff' &&
        ((['#111111', '#202124'].includes(source.foreground) && source.accent === '#2563eb') ||
         (source.foreground === '#20211f' && source.accent === '#262724') ||
         (['#10213e', '#192436'].includes(source.foreground) && source.accent === '#2055c8'))) return { ...fallback };
    let customized = presetId === 'custom';
    const result = {};
    ['background', 'foreground', 'accent'].forEach(key => {
      const supplied = validHex(source[key]);
      result[key] = supplied ? source[key].toLowerCase() : base[key];
      if (result[key] !== base[key]) customized = true;
    });
    result.preset = customized ? 'custom' : presetId;
    return result;
  }

  function normalize(value) {
    const source = isObject(value) ? value : {};
    const result = defaults();
    if (MODES.includes(source.mode)) result.mode = source.mode;
    if (CONTRASTS.includes(source.contrast)) result.contrast = source.contrast;
    if (FONT_IDS.includes(source.font)) result.font = source.font;
    result.light = normalizeGroup(source.light, 'light');
    result.dark = normalizeGroup(source.dark, 'dark');
    if (SIZES.includes(source.size)) result.size = source.size;
    const material = MATERIALS.includes(source.material) ? source.material : DEFAULT_MATERIAL;
    result.material = material;
    return result;
  }

  function channel(value) {
    const c = value / 255;
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  }

  function luminance(hex) {
    const value = hex.slice(1);
    return 0.2126 * channel(parseInt(value.slice(0, 2), 16)) +
      0.7152 * channel(parseInt(value.slice(2, 4), 16)) +
      0.0722 * channel(parseInt(value.slice(4, 6), 16));
  }

  function contrast(bg, fg) {
    if (!validHex(bg) || !validHex(fg)) return 0;
    const a = luminance(bg), b = luminance(fg);
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  }

  function mix(a, b, weight) {
    return '#' + [1,3,5].map(i => {
      const x = parseInt(a.slice(i, i+2), 16), y = parseInt(b.slice(i, i+2), 16);
      return Math.round(x + (y-x)*weight).toString(16).padStart(2,'0');
    }).join('');
  }

  // Keep stored colors intact. Check secondary text and links against every reading surface.
  function tones({background:bg, foreground:ink, accent, preset}, strong) {
    const dark = contrast(bg, '#ffffff') > contrast(bg, '#000000');
    const end = dark ? '#ffffff' : '#000000';
    if (contrast(bg,ink)<4.5) ink=end; // The settings form must stay legible during an invalid preview.
    const surface = (color, weight) => {
      const shade = mix(bg, color, weight);
      return contrast(shade, ink) >= 4.5 ? shade : bg;
    };
    const sky = preset === 'pure';
    const panel = sky ? '#f9fbfe' : surface(ink, dark ? .055 : .025);
    const raised = sky ? '#f1f5fb' : surface(ink, dark ? .115 : .06);
    const selection = sky ? '#e4eeff' : surface(accent, dark ? .16 : .075);
    const readable = color => {
      for (let i=0;i<=20;i++) {
        const tone = mix(color, end, i/20);
        if ([bg,panel,raised,selection].every(base => contrast(base,tone) >= 4.5)) return tone;
      }
      return end;
    };
    const blue = readable(accent);
    return {
      '--av-text':ink, '--av-surface':panel, '--av-surface-2':raised, '--av-surface-raised':dark ? raised : bg,
      '--av-muted':readable(sky && !strong ? '#465f7b' : mix(bg,ink,strong ? .92 : .76)),
      '--av-faint':readable(sky && !strong ? '#4f657f' : mix(bg,ink,strong ? .92 : .68)),
      '--av-blue':blue, '--av-blue-soft':selection,
      '--av-on-accent':contrast(blue,'#ffffff') >= 4.5 ? '#ffffff' : '#000000',
      '--av-green':readable(dark ? '#74d6aa' : '#086649'),
      '--av-amber':readable(dark ? '#f3bf72' : '#805000'),
      '--av-red':readable(dark ? '#ff989d' : '#ad2636')
    };
  }

  function validate(value) {
    const config = normalize(value);
    const issues = [];
    ['light', 'dark'].forEach(mode => {
      const colors = config[mode];
      if (contrast(colors.background, colors.foreground) < 4.5) {
        issues.push({ mode, message: `${mode === 'light' ? '浅色' : '深色'}主题文字与背景对比度不足 4.5:1` });
      }
      if (contrast(colors.background, colors.accent) < 3) {
        issues.push({ mode, message: `${mode === 'light' ? '浅色' : '深色'}主题强调色与背景对比度不足 3:1` });
      }
    });
    return issues;
  }

  function storageOrDefault(storage) {
    if (storage !== undefined) return storage;
    try { return root && root.localStorage; } catch (_) { return null; }
  }

  function load(storage) {
    const store = storageOrDefault(storage);
    if (!store || typeof store.getItem !== 'function') return defaults();
    let raw;
    try { raw = store.getItem(KEY); } catch (_) { return defaults(); }
    if (raw !== null && raw !== undefined) {
      try {
        const config = normalize(JSON.parse(raw));
        return validate(config).length ? defaults() : config;
      } catch (_) { return defaults(); }
    }
    try {
      const legacy = store.getItem('averis.ui.theme');
      if (legacy === 'light' || legacy === 'dark') {
        const migrated = defaults();
        migrated.mode = legacy;
        try { if (typeof store.setItem === 'function') store.setItem(KEY, JSON.stringify(storageValue(migrated))); } catch (_) { /* Keep the usable migrated value even if persistence is unavailable. */ }
        return migrated;
      }
    } catch (_) { /* An inaccessible legacy value is equivalent to no saved preference. */ }
    return defaults();
  }

  function save(value, storage) {
    const config = normalize(value);
    const issues = validate(config);
    if (issues.length) throw new Error(`无法保存外观：${issues.map(item => item.message).join('；')}`);
    const store = storageOrDefault(storage);
    if (!store || typeof store.setItem !== 'function') throw new Error('外观设置存储不可用');
    try {
      store.setItem(KEY, JSON.stringify(storageValue(config)));
    } catch (error) {
      const wrapped = new Error(`保存外观设置失败：${error && error.message ? error.message : '存储不可用'}`);
      wrapped.cause = error;
      throw wrapped;
    }
    return config;
  }

  function getMedia(query) {
    try {
      if (root && typeof root.matchMedia === 'function') return root.matchMedia(query);
    } catch (_) { /* Match media is optional in non-browser environments. */ }
    return null;
  }

  function getDefaultMedia() {
    return getMedia('(prefers-color-scheme: dark)');
  }

  function accessibilityState() {
    const reduced = getMedia('(prefers-reduced-transparency: reduce)');
    const forced = getMedia('(forced-colors: active)');
    return {
      reducedTransparency: !!(reduced && reduced.matches),
      forcedColors: !!(forced && forced.matches)
    };
  }

  function actualTheme(config, media) {
    if (config.mode !== 'system') return config.mode;
    return media && media.matches ? 'dark' : 'light';
  }

  function apply(value, target, media) {
    const config = normalize(value);
    const doc = root && root.document;
    const node = target === undefined ? (doc && doc.body) : target;
    const query = media === undefined ? getDefaultMedia() : media;
    const theme = actualTheme(config, query);
    const font = FONTS.find(item => item.id === config.font) || FONTS[0];
    const materialPreference = MATERIALS.includes(config.material) ? config.material : DEFAULT_MATERIAL;
    const accessibility = accessibilityState();
    // Transparency is disabled for users who request it or when forced colors
    // are active; keep the preference separately so it can be restored later.
    const material = accessibility.reducedTransparency || accessibility.forcedColors ? 'solid' : materialPreference;
    const materialStyle = MATERIAL_STYLES[material] || MATERIAL_STYLES[DEFAULT_MATERIAL];
    const size = config.size || 15;
    const active = config[theme];

    if (node) {
      try {
        if (node.dataset) {
          node.dataset.theme = theme;
          node.dataset.palette = active.preset;
          node.dataset.contrast = config.contrast;
          node.dataset.font = config.font;
          node.dataset.material = material;
          node.dataset.materialPreference = materialPreference;
          node.dataset.reducedTransparency = String(accessibility.reducedTransparency);
          node.dataset.forcedColors = String(accessibility.forcedColors);
        }
        const html = doc && doc.documentElement;
        if (html && html !== node && html.dataset) {
          html.dataset.theme = theme;
          html.dataset.contrast = config.contrast;
          html.dataset.font = config.font;
          html.dataset.material = material;
          html.dataset.materialPreference = materialPreference;
          html.dataset.reducedTransparency = String(accessibility.reducedTransparency);
          html.dataset.forcedColors = String(accessibility.forcedColors);
        }
      } catch (_) { /* Fake or restricted DOM nodes may expose a readonly dataset. */ }
      const style = node.style;
      if (style && typeof style.setProperty === 'function') {
        const vars = {
          '--av-custom-light-bg': config.light.background,
          '--av-custom-light-fg': config.light.foreground,
          '--av-custom-light-accent': config.light.accent,
          '--av-custom-dark-bg': config.dark.background,
          '--av-custom-dark-fg': config.dark.foreground,
          '--av-custom-dark-accent': config.dark.accent,
          '--av-font-ui': font.stack,
          '--av-font-display': font.stack,
          '--av-font-size': `${size}px`,
          '--av-font-scale': String(Number((size / 15).toFixed(4))),
          ...tones(active, config.contrast === 'strong'),
          '--av-material-alpha': materialStyle.alpha,
          '--av-material-blur': materialStyle.blur,
          '--av-material-saturate': materialStyle.saturate,
          '--av-material-shadow': materialStyle.shadow
        };
        Object.keys(vars).forEach(name => style.setProperty(name, vars[name]));
      }
    }
    lastApplied = config;
    lastTarget = node;
    lastMedia = query;
    return config;
  }

  function observe(callback) {
    const themeMedia = lastMedia || getDefaultMedia();
    const mediaQueries = [
      themeMedia,
      getMedia('(prefers-reduced-transparency: reduce)'),
      getMedia('(forced-colors: active)')
    ].filter((media, index, all) => media && all.indexOf(media) === index);
    if (!mediaQueries.length) return function () {};

    const listener = event => {
      const currentThemeMedia = lastMedia || themeMedia;
      if (lastApplied) apply(lastApplied, lastTarget, currentThemeMedia);
      if (typeof callback === 'function') callback(event, lastApplied ? actualTheme(lastApplied, currentThemeMedia) : (currentThemeMedia && currentThemeMedia.matches ? 'dark' : 'light'));
    };
    const cleanups = [];
    mediaQueries.forEach(media => {
      if (typeof media.addEventListener === 'function') {
        media.addEventListener('change', listener);
        cleanups.push(() => media.removeEventListener && media.removeEventListener('change', listener));
      } else if (typeof media.addListener === 'function') {
        media.addListener(listener);
        cleanups.push(() => media.removeListener && media.removeListener(listener));
      }
    });
    return function () { cleanups.forEach(cleanup => cleanup()); };
  }

  const api = { KEY, FONTS, SIZES, MATERIALS, MATERIAL_LABELS, MATERIAL_STYLES, PRESETS, defaults, normalize, load, save, apply, contrast, tones, validate, observe };
  if (root) root.AverisAppearance = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
