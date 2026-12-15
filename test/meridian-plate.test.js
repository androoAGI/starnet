'use strict';
/* Contract for the shared Build and World interior painter. Coordinates, clipping,
   caching and style selection can be proved without a display. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const queue = [], masks = [], fills = [], detail = [];
const paths=[],wallDraws=[];
class Path {
  constructor() { this.rects=[]; }
  rect(...bounds) { this.rects.push(bounds); }
}
let allocations=0;
function canvas() {
  allocations++;
  const stack=[];
  const gradient=()=>({addColorStop(){}});
  const ctx=new Proxy({
    globalAlpha:1, createLinearGradient:gradient, createRadialGradient:gradient,
    lineTo(...p){ assert.ok(p.every(Number.isFinite)); paths.push(p); },
    save(){ stack.push(this.globalAlpha); },
    restore(){ assert.ok(stack.length); this.globalAlpha=stack.pop(); },
    drawImage(source){ fills.push(this.globalAlpha); if(source.width===864&&source.height===132)wallDraws.push(source); },
    clip(path){ if(path)masks.push(path); },
    isContextLost(){return false;}
  },{get:(obj,key)=>key in obj ? obj[key] : ()=>{}});
  return {getContext:()=>ctx,addEventListener(){}};
}
const scope = {
  RoomFinish:require('../frontend/app/roomfinish.js'),
  module:{exports:{}}, document:{createElement:canvas}, Path2D:Path, performance, console,
  IndustrialTextures:{enabled:()=>true}, setTimeout(fn){queue.push(fn);return queue.length;},
  clearTimeout(){}, StationBake:{WALL:{up:30},paintDeckDetail(g,geo,r){detail.push(r);return true;}}
};
vm.runInNewContext(fs.readFileSync(require.resolve('../frontend/app/meridian-plate.js'),'utf8'),scope);
const plate=scope.module.exports;
function station(style,kind='hab',props=[]){
  const id='user-room-522', zones={[id]:{x1:3,x2:15,y1:4,y2:12}};
  const zonesAt=Array(22*18).fill(null);
  const allRects=[{z:id,x1:3,x2:9,y1:4,y2:12},{z:id,x1:10,x2:15,y1:8,y2:12}];
  for(const r of allRects)for(let y=r.y1;y<=r.y2;y++)for(let x=r.x1;x<=r.x2;x++)zonesAt[y*22+x]=id;
  zonesAt[13*22+7]='hall';
  return {TILE:12,COLS:22,ROWS:18,W:264,H:216,zones,ROOM_IDS:[id],allRects,props,
    zoneGrid:zonesAt,doorDefs:[[7,12,7,13]],isCorridor:v=>v==='hall',
    nameOf(){throw Error('presentation must be independent of room name');},
    interiorOf:()=>style,kindOf:()=>kind};
}
const g=canvas().getContext('2d'),view={x:0,y:0,w:270,h:230};
const camera={panX:0,panY:0,width:790,height:650,scale:3};
const desk={t:'desk',x:4,y:6,w:2,h:1};
const inventory=[{t:'diag_scanner',x:7,y:7},{t:'industrial_partition',x:5,y:6,w:3},
 {id:'seat',t:'industrial_bench',x:6,y:9,w:2},{t:'mug',x:8,y:9},
 {id:'post',t:'inspect_bench',x:5,y:7,w:2},desk];
const focus=plate.createFocus();
const plain=station('plain','factory',inventory);
plate.floor(g,plain,view);
focus.reset(plain,{baseCv:{}});
assert.equal(fills.length,0);
assert.equal(plate.panelRole(plain,desk),'');
assert.ok(!plate.pool(inventory[4])&&!plate.rest(inventory[2]));
const auto=station('auto','factory',inventory);
plate.floor(g,auto,view);
assert.equal(plate.panelRole(auto,desk),'medical');
assert.ok(fills.length>0&&fills.every(a=>a>0&&a<.6),'automatic tint leaves the chosen material visible');
assert.equal(plate.panelRole(station('auto','bridge'),desk),'bridge');
assert.equal(plate.panelRole(station('auto','factory'),desk),'engineering');
assert.equal(plate.panelRole(station('biology','factory',inventory),desk),'research');
assert.equal(plate.panelRole(station('lounge','factory',inventory),desk),'');
focus.reset(auto,{baseCv:{}});
assert.ok(plate.pool(inventory[4])&&plate.rest(inventory[2]));
focus.reset(station('auto','factory',[]),{baseCv:{}});
assert.ok(!plate.pool(inventory[4])&&!plate.rest(inventory[2]),'removing props clears their lights');
for(const style of ['lounge','home','quarters','fabrication','galley','medical','biology','helm','hydroponics']){
  const geo=station(style);
  masks.length=fills.length=0;
  plate.floor(g,geo,{x:600,y:600,w:1,h:1});
  assert.equal(fills.length,0);
  plate.floor(g,geo,view);
  assert.ok(fills.length&&masks.length);
  const covers=(x,y)=>masks[0].rects.some(([a,b,w,h])=>x>=a&&y>=b&&x<a+w&&y<b+h);
  assert.ok(covers(6*12+6,6*12+6)&&covers(12*12+6,10*12+6),'both arms have floor');
  assert.ok(!covers(12*12+6,6*12+6),'missing corner remains empty');
  const count=plate.stats.bakes;
  plate.floor(g,geo,view);
  assert.equal(plate.stats.bakes,count,'pan over unchanged art reuses the atlas');
  focus.reset(geo,{baseCv:{}});
  focus.draw(g,camera,()=>{});
  while(queue.length)queue.shift()();
  focus.draw(g,camera,()=>{});
  assert.equal(focus.stats().failures,0);
  assert.ok(focus.stats().visible.length);
  assert.ok(focus.stats().bytes<=2*864*528*4);
}
assert.equal(plate.stats.rooms.length,9);
assert.ok(detail.length>=9);

// Props-only projections replace the cable plan independently of the base bake.
const id='user-room-522';
const plan=geo=>plate.connections(geo).get(id)||[];
const feed=props=>plan(station('auto','hab',props));
const units=[desk,{t:'desk2',x:7,y:9,w:1,h:3,r:1,m:1}];
assert.equal(feed([]).length,0);
for(const t of ['desk','desk2','console','consoleL','pixelrig','bench','workbench','df_desk','microscope_desk',
  'nurse_desk','crt_testbench','inspect_bench','admin_desk','analyst_desk','tech_desk',
  'news_proof_desk','supervisor_desk','senior_desk','hwtest_desk']){
  assert.equal(feed([{...desk,t}])[0].to,'wall',t);
}
assert.equal(feed([{t:'chair',x:4,y:6}]).length,0);
assert.equal(feed([{...desk,mount:'wall'}]).length,0);
assert.equal(plan(plain).length,0);
{
  const cabin=(style,materials)=>Object.assign(station(style,'bridge',units),materials);
  for(const material of [{wallMatOf:()=>'wainscot'}, {hullMatOf:()=>'timber'},
    {matOf:()=>'parquet'}, {matOf:()=>'plank'}, {matOf:()=>'turf'}]){
    const room=cabin('auto',material);
    assert.equal(plan(room).length,0,'no automatic service runs on residential materials');
    assert.equal(plate.panelRole(room,desk),'','no automatic bridge overlays');
    assert.ok(plan(cabin('helm',material)).length,'explicit deck detail is preserved');
  }
  assert.ok(plan(cabin('auto',{matOf:()=>'plank',wallMatOf:()=>'pressure'})).length);
  const layout=cabin('auto',{wallMatOf:()=>'bulkhead'});
  assert.ok(plan(layout).length);
}
assert.deepEqual(Array.from(feed(units),r=>r.from),['desk','desk2']);
assert.equal(feed([desk])[0].to,'wall');
assert.equal(JSON.stringify(feed(units)),JSON.stringify(feed([...units].reverse())));
assert.notDeepEqual(feed([desk])[0].points,feed([{...desk,y:9}])[0].points);
assert.equal(feed([{...desk,x:7,y:13}]).length,0,'hallway');
for(const [from,to] of [['pilot_station','holo_table'],['desk','flight_recorder'],['duty_console_w','patch_rack'],['robot_arm','operator_terminal'],['cnc_mill','generator']]){
  const run=feed([{t:from,x:5,y:8,w:2,h:1},{t:to,x:9,y:8,w:1,h:1}]).find(r=>r.from===from);
  assert.equal(run.to,to,from);
}
const corner=station('helm','bridge',[{...desk,x:7,y:6},{t:'patch_rack',x:10,y:9}]);
corner.belts=[{x:7,y:7}];
corner.blockedTiles=new Set(['7,8']);
for(const t of ['deck_light','arc_floorlight','steamvent','floor_vent_sq','floor_hatch','decal_gear','decal_power','decal_arrow','decal_medcross','decal_wrench']){
  const cornerRun=plan({...corner,props:[...corner.props,{t,x:9,y:8,block:false}]}).find(r=>r.from==='desk');
  assert.equal(cornerRun.to,'patch_rack',t);
  for(const [x,y] of cornerRun.points){
    const i=Math.floor(x/12),j=Math.floor(y/12);
    assert.equal(corner.zoneGrid[j*22+i],id,'concave void');
    assert.ok(!['7,7','7,8','9,8'].includes(i+','+j),'avoid occupied tiles including '+t);
  }
}
const isolated=station('helm','bridge',[{t:'desk',x:7,y:11}]);
isolated.blockedTiles=new Set(['6,11','8,11','7,10']);
assert.equal(plan(isolated).length,0,'the only exit is a door');
// A screen filled with routes used to evict its own first patches on each
// draw. Exercise both sides of the editor's high-resolution threshold.
for(const [cols,rows,zoom] of [[3,3,2.5],[5,4,1.6]]){
  const f=station('auto','bridge');
  f.COLS=cols*19;f.ROWS=rows*12;f.W=f.COLS*12;f.H=f.ROWS*12;
  f.ROOM_IDS=[];f.zones={};f.allRects=[];f.doorDefs=[];f.zoneGrid=[];
  for(let y=0;y<f.ROWS;y+=12)for(let x=0;x<f.COLS;x+=19){
    const z='r'+x+','+y,r={z,x1:x,y1:y,x2:x+17,y2:y+10};
    f.zones[z]=r;f.allRects.push(r);f.ROOM_IDS.push(z);
    for(let j=y;j<y+11;j++)for(let i=x;i<x+18;i++)f.zoneGrid[j*f.COLS+i]=z;
    for(const a of [2,12])for(const b of [1,7]){
      f.props.push({x:x+a,y:y+b,t:'desk',w:3,h:1},{x:x+a+1,y:y+b+2,t:'patch_rack'});
    }
  }
  const viewport={x:0,y:0,w:f.W,h:f.H},start=paths.length,first=allocations;
  plate.floor(g,f,viewport,zoom);
  assert.ok(paths.length>start&&allocations>first);
  for(const offset of [0,42,0]){
    viewport.x=offset;
    plate.floor(g,f,viewport,zoom);
    const n=paths.length,m=allocations;
    plate.floor(g,f,viewport,zoom);
    assert.equal(paths.length,n,'steady fleet does not rebuild paths');
    assert.equal(allocations,m,'steady fleet does not allocate canvases');
  }
}
const fleet=station('helm','bridge');
fleet.COLS=360;fleet.ROWS=12;fleet.zoneGrid=[];fleet.props=[];
for(let i=0;i<30;i++){
  for(let y=1;y<10;y++)for(let x=1;x<11;x++)fleet.zoneGrid[y*360+12*i+x]='r'+i;
  fleet.props.push({x:12*i+3,y:4,t:'desk',w:3,h:1},{x:12*i+8,y:6,t:'patch_rack'});
}
assert.equal(plate.connections(fleet).size,30,'all rooms wired including the last');
wallDraws.length=0;
plate.floor(g,station('auto','bridge'),view);
assert.equal(wallDraws.length,0,'auto keeps a single wall texture');
plate.floor(g,station('helm'),view);
assert.equal(wallDraws.length,1,'explicit theme draws the native detail strip');
// Rebuild the reference bundles from individual placed props at an
// arbitrary origin, without a room name, preset id or interior theme.
const props=[
 ['server_cab_w',0,0],['transceiver_rack',1,0],['duty_console_w',0,3,3,2],
 ['server_cab_e',17,0],['transceiver_rack',16,0],['duty_console_e',15,3,3,2],
 ['desk',1,8,3],['desk',14,8,3],['equipment_case',0,6,2],['equipment_case',16,6,2],
 ['podchair',3,4],['podchair',14,4],['podchair',6,5],['podchair',10,5],['starmap_table',7,4,3,2]
].map(([t,x,y,w=1,h=1])=>({t,x:x+4,y:y+3,w,h}));
const home={...station('auto'),COLS:26,ROWS:18,props,zoneGrid:[],doorDefs:[]};
for(let y=3;y<14;y++)for(let x=4;x<22;x++)home.zoneGrid[y*26+x]=id;
const bundles=plan(home);
const catalog=require('../frontend/app/propsprites.js');
for(const t of ['desk','desk2']){
  const placed=props.map(p=>p.t==='desk'?{...p,t,...catalog.footprintAt(t,0)}:p);
  assert.equal(plan({...home,props:placed}).filter(c=>c.kind==='case').length,2,t+' both plugs fit the Build footprint');
}
{
  const endpoints=[{t:'desk',x:5,y:5,w:2,h:1},{t:'patch_rack',x:5,y:10,w:1,h:1}];
  const direct=feed(endpoints).find(r=>r.from==='desk');
  assert.equal(direct.to,'patch_rack');
  for(const t of ['filter','merger','splitter','joiner','loop','airlock','brass_floorlamp','monstera']){
    const detour=feed([...endpoints,{t,x:5,y:7,w:1,h:1,block:false}]).find(r=>r.from==='desk');
    assert.ok(detour);
    assert.notDeepEqual(detour.points,direct.points,t+' occupies the floor even when it is walkable');
  }
}
assert.deepEqual(Array.from(bundles,c=>c.kind),['rack','cabinet','chart','rack','cabinet','chartEast','case','case']);
assert.deepEqual(Array.from(bundles[2].points.flat()),[138,362,165,400,204,414,246,416,293,418,322,446,357,456,393,427,418,401]
  .map((n,i)=>i%2?36+(n-156)/4:48+(n-24)/4));
assert.equal(plan({...home,props:props.filter(p=>p.t!=='starmap_table')}).filter(c=>c.kind?.startsWith('chart')).length,0);
assert.equal(plan({...home,belts:[{x:8,y:8}]}).filter(c=>c.kind?.startsWith('chart')).length,1);
const moved=plan({...home,props:props.map(p=>p.t==='duty_console_w'?{...p,y:5}:p)});
const lead=moved.find(c=>c.kind==='chart');
assert.ok(lead,'the same loom flexes with the console');
assert.deepEqual(lead.points.at(-1),bundles[2].points.at(-1),'table plug stays fixed');
assert.equal(lead.points[0][1],bundles[2].points[0][1]-12,'the other plug moves with the console');
assert.deepEqual(moved.find(c=>c.kind==='chartEast'),bundles[5],'opposite side untouched');

const before=paths.length;
const editor=station('auto','hab',[desk]);
plate.floor(g,editor,view,2);
assert.ok(paths.length>before,'editor draws cables without a preset');
const drawn=paths.length;
plate.floor(g,editor,view,2);
assert.equal(paths.length,drawn,'no path rebuild per frame');
focus.reset(editor,{baseCv:{}});
focus.draw(g,camera,()=>{});
assert.equal(paths.length,drawn,'live camera reuses editor geometry when shared');
focus.reset(plain,{baseCv:{}});
focus.draw(g,camera,()=>{});
assert.equal(paths.length,drawn,'no stale routes on plain floors');
focus.reset(auto,{baseCv:{}});
assert.doesNotThrow(()=>plate.bench(g,inventory[4],{name:'Nova'},{occupied:true}));

console.log('interior finishes: nine styles, native walls, prop routes, geometry masks, detail bounds and lighting reset OK');
