'use strict';

const MARKER = '// AVERIS_TEXT_DECODE_SAFETY_V1';

function patchInputSummary(source) {
  if (typeof source !== 'string') throw new TypeError('input-summary source must be a string');
  if (source.includes(MARKER)) return source;
  let s = source.replace(/\r\n/g, '\n');
  function replace(anchor, replacement) {
    const first = s.indexOf(anchor);
    if (first < 0 || s.indexOf(anchor, first + anchor.length) >= 0) {
      throw new Error('input-summary patch anchor mismatch: ' + anchor.slice(0, 100));
    }
    s = s.slice(0, first) + replacement + s.slice(first + anchor.length);
  }
  replace("function decode(buffer, encoding) {\n  if (encoding === 'utf-8-sig') return new TextDecoder('utf-8').decode(buffer).replace(/^\\uFEFF/, '');\n  if (encoding === 'gb18030') return new TextDecoder('gb18030').decode(buffer);\n  return new TextDecoder(encoding).decode(buffer);\n}", `${MARKER}
function decode(buffer, encoding) {
  const text = encoding === 'utf-8-sig'
    ? new TextDecoder('utf-8').decode(buffer).replace(/^\\uFEFF/, '')
    : new TextDecoder(encoding).decode(buffer);
  if (text.includes('\\uFFFD')) throw new Error('文本解码失败：存在无效字节或损坏编码，原件保留');
  return text;
}
function decodeTextBuffer(buffer) {
  return decode(buffer, detectTextEncoding(buffer));
}`);
  replace("  const encoding = detectTextEncoding(buffer);\n  const text = decode(buffer, encoding).replace(/^\\uFEFF/, '');", "  const encoding = detectTextEncoding(buffer);\n  const text = decodeTextBuffer(buffer).replace(/^\\uFEFF/, '');");
  replace("module.exports = { detectTextEncoding, summarizeCsvBuffer, splitCsvLine };", "module.exports = { detectTextEncoding, decodeTextBuffer, summarizeCsvBuffer, splitCsvLine };");
  return s;
}

module.exports = { patchInputSummary };
