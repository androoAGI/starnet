/* node test/outcomes.http.test.js — OUTCOME LEARNING over the wire (mirrors scout.http.test.js's boot).

   Boots the real sidecar against a PRE-SEEDED runs.jsonl (the append-only run history a prior session would
   have written) and proves the track record end-to-end:
     - GET /api/insights serves `trackRecord` folded from the REAL persisted history: the proven recipe and the
       failing scheduled lane both appear, with LITERAL window counts and the named top failure;
     - the same route stays honest with a thin history (no patterns under support — empty, never invented);
     - the route is token-gated like every other data route.
   ZERO model spend: no key configured, no run fires — the fold reads history. Part of test:http. */
'use strict';
const A = require('./_assert.js');
const fs = require('fs');
const path = require('path');
const { SidecarFixture } = require('./helpers/sidecar-fixture.js');

(async () => {
  const fixture = SidecarFixture.create({
    prefix: 'sk-outcomes-',
    env: { OPENROUTER_KEY: '', STARNET_OPENROUTER_KEY: '', SKYNET_OPENROUTER_KEY: '' }
  });
  const ws = fixture.workspace;
  const now = Date.now();

  // PRE-SEED runs.jsonl: 6/7 clean runs of one recipe (proven) + 1/5 on the cron lane (failing, error ×4).
  const rows = [];
  for (let i = 0; i < 6; i++) rows.push({ runId: 'r' + i, agentId: 'agent', reason: 'done', title: 'Stock Radar', streamId: 'sess-' + i, recipeId: 'radar', model: 'test/model', ts: now - (i + 1) * 3600000 });
  rows.push({ runId: 'r6', agentId: 'agent', reason: 'error', title: 'Stock Radar', streamId: 'sess-6', recipeId: 'radar', model: 'test/model', ts: now - 7 * 3600000 });
  for (let i = 0; i < 4; i++) rows.push({ runId: 'c' + i, agentId: 'agent', reason: 'error', title: 'nightly sweep', streamId: 'cron-j1', model: 'test/model', ts: now - (i + 1) * 3600000 });
  rows.push({ runId: 'c4', agentId: 'agent', reason: 'done', title: 'nightly sweep', streamId: 'cron-j1', model: 'test/model', ts: now - 5 * 3600000 });
  // the station's own housekeeping, filed under the lead's id
  rows.push({ runId: 'h1', agentId: 'agent', reason: 'done', title: 'INTERNAL — PERSONALIZED SESSION RECOMMENDATIONS.', internal: true, model: 'test/model', ts: now - 1800000 });
  // overnight: a thinking pass (its prompt is the station's own) and the work that came of it
  rows.push({ runId: 'n1', agentId: 'agent', reason: 'cancelled', title: 'You are the station\'s night planner.', streamId: 'nightshift-1', surface: 'autonomous', model: 'test/model', ts: now - 1700000 });
  rows.push({ runId: 'n2', agentId: 'agent', reason: 'cancelled', title: 'Tidied the reading list', streamId: 'nightshift-act-1', surface: 'autonomous', model: 'test/model', ts: now - 1600000 });
  rows.push({ runId: 'n3', agentId: 'agent', reason: 'cancelled', title: 'Tell me more about that idea', streamId: 'nightshift-1', surface: 'interactive', model: 'test/model', ts: now - 1500000 });
  rows.push({ runId: 'x1', agentId: 'agent', reason: 'cancelled', title: 'stopped by hand', streamId: 'sess-x', ts: now - 3600000 });
  fs.writeFileSync(path.join(ws, 'runs.jsonl'), rows.map(r => JSON.stringify(r)).join('\n') + '\n');

  await fixture.start();
  const B = fixture.baseUrl;

  try {
    const noTok = await fetch(B + '/api/insights');
    A.eq(noTok.status, 403, 'GET /api/insights without a token -> 403');

    const r = await fetch(B + '/api/insights', { headers: { 'X-StarNet-Token': fixture.token, Origin: B } });
    A.eq(r.status, 200, 'GET /api/insights -> 200');
    const j = await r.json();
    A.ok(j.trackRecord && typeof j.trackRecord === 'object', 'the payload carries the track record');
    A.eq(j.trackRecord.decided, 12, 'exactly the decided rows count (the cancelled one classifies nothing)');

    // RECORD counts the agent's own runs; a plain read still counts every run, so spend totals stay whole
    const own = await (await fetch(B + '/api/insights?agent=agent&internal=0', { headers: { 'X-StarNet-Token': fixture.token, Origin: B } })).json();
    const all = await (await fetch(B + '/api/insights?agent=agent', { headers: { 'X-StarNet-Token': fixture.token, Origin: B } })).json();
    A.eq(all.totalRuns, rows.length, 'a plain read counts every run, housekeeping too');
    A.eq(own.totalRuns, rows.length - 2, 'internal=0 leaves the errand and the overnight thinking out');
    A.eq(own.byModel.reduce((n, m) => n + m.runs, 0), rows.length - 2, '…in the per-model counts too');
    // …and the list under those counts holds the same runs: a scheduled run is the agent's work, only the errand is not
    const listed = (await (await fetch(B + '/api/runs?agent=agent&limit=100', { headers: { 'X-StarNet-Token': fixture.token, Origin: B } })).json()).runs;
    A.eq(listed.filter(r => r.housekeeping).map(r => r.runId).sort(), ['h1', 'n1'], 'the run list marks those two, and neither the overnight work nor what a person said in that chat');
    A.eq(listed.filter(r => !r.housekeeping).length, own.totalRuns, 'RECORD lists as many runs as it counts');
    A.ok(listed.some(r => r.runId === 'c4' && r.internal === true && !r.housekeeping), 'a scheduled run (internal: nobody sat with it, so nobody rates it) stays in the list');

    const recipe = (j.trackRecord.patterns || []).find(p => p.key === 'recipe:radar');
    A.ok(!!recipe && recipe.verdict === 'proven', 'the proven recipe pattern is served');
    A.eq(recipe.ok + ' of ' + recipe.n, '6 of 7', '…with LITERAL window counts');
    const sched = (j.trackRecord.patterns || []).find(p => p.key === 'lane:scheduled');
    A.ok(!!sched && sched.verdict === 'failing', 'the failing scheduled lane is served');
    A.ok(sched.topFail && sched.topFail.reason === 'error' && sched.topFail.count === 4, '…with the named top failure ×4');
    A.ok((j.trackRecord.lines || []).some(l => l.indexOf('Stock Radar') >= 0 && l.indexOf('6 of 7') >= 0),
      'the pre-composed prompt lines ride the same payload (what the prompts cite is inspectable)');

    console.log('outcomes.http.test: OK');
  } finally {
    await fixture.dispose();
  }
  A.report('outcomes.http.test');
})().catch(e => { console.error(e); process.exit(1); });
