'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { patchApiProbeStreaming } = require('../api-probe-stream-patch');

const legacy = `  ipcMain.handle('averis-api-probe', async (_evt, cfg) => {
    const mode = cfg && cfg.mode === 'cache' ? 'cache' : 'latency';
    const base = cfg.base, key = cfg.key, model = cfg.model;
    const anthropic = cfg.format === 'anthropic', responses = cfg.format === 'responses';
    const pad = 'cache';
    async function once(prompt) {
      const body = responses ? {model,input:prompt,max_output_tokens:16,stream:false,store:false} : anthropic
        ? { model, max_tokens: 1, messages: [{ role: 'user', content: prompt }] }
        : { model, max_tokens: 1, stream: false, messages: [{ role: 'user', content: prompt }] };
      const text = await res.text();
        let json = null; try { json = JSON.parse(text); } catch (e) {}
        if (!res.ok) {
          const em = json && json.error && (json.error.message || json.error.code);
          return { ok: false, ms, status: res.status, error: em || (json && json.message) || text.slice(0, 160) };
        }
        return { ok: true, ms, status: res.status, usage: (json && json.usage) || null };
    }
  });
  ipcMain.handle('get-usage-stats', async () => {});
`;

test('legacy latency/cache probes migrate from buffered to streaming requests', () => {
  const source = patchApiProbeStreaming(legacy);
  new vm.Script(source);
  assert.match(source, /max_output_tokens:16,stream:true,store:false/);
  assert.match(source, /max_tokens: 1, stream: true, messages:/);
  assert.match(source, /stream_options: \{ include_usage: true \}/);
  assert.doesNotMatch(source, /stream\s*:\s*false/);
  assert.match(source, /averis-api-probe-stream-v2/);
});

test('streaming probe parser retains JSON errors and extracts streamed usage records', () => {
  const source = patchApiProbeStreaming(legacy);
  assert.match(source, /event\.message && event\.message\.usage/);
  assert.match(source, /event\.response && event\.response\.usage/);
  assert.match(source, /event\.type === 'error'/);
  assert.match(source, /text\.slice\(0, 160\)/);
});

test('frontend explains stream-required errors and persists a chosen live model to both selectors', () => {
  const fs = require('node:fs'), path = require('node:path');
  const app = fs.readFileSync(path.join(__dirname, '../app.js'), 'utf8');
  const css = fs.readFileSync(path.join(__dirname, '../styles.css'), 'utf8');
  assert.match(app, /function friendlyProbeError/);
  assert.match(app, /only accepts streaming/);
  assert.match(app, /服务端要求 SSE 流式输出/);
  assert.match(app, /function selectApiModel/);
  assert.match(app, /syncModelSelect\(provider, model\)/);
  assert.match(app, /已选择模型：' \+ id \+ '；将用于下一次运行/);
  assert.ok(app.includes('已选择模型：'));
  assert.match(app, /syncApiConfig\(\);[\s\S]{0,80}if \(!\$\('#modelPicker'\)\.hidden\) renderModelPicker\(\);/);
  assert.match(css, /#view-models \.model-picker-row\.selected/);
  assert.match(css, /iOS-inspired shared controls: consistent hit areas/);
});

test('streaming patch is idempotent on a rebuilt kernel', () => {
  const once = patchApiProbeStreaming(legacy);
  assert.equal(patchApiProbeStreaming(once), once);
});
