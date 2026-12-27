'use strict';
const assert = require('node:assert/strict');
const WM = require('../frontend/app/worldmodel');
const Pipeline = require('../frontend/app/pipeline');
const Repeat = require('../frontend/app/repeatwork');
const Station = require('../frontend/app/workstation');
const Scope = require('../frontend/app/roomscope');
const Watch = require('../frontend/app/linewatch');
const { fixture } = require('../dev/seed-living-repeat');
const { save, rooms, run } = fixture({ prewired: false });
const env = { WorldModel: WM, Pipeline, WorkflowLine: require('../frontend/app/workflowline'),
  builder: require('../frontend/app/stationbuilder'), crew: save.doc.agents, heroId: 'agent' };
const row = { runId: run.runId, agentId: 'luna', status: 'produced', output: run.deliveryText };
const draft = Repeat.draft(row, rooms.r3);
const st = WM.create(save.doc.station);
const desk = Station.available(st, 'luna', rooms.r3);
const start = st.serialize();
const result = Repeat.preview(draft, st, env);
assert.ok(result.ok && result.plan.ready, result.error);
assert.deepEqual(st.serialize(), start);
assert.equal(result.plan.spec.deskId, desk.id);
assert.equal(result.plan.preview.workstation.moved, false);
assert.equal(result.plan.growth, null);
assert.equal(result.plan.preview.belts.length, 6);
assert.ok(result.plan.preview.belts.every(b => b.y === desk.y - 1));
draft.plan = result.plan;
const built = Repeat.place(draft, st, env);
assert.ok(built.ok && built.ready, built.error);
const floor = st.serialize();
assert.ok(st.undo().ok);
assert.deepEqual(st.serialize(), start);
assert.ok(st.redo().ok);
assert.deepEqual(st.serialize(), floor);
assert.equal(Repeat.place(draft, st, env).ok, false, 'a second click never duplicates a port');

// Saved floors are recompiled by the real sidecar. Both capabilities and routing must survive.
const saved = WM.deserialize(floor);
const geo = saved.projectGeometry(), plan = Pipeline.compileRoutingPlan(geo);
assert.deepEqual(saved.serialize(), floor);
const port = saved.deskMate(saved.propById(desk.id));
assert.equal(saved.props().filter(p => p.agentId === 'luna').length, 2);
assert.equal(port.t, 'bay');
assert.equal(port.h, 1);
assert.equal(port.deskId, desk.id);
assert.equal(port.brief, Repeat.instructions(draft));
assert.equal(Station.available(saved, 'luna', rooms.r3), null);
assert.equal(saved.deskMate(port).id, desk.id);
assert.equal(saved.bayObjects('luna', port.id).includes('computer'), true);
assert.equal(plan.entryDock.luna, port.id);
assert.deepEqual(plan.errors, []);
assert.equal(plan.lineOfDock[port.id], built.lineKey);
assert.equal(Station.single(plan, geo, built.intakeId).id, port.id);
assert.equal(Scope.conveyorApproachTile(geo, () => false, 'luna', port.id), null, 'use the same chair for the job');
assert.ok(geo.walkable(desk.x - geo.origin.tx, desk.y + 1 - geo.origin.ty));
assert.ok(saved.moveProp(desk.id, 1, 0).ok);
assert.equal(saved.propById(port.id).x, desk.x + 1);
assert.deepEqual(Pipeline.compileRoutingPlan(saved.projectGeometry()).errors, []);
assert.ok(saved.undo().ok);
assert.ok(saved.moveProps([port.id, desk.id], -1, 0).ok);
assert.equal(saved.propById(desk.id).x, desk.x - 1);
assert.ok(saved.undo().ok);
assert.ok(!saved.rotateProp(desk.id).ok);
assert.ok(saved.assignPropAgent(port.id, 'orion').ok);
assert.equal(saved.deskMate(saved.propById(desk.id)), null);
assert.equal(saved.projectGeometry().props.find(p => p.id === port.id).deskId, undefined);
assert.ok(saved.undo().ok);
assert.ok(saved.removeLine(port.id).ok);
assert.deepEqual(saved.propById(desk.id), desk, 'removing a line leaves its operator and desk behind');
assert.ok(saved.undo().ok);
assert.deepEqual(saved.serialize(), floor);

