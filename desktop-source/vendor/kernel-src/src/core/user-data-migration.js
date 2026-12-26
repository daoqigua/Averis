'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const VERSIONED_RE = /^parse-\d+(?:\.\d+)*$/;
const SKIP_NAMES = new Set([
  'Cache',
  'Code Cache',
  'GPUCache',
  'DawnGraphiteCache',
  'DawnWebGPUCache',
  'Dictionaries',
  'Shared Dictionary',
  'SharedStorage-wal',
  'DevToolsActivePort',
  'lockfile',
]);

function safeLstat(target) {
  try { return fs.lstatSync(target); } catch { return null; }
}

function isDirectoryLink(target) {
  const st = safeLstat(target);
  return !!(st && st.isSymbolicLink());
}

function realTarget(target) {
  try { return fs.realpathSync.native ? fs.realpathSync.native(target) : fs.realpathSync(target); }
  catch { return ''; }
}

function removeDirectoryLink(target) {
  try { fs.unlinkSync(target); return true; } catch {}
  try { fs.rmdirSync(target); return true; } catch {}
  return false;
}

function copyDirSync(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const item of fs.readdirSync(src, { withFileTypes: true })) {
    if (SKIP_NAMES.has(item.name)) continue;
    const from = path.join(src, item.name);
    const to = path.join(dest, item.name);
    if (item.isDirectory()) copyDirSync(from, to);
    else if (item.isFile()) fs.copyFileSync(from, to);
  }
}

function fileDigest(file) {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(file));
  return hash.digest('hex');
}

function treeInventory(root) {
  const out = new Map();
  function walk(dir, rel) {
    for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
      if (rel === '' && SKIP_NAMES.has(item.name)) continue;
      const abs = path.join(dir, item.name);
      const nextRel = rel ? path.join(rel, item.name) : item.name;
      if (item.isDirectory()) walk(abs, nextRel);
      else if (item.isFile()) {
        const st = fs.statSync(abs);
        out.set(nextRel, { size: st.size, digest: fileDigest(abs) });
      }
    }
  }
  walk(root, '');
  return out;
}

function treesIdentical(left, right) {
  const a = treeInventory(left);
  const b = treeInventory(right);
  if (a.size !== b.size) return false;
  for (const [key, value] of a) {
    const other = b.get(key);
    if (!other || other.size !== value.size || other.digest !== value.digest) return false;
  }
  return true;
}

function listVersionedDirs(appDataDir) {
  try {
    return fs.readdirSync(appDataDir, { withFileTypes: true })
      .filter(item => (item.isDirectory() || item.isSymbolicLink()) && VERSIONED_RE.test(item.name))
      .map(item => item.name);
  } catch {
    return [];
  }
}

function versionValue(name) {
  return String(name).replace(/^parse-/, '').split('.').map(value => Number(value) || 0);
}

function compareVersionsDesc(a, b) {
  const left = versionValue(a);
  const right = versionValue(b);
  const length = Math.max(left.length, right.length);
  for (let i = 0; i < length; i++) {
    const diff = (right[i] || 0) - (left[i] || 0);
    if (diff) return diff;
  }
  return String(b).localeCompare(String(a));
}

function replaceRootPrefix(value, fromRoot, toRoot) {
  if (typeof value !== 'string' || !value) return value;
  const normalized = value.replace(/\//g, path.sep);
  const from = path.resolve(fromRoot);
  const to = path.resolve(toRoot);
  const same = process.platform === 'win32'
    ? normalized.toLowerCase() === from.toLowerCase()
    : normalized === from;
  const prefix = from + path.sep;
  const inside = process.platform === 'win32'
    ? normalized.toLowerCase().startsWith(prefix.toLowerCase())
    : normalized.startsWith(prefix);
  if (!same && !inside) return value;
  return to + normalized.slice(from.length);
}

function rewriteJsonValue(value, replacements) {
  if (typeof value === 'string') {
    for (const [fromRoot, toRoot] of replacements) {
      const next = replaceRootPrefix(value, fromRoot, toRoot);
      if (next !== value) return next;
    }
    return value;
  }
  if (Array.isArray(value)) return value.map(item => rewriteJsonValue(item, replacements));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [key, item] of Object.entries(value)) out[key] = rewriteJsonValue(item, replacements);
    return out;
  }
  return value;
}

