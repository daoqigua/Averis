'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'ui-next/workbench.js'), 'utf8')
  .replace(/\}\)\(window,document\);\s*$/, 'window.__test={state,defaultTaskMode,activateProject,loadRunState,loadChat,onRunEvent,saveChat,launchTaskNow,runPreflight,renderHome,renderNew,renderProjects,toggleProjectFavorite,projectStatusKey,stopTask,submitTask,startProject,handleAction};})(window,document);');

function deferred() { let resolve, reject; const promise = new Promise((a,b) => { resolve=a; reject=b; }); return { promise, resolve, reject }; }
const decode = value => String(value).replace(/&(amp|lt|gt|quot|#39);/g, (_, entity) => ({amp:'&',lt:'<',gt:'>',quot:'"','#39':"'"})[entity]);
class FakeElement {
  constructor(id = '', doc = null, tag = 'div') {
    this.tagName=tag.toUpperCase(); this.ownerDocument=doc; this.parentElement=null; this.childNodes=[];
    this.attributes={}; this.dataset={}; this.listeners={}; this.hidden=false; this.disabled=false; this.checked=false;
    this.id=id; this.value=''; this.scrollTop=0; this.scrollLeft=0; this.selectionStart=0; this.selectionEnd=0; this._naturalScrollHeight=54;
    this.style={setProperty(name,value){this[name]=value;},removeProperty(name){delete this[name];}};
    this.classList={
      add:(...names)=>{this.className=[...new Set([...this.className.split(/\s+/).filter(Boolean),...names])].join(' ');},
      remove:(...names)=>{this.className=this.className.split(/\s+/).filter(name=>!names.includes(name)).join(' ');},
      contains:name=>this.className.split(/\s+/).includes(name),
      toggle:(name,force)=>{const enabled=force===undefined?!this.classList.contains(name):Boolean(force);this.classList[enabled?'add':'remove'](name);return enabled;}
    };
  }
  get id() { return this.attributes.id||''; }
  set id(value) { if(value)this.attributes.id=String(value);else delete this.attributes.id; }
  get className() { return this.attributes.class||''; }
  set className(value) { this.attributes.class=String(value); }
  get name() { return this.attributes.name||''; }
  set name(value) { this.attributes.name=String(value); }
  get inert() { return this.hasAttribute('inert'); }
  set inert(value) { if(value)this.attributes.inert='';else delete this.attributes.inert; }
  get children() { return this.childNodes.filter(node=>node instanceof FakeElement); }
  get firstElementChild() { return this.children[0]||null; }
  get lastElementChild() { return this.children.at(-1)||null; }
  get isConnected() { return this===this.ownerDocument?.body||Boolean(this.parentElement?.isConnected); }
  get input() { return this.querySelector('#avInput'); }
  get textContent() { return this.childNodes.map(node=>typeof node==='string'?node:node.textContent).join(''); }
  set textContent(value) { this.childNodes=[String(value)]; }
  get innerHTML() { return this.childNodes.map(node=>typeof node==='string'?node:node.outerHTML).join(''); }
  set innerHTML(html) {
    this.replaceChildren();
    const stack=[this], tags=/<\/?[a-z][^>]*>|[^<]+/gi, voidTags=new Set(['input','img','br','hr','meta','link']);
    for (const token of String(html).match(tags)||[]) {
      if(token.startsWith('</')) {if(stack.length>1)stack.pop();continue;}
      if(!token.startsWith('<')) {stack.at(-1).childNodes.push(decode(token));continue;}
      const [,tag,raw]=token.match(/^<([\w-]+)([\s\S]*?)\/?\s*>$/)||[];
      if(!tag)continue;
      const node=new FakeElement('',this.ownerDocument,tag);
      for(const match of raw.matchAll(/([:\w-]+)(?:="([^"]*)"|'([^']*)'|([^\s=<>`]+))?/g))node.setAttribute(match[1],decode(match[2]??match[3]??match[4]??''));
      stack.at(-1).appendChild(node);
      if(!voidTags.has(tag.toLowerCase())&&!/\/\s*>$/.test(token))stack.push(node);
    }
  }
  get outerHTML() { return `<${this.tagName.toLowerCase()}${Object.entries(this.attributes).map(([name,value])=>` ${name}="${String(value).replace(/"/g,'&quot;')}"`).join('')}>${this.innerHTML}</${this.tagName.toLowerCase()}>`; }
  setAttribute(name,value) {
    value=String(value);this.attributes[name]=value;
    if(name.startsWith('data-'))this.dataset[name.slice(5).replace(/-([a-z])/g,(_,letter)=>letter.toUpperCase())]=value;
    if(name==='value')this.value=value;
    if(['hidden','disabled','checked','open'].includes(name))this[name]=true;
  }
  getAttribute(name) { return this.attributes[name]??null; }
  hasAttribute(name) { return Object.hasOwn(this.attributes,name); }
  removeAttribute(name) { delete this.attributes[name];if(['hidden','disabled','checked','open'].includes(name))this[name]=false; }
  matches(selector) {
    return selector.split(',').some(part=>{
      let value=part.trim();
      if(value.includes(':hover')||value.includes(':focus-within'))return false;
      const not=[...value.matchAll(/:not\(([^)]+)\)/g)];
      if(not.some(match=>this.matches(match[1])))return false;
      value=value.replace(/:not\([^)]+\)/g,'');
      if(value.includes(':checked')&&!this.checked)return false;
      if(value.includes(':enabled')&&this.disabled)return false;
      value=value.replace(/:(?:checked|enabled)/g,'');
      const tag=value.match(/^[a-z][\w-]*/i)?.[0];
      if(tag&&this.tagName!==tag.toUpperCase())return false;
      for(const match of value.matchAll(/#([\w-]+)|\.([\w-]+)|\[([^=\]]+)(?:=["']?([^\]"']*)["']?)?\]/g)) {
        if(match[1]&&this.id!==match[1])return false;
        if(match[2]&&!this.classList.contains(match[2]))return false;
        if(match[3]&&(!this.hasAttribute(match[3])||(match[4]!==undefined&&this.getAttribute(match[3])!==match[4])))return false;
      }
      return true;
    });
  }
  closest(selector) { for(let node=this;node;node=node.parentElement)if(node.matches(selector))return node;return null; }
  contains(node) { return node===this||this.children.some(child=>child.contains(node)); }
  querySelectorAll(selector) {
    const results=[];
    for(const child of this.children) {
      if(selector.split(',').some(part=>{
        const pieces=part.trim().split(/\s+/),last=pieces.pop();
        if(!child.matches(last))return false;
        let parent=child.parentElement;
        for(const piece of pieces.reverse()){while(parent&&!parent.matches(piece))parent=parent.parentElement;if(!parent)return false;parent=parent.parentElement;}
        return true;
      }))results.push(child);
      results.push(...child.querySelectorAll(selector));
    }
    return results;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0]||null; }
  get scrollHeight() { return Math.max(this._naturalScrollHeight,Number.parseFloat(this.style.height)||0); }
  set scrollHeight(value) { this._naturalScrollHeight=Number(value)||0; }
  addEventListener(type,fn) { (this.listeners[type] ||= []).push(fn); }
  appendChild(node) { node.remove();node.parentElement=this;node.ownerDocument=this.ownerDocument;this.childNodes.push(node);return node; }
  append(node) { this.appendChild(node); }
  replaceChildren(...nodes) { for(const child of this.children)child.parentElement=null;this.childNodes=[];for(const node of nodes)this.appendChild(node); }
  remove() { if(this.parentElement){this.parentElement.childNodes=this.parentElement.childNodes.filter(node=>node!==this);this.parentElement=null;} }
  focus() { this.ownerDocument.activeElement=this; }
  select() { this.setSelectionRange(0,this.value.length); }
  scrollIntoView() {}
  getAnimations() { return []; }
  dispatchEvent(event) {
    event.target=this;event.composedPath=()=>{const nodes=[];for(let node=this;node;node=node.parentElement)nodes.push(node);return nodes;};
    for(let node=this;node;node=node.parentElement)for(const handler of node.listeners[event.type]||[])handler(event);
    return !event.defaultPrevented;
  }
  setSelectionRange(a,b) { this.selectionStart=a; this.selectionEnd=b; }
  insertAdjacentHTML(position,html) {
    const fragment=new FakeElement('',this.ownerDocument);fragment.innerHTML=html;
    const nodes=[...fragment.childNodes];
    for(const node of nodes)if(node instanceof FakeElement)node.parentElement=this;
    this.childNodes=position==='afterbegin'?[...nodes,...this.childNodes]:[...this.childNodes,...nodes];
  }
  getBoundingClientRect() { return {width:420}; }
}
class FakeDocument {
  constructor() {
    this.readyState='complete'; this.listeners={};
    this.body=new FakeElement('body',this,'body'); this.activeElement=this.body;
    this.classic=new FakeElement('classic',this); this.classic.className='app-shell';this.body.appendChild(this.classic);
    this.notices=new FakeElement('notices',this); this.notices.className='av-notices';this.body.appendChild(this.notices);
  }
  get root() { return this.getElementById('avShell'); }
  get main() { return this.getElementById('avMain'); }
  get projects() { return this.getElementById('avProjects'); }
  get inspector() { return this.getElementById('avInspector'); }
  addEventListener(type,fn) { (this.listeners[type] ||= []).push(fn); }
  createElement(tag) { return new FakeElement('',this,tag); }
  getElementById(id) { return this.body.querySelector('#'+id)||(id==='view-editor'?this.editor:null); }
  querySelector(selector) { return this.body.matches(selector)?this.body:this.body.querySelector(selector); }
  querySelectorAll(selector) { return this.body.querySelectorAll(selector); }
}
function fixture(overrides={},options={}) {
  const doc=new FakeDocument(), calls=[], timers=new Map(); let timerId=0, eventHandler=null;
    const storage=new Map();
  const api={
    listWorkspaceTasks:async()=>({tasks:[{id:'A',path:'C:/A',name:'Alpha',template:'高教社杯'},{id:'B',path:'C:/B',name:'Beta',template:'正大杯'}]}),
    averisWorkbench:async(action,args)=>{calls.push([action,args]);if(action==='connectionLoad')return{success:true,connection:{hasKey:true,apiBase:'https://fixture/v1',apiModel:'model',apiFormat:'openai'}};if(action==='projectRead')return{success:true,run:{runId:args.path.endsWith('/A')?'run-A':'run-B',status:'finished',sequence:1},sequence:1,approvals:[],files:[]};if(action==='runSnapshot')return{success:true,run:{runId:args.path.endsWith('/A')?'run-A':'run-B',status:'finished',sequence:1},events:[{runId:args.path.endsWith('/A')?'run-A':'run-B',sequence:1,type:'state',payload:{status:'finished'}}],sequence:1};if(action==='draftLoad')return{success:true,draft:null};if(action==='draftSave')return{success:true};return{success:true};},
    averisLoadChat:async()=>({success:true,messages:[]}), averisSaveChat:async(...args)=>{calls.push(['saveChat',args]);return{success:true};},
    onAverisAgentEvent:fn=>{eventHandler=fn;return()=>{};}, launchTask:async()=>({success:true}), abortTask:async()=>({success:true}),getTaskState:async()=>({isRunning:false}),
    ...overrides,
  };
  const media={matches:false,addEventListener(){}};
  const window={electronAPI:api,innerWidth:1200,confirm:()=>true,addEventListener(){},AverisMotion:{enter(){},tabs(){},tabRect(){return null;}},AverisControls:{bind(){},split(){}},AverisState:{survey:[{id:'survey',label:'调研准备',description:'核对调查材料'}]},AverisInspector:{files:snapshot=>(snapshot?.files||[])},AverisApp:{sessions:()=>[],activate(){}},AverisPreflight:{run:async()=>({success:true,connection:{hasKey:true,apiBase:'https://fixture/v1',apiModel:'model',apiFormat:'openai'},checks:[],warnings:[],blockers:[],globalNetwork:true,snapshot:{run:{runId:'run-A',status:'finished'}}})}};
  class FakeEvent {constructor(type,options={}){this.type=type;Object.assign(this,options);}preventDefault(){this.defaultPrevented=true;}stopPropagation(){}}
  const context={window,document:doc,Event:FakeEvent,matchMedia:()=>media,setInterval(){return 1;},location:{search:''},URLSearchParams,localStorage:{getItem:k=>storage.get(k)||null,setItem:(k,v)=>storage.set(k,String(v)),removeItem:k=>storage.delete(k)},crypto:require('node:crypto').webcrypto,console,Date,Promise,Map,Set,Array,Object,String,Number,Math,JSON,Error,RegExp,queueMicrotask, setTimeout:(fn,delay=0)=>{const id=++timerId;if(delay===350){queueMicrotask(fn);return id;}timers.set(id,{fn,delay});return id;},clearTimeout:id=>timers.delete(id)};
  vm.runInNewContext(source,context,{filename:'ui-next/workbench.js'});
  const click=({action,project,tab,favorite,prompt,type}={})=>{
    const attributes=Object.entries({action,project,tab,'project-favorite':favorite,prompt,type}).filter(([,value])=>value!==undefined);
    let button=doc.root.querySelectorAll('button').find(node=>attributes.every(([name,value])=>node.getAttribute('data-'+name)===value));
    if(!button){
      button=new FakeElement('',doc,'button');button.parentElement=doc.root;
      for(const [name,value] of attributes)button.setAttribute('data-'+name,value);
    }
    button.dispatchEvent(new FakeEvent('click'));
  };
  let initialized=false;
  return {doc,window,api,calls,timers,storage,flush:async()=>{
    for(let i=0;i<40;i++)await Promise.resolve();
    if(!initialized){initialized=true;const first=options.openProject===false?null:window.__test.state.projects.find(project=>project.path==='C:/A');if(first){click({project:first.path});for(let i=0;i<40;i++)await Promise.resolve();}}
  },fireTimers:delay=>{for(const [id,t] of [...timers])if(delay==null||t.delay===delay){timers.delete(id);t.fn();}},get event(){return eventHandler;},triggerClick:click,
    triggerChange(element,value) { element.value=value;element.dispatchEvent(new FakeEvent('change',{bubbles:true})); }
  };
}

