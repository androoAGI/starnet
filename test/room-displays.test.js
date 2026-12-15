/* Exercise the real placement controller, display geometry and station history.
   The fixture supplies just the dialog controls, camera and app index. */
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs'), vm = require('node:vm');
const load = file => require('../frontend/app/'+file);
const W = load('worldmodel'), D = load('displayprop');
W.setPropRules(load('propsprites').ruleFor);
const st = W.create(), deck = st.addRoom({kind:'lab',rect:{x1:20,y1:0,x2:29,y2:6}}).id;
const rooms = [{id:st.spawnRoomId(),name:'Hall'}, {id:deck,name:'Design'}];
const board = {id:'design-log',name:'Progress',createdAt:1776543210000,builtAt:1776543210001,digest:'ready'};
let apps=[board], wait, writes=0, launches=0, restored, drawn, dialog;
const noop=()=>{}, settle=()=>new Promise(setImmediate);
const buttons=[];
function element(tag) {
  const el={tagName:tag.toUpperCase(),style:{},classList:{add:noop,remove:noop},
    appendChild:noop,remove:noop,setAttribute:noop,focus:noop,
    addEventListener(type,fn){this['on'+type]=fn;},
    showModal(){dialog=this;},close(){dialog=null;}};
  if (tag==='button') buttons.push(el);
  return el;
}
const ctx={
  document:{body:element('body'),createElement:element,querySelector:()=>dialog,querySelectorAll:()=>[],
    getElementById:()=>({getBoundingClientRect:()=>({width:640,left:0,bottom:480})})},
  window:{addEventListener:noop,removeEventListener:noop},innerHeight:480,
  App:{station:()=>st,persist:()=>{writes++;}},StationUI:{notify:noop},
  PluginHost:{openApp:()=>{launches++;return true;}},
  AppsUI:{async load(){await wait; displays.refresh(apps); return true;}},
  DisplayProp:{...D,drawPreview:(_,p)=>{drawn=p;}},
  RoomScope:{rooms:()=>rooms,activeRoomId:()=>rooms[0].id,activeRoomObj:()=>rooms[0],setRoom:noop},
  World:{cameraState:()=>({zoom:2}),restoreCamera:c=>{restored=c.zoom;},setFocusRoom:noop,frameReviewRoom:()=>true}
};
const displays=vm.runInNewContext(fs.readFileSync(require.resolve('../frontend/app/roomdisplays'),'utf8')+'\nRoomDisplays;',ctx);
const canvas={save:noop,restore:noop,beginPath:noop,moveTo:noop,lineTo:noop,stroke:noop};
function paint() {
  drawn=null;
  displays.draw(canvas,{origin:{tx:0,ty:0}},12,1);
  assert.ok(drawn,'preview painted'); return drawn;
}
function click(label) {
  const b=buttons.findLast(n=>n.textContent===label);
  assert.ok(dialog && b,'missing '+label);
  if (!b.disabled) b.onclick();
}
const request=opts=>displays.request({id:board.id,...opts});
(async ()=>{
  const initial=st.serialize();
  await assert.rejects(request({room:'Missing'}));
  await assert.rejects(request({created:board.createdAt+1}));
  apps=[board,{...board,id:'other'}];
  await assert.rejects(request({id:'Progress'}));
  apps=[board];
  assert.equal(displays.busy(),false);
  let release;
  wait=new Promise(resolve=>{release=resolve;});
  const pending=request({id:'progress',room:'design',size:'command',fromAgent:true});
  await assert.rejects(request(),undefined,'exclude another request while loading');
  release();
  const result=await pending;
  assert.ok(result.ok && result.preview && displays.busy());
  await assert.rejects(request(),undefined,'exclude another preview while visible');
  const target=paint();
  assert.equal(target.roomId,deck);
  assert.equal(target.t,'app_display_wide');
  dialog.onkeydown({key:'ArrowRight',target:dialog,stopPropagation:noop,preventDefault:noop});
  click('Place'); await settle();
  assert.equal(st.props().length,0,'cannot confirm an unseen move');
  assert.equal(paint().x,target.x+1);
  click('Cancel');
  assert.equal(restored,2);
  assert.equal(displays.busy(),false);
  assert.deepEqual(st.serialize(),initial);
  assert.equal(launches,0);

  await request();
  paint();
  apps=[{...board,createdAt:board.createdAt+1}];
  click('Place'); await settle();
  assert.equal(displays.busy(),false);
  assert.equal(st.props().length,0,'reused app ID cannot inherit placement');
  apps=[board];
  await request({size:'small'});
  assert.equal(paint().t,'app_display_small');
  wait=new Promise(resolve=>{release=resolve;});
  click('Place'); click('Cancel'); release(); await settle();
  assert.equal(st.props().length,0,'cancel wins during revalidation');
  assert.equal(writes,0);

  await request();
  const first=paint();
  assert.equal(first.t,'app_display');
  assert.ok(st.addProp({...first}).ok,'occupy the suggested slot during preview');
  click('Place'); await settle();
  assert.equal(st.props().length,1,'never silently choose a different slot');
  assert.equal(writes,0);
  const moved=paint();
  assert.notEqual(moved.x,first.x);
  click('Place'); click('Place'); await settle();
  assert.equal(displays.busy(),false);
  assert.equal(writes,1);
  assert.equal(st.props().length,2);
  const bound=st.props().find(p=>p.appId);
  assert.deepEqual([bound.appId,bound.appCreatedAt,bound.x,bound.y],[board.id,board.createdAt,moved.x,moved.y]);
  assert.ok(st.undo().ok && st.props().length===1,'one confirmation is one undo');
  assert.ok(st.addProp({...target}).ok);
  await assert.rejects(request({room:deck,size:'command',fromAgent:true}),undefined,'an agent cannot show a blocked slot as ready');
  assert.equal(displays.busy(),false);
  console.log('room displays: preview, cancellation, stale app, slot change and confirmation passed');
})().catch(e=>{console.error(e);process.exitCode=1;});
