'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
const { EventEmitter } = require('node:events');
const { resolveLatexCompileTarget } = require('../vendor/kernel-src/src/services/latex-compile-target');

const projectSource = fs.readFileSync(path.join(__dirname, '../vendor/kernel-src/src/ipc/project.js'), 'utf8');
const compileStart = projectSource.indexOf("  ipcMain.handle('direct-compile'");
const compileEnd = projectSource.indexOf('\n  // 保存模板前', compileStart);
assert.ok(compileStart >= 0 && compileEnd > compileStart, 'direct-compile handler source is present');
const compileHandlerSource = projectSource.slice(compileStart, compileEnd);

function makeFixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'averis-compile-fixture-'));
  const nested = path.join(root, 'chapters');
  const bin = path.join(root, 'bin');
  fs.mkdirSync(nested);
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'xelatex.exe'), 'fixture compiler');
  const rootTex = path.join(root, 'main.tex');
  const nestedTex = path.join(nested, 'main.tex');
  fs.writeFileSync(rootTex, '\\documentclass{article}\n\\begin{document}ROOT\\end{document}\n');
  fs.writeFileSync(nestedTex, '\\documentclass{article}\n\\begin{document}SELECTED NESTED SOURCE\\end{document}\n');
  fs.writeFileSync(path.join(root, 'main.pdf'), Buffer.from('%PDF-root-original'));
  fs.writeFileSync(path.join(nested, 'main.pdf'), Buffer.from('%PDF-nested-original'));
  return { root, nested, bin, rootTex, nestedTex, nestedPdf: path.join(nested, 'main.pdf'), rootPdf: path.join(root, 'main.pdf') };
}

function makeCompileHandler(bin, spawnMode, spawnCalls) {
  const ipcMain = { handle(channel, handler) { if (channel === 'direct-compile') ipcMain.directCompile = handler; } };
  function spawn(binaryPath, args, options) {
    const proc = new EventEmitter();
    proc.stdout = new EventEmitter();
    proc.stderr = new EventEmitter();
    spawnCalls.push({ binaryPath, args, options });
    const mode = spawnMode.current;
    setImmediate(() => {
      const pdf = path.join(options.cwd, args[args.length - 1].replace(/\.tex$/i, '.pdf'));
      if (mode === 'success') {
        fs.writeFileSync(pdf, Buffer.from('%PDF-new-selected-source'));
        const future = new Date(Date.now() + 5000);
        fs.utimesSync(pdf, future, future);
        proc.emit('close', 0);
      } else {
        fs.writeFileSync(pdf, Buffer.from('%PDF-partial-corruption'));
        if (mode === 'timeout') proc.emit('error', new Error('spawn ETIMEDOUT'));
        else {
          proc.stderr.emit('data', Buffer.from('! Fatal error: fixture failure'));
          proc.emit('close', 1);
        }
      }
    });
    return proc;
  }
  const context = {
    ipcMain,
    activeCompileDirs: new Set(),
    fs,
    path,
    os,
    crypto,
    process,
    console: { log() {}, warn() {}, error() {} },
    procMgr: { track() {} },
    cleanAuxFiles(compileDir, texFile) {
      const base = texFile.replace(/\.tex$/i, '');
      for (const ext of ['.log', '.aux', '.out', '.toc', '.synctex.gz', '.nav', '.snm', '.vrb', '.xdv', '.fls', '.fdb_latexmk']) {
        const auxPath = path.join(compileDir, base + ext);
        try { if (fs.existsSync(auxPath)) fs.unlinkSync(auxPath); } catch (_) {}
      }
    },
    latexEnv: {
      getBinDir() { return bin; },
      isFmtValid() { return true; },
      getLatexEnv() { return { PATH: '' }; },
    },
    toShortPath(p) { return p; },
    resolveLatexCompileTarget,
    require(name) {
      if (name === 'child_process') return { spawn };
      throw new Error('Unexpected require in compile handler: ' + name);
    },
    setTimeout,
    clearTimeout,
  };
  vm.runInNewContext(compileHandlerSource, context, { filename: 'project.js#direct-compile' });
  assert.equal(typeof ipcMain.directCompile, 'function');
  return ipcMain.directCompile;
}

test('same-basename nested manuscript compiles and previews beside the exact selected source', async t => {
  const fixture = makeFixture();
  t.after(() => fs.rmSync(fixture.root, { recursive: true, force: true }));
  const calls = [];
  const handler = makeCompileHandler(fixture.bin, { current: 'success' }, calls);
  const result = await handler(null, { texPath: fixture.nestedTex, workDir: fixture.root, singlePass: true, engine: 'xelatex' });

  assert.equal(result.success, true);
  assert.equal(result.pdfPath, fixture.nestedPdf);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].options.cwd, fixture.nested);
  assert.equal(calls[0].args.at(-1), 'main.tex');
  assert.equal(fs.readFileSync(fixture.nestedPdf, 'utf8'), '%PDF-new-selected-source');
  assert.equal(fs.readFileSync(fixture.rootPdf, 'utf8'), '%PDF-root-original');
  assert.match(fs.readFileSync(fixture.nestedTex, 'utf8'), /SELECTED NESTED SOURCE/);
});

for (const mode of ['failure', 'timeout']) {
  test(`failed compile (${mode}) restores old sibling PDF and preserves source`, async t => {
    const fixture = makeFixture();
    t.after(() => fs.rmSync(fixture.root, { recursive: true, force: true }));
    const oldSource = fs.readFileSync(fixture.nestedTex);
    const oldPdf = fs.readFileSync(fixture.nestedPdf);
    const oldPdfHash = crypto.createHash('sha256').update(oldPdf).digest('hex');
    const calls = [];
    const handler = makeCompileHandler(fixture.bin, { current: mode }, calls);
    const result = await handler(null, { texPath: fixture.nestedTex, workDir: fixture.root, singlePass: true, engine: 'xelatex' });

    assert.equal(result.success, false);
    assert.match(result.error, /恢复编译前 PDF/);
    assert.deepEqual(fs.readFileSync(fixture.nestedTex), oldSource);
    assert.equal(crypto.createHash('sha256').update(fs.readFileSync(fixture.nestedPdf)).digest('hex'), oldPdfHash);
    assert.equal(fs.readFileSync(fixture.rootPdf, 'utf8'), '%PDF-root-original');
    assert.equal(calls[0].options.timeout, 600000);
  });
}
