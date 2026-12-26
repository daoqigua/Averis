'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {once}=require('node:events');
const source=fs.readFileSync(path.join(__dirname,'mock-model-server.js'),'utf8');
async function fixture(t) {
  const c={require,process:{env:{AVERIS_MOCK_PORT:'0'},on(){}},console:{log(){}},setTimeout,setInterval,clearInterval,module:{exports:{}}};
  vm.runInNewContext(source+'\nmodule.exports=server;',c);
  const server=c.module.exports;
  if(!server.listening)await once(server,'listening');
  t.after(async()=>{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));});
  return async messages=>fetch('http://127.0.0.1:'+server.address().port+'/v1/messages',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({model:'averis-local-fixture',stream:true,messages}),signal:AbortSignal.timeout(3000)});
}
test('historical stop markers cannot hold a recovered conversation open',async t=>{
  const post=await fixture(t);
  const response=await post([{role:'user',content:'AVERIS_STOP_FIXTURE old request'},{role:'assistant',content:'partial response'},{role:'user',content:[{type:'text',text:'Resume the original session.'}]}]);
  assert.equal(response.status,200);assert.match(await response.text(),/event: message_stop/);
});
test('the latest user stop marker still holds the stream until cancellation',async t=>{
  const post=await fixture(t);
  const response=await post([{role:'user',content:[{type:'text',text:'AVERIS_STOP_FIXTURE current request'}]}]);
  const reader=response.body.getReader();
  try {
    const chunk=await reader.read();assert.equal(chunk.done,false);
    const text=Buffer.from(chunk.value).toString('utf8');
    assert.match(text,/content_block_delta/);assert.ok(!text.includes('event: message_stop'));
    await reader.cancel();
  }finally{reader.releaseLock();}
});
