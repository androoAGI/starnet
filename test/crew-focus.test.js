'use strict';
/* Cross-surface invariants use the production Workstreams message projection. */
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const {ok,eq,report}=require('./_assert.js');
const Workstreams=require('../frontend/app/workstreams.js');
const load=(file,name,ctx)=>vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../frontend/app',file+'.js'),'utf8')+'\n'+name,ctx);
// A new demo saves selectable skin IDs. Existing demo saves used sprite
// folders, which must resolve to the same faces without doubling the picker.
const skins=load('data-shim','DATA.SKINS',{});
const {doc}=require('../dev/seed-rooms-proto').buildStation('test/model').save;
const roster=[doc.agent,...doc.agents];
const picks=Object.keys(skins);
eq(roster.map(a=>a.skin),['blank','blank_amber','blank_blue','astronaut','blank_green','alien'],'demo crew identity');
for(const {skin} of roster) {
  ok(picks.includes(skin),'selectable skin '+skin);
  const set=skins[skin].set;
  ok(skins[set]===skins[skin] && !picks.includes(set),'legacy portrait without duplicate '+skin);
}
const calls=[];
const env={
  Workstreams,
  GoalLoop:{stepOfTurn:t=>t.continuation?'Review progress':null},
  App:{
    railRowState:w=>({busy:!!w.busy,status:w.busy?'Working':''}),
    railReceipt:w=>Workstreams.latestVisibleMessage(w)?.content,
    sessionDisplayName:w=>w.title, railRelTime:()=> '4m'
  },
  NeedsYou:{lineOf:q=>q.what,openKey:key=>calls.push(key)},
  Chat:{
    openFile:(...args)=>calls.push(args),fileBlobUrl:(...args)=>calls.push(args),
    openLightbox:load=>load()
  },
  Channels:{runIdOf:()=>live,peek:()=>({toolEvents:events})},
  ToolWords:require('../frontend/app/toolwords.js')
};
const C=load('contextstrip','ContextStrip',env);
let live=null, events=[];
const prompt={role:'user',content:'Design three posters.'}, reply={role:'assistant',sourceRunId:'now',content:'Prints are ready.',projectRoot:'E:/original'};
const w={id:'etsy',title:'Posters',agentId:'luna',projectRoot:'D:/changed',runIds:['old','now'],
  history:[{role:'user',content:'hidden prompt',hidden:true},{role:'user',content:'hi'},prompt,reply,{role:'assistant',content:'trace',internal:true}],
  deliverables:[
    {runId:'old',kind:'image',title:'stale.svg',t:12},
    {runId:'now',kind:'image',title:'current.svg',t:3},
    {runId:'now',kind:'file',title:'report.md',agentId:'sage',t:1},
    {runId:'now',kind:'file',title:'standalone.txt',agentId:'kai',root:'C:/exact',t:2},
    {runId:'now',kind:'link',title:'never',t:13}
  ]};
