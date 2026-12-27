'use strict';
const assert = require('node:assert/strict');
const M = require('../frontend/app/stripmodel');
const vm = require('node:vm'), fs = require('node:fs');
const m = f => require('../frontend/app/' + f);
// Sessions' last reply and Workshop's file list share the ws- prefix. Work
// must not override either layout, even when its window is closed.
const stripCSS=fs.readFileSync(require.resolve('../frontend/css/workflow-strip.css'),'utf8');
assert.doesNotMatch(stripCSS,/\.ws-(?:receipt|files)\b/);
const demo = require('../dev/seed-living-repeat').fixture({prewired:false});
const env = {builder:m('stationbuilder'), WorldModel:m('worldmodel'), Pipeline:m('pipeline'), WorkflowLine:m('workflowline'),
  LineLayout:m('linelayout'), LineEdit:m('lineedit'), RoomStyles:m('roomstyles'), PropSprites:m('propsprites'), heroId:'agent', crew:demo.save.doc.agents};
const st = env.WorldModel.create(demo.save.doc.station);
const ctx = { ...env, module:{exports:{}}, App:{station:()=>st}, StationUI:{h:{present:env.crew}}, console };
vm.runInNewContext(fs.readFileSync(require.resolve('../frontend/app/windows/workflows'),'utf8'),ctx);
const floor = ctx.module.exports._floor, read = (s,k) => floor().lines.find(l=>l.key===k);
const room = demo.rooms.r3, draft = {room,name:'Daily AI briefing',tasks:[{aid:'orion',text:'Find the latest AI news.'}]};
const save = d => M.save(d,st,env,read);
const bad = { ...draft, tasks:[{aid:'missing',text:'Go'}] };
assert.ok(!save(bad).ok);
assert.equal(floor().lines.length,0);
const first = save(draft);
assert.ok(first.ok,first.msg);
const l = read(st,first.key);
assert.equal(l.roomId,room);
assert.equal(l.steps[0].brief,draft.tasks[0].text);
const edit = {room,name:l.name,key:l.key,version:M.sig(l),tasks:[...M.tasksOf(l), {aid:'luna',text:'Write five bullets.'}]};
const result = save(edit);
assert.ok(result.ok,result.msg);
const revised = read(st,l.key);
assert.equal(revised.intakeId,l.intakeId);
assert.equal(revised.steps[0].id,l.steps[0].id);
assert.equal(revised.outbox,l.outbox);
assert.equal(revised.steps[1].agentId,'luna');
assert.equal(floor().lines.length,1);
for (const [id,i] of [[l.intakeId,0],[l.steps[0].id,0],[revised.steps[1].id,1],[l.outbox,1]]) {
  const match = M.target(floor().lines,id);
  assert.equal(match.index,i);
  assert.equal(match.result,id===l.outbox);
}
assert.ok(!M.target(floor().lines,'luna'));
assert.ok(!M.target([revised,revised],l.outbox));
assert.ok(!save(edit).ok);
st.undo();
assert.equal(read(st,l.key).steps.length,1);
st.undo();
assert.equal(floor().lines.length,0);
const both=save({...draft,tasks:[draft.tasks[0],edit.tasks[1]]});
assert.ok(both.ok,both.msg);
const pair = read(st,both.key);
const change={...draft,key:pair.key,version:M.sig(pair),tasks:M.tasksOf(pair)};
change.tasks[1].aid='sage';
change.tasks[1].text='Check the sources.';
const changed=save(change);
assert.ok(changed.ok,changed.msg);
assert.equal(read(st,both.key).steps[1].agentId,'sage');
assert.equal(read(st,both.key).steps[1].brief,'Check the sources.');
assert.equal(floor().lines.length,1);
// Place the missing Web dish in the actual capability room and verify that
// the computed tool grant changes without changing who owns either step.
const firstDock=read(st,both.key).steps[0].id;
assert.ok(!st.bayObjects('orion',firstDock).includes('dish'));
const spot=m('repeatspace').webSpot(st,'orion',firstDock);
assert.ok(spot && st.addProp(spot).ok);
assert.ok(st.bayObjects('orion',firstDock).includes('dish'));
assert.equal(m('repeatspace').webSpot(st,'orion',firstDock),null);
assert.equal(read(st,both.key).steps[1].agentId,'sage');
console.log('workflow-strip: placement, exact floor selection, stale edits, reassign, extend and undo passed');

assert.equal(M.description([{text:'Draft a welcome email for Jo at Sunrise Bakery.'}]), 'Draft a welcome email for Jo at Sunrise Bakery');
assert.ok(M.description([{text:'Give me a detailed quarter by quarter comparison of these two businesses.'}]).endsWith('…'));

const reply='Subject: Hi\n\nHere is the draft.\n';
for (const [brief,files] of [['Edit this',[]],['Edit this',['draft.txt']],['',[]]]) {
  const framed=env.Pipeline.handoffPrompt('Start','orion',reply,1,brief,null,true,files);
  assert.equal(env.Pipeline.receivedText(framed),reply);
}
assert.equal(env.Pipeline.receivedText(reply),reply);


// A full room must not make Save depend on building a conveyor. Exercise a
// crowded station, rehydrate its actual serialized data and undo placement.
function crowdedStation() {
  const seed=require('../dev/seed-living-repeat').fixture({prewired:false});
  let station=env.WorldModel.create(seed.save.doc.station);
  const scope={...env,module:{exports:{}},App:{station:()=>station},StationUI:{h:{present:env.crew}},console};
  vm.runInNewContext(fs.readFileSync(require.resolve('../frontend/app/windows/workflows'),'utf8'),scope);
  const lines=()=>scope.module.exports._floor().lines, byKey=(st,k)=>lines().find(l=>l.key===k);
  const plan={name:'Etsy research',room,tasks:[{aid:'orion',text:'Research wall art.'},{aid:'luna',text:'Suggest three designs.'}]};
  const place=(d,grow=false)=>M.save(d,station,env,byKey,grow);
  for (let i=0; i<6 && place({...plan,name:'Existing '+i}).ok; i++) {}
  assert.ok(lines().length>0);
  assert.equal(place(plan).ok,false);
  const previous=lines().map(M.sig);
  const rects=JSON.stringify(station.roomById(room).rects);
  const {row}=M.saveDraft(plan,station,'pending-1');
  assert.ok(M.recorded(station.serialize(),{row}));
  assert.ok(!M.recorded(station.serialize(),{row:{...row,tasks:row.tasks.slice(1)}}));
  const resume=p=>({...p,pendingId:p.id,pendingVersion:JSON.stringify(p)});
  const edited=M.saveDraft({...resume(row),tasks:[row.tasks[0],{aid:'luna',text:'Design three posters.'}]},station).row;
  assert.equal(M.saveDraft(resume(row),station).ok,false);
  station=env.WorldModel.create(station.serialize());
  assert.deepEqual(M.pending(station),[edited]);
  assert.ok(M.recorded(station.serialize(),{row:edited}));
  assert.ok(!M.recorded(station.serialize(),{row}));
  const next=resume(edited);
  assert.equal(place(resume(row),true).ok,false);
  assert.ok(M.spaceFor(next,station,env)?.rect);
  assert.equal(JSON.stringify(station.roomById(room).rects),rects);
  assert.deepEqual(lines().map(M.sig),previous);
  const result=place(next,true);
  assert.ok(result.ok,result.msg);
  const line=byKey(station,result.key);
  assert.ok(M.verify(line,room,edited.tasks));
  assert.deepEqual(M.pending(station),[]);
  assert.deepEqual(lines().filter(l=>l.key!==result.key).map(M.sig),previous);
  const record={intakeId:line.intakeId,label:station.propById(line.intakeId).label,outbox:line.outbox,tasks:M.tasksOf(line),prior:row.id};
  assert.ok(M.recorded(station.serialize(),record));
  station.undo();
  assert.ok(!M.recorded(station.serialize(),record));
  assert.equal(JSON.stringify(station.roomById(room).rects),rects);
  assert.deepEqual(lines().map(M.sig),previous);
  assert.deepEqual(M.pending(station),[edited]);
  const original=require('../dev/seed-living-repeat').fixture({prewired:false}).save.doc.station;
  assert.ok(station.replaceLayout(original).ok);
  assert.deepEqual(M.pending(station),[edited],'changing floor plans cannot erase unplaced steps');
  station.undo();
  const moved=place({...next,room:seed.rooms.r4});
  assert.ok(moved.ok,moved.msg);
  assert.ok(M.verify(byKey(station,moved.key),seed.rooms.r4,edited.tasks));
  assert.deepEqual(M.pending(station),[]);
  // Another window saved B while this window placed A. An empty keyed
  // list is intentional here. Deleting the field would drop both plans.
  const other={...edited,id:'plan-b'};
  const merged=require('../sidecar/save-merge').merge3([edited],station.serialize().meta.workflowDrafts,
    [edited,other],['station','meta','workflowDrafts'],{overrode:[],lost:[]});
  assert.deepEqual(merged,[other]);
  console.log('workflow-strip: saved steps survive crowded rooms, edits, reload, expansion, undo and relocation');
}
crowdedStation();

