'use strict';
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const mapChapters=require('./paper-references');
const hash=data=>crypto.createHash('sha256').update(data).digest('hex');
const slash=name=>name.replace(/\\/g,'/');
const escape=value=>value.replace(/[.*+?^$()|[\]\\]/g,'\\$&');

function references(base,source,dest,managed) {
  const changes=[],chapters=new Map(),paper=path.join(base,'论文');
  const key=file=>process.platform==='win32'?file.toLowerCase():file;
  const chapter=file=>/\.tex$/i.test(file)||(file.startsWith(paper+path.sep)&&(!path.extname(file)||/\.ltx$/i.test(file)));
  const renameChapter=chapter(source);
  function walk(dir){
    for(const row of fs.readdirSync(dir,{withFileTypes:true})){
      if(row.name.startsWith('.')||row.isSymbolicLink()||['资料备份','node_modules'].includes(row.name))continue;
      const file=path.join(dir,row.name);
      if(row.isDirectory()){walk(file);continue;}
      if(!row.isFile()||file===source||managed.has(file.toLowerCase()))continue;
      if(!chapter(file)&&!/\.(bib|md|py|r|m|jl|ipynb|typ)$/i.test(row.name))continue;
      const before=fs.readFileSync(file),text=before.toString('utf8');
      if(!Buffer.from(text).equals(before))continue;
      if(chapter(file)&&renameChapter){
        chapters.set(key(file),{file,text,before,roots:new Set()});
        continue;
      }
      let next=text;
      const roots=new Set([dir,base]);
      if(/\.tex$/i.test(file)&&file.startsWith(paper+path.sep)&&source.startsWith(paper+path.sep))roots.add(paper);
      for(const root of roots){
        const from=slash(path.relative(root,source)),to=slash(path.relative(root,dest));
        const token=new RegExp('(^|[\\s({\\x22\\x27=])((?:\\./)?)'+escape(from)+'(?=$|[\\s)}\\x22\\x27,;])','gm');
        next=next.replace(token,(_,prefix,dot)=>prefix+dot+to);
      }
      if(next!==text)changes.push({file,before,after:Buffer.from(next)});
    }
  }
  walk(base);
  // TeX resolves nested inputs from the main document's directory, not the including file.
  const resolve=(root,name,command)=>{
    const file=path.resolve(root,name);
    if(/\.tex$/i.test(name))return file;
    if(key(file)!==key(source)&&!chapters.has(key(file)))return file+'.tex';
    if(command!=='input'&&fs.existsSync(file+'.tex')&&[file,file+'.tex'].some(f=>key(f)===key(source)))
      throw Error('选章同时匹配原名和同名 .tex 文件，请先明确引用');
    return file;
  };
  for(const main of chapters.values()){
    if(!mapChapters.isMain(main.text))continue;
    const root=path.dirname(main.file),pending=[main];
    while(pending.length){
      const item=pending.pop();
      if(item.roots.has(root))continue;
      item.roots.add(root);
      mapChapters(item.text,(name,command)=>{
        const child=chapters.get(key(resolve(root,name,command)));
        if(child&&command!=='includeonly')pending.push(child);
        return name;
      });
    }
  }
  for(const {file,text,before,roots} of chapters.values()){
    if(!roots.size)roots.add(file.startsWith(paper+path.sep)?paper:path.dirname(file));
    const next=mapChapters(text,(name,command)=>{
      const matched=[...roots].filter(root=>!path.relative(source,resolve(root,name,command)));
      if(!matched.length){
        // A new exact filename would otherwise take over another chapter's implicit .tex reference.
        if(!/\.tex$/i.test(name)&&chapters.has(key(dest+'.tex'))){
          const captured=[...roots].filter(root=>key(path.resolve(root,name))===key(dest));
          if(captured.length===roots.size)return name+'.tex';
          if(captured.length)throw Error('多个主稿对该引用的指向不同，请先核对 '+slash(path.relative(base,file)));
        }
        return name;
      }
      if(matched.length!==roots.size)throw Error('多个主稿对该引用的指向不同，请先核对 '+slash(path.relative(base,file)));
      if(command!=='input'&&path.basename(dest).includes(','))throw Error('选章引用的文件名不能含英文逗号，请使用其他名称');
      if(command!=='input'&&!/\.tex$/i.test(dest)&&fs.existsSync(dest+'.tex'))
        throw Error('选章目标已有同名 .tex 文件，请使用其他名称');
      const implicit=/\.tex$/i.test(source)&&!/\.tex$/i.test(name);
      const short=path.basename(dest,path.extname(dest));
      const shadowed=chapters.has(key(path.join(path.dirname(dest),short)));
      return name.slice(0,name.lastIndexOf('/')+1)+(implicit&&!shadowed?short:path.basename(dest));
    });
    if(next!==text)changes.push({file,before,after:Buffer.from(next)});
  }
  return changes;
}

