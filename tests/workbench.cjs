/* SPDX-License-Identifier: AGPL-3.0-only
 * Run from repository root. See docs/ux/report.md for test-only dependencies.
 * Only this harness installs a simulated renderer bridge. No network or real workspaces.
 */
const fs=require('node:fs'),path=require('node:path'),{pathToFileURL}=require('node:url');
const {execFileSync}=require('node:child_process'),assert=require('node:assert/strict');
const dir=path.resolve('node_modules/averis-qa');
const {chromium,_electron}=require(dir+'/node_modules/playwright-core');
const url=pathToFileURL(path.resolve('client/index.html')).href;
const documents=process.argv.includes('--documents');

async function run(desktop,fn){
  let app,p;
  if(desktop){
    const file=dir+'/shell-'+process.pid+'.cjs';
    fs.writeFileSync(file,`const {app,BrowserWindow}=require('electron');
      app.setPath('userData',require('node:path').join(__dirname,'qa-profile-${process.pid}'));
      app.whenReady().then(()=>{
        global.win=new BrowserWindow({width:1366,height:768,useContentSize:true,show:false,
          webPreferences:{backgroundThrottling:false,sandbox:true,contextIsolation:true}});
        win.loadURL('about:blank');
      });`);
    app=await _electron.launch({executablePath:require(dir+'/node_modules/electron'),args:[file,'--disable-gpu']});
  }else app=await chromium.launch({channel:'chrome',headless:true});
  try{
    p=desktop?await app.firstWindow():await app.newPage({viewport:{width:1366,height:768}});
    const errors=[];
    p.setDefaultTimeout(desktop?10000:5500);
    p.on('pageerror',err=>{errors.push(err.message);console.error(err.stack)});
    p.on('dialog',dialog=>dialog.accept());
    await p.route(/^https?:/,route=>route.abort());
    await p.addInitScript(()=>{if(window===top&&!sessionStorage.test){localStorage.clear();sessionStorage.test='1'}});
    const click=sel=>p.locator(sel).first().click();
    const act=name=>click('#avShell [data-action="'+name+'"]');
    const txt=async(sel='#avMain')=>(await p.locator(sel).innerText()).replace(/\s+/g,' ');
    await fn({p,click,act,txt,desktop});
    assert.deepEqual(errors,[]);
  }catch(e){
    if(p)console.error('Page:',(await p.locator('#avMain').innerText().catch(()=>'')).slice(0,500));
    throw e;
  }finally{await app.close()}
}
function fixture(seed=true){
if(window!==top)return;
let conn=null, tasks=seed?[{title:'城市交通流量分析',template:'高教社杯',status:'未启动',created:true,started:false,path:'D:/QA/traffic'},{title:'校园消费调研',template:'正大杯',status:'待补充材料',created:true,path:'D:/QA/survey'}]:[],snap={},drafts={},emit;
const contents={'题目/赛题.md':'研究不同时段的交通流量变化。','数据/交通量.csv':'时段,车流量\n7,14\n8,19','论文/main.tex':'\\documentclass{article}\n\\begin{document}\n\\section{Methods}\n\\end{document}'};
for(const t of tasks)snap[t.path]={files:Object.entries(contents).map(([relative,text])=>({relative,name:relative.split('/').pop(),size:new TextEncoder().encode(text).length})),template:t.template};
window.qa={tasks,snap,drafts,contents,calls:[],chosen:[],event:e=>emit(e)};
window.electronAPI={
listWorkspaceTasks:async()=>({tasks}),averisLoadChat:async()=>({success:true,found:false}),averisSaveChat:async()=>({success:true}),onAverisAgentEvent(cb){emit=cb},onAgentEvent(){},
averisWorkbench:async(action,d={})=>{qa.calls.push(action);switch(action){
case 'projectRead':case 'runSnapshot':return {success:true,...snap[d.path]};
case 'draftSave':drafts[d.key]=d;break;
case 'draftLoad':return {success:true,draft:drafts[d.key]};
case 'connectionLoad':return {success:true,connection:conn};
case 'projectCreate':{let path='D:/QA/'+d.title;tasks.push({...d,path,created:true});snap[path]={template:d.template,files:[]};return {success:true,path}}
case 'projectAttach':for(let f of d.files){let name=f.path.split('/').pop();snap[d.path].files.push({relative:(f.kind==='problem'?'题目/':'数据/')+name,name,size:37})}break;
case 'projectPreferences':snap[d.path].preferences=d.preferences;break;
case 'connectionSave':conn={apiBase:d.apiBase,apiModel:d.apiModel,apiFormat:d.apiFormat,hasKey:true,connectionRevision:1};return {success:true,connection:conn};
}return {success:true}},
openFileDialog:async()=>({filePaths:qa.chosen}),getFilePath:f=>'D:/QA/'+f.name,launchTask:async(path,config,prompt,modify)=>{qa.sent={path,config,prompt,modify};return {success:false,error:'测试环境未连接内核'}},
readFileContent:async path=>({success:true,text:contents[Object.keys(contents).find(k=>path.endsWith(k))]||''}),
writeGetFileTree:async path=>({success:true,tree:{children:[{type:'directory',name:'论文',children:[{name:'main.tex',path:path+'/论文/main.tex'}]}]}}),
latexDetectSystem:async()=>({}),checkEnvironment:async()=>({results:{python:{ok:true}},solverExecutableProbe:{candidateStatuses:[{status:'ok'}],hasShell:true}}),getAgentNetworkPolicy:async()=>({success:true,enabled:true}),averisApiProbe:async()=>({success:true,ms:3}),
averisCreateRevision:async()=>({success:true}),writeFileContent:async(path,text)=>{qa.write={path,text};return {success:true}},
directCompile:async()=>({success:false,error:'main.tex:3: Undefined control sequence'}),averisExportWord:async()=>({success:false,error:'测试环境没有导出服务'})};
}
// Optional local integration checks. The only document allowed is this constant.
const paper=String.raw`\documentclass{article}
\begin{document}
\section{Methods}
Averis interface check
\end{document}`;
async function documentTest(p,label) {
  const cwd=path.join(dir,'paper'),source=label+'.tex',pdf=label+'.pdf',word=label+'.docx';
  const options={cwd,windowsHide:true,timeout:20000,env:{...process.env,TECTONIC_CACHE_DIR:cwd}};
  const pandoc=process.env.PANDOC||dir+'/doc-tools/pypandoc/files/pandoc.exe';
  const pdfOk=f=>fs.readFileSync(f).subarray(0,5).toString()==='%PDF-';
  await p.exposeFunction('compileFixture',text=>{
    assert.equal(text,paper);
    fs.writeFileSync(path.join(cwd,source),paper);
    execFileSync('tectonic',['--untrusted','--only-cached',source],options);
    const pdfPath=path.join(cwd,pdf);
    assert(pdfOk(pdfPath));
    return {success:true,pdfPath};
  });
  await p.exposeFunction('exportFixture',text=>{
    assert.equal(text,paper);
    execFileSync(pandoc,['-f','latex','-t','docx',source,'-o',word],options);
    assert.match(execFileSync(pandoc,[word,'-t','plain'],options).toString(),/Averis interface check/);
    return {success:true,path:path.join(cwd,word)};
  });
  await p.exposeFunction('downloadFixture',()=>{
    const target=path.join(cwd,label+'-export.pdf');
    fs.copyFileSync(path.join(cwd,pdf),target);
    assert(pdfOk(target));
    return {success:true,path:target};
  });
  await p.evaluate(()=>{
    electronAPI.directCompile=()=>compileFixture(qa.write.text);
    electronAPI.averisExportWord=()=>exportFixture(qa.write.text);
    electronAPI.averisDownloadPdf=()=>downloadFixture();
    electronAPI.checkPdfValid=async()=>true;
  });
}

async function injectEvent(p,type,status,message) {
  await p.evaluate(({type,status,message})=>{
    const {path,config}=qa.sent, snap=qa.snap[path];
    const payload={runId:config.clientRunId,projectPath:path,sequence:(snap.sequence||0)+1,message};
    if(status)payload.status=status;
    if(type==='phase')payload.phase=message;
    snap.sequence=payload.sequence;
    snap.run={startedAt:new Date().toISOString(),...snap.run,...payload};
    const event={type,payload,sequence:payload.sequence,runId:payload.runId};
    (snap.events??=[]).push(event);
    qa.event(event);
  },{type,status,message});
}