const model=()=>C.model(w,[]);
eq(model().goal,prompt.content,'original meaningful user request');
eq(model().reply,reply.content,'no internal trace');
eq(model().files.map(f=>[f.path,f.aid,f.root]),[['current.svg','luna','E:/original'],['standalone.txt','kai','C:/exact'],['report.md','sage','']],'writer and run own path resolution');
eq(C.detail(w,[]),'current.svg · 4m','most recent file in the correct run');
model().files.forEach(C.open);
eq(calls,[['current.svg','luna','E:/original'],['standalone.txt','kai','C:/exact'],['report.md','sage',undefined]],'the same target opens from the header');
ok(!C.visual('poster.html'),'HTML is never inserted as a live thumbnail');
const casual={...w,history:[{role:'user',content:'Hello'},reply],deliverables:[]};
ok(!C.model(casual,[]).visible,'no permanent header on casual chats');
const ongoing={...w,history:[{role:'user',content:'Do not disclose raw prompt',continuation:true},reply]};
eq(C.model(ongoing,[]).goal,'Review progress','only the public goal-loop step');
const long={...w,history:[prompt,reply,prompt,reply,prompt,reply],deliverables:[]};
ok(C.model(long,[]).visible,'context survives a long thread with no files');
const ask={wsId:w.id,kind:'question',key:'q2',what:'Which size?'};
eq(C.detail(w,[{...ask,wsId:'other'}]),'current.svg · 4m','unrelated prompts stay separate');
w.busy=true;
eq(model().files,[],'connecting does not show last attempt');
eq(model().reply,'','never claim previous reply during a new run');
events=[{t:'call',callId:7,name:'fs_write'}];
live='now';
eq(C.detail(w,[]),'Writing','active call');
eq(C.detail(w,[ask]),'Which size?','question wins over tool');
C.review(ask);eq(calls.at(-1),'q2','review goes to native prompt');
events.push({t:'result',callId:7});
eq(C.detail(w,[]),'Working','finished tool is removed');
events.push({t:'call',callId:8,name:'agy_execute'});
eq([C.detail(w,[]),model().live],['Running','Running'],'Crew session detail and context share the ACP verb');
events.push({t:'result',callId:8});
ok(model().files[0].live,'live thumbnail scope');
w.busy=false;
ok(!model().files[0].live,'final thumbnail is refetched');
for (const [runId,agentId] of [['old','luna'],['now','kai']]) C.remember('check',{runId,agentId,passed:true});
eq(model().check,undefined,'verification needs exact agent and run');
C.remember('check',{runId:'now',agentId:'luna',passed:false});
C.remember('goal',{runId:'now',agentId:'luna',objective:'Rework the colors'});
eq([model().check,model().goal],[false,'Rework the colors'],'failed check and latest objective');
C.forget(new Set(['now']));
eq([model().check,model().goal],[undefined,prompt.content],'deletion clears contextual facts');
// Drive the COMMS disclosure through its real render and delegated clicks.
{
  const store=new Map(), localStorage={getItem:k=>store.get(k),setItem:(k,v)=>store.set(k,v)};
  const strip={classList:{toggle(){}},setAttribute(){},contains:()=>false,querySelectorAll:()=>[],replaceChildren(){this.innerHTML='';}};
  const log={before(){},addEventListener(){},scrollHeight:200,
    get clientHeight(){return strip.innerHTML?.includes('cf-open')?60:80;},
    get scrollTop(){return Math.min(this.top??120,this.scrollHeight-this.clientHeight);},set scrollTop(y){this.top=y;}};
  const document={getElementById:()=>log,createElement:()=>strip};
  let active=w;
  const mount=()=>load('contextstrip','ContextStrip',{...env,document,localStorage,
    U:{bus:{on(){}},esc:s=>s},CrewRail:{sync(){}},Workstreams:{...Workstreams,activeId:()=>active.id}});
  const click=action=>strip.onclick({target:{closest:()=>({dataset:{action}})}});
  const shown=text=>strip.innerHTML.includes(text);
  let view=mount();
  view.render(w,[]);
  eq(log.scrollTop,140,'a late request display preserves the latest line for a reader at the bottom');
  ok(shown('aria-expanded="true"') && shown(prompt.content) && shown('current.svg') && shown('report.md'),'one disclosure reveals request and all current files');
  click('goal');
  ok(shown('aria-expanded="false"') && shown('3 files') && !shown(prompt.content) && !shown('cf-open'),'folding hides prompt and thumbnails together');
  view=mount();
  view.render(w,[]);
  ok(shown('aria-expanded="false"'),'COMMS remembers the folded layout on reload');
  view.remember('check',{runId:'now',agentId:'luna',passed:false});
  view.render(w,[ask]);
  ok(shown('Which size?') && shown('data-action="review"') && shown('Check failed'),'actionable requests and failures stay visible while folded');
  click('review');
  eq(calls.at(-1),'q2','review still targets the pending question');
  active={...casual,id:'other',deliverables:[w.deliverables.find(f=>f.title==='standalone.txt')]};
  view.render(active,[]);
  ok(shown('1 file') && !shown('standalone.txt'),'a file without a meaningful first request can unfold');
  log.scrollTop=23;
  click('goal');
  eq(log.scrollTop,23,'expanding never forces a reader back to the bottom');
  ok(shown('standalone.txt') && !shown('current.svg'),'expansion uses the current session');
  click('file0');
  eq(calls.at(-1),['standalone.txt','kai','C:/exact'],'expanded file keeps its own writer and folder');
  active={...casual,id:'casual',runIds:['greeting']};
  view.render(active,[]);
  ok(strip.hidden,'no disclosure on a short chat without context');
  // A group keeps its question above the message box (12-25: the strip said the same question a second time under it).
  const at=(top,bottom)=>({getBoundingClientRect:()=>({top,bottom,height:bottom-top})}), log2=document.getElementById;
  let who=at(610,640);
  document.getElementById=id=>id==='gc-tray'?{...at(600,850),querySelector:s=>/gc-q-who/.test(s)?who:null}:log2(id);
  active={...casual,id:'team',runIds:['greeting']};
  const waits=[{key:'group:team',kind:'group',wsId:'team',what:'has a question waiting'}];
  view.render(active,waits);
  ok(strip.hidden,'a group question in view is not asked a second time in the strip');
  who=at(900,930);
  view.render(active,waits);
  ok(!strip.hidden && shown('has a question waiting') && shown('data-action="review"'),'one scrolled out of view still leads there');
  document.getElementById=log2;
}
// The speaker shortcut is only a second door into a verified run's own
// receipt. A successful outcome can still carry a warning: leave that visible.
{
  const Dom=require('./helpers/page-dom.js'), {document}=Dom.page('<div id="chat-panel"><div id="comms-title"></div><div id="chat-log"></div><div id="cf-context"></div></div>');
  document.createComment=document.createComment || (()=>document.createTextNode(''));
  const log=document.getElementById('chat-log'), html=h=>{const t=document.createElement('div');t.innerHTML=h;return t.children[0];};
  let observe;
  const view=load('contextstrip','ContextStrip',{...env,document,U:{bus:{on(){}}},CrewRail:{sync(){}},
    MutationObserver:class {constructor(fn){this.fn=fn;} observe(n){if(n===log)observe=this.fn;}}
  });
  try {view.render(null,[]);} catch (_) {/* the strip itself is drawn above; here only its watch over the log counts */}
  const words=(run,more='')=>html('<div class="cmsg agent'+more+'"><span class="cmsg-head"><span class="who">LUNA</span></span><span class="body">words</span>'+(run?'<button class="cmsg-repeat" data-source-run-id="'+run+'"></button>':'')+'</div>');
  // a run as chat.js leaves it: its receipt and fold under the last words, the fold bound to the receipt
  const receipt=(run,sum)=>{const card=html('<div class="comms-presence resolved cp-succeeded tone-ok has-fold" data-run-id="'+run+'"><span class="cp-sum">'+sum+'</span></div>');
    const fold=html('<div class="run-fold"><div class="run-telemetry"><div class="rt-run"></div></div></div>');fold.hidden=true;
    card.addEventListener('click',()=>{fold.hidden=!card.classList.toggle('open');});return [card,fold];};
  const start=(rows,run,sum)=>{log.replaceChildren(html('<div class="cmsg user"><span class="body">ask</span></div>'),...rows);const [card,fold]=receipt(run,sum);log.append(card,fold);observe([{addedNodes:[card,fold],removedNodes:[]}]);
    return {card,fold,key:()=>log.querySelector('.cf-run'),order:()=>[...log.children].map(n=>n.className.split(' ')[0]).join()};};
  const DONE='■ RUN COMPLETE · 2s · 3 steps';
  ok(!start([words('one')],'other',DONE).key(),'a nearby run cannot borrow a different reply');
  ok(!start([words('one')],'one','■ RUN COMPLETE — VERIFICATION REQUIRED').key(),'verification warnings stay visible');
  const first=words(''), last=words('one',' ts-repeat'), r=start([first,last],'one',DONE), key=r.key();
  ok(key && key.closest('.cmsg')===first && r.card.classList.contains('cf-linked'),'an answer in several paragraphs keeps its shortcut in the one speaker line it shows');
  observe([{addedNodes:[r.fold],removedNodes:[r.card,r.fold]}]);
  eq([log.querySelectorAll('.cf-run').length,r.key()===key],[1,true],'moving a receipt does not duplicate the shortcut');
  // 0.17, C8: the tip says it at a glance, also when the numbers land after the answer
  r.fold.querySelector('.rt-run').dataset.model='test/alpha';
  key.dispatchEvent(Dom.event('pointerover'));
  eq([key.getAttribute('data-tip'),key.getAttribute('aria-label')],['2s · 3 steps · test/alpha','LUNA · Run details · 2s · 3 steps · test/alpha'],'the tip says time, steps and model');
  const before=r.order();
  key.click();
  ok(!r.fold.hidden && key.getAttribute('aria-expanded')==='true','speaker opens the existing run fold');
  eq([...first.children].map(n=>n.className.split(' ')[0]).slice(0,3),['cmsg-head','comms-presence','run-fold'],'directly under the speaker line, not at the far end of the answer');
  observe([{addedNodes:[],removedNodes:[r.card,r.fold]}]);
  ok(r.key()===key,'opening it does not cost the shortcut');
  key.click();
  eq([r.fold.hidden,key.getAttribute('aria-expanded'),r.order()],[true,'false',before],'pressing again closes it and puts everything back where it was');
  key.click();r.card.click();
  eq([r.fold.hidden,key.getAttribute('aria-expanded'),r.order()],[true,'false',before],'closing the receipt itself syncs the speaker');
  key.click();first.classList.add('ts-repeat');key.click();const top=words('');log.insertBefore(top,first);
  observe([{addedNodes:[r.fold],removedNodes:[]}]);
  ok(key.closest('.cmsg')===top,'when the run settles into one text the shortcut goes to the speaker line that is left');
  observe([{removedNodes:[r.card],addedNodes:[]}]);ok(r.key(),'a receipt still in the log keeps it');
  r.card.remove();observe([{removedNodes:[r.card],addedNodes:[]}]);
  ok(!r.key(),'removing the receipt removes the shortcut');
}
// One "Turn into workflow" for each finished job, at the end of its last words (0.17, C9).
{
  const Dom=require('./helpers/page-dom.js'), {document}=Dom.page('<div id="log"></div>'), log=document.getElementById('log'), {functionSourceIn}=require('./helpers/source.js');
  const button=new Function('document','clean',functionSourceIn(fs.readFileSync(path.join(__dirname,'../frontend/app/repeatwork.js'),'utf8'),'chatButton')+'\nreturn chatButton;')(document,s=>String(s||'').trim());
  const put=(run,text)=>{const d=document.createElement('div');d.className='cmsg agent';d.textContent=text;log.append(d);button(d,{id:'w',title:'t'},{sourceRunId:run},text);};
  put('one','I will check the folder first.');put('one','Writing it now.');put('one','The note is saved.');put('two','Another job.');
  eq([...log.children].filter(d=>d.querySelector('.cmsg-repeat')).map(d=>d.firstChild.textContent),['The note is saved.','Another job.'],'an answer handed back in pieces has one key, under the last');
}
// Exercise the real disclosure helpers. Pixel positions are checked live.
const {functionSourceIn,readFrontendFile}=require('./helpers/frontend-source');
const railSource=readFrontendFile('app/crewrail.js');
// Once the station adopts a title, the 1 s rail ticker and the Crew repaint
// must agree on the preview, including a pointer resting on an open tip.
{
  const tip='Etsy posters — botanical.svg · 4m', card={textContent:tip,hidden:false};
  const attrs={'data-tip':tip,'aria-describedby':'station-tip'};
  const item={
    dataset:{id:'etsy'}, classList:{contains:()=>false},querySelector:()=>null,
    hasAttribute:k=>k in attrs,getAttribute:k=>attrs[k],setAttribute:(k,v)=>{attrs[k]=v;}
  };
  const game={classList:{contains:()=>true}};
  const tick=vm.runInNewContext(functionSourceIn(readFrontendFile('app/app.js'),'updateRailLive')+'\nupdateRailLive',{
    el:id=>id==='station-tip'?card:game,document:{querySelectorAll:()=>[item]},
    railPendingIds:()=>[],railAttentionKey:'',railView:'sessions',CrewRail:{sync(){},nested:()=>true},
    Workstreams:{activeId:()=>'',get:id=>({id})},railRowState:()=>({}),
    rowClass:()=>'ws-row',railRowLabel:()=>'Etsy posters session',railRowTip:()=>'Etsy posters'
  });
  tick();
  eq([attrs['data-tip'],card.textContent],[tip,tip],'a heartbeat preserves the adopted file preview');
  const repaint=vm.runInNewContext(['setText','chatTip','setChatTip'].map(n=>functionSourceIn(railSource,n)).join('\n')+'\nsetChatTip',{
    $:id=>id==='station-tip'?card:null,Tooltip:require('../frontend/app/tooltip.js')
  });
  repaint(item,'Etsy posters','Writing');
  tick();
  eq([attrs['data-tip'],card.textContent],['Etsy posters — Writing','Etsy posters — Writing'],'live detail replaces the file');
  repaint(item,'Etsy posters','');
  eq(card.textContent,'Etsy posters','empty detail clears the stale preview');
  ok(!('title' in attrs),'the station never recreates an adopted native tooltip');
}
const railFns=['setText','fold','reserveEnd','holdRow'].map(n=>functionSourceIn(railSource,n)).join('\n');
const stack={scrollTop:309,clientHeight:465,scrollHeight:774,style:{setProperty(k,v){this[k]=v;}}};
const rail=vm.runInNewContext(railFns+'\n({fold,holdRow,reserveEnd})',{
  size:'',cols:3,shelf:false,flat:()=>false,dress(){},stack,tail:0,held:null,focused:null,expanded:new Set(['sage']),drawers:new Map([['sage',{root:{offsetHeight:70}}]])
});
// A press on the actions button must never arm the row drag.
{
  const events={}, list={dataset:{},contains:()=>true,addEventListener:(key,fn)=>{events[key]=fn;}};
  const order=require('../frontend/app/crew-order.js');
  order.wire(list,{busy:()=>false});
  const row={}, button={closest:selector=>selector==='.crew-row'?row:selector==='button'?button:null};
  for(const pointerType of ['mouse','touch']) events.pointerdown({target:button,button:0,pointerType});
  ok(!order.justDragged(),'menu presses leave the row at rest');
}
// The Overseer's role is stable when the room filter changes or the rail repaints.
{
  const role=require('../frontend/app/railicons.js');
  const mark=vm.runInNewContext(functionSourceIn(railSource,'markOverseer')+'\nmarkOverseer',{
    document:{createElement:()=>({dataset:{},kids:[],setAttribute(k,v){this[k]=v;},append(...n){this.kids.push(...n);}})},RailIcons:role
  });
  // The name and its crown go into one wrapper, put where the name stood.
  const wraps=[], crowns=[], label={before:node=>wraps.push(node)};
  const row={dataset:{agentId:'nova'},setAttribute(k,v){this[k]=v;},
    querySelector:s=>s==='.crew-nm'?label:wraps[0]?.kids.find(k=>k.className==='cf-crown')};
  mark(row);
  ok(!wraps.length,'a specialist never gets the Overseer crown');
  row.dataset.agentId='agent';mark(row);mark(row);
  crowns.push(...wraps.flatMap(w=>w.kids.filter(k=>k!==label)));
  ok(wraps.length===1 && wraps[0].kids[0]===label && crowns.length===1 && crowns[0].innerHTML.includes('<path') && crowns[0]['aria-hidden']==='true','one decorative crown beside the name');
  const describe=vm.runInNewContext(functionSourceIn(railSource,'describe')+'\ndescribe',{}), said=[];
  const spoken=id=>{const a={}, r={dataset:{agentId:id},getAttribute:k=>a[k]??null,setAttribute(k,v){said.push(v);a[k]=v;},removeAttribute(k){delete a[k];}};return [r,a];};
  const [lead,leadHas]=spoken('agent');describe(lead,'2 waiting for you');describe(lead,'2 waiting for you');
  ok(/Overseer/.test(crowns[0].dataset.tip) && leadHas['aria-description']==='Station Overseer. Available in every room. 2 waiting for you' && said.length===1,'the role is explained on hover and to screen readers, with what the folded card keeps, written once');
  const [plain,plainHas]=spoken('nova');describe(plain,'3 new');describe(plain,'');
  ok(!('aria-description' in plainHas),'an agent with nothing inside says nothing extra');
}
// Session Overview stays distinguishable from the compact room filter.
const icons=require('../frontend/app/railicons.js');
const overviewIcon=icons.svg('sessions');
ok(overviewIcon.includes('<rect ') && !overviewIcon.includes('undefined') &&
  ['grid','chat','monitor'].every(key=>overviewIcon!==icons.svg(key)),'session windows are distinct from rooms, chat and computer');
