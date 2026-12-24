/* node test/routine-refused.http.test.js — A ROUTINE FIRE WHOSE ACTIONS WERE NOT ALLOWED IS NO PLAIN GREEN SUCCESS (2026-11-30).

   A community report: scheduled runs showed a green "succeeded" while nothing was published, and the agent itself said the green
   only meant "the agent finished its run, even if the result was skipped or blocked". The mechanism: a tool call a gate refused or
   withheld is only a tool error handed back to the model, so the run goes on, ends 'done', the fire settles ok (cron-driver
   fireOutcome), the ROUTINES row draws "✓ ok", routine.list says lastStatus 'ok' and the HUD toasts "schedule completed".

   The real sidecar, as the desktop app runs it, an ask-first agent and a fake model. Routine ONE's model calls fs_write (nobody is
   there to approve it, so the consent gate refuses it) and then says it is done; routine TWO's model only answers. Run Now on each:
     - fixture: ONE's write came back refused, no file exists, and its record still says lastStatus 'ok' (what every reader of
       lastStatus is owed);
     - the fire's record keeps how many of the lead run's calls were not allowed, and which tools (lastRefused);
     - the ROUTINES row, routine.list and the completion toast say the run finished but an action was not allowed, and name it;
     - TWO (nothing refused) reads exactly as a clean fire always did: no lastRefused on its record, "✓ ok", no look, "schedule completed".

   RED at a41235372 (public v0.15.5): ROUTINE_REFUSED_ROOT=<that tree> runs these same cases against it — the record has no
   lastRefused, the row is "✓ ok" and the toast is "◷ schedule completed" for the refused fire. */
'use strict';
const A = require('./_assert.js');
const fs = require('fs'), os = require('os'), path = require('path');

const ROOT = process.env.ROUTINE_REFUSED_ROOT || path.join(__dirname, '..');
const req = rel => require(path.join(ROOT, rel));
const { station, model, findFile, cleanup, sleep } = req('test/helpers/desk-station.js');
const { seedActiveStation } = req('test/helpers/station.js');
const { sseQuery } = req('test/_httpToken.js');
const { functionSourceIn } = req('test/helpers/source.js');
const RunOutcome = req('frontend/app/runoutcome.js');
const { makeRoutineTools } = req('sidecar/tools/builtin/routines.js');

const marker = (b) => { const u = (b.messages || []).filter(m => m && m.role === 'user').map(m => typeof m.content === 'string' ? m.content : JSON.stringify(m.content)).join('\n'); const m = /MARK=([A-Z0-9_]+)/.exec(u); return m ? m[1] : 'NOMARK'; };
const ndjson = body => String(body == null ? '' : body).split('\n').map(l => { try { return JSON.parse(l); } catch (_) { return null; } }).filter(Boolean);
const plain = html => String(html).replace(/<[^>]+>/g, '');

// the page's event feed (cron.result rides it, never the Run Now response)
async function eventFeed(url) {
  const ac = new AbortController();
  const events = [];
  const res = await fetch(url, { signal: ac.signal });
  A.eq(res.status, 200, 'the page event feed opens');
  (async () => {
    const dec = new TextDecoder(); let buf = '';
    try {
      const reader = res.body.getReader();
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let nl;
        while ((nl = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1);
          if (line.indexOf('data:') === 0) { try { events.push(JSON.parse(line.slice(5).trim())); } catch (_) { /* a partial frame */ } }
        }
      }
    } catch (_) { /* closed */ }
  })();
  return { events, close: () => { try { ac.abort(); } catch (_) { /* closed */ } } };
}