async function scenario({p,click,act,txt,desktop},who){
  const advanced=who==='B',team=who==='C',title='测试项目'+who;
  await p.addInitScript(fixture,team);
  await p.goto(url);
  const counts=[],selects=[];
  let clicks=0,selections=0;
  const button=async sel=>{await click(sel);clicks++};
  const action=name=>button('#avShell [data-action="'+name+'"]');
  const select=async(sel,value)=>{await p.selectOption(sel,value);selections++};
  const step=()=>{counts.push(clicks);selects.push(selections);clicks=selections=0};
  const attach=async(kind,file)=>{
    await p.evaluate(file=>qa.chosen=['D:/QA/'+file],file);
    await button('#avMain [data-dropzone='+kind+']');
  };
  await action('new');
  await p.waitForSelector('.av-intro');
  await button('.av-start-type[data-type='+(team?'survey':'math')+']');
  await p.fill('#avMain [name=title]',title);
  await p.fill('#avMain [name=material]','检查测试资料');
  if(advanced) {
    await button('#avMain details summary');
    await select('#avMain [name=group]','研究生组');
    await select('#avMain [name=lang]','English');
    await p.fill('#avMain [name=team]','QA-Team');
    await button('#avMain [name=source][value=local]');
  }
  await action('save-draft');
  assert.equal(await p.evaluate(()=>qa.sent),undefined);
  step();
  await button('#avMain [data-tab=materials]');
  await attach('problem','赛题.md');
  await p.waitForSelector('[data-file$="赛题.md"]');
  step();
  await attach('data','交通量.csv');
  await button('[data-file$="交通量.csv"]');
  await p.waitForSelector('[data-preview] table');
  assert.match(await txt('[data-preview]'),/车流量/);
  step();
  await action('connection-settings');
  await select('#avMain [name=provider]','deepseek');
  const key='#avMain [name=key]';
  assert.equal(await p.getAttribute(key,'type'),'password');
  assert(await p.locator(key).evaluate(el=>el.clientWidth>el.nextElementSibling.clientWidth));
  await p.fill(key,'fixture-key');
  await action('test');await action('save');
  assert.equal(await p.evaluate(()=>JSON.stringify(localStorage).includes('fixture-key')),false);
  step();
  await button('#avMain [data-tab=overview]');
  await p.evaluate(()=>{
    electronAPI.launchTask=async(path,config,prompt,modify)=>{
      qa.sent={path,config,prompt,modify};
      return {success:true}; // Acknowledge dispatch only. No solver, files or success event.
    };
  });
  await action('send');
  await p.waitForFunction(()=>!!qa.sent);
  const sent=await p.evaluate(()=>qa.sent);
  assert.equal(sent.path,'D:/QA/'+title);
  assert.equal(sent.config.useStoredConnection,true);
  assert(!JSON.stringify(sent).includes('fixture-key'));
  assert.match(sent.prompt,/检查测试资料/);
  assert.equal(await p.evaluate(()=>qa.snap[qa.sent.path].files.length),2);
  if(advanced){
    assert.equal(sent.config.lang,'English');assert.equal(sent.config.team,'QA-Team');
    assert.equal(sent.config.group,'研究生组');assert.equal(sent.config.dataSource,'local');
  }
  if(team)assert.equal(sent.config.template,'正大杯');
  step();
  await injectEvent(p,'state','running','收到测试请求');
  await injectEvent(p,'phase',null,'读取测试材料');
  assert.match(await txt(),/运行中/);
  assert.doesNotMatch(await txt(),/\d+%/);
  if(team){
    await button('#avProjects [data-project$="/traffic"]');
    assert.match(await txt(),/城市交通/);
    await injectEvent(p,'state','running','后台测试事件');
    assert.doesNotMatch(await txt(),/后台测试事件/);
    await button('#avProjects [data-project$="'+title+'"]');
    await p.waitForSelector('#avLogRows li:has-text("后台测试事件")');
  }
  if(advanced){
    await p.fill('#avLogQuery','读取测试');
    await select('#avLogFilter','阶段');
    assert.match(await txt('#avLogRows'),/读取测试材料/);
  }
  await injectEvent(p,'error','failed','QA 故障定位检查');
  if(advanced)await action('log-errors');
  await p.waitForSelector('#avLogRows li:has-text("QA 故障定位检查")');
  await button('.av-history summary');
  await p.waitForSelector('.av-history[open] .av-history-row code');
  assert.match(await txt('.av-history'),new RegExp(sent.config.clientRunId));
  step();
  await button('#avMain [data-tab=results]');
  assert.match(await txt(),/暂未发现成果/);
  if(advanced||team){
    const table=async(name,rows)=>{
      const wait=p.waitForEvent('filechooser');
      await button('[data-act=inspect-table]');
      await (await wait).setFiles({name,mimeType:'text/csv',buffer:Buffer.from('i,Y,fit\n'+rows)});
      await p.waitForSelector('[data-preview] header:has-text("'+name+'")');
    };
    await table('first.csv','1,2,3\n2,4,3');
    if(advanced){
      await select('[data-fit]','2');
      assert.match(await txt('[data-metrics]'),/平均绝对误差 1 · 均方根误差 1/);
      assert.match(await p.getAttribute('.av-plot path[stroke-dasharray]','d'),/^M[^M]+L[^L]+$/);
      await select('[data-chart]','bar');
      assert.equal(await p.locator('.av-plot [data-series] path').count(),2);
      await select('[data-chart]','dots');
      assert.equal(await p.locator('.av-plot circle').count(),4);
      await p.locator('[data-zoom]').press('End');
      assert.equal(await p.locator('.av-plot svg').evaluate(el=>el.style.width),'400%');
      if(!desktop){
        const download=p.waitForEvent('download');
        await button('[data-result-action=export]');
        const svg=fs.readFileSync(await (await download).path(),'utf8');
        assert.match(svg,/<svg/);
        assert.doesNotMatch(svg,/var\(--av-/);
      }
    }
    if(team){
      await button('[data-result-action=pin]');
      await table('second.csv','1,5,4\n2,7,5');
      assert.match(await txt('[data-compare]'),/Y 3 6 3/);
    }
  }
  step();
  await button('#avMain [data-action=editor]');
  await p.waitForFunction(()=>document.querySelector('#editorText').value.includes('Methods'));
  step();
  await p.fill('#editorText',paper);
  await p.keyboard.press('Control+s');
  await p.waitForFunction(()=>!!qa.write);
  assert.equal(await p.evaluate(()=>qa.write.text),paper);
  step();
  await button('#edCompile');
  await button('#edLog .lg-err button');
  assert.equal(await p.locator('#editorText').evaluate(el=>el.value.slice(0,el.selectionStart).split('\n').length),3);
  if(documents){
    await documentTest(p,who+(desktop?'Electron':'Chrome')+Date.now());
    await button('#edCompile');
    await p.waitForSelector('#editorPreview iframe',{timeout:22000});
    await button('#edPdfDownload');
    await p.waitForSelector('#edLog :text("PDF 已复制")');
    await button('#btnEditorExport');
    await p.waitForSelector('#edLog :text("Word 导出完成")',{timeout:22000});
  } else {
    await button('#btnEditorExport');
    await p.waitForSelector('#edLog :text("Word 导出失败")');
  }
  step();
  await click('#edBackToProject');
  console.log(desktop?'Electron':'Chrome',who,'clicks',counts.join('/'),'select',selects.join('/'));
}

async function preview({p,act,click,txt,desktop}){
  await p.goto(url);
  const main='#avMain ';
  for(const type of ['survey','math']){
    const entry=p.locator('.av-start-type[data-type='+type+']');
    await entry.locator('img').evaluate(el=>el.decode());
    await entry.press('Enter');
    assert.equal(await p.inputValue(main+'[name=projectType]:checked'),type);
    if(type==='survey')await p.keyboard.press('Escape');
    else await act('cancel-new');
    await p.waitForSelector('.av-intro');
  }
  await act('usage');
  assert.equal(await p.locator('[data-action=refresh-usage]').count(),0);
  assert.match(await txt('#avUsageContent'),/桌面版/);
  await act('cancel-profile');
  await act('new');await click('.av-start-type[data-type=math]');await act('save-draft');
  assert.equal(await p.getAttribute(main+'[name=title]','aria-invalid'),'true');
  await p.fill(main+'[name=title]','草稿甲');
  await p.fill(main+'[name=material]','试验材料');
  await act('save-local');await p.reload();await act('new');await click('.av-start-type[data-type=math]');
  assert.equal(await p.inputValue(main+'[name=title]'),'草稿甲');
  const drop=async(kind,name,text)=>p.locator('[data-dropzone='+kind+']').evaluate((el,[n,t])=>{
    const transfer=new DataTransfer();
    transfer.items.add(new File([t],n,{type:'text/plain'}));
    el.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:transfer}));
  },[name,text]);
  await drop('problem','test.md','测试题目');
  await drop('data','points.csv','id,Y\n1,1\n2,3');
  await drop('data','points.csv','id,Y\n1,3');
  assert.match(await txt('.av-notices'),/跳过同名/);
  await act('save-draft');
  await p.fill('#avInput','项目甲已保存说明');await act('save-brief');
  await click(main+'[data-tab=materials]');
  assert.equal(await p.locator('[data-file]').count(),2);
  await click('[data-file$=".csv"]');await p.waitForSelector('[data-preview] table');
  await click('[data-act=rename]');
  await p.fill('dialog [name=alias]','观测点');
  await p.keyboard.press('Enter');
  await p.fill('[data-filter]','观测');
  assert.equal(await p.locator('[data-file]').count(),1);
  await click('[data-file]');await click('[data-act=hide]');
  assert.equal(await p.locator('[data-file]').count(),0);
  await p.selectOption('[data-category]','已移出');
  await click('[data-file]');await click('[data-act=hide]');
  await act('editor');
  assert(await p.isDisabled('#edCompile'));
  assert(await p.isDisabled('#btnEditorExport'));
  await click('#edAutosave');
  await p.fill('#editorText','论文甲');
  await p.waitForFunction(()=>Object.values(localStorage).includes('论文甲'));
  await click('#edBackToProject');
  await act('new');await click('.av-start-type[data-type=math]');await p.fill(main+'[name=title]','草稿乙');await act('save-draft');
  await act('editor');
  assert.notEqual(await p.inputValue('#editorText'),'论文甲');
  await p.fill('#editorText','论文乙');await p.keyboard.press('Control+s');
  await click('#edBackToProject');
  await p.reload();
  await p.keyboard.press('Control+k');assert(await p.locator('#avSearch').evaluate(el=>el===document.activeElement));
  await p.fill('#avSearch','草稿甲');
  const manage=()=>click('.av-list [data-manage]');
  assert.equal(await p.locator('.av-list [data-manage]').count(),1);
  await manage();await p.fill('dialog [name=alias]','甲改名');await p.keyboard.press('Enter');
  await p.fill('#avSearch','甲改名');await manage();await click('dialog [value=archive]');
  await click('[data-shelf=archived]');await manage();await click('dialog [value=archive]');
  await click('[data-shelf=current]');await manage();await click('dialog [value=remove]');
  await click('[data-shelf=removed]');await manage();await click('dialog [value=archive]');
  await click('[data-shelf=current]');await click('.av-list [data-project]');
  assert.equal(await p.inputValue('#avInput'),'项目甲已保存说明');
  await act('editor');assert.equal(await p.inputValue('#editorText'),'论文甲');await click('#edBackToProject');
  await click(main+'[data-tab=materials]');
  await click('[data-file$=".csv"]');
  assert.match(await txt('[data-preview]'),/重新选择/);
  const [picker]=await Promise.all([p.waitForEvent('filechooser'),click('[data-preview] [data-action=attach-active]')]);
  await picker.setFiles({name:'points.csv',mimeType:'text/csv',buffer:Buffer.from('id,Y\n1,3\n2,5')});
  await click('[data-file$=".csv"]');await p.waitForSelector('[data-preview] table');
  assert.equal(await p.locator('[data-file]').count(),2);
  assert.match(await txt(),/观测点/);
  await act('settings');
  const sections=await p.locator('[data-section]').evaluateAll(nodes=>nodes.map(el=>el.dataset.section));
  assert.equal(sections.length,8);
  for(const section of sections)await click('[data-section="'+section+'"]');
  await act('dashboard');
  await p.selectOption('[data-list-filter=filter]','failed');
  assert.equal(await p.locator('.av-list [data-project]').count(),0);
  await p.selectOption('[data-list-filter=filter]','');
  await p.selectOption('[data-list-filter=order]','old');
  await p.selectOption('[data-list-filter=typeFilter]','math');
  await act('theme');
  if(!desktop)for(const width of [1024,1366,1920]){
    await p.setViewportSize({width,height:768});
    assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  }
  console.log(desktop?'Electron':'Chrome','preview OK');
}

