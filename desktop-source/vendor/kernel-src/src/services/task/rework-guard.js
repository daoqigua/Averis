'use strict';

// Persisted across process restarts: a gap set that did not change after one
// automatic rework will not change after another.  Without this, every restart
// re-enters the same rework loop and burns another full model turn.
const fs = require('node:fs');
const path = require('node:path');

function reworkGuardPath(workDir) {
  return path.join(workDir, '求解', '.parse-rework-guard.json');
}

function readReworkGuard(workDir) {
  if (!workDir) return {};
  try {
    return JSON.parse(fs.readFileSync(reworkGuardPath(workDir), 'utf8')) || {};
  } catch {
    return {};
  }
}

function writeReworkGuard(workDir, data) {
  if (!workDir) return;
  try {
    fs.mkdirSync(path.join(workDir, '求解'), { recursive: true });
    fs.writeFileSync(reworkGuardPath(workDir), JSON.stringify(data, null, 2) + '\n', 'utf8');
  } catch {}
}

function clearReworkGuard(workDir) {
  if (!workDir) return;
  try { fs.rmSync(reworkGuardPath(workDir), { force: true }); } catch {}
}

// Returns true when the same gap signature already survived an automatic
// rework, i.e. another model turn cannot change it.
function reworkIsStuck(guard, signature) {
  if (!guard || !signature) return false;
  return guard.signature === signature && Number(guard.attempts || 0) >= 1;
}

module.exports = {
  reworkGuardPath,
  readReworkGuard,
  writeReworkGuard,
  clearReworkGuard,
  reworkIsStuck,
};
