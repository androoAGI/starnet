/* Agent rows stay in roster order. Each disclosure owns its position.
   The focused group hosts StarNet's real list, rename, menus and history. */
const CrewRail = (() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const esc = s => U.esc(String(s || ''));
  const name = id => App.agentName(id) || id;
  const pins=new Set(), expanded=new Set(), drawers=new Map();
  let left, stack, menu, rooms, tools, access, mode='', waiting=false, queued=false, roomKey, previous, initialized=false;
  let focused, scope, menuAgent, held, tail=0;
  // At the end of a long roster, browsers clamp scrollTop as soon as
  // content shrinks. Keep just the space below the pointer until the
  // user scrolls back, including while the active session list moves.
  function reserveEnd(closing=0) {
    if(!stack.scrollTop && !tail) return;
    const gap=stack.scrollTop+stack.clientHeight+tail-stack.scrollHeight;
    tail=Math.max(0,Math.ceil(gap+closing));
    stack.style.setProperty('--cf-tail',tail+'px');
  }
  function holdRow(id) {
    const currentPage=drawers.get(focused)?.page;
    if(currentPage && !held) {
      held=currentPage;
      held.style.height=getComputedStyle(held).height;
    }
    const d=drawers.get(id);
    if(d && expanded.has(id)) reserveEnd(d.root.offsetHeight);
  }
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
  let menuTrigger;
  function closeActions(restore=false) {
    if(!menuTrigger) return;
    const trigger=menuTrigger;
    menuTrigger=null;
    tools.remove();
    trigger.setAttribute('aria-expanded','false');
    document.removeEventListener('pointerdown',outsideActions,true);
    document.removeEventListener('keydown',actionKey,true);
    window.removeEventListener('resize',placeActions);
    document.removeEventListener('focusin',outsideActions,true);
    if(restore===true && trigger.isConnected) trigger.focus({preventScroll:true});
  }
  // StarNet can announce a layout pass even at the same window size.
  // Keep the menu attached to the agent through those notifications.
  function placeActions() {
    const row=menuTrigger?.closest('.crew-row');
    if(!row?.isConnected || row.hidden) {closeActions();return;}
    // A background viewport can briefly report no layout rectangles.
    if(!row.getClientRects().length) return;
    const r=row.getBoundingClientRect(), rect=tools.getBoundingClientRect(), zoom=U.uiZoom();
    const x=Math.min(innerWidth-rect.width-6,r.right-rect.width);
    const y=r.bottom+rect.height+8>innerHeight?r.top-rect.height-4:r.bottom+4;
    tools.style.left=Math.max(6,x)/zoom+'px';
    tools.style.top=Math.max(6,Math.min(innerHeight-rect.height-6,y))/zoom+'px';
  }
  function outsideActions(e) {
    if(!tools.contains(e.target) && !menuTrigger.contains(e.target)) closeActions();
  }
  function actionKey(e) {
    if(e.key==='Escape') {e.preventDefault();e.stopPropagation();closeActions(true);return;}
    if(e.key==='Tab') {closeActions(true);return;}
    if(e.key!=='ArrowUp' && e.key!=='ArrowDown') return;
    e.preventDefault();e.stopPropagation();
    const items=Array.from(tools.querySelectorAll('button'));
    const i=items.indexOf(document.activeElement);
    items[(i+(e.key==='ArrowUp'?-1:1)+items.length)%items.length].focus();
  }
  function mount() {
    left=$('left');
    menu=document.createElement('nav');
    menu.id='cf-menu'; menu.setAttribute('aria-label','Rooms and conversations');
    menu.innerHTML='<div id="cf-rooms"></div>'+
      button('back','‹ Back to crew')+button('needs','Needs you');
    left.querySelector('h3').after(menu);
    access=document.createElement('div');
    access.className='cf-access';
    access.innerHTML=button('rooms','')+button('projects','','Projects and trusted folders');
    const filter=access.querySelector('[data-cf=rooms]');
    filter.setAttribute('aria-controls','cf-rooms');
    filter.innerHTML=RailIcons.svg('grid')+'<span></span>';
    access.querySelector('[data-cf=projects]').innerHTML=RailIcons.svg('folder');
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
    // Same body-level menu and keyboard behavior as session actions.
    tools.className='ws-menu';
    tools.setAttribute('role','menu');
    tools.addEventListener('click',click);
    tools.innerHTML=button('profile','Agent dossier')+button('bench','Session Overview')+button('pin','Keep open');
    for(const [key,icon] of [['bench','sessions'],['pin','pin'],['profile','person']]) {
      const item=tools.querySelector('[data-cf='+key+']');
      item.className='ws-menu-item';
      item.setAttribute('role','menuitem');
      item.insertAdjacentHTML('afterbegin','<span class="ws-menu-glyph">'+RailIcons.svg(icon)+'</span>');
    }
    rooms.before(access);
    stack.addEventListener('scroll',()=>{
      closeActions();
      if(tail && !stack.getAnimations({subtree:true}).some(a=>a.transitionProperty==='grid-template-rows')) reserveEnd();
    },{passive:true});
    stack.addEventListener('transitionend',e=>{
      if(tail && e.propertyName==='grid-template-rows') reserveEnd();
    });
    stack.addEventListener('contextmenu',e=>{
      const option=e.target.closest('[data-cf=pinned]');
      if(option) {e.preventDefault();activatePreview(option,true);}
    });
    menu.after($('ws-needs'));
    left.addEventListener('click',click,true);
    left.addEventListener('keydown',key);
    // The native click still owns waiting questions and the multi-agent
    // filter. A second click on any other open group folds just that group.
    left.addEventListener('click',event=>{
      const row=event.target.closest('#crew .crew-row');
      if(!row || mode || event.target.closest('button') ||
         (typeof CrewOrder!=='undefined' && CrewOrder.justDragged())) return;
      const id=row.dataset.agentId;
      holdRow(id);sync();
      if(row.classList.contains('asking')) {choose(id);return;}
      if(expanded.has(id)) {
        event.stopPropagation();
        expanded.delete(id);pins.delete(id);
        if(current()===id) choose(null);
        sync();return;
      }
      if(rows().length===1) {event.stopPropagation();choose(id);}
    },true);
    document.addEventListener('keydown',event=>{
      if(event.key!=='Escape'||event.defaultPrevented||!left.classList.contains('cf-on') ||
        (!mode && !waiting && rooms.hidden) || !$('screen-game').classList.contains('active') ||
        document.querySelector('#terms .term:not(.term-min-hidden)') || (event.target.closest('input,textarea,[contenteditable]') && !menu.contains(event.target) && event.target!==$('ws-search'))) return;
      if(event.target===search && !mode && search.value) return;
      event.preventDefault();event.stopPropagation();
      if(mode) back();
      else if(waiting) {waiting=false;sync();}
      else {rooms.hidden=true;menu.querySelector('[data-cf=rooms]').focus();sync();}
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
      if(row) row.scrollIntoView({block:'nearest'});
      else if(p) stack.scrollTop=p.scroll;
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
    previous={aid:current(),room:RoomScope.activeRoomId(),all:which==='find',ws:Workstreams.activeId(),scroll:stack.scrollTop};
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
    const action=b.dataset.cf, a=tools.contains(b)?menuAgent:current();
    if(action==='options') {
      e.stopPropagation();
      const id=b.closest('.crew-row').dataset.agentId;
      if(menuTrigger===b) {closeActions(true);return;}
      closeActions();
      menuTrigger=b;
      b.setAttribute('aria-expanded','true');
      menuAgent=id;
      tools.setAttribute('aria-label',name(id)+' actions');
      const pin=tools.querySelector('[data-cf=pin]');
      pin.lastChild.textContent=pins.has(id)?'Unpin chats':'Pin chats open';
      document.body.append(tools);
      document.addEventListener('pointerdown',outsideActions,true);
      document.addEventListener('keydown',actionKey,true);
      window.addEventListener('resize',placeActions);
      document.addEventListener('focusin',outsideActions,true);
      placeActions();
      tools.querySelector('button').focus({preventScroll:true});
      return;
    }
    if(tools.contains(b)) closeActions(action==='pin');
    // Let the original session owner create it, then leave the keyboard
    // in COMMS so the next keystroke goes into the new conversation.
    if(b.id==='ws-new') requestAnimationFrame(()=>$('chat-input')?.focus());
    if(action==='rooms') rooms.hidden=!rooms.hidden;
    if(action==='rename-room') { RoomScope.editRoom(b.dataset.room); return; }
    if(action==='room') {
      rooms.hidden=true;
      RoomScope.setRoom(b.dataset.room||null,{pan:true});
      menu.querySelector('[data-cf=rooms]').focus();
    }
    if(action==='projects') browse(action);
    if(action==='back') back();
    if(action==='needs') {waiting=!waiting;if(waiting)NeedsYou.render();}
    if(action==='pin' && a) {
      if(pins.has(a)) pins.delete(a);
      else {pins.add(a);expanded.add(a);}
    }
    if(action==='pinned') activatePreview(b,!!e.target.closest('.ws-kebab'));
    if(action==='older') {
      const d=drawers.get(b.closest('.cf-drawer').dataset.owner);
      d.full=!d.full;
      if(!d.full) rowFor(d.root.dataset.owner)?.scrollIntoView({block:'nearest'});
    }
    if(action==='start') start(b.closest('.cf-drawer').dataset.owner);
    if(action==='profile') {
      const row=rowFor(a); if(row) StationUI.openAgent(+row.dataset.i);
    }
    if(action==='bench' && typeof CrewBench!=='undefined') CrewBench.open(b.closest('.cf-drawer')?.dataset.owner || a);
    sync();
  }
  function focusSessions() {
    const target=$('workstreams').querySelector('[tabindex="0"]') || $('ws-new');
    target.focus({preventScroll:true});
    target.scrollIntoView({block:'nearest'});
  }
  function key(e) {
    const group=e.target.closest('.cf-drawer');
    if(group && ['ArrowDown','End','ArrowUp'].includes(e.key) && e.target.matches('.ws-row')) {
      const d=drawers.get(group.dataset.owner);
      if(d && !d.full && !d.more.hidden) {
        d.full=true;fold(d);
      }
    }
    const option=e.target.closest('[data-cf=pinned]');
    if(option && ((e.shiftKey && e.key==='F10') || e.key==='ContextMenu')) {
      e.preventDefault();activatePreview(option,true);return;
    }
    const row=e.target.closest('#crew .crew-row');
    if(!row && !(e.key==='ArrowLeft' && e.target.closest('#workstreams .ws-row') && !e.target.closest('input'))) return;
    if(mode || e.altKey || e.metaKey || e.ctrlKey) return;
    if(row && e.key==='ArrowRight') {
      choose(row.dataset.agentId);
      requestAnimationFrame(focusSessions);
    } else if(e.key==='ArrowLeft') {
      if(row && expanded.has(row.dataset.agentId)) {
        const id=row.dataset.agentId;
        expanded.delete(id);pins.delete(id);
        if(id===current()) choose(null);
        sync();
      }
      else rowFor(current())?.focus();
    } else return;
    e.preventDefault();
  }
  function paintRooms() {
    const list=RoomScope.rooms(), id=RoomScope.activeRoomId();
    const trigger=menu.querySelector('[data-cf=rooms]');
    trigger.hidden=list.length<2;
    if(trigger.hidden) rooms.hidden=true;
    const active=list.find(r=>r.id===id);
    const label=active?.name || 'All rooms';
    setText(trigger.querySelector('span'),label);
    trigger.title='Filter by room · '+label;
    trigger.setAttribute('aria-label',trigger.title);
    trigger.classList.toggle('cf-scoped',!!active);
    trigger.setAttribute('aria-expanded',String(!rooms.hidden));
    const sig=JSON.stringify([id,list.map(r=>[r.id,r.name])]);
    if(sig===roomKey) return;
    roomKey=sig;
    const pencil=typeof RailIcons!=='undefined'?RailIcons.svg('pencil'):'Edit';
    rooms.innerHTML=[{id:'',name:'All rooms'},...list].map(r=>{
      const key='<button type="button" data-cf="room" data-room="'+esc(r.id)+'" aria-pressed="'+(r.id===(id||''))+'">'+esc(r.name)+'</button>';
      return !r.id ? key : '<div class="cf-choice">'+key+'<button type="button" data-cf="rename-room" data-room="'+esc(r.id)+
        '" aria-label="Rename '+esc(r.name)+'" data-tip="Rename room">'+pencil+'</button></div>';
    }).join('');
  }
  function activatePreview(b,actions=false) {
    const w=Workstreams.get(b.dataset.session);
    if(!w) return;
    choose(b.closest('.cf-drawer').dataset.owner);
    if(!actions) {App.openWorkstream(w.id);return;}
    requestAnimationFrame(()=>{
      const row=Array.from($('workstreams').querySelectorAll('.ws-row')).find(r=>r.dataset.id===w.id);
      row?.querySelector('.ws-kebab')?.click();
    });
  }
  let trayCount=0;
  function drawer(id) {
    if(drawers.has(id)) return drawers.get(id);
    const root=document.createElement('div');
    root.className='cf-drawer';
    root.id='cf-tray-'+(++trayCount);
    root.setAttribute('role','group');
    root.dataset.owner=id;
    root.innerHTML='<div class="cf-clip"><div class="cf-page"></div></div>';
    const page=root.firstChild.firstChild;
    const more=document.createElement('button');
    more.type='button';more.dataset.cf='older';more.hidden=true;
    const bench=document.createElement('button');
    bench.type='button';bench.dataset.cf='bench';
    bench.dataset.tip='Session Overview · See chats side by side';
    bench.innerHTML=RailIcons.svg('sessions');
    root.firstChild.append(more,bench);
    const entry={root,page,more,bench};
    stack.append(root);drawers.set(id,entry);
    return entry;
  }
  // Short lists keep the rest of the crew in reach. Never fold away the
  // current session, outstanding requests, live work or a focused title.
  function fold(d) {
    const items=Array.from(d.page.querySelectorAll('.ws-row'));
    const older=items.filter((row,i)=>i>=3 && !row.matches('.sel,.renaming,:focus-within') &&
      !row.querySelector('.ws-dot:is(.working,.connecting,.needsyou,.failed,.unseen),.ws-pin,.ws-runs'));
    const folded=new Set(d.full?[]:older);
    for(const row of items) row.classList.toggle('cf-older',folded.has(row));
    d.more.hidden=!older.length;
    if(older.length) {
      setText(d.more,d.full?'Show fewer':'Show '+older.length+' more');
      d.more.setAttribute('aria-expanded',String(!!d.full));
    }
  }
  function chatTip(title,text) { return text ? title+' — '+text : title; }
  function setChatTip(row,title,text) {
    // Tooltip adopts title on first hover or keyboard focus. Keep that source
    // and the open card current without recreating a native tooltip.
    const tip=chatTip(title,text);
    const attr=row.hasAttribute('title')?'title':'data-tip';
    if(row.getAttribute(attr)!==tip) row.setAttribute(attr,tip);
    if(row.getAttribute('aria-describedby')==='station-tip') {
      const card=$('station-tip');
      if(card && !card.hidden) setText(card,tip.slice(0,Tooltip.MAX_LEN));
    }
  }
  function preview(d,mine,needs) {
    // Use the same typography and row geometry for other open agents.
    // Menus are always handed back to the real list for that agent.
    const html=mine.map(w=>{
      const text=ContextStrip.detail(w,needs), state=App.railRowState(w);
      const stamped=state.meta && text.endsWith(' · '+state.meta);
      const sel=w.id===Workstreams.activeId();
      return '<button type="button" class="ws-row'+(sel?' sel':'')+(stamped?' cf-stamped':'')+
        '" data-cf="pinned" data-session="'+esc(w.id)+'"'+(sel?' aria-current="true"':'')+
        // A settled chat shows one line: its preview rides the hover tip.
        ' title="'+esc(chatTip(App.sessionDisplayName(w),text))+'">'+
        '<span class="'+state.dot+'"></span><span class="ws-title">'+esc(App.sessionDisplayName(w))+'</span>'+
        (w.pinned?'<span class="ws-pin">'+RailIcons.svg('pin')+'</span>':'')+
        '<span class="ws-meta">'+esc(state.meta)+'</span><span class="ws-kebab" title="Session actions"></span>'+
        (text?'<span class="cf-detail">'+esc(text)+'</span>':'')+'</button>';
    }).join('') || button('start','+ New chat');
    if(d.html!==html) {
      const focus=d.page.contains(document.activeElement)?document.activeElement.dataset.session:null;
      d.page.innerHTML=html;d.html=html;
      if(focus) Array.from(d.page.children).find(b=>b.dataset.session===focus)?.focus({preventScroll:true});
    }
  }
  function paintDrawers(groups,selected,needs) {
    const wrap=$('ws-wrap');
    const host=selected && !mode?selected.dataset.agentId:null;
    if(focused!==host) {
      const old=drawers.get(focused);
      if(old) old.page.classList.remove('cf-live');
      if(!host) stack.append(wrap);
      else {
        const next=drawer(host);
        next.page.classList.add('cf-live');
        next.page.replaceChildren(wrap);
        next.html=null;
      }
      focused=host;
    }
    for(const [id,group] of groups) {
      const d=drawer(id);
      d.root.style.order=group.index;
      const label='Session Overview for '+name(id);
      if(d.bench.getAttribute('aria-label')!==label) d.bench.setAttribute('aria-label',label);
      if(id!==host && !mode) {preview(d,group.mine,needs);fold(d);}
      d.root.inert=false;
      if(!d.root.classList.contains('cf-open')) {
        // Establish the folded frame only on a real open, never on
        // repaint, tab restore or a temporary change of viewport.
        void d.root.offsetHeight;
        d.root.classList.add('cf-open');
      }
    }
    for(const [id,d] of drawers) if(!groups.has(id)) {
      if(d.root.classList.contains('cf-open')) {
        // Populate a closing group after the real list changes owners.
        if(!d.page.childElementCount && d.last) {preview(d,d.last,needs);fold(d);}
        d.root.inert=true;
        d.root.classList.remove('cf-open');
        const clear=()=>{
          if(d.root.inert && drawers.get(id)===d) {d.root.remove();drawers.delete(id);}
        };
        Promise.allSettled(d.root.getAnimations().map(anim=>anim.finished)).then(clear);
      }
    }
    for(const [id,group] of groups) drawers.get(id).last=group.mine;
  }
  function markOverseer(row) {
    if(row.dataset.agentId!=='agent' || row.querySelector('.cf-crown')) return;
    const label=row.querySelector('.crew-nm');
    if(!label) return;
    const crown=document.createElement('span');
    crown.className='cf-crown';
    crown.dataset.tip='Station Overseer · Available in every room';
    crown.setAttribute('aria-hidden','true');
    crown.innerHTML=RailIcons.svg('crown');
    label.after(crown);
    row.setAttribute('aria-description','Station Overseer. Available in every room.');
  }
  function render() {
    if(typeof App==='undefined'||!$('screen-game')?.classList.contains('active')||!$('crew')||!$('ws-wrap')) return;
    if(!left) mount();
    if(menuTrigger && !menuTrigger.isConnected) closeActions();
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
    const nextScope=RoomScope.activeRoomId()||'';
    if(!mode && nextScope!==scope) {
      tail=0;stack.style.removeProperty('--cf-tail');
      for(const id of expanded) if(!pins.has(id)) expanded.delete(id);
      scope=nextScope;
    }
    const group=new Map(), list=Workstreams.list(), filtered=list.filter(w=>RoomScope.strictlyInRoom(w));
    const shown=rows().filter(r=>!r.hidden && (!openSearch || r.getClientRects().length));
    const selected=shown.find(r=>r.dataset.agentId===aid);
    if(selected && !mode) expanded.add(aid);
    left.classList.toggle('cf-expanded',!!selected);
    shown.forEach((row,i)=>{
      const id=row.dataset.agentId, n=row.hasAttribute('data-rs-overseer')?0:i+1;
      const mine=(id==='agent'?list:filtered).filter(w=>App.railHasAgent(w,id));
      const alert=needs.some(q=>q.aid===id || (q.wsId && mine.some(w=>w.id===q.wsId)));
      row.style.order=n*2;
      markOverseer(row);
      let badge=row.querySelector('.cf-count');
      if(!badge) {badge=document.createElement('span');badge.className='cf-count';badge.setAttribute('aria-hidden','true');row.append(badge);}
      const open=expanded.has(id);
      setText(badge,(alert?'? ':'')+mine.length+(pins.has(id)?' ◆':''));
      badge.classList.toggle('cf-pinned',pins.has(id));
      badge.classList.toggle('cf-alert',alert);
      row.setAttribute('aria-expanded',String(open));
      if(!row.querySelector('[data-cf=options]')) {
        row.insertAdjacentHTML('beforeend',button('options','',name(id)+' actions'));
        const options=row.querySelector('[data-cf=options]');
        options.setAttribute('aria-haspopup','true');
        // Keep key activation on the menu button, before the parent row handles Enter.
        options.addEventListener('keydown',event=>event.stopPropagation());
        const portrait=row.querySelector('.crew-portrait');
        if(portrait && row.querySelector('.crew-grip')) portrait.dataset.tip='Drag to reorder · Alt+Up / Alt+Down';
      }
      // The row is a button. Keep interactive chats outside it, but
      // expose one disclosure and its tray to assistive technology.
      if(open) {
        const tray=drawer(id).root;
        tray.setAttribute('aria-label','Chats with '+name(id));
        row.setAttribute('aria-controls',tray.id);
        group.set(id,{mine,index:n*2+1});
      } else row.removeAttribute('aria-controls');
    });
    paintDrawers(group,selected,needs);
    // Move the original control. The walkthrough, keyboard and COMMS owner
    // all need the very same New action even when the rail is collapsed.
    const add=$('ws-new'), dock=mode ? $('ws-addproject').parentNode : access;
    if(add.parentNode!==dock) dock.append(add);
    if(mode) delete add.dataset.cf;
    else add.dataset.cf=selected?'write':'new';
    const label=selected && !mode?'New chat with '+name(aid):'New chat';
    add.title=label;
    add.setAttribute('aria-label',label);
    setText(add,'+');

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
        setChatTip(row,Workstreams.titleOf(w),text);
        // The file preview can already include this exact relative time.
        const age=row.querySelector('.ws-meta')?.textContent;
        row.classList.toggle('cf-stamped',!!age && text.endsWith(' · '+age));
      }
    }
    const live=drawers.get(focused);
    if(live) fold(live);
    if(held) {held.style.removeProperty('height');held=null;}
    if(typeof CrewBench!=='undefined') CrewBench.refresh(needs);
  }
  return {sync,talk,attention,start,choose,found,reveal,nested:()=>!!left && !mode};
})();