test('project sidebar shows a short recent set with an explicit expand control, while search reveals matches',async()=>{
  const tasks=Array.from({length:10},(_,index)=>({id:'P'+index,path:'C:/P'+index,name:'Project '+index,template:'高教社杯'}));
  const h=fixture({listWorkspaceTasks:async()=>({tasks})});await h.flush();
  const t=h.window.__test,s=t.state;
  const rows=h.doc.projects.querySelectorAll('.av-project-row');
  assert.equal(rows.length,10,'collapsed rows stay mounted for the expand animation');
  assert.equal(rows.filter(row=>!row.closest('[inert]')).length,5);
  assert.equal(h.doc.projects.querySelector('.av-project-extra').inert,true);
  assert.match(h.doc.projects.innerHTML,/显示其余 5 个项目/);
  assert.match(h.doc.projects.innerHTML,/项目/);
  h.triggerClick({action:'toggle-project-list'});
  assert.equal(s.projectsExpanded,true);
  assert.equal(h.doc.projects.querySelector('.av-project-extra').inert,false);
  assert.equal(h.doc.projects.querySelector('[data-action="toggle-project-list"]').getAttribute('aria-expanded'),'true');
  assert.equal((h.doc.projects.innerHTML.match(/class="av-project-row"/g)||[]).length,10);
  h.triggerClick({action:'toggle-project-list'});
  assert.equal(s.projectsExpanded,false);
  assert.equal(h.doc.projects.querySelector('.av-project-extra').inert,true);
  s.projectsExpanded=false;s.query='project 8';t.renderProjects();
  assert.equal((h.doc.projects.innerHTML.match(/class="av-project-row"/g)||[]).length,1,'search results are not hidden by collapsed mode');
});

