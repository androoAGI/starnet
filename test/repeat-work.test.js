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

// The task comes from the run, never from a renamed chat or a copied client name.
const client = { kind: 'client' };
const renamed = Repeat.chatResult(run, { ...source, title: 'Secret Acme email' }, true);
const preset = Repeat.draft(renamed, rooms.r3, client);
assert.equal(preset.name, 'Client waitlists');
assert.doesNotMatch(preset.brief + preset.name, /Acme|Secret/);
const auto = patch => Repeat.draft({ ...row, ...patch }, rooms.r3, client);
const pageBundle = { files: [{ path: 'index.html' }, { path: 'theme.css' }] };
assert.equal(auto({ ...pageBundle, main: 'index.html' }).suggested.output, 'HTML page');
assert.equal(auto({ ...pageBundle, main: 'absent.html' }).suggested.output, 'New result');
assert.equal(auto({ ask: 'Design a website', output: 'Hero with one call to action' }).suggested.output, 'Page design');
const mail = auto({ ask: 'Draft a welcome email for Acme', output: 'Subject: Hello\nDear reader' });
assert.equal(mail.name, 'Client emails');
assert.match(mail.brief, /unsent/);
assert.doesNotMatch(mail.brief, /Acme/);
assert.equal(auto({ ask: 'Create a proposal', output: 'Scope and deliverables' }).name, 'Client proposals');
assert.equal(auto({ ask: 'Write a research report', output: 'Findings and sources' }).name, 'Client research');
assert.equal(auto({ ask: 'Design a landing page', output: 'A hero with a bold headline' }).name, 'Client page designs');
assert.equal(auto({ ask: 'Design a waitlist page', files: [{ path: 'page.html' }] }).suggested.output, 'HTML page');
assert.equal(auto({ files: [{ path: 'New Client.csv' }] }).suggested.output, 'Data table');
for (const patch of [
  { ask: '', title: 'Waitlist page' },
  { ask: 'Draft an email', output: 'The email field is at the top' },
  { ask: 'Do not write a proposal', output: 'Scope and timeline' },
  { ask: 'Write a proposal and an email', output: 'Subject: Hello\nScope' },
  { files: [{ path: 'page.html' }, { path: 'data.xlsx' }] }
]) assert.equal(auto(patch).name, 'Client requests');
const defaultLine = { steps: [{ role: 'GENERALIST', brief: Repeat.instructions(preset) }] };
assert.equal(Repeat.guidance(defaultLine).input, 'Client brief');
assert.equal(Repeat.guidance({ steps: [{ ...defaultLine.steps[0], brief: 'Changed\n' + defaultLine.steps[0].brief }] }), null);
assert.equal(Repeat.guidance({ steps: [...defaultLine.steps, ...defaultLine.steps] }), null);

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
// Match only an unambiguous, runnable setup on the live floor, even after reload.
const existing = { key: comp.key, ready: { ready: true }, intakeId: comp.intakes[0], single: true,
  steps: [bay], sends: [], senderNames: [] };
const same = (change, lines = [existing]) => Repeat.matchingLine({ ...d, ...change }, restored, lines);
assert.equal(same({}), existing);
const kept = { ...existing, name: 'Client waitlists', steps: [{ ...bay, brief: Repeat.instructions(preset) }] };
const manual = Repeat.draft(renamed, rooms.r3);
assert.equal(Repeat.matchingLine(manual, restored, [kept]), kept, 'manual action can recover the client setup');
const anotherKind = Repeat.draft(renamed, rooms.r3, { kind: 'project' });
assert.equal(Repeat.matchingLine(anotherKind, restored, [kept]), null, 'a project brief is not a client brief');
// Simulate a click after a floor change. The old offer cannot jump to a replacement line.
const existingButton = { isConnected: true, dataset: { repeatAction: 'existing' }, parentElement: { dataset: {
  existingKey: kept.key, existingName: kept.name, existingKind: 'client', existingBay: kept.steps[0].id } } };
const host = { querySelector: () => null, querySelectorAll: () => [existingButton], contains: () => true };
let reused = null, currentLine = kept;
Repeat.wire(host, manual, { floor: () => ({ st: restored, lines: [currentLine] }), reuse: l => { reused = l; }, paint() {} });
existingButton.onclick();
assert.equal(reused, kept);
reused = null;
currentLine = { ...kept, key: 'replacement' };
existingButton.onclick();
assert.equal(reused, null);
assert.match(manual.error, /changed/);
assert.equal(same({}, [existing, { ...existing, key: 'another' }]), null);
for (const patch of [{ roomId: 'other' }, { agentId: 'orion' }, { trimmed: true }, { copy: true },
  { edited: true }, { example: '' }, { brief: 'changed' }]) assert.equal(same(patch), null);
for (const patch of [{ ready: { ready: false } }, { single: false }, { sends: [{}] }, { senderNames: ['Origin'] },
  { steps: [{ ...bay, hands: 'also send elsewhere' }] }, { steps: [{ ...bay, agentId: 'sage' }] }])
  assert.equal(same({}, [{ ...existing, ...patch }]), null);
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
