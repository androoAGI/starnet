/* Room displays are shortcuts. Data delivery is a separate, explicit choice in Work.
   Keep app identity (including creation time) on the prop, never app content or access. */
const RoomDisplays = (() => {
  'use strict';
  const types = { small:'app_display_small', wall:'app_display', command:'app_display_wide', stand:'app_display_stand' };
  const station = () => App.station();
  const key = 'starnet.workflowResults.v1';
  const index = new Map();
  let placing = null, dialog = null, pending = false;
  const busy = () => !!(pending || placing || dialog);
  const note = (s,kind='warn') => StationUI.notify(s,kind,'general',{transient:true});
  function node(parent,tag,text,cls) {
    const n=document.createElement(tag);
    if (cls) n.className=cls;
    if (text) n.textContent=text;
    if (tag==='button') n.type='button';
    parent.appendChild(n);
    return n;
  }
  const button = (parent,text,fn,cls) => {
    const n=node(parent,'button',text,cls);
    n.addEventListener('click',fn);
    return n;
  };
  function popup(title) {
    const dlg=node(document.body,'dialog','','rd-dialog');
    dialog=dlg;
    dlg.setAttribute('aria-label',title);
    dlg.addEventListener('close',()=>{ if (dialog===dlg) dialog=null; dlg.remove(); },{once:true});
    const panel=node(dlg,'section','','rd-panel');
    node(panel,'h2',title);
    return {dlg,panel};
  }
  function lookup(id,created) {
    const app=index.get(id);
    return app && app.createdAt===created ? app : null;
  }
  function refresh(list) {
    index.clear();
    for (const app of list) index.set(app.id,app);
    for (const bar of document.querySelectorAll('.app-bar[data-room-app]')) {
      const app=index.get(bar.dataset.roomApp);
      if (app) paintBar(bar,app);
    }
  }
  function preview(id,created) {
    const a=lookup(id,created);
    if (!a) return null;
    const latest=a.latestWorkflowResult?.name;
    return {name:a.name, updatedAt:a.updatedAt || a.changedAt || a.builtAt || 0,
      count:a.workflowResultCount || 0, title:latest && latest!==a.name ? latest : ''};
  }
  async function post(path,body) {
    const res=await Harness.api.post('/api/apps'+path,body);
    if (!res.ok || !res.j?.ok) throw new Error(Harness.api.why(res) || res.j?.error || 'Could not update this app.');
    return res.j;
  }
  async function createResultsApp(suggestedName) {
    if (busy()) throw new Error('Finish the open display first.');
    const {dlg,panel}=popup('New results board');
    const form=node(panel,'form');
    const label=node(form,'label','Name your app');
    const input=node(label,'input');
    input.maxLength=60; input.required=true;
    input.value=(suggestedName || 'Workflow results').slice(0,60);
    node(form,'p','A ready-made app for recent workflow results. No agent run needed.');
    const status=node(form,'div'); status.setAttribute('role','status');
    const actions=node(form,'footer');
    const cancel=button(actions,'Cancel',()=>dlg.close());
    const save=node(actions,'button','Create app','rd-primary'); save.type='submit';
    return new Promise(resolve=>{
      let made=null;
      dlg.addEventListener('close',()=>resolve(made),{once:true});
      dlg.addEventListener('cancel',e=>{ if (save.disabled) e.preventDefault(); });
      form.onsubmit=async e=>{
        e.preventDefault();
        const name=input.value.trim();
        if (!name || save.disabled) {input.focus();return;}
        save.disabled=cancel.disabled=true; status.textContent='Creating…';
        try {
          const data=await post('',{name,description:'Recent workflow results',workflowResults:true});
          made=data.app;
          await AppsUI.load();
          dlg.close();
        } catch (err) {
          status.textContent=err.message;
          save.disabled=cancel.disabled=false;
        }
      };
      dlg.showModal(); input.select();
    });
  }
  // Custom apps retain their own UI. Show delivered work alongside it without
  // replacing the iframe or writing into a key the app already uses.
  function feedFor(bar) { return bar.parentElement?.querySelector(':scope > .rd-feed'); }
  async function showFeed(bar,app) {
    let feed=feedFor(bar);
    if (!feed) {
      feed=document.createElement('section');
      feed.className='rd-feed'; feed.setAttribute('aria-label','Workflow results');
      bar.before(feed);
      const h=node(feed,'header');
      button(h,'‹ Back to app',()=>{feed.remove(); bar.querySelector('.rd-results')?.focus();});
      node(h,'strong','Recent results');
      node(feed,'div','Loading…','rd-items');
    }
    const stamp=String(app.updatedAt)+'/'+String(app.latestWorkflowResult?.jobId);
    if (feed.dataset.stamp===stamp) return;
    feed.dataset.stamp=stamp;
    const items=feed.querySelector('.rd-items');
    try {
      const {value}=await post('/store',{id:app.id,appCreatedAt:app.createdAt,op:'get',key});
      if (!feed.isConnected || feed.dataset.stamp!==stamp) return;
      items.replaceChildren();
      if (!value?.items?.length) node(items,'p','No results yet.');
      for (const row of value?.items || []) {
        const card=node(items,'details');
        const summary=node(card,'summary',row.name || 'Workflow result');
        node(summary,'time',new Date(row.at).toLocaleString());
        node(card,'p',row.output);
        card.open=items.firstChild===card;
      }
    } catch (err) {
      if (feed.dataset.stamp!==stamp) return;
      delete feed.dataset.stamp;
      items.textContent=err.message;
      button(items,'Retry',()=>showFeed(bar,app));
    }
  }
  function hasBoard(a) { return a.workflowResults && !a.changedAt; }
  function paintBar(bar,a) {
    if (!a) return;
    const key=bar.querySelector('.rd-results');
    if (!key) return;
    bar.dataset.roomApp=a.id;
    key.hidden=!a.workflowResultCount || hasBoard(a);
    if (!key.hidden) key.textContent='Results · '+a.workflowResultCount;
    if (feedFor(bar)) showFeed(bar,a);
  }
  function mount(bar,id) {
    const row=bar.querySelector('.app-bar-status');
    const place=button(row,'Place in room',()=>request({id,created:index.get(id)?.createdAt}).catch(e=>note(e.message)),'apps-btn rd-place');
    const results=button(row,'Results',()=>{const a=index.get(id); if (a) showFeed(bar,a);},'apps-btn rd-results');
    results.hidden=true;
    const auto=row.querySelector('.app-auto-toggle');
    row.insertBefore(place,auto);row.insertBefore(results,auto);
    paintBar(bar,index.get(id));
  }
  async function openResults(id,created) {
    if (!await AppsUI.load()) throw new Error('Could not load your apps.');
    const a=lookup(id,created);
    if (!a || !PluginHost.openApp(a)) return false;
    if (!hasBoard(a)) {
      const bar=Array.from(document.querySelectorAll('.app-bar[data-room-app]')).find(b=>b.dataset.roomApp===id);
      if (!bar) return false;
      await showFeed(bar,a);
    }
    return true;
  }
  function persist() {
    if (App.persist()===false) note('The display changed here. Check the station save light before leaving.');
  }
  async function open(prop) {
    if (!prop || busy()) return;
    if (!prop.appId) return configure(prop.id);
    const st=station();
    if (!await AppsUI.load()) return note('Could not read your apps. Try again.');
    if (st!==station() || busy()) return;
    const p=st.propById(prop.id);
    if (!p || p.appId!==prop.appId || p.appCreatedAt!==prop.appCreatedAt) return;
    const app=lookup(p.appId,p.appCreatedAt);
    if (!app) return configure(p.id);
    if (!PluginHost.openApp(app)) note('This app is not ready to open.');
  }
  async function configure(id) {
    if (busy()) return;
    const st=station(), prop=st?.propById(id);
    if (!prop || !DisplayProp.is(prop.t)) return;
    const {dlg,panel}=popup('Display app');
    const info=node(panel,'p','Looking for your apps…');
    const rows=node(panel,'div','','rd-choices');
    const foot=node(panel,'footer');
    const change=a=>{
      if (station()!==st || !st.propById(id)) { dlg.close(); return; }
      const r=st.bindApp(id,a?.id || null,a?.createdAt);
      if (!r?.ok) {info.textContent=r?.msg || 'Could not change the display.'; return;}
      persist();dlg.close();
    };
    if (prop.appId) button(foot,'Disconnect',()=>change(null));
    button(foot,'Cancel',()=>dlg.close());
    dlg.showModal();
    const ok=await AppsUI.load();
    if (!dlg.open) return;
    if (!ok) {info.textContent='Could not load your apps. Close and try again.';return;}
    const a=lookup(prop.appId,prop.appCreatedAt);
    info.textContent=a?'Showing '+a.name+'. Choose another app or disconnect this screen.':
      prop.appId?'The original app is gone. Choose another app.':'Choose an app to show here.';
    for (const choice of index.values()) {
      const b=button(rows,choice.name,()=>change(choice));
      b.disabled=!choice.digest;
      b.setAttribute('aria-pressed',String(choice===a));
    }
    if (!index.size) {
      info.textContent='Create an app first, then click this display to connect it.';
      button(rows,'+ New app',()=>{dlg.close();AppsUI.openNew();});
    }
  }

  function match(rows,value,what) {
    const exact=rows.find(i=>i.id===value);
    if (exact) return exact;
    const hits=rows.filter(i=>i.name.toLowerCase()===String(value).trim().toLowerCase());
    if (hits.length!==1) throw new Error(hits.length?'More than one '+what+' has that name. Use the ID.':'Could not find that '+what+'.');
    return hits[0];
  }
  function select(parent,name,rows,current,change) {
    const s=node(parent,'select');
    s.setAttribute('aria-label',name);
    for (const r of rows) node(s,'option',r.name).value=r.id;
    s.value=current;
    s.onchange=()=>change(s.value);
    return s;
  }
  // Sign layout must see exactly the same footprint before and after confirmation.
  function obstacles(geo) {
    const f=placing?.spot;
    if (!f || !geo.origin) return geo.props;
    return [...(geo.props || []),{...f,x:f.x-geo.origin.tx,y:f.y-geo.origin.ty}];
  }
  function draw(ctx,geo,T,scale) {
    const p=placing;
    if (!p || !geo?.origin) return;
    p.origin=geo.origin; p.tile=T;
    if (!p.spot) return;
    const f={...p.spot,x:p.spot.x-geo.origin.tx,y:p.spot.y-geo.origin.ty};
    f.wallMounted=station().displayOnWall(p.spot);
    ctx.save();
    const y=f.y*T-DisplayProp.rise(f.t,f.wallMounted),b=(f.y+(f.wallMounted?0:1))*T;
    ctx.lineWidth=1.5/scale;
    ctx.strokeStyle='#ffe39a';
    for (const x of [f.x*T-1,(f.x+f.w)*T+1]) {
      for (const z of [y-1,b+1]) {
        ctx.beginPath();
        ctx.moveTo(x+(x<f.x*T?3:-3),z);
        ctx.lineTo(x,z);
        ctx.lineTo(x,z+(z<y?3:-3));
        ctx.stroke();
      }
    }
    DisplayProp.drawPreview(ctx,f,preview(p.app.id,p.app.createdAt));
    ctx.restore();
    p.painted=p.spot;
  }
  function place(st,app,rooms,room,size) {
    const dl=node(document.body,'dialog','','rd-placement');
    dl.setAttribute('aria-label','Place '+app.name+' in a room');
    const p=placing={st,app,camera:World.cameraState(),room,size,spot:null};
    const source=document.activeElement?.closest?.('.term.plugin-app-win, .term.apps-win');
    const panel=node(dl,'div','','rd-dock rd-panel');
    const heading=node(panel,'div','','rd-heading');
    node(heading,'strong',app.name);
    const tip=node(heading,'span'); tip.setAttribute('role','status');
    const actions=node(panel,'div','','rd-controls');
    if (rooms.length>1) select(actions,'Room',rooms,room.id,id=>{
      p.room=rooms.find(r=>r.id===id); suggest();
    });
    else node(actions,'span',room.name);
    const sizes=[{id:'small',name:'Desk'},{id:'wall',name:'Wall'},{id:'command',name:'Command'},{id:'stand',name:'Adaptive'}];
    const control=select(actions,'Display size',sizes,size,v=>{p.size=v; suggest();});
    button(actions,'Cancel',()=>finish(false));
    const confirm=button(actions,'Place',commit,'rd-primary');
    const stage=document.getElementById('stage');
    const observer=typeof ResizeObserver==='function' ? new ResizeObserver(()=>{
      if (placing!==p) return;
      layout();
      World.frameReviewRoom(p.spot?.roomId || p.room.id,p.room.memberIds);
    }) : null;
    function layout() {
      const r=stage.getBoundingClientRect();
      // At phone widths COMMS sits below the floor. Use that space instead
      // of covering the entire room. Percentages respect the user's text zoom.
      const bounds=dl.getBoundingClientRect();
      const below=bounds.height-r.bottom>=200;
      const right=r.left+r.width;
      const beside=!below && r.height<510 && bounds.width-right>=320;
      const width=beside ? bounds.width-right : r.width;
      const edge=100*r.bottom/bounds.height+'%';
      panel.style.left=(100*((beside?right:r.left)+width/2)/bounds.width)+'%';
      panel.style.width='calc('+100*width/bounds.width+'% - 26px)';
      panel.style.top=below?'calc('+edge+' + 16px)':'auto';
      panel.style.bottom=below?'auto':beside?'50%':'calc(100% - '+edge+' + 14px)';
      panel.style.transform=beside?'translate(-50%,50%)':'';
      panel.style.maxHeight=below?'calc(100% - '+edge+' - 30px)':'';
      const boundary=beside ? 100*right/bounds.width+'%' : edge;
      dl.style.background=below || beside ?
        'linear-gradient('+(beside?'to right':'to bottom')+', transparent '+boundary+', #020407ce '+boundary+')' : '';
    }
    function suggest() {
      const r=p.room;
      p.spot=DisplayProp.spot(st,r,types[p.size]);
      confirm.disabled=!p.spot;
      const floor=p.size==='small' || p.size==='stand';
      tip.textContent=p.spot ? (p.size==='stand'?'Choose clear floor for a pedestal or the back edge for a wall mount.':floor?'Click a clear spot or use Place.':'Click the back wall or use Place.') :
        (floor?'No clear space. Try a smaller display or another room.':'No clear wall. Try Adaptive or Desk.');
      World.setFocusRoom(r.id,{pan:false});
      if (!World.frameReviewRoom(p.spot?.roomId || r.id,r.memberIds)) {
        confirm.disabled=true;
        throw new Error('Reopen when your station is ready.');
      }
    }
    function finish(placed) {
      if (placing!==p) return;
      placing=null;
      observer?.disconnect();
      window.removeEventListener('resize',layout);
      document.body.classList.remove('rd-placing');
      dl.close(); dl.remove();
      if (!placed) {
        World.setFocusRoom(RoomScope.activeRoomId(),{pan:false});
        World.restoreCamera(p.camera);
      } else {
        // Do not disturb unrelated apps or their unsaved changes.
        source?._minimize?.();
        // Changing rooms resets Work. Keep the user's draft and view intact.
        const active=RoomScope.activeRoomId();
        const inWork=typeof WorkflowsWindow!=='undefined' && WorkflowsWindow.stripOpen?.();
        if (inWork) {
          World.restoreCamera(p.camera);
          note(app.name+' placed in '+p.room.name+'.','ok');
        } else if (active && active!==p.room.id) RoomScope.setRoom(p.room.id,{pan:false});
        World.setFocusRoom(RoomScope.activeRoomId(),{pan:false});
      }
    }
    function commit() {
      if (placing!==p || !p.spot || confirm.disabled || p.checking) return;
      if (p.painted!==p.spot) { tip.textContent='Wait for the preview, then choose Place.';return; }
      p.checking=true;
      confirm.disabled=control.disabled=true;
      const first=p.spot;
      AppsUI.load().then(ok=>{
        if (placing!==p) return;
        p.checking=false;control.disabled=false;
        if (!ok || st!==station() || !lookup(app.id,app.createdAt)) {
          finish(false); note('Could not confirm the app and room. Nothing was placed.'); return;
        }
        if (p.spot!==first || p.painted!==first) return;
        const check=DisplayProp.spot(st,p.room,first.t,{x:first.x+first.w/2,y:first.y});
        if (!check || check.x!==first.x || check.y!==first.y || check.roomId!==first.roomId) {
          suggest();tip.textContent='That space changed. Check the preview.';return;
        }
        const result=st.addProp({...first,appId:app.id,appCreatedAt:app.createdAt});
        if (!result?.ok) { suggest();tip.textContent=result?.msg || 'Choose a clear space.';return; }
        finish(true);
        persist();
      }).catch(err=>{finish(false);note(err.message);});
    }
    function aim(ev) {
      if (ev.target!==dl || p.checking || !p.origin || confirm.disabled) return false;
      const pos=World.displayPoint(ev);
      if (!pos) return false;
      const hint={x:pos.x/p.tile+p.origin.tx,y:pos.y/p.tile+p.origin.ty};
      const t=types[p.size];
      const target=DisplayProp.spot(st,p.room,t,{...hint,pointer:true});
      if (!target || hint.x<target.x-0.5 || hint.x>target.x+target.w+0.5 ||
          hint.y<target.y-DisplayProp.rise(t)/p.tile-0.25 || hint.y>target.y+1.4) return false;
      if (!p.spot || target.x!==p.spot.x || target.y!==p.spot.y) p.spot=target;
      return true;
    }
    dl.onpointermove=e=>{if(e.pointerType!=='touch') aim(e);};
    dl.onpointerdown=e=>{if(e.button===0) aim(e);};
    dl.onclick=e=>{if(aim(e)) commit();};
    dl.oncancel=e=>{e.preventDefault();finish(false);};
    dl.onkeydown=e=>{
      e.stopPropagation();
      if (p.checking || !p.spot || e.target.tagName==='SELECT') return;
      const dx=(e.key==='ArrowRight')-(e.key==='ArrowLeft');
      const dy=(e.key==='ArrowDown')-(e.key==='ArrowUp');
      if (dx || dy) {
        e.preventDefault();
        const f=p.spot;
        p.spot=DisplayProp.spot(st,p.room,f.t,{x:f.x+f.w/2+dx,y:f.y+dy}) || f;
      }
    };
    try {
      dl.showModal();document.body.classList.add('rd-placing');
      layout(); suggest();
      observer?.observe(stage);
      window.addEventListener('resize',layout);
      if (!confirm.disabled) confirm.focus(); else control.focus();
      return {ok:true,preview:true};
    } catch(e) {finish(false);throw e;}
  }
  async function request({id,room,size,created,fromAgent=false}) {
    if (busy() || document.querySelector('dialog[open]')) throw new Error('Finish the current dialog first.');
    if (typeof Build!=='undefined' && Build.isOpen()) throw new Error('Close Build to preview this display.');
    pending=true;
    try {
      if (!await AppsUI.load()) throw new Error('Could not read your apps. Try again.');
      const st=station(), a=match(Array.from(index.values()),id,'app');
      if (!a.digest || (created && a.createdAt!==created)) throw new Error('Reopen the app before placing it.');
      const rooms=RoomScope.rooms();
      if (!st || !rooms.length) throw new Error('Add a room first.');
      const current=typeof Workstreams!=='undefined' && Workstreams.get?.(Workstreams.activeId?.());
      const r=room?match(rooms,RoomScope.displayId?.(room,st) || room,'room') : RoomScope.activeRoomObj() ||
        RoomScope.preferredRoomForAgent(rooms,current?.agentId) || rooms[0];
      const format=Object.hasOwn(types,size)?size:'wall';
      if (fromAgent && !DisplayProp.spot(st,r,types[format])) throw new Error('No space for this display in '+r.name+'. Choose a smaller size or a different room.');
      return place(st,a,rooms,r,format);
    } finally {pending=false;}
  }
  DisplayProp.preview=preview;
  return {refresh,mount,openResults,createResultsApp,configure,open,request,draw,obstacles,busy,placing:()=>!!placing};
})();
