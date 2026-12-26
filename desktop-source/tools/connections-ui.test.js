'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const source=fs.readFileSync(require('node:path').join(__dirname,'../app.js'),'utf8');
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function setup() {
  const calls=[],nodes={};
  for(const [selector,value] of Object.entries({'#setApiProvider':'custom','#setApiBase':'https://example.com/v1','#setApiKey':'fixture-value','#setApiModel':'model-a','#setApiFormat':'anthropic','#setTemplate':'正大杯'}))nodes[selector]={value};
  const values=new Map(),previous={apiBase:'https://previous.example/v1',apiModel:'old',hasKey:true,useStoredConnection:true};
  const c={Promise,window:{AVERIS_API_CONFIG:previous,electronAPI:{averisWorkbench:(action,payload)=>new Promise(resolve=>calls.push({action,payload,resolve}))}},
    $:s=>nodes[s],API_KEY:'connection',localStorage:{setItem:(k,v)=>values.set(k,v)},renderApiStatus(){},renderApiChip(){},updateCatalogBadge(){},toast(){}};
  vm.createContext(c);vm.runInContext(source.slice(source.indexOf('  var apiSaveEpoch='),source.indexOf("  $('#setApiProvider').addEventListener('change'")),c);
  return {c,nodes,calls,values,previous};
}
test('rapid connection edits serialize and an older reply cannot replace the newest config',async()=>{
  const h=setup();h.c.syncApiConfig();h.nodes['#setApiModel'].value='model-b';h.c.syncApiConfig();await tick();
  assert.equal(h.calls.length,1);
  h.calls[0].resolve({success:true,connection:{apiModel:'model-a',hasKey:true,useStoredConnection:true}});await tick();
  assert.equal(h.c.window.AVERIS_API_CONFIG,h.previous);assert.equal(h.calls.length,2);
  h.calls[1].resolve({success:true,connection:{apiModel:'model-b',hasKey:true,useStoredConnection:true}});
  assert.equal(await h.c.window.AVERIS_CONNECTION_READY,true);
  assert.equal(h.c.window.AVERIS_API_CONFIG.apiModel,'model-b');assert.equal(h.nodes['#setApiKey'].value,'');
  assert.ok(!h.values.get('connection').includes('fixture-value'));
});
test('the classic settings controls clear revealed credentials before syncing a new origin',()=>{
  const {c,nodes}=setup(),listeners={};
  c.URL=URL;
  nodes['#btnRevealKey']={setAttribute(){},textContent:'隐藏'};
  nodes['#setApiKey'].type='text';
  for(const [name,node] of Object.entries(nodes)){
    node.addEventListener=(event,fn)=>{listeners[name+event]=fn;};
  }
  vm.runInContext(source.slice(source.indexOf("  $('#setApiProvider').addEventListener('change'"),source.indexOf('  var providerGridEl =')),c);
  const base=nodes['#setApiBase'];
  base.value='https://example.com/other';
  listeners['#setApiBaseinput']();
  assert.equal(nodes['#setApiKey'].value,'fixture-value');
  base.value='https://other.example/v1';
  listeners['#setApiBaseinput']();
  assert.equal(nodes['#setApiKey'].value,'');
  assert.equal(nodes['#setApiKey'].type,'password');
  assert.equal(nodes['#btnRevealKey'].textContent,'显示');
});
test('a rejected save does not claim success or overwrite the last usable connection',async()=>{
  const h=setup();h.c.syncApiConfig();await tick();h.calls[0].resolve({success:false,error:'fixture failure'});
  assert.equal(await h.c.window.AVERIS_CONNECTION_READY,false);assert.equal(h.c.window.AVERIS_API_CONFIG,h.previous);
  assert.equal(h.values.size,0);assert.match(h.c.window.AVERIS_CONNECTION_ERROR,/fixture failure/);
});

function solveConfigFixture(saved={}) {
  const values=new Map([['averis.solve.config',JSON.stringify(saved)]]),calls={fill:0,render:0,sync:0,templates:[]};
  const nodes={
    '#setTemplate':{value:'高教社杯',options:[{value:'高教社杯'},{value:'正大杯'}]},
    '#setModel':{value:'connected-model',options:[{value:'connected-model'}]},
    '#setApiModel':{value:'connected-model',options:[{value:'connected-model'}]}
  };
  const selected={real:true,lang:'中文'};
  const c={
    window:{AVERIS_API_CONFIG:{apiModel:'connected-model'}},
    PROVIDERS:[{id:'fixture',name:'Fixture',base:'https://fixture/v1',format:'openai',def:'fixture-model',models:[{id:'fixture-model',d:'safe catalog'}]}],
    localStorage:{getItem:key=>values.get(key)||null,setItem:(key,value)=>values.set(key,value)},
    $:selector=>nodes[selector],
    fillCfgControls(){calls.fill++;},renderCfgStrip(){calls.render++;},
    syncApiConfig(){calls.sync++;},applyTemplateLive:name=>calls.templates.push(name),
    ensureOption(node,value){if(!node.options.some(option=>option.value===value))node.options.push({value});},
    selectedSession:()=>selected,sessions:[],busy:()=>false,live:false,
    setChatStatus(){},updateChatJump(){},activateSession(){},switchView(){},send(){},openBrowserPaper(){}
  };
  vm.createContext(c);
  vm.runInContext(source.slice(source.indexOf("  var CFG_KEY ="),source.indexOf('  function baseName(')),c);
  vm.runInContext(source.slice(source.indexOf('  window.AverisApp = {'),source.lastIndexOf('\n})();')),c);
  return {app:c.window.AverisApp,values,nodes,calls,selected};
}

