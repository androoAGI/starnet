/* Pure placement checks. Reuse the real 0.16.0 station without touching its
   physical lines, operators, schedules or the runtime's adoption of old links. */
'use strict';
const assert=require('node:assert/strict');
const WM=require('../frontend/app/worldmodel');
const P=require('../frontend/app/pipeline');
const L=require('../frontend/app/workstationlayout');
const old=require('./fixtures/workstations-v016.json');
const demo=require('../dev/seed-living-repeat').fixture({prewired:false});
const fresh=()=>WM.create(structuredClone(demo.save.doc.station));
const vintage=()=>WM.deserialize(structuredClone(old.save.doc.station));
const make=(room,n,ch='a')=>({id:'wf_'+ch.repeat(24),room,name:'Review',mode:'saved',
  tasks:Array.from({length:n},(_,i)=>({aid:i%2?'orion':'luna',text:'Review '+i}))});
const key=(x,y)=>x+','+y;
function verify(st,row,route) {
  const g=st.projectGeometry({},true), {tx,ty}=g.origin;
  const occupied=new Set(Object.keys(st.doc().belts)), used=new Set(), solid=new Set();
  for(const p of st.props()) {
    for(let x=0;x<(p.w||1);x++) for(let y=0;y<(p.h||1);y++) occupied.add(key(x+p.x,y+p.y));
    if(p.t==='bay' || st.capForProp(p.t)==='computer')
      for(let x=0;x<(p.w||1);x++) occupied.add(key(x+p.x,p.y+(p.h||1)));
  }
  for(const [x,y,u,v] of g.doorDefs) {
    occupied.add(key(x+tx,y+ty)); occupied.add(key(u+tx,v+ty));
  }
  function clear(x,y) {
    const tile=key(x,y);
    assert.equal(st.roomAt(x,y),row.room,'always inside the chosen room');
    assert.equal(occupied.has(tile),false,'preserve furniture and walk-up seats at '+tile);
    assert.equal(used.has(tile),false,'no self-crossing at '+tile);
    used.add(tile);
  }
  assert.ok(route?.physical && route.fits);
  assert.equal(route.desks.length,row.tasks.length);
  for(const [i,p] of route.desks.entries()) {
    assert.deepEqual([p.t,p.w,p.h,p.id,p.agentId],['bay',2,2,row.id+'_d'+i,row.tasks[i].aid]);
    for(let x=p.x;x<p.x+2;x++) for(let y=p.y;y<p.y+2;y++) {
      clear(x,y); solid.add(key(x-tx,y-ty));
    }
    assert.deepEqual(p.approach,{x:p.x,y:p.y+2,face:'north'});
    clear(p.approach.x,p.approach.y);
    clear(p.approach.x+1,p.approach.y);
  }
  assert.deepEqual(route.ports.map(t=>t.kind),['IN','OUT']);
  const touches=(a,b)=>a.x>=b.x && a.x<b.x+b.w && a.y>=b.y && a.y<b.y+b.h;
  for(const t of route.ports) {
    clear(t.x,t.y);
    assert.ok([1,-1].some(dx=>touches({x:t.x+dx,y:t.y},route.desks[t.i])));
  }
  const origin=route.desks[0].approach;
  for(const {approach:b} of route.desks)
    assert.ok(g.path(origin.x-tx,origin.y-ty,b.x-tx,b.y-ty,solid),'all operators can reach their chairs');
  const advance=(p,dir,n)=>({x:p.x+n*({E:1,W:-1}[dir]||0),y:p.y+n*({S:1,N:-1}[dir]||0)});
  assert.equal(route.segments.length,row.tasks.length-1);
  for(const {tiles,to} of route.segments) {
    assert.ok(tiles.length>0);
    assert.ok(touches(advance(tiles[0],tiles[0].entry,-1),route.desks[to-1]));
    assert.ok(touches(advance(tiles.at(-1),tiles.at(-1).dir,1),route.desks[to]));
    for(const [i,t] of tiles.entries()) {
      clear(t.x,t.y);
      if(i>0) {
        const prev=tiles[i-1];
        assert.deepEqual(advance(prev,prev.dir,1),{x:t.x,y:t.y});
        assert.equal(t.entry,prev.dir);
        const center=p=>[(p.x-tx+.5)*g.TILE,(p.y-ty+.5)*g.TILE];
        assert.ok(g.clearFootSegment(...center(prev),...center(t)));
      }
    }
  }
  return used;
}

