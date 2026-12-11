'use strict';
// Run against the demo's four real rooms, their real belt and the same atomic builder used by the page.
const assert = require('node:assert/strict');
const Repeat = require('../frontend/app/repeatwork');
const Desk = require('../frontend/app/deskscreen');
const { fixture } = require('../dev/seed-living-repeat');
const { save, run, rooms } = fixture();
const env = {
  WorldModel: require('../frontend/app/worldmodel'), Pipeline: require('../frontend/app/pipeline'),
  WorkflowLine: require('../frontend/app/workflowline'), builder: require('../frontend/app/stationbuilder'),
  crew: save.doc.agents, heroId: 'agent'
};
const source = { runId: run.runId, agentId: run.agentId, streamId: run.streamId, text: run.deliveryText, title: run.deliverable.title };
const row = Repeat.chatResult(run, source);
assert.equal(row.agentId, 'luna');
for (const patch of [{ agentId: 'agent' }, { streamId: 'other' }, { runId: 'another' }, { reason: 'error' },
  { lineId: 'line-a' }, { stepTest: true }, { internal: true }])
  assert.equal(Repeat.chatResult({ ...run, ...patch }, source), null);
for (const status of ['pending', 'discarded', 'stopped', 'failed']) assert.equal(Repeat.draft({ ...row, status }), null);
assert.equal(Repeat.draft({ ...row, jobId: 'multi-author' }), null);
assert.equal(Repeat.eligible({ ...row, output: '', files: [{ path: 'index.html' }] }), false);
assert.ok(Repeat.eligible({ ...row, status: 'kept', output: '', files: [{ path: 'index.html', openUrl: 'x' }] }));

const st = env.WorldModel.create(save.doc.station);
const snap = () => JSON.stringify(st.serialize());
const before = snap(), count = () => env.Pipeline.lineComponents(st.projectGeometry()).filter(c => c.intakes.length && c.bays.length).length;
const old = count();
assert.equal(old, 1);
const d = Repeat.draft({ ...row, ask: 'Old client secret' }, rooms.r3);
d.name = 'Client waitlists';
d.brief = 'Design a waitlist for each client.';
assert.equal(d.example, source.text);
assert.equal(d.agentId, 'luna');
assert.equal(Repeat.place(d, st, env).ok, false);
assert.ok(!Repeat.preview({ ...d, roomId: 'missing' }, st, env).ok);
assert.ok(!Repeat.preview({ ...d, agentId: 'unknown' }, st, env).ok);
assert.ok(!Repeat.preview({ ...d, brief: 'A'.repeat(2001) }, st, env).ok);
const result = Repeat.preview(d, st, env);
assert.ok(result.ok, result.error);
assert.ok(result.plan.preview.rooms.length >= 4);
assert.ok(result.plan.ready);
assert.equal(snap(), before, 'preview or rejection never moves the floor');
d.plan = result.plan;
assert.ok(!Repeat.place({ ...d }, st, { ...env, crew: [] }).ok);
assert.equal(snap(), before);
const applied = Repeat.place(d, st, env);
assert.ok(applied.ok, applied.error);
assert.equal(applied.roomIds[0], rooms.r3);
assert.equal(count(), old + 1);
assert.ok(!Repeat.place(d, st, env).ok, 'no double placement');
const restored = env.WorldModel.create(JSON.parse(snap()));
const comp = env.Pipeline.lineComponents(restored.projectGeometry()).find(c => c.key === applied.lineKey);
const bay = restored.propById(comp.bays[0].propId);
assert.equal(bay.agentId, 'luna');
assert.equal(bay.brief, Repeat.instructions(d));
assert.ok(bay.brief.includes('> Use a warm ivory background'));
assert.ok(!bay.brief.includes('Old client secret'));
assert.equal(restored.propById(comp.intakes[0]).label, 'Client waitlists');
assert.equal(comp.outboxes.length, 1);
assert.ok(!Repeat.place({ ...d, plan: result.plan }, st, env).ok, 'a stale floor cannot take an old preview');
assert.equal(count(), old + 1);
assert.ok(st.undo().ok);
assert.equal(snap(), before, 'one undo restores the exact original station');
const changed = Repeat.preview({ ...d, example: '', agentId: 'orion', roomId: '' }, st, env);
assert.ok(changed.ok, changed.error);
assert.equal(changed.plan.spec.steps[0].agentId, 'orion');
assert.equal(changed.plan.spec.steps[0].brief, d.brief);
assert.ok(changed.plan.spec.room);
const fake = { esc: s => String(s).replace(/</g, '&lt;'), name: id => id, art: () => '' };
const html = Repeat.html({ ...d, example: '</textarea><script>alert(1)</script>' }, st, env, fake);
assert.ok(!html.includes('<script>') && !html.includes('PLACE WORKFLOW'));
assert.ok(Repeat.html({ ...d, plan: result.plan }, st, env, fake).includes('PLACE WORKFLOW'));

