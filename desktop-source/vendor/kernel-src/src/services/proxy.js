// parse — API 翻译代理（Anthropic ↔ OpenAI）+ 服务端代理安全头部注入
const http = require('http');
const https = require('https');
const crypto = require('crypto');
const { anthropicToOpenAIRequest, openAIToAnthropicResponse, AnthropicStreamEncoder } = require('@jtabet/anthropic-openai-bridge');
const { sanitizeError } = require('./modeling-v3/task-ledger');

let server = null;
let currentConfig = { baseURL: '', apiKey: '', model: '' };
// 端口动态分配。固定 3456 在用户机被占用时 OpenAI 格式端点全挂；
//   现改为启动时从 3456 起尝试，被占则顺延，getProxyURL() 返回实际监听端口。
const PROXY_PORT_START = require('../core/config').ports.proxyStart;
let _port = PROXY_PORT_START;

// 服务端代理模式（注入安全 headers）
let serverProxyMode = false;
let serverProxyURL = '';
let securityHeadersProvider = null; // () => { 'x-machine-code', 'x-nonce', 'x-timestamp' }

// ── 错误码翻译表 ──
const ERROR_MESSAGES = {
  400: '请求格式错误（参数不正确）',
  401: 'API Key 无效或已过期，请检查密钥是否正确',
  402: '账户余额不足，请充值后重试',
  403: '访问被拒绝（可能没有权限访问该模型）',
  404: '接口地址不存在，请检查端点 URL 是否正确',
  408: '请求超时，服务器响应太慢',
  422: '请求参数不正确（模型名或参数格式有误）',
  429: '请求过于频繁，请稍后再试',
  500: '服务器内部错误，请稍后重试',
  502: '服务器网关错误，请稍后重试',
  503: '服务暂时不可用，请稍后重试',
  529: '服务过载，请稍后重试',
};

const PROVIDER_ERROR_PATTERNS = [
  { match: /insufficient|balance|余额|欠费|billing/i, msg: '账户余额不足，请充值后重试' },
  { match: /invalid.*key|api.*key|认证|auth/i, msg: 'API Key 无效，请检查密钥' },
  { match: /rate.*limit|频率|too many/i, msg: '请求过于频繁，请稍后再试' },
  { match: /model.*not.*found|模型.*不存在|invalid.*model/i, msg: '模型名称不正确，请检查模型 ID' },
  { match: /quota|配额|exceeded/i, msg: '配额已用完，请充值或升级套餐' },
  { match: /timeout|超时/i, msg: '请求超时，请稍后重试' },
  { match: /overloaded|过载|capacity/i, msg: '服务器繁忙，请稍后重试' },
  { match: /context.*length|token.*limit|too.*long/i, msg: '输入内容过长，请缩短后重试' },
];

function translateError(statusCode, responseBody) {
  let errorText = '';
  try {
    const parsed = JSON.parse(responseBody);
    errorText = parsed.error?.message || parsed.message || parsed.msg || responseBody;
  } catch { errorText = responseBody || ''; }

  for (const p of PROVIDER_ERROR_PATTERNS) {
    if (p.match.test(errorText)) return p.msg;
  }
  if (ERROR_MESSAGES[statusCode]) return ERROR_MESSAGES[statusCode];
  return `请求失败（HTTP ${statusCode}）`;
}

function forwardUpstreamError(res, upstreamStatus, body) {
  const exhausted = upstreamStatus === 429 &&
    /insufficient[_\s-]+(?:quota|balance|credits?)|exceeded (?:the |your )?quota|quota (?:exhausted|(?:has been )?exceeded)|余额不足|(?:配额|额度)(?:已用完|已耗尽|不足)/i.test(body);
  const statusCode = exhausted ? 402 : upstreamStatus;
  const message = exhausted ? '模型额度或账户余额不足，请切换可用模型后从断点继续' : translateError(upstreamStatus, body);
  try { require('../core/logger').log('[API Proxy] 上游错误 status=' + upstreamStatus + ' forwarded=' + statusCode + ' | ' + message); } catch {}
  res.writeHead(statusCode, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ type: 'error', error: {
    type: 'api_error', message, statusCode, upstreamStatus,
  } }));
}

function writeStreamError(res, error) {
  const message = sanitizeError(error?.message || String(error || '上游响应流中断'));
  res.end(`event: error\ndata: ${JSON.stringify({ type: 'error', error: { type: 'api_error', message } })}\n\n`);
}

