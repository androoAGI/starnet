
'use strict';
// Real seating/geometry seam plus the public prop-state API. Native pixel proof
// lives in dev/industrial-textures/verify-workstation-state.cjs.
const fs=require('fs'),vm=require('vm'),A=require('./_assert');
const WM=require('../frontend/app/worldmodel'),PropAnchor=require('../frontend/app/propanchor');
const source=fs.readFileSync(require.resolve('../frontend/app/world.js'),'utf8');
const deskSeatsSrc=fs.readFileSync(require.resolve('../frontend/app/deskseats.js'),'utf8');
const helperNames=['isWorkstationProp','deskPropFor','deskSeat','seatCx','seatCy','seatFoot','bodyAtWorkstationSeat','workstationOccupied','workstationLit'];
const helpers=helperNames.map(name=>{
 const fn=A.fnBody(source,'function '+name+'(');
 A.ok(fn.length>30&&fn.length<2400,name+' is a bounded executable seam');
 return fn;
}).join('\n');
let mode=true;
const recorded=[];
const textures={isRemaster:()=>mode,enabled:()=>mode,ready:{then(){}},
 workstation(g,x,y,w,h,facing,state){if(!mode)return false;recorded.push({x,y,w,h,facing,state});return true;},
 workstationEmitter:(x,y,w,h,facing)=>facing==='n'?null:{x:x+w*.3,y:y-3}};
const noop=()=>{};
const painter=new Proxy({globalAlpha:1,createLinearGradient:()=>({addColorStop:noop}),measureText:()=>({width:1})},
 {get:(o,k)=>k in o?o[k]:noop});
