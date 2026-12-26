/* SPDX-License-Identifier: AGPL-3.0-only */
(() => {
  'use strict';
  const byId = id => document.getElementById(id);
  const dialog = byId('chartLibrary');
  if (!dialog) return;

  const palette = ['#186e91', '#b44a2d'];
  const groupRows = '组别\t甲组\t乙组\n第一组\t38\t31\n第二组\t52\t44\n第三组\t43\t54\n第四组\t64\t57';
  const catalog = [
    { id:'bar', title:'柱状图', group:'比大小', variants:['分组柱','零基线条形'], about:'比较离散类别之间的差异。', sample:groupRows },
    { id:'lollipop', title:'棒棒糖图', group:'比大小', variants:['圆点','菱形'], about:'突出单个类别的数值，也适合作为紧凑排名图。', sample:'类别\t评分\n方案甲\t41\n方案乙\t62\n方案丙\t56\n方案丁\t73' },
    { id:'dumbbell', title:'哑铃图', group:'看效应', variants:['空心端点','实心端点'], about:'比较同一对象的两组配对结果。两列数值必须使用同一单位。', sample:'指标\t基准\t对照\n覆盖率\t45\t62\n响应率\t53\t70\n留存率\t73\t66\n完成率\t58\t77' },
    { id:'line', title:'折线图', group:'看趋势', variants:['标记折线','纯折线'], about:'比较按输入顺序排列的观察点。请按时间或自变量顺序填入。', sample:'月份\t本期\t基准\n1月\t18\t23\n2月\t33\t31\n3月\t29\t43\n4月\t49\t47\n5月\t59\t52' },
    { id:'heat', title:'矩阵热图', group:'看关系', variants:['蓝阶','冷暖阶'], about:'将同一量纲的指标矩阵映射到共用色阶，格中保留数值。', sample:'方案\t指标甲\t指标乙\t指标丙\t指标丁\n方法A\t15\t29\t51\t78\n方法B\t33\t65\t51\t52\n方法C\t29\t84\t71\t44\n方法D\t46\t78\t34\t63' },
    { id:'share', title:'百分比堆积图', group:'看构成', variants:['百分比标签','纯色条'], about:'比较每一组中两类互斥成分的占比；每组按其合计归一化。', sample:groupRows },
    { id:'flow', title:'步骤流程图', group:'流程结构', variants:['横向','纵向'], about:'呈现线性研究步骤或数据处理流程。', sample:'定义问题\n检查数据\n复核分析\n整理报告' },
  ];
  const categories = ['全部', ...new Set(catalog.map(item => item.group))];
  const configs = new Map(catalog.map(item => [item.id, { variant:0, source:item.sample }]));
  const grid = byId('chartGrid'), filters = byId('chartFilters'), inspector = byId('chartName').closest('section');
  const field = byId('chartData'), search = byId('chartSearch'), error = byId('chartDataError');
  const actionButtons = [byId('chartDownload'), byId('chartUse')];
  let category = '全部', selected = catalog[0], currentSvg = '';
  let references = [], media = new Map(), previewUrl = '', visibleLimit = 24;
  const sourceKinds = {data:'数据图索引', structure:'流程结构索引', paper:'论文配图参考'};
  const status = byId('chartImportStatus');

  function notify(message) {
    status.hidden = false;
    status.textContent = message;
  }

  function releasePreview() {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = '';
  }

  function paperUrl(value) {
    try {
      const url = new URL(value);
      if (url.protocol === 'https:' && !url.username && !url.password) return url.href;
    } catch {}
    return '';
  }

  function loadReferences(data) {
    const { items } = data || {};
    if (data?.format !== 'averis.chart-index/v1' || !Array.isArray(items) || !items.length || items.length > 10000) {
      throw Error('此文件不是 Averis 图表索引。');
    }
    return items.map(item => {
      if (!item || !Object.hasOwn(sourceKinds, item.kind) || typeof item.title !== 'string' || !item.title.trim()) throw Error('索引中有无效的图表条目。');
      const strings = (value, max) => Array.isArray(value) ? value.filter(v => typeof v === 'string').slice(0,max) : [];
      const images = Object.entries(item.images || {}).filter(([,file]) => typeof file === 'string' && /^(figure_gallery|recipe_gallery|ref_gallery)\/(?:[\w.-]+\/)*[\w.-]+\.(png|webp|jpg)$/i.test(file) && !file.split('/').some(p => p === '..' || p === '.')).slice(0,8);
      const title = item.title.slice(0,500), about = typeof item.description === 'string' ? item.description.slice(0,1000) : '';
      return { imported:true, kind:item.kind, title, about, group:sourceKinds[item.kind],
        detail: [item.group, item.subtitle, item.venue, item.year].filter(v => typeof v === 'string' || typeof v === 'number').join(' / ').slice(0,300),
        inputs:typeof item.inputs === 'string' ? item.inputs.slice(0,500) : '', tags:strings(item.tags,30), authors:strings(item.authors,20),
        url:paperUrl(item.paper), images, variants:[] };
    });
  }

  const esc = value => String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));
  const short = (value, n) => [...value].length > n ? [...value].slice(0,n-1).join('') + '…' : value;
  const number = value => Intl.NumberFormat('zh-CN', { maximumSignificantDigits:4, notation:Math.abs(value) >= 10000 || (value !== 0 && Math.abs(value) < 0.01) ? 'scientific' : 'standard' }).format(value);
  const line = (x1,y1,x2,y2,stroke='#cbd5de',width=1) => `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${stroke}" stroke-width="${width}"/>`;
  const rect = (x,y,w,h,fill,r=0) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${fill}"/>`;
  const text = (x,y,value,{ anchor='middle', fill='#334455', size=9 }={}) => `<text x="${x}" y="${y}" text-anchor="${anchor}" fill="${fill}" font-size="${size}">${esc(value)}</text>`;
  const dot = (x,y,color,hollow=false) => `<circle cx="${x}" cy="${y}" r="3.6" fill="${hollow ? '#fff' : color}" stroke="${color}" stroke-width="1.4"/>`;

  function parse(item, source) {
    if (source.length > 4096) throw Error('图表数据最多 4096 个字符。');
    const lines = source.trim().split(/\r?\n/).filter(row => row.trim());
    if (item.id === 'flow') {
      if (lines.length < 2 || lines.length > 4 || lines.some(label => label.length > 24)) throw Error('请输入 2–4 个步骤，每行一步、每步不超过 24 字。');
      return { labels:lines.map(s => s.trim()) };
    }
    const [head = [], ...rows] = lines.map(row => row.split('\t').map(cell => cell.trim()));
    const widths = { lollipop:[2,2], dumbbell:[3,3], share:[3,3], heat:[3,5] };
    const [minCols,maxCols] = widths[item.id] || [2,3];
    if (head.length < minCols || head.length > maxCols || rows.length < 1 || rows.length > 6) throw Error(`保留表头和 1–6 行数据，使用 ${minCols === maxCols ? minCols : `${minCols}–${maxCols}`} 列制表符分隔的文本。`);
    if (head.some(cell => !cell) || new Set(head.slice(1)).size !== head.length - 1 || rows.some(row => row.length !== head.length || !row[0])) throw Error('表头不得为空或重名，每行须有类别且列数一致。');
    const values = rows.map(row => row.slice(1).map(cell => {
      if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(cell) || !Number.isFinite(+cell) || Math.abs(+cell) > 1e12) throw Error('数据列必须是有限数值，绝对值不超过 10¹²。');
      return +cell;
    }));
    if (item.id === 'share' && values.some(row => row.some(v => v < 0) || row[0] + row[1] <= 0)) throw Error('构成比要求每行均为非负数，且合计大于零。');
    return { labels:rows.map(row => row[0]), series:head.slice(1), values };
  }

  function draw(item, variant, data, demo, interactive=false) {
    const { labels, values = [], series = [] } = data;
    const flat = values.flat(), includeZero = ['bar','lollipop'].includes(item.id);
    const min = values.length ? Math.min(...flat, ...(includeZero ? [0] : [])) : 0;
    const hi = values.length ? Math.max(...flat, ...(includeZero ? [0] : [])) : 1;
    const low = min === hi && !includeZero ? min - (Math.abs(min) * .05 || 1) : min;
    const high = low === hi ? hi + 1 : hi;
    const ratio = v => (v-low)/(high-low);
    const x = v => 81 + 224 * ratio(v), y = v => 139 - 105 * ratio(v);
    const rowY = i => 39 + (i+.5)*95/labels.length;
    const legend = series.length <= 2 ? series.map((s,i) => dot(177+i*65,18,palette[i])+text(185+i*65,21,short(s,7),{anchor:'start'})).join('') : '';
    const ticks = Array.from({length:5},(_,i)=>low+(high-low)*i/4);
    let content = '';

    if (item.id === 'flow') {
      const step = variant ? 126/labels.length : 300/labels.length;
      labels.forEach((label,i) => {
        const cx = variant ? 160 : 10+(i+.5)*step, cy = variant ? 23+(i+.5)*step : 81;
        const w = variant ? 136 : step-13, h = variant ? 23 : 38;
        if (i) content += variant ? line(cx,cy-step+h/2,cx,cy-h/2,palette[0],1.4) : line(cx-step+w/2,cy,cx-w/2,cy,palette[0],1.4);
        const endX = variant ? cx : cx-w/2, endY = variant ? cy-h/2 : cy;
        if (i) content += `<path d="${variant ? `M${endX-3},${endY-4}l3,4 3,-4` : `M${endX-4},${endY-3}l4,3 -4,3`}" fill="none" stroke="${palette[0]}"/>`;
        content += rect(cx-w/2,cy-h/2,w,h,i%2 ? '#f7eae2' : '#e4f1f5',4)+text(cx,cy+3,short(label,variant ? 14 : Math.floor(w/9)));
      });
    } else if (item.id === 'heat') {
      const width = 224/series.length, height = 104/labels.length;
      series.forEach((label,j) => { content += text(81+(j+.5)*width,24,short(label,6)); });
      values.forEach((row,i) => {
        content += text(76,33+(i+.5)*height+3,short(labels[i],7),{anchor:'end'});
        row.forEach((v,j) => {
          const t = ratio(v), tone = variant ? (t < .5 ? '#21789e' : '#b44a2d') : palette[0];
          const a = variant ? Math.abs(t-.5)*1.65+.11 : t*.83+.10;
          content += `<g><title>${esc(`${labels[i]} · ${series[j]}: ${v}`)}</title><g opacity="${a}">${rect(81+j*width,33+i*height,width-2,height-2,tone,2)}</g>${text(81+(j+.5)*width,33+(i+.5)*height+3,number(v),{fill:a > .65 ? '#fff' : '#172938'})}</g>`;
        });
      });
      content += text(305,151,`${number(min)} – ${number(hi)}`,{anchor:'end'});
    } else if (item.id === 'share') {
      content = legend;
      values.forEach(([a,b],i) => {
        const share = a/(a+b), cy = rowY(i);
        content += text(76,cy+3,short(labels[i],7),{anchor:'end'})+rect(81,cy-6,share*224,12,palette[0])+rect(81+share*224,cy-6,(1-share)*224,12,palette[1]);
        if (!variant) [share,1-share].forEach((t,j) => { if(t >= .18) content += text(81+224*(j ? share+t/2 : t/2),cy+3,number(t*100)+'%',{fill:'#fff'}); });
      });
      content += text(81,149,'0%',{anchor:'start'})+text(305,149,'100%',{anchor:'end'});
    } else if (item.id === 'line' || (item.id === 'bar' && !variant)) {
      const step = 254/labels.length, center = i => 51+(i+.5)*step;
      content = (interactive?'':legend) + ticks.map(v => line(51,y(v),305,y(v)) + text(47,y(v)+3,number(v),{anchor:'end'})).join('');
      labels.forEach((label,i) => { content += text(center(i),151,short(label,5)); });
      series.forEach((_,j) => {
        if(interactive)content += `<g data-series="${j}">`;
        if (item.id === 'line') {
          content += `<polyline points="${values.map((row,i)=>`${center(i)},${y(row[j])}`).join(' ')}" fill="none" stroke="${palette[j]}" stroke-width="2"/>`;
          if (!variant || values.length === 1) values.forEach((row,i) => { content += dot(center(i),y(row[j]),palette[j]); });
        } else {
          const w = Math.min(22, step/3);
          values.forEach((row,i) => { const py = y(row[j]), base = y(0); content += rect(center(i)+(j-series.length/2)*w,Math.min(py,base),w-2,Math.abs(py-base),palette[j],1); });
        }
        if(interactive)content += '</g>';
      });
    } else {
      content = (interactive?'':legend) + ticks.map(v => line(x(v),34,x(v),139) + text(x(v),151,number(v))).join('');
      values.forEach((row,i) => {
        const cy = rowY(i);
        content += text(76,cy+3,short(labels[i],7),{anchor:'end'});
        if (item.id === 'dumbbell') content += line(x(row[0]),cy,x(row[1]),cy,'#8298a6',2) + dot(x(row[0]),cy,palette[0],!variant) + dot(x(row[1]),cy,palette[1]);
        else if (item.id === 'lollipop') {
          const end = x(row[0]);
          content += line(x(0),cy,end,cy,palette[0],1.5) + (variant ? `<path d="M${end},${cy-4}l4,4 -4,4 -4,-4z" fill="${palette[0]}"/>` : dot(end,cy,palette[0]));
        } else row.forEach((v,j) => {
          const offset = (j-row.length/2)*7;
          if(interactive)content += `<g data-series="${j}">`;
          content += rect(Math.min(x(v),x(0)),cy+offset,Math.abs(x(v)-x(0)),6,palette[j],1);
          if(interactive)content += '</g>';
        });
      });
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 170" width="640" height="340" role="img" aria-label="${esc(item.title + '：' + item.variants[variant])}"><title>${esc(item.title)}</title>${rect(0,0,320,170,'#fff')}<g font-family="Segoe UI, Microsoft YaHei, sans-serif">${content}${demo ? text(13,163,'示例 · 非研究数据',{anchor:'start',size:8,fill:'#596977'}) : ''}</g></svg>`;
  }

  function button(value, pressed, handler) {
    const el = document.createElement('button');
    el.type = 'button'; el.textContent = value;
    el.setAttribute('aria-pressed', String(pressed));
    el.addEventListener('click', handler);
    return el;
  }

  function refreshPreview() {
    if (!selected) return;
    const state = configs.get(selected.id);
    state.source = field.value;
    const demo = state.source.trim() === selected.sample;
    byId('chartDataSource').textContent = demo ? '示例 · 非研究数据' : '自填 · 来源待核对';
    try {
      currentSvg = draw(selected, state.variant, parse(selected, state.source), demo);
      byId('chartPreview').innerHTML = currentSvg;
      error.hidden = true;
      field.removeAttribute('aria-invalid');
    } catch (e) {
      currentSvg = '';
      byId('chartPreview').replaceChildren();
      error.textContent = e.message; error.hidden = false;
      field.setAttribute('aria-invalid', 'true');
    }
    actionButtons[0].disabled = !currentSvg;
    actionButtons[1].disabled = !currentSvg && !demo;
  }

  function updateSelection() {
    releasePreview();
    inspector.hidden = !selected;
    if (!selected) return;
    const imported = selected.imported === true;
    for (const id of ['chartDataLabel','chartDataFormat','chartDownload']) byId(id).hidden = imported;
    byId('chartReference').hidden = !imported;
    byId('chartSourceLink').hidden = !imported || !selected.url;
    byId('chartUse').hidden = imported && selected.kind === 'paper';
    byId('chartOptions').hidden = imported && selected.images.length < 2;
    if (imported) {
      const item = selected;
      currentSvg = '';
      error.hidden = true;
      byId('chartName').textContent = item.title;
      byId('chartDescription').textContent = [item.detail, item.about].filter(Boolean).join('。');
      byId('chartSourceLink').href = item.url || '#';
      byId('chartReference').textContent = [item.authors.join('、'), item.inputs && `数据要求：${item.inputs}`, item.kind === 'paper' ? '论文原图，仅供参考；使用前逐篇核对许可。' : '图种参考，不含研究数据。'].filter(Boolean).join('。');
      actionButtons[1].disabled = false;
      const preview = byId('chartPreview'), variants = byId('chartVariants');
      const show = index => {
        releasePreview();
        preview.replaceChildren();
        const file = media.get(item.images[index]?.[1]);
        if (file) {
          previewUrl = URL.createObjectURL(file);
          const img = document.createElement('img');
          img.src = previewUrl; img.alt = `${item.title}参考图`;
          img.addEventListener('error', () => { if (img.isConnected) preview.textContent = '原图无法读取。'; });
          preview.append(img);
        } else {
          const note = document.createElement('p'); note.className = 'chart-no-preview';
          note.textContent = item.images.length ? '未关联本地原图' : '此条目无原图'; preview.append(note);
          if(item.images[index]?.[1] && window.electronAPI?.averisWorkbench) {
            const relative=item.images[index][1];
            window.electronAPI.averisWorkbench('libraryImage',{relative}).then(r=>{
              if(selected!==item||!r.success||!note.isConnected)return;
              const img=document.createElement('img');img.src=r.url;img.alt=item.title+'参考图';preview.replaceChildren(img);
            }).catch(e=>{if(note.isConnected)note.textContent='图片读取失败：'+e.message;});
          }
        }
        [...variants.children].forEach((el,i) => el.setAttribute('aria-pressed', String(i === index)));
      };
      variants.replaceChildren(...item.images.map(([name],i) => button(name, i === 0, () => show(i))));
      show(0);
      return;
    }
    const state = configs.get(selected.id);
    byId('chartName').textContent = selected.title;
    byId('chartDescription').textContent = selected.about;
    field.value = state.source;
    byId('chartDataFormat').textContent = selected.id === 'flow' ? '每行一个步骤。' : '可粘贴 Excel 表格：首行为表头，首列是类别。';
    const variants = byId('chartVariants');
    variants.replaceChildren(...selected.variants.map((v,i) => button(v,i===state.variant,e => {
      state.variant = i;
      for (const el of variants.children) el.setAttribute('aria-pressed', String(el === e.currentTarget));
      refreshPreview();
    })));
    refreshPreview();
  }

  function render() {
    const q = search.value.trim().toLowerCase();
    const all = [...catalog, ...references];
    const hits = all.filter(item => (category === '全部' || category === item.group) && [item.title,item.group,item.about,item.detail,item.inputs,...item.variants,...(item.tags || []),...(item.authors || [])].join(' ').toLowerCase().includes(q));
    if (!hits.includes(selected)) selected = hits[0] || null;
    const groups = references.length ? [...categories, ...Object.values(sourceKinds)] : categories;
    filters.replaceChildren(...groups.map(value => button(`${value}  ${value === '全部' ? all.length : all.filter(item => item.group === value).length}`, value === category, () => {
      category = value; visibleLimit = 24; render(); grid.parentElement.scrollTop = 0;
      filters.querySelector('[aria-pressed="true"]').focus();
    })));
    byId('chartCount').textContent = `${hits.length} 条结果${hits.length > visibleLimit ? `，显示前 ${visibleLimit} 条` : ''}`;
    byId('chartMore').hidden = hits.length <= visibleLimit;
    grid.replaceChildren(...hits.slice(0,visibleLimit).map(item => {
      const tile = button('', item === selected, e => {
        const changed = item !== selected;
        selected = item;
        for (const el of grid.children) el.setAttribute('aria-pressed', String(el === e.currentTarget));
        updateSelection();
        if (changed) {
          inspector.scrollTop = 0;
          window.AverisMotion?.enter(byId('chartPreview'), 'translateY(4px)', 155);
        }
        if (matchMedia('(max-width: 580px)').matches) inspector.scrollIntoView({block:'nearest'});
      });
      tile.className = 'chart-tile';
      tile.setAttribute('aria-label',item.title);
      if (item.imported) {
        tile.classList.add('chart-reference-tile');
        const title = document.createElement('strong'), meta = document.createElement('small');
        title.textContent = item.title; meta.textContent = item.detail || item.group;
        tile.append(title,meta);
      } else {
        tile.innerHTML = `<span class="chart-sheet" aria-hidden="true">${draw(item,0,parse(item,item.sample),true)}</span><strong>${item.title}</strong><small>${item.variants.length} 种画法</small>`;
      }
      return tile;
    }));
    if (!hits.length) {
      const empty = document.createElement('p'); empty.className = 'chart-empty'; empty.textContent = '没有匹配的图表。'; grid.append(empty);
    }
    updateSelection();
  }

  const detail=byId('chartDetail'),sheet=detail.querySelector('.chart-sheet');
  detail.querySelector('button').onclick=()=>detail.close();
  byId('chartExpand').onclick=()=>{
    const preview=byId('chartPreview').firstElementChild;
    if(!preview?.matches('img,svg'))return;
    const legend=detail.querySelector('.av-legend'),readout=detail.querySelector('output');
    legend.replaceChildren();readout.textContent='';
    sheet.onpointermove=sheet.onpointerleave=sheet.onkeydown=null;
    sheet.removeAttribute('tabindex');
    const image=preview.matches('img');
    byId('chartDetailTitle').textContent=selected.title+(image?' · 参考原图':' · '+byId('chartDataSource').textContent);
    sheet.replaceChildren(preview.cloneNode(true));
    if(!image&&selected.id!=='flow'){
      const state=configs.get(selected.id),data=parse(selected,state.source);
      const vertical=selected.id==='line'||(selected.id==='bar'&&!state.variant);
      const prompt='悬停或使用左右键查看每组数据';
      let index=-1;
      function read(i){
        index=i;
        readout.textContent=i<0?prompt:[data.labels[i],...data.series.flatMap((s,j)=>
          legend.children[j]?.ariaPressed==='false'?[]:[s+' '+data.values[i][j]])].join('　');
      }
      if(['line','bar'].includes(selected.id)&&data.series.length===2){
        sheet.innerHTML=draw(selected,state.variant,data,state.source.trim()===selected.sample,true);
        legend.innerHTML=data.series.map((s,j)=>`<button type="button" data-key="${j}" aria-pressed="true" style="--series:${palette[j]}">${esc(s)}</button>`).join('');
        window.AverisControls.legend(legend,(key,visible)=>{
          for(const g of sheet.querySelectorAll(`[data-series="${key}"]`))g.setAttribute('opacity',Number(visible));
          read(index);
        });
      }
      sheet.tabIndex=0;read(-1);
      sheet.onpointermove=e=>{
        const box=sheet.firstElementChild.getBoundingClientRect();
        const x=320*(e.clientX-box.left)/box.width,y=170*(e.clientY-box.top)/box.height;
        const start=selected.id==='heat'?33:39,range=selected.id==='heat'?104:95;
        const t=vertical?(x-51)/254:(y-start)/range;
        const i=x>=51&&x<=305&&y>=30&&y<=142&&t>=0&&t<1?Math.floor(t*data.labels.length):-1;
        if(i!==index)read(i);
      };
      sheet.onpointerleave=()=>read(-1);
      sheet.onkeydown=e=>{
        if(e.key!=='ArrowLeft'&&e.key!=='ArrowRight')return;
        e.preventDefault();read(Math.max(0,Math.min(data.labels.length-1,index+(e.key==='ArrowLeft'?-1:1))));
      };
    }
    detail.showModal();
    if(sheet.tabIndex===0)sheet.focus({preventScroll:true});
  };
  function open() {
    render();
    if(window.AverisNextWorkbench) {
      if(dialog.parentElement!==document.body) document.body.append(dialog);
      if(!dialog.open) dialog.showModal();
    } else if(window.AverisWorkspace) {
      window.AverisWorkspace.showResources();
      const host=byId('view-resources');if(dialog.parentElement!==host)host.append(dialog);
      if(!dialog.open)dialog.show();
    } else if(!dialog.open) dialog.showModal();
    search.focus();
  }
  window.AverisCharts={open};
  byId('btnChartLibrary').addEventListener('click', open);
  byId('chartClose').addEventListener('click', () => {dialog.close();if(window.AverisNextWorkbench)window.AverisNextWorkbench.closeLibrary?.();else window.AverisApp?.view('workbench');});
  dialog.addEventListener('close', releasePreview);
  search.addEventListener('input', () => { visibleLimit = 24; render(); grid.parentElement.scrollTop = 0; });
  byId('chartMore').addEventListener('click', () => {
    const oldLimit = visibleLimit; visibleLimit += 24; render(); grid.children[oldLimit]?.focus();
  });
  byId('chartImport').addEventListener('click', () => byId('chartIndexFile').click());
  byId('chartIndexFile').addEventListener('change', async e => {
    const file = e.target.files[0]; e.target.value = '';
    if (!file) return;
    try {
      if (file.size > 12_000_000) throw Error('索引文件超过 12 MB。');
      const catalog=JSON.parse(await file.text());
      const validated=loadReferences(catalog);
      if(window.AverisWorkspace) {
        const r=await window.AverisWorkspace.call('librarySave',{catalog});
        if(!r.success)throw Error(r.error);
      }
      references = validated;
      media.clear();
      byId('chartMedia').hidden = false;
      category = sourceKinds.data; search.value = ''; visibleLimit = 24; render();
      notify(`已载入 ${references.length} 条参考索引。`);
    } catch (err) { notify(`导入失败：${err.message}`); }
  });
  byId('chartMedia').addEventListener('click', async () => {
    if(window.electronAPI?.averisWorkbench) {
      byId('chartMedia').disabled=true;notify('正在关联原图，图片复制到 Averis 本机资源库…');
      try {const r=await window.electronAPI.averisWorkbench('libraryAssociate');if(!r.cancelled){if(!r.success)throw Error(r.error);notify(`已持久保存 ${r.count} 张图片。`);updateSelection();}}
      catch(e){notify(e.message);}finally{byId('chartMedia').disabled=false;}
    } else byId('chartMediaFiles').click();
  });
  byId('chartMediaFiles').addEventListener('change', e => {
    const files = Array.from(e.target.files); e.target.value = '';
    if (!files.length) return;
    const expected = new Set(references.flatMap(item => item.images.map(([,file]) => file)));
    let matched = 0;
    for (const file of files) {
      const parts = file.webkitRelativePath.split('/');
      const start = parts.findIndex(part => /^(figure_gallery|recipe_gallery|ref_gallery)$/.test(part));
      const key = start < 0 ? '' : parts.slice(start).join('/');
      if (expected.has(key) && file.size <= 20_000_000 && /^image\/(png|jpeg|webp)$/.test(file.type)) {
        media.set(key,file);
        matched++;
      }
    }
    updateSelection(); notify(matched ? `已关联 ${media.size} 张本地参考图。` : '没有找到匹配的图片。请选择 assets 或其中的图库目录。');
  });
  field.addEventListener('input', refreshPreview);
  byId('chartDownload').addEventListener('click', () => {
    if (!selected || selected.imported || !currentSvg) return;
    const url = URL.createObjectURL(new Blob([currentSvg], {type:'image/svg+xml;charset=utf-8'}));
    const link = document.createElement('a');
    link.href = url; link.download = `${selected.title}-${selected.variants[configs.get(selected.id).variant]}.svg`;
    link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  byId('chartUse').addEventListener('click', () => {
    if (!selected || selected.kind === 'paper') return;
    const variant = selected.imported ? '' : selected.variants[configs.get(selected.id).variant];
    const title = selected.title.replace(/[\r\n\t]+/g,' ').slice(0,160);
    const request = `绘图任务：参考图种「${title}${variant ? ` / ${variant}` : ''}」独立绘制。只读取当前项目已确认的真实数据或流程，标明来源、单位及分母（如适用），保留生成脚本与图文件。素材不足先询问；不使用图库预览中的示例数值。`;
    if (typeof window.AverisNextWorkbench?.insertPrompt === 'function') {
      if (window.AverisNextWorkbench.insertPrompt(request)) dialog.close();
      return;
    }
    const input = byId('chatInput');
    input.value = input.value.trimEnd() ? `${input.value.trimEnd()}\n\n${request}` : request;
    input.dispatchEvent(new Event('input', { bubbles:true }));
    dialog.close(); input.focus();
    if(window.AverisNextWorkbench){window.AverisNextWorkbench.closeLibrary?.();}
    else if(window.AverisWorkspace){window.AverisApp?.view('workbench');window.AverisWorkspace.showTab('conversation');window.AverisWorkspace.captureDraft();}
  });
  document.addEventListener('DOMContentLoaded',async()=>{
    if(!window.AverisWorkspace)return;
    try {
      const r=await window.AverisWorkspace.call('libraryLoad');
      if(r.success&&r.catalog?.items?.length){references=loadReferences(r.catalog);byId('chartMedia').hidden=false;notify(`已载入 ${references.length} 条本机参考索引${r.mediaCount?'，原图已关联':''}。`);render();}
    } catch(e){notify('资源库载入失败：'+e.message);}
  });
})();
