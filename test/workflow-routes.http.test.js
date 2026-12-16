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
    assert.ok(R.change(st,env,{...plan,routeVersion:JSON.stringify(previous)},'archived',id).ok);
    await publishFloor(server,st.serialize(),{label:'an archived route'});
    const start=fake.seen.length;
    // This is a streaming endpoint. HTTP 200 opens the stream, while
    // the scheduler's settled status records the actual outcome.
    await trigger();
    assert.equal(fake.seen.length,start);
    const routine=(await api('/api/cron')).j.jobs.find(j=>j.id===result.saved.id);
    assert.equal(routine.lastStatus,'error',JSON.stringify(routine).slice(-460));
    assert.match(routine.lastError,/workflow.changed/i);
    console.log('workflow-routes.http: scheduled record, cross-room Run Now and stale schedule refusal passed');
  } finally { await server.dispose();await fake.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});
