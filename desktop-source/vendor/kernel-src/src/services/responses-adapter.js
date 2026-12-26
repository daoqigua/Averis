'use strict';

// Pure protocol conversion. No endpoints, credentials, or application state.
function toResponses(chat) {
  const input=[];
  for(const message of chat.messages || []) {
    if(message.role==='tool') {
      input.push({type:'function_call_output',call_id:message.tool_call_id,output:typeof message.content==='string'?message.content:JSON.stringify(message.content)});
      continue;
    }
    const role=message.role==='system'?'developer':message.role;
    const content=typeof message.content==='string'?[{type:role==='assistant'?'output_text':'input_text',text:message.content}]
      :(message.content||[]).map(part=>{
        if(part.type==='text')return {type:role==='assistant'?'output_text':'input_text',text:part.text};
        if(part.type==='image_url')return {type:'input_image',image_url:part.image_url?.url,detail:part.image_url?.detail||'auto'};
        throw Error('Responses 不支持此内容类型：'+part.type);
      });
    if(content.length)input.push({role,content});
    for(const call of message.tool_calls||[])input.push({type:'function_call',call_id:call.id,name:call.function.name,arguments:call.function.arguments});
  }
  const body={model:chat.model,input,stream:!!chat.stream,store:false};
  if(Number.isFinite(chat.max_tokens))body.max_output_tokens=Math.max(16,chat.max_tokens);
  if(chat.tools?.length)body.tools=chat.tools.map(tool=>({type:'function',...tool.function,strict:false}));
  if(chat.tool_choice)body.tool_choice=typeof chat.tool_choice==='string'?chat.tool_choice:{type:'function',name:chat.tool_choice.function.name};
  return body;
}
function usage(value) {
  if(!value)return undefined;
  return {prompt_tokens:value.input_tokens,completion_tokens:value.output_tokens,total_tokens:value.total_tokens,
    prompt_tokens_details:value.input_tokens_details};
}
function toChat(response) {
  if(response.error||['failed','cancelled'].includes(response.status))throw Error(response.error?.message||'Responses 请求未成功');
  if(!['completed','incomplete'].includes(response.status))throw Error('Responses 尚未返回完成状态');
  const calls=[],texts=[];
  for(const item of response.output||[]) {
    if(item.type==='message')for(const part of item.content||[])if(part.type==='output_text')texts.push(part.text);
    if(item.type==='function_call')calls.push({id:item.call_id,type:'function',function:{name:item.name,arguments:item.arguments||''}});
  }
  if(response.status==='incomplete'&&calls.length)throw Error('Responses 工具调用被截断，未提交工具执行');
  return {id:response.id,object:'chat.completion',created:response.created_at,model:response.model,
    choices:[{index:0,message:{role:'assistant',content:texts.join(''),...(calls.length?{tool_calls:calls}:{})},finish_reason:calls.length?'tool_calls':response.status==='incomplete'?'length':'stop'}],usage:usage(response.usage)};
}
function createStream(model) {
  const calls=new Map();let started=false,finished=false,id='responses-stream',at=Math.floor(Date.now()/1000);
  function chunk(delta,finish_reason=null,u) {return {id,object:'chat.completion.chunk',created:at,model,choices:[{index:0,delta,finish_reason}],...(u?{usage:usage(u)}:{})};}
  return {feed(event) {
    if(finished)return [];
    const out=[];
    if(!started){started=true;out.push(chunk({role:'assistant',content:''}));}
    if(event.response?.id)id=event.response.id;
    if(event.type==='error'||event.type==='response.failed')throw Error(event.error?.message||event.response?.error?.message||event.message||'Responses 流式错误');
    if(event.type==='response.output_text.delta')out.push(chunk({content:event.delta||''}));
    if(event.type==='response.output_item.added'&&event.item?.type==='function_call') {
      const index=calls.size;
      calls.set(event.output_index,{index,name:event.item.name,id:event.item.call_id});
      out.push(chunk({tool_calls:[{index,id:event.item.call_id,type:'function',function:{name:event.item.name,arguments:''}}]}));
    }
    if(event.type==='response.function_call_arguments.delta') {
      const call=calls.get(event.output_index);
      if(!call)throw Error('Responses 工具参数先于工具定义');
      out.push(chunk({tool_calls:[{index:call.index,function:{arguments:event.delta||''}}]}));
    }
    if(event.type==='response.incomplete'&&calls.size)throw Error('Responses 工具调用被截断，未提交工具执行');
    if(['response.completed','response.incomplete'].includes(event.type)) {
      finished=true;
      out.push(chunk({},calls.size?'tool_calls':event.type==='response.incomplete'?'length':'stop',event.response?.usage));
    }
    return out;
  },get finished(){return finished;}};
}
module.exports={toResponses,toChat,createStream};
