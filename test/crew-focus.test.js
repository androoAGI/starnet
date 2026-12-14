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
  ToolWords:{verb:name=>name==='write'?'Writing':''}
};
const C=load('contextstrip','ContextStrip',env), B=load('crewbench','CrewBench',env);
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
eq(calls,[['current.svg','luna','E:/original'],['standalone.txt','kai','C:/exact'],['report.md','sage',undefined]],'same target opens from Bench or context');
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
events=[{t:'call',callId:7,name:'write'}];
live='now';
eq(C.detail(w,[]),'Writing','active call');
eq(C.detail(w,[ask]),'Which size?','question wins over tool');
C.review(ask);eq(calls.at(-1),'q2','review goes to native prompt');
events.push({t:'result',callId:7});
eq(C.detail(w,[]),'Working','finished tool is removed');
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
const sessions=ids=>ids.split('').map(id=>({id}));
const first=B.arrange([],sessions('abcdefg'));
eq(B.arrange(first,sessions('gfedcba')),first,'new activity leaves the order unchanged');
eq(B.arrange(first,sessions('agcfde')),['a',null,'c','d','e','f','g'],'shelving preserves later positions');
eq(B.arrange(first,sessions('gfedcxa')),['a','x','c','d','e','f','g'],'new work fills the vacant spot');
const pool=B.split([{id:'a',lane:'shipped'},{id:'b',archived:true},{id:'c',busy:true,archived:true},{id:'d',lane:'shipped'},w],[{wsId:'d'}]);
eq(pool.stored.map(w=>w.id),['a','b'],'only shipped and archived');
eq(pool.active.map(w=>w.id),['c','d','etsy'],'waiting and busy remain easy to reach');
report();
