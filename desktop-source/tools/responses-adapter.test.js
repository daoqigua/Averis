'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {toResponses,toChat,createStream}=require('../vendor/kernel-src/src/services/responses-adapter');

test('chat tools and tool outputs translate without losing call identities',()=>{
  const body=toResponses({model:'m',stream:false,max_tokens:1,messages:[
    {role:'system',content:'instructions'},
    {role:'user',content:[{type:'text',text:'read'},{type:'image_url',image_url:{url:'data:image/png;base64,AAA'}}]},
    {role:'assistant',content:null,tool_calls:[{id:'c1',function:{name:'Read',arguments:'{"path":"a"}'}}]},
    {role:'tool',tool_call_id:'c1',content:'bytes'}],tools:[{type:'function',function:{name:'Read',parameters:{type:'object'}}}]});
  assert.equal(body.input[0].role,'developer');assert.equal(body.input[1].content[1].type,'input_image');
  assert.equal(body.input[2].call_id,'c1');assert.equal(body.input[3].call_id,'c1');
  assert.equal(body.tools[0].name,'Read');assert.equal(body.max_output_tokens,16);assert.equal(body.store,false);
});
test('completed and truncated results keep stop reason and usage distinct',()=>{
  const result=toChat({id:'r',status:'completed',model:'m',output:[{type:'function_call',name:'Read',call_id:'c',arguments:'{}'}],usage:{input_tokens:20,output_tokens:4,input_tokens_details:{cached_tokens:8}}});
  assert.equal(result.choices[0].finish_reason,'tool_calls');assert.equal(result.choices[0].message.tool_calls[0].id,'c');
  assert.equal(result.usage.prompt_tokens_details.cached_tokens,8);
  assert.equal(toChat({status:'incomplete',output:[]}).choices[0].finish_reason,'length');
  assert.throws(()=>toChat({status:'failed',error:{message:'bad'}}),/bad/);
});
test('streaming text and tool argument deltas preserve ordering and final evidence',()=>{
  const stream=createStream('m');
  stream.feed({type:'response.created',response:{id:'r'}});
  assert.equal(stream.feed({type:'response.output_text.delta',delta:'hello'})[0].choices[0].delta.content,'hello');
  const tool=stream.feed({type:'response.output_item.added',output_index:2,item:{type:'function_call',call_id:'c',name:'Read'}});
  assert.equal(tool[0].choices[0].delta.tool_calls[0].id,'c');
  const args=stream.feed({type:'response.function_call_arguments.delta',output_index:2,delta:'{}'});
  assert.equal(args[0].choices[0].delta.tool_calls[0].function.arguments,'{}');
  const final=stream.feed({type:'response.completed',response:{usage:{input_tokens:12,output_tokens:3}}});
  assert.equal(final[0].choices[0].finish_reason,'tool_calls');assert.equal(stream.finished,true);
  assert.equal(stream.feed({type:'response.completed'}).length,0);
});
test('missing final event and upstream errors never count as completion',()=>{
  const stream=createStream('m');stream.feed({type:'response.output_text.delta',delta:'partial'});
  assert.equal(stream.finished,false);assert.throws(()=>stream.feed({type:'response.failed',response:{error:{message:'failure'}}}),/failure/);
});
test('truncated function arguments are never marked executable in either response mode',()=>{
  assert.throws(()=>toChat({status:'incomplete',output:[{type:'function_call',name:'Read',call_id:'c',arguments:'{"path":'}]}),/截断/);
  const stream=createStream('m');stream.feed({type:'response.output_item.added',output_index:0,item:{type:'function_call',call_id:'c',name:'Read'}});
  stream.feed({type:'response.function_call_arguments.delta',output_index:0,delta:'{"path":'});
  assert.throws(()=>stream.feed({type:'response.incomplete',response:{}}),/截断/);assert.equal(stream.finished,false);
});
