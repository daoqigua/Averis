'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
const start = source.indexOf('  function edRenderTree(');
const end = source.indexOf('  function edNewFile(', start);
assert.ok(start >= 0 && end > start, 'production editor helpers and run action are present');
const editorSource = source.slice(start, end);

function makeFileTree(files) {
  const folders = new Map();
  for (const file of files) {
    const parts = file.rel.split('/');
    const name = parts.pop();
    let folder = folders;
    for (const part of parts) {
      if (!folder.has(part)) folder.set(part, new Map());
      folder = folder.get(part);
    }
    folder.set(name, { path: file.path, type: 'file' });
  }
  function build(children) {
    return { children: Array.from(children, ([name, child]) => child instanceof Map
      ? { name, type: 'directory', ...build(child) }
      : { name, ...child }) };
  }
  return build(folders);
}

function harness({ files = [], exportPath = 'C:/project/导出/论文.docx' } = {}) {
  const active = files.find(file => file.type === 'tex') || null;
  const textarea = {
    value: active ? '\\documentclass{article}\n\\begin{document}正文\\end{document}' : '',
    selectionStart: 12,
    selectionEnd: 20,
    selectionDirection: 'forward',
    scrollTop: 80,
    readOnly: false,
    disabled: false,
    setSelectionRange(start, end, direction) {
      this.selectionStart = start;
      this.selectionEnd = end;
      this.selectionDirection = direction;
    },
    focus() { this.focused = true; },
  };
  const elements = new Map();
  function element(selector, initial = {}) {
    const value = { ...initial };
    elements.set(selector, value);
    return value;
  }
  element('#fileTree', { innerHTML: '' });
  element('#editorText', textarea);
  for (const selector of ['#btnEditorExport', '#btnEditorSave', '#edPdfRefresh', '#edPdfDownload', '#edPdfFull', '#edRetrySave', '#edCompile', '#edSettingsBtn', '#edSettings', '#edElapsed', '#edLog']) {
    element(selector, { disabled: false, hidden: false, value: 'xelatex', checked: false, textContent: '', inert: false });
  }
  element('#edEngine', { value: 'xelatex' });
  element('.ed-tb-scroll', { inert: false });
  element('#view-editor', { classList: { contains: () => false } });
  element('#edSinglePass', { checked: false });
  const project = { path: 'C:/project', name: '示例论文' };
  const counters = { tree: 0, compile: 0, word: 0 };
  const logs = [];
  const availableFiles = files.map(file => ({ ...file }));
  const api = {
    async writeGetFileTree() {
      counters.tree++;
      return { success: true, tree: makeFileTree(availableFiles) };
    },
    async directCompile() {
      counters.compile++;
      availableFiles.push({ rel: '论文/main.pdf', path: 'C:/project/论文/main.pdf', name: 'main.pdf', type: 'pdf', dir: '论文' });
      return { success: true, pdfPath: 'C:/project/论文/main.pdf' };
    },
    async checkPdfValid() { return true; },
    async averisExportWord(projectPath, relative) {
      counters.word++;
      counters.wordSource = [projectPath, relative];
      availableFiles.push({ rel: '导出/论文.docx', path: exportPath, name: '论文.docx', type: 'file', dir: '导出' });
      return { success: true, path: exportPath };
    },
    async averisDownloadPdf() { return { success: true, path: 'C:/Downloads/main.pdf' }; },
  };
  const context = {
    edLive: true,
    edProject: project,
    edActive: active,
    edNodes: files.map(file => ({ ...file })),
    edDirty: false,
    edSavePending: 0,
    edSavePromise: null,
    edLoading: false,
    edCompiling: false,
    edExporting: false,
    edPdf: '',
    edPdfStatus: 'none',
    edCanCompile: false,
    edType(name) { return name.toLowerCase().endsWith('.tex') ? 'tex' : name.toLowerCase().endsWith('.pdf') ? 'pdf' : 'file'; },
    FILE_ICON: { tex: 'tex', pdf: 'pdf', file: 'file' },
    document: { body: {}, activeElement: textarea },
    window: { electronAPI: api },
    performance: { now: () => 0 },
    setInterval: () => 1,
    clearInterval() {},
    edSave: async () => true,
    edRenderPdf: async () => {},
    edLog(...args) { logs.push(args.join(' ')); },
    edSetStatus() {},
    edLogOpen() {},
    edReport() {},
    edExportResult() {},
    edDownload() {},
    edNote() {},
    edShowErrors() {},
    edSyncDirty() {},
    toast() {},
    esc: value => String(value),
    svg: () => '<svg></svg>',
    $: selector => elements.get(selector),
    $$: () => [],
  };
  vm.createContext(context);
  vm.runInContext(editorSource, context, { filename: 'app.js#editor-preservation' });
  context.edRenderPdf = async () => {};
  context.edExportResult = () => {};
  context.edNote = () => {};
  context.edShowErrors = () => {};
  return { context, textarea, elements, counters, project, availableFiles, logs };
}

