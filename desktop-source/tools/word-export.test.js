'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFileSync } = require('node:child_process');
const { patchMergePaper, patchRenderFlowcharts } = require('../task-word-patch');

test('Word keeps the selected title and numbers TikZ figures where chapters are included', t => {
  const base = fs.mkdtempSync(path.join(process.env.AVERIS_TEST_SCRATCH || require('node:os').tmpdir(), 'word-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const tools = path.join(base, '转word', '工具');
  const assets = path.join(__dirname, '../vendor/kernel-src/assets/word-export');
  fs.mkdirSync(tools, { recursive: true });
  fs.copyFileSync(path.join(assets, '../modeling/paper_artifacts.py'), path.join(tools, 'paper_artifacts.py'));
  fs.copyFileSync(path.join(assets, 'paper_source.py'), path.join(tools, 'paper_source.py'));
  for (const [name, patch] of [['merge_paper.py', patchMergePaper], ['render_flowcharts.py', patchRenderFlowcharts]]) {
    fs.writeFileSync(path.join(tools, name), patch(fs.readFileSync(path.join(assets, name), 'utf8')));
  }
  const master = path.join(base, 'report.tex');
  fs.writeFileSync(path.join(base, '论文.tex'), '\\documentclass{article}\\title{Wrong}');
  fs.writeFileSync(master, [
    '\\documentclass{article}', '% \\title{Ignored}', '\\title{A {nested} title}',
    '\\begin{document}\\maketitle', '\\input{chapter}',
    'Second\\begin{tikzpicture}B\\end{tikzpicture}', '\\end{document}',
  ].join('\n'));
  fs.writeFileSync(path.join(base, 'chapter.tex'), 'First\\begin{tikzpicture}A\\end{tikzpicture}');
  const python = process.env.AVERIS_TEST_PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
  const opts = { cwd: tools, windowsHide: true, env: { ...process.env, PYTHONUTF8: '1', AVERIS_WORD_MAIN_TEX: master } };
  execFileSync(python, ['merge_paper.py'], opts);
  const merged = fs.readFileSync(path.join(base, '转word/merged.tex'), 'utf8');
  assert.match(merged, /PARSE_TITLE A \{nested\} title/);
  assert.match(merged, /First.*流程图1\.png.*Second.*流程图2\.png/s);
  const order = execFileSync(python, ['-c', [
    'import sys',
    'sys.modules["fitz"] = object()',
    'import render_flowcharts as render',
    'render.compile_and_render = lambda body, dest: print(body, dest) or True',
    'render.main()',
  ].join('\n')], opts).toString();
  assert.match(order, /\}A\\end.*流程图1\.png\s+.*\}B\\end.*流程图2\.png/);
  for (const name of ['one','two']) {
    fs.mkdirSync(path.join(base,name));
    fs.writeFileSync(path.join(base,name,'plot.png'),name);
  }
  fs.writeFileSync(path.join(base,'fig.tex'),'\\includegraphics [width=4cm] {plot}');
  fs.writeFileSync(master, [
    '\\graphicspath{{one/}}\\begin{document}',
    '\\begin{center}\\graphicspath{{two/}}\\input{fig}\\end{center}',
    '\\input{fig}\\end{document}',
  ].join('\n'));
  execFileSync(python, ['merge_paper.py'], opts);
  const images = fs.readFileSync(path.join(base, '转word/merged.tex'), 'utf8');
  assert.match(images, /\/two\/plot\.png.*\/one\/plot\.png/s);
  fs.writeFileSync(master,'\\begin{document}\\input{missing}\\end{document}');
  assert.throws(()=>execFileSync(python,['merge_paper.py'],{...opts,stdio:'pipe'}),error=>{
    const reason=error.stderr.toString().trim();
    assert.match(reason,/^找不到论文章节.*missing\.tex$/);
    return true;
  });
});

