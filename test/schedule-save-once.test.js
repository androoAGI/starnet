/* node test/schedule-save-once.test.js — ONE PRESS IS ONE SCHEDULE, AND ONLY A PRESS (12-24). The real SAVE SCHEDULE handler (windows/routines.js)
   against the real create path (sidecar/index.js createCronJobFromSpec) and stores, no station and no clock of its own:
     - the answer to a save is lost and the person presses again: one schedule, not two that both run;
     - anything changed on the form is another schedule, however alike the words are;
     - the answer comes late, while the next schedule is already being filled in: that draft stays as it was typed. */
'use strict';
const A = require('./_assert.js');
const fs = require('fs'), path = require('path'), vm = require('vm'), crypto = require('crypto');
const S = require('./helpers/source.js');
const cronStore = require('../sidecar/cron-store.js'), cron = require('../sidecar/cron.js'), cronGuard = require('../sidecar/cron-guard.js'), mintLedger = require('../sidecar/mint-ledger.js');

const form = fs.readFileSync(path.join(__dirname, '..', 'frontend/app/windows/routines.js'), 'utf8').replace(/\r\n/g, '\n');
const from = form.indexOf("    body.querySelector('#rt-add').addEventListener('click', async () => {"), to = form.indexOf('\n    });', from);
A.ok(from > 0 && to > from, 'the save handler is where it was');
const code = ['jobsForAgent', 'mintGate', 'cronStringList', 'cronCanonicalWorkdir', 'parseCronScheduleOr400', 'parseCronAgentIdOr400', 'parseCronProviderOr400', 'createCronJobFromSpec']
  .map(n => S.sidecarFunctionSource(n)).join('\n') + '\nvar lastTry = null;\n' + form.slice(from, to + 8);

function station(opt) {
  const fields = {}, clicks = {}, posts = [];
  let t = Date.parse('2026-12-24T09:00:00.000Z');
  const Clock = class extends Date { constructor(...a) { a.length ? super(...a) : super(t); } static now() { return t; } };
  const q = s => fields[s] || (fields[s] = { value: '', checked: false, disabled: false, dataset: {}, addEventListener: (ev, fn) => { clicks[s] = fn; } });
  const ctx = vm.createContext({
    cronStore, cron, cronGuard, mintLedger, crypto: { randomUUID: () => crypto.randomUUID() }, console: { warn() {} }, Date: Clock,
    CRON_HOST_TZ: Intl.DateTimeFormat().resolvedOptions().timeZone, mintLedgerFor: () => [], recordMint() {}, cronJobs: [], cronToolsetList: () => null, widgetsDeleting: new Set(), widgetTools: { list: () => [] },
    withCronWrite: async fn => { ctx.cronJobs = fn(ctx.cronJobs); }, routineLineKey: null, agentLabel: x => x, esc: String, sfx() {}, picker: { refresh() {} }, schedulerArmed: true,
    msgEl: { querySelector: () => null }, notify() {}, refresh() {}, body: { querySelector: q },
    Harness: { api: { why: r => (r.j && r.j.error) || 'x', post: async (url, spec) => {
      posts.push(spec);
      const made = await ctx.createCronJobFromSpec(JSON.parse(JSON.stringify(spec)), { commander: true });
      if (opt.lose && posts.length === 1) throw new Error('the answer was lost');
      if (opt.late) opt.late(q);
      return { ok: made.status === 200, status: made.status, j: JSON.parse(JSON.stringify(made.body)) };
    } } }
  });
  vm.runInContext(code, ctx);
  const fill = o => { for (const [k, v] of Object.entries(Object.assign({ name: '', prompt: 'Summarize incoming mail', sched: '0 8 * * *', agent: 'nova', deliver: 'local' }, o))) q('#rt-' + k).value = v; };
  return { ctx, q, fill, press: () => { ctx.msgEl.innerHTML = ''; return clicks['#rt-add'](); }, says: () => String(ctx.msgEl.innerHTML || ''), later: ms => { t += ms; }, posts };
}

