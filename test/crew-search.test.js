'use strict';
/* node test/crew-search.test.js — SEARCHING THE CREW leaves the room, the open window and its work alone. It looks through
   every agent and all their chats, whoever's row is open, and in the selected room when there is one.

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
  mode:'',waiting:false,previous:null,rooms:{hidden:true},stack:{scrollTop:0},expanded:new Set(),shut:new Set()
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

/* THE BOX ABOVE THE WHOLE CREW SEARCHES THE WHOLE CREW (Andrew 12-24, ending review C8 of 12-21). It read "Search agents & chats" and
   looked through the open agent alone: with NOVA open, "coffee" answered "No agents or NOVA chats found" beside two agents who had
   such chats. The real functions of all three owners. */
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
    mode:'',waiting:false,previous:null,rooms:{hidden:true},stack:{scrollTop:0},expanded:new Set(),pins:new Set(),shut:new Set(),anchor:null,CHAT:'.cf-page > button.ws-row[data-session]'
  });
  const rowClick=/left\.addEventListener\('click',(event=>\{\s*const row=event\.target\.closest\('#crew \.crew-row'\);[\s\S]*?\n    \}),true\);/.exec(rail)[1];
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../frontend/app/roomscope.js'),'utf8'),c);
  vm.runInContext([...['railHasAgent','railAgentName','railAgentLine','railAgentColorAttr','setRailAgentFilter','syncRailAgentChip','setRailView','renderSessionSearch'].map(n=>functionSourceIn(app,n)),
    ...['crewTick','filterCrew'].map(n=>functionSourceIn(ui,n)),
    ...['keepShut','openCard','closeCard','current','choose','pick','back','uncover','reveal','found','browse','key','click','historyDecision'].map(n=>functionSourceIn(rail,n)),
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

  c.open(row('mira'));c.stack.scrollTop=240;
  eq([search('budget').sort(),only()],[all,''],'with a row open every agent’s chats are found all the same');
  eq(search('no such words'),['No agents or chats found.'],'and nothing found is said about the whole crew, not about the open agent');
  search('budget');c.stack.scrollTop=0;
  eq([leave(),c.expanded.has('mira'),c.stack.scrollTop],['mira',true,240],'the emptied box gives the list back: the same agent open, the same place');

  c.open(row('finn'),'ArrowRight');
  eq([search('budget').sort(),leave(),search('budget').sort()],[all,'finn',all],'so it is for a row opened from the keyboard, and for the next search');
  // A result opens its own chat: the agent it belongs to unfolds, whoever was open before
  {
    const active=c.Workstreams.active;c.Workstreams.active=()=>({id:'m1',agentId:'mira'});c.Workstreams.activeId=()=>'m1';
    c.expanded.clear();c.found('m1');
    eq([c.mode,c.railAgentFilter,[...c.expanded]],['','mira',['mira']],'a chat of another agent opened from the results unfolds that agent');
    c.Workstreams.active=active;c.Workstreams.activeId=()=>'n1';
    c.expanded.clear();c.choose('finn');c.browse('find');
  }
  eq([search('mira'),names()],[[],['MIRA']],'another agent is still found by name');
  c.renderRail();
  eq(names(),['MIRA'],'and a redraw of the rail leaves the names that do not match out');
  c.RoomScope.setRoom(lab,{pan:false});c.crewChanged();
  eq(names(),['MIRA'],'so does a change in the crew while a room is selected');
  c.RoomScope.setRoom(null,{pan:false});
  c.open(row('mira'));
  eq([c.mode,c.railAgentFilter,search('budget')],['','mira',['n1','m1','f1']],'picking the agent found opens that row');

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

  c.RoomScope.setRoom(lab,{pan:false});
  eq(names(),['NOVA','MIRA'],'a selected room lists its own crew and the Overseer');
  station.assignDesk(station.addProp({t:'desk',x:28,y:2}).id,'finn');c.RoomScope.sync();
  eq(names(),['NOVA','MIRA','FINN'],'and who moves in shows at once');

  // WHOSE CHAT IT IS (12-24): the box covers everyone, and a hit said only "title match". The small line names it as the chat's own row does.
  c.RoomScope.setRoom(null,{pan:false});
  c.agents.get('mira').color='#6fb3bf';
  W.init({generalId:'n1',activeId:'n1',workstreams:[['n1','agent',null,'we need cocoa'],['m1','mira','Cocoa prices',''],['f1','finn','Shopping','buy <cocoa> today'],['g1','agent','Cocoa club',''],['g2','finn','Cocoa for two','']]
    .map(([id,agentId,title,said])=>({id,agentId,title,kind:'chat',conversationMode:id[0]==='g'?'group':undefined,history:said?[{role:'user',content:said}]:[]}))});
  c.GroupChat.membersOf=id=>({g1:['agent','finn','mira'],g2:['mira','finn']}[id] || []);
  c.U.esc=s=>String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;');
  search('cocoa');
  const line=x=>id('ws-search-results').children.find(n=>n.dataset.id===x).querySelector('small');
  eq(['m1','f1','g1','g2','n1'].map(x=>line(x).textContent),
    ['MIRA · in the title','FINN · buy <cocoa> today','NOVA, MIRA+1 · in the title','FINN, MIRA · in the title','General · we need cocoa'],
    'every chat found says whose it is: the agent, the members of a group as in its row, or General');
  eq([/#6fb3bf/.test(line('m1').querySelector('span').getAttribute('style')||''),line('f1').querySelector('span').getAttribute('style')||'',line('n1').querySelector('span')],[true,'',null],
    'the name has the agent’s own colour, and none where there is no colour or no agent');
  c.agents.delete('finn');search('cocoa');
  eq(line('f1').textContent,'finn · buy <cocoa> today','an agent who has left is named as the row names it');
}

// The name shares the line with the words, so no row grows: one line for a title, three at most for the text (it could take four).
{
  const rail=readFrontendFile('css/crew-rail.css'), metal=readFrontendFile('css/crew-metal.css');
  ok(/\.cf-searching #cf-stack \.ws-search-hit:not\(\[data-match=title\]\) small \{\s*display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:3;/.test(rail)
    && !/\.ws-search-hit small \{[^}]*white-space:normal/.test(rail) && !/& b, & small \{ display: block/.test(metal),'what does not fit ends in an ellipsis');
}

// The room key stays in reach while you search, so the room that limits the list can be seen and changed.
const css=readFrontendFile('css/crew-rail.css');
const hidden=[...css.matchAll(/([^{}]+)\{display:none!important;\}/g)].map(m=>m[1]).join(',');
ok(/#left\.cf-browse \[data-cf=projects\]/.test(hidden) && !/cf-browse[^,]*(?:data-cf=rooms|cf-rooms)/.test(hidden),
  'search hides the Projects key and nothing about rooms');
report('crew-search');
