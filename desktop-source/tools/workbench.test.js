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

test('an empty data file cannot count as stage evidence, but its corrected copy can',t=>{
  const h=harness(t),params={path:h.project,stage:'scope',files:['数据/a.csv']};
  fs.writeFileSync(path.join(h.project,'数据/a.csv'),'');
  assert.throws(()=>h.dispatch('confirmStage',params),/空文件/);
  fs.writeFileSync(path.join(h.project,'数据/a.csv'),'a,b');
  assert.equal(h.dispatch('confirmStage',params).approvals[0].valid,true);
});

test('physical rename updates references, trash is reversible across restarts and undo never overwrites edits',t=>{
  const h=harness(t),file=path.join(h.project,'main.tex'),call=(action,args={})=>h.dispatch(action,{path:h.project,...args});
  fs.writeFileSync(file,'\\input{数据/a.csv}\n数据/a.csv.bak\n');
  assert.throws(()=>call('fileRename',{relative:'数据/a.csv',name:'../b.csv'}));
  const moved=call('fileRename',{relative:'数据/a.csv',name:'b.csv'});
  assert.equal(moved.relative,'数据/b.csv');
  assert.equal(fs.readFileSync(file,'utf8'),'\\input{数据/b.csv}\n数据/a.csv.bak\n');
  call('fileTrash',{relative:moved.relative});
  assert.equal(fs.existsSync(path.join(h.project,moved.relative)),false);
  const fresh=createStore(path.join(h.base,'store'),h.options);
  assert.equal(fresh.dispatch('projectRead',{path:h.project}).trash.length,1);
  fresh.dispatch('fileUndo',{path:h.project});
  assert.equal(fs.readFileSync(path.join(h.project,moved.relative),'utf8'),'a,b\n1,2');
  fresh.dispatch('fileUndo',{path:h.project});
  assert.equal(fs.readFileSync(file,'utf8'),'\\input{数据/a.csv}\n数据/a.csv.bak\n');
  call('fileRename',{relative:'数据/a.csv',name:'b.csv'});
  fs.appendFileSync(file,'Later change');
  assert.throws(()=>call('fileUndo'),/改动/);
  assert.match(fs.readFileSync(file,'utf8'),/Later change/);
});

test('restoring a complete backup verifies content and creates a second project without overwriting the original',async t=>{
  const h=harness(t),workspace=path.join(h.base,'projects');fs.mkdirSync(workspace);
  let pick=h.base;
  fs.writeFileSync(path.join(h.project,'.averis-project.json'),JSON.stringify({format:'averis.project/v1',title:'原件',template:'高教社杯'}));
  const options={...h.options,workspaceRoot:()=>workspace,projectAllowed:p=>p===h.project||path.dirname(p)===workspace,dialog:{showOpenDialog:async()=>({filePaths:[pick]})}};
  const store=createStore(path.join(h.base,'backup'),options);
  const preferences={lang:'English',group:'研究生组',team:'T2',brief:'题目正文\n\n期望成果：均值',model:'m1',initialMode:'discussion',source:'local',envCheck:false,autoOpen:true};
  store.dispatch('projectPreferences',{path:h.project,preferences:{...preferences,apiKey:'excluded',outDir:'old-path'}});
  store.dispatch('projectPreferences',{path:h.project,preferences:{lang:'English',group:'研究生组',team:'T2',brief:undefined}});
  const run=store.beginRun(h.project,'local','solve');
  for(const name of ['结果.csv','已改.csv'])fs.writeFileSync(path.join(h.project,name),'score\n42');
  store.runEvent(h.project,run,'done');
  fs.writeFileSync(path.join(h.project,'已改.csv'),'score\n100');
  const archived=await store.dispatch('projectBackup',{path:h.project});pick=archived.path;
  fs.writeFileSync(path.join(h.project,'数据/a.csv'),'Later');
  const first=await store.dispatch('projectRestore');
  for(const dir of ['题目','求解','论文'])assert.ok(fs.existsSync(path.join(first.path,dir)),dir);
  assert.equal(fs.readFileSync(path.join(first.path,'数据/a.csv'),'utf8'),'a,b\n1,2');
  assert.equal(fs.readFileSync(path.join(h.project,'数据/a.csv'),'utf8'),'Later');
  const restored=store.dispatch('projectRead',{path:first.path});
  assert.deepEqual(restored.preferences,preferences);
  assert.equal(restored.files.find(row=>row.name==='结果.csv').runId,run.runId);
  assert.equal(restored.files.find(row=>row.name==='已改.csv').runId,undefined);
  assert.notEqual((await store.dispatch('projectRestore')).path,first.path);
  fs.writeFileSync(pick,'Incomplete');
  await assert.rejects(store.dispatch('projectRestore'));
  assert.equal(fs.readdirSync(workspace).length,2);
});

