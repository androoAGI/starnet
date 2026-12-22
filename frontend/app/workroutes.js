/* A workflow owns instructions, never an agent's seat. The drawn floor is a
   projection of those instructions and the current room geometry. */
const WorkRoutes = (() => {
  'use strict';
  const rows=(st,P)=>P.workflowRows(st.doc().meta.workflows);
  const at=(x,y)=>x+','+y;
  const dirs=[[1,0,'E'],[0,1,'S'],[-1,0,'W'],[0,-1,'N']];
  const layouts=()=>typeof WorkstationLayout!=='undefined'?WorkstationLayout:typeof require==='function'?require('./workstationlayout'):null;
  const desk=(st,id)=>st.homeWorkstation?st.homeWorkstation(id):st.props().find(p=>p.agentId===id && st.capForProp(p.t)==='computer');
  const room=(st,p)=>p && st.roomAt(p.x,p.y);
  const cache=new WeakMap();
  // Keep the same door and wall clearance as the walking crew. Canvas
  // geometry is local to a padded origin, whereas workflow tiles are global.
  const floors=new WeakMap();
  function floorOf(st) {
    const seq=st.getSeq(), prior=floors.get(st);
    if (prior?.seq===seq) return prior;
    const geo=st.projectGeometry({},true), T=geo.TILE, {tx,ty}=geo.origin;
    const clear=(x,y,a=x,b=y)=>geo.clearFootSegment(
      (x-tx+.5)*T,(y-ty+.5)*T,(a-tx+.5)*T,(b-ty+.5)*T);
    const fixed=new Set(Object.keys(st.doc().belts||{}));
    // A temporary pulse must not appear to enter another workflow's station.
    for(const row of Array.isArray(st.doc().meta?.workflows)?st.doc().meta.workflows:[]) {
      if(!row?.layout || row.mode!=='saved') continue;
      const r=layouts()?.geometry(st,row);
      if(!r) continue;
      for(const p of r.desks) for(let x=0;x<p.w;x++) for(let y=0;y<p.h;y++) fixed.add(at(p.x+x,p.y+y));
      for(const t of [...r.ports,...r.segments.flatMap(s=>s.tiles)]) fixed.add(at(t.x,t.y));
    }
    for (const p of st.props()) {
      for(let x=p.x;x<p.x+(p.w||1);x++) for(let y=p.y;y<p.y+(p.h||1);y++) fixed.add(at(x,y));
    }
    const result={seq,clear,fixed,geo};
    floors.set(st,result);
    return result;
  }
  // A desk stays in the chosen room (including its open floor extensions).
  // Search from the real spawn so a sealed-off annex cannot strand the crew.
  function placeDesk(st,aid,roomIds) {
    if(!aid || desk(st,aid)) return {ok:false,msg:'Check this agent’s workstation again.'};
    const anchor=typeof PropAnchor!=='undefined'?PropAnchor:require('./propanchor');
    const {geo,fixed}=floorOf(st), spawn=st.spawnRoomId();
    const seats={bay:true};
    for(const p of st.props()) if(st.capForProp(p.t)==='computer') seats[p.t]=true;
    const spot=geo.zones[spawn] && anchor.fleetDesk(geo,spawn,seats,(x,y)=>{
      if(!roomIds.includes(st.roomAt(x,y))) return false;
      // Leave the desk and its chair clear of belts and WORK hardware.
      for(let a=x;a<=x+1;a++) for(let b=y;b<=y+1;b++) if(fixed.has(at(a,b))) return false;
      return st.canPlaceProp('desk',x,y,2,1).ok;
    });
    if(!spot) return {ok:false,full:true};
    return st.transact(()=>{
      const added=st.addProp({t:'desk',...spot,w:2,h:1,block:true});
      if(!added.ok) return added;
      const seat=st.assignDesk(added.id,aid);
      if(!seat.ok) return seat;
      return desk(st,aid)?.id===added.id ? added : {ok:false,msg:'Couldn’t assign the desk.'};
    },'PLACE DESK');
  }
  function geometry(st,row) {
    const desks=row.tasks.map(t=>desk(st,t.aid));
    const rooms=desks.map(p=>room(st,p));
    const empty={desks,rooms,segments:[],ports:[],fits:false};
    if(row.mode==='saved' && row.layout) {
      const physical=layouts()?.geometry(st,row);
      if(physical) return physical;
      empty.displaced=true;
    }
    if (!desks.length || rooms.some(r=>!r) || !['saved','draft','once'].includes(row.mode)) return empty;
    const {clear,fixed}=floorOf(st), used=new Set();
    const blocked=(x,y)=>fixed.has(at(x,y)) || used.has(at(x,y));
    // Only the unobstructed perimeter of the real computer is a valid end.
    function mouths(p,right) {
      const x=p.x,y=p.y,w=p.w||1,h=p.h||1;
      const sides=[[x-1,y],[x+w,y],[x,y-1],[x+w-1,y-1],[x-1,y+h-1],[x+w,y+h-1],[x,y+h],[x+w-1,y+h]];
      if (right) [sides[0],sides[1]]=[sides[1],sides[0]];
      return sides.filter(([a,b])=>!blocked(a,b) && st.roomAt(a,b)===room(st,p) && clear(a,b));
    }
    // One orthogonal search per handoff. Keep the queue in direction order
    // on ties to avoid unnecessary corners. Never join independent wall tips.
    function path(i,j) {
      const dest=desks[j], foreign=rooms[i]!==rooms[j];
      const ends=new Set(mouths(dest,false).map(a=>at(...a)));
      const q=mouths(desks[i],true).map(([x,y])=>({x,y})), seen=new Set(q.map(p=>at(p.x,p.y)));
      if (!ends.size) return null;
      let best=null;
      for (let n=0;n<q.length;n++) {
        const v=q[n], {x,y}=v;
        if (ends.has(at(x,y))) { best=v; break; }
        for (let k=0;k<4;k++) {
          const dir=((v.dir||0)+k)%4, [dx,dy]=dirs[dir];
          const a=x+dx,b=y+dy,key=at(a,b);
          if (seen.has(key) || blocked(a,b) || (!foreign && st.roomAt(a,b)!==rooms[i]) || !clear(x,y,a,b)) continue;
          seen.add(key); q.push({x:a,y:b,parent:v,dir});
        }
      }
      if (!best) return null;
      const tiles=[];
      for(let v=best;v;v=v.parent) tiles.push({x:v.x,y:v.y});
      tiles.reverse();
      const src=desks[i], first=tiles[0];
      first.entry=first.x<src.x?'W':first.x>=src.x+(src.w||1)?'E':first.y<src.y?'N':'S';
      tiles.forEach((t,k)=>{
        const b=tiles[k+1];
        t.dir=b ? (b.x>t.x?'E':b.x<t.x?'W':b.y>t.y?'S':'N') :
          t.x<dest.x?'E':t.x>=dest.x+(dest.w||1)?'W':t.y<dest.y?'S':'N';
        used.add(at(t.x,t.y));
      });
      return tiles;
    }
    // Try reserving the return journey first if a greedy outbound line
    // took its lane. Temporary handoffs can reuse a corridor in sequence.
    const order=desks.map((_,j)=>j).filter(j=>j && desks[j].id!==desks[j-1].id);
    const legs=[];
    function reserve(indices,shared=false) {
      used.clear();
      for(const j of indices) {
        if (shared) used.clear();
        legs[j]=path(j-1,j);
        if(!legs[j]) return false;
      }
      return true;
    }
    const exclusive=reserve(order) || (order.length>1 && reserve(order.slice().reverse()));
    if (!exclusive && (order.length<2 || !reserve(order,true))) return empty;
    const segments=[];
    for(let j=1;j<desks.length;j++){
      if(!legs[j]) continue;
      let leg;
      for(const t of legs[j]) {
        const r=st.roomAt(t.x,t.y);
        if (!leg || r!==leg.room) {
          leg={tiles:[],room:r,to:j,foreign:rooms[j-1]!==rooms[j]}; segments.push(leg);
        }
        leg.tiles.push(t);
      }
    }
    return {...empty,segments};
  }
  function routes(st,P) {
    const seq=st.getSeq(), last=cache.get(st);
    if(last && last.seq===seq) return last.list;
    const list=rows(st,P).map(row=>({row,...geometry(st,row)}));
    cache.set(st,{seq,list});
    return list;
  }
  function lines(st,P) {
    return routes(st,P).map(route=>{
      const {row,desks}=route, key=row.id, intakeId=key+'_in', outbox=key+'_out';
      const steps=row.tasks.map((t,i)=>({id:t.id,n:i+1,role:'GENERALIST',agentId:t.aid,brief:t.text,
        hands:'',label:'',workstation:desks[i],desk:!!desk(st,t.aid)}));
      const flow={order:steps.map(s=>s.id),gates:[],docks:Object.fromEntries(steps.map((s,i)=>[s.id,{agentId:s.agentId,col:i,routed:true}]))};
      return {key,roomId:row.room,name:row.name,intakeId,intakes:[intakeId],outbox,outboxes:[outbox],flow,route,
        single:steps.length===1,steps,loops:false,sends:[],senderNames:[],sendNames:[],ready:{ready:steps.every(t=>t.desk)}};
    });
  }
  // A step keeps the id it was first saved with. One without an id in a saved
  // workflow is new: it never takes the place, or the results, of a removed step.
  function named(tasks,id,prior,fresh=()=>hex(4)) {
    const used=new Set();
    return tasks.map((t,i)=>{
      const own=!prior?id+'_d'+i:String(t.id).startsWith(id+'_d') && !used.has(t.id)?t.id:id+'_d'+fresh(i);
      used.add(own);
      return {id:own,aid:t.aid,text:t.text};
    });
  }
  // Floor appearance never changes a line's address, steps, permissions or history.
  // Only a freshly confirmed preview may add stations or extend a wall.
  function preview(st,env,d,id,physical=true) {
    const before=rows(st,env.Pipeline).find(w=>w.id===id);
    const row={id,name:d.name||'',room:d.room,mode:'saved',tasks:named(d.tasks,id,before,i=>'-new'+i)};
    if(!physical) return {ok:true,row,route:geometry(st,row),layout:null,grow:null};
    if(before?.layout) row.layout=before.layout;
    const placement=layouts().plan(st,row,env.WorldModel);
    if(!placement.ok) return placement;
    row.layout=placement.layout;
    return {...placement,row};
  }
  function samePlacement(a,b) {
    return !!b?.ok && a.row.id===b.row.id && a.row.room===b.row.room &&
      JSON.stringify(a.row.tasks)===JSON.stringify(b.row.tasks) &&
      JSON.stringify(a.layout)===JSON.stringify(b.layout) &&
      JSON.stringify(a.grow || null)===JSON.stringify(b.grow || null);
  }
  function setTarget(row,d) {
    if (!d.appId && d.appCreatedAt == null) {
      delete row.appId; delete row.appCreatedAt; return true;
    }
    if (typeof d.appId!=='string' || !/^[a-z0-9][a-z0-9-]{0,47}$/.test(d.appId) || !Number.isSafeInteger(d.appCreatedAt) || d.appCreatedAt<=0) return false;
    row.appId=d.appId; row.appCreatedAt=d.appCreatedAt; return true;
  }
  // Changing the destination of a scheduled workflow must never rewrite
  // its steps, expand rooms, change the schedule or start a run.
  function destination(st,P,d,target) {
    const prior=rows(st,P).find(w=>w.id===d.key);
    if (prior?.mode!=='saved' || JSON.stringify(prior)!==d.routeVersion)
      return {ok:false,msg:'This workflow changed. Reopen it in Work.'};
    const row={...prior};
    if (!setTarget(row,target)) return {ok:false,msg:'Choose the app again.'};
    st.setWorkflows(st.doc().meta.workflows.map(w=>w.id===d.key?row:w));
    if (!recorded(st.doc(),row)) return {ok:false,msg:'Couldn’t verify the app. Reopen this workflow.'};
    return {ok:true,row};
  }
  function change(st,env,d,mode,id,approved=null) {
    const {Pipeline:P}=env, prior=rows(st,P).find(w=>w.id===id);
    if(prior && JSON.stringify(prior)!==d.routeVersion || !prior && d.routeVersion)
      return {ok:false,msg:'This workflow changed. Reopen it in Work.'};
    const row={id,room:d.room,name:d.name.trim() || d.title,mode,
      tasks:named(d.tasks,id,prior).map(t=>({...t,text:t.text.trim()}))};
    if (d.requireInput ?? prior?.requireInput) row.requireInput=true;
    if (!setTarget(row,d)) return {ok:false,msg:'Choose the app again.'};
    if(!P.workflowRows([row]).length) return {ok:false,msg:'Check the name, agents and instructions.'};
    let grow=null;
    if(approved) {
      if(mode!=='saved' || !approved.ok || !approved.row)
        return {ok:false,msg:'Preview the conveyor before placing it.'};
      const current=preview(st,env,d,id,!!approved.layout);
      if(!samePlacement(approved,current))
        return {ok:false,msg:'The room or steps changed. Preview the layout again.'};
      grow=current.grow;
      if(current.layout) row.layout=current.layout;
    } else if(prior?.layout && (mode==='saved' || mode==='archived')) {
      // Renaming, editing a purpose, archiving or undoing an archive does
      // not create hardware. A different footprint needs a new preview.
      if(mode==='saved' && (prior.tasks.length!==row.tasks.length || prior.room!==row.room))
        return {ok:false,msg:'Preview the new conveyor layout first.'};
      row.layout=prior.layout;
    }
    const write=()=>{
      if(grow) {
        const res=st.resizeRoom(grow.id,grow.rect);
        if(!res.ok) return res;
      }
      if(approved && row.layout && !layouts().geometry(st,row))
        return {ok:false,msg:'Space changed. Your floor is unchanged. Preview again.'};
      if(d.pendingId) st.setWorkflowDrafts(st.doc().meta.workflowDrafts.filter(p=>p.id!==d.pendingId));
      const rest=(st.doc().meta.workflows||[]).filter(w=>w.id!==id);
      st.setWorkflows([row,...rest],mode==='once' || mode==='past');
      return {ok:true,key:id,row,grow};
    };
    return mode==='once' || mode==='past' ? write() : st.transact(write,'WORKFLOW');
  }
  function finish(st,P,id) {
    const list=st.doc().meta.workflows;
    if (!list?.some(w=>w.id===id && w.mode==='once')) return;
    st.setWorkflows(list.map(w=>w.id===id?{...w,mode:'past'}:w),true);
  }
  function recorded(doc,row) {
    const w=doc?.meta?.workflows?.find(w=>w.id===row.id);
    return !!w && w.name===row.name && w.room===row.room && w.mode===row.mode &&
      JSON.stringify(w.layout || null)===JSON.stringify(row.layout || null) &&
      !!w.requireInput===!!row.requireInput && w.appId===row.appId && w.appCreatedAt===row.appCreatedAt &&
      w.tasks?.length===row.tasks.length && w.tasks.every((t,i)=>{
        const s=row.tasks[i], counted=row.id+'_d'+i;
        return t.aid===s.aid && t.text===s.text && (t.id || counted)===(s.id || counted);
      });
  }
  const hex=n=>Array.from(crypto.getRandomValues(new Uint8Array(n)),b=>b.toString(16).padStart(2,'0')).join('');
  const key=()=>'wf_'+hex(12);
  return {rows,desk,placeDesk,geometry,routes,lines,change,destination,finish,recorded,key,preview};
})();
if(typeof module!=='undefined' && module.exports) module.exports=WorkRoutes;
