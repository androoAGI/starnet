'use strict';
const assert=require('node:assert/strict');
const app=f=>require('../frontend/app/'+f);
const M=app('stripmodel'), P=app('pipeline'), routes=app('workroutes'), WM=app('worldmodel');
const commit=app('improvecommit'), server=require('../sidecar/workflow-edit');
const demo=require('../dev/seed-living-repeat').fixture();
const id='wf_'+'c'.repeat(24), room=demo.rooms.r3;
const later=new Date(Date.now()+86400000).toISOString();
const schedule={id:'morning',name:'Morning',agentId:'orion',dockId:id+'_d0',prompt:'First',
  runsLine:true,enabled:true,state:'scheduled',nextRunAt:later};
const tick=()=>new Promise(r=>setImmediate(r));
function fixture(mode='saved') {
  const st=WM.create(structuredClone(demo.save.doc.station));
  const bay=st.props().find(p=>p.t==='bay');
  const prop=t=>st.props().find(p=>p.t===t).id;
  st.setPropHands(bay.id,'Keep this handoff');
  st.setPropBrief(bay.id,'Existing brief');
  const row={id,room,name:'Review',mode,appId:'board',appCreatedAt:3,
    tasks:[{id:id+'_d0',aid:'orion',text:'First'},{id:id+'_d1',aid:'orion',text:'Second'}]};
  if(mode!=='floor') st.setWorkflows([{...row,id:'wf_'+'b'.repeat(24)},row]);
  const line=()=>{
    if(mode!=='floor') return routes.lines(st,P).find(l=>l.key===id);
    const p=st.propById(bay.id);
    return {key:prop('intake'),intakeId:prop('intake'),roomId:room,name:'Legacy',outbox:prop('outbox'),
      outboxes:[prop('outbox')],steps:[{...p,brief:p.brief||''}],flow:{order:[bay.id]}};
  };
  const l=line(),d={key:l.key,name:l.name,i:0,tasks:M.tasksOf(l),version:M.sig(l),room,
    routeVersion:l.route && JSON.stringify(row),appId:l.route?.row.appId,appCreatedAt:l.route?.row.appCreatedAt,
    dirty:false,locked:!M.simple(l),job:{id:'prior',line:l.key,status:'delivered',output:'Old result'}};
  const state={jobs:[],ops:[],updates:[],warnings:[],writes:0,doc:st.serialize(),active:true};
  const ctx={now:Date.now,running:()=>false,read:()=>({status:'ok',doc:{station:state.doc}}),
    jobs:()=>state.jobs,leases:new Map(),degraded:()=>false,hasAgent:()=>true,parseAgent:v=>v,
    scan:()=>({ok:true}),withCronWrite:async change=>{state.jobs=change(state.jobs);}};
  const ui={floor:()=>({st,lines:[line()]}),lineOf:(f,k)=>f.lines.find(x=>x.key===k),
    env:()=>({Pipeline:P}),routes,esc:t=>String(t).replaceAll('<','&lt;'),name:String,
    demo:()=>false,focus(){},poll(){},paint(){},sync(){state.writes++;},
    get:async p=>({status:200,j:p==='/api/cron'?{jobs:state.jobs,scheduler:{held:state.hold}}:{save:{station:state.doc}}}),
    async post(url,{workflowEdit:req}) {
      assert.equal(url,'/api/cron/update');
      state.ops.push(req.op);
      return server.handle(req,{...ctx,json:(status,j)=>({status,j})});
    },
    async confirmWorkflow(record) {
      if(state.interrupt) return false;
      state.doc=st.serialize();
      return record.workflow?routes.recorded(state.doc,record.workflow):M.recorded(state.doc,record);
    }};
  const typed=require('../frontend/app/workflowedit').words();
  const c=commit.create({ui,typed,active:v=>v===d && state.active,btn:(a,s)=>s,
    warn:msg=>state.warnings.push(msg),changed:(v,e)=>state.updates.push(e)});
  return {st,line,d,state,c,typed,apply:text=>c.apply(c.capture(d,d.i),text)};
}

