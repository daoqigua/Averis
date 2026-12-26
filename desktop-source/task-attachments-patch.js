'use strict';

// Build-time source transform. Place task-attachments.js in src/services/.
// Compose with task-safety-patch: launch's common catch/finally owns cleanup.
function patchTaskAttachments(source) {
  source = source.replace(/\r\n/g, '\n');
  source = source.replace(/^  \/\/ Averis：附件真实入库[^\n]*\n[\s\S]*?\/\* _averisIngestAttachments(?:V2)? \*\/\n/gm, '');
  if (/_averisIngestAttachments(?:V2)?\b/.test(source)) throw new Error('附件补丁：无法识别旧附件注入块');
  if (source.includes('/* averis-task-attachments-v3 */')) return source;
  const begin = source.indexOf('async function launch(opts = {})');
  const end = source.indexOf('\nfunction init(ctx)', begin);
  if (begin < 0 || end < 0) throw new Error('附件补丁：launch 边界缺失');
  let launch = source.slice(begin, end);
  // Outside the preRead try/catch and mode guard: errors must not be swallowed,
  // and modify/resume launches must import attachments too.
  const anchor = '  if (!resumeSessionId && !isModify) {';
  const positions = [...launch.matchAll(/await\s+preReadInputs\s*\(/g)];
  if (positions.length !== 1) throw new Error('附件补丁：实际 preRead 调用不唯一');
  const call = positions[0].index;
  const at = launch.lastIndexOf(anchor, call);
  if (at < 0 || !/(?:let|const)\s+workDir\s*=/.test(launch.slice(0, at))) throw new Error('附件补丁：preRead/workDir 锚点缺失');
  const backup = launch.indexOf('.beforeTask(opts)');
  if (backup >= at) throw new Error('附件补丁：备份必须先于附件导入');
  const block = `  /* averis-task-attachments-v3 */
  const _averisAttachments = require('../task-attachments').ingest(
    workDir, opts.apiConfig?.attachments ?? [], opts.apiConfig?.attachmentKinds ?? {});
  const _averisAttachmentMessage = '[Attach] 已导入 ' + _averisAttachments.imported +
    ' 个附件（新建 ' + _averisAttachments.created + '，复用 ' + _averisAttachments.reused + '）';
  require('../../core/logger').log(_averisAttachmentMessage);

`;
  launch = launch.slice(0, at) + block + launch.slice(at);
  return source.slice(0, begin) + launch + source.slice(end);
}
module.exports = { patchTaskAttachments };
