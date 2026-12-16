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
  const f={jobs:[],runs:[],bus,store,calls,openOk:true};
  const ctx={Date:{now:()=>100},App:{station:()=>station}, U:{bus:{on:(k,cb)=>bus[k]=cb}},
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
  assert.equal(decision.state,'needs');await f.jobsStore.open(decision.key);
  assert.equal(f.items()[0].state,'needs','opening never decides a hold');
  const failed={...job,id:'job-failfail',output:'',status:'failed'};
  f.jobs.push(failed); await f.refresh();
  assert.deepEqual(f.items().map(x=>x.state),['needs','failed']);
  f.jobsStore.seen(failed);
  assert.equal(f.items().length,1,'viewing the exact failure in Work clears it');
  f.jobs.push({...job,id:'job-otherjob',endedAt:120,output:'Unseen result'});
  await f.boot();
  assert.deepEqual(f.items().map(x=>x.state),['needs','ready'],'overnight results survive reload');
});
test('Crew separates reviews from real failures and verified results',async()=>{
  const f=fixture();await f.boot();
  const cases=[{from:{unapproved:'No decision'}},{output:'[SILENT]'},{status:'interrupted'},
    {status:'problem'},{outcome:undefined},{outcome:'blocked'},{continuation:{phase:'waiting'}},{continuation:{phase:'complete'}}];
  f.jobs=cases.map((patch,i)=>({...order,id:'job-example'+i,status:'delivered',outcome:'delivered',endedAt:101,
    output:'Result',runs:[last],...patch}));
  await f.refresh();
  assert.deepEqual(f.items().map(x=>x.state),['needs','needs','needs','needs','needs','needs','needs','ready']);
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
