'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

const servicePath = path.join(__dirname, '../vendor/kernel-src/src/services/file.js');
const serviceSource = fs.readFileSync(servicePath, 'utf8');
const pathGuard = require('../vendor/kernel-src/src/core/path-guard');

function loadFileService(fsOverride = fs) {
  const module = { exports: {} };
  const context = {
    module,
    exports: module.exports,
    __dirname: path.dirname(servicePath),
    process,
    console,
    require(name) {
      if (name === 'path') return path;
      if (name === 'fs') return fsOverride;
      if (name === 'os') return os;
      if (name === 'crypto') return require('node:crypto');
      if (name === '../core/logger') return { log() {}, warn() {}, error() {} };
      if (name === '../core/path-guard') return pathGuard;
      if (name === 'electron') throw new Error('Electron is not available in this isolated test');
      if (name === 'util') return require('node:util');
      throw new Error('Unexpected file-service dependency: ' + name);
    },
  };
  vm.runInNewContext(serviceSource, context, { filename: 'services/file.js' });
  return module.exports;
}

function makeFixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'averis-atomic-write-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const sourcePath = path.join(root, 'main.tex');
  const pdfPath = path.join(root, 'main.pdf');
  fs.writeFileSync(sourcePath, Buffer.from('previous TeX source\n'));
  fs.writeFileSync(pdfPath, Buffer.from('%PDF-previous compiled output'));
  return { root, sourcePath, pdfPath };
}

test('empty LaTeX save failure leaves source and existing PDF unchanged', async t => {
  const fixture = makeFixture(t);
  const oldSource = fs.readFileSync(fixture.sourcePath);
  const oldPdf = fs.readFileSync(fixture.pdfPath);
  const service = loadFileService();
  service.init({ projectsDir: fixture.root });

  const result = await service.writeFileContent(fixture.sourcePath, '');

  assert.equal(result.success, false);
  assert.match(result.error, /为空/);
  assert.deepEqual(fs.readFileSync(fixture.sourcePath), oldSource);
  assert.deepEqual(fs.readFileSync(fixture.pdfPath), oldPdf);
  assert.deepEqual(fs.readdirSync(fixture.root).sort(), ['main.pdf', 'main.tex']);
});

test('atomic replacement failure preserves the previous source and PDF bytes', async t => {
  const fixture = makeFixture(t);
  const oldSource = fs.readFileSync(fixture.sourcePath);
  const oldPdf = fs.readFileSync(fixture.pdfPath);
  const failingFs = Object.create(fs);
  failingFs.renameSync = () => { const error = new Error('simulated disk replacement failure'); error.code = 'EIO'; throw error; };
  const service = loadFileService(failingFs);
  service.init({ projectsDir: fixture.root });

  const result = await service.writeFileContent(fixture.sourcePath, 'replacement source\n');

  assert.equal(result.success, false);
  assert.match(result.error, /simulated disk replacement failure/);
  assert.deepEqual(fs.readFileSync(fixture.sourcePath), oldSource);
  assert.deepEqual(fs.readFileSync(fixture.pdfPath), oldPdf);
  assert.deepEqual(fs.readdirSync(fixture.root).sort(), ['main.pdf', 'main.tex']);
});

test('successful atomic save replaces the selected source once', async t => {
  const fixture = makeFixture(t);
  const service = loadFileService();
  service.init({ projectsDir: fixture.root });

  const result = await service.writeFileContent(fixture.sourcePath, 'edited TeX source\n');

  assert.equal(result.success, true);
  assert.equal(fs.readFileSync(fixture.sourcePath, 'utf8'), 'edited TeX source\n');
  assert.equal(fs.readFileSync(fixture.pdfPath, 'utf8'), '%PDF-previous compiled output');
  assert.deepEqual(fs.readdirSync(fixture.root).sort(), ['main.pdf', 'main.tex']);
});
