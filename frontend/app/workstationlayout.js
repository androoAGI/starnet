/* Work's optional conveyor is a drawing over a saved step list. Its anchors
   belong to that workflow alone. Planning must never stamp a prop, modify a
   manual belt, move someone's computer, or resize the station being edited. */
const WorkstationLayout = (() => {
  'use strict';
  const key=(x,y)=>x+','+y;
  const offsets=[[1,0],[-1,0],[0,1],[0,-1]];
  const cache=new WeakMap();
  const MACHINES=new Set(['bay','intake','outbox','splitter','filter','merger','joiner','loop']);
  const valid=row=>row && typeof row.room==='string' && row.room &&
    Array.isArray(row.tasks) && row.tasks.length>0 && row.tasks.length<=6 &&
    Array.from(row.tasks).every(t=>typeof t?.aid==='string' && t.aid);
  const suitable=(st,row)=>valid(row) && st.roomById(row.room)?.rects?.length &&
    st.roomById(row.room).kind!=='corridor';
  const validLayout=(a,n)=>a && a.v===1 && a.n===n && [1,2].includes(a.gap) &&
    Number.isSafeInteger(a.x) && Number.isSafeInteger(a.y) &&
    Number.isInteger(a.cols) && a.cols>=1 && a.cols<=n;

  // Reconstruct only from the short integer anchor. No arbitrary tiles, IDs,
  // assignments, ports or belt directions are accepted from a station file.
  function shape(row,a) {
    const room=row.room, id=typeof row.id==='string'?row.id:'preview';
    const desks=[],segments=[],ports=[];
    for(let i=0;i<a.n;i++) {
      const lane=Math.floor(i/a.cols), slot=i%a.cols, reversed=lane%2;
      const col=reversed?a.cols-1-slot:slot;
      const x=a.x+col*(2+a.gap), y=a.y+lane*4;
      const side=reversed?-1:1, dir=reversed?'W':'E';
      desks.push({id:row.tasks[i].id||id+'_d'+i,t:'bay',x,y,w:2,h:2,r:0,agentId:row.tasks[i].aid,
        role:'GENERALIST',brief:row.tasks[i].text,approach:{x,y:y+2,face:'north'}});
      if(i===0) ports.push({x:x-1,y:y+1,kind:'IN',i,room});
      else {
        const tiles=[];
        if(slot) {
          const end=reversed?x+2:x-1;
          for(let j=a.gap-1;j>=0;j--) tiles.push({x:end-j*side,y:y+1,entry:dir,dir});
        } else {
          // The return bends around the end of the row, never across a chair.
          const edge=reversed?x+2:x-1;
          for(let j=0;j<=4;j++) tiles.push({x:edge,y:y-3+j,
            entry:j===0?(reversed?'E':'W'):'S',dir:j===4?dir:'S'});
        }
        segments.push({room,to:i,foreign:false,tiles});
      }
      if(i===a.n-1) ports.push({x:reversed?x-1:x+2,y:y+1,kind:'OUT',i,room});
    }
    return {desks,rooms:desks.map(()=>room),ports,segments,physical:true,fits:true};
  }
  function footprint(route) {
    const cells=[];
    for(const d of route.desks) {
      // Reserve the entire front edge. Both tiles must stay clear of furniture,
      // another workflow's operators, belt turns and even the station's own trays.
      for(let y=d.y;y<=d.y+2;y++) for(let x=d.x;x<=d.x+1;x++) cells.push({x,y,chair:y===d.y+2});
    }
    for(const leg of route.segments) cells.push(...leg.tiles);
    return cells.concat(route.ports);
  }
  function block(geo,route,solid) {
    const {tx,ty}=geo.origin;
    for(const p of route.desks)
      for(let x=0;x<2;x++) for(let y=0;y<2;y++) solid.add(key(p.x+x-tx,p.y+y-ty));
  }
  function perimeter(p,visit) {
    const w=p.w||1,h=p.h||1;
    for(let i=0;i<w;i++) {
      visit(p.x+i,p.y+h); visit(p.x+i,p.y-1);
    }
    for(let j=0;j<h;j++) {
      visit(p.x-1,p.y+j); visit(p.x+w,p.y+j);
    }
  }

  function world(st) {
    const seq=st.getSeq(), prior=cache.get(st);
    if(prior?.seq===seq) return prior;
    const geo=st.projectGeometry({},true), {tx,ty}=geo.origin;
    const occupied=new Set(Object.keys(st.doc().belts||{})), wires=new Set(), homes=new Map();
    // Never let an independent run look plugged into an old conveyor.
    for(const b of geo.belts)
      for(const [dx,dy] of offsets) wires.add(key(b.x+tx+dx,b.y+ty+dy));
    for(const p of st.props()) {
      for(let y=0;y<(p.h||1);y++) for(let x=0;x<(p.w||1);x++) occupied.add(key(p.x+x,p.y+y));
      const computer=p.t!=='bay' && st.capForProp(p.t)==='computer';
      if(!computer && !['bay','intake','outbox'].includes(p.t)) continue;
      // A rotated seat or an existing operator can approach from any side.
      const margin=computer || p.t==='bay'?occupied:wires;
      perimeter(p,(x,y)=>margin.add(key(x,y)));
      if(p.agentId && (computer || p.t==='bay')) {
        if(st.homeWorkstation) {
          if(!homes.has(p.agentId)) homes.set(p.agentId,st.homeWorkstation(p.agentId));
        } else if(computer && !homes.has(p.agentId)) homes.set(p.agentId,p);
      }
    }
    for(const [x,y,u,v] of geo.doorDefs) {
      occupied.add(key(x+tx,y+ty)); occupied.add(key(u+tx,v+ty));
    }
    const other=[];
    const rows=st.doc().meta?.workflows;
    if(Array.isArray(rows)) for(const r of rows) {
      if(r?.mode!=='saved' || !r.layout || !suitable(st,r) || !validLayout(r.layout,r.tasks.length)) continue;
      const route=shape(r,r.layout), cells=footprint(route);
      if(cells.every(p=>st.roomAt(p.x,p.y)===r.room)) other.push({id:r.id,row:r,route,cells});
    }
    // One tile around every conveyor and workstation, corners too. A name plate and an arm are drawn above their own tiles: set
    // hard against another line they lay over its workstations (r7work-6). Only a wish: search() goes tight where a room has no more.
    const near=new Set(), around=(x,y)=>{for(let i=-1;i<=1;i++) for(let j=-1;j<=1;j++) near.add(key(x+i,y+j));};
    for(const b of geo.belts) around(b.x+tx,b.y+ty);
    for(const p of st.props()) if(MACHINES.has(p.t) || st.capForProp(p.t)==='computer')
      for(let y=0;y<(p.h||1);y++) for(let x=0;x<(p.w||1);x++) around(p.x+x,p.y+y);
    const state={seq,geo,occupied,wires,homes,other,near};
    cache.set(st,state);
    return state;
  }

  function floor(st,row,planning=false,obstacle=null) {
    const {geo,occupied,wires,homes,other}=world(st), {tx,ty}=geo.origin;
    const reserved=new Set(), walls=new Set(), checked=new Map();
    for(const item of other) {
      if(item.id===row.id) continue;
      for(const p of item.cells) reserved.add(key(p.x,p.y));
      block(geo,item.route,walls);
    }
    function free(x,y,chair) {
      const k=key(x,y);
      if(!chair && wires.has(k)) return false;
      if(checked.has(k)) return checked.get(k);
      const u=(x-tx+.5)*geo.TILE, v=(y-ty+.5)*geo.TILE;
      const ok=!occupied.has(k) && !reserved.has(k) && st.roomAt(x,y)===row.room &&
        geo.clearFootSegment(u,v,u,v);
      checked.set(k,ok);
      return ok;
    }

    // If a participant is cut off by existing furniture, discard the entire
    // inaccessible area in one pass. This coarse mask only rejects impossible
    // candidates. Geometry.path below still makes every final seat decision.
    const masks=new Map();
    function restrict(home) {
      if(masks.has(home)) return;
      const seen=new Uint8Array(geo.COLS*geo.ROWS), q=[];
      function visit(x,y) {
        const i=geo.idx(x,y);
        if(!seen[i] && geo.walkable(x,y,walls)) {seen[i]=1;q.push(i);}
      }
      perimeter(home,(x,y)=>visit(x-tx,y-ty));
      for(let i=0;i<q.length;i++) {
        const x=q[i]%geo.COLS,y=Math.floor(q[i]/geo.COLS);
        for(const [dx,dy] of offsets) if(geo.canStep(x,y,x+dx,y+dy)) visit(x+dx,y+dy);
      }
      masks.set(home,seen);
    }
    function accessible(x,y) {
      for(const mask of masks.values()) if(!mask[geo.idx(x-tx,y-ty)]) return false;
      return true;
    }
    function reachable(route) {
      const solid=new Set(walls);
      block(geo,route,solid);
      if(obstacle) for(let x=obstacle.x1;x<=obstacle.x2;x++) for(let y=obstacle.y1;y<=obstacle.y2;y++)
        solid.add(key(x-tx,y-ty));
      const start=route.desks[0].approach;
      const reaches=(x,y)=>!!geo.path(start.x-tx,start.y-ty,x-tx,y-ty,solid);
      for(const d of route.desks) {
        if(!reaches(d.approach.x,d.approach.y)) return false;
        // A row of new bays may not cut an existing aisle in two. Every open
        // neighbour of the replaced squares must still share a walkable path.
        let cut=false;
        perimeter(d,(x,y)=>{
          if(!cut && geo.walkable(x-tx,y-ty,solid) && !reaches(x,y)) cut=true;
        });
        if(cut) return false;
      }
      for(const aid of new Set(row.tasks.map(t=>t.aid))) {
        const home=homes.get(aid);
        if(!home) continue;
        let found=false;
        perimeter(home,(x,y)=>{if(!found && reaches(x,y)) found=true;});
        if(!found) {
          if(planning) restrict(home);
          return false;
        }
      }
      return true;
    }
    return {free,reachable,accessible};
  }

  function geometry(st,row) {
    if(!suitable(st,row) || !validLayout(row.layout,row.tasks.length)) return null;
    const route=shape(row,row.layout), {free,reachable}=floor(st,row);
    return footprint(route).every(p=>free(p.x,p.y,p.chair)) && reachable(route) ? route : null;
  }

  // Prefer an unbroken, well-spaced row near the back of the room. On
  // narrower floors a shorter returning row can fit around existing decor.
  function search(st,row) {
    if(validLayout(row.layout,row.tasks.length)) {
      const route=geometry(st,row);
      if(route) {
        const {v,n,cols,gap,x,y}=row.layout;
        return {ok:true,layout:{v,n,cols,gap,x,y},route,grow:null};
      }
    }
    const {free,reachable,accessible}=floor(st,row,true), n=row.tasks.length, near=new Set(world(st).near);
    for(const item of world(st).other) if(item.id!==row.id) for(const c of item.cells) if(!c.chair)
      for(let i=-1;i<=1;i++) for(let j=-1;j<=1;j++) near.add(key(c.x+i,c.y+j));
    let tight=null;
    const rects=st.roomById(row.room).rects;
    const left=Math.min(...rects.map(r=>r.x1)), right=Math.max(...rects.map(r=>r.x2));
    const top=Math.min(...rects.map(r=>r.y1)), bottom=Math.max(...rects.map(r=>r.y2));
    for(const cols of new Set([n,Math.ceil(n/2),...Array.from({length:n},(_,i)=>n-i)])) {
      const height=4*Math.ceil(n/cols)-1;
      if(height>bottom-top+1) continue;
      for(const gap of cols===1?[1]:[2,1]) {
        const width=2*cols+gap*(cols-1)+2;
        if(width>right-left+1) continue;
        const spec={v:1,n,cols,gap,x:0,y:0}, offsets=footprint(shape(row,spec));
        const mid=(left+right-width+1)/2;
        const xs=Array.from({length:right-left-width+2},(_,i)=>left+1+i);
        xs.sort((a,b)=>Math.abs(a-1-mid)-Math.abs(b-1-mid));
        for(let y=top;y<=bottom-height+1;y++) for(const x of xs) {
          if(!accessible(x,y+2) || !offsets.every(p=>free(x+p.x,y+p.y,p.chair))) continue;
          const roomy=offsets.every(p=>p.chair || !near.has(key(x+p.x,y+p.y)));
          if(!roomy && tight) continue;
          const layout={...spec,x,y}, route=shape(row,layout);
          if(!reachable(route)) continue;
          if(roomy) return {ok:true,layout,route,grow:null};
          tight={ok:true,layout,route,grow:null};
        }
      }
    }
    return tight;
  }
  function isolated(st,room,before,rect) {
    // No new door to a neighbouring room and no lost wall under a display.
    if(rect.y1<before.y1 && st.props().some(p=>p.y===before.y1 && st.roomAt(p.x,p.y)===room && st.needsBackWall(p.t))) return false;
    for(let x=rect.x1;x<=rect.x2;x++) for(let y=rect.y1;y<=rect.y2;y++) {
      if(x>=before.x1 && x<=before.x2 && y>=before.y1 && y<=before.y2) continue;
      for(const [dx,dy] of offsets) {
        const id=st.roomAt(x+dx,y+dy);
        if(id && id!==room) return false;
      }
    }
    return true;
  }
  function connected(st,row) {
    // Sealed doors cannot be fixed by adding floor space. Reject them once
    // instead of retrying every possible placement in the other room.
    const {geo,homes}=world(st), links=new Map();
    for(const [x,y,a,b] of geo.doorDefs) {
      const u=geo.zoneGrid[geo.idx(x,y)],v=geo.zoneGrid[geo.idx(a,b)];
      if(!links.has(u)) links.set(u,new Set());
      if(!links.has(v)) links.set(v,new Set());
      links.get(u).add(v); links.get(v).add(u);
    }
    const seen=new Set([row.room]);
    for(const id of seen) for(const k of links.get(id)||[]) seen.add(k);
    return row.tasks.every(t=>{
      const home=homes.get(t.aid);
      return !home || seen.has(st.roomAt(home.x,home.y));
    });
  }
  function plan(st,row,WM) {
    if(!suitable(st,row)) return {ok:false,msg:'Choose a room and add a step first.'};
    if(!connected(st,row)) return {ok:false,msg:'Open the route to this room or use animated handoffs.'};
    const existing=search(st,row);
    if(existing) return existing;
    const rm=st.roomById(row.room);
    if(WM?.create && rm.rects.length===1) {
      const before=rm.rects[0];
      for(let n=1;n<=4;n++) for(const edge of ['x2','x1','y2','y1']) {
        const rect={...before,[edge]:before[edge]+(edge.endsWith('1')?-n:n)};
        if(!st.canPlaceRoom([rect],rm.kind,row.room).ok || !isolated(st,row.room,before,rect)) continue;
        // serialize() may adopt legacy belt links. Even that must stay off a preview.
        const probe=WM.create(JSON.parse(JSON.stringify(st.doc())));
        if(!probe.resizeRoom(row.room,rect).ok) continue;
        const hit=search(probe,row);
        if(hit) return {...hit,grow:{id:row.room,name:rm.name,n,rect,before:{...before}}};
      }
    }
    return {ok:false,msg:'No clear space for these workstations. Use animated handoffs or make room in Build.'};
  }
  // Never protect an unconfirmed preview, archived job or an already displaced
  // plan. Build and one-click suggestions read the same fitted cells per edit.
  function fitted(st) {
    const info=world(st);
    if(!info.fitted) {
      info.fitted=info.other.filter(item=>geometry(st,item.row));
      info.reserved=new Map();
      info.placements=new Map();
      for(const item of info.fitted)
        for(const p of item.cells) info.reserved.set(key(p.x,p.y),item);
    }
    return info;
  }
  const reserved=item=>({ok:false,error:'WORK_RESERVED',code:'WORK_RESERVED',msg:'Keep the workflow clear. Change its conveyor in Work.',short:'Reserved by Work',workflowId:item.row.id});
  // Multi-piece edits can each leave a path and together seal the last aisle.
  // Capture the fitted IDs before the first move, including on a cold preview.
  function guard(st) {
    const prior=fitted(st).fitted;
    if(!prior.length) return null;
    return candidate=>{
      const ids=new Set(fitted(candidate).fitted.map(w=>w.id));
      const lost=prior.find(w=>!ids.has(w.id));
      return lost?reserved(lost):null;
    };
  }
  function reserve(st,foot,type,ignoreId) {
    if(!st.doc().meta.workflows.some?.(w=>w?.mode==='saved' && w.layout)) return null;
    const info=fitted(st);
    if(!info.fitted.length) return null;
    const margin=['bay','intake','outbox','belt'].includes(type) || st.capForProp(type)==='computer';
    const {x1,y1,x2,y2}=foot;
    for(let x=x1;x<=x2;x++) for(let y=y1;y<=y2;y++) {
      const direct=info.reserved.get(key(x,y));
      if(direct) return reserved(direct);
      if(margin) for(const [dx,dy] of offsets) {
        const near=info.reserved.get(key(x+dx,y+dy));
        if(near && (type!=='belt' || near.cells.some(c=>c.x===x+dx && c.y===y+dy && !c.chair))) return reserved(near);
      }
    }
    if(type==='belt' || (type?.startsWith('app_display') && type!=='app_display_stand')) return null;
    // Preserve an approach path as well as the footprint. A move must measure
    // the destination with the old location vacated.
    const memo=[x1,y1,x2,y2,ignoreId].join(':');
    if(info.placements.has(memo)) return info.placements.get(memo);
    let probe=st;
    if(ignoreId) {
      const WM=typeof WorldModel!=='undefined'?WorldModel:typeof require==='function'?require('./worldmodel'):null;
      if(WM) {
        const doc=JSON.parse(JSON.stringify(st.doc()));
        doc.props=doc.props.filter(p=>p.id!==ignoreId);
        probe=WM.create(doc);
      }
    }
    const problem=info.fitted.find(item=>!floor(probe,item.row,false,foot).reachable(item.route));
    const result=problem?reserved(problem):null;
    info.placements.set(memo,result);
    return result;
  }
  function allowsProp(st,spec,WM) {
    if(!st.doc?.().meta?.workflows?.some?.(w=>w?.mode==='saved' && w.layout)) return true;
    const info=fitted(st);
    if(!info.fitted.length) return true;
    for(let y=spec.y;y<spec.y+spec.h;y++) for(let x=spec.x;x<spec.x+spec.w;x++)
      if(info.reserved.has(key(x,y))) return false;
    if(spec.block===false) return true;
    if(!WM?.create) return false;
    const probe=WM.create(JSON.parse(JSON.stringify(st.doc())));
    return probe.addProp(spec).ok && info.fitted.every(item=>geometry(probe,item.row));
  }
  return {plan,geometry,allowsProp,reserve,guard};
})();
if(typeof module!=='undefined' && module.exports) module.exports=WorkstationLayout;
