'use strict';
/* SPDX-License-Identifier: MIT */

// Migrate Averis' existing endpoint probe IPC to streaming requests. Some OpenAI-compatible
// gateways reject stream:false outright; agent calls already use the streaming path.
function patchApiProbeStreaming(source) {
  if (source.includes('averis-api-probe-stream-v2')) return source;
  const start = source.indexOf("ipcMain.handle('averis-api-probe'");
  if (start < 0) return source;
  const end = source.indexOf("\n  ipcMain.handle('get-usage-stats'", start);
  if (end < 0) throw new Error('API probe handler end anchor missing');
  let block = source.slice(start, end);
  block = block
    .replace('{model,input:prompt,max_output_tokens:16,stream:false,store:false}', '{model,input:prompt,max_output_tokens:16,stream:true,store:false}')
    .replace('? { model, max_tokens: 1, messages:', '? { model, max_tokens: 1, stream: true, messages:')
    .replace(': { model, max_tokens: 1, stream: false, messages:', ": { model, max_tokens: 1, stream: true, ...(mode === 'cache' ? { stream_options: { include_usage: true } } : {}), messages:");
  if (/stream\s*:\s*false/.test(block)) throw new Error('API probe still contains stream:false');
  if (!/stream\s*:\s*true/.test(block)) throw new Error('API probe streaming request anchor missing');
  const oldParse = "        let json = null; try { json = JSON.parse(text); } catch (e) {}\n        if (!res.ok) {\n          const em = json \u0026\u0026 json.error \u0026\u0026 (json.error.message || json.error.code);\n          return { ok: false, ms, status: res.status, error: em || (json \u0026\u0026 json.message) || text.slice(0, 160) };\n        }\n        return { ok: true, ms, status: res.status, usage: (json \u0026\u0026 json.usage) || null };";
  const newParse = `        let json = null; try { json = JSON.parse(text); } catch (e) {}
        let usage = json \u0026\u0026 (json.usage || (json.response \u0026\u0026 json.response.usage)) || null;
        let streamError = json && json.error ? String(json.error.message || json.error.type || json.error) : null;
        if (json && json.type === 'error') streamError = String(json.error && (json.error.message || json.error.type) || json.message || '流式请求失败');
        if (!json \u0026\u0026 /(?:^|\\n)data:/.test(text)) {
          const streamedUsage = {};
          for (const line of text.split(/\\r?\\n/)) {
            if (!line.startsWith('data:')) continue;
            const payload = line.slice(5).trim();
            if (!payload || payload === '[DONE]') continue;
            let event; try { event = JSON.parse(payload); } catch (e) { continue; }
            if (event \u0026\u0026 event.error) streamError = String(event.error.message || event.error.type || event.error);
            if (event \u0026\u0026 event.type === 'error') streamError = String(event.error \u0026\u0026 (event.error.message || event.error.type) || event.message || '流式请求失败');
            const part = event \u0026\u0026 (event.usage || (event.message \u0026\u0026 event.message.usage) || (event.response \u0026\u0026 event.response.usage));
            if (part \u0026\u0026 typeof part === 'object') Object.assign(streamedUsage, part);
          }
          if (Object.keys(streamedUsage).length) usage = streamedUsage;
        }
        if (!res.ok) {
          const em = json \u0026\u0026 json.error \u0026\u0026 (json.error.message || json.error.code);
          return { ok: false, ms, status: res.status, error: em || (json \u0026\u0026 json.message) || text.slice(0, 160) };
        }
        if (streamError) return { ok: false, ms, status: res.status, error: streamError };
        return { ok: true, ms, status: res.status, usage };`;
  if (!block.includes(oldParse)) throw new Error('API probe response parser anchor missing');
  block = block.replace(oldParse, newParse);
  block = block.replace(/\}\);\s*$/, '});\n  // averis-api-probe-stream-v2');
  return source.slice(0, start) + block + source.slice(end);
}

module.exports = { patchApiProbeStreaming };
