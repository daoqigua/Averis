'use strict';
const fs=require('fs'),path=require('path');
const {hash,listFiles,safePath,assertNoLinks,assertManifest,TOOLS}=require('./builtin-manifest');
function writeJson(file,data){assertNoLinks(file);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,JSON.stringify(data,null,2)+'\n','utf8');}
function copyDirWithoutLinks(source,target){
  for(const entry of fs.readdirSync(source,{withFileTypes:true})){
    const from=path.join(source,entry.name),to=path.join(target,entry.name);
    assertNoLinks(from);
    if(entry.isDirectory()){fs.mkdirSync(to,{recursive:true});copyDirWithoutLinks(from,to);}
    else if(entry.isFile()){fs.mkdirSync(path.dirname(to),{recursive:true});fs.copyFileSync(from,to);}
  }
}
function createResourceManager({officialRoot,cacheRoot,appVersion,appBuildId='source-unpackaged'}) {
  const manifest=assertManifest(officialRoot);
  function syncCache() {
    // Hash every cached file; timestamps cannot prove either ownership or content.
    assertManifest(officialRoot);
    const report={manifestVersion:manifest.version,backups:[],conflicts:[],copied:0,unchanged:0};
    for(const [rel,info] of Object.entries(manifest.files)) {
      const src=safePath(officialRoot,rel),dst=safePath(cacheRoot,rel);
      if(fs.existsSync(dst)) {
        const current=hash(fs.readFileSync(dst));
        if(current===info.hash){report.unchanged++;continue;}
        if(!(info.previousHashes || []).includes(current)) {
          report.conflicts.push({relativePath:rel,actualSha256:current,officialSha256:info.hash,action:'PRESERVED_USER_OR_UNKNOWN_EDIT',executionSource:'official-bundle'});continue;
        }
        const backup=safePath(cacheRoot,'.resource-backups/'+manifest.version+'/'+rel);
        fs.mkdirSync(path.dirname(backup),{recursive:true});
        // Content-addressed backup, so repeated upgrade/downgrade cycles retain every original.
        const backupPath=backup+'.'+current;assertNoLinks(backupPath);
        if(!fs.existsSync(backupPath))fs.copyFileSync(dst,backupPath);
        if(hash(fs.readFileSync(backupPath))!==current)throw Error('RESOURCE_BACKUP_MISMATCH');
        report.backups.push({relativePath:rel,path:backupPath,sha256:current});
      }
      fs.mkdirSync(path.dirname(dst),{recursive:true});fs.copyFileSync(src,dst);report.copied++;
    }
    writeJson(path.join(cacheRoot,'.resource-sync-report.json'),report);
    return report;
  }
  function schemeDir(scheme) {
    if(typeof scheme!=='string'||!scheme||scheme.includes('/')||scheme.includes('\\')||scheme==='..')throw Error('RESOURCE_SCHEME_INVALID');
    const builtin=!!manifest.files['solve/'+scheme+'/求解规范.md'];
    const dir=safePath(builtin?officialRoot:cacheRoot,'solve/'+scheme);
    if(!fs.existsSync(dir))throw Error('RESOURCE_SCHEME_MISSING: '+scheme);
    return {dir,source:builtin?'official-bundle':'user-selected'};
  }
  function snapshotTask(workDir,{solveScheme,paperFormat,templateName=paperFormat,templateSource='official-bundle',templateFiles=[]}) {
    assertNoLinks(workDir);
    const marker=path.join(workDir,'.parse-resource-provenance.json');
    if(fs.existsSync(marker))throw Error('RESOURCE_TASK_SNAPSHOT_EXISTS');
    assertManifest(officialRoot);
    const selected=schemeDir(solveScheme),entries=[];
    function copy(src,dst,source) {
      assertNoLinks(src);assertNoLinks(dst);
      const data=fs.readFileSync(src);fs.mkdirSync(path.dirname(dst),{recursive:true});
      if(fs.existsSync(dst)&&hash(fs.readFileSync(dst))!==hash(data))throw Error('RESOURCE_WORKSPACE_CONFLICT: '+dst);
      if(!fs.existsSync(dst))fs.writeFileSync(dst,data);
      entries.push({source,sourcePath:src,loadedPath:dst,sha256:hash(data),relativePath:path.relative(workDir,dst).replace(/\\/g,'/')});
    }
    for(const rel of listFiles(path.join(officialRoot,'common')))if(rel.endsWith('.md'))copy(path.join(officialRoot,'common',rel),path.join(workDir,'.parse-resources/common',rel),'official-bundle');
    for(const rel of listFiles(selected.dir))if(rel.endsWith('.md'))copy(path.join(selected.dir,rel),path.join(workDir,'.parse-resources/solve',solveScheme,rel),selected.source);
    const competitionRule='paper/system/competitions/'+paperFormat+'/rules.md';
    const writingRule=['数维杯秋季赛','正大杯'].includes(paperFormat)&&templateSource==='official-bundle'&&Object.hasOwn(manifest.files,competitionRule)
      ?competitionRule:'paper/rules.md';
    copy(path.join(officialRoot,writingRule),path.join(workDir,'.parse-resources/paper/rules.md'),'official-bundle');
    const external=path.join(officialRoot,'external');
    if(fs.existsSync(external))for(const rel of listFiles(external))if(rel.endsWith('.md'))copy(path.join(external,rel),path.join(workDir,'.parse-resources/external',rel),'official-bundle');
    const selectedHelper=path.join(selected.dir,'_common.py');
    const helperExists=fs.existsSync(selectedHelper);
    copy(helperExists?selectedHelper:path.join(officialRoot,'solve/parse内置/_common.py'),path.join(workDir,'求解/_common.py'),helperExists?selected.source:'official-fallback-for-user-scheme');
    for(const name of TOOLS){const rel='assets/modeling/'+name;if(manifest.runtimeFiles[rel])copy(path.join(officialRoot,'..',rel),path.join(workDir,'求解',name),'official-bundle');}
    for(const src of templateFiles)entries.push({source:src.startsWith(officialRoot+path.sep)?'official-bundle':'user-selected',sourcePath:src,sha256:hash(fs.readFileSync(src)),kind:'template-input'});
    let conflicts=[];try{conflicts=JSON.parse(fs.readFileSync(path.join(cacheRoot,'.resource-sync-report.json'),'utf8')).conflicts;}catch{}
    const record={schemaVersion:'parse.task-resources.1',appVersion,appBuildId,manifestVersion:manifest.version,officialRoot,template:templateName,templateSource,paperFormat,solveScheme,ruleSource:selected.source,userOverridesOfficial:selected.source==='user-selected'||templateSource==='user-selected',conflicts,entries};
    writeJson(marker,record);return record;
  }
  function legacySelection(workDir) {
    for (const name of ['.parse-ws.solve.json','.parse-ws.modify.json','.parse-ws.json']) {
      const file=path.join(workDir,name);
      if(!fs.existsSync(file))continue;
      assertNoLinks(file);
      let state;
      try { state=JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,'')); }
      catch(e) { throw Error('RESOURCE_LEGACY_STATE_INVALID: '+name); }
      const solveScheme=String(state.solveScheme||'').trim();
      const paperFormat=String(state.paperFormat||state.projectTemplate||'').trim();
      if(solveScheme&&paperFormat)return{solveScheme,paperFormat,stateFile:name};
    }
    throw Error('RESOURCE_LEGACY_SELECTION_MISSING: solveScheme/paperFormat not recorded');
  }
  function migrateLegacyTask(workDir) {
    const marker=path.join(workDir,'.parse-resource-provenance.json');
    const resourcesDir=path.join(workDir,'.parse-resources');
    if(fs.existsSync(marker))return{migrated:false,record:null};
    if(fs.existsSync(resourcesDir))throw Error('RESOURCE_LEGACY_PARTIAL_MIGRATION: uncommitted resource directory preserved');
    try {
      if(!fs.statSync(workDir).isDirectory())throw Error('RESOURCE_LEGACY_TASK_INVALID');
      for(const rel of ['求解','论文'])if(!fs.existsSync(path.join(workDir,rel))||!fs.statSync(path.join(workDir,rel)).isDirectory())throw Error('RESOURCE_LEGACY_TASK_INVALID: '+rel);
    } catch(e) {
      if(/^RESOURCE_LEGACY/.test(e.message))throw e;
      throw Error('RESOURCE_LEGACY_TASK_INVALID');
    }
    assertNoLinks(workDir);
    assertManifest(officialRoot);
    const {solveScheme,paperFormat,stateFile}=legacySelection(workDir);
    const selected=schemeDir(solveScheme);
    const stageName='.parse-resources.migrating-'+process.pid+'-'+Date.now();
    const stageDir=safePath(workDir,stageName);
    const entries=[];
    const copy=(src,dst,source,relativePath)=>{
      assertNoLinks(src);assertNoLinks(dst);
      const data=fs.readFileSync(src);
      fs.mkdirSync(path.dirname(dst),{recursive:true});
      fs.writeFileSync(dst,data);
      entries.push({source,sourcePath:src,loadedPath:relativePath,sha256:hash(data),relativePath});
    };
    let resourcesRenamed=false,helperCreated=false,helperPath='',helperSourcePath='';
    const markerTmp=path.join(workDir,'.parse-resource-provenance.json.tmp-'+process.pid+'-'+Date.now());
    try {
      for(const rel of listFiles(path.join(officialRoot,'common')))if(rel.endsWith('.md'))copy(path.join(officialRoot,'common',rel),path.join(stageDir,'common',rel),'official-bundle','.parse-resources/common/'+rel);
      for(const rel of listFiles(selected.dir))if(rel.endsWith('.md'))copy(path.join(selected.dir,rel),path.join(stageDir,'solve',solveScheme,rel),selected.source,'.parse-resources/solve/'+solveScheme+'/'+rel);
      copy(path.join(officialRoot,'paper/rules.md'),path.join(stageDir,'paper/rules.md'),'official-bundle','.parse-resources/paper/rules.md');
      const external=path.join(officialRoot,'external');
      if(fs.existsSync(external))for(const rel of listFiles(external))if(rel.endsWith('.md'))copy(path.join(external,rel),path.join(stageDir,'external',rel),'official-bundle','.parse-resources/external/'+rel);

      helperPath=path.join(workDir,'求解','_common.py');
      const helperExists=fs.existsSync(helperPath);
      let helperBytes,helperSource,helperHash;
      if(helperExists) {
        assertNoLinks(helperPath);helperBytes=fs.readFileSync(helperPath);helperSource='legacy-task-preserved';helperHash=hash(helperBytes);helperSourcePath=helperPath;
      } else {
        const src=fs.existsSync(path.join(selected.dir,'_common.py'))?path.join(selected.dir,'_common.py'):path.join(officialRoot,'solve/parse内置/_common.py');
        helperBytes=fs.readFileSync(src);helperSource=fs.existsSync(path.join(selected.dir,'_common.py'))?selected.source:'official-fallback-for-user-scheme';helperHash=hash(helperBytes);helperSourcePath=src;
      }

      fs.renameSync(stageDir,resourcesDir);resourcesRenamed=true;
      if(!helperExists) {
        assertNoLinks(helperPath);fs.mkdirSync(path.dirname(helperPath),{recursive:true});fs.writeFileSync(helperPath,helperBytes);helperCreated=true;
      }
      entries.push({source:helperSource,sourcePath:helperSourcePath,loadedPath:'求解/_common.py',sha256:helperHash,relativePath:'求解/_common.py'});

      const helperManifestEntry=manifest.files['solve/'+solveScheme+'/_common.py']||{};
      const helperRecognized=!helperExists||helperHash===helperManifestEntry.hash||(helperManifestEntry.previousHashes||[]).includes(helperHash);
      let conflicts=[];try{conflicts=JSON.parse(fs.readFileSync(path.join(cacheRoot,'.resource-sync-report.json'),'utf8')).conflicts||[];}catch{}
      const record={
        schemaVersion:'parse.task-resources.1',
        appVersion,
        appBuildId,
        manifestVersion:manifest.version,
        officialRoot,
        template:paperFormat,
        templateSource:'legacy-task',
        paperFormat,
        solveScheme,
        ruleSource:selected.source,
        userOverridesOfficial:selected.source==='user-selected'||!helperRecognized,
        conflicts,
        entries,
        migration:{kind:'legacy-task-resource-snapshot',fromStateFile:stateFile,migratedAt:new Date().toISOString(),legacyHelperPreserved:helperExists},
      };
      assertNoLinks(markerTmp);
      fs.writeFileSync(markerTmp,JSON.stringify(record,null,2)+'\n',{encoding:'utf8',flag:'wx'});
      fs.renameSync(markerTmp,marker);
      resolveTaskResources(workDir);
      return{migrated:true,record};
    } catch(e) {
      try{if(fs.existsSync(stageDir))fs.rmSync(stageDir,{recursive:true,force:true});}catch{}
      try{if(fs.existsSync(markerTmp))fs.rmSync(markerTmp,{force:true});}catch{}
      if(resourcesRenamed)try{fs.rmSync(resourcesDir,{recursive:true,force:true});}catch{}
      try{if(fs.existsSync(marker))fs.rmSync(marker,{force:true});}catch{}
      if(helperCreated)try{if(fs.existsSync(helperPath))fs.rmSync(helperPath,{force:true});}catch{}
      throw e;
    }
  }
  return {manifest,syncCache,schemeDir,snapshotTask,migrateLegacyTask};
}
function resolveTaskResources(workDir) {
  const marker=path.join(workDir,'.parse-resource-provenance.json');
  if(!fs.existsSync(marker))throw Error('RESOURCE_PROVENANCE_MISSING: historical task preserved; explicit resource migration required');
  const record=JSON.parse(fs.readFileSync(marker,'utf8'));
  if(record.schemaVersion!=='parse.task-resources.1')throw Error('RESOURCE_PROVENANCE_VERSION');
  if(!/^[a-f0-9]{16}$/.test(record.manifestVersion || '') || !Array.isArray(record.entries) || !record.solveScheme)throw Error('RESOURCE_PROVENANCE_INVALID');
  const required=['.parse-resources/common/主引导.md','.parse-resources/solve/'+record.solveScheme+'/求解规范.md','.parse-resources/paper/rules.md','求解/_common.py'];
  const registered=record.entries.filter(x=>x.relativePath).map(x=>x.relativePath).sort();
  if(required.some(rel=>!registered.includes(rel)))throw Error('RESOURCE_TASK_REQUIRED');
  const actual=listFiles(path.join(workDir,'.parse-resources')).map(rel=>'.parse-resources/'+rel).sort();
  if(JSON.stringify(actual)!==JSON.stringify(registered.filter(x=>x.startsWith('.parse-resources/'))))throw Error('RESOURCE_TASK_INVENTORY');
  for(const entry of record.entries)if(entry.relativePath){const p=safePath(workDir,entry.relativePath);if(!fs.existsSync(p)||hash(fs.readFileSync(p))!==entry.sha256)throw Error('RESOURCE_TASK_HASH_MISMATCH: '+entry.relativePath);}
  const paperDir=path.join(workDir,'论文');
  const paperAssets={formatCls:'preserved',fonts:'preserved'};
  const officialPaperRoot=typeof record.officialRoot==='string'&&record.officialRoot
    ?path.resolve(record.officialRoot,'paper','system'):null;
  const copyMissing=(name,targetKey)=>{
    const target=path.join(paperDir,name),source=officialPaperRoot&&path.join(officialPaperRoot,name==='format.cls'?'cls/format.cls':'fonts');
    if(fs.existsSync(target))return;
    if(!source||!fs.existsSync(source))return;
    assertNoLinks(source);assertNoLinks(target);fs.mkdirSync(path.dirname(target),{recursive:true});
    if(name==='format.cls')fs.copyFileSync(source,target);else copyDirWithoutLinks(source,target);
    paperAssets[targetKey]='restored-from-official-bundle';
  };
  copyMissing('format.cls','formatCls');
  copyMissing('fonts','fonts');
  return {record,commonDir:path.join(workDir,'.parse-resources/common'),solveDir:path.join(workDir,'.parse-resources/solve',record.solveScheme),writingRule:path.join(workDir,'.parse-resources/paper/rules.md'),externalDir:path.join(workDir,'.parse-resources/external'),pythonCommon:path.join(workDir,'求解/_common.py'),paperAssets};
}
module.exports={createResourceManager,resolveTaskResources};
