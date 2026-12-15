/* A workflow owns instructions, never an agent's seat. The drawn floor is a
   projection of those instructions and the current room geometry. */
const WorkRoutes = (() => {
  'use strict';
  const rows=(st,P)=>P.workflowRows(st.doc().meta.workflows);
  const at=(x,y)=>x+','+y;
  const dirs=[[1,0,'E'],[0,1,'S'],[-1,0,'W'],[0,-1,'N']];
  const desk=(st,id)=>st.props().find(p=>p.agentId===id && st.capForProp(p.t)==='computer');
  const room=(st,p)=>p && st.roomAt(p.x,p.y);
  const cache=new WeakMap();
  // Keep the same door and wall clearance as the walking crew. Canvas
  // geometry is local to a padded origin, whereas workflow tiles are global.
  const floors=new WeakMap();
  function floorOf(st) {
    const seq=st.getSeq(), prior=floors.get(st);
    if (prior?.seq===seq) return prior;
    const geo=st.projectGeometry(), T=geo.TILE, {tx,ty}=geo.origin;
    const clear=(x,y,a=x,b=y)=>geo.clearFootSegment(
      (x-tx+.5)*T,(y-ty+.5)*T,(a-tx+.5)*T,(b-ty+.5)*T);
    const fixed=new Set(Object.keys(st.doc().belts||{}));
    for (const p of st.props()) {
      for(let x=p.x;x<p.x+(p.w||1);x++) for(let y=p.y;y<p.y+(p.h||1);y++) fixed.add(at(x,y));
    }
    const result={seq,clear,fixed};
    floors.set(st,result);
    return result;
  }
  function geometry(st,row) {
    const desks=row.tasks.map(t=>desk(st,t.aid));
    const rooms=desks.map(p=>room(st,p));
    const empty={desks,rooms,segments:[],ports:[],fits:false};
    const physical=row.mode==='saved';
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
    const segments=[], transfers=[];
    for(let j=1;j<desks.length;j++){
      const i=j-1;
      if (desks[i].id===desks[j].id) continue;
      const tiles=legs[j];
      const foreign=rooms[i]!==rooms[j], start=segments.length;
      let leg;
      for(const t of tiles) {
        const r=st.roomAt(t.x,t.y);
        if (!leg || r!==leg.room) {
          leg={tiles:[],room:r,to:j,foreign}; segments.push(leg);
        }
        leg.tiles.push(t);
      }
      if(foreign) {
        // Threshold markings belong on the connected path itself.
        const out=segments[start].tiles.at(-1), into=leg.tiles[0];
        transfers.push({...out,kind:'TO',room:rooms[i],other:rooms[j],i},
          {...into,kind:'FROM',room:rooms[j],other:rooms[i],i:j});
      }
    }
    // Drafts and one-offs borrow the path for their temporary overlay only.
    if (!physical || !exclusive) return {...empty,segments};
    const ports=[];
    for (const [i,kind] of [[0,'IN'],[desks.length-1,'OUT']]) {
      const socket=mouths(desks[i],kind==='OUT')[0];
      if(!socket) return {...empty,segments};
      const [x,y]=socket;
      ports.push({x,y,kind,i,room:rooms[i]});
      used.add(at(x,y));
    }
    return {desks,rooms,ports:ports.concat(transfers),segments,fits:true};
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
      const steps=row.tasks.map((t,i)=>({id:key+'_d'+i,n:i+1,role:'GENERALIST',agentId:t.aid,brief:t.text,
        hands:'',label:'',workstation:desks[i],desk:!!desks[i]}));
      const flow={order:steps.map(s=>s.id),gates:[],docks:Object.fromEntries(steps.map((s,i)=>[s.id,{agentId:s.agentId,col:i,routed:true}]))};
      return {key,roomId:row.room,name:row.name,intakeId,intakes:[intakeId],outbox,outboxes:[outbox],flow,route,
        single:steps.length===1,steps,loops:false,sends:[],senderNames:[],sendNames:[],ready:{ready:steps.every(t=>t.desk)}};
    });
  }
  // Probe on a copy. Only a single free outer strip may be added. A failed
  // probe never changes a room, skips obstacles or costs an undo slot.
  // Never punch a new doorway into another deck to solve a belt conflict.
  function clearEdge(st,id,base,rect) {
    for (let x=rect.x1;x<=rect.x2;x++) for (let y=rect.y1;y<=rect.y2;y++) {
      if (x>=base.x1 && x<=base.x2 && y>=base.y1 && y<=base.y2) continue;
      for(const [dx,dy] of dirs) {
        const other=st.roomAt(x+dx,y+dy);
        if (other && other!==id) return false;
      }
    }
    return true;
  }
  function extension(st,row,WM) {
    const g=geometry(st,row);
    if (g.fits || row.mode!=='saved' || g.rooms.some(r=>!r)) return null;
    for(const id of new Set(g.rooms)){
      const r=st.roomById(id);
      if(r?.rects?.length!==1) continue;
      const base=r.rects[0];
      for(let n=1;n<=4;n++) for(const k of ['x2','x1','y2','y1']){
        const rect={...base,[k]:base[k]+(k.endsWith('1')?-n:n)};
        if(!st.canPlaceRoom([rect],r.kind,r.id).ok || !clearEdge(st,id,base,rect)) continue;
        const probe=WM.create(st.serialize());
        if(probe.resizeRoom(id,rect).ok && geometry(probe,row).fits) return {id,rect,n,name:r.name,before:{...base}};
      }
    }
    return null;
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
  function change(st,env,d,mode,id) {
    const {Pipeline:P,WorldModel:WM}=env, prior=rows(st,P).find(w=>w.id===id);
    if(prior && JSON.stringify(prior)!==d.routeVersion || !prior && d.routeVersion)
      return {ok:false,msg:'This workflow changed. Reopen it in Work.'};
    const row={id,room:d.room,name:d.name.trim() || d.title,mode,
      tasks:d.tasks.map(t=>({aid:t.aid,text:t.text.trim()}))};
    if (!setTarget(row,d)) return {ok:false,msg:'Choose the app again.'};
    if(!P.workflowRows([row]).length) return {ok:false,msg:'Check the name, agents and instructions.'};
    const grow=extension(st,row,WM);
    const write=()=>{
      if(grow) {
        const res=st.resizeRoom(grow.id,grow.rect);
        if(!res.ok) return res;
      }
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
      w.appId===row.appId && w.appCreatedAt===row.appCreatedAt &&
      w.tasks?.length===row.tasks.length && w.tasks.every((t,i)=>t.aid===row.tasks[i].aid && t.text===row.tasks[i].text);
  }
  const key=()=> 'wf_'+Array.from(crypto.getRandomValues(new Uint8Array(12)),n=>n.toString(16).padStart(2,'0')).join('');
  return {rows,desk,geometry,routes,lines,change,destination,finish,recorded,key,extension};
})();
if(typeof module!=='undefined' && module.exports) module.exports=WorkRoutes;
