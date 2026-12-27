'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const kernel = path.join(__dirname, '../vendor/kernel-src');
const {normalizeTaskPreferences,buildPreferencePrompt} = require(path.join(kernel,'src/services/task/task-preferences'));
const project = require(path.join(kernel,'src/services/project'));

test('the project snapshot overrides old team settings in both prompt and cover, including an explicit clear', t => {
  const base=fs.mkdtempSync(path.join(process.env.AVERIS_TEST_SCRATCH||require('node:os').tmpdir(),'cover-'));
  t.after(()=>fs.rmSync(base,{recursive:true,force:true}));
  const settings={enableTeamCode:true,teamCode:'OLD',enableGroup:true,group:'本科组'};
  const prefs=normalizeTaskPreferences(settings,{team:'NEW_21',group:'研究生组'});
  assert.match(buildPreferencePrompt(prefs),/NEW_21/);
  assert.equal(prefs.team.group,'研究生组');
  assert.equal(normalizeTaskPreferences(settings,{team:''}).team.code,'');
  assert.equal(normalizeTaskPreferences(settings).team.code,'OLD');
  fs.mkdirSync(path.join(base,'论文'));
  const file=path.join(base,'论文','论文.tex');
  fs.writeFileSync(file,'\\baominghao{OLD}\\group{本科组}\\begin{document}Body\\end{document}');
  assert.equal(project.injectTeamInfo('','',prefs,base).success,true);
  const expected='\\baominghao{NEW\\_21}\\group{研究生组}\\begin{document}Body\\end{document}';
  assert.equal(fs.readFileSync(file,'utf8'),expected);
  project.injectTeamInfo('','',normalizeTaskPreferences(settings,{team:'A{R}^',group:'本科组'}),base);
  project.injectTeamInfo('','',prefs,base);
  assert.equal(fs.readFileSync(file,'utf8'),expected);
});

test('APMCM uses the seven official chapters, English writing rules and control sheet',t=>{
  const base=fs.mkdtempSync(path.join(process.env.AVERIS_TEST_SCRATCH||require('node:os').tmpdir(),'apmcm-'));
  t.after(()=>fs.rmSync(base,{recursive:true,force:true}));
  const root=path.join(kernel,'rules-library'),target=path.join(base,'project');
  fs.mkdirSync(target);
  const Module=require('node:module'),load=Module._load;
  let rules;
  try{
    Module._load=function(name,...args){return name==='electron'?{app:{isPackaged:false}}:load.call(this,name,...args);};
    rules=require(path.join(kernel,'src/services/rules-library')).createRulesLibrary(base,{officialRoot:root});
  }finally{Module._load=load;}
  rules.ensureLibraries();
  assert.ok(rules.assembleWorkspace(target,{paperFormat:'亚太赛',solveScheme:'parse内置'}).ok);
  const paper=path.join(target,'论文');
  const inputs=Array.from(fs.readFileSync(path.join(paper,'论文.tex'),'utf8').matchAll(/\\input\{(.*?)\}/g),m=>m[1]);
  assert.deepEqual(inputs,['1.Introduction.tex','2.The Description of the Problem.tex','3.Models.tex','4.Conclusions.tex','5.Future Work.tex','References.tex','Appendix.tex']);
  for(const file of [...inputs,'apmcmthesis.cls','ControlSheet.tex'])assert.ok(fs.existsSync(path.join(paper,file)),file);
  assert.deepEqual(fs.readFileSync(path.join(target,'.parse-resources/paper/rules.md')),fs.readFileSync(path.join(root,'paper/system/competitions/亚太赛/rules.md')));
  const store=require(path.join(kernel,'src/services/workbench-service')).createStore(path.join(base,'store'),{rulesLib:rules,projectAllowed:p=>p===target});
  fs.writeFileSync(path.join(paper,'custom.tex'),'KEEP');
  const changed=store.dispatch('projectTemplate',{path:target,paperTemplate:'数维杯秋季赛'});
  assert.equal(store.dispatch('projectRead',{path:target}).paperTemplate,'数维杯秋季赛');
  assert.equal(fs.readFileSync(path.join(changed.backup,'论文/custom.tex'),'utf8'),'KEEP');
  const resolved=require(path.join(kernel,'src/services/resource-resolution')).resolveTaskResources(target);
  assert.equal(resolved.record.paperFormat,'数维杯秋季赛');
  assert.deepEqual(fs.readFileSync(resolved.writingRule),fs.readFileSync(path.join(root,'paper/system/competitions/数维杯秋季赛/rules.md')));
});

test('project output location is registered without changing the default for other projects',t=>{
  const base=fs.mkdtempSync(path.join(process.env.AVERIS_TEST_SCRATCH||require('node:os').tmpdir(),'output-'));
  t.after(()=>fs.rmSync(base,{recursive:true,force:true}));
  const workspace=require(path.join(kernel,'src/core/workspace')).create(base,'projects',null);
  const outDir=path.join(base,'custom');
  const first=workspace.prepareCleanWorkspace('First',{outDir});
  assert.equal(path.dirname(first.workDir),outDir);
  assert.ok(workspace.getWorkspaceRoots().includes(outDir));
  assert.equal(path.dirname(workspace.prepareCleanWorkspace('Second',{}).workDir),path.join(base,'workspace'));
});
