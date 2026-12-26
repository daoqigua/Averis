'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const root = path.resolve(__dirname, '..');
const css = fs.readFileSync(path.join(root, 'ui-next/workbench.css'), 'utf8');
const tokens = fs.readFileSync(path.join(root, 'ui-next/visual-tokens.css'), 'utf8');
const ui = fs.readFileSync(path.join(root, 'ui-next/workbench.js'), 'utf8');

function stripCommentsAndStrings(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, match => match.replace(/[^\n]/g, ' '))
    .replace(/'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"/g, match => match.replace(/[^\n]/g, ' '));
}

test('dashboard, sidebar and composer styles are balanced and their surface rules remain workbench-scoped', () => {
  for (const source of [css, tokens]) {
    let depth = 0;
    for (const char of stripCommentsAndStrings(source)) {
      if (char === '{') depth++;
      if (char === '}') depth--;
      assert.ok(depth >= 0, 'CSS must not close a block before it opens');
    }
    assert.equal(depth, 0, 'all CSS blocks must close');
    assert.doesNotMatch(source, /@import\s|url\(\s*["']?https?:/i, 'styles must not load remote assets');
  }
  for (const selector of ['body.av-next .av-dashboard {', 'body.av-next .av-start-type {', 'body.av-next .av-sidebar {', 'body.av-next .av-project-list-toggle {', 'body.av-next .av-composer-wrap .av-composer {']) {
    assert.ok(tokens.includes(selector), `surface selector must stay workbench-scoped: ${selector}`);
  }
  assert.match(css, /body\.av-next \.app-shell\[hidden\]\s*\{\s*display:\s*none\s*!important/);
  for (const hook of ['av-dashboard','av-intro','av-start-type','av-first-steps','av-starters','av-draft-strip','av-project-heading','av-project-count','av-project-list-toggle','av-empty-actions','av-composer-wrap','av-composer-tools','av-composer-footer','av-attach-tool']) {
    assert.ok(ui.includes(hook), `production markup should keep existing hook .${hook}`);
  }
  assert.doesNotMatch(ui, /av-welcome-symbol|av-welcome-eyebrow|av-welcome-suggestion-index/);
});

test('dashboard centers illustrated project choices and adapts to narrow and short workspaces', () => {
  assert.match(tokens, /\.av-bound\s*\{\s*width:min\(1056px,100%\);margin:0 auto;/);
  assert.match(tokens, /body\.av-next \.av-dashboard\s*\{\s*padding:clamp\(26px,5vh,60px\) clamp\(24px,4cqw,64px\);/);
  assert.match(tokens, /\.av-intro\s*\{\s*display:grid;grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
  assert.match(tokens, /body\.av-next \.av-start-type\s*\{[^}]*isolation:isolate;overflow:hidden;[^}]*min-height:clamp\(178px,22cqw,222px\)/);
  assert.match(tokens, /\.av-start-type img\s*\{\s*position:absolute;z-index:-1;width:53%;height:96%;object-fit:contain;right:1%;top:2%;pointer-events:none;/);
  assert.match(tokens, /@container workspace \(max-width:640px\)\s*\{\s*\.av-intro,\.av-starters>div\s*\{\s*grid-template-columns:minmax\(0,1fr\)/);
  assert.match(tokens, /\.av-first-steps ol\s*\{\s*grid-template-columns:1fr 1fr;/);
  assert.match(tokens, /@media \(max-height:755px\)\s*\{\s*body\.av-next \.av-dashboard\s*\{\s*padding-block:18px;/);
  assert.match(css, /\.av-type-options,\.av-config-grid\s*\{\s*grid-template-columns:\s*1fr;/);
  assert.match(css, /html\.is-electron body\.av-next \.av-titlebar\s*\{\s*padding-right:142px/);
});

test('dashboard and new-project form keep both original local illustrations', () => {
  assert.match(ui, /\['math','数学建模','导入赛题与数据','建模、求解与验证'\],\['survey','市场调查','整理问卷与样本','分析数据与团队审核'\]/);
  assert.ok(ui.includes('<img src="ui-next/${type}.svg?v=24" alt="">'));
  assert.match(ui, /src="ui-next\/math\.svg\?v=24" alt="" aria-hidden="true"/);
  assert.match(ui, /src="ui-next\/survey\.svg\?v=24" alt="" aria-hidden="true"/);
  const expected = {
    'math.svg': '272c6b5eaabd0e92dc831888130f63b5012272dcd4d69deca50ecdc9643d2610',
    'survey.svg': '34e0715f9251d2f59c0d68ceef83ceac903983f6458498c606effafe58d932ba'
  };
  for (const [file, hash] of Object.entries(expected)) {
    const bytes = fs.readFileSync(path.join(root, 'ui-next', file));
    assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'), hash, `${file} must match the delivered original artwork`);
    assert.match(bytes.toString('utf8'), /<svg\b[^>]*viewBox=/);
    assert.doesNotMatch(bytes.toString('utf8'), /<(?:script|foreignObject)\b|(?:href|src)=["']https?:\/\//i);
  }
});

test('project launch and task composer retain adaptive inputs, glass and accessibility fallbacks', () => {
  assert.match(tokens, /body\.av-next \.av-thread\.av-thread-launch\s*\{\s*justify-content:flex-end;/);
  assert.match(tokens, /body\.av-next \.av-thread\.av-thread-launch\s*\{[^}]*padding-bottom:0/);
  assert.match(tokens, /body\.av-next \.av-thread-launch \.av-thread-empty\s*\{\s*margin:0 auto 10px/);
  assert.match(tokens, /body\.av-next \.av-composer textarea\s*\{[^}]*resize:none!important/);
  assert.match(tokens, /body\.av-next \.av-composer textarea\s*\{[^}]*box-sizing:border-box/);
  assert.match(tokens, /body\.av-next \.av-composer textarea\s*\{[^}]*field-sizing:content/);
  assert.match(tokens, /body\.av-next \.av-composer textarea\s*\{[^}]*box-shadow:none!important/);
  assert.match(tokens, /body\.av-next \.av-composer-wrap \.av-composer:focus-within\s*\{\s*border-color:var\(--av-focus\);box-shadow:0 0 0 2px var\(--av-blue-soft\);/);
  assert.match(tokens, /body\.av-next \.av-task \.av-composer-wrap \.av-composer\s*\{\s*width:100%;max-width:none;/);
  assert.match(tokens, /body\.av-next \.av-composer-wrap \.av-composer-footer\s*\{[^}]*flex-wrap:wrap;/);
  assert.match(css, /@supports\s*\(\(backdrop-filter:blur\(1px\)\) or \(-webkit-backdrop-filter:blur\(1px\)\)\)/);
  assert.match(css, /body\.av-next:not\(\[data-material="solid"\]\):not\(\[data-material="performance"\]\) \.av-composer\s*\{[^}]*backdrop-filter:blur\(var\(--av-material-blur\)\)/);
  assert.match(css, /@media\s*\(prefers-reduced-transparency:reduce\)/);
  assert.match(css, /@media\s*\(forced-colors:active\)/);
  assert.match(css, /@media\s*\(prefers-reduced-motion:reduce\)/);
  assert.match(tokens, /body\.av-next \.av-composer\s*\{\s*color:CanvasText; background:Canvas; border-color:CanvasText; box-shadow:none; backdrop-filter:none;/);
  assert.match(tokens, /@media \(forced-colors:active\)\s*\{\s*body\.av-next \.av-suggestion-arrow\s*\{\s*color:CanvasText; opacity:1;/);
});

test('sidebar retains responsive desktop width, search count and touch-friendly project rows', () => {
  assert.match(tokens, /--av-rail-width:clamp\(196px,17vw,232px\)/);
  assert.match(tokens, /body\.av-next \.av-sidebar\s*\{\s*width:var\(--av-rail-width\);flex-basis:var\(--av-rail-width\)/);
  assert.match(css, /body\.av-next \.av-project-heading\s*\{[^}]*border-bottom/);
  assert.match(css, /body\.av-next \.av-project-count\s*\{[^}]*height:21px/);
  assert.match(css, /body\.av-next \.av-project-row \.av-project\s*\{[^}]*min-height:44px/);
  assert.match(css, /body\.av-next \.av-project-list-toggle\s*\{[^}]*min-height:36px/);
  assert.match(ui, /const heading=state\.query\?`<div class="av-project-heading"><span>搜索结果<\/span><span class="av-project-count">\$\{list\.length\}/);
  assert.match(ui, /class="av-project-list-toggle" data-action="toggle-project-list" data-more="\$\{more\}" aria-expanded="\$\{state\.projectsExpanded\}"/);
  assert.match(tokens, /\.av-project-list-toggle\[aria-expanded=true\] svg\s*\{\s*rotate:-90deg;/);
  assert.match(css, /body\.av-next \.av-sidebar\s*\{\s*position:absolute;[^}]*width:min\(280px, 82vw\)/);
});

test('mobile header keeps direct model settings available without squeezing the workspace title', () => {
  assert.doesNotMatch(css, /\.av-titlebar \.av-model,\s*\.av-titlebar \.av-divider\s*\{\s*display:\s*none;/);
  assert.match(css, /body\.av-next \.av-title-project\s*\{\s*display:none;/);
});
