'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const kernel = path.resolve(__dirname, '..', 'vendor', 'kernel-src');
const {
  capturePostRunValidationArtifacts,
  sealPostRunValidationArtifacts,
} = require(path.join(kernel, 'src/services/modeling-v3/local-validation.js'));
const { assessSolverReceipts } = require(path.join(kernel, 'src/services/modeling-v3/general-capability.js'));

function sha256(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function writeJson(filePath, value) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(value, null, 2) + '\n', 'utf8');
}

function fixture(t) {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'averis-post-run-receipt-'));
  const resultDir = path.join(workDir, '求解', '问题一', '结果');
  const inputPath = path.join(resultDir, 'validation-input.json');
  const reportPath = path.join(resultDir, 'validation-report.json');
  const manifestPath = path.join(resultDir, 'run-manifest.json');
  t.after(() => fs.rmSync(workDir, { recursive: true, force: true }));
  writeJson(inputPath, { cases: [{ id: 'case-1', type: 'source_comparison' }] });
  writeJson(reportPath, { status: 'REVIEW_REQUIRED', summary: { total: 1, pass: 1 } });
  writeJson(manifestPath, {
    outputs: [
      { path: '求解/问题一/结果/validation-input.json', sha256: sha256(inputPath) },
      { path: '求解/问题一/结果/validation-report.json', sha256: sha256(reportPath) },
      { path: '求解/问题一/结果/solution.json', sha256: 'solver-output-hash' },
    ],
  });
  return { workDir, resultDir, inputPath, reportPath, manifestPath };
}

function readManifest(f) {
  return JSON.parse(fs.readFileSync(f.manifestPath, 'utf8'));
}

test('only application-rewritten validation artifacts with matching original receipts are finalized', t => {
  const f = fixture(t);
  const before = readManifest(f);
  const snapshot = capturePostRunValidationArtifacts(f.workDir);
  writeJson(f.inputPath, { cases: [], workspace: f.workDir });
  writeJson(f.reportPath, { status: 'REVIEW_REQUIRED', process: { code: 0 } });

  const updates = sealPostRunValidationArtifacts(
    f.workDir, snapshot, new Set([f.inputPath, f.reportPath]), '2026-12-27T00:00:00.000Z',
  );
  const manifest = readManifest(f);

  assert.equal(updates.length, 1);
  assert.equal(manifest.outputs[0].sha256, sha256(f.inputPath));
  assert.equal(manifest.outputs[1].sha256, sha256(f.reportPath));
  assert.equal(manifest.outputs[2].sha256, 'solver-output-hash');
  const change = manifest.postRunFinalization.history[0];
  assert.equal(change.source, 'local-validation');
  assert.deepEqual(change.updatedOutputs.map(item => item.previousSha256), before.outputs.slice(0, 2).map(item => item.sha256));
});

test('an input that drifted before validation keeps its original hash and receipt diagnostic', t => {
  const f = fixture(t);
  const originalHash = readManifest(f).outputs[0].sha256;
  writeJson(f.inputPath, { cases: [], changedBeforeApplicationValidation: true });
  const snapshot = capturePostRunValidationArtifacts(f.workDir);
  writeJson(f.inputPath, { cases: [], workspace: f.workDir });
  writeJson(f.reportPath, { status: 'UNKNOWN', process: { code: 0 } });

  sealPostRunValidationArtifacts(f.workDir, snapshot, new Set([f.inputPath, f.reportPath]));
  const manifest = readManifest(f);
  const receipts = assessSolverReceipts(f.workDir);

  assert.equal(manifest.outputs[0].sha256, originalHash);
  assert.notEqual(manifest.outputs[0].sha256, sha256(f.inputPath));
  assert.equal(manifest.outputs[1].sha256, sha256(f.reportPath));
  assert.ok(receipts.evidence.questions[0].problems.some(item => (
    item.reason === 'OUTPUT_HASH_MISMATCH' && item.entry.path.endsWith('validation-input.json')
  )));
});

test('a changed artifact without an application rewrite is excluded', t => {
  const f = fixture(t);
  const before = fs.readFileSync(f.manifestPath, 'utf8');
  const snapshot = capturePostRunValidationArtifacts(f.workDir);
  writeJson(f.inputPath, { changedByAnotherWriter: true });

  assert.deepEqual(sealPostRunValidationArtifacts(f.workDir, snapshot, new Set()), []);
  assert.equal(fs.readFileSync(f.manifestPath, 'utf8'), before);
});

test('a concurrent manifest modification prevents stale finalization', t => {
  const f = fixture(t);
  const snapshot = capturePostRunValidationArtifacts(f.workDir);
  writeJson(f.inputPath, { normalizedByApplication: true });
  const updatedManifest = readManifest(f);
  updatedManifest.newRun = 'concurrent-run';
  writeJson(f.manifestPath, updatedManifest);
  const concurrentContents = fs.readFileSync(f.manifestPath, 'utf8');

  assert.deepEqual(sealPostRunValidationArtifacts(f.workDir, snapshot, new Set([f.inputPath])), []);
  assert.equal(fs.readFileSync(f.manifestPath, 'utf8'), concurrentContents);
});

