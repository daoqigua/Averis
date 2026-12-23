/* SPDX-License-Identifier: AGPL-3.0-only */
(function(root) {
  'use strict';
  const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const numeric=s=>/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(String(s).trim())&&Number.isFinite(+s);
  const format=x=>Number.isFinite(x)?String(+x.toPrecision(6)):'—';
  let baseline;

  // Keep quoted delimiters, escaped quotes and embedded line breaks intact.
  function parse(name,source) {
    let rows=[], head;
    if (/\.json$/i.test(name)) {
      const data=JSON.parse(source);
      const list=Array.isArray(data)?data:[data];
      if(!list.length||!list.every(o=>o&&typeof o==='object'&&!Array.isArray(o)))return;
      head=Object.keys(list[0]);
      if(head.length>40||list.length>1000||list.some(o=>Object.keys(o).length!==head.length||head.some(k=>!Object.hasOwn(o,k)||typeof o[k]==='object'&&o[k]!==null)))return;
      rows=list.map(o=>head.map(k=>String(o[k]??'')));
    } else if(/\.(csv|tsv)$/i.test(name)) {
      const delimiter=/\.tsv$/i.test(name)?'\t':',';
      let field='', row=[], quoted=false;
      source=source.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n')+'\n';
      for(let i=0;i<source.length;i++) {
        const c=source[i];
        if(c==='"'){
          if(quoted && source[i+1]==='"'){field+='"'; i++;}
          else quoted=!quoted;
        } else if(!quoted&&(c===delimiter||c==='\n')){
          row.push(field);field='';
          if(row.length>40||rows.length>1001)return;
          if(c==='\n'){if(row.some(v=>v.trim()))rows.push(row);row=[];}
        } else field+=c;
      }
      if(quoted)return;
      head=rows.shift();
    }
    if(!head?.length||!rows.length||rows.length>1000||head.some(k=>!k.trim())||new Set(head).size!==head.length||rows.some(row=>row.length!==head.length))return;
    return {head,rows};
  }

  function show(host,name,source,path,say) {
    let data;
    try{data=parse(name,source);}catch(_){return false;}
    if(!data)return false;
    const {head,rows}=data;
    const columns=head.map((_,i)=>i);
    const nums=columns.filter(i=>rows.some(r=>numeric(r[i]))&&rows.every(r=>!r[i].trim()||numeric(r[i])));
    const options=(cols,selected)=>cols.map(i=>`<option value="${i}" ${i===selected?'selected':''}>${esc(head[i])}</option>`).join('');
    const button=(act,text)=>`<button class="av-i-btn" data-result-action="${act}">${text}</button>`;
    host.className='av-results';
    const canPlot=rows.length>1 && nums.length;
    const y=nums.find(i=>i!==0)??nums[0];
    host.innerHTML=`<div class="av-row"><b>${rows.length} 行 · ${head.length} 列</b>${button('copy','复制表格')}
      ${nums.length?button('pin','设为对照'):''}</div><div data-compare></div>
      ${canPlot?`<div class="av-row"><select data-chart aria-label="图表类型"><option value="line">折线图</option><option value="bar">柱状图</option><option value="dots">散点图</option></select>
      <label>X <select data-x><option value="-1">行号</option>${options(columns,y===0?-1:0)}</select></label>
      <label>Y <select data-y>${options(nums,y)}</select></label>
      <label>拟合值 <select data-fit><option value="">无</option>${options(nums,-1)}</select></label></div>
      <div class="av-plot"></div><div class="av-row"><label>缩放 <input type="range" min="100" max="400" step="25" value="100" data-zoom></label>${button('export','导出 SVG')}<output></output></div>
      <p data-metrics></p>`:''}
      <div class="av-table"><table aria-label="${esc(name)}"><thead><tr>${head.map(k=>`<th scope="col" title="${esc(k)}">${esc(k)}</th>`).join('')}</tr></thead>
      <tbody>${rows.map((row,i)=>`<tr>${row.map((v,j)=>`<td tabindex="${i||j?-1:0}">${esc(v)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>
      <small>方向键移动，点击或按 Enter 复制原值。${canPlot?'选择拟合值列可与 Y 列逐行比较。':''}</small>`;
    const get=s=>host.querySelector(s);
    function compare() {
      if(baseline?.path!==path)return;
      const box=get('[data-compare]');
      const lines=nums.flatMap(i=>{
        const j=baseline.head.indexOf(head[i]);
        if(j<0)return [];
        const values=rows.map(r=>r[i]).filter(numeric).map(Number);
        const previous=baseline.rows.map(r=>r[j]).filter(numeric).map(Number);
        if(!previous.length)return [];
        const mean=arr=>arr.reduce((sum,v)=>sum+v/arr.length,0);
        const a=mean(previous), b=mean(values);
        return [`<tr><td tabindex="-1">${esc(head[i])}</td><td tabindex="-1">${format(a)}</td><td tabindex="-1">${format(b)}</td><td tabindex="-1">${format(b-a)}</td></tr>`];
      });
      box.innerHTML=`<p>对照 · ${esc(baseline.name)}（${baseline.at}） ${button('clear','清除')}</p>
        ${lines.length?`<div class="av-table"><table aria-label="模型对照"><thead><tr><th>同名列</th><th>对照均值</th><th>当前均值</th><th>差值</th></tr></thead><tbody>${lines.join('')}</tbody></table></div><small>排除空值，比较前请核对样本和单位。</small>`:'没有可比较的同名数值列。'}`;
      if(lines.length)box.querySelector('td').tabIndex=0;
    }
    function plot() {
      const kind=get('[data-chart]').value, x=+get('[data-x]').value, y=+get('[data-y]').value;
      const fit=get('[data-fit]').value, multiple=fit!==''&&+fit!==y;
      const dots=rows.flatMap((r,i)=>{
        if(!numeric(r[y])||x>=0&&!r[x].trim()||multiple&&!numeric(r[fit]))return [];
        return [{i,x:x<0?i+1:r[x],y:+r[y],fit:multiple?+r[fit]:null}];
      });
      const svg=get('.av-plot'), metrics=get('[data-metrics]'), button=get('[data-result-action="export"]');
      metrics.textContent='';get('output').textContent='';button.disabled=true;
      if(!dots.length){svg.textContent='所选列没有可配对的数值。';return;}
      const linear=kind!=='bar'&&dots.every(d=>numeric(d.x));
      if(kind==='dots'&&!linear){svg.textContent='散点图需要数值 X 轴，请选择数值列或行号。';return;}
      const xs=dots.map(d=>linear?+d.x:d.i);
      const ys=dots.flatMap(d=>multiple?[d.y,d.fit]:[d.y]);
      if(kind==='bar')ys.push(0);
      const x0=Math.min(...xs),x1=Math.max(...xs),lo=Math.min(...ys),hi=Math.max(...ys);
      if(!Number.isFinite(hi-lo)||!Number.isFinite(x1-x0)){svg.textContent='数据范围超出绘图精度。';return;}
      const px=i=>x0===x1?325:88+478*((xs[i]-x0)/(x1-x0));
      const py=v=>hi===lo?115:192-149*((v-lo)/(hi-lo));
      const label=i=>String(dots[i].x).slice(0,14);
      const ticks=[...new Set([lo,lo+(hi-lo)/2,hi])].map(v=>`<path d="M66 ${py(v)}H590" stroke="var(--av-border,#e1e8f2)"/><text x="62" y="${py(v)+4}" text-anchor="end">${format(v)}</text>`).join('');
      const xticks=dots.map((d,i)=>i%Math.max(1,Math.ceil(dots.length/5))?'':`<text x="${px(i)}" y="214" text-anchor="middle">${esc(label(i))}</text>`).join('');
      const series=(key,color,shift)=>{
        const w=Math.min(26,440/rows.length)/(multiple?2:1);
        return dots.map((d,i)=>{
          const v=d[key],cx=px(i),cy=py(v),prev=dots[i-1];
          const title=`<title>${esc(d.x)} · ${esc(head[key==='y'?y:fit])} = ${v}</title>`;
          if(kind==='bar')return `<rect x="${cx+(multiple?shift:-0.5)*w}" y="${Math.min(cy,py(0))}" width="${w}" height="${Math.abs(cy-py(0))}" fill="${color}">${title}</rect>`;
          const fitted=key==='fit';
          const segment=kind==='line'&&prev&&d.i===prev.i+1?`<line x1="${px(i-1)}" y1="${py(prev[key])}" x2="${cx}" y2="${cy}" stroke="${color}" stroke-width="1.6" ${fitted?'stroke-dasharray="5 4"':''}/>`:'';
          return segment+`<circle cx="${cx}" cy="${cy}" r="3.3" fill="${fitted?paper:color}" stroke="${color}">${title}</circle>`;
        }).join('');
      };
      // Standalone SVGs keep a white paper background via the variable fallbacks.
      const paper='var(--av-canvas,#fff)', primary='var(--av-blue,#2055c8)', secondary='var(--av-muted,#485568)';
      svg.innerHTML=`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 610 242" font-family="sans-serif" font-size="11" fill="${secondary}" role="img" aria-label="${esc(head[y])}"><rect width="610" height="242" fill="${paper}"/>
        <text x="80" y="20" fill="${primary}">● ${esc(head[y].slice(0,24))}</text>${multiple?`<text x="320" y="20">○ ${esc(head[fit].slice(0,24))}</text>`:''}
        ${ticks}${xticks}<text x="320" y="235" text-anchor="middle">${esc(x<0?'行号':head[x])}</text>
        ${series('y',primary,-1)}${multiple?series('fit',secondary,0):''}</svg>`;
      svg.firstChild.style.width=get('[data-zoom]').value+'%';
      button.disabled=false;
      metrics.textContent=`有效行 ${dots.length} / ${rows.length} · ${linear?'数值横轴':'按原行顺序'}`;
      if(multiple) {
        const errors=dots.map(d=>d.fit-d.y);
        const mae=errors.reduce((sum,v)=>sum+Math.abs(v)/errors.length,0);
        metrics.textContent+=` · 平均绝对误差 ${format(mae)} · 均方根误差 ${format(Math.hypot(...errors)/Math.sqrt(errors.length))}`;
      }
    }
    if(canPlot) {
      plot();
      host.onchange=plot;
      get('[data-zoom]').oninput=e=>{const svg=get('svg');if(svg)svg.style.width=e.target.value+'%';};
      host.onpointerover=e=>{const title=e.target.querySelector('title');if(title&&e.target.matches('circle,rect'))get('output').textContent=title.textContent;};
    }
    compare();
    // One tab stop per table. Moving the focus never writes to the clipboard.
    host.addEventListener('focusin',e=>{
      const cell=e.target;if(!cell.matches('td'))return;
      const table=cell.closest('table'),previous=table.querySelector('td[tabindex="0"]');
      previous.tabIndex=-1;previous.removeAttribute('aria-current');
      table.tHead.querySelector('.current')?.classList.remove('current');
      cell.tabIndex=0;cell.setAttribute('aria-current','true');
      table.tHead.rows[0].cells[cell.cellIndex].classList.add('current');
    });
    host.onkeydown=e=>{
      const cell=e.target;
      if(!cell.matches('td')||e.altKey||e.shiftKey||e.isComposing)return;
      const row=cell.parentElement, i=cell.cellIndex, all=e.ctrlKey||e.metaKey;
      if((all&&e.key.toLowerCase()==='c'&&window.getSelection().isCollapsed)||(!all&&['Enter',' '].includes(e.key))){
        e.preventDefault();if(!e.repeat)cell.click();return;
      }
      if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End'].includes(e.key))return;
      e.preventDefault();
      const target={ArrowLeft:cell.previousElementSibling,ArrowRight:cell.nextElementSibling,
        ArrowUp:row.previousElementSibling?.cells[i],ArrowDown:row.nextElementSibling?.cells[i],
        Home:(all?row.parentElement.firstElementChild:row).firstElementChild,
        End:(all?row.parentElement.lastElementChild:row).lastElementChild}[e.key];
      if(target){
        target.focus({preventScroll:true});
        target.scrollIntoView({block:'nearest',inline:'nearest'});
      }
    };
    host.onclick=async e=>{
      if(e.target.matches('td')&&e.detail&&!window.getSelection().isCollapsed)return;
      const action=e.target.dataset.resultAction;
      if(action==='pin'){baseline={...data,path,name,at:new Date().toLocaleTimeString()};compare();say('已保留此表，打开另一份数据即可比较同名列。');}
      if(action==='clear'){baseline=null;get('[data-compare]').replaceChildren();}
      if(action==='copy'||e.target.matches('td')) {
        try {await navigator.clipboard.writeText(action==='copy'?[head,...rows].map(r=>r.join('\t')).join('\n'):e.target.textContent);say('已复制。','success');}
        catch(_){say('剪贴板不可用，请选择内容后手动复制。','warning');}
      }
      if(action==='export'){
        const svg=get('svg').cloneNode(true);svg.removeAttribute('style');svg.setAttribute('width','1220');svg.setAttribute('height','484');
        // Resolve paint fallbacks for document editors without CSS variable support.
        for(const node of [svg,...svg.querySelectorAll('[fill],[stroke]')])for(const attr of ['fill','stroke']){
          const fallback=node.getAttribute(attr)?.match(/^var\(--av-[\w-]+,(#\w+)\)$/);
          if(fallback)node.setAttribute(attr,fallback[1]);
        }
        const a=document.createElement('a');a.download=name.split('/').pop()+'.svg';
        a.href=URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(svg)],{type:'image/svg+xml'}));a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000);
      }
    };
    return true;
  }
  root.AverisResults={show};
})(window);
