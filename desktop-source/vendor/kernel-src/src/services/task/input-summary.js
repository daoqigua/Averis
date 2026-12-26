'use strict';

const { TextDecoder } = require('node:util');

function detectTextEncoding(buffer) {
  if (buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) return 'utf-8-sig';
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) return 'utf-16le';
  if (buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff) return 'utf-16be';
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(buffer);
    return 'utf-8';
  } catch {
    return 'gb18030';
  }
}

function decode(buffer, encoding) {
  if (encoding === 'utf-8-sig') return new TextDecoder('utf-8').decode(buffer).replace(/^\uFEFF/, '');
  if (encoding === 'gb18030') return new TextDecoder('gb18030').decode(buffer);
  return new TextDecoder(encoding).decode(buffer);
}

function splitCsvLine(line) {
  const cells = [];
  let current = '', quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (quoted && line[i + 1] === '"') { current += '"'; i++; }
      else quoted = !quoted;
    } else if (ch === ',' && !quoted) { cells.push(current.trim()); current = ''; }
    else current += ch;
  }
  cells.push(current.trim());
  return cells;
}

function summarizeCsvBuffer(buffer, fileName = '') {
  const encoding = detectTextEncoding(buffer);
  const text = decode(buffer, encoding).replace(/^\uFEFF/, '');
  const lines = text.split(/\r?\n/).filter(line => line.trim());
  const headers = lines.length ? splitCsvLine(lines[0]) : [];
  const sampleRows = lines.slice(1, 21).map(splitCsvLine);
  const missingByColumn = headers.map((_, i) => sampleRows.filter(row => !String(row[i] || '').trim()).length);
  return { file: fileName, encoding, headers, rowCount: Math.max(0, lines.length - (lines.length ? 1 : 0)), sampleRows, missingByColumn };
}

module.exports = { detectTextEncoding, summarizeCsvBuffer, splitCsvLine };

