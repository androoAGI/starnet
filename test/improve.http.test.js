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
const key=['sk','or','v1','fixture'].join('-');
const MODEL='workflows/model';
(async()=>{
  const fake=await model(MODEL,b=>{
    const input=JSON.stringify(b.messages.filter(m=>m.role==='user'));
    if(input.includes('WRITE IT LONG')){const n=Math.min(4000,b.max_tokens||4000);return {text:Array(n).fill('word').join(' '),finish:n<4000?'length':'stop'};}
    if(input.includes('BREAK OFF'))return {text:'Half an',finish:'length'};
    const all=JSON.stringify(b.messages);
    if(all.includes('Coach the user'))return {text:'COACH-ONLY direction.'};
    if(all.includes('Write only the proposed'))return {text:'List two colors.'};
    if(all.includes('Do this step once'))return {text:input.includes('Ink + clay')?'Checked.':'Ink + clay'};
    return {text:input.includes('linen-clay-ink')?'Three designs based on those colors.':'Etsy findings for Luna: linen-clay-ink'};
  });
  const server=SidecarFixture.create({prefix:'improve-',env:{
    SKYNET_OPENROUTER_BASE:fake.base, STARNET_OPENROUTER_BASE:fake.base,
    SKYNET_OPENROUTER_KEY:key, STARNET_OPENROUTER_KEY:key,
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
    const plan={name:'Etsy prints',room:demo.rooms.r3,tasks:[{aid:'sage',text:'Research Etsy prints.'},{aid:'luna',text:'Design three options from the findings.'},{aid:'kai',text:'Check the artwork.'}]};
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
    const luna=job.runs.find(r=>r.agentId==='luna');
    const orig={jobId:item.id,line:id,agentId:'luna',dockId:luna.dockId,runId:luna.runId};
    const post=async b=>api('/api/routing/improve','POST',{...orig,...b});
    const ok=async b=>{const res=await post(b);assert.equal(res.status,200,JSON.stringify(res).slice(0,320));return res.j;};
    const snapshot=async()=>({cron:(await api('/api/cron')).j.jobs,line:(await api('/api/line-jobs/'+item.id)).j.job,
      room:(await api('/api/save?agent=agent')).j.save.station.meta.workflows});
    const before=await snapshot(), used=fake.seen.length;
    const context=await ok({op:'context'});
    assert.match(context.received,/linen-clay-ink/);
    assert.match(context.produced,/Three designs/);
    assert.deepEqual(context.tail.map(s=>s.agentId),['kai']);
    const base={token:context.token,instruction:context.instruction};
    assert.notEqual((await post({...base,op:'try',dockId})).status,200);
    assert.notEqual((await post({...base,op:'try',agentId:'kai'})).status,200);
    assert.equal(fake.seen.length,used);
    const messages=[{role:'user',text:'Please keep this to two colors. COACH-ONLY'}];
    const coached=await ok({...base,op:'coach',messages});
    messages.push({role:'assistant',text:coached.out});
    const proposed=await ok({...base,op:'propose',messages});
    assert.equal(proposed.out,'List two colors.');
    const cold=await ok({...base,op:'cold',instruction:proposed.out,messages});
    const req=JSON.stringify(fake.seen.at(-1).messages);
    assert.match(req,/List two colors/);assert.match(req,/linen-clay-ink/);
    assert.doesNotMatch(req,/COACH-ONLY|Three designs/);
    assert.equal(cold.out,'Ink + clay');
    assert.equal(fake.seen.at(-1).tools?.length||0,0);
    const retry=await ok({...base,op:'try',instruction:'List the first two colors.'});
    const cont={...base,op:'next',index:1,approval:retry.approval};
    assert.notEqual((await post({...cont,previous:'altered'})).status,200);
    const rest=await ok({...cont,previous:retry.out});
    assert.equal(rest.out,'Checked.');
    assert.equal(fake.seen.length,used+5);
    // An answer of 4,000 tokens comes back whole, and one that ended early comes back with the reason (0.17 review D2).
    const long=await ok({...base,op:'try',instruction:'WRITE IT LONG'});
    assert.deepEqual([long.out.split(' ').length,long.cut],[4000,undefined]);
    const half=await ok({...base,op:'try',instruction:'BREAK OFF'});
    assert.deepEqual([half.out,half.cut],['Half an','This reply was cut short: it reached its length limit. Ask for a shorter answer.']);
    assert.deepEqual(await snapshot(),before);
    console.log('Improve: scheduled source, exact handoff, coaching, cold test, isolated retry and downstream preview checked.');
  } finally { await server.dispose();await fake.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});
