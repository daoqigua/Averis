'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {createStore}=require('../vendor/kernel-src/src/services/workbench-service');
const state=require('../ui/state');
function harness(t) {
  const base=fs.mkdtempSync(path.join(process.env.AVERIS_TEST_SCRATCH||require('node:os').tmpdir(),'averis-workbench-'));
  t.after(()=>fs.rmSync(base,{recursive:true,force:true}));
  const project=path.join(base,'project');fs.mkdirSync(project);fs.mkdirSync(path.join(project,'数据'));
  fs.writeFileSync(path.join(project,'数据/a.csv'),'a,b\n1,2');
  const options={projectAllowed:p=>p===project,safeStorage:{isEncryptionAvailable:()=>true,encryptString:s=>Buffer.from('protected:'+s),decryptString:b=>b.toString().slice(10)}};
  const store=createStore(path.join(base,'store'),options);
  return {base,project,options,store,dispatch:store.dispatch};
}
test('a truncated project scan still verifies this submission’s requested attachments on disk',t=>{
  const h=harness(t);
  for(let i=0;i<800;i++)fs.writeFileSync(path.join(h.project,'a'+i+'.txt'),'x');
  const result=h.dispatch('projectRead',{path:h.project,expectedFiles:[{kind:'data',name:'a.csv'},{kind:'data',name:'missing.csv'}]});
  assert.equal(result.truncated,true);
  assert.equal(result.files.find(file=>file.relative==='数据/a.csv')?.size,7);
  assert.equal(result.files.some(file=>file.name==='missing.csv'),false);
  assert.throws(()=>h.dispatch('projectRead',{path:h.project,expectedFiles:[{kind:'data',name:'../a1.txt'}]}),/附件/);
});
test('the attachment service requires confirmation and only replaces an empty original',t=>{
  const h=harness(t),source=path.join(h.base,'a.csv'),dest=path.join(h.project,'数据/a.csv');
  const {ingest}=require('../task-attachments');
  const store=createStore(path.join(h.base,'store'),{...h.options,attach:ingest});
  const attach=replaceEmpty=>store.dispatch('projectAttach',{path:h.project,files:[{path:source,kind:'data',replaceEmpty}]});
  fs.writeFileSync(source,'new');
  assert.throws(()=>attach(true),/冲突/);
  fs.writeFileSync(dest,'');
  assert.throws(()=>attach(false),/确认/);
  assert.equal(fs.statSync(dest).size,0);
  assert.equal(attach(true).created,1);
  assert.equal(fs.readFileSync(dest,'utf8'),'new');
});
test('attachment-only send and project identities are deterministic',()=>{
  assert.equal(state.canSend('',{problem:[{}]}),true);assert.equal(state.canSend(' ',{}),false);
  assert.equal(state.key('D:\\A\\B\\'),state.key('d:/a/b'));
  assert.equal(state.status({completionStatus:'TEAM_REVIEW_PENDING'}).label,'待队员确认');
  assert.equal(state.acceptEvent({runId:'a',sequence:3},{runId:'b',sequence:4}),false);
  assert.equal(state.acceptEvent({runId:'a',sequence:3},{runId:'a',sequence:2}),false);
  assert.deepEqual(state.removeImported({problem:[],data:[{name:'a',path:'a'},{name:'newer',path:'b'}]},[{name:'a',path:'a',kind:'data'}]).data,[{name:'newer',path:'b'}]);
});
test('drafts survive reload without cross-project leakage and reject malformed attachments',t=>{
  const h=harness(t);
  h.dispatch('draftSave',{key:'a',text:'草稿甲',uploads:{problem:[{name:'a.csv',path:'D:/a.csv'}]}});
  const again=createStore(path.join(h.base,'store'),h.options);
  assert.equal(again.dispatch('draftLoad',{key:'a'}).draft.text,'草稿甲');
  assert.equal(again.dispatch('draftLoad',{key:'b'}).draft,null);
  assert.throws(()=>h.dispatch('draftSave',{key:'x',text:'x',uploads:{data:[{name:'bad'}]}}),/附件/);
});
test('credentials are encrypted, public config omits key and cross-origin changes require a new key',t=>{
  const h=harness(t),secret='test-key-do-not-log';
  const r=h.dispatch('connectionSave',{apiBase:'https://example.com/v1',apiKey:secret,apiModel:'m',apiFormat:'openai'});
  assert.equal(r.connection.apiKey,undefined);assert.equal(r.connection.hasKey,true);
  assert.equal(h.store.connectionPrivate().apiKey,secret);
  assert.throws(()=>h.store.connectionPrivate({base:'https://another.example/v1'}),/端点/);
  assert.throws(()=>h.store.connectionPrivate({connectionRevision:'old'}),/连接配置/);
  assert.equal(h.store.connectionPrivate({base:'https://example.com/other',connectionRevision:r.connection.connectionRevision}).apiKey,secret);
  assert.ok(!fs.readFileSync(path.join(h.base,'store/connection.json'),'utf8').includes(secret));
  assert.throws(()=>h.dispatch('connectionSave',{apiBase:'https://another.example/v1',apiModel:'m'}),/旧密钥/);
  assert.throws(()=>h.dispatch('connectionSave',{apiBase:'http://example.com/v1',apiModel:'m'}),/HTTPS/);
  assert.equal(h.dispatch('connectionSave',{apiBase:'https://example.com/v1',apiModel:'m2'}).connection.apiModel,'m2');
});
test('unavailable credential storage fails without writing secrets',t=>{
  const h=harness(t),s=createStore(path.join(h.base,'locked'),{...h.options,safeStorage:{isEncryptionAvailable:()=>false}});
  assert.throws(()=>s.dispatch('connectionSave',{apiKey:'x'}),/安全存储/);
  assert.equal(fs.existsSync(path.join(h.base,'locked/connection.json')),false);
});
test('stage approval is explicit, sequential and invalidates downstream evidence after edits',t=>{
  const h=harness(t),p={path:h.project,files:['数据/a.csv']};
  assert.throws(()=>h.dispatch('confirmStage',{...p,stage:'analysis'}),/顺序/);
  assert.equal(h.dispatch('confirmStage',{...p,stage:'scope'}).approvals[0].valid,true);
  h.dispatch('confirmStage',{...p,stage:'design'});
  fs.writeFileSync(path.join(h.project,'数据/a.csv'),'a,b\n3,4');
  const r=h.dispatch('projectRead',p);assert.ok(r.approvals.every(x=>!x.valid));
  assert.equal(h.dispatch('confirmStage',{...p,stage:'scope'}).approvals.length,1);
  assert.throws(()=>h.dispatch('projectRead',{path:h.base}),/允许范围/);
  assert.throws(()=>h.dispatch('confirmStage',{path:h.project,stage:'design',files:['../other']}),/路径/);
});
test('run sequence increases, restart reports interruption and late old events cannot change newer runs',t=>{
  const h=harness(t),first=h.store.beginRun(h.project,'m','work');
  const a=h.store.runEvent(h.project,first,'agent-block',{}),b=h.store.runEvent(h.project,first,'agent-block',{});
  assert.equal(b.sequence,a.sequence+1);
  const again=createStore(path.join(h.base,'store'),h.options);
  assert.equal(again.dispatch('projectRead',{path:h.project}).run.status,'interrupted');
  const second=h.store.beginRun(h.project,'m2','work');
  assert.equal(h.store.runEvent(h.project,first,'done',{}),null);
  h.store.runEvent(h.project,second,'error',{});h.store.runEvent(h.project,second,'done',{});
  assert.equal(h.dispatch('projectRead',{path:h.project}).run.status,'failed');
});
test('library index persists, invalid imports preserve it, arbitrary image paths are refused',t=>{
  const h=harness(t),catalog={format:'averis.chart-index/v1',items:[{id:'a',kind:'data',title:'test'}]};
  h.dispatch('librarySave',{catalog});assert.equal(h.dispatch('libraryLoad').catalog.items.length,1);
  assert.throws(()=>h.dispatch('librarySave',{catalog:{items:[]}}),/无效/);
  assert.throws(()=>h.dispatch('librarySave',{catalog:{format:'averis.chart-index/v1',items:[{kind:'executable',title:'bad'}]}}),/无效/);
  assert.equal(h.dispatch('libraryLoad').catalog.items.length,1);
  assert.throws(()=>h.dispatch('libraryImage',{relative:'../connection.json'}),/路径/);
});
test('explicit project creation and local attachment import require idle state but never call a model',t=>{
  const h=harness(t);let running=false,created=0,attached=0;
  const s=createStore(path.join(h.base,'local'),{...h.options,running:()=>running,
    createProject:()=>{created++;return {success:true,workDir:h.project};},
    attach:(base,files,kinds)=>{assert.equal(base,h.project);assert.equal(kinds[files[0]],'data');attached++;return {created:1};}});
  const r=s.dispatch('projectCreate',{title:'团队项目',template:'正大杯'});
  assert.equal(r.path,h.project);assert.equal(s.projectSummary(h.project).title,'团队项目');
  s.dispatch('projectAttach',{path:h.project,files:[{path:'D:/fixture.csv',kind:'data'}]});
  assert.equal(created,1);assert.equal(attached,1);
  running=true;assert.throws(()=>s.dispatch('projectAttach',{path:h.project,files:[]}),/收尾/);
});
test('math project creation forwards its paper template separately from the work type',t=>{
  const h=harness(t);let received=null;
  const workspace=path.join(h.base,'math-project');fs.mkdirSync(workspace);
  const s=createStore(path.join(h.base,'math-store'),{...h.options,projectAllowed:p=>p===workspace,
    createProject:opts=>{received=opts;return {success:true,workDir:workspace};}});
  const result=s.dispatch('projectCreate',{title:'数学建模项目',template:'高教社杯',paperTemplate:'数维杯秋季赛'});
  assert.equal(result.success,true);
  assert.equal(received.template,'高教社杯');
  assert.equal(received.paperFormat,'数维杯秋季赛');
});
test('legacy custom math template is normalized to a math work type',t=>{
  const h=harness(t);let received=null;
  const workspace=path.join(h.base,'legacy-math-project');fs.mkdirSync(workspace);
  const s=createStore(path.join(h.base,'legacy-math-store'),{...h.options,projectAllowed:p=>p===workspace,
    createProject:opts=>{received=opts;return {success:true,workDir:workspace};}});
  const result=s.dispatch('projectCreate',{title:'旧模板项目',template:'美赛'});
  assert.equal(result.success,true);
  assert.equal(received.template,'高教社杯');
  assert.equal(received.paperFormat,'美赛');
});
test('review context reflects content hashes rather than obsolete confirmations',t=>{
  const h=harness(t);
  h.dispatch('confirmStage',{path:h.project,stage:'scope',files:['数据/a.csv']});
  assert.match(h.store.reviewContext(h.project),/nextUnconfirmedStage":"design/);
  fs.writeFileSync(path.join(h.project,'数据/a.csv'),'changed');
  assert.match(h.store.reviewContext(h.project),/nextUnconfirmedStage":"scope/);
});
test('untouched template scaffolding cannot be approved as team evidence',t=>{
  const h=harness(t),sha256=require('node:crypto').createHash('sha256').update(fs.readFileSync(path.join(h.project,'数据/a.csv'))).digest('hex');
  const s=createStore(path.join(h.base,'scaffold'),{...h.options,templateDigests:{'数据/a.csv':sha256}});
  assert.equal(s.dispatch('projectRead',{path:h.project}).files[0].scaffold,true);
  assert.throws(()=>s.dispatch('confirmStage',{path:h.project,stage:'scope',files:['数据/a.csv']}),/模板占位/);
  fs.writeFileSync(path.join(h.project,'数据/a.csv'),'team materials');
  assert.equal(s.dispatch('confirmStage',{path:h.project,stage:'scope',files:['数据/a.csv']}).approvals[0].valid,true);
});
test('full project backup preserves raw inputs and chat but excludes connection secrets',async t=>{
  const h=harness(t),out=path.join(h.base,'output');fs.mkdirSync(out);
  fs.writeFileSync(path.join(h.project,'.averis-chat.json'),'{"messages":[]}');
  fs.writeFileSync(path.join(h.project,'团队记录.md'),'材料说明');
  fs.writeFileSync(path.join(h.project,'.env'),'SECRET=not-exported');
  fs.mkdirSync(path.join(h.project,'.parse-resources'));fs.writeFileSync(path.join(h.project,'.parse-resources/rules.md'),'frozen rules');
  const s=createStore(path.join(h.base,'export-store'),{...h.options,dialog:{showOpenDialog:async()=>({filePaths:[out]})}});
  const r=await s.dispatch('projectBackup',{path:h.project});
  assert.equal(r.success,true);assert.ok(fs.statSync(r.path).size>0);
  const bytes=fs.readFileSync(r.path).toString('utf8');
  assert.match(bytes,/a\.csv/);assert.match(bytes,/\.averis-chat\.json/);assert.match(bytes,/\.parse-resources\/rules\.md/);assert.ok(!bytes.includes('.env'));
});
