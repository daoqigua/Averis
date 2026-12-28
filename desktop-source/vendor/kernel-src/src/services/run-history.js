'use strict';
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');

let previous;
function systemMetrics(){
  const ticks=os.cpus().reduce((acc,cpu)=>{
    acc.total+=Object.values(cpu.times).reduce((a,b)=>a+b,0);
    acc.idle+=cpu.times.idle;return acc;
  },{total:0,idle:0});
  const delta=previous&&ticks.total-previous.total;
  const cpu=delta?Math.round(100*(1-(ticks.idle-previous.idle)/delta)):null;
  previous=ticks;
  return {success:true,cpu,totalBytes:os.totalmem(),usedBytes:os.totalmem()-os.freemem()};
}

function tableStats(file){
  const renderer=path.resolve(__dirname,'../../renderer/ui-next/results.js');
  const {parse,summarize}=require(fs.existsSync(renderer)?renderer:'../../../../ui-next/results');
  const tables=[];
  function add(name,source,sheet=''){
    const parsed=parse(name,source);
    if(!parsed)return;
    const columns=summarize(parsed);
    if(columns.length)tables.push({sheet,columns,rows:parsed.rows.length});
  }
  if(/\.xlsx?$/i.test(file)){
    const xlsx=require('xlsx'),book=xlsx.readFile(file,{cellDates:true});
    for(const name of book.SheetNames)add('sheet.csv',xlsx.utils.sheet_to_csv(book.Sheets[name],{rawNumbers:true}),name);
  }else add(file,fs.readFileSync(file,'utf8'));
  return tables;
}

function inventory(base){
  const items=new Map();
  function visit(dir){
    for(const entry of fs.readdirSync(dir,{withFileTypes:true})){
      if(entry.isSymbolicLink()||entry.name.startsWith('.')||['node_modules','资料备份'].includes(entry.name))continue;
      const file=path.join(dir,entry.name);
      if(entry.isDirectory())visit(file);
      else if(entry.isFile()){
        const stat=fs.statSync(file);
        items.set(path.relative(base,file).replace(/\\/g,'/'),{size:stat.size,mtime:stat.mtimeMs});
      }
    }
  }
  visit(base);
  return items;
}

function artifacts(base,before){
  const changed=[];
  for(const [relative,info] of inventory(base)){
    const old=before.get(relative);
    if(old&&old.size===info.size&&old.mtime===info.mtime)continue;
    const row={relative,...info};
    if(/\.(json|csv|tsv|xlsx?)$/i.test(relative)&&info.size<=8*1024*1024){
      try{row.tables=tableStats(path.join(base,relative));}catch{row.unreadable=true;}
    }
    changed.push(row);
  }
  return changed;
}
module.exports={systemMetrics,inventory,artifacts};
