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
const picks = [/  const CONTEXT_ID = [^\n]*\n/, /  const contextTicked = [^\n]*\n/, /  const CONTEXT_FULL = [^\n]*\n/].map(r => form.match(r)[0]).join('');
const code = picks + ['jobsForAgent', 'mintGate', 'cronStringList', 'cronCanonicalWorkdir', 'parseCronScheduleOr400', 'parseCronAgentIdOr400', 'parseCronProviderOr400', 'createCronJobFromSpec']
  .map(n => S.sidecarFunctionSource(n)).join('\n') + '\nvar lastTry = null;\n' + form.slice(from, to + 8);

function station(opt) {
  const fields = {}, clicks = {}, posts = [], notices = [];
  let t = Date.parse('2026-12-24T09:00:00.000Z');
  const Clock = class extends Date { constructor(...a) { a.length ? super(...a) : super(t); } static now() { return t; } };
  const q = s => fields[s] || (fields[s] = { value: '', checked: false, disabled: false, dataset: {}, ticks: [], getClientRects: () => opt.left ? [] : [{}], querySelectorAll() { return this.ticks; }, addEventListener: (ev, fn) => { clicks[s] = fn; } });
  const ctx = vm.createContext({
    cronStore, cron, cronGuard, mintLedger, crypto: { randomUUID: () => crypto.randomUUID() }, console: { warn() {} }, Date: Clock,
    CRON_HOST_TZ: Intl.DateTimeFormat().resolvedOptions().timeZone, mintLedgerFor: () => [], recordMint() {}, cronJobs: [], cronToolsetList: () => null, widgetsDeleting: new Set(), widgetTools: { list: () => [] },
    withCronWrite: async fn => { ctx.cronJobs = fn(ctx.cronJobs); }, routineLineKey: null, agentLabel: x => x, esc: String, sfx() {}, picker: { refresh() {} }, schedulerArmed: true,
    msgEl: { querySelector: () => null, scrollIntoView() {} }, notify: m => notices.push(m), refresh() {}, body: { querySelector: q },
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
  return { ctx, q, fill, press: () => { ctx.msgEl.innerHTML = ''; return clicks['#rt-add'](); }, says: () => String(ctx.msgEl.innerHTML || ''), later: ms => { t += ms; }, posts, notices };
}

(async () => {
  // a saved schedule is said on the form, where the key was pressed (its notice stood over that key, and was gone before it was read)
  for (const left of [false, true]) {
    const st = station({ left }); st.fill({ name: 'Mail' }); await st.press();
    A.eq([st.ctx.msgEl.textContent, st.notices], ['✓ saved · “Mail” is on the SCHEDULES page now', left ? ['schedule "Mail" scheduled for nova'] : []], left ? 'a page that was left gets the notice' : 'the form says what was saved and where it is');
  }
  // the results it reads: what is ticked is sent; a ninth is refused here, the station would drop it without a word
  {
    const st = station({}), tick = n => { st.q('#rt-context').ticks = Array.from({ length: n + 1 }, (_, i) => ({ value: 'up-' + i, checked: i < n })); };
    st.fill({ name: 'Mail' }); tick(9); await st.press();
    A.eq([st.posts.length, st.ctx.msgEl.textContent], [0, 'a schedule can read from at most 8 others.'], 'nine are too many');
    tick(2); await st.press(); A.eq(st.posts[0].contextFrom, ['up-0', 'up-1'], 'the ticked ones are sent');
  }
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
  {
    // a window left open still shows a workflow that another one archived or deleted: its schedule failed when it was due, and a one-time one was used up
    const Edit = require('../sidecar/workflow-edit'), w = require('./helpers/work-window')();
    const key = w.save('Weekly digest', [{ aid: 'orion', text: 'Summarize the notes.' }]), kept = w.st.serialize();
    const st = station({}); let doc = { station: kept }, reads = 0;
    Object.assign(st.ctx, { require: () => Edit, saveStore: { loadState: () => { reads++; return doc ? { status: 'ok', doc } : { status: 'corrupt' }; } } });
    const save = more => st.ctx.createCronJobFromSpec(Object.assign({ name: 'Mondays', prompt: 'Summarize the notes.', schedule: '0 9 * * 1', agentId: 'orion', dockId: w.line(key).steps[0].id, runsLine: true }, more), { commander: true });
    const row = kept.meta.workflows.find(r => r.id === key), mode = row.mode;
    row.mode = 'archived';
    const shut = await save();
    A.eq([shut.status, shut.body.error, st.ctx.cronJobs.length], [409, 'This workflow is archived, so no schedule was saved. Reload StarNet, then bring it back in Work.', 0], 'on an archived workflow no schedule is saved, and it says why');
    kept.meta.workflows = kept.meta.workflows.filter(r => r.id !== key);
    const lost = await save();
    A.eq([lost.status, lost.body.error, st.ctx.cronJobs.length], [409, 'This workflow is not on the station any more, so no schedule was saved. Reload StarNet to see the station as it is.', 0], 'nor on one that was deleted');
    reads = 0; const own = await save({ runsLine: false, dockId: '' });
    A.eq([own.status, st.ctx.cronJobs.length, reads], [200, 1, 0], 'an agent\'s own schedule is not asked');
    row.mode = mode; kept.meta.workflows.push(row);
    A.eq([(await save({ name: 'Mondays 2' })).status, st.ctx.cronJobs.length], [200, 2], 'brought back, it can be scheduled again');
    doc = null; A.eq((await save({ name: 'Mondays 3', schedule: '0 10 * * 1' })).status, 200, 'a floor that cannot be read refuses nothing here: the run itself asks');
    // the page sends what it changed first: a workflow just brought back here is not archived for the station
    const order = [], { saveLineSchedule } = require('../frontend/app/workflowpanel');
    global.CloudSave = { flushForUpdate: async () => { order.push('floor'); return { ok: true }; } };
    const said = await saveLineSchedule(async (url, method) => { order.push(method || 'GET'); return { status: 409, j: { error: 'This workflow is archived.' } }; }, { name: 'x', prompt: 'y', schedule: '0 9 * * 1', agentId: 'orion', dockId: 'd' });
    delete global.CloudSave;
    A.eq([order, said.error], [['floor', 'POST'], 'This workflow is archived.'], 'the floor is saved before the schedule, and the station\'s sentence is the one shown');
    // a save that is refused: the station does not have the workflow yet, and answered that it is not there any more
    const Panel = require('../frontend/app/workflowpanel'), waits = 'The station could not save your latest changes yet, so nothing was scheduled. Try again in a moment.';
    for (const flush of [async () => ({ ok: false }), async () => { throw new Error('down'); }]) {
      let asked = 0; global.CloudSave = { flushForUpdate: flush };
      const no = await saveLineSchedule(async () => { asked++; return { status: 409, j: { error: 'This workflow is not on the station any more, so no schedule was saved.' } }; }, { name: 'x', prompt: 'y', schedule: '0 9 * * 1', agentId: 'orion', dockId: 'd' });
      A.eq([no.error, asked], [waits, 0], 'a save that did not land is said, and nothing is asked of the station');
    }
    // a busy station: a run ends while the save is out, so a newer one waits behind it (a false refusal, 12-24)
    { let n = 0; global.CloudSave = { flushForUpdate: async () => ({ ok: ++n === 2 }) }; const asked = [];
      await saveLineSchedule(async (url, method) => { asked.push(method || 'GET'); return { status: 409, j: { error: 'no' } }; }, { name: 'x', prompt: 'y', schedule: '0 9 * * 1', agentId: 'orion', dockId: 'd' });
      A.eq([n, asked], [2, ['POST']], 'the newer save goes too, then the schedule is asked for');
      let slow = 0; const was = Date.now; let at = 0; Date.now = () => at; global.CloudSave = { flushForUpdate: async () => { slow++; at += 5000; return { ok: false }; } };
      const held = await Panel.floorUnsaved(); Date.now = was; A.eq([slow, held], [1, waits], 'a station that answers slowly is not asked three times'); }
    // the form in SCHEDULES, with RUN BY set to a workflow
    for (const ok of [true, false]) {
      let flushed = 0; const st = station({}); global.CloudSave = { flushForUpdate: async () => { flushed++; if (st.posts.length) flushed = 'late'; return { ok }; } };
      Object.assign(st.ctx, { WorkflowPanel: Panel, routineLineKey: 'l1', startLines: () => [{ key: 'l1', name: 'Digest', agentId: 'orion', dockId: 'd1' }], require: () => ({ closedTo: () => '' }), saveStore: { loadState: () => ({ status: 'corrupt' }) } });
      st.fill({ agent: 'orion' }); await st.press();
      A.eq([flushed, st.posts.length, st.says().includes(waits), st.q('#rt-prompt').value, st.q('#rt-add').disabled], ok ? [1, 1, false, '', false] : [3, 0, true, 'Summarize incoming mail', false], ok ? 'the form saves the station first too' : 'the form says it, posts nothing and keeps what was typed');
      st.ctx.routineLineKey = null; flushed = 0; st.fill({ agent: 'nova', prompt: 'Only one agent' }); await st.press();
      A.eq([flushed, st.posts.at(-1).agentId], [0, 'nova'], 'a schedule of one agent waits for no save');
    }
    delete global.CloudSave;
  }
  A.report('schedule-save-once');
})().catch(e => { console.error(e); process.exit(1); });
