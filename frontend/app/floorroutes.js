/* Rendering only. The saved route, shared computers and sidecar events own
   the state. No demo traffic, physics callbacks or duplicate station props. */
const FloorRoutes = (() => {
  'use strict';
  let chosen='', step=0, moving=false, engine, scene, frame, draft=null, highlightOnly=false, review=null;
  const pulses=new Map(), owns=id=>/^wf_[a-f0-9]{24}_d[a-f0-9]{1,8}$/.test(id);
  let watcher, resizeTimer;
  const panel=()=>typeof document!=='undefined' && document.querySelector('#terms .ws-docked.gd-docked:not(.term-suspended)');
  function reviewShare(cv) {
    const sheet=moving && panel();
    if(!sheet || !cv.clientHeight || !sheet.offsetHeight) return null;
    return Math.max(.15,1-(sheet.offsetHeight+8)/cv.clientHeight);
  }
  function stopWatching() {
    watcher?.disconnect(); watcher=null;
    if(resizeTimer) clearTimeout(resizeTimer);
    resizeTimer=null;
  }
  function frameRoom(room,select=false) {
    moving=true;
    try {
      // Showing all rooms already shows this one. Narrowing Crew here hid most of the agents, and nothing widened it again.
      const active=RoomScope.activeRoomId();
      if (select && active && active!==(RoomScope.displayId?.(room) || room)) RoomScope.setRoom(room,{pan:false});
      World.frameReviewRoom?.(room);
    }
    finally { moving=false; }
  }
  function watchSize(room) {
    stopWatching();
    const sheet=panel();
    if(!sheet || typeof ResizeObserver==='undefined') return;
    // Wait for a drag to settle. Avoid serializing the floor on every
    // pointer event and leave manual pan/zoom alone between resizes.
    let height=sheet.offsetHeight;
    watcher=new ResizeObserver(()=>{
      if(height===sheet.offsetHeight) return;
      height=sheet.offsetHeight;
      if(resizeTimer) clearTimeout(resizeTimer);
      resizeTimer=setTimeout(()=>{
        const active=RoomScope.activeRoomId();
        if(review && sheet===panel() && (!active || active===(RoomScope.displayId?.(room) || room))) frameRoom(room);
      },110);
    });
    watcher.observe(sheet);
  }
  // Editing highlights the selected desk. Only explicit navigation, placement
  // review and live tracking should move the camera or change the Crew filter.
  function track(line,i=0) {
    if(!line?.route) return false;
    stopWatching();
    chosen=line.key; step=i; draft=null; highlightOnly=false; review=line.route;
    return true;
  }
  function focus(line,i=0) {
    if(!track(line,i)) return false;
    const room=line.route.rooms[i] || line.roomId;
    frameRoom(room,true);
    watchSize(room);
    return true;
  }
  function preview(st,d) {
    // A new operator can work in a different room from their personal desk.
    // While editing a placed line keep its saved floor in view until preview.
    const existing=d.key && WorkRoutes.routes(st,Pipeline).find(r=>r.row.id===d.key && r.physical);
    if(existing) return track({key:d.key,roomId:existing.row.room,route:existing},d.i);
    const row={id:'preview',mode:'draft',tasks:d.tasks.map(t=>({aid:t.aid}))};
    const route={row,...WorkRoutes.geometry(st,row)};
    track({key:row.id,route,roomId:d.room},d.i);
    draft={route,st,seq:st.getSeq(),replaces:d.key};
  }
  function previewFloor(st,p,replaces) {
    const route={...p.route,row:p.row};
    focus({key:p.row.id,roomId:p.row.room,route});
    draft={route,st,seq:st.getSeq(),replaces,floor:true,grow:p.grow};
  }
  // The renderer receives local positions and never edits saved prop records.
  // During a preview, keep the old collision geometry until placement succeeds.
  let stationCache;
  function stations(st,geo) {
    if(!st?.getSeq || !geo?.origin) return [];
    const list=WorkRoutes.routes(st,Pipeline);
    const view=draft?.st===st && draft.floor && draft.seq===st.getSeq()?draft:null;
    if(stationCache && stationCache.list===list && stationCache.view===view && stationCache.geo===geo)
      return stationCache.props;
    const {tx,ty}=geo.origin, props=[];
    function add(r,preview,hidden) {
      if(!r.physical || !r.fits) return;
      for (const p of r.desks) props.push({...p,t:'bay',r:0,x:p.x-tx,y:p.y-ty,preview,hidden,
        approach:p.approach && {...p.approach,x:p.approach.x-tx,y:p.approach.y-ty}});
    }
    for(const r of list) add(r,false,view?.replaces===r.row.id);
    if(view) add(view.route,true,false);
    stationCache={list,view,geo,props};
    return props;
  }
  // Camera scope is independent of the selected room's sessions. Include
  // the actual turns and both ends without zooming out to the whole station.
  function reviewRects() {
    if(!moving || !review) return null;
    const points=review.desks.filter(Boolean).concat(review.segments.flatMap(s=>s.tiles),review.ports);
    if(draft?.grow) {
      const {x1,y1,x2,y2}=draft.grow.rect;
      points.push({x:x1,y:y1},{x:x2,y:y2});
    }
    if(!points.length) return null;
    // Leave a little more headroom for the floating names and progress
    // signs. The wall skirt already supplies clearance below the route.
    return points.map(p=>({x1:p.x-2,y1:p.y-3,x2:p.x+(p.w||1)+1,y2:p.y+(p.h||1)-1}));
  }
  function visibleRoom(id) {
    return !!review && (review.rooms.includes(id) || review.segments.some(s=>s.room===id));
  }
  function visibleDesk(id) {
    return !!review && review.desks.some(p=>p?.id===id);
  }
  function placed(p) {
    if (!owns(p.dockId)) return false;
    const id=p.dockId.slice(0,27);
    if (p.kind==='chain' && p.from && (!p.lineId || p.lineId===id)) {
      pulses.set(id,{dock:p.dockId,at:performance.now(),from:p.from,fromDock:p.fromDock});
    }
    return true;
  }
  const key=p=>p.x+','+p.y;
  function sharedFloor(st,p) {
    return p.other && typeof RoomScope!=='undefined' && RoomScope.displayId &&
      RoomScope.displayId(p.room,st)===RoomScope.displayId(p.other,st);
  }
  function project(list,origin,st,showDraft=true) {
    const floorEdit=showDraft && draft?.floor;
    const local=p=>({...p,x:p.x-origin.tx,y:p.y-origin.ty});
    const collect=new Map(), ports=new Map(), hits=new Map(), desks=new Map();
    const register=(p,r,id)=>{
      if (!hits.has(key(p))) hits.set(key(p),new Map());
      hits.get(key(p)).set(r.row.id,id);
    };
    // Shared tiles draw once. A selected route determines their direction.
    const showing=floorEdit?[...list,draft.route]:list;
    for (const r of [...showing].sort((a,b)=>Number(a.row.id===chosen)-Number(b.row.id===chosen))) {
      const preview=floorEdit && r===draft.route;
      if (!preview && floorEdit && r.row.id===draft.replaces) continue;
      if (!r.physical || !r.fits) continue;
      if (!preview) for (const p of r.desks) {
        if(!p) continue;
        const a=local(p);
        for(let x=a.x;x<a.x+(p.w||1);x++) for(let y=a.y;y<a.y+(p.h||1);y++) desks.set(x+','+y,p.id);
      }
      for(const s of r.segments) for(const t of s.tiles) {
        const p=local(t);
        collect.set(key(p),p); if(!preview) register(p,r,r.row.tasks[s.to].id);
        if(r.row.id===chosen) ports.delete(key(p));
      }
      for(const t of r.ports) {
        if(sharedFloor(st,t)) continue;
        const p=local(t);
        // An endpoint must face its own computer, including a rerouted
        // socket on the short edge of a multi-tile desk. Thresholds follow
        // the belt instead and have no workstation hardware.
        if(!p.other) {
          const seat=r.desks[t.i];
          p.edge=t.x<seat.x ? 0 : t.x>=seat.x+(seat.w||1) ? 2 : t.y<seat.y ? 1 : 3;
        }
        ports.set(key(p),{...p,id:r.row.id});
        if(r.row.id===chosen && !p.other) collect.delete(key(p));
        if(!preview) register(p,r,t.kind==='IN'?r.row.id+'_in':t.kind==='OUT'?r.row.id+'_out':r.row.tasks[t.i+(t.kind==='TO'?1:-1)].id);
      }
    }
    const footprint=new Set([...collect.keys(),...ports.keys(),...desks.keys()]);
    if(floorEdit && draft.route.physical) for(const bay of draft.route.desks) {
      const p=local(bay);
      for(let a=p.x;a<p.x+bay.w;a++) for(let b=p.y;b<p.y+bay.h;b++) footprint.add(a+','+b);
    }
    return {list,origin,chosen,draft,hits,ports,desks,footprint,belts:Array.from(collect.values()),local};
  }
  // Check the same canvas footprint used for pointer hits, including the
  // temporary route that has no permanent tiles yet.
  function coversTrack(x,y,w,h) {
    if (!frame || !scene) return false;
    const {T}=frame;
    for (let a=Math.floor(x/T);a*T<x+w;a++) for (let b=Math.floor(y/T);b*T<y+h;b++) {
      if (scene.footprint.has(a+','+b) || frame.hall?.tiles.has(a+','+b)) return true;
    }
    return frame.show.some(({r})=>!r.fits && r.segments.some(s=>s.tiles.some(t=>{
      const p=scene.local(t);
      return p.x*T<x+w && (p.x+1)*T>x && p.y*T<y+h && (p.y+1)*T>y;
    })));
  }
  function coversRoute(x,y,w,h) {
    const overlaps=b=>x<b.x+b.w && x+w>b.x && y<b.y+b.h && y+h>b.y;
    return coversTrack(x,y,w,h) || !!frame && (frame.labels.some(overlaps) || frame.roomLabels.some(overlaps));
  }
  function hit(wp) {
    if(!wp || !scene || !frame) return null;
    for(const label of frame.labels) if(wp.x>=label.x && wp.x<=label.x+label.w && wp.y>=label.y && wp.y<=label.y+label.h) return label.ids;
    const tile=Math.floor(wp.x/frame.T)+','+Math.floor(wp.y/frame.T);
    const here=scene.hits.get(tile) || scene.desks.get(tile);
    if(here) return here;
    // Stop at the tile edge so zooming out cannot turn a desk into a path target.
    const radius=Math.min(5/frame.scale,frame.T/2);
    let matches;
    const selected=scene.list.find(r=>r.row.id===chosen)?.row.tasks[step]?.id;
    for(const {x,y,u,v,ids} of frame.links) {
      const dx=u-x,dy=v-y,len=dx*dx+dy*dy;
      const k=len?Math.max(0,Math.min(1,((wp.x-x)*dx+(wp.y-y)*dy)/len)):0;
      if(Math.hypot(wp.x-x-k*dx,wp.y-y-k*dy)>=radius) continue;
      if(!matches) matches=new Map();
      for(const [id,dock] of ids) {
        if(!matches.has(id) || (id===chosen && dock===selected)) matches.set(id,dock);
      }
    }
    return matches || null;
  }
  function click(wp) {
    const ids=hit(wp);
    if (!ids || typeof WorkflowsWindow==='undefined') return false;
    if (typeof ids==='string') return WorkflowsWindow.openMachine(ids);
    if (ids.size>1 && (highlightOnly || !ids.has(chosen))) return WorkflowsWindow.chooseRoutes(new Map(ids));
    return WorkflowsWindow.openMachine(ids.get(chosen)||ids.values().next().value);
  }
  // Build renders the same saved floor in world coordinates. The separate
  // belt renderer never receives simulation ticks, jobs or preview crates.
  let editor, editorEngine;
  function buildFloor(st) {
    if(!st?.doc?.().meta?.workflows?.length || typeof WorkRoutes==='undefined') return null;
    const list=WorkRoutes.routes(st,Pipeline);
    if(editor?.list===list) return editor;
    const desks=list.filter(r=>r.physical && r.fits).flatMap(r=>r.desks);
    editor=project(list,{tx:0,ty:0},st,false);
    editor.props=desks.length?st.props().concat(desks):st.props();
    return editor;
  }
  function drawBuild(ctx,st,T,now) {
    const floor=buildFloor(st);
    if(!floor) return;
    if(floor.belts.length) {
      if(!editorEngine) editorEngine=Conveyor.create();
      editorEngine.drawBelts(ctx,now,T,floor.belts,{});
    }
    for (const p of floor.ports.values()) if(!p.other) {
      port(ctx,T,p,false);port(ctx,T,p,true);
    }
  }
  function port(ctx,T,p,lights) {
    if (typeof WorkstationArm==='undefined') return;
    ctx.save();
    ctx.translate((p.x+.5)*T,(p.y+.5)*T);
    ctx.scale(T/12,T/12);
    if(lights) WorkstationArm.trayLamp(ctx,p.edge,p.kind==='IN',p.id===chosen);
    else WorkstationArm.tray(ctx,p.edge);
    ctx.restore();
  }
  // In overview one stationary trace marks only the shared stretch of a
  // hallway. Index it once per set of active routes, not once per frame.
  function sharedHall(st,routes,T) {
    const prior=scene.hall;
    if(prior && prior.T===T && prior.routes.length===routes.length &&
      routes.every((r,i)=>r===prior.routes[i])) return prior;
    const edges=new Map(), tiles=new Set(), links=[];
    for(const r of routes) {
      let prev, leg, corridor=false;
      for(const s of r.segments) {
        const inHall=st.roomById(s.room)?.kind==='corridor';
        for(const p of s.tiles) {
          if(prev && leg===s.to && (inHall || corridor)) {
            const a=key(prev), b=key(p), edge=a<b?a+'|'+b:b+'|'+a;
            let span=edges.get(edge);
            if(!span) {
              span={a:scene.local(prev),b:scene.local(p),ids:new Map()};
              edges.set(edge,span);
            }
            if(!span.ids.has(r.row.id)) span.ids.set(r.row.id,r.row.tasks[s.to].id);
          }
          prev=p;leg=s.to;corridor=inHall;
        }
      }
    }
    for(const {a,b,ids} of edges.values()) if(ids.size>1) {
      tiles.add(key(a));tiles.add(key(b));
      links.push({x:(a.x+.5)*T,y:(a.y+.5)*T,u:(b.x+.5)*T,v:(b.y+.5)*T,ids});
    }
    return scene.hall={routes,T,links,tiles};
  }
  // A live bay is evidence of work at one seat. Only a chain event can
  // light the receiving seat. Reused desks get one light even in a burst.
  function mark(lights,p,state,at) {
    if(!p) return;
    let light=lights.get(p.id);
    if(!light) lights.set(p.id,light={p});
    if(at!=null) light.at=Math.max(light.at ?? -Infinity,at);
    else if(light.state!=='waiting') light.state=state;
  }
  function background(ctx,now,px) {
    const {hall,lights,T,reduced}=frame;
    if(hall?.links.length) {
      ctx.save();ctx.strokeStyle='#85ffcb';ctx.globalAlpha=.65;
      ctx.lineWidth=1.35*px;ctx.beginPath();
      for(const {x,y,u,v} of hall.links){ctx.moveTo(x,y);ctx.lineTo(u,v);}
      ctx.stroke();ctx.restore();
    }
    if(!lights.size) return;
    ctx.save();
    const width=Math.max(.42*T,3*px),height=Math.max(.13*T,1.4*px);
    for(const {p,state,at} of lights.values()) {
      const waiting=state==='waiting';
      const x=(p.x-scene.origin.tx+(p.w||1)/2)*T, y=(p.y-scene.origin.ty+(p.h||1)-.18)*T;
      ctx.fillStyle=waiting?'#ffbf61':'#85ffcb';
      const steady=state==='working' ? .62+.24*Math.sin(now/480+p.x*.8+p.y*1.7) : 0;
      const flash=at==null ? 0 : Math.sin(Math.PI*Math.max(0,Math.min(1,(now-at)/1050)));
      ctx.globalAlpha=reduced || waiting ? .8 : Math.max(steady,flash);
      ctx.fillRect(x-width/2,y-height/2,width,height);
    }
    ctx.restore();
  }
  function draw(ctx,st,geo,T,scale,now,reduced) {
    if(!st?.getSeq || !draft && !st.doc()?.meta?.workflows?.length) { scene=frame=null; return; }
    if (draft && st!==draft.st) draft=review=null;
    if (draft?.floor && st.getSeq()!==draft.seq) { draft=review=null; }
    if (draft && st.getSeq()!==draft.seq) {
      const row=draft.route.row;
      review={row,...WorkRoutes.geometry(st,row)};
      draft={...draft,seq:st.getSeq(),route:review};
    }
    const list=WorkRoutes.routes(st,Pipeline);
    if(!scene || scene.list!==list || scene.chosen!==chosen || scene.draft!==draft || scene.origin!==geo.origin) {
      scene=project(list,geo.origin,st);
      if(review && !draft) review=list.find(r=>r.row.id===chosen) || null;
    }
    const live={}, show=[], lights=new Map(), quietRuns=new Set(), animated=[], time=performance.now();
    const overview=!draft && (!chosen || highlightOnly);
    for(const [id,p] of pulses) if(time-p.at>1650) pulses.delete(id);
    for(const r of list) {
      const id=r.row.id, sent=pulses.get(id), i=sent?r.row.tasks.findIndex(t=>t.id===sent.dock):-1;
      const pulse=i<0?null:{...sent,i};
      if((draft?.floor && id===draft.replaces) || (!['saved','once'].includes(r.row.mode) && !pulse)) continue;
      const seats=[];
      for(let i=0;i<r.row.tasks.length;i++) {
        const {state,runId}=World.bayLive?.(r.row.tasks[i].id) || {};
        if(state==='working' || state==='waiting') seats.push({p:r.desks[i],state,runId});
      }
      const active=!!pulse || !!seats.length;
      if(!active && chosen!==id) continue;
      if(r.fits || (!overview && chosen===id) || !active) {
        if(active && r.fits) for(const s of r.segments) for(const t of s.tiles) live[key(scene.local(t))]=true;
        show.push({r,active,pulse});
      } else animated.push({r,active,pulse,seats});
    }
    // In a quiet room the only running line is already unambiguous.
    if(overview && animated.length===1) show.push(animated.pop());
    const hall=overview && animated.length>1 ? sharedHall(st,animated.map(a=>a.r),T) : null;
    for(const {r,seats,pulse} of animated) {
      for(const {p,state,runId} of seats) {
        mark(lights,p,state);
        // Match the exact run. Chat or a different job on the same agent
        // still owns its own label, as does work without a visible desk.
        if(p && state==='working' && runId) quietRuns.add(runId);
      }
      if(pulse) {
        mark(lights,r.desks[pulse.i-1],'sent',pulse.at);
        mark(lights,r.desks[pulse.i],'received',pulse.at+600);
      }
    }
    if(draft) show.push({r:draft.route,active:false});
    frame={T,scale,st,show,reduced,lights,quietRuns,hall,links:[],labels:[],roomLabels:[]};
    if(scene.belts.length) {
      if(!engine) engine=Conveyor.create();
      engine.drawBelts(ctx,reduced?0:now,T,scene.belts,live);
    }
    // A receiver is part of the machine. The desk covers its flange and
    // a passing agent occludes the steel, just as on the main console.
    for (const p of scene.ports.values()) if(!p.other) port(ctx,T,p,false);
  }
  function arrow(ctx,t,T) {
    ctx.save();ctx.translate((t.x+.5)*T,(t.y+.5)*T);ctx.rotate(({E:0,S:1,W:2,N:3})[t.dir]*Math.PI/2);
    ctx.beginPath();ctx.moveTo(-T*.1,-T*.15);ctx.lineTo(T*.1,0);ctx.lineTo(-T*.1,T*.15);ctx.stroke();
    ctx.restore();
  }
  // The operator arm and visible product share a single confirmed handoff.
  // Only the source of this exact event may pick up the box. Like a manual
  // bay, lift it for the first tile, then let the ordinary belt take over.
  function lift(rig) {
    if(!scene || !frame || frame.reduced) return;
    const {T}=frame, now=performance.now();
    for(const item of frame.show) {
      const {r,pulse}=item;
      if(!r.fits || !pulse?.i) continue;
      const from=r.desks[pulse.i-1];
      if(from?.t!=='bay' || from.id!==pulse.fromDock || from.agentId!==pulse.from) continue;
      const tiles=r.segments.find(s=>s.to===pulse.i)?.tiles;
      if(!tiles?.length) continue;
      const age=Math.max(0,now-pulse.at);
      const prog=age/Math.min(800,1650/Math.max(1,tiles.length-1));
      if(prog>=.68) continue;
      const p=scene.local(tiles[0]), q=scene.local(tiles[1] || tiles[0]);
      const f=age*(tiles.length-1)/1650;
      item.carry=rig.lift({id:pulse.at,...p,prog,payload:{
        kind:'chain',box:'product',fromDockId:from.id,fromAgentId:from.agentId
      }}, (p.x+.5+(q.x-p.x)*f)*T,(p.y+.5+(q.y-p.y)*f)*T);
    }
  }
  function overlay(ctx) {
    if(!frame || !scene) return;
    const {T,scale,st,show,reduced}=frame, {local}=scene, px=(window.devicePixelRatio||1)/scale;
    frame.labels.length=0;
    frame.links=frame.hall ? frame.hall.links.slice() : [];
    // Desk signs are painted after the conveyor pass. Reserve their strip so
    // an incoming room name cannot disappear behind the receiving agent.
    const unit=1/Math.max(.6,scale);
    const reserved=frame.roomLabels.slice();
    if (chosen && show.some(a=>a.r.row.id===chosen && a.r.ports.length)) for(const p of st.props()) {
      if(!p.agentId || (p.t!=='desk' && p.t!=='desk2')) continue;
      const desk=local(p), cx=(desk.x+(p.w||1)/2)*T;
      reserved.push({x:cx-62*unit,y:desk.y*T-T-19*unit,w:124*unit,h:19*unit});
    }
    if(draft?.grow) {
      const rect=draft.grow.rect, start=local({x:rect.x1,y:rect.y1});
      ctx.save();ctx.strokeStyle='#ffd18b';ctx.lineWidth=1.6*px;
      ctx.setLineDash([5*px,3*px]);
      ctx.strokeRect(start.x*T,start.y*T,(rect.x2-rect.x1+1)*T,(rect.y2-rect.y1+1)*T);
      ctx.restore();
    }
    const pt=p=>[(p.x+(p.w||1)/2)*T,(p.y+(p.h||1)/2)*T];
    ctx.save();
    // The floor lighting can make idle steel disappear. Keep its lamps
    // legible even in the overview without adding motion to an idle line.
    if (!chosen && scene.belts.length) {
      ctx.save();
      ctx.strokeStyle='#ffcf8ad9';ctx.lineWidth=Math.min(T*.12,px);
      for (const t of scene.belts) arrow(ctx,t,T);
      ctx.restore();
    }
    for(const p of scene.ports.values()) {
      const x=p.x*T, y=p.y*T;
      if (!p.other) {
        port(ctx,T,p,true);
        continue;
      }
      ctx.save(); ctx.translate(x+T/2,y+T/2);
      ctx.rotate(({E:0,S:1,W:2,N:3})[p.dir]*Math.PI/2);
      ctx.fillStyle='#80e7fa';
      for (const side of [-1,1]) ctx.fillRect(-.36*T,side*.4*T-px,T*.72,px*2);
      ctx.restore();
    }
    background(ctx,performance.now(),px);
    for(const {r,active,pulse,carry} of show) {
      const focused=!draft && !highlightOnly && chosen===r.row.id;
      const color=active?'#85ffcb':'#ffd18b';
      const seats=r.desks.map(p=>p && local(p));
      ctx.lineWidth=1.3*px; ctx.strokeStyle=color;
      // Group by handoff, never by room. The corridor, draft, click path
      // and crate must all visit the same tile centers in the same order.
      const legs=new Map();
      for (const s of r.segments) {
        if (!legs.has(s.to)) legs.set(s.to,[]);
        for(const tile of s.tiles) legs.get(s.to).push(local(tile));
      }
      for (const [to,path] of legs) {
        ctx.save();
        if(r.fits) {
          // Highlight the steel rails above the light map. Meet each bend
          // at its miter, leaving the original rollers and corners visible.
          const direction={E:[1,0],W:[-1,0],S:[0,1],N:[0,-1]};
          ctx.globalAlpha=active ? .92 : .74;
          ctx.lineWidth=Math.min(T*.12,px);
          for (const offset of [-T*.39,T*.39]) {
            ctx.beginPath();
            let prev=direction[path[0].entry || path[0].dir];
            for (let i=0;i<path.length;i++) {
              const tile=path[i], [x,y]=pt(tile), [a,b]=prev, [u,v]=direction[tile.dir];
              if(!i) ctx.moveTo(x-a*T/2-b*offset,y-b*T/2+a*offset);
              if(a!==u || b!==v) ctx.lineTo(x-(b+v)*offset,y+(a+u)*offset);
              if(i===path.length-1) ctx.lineTo(x+u*T/2-v*offset,y+v*T/2+u*offset);
              prev=direction[tile.dir];
            }
            ctx.stroke();
          }
          for (const t of path) arrow(ctx,t,T);
        } else if(active || focused || r.row.mode==='draft') {
          ctx.setLineDash([4*px,3*px]); ctx.globalAlpha=.95;
          ctx.lineDashOffset=reduced || !active?0:-(performance.now()/52%7)*px;
          ctx.beginPath();
          const ids=new Map([[r.row.id,r.row.tasks[to].id]]);
          let [x,y]=pt(path[0]);
          ctx.moveTo(x,y);
          if (path.length===1) {
            ctx.lineTo(x+px,y);
            if(active || focused) frame.links.push({x,y,u:x,v:y,ids});
          }
          for(const p of path.slice(1)) {
            const [u,v]=pt(p);
            ctx.lineTo(u,v);
            if(active || focused) frame.links.push({x,y,u,v,ids});
            x=u; y=v;
          }
          ctx.stroke();
        }
        ctx.restore();
      }
      if(r.row.id===chosen && seats[step]) {
        const p=seats[step];
        ctx.strokeRect(p.x*T-1,p.y*T-1,p.w*T+2,p.h*T+2);
      }
      const path=pulse && legs.get(pulse.i);
      if(path?.length) {
        const t=reduced ? .8 : Math.min(1,Math.max(0,(performance.now()-pulse.at)/1650));
        const offset=t*(path.length-1), f=offset%1;
        const [x,y]=pt(path[Math.floor(offset)]), [u,v]=pt(path[Math.ceil(offset)]);
        Conveyor.drawCrate(ctx,carry?.x ?? x+(u-x)*f,carry?.y ?? y+(v-y)*f,'product');
      }
      // A closed door or a packed floor has no walkable line. On a real
      // handoff, signal departure and arrival at the seats without drawing
      // through the wall. Nothing animates while merely editing or idle.
      if(pulse && !path?.length && !r.physical) {
        const progress=(performance.now()-pulse.at)/1650;
        for(const i of [pulse.i-1,pulse.i]) {
          const p=seats[i];
          if(!p) continue;
          const t=reduced ? .5 : Math.min(1,Math.max(0,progress*1.6-(i===pulse.i ? .6 : 0)));
          const [x,y]=pt(p);
          ctx.save();ctx.globalAlpha=Math.sin(t*Math.PI);
          ctx.beginPath();ctx.arc(x,y,T*(.55+t),0,2*Math.PI);ctx.stroke();ctx.restore();
        }
      }
      if(r.row.id===chosen) for(const p of r.ports) {
        const [x,y]=pt(local(p));
        const scope=typeof RoomScope!=='undefined' && RoomScope;
        if (sharedFloor(st,p)) continue;
        const dest=p.other && (scope?.nameRecord?.(st,p.other) || st.roomById(p.other));
        const label=p.other?p.kind+' '+(dest?.name||'').toUpperCase():p.kind==='IN'?'INBOX':'OUTBOX';
        ctx.save();
        ctx.textAlign='center';ctx.font='15px VT323, monospace';ctx.textBaseline='top';
        const w=Math.min(156,ctx.measureText(label).width)+8;
        // IN and OUT reserve their space first. Try both sides of a transfer
        // port before dropping one row. Paint and hit-test the very same box.
        const box={x:0,y:y+T*.55,w:w*px,h:17*px,ids:scene.hits.get(key(local(p)))};
        const gap=3*px;
        const overlaps=b=>box.x<b.x+b.w+gap && box.x+box.w+gap>b.x &&
          box.y<b.y+b.h+gap && box.y+box.h+gap>b.y;
        const free=()=>!frame.labels.some(overlaps) && !reserved.some(overlaps) &&
          !coversTrack(box.x,box.y,box.w,box.h);
        const side=p.kind==='TO'?-1:1;
        const vertical=p.other && (p.dir==='N' || p.dir==='S');
        const dx=vertical ? box.w/2+T*.6+gap : (w/2-7)*px;
        if (vertical) box.y=y-box.h/2;
        else if (p.kind==='TO') box.y=y-T*.6-box.h;
        else if (p.kind==='FROM') box.y=y+T*.6;
        // Keep a receiver name beside its actual tray. At room scale a
        // centered name can hit the adjacent belt, then drift past the
        // opposite computer looking for a free row.
        const edge=scene.ports.get(key(local(p)))?.edge;
        let seated=false;
        if(!p.other && (edge===0 || edge===2)) {
          const direction=edge===0?-1:1;
          // At low zoom two reserved nameplates can leave no space above
          // or below the receiver. Stay level with it and extend a leader.
          box.y=y-box.h/2;
          for(let extra=0;extra<=72*px;extra+=6*px) {
            box.x=x-box.w/2+direction*(T*.5+box.w/2+gap+extra);
            if(!free()) continue;
            if(extra) {
              ctx.save();ctx.lineWidth=px;ctx.strokeStyle=p.kind==='IN'?'#76b3bd':'#c79759';
              ctx.beginPath();ctx.moveTo(x+direction*T*.5,y);
              ctx.lineTo(x+direction*(T*.5+gap+extra),y);ctx.stroke();ctx.restore();
            }
            seated=true;
            break;
          }
          if(!seated) box.y=y+T*.55;
        }
        const preferred=box.y;
        for (let n=0;!seated;n++) {
          // Search outward on both sides of a threshold. Dropping rows in
          // only one direction can push a sign out of the room entirely.
          if (p.other) box.y=preferred+(n%2?-1:1)*Math.ceil(n/2)*(gap+box.h)/(vertical?3:1);
          box.x=x-box.w/2+(p.other?side*dx:0);
          if (free()) break;
          if (p.other) {
            box.x-=2*side*dx;
            if (free()) break;
          }
          box.y+=box.h+gap;
        }
        frame.labels.push(box);
        ctx.translate(box.x+box.w/2,box.y); ctx.scale(px,px);
        const ink=p.other?'#96edff':p.kind==='IN'?'#9ee6ed':'#ffce87';
        ctx.fillStyle='#0c1015f0';ctx.fillRect(-w/2,0,w,17);
        ctx.fillStyle='#62605b';ctx.fillRect(-w/2,0,w,1);
        ctx.fillStyle=ink;ctx.fillText(label,0,1,w-8);ctx.restore();
      }
    }
    ctx.restore();
  }
  return {focus,track,preview,previewFloor,stations,buildFloor,drawBuild,start:focus,owns,placed,click,hit,draw,lift,overlay,reviewRects,reviewShare,visibleRoom,visibleDesk,coversRoute,reserveRoom:b=>frame?.roomLabels.push(b),moving:()=>moving,
    quietRun:runId=>!!frame?.quietRuns.has(runId),
    highlight(key){stopWatching();draft=review=null; chosen=key; step=0; highlightOnly=true;},
    clear(){stopWatching();chosen='';step=0; draft=review=null; highlightOnly=false;},finish(key){pulses.delete(key);}};
})();
