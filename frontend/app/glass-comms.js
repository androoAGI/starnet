/* Progressive COMMS glass chrome. The real controls keep owning roster, send and voice state. */
(() => {
  'use strict';
  if (!document.body.classList.contains('glass-demo')) return;
  const paths = {
    send:'M2 8h11M9 4l4 4-4 4',
    mic:'M6 2h4v7H6zM3 7v2a5 5 0 0 0 10 0V7M8 14v1M5 15h6',
    live:'M2 6v4M5 3v10M8 5v6M11 2v12M14 6v4',
    on:'M2 6h3l3-3v10l-3-3H2zM11 5v6M14 3v10',
    off:'M2 6h3l3-3v10l-3-3H2zM11 6l4 4M15 6l-4 4',
    chevron:'M4 6l4 4 4-4',
    add:'M8 3v10M3 8h10'
  };
  function icon(kind) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg','svg');
    svg.setAttribute('viewBox','0 0 16 16'); svg.setAttribute('aria-hidden','true');
    svg.setAttribute('focusable','false'); svg.setAttribute('fill','none');
    svg.setAttribute('stroke','currentColor'); svg.setAttribute('stroke-width','1.4');
    svg.dataset.gdIcon=kind;
    const path=document.createElementNS(svg.namespaceURI,'path');path.setAttribute('d',paths[kind]);svg.append(path);return svg;
  }
  function paint(button, kind) {
    if(!button || button.querySelector('svg')?.dataset.gdIcon === kind) return;
    const old=button.querySelector('svg'); if(old)old.replaceWith(icon(kind));else button.prepend(icon(kind));
  }
  function enhanceAddAgents() {
    const addAgents=document.querySelector('#gc-add-agents');if(!addAgents)return false;
    // Just the + (Andrew, 2026-09-30): the header's two doors are a pair of icons — + adds agents, the globe is the
    // BROWSER. The words live in the tooltip and the accessible name.
    addAgents.setAttribute('aria-label','Add agents');
    addAgents.title='Add agents to this chat';
    addAgents.replaceChildren(icon('add'));return true;
  }
  // Group chat can attach its control after the demo has loaded.
  if(!enhanceAddAgents()) {
    const host=document.querySelector('#comms-idbar');
    const pending=new MutationObserver(()=>{if(enhanceAddAgents())pending.disconnect();});
    if(host)pending.observe(host,{childList:true});
  }
  paint(document.querySelector('#chat-send'),'send');
  paint(document.querySelector('#chat-mic'),'mic');
  paint(document.querySelector('#voice-live'),'live');
  const voice=document.querySelector('#voice-toggle');
  if(voice) {
    const sync=()=>paint(voice,voice.classList.contains('off')?'off':'on');
    new MutationObserver(sync).observe(voice,{attributes:true,attributeFilter:['class'],childList:true});
    sync();
  }
  // FIT LAW for the COMMS popups (Andrew 10-15, a user's shot: on a short COMMS the model picker ran up UNDER the
  // agent header, its + and globe painted through REASONING MAX). The composer row is z 4 and the header z 6, so a
  // popup taller than the room between them slides beneath the header. Each popup is capped to that room
  // (--comms-fit, read by its max-height) on open and on every resize, and scrolls inside it instead. When that room
  // is a slit (a short window), a riser covers the header cleanly instead — its row is lifted ABOVE the header
  // (.comms-pop-over), so the two never interleave — and the agent menu may run down over the composer.
  const fitPanel=document.querySelector('#chat-panel'),fitRow=document.querySelector('#chat-inputrow'),fitting=new Set();
  const FIT_FLOOR=220;   // CSS px: the least room a popup is still usable in
  function fitPopup(popup) {
    if(!popup||!fitPanel||!fitRow)return;
    const row=fitRow.getBoundingClientRect();
    if(!popup.hidden&&row.height) {
      const scale=fitRow.offsetHeight/row.height||1;   // visual px → CSS px under the TEXT SIZE zoom
      const idbar=document.querySelector('#comms-idbar'),head=idbar&&!idbar.hidden?idbar.getBoundingClientRect():null;
      const top=head&&head.height?head.bottom:fitPanel.getBoundingClientRect().top;
      const lift=getComputedStyle(popup).transform,shift=lift&&lift!=='none'?new DOMMatrixReadOnly(lift).m42/scale:0;   // the open fade
      const box=popup.getBoundingClientRect(),start=box.top-shift,end=box.bottom-shift;
      // the agent menu drops DOWN from the header; the picker and the slash palette rise UP from the composer
      const drops=Boolean(idbar&&idbar.contains(popup));
      let room=(drops?row.top-start:end-top)*scale;
      const over=room<FIT_FLOOR;
      const ceiling=document.querySelector('#topbar')?.getBoundingClientRect().bottom||0;   // never over the top bar
      if(over)room=(drops?fitPanel.getBoundingClientRect().bottom-start:end-ceiling-6)*scale;
      // The phone station clips to the metal frame. Keep every group choice inside it,
      // even if a short panel needs the list to scroll over the header.
      if(popup.classList.contains('gc-popup')) {
        const frame=fitPanel.getBoundingClientRect();
        room=Math.min(room,((drops?frame.bottom-start:end-frame.top)-12)*scale);
      }
      popup.toggleAttribute('data-fit-over',over&&!drops);
      popup.style.setProperty('--comms-fit',Math.max(0,Math.floor(room-6))+'px');
    }
    fitPanel.classList.toggle('comms-pop-over',[...fitting].some(p=>!p.hidden&&p.hasAttribute('data-fit-over')));
  }
  function watchFit(popup) {
    if(!popup)return;fitting.add(popup);
    new MutationObserver(()=>fitPopup(popup)).observe(popup,{attributes:true,attributeFilter:['hidden']});fitPopup(popup);
  }
  if(fitPanel&&typeof ResizeObserver==='function') {
    const refit=new ResizeObserver(()=>fitting.forEach(fitPopup));
    [fitPanel,fitRow,document.querySelector('#comms-idbar')].forEach(node=>{if(node)refit.observe(node);});
  }
  // Hidden popups become non-interactive immediately while their final frame fades out.
  ['#model-dock','#chat-slash'].forEach(selector=>{
    const popup=document.querySelector(selector);if(!popup)return;
    const sync=()=>{popup.inert=popup.hidden;};
    new MutationObserver(sync).observe(popup,{attributes:true,attributeFilter:['hidden']});sync();
    watchFit(popup);
  });
  // Group controls mount together when the first chat binds, which can be after glass starts.
  function groupPopups() {
    const audience=document.querySelector('#gc-audience'),mentions=document.querySelector('#gc-mentions');
    if(!audience||!mentions)return false;
    audience.append(icon('chevron'));
    watchFit(document.querySelector('#gc-modes'));watchFit(mentions);
    return true;
  }
  if(fitRow&&!groupPopups()) {
    const pending=new MutationObserver(()=>{if(groupPopups())pending.disconnect();});
    pending.observe(fitRow,{childList:true});
  }
  // Return keyboard focus before the original Escape handler hides the model picker.
  document.querySelector('#model-dock')?.addEventListener('keydown', e => {
    if(e.key==='Escape') document.querySelector('#model-dock-toggle')?.focus();
  });
  // Mirror the existing roster select; changing an option uses its original change handler.
  const source=document.querySelector('#comms-agent-select');
  if(!source)return;
  const wrap=source.closest('.comms-agent-wrap'),bar=document.querySelector('#comms-idbar');
  const button=document.createElement('button');button.type='button';button.className='gd-agent-toggle';
  button.setAttribute('aria-haspopup','listbox');button.setAttribute('aria-expanded','false');
  button.setAttribute('aria-controls','gd-agent-menu');
  const label=document.createElement('span');button.append(label,icon('chevron'));
  const menu=document.createElement('div');menu.id='gd-agent-menu';menu.className='gd-agent-menu';menu.hidden=true;menu.inert=true;
  menu.setAttribute('role','listbox');menu.setAttribute('aria-label','Agents on the line');
  wrap.append(button);bar.append(menu);wrap.classList.add('gd-agent-enhanced');watchFit(menu);
  source.setAttribute('data-gd-agent-source','');source.setAttribute('aria-hidden','true');source.tabIndex=-1;
  function close(focus=false) {
    menu.hidden=true;menu.inert=true;button.setAttribute('aria-expanded','false');wrap.removeAttribute('data-no-tip');
    if(focus)button.focus();
  }
  function rows(){return Array.from(menu.querySelectorAll('button:not(:disabled)'));}
  function render() {
    const selected=source.options[source.selectedIndex];
    label.textContent=selected?.textContent || 'Select agent';
    button.setAttribute('aria-label','Select agent on the line: '+label.textContent);
    button.disabled=source.disabled || source.options.length===0;
    const focusValue=menu.contains(document.activeElement)?document.activeElement.dataset.value:null;
    menu.replaceChildren();
    Array.from(source.options).forEach(option=>{
      const row=document.createElement('button');row.type='button';row.className='gd-agent-option';
      row.setAttribute('role','option');row.setAttribute('aria-selected',String(option.selected));
      const name=document.createElement('span');name.textContent=option.textContent;
      // The @ list's row: the agent's portrait, its name in its suit colour.
      if(typeof GroupChat!=='undefined'&&GroupChat.portrait){row.append(GroupChat.portrait({id:option.value},28,32));name.style.color=GroupChat.colorOf(option.value);}
      row.append(name);row.dataset.value=option.value;row.disabled=option.disabled;
      row.addEventListener('click',()=>choose(option.value));
      menu.append(row);
    });
    if(focusValue && !menu.hidden) rows().find(row=>row.dataset.value===focusValue)?.focus();
    if(button.disabled)close();
  }
  function choose(value) {
    // Native selects do not emit change for the already-selected item.
    if(source.value !== value) {
      source.value=value;
      source.dispatchEvent(new Event('change',{bubbles:true}));
    }
    close(true);render();
  }
  function open(last=false) {
    render();if(button.disabled)return;
    menu.hidden=false;menu.inert=false;button.setAttribute('aria-expanded','true');wrap.setAttribute('data-no-tip','');   // its note never lies on the open list
    const items=rows();
    (last?items.at(-1):items.find(row=>row.getAttribute('aria-selected')==='true')||items[0])?.focus();
  }
  // Closing it sounds like a dock going back (walk 10-14: the close played the press cue): close(), as the model selector does.
  function toggle() {
    if(menu.hidden){open();return;}
    close();
    if(typeof SFX!=='undefined'&&SFX.close)SFX.close();   // stamps the cue first, so the delegated press yields
  }
  button.addEventListener('click',toggle);
  button.addEventListener('keydown',e=>{
    if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();open(e.key==='ArrowUp');}
    else if(e.key==='Escape'){e.preventDefault();close();}
  });
  menu.addEventListener('keydown',e=>{
    const items=rows(),i=items.indexOf(document.activeElement);
    if(['ArrowDown','ArrowUp','Home','End'].includes(e.key)){
      e.preventDefault();
      const next=e.key==='Home'?0:e.key==='End'?items.length-1:(i+(e.key==='ArrowDown'?1:-1)+items.length)%items.length;
      items[next]?.focus();
    } else if(e.key==='Escape'){e.preventDefault();e.stopPropagation();close(true);}
    else if(e.key==='Tab')close(true);
  });
  document.addEventListener('click',e=>{if(!menu.contains(e.target)&&!button.contains(e.target))close();});
  window.addEventListener('resize',()=>close());
  source.addEventListener('change',render);
  new MutationObserver(render).observe(source,{childList:true,subtree:true,characterData:true,attributes:true,attributeFilter:['disabled','selected','label','value']});
  render();
})();
