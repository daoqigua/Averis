// parse — 插件包（.parse-plugin）解析 / 验签 / 解密
//
// 自定义插件格式（非 zip，防止随意解包）：
//   魔数 MRPK + AES-256-GCM 加密内容（防随手解压偷源码）+ Ed25519 签名（只有私钥可签，防冒名/篡改）。
//   验签公钥 + 解密密钥都在 config（固定不变，跨版本通用）；私钥只在打包端，永不进软件。
//
// 容器布局（小端）：
//   [0..4]   magic        4 字节 ASCII 'MRPK'
//   [4]      version      1 字节（config.parsePluginVersion）
//   [5]      flags        1 字节（bit0=加密, bit1=签名）
//   [6..8]   reserved     2 字节
//   [8..16]  payloadLen   8 字节 uint64（密文长度，小端）
//   [16..28] iv           12 字节 AES-GCM 初始向量
//   [28..28+pL] ciphertext payloadLen 字节
//   [..+16]  authTag      16 字节 AES-GCM 认证标签
//   [..+64]  signature    64 字节 Ed25519 签名 = 对 [0..44+pL]（头+iv+密文+tag）的 base64 串签名
//
// payload（解密后为 JSON）：
//   { "magic":"MRPK-PAYLOAD","schema":1, "manifest":{...}, "files":{ "<相对路径>":"<base64>", ... } }
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const config = require('../core/config');

class PluginFormatError extends Error {
  constructor(msg) { super(msg); this.code = 'PLUGIN_FORMAT'; }
}

const MAGIC = String(config.parsePluginMagic || 'MRPK');
const QUALIFIED_FLAGS = 1;   // bit0 加密
const SIGNED_FLAGS = 2;      // bit1 签名

// Ed25519 验签：直接用 Node crypto.verify（与打包端 crypto.sign 严格配套，标准 SPKI PEM，跨版本稳定）。
// 不用 native 的 ed25519Verify——那是为授权签发那种非标准 key 写的（Rust 里 pub_key_bytes[..32] 对 44 字节 SPKI 取错位）。
function verifySignature(signedBuf, signature, publicKeyPem) {
  const data = signedBuf.toString('base64');
  try {
    const pubKey = crypto.createPublicKey({ key: publicKeyPem, format: 'pem', type: 'spki' });
    return crypto.verify(null, Buffer.from(data), pubKey, signature);
  } catch (_) { return false; }
}

// 校验相对路径，禁止路径穿越 / 绝对路径（防落到 tmp 之外）
function safeRelPath(rel) {
  if (!rel || typeof rel !== 'string') return null;
  if (path.isAbsolute(rel)) return null;
  const norm = rel.replace(/\\/g, '/');
  if (norm.split('/').some(s => s === '..' || s === '.')) return null;
  return norm;
}

function decodePlugin(buffer, opts) {
  opts = opts || {};
  const publicKeyPem = opts.publicKeyPem || config.parsePluginPublicKey;
  const secret = opts.secret || config.parsePluginSecret;

  const HEADER = 4 + 1 + 1 + 2 + 8 + 12;   // 28，密文起点
  const TAO = 16 + 64;                     // authTag + signature 尾部
  if (!buffer || buffer.length < HEADER + TAO + 1) throw new PluginFormatError('插件包不完整');
  if (buffer.toString('ascii', 0, 4) !== MAGIC) throw new PluginFormatError('不是有效的 parse 插件包');
  if (buffer.readUInt8(4) !== Number(config.parsePluginVersion)) throw new PluginFormatError('插件包版本不支持');
  const flags = buffer.readUInt8(5);
  const payloadLen = Number(buffer.readBigUInt64LE(8));
  if (buffer.length !== HEADER + payloadLen + TAO) {
    throw new PluginFormatError('插件包长度与声明不符');
  }
  const iv = buffer.subarray(16, 28);
  const ciphertext = buffer.subarray(28, 28 + payloadLen);
  const authTag = buffer.subarray(28 + payloadLen, 44 + payloadLen);
  const signature = buffer.subarray(44 + payloadLen, 108 + payloadLen);

  // 验签：对 [0..44+pL]（头+iv+密文+tag）
  if ((flags & SIGNED_FLAGS) && publicKeyPem) {
    const signedRegion = buffer.subarray(0, 44 + payloadLen);
    if (!verifySignature(signedRegion, signature, publicKeyPem)) {
      throw new PluginFormatError('插件包签名校验失败（可能已被篡改或非官方包）');
    }
  }

  let plainBuf;
  if (flags & QUALIFIED_FLAGS) {
    const key = Buffer.from(secret, 'hex');
    if (key.length !== 32) throw new PluginFormatError('插件密钥配置错误');
    try {
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAuthTag(authTag);
      plainBuf = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    } catch (_) {
      throw new PluginFormatError('插件包解密失败（密钥不匹配或内容损坏）');
    }
  } else {
    plainBuf = ciphertext;   // 未加密直接把密文区域当明文
  }

  let payload;
  try { payload = JSON.parse(plainBuf.toString('utf8')); }
  catch (_) { throw new PluginFormatError('插件包内容解析失败'); }
  if (!payload || payload.magic !== 'MRPK-PAYLOAD' || !payload.manifest || !payload.files) {
    throw new PluginFormatError('插件包内容格式无效');
  }
  return payload;
}

// 解到临时目录，返回 { dir, manifest, files }
function extractToTemp(filePath, opts) {
  const buffer = fs.readFileSync(filePath);
  const payload = decodePlugin(buffer, opts);
  const manifest = payload.manifest;
  if (!manifest || !manifest.id) throw new PluginFormatError('插件包缺少 manifest.id');

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'parse-plug-'));
  for (const rel of Object.keys(payload.files || {})) {
    const safe = safeRelPath(rel);
    if (!safe) continue;
    const data = Buffer.from(payload.files[rel], 'base64');
    const target = path.join(tmp, safe);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, data);
  }
  fs.writeFileSync(path.join(tmp, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');
  return { dir: tmp, manifest, files: payload.files || {} };
}

module.exports = {
  decodePlugin,
  extractToTemp,
  PluginFormatError,
};