test('legacy math discussion records recover while actual survey approvals remain required',t=>{
  const h=harness(t),run=h.store.beginRun(h.project,'m','discussion');
  h.store.runEvent(h.project,run,'state',{status:'stopped',completionStatus:'TEAM_REVIEW_PENDING'});
  const fresh=createStore(path.join(h.base,'store'),h.options);
  for(const template of ['高教社杯','正大杯']){
    fs.writeFileSync(path.join(h.project,'.averis-project.json'),JSON.stringify({template}));
    assert.equal(fresh.projectSummary(h.project).status,template==='正大杯'?'待队员确认':'已停止');
    assert.equal(fresh.dispatch('projectRead',{path:h.project}).run.status,template==='正大杯'?'waiting_user':'stopped');
  }
});

test('runner cleanup before delivering done must not turn a successful solve into a failure',t=>{
  const h=harness(t),run=h.store.beginRun(h.project,'m','continue');
  h.store.endRun(h.project,run,true,false);
  fs.writeFileSync(path.join(h.project,'result.csv'),'score\n42');
  h.store.runEvent(h.project,run,'done',{completionStatus:'COMPLETE'});
  const current=h.dispatch('projectRead',{path:h.project});
  assert.equal(current.run.status,'finished');
  assert.equal(current.history[0].status,'finished');
  assert.equal(current.history[0].artifacts[0].relative,'result.csv');
});

test('project helpers and files outside a registered project cannot be renamed or trashed',t=>{
  const h=harness(t),call=relative=>h.dispatch('fileTrash',{path:h.project,relative});
  const relative='求解/special.py';
  fs.mkdirSync(path.join(h.project,'求解'));
  fs.writeFileSync(path.join(h.project,relative),'print(42)');
  fs.writeFileSync(path.join(h.project,'.parse-resource-provenance.json'),JSON.stringify({entries:[{relativePath:relative}]}));
  assert.throws(()=>call(relative),/工作台管理/);
  h.options.editAllowed=()=>false;
  assert.throws(()=>call('数据/a.csv'),/项目/);
  assert.ok(fs.existsSync(path.join(h.project,'数据/a.csv')));
});

test('import rejects an invalid resource snapshot without publishing a half-restored project',async t=>{
  const h=harness(t),root=path.join(h.base,'restored');
  let pick=h.base;
  fs.writeFileSync(path.join(h.project,'.parse-resource-provenance.json'),'{}');
  const store=createStore(path.join(h.base,'backup'),{...h.options,workspaceRoot:()=>root,
    projectAllowed:p=>p===h.project||path.dirname(p)===root,dialog:{showOpenDialog:async()=>({filePaths:[pick]})}});
  pick=(await store.dispatch('projectBackup',{path:h.project})).path;
  await assert.rejects(store.dispatch('projectRestore'),/RESOURCE|快照/);
  assert.deepEqual(fs.readdirSync(root),[]);
});