test('Word respects LaTeX comments and includes, and stops on missing and recursive chapters', t => {
  const base=fs.mkdtempSync(path.join(process.env.AVERIS_TEST_SCRATCH||require('node:os').tmpdir(),'source-'));
  t.after(()=>fs.rmSync(base,{recursive:true,force:true}));
  const file=path.join(base,'report.tex');
  const python=process.env.AVERIS_TEST_PYTHON||(process.platform==='win32'?'python':'python3');
  const expand=(input,preamble='')=>{
    fs.writeFileSync(file,preamble+'\\begin{document}\n'+input+'\nEnd\\end{document}');
    return execFileSync(python,['-X','utf8','-B','-c','from paper_source import document_body; import sys,os; print(document_body(open(sys.argv[1], encoding="utf8").read(),os.path.dirname(sys.argv[1])))',file],
      {cwd:path.join(__dirname,'../vendor/kernel-src/assets/word-export'),windowsHide:true,stdio:'pipe'}).toString().replaceAll('\r\n','\n');
  };
  fs.writeFileSync(path.join(base,'content.tex'),'Current % \\input{old}\nNext');
  fs.writeFileSync(path.join(base,'old.tex'),'Obsolete');
  assert.match(expand('50\\% % \\end{document}\n\\include{content}'),/50\\%[\s]+Current\s+Next\s+End/);
  assert.match(expand('\\input content.tex'),/Current\s+Next/);
  fs.writeFileSync(path.join(base,'new name.tex'),'New');
  assert.match(expand('\\input "content.tex"\\input "new name"\\input{"new name.tex"}'),/Current\s+NextNewNew/);
  assert.match(expand('\\input"new name.tex"\\input% note\n  "new name"\\input % note\n  "new name.tex"'),/NewNewNew/);
  assert.match(expand('\\input% note\n  content.tex'),/Current\s+Next/);
  const literal='One\\\\input"old.tex" \\inputextra \\verb|\\input"old.tex"|';
  assert.ok(expand(literal).includes(literal));
  assert.throws(()=>expand('\\input{missing}'),/missing.tex/);
  const selected=expand('\\include{old}\\include{content}\\input{content}','\\includeonly{content}\n');
  assert.doesNotMatch(selected,/Obsolete/);
  for(const [listed,used] of [['./old','old'],['old','./old']]){
    const body=expand('\\include{'+used+'}\\include{content}','\\includeonly{'+listed+',content.tex}\n');
    assert.doesNotMatch(body,/Obsolete/);
    assert.match(body,/Current/);
  }
  assert.match(expand('\\include{./content.tex}','\\includeonly{./content}\n'),/Current/);
  assert.match(selected,/Current[\s\S]+Current/);
  const sample='\\begin{verbatim}\n\\input{missing} % code\n\\end{document}\n\\end{verbatim}\n\\verb|50%| tail';
  assert.ok(expand(sample).includes(sample));
  const ordinary='One\\\\input{old}\\\\include{missing}';
  assert.ok(expand(ordinary).includes(ordinary));
  assert.match(expand('One\\\\\\input{content}'),/Current/);
  fs.writeFileSync(path.join(base,'part.tex'),'First\n\\endinput Last\nHidden');
  const body=expand('\\input{part}\nConclusion');
  assert.match(body,/First\s+Last\s+Conclusion\s+End/);
  assert.doesNotMatch(body,/endinput|Hidden/);
  assert.match(expand('\\input{con% line break\n  tent}'),/Current\s+Next/);
  assert.match(expand('\\include{content}','\\includeonly{con% line break\ntent}\n'),/Current/);
  const conditional=expand('\\iffalse\\input{missing}\\iftrue X\\fi\\else\\input{content}\\fi\\iftrue Yes\\else No\\fi');
  assert.match(conditional,/Current\s+Next\s*Yes/);
  assert.doesNotMatch(conditional,/No|missing/);
  assert.match(expand('\\iffalse\\endinput\\fi\\verb|\\endinput| visible'),/\\verb\|\\endinput\| visible\s+End/);
  fs.writeFileSync(path.join(base,'last.tex'),'Last page\\end{document}\\input{missing}');
  fs.writeFileSync(path.join(base,'actual'),'No extension');
  fs.writeFileSync(path.join(base,'chapter.ltx'),'Explicit extension');
  assert.equal(expand('\\input{last}\\input{missing}').trim(),'Last page');
  assert.equal(expand('\\input{last}\\iffalse').trim(),'Last page');
  assert.throws(()=>expand('\\iffalse unfinished'),/条件分支/);
  assert.match(expand('\\input{actual}\\input{chapter.ltx}'),/No extensionExplicit extension/);
  fs.writeFileSync(path.join(base,'loop.tex'),'\\input{loop}');
  assert.throws(()=>expand('\\input{loop}'),/loop.tex/);
});

