/* SPDX-License-Identifier: AGPL-3.0-only */
(() => {
  'use strict';
  const esc=s=>String(s??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
  const button=(id,name)=>`<button type="button" class="av-ghost" id="${id}">${name}</button>`;
  const field=(id,title,value='',placeholder='')=>`<label>${title}<input id="${id}" value="${esc(value)}" placeholder="${esc(placeholder)}" autocomplete="off"></label>`;
  const invalid=(message,field)=>{throw Object.assign(Error(message),{field});};
  const keyOK=s=>/^[\p{L}\p{N}_:./+-]+$/u.test(s);
  // Keep the original offsets for jumping and changing one definition.
  function visible(text){
    return text.replace(/(?<!\\)%[^\n]*|\\begin\{(verbatim\*?|lstlisting|minted|comment)\}[\s\S]*?\\end\{\1\}/g,m=>m.replace(/[^\n]/g,' '));
  }
  function index(docs){
    const labels=[],books=[],uses=[],libraries=[];
    for(const [rel,text] of docs){
      const src=visible(text);
      const at=m=>({rel,start:m.index,line:src.slice(0,m.index).split('\n').length-1});
      for(const m of src.matchAll(/\\label\{([^{}]+)\}/g)){
        const prev=src.slice(0,m.index);
        const heading=[...prev.matchAll(/\\(caption|(?:sub)*section|chapter)\*?(?:\[[^\]]*\])?\{([^{}\n]+)\}|\\begin\{(figure|table|equation|align)\*?\}/g)];
        const last=heading.at(-1),env=heading.findLast(h=>h[3])?.[3];
        const type=last?.[1]==='caption'?(env==='table'?'表':'图'):last?.[1]?'章节':
          ({figure:'图',table:'表',equation:'公式',align:'公式'})[env]||'标签';
        labels.push({...at(m),key:m[1],type,title:last?.[2]||src.slice(m.index+m[0].length).trim().split('\n')[0]});
      }
      for(const m of src.matchAll(/\\bibitem(?:\[[^\]\n]*\])?\{([^{}]+)\}([^\n]*)/g)){
        const end=m.index+m[0].length;
        const simple=/^\\bibitem\{/.test(m[0])&&/^\s*\\(?:bibitem|end\{thebibliography\})/.test(src.slice(end))&&text.slice(m.index,end)===m[0];
        books.push({...at(m),key:m[1],title:m[2].trim(),end,simple});
      }
      for(const m of src.matchAll(/\\(cite|(?:page|eq|auto)?ref)\*?(?:\[[^\]]*\])?\{([^{}]*)\}/g)){
        for(const key of m[2].split(','))uses.push({...at(m),key:key.trim(),cite:m[1]==='cite'});
      }
      for(const m of src.matchAll(/\\(?:bibliography|addbibresource)(?:\[[^\]]*\])?\{([^{}]+)\}/g))libraries.push(...m[1].split(','));
    }
    return {labels,books,uses,libraries};
  }
  function open(kind,ctx){
    const dialog=document.querySelector('#edObject'),get=s=>dialog.querySelector(s);
    const form=get('form'),fields=get('#edFields'),ok=get('#edConfirm'),warning=get('#edWarning'),details=get('#edSource');
    const {anchor,rel,main,docs}=ctx,{text,start,end}=anchor,src=visible(text),catalog=index(docs);
    const begin=src.indexOf('\\begin{document}'),body=begin<0?0:begin+16,stop=src.indexOf('\\end{document}');
    const pos=Math.max(body,Math.min(end,stop<0?text.length:stop));
    let build,prepare,keep,busy=false,finished=false;
    dialog.dataset.kind=kind;
    details.open=false;warning.hidden=true;ok.disabled=false;ok.hidden=false;
    function warn(error){
      warning.textContent=error.message;warning.hidden=false;
      if(error.field){error.field.setAttribute('aria-invalid','true');error.field.focus();}
    }
    function redraw(){
      warning.hidden=true;
      get('[aria-invalid]')?.removeAttribute('aria-invalid');
      if(details.open){
        try{get('pre').textContent=build().map(v=>v[2]).join('\n');}
        catch(e){get('pre').textContent=e.message;}
      }
    }
    function screen(title,content,action){
      get('h2').textContent=title;
      fields.innerHTML=content;ok.disabled=false;details.open=false;warning.hidden=true;
      ok.textContent=action;
      if(dialog.open)window.AverisMotion?.enter(fields,'translateY(4px)',155);
    }
    function remove(message,apply){
      if(!message)return apply();
      const trigger=document.activeElement,footer=get('footer');
      fields.inert=footer.hidden=true;
      warning.innerHTML='<span>'+esc(message)+'</span>'+button('edKeep','保留')+button('edRemove','确认删除');
      warning.hidden=false;
      keep=()=>{
        keep=null;fields.inert=footer.hidden=false;warning.hidden=true;warning.replaceChildren();
        trigger.focus();
      };
      get('#edKeep').onclick=keep;
      get('#edRemove').onclick=()=>{keep();apply();};
      get('#edKeep').focus();
      window.AverisMotion?.enter(warning,'translateY(3px)',135);
    }
    function close(){
      if(keep)return keep();
      if(!busy)dialog.close();
    }
    function jump(item){
      finished=true;dialog.close();ctx.restore();ctx.jump(item.rel,item.line);
    }
    form.oninput=redraw;
    details.ontoggle=()=>{if(details.open)redraw();};
    dialog.oncancel=e=>{if(busy||keep)e.preventDefault();if(keep)keep();};
    dialog.onkeydown=e=>{
      if(e.key==='Escape')e.stopPropagation();
      if(!e.isComposing&&e.key==='Enter'&&(e.ctrlKey||e.metaKey)){
        e.preventDefault();if(!ok.disabled&&!ok.hidden)form.requestSubmit();
      }
    };
    for(const b of dialog.querySelectorAll('[data-cancel]'))b.onclick=close;
    dialog.onclose=()=>{if(!finished)ctx.restore();fields.replaceChildren();get('pre').textContent='';};
    form.onsubmit=async e=>{
      e.preventDefault();
      if(busy||keep||ok.hidden||ok.disabled)return;
      try{
        let edits=build();
        if(prepare){
          busy=ok.disabled=true;ok.classList.add('av-loading');fields.inert=true;
          await prepare();edits=build();
        }
        let value=text,caret=edits[0][0]+edits[0][2].length;
        for(const [i,j,code] of [...edits].sort((a,b)=>b[0]-a[0])){
          if(i<edits[0][0])caret+=code.length-j+i;
          value=value.slice(0,i)+code+value.slice(j);
        }
        ctx.apply(value,caret);finished=true;dialog.close();document.querySelector('#editorText').focus({preventScroll:true});
      }catch(err){warn(err);}
      finally{busy=false;ok.disabled=false;fields.inert=false;ok.classList.remove('av-loading');}
    };
    function checkKey(input,items,except){
      const key=input.value.trim();
      if(!keyOK(key))invalid('请填写键名，可用文字、数字、冒号、短横线和下划线。',input);
      if(items.some(item=>item.key===key&&item!==except))invalid('“'+key+'”已存在，请换一个键名。',input);
      return key;
    }
    function suggest(prefix){
      let n=1;
      while(catalog.labels.some(item=>item.key===prefix+n))n++;
      return prefix+n;
    }
    function relative(path){
      const dir=main.split('/').slice(0,-1),parts=path.split('/');
      while(dir.length&&dir[0]===parts[0]){dir.shift();parts.shift();}
      return '../'.repeat(dir.length)+parts.join('/');
    }
    function float(image){
      const name=image?'图片':'表格',pkg=image?'graphicx':'booktabs',env=image?'figure':'table';
      const block=[...src.matchAll(/\\begin\{(figure\*?|table\*?)\}[\s\S]*?\\end\{\1\}/g)]
        .find(m=>m.index<=end&&end<m.index+m[0].length);
      const original=block&&text.slice(block.index,block.index+block[0].length);
      const parts=image
        ?original?.match(/^\\begin\{figure\}(\[[a-z!]+\])?\s*\\centering\s*\\includegraphics\[width=(0?\.\d{1,2}|1)\\(textwidth|linewidth)\]\{([^{}\n]+)\}\s*\\caption\{([^\n]*)\}\s*(?:\\label\{([^{}]+)\}\s*)?\\end\{figure\}$/i)
        :original?.match(/^\\begin\{table\}(\[[a-z!]+\])?\s*\\centering\s*\\caption\{([^\n]*)\}\s*(?:\\label\{([^{}]+)\}\s*)?\\begin\{tabular\}\{([lcr]+)\}\s*\\toprule\s*([\s\S]*?)\\bottomrule\s*\\end\{tabular\}\s*\\end\{table\}$/);
      const cells=!image&&parts?readRows(parts[5],parts[4].length):null;
      if(block&&(!parts||!image&&!cells||original!==block[0]||/\\(?:label|end|begin)\{/.test(parts[image?5:2]))||!block&&/\\begin\{(?:table\*?|figure\*?|tabular\*?)\}/.test(src.slice(0,end).split(/\\end\{(?:table|figure)\*?\}/).pop())){
        screen('保留现有排版','<p>光标位于自定义表格或图片中。请直接修改源码，或将光标移到环境外再插入。</p>','');
        ok.hidden=details.hidden=true;return;
      }
      const title=unescapeText(parts?.[image?5:2]||''),key=parts?.[image?6:3];
      const current=key&&catalog.labels.find(x=>x.rel===rel&&x.key===key&&x.start>=block.index&&x.start<block.index+original.length);
      const preamble=visible(docs.get(main)||'').split('\\begin{document}')[0];
      const needs=![...preamble.matchAll(/\\(?:usepackage|RequirePackage)(?:\[[^\]]*\])?\{([^{}]+)\}/g)].some(m=>m[1].split(',').some(x=>x.trim()===pkg));
      const add=needs&&rel===main&&begin>=0;
      screen((block?'编辑':'插入')+(image?name:'三线表'),`
        <div id="edMedium"></div>
        <div class="ed-pair">${field('edCaption',image?'图注':'表题',title,'简要说明内容')}
          ${field('edLabel','标签',key||suggest(image?'fig:':'tab:'))}</div>
        ${add?`<label class="ed-with"><input type="checkbox" id="edPackage" checked>同时在导言区引入 ${pkg} 宏包</label>`:
          needs?`<small>请确认主文件已引入 ${pkg} 宏包。</small>`:''}`,block?'更新'+name:'插入'+name);
      const medium=get('#edMedium');
      const content=image?figure(medium,parts):table(medium,cells,parts?.[4]);
      if(!block&&pos!==end){
        const help=document.createElement('small');
        help.textContent='光标在正文外，将插入到正文'+(pos===body?'开头。':'末尾。');
        fields.prepend(help);
      }
      if(key&&catalog.uses.some(u=>!u.cite&&u.key===key)){
        get('#edLabel').readOnly=true;get('#edLabel').title='正文正在引用此标签，已保留原键名';
      }
      build=()=>{
        const label=checkKey(get('#edLabel'),catalog.labels,current);
        const caption=plain(get('#edCaption').value.trim());
        const heading='\\caption{'+caption+'}\n\\label{'+label+'}';
        const lines=content();
        const code=['\\begin{'+env+'}'+(parts?parts[1]||'':'[htbp]'),'\\centering',image?lines:heading,image?heading:lines,'\\end{'+env+'}'].join('\n');
        const edits=[block?[block.index,block.index+original.length,code]:[pos,pos,'\n'+code+'\n']];
        if(get('#edPackage')?.checked)edits.push([begin,begin,'\\usepackage{'+pkg+'}\n']);
        return edits;
      };
    }
    function figure(host,parts){
      const files=ctx.files.filter(n=>/\.(png|jpe?g)$/i.test(n.rel));
      host.innerHTML=`<div id="edPhoto">
        <div id="edFrame" tabindex="0" role="button" aria-label="选择或拖入本地图片"></div>
        <div class="ed-photo-options">
          <label>项目图片<select id="edPickImage"><option value="">选择图片…</option>
            ${files.map((n,i)=>`<option value="${i}">${esc(n.rel)}</option>`).join('')}</select></label>
          <input type="file" hidden id="edUpload" accept=".png,.jpg,.jpeg">
          ${button('edBrowse','选择本地图片')}
          <label>占正文宽度 <output id="edPercent"></output><input type="range" min="1" max="100" id="edWidth"></label>
        </div></div>
        ${field('edPath','相对主文件的路径',parts?.[4],'例如 figures/flow.png')}
        <small id="edPhotoNote"></small>`;
      const frame=get('#edFrame'),width=get('#edWidth'),path=get('#edPath'),picker=get('#edPickImage'),note=get('#edPhotoNote');
      const action=ok.textContent;
      let local,seq=0;
      width.value=parts?Math.round(+parts[2]*100):80;
      width.oninput=()=>{
        frame.style.setProperty('--width',width.value+'%');get('#edPercent').textContent=width.value+'%';
      };
      width.oninput();
      function reset(){
        seq++;local=null;note.textContent='支持 PNG 和 JPEG，可直接拖入图片。';
        frame.innerHTML='<span>拖入或选择图片</span>';ok.textContent=action;path.readOnly=false;picker.value='';
      }
      async function preview(node,file){
        const id=seq;
        frame.textContent='读取图片…';
        try{
          const maxBytes=8*1024*1024;
          if(file&&file.size>maxBytes)throw Error('图片超过 8 MB 预览上限。');
          const data=file?await new Promise((resolve,reject)=>{
            const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(reader.error);reader.readAsDataURL(file);
          }):(await ctx.read(node.path,{maxBytes})).dataUrl;
          if(!/^data:image\/(?:png|jpeg);base64,/i.test(data)||data.length>maxBytes*1.4)throw Error('无法预览图片，请核对文件。');
          const img=new Image();img.alt='图片预览';img.src=data;await img.decode();
          if(id!==seq||!host.isConnected)return;
          frame.replaceChildren(img);get('#edSize').textContent=img.naturalWidth+' × '+img.naturalHeight+' px';
          window.AverisMotion?.enter(img,'translateY(3px)',145);
        }catch(e){
          if(id!==seq||!host.isConnected)return;
          frame.textContent='无法预览';get('#edSize').textContent=e.message;
          if(file){local=null;path.value='';path.readOnly=false;ok.textContent=action;}
        }
      }
      function select(node,file){
        reset();path.value='';
        if(!node&&!file)return;
        if(file&&!/\.(png|jpe?g)$/i.test(file.name))return warn(Error('请选择 PNG 或 JPEG 图片。'));
        if(file&&ctx.attach&&files.some(f=>f.rel.toLowerCase()===('数据/'+file.name).toLowerCase()))return warn(Error('项目中已有同名图片，请从列表选择或先重命名。'));
        local=file;
        if(node)picker.value=files.indexOf(node);
        path.value=node?relative(node.rel):ctx.attach?relative('数据/'+file.name):file.name;
        path.readOnly=!!(file&&ctx.attach);
        if(path.readOnly)ok.textContent='添加并'+action;
        note.innerHTML='<span id="edSize"></span>　'+(!file?'项目已有图片，不复制文件。':ctx.attach?'确认后添加到项目数据目录。':'仅预览，保存的是相对路径。请将图片放到对应位置。');
        preview(node,file);redraw();
      }
      reset();
      picker.onchange=()=>select(files[picker.value]);
      path.oninput=()=>{if(!local)reset();};
      get('#edBrowse').onclick=frame.onclick=()=>get('#edUpload').click();
      frame.onkeydown=e=>{if(['Enter',' '].includes(e.key)){e.preventDefault();frame.click();}};
      get('#edUpload').onchange=e=>{const f=e.target.files[0];if(f)select(null,f);e.target.value='';};
      frame.ondragover=e=>{e.preventDefault();e.stopPropagation();frame.classList.add('over');};
      frame.ondragleave=()=>frame.classList.remove('over');
      frame.ondrop=e=>{e.preventDefault();e.stopPropagation();frame.classList.remove('over');select(null,e.dataTransfer.files[0]);};
      const initial=files.find(n=>relative(n.rel)===path.value);
      if(initial)select(initial);
      prepare=async()=>{
        if(local&&ctx.attach){path.value=relative(await ctx.attach(local));local=null;}
      };
      return ()=>{
        const value=path.value.trim().replace(/\\/g,'/');
        if(!value||/^(?:\/|\w+:)|[{}%#\r\n]/.test(value))invalid('请使用相对路径，避开花括号、% 和 #。',path);
        if(local&&!frame.querySelector('img'))invalid('请等待图片完成预览。',frame);
        return '\\includegraphics[width='+(+width.value/100)+'\\'+(parts?.[3]||'linewidth')+']{'+value+'}';
      };
    }
    function table(host,existing,format){
      const rows=existing||[[],[],[]],align=(format||'lcc').split('');
      let r=0,c=0;
      host.innerHTML=`<div class="ed-table-tools">
        ${button('edMoreRow','＋ 行')}${button('edMoreCol','＋ 列')}
        <select id="edColumn" aria-label="当前列对齐方式"><option value="l">左对齐</option><option value="c">居中</option><option value="r">右对齐</option></select>
        <span id="edDimensions"></span>${button('edLessRow','删除行')}${button('edLessCol','删除列')}</div>
        <div id="edGrid"></div><small>首行为表头。可从电子表格粘贴多行多列，Enter 向下移动。</small>`;
      const grid=get('#edGrid'),column=get('#edColumn');
      function cell(i,j){return grid.querySelector('input[data-r="'+i+'"][data-c="'+j+'"]');}
      function select(i,j){
        r=i;c=j;column.value=align[c];
        get('#edLessRow').disabled=r===0||rows.length===2;
        get('#edLessCol').disabled=align.length===1;
        get('#edDimensions').textContent=rows.length+' 行 × '+align.length+' 列';
      }
      function draw(focus=true){
        grid.innerHTML='<table style="min-width:'+(50+align.length*88)+'px"><tbody>'+rows.map((row,i)=>'<tr><th scope="row">'+(i||'表头')+'</th>'+align.map((a,j)=>
          `<td><input data-r="${i}" data-c="${j}" aria-label="第 ${i+1} 行第 ${j+1} 列" style="text-align:${({l:'left',c:'center',r:'right'})[a]}" value="${esc(row[j])}"></td>`).join('')+'</tr>').join('')+'</tbody></table>';
        select(Math.min(r,rows.length-1),Math.min(c,align.length-1));
        if(focus){cell(r,c).focus();redraw();}
      }
      function fit(n,m){
        while(rows.length<n)rows.push([]);
        while(align.length<m)align.push('c');
      }
      grid.addEventListener('focusin',e=>select(+e.target.dataset.r,+e.target.dataset.c));
      grid.oninput=e=>{rows[+e.target.dataset.r][+e.target.dataset.c]=e.target.value;};
      grid.onkeydown=e=>{
        if(e.isComposing||e.ctrlKey||e.metaKey||e.key!=='Enter')return;
        e.preventDefault();
        const next=r+(e.shiftKey?-1:1);
        if(next===rows.length){fit(next+1,align.length);draw(false);}
        cell(next,c)?.focus();
      };
      grid.onpaste=e=>{
        const text=e.clipboardData.getData('text/plain').replace(/\r\n?/g,'\n').replace(/\n$/,'');
        if(!/[\n\t]/.test(text))return;
        e.preventDefault();
        const data=text.split('\n').map(s=>s.split('\t'));
        const m=data.reduce((size,row)=>Math.max(size,row.length),0);
        const fresh=!r&&!c&&!existing&&!rows.some(row=>row.some(Boolean));
        const count=fresh?Math.max(2,data.length)*m:Math.max(rows.length,r+data.length)*Math.max(align.length,c+m);
        if(count>2000)return warn(Error('粘贴范围超过 2,000 个单元格，请先选取论文需要的部分。'));
        if(fresh){rows.splice(Math.max(2,data.length));align.splice(m);}
        fit(r+data.length,c+m);
        data.forEach((row,i)=>row.forEach((v,j)=>rows[r+i][c+j]=v));
        draw();window.AverisMotion?.enter(grid,'translateY(3px)',140);
      };
      column.onchange=()=>{align[c]=column.value;draw();};
      get('#edMoreRow').onclick=()=>{rows.splice(++r,0,[]);draw();};
      get('#edMoreCol').onclick=()=>{
        align.splice(++c,0,'c');
        rows.forEach(row=>row.splice(c,0,''));draw();
      };
      get('#edLessRow').onclick=()=>remove(rows[r].some(Boolean)&&'删除第 '+r+' 行及其内容？',()=>{
        rows.splice(r,1);draw();
      });
      get('#edLessCol').onclick=()=>remove(rows.some(row=>row[c])&&'删除第 '+(c+1)+' 列及其内容？',()=>{
        align.splice(c,1);rows.forEach(row=>row.splice(c,1));draw();
      });
      draw(false);
      return ()=>{
        const lines=rows.map((row,i)=>align.map((_,j)=>{
          const value=row[j]||'';
          if(!i&&!value.trim())invalid('请补全表头，或删除不需要的列。',cell(i,j));
          if(/\\\\|\\(?:begin|end|multicolumn)\b/.test(value))invalid('复杂排版请直接在源码中编辑。',cell(i,j));
          return plain(value);
        }).join(' & ')+' \\\\');
        return ['\\begin{tabular}{'+align.join('')+'}','\\toprule',lines.shift(),'\\midrule',...lines,'\\bottomrule','\\end{tabular}'].join('\n');
      };
    }
    function references(cite){
      const {labels,books,uses,libraries}=catalog,list=cite?books:labels;
      const match=[...src.matchAll(/\\(cite|ref|pageref|eqref)\{([^{}\n]*)\}/g)].find(m=>
        (m[1]==='cite')===cite&&m.index<=start&&end<=m.index+m[0].length&&(start!==end||end>m.index&&end<m.index+m[0].length));
      const selected=new Set(match?match[2].split(',').map(k=>k.trim()).filter(Boolean):[]);
      const references=key=>uses.filter(u=>u.cite===cite&&u.key===key);
      const frame=(code)=>match?[match.index,match.index+match[0].length,code]:[pos,pos,code];
      const external=libraries.length>0||/\\printbibliography\b/.test(src);
      let query='',loading=false,notice='';
      const show=()=>{
        screen(cite?'参考文献':'交叉引用',`
          <div class="ed-search">
            <input id="edSearch" type="search" autocomplete="off" aria-label="搜索" placeholder="${cite?'搜索作者、题名或文献键':'搜索标签、标题或类型'}" value="${esc(query)}">
            ${cite?'':`<select id="edCommand" aria-label="引用内容"><option value="ref">编号</option><option value="pageref">页码</option><option value="eqref">公式编号</option></select>`}
            ${button('edAdd',cite?'＋ 新建文献':'＋ 设置标签')}
          </div>
          <div class="ed-library"></div>
          <div class="ed-picks"><code></code><small></small><button type="button" id="edUnpick">清空选择</button></div>
          ${cite?`<div class="ed-library-note">${button('edBibPick','读取 .bib')}<input type="file" id="edBibFile" accept=".bib" hidden><small></small></div>`:''}`,
          match?'更新引用':cite?'插入文献引用':'插入交叉引用');
        const search=get('#edSearch'),command=get('#edCommand'),box=get('.ed-library');
        if(command&&match)command.value=match[1];
        const code=()=>'\\'+(cite?'cite':command.value)+'{'+[...selected].join(',')+'}';
        function picks(){
          get('.ed-picks code').textContent=selected.size?code():(cite?'可选择多篇文献':'选中一个目标后可预览引用');
          get('.ed-picks small').textContent=command?.value==='eqref'?'需要 amsmath 宏包':selected.size?'已选 '+selected.size+' 项':'';
          ok.disabled=!selected.size;
          get('#edUnpick').hidden=!selected.size;
          redraw();
        }
        function render(){
          const scroll=box.scrollTop,term=query.trim().toLowerCase();
          const missing=uses.filter((u,i)=>u.cite===cite&&!list.some(x=>x.key===u.key)&&uses.findIndex(v=>v.cite===cite&&v.key===u.key)===i);
          const all=list.concat(missing.map(u=>({...u,title:'未找到定义',missing:true})));
          box.innerHTML=all.map((item,i)=>{
            const {key,title,type,rel:from,line}=item;
            if(![key,title,from,type].join(' ').toLowerCase().includes(term))return '';
            const dup=list.filter(x=>x.key===key).length>1;
            const count=references(key).length;
            const info=item.missing?'缺失':dup?'重复':type||(count?'引用 '+count+' 次':'未引用');
            return `<div class="ed-entry" data-i="${i}">
              <button type="button" data-choose aria-pressed="${selected.has(key)}" ${dup||item.missing?'disabled':''}>
                <b>${esc(key)}</b><small>${esc(info)}</small>
                <span>${esc(title||from)}</span></button>
              <button type="button" data-jump ${item.bib?'disabled':''} title="${esc(from)}">${esc(from.split('/').pop())}${item.bib?'':' · '+(line+1)+' 行'}</button>
              ${item.simple&&from===rel?'<button type="button" data-edit>编辑</button>':''}
            </div>`;
          }).join('')||`<p>${loading?'读取文献中…':term?'没有匹配结果':cite?'添加正文文献，或读取 BibTeX 文件。':'暂无标签。可在章节标题或图表下方设置标签。'}</p>`;
          box.scrollTop=scroll;
          if(cite)get('.ed-library-note small').textContent=notice||(loading?'正在读取已关联的文献库…':'可读取条目并引用键名，外部文件保持原样。');
          box.onclick=e=>{
            const b=e.target.closest('button'),item=all[b?.parentElement.dataset.i];
            if(!item||b.disabled)return;
            if(b.hasAttribute('data-jump'))return jump(item);
            if(b.hasAttribute('data-edit'))return entry(item);
            if(cite&&selected.has(item.key))selected.delete(item.key);
            else{if(!cite)selected.clear();selected.add(item.key);}
            for(const pick of box.querySelectorAll('[data-choose]'))pick.setAttribute('aria-pressed',String(selected.has(all[pick.parentElement.dataset.i].key)));
            picks();window.AverisMotion?.enter(get('.ed-picks code'),'translateY(2px)',125);
          };
        }
        search.oninput=()=>{query=search.value;render();box.scrollTop=0;};
        search.onkeydown=e=>{
          if(e.isComposing)return;
          if(e.key==='ArrowDown'){e.preventDefault();box.querySelector('[data-choose]:enabled')?.focus();}
          if(e.key==='Enter'&&!e.ctrlKey&&!e.metaKey){e.preventDefault();box.querySelector('[data-choose]:enabled')?.click();}
        };
        box.onkeydown=e=>{
          if(!['ArrowUp','ArrowDown'].includes(e.key))return;
          e.preventDefault();
          const links=Array.from(box.querySelectorAll('[data-choose]:enabled')),i=links.indexOf(e.target);
          (e.key==='ArrowUp'?links[i-1]||search:links[i+1]||e.target).focus();
        };
        get('#edUnpick').onclick=()=>{selected.clear();picks();render();search.focus();};
        if(command)command.onchange=picks;
        get('#edAdd').onclick=()=>entry();
        if(cite){
          get('#edBibPick').onclick=()=>get('#edBibFile').click();
          get('#edBibFile').onchange=e=>{
            const f=e.target.files[0];
            if(f)load([{rel:f.name,local:f}]);
          };
        }
        async function load(files){
          loading=true;notice='';render();
          for(const f of files){
            const maxBytes=512*1024;
            try{
              if(f.local?.size>maxBytes)throw Error('文件超过 512 KB');
              const result=f.local?{success:true,text:await f.local.text()}:await ctx.read(f.path,{maxBytes});
              if(!result?.success||result.truncated)throw Error('文献库无法完整读取');
              const entries=bibEntries(result.text??result.content??'',f.rel);
              if(!entries.length)throw Error('未读到 BibTeX 条目');
              for(const item of entries)if(!books.some(b=>b.bib&&b.rel===item.rel&&b.key===item.key))books.push(item);
              if(f.local)notice='仅引用键名。编译前请确保主文件已关联 '+f.rel+'。';
            }catch(e){notice=f.rel+' · '+e.message;}
          }
          loading=false;
          if(box.isConnected)render();
        }
        build=()=>{
          if(!selected.size)invalid('请先选择引用目标。',search);
          for(const key of selected)if(list.filter(x=>x.key===key).length!==1)invalid('“'+key+'”缺失或重复，请先核对定义。',search);
          return [frame(code())];
        };
        if(cite&&!books.some(b=>b.bib)){
          const files=ctx.files.filter(n=>/\.bib$/i.test(n.rel)&&libraries.some(lib=>lib.trim().replace(/\.bib$/i,'').replace(/^\.\//,'')===relative(n.rel).slice(0,-4)));
          if(files.length)load(files);
        }
        render();picks();search.focus();
      };
      function entry(item){
        const title=cite?item?'编辑文献':'新建文献':'设置标签';
        const cited=item&&references(item.key).length;
        screen(title,`${field('edKey',cite?'文献键':'标签',item?.key||'',cite?'例如 li2025':'例如 sec:method')}
          ${cite?`<label>文献内容<textarea id="edBook" rows="3" placeholder="作者，题名，出处，年份">${esc(item?.title)}</textarea></label>
            ${item?'<small>保留文献键，正文引用不变。</small>':'<label class="ed-with"><input id="edAlso" type="checkbox" '+(kind==='cite'?'checked':'')+'>同时在光标处引用</label>'}`:''}
          <div class="ed-entry-actions">${button('edReturn','返回列表') }${item&&!cited?button('edDelete','删除条目'):''}</div>`,
          item?'保存修改':cite?'添加文献':'插入标签');
        const key=get('#edKey');
        key.readOnly=!!item;
        get('#edReturn').onclick=show;
        if(get('#edDelete'))get('#edDelete').onclick=()=>remove('删除未使用的条目 “'+item.key+'”？',()=>{
          const before=text.slice(0,item.start),after=text.slice(item.end);
          const empty=before.match(/\\begin\{thebibliography\}\{\d+\}\s*$/),tail=after.match(/^\s*\\end\{thebibliography\}/);
          build=()=>empty&&tail?[[empty.index,item.end+tail[0].length,'']]:[[item.start,item.end,'']];
          form.requestSubmit();
        });
        build=()=>{
          const id=checkKey(key,list,item);
          if(!cite)return [[pos,pos,'\\label{'+id+'}']];
          const content=get('#edBook').value.trim().replace(/\s*\n\s*/g,' ');
          if(!content)invalid('请填写文献信息。',get('#edBook'));
          const line='\\bibitem{'+id+'} '+plain(content);
          if(item)return [[item.start,item.end,line]];
          const endList=src.indexOf('\\end{thebibliography}');
          if(endList<0&&(external||stop<0||rel!==main))invalid('请在管理文献的主文件或外部 .bib 中添加，避免混用两套文献列表。');
          const offset=endList<0?stop:endList;
          const insert=endList<0?'\\begin{thebibliography}{99}\n'+line+'\n\\end{thebibliography}\n':line+'\n';
          const edits=[[offset,offset,insert]];
          if(get('#edAlso').checked){
            if(endList>=0&&pos>=src.indexOf('\\begin{thebibliography}'))invalid('请在正文中引用，或取消同时引用。');
            const keys=match?[...selected,id].join(','):id;
            const code='\\cite{'+keys+'}';
            if(!match&&pos===offset)return [[offset,offset,code+'\n'+insert]];
            edits.unshift(frame(code));
          }
          return edits;
        };
        (item?get('#edBook'):key).focus();
      }
      if(kind==='label'||kind==='bibitem')entry();else show();
    }
    details.hidden=false;
    if(kind==='figure'||kind==='table')float(kind==='figure');
    else references(kind==='cite'||kind==='bibitem');
    dialog.showModal();
    (get('#edSearch')||get('#edKey')||get('#edPickImage')||get('#edGrid input')||get('[data-cancel]')).focus();
  }
  // Keep existing math and escaped special characters intact when a table is reopened.
  function unescapeText(value){
    return value.replace(/\$[^$\n]*\$|\\[%&#_]/g,s=>s.startsWith('\\')?s.slice(1):s);
  }
  function plain(value){
    return value.replace(/\\[%&#_$]|\$[^$\n]*\$|[%&#_$]/g,s=>s.length>1?s:'\\'+s);
  }
  function readRows(body,n){
    const lines=body.trim().split(/\r?\n/).map(s=>s.trim());
    if(lines[1]!=='\\midrule'||lines.length<3)return;
    lines.splice(1,1);
    const rows=[];
    for(const line of lines){
      if(!line.endsWith('\\\\')||/\\\\|\\(?:begin|end|multicolumn)\b/.test(line.slice(0,-2)))return;
      const row=line.slice(0,-2).split(/(?<!\\)&/).map(s=>s.trim());
      if(row.length!==n)return;
      rows.push(row.map(unescapeText));
    }
    return rows;
  }
  function bibEntries(text,rel){
    const entries=[...text.matchAll(/^\s*@([a-z]+)\s*[({]\s*([^,\s{}]+)\s*,/gim)],books=[];
    entries.forEach((m,i)=>{
      if(/^(comment|string|preamble)$/i.test(m[1])||!keyOK(m[2]))return;
      const block=text.slice(m.index,entries[i+1]?.index);
      const field=name=>block.match(new RegExp('\\b'+name+'\\s*=\\s*(?:"([^"]*)"|\\{((?:[^{}]|\\{[^{}]*\\})*)\\}|(\\d+))','i'))?.slice(1).find(Boolean);
      books.push({key:m[2],title:[field('title'),field('author'),field('year')].filter(Boolean).join(' · '),rel,bib:true});
    });
    return books;
  }
  window.AverisPaper={open};
})();