test('oversized legacy history migrates, pages and survives a ZIP restore and a new run',async t=>{
  const h=harness(t),root=path.join(h.base,'restored'),dir=path.join(h.base,'store');
  fs.mkdirSync(root);
  const run=h.store.beginRun(h.project,'test','solve');h.store.runEvent(h.project,run,'done');
  const rows=Array.from({length:18},(_,n)=>({...run,attemptId:'attempt-'+n,runId:'run-'+n,
    artifacts:[{relative:'result.csv',tables:[{columns:[{label:'x'.repeat(1024*1024),mean:n}]}]}]}));
  fs.writeFileSync(path.join(dir,'history-'+run.projectId+'.json'),JSON.stringify(rows));
  let pick=h.base;
  const open=()=>createStore(dir,{...h.options,workspaceRoot:()=>root,projectAllowed:p=>p===h.project||path.dirname(p)===root,
    dialog:{showOpenDialog:async()=>({filePaths:[pick]})}});
  const store=open(),page=store.dispatch('projectRead',{path:h.project,historyLimit:10});
  assert.equal(page.history.length,10);assert.equal(page.historyCount,18);
  assert.equal(store.dispatch('projectRead',{path:h.project,historyLimit:0}).history.length,0);
  const next=store.beginRun(h.project,'test','solve');store.runEvent(h.project,next,'done');
  pick=(await open().dispatch('projectBackup',{path:h.project})).path;
  const copy=await open().dispatch('projectRestore');
  const all=open().dispatch('projectRead',{path:copy.path});
  assert.equal(all.history.length,19);
  assert.equal(all.history.at(-1).artifacts[0].tables[0].columns[0].mean,17);
  assert.equal(all.history[0].runId,next.runId);
});

test('nested chapter references follow the paper root on rename and undo',t=>{
  const h=harness(t),dir=path.join(h.project,'论文','chapters'),source=path.join(dir,'part.tex');
  fs.mkdirSync(dir,{recursive:true});
  fs.writeFileSync(path.join(dir,'target.tex'),'DETAILS');
  const before='\\input{chapters/target}\n\\include{chapters/target.tex}';
  fs.writeFileSync(source,before);
  const moved=h.dispatch('fileRename',{path:h.project,relative:'论文/chapters/target.tex',name:'changed.tex'});
  assert.equal(moved.updated,1);
  assert.equal(fs.readFileSync(source,'utf8'),before.replaceAll('target','changed'));
  h.dispatch('fileUndo',{path:h.project});
  assert.equal(fs.readFileSync(source,'utf8'),before);
});

test('all six approvals finish review and the team can reopen just the affected stages',t=>{
  const h=harness(t),act=(action,params={})=>h.dispatch(action,{path:h.project,...params});
  fs.writeFileSync(path.join(h.project,'.averis-project.json'),JSON.stringify({template:'正大杯'}));
  const stages=['scope','design','collection','analysis','report','delivery'];
  for(const stage of stages)act('confirmStage',{stage,files:['数据/a.csv']});
  const run=h.store.beginRun(h.project,'m','solve');
  h.store.runEvent(h.project,run,'state',{status:'stopped',completionStatus:'TEAM_REVIEW_PENDING'});
  const completed=act('projectRead');
  assert.equal(completed.run.status,'stopped');
  assert.equal(completed.run.completionStatus,'TEAM_REVIEW_COMPLETE');
  assert.throws(()=>act('reopenStage',{stage:'unknown'}));
  const reopened=act('reopenStage',{stage:'report'});
  assert.deepEqual(reopened.approvals.map(x=>x.stage),stages.slice(0,4));
  for(const stage of stages.slice(4))act('confirmStage',{stage,files:['数据/a.csv']});
  assert.equal(act('projectRead').approvals.length,6);
});

