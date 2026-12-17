'use strict';
const assert = require('node:assert/strict');
const WM = require('../frontend/app/worldmodel.js');
const Finish = require('../frontend/app/roomfinish.js');
const Art = require('../frontend/app/hullfittings.js');
const B = require('../frontend/app/buildshare.js');
const {makeStationStore} = require('../sidecar/station-store.js');
const S = WM.create();
const initial = S.serialize();
{
  const st=WM.create(),key=st.rooms()[0].id;
  assert.equal(st.projectGeometry().wallMatOf(key),'bulkhead','legacy null still means Bulkhead');
  assert.deepEqual(new Set(WM.WALL_ORDER),new Set(Object.keys(WM.WALL_MATERIALS)));
  assert.equal(new Set(WM.WALL_ORDER).size,WM.WALL_ORDER.length);
  for(const mat of ['plating','hauler','kiln','teak','medbay','turbine','liner']){
    const previous=st.projectGeometry().wallMatOf(key);
    assert.ok(st.setWalls(key,{mat,style:'ash'}).ok);
    const doc=makeStationStore().validateStationDoc(st.serialize());
    assert.ok(doc.ok);
    assert.equal(doc.doc.rooms[key].wallMat,mat);
    const share=B.readBuild(B.exportBuild(st.serialize(),WM,{name:'Walls'}).text,WM,812);
    assert.ok(share.ok,share.message);
    assert.equal(Object.values(share.doc.rooms)[0].wallMat,mat);
    st.undo();assert.equal(st.projectGeometry().wallMatOf(key),previous);
    st.redo();assert.equal(st.projectGeometry().wallMatOf(key),mat);
  }
  assert.ok(Finish.shipExterior('station','hauler',true));
  assert.ok(Finish.shipExterior('station','kiln',true));
  assert.ok(!Finish.shipExterior('station','teak',false));
  assert.ok(Finish.shipExterior('station','medbay',true));
  assert.ok(Finish.shipExterior('station','turbine',true));
  assert.ok(!Finish.shipExterior('station','liner',false));
}
const r = S.addRoom({kind:'hab',name:'HAB-466',rect:{x1:24,y1:-3,x2:46,y2:13}});
assert.ok(r.ok);
const id = S.roomAt(25,0), slots = () => Art.layout(S.projectGeometry()).rooms.get(id);
assert.equal(slots().length,8);
assert.ok(slots().every(s=>!s.art),'large rooms start with empty sockets');
assert.deepEqual(S.serialize().rooms[S.spawnRoomId()],initial.rooms[S.spawnRoomId()]);
const prior = S.serialize();
const top = slots().find(s=>s.edge==='n');
assert.ok(S.setFinish(id,{mode:'bare'}).ok);
assert.ok(slots().every(s=>!s.art));
for(const part of Object.keys(Finish.parts)) {
  const s=slots().find(t=>Finish.canMount(part,t.edge));
  assert.ok(s);
  assert.ok(S.setFinish(id,{edge:s.edge,x:s.x,y:s.y,part,flip:true}).ok);
  assert.ok(slots().some(t=>t.part===part&&t.art.mirror));
}
assert.ok(S.setFinish(id,{edge:top.edge,x:top.x,y:top.y,part:'dish',flip:true}).ok);
assert.ok(S.setFinish(id,{interior:'biology'}).ok);
const custom=S.serialize().rooms[id].finish;
assert.equal(S.projectGeometry().interiorOf(id),'biology');
assert.equal(Art.layout(S.projectGeometry()).rooms.get(id)[0].part,'dish');
S.undo();
assert.equal(S.projectGeometry().interiorOf(id),'auto');
S.redo();
assert.deepEqual(S.serialize().rooms[id].finish,custom);
const restored=makeStationStore().validateStationDoc(S.serialize());
assert.ok(restored.ok);
assert.deepEqual(restored.doc.rooms[id].finish,custom);
assert.deepEqual(restored.doc.props,prior.props);
const shared=B.exportBuild(S.serialize(),WM,{name:'Dock'});
const imported=B.readBuild(shared.text,WM,200);
assert.ok(imported.ok,imported.message);
assert.deepEqual(Object.values(imported.doc.rooms).find(r=>r.name==='HAB-466').finish,custom);
assert.ok(S.moveRoom(id,8,6).ok);
assert.deepEqual(S.serialize().rooms[id].finish,custom);
assert.ok(S.resizeRoom(id,{x1:32,y1:3,x2:56,y2:20}).ok);
assert.ok(slots().some(s=>s.part==='dish'&&s.flip));
assert.ok(S.addRoom({kind:'lab',rect:{x1:32,y1:-9,x2:56,y2:2}}).ok);
assert.equal(slots().some(s=>s.edge==='n'),false);
S.undo();
assert.ok(slots().some(s=>s.part==='dish'&&s.flip));
assert.ok(S.setFinish(id,{mode:'auto'}).ok);
assert.deepEqual(S.serialize().rooms[id].finish,{interior:'biology'});
assert.ok(S.setFinish(id,{interior:'auto'}).ok);
assert.equal(S.serialize().rooms[id].finish,undefined);
assert.equal(S.setFinish(id,{...top,part:'tanks'}).ok,false);
assert.equal(Finish.clean({mounts:[null,{...top,x:-1},{...top,part:'__proto__'}],interior:'file',notes:'ignored'}),null);
// Auto is a view of the saved layout. Switching the sky should not touch
// the layout, resurrect cleared parts or leave invisible hit targets.
{
  const station=WM.create(),id=station.spawnRoomId();
  const count=(g=station.projectGeometry())=>Art.layout(g).rooms.get(id).filter(s=>s.art).length;
  const n=count();assert.ok(n>0);
  for(const mat of WM.HULL_ORDER){
    assert.ok(station.setHull(id,{mat}).ok);
    const domestic=['timber','clapboard','shingle','brick','stone','stucco','curtain','hedge'].includes(mat);
    assert.equal(count(),domestic?0:n,mat);
  }
  assert.ok(station.setHull(id,{mat:'station'}).ok);
  for(const mat of WM.WALL_ORDER){
    assert.ok(station.setWalls(id,{mat}).ok);
    assert.equal(station.projectGeometry().wallMatOf(id),mat,'selected wall renders as '+mat);
    assert.equal(count(),['courses','wainscot','hedge','acoustic','teak','liner'].includes(mat)?0:n,mat);
  }
  assert.ok(station.setWalls(id,{mat:'bulkhead'}).ok);
  const G=station.projectGeometry(),saved=station.serialize();
  let sky='galaxy',ground=null;
  const code=require('node:fs').readFileSync(require.resolve('../frontend/app/hullfittings.js'),'utf8');
  const view=require('node:vm').runInNewContext(code+';HullFittings',{
    RoomFinish:Finish,SpaceBG:{getBackdrop:()=>sky},Terrain:{getGround:()=>ground}
  });
  const visible=(g=G,key=id)=>view.layout(g).rooms.get(key).filter(s=>s.art);
  const orbital=view.layout(G);
  for(sky of ['void','belt','nursery'])assert.equal(view.layout(G),orbital);
  ground='moon';assert.equal(visible().length,n);
  ground='forest';const landed=view.layout(G);assert.equal(visible().length,0);
  assert.equal(landed.all.length,orbital.all.length);
  ground=null;
  for(sky of ['city','ocean'])assert.equal(view.layout(G),landed);
  sky='galaxy';assert.equal(visible().length,n);
  assert.deepEqual(station.serialize(),saved);
  ground='forest';
  assert.ok(station.setWalls(id,{mat:'pressure'}).ok);assert.equal(visible(station.projectGeometry()).length,n);
  assert.ok(station.setHull(id,{mat:'timber'}).ok);
  assert.ok(station.addRoom({kind:'bridge',rect:{x1:24,y1:0,x2:41,y2:10}}).ok);
  const other=station.roomAt(24,0);
  assert.ok(station.setHull(other,{mat:'thermal'}).ok);
  const mixed=station.projectGeometry();
  assert.equal(visible(mixed).length,0);assert.ok(visible(mixed,other).length);
  const socket=view.layout(mixed).rooms.get(id).find(s=>s.edge==='n');
  assert.ok(station.setFinish(id,{...socket,part:'dish',flip:true}).ok);
  const current=station.projectGeometry();
  for(ground of ['forest',null]){
    assert.equal(visible(current).length,1);
    assert.equal(visible(current)[0].part,'dish');assert.ok(visible(current)[0].flip);
  }
  assert.ok(station.setFinish(id,{mode:'bare'}).ok);
  assert.ok(station.setHull(id,{mat:'thermal'}).ok);
  assert.equal(visible(station.projectGeometry()).length,0);
  assert.ok(station.setFinish(id,{mode:'auto'}).ok);
  assert.equal(visible(station.projectGeometry()).length,n);
}
// Equal-size rooms used to receive the same four devices. Check both
// across a three-wide station and down its two exposed sides.
{
  const station=WM.create();
  for(let i=1;i<6;i++){
    const x=i%3*18,y=Math.floor(i/3)*11;
    assert.ok(station.addRoom({kind:'hab',rect:{x1:x,y1:y,x2:x+17,y2:y+10}}).ok);
  }
  const list=s=>Art.layout(s.projectGeometry()).all.map(t=>[t.edge,t.part]);
  const design=list(station);
  for(const edge of ['n','s','w','e']){
    const row=design.filter(([e])=>e===edge).map(([,p])=>p);
    assert.equal(new Set(row).size,'ns'.includes(edge)?3:2,'distinct '+edge+' equipment');
  }
  const imported=B.readBuild(B.exportBuild(station.serialize(),WM,{name:'Tier'}).text,WM,900);
  const copy=WM.create();
  assert.ok(copy.replaceLayout(imported.doc).ok);
  assert.deepEqual(list(copy),design,'sharing and renumbering leave automatic gear in place');
}
{
  const station=WM.create(),id=station.spawnRoomId();
  assert.ok(station.resizeRoom(id,{x1:0,y1:0,x2:89,y2:59}).ok);
  const plan=Art.layout(station.projectGeometry()).rooms.get(id);
  for(const edge of ['n','s','w','e']){
    const row=plan.filter(s=>s.edge===edge).map(s=>s.part);
    assert.deepEqual(row,Array(5).fill('empty'),'five manual mounts on long '+edge+' rail');
  }
}
{
  const station=WM.create();
  assert.ok(station.addRoom({kind:'hab',rects:[
    {x1:40,y1:20,x2:77,y2:29},{x1:40,y1:0,x2:50,y2:19},{x1:67,y1:0,x2:77,y2:19}
  ]}).ok);
  const slots=Art.layout(station.projectGeometry()).rooms.get(station.roomAt(40,0));
  assert.ok(slots.filter(s=>s.edge==='n').length>=2);
  assert.ok(slots.every(s=>!s.art),'short roof sections on a large room stay clear');
}
// Resize through each limit. The explicit choice survives, and undo restores Auto.
{
  const st=WM.create(),id=st.spawnRoomId();
  const size=(w,h)=>assert.ok(st.resizeRoom(id,{x1:0,y1:0,x2:w-1,y2:h-1}).ok);
  const visible=()=>Art.layout(st.projectGeometry()).rooms.get(id).filter(s=>s.art);
  size(18,14);
  assert.equal(visible().length,4);
  const socket=visible().find(s=>s.edge==='n');
  assert.ok(st.setFinish(id,{...socket,part:'dish',flip:true}).ok);
  const full=visible();
  for(const [w,h] of [[19,14],[18,15],[19,15]]){
    size(w,h);
    assert.deepEqual(visible().map(s=>[s.part,s.flip]),[['dish',true]]);
    st.undo();
    assert.deepEqual(visible(),full);
  }
}
// Sweep both axes through every supported length, including each point
// where another socket first opens. Check the rendered gear, not just ids.
function checkClearance(slots){
  const visible=slots.filter(s=>s.art);
  for(let i=0;i<visible.length;i++){
    const s=visible[i],a=s.art,base=Art.shape(s,s.part,s.flip);
    assert.ok(a.w>0&&a.h>0&&a.x>=base.x-1e-6&&a.y>=base.y-1e-6&&
      a.x+a.w<=base.x+base.w+1e-6&&a.y+a.h<=base.y+base.h+1e-6,'inside the full reserved fitting');
    for(let j=0;j<i;j++){
      const b=visible[j].art;
      assert.ok(a.x>=b.x+b.w||b.x>=a.x+a.w||a.y>=b.y+b.h||b.y>=a.y+a.h,'clear of other artwork');
    }
  }
}
// Architecture must be one connected installation on a single exposed
// edge, with a physical socket under every pixel, even at a re-entrant wall.
function checkProfiles(G,plan) {
  const painted=plan.paint;
  assert.equal(painted.length,plan.all.filter(s=>s.art).length+plan.profiles.size);
  for(const [id,a] of plan.profiles){
    const side=a.edge==='e'||a.edge==='w';
    assert.equal(a.id,id);
    assert.ok(painted.includes(a));
    for(const b of painted)if(b!==a)
      assert.ok(a.x>=b.x+b.w||b.x>=a.x+a.w||a.y>=b.y+b.h||b.y>=a.y+a.h,'clear of neighbouring installations');
    const start=side?a.y:a.x,end=start+(side?a.h:a.w);
    const limit=a.edge==='w'?a.x+a.w:a.edge==='e'?a.x:a.edge==='n'?a.y+a.h:a.y;
    const lip=a.wall*12+({w:-7,e:7,n:-36,s:47})[a.edge];
    assert.ok(('wn'.includes(a.edge)?limit-lip:lip-limit)>1,'bedded into the rim');
    for(let u=Math.floor(start/12);u<Math.ceil(end/12);u++){
      const x=side?a.wall-(a.edge==='e'?1:0):u,y=side?u:a.wall-(a.edge==='s'?1:0);
      assert.equal(G.zoneGrid[G.idx(x,y)],id,'roof cannot span a void');
      const next=G.idx(x+(side?(a.edge==='e'?1:-1):0),y+(side?0:a.edge==='s'?1:-1));
      assert.ok(G.zoneGrid[next]==null,'no doors under a fitting');
    }
  }
}
{
  const st=WM.create(),id=st.spawnRoomId(),get=()=>Art.layout(st.projectGeometry()).profiles.get(id);
  for(const [interior,type] of Object.entries({helm:'sensor',fabrication:'exchanger',lounge:'windows',plain:'armor',biology:'conduit'})){
    assert.ok(st.setFinish(id,{interior}).ok);
    for(const [tier,width] of [19,37,114].entries()){
      assert.ok(st.resizeRoom(id,{x1:0,y1:0,x2:width-1,y2:10}).ok);
      const a=get();
      assert.deepEqual([a.type,a.tier,a.edge],[type,tier,'n']);
      assert.ok(a.w<width*12&&a.h<=67);
      if(type==='armor')assert.ok(width*12-a.w<=12,'reinforced ends stay on real corners');
      assert.deepEqual(Art.layout(WM.deserialize(st.serialize()).projectGeometry()).profiles.get(id),a);
    }
  }
  for(const [mat,type] of [['viewport','windows'],['radiator','exchanger'],['pipework','conduit']]){
    assert.ok(st.setWalls(id,{mat}).ok);
    assert.equal(get().type,type);
  }
  assert.ok(st.setWalls(id,{mat:'bulkhead'}).ok);
  assert.ok(st.setHull(id,{mat:'truss'}).ok);
  assert.equal(get().type,'armor');
  assert.ok(st.setHull(id,{mat:'timber'}).ok);assert.equal(get(),undefined);
  assert.ok(st.setHull(id,{mat:'station'}).ok);
  const sky={getBackdrop:()=>sky.value,value:'galaxy'};
  const script=require('node:fs').readFileSync(require.resolve('../frontend/app/hullfittings.js'),'utf8');
  const view=require('node:vm').runInNewContext(script+';HullFittings',{RoomFinish:Finish,SpaceBG:sky});
  const G=st.projectGeometry(),before=st.serialize();
  for(const [name,n] of [['galaxy',1],['forest',0],['city',0],['ocean',0],['void',1]]){
    sky.value=name;assert.equal(view.layout(G).profiles.size,n);
  }
  assert.deepEqual(st.serialize(),before);
  assert.ok(st.setFinish(id,{mode:'bare'}).ok);assert.equal(get(),undefined);
  assert.ok(st.setFinish(id,{mode:'auto'}).ok);assert.equal(get().type,'conduit');
}
{
  const code=require('node:fs').readFileSync(require.resolve('../frontend/app/hullfittings.js'),'utf8');
  let loads=0,draws=0;
  const view=require('node:vm').runInNewContext(code+';HullFittings',{RoomFinish:Finish,
    Image:class {constructor(){loads++;this.naturalWidth=1}}
  });
  const ctx={save(){},restore(){},drawImage(){draws++}};
  const st=WM.create(),id=st.spawnRoomId();
  assert.ok(st.resizeRoom(id,{x1:0,y1:0,x2:113,y2:11}).ok);
  const g=st.projectGeometry();
  view.draw(ctx,g,1,3000,0,1920,1080);
  assert.equal(loads,0,'offscreen art stays unloaded');
  for(let i=0;i<20;i++)view.draw(ctx,g,1,0,80,1920,1080);
  assert.equal(loads,1,'one shared sheet, no per-frame image allocation');
  assert.equal(draws,20,'one blit for a long visible roof');
  assert.ok(st.setFinish(id,{mode:'bare'}).ok);
  view.draw(ctx,st.projectGeometry(),1,0,80,1920,1080);assert.equal(draws,20);
}
for(const gap of [11,12,13]){
  const st=WM.create(),id=st.spawnRoomId();
  assert.ok(st.resizeRoom(id,{x1:0,y1:0,x2:155,y2:10}).ok);
  assert.ok(st.addRoom({kind:'lab',rect:{x1:0,y1:-gap-10,x2:155,y2:-gap-1}}).ok);
  const G=st.projectGeometry(),plan=Art.layout(G),a=plan.profiles.get(id);
  assert.equal(a.edge,'n');
  assert.ok(a.y>=(0-gap-G.origin.ty)*12+47+3-1e-6,'neighbouring skirt keeps its clearance');
  checkProfiles(G,plan);
}
{
  const st=WM.create(),id=st.spawnRoomId();
  assert.ok(st.resizeRoom(id,{x1:0,y1:0,x2:79,y2:9}).ok);
  const initial=Art.layout(st.projectGeometry()).profiles.get(id);
  assert.ok(st.placeHallway({rect:{x1:29,x2:32,y1:-5,y2:-1}}).ok);
  const G=st.projectGeometry(),plan=Art.layout(G);
  checkProfiles(G,plan);
  assert.ok(plan.profiles.get(id).x>(33-G.origin.tx)*12,'longer shoulder beside a hallway');
  st.undo();assert.deepEqual(Art.layout(st.projectGeometry()).profiles.get(id),initial);
}
{
  // The builder can replace or remove the automatic casing without losing an outside mount.
  const st=WM.create(),id=st.spawnRoomId();
  assert.ok(st.resizeRoom(id,{x1:0,y1:0,x2:113,y2:11}).ok);
  const socket=Art.layout(st.projectGeometry()).rooms.get(id).find(s=>s.edge==='n');
  assert.ok(st.setFinish(id,{...socket,part:'dish'}).ok);
  const G=st.projectGeometry({},true),a=Art.layout(G).profiles.get(id);
  const code=require('node:fs').readFileSync(require.resolve('../frontend/app/hullpalette.js'),'utf8');
  const palette=require('node:vm').runInNewContext(code+';HullPalette',{HullFittings:Art,RoomFinish:Finish});
  palette.open('hull');
  const w={tx:Math.floor((a.x+a.w*.75)/12)+G.origin.tx,ty:Math.floor((a.y+a.h*.65)/12)+G.origin.ty};
  const target=palette.hit(G,w);
  assert.equal(target.id,id);assert.ok(target.px>a.x/12+a.w/24);
  assert.ok(palette.apply(st,G,id,w).ok);
  const edited=Art.layout(G);
  assert.ok(!edited.profiles.has(id));
  assert.deepEqual(edited.paint.map(b=>b.row),[Finish.parts.dish[2],Finish.parts.relay[2]]);
  st.undo();
  assert.ok(st.setFinish(id,{...target,part:'empty'}).ok);
  assert.equal(Art.layout(st.projectGeometry()).profiles.size,0);
  st.undo();assert.deepEqual(Art.layout(st.projectGeometry()).profiles.get(id),a);
}
{
  for(let length=3;length<=240;length++)for(const vertical of [false,true]){
    const st=WM.create(),id=st.spawnRoomId();
    assert.ok(st.resizeRoom(id,{x1:0,y1:0,x2:vertical?10:length-1,y2:vertical?length-1:10}).ok);
    const G=st.projectGeometry({},true),plan=Art.layout(G);
    assert.equal(Art.layout(G),plan);
    checkClearance(plan.all);checkProfiles(G,plan);
    assert.equal(plan.profiles.size,length>(vertical?14:18)?1:0);
    for(const edge of vertical?['w','e']:['n','s']){
      const row=plan.rooms.get(id).filter(s=>s.edge===edge);
      const parts=row.filter(s=>s.art).map(s=>s.part);
      const limit=vertical?14:18;
      assert.equal(row.length,Math.ceil(length/limit),'all sockets stay available');
      assert.equal(parts.length,length>=6&&length<=limit?1:0,'automatic gear on '+edge+' at '+length);
      if(length>limit)assert.ok(plan.all.every(s=>!s.art&&s.part==='empty'),'short ends stay clear too');
    }
  }
}
// Check long concave walls, an enclosed courtyard and a staircase.
for(const boxes of [
  [[0,42,85,54],[0,0,17,41],[66,0,85,41]],
  [[0,0,79,9],[0,10,9,49],[70,10,79,49],[0,50,79,59]],
  [[0,0,29,9],[0,10,51,19],[0,20,78,29],[0,30,116,39]],
  [[40,0,54,24],[0,25,99,39],[40,40,54,87]]
]){
  const st=WM.create(),rects=boxes.map(([x1,y1,x2,y2])=>({x1:x1+30,y1,x2:x2+30,y2}));
  assert.ok(st.addRoom({kind:'factory',rects}).ok);
  const G=st.projectGeometry(),plan=Art.layout(G);
  checkClearance(plan.all);checkProfiles(G,plan);
  assert.equal(plan.profiles.size,1);
  const row=plan.rooms.get(st.roomAt(rects[0].x1,0));
  assert.ok(row.length&&row.every(s=>!s.art),'no compact equipment on irregular large rooms');
  assert.ok(plan.rooms.get(st.spawnRoomId()).some(s=>s.art),'neighbouring small room keeps its equipment');
  const socket=row.find(s=>s.edge==='n');
  assert.ok(st.setFinish(socket.id,{...socket,part:'dish'}).ok);
  const after=Art.layout(st.projectGeometry());
  checkClearance(after.all);checkProfiles(st.projectGeometry(),after);
  assert.equal(after.rooms.get(socket.id).filter(s=>s.art).length,1);
}
{
  const st=WM.create(),id=st.spawnRoomId();
  assert.ok(st.resizeRoom(id,{x1:0,y1:0,x2:239,y2:239}).ok);
  const G=st.projectGeometry({},true),initial=Art.layout(G).rooms.get(id);
  checkClearance(initial);
  assert.equal(initial.length,64);
  const free=initial.find(s=>s.edge==='n'&&!s.art);
  assert.ok(initial.every(s=>!s.art));
  const other=initial.find(s=>s.edge==='n'&&s!==free);
  const code=require('node:fs').readFileSync(require.resolve('../frontend/app/hullpalette.js'),'utf8');
  const palette=require('node:vm').runInNewContext(code+';HullPalette',{HullFittings:Art,RoomFinish:Finish});
  palette.open('hull');
  const point=(x,y)=>({tx:Math.floor(x/12)+G.origin.tx,ty:Math.floor(y/12)+G.origin.ty});
  const wall=point(free.px*12,free.py*12-6);
  assert.equal(palette.hit(G,wall),free,'select an empty roof mount');
  assert.ok(palette.apply(st,G,id,wall).ok,'install on a clear roof');
  const read=s=>Art.layout(s.projectGeometry({},true)).rooms.get(s.spawnRoomId());
  const edited=read(st);
  const i=initial.indexOf(free);
  assert.equal(edited[i].part,'relay');
  const a=edited[i].art;
  assert.equal(palette.hit(st.projectGeometry({},true),point(a.x+a.w/2,a.y+a.h/2))?.part,'relay','select the installed relay');
  assert.deepEqual(edited.filter((_,j)=>j!==i),initial.filter((_,j)=>j!==i),'a manual change is local');
  assert.ok(st.setFinish(id,{edge:other.edge,x:other.x,y:other.y,part:'dish',flip:true}).ok);
  const custom=read(st),rack=custom[initial.indexOf(other)];
  assert.deepEqual(rack.art,Art.shape(rack,'dish',true),'manual mounts keep full scale and flip');
  assert.deepEqual(read(WM.deserialize(st.serialize())),custom,'large layout survives reload');
  st.undo();assert.deepEqual(read(st),edited);
  st.undo();assert.deepEqual(read(st),initial);
}
const shape=WM.create();
assert.ok(shape.addRoom({kind:'factory',rects:[{x1:32,y1:0,x2:58,y2:6},{x1:32,y1:7,x2:39,y2:24}]}).ok);
const lId=shape.roomAt(32,0),choices=Art.layout(shape.projectGeometry()).rooms.get(lId);
assert.ok(choices.length&&choices.every(s=>!s.art));
for(const s of choices)assert.ok(shape.setFinish(lId,{...s,part:s.edge==='n'?'hoist':s.edge==='s'?'tanks':'pipe'}).ok);
const g=shape.projectGeometry(),plan=Art.layout(g);
assert.equal(Art.layout(g),plan);
const art=plan.all.map(s=>s.art);
for (let i=0;i<art.length;i++)for (const b of art.slice(i+1)){
  const a=art[i];
  assert.ok(a.x>=b.x+b.w||b.x>=a.x+a.w||a.y>=b.y+b.h||b.y>=a.y+a.h);
}
// The furnished module and the clean, shareable starter go through the same planner
// and model used in Build mode. Start once away from the main room, once beside it.
const M=WM;
const Sprites=require('../frontend/app/propsprites.js');
const SB=require('../frontend/app/stationbuilder.js');
const env={WorldModel:WM,Pipeline:require('../frontend/app/pipeline.js'),WorkflowLine:require('../frontend/app/workflowline.js'),
  RoomStyles:require('../frontend/app/roomstyles.js'),PropSprites:Sprites,StationDesign:require('../frontend/app/stationdesign.js'),
  StationTemplates:require('../frontend/app/stationtemplates.js'),EquipmentHelp:require('../frontend/app/equipmenthelp.js')};
