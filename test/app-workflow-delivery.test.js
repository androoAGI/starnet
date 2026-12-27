/* Room app delivery. Local isolated app folders, a real line-job owner and
   store bridge, no station boot, provider, paid work or browser. */
'use strict';
const assert = require('node:assert/strict');
const fsp = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const Jobs = require('../sidecar/routing/linejobs.js');
const { makeApps } = require('../sidecar/apps.js');
const { makeAppTools } = require('../sidecar/tools/builtin/apps.js');
const { makePluginStore } = require('../sidecar/plugin-surface.js');
const { makeWidgetsAppsRoutes } = require('../sidecar/routes/widgets-apps.js');
const { makeWorkflowDelivery } = require('../sidecar/workflow-delivery.js');

async function exercise(dir) {
  const db = new Map(), changed = [];
  let clock = 1000, fail = false;
  const now = () => ++clock;
  const store = makePluginStore({ store: {
    get: id => db.get(id), set: (id, value) => db.set(id, value),
    update: async (id, fn) => {
      if (fail) throw new Error('test disk refusal');
      const v = fn(db.get(id));
      if (v !== undefined) db.set(id, v);
    }
  } });
  const apps = makeApps({ fsp, dir, path, store, now, treeDigest: async () => ({ digest: 'fixture' }),
    template: x => ({ 'index.html': x.workflowResults ? '<title>Results</title>' : '<title>New app</title>' }),
    notify: { reload() {}, data: id => changed.push(id) } });
  const line = 'wf_' + 'a'.repeat(24);
  let plan, state = { jobs: [] }, sequence = 0;
  function save(change) { state = change.state; return change.job; }
  const get = id => Jobs.get(state, id);
  const service = makeWorkflowDelivery({ getPlan: () => plan, get, apps, now, failNote() {},
    record: (id, d) => save(Jobs.recordAppDelivery(state, id, d)) });
  const routes = makeWidgetsAppsRoutes({ apps, workflowDelivery: service, readBody: req => JSON.stringify(req), makePluginStore: () => store });
  async function post(url, body) {
    let status, data;
    await routes.routes.find(x => x.exact === '/api/apps' + url && x.m === 'POST').h(body,
      { writeHead(code) { status = code; }, end(text) { data = JSON.parse(text); } });
    return { status, ...data };
  }
  const a = (await post('', { name: 'Studio', workflowResults: true })).app;
  const b = (await post('', { name: 'Research', workflowResults: true })).app;
  const target = { appId: a.id, appCreatedAt: a.createdAt }, other = { appId: b.id, appCreatedAt: b.createdAt };
  assert.ok(a.workflowResults && a.builtAt && !a.workflowResultCount);
  const key = apps.RESULTS_KEY;
  const feed = () => apps.dataGet(a.id, key);
  plan = { lines: [{ lineId: line, workflow: true, ...target }] };
  assert.equal(service.matches(plan,line,target),true);
  assert.equal(service.matches(plan,line,other),false);
  assert.equal(service.matches(plan,line,null),false);
  assert.equal(service.matches(plan,line,{...target,appCreatedAt:target.appCreatedAt+1}),false);
  const empty = { lines: [{ lineId: line, workflow: true }] };
  assert.equal(service.matches(empty,line,null),true);
  assert.equal(service.matches(empty,line,target),false);
  await apps.publish(a.id, 'custom', { own: true });
  await assert.rejects(apps.publish(a.id, key, []), /station/);
  for (const op of ['set', 'delete']) for (const k of [key, [key]])
    assert.equal((await post('/store', { op, key: k, id: a.id })).ok, false);
  assert.equal((await post('/store', { op: 'get', key, id: a.id, appCreatedAt: 4 })).status, 409);
  const start = (entry = 'sample') => save(Jobs.start(state, service.admit({ id: 'job-' + String(++sequence).padStart(8, '0'),
    line, name: 'Weekly prints', entry, text: 'Private instructions', at: now() })));
  const finish = (job, extra = {}) => save(Jobs.finish(state, job.id, { status: 'delivered', outcome: 'delivered', at: now(),
    output: 'Prints ' + job.id, runs: [{ runId: 'run-' + sequence, agentId: 'LUNA', reason: 'end_turn' }], ...extra }));
  const send = (job, dest = target) => service.deliver({ jobId: job.id, ...dest });
  const pending = start('manual');
  await assert.rejects(send(pending));
  for (const extra of [{ status: 'held' }, { status: 'problem', outcome: 'blocked' }, { unapproved: 'No review' },
    { status: 'stopped' }, { output: ' ' }, { runs: [] }]) {
    const j = finish(start(), extra);
    service.observe(j);
    await assert.rejects(send(j));
  }
  const stepTest = finish(start('steptest'));
  await assert.rejects(send(stepTest));
  await assert.rejects(send({ id: 'job-norecord' }));
  assert.equal(await feed(), null);
  const manual = start();
  plan.lines[0] = { lineId: line, workflow: true, ...other };
  const done = finish(manual);
  assert.equal(done.appDelivery.appId, a.id);
  service.observe(done);
  // Same-job requests queue behind the automatic delivery.
  await Promise.all([send(done), send(done)]);
  assert.equal(changed.filter(id => id === a.id).length, 2); // custom + one save
  assert.equal(Jobs.summary(get(done.id)).appDelivery.state, 'saved');
  assert.equal((await feed()).latest.output, done.output);
  assert.equal((await feed()).latest.text, undefined);
  assert.deepEqual(await apps.dataGet(a.id, 'custom'), { own: true });
  assert.equal(await apps.dataGet(b.id, key), null);
  const copy = await post('/deliver', { jobId: done.id, ...other, output: 'forged' });
  assert.equal(copy.delivery.state, 'saved');
  assert.equal((await apps.dataGet(b.id, key)).latest.output, done.output);
  const appRead = makeAppTools({ apps, now }).defs.find(x => x.name === 'app.read');
  assert.equal(JSON.parse((await appRead.run({ app: b.id, key })).content).latest.output, done.output);

  plan.lines[0] = { lineId: line, workflow: true, ...target };
  const scheduled = finish(start('schedule'));
  fail = true;
  await assert.rejects(send(scheduled), /Retry/);
  assert.equal(get(scheduled.id).appDelivery.state, 'failed');
  fail = false;
  assert.equal((await send(scheduled)).state, 'saved');
  assert.equal((await apps.describe(a.id)).latestWorkflowResult.jobId, scheduled.id);
  await Promise.all(Array.from({ length: 14 }, () => send(finish(start()))));
  assert.equal((await feed()).items.length, 12);
  assert.equal(new Set((await feed()).items.map(x => x.jobId)).size, 12);
  const latest = (await feed()).latest;
  await send(done);
  assert.deepEqual((await feed()).latest, latest); // never reinsert after eviction
  const stale = finish(start());
  await apps.remove(a.id);
  await apps.create({ name: 'Studio', workflowResults: true });
  await assert.rejects(send(stale), /removed or replaced/);
  assert.equal(await feed(), null);
  console.log('app workflow delivery passed');
}
(async () => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'starnet-app-delivery-'));
  try { await exercise(dir); }
  finally { await fsp.rm(dir, { recursive: true, force: true }); }
})().catch(e => { console.error(e); process.exitCode = 1; });
