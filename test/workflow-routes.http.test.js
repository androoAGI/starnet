/* A local scripted provider and a fresh sidecar. No user station, credentials,
   live model or persistent schedule. Run Now exercises the saved cron record. */
'use strict';
const assert=require('node:assert/strict');
const {SidecarFixture}=require('./helpers/sidecar-fixture');
const {model,sleep}=require('./helpers/desk-station');
const {publishFloor}=require('./helpers/saved-floor');
const WorldModel=require('../frontend/app/worldmodel');
const Pipeline=require('../frontend/app/pipeline');
const R=require('../frontend/app/workroutes');
const {saveLineSchedule}=require('../frontend/app/workflowpanel');
const MODEL='workflows/model';
(async()=>{
  const fake=await model(MODEL,b=>{
    const input=JSON.stringify(b.messages.filter(m=>m.role==='user'));
    return {text:input.includes('linen-clay-ink')?'Three designs based on those colors.':'Etsy findings for Luna: linen-clay-ink'};
  });
  const server=SidecarFixture.create({prefix:'workflow-routes-',env:{
    SKYNET_OPENROUTER_BASE:fake.base, STARNET_OPENROUTER_BASE:fake.base,
    SKYNET_OPENROUTER_KEY:'sk-or-v1-fixture', STARNET_OPENROUTER_KEY:'sk-or-v1-fixture',
    SKYNET_DEFAULT_MODEL:MODEL,STARNET_DEFAULT_MODEL:MODEL,SKYNET_AUX_BUDGET:'0',STARNET_CLOUD_URL:'',
    STARNET_LIVE_PRICES:'0',STARNET_REFLECTION:'0',STARNET_STUDY:'0',STARNET_QUEST_REFRESH:'0'
  }});
  const api=async(path,method='GET',body)=>{
    const ans=method==='POST'?await server.deskJson(method,path,body):await server.json(method,path,body);
    return {status:ans.status,j:ans.body};
  };
  try {
    const demo=require('../dev/seed-living-repeat').fixture({prewired:false});
    const st=WorldModel.create(demo.save.doc.station), env={WorldModel,Pipeline};
    const id='wf_'+'a'.repeat(24), dockId=id+'_d0';
    const plan={name:'Etsy prints',room:demo.rooms.r3,tasks:[{aid:'sage',text:'Research Etsy prints.'},{aid:'luna',text:'Design three options from the findings.'}]};
    const saved=R.change(st,env,plan,'saved',id);
    assert.ok(saved.ok);
    // Work sends back the steps it opened. Each keeps its own id.
    const opened=(row,tasks=plan.tasks)=>({...plan,routeVersion:JSON.stringify(row),
      tasks:tasks.map((t,i)=>({...t,id:row.tasks[i].id}))});
    const other='wf_'+'e'.repeat(24);
    const independent=[{aid:'kai',text:'Check the poster layout.'}];
    assert.ok(R.change(st,env,{...plan,name:'Posters',tasks:independent},'saved',other).ok);
    await server.start();
    await publishFloor(server,st.serialize(),{label:'a saved route across two rooms'});
    const roster=['agent','sage','luna','orion','kai','vega'].map(agentId=>({agentId,name:agentId,provider:'openrouter',model:MODEL}));
    assert.equal((await server.json('POST','/api/roster',{updatedAt:Date.now(),agents:roster})).status,200);
    const result=await saveLineSchedule(api,{agentId:'sage',dockId,name:plan.name,prompt:plan.tasks[0].text,
      schedule:'0 0 2 1 *',tz:'America/New_York'});
    assert.ok(result.saved,result.error);
    const trigger=()=>server.json('POST','/api/cron/run',{id:result.saved.id});
    const fired=await trigger();
    assert.equal(fired.status,200,String(fired.text).slice(0,220));
    let item;
    for(let i=0;i<96;i++){
      const res=await server.json('GET','/api/line-jobs?line='+id);
      item=res.body?.jobs?.[0];
      if(item && item.status!=='running') break;
      await sleep(250);
    }
    assert.equal(item?.line,id,JSON.stringify(item)?.slice(0,200));
    assert.equal(item.status,'delivered',item.error||JSON.stringify(fired.body).slice(0,200));
    assert.ok(fake.seen.some(b=>b.messages.some(m=>m.role==='user' && JSON.stringify(m.content).includes('linen-clay-ink'))));
    const receipt=await server.json('GET','/api/line-jobs/'+item.id);
    const job=receipt.body.job || receipt.body;
    assert.deepEqual(job.runs.map(r=>r.agentId).reverse(),['sage','luna']);
    assert.deepEqual(job.runs.map(r=>r.dockId).reverse(),[dockId,id+'_d1']);
    // Floor appearance can change without recreating a schedule, losing a receipt
    // or invoking the provider. Only the original entry dock can run that schedule.
    let previous=saved.row;
    for(const physical of [true,false]) {
      const d={...previous,routeVersion:JSON.stringify(previous)};
      const before=fake.seen.length, preview=R.preview(st,env,d,id,physical);
      assert.ok(preview.ok,preview.msg);
      const res=R.change(st,env,d,'saved',id,preview);
      assert.ok(res.ok,res.msg); previous=res.row;
      await publishFloor(server,st.serialize(),{label:'change floor appearance'});
      const existing=(await api('/api/cron')).j.jobs.find(j=>j.id===result.saved.id);
      assert.equal(existing.dockId,dockId);
      assert.equal(fake.seen.length,before);
      assert.equal((await server.json('GET','/api/line-jobs/'+item.id)).body.job.id,item.id);
      assert.equal((await trigger()).status,200);
      assert.ok(fake.seen.length>=before+2);
    }
    assert.ok(R.change(st,env,opened(previous),'archived',id).ok);
    await publishFloor(server,st.serialize(),{label:'an archived route'});
    const start=fake.seen.length;
    // This is a streaming endpoint. HTTP 200 opens the stream, while
    // the scheduler's settled status records the actual outcome.
    await trigger();
    assert.equal(fake.seen.length,start);
    const routine=(await api('/api/cron')).j.jobs.find(j=>j.id===result.saved.id);
    assert.equal(routine.lastStatus,'error',JSON.stringify(routine).slice(-460));
    assert.match(routine.lastError,/workflow has changed: it was archived, or one of its agents or computers is gone/);
    console.log('workflow-routes.http: scheduled record, cross-room Run Now and stale schedule refusal passed');
    const archived=R.rows(st,Pipeline).find(r=>r.id===id);
    const renewed=R.change(st,env,opened(archived),'saved',id);
    assert.ok(renewed.ok);
    previous=renewed.row;
    await publishFloor(server,st.serialize(),{label:'restore archived workflow'});
    // Review the changes against all matching schedules, including a custom
    // paused one. Save in place through the same API Work calls.
    const edit=workflowEdit=>api('/api/cron/update','POST',{workflowEdit});
    const getJobs=async()=> (await api('/api/cron')).j.jobs.filter(j=>j.dockId===dockId);
    const custom=await saveLineSchedule(api,{agentId:'sage',dockId,name:'Friday edition',prompt:'Custom Friday message',
      schedule:'35 8 * * 5',tz:'America/New_York'});
    assert.ok(custom.saved,custom.error);
    const tasks=[{aid:'orion',text:'Look for winter print trends.'},{aid:'luna',text:'Write a short winter brief.'}];
    const req={op:'review',id,tasks};
    const stale=(await edit(req)).j;
    assert.equal(stale.summary?.length,2,JSON.stringify(stale).slice(0,210));
    const pause=await api('/api/cron/update','POST',{id:custom.saved.id,patch:{enabled:false}});
    assert.equal(pause.status,200);
    assert.equal((await edit({...req,op:'hold',stamp:stale.stamp})).status,409,'an old review cannot re-enable or change a paused schedule');
    const sample=(line,expectedSteps)=>api('/api/routing/sample','POST',{
      line,expectedSteps,text:expectedSteps?.[0]?.text || 'Research Etsy prints.',requestId:require('node:crypto').randomUUID()
    });
    // A second tab starting a run after review takes priority over the save.
    const beforeRun=(await edit(req)).j;
    let parked;
    const park=req=>{if(req.url.includes('/chat/completions') && !parked){req.pause();parked=req;}};
    fake.srv.on('request',park);
    const active=sample(id,plan.tasks);
    try {
      for(let i=0;i<160 && !parked;i++) await sleep(50);
      assert.ok(parked,'the current workflow reached the local provider');
      assert.equal((await edit({...req,op:'hold',stamp:beforeRun.stamp})).status,409);
      assert.equal((await getJobs()).find(j=>j.id===result.saved.id).enabled,true);
    } finally {
      fake.srv.off('request',park);
      parked?.resume();
    }
    assert.equal((await active).status,200);
    const prior=await getJobs(), count=fake.seen.length;
    const review=(await edit(req)).j;
    assert.ok(review.summary.some(j=>j.custom && !j.enabled));
    // step 1 changed under a schedule with its own request: nothing is saved until the person says what its runs ask for (0.17 hold 4a)
    const unasked=await edit({...req,op:'hold',stamp:review.stamp});
    assert.equal(unasked.status,409); assert.match(unasked.j.error,/its own request/);
    assert.equal(review.summary.find(j=>j.custom).request,'Custom Friday message','the review carries the hidden words');
    assert.deepEqual(await getJobs(),prior,'and the schedules are as they were');
    const requests={[custom.saved.id]:{use:'own'}};
    const held=(await edit({...req,op:'hold',stamp:review.stamp,requests})).j;
    assert.ok(held.ticket,JSON.stringify(held));
    assert.ok((await getJobs()).every(j=>!j.enabled));
    assert.notEqual((await trigger()).status,200,'Run Now waits while the editor owns the schedule');
    assert.equal(fake.seen.length,count);
    assert.equal((await sample(id,plan.tasks)).status,409,'a held edit refuses a second window');
    assert.equal((await sample(id)).status,409,'even older clients respect a hold');
    assert.equal(fake.seen.length,count);
    assert.equal((await sample(other,independent)).status,200,'an unrelated line can still run');
    const afterIndependent=fake.seen.length;
    assert.ok(afterIndependent>count);
    assert.equal((await edit({op:'finish',ticket:held.ticket})).status,409,'a write must be confirmed against the new saved station');
    const revised=R.change(st,env,opened(previous,tasks),'saved',id);
    assert.ok(revised.ok,revised.msg);
    await publishFloor(server,st.serialize(),{label:'edit scheduled workflow'});
    assert.equal((await sample(id,tasks)).status,409,'still held after publishing the new floor');
    const applied=await edit({op:'finish',ticket:held.ticket});
    assert.equal(applied.status,200,JSON.stringify(applied.j));
    assert.equal((await edit({op:'finish',ticket:held.ticket})).status,409,'a confirmation is single-use');
    assert.equal((await sample(id,plan.tasks)).status,409,'a stale first prompt is refused');
    assert.equal((await sample(id,[tasks[0],plan.tasks[1]])).status,409,'a stale downstream step is refused');
    assert.equal(fake.seen.length,afterIndependent,'saving and stale submissions never invoke the provider');
    assert.equal((await sample(id)).status,200,'older clients can run once the edit is complete');
    await server.restart();
    const after=await getJobs();
    assert.equal(after.length,2);
    for(const old of prior) {
      const row=after.find(v=>v.id===old.id);
      assert.ok(row);
      assert.equal(row.agentId,'orion');
      assert.equal(row.prompt,old.id===result.saved.id?tasks[0].text:old.prompt);
      assert.equal(row.nextRunAt,old.nextRunAt);
      assert.equal(row.enabled,old.enabled);
      assert.deepEqual(row.schedule,old.schedule);
    }
    assert.equal((await server.json('GET','/api/line-jobs/'+item.id)).body.job.id,item.id);
    const scheduledStart=fake.seen.length;
    assert.equal((await trigger()).status,200);
    assert.ok(fake.seen.slice(scheduledStart).some(b=>JSON.stringify(b.messages).includes(tasks[0].text)));
    assert.ok(fake.seen.slice(scheduledStart).some(b=>JSON.stringify(b.messages).includes(tasks[1].text)));
    // the kept request goes out as it was written, along with step 1 as it is now
    const ownStart=fake.seen.length;
    const ownRun=await api('/api/cron/run','POST',{id:custom.saved.id});
    assert.equal(ownRun.status,200,String(ownRun.text||'').slice(0,200));
    const ownFirst=JSON.stringify(fake.seen[ownStart]?.messages||[]);
    assert.ok(ownFirst.includes('Custom Friday message')&&ownFirst.includes(tasks[0].text)&&!ownFirst.includes(plan.tasks[0].text||plan.tasks[0]),ownFirst.slice(-600));
    // Undoing only a downstream instruction may keep the same first agent
    // and dock. The binding must still reject a mixed version without spend.
    const changed=R.change(st,env,opened(revised.row,[tasks[0],plan.tasks[1]]),'saved',id);
    assert.ok(changed.ok);
    await publishFloor(server,st.serialize(),{label:'stale second instruction'});
    const used=fake.seen.length;
    assert.notEqual((await trigger()).status,200);
    assert.equal(fake.seen.length,used);
    // It says "review the steps in Work": the station lists both schedules as waiting, and the review of the steps as they are lets them run (0.17 hold)
    assert.deepEqual((await getJobs()).map(j=>j.stepsChanged),[true,true]);
    const asIs={op:'review',id,tasks:[tasks[0],plan.tasks[1]]}, again=(await edit(asIs)).j;
    const waiting=(await edit({...asIs,op:'hold',stamp:again.stamp,requests})).j;
    assert.ok(waiting.ticket,JSON.stringify(waiting));
    assert.equal((await edit({op:'finish',ticket:waiting.ticket})).status,200);
    assert.deepEqual((await getJobs()).map(j=>j.stepsChanged),[undefined,undefined]);
    assert.equal((await trigger()).status,200,'approved as they are: it runs');
    assert.ok(fake.seen.slice(used).some(b=>JSON.stringify(b.messages).includes(plan.tasks[1].text)));
    // Remove the first step. The schedule starts at the one that is first
    // now, and its run belongs to that step.
    const full=R.change(st,env,opened(changed.row,tasks),'saved',id);
    assert.ok(full.ok,full.msg);
    await publishFloor(server,st.serialize(),{label:'both steps again'});
    const less={op:'review',id,tasks:[tasks[1]]}, second=id+'_d1';
    const hold=(await edit({...less,op:'hold',stamp:(await edit(less)).j.stamp,requests})).j;
    assert.ok(hold.ticket,JSON.stringify(hold));
    const single=R.change(st,env,{...opened(full.row),tasks:[full.row.tasks[1]]},'saved',id);
    assert.ok(single.ok,single.msg);
    await publishFloor(server,st.serialize(),{label:'first step removed'});
    const kept=await edit({op:'finish',ticket:hold.ticket});
    assert.equal(kept.status,200,JSON.stringify(kept.j));
    const follow=(await api('/api/cron')).j.jobs.find(j=>j.id===result.saved.id);
    assert.deepEqual([follow.dockId,follow.agentId,follow.prompt,follow.enabled],[second,'luna',tasks[1].text,true]);
    const from=fake.seen.length;
    assert.equal((await trigger()).status,200);
    assert.ok(fake.seen.length>from && !fake.seen.slice(from).some(b=>JSON.stringify(b.messages).includes(tasks[0].text)));
    const last=(await server.json('GET','/api/line-jobs?line='+id)).body.jobs[0];
    const lastRun=(await server.json('GET','/api/line-jobs/'+last.id)).body.job.runs;
    assert.deepEqual(lastRun.map(r=>[r.agentId,r.dockId]),[['luna',second]]);
    // Undo in the station puts the first step back in front of both the
    // schedule above and one made since. Neither may skip it.
    const since=await saveLineSchedule(api,{agentId:'luna',dockId:second,name:'Made since',prompt:'Write the Monday brief.',
      schedule:'40 9 * * 1',tz:'America/New_York'});
    assert.ok(since.saved,since.error);
    st.setWorkflows(st.doc().meta.workflows.map(w=>w.id===id?full.row:w));
    await publishFloor(server,st.serialize(),{label:'first step back'});
    const calls=fake.seen.length;
    for(const job of [result.saved,since.saved]) {
      const res=await server.json('POST','/api/cron/run',{id:job.id});
      assert.notEqual(res.status,200);
      assert.match(res.text,/Reopen it in Work and review the steps/);
    }
    assert.equal(fake.seen.length,calls,'nothing ran from the middle');
    console.log('scheduled edits: agents, prompts, delivery history, restart and stale saves checked');
  } finally { await server.dispose();await fake.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});
