'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, character => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[character]);

class Control {
  constructor(dataset = {}) {
    this.dataset = dataset;
    this.innerHTML = '';
    this.attributes = {};
    this.scrollTop = 0;
    const classes = new Set();
    this.classList = {
      add: name => classes.add(name),
      remove: name => classes.delete(name),
      contains: name => classes.has(name)
    };
  }
  setAttribute(name, value) { this.attributes[name] = value; }
  querySelector() { return null; }
  focus() {}
  setSelectionRange() {}
  getBoundingClientRect() { return { top: 0, bottom: 400 }; }
  closest(selector) {
    if (selector === 'button[data-tab]' && this.dataset.tab) return this;
    if (selector === '[data-file]' && this.dataset.file) return this;
    if (selector === '[data-act]' && this.dataset.act) return this;
    return null;
  }
}

class Host {
  constructor() {
    this.id = 'avInspector';
    this.innerHTML = '';
    this.listeners = {};
    this.classList = new Control().classList;
    this.preview = new Control();
    this.preview.lastElementChild = new Control();
    this.preview.getBoundingClientRect = () => ({ top: 800, bottom: 1200 });
    this.preview.scrollIntoView = options => { this.preview.scrolledIntoView = options; };
    this.content = new Control();
    this.list = new Control();
    this.filter = new Control();
    this.closeButton = new Control({ act: 'close' });
    this.files = new Map();
  }
  addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
  removeEventListener(type, fn) {
    this.listeners[type] = (this.listeners[type] || []).filter(listener => listener !== fn);
  }
  querySelector(selector) {
    if (selector === '[data-preview]') return this.preview;
    if (selector === '[data-act="close"]') return this.innerHTML.includes('data-act="close"') ? this.closeButton : null;
    if (selector === '.av-i-content') return this.content;
    if (selector === '.av-i-files') return this.innerHTML.includes('class="av-i-files"') ? this.list : null;
    if (selector === '[data-filter]') return this.filter;
    if (selector === '.av-i-file.selected') return [...this.files.values()].find(file => file.classList.contains('selected')) || null;
    return null;
  }
  file(relative) {
    assert.ok(this.innerHTML.includes(`data-file="${escapeHtml(relative)}"`), `file must be rendered before selection: ${relative}`);
    if (!this.files.has(relative)) this.files.set(relative, new Control({ file: relative }));
    return this.files.get(relative);
  }
  replaceChildren() { this.innerHTML = ''; this.preview.innerHTML = ''; }
}

function mountInspector(files, api = {}) {
  const window = {
    AverisMotion: { tabs() {}, tabRect() {}, enter() {} }
  };
  vm.runInNewContext(read('ui-next/inspector.js'), {
    window, console, Date, Set, Array, Object, String, Number, Math, RegExp, Promise, Error
  });
  const host = new Host();
  const ctx = {
    api,
    panels: {},
    desktop: true,
    inline: false,
    project: { name: 'Fixture', path: 'C:/workspace/project' },
    snapshot: { files },
    tab: 'results',
    changeTab() {},
    notice() {},
    stateMessage: (kind, title, detail = '', actions = '') => `<section data-state="${kind}">${escapeHtml(title)} ${escapeHtml(detail)}${actions}</section>`,
    icon: () => '',
    refresh: async () => {},
    close() {},
    reference() {}
  };
  const handle = window.AverisInspector.mount(host, ctx);
  const click = async target => {
    for (const listener of host.listeners.click || []) await listener({ target });
    await Promise.resolve();
  };
  return {
    host, ctx, handle, click,
    select: relative => click(host.file(relative)),
    tab: value => click(Object.assign(new Control({ tab: value }), { parentElement: {} }))
  };
}

