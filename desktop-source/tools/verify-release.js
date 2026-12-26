'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..'),asar=require(require.resolve('@electron/asar',{paths:[path.join(root,'vendor/node_modules')]}));
const manifest=JSON.parse(fs.readFileSync(path.join(root,'dist/manifest.json'),'utf8'));
const candidate=process.argv.includes('--candidate');
const deployed=path.join(root,candidate?'dist/resources/app.asar':'Averis-app/resources/app.asar');
const hash=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
if(!candidate)assert.equal(hash(fs.readFileSync(deployed)),manifest.asarSha256);
assert.equal(hash(fs.readFileSync(manifest.exePath)),manifest.exeSha256);
assert.equal(JSON.parse(asar.extractFile(deployed,'package.json')).version,manifest.version);
const mappings={};
for(const file of ['app.js','bridge.js','chart-library.js','index.html','styles.css','tokens.css','ui/state.js','ui/workbench.js','ui/workbench.css','ui-next/workbench.js','ui-next/workbench.css','ui-next/settings.js','ui-next/settings.css','ui-next/appearance.js','ui-next/inspector.js','ui-next/inspector.css','ui-next/preflight.js','ui-next/visual-tokens.css','ui-next/mark-v2-convergence.svg'])mappings['renderer/'+file]=file;
for (const file of [
  'ui-next/paper.js',
  'ui-next/results.js',
  'ui-next/controls.js',
  'ui-next/motion.js',
  'vendor/anime.waapi.min.js',
  'vendor/anime.LICENSE.md',
  'ui-next/math.svg',
  'ui-next/survey.svg'
]) {
  mappings['renderer/' + file] = file;
}
for(const file of ['src/services/responses-adapter.js','src/services/task/survey-prompt.js'])mappings[file]='vendor/kernel-src/'+file;
for(const [inside,source] of Object.entries(mappings))assert.equal(hash(asar.extractFile(deployed,path.normalize(inside))),hash(fs.readFileSync(path.join(root,source))),inside+' 与源码不一致');
const generated=['preload.js','src/ipc/task.js','src/ipc/settings.js','src/ipc/system.js','src/services/task/index.js','src/services/task/runner.js','src/services/workbench-service.js','src/services/file.js','src/services/project.js','src/services/history.js','src/core/bootstrap.js','src/core/task-status.js','src/core/config.js','src/core/display-version.js','src/core/window.js','src/core/averis-tray.js'];
for(const inside of generated)assert.equal(hash(asar.extractFile(deployed,path.normalize(inside))),hash(fs.readFileSync(path.join(root,'dist/kernel',inside))),inside+' 与装配内核不一致');
assert.equal(JSON.parse(asar.extractFile(deployed,path.normalize('assets/averis-chart-index.json'))).items.length,2988);
console.log(JSON.stringify({success:true,candidate,version:manifest.version,sourceFiles:Object.keys(mappings).length,generatedFiles:generated.length,chartReferences:2988,asarSha256:hash(fs.readFileSync(deployed)),exePath:manifest.exePath},null,2));
