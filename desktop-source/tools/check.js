'use strict';
const {spawnSync}=require('node:child_process');
const path=require('node:path');
const root=path.resolve(__dirname,'..');
const fs=require('node:fs');
const scratch=process.env.AVERIS_TEST_SCRATCH||path.join(root,'.yanagent','tests');
fs.mkdirSync(scratch,{recursive:true});
const files=fs.readdirSync(path.join(root,'tools')).filter(name=>name.endsWith('.test.js')).sort().map(name=>'tools/'+name);
const release=[
  'dist/task-preread.test.js','dist/revision-ui.test.js',
  ...['task-flow','task-cancellation','task-safety-integration','task-resume','task-language','user-experience','task-terminal','task-build-composition','ux-onboarding','release-manifest','editor-preservation','task-attachments','task-chat','task-operation-lock','task-revisions','problem-spec-safety','task-word','file-download','window-state','apmcm-template'].map(n=>'dist/'+n+'.test.js')
];
const provided=release.filter(name=>fs.existsSync(path.join(root,name)));
console.log('Source suites: '+files.length+' | Additional release suites available: '+provided.length+'/'+release.length);
if(provided.length!==release.length)console.warn('Not provided in this checkout: '+release.filter(name=>!provided.includes(name)).join(', '));
files.push(...provided);
const r=spawnSync(process.execPath,['--test',...files],{cwd:root,stdio:'inherit',env:{...process.env,NODE_PATH:[path.join(root,'vendor/kernel-src/node_modules'),process.env.NODE_PATH].filter(Boolean).join(path.delimiter),TEMP:scratch,TMP:scratch,AVERIS_TEST_SCRATCH:scratch}});
process.exitCode=r.status|| (r.error?1:0);
