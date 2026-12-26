/* SPDX-License-Identifier: AGPL-3.0-only */
(function(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.AverisState = api;
})(typeof window === 'undefined' ? globalThis : window, function() {
  'use strict';
  const survey = [
    ['scope','选题与范围','确认研究对象、边界与来源'],
    ['design','设计与预调查','核对团队方案、问卷和预调查记录'],
    ['collection','回收与质控','核对真实数据、变量字典和清洗口径'],
    ['analysis','核心分析复核','核对团队分析、图表与证据'],
    ['report','报告与答辩','审阅稿件、盲评与 AI 使用记录'],
    ['delivery','提交检查','核对正文、附录、格式与导出文件']
  ].map(([id,label,description]) => ({id,label,description}));
  const math = [
    ['UNDERSTAND','理解题目'],['MODEL','方案与建模'],['SOLVE','求解'],
    ['VALIDATE','验证'],['REPORT','论文'],['FINALIZE','交付检查']
  ].map(([id,label]) => ({id,label}));
  function key(value) { return String(value || 'new').replace(/\\/g,'/').replace(/\/+$/,'').toLowerCase(); }
  function canSend(text, files) { return !!String(text || '').trim() || !!(files?.problem?.length || files?.data?.length); }
  function fingerprint(c) { return JSON.stringify([c?.apiBase || '',c?.apiModel || '',c?.apiFormat || 'auto',c?.apiKey || '',c?.connectionRevision || '']); }
  function status(result) {
    if (!result) return {label:'尚未运行',tone:'neutral'};
    if (result.completionStatus === 'TEAM_REVIEW_PENDING' || result.status === 'waiting_user') return {label:'待队员确认',tone:'warning'};
    if (result.status === 'interrupted') return {label:'运行中断，待恢复',tone:'warning'};
    if (result.status === 'running') return {label:'运行中',tone:'running'};
    if (result.status === 'stopped') return {label:'已停止',tone:'neutral'};
    if (result.status === 'failed' || result.completionStatus === 'INCOMPLETE') return {label:'未完成，需处理',tone:'error'};
    return {label:'执行结束，待核查',tone:'warning'};
  }
  function acceptEvent(current, event) {
    if (!event || !event.runId || !Number.isSafeInteger(event.sequence)) return false;
    if (!current) return true;
    return current.runId === event.runId && event.sequence > current.sequence;
  }
  function removeImported(uploads,files) {
    const next={problem:[],data:[]};
    for(const kind of Object.keys(next))next[kind]=(uploads?.[kind]||[]).filter(item=>!files.some(file=>file.kind===kind&&file.path===item.path&&file.name===item.name));
    return next;
  }
  return {survey,math,key,canSend,fingerprint,status,acceptEvent,removeImported};
});
