'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');

const root=path.resolve(__dirname,'..');
const source=fs.readFileSync(path.join(root,'ui-next/workbench.js'),'utf8');

test('new project keeps both contest choices and their descriptions in the type selector',()=>{
  const start=source.indexOf('  function renderNew() {');
  const end=source.indexOf('  function dropButtons(',start);
  assert.ok(start>=0&&end>start,'the new-project renderer remains available');
  const view=source.slice(start,end);

  assert.match(view,/<div class="av-type-options" role="radiogroup" aria-label="项目类型">/);
  assert.match(view,/name="projectType" value="math"/);
  assert.match(view,/name="projectType" value="survey"/);
  assert.match(view,/<strong>数学建模<\/strong><small>赛题、数据、求解与论文<\/small>/);
  assert.match(view,/<strong>正大杯 \/ 市场调查<\/strong><small>问卷、调研数据与团队审核<\/small>/);
});

test('math modeling and survey retain separate setup guidance and both save and run actions',()=>{
  const start=source.indexOf('  function renderNew() {');
  const end=source.indexOf('  function dropButtons(',start);
  const view=source.slice(start,end);

  assert.match(view,/survey\?'<p>按选题、设计、回收、分析、报告、交付六个阶段审核实际材料/);
  assert.match(source,/论文模板/);
  assert.match(source,/求解模型 ID/);
  assert.match(view,/data-action="save-draft"/);
  assert.match(view,/data-action="start"/);
  assert.match(view,/保存项目不会启动求解/);
});
