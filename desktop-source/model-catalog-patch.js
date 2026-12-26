'use strict';
// 为 averis-api-probe 增加 mode='models'：从服务商 GET /models 拉取实时目录（幂等）。
// - OpenAI 兼容：GET {base}/models + Bearer
// - Anthropic：GET {base}/v1/models + x-api-key / anthropic-version
// 返回 { success, count, models:[{id, owned}] }；20s 超时；不记录用量、不写日志。

function patchModelCatalog(source) {
  if (source.includes('averis-model-catalog-v1')) return source;
  if (!source.includes("ipcMain.handle('averis-api-probe'")) return source;
  source = source.replace(
    "const mode = cfg && cfg.mode === 'cache' ? 'cache' : 'latency';",
    "const mode = cfg && cfg.mode === 'cache' ? 'cache' : (cfg && cfg.mode === 'models' ? 'models' : 'latency'); /* averis-model-catalog-v1 */");
  source = source.replace(
    "if (!base || !key || !model) return { success: false, error: '请先填写 Base URL、Key 与模型' };",
    "if (!base || !key || (mode !== 'models' && !model)) return { success: false, error: '请先填写 Base URL、Key 与模型' };");
  source = source.replace(
    "    const pad = '数模缓存探针",
    `    if (mode === 'models') { /* averis-model-catalog-v1 */
      try {
        const url = anthropic ? (base.endsWith('/v1') ? base + '/models' : base + '/v1/models') : base + '/models';
        const headers = anthropic
          ? { 'x-api-key': key, 'anthropic-version': '2023-06-01' }
          : { authorization: 'Bearer ' + key };
        const ctl = new AbortController();
        const timer = setTimeout(() => ctl.abort(), 20000);
        let res, text;
        try {
          res = await fetch(url, { headers, signal: ctl.signal });
          text = await res.text();
        } finally { clearTimeout(timer); }
        let json = null; try { json = JSON.parse(text); } catch (e) {}
        if (!res.ok) {
          const em = json && json.error && (json.error.message || json.error.code);
          return { success: false, status: res.status, error: em || (json && json.message) || text.slice(0, 160) };
        }
        const arr = (json && (json.data || json.models)) || [];
        const models = arr.map(m => ({ id: String((m && (m.id || m.name)) || ''), owned: String((m && (m.owned_by || m.owned || m.provider)) || '') })).filter(m => m.id);
        if (!models.length) return { success: false, error: '服务商未返回模型列表' };
        return { success: true, count: models.length, models };
      } catch (e) {
        return { success: false, error: e && e.name === 'AbortError' ? '超时（20s）' : String((e && e.message) || e) };
      }
    }
    const pad = '数模缓存探针`);
  return source;
}

module.exports = { patchModelCatalog };