ok(railSource.includes("bench.innerHTML=RailIcons.svg('sessions');") && railSource.includes("['bench','sessions']"),'icon-only drawer key matches the agent menu');
ok(railSource.includes("button('bench','Session Overview')") && railSource.includes("'Session Overview for '+name(id)"),'one name in the menu and on the drawer key');
// An open drawer can belong to someone other than the selected agent.
{
  const opened=[], tools={contains:b=>b.menu};
  const click=vm.runInNewContext(functionSourceIn(railSource,'click')+'\nclick',{
    historyDecision:()=>false,tools,menuAgent:'kai',current:()=>'luna',closeActions(){},sync(){},overview:id=>opened.push(id)
  });
  for(const menu of [false,true]) {
    const target={menu,dataset:{cf:'bench'},closest:s=>s==='.cf-drawer'&&!menu?{dataset:{owner:'nova'}}:null};
    click({target:{closest:()=>target}});
  }
  eq(opened,['nova','kai'],'Session Overview follows its drawer or menu owner, never an unrelated active chat');
}
{
  const opened=[], linked=new Map([['v',{need:'ask:q'}]]);
  const go=vm.runInNewContext(functionSourceIn(railSource,'historyDecision')+'\nhistoryDecision',{
    mode:'',drawers:new Map([['nova',{linked}]]),openChatItem:(id,item)=>opened.push([id,item.need])
  });
  for (const menu of [true,false]) {
    const row={dataset:{id:'v'},closest:()=>({dataset:{owner:'nova'}})};
    const target={closest:sel=>sel.includes('.ws-kebab')?menu:row};
    go({target,preventDefault(){},stopPropagation(){}});
  }
  eq(opened,[['nova','ask:q']],'history opens the exact question and leaves session actions alone');
}
// A stale expanded filter cannot conceal the search row on a single-room station.
const choices={hidden:false},caption={},trigger={
  querySelector:()=>caption,classList:{toggle(k,v){this[k]=v;}},
  setAttribute(k,v){this[k]=v;}
};
let roomList=[{id:'one',name:'Design'}], activeRoom='one';
const paintRooms=vm.runInNewContext(['setText','paintRooms'].map(n=>functionSourceIn(railSource,n)).join('\n')+'\npaintRooms',{
  rooms:choices, RoomScope:{rooms:()=>roomList,activeRoomId:()=>activeRoom},
  menu:{querySelector:()=>trigger},roomKey:null,esc:s=>s
});
paintRooms();
ok(trigger.hidden && choices.hidden,'one room hides both the key and the open list');
roomList.push({id:'two',name:'Research'});
activeRoom=null;
paintRooms();
eq([trigger.hidden,caption.textContent,trigger['aria-expanded']],[false,'All rooms','false'],'room picker without a text arrow');
ok((choices.innerHTML.match(/data-cf="rename-room"/g)||[]).length===2 && !choices.innerHTML.includes('Room settings for All rooms'),'only real rooms have settings');
ok(choices.innerHTML.includes('aria-label="Room settings for Research" data-tip="Room settings"'),'the room pencil identifies its room and opens settings');
activeRoom='two';choices.hidden=false;
paintRooms();
eq([caption.textContent,trigger.classList['cf-scoped'],trigger['aria-expanded']],['Research',true,'true'],'current room and scope are explicit');
rail.holdRow('other');
eq(stack.style['--cf-tail'],undefined,'opening another agent never nudges the list');
rail.holdRow('sage');
eq(stack.style['--cf-tail'],'70px','bottom agent stays under pointer during collapse');
stack.scrollTop-=30;
rail.reserveEnd();
eq(stack.style['--cf-tail'],'40px','scrolling up releases only unused space');
stack.scrollHeight-=30;stack.scrollTop=0;
rail.reserveEnd();
eq(stack.style['--cf-tail'],'0px','no permanent empty space');
const rows=['','','','','.sel','.working','.needsyou','.ws-pin','.unseen','.failed',':focus-within','.ws-runs'].map(kind=>({
  dataset:{},matches:q=>!!kind && q.includes(kind),querySelector:q=>!!kind && q.includes(kind),
  classList:{toggle(k,flag){if(k==='cf-older')this.folded=flag;}}
}));
const group={page:{querySelectorAll:()=>rows},feed:{childElementCount:0},plus:{},more:{setAttribute(k,v){this[k]=v;}}};
rail.fold(group);
eq(rows.map((r,i)=>r.classList.folded?i:-1).filter(i=>i>=0),[3],'only older quiet chats fold away');
eq(group.more.textContent,'Show 1 more','older count excludes live, unread, selected, focused and pinned chats');
group.full=true;rail.fold(group);
ok(rows.every(r=>!r.classList.folded),'older chats open in place');
{ // a chat that wears a word (Review) while its agent is folded keeps its place when the agent is opened
  rows.forEach((r,i)=>{r.dataset=i%2?{session:'c'+i}:{id:'c'+i};});
  group.full=false;group.tags=new Map([['c3','Review']]);rail.fold(group);
  eq(rows.map((r,i)=>r.classList.folded?i:-1).filter(i=>i>=0),[],'a waiting chat is never folded away');
  group.tags=new Map([['c9','Review']]);rail.fold(group);
  eq(rows.map((r,i)=>r.classList.folded?i:-1).filter(i=>i>=0),[3],'a quiet one still is');
}
{ // "1 archived" shows the archived chats at once, never behind "Show 61 more" as well (0.17.0 against 0.16.0)
  rows[1].matches=q=>q.includes('.archived');rows[3].matches=q=>q.includes('.archived');
  group.full=false;group.tags=null;rail.fold(group);
  ok(!rows[3].classList.folded,'an archived chat someone asked for is on the screen');
}
{ // the keyboard: Tab never lands on a folded chat, and walking into the folded part shows it before the focus moves (Codex OV3)
  const make=i=>({tabIndex:i===8?0:-1,dataset:{id:'k'+i},matches:()=>false,querySelector:()=>null,closest:()=>({dataset:{owner:'sage'}}),
    classList:{toggle(k,flag){this[k]=flag;},contains(k){return !!this[k];}}});
  const long=Array.from({length:10},(_,i)=>make(i));
  const d={page:{querySelectorAll:()=>long},feed:{childElementCount:0},plus:{},more:{setAttribute(){}}};
  const walk=vm.runInNewContext(['setText','fold','reach'].map(n=>functionSourceIn(railSource,n)).join('\n')+'\n({fold,reach})',{size:'',cols:3,shelf:false,flat:()=>false,dress(){},drawers:new Map([['sage',d]])});
  walk.fold(d);
  eq([long.findIndex(r=>r.tabIndex===0),long.filter(r=>r.classList['cf-older']).length],[0,7],'the one row Tab enters by is a row on the screen');
  walk.reach(long[1]);eq(!!d.full,false,'a row on the screen unfolds nothing');
  walk.reach(long[9]);eq([d.full,long.some(r=>r.classList['cf-older'])],[true,false],'a folded row is shown before it takes the focus');
  const app=readFrontendFile('app/app.js');
  ok(/CrewRail\.reach\(target\);[^\n]*\n\s*target\.focus\(\);/.test(app),'the list walk asks for that first');
  // a press puts the focus on a row that is not the Tab stop: walking on from there leaves ONE stop, and folding again never hides it (H8)
  const step=/const target = items\[next\];[\s\S]*?target\.focus\(\);/.exec(app)[0]+'}';
  const four=Array.from({length:4},(_,i)=>({...make(i),tabIndex:i===2?0:-1,focus(){this.focused=true;}}));
  vm.runInNewContext(step,{items:four,next:3,li:four[0],railFocusId:null});
  eq([four.map(r=>r.tabIndex),!!four[3].focused],[[-1,-1,-1,0],true],'walking from a pressed row leaves one Tab stop');
  long.forEach((r,i)=>{r.tabIndex=i===1||i===9?0:-1;});d.full=false;walk.fold(d);
  eq(long.map(r=>r.tabIndex).map((t,i)=>t===0?i:-1).filter(i=>i>=0),[1],'a second stop that folds away is gone');
  long.forEach((r,i)=>{r.tabIndex=i===9?0:-1;});walk.fold(d);
  eq(long.map(r=>r.tabIndex).map((t,i)=>t===0?i:-1).filter(i=>i>=0),[0],'the only stop moves to the first row on the screen');
  // the one-second beat rewrites a row's classes: it must not unfold sixty chats and fold them again every second
  ok(/li\.classList\.contains\('cf-older'\) \? ' cf-older' : ''\); if \(li\.className !== cls\)/.test(app),'the beat keeps a folded row folded');
}
ok(/@media \(hover: hover\) \{ &:is\(\[data-id\],\[data-cf=pinned\]\) > \.ws-dot:is\(\.working,\.connecting\) ~ \.cf-state \{ display: none !important; \}/.test(require('fs').readFileSync(require('path').join(__dirname,'../frontend/css/crew-metal.css'),'utf8')),
  'a working chat shows its clock alone: its word and its clock share one place');
{
  const s={id:'s',title:'Shop',agentId:'luna',runIds:['run'],lastRunOk:true,lastRunReason:'succeeded',lastActiveAt:23,unread:true};
  const file={...s,id:'print',title:'Print',deliverables:[{kind:'file',runId:'run',title:'print.svg'}]};
  const live={...s,id:'current',busy:true};
  const session=[s,file,live,{...s,id:'quiet',unread:false}];
  const ask={key:'ask:q',kind:'question',aid:'luna',wsId:'s',what:'Which size?'};
  const ctx={RunOutcome:require('../frontend/app/runoutcome'),Workstreams:{unread:w=>w.unread,get:id=>session.find(w=>w.id===id),homeOf:id=>id},
    App:{sessionDisplayName:w=>w.title,railHasAgent:(w,id)=>w.agentId===id,railRowState:w=>({busy:w.busy,dot:'ws-dot working'})},
    ContextStrip:{detail:w=>w.title}, NeedsYou:{kindLabel:q=>q.kind},
    RoomScope:{displayId:r=>r,strictlyInRoom:()=>false,showsAgent:()=>true},Channels:{runIdOf:()=>'run'}};
  const activity=load('crewactivity','CrewActivity',ctx);
  const rows=(opts={})=>activity.collect({agents:['agent','luna','orion'],sessions:session,needs:[ask],jobs:[],...opts});
  const list=rows().get('luna');
  eq(list.map(i=>i.state),['needs','working','ready'],'question outranks current work and a new file, one row per decision');
  // A PINNED CHAT STAYS IN SIGHT (12-24): 0.16.0 kept it on top of every list; under a closed agent it had no row anywhere.
  {
    const kept=x=>activity.rest(rows({needs:[],sessions:[{...s,unread:false},{...live},{...s,id:'pin',title:'Rent',unread:false,pinned:true,...x}]}).get('luna'),null).map(i=>[i.wsId,i.state]);
    eq([kept({}),kept({archived:true}),kept({pinned:false})],[[[live.id,'working'],['pin','read']],[[live.id,'working']],[[live.id,'working']]],'a read chat has a row while it is pinned, and none once archived or unpinned');
  }
  eq(rows({needs:[]}).get('luna').find(i=>i.wsId==='s').state,'new','an unread message alone proves no result');
  for(const lastRunReason of [undefined,'blocked','cut_short','asked']) {
    const list=rows({needs:[],sessions:[{...file,lastRunReason}]}).get('luna');
    eq(list[0].state,'new','an older success flag and a file cannot prove this run succeeded');
  }
  eq(rows({needs:[{...ask,key:'no-chat',wsId:null,aid:null}]}).get('agent')[0].need,'no-chat','station decisions stay accessible');
  const job={key:'j',agentId:'orion',state:'working',roomId:'lab',runId:'run',wsId:'current'};
  const both=rows({jobs:[job]});
  eq(both.get('orion')[0].job,'j','show the current operator');
  ok(!both.get('luna').some(x=>x.wsId==='current'),'job and its receipt appear once');
  ok(!rows({scope:'design',jobs:[job]}).has('orion'),'remote assignment cannot spread jobs into a different room');
  ok(!rows({scope:'design',sessions:[]}).size,'another room cannot leak a question');
  const shared=rows({needs:[ask,{...ask,key:'ask:b'}],jobs:[{...job,wsId:'s',state:'needs'}]});
  eq(shared.get('orion')[0].job,'j','a separate held job survives a chat question');
  const heldJob={...job,wsId:'s',state:'needs',held:true};
  eq(rows({needs:[{key:'held:j',kind:'held',aid:'orion',what:'waits'}],jobs:[heldJob]}).get('orion').filter(x=>x.state==='needs').map(x=>x.job),['j'],'a held job is one row, though NEEDS YOU lists it too');
  const second=activity.page(shared.get('luna'),{...shared.get('luna')[1],slot:0});
  eq(second.rows.filter(x=>x.selected).map(x=>x.need),['ask:b'],'only the exact question stays selected');
  const p=activity.page(list);
  eq(p.rows.length,2,'two rows at rest');
  eq(p.more,'1 ready','the disclosure names what is folded');
  eq([activity.page(list,null,true).rows.length,activity.page(list,null,true).more],[3,'1 ready'],'overflow shows all outstanding work, under the same words');
  const news=n=>Array.from({length:n},(_,i)=>({key:'n'+i,state:'new'}));
  eq([activity.page([list[0],list[1],...news(12)]).more,activity.page(news(14)).more,activity.page([...news(2),list[1],list[2]]).more,activity.page(list.slice(0,2)).more],
    ['12 new','12 more new','2 more',''],'"12 new" only when every new chat is folded; a mix is just "more"; nothing folded says nothing');
  // One short word per wait, and only an ask on a timer beats.
  const waits=[{key:'b',kind:'build',aid:'luna',wsId:null,what:'built "Shop": keep or discard it',rail:{verb:'keep or discard',text:'Shop'}},
    {key:'a',kind:'approval',aid:'luna',wsId:null,what:'wants to run a command'},{key:'w',kind:'failed',aid:'luna',wsId:null,what:'did not finish'}];
  const labels={build:'Build to review',approval:'Approval',failed:'Work did not finish'};
  ctx.NeedsYou.kindLabel=q=>labels[q.kind] || q.kind;
  eq(rows({needs:waits,sessions:[]}).get('luna').map(r=>[r.need,r.tag,!!r.said,r.urgent]),
    [['b','Review',true,false],['a','Approval',false,true],['w','Unfinished',false,false]],'a build says Review once and keeps a steady lamp; a live ask keeps its own line and its beat');
  ctx.NeedsYou.kindLabel=q=>q.kind;
  // the open chat works, then asks: one row, still the selected one, and after the answer it is the chat's row again (0.17 list, the crew rows)
  const chatRow={key:'chat:s',wsId:'s',title:'S',state:'working'}, askRow=list.find(r=>r.need && r.wsId==='s'), openChat={...chatRow,slot:0};
  eq(activity.page([askRow],openChat).rows.map(r=>[r.key,!!r.selected]),[[askRow.key,true]],'the open chat is not listed twice while it asks');
  eq(activity.page([chatRow],openChat).rows.map(r=>[r.key,!!r.selected]),[['chat:s',true]],'answered: the chat works on in the same slot');
  const active={...list[1],slot:1};
  const after=activity.page([list[0],list[2]],active);
  eq(after.rows[1].wsId,'current','held until leaving after a completion');
  eq(after.rows[1].state,'read','no lingering working label');
  eq(activity.page([list[0],list[2]]).rows[1].wsId,'print','next outstanding file takes the slot');
  ok(!railSource.includes("button('needs',"),'no separate Crew inbox control');
}

/* THE DROP-DOWN (Andrew 12-22: "we need a better drop down for the sessions"). What it reveals unfolds below its key, so the key
   never leaves the pointer; a row that moves across it is the same element; every row says one word or its age. */
{
  const {fnBody}=require('./_assert.js');
  class El {
    constructor(){this.children=[];this.dataset={};this.attrs={};this.className='';this.textContent='';this.hidden=false;
      const on=new Set();this.classList={toggle:(k,f)=>f?on.add(k):on.delete(k),contains:k=>on.has(k)};}
    set innerHTML(html){this.children=[...html.matchAll(/<span class="([^"]*)"/g)].map(m=>Object.assign(new El(),{className:m[1],parent:this}));}
    get firstChild(){return this.children[0];}
    get isConnected(){return true;}
    setAttribute(k,v){this.attrs[k]=v;} removeAttribute(k){delete this.attrs[k];} getAttribute(k){return this.attrs[k];} hasAttribute(k){return k in this.attrs;}
    contains(n){return n===this || this.children.some(c=>c.contains(n));}
    remove(){if(this.parent){const p=this.parent;p.children.splice(p.children.indexOf(this),1);this.parent=null;}}
    insertBefore(n,ref){n.remove();this.children.splice(ref?this.children.indexOf(ref):this.children.length,0,n);n.parent=this;}
    focus(){doc.activeElement=this;}
    querySelector(s){return this.children.find(c=>'.'+c.className===s) || null;}
    insertAdjacentHTML(at,html){const n=new El();n.innerHTML=html;const p=at==='afterend'?this.parent:this,i=at==='afterend'?p.children.indexOf(this)+1:p.children.length;for(const c of n.children) c.parent=p;p.children.splice(i,0,...n.children);}
  }
  const doc={activeElement:null,createElement:()=>new El()};
  // a recruit joins below what a full crew shows: its card opens and comes into view, whatever room was chosen
  {const did=[], run=on=>{did.length=0;new Function('left','reveal','rowFor','requestAnimationFrame',fnBody(railSource,'function arrived(')+';arrived({id:"w9"},"zed");')
      ({classList:{contains:()=>on}},(w,a)=>did.push('open '+w.id+' '+a),id=>({scrollIntoView:o=>did.push('see '+id+' '+o.block)}),f=>f());return did.join();};
    ok(run(true)==='open w9 zed,see zed center','a recruit is shown in the crew list, card open');
    ok(run(false)==='','and without the crew list nothing is touched');
    // another room was chosen: going to every room folds the cards, and that has to happen before this one opens, not after
    const room={id:'lab'}, open=new Set(['old','keep']);
    const reveal=new Function('RoomScope','expanded','pins','drawers','stack','mode','back','choose','openCard','let scope="lab",anchor=1,tail=2;const keepShut=()=>{},uncover=()=>{};'+fnBody(railSource,'function rescope(')+fnBody(railSource,'function reveal(')+'return (w,a)=>{reveal(w,a);rescope();return scope;};')
      ({activeRoomId:()=>room.id,showsAgent:()=>!room.id,belongsToRoom:()=>true,setRoom(id){room.id=id;}},open,new Set(['keep']),new Map(),{style:{removeProperty(){}}},'',()=>{},()=>{},id=>open.add(id));
    eq([reveal({id:'w9'},'zed'),[...open]],['',['keep','zed']],'and its card is still open when the list is drawn');
    ok(/if\(!mode\) rescope\(\);/.test(railSource),'the drawing uses the same step');
    ok(/if \(ws && typeof CrewRail !== 'undefined'\) CrewRail\.arrived\(ws, id\);/.test(fnBody(readFrontendFile('app/app.js'),'function summonAgent(')),'recruiting asks for it, a helper made in the background does not');}
  // a row held after its news was read wears the chat's name of now, not the one it had when it was pressed
  {const names=load('crewactivity','CrewActivity',{Workstreams:{get:id=>id==='w'&&{id}},App:{sessionDisplayName:()=>'Prices in Boston'}});
    const was={key:'chat:w',wsId:'w',title:'new session',state:'new',slot:0};
    ok(names.page([],was).rows[0].title==='Prices in Boston','a renamed chat is renamed in its held row too');
    ok(names.page([],{...was,wsId:'gone'}).rows[0].title==='new session','a chat that is gone keeps the name it had');}
  const page=load('crewactivity','CrewActivity',{});
  const words=railSource.match(/const words=\{[^}]*\};/)[0];
  let clock='';
  const paint=new Function('document','CrewActivity','App','Workstreams','setText','setChatTip','rowFor','let anchor=null;'+words+fnBody(railSource,'function wordOf(')+
    fnBody(railSource,'function activityRows(')+'return activityRows;')(doc,page,{railRelTime:t=>t+'m',railRowState:()=>({busy:!!clock,meta:clock})},{get:id=>id==='live'?{id}:null},(n,v)=>{n.textContent=v;},(b,t)=>{b.tip=t;},()=>null);
  const d={root:new El(),page:new El(),more:new El(),bench:new El(),feed:new El(),rest:new El(),items:[],extra:false};
  const items=[{key:'q',state:'needs',title:'Shop',tag:'Review',said:true,detail:'keep or discard'},{key:'l',state:'working',title:'Prices',detail:'reading a page'},
    {key:'a',state:'new',title:'Brief',at:4},{key:'b',state:'new',title:'Plan',at:9}];
  const see=f=>f.children.map(b=>[b.dataset.activity,b.children[2].textContent,b.children[3].textContent]);
  paint(d,{id:'luna',items,open:false});
  eq([see(d.feed),d.rest.hidden,d.more.textContent,d.more.attrs['aria-expanded']],[[['q','Review',''],['l','Live','reading a page']],true,'2 new','false'],'at rest: two rows, one word each, then what is folded');
  ok(/needsyou filed/.test(d.feed.children[0].firstChild.className),'a build waiting for its review does not blink');
  {
    // A live chat wears its running clock, as its own row does; spoken, it is still "Live". An ask says which kind it is.
    const e={root:new El(),page:new El(),more:new El(),bench:new El(),feed:new El(),rest:new El(),items:[],extra:false};
    const asks=[{key:'y',state:'needs',urgent:true,title:'Clean',tag:'Approval',label:'Approval needed'},{key:'z',state:'working',title:'Prices',wsId:'live'}];
    const row=()=>[e.feed.children[1].children[2].textContent,e.feed.children[1].attrs['aria-label']];
    clock='1:14';paint(e,{id:'luna',items:asks,open:false});const first=row();
    clock='1:15';paint(e,{id:'luna',items:asks,open:false});
    eq([first,row(),/needsyou approval$/.test(e.feed.children[0].firstChild.className)],[['1:14','Prices · Live'],['1:15','Prices · Live'],true],'the clock runs in place and is not read out every second');
    clock='';paint(e,{id:'luna',items:[{...asks[0],tag:'Question',label:'Reply needed'},asks[1]],open:false});
    eq([row()[0],/needsyou reply$/.test(e.feed.children[0].firstChild.className)],['Live',true],'no clock yet: the word stands in for it, and a question has its own mark');
  }
  /* EVERY ROW THAT IS A CHAT HAS THE CHAT'S OPTIONS (Andrew 12-24: "I can no longer seem to hover over a session and delete it or access
     any options"). The short rows under a card had none: on his station that was every chat on the screen. */
  {
    const e={root:new El(),page:new El(),more:new El(),bench:new El(),feed:new El(),rest:new El(),items:[],extra:false};
    const has=()=>e.feed.children.map(b=>[b.dataset.activity,b.dataset.session || '',!!b.querySelector('.ws-kebab')]);
    paint(e,{id:'luna',items:[{key:'z',state:'working',title:'Prices',wsId:'live'},{key:'n',state:'needs',title:'Station',tag:'Review'}],open:false});
    eq(has(),[['z','live',true],['n','',false]],'a chat shows its options key, a wait that is no chat has none');
    paint(e,{id:'luna',items:[{key:'z',state:'working',title:'Prices',wsId:'gone'}],open:false});
    eq(has(),[['z','',false]],'a deleted chat takes the key with it');
    global.RailIcons={svg:n=>'<i>'+n+'</i>'};
    const pin=on=>{paint(e,{id:'luna',items:[{key:'z',state:'read',title:'Prices',wsId:'live',at:3,pinned:on}],open:false});const b=e.feed.children[0];return [!!b.querySelector('.ws-pin'),b.querySelector('.cf-detail').hidden];};
    eq([pin(true),pin(true),pin(false)],[[true,true],[true,true],[false,true]],'a pinned chat wears its pin, once, and sheds it');
    delete global.RailIcons;
  }
  d.extra=true;paint(d,{id:'luna',items,open:false});
  eq([see(d.feed).map(r=>r[0]),see(d.rest),d.rest.hidden,d.more.textContent,d.more.attrs['aria-expanded']],[['q','l'],[['a','4m',''],['b','9m','']],false,'2 new','true'],
    'open: the first rows and the key stay where they were, the rest unfolds under it with its age');
  const brief=d.rest.children[0];brief.focus();
  paint(d,{id:'luna',items:items.slice(1),open:false});
  ok(d.feed.children[1]===brief && doc.activeElement===brief,'a row that moves above the key is the same element and keeps the keyboard');
  paint(d,{id:'luna',items,open:true});
  eq([d.feed.children.length,d.rest.children.length,d.rest.hidden],[4,0,true],'with the agent open every separate row stands above its chats');
  ok(/more\.after\(rest\)/.test(railSource) && /page\.before\(feed\)/.test(railSource),'the tray reads rows, disclosure, then what it opened');
}

/* CLOSED IS CLOSED (Andrew 12-24: "Agent sessions also dont ever seem to collapse"). A closed card kept two chats and a "94 more" key
   under its head for as long as anything in it was unread or failed, which on a used station is always. */
{
  const {fnBody}=require('./_assert.js');
  const A=load('crewactivity','CrewActivity',{});
  const row=(key,state,more)=>({key,state,wsId:key,...more});
  const all=[row('q','needs'),row('w','working'),row('c','connecting'),row('f','failed'),row('r','ready'),row('n','new')];
  eq(A.rest(all,null).map(r=>r.key),['q','w','c'],'a card nobody touched shows live work and what waits, never results that are only new');
  eq(A.rest(all,{key:'n',wsId:'n'}).map(r=>r.key),['q','w','c','n'],'the chat being read keeps its place');
  eq([A.inside(all,all.slice(0,3)),A.inside(all,[]),A.inside([row('n','new'),row('r','ready')],[]),A.inside([],[])],
    [['failed','1 failed, 2 new'],['needs','1 waiting for you, 2 working, 1 failed, 2 new'],['new','2 new'],['','']],'its head says what it keeps to itself, the most pressing first');
  {
    const busy=[row('q','needs'),row('w','working'),row('c','connecting'),row('p','read',{pinned:true}),row('o','read',{pinned:true})];
    const page=(...a)=>{const p=A.page(busy,...a);return [p.rows.map(r=>r.key).join(''),p.cut,p.more];};
    eq([page(null,false),page(null,true),page({key:'c',wsId:'c',slot:4},true),page({key:'c',wsId:'c',slot:1},false)],
      [['qwpo',4,'1 more'],['qwpoc',4,'1 more'],['qwpoc',4,'1 more'],['qcpo',4,'1 working']],'pinned chats stand under the first two rows, never in the fold, and the row being read keeps its place');
    // pressed further down than the first two, a pinned chat stays where it stands
    const four=['a','b','c','d'].map(k=>row(k,'read',{pinned:true}));
    eq(A.page(four,{key:'d',wsId:'d',slot:3},false).rows.map(r=>r.key).join(''),'abcd','a pinned chat you press does not jump up');
    eq(A.page([row('p','read',{pinned:true})],null,false),{rows:[row('p','read',{pinned:true})],cut:2,more:''},'one pinned chat alone: one row, nothing folded');
  }
  // THE CHAT IN COMMS ALWAYS HAS ITS ROW (12-24): after a restart, or opened from the bell, its agent was lit with nothing under it
  {
    const C=load('crewactivity','CrewActivity',{App:{sessionDisplayName:w=>w.title},Workstreams:{get:()=>null}});
    const chat={id:'x',title:'Prices',lastActiveAt:7}, rest=(items,anchor=null)=>C.rest(items,anchor,chat).map(r=>r.key+(r.reading?'*':'')).join();
    eq([rest([]),rest(all),rest([row('x','new')]),rest([row('w','working'),row('x','failed')])],['chat:x*','q,w,c,chat:x*','x*','w,x*'],
      'the open chat has one row under a folded agent, also with nothing new in it');
    eq([rest([{...row('need:1','needs'),wsId:'x'}]),rest([{...row('work:1','working'),wsId:'x'}]),rest([{...row('p','read'),wsId:'x',pinned:true}])],['need:1*','work:1*','p*'],
      'its question, its job or its pin is that row: never a second one beside it');
    eq(C.rest([],null,chat)[0],{key:'chat:x',wsId:'x',title:'Prices',state:'read',detail:'',at:7,reading:true},'a chat with no news reads under its own name and age');
    const busy=[row('a','needs'),row('b','working'),row('c','working')], page=(...a)=>{const p=C.page(...a);return [p.rows.map(r=>r.key).join(),p.more];};
    eq(page(C.rest(busy,null,chat),null,false),['a,b,chat:x','1 more working'],'and it stands in sight however much the agent does');
    eq(page(C.rest([{...row('work:1','working'),wsId:'x'}],{key:'chat:x',wsId:'x',slot:0},chat),{key:'chat:x',wsId:'x',slot:0},false),['work:1',''],'pressed in the list, then taken over by a job: one row still');
    eq(C.inside(all,C.rest(all,null,{...chat,id:'n'})),['failed','1 failed, 1 new'],'the head counts only what is not on show');
    ok(/if\(active && read!==active\.id\) \{if\(read\) came=active\.id;read=active\.id;\}/.test(railSource) &&
      /if\(!open && shut\.has\(id\) && id===reader && reading && came===reading\.id\) items\.push\(CrewActivity\.rest\(work,null,reading\)\.find\(r=>r\.reading\)\);/.test(railSource) &&
      /came='';\s*if\(current\(\)===id\) choose\(null\);/.test(railSource),'a card folded by hand lists nothing, until another of its chats is opened: then that one');
  }
  // a pin holds the chat, whatever stands for it now: its question, its job or itself, and one row of them
  {
    const run=(w,needs,jobs)=>{
      const C=load('crewactivity','CrewActivity',{Workstreams:{homeOf:id=>id,get:id=>id===w.id?w:null,unread:()=>false},Channels:{runIdOf:()=>'',isBusy:()=>false},ContextStrip:{detail:()=>''},RoomScope:{strictlyInRoom:()=>true,showsAgent:()=>true},
        App:{sessionDisplayName:x=>x.title,railRowState:()=>({unread:false,meta:''}),railHasAgent:()=>false},NeedsYou:{kindLabel:q=>q.said}});
      const rows=C.collect({sessions:[w],needs,jobs,agents:['nova'],scope:''}).get('nova')||[];
      return C.rest(rows,null).map(r=>r.key).join();
    };
    const w={id:'w1',title:'Prices',agentId:'nova',pinned:true,runIds:['r2']}, failed={key:'f1',kind:'failed',said:'Run failed',wsId:'w1',aid:'nova'};
    const job=(id,state='ready')=>({key:id,runId:id,state,wsId:'w1',agentId:'nova',title:'Prices'});
    eq([run(w,[],[]),run(w,[failed],[]),run(w,[],[job('r2')]),run(w,[],[job('r1'),job('r2')]),run({...w,runIds:[]},[],[{...job('r3'),runId:''},{...job('r4'),runId:''}])],
      ['chat:w1','need:f1','work:r2','work:r2','work:r3'],'a pinned chat stays in a folded card when its run failed or its job is done');
    eq([run({...w,pinned:false},[failed],[]),run({...w,archived:true},[],[job('r2')])],['',''],'without the pin, or put away, it folds with the rest');
  }
  // the real close and open, over a real store: closing holds through a restart, opening ends it
  const kept={}, names=['keepShut','openCard','closeCard'].map(n=>functionSourceIn(railSource,n)).join('\n');
  const start=()=>vm.runInNewContext('const expanded=new Set(), pins=new Set();'+/const SHUT=[^]*?expanded\.add\(id\);\n/.exec(railSource)[0]+
    '\nlet anchor={id:"nova"};'+names+';({openCard,closeCard,keepShut,shut,expanded,pins,anchor:()=>anchor})',
    {localStorage:{getItem:k=>kept[k] ?? null,setItem:(k,v)=>{kept[k]=v;}},current:()=>'nova',choose(){},sync(){}});
  const one=start();one.openCard('nova');one.pins.add('nova');one.closeCard('nova');
  eq([[...one.shut],one.expanded.size,one.pins.size,one.anchor()],[['nova'],0,0,null],'closing lets go of the card, its pin and the chat it held');
  const two=start();eq([...two.shut],['nova'],'and holds after StarNet was closed');
  two.openCard('nova');eq([two.shut.size,start().shut.size],[0,0],'opening it ends that');
  // "Pin chats open" lasts as long as a closed agent does
  two.pins.add('luna');two.keepShut();
  eq([[...start().pins],[...start().expanded]],[['luna'],['nova','luna']],'one left open, and one whose chats are pinned open, stand open after a restart; any other is folded as before');
  start().closeCard('luna');eq([start().pins.size,[...start().shut],[...start().expanded]],[0,['luna'],['nova']],'and closing one ends that for good');
  // the first drawing after a restart is no change of room; a room chosen later folds what is not pinned, and that is remembered too
  {const kept2=[], fold=new Function('RoomScope','expanded','pins','drawers','stack','keepShut','let scope,anchor=1,tail=2;'+fnBody(railSource,'function rescope(')+'return rescope;');
    let room='';const open=new Set(['nova','luna']), go=fold({activeRoomId:()=>room},open,new Set(['luna']),new Map(),{style:{removeProperty(){}}},()=>kept2.push([...open].join()));
    go();eq([[...open],kept2],[['nova','luna'],[]],'StarNet just opened: what was left open stays open');
    room='lab';go();eq([[...open],kept2],[['luna'],['luna']],'another room folds it');}
  kept['starnet.crewrail.shut']='{broken';eq(start().shut.size,0,'a damaged note is no reason to stop');
  ok(/shut\.has\(id\)\?\[\]:CrewActivity\.rest\(work/.test(railSource) && /if\(expanded\.has\(id\)\) \{closeCard\(id\);return;\}\s*(?:\/\/[^\n]*\s*)?const asks=[^\n]*\s*pick\(id\);/.test(railSource),'the head opens and closes, and a closed card lists nothing');
  // three ways to a chat's options: its key, the other mouse button, the keyboard
  const asked=[], b={dataset:{cf:'activity',session:'s'}}, CHAT='.cf-page > button.ws-row[data-session]';
  const kebab={closest:s=>s==='.ws-kebab'?{}:s==='button[data-cf]'?b:null};
  vm.runInNewContext(functionSourceIn(railSource,'click')+'\nclick',{historyDecision:()=>false,tools:{contains:()=>false},current:()=>'x',chatMenu:x=>asked.push(x.dataset.session),openActivity:()=>asked.push('opened')})({target:kebab});
  const key=vm.runInNewContext(functionSourceIn(railSource,'key')+'\nkey',{CHAT,chatMenu:x=>asked.push(x.dataset.session),activityKey:()=>asked.push('walked')});
  for(const e of [{key:'F10',shiftKey:true},{key:'ContextMenu'}]) key({...e,target:{closest:s=>s===CHAT?b:null},preventDefault(){}});
  eq(asked,['s','s','s'],'dots, Shift+F10 and the menu key open the same options, and the chat stays where it is');
  ok(/addEventListener\('contextmenu',e=>\{\s*const row=e\.target\.closest\(CHAT\);\s*if\(row\) \{e\.preventDefault\(\);chatMenu\(row,e\);\}/.test(railSource),'and so does the other mouse button');
  const app=readFrontendFile('app/app.js');
  ok(/sessionMenu: openWsMenu/.test(app) && /App\.sessionMenu\(b\.dataset\.session/.test(railSource),'they are the options every chat has: rename, pin, export, archive, delete');
}

/* ESCAPE CLOSES THE THING ON TOP (0.17 sweep B3). The crew panel reads the key first (capture), so with a project, the room list or
   the waiting view open it stepped back itself and stopped the key: cinema, Build, voice, the model picker or a dock menu stayed on.
   The real listener, over each of them. */
{
  const src=fs.readFileSync(path.join(__dirname,'../frontend/app/crewrail.js'),'utf8'), {fnBody}=require('./_assert.js');
  const listener=fnBody(src,"document.addEventListener('keydown',event=>{");
  const press=(over={},at={})=>{
    const did=[], marks=[];
    const body={closest:()=>null}, field={closest:s=>/input/.test(s)?field:null};
    const target=at.own?field:body;
    const on=new Set(over.classes||[]);
    const $=id=>({'screen-game':{classList:{contains:c=>c==='active'||on.has(c)}},'ws-search':at.own?field:{}})[id];
    const document={addEventListener:(_t,fn)=>{document.fn=fn;},querySelector:s=>(over.shown||[]).some(x=>s.split(',').some(p=>p.trim()===x))?{}:null};
    const rooms={hidden:!over.rooms}, menu={contains:()=>false,querySelector:()=>({focus(){}})};
    new Function('document','left','rooms','menu','search','$','sync','back','Build','Voice','VoiceLive','onTop','unsearch','let mode='+JSON.stringify(over.mode||'')+',waiting='+!!over.waiting+',size='+JSON.stringify(over.size||'')+';'+
      listener+',true);')(document,{classList:{contains:()=>true}},rooms,menu,at.own?Object.assign(field,{value:over.typed||''}):{value:over.typed||''},$,()=>did.push('sync'),()=>did.push('back'),undefined,undefined,undefined,
      new Function('$','document','Build','Voice','VoiceLive','menuTrigger',fnBody(src,'function onTop(')+'\nreturn onTop;')($,document,over.Build,over.Voice,over.VoiceLive,over.menuTrigger),()=>did.push('unsearch'));
    document.fn({key:'Escape',defaultPrevented:false,target,preventDefault:()=>marks.push('used'),stopPropagation:()=>marks.push('stopped')});
    press.did=did.join();
    return [did.length>0,marks.length>0];
  };
  const crew=[true,true], yields=[false,false];
  for(const view of [{mode:'projects'},{rooms:true},{waiting:true},{size:'wide',typed:'release'}]) {
    const w=JSON.stringify(view);
    eq(press(view),crew,w+': with nothing over it, Escape steps the crew panel back');
    eq(press({...view,classes:['cinema']}),yields,w+': cinema closes first');
    eq(press({...view,Build:{isOpen:()=>true}}),yields,w+': Build has the key first');
    eq(press({...view,VoiceLive:{isActive:()=>true}}),yields,w+': live voice ends first');
    eq(press({...view,Voice:{inVoiceMode:()=>true}}),yields,w+': hands-free ends first');
    for(const s of ['#model-dock:not([hidden])','.bb-group.open','.lw-card','.comms-lightbox','.ws-menu:not(#cf-tools)','#gc-modes:not([hidden])','#gc-mentions:not([hidden])'])
      eq(press({...view,shown:[s]}),yields,w+': '+s+' closes first');
    eq(press({...view,menuTrigger:{}}),yields,w+': an agent’s own menu closes first');
    eq(press({...view,Build:{isOpen:()=>false},Voice:{inVoiceMode:()=>false},VoiceLive:{isActive:()=>false}}),crew,w+': closed ones are not in the way');
  }
  eq([press({size:'wide',typed:'release'}),press.did],[crew,'unsearch'],'with the keyboard on a found card, Escape ends the search, as it does on a hit at the other widths');
  eq([press({size:'wide',typed:'release',waiting:true}),press.did],[crew,'sync'],'what waits for you stands over the search and closes first');
  eq([press({size:'wide'}),press({typed:'release'}),press({size:'wide',typed:'release'},{own:true}),press({size:'wide',typed:'release',shown:['#terms .term:not(.term-suspended)']})],[yields,yields,yields,yields],'no search, another width, the search box itself (it empties itself) and an open window: not this key');
  {
    const run=(at,visible)=>{
      const did=[], search={value:'release',dispatchEvent:e=>did.push(e.type),focus:()=>did.push('search')}, body={}, card={getClientRects:()=>visible?[{}]:[],focus:()=>did.push('card'),scrollIntoView:()=>did.push('in view')};
      new Function('$','document','requestAnimationFrame','Event',fnBody(src,'function unsearch(')+'\nunsearch();')(()=>search,{body,activeElement:at?card:body},f=>f(),function(t){this.type=t;});
      return [search.value,...did];
    };
    eq([run(true,true),run(true,false),run(false)],[['','input','card','in view'],['','input','search'],['','input','search']],'the keyboard stays on that card in view, or goes to the search when the card is folded away');
  }
  eq(press({mode:'find',shown:['.ws-menu:not(#cf-tools)']}),yields,'a chat’s options opened from the list: Escape closes them and the list stays');
  eq(press({mode:'find',Voice:{inVoiceMode:()=>true}},{own:true}),crew,'typing in the crew panel’s own search: the key is that field’s');
  // THE OPTIONS OF A CHAT AND OF A PROJECT (0.17.0 release hold): one keyboard, and both close when the list moves away under them
  {
    const app=fs.readFileSync(path.join(__dirname,'../frontend/app/app.js'),'utf8');
    let at=0;const all=['Rename','Pin','Delete'].map((name,i)=>({name,focus(){at=i;}})), shut=[];
    const walk=new Function('document',fnBody(app,'function rowMenuKey(')+'\nreturn rowMenuKey;')({get activeElement(){return all[at];}});
    const hit=key=>{let used=0;walk({key,preventDefault(){used++;},stopPropagation(){used++;}},{querySelectorAll:()=>all},x=>shut.push(x));return used;};
    const seen=[];for(const k of ['ArrowDown','ArrowDown','ArrowDown','ArrowUp','Home','End']) {eq(hit(k),2,k+' stays in the menu');seen.push(all[at].name);}
    eq(seen,['Pin','Delete','Rename','Delete','Rename','Delete'],'the arrows walk through the options and around');
    eq([hit('a'),shut.length],[0,0],'another key is not the menu’s');
    eq([hit('Escape'),shut],[2,[true]],'Escape closes the options, gives the keyboard back, and nothing behind them hears it');
    for(const [open,close] of [['openWsMenu','closeWsMenu'],['openProjectMenu','closeProjectMenu']]) {
      ok(fnBody(app,'function '+open+'(').includes("rail.addEventListener('scroll', "+close+", true)"),open+': closes when the list is scrolled');
      ok(fnBody(app,'function '+close+'(').includes("rail.removeEventListener('scroll', "+close+", true)"),close+': and stops listening');
    }
    ok(/onWsMenuKey\(e\) \{ rowMenuKey\(e, wsMenuEl, closeWsMenu\); \}/.test(app)&&/onProjMenuKey\(e\) \{ rowMenuKey\(e, projMenuEl, closeProjectMenu\); \}/.test(app),'both menus use it');
    // Escape left the keyboard nowhere: a row that was drawn again meanwhile is another element
    const back=(was,now)=>{
      const got=[], node=(name,cls,here)=>({name,isConnected:here,matches:q=>q.split(',').some(x=>x===cls||(x==='[data-session]'&&cls!=='.ws-search-hit')),focus(){got.push(name);}});
      const asked=[], doc={removeEventListener(){},querySelector:q=>{asked.push(q);return now?node(...now):null;}};
      const chatRow=app.slice(app.indexOf('  const chatRow = '),app.indexOf('  // RENAME in place'));
      new Function('document','window','el','row',`let wsMenuEl={remove(){}}, onWsMenuOutside, onWsMenuKey, wsMenuReturnEl;${chatRow}
        wsMenuReturnEl=${/wsMenuReturnEl = returnEl && returnEl\.focus \? (.+) : null;/.exec(app)[1].replace(/returnEl/g,'row').replace('id','"w1"')};
        ${fnBody(app,'function closeWsMenu(')}\ncloseWsMenu(true);`)(doc,{removeEventListener(){}},()=>null,node(...was));
      return [got,asked];
    };
    eq(back(['old hit','.ws-search-hit',false],['hit','.ws-search-hit',true]),[['hit'],['.ws-search-hit[data-id="w1"]']],'a search result that was drawn again: the new one');
    eq(back(['old card','.ws-row',false],['card','.ws-row',true]),[['card'],['#cf-stack .cf-page > button.ws-row[data-session="w1"]']],'a chat card that was drawn again: the new one');
    eq(back(['row','.ws-row',true]),[['row'],[]],'a row under its agent: itself');
    eq(back(['old row','.ws-row',false]),[[],['#cf-stack .cf-page > button.ws-row[data-session="w1"]']],'a chat that is gone: nothing is focused');
    ok(/closeWsMenu\(true\); wsMenuAction\(act, id, returnEl\)/.test(app),'after Pin or Archive the keyboard is on the chat too, not at the start of the page');
  }
  // A SCHEDULE IS ONE ROW under every open agent (12-24): the runs unfolded into one row each the moment another agent was opened,
  // 96 rows on his station, and threw the agent he had pressed off the screen
  {
    const {railGroups}=require('../frontend/app/workstreams.js');
    const auto={kind:'routine',id:'job',name:'Morning mail'};
    const chat=(id,more)=>({id,title:id,agentId:'luna',lastActiveAt:1,...more});
    const mine=[chat('Rent'),...[1,2,3,4,5,6].map(n=>chat('run'+n,{automation:auto,lastActiveAt:n,lastRunOk:true}))];
    const cell={hidden:false,classList:{toggle(){}}}, line={children:[cell],classList:{toggle(){}},querySelector:()=>cell};
    const d={page:{contains:()=>false,children:Array(9).fill(line)}}, shown=(busy='')=>{
      new Function('ContextStrip','App','Workstreams','setChatTip','button','esc','chatTip','RailIcons','document','size','shelf','flat','setText',fnBody(railSource,'function preview(')+'return preview;')(
        {detail:()=>''},{railRowState:w=>({busy:w.id===busy,dot:'ws-dot',meta:''}),sessionDisplayName:w=>w.title,railRunRows:v=>[...v].sort((a,b)=>b.lastActiveAt-a.lastActiveAt)},
        {railGroups,activeId:()=>'x'},()=>{},()=>'',s=>s,t=>t,{svg:()=>''},{activeElement:null},'',false,()=>false,()=>{})(d,mine,[]);
      return [...d.html.matchAll(/data-session="([^"]+)"/g)].map(m=>m[1]).concat((/>(\d+ runs)</.exec(d.html) || [])[1]);
    };
    eq([shown(),shown('run2')],[['Rent','run6','6 runs'],['Rent','run6','run2','6 runs']],'one row with its run count, and a run still at work keeps its own');
    ok(/action==='pinned' && e\.target\.closest\('\.ws-runs'\)\) \{showRuns\(b\);return;\}/.test(railSource),'its count leads to every run');
  }
  // A search result is a chat too: its options open there, by the other button and by the keyboard
  {
    const block=/const ELSEWHERE=[^]*?\n  \}\);\n[^]*?\n  \}\);\n/.exec(railSource)[0], on={}, asked=[];
    new Function('document','chatMenu',block)({addEventListener:(t,f)=>{on[t]=f;}},(b,at)=>asked.push([b.id,!!at]));
    const hit={id:'hit'}, target={closest:s=>s.includes('.ws-search-hit[data-id]')?hit:null};
    let held=0;const ev=more=>({target,preventDefault(){held++;},...more});
    on.contextmenu(ev({clientX:5,clientY:9}));on.contextmenu(ev({clientX:0,clientY:0}));
    on.keydown(ev({key:'F10',shiftKey:true}));on.keydown(ev({key:'ContextMenu'}));on.keydown(ev({key:'F10'}));on.contextmenu({target:{closest:()=>null},preventDefault(){held++;}});
    eq([asked,held],[[['hit',true],['hit',false],['hit',false],['hit',false]],4],'search results open the same options, and nothing else does');
  }
  // the names the list relies on are the real ones
  const read=f=>fs.readFileSync(path.join(__dirname,'../frontend',f),'utf8');
  ok(/id="model-dock" class="model-dock"[^>]*hidden/.test(read('index.html'))&&/dock\.hidden = false/.test(read('app/modeldock.js')),'the model picker');
  ok(/querySelectorAll\('\.bb-group'\)/.test(read('app/navdock.js'))&&/classList\.remove\('open'\)/.test(read('app/navdock.js')),'a dock menu');
  ok(/el\.className = 'lw-card'/.test(read('app/cratecard.js'))&&/root\.className = 'comms-lightbox'/.test(read('app/chat.js')),'the crate card and the enlarged picture');
  ok(/inVoiceMode: \(\) => convoMode/.test(read('app/voice.js'))&&/isActive: \(\) => active/.test(read('app/voice-live.js'))&&/isOpen: \(\) => running|const isOpen = \(\) => running/.test(read('app/build.js'))&&/classList\.toggle\('cinema'\)/.test(read('app/warroom.js')),'voice, Build and cinema');
}

report();
