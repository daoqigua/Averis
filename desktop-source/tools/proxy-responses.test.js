'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),http=require('node:http'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {createRequire}=require('node:module');
const sourceFile=path.resolve(__dirname,'../vendor/kernel-src/src/services/proxy.js');
async function setup(t) {
  const requests=[];
  const upstream=http.createServer((req,res)=>{
    let text='';req.on('data',b=>text+=b);req.on('end',()=>{
      const body=JSON.parse(text);requests.push({url:req.url,body});
      const result={id:'response_fixture',status:'completed',model:'fixture',output:[{type:'message',content:[{type:'output_text',text:'本机协议测试'}]}],usage:{input_tokens:17,output_tokens:4}};
      if(!body.stream){res.setHeader('content-type','application/json');res.end(JSON.stringify(result));return;}
      res.writeHead(200,{'content-type':'text/event-stream'});
      const event=value=>res.write('data: '+JSON.stringify(value)+'\n\n');
      event({type:'response.created',response:{id:result.id}});
      res.write('data:\n\n');
      event({type:'response.output_text.delta',delta:'本机协议测试'});
      if(!JSON.stringify(body).includes('TRUNCATED_FIXTURE'))event({type:'response.completed',response:result});
      res.end();
    });
  });
  await new Promise(resolve=>upstream.listen(0,'127.0.0.1',resolve));
  const originalRequire=createRequire(sourceFile),module={exports:{}};
  vm.runInNewContext(fs.readFileSync(sourceFile,'utf8'),{module,exports:module.exports,Buffer,URL,console:{log(){},warn(){},error(){}},require:id=>{
    if(id==='../core/config')return {ports:{proxyStart:0}};
    if(id==='../core/logger')return {log(){},warn(){}};
    if(id==='./modeling-v3/task-ledger')return {sanitizeError:x=>String(x)};
    return originalRequire(id);
  }});
  const proxy=module.exports;proxy.setTarget('http://127.0.0.1:'+upstream.address().port+'/v1','fixture-not-secret','fixture','responses');
  await proxy.start();
  t.after(async()=>{await proxy.stop();upstream.closeAllConnections();await new Promise(resolve=>upstream.close(resolve));});
  const post=async(stream,message='test')=>{
    const res=await fetch(proxy.getProxyURL()+'/v1/messages',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({model:'fixture',max_tokens:100,stream,messages:[{role:'user',content:message}]})});
    return {status:res.status,text:await res.text()};
  };
  return {requests,post};
}
test('Responses local HTTP request and response survive the real bridge conversion',async t=>{
  const h=await setup(t),response=await h.post(false);
  assert.equal(response.status,200);const body=JSON.parse(response.text);
  assert.equal(body.content[0].text,'本机协议测试');assert.equal(body.usage.input_tokens,17);
  assert.equal(h.requests[0].url,'/v1/responses');assert.equal(h.requests[0].body.store,false);
});
test('Responses SSE conversion delivers message end only after completed evidence',async t=>{
  const h=await setup(t),response=await h.post(true);
  assert.equal(response.status,200);assert.match(response.text,/本机协议测试/);assert.match(response.text,/message_stop/);assert.ok(!response.text.includes('event: error'));
  const incomplete=await h.post(true,'TRUNCATED_FIXTURE');
  assert.match(incomplete.text,/event: error/);assert.ok(!incomplete.text.includes('event: message_stop'));
});