test('empty-state suggestions only prefill the composer and never auto-send',async()=>{
  let launches=0;
  const h=fixture({launchTask:async()=>{launches++;return{success:true};}});await h.flush();
  h.triggerClick({tab:'conversation'});
  const prompt='请检查当前项目已生成的成果与证据，列出需要我确认的地方；先不要修改文件。';
  h.triggerClick({action:'suggest-prompt',prompt});
  await h.flush();
  assert.equal(h.doc.main.querySelector('#avInput').value,prompt);
  assert.equal(launches,0);
  assert.match(h.doc.main.innerHTML,/检查成果/);
});

test('ready project empty state follows demo v2 with quiet suggestions and no decorative hero tile',async()=>{
  const h=fixture();await h.flush();
  const state=h.window.__test.state;
  state.run=null;state.busy=false;state.messages=[];state.events=[];state.tab='conversation';
  h.window.__test.renderHome();
  assert.match(h.doc.main.innerHTML,/从研究任务开始/);
  assert.match(h.doc.main.innerHTML,/class="av-thread av-thread-launch"/);
  assert.match(h.doc.main.innerHTML,/class="av-suggestion-arrow" aria-hidden="true">↗/);
  assert.match(h.doc.main.innerHTML,/先梳理赛题要求和研究目标/);
  assert.match(h.doc.main.innerHTML,/检查数据字段并规划分析步骤/);
  assert.doesNotMatch(h.doc.main.innerHTML,/av-empty-eyebrow|av-empty-mark/);
  assert.equal(h.doc.main.querySelector('#avInput').style.overflowY,'hidden');
});

test('composer input grows with pasted multiline content and caps its scroll area',async()=>{
  const h=fixture();await h.flush();
  const input=h.doc.main.querySelector('#avInput');
  input.value='one\ntwo\nthree';input.scrollHeight=180;
  (h.doc.root.listeners.input||[]).forEach(fn=>fn({target:input}));
  assert.equal(input.style.height,'180px');
  assert.equal(input.style.overflowY,'hidden');
  input.scrollHeight=54;
  (h.doc.root.listeners.input||[]).forEach(fn=>fn({target:input}));
  assert.equal(input.style.height,'64px','deleting multiline content shrinks back to the measured minimum');
  assert.equal(input.style.overflowY,'hidden');
  input.scrollHeight=260;
  (h.doc.root.listeners.input||[]).forEach(fn=>fn({target:input}));
  assert.equal(input.style.height,'190px');
  assert.equal(input.style.overflowY,'auto');
});


test('empty dashboard presents both illustrated project starters and drafts inserted text without submitting',async()=>{
  let launches=0;
  const h=fixture({listWorkspaceTasks:async()=>({tasks:[]}),launchTask:async()=>{launches++;return{success:true};}});await h.flush();
  assert.equal(h.window.__test.state.view,'dashboard');
  assert.match(h.doc.main.innerHTML,/class="av-page av-dashboard"/);
  assert.match(h.doc.main.innerHTML,/开始新项目/);
  assert.match(h.doc.main.innerHTML,/src="ui-next\/math\.svg\?v=24"/);
  assert.match(h.doc.main.innerHTML,/src="ui-next\/survey\.svg\?v=24"/);
  assert.equal(h.doc.main.querySelectorAll('.av-start-type').length,2);
  h.triggerClick({action:'new',type:'math'});
  assert.equal(h.window.__test.state.draft.projectType,'math');
  const prompt='请先梳理研究目标与需要补充的材料。';
  assert.equal(h.window.AverisNextWorkbench.insertPrompt(prompt),true);
  await h.flush();
  assert.equal(h.doc.main.querySelector('[name="material"]').value,prompt);
  assert.equal(h.window.__test.state.view,'new');
  assert.equal(h.window.__test.state.draft.material,prompt);
  assert.equal(h.calls.some(([action])=>action==='projectCreate'),false);
  assert.equal(launches,0,'choosing a type and filling a draft never trigger model execution');
});

test('sidebar new-project action opens the illustrated start page even with existing projects',async()=>{
  const h=fixture({listWorkspaceTasks:async()=>({tasks:[{id:'A',path:'C:/A',name:'Alpha',template:'高教社杯'}]})}, {openProject:false});
  await h.flush();
  const t=h.window.__test;
  const sidebarButton={dataset:{},classList:{contains:name=>name==='av-new'}};
  sidebarButton.closest=()=>sidebarButton;
  t.handleAction('new',{target:sidebarButton});
  assert.equal(t.state.view,'start');
  assert.match(h.doc.main.innerHTML,/开始新项目/);
  assert.match(h.doc.main.innerHTML,/项目流程/);

  const surveyCard={dataset:{type:'survey'},classList:{contains:()=>false}};
  surveyCard.closest=()=>surveyCard;
  t.handleAction('new',{target:surveyCard});
  assert.equal(t.state.view,'new');
  assert.match(h.doc.main.innerHTML,/正大杯 \/ 市场调查/);
});

