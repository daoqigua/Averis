'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {resolveTaskResources}=require('./resource-resolution');

// Stage the replacement separately. Retain solver inputs, data and the previous manuscript.
module.exports=function changeTemplate(base,format,rules,file) {
  const previous=resolveTaskResources(base).record;
  if(previous.paperFormat==='正大杯'||format==='正大杯'||!rules?.getTemplates().some(row=>row.name===format||row.paperFormat===format))
    throw Error('请选择有效的数学建模模板');
  if(previous.paperFormat===format)return {success:true};
  const stage=fs.mkdtempSync(path.join(base,'.template-'));
  const marker='.parse-resource-provenance.json',paperRule='.parse-resources/paper/rules.md';
  const affected=entry=>entry.kind==='template-input'||entry.relativePath===paperRule;
  const moved=[];
  try {
    const built=rules.assembleWorkspace(stage,{solveScheme:previous.solveScheme,paperFormat:format});
    if(!built.ok)throw Error(built.error||'模板装配失败');
    const next=resolveTaskResources(stage).record;
    const entries=next.entries.filter(affected);
    for(const item of entries)if(item.relativePath)item.loadedPath=file(base,item.relativePath);
    const metadata={...previous,paperFormat:format,template:format,templateSource:next.templateSource,
      entries:[...previous.entries.filter(e=>!affected(e)),...entries]};
    fs.writeFileSync(path.join(stage,marker),JSON.stringify(metadata,null,2));
    const swap=['论文',paperRule,marker];
    for(const name of ['.averis-project.json','.parse-ws.solve.json','.parse-ws.modify.json']){
      const current=file(base,name);
      if(!fs.existsSync(current))continue;
      const data=JSON.parse(fs.readFileSync(current,'utf8'));
      if(name==='.averis-project.json')data.paperTemplate=format;
      else data.projectTemplate=data.paperFormat=format;
      fs.writeFileSync(path.join(stage,name),JSON.stringify(data,null,2));swap.push(name);
    }
    const backups=file(base,'资料备份');
    fs.mkdirSync(backups,{recursive:true});
    const backup=fs.mkdtempSync(path.join(backups,'切换模板-'));
    for(const name of swap){
      const current=file(base,name),saved=path.join(backup,name),fresh=path.join(stage,name);
      fs.mkdirSync(path.dirname(saved),{recursive:true});
      if(fs.existsSync(current)){fs.renameSync(current,saved);moved.push([saved,current]);}
      fs.renameSync(fresh,current);moved.push([current,fresh]);
    }
    resolveTaskResources(base);
    return {success:true,backup};
  }catch(error){
    for(const [from,to] of moved.reverse())fs.renameSync(from,to);
    throw error;
  }finally{fs.rmSync(stage,{recursive:true,force:true});}
};
