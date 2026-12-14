'use strict';
const assert = require('node:assert/strict');
const WM = require('../frontend/app/worldmodel.js');
const Finish = require('../frontend/app/roomfinish.js');
const Art = require('../frontend/app/hullfittings.js');
const B = require('../frontend/app/buildshare.js');
const {makeStationStore} = require('../sidecar/station-store.js');
const S = WM.create();
const initial = S.serialize();
const r = S.addRoom({kind:'hab',name:'HAB-466',rect:{x1:24,y1:-3,x2:46,y2:13}});
assert.ok(r.ok);
const id = S.roomAt(25,0), slots = () => Art.layout(S.projectGeometry()).rooms.get(id);
assert.equal(slots().length,8);
assert.ok(slots().every(s=>s.art));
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
const shape=WM.create();
assert.ok(shape.addRoom({kind:'factory',rects:[{x1:32,y1:0,x2:58,y2:6},{x1:32,y1:7,x2:39,y2:24}]}).ok);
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
// A docked rib has two closed clamps, even when flipped. Inspect the actual
// painted alpha just outside the wall so reversed columns and open pipe ends
// cannot pass by reporting the correct bounding box.
async function verifyMounts(){
  const {createCanvas,loadImage}=require('@napi-rs/canvas');
  const image=await loadImage(require.resolve('../frontend/assets/meridian-shift-ribs.webp'));
  const cv=createCanvas(120,144),c=cv.getContext('2d');
  for(const edge of ['w','e'])for(const key of ['hatch','pipe','cooling'])for(const flip of [false,true]){
    c.clearRect(0,0,120,144);
    const a=Art.shape({edge,px:5,py:6,span:11},key,flip);
    Art.blit(c,a,image,0,true);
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
    const top=(y-G.origin.ty)*12-30,bottom=(y+2-G.origin.ty)*12+40;
    assert.ok(a.y+a.h<=top||a.y>=bottom,'the hallway wall and skirt stay clear');
  }
}
verifyMounts().then(()=>console.log('room-finish.test: OK')).catch(e=>{console.error(e);process.exitCode=1});
