'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const Module=require('node:module');

function loadFileService(){
  const modulePath=path.join(__dirname,'..','vendor','kernel-src','src','services','file.js');
  delete require.cache[require.resolve(modulePath)];
  const original=Module._load;
  Module._load=function(request,parent,isMain){
    if(request==='electron')return {app:{getPath:()=>os.tmpdir()}};
    return original.call(this,request,parent,isMain);
  };
  try{return require(modulePath);}finally{Module._load=original;}
}

test('readFileContent honors byte caps without reading or returning a full text file',async()=>{
  const service=loadFileService();
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'averis-preview-'));
  const file=path.join(dir,'long.txt');
  try{
    fs.writeFileSync(file,'abc中文defghijklmnopqrstuvwxyz','utf8');
    const result=await service.readFileContent(file,{maxBytes:5});
    assert.equal(result.success,true);
    assert.equal(result.truncated,true);
    assert.equal(result.text,'abc','partial UTF-8 tail is not corrupted');
    assert.ok(Buffer.byteLength(result.text,'utf8')<=5);
    const full=await service.readFileContent(file,{maxBytes:128});
    assert.equal(full.truncated,false);
    assert.match(full.text,/中文/);
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
