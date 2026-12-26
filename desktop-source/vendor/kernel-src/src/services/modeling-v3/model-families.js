'use strict';

const MODEL_FAMILIES = Object.freeze({
  optimization: {
    id: 'optimization',
    label: '优化',
    aliases: ['optimization', 'optimisation', 'optimize', '优化', '规划'],
    caseTypes: ['optimization'],
    requiredEvidence: ['objective', 'constraints', 'variables'],
  },
  prediction: {
    id: 'prediction',
    label: '预测',
    aliases: ['prediction', 'forecast', 'regression', '预测', '回归'],
    caseTypes: ['prediction'],
    requiredEvidence: ['actual', 'predicted', 'metrics'],
  },
  evaluation: {
    id: 'evaluation',
    label: '评价',
    aliases: ['evaluation', 'assessment', 'decision', '评价', '评估', '决策'],
    caseTypes: ['evaluation'],
    requiredEvidence: ['normalizedMatrix', 'weights', 'scores'],
  },
  statistics: {
    id: 'statistics',
    label: '统计',
    aliases: ['statistics', 'statistical', 'inference', '统计', '推断'],
    caseTypes: ['statistics'],
    requiredEvidence: ['sample', 'nullMean', 'reported'],
  },
  simulation: {
    id: 'simulation',
    label: '仿真',
    aliases: ['simulation', 'simulate', 'dynamic', '仿真', '模拟', '动力学'],
    caseTypes: ['simulation'],
    requiredEvidence: ['state', 'lower', 'upper', 'initial'],
  },
});

const FAMILY_IDS = Object.freeze(Object.keys(MODEL_FAMILIES));
const FAMILY_ALIASES = new Map();
for (const family of Object.values(MODEL_FAMILIES)) {
  FAMILY_ALIASES.set(family.id, family.id);
  for (const alias of family.aliases) FAMILY_ALIASES.set(alias.toLowerCase(), family.id);
}

function canonicalFamily(value) {
  if (typeof value !== 'string') return null;
  return FAMILY_ALIASES.get(value.trim().toLowerCase()) || null;
}

function getModelFamily(value) {
  const id = canonicalFamily(value);
  return id ? MODEL_FAMILIES[id] : null;
}

function isKnownModelFamily(value) {
  return canonicalFamily(value) !== null;
}

function listModelFamilies() {
  return FAMILY_IDS.map(id => ({ ...MODEL_FAMILIES[id] }));
}

module.exports = {
  MODEL_FAMILIES,
  FAMILY_IDS,
  canonicalFamily,
  getModelFamily,
  isKnownModelFamily,
  listModelFamilies,
};