// ── 构建目标 URL ──
function buildTargetPath(baseURL) {
  const targetUrl = new URL(baseURL);
  const basePath = targetUrl.pathname.replace(/\/+$/, '');
  const hasV1 = /\/v\d+$/.test(basePath);
  const endpoint=currentConfig.apiFormat==='responses'?'responses':'chat/completions';
  return basePath + (hasV1 ? '/'+endpoint : '/v1/'+endpoint);
}

// ── 用量字段映射：OpenAI 兼容 → Anthropic 语义 ──
// bridge 库只搬 prompt_tokens/completion_tokens，把 prompt_tokens_details.cached_tokens
// 整个丢掉；于是上游明明命中了缓存，SDK/账本却只能看到 0，界面上永远显示不出缓存命中。
// 这里按 Anthropic 语义补齐：input_tokens 是「未命中缓存的输入」，cache_read 单独计。
function pickNumber(...values) {
  for (const value of values) {
    if (value === null || value === undefined || value === '') continue;
    const number = Number(value);
    if (Number.isFinite(number) && number >= 0) return number;
  }
  return null;
}

function mapOpenAIUsageToAnthropic(usage) {
  if (!usage || typeof usage !== 'object') return null;
  const prompt = pickNumber(usage.prompt_tokens, usage.input_tokens);
  const completion = pickNumber(usage.completion_tokens, usage.output_tokens);
  const cached = pickNumber(
    usage.prompt_tokens_details && usage.prompt_tokens_details.cached_tokens,
    usage.input_tokens_details && usage.input_tokens_details.cached_tokens,
    usage.cache_read_input_tokens,
    usage.prompt_cache_hit_tokens,
  );
  // Magpie 还会单独回传 prompt_tokens_details.cache_write_tokens / prompt_cache_write_tokens，
  // 对应 Anthropic 的 cache_creation_input_tokens。
  const cacheWrite = pickNumber(
    usage.prompt_tokens_details && usage.prompt_tokens_details.cache_write_tokens,
    usage.cache_creation_input_tokens,
    usage.prompt_cache_write_tokens,
  );
  if (prompt === null && completion === null && cached === null) return null;
  const out = {};
  // OpenAI 的 prompt_tokens 含缓存命中部分；Anthropic 的 input_tokens 不含。
  if (prompt !== null) out.input_tokens = Math.max(0, prompt - (cached || 0));
  if (completion !== null) out.output_tokens = completion;
  if (cached !== null) {
    out.cache_read_input_tokens = cached;
    out.cache_creation_input_tokens = cacheWrite ?? 0;
  }
  return Object.keys(out).length ? out : null;
}

// 把上游用量注入 bridge 产出的 Anthropic 流帧。
// SDK 的 MessageStream 只在 message_delta 里按字段名逐个覆盖 usage，所以补在
// message_delta 上就能让最终 assistant 消息带上缓存统计。
function injectUsageIntoFrame(frame, usage) {
  const mapped = mapOpenAIUsageToAnthropic(usage);
  if (!mapped) return frame;
  if (typeof frame !== 'string' || frame.indexOf('event: message_delta') !== 0) return frame;
  const marker = 'data: ';
  const index = frame.indexOf(marker);
  if (index < 0) return frame;
  const start = index + marker.length;
  const end = frame.indexOf('\n', start);
  const payload = frame.slice(start, end < 0 ? undefined : end);
  try {
    const event = JSON.parse(payload);
    event.usage = Object.assign({}, event.usage, mapped);
    const tail = end < 0 ? '\n\n' : frame.slice(end);
    return frame.slice(0, start) + JSON.stringify(event) + tail;
  } catch {
    return frame;
  }
}

