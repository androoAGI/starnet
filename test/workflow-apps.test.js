'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs'), vm = require('node:vm');
const app = f => require('../frontend/app/'+f);
const WorkflowApps=app('workflowapps'), routes=app('workroutes'), Pipeline=app('pipeline');
const id='wf_'+'b'.repeat(24), doc={meta:{workflows:[]}};
let seq=0;
const st={doc:()=>doc,getSeq:()=>seq,props:()=>[],transact:f=>f(),
  setWorkflows:rows=>{ doc.meta.workflows=rows; seq++; }};
const board={name:'Ideas <wall>',id:'ideas',createdAt:71,builtAt:83,digest:'ok'};
const target={appId:board.id,appCreatedAt:board.createdAt};
const spec={name:'Design review',room:'deck',tasks:[{aid:'nova',text:'Review design.'}]};
assert.equal(routes.change(st,{Pipeline},{...spec,appId:'ideas'},'once',id).ok,false);
const once=routes.change(st,{Pipeline},{...spec,...target},'once',id).row;
assert.equal(once.appCreatedAt,71);
routes.finish(st,Pipeline,id);
assert.equal(doc.meta.workflows[0].appId,'ideas');
assert.ok(!routes.recorded(doc,{...doc.meta.workflows[0],appCreatedAt:72}));
doc.meta.workflows=[]; seq++;
const latest=()=>doc.meta.workflows[0];
const floor=()=>({st,lines:routes.lines(st,Pipeline)});
const S={view:'strip',jobs:[]}, noop=()=>{}, crew=[{id:'nova'}];
let receipt, job, posted, opened, missing=false, scheduled=false, deferred;
const AppsUI={list:()=>[board,{...board,id:'unbuilt',builtAt:null}],load:async()=>true,
  createResultsApp:async()=>deferred,
  openResults:(...args)=>{opened=args;return !missing;}};
const ctx={module:{exports:{}},StripModel:app('stripmodel'),WorkHome:app('workhome'),AppsUI,WorkflowApps,
  Harness:{api:{post:async(url,payload)=>{posted={url,payload};return {ok:true,j:{ok:true,delivery:receipt}};}}},
  RoomScope:{activeRoomObj:()=>({id:'deck'}),rooms:()=>[{id:'deck',name:'Deck',crewIds:['nova']}]}};
vm.runInNewContext(fs.readFileSync(require.resolve('../frontend/app/workflowstrip'),'utf8'),ctx);
const strip=ctx.module.exports.create({S,esc:s=>String(s).replaceAll('<','&lt;').replaceAll('>','&gt;'),thumb:()=>'',name:String,
  floor,locate:noop,open:noop,paint:noop,schedule:noop,env:()=>({crew,Pipeline}),routes:{...routes,key:()=>id},
  demo:()=>false,alive:()=>true,crew:()=>crew,focus:noop,web:()=>false,building:()=>false,poll:noop,
  runningJob:()=>false,sync:noop,refresh:noop,plain:s=>s,routine:()=>scheduled,
  loadJob:async()=>job,lineOf:(f,key)=>f.lines.find(l=>l.key===key),
  confirmWorkflow:async r=>{ if (pendingSave) await pendingSave; return routes.recorded(doc,r.workflow); }});