test('Word keeps local paths after a phantom, loads preamble settings and emits stored images only at use', t => {
  const base=fs.mkdtempSync(path.join(os.tmpdir(),'word-settings-'));
  t.after(()=>fs.rmSync(base,{recursive:true,force:true}));
  for (const sub of ['one','two']) {
    fs.mkdirSync(path.join(base,sub));
    fs.writeFileSync(path.join(base,sub,'plot.png'),sub);
  }
  fs.writeFileSync(path.join(base,'options.tex'),'\\graphicspath{{one/}}\\includeonly{kept}');
  fs.writeFileSync(path.join(base,'kept.tex'),'KEPT');
  fs.writeFileSync(path.join(base,'omitted.tex'),'OMITTED');
  const image='\\includegraphics{plot}';
  const tex=['\\input{options}\\newsavebox{\\store}\\sbox{\\store}{'+image+'}',
    '\\begin{document}\\include{kept}\\include{omitted}',
    '\\begin{center}\\graphicspath{{two/}}\\phantom{x}'+image+'\\usebox\\store\\end{center}',
    '\\savebox\\store{'+image+'}\\end{document}'].join('\n');
  const python=process.env.AVERIS_TEST_PYTHON||(process.platform==='win32'?'python':'python3');
  const body=execFileSync(python,['-B','-X','utf8','-c',
    'import sys; from paper_source import document_body; print(document_body(sys.stdin.read(), sys.argv[1]))',base],
    {cwd:path.join(__dirname,'../vendor/kernel-src/assets/word-export'),input:tex,windowsHide:true}).toString();
  assert.match(body,/KEPT/);
  assert.doesNotMatch(body,/OMITTED/);
  assert.deepEqual(body.match(/(?:one|two)\/plot\.png/g),['two/plot.png','one/plot.png']);
});

test('Pandoc image copies use local names and leave literal examples intact', t => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'word-images-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const source=fs.readFileSync(path.join(__dirname,'../vendor/kernel-src/src/services/word-export.js'),'utf8');
  const {patchWordExport}=require('../task-word-patch');
  const script=patchWordExport(source);
  assert.equal(patchWordExport(script),script);
  const copy=new Function('fs','path','require',script.match(/function copyImagesForPandoc\([\s\S]*?\n\}/)[0] +
    '\nreturn copyImagesForPandoc;')(fs,path,require);
  const file=path.join(dir,'merged.tex');
  const literal='\\verb|\\includegraphics{a.png}|\n\\begin{verbatim}\n\\includegraphics{b.png}\n\\end{verbatim}';
  fs.writeFileSync(path.join(dir,'real.png'),'image');
  fs.writeFileSync(file,literal+'\n\\includegraphics{real.png}');
  assert.deepEqual(copy(file,dir,dir),[]);
  const result=fs.readFileSync(file,'utf8');
  assert.ok(result.startsWith(literal));
  const image=result.split('\n').at(-1).match(/\{(.+)\}/)[1];
  assert.equal(image,path.basename(image));
  assert.equal(fs.readFileSync(path.join(dir,image),'utf8'),'image');
  fs.writeFileSync(file,'\\includegraphics{missing.png}');
  assert.equal(copy(file,dir,dir).length,1);
});

test('Word accepts legal environment spacing, keeps verbatim input examples and ignores discarded text', () => {
  const python = process.env.AVERIS_TEST_PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
  const body = source => execFileSync(python, ['-B', '-c',
    'import sys; from paper_source import document_body; print(document_body(sys.stdin.read(), "."))'], {
    cwd: path.join(__dirname, '../vendor/kernel-src/assets/word-export'), windowsHide: true, input: source, stdio: 'pipe',
  }).toString();
  assert.match(body('\\begin {document}First\\end {document}'), /First/);
  assert.match(body('\\begin{document}Last\\end{document}\n\\iffalse'), /Last/);
  assert.match(body('\\begin{document}Last\\end% comment\n{document}\n\\iffalse'), /Last/);
  assert.match(body('\\begin{document}\\verb X\\end{document}X tail\\end{document}'), /\\verb\|\\end\{document\}\| tail/);
  for (const literal of ['\\verb X\\input{ghost}X', '\\verb\n|\\input{ghost}|',
    '\\begin% note\n{verbatim}\n\\input{ghost}\n\\end{verbatim}', '\\verb |\\input{ghost}|', '\\begin {verbatim}\n\\input{ghost}\n\\end{verbatim}']) {
    assert.match(body('\\begin{document}\n' + literal + '\n\\end{document}'), /\\input\{ghost\}/);
  }
  const starred = body('\\begin{document}\\begin {verbatim*}\n\\input{ghost}\n\\end{verbatim*}\\end{document}');
  assert.match(starred, /\\begin\{verbatim\}\s+\\input\{ghost\}\s+\\end\{verbatim\}/);
  assert.throws(() => body('\\begin{document}\\iffalse X\\end{document}'));
});
