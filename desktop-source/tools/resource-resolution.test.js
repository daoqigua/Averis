'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { resolveTaskResources } = require('../vendor/kernel-src/src/services/resource-resolution');

function sha256(file) {
  const crypto = require('node:crypto');
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n', 'utf8');
}

test('legacy task resolution restores missing paper compiler assets without overwriting user assets', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'averis-resource-resolution-'));
  const official = path.join(root, 'official');
  const workDir = path.join(root, 'work');
  try {
    fs.mkdirSync(path.join(official, 'paper', 'system', 'cls'), { recursive: true });
    fs.mkdirSync(path.join(official, 'paper', 'system', 'fonts'), { recursive: true });
    fs.writeFileSync(path.join(official, 'paper', 'system', 'cls', 'format.cls'), 'official class\n', 'utf8');
    fs.writeFileSync(path.join(official, 'paper', 'system', 'fonts', 'official.ttf'), 'font fixture\n', 'utf8');
    const entries = [
      ['.parse-resources/common/主引导.md', '# guide\n'],
      ['.parse-resources/solve/parse内置/求解规范.md', '# solve\n'],
      ['.parse-resources/paper/rules.md', '# paper\n'],
      ['求解/_common.py', '# helper\n'],
    ];
    for (const [relative, content] of entries) {
      const file = path.join(workDir, relative);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, content, 'utf8');
    }
    writeJson(path.join(workDir, '.parse-resource-provenance.json'), {
      schemaVersion: 'parse.task-resources.1',
      manifestVersion: '180a3186e66ec0a2',
      officialRoot: official,
      solveScheme: 'parse内置',
      entries: entries.map(([relative]) => ({ relativePath: relative, sha256: sha256(path.join(workDir, relative)) })),
    });

    const restored = resolveTaskResources(workDir);
    assert.equal(fs.readFileSync(path.join(workDir, '论文', 'format.cls'), 'utf8'), 'official class\n');
    assert.equal(fs.readFileSync(path.join(workDir, '论文', 'fonts', 'official.ttf'), 'utf8'), 'font fixture\n');
    assert.equal(restored.paperAssets.formatCls, 'restored-from-official-bundle');
    assert.equal(restored.paperAssets.fonts, 'restored-from-official-bundle');

    fs.writeFileSync(path.join(workDir, '论文', 'format.cls'), 'user class\n', 'utf8');
    const preserved = resolveTaskResources(workDir);
    assert.equal(fs.readFileSync(path.join(workDir, '论文', 'format.cls'), 'utf8'), 'user class\n');
    assert.equal(preserved.paperAssets.formatCls, 'preserved');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
