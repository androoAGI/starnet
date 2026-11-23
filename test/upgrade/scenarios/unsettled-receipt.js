/* UPGRADE GATE scenario: one old unsettled spend receipt.

   The state: a run that was in flight when the app died (a crash, a power cut, a forced update) leaves its dispatch
   receipt in WORKSPACES/.spend-pending; nothing ever settles it. Weeks pass. The 0.15.4 audit's S1: after the update that
   one receipt, whatever its age, paused EVERY unattended run on a metered key under the default $25/day limit nobody
   chose (a station found in the field held one from seven weeks earlier).

   The receipt here is made the way a station makes one: the release starts a real run, the model never answers, the
   station is killed. Only the passing of time is simulated: the receipt's own timestamp is moved 49 days back. */
'use strict';
const fs = require('fs'), path = require('path');
const { watchedRun, runNow, fireDigest, sleep, API, FAKE_KEY } = require('../rig.js');

const DAY = 86400000;
const sawPlan = (llm, key) => llm.seen.filter(b => new RegExp('PROBE\\[' + key + '\\]').test(JSON.stringify(b.messages || []))).length;

module.exports = {
  id: 'unsettled-receipt',
  title: 'A station holding one old unsettled spend receipt',

  plans() { return { RC_HANG: { hang: true }, RC_REPORT: { calls: [] }, RC_DESK: { calls: [] } }; },

  async seed(st, ctx) {
    const agents = [{ agentId: 'agent', name: 'Overseer', system: 'You are the Overseer.', model: 'test/model', provider: 'openrouter', approvalMode: 'ask' }];
    const push = await st.viaDesk('POST', '/api/roster', { updatedAt: Date.now(), agents });
    if (push.status !== 200) throw new Error('the release did not save the crew: ' + push.status + ' ' + JSON.stringify(push.body).slice(0, 200));
    const job = await st.viaDesk('POST', '/api/cron', { name: 'Morning report', prompt: 'Write the morning report. PROBE[RC_REPORT]', schedule: 'every 6h', agentId: 'agent' });
    if (job.status !== 200 || !job.body.job) throw new Error('the release did not create the routine: ' + job.status + ' ' + JSON.stringify(job.body).slice(0, 200));
    ctx.state.routineId = job.body.job.id;

    // a run in flight when the station dies: the model holds its answer, the process is killed
    const dir = path.join(ctx.sb.ws, '.spend-pending');
    const inFlight = fetch(st.B + '/api/run', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-StarNet-Token': API, Origin: st.B },
      body: JSON.stringify({ key: FAKE_KEY, provider: 'openrouter', model: 'test/model', agentId: 'agent', streamId: 'upgrade-hang-' + Date.now(), isTask: true, placed: [],
        messages: [{ role: 'user', content: 'Start the long job. PROBE[RC_HANG]' }] }) }).then(r => r.text()).catch(() => '');
    const receipts = () => { try { return fs.readdirSync(dir).filter(n => n.endsWith('.json')); } catch (_) { return []; } };
    for (let i = 0; i < 150 && !(ctx.llm.hanging() > 0 && receipts().length > 0); i++) await sleep(100);
    if (!ctx.llm.hanging()) throw new Error('the run never reached its model, so nothing was in flight to interrupt');
    if (!receipts().length) throw new Error('the release wrote no dispatch receipt for the run in flight (.spend-pending is empty)');
    await st.crash();
    await inFlight;
  },

  // seven weeks pass
  afterSeed(ctx) {
    const dir = path.join(ctx.sb.ws, '.spend-pending');
    const files = fs.readdirSync(dir).filter(n => n.endsWith('.json'));
    if (!files.length) throw new Error('the interrupted run\'s receipt did not survive the crash');
    let aged = 0;
    for (const n of files) {
      const f = path.join(dir, n);
      const r = JSON.parse(fs.readFileSync(f, 'utf8'));
      if (r && r.runId && !r.entry && Number.isFinite(Number(r.ts))) { r.ts = Number(r.ts) - 49 * DAY; fs.writeFileSync(f, JSON.stringify(r)); aged++; }
    }
    if (!aged) throw new Error('no receipt in .spend-pending has the dispatch shape {runId, agentId, ts}: ' + files.join(', '));
    ctx.state.receipts = aged;
  },

  async observe(st, ctx) {
    const out = [];
    const fire = await runNow(st, ctx.state.routineId);
    const d = fireDigest(fire.events);
    const said = d.errors.map(e => e.message).concat(typeof fire.raw === 'string' && !fire.events.length ? [fire.raw] : []).join(' | ');
    out.push({ id: 'routine-runs', says: 'its routine still runs (the old receipt does not pause unattended work)',
      ok: sawPlan(ctx.llm, 'RC_REPORT') > 0 && !/spend_history_unavailable|pauses unattended work/.test(JSON.stringify(fire.events) + said),
      detail: 'Run Now ' + fire.status + '; reached its model ' + sawPlan(ctx.llm, 'RC_REPORT') + ' time(s); ' + (said ? 'said: ' + ctx.cut(said, 200) : 'no error') });
    const desk = await watchedRun(st, { agentId: 'agent', key: 'RC_DESK' });
    out.push({ id: 'watched-run-runs', says: 'a run someone is watching still runs', ok: desk.status === 200 && sawPlan(ctx.llm, 'RC_DESK') > 0,
      detail: 'status ' + desk.status + '; reached its model ' + sawPlan(ctx.llm, 'RC_DESK') + ' time(s)' });
    return out;
  }
};