// the ROUTINES card's last-result cell, the real functions sliced by name (test/routine-fire-look.test.js cardOf)
const CARD_SRC = fs.readFileSync(path.join(ROOT, 'frontend/app/windows/routines.js'), 'utf8');
function cardOf(job) {
  const fns = ['failedAs', 'endMark', 'recordOutcome', 'lastResult'].map(n => functionSourceIn(CARD_SRC, n)).filter(Boolean);
  return new Function('esc', 'fmtRel', 'RunOutcome', fns.join('\n') + '\nreturn lastResult;')(v => String(v == null ? '' : v), () => 'just now', RunOutcome)(job);
}
// the HUD's cron.result listener, sliced whole from world.js (test/outcome-family.census.test.js)
const WORLD_SRC = fs.readFileSync(path.join(ROOT, 'frontend/app/world.js'), 'utf8');
function toastOf(payload) {
  const at = WORLD_SRC.indexOf("U.bus.on('cron.result', p => {");
  const src = at < 0 ? '' : WORLD_SRC.slice(at, WORLD_SRC.indexOf('\n    });', at) + '\n    });'.length);
  let on = null; const said = [];
  if (src) new Function('U', 'hudNote', 'RunOutcome', src)({ bus: { on: (n, fn) => { if (n === 'cron.result') on = fn; } } }, (txt, cls) => said.push([txt, cls || '']), RunOutcome);
  if (on) on(payload);
  return said[0] || ['', ''];
}
async function listed(job) {
  const out = await makeRoutineTools({ listJobs: () => [job] }).listTool.run({}, { agentId: 'agent' });
  return (JSON.parse(out.content).jobs || [])[0] || {};
}

