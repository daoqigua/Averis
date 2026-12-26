// parse — Native addon wrapper with JS fallback
// 当前版本：仅保留授权激活所需的密码学函数
//   - generateMachineCode（机器码绑定）
//   - ed25519Verify（服务器响应验签）
//   - dbFieldEncrypt / dbFieldDecrypt（数据库字段加密）
// 已停用：解密链路、文件完整性、模板加密、反调试

const path = require('path');
const fs = require('fs');

let native = null;
let isNative = false;

// Try loading the native Rust addon
try {
  const realResources = process.env.PARSE_REAL_RESOURCES || process.resourcesPath || '';
  const candidates = [
    path.join(__dirname, 'parse-core.win32-x64-msvc.node'),
    path.join(__dirname, 'parse-core.node'),
    path.join(__dirname, '..', 'parse-core.node'),
    (process.resourcesPath ? path.join(process.resourcesPath, 'parse-core.node') : ''),
    (realResources ? path.join(realResources, 'parse-core.node') : ''),
    (process.execPath ? path.join(path.dirname(process.execPath), 'resources', 'parse-core.node') : ''),
  ];

  let nodeFile = null;
  for (const c of candidates) {
    if (fs.existsSync(c)) { nodeFile = c; break; }
  }

  if (nodeFile) {
    native = require(nodeFile);
    isNative = true;
    console.log('[parse-core] Native Rust addon loaded:', path.basename(nodeFile));
  } else {
    native = require('./index.js');
    isNative = true;
    console.log('[parse-core] Native addon loaded via index.js');
  }
} catch (e) {
  console.warn('[parse-core] Native addon load failed, using JS fallback:', e.message);
  isNative = false;
}

// ── JS Fallback Implementations ─────────────────

const jsAuth = {
  generateMachineCode(hostname, cpuModel, platform, totalMem) {
    const crypto = require('crypto');
    return crypto.createHash('sha256')
      .update([hostname, cpuModel, platform, String(totalMem)].join('|'))
      .digest('hex').substring(0, 16).toUpperCase();
  },

  ed25519Verify(data, signatureB64, publicKeyPem) {
    try {
      const crypto = require('crypto');
      const pubKey = crypto.createPublicKey({ key: publicKeyPem, format: 'pem', type: 'spki' });
      return crypto.verify(null, Buffer.from(data), pubKey, Buffer.from(signatureB64, 'base64'));
    } catch { return false; }
  },
};

const jsDb = {
  dbFieldEncrypt(plaintext, machineCode) {
    const crypto = require('crypto');
    if (!plaintext) return plaintext;
    const key = crypto.createHash('sha256').update(machineCode + '|parse-db-v2').digest();
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    let encrypted = cipher.update(plaintext, 'utf8', 'hex');
    encrypted += cipher.final('hex');
    return iv.toString('hex') + ':' + cipher.getAuthTag().toString('hex') + ':' + encrypted;
  },

  dbFieldDecrypt(ciphertext, machineCode) {
    const crypto = require('crypto');
    if (!ciphertext || !ciphertext.includes(':')) return ciphertext;
    const parts = ciphertext.split(':');
    if (parts.length !== 3) return ciphertext;
    try {
      const key = crypto.createHash('sha256').update(machineCode + '|parse-db-v2').digest();
      const iv = Buffer.from(parts[0], 'hex');
      const authTag = Buffer.from(parts[1], 'hex');
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAuthTag(authTag);
      let decrypted = decipher.update(parts[2], 'hex', 'utf8');
      decrypted += decipher.final('utf8');
      return decrypted;
    } catch { return ciphertext; }
  },
};

// ── Unified API (native or fallback) ────────────

function api(method, fallback, ...args) {
  if (isNative && native && typeof native[method] === 'function') {
    try {
      return native[method](...args);
    } catch (e) {
      console.warn('[parse-core] Native call failed for', method, ':', e.message);
    }
  }
  return fallback(...args);
}

module.exports = {
  isNativeLoaded: () => isNative,

  // auth
  generateMachineCode: (hostname, cpuModel, platform, totalMem) =>
    api('generateMachineCode', jsAuth.generateMachineCode, hostname, cpuModel, platform, totalMem),
  ed25519Verify: (data, signatureB64, publicKeyPem) =>
    api('ed25519Verify', jsAuth.ed25519Verify, data, signatureB64, publicKeyPem),

  // db crypto
  dbFieldEncrypt: (plaintext, machineCode) =>
    api('dbFieldEncrypt', jsDb.dbFieldEncrypt, plaintext, machineCode),
  dbFieldDecrypt: (ciphertext, machineCode) =>
    api('dbFieldDecrypt', jsDb.dbFieldDecrypt, ciphertext, machineCode),
};
