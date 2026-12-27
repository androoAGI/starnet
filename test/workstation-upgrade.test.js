/* Upgrade a frozen 0.16.0 save through the normal load, edit, save and restart path.
   Captured with the tagged WorldModel, SaveStore, Cron and CronStore at 9e6b45c9d.
   Orion has a home desk and a job at each end of one line plus a job on another line.
   Keep the fixture frozen. No Git checkout, sidecar, clock, model or network required. */
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const old = require('./fixtures/workstations-v016.json');
const WM = require('../frontend/app/worldmodel.js');
const P = require('../frontend/app/pipeline.js');
const W = require('../frontend/app/workflowline.js');
const Save = require('../frontend/app/save.js');
const { makeSaveStore } = require('../sidecar/savestore.js');
const Jobs = require('../sidecar/cron-store.js');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'starnet-workstation-upgrade-'));
const cronPath = path.join(root, 'cron.jobs.json');
const clock = { now: () => old.save.savedAt + 1000 };
const store = () => makeSaveStore({ fs, pathMod: path, root, clock });

function check() {
  const doc = Save.fromDoc(store().load('agent')).doc;
  assert.deepEqual(doc.workstreams, old.save.doc.workstreams);
  assert.equal(doc.activeId, old.save.doc.activeId);
  const world = WM.deserialize(doc.station);
  assert.equal(world.ensureWorkstation('orion').id, 'p5', 'keep the original home desk');
  const geo = world.projectGeometry();
  const station = world.serialize();
  assert.deepEqual(station.props, old.save.doc.station.props, 'keep every ID, placement, size, role and brief, without extra desks');
  assert.deepEqual(station.belts, old.save.doc.station.belts);
  for (const id of ['p10', 'p12', 'p15']) {
    assert.equal(world.agentRoomId('orion', id), 'r1');
    assert.deepEqual(world.bayObjects('orion', id), ['computer', 'dish'], 'use home tools, not the remote workbench');
  }

  const plan = P.compileRoutingPlan(geo);
  assert.deepEqual(plan.errors, []);
  assert.equal(plan.lines.length, 2);
  assert.equal(plan.lines[0].lineId, 'line-p9');
  assert.deepEqual(plan.lines[0].propIds, ['p9', 'p10', 'p11', 'p12', 'p13']);
  assert.deepEqual(plan.docksOfAgent.orion, ['p10', 'p12', 'p15']);
  assert.deepEqual(plan.dockBays.map(d => [d.propId, d.agentId, d.brief]), [
    ['p10', 'orion', 'Find three print ideas.'],
    ['p11', 'luna', 'Sketch a concept from the ideas.'],
    ['p12', 'orion', 'Review the concept and write the final brief.'],
    ['p15', 'orion', 'Write the packaging copy.'],
    ['p16', 'luna', 'Check dimensions and tone.']
  ]);
  const flow = W.lineFlow(plan, P.lineComponents(geo)[0], P, geo.props);
  assert.deepEqual(flow.order, ['p10', 'p11', 'p12']);
  assert.equal(flow.outbox.reached, true);

  const { jobs } = Jobs.loadEnvelope(fs.readFileSync(cronPath, 'utf8'));
  assert.deepEqual(jobs, old.cron.jobs, 'including personal schedule, dock IDs, enabled state and next run');
  const starts = f => W.lineStarts(f, {cron:{enabled:true,jobs}}).routines;
  const routines = starts(flow);
  const packaging = W.lineFlow(plan, P.lineComponents(geo)[1], P, geo.props);
  assert.deepEqual(packaging.order, ['p15','p16']);
  assert.deepEqual(starts(packaging).map(j=>[j.id,j.startsLine]), [['job_pack',true]],
    'two lines can share both operators without showing the other line’s schedules');
  assert.deepEqual(routines.map(r => [r.id, r.dockId, r.runsLine, r.startsLine]), [
    ['job_prints', 'p10', true, true], ['job_review', 'p12', true, false], ['job_notes', null, false, false]
  ]);
  const Scope = require('../frontend/app/roomscope.js');
  for (const id of ['p9','p14']) assert.ok(Scope.directIntake(plan,geo,id),'manual starts work even before an external feed is assigned');
  const broken=structuredClone(plan);
  broken.dockChains.p11.deadEnd=true;
  assert.ok(!Scope.directIntake(broken,geo,'p9'),'keep setup cues for a broken conveyor');
  const rooms = Scope._listRooms(world, ['agent','orion','luna']);
  const away = rooms.find(r=>r.id==='r3');
  assert.deepEqual(away.crewIds,['orion','luna'],'one operator per room, even with multiple assignments');
  assert.deepEqual(away.homeCrewIds,[]);
  const home=rooms.find(r=>r.homeCrewIds.includes('orion'));
  assert.ok(home && home!==away);
  assert.equal(Scope.preferredRoomForAgent([away,home],'orion'),home,'All Rooms prefers home even when the first matching assignment is remote');
  assert.equal(Scope.preferredRoomForAgent([away],'orion'),away,'still find an assigned operator when only that room is eligible');
  const context = {roomCrewIds:new Set(away.homeCrewIds),members:away.memberIds};
  assert.equal(Scope._belongsToRoom({agentId:'orion'},'r3',context),false,'legacy personal chats stay home');
  assert.equal(Scope._belongsToRoom({agentId:'orion',roomId:'r3'},'r3',context),true);
  for (const mutate of [() => world.removeProp('p12'), () => world.assignPropAgent('p12','luna')]) {
    assert.ok(mutate().ok);
    assert.equal(world.propById('p10').agentId,'orion');
    assert.equal(world.propById('p5').agentId,'orion');
    assert.equal(world.propById('p15').agentId,'orion');
    assert.deepEqual(world.serialize().belts,station.belts);
    assert.deepEqual(Jobs.loadEnvelope(fs.readFileSync(cronPath,'utf8')).jobs,jobs);
    world.undo();
    assert.deepEqual(world.serialize().props,station.props,'Undo restores role, brief and exact station ID');
    assert.deepEqual(P.compileRoutingPlan(world.projectGeometry()).docksOfAgent.orion,['p10','p12','p15']);
  }
  return { doc, station, jobs };
}

try {
  fs.writeFileSync(path.join(root, 'agent.save.json'), JSON.stringify(old.save));
  fs.writeFileSync(cronPath, JSON.stringify(old.cron));
  const { doc, station, jobs } = check();
  const receipt = store().save('agent', { ...doc, station, updatedAt: doc.updatedAt + 1,
    _saveClient: 'upgrade', _saveDirty: true }, { compareRevision: true });
  assert.ok(receipt.ok, JSON.stringify(receipt));
  fs.writeFileSync(cronPath, JSON.stringify(Jobs.toEnvelope(jobs)));
  assert.ok(check().doc._saveRevision > old.save.doc._saveRevision, 'fresh store reads the new revision');
  console.log('0.16.0 workstation upgrade passed');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
