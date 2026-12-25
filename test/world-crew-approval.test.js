'use strict';
const fs=require('fs'),path=require('path'),A=require('./_assert');const src=fs.readFileSync(path.join(__dirname,'../frontend/app/world.js'),'utf8'),fn=n=>A.fnBody(src,'function '+n+'(');
const runtime=Function(`let now=1000,chaseId=null;const performance={now:()=>now},occupiedSeats=new Set(['couch:0']),setTalking=()=>{},agent={id:'agent'},crew=[{id:'a',agentId:'a',working:true,workUntil:99999,sitting:true,seatKey:'couch:0',seated:true,target:{x:5,y:5}},{id:'b',agentId:'b',working:true,workUntil:99999}],bodyForAgent=id=>id==='agent'?agent:crew.find(b=>b.agentId===id),agentRunsLive=()=>0;${['seizeFromIdle','crewIsAwaiting','enterCrewAwait','clearCrewAwait','reconcileCrewAwaits'].map(fn).join('\n')}return {crew,occupiedSeats,enter:enterCrewAwait,clear:clearCrewAwait,reconcile:reconcileCrewAwaits};`)();
const [a,b]=runtime.crew;runtime.enter({agentId:'a',promptId:'p1'});A.eq([a.working,a.sitting,a.seated,a.target,a.goal],[false,false,false,null,'awaiting'],'prompt stops work, travel and seating');A.eq(runtime.occupiedSeats.size,0,'approval releases leisure seating');A.eq(b.working,true,'other crew unaffected');
runtime.enter({agentId:'a',promptId:'p1'});A.eq(a.pendingApprovals.size,1,'duplicate event is idempotent');runtime.enter({agentId:'a',promptId:'p2'});runtime.enter({agentId:'b',promptId:'pb'});runtime.clear(a,'unknown',true);A.eq(a.pendingApprovals.size,2,'unrelated response cannot clear waiting');runtime.clear(a,'p1',true);A.eq(a.working,false,'one response cannot resume another pending approval');runtime.clear(a,'p2',true);A.eq(a.working,true,'last matching response resumes live work');A.eq(a.goal,null,'matching response clears waiting goal');A.eq(b.working,false,'responding to A does not resume B');
runtime.clear(b,null,false);A.eq([b.working,b.pendingApprovals.size],[false,0],'cancel/end releases waiting without resurrecting work');
a.working=true;runtime.reconcile([{agentId:'a',promptId:'lost',runId:'r1'}]);A.eq(a.working,false,'snapshot restores missed prompt');runtime.reconcile([]);A.eq(a.working,true,'snapshot clears answered-during-disconnect prompt');
a.working=true;runtime.enter({agentId:'a',promptId:'ended'});a.workUntil=0;runtime.reconcile([]);A.eq(a.working,false,'ended run never resumes from stale approval');
const tags=[];const ctx={save(){},restore(){},measureText(){return {width:20}},fillRect(){},fillText:t=>tags.push(t)};
const draw=Function('ctx','crewIsAwaiting',`const onSign=()=>false,panY=0,scale=1,AWAIT_FONT='test',awaitPrompt=null,agent=null,bodyPosX=b=>b.px,bodyPosY=b=>b.py;${fn('drawAwaitTag')};return drawAwaitTag;`)(ctx,b=>!!b.pendingApprovals?.size);
draw(1000,{px:10,py:30,pendingApprovals:new Map([['p',{}]])});A.eq(tags,['AWAITING APPROVAL'],'crew uses the real amber approval tag');draw(1000,{px:10,py:30});A.eq(tags.length,1,'resolved crew has no approval tag');
A.ok(src.includes('reconcileCrewAwaits(prompts)'),'snapshot consumer reconciles crew prompts');A.ok(src.includes('if (crewIsAwaiting(b)) { b.working = false;'),'crew stepper holds waiting bodies before work or leisure');
// r7page-11 (12-24): "i need a computer here" was painted over AWAITING YOUR ANSWER of the same agent
{
  const w=Function(`const performance={now:()=>1000},agent={id:'agent'},crew=[{id:'v',agentId:'v',working:true}],bodyForAgent=id=>crew.find(b=>b.agentId===id),seizeFromIdle=()=>{},U={pick:a=>a[2]},computeOkFor=()=>false;
    ${src.split('\n').find(l=>/^  const SELF_NOCOMPUTE = /.test(l))}
    ${fn('crewIsAwaiting')};${fn('enterCrewAwait')};${fn('sayAt')};${fn('gripeNoCompute')};return {v:crew[0],enter:enterCrewAwait,gripe:gripeNoCompute,sayAt};`)();
  w.gripe(w.v);A.eq(w.v.say.text,'i need a computer here','an agent without a computer says so');
  w.enter({agentId:'v',promptId:'q',tool:'brief.ask'});A.eq(w.v.say.text,'','a question right after it: the bubble goes, the tag can be read');
  w.v.noComputeGriped=false;w.gripe(w.v);A.eq([w.v.say.text,w.v.noComputeGriped],['',false],'while it waits it does not mutter');
  w.v.pendingApprovals.clear();w.gripe(w.v);A.eq(w.v.say.text,'i need a computer here','after the answer it may');
  w.sayAt(w.v,'here is my reply');w.enter({agentId:'v',promptId:'q2'});A.eq(w.v.say.text,'here is my reply','anything else it says stays');
}
A.report('world-crew-approval');