test('Enter from an IME composition never sends or leaves the current view',async()=>{
  const project=fixture();await project.flush();
  project.triggerClick({tab:'conversation'});
  const projectInput=project.doc.main.querySelector('#avInput');projectInput.value='研究问题';
  let projectPrevented=false;
  (project.doc.root.listeners.keydown||[]).forEach(fn=>fn({key:'Enter',keyCode:229,which:229,isComposing:false,shiftKey:false,target:projectInput,preventDefault(){projectPrevented=true;}}));
  await project.flush();
  assert.equal(projectPrevented,false);
  assert.equal(project.window.__test.state.view,'home');

  const welcome=fixture({listWorkspaceTasks:async()=>({tasks:[]})});await welcome.flush();
  welcome.triggerClick({action:'new',type:'math'});
  const welcomeInput=welcome.doc.main.querySelector('[name="material"]');welcomeInput.value='研究问题';
  let welcomePrevented=false;
  (welcome.doc.root.listeners.keydown||[]).forEach(fn=>fn({key:'Enter',keyCode:13,which:13,isComposing:true,shiftKey:false,target:welcomeInput,preventDefault(){welcomePrevented=true;}}));
  await welcome.flush();
  assert.equal(welcomePrevented,false);
  assert.equal(welcome.window.__test.state.view,'new');
  assert.equal(welcome.doc.main.querySelector('[name="material"]'),welcomeInput);
  assert.equal(welcome.calls.some(([action])=>action==='projectCreate'),false);
});


test('real workbench VM opens the solve workbench and task mode honors team review',async()=>{
  const h=fixture({averisWorkbench:async(action,args)=>{if(action==='connectionLoad')return{success:true,connection:{hasKey:true}};if(action==='projectRead')return{success:true,run:{runId:'r',status:'finished',completionStatus:'TEAM_REVIEW_PENDING',sequence:9},sequence:9,approvals:[],files:[]};if(action==='runSnapshot')return{success:true,run:{runId:'r',status:'finished',completionStatus:'TEAM_REVIEW_PENDING'},events:[],sequence:9};if(action==='draftLoad')return{success:true,draft:null};return{success:true};}});
  await h.flush();
  assert.equal(h.doc.classic.hidden,true);
  assert.match(h.doc.main.innerHTML,/class="av-tab-content"/);
  assert.ok(h.doc.main.innerHTML.includes('data-tab="overview"'));
  assert.ok(h.doc.main.innerHTML.includes('data-tab="materials"'));
  assert.ok(h.doc.main.innerHTML.includes('data-action="solve-config"'));
  assert.ok(h.doc.main.innerHTML.includes('成果分析'));
  assert.ok(h.doc.main.innerHTML.includes('求解工作台'));
  assert.ok(h.doc.main.innerHTML.includes('id="avInput"'));
  assert.equal(h.doc.main.querySelectorAll('.av-stages button').length,7);
  assert.match(h.doc.main.innerHTML,/class="av-attach-tool" data-tab="materials"/);
  assert.match(h.doc.main.innerHTML,/class="av-composer-tools"/);
  assert.match(h.doc.main.innerHTML,/等待团队确认/);
  assert.equal(h.doc.main.querySelector('[data-action="send"]').disabled,true);
  assert.equal(typeof h.event,'function');
  // Instrumented closure state is reachable from the VM global.
  assert.equal(h.window.__test.state.tab,'overview');
  h.triggerClick({tab:'conversation'});
  assert.match(h.doc.main.innerHTML,/class="av-content"/);
  assert.equal(h.window.__test.state.tab,'conversation');
  assert.equal(h.window.__test.defaultTaskMode({status:'finished'}),'modify');
  assert.equal(h.window.__test.defaultTaskMode({status:'finished',completionStatus:'TEAM_REVIEW_PENDING'}),'resume');
});

test('inspector close action updates panel visibility through the workbench delegate',async()=>{
  const h=fixture();await h.flush();
  assert.equal(h.window.__test.state.panel,false);
  h.triggerClick({action:'panel'});
  assert.equal(h.window.__test.state.panel,true);
  assert.equal(h.doc.inspector.hidden,false);
  h.triggerClick({action:'close-panel'});
  assert.equal(h.window.__test.state.panel,false);
  assert.equal(h.doc.inspector.hidden,true);
});

test('project navigation groups favorites and recent items, persists normalized paths, and distinguishes status from template',async()=>{
  const h=fixture();await h.flush();const s=h.window.__test.state;
  assert.match(h.doc.projects.innerHTML,/最近项目/);
  assert.match(h.doc.projects.innerHTML,/执行结束·待核查/);
  assert.match(h.doc.projects.innerHTML,/高教社杯/);
  h.triggerClick({favorite:'C:\\B'});
  assert.equal(s.favorites.has('c:/b'),true);
  assert.match(h.doc.projects.innerHTML,/已收藏/);
  assert.equal(JSON.parse(h.storage.get('averis.projectFavorites'))[0],'c:/b');
  h.triggerClick({favorite:'C:/B'});
  assert.equal(s.favorites.has('c:/b'),false);
  assert.doesNotMatch(h.doc.projects.innerHTML,/已收藏/);
  assert.equal(h.window.__test.projectStatusKey('待队员确认'),'team');
  assert.equal(h.window.__test.projectStatusKey('执行结束·待核查'),'finished');
});

test('agent event redraw keeps typed composer, focus, selection, and scroll; stale run/path events are ignored',async()=>{
  const h=fixture();await h.flush();
  h.triggerClick({tab:'conversation'});
  const t=h.window.__test,s=t.state;
  assert.equal(s.active.path,'C:/A');assert.equal(s.currentRunId,'run-A');
  const oldInput=h.doc.main.querySelector('#avInput'),content=h.doc.main.querySelector('.av-content');
  oldInput.value='unfinished user draft';oldInput.focus();oldInput.setSelectionRange(5,12);content.scrollTop=164;
  const before=s.events.length;
  h.event({type:'state',runId:'old-run',payload:{projectPath:'C:/A',sequence:99,status:'running'}});
  h.event({type:'state',runId:'run-B',payload:{projectPath:'C:/B',sequence:99,status:'running'}});
  assert.equal(s.events.length,before);
  h.event({type:'agent-block',runId:'run-A',payload:{projectPath:'C:/A',sequence:2,block_type:'text',op:'delta',content:'hello'}});
  const nextInput=h.doc.main.querySelector('#avInput');
  assert.equal(nextInput,oldInput);assert.equal(nextInput.value,'unfinished user draft');assert.equal(h.doc.activeElement,nextInput);
  assert.deepEqual([nextInput.selectionStart,nextInput.selectionEnd],[5,12]);assert.equal(h.doc.main.querySelector('.av-content').scrollTop,164);
  assert.equal(s.messages.at(-1).text,'hello');
  h.event({type:'agent-block',runId:'run-A',payload:{projectPath:'C:/A',sequence:3,block_type:'text',op:'delta',channel:'thinking',content:'secret'}});
  assert.equal(s.messages.at(-1).text,'hello');
  h.event({type:'state',runId:'run-A',payload:{projectPath:'C:/A',sequence:1,status:'failed'}});
  assert.equal(s.run.status,'finished');
});