// With no room behind a wall-side desk, a preview discloses a move and undo restores it.
const edge = WM.create(start);
assert.ok(edge.moveProp(desk.id, -6, -1).ok);
const edgeStart = edge.serialize();
const moved = Repeat.preview(draft, edge, env);
assert.ok(moved.ok && moved.plan.preview.workstation.moved);
assert.deepEqual(edge.serialize(), edgeStart);
assert.ok(Repeat.place({ ...draft, plan: moved.plan }, edge, env).ok);
assert.ok(edge.undo().ok);
assert.deepEqual(edge.serialize(), edgeStart);
const other = { ...draft, agentId: 'orion' };
const grow = Repeat.preview(other, saved, env);
assert.ok(grow.ok && grow.plan.growth && grow.plan.preview.workstation.t === 'desk2');
assert.ok(Repeat.place({ ...other, plan: grow.plan }, saved, env).ok);
assert.equal(Pipeline.compileRoutingPlan(saved.projectGeometry()).entryDock.luna, port.id);
assert.ok(saved.undo().ok);
assert.deepEqual(saved.serialize(), floor);
const old = WM.create(fixture().save.doc.station);
assert.equal(Station.available(old, 'luna', rooms.r3), null);
assert.ok(old.propsByType('bay').every(b => !old.deskMate(b)), 'existing lines keep their own bays');

// A chat can overlap a queued job for the very same specialist.
global.RunOutcome = require('../frontend/app/runoutcome');
const watch = Watch.create({ entryDock: () => port.id });
const route = { agentId: 'luna', lineId: built.lineKey, dockId: port.id };
watch.onEvent('workitem.placed', { ...route, kind: 'sample', workitemId: 'job' }, 10);
watch.onEvent('workitem.placed', { agentId: 'luna', kind: 'directive', workitemId: 'chat' }, 11);
watch.onEvent('agent.run.start', { agentId: 'luna', trigger: 'directive', runId: 'personal' }, 12);
assert.equal(watch.run('personal').dockId, null);
assert.equal(watch.status(port.id, 13).queued, 1);
watch.onEvent('agent.run.end', { agentId: 'luna', runId: 'personal', reason: 'done' }, 14);
watch.onEvent('agent.run.start', { ...route, runId: 'production', trigger: 'event' }, 20);
assert.equal(watch.run('production').workitemId, 'job');
assert.equal(watch.status(port.id, 21).state, 'working');
watch.onEvent('workitem.placed', { ...route, kind: 'sample', workitemId: 'next' }, 21);
assert.equal(Station.portNote(watch, port.id, 'working', 22).text, '1 QUEUED');
watch.onEvent('workitem.superseded', { workitemId: 'next' }, 23);
assert.equal(Station.portNote(watch, port.id, 'working', 24), null);
const seen = new Set();
const receipt = { ...route, box: 'line-output', entryRunId: 'production', workitemId: 'out', outboxId: plan.outs[0].propId };
const delivered = patch => Station.delivered({ ...receipt, ...patch }, plan, geo, watch, seen);
assert.equal(delivered(), null, 'premature receipt');
watch.onEvent('agent.run.end', { ...route, runId: 'production', reason: 'done' }, 25);
for (const patch of [{ agentId: 'orion' }, { lineId: 'other' }, { entryRunId: 'personal' },
  { outboxId: 'elsewhere' }, { dockId: 'wrong' }, { box: 'stage' }]) assert.equal(delivered(patch), null);
assert.equal(delivered().box, 'data');
assert.equal(Station.portNote(watch, port.id, 'idle', 30).text, 'TEXT DELIVERED');
assert.equal(Station.portNote(watch, port.id, 'idle', 5500), null, 'old receipts clear');
delete global.RunOutcome;
assert.equal(delivered(), null, 'one delivery never makes two crates');
console.log('OK workstation placement, persisted routing, moves, undo, chat overlap and receipt identity');

