// parse — 路径白名单边界判定（安全加固 P0-2a）
//
// 背景：白名单此前一律用 `resolved.startsWith(prefix)` 判断，前缀不是目录边界时会被绕过：
//   allowed = D:\apps\parse
//   target  = D:\apps\parse-evil\secret.txt   → startsWith 命中，被错误放行。
// 本模块统一按「路径段边界」比较：相等，或以 prefix + 分隔符 开头，才算在目录内。
const path = require('path');

function normalizeForCompare(p) {
  try {
    return path.resolve(String(p));
  } catch (_) {
    return '';
  }
}

/**
 * 判断 target 是否位于 root 目录之内（含 root 本身）。
 * 大小写处理沿用当前平台语义：Windows 不区分大小写。
 */
function isInsidePath(target, root) {
  const abs = normalizeForCompare(target);
  const base = normalizeForCompare(root);
  if (!abs || !base) return false;
  if (abs === base) return true;
  const withSep = base.endsWith(path.sep) ? base : base + path.sep;
  if (process.platform === 'win32') {
    return abs.toLowerCase().startsWith(withSep.toLowerCase());
  }
  return abs.startsWith(withSep);
}

/** target 是否落在任一白名单目录内 */
function isInsideAny(target, roots) {
  if (!Array.isArray(roots)) return false;
  for (const r of roots) {
    if (r && isInsidePath(target, r)) return true;
  }
  return false;
}

module.exports = { isInsidePath, isInsideAny };
