/* SPDX-License-Identifier: AGPL-3.0-only */
(function() {
  'use strict';
  const $=s=>document.querySelector(s), state=window.AverisState;
  let tab='overview', payload=null, refreshTimer, draftTimer, draftEpoch=0, requestEpoch=0, loadedPath='';
  let selectedResult='', initialized=false,restoreSelection=true,preferenceVersion=0;
  let projectLoad=null,loadingPath='';
  const app=()=>window.AverisApp;
  const call=(action,payload)=>Promise.resolve().then(()=>window.electronAPI?.averisWorkbench
    ? window.electronAPI.averisWorkbench(action,payload)
    : browserStore(action,payload));
  function browserStore(action,p={}) {
    const key='averis.wb.'+(action.startsWith('draft')?'drafts':'library');
    if(action==='draftSave') {const all=JSON.parse(localStorage.getItem(key)||'{}');all[p.key]={text:p.text,uploads:p.uploads};localStorage.setItem(key,JSON.stringify(all));return {success:true};}
    if(action==='draftLoad')return {success:true,draft:JSON.parse(localStorage.getItem(key)||'{}')[p.key]||null};
    if(action==='librarySave'){localStorage.setItem(key,JSON.stringify(p.catalog));return {success:true};}
    if(action==='libraryLoad')return {success:true,catalog:JSON.parse(localStorage.getItem(key)||'null'),mediaCount:0};
    return {success:false,error:'该操作需要桌面端'};
  }
  function notice(text,tone='info') {const n=$('#wbNotice');n.hidden=!text;n.textContent=text;n.dataset.tone=tone;}
  const draftKey=()=>state.key(app()?.selected()?.path||app()?.selected()?.id||'new');
  function captureDraft() {
    if(!initialized)return Promise.resolve();
    clearTimeout(draftTimer);
    const key=draftKey(), draft={key,text:$('#chatInput').value,uploads:app()?.uploads()||{problem:[],data:[]}};
    try{localStorage.setItem('averis.draft.journal.'+key,JSON.stringify(draft));}catch(e){notice('草稿临时保存失败：'+e.message,'error');}
    persistDraftProjects();
    return call('draftSave',draft).then(r=>{if(!r.success)throw Error(r.error);}).catch(e=>notice('草稿保存失败，当前窗口已保留：'+e.message,'error'));
  }
  function restoreDraft() {
    const epoch=++draftEpoch,key=draftKey();
    let local=null;try{local=JSON.parse(localStorage.getItem('averis.draft.journal.'+key)||'null');}catch{}
    if(local){$('#chatInput').value=local.text||'';app()?.restoreUploads(local.uploads);}
    const original=$('#chatInput').value;
    call('draftLoad',{key}).then(r=>{
      if(epoch!==draftEpoch||key!==draftKey()||$('#chatInput').value!==original||local)return;
      if(r.success&&r.draft){$('#chatInput').value=r.draft.text||'';app()?.restoreUploads(r.draft.uploads);}
    }).catch(e=>notice('草稿读取失败：'+e.message,'error'));
  }
  function clearDraft() {
    draftEpoch++;clearTimeout(draftTimer);
    const key=draftKey();localStorage.removeItem('averis.draft.journal.'+key);
    call('draftSave',{key,text:'',uploads:{problem:[],data:[]}}).catch(e=>notice(e.message,'error'));
  }
  function persistDraftProjects() {
    const items=(app()?.sessions()||[]).filter(s=>s.draftProject&&!s.real).map(s=>({id:s.id,title:s.title,template:s.template,path:s.path||'',preparedPath:s.preparedPath||'',local:true,draftProject:true,badge:'草稿'}));
    try{localStorage.setItem('averis.draft.projects',JSON.stringify(items));}catch(e){notice(e.message,'error');}
  }
  function element(tag,text,cls) {const n=document.createElement(tag);if(text!=null)n.textContent=text;if(cls)n.className=cls;return n;}
  function button(text,fn,cls='ghost-btn') {const b=element('button',text,cls);b.type='button';b.onclick=fn;return b;}
  function pageTitle(title,description) {const h=element('header',null,'wb-page-head');h.append(element('h1',title));if(description)h.append(element('p',description));return h;}
  function showTab(next) {
    tab=next;selectedResult='';loadedPath='';applyTab();refresh();
    if(tab==='conversation')$('#chatInput').focus();
  }
  function applyTab() {
    const wb=$('#view-workbench');wb.dataset.tab=tab;
    $('#projectPage').hidden=tab==='conversation';
    $('#chatFlow').hidden=tab!=='conversation';$('.composer-wrap').hidden=tab!=='conversation';
    $('#projectTabs').querySelectorAll('button').forEach(b=>{b.setAttribute('aria-current',b.dataset.tab===tab?'page':'false');});
    if(tab==='conversation')app()?.updateChatJump();
  }
  async function reloadProject(force=false) {
    const s=app()?.selected();
    if(!s?.path){requestEpoch++;payload=null;loadedPath='';projectLoad=null;loadingPath='';return;}
    if(!force&&loadedPath===s.path&&payload)return;
    if(!force&&loadingPath===s.path&&projectLoad)return projectLoad;
    const epoch=++requestEpoch,path=s.path,version=preferenceVersion;
    if(loadedPath!==path){payload=null;loadedPath='';}
    loadingPath=path;
    projectLoad=call('projectRead',{path}).then(r=>{
      if(epoch!==requestEpoch||app()?.selected()?.path!==path)return;
      if(!r.success){payload=null;loadedPath='';throw Error(r.error);}
      payload=r;loadedPath=path;
      if(r.template){s.template=r.template;app().setTemplate(r.template);}
      if(r.preferences&&version===preferenceVersion)app().applyProjectPreferences(r.preferences);
    }).finally(()=>{if(epoch===requestEpoch){projectLoad=null;loadingPath='';}});
    return projectLoad;
  }
  function refresh() {
    clearTimeout(refreshTimer);refreshTimer=setTimeout(async()=>{
      if(!initialized||!app())return;
      try{await reloadProject();render();}catch(e){notice('项目读取失败：'+e.message,'error');render();}
    },60);
  }
  function render() {
    const s=app().selected(), cfg=app().config();
    if(payload&&loadedPath!==s?.path)payload=null;
    if(!s&&restoreSelection) {
      const saved=localStorage.getItem('averis.lastProject'),match=app().sessions().find(x=>state.key(x.path||x.id)===state.key(saved));
      if(saved&&match){restoreSelection=false;app().activate(match.id);refresh();return;}
    }
    if(s)restoreSelection=false;
    if(s?.template&&!s.real)cfg.template=s.template;
    const name=s?.title||'开始一个研究项目';
    $('#chatTitle').textContent=name;$('#topProjectChip').textContent=s?.title||'未选择项目';
    $('#wbTarget').textContent=s?.title||'新项目';
    if(s?.path)localStorage.setItem('averis.lastProject',state.key(s.path));
    else if(s)localStorage.setItem('averis.lastProject',s.id);
    const c=window.AVERIS_API_CONFIG||{};
    const runActive=app().chatRunning(), configured=Boolean(c.apiBase&&(c.hasKey||c.apiKey));
    const model=(runActive&&window.AVERIS_RUNNING_MODEL)|| (configured?c.apiModel:'') || '';
    const modelButton=$('#wbComposeModel');
    $('#wbComposeModelLabel').textContent=model||'配置模型';
    modelButton.title=model?(runActive?'本轮模型：':'下次模型：')+model+'（打开模型连接）':'配置模型';
    modelButton.setAttribute('aria-label',modelButton.title);
    $('#wbModel').textContent=model?(runActive?'本轮模型：':'下次模型：')+model:'未配置模型';
    if(!runActive)app().setChatStatus(payload?.run?state.status(payload.run).label:s?.badge||'就绪');
    const page=$('#projectPage');if(tab==='conversation')return;
    page.replaceChildren();
    if(tab==='overview')renderOverview(page,s,cfg);
    if(tab==='materials')renderMaterials(page,s);
    if(tab==='results')renderResults(page,s);
    $('#btnTaskEditor').hidden=true;$('#btnTaskResume').hidden=true;$('#btnTaskVersions').hidden=true;
    $('#taskContext').hidden=true;
    persistDraftProjects();
  }
  function renderOverview(page,s,cfg) {
    const survey=(payload?.template||s?.template||cfg.template)==='正大杯';
    page.append(pageTitle(s?.title||'你的下一个研究项目',s?((survey?'正大杯 / 市场调查':'数学建模')+' · 文件保存在本机'):'从项目开始，把资料、讨论和成果放在一起。'));
    if(!s){const start=element('section',null,'wb-start');start.append(element('h2','先创建项目，再逐步推进'),element('p','选择工作类型并添加材料。创建项目不调用模型。'),button('新建项目',newProject,'primary-btn'));page.append(start);return;}
    const info=state.status(payload?.run), current=app().busy()?'正在处理本轮任务':payload?.run?info.label:s.badge||info.label;
    const status=element('section',null,'wb-summary');status.append(element('h2',current),element('p',app().busy()?'可以停止当前任务；停止确认前不会启动另一轮。':payload?.run?'最近模型：'+(payload.run.model||'未知')+'；质量状态：'+(payload.run.qualityStatus||'待核查'):'项目草稿已就绪。先添加材料或和 Agent 讨论。'));
    const actions=element('div',null,'wb-actions');
    actions.append(button(app().busy()?'查看运行':'进入对话',()=>showTab('conversation'),'primary-btn'),button('添加材料',()=>{showTab('conversation');$('#dataInput').click();}));
    if(s.real)actions.append(button('继续未完成任务',()=>$('#btnTaskResume').click()),button('查看版本',()=>$('#btnTaskVersions').click()));
    for(const action of actions.children)if(app().busy()&&action.textContent!=='查看运行')action.disabled=true;
    status.append(actions);page.append(status);
    if(s.path)page.append(button('刷新项目状态',()=>{loadedPath='';refresh();}));
    const stages=survey?state.survey:state.math;
    const approvals=payload?.approvals||[];
    const timeline=element('section',null,'wb-timeline');timeline.append(element('h2',survey?'项目阶段与确认':'研究流程'));
    const next=stages.find(x=>!approvals.some(a=>a.stage===x.id&&a.valid));
    for(const stage of stages) {
      const receipt=approvals.find(a=>a.stage===stage.id),valid=receipt?.valid;
      const row=element('div',null,'wb-stage');row.dataset.state=valid?'confirmed':receipt?'stale':'pending';
      const text=element('div');text.append(element('h3',stage.label),element('p',valid?'团队已确认材料版本':receipt?'材料已变化，本阶段及下游需要复核':stage.description||'阶段进度以实际运行记录和成果为准'));
      const phase=payload?.lifecycle?.phase, transitions=payload?.lifecycle?.transitions||[];
      const observed=!survey&&transitions.some(t=>t.from===stage.id&&t.kind==='phase');
      row.append(text,element('span',survey?(valid?'已确认':receipt?'待复核':'待确认'):phase===stage.id?'当前阶段':observed?'有执行记录':'未核验','wb-stage-status'));
      if(survey&&s.real&&stage===next)row.append(button('核对材料',()=>showTab('materials')));
      timeline.append(row);
    }
    page.append(timeline);
  }
  function renderMaterials(page,s) {
    page.append(pageTitle('项目资料','区分原始材料、团队确认与历史参考。文件不会因为导入就自动变成正式数据。'));
    const actions=element('div',null,'wb-actions');actions.append(button('添加题目 / 规则',()=>{showTab('conversation');$('#problemInput').click();}),button('添加资料',()=>{showTab('conversation');$('#dataInput').click();}));page.append(actions);
    if(s?.path&&(app().uploads().problem.length||app().uploads().data.length))actions.append(button('仅保存附件，不调用模型',async()=>{
      const sourceKey=draftKey();
      const files=Object.entries(app().uploads()).flatMap(([kind,items])=>items.map(f=>({...f,kind})));
      const r=await call('projectAttach',{path:s.path,files});
      if(!r.success){notice('资料未导入：'+r.error,'error');return;}
      if(draftKey()===sourceKey) {
        app().restoreUploads(state.removeImported(app().uploads(),files));await captureDraft();loadedPath='';refresh();
      } else {
        let draft;try{draft=JSON.parse(localStorage.getItem('averis.draft.journal.'+sourceKey)||'null');}catch{}
        if(!draft)draft=(await call('draftLoad',{key:sourceKey})).draft;
        if(draft){draft={key:sourceKey,text:draft.text||'',uploads:state.removeImported(draft.uploads,files)};localStorage.setItem('averis.draft.journal.'+sourceKey,JSON.stringify(draft));await call('draftSave',draft);}
      }
      notice('资料已保存到「'+s.title+'」，未调用模型。');
    },'primary-btn'));
    for(const action of actions.children)action.disabled=app().busy();
    const files=(payload?.files||[]).filter(f=>/^(题目|数据)\//.test(f.relative)||(!/^求解\/(engines|domain_packs)\//.test(f.relative)&&/\.(md|csv|xlsx|json|pdf)$/i.test(f.name)));
    for(const [kind,list] of Object.entries(app().uploads()))for(const f of list)page.append(element('p',`${f.name}（待发送后导入 / ${kind==='problem'?'题目':'资料'}）`,'wb-pending-file'));
    if(!files.length)page.append(element('p','还没有已导入材料。待发送附件会随下一轮复制到项目目录。','wb-empty'));
    const selected=new Set(), list=element('div',null,'wb-file-list');
    files.forEach(f=>{const row=element('label',null,'wb-file-row'), check=document.createElement('input');check.type='checkbox';check.disabled=!!f.scaffold;check.onchange=()=>check.checked?selected.add(f.relative):selected.delete(f.relative);row.append(check,element('span',f.relative+(f.scaffold?'（模板占位，待补充）':'')),element('small',Math.ceil(f.size/1024)+' KB'));list.append(row);});page.append(list);
    if((payload?.template||s?.template)==='正大杯'&&s?.path&&payload) {
      const next=state.survey.find(st=>!payload.approvals.some(a=>a.stage===st.id&&a.valid));
      if(next){const approve=button('确认「'+next.label+'」材料',async()=>{
        if(app().busy()){notice('请等待本轮任务收尾后确认材料。');return;}
        if(!selected.size){notice('请先勾选本阶段已审阅的真实材料。');return;}
        if(!confirm('确认你已审阅这些材料并同意推进「'+next.label+'」？\n\n'+[...selected].join('\n')))return;
        const r=await call('confirmStage',{path:s.path,stage:next.id,files:[...selected]});
        if(!r.success){notice(r.error,'error');return;}payload=r;showTab('overview');notice('材料确认已记录；材料变化后会提示复核。');
      },'primary-btn');approve.disabled=app().busy();page.append(approve);}
    }
  }
  function renderResults(page,s) {
    page.append(pageTitle('项目成果','查看论文、分析脚本与结果文件；新项目中的模板不是本轮已完成成果，导出前需核查。'));
    const actions=element('div',null,'wb-actions');
    actions.append(button('编辑与预览',()=>app().editor()),button('版本与改动',()=>$('#btnTaskVersions').click()),button('下载成果 ZIP',()=>$('#btnDownloadProject').click()),button('完整项目备份',async()=>{
      if(!s?.path){notice('请先创建本机项目。');return;}
      const r=await call('projectBackup',{path:s.path});if(r.canceled)return;
      notice(r.success?'完整备份已保存：'+r.path:'备份失败：'+r.error,r.success?'info':'error');
    }));page.append(actions);
    for(const action of actions.children)action.disabled=app().busy()||(!s?.real&&action.textContent!=='完整项目备份');
    const files=(payload?.files||[]).filter(f=>{
      if(/^题目\//.test(f.relative)||/^求解\/(engines|domain_packs)\//.test(f.relative))return false;
      if(/^数据\//.test(f.relative)&&!/^result[^/]*\.(csv|xlsx|xls)$/i.test(f.name))return false;
      if(/\.(ttf|otf|cls|sty|bat|dll|pyd|node)$/i.test(f.name))return false;
      return true;
    });
    if(!files.length)page.append(element('p','还没有真实成果。运行结束后，会在这里看到实际文件。','wb-empty'));
    const list=element('div',null,'wb-file-list');
    files.forEach(f=>list.append(button(f.relative,()=>{selectedResult=f.relative;previewFile(page,s,f);},'wb-file-row')));page.append(list);
  }
  async function previewFile(page,s,f) {
    let previous=page.querySelector('.wb-file-preview');if(previous)previous.remove();
    const box=element('section',null,'wb-file-preview');box.append(element('h2',f.name),element('small','修改时间：'+f.modified));page.append(box);
    const full=s.path.replace(/[\\/]+$/,'')+'/'+f.relative;
    if(/\.(md|txt|json|csv|tex|py|js)$/i.test(f.name)&&f.size<400000&&window.electronAPI?.readFileContent) {
      const r=await window.electronAPI.readFileContent(full);if(selectedResult!==f.relative)return;
      box.append(element('pre',r.success?r.text:r.error));
    }
    box.append(button('打开本地文件',()=>window.electronAPI?.openInFinder(full)));
  }
  function newProject() {
    if(app().busy()){notice('请先停止并等待当前任务收尾。');return;}
    $('#newProjectDialog').showModal();$('#newProjectName').focus();
  }
  function showResources() {
    app()?.view('resources');
  }
  async function loadConnection() {
    if(!window.electronAPI?.averisWorkbench)return;
    let r=await call('connectionLoad');
    const old=window.AVERIS_API_CONFIG||{};
    if(!r.connection&&old.apiKey&&old.apiBase)r=await call('connectionSave',old);
    if(r.connection){window.AVERIS_API_CONFIG=r.connection;localStorage.setItem('averis.api.config',JSON.stringify(r.connection));$('#setApiKey').value='';$('#setApiKey').placeholder='密钥已安全保存；留空保留';$('#setApiBase').value=r.connection.apiBase;$('#setApiModel').value=r.connection.apiModel;$('#setApiFormat').value=r.connection.apiFormat;app().refreshConfig();}
    else if(!r.success)notice(r.error,'error');
  }
  function onRunEvent(ev) {
    if(ev.type==='prepared'||ev.type==='started') {loadedPath='';payload=null;persistDraftProjects();}
    if(ev.type==='error')setTimeout(captureDraft,0);
    if(ev.type==='started'){window.AVERIS_RUNNING_MODEL=window.AVERIS_API_CONFIG?.apiModel;notice('运行已启动，文件保存在当前项目。');}
    if(['done','error','team-review','stopped'].includes(ev.type)){loadedPath='';payload=null;notice(ev.type==='stopped'?'任务已停止，已有文件和对话保留。':ev.type==='team-review'?'本轮结束，等待队员核对。':ev.type==='error'?'本轮未完成，已有成果保留。':'执行结束，请核对成果。',ev.type==='error'?'error':'info');}
    refresh();
  }
  window.AverisWorkspace={refresh,captureDraft,restoreDraft,clearDraft,onRunEvent,showTab,showResources,call,
    discussion:()=>$('#wbAction')?.value==='discussion',
    requiredEnvironment:()=>$('#wbAction')?.value==='discussion'||app()?.config()?.template==='正大杯'?[]:['python','latex','pandoc']};
  document.addEventListener('DOMContentLoaded',()=>setTimeout(()=>{
    // The active shell owns project selection, drafts and chat persistence.
    if(window.AverisNextWorkbench)return;
    initialized=true;
    const attachments=$('#wbAttachMenu'), attachToggle=attachments.querySelector('summary');
    attachments.querySelectorAll('button').forEach(btn=>btn.addEventListener('click',()=>{
      attachments.open=false;attachToggle.focus({preventScroll:true});
    },true));
    document.addEventListener('click',e=>{if(attachments.open&&!attachments.contains(e.target))attachments.open=false;});
    attachments.addEventListener('keydown',e=>{
      if(e.key==='Escape'&&attachments.open){e.stopPropagation();attachments.open=false;attachToggle.focus();}
    });
    $('#wbComposeModel').onclick=()=>app()?.view('models');
    window.addEventListener('resize',()=>app()?.updateChatJump());
    setInterval(()=>{if(app()?.busy()){loadedPath='';refresh();}},2500);
    $('#projectTabs').onclick=e=>{if(e.target.dataset.tab)showTab(e.target.dataset.tab);};
    $('#btnNewTask').addEventListener('click',e=>{e.stopImmediatePropagation();newProject();},true);
    $('#newProjectClose').onclick=()=>$('#newProjectDialog').close();
    $('#newProjectForm').onsubmit=async e=>{
      e.preventDefault();const name=$('#newProjectName').value.trim();if(!name)return;
      const submit=e.target.querySelector('[type=submit]');if(submit.disabled)return;submit.disabled=true;submit.textContent='正在创建…';
      try {
        const type=$('input[name="projectType"]:checked').value;
        const r=window.electronAPI?.averisWorkbench?await call('projectCreate',{title:name,template:type}):{success:true,path:''};
        if(!r.success)throw Error(r.error);
        if(app().createDraft(name,type,r.path)){$('#newProjectDialog').close();tab='overview';applyTab();refresh();notice('项目已创建。可以先保存资料，不必调用模型。');}
      }catch(error){let n=$('#newProjectForm [role=alert]');if(!n){n=element('p',null);n.setAttribute('role','alert');e.target.append(n);}n.textContent='创建失败：'+error.message;}
      finally{submit.disabled=false;submit.textContent='创建项目';}
    };
    $('#chatInput').addEventListener('input',()=>{clearTimeout(draftTimer);draftTimer=setTimeout(captureDraft,350);});
    for(const input of ['#problemInput','#dataInput'])$(input).addEventListener('change',()=>setTimeout(captureDraft,0));
    for(const row of ['#attachRowProblem','#attachRowData'])$(row).addEventListener('click',()=>setTimeout(captureDraft,0));
    window.addEventListener('beforeunload',captureDraft);
    $('#navResources').onclick=()=>{showResources();window.AverisCharts?.open();};
    const settingsBar=element('nav',null,'wb-settings-tabs');settingsBar.append(button('模型连接',()=>app().view('models')),button('用量与偏好',()=>app().view('me')));
    $('#view-models .models-scroll').prepend(settingsBar);
    const second=settingsBar.cloneNode(true);second.children[0].onclick=()=>app().view('models');second.children[1].onclick=()=>app().view('me');$('#view-me .me-scroll').prepend(second);
    $('#btnAvatar').addEventListener('click',()=>app().view('models'));
    for(const id of ['btnToggleSessions','btnCollapseSessions'])$('#'+id).addEventListener('click',e=>{
      if(innerWidth>760)return;
      e.stopImmediatePropagation();const panel=$('.session-panel');
      panel.toggleAttribute('data-user-open');$('#view-workbench').classList.remove('sessions-collapsed');
      panel.removeAttribute('inert');
    },true);
    $('#sessionList').addEventListener('click',()=>{if(innerWidth<=760)$('.session-panel').removeAttribute('data-user-open');});
    for(const event of ['change','click'])$('#cfgDrawer').addEventListener(event,()=>{
      if(document.body.classList.contains('av-next'))return;
      const s=app().selected();if(!s?.path)return;
      preferenceVersion++;
      setTimeout(()=>call('projectPreferences',{path:s.path,preferences:app().config()}).then(r=>{if(!r.success)notice(r.error,'error');}),0);
    });
    $('#btnTaskEditor').textContent='编辑与预览';
    try{app().draftSessions(JSON.parse(localStorage.getItem('averis.draft.projects')||'[]'));}catch{}
    loadConnection().catch(e=>notice(e.message,'error'));restoreDraft();applyTab();refresh();
  },0));
})();
