'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { buildReworkSignature, reworkIsStuck } = require('../vendor/kernel-src/src/services/task/rework-guard');

function evidence() {
  return {
    prompt: 'Finish the remaining questions', inputHashes: { '数据/sample.csv': 'initial-input' },
    capabilities: [{
      id: 'validation_integrity', reason: 'VALIDATION_INTEGRITY_NOT_CLOSED',
      evidence: { questions: [
        { question: '问题一', status: 'UNKNOWN', mathCaseCount: 0 },
        { question: '问题二', status: 'UNKNOWN', mathCaseCount: 0 },
      ] },
    }],
  };
}

test('repairing one question counts as progress while the aggregate gap type stays the same', () => {
  const before = evidence();
  const signature = buildReworkSignature(before);
  const after = structuredClone(before);
  after.capabilities[0].evidence.questions[0] = { question: '问题一', status: 'PASS', mathCaseCount: 1 };
  assert.notEqual(buildReworkSignature(after), signature);
  assert.equal(reworkIsStuck({ signature, attempts: 1 }, buildReworkSignature(after)), false);
});

test('timestamps and key order cannot make unchanged evidence look like progress', () => {
  const before = evidence();
  before.capabilities[0].evidence.generatedAt = 'before';
  const after = structuredClone(before);
  after.capabilities[0].evidence.generatedAt = 'after';
  after.capabilities[0].evidence.questions[0].process = { durationMs: 99 };
  assert.equal(buildReworkSignature(after), buildReworkSignature(before));
  assert.equal(buildReworkSignature({ b: 2, a: 1 }), buildReworkSignature({ a: 1, b: 2 }));
});

test('execution identifiers cannot fund another repair attempt', () => {
  const before = evidence();
  before.result = { diagnostics: { boundaryChecks: 2 }, runId: 'old' };
  const after = structuredClone(before);
  after.result.runId = 'new';
  assert.equal(buildReworkSignature(after), buildReworkSignature(before));
});

test('updated material or new user instructions permit a fresh repair attempt', () => {
  const before = evidence();
  const signature = buildReworkSignature(before);
  const guard = { signature, attempts: 1 };
  assert.equal(reworkIsStuck(guard, signature), true);
  before.inputHashes['数据/sample.csv'] = 'updated-input';
  assert.equal(reworkIsStuck(guard, buildReworkSignature(before)), false);
  before.prompt = 'Use the supplied correction';
  assert.notEqual(buildReworkSignature(before), signature);
});
