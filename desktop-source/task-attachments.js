'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const dataExtension = /\.(csv|xlsx|xls|json|zip|rar|7z|tsv|parquet|mat|dat)$/i;

function stat(file) {
  try { return fs.lstatSync(file, { bigint: true }); }
  catch (e) { if (e.code === 'ENOENT') return null; throw e; }
}
function directories(dir, allowMissing = false) {
  const parent = path.dirname(dir);
  if (parent !== dir) directories(parent);
  const s = stat(dir);
  if (!s && allowMissing) return;
  if (!s) throw new Error('目录缺失：' + dir);
  if (s.isSymbolicLink()) throw new Error('拒绝链接目录：' + dir);
  if (!s.isDirectory()) throw new Error('不是正常目录：' + dir);
}
function regular(file) {
  directories(path.dirname(file));
  const s = stat(file);
  if (!s) throw new Error('文件缺失：' + file);
  if (s.isSymbolicLink() || !s.isFile()) throw new Error('拒绝链接或非普通文件：' + file);
  return s;
}
function sameIdentity(a, b) {
  return a.dev === b.dev && a.ino === b.ino && a.birthtimeNs === b.birthtimeNs;
}
function digest(file) {
  const before = regular(file);
  const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
  try {
    const opened = fs.fstatSync(fd, { bigint: true });
    if (!sameIdentity(before, opened)) throw new Error('文件读取期间被替换：' + file);
    const hash = crypto.createHash('sha256');
    const buffer = Buffer.allocUnsafe(64 * 1024);
    let n;
    while ((n = fs.readSync(fd, buffer, 0, buffer.length, null))) hash.update(buffer.subarray(0, n));
    const after = fs.fstatSync(fd, { bigint: true });
    if (opened.size !== after.size || opened.mtimeNs !== after.mtimeNs || opened.ctimeNs !== after.ctimeNs || !sameIdentity(after, regular(file))) {
      throw new Error('文件读取期间发生变化：' + file);
    }
    return { hash: hash.digest('hex'), identity: after };
  } finally { fs.closeSync(fd); }
}
function backupDirectory(root, dir) {
  const backupRoot = path.join(root, '资料备份');
  directories(backupRoot, true);
  if (!stat(backupRoot)) fs.mkdirSync(backupRoot);
  directories(backupRoot);
  const backupDir = path.join(backupRoot, path.basename(dir));
  directories(backupDir, true);
  if (!stat(backupDir)) fs.mkdirSync(backupDir);
  directories(backupDir);
  return backupDir;
}
function backupPath(dir, name) {
  let target;
  do {
    target = path.join(dir, name + '.zero-byte-backup-' + crypto.randomBytes(6).toString('hex'));
  } while (stat(target));
  return target;
}