test('an empty project cannot start Word export', async () => {
  const h = harness();
  h.context.edUpdateCompileAvailability();
  assert.equal(h.elements.get('#btnEditorExport').disabled, true);

  await h.context.edRun('word');
  assert.equal(h.counters.word, 0);
});

test('Word exports the active master by relative path and never substitutes a different paper for a chapter', async () => {
  for (const name of ['main.tex', 'report.tex']) {
    const files = [name, '论文.tex'].map(name => ({ rel: '论文/'+name, name, type: 'tex', dir: '论文', path: 'C:/project/论文/'+name }));
    const h = harness({ files });
    h.context.edUpdateCompileAvailability();
    assert.equal(h.elements.get('#btnEditorExport').disabled, false);
    await h.context.edRun('word');
    assert.deepEqual(h.counters.wordSource, ['C:/project', '论文/'+name]);
    h.elements.get('#editorText').value = '% \\documentclass{article}\n\\section{Chapter}';
    h.context.edUpdateCompileAvailability();
    assert.equal(h.elements.get('#btnEditorExport').disabled, true);
    await h.context.edRun('word');
    assert.equal(h.counters.word, 1);
  }
});

test('a documentclass that appears only in a LaTeX comment does not enable compilation', () => {
  const h = harness();
  assert.equal(h.context.edHasDocumentClass('% \\documentclass{article}\n\\section{第一章}'), false);
  assert.equal(h.context.edHasDocumentClass('\\documentclass[UTF8]{ctexart}\n% \\documentclass{article}'), true);
  assert.equal(h.context.edHasDocumentClass('\\newcommand{\\percent}{\\%}\n\\documentclass{article}'), true);
});

test('compilation refreshes the project files and preserves the selected source and cursor', async () => {
  const sourceNode = { rel: '论文/main.tex', path: 'C:/project/论文/main.tex', name: 'main.tex', type: 'tex', dir: '论文' };
  const h = harness({ files: [sourceNode] });
  const selection = [h.textarea.selectionStart, h.textarea.selectionEnd, h.textarea.selectionDirection, h.textarea.scrollTop];

  await h.context.edRun('compile');

  assert.equal(h.counters.compile, 1);
  assert.equal(h.counters.tree, 1);
  assert.equal(h.context.edNodes.length, 2, h.logs.join('\n') + '\n' + JSON.stringify(h.context.edNodes));
  assert.match(h.elements.get('#fileTree').innerHTML, /main\.pdf/);
  assert.match(h.elements.get('#fileTree').innerHTML, /class="tree-file active"[^>]*data-rel="论文\/main\.tex"/);
  assert.deepEqual([h.textarea.selectionStart, h.textarea.selectionEnd, h.textarea.selectionDirection, h.textarea.scrollTop], selection);
});

test('Word export refreshes the project files and preserves the selected source and cursor', async () => {
  const sourceNode = { rel: '论文/main.tex', path: 'C:/project/论文/main.tex', name: 'main.tex', type: 'tex', dir: '论文' };
  const h = harness({ files: [sourceNode] });
  const selection = [h.textarea.selectionStart, h.textarea.selectionEnd, h.textarea.selectionDirection, h.textarea.scrollTop];

  await h.context.edRun('word');

  assert.equal(h.counters.word, 1);
  assert.equal(h.counters.tree, 1);
  assert.equal(h.context.edNodes.length, 2, h.logs.join('\n') + '\n' + JSON.stringify(h.context.edNodes));
  assert.match(h.elements.get('#fileTree').innerHTML, /论文\.docx/);
  assert.match(h.elements.get('#fileTree').innerHTML, /class="tree-file active"[^>]*data-rel="论文\/main\.tex"/);
  assert.deepEqual([h.textarea.selectionStart, h.textarea.selectionEnd, h.textarea.selectionDirection, h.textarea.scrollTop], selection);
});
