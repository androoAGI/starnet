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
  function geometry(st,row) {
    const desks=row.tasks.map(t=>desk(st,t.aid));
    const rooms=desks.map(p=>room(st,p));
    const empty={desks,rooms,segments:[],ports:[],fits:false};
    if (row.mode!=='saved' || rooms.some(r=>!r)) return empty;
    const blocked=new Set(Object.keys(st.doc().belts||{}));
    for (const p of st.props()) {
      for(let x=p.x;x<p.x+(p.w||1);x++) for(let y=p.y;y<p.y+(p.h||1);y++) blocked.add(at(x,y));
    }
    const ports=[], segments=[];
    const free=(x,y,r)=>!blocked.has(at(x,y)) && st.roomAt(x,y)===r;
    function mouths(p,right) {
      const x=p.x,y=p.y,w=p.w||1,h=p.h||1;
      const sides=[[x-1,y],[x+w,y],[x,y-1],[x+w-1,y-1],[x-1,y+h-1],[x+w,y+h-1],[x,y+h],[x+w-1,y+h]];
      if (right) { [sides[0],sides[1]]=[sides[1],sides[0]]; }
      return sides.filter(([a,b])=>free(a,b,room(st,p)));
    }
    function socket(i,right,kind) {
      const a=mouths(desks[i],right)[0];
      if (!a) return false;
      const [x,y]=a;
      blocked.add(at(x,y));
      ports.push({x,y,kind,i,room:rooms[i]});
      return true;
    }
    if (!socket(0,false,'IN') || !socket(desks.length-1,true,'OUT')) return empty;
    function path(i,j,reverse) {
      const r=rooms[i], foreign=r!==rooms[j], dest=desks[j];
      const ends=new Set(mouths(dest,false).map(a=>at(...a)));
      const q=mouths(desks[i],!reverse).map(([x,y])=>({x,y})), seen=new Set(q.map(p=>at(p.x,p.y)));
      const wall=(x,y)=>dirs.some(([a,b])=>!st.roomAt(x+a,y+b));
      // Prefer the wall facing the other desk. Leave enough track for a
      // transfer marker to sit clear of the computer and its nameplate.
      let best=null, score=Infinity;
      for (let n=0;n<q.length && n<4096;n++) {
        const v=q[n], {x,y}=v;
        if (!foreign && ends.has(at(x,y))) { best=v; break; }
        if (foreign && wall(x,y)) {
          const cost=(v.steps||0)*2 + Math.abs(x-dest.x)+Math.abs(y-dest.y)
            + (Math.abs(x-desks[i].x)<3 ? 8 : 0);
          if(cost<score){best=v;score=cost;}
        }
        for (const [dx,dy] of dirs) {
          const a=x+dx,b=y+dy,k=at(a,b);
          if (seen.has(k)||!free(a,b,r)) continue;
          seen.add(k); q.push({x:a,y:b,parent:v,steps:(v.steps||0)+1});
        }
      }
      if (!best) return false;
      const tiles=[];
      for(let v=best;v;v=v.parent) tiles.push({x:v.x,y:v.y});
      if (!reverse) tiles.reverse();
      if (foreign) ports.push({x:best.x,y:best.y,kind:reverse?'FROM':'TO',room:r,other:rooms[j],i});
      const end=reverse?desks[i]:dest;
      tiles.forEach((t,k)=>{
        const b=tiles[k+1]||end;
        t.dir=b.x>t.x?'E':b.x<t.x?'W':b.y>t.y?'S':'N';
      });
      segments.push({tiles,room:r,to:Math.max(i,j),reverse,foreign});
      return true;
    }
    for(let i=1;i<desks.length;i++){
      if (desks[i].id===desks[i-1].id) continue;
      if(!path(i-1,i,false) || (rooms[i]!==rooms[i-1] && !path(i,i-1,true))) return empty;
    }
    return {desks,rooms,ports,segments,fits:true};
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
  function extension(st,row,WM) {
    const g=geometry(st,row);
    if (g.fits || row.mode!=='saved' || g.rooms.some(r=>!r)) return null;
    for(const id of new Set(g.rooms)){
      const r=st.roomById(id);
      if(r?.rects?.length!==1) continue;
      const base=r.rects[0];
      for(let n=1;n<=4;n++) for(const k of ['x2','x1','y2','y1']){
        const rect={...base,[k]:base[k]+(k.endsWith('1')?-n:n)};
        if(!st.canPlaceRoom([rect],r.kind,r.id).ok) continue;
        const probe=WM.create(st.serialize());
        if(probe.resizeRoom(id,rect).ok && geometry(probe,row).fits) return {id,rect,n,name:r.name,before:{...base}};
      }
    }
    return null;
  }
  function change(st,env,d,mode,id) {
    const {Pipeline:P,WorldModel:WM}=env, prior=rows(st,P).find(w=>w.id===id);
    if(prior && JSON.stringify(prior)!==d.routeVersion || !prior && d.routeVersion)
      return {ok:false,msg:'This workflow changed. Reopen it in Work.'};
    const row={id,room:d.room,name:d.name.trim() || d.title,mode,
      tasks:d.tasks.map(t=>({aid:t.aid,text:t.text.trim()}))};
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
      w.tasks?.length===row.tasks.length && w.tasks.every((t,i)=>t.aid===row.tasks[i].aid && t.text===row.tasks[i].text);
  }
  const key=()=> 'wf_'+Array.from(crypto.getRandomValues(new Uint8Array(12)),n=>n.toString(16).padStart(2,'0')).join('');
  return {rows,desk,geometry,routes,lines,change,finish,recorded,key,extension};
})();
if(typeof module!=='undefined' && module.exports) module.exports=WorkRoutes;