test('fresh survey source files are ineligible until the team adds real material',t=>{
  const h=harness(t),file='论文/研究.tex',text='标题和填写说明',target=path.join(h.project,file);
  fs.mkdirSync(path.dirname(target));fs.writeFileSync(target,text);
  const sha256=require('node:crypto').createHash('sha256').update(text).digest('hex');
  fs.writeFileSync(path.join(h.project,'.parse-resource-provenance.json'),JSON.stringify({paperFormat:'正大杯',
    entries:[{kind:'template-input',sha256}]}));
  const check=()=>h.dispatch('projectRead',{path:h.project}).files.find(f=>f.relative===file);
  const confirm=()=>h.dispatch('confirmStage',{path:h.project,stage:'scope',files:[file]});
  assert.equal(check().approvalExcluded,true);
  assert.throws(confirm,/模板/);
  fs.appendFileSync(target,'本次范围为本校一二年级学生');
  assert.ok(!check().approvalExcluded);
  assert.ok(confirm().approvals[0].valid);
  fs.writeFileSync(target,text);assert.equal(h.dispatch('projectRead',{path:h.project}).approvals[0].valid,false);
});

test('a failed oversized save leaves existing project preferences readable',t=>{
  const h=harness(t),preferences={lang:'中文',group:'本科组',team:'T1',brief:'已保存的题面'};
  const save=brief=>h.dispatch('projectPreferences',{path:h.project,preferences:{...preferences,brief}});
  save(preferences.brief);
  assert.throws(()=>save('题'.repeat(6*1024*1024)),/过大/);
  assert.deepEqual(h.dispatch('projectRead',{path:h.project}).preferences,preferences);
});

test('renaming a selected chapter and undo update the full includeonly list and body together',t=>{
  const h=harness(t),dir=path.join(h.project,'论文'),main=path.join(dir,'report.tex');
  fs.mkdirSync(dir,{recursive:true});
  fs.writeFileSync(path.join(dir,'first.tex'),'FIRST');
  const before='\\includeonly{front, first,second}\n\\include{first}\\include{second}';
  fs.writeFileSync(main,before);
  h.dispatch('fileRename',{path:h.project,relative:'论文/first.tex',name:'changed.tex'});
  assert.equal(fs.readFileSync(main,'utf8'),'\\includeonly{front, changed,second}\n\\include{changed}\\include{second}');
  h.dispatch('fileUndo',{path:h.project});
  assert.equal(fs.readFileSync(main,'utf8'),before);
});

test('chapter rename resolves bare inputs from the paper root and preserves comments and verbatim examples',t=>{
  const h=harness(t),dir=path.join(h.project,'论文'),sub=path.join(dir,'chapters'),part=path.join(sub,'part.tex');
  fs.mkdirSync(sub,{recursive:true});
  for(const root of [dir,sub])fs.writeFileSync(path.join(root,'first.tex'),'Text');
  const code='\\verb|\\input{first}| % \\include{first}\n\\begin{verbatim}\n\\input{first}\n\\end{verbatim}\n'+
    '\\verb |\\input{first}|\n\\verb X\\input{first}X\n\\begin {verbatim}\n\\input{first}\n\\end{verbatim}\n'+
    '\\begin% note\n{verbatim}\n\\input{first}\n\\end{verbatim}\n\\iffalse\\input{first}\\fi';
  const before='\\input first\n\\input{first.tex}\n'+code;
  fs.writeFileSync(part,before);
  const rename=(relative,name)=>h.dispatch('fileRename',{path:h.project,relative,name});
  assert.equal(rename('论文/chapters/first.tex','child.tex').updated,0);
  assert.equal(fs.readFileSync(part,'utf8'),before);
  rename('论文/first.tex','new name.tex');
  assert.equal(fs.readFileSync(part,'utf8'),'\\input {new name}\n\\input{new name.tex}\n'+code);
  h.dispatch('fileUndo',{path:h.project});
  assert.equal(fs.readFileSync(part,'utf8'),before);
});