const env={module:{exports:{}},IndustrialTextures:textures,console};
const { readPropSpritesSource } = require('./helpers/frontend-source.js');
vm.runInNewContext(readPropSpritesSource(),env);
const props=env.module.exports;
props.setCtx(painter);WM.setPropRules(props.spec);
for(const r of [0,1,2,3]) for(const width of [2,3]) {
 const station=WM.create(), added=station.addProp({t:'desk',x:4,y:3,w:r%2?1:width,h:r%2?width:1,r,agentId:'hero'});
 A.ok(added.ok,'placed physical desk '+width+'/'+r);
 const geo=station.projectGeometry(),p=geo.props.find(p=>p.agentId==='hero');
 const hero={id:'hero',unplaced:false,sitting:true,state:'idle',working:false,target:null};
 const worker={agentId:'worker',id:'worker',sitting:true,state:'idle',working:false};
 const runtime=Function('station','geo','agent','crew','PropSprites','PropAnchor','IndustrialTextures',
  'const T=12,blocked=new Set();let compute=true;const computeOkFor=()=>compute;\n'+deskSeatsSrc+'\n'+helpers+
  '\nreturn {seat:deskSeat,foot:seatFoot,occupied:workstationOccupied,lit:workstationLit,at:bodyAtWorkstationSeat,gate:v=>compute=v};')
  (station,geo,hero,[worker],props,PropAnchor,textures);
 const foot=runtime.foot(runtime.seat(p));Object.assign(hero,{px:foot.x,py:foot.y});
 A.ok(runtime.occupied(p),'seated hero wakes its glass '+width+'/'+r);
 A.eq(runtime.lit(p),false,'seating alone never claims work');
 hero.working=true;A.ok(runtime.lit(p),'actual hero work keeps existing signal');
 hero.operatorPost={seat:{tx:4,ty:6}};
 A.eq(runtime.lit(p),false,'operating another workstation does not light the home desk');
 hero.operatorPost=null;
 for(const patch of [{sitting:false},{state:'walk'},{target:{x:foot.x,y:foot.y}},{unplaced:true},{px:foot.x+12},{py:NaN}]) {
  const before={...hero};Object.assign(hero,patch);
  A.eq(runtime.occupied(p),false,'walking/stale/unplaced/remote body cannot wake desk '+JSON.stringify(patch));
  Object.assign(hero,before);
 }
 A.eq(runtime.occupied({...p,id:'duplicate'}),false,'another assigned prop is not the occupied home desk');
 A.eq(runtime.occupied({...p,agentId:null}),false,'empty desk stays off');
 A.eq(runtime.occupied({...p,t:'crate'}),false,'cosmetic prop is not a workstation');
 A.eq(runtime.at(hero,null),false,'absent synthetic seat stays off');
 A.ok(runtime.at(hero,runtime.seat(p)),'synthetic desk shares physical seating contract');
 p.agentId='worker';Object.assign(worker,{px:foot.x,py:foot.y});
 A.ok(runtime.occupied(p),'actual seated worker wakes its own screen');
 A.eq(runtime.lit(p),false,'seated worker does not mint backend work');
 worker.working=true;A.ok(runtime.lit(p),'running worker retains work flag');
 runtime.gate(false);A.eq(runtime.lit(p),false,'compute gate still suppresses work claim');
 A.ok(runtime.occupied(p),'compute denial does not erase physical occupancy');
 worker.sitting=false;A.eq(runtime.occupied(p),false,'worker departing extinguishes display');
}
for(const id of ['desk','desk2']) for(const r of [0,1,2,3]) for(const m of [false,true]) {
 const fp=props.footprintAt(id,r),p={t:id,x:2,y:4,w:fp.w,h:fp.h,r,m};
 for(const state of [{occupied:false,still:false,work:false},{occupied:false,still:false,work:true},
  {occupied:true,still:false,work:false},{occupied:true,still:false,work:true},{occupied:true,still:true,work:true}]) {
  props.setNow(1050);recorded.length=0;
  props.draw(p,state.work,{occupied:state.occupied,still:state.still,heat:state.work?.5:0,prog:null});
  const call=recorded[recorded.length-1];
  A.ok(call,'authoritative raster receives state '+id+'/'+r+'/'+m);
  A.eq([call.state.occupied,call.state.work,call.state.still,call.state.now],
   [state.occupied,state.work,state.still,1050],'independent occupancy/work/motion reach every source view');
  A.eq(call.facing,r===2?(id==='desk'?'s':'n'):r===0?'s':'e','source facing follows existing projection (the desk has no back view: a saved north desk draws its front)');
  const light=props.lightOf(p,state.work,state.still,{occupied:state.occupied});
  if(!state.occupied||r===2)A.eq(light,null,'empty and rear-facing screen emits nothing');
  else {A.ok(light&&light.a>0,'occupied visible screen emits cyan');A.eq(light.c,[70,185,200],'bounce matches authored phosphor');}
 }
}
mode=false;
A.eq(props.lightOf({t:'desk',x:2,y:4,w:2,h:1},false,true,{occupied:true}),null,'classic ignores new occupancy signal');
A.ok(props.lightOf({t:'desk',x:2,y:4,w:2,h:1},true,true,{occupied:false}),'classic keeps real work light behavior');
// Protect the two world entry points from silently dropping the independent bit.
A.ok(source.includes('occupied: workstationOccupied(p), still: reduceMotion()'),'placed frame feeds physical occupancy');
A.ok(source.includes('PropSprites.lightOf(dp, work, reduceMotion(), live)'),'placed raster and bounce receive same state');
A.ok(source.includes('occupied: bodyAtWorkstationSeat(agent, seat), still: reduceMotion()'),'synthetic frame feeds the same physical occupancy');
// Both the saved Meridian layout and a bare, newly placed console have
// a walkable approach and a separate, solid side seat. Exercise the actual
// world seat, occupancy and draw-position helpers for hero and crew.
for(const t of ['duty_console_w','duty_console_e']) for(const m of [0,1]) for(const existing of [false,true]){
 const st=WM.create(), x=6, y=4, west=(t==='duty_console_w')!==!!m;
 const spec=props.spec(t), aid=existing?'hero':'worker';
 A.eq([spec.cat,spec.tier,spec.seat,spec.w,spec.h],['workstation','functional',true,3,2],'same console footprint, real seat');
 const added=st.addProp({t,x,y,w:3,h:2,m});
 A.ok(added.ok,'console placed');
 const chair={t:'podchair',x:west?9:5,y:5,w:1,h:1,r:west?1:3};
 const pod=existing&&st.addProp(chair);
 if(existing)A.ok(pod.ok,'matching pod in the aisle');
 A.ok(st.assignDesk(added.id,aid).ok,'bind console through the desk picker');
 const station=WM.deserialize(st.serialize()),g=station.projectGeometry(),p=g.props.find(q=>q.id===added.id);
 A.eq(station.homeWorkstation(aid).id,added.id,'home survives save and reload');
 A.eq(props.lightOf(p,true,true),null,'Build must preserve the unoccupied room lighting');
 A.eq(props.lightOf(p,true,true,{occupied:false}),null,'no glow on the way to work');
 A.ok(props.lightOf(p,true,true,{occupied:true})?.a>0,'occupied working screen casts light');
 const hero={id:'hero'}, worker={id:'worker',agentId:'worker'}, b=existing?hero:worker;
 const run=Function('station','geo','agent','crew','PropAnchor','SeatViews',
   'const T=12,blocked=new Set(),computeOkFor=()=>true;\n'+deskSeatsSrc+'\n'+helpers+'\n'+A.fnBody(source,'function workPod(')+
   '\nDeskSeats.indexDuty(geo,blocked,T);return {blocked,deskSeat,seatFoot,workPod,workstationOccupied,workstationLit,DeskSeats};')
   (station,g,hero,[worker],PropAnchor,require('../frontend/app/seatviews'));
 const s=run.deskSeat(p), foot=run.seatFoot(s), c=s.pod.chair;
 A.eq([s.face,c.x+g.origin.tx,c.y+g.origin.ty,c.r],[west?'west':'east',chair.x,chair.y,chair.r],'chair follows the actual keyboard');
 A.ok(g.walkable(s.tx,s.ty,run.blocked)&&!g.walkable(c.x,c.y,run.blocked),'approach stays open and the chair stays solid');
 A.eq(station.props().length,existing?2:1,'no chair added to the save');
 if(existing)A.ok(c.id===pod.id&&run.DeskSeats.reservedPod(pod.id),'reuse saved pod and exclude idle sitters');
 Object.assign(b,{state:'idle',px:foot.x,py:foot.y,working:true,sitting:false});
 A.ok(!run.workPod(b)&&!run.workstationOccupied(p),'walking is not sitting');
 b.sitting=true;
 A.ok(run.workPod(b)===s.pod&&run.workstationOccupied(p)&&run.workstationLit(p),'work and seating resolve to the same console');
 const sign=west?-1:1;
 A.ok((s.pod.pulled.x-c.x)*sign>0,'chair rolls toward the keyboard');
 A.eq(s.pod.px,(s.pod.pulled.x+.5)*12+sign*2,'hips follow the side cushion');
 b.sitting=false;
 A.ok(!run.workPod(b),'standing restores original navigation position');
 run.DeskSeats.indexDuty(WM.create().projectGeometry(),new Set(),12);
 A.ok(!run.deskSeat(p)&&!run.DeskSeats.reservedPod(c.id),'editing the floor clears old seating');
}
A.report('workstation-screen-state');

