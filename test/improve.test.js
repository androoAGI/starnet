'use strict';
const assert=require('node:assert/strict');
const {perform}=require('../sidecar/routing/improve');
const Pipeline=require('../frontend/app/pipeline');
(async()=>{
  const key='wf_'+'a'.repeat(24);
  const tasks=[{aid:'orion',text:'Get the counts'},{aid:'luna',text:'Add them'},{aid:'pixel',text:'Format a brief'}];
  const row={name:'Orders',mode:'saved',id:key,room:'r1',tasks};
  const b={line:key,jobId:'job-1',agentId:'luna',runId:'r2',dockId:key+'_d1'};
  const job={id:b.jobId,line:key,text:'Get the counts',status:'delivered',runs:[{...b}]};
  const attempt={...b,lineId:key,streamId:'s2',artifacts:[{path:'demo/graph.svg'}]};
  const tx=['user','assistant'].map((role,i)=>({role,streamId:'s2',agentId:'luna',sourceRunId:'r2',
    content:i?'PRIVATE OLD ANSWER':Pipeline.handoffPrompt(job.text,'orion','5 and 9',1,'OLD INSTRUCTION')}));
  const calls=[];
  const deps={readStation:()=>({meta:{workflows:[row]}}),readPlan:()=>({}),readJob:()=>job,
    readTurns:()=>tx,readRun:()=>attempt,agentOf:id=>({name:id,id}),
    call:async request=>{calls.push(request);return {ok:true,out:'result '+calls.length,model:'demo',usd:0};}};
  const fire=(op,data={})=>perform({...b,instruction:'Please sum',op,...data},deps);
  for (const bad of [{reason:'empty'},{deliveryText:' [SILENT] '}]) {
    const recorded=bad.reason?tx:tx.slice(0,1);
    await assert.rejects(perform({...b,op:'context'},{...deps,readTurns:()=>recorded,
      readRun:()=>({...attempt,...bad})}),/no recorded input and reply/);
  }
  // An agent of the workflow was deleted. Reopening Work never helped; another agent for the step does.
  for (const [gone,words] of [['luna',/^This agent is not on the station any more\. Choose another one for the step with Change agent\.$/],['pixel',/^The agent of a later step is not on the station any more\. .* for that step with Change agent\.$/]])
    await assert.rejects(perform({...b,op:'context'},{...deps,agentOf:id=>id===gone?null:deps.agentOf(id)}),e=>words.test(e.message));
  const c=await fire('context');
  assert.deepEqual(c.files,['graph.svg']);assert.equal(c.received,'5 and 9');
  assert.deepEqual(c.tail.map(t=>t.agentId),['pixel']); assert.equal(calls.length,0);
  // The first step was removed since. The attempt still belongs to the step
  // that made it, and never to a new one that Luna took later.
  row.tasks=tasks.slice(1).map((t,i)=>({...t,id:key+'_d'+(i+1)}));
  const kept=await fire('context');
  assert.equal(kept.instruction,'Add them');
  assert.deepEqual(kept.tail.map(t=>t.agentId),['pixel']);
  row.tasks=[{...tasks[0],id:key+'_d0'},{id:key+'_d0a1b2c3d',aid:'luna',text:'Translate'}];
  await assert.rejects(fire('context'),/step assignment changed/);
  row.tasks=tasks;
  b.token=c.token;
  for(const invalid of [{agentId:'pixel'},{line:'not-this-line'},{jobId:'other'},{dockId:key+'_d2'},{runId:'r3'},{token:null}])
    await assert.rejects(fire('try',invalid));
  const missing=tx.shift();await assert.rejects(fire('try'));tx.unshift(missing);
  job.status='held';await assert.rejects(fire('try'));job.status='delivered';
  assert.equal(calls.length,0);
  const before=JSON.stringify([row,job,attempt,tx]);
  const trial=await fire('try');
  assert.equal(calls[0].agentId,'luna');
  assert.match(calls[0].user,/5 and 9/);
  assert.doesNotMatch(calls[0].user,/PRIVATE OLD ANSWER|OLD INSTRUCTION/);
  const messages=[{role:'user',text:'SECRET COACHING. Use numerals.'}];
  assert.ok((await fire('coach',{messages})).out);
  assert.match(calls[1].user,/SECRET COACHING/);assert.match(calls[1].user,/PRIVATE OLD ANSWER/);
  messages.push({role:'assistant',text:'I agree.'});
  const proposal=await fire('propose',{messages});
  assert.ok(!proposal.approval);
  const cold=await fire('cold',{messages});
  assert.deepEqual(calls[3],calls[0]);
  assert.doesNotMatch(JSON.stringify(calls[3]),/SECRET COACHING|PRIVATE OLD ANSWER|OLD INSTRUCTION/);
  const next={index:1,previous:cold.out,approval:cold.approval};
  await assert.rejects(fire('next',{...next,approval:trial.approval}));
  await assert.rejects(fire('next',{...next,index:2}));
  await fire('next',next);
  assert.equal(calls.length,5);
  assert.equal(calls[4].agentId,'pixel');assert.ok(calls[4].user.includes(cold.out));
  assert.equal(JSON.stringify([row,job,attempt,tx]),before);
  row.tasks[2].text='Changed downstream';await assert.rejects(fire('next',next));
  const old=deps.call;let resolve;
  const latest=await fire('context');
  deps.call=async(req,check)=>{
    assert.equal(check(),true);
    const original=tx.pop();
    try { assert.throws(check,/no recorded input/); }
    finally { tx.push(original); }
    return {ok:false,error:'Source lost'};
  };
  await assert.rejects(fire('try',{token:latest.token}),/Source lost/);
  deps.call=()=>new Promise(r=>{resolve=r;});
  const draft={op:'try',agentId:'luna',instruction:'Hello'};
  const pending=perform(draft,deps);
  await assert.rejects(perform(draft,deps));
  resolve({ok:true,out:'Draft'});assert.equal((await pending).out,'Draft');
  deps.call=old;
  // Draft runs have their own provenance. A user cannot label edited text
  // as a model handoff, reuse another plan's answer or turn a test into a job.
  const start={op:'rehearse',inbox:'Synthetic orders',step:0,plan:tasks};
  const one=await perform(start,deps);
  const two={...start,step:1,pass:one.pass,received:one.out};
  await assert.rejects(perform({...two,received:'changed'},deps));
  await assert.rejects(perform({...two,inbox:'changed'},deps));
  await assert.rejects(perform({...two,plan:[tasks[0],tasks[2]]},deps));
  const answer=await perform(two,deps);
  assert.equal(calls.at(-1).agentId,'luna');
  assert.equal(JSON.parse(calls.at(-1).user).originalRequest,start.inbox);
  const sample={...two,op:'context',output:answer.out,receipt:answer.receipt};
  await assert.rejects(perform({...sample,jobId:'job-1'},deps));
  await assert.rejects(perform({...sample,output:'edited'},deps));
  const ctx=await perform(sample,deps);
  assert.equal(ctx.received,one.out);
  const retry={...sample,token:ctx.token,instruction:'Add them precisely'};
  await perform({...retry,op:'coach',messages:messages.slice(0,1),tested:'LATEST TEST'},deps);
  assert.match(calls.at(-1).user,/LATEST TEST/);
  const clean=await perform({...retry,op:'cold',messages,tested:'LATEST TEST'},deps);
  assert.doesNotMatch(calls.at(-1).user,/LATEST TEST|SECRET COACHING/);
  await perform({...retry,op:'next',index:1,previous:clean.out,approval:clean.approval},deps);
  assert.equal(calls.at(-1).agentId,'pixel');
  // A reply that ended early is a reply: every step action hands it over with the reason (0.17 review D2).
  {
    const cut='This reply was cut short: it reached its length limit. Ask for a shorter answer.', says=(out,more)=>({...deps,call:async()=>({ok:true,out,...more,model:'demo',usd:0.02})});
    const half=await perform(start,says('Half',{cut}));
    assert.deepEqual([half.out,half.cut,half.usd],['Half',cut,0.02]);
    assert.ok((await perform({...two,pass:half.pass,received:half.out},deps)).out,'the next step can still be tested on it when the person asks');
    assert.equal((await perform({...retry,op:'cold'},says('Half',{cut}))).cut,cut);
    const talk={...retry,op:'coach',messages:messages.slice(0,1)};
    assert.equal((await perform(talk,says('Half',{cut}))).cut,cut);
    assert.equal((await perform({...retry,op:'propose',messages},says('Half',{cut}))).cut,cut);
    assert.equal('cut' in await perform(start,says('Whole')),false,'a whole reply says nothing');
    // Longer than the next step or the next message can take: shown as far as that goes, not refused after it was paid for.
    const test=await perform(start,says('x'.repeat(63999)+'😀 and more'));
    assert.equal(test.out,'x'.repeat(63999),'no half character at the end');
    assert.equal(test.cut,'This reply was cut short: it is longer than a test can hold. Ask for a shorter answer.');
    assert.ok((await perform({...two,pass:test.pass,received:test.out},deps)).out);
    const chat=await perform(talk,says('y'.repeat(40000)));
    assert.equal(chat.out.length,32000);assert.match(chat.cut,/longer than this chat can hold/);
    assert.ok((await perform({...talk,messages:[...talk.messages,{role:'assistant',text:chat.out},{role:'user',text:'Shorter'}]},deps)).ok,'the talk goes on after it');
    await assert.rejects(perform({...retry,op:'propose',messages},says('z'.repeat(2001))),/too long/,'an instruction must fit its box');
  }
  const first={...start,receipt:one.receipt,output:one.out,op:'context'};
  const source=await perform(first,deps);
  const tested=await perform({...first,token:source.token,op:'cold',instruction:'Get totals'},deps);
  await perform({...first,token:source.token,op:'next',index:1,previous:tested.out,approval:tested.approval,instruction:'Get totals'},deps);
  assert.equal(calls.at(-1).agentId,'luna');
  const floorJob={...job,line:'physical',runs:[{...b,dockId:'desk'}]};
  const legacy={...deps,readJob:()=>floorJob,readStation:()=>({props:[{id:'desk',t:'bay',agentId:'luna',brief:'Old'}]}),
    readRun:()=>({...attempt,lineId:'physical',dockId:'desk'}),readPlan:()=>({dockBays:[{propId:'desk',agentId:'luna'}],
    agentOfDock:{desk:'luna'},lineOfDock:{desk:'physical'},lines:[{lineId:'physical'}]})};
  const physical={...b,line:'physical',dockId:'desk',op:'context'};
  const single={...floorJob,entry:'steptest',status:'problem',outcome:'stopped_short',
    stop:{code:'no_outbox',dockId:'desk',agentId:'luna'},
    runs:[{...floorJob.runs[0],reason:'done',outcome:'succeeded'}]};
  assert.equal((await perform(physical,{...legacy,readJob:()=>single})).instruction,'Old');
  for(const fault of [{entry:'manual'},{stop:{code:'held'}},{unapproved:true},{continuationIssue:{}},
    {runs:[{...single.runs[0],reason:'cancelled'}]},{runs:[{...single.runs[0],finishReason:'length'}]},
    {runs:[{...single.runs[0],outcome:'cut_short'}]},{runs:[...single.runs,...single.runs]}])
    await assert.rejects(perform(physical,{...legacy,readJob:()=>({...single,...fault})}));
  const real=await perform(physical,legacy);
  assert.equal(real.instruction,'Old');
  // A person decided the review and the job was delivered: its steps are finished, so Improve works on them. Not while it waits.
  const decided={...floorJob,status:'delivered',outcome:'delivered',endedAt:500,continuation:{version:1,revision:6,phase:'complete',publication:{state:'confirmed'}}};
  assert.equal((await perform(physical,{...legacy,readJob:()=>decided})).instruction,'Old');
  for(const open of [{status:'held'},{unapproved:true},{continuationIssue:{}},{continuation:{...decided.continuation,phase:'held'}},
    {continuation:{...decided.continuation,publication:{state:'uncertain'}}}])
    await assert.rejects(perform(physical,{...legacy,readJob:()=>({...decided,...open})}),/Choose a finished step/);
  assert.ok((await perform({...physical,instruction:'New',op:'try',token:real.token},legacy)).ok);
  // Split tasks carry a different frame. They must never send the old
  // brief, file paths or sibling work into a clean test.
  const oldPath='C:/Data/old-reference.jpg';
  for(const [frame,expected] of [
    [Pipeline.partHandoff('Original request','only this part',0,2,1,'OLD BRIEF',[oldPath]),'only this part'],
    [Pipeline.handoffInput({original:'Original request',output:'received from another line',files:[oldPath]}),'received from another line'],
    [Pipeline.handoffPrompt('Original request','orion','unreviewed text',1,'','YOUR VERDICT DECIDES THE LOOP GATE AFTER YOU: OLD BRIEF'),'unreviewed text']
  ]) {
    tx[0].content=frame;
    const ctx=await perform(physical,legacy);
    assert.equal(ctx.received,expected);
    await perform({...physical,instruction:'New',op:'cold',token:ctx.token},legacy);
    const payload=calls.at(-1).user;
    assert.equal(JSON.parse(payload).received,expected);
    assert.equal(JSON.parse(payload).originalRequest,'Original request');
    assert.doesNotMatch(payload,/old-reference|OLD BRIEF|YOUR PART|FILES IT MADE/);
  }
  tx[0].content=Pipeline.partHandoff('Original request','only this part',0,2,1,'OLD BRIEF',[oldPath]).slice(0,200);
  await assert.rejects(perform(physical,legacy),/incomplete/);
  tx[0].content='Do this';
  const plan=legacy.readPlan(), st=legacy.readStation();
  plan.dockBays.push({propId:'second',agentId:'pixel'});
  plan.agentOfDock.second='pixel';plan.lineOfDock.second='physical';
  st.props.push({id:'second',t:'bay',agentId:'pixel',brief:'Check'});
  const chain={...legacy,readPlan:()=>plan,readStation:()=>st};
  for(const flag of [{},{gated:true},{deadEnd:true}]){
    plan.dockChains={desk:{next:['second'],outbox:false,...flag}};
    const ctx=await perform(physical,chain);
    assert.equal(ctx.tail.length,flag.gated||flag.deadEnd?0:1);
  }
  console.log('improve: original attempt, clean retries, approved continuation, isolation, stale input and legacy bays passed');
})().catch(e=>{console.error(e);process.exitCode=1;});