async function recovery({p,act,click,txt,desktop}) {
  await p.addInitScript(fixture,true);
  await p.goto(url);
  await click('#avProjects [data-project$="/traffic"]');
  await p.fill('#avInput','仅在测试壳验证预检');
  await act('send');
  await p.waitForSelector('#avMain [name=provider]');
  assert.equal(await p.evaluate(()=>qa.sent),undefined);
  await p.selectOption('#avMain [name=provider]','deepseek');
  await act('test');
  assert.equal(await p.getAttribute('#avMain [name=key]','aria-invalid'),'true');
  await p.fill('#avMain [name=key]','fixture-key');
  await p.fill('#avMain [name=model]','fixture-model');
  await act('test');await act('save');
  assert.equal(await p.evaluate(()=>qa.sent),undefined);
  await act('resume-pending-task');
  await p.waitForFunction(()=>!!qa.sent);
  assert.equal(await p.evaluate(()=>qa.sent.config.apiModel),'fixture-model');
  assert.match(await txt(),/继续审核并运行/);
  await p.evaluate(()=>{window.confirm=()=>false});
  await act('cancel-preflight');
  assert.match(await txt(),/继续审核并运行/);
  await p.evaluate(()=>{window.confirm=()=>true});
  await act('cancel-preflight');
  await p.waitForSelector('[data-action=resume-pending-task]',{state:'detached'});
  await act('solve-config');
  await p.fill('#avDialog [name=model]','project-only');
  await p.fill('#avDialog [name=team]','T');
  await click('#avDialog [value=save]');
  await act('solve-config');
  assert.equal(await p.inputValue('#avDialog [name=team]'),'T');
  await p.keyboard.press('Escape');
  await p.evaluate(()=>{
    electronAPI.launchTask=async(path,config,prompt)=>{qa.sent={path,config,prompt};return {success:true}};
    electronAPI.abortTask=async()=>{
      const snap=qa.snap[qa.sent.path];
      snap.run.status='stopped';
      snap.run.sequence=++snap.sequence;
      return {success:true};
    };
  });
  await act('send');
  await p.waitForFunction(()=>qa.sent.config.apiModel==='project-only');
  await injectEvent(p,'state','running','状态记录');
  await act('settings');
  await injectEvent(p,'phase',null,'测试阶段');
  assert.equal(await p.locator('[data-section][aria-current=page]').getAttribute('data-section'),'appearance');
  await p.keyboard.press('Escape');
  await p.waitForSelector('#avLogRows li:has-text("测试阶段")');
  await p.evaluate(()=>qa.event({type:'state',payload:{runId:qa.sent.config.clientRunId,
    projectPath:qa.sent.path,sequence:1,status:'failed',message:'不能覆盖新事件'}}));
  assert.doesNotMatch(await txt(),/不能覆盖新事件/);
  await act('stop');
  await p.waitForSelector('.av-chat-head :text("已停止")');
  await injectEvent(p,'state','cancelled','取消记录');
  assert.match(await txt('.av-chat-head'),/已取消/);
  await injectEvent(p,'state','waiting_material','等待材料');
  assert.match(await txt(),/等待补充材料/);
  await click('#avProjects [data-project$="/survey"]');
  await p.evaluate(()=>{qa.sent.path='D:/QA/survey';qa.sent.config.clientRunId='survey-qa'});
  await injectEvent(p,'state','waiting_user','等待团队');
  assert(await p.isDisabled('#avMain [data-action=send]'));
  await act('team-review');await click('[data-act=confirm-stage]');
  assert.match(await txt('.av-notices'),/勾选/);
  await click('#avMain [data-tab=results]');
  const table=async(source,name)=>p.setInputFiles('[data-table-file]',{name,mimeType:'text/plain',buffer:Buffer.from(source)});
  await table('a,b\n1,2\n3','broken.csv');
  await p.waitForSelector('[data-preview] :text("无法识别")');
  assert.equal(await p.locator('.av-plot').count(),0);
  await table('[{"a":4,"b":2},{"a":6,"b":3}]','logs.json');
  await p.waitForSelector('[data-preview] table');
  await table('a\tb\nX\t"5"\nY\t6','columns.tsv');
  await p.waitForSelector('[data-preview] header:has-text("columns.tsv")');
  await p.selectOption('[data-chart]','dots');
  assert.match(await txt('.av-plot'),/数值 X/);
  await table('a,b\n"X,Y",10\n"A""B",12','quoted.csv');
  await p.waitForSelector('[data-preview] header:has-text("quoted.csv")');
  assert.match(await txt('[data-preview] table'),/X,Y 10 A"B 12/);
  console.log(desktop?'Electron':'Chrome','recovery OK');
}
async function chatSafety({p,click,act,txt,desktop}){
  await p.addInitScript(fixture,true);
  await p.addInitScript(()=>{
    qa.reads=[];qa.writes=[];
    electronAPI.averisLoadChat=async path=>{
      qa.reads.push(path);
      return path.endsWith('traffic')?{success:false,error:'QA 模拟读取失败'}:
        {success:true,found:true,messages:[{role:'user',text:'已保存的原记录'}]};
    };
    electronAPI.averisSaveChat=async(path,rows,mode,revision)=>{
      qa.writes.push({path,rows,revision});return {success:true};
    };
  });
  await p.goto(url);
  const open=async id=>click('#avProjects [data-project$="/'+id+'"]');
  const delta=()=>p.evaluate(()=>{
    const path=qa.reads.at(-1);
    qa.event({type:'agent-block',payload:{projectPath:path,block_type:'text',op:'delta',content:'测试回复'}});
  });
  await open('traffic');
  await p.waitForFunction(()=>qa.reads.includes('D:/QA/traffic'));
  await delta();await p.waitForTimeout(430);
  await open('survey');
  await p.waitForFunction(()=>qa.reads.includes('D:/QA/survey'));
  await click('#avMain [data-tab=conversation]');
  assert.match(await txt(),/已保存的原记录/);
  await delta();await p.waitForTimeout(430);
  const trace=await p.evaluate(()=>[qa.reads,qa.writes]);
  console.log(desktop?'Electron':'Chrome','chat safety',trace[0].length,'reads',trace[1].length,'writes');
  assert.deepEqual(trace[0],['D:/QA/traffic','D:/QA/survey']);
  assert.deepEqual(trace[1].map(r=>r.path),['D:/QA/survey']);
  assert.deepEqual(trace[1][0].rows.map(m=>m.text),['已保存的原记录','测试回复']);
}
async function controls({p,act,click,txt,desktop}) {
  await p.addInitScript(fixture,true);
  await p.goto(url);
  const palette=await p.evaluate(()=>{
    const old={preset:'pure',background:'#ffffff',foreground:'#111111',accent:'#2563eb'};
    const ink={...old,foreground:'#20211f',accent:'#262724'};
    const navy={...old,foreground:'#192436',accent:'#2055c8'};
    return [old,ink,navy,{...old,preset:'custom'},{...ink,preset:'custom'},{...navy,preset:'custom'}].map(light=>AverisAppearance.normalize({light}).light.accent);
  });
  assert.deepEqual(palette,['#114fb0','#114fb0','#114fb0','#2563eb','#262724','#2055c8']);
  await act('settings');
  const contrast=p.locator('[name=appearanceContrast]');
  await contrast.focus();await p.keyboard.press('Space');
  assert.equal(await p.getAttribute('body','data-contrast'),'strong');
  await click('[data-setting=cancel]');assert(!await contrast.isChecked());
  await contrast.check();await click('[data-setting=save]');
  await p.reload();await act('settings');assert(await contrast.isChecked());
  await act('dashboard');await act('theme');
  await p.evaluate(()=>Promise.all(document.querySelector('.av-side-head').getAnimations({subtree:true}).map(a=>a.finished.catch(()=>{}))));
  const readable=await p.locator('.av-new').evaluate(el=>{
    const style=getComputedStyle(el);
    return style.color===getComputedStyle(document.querySelector('.av-home-nav')).color;
  });
  assert(readable);
  await act('theme');
  await click('.av-continue [data-project]');await act('solve-config');
  const toggle=p.locator('#avDialog [name=autoOpen]');
  const before=await toggle.isChecked();
  await toggle.focus();await p.keyboard.press('Space');
  await click('#avDialog [value=save]');await act('solve-config');
  assert.equal(await toggle.isChecked(),!before);
  await p.keyboard.press('Escape');
  await click('#avMain [data-action=editor]');
  await p.waitForFunction(()=>document.querySelector('#editorText').value.includes('Methods'));
  await click('#edBackToProject');
  assert.equal(await p.evaluate(()=>document.activeElement.id),'avMain');
  await p.fill('#avInput','保留当前任务说明');
  await p.keyboard.press('Control+j');
  await click('#avInspector [data-tab=materials]');
  assert.equal(await p.getAttribute('.av-results-open','aria-expanded'),'true');
  assert(await p.isVisible('#avInput'));
  await click('#avInspector [data-file$=".csv"]');
  await p.waitForSelector('#avInspector [data-preview] table');
  assert.equal(await p.inputValue('#avInput'),'保留当前任务说明');
  await p.keyboard.press('Escape');
  assert.equal(await p.getAttribute('.av-results-open','aria-expanded'),'false');
  await p.evaluate(()=>{
    qa.snap['D:/QA/survey'].approvals=[{stage:'scope',valid:true},{stage:'scope',valid:true},{stage:'design',valid:false}];
    electronAPI.getUsageStats=async()=>({
      success:true,totals:{input:0,output:0,tasks:3},daily:{},
      trend:Array.from({length:7},(_,i)=>({date:'2026-01-0'+(i+1),input:0,output:0})),
      tasks:[{status:'completed'},{status:'failed'},{status:'running'}]
    });
  });
  await click('#avProjects [data-project$="/survey"]');await click('#avMain [data-tab=materials]');
  const ratio=()=>p.locator('#avMain meter').evaluate(el=>[el.value,el.max]);
  assert.deepEqual(await ratio(),[1,6]);
  await act('usage');assert.deepEqual(await ratio(),[1,2]);
  assert.match(await txt(),/50%/);
  await p.evaluate(()=>{qa.stats=electronAPI.getUsageStats;electronAPI.getUsageStats=async()=>({success:false,error:'测试读取失败'})});
  await act('refresh-usage');await p.waitForSelector('#avUsageContent :text("测试读取失败")');
  assert(await p.isVisible('#avUsageContent [role=alert]'));
  assert.equal(await p.locator('[data-action=refresh-usage]').count(),1);
  await p.evaluate(()=>{electronAPI.getUsageStats=async()=>({...await qa.stats(),tasks:[]})});
  await act('refresh-usage');await p.waitForSelector('.av-usage-metric');
  assert.equal(await p.locator('#avMain meter').count(),0);
  console.log(desktop?'Electron':'Chrome','controls OK');
}

function measureText(){
  const ctx=document.createElement('canvas').getContext('2d',{willReadFrequently:true});
  const rgb=css=>{
    ctx.clearRect(0,0,1,1);
    ctx.fillStyle=css;
    ctx.fillRect(0,0,1,1);
    return [...ctx.getImageData(0,0,1,1).data];
  };
  const blend=(fg,bg)=>bg.map((v,i)=>Math.round(v+(fg[i]-v)*fg[3]/255));
  const hex=c=>'#'+c.slice(0,3).map(v=>v.toString(16).padStart(2,'0')).join('');
  let min=22,n=0,low=[];
  for(const el of document.querySelectorAll('body *')){
    if(!el.checkVisibility({checkOpacity:true,checkVisibilityCSS:true})||el.closest('option,[inert],:disabled,.av-sr-only,svg'))continue;
    const placeholder=el.matches(':placeholder-shown');
    const content=[...el.childNodes].some(v=>v.nodeType===3&&v.textContent.trim());
    if(!content&&!placeholder&&!el.matches('select,textarea,input:is([type=text],[type=search],[type=number],[type=password])'))continue;
    let fg=rgb(getComputedStyle(el,placeholder?'::placeholder':null).color);
    let bg=[255,255,255,255];
    const layers=[];
    for(let e=el;e;e=e.parentElement){
      const cs=getComputedStyle(e);
      layers.push([rgb(cs.backgroundColor),+cs.opacity]);
      if(e.matches('dialog[open]'))break;
    }
    for(const [base,opacity] of layers.reverse()){
      bg=blend(base,bg);
      fg[3]*=opacity;
    }
    const a=hex(bg),b=hex(blend(fg,bg));
    const ratio=AverisAppearance.contrast(a,b);
    n++;min=Math.min(min,ratio);
    if(ratio<4.5)low.push([ratio.toFixed(3),a,b,el.id||el.className||el.tagName,(el.textContent||el.placeholder||'').slice(0,10)]);
  }
  return {min,n,low};
}

async function design({p,act,click,desktop}) {
  await p.emulateMedia({reducedMotion:'no-preference'});
  await p.goto(url);
  await p.waitForSelector('.av-intro');
  let count=0,min=22;
  async function sample(name){
    for(const theme of ['light','dark','paper','midnight']){
      await p.evaluate(theme=>{
        const A=AverisAppearance,mode=['dark','midnight'].includes(theme)?'dark':'light';
        const palette=A.PRESETS[mode][theme===mode?0:1];
        A.apply({...A.defaults(),mode,[mode]:{...palette,preset:palette.id}});
      },theme);
      const check=await p.evaluate(measureText);
      assert(check.n>8,name);
      assert.deepEqual(check.low,[],name+' '+theme+' '+JSON.stringify(check.low.slice(0,4)));
      min=Math.min(min,check.min);count+=check.n;
    }
  }
  const settle=()=>p.evaluate(()=>Promise.all(document.getAnimations().filter(a=>a.effect.getTiming().iterations===1).map(a=>a.finished.catch(()=>{}))));
  await p.setViewportSize({width:948,height:937});
  const gear=p.locator('[data-action=settings] svg').first();
  const scale=()=>gear.evaluate(el=>Number(getComputedStyle(el).scale));
  await gear.hover();await settle();assert(await scale()>1);
  await p.mouse.down();await settle();assert(await scale()<1);
  await p.mouse.up();await settle();
  const directions=await p.evaluate(()=>{
    const main=document.querySelector('#avMain');
    return ['dashboard','settings'].map(action=>{
      document.querySelector('[data-action='+action+']').click();
      return main.getAnimations().flatMap(a=>a.effect.getKeyframes()[0].transform||[]);
    });
  });
  assert.deepEqual(directions,[['translateX(-14px)'],['translateX(14px)']]);
  await settle();
  assert(await p.locator('#avMain').evaluate(el=>!el.style.opacity&&!el.style.transform));
  const moved=await p.evaluate(()=>{
    const hasMotion=sel=>document.querySelector(sel).getAnimations().some(a=>a.effect.getTiming().duration===215);
    const nav=section=>document.querySelector('[data-section="'+section+'"]').click();
    document.querySelector('[data-pref=mode][data-value=dark]').click();
    const segment=hasMotion('[data-pref=mode] .av-tab-line');
    nav('api');nav('solve');nav('storage');
    const scroll=document.querySelector('.av-s-scroll');
    return [segment,hasMotion('.av-s-nav .av-tab-line'),scroll.scrollWidth-scroll.clientWidth];
  });
  assert.deepEqual(moved,[true,true,0]);await settle();
  assert(await p.locator('[data-section=storage] .av-tab-line').evaluate(el=>getComputedStyle(el).transform==='none'));
  await p.setViewportSize({width:1366,height:768});
  await act('dashboard');await p.emulateMedia({reducedMotion:'reduce'});await settle();
  await sample('home');
  await p.addInitScript(fixture,true);
  await p.goto(url);await p.waitForSelector('.av-continue');await sample('projects');
  await p.evaluate(()=>{
    qa.list=electronAPI.listWorkspaceTasks;
    electronAPI.listWorkspaceTasks=()=>new Promise(resolve=>{qa.failList=()=>resolve({success:false,error:'目录不可用'});});
  });
  await act('reload-projects');
  assert(await p.isVisible('.av-continue')&&await p.isDisabled('[data-action=reload-projects]'));
  await p.evaluate(()=>{electronAPI.listWorkspaceTasks=qa.list;qa.failList();});
  await p.waitForSelector('.av-state[role=alert]');
  assert(await p.isVisible('.av-continue'));await click('.av-state [data-action=reload-projects]');
  await p.fill('#avSearch','找不到的项目');await sample('empty projects');
  await click('.av-list [data-action=clear-project-filters]');
  assert.equal(await p.inputValue('#avSearch'),'');
  assert.equal(await p.evaluate(()=>document.activeElement.id),'avSearch');
  await click('.av-list [data-manage]');await p.fill('#avDialog [name=alias]','保留这个输入');
  await p.evaluate(()=>{qa.store=Storage.prototype.setItem;Storage.prototype.setItem=()=>{throw Error('storage unavailable');};});
  await click('#avDialog [value=save]');
  assert(await p.isVisible('#avDialog[open] [role=alert]'));
  assert.equal(await p.inputValue('#avDialog [name=alias]'),'保留这个输入');
  assert.equal(await p.locator('.av-notice.success').count(),0);await sample('inline error');
  await p.evaluate(()=>{Storage.prototype.setItem=qa.store;});
  await click('#avDialog [value=save]');
  assert.equal(await p.locator('.av-list [data-project]').first().innerText(),'保留这个输入');
  await p.evaluate(()=>{
    const {notice}=AverisNextWorkbench;
    notice('后续操作失败','error');notice('后续操作失败','error');notice('请检查','warning');
  });
  assert.equal(await p.locator('.av-notice').count(),3);await sample('notices');
  assert.equal(await p.locator('.av-notice [role=alert]').innerText(),'后续操作失败');
  for(const tone of ['error','success','warning'])await click('.av-notice.'+tone+' button');
  assert.equal(await p.locator('.av-notice').count(),0);
  await act('new');await click('.av-start-type[data-type=math]');await sample('new');
  await act('save-draft');
  const title=p.locator('#avMain [name=title]');
  assert(await title.evaluate(el=>{
    const error=document.getElementById(el.getAttribute('aria-describedby'));
    return document.activeElement===el && el.closest('label').contains(error) && !!error.textContent;
  }));
  await title.fill('A');
  assert.equal(await title.getAttribute('aria-invalid'),null);
  await click('.av-new-page details summary');
  await click('.av-new-page [name=group]');await p.keyboard.press('Escape');
  assert.equal(await title.inputValue(),'A');
  await p.keyboard.press('Escape');await p.waitForSelector('.av-intro');
  await click('.av-home-nav');await p.waitForSelector('.av-continue');
  await click('[data-list-filter=filter]');await p.keyboard.press('ArrowDown');await p.keyboard.press('Enter');
  assert.equal(await p.evaluate(()=>document.activeElement.dataset.listFilter),'filter');
  await p.selectOption('[data-list-filter=filter]','');
  await act('settings');await sample('appearance');
  const custom=await p.evaluate(()=>{
    const a=AverisAppearance, color={background:'#ffffff',foreground:'#767676',accent:'#78889c'};
    const t=a.tones(color,false);
    return [t['--av-surface'],t['--av-surface-2'],t['--av-blue-soft'],color.background].every(bg=>
      ['--av-blue','--av-text','--av-faint','--av-muted'].every(k=>a.contrast(bg,t[k])>=4.5));
  });
  assert(custom);
  await click('[data-section=connection]');await sample('api');
  assert.equal(await p.locator('.av-s-nav .av-tab-line').evaluate(el=>el.getAnimations().length),0);
  await click('#avProjects [data-project$="/traffic"]');await p.waitForSelector('#avInput');
  await sample('solve');await act('solve-config');await sample('config');
  await p.keyboard.press('Escape');await act('panel');await sample('panel');
  await p.keyboard.press('Escape');
  await p.evaluate(()=>{
    qa.read=electronAPI.readFileContent;
    electronAPI.readFileContent=()=>new Promise(resolve=>{qa.failRead=()=>resolve({success:false,error:'文件暂时不可用'});});
  });
  await click('.av-project-tabs [data-tab=materials]');
  const loading=p.locator('[data-preview] .av-state.loading');
  assert(await loading.isVisible());
  assert.equal(await loading.evaluate(el=>el.getAnimations({subtree:true}).length),0);
  await p.emulateMedia({reducedMotion:'no-preference'});
  assert(await loading.evaluate(el=>el.getAnimations({subtree:true}).some(a=>a.animationName==='av-spin')));
  await p.emulateMedia({reducedMotion:'reduce'});
  await p.evaluate(()=>{electronAPI.readFileContent=qa.read;qa.failRead();});
  await p.waitForSelector('[data-preview] [role=alert]');await sample('preview error');
  await click('[data-act=retry-preview]');await p.waitForSelector('[data-preview] pre');
  await click('.av-i-file[data-file$=".csv"]');await p.locator('.av-table td').first().focus();
  await sample('selected cell');await click('.av-i-file');
  await p.fill('[data-filter]','找不到的文件');await p.fill('[data-filter]','交通量');
  assert.equal(await p.locator('[data-act=clear-filter]').count(),0);
  await p.fill('[data-filter]','找不到的文件');await click('[data-act=clear-filter]');
  assert.equal(await p.inputValue('[data-filter]'),'');
  await click('[data-act=rename]');await p.fill('#avDialog [name=alias]','赛题原文');
  await p.evaluate(()=>{Storage.prototype.setItem=()=>{throw Error('storage unavailable');};});
  await click('#avDialog [value=save]');
  assert(await p.isVisible('#avDialog[open] [role=alert]'));
  assert.equal(await p.inputValue('#avDialog [name=alias]'),'赛题原文');
  await p.evaluate(()=>{Storage.prototype.setItem=qa.store;});
  await click('#avDialog [value=save]');
  assert.match(await p.innerText('.av-i-file.selected'),/赛题原文/);
  await click('.av-notice.success button');
  await p.evaluate(()=>{
    qa.work=electronAPI.averisWorkbench;
    electronAPI.averisWorkbench=(action,params)=>action==='projectBackup'
      ?new Promise(resolve=>{qa.cancelBackup=()=>resolve({success:false,cancelled:true});})
      :qa.work(action,params);
  });
  await click('[data-act=backup]');
  assert(await p.isDisabled('[data-act=backup]')&&await p.isVisible('[data-act=backup] .av-loading'));
  await p.evaluate(()=>{qa.cancelBackup();electronAPI.averisWorkbench=qa.work;});
  assert(await p.isEnabled('[data-act=backup]'));
  assert.equal(await p.locator('.av-notice').count(),0);
  await p.evaluate(()=>{electronAPI.averisListRevisions=async()=>({success:false,error:'暂时无法读取历史'});});
  await click('.av-project-tabs [data-tab=versions]');
  await p.waitForSelector('[data-act=load-versions]');
  assert.match(await p.innerText('.av-state[role=alert]'),/暂时无法读取历史/);
  await p.evaluate(()=>{electronAPI.averisListRevisions=async()=>({success:true,revisions:[]});});
  await click('[data-act=load-versions]');await p.waitForSelector('.av-state :text("暂无版本记录")');
  for(const tab of ['materials','conversation','results','versions']){
    await click('.av-project-tabs [data-tab='+tab+']');await sample(tab);
  }
  await click('.av-project-tabs [data-tab=overview]');
  assert.equal(await p.locator('#avMain').evaluate(el=>el.getAnimations().length),0);
  await p.emulateMedia({reducedMotion:'no-preference'});
  await p.fill('#avInput','任务说明');
  await act('solve-config');await settle();
  const group=p.locator('#avDialog [name=group]');
  await group.click();await p.keyboard.press('ArrowDown');await p.keyboard.press('Enter');
  assert.equal(await group.inputValue(),'研究生组');
  await group.click();await p.keyboard.press('Escape');
  assert(await p.isVisible('#avDialog[open]'));
  const toggle=p.locator('#avDialog [name=autoOpen]');
  const initial=await toggle.isChecked();
  await toggle.focus();await p.keyboard.press('Space');await settle();
  assert.equal(await toggle.isChecked(),!initial);
  assert.equal(await toggle.evaluate(el=>getComputedStyle(el,'::before').translate),initial?'none':'16px');
  const closing=await p.evaluate(()=>{
    const dialog=document.querySelector('#avDialog');
    dialog.querySelector('.av-dismiss').click();
    return [dialog.open,document.activeElement.dataset.action,dialog.getAnimations().some(a=>a.transitionProperty==='opacity')];
  });
  assert.deepEqual(closing,[false,'solve-config',true]);
  await act('solve-config');await settle();
  assert.equal(await toggle.isChecked(),initial);
  assert.equal(await group.inputValue(),'本科组');
  await p.keyboard.press('Escape');await settle();
  await click('.av-stages button:nth-of-type(2)');
  await p.setViewportSize({width:1024,height:720});await settle();
  const rail=await p.evaluate(()=>{
    const toggle=document.querySelector('[data-action=sidebar]'),side=document.querySelector('#avSidebar');
    const measure=()=>[toggle.getBoundingClientRect().left,document.querySelector('.av-task').getBoundingClientRect().top,side.getBoundingClientRect().right];
    const frames=[measure()];
    toggle.click();
    const slide=side.getAnimations().find(a=>a.transitionProperty==='margin-left');
    for(const ms of [40,100,180]){slide.currentTime=ms;frames.push(measure());}
    toggle.click();frames.push(measure());
    return frames;
  });
  assert(rail.every(([x,y])=>x===rail[0][0] && y===rail[0][1]));
  assert(rail[0][2]>rail[1][2] && rail[1][2]>rail[2][2] && rail[2][2]>rail[3][2]);
  assert(Math.abs(rail[4][2]-rail[3][2])<1);
  await settle();
  await p.keyboard.press('Control+b');await settle();assert(!await p.isVisible('#avSidebar'));
  await p.keyboard.press('Control+k');
  assert.equal(await p.evaluate(()=>document.activeElement.id),'avSearch');
  await p.keyboard.press('Control+b');
  assert.equal(await p.evaluate(()=>document.activeElement.dataset.action),'sidebar');
  await p.setViewportSize({width:640,height:720});await settle();
  await p.keyboard.press('Control+k');await settle();
  assert.equal(await p.getAttribute('[data-action=sidebar]','aria-expanded'),'true');
  assert(await p.evaluate(()=>document.elementFromPoint(560,150).matches('.av-body')));
  await p.mouse.click(560,150);await settle();assert(!await p.isVisible('#avSidebar'));
  await p.setViewportSize({width:1366,height:768});await settle();
  assert(!await p.isVisible('#avSidebar'));
  await act('sidebar');await settle();
  await p.keyboard.press('Control+j');await settle();
  await click('#avInspector [data-tab=materials]');
  await click('#avInspector [data-act=close]');
  assert(await p.evaluate(()=>document.activeElement.classList.contains('av-results-open')));
  await p.keyboard.press('Control+j');await settle();
  assert(await p.isVisible('#avInspector [data-tab=results]'));
  await p.locator('#avInspector [data-act=close]').hover();await p.waitForSelector('#avHint');
  await p.keyboard.press('Escape');await settle();
  await p.waitForFunction(()=>!document.querySelector('#avInspector').firstChild);
  assert.equal(await p.locator('#avHint').count(),0);
  assert.equal(await p.inputValue('#avInput'),'任务说明');
  await p.emulateMedia({reducedMotion:'reduce'});
  await act('editor');await p.waitForSelector('#editorText');await sample('editor');
  for(const id of ['edImage','edTable','edCite','edRef']){
    await click('#'+id);await sample(id);await p.keyboard.press('Escape');
  }
  await click('#edConsoleToggle');
  await p.locator('#edLogFile').setInputFiles({name:'main.log',mimeType:'text/plain',buffer:Buffer.from('error: main.tex:3: Undefined control sequence\n! Undefined control sequence.\nl.3 \\bad')});
  await click('#edIssues button');assert.equal(await p.locator('#edIssues button').count(),1);
  await sample('compile errors');await click('#edConsoleToggle');
  await click('#edSettingsBtn');await click('#edEngine');await p.keyboard.press('Escape');
  assert(await p.isVisible('#edSettings'));
  await p.keyboard.press('Escape');assert.equal(await p.evaluate(()=>document.activeElement.id),'edSettingsBtn');
  await click('#edBackToProject');await act('library');await p.waitForSelector('#chartLibrary[open]');await sample('library');
  console.log(desktop?'Electron':'Chrome','motion, focus and contrast OK',count,'samples, minimum',min);
}

async function navigation({p,click,act,desktop}){
  await p.addInitScript(fixture,true);
  await p.goto(url);await p.waitForSelector('.av-continue');
  await p.evaluate(()=>Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{qa.copied=text;}}}));
  const press=key=>p.keyboard.press(key),menu=p.locator('#avContextMenu'),tip=p.locator('#avHint');
  const inside=el=>el.evaluate(e=>{
    const r=e.getBoundingClientRect();
    return r.left>=0&&r.top>=0&&r.right<=innerWidth&&r.bottom<=innerHeight;
  });
  const active=async(sel,text)=>{
    const tab=p.locator(sel+' [role=tab]:focus');
    assert.equal(await tab.innerText(),text);
    assert(await tab.evaluate(el=>el.ariaSelected==='true'&&!!document.getElementById(el.getAttribute('aria-controls'))));
    assert.equal(await p.locator(sel+' [tabindex="0"]').count(),1);
  };
  const project=p.locator('.av-list [data-project]').first();
  await project.click({button:'right'});assert(await inside(menu));
  await press('End');assert.match(await p.innerText('[role=menuitem]:focus'),/管理项目/);
  await press('Escape');assert(await project.evaluate(el=>el===document.activeElement));
  await press('Shift+F10');await press('ArrowDown');await press('Enter');
  await p.waitForSelector('.av-i-file');
  const files=p.locator('.av-i-file');
  await files.nth(1).click({button:'right'});
  await click('[role=menuitem]:text("复制相对路径")');
  assert.equal(await p.evaluate(()=>qa.copied),'数据/交通量.csv');
  assert.equal(await files.first().getAttribute('aria-current'),'true');
  await files.nth(1).click({button:'right'});await click('[role=menuitem]:text("预览文件")');
  const cell=p.locator('.av-table td').last();
  await cell.click({button:'right'});assert(await inside(menu));
  await cell.evaluate(el=>{
    const preview=el.closest('.av-i-preview');
    preview.style.translate='0 -4px';
    el.closest('.av-i-content').dispatchEvent(new Event('scroll'));
    preview.style.removeProperty('translate');
  });
  await click('[role=menuitem]:text("复制整列")');
  assert.equal(await p.evaluate(()=>qa.copied),'车流量\n14\n19');
  await cell.focus();await press('Shift+F10');await press('ArrowDown');await press('Enter');
  assert.equal(await p.evaluate(()=>qa.copied),'8\t19');
  await press('Shift+F10');await menu.waitFor();
  await p.locator('.av-i-content').evaluate(el=>{el.scrollTop=el.scrollTop?0:100;});
  await menu.waitFor({state:'detached'});
  await p.locator('.av-project-tabs .active').focus();
  await press('End');await active('.av-project-tabs','版本');
  await press('ArrowRight');await active('.av-project-tabs','求解工作台');
  await click('.av-history summary');await click('.av-project-tabs [data-tab=materials]');
  await press('Home');assert(await p.isVisible('.av-history[open]'));
  await p.fill('#avInput','保留我的任务说明');
  assert(await p.locator('#avInput').evaluate(el=>el.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true}))));
  await act('panel');await click('.av-i-tabs [data-tab=materials]');await active('.av-i-tabs','资料');
  await p.fill('#avInspector [data-filter]','交通');
  await p.locator('.av-i-tabs .active').focus();await press('ArrowRight');await active('.av-i-tabs','版本');
  await press('ArrowLeft');await active('.av-i-tabs','资料');
  assert.equal(await p.inputValue('#avInspector [data-filter]'),'交通');
  await press('Escape');assert.equal(await p.inputValue('#avInput'),'保留我的任务说明');
  await p.locator('.av-results-open').hover();await tip.waitFor();
  assert.equal(await tip.locator('kbd').innerText(),'Ctrl+J');assert(await inside(tip));
  await press('Escape');assert.equal(await tip.count(),0);
  await act('settings');await click('[data-section=connection]');await p.fill('#avMain [name=key]','local-fixture');
  await p.locator('.av-s-nav [data-section=connection]').focus();
  await press('ArrowRight');await active('.av-s-nav','API 配置');
  await press('End');await active('.av-s-nav','诊断与日志');await press('Home');
  assert.equal(await p.inputValue('#avMain [name=key]'),'local-fixture');
  assert.equal(await p.getAttribute('#avMain [name=key]','type'),'password');
  await press('Escape');await act('editor');await p.waitForSelector('#editorText');
  await p.locator('#edTabFiles').focus();await press('ArrowRight');await active('.ed-side-tabs','大纲');
  await p.locator('#editorText').focus();await press('Alt+F10');await press('End');
  assert.equal(await p.evaluate(()=>document.activeElement.id),'edRef');
  await press('ArrowLeft');await press('ArrowLeft');
  assert.equal(await p.evaluate(()=>document.activeElement.id),'edImage');
  assert.equal(await p.locator('.ed-tb-scroll button[tabindex="0"]').count(),1);
  await tip.waitFor();assert.match(await tip.innerText(),/图片/);
  await press('Escape');assert.equal(await p.evaluate(()=>document.activeElement.id),'editorText');
  console.log(desktop?'Electron':'Chrome','tab focus, toolbars, contextual commands and hints OK');
}