test('inspector close and editor buttons delegate to the production workbench action router', () => {
  const inspector = read('ui-next/inspector.js');
  const inspectorCss = read('ui-next/inspector.css');
  const workbench = read('ui-next/workbench.js');
  const app = read('app.js');
  const ipc = read('vendor/kernel-src/src/ipc/file.js');
  const fileService = read('vendor/kernel-src/src/services/file.js');
  assert.match(inspector, /data-action="editor">编辑论文/);
  assert.match(inspector, /data-act="close" aria-label="关闭检查器"/);
  assert.match(inspector, /case 'close': ctx\.close\?\.\(\); break;/);
  assert.match(inspectorCss, /\.av-inspector-ui \.av-i-head \{[^}]*height:auto/, 'wrapped inspector actions keep enough header height for the close button');
  assert.match(workbench, /if \(button\) \{ e\.preventDefault\(\); handleAction\(button\.dataset\.action,e\); return; \}/);
  assert.match(workbench, /if \(action === 'close-panel'\) togglePanel\(false\)/);
  assert.match(workbench, /close:\(\)=>togglePanel\(false\),refresh:\(\)=>loadRunState\(\)/);
  assert.match(workbench, /panels:state\.fileViews\.get\(key\)/);
  assert.match(workbench, /if \(action === 'editor'\) openClassicEditor\(event\)/);
  assert.match(workbench, /bridge\.openProjectInEditor\(\{[^}]*pdfFile:target\?\.dataset\?\.pdfFile\|\|''\}\)/);
  assert.match(app, /openProjectInEditor:function\(project\)/);
  assert.match(app, /openTaskInEditor\(\{title:project\.title\|\|project\.name\|\|'项目',path:project\.path,pdfFile:project\.pdfFile\|\|null,manualPaperEdit:true,real:true\}\)/);
  assert.match(app, /const snapshot=edDirty&&node\.type==='tex',project=edProject\?\.path/);
  const save = app.slice(app.indexOf('function edSave(silent)'), app.indexOf('function sameEditorProject('));
  assert.ok(save.indexOf('averisCreateRevision?.(project') >= 0);
  assert.ok(save.indexOf('averisCreateRevision?.(project') < save.indexOf('writeFileContent(node.path,val)'));
  assert.match(app, /function edChoosePdfForTex\(node\)/);
  assert.match(app, /function edCompile\(\)/);
  assert.ok(app.includes('directCompile(source.path,project.path,single,engine)'));
  assert.match(app, /source=edActive,project=edProject/);
  assert.match(app, /edPdfStatus='stale'/);
  assert.match(app, /edBackToProject/);
  assert.match(app, /AverisNextWorkbench\.returnFromEditor/);
  assert.match(app, /if \(document\.body\.classList\.contains\('av-next'\)\) return;\s*e\.preventDefault\(\); switchView\('workbench'\)/, 'the classic Ctrl+K handler defers to the unified editor');
  assert.match(app, /if \(document\.body\.classList\.contains\('av-next'\)\) return;\s*if \(!\$\('#view-workbench'\)\.classList\.contains\('active'\)\)/, 'classic Ctrl+B/J panel shortcuts defer to the unified shell');
  const allowlist = ipc.indexOf('if (!options?.trusted && !isPathAllowed(filePath))');
  assert.ok(allowlist >= 0 && allowlist < ipc.indexOf('fileService.readFileContent(filePath, maxBytes ? { maxBytes } : undefined)'));
  assert.match(fileService, /readTextSmart\(filePath, requestedMax\)/);
  assert.match(fileService, /fs\.readSync\(fd, buf, 0, maxBytes, 0\)/);
});

test('rendered inspector close control calls the supplied workbench close callback', async () => {
  let closed = 0;
  const h = mountInspector([]);
  h.ctx.close = () => { closed++; };
  const close = h.host.querySelector('[data-act="close"]');
  assert.ok(close);
  assert.match(h.host.innerHTML, /aria-label="关闭检查器"/);
  await h.click(close);
  assert.equal(closed, 1);
  h.handle.dispose();
});

test('inspector delegated close survives refresh and is removed when the panel is disposed', async () => {
  let closed = 0;
  const h = mountInspector([]);
  h.ctx.close = () => { closed++; };
  h.handle.refresh({ files: [] });
  const close = h.host.querySelector('[data-act="close"]');
  await h.click({ closest: selector => close.closest(selector) });
  assert.equal(closed, 1, 'a click from inside the rendered close button reaches its callback once');
  assert.equal(h.host.listeners.click.length, 1, 'refresh keeps one delegated listener');
  h.handle.dispose();
  assert.equal(h.host.listeners.click.length, 0);
  assert.equal(h.host.innerHTML, '');
  await h.click(close);
  assert.equal(closed, 1, 'a disposed inspector no longer handles clicks');
});

test('selected paper previews distinguish editable LaTeX from a read-only PDF and keep filtered files reachable', async () => {
  const paper = { name: '论文.tex', relative: '论文/论文.tex', size: 1000 };
  const tex = mountInspector([paper], { readFileContent: async () => ({ success: true, text: '\\documentclass{article}' }) });
  await tex.select(paper.relative);
  assert.match(tex.host.preview.innerHTML, /data-action="editor">编辑论文/);
  assert.doesNotMatch(tex.host.preview.lastElementChild.innerHTML, /data-pdf-file/);
  tex.handle.dispose();

  const pdf = mountInspector([{ name: '论文.pdf', relative: '论文/论文.pdf', size: 1000 }]);
  await pdf.select('论文/论文.pdf');
  assert.match(pdf.host.preview.lastElementChild.innerHTML, /PDF 只读，编辑论文请打开源文件/);
  assert.match(pdf.host.preview.lastElementChild.innerHTML, /data-action="editor" data-pdf-file="论文\/论文.pdf"/);
  pdf.handle.dispose();

  const none = mountInspector([{ name: 'data.csv', relative: '数据/data.csv', size: 1000 }]);
  assert.doesNotMatch(none.host.innerHTML, /data-action="editor"/);
  none.handle.dispose();

  const filtered = mountInspector([paper, { name: 'notes.txt', relative: 'notes.txt', size: 10 }], {
    readFileContent: async () => ({ success: true, text: 'fixture' })
  });
  const filterInput = filtered.host.listeners.input[0];
  filterInput({ target: { matches: () => true, value: 'notes' } });
  assert.match(filtered.host.innerHTML, /data-file="notes.txt"/);
  assert.doesNotMatch(filtered.host.innerHTML, /data-file="论文\/论文.tex"/);
  filterInput({ target: { matches: () => true, value: '' } });
  await filtered.select(paper.relative);
  assert.match(filtered.host.preview.innerHTML, /data-action="editor">编辑论文/, 'clearing a file filter restores access to the project paper');
  filtered.handle.dispose();
});

