/* App displays are readouts, never tool grants. Test real station history, projection and
   drawing, including the app creation guard and the same shape used in Build. */
'use strict';
const A = require('./_assert.js');
const W = require('../frontend/app/worldmodel.js');
const D = require('../frontend/app/displayprop.js');
const P = require('../frontend/app/propsprites.js');
W.setPropRules(P.ruleFor);
const appId = 'design-log', appCreatedAt = 1776543210000;
const app = {appId,appCreatedAt};
for (const c of D.catalog) {
  const st = W.create(), id = st.spawnRoomId();
  const q = D.spot(st,id,c.id);
  if (c.id==='app_display_stand') {
    A.ok(q && q.y>0 && q.w===5 && q.h===1 && q.block===true,'stand suggests an interior slot with a solid base');
  } else {
    A.ok(q && q.y === 0 && q.w === c.w && q.h === 1 && q.block === false,c.id+' has a suggested back-wall slot');
  }
  A.eq(D.spot(st,id,c.id),q,'suggestion is stable');
  A.eq(st.props().length,0,'suggesting places nothing');
  A.eq(D.size(c.id),P.footprintAt(c.id,0),'same catalog footprint');
  A.ok(!W.capForProp(c.id) && !P.canMirror(c.id),'no grants or mirrored text');
  const res = st.addProp({...q,...app});
  A.ok(res.ok,'add and bind in one operation');
  const pid = res.id, get = () => st.propById(pid);
  A.ok(st.undo().ok && !get(),'one undo removes the whole placement');
  A.ok(st.redo().ok && get().appId===appId,'redo includes the binding');
  const pos = st.projectGeometry().props.find(p=>p.id===pid);
  A.ok(pos.appId===appId && pos.appCreatedAt===appCreatedAt,'projection retains the identity pair');
  const wp = {x:pos.x*12+4,y:pos.y*12-D.rise(c.id,pos.wallMounted)+1};
  A.eq(D.hit([pos],wp)?.id,pid,'hit the top bezel above the occupied floor');
  A.ok(P.hitTest(pos,wp.x,wp.y),'Build hits the same bezel');
  A.ok(!st.setBelt(q.x,q.y,'E').ok,'a belt cannot be drawn through a display');
  A.ok(st.moveProp(pid,1,0).ok && get().appId===appId,'a move keeps the binding');
  A.eq(st.moveProp(pid,0,2).ok,!c.mount,'only the freestanding monitor can move away from the wall');
  A.ok(st.bindApp(pid,appId,appCreatedAt+1).ok && get().appCreatedAt===appCreatedAt+1,'same id with a new generation is a new binding');
  A.ok(st.undo().ok && get().appCreatedAt===appCreatedAt,'undo rebind restores original generation');
  A.ok(st.bindApp(pid,null).ok && !get().appId && !get().appCreatedAt,'unlink clears both fields');
  A.ok(st.undo().ok && st.removeProp(pid).ok && !get(),'delete a bound display');
  A.ok(st.undo().ok && get().appId===appId,'undo deletion restores binding');
  const restored = W.deserialize(st.serialize()).propById(pid);
  A.ok(restored.appId===appId && restored.appCreatedAt===appCreatedAt,'save and reload');
}
{
  const st=W.create(), id=st.spawnRoomId(), p=D.spot(st,id);
  for (const bad of [0,1.5,-1,null,Infinity,'1',Number.MAX_SAFE_INTEGER+1]) {
    A.ok(!st.addProp({...p,appId,appCreatedAt:bad}).ok,'reject invalid creation timestamp');
  }
  A.ok(!st.addProp({...p,...app,appId:'../outside'}).ok,'reject malformed app id');
  A.ok(!st.addProp({...p,w:1}).ok,'reject undersized wall display');
  const a=st.addProp(p);
  A.ok(a.ok && !st.bindApp(a.id,'bad id',appCreatedAt).ok,'unbound display is placeable, invalid link is refused');
  const chair=st.addProp({t:'chair',x:0,y:5,...app});
  A.ok(!st.propById(chair.id).appId && !st.bindApp(chair.id,appId,appCreatedAt).ok,'unrelated furniture never binds');
  const doc=st.serialize();
  doc.props[0].appId=appId;
  A.ok(!W.deserialize(doc).props()[0].appId,'legacy id without generation stays unbound');
}
{
  const st=W.create(), a=st.spawnRoomId();
  const b=st.addRoom({kind:'lab',rect:{x1:20,y1:0,x2:29,y2:6}}).id;
  const hall=st.placeHallway({rect:{x1:18,y1:0,x2:19,y2:1}}).id;
  A.ok(hall && !D.spot(st,hall),'no display in a doorway');
  A.ok(!st.canPlaceProp('app_display',20,0,4,1).ok,'a port stays clear');
  A.eq(D.snap(st,'app_display',23,-1),{x:21,y:0},'Build accepts a press on the back wall');
  A.eq(D.snap(st,'app_display',23,1),{x:21,y:0},'same slot from near the edge');
  A.ok(st.setBelt(24,0,'E').ok,'belt fixture');
  A.eq(D.spot(st,b).x,25,'work around the belt');
  A.ok(st.addProp({t:'viewport',x:25,y:0,w:4,h:1}).ok,'existing window');
  A.ok(!D.spot(st,b),'no wall space remains');
  A.eq(D.spot(st,{id:b,memberIds:[b,a]}).roomId,a,'search the physical rooms belonging to one group');
  A.ok(!D.spot(st,'missing'),'never silently switch to another room');
  const signs=D.plate([{t:'app_display_wide',x:0,y:3}],0,36,84,60,16);
  A.ok(signs.ly+16 < 36-D.rise('app_display_wide'),'the room sign clears the case');
  const machine={t:'bay',x:3,y:4,w:2,h:2};
  A.eq(D.plate([machine],0,36,96,55,16).ly+16,24,'the nameplate clears the arm even one tile in');
  A.eq(D.plate([{...machine,y:7}],0,36,96,55,16).ly+16,32,'an unrelated bay leaves the original sign position alone');
}
{
  const t='app_display_stand', st=W.create(), id=st.spawnRoomId();
  A.eq(D.snap(st,t,0,5),{x:0,y:5},'left edge keeps the base in the room');
  A.eq(D.snap(st,t,17,5),{x:13,y:5},'right edge keeps the base in the room');
  A.ok(!st.canPlaceProp(t,14,5,5,1).ok && !st.canPlaceProp(t,1,5,4,1).ok,'refuse clipped or undersized bases');
  const near=st.addProp(D.spot(st,id,t,{x:9,y:5}));
  const suggested=D.spot(st,id,t), placed=st.propById(near.id);
  A.ok(Math.abs(suggested.y-placed.y)>2 || Math.abs(suggested.x-placed.x)>=5,'prefer a clear view when another display is two rows ahead');
  st.removeProp(near.id);
  const p=D.spot(st,id,t,{x:8,y:6});
  const pid=st.addProp({...p,...app,block:false}).id;
  const geo=W.deserialize(st.serialize()).projectGeometry(), f=geo.props.find(o=>o.id===pid);
  A.ok(f.block && !geo.walkable(f.x,f.y) && !geo.walkable(f.x+4,f.y) && geo.walkable(f.x+5,f.y),'the saved pedestal occupies exactly five tiles');
  const hit=(x,y)=>D.hit([f],{x:f.x*12+x,y:f.y*12+y})?.id;
  A.ok(hit(30,-14)===pid && hit(30,8)===pid && !hit(13,8) && !hit(59,8) && !hit(61,-14),'only the face and pedestal open the app');
  A.ok(!D.spot(st,id,t,{x:p.x+1,y:p.y,pointer:true}),'no remote landing when aiming at a blocked row');
  const next={...f,id:'front',y:f.y+1};
  A.eq(D.hit([f,next],{x:f.x*12+35,y:f.y*12-8})?.id,'front','visible screen wins on overlapping rows');
  A.ok(!st.canPlaceProp(t,p.x+4,p.y,5,1).ok,'stands cannot share a tile');
  A.ok(st.moveProp(pid,0,-3).ok && st.propById(pid).appId===appId,'move the stand into open floor with its app');
  A.ok(st.moveProp(pid,0,-3).ok,'move to the wall');
  const wall=W.deserialize(st.serialize()).projectGeometry().props.find(o=>o.id===pid);
  A.ok(wall.wallMounted && wall.appId===appId && wall.appCreatedAt===appCreatedAt,'wall mount retains app on reload');
  A.ok(D.hit([wall],{x:wall.x*12+30,y:wall.y*12-12}) && !D.hit([wall],{x:wall.x*12+30,y:wall.y*12+8}),'no invisible foot under wall mount');
  A.ok(st.undo().ok && !st.displayOnWall(st.propById(pid)),'undo restores the pedestal');
  const legacy=st.serialize();
  legacy.props.find(o=>o.id===pid).w=6;
  A.eq(W.deserialize(legacy).propById(pid).w,5,'older stands release their sixth tile');
  const sign=D.plate([{t,x:0,y:1}],0,0,72,60,16);
  A.ok(sign.ly+16 < 12-D.rise(t),'a stand one tile from the wall clears the room label');
  const hall=st.placeHallway({rect:{x1:6,x2:8,y1:-3,y2:-1}});
  A.ok(hall.ok && !st.canPlaceProp(t,2,0,5,1).ok,'keep the north entrance clear');
}
{
  const drawn=[];
  D.preview=(id,stamp)=>id===appId && stamp===appCreatedAt ? {name:'Studio',title:'Two prints'} : null;
  const noop=()=>{}, ctx={ save:noop, restore:noop, fillRect:noop, translate:noop, scale:noop,
    beginPath:noop, moveTo:noop, lineTo:noop, closePath:noop, fill:noop, stroke:noop, createRadialGradient:()=>({addColorStop:noop}), createLinearGradient:()=>({addColorStop:noop}),
    measureText:s=>({width:3*s.length}), fillText:s=>drawn.push(s) };
  D.draw(ctx,'app_display_wide',0,0,app,true,0);
  A.ok(drawn.includes('STUDIO') && drawn.includes('TWO PRINTS'),'actual app metadata reaches the glass');
  drawn.length=0;
  D.draw(ctx,'app_display_stand',0,0,app,true,0);
  A.ok(drawn.includes('STUDIO') && drawn.includes('TWO PRINTS'),'standing screen retains the full name and result');
  drawn.length=0;
  D.draw(ctx,'app_display_stand',0,0,{...app,wallMounted:true},true,0);
  A.ok(drawn.includes('STUDIO') && drawn.includes('TWO PRINTS'),'wall mounted display keeps both lines');
  D.drawPreview(ctx,{t:'app_display',x:1,y:2},{name:'Etsy design lab'});
  A.ok(drawn.includes('ETSY') && drawn.includes('DESIGN LAB'),'long wall titles use both lines');
  drawn.length=0;
  D.draw(ctx,'app_display_wide',0,0,{appId,appCreatedAt:1},true,0);
  A.ok(!drawn.includes('STUDIO'),'an obsolete reference never shows a replacement app');
}
A.ok(D.search('Apps') && D.search('app screen') && !D.search('appliance'),'direct app searches find displays only');
// North is the only wall visible from the station camera. The entire screen must keep
// that wall through additions, previews, batch moves, and automatic room extensions.
for (const t of ['app_display','app_display_wide']) {
  const st=W.create(), home=st.spawnRoomId(), x=5, w=D.size(t).w;
  const display=st.addProp({t,x,y:0,w,h:1,...app}).id;
  const far={x1:x+w-1,x2:x+w+4,y1:-11,y2:-7}, near={...far,y1:-5,y2:-1};
  const neighbor=st.addRoom({kind:'lab',rect:far}).id;
  const hall={x1:x+w-1,x2:x+w,y1:-2,y2:-1};
  const before=JSON.stringify(st.serialize()), seq=st.getSeq();
  const blocked=(v,label)=>A.ok(!v.ok && v.error==='LOSES_WALL',t+' '+label);
  blocked(st.canPlaceRoom([near],'lab'),'last tile protected in room preview');
  blocked(st.addRoom({kind:'lab',rect:near}),'abutting room refused');
  blocked(st.canPlaceHallway([hall]),'hall preview refused');
  blocked(st.placeHallway({rect:hall}),'abutting hall refused');
  blocked(st.resizeRoom(neighbor,{...far,y2:-1}),'extending another room refused');
  const base=st.roomById(home).rects[0];
  blocked(st.canPlaceRoom([{...base,y1:-1}],'hab',home),'resize preview protects all mounted screens');
  blocked(st.resizeRoom(home,{...base,y1:-1}),'extending into own display refused');
  blocked(st.canPlaceRoom([near],'lab',neighbor),'move preview protects stationary display');
  blocked(st.moveRoom(neighbor,0,6),'moving neighbor refused');
  blocked(st.canPlaceRoom([{...base,y1:-6,y2:4}],'hab',home),'move preview follows display');
  blocked(st.moveRoom(home,0,-6),'display cannot ride into another deck');
  blocked(st.moveRooms([{id:home,dx:0,dy:-3},{id:neighbor,dx:0,dy:3}]),'batch checks the final positions together');
  A.ok(!st.roomSpots(5,5,'lab').some(r=>r.y2===-1 && r.x1<x+w && r.x2>=x),'automatic room suggestions skip the occupied wall');
  A.ok(st.getSeq()===seq && JSON.stringify(st.serialize())===before,'refusals are read-only');
  A.ok(st.moveRoom(home,0,-1).ok && st.propById(display).y===-1,'old wall tiles do not veto moving the display with its room');
  A.ok(st.undo().ok && JSON.stringify(st.serialize())===before,'move remains one undo step');
  A.ok(st.moveRooms([{id:home,dy:-6},{id:neighbor,dy:-6}]).ok,'a neighboring room may vacate the landing in the same move');
  A.ok(st.propById(display).appId===appId && !st.roomAt(x,-7),'rider remains linked to the app and against a wall');
  A.ok(st.undo().ok && st.addRoom({kind:'lab',rect:{x1:0,x2:4,y1:-5,y2:-1}}).ok,'adjacent free wall remains usable');
}
{
  const WorkRoutes=require('../frontend/app/workroutes.js'), Pipeline=require('../frontend/app/pipeline.js');
  for (const t of ['app_display','app_display_small',null]) {
    const st=W.create(), room=st.spawnRoomId();
    // Leave the desk accessible with expansion possible only along the back.
    st.addProp({t:'desk',x:4,y:4,w:2,h:1,agentId:'orion'});
    for (const rect of [{x1:-8,x2:-2,y1:0,y2:10},{x1:19,x2:25,y1:0,y2:10},{x1:0,x2:17,y1:12,y2:20}])
      A.ok(st.addRoom({kind:'lab',rect}).ok,'other edges are near existing rooms');
    for(const y of [2,5,8]) for(let x=1;x<=17;x+=2)
      if(x!==5 || y!==5) A.ok(st.addProp({t:'plant',x,y}).ok,'leave only narrow aisles');
    if (t) A.ok(st.addProp({t,x:11,y:0,...D.size(t)}).ok,'place fixture display');
    const request={name:'News',room,tasks:[{aid:'orion',text:'Prepare the news.'}]};
    const id='wf_'+'a'.repeat(24), env={WorldModel:W,Pipeline};
    const free=t!=='app_display', before=JSON.stringify(st.doc());
    const preview=WorkRoutes.preview(st,env,request,id);
    A.eq(preview.ok,free,'a mounted display keeps the wall, a freestanding display can stay put');
    A.eq(JSON.stringify(st.doc()),before,'a preview never edits the room');
    const result=WorkRoutes.change(st,env,request,'saved',id,preview.ok?preview:null);
    A.ok(result.ok && WorkRoutes.recorded(st.serialize(),result.row),'saving still works even without extra floor');
    A.eq(!!result.grow,free,'only an approved physical placement extends the room');
    A.eq(!!st.roomAt(11,-1),free,'only the unoccupied wall becomes floor');
    A.eq(!!WorkRoutes.routes(st,Pipeline)[0].physical,free,'only physically valid routes are drawn');
  }
}
A.report('display-prop');