async function collections({p,click,act,desktop}){
  const settle=()=>p.evaluate(()=>Promise.all(document.getAnimations().filter(a=>a.effect.getTiming().iterations===1).map(a=>a.finished.catch(()=>{}))));
  await p.addInitScript(fixture,true);
  await p.goto(url);await p.waitForSelector('.av-continue');
  await p.evaluate(()=>{
    const extra=Array.from({length:12},(_,i)=>'项目数据列 '+i);
    const csv=['日期','X',...extra,'Y'].join(',')+'\n'+Array.from({length:60},(_,i)=>[i,i+1,...extra.map(()=>12345),i+2].join(',')).join('\n');
    for(let i=0;i<18;i++){
      qa.tasks.push({title:'测试项目 '+i,path:'D:/QA/test-'+i,created:true});
      const name='数据'+i+'.csv',relative='数据/'+name;
      qa.snap['D:/QA/traffic'].files.push({name,relative,size:csv.length});
      qa.contents[relative]=csv;
    }
    electronAPI.averisListRevisions=async()=>({success:true,revisions:['a','b'].map(id=>({id,createdAt:1}))});
    electronAPI.averisRevisionDiff=async(path,id)=>({success:true,changes:{added:[id+'.csv']}});
    Object.defineProperty(navigator,'clipboard',{value:{writeText:async value=>{qa.copied=value;}}});
  });
  await act('reload-projects');await act('toggle-project-list');
  const toggle=p.locator('.av-project-list-toggle'),extra=p.locator('.av-project-extra');
  assert(await toggle.evaluate(el=>el===document.activeElement));
  await toggle.evaluate(el=>{el.click();el.click();el.click();});await settle();
  assert(await extra.evaluate(el=>el.inert&&el.offsetHeight===0));
  await toggle.press('Enter');await settle();
  assert(await extra.evaluate(el=>!el.inert&&el.offsetHeight>0));
  await p.waitForFunction(()=>document.querySelector('.av-project-extra button').getBoundingClientRect().bottom<=document.querySelector('.av-project-list-toggle').getBoundingClientRect().top);
  await p.emulateMedia({reducedMotion:'reduce'});await toggle.press('Enter');
  assert(await extra.evaluate(el=>el.offsetHeight===0&&!el.getAnimations().length));
  await p.emulateMedia({reducedMotion:'no-preference'});
  assert(await p.locator('.av-list-row:not(.av-list-header)').first().evaluate(row=>{
    const r=row.children[2].getBoundingClientRect();
    return !!document.elementFromPoint(r.left+3,r.top+3).closest('[data-project]');
  }));
  await click('.av-continue .av-primary');await p.waitForSelector('#avInput');
  await click('.av-history summary');await settle();await click('.av-stages button:nth-of-type(2)');
  assert(await p.isVisible('.av-history[open]'));
  assert(await p.locator('#avLogRows').evaluate(el=>{
    const send=sequence=>qa.event({type:'agent-block',payload:{projectPath:'D:/QA/traffic',block_type:'tool_result',message:'记录 '+sequence,sequence}});
    for(let i=1;i<=24;i++)send(i);
    el.scrollTop=150;
    const position=()=>el.querySelector('[data-event="20"]').getBoundingClientRect().top;
    const before=position();send(25);
    return el.scrollTop>150&&Math.abs(position()-before)<1;
  }));
  const materials=()=>click('.av-project-tabs [data-tab=materials]');
  await materials();await settle();
  const files=p.locator('.av-i-file'),top=()=>p.locator('.av-i-files').evaluate(el=>el.scrollTop);
  await files.nth(15).scrollIntoViewIfNeeded();const y=await top();assert(y>0);
  await files.nth(15).click();await p.waitForSelector('.av-table td');
  assert.equal(await top(),y);
  assert(await files.nth(15).evaluate(el=>el===document.activeElement&&el.ariaCurrent==='true'));
  await p.selectOption('[data-chart]','bar');await files.nth(15).click();
  assert.equal(await p.inputValue('[data-chart]'),'bar');
  await p.keyboard.press('ArrowDown');await p.keyboard.press('Enter');
  assert.equal(await files.nth(16).getAttribute('aria-current'),'true');
  await p.locator('.av-table td').first().focus();await p.keyboard.press('Control+End');
  assert.equal(await p.innerText('.av-table td:focus'),'61');
  assert(await p.locator('.av-table').evaluate(el=>el.scrollLeft>0&&el.scrollTop>0&&el.querySelector('th').offsetHeight<42));
  await p.keyboard.press('Control+Home');await p.keyboard.press('ArrowRight');
  assert(await p.locator('.av-table').evaluate(el=>{
    const th=el.querySelector('th.current');
    return th.textContent==='X'&&el.querySelectorAll('td[tabindex="0"]').length===1&&
      el.querySelector('td[aria-current=true]').getBoundingClientRect().top>=th.getBoundingClientRect().bottom-1;
  }));
  assert.equal(await p.evaluate(()=>qa.copied),undefined);await p.keyboard.press('Enter');
  assert.equal(await p.evaluate(()=>qa.copied),'1');
  const lastTop=await top();
  await click('.av-project-tabs [data-tab=versions]');
  const versions=p.locator('.av-i-revision summary');
  await versions.first().click();await p.waitForSelector('.av-i-diff code');
  await versions.last().click();await p.waitForSelector('.av-i-revision:last-child .av-i-diff code');
  assert.equal(await p.innerText('.av-i-revision[open] code'),'b.csv');
  await versions.last().press('Enter');assert.equal(await p.locator('.av-i-revision[open]').count(),0);
  await materials();assert.equal(await top(),lastTop);
  await act('library');await p.waitForSelector('#chartLibrary[open]');await settle();
  const card=p.locator('.chart-tile').nth(1);
  await card.hover();assert.equal(await card.getAttribute('aria-pressed'),'false');
  await card.click();assert.equal(await card.getAttribute('aria-pressed'),'true');
  assert(await p.locator('.chart-results').evaluate(el=>{
    const pos=()=>['.chart-library-head','.chart-inspector'].map(s=>document.querySelector(s).getBoundingClientRect().top).join(',');
    const before=pos();el.scrollTop=240;
    return el.scrollTop>0&&pos()===before&&document.querySelectorAll('.chart-tile[aria-pressed=true]').length===1;
  }));
  await p.fill('#chartSearch','图');assert.equal(await p.locator('.chart-results').evaluate(el=>el.scrollTop),0);
  await click('#chartClose');await act('settings');await click('[data-section=connection]');
  await p.evaluate(()=>{electronAPI.averisApiProbe=async()=>({success:true,models:Array.from({length:24},(_,i)=>'model-'+i)});});
  await p.selectOption('#avMain [name=provider]','deepseek');await p.fill('#avMain [name=key]','fixture-key');
  await act('models');await p.waitForSelector('[data-model-id]');await settle();
  const model=p.locator('[data-model-id="model-18"]');
  await model.click();
  assert(await model.evaluate(el=>el===document.activeElement&&el.ariaPressed==='true'&&el.closest('[data-model-list]').scrollTop>0));
  await act('toggle-models');await settle();assert(!await model.isVisible());
  console.log(desktop?'Electron':'Chrome','lists, logs, cells, revisions, cards, models OK');
}