// ── 非流式转发 ──
function handleNonStream(openaiBody, res) {
  const targetUrl = new URL(currentConfig.baseURL);
  const responses=currentConfig.apiFormat==='responses';
  const postData = JSON.stringify(responses?require('./responses-adapter').toResponses(openaiBody):openaiBody);
  const isHttps = targetUrl.protocol === 'https:';
  const mod = isHttps ? https : http;

  const options = {
    hostname: targetUrl.hostname,
    port: targetUrl.port || (isHttps ? 443 : 80),
    path: buildTargetPath(currentConfig.baseURL),
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': 'Bearer ' + currentConfig.apiKey,
      'Content-Length': Buffer.byteLength(postData),
    },
    // 提高到 15 分钟：覆盖 Bash/Python 工具长时间执行期间 API 连接的静默期，
    //   否则工具跑 >2 分钟连接被代理超时杀掉 → 任务自动中断
    timeout: 900000,
  };

  const proxyReq = mod.request(options, (proxyRes) => {
    if (proxyRes.statusCode >= 400) {
      let errBody = '';
      proxyRes.on('data', c => errBody += c);
      proxyRes.on('end', () => {
        forwardUpstreamError(res, proxyRes.statusCode, errBody);
      });
      return;
    }

    let body = '';
    proxyRes.on('data', c => body += c);
    proxyRes.on('end', () => {
      try {
        const parsed=JSON.parse(body);
        const openaiResp = responses?require('./responses-adapter').toChat(parsed):parsed;
        const anthropicResp = openAIToAnthropicResponse(openaiResp);
        const mappedUsage = mapOpenAIUsageToAnthropic(openaiResp && openaiResp.usage);
        if (mappedUsage && anthropicResp && typeof anthropicResp === 'object') {
          anthropicResp.usage = Object.assign({}, anthropicResp.usage, mappedUsage);
        }
        try { require('../core/logger').log('[API Proxy] 上游响应 status=' + proxyRes.statusCode + ' | 非流式 | bodyBytes=' + Buffer.byteLength(body)); } catch {}
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(anthropicResp));
      } catch (e) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ type: 'error', error: { type: 'api_error', message: 'Response parse error: ' + e.message } }));
      }
    });
  });

  proxyReq.on('error', (err) => {
    if (res.headersSent) return; // 响应已开始写入时不能再 writeHead（ERR_HTTP_HEADERS_SENT）
    try {
      res.writeHead(502, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ type: 'error', error: { type: 'api_error', message: 'Connection error: ' + err.message } }));
    } catch {}
  });

  proxyReq.on('timeout', () => {
    proxyReq.destroy();
    if (res.headersSent) return; // 同上：destroy 会先触发 error，这里只处理头未发送的情况
    try {
      res.writeHead(504, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ type: 'error', error: { type: 'api_error', message: 'Request timeout' } }));
    } catch {}
  });

  proxyReq.write(postData);
  proxyReq.end();
}

