'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');

const root=path.resolve(__dirname,'..');
const workbench=fs.readFileSync(path.join(root,'ui-next/workbench.js'),'utf8');
const styles=fs.readFileSync(path.join(root,'ui-next/visual-tokens.css'),'utf8');
const workbenchStyles=fs.readFileSync(path.join(root,'ui-next/workbench.css'),'utf8');

test('the friend-version empty-project dashboard keeps its math and survey illustrations',()=>{
  assert.match(workbench,/const welcome=`<section class="av-intro" aria-label="选择项目类型">/);
  assert.match(workbench,/\[\['math','数学建模','导入赛题与数据','建模、求解与验证'\],\['survey','市场调查','整理问卷与样本','分析数据与团队审核'\]\]/);
  assert.match(workbench,/class="av-start-type" data-action="new" data-type="\$\{type\}"/);
  assert.match(workbench,/ui-next\/\$\{type\}\.svg\?v=24/);

  for(const asset of ['math.svg','survey.svg']) {
    const svg=fs.readFileSync(path.join(root,'ui-next',asset),'utf8');
    assert.match(svg,/<svg\b/);
  }

  assert.match(styles,/\.av-start-type img\s*\{[^}]*position:absolute[^}]*object-fit:contain/);
});

test('new-project type cards display the same two accessible decorative illustrations',()=>{
  const newPage=workbench.slice(workbench.indexOf('function renderNew()'),workbench.indexOf('function dropButtons('));
  assert.match(newPage,/<img class="av-type-illustration" src="ui-next\/math\.svg\?v=24" alt="" aria-hidden="true">/);
  assert.match(newPage,/<img class="av-type-illustration" src="ui-next\/survey\.svg\?v=24" alt="" aria-hidden="true">/);
  assert.match(workbenchStyles,/\.av-type-option\s*\{[^}]*position:relative[^}]*overflow:hidden/);
  assert.match(workbenchStyles,/\.av-type-illustration\s*\{[^}]*position:absolute[^}]*object-fit:contain[^}]*pointer-events:none/);
  assert.match(workbenchStyles,/@media\s*\(max-width:\s*860px\)[\s\S]*\.av-type-illustration/);
});