async function panels({p,click,act,desktop}){
  await p.addInitScript(fixture,true);
  await p.goto(url);await click('.av-continue .av-primary');await p.waitForSelector('#avInput');
  await p.evaluate(dataUrl=>{
    const read=electronAPI.readFileContent,set=Storage.prototype.setItem;
    qa.writes=[];
    Storage.prototype.setItem=function(key,value){
      if(key.endsWith('Width'))qa.writes.push([key,value]);
      return set.call(this,key,value);
    };
    electronAPI.readFileContent=path=>path.endsWith('.png')?{success:true,dataUrl:qa.broken?'data:image/png;base64,AAAA':dataUrl}
      :path.endsWith('slow.txt')?new Promise(resolve=>{qa.done=()=>resolve({success:true,text:'old'});}):read(path);
  },'data:image/png;base64,'+fs.readFileSync('assets/editor.png').toString('base64'));
  await click('.av-project-tabs [data-tab=materials]');
  const settle=()=>p.evaluate(()=>Promise.all(document.getAnimations().filter(a=>a.effect.getTiming().iterations===1).map(a=>a.finished.catch(()=>{}))));
  const files='#avFilesMain ',panel='#avInspector ',bar='.av-inspector-resizer',split=files+'.av-split';
  const size=async sel=>Number(await p.getAttribute(sel,'aria-valuenow'));
  async function drag(sel,dx,end='release'){
    const b=await p.locator(sel).boundingBox(),x=b.x+b.width/2,y=b.y+Math.min(b.height/2,110);
    await p.mouse.move(x,y);await p.mouse.down();await p.mouse.move(x+dx,y,{steps:12});
    if(end==='Escape')await p.keyboard.press(end);
    if(end==='blur')await p.evaluate(()=>window.dispatchEvent(new Event('blur')));
    await p.mouse.up();
    assert.equal(await p.locator('.av-resizing,.av-split.dragging').count(),0);
  }
  await p.evaluate(()=>{
    const target=document.querySelector('[data-dropzone=data]'),problem=document.querySelector('[data-dropzone=problem]');
    const dataTransfer=new DataTransfer();
    const fire=(el,type,relatedTarget=null)=>el.dispatchEvent(new DragEvent(type,{bubbles:true,cancelable:true,dataTransfer,relatedTarget}));
    dataTransfer.setData('text/plain','a');
    qa.text=fire(target,'dragover')&&!target.dataset.release;
    for(const name of ['plot.png','slow.txt'])dataTransfer.items.add(new File(['fixture'],name));
    fire(problem,'dragenter');fire(target,'dragover');fire(target,'dragleave',target.querySelector('svg'));
    qa.hint=[problem.hasAttribute('data-release'),target.dataset.release];
    const blocked=!fire(document.body,'drop')&&!target.dataset.release;
    target.disabled=true;fire(target,'dragover');fire(target,'drop');
    qa.blocked=blocked&&!target.dataset.release&&!qa.calls.includes('projectAttach');
    target.disabled=false;fire(target,'drop');
  });
  assert.deepEqual(await p.evaluate(()=>[qa.text,qa.hint,qa.blocked]),[true,[false,'松开添加附件 × 2'],true]);
  await p.waitForSelector('[data-file$="plot.png"]');
  assert.equal(await p.evaluate(()=>qa.calls.filter(action=>action==='projectAttach').length),1);
  await click('[data-file$="slow.txt"]');await p.waitForSelector('[data-preview] [aria-busy=true]');
  await click('[data-file$="plot.png"]');await p.evaluate(()=>qa.done());
  await p.waitForSelector('.av-image-view img');await click('[data-act=zoom-image]');await settle();
  assert(await p.locator('.av-image-view').evaluate(el=>el.scrollLeft>0&&el.scrollTop>0&&el.querySelector('img').width===1805));
  await click('.av-image-view img');await settle();
  assert.equal(await p.getAttribute('[data-act=zoom-image]','aria-pressed'),'false');
  await click('[data-file$=".md"]');await p.evaluate(()=>qa.broken=true);
  await click('[data-file$="plot.png"]');await p.waitForSelector('[data-preview] [role=alert]');
  await p.evaluate(()=>qa.broken=false);await click('[data-act=retry-preview]');await p.waitForSelector('.av-image-view img');await settle();
  const initial=await size(split);
  await drag(split,54);assert.equal(await size(split),initial+54);
  assert.deepEqual(await p.evaluate(()=>qa.writes),[['averis.ui.fileWidth',String(initial+54)]]);
  await drag(split,-35,'blur');assert.equal(await size(split),initial+54);
  await p.locator(split).press('Shift+ArrowRight');assert.equal(await size(split),initial+58);
  await p.keyboard.press('Home');assert.equal(await size(split),234);
  await p.keyboard.press('End');assert.equal(await size(split),Number(await p.getAttribute(split,'aria-valuemax')));
  await p.keyboard.press('Enter');assert.equal(await size(split),initial);
  await act('panel');await settle();
  assert.equal(await p.innerText('.av-project-tabs .active'),'题目与资料');
  await drag(bar,-96);assert.equal(await size(bar),506);
  await drag(bar,72,'Escape');assert.equal(await size(bar),506);
  assert.deepEqual(await p.evaluate(()=>qa.writes.filter(([key])=>key.endsWith('panelWidth'))),[['averis.ui.panelWidth','506']]);
  await click(panel+'[data-tab=materials]');await p.fill(panel+'[data-filter]','plot');
  await click(panel+'[data-file]');await click(panel+'[data-act=zoom-image]');await settle();
  await p.locator(panel+'.av-image-view').evaluate(el=>el.scrollTo(106,88));
  await click(panel+'[data-act=close]');await p.keyboard.press('Control+j');await settle();
  await p.waitForSelector(panel+'.av-image-view.original');
  assert.equal(await p.inputValue(panel+'[data-filter]'),'plot');
  assert.deepEqual(await p.locator(panel+'.av-image-view').evaluate(el=>[el.scrollLeft,el.scrollTop]),[106,88]);
  assert.equal(await p.getAttribute(files+'[data-act=zoom-image]','aria-pressed'),'false');
  await p.locator(bar).dblclick();assert.equal(await size(bar),410);
  await p.keyboard.press('Escape');await settle();assert(!await p.isVisible('#avInspector'));
  await act('editor');await p.waitForSelector('#editorText');await settle();
  const paper='#view-editor .av-split';
  await drag(paper,-64);assert.equal(await size(paper),404);
  const source=await p.inputValue('#editorText');
  const side=p.locator('#edSideToggle'),editor=p.locator('#editorText');
  const width=()=>editor.evaluate(e=>e.clientWidth);
  const original=await width();
  await editor.evaluate(e=>e.setSelectionRange(1,5));
  await side.click();await settle();
  assert.equal(await side.getAttribute('aria-expanded'),'false');
  assert(!await p.isVisible('#edSide'));assert(await width()>original);
  assert.equal(await size(paper),404);
  assert.deepEqual(await editor.evaluate(e=>[e.selectionStart,e.selectionEnd]),[1,5]);
  await editor.press('Control+Shift+o');await settle();
  assert.equal(await side.getAttribute('aria-expanded'),'true');
  assert(await p.locator('#edFind').evaluate(e=>e===document.activeElement));
  await p.fill('#edFind','meth');await side.click();await settle();
  await click('#edPreviewToggle');await settle();assert(!await p.isVisible('#edPreviewCol'));
  await side.press('Enter');await settle();
  assert(await p.isVisible('#edFind'));assert.equal(await p.inputValue('#edFind'),'meth');
  assert(!await p.isVisible('#edPreviewCol'));
  await click('#edPreviewToggle');await settle();assert.equal(await size(paper),404);
  assert.equal(await width(),original);
  const instant=await p.evaluate(()=>{
    const A=AverisAppearance,old=A.load();
    A.apply({...old,material:'performance'});
    const panel=document.getElementById('edSide'),button=document.getElementById('edSideToggle');
    button.click();
    const hidden=!panel.getClientRects().length;
    button.click();
    const restored=panel.getClientRects().length>0;
    A.apply(old);
    return hidden&&restored;
  });
  assert(instant);
  await click('#edConsoleToggle');assert.equal(await p.getAttribute('#edConsoleToggle','aria-expanded'),'true');
  assert.equal(await p.inputValue('#editorText'),source);
  if(!desktop){
    await p.setViewportSize({width:570,height:700});await settle();
    const height=()=>editor.evaluate(e=>e.clientHeight);
    const before=await height();
    await side.click();await settle();assert(await height()>before);
    await click('#edChapter');await settle();assert.equal(await height(),before);
    assert(await p.isVisible('#edFind'));
    assert(!await p.isVisible(paper));await click('#edPreviewToggle');await settle();
    assert(await p.isVisible('#edPreviewClose'));await p.keyboard.press('Escape');await settle();
    assert(!await p.isVisible('#edPreviewCol'));assert.equal(await p.evaluate(()=>document.activeElement.id),'edPreviewToggle');
    await click('#edBackToProject');await p.waitForSelector(files+'[data-preview] img');
    assert(!await p.isVisible(split));
    await p.setViewportSize({width:1366,height:768});await p.waitForSelector(split);
    assert.equal(await size(split),initial);
  }
  console.log(desktop?'Electron':'Chrome','file drops, preview races, image recovery, three splitters and restored panels OK');
}