function rewriteWorkspaceJsonReferences(userDataDir, replacements) {
  const workspaceDir = path.join(userDataDir, 'workspace');
  if (!fs.existsSync(workspaceDir) || !replacements.length) return { files: 0, changed: 0 };
  let files = 0;
  let changed = 0;
  function walk(dir, depth) {
    if (depth > 3) return;
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const item of entries) {
      const abs = path.join(dir, item.name);
      if (item.isDirectory()) {
        if (item.name !== '题目' && item.name !== '数据' && item.name !== '求解' && item.name !== '论文' && item.name !== '中间数据') {
          walk(abs, depth + 1);
        }
        continue;
      }
      if (!item.isFile() || !/\.json$/i.test(item.name)) continue;
      let raw = '';
      try {
        const st = fs.statSync(abs);
        if (st.size > 4 * 1024 * 1024) continue;
        raw = fs.readFileSync(abs, 'utf8');
      } catch {
        continue;
      }
      files += 1;
      let parsed;
      try { parsed = JSON.parse(raw); } catch { continue; }
      const next = rewriteJsonValue(parsed, replacements);
      if (JSON.stringify(next) === JSON.stringify(parsed)) continue;
      const nextRaw = JSON.stringify(next, null, 2);
      const tmp = abs + '.tmp';
      fs.writeFileSync(tmp, nextRaw, 'utf8');
      fs.renameSync(tmp, abs);
      changed += 1;
    }
  }
  walk(workspaceDir, 0);
  return { files, changed };
}

function migrateUserDataRoot(appDataDir, currentDirName, options = {}) {
  fs.mkdirSync(appDataDir, { recursive: true });
  const currentDir = path.join(appDataDir, currentDirName);
  const names = listVersionedDirs(appDataDir).filter(name => name !== currentDirName);
  const legacyRoots = new Set(names.map(name => path.join(appDataDir, name)));
  let migratedFrom = '';
  let action = 'none';

  if (fs.existsSync(currentDir) && isDirectoryLink(currentDir)) {
    const target = realTarget(currentDir);
    if (target && path.resolve(target) !== path.resolve(currentDir) && fs.existsSync(target)) {
      legacyRoots.add(target);
      if (removeDirectoryLink(currentDir)) {
        try {
          fs.renameSync(target, currentDir);
          migratedFrom = target;
          action = 'link_converted';
        } catch {
          try {
            if (process.platform === 'win32') fs.symlinkSync(target, currentDir, 'junction');
            else fs.symlinkSync(target, currentDir, 'dir');
          } catch {}
        }
      }
    }
  }

  if (!fs.existsSync(currentDir)) {
    const preferred = String(options.preferredLegacyDirName || '').trim();
    const candidates = names.slice().sort(compareVersionsDesc);
    if (preferred && candidates.includes(preferred)) {
      candidates.splice(candidates.indexOf(preferred), 1);
      candidates.unshift(preferred);
    }
    for (const name of candidates) {
      const candidate = path.join(appDataDir, name);
      if (!fs.existsSync(candidate)) continue;
      const source = isDirectoryLink(candidate) ? realTarget(candidate) : candidate;
      if (!source || !fs.existsSync(source)) continue;
      legacyRoots.add(candidate);
      legacyRoots.add(source);
      try {
        fs.renameSync(source, currentDir);
        if (isDirectoryLink(candidate)) removeDirectoryLink(candidate);
        migratedFrom = source;
        action = 'renamed';
        break;
      } catch {
        try {
          copyDirSync(source, currentDir);
          migratedFrom = source;
          action = 'copied';
          break;
        } catch {}
      }
    }
  }

  const removed = [];
  const kept = [];
  const currentReal = realTarget(currentDir) || path.resolve(currentDir);
  for (const name of listVersionedDirs(appDataDir)) {
    if (name === currentDirName) continue;
    const candidate = path.join(appDataDir, name);
    if (isDirectoryLink(candidate)) {
      const target = realTarget(candidate);
      if (target && path.resolve(target).toLowerCase() === currentReal.toLowerCase()) {
        if (removeDirectoryLink(candidate)) removed.push(candidate);
      }
      continue;
    }
    try {
      if (treesIdentical(candidate, currentDir)) {
        fs.rmSync(candidate, { recursive: true, force: true });
        removed.push(candidate);
      } else {
        kept.push(candidate);
      }
    } catch {
      kept.push(candidate);
    }
  }

  if (!migratedFrom && removed.length) {
    migratedFrom = removed[0];
    action = 'duplicate_removed';
  }

  const replacements = [];
  if (fs.existsSync(currentDir)) {
    for (const root of legacyRoots) {
      if (!root || path.resolve(root) === path.resolve(currentDir)) continue;
      replacements.push([root, currentDir]);
    }
    rewriteWorkspaceJsonReferences(currentDir, replacements);
  }

  return {
    success: fs.existsSync(currentDir),
    currentDir,
    migratedFrom,
    action,
    removed,
    kept,
    legacyRoots: Array.from(legacyRoots),
  };
}

module.exports = {
  migrateUserDataRoot,
  rewriteWorkspaceJsonReferences,
  replaceRootPrefix,
  treesIdentical,
  listVersionedDirs,
};