test('a late stop or cleanup from the previous attempt cannot finalize a retry with the same id',t=>{
  const h=harness(t),id='retry-run-0001',start=()=>h.store.beginRun(h.project,'m','solve',id);
  const first=start();h.store.runEvent(h.project,first,'error');
  const second=start();
  assert.equal(h.store.runEvent(h.project,first,'state',{status:'stopped'}),null);
  h.store.endRun(h.project,first,false,true);
  assert.equal(h.dispatch('projectRead',{path:h.project}).run.status,'running');
  fs.writeFileSync(path.join(h.project,'result.csv'),'a,b\n1,2');
  h.store.runEvent(h.project,second,'done');
  const third=start();h.store.runEvent(h.project,third,'done');
  const fresh=createStore(path.join(h.base,'store'),h.options);
  const row=fresh.dispatch('projectRead',{path:h.project}).history.find(r=>r.attemptId===second.attemptId);
  assert.equal(row.status,'finished');
  assert.deepEqual(row.artifacts.map(a=>a.relative),['result.csv']);
});

for(const suffix of ['.tex','.TEX','.ltx','']){
  test('chapter rename leaves literal, inactive and discarded text intact for '+(suffix||'extensionless input'),t=>{
    const h=harness(t),dir=path.join(h.project,'论文'),main=path.join(dir,'report.tex');
    fs.mkdirSync(dir,{recursive:true});
    const name='first'+suffix,ref='\\input{'+name+'}';
    fs.writeFileSync(path.join(dir,name),'Original');
    const prefix='\\documentclass{article}\n\\begin{document}\n% '+ref+'\n\\verb|'+ref+'|\n\\iffalse2025'+ref+'\\fi\n';
    const tail='\n\\end{document}\n'+ref;
    fs.writeFileSync(main,prefix+ref+tail);
    h.dispatch('fileRename',{path:h.project,relative:'论文/'+name,name:'second'+suffix});
    assert.equal(fs.readFileSync(main,'utf8'),prefix+'\\input{second'+suffix+'}'+tail);
    h.dispatch('fileUndo',{path:h.project});
    assert.equal(fs.readFileSync(main,'utf8'),prefix+ref+tail);
  });
}

test('renaming a chapter keeps exact filenames distinct from the implicit tex fallback',t=>{
  const h=harness(t),dir=path.join(h.project,'论文'),main=path.join(dir,'report.tex');
  fs.mkdirSync(dir,{recursive:true});
  fs.writeFileSync(main,'\\input{first}\\input{first.tex}\\input{second}');
  for(const name of ['first','first.tex','second.tex','target'])fs.writeFileSync(path.join(dir,name),name);
  h.dispatch('fileRename',{path:h.project,relative:'论文/first.tex',name:'explicit.tex'});
  h.dispatch('fileRename',{path:h.project,relative:'论文/second.tex',name:'target.tex'});
  assert.equal(fs.readFileSync(main,'utf8'),'\\input{first}\\input{explicit.tex}\\input{target.tex}');
});

test('a new exact chapter name cannot capture an existing implicit tex reference',t=>{
  const h=harness(t),dir=path.join(h.project,'论文'),main=path.join(dir,'report.tex');
  fs.mkdirSync(dir);
  const before='\\input{first}\\input{second}\\input{./second}';
  fs.writeFileSync(main,before);
  for(const name of ['first','second.tex'])fs.writeFileSync(path.join(dir,name),name);
  h.dispatch('fileRename',{path:h.project,relative:'论文/first',name:'second'});
  assert.equal(fs.readFileSync(main,'utf8'),'\\input{second}\\input{second.tex}\\input{./second.tex}');
  h.dispatch('fileUndo',{path:h.project});
  assert.equal(fs.readFileSync(main,'utf8'),before);
});

