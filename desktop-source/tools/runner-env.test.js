'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const source=fs.readFileSync(path.resolve(__dirname,'../vendor/kernel-src/src/services/task/runner.js'),'utf8');
test('SDK Anthropic base does not duplicate v1 and uses the exact per-run model snapshot',()=>{
  const c={path,app:{getPath:()=>'/fixture'},toShortPath:x=>x,fs:{existsSync:()=>true},process:{env:{ANTHROPIC_API_KEY:'old',CLAUDE_CODE_SUBAGENT_MODEL:'old',PATH:'fixture'}},URL};
  vm.createContext(c);vm.runInContext(source.slice(source.indexOf('function buildAgentEnv('),source.indexOf('module.exports = { createRunner')),c);
  for(const base of ['http://127.0.0.1:9336/v1','http://127.0.0.1:9336/v1/','http://127.0.0.1:9336']) {
    const r=c.buildAgentEnv({baseURL:base,apiKey:'fixture-key',model:'fixture-model'},null,null,'fixture',false,'high');
    assert.equal(r.ANTHROPIC_BASE_URL,'http://127.0.0.1:9336');assert.equal(r.ANTHROPIC_API_KEY,'fixture-key');assert.equal(r.CLAUDE_CODE_SUBAGENT_MODEL,'fixture-model');assert.match(r.NO_PROXY,/127\.0\.0\.1/);
  }
});
test('read-only discussions restrict tools and leave solver files unchanged through completion',async t=>{
  const base=fs.mkdtempSync(path.join(process.env.AVERIS_TEST_SCRATCH||require('node:os').tmpdir(),'discussion-'));
  t.after(()=>fs.rmSync(base,{recursive:true,force:true}));
  const kernel=path.resolve(__dirname,'../vendor/kernel-src');
  const project=path.join(base,'project');
  fs.mkdirSync(project);
  const Module=require('node:module'),original=Module._load;
  let initialized=false,run,tools;
  const events=[];
  const services={
    electron:{app:{getPath:()=>base,isPackaged:false},ipcMain:{}},
    '../../env/python':{getPythonEnvDir:()=>null,ensure:()=>{initialized=true;}},
    '../../env/latex':{getStatus:()=>({installed:false})},
    '../../core/database':{getSetting:()=>0},
    '../../core/logger':{log(){},warn(){}},
    '../proxy':{disableServerProxyMode(){}},
    '../modeling-v3/provider-billing':{recordSnapshot:async()=>{}},
  };
  try {
    Module._load=function(name,...args){return services[name]||original.call(this,name,...args);};
    const rules=require(path.join(kernel,'src/services/rules-library')).createRulesLibrary(base,{officialRoot:path.join(kernel,'rules-library')});
    assert.ok(rules.assembleWorkspace(project,{paperFormat:'高教社杯'}).ok);
    run=require(path.join(kernel,'src/services/task/runner')).createRunner({
      config:require(path.join(kernel,'src/core/config')),getAbortController:()=>new AbortController(),
      isRunning:()=>true,setTaskState(){},getMainWindow:()=>({isDestroyed:()=>false,webContents:{send:(_,event)=>events.push(event)}}),
    });
  } finally { Module._load=original; }
  const snapshot=()=>fs.readdirSync(project,{recursive:true}).sort().map(rel=>{
    const file=path.join(project,rel);
    return [rel,fs.statSync(file).isFile()?require('node:crypto').createHash('sha256').update(fs.readFileSync(file)).digest('hex'):null];
  });
  const before=snapshot();
  async function* query({options}) {
    tools=options.tools;
    yield {type:'result',subtype:'success',result:'ok',is_error:false,usage:{input_tokens:3,output_tokens:2},num_turns:1};
  }
  await run({query,apiConfig:{apiKey:'fixture',model:'B',baseURL:'https://fixture.invalid',discussionMode:true},
    workDir:project,effectiveWorkDir:project,prompt:'discuss',taskLogId:'test',hasProject:true});
  assert.deepEqual(tools,['Read','Glob','Grep']);
  assert.equal(initialized,false);
  assert.ok(events.some(e=>e.type==='state'&&e.payload.message?.includes('讨论结束')));
  assert.ok(!events.some(e=>e.payload.content?.includes('市调交接')));
  assert.equal(events.filter(e=>e.type==='state').at(-1).payload.completionStatus,'DISCUSSION_COMPLETE');
  assert.deepEqual(snapshot(),before);
});
