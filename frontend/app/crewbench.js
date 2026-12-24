/* A view over existing conversations. Opening, paging and previewing this
   window never creates sessions, marks them read or dispatches work. */
const CrewBench = (() => {
  'use strict';
  const key='crew-bench', size=6, positions=new Map();
  let host, scope='', shelf=false, page=0, rosterKey='', cards=new Map(), menuKey='';
  const esc=s=>U.esc(String(s || ''));
  const owner=w=>w.agentId || 'agent';
  const label=aid=>App.agentName(aid) || aid;
  const leaf=p=>p.split(/[\\/]/).pop();
  // A change in activity, pinning or attention must never move a tile.
  function arrange(before,list) {
    const ids=new Set(list.map(w=>w.id));
    const slots=before.map(id=>ids.delete(id)?id:null);
    let next=0;
    for (const id of ids) {
      while (slots[next]) next++;
      slots[next++]=id;
    }
    while (slots.length && !slots.at(-1)) slots.pop();
    return slots;
  }
  function split(list,needs) {
    const active=[], stored=[], pending=new Set(needs.map(q=>q.wsId));
    for (const w of list) {
      const onShelf=(w.archived || w.lane==='shipped') && !pending.has(w.id) && !App.railRowState(w).busy;
      (onShelf?stored:active).push(w);
    }
    return {active,stored};
  }
  function action(id,text,extra='') {
    return '<button type="button" data-cb="'+esc(id)+'" '+extra+'>'+esc(text)+'</button>';
  }
  function build(el) {
    host=el;rosterKey=menuKey=''; cards.clear();
    host.innerHTML='<div class="cb-page"><nav class="cb-scopes" aria-label="Sessions by crew member"></nav>'+
      '<section class="cb-grid" aria-label="Session previews"></section><footer class="cb-bar"></footer></div>';
    host.onclick=click;
    refresh();
  }
  function closed() {host=null;cards.clear();}
  function open(aid) {
    scope=aid || '';page=0;shelf=false;
    StationUI.openTerm(key);refresh();
  }
  function view(id,aid) {
    const w=Workstreams.get(id);
    if (!w) return;
    StationUI.closeTerm(key);
    if (!RoomScope.belongsToRoom(w) || !RoomScope.showsAgent(aid)) {
      const home=RoomScope.rooms().find(r=>r.memberIds?.includes(w.roomId) || r.id===w.roomId);
      RoomScope.setRoom(home?.id || null,{pan:true});
      if (!RoomScope.showsAgent(aid) || !RoomScope.belongsToRoom(w)) RoomScope.setRoom(null,{pan:false});
    }
    CrewRail.reveal(w,aid);
    App.openWorkstream(id);
    CrewRail.sync();
  }
  function click(e) {
    const b=e.target.closest('button[data-cb]');
    if (!b) return;
    const act=b.dataset.cb;
    const id=b.closest('[data-session]')?.dataset.session;
    if (act==='scope') {scope=b.dataset.scope;page=0;}
    if (act==='shelf') {shelf=!shelf;page=0;}
    if (act==='prev') page--;
    if (act==='next') page++;
    if (act==='new') {StationUI.closeTerm(key);CrewRail.start(scope);return;}
    if (id) {
      const w=Workstreams.get(id);
      if (!w) {refresh();return;}
      const tile=cards.get(id);
      if (act==='file' && tile?.file) ContextStrip.open(tile.file);
      if (act==='focus') view(id,scope || owner(w));
      if (act==='review' && tile?.ask) {
        const q=tile.ask;
        if (!NeedsYou.items().some(i=>i.key===q.key && i.wsId===id)) {refresh();return;}
        view(id,scope || owner(w)); ContextStrip.review(q);
      }
      return;
    }
    refresh();
  }
  function tile(w,slot,needs,tint) {
    const m=ContextStrip.model(w,needs), file=m.files[0];
    const title=App.sessionDisplayName(w), author=label(owner(w));
    const picture=file && ContextStrip.visual(file.path);
    const status=m.waiting?'Needs you':m.busy?'Working':m.failed?'Failed':w.archived?'Archived':w.lane==='shipped'?'Shipped':Workstreams.unread(w)?'Updated':'';
    const caption=m.status || m.reply || m.goal || '';
    const hasCheck=m.check!=null && !m.busy;
    const num=String(slot+1).padStart(2,'0');
    const sig=JSON.stringify([w.id,title,author,tint,status,caption,file,m.attn?.key,m.check,num]);
    const previous=cards.get(w.id);
    if(previous?.sig===sig) return previous;
    const node=document.createElement('article');
    node.className='cb-tile'+(m.waiting?' cb-wait':'');
    node.dataset.session=w.id;
    node.style.setProperty('--cb-hue',tint || 'var(--ph)');
    const preview=picture?'<img alt="" hidden>':'';
    const fileLabel=file?(picture?'':leaf(file.path)):'';
    const text=caption===title?'':caption;
    const detail=m.attn?action('review','Review ›','class="cb-highlight"'):
      file?action('file','Open file ↗','title="'+esc(file.path)+'"'):
      hasCheck?'<span>'+(m.check?'✓ Check passed':'Check failed')+'</span>':'';
    node.innerHTML='<header><span>'+num+'</span><b>'+esc(author)+'</b><em>'+esc(status)+'</em></header>'+
      '<button type="button" data-cb="focus" class="cb-face" data-tip="Open chat" aria-label="Open chat for '+esc(title)+'">'+
      '<strong>'+esc(title)+'</strong>'+preview+
      (fileLabel?'<span class="cb-path">'+esc(fileLabel)+'</span>':'')+
      (text?'<span class="cb-reply">'+esc(text)+'</span>':'')+'</button>'+
      (detail?'<footer>'+detail+'</footer>':'');
    if(picture) ContextStrip.thumbnail(node.querySelector('img'),file);
    return {sig,node,file,ask:m.attn};
  }
  function refresh(needs) {
    if (!host || !host.isConnected || host.closest('.term-suspended') || host.querySelector('.cf-naming')) return;
    needs=needs || NeedsYou.items();
    const agents=App.agents(), all=Workstreams.list({includeArchived:true});
    const has=(w,id)=>!id || App.railHasAgent(w,id);
    if(scope && !agents.some(a=>a.id===scope)) scope='';
    const {active,stored}=split(all,needs);
    const pool=shelf?stored:active, list=pool.filter(w=>has(w,scope));
    const roster=[{id:'',name:'All'},...agents].map(a=>[a.id,a.name||a.id,pool.filter(w=>has(w,a.id)).length]);
    const rosterSig=JSON.stringify([scope,roster]);
    const focus=host.contains(document.activeElement)?document.activeElement:null;
    const restore=focus && [focus.dataset.cb,focus.dataset.scope,focus.closest('[data-session]')?.dataset.session];
    if(rosterSig!==rosterKey) {
      rosterKey=rosterSig;
      host.querySelector('.cb-scopes').innerHTML=roster.filter(([id,,n])=>!id || n || id===scope).map(([id,name,n])=>
        action('scope',name+' · '+n,'data-scope="'+esc(id)+'" aria-pressed="'+(id===scope)+'"')).join('');
    }
    const cacheKey=JSON.stringify([scope,shelf]);
    const order=arrange(positions.get(cacheKey)||[],list);
    positions.set(cacheKey,order);
    const pages=Math.max(1,Math.ceil(order.length/size));
    page=Math.max(0,Math.min(pages-1,page));
    const grid=host.querySelector('.cb-grid'), keep=new Map(), els=[];
    for (let i=page*size;i<(page+1)*size;i++) {
      const id=order[i], w=id && Workstreams.get(id);
      if(!w) {
        if(list.length>0 && i<order.length) {
          const blank=document.createElement('div'); blank.className='cb-empty';blank.textContent=String(i+1).padStart(2,'0');
          els.push(blank);
        }
        continue;
      }
      const t=tile(w,i,needs,agents.find(a=>a.id===owner(w))?.color);
      keep.set(id,t);els.push(t.node);
    }
    if (!list.length) {
      const n=document.createElement('div');n.className='cb-hint';
      n.textContent=shelf?'Shipped and archived chats will appear here.':'Your conversations will appear here.';
      els.push(n);
    }
    const layout=JSON.stringify([order.slice(page*size,(page+1)*size),scope,shelf,page]);
    if(grid.dataset.layout!==layout || els.some(n=>n.dataset.session && !n.isConnected)) {
      grid.dataset.layout=layout;
      grid.replaceChildren(...els);
    }
    cards=keep;
    const count=(shelf?active:stored).filter(w=>has(w,scope)).length;
    const bar=(shelf || count?action('shelf',(shelf?'‹ Active chats':'Shipped & archived')+' · '+count):'')+
      '<span>'+(shelf?'Shipped & archived':'All rooms')+'</span>'+
      (pages>1?action('prev','‹','aria-label="Previous page" '+(page===0?'disabled':''))+' '+(page+1)+' / '+pages+action('next','›','aria-label="Next page" '+(page===pages-1?'disabled':'')):'')+
      (scope && !shelf?action('new','+ New chat','aria-label="New chat with '+esc(label(scope))+'"'):'');
    if(bar!==menuKey) {menuKey=bar;host.querySelector('.cb-bar').innerHTML=bar;}
    if(restore && (!focus.isConnected || document.activeElement!==focus)) {
      const next=Array.from(host.querySelectorAll('button')).find(b=>b.dataset.cb===restore[0] && b.dataset.scope===restore[1] && b.closest('[data-session]')?.dataset.session===restore[2]);
      const fallback=next?.disabled?host.querySelector('[data-cb=prev]:enabled,[data-cb=next]:enabled'):null;
      (fallback || next || host.querySelector('[aria-pressed=true]'))?.focus({preventScroll:true});
    }
  }
  if (typeof StationUI!=='undefined') StationUI.registerWindow(key,'SESSION OVERVIEW',build,{className:'cf-bench',wide:true,onClose:closed});
  return {open,refresh,arrange,split};
})();