test('unified workbench reads legacy solve defaults and an independent template list',()=>{
  const h=solveConfigFixture({template:'正大杯',lang:'English',team:'2026',envCheck:false,autoOpen:true,outDir:'D:/papers'});
  assert.equal(h.app.config().template,'正大杯');
  assert.equal(h.app.config().lang,'English');
  assert.equal(h.app.config().envCheck,false);
  assert.equal(h.app.config().autoOpen,true);
  assert.equal(h.app.config().outDir,'D:/papers');
  const templates=h.app.solveTemplates();
  assert.deepEqual(Array.from(templates),['自动识别','高教社杯','正大杯']);
  templates.push('external edit');
  assert.equal(h.app.solveTemplates().includes('external edit'),false);
});

test('model provider metadata is exposed without mutable references or connection secrets',()=>{
  const h=solveConfigFixture();
  const providers=h.app.modelProviders();
  assert.equal(JSON.stringify(providers),JSON.stringify([{id:'fixture',name:'Fixture',base:'https://fixture/v1',format:'openai',def:'fixture-model',models:[{id:'fixture-model',d:'safe catalog'}]}]));
  providers[0].name='changed';providers[0].models[0].id='changed';
  assert.equal(h.app.modelProviders()[0].name,'Fixture');
  assert.equal(h.app.modelProviders()[0].models[0].id,'fixture-model');
  assert.equal('apiKey' in providers[0],false);
});

test('unified solve configuration persists supported choices and synchronizes the existing controls',()=>{
  const h=solveConfigFixture({outDir:'D:/active-output'}),cfg=h.app.config();
  const result=h.app.applySolveConfig({template:'正大杯',group:'研究生组',lang:'English',team:' 202612 ',model:'new-model',envCheck:false,autoOpen:true,outDir:'D:/unapplied-output',unknown:'ignored'});
  assert.equal(h.app.config(),cfg,'existing callers retain the live configuration object');
  assert.equal(result.template,'正大杯');
  assert.equal(result.group,'研究生组');
  assert.equal(result.lang,'English');
  assert.equal(result.team,'202612');
  assert.equal(result.model,'new-model');
  assert.equal(result.envCheck,false);
  assert.equal(result.autoOpen,true);
  assert.equal(result.outDir,'D:/active-output');
  assert.equal(result.unknown,undefined);
  assert.equal(h.nodes['#setTemplate'].value,'正大杯');
  assert.equal(h.nodes['#setModel'].value,'new-model');
  assert.equal(h.nodes['#setApiModel'].value,'new-model');
  assert.equal(h.calls.sync,1);
  assert.deepEqual(h.calls.templates,['正大杯']);
  assert.deepEqual(JSON.parse(h.values.get('averis.solve.config')),JSON.parse(JSON.stringify(result)));
  result.team='external edit';
  assert.equal(h.app.config().team,'202612');
});

test('partial project preferences preserve solve defaults and reject invalid stored fields',()=>{
  const h=solveConfigFixture({template:'正大杯',lang:'English',group:'研究生组',team:'old',model:'connected-model',envCheck:false});
  const globalBefore=h.values.get('averis.solve.config');
  h.app.applyProjectPreferences({team:'  new-team  ',template:'高教社杯',model:'other-model'});
  assert.equal(h.app.config().team,'new-team');
  assert.equal(h.app.config().lang,'English');
  assert.equal(h.app.config().group,'研究生组');
  assert.equal(h.app.config().template,'正大杯');
  assert.equal(h.app.config().model,'connected-model');
  assert.equal(h.app.config().envCheck,false);
  h.app.applyProjectPreferences({lang:'unknown',group:null,team:42});
  h.app.applyProjectPreferences(null);
  assert.equal(h.app.config().lang,'English');
  assert.equal(h.app.config().group,'研究生组');
  assert.equal(h.app.config().team,'new-team');
  assert.equal(h.values.get('averis.solve.config'),globalBefore,'project preferences do not overwrite global solve defaults');
  assert.equal(h.calls.sync,0,'project preferences do not save a different connection');
});