// A station may have multiple terminals. Switching focus replaces an avatar,
// never the running job. A second run lights its own station until it ends.
{
  const live = Station.operators();
  const first = { agentId:'orion', runId:'a', trigger:'schedule', dockId:'p10' };
  const final = { ...first, runId:'b', trigger:'chain', dockId:'p12' };
  const b = {target:{x:22}, goal:'work', sitting:true};
  for (const ignored of [{trigger:'directive'}, {internal:true}, {state:'queued'}, {dockId:null}]) {
    live.begin({...first,...ignored});
    assert.equal(live.at('orion'),null);
  }
  live.begin(first); live.sync(b,'orion');
  assert.deepEqual([b.conveyorDockId,b.target,b.sitting],['p10',null,false]);
  b.target = {x:9};
  live.begin(final); live.begin({...first,dockId:'p12'}); live.sync(b,'orion');
  assert.deepEqual(b.target,{x:9},'a second live job or replay must not interrupt the walk');
  assert.equal(live.at('orion','p12'),'p12');
  assert.equal(live.at('orion'),'p10');
  assert.equal(live.at('luna','p12'),null);
  live.end('orion','chat');
  live.end('luna','a');
  live.end('orion','b');
  assert.equal(live.at('orion'),'p10');
  live.begin(final); live.end('orion','a'); live.sync(b,'orion');
  assert.equal(b.conveyorDockId,'p12');
  const refocused = {};
  live.sync(refocused,'orion');
  assert.equal(refocused.conveyorDockId,'p12');
  refocused.goal='operate';
  live.prune((aid,id) => id === 'chat');
  live.sync(refocused,'orion');
  assert.equal(refocused.goal,'operate','the lead finishes the work goal in the idle transition');
  assert.equal(refocused.taskViaConveyor,false);
  assert.equal(refocused.conveyorDockId,null);
  live.begin(first); live.begin(final); live.end('orion');
  assert.equal(live.at('orion'),null);
}

{
  const p = {t:'bay', x:6, y:7, w:2, h:2, id:'review', agentId:'orion'};
  const find = reachable => Scope.conveyorApproachTile({props:[p],walkable:()=>true},new Set(),'orion',p.id,null,reachable);
  for (const [i,face] of ['north','east','south','west'].entries()) { p.r=i; assert.equal(find().face,face); }
  p.r=0;
  assert.deepEqual(find((x,y)=>x===8 && y===7),{x:8,y:7,face:'west'});
  assert.equal(find(()=>false),null,'remote work when every approach is blocked');
  p.agentId='luna';
  assert.equal(find(),null,'reassigning the station never sends the original operator to it');
}

{
  const cron = {jobs:[{id:'one',agentId:'orion',dockId:'p10'},{id:'two',agentId:'orion',dockId:'p12'},
    {id:'other',agentId:'orion'},{id:'old',dockId:'p12',state:'completed'}]};
  assert.deepEqual(Station.schedules(['p12'],cron).map(j=>j.id),['two']);
  const check=(id,aid,now)=>Station.reassignment([{id,aid}],'strip',cron,now);
  assert.equal(check('p11','luna',0),'');
  assert.match(check('p12','luna',1),/schedule/);
  assert.ok(check('p10','luna',2),'different dock requires its own confirmation');
  assert.ok(check('p10','nova',3),'different assignee requires its own confirmation');
  assert.ok(check('p10','nova',9000),'confirmation expires');
  assert.equal(check('p10','nova',9001),'');
}
console.log('OK workstation operator overlap, blocked approaches and schedule warnings');