test('materials tab safely previews Excel and brings the selected preview into view', async () => {
  const calls = [];
  const h = mountInspector([
    { name: 'Problem A.xlsx', relative: '数据/Problem A.xlsx', size: 2048 },
    { name: 'model-call-events.jsonl', relative: '求解/model-call-events.jsonl', size: 24 }
  ], {
    readFileContent: async (filePath, options) => {
      calls.push([filePath, options]);
      return { success: true, excel: true, sheets: { 数据表: '字段,值\n样本,42\n<script>unsafe</script>' } };
    }
  });
  assert.match(h.host.innerHTML, /model-call-events\.jsonl/);
  const tabs = [];
  h.ctx.changeTab = tab => { tabs.push(tab); };
  await h.tab('materials');
  assert.match(h.host.innerHTML, /data-file="数据\/Problem A.xlsx"/);
  assert.doesNotMatch(h.host.innerHTML, /model-call-events\.jsonl/);
  await h.select('数据/Problem A.xlsx');
  assert.equal(h.host.file('数据/Problem A.xlsx').attributes['aria-current'], 'true');
  assert.equal(h.ctx.panels.materials.selected, '数据/Problem A.xlsx');
  assert.equal(h.host.preview.scrolledIntoView.block, 'start');
  assert.match(h.host.preview.lastElementChild.innerHTML, /数据表/);
  assert.match(h.host.preview.lastElementChild.innerHTML, /样本,42/);
  assert.match(h.host.preview.lastElementChild.innerHTML, /&lt;script&gt;unsafe&lt;\/script&gt;/);
  assert.doesNotMatch(h.host.preview.lastElementChild.innerHTML, /<script>/);
  assert.match(h.host.preview.innerHTML, /data-act="reference">引用/);
  let referenced;
  h.ctx.reference = relative => { referenced = relative; };
  await h.click(new Control({ act: 'reference' }));
  assert.equal(referenced, '数据/Problem A.xlsx');
  assert.equal(calls[0][0], 'C:/workspace/project/数据/Problem A.xlsx');
  assert.equal(calls[0][1].maxBytes, 8 * 1024 * 1024);
  await h.tab('results');
  await h.tab('materials');
  assert.deepEqual(tabs, ['materials', 'results', 'materials']);
  assert.equal(h.ctx.panels.materials.selected, '数据/Problem A.xlsx', 'revisiting materials retains its selected file');
  h.handle.dispose();
});

test('large JSONL is previewed as a bounded prefix with a truncation notice', async () => {
  const calls = [];
  const h = mountInspector([{ name: 'model-call-events.jsonl', relative: '求解/model-call-events.jsonl', size: 737700 }], {
    readFileContent: async (filePath, options) => { calls.push([filePath, options]); return { success: true, text: 'first event line', truncated: true }; }
  });
  await h.select('求解/model-call-events.jsonl');
  assert.match(h.host.preview.lastElementChild.innerHTML, /first event line/);
  assert.match(h.host.preview.lastElementChild.innerHTML, /预览已截断（最多 512 KB）/);
  assert.equal(calls[0][1].maxBytes, 512 * 1024);
  assert.equal(h.host.preview.lastElementChild.attributes['aria-busy'], 'false');
  h.handle.dispose();
});

test('oversized text previews are bounded and report truncation', async () => {
  const calls = [];
  const text = 'short content' + 'x'.repeat(512 * 1024) + 'beyond the preview limit';
  const h = mountInspector([{ name: 'notes.jsonl', relative: 'notes.jsonl', size: 50 }], {
    readFileContent: async (filePath, options) => { calls.push([filePath, options]); return { success: true, text }; }
  });
  await h.select('notes.jsonl');
  assert.match(h.host.preview.lastElementChild.innerHTML, /short content/);
  const shown = h.host.preview.lastElementChild.innerHTML.match(/<pre>([\s\S]*?)<\/pre>/)[1];
  assert.equal(shown.length, 512 * 1024);
  assert.doesNotMatch(shown, /beyond the preview limit/);
  assert.match(h.host.preview.lastElementChild.innerHTML, /预览已截断（最多 512 KB）/);
  assert.equal(calls[0][0], 'C:/workspace/project/notes.jsonl');
  assert.equal(calls[0][1].maxBytes, 512 * 1024);
  h.handle.dispose();
});
