'use strict';
// Use the assembled task service. Stop at the SDK boundary, never send a user project.
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),Module=require('node:module');
const kernel=path.resolve(__dirname,'../dist/kernel');
const service=key=>require(path.join(kernel,'src/services',key));

test('assembled project creation, template change, task input and exported backup preserve the same preferences',async t=>{
  const base=fs.mkdtempSync(path.join(process.env.AVERIS_TEST_SCRATCH||require('node:os').tmpdir(),'assembled-'));
  const output=path.join(base,'chosen'),ipc={},received=[],previous=Module._load;
  const settings={enableTeamCode:true,teamCode:'GLOBAL',enableGroup:true,group:'本科组'};
  let selected=base;
  const electron={
    app:{getPath:()=>base,isPackaged:false,getVersion:()=>'5.1.1',getAppPath:()=>kernel},
    ipcMain:{handle:(name,fn)=>{ipc[name]=fn;},on(){}},
    dialog:{showOpenDialog:async()=>({filePaths:[selected]}),showMessageBoxSync:()=>1}
  };
  const stubs={
    electron,'../../env/python':{getPythonEnvDir:()=>null,ensure:()=>null,getPythonPath:()=>'python'},
    '../../env/latex':{getStatus:()=>({installed:false})},
    '../../core/database':{getSetting:()=>0},'../../core/logger':{log(){},warn(){},error(){}},'../core/logger':{log(){},warn(){},error(){}},
    '../proxy':{disableServerProxyMode(){}},'../modeling-v3/provider-billing':{recordSnapshot:async()=>{}},
    './watcher':{startFileWatcher(){},stopFileWatcher(){}},
    './runner':{createRunner:()=>async opts=>{received.push(opts);},buildAgentEnv:()=>({})},
  };
  const hook=Module.registerHooks({resolve(name,ctx,next){
    if(name==='@anthropic-ai/claude-agent-sdk')return {shortCircuit:true,url:'data:text/javascript,export%20const%20query%3Dundefined'};
    return next(name,ctx);
  }});
  t.after(()=>{Module._load=previous;hook.deregister();fs.rmSync(base,{recursive:true,force:true});});
  Module._load=function(name,...args){return stubs[name]||previous.call(this,name,...args);};
  const rules=service('rules-library').createRulesLibrary(base);
  await rules.ensureLibrariesAsync();
  let project;
  const workspace=require(path.join(kernel,'src/core/workspace')).create(base,'projects',rules);
  t.after(()=>workspace.stopCheckpoint());
  const ctx={
    workspace,rulesLib:rules,whenRulesReady:()=>rules.whenReady(),getProjectPath:()=>project,getWorkDir:()=>project,
    setProjectPath:value=>{project=value;},setWorkspaceOverride(){},getMainWindow:()=>null,setTaskState(){},
    db:{getAllSettings:()=>settings,getSetting:(k,d)=>settings[k]??d,setSetting:(k,v)=>{settings[k]=v;},prepare:()=>({run(){},get:()=>null})}
  };
  const task=service('task'),wb=service('workbench-service');require(path.join(kernel,'src/ipc/file')).register(ctx);task.init(ctx);wb.register(ctx,task);
  const call=(name,args={})=>ipc['averis-workbench']({},name,{path:project,...args});
  const created=await call('projectCreate',{title:'样本',template:'高教社杯',paperTemplate:'高教社杯',outDir:output});
  assert.ok(created.success,created.error);assert.equal(path.dirname(created.path),output);
  assert.ok(settings.solveOutputRoots.includes(output));
  fs.writeFileSync(path.join(project,'题目','题目.txt'),'用本项目的数据核对最小值。');
  const preferences={team:'PROJECT-T02',group:'研究生组',lang:'English'};
  assert.ok((await call('projectPreferences',{preferences})).success);
  const config={...preferences,template:'亚太赛',writingLang:'en',apiKey:'fixture',apiModel:'test',apiBase:'https://fixture.invalid/anthropic',apiFormat:'anthropic',taskMode:'solve',autoOpen:true};
  const send=()=>task.launch({projectPath:project,prompt:'请检查本项目中的数据与要求。'.repeat(170)+'保留尾部验收条件',apiConfig:config});
  const mismatch=await send();
  assert.equal(mismatch.success,false);assert.match(mismatch.error,/模板/);
  assert.equal(received.length,0);
  const migrated=await call('projectTemplate',{paperTemplate:'亚太赛'});
  assert.ok(migrated.success,migrated.error);
  const marker=path.join(project,'.parse-resource-provenance.json');
  const old=JSON.parse(fs.readFileSync(marker,'utf8'));
  old.paperManifestVersion='0000000000000000';
  fs.writeFileSync(marker,JSON.stringify(old));
  const draft=path.join(project,'论文','论文.tex');
  const extra='% MY_MANUSCRIPT\n\\input{one}\\include{two}\n\\input three\n\\input% direct\n{four}\n'+
    '\\input % note\n  five.tex\n\\input % note\n  "six file.tex"\n\\input% note\n  "seven.tex"\n\\input"eight.tex"\n% \\input{ignored}\n\\verb|\\include{sample}|\n'+
    '\\verb X\\input{first}X\n\\begin {verbatim}\n\\input{first}\n\\end{verbatim}\n\\iffalse\\input{first}\\fi\n\\iffalse2025\\input{first}\\fi\n';
  fs.writeFileSync(draft,fs.readFileSync(draft,'utf8').replace('\\end{document}',extra+'\\end{document}'));
  const unchanged=await call('projectTemplate',{paperTemplate:'亚太赛'});
  assert.ok(unchanged.success&&!unchanged.backup);
  const preview=await call('projectTemplate',{paperTemplate:'亚太赛',preview:true});
  assert.equal(preview.previousVersion,'0000000000000000');
  assert.equal(preview.oldChapters,15);
  assert.equal(preview.newChapters,7);
  assert.match(fs.readFileSync(draft,'utf8'),/MY_MANUSCRIPT/);
  const upgraded=await call('projectTemplate',{paperTemplate:'亚太赛',upgrade:true});
  assert.ok(upgraded.success&&upgraded.backup,upgraded.error);
  assert.match(fs.readFileSync(path.join(upgraded.backup,'论文','论文.tex'),'utf8'),/MY_MANUSCRIPT/);
  assert.doesNotMatch(fs.readFileSync(draft,'utf8'),/MY_MANUSCRIPT/);
  const res=await send();
  assert.ok(res.success,res.error);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(received.length,1);
  assert.equal(received[0].apiConfig.outDir,created.path);
  assert.equal(received[0].apiConfig.autoOpen,true);
  assert.match(received[0].prompt,/保留尾部验收条件/);
  assert.match(received[0].prompt,/PROJECT-T02/);
  assert.doesNotMatch(received[0].prompt,/GLOBAL/);
  const snapshot=JSON.parse(fs.readFileSync(path.join(project,'求解/task-preferences.json'),'utf8'));
  assert.equal(snapshot.team.group,preferences.group);
  assert.equal(snapshot.writingLang,'en');
  assert.match(fs.readFileSync(path.join(project,'论文/论文.tex'),'utf8'),/\\baominghao\{PROJECT-T02\}/);
  const zip=await call('projectBackup');assert.ok(zip.success,zip.error);
  selected=zip.path;
  const restored=await call('projectRestore');assert.ok(restored.success,restored.error);
  const cold=await call('projectRead',{path:restored.path});
  assert.deepEqual(cold.preferences,preferences);
  assert.equal(cold.paperTemplate,'亚太赛');
  const resources=service('resource-resolution').resolveTaskResources(restored.path).record;
  assert.equal(resources.paperFormat,'亚太赛');
  for(const entry of resources.entries)if(entry.relativePath)assert.equal(entry.loadedPath,path.join(restored.path,entry.relativePath));
  const list=await ipc['list-workspace-tasks']();
  assert.ok(list.success,list.error);
  for(const dir of [created.path,restored.path])assert.ok(list.tasks.some(item=>item.created&&item.path===dir));
  project=restored.path;
  const again=await send();
  assert.ok(again.success,again.error);
  assert.equal(received.at(-1).workDir,restored.path);
  assert.equal(received.at(-1).apiConfig.outDir,restored.path);
  assert.match(received.at(-1).prompt,/PROJECT-T02/);
});
