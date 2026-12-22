'use strict';
/* node test/crew-search.test.js — SEARCHING THE CREW leaves the room, the open window and its work alone.

   The real room filter (roomscope.js) on a two-room station, with the rail's own way in and out of search
   (browse and back in crewrail.js). What Work does when a room does change is in workflow-strip.test.js. */
const fs=require('node:fs'), path=require('node:path'), vm=require('node:vm');
const {eq,ok,report}=require('./_assert.js');
const {functionSourceIn,readFrontendFile}=require('./helpers/frontend-source');
const WorldModel=require('../frontend/app/worldmodel.js');

const station=WorldModel.create(), bridge=station.spawnRoomId();
station.placeHallway({rect:{x1:18,y1:4,x2:20,y2:6}});
const lab=station.addRoom({kind:'lab',name:'CODE LAB',rect:{x1:21,y1:0,x2:34,y2:10}}).id;
station.assignDesk(station.addProp({t:'desk',x:8,y:2}).id,'finn');
station.assignDesk(station.addProp({t:'desk',x:24,y:2}).id,'mira');

// A page with one search box and whatever windows are open, by their real classes.
const keys=[], windows=[], moves=[];
const element=()=>({value:'',hidden:false,focus(){},dispatchEvent(){},scrollIntoView(){},querySelector:()=>element()});
const nodes={'ws-search':element(),workstreams:element()};
const matches=(sel,cls)=>{
  const m=/^(?:#terms )?((?:\.[\w-]+)+)(?::not\(\.([\w-]+)\))?$/.exec(sel);
  return !!m && m[1].slice(1).split('.').every(c=>cls.includes(c)) && !(m[2] && cls.includes(m[2]));
};
const page={
  document:{activeElement:{tagName:'BODY'},addEventListener:(type,fn)=>type==='keydown' && keys.push(fn),
    getElementById:()=>null,querySelector:sel=>windows.find(cls=>sel.split(',').some(s=>matches(s.trim(),cls.split(' ')))) || null},
  window:{dispatchEvent(){}},Event:class {constructor(type){this.type=type;}},
  World:{setFocusRoom(){}},WorkflowsWindow:{roomChanged:()=>moves.push(page.RoomScope.activeRoomId())},
  Workstreams:{activeId:()=>'w1',active:()=>({id:'w1',agentId:'finn'})},
  App:{setRailView(){},refreshRail(){},railAgentFilter:()=>null,filterRailByAgent(){}},
  $:id=>nodes[id],requestAnimationFrame:f=>f(),sync(){},access:element(),
  mode:'',waiting:false,previous:null,rooms:{hidden:true},stack:{scrollTop:0},expanded:new Set()
};
vm.createContext(page);
vm.runInContext(fs.readFileSync(path.join(__dirname,'../frontend/app/roomscope.js'),'utf8'),page);
vm.runInContext(['current','choose','back','reveal','browse'].map(n=>functionSourceIn(readFrontendFile('app/crewrail.js'),n)).join('\n'),page);
const {RoomScope}=page;
RoomScope.init({station:()=>station,agentIds:()=>['agent','mira','finn'],renderRail(){},getAgentFilter:()=>null,clearAgentFilter(){}});
eq(RoomScope.rooms().map(r=>r.id),[bridge,lab],'two rooms to choose from');

// Into search and out again. A room change is what made Work close its workflow.
for(const room of [null,lab]) {
  RoomScope.setRoom(room,{pan:false});moves.length=0;
  page.browse('find');
  eq([page.mode,RoomScope.activeRoomId()],['find',room],'clicking the search box keeps '+(room?'the selected room':'All rooms'));
  page.back(null,true);
  eq([page.mode,RoomScope.activeRoomId(),moves],['',room,[]],'and so does leaving it');
}
// A room picked while searching is a choice of its own. Leaving search keeps it.
RoomScope.setRoom(lab,{pan:false});page.browse('find');RoomScope.setRoom(null,{pan:true});page.back(null,true);
eq(RoomScope.activeRoomId(),null,'All rooms, chosen while searching, stays chosen');

// Escape clears the room only when nothing is open in front of the station.
const escape=()=>{for(const fn of keys) fn({key:'Escape',defaultPrevented:false});};
const press=(...open)=>{
  RoomScope.setRoom(lab,{pan:false});moves.length=0;
  windows.splice(0,9,...open);escape();
  return RoomScope.activeRoomId();
};
eq([press('term console-win wfw-win ws-docked'),moves],[lab,[]],'Escape beside an open Work window leaves the room and Work alone');
eq(press('term console-win wfw-win term-suspended'),null,'a window that is put away does not count');
eq(press(),null,'with nothing open Escape still returns to All rooms');

// The room key stays in reach while you search, so the room that limits the list can be seen and changed.
const css=readFrontendFile('css/crew-rail.css');
const hidden=[...css.matchAll(/([^{}]+)\{display:none!important;\}/g)].map(m=>m[1]).join(',');
ok(/#left\.cf-browse \[data-cf=projects\]/.test(hidden) && !/cf-browse[^,]*(?:data-cf=rooms|cf-rooms)/.test(hidden),
  'search hides the Projects key and nothing about rooms');
report('crew-search');
