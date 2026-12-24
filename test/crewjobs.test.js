'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const source=fs.readFileSync('frontend/app/crewjobs.js','utf8');
const tick=()=>new Promise(setImmediate);
const first={agentId:'orion',dockId:'d1',runId:'r1',state:'running'};
const last={agentId:'luna',dockId:'d2',runId:'r2',state:'running'};
const order={id:'job-abcdefgh',line:'monday',name:'Design review',streamId:'sample-45',startedAt:99};
function fixture() {
  const store=new Map(),bus={},calls=[],timers=new Set();
  const station={
    doc:()=>({meta:{createdAt:1}}),
    propById:id=>id==='d1'?{agentId:'orion',x:1,y:1}:id==='d2'?{agentId:'luna',x:2,y:1}:null,
    roomAt:x=>x===1?'Research':'Design'
  };
  const f={repaints:[],sessions:[],jobs:[],runs:[],bus,store,calls,openOk:true};
  const ctx={Date:{now:()=>100},RunOutcome:require('../frontend/app/runoutcome.js'),
    Workstreams:{get:id=>f.sessions.find(w=>w.id===id)||null,unread:w=>w.unread,markRead:id=>{f.sessions.find(w=>w.id===id).unread=false;}},
    NeedsYou:{render:()=>f.repaints.push('needs')},StationUI:{badges:()=>f.repaints.push('bell')},App:{station:()=>station}, U:{bus:{on:(k,cb)=>bus[k]=cb}},
    localStorage:{getItem:k=>store.get(k),setItem:(k,v)=>store.set(k,v)},
    Harness:{api:{get:async path=>{
      calls.push(path);
      if(path.startsWith('/api/line-jobs?'))return {jobs:f.jobs};
      if(path==='/api/state/snapshot')return {runs:f.runs};
      return {ok:true,job:f.jobs.find(j=>path==='/api/line-jobs/'+j.id)};
    }}},
    PollGate:{every:fn=>{f.refresh=fn;}},
    WorkflowsWindow:{openCrewJob:(x,accept)=>{
      if (!accept() || !f.openOk) return false;
      f.shown=x;f.jobsStore.seen(f.jobs.find(j=>j.id===x.jobId));return true;
    },viewingCrewJob:(id,run)=>f.shown?.jobId===id && f.shown?.runId===run},
    setTimeout:cb=>{timers.add(cb);return cb;},clearTimeout:id=>timers.delete(id)
  };
  f.boot=async()=>{f.jobsStore=vm.runInNewContext(source+'\nCrewJobs;', {...ctx}); f.jobsStore.init();await tick();};
  f.items=()=>Array.from(f.jobsStore.items());
  f.flush=async()=>{for(const cb of [...timers]) {timers.delete(cb);cb();} await tick();};
  return f;
}
test('Deciding a scheduled job anywhere settles that run, and only that run',async()=>{
  const f=fixture(), fire=(id,...more)=>({id:'cron-'+id,runIds:[id,...more],unread:true});
  const [mine,later,talked]=f.sessions=[fire('f1'),fire('f2'),fire('f3','r9')];
  const held={...order,id:'job-scheduled',streamId:mine.id,status:'held',endedAt:null,runs:[last]};
  f.jobs=[held,{...held,id:'job-talkedto',streamId:talked.id,status:'stopped',endedAt:50,decided:true}];
  await f.boot();
  assert.deepEqual(f.sessions.map(w=>[w.unread,f.jobsStore.decided(w)]),[[true,false],[true,false],[true,false]],'waiting for the decision, or talked to since: nothing is settled');
  // decided from another window, a phone or an agent: this page never opened it, and only reads the station's record
  Object.assign(held,{status:'stopped',endedAt:120,decided:true});
  f.repaints.length=0;await f.refresh();
  assert.deepEqual(f.sessions.map(w=>[w.unread,f.jobsStore.decided(w)]),[[false,true],[true,false],[true,false]],'its own run is settled; a later firing still counts');
  assert.deepEqual(f.repaints,['needs','bell']);
  f.repaints.length=0;await f.refresh();
  assert.deepEqual(f.repaints,[],'said once');
  // decided while no page was open: the first read settles a run whose session the page has only now made
  const g=fixture();g.jobs=[held];await g.boot();
  assert.deepEqual([g.repaints.join(),g.jobsStore.decided(fire('f1'))],['needs,bell',true]);
});
test('Crew distinguishes live steps, deliveries and approval holds by job and run',async()=>{
  const f=fixture();
  const before={...order,id:'job-previous',endedAt:90,status:'delivered',output:'Old',runs:[last]};
  f.jobs=[before];await f.boot();
  assert.equal(f.items().length,0);assert.equal(f.calls.length,1,'old history needs no per-job fetch');
  const job={...order,status:'running',stages:[first]};
  f.jobs.push(job);
  await f.refresh();
  assert.equal(f.items().length,0,'a recorded stage without a live run cannot prove work');
  f.runs=[first];
  f.bus['agent.run.start'](first);
  await f.flush();
  assert.equal(f.items()[0].roomId,'Research');
  assert.equal(f.items()[0].state,'working');
  f.bus['agent.run.end'](first);
  assert.equal(f.items().length,0);
  job.stages.push(last);
  f.runs=[first,last];
  f.bus['agent.run.start'](last);
  await f.flush();
  assert.deepEqual(f.items().map(x=>x.runId),['r2'],'a stale poll cannot revive Orion');
  assert.equal(f.items()[0].roomId,'Design');
  f.bus['agent.run.end'](last);
  Object.assign(job,{status:'delivered',outcome:'delivered',endedAt:115,runs:[last,first],output:'Print ideas'});
  await f.flush();
  const ready=f.items()[0];
  assert.equal(ready.agentId,'luna');
  assert.equal(ready.state,'ready');
  assert.equal(ready.wsId,order.streamId);
  const n=f.calls.length; await f.refresh();
  assert.equal(f.calls.length,n+1,'terminal detail cached');
  f.openOk=false;
  assert.equal(await f.jobsStore.open(ready.key),false);
  assert.equal(f.items().length,1,'failed open is not a read');
  f.openOk=true;
  assert.equal(await f.jobsStore.open(ready.key),true);
  assert.equal(f.jobsStore.viewing(ready.key),true);
  assert.equal(f.items().length,0);
  await f.boot();
  assert.equal(f.items().length,0,'read survives a reload');
  const held={...job,id:'job-heldheld',status:'held',endedAt:null,output:''};
  f.jobs.push(held);
  await f.refresh();
  const decision=f.items()[0];
  assert.deepEqual([decision.state,decision.held,decision.detail],['needs',true,'Waiting for you']);
  assert.deepEqual(f.repaints.splice(0),['needs','bell'],'a new decision reaches NEEDS YOU and the bell at once');
  await f.refresh();assert.equal(f.repaints.length,0,'nothing moved');
  await f.jobsStore.open(decision.key);
  assert.equal(f.items()[0].state,'needs','opening never decides a hold');
  const failed={...job,id:'job-failfail',output:'',status:'failed'};
  f.jobs.push(failed); await f.refresh();
  assert.deepEqual(f.items().map(x=>x.state),['needs','failed']);
  f.jobsStore.seen(failed);
  assert.equal(f.items().length,1,'viewing the exact failure in Work clears it');
  f.jobs.push({...job,id:'job-otherjob',endedAt:120,output:'Unseen result'});
  await f.boot();
  assert.deepEqual(f.items().map(x=>x.state),['needs','ready'],'overnight results survive reload');
  f.repaints.length=0;held.status='running';await f.refresh();
  assert.ok(!f.items().some(x=>x.held));
  assert.deepEqual(f.repaints,['needs','bell'],'a decided job leaves NEEDS YOU and the bell at once');
});
test('A scheduled run is called what its chat is called, not the first step\'s words',async()=>{
  const f=fixture();await f.boot();
  f.sessions.push({id:'cron-r2',title:'Shop news',automation:{kind:'routine',id:'j1',name:'Shop news'}});
  const words={...order,name:'',text:'Collect three facts from what you get.',status:'failed',endedAt:120,runs:[last]};
  f.jobs=[{...words,id:'job-schedule',streamId:'cron-r2'},{...words,id:'job-byhand'}];await f.refresh();
  assert.deepEqual(f.items().map(x=>x.title).sort(),['Collect three facts from what you get.','Shop news']);
});
test('Crew separates reviews from real failures and verified results',async()=>{
  const f=fixture();await f.boot();
  const cases=[{from:{unapproved:'No decision'}},{output:'[SILENT]'},{status:'interrupted',outcome:'interrupted'},
    {status:'problem',outcome:'stopped_short'},{outcome:undefined},{outcome:'blocked'},{continuation:{phase:'waiting'}},{continuation:{phase:'complete'}}];
  f.jobs=cases.map((patch,i)=>({...order,id:'job-example'+i,status:'delivered',outcome:'delivered',endedAt:101,
    output:'Result',runs:[last],...patch}));
  await f.refresh();
  // (0.17 sweep A8) nothing waits for the person once a job ended badly: it is not counted WAITING, and says how it ended
  assert.deepEqual(f.items().map(x=>[x.state,x.word]).sort(),[['needs','Blocked'],['needs','Needs review'],['needs','Needs review'],
    ['needs','Needs review'],['needs','Needs review'],['failed','Interrupted'],['failed','Problem'],['ready','Delivered']].sort());
  assert.ok(!f.items().some(x=>x.held),'only a job held for a decision belongs in NEEDS YOU');
});
test('the Crew opener follows the exact recorded step without moving the camera or discarding a draft',async()=>{
  const w=fs.readFileSync('frontend/app/windows/workflows.js','utf8');
  const s=fs.readFileSync('frontend/app/workflowstrip.js','utf8');
  const M=fs.readFileSync('frontend/app/stripmodel.js','utf8');
  const selected={jobId:order.id,line:order.line,runId:first.runId,dockId:first.dockId,agentId:first.agentId,state:'working'};
  const line={key:order.line,roomId:'r2',intakes:['i'],outboxes:['o'],steps:[last,first].map(x=>({id:x.dockId,agentId:x.agentId,brief:'test',role:'GENERALIST'}))};
  let data={...order,status:'running',stages:[first]}, moved=false, details=false;
  const S={};
  const strip=vm.runInNewContext(M+'\n'+s+'\nWorkflowStrip;', {RoomScope:{activeRoomObj:()=>null}}).create({
    S,alive:()=>true,floor:()=>({}),lineOf:()=>line,open:view=>Object.assign(S,view),locate:()=>{moved=true;},
    plain:x=>x,focus:()=>{},refresh:()=>{}
  });
  const start=w.indexOf('  async function openCrewJob('),end=w.indexOf('  function openJob(',start);
  assert.ok(start>0 && end>start);
  const open=vm.runInNewContext(w.slice(start,end)+'\nopenCrewJob;', {
    S,strip,notify:()=>{},dock:()=>strip,keepDraft:()=>false,loadJob:async()=>data,outboxRead:1,floor:()=>({}),lineOf:()=>line,
    isHeld:j=>j.status==='held',alive:()=>true,body:{querySelector:()=>true},open:()=>{},
    showJob:async(_,__,j)=>{details=true;S.job=j;S.view='line';return true;}
  });
  assert.equal(await open(selected,()=>true),true);
  assert.equal(strip.showing(order.id,first.runId),true);
  assert.equal(strip.showing(order.id,last.runId),false);
  assert.equal(moved,false);
  assert.equal(await open({...selected,runId:'stale'},()=>true),false);
  data={...order,status:'delivered',runs:[first,last],endedAt:125,output:'Ready'};
  assert.equal(await open({...selected,state:'ready'},()=>true),true);
  assert.equal(strip.resultOnScreen()?.id,data.id);
  assert.equal(details,false);
  data={...data,status:'held',endedAt:null};
  assert.equal(await open({...selected,state:'needs'},()=>true),true);
  assert.equal(details,true);
  S.when={};
  assert.equal(await open(selected,()=>true),false);
});