// ── 流式转发 ──
function handleStream(openaiBody, anthropicRes) {
  const targetUrl = new URL(currentConfig.baseURL);
  const responses=currentConfig.apiFormat==='responses';
  const adapter=responses?require('./responses-adapter').createStream(openaiBody.model):null;
  const postData = JSON.stringify(responses?require('./responses-adapter').toResponses(openaiBody):openaiBody);
  const isHttps = targetUrl.protocol === 'https:';
  const mod = isHttps ? https : http;

  const options = {
    hostname: targetUrl.hostname,
    port: targetUrl.port || (isHttps ? 443 : 80),
    path: buildTargetPath(currentConfig.baseURL),
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': 'Bearer ' + currentConfig.apiKey,
      'Content-Length': Buffer.byteLength(postData),
    },
    // 提高到 15 分钟：流式 SSE 在工具执行期间连接空闲，2 分钟超时会误杀长工具 → 任务自动中断
    timeout: 900000,
  };

  const proxyReq = mod.request(options, (proxyRes) => {
    if (proxyRes.statusCode >= 400) {
      let errBody = '';
      proxyRes.on('data', c => errBody += c);
      proxyRes.on('end', () => {
        forwardUpstreamError(anthropicRes, proxyRes.statusCode, errBody);
      });
      return;
    }

    try { require('../core/logger').log('[API Proxy] 上游响应 status=' + proxyRes.statusCode + ' | 流式开始'); } catch {}
    anthropicRes.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive',
    });

    // 使用 bridge 库做流式转换
    const encoder = new AnthropicStreamEncoder({
      modelOverride: currentConfig.model || undefined,
    });

    let buffer = '';
    let ended = false;
    // 上游最后一帧携带 usage 的 chunk（stream_options.include_usage 会在末尾发一帧）
    let latestUsage = null;

    function finish() {
      if (ended) return;
      ended = true;
      if(adapter&&!adapter.finished){writeStreamError(anthropicRes,'Responses 流在完成事件前中断，未标记成功');return;}
      try {
        for (const frame of encoder.end()) {
          anthropicRes.write(injectUsageIntoFrame(frame, latestUsage));
        }
      } catch {}
      anthropicRes.end();
    }

    proxyRes.setEncoding('utf8');
    proxyRes.on('data', (chunk) => {
      if (ended) return;
      buffer += chunk;
      const lines = buffer.split('\n');
      buffer = lines.pop();

      for (const line of lines) {
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if(!data)continue;
        if (data === '[DONE]') {
          finish();
          return;
        }
        try {
          const parsed = JSON.parse(data);
          if (parsed?.error) {
            ended = true;
            const message = sanitizeError(parsed.error.message || (typeof parsed.error === 'string' ? parsed.error : '上游返回流式错误'));
            try { require('../core/logger').warn('[API Proxy] 上游流式错误 | ' + message); } catch {}
            writeStreamError(anthropicRes, message);
            proxyRes.destroy();
            return;
          }
          if (parsed && parsed.usage) latestUsage = parsed.usage;
          if(adapter) {
            for(const chat of adapter.feed(parsed)) {
              if(chat.usage)latestUsage=chat.usage;
              for(const frame of encoder.feed(chat))anthropicRes.write(injectUsageIntoFrame(frame,latestUsage));
            }
            continue;
          }
          // bridge 期望 OpenAI ChatCompletionChunk 格式
          for (const frame of encoder.feed(parsed)) {
            anthropicRes.write(injectUsageIntoFrame(frame, latestUsage));
          }
        } catch (feedErr) {
          if(adapter){ended=true;writeStreamError(anthropicRes,feedErr);proxyRes.destroy();return;}
          // 诊断：DeepSeek 可能以 200+流内 error 返回错误，此处原被吞掉 → SDK 拿到空流
          try {
            if (data.includes('"error"') || data.includes('error')) {
              require('../core/logger').log('[API Proxy] 流内错误帧 feed失败 | ' + data.slice(0, 500) + ' | err=' + (feedErr && feedErr.message));
            }
          } catch {}
        }
      }
    });

    proxyRes.on('end', finish);
    proxyRes.on('error', (err) => {
      if (!ended) {
        ended = true;
        writeStreamError(anthropicRes, err);
      }
    });
  });

  proxyReq.on('error', (err) => {
    // 流式响应头已发送（SSE 200）——不能再 writeHead，错误改走 SSE 事件帧
    if (anthropicRes.headersSent) {
      try {
        if (!anthropicRes.writableEnded) writeStreamError(anthropicRes, err);
      } catch {}
      return;
    }
    try {
      anthropicRes.writeHead(502, { 'Content-Type': 'application/json' });
      anthropicRes.end(JSON.stringify({ type: 'error', error: { type: 'api_error', message: 'Connection error: ' + err.message } }));
    } catch {}
  });

  proxyReq.on('timeout', () => {
    proxyReq.destroy();
    if (anthropicRes.headersSent) return; // destroy 已触发 error 分支，这里只处理头未发送的情况
    try {
      anthropicRes.writeHead(504, { 'Content-Type': 'application/json' });
      anthropicRes.end(JSON.stringify({ type: 'error', error: { type: 'api_error', message: 'Request timeout' } }));
    } catch {}
  });

  proxyReq.write(postData);
  proxyReq.end();
}

// 服务端代理直通（不做格式转换，仅注入安全头）
function handleServerProxyRequest(req, res) {
  const targetUrl = new URL(serverProxyURL);
  const isHttps = targetUrl.protocol === 'https:';
  const mod = isHttps ? https : http;

  // 收集请求体
  let body = '';
  req.on('data', c => body += c);
  req.on('end', () => {
    const secHeaders = getSecurityHeaders();
    const postData = body; // 直接透传 Anthropic 格式

    const options = {
      hostname: targetUrl.hostname,
      port: targetUrl.port || (isHttps ? 443 : 80),
      path: targetUrl.pathname + (req.url || '/v1/messages'),
      method: req.method,
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': currentConfig.apiKey,
        'anthropic-version': '2023-06-01',
        // 安全头
        'x-machine-code': secHeaders['x-machine-code'] || '',
        'x-nonce': secHeaders['x-nonce'] || '',
        'x-timestamp': secHeaders['x-timestamp'] || '',
        'Content-Length': Buffer.byteLength(postData),
      },
      // 提高到 15 分钟：服务器代理路径在工具执行期间连接空闲，5 分钟超时会误杀长任务
      timeout: 900000,
    };

    const proxyReq = mod.request(options, (proxyRes) => {
      // 透传状态码和头
      res.writeHead(proxyRes.statusCode, {
        'Content-Type': proxyRes.headers['content-type'] || 'application/json',
        'Cache-Control': 'no-cache',
      });

      if (proxyRes.headers['content-type']?.includes('text/event-stream')) {
        // 流式透传
        proxyRes.on('data', chunk => res.write(chunk));
        proxyRes.on('end', () => res.end());
      } else {
        // 非流式透传
        let respBody = '';
        proxyRes.on('data', chunk => respBody += chunk);
        proxyRes.on('end', () => res.end(respBody));
      }
    });

    proxyReq.on('error', (err) => {
      res.writeHead(502, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ type: 'error', error: { type: 'api_error', message: 'Proxy connection error: ' + err.message } }));
    });
    proxyReq.on('timeout', () => {
      proxyReq.destroy();
      res.writeHead(504, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ type: 'error', error: { type: 'api_error', message: 'Proxy request timeout' } }));
    });

    proxyReq.write(postData);
    proxyReq.end();
  });
}

