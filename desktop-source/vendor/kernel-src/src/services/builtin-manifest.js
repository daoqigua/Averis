'use strict';
// One content manifest for both packaging and runtime. No timestamps in its version.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const MANIFEST = '.builtin-manifest.json';
const TOOLS = [
  'plot_quality.py',
  'paper_artifacts.py',
  'modeling_checks.py',
  'evidence_cases.py',
  'plot_gallery.py',
  'validate_results.py',
  'paper_consistency.py',
  'domain_packs/__init__.py',
  'domain_packs/legacy_drying.py',
  'engines/__init__.py',
  'engines/common.py',
  'engines/optimization_engine.py',
  'engines/prediction_engine.py',
  'engines/evaluation_engine.py',
  'engines/statistics_engine.py',
  'engines/simulation_engine.py',
  'engines/engine_cli.py',
];
const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
function listFiles(root, relative = '') {
  const files = [];
  for (const entry of fs.readdirSync(path.join(root, relative), { withFileTypes: true }).sort((a,b)=>a.name.localeCompare(b.name,'en'))) {
    if (entry.name.startsWith('.') || entry.name === '__pycache__' || /\.(pyc|aux|log|synctex\.gz)$/i.test(entry.name)) continue;
    const rel = relative ? relative + '/' + entry.name : entry.name;
    if (entry.isSymbolicLink()) throw new Error('RESOURCE_SYMLINK: ' + rel);
    if (entry.isDirectory()) files.push(...listFiles(root, rel));
    else if (entry.isFile()) files.push(rel);
  }
  return files.sort();
}
function safePath(root, rel) {
  if (typeof rel !== 'string' || !rel || rel.includes('\\') || path.isAbsolute(rel) || rel.split('/').some(x=>!x || x === '..' || x === '.')) throw new Error('RESOURCE_PATH_INVALID');
  const resolved = path.resolve(root, rel);
  if (!resolved.startsWith(path.resolve(root) + path.sep)) throw new Error('RESOURCE_PATH_ESCAPE');
  assertNoLinks(resolved);
  return resolved;
}
function assertNoLinks(file) {
  let current=path.resolve(file);
  while(true){
    try{if(fs.lstatSync(current).isSymbolicLink())throw new Error('RESOURCE_SYMLINK: '+current);}
    catch(e){if(e.code!=='ENOENT')throw e;}
    const parent=path.dirname(current);if(parent===current)break;current=parent;
  }
}
function versionOf(files, runtimeFiles = {}) { return hash(Buffer.from(JSON.stringify({ files, runtimeFiles }))).slice(0,16); }
function generateManifest(root, previous = {}) {
  const files = {};
  for (const rel of listFiles(root)) {
    const data = fs.readFileSync(safePath(root,rel));
    const digest = hash(data), old = previous.files?.[rel];
    const previousHashes = [...new Set([...(old?.previousHashes || []), old?.hash].filter(x=>/^[a-f0-9]{64}$/.test(x || '') && x !== digest))].sort();
    files[rel] = { size: data.length, hash: digest, ...(previousHashes.length ? {previousHashes} : {}) };
  }
  const runtimeFiles = {};
  for (const name of TOOLS) {
    const rel = 'assets/modeling/' + name, file = path.join(root,'..',rel);
    if (fs.existsSync(file)) { const data=fs.readFileSync(file);runtimeFiles[rel]={size:data.length,hash:hash(data)}; }
  }
  return { schemaVersion:'parse.builtin-manifest.2',version:versionOf(files,runtimeFiles),files,runtimeFiles };
}
function readManifest(root) { return JSON.parse(fs.readFileSync(path.join(root,MANIFEST),'utf8')); }
function verifyManifest(root, manifest) {
  const errors = [];
  try {
    if (manifest.schemaVersion !== 'parse.builtin-manifest.2' || manifest.version !== versionOf(manifest.files,manifest.runtimeFiles)) errors.push('manifest_version_mismatch');
    const actual = listFiles(root), declared = Object.keys(manifest.files || {}).sort();
    if (JSON.stringify(actual) !== JSON.stringify(declared)) errors.push('manifest_inventory_mismatch');
    for (const [prefix, entries] of [[root,manifest.files],[path.dirname(root),manifest.runtimeFiles]]) {
      for (const [rel, info] of Object.entries(entries || {})) {
        const file=safePath(prefix,rel);
        if (!fs.existsSync(file)) { errors.push('missing:'+rel);continue; }
        const data=fs.readFileSync(file);
        if (data.length !== info.size || hash(data) !== info.hash) errors.push('hash_mismatch:'+rel);
      }
    }
  } catch(e) { errors.push(e.message); }
  return {ok:errors.length===0,version:manifest?.version,checked:Object.keys(manifest?.files || {}).length,errors};
}
function assertManifest(root) {
  let m;
  try { m=readManifest(root); } catch(e) { throw new Error('RESOURCE_MANIFEST_MISSING: '+root); }
  const result=verifyManifest(root,m);
  if (!result.ok) throw new Error('RESOURCE_INTEGRITY: '+result.errors.join('; '));
  return m;
}
function assertRequiredRules(root, manifest) {
  const required=['templates.json','common/主引导.md','common/题目/读题规则.md','common/数据/读数据规则.md','paper/rules.md','paper/system/cls/format.cls'];
  for (const scheme of ['parse内置','parse绘图专精']) for (const rel of ['求解规范.md','求解计划模板.md','_common.py',...['1-约束规则.md','2-代码模板.md','3-绘图方法.md','4-求解计划.md'].map(x=>'modules/'+x)]) required.push('solve/'+scheme+'/'+rel);
  for (const rel of required) if (!manifest.files[rel]) throw new Error('RESOURCE_REQUIRED_MISSING: '+rel);
  const templates=JSON.parse(fs.readFileSync(path.join(root,'templates.json'),'utf8')).templates;
  if (!Array.isArray(templates) || !templates.length) throw new Error('RESOURCE_TEMPLATE_COUNT'); /* _averisTemplateCount */
  for (const t of templates) if (!manifest.files['paper/system/main/'+t.paperFormat+'.tex']) throw new Error('RESOURCE_TEMPLATE_MISSING: '+t.paperFormat);
  for (const name of TOOLS) if (!manifest.runtimeFiles['assets/modeling/'+name]) throw new Error('RESOURCE_TOOL_MISSING: '+name);
  return required;
}
module.exports={MANIFEST,TOOLS,hash,listFiles,safePath,assertNoLinks,generateManifest,readManifest,verifyManifest,assertManifest,assertRequiredRules};