test('switching projects clears transient state and delayed chat save remains bound to old path',async()=>{
  const h=fixture();await h.flush();const t=h.window.__test,s=t.state;
  s.messages=[{role:'user',text:'from A'}];t.saveChat();
  s.busy=true;s.panel=true;
  h.triggerClick({project:'C:/B'});await h.flush();
  assert.equal(s.active.path,'C:/B');assert.equal(s.busy,false);assert.equal(s.panel,false);assert.equal(s.currentRunId,'run-B');
  h.fireTimers(300);await h.flush();
  const saved=h.calls.find(x=>x[0]==='saveChat');assert.equal(saved[1][0],'C:/A');assert.equal(saved[1][1][0].text,'from A');
  const oldRun=s.currentRunId,oldCount=s.events.length;
  h.event({type:'state',runId:'run-A',payload:{projectPath:'C:/A',sequence:20,status:'failed'}});
  assert.equal(s.currentRunId,oldRun);assert.equal(s.events.length,oldCount);
});

test('a pending warning retains the exact connection revision and model that were checked',async()=>{
  const launches=[];
  const h=fixture({launchTask:async(path,config)=>{launches.push(config);return{success:true};}});
  await h.flush();
  const t=h.window.__test,s=t.state;
  s.busy=false;s.view='home';s.active.model='project-B';
  h.window.AverisPreflight.run=async()=>({success:true,connection:{hasKey:true,apiModel:'A',connectionRevision:'checked'},warnings:[{label:'Export'}],globalNetwork:true});
  await t.runPreflight({prompt:'task',mode:'solve',source:'local',clientRunId:'warning-revision'});
  s.connection={hasKey:true,apiModel:'new',connectionRevision:'changed'};
  s.active.model='project-C';
  h.triggerClick({action:'continue-warnings'});await h.flush();
  assert.equal(launches[0].connectionRevision,'checked');
  assert.equal(launches[0].apiModel,'project-B');
});

test('warning preflight requires an explicit UI confirmation before launch',async()=>{
  let launches=0;
  const h=fixture({launchTask:async()=>{launches++;return{success:true};}});await h.flush();
  const t=h.window.__test,s=t.state;s.busy=false;s.source='local';s.view='home';
  h.window.AverisPreflight.run=async()=>({success:true,connection:{hasKey:true},checks:[],warnings:[{label:'Export',detail:'Optional export tool unavailable'}],blockers:[],globalNetwork:true});
  await t.runPreflight({prompt:'task',mode:'solve',source:'local',clientRunId:'client-1',fileCount:0});await h.flush();
  assert.equal(s.preflight.status,'warnings');assert.match(h.doc.main.innerHTML,/data-action="continue-warnings"/);assert.equal(launches,0);
  h.triggerClick({action:'continue-warnings'});await h.flush();assert.equal(launches,1);
});

test('late launch failure after switching projects cannot rewrite the newly selected project state',async()=>{
  let launches=0;
  const launch=deferred(),h=fixture({launchTask:()=>{launches++;return launch.promise;}});await h.flush();const t=h.window.__test,s=t.state;
  const pending=t.runPreflight({prompt:'A task',mode:'solve',source:'local',clientRunId:'run-late'});
  await h.flush();
  assert.equal(launches,1,'wait until the normal persisted preflight flow reaches the kernel');
  assert.equal(s.pendingTaskDurable?.projectPath,'C:/A');
  assert.equal(s.active.path,'C:/A');h.triggerClick({project:'C:/B'});await h.flush();assert.equal(s.active.path,'C:/B');
  launch.resolve({success:false,error:'late failure'});await pending;await h.flush();
  assert.equal(s.active.path,'C:/B');assert.equal(s.busy,false);assert.notEqual(s.pendingTaskDurable?.projectPath,'C:/B');
  const drafts=h.calls.filter(x=>x[0]==='draftSave').map(x=>x[1].key);assert.ok(drafts.some(key=>key==='v51-task-intent:C:/A'));
});

test('stop failure is reported without claiming kernel confirmation',async()=>{
  const h=fixture({abortTask:async()=>({success:false,error:'kernel rejected'}),getTaskState:async()=>({isRunning:true})});await h.flush();const t=h.window.__test,s=t.state;s.busy=true;s.run={...s.run,status:'running'};
  await t.stopTask();await h.flush();assert.equal(s.busy,true);assert.match(h.doc.notices.innerHTML,/停止失败/);assert.doesNotMatch(h.doc.notices.innerHTML,/任务已停止并由内核确认/);
});

test('library prompts enter the visible project composer without starting a task',async()=>{
  let launches=0;
  const h=fixture({launchTask:async()=>{launches++;return{success:true};}});
  await h.flush();
  const state=h.window.__test.state;
  state.tab='results';
  state.view='library';
  assert.equal(typeof h.window.AverisNextWorkbench.insertPrompt,'function');
  assert.equal(h.window.AverisNextWorkbench.insertPrompt('请绘制当前项目的分析图。'),true);
  await h.flush();
  assert.equal(state.view,'home');
  assert.equal(state.tab,'conversation');
  assert.equal(h.doc.main.input.value,'请绘制当前项目的分析图。');
  assert.equal(h.doc.activeElement,h.doc.main.input);
  assert.equal(h.doc.classic.hidden,true);
  assert.equal(launches,0);
});

