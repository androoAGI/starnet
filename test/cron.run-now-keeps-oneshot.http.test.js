/* node test/cron.run-now-keeps-oneshot.http.test.js — RUN NOW IS AN EXTRA RUN, NOT THE SCHEDULED ONE (2026-12-10).

   Pressing RUN NOW on a one-shot still waiting for its time settled like the one-shot's own fire: the routine was switched off
   and its time erased, so the press silently cancelled the scheduled run. The real sidecar, a fake model:
     1. a one-shot two hours out, RUN NOW pressed: the model is really called, and afterwards the routine is still on, still
        scheduled for the same instant, and the page's row says it ran (not "never run");
     2. that survives a restart (the record on disk, not this process's memory);
     3. a routine with a repeat limit loses none of its counted runs to a press. */
'use strict';
const A = require('./_assert.js');
const fs = require('fs'), os = require('os'), path = require('path');
const { station, model, cleanup, sleep } = require('./helpers/desk-station.js');
const { seedActiveStation } = require('./helpers/station.js');

(async () => {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'run-now-oneshot-'));
  seedActiveStation(ws);
  const llm = await model('test/model', () => ({ text: 'pressed by hand' }));
  const env = { SKYNET_OPENROUTER_BASE: llm.base, STARNET_OPENROUTER_BASE: llm.base, SKYNET_OPENROUTER_KEY: 'sk-or-v1-legit', STARNET_OPENROUTER_KEY: 'sk-or-v1-legit', SKYNET_DEFAULT_MODEL: 'test/model' };
  let st = null;
  try {
    st = await station(ws, env, 'desktop');
    const roster = await st.call(st.API, 'POST', '/api/roster', { agents: [{ agentId: 'agent', name: 'Overseer', system: 'You are the Overseer.', model: 'test/model', provider: 'openrouter', approvalMode: 'ask' }] });
    A.eq(roster.status, 200, 'the page pushes its agent');
    const row = async id => ((await st.call(st.API, 'GET', '/api/cron')).body.jobs || []).find(j => j && j.id === id);
    const settled = async id => { for (let i = 0; i < 80; i++) { const j = await row(id); if (j && !j.inFlight && j.lastRunId) return j; await sleep(250); } return row(id); };

    // 1. a one-shot two hours out
    const made = await st.call(st.CLIENT, 'POST', '/api/cron', { name: 'Later today', prompt: 'Say what you see.', schedule: 'in 2h', agentId: 'agent', model: 'test/model', provider: 'openrouter' });
    A.eq(made.status, 200, 'the one-shot is saved');
    const id = made.body.job.id, dueAt = made.body.job.nextRunAt;
    A.ok(made.body.job.schedule.kind === 'once' && dueAt, 'it is a one-shot with a time');
    const before = llm.seen.length;
    const press = await st.call(st.CLIENT, 'POST', '/api/cron/run', { id });
    A.eq(press.status, 200, 'RUN NOW is accepted');
    const after = await settled(id);
    A.ok(llm.seen.length > before, 'the press really ran the model');
    A.eq([after.enabled, after.nextRunAt, after.state], [true, dueAt, 'scheduled'], 'after RUN NOW the one-shot is still on and still scheduled for its own time');
    A.eq(after.lastStatus, 'ok', 'the press settled ok');
    A.ok(after.lastRunAt, 'the page\'s row carries when it ran (never "never run")');

    // 2. …on disk, not only in this process
    await st.stop(); st = null;
    st = await station(ws, env, 'desktop');
    const back = await row(id);
    A.eq([back.enabled, back.nextRunAt, back.state], [true, dueAt, 'scheduled'], 'and it is still armed for that time after a restart');
    A.ok(back.lastRunAt, 'the restart keeps when it was pressed');

    // 3. a repeat limit counts scheduled fires only
    const rep = await st.call(st.CLIENT, 'POST', '/api/cron', { name: 'Three times', prompt: 'Say what you see.', schedule: 'every 6h', repeat: { times: 3 }, agentId: 'agent', model: 'test/model', provider: 'openrouter' });
    A.eq(rep.status, 200, 'a routine with a repeat limit is saved');
    if (rep.body.job.repeat && rep.body.job.repeat.times === 3) {
      await st.call(st.CLIENT, 'POST', '/api/cron/run', { id: rep.body.job.id });
      const r = await settled(rep.body.job.id);
      A.eq([(r.repeat && r.repeat.completed) || 0, r.enabled], [0, true], 'RUN NOW counts nothing toward the repeat limit');
    } else {
      console.log('  (note) POST /api/cron did not take repeat.times on create here; the repeat rule is proven on the real store in test/cron.oneshot.test.js');
    }
  } catch (e) {
    A.ok(false, 'threw: ' + (e && e.stack || e) + (st ? '\n' + st.child.out().slice(-2000) : ''));
  } finally {
    if (st) await st.stop();
    await llm.close();
    cleanup(ws);
  }
  A.report('cron.run-now-keeps-oneshot.http.test');
})();