(async () => {
  for (const name of ['', 'Mail']) {
    const st = station({ lose: true });
    st.fill({ name }); await st.press();
    A.ok(/the answer was lost/.test(st.says()), 'the lost answer is said'); A.eq(st.q('#rt-prompt').value, 'Summarize incoming mail', 'and the form keeps what was typed');
    st.later(10 * 60000); await st.press();
    A.eq(st.ctx.cronJobs.length, 1, 'the same press again, ten minutes later, finds the schedule the first one made' + (name ? ' (named)' : ''));
    A.eq([st.q('#rt-prompt').value, st.says()], ['', ''], 'and reads as saved');
  }
  {
    const st = station({ lose: true });
    st.fill({}); await st.press(); st.fill({ sched: '0 16 * * *' }); await st.press();
    A.eq(st.ctx.cronJobs.map(j => j.schedule.expr), ['0 8 * * *', '0 16 * * *'], 'another time after a lost answer is another schedule');
    st.fill({ sched: '0 16 * * *' }); await st.press();
    A.ok(st.ctx.cronJobs.length === 2 && /already exists/.test(st.says()), 'the very same one saved twice within a minute is one, and it is said');
    st.later(5 * 60000); await st.press();
    A.eq(st.ctx.cronJobs.length, 3, 'later the same one again was meant');
  }
  {
    // a person's schedule is never refused for its words
    const st = station({});
    for (const [name, sched] of [['Write the daily sales report for Berlin', '30 8 * * *'], ['Write the daily sales report for Paris', '45 8 * * *'], ['Write the daily sales report for Paris', '0 17 * * *']]) { st.fill({ name, sched }); await st.press(); }
    A.eq([st.ctx.cronJobs.length, st.says()], [3, ''], 'words like another schedule of the same agent, or its very name, at another time: all three are saved');
    A.eq(mintLedger.sweepDuplicates(st.ctx.cronJobs).removed.length, 0, 'and the next start keeps them');
    const agent = await st.ctx.createCronJobFromSpec({ name: 'Write the daily sales report for Rome', prompt: 'x', schedule: '45 8 * * *', agentId: 'nova' });
    A.ok(agent.body.duplicate === true && st.ctx.cronJobs.length === 3, 'an agent that makes near the same at the same time is handed the one it has');
    const other = await st.ctx.createCronJobFromSpec({ name: 'Write the daily sales report for Rome', prompt: 'x', schedule: '45 9 * * *', agentId: 'nova' });
    A.ok(!other.body.duplicate && st.ctx.cronJobs.length === 4, 'at another time it makes its own');
    const id = '11111111-2222-4333-8444-555555555555';
    const out = await st.ctx.createCronJobFromSpec({ name: 'x', prompt: 'do it', schedule: '0 8 * * *', agentId: 'nova', requestId: id });
    A.ok(out.status === 200 && out.body.job.id !== id, 'only the person\'s own door may name a save');
  }
  {
    const st = station({ late: q => { q('#rt-prompt').value = 'Prepare project notes'; q('#rt-sched').value = '0 16 * * *'; q('#rt-prompt').dataset.dirty = '1'; } });
    st.fill({}); await st.press();
    A.eq([st.q('#rt-prompt').value, st.q('#rt-sched').value, st.q('#rt-prompt').dataset.dirty], ['Prepare project notes', '0 16 * * *', '1'], 'the draft begun while the answer was on its way stays');
    A.eq(st.q('#rt-add').disabled, false, 'and can be saved');
    const st2 = station({ late: q => { q('#rt-sched').value = '0 12 * * *'; } });
    st2.fill({}); await st2.press();
    A.eq(st2.q('#rt-prompt').value, 'Summarize incoming mail', 'also when only the time was changed for the next one');
  }
  A.report('schedule-save-once');
})().catch(e => { console.error(e); process.exit(1); });
