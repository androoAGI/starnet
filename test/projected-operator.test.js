'use strict';
// Exercise the same operator, footfall and arm paths used in the live floor.
// Synthetic stations own no real prop and preview stations own no work.
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { functionSourceIn, readFrontendFile } = require('./helpers/frontend-source');
const RoomScope = require('../frontend/app/roomscope');
const Workstation = require('../frontend/app/workstation');
const Art = require('../frontend/app/workstationart');
const id='wf_'+'a'.repeat(24), orion='orion', dock=id+'_d0';
const pc=Object.freeze({id:'pc',t:'desk',agentId:orion,x:1,y:1,w:2,h:1});
const bay=Object.freeze({id:'legacy',t:'bay',agentId:orion,x:2,y:5,w:2,h:2});
const built=Object.freeze({...bay,id:dock,x:6,y:5,approach:{x:7,y:7,face:'north'}});
const draft=Object.freeze({...built,x:9,approach:{x:10,y:7,face:'north'},preview:true});
const room=()=>({props:Object.freeze([pc,bay]),homeBays:{},walkable:(x,y,b)=>!b.has(x+','+y),path:()=>[]});
const w=readFrontendFile('app/world.js');
const pieces=['placeDesk','visibleOperators','stepOperator','bayLit'].map(n=>functionSourceIn(w,n)).join('\n');
const geo=room(), operators=Workstation.operators(), body={agentId:orion,working:true,px:1,py:1};
const world={
  T:12, PropAnchor:require('../frontend/app/propanchor'),
  geo,station:{},RoomScope,operators,agent:{id:'hero'},bodyForAgent:()=>body,
  deskPropFor:()=>pc,deskSeat:()=>({tx:1,ty:2}),tileOf:()=>({x:1,y:2}),
  FloorRoutes:{owns:key=>key.startsWith('wf_'),stations:()=>[draft,built]},
  movementBlockers:(_,b)=>new Set(b),tileBlockedFor:(b,x,y)=>b.has(x+','+y),
  stepCrewToSeat:(b,s)=>{b.sitting=true;b.observed=[s.tx,s.ty,s.face];}
};
const sim=vm.runInNewContext(readFrontendFile('app/deskseats.js')+'\nlet blocked,desk,seat,deskFace,deskPropId;const beltUnion=()=>blocked;\n'+pieces+
  '\n({place:()=>{placeDesk();return blocked;},stepOperator,visibleOperators,bayLit})',world);
const reserve=sim.place();
assert.equal(reserve.size,6);
assert.ok(reserve.has('1,1') && reserve.has('6,5') && reserve.has('7,6'));
assert.ok(!reserve.has('9,5') && !reserve.has('7,7'),'preview and operator approach stay open');
assert.equal(geo.props.length,2);
const run=(runId,dockId)=>operators.begin({runId,dockId,agentId:orion,trigger:'schedule'});
function move(){
  operators.sync(body,orion); body.observed=null;
  return sim.stepOperator(body,orion,.016,1000);
}
run('first',dock);
assert.equal(move(),true);
assert.deepEqual(body.observed,[7,7,'north'],'use confirmed exact station over a replacement preview');
assert.equal(body.sitting,false,'using the standing console never invents a chair');
assert.ok(sim.bayLit(built) && !sim.bayLit(draft) && !sim.bayLit(bay));
run('second','legacy');
assert.ok(move() && body.operatorPost.id===dock,'earliest live job owns the one body');
operators.end(orion,'first');
assert.ok(move() && body.operatorPost.id==='legacy','next live job takes over at its actual legacy bay');
assert.deepEqual(body.observed,[2,7,'north']);
operators.end(orion,'second');
world.FloorRoutes.stations=()=>[draft];
assert.equal(sim.place().size,2,'switching to animated releases exactly the generated footprint');
run('third',dock);
assert.equal(move(),false,'no physical destination sends an operator back to the computer');
assert.equal(body.operatorPost,null);
geo.homeBays.orion=bay.id;
assert.ok(move() && body.operatorPost.id===bay.id && sim.bayLit(bay),'bay-only operator has a home');
operators.end(orion,'third');
assert.ok(move() && body.operatorPost.id===bay.id,'direct work also uses the same home bay');
assert.ok(!sim.bayLit(draft));
world.FloorRoutes.stations=()=>[{...built,hidden:true},draft];
assert.deepEqual(Array.from(sim.visibleOperators(),p=>p.x),[draft.x]);
assert.ok(sim.place().has('6,5'),'hidden committed floor remains reserved while previewing');
const js=readFrontendFile('app/floorroutes.js');
let now=240;
const held={r:{fits:true,desks:[built],segments:[{to:1,tiles:[{x:8,y:5,dir:'E'},{x:9,y:5,dir:'E'}]}]},
  pulse:{at:0,i:1,from:orion,fromDock:dock}};
const frame={T:12,show:[held]}, scene={local:p=>p};
const lift=vm.runInNewContext(functionSourceIn(js,'lift')+'\nlift',{scene,frame,performance:{now:()=>now}});
function paint(){
  delete held.carry;
  const ctx={save(){},restore(){},translate(){},scale(){},fillRect(){}};
  const rig=Art.frame(ctx,12);
  rig.mount(built,{state:'working'});
  lift(rig);
  return held.carry;
}
assert.ok(Number.isFinite(paint()?.x),'native hoist carries the confirmed outgoing box');
frame.reduced=true;
assert.equal(paint(),undefined);
frame.reduced=false;
held.pulse.fromDock=bay.id;
assert.equal(paint(),undefined,'another assignment cannot lift it');
held.pulse.fromDock=dock;now=1200;
assert.equal(paint(),undefined,'hoist releases the box before the next tile');
console.log('Projected station operators, home fallback and cargo transfer OK');
