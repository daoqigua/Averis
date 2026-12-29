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
  const compact=create().dispatch('projectRead',{path:project,historyLimit:0});
  assert.equal(compact.files[0].runId,second.runId);
  assert.equal(compact.history.length,0);
  assert.notEqual(first.runId,second.runId);
  const delta=compareColumns(first.artifacts[0].tables[0].columns,second.artifacts[0].tables[0].columns);
  assert.equal(delta[0].delta,1);
  assert.ok(store.dispatch('systemMetrics').usedBytes>0);
});

test('Excel numeric formats do not round stored observations or omit percentages',t=>{
  const xlsx=require('xlsx'),base=fs.mkdtempSync(path.join(process.env.AVERIS_TEST_SCRATCH||require('node:os').tmpdir(),'xlsx-'));
  t.after(()=>fs.rmSync(base,{recursive:true,force:true}));
  const project=path.join(base,'sheet');fs.mkdirSync(project);
  const store=require('../vendor/kernel-src/src/services/workbench-service').createStore(path.join(base,'store'),{projectAllowed:p=>p===project});
  const run=store.beginRun(project,'sample','solve'),book=xlsx.utils.book_new();
  for(const format of ['General','0']){
    const sheet=xlsx.utils.aoa_to_sheet([['质量','比例'],[1.1,0.325],[1.2,0.485]]);
    sheet.A2.z=sheet.A3.z=format;sheet.B2.z=sheet.B3.z='0%';
    xlsx.utils.book_append_sheet(book,sheet,format);
  }
  const durations=xlsx.utils.aoa_to_sheet([['时长','累计分钟','日期','紧凑日期'],[0.25,1.25,45657,45657],[0.5,1.5,45658,45658]]);
  for(const row of [2,3]){
    durations['A'+row].z='[h]:mm';
    durations['B'+row].z='[mm]:ss';
    durations['C'+row].z='yyyy-mm-dd';
    durations['D'+row].z='yyyymmdd';
  }
  xlsx.utils.book_append_sheet(book,durations,'时间');
  xlsx.writeFile(book,path.join(project,'检查.xlsx'));
  store.runEvent(project,run,'done');
  const tables=store.dispatch('projectRead',{path:project}).history[0].artifacts[0].tables;
  assert.deepEqual(tables.map(t=>t.columns.map(c=>Number(c.mean.toFixed(4)))),[[1.15,0.405],[1.15,0.405],[0.375,1.375]]);
  assert.deepEqual(tables[2].columns.map(c=>c.label),['时长','累计分钟']);
});

test('elapsed workbook days and numeric hours agree in both directions with minutes',t=>{
  const xlsx=require('xlsx'),base=fs.mkdtempSync(path.join(process.env.AVERIS_TEST_SCRATCH||require('node:os').tmpdir(),'hours-'));
  t.after(()=>fs.rmSync(base,{recursive:true,force:true}));
  const project=path.join(base,'sheet');fs.mkdirSync(project);
  const store=require('../vendor/kernel-src/src/services/workbench-service').createStore(path.join(base,'store'),{projectAllowed:p=>p===project});
  const book=xlsx.utils.book_new(),run=store.beginRun(project,'sample','solve');
  for(const [name,label,n,format] of [['累计','h',.25,'[h]:mm'],['小时','h',6,'0'],['分钟','min',360,'0']]){
    const sheet=xlsx.utils.aoa_to_sheet([['班次','工时 ('+label+')'],['甲',n],['乙',null],['丙',2*n]],{origin:'C3'});
    sheet['!ref']='C3:D6';sheet.D4.z=sheet.D6.z=format;
    xlsx.utils.book_append_sheet(book,sheet,name);
  }
  xlsx.writeFile(book,path.join(project,'hours.xlsx'));
  store.runEvent(project,run,'done');
  const [days,hours,minutes]=store.dispatch('projectRead',{path:project}).history[0].artifacts[0].tables.map(row=>row.columns);
  assert.equal(days[0].mean,.375);
  const legacy=[{label:'工时 (h)',mean:.375,count:2}];
  assert.equal(compareColumns(legacy,minutes,true)[0].unknownTimeUnit,true);
  assert.equal(compareColumns(days,legacy,true)[0].unknownTimeUnit,true);
  for(const [first,last,n] of [[days,minutes,540],[minutes,days,9],[days,hours,9],[hours,minutes,540]]){
    const [diff]=compareColumns(first,last,true);
    assert.deepEqual([diff.previous,diff.current,diff.delta,diff.count],[n,n,0,2]);
  }
});

test('elapsed workbook columns reject numeric text in either order and ignore blanks',t=>{
  const xlsx=require('xlsx'),base=fs.mkdtempSync(path.join(process.env.AVERIS_TEST_SCRATCH||require('node:os').tmpdir(),'mixed-'));
  t.after(()=>fs.rmSync(base,{recursive:true,force:true}));
  const project=path.join(base,'sheet');fs.mkdirSync(project);
  const store=require('../vendor/kernel-src/src/services/workbench-service').createStore(path.join(base,'store'),{projectAllowed:p=>p===project});
  const book=xlsx.utils.book_new(),run=store.beginRun(project,'sample','solve');
  const sheet=xlsx.utils.aoa_to_sheet([
    ['工时 (h)','反向 (h)','累计 (h)','普通 (h)','文本 (h)'],
    [.25,'12',.25,6,'6'],['12',.25,' ','12','12'],[null,null,.5,null,null]
  ]);
  for(const key of ['A2','B3','C2','C4'])sheet[key].z='[h]:mm';
  sheet.A3.z='@';
  xlsx.utils.book_append_sheet(book,sheet,'工时记录');
  xlsx.writeFile(book,path.join(project,'hours.xlsx'));
  store.runEvent(project,run,'done');
  const [table]=store.dispatch('projectRead',{path:project}).history[0].artifacts[0].tables;
  assert.deepEqual(table.columns.map(c=>[c.label,c.mean,c.count]),[['累计 (h)',.375,2],['普通 (h)',9,2],['文本 (h)',9,2]]);
});
