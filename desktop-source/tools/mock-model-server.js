'use strict';
// Local protocol fixture only. It never generates research data or contacts a provider.
const http=require('node:http');
const port=Number(process.env.AVERIS_MOCK_PORT||9336);
let calls=0;
const server=http.createServer((req,res)=>{
  if(req.url==='/health'){res.setHeader('content-type','application/json');res.end(JSON.stringify({fixture:true,calls}));return;}
  if(/\/models/.test(req.url)){res.setHeader('content-type','application/json');res.end(JSON.stringify({data:[{id:'averis-local-fixture',object:'model',owned_by:'local-test'}]}));return;}
  if(/\/count_tokens/.test(req.url)){res.setHeader('content-type','application/json');res.end('{"input_tokens":40}');return;}
  if(!/^\/v1\/messages(?:\?|$)/.test(req.url)){res.writeHead(404);res.end('{"error":{"message":"fixture only supports /v1/messages"}}');return;}
  let data='';req.on('data',b=>{data+=b;if(data.length>8*1024*1024)req.destroy();});
  req.on('end',()=>{
    calls++;let body;try{body=JSON.parse(data);}catch{res.writeHead(400);res.end('{}');return;}
    console.log(JSON.stringify({call:calls,path:req.url,model:body.model,stream:body.stream,toolCount:body.tools?.length||0}));
    if(!body.stream){res.setHeader('content-type','application/json');res.end(JSON.stringify({id:'msg_fixture',type:'message',role:'assistant',model:body.model,content:[{type:'text',text:'技术回归测试响应，不是研究结论。'}],stop_reason:'end_turn',usage:{input_tokens:40,output_tokens:12}}));return;}
    res.writeHead(200,{'content-type':'text/event-stream','cache-control':'no-cache'});
    const event=(type,value)=>res.write('event: '+type+'\ndata: '+JSON.stringify({type,...value})+'\n\n');
    event('message_start',{message:{id:'msg_fixture_'+calls,type:'message',role:'assistant',model:body.model,content:[],stop_reason:null,usage:{input_tokens:40,output_tokens:0}}});
    event('content_block_start',{index:0,content_block:{type:'text',text:''}});
    event('content_block_delta',{index:0,delta:{type:'text_delta',text:'本机链路测试已收到请求。未生成调查数据，未修改团队材料。'}});
    const lastUser=(body.messages||[]).filter(message=>message.role==='user').at(-1)?.content;
    const latestText=typeof lastUser==='string'?lastUser:(Array.isArray(lastUser)?lastUser.map(part=>part.text||'').join('\n'):'');
    if(process.env.AVERIS_FIXTURE_HOLD!=='0'&&latestText.includes('AVERIS_STOP_FIXTURE')){const heartbeat=setInterval(()=>res.write(': ping\n\n'),1000);res.on('close',()=>clearInterval(heartbeat));return;}
    setTimeout(()=>{event('content_block_stop',{index:0});event('message_delta',{delta:{stop_reason:'end_turn',stop_sequence:null},usage:{output_tokens:18}});event('message_stop',{});res.end();},500);
  });
});
server.listen(port,'127.0.0.1',()=>console.log('Averis local fixture: http://127.0.0.1:'+port+'/v1'));
process.on('SIGTERM',()=>{server.closeAllConnections();server.close();});