let pendingSave;
const html=()=>strip.html(floor());
function hit(dataset) {
  const el={isConnected:true,querySelector:()=>null,contains:()=>true};
  strip.wire({querySelector:()=>el});
  return el.onclick({target:{closest:()=>({dataset,hasAttribute:()=>false})}});
}
const pick=workApp=>hit({workApp});
async function load(patch={}) {
  job={id:'job1',line:id,entry:'sample',status:'delivered',outcome:'delivered',endedAt:90,
    runs:[{runId:'run-1'}],output:'Verified output',...patch};
  strip.loadLine(floor().lines[0],0,true,job.id);
  await new Promise(setImmediate);
}
async function main() {
  strip.fresh(spec);
  await pick('target');
  assert.match(html(),/Ideas &lt;wall&gt;/);
  assert.match(html(),/data-work-app="1"[^>]*disabled/);
  await pick('0');
  assert.equal(latest(),undefined);
  await hit({strip:'save'});
  assert.deepEqual([latest().appId,latest().appCreatedAt],['ideas',71]);
  const old={key:id,routeVersion:JSON.stringify(latest())};
  scheduled=true;
  await load();
  assert.match(html(),/Save to app/);
  let resume;
  pendingSave=new Promise(r=>{resume=r;});
  await pick('target'); await pick('clear');
  assert.match(html(),/data-strip="run"[^>]*disabled/);
  await hit({strip:'run'});
  assert.match(html(),/Saving to Work/);
  resume();pendingSave=null;
  await new Promise(setImmediate);
  assert.doesNotMatch(html(),/data-strip="run"[^>]*disabled/);
  assert.ok(!('appId' in latest()) && !('appCreatedAt' in latest()));
  assert.equal(routes.destination(st,Pipeline,old,target).ok,false);
  assert.equal(latest().tasks[0].text,'Review design.');
  assert.match(html(),/Verified output/);
  await load({continuation:{phase:'complete',version:1,revision:6,publication:{state:'confirmed'}}});
  assert.match(html(),/Verified output/);
  assert.match(html(),/Save to app/);
  for (const patch of [{continuation:{phase:'complete',version:1,revision:6,publication:{state:'uncertain'}}},{entry:'steptest'},{status:'held'},{unapproved:true},{continuation:true},{simulation:true},
    {from:{unapproved:true}},{outcome:'failed'},{endedAt:0},{entry:null},{stop:{}},{error:'stopped'},
    {runs:[]},{entryIssue:true},{continuationIssue:true},{output:' '}]) {
    await load(patch);
    assert.doesNotMatch(html(),/Save to app/);
  }
  await load({appDelivery:{...target,state:'pending'}}); assert.match(html(),/Saving…/);
  await load({appDelivery:{...target,state:'failed',error:'App missing'}});
  assert.match(html(),/Retry save/);
  await pick('single'); assert.match(html(),/App missing/);
  receipt={...target,state:'saved',appCreatedAt:72};
  await pick('0'); assert.match(html(),/Save unconfirmed/);
  assert.equal(posted.url,'/api/apps/deliver');
  assert.deepEqual(posted.payload,{jobId:'job1',...target});
  receipt={...target,state:'saved'};
  await pick('0'); assert.match(html(),/View app/);
  await pick('view'); assert.deepEqual(opened,['ideas',71]);
  assert.ok(!latest().appId);
  missing=true;
  await pick('view'); assert.match(html(),/save the result to another app/);
  await pick('back');
  await load();
  let finish;
  deferred=new Promise(resolve=>{finish=resolve;});
  posted=null;
  await pick('single');
  const creating=pick('new');
  await load({id:'job2'});
  finish(board); await creating;
  assert.equal(posted,null);
  assert.match(html(),/Save to app/);
  deferred=Promise.resolve(board);
  await pick('single'); await pick('new');
  assert.equal(posted.payload.jobId,'job2');
  assert.match(html(),/View app/);
  // An edited step can keep its prior output for comparison, but saving it
  // to an app is unavailable until the draft is resolved.
  await load({runs:[{runId:'r',dockId:id+'_d0'}]});
  assert.match(html(),/Save to app/);
  const input={value:'Revise the design review.'};
  const editor={isConnected:false,querySelector:q=>q==='#ws-purpose'?input:null};
  strip.wire({querySelector:()=>editor});
  input.oninput();
  assert.ok(!strip.editing(id),'detached controls cannot dirty the workflow');
  editor.isConnected=true;
  input.oninput();
  assert.ok(strip.editing(id));
  assert.match(html(),/Last output/);
  await hit({strip:'step'});
  assert.match(html(),/Verified output/);
  assert.doesNotMatch(html(),/data-work-app="single"/);
  job.appDelivery={...target,state:'failed'};
  assert.doesNotMatch(html(),/Retry save/);
  job.appDelivery={...target,state:'saved'};
  assert.match(html(),/View app/);
  console.log('workflow-apps: draft, saved, scheduled, receipts, retries and stale changes passed');
}
main().catch(e=>{console.error(e); process.exitCode=1;});