// Every supported step count, including returning to an earlier agent.
// The result is a stable set of operator positions, even after serialization.
for(const st of [fresh(),vintage()]) for(const rm of st.rooms().filter(r=>r.kind!=='corridor')) {
  for(let n=1;n<=6;n++) {
    const row=make(rm.id,n), before=structuredClone(st.doc()), seq=st.getSeq();
    const hit=L.plan(st,row,WM);
    assert.ok(hit.ok,rm.name+' '+n);
    assert.deepEqual(st.doc(),before,'preview leaves the station untouched, even uncaptured links');
    assert.equal(st.getSeq(),seq);
    assert.deepEqual(L.plan(st,row,WM).layout,hit.layout,'repeatable preview');
    const copy=WM.create(structuredClone(before));
    if(hit.grow) {
      assert.equal(L.plan(st,row).ok,false,'no implicit expansion');
      assert.equal(hit.grow.id,row.room);
      assert.ok(copy.resizeRoom(row.room,hit.grow.rect).ok);
    }
    const physical={...row,layout:hit.layout};
    verify(copy,physical,hit.route);
    copy.setWorkflows([physical]);
    const reloaded=WM.deserialize(copy.serialize());
    assert.deepEqual(L.geometry(reloaded,physical),hit.route);
    assert.deepEqual(reloaded.doc().props,before.props);
    assert.deepEqual(reloaded.doc().belts,before.belts);
  }
}

// Build lines survive an unrelated new physical workflow with the same crew.
// An explicit opt-out removes only the projected stations.
{
  const st=vintage(), before=P.compileRoutingPlan(st.projectGeometry());
  assert.equal(before.lines.length,2);
  const row=make('r3',2), hit=L.plan(st,row);
  assert.ok(hit.ok);
  assert.ok(L.plan(st,make('r3',6),WM).grow,'include a real expansion preview');
  const physical={...row,layout:hit.layout};
  for(const saved of [physical,row]) {
    st.setWorkflows([saved]);
    const reloaded=WM.deserialize(st.serialize()), plan=P.compileRoutingPlan(reloaded.projectGeometry());
    assert.deepEqual(plan.lines.filter(l=>!l.workflow),before.lines);
    assert.equal(plan.lines.filter(l=>l.workflow && l.lineId===row.id).length,1);
    assert.deepEqual(plan.docksOfAgent.orion,before.docksOfAgent.orion);
    assert.equal(!!L.geometry(reloaded,saved),saved===physical);
  }
}

// The same pair on a second workflow must get separate seats and tracks.
// Build previews must agree with commits even before the first floor draw.
{
  const st=fresh(),row=make('r5',2);
  row.layout=L.plan(st,row).layout;st.setWorkflows([row]);
  const p=L.geometry(st,row).desks[0];
  const cold=()=>WM.create(structuredClone(st.doc()));
  const clip={nodes:[{oid:'p6',t:'intake',x:0,y:0,w:1,h:1},{oid:'p7',t:'outbox',x:14,y:0,w:1,h:1}],
    links:[],belts:Array.from({length:13},(_,i)=>({x:i+1,y:0,d:'E'}))};
  const preview=cold().checkPaste(clip,1,p.y);
  assert.equal(preview.error,'WORK_RESERVED');
  assert.ok(preview.badTiles.includes(key(p.x,p.y)));
  assert.equal(st.pasteLines(clip,1,p.y).error,'WORK_RESERVED');
  const flowers=st.props().filter(q=>q.t==='plant' && q.x===0 && st.roomAt(q.x,q.y)==='r5').map(p=>p.id);
  assert.equal(flowers.length,2);
  assert.equal(st.canMoveProps(flowers,p.x,0).error,'WORK_RESERVED');
  const group=cold(),before=structuredClone(group.doc());
  assert.equal(group.moveProps(flowers,p.x,0).error,'WORK_RESERVED');
  assert.deepEqual(group.doc(),before);
  assert.ok(group.moveProps(flowers,1,0).ok);
  assert.ok(L.geometry(group,row));
  const smaller=cold();
  for(const q of smaller.props().slice()) if(q.x>=10 && smaller.roomAt(q.x,q.y)==='r5') smaller.removeProp(q.id);
  const rect={...smaller.roomById('r5').rects[0],x2:9};
  assert.ok(L.geometry(smaller,row));
  assert.equal(smaller.canPlaceRoom([rect],'hab','r5').error,'WORK_RESERVED');
  assert.equal(smaller.resizeRoom('r5',rect).error,'WORK_RESERVED');
  assert.ok(L.geometry(smaller,row));
  assert.equal(smaller.removeRoom('r5').error,'WORK_RESERVED');
  assert.ok(L.geometry(smaller,row));
  smaller.setWorkflows([]);
  assert.ok(smaller.resizeRoom('r5',rect).ok);
}

