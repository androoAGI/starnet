/* node test/app-long-results.test.js — AN APP KEEPS ITS TWELVE RESULTS WHEN THEY ARE LONG (12-24). Results arrive whole now; the app's store takes 256 KB and holds
   the newest twice. Older results went without a word (one left of twelve at 90,000 characters), and a long table was refused every time. */
'use strict';
const A = require('./_assert.js');
const fsp = require('fs/promises');
const os = require('os');
const path = require('path');
const Jobs = require('../sidecar/routing/linejobs.js');
const { makeApps } = require('../sidecar/apps.js');
const { makePluginStore } = require('../sidecar/plugin-surface.js');

async function twelve(dir, unit, size) {
  const db = new Map(), out = { errors: [] };
  let clock = 1000, state = { jobs: [] }, lose = false;
  const now = () => ++clock;
  const store = makePluginStore({ store: { get: id => db.get(id), set: (id, x) => db.set(id, x), update: async (id, fn) => { const x = fn(db.get(id)); if (x !== undefined) db.set(id, x); if (lose) { lose = false; throw new Error('the answer was lost'); } } } });
  const apps = makeApps({ fsp, dir, path, store, now, treeDigest: async () => ({ digest: 'f' }), template: () => ({ 'index.html': '<title>R</title>' }), notify: { reload() {}, data() {} } });
  const made = (await apps.create({ name: 'Studio', workflowResults: true })), id = (made.app || made).id, meta = (await apps.need(id)).meta;
  const send = job => apps.saveWorkflowResult({ appId: id, appCreatedAt: meta.createdAt }, job, false);
  let job;
  for (let i = 0; i < 12; i++) {
    const jobId = 'job-' + String(i).padStart(8, '0'), text = 'Run ' + i + '\n' + unit.repeat(Math.ceil(size / unit.length)).slice(0, size - 15) + ' THE END';
    state = Jobs.start(state, { id: jobId, line: 'l', name: 'Daily', text: 'x', streamId: 'st', at: now() }).state;
    state = Jobs.finish(state, jobId, { status: 'delivered', outcome: 'delivered', at: now(), output: text, usd: 0, runs: [{ runId: 'r' + i, agentId: 'a', reason: 'done' }] }).state;
    job = Jobs.whole(Jobs.get(state, jobId), () => [{ role: 'assistant', content: text }]);
    if (i === 11) lose = true;
    await send(job).catch(e => out.errors.push(e.message));
    if (i === 0) out.first = (await apps.dataGet(id, apps.RESULTS_KEY)).latest.output;
  }
  out.again = await send(job).then(() => 'fine', e => e.message);   // the last save was kept but its answer was lost: the person tries again
  out.feed = await apps.dataGet(id, apps.RESULTS_KEY);
  out.whole = job.output;
  return out;
}
(async () => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'starnet-app-long-'));
  const said = /\n\n\[This is the first (12|25|50),000 characters\. The app has no room for the rest\. Open this workflow result in Work to read all of it\.\]$/;
  try {
    for (const [name, unit, size] of [['report', 'A sentence of the report with a finding in it. ', 8000], ['report', 'A sentence of the report with a finding in it. ', 40000], ['report', 'A sentence of the report with a finding in it. ', 90000], ['report', 'A sentence of the report with a finding in it. ', 200000], ['table as JSON', '{"name":"Ann","city":"Rome","n":"1"},\n', 98000]]) {
      const r = await twelve(await fsp.mkdtemp(path.join(dir, 'a-')), unit, size), at = name + ' of ' + size + ' characters: ', items = r.feed.items;
      A.eq(items.map(x => x.jobId.slice(-2)), ['11', '10', '09', '08', '07', '06', '05', '04', '03', '02', '01', '00'], at + 'all twelve are there');
      A.ok(items.every(x => x.output.endsWith('THE END') || said.test(x.output)), at + 'each is whole or says that it is cut and why');
      A.eq(r.errors.filter(e => !/answer was lost/.test(e)), [], at + 'none is refused');
      A.eq(r.again, 'fine', at + 'a second try finds its own result');
      A.eq(r.feed.latest, items[0], at + 'the newest is the first');
      if (size <= 90000) A.ok(r.first.endsWith('THE END'), at + 'one that fits stays whole');
      if (size <= 40000) A.eq(items[0].output, r.whole, at + 'the newest is whole');
    }
    A.report('app-long-results');
  } finally { await fsp.rm(dir, { recursive: true, force: true }); }
})().catch(e => { console.error(e); process.exit(1); });