// Exercise the controller against the compiled room, not made-up prop IDs.
// A late read of an earlier job must never replace the selected delivery.
async function exerciseStrip() {
  const S={}, active=demo.save.doc.station.rooms[room];
  const roomObj={id:room,name:active.name,crewIds:['orion','luna','sage']};
  const scope={activeRoomObj:()=>roomObj, activeRoomId:()=>room, rooms:()=>[roomObj]};
  const context={module:{exports:{}}, StripModel:M, RoomScope:scope, Pipeline:env.Pipeline,
    RunOutcome:require('../frontend/app/runoutcome.js')};
  vm.runInNewContext(fs.readFileSync(require.resolve('../frontend/app/workflowstrip'),'utf8'),context);
  let resolveOld, old=new Promise(done=>{resolveOld=done;});
  const live=read(st,both.key), final={line:live.key,id:'new',status:'delivered',streamId:'thread',output:'Verified result',
    runs:[{agentId:'sage',runId:'step-two',dockId:live.steps[1].id,reason:'done'},
      {agentId:'orion',runId:'step-one',dockId:live.steps[0].id,reason:'done'}]};
  let jobs=0, sends=0;
  const ui={S, floor, env:()=>env, lineOf:(f,key)=>f.lines.find(l=>l.key===key), alive:()=>true,
    crew:()=>env.crew, starts:()=>'by hand only', name:id=>id.toUpperCase(), esc:t=>String(t), thumb:()=>'', demo:()=>false,
    paint(){},schedule(){},refresh(){},poll(){},sync(){},focus(){},locate(){},open:v=>Object.assign(S,v),web:()=>false,plain:t=>t,
    runningJob:()=>false, routine:()=>false,evidence:()=>({}),send(){sends++;},
    loadJob:id=>id==='old'?old:Promise.resolve(final),
    get:async url=>{
      if (url.includes('line-jobs')) {jobs++;return {status:200,j:{jobs:[{entry:'steptest',line:final.line,id:'test'},final]}};}
      if (url.includes('transcript')) return {status:200,j:{turns:[
        {role:'user',sourceRunId:'step-two',agentId:'sage',streamId:'thread',content:'Handed over'},
        {role:'assistant',sourceRunId:'other',content:'Wrong job'},
        {role:'assistant',sourceRunId:'step-one',agentId:'orion',streamId:'thread',content:'Handed over'},
        {role:'assistant',sourceRunId:'step-one',agentId:'sage',streamId:'thread',content:'Wrong speaker'},
        {role:'assistant',sourceRunId:'step-one',agentId:'orion',streamId:'other',content:'Wrong session'},
        {role:'assistant',sourceRunId:'step-two',agentId:'orion',content:'Wrong speaker'},
        {role:'assistant',sourceRunId:'step-two',agentId:'sage',streamId:'thread',content:'Correct step'},
        {role:'assistant',sourceRunId:'step-two',agentId:'sage',streamId:'other',content:'Wrong session'}]}};
      return {status:200,j:{runs:[]}};
    }};
  // On reconnect a running one-time route has a job but no local send.
  const once={...live,route:{row:{mode:'once'}}};
  const job={line:once.key,status:'running'};
  const restored={jobs:[job]};
  const resumed=context.module.exports.create({...ui,S:restored,floor:()=>({st,lines:[once]}),
    open:v=>Object.assign(restored,v),runningJob:key=>restored.jobs.find(j=>j.line===key),
    get:async()=>({status:200,j:{jobs:[]}})});
  assert.ok(resumed.machine(once.steps[1].id));
  assert.equal(restored.line,once.key);
  restored.jobs=[];
  assert.equal(resumed.machine(once.steps[1].id),false,'no target for a finished one-time run');
  const strip=context.module.exports.create(ui), view=()=>strip.html(floor());
  strip.home();
  assert.match(view(),/New workflow/);
  assert.doesNotMatch(view(),/textarea|wh-request/);
  strip.loadLine(live,0,false,'old');
  assert.ok(strip.machine(live.outbox));
  await new Promise(setImmediate);
  resolveOld({...final,id:'old',output:'Earlier result'});
  await new Promise(setImmediate);
  assert.match(view(),/Verified result/);
  assert.doesNotMatch(view(),/Earlier result/);
  assert.ok(strip.machine(live.steps[1].id));
  await new Promise(setImmediate);
  assert.match(view(),/Step 2 · SAGE/);
  const node={querySelector:()=>null,querySelectorAll:()=>[],isConnected:true,contains:()=>true};
  const click=(controller,attrs)=>{
    controller.wire({querySelector:()=>node});
    const button={dataset:attrs,hasAttribute:a=>Object.hasOwn(attrs,a.slice(5).replace(/-([a-z])/g,(_,c)=>c.toUpperCase()))};
    return node.onclick({target:{closest:()=>button}});
  };
  // Recruiting with the picker still open must refresh its choices, without
  // changing the draft or assigning the new recruit without a click.
  {
    const {readFrontendFile}=require('./helpers/frontend-source');
    const {fnBody}=require('./_fnbody');
    const panel={present:[{id:'orion'}],sel:0,open:{},crewRender(){},repaintPermAgents:null};
    vm.runInNewContext(fnBody(readFrontendFile('frontend/app/stationui.js'),'function setRoster(agents)'),panel);
    const state={}, work=context.module.exports.create({...ui,S:state,crew:()=>panel.present,open:v=>Object.assign(state,v)});
    work.fresh({room,name:'Morning brief',text:'Tally orders.'});
    click(work,{strip:'add'});
    const input={value:'Report the total.'};
    work.wire({querySelector:()=>({...node,querySelector:q=>q==='#ws-purpose'?input:null})});
    input.oninput();
    let html=work.html(floor()), paints=0;
    panel.open.workflows={querySelector:q=>q==='.ws-pick' && html.includes('class="ws-pick"')};
    panel.WorkflowsWindow={refresh(){paints++;html=work.html(floor());}};
    assert.match(html,/data-assign-strip="orion"/);
    assert.doesNotMatch(html,/data-assign-strip="luna"/);
    panel.setRoster([{id:'orion'},{id:'luna'}]);
    assert.equal(paints,1,'refresh the open picker immediately');
    assert.match(html,/data-assign-strip="luna" aria-pressed="false"/);
    assert.match(html,/data-assign-strip="orion" aria-pressed="true"/);
    assert.match(html,/Report the total\.<\/textarea>/);
    click(work,{assignStrip:'luna'});
    html=work.html(floor());
    assert.match(html,/Step 2 · LUNA/);
    panel.setRoster([{id:'orion'},{id:'luna'},{id:'sage'}]);
    assert.equal(paints,1,'leave a closed picker alone');
  }
  // The owner of a saved workflow can be different from every agent's desk.
  {
    const model=env.WorldModel.create(demo.save.doc.station), routes=m('workroutes');
    const plan={room,name:'Weekly feedback',tasks:[{aid:'sage',text:'Review.'},{aid:'vega',text:'Report.'}]};
    const id='wf_'+'e'.repeat(24);
    assert.ok(routes.change(model,env,plan,'saved',id).ok);
    const view=()=>({st:model,lines:routes.lines(model,env.Pipeline)}), state={}, moves=[];
    let activeRoom, moving=false, refreshes=0, fromBuild=false;
    const work=context.module.exports.create({...ui,S:state,routes,floor:view,building:()=>false,
      schedule:()=>refreshes++,fromBuild:()=>fromBuild,
      open:v=>Object.assign(state,v),get:async()=>({status:200,j:{jobs:[]}})});
    const saved=view().lines.find(l=>l.key===id);
    const [first,second]=saved.route.rooms.map(id=>({id,name:model.roomById(id).name,crewIds:[]}));
    assert.equal(new Set([room,first.id,second.id]).size,3);
    const all=[roomObj,first,second];
    activeRoom=first;
    context.RoomScope={rooms:()=>all,activeRoomObj:()=>activeRoom,activeRoomId:()=>activeRoom.id};
    context.FloorRoutes={track(){},preview(){},clear(){},moving:()=>moving,focus(l,i){
      moves.push([l.key,i]); moving=true;
      activeRoom=all.find(r=>r.id===l.route.rooms[i]);
      work.roomChanged(); moving=false;
    }};
    // Strip attributes so a tooltip alone cannot pass as a visible label.
    const visible=()=>work.html(view()).replace(/<[^>]+>/g,' ').replace(/\s+/g,' ');
    const owner='Workflow room · '+roomObj.name;
    work.home();
    assert.ok(visible().includes(owner),'a participating room lists the workflow owner');
    work.loadLine(saved,0); click(work,{pos:'1'});
    assert.ok(visible().includes(owner) && visible().includes('Selected room · '+first.name));
    assert.deepEqual(moves,[]);
    click(work,{strip:'options'});
    assert.match(work.html(view()),/^<section class="ws-strip ws-studio"><div class="ws-toolbar"><button[^>]*>‹ Steps<\/button><strong class="ws-own">/,'the bar of every page of Work, on a page as big as the workflow it belongs to');
    assert.ok(visible().includes('Show step 2 in '+second.name));
    assert.ok(visible().includes('Step rooms · '+first.name+' → '+second.name));
    click(work,{strip:'locate'});
    assert.deepEqual(moves,[[id,1]]);
    assert.ok(visible().includes(owner) && visible().includes('Selected room · '+second.name));
    assert.equal(view().lines.find(l=>l.key===id).roomId,room);
    const before=refreshes;
    activeRoom=roomObj; work.roomChanged();
    assert.ok(refreshes>before,'returning to the workflow room refreshes the scope label');
    assert.ok(visible().includes(owner) && !visible().includes('Selected room ·'));
    fromBuild=true; activeRoom=first;
    assert.ok(work.machine(saved.steps[1].id));
    assert.ok(visible().includes(owner) && visible().includes('Selected room · '+first.name));
    assert.deepEqual(moves,[[id,1]],'opening from Build leaves the camera in place');
    context.RoomScope=scope;
    work.fresh({room,tasks:[{aid:'orion',text:'One'},{aid:'luna',text:'Two'},{aid:'sage',text:'Three'}]});
    click(work,{strip:'add'});
    assert.match(work.html(view()),/data-assign-strip="orion" aria-pressed="true"/,
      'no unused local agent, keep the selected agent and open the picker');
    work.close(); delete context.FloorRoutes;
  }
  // A saved, manual workflow must wait for explicit confirmation. Run text
  // is transient and cannot rewrite the instructions for a later run.
  {
    const model=env.WorldModel.create(demo.save.doc.station), routes=m('workroutes'), state={}, sent=[];
    const id='wf_'+'c'.repeat(24), plan={room,name:'Weekly triage',tasks:[
      {aid:'orion',text:'Summarize feedback.'},{aid:'luna',text:'Group issues.'}]};
    assert.ok(routes.change(model,env,plan,'saved',id).ok);
    const view=()=>({st:model,lines:routes.lines(model,env.Pipeline)});
    const work=context.module.exports.create({...ui,S:state,routes,floor:view,building:()=>false,
      open:v=>Object.assign(state,v),get:async()=>({status:200,j:{jobs:[]}}),send:(l,text)=>{sent.push([l.key,text]);return 'request-'+sent.length;}});
    const line=()=>view().lines.find(l=>l.key===id), before=JSON.stringify(line().route.row);
    const hit=strip=>click(work,{strip}), html=()=>work.html(view());
    const type=value=>{
      const input={value,setAttribute(){}}, start={}, count={};
      work.wire({querySelector:()=>({...node,querySelector:q=>q==='#ws-run-input'?input:
        q==='#ws-run-count'?count:q==='[data-strip="start-run"]'?start:null})});
      input.oninput(); return {start,count};
    };
    work.loadLine(line(),1); hit('run');
    assert.match(html(),/Input for this run.*previous reply.*INPUT NEEDED.*Stop/s);
    assert.equal(sent.length,0);
    const tooLong=type('x'.repeat(2001));
    assert.ok(tooLong.start.disabled && tooLong.count.textContent.includes('Over limit'));
    hit('start-run'); assert.equal(sent.length,0);
    const sample='Weekly feedback\nA new issue.';
    assert.equal(type(sample).start.disabled,false);
    assert.ok(html().includes(sample));
    hit('cancel-run'); hit('start-run'); hit('run');
    assert.ok(!html().includes(sample) && !sent.length);
    type(sample); hit('start-run'); hit('start-run');
    assert.deepEqual(sent,[[id,sample]]);
    work.finish(id,null);
    assert.ok(html().includes(sample),'keep pasted input after a refusal');
    type('   '); hit('start-run');
    assert.deepEqual(sent.at(-1),[id,plan.tasks[0].text]);
    assert.equal(JSON.stringify(line().route.row),before);
    work.close();
    work.loadLine(line(),0); hit('run'); type('x'.repeat(2000)); hit('start-run');
    assert.equal(sent.at(-1)[1].length,2000);
    work.close();
    work.loadLine(line(),0); hit('run');
    const longPath=type('/'+'x'.repeat(1990));
    assert.ok(longPath.start.disabled && longPath.count.textContent.includes('Over limit by 1'));
    hit('start-run'); assert.equal(sent.length,3);
    const literal=type('  /stop\nSynthetic feedback');
    assert.ok(!literal.start.disabled && literal.count.textContent.includes('Adds “Run input” heading'));
    assert.ok(html().includes(literal.count.textContent));
    hit('start-run');
    assert.deepEqual(sent.at(-1),[id,'Run input\n/stop\nSynthetic feedback']);
    work.lost(id,null,'earlier');
    assert.doesNotMatch(html(),/id="ws-run-input"/,'ignore stale network events');
    work.lost(id,null,'request-'+sent.length);
    assert.match(html(),/id="ws-run-input"/,'unconfirmed submission is editable, never automatically resent');
    type('updated after lost reply'); hit('start-run');
    assert.equal(sent.at(-1)[1],'updated after lost reply');
    work.close();
    work.fresh({room,name:'Temporary',tasks:plan.tasks});
    hit('inbox');type('First attempt');hit('start-run');
    const once=sent.at(-1)[0];
    assert.notEqual(once,id);
    work.finish(once,null);
    assert.match(html(),/First attempt/);
    type('Corrected input');hit('start-run');
    assert.notEqual(sent.at(-1)[0],once);
    assert.equal(sent.at(-1)[1],'Corrected input');
    work.close();
    const job={id:'stop',line:id,status:'cancelled',runs:[
      {agentId:'luna',dockId:line().steps[1].id,runId:'stop-two',state:'done',reason:'cancelled'}]};
    work.loadLine(line(),1,false,null,{job,runId:'stop-two'});
    assert.match(html(),/This step was stopped/);
    work.close();
  }
  // Text typed in the Inbox belongs to its workflow, not to the open view.
  // Only a run that took it, or the person, may clear it.
  {
    const model=env.WorldModel.create(demo.save.doc.station), routes=m('workroutes'), state={}, sent=[];
    const ids=['a','b'].map(c=>'wf_'+c.repeat(24)), text='Feedback from Tuesday, not sent yet.';
    ids.forEach((id,i)=>assert.ok(routes.change(model,env,{room,name:'Triage '+(i+1),tasks:[
      {aid:'orion',text:'Summarize feedback.'},{aid:'luna',text:'Group issues.'}]},'saved',id).ok));
    const rooms=[roomObj,{id:demo.rooms.r4,name:'Side room',crewIds:[]}];
    let active=roomObj;
    context.RoomScope={rooms:()=>rooms,activeRoomObj:()=>active,activeRoomId:()=>active?.id||null};
    const view=()=>({st:model,lines:routes.lines(model,env.Pipeline)}), line=id=>view().lines.find(l=>l.key===id);
    let out=null;
    const work=context.module.exports.create({...ui,S:state,routes,floor:view,building:()=>false,
      open:v=>Object.assign(state,v),get:async()=>({status:200,j:{jobs:[]}}),pending:key=>out===key?{line:key,phase:'run'}:null,
      live:()=>({}),send:(l,t)=>{out=l.key;sent.push([l.key,t]);return 'request-'+sent.length;}});
    const settled=job=>{out=null;work.finish(ids[0],job);};
    const html=()=>work.html(view()), hit=strip=>click(work,{strip});
    const box=()=>(html().match(/<textarea id="ws-run-input"[^>]*>([^<]*)<\/textarea>/)||[])[1];
    const type=value=>{
      const input={value,setAttribute(){}};
      work.wire({querySelector:()=>({...node,querySelector:q=>q==='#ws-run-input'?input:q==='#ws-run-count'?{}:null})});
      input.oninput();
    };
    const reopen=(id=ids[0])=>{work.home();click(work,{route:id});hit('inbox');return box();};
    work.loadLine(line(ids[0]),0);hit('inbox');type(text);
    const ways={
      '‹ Work':()=>hit('home'),
      'closing the window':()=>work.close(),
      'another workflow':()=>work.loadLine(line(ids[1]),0),
      'another Work page':()=>{work.park();state.view='line';},
      'another room':()=>{active=rooms[1];work.roomChanged();active=roomObj;},
      'a step desk on the floor':()=>work.machine(line(ids[0]).steps[1].id),
      'a step tile':()=>click(work,{pos:'1'}),
    };
    for(const [way,leave] of Object.entries(ways)) {
      leave();
      assert.equal(reopen(),text,'Inbox text survives '+way);
      assert.equal(reopen(ids[1]),'','and never shows in a different workflow');
      assert.equal(reopen(),text);
    }
    assert.equal(sent.length,0);
    hit('cancel-run');
    assert.equal(reopen(),'','Clear & back is the one way to erase it');
    // The answer can arrive while the person is somewhere else in Work.
    type(text);hit('start-run');work.home();settled(null);
    assert.equal(reopen(),text,'a refused run gives the text back');
    hit('start-run');hit('home');work.lost(ids[0],null,'earlier');out=null;work.lost(ids[0],null,'request-'+sent.length);
    assert.equal(reopen(),text,'so does a run nobody could confirm');
    hit('start-run');work.close();settled('job-1');
    assert.equal(reopen(),'','a run that started takes its text');
    assert.match(html(),/<textarea id="ws-run-input" data-kept /,'closing the window asks nothing, because nothing is lost');
    // Watching the Inbox while its run finishes leaves a box that takes the next words.
    type('Next batch');hit('start-run');assert.ok(work.machine(line(ids[0]).intakeId));
    assert.match(html(),/id="ws-run-input"[^>]* readonly/);
    settled('job-2');assert.equal(box(),'');
    type('Batch after that');assert.equal(box(),'Batch after that');hit('cancel-run');
    assert.deepEqual(sent,[...Array(3).fill([ids[0],text]),[ids[0],'Next batch']]);
    // Build offers its saved test. It never replaces words typed in Work.
    work.home();assert.ok(work.machine(line(ids[0]).steps[0].id,{text:'Build test one'}));hit('inbox');
    assert.equal(box(),'Build test one');
    assert.ok(work.machine(line(ids[0]).steps[0].id,{text:'Build test two'}));hit('inbox');
    assert.equal(box(),'Build test two','an untouched suggestion follows Build');
    type(text);work.close();
    assert.ok(work.machine(line(ids[0]).steps[0].id,{text:'Build test three'}));hit('inbox');
    assert.equal(box(),text,'typed text outranks a saved Build test');
    // A new workflow has no saved row yet, so its text keeps a place in the list.
    work.home();work.fresh({room});hit('inbox');type('First idea');hit('home');
    const slot=(html().match(/data-resume="([^"]+)"/)||[])[1];
    assert.ok(slot,'a new workflow with only Inbox text stays in the list');
    click(work,{resume:slot});
    assert.equal(box(),'First idea');
    type('');hit('home');
    assert.doesNotMatch(html(),/data-resume=/,'an emptied one leaves nothing behind');
    work.fresh({room});hit('inbox');type('Second idea');hit('options');hit('discard');
    assert.doesNotMatch(html(),/data-resume=/,'Discard draft removes it for good');
    work.close();context.RoomScope=scope;
  }
  // The Crew rail and the map choose which workflows the list shows. An open
  // workflow stays open, with its words, its place and its running test.
  {
    context.WorkflowRehearsal=vm.runInNewContext(fs.readFileSync(require.resolve('../frontend/app/workflowrehearsal'),'utf8')+'\nWorkflowRehearsal',
      {setTimeout:(f,ms)=>ms<1000&&setImmediate(f),clearTimeout(){},AbortController,crypto:require('node:crypto').webcrypto,RunOutcome:context.RunOutcome});
    const model=env.WorldModel.create(demo.save.doc.station), routes=m('workroutes'), state={}, asked=[];
    const id='wf_'+'d'.repeat(24), side={id:demo.rooms.r4,name:'Side room',crewIds:[]}, words='Feedback from Tuesday.';
    assert.ok(routes.change(model,env,{room,name:'Room check',tasks:[
      {aid:'orion',text:'Summarize feedback.'},{aid:'luna',text:'Group issues.'}]},'saved',id).ok);
    let active=roomObj, session;
    context.RoomScope={rooms:()=>[roomObj,side],activeRoomObj:()=>active,activeRoomId:()=>active?.id||null};
    const view=()=>({st:model,lines:routes.lines(model,env.Pipeline)});
    const work=context.module.exports.create({...ui,S:state,routes,floor:view,building:()=>false,
      open:v=>Object.assign(state,v),planGate:async()=>({}),confirmWorkflow:async()=>true,
      post:async(url,b)=>{
        asked.push(url.endsWith('/stop')?'stop':'start');
        session=url.endsWith('/stop')?{...session,state:'stopped'}:{id:'st_wf_'+b.requestId,lineId:b.line,state:'running',hops:[]};
        return {status:200,j:{ok:true,session}};
      },get:async url=>({status:200,j:url.includes('steptest')?{ok:true,session}:{jobs:[]}})});
    const html=()=>work.html(view()), hit=strip=>click(work,{strip}), settle=()=>new Promise(done=>setTimeout(done,20));
    const places=[['All rooms',null],['another room',side],['All rooms again',null],['its own room',roomObj]];
    work.loadLine(view().lines.find(l=>l.key===id),0);hit('inbox');
    const input={value:words,setAttribute(){}};
    work.wire({querySelector:()=>({...node,querySelector:q=>q==='#ws-run-input'?input:q==='#ws-run-count'?{}:null})});input.oninput();
    for(const [place,next] of places) {
      active=next;work.roomChanged();
      assert.ok(html().includes('>'+words+'</textarea>'),'choosing '+place+' leaves the open Inbox alone');
    }
    click(work,{pos:'1'});hit('test-here');
    const run=hit('go-live');await settle();
    for(const [place,next] of places) {
      active=next;work.roomChanged();await settle();
      assert.match(html(),/Stop test/,'choosing '+place+' leaves the running test on screen');
    }
    assert.deepEqual(asked,['start'],'and never stops it');
    hit('stop-test');await run;
    assert.deepEqual(asked,['start','stop'],'Stop test still does');
    // The list is what a room choice filters.
    work.home();assert.match(html(),/Room check/);
    active=side;work.roomChanged();assert.doesNotMatch(html(),/Room check/);
    active=null;work.roomChanged();assert.match(html(),/Room check/);
    context.WorkActivity={read:async()=>({}),html:()=>'Automations page'};
    await work.monitor();active=side;work.roomChanged();
    assert.match(html(),/Automations page/,'a page that lists every room stays open');
    work.close();context.RoomScope=scope;delete context.WorkflowRehearsal;delete context.WorkActivity;
  }
  // A result, a tick and a coaching chat belong to the step that made them.
  // Changing the steps around it never hands them to its neighbour.
  {
    const model=env.WorldModel.create(demo.save.doc.station), routes=m('workroutes'), state={}, id='wf_'+'f'.repeat(24);
    let shown=null;
    context.WorkflowImprove=vm.runInNewContext(fs.readFileSync(require.resolve('../frontend/app/workflowimprove'),'utf8')+'\nWorkflowImprove',
      {ImproveChat:{open:o=>{shown=o;},close(){}}});
    context.ImproveCommit=m('improvecommit');
    // One agent does all three, so only the step can tell the results apart.
    const texts=['Research','Write','Edit'];
    assert.ok(routes.change(model,env,{room,name:'Own results',tasks:texts.map(text=>({aid:'orion',text}))},'saved',id).ok);
    const view=()=>({st:model,lines:routes.lines(model,env.Pipeline)}), line=()=>view().lines.find(l=>l.key===id);
    const runs=line().steps.map(s=>({agentId:s.agentId,dockId:s.id,runId:'run-'+s.brief,reason:'done',state:'done'}));
    const job={line:id,id:'job',status:'delivered',streamId:'thread',output:'Reply of Edit',runs:runs.slice().reverse()};
    const work=context.module.exports.create({...ui,S:state,routes,floor:view,building:()=>false,open:v=>Object.assign(state,v),
      confirmWorkflow:async()=>true,loadJob:async()=>job,
      post:async(_,b)=>({status:200,j:{ok:true,token:'token-'+b.runId,out:'Understood.',files:[],tail:[]}}),
      get:async url=>({status:200,j:url.includes('transcript')?{turns:runs.map(r=>({role:'assistant',sourceRunId:r.runId,
        agentId:r.agentId,streamId:'thread',content:'Reply of '+r.runId.slice(4)}))}:url.includes('line-jobs')?{jobs:[job]}:{runs:[]}})});
    const html=()=>work.html(view()), hit=strip=>click(work,{strip}), settle=async()=>{for(let i=0;i<4;i++)await new Promise(setImmediate);};
    const steps=()=>line().steps.map(s=>s.brief);
    const read=async(i,picked=null)=>{
      work.loadLine(line(),i,!!picked,'job',picked);await settle();
      work.wire({querySelector:()=>node});await settle();
      return html();
    };
    const coached=async i=>{
      await read(i);shown=null;hit('improve');await settle();
      const said=shown.messages.map(t=>t.text).join(' ');
      return [shown.step,said];
    };
    const mine=async when=>{
      for(const [i,text] of steps().entries()) {
        const page=await read(i), known=texts.includes(text);
        assert.match(page,known?RegExp('>Reply of '+text+'<'):/No recorded attempt for this step/,when+', '+text+' shows its own reply');
        for(const other of texts) if(other!==text) assert.ok(!page.includes('>Reply of '+other+'<'),when+', '+text+' never shows the reply of '+other);
        assert.equal(RegExp('data-pos="'+i+'"[^>]*aria-label="[^"]*✓ Done').test(page),known,when+', '+text+(known?' keeps':' has no')+' tick');
      }
    };
    await mine('before any change');
    await coached(1);shown.onSend('Shorter, please.');await settle();hit('ref-back');
    assert.deepEqual(await coached(1),[2,'Shorter, please. Understood.']);hit('ref-back');
    await read(0);hit('remove');hit('save');await settle();
    assert.deepEqual(steps(),['Write','Edit']);
    await mine('with the first step removed');
    assert.deepEqual(await coached(0),[1,'Shorter, please. Understood.'],'coaching moves with its step');hit('ref-back');
    assert.deepEqual(await coached(1),[2,''],'and never starts a chat in another one');hit('ref-back');
    // The new step takes the place a removed one had, never its results.
    await read(1);hit('add');click(work,{assignStrip:'orion'});
    const purpose={value:'Translate'};
    work.wire({querySelector:()=>({...node,querySelector:q=>q==='#ws-purpose'?purpose:null})});purpose.oninput();
    hit('save');await settle();
    assert.deepEqual(steps(),['Write','Edit','Translate']);
    await mine('with a new last step');
    // The Crew row opens the step that ran, even when it is no longer the last one.
    const page=await read(1,{job,runId:'run-Edit'});
    assert.match(page,/data-pos="1" aria-pressed="true"/);assert.match(page,/>Reply of Edit</);
    assert.ok(model.undo().ok && model.undo().ok);
    assert.deepEqual(steps(),texts);
    await mine('after Undo');
    work.close();delete context.WorkflowImprove;delete context.ImproveCommit;
  }
  // The last run read nothing from the web. That line stood alone at the foot of the page: what was just done (a schedule saved) and
  // what waits (the steps changed after the schedule was set) were never seen, on every workflow that mentions news (12-24).
  {
    const model=env.WorldModel.create(demo.save.doc.station), routes=m('workroutes'), state={}, id='wf_'+'5'.repeat(24);
    const made=routes.change(model,env,{room,name:'News digest',tasks:[{aid:'orion',text:'Read the news'},{aid:'orion',text:'Write'}]},'saved',id);
    assert.ok(made.ok,JSON.stringify(made));
    const view=()=>({st:model,lines:routes.lines(model,env.Pipeline)}), line=()=>view().lines.find(l=>l.key===id);
    const runs=line().steps.map(s=>({agentId:s.agentId,dockId:s.id,runId:'run-'+s.brief.slice(0,4),reason:'done',state:'done'}));
    const job={line:id,id:'job',status:'delivered',streamId:'thread',output:'Done',text:'Read the news',runs:runs.slice().reverse()};
    const work=context.module.exports.create({...ui,S:state,routes,floor:view,building:()=>false,open:v=>Object.assign(state,v),web:t=>/news/.test(t),
      loadJob:async()=>job,get:async url=>({status:200,j:url.includes('transcript')?{turns:[]}:url.includes('line-jobs')?{jobs:[job]}:{runs:[]}})});
    const settle=async()=>{for(let i=0;i<4;i++)await new Promise(setImmediate);};
    const foot=()=>{const f=(work.html(view()).match(/<footer><span[^>]*class="([^"]*)">(.*?)<\/span>/)||[]).slice(1);return [f[1],f[0]];};
    work.loadLine(line(),0,true,'job');await settle();work.wire({querySelector:()=>node});await settle();
    assert.deepEqual(foot(),['No web results verified. Check access before relying on this answer.','ws-warn'],'nothing else to say: the warning as before');
    state.msg={text:'Scheduled · News digest · every Friday at 4:30 PM'};
    assert.deepEqual(foot(),['Scheduled · News digest · every Friday at 4:30 PM. No web results verified.','ws-warn'],'what was just done comes first, the warning after it');
    state.msg=null;
  }
  // The room of a saved workflow was deleted (12-24). The page said "Workflow room · Unavailable" for good: only a workflow never saved could
  // choose a room. And Until complete said "ORION won't run" of the very agent that runs, when the step before belonged to the same agent.
  {
    const model=env.WorldModel.create(JSON.parse(JSON.stringify(demo.save.doc.station))), routes=m('workroutes'), state={}, id='wf_'+'6'.repeat(24), goals=[];
    const list=()=>model.rooms().filter(r=>r.kind!=='corridor').map(r=>({id:r.id,name:r.label||r.kind})), other=list().find(r=>r.id!==room && r.id!==model.doc().meta.spawnRoomId).id;
    context.RoomScope={rooms:list,activeRoomObj:()=>list().find(r=>r.id===room)||null,activeRoomId:()=>room};
    assert.ok(routes.change(model,env,{room:other,name:'Homeless',tasks:[{aid:'orion',text:'Research'},{aid:'orion',text:'Write'},{aid:'sage',text:'Check'}]},'saved',id).ok);
    const view=()=>({st:model,lines:routes.lines(model,env.Pipeline)}), line=()=>view().lines.find(l=>l.key===id);
    const work=context.module.exports.create({...ui,S:state,routes,floor:view,building:()=>false,open:v=>Object.assign(state,v),goal:g=>goals.push(g),loadJob:async()=>null,
      get:async()=>({status:200,j:{jobs:[],runs:[]}})});
    const html=()=>work.html(view()), settle=async()=>{for(let i=0;i<4;i++)await new Promise(setImmediate);};
    work.loadLine(line(),1,true);await settle();
    click(work,{pos:'1'});click(work,{strip:'goal'});
    assert.deepEqual([goals[0].index,goals[0].previous],[1,''],'the same agent in the step before is not named as the one who will not run');
    work.loadLine(line(),2,true);await settle();click(work,{pos:'2'});click(work,{strip:'goal'});
    assert.equal(goals[1].previous,'ORION','another agent is');
    const page=fs.readFileSync(require.resolve('../frontend/app/windows/loops'),'utf8'), said=source=>vm.runInNewContext(page.slice(page.indexOf('(source?.count>1'),page.indexOf(" +\n        (source ? '<details class=\"lp-method\">")),{source,esc:String});
    assert.match(said(goals[0]),/>Step 2 only\. The other steps won’t run\. Paste any needed input below\.</);
    assert.match(said(goals[1]),/>Step 3 only\. ORION won’t run\. Paste any needed input below\.</);
    work.loadLine(line(),0,true);await settle();
    assert.doesNotMatch(html(),/id="ws-room"/,'a saved workflow stays in its room');
    assert.ok(model.removeRoom(other).ok);
    for(let seat;(seat=model.homeWorkstation('sage'));) assert.ok(model.removeProp(seat.id).ok);
    context.Workstation=m('workstation');
    work.loadLine(line(),0,true);await settle();
    assert.match(html(),/<select aria-label="Workflow room" id="ws-room"><option value="">Choose room<\/option>/,'its room is gone: the room menu of a new workflow stands there');
    assert.match(html(),/ needs a desk\. Choose a room for this workflow first\./,'an agent without a desk: the room comes first');
    assert.doesNotMatch(html(),/data-strip="place-desk"|desk in Choose room|in Unavailable/,'no key that cannot do anything, no menu word used as a room');
    const menu={value:room};
    work.wire({querySelector:()=>({...node,querySelector:q=>q==='#ws-room'?menu:null,querySelectorAll:()=>[]}),querySelectorAll:()=>[]});
    menu.oninput();
    assert.match(html(),new RegExp('<option value="'+room+'" selected>'),'the room that was picked stands in the menu');
    assert.match(html(),/data-strip="place-desk"/,'and now the desk can be placed');
    delete context.Workstation;
    click(work,{strip:'save'});await settle();
    assert.equal(line().route.row.room,room,'Save puts the workflow into the room that was picked');
    assert.deepEqual(line().route.row.tasks.map(t=>t.text),['Research','Write','Check'],'with its steps');
    assert.doesNotMatch(html(),/id="ws-room"|Unavailable/);
    work.close();context.RoomScope=scope;
  }
  // A brand new hire can get a personal desk from the current step. No
  // silent move, new workflow, schedule, or run is part of this operation.
  {
    const model=env.WorldModel.create(require('../dev/seed-living-repeat').fixture({prewired:false}).save.doc.station);
    const routes=m('workroutes'), hire={id:'newhire',name:'NEWHIRE'};
    const placed={id:'wf_'+'9'.repeat(24),room,name:'On the floor',tasks:[
      {aid:'orion',text:'Research.'},{aid:'luna',text:'Write.'}]};
    const preview=routes.preview(model,env,placed,placed.id,true);
    assert.ok(preview.ok && routes.change(model,env,placed,'saved',placed.id,preview).ok);
    assert.ok(routes.routes(model,env.Pipeline)[0].physical);
    const crew=[...env.crew,hire], state={}, desk=()=>model.homeWorkstation(hire.id);
    const view=()=>({st:model,lines:routes.lines(model,env.Pipeline)});
    const manual=[];
    context.App={openDeskPlacement:aid=>manual.push(aid)};
    context.Workstation=m('workstation');
    const work=context.module.exports.create({...ui,S:state,routes,floor:view,env:()=>({...env,crew}),crew:()=>crew,
      open:v=>Object.assign(state,v),building:()=>false,sync(){},web:t=>t.includes('news')});
    const html=()=>work.html(view());
    const tasks=[{aid:'orion',text:'Research the design.'},{aid:hire.id,text:'Summarize the news.'}];
    work.fresh({room,name:'Studio handoff',tasks});click(work,{pos:'1'});
    function action(strip) {
      const tag=html().match(new RegExp('<button[^>]*data-strip="'+strip+'"[^>]*>'));
      assert.ok(tag,'missing '+strip);
      return Object.fromEntries([...tag[0].matchAll(/data-([a-z]+)="([^"]*)"/g)].map(m=>[m[1],m[2]]));
    }
    assert.match(html(),/>NEWHIRE needs a desk in DESIGN DECK\.</,'a new workflow has no schedule, so the notice names none');
    assert.doesNotMatch(html(),/data-strip="dish"|data-strip="run"/);
    const stale=action('place-desk');
    assert.ok(model.addProp({t:'plant',x:2,y:2,w:1,h:1}).ok);
    click(work,stale);
    assert.ok(!desk(),'an outdated button cannot change the station');
    const before=model.serialize(), place=action('place-desk');
    click(work,place);
    assert.equal(desk()?.t,'desk');
    assert.equal(model.roomAt(desk().x,desk().y),room);
    assert.equal(model.props().length,before.props.length+1);
    assert.deepEqual(model.doc().rooms,before.rooms);
    assert.deepEqual(model.doc().meta.workflows,before.meta.workflows);
    assert.ok(routes.routes(model,env.Pipeline)[0].physical,'the existing conveyor and its approach still fit');
    assert.match(html(),/data-pos="1" aria-pressed="true"/);
    assert.match(html(),/Summarize the news/);
    assert.match(html(),/Studio handoff/);
    assert.doesNotMatch(html(),/data-strip="dish"|Place Web dish/,'web workflow permissions do not depend on floor decorations');
    assert.equal(sends,0);
    click(work,place);
    assert.equal(model.props().length,before.props.length+1,'a repeated click cannot duplicate a desk');
    assert.ok(model.undo().ok && !desk(),'one Undo clears the new desk and assignment');
    assert.match(html(),/data-strip="place-desk"/);
    assert.doesNotMatch(html(),/desk placed in/,'Undo also clears the placement notice');
    assert.deepEqual(model.props(),before.props);
    assert.deepEqual(manual,[]);
    assert.ok(model.addProp({t:'bay',agentId:hire.id,x:1,y:15,w:2,h:2}).ok);
    assert.match(html(),/data-strip="home-bay"/);
    assert.doesNotMatch(html(),/data-strip="place-desk"/,'an upgraded bay offers activation first');
    assert.ok(model.undo().ok);
    const r=model.roomById(room).rects[0];
    for(let y=r.y1;y<=r.y2;y+=2) for(let x=r.x1;x<=r.x2;x++) {
      if(model.canPlaceProp('plant',x,y,1,1).ok) model.addProp({t:'plant',x,y,w:1,h:1});
    }
    const crowded=model.serialize();
    click(work,action('place-desk'));
    assert.match(html(),/No clear desk space in DESIGN DECK/);
    click(work,action('build-desk'));
    assert.deepEqual(manual,[hire.id]);
    assert.deepEqual(model.serialize(),crowded,'a full room never spills into another room or expands');
    assert.match(html(),/Summarize the news/);
    assert.match(html(),/data-pos="1" aria-pressed="true"/);
    // A room that is empty, but no hallway reaches it (12-24): it said there was no space in it.
    const far=model.addRoom({kind:'hab',rect:{x1:80,y1:40,x2:91,y2:49}});
    assert.ok(far.ok,'the far room is there');
    const id=far.id||far.room?.id||model.roomAt(82,42), named=model.roomById(id).name;
    context.RoomScope={...scope,rooms:()=>[{id,name:named}]};
    work.fresh({room:id,name:'Far away',tasks});click(work,{pos:'1'});
    click(work,action('place-desk'));
    assert.ok(!desk(),'nobody could walk there, so no desk is placed by itself');
    assert.ok(html().includes('No hallway or door leads to '+named+'. Add one in Build, or choose a spot for NEWHIRE there yourself.'),html().match(/ws-home" role="status"><span>([^<]*)</)?.[1]);
    click(work,action('build-desk'));
    assert.deepEqual(manual,[hire.id,hire.id],'and the key beside it still opens Build');
    context.RoomScope=scope;
    delete context.Workstation;delete context.App;
  }
  // The desk notice says what may run only when the page has read a schedule or rule of this very workflow.
  {
    const model=env.WorldModel.create(require('../dev/seed-living-repeat').fixture({prewired:false}).save.doc.station);
    const routes=m('workroutes'), id='wf_'+'8'.repeat(24), state={}, tasks=[{aid:'luna',text:'Write the digest.'}];
    assert.ok(routes.change(model,env,{room,name:'Weekly digest',tasks},'saved',id).ok);
    assert.ok(model.removeProp(model.homeWorkstation('luna').id).ok);
    context.Workstation=m('workstation');
    const view=()=>({st:model,lines:routes.lines(model,env.Pipeline)});
    let armed=[];
    const work=context.module.exports.create({...ui,S:state,routes,floor:view,env:()=>env,
      open:v=>Object.assign(state,v),building:()=>false,sync(){},armed:l=>l.key===id?armed:[]});
    const notice=()=>work.html(view()).match(/ws-home" role="status"><span>([^<]*)</)[1];
    work.loadLine(view().lines[0],0);
    assert.equal(notice(),'LUNA needs a desk in DESIGN DECK.');
    armed=['schedules'];
    assert.equal(notice(),'LUNA needs a desk in DESIGN DECK. Enabled schedules may run.');
    armed=['rules'];
    assert.equal(notice(),'LUNA needs a desk in DESIGN DECK. Enabled rules may run.');
    armed=['schedules','rules'];
    assert.equal(notice(),'LUNA needs a desk in DESIGN DECK. Enabled schedules and rules may run.');
    work.fresh({room,name:'Another digest',tasks});
    assert.equal(notice(),'LUNA needs a desk in DESIGN DECK.','a schedule of another workflow is not named here');
    delete context.Workstation;
  }
  strip.wire({querySelector:()=>node});
  await new Promise(setImmediate);
  assert.match(view(),/Verified result/);
  assert.doesNotMatch(view(),/Correct step|data-strip="input"|ws-description|ws-author/);
  assert.match(view(),/data-strip="final"/);
  assert.match(view(),/Change agent/);
  // Use the rendered URLs. Neither a dev preview nor a literal-path scan catches a
  // missing dynamic port image in the desktop build.
  const {shouldStage}=await import('../scripts/stage-frontend-dist.mjs');
  const ports=[...view().matchAll(/class="ws-tile ws-port"[^>]*><img[^>]+src="([^"]+)"/g)].map(m=>m[1]);
  assert.deepEqual(ports,['assets/industrial/dispatch-polish/intake.png','assets/industrial/dispatch-polish/outbox.png']);
  for(const url of ports) {
    assert.ok(shouldStage(url) && shouldStage(url.slice(0,url.lastIndexOf('/')+1)),url+' missing from desktop staging');
    assert.equal(fs.readFileSync(require('node:path').join(__dirname,'../frontend',url)).readUInt32BE(0),0x89504e47);
  }
  assert.match(view(),/data-pos="1" aria-pressed="true" aria-expanded="false"/);
  {
    // A lost start acknowledgement must never duplicate the live tools or
    // borrow a session (or just its final reply) from a different test.
    const real=vm.runInNewContext(fs.readFileSync(require.resolve('../frontend/app/workflowrehearsal'),'utf8')+'\nWorkflowRehearsal',
      {crypto:require('node:crypto').webcrypto,setTimeout,clearTimeout,AbortController,RunOutcome:context.RunOutcome});
    const tasks=[{aid:'orion',text:'Research'},{aid:'luna',text:'Edit'},{aid:'sage',text:'Publish'}];
    const line={key:'saved',steps:tasks.map((t,i)=>({id:'d'+i,agentId:t.aid,brief:t.text}))};
    for(const kind of ['good','other','failed','missing','stall']){
      const d={tasks}, posts=[], warnings=[];
      let session,cleaned=0,reads=0;
      const client={planGate:async()=>({}),post:async(url,b)=>{
        if(url.endsWith('/stop'))return {j:{ok:true,session:{...session,state:'stopped'}}};
        posts.push(b);
        session={id:'st_wf_'+b.requestId,lineId:line.key,jobId:'j1',streamId:'s',outcome:'stopped_short',state:'done',
          hops:b.through.map((h,i)=>({...h,output:'reply'+i,runId:'r'+i}))};
        throw Error('lost reply');
      },get:async url=>{
        assert.ok(url.endsWith(session.id));
        if(++reads===1 && kind==='stall')throw Error('first read also lost');
        return {j:{ok:true,session:kind==='other'?{...session,id:'other'}:session}};
      },loadJob:async()=>({entry:'steptest',line:line.key,id:'j1',streamId:'s',status:'problem',outcome:'stopped_short',
        stop:{code:'no_outbox',dockId:'d1',agentId:'luna'},runs:session.hops.map((h,i)=>({...h,reason:'done',
          outcome:!i&&kind==='failed'?'failed':'succeeded'})).reverse().slice(0,kind==='missing'?1:2)})};
      const test=real.create({ui:client,active:()=>true,paint(){},warn:s=>warnings.push(s)});
      await test.live(d,'Weekly input',1,line,()=>cleaned++);
      assert.equal(posts.length,1);assert.equal(posts[0].through.length,2);assert.equal(posts[0].text,'Weekly input');
      assert.ok(!test.busy(d));assert.equal(cleaned,1);
      if(kind==='good'||kind==='stall'){
        assert.equal(d.rehearsal.length,2);assert.equal(d.rehearsal[1].body.runId,'r1');assert.equal(warnings.length,0);
      }else{assert.equal(d.rehearsal.length,0);assert.ok(warnings.length);}
    }
  }
  // A test can be newer than the delivery. Opening its producer from the
  // Outbox must keep the delivered output selected for coaching.
  {
    const state={};
    context.WorkflowRehearsal=vm.runInNewContext(fs.readFileSync(require.resolve('../frontend/app/workflowrehearsal'),'utf8')+'\nWorkflowRehearsal');
    let reply;
    const hold=new Promise(resolve=>{reply=resolve;});
    const app=context.module.exports.create({...ui,S:state,open:v=>Object.assign(state,v),building:()=>false,
      post:async(_,body)=>{await hold;return {status:200,j:{ok:true,receipt:'receipt',pass:'pass',out:'Rehearsed step '+body.step,cut:body.step?'This reply was cut short: it reached its length limit.':undefined}};}});
    const html=()=>app.html(floor());
    app.loadLine(live,1,false,final.id);
    await new Promise(setImmediate);
    click(app,{strip:'instructions'});
    click(app,{strip:'test-here'});
    const pending=click(app,{strip:'go-test'});
    const room={dataset:{},disabled:false,value:'elsewhere'}, stop={dataset:{strip:'stop-test'},disabled:false};
    const back={dataset:{strip:'build-return'},disabled:false};
    app.wire({querySelector:()=>({...node,querySelector:q=>q==='#ws-room'?room:null,
      querySelectorAll:q=>q.includes('button')&&q.includes('select')?[room,stop,back]:[]})});
    assert.ok(room.disabled && back.disabled && !stop.disabled,'only Stop stays actionable while the test is running');
    room.oninput();
    assert.match(html(),/Stop test/,'a late room edit cannot interrupt the test');
    reply();
    await pending;
    await new Promise(setImmediate);
    assert.match(html(),/Rehearsed step 1/);
    assert.match(html(),/<footer><span role="status" class="ws-warn">This reply was cut short: it reached its length limit\.<\/span>/,'a test that ended early says so (0.17 review D2)');
    click(app,{strip:'final'});
    assert.match(html(),/Open last step/);
    assert.doesNotMatch(html(),/Text test only|Nothing delivered/,'a delivered job does not carry the test notice');
    click(app,{strip:'last-step'});
    assert.match(html(),/Verified result/,'Open last step must show the actual delivery');
    assert.doesNotMatch(html(),/Rehearsed step 1/);
    assert.match(html(),/Show test/);
    click(app,{strip:'source'});
    assert.match(html(),/Rehearsed step 1/,'the latest test stays available');
    app.close();
    delete context.WorkflowRehearsal;
  }
  // The same relative filename can exist in multiple agents' workspaces.
  {
    const routed=[], files=[], state={};
    const records={...final,runs:final.runs.map(a=>({...a}))};
    const app=context.module.exports.create({...ui,S:state,open:v=>Object.assign(state,v),
      loadJob:async()=>records,get:async url=>url.startsWith('/api/runs?')?{status:200,j:{runs:[
        {...final.runs[1],streamId:'thread',lineId:live.key,projectRoot:'C:/project',
          artifacts:[{kind:'message',target:'mail'},{kind:'image',path:'chart.svg'}]}
      ]}}:ui.get(url)});
    context.Chat={workspaceFileRefs:(...values)=>{routed.push(values);return {wire:(_,p)=>files.push(p)};}};
    const prose={}, root={...node,querySelector:q=>q==='[data-ws-result]'?prose:null,
      querySelectorAll:q=>q==='[data-file-index]'?[{dataset:{fileIndex:'0'},removeAttribute(){}}]:[]};
    app.loadLine(live,0,false,final.id);
    await new Promise(setImmediate);
    click(app,{strip:'step'});
    await new Promise(setImmediate);
    app.wire({querySelector:()=>root});
    assert.match(app.html(floor()),/data-ws-result/);
    assert.match(app.html(floor()),/chart\.svg/);
    assert.doesNotMatch(app.html(floor()),/>File<\/a>/);
    assert.equal(typeof prose.__workflowFiles?.wire,'function');
    assert.deepEqual(routed,[['orion','workflow:step-one','C:/project']]);
    assert.deepEqual(files,['chart.svg']);
    records.runs.reverse();
    click(app,{strip:'final'});
    await new Promise(setImmediate);
    assert.match(app.html(floor()),/Verified result/);
    assert.match(app.html(floor()),/chart\.svg/,'Outbox follows the recorded producer, even if the last tile is different');
    delete context.Chat;
    app.close();
  }
  const copies=[];
  context.WorkHome={...m('workhome'),copy:t=>copies.push(t)};
  assert.match(view(),/View received data[\s\S]*Handed over/);
  click(strip,{strip:'copy-received'});
  click(strip,{pos:'1'});
  assert.match(view(),/data-assign-strip="sage"/);
  click(strip,{assignStrip:'sage'});
  assert.match(view(),/Handed over/,'keeping the agent must leave the view and run intact');
  click(strip,{strip:'step'});
  click(strip,{strip:'copy'});
  assert.deepEqual(copies,['Handed over','Verified result']);
  click(strip,{pos:'0'});
  strip.wire({querySelector:()=>node});
  await new Promise(setImmediate);
  assert.match(view(),/Handed over/);
  assert.doesNotMatch(view(),/Wrong (speaker|job|session)|Correct step|Verified result/);
  click(strip,{history:'new'});
  await new Promise(setImmediate);
  assert.match(view(),/data-pos="1" aria-pressed="true"/);
  click(strip,{pos:'1'});
  click(strip,{assignStrip:'luna'});
  assert.doesNotMatch(view(),/Verified result/);
  click(strip,{strip:'step'});
  assert.match(view(),/No recorded reply for this step/);
  click(strip,{strip:'final'});
  assert.match(view(),/Save and run the edited workflow/);
  assert.doesNotMatch(view(),/Verified result/);
  click(strip,{strip:'options'});
  click(strip,{strip:'discard'});
  await new Promise(setImmediate);
  assert.match(view(),/data-pos="1" aria-pressed="true"/);
  assert.match(view(),/Verified result/);
  const confirmed={...final,endedAt:500,outcome:'delivered',continuation:{phase:'complete',revision:6,version:1,publication:{state:'confirmed'}}};
  ui.loadJob=async()=>confirmed;
  strip.loadLine(live,0,true,final.id);
  await new Promise(setImmediate);
  assert.match(view(),/Verified result/);
  assert.doesNotMatch(view(),/Needs review|Correct step|Handed over|data-file-index|data-strip="input"/);
  // The job's text stands in the Outbox alone: after a decision each step shows the reply of its own agent, never another one's (12-25).
  for (const [pos,own,not] of [['1',/Correct step/,/Verified result|Handed over<|Open job details/],['0',/Handed over/,/Verified result|Correct step|Open job details/]]) {
    click(strip,{pos});click(strip,{strip:'step'});
    await new Promise(setImmediate);
    assert.match(view(),own,'step '+(+pos+1)+' shows what its own agent answered');
    assert.doesNotMatch(view().match(/id="ws-output"[\s\S]*?<\/div>/)[0],not);
    assert.match(view(),/data-strip="copy"/);
  }
  click(strip,{strip:'final'});
  assert.match(view(),/<b>Outbox · Final result<\/b>[\s\S]*Verified result/,'the Outbox keeps the result of the job');
  for (const flag of [{unapproved:true},{continuation:true},{status:'held'},{from:{unapproved:'review'}},
    {...confirmed,continuationIssue:{}},{...confirmed,continuation:{...confirmed.continuation,publication:{state:'uncertain'}}}]) {
    ui.loadJob=async()=>({...final,...flag});
    strip.loadLine(live,0,true,final.id);
    await new Promise(setImmediate);
    assert.match(view(),flag.status==='held'?/Waiting for you\. Open job details/:/Needs review/);
    assert.doesNotMatch(view(),/Verified result|Correct step|data-file-index|data-strip="(retry|copy)"/);
  }
  ui.loadJob=async()=>final;
  assert.ok(strip.machine(live.intakeId));
  assert.match(view(),/Step 1 · ORION/);
  assert.equal(sends,0);
  assert.ok(jobs>=2);
  await new Promise(setImmediate);
  const event={kind:'cron',lineId:live.key,jobId:'scheduled'};
  let saved={...final,entry:'schedule',id:event.jobId,status:'running',runs:[],output:''};
  ui.live=()=>({id:live.steps[0].id,text:'ORION is working'});
  ui.loadJob=async id=>id===event.jobId?saved:final;
  strip.loadLine(live,1,true,final.id);
  await new Promise(setImmediate);
  strip.placed(event);
  assert.match(view(),/Verified result/,'keep explicitly selected history');
  strip.loadLine(live,1,true);
  await new Promise(setImmediate);
  S.msg={text:'Scheduled for ORION'};
  strip.placed({...event,lineId:'another-line'});
  strip.placed({...event,jobId:undefined});
  assert.match(view(),/Verified result/);
  click(strip,{strip:'inbox'});
  strip.placed(event);
  assert.match(view(),/id="ws-run-input"/,'a schedule that starts never takes the Inbox away from the person typing in it');
  strip.loadLine(live,1,true);
  await new Promise(setImmediate);
  strip.placed(event);
  assert.doesNotMatch(view(),/Verified result|Scheduled for ORION|data-strip="run"/);
  await new Promise(setImmediate);
  assert.equal(strip.watching(),true);
  assert.match(view(),/ORION is working/);
  assert.doesNotMatch(view(),/data-strip="stop"/,'manual Stop cannot stop a scheduled run');
  saved={...saved,status:'delivered',output:'Scheduled delivery'};
  strip.tick();
  await new Promise(setImmediate);
  assert.equal(strip.watching(),false);
  assert.match(view(),/Scheduled delivery/);
  assert.match(view(),/data-strip="run"/);
  strip.placed(event);
  assert.match(view(),/Scheduled delivery/,'no replay on duplicate crate');
  assert.equal(sends,0);
  strip.close();
  ui.demo=()=>true;
  ui.canDemo=()=>false;
  const solo=context.module.exports.create({...ui,crew:()=>env.crew.slice(0,1)});
  solo.fresh({room,aid:env.crew[0].id,text:'Prepare a brief.'});
  assert.doesNotMatch(solo.html(floor()),/Crew → Recruit/);
  click(solo,{strip:'add'});
  assert.match(solo.html(floor()),/Crew → Recruit/);
  solo.close();
  const offline=context.module.exports.create(ui);
  offline.fresh({room});
  const draftView=offline.html(floor());
  assert.doesNotMatch(draftView,/data-assign-strip=|>Draft</);
  assert.match(draftView,/aria-expanded="false"/);
  assert.match(draftView,/ws-writing/);
  assert.match(draftView,/ws-porthole/);
  click(offline,{pos:'0'});
  assert.match(offline.html(floor()),/data-assign-strip="luna"/);
  click(offline,{assignStrip:'luna'});
  assert.match(offline.html(floor()),/Step 1 · LUNA/);
  assert.doesNotMatch(offline.html(floor()),/data-assign-strip=/);
  assert.match(draftView,/textarea aria-label="Step purpose"/);
  assert.match(draftView,/data-strip="templates"/);
  click(offline,{strip:'templates'});
  assert.match(offline.html(floor()),/Welcome email/);
  click(offline,{strip:'sample'});
  assert.match(offline.html(floor()),/Draft a welcome email/);
  click(offline,{strip:'discard'});
  assert.match(draftView,/aria-pressed="true"/);
  offline.fresh({aid:'orion',room,text:'Find the latest AI news.'});
  assert.doesNotMatch(offline.html(floor()),/data-strip="run"|Offline only/);
  assert.match(offline.html(floor()),/data-strip="save"/);
  assert.match(offline.html(floor()),/needs a connected model/);
  offline.fresh({aid:'luna',room,text:'Design a reusable visual direction.',example:'Coffee shop reference'});
  assert.doesNotMatch(offline.html(floor()),/Coffee shop reference|>Draft</);
  click(offline,{strip:'options'});
  assert.match(offline.html(floor()),/Coffee shop reference/);
  click(offline,{strip:'discard'});
  // Save only. No successful notice until the station can read it back.
  let confirm=false;
  Object.assign(ui,{building:()=>false,sync(){},
    confirmWorkflow:async record=>confirm && M.recorded(st.serialize(),record)});
  offline.fresh({aid:'orion',room,name:'Etsy research',text:'Research wall art.'});
  const html=()=>offline.html(floor());
  ui.canDemo=()=>true;
  assert.match(html(),/>▶ Run once</);
  click(offline,{strip:'save'});
  assert.match(html(),/Saving to Work/);
  await new Promise(setImmediate);
  assert.match(html(),/Save unconfirmed/);
  assert.doesNotMatch(html(),/✓ Saved/);
  const etsy=floor().lines.find(l=>l.name==='Etsy research');
  assert.ok(etsy);
  confirm=true;
  await click(offline,{recheck:etsy.key});
  assert.match(html(),/✓ Saved in DESIGN DECK. Nothing was run/);
  assert.match(html(),/value="Etsy research"/);
  assert.match(html(),/Research wall art/);
  assert.match(html(),/>▶ Run</);
  assert.doesNotMatch(html(),/New workflow|Run once|ws-writing/);
  assert.match(html(),/ws-ready/);
  click(offline,{strip:'home'});
  assert.match(html(),/ws-chain/);
  assert.ok(html().indexOf('Etsy research')>=0 && html().indexOf('Etsy research')<html().indexOf(live.name));
  click(offline,{route:etsy.key});
  await new Promise(setImmediate);
  assert.match(html(),/Layout &amp; history|Layout & history/);
  assert.doesNotMatch(html(),/>Advanced</);
  click(offline,{strip:'options'});
  assert.match(html(),/Run history/);
  assert.doesNotMatch(html(),/textarea|New workflow/);
  click(offline,{strip:'options'});
  assert.match(html(),/Research wall art/);
  click(offline,{strip:'home'});
  assert.doesNotMatch(html(),/Nothing was run/);
  let goal=null,manager=null;
  ui.goal=t=>{goal=t;};
  ui.manage=(section,id)=>{manager={section,id};};
  offline.fresh({room,aid:'orion',tasks:[{aid:'orion',text:'Research markets'},{aid:'luna',text:'Design a brief'}]});
  click(offline,{pos:'1'});
  click(offline,{strip:'repeat'});
  assert.match(html(),/Run all 2 steps/);
  assert.match(html(),/Until complete · LUNA/);
  assert.match(html(),/Step 2 only/);
  click(offline,{strip:'goal'});
  assert.equal(goal.text,'Design a brief');
  assert.equal(goal.aid,'luna');
  assert.equal(goal.index,1);
  assert.equal(goal.previous,'ORION');
  assert.equal(goal.count,2);
  assert.ok(goal.workflow);
  assert.equal(sends,0,'template selection, save and goal never dispatch');
  click(offline,{strip:'home'});
  context.WorkActivity=m('workactivity');
  await click(offline,{strip:'activity'});
  assert.match(html(),/Couldn’t read schedules or goals/);
  click(offline,{strip:'schedules'});
  assert.equal(manager.section,'routines');
  click(offline,{strip:'goals'});
  assert.equal(manager.section,'loops');
  const rows=context.WorkActivity.records({cron:{enabled:true,halted:true,jobs:[
    {id:'1',enabled:true,nextFireAt:Date.now()+999999},{id:'2',enabled:true,inFlight:true}]},
    goals:{armed:true,loops:[{id:'3',pendingCount:2,state:'paused'}]}},x=>x);
  assert.deepEqual(rows.map(r=>r.status),['Paused · Review 2','Running','Emergency stop']);
  // each manager's own words: a schedule that ran once and failed, or that failures switched off, is not merely paused
  const past=Date.now()-1000, one={schedule:{kind:'once'},enabled:false,lastRunAt:past};
  const said=jobs=>context.WorkActivity.records({cron:{enabled:true,jobs}},x=>x).map(r=>r.status);
  assert.deepEqual(said([{id:'a',...one,state:'error'},{id:'b',...one,state:'completed'},{id:'c',...one,state:'stopped'},
    {id:'d',enabled:false,state:'paused',disabledReason:'consecutive-failures'},{id:'e',enabled:false,state:'paused'},{id:'f',...one,lastRunAt:null,state:'error'}]),
    ['Failed','Completed','Stopped','Paused — failing','Paused','Paused']);
  // one that used up its number of runs can be switched on again: SCHEDULES, the phone and /routines call it paused, and so does WORK
  assert.deepEqual(said([{id:'g',schedule:{kind:'interval'},enabled:false,state:'completed',lastRunAt:past}]),['Paused']);
  const goalSays=(loop,armed=true)=>context.WorkActivity.records({goals:{armed,loops:[{id:'g',...loop}]}},x=>x)[0].status;
  assert.deepEqual(Object.fromEntries(require('../sidecar/loopjob.js').GATES.map(b=>[b,goalSays({state:'idle',binding:b,pendingCount:b==='queue-full'?3:0})])),
    {halted:'Emergency stop',done:'Objective met',disabled:'Disabled',stopped:'Stopped',dormant:'Nothing left to do',paused:'Paused',
      'max-iterations':'Iteration limit reached',budget:'Daily limit reached','in-flight':'Running','queue-full':'3 waiting on your review',
      concurrency:'Agent busy',precheck:'Not ready'},'a goal says why it is quiet in the words of its own window');
  assert.equal(goalSays({state:'idle',binding:null}),'Ready');
  assert.equal(goalSays({state:'idle',binding:null},false),'Not active','no timer is running, so nothing here is ready to advance');
  const home=m('workhome');
  let openedLibrary;
  const results=home.create({esc:String,active:()=>true,window:key=>{openedLibrary=key;}});
  const filesKey = results.html({lines:[]}).match(/data-wh="([^"]+)">Files &amp; reviews/);
  assert.ok(filesKey,'Results always offers the full file and review library');
  const fileButton={dataset:{wh:filesKey[1]}};
  results.wire({querySelectorAll:selector=>selector==='[data-wh]'?[fileButton]:[]});
  await fileButton.onclick();
  assert.equal(openedLibrary,'deliverables','Files & reviews opens the existing library without dispatching');
  const combined=home.combined([{jobId:final.id,output:'Delivery'},{runId:'chat-id',status:'chat'}],[final],[live]);
  assert.equal(combined.length,2);
  const withheld=home.combined([{jobId:final.id,output:'unreviewed',files:[{name:'unsafe'}]}],[{...final,unapproved:true}],[live])[0];
  assert.equal(withheld.status,'pending');
  const resultFor=patch=>home.combined([], [{...confirmed,preview:'Final only',...patch}], [live])[0];
  assert.equal(resultFor({}).output,'Final only');
  for(const status of ['running','interrupted','stopped','failed']){
    const row=resultFor({status,continuation:{version:1,revision:3,phase:status==='running'||status==='interrupted'?'ready':'complete'}});
    assert.equal(row.status,status);
    assert.ok(!row.output);
  }
  for(const patch of [{from:{unapproved:true}},{unapproved:true},{continuation:true},{outcome:'failed'},{endedAt:0},
    {continuation:{phase:'terminal_pending'}},{continuation:{phase:'held'}},{continuation:{phase:'complete',version:2,revision:7}}]){
    const row=resultFor(patch);
    assert.equal(row.status,'pending');
    assert.ok(!row.output);
  }
  assert.ok(!withheld.output && !withheld.files);
  assert.equal(combined.find(r=>r.jobId===final.id).output,'Delivery');
  assert.ok(home.inRoom(combined.find(r=>r.jobId),{id:'other'},[{...live,route:{rooms:[room,'other']}}]));
  assert.equal(sends,0);
  console.log('workflow-strip: directory, exact job and run ownership, machine clicks without dispatch passed');
}
exerciseStrip().catch(e=>{console.error(e);process.exitCode=1;});
