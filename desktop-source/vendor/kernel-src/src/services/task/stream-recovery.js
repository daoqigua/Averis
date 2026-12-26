const { classifyApiError } = require('../modeling-v3/retry-policy');

async function* readTaskStream(query, onReadFailure) {
  const iterator = query[Symbol.asyncIterator]();
  let ended = false;
  try {
    while (true) {
      let item;
      try {
        item = await iterator.next();
      } catch (error) {
        onReadFailure(error);
        return;
      }
      if (item.done) {
        ended = true;
        return;
      }
      yield item.value;
    }
  } finally {
    if (!ended) {
      try { await iterator.return?.(); } catch {}
    }
  }
}

function canResumeStream(error, { sessionId, retries, aborted, activeTool }) {
  const api = classifyApiError(error);
  return Boolean(sessionId && retries < 2 && !aborted && !activeTool &&
    !api.status && api.kind === 'unknown' &&
    !/unauthorized|forbidden|authentication|api key|限流/i.test(error) &&
    /unexpected end (?:of stream|of input)|ECONNRESET|ECONNREFUSED|EPIPE|Connection (?:error|reset|refused)|stream (?:interrupted|closed|ended)|fetch failed/i.test(error));
}

function streamFailureMessage(error, tool) {
  const api = classifyApiError(error);
  if (api.kind === 'billing' || /余额不足|insufficient balance|quota/i.test(error)) {
    return '模型额度或账户余额不足。请检查额度或切换可用模型，再从现有任务继续。';
  }
  if (api.status === 429) return '模型服务返回 429（请求受限）。请稍后继续，或切换可用模型。';
  if (api.status) return `模型请求失败（HTTP ${api.status}）。请检查服务连接及配置后继续。`;
  if (tool) return `求解进程在 ${tool} 执行期间中断，未收到工具结果。请先核对已有产物，再从断点继续。`;
  return '求解进程异常结束，未收到任务结果。已保留已有产物，请从断点继续。';
}

module.exports = { readTaskStream, canResumeStream, streamFailureMessage };
