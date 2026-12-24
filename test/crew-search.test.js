'use strict';
/* node test/crew-search.test.js — SEARCHING THE CREW leaves the room, the open window and its work alone, and looks
   only where you pointed: the selected room, and the agent whose row you opened.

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
  mode:'',waiting:false,previous:null,chosen:null,rooms:{hidden:true},stack:{scrollTop:0},expanded:new Set(),shut:new Set()
};
vm.createContext(page);
vm.runInContext(fs.readFileSync(path.join(__dirname,'../frontend/app/roomscope.js'),'utf8'),page);
vm.runInContext(['keepShut','openCard','current','choose','back','reveal','browse'].map(n=>functionSourceIn(readFrontendFile('app/crewrail.js'),n)).join('\n'),page);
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

/* The agent whose row you opened limits the search too (2026-12-21, review C8). The release note promised it and
   renderSessionSearch honoured it, but going into search dropped the agent first. The real functions of all three owners. */
{
  const app=readFrontendFile('app/app.js'), ui=readFrontendFile('app/stationui.js'), rail=readFrontendFile('app/crewrail.js');
  const W=require('../frontend/app/workstreams.js'), crew=[['agent','NOVA'],['mira','MIRA'],['finn','FINN']].map(([id,name])=>({id,name}));
  W.init({generalId:'n1',activeId:'n1',workstreams:[['n1','agent',bridge],['m1','mira',lab],['f1','finn',bridge]].map(([id,agentId,roomId])=>
    ({id,agentId,roomId,kind:'chat',title:'Budget '+id,history:[]}))});
  const doc=require('./helpers/work-window').page('<aside id="left"><input id="ws-search"><ul id="crew">'+
    crew.map(a=>'<li class="crew-row" data-agent-id="'+a.id+'"><div id="cs-'+a.id+'"></div></li>').join('')+'</ul>'+
    '<div id="ws-wrap"><section id="ws-needs"></section><ul id="ws-search-results"></ul><ul id="workstreams"></ul></div></aside>');
  const id=x=>doc.getElementById(x.replace('#','')), row=aid=>doc.querySelector('[data-agent-id="'+aid+'"]');
  const c=vm.createContext({
    document:doc,window:{dispatchEvent(){}},Event:page.Event,World:page.World,U:{esc:String},SFX:{click(){}},el:id,$:id,
    Workstreams:W,GroupChat:{membersOf:()=>[]},agents:new Map(crew.map(a=>[a.id,a])),railAgentFilter:null,railView:'sessions',
    MutationObserver:class {constructor(f){c.crewChanged=f;} observe(){}},present:crew,runningAgents:new Map(),crewQuery:'',activity:()=>'',agentLive:()=>false,
    size:'',flat:()=>false,requestAnimationFrame:f=>f(),sync(){},holdRow(){},unfoldInSight(){},rowFor:row,focusSessions(){},access:element(),
    mode:'',waiting:false,previous:null,chosen:null,rooms:{hidden:true},stack:{scrollTop:0},expanded:new Set(),pins:new Set(),shut:new Set(),anchor:null,CHAT:'.cf-page > button.ws-row[data-session]'
  });
  const rowClick=/left\.addEventListener\('click',(event=>\{\s*const row=event\.target\.closest\('#crew \.crew-row'\);[\s\S]*?\n    \}),true\);/.exec(rail)[1];
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../frontend/app/roomscope.js'),'utf8'),c);
  vm.runInContext([...['railHasAgent','setRailAgentFilter','syncRailAgentChip','setRailView','renderSessionSearch'].map(n=>functionSourceIn(app,n)),
    ...['crewTick','filterCrew'].map(n=>functionSourceIn(ui,n)),
    ...['keepShut','openCard','closeCard','current','choose','pick','back','reveal','found','browse','key','click','historyDecision'].map(n=>functionSourceIn(rail,n)),
    'function renderRail() { RoomScope.sync(); syncRailAgentChip(Workstreams.list().filter(w=>RoomScope.belongsToRoom(w) && (!railAgentFilter || railHasAgent(w,railAgentFilter))).length); }',
    'const StationUI={filterCrew,refreshCrew:()=>crewTick()}, rowClick='+rowClick+';',
    'const App={setRailView,refreshRail:renderRail,railAgentFilter:()=>railAgentFilter,filterRailByAgent:setRailAgentFilter,waitingSessionOf:id=>waits[id]||null,openWorkstream:id=>opened.push(id)};const waits={},opened=[];let picking=false;',
    'this.open=(target,press)=>press?key({target,key:press,preventDefault(){}}):rowClick({target,stopPropagation(){}});'].join('\n'),c);
  c.RoomScope.init({station:()=>station,agentIds:()=>crew.map(a=>a.id),renderRail:()=>{c.renderRail();c.renderSessionSearch();},
    getAgentFilter:()=>c.railAgentFilter,clearAgentFilter:()=>{c.railAgentFilter=null;}});
  const chats=()=>id('ws-search-results').children.map(n=>n.dataset.id || n.textContent);
  const search=text=>{ if(!c.mode) c.browse('find'); id('ws-search').value=text; c.renderSessionSearch(); return chats(); };
  const leave=()=>{ c.back(null,true); id('ws-search').value=''; c.renderSessionSearch(); return c.railAgentFilter; };
  const only=()=>{ const chip=id('ws-agent-filter'); return chip.hidden?'':chip.querySelector('.waf-name').textContent; };
  const names=()=>crew.filter(a=>!row(a.id).hidden).map(a=>a.name);
  const all=['f1','m1','n1'];

  c.choose('agent');   // what the rail does by itself for the chat on screen
  eq([search('budget').sort(),only()],[all,''],'the agent of the chat on screen is no choice: the search covers everyone');
  eq(leave(),'agent','and that agent is marked again afterwards');

  c.open(row('mira'));
  eq([search('budget'),only()],[['m1'],'MIRA'],'with a row open only that agent’s chats appear, and the list says whose they are');
  id('ws-agent-filter').focus();c.click({target:id('ws-agent-filter')});id('ws-agent-filter').onclick();
  eq([chats().sort(),only(),doc.activeElement.id],[all,'','ws-search'],'the key with the name brings every chat back, and you can go on typing');
  eq([leave(),search('budget').sort()],[null,all],'and it stays that way after the search');
  leave();

  c.open(row('finn'),'ArrowRight');
  eq(search('budget'),['f1'],'a row opened from the keyboard counts too');
  eq([leave(),search('budget')],['finn',['f1']],'leaving search keeps the open row, and so the next search');
  eq([search('mira'),names()],[[],['MIRA']],'another agent is still found by name');
  c.renderRail();
  eq(names(),['MIRA'],'and a redraw of the rail leaves the names that do not match out');
  c.RoomScope.setRoom(lab,{pan:false});c.crewChanged();
  eq(names(),['MIRA'],'so does a change in the crew while a room is selected');
  c.RoomScope.setRoom(null,{pan:false});
  c.open(row('mira'));
  eq([c.mode,c.railAgentFilter,search('budget')],['','mira',['m1']],'picking the agent found opens that row');

  // THE GOLD CARD (12-24): "needs your OK" lands on the question, as in 0.16.0; it only unfolded the agent and the question needed a second press
  {
    const asking=row('finn'), gold=on=>asking.classList[on?'add':'remove']('asking');
    const press=again=>{if(again) gold(true);vm.runInContext('opened.length=0;',c);c.open(asking);return [vm.runInContext('opened.join()',c),c.expanded.has('finn')];};
    leave();if(c.expanded.has('finn')) c.open(asking);
    vm.runInContext("waits.finn='f1'",c);
    eq([press(),press()],[['',true],['',false]],'a card that asks nothing opens its list and closes it');
    gold(true);
    eq([press(1),press(1)],[['f1',true],['',false]],'a gold card opens its list and the chat that waits; pressed again it closes');
    gold(false);c.open(row('mira'));search('budget');
  }
  c.RoomScope.setRoom(bridge,{pan:false});
  eq([chats().sort(),only()],[['f1','n1'],''],'a room without that agent shows the room’s chats');
  eq(id('ws-search-results').getAttribute('data-room'),c.RoomScope.activeRoomObj().name.toUpperCase(),'and the heading above them names that room');
  c.RoomScope.setRoom(null,{pan:false});
  eq(id('ws-search-results').getAttribute('data-room'),'','a search of all rooms names none');
  eq([chats().sort(),leave()],[all,null],'and All rooms shows every chat');

  c.expanded.clear();c.open(row('agent'));c.open(row('finn'));c.choose('agent');
  eq(search('budget').sort(),all,'a chat of someone else opened since then ends the choice');
  leave();c.expanded.clear();c.open(row('finn'));c.open(row('finn'));
  eq(search('budget').sort(),all,'so does closing the row');
  leave();c.open(row('finn'));c.expanded.clear();
  eq(search('budget').sort(),all,'and so does a room change that folds the rows');
  leave();

  c.RoomScope.setRoom(lab,{pan:false});
  eq(names(),['NOVA','MIRA'],'a selected room lists its own crew and the Overseer');
  station.assignDesk(station.addProp({t:'desk',x:28,y:2}).id,'finn');c.RoomScope.sync();
  eq(names(),['NOVA','MIRA','FINN'],'and who moves in shows at once');
}

// The room key stays in reach while you search, so the room that limits the list can be seen and changed.
const css=readFrontendFile('css/crew-rail.css');
const hidden=[...css.matchAll(/([^{}]+)\{display:none!important;\}/g)].map(m=>m[1]).join(',');
ok(/#left\.cf-browse \[data-cf=projects\]/.test(hidden) && !/cf-browse[^,]*(?:data-cf=rooms|cf-rooms)/.test(hidden),
  'search hides the Projects key and nothing about rooms');
ok(!hidden.replace('#left.cf-on:not(.cf-browse) #ws-agent-filter','').includes('#ws-agent-filter'),'and the key that names the agent shows while you search');
report('crew-search');