// ── 请求处理器 ──
function handleRequest(req, res) {
  // 服务端代理模式 → 直通
  if (serverProxyMode && serverProxyURL) {
    return handleServerProxyRequest(req, res);
  }
  const origin = req.headers.origin || '';
  const allowedOrigins = ['http://localhost', 'http://127.0.0.1', 'null', ''];
  const isAllowed = allowedOrigins.some(o => origin.startsWith(o)) || !origin;
  if (isAllowed) {
    res.setHeader('Access-Control-Allow-Origin', origin || '*');
  } else {
    res.writeHead(403, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Forbidden: external access not allowed' }));
    return;
  }
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Api-Key, Anthropic-Version');

  const MAX_BODY_SIZE = 10 * 1024 * 1024;
  if (req.headers['content-length'] && parseInt(req.headers['content-length']) > MAX_BODY_SIZE) {
    res.writeHead(413, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Request body too large' }));
    return;
  }
  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }

  if (req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ status: 'ok' }));
    return;
  }

  // 忽略查询参数：claude.exe 会发 /v1/messages?beta=true，不能整串精确匹配
  const pathOnly = String(req.url || '').split('?')[0];
  if (pathOnly !== '/v1/messages' && pathOnly !== '/messages') {
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Not found. Use /v1/messages' }));
    return;
  }

  if (req.method !== 'POST') {
    res.writeHead(405, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Method not allowed' }));
    return;
  }

  let body = '';
  req.on('data', c => body += c);
  req.on('end', () => {
    try {
      const anthropicBody = JSON.parse(body);

      // 用 bridge 库做请求格式转换
      let openaiBody;
      try {
        openaiBody = anthropicToOpenAIRequest(anthropicBody);
      } catch (bridgeErr) {
        console.error('[API Proxy] Bridge conversion error:', bridgeErr.message);
        // 降级：手动基本转换
        openaiBody = {
          model: currentConfig.model || anthropicBody.model,
          max_tokens: anthropicBody.max_tokens || 4096,
          stream: !!anthropicBody.stream,
          messages: [],
        };
        if (anthropicBody.system) {
          const sysText = typeof anthropicBody.system === 'string'
            ? anthropicBody.system
            : (Array.isArray(anthropicBody.system) ? anthropicBody.system.filter(b => b.type === 'text').map(b => b.text).join('\n') : '');
          if (sysText) openaiBody.messages.push({ role: 'system', content: sysText });
        }
        if (Array.isArray(anthropicBody.messages)) {
          for (const msg of anthropicBody.messages) {
            if (typeof msg.content === 'string') {
              openaiBody.messages.push({ role: msg.role, content: msg.content });
            } else if (Array.isArray(msg.content)) {
              const texts = msg.content.filter(b => b.type === 'text').map(b => b.text);
              if (texts.length) openaiBody.messages.push({ role: msg.role, content: texts.join('\n') });
            }
          }
        }
      }

      // 强制使用配置中的模型名
      if (currentConfig.model) {
        openaiBody.model = currentConfig.model;
      }

      // 流式模式需要 stream_options 以获取 usage
      if (openaiBody.stream) {
        openaiBody.stream_options = { include_usage: true };
      }

      console.log('[API Proxy] Forwarding to:', currentConfig.baseURL, '| model:', openaiBody.model, '| stream:', !!openaiBody.stream);
      try { require('../core/logger').log('[API Proxy] Forwarding to: ' + currentConfig.baseURL + ' | model: ' + openaiBody.model + ' | stream: ' + !!openaiBody.stream + ' | bodyBytes: ' + Buffer.byteLength(JSON.stringify(openaiBody))); } catch {}

      if (anthropicBody.stream) {
        handleStream(openaiBody, res);
      } else {
        handleNonStream(openaiBody, res);
      }
    } catch (e) {
      console.error('[API Proxy] Request parse error:', e.message);
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: 'Parse error: ' + e.message } }));
    }
  });
}

