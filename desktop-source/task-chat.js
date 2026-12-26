'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const LIMIT = 8 * 1024 * 1024;
const MODES = ['按要求修改', '只改论文', '重做指定小问'];
const CHIP_ICONS = ['file', 'clip', 'sliders', 'flask', 'info'];
const PARAGRAPH_TONES = ['default', 'success', 'error'];
function normalizeMode(mode) { return MODES.includes(mode) ? mode : undefined; }
function normalizeContent(content) {
  if (!Array.isArray(content) || content.length > 200) throw new Error('对话可见内容格式或数量无效');
  return content.map(block => {
    if (!block || typeof block !== 'object' || Array.isArray(block)) throw new Error('对话可见内容块无效');
    if (block.type === 'text' || block.type === 'stream') {
      if (typeof block.text !== 'string') throw new Error('对话文本内容无效');
      return { type: block.type, text: block.text };
    }
    if (block.type === 'chip') {
      if (typeof block.text !== 'string') throw new Error('对话附件标签无效');
      if (block.icon != null && !CHIP_ICONS.includes(block.icon)) throw new Error('对话附件图标无效');
      if (block.demo != null && typeof block.demo !== 'boolean') throw new Error('对话附件标记无效');
      return { type: 'chip', text: block.text, icon: block.icon || 'file', demo: block.demo === true };
    }
    if (block.type === 'stage') {
      if (!Number.isInteger(block.index) || block.index < 0 || block.index > 4 || typeof block.label !== 'string' || typeof block.desc !== 'string') {
        throw new Error('对话阶段信息无效');
      }
      return { type: 'stage', index: block.index, label: block.label, desc: block.desc };
    }
    if (block.type === 'paragraph') {
      if (typeof block.text !== 'string') throw new Error('对话状态文本无效');
      if (block.tone != null && !PARAGRAPH_TONES.includes(block.tone)) throw new Error('对话状态样式无效');
      return { type: 'paragraph', text: block.text, tone: block.tone || 'default' };
    }
    throw new Error('对话包含不支持的可见内容块');
  });
}
function target(root) {
  const file = path.join(root, '.averis-chat.json');
  if (fs.existsSync(file) && fs.lstatSync(file).isSymbolicLink()) throw new Error('对话文件不能是符号链接');
  return file;
}
function normalize(messages) {
  if (!Array.isArray(messages) || messages.length > 5000) throw new Error('对话记录格式或数量无效');
  return messages.map(m => {
    if (!m || !['user', 'ai', 'assistant'].includes(m.role) || typeof m.text !== 'string') throw new Error('对话消息格式无效');
    const message = { role: m.role === 'assistant' ? 'ai' : m.role, text: m.text };
    if (m.content !== undefined) message.content = normalizeContent(m.content);
    return message;
  });
}
function save(root, messages, mode) {
  if (mode != null && mode !== '' && !normalizeMode(mode)) throw new Error('对话任务模式无效');
  const file = target(root);
  const value = { version: 2, updatedAt: new Date().toISOString(), messages: normalize(messages) };
  const savedMode = normalizeMode(mode);
  if (savedMode) value.mode = savedMode;
  const data = JSON.stringify(value);
  if (Buffer.byteLength(data) > LIMIT) throw new Error('对话记录超过8MB，未覆盖上次保存内容');
  const tmp = file + '.' + crypto.randomUUID() + '.tmp';
  try { fs.writeFileSync(tmp, data, { flag: 'wx', mode: 0o600 }); fs.renameSync(tmp, file); }
  finally { try { fs.unlinkSync(tmp); } catch (e) { if (e.code !== 'ENOENT') throw e; } }
  return { success: true, updatedAt: value.updatedAt };
}
function load(root) {
  const file = target(root);
  if (!fs.existsSync(file)) return { success: true, messages: [], found: false };
  if (fs.statSync(file).size > LIMIT) throw new Error('对话记录过大，未加载');
  const value = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (value.version !== 1 && value.version !== 2) throw new Error('无法识别的对话版本');
  return { success: true, messages: normalize(value.messages), found: true, updatedAt: value.updatedAt, mode: normalizeMode(value.mode) };
}
module.exports = { save, load };