function editFile(base,action,p,{projectFile,read,write,identity}) {
  const resolve=rel=>projectFile(base,rel);
  const key='file-actions-'+identity(base)+'.json',stack=read(key,[]);
  const undo=action==='fileUndo';
  const last=p.id?stack.find(op=>op.id===p.id&&op.trash):stack.at(-1);
  if(undo&&!last)throw Error('没有可恢复的文件操作');
  const trash=action==='fileTrash',id=undo?last.id:crypto.randomUUID();
  const from=undo?last.to:p.relative,source=resolve(from);
  const marker=resolve('.parse-resource-provenance.json'),managed=new Set();
  if(fs.existsSync(marker)){
    for(const entry of JSON.parse(fs.readFileSync(marker,'utf8')).entries||[]){
      if(entry.relativePath)managed.add(resolve(entry.relativePath).toLowerCase());
    }
  }
  if(!undo){
    if(managed.has(source.toLowerCase())||!/^(题目|数据|论文|求解)\//.test(from)||from.split('/').some(x=>x.startsWith('.'))||
        /^(论文\/(论文\.tex|市调交接\.md)|求解\/(_common\.py|engines\/.*|domain_packs\/.*|task-.*\.json))$/i.test(from))throw Error('该文件由工作台管理，不能改动');
  }
  if(!fs.lstatSync(source).isFile())throw Error('只能操作项目文件');
  let to;
  if(undo)to=last.from;
  else if(trash)to='.averis-trash/'+id+'/file';
  else{
    const name=String(p.name||'').trim();
    if(!name||name.length>120||/^[.]|[. ]$|[\\/:*?"<>|\x00-\x1f]|^(con|prn|aux|nul|com\d|lpt\d)\./i.test(name)||
        path.extname(name)!==path.extname(source))throw Error('请只填写文件名并保留原扩展名');
    to=path.posix.dirname(from)+'/'+name;
  }
  const dest=resolve(to);
  if(fs.lstatSync(dest,{throwIfNoEntry:false}))throw Error('目标文件已存在，请先核对同名文件');
  const folder=resolve('.averis-trash/'+id);
  const changes=undo?last.refs.map((ref,n)=>{
    const file=resolve(ref.relative),before=fs.readFileSync(file);
    if(hash(before)!==ref.hash)throw Error('引用文件已有改动，请手动核对后改名');
    const after=fs.readFileSync(resolve('.averis-trash/'+id+'/'+n));
    if(ref.original&&ref.original!==hash(after))throw Error('引用备份已有改动，不能自动撤销');
    return {file,before,after};
  }):trash?[]:references(base,source,dest,managed);
  if(!undo){
    fs.mkdirSync(folder,{recursive:true});
    const refs=changes.map(({file,before,after},n)=>{
      fs.writeFileSync(path.join(folder,String(n)),before,{flag:'wx'});
      return {relative:slash(path.relative(base,file)),hash:hash(after),original:hash(before)};
    });
    stack.push({id,from,to,trash,refs});
  }else stack.splice(stack.indexOf(last),1);
  fs.renameSync(source,dest);
  const applied=[];
  try{
    for(const change of changes){
      applied.push(change);fs.writeFileSync(change.file,change.after);
    }
    write(key,stack);
  }catch(error){
    for(const change of applied.reverse())fs.writeFileSync(change.file,change.before);
    fs.renameSync(dest,source);throw error;
  }
  if(undo){
    last.refs.forEach((_,n)=>fs.rmSync(path.join(folder,String(n)),{force:true}));
    try{fs.rmdirSync(folder);}catch{}
  }
  return {success:true,previous:from,relative:trash?null:to,updated:changes.length};
}

module.exports={editFile};