const ws = { id: run.streamId, agentId: 'luna' };
const v = { aid: 'luna', last: run };
assert.equal(Desk._destination(v, () => ws).stream, run.streamId);
assert.equal(Desk._destination(v, () => ({ ...ws, agentId: 'kai' })).stream, undefined);
const job = { ...run, streamId: 'shared', lineId: 'line-id' };
assert.deepEqual(Desk._destination({ ...v, last: job }, () => ws), { label: 'OPEN JOB', stream: 'shared', runId: run.runId });
assert.equal(Desk._destination({ ...v, last: job, live: { wsId: ws.id } }, () => ws).label, 'OPEN CHAT');
assert.equal(Desk._destination({ ...v, last: job, unseen: {} }, () => ws).runId, undefined);
const workflows = require('../frontend/app/windows/workflows');

// A single specialist keeps the same identity after placement. A user naming
// the bay overrides the template, and only a real lamp can say who is working.
const one = { key: 'single', name: 'Client waitlists', ready: { ready: true }, flow: { order: ['bay'] },
  steps: [{ id: 'bay', n: 1, role: 'GENERALIST', agentId: 'luna', desk: true }] };
const page = () => workflows._pageHTML({ lines: [one] });
Object.assign(workflows._state, { view: 'line', line: one.key, job: null, jobs: [], out: { line: one.key, text: 'New brief', phase: 'post' } });
global.World = { bayLive: () => ({ state: 'working', agentId: 'luna' }) };
assert.match(page(), /wf-nname">LUNA<\/span><span class="wf-nmeta">Workflow bay/);
assert.doesNotMatch(page(), /GENERALIST|is working|READY TO RUN/);
assert.match(page(), /WATCH ON FLOOR/);
workflows._state.out.phase = 'run';
assert.match(page(), /Step 1 of 1 · LUNA is working/);
one.steps[0].label = 'Art direction';
assert.match(page(), /Step 1 of 1 · Art direction · LUNA is working/);
assert.match(page(), /wf-nname">Art direction/);
global.World.bayLive = () => null;
assert.doesNotMatch(page(), /is working/);
delete global.World;
workflows._state.out = null;
const line = { key: 'saved', ready: { ready: true } };
const closedJob = { line: line.key, id: 'older', name: 'A past job', status: 'delivered', text: 'First brief', output: 'First delivery' };
Object.assign(workflows._state, { view: 'line', line: line.key, job: closedJob, jobs: [{ id: 'new', status: 'running', line: line.key }] });
assert.match(workflows._pageHTML({ lines: [line] }), /First delivery/);
workflows._state.jobs = [];
line.ready.ready = false;
assert.match(workflows._pageHTML({ lines: [line] }), /First delivery/);
assert.match(workflows._pageHTML({ lines: [] }), /First delivery/);
console.log('OK · result → review → workflow → reload → undo, exact desk destinations');
