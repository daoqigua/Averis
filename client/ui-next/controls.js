/* SPDX-License-Identifier: AGPL-3.0-only */
(() => {
  'use strict';
  function bind(icon,contextActions) {
    const formats=document.querySelector('.ed-tb-scroll');
    function formatStop(current) {
      for(const button of formats.querySelectorAll('button'))button.tabIndex=button===current?0:-1;
    }
    formatStop(formats.querySelector('button'));
    formats.addEventListener('focusin',e=>{if(e.target.matches('button'))formatStop(e.target);});
    const tip=document.createElement('div'),menu=document.createElement('div');
    tip.id='avHint';tip.setAttribute('role','tooltip');
    menu.id='avContextMenu';menu.setAttribute('role','menu');
    tip.popover=menu.popover='manual';
    let owner,source,offsets,wait,leave,lastTip=-Infinity;
    const guard=new MutationObserver(()=>{
      if(source&&!source.isConnected)closeMenu();
      if(owner&&!owner.isConnected)hideTip();
    });

    // Share the top layer with the active dialog, outside clipped toolbars.
    function place(layer,anchor,x,y) {
      (anchor.closest('dialog[open]')||document.body).append(layer);
      layer.showPopover();
      const {width,height}=layer.getBoundingClientRect(),r=anchor.getBoundingClientRect();
      // Measure scrolling separately from the preview's entrance transform.
      offsets=new WeakMap();
      for(let p=anchor.parentElement;p;p=p.parentElement)offsets.set(p,[p.scrollLeft,p.scrollTop]);
      const hint=layer===tip;
      if(hint){x=r.left+(r.width-width)/2;y=r.bottom+7;}
      else if(x+width>innerWidth-8)x-=width;
      if(y+height>innerHeight-8)y=(hint?r.top-7:y)-height;
      layer.style.left=Math.max(8,Math.min(x,innerWidth-width-8))+'px';
      layer.style.top=Math.max(8,Math.min(y,innerHeight-height-8))+'px';
      guard.observe(document.body,{subtree:true,childList:true});
    }

    function hideTip() {
      clearTimeout(wait);clearTimeout(leave);
      if(!owner)return;
      if(tip.isConnected){
        lastTip=performance.now();tip.remove();
        if(owner.getAttribute('aria-describedby')===tip.id)owner.removeAttribute('aria-describedby');
      }
      if(!owner.hasAttribute('title'))owner.title=owner.dataset.avHint;
      delete owner.dataset.avHint;owner=null;guard.disconnect();
    }
    function hint(target,keyboard) {
      if(source||owner?.contains(target)||tip.contains(target)){clearTimeout(leave);return;}
      const button=target.closest('button[title],.av-preview-label[title]');
      if(!button?.title||!button.closest('#avShell,#view-editor,#chartLibrary'))return;
      hideTip();
      owner=button;button.dataset.avHint=button.title;button.removeAttribute('title');
      wait=setTimeout(()=>{
        if(!button.isConnected||!button.getClientRects().length||!button.matches(':hover,:focus-visible'))return hideTip();
        const label=button.title||button.dataset.avHint;
        const key=label.match(/\b(Ctrl\+[A-Z]|Esc)\b/);
        tip.textContent=label.replace(key?.[0]||'','').trim();
        if(key){
          const kbd=document.createElement('kbd');kbd.textContent=key[0];tip.append(kbd);
        }
        if(!button.hasAttribute('aria-describedby'))button.setAttribute('aria-describedby',tip.id);
        place(tip,button);
      },keyboard?90:performance.now()-lastTip<350?70:380);
    }
    // Sliding a panel past a stationary pointer must not open the next hint.
    document.addEventListener('pointermove',e=>{if(e.pointerType!=='touch'&&!e.buttons)hint(e.target,false);});
    document.addEventListener('pointerout',e=>{
      if(!owner||(!owner.contains(e.target)&&!tip.contains(e.target))||owner.contains(e.relatedTarget)||tip.contains(e.relatedTarget))return;
      if(!tip.isConnected)hideTip();
      else leave=setTimeout(hideTip,100);
    });
    document.addEventListener('focusin',e=>{
      if(e.target.matches(':focus-visible'))hint(e.target,true);
    });
    document.addEventListener('focusout',e=>{if(owner===e.target)hideTip();});

    function closeMenu(restore=false) {
      if(!source)return;
      guard.disconnect();menu.remove();menu.replaceChildren();
      delete source.dataset.context;
      if(restore)source.focus({preventScroll:true});
      source=null;
    }
    function openMenu(e,keyboard) {
      if(e.defaultPrevented||e.target.closest('input,textarea,select,[contenteditable],a')||
        (!keyboard&&(e.shiftKey||!getSelection().isCollapsed)))return;
      const context=contextActions(e.target);
      if(!context)return;
      e.preventDefault();hideTip();closeMenu();
      const {anchor,title,items}=context;
      source=anchor;source.dataset.context='';
      const heading=document.createElement('strong');
      heading.textContent=title;menu.append(heading);
      menu.setAttribute('aria-label',title);
      for(const item of items){
        if(!item){menu.append(document.createElement('hr'));continue;}
        const [mark,label,run]=item,button=document.createElement('button');
        button.type='button';button.tabIndex=-1;button.setAttribute('role','menuitem');
        button.innerHTML=icon(mark,16);button.append(label);
        button.onclick=()=>{closeMenu(true);if(anchor.isConnected)run();};
        menu.append(button);
      }
      const box=anchor.getBoundingClientRect();
      place(menu,anchor,keyboard?box.left+12:e.clientX,keyboard?box.bottom:e.clientY);
      menu.querySelector('button').focus({preventScroll:true});
    }
    document.addEventListener('contextmenu',e=>openMenu(e,false));
    menu.onpointermove=e=>e.target.closest('button')?.focus({preventScroll:true});
    document.addEventListener('pointerdown',e=>{
      hideTip();if(!menu.contains(e.target))closeMenu();
    },true);
    const dismiss=()=>{hideTip();closeMenu();};
    window.addEventListener('blur',dismiss);
    window.addEventListener('resize',dismiss);
    document.addEventListener('scroll',e=>{
      if(menu.contains(e.target))return;
      // A scroll queued before hover or right-click can arrive after the overlay opens.
      if(!source&&!tip.isConnected)return;
      const scroller=e.target===document?document.scrollingElement:e.target;
      const pos=offsets.get(scroller);
      if(pos&&(scroller.scrollLeft!==pos[0]||scroller.scrollTop!==pos[1]))dismiss();
    },true);
    document.addEventListener('close',dismiss,true);

    document.addEventListener('keydown',e=>{
      if(e.defaultPrevented||e.isComposing||!(e.target instanceof Element))return;
      const key=e.key,button=e.target.closest('button');
      if(source){
        if(key==='Tab'){closeMenu(true);return;}
        if(key==='Escape'){e.preventDefault();e.stopPropagation();closeMenu(true);return;}
      }else{
        hideTip();
        if(key==='ContextMenu'||(key==='F10'&&e.shiftKey)){openMenu(e,true);return;}
        if(key==='F10'&&e.altKey&&e.target.id==='editorText'){
          e.preventDefault();formats.querySelector('button[tabindex="0"]').focus();return;
        }
        if(key==='Escape'&&button?.closest('.ed-tb-scroll')){
          e.preventDefault();document.getElementById('editorText').focus();return;
        }
      }
      if(!button||e.altKey||e.shiftKey||e.ctrlKey||e.metaKey)return;
      const group=source?menu:button.closest('[role=tablist],[role=toolbar],.av-shelves');
      if(!group)return;
      const buttons=Array.from(group.querySelectorAll('button:enabled')).filter(b=>b.getClientRects().length);
      const index=buttons.indexOf(button),n=buttons.length;
      const next={Home:0,End:n-1,[source?'ArrowUp':'ArrowLeft']:(index+n-1)%n,
        [source?'ArrowDown':'ArrowRight']:(index+1)%n}[key];
      if(index<0||next===undefined)return;
      e.preventDefault();
      const target=buttons[next];
      if(target===button)return;
      const activate=group.matches('[role=tablist],.av-shelves');
      target.focus({preventScroll:activate});
      if(activate)target.click();
    },true);
  }
  window.AverisControls={bind};
})();
