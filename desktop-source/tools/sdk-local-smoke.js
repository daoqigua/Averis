'use strict';
// Explicit local integration check; never uses a saved user connection or provider key.
const fs=require('node:fs'),path=require('node:path'),{pathToFileURL}=require('node:url');
async function main() {
  const port=Number(process.env.AVERIS_SMOKE_PORT||9336);if(!Number.isInteger(port)||port<1024||port>65535)throw Error('本机测试端口无效');
  const origin='http://127.0.0.1:'+port,health=await (await fetch(origin+'/health')).json();
  if(health.fixture!==true)throw Error('拒绝连接非本机测试夹具');
  const scratch=process.env.AVERIS_TEST_SCRATCH||path.resolve(__dirname,'../.yanagent/tests');fs.mkdirSync(scratch,{recursive:true});
  const root=fs.mkdtempSync(path.join(scratch,'sdk-smoke-')),home=path.join(root,'home');fs.mkdirSync(home);
  const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>!k.startsWith('ANTHROPIC_')&&!k.startsWith('CLAUDE_')));
  Object.assign(env,{HOME:home,USERPROFILE:home,ANTHROPIC_BASE_URL:origin,ANTHROPIC_API_KEY:'averis-test-only',ANTHROPIC_AUTH_TOKEN:'averis-test-only',ANTHROPIC_MODEL:'averis-local-fixture',
    ANTHROPIC_DEFAULT_OPUS_MODEL:'averis-local-fixture',ANTHROPIC_DEFAULT_SONNET_MODEL:'averis-local-fixture',ANTHROPIC_DEFAULT_HAIKU_MODEL:'averis-local-fixture',
    HTTP_PROXY:'http://127.0.0.1:1',HTTPS_PROXY:'http://127.0.0.1:1',ALL_PROXY:'http://127.0.0.1:1',NO_PROXY:'localhost,127.0.0.1,::1',no_proxy:'localhost,127.0.0.1,::1'});
  const base=path.resolve(__dirname,'../vendor/kernel-src/node_modules/@anthropic-ai/claude-agent-sdk');
  const {query}=await import(pathToFileURL(path.join(base,'sdk.mjs')).href);
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),30000);
  let session,result,partial=false;
  const common={cwd:root,env,model:'averis-local-fixture',tools:[],maxTurns:1,settingSources:[],permissionMode:'bypassPermissions',allowDangerouslySkipPermissions:true,
    pathToClaudeCodeExecutable:path.resolve(__dirname,'../Averis-app/resources/app.asar.unpacked/node_modules/@anthropic-ai/claude-agent-sdk/node_modules/@anthropic-ai/claude-agent-sdk-win32-x64/claude.exe'),includePartialMessages:true};
  try {
    session=query({prompt:'这是本机技术验收，只需回复，不生成调查数据。',options:{...common,abortController:controller}});
    for await(const event of session) {
      if(event.type==='stream_event'&&event.event?.type==='content_block_delta')partial=true;
      if(event.type==='result')result={subtype:event.subtype,is_error:event.is_error,result:event.result};
    }
    if(!result||result.is_error||!String(result.result).includes('本机链路测试'))throw Error('SDK 本机夹具未返回预期完成响应：'+JSON.stringify(result||{}));
    const stopController=new AbortController();let stoppedAfterPartial=false,stopError='',stoppedSessionId='';
    const stopTimer=setTimeout(()=>stopController.abort(),15000);
    session=query({prompt:'AVERIS_STOP_FIXTURE 本轮仅检查停止，不生成研究数据。',options:{...common,abortController:stopController}});
    try {
      for await(const event of session){
        if(event.session_id)stoppedSessionId=event.session_id;
        if(event.type==='stream_event'&&event.event?.type==='content_block_delta'){stoppedAfterPartial=true;stopController.abort();}
      }
    }catch(e){stopError=e.name||'abort';}finally{clearTimeout(stopTimer);session.close?.();}
    if(!stoppedAfterPartial||!stopController.signal.aborted||!stoppedSessionId)throw Error('SDK 停止测试未取得分段响应、停止状态或原会话 ID');
    let recovery,recoveredSessionId='';
    session=query({prompt:'停止后的原会话继续技术测试，请只回复已收到。',options:{...common,resume:stoppedSessionId,abortController:controller}});
    for await(const event of session){
      if(event.session_id)recoveredSessionId=event.session_id;
      if(event.type==='result')recovery={subtype:event.subtype,is_error:event.is_error,result:event.result};
    }
    if(!recovery||recovery.is_error||!String(recovery.result).includes('本机链路测试')||recoveredSessionId!==stoppedSessionId)throw Error('停止后原会话恢复未成功');
    console.log(JSON.stringify({success:true,localOnly:true,partial,result,stop:{stoppedAfterPartial,aborted:stopController.signal.aborted,errorType:stopError},sameSessionResumed:true,recovery},null,2));
  } finally {clearTimeout(timer);session?.close?.();await new Promise(resolve=>setTimeout(resolve,500));fs.rmSync(root,{recursive:true,force:true,maxRetries:20,retryDelay:100});}
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
