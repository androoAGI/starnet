'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const app=f=>require('../frontend/app/'+f);
const {esc}=require('./helpers/frontend-esc');
const demo=require('../dev/seed-living-repeat').fixture();
const station=app('worldmodel').create(demo.save.doc.station);
const id='wf_'+'a'.repeat(24), id2='wf_'+'b'.repeat(24);
const spec={id,name:'Morning <digest>',room:demo.rooms.r3,mode:'saved',
  tasks:[{aid:'orion',text:'Research'},{aid:'luna',text:'Edit'}]};
station.setWorkflows([spec,{...spec,id:id2,name:'Proof',tasks:[spec.tasks[0],spec.tasks[0]]}]);
const ctx={module:{exports:{}},Pipeline:app('pipeline'),WorkflowLine:app('workflowline'),WorkRoutes:app('workroutes'),
  App:{station:()=>station},StationUI:{h:{present:demo.save.doc.agents}}};
const source=f=>fs.readFileSync(require.resolve('../frontend/app/windows/'+f),'utf8');
vm.runInNewContext(source('workflows'),ctx);
const W=ctx.module.exports, lines=W.startLines();
const job={id:'j1',runsLine:true,dockId:id+'_d0',agentId:'orion',name:'Custom schedule',
  enabled:true,scheduleDisplay:'cron 30 8 * * 1-5',schedule:{kind:'cron',tz:'America/New_York'}};
const human=app('cronhuman').describeDisplay;
const summary=(j,l=lines)=>W.scheduleSummary(j,human(j.scheduleDisplay),l);
assert.equal(summary(job),'Morning <digest> · ORION → LUNA · Weekdays at 8:30 AM');
assert.equal(summary({...job,dockId:id2+'_d0'}),'Proof · ORION → ORION · Weekdays at 8:30 AM');
for(const j of [{...job,dockId:id+'_d1'},{...job,agentId:'luna'},{...job,runsLine:false},{...job,noAgent:true}])
  assert.equal(summary(j),'');
const physical=lines.find(l=>!l.key.startsWith('wf_'));
assert.ok(physical.dockId && physical.agentId && physical.ready);
const legacy={...job,dockId:physical.dockId,agentId:physical.agentId};
assert.ok(summary(legacy).startsWith(physical.name+' · '));
const wl=ctx.WorkflowLine;
ctx.WorkflowLine={...wl,lineFlow(...args){
  const flow=wl.lineFlow(...args);
  flow.gates.push({kind:'join'});
  return flow;
}};
assert.match(summary(legacy,W.startLines()),/Starts with/);
ctx.WorkflowLine=wl;
station.setWorkflows([{...spec,mode:'past'}]);
assert.equal(summary(job,W.startLines()),'');
// Run the actual row with two separate schedules bound to the same workflow.
const src=source('routines');
const render=vm.runInNewContext(src.slice(src.indexOf('    function runsLine(j)'),src.indexOf('    /* THE LAST RUN'))+
  src.slice(src.indexOf('    function row(j)'),src.indexOf('    let refreshId'))+'\nrow',
  {esc,WorkflowsWindow:W,scheduleLines:lines,human,agentLabel:String,deviceTz:()=>'Europe/Oslo',schedulerArmed:true,
    Build:{lineOfAgentInfo:()=>({name:'Wrong bay',docks:1})},
    lastResult:()=>'',spendLine:()=>'',failureStreakLine:()=>'',deliveryLine:()=>''});
const a=render(job), b=render({...job,id:'j2',enabled:false,scheduleDisplay:'cron 15 15 * * 2'});
assert.ok(a.includes('Morning &lt;digest&gt; · ORION → LUNA · Weekdays at 8:30 AM [America/New_York]'));
assert.ok(a.includes('Custom schedule') && a.includes('data-sched="cron 30 8 * * 1-5"'));
assert.ok(b.includes('every Tuesday at 3:15 PM') && b.includes('paused') && !b.includes('Weekdays'));
assert.ok(!a.includes('Wrong bay') && !b.includes('Wrong bay'));
const named=render({...job,name:'Morning <digest>'}).split('<div class="mc-top">')[1];
assert.equal(named.split('Morning &lt;digest&gt;').length,2);
assert.match(named,/ORION → LUNA · Weekdays at 8:30 AM/);
assert.match(render({...job,dockId:id+'_d5'}),/Check schedule/);
assert.match(render({...job,runsLine:false}),/runs as orion/);
console.log('workflow-schedule-summary: exact dock, separate schedules, legacy, branched and missing workflows passed');
