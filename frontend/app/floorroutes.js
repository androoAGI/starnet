/* Rendering only. The saved route, shared computers and sidecar events own
   the state. No demo traffic, physics callbacks or duplicate station props. */
const FloorRoutes = (() => {
  'use strict';
  let chosen='', step=0, moving=false, engine, scene, frame, draft=null, highlightOnly=false;
  const pulses=new Map(), owns=id=>/^wf_[a-f0-9]{24}_d[0-5]$/.test(id);
  function focus(line,i=0) {
    if(!line?.route) return false;
    chosen=line.key; step=i; draft=null; highlightOnly=false;
    const room=line.route.rooms[i] || line.roomId;
    moving=true;
    try {
      if (RoomScope.activeRoomId()!==room) RoomScope.setRoom(room,{pan:false});
      World.frameReviewRoom?.(room);
    } finally { moving=false; }
    return true;
  }
  function preview(st,d) {
    const row={id:'preview',mode:'draft',tasks:d.tasks.map(t=>({aid:t.aid}))};
    const route={row,...WorkRoutes.geometry(st,row)};
    focus({key:row.id,route,roomId:d.room},d.i);
    draft={route,st,seq:st.getSeq()};
  }
  function placed(p) {
    if (!owns(p.dockId)) return false;
    const id=p.dockId.slice(0,27);
    if (p.kind==='chain' && p.from && (!p.lineId || p.lineId===id)) {
      pulses.set(id,{i:+p.dockId.slice(-1),at:performance.now()});
    }
    return true;
  }
  const key=p=>p.x+','+p.y;
  function project(list,origin) {
    const local=p=>({...p,x:p.x-origin.tx,y:p.y-origin.ty});
    const collect=new Map(), ports=new Map(), hits=new Map(), desks=new Map();
    const register=(p,r,i)=>{
      if (!hits.has(key(p))) hits.set(key(p),new Map());
      hits.get(key(p)).set(r.row.id,r.row.id+'_'+i);
    };
    // Shared tiles draw once. A selected route determines their direction.
    for (const r of [...list].sort((a,b)=>Number(a.row.id===chosen)-Number(b.row.id===chosen))) {
      if (r.row.mode==='saved') for (const p of r.desks) {
        if(!p) continue;
        const a=local(p);
        for(let x=a.x;x<a.x+(p.w||1);x++) for(let y=a.y;y<a.y+(p.h||1);y++) desks.set(x+','+y,p.id);
      }
      if (!r.fits) continue;
      for(const s of r.segments) for(const t of s.tiles) {
        const p=local(t);
        collect.set(key(p),p); register(p,r,'d'+s.to);
      }
      for(const t of r.ports) {
        const p=local(t);
        ports.set(key(p),{...p,id:r.row.id});
        register(p,r,t.kind==='IN'?'in':t.kind==='OUT'?'out':'d'+(t.i+(t.kind==='TO'?1:-1)));
      }
    }
    return {list,origin,chosen,hits,ports,desks,belts:Array.from(collect.values()),local};
  }
  function hit(wp) {
    if(!wp || !scene || !frame) return null;
    for(const label of frame.labels) if(wp.x>=label.x && wp.x<=label.x+label.w && wp.y>=label.y && wp.y<=label.y+label.h) return label.ids;
    const tile=Math.floor(wp.x/frame.T)+','+Math.floor(wp.y/frame.T);
    const here=scene.hits.get(tile) || scene.desks.get(tile);
    if(here) return here;
    for(const {x,y,u,v,ids} of frame.links) {
      const dx=u-x,dy=v-y, k=((wp.x-x)*dx+(wp.y-y)*dy)/(dx*dx+dy*dy);
      if(k>0 && k<1 && Math.hypot(wp.x-x-k*dx,wp.y-y-k*dy)<5/frame.scale) return ids;
    }
    return null;
  }
  function click(wp) {
    const ids=hit(wp);
    if (!ids || typeof WorkflowsWindow==='undefined') return false;
    if (typeof ids==='string') return WorkflowsWindow.openMachine(ids);
    if (ids.size>1 && (highlightOnly || !ids.has(chosen))) return WorkflowsWindow.chooseRoutes(new Map(ids));
    return WorkflowsWindow.openMachine(ids.get(chosen)||ids.values().next().value);
  }
  function port(ctx,x,y,T,p,lit) {
    // A recessed steel receiver with a direction lamp, inset in one floor tile.
    const c=p.kind==='IN'||p.kind==='FROM'?'#76dffa':'#ffbe62';
    ctx.save(); ctx.translate(x,y); ctx.scale(T/12,T/12);
    ctx.fillStyle='#090e13'; ctx.fillRect(0,1,12,11);
    ctx.fillStyle='#36444b'; ctx.fillRect(1,0,10,10);
    ctx.fillStyle='#788384'; ctx.fillRect(1,0,10,1);
    ctx.fillStyle='#151c23'; ctx.fillRect(2,2,8,7);
    ctx.fillStyle='#526060'; ctx.fillRect(2,9,8,1);
    ctx.fillStyle=c; ctx.globalAlpha=lit?1:.72;
    ctx.fillRect(2,1,8,1);
    if (p.kind==='FROM'||p.kind==='TO') { ctx.fillRect(4,4,4,1); ctx.fillRect(4,6,4,1); }
    else for(let i=0;i<3;i++) ctx.fillRect(3+i,3+(p.kind==='IN'?i:2-i),6-2*i,1);
    ctx.restore();
  }
  function draw(ctx,st,geo,T,scale,now,reduced) {
    if(!st?.getSeq || !draft && !st.doc()?.meta?.workflows?.length) { scene=frame=null; return; }
    if(draft && (st!==draft.st || st.getSeq()!==draft.seq)) draft=null;
    const list=WorkRoutes.routes(st,Pipeline);
    if(!scene || scene.list!==list || scene.chosen!==chosen || scene.origin!==geo.origin) scene=project(list,geo.origin);
    const live={}, hot=new Set(), show=[];
    for(const [id,p] of pulses) if(performance.now()-p.at>1650) pulses.delete(id);
    for(const r of list) {
      const id=r.row.id, pulse=pulses.get(id);
      if(!['saved','once'].includes(r.row.mode) && !pulse) continue;
      const active=!!pulse || r.row.tasks.some((t,i)=>['working','waiting'].includes(World.bayLive?.(id+'_d'+i)?.state));
      if(active) hot.add(id);
      if(!active && chosen!==id) continue;
      if(active) for (const s of r.segments) for(const t of s.tiles) live[key(scene.local(t))]=true;
      show.push({r,active,pulse});
    }
    if(draft) show.push({r:draft.route,active:false});
    frame={T,scale,st,show,reduced,links:[],labels:[]};
    if(scene.belts.length) {
      if(!engine) engine=Conveyor.create();
      engine.drawBelts(ctx,reduced?0:now,T,scene.belts,live);
    }
    for(const p of scene.ports.values()) port(ctx,p.x*T,p.y*T,T,p,p.id===chosen || hot.has(p.id));
  }
  function overlay(ctx) {
    if(!frame || !scene) return;
    const {T,scale,st,show,reduced}=frame, {local}=scene, px=(window.devicePixelRatio||1)/scale;
    frame.labels.length=0;
    // Desk signs are painted after the conveyor pass. Reserve their strip so
    // an incoming room name cannot disappear behind the receiving agent.
    const unit=1/Math.max(.6,scale);
    const reserved=[];
    if (chosen && show.some(a=>a.r.row.id===chosen && a.r.ports.length)) for(const p of st.props()) {
      if(!p.agentId || (p.t!=='desk' && p.t!=='desk2')) continue;
      const desk=local(p), cx=(desk.x+(p.w||1)/2)*T;
      reserved.push({x:cx-62*unit,y:desk.y*T-T-19*unit,w:124*unit,h:19*unit});
    }
    const pt=p=>[(p.x+(p.w||1)/2)*T,(p.y+(p.h||1)/2)*T];
    ctx.save();
    for(const {r,active,pulse} of show) {
      const color=active?'#85ffcb':'#ffd18b';
      const seats=r.desks.map(p=>p && local(p));
      ctx.lineWidth=1.3*px; ctx.strokeStyle=color;
      // The lighting pass can swallow dark steel at overview zoom. Edge
      // lights identify the chosen track without implying a moving job.
      if(r.fits) {
        ctx.save();
        for(const s of r.segments) for(const tile of s.tiles) {
          const [x,y]=pt(local(tile));
          ctx.save(); ctx.translate(x,y);
          ctx.rotate(({E:0,S:1,W:2,N:3})[tile.dir]*Math.PI/2);
          ctx.globalAlpha=active ? .86 : .64;
          ctx.fillStyle=color;
          for(const sign of [-1,1]) ctx.fillRect(-T*.49,T*.42*sign-px*.5,T*.98,px);
          ctx.beginPath();ctx.moveTo(-T*.075,-T*.13);ctx.lineTo(T*.075,0);ctx.lineTo(-T*.075,T*.13);ctx.stroke();
          ctx.restore();
        }
        ctx.restore();
      }
      if(!r.fits && (active || r.row.mode==='draft')) {
        ctx.save(); ctx.setLineDash([4*px,4*px]); ctx.globalAlpha=.85;
        ctx.lineDashOffset=reduced || !active?0:-(performance.now()/52%8)*px;
        for(let i=1;i<seats.length;i++) {
          if(!seats[i-1] || !seats[i]) continue;
          const [x,y]=pt(seats[i-1]), [u,v]=pt(seats[i]);
          ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(u,v);ctx.stroke();
          if (active) frame.links.push({x,y,u,v,ids:new Map([[r.row.id,r.row.id+'_d'+i]])});
        }
        ctx.restore();
      }
      if(r.row.id===chosen && seats[step]) {
        const p=seats[step];
        ctx.strokeRect(p.x*T-1,p.y*T-1,p.w*T+2,p.h*T+2);
      }
      if(pulse) {
        const pieces=r.segments.filter(s=>s.to===pulse.i).map(s=>s.tiles.map(local));
        if(!pieces.length && seats[pulse.i-1] && seats[pulse.i]) pieces.push([seats[pulse.i-1],seats[pulse.i]]);
        const t=(reduced ? .8 : Math.min(.999,(performance.now()-pulse.at)/1650))*pieces.length;
        const path=pieces[Math.floor(t)];
        if(path?.length) {
          const offset=(t%1)*(path.length-1), f=offset%1;
          const [x,y]=pt(path[Math.floor(offset)]), [u,v]=pt(path[Math.ceil(offset)]);
          Conveyor.drawCrate(ctx,x+(u-x)*f,y+(v-y)*f,'product');
        }
      }
      if(r.row.id===chosen) for(const p of r.ports) {
        const [x,y]=pt(local(p));
        const label=p.other?p.kind+' '+(st.roomById(p.other)?.name||'').toUpperCase():p.kind==='IN'?'INBOX':'OUTBOX';
        ctx.save();
        ctx.textAlign='center';ctx.font='15px VT323, monospace';ctx.textBaseline='top';
        const w=Math.min(156,ctx.measureText(label).width)+8;
        // IN and OUT reserve their space first. Try both sides of a transfer
        // port before dropping one row. Paint and hit-test the very same box.
        const box={x:0,y:y+T*.55,w:w*px,h:17*px,ids:scene.hits.get(key(local(p)))};
        const gap=3*px;
        const overlaps=b=>box.x<b.x+b.w+gap && box.x+box.w+gap>b.x &&
          box.y<b.y+b.h+gap && box.y+box.h+gap>b.y;
        const free=()=>!frame.labels.some(overlaps) && !reserved.some(overlaps);
        const side=p.kind==='TO'?-1:1;
        const dx=(14+w/2)*px;
        if (p.other) box.y-=14*px;
        for (;;) {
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
        ctx.fillStyle='#0c1015f0';ctx.fillRect(-w/2,0,w,17);
        ctx.fillStyle=color;ctx.fillText(label,0,1,w-8);ctx.restore();
      }
    }
    ctx.restore();
  }
  return {focus,preview,start:focus,owns,placed,click,hit,draw,overlay,moving:()=>moving,
    highlight(key){draft=null; chosen=key; step=0; highlightOnly=true;},
    clear(){chosen='';step=0; draft=null; highlightOnly=false;},finish(key){pulses.delete(key);}};
})();
