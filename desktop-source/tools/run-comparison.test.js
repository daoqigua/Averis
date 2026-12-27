'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const {parse,summarize,compareColumns}=require('../ui-next/results');
test('long data tables use all observations, convert declared units and reject incompatible ones',()=>{
  const before=parse('mass.csv','mass (g),time [ms]\n'+'1000,50\n'.repeat(1200)+'2201,50\n');
  const after=parse('mass.json',JSON.stringify([{ 'mass (kg)':2, 'time [s]':1, stats:{score:3}}]));
  assert.equal(before.rows.length,1201);
  assert.equal(after.head.at(-1),'stats.score');
  const diff=compareColumns(summarize(before),summarize(after));
  assert.equal(diff.length,2);
  assert.ok(Math.abs(diff[0].previous-1.001)<1e-10);
  assert.equal(diff[1].previous,0.05);
  assert.equal(compareColumns(summarize(before),summarize(parse('units.csv','mass (s)\n3'))).length,0);
});

test('two completed attempts retain their own file metrics and lineage after a cold start',t=>{
  const base=fs.mkdtempSync(path.join(process.env.AVERIS_TEST_SCRATCH||require('node:os').tmpdir(),'rounds-'));
  t.after(()=>fs.rmSync(base,{recursive:true,force:true}));
  const project=path.join(base,'example');fs.mkdirSync(project);
  const create=()=>require('../vendor/kernel-src/src/services/workbench-service').createStore(path.join(base,'state'),{projectAllowed:p=>p===project});
  const store=create();
  const file=path.join(project,'result.csv');
  for(const [index,data] of ['mass (g)\n1000','mass (kg)\n2.0'].entries()){
    const run=store.beginRun(project,'local','solve');
    fs.writeFileSync(file,data);
    const when=1700000000+0.0006+index*0.0002;
    fs.utimesSync(file,when,when);
    store.runEvent(project,run,'done',{completionStatus:'COMPLETED'});
  }
  const snapshot=create().dispatch('projectRead',{path:project});
  assert.equal(snapshot.history.length,2);
  const [second,first]=snapshot.history;
  assert.equal(snapshot.files[0].runId,second.runId);
  assert.notEqual(first.runId,second.runId);
  const delta=compareColumns(first.artifacts[0].tables[0].columns,second.artifacts[0].tables[0].columns);
  assert.equal(delta[0].delta,1);
  assert.ok(store.dispatch('systemMetrics').usedBytes>0);
});