// Synchronous, no writes until the complete batch has passed validation.
// Returns input counts (duplicates count as reuse). Never opens a source for writing.
function ingest(workDir, paths = [], kinds = {}, confirmed = new Set()) {
  const created = [];
  const replaced = [];
  let current = String(workDir);
  try {
    if (typeof workDir !== 'string' || !workDir) throw new Error('工作目录无效');
    if (!Array.isArray(paths)) throw new Error('附件路径必须是数组');
    const root = path.resolve(workDir);
    directories(root);
    const planned = new Map();
    const entries = paths.map(source => {
      current = String(source);
      if (typeof source !== 'string' || !source) throw new Error('附件路径无效');
      const src = path.resolve(source);
      const srcInfo = digest(src);
      const hash = srcInfo.hash;
      const kind = kinds && Object.prototype.hasOwnProperty.call(kinds, source) ? kinds[source] : undefined;
      const dir = path.join(root, kind === 'data' ? '数据' : kind === 'problem' ? '题目' : dataExtension.test(src) ? '数据' : '题目');
      directories(dir, true);
      const dst = path.join(dir, path.basename(src));
      const key = process.platform === 'win32' ? dst.toLowerCase() : dst;
      if (planned.has(key) && planned.get(key) !== hash) throw new Error('同名附件内容冲突：' + path.basename(src));
      planned.set(key, hash);
      const destination = stat(dst) ? digest(dst) : null;
      if (destination && destination.hash !== hash && !(destination.identity.size === 0n && srcInfo.identity.size > 0n)) {
        throw new Error('同名附件内容冲突：' + path.basename(src));
      }
      const replace = destination && destination.hash !== hash ? destination : null;
      if (replace && !confirmed.has(source)) throw new Error('请先确认替换空附件：' + path.basename(src));
      if (confirmed.has(source) && srcInfo.identity.size === 0n) throw new Error('替换文件仍为空：' + path.basename(src));
      return { src, dst, dir, hash, sourceSize: srcInfo.identity.size, replace };
    });
    let reused = 0;
    for (const entry of entries) {
      const { src, dst, dir, hash, sourceSize, replace } = entry;
      current = src;
      directories(root);
      directories(dir, true);
      if (!stat(dir)) {
        try { fs.mkdirSync(dir); } catch (e) { if (e.code !== 'EEXIST') throw e; }
      }
      directories(dir);
      if (digest(src).hash !== hash) throw new Error('来源内容已变化');
      if (stat(dst)) {
        const existing = digest(dst);
        if (existing.hash === hash) {
          reused++;
          continue;
        }
        if (!replace || !sameIdentity(existing.identity, replace.identity) || existing.hash !== replace.hash || existing.identity.size !== 0n || sourceSize === 0n) {
          throw new Error('同名附件内容冲突：' + path.basename(dst));
        }
        const archive = backupPath(backupDirectory(root, dir), path.basename(dst));
        fs.renameSync(dst, archive);
        replaced.push({ dst, archive, hash: existing.hash, identity: existing.identity });
        const archived = digest(archive);
        if (!sameIdentity(archived.identity, existing.identity) || archived.hash !== existing.hash) throw new Error('零字节原件备份校验失败：' + path.basename(dst));
      }
      // Never claim ownership on a failed copy (including EEXIST).
      fs.copyFileSync(src, dst, fs.constants.COPYFILE_EXCL);
      const identity = regular(dst);
      created.push({ dst, hash, identity });
      if (digest(dst).hash !== hash || digest(src).hash !== hash) throw new Error('复制后字节校验失败');
    }
    return { imported: entries.length, created: created.length, reused };
  } catch (e) {
    const cleanupErrors = [];
    for (const item of created.reverse()) {
      try {
        // Both object identity and content must still match this invocation.
        const now = digest(item.dst);
        if (sameIdentity(item.identity, now.identity) && now.hash === item.hash && sameIdentity(now.identity, regular(item.dst))) fs.unlinkSync(item.dst);
      } catch (cleanup) {
        if (stat(item.dst)) cleanupErrors.push(path.basename(item.dst) + ': ' + cleanup.message);
      }
    }
    for (const item of replaced.reverse()) {
      try {
        if (stat(item.dst)) throw new Error('原路径已被其他文件占用');
        const archived = digest(item.archive);
        if (!sameIdentity(archived.identity, item.identity) || archived.hash !== item.hash) throw new Error('原件备份校验失败');
        fs.renameSync(item.archive, item.dst);
        const restored = digest(item.dst);
        if (!sameIdentity(restored.identity, item.identity) || restored.hash !== item.hash) throw new Error('原件恢复校验失败');
      } catch (restore) {
        if (stat(item.archive)) cleanupErrors.push(path.basename(item.dst) + ' 原件仍保留在资料备份：' + restore.message);
        else cleanupErrors.push(path.basename(item.dst) + ' 原件恢复失败：' + restore.message);
      }
    }
    const suffix = cleanupErrors.length ? '；回滚保留文件：' + cleanupErrors.join('；') : '';
    throw new Error('附件导入失败 [' + current + ']：' + e.message + suffix, { cause: e });
  }
}
module.exports = { ingest };