// Changing a brief can reuse the exact layout without reserving it twice.
{
  const st=vintage(), a=make('r1',2), b=make('r1',2,'b');
  a.layout=L.plan(st,a).layout;
  st.setWorkflows([a]);
  b.layout=L.plan(st,b).layout;
  st.setWorkflows([a,b]);
  const first=verify(st,a,L.geometry(st,a)), second=verify(st,b,L.geometry(st,b));
  assert.ok([...first].every(tile=>!second.has(tile)));
  a.tasks[0].text='Updated step';
  assert.deepEqual(L.plan(st,a).layout,a.layout);
  const conflict={...b,layout:a.layout};
  assert.equal(L.geometry(st,conflict),null);
  const p=L.geometry(st,a).desks[0];
  const before=structuredClone(st.doc()),route=L.geometry(st,a);
  for (const tile of [p,p.approach,...route.ports,...route.segments.flatMap(s=>s.tiles)]) {
    const {x,y}=tile;
    assert.equal(st.canPlaceProp('plant',x,y,1,1).code,'WORK_RESERVED');
    assert.equal(st.addProp({t:'plant',x,y,block:true}).code,'WORK_RESERVED');
    assert.equal(st.setBelt(x,y,'E').code,'WORK_RESERVED');
    assert.equal(st.placeBeltRun({tx:x,ty:y},{tx:x+2,ty:y}).code,'WORK_RESERVED');
  }
  const source=st.props().find(o=>o.t==='comms_dish');
  assert.equal(st.moveProp(source.id,p.x-source.x,p.y-source.y).code,'WORK_RESERVED');
  assert.deepEqual(st.doc(),before,'Build cannot displace an active conveyor');
  const copy=structuredClone(before);
  copy.props.push({id:'p996',t:'plant',x:p.x,y:p.y,w:1,h:1,block:true});
  const legacy=WM.deserialize(copy);
  assert.equal(L.geometry(legacy,a),null,'an imported conflict keeps existing furniture');
  assert.ok(legacy.removeProp('p996').ok && L.geometry(legacy,a),'removing a genuine blocker restores the layout');
  st.setWorkflows([b]);
  assert.ok(st.addProp({t:'plant',x:p.x,y:p.y,block:true}).ok,'the former floor is available after removal');
  assert.ok(L.geometry(st,b),'independent workflow remains valid');
}

