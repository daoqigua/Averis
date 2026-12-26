'use strict';
const fs=require('fs'),path=require('path');
const {resolveTaskResources}=require('../resource-resolution');
const {listFiles,hash}=require('../builtin-manifest');
const {loadExternalRules,loadSolveIntensity}=require('./rules');
function loadTaskRules(workDir,{writingLang='zh',effort='medium',preferencePrompt=''}={}) {
  const resolved=resolveTaskResources(workDir),parts=[];
  parts.push(writingLang==='en'?'【写作语言】全文使用英文撰写。':'【写作语言】全文使用中文撰写。');
  const preferenceText=String(preferencePrompt||'').trim();
  if(preferenceText)parts.push(preferenceText);
  parts.push([
    '--- 规则索引（两阶段地图，按阶段使用）---',
    '本任务按两个阶段推进：① 读数据并解题 → ② 根据解题结果写论文。',
    '· 阶段① 读数据并解题：用下方「求解规则」区（.md 文档集），进入该阶段时按需逐篇参考。',
    '· 阶段② 写论文：进入该阶段时，先 Read 论文/写作规范.md（写作与排版通用约束），再逐章读论文/ 下被 \\input 的 .tex 顶部 % 注释（每章写法=该注释自述）。',
    '→ 使用原则：只把【当前阶段】的规则套用到当前步骤；前一阶段的规则不要反复用，后一阶段的规则不要提前用。',
  ].join('\n'));
  const mem=path.join(workDir,'任务记忆.solve.md');
  if(fs.existsSync(mem)){const text=fs.readFileSync(mem,'utf8').slice(0,4000).trim();if(text)parts.push('--- 任务记忆（恢复上下文用）---\n'+text);}
  for(const rel of ['主引导.md','题目/读题规则.md','数据/读数据规则.md']) {
    const text=fs.readFileSync(path.join(resolved.commonDir,rel),'utf8').slice(0,8000).trim();
    if(!text)throw Error('RESOURCE_RULE_EMPTY: '+rel);
    parts.push('--- '+(rel==='主引导.md'?'主引导规则（求解流程总览，各阶段按此推进）':'公共规则：'+rel)+' ---\n'+text);
  }
  const md=listFiles(resolved.solveDir).filter(x=>x.endsWith('.md'));
  if(!md.includes('求解规范.md'))throw Error('RESOURCE_SOLVE_RULE_MISSING');
  const seg=['--- 求解规则（阶段① 读数据并解题使用 · .md 文档集，按需逐篇参考）---'];
  for(const rel of md){const text=fs.readFileSync(path.join(resolved.solveDir,rel),'utf8').slice(0,12000).trim();if(text)seg.push('### '+rel.replace(/\.md$/,'')+'\n'+text);}
  parts.push(seg.join('\n\n'));
  const writing=fs.readFileSync(resolved.writingRule,'utf8').slice(0,10000).trim();
  const writingDst=path.join(workDir,'论文/写作规范.md');
  if(!fs.existsSync(writingDst)){fs.mkdirSync(path.dirname(writingDst),{recursive:true});fs.writeFileSync(writingDst,writing,'utf8');}
  parts.push('--- 写作引导（阶段② 写论文时使用）---\n进入写论文阶段后，按「规则索引」指引：1) 先 Read 论文/写作规范.md 查看写作与排版通用约束；2) 再逐章读论文/ 下被 \\input 的 .tex 顶部 % 注释（每章写法=该注释自述）。');
  const preloadedRules=parts.join('\n\n');
  const preBlocks=[loadExternalRules('solve',effort,resolved.externalDir),loadSolveIntensity(effort,resolved.externalDir)].filter(Boolean).join('\n');
  const diagnostics={...resolved.record,promptRuleSha256:hash(Buffer.from(preloadedRules)),externalPromptSha256:hash(Buffer.from(preBlocks)),pythonCommon:{path:resolved.pythonCommon,sha256:hash(fs.readFileSync(resolved.pythonCommon))}};
  fs.mkdirSync(path.join(workDir,'求解'),{recursive:true});
  fs.writeFileSync(path.join(workDir,'求解/resource-diagnostics.json'),JSON.stringify(diagnostics,null,2)+'\n','utf8');
  return {preloadedRules,preBlocks,diagnostics};
}
module.exports={loadTaskRules};
