'use strict';

const fs = require('node:fs');
const path = require('node:path');

const BUILTIN_DOMAIN_PACKS = Object.freeze({
  'legacy-drying': {
    id: 'legacy-drying',
    label: '历史干燥材料领域包',
    status: 'EXPERIMENTAL',
    rulesRelativePath: 'domain-packs/legacy-drying/rules.md',
    validatorModule: 'domain_packs.legacy_drying',
  },
});

function resolveDomainPack(id, options = {}) {
  if (!id) return null;
  const known = BUILTIN_DOMAIN_PACKS[id];
  if (!known) {
    return {
      id: String(id),
      status: 'UNKNOWN',
      reason: 'UNKNOWN_DOMAIN_PACK',
    };
  }
  const rulesRoot = options.rulesRoot || path.resolve(__dirname, '../../../rules-library');
  const rulesPath = path.join(rulesRoot, known.rulesRelativePath);
  return {
    ...known,
    rulesPath: fs.existsSync(rulesPath) ? rulesPath : null,
    rulesAvailable: fs.existsSync(rulesPath),
  };
}

function loadDomainPackRules(domainPack, options = {}) {
  if (!domainPack || domainPack.status === 'UNKNOWN' || !domainPack.rulesPath) return '';
  try {
    return fs.readFileSync(domainPack.rulesPath, 'utf8').slice(0, options.maxChars || 12000).trim();
  } catch {
    return '';
  }
}

module.exports = {
  BUILTIN_DOMAIN_PACKS,
  resolveDomainPack,
  loadDomainPackRules,
};