test('selection and include follow an ltx rename without silently switching to a different chapter',t=>{
  const h=harness(t),dir=path.join(h.project,'论文'),main=path.join(dir,'report.tex');
  fs.mkdirSync(dir);
  const source='\\includeonly{first.ltx}\\include{first.ltx}';
  fs.writeFileSync(main,source);
  fs.writeFileSync(path.join(dir,'first.ltx'),'one');
  const change=()=>h.dispatch('fileRename',{path:h.project,relative:'论文/first.ltx',name:'second.ltx'});
  assert.equal(change().updated,1);
  assert.equal(fs.readFileSync(main,'utf8'),source.replaceAll('first','second'));
  h.dispatch('fileUndo',{path:h.project});
  fs.writeFileSync(path.join(dir,'first.ltx.tex'),'two');
  assert.throws(change,/同名/);
  assert.equal(fs.readFileSync(main,'utf8'),source);
  assert.ok(fs.existsSync(path.join(dir,'first.ltx')));
});

test('a comma cannot split the selection when renaming an included chapter',t=>{
  const h=harness(t),dir=path.join(h.project,'论文'),main=path.join(dir,'report.tex');
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir,'first.tex'),'FIRST');
  const source='\\includeonly{first}\n\\include{first}';
  fs.writeFileSync(main,source);
  const change=name=>h.dispatch('fileRename',{path:h.project,relative:'论文/first.tex',name});
  assert.throws(()=>change('Intro,rev.tex'),/逗号/);
  assert.equal(fs.readFileSync(path.join(dir,'first.tex'),'utf8'),'FIRST');
  assert.equal(fs.readFileSync(main,'utf8'),source);
  assert.equal(change('Intro rev.tex').updated,1);
});

test('a full backup cannot nest itself or silently carry a prior project archive',async t=>{
  const h=harness(t),outside=path.join(h.base,'project-backups');fs.mkdirSync(outside);
  let pick=h.project;
  const store=createStore(path.join(h.base,'store'),{...h.options,dialog:{showOpenDialog:async()=>({filePaths:[pick]})}});
  const backup=()=>store.dispatch('projectBackup',{path:h.project});
  await assert.rejects(backup(),/项目目录以外/);
  pick=path.join(h.project,'数据');
  await assert.rejects(backup(),/项目目录以外/);
  pick=outside;
  fs.writeFileSync(path.join(h.project,'数据','source.zip'),'ordinary input');
  const first=await backup();
  const prior=path.join(h.project,'数据','project-完整备份-1.zip');
  fs.copyFileSync(first.path,prior);
  await assert.rejects(backup(),/旧备份/);
  assert.deepEqual(fs.readFileSync(prior),fs.readFileSync(first.path));
  assert.equal(fs.readdirSync(outside).length,1);
  assert.match(fs.readFileSync(first.path,'utf8'),/source\.zip/);
});

test('renaming a chapter understands a comment before the argument and keeps the line ending',t=>{
  const h=harness(t),dir=path.join(h.project,'论文'),main=path.join(dir,'report.tex');
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir,'first.tex'),'FIRST');
  const source='\\input% introduction\r\n  {first}\n\\include% notes\n{first.tex}';
  fs.writeFileSync(main,source);
  const renamed=h.dispatch('fileRename',{path:h.project,relative:'论文/first.tex',name:'changed.tex'});
  assert.equal(renamed.updated,1);
  assert.equal(fs.readFileSync(main,'utf8'),source.replaceAll('first','changed'));
});

test('chapter changes keep comments inside selection lists and split arguments byte for byte',t=>{
  const h=harness(t),dir=path.join(h.project,'论文'),main=path.join(dir,'report.tex');
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir,'first.tex'),'FIRST');
  const source='\\includeonly{second,% notes\r\n  first,third}\n\\include{fi% keep , } here\n  rst}';
  fs.writeFileSync(main,source);
  h.dispatch('fileRename',{path:h.project,relative:'论文/first.tex',name:'changed.tex'});
  const next=fs.readFileSync(main,'utf8');
  assert.ok(next.includes('% notes\r\n  '));
  assert.ok(next.includes('% keep , } here\n  '));
  assert.equal(next.replace(/%[^\n]*\n[ \t]*/g,''),'\\includeonly{second,changed,third}\n\\include{changed}');
  h.dispatch('fileUndo',{path:h.project});
  assert.equal(fs.readFileSync(main,'utf8'),source);
});