{
  const st=fresh(), row=make('r7',2);
  assert.ok(L.plan(st,row).ok);
  assert.ok(st.addProp({t:'airlock',x:29,y:20,w:1,h:1,door:'closed'}).ok);
  assert.equal(L.plan(st,row,WM).ok,false,'never route operators through a sealed room');
  assert.equal(L.plan(st,make('r2',2),WM).ok,false,'never fill a corridor');
  const a=make('r5',2), layout=L.plan(st,a).layout;
  for(const patch of [{v:2},{n:4},{gap:10},{cols:0},{x:'1'},{y:Infinity},{x:1e9}])
    assert.equal(L.geometry(st,{...a,layout:{...layout,...patch}}),null);
  for(const tasks of [null,[],[null],new Array(1000),[{aid:null}]]) {
    assert.equal(L.geometry(st,{...a,layout,tasks}),null);
    assert.equal(L.plan(st,{...a,tasks},WM).ok,false);
  }
}
// Confirming a changed floor cannot spend the approval on a different place.
{
  const R=require('../frontend/app/workroutes'), env={Pipeline:P,WorldModel:WM};
  const st=vintage(), d={...make('r3',2),appId:'press',appCreatedAt:123};
  const preview=R.preview(st,env,d,d.id);
  assert.ok(preview.ok && !preview.grow);
  const bay=preview.route.desks[0];
  assert.ok(st.addProp({t:'plant',x:bay.x,y:bay.y,block:true}).ok);
  const occupied=structuredClone(st.doc());
  assert.equal(R.change(st,env,d,'saved',d.id,preview).ok,false);
  assert.deepEqual(st.doc(),occupied);
  assert.ok(st.undo().ok);
  const fresh=R.preview(st,env,d,d.id);
  const placed=R.change(st,env,d,'saved',d.id,fresh);
  assert.ok(placed.ok && R.recorded(st.doc(),placed.row));
  const pending={...placed.row,routeVersion:JSON.stringify(placed.row)};
  const stale=R.preview(st,env,pending,d.id,false);
  const changed=R.destination(st,P,{...pending,key:d.id},{appId:'press-two',appCreatedAt:456});
  assert.ok(changed.ok);
  assert.deepEqual(changed.row.layout,placed.row.layout);
  assert.equal(R.change(st,env,pending,'saved',d.id,stale).ok,false);
  const current={...changed.row,routeVersion:JSON.stringify(changed.row)};
  const clear=R.preview(st,env,current,d.id,false);
  assert.ok(R.change(st,env,current,'saved',d.id,clear).ok);
  assert.equal(R.rows(st,P)[0].appId,'press-two');
  assert.ok(!R.routes(st,P)[0].physical);
  assert.ok(st.undo().ok);
  assert.equal(R.routes(st,P)[0].physical,true);
  assert.ok(st.redo().ok);
  assert.ok(!R.routes(st,P)[0].physical);
}
// A preview is reversible even when fitting six workstations requires a wall move.
{
  const R=require('../frontend/app/workroutes'), env={Pipeline:P,WorldModel:WM};
  const st=vintage(), d=make('r3',6), before=structuredClone(st.doc().rooms);
  const preview=R.preview(st,env,d,d.id);
  assert.ok(preview.ok && preview.grow);
  assert.deepEqual(st.doc().rooms,before);
  const res=R.change(st,env,d,'saved',d.id,preview);
  assert.ok(res.ok,res.msg);
  assert.deepEqual(st.roomById(d.room).rects,[preview.grow.rect]);
  assert.equal(R.routes(st,P)[0].physical,true);
  assert.ok(st.undo().ok);
  assert.deepEqual(st.doc().rooms,before);
  assert.equal(R.rows(st,P).length,0);
}
// The setup buttons in Work and Apps must not make a user's floor disappear.
{
  const R=require('../frontend/app/workroutes'), S=require('../frontend/app/repeatspace');
  const displays=require('../frontend/app/displayprop'), env={Pipeline:P,WorldModel:WM};
  const st=vintage(), d=make('r1',4);
  assert.ok(st.removeProp(st.props().find(p=>p.t==='comms_dish').id).ok);
  d.tasks.reverse();
  d.tasks[0].text='Find the latest AI news.';
  const preview=R.preview(st,env,d,d.id);
  assert.ok(R.change(st,env,d,'saved',d.id,preview).ok);
  const intake=preview.route.ports[0], before=structuredClone(st.doc());
  assert.equal(L.allowsProp(st,{x:intake.x,y:intake.y,w:1,h:1,block:false}),false);
  const spot=S.webSpot(st,'orion',d.id+'_d0');
  assert.deepEqual(st.doc(),before);
  assert.ok(spot && st.addProp(spot).ok,'there is a clear spot for the dish');
  assert.ok(R.routes(st,P)[0].physical,'automatic dish placement protects the intake and path');
  const screen=displays.spot(st,'r1','app_display_small',intake);
  assert.ok(screen && st.addProp(screen).ok);
  assert.ok(R.routes(st,P)[0].physical,'automatic display placement protects the same conveyor');
  assert.ok(st.removeProp('p5').ok);
  const w=R.rows(st,P)[0], edit={...w,routeVersion:JSON.stringify(w)};
  assert.ok(!R.desk(st,'orion'));
  assert.ok(R.change(st,env,edit,'saved',d.id,R.preview(st,env,edit,d.id,false)).ok);
  assert.equal(R.rows(st,P)[0].layout,undefined,'a missing home never traps a generated conveyor');
}
// r7work-6 (12-24): Place conveyor set the new workflow hard under a line that stood there, though the room had plenty of floor:
// its name plates and arms, drawn above their own tiles, lay over that line's workstations.
{
  const wide=(h,...lines)=>{
    const st=WM.create(), x0=st.rooms().find(r=>r.kind!=='corridor').rects[0].x1+30;
    const room=st.addRoom({kind:'hab',name:'WIDE',rect:{x1:x0,y1:0,x2:x0+15,y2:h-1}}).id;
    for(const y of lines) {
      const ids=[['intake',0],['bay',4],['bay',8],['outbox',12]].map(([t,x])=>st.addProp({t,x:x0+x,y,w:2,h:2}).id);
      for(let i=1;i<4;i++) assert.ok(st.connectBelt(ids[i-1],ids[i]).ok);
    }
    return {st,row:make(room,2)};
  };
  // the nearest new machine, belt or tray to anything of the lines that stand there; 1 = they touch, corners too
  const gap=({st,row},route)=>{
    const old=Object.keys(st.doc().belts).map(k=>k.split(',').map(Number)), now=route.ports.concat(...route.segments.map(s=>s.tiles)).map(t=>[t.x,t.y]);
    for(const p of st.props()) if(st.roomAt(p.x,p.y)===row.room) for(let x=0;x<p.w;x++) for(let y=0;y<p.h;y++) old.push([p.x+x,p.y+y]);
    for(const d of route.desks) for(let x=0;x<2;x++) for(let y=0;y<2;y++) now.push([d.x+x,d.y+y]);
    return Math.min(...old.flatMap(([a,b])=>now.map(([x,y])=>Math.max(Math.abs(a-x),Math.abs(b-y)))));
  };
  for(const [say,h,...lines] of [['under a line at the top',12,1],['in a room with just enough floor',7,1],['between and below two lines',12,1,6]]) {
    const at=wide(h,...lines), hit=L.plan(at.st,at.row,WM);
    assert.ok(hit.ok && !hit.grow,say); verify(at.st,at.row,hit.route);
    assert.ok(gap(at,hit.route)>=2,say+': one free tile stays between them');
  }
  const small=wide(6,1), hit=L.plan(small.st,small.row,WM);
  assert.ok(hit.ok && !hit.grow,'a room without that much floor is not refused, nor made bigger');
  assert.equal(gap(small,hit.route),1,'there it stands close, as before');
  // a saved place stays where the owner has it, close or not
  small.row.layout=hit.layout; assert.deepEqual(L.plan(small.st,small.row,WM).layout,hit.layout);
  // and a second workflow of Work keeps the same distance from the first
  const two=wide(16), first=make(two.row.room,2), one=L.plan(two.st,first,WM); first.layout=one.layout; two.st.doc().meta.workflows=[first];
  const fresh2=WM.create(structuredClone(two.st.doc())), second=make(two.row.room,2,'b'), next=L.plan(fresh2,second,WM);
  assert.ok(next.ok); const cells=r=>r.desks.flatMap(d=>[[d.x,d.y],[d.x+1,d.y],[d.x,d.y+1],[d.x+1,d.y+1]]).concat(r.ports.concat(...r.segments.map(s=>s.tiles)).map(t=>[t.x,t.y]));
  assert.ok(Math.min(...cells(one.route).flatMap(([a,b])=>cells(next.route).map(([x,y])=>Math.max(Math.abs(a-x),Math.abs(b-y)))))>=2,'two workflows of Work');
}
console.log('workstation-layout: OK');
