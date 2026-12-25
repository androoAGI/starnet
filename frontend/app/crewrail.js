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
  // An agent the Commander closed stays closed, also after a restart: its card is its head alone until it is opened again.
  // One nobody touched rests: live work and what waits on the Commander still stand under it.
  // One left open, or whose chats are pinned open, is as lasting: it stands open again after a restart.
  const SHUT='starnet.crewrail.shut', PINS='starnet.crewrail.pins', OPEN='starnet.crewrail.open', shut=new Set();
  for(const [key,into] of [[SHUT,shut],[PINS,pins],[OPEN,expanded]]) try {for(const id of JSON.parse(localStorage.getItem(key) || '[]')) if(typeof id==='string') into.add(id);} catch(_) {}
  for(const id of pins) expanded.add(id);
  function keepShut() {try {localStorage.setItem(SHUT,JSON.stringify([...shut].slice(-200)));localStorage.setItem(PINS,JSON.stringify([...pins].slice(-200)));localStorage.setItem(OPEN,JSON.stringify([...expanded].slice(-200)));} catch(_) {}}
  function openCard(id) {const was=expanded.has(id);expanded.add(id);if(shut.delete(id) || !was) keepShut();}
  function closeCard(id) {
    expanded.delete(id);pins.delete(id);shut.add(id);keepShut();
    if(anchor?.id===id) anchor=null;
    came='';
    if(current()===id) choose(null);
    sync();
  }
  // The chat in COMMS, and the one opened since its agent was last folded by hand: a hand-folded card lists that one and nothing else.
  let read, came='';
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
      '<button type="button" data-cf="back" aria-label="Back to crew">‹<span> Back to crew</span></button>';
    left.querySelector('h3').after(menu);
    access=document.createElement('div');
    access.className='cf-access';
    access.innerHTML=button('rooms','')+button('projects','','Projects and trusted folders');
    const filter=access.querySelector('[data-cf=rooms]');
    filter.setAttribute('aria-controls','cf-rooms');
    filter.innerHTML=RailIcons.svg('grid')+'<span></span>';
    access.querySelector('[data-cf=projects]').innerHTML=RailIcons.svg('folder');
    // Keep the real crew cards above matching chats in the same scroll area.
    const search=$('ws-search'), box=$('ws-rail-search');
    box.after($('ws-search-results'));
    access.prepend(box);
    // Keep a single real placeholder, sized to the space left after the
    // magnifier and the folder / new chat keys when the rail is resized.
    search.placeholder='Search';
    if(typeof ResizeObserver==='function') new ResizeObserver(([entry])=>{
      const width=entry.contentRect.width;
      const hint=width>=165?'Search agents & chats':width>=110?'Agents & chats':'Search';
      if(search.placeholder!==hint) search.placeholder=hint;
    }).observe(search);
    search.addEventListener('click',()=>{ if(!mode) browse('find'); });
    search.addEventListener('input',()=>{
      if(!mode && search.value.trim()) browse('find');
      else if(mode==='find' && !search.value.trim()) back(null,true);
      if(mode==='find') {stack.scrollTop=0;sync();}
    },true);
    search.addEventListener('keydown',e=>{
      if(e.key!=='ArrowDown' || mode!=='find' || !search.value.trim()) return;
      const first=$('crew').querySelector('.crew-row:not([hidden])') || $('ws-search-results').querySelector('.ws-search-hit');
      if(first) {e.preventDefault();first.focus();}
    });
    rooms=$('cf-rooms');
    stack=document.createElement('div');
    stack.id='cf-stack';
    $('crew').before(stack);
    stack.append($('crew'),$('ws-wrap'));
    // Keep the project heading and its real Add key beside Back, outside the scrolling folders.
    menu.append($('ws-wrap').querySelector('.ws-head'));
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
      const row=e.target.closest(CHAT);
      if(row) {e.preventDefault();chatMenu(row,e);}
    });
    menu.after($('ws-needs'));
    left.addEventListener('click',click,true);
    left.addEventListener('keydown',key);
    left.addEventListener('keydown',e=>{
      if((e.key==='Enter' || e.key===' ') && e.target.matches('#workstreams .ws-row[data-id]')) historyDecision(e);
    },true);
    // The portrait always controls history, even during a live question.
    left.addEventListener('click',event=>{
      const row=event.target.closest('#crew .crew-row');
      if(!row || mode==='projects' || event.target.closest('button') ||
         (typeof CrewOrder!=='undefined' && CrewOrder.justDragged())) return;
      const id=row.dataset.agentId;
      if(mode==='find') {
        event.stopPropagation();
        back(null,true);
        if(!RoomScope.showsAgent(id)) RoomScope.setRoom(null,{pan:false});
        // Let a room change reset its old drawers before opening the match.
        requestAnimationFrame(()=>{
          pick(id);
          rowFor(id)?.focus();
        });
        return;
      }
      holdRow(id);sync();
      event.stopPropagation();
      if(expanded.has(id)) {closeCard(id);return;}
      // The gold "needs your OK" card lands on the question itself, not only on the list it stands in.
      const asks=row.classList.contains('asking') && App.waitingSessionOf(id);
      pick(id);
      if(asks && asks!==Workstreams.activeId()) {picking=true;try {App.openWorkstream(asks);} finally {picking=false;sync();}}
      unfoldInSight(id);
    },true);
    document.addEventListener('keydown',event=>{
      if(event.key!=='Escape'||event.defaultPrevented||!left.classList.contains('cf-on') ||
        (onTop() && !menu.contains(event.target) && event.target!==$('ws-search')) ||
        (!mode && !waiting && rooms.hidden) || !$('screen-game').classList.contains('active') ||
        document.querySelector('#terms .term:not(.term-suspended)') || (event.target.closest('input,textarea,[contenteditable]') && !menu.contains(event.target) && event.target!==$('ws-search'))) return;
      if(event.target===search && !mode && search.value) return;
      event.preventDefault();event.stopPropagation();
      if(!rooms.hidden) {rooms.hidden=true;menu.querySelector('[data-cf=rooms]').focus();sync();}
      else if(mode) back();
      else {waiting=false;sync();}
    },true);
    new MutationObserver(sync).observe($('crew'),{childList:true});
    rooms.hidden=true;
    left.classList.add('cf-on');
    if(typeof CrewJobs!=='undefined') CrewJobs.init();
  }
  /* Escape closes the thing on top, and this panel's own step back comes last. The listener above sees the key before every other
     one, so whatever is open over the station is named here and keeps the key (its own Escape is a plain bubble listener).
     A key pressed in this panel's own menu or search stays this panel's. */
  function onTop() {
    return !!menuTrigger || $('screen-game').classList.contains('cinema') || typeof Build!=='undefined' && Build.isOpen() ||
      typeof VoiceLive!=='undefined' && VoiceLive.isActive() || typeof Voice!=='undefined' && Voice.inVoiceMode() ||
      !!document.querySelector('#model-dock:not([hidden]),#gd-agent-menu:not([hidden]),.wg-pop,.bb-group.open,.lw-card,.comms-lightbox,' +
        '.ws-menu:not(#cf-tools),#gc-modes:not([hidden]),#gc-mentions:not([hidden])');
  }
  function choose(aid) {
    if(aid!==current()) App.filterRailByAgent(aid,true);
    else sync();
  }
  function pick(aid) {openCard(aid);choose(aid);}
  // A card pressed at the lower edge opened below it, and nothing seemed to happen: its first chats come into view.
  function unfoldInSight(id) {
    requestAnimationFrame(()=>requestAnimationFrame(()=>{
      const d=drawers.get(id), row=rowFor(id);
      if(!d || !row || !expanded.has(id)) return;
      const view=stack.getBoundingClientRect(), top=row.getBoundingClientRect(), under=view.bottom-top.bottom, want=Math.min(top.height*3,d.root.scrollHeight*U.uiZoom());
      if(under<want) stack.scrollTop+=Math.min(want-under,Math.max(0,top.top-view.top))/U.uiZoom();
    }));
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
    const p=previous, active=Workstreams.active(), finding=mode==='find';
    const go=picked || (p && p.ws!==active?.id ? active : null);
    previous=null;
    mode=''; waiting=false;
    const search=$('ws-search');
    if(search?.value) {search.value='';search.dispatchEvent(new Event('input'));}
    App.setRailView('sessions');
    if(go) reveal(go);
    else if(p?.aid && RoomScope.showsAgent(p.aid)) choose(p.aid);
    App.refreshRail(); sync();
    requestAnimationFrame(()=>{
      const row=!quiet && go && $('workstreams').querySelector('.ws-row.sel');
      if(!quiet) (row || (p?.all ? $('ws-search') : access.querySelector('[data-cf=projects]'))).focus({preventScroll:true});
      if(row) row.scrollIntoView({block:'nearest'});
      else if(p && !(quiet && go)) stack.scrollTop=p.scroll;   // an emptied search box gives the list back where it was
      if(p && !row && !quiet) requestAnimationFrame(()=>{stack.scrollTop=p.scroll;});   // and once more when the cards stand again: a list still short cut it off
    });
  }
  // Another room: its cards start folded, except the ones pinned open.
  function rescope() {
    const next=RoomScope.activeRoomId()||'';
    if(next===scope) return;
    anchor=null;
    for(const d of drawers.values()) d.extra=false;
    tail=0;stack.style.removeProperty('--cf-tail');
    if(scope!==undefined) {for(const id of expanded) if(!pins.has(id)) expanded.delete(id);keepShut();}   // (undefined: StarNet just opened)
    scope=next;
  }
  // Open the very same stream, including shares and delegated results.
  function reveal(w,aid=w.agentId || 'agent') {
    if(mode) back(w,true);
    // The room changes first: it folds every card, also the one opened here.
    if(!RoomScope.showsAgent(aid) || !RoomScope.belongsToRoom(w)) {RoomScope.setRoom(null,{pan:false});rescope();}
    openCard(aid);choose(aid);
  }
  // A new agent joins at the end of the list, below what a full crew shows: its card is opened and brought into view.
  function arrived(w,aid) {
    if(!left?.classList.contains('cf-on')) return;
    reveal(w,aid);
    requestAnimationFrame(()=>requestAnimationFrame(()=>rowFor(aid)?.scrollIntoView({block:'center'})));
  }
  function found(id) {
    const w=Workstreams.get(id);
    if(mode && w && Workstreams.activeId()===id) back(w);
  }
  // Looking for something is not a room choice. The selected room stays, and
  // with it whatever is open in Work. The box searches every agent and all
  // their chats, whoever's row is open (Andrew 12-24). That row is back after.
  function browse(which) {
    const aid=current(), find=which==='find';
    previous={aid,all:find,ws:Workstreams.activeId(),scroll:stack.scrollTop};
    mode=which; rooms.hidden=true; waiting=false;
    App.setRailView(find?'sessions':'projects');
    App.refreshRail(); sync();
    requestAnimationFrame(()=>{ if(which==='find') $('ws-search').focus(); });
  }
  function start(aid) {
    if(mode) back(null,true);
    if(aid && !RoomScope.showsAgent(aid)) RoomScope.setRoom(RoomScope.roomOfAgent(aid),{pan:true});
    if(aid) {openCard(aid);choose(aid);}
    $('ws-new').click(); $('chat-input')?.focus();
  }
  // The existing history row takes the first decision. Any additional questions
  // in the same conversation retain their own one-click destinations.
  function historyDecision(e) {
    if(mode || e.target.closest('.ws-kebab,input,textarea,[contenteditable]')) return false;
    const row=e.target.closest('.cf-page .ws-row[data-id],.cf-page [data-cf=pinned]');
    if(!row) return false;
    const id=row.closest('.cf-drawer')?.dataset.owner;
    const item=drawers.get(id)?.linked?.get(row.dataset.id || row.dataset.session);
    if(!item) return false;
    e.preventDefault();e.stopPropagation();
    openChatItem(id,item,0);
    return true;
  }
  function click(e) {
    if(historyDecision(e)) return;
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
      // This key goes away when pressed. Leave the keyboard in the search.
      if(e.target.closest('#ws-agent-filter')) requestAnimationFrame(()=>$('ws-search').focus({preventScroll:true}));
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
    if(b.id==='ws-new') {
      if(a) openCard(a);
      requestAnimationFrame(()=>{
        // With every agent closed, the new chat stands under its agent as the open one: it had no row anywhere.
        const w=Workstreams.active(), owner=w && (w.agentId || 'agent');
        if(!a && !mode && owner && rowFor(owner)) {
          if(shut.delete(owner)) keepShut();
          anchor={key:'chat:'+w.id,wsId:w.id,title:App.sessionDisplayName(w),state:'read',id:owner,slot:0};sync();
        }
        $('chat-input')?.focus();
      });
    }
    if(action==='rooms') rooms.hidden=!rooms.hidden;
    if(action==='rename-room') { RoomScope.editRoom(b.dataset.room); return; }
    if(action==='room') {
      rooms.hidden=true;
      RoomScope.setRoom(b.dataset.room||null,{pan:true});
      menu.querySelector('[data-cf=rooms]').focus();
    }
    if(action==='projects') browse(action);
    if(action==='back') back();
    if((action==='activity' || action==='pinned') && e.target.closest('.ws-kebab')) {chatMenu(b);return;}
    if(action==='activity') {openActivity(b);return;}
    if(action==='pin' && a) {
      if(pins.has(a)) pins.delete(a);
      else {pins.add(a);openCard(a);}
      keepShut();
    }
    if(action==='pinned' && e.target.closest('.ws-runs')) {showRuns(b);return;}
    if(action==='pinned') activatePreview(b);
    if(action==='older') {
      const d=drawers.get(b.closest('.cf-drawer').dataset.owner);
      if(d.root.classList.contains('cf-peek')) { d.extra=!d.extra;sync();return; }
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
    const chat=e.target.closest(CHAT);
    if(chat && ((e.shiftKey && e.key==='F10') || e.key==='ContextMenu')) {e.preventDefault();chatMenu(chat);return;}
    const activity=e.target.closest('[data-cf=activity],.cf-peek [data-cf=older]');
    if(activity) {activityKey(e,activity);return;}
    const row=e.target.closest('#crew .crew-row');
    if(!row && !(e.key==='ArrowLeft' && e.target.closest('#workstreams .ws-row') && !e.target.closest('input'))) return;
    if(mode || e.altKey || e.metaKey || e.ctrlKey) return;
    if(row && e.key==='ArrowRight') {
      pick(row.dataset.agentId);
      requestAnimationFrame(focusSessions);
    } else if(e.key==='ArrowLeft') {
      if(row && expanded.has(row.dataset.agentId)) closeCard(row.dataset.agentId);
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
    trigger.title=active?'Only the agents of '+label+' are listed · press to choose a room or all of them':'Filter by room · '+label;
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
        '" aria-label="Room settings for '+esc(r.name)+'" data-tip="Room settings">'+pencil+'</button></div>';
    }).join('');
  }
  function activatePreview(b) {
    const w=Workstreams.get(b.dataset.session);
    if(!w) return;
    choose(b.closest('.cf-drawer').dataset.owner);
    App.openWorkstream(w.id);
  }
  // Every row that is a chat has the chat's own actions, wherever it stands: rename, pin, export, archive, delete.
  const CHAT='.cf-page > button.ws-row[data-session]';
  function chatMenu(b,at) {
    const key=b.querySelector('.ws-kebab'), r=(key || b).getBoundingClientRect();
    App.sessionMenu(b.dataset.session || b.dataset.id,at?at.clientX:r.left,at?at.clientY:r.bottom+2,b);
  }
  // A search result and a tile of Session Overview are chats too: the right button and the menu key open the same actions there.
  const ELSEWHERE='.ws-search-hit[data-id],.cb-tile[data-session]';
  document.addEventListener('contextmenu',e=>{
    const chat=e.target.closest?.(ELSEWHERE);
    if(chat && !e.target.closest('input')) {e.preventDefault();chatMenu(chat,e.clientX || e.clientY?e:null);}
  });
  document.addEventListener('keydown',e=>{
    const chat=((e.shiftKey && e.key==='F10') || e.key==='ContextMenu') && e.target.closest?.(ELSEWHERE);
    if(chat) {e.preventDefault();chatMenu(chat);}
  });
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
    const feed=document.createElement('div');
    feed.className='cf-page cf-activity';feed.hidden=true;page.before(feed);
    // What the disclosure reveals unfolds below it, so the key that opened it is still under the pointer to close it.
    const rest=document.createElement('div');
    rest.className='cf-page cf-activity cf-rest';rest.hidden=true;more.after(rest);
    const entry={root,page,more,bench,feed,rest,items:[]};
    stack.append(root);drawers.set(id,entry);
    return entry;
  }
  // Short lists keep the rest of the crew in reach. Never fold away the
  // current session, outstanding requests, live work or a focused title.
  function fold(d) {
    const items=Array.from(d.page.querySelectorAll('.ws-row:not(.proj-row)'));   // the page also holds the hidden Projects list
    // An archived chat is only in the list because its own line was pressed: it is never folded away behind a second one.
    const older=items.filter((row,i)=>i>=3 && !row.matches('.sel,.renaming,.archived,:focus-within') &&
      !d.tags?.has(row.dataset.id || row.dataset.session) &&
      !row.querySelector('.ws-dot:is(.working,.connecting,.needsyou,.failed,.unseen),.ws-pin,.ws-runs'));
    const folded=new Set(d.full?[]:older);
    for(const row of items) row.classList.toggle('cf-older',folded.has(row));
    // Tab enters the list at one row. It is never one that is folded away.
    const stops=items.filter(row=>row.tabIndex===0 && row.dataset.id), first=items.find(row=>!folded.has(row));
    if(first && stops.length) {
      for(const row of stops) if(folded.has(row)) row.tabIndex=-1;
      if(!stops.some(row=>row.tabIndex===0)) first.tabIndex=0;
    }
    d.more.hidden=!older.length;
    if(older.length) {
      setText(d.more,d.full?'Show fewer':'Show '+older.length+' more');
      d.more.setAttribute('aria-expanded',String(!!d.full));
    }
  }
  // The keyboard walks into the folded part: show it before the focus moves there.
  function reach(row) {
    const d=row.classList.contains('cf-older') && drawers.get(row.closest('.cf-drawer')?.dataset.owner);
    if(d) {d.full=true;fold(d);}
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
    // The runs of a schedule are one row, as in the agent's own list: eight rows became ninety-six when another agent was opened.
    const runs=new Map(), live=w=>App.railRowState(w).busy || !!d.tags?.has(w.id);
    const shown=Workstreams.railGroups(mine,{view:'all',activeId:Workstreams.activeId(),urgent:mine.filter(live).map(w=>w.id)}).flatMap(item=>{
      if(item.type==='session') return [item.w];
      const list=App.railRunRows(item.visible);
      if(item.rows.length>1) runs.set(list[0].id,item.rows.length);
      return list;
    });
    const html=shown.map(w=>{
      const text=ContextStrip.detail(w,needs), state=App.railRowState(w);
      const stamped=state.meta && text.endsWith(' · '+state.meta);
      const sel=w.id===Workstreams.activeId();
      return '<button type="button" class="ws-row'+(sel?' sel':'')+(stamped?' cf-stamped':'')+
        '" data-cf="pinned" data-session="'+esc(w.id)+'"'+(sel?' aria-current="true"':'')+
        // A settled chat shows one line: its preview rides the hover tip.
        ' title="'+esc(chatTip(App.sessionDisplayName(w),text))+'">'+
        '<span class="'+state.dot+'"></span><span class="ws-title">'+esc(App.sessionDisplayName(w))+'</span>'+
        (runs.has(w.id)?'<span class="ws-runs" title="Show every run">'+runs.get(w.id)+' runs</span>':'')+
        (d.tags?.has(w.id)?'<span class="cf-state">'+esc(d.tags.get(w.id))+'</span>':'')+
        (w.pinned?'<span class="ws-pin">'+RailIcons.svg('pin')+'</span>':'')+
        '<span class="ws-meta">'+esc(state.meta)+'</span><span class="ws-kebab" title="Chat options"></span>'+
        (text?'<span class="cf-detail">'+esc(text)+'</span>':'')+'</button>';
    }).join('') || button('start','+ New chat');
    if(d.html!==html) {
      const focus=d.page.contains(document.activeElement)?document.activeElement.dataset.session:null;
      d.page.innerHTML=html;d.html=html;
      if(focus) Array.from(d.page.children).find(b=>b.dataset.session===focus)?.focus({preventScroll:true});
    }
  }
  // The run count under another open agent: that agent's own list opens, with this schedule's runs unfolded.
  function showRuns(b) {
    const id=b.dataset.session;
    choose(b.closest('.cf-drawer').dataset.owner);
    $('workstreams').querySelector('.ws-row[data-id="'+CSS.escape(id)+'"] .ws-runs[aria-expanded="false"]')?.click();
    sync();
  }
  let anchor, picking=false;
  function openActivity(b) {
    const id=b.closest('.cf-drawer').dataset.owner;
    const d=drawers.get(id), row=d?.items.find(x=>x.key===b.dataset.activity);
    if(!row) return;
    const slot=d.items.indexOf(row);
    if(row.job) {
      if(row.state==='read' && CrewJobs.viewing(row.job)) return;
      if(b.getAttribute('aria-busy')==='true') return;
      b.setAttribute('aria-busy','true');
      CrewJobs.open(row.job).then(ok=>{
        if(ok) anchor={...row,id,slot};
        else StationUI.notify('That run changed. Check its latest status in Work.','warn');
      }).catch(()=>StationUI.notify('Could not open that run. Try again in Work.','warn'))
        .finally(()=>{b.removeAttribute('aria-busy');sync();});
      return;
    }
    openChatItem(id,row,slot);
  }
  function openChatItem(id,row,slot) {
    const ws=row.wsId && Workstreams.get(row.wsId);
    picking=true;
    try {
      if(row.need) {
        // A late click must not answer a different prompt or open an unrelated chat.
        if(!NeedsYou.openKey(row.need)) return;
      } else if(ws) App.openWorkstream(ws.id);
      else return;
      if(ws && Workstreams.activeId()===ws.id) {
        if(App.railHasAgent(ws,id)) choose(id);
        anchor={...row,id,slot};
      }
    } finally { picking=false; sync(); }
  }
  function activityKey(e,b) {
    if(e.altKey || e.ctrlKey || e.metaKey) return;
    const keys=['ArrowUp','ArrowDown','Home','End','ArrowLeft'];
    if(!keys.includes(e.key)) return;
    // One walk through the tray, in the order it is read: the rows, their disclosure, what it revealed.
    const list=Array.from(b.closest('.cf-clip').querySelectorAll('[data-cf=activity],[data-cf=older]:not([hidden])')), index=list.indexOf(b);
    const head=rowFor(b.closest('.cf-drawer').dataset.owner);
    e.preventDefault();
    if(e.key==='ArrowLeft' || (index===0 && e.key==='ArrowUp')) head?.focus();
    else list[e.key==='Home'?0:e.key==='End'?list.length-1:index+(e.key==='ArrowUp'?-1:1)]?.focus();
  }
  // One word for a row wherever it stands: what a wait wants, or how its work stands.
  const words={working:'Live',connecting:'Connecting',ready:'Ready',new:'New',needs:'',failed:'Failed',read:''};
  function wordOf(r) {
    // Live work wears its running clock, as the chat's own row does. The rail's one-second beat keeps it moving.
    if(r.state==='working' && !r.job && r.wsId) {
      const w=Workstreams.get(r.wsId), state=w && App.railRowState(w);
      if(state?.busy && state.meta) return state.meta;
    }
    return (r.state==='needs'?r.tag || r.label:(r.state==='ready' || r.state==='failed') && r.word) || words[r.state] || '';
  }
  function activityRows(d,group) {
    const {items,open}=group;
    if(open) d.extra=false;
    const data=open?{rows:items}:CrewActivity.page(items,anchor?.id===group.id?anchor:null,d.extra);
    d.items=data.rows;
    d.root.classList.toggle('cf-peek',!open);
    d.page.hidden=!open;
    d.bench.hidden=!open;
    // At rest the first rows stand above the disclosure. In full history every one of them stands above the chats.
    const cut=open?data.rows.length:data.cut;
    d.feed.hidden=!data.rows.length;
    d.rest.hidden=data.rows.length<=cut;
    if(!open) {
      if(!data.more) d.extra=false;
      d.more.hidden=!data.more;
      setText(d.more,data.more);
      d.more.setAttribute('aria-expanded',String(!!d.extra));
    }
    // Patch by identity. A heartbeat or changing tool label cannot replace a pressed key.
    const old=new Map([...d.feed.children,...d.rest.children].map(b=>[b.dataset.activity,b]));
    const focus=[d.feed,d.rest].some(f=>f.contains(document.activeElement)) && document.activeElement;
    data.rows.forEach((r,i)=>{
      let b=old.get(r.key);
      if(!b) {
        b=document.createElement('button');
        b.type='button';b.dataset.cf='activity';b.dataset.activity=r.key;
        b.innerHTML='<span class="ws-dot" aria-hidden="true"></span><span class="ws-title"></span><span class="cf-state"></span><span class="cf-detail"></span>';
      }
      old.delete(r.key);
      const chat=r.wsId && Workstreams.get(r.wsId)?r.wsId:'';
      if((b.dataset.session || '')!==chat) {
        if(chat) b.dataset.session=chat; else delete b.dataset.session;
        b.querySelector('.ws-kebab')?.remove();
        if(chat) b.insertAdjacentHTML('beforeend','<span class="ws-kebab" title="Chat options"></span>');
      }
      const pin=b.querySelector('.ws-pin');
      if(pin && !r.pinned) pin.remove();
      else if(!pin && r.pinned) b.children[2].insertAdjacentHTML('afterend','<span class="ws-pin">'+RailIcons.svg('pin')+'</span>');
      const selected=!!(r.selected || r.reading) || (open && anchor?.id===group.id && anchor.key===r.key);
      // The fast beat belongs to an ask on a timer. A build waiting for its review keeps a steady lamp.
      const dot=({needs:r.urgent?(r.tag==='Approval'?'needsyou approval':'needsyou reply'):'needsyou filed',ready:'unseen',new:'unseen',read:'seen'})[r.state] || r.state;
      const cls='ws-row'+(selected?' sel':'')+(r.state==='needs'?' attn':'');
      if(b.className!==cls) b.className=cls;
      if(selected) b.setAttribute('aria-current','true'); else b.removeAttribute('aria-current');
      if(b.firstChild.className!=='ws-dot '+dot) b.firstChild.className='ws-dot '+dot;
      const generic=/^(working|thinking|connecting)(?:[.]+|\u2026)?$/i.test(r.detail || '');
      const detail=r.detail && r.detail!==r.title && !generic?r.detail:'';
      const terse=r.state==='needs'||r.state==='working'||r.state==='failed';
      setText(b.children[1],r.title);
      // The right edge says one thing: what a wait wants, how work stands, or how old a settled chat is (its lamp says it is new).
      const settled=r.state==='new'||r.state==='read';
      const word=wordOf(r);
      setText(b.children[2],settled?App.railRelTime(Workstreams.get(r.wsId)?.lastActiveAt || r.at):word);
      const more=b.querySelector('.cf-detail');
      setText(more,terse && !r.said && detail!==word?detail:'');
      more.hidden=!more.textContent;
      // Spoken, a live chat is "Live": a name that changed every second would be read out every second.
      const label=[r.title,r.label || (r.state==='working' ? words.working : word),detail].filter(Boolean).join(' · ');
      if(b.getAttribute('aria-label')!==label) b.setAttribute('aria-label',label);
      setChatTip(b,r.title,detail);
      const feed=i<cut?d.feed:d.rest, at=i<cut?i:i-cut;
      if(feed.children[at]!==b) feed.insertBefore(b,feed.children[at] || null);
    });
    for(const b of old.values()) b.remove();
    if(focus && document.activeElement!==focus) (focus.isConnected?focus:rowFor(group.id))?.focus({preventScroll:true});
  }
  function paintDrawers(groups,selected,needs) {
    const wrap=$('ws-wrap');
    const host=selected && !mode && expanded.has(selected.dataset.agentId)?selected.dataset.agentId:null;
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
      d.linked=group.linked;d.tags=group.tags;
      activityRows(d,group);
      if(group.open && id!==host && !mode) {preview(d,group.mine,needs);fold(d);}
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
        if(!d.page.hidden && !d.page.childElementCount && d.last) {preview(d,d.last,needs);fold(d);}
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
  // Spoken after an agent's name: the Overseer's role, and what its folded card keeps to itself.
  function describe(row,told) {
    const text=[row.dataset.agentId==='agent'?'Station Overseer. Available in every room.':'',told].filter(Boolean).join(' ');
    if((row.getAttribute('aria-description') || '')===text) return;
    if(text) row.setAttribute('aria-description',text); else row.removeAttribute('aria-description');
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
    // One piece with the name, so the crown gives way to it without pushing the live clock down.
    const who=document.createElement('span');
    who.className='cf-who';
    label.before(who);
    who.append(label,crown);
  }
  let summary='';
  function updateSummary(activity) {
    // WAITING is what NEEDS YOU and the bell count, failed work included, for the rooms in view: 1 WAITING beside their 5 read as a mistake.
    let live=0, waiting=0;
    for(const items of activity.values()) for(const item of items) {
      if(item.state==='needs' || (item.state==='failed' && item.need)) waiting++;
      if(item.state==='working') live++;
    }
    const text=live || waiting ? '<span class="pos">'+live+' LIVE</span>'+
      (waiting?'<span class="dim">'+waiting+' WAITING</span>':'') : '';
    if(text===summary) return;
    summary=text;
    const sum=$('crew-sum');
    if(sum && text) sum.innerHTML=text;
  }
  function render() {
    if(typeof App==='undefined'||!$('screen-game')?.classList.contains('active')||!$('crew')||!$('ws-wrap')) return;
    if(!left) mount();
    if(menuTrigger && !menuTrigger.isConnected) closeActions();
    if(document.querySelector('.ws-rename:not([readonly])')) return;   // a chat's name is being typed: its row stays put until it is done
    const active=Workstreams.active(), aid=current();
    const searching=mode==='find' && !!$('ws-search').value.trim();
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
    left.classList.toggle('cf-searching',searching);
    left.classList.toggle('cf-projects',mode==='projects');
    setText(left.querySelector('h3').firstChild,mode==='projects'?'PROJECTS':'CREW');   // one head for both lists
    left.classList.toggle('cf-wait',waiting);
    menu.querySelector('[data-cf=back]').hidden=!mode;
    // A result whose chat was renamed or deleted (from its own options, or elsewhere) is looked up again.
    if(searching && Array.from($('ws-search-results')?.querySelectorAll('.ws-search-hit[data-id]') || []).some(li=>{
      const w=Workstreams.get(li.dataset.id), title=w && Workstreams.titleOf(w);
      li.cfTitle??=title;
      return !w || li.cfTitle!==title;
    })) $('ws-search').dispatchEvent(new Event('input'));
    // Whose chats a search covers, right above those chats.
    const only=$('ws-agent-filter'), chats=$('ws-search-results');
    if(only && only.nextElementSibling!==chats) chats.before(only);
    paintRooms();
    if(!mode) rescope();
    // An archived chat that waits for an answer stays listed until it has one, as in the agent's own list.
    const asking=App.railPendingIds();
    const group=new Map(), list=Workstreams.list({includeArchived:true}).filter(w=>!w.archived || asking.has(w.id)), filtered=list.filter(w=>RoomScope.strictlyInRoom(w));
    const shown=rows().filter(r=>!r.hidden);
    const selected=shown.find(r=>r.dataset.agentId===aid);
    const jobs=typeof CrewJobs==='undefined'?[]:CrewJobs.items();
    // A handoff moves the same job to its next owner. Never leave a second copy behind.
    if(anchor?.job && jobs.some(x=>x.jobId===anchor.jobId && x.key!==anchor.job) &&
        !jobs.some(x=>x.key===anchor.job)) anchor=null;
    if(anchor && (anchor.job ? !CrewJobs.viewing(anchor.job) :
        anchor.wsId!==active?.id || !active || active.archived || (scope && !RoomScope.strictlyInRoom(active)))) anchor=null;
    const activity=mode?new Map():CrewActivity.collect({sessions:filtered,needs,jobs,
      agents:shown.map(r=>r.dataset.agentId),scope});
    updateSummary(activity);
    left.classList.toggle('cf-expanded',!!selected);
    // The chat in COMMS keeps its row, however it was opened: at the start, from the bell, a search, Work or the small window.
    if(active && read!==active.id) {if(read) came=active.id;read=active.id;}
    const holds=id=>shown.some(r=>r.dataset.agentId===id), first=active && (active.agentId || 'agent');
    const reader=!active || mode?'':holds(first)?first:shown.find(r=>App.railHasAgent(active,r.dataset.agentId))?.dataset.agentId;
    const reading=reader && (!scope || reader==='agent' || RoomScope.strictlyInRoom(active))?active:null;
    shown.forEach((row,i)=>{
      const id=row.dataset.agentId, n=row.hasAttribute('data-rs-overseer')?0:i+1;
      const mine=(id==='agent'?list:filtered).filter(w=>App.railHasAgent(w,id));
      const work=activity.get(id) || [];
      const alert=work.some(r=>r.state==='needs');
      row.style.order=searching?0:n*2;
      markOverseer(row);
      let badge=row.querySelector('.cf-count');
      if(!badge) {badge=document.createElement('span');badge.className='cf-count';badge.setAttribute('aria-hidden','true');row.append(badge);}
      const open=!searching && expanded.has(id);
      setText(badge,(mine.length || !work.length?String(mine.length):'')+(pins.has(id)?' ◆':''));
      badge.classList.toggle('cf-pinned',pins.has(id));
      badge.classList.toggle('cf-alert',alert);
      row.setAttribute('aria-expanded',String(open));
      if(!row.querySelector('[data-cf=options]')) {
        row.insertAdjacentHTML('beforeend',button('options','',name(id)+' actions'));
        const options=row.querySelector('[data-cf=options]');
        options.setAttribute('aria-haspopup','true');
        // Keep key activation on the menu button, before the parent row handles Enter.
        options.addEventListener('keydown',event=>event.stopPropagation());
      }
      // The level is not on a narrow card, and gives way to the options key on a wide one: the portrait says it.
      const portrait=row.querySelector('.crew-portrait');
      const tip=[row.querySelector('.crew-room')?.dataset.tip,row.querySelector('.crew-grip')?'Drag to reorder · Alt+Up / Alt+Down':''].filter(Boolean).join(' · ');
      if(portrait && tip && portrait.dataset.tip!==tip) portrait.dataset.tip=tip;
      // The row is a button. Keep interactive chats outside it, but
      // expose one disclosure and its tray to assistive technology.
      // In full history, linked chats already have a row. Keep independent Work and
      // station decisions accessible in the same tray, with their original destinations.
      const linked=new Map(), tags=new Map();
      // Opening the agent keeps the word a waiting chat wore while it was folded. Live and settled ones say their own time.
      for(const item of work) if(!item.job && item.wsId && !tags.has(item.wsId) && item.state==='needs') tags.set(item.wsId,wordOf(item));
      const items=open?work.filter(item=>{
        if(item.job || !mine.some(w=>w.id===item.wsId) || linked.has(item.wsId)) return true;
        if(item.need) linked.set(item.wsId,item);
        return false;
      }):shut.has(id)?[]:CrewActivity.rest(work,anchor?.id===id?anchor:null,id===reader?reading:null);
      if(!open && shut.has(id) && id===reader && reading && came===reading.id) items.push(CrewActivity.rest(work,null,reading).find(r=>r.reading));
      // What the folded card keeps to itself stands on its head as one lamp, and in its spoken name.
      const [lamp,told]=open?['','']:CrewActivity.inside(work,items);
      if((badge.dataset.lamp || '')!==lamp) {if(lamp) badge.dataset.lamp=lamp; else delete badge.dataset.lamp;}
      describe(row,told);
      if(!anchor && !mode && active && !open && !shut.has(id)) {
        const slot=items.findIndex(item=>!item.job && !item.need && item.wsId===active.id && item.state==='working');
        if(slot>=0 && slot<2) anchor={...items[slot],id,slot};
      }
      const visible=open || items.length>0 || anchor?.id===id;
      row.classList.toggle('cf-peeking',visible&&!open);
      if(visible) {
        const tray=drawer(id).root;
        tray.setAttribute('aria-label',(open?'Chats with ':'Updates from ')+name(id));
        row.setAttribute('aria-controls',tray.id);
        group.set(id,{id,mine,index:n*2+1,items,open,linked,tags});
      } else row.removeAttribute('aria-controls');
    });
    paintDrawers(group,selected,needs);
    // Move the original control. The walkthrough, keyboard and COMMS owner
    // all need the very same New action even when the rail is collapsed.
    const add=$('ws-new'), dock=mode ? $('ws-addproject').parentNode : access;
    if(add.parentNode!==dock) dock.append(add);
    if(mode) delete add.dataset.cf;
    else add.dataset.cf=selected?'write':'new';
    const label='New chat with '+name(selected && !mode?aid:RoomScope.sessionOptions(App.railAgentFilter()).agentId || App.railAgentFilter() || 'agent');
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
        // A chat that waits on the Commander or is at work says so here too, in the place of its age.
        const tag=drawers.get(focused)?.tags?.get(w.id) || '', title=row.querySelector('.ws-title');
        let state=row.querySelector('.cf-state');
        if(!state && tag && title) {state=document.createElement('span');state.className='cf-state';title.after(state);}
        if(state) setText(state,tag);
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
  return {sync,reach,talk,attention,start,choose,found,reveal,arrived,summary:()=>summary,opening:()=>picking,nested:()=>!!left && !mode};
})();
