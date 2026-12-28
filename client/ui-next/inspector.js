/* SPDX-License-Identifier: AGPL-3.0-only */
(function (root) {
  'use strict';
  const MAX_TEXT = 512 * 1024, MAX_IMAGE = 8 * 1024 * 1024;
  const INTERNAL = /(^|\/)(?:\.git|\.claude|node_modules|\.averis-revisions|\.parse-resources)(\/|$)|^\.averis-|^\.parse-ws|^CLAUDE\.md$/i;
  const TEMPLATE = /(?:placeholder|template|示例|模板)/i;
  const TEXT = /\.(?:md|txt|json|jsonl|csv|tsv|tex|bib|py|r|m|js|css|html|xml|yaml|yml|log)$/i;
  const IMAGE = /\.(?:png|jpe?g|gif|webp)$/i;
  const EXCEL = /\.(?:xlsx?|xls)$/i;
  const PDF = /\.pdf$/i;
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const bytes = n => !Number.isFinite(n)||n<0?'大小未知':n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(1) + ' KB' : (n / 1048576).toFixed(1) + ' MB';
  function filesFor(snapshot,tab) {
    return (Array.isArray(snapshot?.files)?snapshot.files:[]).filter(f=>{
      if(!f||typeof f.relative!=='string'||!f.name||f.scaffold||INTERNAL.test(f.relative)||/^(?:\/|[A-Za-z]:)|\\|(?:^|\/)\.\.(?:\/|$)|^求解\/(?:engines|domain_packs)\//.test(f.relative))return false;
      const input=/^(题目|数据|参考文献|资料|附件)\//.test(f.relative);
      if (!input && TEMPLATE.test(f.relative))return false;
      if(tab==='materials')return input;
      return !input||/^数据\/result[^/]*\.(xlsx?|csv)$/i.test(f.relative);
    });
  }
  function category(f,input) {
    if(/^题目\//.test(f.relative))return '题目';
    if(IMAGE.test(f.name))return '图片';
    if(/\.bib$|参考文献|文献\//i.test(f.relative))return '参考文献';
    if(!input && /\.(tex|pdf|docx?)$/i.test(f.name))return '论文';
    if(!input && /\.(py|m|r|ipynb|js)$/i.test(f.name))return '代码';
    if(/\.(csv|tsv|xlsx?|json|parquet|mat|dat)$/i.test(f.name))return '数据';
    return '其他';
  }
  function mount(host, ctx) {
    if (!host || !ctx) return () => {};
    let disposed=false, epoch=0, revisions=[], versionsLoading=false, versionsError='';
    const panels=ctx.panels;
    let view=panels[ctx.tab]||={}, releaseSplit, imageSize;
    let {selected='',filter='',group=''}=view;
    const project=ctx.project, fileInfo=rel=>project.fileInfo?.[rel]||{};
    const stages = [['scope','确定调研范围'],['design','设计调研方案'],['collection','收集调研数据'],['analysis','分析调研数据'],['report','撰写调研报告'],['delivery','成果交付']];
    const chosen = new Set();
    const api = ctx.api || {}, cls = 'av-inspector-ui';
    host.classList.add(cls);
    const say = (m, tone) => { if (!disposed) (ctx.notice || (() => {}))(m, tone || 'info'); };
    const call = async (action, payload) => {
      if (typeof api.averisWorkbench !== 'function') throw Error('项目工作台接口不可用');
      const r = await api.averisWorkbench(action, payload); if (!r || r.success === false) throw Error(r?.error || '操作失败'); return r;
    };
    function visibleFiles() {
      return filesFor(ctx.snapshot,ctx.tab).filter(f=>{
        const info=fileInfo(f.relative);
        return (group==='已移出'?info.hidden:!info.hidden&&(!group||category(f,ctx.tab==='materials')===group))
          && (!filter||[f.relative,info.alias].join(' ').toLowerCase().includes(filter.toLowerCase()));
      });
    }
    function eligibleApprovalFiles() {
      return (Array.isArray(ctx.snapshot?.files) ? ctx.snapshot.files : []).filter(f => f && typeof f.relative === 'string' && typeof f.name === 'string' && !f.scaffold && !f.approvalExcluded && Number(f.size)!==0 && !INTERNAL.test(f.relative) && !TEMPLATE.test(f.relative + ' ' + f.name) && !/^求解\/(?:engines|domain_packs)\//.test(f.relative) && (!filter || (f.relative + ' ' + f.name).toLowerCase().includes(filter.toLowerCase())));
    }
    function rememberFiles() {
      const list=host.querySelector('.av-i-files'), brief=host.querySelector('.av-brief');
      if(list)view.top=list.scrollTop;
      if(brief)view.briefOpen=brief.open;
      const content=host.querySelector('.av-i-content'), reader=host.querySelector('[data-preview] :is(.av-table,pre,.av-image-view)');
      if(content)view.scroll=content.scrollTop;
      if(reader)view.reader={top:reader.scrollTop,left:reader.scrollLeft,original:reader.classList.contains('original')};
    }
    function render(previous,switching=false) {
      if (disposed) return;
      const tabFocused=host.querySelector('.av-i-tabs')?.contains(document.activeElement);
      if(!switching){
        if(view.filter===filter&&view.group===group)rememberFiles();
        else {view.top=view.scroll=0;view.reader=null;}
      }
      epoch++;
      const files=visibleFiles(), input=ctx.tab==='materials', run=ctx.busy||ctx.snapshot?.run?.status==='running';
      const survey=ctx.desktop && project.template==='正大杯';
      const groups=input?['题目','数据','图片','参考文献','其他','已移出']:['数据','代码','图片','论文','参考文献','其他','已移出'];
      if(!files.some(f=>f.relative===selected)){selected='';view.reader=null;}
      if(!selected&&files.length&&ctx.inline&&!filter)selected=files[0].relative;
      const approvals = ctx.snapshot?.approvals || [];
      const pending = survey ? stages.filter(([id]) => !approvals.some(a => a.stage === id && a.valid)) : [];
      const nextStage = pending[0], confirmed = stages.length - pending.length;
      Object.assign(view,{selected,filter,group});
      const fileList=files.length?`<div class="av-i-files">${files.map(f=>{
        const info=fileInfo(f.relative);
        return `<button type="button" class="av-i-file ${selected===f.relative?'selected':''}" aria-current="${selected===f.relative}" data-file="${esc(f.relative)}">
          <span class="av-ext">${esc(f.name.includes('.')?f.name.split('.').pop().slice(0,5).toUpperCase():'文件')}</span>
          <span class="av-i-file-name"><strong>${esc(info.alias||f.name)}</strong><small>${category(f,input)} · ${esc(f.relative)}${f.runId?' · 运行 '+esc(f.runId):''}</small></span>
          <span class="av-i-file-size">${bytes(f.size)}</span></button>`;
      }).join('')}</div>`:'';
      const empty=()=>{
        if(ctx.loading)return ctx.stateMessage('loading',input?'正在读取资料…':'正在读取成果…');
        if(ctx.readError)return ctx.inline?'':ctx.stateMessage('error','无法读取项目文件',ctx.readError);
        if(files.length)return ctx.stateMessage('file','选择文件查看内容');
        if(filter||group)return ctx.stateMessage('search','没有匹配的文件','更换关键词或查看全部类别。','<button class="av-ghost" data-act="clear-filter">清除筛选</button>');
        return input?ctx.stateMessage('folder','暂无资料','拖入题目或附件，也可以点击上方按钮选择文件。')
          :ctx.stateMessage('chart','暂未发现成果',ctx.desktop?'运行后刷新此页，或先查看本地数据表。':'可直接查看本地数据表。项目求解需要桌面版。');
      };
      const previewBox=`<div class="av-i-preview" data-preview>${selected?'':empty()}</div>`;
      const uploads=input?`<div class="av-drop-row">
        <button class="av-drop" data-dropzone="problem" data-kind="problem" data-action="attach-active" ${run?'disabled':''}>${ctx.icon('upload',16)}<span>添加题目 <small>或拖入</small></span></button>
        <button class="av-drop" data-dropzone="data" data-kind="data" data-action="attach-active" ${run?'disabled':''}>${ctx.icon('upload',16)}<span>添加附件 <small>或拖入</small></span></button></div>`:'';
      const approvalFiles=survey&&input?eligibleApprovalFiles():[];
      const reopen=confirmed?`<details><summary>重开已确认阶段</summary>${stages.slice(0,confirmed).map(([id,label])=>`<button class="av-i-btn" data-act="reopen-stage" data-stage="${id}" ${run?'disabled':''}>${esc(label)}</button>`).join('')}</details>`:'';
      const approvalUI = ctx.tab === 'materials' && survey ? `<section class="av-i-approval"><div class="av-i-approval-head"><div>
        <strong>${nextStage ? esc(nextStage[1]) : '全部阶段已确认'}</strong>
        ${Array.isArray(ctx.snapshot?.approvals)?`<meter min="0" max="${stages.length}" value="${confirmed}" aria-label="已确认的调研阶段"></meter>
        <span>团队已确认 ${confirmed} / ${stages.length} 阶段</span>`:'<span>暂无阶段确认记录</span>'}
      </div>${nextStage ? `<button class="av-i-btn av-i-confirm" data-act="confirm-stage" ${run ? 'disabled' : ''}>确认此阶段材料</button>` : ''}</div>${reopen}${nextStage ? `<p>选择本阶段实际审阅过的材料。确认后会核对文件指纹。请勿选择模板或占位文件。</p><div class="av-i-approval-files">${approvalFiles.map(f => `<label><input type="checkbox" data-approval-file="${esc(f.relative)}" ${chosen.has(f.relative) ? 'checked' : ''} ${run ? 'disabled' : ''}><span>${esc(f.relative)}</span><small>${bytes(f.size)}</small></label>`).join('') || '<small>没有可供确认的文件</small>'}</div>` : '<p>此项目各阶段均已确认。</p>'}</section>` : '';
      const title=ctx.tab==='versions'?'版本记录':input?'题目与资料':'项目成果';
      const tools=ctx.desktop?`<button class="av-i-btn" data-act="refresh">刷新</button>
        ${!input?'<button class="av-i-btn" data-act="download">成果 ZIP</button>':''}
        <button class="av-i-btn" data-act="backup">完整备份</button>`:'';
      releaseSplit?.();
      imageSize?.disconnect();
      host.innerHTML=`<header class="av-i-head"><div><h2>${title}</h2><p title="${esc(project.path)}">${esc(ctx.desktop?project.path:'浏览器预览 · 文件仅本次有效')}</p></div>
        <div class="av-i-actions" role="toolbar" aria-label="文件工具">${tools}${ctx.inline?'':'<button class="av-i-icon" data-act="close" aria-label="关闭检查器" title="关闭检查器 Esc">×</button>'}</div></header>
        ${ctx.inline?'':`<div class="av-i-tabs" id="avInspectorTabs" role="tablist" aria-label="检查器">${[['results','成果'],['materials','资料'],['versions','版本']].map(([key,label])=>`<button data-tab="${key}" aria-current="${ctx.tab===key?'page':'false'}" class="${ctx.tab===key?'active':''}">${label}</button>`).join('')}</div>`}
        <section class="av-i-content">${ctx.tab==='versions'?(ctx.desktop?renderVersions(run):ctx.stateMessage('desktop','请在桌面版查看版本','可比较文件快照和恢复历史版本。')):`
        ${uploads}${approvalUI}
        ${ctx.desktop&&ctx.snapshot?.undoFile?`<details class="av-brief"><summary>文件操作与回收站 · ${ctx.snapshot.trash?.length||0}</summary>
        <button class="av-i-btn" data-act="undo-file">撤销上次操作 · ${esc(ctx.snapshot.undoFile)}</button>
        ${(ctx.snapshot.trash||[]).map(row=>`<button class="av-i-btn" data-act="undo-file" data-id="${esc(row.id)}">恢复 ${esc(row.from)}</button>`).join('')}</details>`:''}
        ${input&&project.brief?`<details class="av-brief" ${view.briefOpen?'open':''}><summary>查看已保存的题面与目标</summary><pre>${esc(project.brief)}</pre></details>`:''}
        <div class="av-file-space"><div id="${host.id}List"><div class="av-file-filter">
          <input type="search" data-filter aria-label="搜索文件" value="${esc(filter)}" placeholder="搜索文件">
          <select data-category aria-label="文件类别">${['',...groups].map(g=>`<option ${g===group?'selected':''} value="${g}">${g||'全部类别'}</option>`).join('')}</select></div>
          ${fileList}
          ${!input?'<button class="av-text-btn" data-act="inspect-table">查看本地数据表…</button><input type="file" accept=".csv,.tsv,.json" data-table-file hidden><p class="av-i-hint">临时预览，不会导入为求解成果。</p>':''}
          ${ctx.snapshot?.truncated?'<p class="av-i-hint">快照已截断，请打开工作目录核查全部文件。</p>':''}
        </div>${previewBox}</div>`}</section>`;
      const list=host.querySelector('.av-i-files');
      if(ctx.inline&&ctx.tab!=='versions'){
        releaseSplit=root.AverisControls.split(host.querySelector('.av-file-space>div'),'fileWidth','文件列表',w=>w*.31,234,w=>Math.min(540,w*.48),true);
      }
      if(list)list.scrollTop=view.top||0;
      if (!ctx.inline) root.AverisMotion.tabs(previous,host.querySelector('.av-i-tabs'),host.querySelector('.av-i-content'));
      if(tabFocused)host.querySelector('.av-i-tabs .active').focus({preventScroll:true});
      if (selected && ctx.tab !== 'versions') loadPreview(selected, ++epoch,true);
      else host.querySelector('.av-i-content').scrollTop=view.scroll||0;
    }
    function renderVersions(run) {
      if(versionsLoading)return ctx.stateMessage('loading','正在读取版本记录…');
      if(versionsError)return ctx.stateMessage('error','版本读取失败',versionsError,'<button class="av-ghost" data-act="load-versions">重新读取</button>');
      const rows=revisions.map(r=>`<details class="av-i-revision" name="${host.id}-versions">
        <summary data-revision="${esc(r.id)}"><strong>${esc(new Date(r.createdAt).toLocaleString())}</strong>
          <small>${esc(r.reason||'自动快照')} · ${r.fileCount||0} 个文件 · ${bytes(r.totalBytes||0)}</small><span>比较</span>
        </summary><div class="av-i-diff"></div></details>`).join('');
      return `<div class="av-i-version-head"><p>快照版本 · 恢复时会先自动保存当前版本</p>
        <button class="av-i-btn" data-act="load-versions" ${run?'disabled':''}>加载版本</button></div>
        ${rows||ctx.stateMessage('file',run?'任务运行中':'暂无版本记录',run?'任务结束后可查看版本。':'创建快照后，可在这里比较文件变化。')}`;
    }
    function fullPath(relative) { return String(ctx.project?.path || '').replace(/[\\/]+$/, '') + '/' + relative; }
    async function loadPreview(relative, token, restore=false) {
      imageSize?.disconnect();
      const box = host.querySelector('[data-preview]'); if (!box) return;
      const f = (ctx.snapshot?.files || []).find(x => x.relative === relative); if (!f) return;
      const ext = f.name, size = Number(f.size) || 0;
      const header=`<header><strong title="${esc(relative)}">${esc(relative)}</strong>
        ${ctx.desktop&&/\.(?:pdf|docx?|xlsx?|csv|png|jpe?g|txt|md|tex)$/i.test(ext)?'<button class="av-i-btn" data-act="open">打开</button>':''}
        ${/\.tex$/i.test(ext)&&ctx.desktop?'<button class="av-i-btn" data-action="editor">编辑论文</button>':''}
        <button class="av-i-btn" data-act="reference">引用</button>
        ${ctx.desktop&&!ctx.busy&&/^(题目|数据|论文|求解)\//.test(relative)&&!TEMPLATE.test(relative)?'<button class="av-i-btn" data-act="disk-rename">磁盘改名</button><button class="av-i-btn danger" data-act="disk-trash">移入回收站</button>':''}
        <button class="av-i-btn" data-act="rename">修改显示名</button><button class="av-i-btn" data-act="hide" title="仅更改列表显示，保留原始文件">${fileInfo(relative).hidden?'恢复':'移出'}</button></header>`;
      const ready=()=>!disposed && token===epoch;
      box.innerHTML=header+'<div class="av-preview-body" aria-busy="true">'+ctx.stateMessage('loading','正在读取文件…')+'</div>';
      const body=box.lastElementChild;
      try {
        if (TEXT.test(ext)) {
          if (!api.readFileContent) throw Error('文本预览接口不可用');
          const table=/\.(csv|tsv|json)$/i.test(ext);
          const r = await api.readFileContent(fullPath(relative), { maxBytes: table?8*1024*1024:MAX_TEXT });
          if (disposed || token !== epoch) return;
          if (!r?.success) throw Error(r?.error || '读取失败');
          const content = String(r.text || '');
          const shown = content.slice(0, MAX_TEXT);
          if(!shown){body.innerHTML=ctx.stateMessage('file','此文件为空','文件读取成功，暂时没有可显示的文字。');return;}
          const truncated = !!r.truncated || content.length > MAX_TEXT;
          body.innerHTML='<div data-data></div>';
          if(!table||r.truncated||!root.AverisResults?.show(body.firstElementChild,relative,content,project.path,say)) {
            body.innerHTML=`<pre>${esc(shown)}</pre>${truncated?'<p class="av-i-truncated">预览已截断（最多 512 KB），不绘制不完整数据。</p>':''}`;
          }
        } else if (IMAGE.test(ext)) {
          if (size > MAX_IMAGE) throw Error('图片超过 8 MB 预览上限');
          // Read through the allowlisted file-content IPC, not the unbounded base64 helper.
          if (!api.readFileContent) throw Error('图片预览接口不可用');
          const r = await api.readFileContent(fullPath(relative), { maxBytes: MAX_IMAGE });
          if (disposed || token !== epoch) return;
          if (!r?.success) throw Error(r?.error || '读取失败');
          const raw = String(r.dataUrl || '');
          if (raw.length > MAX_IMAGE * 1.4 || !/^data:image\/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/=]+$/.test(raw)) throw Error('图片响应无效或格式不受支持');
          const image=new Image();
          image.alt=ext;image.src=raw;
          try { await image.decode(); } catch { throw Error('图片解码失败，请检查原文件是否完整。'); }
          if(!ready())return;
          body.innerHTML=`<div class="av-image-bar"><span>${image.naturalWidth} × ${image.naturalHeight} px · ${bytes(f.size)}</span>
            <button class="av-i-btn" data-act="zoom-image" aria-label="按原图尺寸显示" aria-pressed="false">原图 100%</button></div>
            <div class="av-image-view" tabindex="0" role="region" aria-label="图片预览"></div>`;
          const viewport=body.lastElementChild,zoom=body.querySelector('button');
          viewport.append(image);
          imageSize=new ResizeObserver(()=>{
            zoom.hidden=!viewport.classList.contains('original')&&image.offsetWidth>=image.naturalWidth;
            image.style.cursor=zoom.hidden?'default':'';
          });
          imageSize.observe(image);
          function setZoom(full,x=.5,y=.5,animate=true) {
            const before=image.getBoundingClientRect();
            viewport.classList.toggle('original',full);
            zoom.setAttribute('aria-pressed',String(full));
            zoom.textContent=full?'适应窗口':'原图 100%';
            viewport.scrollTo(image.offsetWidth*x-viewport.clientWidth/2,image.offsetHeight*y-viewport.clientHeight/2);
            if(animate&&image.offsetWidth){
              const bounds=viewport.getBoundingClientRect();
              const dx=before.x+before.width/2-bounds.x-image.offsetLeft+viewport.scrollLeft-image.offsetWidth/2;
              const dy=before.y+before.height/2-bounds.y-image.offsetTop+viewport.scrollTop-image.offsetHeight/2;
              root.AverisMotion.enter(image,`translate(${dx}px,${dy}px) scale(${before.width/image.offsetWidth})`,175,false);
            }
          }
          zoom.onclick=()=>setZoom(!viewport.classList.contains('original'));
          image.onclick=e=>{if(!zoom.hidden)setZoom(!viewport.classList.contains('original'),e.offsetX/image.width,e.offsetY/image.height);};
          if(restore&&view.reader?.original)setZoom(true,.5,.5,false);
        } else if (EXCEL.test(ext)&&ctx.desktop) {
          const maxExcel = 8 * 1024 * 1024;
          if (size > maxExcel) throw Error('Excel 文件超过 8 MB 预览上限');
          if (!api.readFileContent) throw Error('表格预览接口不可用');
          const r = await api.readFileContent(fullPath(relative), { maxBytes: maxExcel });
          if (disposed || token !== epoch) return;
          if (!r?.success) throw Error(r?.error || '读取失败');
          if (r._tooLarge) throw Error('表格超过 8 MB，无法安全解析预览');
          const entries = Object.entries(r.sheets || {});
          if (!entries.length) throw Error('此表格没有可预览的工作表');
          if(root.AverisResults?.show){
            body.innerHTML=`<label>工作表 <select aria-label="选择工作表">${entries.map(([name],n)=>`<option value="${n}">${esc(name)}</option>`).join('')}</select></label><div data-sheet></div>`;
            const picker=body.querySelector('select'),panel=body.querySelector('[data-sheet]');
            const showSheet=()=>{
              const [name,text]=entries[Number(picker.value)];
              const target=document.createElement('div');panel.replaceChildren(target);
              if(!root.AverisResults.show(target,relative+' · '+name+'.csv',String(text||''),project.path,say,r.sheetTypes?.[name]))
                panel.innerHTML='<pre>'+esc(String(text||'').slice(0,MAX_TEXT))+'</pre>';
            };
            picker.onchange=showSheet;showSheet();return;
          }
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
          body.innerHTML = `<div class="av-i-sheets">${sheets.join('')}${truncated ? '<p class="av-i-truncated">预览已截断（最多 512 KB）</p>' : ''}</div>`;
        } else if(PDF.test(ext)&&ctx.desktop) {
          body.innerHTML=`<div class="av-i-pdf"><p>PDF 只读，编辑论文请打开源文件。</p><button class="av-i-btn" data-action="editor" data-pdf-file="${esc(relative)}">在编辑器预览</button></div>`;
        } else {
          body.innerHTML=ctx.stateMessage('file','暂不支持此格式的预览','可使用本机应用打开原文件。');
        }
      } catch(e){
        if(!ready())return;
        const action=!ctx.desktop&&e.name==='NotFoundError'
          ?`<button class="av-ghost" data-action="attach-active" data-kind="${relative.startsWith('题目/')?'problem':'data'}">重新选择</button>`
          :'<button class="av-ghost" data-act="retry-preview">重新读取</button>';
        body.innerHTML=ctx.stateMessage('error','无法预览文件',e.message,action);
      } finally {
        if(ready()){
          body.setAttribute('aria-busy','false');
          if(restore){
            if(view.reader)body.querySelector('.av-table,pre,.av-image-view')?.scrollTo(view.reader);
            host.querySelector('.av-i-content').scrollTop=view.scroll||0;
          } else root.AverisMotion.enter(body,'translateY(3px)',145);
        }
      }
    }
    async function listVersions() {
      const path = ctx.project?.path; if (!path) return say('当前项目没有本机路径', 'error');
      if(versionsLoading)return;
      versionsLoading=true;versionsError='';render();
      try {
        const r=await api.averisListRevisions(path);
        if(r?.success===false||!Array.isArray(r?.revisions))throw Error(r?.error||'未返回版本记录');
        revisions=r.revisions;
      } catch(e) {versionsError=e.message||'无法读取版本记录';}
      finally {versionsLoading=false;if(ctx.tab==='versions')render();}
    }
    async function compareVersion(e) {
      const row=e.target;
      if(!row.matches('.av-i-revision'))return;
      row.querySelector('summary span').textContent=row.open?'收起':'比较';
      if(!row.open)return;
      const token=++epoch, box=row.querySelector('.av-i-diff');
      const current=()=>!disposed&&token===epoch&&row.open;
      box.innerHTML=ctx.stateMessage('loading','正在比较版本…');
      try {
        const r=await api.averisRevisionDiff(project.path,row.querySelector('summary').dataset.revision);
        if(!current())return;
        if(!r?.changes||r.success===false)throw Error(r?.error||'未返回差异');
        box.innerHTML=['added','modified','deleted'].map((key,i)=>{
          const files=r.changes[key]||[];
          return `<div><b>${['新增','修改','删除'][i]} ${files.length}</b>${files.slice(0,30).map(x=>`<code>${esc(x)}</code>`).join('')}</div>`;
        }).join('')+`<button class="av-i-btn danger" data-act="restore" ${ctx.busy||ctx.snapshot?.run?.status==='running'?'disabled':''}>恢复此版本</button>`;
      }catch(error){if(current())box.innerHTML=ctx.stateMessage('error','版本比较失败',error.message);}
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
        chosen.clear(); ctx.snapshot = r; ctx.confirmed?.();
        say('材料确认已记录，材料变化后会提示复核。','success');
        await ctx.refresh?.(); render();
      } catch (e) { say('材料确认失败：' + e.message, 'error'); }
    }
    async function restore(id) {
      if (ctx.busy) return say('运行或收尾期间不能恢复版本', 'error');
      const path = ctx.project?.path; if (!id || !path) return;
      if(!window.confirm('恢复此版本会改变项目文件。请核对差异并确认继续。'))return;
      try { const r = await api.averisRestoreRevision(path, id); if (!r?.success) { if (!r?.cancelled&&!r?.canceled) throw Error(r?.error || '恢复失败'); return; } say('版本已恢复。恢复前安全快照：' + (r.safetyRevision?.id || '已创建'),'success'); await ctx.refresh?.(); }
      catch (e) { say('恢复失败：' + e.message, 'error'); }
    }
    function selectFile(file) {
      const old=host.querySelector('.av-i-file.selected');
      if(old){old.classList.remove('selected');old.setAttribute('aria-current','false');}
      selected=view.selected=file?.dataset.file||'';
      view.reader=null;
      if(!file)return;
      file.classList.add('selected');file.setAttribute('aria-current','true');
      loadPreview(selected,++epoch);
      const box=host.querySelector('[data-preview]');
      const bounds=host.querySelector('.av-i-content').getBoundingClientRect(), top=box.getBoundingClientRect().top;
      if(top<bounds.top||((!ctx.inline||root.innerWidth<=900)&&top>bounds.bottom-100))box.scrollIntoView({block:'start'});
    }
    function moveInList(e) {
      if(!e.target.matches('[data-file]')||e.altKey||e.ctrlKey||e.metaKey||e.shiftKey)return;
      const file=e.target;
      const next={ArrowDown:file.nextElementSibling,ArrowUp:file.previousElementSibling,Home:file.parentElement.firstElementChild,End:file.parentElement.lastElementChild}[e.key];
      if(next!==undefined){e.preventDefault();next?.focus();}
    }
    host.addEventListener('toggle',compareVersion,true);
    host.addEventListener('keydown',moveInList);
    host.addEventListener('click', onClick);
    host.addEventListener('change', onChange);
    async function onChange(e) {
      if(e.target.matches('[data-category]')) {group=e.target.value;selected='';render();host.querySelector('[data-category]').focus();return;}
      if(!e.target.matches('[data-table-file]'))return;
      const file=e.target.files[0];e.target.value='';
      if(!file)return;
      if(file.size>8*1024*1024)return say('表格分析上限为 8 MB。','warning');
      const current=++epoch;
      try {
        const text=await file.text();
        if(disposed||current!==epoch)return;
        selectFile(null);
        imageSize?.disconnect();
        const box=host.querySelector('[data-preview]');
        box.innerHTML=`<header><strong>临时预览 · ${esc(file.name)}</strong></header><div data-data></div>`;
        if(!root.AverisResults.show(box.querySelector('[data-data]'),file.name,text,project.path,say))box.insertAdjacentHTML('beforeend','<p>无法识别结构，请检查表头和数据格式。</p>');
      } catch(err) {say(err.message,'error');}
    }
    host.addEventListener('input', onInput);
    function onInput(e) { if (!e.isComposing && e.target.matches('[data-filter]')) { filter = e.target.value; render(); const q=host.querySelector('[data-filter]'); if(q){q.focus();q.setSelectionRange(filter.length,filter.length);} } }
    async function editFile(action,args) {
      try{
        const result=await api.averisWorkbench(action,{path:project.path,...args});
        if(!result?.success)throw Error(result?.error||'文件操作失败');
        const info={...project.fileInfo};
        if(result.relative&&info[result.previous]){
          info[result.relative]=info[result.previous];delete info[result.previous];ctx.update({fileInfo:info});
        }
        selected=view.selected=result.relative||'';
        chosen.clear();
        await ctx.refresh();
        say(action==='fileTrash'?'已移入项目回收站，可随时恢复。':'文件已更新，关联更新 '+result.updated+' 个引用文件。','success');
      }catch(error){say(error.message,'error');}
    }
    async function onClick(e) {
      const tab=e.target.closest('button[data-tab]');
      if(tab){
        if(tab.dataset.tab===ctx.tab)return;
        rememberFiles();
        const previous=root.AverisMotion.tabRect(tab.parentElement);
        ctx.tab=tab.dataset.tab;ctx.changeTab?.(ctx.tab);chosen.clear();
        view=panels[ctx.tab]||={};
        ({selected='',filter='',group=''}=view);
        render(previous,true);
        if(ctx.tab==='versions'&&ctx.desktop&&!ctx.busy&&!revisions.length)listVersions();
        return;
      }
      const approval = e.target.closest('[data-approval-file]'); if (approval) { const rel = approval.dataset.approvalFile; if (approval.checked) chosen.add(rel); else chosen.delete(rel); return; }
      const file=e.target.closest('[data-file]');
      if(file){if(selected!==file.dataset.file)selectFile(file);return;}
      const b = e.target.closest('[data-act]'); if (!b) return;
      switch (b.dataset.act) {
        case 'clear-filter':filter=group='';render();host.querySelector('[data-filter]').focus();break;
        case 'retry-preview':if(selected)loadPreview(selected,++epoch);break;
        case 'inspect-table':host.querySelector('[data-table-file]').click();break;
        case 'open':
          try {
            const result=await api.openInFinder(fullPath(selected));
            if(result===false||result?.success===false)throw Error(result?.error||'无法打开该文件');
          }catch(error){say(error.message,'error');}
          break;
        case 'disk-rename': {
          const relative=selected;
          ctx.renameFile(relative.split('/').pop(),name=>editFile('fileRename',{relative,name}),true);break;
        }
        case 'disk-trash':
          if(confirm('将 '+selected+' 移入项目回收站？恢复前引用将不可用。'))await editFile('fileTrash',{relative:selected});
          break;
        case 'undo-file':await editFile('fileUndo',{id:b.dataset.id});break;
        case 'hide':
        case 'rename': {
          const file=selected, info={...fileInfo(file)};
          const save=form=>{
            if(!ctx.update({fileInfo:{...project.fileInfo,[file]:info}},form))return false;
            if(!disposed){render();say(b.dataset.act==='rename'?'文件显示名已保存。':info.hidden?'文件已移出，原文件仍在项目内。':'文件已恢复显示。','success');}
            return true;
          };
          if(b.dataset.act==='hide'){
            if(!info.hidden&&!confirm('从界面移出 “'+file+'”？原文件仍在项目内，求解器仍可读取。可在“已移出”类别恢复。'))break;
            info.hidden=!info.hidden;
            save();
          } else {
            ctx.renameFile(info.alias||file.split('/').pop(),(alias,form)=>{info.alias=alias;return save(form);});
          }
          break;
        }
        case 'close': ctx.close?.(); break;
        case 'refresh':
          b.disabled=true;b.innerHTML='<span class="av-loading" role="status">刷新中…</span>';
          await ctx.refresh?.();render();break;
        case 'editor': ctx.editor?.(); break;
        case 'load-versions': await listVersions(); break;
        case 'restore': await restore(b.closest('.av-i-revision').querySelector('summary').dataset.revision); break;
        case 'reopen-stage': {
          const stage=stages.find(row=>row[0]===b.dataset.stage);
          if(!stage||ctx.busy||!window.confirm('重开「'+stage[1]+'」及之后的阶段？需要重新确认材料，已有文件会保留。'))break;
          try {
            ctx.snapshot=await call('reopenStage',{path:project.path,stage:stage[0]});
            chosen.clear();await ctx.refresh?.();render();
          }catch(error){say(error.message,'error');}
          break;
        }
        case 'confirm-stage': await confirmStage(); break;
        case 'reference': if (selected) ctx.reference?.(selected, null); break;
        case 'backup':
        case 'download': {
          const backup=b.dataset.act==='backup',label=b.textContent;
          if(!backup&&!api.downloadProject)return say('下载接口不可用','error');
          b.disabled=true;b.innerHTML=`<span class="av-loading" role="status">${backup?'备份中':'打包中'}…</span>`;
          try {
            const {lang,group,team,brief,model,initialMode,source,envCheck,autoOpen}=project;
            const r=backup?await api.averisWorkbench('projectBackup',{path:project.path,preferences:{lang,group,team,brief,model,initialMode,source,envCheck,autoOpen}}):await api.downloadProject(project.path);
            if(r?.canceled||r?.cancelled)break;
            if(!r?.success)throw Error(r?.error||'请检查保存位置后重试');
            say((backup?'完整备份已保存':'成果 ZIP 已生成')+(r.path?'：'+r.path:'。'),'success');
          } catch(e){say(label+'失败：'+e.message,'error');}
          finally {b.disabled=false;b.textContent=label;}
          break;
        }
      }
    }
    function sync(snapshot) { if (snapshot) ctx.snapshot = snapshot; render(); }
    render(undefined,true);
    if(ctx.tab==='versions'&&ctx.desktop&&!ctx.busy)listVersions();
    return { dispose() {
      if (disposed) return;
      rememberFiles();
      releaseSplit?.();
      imageSize?.disconnect();
      disposed = true; epoch++;
      host.removeEventListener('toggle',compareVersion,true);
      host.removeEventListener('keydown',moveInList);
      host.removeEventListener('click', onClick); host.removeEventListener('input', onInput); host.removeEventListener('change',onChange);
      const previous=host.firstChild;
      const clear=()=>{if(host.firstChild===previous){host.classList.remove(cls);host.replaceChildren();}};
      // Stop handling events immediately. Retain the surface only while sliding out.
      const exit=host.hidden && host.getAnimations().find(a=>a.transitionProperty==='display');
      if(exit)exit.finished.then(clear,clear);
      else clear();
    }, refresh: sync };
  }
  root.AverisInspector={mount,files:filesFor,size:bytes};
})(window);
