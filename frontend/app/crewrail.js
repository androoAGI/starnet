/* One scroll surface. The selected agent uses the real workstream list,
   including its rename input, keyboard navigation and routine history. */
const CrewRail = (() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const esc = s => U.esc(String(s || ''));
  const name = id => App.agentName(id) || id;
  const pins = new Set();
  let left, stack, menu, rooms, tools, access, mode='', waiting=false, queued=false, lastFocus, roomKey, previous, initialized=false;
  const rows=()=>Array.from($('crew').querySelectorAll('.crew-row[data-agent-id]'));
  const rowFor=aid=>rows().find(r=>r.dataset.agentId===aid);
  const current=()=>App.railAgentFilter();
  function sync() {
    if (queued || typeof document==='undefined' || typeof requestAnimationFrame==='undefined') return;
    queued=true;
    requestAnimationFrame(()=>{ queued=false; render(); });
  }
  function button(action,label,tip='') {
    return '<button type="button" data-cf="'+action+'"'+(tip?' title="'+esc(tip)+'" aria-label="'+esc(tip)+'"':'')+'>'+esc(label)+'</button>';
  }
  function setText(node,value) { if(node.textContent!==value) node.textContent=value; }
  function mount() {
    left=$('left');
    menu=document.createElement('nav');
    menu.id='cf-menu'; menu.setAttribute('aria-label','Rooms and conversations');
    menu.innerHTML='<div class="cf-nav">'+button('rooms','All rooms')+'</div><div id="cf-rooms"></div>'+
      button('back','‹ Back to crew')+button('needs','Needs you');
    left.querySelector('h3').after(menu);
    access=document.createElement('div');
    access.className='cf-access';
    access.innerHTML=button('projects','','Projects and trusted folders');
    access.querySelector('button').innerHTML=RailIcons.svg('folder');
    // Keep a single search input even when the roster folds away. Results
    // take the list's place, while the field stays in the session header.
    const search=$('ws-search'), box=$('ws-rail-search');
    box.after($('ws-search-results'));
    access.prepend(box);
    search.title='Search all sessions and transcripts';
    // Keep a single real placeholder, sized to the space left after the
    // magnifier and the folder / new chat keys when the rail is resized.
    search.placeholder='Chats';
    if(typeof ResizeObserver==='function') new ResizeObserver(([entry])=>{
      const width=entry.contentRect.width;
      const hint=width>=222?'Search sessions + transcripts':width>=114?'Search sessions':width>=85?'Search chats':'Chats';
      if(search.placeholder!==hint) search.placeholder=hint;
    }).observe(search);
    search.addEventListener('click',()=>{ if(!mode) browse('find'); });
    search.addEventListener('input',()=>{
      if(!mode && search.value.trim()) browse('find');
      else if(mode==='find' && !search.value) back(null,true);
    },true);
    rooms=$('cf-rooms');
    stack=document.createElement('div');
    stack.id='cf-stack';
    $('crew').before(stack);
    stack.append($('crew'),$('ws-wrap'));
    tools=document.createElement('div');
    tools.id='cf-tools';
    tools.innerHTML='<div class="cf-bank"><button type="button" data-cf="sessions" class="cf-sessions" title="Jump to this agent’s sessions">Sessions</button>'+
      button('bench','','View work on the Bench')+button('pin','','Keep this agent expanded')+
      button('profile','','Agent dossier')+'</div>';
    for(const [key,icon] of [['bench','grid'],['pin','pin'],['profile','person']])
      tools.querySelector('[data-cf='+key+']').innerHTML=RailIcons.svg(icon);
    $('ws-wrap').prepend(tools,access);
    menu.after($('ws-needs'));
    left.addEventListener('click',click,true);
    left.addEventListener('keydown',key);
    // A solo agent still has conversations. Keep the original dossier on
    // right click and Shift+F10, plus the visible info key in the group.
    left.addEventListener('click',event=>{
      const row=event.target.closest('#crew .crew-row');
      if(!row || !left.classList.contains('cf-on') || mode) return;
      if(row.classList.contains('asking')) { choose(row.dataset.agentId); return; }
      if(rows().length!==1) return;
      if(event.target.closest('button')) return;
      event.stopPropagation();
      App.filterRailByAgent(row.dataset.agentId);
    },true);
    document.addEventListener('keydown',event=>{
      if(event.key!=='Escape'||event.defaultPrevented||!left.classList.contains('cf-on') ||
        (!mode && !waiting && rooms.hidden) || !$('screen-game').classList.contains('active') ||
        document.querySelector('#terms .term:not(.term-min-hidden)') || (event.target.closest('input,textarea,[contenteditable]') && !menu.contains(event.target) && event.target!==$('ws-search'))) return;
      if(event.target===search && !mode && search.value) return;
      event.preventDefault();event.stopPropagation();
      if(mode) back();
      else if(waiting) {waiting=false;sync();}
      else {rooms.hidden=true;sync();}
    },true);
    new MutationObserver(sync).observe($('crew'),{childList:true});
    rooms.hidden=true;
    left.classList.add('cf-on');
  }
  function choose(aid) {
    if(aid!==current()) App.filterRailByAgent(aid,true);
    else sync();
  }
  function talk(aid) {
    if(!left?.classList.contains('cf-on')) return false;
    if(mode) back(null,true);
    if(!RoomScope.showsAgent(aid)) RoomScope.setRoom(RoomScope.roomOfAgent(aid),{pan:false});
    choose(aid);
    const w=Workstreams.list().filter(w=>(w.agentId||'agent')===aid && w.conversationMode!=='group' &&
      RoomScope.belongsToRoom(w)).sort((a,b)=>b.lastActiveAt-a.lastActiveAt)[0];
    if(w) App.openWorkstream(w.id);
    else $('ws-new').click();
    $('chat-input')?.focus(); return true;
  }
  function attention() {
    if(!left) return;
    if(mode) back();
    waiting=true; sync();
  }
  function back(picked,quiet=false) {
    const p=previous, active=Workstreams.active();
    const go=picked || (p && p.ws!==active?.id ? active : null);
    previous=null;
    mode=''; waiting=false;
    const search=$('ws-search');
    if(search?.value) {search.value='';search.dispatchEvent(new Event('input'));}
    App.setRailView('sessions');
    if(!go && p && p.all && !RoomScope.activeRoomId() && p.room && RoomScope.rooms().some(r=>r.id===p.room)) RoomScope.setRoom(p.room,{pan:false});
    if(go) reveal(go);
    else if(p?.aid && RoomScope.showsAgent(p.aid)) choose(p.aid);
    App.refreshRail(); sync();
    if(!quiet) requestAnimationFrame(()=>{
      const row=go && $('workstreams').querySelector('.ws-row.sel');
      (row || (p?.all ? $('ws-search') : access.querySelector('[data-cf=projects]'))).focus({preventScroll:true});
      row?.scrollIntoView({block:'nearest'});
    });
  }
  // Open the very same stream, including shares and delegated results.
  function reveal(w,aid=w.agentId || 'agent') {
    if(mode) back(w,true);
    if(!RoomScope.showsAgent(aid) || !RoomScope.belongsToRoom(w)) RoomScope.setRoom(null,{pan:false});
    choose(aid);
    if(!RoomScope.belongsToRoom(w)) RoomScope.setRoom(null,{pan:false});
  }
  function found(id) {
    const w=Workstreams.get(id);
    if(mode && w && Workstreams.activeId()===id) back(w);
  }
  function browse(which) {
    previous={aid:current(),room:RoomScope.activeRoomId(),all:which==='find',ws:Workstreams.activeId()};
    mode=which; rooms.hidden=true; waiting=false;
    if(which==='find' && RoomScope.activeRoomId()) RoomScope.setRoom(null,{pan:false});
    App.setRailView(which==='projects'?'projects':'sessions');
    App.refreshRail(); sync();
    requestAnimationFrame(()=>{ if(which==='find') $('ws-search').focus(); });
  }
  function start(aid) {
    if(mode) back(null,true);
    if(aid && !RoomScope.showsAgent(aid)) RoomScope.setRoom(RoomScope.roomOfAgent(aid),{pan:true});
    if(aid) choose(aid);
    $('ws-new').click(); $('chat-input')?.focus();
  }
  function click(e) {
    const b=e.target.closest('button[data-cf]');
    if(!b) {
      if (e.target.closest('#ws-needs [data-ny-act=open]')) {
        waiting=false;
        const active=Workstreams.activeId();
        requestAnimationFrame(()=>{
          if(Workstreams.activeId()!==active && Workstreams.active()) reveal(Workstreams.active());
          sync();
        });
      }
      if(e.target.closest('#ws-tab-sessions,#ws-tab-projects')) sync();
      return;
    }
    const a=current(), action=b.dataset.cf;
    // Let the original session owner create it, then leave the keyboard
    // in COMMS so the next keystroke goes into the new conversation.
    if(b.id==='ws-new') requestAnimationFrame(()=>$('chat-input')?.focus());
    if(action==='rooms') rooms.hidden=!rooms.hidden;
    if(action==='room') {
      rooms.hidden=true;
      RoomScope.setRoom(b.dataset.room||null,{pan:true});
      menu.querySelector('[data-cf=rooms]').focus();
    }
    if(action==='sessions') focusSessions();
    if(action==='projects') browse(action);
    if(action==='back') back();
    if(action==='needs') {waiting=!waiting;if(waiting)NeedsYou.render();}
    if(action==='pin' && a) { if(pins.has(a)) pins.delete(a); else pins.add(a); }
    if(action==='pinned') {
      choose(b.closest('[data-cf-pinned]').dataset.cfPinned);
      if(Workstreams.get(b.dataset.session)) App.openWorkstream(b.dataset.session);
    }
    if(action==='profile') {
      const row=rowFor(a); if(row) StationUI.openAgent(+row.dataset.i);
    }
    if(action==='bench' && typeof CrewBench!=='undefined') CrewBench.open(a);
    sync();
  }
  function focusSessions() {
    const target=$('workstreams').querySelector('[tabindex="0"]') || $('ws-new');
    target.focus({preventScroll:true});
    target.scrollIntoView({block:'nearest'});
  }
  function key(e) {
    const row=e.target.closest('#crew .crew-row');
    if(!row && !(e.key==='ArrowLeft' && e.target.closest('#workstreams .ws-row') && !e.target.closest('input'))) return;
    if(mode || e.altKey || e.metaKey || e.ctrlKey) return;
    if(row && e.key==='ArrowRight') {
      choose(row.dataset.agentId);
      requestAnimationFrame(focusSessions);
    } else if(e.key==='ArrowLeft') {
      if(row && row.dataset.agentId===current()) choose(null);
      else rowFor(current())?.focus();
    } else return;
    e.preventDefault();
  }
  function paintRooms() {
    const list=RoomScope.rooms(), id=RoomScope.activeRoomId();
    const trigger=menu.querySelector('[data-cf=rooms]');
    menu.querySelector('.cf-nav').classList.toggle('cf-single',list.length<2);
    trigger.hidden=list.length<2;
    const active=list.find(r=>r.id===id);
    setText(trigger,(rooms.hidden?'▸ ':'▾ ')+(active?.name || 'All rooms'));
    trigger.title=active?.name || 'All rooms'; trigger.setAttribute('aria-expanded',String(!rooms.hidden));
    const sig=JSON.stringify([id,list.map(r=>[r.id,r.name])]);
    if(sig===roomKey) return;
    roomKey=sig;
    rooms.innerHTML=[{id:'',name:'All rooms'},...list].map(r=>
      '<button type="button" data-cf="room" data-room="'+esc(r.id)+'" aria-pressed="'+(r.id===(id||''))+'">'+esc(r.name)+'</button>').join('');
  }
  function paintPins(groups) {
    for(const n of stack.querySelectorAll('[data-cf-pinned]')) if(!groups.has(n.dataset.cfPinned)) n.remove();
    for(const [id,{index,mine}] of groups) {
      let box=Array.from(stack.children).find(n=>n.dataset.cfPinned===id);
      if(!box) {box=document.createElement('div');box.dataset.cfPinned=id;stack.append(box);}
      box.style.order=index;
      const html=mine.map(w=>'<button type="button" data-cf="pinned" data-session="'+esc(w.id)+'">'+esc(App.sessionDisplayName(w))+'</button>').join('');
      if(box._content!==html){box._content=html;box.innerHTML=html;}
    }
  }
  function render() {
    if(typeof App==='undefined'||!$('screen-game')?.classList.contains('active')||!$('crew')||!$('ws-wrap')) return;
    if(!left) mount();
    const active=Workstreams.active(), aid=current();
    const openSearch=$('crew-search')?.value?.trim();
    if(!initialized && !rows().length) return;
    if(!initialized && active && !aid && App.railView()==='sessions') {
      initialized=true;
      const owner=active.agentId||'agent';
      if(rowFor(owner) && RoomScope.showsAgent(owner)) {choose(owner);return;}
    }
    initialized=true;
    if(App.railView()==='projects' && !mode) mode='projects';
    const needs=typeof NeedsYou==='undefined'?[]:NeedsYou.items();
    if(!needs.length) waiting=false;
    left.classList.toggle('cf-browse',!!mode);
    left.classList.toggle('cf-projects',mode==='projects');
    left.classList.toggle('cf-wait',waiting);
    menu.querySelector('[data-cf=back]').hidden=!mode;
    const asks=menu.querySelector('[data-cf=needs]');
    asks.hidden=!needs.length || !!mode;
    asks.setAttribute('aria-expanded',String(waiting));setText(asks,'?  Needs you · '+needs.length+(waiting?' ▴':' ▾'));
    paintRooms();
    const group=new Map(), list=Workstreams.list(), filtered=list.filter(w=>RoomScope.strictlyInRoom(w));
    const shown=rows().filter(r=>!r.hidden && (!openSearch || r.getClientRects().length));
    const selected=shown.find(r=>r.dataset.agentId===aid);
    left.classList.toggle('cf-expanded',!!selected);
    shown.forEach((row,i)=>{
      const id=row.dataset.agentId, n=row.hasAttribute('data-rs-overseer')?0:i+1;
      const mine=(id==='agent'?list:filtered).filter(w=>App.railHasAgent(w,id));
      const alert=needs.some(q=>q.aid===id || (q.wsId && mine.some(w=>w.id===q.wsId)));
      row.style.order=n*2;
      let badge=row.querySelector('.cf-count');
      if(!badge) {badge=document.createElement('span');badge.className='cf-count';badge.setAttribute('aria-hidden','true');row.append(badge);}
      setText(badge,(alert?'? ': '')+mine.length+(alert?'':row===selected?' ▾':pins.has(id)?' ◆':' ▸'));
      badge.classList.toggle('cf-alert',alert);
      row.setAttribute('aria-expanded',String(row===selected||pins.has(id)));
      if(row===selected) {
        $('ws-wrap').style.order=n*2+1;
        stack.style.setProperty('--cf-ink',row.querySelector('.crew-name')?.style.color||'var(--ph)');
      } else if(pins.has(id)) group.set(id,{mine,index:n*2+1});
    });
    paintPins(group);
    // Move the original control. The walkthrough, keyboard and COMMS owner
    // all need the very same New action even when the rail is collapsed.
    const add=$('ws-new'), dock=mode ? $('ws-addproject').parentNode : selected ? tools : access;
    if(add.parentNode!==dock) dock.append(add);
    if(mode) delete add.dataset.cf;
    else add.dataset.cf=selected?'write':'new';
    const label=selected && !mode?'New chat with '+name(aid):'New chat';
    add.title=label;
    add.setAttribute('aria-label',label);
    setText(add,'+');
    if(selected) {
      const pin=tools.querySelector('[data-cf=pin]');
      pin.setAttribute('aria-pressed',String(pins.has(aid)));
      if(!mode && lastFocus!==aid) {
        selected.scrollIntoView({block:'nearest'});lastFocus=aid;
        // Include the first conversation after the controls at any text
        // scale. Keep the chosen agent visible on very short screens.
        const frame=stack.getBoundingClientRect(), top=selected.getBoundingClientRect().top;
        const first=$('workstreams').querySelector('.ws-row') || access;
        const missing=first.getBoundingClientRect().bottom+5-frame.bottom;
        const zoom=U.elZoom?.(stack) || 1;
        if(missing>0) stack.scrollTop+=Math.max(0,Math.min(top-frame.top,missing))/zoom;
      }
    } else lastFocus=null;
    const model=typeof ContextStrip!=='undefined'?ContextStrip:null;
    if(model) {
      model.render(active,needs);
      if(selected && !mode) for(const row of $('workstreams').querySelectorAll('.ws-row[data-id]')) {
        const w=Workstreams.get(row.dataset.id);
        if(!w) continue;
        let detail=row.querySelector('.cf-detail');
        if(!detail) {detail=document.createElement('span');detail.className='cf-detail';row.append(detail);}
        const text=model.detail(w,needs);
        setText(detail,text);detail.hidden=!text;
        // The file preview can already include this exact relative time.
        const age=row.querySelector('.ws-meta')?.textContent;
        row.classList.toggle('cf-stamped',!!age && text.endsWith(' · '+age));
      }
    }
    if(typeof CrewBench!=='undefined') CrewBench.refresh(needs);
  }
  return {sync,talk,attention,start,choose,found,reveal,nested:()=>!!left && !mode};
})();
