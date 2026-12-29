'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const kernel = path.resolve(__dirname, '..', 'vendor', 'kernel-src');
const { readFeatures, recognizeModelStructure } = require(path.join(kernel, 'src/services/modeling-v3/structure-recognition'));

test('model structure recognition accepts the randomness and network fields documented by the task prompt', () => {
  const model = {
    family: 'optimization',
    structure: {
      quantities: {
        decisionVariableCount: 1,
        objective: 'minimize the integer material count',
        constraintCount: 1,
      },
      relationships: {
        randomness: true,
        randomnessSource: 'uniform position and isotropic orientation scenario',
        network: 'periodic cylinder contact graph',
      },
      data: { sampleSize: 4 },
    },
    assumptions: [{ assumptionDescription: 'fixed sampling scenario', sourceType: 'modeler', justification: 'declared scenario' }],
    parameters: [{ name: 'target', value: 0.9, sourceType: 'problem', source: 'problem statement', justification: 'given target' }],
  };

  const features = readFeatures(model);
  assert.equal(features.network, true);
  assert.equal(features.declaredRandomnessSource, 'uniform position and isotropic orientation scenario');

  const result = recognizeModelStructure(model);
  assert.equal(result.status, 'PASS');
  assert.deepEqual(result.reasons, []);
});

test('descriptive dynamic relationships count as explicit transition evidence', () => {
  const model = {
    family: 'simulation',
    structure: {
      quantities: {
        stateVariableCount: 2,
        objective: 'estimate moisture evolution during drying',
      },
      relationships: {
        dynamic: 'temperature and moisture state evolve over time',
        transition: 'finite-difference state update',
      },
      data: { sampleSize: 145, timeOrdered: true },
    },
  };

  const result = recognizeModelStructure(model);
  assert.equal(result.status, 'PASS');
  assert.equal(result.features.dynamicTransition, true);
  assert.deepEqual(result.reasons, []);
});

test('empty transition fields do not count as dynamic model evidence', () => {
  const model = {
    family: 'simulation',
    structure: {
      quantities: { stateVariableCount: 2, objective: 'estimate a time-dependent state' },
      relationships: { dynamic: false, transition: '', differentialEquationCount: null },
      data: { sampleSize: 145, timeOrdered: true },
    },
  };

  const result = recognizeModelStructure(model);
  assert.equal(result.status, 'UNKNOWN');
  assert.equal(result.features.dynamicTransition, false);
  assert.deepEqual(result.reasons, ['NO_SUPPORTED_STRUCTURE_IDENTIFIED']);
});

test('structured transition, network and randomness fields retain their evidence', () => {
  const model = relationships => ({
    family: 'simulation',
    structure: { quantities: { stateVariableCount: 2 }, relationships },
  });
  for (const transition of [{ equation: 'x[t+1] = A x[t]' }, [{ matrix: [[1, 0], [0, 1]] }]]) {
    assert.equal(recognizeModelStructure(model({ transition })).status, 'PASS');
  }
  const source = [{ distribution: 'uniform', seed: 0 }];
  const result = recognizeModelStructure(model({ randomness: true, randomnessSource: source, network: { nodes: ['s', 't'] } }));
  assert.equal(result.status, 'PASS');
  assert.equal(result.features.network, true);
  assert.deepEqual(result.features.declaredRandomnessSource, source);
  for (const empty of [[], {}, [' '], { key: [false, null, ''] }]) {
    assert.equal(recognizeModelStructure(model({ transition: empty })).status, 'UNKNOWN');
    assert.equal(recognizeModelStructure(model({ randomness: true, randomnessSource: empty })).status, 'REVIEW_REQUIRED');
    assert.equal(readFeatures(model({ network: empty })).network, false);
  }
});
