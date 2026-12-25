'use strict';
const assert=require('node:assert/strict');
const app=f=>require('../frontend/app/'+f);
const WM=app('worldmodel'), P=app('pipeline'), R=app('workroutes'), chat=app('chathandoff');
const {makeRouter}=require('../sidecar/routing/router');
const demo=require('../dev/seed-living-repeat').fixture({prewired:false});
const fresh=()=>WM.create(JSON.parse(JSON.stringify(demo.save.doc.station)));
const st=fresh(), room=demo.rooms.r3, env={WorldModel:WM,Pipeline:P};
const plan={name:'Etsy',room,tasks:[{aid:'orion',text:'Research Etsy trends.'},{aid:'luna',text:'Design three prints.'}]};
const id='wf_'+'a'.repeat(24), first=id+'_d0', next=id+'_d1';
const count=s=>s.props().filter(p=>s.capForProp(p.t)==='computer').length;
const dispatch=s=>{const r=makeRouter(), result=r.setStation(s.serialize()); assert.ok(result.ok,result.error);return r;};
const version=row=>({...row,routeVersion:JSON.stringify(row)});
const change=(s,d,mode,key=id)=>{
  const a=R.change(s,env,d,mode,key);assert.ok(a.ok,a.msg);assert.ok(R.recorded(s.serialize(),a.row));return a;
};
const before=JSON.stringify(st.props()), belts=JSON.stringify(st.doc().belts);
const installed=change(st,plan,'once');
assert.equal(R.routes(st,P)[0].fits,false);
assert.equal(JSON.stringify(st.props()),before);
assert.equal(JSON.stringify(st.doc().belts),belts);
const run=dispatch(st);
assert.equal(run.resolveDock({}),null);
assert.equal(run.resolveDock({boundAgentId:'orion'}),null);
assert.equal(run.stageBrief('orion'),null);
assert.equal(run.stationFor('orion'),null);
assert.equal(run.stationFor('orion',first).rooms.bay.objects.some(o=>o.objectType==='computer'),true);
assert.deepEqual(run.resolveDock({lineId:id}),{agentId:'orion',dockId:first});
assert.equal(run.stageBrief('luna',next),plan.tasks[1].text);
assert.equal(run.chainStepDock(first,{}),null);
assert.equal(run.chainStepDock(first,{lineId:'another'}),null);
assert.deepEqual(run.chainNextDock(first,{lineId:id}),{agentId:'luna',dockId:next});
assert.deepEqual(run.chainStepDock(first,{lineId:id}),{agentId:'luna',dockId:next});
const reach={};
assert.equal(run.chainStepDock(next,{lineId:id,reach}),null);
assert.equal(reach.outboxId,id+'_out');
R.finish(st,P,id);
assert.equal(dispatch(st).resolveDock({lineId:id}),null);
assert.equal(R.change(st,env,version(installed.row),'saved',id).ok,false);
const saved=change(st,version(R.rows(st,P)[0]),'saved');
assert.equal(R.routes(st,P)[0].fits,false,'saving is animated by default');
assert.equal(R.lines(st,P)[0].steps[0].id,first);
for(let k=1;k<5;k++) change(st,{...plan,name:'Version '+k},'saved','wf_'+String(k).repeat(24));
assert.equal(R.routes(st,P).length,5);
assert.equal(new Set(R.routes(st,P).map(g=>JSON.stringify(g.segments))).size,1);
assert.equal(JSON.stringify(st.props()),before);
assert.equal(JSON.stringify(st.doc().belts),belts);
assert.equal(count(st),6);
assert.equal(dispatch(st).resolveDock({}),null);
const toRoom={...plan,tasks:[{aid:'sage',text:'Find Etsy trends.'},plan.tasks[1]]};
const cross=change(st,{...version(saved.row),...toRoom},'saved');
const route=R.routes(st,P)[0];
assert.ok(!route.fits && route.segments.length);
assert.notEqual(...route.rooms);
// Reproduce adding Sage to the saved Etsy example. A pair of isolated
// wall stubs used to satisfy the per-room checks without crossing a door.
{
  const s=fresh(), g=s.projectGeometry(), row={...plan,tasks:[...plan.tasks,toRoom.tasks[0]],mode:'saved'};
  const project=R.geometry(s,row);
  assert.ok(!project.fits && project.segments.length);
  const leg=r=>r.segments.filter(t=>t.to===2).flatMap(t=>t.tiles);
  const path=leg(project);
  const center=p=>[(p.x-g.origin.tx+.5)*g.TILE,(p.y-g.origin.ty+.5)*g.TILE];
  assert.ok(path.some(t=>s.roomById(s.roomAt(t.x,t.y))?.kind==='corridor'));
  const moves={N:[0,-1],E:[1,0],S:[0,1],W:[-1,0]};
  for(const [i,t] of path.entries()) {
    assert.ok(!s.props().some(p=>t.x>=p.x && t.x<p.x+(p.w||1) && t.y>=p.y && t.y<p.y+(p.h||1)));
    if (!i) continue;
    const prev=path[i-1];
    assert.deepEqual([t.x-prev.x,t.y-prev.y], moves[prev.dir]);
    assert.ok(g.clearFootSegment(...center(prev),...center(t)));
  }
  for(const mode of ['draft','once']) {
    const temp=R.geometry(s,{...row,mode});
    assert.deepEqual(leg(temp),path);
    assert.ok(!temp.fits && !temp.ports.length);
  }
  const by=project.ports.filter(p=>p.other);
  assert.ok(by.every(p=>path.some(t=>t.x===p.x && t.y===p.y)));
  const mid=path[Math.floor(path.length/2)];
  assert.ok(s.addProp({t:'plant',x:mid.x,y:mid.y,block:true}).ok);
  const detour=R.geometry(s,row);
  assert.ok(leg(detour).length && !leg(detour).some(t=>t.x===mid.x && t.y===mid.y));
  const closed=s.serialize();
  closed.props.push({id:'lock',t:'airlock',x:29,y:20,w:1,h:1,door:'closed'});
  const sealed=WM.create(closed);
  assert.equal(R.geometry(sealed,row).fits,false);
  assert.equal(R.geometry(sealed,{...row,mode:'draft'}).segments.length,0);
}
assert.deepEqual(route.ports,[],'no hardware on home desks');
for(const seg of route.segments) for(const t of seg.tiles) assert.equal(st.roomAt(t.x,t.y),seg.room);
assert.throws(()=>dispatch(st).dockOf('orion',first),/workflow-changed/);
// Every two- and three-computer ordering in the starter station, including
// going back through the same passage in the opposite direction.
{
  const s=fresh(), g=s.projectGeometry();
  const ids=s.props().filter(p=>p.agentId && s.capForProp(p.t)==='computer').map(p=>p.agentId);
  const center=p=>[(p.x-g.origin.tx+.5)*g.TILE,(p.y-g.origin.ty+.5)*g.TILE];
  const inside=(p,desk)=>p.x>=desk.x && p.x<desk.x+desk.w && p.y>=desk.y && p.y<desk.y+desk.h;
  const advance=(p,dir,n)=>({x:p.x+n*({W:-1,E:1}[dir]||0),y:p.y+n*({N:-1,S:1}[dir]||0)});
  for (const a of ids) for(const b of ids) if(a!==b) for(const c of [null,...ids]) if (c!==b) {
    const chain=[a,b,c].filter(Boolean);
    const line=R.geometry(s,{tasks:chain.map(aid=>({aid})),mode:'saved'});
    assert.ok(!line.fits && line.segments.length,chain.join(' -> '));
    const used=new Set();
    for(let i=1;i<chain.length;i++) {
      const tiles=line.segments.filter(seg=>seg.to===i).flatMap(seg=>seg.tiles);
      assert.ok(inside(advance(tiles[0],tiles[0].entry,-1),line.desks[i-1]));
      assert.ok(inside(advance(tiles.at(-1),tiles.at(-1).dir,1),line.desks[i]));
      for (const [k,p] of tiles.entries()) {
        const key=p.x+','+p.y;
        assert.ok(!used.has(key));
        used.add(key);
        if(k) assert.ok(g.clearFootSegment(...center(tiles[k-1]),...center(p)));
      }
    }
  }
  const loop=change(s,{...plan,tasks:[plan.tasks[0],{aid:'kai',text:'Check links.'},plan.tasks[1]]},'saved');
  assert.equal(loop.grow,null);
}
const reduced=change(st,{...version(cross.row),tasks:[plan.tasks[1]]},'saved');
assert.equal(R.routes(st,P)[0].segments.length,0);
assert.equal(dispatch(st).agentOfDock(next),null);
change(st,version(reduced.row),'archived');
assert.equal(dispatch(st).resolveDock({lineId:id}),null);
assert.throws(()=>dispatch(st).dockOf('luna',first),/workflow-changed/);
// what a person reads about it names the workflow, never a floor that cannot be read
assert.throws(()=>dispatch(st).dockOf('luna',first),e=>e.held===true && /^this workflow has changed: it was archived, or one of its agents or computers is gone/.test(e.why) && !/floor/.test(e.why));
assert.equal(R.routes(st,P)[0].ports.length,0);
assert.ok(st.undo().ok);
assert.equal(dispatch(st).resolveDock({lineId:id}).agentId,'luna');
assert.equal(JSON.stringify(st.props()),before);
const hist=fresh();
assert.ok(hist.addProp({t:'plant',x:1,y:17,block:true}).ok);
change(hist,plan,'once');
R.finish(hist,P,id);
assert.ok(hist.undo().ok);
assert.equal(R.rows(hist,P)[0].mode,'past');
assert.ok(hist.redo().ok);
assert.equal(R.rows(hist,P)[0].mode,'past');
const full=fresh();
for(const [x,y] of [[7,23],[10,23],[8,22],[9,22],[8,24],[9,24]]) {
  assert.ok(full.addProp({t:'plant',x,y,block:true}).ok);
}
const keep=change(full,plan,'saved');
assert.equal(keep.grow,null);
assert.equal(R.routes(full,P)[0].fits,false);
assert.deepEqual(dispatch(full).chainStepDock(first,{lineId:id}),{agentId:'luna',dockId:next});
assert.equal(count(full),6);
const edge=fresh();
assert.ok(edge.moveProp(R.desk(edge,'orion').id,0,1).ok);
for(const [x,y] of [[7,24],[10,24],[8,23],[9,23]]) assert.ok(edge.addProp({t:'plant',x,y,block:true}).ok);
const beforeEdge=JSON.stringify(edge.doc().rooms);
const expanded=change(edge,{...plan,tasks:plan.tasks.slice(0,1)},'saved');
assert.equal(expanded.grow,null);
assert.equal(JSON.stringify(edge.doc().rooms),beforeEdge,'a one-step job must not grow walls for its trays');
assert.equal(R.routes(edge,P)[0].fits,false);
assert.equal(dispatch(edge).resolveDock({lineId:id}).dockId,first);
const stale=fresh();
change(stale,plan,'saved');
assert.ok(stale.removeProp(R.desk(stale,'orion').id).ok);
assert.equal(R.lines(stale,P)[0].ready.ready,false);
assert.equal(dispatch(stale).resolveDock({lineId:id}),null);
assert.deepEqual(dispatch(stale).stationFor('orion',first).rooms.bay.objects,[]);
const crew=[{id:'orion',name:'Orion'},{id:'luna',name:'Luna'}];
for (const text of ['Hey Orion, what would Luna think about this?', 'Orion, research this and ask Luna.', 'Find it then Luna might know.', '/research then Luna, design a poster', 'Orion, write to Luna.']) {
  assert.equal(chat.parse(text,crew,'orion'),null);
}
for(const text of ['Orion, research Etsy trends. Luna, turn them into designs.', 'Research Etsy and have Luna design prints.', 'Orion, research Etsy then have Luna create designs.']) {
  assert.deepEqual(chat.parse(text,crew,'orion').map(t=>t.aid),['orion','luna']);
}
assert.equal(chat.parse('Orion, research Etsy. Luna, design posters.',crew.concat({name:'Luna',id:'nova'}),'orion'),null);
// A route uses local canvas coordinates while the station uses world
// coordinates. Only a dedicated station can open the workflow.
function machineCheck() {
  const s=fresh(), second='wf_'+'b'.repeat(24);
  const preview=R.preview(s,env,plan,id);
  assert.ok(preview.ok && !preview.grow);
  assert.ok(R.change(s,env,plan,'saved',id,preview).ok);
  change(s,plan,'saved',second);
  let opened, choices;
  const ctx={WorkRoutes:R,Pipeline:P,World:{bayLive:()=>null},performance,
    WorkflowsWindow:{openMachine(id){opened=id;return true;},chooseRoutes(map){choices=map;return true;}},
    Conveyor:{create:()=>({drawBelts(){}})}};
  const code=require('node:fs').readFileSync(require.resolve('../frontend/app/floorroutes'),'utf8');
  const f=require('node:vm').runInNewContext(code+'\nFloorRoutes',ctx);
  const ink={save(){},restore(){},translate(){},scale(){},fillRect(){}}, origin={tx:-3,ty:-2};
  const line=R.routes(s,P).find(l=>l.physical), p=line.ports.find(p=>p.kind==='IN');
  const casts=[], lamps=[];
  ctx.WorkstationArm={tray(_,edge){casts.push(edge);},trayLamp(_,edge,input){lamps.push([edge,input]);}};
  ctx.window={devicePixelRatio:1};
  Object.assign(ink,{rotate(){},beginPath(){},moveTo(){},lineTo(){},stroke(){}});
  f.draw(ink,s,{origin},12,1,0,false);
  const edges=line.ports.map(t=>{
    const d=line.desks[t.i];
    return t.x<d.x?0:t.x>=d.x+d.w?2:t.y<d.y?1:3;
  });
  assert.deepEqual(casts,edges,'dedicated station hardware painted once before lighting');
  assert.deepEqual(lamps,[]);
  f.overlay(ink);
  assert.deepEqual(lamps,[[edges[0],true],[edges[1],false]]);
  assert.deepEqual(casts,edges,'only the lenses draw over the floor');
  // A selected workflow follows actual dock height, without reserving
  // space for an unrelated room focus or a detached window.
  const dock={offsetHeight:372};
  ctx.document={querySelector:()=>dock};
  const moves=[];
  ctx.RoomScope={activeRoomId:()=>'elsewhere',setRoom:r=>moves.push(r)};
  ctx.World.frameReviewRoom=r=>moves.push(r);
  f.preview(s,{room:plan.room,tasks:plan.tasks,i:1});
  f.track({key:id,route:line,roomId:plan.room},1);
  assert.deepEqual(moves,[],'preview and Save never pan or change the Crew room');
  f.focus({key:id,route:line},1);
  assert.deepEqual(moves,[line.rooms[1],line.rooms[1]],'explicit navigation follows the selected step');
  // 12-22: running a workflow with every room showing left Crew at 5 of 13 agents, and nothing widened it again.
  moves.length=0; ctx.RoomScope={activeRoomId:()=>null,setRoom:r=>moves.push(['crew',r])};
  f.focus({key:id,route:line},1);
  assert.deepEqual(moves,[line.rooms[1]],'with every room showing the camera moves and Crew stays whole');
  ctx.RoomScope={activeRoomId:()=>line.rooms[0]};
  let share;
  ctx.World.frameReviewRoom=()=>{
    assert.ok(f.moving() && f.reviewRects().length);
    share=f.reviewShare({clientHeight:600});
  };
  f.focus({key:id,route:line});
  assert.ok(Math.abs(share-220/600)<.001);
  assert.equal(f.reviewShare({clientHeight:600}),null);
  f.clear();
  const point=p=>({x:(p.x-origin.tx+.5)*12,y:(p.y-origin.ty+.5)*12});
  assert.equal(f.click(point(p)),true);
  assert.equal(opened,id+'_in');
  assert.equal(choices,undefined);
  const desk=R.desk(s,'orion');
  assert.equal(f.click(point(desk)),false,'no desk interception even with another animated workflow');
  assert.equal(app('stripmodel').target(R.lines(s,P),desk.id),null);
  assert.ok(f.click(point(line.desks[0])));
  assert.equal(opened,first);
  assert.equal(f.click({x:0,y:0}),false);
  const transfer=fresh();
  change(transfer,{...plan,tasks:[plan.tasks[0],toRoom.tasks[0]]},'saved');
  f.highlight(id);
  let x,y;
  const tags=[];
  Object.assign(ink,{rotate(){},beginPath(){},moveTo(){},lineTo(){},stroke(){},strokeRect(){},
    translate(a,b){x=a;y=b;},measureText:t=>({width:t.length*7}),
    fillText(t,_,dy,width){tags.push({x,y,w:width+8,t});}});
  // Open floor on a new HAB shares its neighbour's name. The belt and
  // its clickable path survive, but there is no transfer to another room.
  ctx.RoomScope=app('roomscope');
  const joined=fresh(), op=R.desk(joined,'orion');
  const extension=joined.addRoom({kind:'hab',rect:{x1:-10,y1:12,x2:-1,y2:26}});
  assert.ok(extension.ok && joined.moveProp(op.id,-6-op.x,18-op.y).ok);
  change(joined,plan,'saved');
  const crossing=R.routes(joined,P)[0].segments.find(s=>s.room===room);
  assert.ok(crossing && ctx.RoomScope.displayId(crossing.room,joined)===room);
  f.draw(ink,joined,{origin},12,1,0,true);
  f.overlay(ink);
  assert.deepEqual(tags,[]);
  assert.equal(f.click(point(op)),false);
  const seam=point(crossing.tiles[0]);
  assert.ok(f.coversRoute(seam.x-1,seam.y-1,2,2));
  for (const [dpr,scale] of [[1,1],[1,1.5],[2,1],[2,1.5],[2,4]]) {
    ctx.window={devicePixelRatio:dpr};
    tags.length=0;
    f.draw(ink,s,{origin},12,scale,0,true);
    f.overlay(ink);
    assert.deepEqual(tags.map(p=>p.t),['INBOX','OUTBOX']);
    const px=dpr/scale;
    tags.forEach((a,i)=>{
      for (const b of tags.slice(0,i)) assert.ok(Math.abs(a.x-b.x)>=(a.w+b.w)*px/2 || Math.abs(a.y-b.y)>=17*px,
        a.t+' overlaps '+b.t+' at '+dpr+'/'+scale);
      assert.ok(f.click({x:a.x,y:a.y+8*px}));
      assert.equal(opened,id+['_in','_out'][i]);
    });
    f.draw(ink,transfer,{origin},12,scale,0,true);
    tags.length=0; f.overlay(ink);
    assert.deepEqual(tags,[],'animated handoffs have no persistent hardware or sign hit boxes');
  }
  ink.setLineDash=()=>{};
  const path=R.routes(transfer,P)[0].segments.flatMap(s=>s.tiles);
  const index=path.findIndex(t=>transfer.roomById(transfer.roomAt(t.x,t.y))?.kind==='corridor');
  assert.ok(index>0);
  const mid=point(path[index]);
  let now=0, crate;
  ctx.performance={now:()=>now};
  ctx.Conveyor.drawCrate=(_,x,y)=>{ crate={x,y}; };
  assert.ok(f.placed({kind:'chain',from:'orion',dockId:id+'_d1',lineId:id}));
  now=1650*index/(path.length-1);
  f.draw(ink,transfer,{origin},12,1,now,false);
  f.overlay(ink);
  assert.ok(Math.hypot(crate.x-mid.x,crate.y-mid.y)<.001);
  assert.ok(f.coversRoute(mid.x-1,mid.y-1,2,2));
  assert.ok(!f.coversRoute(0,0,5,5));
  // The same handoff once a step in front of it is gone. The crate goes to
  // the step that received it, whatever number that step has today.
  const moved=fresh();
  change(moved,{...plan,tasks:[plan.tasks[1],plan.tasks[0],toRoom.tasks[0]]},'saved');
  const [,...rest]=R.rows(moved,P)[0].tasks;
  change(moved,{...version(R.rows(moved,P)[0]),tasks:rest},'saved');
  crate=null; now=0;
  assert.ok(f.placed({kind:'chain',from:'orion',dockId:id+'_d2',lineId:id}));
  now=1650*index/(path.length-1);
  f.draw(ink,moved,{origin},12,1,now,false);
  f.overlay(ink);
  assert.ok(crate && Math.hypot(crate.x-mid.x,crate.y-mid.y)<.001);
  const vertical=fresh();
  change(vertical,{...plan,tasks:[...plan.tasks,{aid:'kai',text:'Check links.'}]},'saved');
  ctx.window.devicePixelRatio=1;
  f.finish(id);
  tags.length=0;
  f.draw(ink,vertical,{origin},12,.88,0,true);
  f.overlay(ink);
  assert.ok(R.routes(vertical,P)[0].segments.some(s=>s.tiles.some(t=>t.dir==='N')));
  assert.equal(tags.length,0,'no doorway labels on animated routes');
}
machineCheck();
// A step is the same step for life: runs, ticks and coaching are found by its
// id. The number a person sees is only its place in the list today.
function lastingSteps() {
  const s=fresh(), step=(text,aid='orion')=>({aid,text});
  const row=(key=id)=>R.rows(s,P).find(w=>w.id===key);
  const ids=(station=s,key=id)=>R.lines(station,P).find(l=>l.key===key).steps.map(t=>t.id);
  const save=tasks=>change(s,{...version(row()),tasks},'saved');
  // Workflows saved before this have no ids. Their steps keep the numbers
  // their recorded runs carry, and reading them changes nothing on disk.
  const old={id,room,name:'Old',mode:'saved',tasks:[step('One'),step('Two'),step('Three')]};
  assert.ok(s.setWorkflows([old]).ok);
  const [one,two,three]=ids();
  assert.deepEqual([one,two,three],[id+'_d0',id+'_d1',id+'_d2']);
  assert.deepEqual(s.doc().meta.workflows,[old]);
  save([{...row().tasks[0],text:'One, shorter'},...row().tasks.slice(1)]);
  assert.deepEqual(ids(),[one,two,three],'an edit in place');
  save(row().tasks.slice(1));
  assert.deepEqual(ids(),[two,three],'the first step removed');
  save([...row().tasks,step('Four')]);
  const four=ids()[2];
  assert.match(four,/^wf_a{24}_d[a-f0-9]{8}$/);
  assert.deepEqual(ids().slice(0,2),[two,three],'a new last step');
  const [b,c,d]=row().tasks;
  save([d,{...b,aid:'luna',text:'Two, for Luna'},step('Between'),c]);
  assert.deepEqual([0,1,3].map(i=>ids()[i]),[four,two,three],'another order, agent and words');
  assert.equal(new Set(ids()).size,4);
  save([d,d]);
  assert.equal(ids()[0],four);
  assert.notEqual(ids()[1],four,'the same step twice is two steps');
  const pair=ids();
  // The station file, the dispatcher and a second window read the same ids.
  const again=WM.create(JSON.parse(JSON.stringify(s.serialize()))), run=dispatch(again);
  assert.deepEqual(ids(again),pair);
  assert.deepEqual(run.resolveDock({lineId:id}),{agentId:'orion',dockId:pair[0]});
  assert.deepEqual(run.chainNextDock(pair[0],{lineId:id}),{agentId:'orion',dockId:pair[1]});
  assert.ok(run.stationFor('orion',pair[1]).rooms.bay.objects.some(o=>o.objectType==='computer'));
  assert.equal(again.agentRoomId('orion',pair[1]),room);
  assert.throws(()=>run.dockOf('orion',two),/workflow.changed/,'work for a removed step never runs as another one');
  // A copy is another workflow. It never claims the original's results.
  const copy='wf_'+'c'.repeat(24), restored='wf_'+'d'.repeat(24);
  change(s,{name:'Copy',room,tasks:row().tasks},'saved',copy);
  assert.deepEqual(ids(s,copy),[copy+'_d0',copy+'_d1']);
  s.setWorkflows([{...row(),id:restored},...s.doc().meta.workflows]);
  assert.deepEqual(ids(s,restored),[restored+'_d0',restored+'_d1'],'also when it was pasted into the file');
  assert.ok(s.undo().ok && s.undo().ok);
  // Undo brings a removed step back as itself.
  assert.deepEqual(ids(),pair);
  assert.ok(s.undo().ok);
  assert.deepEqual([0,1,3].map(i=>ids()[i]),[four,two,three]);
  assert.ok(s.undo().ok && s.undo().ok);
  assert.deepEqual(ids(),[two,three]);
  assert.ok(s.undo().ok);
  assert.deepEqual(ids(),[one,two,three]);
  console.log('steps: old rows, edit, remove, add, reorder, copy, reload and undo keep each step’s own id');
}
lastingSteps();
function forty(WM) {
  const st=WM.create(), room=st.spawnRoomId();
  function add(result) { if(!result.ok) throw Error(result.msg); return result.id; }
  add(st.resizeRoom(room,{x1:0,y1:0,x2:20,y2:18}));
  add(st.addRoom({kind:'corridor',rect:{x1:21,y1:9,x2:27,y2:9}}));
  add(st.addRoom({kind:'hab',rect:{x1:28,y1:0,x2:48,y2:18}}));
  const rows=Array.from({length:40},(_,i)=>({
    id:'wf_'+(i+1).toString(16).padStart(24,'0'),room,mode:'saved',name:'Workflow '+(i+1),
    tasks:[0,1].map(k=>{
      const aid='crew'+(2*i+k);
      add(st.addProp({t:'desk',agentId:aid,x:1+4*(i%5)+28*k,y:1+2*Math.floor(i/5),w:2,h:1,block:true}));
      return {aid,text:'Step '+(k+1)};
    })
  }));
  add(st.setWorkflows(rows));
  return {st,room,rows};
}
// Forty independent pairs use a single corridor. Exercise the real renderer,
// including the hit list and the same receiving dock IDs that Work consumes.
function busyFloor() {
  const {st,rows}=forty(WM), geo=st.projectGeometry({},true), T=geo.TILE;
  const lines=R.lines(st,P), paths=lines.map(l=>l.route.segments.flatMap(s=>s.tiles));
  assert.equal(new Set(st.props().map(p=>p.agentId)).size,80);
  assert.equal(lines.length,40);
  assert.ok(lines.every(l=>l.ready.ready && l.route.segments.some(s=>s.tiles.some(t=>t.x===24 && t.y===9))));
  let now=300,opened,choices,dashes,crates,marks;
  const busy=new Map(rows.map((r,i)=>[r.id+'_d0',i===0?'waiting':'working']));
  const ctx={WorkRoutes:R,Pipeline:P,World:{bayLive:id=>({state:busy.get(id),runId:id+'/job'})},
    RoomScope:{activeRoomId:()=>rows[0].room},performance:{now:()=>now},window:{devicePixelRatio:1},
    Conveyor:{drawCrate:()=>crates++},WorkflowsWindow:{
      openMachine:id=>{opened=id;return true;},chooseRoutes:ids=>{choices=ids;return true;}}};
  const f=require('node:vm').runInNewContext(require('node:fs').readFileSync(require.resolve('../frontend/app/floorroutes'),'utf8')+'\nFloorRoutes',ctx);
  const ink={save(){},restore(){},beginPath(){},moveTo(){},lineTo(){},stroke(){},strokeRect(){},
    setLineDash:a=>{if(a.length) dashes++;},fillRect(x,y,w,h){marks.push([x,y,w,h,this.globalAlpha,this.fillStyle]);}};
  function paint(still=false,scale=1) {
    marks=[]; dashes=crates=0; opened=choices=null;
    f.draw(ink,st,geo,T,scale,now,still);
    f.overlay(ink);
  }
  const pt=(x,y)=>({x:(x-geo.origin.tx+.5)*T,y:(y-geo.origin.ty+.5)*T});
  const hall=pt(23.5,9), join=pt(24,9);
  const select=i=>f.focus(lines[i]);
  const ids=rows.map(r=>r.id);
  const quiet=i=>f.quietRun(ids[i]+'_d0/job');
  select(39); paint();
  assert.ok(f.click(hall));
  assert.equal(opened,ids[39]+'_d1','a later focused route beats the first overlapping route');
  assert.equal(dashes,1,'only the selected animated route draws a full path');
  assert.equal(choices,null);
  assert.ok(!quiet(39) && quiet(38),'the selected run keeps its activity label');
  assert.ok(!f.quietRun('other-job') && !quiet(0),'chat and waiting labels remain independent');
  for(let i=0;i<lines.length;i++){
    select(i);paint(false,i%2 ? .75 : 1.5);
    assert.ok(f.click(join),'tile joins remain clickable');
    assert.equal(opened,ids[i]+'_d1');
    assert.equal(dashes,1);
  }
  // At minimum zoom the click target must stop at the tile boundary,
  // even where the path ends flush against a personal desk.
  select(0);paint(false,.5);
  const start=paths[0][0], desk=lines[0].route.desks[0];
  const dx=Math.max(desk.x,Math.min(start.x,desk.x+desk.w-1))-start.x;
  const dy=desk.y-start.y;
  assert.equal(Math.abs(dx)+Math.abs(dy),1);
  assert.ok(!f.hit(pt(start.x+.7*dx,start.y+.7*dy)),'a route endpoint cannot steal a desk click');
  select(39);busy.delete(ids[39]+'_d0');paint();
  assert.equal(dashes,1,'a selected line stays visible after it finishes');
  assert.equal(ink.lineDashOffset,0,'the idle line is stationary');
  assert.ok(f.click(hall) && opened===ids[39]+'_d1');
  busy.set(ids[39]+'_d0','working');
  f.clear();paint();
  assert.equal(dashes,0,'no marching lines in the crowded overview');
  assert.ok(f.click(hall));
  assert.deepEqual([...choices.keys()],ids);
  for(const id of ids) assert.equal(choices.get(id),id+'_d1');
  assert.equal(opened,null);
  assert.ok(f.hit(join).size===40 && f.coversRoute(join.x-1,join.y-1,2,2));
  const tile=paths[0][0], away=pt(tile.x,tile.y);
  assert.ok(!f.click(away) && !f.coversRoute(away.x-1,away.y-1,2,2),'hidden branches are neither targets nor label obstacles');
  assert.equal(marks.length,40,'one lamp for each live source, no idle destinations');
  assert.equal(ids.filter((_,i)=>quiet(i)).length,39,'working desks replace their background labels');
  assert.equal(new Set(marks.map(m=>m[5])).size,2,'waiting looks different from working');
  const first=marks;now+=325;paint();
  assert.notDeepEqual(marks,first,'working lights breathe');
  paint(true);const still=marks;now+=700;paint(true);
  assert.deepEqual(marks,still,'reduced motion is steady');
  f.highlight(ids[0]);paint();assert.ok(f.click(hall) && choices.size===40,'a highlight is not an explicit selection');
  f.clear();
  for(const id of ids) f.placed({kind:'chain',from:'source',dockId:id+'_d1',lineId:id});
  busy.set(ids[0]+'_d1','working');paint();
  assert.ok(marks.some(m=>m[0]>hall.x && m[4]>.3),'a live receiver stays lit before the handoff flash');
  busy.delete(ids[0]+'_d1');
  now+=650;paint();
  assert.equal(crates,0,'no floating product on an invisible path');
  assert.equal(marks.length,80,'confirmed handoffs signal both ends without stacking lights');
  select(18);paint();
  assert.equal(crates,1);
  assert.ok(f.click(hall) && opened===ids[18]+'_d1');
  f.preview(st,{room:rows[0].room,tasks:rows[0].tasks,i:0});paint();
  assert.equal(dashes,1);assert.equal(crates,0);
  assert.equal(f.click(hall),false,'a draft never opens a different workflow');
  f.clear();now+=2000;
  for(const id of ids.slice(19)) busy.delete(id+'_d0');
  paint();assert.ok(f.click(join) && choices.size===19,'departed workflows leave the chooser');
  busy.clear();busy.set(ids[39]+'_d1','working');paint();
  assert.equal(dashes,1,'one active animated workflow keeps its full path');
  assert.ok(!quiet(1) && !f.quietRun(ids[39]+'_d1/job'),'no stale or solitary label suppression');
  assert.ok(f.click(join) && opened===ids[39]+'_d1');
  busy.clear();paint();
  assert.equal(marks.length+dashes+crates,0);assert.ok(!f.click(hall));
  // One workflow retraces the same one-tile corridor on the way back.
  // The focused receiving step wins even if its segment was drawn last.
  const roundTrip={...rows[0],tasks:[...rows[0].tasks,rows[1].tasks[0]]};
  assert.ok(st.setWorkflows([roundTrip,rows[1]]).ok);
  busy.set(ids[0]+'_d2','working');busy.set(ids[1]+'_d0','waiting');
  paint();assert.ok(f.click(hall) && choices.size===2,'no duplicate option for the return leg');
  f.focus(R.lines(st,P)[0],2);paint();
  assert.ok(f.click(hall) && opened===ids[0]+'_d2','clicking the return leg keeps step three');
}
busyFloor();
async function scheduleCheck() {
  const s=fresh();change(s,plan,'saved');
  const line=R.lines(s,P)[0], router=dispatch(s);
  assert.deepEqual(app('workflowline').entryDocksOf(line.flow),[first]);
  let job;
  const api=async(url,method,data)=>{
    assert.equal(url,'/api/cron');
    if(method==='POST') {job={id:'local',...data};return {status:200,j:{ok:true,job}};}
    return {status:200,j:{jobs:[job]}};
  };
  const target={name:'Etsy',prompt:plan.tasks[0].text,schedule:'30 8 * * 1-5',agentId:'orion',dockId:first,tz:'America/New_York'};
  const {saved}=await app('workflowpanel').saveLineSchedule(api,target);
  assert.equal(saved.runsLine,true);
  assert.equal(router.lineOfAgent(saved.agentId,router.dockOf(saved.agentId,saved.dockId)),id);
  assert.equal(R.rows(s,P).length,1);
  console.log('workflow-routes: one-off, promotion, desk reuse, transfer, undo, expansion, Work-only, archive, chat and schedule binding passed');
}
async function testScheduledEdits() {
  const server=require('../sidecar/workflow-edit');
  const {create}=app('workflowedit');
  const current={...plan,id,mode:'saved',appId:'studio',appCreatedAt:333};
  const base={id:'job1',agentId:'orion',name:'Design review',dockId:first,runsLine:true,
    prompt:plan.tasks[0].text,nextRunAt:new Date(Date.now()+86400000).toISOString(),enabled:true,
    state:'scheduled',unattendedGrants:['images']};
  const source={id:'other',dockId:'p1',prompt:'Do something else.',agentId:'orion',name:'Other'};
  let row=current,jobs=[base,source],problem='',writes=0;
  const task={aid:'luna',text:'Check the final three designs.'};
  const view={...current,key:id,tasks:[plan.tasks[0],task],routeVersion:JSON.stringify(current)};
  let now=Date.now(),running=false;
  const ctx={now:()=>now,running:()=>running,jobs:()=>jobs,read:()=>({status:'ok',doc:{station:{meta:{workflows:[row]}}}}),
    scan:text=>({ok:!text.includes('unsafe')}),degraded:()=>false,hasAgent:aid=>['orion','luna'].includes(aid),
    parseAgent:v=>{if(v==='invalid') throw Error('Invalid id'); return v;},leases:new Map(),withCronWrite:async f=>{jobs=f(jobs);writes++;}};
  const api=async request=>{
    let response;
    await server.handle(request,{...ctx,json:(status,j)=>{response={status,j};}});
    return response;
  };
  const spec={id,tasks:view.tasks,op:'review'};
  assert.equal((await api({...spec,tasks:[{aid:'invalid',text:'Run'}]})).status,409);
  ctx.leases.set(base.id,{});
  assert.equal((await api(spec)).status,409);
  ctx.leases.clear();
  assert.equal((await api({...spec,tasks:[{aid:'orion',text:'unsafe'}]})).status,409);
  assert.equal((await api({...spec,tasks:[{aid:'gone',text:'Run'}]})).status,409);
  assert.equal(writes,0);
  const ui={routes:R,post:async(url,body)=>{assert.equal(url,'/api/cron/update');return api(body.workflowEdit);},
    paint(){},focus(){},poll(){}};
  const edit=create({ui,active:v=>v===view,btn:(_,s)=>s,esc:s=>s,name:s=>s,warn:t=>{problem=t;}});
  const apply=async()=>{row={...current,tasks:view.tasks};return true;};
  await edit.check(view,current,apply);
  assert.match(edit.html(view),/Apply to future runs/);
  assert.ok(edit.html(view).includes(task.text),'Review shows the instruction that will run');
  assert.match(edit.html(view),/approvals/);
  assert.equal(writes,0);
  assert.ok(edit.click('edit-back',view));
  assert.equal(edit.html(view),'');
  assert.equal(writes,0);
  await edit.check(view,current,apply);
  assert.ok(edit.click('edit-apply',view));
  await new Promise(r=>setImmediate(r));
  assert.equal(problem,'');
  assert.equal(writes,2);
  assert.equal(jobs[0].enabled,true);
  assert.equal(jobs[0].nextRunAt,base.nextRunAt);
  assert.deepEqual(jobs[0].unattendedGrants,[],'changed instructions require new approval');
  assert.equal(jobs[1],source);
  assert.equal(row.appId,'studio');
  assert.doesNotThrow(()=>server.assertReady(jobs[0],ctx.read,ctx.now()));
  const verified=jobs[0];
  row=current;
  assert.throws(()=>server.assertReady(verified,ctx.read,ctx.now()),/changed/);
  jobs=[base,source];
  const review=(await api(spec)).j;
  running=true;
  assert.equal((await api({...spec,op:'hold',stamp:review.stamp})).status,409);
  running=false;
  const hold=(await api({...spec,op:'hold',stamp:review.stamp})).j;
  assert.ok(hold.ticket);
  assert.equal(jobs[0].enabled,false);
  assert.throws(()=>server.assertReady(jobs[0],ctx.read,ctx.now()),/Saving/);
  assert.match(server.manualConflict('',{},undefined,now),/Saving/);
  assert.equal(server.manualConflict('other',{},undefined,now),null);
  running=true;
  assert.equal((await api({op:'finish',ticket:hold.ticket,cancel:true})).status,409);
  running=false;
  assert.equal((await api({op:'finish',ticket:hold.ticket,cancel:true})).status,200);
  assert.deepEqual(jobs[0],base,'cancel restores exactly the prior record');
  jobs=[base,{...source,name:base.name}];
  assert.equal((await api({...spec,tasks:[{aid:'orion',text:source.prompt}]})).status,200,
    'two schedules may do the same job at different times: no start deletes one of them any more (mint-ledger.js sweepDuplicates)');
  jobs=[base,source];
  const interrupted=(await api({...spec,op:'hold',stamp:review.stamp})).j;
  assert.ok(interrupted.ticket);
  await apply();
  jobs[0]={...jobs[0],disabledReason:'paused'};
  assert.equal((await api({op:'finish',ticket:interrupted.ticket})).status,409);
  assert.equal(jobs[0].enabled,false,'a competing pause wins');
  assert.throws(()=>server.assertReady(jobs[0],ctx.read,ctx.now()),/changed/);
  now+=120001;
  assert.equal(server.manualConflict(id,{},undefined,now),null,'an expired save does not lock a manual run forever');
  assert.equal((await api({op:'finish',ticket:interrupted.ticket})).status,409);
  // A schedule starts at the first step, whichever step that is now.
  {
    const three={...current,tasks:['Research','Write','Edit'].map((text,i)=>({id:id+'_d'+i,aid:'orion',text}))};
    const less={...three,tasks:three.tasks.slice(1)};
    const save=async(from,to)=>{
      row=from;
      const spec={id,tasks:to.tasks.map(t=>({aid:t.aid,text:t.text}))}, seen=(await api({...spec,op:'review'})).j;
      assert.equal(seen.summary?.length,1,seen.error);
      const held=(await api({...spec,op:'hold',stamp:seen.stamp})).j;
      row=to;
      assert.equal((await api({op:'finish',ticket:held.ticket})).status,200);
    };
    const ready=job=>server.assertReady(job,ctx.read,now);
    jobs=[{...base,prompt:'Research',nextRunAt:new Date(now+86400000).toISOString()}];
    await save(three,less);
    assert.equal(jobs[0].dockId,next,'the first step was removed');
    assert.equal(jobs[0].prompt,'Write');
    assert.equal(jobs[0].enabled,true);
    assert.doesNotThrow(()=>ready(jobs[0]));
    // Undo in the station cannot also move a schedule. Refuse to start it
    // from the second step, until the workflow is saved in Work again.
    const {workflowBinding,...made}=jobs[0];
    assert.doesNotThrow(()=>ready(made));
    row=three;
    assert.throws(()=>ready(jobs[0]),/changed/);
    assert.throws(()=>ready(made),/changed/,'also a schedule made after the step was removed');
    await save(three,{...three,tasks:three.tasks.slice(0,2)});
    assert.equal(jobs[0].dockId,first);
    assert.doesNotThrow(()=>ready(jobs[0]));
    // A run started by hand names the steps the person saw.
    const plan=dispatch({serialize:()=>({...st.serialize(),meta:{workflows:[less]}})}).getPlan();
    const said=less.tasks.map(t=>({...t}));
    assert.equal(server.manualConflict(id,plan,said,now),null);
    assert.match(server.manualConflict(id,plan,said.map((t,i)=>({...t,id:id+'_d'+i})),now),/changed/);
    assert.equal(server.manualConflict(id,plan,said.map(({aid,text})=>({aid,text})),now),null,'an older page sends no ids');
  }
  // The same words under another first step are still a change to the schedule.
  {
    let asked=0;
    const swap={...view,tasks:[{...current.tasks[0],id:id+'_dabcdef01'}]};
    const same={...current,tasks:[{...current.tasks[0],id:first}]};
    const one=create({ui:{...ui,post:async()=>{asked++;return {status:409,j:{error:'Stop here.'}};}},active:()=>true,btn:(_,s)=>s,esc:s=>s,name:s=>s,warn(){}});
    await one.check({...swap,tasks:same.tasks},same,()=>{});
    assert.equal(asked,0);
    await one.check(swap,same,()=>assert.fail('saved without looking at the schedule'));
    assert.equal(asked,1);
  }
  console.log('scheduled review: no-write preview, cancel, stale input, changed grants, collision and concurrent pause checked');
}
scheduleCheck().then(testScheduledEdits).catch(err=>{console.error(err);process.exitCode=1;});