test('a nested main and its chapter resolve inputs from that manuscript directory',t=>{
  const h=harness(t),paper=path.join(h.project,'论文'),dir=path.join(paper,'final');
  fs.mkdirSync(path.join(dir,'parts'),{recursive:true});
  const main='\\documentclass{article}\n\\input{first}';
  fs.writeFileSync(path.join(paper,'root.tex'),main);
  for(const root of [paper,dir])fs.writeFileSync(path.join(root,'first.tex'),'FIRST');
  const draft=path.join(dir,'report.tex'),chapter=path.join(dir,'parts/part.tex');
  fs.writeFileSync(draft,main+'\n\\input{parts/part}');
  fs.writeFileSync(chapter,'\\input{first.tex}');
  const rename=name=>h.dispatch('fileRename',{path:h.project,relative:'论文/final/first.tex',name});
  assert.equal(rename('intro.tex').updated,2);
  assert.equal(fs.readFileSync(draft,'utf8'),main.replace('first','intro')+'\n\\input{parts/part}');
  assert.equal(fs.readFileSync(chapter,'utf8'),'\\input{intro.tex}');
  assert.equal(fs.readFileSync(path.join(paper,'root.tex'),'utf8'),main);
  h.dispatch('fileUndo',{path:h.project});
  assert.equal(fs.readFileSync(chapter,'utf8'),'\\input{first.tex}');
  fs.appendFileSync(path.join(paper,'root.tex'),'\n\\input{final/parts/part}');
  assert.throws(()=>rename('intro.tex'),/多个主稿/);
  assert.equal(fs.readFileSync(path.join(dir,'first.tex'),'utf8'),'FIRST');
});

test('quoted input filenames with spaces follow rename and undo',t=>{
  const h=harness(t),dir=path.join(h.project,'论文'),main=path.join(dir,'report.tex');
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir,'first.tex'),'FIRST');
  const source='\\input "first.tex"\n\\input "first"\n\\input{"first.tex"}\n% \\input "first.tex"';
  fs.writeFileSync(main,source);
  const rename=(from,name)=>h.dispatch('fileRename',{path:h.project,relative:'论文/'+from,name});
  rename('first.tex','new name.tex');
  const changed='\\input "new name.tex"\n\\input "new name"\n\\input{"new name.tex"}\n% \\input "first.tex"';
  assert.equal(fs.readFileSync(main,'utf8'),changed);
  rename('new name.tex','final.tex');
  assert.equal(fs.readFileSync(main,'utf8'),changed.replaceAll('new name','final'));
  for(let n=0;n<2;n++)h.dispatch('fileUndo',{path:h.project});
  assert.equal(fs.readFileSync(main,'utf8'),source);
});

test('bare and quoted input references follow rename across comments without changing their spacing',t=>{
  const h=harness(t),dir=path.join(h.project,'论文'),main=path.join(dir,'report.tex');
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir,'first.tex'),'FIRST');
  const gaps=[' % first\r\n  ',' % note\n  ','% note\n% more\n  ',''];
  const draft=name=>[
    '\\input'+gaps[0]+name+'.tex',
    ...gaps.slice(1).map(gap=>'\\input'+gap+'"'+name+'.tex"'),
    '\\inputfirst.tex','Text\\\\input"first.tex"','% \\input"first.tex"'
  ].join('\n');
  fs.writeFileSync(main,draft('first'));
  const result=h.dispatch('fileRename',{path:h.project,relative:'论文/first.tex',name:'renamed.tex'});
  assert.equal(result.updated,1);
  assert.equal(fs.readFileSync(main,'utf8'),draft('renamed'));
  h.dispatch('fileUndo',{path:h.project});
  assert.equal(fs.readFileSync(main,'utf8'),draft('first'));
});