WM.setPropRules(t=>{
  const s=Sprites.spec(t);
  return s?{mount:s.mount||null,stack:!!s.stack,surface:!!s.surface,flat:!!s.flat}:null;
});
const {presets}=require('../frontend/app/roomfinish.js');
{
  // A desk behind a centred chart can be trapped between the table and hull
  // even when its side is reachable. Test from the actual entrance.
  const s=WM.create(),name='HAB-466';
  assert.ok(s.addRoom({name,kind:'hab',rect:{x1:6,y1:16,x2:11,y2:21}}).ok);
  assert.ok(s.placeHallway({rect:{x1:8,y1:11,x2:9,y2:15}}).ok);
  const config={...env,crew:[],heroId:null,furnishProfile:'helm'};
  const edit=SB.planEdit(s.serialize(),{refurnish:{room:name,style:presets.helm[0]}},config);
  assert.ok(edit.ok && SB.apply(s,edit.plan,config).ok);
  const g=s.projectGeometry(),{tx,ty}=g.origin;
  const desk=s.props().find(p=>p.t==='df_desk');
  assert.ok(desk && s.props().some(p=>p.t==='holo_table'),'compact helm fits its chart and control desk');
  assert.ok([8,9].every(x=>[0,1].some(i=>g.path(x-tx,15-ty,desk.x+i-tx,desk.y+desk.h-ty))),'both entry tiles reach the front of the desk');
}
const samples = {
  home:['meeting','starmap_table'],helm:['comms','holo_table'], medical:['lab','diag_scanner'],
  fabrication:['workshop','weld_robot'], biology:['lab','vat'], hydroponics:['garden','hydro_bed'],
  galley:['cafe','range_island'], lounge:['lounge','couch'], quarters:['quarters','crew_cot']
};
for (const [profile,[style,signature]] of Object.entries(samples)) for (const connected of [false,true]) {
  const s=M.create();
  const x=connected?s.rooms()[0].rects[0].x2+1:27;
  const rect={x1:x,y1:0,x2:x+(connected?17:22),y2:connected?10:16};
  const added=s.addRoom({name:'HAB-466',kind:'hab',rect}); if(!added.ok)throw Error(JSON.stringify(added));
  const room=s.roomAt(x,0), config={...env,crew:[],heroId:null,furnishProfile:profile};
  const plan=SB.planEdit(s.serialize(),{refurnish:{room:'HAB-466',style:presets[profile]?.[0]||style}},config);
  assert.ok(plan.ok,profile+' '+plan.error);
  const applied=SB.apply(s,plan.plan,config);
  const placed=s.props().filter(p=>s.roomAt(p.x,p.y)===room);
  assert.ok(applied.ok);
  assert.ok(placed.some(p=>p.t===signature),profile+' includes '+signature);
  assert.equal(s.projectGeometry().interiorOf(room),profile);
  assert.equal(s.roomById(room).name,'HAB-466');
  assert.notEqual(s.spawnRoomId(),room);
  s.undo();
  assert.equal(s.props().length,0);
  assert.equal(s.projectGeometry().interiorOf(room),'auto');
}
const file=require('node:fs').readFileSync(require.resolve('../frontend/assets/meridian-works.starnet-build.json'),'utf8');
const starter=B.readBuild(file,WM,500);
assert.ok(starter.ok);
assert.equal(starter.stats.rooms,9);
assert.equal(starter.stats.props,446);
const destination=WM.create();
assert.ok(destination.replaceLayout(starter.doc).ok);
assert.equal(new Set(destination.rooms().map(r=>r.finish?.interior).filter(Boolean)).size,9);
assert.ok(destination.props().every(p=>Sprites.spec(p.t)));
{
  const styles=require('../frontend/assets/station-styles.json');
  assert.equal(new Set(styles.map(s=>s.id)).size,6);
  for(const {id,build} of styles){
    const result=B.readBuild(JSON.stringify(build),WM,400);
    assert.ok(result.ok,id);
    assert.equal(result.stats.props,build.station.props.length);
    assert.ok(result.doc.props.every(p=>Sprites.spec(p.t)));
    const station=WM.create();
    assert.ok(station.replaceLayout(result.doc).ok,id);
    const geo=station.projectGeometry();
    // Walk every shared entrance on the imported layout, after ID remapping.
    const doors=new Map();
    for(const [x,y,u,v] of geo.doorDefs) {
      const pair=[geo.zoneGrid[geo.idx(x,y)],geo.zoneGrid[geo.idx(u,v)]].sort().join('/');
      doors.set(pair,doors.get(pair)||geo.walkable(x,y)&&geo.walkable(u,v));
    }
    for(const [pair,pass] of doors)assert.ok(pass,id+' furniture blocks all entrances between '+pair);
    const plan=Finish.slots(geo,id!=='orion'&&id!=='lunar-survey');
    const equipped=[...plan.rooms.values()].filter(row=>row.some(s=>s.part!=='empty'));
    assert.equal(equipped.length,['orion','lunar-survey','the-annex'].includes(id)?1:0,id);
    assert.ok(station.undo());
    assert.equal(station.props().length,0);
  }
}
// A docked rib has two closed clamps, even when flipped. Inspect the actual
// painted alpha just outside the wall so reversed columns and open pipe ends
// cannot pass by reporting the correct bounding box.
function images(){
  const {loadImage}=require('@napi-rs/canvas');
  return Promise.all(Art.sheets.map(name=>loadImage(require.resolve('../frontend/assets/meridian-'+name+'.webp'))));
}
async function verifyMounts(){
  const {createCanvas}=require('@napi-rs/canvas');
  const sheets=await images();
  const cv=createCanvas(120,144),c=cv.getContext('2d');
  for(const edge of ['w','e'])for(const key of Object.keys(Finish.parts).filter(k=>Finish.canMount(k,edge)))for(const flip of [false,true]){
    c.clearRect(0,0,120,144);
    const a=Art.shape({edge,px:5,py:6,span:11},key,flip);
    Art.blit(c,a,sheets[a.atlas]);
    const data=c.getImageData(0,0,120,144).data;
    const ink=(x,y)=>data[4*(x+y*120)+3]>128;
    const wall=edge==='w'?52:67,sign=edge==='w'?-1:1;
    for(const end of [0,1]){
      let contact=0;
      for(let i=0;i<Math.ceil(a.h*.12);i++){
        const y=end?Math.floor(a.y+a.h)-1-i:Math.ceil(a.y)+i;
        if(ink(wall,y)&&ink(wall+sign*3,y))contact++;
      }
      assert.ok(contact>=4,key+' '+edge+' flip '+flip+' missing clamp '+end);
    }
    assert.ok(Math.abs(a.w/a.h-a.sw/a.sh)<.001,'no distortion for '+key);
  }
}
{
  const station=WM.create(),home=station.rooms()[0],room=home.rects[0];
  const sides=()=>Art.layout(station.projectGeometry()).rooms.get(home.id).filter(s=>s.edge==='e'||s.edge==='w').map(s=>s.part);
  const original=sides();
  assert.ok(station.addRoom({kind:'lab',rect:{...room,y1:room.y1-8,y2:room.y1-1}}).ok);
  assert.deepEqual(sides(),original,'joining a room above preserves both side devices');
  const small={x1:36,y1:5,x2:40,y2:9};
  assert.ok(station.addRoom({kind:'lab',rect:small}).ok);
  const tiny=station.roomAt(37,7),mounts=()=>Art.layout(station.projectGeometry()).rooms.get(tiny);
  assert.ok(mounts().length===4&&mounts().every(m=>!m.art),'tight edges default to bare');
  for(const s of mounts()){
    const part=({n:'dish',s:'tanks',w:'hatch',e:'pipe'})[s.edge];
    assert.ok(station.setFinish(tiny,{edge:s.edge,x:s.x,y:s.y,part}).ok);
  }
  assert.ok(mounts().every(s=>s.art&&s.art.w<=60&&s.art.h<=60),'small manual fittings still fit');
  assert.equal(mounts().find(s=>s.edge==='n').art.sw,672,'complete rack, including both ends');
}
{
  const station=WM.create();
  const room=station.rooms()[0],box=room.rects[0];
  const x=box.x2+1,y=box.y1+4;
  assert.ok(station.placeHallway({rect:{x1:x,x2:x+6,y1:y,y2:y+1}}).ok);
  const G=station.projectGeometry();
  const east=Art.layout(G).rooms.get(room.id).filter(s=>s.edge==='e');
  assert.ok(east.length,'short uncovered ends still have a socket');
  for(const s of east){
    const a=Art.shape(s,'hatch',false);
    const top=(y-G.origin.ty)*12-36,bottom=(y+2-G.origin.ty)*12+47;
    assert.ok(a.y+a.h<=top||a.y>=bottom,'the hallway wall and skirt stay clear');
  }
}
// A Build edit can change a far doorway edge while reusing nearby canvas tiles.
// Compare both painted pixels and the surfaces that can hide passing agents.
function verifyDoorEdits(Bake){
  const frames=b=>b.doorRecords.filter(r=>!r.wall).map(({x,y,w,h})=>[x,y,w,h]);
  const pixels=b=>Buffer.from(b.baseCv.getContext('2d').getImageData(76,46,64,68).data);
  function track(s){
    let cache=Bake.bake(s.projectGeometry()),patch;
    s.onChange(p=>{patch=p;});
    return (expected,label)=>{
      const g=s.projectGeometry(),next=Bake.bakeIncremental(g,cache,patch.dirtyRects);
      const stitched=Bake.stitchWhole(g,next),cold=Bake.bake(g);
      assert.ok(stitched,label+' stitches');
      assert.equal(frames(cold).length,expected,label+' fresh frame count');
      assert.deepEqual(frames(stitched),frames(cold),label+' masks');
      assert.ok(pixels(stitched).equals(pixels(cold)),label+' first jamb pixels');
      cache=next;
      return next.stats;
    };
  }
  const single=WM.create();
  assert.ok(single.placeHallway({rect:{x1:7,x2:7,y1:-6,y2:-1}}).ok);
  const g=single.projectGeometry(),mask=Bake.bake(g).doorRecords.find(r=>!r.wall);
  const x0=(7-g.origin.tx)*g.TILE, x1=x0+g.TILE;
  assert.ok(mask && mask.rects.every(([x,y,w])=>x+w<=x0+1.5 || x>=x1-1.5),'one tile leaves a nine pixel walking lane');
  const s=WM.create(),hall=s.placeHallway({rect:{x1:6,x2:9,y1:-4,y2:-1}});
  assert.ok(hall.ok);
  assert.ok(s.addRoom({kind:'hab',rect:{x1:95,x2:104,y1:0,y2:6}}).ok);
  const resize=track(s);
  assert.ok(s.resizeRoom(hall.id,{x1:6,x2:10,y1:-4,y2:-1}).ok);
  assert.ok(resize(1,'widen hallway').reusedChunks>0,'distant floor stays cached');

  // Change only the far end of a 48-tile doorway. At half the wall width
  // it becomes open floor, including the end several chunks from the edit.
  const long=WM.create();
  assert.ok(long.resizeRoom(long.spawnRoomId(),{x1:0,x2:99,y1:0,y2:10}).ok);
  assert.ok(long.placeHallway({rect:{x1:6,x2:53,y1:-4,y2:-1}}).ok);
  const check=track(long);
  assert.ok(long.placeHallway({rect:{x1:54,x2:55,y1:-4,y2:-1}}).ok);
  check(0,'extend a shared opening');
  long.undo();
  check(1,'undo the extension');
}
// Measure the opaque artwork against the real station silhouette. Counting
// sockets alone misses equipment buried behind a small room's wall or skirt.
async function verifyHullContact(){
  const {createCanvas}=require('@napi-rs/canvas');
  const sheets=await images();
  const cv=createCanvas(240,152),ctx=cv.getContext('2d');
  const previous={document:global.document,U:global.U};
  try{
    global.document={createElement:()=>createCanvas(1,1)};
    global.U={hash:()=>17,shade:c=>c};
    const Bake=require('../frontend/app/stationbake.js');
    verifyDoorEdits(Bake);
    for(const n of [3,6,11,18,19,37,53,91]){
      const station=WM.create(),id=station.spawnRoomId();
      assert.ok(station.resizeRoom(id,{x1:0,y1:0,x2:n-1,y2:n-1}).ok);
      const G=station.projectGeometry(),hull=Bake.bake(G).baseCv;
      const mask=hull.getContext('2d').getImageData(0,0,hull.width,hull.height).data;
      const solid=(x,y)=>x>=0&&x<hull.width&&y>=0&&y<hull.height&&mask[(y*hull.width+x)*4+3]>128;
      // Compare actual atlas ink to the painted hull. A correct bounding
      // box alone can hide a transparent gap under a rail or a window.
      if(n>=19)for(const interior of ['helm','fabrication','lounge','plain','biology']){
        assert.ok(station.setFinish(id,{interior}).ok);
        const a=Art.layout(station.projectGeometry()).profiles.get(id);
        const x0=Math.floor(a.x),y0=Math.floor(a.y);
        const w=Math.ceil(a.w)+2,h=Math.ceil(a.h)+2;
        const layer=createCanvas(w,h).getContext('2d');
        layer.translate(-x0,-y0);Art.blit(layer,a,sheets[a.atlas]);
        const ink=layer.getImageData(0,0,w,h).data;
        let visible=0,touch=0,total=0;
        for(let x=0;x<w;x++)for(let y=0;y<h;y++){
          if(ink[(y*w+x)*4+3]<=128)continue;
          total++;
          if(solid(x+x0,y+y0))continue;
          visible++;
          if(solid(x+x0,y+y0+1))touch++;
        }
        assert.ok(visible>total*.65,n+' '+interior+' hidden');
        assert.ok(touch>w*.75,n+' '+interior+' missing contact, '+touch+' of '+w);
      }
      const tested=new Set();
      for(const s of Art.layout(G).all)for(const key of Object.keys(Finish.parts)){
        if(!Finish.canMount(key,s.edge))continue;
        // Include the actual automatic choice when the room is compact.
        const views=s.art&&s.part===key?[false,true,'auto']:[false,true];
        for(const flip of views){
          const a=flip==='auto'?s.art:Art.shape(s,key,flip),x0=Math.floor(a.x),y0=Math.floor(a.y);
          const w=Math.ceil(a.w)+1,h=Math.ceil(a.h)+1;
          ctx.clearRect(0,0,w,h);
          ctx.save();ctx.translate(-x0,-y0);Art.blit(ctx,a,sheets[a.atlas],0,true);ctx.restore();
          const ink=ctx.getImageData(0,0,w,h).data;
          let total=0,visible=0,touch=0;
          for(let y=0;y<h;y++)for(let x=0;x<w;x++){
            if(ink[4*(y*w+x)+3]<=128)continue;
            total++;
            const X=x+x0,Y=y+y0;
            if(solid(X,Y))continue;
            visible++;
            if(solid(X-1,Y)||solid(X+1,Y)||solid(X,Y-1)||solid(X,Y+1))touch++;
          }
          const label=[n,s.edge,key,flip].join(' ');
          assert.ok(visible>total/2,label+' hidden behind hull');
          assert.ok(touch>=2,label+' detached from hull');
          tested.add(key);
        }
      }
      assert.equal(tested.size,Object.keys(Finish.parts).length);
    }
    // Check the painted surface on a newly drawn
    // 18x25 HAB, including both east brackets and the first exposed lamp.
    const copy=WM.create();
    assert.ok(copy.addRoom({kind:'hab',rect:{x1:24,y1:0,x2:41,y2:24}}).ok);
    const room=copy.roomAt(24,0),sockets=Art.layout(copy.projectGeometry()).rooms.get(room).filter(s=>s.edge==='e');
    assert.deepEqual(sockets.map(s=>s.part),['empty','empty']);
    for(const [i,s] of sockets.entries())assert.ok(copy.setFinish(room,{...s,part:['hatch','pipe'][i]}).ok);
    const base=copy.projectGeometry(),edge=Art.layout(base).rooms.get(room).filter(s=>s.edge==='e');
    assert.deepEqual(edge.map(s=>s.part),['hatch','pipe']);
    assert.equal(edge[0].art.sx,84);
    for(const s of edge)assert.ok(s.art.sy+s.art.sh<=417,'no pipe tails below the saddle');
    const fixture=(G)=>{
      const cv=Bake.bake(G).baseCv,z=G.zones[room];
      const data=cv.getContext('2d').getImageData((31-G.origin.tx)*12-8,(z.y2+1)*12+20,16,7).data;
      let amber=0;
      for(let i=0;i<data.length;i+=4)if(data[i]>155&&data[i+1]>88&&data[i+2]<145)amber++;
      return amber;
    };
    assert.ok(fixture(base)>=4,'exposed plate carries a warm running light');
    assert.ok(copy.setHull(room,{mat:'stone'}).ok);
    assert.equal(fixture(copy.projectGeometry()),0,'building materials omit the lamp');
    copy.undo();
    assert.ok(copy.placeHallway({rect:{x1:29,x2:32,y1:25,y2:32}}).ok);
    assert.equal(fixture(copy.projectGeometry()),0,'hallway connection removes the lamp');
    copy.undo();
    assert.ok(fixture(copy.projectGeometry())>=4,'undo re-exposes the complete lamp');
    for(const flip of [false,true]){
      const rack=Art.shape({edge:'n',span:18,px:9,py:10},'relay',flip);
      const at=t=>{
        ctx.clearRect(0,0,cv.width,cv.height);
        Art.blit(ctx,rack,sheets[0],t,false);
        return ctx.getImageData(0,0,cv.width,cv.height).data;
      };
      const painted=at(0);
      assert.ok(painted.some(Boolean),'roof artwork drawn');
      assert.deepEqual(at(540),painted,'no timed flash over the painted lens');
    }
  }finally{Object.assign(global,previous)}
}
{
  const station=WM.create();
  for(const gap of [11,12]){
    const y=11+gap;
    assert.ok(station.addRoom({kind:'factory',rect:{x1:0,x2:17,y1:y,y2:y+8}}).ok);
    const G=station.projectGeometry(),rack=Art.layout(G).rooms.get(station.roomAt(1,y)).find(s=>s.edge==='n');
    assert.ok(rack.art.y>=(11-G.origin.ty)*12+47,'crane clears the next room');
    station.undo();
  }
}
for(const edge of ['n','s']){
  const station=WM.create(),y=edge==='n'?16:0,arm=edge==='n'?0:9;
  assert.ok(station.addRoom({kind:'bridge',rects:[
    {x1:30,x2:51,y1:y,y2:y+8},{x1:30,x2:37,y1:arm,y2:arm+15},{x1:44,x2:51,y1:arm,y2:arm+15}
  ]}).ok);
  const room=station.roomAt(31,y);
  const findReturn=()=>Art.layout(station.projectGeometry()).rooms.get(room).find(s=>s.edge===edge&&s.span===6);
  const socket=findReturn();
  assert.ok(socket&&!socket.art);
  assert.ok(station.setFinish(room,{...socket,part:edge==='n'?'mast':'tanks'}).ok);
  const G=station.projectGeometry(),s=findReturn();
  assert.ok(s.art.x>=(38-G.origin.tx)*12+7&&s.art.x+s.art.w<=(44-G.origin.tx)*12-7,'both return walls clear');
}
{
  const station=WM.create(),id=station.spawnRoomId();
  assert.ok(station.resizeRoom(id,{x1:0,y1:0,x2:2,y2:2}).ok);
  const s=Art.layout(station.projectGeometry()).all.find(s=>s.edge==='s');
  assert.ok(station.setFinish(id,{edge:s.edge,x:s.x,y:s.y,part:'thrust'}).ok);
  const G=station.projectGeometry();
  const code=require('node:fs').readFileSync(require.resolve('../frontend/app/hullpalette.js'),'utf8');
  const palette=require('node:vm').runInNewContext(code+';HullPalette',{HullFittings:Art,RoomFinish:Finish});
  palette.open('hull');
  assert.equal(palette.hit(G,{tx:1,ty:6})?.part,'thrust','tap on the first visible row of a small thruster');
  // A second click may arrive before Build produces its next projection.
  assert.ok(palette.apply(station,G,id,{tx:1,ty:0}).ok);
  const top=Art.layout(G).rooms.get(id).find(s=>s.edge==='n');
  assert.equal(top.part,'relay','the next tool sees the newly placed rack on the same projection');
}
verifyMounts().then(verifyHullContact).then(()=>console.log('room-finish.test: OK')).catch(e=>{console.error(e);process.exitCode=1});
