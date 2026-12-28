/* SPDX-License-Identifier: AGPL-3.0-only */
(function(root) {
  'use strict';
  const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const numeric=s=>/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(String(s).trim())&&Number.isFinite(+s);
  const format=x=>Number.isFinite(x)?String(+x.toPrecision(6)):'—';
  let baseline;

  function flatten(record,prefix='',result=Object.create(null)){
    for(const [key,value] of Object.entries(record)){
      const label=prefix+key;
      if(value&&typeof value==='object'&&!Array.isArray(value))flatten(value,label+'.',result);
      else{
        if(Object.hasOwn(result,label))throw Error('表头重复');
        result[label]=Array.isArray(value)?JSON.stringify(value):value;
      }
    }
    return result;
  }

  function summarize({head,rows},types){
    return head.flatMap((label,index)=>{
      const type=types?.[index];
      if(type==='mixed'||type==='date')return [];
      let sum=0,count=0;
      for(const row of rows){
        const value=row[index];
        if(!value.trim())continue;
        if(!numeric(value))return [];
        sum+=Number(value);count++;
      }
      if(!count||!Number.isFinite(sum))return [];
      const column={label,mean:sum/count,count};
      if(types&&measure(label).kind==='time')column.elapsed=type==='elapsed';
      return [column];
    });
  }

  const units={
    'kg':['mass',1],'g':['mass',.001],'mg':['mass',.000001],'千克':['mass',1],'克':['mass',.001],
    'km':['length',1000],'m':['length',1],'cm':['length',.01],'mm':['length',.001],'米':['length',1],'公里':['length',1000],
    'ms':['time',.001],'s':['time',1],'min':['time',60],'h':['time',3600],'秒':['time',1],'分钟':['time',60],'小时':['time',3600],
    '元':['money',1],'万元':['money',10000],'亿元':['money',100000000],
    'kWh':['energy',1000],'Wh':['energy',1],'W':['power',1],'kW':['power',1000]
  };
  function measure(label){
    const m=label.trim().match(/^(.+?)\s*[（(\[]([^）)\]]+)[）)\]]$/);
    const unit=m&&Object.hasOwn(units,m[2])&&units[m[2]];
    return unit?{name:m[1].trim(),kind:unit[0],factor:unit[1]}:{name:label.trim(),kind:'literal',factor:1};
  }
  function compareColumns(before,after,workbook=false){
    // Excel stores elapsed time as days. Convert both values to the target header unit.
    const convert=(column,to)=>{
      const factor=column.elapsed?86400:measure(column.label).factor;
      return factor===to.factor?column.mean:column.mean*factor/to.factor;
    };
    return after.flatMap(target=>{
      const {label,count}=target;
      const to=measure(label);
      const candidates=before.filter(column=>{
        const from=measure(column.label);
        return from.name===to.name&&from.kind===to.kind;
      });
      const column=candidates.find(c=>c.label===label)||(candidates.length===1&&candidates[0]);
      if(!column)return [];
      if(workbook&&to.kind==='time'&&(column.elapsed==null||target.elapsed==null))
        return [{label,from:column.label,unknownTimeUnit:true}];
      const previous=convert(column,to),current=convert(target,to);
      return [{label,from:column.label,previous,current,delta:current-previous,beforeCount:column.count,count}];
    });
  }

  // Keep quoted delimiters, escaped quotes and embedded line breaks intact.
  function parse(name,source) {
    let rows=[], head;
    if (/\.json$/i.test(name)) {
      const data=JSON.parse(source);
      const input=Array.isArray(data)?data:[data];
      if(!input.length||input.length>100000||input.some(v=>!v||typeof v!=='object'||Array.isArray(v)))return;
      const list=input.map(v=>flatten(v));
      if(!list.length||!list.every(o=>o&&typeof o==='object'&&!Array.isArray(o)))return;
      head=Object.keys(list[0]);
      if(head.length>128||head.length*list.length>2000000||list.some(o=>Object.keys(o).length!==head.length||head.some(k=>!Object.hasOwn(o,k)||typeof o[k]==='object'&&o[k]!==null)))return;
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
          if(row.length>128||rows.length>100001||rows.length*row.length>2000000)return;
          if(c==='\n'){if(row.some(v=>v.trim()))rows.push(row);row=[];}
        } else field+=c;
      }
      if(quoted)return;
      head=rows.shift();
    }
    if(!head?.length||!rows.length||rows.length>100000||head.some(k=>!k.trim())||new Set(head).size!==head.length||rows.some(row=>row.length!==head.length))return;
    return {head,rows};
  }

  function tsvRow(row){
    return row.map(value=>/["\t\r\n]/.test(value)?'"'+value.replaceAll('"','""')+'"':value).join('\t');
  }

  function show(host,name,source,path,say,types) {
    let data;
    try{data=parse(name,source);}catch(_){return false;}
    if(!data)return false;
    const {head}=data,summary=summarize(data,types);
    const pageSize=Math.min(1000,Math.floor(24000/head.length));
    const rows=data.rows.slice(0,pageSize);
    const columns=head.map((_,i)=>i);
    const nums=columns.filter(i=>summary.some(stat=>stat.label===head[i]));
    const options=(cols,selected)=>cols.map(i=>`<option value="${i}" ${i===selected?'selected':''}>${esc(head[i])}</option>`).join('');
    const button=(act,text)=>`<button class="av-i-btn" data-result-action="${act}">${text}</button>`;
    host.className='av-results';
    const canPlot=rows.length>1 && nums.length;
    const y=nums.find(i=>i!==0)??nums[0];
    host.innerHTML=`<div class="av-row"><b>${data.rows.length} 行 · ${head.length} 列</b>${data.rows.length>rows.length?`<small>表格、图形和拟合预览前 ${rows.length} 行，均值对照与复制使用全部行。</small>`:''}${button('copy','复制表格')}
      ${nums.length?button('pin','设为对照'):''}</div><div data-compare></div>
      ${canPlot?`<div class="av-row"><select data-chart aria-label="图表类型"><option value="line">折线图</option><option value="bar">柱状图</option><option value="dots">散点图</option></select>
      <label>X <select data-x><option value="-1">行号</option>${options(columns,y===0?-1:0)}</select></label>
      <label>Y <select data-y>${options(nums,y)}</select></label>
      <label>拟合值 <select data-fit><option value="">无</option>${options(nums,-1)}</select></label>
      <label>联动图 <select data-link></select></label></div>
      <div class="av-chart-tools"><div class="av-legend"></div>
        <div class="av-zoom">
          <button type="button" data-step="-25" aria-label="缩小图表">−</button>
          <input type="range" min="100" max="400" step="25" value="100" aria-label="图表横向缩放" title="Alt + 滚轮定点缩放，放大后拖动平移" data-zoom>
          <button type="button" data-step="25" aria-label="放大图表">+</button>
          <button type="button" data-reset title="恢复完整横轴" aria-label="重置图表缩放">100%</button>
        </div>
      </div>
      <div class="av-chart-view">
        <div class="av-plot" tabindex="0" role="group" aria-label="图表，左右键逐行读数，回车锁定，Esc 取消锁定"></div>
        <div class="av-guide" hidden></div><div class="av-tip-layer"><output class="av-readout" hidden></output></div>
      </div>
      <div class="av-row"><span data-metrics></span>${button('export','导出 SVG')}</div>`:''}
      <div class="av-table" data-rows><table aria-label="${esc(name)}"><thead><tr>${head.map(k=>`<th scope="col" title="${esc(k)}">${esc(k)}</th>`).join('')}</tr></thead>
      <tbody>${rows.map((row,i)=>`<tr>${row.map((v,j)=>`<td tabindex="${i||j?-1:0}">${esc(v)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>
      <small>方向键移动，点击或按 Enter 复制原值。${canPlot?'选择拟合值列可与 Y 列逐行比较。点击图中数据锁定读数，Esc 解除。':''}</small>`;
    const get=s=>host.querySelector(s);
    function compare() {
      if(baseline?.path!==path)return;
      const box=get('[data-compare]');
      const lines=compareColumns(baseline.summary,summary).map(col=>
        `<tr><td tabindex="-1">${esc(col.from===col.label?col.label:col.from+' → '+col.label)}</td><td>${format(col.previous)}</td><td>${format(col.current)}</td><td>${format(col.delta)}</td></tr>`);
      box.innerHTML=`<p>对照 · ${esc(baseline.name)}（${baseline.at}） ${button('clear','清除')}</p>
        ${lines.length?`<div class="av-table"><table aria-label="模型对照"><thead><tr><th>同名列</th><th>对照均值</th><th>当前均值</th><th>差值</th></tr></thead><tbody>${lines.join('')}</tbody></table></div><small>排除空值，比较前请核对样本和单位。</small>`:'没有可比较的同名数值列。'}`;
      if(lines.length)box.querySelector('td').tabIndex=0;
    }
    const exportChart=canPlot&&bindChart();
    function bindChart() {
      const viewport=get('.av-plot'), frame=get('.av-chart-view'), legend=get('.av-legend');
      const guide=get('.av-guide'), tip=get('.av-readout'), zoom=get('[data-zoom]'), link=get('[data-link]');
      const table=get('[data-rows]'), body=table.querySelector('tbody'), metrics=get('[data-metrics]');
      const ink='var(--av-muted,#485568)', blue='var(--av-blue,#2055c8)', paper='var(--av-canvas,#fff)';
      const left=66, right=26, span=w=>w-left-right;
      let points=[],byRow,series,kind,axis,height,width,active,pinned,drag,marked,layoutWidth;
      const px=(d,w=width)=>left+d.t*span(w);
      const clip=(v,a,b)=>Math.min(b,Math.max(a,v));
      function scale(values,top,bottom) {
        if(!values.length)return;
        if(kind==='bar')values.push(0);
        const low=Math.min(...values),high=Math.max(...values);
        if(!Number.isFinite(high-low))return;
        const py=v=>low===high?(top+bottom)/2:bottom-(bottom-top)*((v-low)/(high-low));
        return {py,ticks:[...new Set([low,low+(high-low)/2,high])]};
      }
      // Only the data span grows. Labels, point sizes and the two vertical scales stay fixed.
      function drawing(w,print=false) {
        const linked=series.find(s=>s.key==='link'), offset=print?32:0;
        const total=height+offset+(print?24:0), label=s=>esc(s.name.slice(0,24));
        const keys=series.filter(s=>s.visible&&s!==linked);
        const header=print?keys.map((s,i)=>`<text x="${left+280*i}" y="19" fill="${s.color}">${s.key==='fit'?'○':'●'} ${label(s)}</text>`).join(''):'';
        let grid='',ticks='',last=-Infinity;
        for(const s of [series[0],linked].filter(Boolean)){
          for(const v of s.scale.ticks){
            const y=s.scale.py(v),value=format(v);
            grid+=`<path d="M${left-12} ${y}H${w-12}" stroke="var(--av-border,#e1e8f2)"/>`;
            ticks+=`<text x="${left-18}" y="${y+4}" text-anchor="end">${value.length>7?v.toExponential(1):value}</text>`;
          }
        }
        const xticks=[...points].sort((a,b)=>a.t-b.t).map(d=>{
          const x=px(d,w),text=String(d.x);
          if(x-last<Math.max(55,Math.min(112,text.length*10)))return '';
          last=x;
          const anchor=x>w-62?'end':x<100?'start':'middle';
          return `<text x="${x}" y="${height-9}" text-anchor="${anchor}">${esc(text.length>10?text.slice(0,9)+'…':text)}</text>`;
        }).join('');
        const lines=series.map(s=>{
          if(print&&!s.visible)return '';
          const {key,color,scale:{py}}=s, fitted=key==='fit';
          const count=s===linked?1:print?keys.length:series.length-Number(!!linked);
          const bw=Math.min(28,span(w)*.8/rows.length)/count;
          // Batch dense marks without sampling. A missing source row starts a new subpath.
          const dense=points.length>120;
          let path='',marks='',lastRow=-2;
          for(const d of points){
            if(d[key]==null)continue;
            const cx=px(d,w),cy=py(d[key]);
            if(kind==='bar'){
              marks+=`M${cx+(count===1?-.5:fitted?0:-1)*bw} ${cy}h${bw}V${py(0)}h${-bw}Z`;
              continue;
            }
            if(kind==='line')path+=(d.i===lastRow+1?'L':'M')+cx+' '+cy;
            lastRow=d.i;
            marks+=dense?`M${cx} ${cy}h.01`:`<circle cx="${cx}" cy="${cy}" r="3" fill="${fitted?paper:color}" stroke="${color}" stroke-width="1.4"/>`;
          }
          const line=path?`<path d="${path}" stroke="${color}" fill="none" stroke-width="1.7" stroke-linejoin="round" ${fitted?'stroke-dasharray="5 4"':''}/>`:'';
          if(kind==='bar')marks=`<path d="${marks}" fill="${color}"/>`;
          else if(dense)marks=`<path d="${marks}" fill="none" stroke="${color}" stroke-width="3.5" stroke-linecap="round"/>`;
          return `<g data-series="${key}" opacity="${s.visible?1:0}">${line}${marks}</g>`;
        }).join('');
        return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${total}" width="${w}" height="${total}" font-family="sans-serif" font-size="12" fill="${ink}" role="img" aria-label="${esc(axis+' · '+series.map(s=>s.name).join('、'))}">
          <rect width="${w}" height="${total}" fill="${paper}"/>${header}
          ${print?`<text x="${w/2}" y="${total-10}" text-anchor="middle">${esc(axis)}</text>`:''}
          <g transform="translate(0 ${offset})">${grid}${xticks}${lines}
          <g data-axis=""><rect width="${left-12}" height="${height}" fill="${paper}"/>${ticks}
          ${linked?`<text x="${left-12}" y="173" font-weight="600">${label(linked)}</text>`:''}</g></g></svg>`;
      }
      function plot(event) {
        const x=+get('[data-x]').value,y=+get('[data-y]').value,fit=get('[data-fit]').value;
        const multiple=fit!==''&&+fit!==y;
        const other=nums.filter(j=>j!==x&&j!==y&&(!multiple||j!==+fit));
        const previous=link.value;
        link.innerHTML='<option value="">无</option>'+options(other,-1)+(multiple?'<option value="error">拟合值 − Y</option>':'');
        link.value=Array.from(link.options).some(o=>o.value===previous)?previous:'';
        link.parentElement.hidden=link.options.length===1;
        const extra=link.value;
        kind=get('[data-chart]').value;
        axis=x<0?'行号':head[x];
        clear();
        points=rows.flatMap((r,i)=>{
          if(!numeric(r[y])||x>=0&&!r[x].trim()||multiple&&!numeric(r[fit]))return [];
          const value=extra==='error'?+r[fit]-r[y]:extra&&numeric(r[extra])?r[extra]:null;
          return [{i,x:x<0?i+1:r[x],y:r[y],fit:multiple?r[fit]:null,link:value}];
        });
        const linear=kind!=='bar'&&points.every(d=>numeric(d.x));
        const xs=points.map(d=>linear?+d.x:d.i),a=Math.min(...xs),b=Math.max(...xs);
        const values=points.flatMap(d=>multiple?[+d.y,+d.fit]:[+d.y]);
        const second=extra&&scale(points.filter(d=>d.link!=null).map(d=>+d.link),191,282);
        if(extra&&!second&&points.length){
          link.value='';
          say('联动列没有可绘制的配对值，请选择其他列。','warning');
          return plot(event);
        }
        const main=scale(values,15,extra?136:190);
        const error=!points.length?'所选列没有可配对的数值。':kind==='dots'&&!linear?'散点图需要数值 X 轴，请选择数值列或行号。'
          :!main||!Number.isFinite(b-a)?'数据范围超出绘图精度。':'';
        get('[data-result-action=export]').disabled=!!error;
        get('.av-chart-tools').hidden=!!error;
        viewport.tabIndex=error?-1:0;
        if(error){points=[];viewport.textContent=error;metrics.textContent='';return;}
        points.forEach((d,i)=>d.t=a===b ? .5 : (xs[i]-a)/(b-a));
        byRow=new Map(points.map(d=>[d.i,d]));
        series=[{key:'y',name:head[y],scale:main,color:blue,visible:true}];
        if(multiple)series.push({key:'fit',name:head[fit],scale:main,color:ink,visible:true});
        if(extra)series.push({key:'link',name:extra==='error'?'拟合值 − Y':head[extra],scale:second,color:blue,visible:true});
        height=extra?312:220;
        legend.innerHTML=series.filter(s=>s.key!=='link').map(s=>multiple
          ?`<button type="button" data-key="${s.key}" aria-pressed="true">${esc(s.name)}</button>`:`<span>${esc(s.name)}</span>`).join('');
        metrics.textContent=`有效行 ${points.length} / ${rows.length} · ${linear?'数值横轴':'按原行顺序'}`;
        if(multiple){
          const errors=points.map(d=>d.fit-d.y);
          const mae=errors.reduce((sum,v)=>sum+Math.abs(v)/errors.length,0);
          metrics.textContent+=` · 平均绝对误差 ${format(mae)} · 均方根误差 ${format(Math.hypot(...errors)/Math.sqrt(errors.length))}`;
        }
        if(!event||event.target.matches('[data-x],[data-chart]'))zoom.value='100';
        redraw();
        if(event?.target===link&&extra)frame.scrollIntoView({block:'nearest'});
        if(event)root.AverisMotion.enter(viewport.firstChild,'translateY(3px)',155);
      }
      function clear(){
        active=pinned=null;
        marked?.classList.remove('av-traced');
        guide.hidden=tip.hidden=true;
        tip.textContent='';
      }
      function trace(d,lock=false,reveal=false) {
        if(!d){clear();return;}
        if(reveal){
          const x=px(d)-viewport.scrollLeft;
          if(x<left-6||x>layoutWidth-right+6)viewport.scrollLeft=px(d)-layoutWidth/2;
        }
        const x=px(d)-viewport.scrollLeft;
        if(x<left-8||x>layoutWidth-10){clear();return;}
        const entering=tip.hidden;
        active=d;pinned=lock?d:null;
        marked?.classList.remove('av-traced');
        marked=body.rows[d.i];marked.classList.add('av-traced');
        if(lock){
          const row=marked.getBoundingClientRect(),box=table.getBoundingClientRect();
          if(row.top<box.top+table.querySelector('thead').offsetHeight||row.bottom>box.bottom)
            table.scrollTop+=row.top-box.top-Math.min(table.clientHeight/2,72);
        }
        const visible=series.filter(s=>s.visible);
        const y=s=>s.scale.py(d[s.key]);
        guide.hidden=tip.hidden=false;
        guide.style.left=x+'px';
        guide.innerHTML=visible.filter(s=>d[s.key]!=null).map(s=>{
          const pair=kind==='bar'&&s.key!=='link'&&series[1]?.key==='fit';
          const offset=pair?Math.min(28,span(width)*.8/rows.length)*(s.key==='fit'?1:-1)/4:0;
          return `<i data-key="${s.key}" style="top:${y(s)}px;left:${offset}px"></i>`;
        }).join('');
        tip.innerHTML=`<b>${esc(axis)} · ${esc(d.x)}</b><small>${lock?'已锁定 · ':''}第 ${d.i+1} 行</small>`+visible.map(s=>
          `<span>${esc(s.name)}</span><strong>${esc(s.key==='link'&&link.value==='error'?format(d.link):d[s.key]??'—')}</strong>`).join('');
        tip.style.marginLeft=clip(x+(x>layoutWidth/2?-tip.offsetWidth-14:14),4,layoutWidth-tip.offsetWidth-4)+'px';
        if(entering)root.AverisMotion.enter(tip,'translateY(3px)',120);
      }
      function scroll(){
        if(!points.length)return;
        viewport.querySelector('[data-axis]').setAttribute('transform',`translate(${viewport.scrollLeft} 0)`);
        if(active)trace(active,!!pinned);
      }
      function redraw(anchor){
        const w=viewport.clientWidth;
        if(!points.length||w<=left+right)return;
        const center=anchor??(active?px(active)-viewport.scrollLeft:(layoutWidth||w)/2);
        const t=width?(center+viewport.scrollLeft-left)/span(width):0;
        layoutWidth=w;
        width=Math.round(w*zoom.value/100);
        viewport.innerHTML=drawing(width);
        viewport.firstChild.style.width=zoom.value+'%';
        viewport.scrollLeft=t*span(width)+left-center;
        get('[data-reset]').textContent=zoom.value+'%';
        get('[data-reset]').disabled=+zoom.value===100;
        get('[data-step="-25"]').disabled=+zoom.value===100;
        get('[data-step="25"]').disabled=+zoom.value===400;
        zoom.setAttribute('aria-valuetext',zoom.value+'%');
        viewport.classList.toggle('zoomed',+zoom.value>100);
        scroll();
      }
      function resize(value,x){
        const before=zoom.value;zoom.value=value;
        if(zoom.value!==before)redraw(x);
      }
      for(const control of host.querySelectorAll('select'))control.onchange=plot;
      zoom.oninput=()=>redraw();
      for(const button of host.querySelectorAll('[data-step]'))button.onclick=()=>resize(+zoom.value+Number(button.dataset.step));
      get('[data-reset]').onclick=()=>resize(100);
      viewport.onwheel=e=>{
        if(!e.altKey||e.ctrlKey||!points.length||!e.deltaY)return;
        e.preventDefault();
        resize(+zoom.value-Math.sign(e.deltaY)*25,e.clientX-viewport.getBoundingClientRect().left);
      };
      viewport.onscroll=scroll;
      root.AverisControls.legend(legend,(key,visible)=>{
        const s=series.find(s=>s.key===key);
        s.visible=visible;
        viewport.querySelector(`[data-series="${key}"]`).setAttribute('opacity',Number(visible));
        if(active)trace(active,!!pinned);
      });
      function nearest(e) {
        const box=viewport.getBoundingClientRect(),x=e.clientX-box.left,y=e.clientY-box.top;
        if(x<left-18||x>layoutWidth-8||y>height-18)return;
        const lower=height===312&&y>155;
        const targets=series.filter(s=>s.visible&&(s.key==='link')===lower);
        let best,distance=Infinity;
        for(const d of points){
          const dx=Math.abs(px(d)-viewport.scrollLeft-x);
          if(dx>Math.max(24,span(width)/points.length*.52))continue;
          for(const s of targets){
            if(d[s.key]==null)continue;
            const dy=Math.abs(s.scale.py(d[s.key])-y);
            const score=kind==='dots'?Math.hypot(dx,dy):dx+dy/1000;
            if(score<distance&&(kind!=='dots'||score<22)){distance=score;best=d;}
          }
        }
        return best;
      }
      viewport.onpointerdown=e=>{
        if(!points.length||e.button!==0||!e.isPrimary)return;
        viewport.setPointerCapture(e.pointerId);
        drag={id:e.pointerId,start:e.clientX,left:viewport.scrollLeft};
      };
      viewport.onpointermove=e=>{
        if(!points.length)return;
        if(drag){
          const dx=drag.start-e.clientX;
          if(e.pointerId===drag.id&&(drag.moved||Math.abs(dx)>4)){
            drag.moved=true;clear();viewport.scrollLeft=drag.left+dx;
          }
        }else if(!pinned&&e.pointerType!=='touch'){
          const d=nearest(e);
          if(d!==active)trace(d);
        }
      };
      viewport.onpointerup=e=>{
        if(drag?.id!==e.pointerId)return;
        if(!drag.moved){const d=nearest(e);trace(pinned===d?null:d,true);}
        drag=null;
      };
      viewport.onpointercancel=viewport.onlostpointercapture=()=>{if(drag){drag=null;clear();}};
      viewport.onpointerleave=()=>{if(!pinned)clear();};
      viewport.onblur=()=>{if(!pinned)clear();};
      viewport.onkeydown=e=>{
        if(!points.length||e.altKey||e.ctrlKey||e.metaKey)return;
        const i=points.indexOf(active);
        const index={ArrowLeft:i-1,ArrowRight:i+1,Home:0,End:points.length-1}[e.key];
        if(index!==undefined)trace(points[clip(index,0,points.length-1)],!!pinned,true);
        else if(e.key==='Enter'||e.key===' ')trace(pinned?null:active||points[0],true,true);
        else if(e.key==='+'||e.key==='=')resize(+zoom.value+25);
        else if(e.key==='-')resize(+zoom.value-25);
        else if(e.key==='0')resize(100);
        else return;
        e.preventDefault();
      };
      host.addEventListener('keydown',e=>{
        if(e.key==='Escape'&&active){e.preventDefault();clear();}
      });
      function fromTable(e){
        const row=e.target.closest('tbody tr');
        if(points.length&&!pinned)trace(row&&byRow.get(row.sectionRowIndex),false,e.type==='focusin');
      }
      table.onpointerover=fromTable;
      table.addEventListener('focusin',fromTable);
      table.onpointerleave=()=>{if(!pinned)clear();};
      table.addEventListener('focusout',table.onpointerleave);
      plot();
      new ResizeObserver(()=>{if(viewport.clientWidth!==layoutWidth)redraw();}).observe(frame);
      return ()=>{
        const box=document.createElement('div');
        box.innerHTML=drawing(650,true);
        return box.firstChild;
      };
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
      if(action==='pin'){baseline={summary,path,name,at:new Date().toLocaleTimeString()};compare();say('已保留此表，打开另一份数据即可比较同名列。');}
      if(action==='clear'){baseline=null;get('[data-compare]').replaceChildren();}
      if(action==='copy'||e.target.matches('td')) {
        try {await navigator.clipboard.writeText(action==='copy'?[head,...data.rows].map(tsvRow).join('\n'):e.target.textContent);say('已复制。','success');}
        catch(_){say('剪贴板不可用，请选择内容后手动复制。','warning');}
      }
      if(action==='export'){
        const svg=exportChart();svg.setAttribute('width','1300');svg.setAttribute('height',svg.viewBox.baseVal.height*2);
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
  if(typeof window==='undefined')module.exports={parse,summarize,compareColumns};
  else root.AverisResults={show,compareColumns};
})(typeof window==='undefined'?null:window);
