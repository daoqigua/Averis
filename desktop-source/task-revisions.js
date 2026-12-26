'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const MAX_BYTES = 2 * 1024 ** 3;
const MAX_MANIFEST_BYTES = 64 * 1024 ** 2;
const EXCLUDED = new Set(['.git', 'node_modules', '.averis-revisions']);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const SHA256 = /^[0-9a-f]{64}$/;
const NOFOLLOW = fs.constants.O_NOFOLLOW || 0;

// Synchronous, local-only byte snapshots. Restore detects concurrent changes and
// refuses rollback when its postconditions no longer hold. Node has no portable
// openat/directory-handle transaction: checks and mutations are not atomic, so
// callers should still exclude concurrent writers, including other processes.
// SHA256 detects corruption, not an attacker rewriting both data and checksums.
function invalid(message) {
  const error = new Error(message);
  error.code = 'ERR_REVISION_INVALID';
  return error;
}

function key(value) {
  return process.platform === 'win32' ? value.toLowerCase() : value;
}

function excluded(name) {
  return EXCLUDED.has(key(name));
}

function validateId(id) {
  if (typeof id !== 'string' || !UUID.test(id)) throw invalid('Invalid revision id: expected a safe UUID v4');
}

function validateRelative(relative) {
  if (typeof relative !== 'string' || !relative || path.posix.isAbsolute(relative)
      || path.win32.isAbsolute(relative) || /[\\:\x00-\x1f<>"|?*]/.test(relative)) {
    throw invalid('Unsafe manifest relative path');
  }
  const parts = relative.split('/');
  for (const part of parts) {
    if (!part || part === '.' || part === '..' || /[. ]$/.test(part) || excluded(part)
        || /^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(part)) {
      throw invalid('Unsafe or excluded manifest relative path');
    }
  }
  return parts;
}

function noLink(stat, file) {
  if (stat.isSymbolicLink()) throw invalid(`Symbolic link / symlink / junction refused: ${file}`);
}

// Inspect every existing component before realpath; never resolve through a link.
// A nonexistent store is resolved using its nearest existing real ancestor.
function inspect(file, allowMissing = false) {
  const absolute = path.resolve(file);
  const root = path.parse(absolute).root;
  const parts = absolute.slice(root.length).split(path.sep).filter(Boolean);
  let current = root;
  let stat = fs.lstatSync(root);
  noLink(stat, root);
  for (let i = 0; i < parts.length; i++) {
    if (!stat.isDirectory()) throw invalid(`Expected directory: ${current}`);
    current = path.join(current, parts[i]);
    const next = fs.lstatSync(current, { throwIfNoEntry: false });
    if (!next) {
      if (!allowMissing) throw invalid(`Missing revision path: ${current}`);
      return { canonical: path.join(fs.realpathSync(path.dirname(current)), ...parts.slice(i)), stat: null };
    }
    noLink(next, current);
    stat = next;
  }
  return { canonical: fs.realpathSync(absolute), stat };
}

function sameIdentity(a, b) {
  return a.dev === b.dev && a.ino === b.ino;
}

function sameVersion(a, b) {
  return sameIdentity(a, b) && a.size === b.size && a.mtimeMs === b.mtimeMs && a.ctimeMs === b.ctimeMs;
}

function inside(parent, child) {
  const relative = path.relative(parent, child);
  return relative === '' || (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith(`..${path.sep}`));
}

function context(projectPath, storeDir) {
  if (typeof projectPath !== 'string' || !projectPath || typeof storeDir !== 'string' || !storeDir) {
    throw invalid('projectPath and storeDir must be nonempty paths');
  }
  const project = inspect(projectPath);
  if (!project.stat.isDirectory()) throw invalid('Project path must be a directory');
  const store = inspect(storeDir, true);
  if (store.stat && !store.stat.isDirectory()) throw invalid('Store path must be a directory');
  if (inside(project.canonical, store.canonical) || inside(store.canonical, project.canonical)) {
    throw invalid('Project and revision store must not overlap or nest inside each other');
  }
  return {
    input: path.resolve(projectPath),
    projectPath: project.canonical,
    projectStat: project.stat,
    storeInput: path.resolve(storeDir),
    storePath: store.canonical,
    storeStat: store.stat,
    bucket: path.join(store.canonical, crypto.createHash('sha256').update(project.canonical).digest('hex'))
  };
}

function assertContext(ctx) {
  const project = inspect(ctx.input);
  if (!project.stat.isDirectory() || project.canonical !== ctx.projectPath
      || !sameIdentity(project.stat, ctx.projectStat)) {
    throw invalid('Project real path / directory identity changed');
  }
  const store = inspect(ctx.storeInput, !ctx.storeStat);
  if (store.canonical !== ctx.storePath || (ctx.storeStat
      && (!store.stat || !store.stat.isDirectory() || !sameIdentity(store.stat, ctx.storeStat)))) {
    throw invalid('Revision store real path / directory identity changed');
  }
}

function ensureDirectory(directory) {
  const found = inspect(directory, true);
  if (found.stat) {
    if (!found.stat.isDirectory()) throw invalid(`Expected directory: ${directory}`);
    return;
  }
  ensureDirectory(path.dirname(directory));
  fs.mkdirSync(directory, { mode: 0o700 });
  const created = inspect(directory);
  if (!created.stat.isDirectory()) throw invalid(`Expected directory: ${directory}`);
}

function regular(file) {
  const found = inspect(file);
  if (!found.stat.isFile()) throw invalid(`Expected regular file: ${file}`);
  return found.stat;
}

// Bounded memory even for a multi-GiB file. Check both the open handle and name.
function readFileChecked(file, limit, collect = false) {
  const before = regular(file);
  if (!Number.isSafeInteger(before.size) || before.size < 0 || before.size > limit) {
    throw invalid('Revision size limit exceeded (project limit: 2 GiB)');
  }
  const fd = fs.openSync(file, fs.constants.O_RDONLY | NOFOLLOW);
  try {
    if (!sameVersion(before, fs.fstatSync(fd))) throw invalid('File changed while opening revision content');
    const hash = crypto.createHash('sha256');
    const buffer = Buffer.allocUnsafe(64 * 1024);
    const chunks = [];
    let size = 0;
    let count;
    while ((count = fs.readSync(fd, buffer, 0, buffer.length, null)) !== 0) {
      size += count;
      if (size > limit) throw invalid('Revision size limit exceeded (project limit: 2 GiB)');
      hash.update(buffer.subarray(0, count));
      if (collect) chunks.push(Buffer.from(buffer.subarray(0, count)));
    }
    if (size !== before.size || !sameVersion(before, fs.fstatSync(fd)) || !sameVersion(before, regular(file))) {
      throw invalid('File changed while reading revision content');
    }
    return { size, sha256: hash.digest('hex'), dev: before.dev, ino: before.ino,
      ...(collect ? { bytes: Buffer.concat(chunks, size) } : {}) };
  } finally {
    fs.closeSync(fd);
  }
}

function projectFile(ctx, relative) {
  const parts = validateRelative(relative);
  assertContext(ctx);
  const file = path.join(ctx.projectPath, ...parts);
  if (!inside(ctx.projectPath, file) || file === ctx.projectPath) throw invalid('Unsafe project path');
  inspect(file, true);
  return file;
}

function scan(ctx) {
  assertContext(ctx);
  const entries = [];
  let total = 0;
  function visit(directory, prefix) {
    const found = inspect(directory);
    if (!found.stat.isDirectory()) throw invalid('Project directory changed while scanning');
    for (const name of fs.readdirSync(directory).sort()) {
      const file = path.join(directory, name);
      const stat = fs.lstatSync(file);
      noLink(stat, file); // Even an excluded name must not be a junction.
      if (excluded(name)) continue;
      const relative = prefix ? `${prefix}/${name}` : name;
      validateRelative(relative);
      if (stat.isDirectory()) visit(file, relative);
      else if (stat.isFile()) {
        total += stat.size;
        if (!Number.isSafeInteger(stat.size) || stat.size < 0 || !Number.isSafeInteger(total) || total > MAX_BYTES) {
          throw invalid('Project total size exceeds the 2 GiB limit');
        }
        entries.push({ path: relative, size: stat.size });
      } else throw invalid(`Unsupported non-regular project file: ${relative}`);
    }
  }
  visit(ctx.projectPath, '');
  entries.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  // The aggregate stat limit is checked before any content is read/copied.
  for (const entry of entries) {
    const content = readFileChecked(projectFile(ctx, entry.path), entry.size);
    if (entry.size !== content.size) throw invalid('Project file size changed while scanning');
    entry.sha256 = content.sha256;
  }
  assertContext(ctx);
  return entries;
}

function equalContent(a, b) {
  return a.size === b.size && a.sha256 === b.sha256;
}

function compare(current, saved) {
  const currentMap = new Map(current.map(entry => [entry.path, entry]));
  const savedMap = new Map(saved.map(entry => [entry.path, entry]));
  const result = { added: [], modified: [], deleted: [], unchanged: 0 };
  for (const entry of current) {
    const old = savedMap.get(entry.path);
    if (!old) result.added.push(entry.path);
    else if (!equalContent(entry, old)) result.modified.push(entry.path);
    else result.unchanged++;
  }
  for (const entry of saved) if (!currentMap.has(entry.path)) result.deleted.push(entry.path);
  result.added.sort();
  result.modified.sort();
  result.deleted.sort();
  return result;
}

function hasChanges(diff) {
  return diff.added.length || diff.modified.length || diff.deleted.length;
}

function summary(manifest) {
  const { id, createdAt, reason, fileCount, totalBytes } = manifest;
  return { id, createdAt, reason, fileCount, totalBytes };
}

function blob(directory, index) {
  return path.join(directory, 'data', `${index}.bin`);
}

function writeDurable(file, bytes) {
  inspect(path.dirname(file));
  const fd = fs.openSync(file, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | NOFOLLOW, 0o600);
  try {
    fs.writeFileSync(fd, bytes);
    fs.fsyncSync(fd);
  } finally { fs.closeSync(fd); }
}

function syncFile(file) {
  const before = regular(file);
  const fd = fs.openSync(file, fs.constants.O_RDWR | NOFOLLOW);
  try {
    if (!sameVersion(before, fs.fstatSync(fd))) throw invalid('Snapshot file changed before flush');
    fs.fsyncSync(fd);
  } finally { fs.closeSync(fd); }
}

function createRevision(projectPath, storeDir, { reason = '' } = {}) {
  if (typeof reason !== 'string' || reason.length > 4096) throw invalid('Revision reason must be a string of at most 4096 characters');
  const ctx = context(projectPath, storeDir);
  const entries = scan(ctx);
  assertContext(ctx);
  ensureDirectory(ctx.storePath);
  ctx.storeStat = inspect(ctx.storePath).stat;
  ensureDirectory(ctx.bucket);
  const id = crypto.randomUUID();
  const staging = path.join(ctx.bucket, `.pending-${id}`);
  fs.mkdirSync(staging, { mode: 0o700 });
  fs.mkdirSync(path.join(staging, 'data'), { mode: 0o700 });
  // Failed staging directories intentionally remain invisible. Never publish a
  // partial snapshot, and never mask an I/O error with a cleanup error.
  for (let index = 0; index < entries.length; index++) {
    const entry = entries[index];
    const source = projectFile(ctx, entry.path);
    regular(source);
    const destination = blob(staging, index);
    inspect(path.dirname(destination));
    fs.copyFileSync(source, destination, fs.constants.COPYFILE_EXCL);
    if (!equalContent(entry, readFileChecked(destination, MAX_BYTES))) throw invalid('Snapshot copy integrity mismatch');
    fs.chmodSync(destination, 0o600);
    syncFile(destination);
  }
  if (hasChanges(compare(scan(ctx), entries))) throw invalid('Project changed during snapshot creation');
  const manifest = {
    version: 1, projectPath: ctx.projectPath, id, createdAt: new Date().toISOString(), reason,
    fileCount: entries.length, totalBytes: entries.reduce((sum, entry) => sum + entry.size, 0), files: entries
  };
  const raw = Buffer.from(JSON.stringify(manifest));
  if (raw.length > MAX_MANIFEST_BYTES) throw invalid('Revision manifest size limit exceeded');
  writeDurable(path.join(staging, 'manifest.sha256'), crypto.createHash('sha256').update(raw).digest('hex'));
  writeDurable(path.join(staging, 'manifest.tmp'), raw);
  fs.renameSync(path.join(staging, 'manifest.tmp'), path.join(staging, 'manifest.json'));
  assertContext(ctx);
  inspect(staging);
  // Same-filesystem directory rename is the single visibility/commit point.
  fs.renameSync(staging, path.join(ctx.bucket, id));
  return summary(manifest);
}

function validateManifest(manifest, ctx, id) {
  if (!manifest || manifest.version !== 1 || manifest.id !== id || manifest.projectPath !== ctx.projectPath) {
    throw invalid('Invalid manifest revision / project identity');
  }
  if (typeof manifest.createdAt !== 'string' || !Number.isFinite(Date.parse(manifest.createdAt))
      || typeof manifest.reason !== 'string' || manifest.reason.length > 4096 || !Array.isArray(manifest.files)
      || !Number.isSafeInteger(manifest.fileCount) || manifest.fileCount !== manifest.files.length
      || !Number.isSafeInteger(manifest.totalBytes) || manifest.totalBytes < 0 || manifest.totalBytes > MAX_BYTES) {
    throw invalid('Invalid manifest summary or size limit');
  }
  let total = 0;
  const names = new Set();
  for (const entry of manifest.files) {
    if (!entry || typeof entry !== 'object') throw invalid('Invalid manifest file entry');
    validateRelative(entry.path);
    const name = key(entry.path);
    if (names.has(name) || !Number.isSafeInteger(entry.size) || entry.size < 0
        || typeof entry.sha256 !== 'string' || !SHA256.test(entry.sha256)) {
      throw invalid('Invalid manifest path, length or SHA256');
    }
    names.add(name);
    total += entry.size;
    if (!Number.isSafeInteger(total) || total > MAX_BYTES) throw invalid('Manifest exceeds the 2 GiB size limit');
  }
  for (const name of names) {
    const parts = name.split('/');
    parts.pop();
    while (parts.length) {
      if (names.has(parts.join('/'))) throw invalid('Manifest file/directory path collision');
      parts.pop();
    }
  }
  if (total !== manifest.totalBytes) throw invalid('Invalid manifest total bytes');
}

function loadRevision(ctx, id) {
  validateId(id);
  assertContext(ctx);
  const directory = path.join(ctx.bucket, id);
  if (!inspect(directory).stat.isDirectory()) throw invalid('Invalid snapshot directory');
  const raw = readFileChecked(path.join(directory, 'manifest.json'), MAX_MANIFEST_BYTES, true);
  const checksum = readFileChecked(path.join(directory, 'manifest.sha256'), 64, true).bytes.toString('utf8');
  if (!SHA256.test(checksum) || raw.sha256 !== checksum) throw invalid('Manifest checksum integrity failure');
  let manifest;
  try { manifest = JSON.parse(raw.bytes.toString('utf8')); } catch (cause) {
    throw new Error('Invalid revision manifest JSON', { cause });
  }
  validateManifest(manifest, ctx, id);
  if (!inspect(path.join(directory, 'data')).stat.isDirectory()) throw invalid('Invalid snapshot data directory');
  for (let index = 0; index < manifest.files.length; index++) {
    const entry = manifest.files[index];
    const actual = readFileChecked(blob(directory, index), entry.size);
    if (!equalContent(entry, actual)) throw invalid('Snapshot bytes failed SHA256 / length integrity verification');
  }
  assertContext(ctx);
  return { directory, manifest };
}

function listRevisions(projectPath, storeDir) {
  const ctx = context(projectPath, storeDir);
  const bucket = inspect(ctx.bucket, true);
  if (!bucket.stat) return [];
  if (!bucket.stat.isDirectory()) throw invalid('Invalid revision bucket');
  const revisions = [];
  for (const id of fs.readdirSync(ctx.bucket)) {
    if (UUID.test(id)) revisions.push(summary(loadRevision(ctx, id).manifest));
  }
  assertContext(ctx);
  return revisions.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
}

function diffRevision(projectPath, storeDir, id) {
  validateId(id);
  const ctx = context(projectPath, storeDir);
  const saved = loadRevision(ctx, id);
  return compare(scan(ctx), saved.manifest.files);
}

function expectCurrent(ctx, entry) {
  const file = projectFile(ctx, entry.path);
  if (!equalContent(entry, readFileChecked(file, MAX_BYTES))) throw invalid('Project content changed before restore mutation');
  return file;
}

// Only remove empty directories needed for a directory-to-file transition.
// In particular, never recursively delete a project or an excluded subtree.
function removeEmptyDirectories(ctx, directory) {
  assertContext(ctx);
  const found = inspect(directory);
  if (!found.stat.isDirectory() || directory === ctx.projectPath) throw invalid('Unsafe directory removal');
  for (const name of fs.readdirSync(directory)) {
    if (excluded(name)) throw invalid('Excluded content blocks restore; directory will not be deleted');
    const child = path.join(directory, name);
    const stat = inspect(child).stat;
    if (!stat.isDirectory()) throw invalid('Nonempty directory blocks restore');
    removeEmptyDirectories(ctx, child);
  }
  assertContext(ctx);
  inspect(directory);
  fs.rmdirSync(directory);
}

// null means missing; otherwise require the bytes AND the inode we produced.
// Keep every successful mutation, but only the last state of each path can still
// hold (e.g. unlink followed by create/copy). Unknown ownership always fails shut.
function validateMutations(ctx, mutations) {
  const latest = new Map(mutations.map(mutation => [mutation.path, mutation.state]));
  for (const [relative, state] of latest) {
    const file = projectFile(ctx, relative);
    const present = inspect(file, true).stat;
    if (state === null) {
      if (!present) continue;
    } else if (!state.unknown && present && present.isFile()) {
      const actual = readFileChecked(file, MAX_BYTES);
      if (sameIdentity(state, actual) && equalContent(state, actual)) continue;
    }
    throw invalid(`Concurrent change to restore post-state prevents safe rollback: ${relative}`);
  }
  return latest;
}

function copyOwned(ctx, source, destination, entry, mutations) {
  // copyFileSync(..., COPYFILE_EXCL) returning an error supplies no creation
  // receipt, even when a partial target exists. Reserve exclusively ourselves
  // and keep the handle open so a failed copy can only claim this exact inode.
  // The pathname copy below still has the same check/use race as unlinkSync;
  // it is not a portable filesystem transaction.
  const fd = fs.openSync(destination, fs.constants.O_WRONLY | fs.constants.O_CREAT
    | fs.constants.O_EXCL | NOFOLLOW, 0o600);
  const record = state => mutations.push({ path: entry.path, state });
  record({ unknown: true });
  try {
    const owner = fs.fstatSync(fd);
    record({ size: 0, sha256: crypto.createHash('sha256').digest('hex'), dev: owner.dev, ino: owner.ino });
    assertContext(ctx);
    if (!sameVersion(owner, regular(destination))) throw invalid('Restore target changed after exclusive creation');
    try {
      fs.copyFileSync(source, destination);
    } catch (cause) {
      // EEXIST NEVER establishes ownership of the colliding target. Other
      // errors may leave a partial copy, but only our pinned inode is eligible
      // for rollback, and its recorded bytes must still match at preflight.
      let state = { unknown: true };
      if (cause.code !== 'EEXIST') {
        try {
          if (!inspect(destination, true).stat) state = null;
          else {
            const partial = readFileChecked(destination, MAX_BYTES);
            if (sameIdentity(owner, partial)) state = partial;
          }
        } catch { /* Preserve the copy error; unprovable ownership blocks undo. */ }
      }
      record(state);
      throw cause;
    }
    const state = { size: entry.size, sha256: entry.sha256, dev: owner.dev, ino: owner.ino };
    record(state); // Expected output, never adopt unexpected bytes as our own.
    const actual = readFileChecked(destination, MAX_BYTES);
    if (!sameIdentity(state, actual) || !equalContent(state, actual)) {
      throw invalid('Restored bytes / file identity failed integrity verification');
    }
    syncFile(destination);
  } finally { fs.closeSync(fd); }
}

function applyRevision(ctx, saved, current, mutations, undoMutations) {
  const desired = saved.manifest.files;
  const changes = compare(current, desired);
  // Validate ALL touched paths before ANY rollback write, including paths now
  // equal to the backup (which do not occur in the rollback diff).
  const allowedMutations = undoMutations && validateMutations(ctx, undoMutations);
  if (allowedMutations && [...changes.added, ...changes.modified, ...changes.deleted]
    .some(relative => !allowedMutations.has(relative))) {
    throw invalid('Unbacked concurrent file prevents safe rollback');
  }
  const currentMap = new Map(current.map(entry => [entry.path, entry]));
  for (const relative of changes.added) {
    const file = expectCurrent(ctx, currentMap.get(relative));
    fs.unlinkSync(file);
    mutations.push({ path: relative, state: null });
  }
  for (let index = 0; index < desired.length; index++) {
    const entry = desired[index];
    const previous = currentMap.get(entry.path);
    if (previous && equalContent(previous, entry)) {
      expectCurrent(ctx, previous);
      continue;
    }
    const destination = projectFile(ctx, entry.path);
    ensureDirectory(path.dirname(destination));
    const present = inspect(destination, true).stat;
    if (present) {
      if (present.isDirectory()) removeEmptyDirectories(ctx, destination);
      else {
        if (!previous) throw invalid('Unexpected file appeared at restore target');
        expectCurrent(ctx, previous);
        fs.unlinkSync(destination);
        mutations.push({ path: entry.path, state: null });
      }
    }
    assertContext(ctx);
    inspect(destination, true);
    const source = blob(saved.directory, index);
    if (!equalContent(entry, readFileChecked(source, entry.size))) throw invalid('Snapshot changed during restore');
    copyOwned(ctx, source, destination, entry, mutations);
  }
  if (hasChanges(compare(scan(ctx), desired))) throw invalid('Project changed during restore');
}

function restoreRevision(projectPath, storeDir, id) {
  validateId(id);
  const ctx = context(projectPath, storeDir);
  // Validate EVERY saved path and blob, and reject current links before backup
  // or destructive actions. Revalidate after the safety snapshot as well.
  loadRevision(ctx, id);
  scan(ctx);
  const safetyRevision = createRevision(projectPath, storeDir, { reason: `Before restoring ${id}` });
  const mutations = [];
  try {
    assertContext(ctx);
    const saved = loadRevision(ctx, id);
    const safety = loadRevision(ctx, safetyRevision.id);
    const current = scan(ctx);
    if (hasChanges(compare(current, safety.manifest.files))) throw invalid('Project changed after safety backup');
    const changes = compare(current, saved.manifest.files);
    applyRevision(ctx, saved, current, mutations);
    return { restored: id, safetyRevision, changes };
  } catch (cause) {
    let rolledBack = false;
    let rollbackError;
    try {
      assertContext(ctx);
      const safety = loadRevision(ctx, safetyRevision.id);
      const current = scan(ctx);
      applyRevision(ctx, safety, current, [], mutations);
      rolledBack = true;
    } catch (error) { rollbackError = error; }
    const error = new Error(
      `Restore failed; safety revision ${safetyRevision.id} retained; rollback ${rolledBack ? 'succeeded' : 'failed'}: ${cause.message}`,
      { cause }
    );
    error.code = 'ERR_REVISION_RESTORE_FAILED';
    error.safetyRevision = safetyRevision;
    error.rolledBack = rolledBack;
    if (rollbackError) error.rollbackError = rollbackError;
    throw error;
  }
}

module.exports = { createRevision, listRevisions, diffRevision, restoreRevision };
