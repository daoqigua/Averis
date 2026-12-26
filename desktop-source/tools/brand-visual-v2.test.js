'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const root=path.resolve(__dirname,'..');
const read=p=>fs.readFileSync(path.join(root,p),'utf8');

test('app shell title, local orbital mark and renderer assets use the delivered r25 identity',()=>{
  const html=read('index.html');
  assert.match(html,/<title>Averis · 数学建模工作台<\/title>/);
  assert.match(html,/<link rel="icon" type="image\/svg\+xml" href="ui-next\/mark-v2-convergence\.svg\?v=5\.1\.0-r25">/);
  const assetVersions=Array.from(html.matchAll(/(?:href|src)="[^"?]+\?v=([^"]+)"/g),match=>match[1]);
  assert.ok(assetVersions.length>=16,'renderer assets should be cache-versioned');
  assert.deepEqual([...new Set(assetVersions)],['5.1.0-r25'],'the renderer must use a consistent release cache version');
  assert.doesNotMatch(html,/href="data:image\/svg\+xml,[^"]*#0071E3/);
  const mark=read('ui-next/mark-v2-convergence.svg');
  assert.match(mark,/<svg[^>]+viewBox="0 0 32 32"/);
  assert.match(mark,/<path d="M2\.2 27 15\.7 1\.8 29\.6 27h-6\.3L15\.7 12 8\.2 27z" fill="currentColor"/);
  assert.match(mark,/<ellipse cx="16" cy="21\.5" rx="15\.1" ry="4\.8" transform="rotate\(-22 16 21\.5\)"/);
  assert.doesNotMatch(mark,/<(?:script|image|foreignObject)\b|(?:href|src)=["']https?:\/\//i);
});

test('visual tokens define offline cool-white, blue-rail and graphite palettes plus Windows CJK fallbacks',()=>{
  const css=read('ui-next/visual-tokens.css');
  for(const value of ['#ffffff','#0c2240','#114fb0','#162438','#2b3b51','#e5effc','#f4f8fe','#0f1115','#f1f3f4','#8ab4f8','Segoe UI Variable Text','Noto Sans SC','--av-custom-light-bg','--av-custom-dark-bg'])assert.ok(css.includes(value),value);
  assert.match(css,/body\.av-next\[data-palette=pure\]\s*\{\s*--av-rail:#e5effc;--av-rail-selected:#fff;--av-rail-accent:var\(--av-blue\)/);
  assert.doesNotMatch(css,/@import\s|https?:\/\//i);
  assert.doesNotMatch(css,/Mona Sans|Source Han Sans SC/);
});

test('settings and inspector inherit the new local type and semantic color tokens',()=>{
  const settings=read('ui-next/settings.css'),inspector=read('ui-next/inspector.css'),html=read('index.html');
  assert.ok(html.includes('ui-next/visual-tokens.css'));
  for(const css of [settings,inspector]){
    assert.ok(css.includes('--av-font-ui'));
    assert.ok(css.includes('--av-text'));
    assert.ok(css.includes('--av-border'));
    assert.doesNotMatch(css,/@import\s|https?:\/\/|Mona Sans|Source Han Sans SC/);
  }
});

test('brand exploration compares all three new mark ideas and palette alternatives without remote assets',()=>{
  const html=read('brand/visual-exploration-v3-white.html');
  for(const text of ['Pure White / Agent Blue','Graphite / Indigo','Averis','路径汇聚','结构窗格备选','定制字标备选'])assert.ok(html.includes(text),text);
  assert.doesNotMatch(html,/<link[^>]+href="https?:\/\/|@import\s/i);
});

test('appearance settings provide live local theme, contrast, font, size and per-theme color controls',()=>{
  const html=read('index.html'),settings=read('ui-next/settings.js'),appearance=read('ui-next/appearance.js'),css=read('ui-next/settings.css'),ui=read('ui-next/workbench.js');
  assert.ok(html.indexOf('ui-next/appearance.js') < html.indexOf('ui-next/settings.js'));
  for(const text of ['浅色主题','深色主题','背景颜色','文字颜色','强调颜色','代码预览','撤销修改','恢复默认','保存外观','自定义'])assert.ok(settings.includes(text),text);
  for(const text of ['averis.appearance.v1','prefers-color-scheme','--av-custom-light-bg','--av-custom-dark-bg','--av-font-scale','dataset.contrast','documentElement'])assert.ok(appearance.includes(text),text);
  for(const text of ['data-preset','data-color','appearance.observe','appearance.save','appearance.apply'])assert.ok(settings.includes(text),text);
  assert.ok(css.includes('.av-s-sample') && css.includes('@media (max-width:680px)'));
  assert.ok(ui.includes('appearanceObserver') && ui.includes('onAppearanceChange'));
  assert.match(ui,/if \(action==='settings'\|\|action==='connection-settings'\)\s*\{\s*const section=action==='settings'\?'appearance':'connection';/);
  assert.match(ui,/state\.settingsSection=section; state\.view='settings'; render\(\)/);
  assert.ok(settings.includes("content.classList.toggle('is-connection'"));
  assert.ok(settings.includes("av-s-test error") || settings.includes("className='av-s-test error'"));
  assert.match(css,/\.av-settings-ui \.av-settings-connection \.av-s-actions\s*\{\s*display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:10px; margin-top:24px; padding-top:18px; border-top:var\(--av-line\);/);
  assert.ok(css.includes('box-shadow:0 0 0 1px var(--av-border-strong)'));
  assert.ok(settings.includes('请在桌面版测试并保存连接。'));
  assert.ok(settings.includes('浏览器仅预览配置，不会测试或保存密钥。请勿填写真实密钥。'));
  assert.ok(settings.includes('class="av-s-action-buttons"'));
  assert.ok(css.includes('.av-settings-connection .av-s-test { flex:1 1 240px;'));
  assert.match(css,/\.av-settings-ui \.av-settings-connection \.av-s-action-buttons button\s*\{\s*min-height:44px;/);
});

test('profile identity and local usage statistics are separate, privacy-labeled workspace views',()=>{
  const ui=read('ui-next/workbench.js'),css=read('ui-next/workbench.css'),appearance=read('ui-next/appearance.js');
  for(const token of ["PROFILE_NAME_KEY = 'averis.profile.name'",'function renderProfile()','function renderUsage()','function loadUsageStats()','api.getUsageStats()','data-action="profile"','data-action="usage"','data-action="save-profile"','头像和名称仅保存在本机，不会发送给模型。','任务与 Token 使用情况来自本机记录，不代表服务商剩余额度。','仅汇总 Averis 本机记录的输入 / 输出 Token 与任务状态；不代表模型服务商配额、余额或账单。'])assert.ok(ui.includes(token),token);
  assert.ok(css.includes('.av-profile-hero') && css.includes('.av-usage-metrics'));
  assert.ok(css.includes('prefers-reduced-motion:reduce'));
  assert.ok(css.includes('.av-profile-link') && css.includes('.av-usage-head-actions'));
  assert.ok(!ui.includes('8.6M') && !ui.includes('¥ 12.40'));
  assert.match(ui,/if\(typeof api\.getUsageStats!=='function'\) \{ finish\(\{status:'unavailable',title:'请在桌面版查看用量'/);
  assert.match(ui,/if\(!validTotals\|\|!validTrend\|\|!validDaily\|\|!validTasks\) throw Error\('用量记录格式不完整'\)/);
  assert.ok(appearance.includes('Noto Sans'));
});

test('titlebar and workspace chrome retain local typography, profile and usage controls',()=>{
  const css=read('ui-next/visual-tokens.css'),ui=read('ui-next/workbench.js');
  assert.ok(css.includes('.av-title-project') && css.includes('--av-font-display'));
  for(const text of ['profile:', 'usage:', 'av-profile-button','function profileMark(','av-usage-stack'])assert.ok(ui.includes(text)||css.includes(text),text);
  assert.match(ui,/<button id="avProfileButton" class="av-icon av-profile-button" data-action="profile" title="个人资料" aria-label="个人资料"/);
  assert.match(ui,/<button class="av-icon" data-action="settings" title="设置" aria-label="设置"/);
  assert.match(css,/body\.av-next \.av-title-project\s*\{[^}]*font-size:var\(--av-body-size\);color:var\(--av-text\);font-weight:600;/);
});

test('dashboard and settings explain project creation, independent workflows and model connections',()=>{
  const ui=read('ui-next/workbench.js'),settings=read('ui-next/settings.js');
  for(const text of ['开始新项目','选择项目类型，创建后可随时补充资料。','数学建模','导入赛题与数据','建模、求解与验证','市场调查','整理问卷与样本','分析数据与团队审核','未完成的草稿 ·','继续填写'])assert.ok(ui.includes(text),text);
  assert.ok(settings.includes('<h2>模型连接</h2>'));
  assert.ok(settings.includes('先测试，再保存。密钥交给桌面端安全存储。'));
  assert.ok(!ui.includes('从一道题开始'));
});
