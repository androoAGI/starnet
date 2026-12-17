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
let resize, stage={width:640,left:0,bottom:480}, dock, observe, disconnected;

function element(tag) {
  const el={tagName:tag.toUpperCase(),style:{},classList:{add:noop,remove:noop},
    appendChild:noop,remove:noop,setAttribute:noop,focus:noop,
    addEventListener(type,fn){this['on'+type]=fn;},
    showModal(){dialog=this;},close(){dialog=null;}};
  if (tag==='button') buttons.push(el);
  if (tag==='div' && !dock) dock=el;
  if (tag==='dialog') el.getBoundingClientRect=()=>({width:ctx.innerWidth,height:ctx.innerHeight});
  return el;
}
const ctx={
  document:{body:element('body'),createElement:element,querySelector:()=>dialog,querySelectorAll:()=>[],
    getElementById:()=>({getBoundingClientRect:()=>stage})},
  window:{addEventListener:(name,fn)=>{if(name==='resize')resize=fn;},removeEventListener:noop},innerWidth:640,innerHeight:480,
  ResizeObserver:class {
    constructor(fn){observe=fn;}
    observe(){disconnected=false;}
    disconnect(){disconnected=true;}
  },
  App:{station:()=>st,persist:()=>{writes++;}},StationUI:{notify:noop},
  PluginHost:{openApp:()=>{launches++;return true;}},
  AppsUI:{async load(){await wait; displays.refresh(apps); return true;}},
  DisplayProp:{...D,drawPreview:(_,p)=>{drawn=p;}},
  RoomScope:{preferredRoomForAgent:load('roomscope').preferredRoomForAgent,rooms:()=>rooms,activeRoomId:()=>rooms[0].id,activeRoomObj:()=>rooms[0],setRoom:noop},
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
  // At phone width the room is a short pane above COMMS. Dock below it,
  // preserving the spot as the user rotates back to a desktop-sized layout.
  const target=paint();
  ctx.innerWidth=390;ctx.innerHeight=805;
  stage={width:390,left:0,bottom:260};
  resize();
  assert.equal(dock.style.bottom,'auto','placement controls must leave the entire phone stage clear');
  assert.ok(dock.style.top && dock.style.top!=='auto');
  assert.equal(paint().x,target.x);
  ctx.innerWidth=780;ctx.innerHeight=460;
  stage={width:384,left:4,bottom:395,height:340};
  observe();
  assert.ok(parseFloat(dock.style.left)>50,'short landscape places the controls in the other pane');
  ctx.innerWidth=640;ctx.innerHeight=480;
  stage={width:640,left:0,bottom:480};
  resize();
  assert.equal(dock.style.top,'auto');
  assert.notEqual(dock.style.bottom,'auto');
  assert.equal(target.roomId,deck);
  assert.equal(target.t,'app_display_wide');
  dialog.onkeydown({key:'ArrowRight',target:dialog,stopPropagation:noop,preventDefault:noop});
  click('Place'); await settle();
  assert.equal(st.props().length,0,'cannot confirm an unseen move');
  assert.equal(paint().x,target.x+1);
  click('Cancel');
  assert.equal(disconnected,true,'the preview stops following the stage when closed');
  assert.equal(restored,2);
  assert.equal(displays.busy(),false);
  assert.deepEqual(st.serialize(),initial);
  assert.equal(launches,0);

  // An extra assignment in the first room must not move the home preview in All Rooms.
  const original=ctx.RoomScope.activeRoomObj;
  ctx.Workstreams={get:()=>({agentId:'orion'})};
  ctx.RoomScope.rooms=()=>rooms.map((r,i)=>({...r,crewIds:['orion'],homeCrewIds:i?['orion']:[]}));
  for(const [active,expect] of [[null,deck],[rooms[0],rooms[0].id]]) {
    ctx.RoomScope.activeRoomObj=()=>active;
    await request({fromAgent:true});
    const spot=paint();
    assert.equal(st.roomAt(spot.x,spot.y),expect,'home in All Rooms, selected room otherwise');
    click('Cancel');
  }
  ctx.RoomScope.activeRoomObj=original; ctx.RoomScope.rooms=()=>rooms;
  delete ctx.Workstreams;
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
  // The first section has no wall space left. An attached room still has a usable wall.
  const annex=st.addRoom({kind:'lab',rect:{x1:30,y1:0,x2:41,y2:6}});
  assert.ok(annex.ok);
  const scope=load('roomscope');
  ctx.RoomScope.rooms=()=>scope._listRooms(st,[]);
  ctx.RoomScope.displayId=scope.displayId;
  const group=ctx.RoomScope.rooms().find(r=>r.memberIds.includes(deck));
  assert.equal(group.memberIds.length,2);
  let frame;
  ctx.World.frameReviewRoom=(id,ids)=>{frame={id,ids};return true;};
  for (const room of [group.memberIds.find(id=>id!==group.id),group.name]) {
    await request({room,size:'command',fromAgent:true});
    assert.equal(paint().roomId,annex.id);
    assert.deepEqual(frame,{id:annex.id,ids:group.memberIds});
    observe();
    assert.deepEqual(frame.ids,group.memberIds,'resizing keeps both sections in view');
    click('Cancel');
  }
  assert.equal(writes,1,'an agent only previews the grouped room');
  await request({size:'stand'});
  const floor=paint();
  assert.equal(floor.t,'app_display_stand');
  assert.ok(floor.y>0 && floor.w===5 && floor.block);
  ctx.World.displayPoint=e=>e.point;
  const aim=(x,y)=>dialog.onpointermove({target:dialog,point:{x:x*12,y:y*12}});
  aim(4.6,7.8);
  const aimed=paint();
  assert.equal(aimed.y,7,'base stays in the row under the cursor');
  aim(4.6,14.8);
  assert.equal(paint().y,7,'off-deck hover leaves the last good preview alone');
  click('Place');await settle();
  assert.equal(writes,2);
  const stand=st.props().find(p=>p.t===floor.t);
  assert.deepEqual([stand.appId,stand.x,stand.y],[board.id,aimed.x,aimed.y]);
  await displays.open(stand);
  assert.equal(launches,1);
  console.log('room displays: preview, cancellation, stale app, slot change and confirmation passed');
})().catch(e=>{console.error(e);process.exitCode=1;});