async function reviewActions({p,click,act,desktop}){
  await p.addInitScript(fixture,true);
  await p.goto(url);
  await p.waitForSelector('[data-action="restore-backup"]');
  await p.evaluate(()=>{
    const work=electronAPI.averisWorkbench;
    const survey=qa.snap['D:/QA/survey'];
    survey.paperTemplate='正大杯';
    survey.files.push({name:'空模板.tex',relative:'论文/空模板.tex',size:35,approvalExcluded:true});
    survey.approvals=['scope','design','collection','analysis','report','delivery'].map(stage=>({stage,valid:true}));
    electronAPI.averisWorkbench=async(name,args)=>{
      if(name==='projectTemplate'){
        if(args.preview)return {success:true,previousVersion:'old',currentVersion:'new',oldChapters:5,newChapters:5};
        qa.upgraded=args.upgrade&&args.paperTemplate==='正大杯';
        return {success:true,backup:'D:/QA/backup'};
      }
      if(name==='reopenStage'){
        qa.reopened=args.stage;
        survey.approvals=survey.approvals.slice(0,4);
        return {success:true,...survey};
      }
      return work(name,args);
    };
  });
  await click('#avProjects [data-project$="/survey"]');
  await click('#avMain [data-tab=materials]');
  await click('#avMain .av-i-approval summary');
  await click('#avMain [data-act=reopen-stage][data-stage=report]');
  await p.waitForFunction(()=>document.querySelector('#avMain meter')?.value===4);
  assert.equal(await p.evaluate(()=>qa.reopened),'report');
  assert.equal(await p.locator('[data-approval-file="论文/空模板.tex"]').count(),0);
  await click('#avMain [data-tab=overview]');
  await act('solve-config');
  await click('#avDialog [data-template-update]');
  await p.waitForFunction(()=>qa.upgraded);
  await click('#avProjects [data-project$="/traffic"]');
  await p.fill('#avInput','复核提交');
  await p.evaluate(async()=>{
    const api=electronAPI,work=api.averisWorkbench;
    await work('connectionSave',{apiBase:'https://fixture.invalid',apiModel:'mock',apiFormat:'anthropic'});
    qa.launches=0;
    api.launchTask=async()=>{qa.launches++;return {success:true}};
    api.averisWorkbench=(name,args)=>{
      if(name==='projectRead'&&document.querySelector('#avMain h1')?.textContent.includes('正在启动'))
        return new Promise(resolve=>{qa.release=()=>resolve(work(name,args))});
      return work(name,args);
    };
  });
  await act('send');await p.waitForFunction(()=>typeof qa.release==='function');
  await click('.av-home-nav[data-action=dashboard]');
  await click('#avBackground[data-action=view-check]');
  await p.evaluate(async()=>{qa.release();await new Promise(resolve=>setTimeout(resolve,100))});
  assert.equal(await p.evaluate(()=>qa.launches),0);
  assert.match(await p.innerText('#avMain'),/重新检查前不会启动/);
  console.log(desktop?'Electron':'Chrome','reopen survey, preview template upgrade and view paused request OK');
}

async function projectReview({p,click,act,desktop}){
  await p.addInitScript(fixture,true);
  await p.goto(url);
  await p.waitForSelector('[data-action="restore-backup"]');
  await p.evaluate(()=>{
    const snapshot=qa.snap['D:/QA/traffic'];
    const round=(id,label,mean)=>({runId:id,status:'finished',startedAt:new Date().toISOString(),artifacts:[
      {relative:'求解/指标.csv',size:11,tables:[{sheet:'',columns:[{label,mean,count:12}]}]}]});
    snapshot.history=[round('run-recent','距离 (km)',2),round('run-first','距离 (m)',1000)];
    snapshot.run=snapshot.history[0];
    snapshot.files.push({relative:'数据/原表.xlsx',size:3000,name:'原表.xlsx'});
    const work=electronAPI.averisWorkbench;
    electronAPI.averisWorkbench=(name,args)=>name==='systemMetrics'?Promise.resolve({success:true,cpu:31,totalBytes:8*1024**3,usedBytes:3*1024**3}):work(name,args);
    const read=electronAPI.readFileContent;
    electronAPI.readFileContent=async path=>path.endsWith('.xlsx')?{success:true,sheets:{
      上海:'区,数量\n甲,4\n乙,2',北京:'区,数量\n甲,10\n"乙\n""分区""\t北",20',
      计时:'日期,工时 (h)\n20241231,0.25\n20250101,0.5',分钟:'日期,工时 (min)\n20241231,360\n20250101,720'
    },sheetTypes:{计时:['date','elapsed'],分钟:['date','number']}}:read(path);
  });
  await click('#avProjects [data-project$="/traffic"]');
  await p.waitForFunction(()=>document.querySelector('#avSystem')?.textContent.includes('31%'));
  await click('.av-history > summary');
  await act('compare-runs');
  assert.match(await p.innerText('#avRunDelta'),/差值 1（12 \/ 12/);
  await click('.av-project-tabs [data-tab=materials]');
  await click('[data-file$=".xlsx"]');
  await p.waitForSelector('[data-sheet] [data-rows]');
  assert.match(await p.innerText('[data-sheet]'),/甲\s*4/);
  await p.selectOption('select[aria-label="选择工作表"]','1');
  assert.match(await p.innerText('[data-sheet]'),/甲\s*10/);
  await p.evaluate(()=>Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{qa.copied=text;}}}));
  await click('[data-sheet] [data-result-action=copy]');
  const copied=await p.evaluate(()=>qa.copied);
  const table=require('../client/ui-next/results').parse('copied.tsv',copied);
  assert.deepEqual(table,{head:['区','数量'],rows:[['甲','10'],['乙\n"分区"\t北','20']]});
  await p.selectOption('select[aria-label="选择工作表"]','2');
  await click('[data-sheet] [data-result-action=pin]');
  await p.selectOption('select[aria-label="选择工作表"]','3');
  const elapsed=await p.innerText('[data-sheet] [data-compare]');
  assert.match(elapsed,/工时 \(h\) → 工时 \(min\)\s+540\s+540\s+0/);
  assert.doesNotMatch(elapsed,/日期|20245666/);
  await click('[data-act=disk-rename]');
  assert.match(await p.innerText('#avDialog'),/磁盘文件名/);
  await click('#avDialog button[value=cancel]');
  console.log(desktop?'Electron':'Chrome','run comparison, system metrics, workbook sheets and physical rename dialog OK');
}