require('node:test')('a late snapshot cannot drop a newer run at a second workstation', async () => {
  const vm = require('node:vm'), { fnBody } = require('./_fnbody');
  const source = require('node:fs').readFileSync(require.resolve('../frontend/app/world'), 'utf8');
  const hooks = ['fetchSnapshot','normalizeSnapshot','reconcileFromSnapshot','noteRunStart','noteRunEnd','stampRun'];
  let deliver, observed;
  const operators = Station.operators();
  const ctx = {operators, fnow:50, chanES:{}, bridgePaused:false, bridgeRecovering:true, agent:null, delegateLead:null,
    Harness:{api:{get:()=>new Promise(resolve=>{deliver=runs=>resolve({runs});})}},
    liveRunsByAgent:new Map(), recentRunEnds:new Map(), RECENT_END_TTL_MS:35000, serverLit:new Set(),
    runStartByAgent:new Map(), runLastSeenByAgent:new Map(), glyphByAgent:new Map(),
    releaseActivity:()=>{}, bodyForAgent:()=>null, setActivityFor:()=>{}, motionWake:()=>{},
    lineWatch:()=>({reconcileLive:ids=>{observed=Array.from(ids).sort();}})};
  vm.runInNewContext(hooks.map(name=>fnBody(source,'function '+name+'(')).join('\n'),ctx);
  const a={agentId:'orion',runId:'a',dockId:'p10'}, b={...a,runId:'b',dockId:'p12'};
  const start=r=>{ctx.noteRunStart(r.agentId,r.runId);operators.begin(r);};
  start(a); ctx.fetchSnapshot(); start(b); deliver([a]);
  await new Promise(setImmediate);
  assert.deepEqual(observed,['a','b']);
  assert.equal(ctx.noteRunEnd('orion','a'),1);
  assert.equal(operators.at('orion'),'p12','switch to the job that began after the poll started');
  ctx.fetchSnapshot(); deliver([a]); await new Promise(setImmediate);
  assert.deepEqual(observed,[],'a fresh poll clears a lost end without resurrecting a finished run');
  assert.equal(operators.at('orion'),null);
  assert.equal(ctx.liveRunsByAgent.size,0);
});

require('node:test')('open heartbeats cannot mask stalled or failed station snapshots', async () => {
  const vm = require('node:vm'), { fnBody } = require('./_fnbody');
  const source = require('node:fs').readFileSync(require.resolve('../frontend/app/world'), 'utf8');
  const ctx = { bridged:true, chanES:{ readyState:1 }, EventSource:{ OPEN:1 }, lastSseEventAt:1000, LINK_STALE_MS:40000,
    bridgePaused:false, bridgeRecovering:false, liveRunsByAgent:new Map(), motionWake:()=>{}, reconcileFromSnapshot:()=>{},
    Harness:{api:{get:null}} };
  vm.runInNewContext(['fetchSnapshot','linkDown'].map(name=>fnBody(source,'function '+name+'(')).join('\n'),ctx);
  let resolveOld, calls=0;
  ctx.Harness.api.get=(url,opt)=>{
    assert.equal(url,'/api/state/snapshot');
    assert.equal(opt.timeoutMs,8000);
    calls++;
    return new Promise(resolve=>{resolveOld=resolve;});
  };
  const old=ctx.fetchSnapshot();
  ctx.fetchSnapshot();
  assert.equal(calls,1,'one snapshot in flight per connection');
  ctx.chanES={readyState:1};
  ctx.Harness.api.get=async()=>{throw new Error('timeout');};
  await ctx.fetchSnapshot();
  assert.equal(ctx.linkDown(1001),true,'a fresh heartbeat cannot hide a timeout');
  resolveOld({runs:[]});
  await old;
  assert.equal(ctx.linkDown(1002),true,'old stream cannot heal a newer failure');
  for (const [body,down] of [[{runs:[]},false],[{},true],[{runs:[],storageReady:true},false],[{runs:[],storageReady:false},true],[{runs:[],storageReady:true},false]]) {
    ctx.Harness.api.get=async()=>body;
    await ctx.fetchSnapshot();
    assert.equal(ctx.linkDown(1003),down,JSON.stringify(body));
  }
});
