'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../ui/workbench.js'),'utf8');
const state=require('../ui/state');
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
test('slow project reads never combine a new path with the preceding project payload',async()=>{
  const waits=[],selected={value:{path:'A'}};
  const c={Promise,requestEpoch:0,loadedPath:'A',payload:{project:'A'},preferenceVersion:0,projectLoad:null,loadingPath:'',
    app:()=>({selected:()=>selected.value,setTemplate(){},applyProjectPreferences(){}}),
    call:(action,payload)=>{const d=deferred();waits.push({...d,action,payload});return d.promise;}};
  vm.createContext(c);vm.runInContext(source.slice(source.indexOf('  async function reloadProject'),source.indexOf('  function refresh()')),c);
  selected.value={path:'B'};
  const first=c.reloadProject();assert.equal(c.payload,null);assert.equal(c.loadedPath,'');
  const second=c.reloadProject();assert.equal(waits.length,1,'pending requests for the same path are shared');
  selected.value={path:'C'};const third=c.reloadProject();assert.equal(waits.length,2);
  waits[0].resolve({success:true,project:'B'});await Promise.all([first,second]);assert.equal(c.payload,null);
  waits[1].resolve({success:true,project:'C'});await third;assert.equal(c.loadedPath,'C');assert.equal(c.payload.project,'C');
  selected.value={path:'A'};const stale=c.reloadProject();
  selected.value=null;await c.reloadProject();
  waits[2].resolve({success:true,project:'A'});await stale;
  selected.value={path:'A'};const retry=c.reloadProject();assert.equal(waits.length,4,'reselecting after cleared selection must start a fresh read');
  waits[3].resolve({success:true,project:'A new'});await retry;assert.equal(c.payload.project,'A new');
});
test('a completed attachment import only removes the originating project draft attachments',async()=>{
  const selected={value:{path:'A',title:'A'}},uploads={value:{problem:[],data:[{name:'a',path:'a'}]}};
  const journal=new Map([['averis.draft.journal.a',JSON.stringify({text:'A draft',uploads:uploads.value})]]),pending=deferred(),buttons=[],saves=[];
  const node=()=>({children:[],append(...items){this.children.push(...items);}});
  const c={Promise,state,payload:{files:[],template:'math'},loadedPath:'A',localStorage:{getItem:k=>journal.get(k),setItem:(k,v)=>journal.set(k,v)},
    app:()=>({uploads:()=>uploads.value,selected:()=>selected.value,busy:()=>false,restoreUploads:v=>{uploads.value=v;}}),
    draftKey:()=>selected.value.path.toLowerCase(),
    call:(action,p)=>action==='projectAttach'?pending.promise:action==='draftSave'?(saves.push(p),Promise.resolve({success:true})):Promise.resolve({draft:null}),
    button:(text,fn)=>{const b={textContent:text,fn};buttons.push(b);return b;},element:node,pageTitle:node,notice(){},showTab(){},refresh(){},captureDraft:()=>{throw Error('must not capture the newly selected project');}};
  vm.createContext(c);vm.runInContext(source.slice(source.indexOf('  function renderMaterials('),source.indexOf('  function renderResults(')),c);
  c.renderMaterials(node(),selected.value);
  const work=buttons.find(b=>b.textContent.includes('仅保存')).fn();
  selected.value={path:'B',title:'B'};uploads.value={problem:[],data:[{name:'b',path:'b'}]};
  pending.resolve({success:true});await work;
  assert.deepEqual(uploads.value.data,[{name:'b',path:'b'}]);
  assert.equal(saves.length,1);assert.equal(saves[0].key,'a');assert.equal(saves[0].text,'A draft');assert.equal(saves[0].uploads.data.length,0);
});
