'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {crc32}=require('node:zlib');
const {pipeline}=require('node:stream/promises');
const yauzl=require('yauzl');

async function unpack(file,stage){
  const zip=await new Promise((ok,fail)=>yauzl.open(file,{lazyEntries:true,strictFileNames:true},(err,z)=>err?fail(err):ok(z)));
  const seen=new Set();
  let top,total=0;
  await new Promise((resolve,reject)=>{
    function fail(err){zip.close();reject(err);}
    zip.on('error',fail).on('end',resolve);
    zip.on('entry',async entry=>{
      try{
        const [name,...parts]=entry.fileName.replace(/\/$/,'').split('/');
        top ||= name;
        if(name!==top||!name||parts.some(x=>!x||/[. ]$|[\\:\x00-\x1f<>?"*|]/.test(x)||
            /^(?:node_modules|\.git|\.env.*|\.claude|\.averis-trash|(?:aux|con|prn|nul|com\d|lpt\d)(?:\..*)?)$/i.test(x))||
            ((entry.externalFileAttributes>>>16)&0o170000)===0o120000)throw Error('备份中包含无效路径或链接');
        if(entry.fileName.endsWith('/')){zip.readEntry();return;}
        const rel=parts.join('/'),dest=path.resolve(stage,...parts);
        total+=entry.uncompressedSize;
        if(!rel||!dest.startsWith(stage+path.sep)||seen.has(rel.toLowerCase()))throw Error('备份文件重名或路径无效');
        if(seen.size>=20000||total>4*1024**3)throw Error('恢复上限为 2 万个文件、4 GB 解压内容');
        seen.add(rel.toLowerCase());
        fs.mkdirSync(path.dirname(dest),{recursive:true});
        const source=await new Promise((ok,fail)=>zip.openReadStream(entry,(err,s)=>err?fail(err):ok(s)));
        let sum=0;
        source.on('data',chunk=>{sum=crc32(chunk,sum);});
        await pipeline(source,fs.createWriteStream(dest,{flags:'wx'}));
        if(sum!==entry.crc32)throw Error('备份校验失败：'+rel);
        zip.readEntry();
      }catch(err){fail(err);}
    });
    zip.readEntry();
  });
  const info=path.join(stage,'Averis-项目记录.json');
  if(!fs.existsSync(info)||fs.statSync(info).size>16*1024**2)throw Error('未找到有效的 Averis 项目记录');
  const record=JSON.parse(fs.readFileSync(info,'utf8'));
  if(!['averis.project-backup/v1','averis.project-backup/v2'].includes(record.format)||(record.fileCount!=null&&record.fileCount!==seen.size-1))throw Error('备份版本不支持或文件不完整');
  if(record.format==='averis.project-backup/v2'){
    const dir=path.join(stage,'.averis-history');
    if(!Number.isSafeInteger(record.historyCount)||record.historyCount<1||record.historyCount!==fs.readdirSync(dir).length)throw Error('运行历史文件不完整');
    record.history=[];
    for(let n=0;n<record.historyCount;n++){
      const file=path.join(dir,n+'.json');
      if(fs.statSync(file).size>256*1024**2)throw Error('单轮历史过大');
      record.history.push(JSON.parse(fs.readFileSync(file,'utf8')));
      fs.unlinkSync(file);
    }
    fs.rmdirSync(dir);
  }
  fs.unlinkSync(info);
  return record;
}

module.exports=async function restore(options,commit){
  const picked=await options.dialog.showOpenDialog({properties:['openFile'],title:'选择可信的 Averis 完整备份',filters:[{name:'Averis 备份',extensions:['zip']}]});
  if(picked.canceled||!picked.filePaths?.length)return {canceled:true};
  const root=options.workspaceRoot();
  fs.mkdirSync(root,{recursive:true});
  const stage=fs.mkdtempSync(path.join(root,'.restore-'));
  try{
    const record=await unpack(picked.filePaths[0],stage);
    if(options.running?.())throw Error('运行中不能恢复项目');
    const metaFile=path.join(stage,'.averis-project.json');
    const meta=fs.existsSync(metaFile)?JSON.parse(fs.readFileSync(metaFile,'utf8')):{};
    const title=String(meta.title||record.title||'项目').slice(0,85)+'（恢复）';
    fs.writeFileSync(metaFile,JSON.stringify({...meta,format:'averis.project/v1',title,template:meta.template||record.template||'高教社杯'}));
    const destination=path.join(root,'恢复项目_'+Date.now()+'_'+path.basename(stage).slice(-6));
    if(fs.existsSync(destination))throw Error('恢复目录已存在');
    for(const dir of ['题目','数据','求解','论文'])fs.mkdirSync(path.join(stage,dir),{recursive:true});
    const marker=path.join(stage,'.parse-resource-provenance.json');
    if(fs.existsSync(marker)){
      const snapshot=require('./resource-resolution').resolveTaskResources(stage).record;
      for(const item of snapshot.entries)if(item.relativePath)item.loadedPath=path.join(destination,item.relativePath);
      fs.writeFileSync(marker,JSON.stringify(snapshot,null,2));
    }
    if(record.history!=null&&!Array.isArray(record.history))throw Error('运行历史无效');
    for(const run of [...(record.run?[record.run]:[]),...(record.history||[])]){
      if(typeof run?.runId!=='string'||(run.artifacts!=null&&!Array.isArray(run.artifacts)))throw Error('运行记录无效');
      for(const item of run.artifacts||[]){
        if(typeof item?.relative!=='string'||(item.tables!=null&&(!Array.isArray(item.tables)||item.tables.some(t=>!Array.isArray(t?.columns)))))
          throw Error('成果清单无效');
      }
    }
    fs.renameSync(stage,destination);
    try{commit(destination,record);}catch(err){fs.renameSync(destination,stage);throw err;}
    return {success:true,path:destination,title};
  }finally{fs.rmSync(stage,{force:true,recursive:true});}
};