async function charts({p,click,act,desktop}){
  await p.addInitScript(fixture,true);
  await p.goto(url);await click('.av-continue .av-primary');await p.waitForSelector('#avInput');
  await p.evaluate(()=>{
    qa.contents['数据/交通量.csv']='时刻,流量,预测,速度,无配对\n1,40,41,60,\n2,48,47,,\n3,,40,59,8\n4,57.30,51,38,\n4,26,22,77,\n5,37,41,52,\n6,48,50,44,';
    electronAPI.getUsageStats=async()=>({success:true,totals:{input:84,output:35,tasks:2},tasks:[],daily:{},
      trend:Array.from({length:7},(_,i)=>({date:'2026-02-0'+(i+1),input:12,output:5}))});
  });
  const settle=()=>p.evaluate(()=>Promise.all(document.getAnimations().filter(a=>a.effect.getTiming().iterations===1).map(a=>a.finished.catch(()=>{}))));
  const point=(series,i)=>p.locator('.av-plot [data-series='+series+'] circle').nth(i);
  const tip=p.locator('.av-readout'),plot=p.locator('.av-plot'),pin=async()=>tip.innerText();
  const coords=async el=>{const b=await el.boundingBox();return [b.x+b.width/2,b.y+b.height/2];};
  await click('.av-project-tabs [data-tab=materials]');await click('[data-file$=".csv"]');
  await p.selectOption('[data-fit]','2');await p.selectOption('[data-link]','3');await settle();
  assert.match(await p.innerText('[data-metrics]'),/6 \/ 7/);
  assert.equal((await p.getAttribute('.av-plot [data-series=y] path','d')).match(/M/g).length,2);
  await p.locator('.av-chart-tools').evaluate(el=>el.scrollIntoView({block:'start'}));
  const [x,y]=await coords(point('y',2));
  await p.mouse.move(x+3,y+1);await tip.waitFor();
  assert.match(await pin(),/第 4 行/);assert.match(await pin(),/57\.30/);
  assert.equal(await p.locator('.av-guide i').count(),3);
  await p.mouse.move(...await coords(point('link',2)));assert.match(await pin(),/第 5 行/);
  assert.equal(await p.locator('.av-traced').evaluate(el=>el.sectionRowIndex),4);
  await p.mouse.move(2,20);assert(!await tip.isVisible());
  await p.mouse.move(...await coords(point('y',1)));assert.match(await pin(),/—/);
  await p.mouse.click(x,y);await p.mouse.move(2,20);assert.match(await pin(),/已锁定/);
  const fit='.av-legend [data-key=fit]';await click(fit);
  assert.equal(await p.getAttribute(fit,'aria-pressed'),'false');assert.doesNotMatch(await pin(),/预测/);
  assert.equal(await p.getAttribute('.av-legend [data-key=y]','aria-disabled'),'true');
  const h=await plot.evaluate(el=>el.clientHeight);
  await p.locator('[data-zoom]').press('End');await settle();
  assert.equal(await p.innerText('[data-reset]'),'400%');
  assert(await plot.evaluate((el,h)=>el.scrollHeight===h&&el.scrollWidth===4*el.clientWidth,h));
  assert(Math.abs((await coords(point('y',2)))[0]-x)<1.5);
  assert.equal(await p.getAttribute('.av-plot [data-series=fit]','opacity'),'0');
  if(!desktop){
    const wait=p.waitForEvent('download');await click('[data-result-action=export]');
    const svg=fs.readFileSync(await (await wait).path(),'utf8');
    assert.match(svg,/速度/);assert.doesNotMatch(svg,/data-series="fit"|var\(--av-|av-readout|NaN|Infinity/);
  }
  const left=()=>plot.evaluate(el=>el.scrollLeft),before=await left();
  await p.mouse.move(x,y);await p.mouse.down();await p.mouse.move(x-52,y,{steps:4});await p.mouse.up();
  assert(Math.abs((await left())-before-52)<1.5);
  await click('[data-reset]');assert.equal(await left(),0);await click(fit);
  await p.mouse.move(x,y);await p.keyboard.down('Alt');await p.mouse.wheel(0,-80);await p.keyboard.up('Alt');
  await p.waitForFunction(()=>document.querySelector('[data-zoom]').value==='125');
  assert(Math.abs((await coords(point('y',2)))[0]-x)<1.5);
  await plot.focus();await p.keyboard.press('0');await p.keyboard.press('End');assert.match(await pin(),/第 7 行/);
  await p.keyboard.press('Enter');await p.keyboard.press('ArrowLeft');assert.match(await pin(),/锁定.*第 6 行/);
  await p.keyboard.press('Escape');assert(!await tip.isVisible());
  await p.mouse.move(12,15);await p.locator('[data-rows] tbody tr').nth(3).locator('td').first().focus();
  assert.match(await pin(),/第 4 行/);await p.keyboard.press('ArrowUp');assert(!await tip.isVisible());
  await p.selectOption('[data-link]','error');await p.selectOption('[data-chart]','dots');await settle();
  await p.locator('.av-chart-tools').evaluate(el=>el.scrollIntoView({block:'start'}));
  await p.mouse.move(...await coords(point('link',2)));assert.match(await pin(),/-6\.3/);
  await p.selectOption('[data-chart]','bar');await settle();
  assert.equal(await p.locator('.av-plot [data-series] path').count(),3);
  await p.selectOption('[data-link]','4');
  assert.equal(await p.inputValue('[data-link]'),'');
  assert.equal(await p.locator('.av-plot [data-series] path').count(),2);
  await act('library');await click('#chartExpand');await p.waitForSelector('#chartDetail[open]');await settle();
  await p.keyboard.press('ArrowRight');assert.match(await p.innerText('#chartDetail output'),/甲组 38/);
  await click('#chartDetail [data-key="1"]');assert.doesNotMatch(await p.innerText('#chartDetail output'),/乙组/);
  await p.keyboard.press('Escape');assert(await p.isVisible('#chartLibrary[open]'));await click('#chartClose');
  await act('usage');await p.waitForSelector('.av-usage-column');await p.locator('.av-usage-column').first().focus();
  assert.match(await p.innerText('.av-usage-chart-card header p'),/输入 12.*输出 5/);
  await click('.av-usage-legend [data-key=output]');assert.equal(await p.locator('.av-usage-chart .av-usage-output:visible').count(),0);
  assert.equal(await p.locator('.av-usage-chart .av-usage-input:visible').count(),7);
  console.log(desktop?'Electron':'Chrome','linked chart, gaps, duplicate X, anchor, panning, keyboard, legend, library and usage OK');
}

// A fixed, locally compiled three-page paper. Never run TeX on project inputs.
async function writing({p,act,click,desktop}){
  const cwd=path.join(dir,'paper'),stem='proof-'+process.pid;
  const source='\\documentclass{article}\n\\begin{document}\n\\section{Data}\nSample\n\\newpage\n\\section{Model}\n\\subsection{Loss}\nError\n\\newpage\n\\section{Checks}\nTest\n\\end{document}';
  fs.writeFileSync(path.join(cwd,stem+'.tex'),source);
  execFileSync('tectonic',['--untrusted','--only-cached','--keep-intermediates',stem+'.tex'],
    {cwd,windowsHide:true,timeout:20000,env:{...process.env,TECTONIC_CACHE_DIR:cwd}});
  const pdf=path.join(cwd,stem+'.pdf'),aux=path.join(cwd,stem+'.aux');
  const toc=fs.readFileSync(aux,'utf8');
  assert.match(toc,/\\@abspage@last\{3\}/);
  await p.addInitScript(fixture,true);await p.goto(url);await click('.av-continue .av-primary');
  await p.waitForSelector('#avInput');
  await p.evaluate(({source,pdf,toc})=>{
    qa.contents['论文/main.tex']=source;qa.contents['论文/main.aux']=toc;
    electronAPI.writeGetFileTree=async path=>({success:true,tree:{children:[{type:'directory',name:'论文',children:[
      {name:'main.tex',path:path+'/论文/main.tex'},{name:'main.pdf',path:pdf},{name:'main.aux',path:path+'/论文/main.aux'},
      {name:'part.tex',path:path+'/论文/part.tex'}]}]}});
    electronAPI.checkPdfValid=async()=>true;
    qa.contents['论文/part.tex']='\\subsection{Imported}\n\\input{main}';
  },{source,pdf,toc});
  await act('editor');await p.waitForSelector('#edPage[max="3"]');
  const ta=p.locator('#editorText'),page=()=>p.inputValue('#edPage'),heading=()=>p.innerText('#edChapter');
  const frame=()=>p.getAttribute('#editorPreview iframe','src');
  const select=async term=>ta.evaluate((el,term)=>{el.focus();const i=el.value.indexOf(term);el.setSelectionRange(i,i+term.length);},term);
  await click('#edTabOutline');await click('.ol-item:has-text("Loss")');
  assert.equal(await page(),'2');assert.match(await frame(),/#page=2&/);
  await p.keyboard.press('Alt+ArrowDown');assert.equal(await heading(),'Checks');assert.equal(await page(),'3');
  await click('#edPaging [data-step="-1"]');assert.equal(await heading(),'Model');
  await click('#edFollow');await click('.ol-item:has-text("Checks")');assert.equal(await page(),'2');
  await click('#edFollow');assert.equal(await page(),'3');
  await click('#edChapter');await p.fill('#edFind','loss');await p.keyboard.press('Enter');
  assert.equal(await heading(),'Loss');assert.equal(await page(),'2');
  await p.evaluate(pdf=>{
    const fail=electronAPI.directCompile;
    electronAPI.directCompile=async()=>{electronAPI.directCompile=fail;return {success:true,pdfPath:pdf};};
    qa.frames=[];
    const observer=new MutationObserver(records=>records.forEach(r=>r.addedNodes.forEach(el=>{
      if(el.tagName==='IFRAME')qa.frames.push(el.src);
    })));
    observer.observe(document.querySelector('#editorPreview'),{childList:true});
  },pdf);
  await click('#edCompile');await p.waitForFunction(()=>qa.frames.length);
  assert.deepEqual(await p.evaluate(()=>qa.frames),[await frame()]);assert.match(await frame(),/#page=2&/);
  await click('#edConsoleToggle');
  await p.evaluate(()=>qa.frame=document.querySelector('#editorPreview iframe'));
  await click('#edPdfFull');assert.match(await p.getAttribute('#edFullPane iframe','src'),/#page=2&/);
  await p.keyboard.press('Escape');
  assert(await p.isHidden('#edFull'));
  await select('Error');await p.keyboard.press('Alt+=');
  assert.equal(await p.inputValue('#edMathInput'),'Error');await p.keyboard.press('Escape');
  assert.equal(await ta.inputValue(),source);assert.equal(await p.evaluate(()=>document.activeElement.id),'editorText');
  await click('#edMath');await click('.ed-modes label:nth-child(3)');await click('#edSymbols button:first-child');
  assert.equal(await p.inputValue('#edMathInput'),'\\frac{Error}{b}');
  await p.keyboard.press('Control+Enter');
  assert((await ta.inputValue()).includes('\\begin{equation}\n\\frac{Error}{b}\n\\end{equation}'));
  assert.match(await p.innerText('#edPdfNote'),/源码已修改/);
  await ta.press('Control+z');assert.equal(await ta.inputValue(),source);
  assert.equal(await ta.evaluate(el=>el.value.slice(el.selectionStart,el.selectionEnd)),'Error');
  await ta.press('Control+y');assert.match(await ta.inputValue(),/\\frac/);
  await click('#edCompile');await p.waitForSelector('#edLog .lg-err button');
  assert(await p.evaluate(()=>qa.frame===document.querySelector('#editorPreview iframe')));
  await click('#edLog .lg-err button');assert.match(await p.innerText('#edCursor'),/^3 行/);
  await click('#edConsoleToggle');await p.fill('#edFind','');
  await ta.fill('A test paragraph. '.repeat(260)+'\n\\section{End}\n'+'line\n'.repeat(100));
  await click('.ol-item:has-text("End")');
  assert(await ta.evaluate(el=>el.scrollTop>0&&Math.abs(el.scrollHeight-document.querySelector('#edGutter').scrollHeight)<2));
  await ta.fill('\\section{Intro}\n\\input{part}\n\\section{Last}');
  await p.waitForSelector('.ol-item:has-text("Imported")');
  assert.deepEqual(await p.locator('.ol-item span').allTextContents(),['Intro','Imported','Last']);
  await click('.ol-item:has-text("Imported")');assert.match(await ta.inputValue(),/Intro/);
  await ta.press('Control+s');await p.waitForFunction(()=>document.querySelector('#edSaveState').textContent==='已保存');
  await click('.ol-item:has-text("Imported")');await p.waitForFunction(()=>document.querySelector('#editorText').value.includes('Imported'));
  assert.equal(await p.locator('.ol-item').count(),3);
  console.log(desktop?'Electron':'Chrome','navigation, wrapped lines, included files, math history, PDF targeting and failed compile OK');
}

async function authoring({p,desktop,click,act}){
  await p.addInitScript(fixture,true);await p.goto(url);
  await click('.av-continue .av-primary');await p.waitForSelector('#avInput');
  await p.evaluate(image=>{
    const read=electronAPI.readFileContent,tree=electronAPI.writeGetFileTree;
    electronAPI.writeGetFileTree=async path=>{
      const r=await tree(path),files=r.tree.children[0].children;
      for(const name of ['plot.png','refs.bib','part.tex'])files.push({name,path:path+'/论文/'+name});
      r.tree.children.push({type:'directory',name:'数据',children:qa.snap[path].files.filter(f=>f.name==='logo.png').map(f=>({name:f.name,path:path+'/'+f.relative}))});
      return r;
    };
    qa.contents['论文/refs.bib']='@article{test, title={Series {A}}, author="Test Author", year=2024}';
    qa.contents['论文/part.tex']='\\section{Next}\\label{sec:part}';
    electronAPI.readFileContent=(file,options)=>file.endsWith('.png')?Promise.resolve({success:true,dataUrl:image}):read(file,options);
  },'data:image/png;base64,'+fs.readFileSync('assets/logo.png').toString('base64'));
  await act('editor');await p.waitForFunction(()=>document.querySelector('#editorText').value.includes('Methods'));
  const ta=p.locator('#editorText'),modal=p.locator('#edObject'),value=()=>ta.inputValue();
  const place=async (term,offset=0)=>ta.evaluate((el,[term,offset])=>{
    const i=el.value.indexOf(term);if(i<0)throw Error(term);
    el.focus();el.setSelectionRange(i+offset,i+offset);
  },[term,offset]);
  const cancel=async()=>{await p.keyboard.press('Escape');await modal.waitFor({state:'hidden'})};
  const done=async()=>{await click('#edConfirm');await modal.waitFor({state:'hidden'})};
  const cell=(r,c)=>p.locator('#edGrid input[data-r="'+r+'"][data-c="'+c+'"]');
  const draft=paper.replace('Averis','\\input{part}\n% \\label{ignore}\n\\label{sec:intro}\nAveris');
  await ta.fill(draft);await place('Averis');await click('#edImage');await p.selectOption('#edPickImage','0');
  await p.waitForSelector('#edFrame img');await p.fill('#edCaption','Loss & error');await p.fill('#edLabel','sec:intro');
  await click('#edConfirm');assert.match(await p.innerText('#edWarning'),/已存在/);
  await p.fill('#edLabel','fig:loss');await p.locator('#edWidth').press('ArrowLeft');await done();
  const withFigure=await value();
  assert(withFigure.includes('\\usepackage{graphicx}'));assert(withFigure.includes('width=0.79\\linewidth]{plot.png}'));
  assert(withFigure.includes('Loss \\& error'));await ta.press('Control+z');assert.equal(await value(),draft);
  await ta.press('Control+y');await place('Loss');await click('#edImage');
  assert.equal(await p.inputValue('#edCaption'),'Loss & error');await p.fill('#edCaption','Plot');await done();
  assert.equal((await value()).split('\\begin{figure}').length,2);
  await place('Averis');await click('#edTable');await click('#edConfirm');assert.match(await p.innerText('#edWarning'),/表头/);
  const paste=async text=>cell(0,0).evaluate((el,text)=>{
    const data=new DataTransfer();data.setData('text/plain',text);
    el.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}));
  },text);
  await paste('A\tB\n3\t5%');assert.equal(await p.innerText('#edDimensions'),'2 行 × 2 列');
  await click('#edLessCol');assert.equal(await p.evaluate(()=>document.activeElement.id),'edKeep');
  await p.keyboard.press('Escape');assert(await modal.isVisible());assert.equal(await cell(0,0).inputValue(),'A');
  await click('#edLessCol');await click('#edRemove');assert.equal(await cell(0,0).inputValue(),'B');
  await done();await ta.press('Control+z');assert.equal(await value(),withFigure.replace('Loss \\& error','Plot'));
  await click('#edTable');await paste('A\tB\tC\tD\n3\t5%\tQ&R\t6\n1\t2\t3\t4');
  await cell(1,1).focus();assert.equal(await p.inputValue('#edColumn'),'c');
  await p.selectOption('#edColumn','r');await cell(2,3).fill('7');await click('#edMoreRow');await click('#edLessRow');
  await click('#edMoreCol');await click('#edLessCol');await p.fill('#edCaption','Data');
  await p.keyboard.press('Control+Enter');await modal.waitFor({state:'hidden'});
  const t=await value();assert(t.includes('{lrcc}'));assert(t.includes('3 & 5\\% & Q\\&R & 6'));assert(t.includes('1 & 2 & 3 & 7'));
  await place('5\\%');await click('#edTable');assert.equal(await cell(1,1).inputValue(),'5%');
  await cell(1,1).fill('9%');await done();assert((await value()).includes('3 & 9\\% & Q\\&R'));
  await place('Averis');await click('#edCite');await click('#edAdd');await p.fill('#edKey','unused');
  await p.fill('#edBook','Unused item');await p.uncheck('#edAlso');await done();
  await click('#edCite');await click('[data-edit]');await click('#edDelete');await click('#edKeep');
  assert.equal(await p.inputValue('#edKey'),'unused');await click('#edDelete');await click('#edRemove');
  await modal.waitFor({state:'hidden'});assert(!(await value()).includes('thebibliography'));
  await place('\\end{document}');await click('#edCite');await click('#edAdd');await p.fill('#edKey','first');
  await p.fill('#edBook','First item');await done();
  assert((await value()).includes('\\cite{first}\n\\begin{thebibliography}'));await ta.press('Control+z');
  await place('Averis');await click('#edCite');await click('#edAdd');await p.fill('#edKey','alpha');
  await p.fill('#edBook','Example source, 2024.');await done();
  assert((await value()).includes('\\cite{alpha}Averis'));assert((await value()).includes('\\bibitem{alpha} Example source'));
  await ta.press('Control+z');assert(!(await value()).includes('alpha'));await ta.press('Control+y');
  await place('Averis');await click('#edCite');await click('[data-edit]');assert(await p.isHidden('#edDelete'));
  await p.fill('#edBook','Updated source');await done();assert((await value()).includes('\\bibitem{alpha} Updated source'));
  await place('Averis');await click('#edRef');assert.equal(await p.locator('[data-choose]:has-text("ignore")').count(),0);
  await p.fill('#edSearch','fig:loss');await p.keyboard.press('Enter');await p.selectOption('#edCommand','pageref');await done();
  assert((await value()).includes('\\pageref{fig:loss}Averis'));
  await place('fig:loss}Averis');await click('#edRef');await click('[data-choose]:has-text("sec:part")');await done();
  assert((await value()).includes('\\pageref{sec:part}Averis'));
  await ta.fill(paper.replace('\\end{document}','\\bibliography{refs}\n\\end{document}'));
  await place('Averis');await click('#edCite');await click('[data-choose]:has-text("Test Author")');await done();
  assert((await value()).includes('\\cite{test}Averis'));
  await place('Averis');await click('#edImage');await p.locator('#edUpload').setInputFiles('assets/logo.png');
  await p.waitForSelector('#edFrame img');await cancel();assert(!(await p.evaluate(()=>qa.calls.includes('projectAttach'))));
  await click('#edImage');await p.locator('#edUpload').setInputFiles('assets/logo.png');await p.waitForSelector('#edFrame img');await done();
  assert((await value()).includes('{../数据/logo.png}'));
  const custom='\\begin{table}\\begin{tabular}{p{5em}}custom\\end{tabular}\\end{table}';
  await ta.fill(custom);await place('custom');await click('#edTable');
  assert(await p.isHidden('#edConfirm'));await cancel();assert.equal(await value(),custom);
  console.log(desktop?'Electron':'Chrome','paper figures, TSV edit, bibliography, linked BibTeX, references, attachment and custom layout guards OK');
}

async function publishing({p,click,act,desktop}){
  await p.addInitScript(fixture,true);await p.goto(url);
  await click('.av-continue .av-primary');await p.waitForSelector('#avInput');
  await p.evaluate(()=>{
    qa.events=[];qa.contents['论文/part.tex']='Heading\nIncluded text';
    const tree=electronAPI.writeGetFileTree;
    electronAPI.writeGetFileTree=async path=>{
      const r=await tree(path);
      r.tree.children[0].children.push({name:'part.tex',path:path+'/论文/part.tex'});
      return r;
    };
    electronAPI.writeFileContent=async(path,text)=>{
      qa.events.push('write');
      if(qa.hold)await new Promise(r=>qa.release=r);
      qa.contents['论文/main.tex']=text;
      return {success:true};
    };
    electronAPI.directCompile=async(...args)=>{
      qa.events.push('compile');qa.args=args;
      return {success:false,error:'./main.tex:3: Undefined control sequence.\nl.3 \\bad\n! Missing $ inserted.\nl.4 x_y\nerror: part.tex:2: Error in included file\n'+'detail\n'.repeat(50)};
    };
  });
  await act('editor');const ta=p.locator('#editorText'),summary=()=>p.innerText('#edSummary');
  await p.waitForFunction(()=>document.querySelector('#editorText').value.includes('Methods'));
  const status=text=>p.waitForFunction(s=>document.querySelector('#edStatus').textContent===s,text);
  const events=()=>p.evaluate(()=>qa.events);
  await p.evaluate(()=>qa.hold=true);
  await ta.fill(paper);await ta.press('Control+s');await p.waitForFunction(()=>qa.release);
  await ta.press('Control+b');await ta.press('Control+b');
  assert(await p.isDisabled('#btnEditorExport'));assert(await p.isDisabled('#edCompile'));
  await p.evaluate(()=>{qa.hold=false;qa.release()});await status('编译失败');
  assert.deepEqual(await events(),['write','compile']);
  assert.deepEqual(await p.evaluate(()=>qa.args),['D:/QA/traffic/论文/main.tex','D:/QA/traffic',false,'xelatex']);
  assert.equal(await p.locator('#edIssues button').count(),3);
  await ta.press('F8');assert.match(await p.innerText('#edCursor'),/^3 行/);
  await ta.press('F8');assert.match(await p.innerText('#edCursor'),/^4 行/);
  await ta.press('Shift+F8');assert.match(await p.innerText('#edCursor'),/^3 行/);
  await click('#edRawToggle');assert.match(await p.innerText('#edHistory'),/detail/);
  await click('#edRawToggle');await click('#edIssues button[data-line="2"]');
  await p.waitForFunction(()=>document.querySelector('#editorText').value.includes('Included text'));
  assert.match(await p.innerText('#edCursor'),/^2 行/);
  assert.equal(await p.innerText('#edReportAction'),'返回主文件');
  await click('#edReportAction');await status('主文件已打开');
  await p.evaluate(()=>{qa.events=[];qa.hold=true;qa.release=null});
  await ta.fill(paper+' A');await ta.press('Control+s');await p.waitForFunction(()=>qa.release);
  await ta.fill(paper+' B');await p.evaluate(()=>{qa.hold=false;qa.release()});
  await p.waitForFunction(()=>qa.contents['论文/main.tex'].endsWith(' A'));
  assert.equal(await p.innerText('#edSaveState'),'未保存');
  await p.evaluate(()=>{electronAPI.averisCreateRevision=async()=>({success:false,error:'快照失败'})});
  await click('#edCompile');await status('保存失败');
  assert.deepEqual(await events(),['write']);assert.equal(await ta.inputValue(),paper+' B');
  await p.evaluate(()=>{electronAPI.averisCreateRevision=async()=>({success:true})});
  await click('#edRetrySave');await p.waitForFunction(()=>qa.contents['论文/main.tex'].endsWith(' B'));
  await status('已保存');assert.equal(await summary(),'源码已保存');
  assert.match(await p.innerText('#edSavedAt'),/^\d\d:\d\d:\d\d$/);
  await p.evaluate(pdfPath=>{
    qa.events=[];
    electronAPI.directCompile=async()=>{qa.events.push('compile');return {success:true,pdfPath}};
    electronAPI.checkPdfValid=async()=>{qa.events.push('check');return !qa.invalid};
    electronAPI.averisDownloadPdf=async()=>{qa.events.push('copy');return {success:true,path:'D:/QA/main.pdf'}};
    electronAPI.openInFinder=async path=>{qa.opened=path};
  },path.join(dir,'paper','proof-'+process.pid+'.pdf'));
  await click('#edCompile');await status('编译成功');
  await p.evaluate(()=>{qa.old=document.querySelector('#editorPreview iframe');qa.invalid=true});
  await click('#edCompile');await status('编译失败');
  assert(await p.evaluate(()=>qa.old&&qa.old===document.querySelector('#editorPreview iframe')));
  assert.match(await summary(),/编译失败/);
  await click('#edPdfDownload');await p.keyboard.press('Escape');
  await click('#edPdfDownload');await click('#edStaleDialog [value=previous]');await status('PDF 导出失败');
  assert.deepEqual(await events(),['compile','check','compile','check','check']);
  await p.evaluate(()=>{qa.invalid=false;qa.events=[]});await ta.fill(paper+' C');
  await click('#edPdfDownload');await click('#edStaleDialog [value=update]');await status('PDF 已导出');
  assert.deepEqual(await events(),['write','compile','check','copy']);
  await click('#edReportAction');assert.equal(await p.evaluate(()=>qa.opened),'D:/QA/main.pdf');
  await p.evaluate(()=>{
    qa.events=[];
    electronAPI.averisExportWord=async()=>{qa.events.push('word');throw Error('文件正被使用')};
  });
  await ta.fill(paper+' D');await click('#btnEditorExport');await status('Word 导出失败');
  await p.evaluate(()=>electronAPI.averisExportWord=async()=>{qa.events.push('word');return {success:true,path:'D:/QA/out.docx'}});
  await click('#edReportAction');await status('Word 已导出');await click('#edReportAction');
  assert.equal(await p.evaluate(()=>qa.opened),'D:/QA/out.docx');
  assert.deepEqual(await events(),['write','word','word']);
  await click('#edAutosave');await ta.fill(paper+' E');await click('#edBackToProject');
  await p.waitForSelector('#avInput');assert.equal(await p.evaluate(()=>qa.contents['论文/main.tex']),paper+' E');
  console.log(desktop?'Electron':'Chrome','save ordering, snapshot guard, F8, cross-file errors, PDF validation and Word retry OK');
}

async function paperPreview({p,act,click}){
  const file=path.join(dir,'paper','proof-'+process.pid);
  await p.goto(url);await p.waitForSelector('.av-intro');await act('editor');
  const ta=p.locator('#editorText'),picker=p.locator('#edLocalPdf'),page=()=>p.inputValue('#edPage');
  const source='\\section{Data}\n'+'observations\n'.repeat(80)+'\\section{Checks}\n'+'results\n'.repeat(30);
  await ta.fill(source);await ta.press('Control+Home');await click('#edTabOutline');
  await p.waitForSelector('.ol-item:has-text("Checks")');
  await picker.setInputFiles([file+'.pdf',file+'.aux']);await p.waitForSelector('#edPage[max="3"]');
  await ta.evaluate(el=>el.scrollTop=el.scrollHeight);
  await p.waitForFunction(()=>document.querySelector('#edPage').value==='3');
  assert.equal(await ta.evaluate(el=>el.selectionStart),0);
  const src=()=>p.getAttribute('#editorPreview iframe','src'),before=await src();
  await picker.setInputFiles({name:'bad.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-bad')});
  await p.waitForSelector('.av-notice:has-text("PDF 文件不完整")');assert.equal(await src(),before);
  await picker.setInputFiles(file+'.pdf');
  await p.waitForFunction(()=>document.querySelector('#edPage').value==='1');
  await click('.ol-item:has-text("Checks")');await p.fill('#edPage','3');await click('#edPin');
  await click('#edPaging [data-step="-1"]');assert.equal(await page(),'2');
  await click('.ol-item:has-text("Checks")');assert.equal(await page(),'3');
  await ta.press('Control+End');await ta.press('Alt+=');
  await p.fill('#edMathInput','a-b');await click('#edApply');
  assert.equal(await ta.inputValue(),source+'\\(a-b\\)');
  await ta.press('Control+End');await ta.press('Alt+=');await click('.ed-modes label:nth-child(2)');
  await p.fill('#edMathInput','x^2');await click('#edApply');assert((await ta.inputValue()).endsWith('\\[\nx^2\n\\]'));
  await ta.press('Control+s');await click('#edBackToProject');await act('editor');
  assert.equal(await p.locator('#editorPreview iframe').count(),0);
  assert((await ta.inputValue()).endsWith('\\[\nx^2\n\\]'));
  await click('#edConsoleToggle');
  await p.locator('#edLogFile').setInputFiles({name:'sample.log',mimeType:'text/plain',buffer:Buffer.from('main.tex:2: Missing $ inserted.\nother.tex:3: error')});
  await p.waitForSelector('#edIssues button:disabled');await ta.press('F8');
  assert.match(await p.innerText('#edCursor'),/^2 行/);
  await click('#edAutosave');await ta.fill(source);
  assert.equal(await p.innerText('#edSaveState'),'等待保存');
  await p.waitForFunction(()=>document.querySelector('#edSaveState').textContent==='已保存到浏览器');
  assert(await p.evaluate(src=>Object.values(localStorage).includes(src),source));
  console.log('Chrome local PDF, bad file, manual link, scroll, formula at end, local errors and autosave OK');
}