// Words typed for a schedule's own request in Improve's review belong to that schedule: Back keeps them, and Undo never sends them unseen (R12-22).
async function requestWords() {
  const {d,state,c,typed,apply}=fixture('saved'); let el=null;
  state.jobs=[{...schedule,prompt:'Include sales for New York.'}];
  global.document={getElementById:id=>id==='ws-request-0'?el:null};
  const box=()=>(/<textarea[^>]*>([^<]*)/.exec(c.html(d))||[])[1], change=async()=>{el=null;apply('First, but shorter');for(let i=0;i<30;i++)await tick();};
  await change(); assert.equal(box(),'Include sales for New York.');
  el={dataset:{job:'morning'},defaultValue:'Include sales for New York.',value:'Include sales for Boston.'}; c.html(d);
  assert.deepEqual([typed.all.get('morning').text,d.dirty],['Include sales for Boston.',false],'kept for that schedule, and no step counts as changed');
  c.click('edit-back',d); await change();
  assert.equal(box(),'Include sales for Boston.','Back and the same review again: the words are there');
  // another window's newer words come in: the review shows them, and Apply sends them only once a person here chose them
  el=null; typed.all.get('morning').text='Include sales for Denver.';
  assert.equal(box(),'Include sales for Denver.','never an older copy');
  c.click('edit-apply',d); for(let i=0;i<30;i++)await tick();
  assert.match(c.html(d),/This request changed in another window\. Choose what runs ask for\./); assert.equal(state.jobs[0].prompt,'Include sales for New York.');
  c.click('edit-own:0',d);
  c.click('edit-apply',d); for(let i=0;i<60;i++)await tick();
  assert.deepEqual([state.jobs[0].prompt,typed.all.size,state.warnings],['Include sales for Denver.',0,[]],'applied once, and nothing left over');
  // Undo with words typed for that request: it asks first, and Back leaves them there
  el=null; const undo=async()=>{await c.undo(d);for(let i=0;i<30;i++)await tick();};
  await undo(); assert.match(c.html(d),/Apply to future runs/);
  el={dataset:{job:'morning'},defaultValue:'Include sales for Denver.',value:'Include sales for Chicago.'}; c.html(d);
  assert.equal(typed.all.get('morning')?.text,'Include sales for Chicago.','typed in the review of an Undo: kept like any other');
  c.click('edit-back',d); el=null; await undo();
  assert.equal(box(),'Include sales for Chicago.');
  delete global.document;
}
async function main() {
  await requestWords();
  for(const mode of ['saved','once','past','floor']) {
    const {st,line,d,state,c,apply}=fixture(mode);
    if(mode==='floor') assert.equal(d.locked,true);
    else d.i=1;
    const before=st.serialize(), job=d.job, old=d.tasks[d.i].text;
    d.tasks[d.i].text='My pending edit';d.dirty=true;
    const t=c.capture(d,d.i);
    assert.equal(t.before,old);
    assert.equal(t.text,'My pending edit');
    assert.equal(state.writes,0);
    await apply('Changed');
    assert.deepEqual(state.warnings,[]);
    assert.equal(c.canUndo(d),true);
    assert.equal(d.job,job);
    assert.equal(d.dirty,false);
    assert.equal(line().steps[d.i].brief,'Changed');
    const expected=structuredClone(before);
    if(mode==='floor') expected.props.find(p=>p.id===t.id).brief='Changed';
    else {
      expected.meta.workflows[1].mode='saved';
      expected.meta.workflows[1].tasks[1].text='Changed';
    }
    assert.deepEqual(state.doc,expected);
    await c.undo(d);
    assert.equal(state.updates[1].undo,true);
    assert.deepEqual(state.doc,before);
    assert.equal(c.canUndo(d),false);
    assert.equal(d.job,job);
  }
  {
    const {state,c,d,apply}=fixture();
    const t=c.capture(d,0);
    d.requireInput=true;
    assert.match(c.capture(d,0).error,/other changes/);
    assert.equal(routes.recorded(state.doc,{...JSON.parse(d.routeVersion),requireInput:true}),false);
    await c.apply(t,'Do not overwrite the changed inbox requirement');
    assert.equal(state.writes,0);
    d.requireInput=false;
    d.tasks[1].text='Unrelated draft';d.dirty=true;
    assert.match(c.capture(d,0).error,/other changes/);
    await c.apply(t,'Obsolete');
    await apply('Bad');
    assert.equal(d.tasks[1].text,'Unrelated draft');
    assert.equal(state.writes,0);
  }
  {
    const {state,c,d,apply}=fixture();
    state.jobs=[{...schedule,unattendedGrants:['images']}];
    await apply('Revised');
    assert.match(c.html(d),/Apply to future runs/);
    assert.equal(state.writes,0);
    assert.ok(c.click('edit-back',d));
    assert.equal(c.html(d),'');
    assert.equal(state.writes,0);
    await apply('Revised');
    c.click('edit-apply',d);
    await tick();
    assert.deepEqual(state.ops,['review','review','hold','finish']);
    assert.equal(state.jobs[0].enabled,true);
    assert.equal(state.jobs[0].prompt,'Revised');
    assert.deepEqual(state.jobs[0].unattendedGrants,[]);
    await c.undo(d);
    assert.deepEqual(state.ops.slice(4),['review','hold','finish']);
    assert.equal(state.jobs[0].prompt,'First');
    assert.deepEqual(state.jobs[0].unattendedGrants,[]);
    assert.equal(state.updates[1].undo,true);
  }
  {
    const {state,c,d,apply}=fixture();
    state.jobs=[{...schedule,prompt:'Custom request'}];
    await apply('Revised');
    // Step 1 changes under a schedule with its own request: shown, and saved only with a choice (12-23, release hold 4a).
    assert.match(c.html(d),/also sends its own request:[^]*>Custom request<\/textarea>/);
    c.click('edit-apply',d);await tick();
    assert.equal(state.writes,0,'nothing is saved without a choice');
    assert.match(c.html(d),/Choose what runs ask for/);
    c.click('edit-own:0',d);c.click('edit-apply',d);await tick();
    assert.equal(state.writes,1);
    assert.equal(state.jobs[0].prompt,'Custom request');
    await c.undo(d);
    assert.match(c.html(d),/Apply to future runs/,'Undo changes step 1 again, so it asks again');
    assert.doesNotMatch(c.html(d),/role="alert"/,'and has not pressed Apply for anybody');
    assert.equal(state.writes,1);
    assert.ok(c.click('edit-back',d));
    state.jobs[0].enabled=false;
    await c.undo(d);
    assert.match(c.html(d),/Apply to future runs/);
    assert.equal(state.writes,1);
    state.jobs[0].enabled=true;
    c.click('edit-own:0',d);c.click('edit-apply',d);await tick();
    assert.equal(state.writes,1);
    assert.match(state.warnings.at(-1),/changed/);
  }
  {
    const {state,c,d,apply}=fixture();
    state.jobs=[schedule];
    state.interrupt=true;
    await apply('Not confirmed');
    c.click('edit-apply',d);await tick();
    assert.equal(state.jobs[0].enabled,false);
    assert.equal(d.tasks[0].text,'First');
    assert.equal(state.updates.length,0);
    assert.match(state.warnings.at(-1),/before resuming/);
  }
  {
    const {state,c,d,apply}=fixture('floor');
    state.jobs=[{...schedule,dockId:d.tasks[0].id,agentId:d.tasks[0].aid}];
    const job=state.jobs[0];
    await apply('Unknown fire');
    assert.match(state.warnings.at(-1),/verify the next run/);
    job.nextFireAt=new Date(Date.now()+5000).toISOString();
    await apply('Near fire');
    assert.match(state.warnings.at(-1),/active or due/);
    job.nextFireAt=null;
    state.hold='off';
    await apply('Scheduler off');
    assert.match(c.html(d),/Apply to future runs/);
    state.hold=null;
    job.nextFireAt=later;
    c.click('edit-apply',d);await tick();
    assert.match(state.warnings.at(-1),/schedule changed/);
    assert.equal(state.writes,0);
    job.enabled=false;job.nextFireAt=null;
    await apply('Job paused');
    assert.match(c.html(d),/Apply to future runs/);
    c.click('edit-back',d);
    job.enabled=true;job.nextFireAt=later;
    await apply('Revised <review>');
    assert.match(c.html(d),/Scheduled requests stay as written: “First”\./,'and which words those are');
    assert.match(c.html(d),/&lt;review/);
    state.jobs[0].inFlight=true;
    c.click('edit-apply',d);await tick();
    assert.equal(state.writes,0);
    state.jobs[0].inFlight=false;
    await apply('Revised');
    c.click('edit-apply',d);await tick();
    assert.equal(state.writes,1);
    assert.equal(state.jobs[0].prompt,schedule.prompt);
    await c.undo(d);
    assert.equal(state.writes,2);
  }
  {
    const {state,c,d,apply}=fixture('past');
    await apply('Revised');
    state.jobs=[schedule];
    await c.undo(d);
    assert.match(state.warnings.at(-1),/schedule/);
    assert.equal(state.writes,1);
  }
  {
    const {st,state,c,d,apply}=fixture('saved');
    const t=c.capture(d,0);
    await apply(' ');
    await apply('x'.repeat(2001));
    st.setWorkflows(st.doc().meta.workflows.map(w=>w.id===id?{...w,name:'Another edit'}:w));
    await c.apply(t,'Would overwrite a more recent change');
    assert.equal(state.writes,0);
    assert.match(state.warnings.at(-1),/changed/);
  }
  {
    const {state,c,d,apply}=fixture();
    state.jobs=[schedule];
    await apply('Cancelled');
    c.reset();
    assert.equal(c.click('edit-apply',d),false);
    assert.equal(state.writes,0);
    assert.deepEqual(state.ops,['review']);
  }
  console.log('improve-commit: exact instruction, draft guards, Undo, schedule review and interrupted holds passed');
}
main().catch(e=>{console.error(e);process.exitCode=1;});
