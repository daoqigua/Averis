/* SPDX-License-Identifier: AGPL-3.0-only */
(function (root) {
  'use strict';
  const MAX_TEXT = 512 * 1024, MAX_IMAGE = 8 * 1024 * 1024;
  const INTERNAL = /(^|\/)(?:\.git|node_modules|\.averis-revisions|\.parse-resources)(\/|$)|^\.averis-|^\.parse-ws/i;
  const TEMPLATE = /(?:placeholder|template|示例|模板)/i;
  const TEXT = /\.(?:md|txt|json|jsonl|csv|tsv|tex|py|js|css|html|xml|yaml|yml|log)$/i;
  const IMAGE = /\.(?:png|jpe?g|gif|webp)$/i;
  const EXCEL = /\.(?:xlsx?|xls)$/i;
  const PDF = /\.pdf$/i;
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const bytes = n => n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(1) + ' KB' : (n / 1048576).toFixed(1) + ' MB';
  function mount(host, ctx) {
    if (!host || !ctx) return () => {};
    let disposed = false, epoch = 0, selected = '', filter = '', revisionId = '', revisions = [], diff = null;
    const stages = [['scope','确定调研范围'],['design','设计调研方案'],['collection','收集调研数据'],['analysis','分析调研数据'],['report','撰写调研报告'],['delivery','成果交付']];
    const chosen = new Set();
    const api = ctx.api || {}, cls = 'av-inspector-ui';
    host.classList.add(cls);
    const say = (m, tone) => { if (!disposed) (ctx.notice || (() => {}))(m, tone || 'info'); };
    const call = async (action, payload) => {
      if (typeof api.averisWorkbench !== 'function') throw Error('项目工作台接口不可用');
      const r = await api.averisWorkbench(action, payload); if (!r || r.success === false) throw Error(r?.error || '操作失败'); return r;
    };
    const buttons = paperAction => `<button type="button" class="av-i-btn" data-act="refresh">刷新</button><button type="button" class="av-i-btn" data-act="download">下载成果 ZIP</button><button type="button" class="av-i-btn" data-act="backup">完整备份</button><button type="button" class="av-i-btn" data-act="versions">版本</button>${paperAction ? `<button type="button" class="av-i-btn av-i-edit-paper" data-action="editor" ${paperAction.pdfFile ? `data-pdf-file="${esc(paperAction.pdfFile)}"` : ''} title="${paperAction.hasTex ? '编辑 LaTeX 源文件并重新编译；不会直接修改 PDF' : '在编辑器中只读查看 PDF'}" ${paperAction.run ? 'disabled' : ''}>${paperAction.label}</button>` : ''}<button type="button" class="av-i-icon" data-act="close" data-action="close-panel" aria-label="关闭">×</button>`;
    function projectFiles() {
      return (Array.isArray(ctx.snapshot?.files) ? ctx.snapshot.files : []).filter(f => f && typeof f.relative === 'string' && typeof f.name === 'string' && !INTERNAL.test(f.relative) && !TEMPLATE.test(f.relative + ' ' + f.name) && !/^题目\//.test(f.relative) && !/^求解\/(?:engines|domain_packs)\//.test(f.relative));
    }
    function visibleFiles() {
      return projectFiles().filter(f => !filter || (f.relative + ' ' + f.name).toLowerCase().includes(filter.toLowerCase()));
    }
    function eligibleApprovalFiles() {
      return (Array.isArray(ctx.snapshot?.files) ? ctx.snapshot.files : []).filter(f => f && typeof f.relative === 'string' && typeof f.name === 'string' && !f.scaffold && !INTERNAL.test(f.relative) && !TEMPLATE.test(f.relative + ' ' + f.name) && !/^求解\/(?:engines|domain_packs)\//.test(f.relative) && (!filter || (f.relative + ' ' + f.name).toLowerCase().includes(filter.toLowerCase())));
    }
    function render() {
      if (disposed) return;
      const project = ctx.project || {}, files = visibleFiles(), paperFiles = projectFiles(), approvalFiles = eligibleApprovalFiles(), run = ctx.busy || ctx.snapshot?.run?.status === 'running';
      const paperTex = paperFiles.some(f => /\.tex$/i.test(f.name));
      const paperPdfs = paperFiles.filter(f => PDF.test(f.name));
      const paperAction = paperTex ? {label:'手动编辑论文',hasTex:true,run} : paperPdfs.length === 1 ? {label:'查看论文 PDF（只读）',hasTex:false,run,pdfFile:paperPdfs[0].relative} : null;
      const survey = project.template === '正大杯';
      const approvals = ctx.snapshot?.approvals || [];
      const nextStage = survey ? stages.find(([id]) => !approvals.some(a => a.stage === id && a.valid)) : null;
      const fileList = files.length ? `<div class="av-i-files">${files.map(f => `<button type="button" class="av-i-file ${selected === f.relative ? 'selected' : ''}" data-file="${esc(f.relative)}"><span class="av-i-file-icon">${IMAGE.test(f.name) ? '▧' : EXCEL.test(f.name) ? '▦' : PDF.test(f.name) ? '▤' : '◇'}</span><span class="av-i-file-name"><strong>${esc(f.name)}</strong><small>${esc(f.relative)}</small></span><span class="av-i-file-size">${bytes(Number(f.size) || 0)}</span></button>`).join('')}</div>` : '<div class="av-i-empty">没有符合条件的项目文件</div>';
      const previewBox = `<div class="av-i-preview" data-preview>${selected ? '正在加载预览…' : '<span class="av-i-empty">选择文件以安全预览</span>'}</div>`;
      // Once selected, move preview above the long file list so it is visible without scrolling past every file.
      const fileContent = selected ? `${previewBox}${fileList}` : `${fileList}${previewBox}`;
      const approvalUI = ctx.tab === 'materials' && survey ? `<section class="av-i-approval"><div class="av-i-approval-head"><div><span>团队阶段确认</span><strong>${nextStage ? esc(nextStage[1]) : '全部阶段已确认'}</strong></div>${nextStage ? `<button class="av-i-btn av-i-confirm" data-act="confirm-stage" ${run ? 'disabled' : ''}>确认此阶段材料</button>` : ''}</div>${nextStage ? `<p>选择本阶段实际审阅过的材料。确认会在本机校验文件 SHA-256；模板占位文件不能通过确认。</p><div class="av-i-approval-files">${approvalFiles.map(f => `<label><input type="checkbox" data-approval-file="${esc(f.relative)}" ${chosen.has(f.relative) ? 'checked' : ''} ${run ? 'disabled' : ''}><span>${esc(f.relative)}</span><small>${bytes(Number(f.size) || 0)}</small></label>`).join('') || '<small>没有可供确认的文件</small>'}</div>` : '<p>此项目各阶段均已确认。</p>'}</section>` : '';
      host.innerHTML = `<header class="av-i-head"><div><span class="av-i-kicker">项目检查器</span><h2>${esc(project.name || '项目')}</h2><p title="${esc(project.path || '')}">${esc(project.path || '未指定项目')}</p></div><div class="av-i-actions">${buttons(paperAction)}</div></header><nav class="av-i-tabs"><button type="button" data-tab="results" class="${ctx.tab === 'results' ? 'active' : ''}">成果</button><button type="button" data-tab="materials" class="${ctx.tab === 'materials' ? 'active' : ''}">资料</button><button type="button" data-tab="versions" class="${ctx.tab === 'versions' ? 'active' : ''}">版本</button></nav><section class="av-i-content">${ctx.tab === 'versions' ? renderVersions(run) : `${ctx.tab === 'materials' ? '<p class="av-i-hint">项目文件快照 · 模板与内部文件已隐藏</p>' : '<p class="av-i-hint">实际文件清单 · 不会执行文件内容</p>'}${approvalUI}<label class="av-i-search"><span>⌕</span><input data-filter value="${esc(filter)}" placeholder="筛选文件…"></label>${fileContent}`}</section>`;
      const closeButton = host.querySelector('[data-act="close"]');
      closeButton?.addEventListener('click', event => {
        event.preventDefault();
        event.stopPropagation();
        ctx.close?.();
      });
      if (selected && ctx.tab !== 'versions') loadPreview(selected, ++epoch);
    }
    function renderVersions(run) {
      return `<div class="av-i-version-head"><p>快照版本 · 恢复时会先自动保存当前版本</p><button class="av-i-btn" data-act="load-versions" ${run ? 'disabled' : ''}>加载版本</button></div>${revisionId && diff ? `<section class="av-i-diff"><h3>版本差异</h3>${['added','modified','deleted'].map((k,i)=>`<p><b>${['新增','修改','删除'][i]} ${diff[k]?.length || 0}</b></p>${(diff[k] || []).slice(0,30).map(x=>`<code>${esc(x)}</code>`).join('')}`).join('')}<button class="av-i-btn danger" data-act="restore" ${run ? 'disabled' : ''}>恢复此版本</button></section>` : ''}${revisions.length ? `<div class="av-i-revisions">${revisions.map(r=>`<article class="av-i-revision ${revisionId === r.id ? 'selected' : ''}"><button data-revision="${esc(r.id)}"><strong>${esc(new Date(r.createdAt).toLocaleString())}</strong><small>${esc(r.reason || '自动快照')} · ${r.fileCount || 0} 个文件 · ${bytes(r.totalBytes || 0)}</small></button><button class="av-i-btn" data-diff="${esc(r.id)}">比较</button></article>`).join('')}</div>` : '<div class="av-i-empty">尚未加载或没有版本记录</div>'}`;
    }
    function fullPath(relative) { return String(ctx.project?.path || '').replace(/[\\/]+$/, '') + '/' + relative; }
    async function loadPreview(relative, token) {
      const box = host.querySelector('[data-preview]'); if (!box) return;
      const f = (ctx.snapshot?.files || []).find(x => x.relative === relative); if (!f) return;
      const ext = f.name, size = Number(f.size) || 0;
      const header = `<header><strong>${esc(relative)}</strong><button type="button" class="av-i-btn" data-act="reference">引用到对话</button></header>`;
      try {
        if (TEXT.test(ext)) {
          if (!api.readFileContent) throw Error('文本预览接口不可用');
          const r = await api.readFileContent(fullPath(relative), { maxBytes: MAX_TEXT });
          if (disposed || token !== epoch) return;
          if (!r?.success) throw Error(r?.error || '读取失败');
          const content = String(r.text || '');
          const shown = content.slice(0, MAX_TEXT);
          const truncated = !!r.truncated || content.length > MAX_TEXT;
          box.innerHTML = `${header}<pre>${esc(shown)}</pre>${truncated ? '<p class="av-i-truncated">内容过长，只显示前 512 KB。</p>' : ''}`;
        } else if (IMAGE.test(ext)) {
          if (size > MAX_IMAGE) throw Error('图片超过 8 MB 预览上限');
          // Read through the allowlisted file-content IPC, not the unbounded base64 helper.
          if (!api.readFileContent) throw Error('图片预览接口不可用');
          const r = await api.readFileContent(fullPath(relative), { maxBytes: MAX_IMAGE });
          if (disposed || token !== epoch) return;
          if (!r?.success) throw Error(r?.error || '读取失败');
          const raw = String(r.dataUrl || '');
          const match = raw.match(/^data:(image\/(?:png|jpeg|gif|webp));base64,([A-Za-z0-9+/=]+)$/);
          if (!match || raw.length > MAX_IMAGE * 1.4) throw Error('图片响应无效或格式不受支持');
          box.innerHTML = `${header}<img alt="${esc(ext)}" src="data:${match[1]};base64,${match[2]}">`;
        } else if (EXCEL.test(ext)) {
          const maxExcel = 8 * 1024 * 1024;
          if (size > maxExcel) throw Error('Excel 文件超过 8 MB 预览上限');
          if (!api.readFileContent) throw Error('表格预览接口不可用');
          const r = await api.readFileContent(fullPath(relative), { maxBytes: maxExcel });
          if (disposed || token !== epoch) return;
          if (!r?.success) throw Error(r?.error || '读取失败');
          if (r._tooLarge) throw Error('表格超过 8 MB，无法安全解析预览');
          const entries = Object.entries(r.sheets || {});
          if (!entries.length) throw Error('此表格没有可预览的工作表');
          let remaining = MAX_TEXT, truncated = false;
          const sheets = [];
          for (const [name, value] of entries) {
            if (remaining <= 0) { truncated = true; break; }
            const text = String(value || '');
            const chunk = text.slice(0, remaining);
            remaining -= chunk.length;
            if (chunk.length < text.length) truncated = true;
            sheets.push(`<section class="av-i-sheet"><strong>${esc(name)}</strong><pre>${esc(chunk)}</pre></section>`);
          }
          box.innerHTML = `${header}<div class="av-i-sheets">${sheets.join('')}${truncated ? '<p class="av-i-truncated">预览已截断（最多 512 KB）</p>' : ''}</div>`;
        } else if (PDF.test(ext)) {
          box.innerHTML = `<div class="av-i-pdf"><strong>${esc(relative)}</strong><p>PDF 是只读预览，不会直接修改 PDF。要改论文请打开对应的 LaTeX 源文件。</p><button type="button" class="av-i-btn" data-action="editor" data-pdf-file="${esc(relative)}">在编辑器只读打开</button><small>文件大小 ${bytes(size)}</small></div>`;
        } else {
          box.innerHTML = `<div class="av-i-pdf"><strong>${esc(relative)}</strong><p>此文件类型暂不支持安全预览；不会自动执行或打开未知文件。</p><button type="button" class="av-i-btn" data-act="reference">引用到对话</button></div>`;
        }
      } catch (e) { if (!disposed && token === epoch) box.innerHTML = `<div class="av-i-error">${esc(e.message || '预览失败')}</div>`; }
    }
    async function listVersions() {
      const path = ctx.project?.path; if (!path) return say('当前项目没有本机路径', 'error');
      try { const r = await api.averisListRevisions(path); if (disposed) return; revisions = r.revisions || []; revisionId = ''; diff = null; render(); }
      catch (e) { say('版本读取失败：' + e.message, 'error'); }
    }
    async function compareVersion(id) {
      const token = ++epoch, path = ctx.project?.path;
      try { const r = await api.averisRevisionDiff(path, id); if (disposed || token !== epoch) return; revisionId = id; diff = r.changes; render(); }
      catch (e) { say('版本比较失败：' + e.message, 'error'); }
    }
    async function confirmStage() {
      if (ctx.busy || ctx.snapshot?.run?.status === 'running') return say('请等待本轮任务收尾后确认材料。', 'error');
      const project = ctx.project || {}, next = stages.find(([id]) => !(ctx.snapshot?.approvals || []).some(a => a.stage === id && a.valid));
      if (project.template !== '正大杯' || !next) return;
      const files = Array.from(chosen);
      if (!files.length) return say('请先勾选本阶段已审阅的真实材料。', 'error');
      if (!window.confirm(`确认你已审阅这些材料并同意推进「${next[1]}」？\\n\\n${files.join('\\n')}`)) return;
      try {
        const r = await call('confirmStage', { path: project.path, stage: next[0], files });
        chosen.clear(); ctx.snapshot = r; ctx.confirmed?.(); await ctx.refresh?.(); if (!disposed) { render(); say('材料确认已记录；材料变化后会提示复核。'); }
      } catch (e) { say('材料确认失败：' + e.message, 'error'); }
    }
    async function restore() {
      if (ctx.busy) return say('运行或收尾期间不能恢复版本', 'error');
      const id = revisionId, path = ctx.project?.path; if (!id || !path) return;
      try { const r = await api.averisRestoreRevision(path, id); if (!r?.success) { if (!r?.cancelled) throw Error(r?.error || '恢复失败'); return; } say('版本已恢复；恢复前安全快照：' + (r.safetyRevision?.id || '已创建')); revisionId = ''; diff = null; await ctx.refresh?.(); }
      catch (e) { say('恢复失败：' + e.message, 'error'); }
    }
    host.addEventListener('click', onClick);
    host.addEventListener('input', onInput);
    function onInput(e) { if (e.target.matches('[data-filter]')) { filter = e.target.value; render(); const q=host.querySelector('[data-filter]'); if(q){q.focus();q.setSelectionRange(filter.length,filter.length);} } }
    async function onClick(e) {
      const tab = e.target.closest('[data-tab]'); if (tab) { ctx.tab = tab.dataset.tab; selected = ''; chosen.clear(); render(); if (ctx.tab === 'versions' && !revisions.length) listVersions(); return; }
      const approval = e.target.closest('[data-approval-file]'); if (approval) { const rel = approval.dataset.approvalFile; if (approval.checked) chosen.add(rel); else chosen.delete(rel); return; }
      const file = e.target.closest('[data-file]'); if (file) { selected = file.dataset.file; render(); return; }
      const rev = e.target.closest('[data-revision],[data-diff]'); if (rev) { compareVersion(rev.dataset.revision || rev.dataset.diff); return; }
      const b = e.target.closest('[data-act]'); if (!b) return;
      switch (b.dataset.act) {
        case 'close': ctx.close?.(); break;
        case 'refresh': await ctx.refresh?.(); render(); break;
        case 'editor': ctx.editor?.(); break;
        case 'load-versions': await listVersions(); break;
        case 'restore': await restore(); break;
        case 'confirm-stage': await confirmStage(); break;
        case 'reference': if (selected) ctx.reference?.(selected, null); break;
        case 'backup': try { const r = await call('projectBackup', { path: ctx.project?.path }); if (!r.canceled) say(r.success ? '完整备份已保存：' + r.path : '备份失败：' + r.error, r.success ? 'info' : 'error'); } catch (e) { say('备份失败：' + e.message, 'error'); } break;
        case 'download': if (api.downloadProject) { try { const r = await api.downloadProject(ctx.project?.path); if (r?.success === false) throw Error(r.error || '下载失败'); say('成果 ZIP 已生成'); } catch (e) { say('下载失败：' + e.message, 'error'); } } else say('下载接口不可用', 'error'); break;
      }
    }
    function sync(snapshot) { if (snapshot) ctx.snapshot = snapshot; render(); }
    render();
    return { dispose() { if (disposed) return; disposed = true; epoch++; host.removeEventListener('click', onClick); host.removeEventListener('input', onInput); host.classList.remove(cls); host.replaceChildren(); }, refresh: sync };
  }
  root.AverisInspector = { mount };
})(window);
