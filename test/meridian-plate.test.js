'use strict';
/* Contract for the shared Build and World interior painter. Coordinates, clipping,
   caching and style selection can be proved without a display. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const queue = [], masks = [], fills = [], detail = [];
class Path {
  constructor() { this.rects=[]; }
  rect(...bounds) { this.rects.push(bounds); }
}
function canvas() {
  const stack=[];
  const gradient=()=>({addColorStop(){}});
  const ctx=new Proxy({
    globalAlpha:1, createLinearGradient:gradient, createRadialGradient:gradient,
    save(){ stack.push(this.globalAlpha); },
    restore(){ assert.ok(stack.length); this.globalAlpha=stack.pop(); },
    drawImage(){ fills.push(this.globalAlpha); },
    clip(path){ if(path)masks.push(path); },
    isContextLost(){return false;}
  },{get:(obj,key)=>key in obj ? obj[key] : ()=>{}});
  return {getContext:()=>ctx,addEventListener(){}};
}
const scope = {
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
console.log('interior finishes: nine styles, geometry masks, detail bounds, lighting reset and plain mode OK');
