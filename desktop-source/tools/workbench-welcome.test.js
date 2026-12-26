'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');

const root=path.resolve(__dirname,'..');
const source=fs.readFileSync(path.join(root,'ui-next/workbench.js'),'utf8');
const css=fs.readFileSync(path.join(root,'ui-next/workbench.css'),'utf8');

test('new project keeps both contest choices and their illustrations in the type selector',()=>{
  const start=source.indexOf('  function renderNew() {');
  const end=source.indexOf('  function dropButtons(',start);
  assert.ok(start>=0&&end>start,'the new-project renderer remains available');
  const view=source.slice(start,end);

  assert.match(view,/<div class="av-type-options" role="radiogroup" aria-label="项目类型">/);
  assert.match(view,/name="projectType" value="math"/);
  assert.match(view,/name="projectType" value="survey"/);
  assert.match(view,/src="ui-next\/math\.svg\?v=24"/);
  assert.match(view,/src="ui-next\/survey\.svg\?v=24"/);
  assert.match(css,/\.av-type-illustration\s*\{[^}]*object-fit:contain/);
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
