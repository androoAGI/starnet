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
  A.ok(q && q.y === 0 && q.w === c.w && q.h === 1 && q.block === false,c.id+' has a suggested back-wall slot');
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
  const wp = {x:pos.x*12+4,y:pos.y*12-D.rise(c.id)+1};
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
}
{
  const drawn=[];
  D.preview=(id,stamp)=>id===appId && stamp===appCreatedAt ? {name:'Studio',title:'Two prints'} : null;
  const noop=()=>{}, ctx={ save:noop, restore:noop, fillRect:noop, createLinearGradient:()=>({addColorStop:noop}),
    measureText:s=>({width:3*s.length}), fillText:s=>drawn.push(s) };
  D.draw(ctx,'app_display_wide',0,0,app,true,0);
  A.ok(drawn.includes('STUDIO') && drawn.includes('TWO PRINTS'),'actual app metadata reaches the glass');
  D.drawPreview(ctx,{t:'app_display',x:1,y:2},{name:'Etsy design lab'});
  A.ok(drawn.includes('ETSY') && drawn.includes('DESIGN LAB'),'long wall titles use both lines');
  drawn.length=0;
  D.draw(ctx,'app_display_wide',0,0,{appId,appCreatedAt:1},true,0);
  A.ok(!drawn.includes('STUDIO'),'an obsolete reference never shows a replacement app');
}
A.ok(D.search('Apps') && D.search('app screen') && !D.search('appliance'),'direct app searches find displays only');
A.report('display-prop');