(async () => {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'routine-refused-'));
  seedActiveStation(ws);
  const fake = await model('test/model', (b, turns) => (marker(b) === 'ONE' && turns === 0)
    ? { name: 'fs_write', args: { path: 'PUBLISHED_ONE.txt', content: 'the report' } }
    : { text: marker(b) === 'ONE' ? 'Done. The report is published.' : 'Nothing to report today.' });
  const env = { SKYNET_OPENROUTER_BASE: fake.base, STARNET_OPENROUTER_BASE: fake.base, SKYNET_OPENROUTER_KEY: 'sk-or-v1-refused-fake', STARNET_OPENROUTER_KEY: 'sk-or-v1-refused-fake',
    SKYNET_DEFAULT_MODEL: 'test/model' };
  let st = null, feed = null;
  try {
    st = await station(ws, env, 'desktop');
    const mk = name => st.viaDesk('POST', '/api/cron', { name, prompt: 'Publish the report. MARK=' + name.toUpperCase(), schedule: 'every 6h', agentId: 'agent', model: 'test/model', provider: 'openrouter' });
    const r1 = await mk('one'), r2 = await mk('two');
    A.ok(r1.status === 200 && r2.status === 200, 'two routines on the ask-first agent, neither granted anything (' + r1.status + ', ' + r2.status + ')');
    const j1 = r1.body.job, j2 = r2.body.job;
    feed = await eventFeed(st.B + '/api/channels/events?' + sseQuery(st.CLIENT));
    const press = async (job) => {
      const before = feed.events.filter(e => e.name === 'cron.result' && e.payload && e.payload.jobId === job.id).length;
      const run = await st.call(st.CLIENT, 'POST', '/api/cron/run', { id: job.id });
      for (let i = 0; i < 40 && feed.events.filter(e => e.name === 'cron.result' && e.payload && e.payload.jobId === job.id).length <= before; i++) await sleep(250);
      const row = (((await st.call(st.API, 'GET', '/api/cron')).body || {}).jobs || []).find(j => j.id === job.id) || {};
      const result = feed.events.filter(e => e.name === 'cron.result' && e.payload && e.payload.jobId === job.id).map(e => e.payload).pop() || null;
      return { status: run.status, lines: ndjson(run.body), row, result };
    };

    /* ---- ONE: the model's write is refused, and it says it is done ---- */
    const one = await press(j1);
    A.eq(one.status, 200, 'Run Now on ONE');
    const calls = one.lines.filter(e => e.name === 'agent.tool_call').map(e => e.payload || {});
    const results = one.lines.filter(e => e.name === 'agent.tool_result').map(e => e.payload || {});
    A.ok(calls.some(c => c.name === 'fs_write'), 'fixture: the model called fs_write (calls: ' + JSON.stringify(calls.map(c => c.name)) + ')');
    A.ok(results.length === 1 && results[0].ok === false && results[0].isError === true && results[0].summary === 'denied',
      'fixture: and the call came back refused, never run (results: ' + JSON.stringify(results.map(r => [r.ok, r.summary])) + ')');
    A.eq(findFile(ws, 'PUBLISHED_ONE.txt'), null, 'fixture: nothing was written');
    const end = one.lines.filter(e => e.name === 'agent.run.end').map(e => e.payload || {}).pop() || {};
    A.eq(end.reason, 'done', 'fixture: the run still ended done');
    A.eq([one.row.lastStatus, one.row.lastOutcome, one.row.lastError], ['ok', 'succeeded', null], 'the record keeps lastStatus ok: the run itself finished');
    A.ok(one.result && one.result.outcome === 'ok', 'and cron.result still says the fire\'s outcome is ok (got ' + JSON.stringify(one.result) + ')');

    // the fire's record keeps what was not allowed
    A.eq(one.row.lastRefused, { runId: one.row.lastRunId, count: 1, tools: ['fs_write'] }, 'the fire\'s record keeps how many of its calls were not allowed, and which tools');
    // the one verdict every reader shares
    const fl = RunOutcome.fireLook(one.row);
    A.eq(fl.tone, 'problem', 'fireLook: a fire whose action was not allowed is no plain ok (got ' + JSON.stringify(fl) + ')');
    A.ok(/finished/.test(fl.word + ' ' + fl.why) && /1 action was not allowed/.test(fl.why) && /fs_write/.test(fl.why), 'and says the run finished but 1 action was not allowed, naming it (got ' + JSON.stringify(fl) + ')');
    // the ROUTINES row
    const card = plain(cardOf(one.row));
    A.ok(!/✓ ok/.test(card), 'the ROUTINES row is no green "✓ ok" (got ' + card + ')');
    A.ok(/⚠/.test(card) && /1 action was not allowed/.test(card) && /fs_write/.test(card), 'it says, in the row\'s own warn look, that 1 action was not allowed and names it (got ' + card + ')');
    // routine.list
    const l1 = await listed(one.row);
    A.eq(l1.lastStatus, 'ok', 'routine.list keeps lastStatus as stored');
    A.ok(l1.look && l1.look.tone === 'problem' && /1 action was not allowed/.test(l1.look.why) && /fs_write/.test(l1.look.why), 'routine.list carries the verdict beside it (got ' + JSON.stringify(l1.look) + ')');
    // the completion toast
    A.eq([one.result && one.result.refused, one.result && one.result.refusedTools], [1, ['fs_write']], 'cron.result carries the count and the tools beside its outcome');
    const t1 = toastOf(one.result || {});
    A.ok(!/schedule completed/.test(t1[0]), 'the toast is not "schedule completed" (got ' + t1[0] + ')');
    A.ok(/schedule finished/.test(t1[0]) && /1 action was not allowed/.test(t1[0]) && /fs_write/.test(t1[0]) && t1[1] === 'warn', 'it says the schedule finished but 1 action was not allowed, naming it, as a warning (got ' + JSON.stringify(t1) + ')');

    /* ---- TWO: nothing refused — exactly the clean fire it always was ---- */
    const two = await press(j2);
    A.eq(two.lines.filter(e => e.name === 'agent.tool_call').length, 0, 'fixture: TWO\'s model called no tool');
    A.eq([two.row.lastStatus, two.row.lastOutcome], ['ok', 'succeeded'], 'TWO settled ok');
    A.ok(!('lastRefused' in two.row), 'a fire with nothing refused keeps no lastRefused on its record');
    A.eq(RunOutcome.fireLook(two.row).tone, 'ok', 'fireLook: ok');
    A.eq(cardOf(two.row), '<span class="pos">✓ ok</span> <span class="dim">just now</span>', 'the ROUTINES row is the same "✓ ok", byte for byte');
    A.ok(!('look' in (await listed(two.row))), 'routine.list adds no look to it');
    A.ok(two.result && two.result.outcome === 'ok' && !('refused' in two.result) && !('refusedTools' in two.result), 'cron.result carries no refused fields (got ' + JSON.stringify(two.result) + ')');
    A.eq(toastOf(two.result || {}), ['◷ schedule completed', 'good'], 'the toast is the same "schedule completed"');
  } catch (e) {
    A.ok(false, 'threw: ' + (e && e.stack || e) + (st ? '\n' + st.child.out().slice(-2000) : ''));
  } finally {
    if (feed) feed.close();
    if (st) await st.stop();
    await fake.close();
    cleanup(ws);
  }
  A.report('routine-refused.http.test');
})();