test('returning from the paper editor dismisses its surface and keeps the same project',async()=>{
  const h=fixture();
  await h.flush();
  const removed=[];
  h.doc.editor=new FakeElement('view-editor');
  h.doc.editor.classList.remove=name=>removed.push(name);
  const project=h.window.__test.state.active.path;
  assert.equal(h.window.AverisNextWorkbench.returnFromEditor(),true);
  assert.ok(removed.includes('active'));
  assert.equal(h.window.__test.state.active.path,project);
  assert.equal(h.doc.classic.hidden,true);
  const css=fs.readFileSync(path.join(__dirname,'..','ui-next/workbench.css'),'utf8');
  assert.match(css,/#view-editor\.av-editor-surface\.active\s*\{/);
  assert.match(fs.readFileSync(path.join(__dirname,'..','ui-next/workbench.js'),'utf8'),/editor\.classList\.add\('av-editor-surface', 'active'\)/);
});

test('materials and results mount inline file pages and retain the separate inspector toggle',async()=>{
  const h=fixture();
  await h.flush();
  const mounts=[];
  h.window.AverisInspector={...h.window.AverisInspector,mount:(host,ctx)=>{mounts.push({host,ctx});return{dispose(){}};}};
  h.triggerClick({tab:'materials'});
  assert.equal(mounts.at(-1)?.host,h.doc.main.querySelector('#avFilesMain'));
  assert.equal(mounts.at(-1)?.ctx.tab,'materials');
  assert.equal(mounts.at(-1)?.ctx.inline,true);
  assert.equal(mounts.at(-1)?.ctx.project.path,'C:/A');
  assert.equal(h.window.__test.state.panel,false);
  assert.equal(h.doc.inspector.hidden,true);
  h.triggerClick({tab:'results'});
  assert.equal(mounts.at(-1)?.host,h.doc.main.querySelector('#avFilesMain'));
  assert.equal(mounts.at(-1)?.ctx.tab,'results');
  assert.equal(mounts.at(-1)?.ctx.inline,true);
  h.triggerClick({action:'panel'});
  assert.equal(mounts.at(-1)?.host,h.doc.inspector);
  assert.equal(mounts.at(-1)?.ctx.inline,false);
  assert.equal(h.window.__test.state.panel,true);
  mounts.at(-1).ctx.close();
  assert.equal(h.window.__test.state.panel,false);
  assert.equal(h.doc.inspector.hidden,true);
});

test('work directory always targets the visible project path',async()=>{
  const opened=[];
  const h=fixture({openInFinder:async path=>{opened.push(path);return{success:true};}});
  await h.flush();
  h.triggerClick({action:'open-folder'});
  await h.flush();
  assert.deepEqual(opened,['C:/A']);
});

test('task launch carries the retained solve settings and read-only discussion mode',async()=>{
  const launches=[];
  const h=fixture({launchTask:async(...args)=>{launches.push(args);return{success:true};}});
  await h.flush();
  const t=h.window.__test;
  h.window.AverisApp.config=()=>({template:'高教社杯',lang:'English',group:'研究生组',team:'20261234',envCheck:false,autoOpen:false,outDir:'D:/Projects'});
  t.state.taskMode='discussion';
  await t.submitTask('先讨论建模思路。','discussion','local');
  await h.flush();
  const config=launches[0]?.[1];
  assert.equal(config?.discussionMode,true);
  assert.equal(config?.lang,'English');
  assert.equal(config?.group,'研究生组');
  assert.equal(config?.team,'20261234');
  assert.equal(config?.envCheck,false);
  assert.equal(config?.autoOpen,false);
  assert.equal(config?.outDir,'D:/Projects');
  assert.ok(h.calls.some(([action,args])=>action==='projectPreferences'&&args.path==='C:/A'&&args.preferences.lang==='English'));
});

test('conversation mode selector keeps read-only discussion available',async()=>{
  const h=fixture();await h.flush();
  h.triggerClick({tab:'conversation'});
  const select=h.doc.main.querySelector('select[name="taskMode"]');
  assert.match(select.innerHTML,/<option value="discussion"/);
  h.triggerChange(select,'discussion');
  assert.equal(h.window.__test.state.taskMode,'discussion');
  assert.equal(h.doc.main.querySelector('[data-action="send"]').textContent,'只读讨论');
});

test('new project uses the selected template and keeps its created path when attachment import fails',async()=>{
  const h=fixture();
  await h.flush();
  const t=h.window.__test;
  h.window.AverisApp.config=()=>({template:'美赛',lang:'English',group:'本科组',team:'1234'});
  const original=h.api.averisWorkbench;
  h.api.averisWorkbench=async(action,args)=>{
    if(action==='projectCreate'){h.calls.push([action,args]);return{success:true,path:'C:/New'};}
    if(action==='projectAttach')return{success:false,error:'fixture import error'};
    return original(action,args);
  };
  t.state.draft={title:'New',material:'研究问题',goal:'',template:'美赛',files:[{name:'data.csv',path:'C:/data.csv'}]};
  t.state.busy=false;
  await t.startProject();
  await h.flush();
  assert.equal(h.calls.find(([action])=>action==='projectCreate')[1].template,'美赛');
  assert.equal(t.state.draft.preparedPath,'C:/New');
  assert.equal(t.state.view,'new');
  assert.equal(t.state.draft.files.length,1);
});

test('saving a new project without materials creates and opens a real project without launching a task',async()=>{
  const h=fixture();
  await h.flush();
  const t=h.window.__test;
  let launches=0;
  h.api.averisWorkbench=async(action,args)=>{
    h.calls.push([action,args]);
    if(action==='projectCreate')return{success:true,path:'C:/New'};
    return{success:true};
  };
  h.api.launchTask=async()=>{launches++;return{success:true};};
  t.state.view='new';
  t.state.draft={...t.state.draft,title:'先建项目再补材料',material:'',goal:'',files:[],projectType:'survey',paperTemplate:'正大杯'};
  t.state.busy=false;

  h.triggerClick({action:'save-draft'});
  await h.flush();

  const created=h.calls.find(([action])=>action==='projectCreate');
  assert.equal(created?.[1]?.title,'先建项目再补材料');
  assert.equal(created?.[1]?.template,'正大杯');
  assert.equal(t.state.active?.path,'C:/New');
  assert.equal(t.state.view,'home');
  assert.equal(t.state.draft.title,'');
  assert.equal(t.state.projects.some(project=>project.path==='C:/New'),true);
  assert.equal(h.calls.some(([action])=>action==='projectAttach'),false);
  assert.equal(launches,0);
});

test('running immediately without materials still requires a problem or attachment',async()=>{
  const h=fixture();
  await h.flush();
  const t=h.window.__test;
  t.state.draft={...t.state.draft,title:'需要材料的运行项目',material:'',goal:'',files:[],projectType:'survey'};
  t.state.busy=false;
  h.triggerClick({action:'new',type:'survey'});

  await t.startProject(true);
  await h.flush();

  assert.equal(h.calls.some(([action])=>action==='projectCreate'),false);
  assert.equal(t.state.view,'new');
  const material=h.doc.main.querySelector('[name="material"]');
  assert.equal(material.getAttribute('aria-invalid'),'true');
  assert.equal(material.getAttribute('aria-describedby'),'avFieldError');
  assert.equal(h.doc.activeElement,material);
  assert.match(h.doc.main.querySelector('#avFieldError').textContent,/运行前请粘贴题目或添加题目文件/);
});

test('choosing math overrides stale survey template fields from an older draft',async()=>{
  const h=fixture();
  await h.flush();
  const t=h.window.__test;
  t.state.view='new';
  t.state.draft={...t.state.draft,title:'类型切换测试',material:'',goal:'',files:[],projectType:'survey',template:'正大杯',preparedTemplate:'正大杯',preparedPath:'C:/OldSurvey',paperTemplate:'正大杯'};
  t.renderNew();

  const selector=h.doc.main.querySelector('input[name="projectType"][value="math"]');
  selector.checked=true;
  h.triggerChange(selector,'math');

  assert.equal(t.state.draft.projectType,'math');
  assert.equal(t.state.draft.preparedPath,undefined);
  assert.equal(t.state.draft.preparedTemplate,undefined);
  assert.notEqual(t.state.draft.paperTemplate,'正大杯');
  assert.ok(h.doc.main.querySelector('select[name="paperTemplate"]'));
  assert.match(h.doc.main.innerHTML,/高级设置 · 模型、模板与运行方式/);
  assert.doesNotMatch(h.doc.main.innerHTML,/按选题、设计、回收、分析、报告、交付六个阶段审核实际材料/);
  assert.match(h.doc.main.innerHTML,/name="projectType"[^>]*value="math"[^>]*checked/);

  h.api.averisWorkbench=async(action,args)=>{
    h.calls.push([action,args]);
    if(action==='projectCreate')return{success:true,path:'C:/NewMath'};
    return{success:true};
  };
  h.triggerClick({action:'save-draft'});
  await h.flush();

  const created=h.calls.find(([action])=>action==='projectCreate');
  assert.equal(created?.[1]?.template,'高教社杯');
  assert.equal(t.state.active?.path,'C:/NewMath');
});

test('persisted math selection wins over stale survey fields and never reuses the survey workspace',async()=>{
  const h=fixture();
  await h.flush();
  const t=h.window.__test;
  t.state.view='new';
  t.state.draft={...t.state.draft,title:'旧草稿恢复',material:'赛题内容',goal:'',files:[],projectType:'math',template:'正大杯',preparedTemplate:'正大杯',preparedPath:'C:/OldSurvey',paperTemplate:'正大杯'};
  t.renderNew();

  assert.ok(h.doc.main.querySelector('select[name="paperTemplate"]'));
  assert.match(h.doc.main.innerHTML,/高级设置 · 模型、模板与运行方式/);
  assert.match(h.doc.main.innerHTML,/name="projectType"[^>]*value="math"[^>]*checked/);
  assert.doesNotMatch(h.doc.main.innerHTML,/按选题、设计、回收、分析、报告、交付六个阶段审核实际材料/);

  h.api.averisWorkbench=async(action,args)=>{
    h.calls.push([action,args]);
    if(action==='projectCreate')return{success:true,path:'C:/NewMath'};
    return{success:true};
  };
  h.triggerClick({action:'save-draft'});
  await h.flush();

  const created=h.calls.find(([action])=>action==='projectCreate');
  assert.equal(created?.[1]?.template,'高教社杯');
  assert.equal(t.state.active?.path,'C:/NewMath');
});

test('missing launch and stop acknowledgements query the kernel and unlock only after reconciliation',async()=>{
  const never=deferred();let queries=0;
  const h=fixture({launchTask:()=>never.promise,abortTask:()=>never.promise,getTaskState:async()=>{queries++;return {isRunning:false};}});
  await h.flush();const t=h.window.__test,s=t.state;
  const launching=t.submitTask('求解本项目。','solve','local');await h.flush();h.fireTimers(15000);await h.flush();
  assert.equal(queries,1);assert.equal(await launching,false);assert.equal(s.pendingStarts.size,0);assert.equal(s.busy,false);
  s.busy=true;s.run={...s.run,status:'running'};
  const stopping=t.stopTask();await h.flush();h.fireTimers(8000);await h.flush();
  assert.equal(queries,2);await stopping;assert.equal(s.stopRequests.size,0);assert.equal(s.stopPending,false);
});

test('navigating away keeps preflight results available without launching or stealing focus',async()=>{
  const waiting=deferred();let launches=0;
  const h=fixture({launchTask:async()=>{launches++;return {success:true};}});await h.flush();
  const t=h.window.__test,s=t.state;h.window.AverisPreflight.run=()=>waiting.promise;
  const check=t.submitTask('保留本轮说明','solve','local');await h.flush();
  h.triggerClick({action:'dashboard'});await h.flush();
  waiting.resolve({success:true,connection:{hasKey:true},checks:[],warnings:[],blockers:[]});await check;await h.flush();
  assert.equal(s.view,'dashboard');assert.equal(launches,0);
  assert.match(h.doc.querySelector('#avBackground').textContent,/检查完成/);
  h.triggerClick({action:'view-check'});await h.flush();
  assert.equal(s.view,'preflight');assert.equal(launches,0);
  assert.match(h.doc.main.innerHTML,/重新检查/);
  assert.doesNotMatch(h.doc.main.innerHTML,/检查通过后自动启动/);
});

test('disabled project environment check skips the optional probe but still checks the model',async()=>{
  let checks=0,probes=0;
  const h=fixture({checkEnvironment:async()=>{checks++;return {success:true};},averisApiProbe:async()=>{probes++;return {success:true};}});
  await h.flush();
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../ui-next/preflight.js'),'utf8'),{window:h.window});
  const result=await h.window.AverisPreflight.run({api:h.api,path:'C:/A',envCheck:false,source:'local'});
  assert.equal(checks,0);assert.equal(probes,1);assert.equal(result.success,true);
});

test('a stalled final project read leaves a retryable draft without launching',async()=>{
  let launches=0;
  const h=fixture({launchTask:async()=>{launches++;return {success:true};}});
  await h.flush();
  const {state,submitTask}=h.window.__test,call=h.api.averisWorkbench,stalled=deferred();
  h.api.averisWorkbench=(action,p)=>action==='projectRead'?stalled.promise:call(action,p);
  const result=submitTask('复核后再启动','solve','local');
  await h.flush();h.fireTimers(10000);await h.flush();
  assert.equal(state.pendingStarts.size,0);
  assert.equal(state.preflight.status,'blocked');
  assert.equal(await result,false);
  assert.equal(launches,0);
});

test('automatic template choice uses contest clues only for new math projects',async()=>{
  for(const [title,material,expected] of [['APMCM 练习','','亚太赛'],['示例','数维杯历年题','数维杯秋季赛'],['一般题目','','高教社杯']]){
    const h=fixture();await h.flush();
    const t=h.window.__test;
    t.state.view='new';
    t.state.draft={...t.state.draft,title,material,files:[],projectType:'math',paperTemplate:'自动识别'};
    t.renderNew();
    h.api.averisWorkbench=async(action,args)=>{
      h.calls.push([action,args]);
      return action==='projectCreate'?{success:true,path:'C:/NewMath'}:{success:true};
    };
    h.triggerClick({action:'save-draft'});await h.flush();
    assert.equal(h.calls.find(([action])=>action==='projectCreate')?.[1].paperTemplate,expected);
  }
});

test('viewing a parked final project check cannot authorize its delayed launch',async()=>{
  let launches=0;
  const h=fixture({launchTask:async()=>{launches++;return {success:true}}});await h.flush();
  const {state,submitTask}=h.window.__test,call=h.api.averisWorkbench,stalled=deferred();
  h.api.averisWorkbench=(action,p)=>action==='projectRead'?stalled.promise:call(action,p);
  const result=submitTask('复核后再启动','solve','local');await h.flush();
  assert.equal(state.preflight.status,'starting');
  h.triggerClick({action:'dashboard'});await h.flush();
  h.triggerClick({action:'view-check'});await h.flush();
  assert.match(h.doc.main.innerHTML,/重新检查前不会启动/);
  stalled.resolve({success:true,run:null,files:[]});
  assert.equal(await result,false);
  assert.equal(launches,0);
});

test('attempts with one client run id remain independently comparable',async()=>{
  const rows=['second','first'].map(attemptId=>({attemptId,runId:'same-run-01',status:'finished',artifacts:[{relative:attemptId+'.csv'}]}));
  const h=fixture({averisWorkbench:async action=>['projectRead','runSnapshot'].includes(action)?
    {success:true,run:{...rows[0],artifacts:undefined},history:rows,files:[]}:{success:true}});
  await h.flush();
  const history=h.window.__test.state.history.get('C:/A');
  assert.equal(history.length,2);
  assert.equal(history[0].artifacts[0].relative,'second.csv');
  assert.equal(history[1].attemptId,'first');
});

test('a late launch on an existing project keeps stop available and accepts the new run',async()=>{
  const reply=deferred();let runId,run;
  const h=fixture({
    launchTask:(_,config)=>{runId=config.clientRunId;return reply.promise;},
    getTaskState:async()=>({isRunning:true})
  });
  await h.flush();
  const t=h.window.__test,call=h.api.averisWorkbench;
  h.api.averisWorkbench=(action,p)=>run&&['projectRead','runSnapshot'].includes(action)
    ?Promise.resolve({success:true,run,files:[],approvals:[]}):call(action,p);
  const submit=t.submitTask('继续检查','solve','local');await h.flush();
  h.fireTimers(15000);await h.flush();
  assert.equal(t.state.busy,true);
  assert.match(h.doc.main.innerHTML,/data-action="stop"/);
  run={runId,attemptId:'second',sequence:1,status:'running',projectPath:'C:/A'};
  reply.resolve({success:true});await h.flush();
  h.event({type:'state',payload:run});
  h.event({type:'state',payload:{...run,runId:'run-A',sequence:2,status:'finished'}});
  assert.equal(await submit,true);
  await t.loadRunState();
  assert.equal(t.state.run.runId,runId);
  assert.equal(t.state.run.status,'running');
  assert.equal(t.state.pendingTaskDurable,null);
});

test('returning from a different project to a paused check allows explicit recheck exactly once',async()=>{
  const wait=deferred(),paths=[];
  const h=fixture({launchTask:async path=>{paths.push(path);return {success:true};}});
  await h.flush();
  const t=h.window.__test,pre=h.window.AverisPreflight.run;
  let checks=0;
  h.window.AverisPreflight.run=async args=>{if(++checks===1)await wait.promise;return pre(args);};
  const submit=t.submitTask('返回后再检查','solve','local');await h.flush();
  h.triggerClick({project:'C:/B'});await h.flush();
  wait.resolve();await submit;await h.flush();
  h.triggerClick({action:'view-check'});await h.flush();
  assert.equal(t.state.active.path,'C:/A');
  assert.equal(paths.length,0);
  h.triggerClick({action:'retry-preflight'});await h.flush();
  assert.equal(checks,2);
  assert.deepEqual(paths,['C:/A']);
});

test('a stale attempt cannot stop the active retry in the workbench',async()=>{
  const h=fixture();await h.flush();
  const event={runId:'run-A',projectPath:'C:/A'};
  h.event({type:'state',payload:{...event,attemptId:'current',sequence:2,status:'running'}});
  h.event({type:'state',payload:{...event,attemptId:'previous',sequence:3,status:'stopped'}});
  assert.equal(h.window.__test.state.run.status,'running');
  assert.equal(h.window.__test.state.busy,true);
});

test('a saved long task remains retryable after reopening and an oversized draft never launches',async()=>{
  const sent=[],drafts=new Map();
  const h=fixture({launchTask:async(_,config,prompt)=>{sent.push(prompt);return {success:false};}});
  await h.flush();
  const t=h.window.__test,call=h.api.averisWorkbench;
  h.api.averisWorkbench=async(action,p)=>{
    if(action==='draftSave'){drafts.set(p.key,p);return {success:true};}
    if(action==='draftLoad')return {success:true,draft:drafts.get(p.key)};
    return call(action,p);
  };
  const prompt='文'.repeat(160001)+'END';
  await t.submitTask(prompt,'solve','local');await h.flush();
  t.activateProject('C:/B');await h.flush();t.activateProject('C:/A');await h.flush();
  h.triggerClick({action:'resume-pending-task'});await h.flush();
  assert.equal(sent.length,2);
  assert.ok(sent[1]===prompt);
  await t.submitTask('字'.repeat(200000),'solve','local');await h.flush();
  assert.equal(sent.length,2);
  assert.match(h.doc.main.innerHTML,/200000/);
});

test('a busy kernel keeps stop available when the parallel snapshot times out or rejects',async()=>{
  for(const timeout of [true,false]){
    const reply=deferred(),blocked=deferred();let runId;
    const h=fixture({
      launchTask:(_,config)=>{runId=config.clientRunId;return reply.promise;},
      getTaskState:async()=>({isRunning:true})
    });
    await h.flush();
    const t=h.window.__test,submit=t.submitTask('检查','solve','local');await h.flush();
    const read=h.api.averisWorkbench;
    h.api.averisWorkbench=(name,p)=>name==='projectRead'?blocked.promise:read(name,p);
    h.fireTimers(15000);await h.flush();
    if(timeout)h.fireTimers(5000);else blocked.reject(Error('暂时不可读'));
    await h.flush();
    assert.match(h.doc.main.innerHTML,/data-action="stop"/);
    reply.resolve({success:true});await h.flush();
    h.event({type:'state',payload:{runId,projectPath:'C:/A',sequence:1,status:'running'}});
    assert.equal(await submit,true);
    assert.equal(t.state.run.status,'running');
    assert.equal(t.state.pendingTaskDurable,null);
  }
});

test('returning during launch releases a refused request and offers the original draft',async()=>{
  const reply=deferred(),drafts=new Map(),sent=[];
  const h=fixture({launchTask:(_,config,prompt)=>{
    sent.push(prompt);
    return sent.length===1?reply.promise:Promise.resolve({success:true});
  }});
  await h.flush();
  const t=h.window.__test,call=h.api.averisWorkbench;
  h.api.averisWorkbench=async(action,p)=>{
    if(action==='draftSave'){drafts.set(p.key,p);return {success:true};}
    if(action==='draftLoad')return {success:true,draft:drafts.get(p.key)};
    return call(action,p);
  };
  const submit=t.submitTask('核对资料','solve','local');await h.flush();
  assert.equal(sent.length,1);
  h.triggerClick({project:'C:/B'});await h.flush();
  h.triggerClick({project:'C:/A'});await h.flush();
  const refresh=deferred(),service=h.api.averisWorkbench;
  h.api.averisWorkbench=async(action,p)=>{
    if(action==='projectRead')await refresh.promise;
    return service(action,p);
  };
  reply.resolve({success:false,error:'启动已取消'});
  await submit;await h.flush();
  assert.equal(t.state.busy,false);
  assert.doesNotMatch(h.doc.main.innerHTML,/data-action="stop"/);
  assert.match(h.doc.main.innerHTML,/data-action="resume-pending-task"/);
  assert.equal(sent.length,1);
  refresh.resolve();await h.flush();
  assert.equal(t.state.run.runId,'run-A');
  assert.match(h.doc.main.innerHTML,/data-action="resume-pending-task"/);
  h.triggerClick({action:'resume-pending-task'});await h.flush();
  assert.deepEqual(sent,['核对资料','核对资料']);
});