test('repeating finalization leaves the sealed manifest and history unchanged', t => {
  const f = fixture(t);
  const snapshot = capturePostRunValidationArtifacts(f.workDir);
  writeJson(f.inputPath, { normalizedByApplication: true });
  const changedPaths = new Set([f.inputPath]);
  sealPostRunValidationArtifacts(f.workDir, snapshot, changedPaths);
  const sealed = fs.readFileSync(f.manifestPath, 'utf8');

  assert.deepEqual(sealPostRunValidationArtifacts(f.workDir, snapshot, changedPaths), []);
  const nextSnapshot = capturePostRunValidationArtifacts(f.workDir);
  assert.deepEqual(sealPostRunValidationArtifacts(f.workDir, nextSnapshot, changedPaths), []);
  assert.equal(fs.readFileSync(f.manifestPath, 'utf8'), sealed);
  assert.equal(readManifest(f).postRunFinalization.history.length, 1);
});

test('validation artifacts declared outside their owning result directory are excluded', t => {
  const f = fixture(t);
  const outsideFile = path.join(f.workDir, 'external', 'validation-report.json');
  writeJson(outsideFile, { status: 'UNKNOWN' });
  writeJson(f.manifestPath, {
    outputs: [{ path: 'external/validation-report.json', sha256: sha256(outsideFile) }],
  });
  const snapshot = capturePostRunValidationArtifacts(f.workDir);
  writeJson(outsideFile, { status: 'REVIEW_REQUIRED' });

  assert.deepEqual(sealPostRunValidationArtifacts(f.workDir, snapshot, new Set([outsideFile])), []);
  assert.equal(readManifest(f).postRunFinalization, undefined);
});

test('a result-directory junction outside the workspace is excluded during capture', t => {
  const f = fixture(t);
  const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), 'averis-post-run-outside-'));
  t.after(() => fs.rmSync(outsideDir, { recursive: true, force: true }));
  fs.cpSync(f.resultDir, outsideDir, { recursive: true });
  fs.rmSync(f.resultDir, { recursive: true });
  fs.symlinkSync(outsideDir, f.resultDir, process.platform === 'win32' ? 'junction' : 'dir');
  const before = fs.readFileSync(f.manifestPath, 'utf8');
  const snapshot = capturePostRunValidationArtifacts(f.workDir);
  writeJson(f.inputPath, { outsideWorkspace: true });

  assert.deepEqual(sealPostRunValidationArtifacts(f.workDir, snapshot, new Set([f.inputPath])), []);
  assert.equal(fs.readFileSync(f.manifestPath, 'utf8'), before);
});

test('a result-directory junction introduced after capture is excluded during sealing', t => {
  const f = fixture(t);
  const snapshot = capturePostRunValidationArtifacts(f.workDir);
  const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), 'averis-post-run-swapped-'));
  t.after(() => fs.rmSync(outsideDir, { recursive: true, force: true }));
  fs.cpSync(f.resultDir, outsideDir, { recursive: true });
  fs.rmSync(f.resultDir, { recursive: true });
  fs.symlinkSync(outsideDir, f.resultDir, process.platform === 'win32' ? 'junction' : 'dir');
  const before = fs.readFileSync(f.manifestPath, 'utf8');
  writeJson(f.inputPath, { outsideWorkspace: true });

  assert.deepEqual(sealPostRunValidationArtifacts(f.workDir, snapshot, new Set([f.inputPath])), []);
  assert.equal(fs.readFileSync(f.manifestPath, 'utf8'), before);
});

test('a solver receipt reached through a question-directory junction is never accepted', t => {
  const f = fixture(t);
  const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), 'averis-run-receipt-outside-'));
  t.after(() => fs.rmSync(outsideDir, { recursive: true, force: true }));
  const outsideResult = path.join(outsideDir, '结果');
  fs.mkdirSync(outsideResult, { recursive: true });
  const input = path.join(outsideResult, 'input.json');
  const output = path.join(outsideResult, 'solution.json');
  fs.writeFileSync(input, '{"x":1}\n', 'utf8');
  fs.writeFileSync(output, '{"y":2}\n', 'utf8');
  writeJson(path.join(outsideResult, 'run-manifest.json'), {
    taskId: 'fixture', question: '问题一',
    solver: { id: 'fixture', kind: 'python', version: '1', command: 'python solution.py', exitCode: 0 },
    parametersSha256: 'a'.repeat(64),
    inputs: [{ path: '求解/问题一/结果/input.json', sha256: sha256(input) }],
    outputs: [{ path: '求解/问题一/结果/solution.json', sha256: sha256(output) }],
  });
  fs.rmSync(path.join(f.workDir, '求解', '问题一'), { recursive: true, force: true });
  fs.symlinkSync(outsideDir, path.join(f.workDir, '求解', '问题一'), process.platform === 'win32' ? 'junction' : 'dir');

  const receipt = assessSolverReceipts(f.workDir);

  assert.notEqual(receipt.status, 'PASS');
  assert.deepEqual(receipt.evidence.questions, []);
});