// ── 对外 API ──
function setTarget(baseURL, apiKey, model, apiFormat) {
  currentConfig = { baseURL, apiKey, model, apiFormat };
}

async function start() {
  if (server) {
    console.log('[API Proxy] Already running on port', _port);
    return getProxyURL();
  }

  // 连接被拒修复（P: "Unable to connect to API (ConnectionRefused)" / 启动任务特别慢）：
  //   旧实现同步返回端口，但 listen() 是异步的——EADDRINUSE 顺延发生在返回之后，
  //   调用方已把旧端口写进 SDK baseURL；且上一任务 stop() 释放端口同样异步，
  //   任务连续启动时 SDK 会连到正在关闭/尚未绑定的死端口 → ECONNREFUSED → 任务报错，
  //   重试期间 SDK 指数退避重连，表现为"启动特别慢"，只能退出重载才能恢复。
  //   改为 async：仅在真正监听成功后才返回实际端口，顺延也在此前完成。
  const tryListen = (port) => new Promise((resolve, reject) => {
    const srv = http.createServer(handleRequest);
    const onError = (err) => {
      if (err && err.code === 'EADDRINUSE' && port < PROXY_PORT_START + 20) {
        console.log(`[API Proxy] Port ${port} 被占用，尝试 ${port + 1}...`);
        tryListen(port + 1).then(resolve, reject);
      } else {
        console.error('[API Proxy] Error:', err && err.message);
        reject(err);
      }
    };
    const onListening = () => {
      srv.removeListener('error', onError);
      resolve(srv);
    };
    srv.once('error', onError);
    srv.once('listening', onListening);
    srv.listen(port, '127.0.0.1');
  });

  let srv;
  try {
    srv = await tryListen(_port);
  } catch (err) {
    server = null;
    console.error('[API Proxy] Failed to start:', err.message);
    throw err;
  }
  server = srv;
  _port = srv.address().port;
  console.log(`[API Proxy] Successfully listening on http://127.0.0.1:${_port}`);
  return getProxyURL();
}

function stop() {
  if (server) {
    // 强制断开 keep-alive 连接，确保端口尽快释放（否则 server.close() 会等存量连接结束）
    try { if (server.closeAllConnections) server.closeAllConnections(); } catch {}
    try { server.close(); } catch {}
    server = null;
    // 让下一次 start() 绑定新端口：同端口立即重绑时 SO_REUSEADDR 会成功，但旧 socket
    //   释放存在约几十 ms 重叠期，首个连接会被 RST（ECONNRESET）。
    //   任务间已不再 stop()（见 runner.finish()），此路径仅退出/显式重置时触发，端口上探无害。
    _port = _port + 1;
    if (_port >= PROXY_PORT_START + 20) _port = PROXY_PORT_START;
  }
}

function getProxyURL() {
  return `http://127.0.0.1:${_port}`;
}

function isRunning() {
  return !!server;
}

// 服务端代理模式 — 只加安全头，不做格式转换
function enableServerProxyMode(serverURL, getHeadersFn) {
  serverProxyMode = true;
  serverProxyURL = serverURL.replace(/\/+$/, '');
  securityHeadersProvider = getHeadersFn;
}

function disableServerProxyMode() {
  serverProxyMode = false;
  serverProxyURL = '';
  securityHeadersProvider = null;
}

function makeNonce() { return crypto.randomBytes(16).toString('hex'); }
function makeTimestamp() { return Date.now().toString(); }

function getSecurityHeaders() {
  if (securityHeadersProvider) {
    try { return securityHeadersProvider(); } catch {}
  }
  return {
    'x-machine-code': '',
    'x-nonce': makeNonce(),
    'x-timestamp': makeTimestamp(),
  };
}

module.exports = {
  start, stop, setTarget, getProxyURL, isRunning, enableServerProxyMode, disableServerProxyMode,
  // 供单元测试直接验证用量映射（不启动服务器）
  mapOpenAIUsageToAnthropic, injectUsageIntoFrame,
};