async function paperEntry({p,click,act,desktop}){
  await p.addInitScript(fixture,true);
  await p.goto(url);await click('.av-continue .av-primary');await p.waitForSelector('#avInput');
  await p.evaluate(()=>{
    qa.writes=[];
    Object.assign(electronAPI,{
      writeGetFileTree:async path=>{
        const files=path.endsWith('/survey')?['first.tex','second.tex']:qa.writes;
        return {success:true,tree:{children:files.map(name=>({name,path:path+'/'+name}))}};
      },
      pathExists:async()=>false,createFolder:async()=>({success:true}),
      writeFileContent:async(path,text)=>{
        const name=path.split('\\').pop();qa.writes.push(name);qa.contents[name]=text;
        return {success:true};
      }
    });
  });
  await act('editor');await p.waitForSelector('#edManualCreateTex');
  const focused=()=>p.evaluate(()=>document.activeElement.id);
  await click('#edManualCreateTex');
  assert.equal(await focused(),'edNewName');
  await p.keyboard.press('Escape');
  await p.waitForSelector('#edNewName',{state:'hidden'});assert.equal(await focused(),'edManualCreateTex');
  await click('#btnEdNew');await p.waitForSelector('#edNewName');
  await p.keyboard.press('Escape');assert.equal(await focused(),'btnEdNew');
  await click('#edTabOutline');await click('#edSideToggle');await p.waitForSelector('#edSide',{state:'hidden'});
  await click('#edManualCreateTex');await p.mouse.move(0,0);
  await p.waitForSelector('#edNewName');assert.equal(await focused(),'edNewName');
  assert(await p.isVisible('#fileTree'));assert.equal(await p.inputValue('#edNewName'),'论文.tex');
  await p.locator('#edSide').evaluate(el=>Promise.all(el.getAnimations({subtree:true}).map(a=>a.finished)));
  assert.deepEqual((await p.evaluate(measureText)).low,[]);
  await p.keyboard.press('Enter');await p.waitForSelector('#editorText');
  assert.deepEqual(await p.evaluate(()=>qa.writes),['论文.tex']);
  assert.match(await p.inputValue('#editorText'),/^\\documentclass/);
  await click('#edTabOutline');await click('#edSideToggle');await click('#edBackToProject');
  await click('#avProjects [data-project$="/survey"]');
  await p.waitForSelector('#avProjects [data-project$="/survey"][aria-current=page]');
  await act('editor');await p.waitForSelector('#fileTree .tree-file');
  assert.deepEqual(await p.locator('#fileTree .tf-name').allTextContents(),['first.tex','second.tex']);
  assert.equal(await p.getAttribute('#edSideToggle','aria-expanded'),'true');
  console.log(desktop?'Electron':'Chrome','paper creation, escape, contrast and main file choice OK');
}

async function auditUI({p,click,desktop}){
  await p.emulateMedia({reducedMotion:'no-preference'});
  await p.goto(url);await p.waitForSelector('.av-intro');
  const cta=p.locator('.av-start-type b').first();
  assert.doesNotMatch(await cta.evaluate(e=>getComputedStyle(e).transitionProperty),/\b(all|color|background)\b/);
  await cta.hover();
  assert.deepEqual((await p.evaluate(measureText)).low,[]);
  const props=await p.evaluate(()=>{
    const original=window.matchMedia;
    window.matchMedia=q=>q.includes('prefers-reduced-transparency')?{matches:true}:original.call(window,q);
    const A=AverisAppearance;
    A.apply({...A.defaults(),material:'performance'});
    window.matchMedia=original;
    return ['.av-start-type b','#edSide','#edPreviewCol'].map(s=>getComputedStyle(document.querySelector(s)).transitionProperty);
  });
  assert.deepEqual(props,['none','none','none']);
  await p.evaluate(()=>AverisAppearance.apply(AverisAppearance.defaults()));
  await click('.av-side-foot [data-action=editor]');
  const editor=p.locator('#editorText'),side=p.locator('#edSideToggle');
  await editor.fill(Array.from({length:50},(_,i)=>'\\section{Chapter '+(i+1)+'}\nText').join('\n'));
  await editor.press('Control+s');
  await click('#edTabOutline');await p.waitForSelector('#edHeadings button:nth-child(50)');
  assert.match(await p.locator('#edFind').evaluate(e=>getComputedStyle(e).backgroundColor),/^rgb\(/);
  for(const reducedMotion of ['no-preference','reduce']){
    await p.emulateMedia({reducedMotion});
    await editor.press('Control+Home');await p.waitForSelector('#edHeadings button:first-child[aria-current]');
    await side.click();await p.waitForSelector('#edSide',{state:'hidden'});
    await editor.press('Control+End');await p.waitForSelector('#edHeadings button:last-child[aria-current]',{state:'attached'});
    await side.click();
    await p.waitForFunction(()=>{
      const item=document.querySelector('#edHeadings [aria-current]').getBoundingClientRect();
      return item.top>=document.querySelector('#edFind').getBoundingClientRect().bottom&&
        item.bottom<=document.querySelector('#edOutline').getBoundingClientRect().bottom+1;
    });
  }
  await click('#edConsoleToggle');
  for(const [width,height] of [[640,440],[568,320],[390,440],[390,768]]){
    await p.setViewportSize({width,height});
    assert(await editor.evaluate(e=>e.clientHeight>=40),width+' × '+height);
    assert(await p.locator('#edConsoleToggle').evaluate(e=>e.getBoundingClientRect().bottom<=innerHeight));
    await click('#edRawToggle');assert(await editor.evaluate(e=>e.clientHeight>=40));
    await click('#edRawToggle');
    await click('#edConsoleToggle');assert(!await p.isVisible('#edLog'));
    await click('#edConsoleToggle');assert(await p.isVisible('#edLog'));
  }
  console.log(desktop?'Electron':'Chrome','button transitions, performance mode, long outline and short windows OK');
}

(async()=>{
  for(const desktop of [false,true]){
    if(process.argv.includes('--audit')){await run(desktop,paperEntry);await run(desktop,auditUI);continue;}
    if(process.argv.includes('--author')){await run(desktop,authoring);continue;}
    if(process.argv.includes('--paper')){await run(desktop,writing);await run(desktop,publishing);if(!desktop)await run(false,paperPreview);continue;}
    if(process.argv.includes('--project-review')){await run(desktop,projectReview);await run(desktop,reviewActions);continue;}
    if(process.argv.includes('--charts')){await run(desktop,charts);continue;}
    if(process.argv.includes('--panels')){await run(desktop,panels);continue;}
    if(process.argv.includes('--design')){await run(desktop,navigation);await run(desktop,collections);await run(desktop,design);continue;}
    await run(desktop,chatSafety);
    await run(desktop,recovery);
    if(process.argv.includes('--recovery'))continue;
    await run(desktop,controls);
    await run(desktop,preview);
    if(process.argv.includes("--preview"))continue;
    for(const who of ['A','B','C'])await run(desktop,ctx=>scenario(ctx,who));
  }
})().catch(e=>{console.error(e);process.exitCode=1});
