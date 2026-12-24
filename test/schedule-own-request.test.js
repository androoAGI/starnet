'use strict';
/* node test/schedule-own-request.test.js: a schedule's own request is never hidden (0.17 release hold, items 4a and 4b).

   A schedule that starts a workflow can carry a request of its own, sent along with step 1. The review said "Custom requests stay as
   written" and showed none of it, SCHEDULES had no field for it, and after step 1 changed the next run still sent the old words. Now the
   review shows it beside step 1, a changed step 1 is saved only with a choice, and the station refuses a save that brings none, whatever
   sent it. A schedule made before its automatic name was recorded also keeps going by its workflow's name.
   The real Work window, the real review and the real station handler; what is checked is the schedule the next run reads. */
const A = require('./_assert.js');
const workWindow = require('./helpers/work-window');
const Edit = require('../sidecar/workflow-edit');
const Store = require('../sidecar/cron-store');
const { makeRoutineTools } = require('../sidecar/tools/builtin/routines.js');
const OWN = 'Include sales for New York.', FIRST = 'Summarize the notes.', NEXT = 'Summarize only the Boston notes.';

async function open(over = {}, more = [], globals) {
  const w = workWindow({ scripts: ['workflowedit'], globals });
  w.pickedRoom = null;
  const key = w.save('Weekly digest', [{ aid: 'orion', text: FIRST }, { aid: 'luna', text: 'Polish the summary.' }, ...more]);
  const job = { id: 'job1', name: 'Monday sales', agentId: 'orion', dockId: w.line(key).steps[0].id, runsLine: true, prompt: OWN,
    schedule: { kind: 'cron', expr: '0 9 * * 1' }, nextRunAt: new Date(Date.now() + 864e5).toISOString(), enabled: true, state: 'scheduled' };
  const s = { jobs: [].concat(over).map((o, i) => ({ ...job, id: 'job' + (i + 1), ...o })) };
  const cron = { now: Date.now, running: () => false, jobs: () => s.jobs, read: () => ({ status: 'ok', doc: { station: w.st.serialize() } }),
    scan: t => ({ ok: !/unsafe/.test(t) }), degraded: () => false, hasAgent: () => true, parseAgent: v => v, leases: new Map(), withCronWrite: async f => { s.jobs = f(s.jobs); } };
  s.send = req => new Promise((done, no) => Edit.handle(req, { ...cron, json: (status, j) => done({ __status: status, ...j }) }).catch(no));
  w.reply = (url, body) => body?.workflowEdit ? s.send(body.workflowEdit) : null;
  s.ready = i => { try { Edit.assertReady(s.jobs[i || 0], cron.read, Date.now()); return ''; } catch (e) { return e.message; } };
  // the list as GET /api/cron gives it
  s.plan = () => w.env.Pipeline.compileRoutingPlan(w.st.projectGeometry());
  s.listed = (plan = s.plan()) => s.jobs.map(j => Edit.stepsChanged?.(() => plan)(j) ? { ...j, stepsChanged: true } : j);
  s.step1 = () => w.line(key).steps[0].brief;
  s.edit = async (text, i = 0) => { w.win.openHome(); await w.settle(); await w.press('[data-route="' + key + '"]'); if (i) await w.press('[data-pos="' + i + '"]'); await w.type('#ws-purpose', text); await w.press('Save changes'); };
  s.asked = () => w.$('[role="alert"]')?.textContent || '';
  // the station's own write, as sidecar/index.js has it: every write ties the schedules to their steps
  s.station = () => { cron.tie = jobs => Edit.bind(jobs, cron.read, () => s.plan()); cron.withCronWrite = async f => { s.jobs = cron.tie(f(s.jobs)); }; return s; };
  s.put = f => { const row = w.line(key).route.row, r = w.ctx.WorkRoutes.change(w.st, w.env, { ...row, routeVersion: JSON.stringify(row), tasks: f(row.tasks) }, 'saved', key); if (!r.ok) throw Error(r.msg); };
  // the review of the steps as they are on the floor, as the page asks the station for it: what refused it
  s.approve = async () => { const spec = { id: key, tasks: w.line(key).route.row.tasks }, seen = await s.send({ ...spec, op: 'review' }), held = seen.error ? seen : await s.send({ ...spec, op: 'hold', stamp: seen.stamp }); return held.error || (await s.send({ op: 'finish', ticket: held.ticket })).error || ''; };
  s.floor = (text, aid = 'orion') => s.put(([first, ...rest]) => [{ ...first, text, aid }, ...rest]);
  return Object.assign(s, { w, key, cron });
}

(async () => {
  // ---- the review shows it, and nothing is saved until it is chosen ----
  {
    const s = await open(), { w } = s;
    await s.edit(NEXT);
    const li = w.$('.ws-scheduled-steps').querySelectorAll('li')[0];
    A.ok(li && li.textContent.includes(NEXT) && li.querySelector('textarea')?.value === OWN, 'the request stands beside step 1, in a field: ' + w.text().slice(-300));
    await w.press('Apply changes');
    A.eq([s.step1(), s.jobs[0].prompt, s.jobs[0].enabled], [FIRST, OWN, true], 'nothing was saved without a choice');
    A.ok(/Choose what runs ask for/.test(s.asked()) && w.doc.activeElement?.id === 'ws-request-0', 'it says what is missing, and where: ' + s.asked());
    await w.press('Keep this request');
    await w.press('Apply changes');
    A.eq([s.step1(), s.jobs[0].prompt, s.jobs[0].enabled, s.ready()], [NEXT, OWN, true, ''], 'kept on purpose: exactly as it was, and the next run starts');
  }
  {
    const s = await open(), { w } = s;
    await s.edit(NEXT);
    await w.press('Use step 1 only');
    A.ok(!w.$('#ws-request-0') && /asks for step 1 only/.test(w.text()), 'the choice reads back');
    await w.press('Apply changes');
    A.eq([s.step1(), s.jobs[0].prompt, s.ready()], [NEXT, NEXT, ''], 'back to step 1: the next run asks for step 1\'s words');
    await s.edit('Three bullets.');
    A.ok(!w.$('#ws-request-0'), 'and it follows step 1 again');
    await w.press('Apply changes');
    A.eq(s.jobs[0].prompt, 'Three bullets.', 'as any other schedule');
  }
  // rewritten there: the words outlive a repaint, a changed mind and Back
  {
    const s = await open(), { w } = s;
    await s.edit(NEXT);
    await w.type('#ws-request-0', 'Include sales for Boston <b>.');
    const before = w.$('#ws-request-0');
    w.win.refresh(); for (let i = 0; i < 40 && w.$('#ws-request-0') === before; i++) await new Promise(r => setTimeout(r, 25));
    A.ok(w.$('#ws-request-0') !== before, 'fixture: the page was drawn again');
    A.eq(w.$('#ws-request-0').value, 'Include sales for Boston <b>.', 'a repaint keeps the typed words');
    await w.press('Use step 1 only'); await w.press('Keep this request');
    A.eq(w.$('#ws-request-0').value, 'Include sales for Boston <b>.', 'so does a changed mind');
    await w.press('‹ Back');
    A.eq([s.step1(), s.jobs[0].prompt], [FIRST, OWN], 'Back saves nothing');
    await w.press('Save changes');
    A.eq(w.$('#ws-request-0').value, 'Include sales for Boston <b>.', 'and Back keeps them for the next look');
    await w.type('#ws-request-0', '   ');
    await w.press('Apply changes');
    A.ok(/Write the request/.test(s.asked()) && s.step1() === FIRST, 'an empty request is not a choice');
    await w.type('#ws-request-0', 'Include sales for Boston.');
    await w.press('Apply changes');
    A.eq([s.step1(), s.jobs[0].prompt, s.ready()], [NEXT, 'Include sales for Boston.', ''], 'typing it is the choice: the next run asks for the new words');
  }
  // typed, and Back pressed at once: nothing drew the page in between (Codex follow-up, 12-23: the words were gone)
  {
    const s = await open(), { w } = s;
    await s.edit(NEXT);
    await w.type('#ws-request-0', 'Include sales for Boston.');
    await w.press('‹ Back'); await w.press('Save changes');
    A.eq(w.$('#ws-request-0').value, 'Include sales for Boston.', 'Back at once keeps the typed request');
    await w.press('Apply changes');
    A.eq([s.step1(), s.jobs[0].prompt], [NEXT, 'Include sales for Boston.'], 'and it is what the next run asks for');
  }
  // a browser's text box turns a Windows line break into its own. That is nobody's edit, so it is no choice either
  for (const brk of ['\r\n', '\r']) {
    const own = OWN + brk + 'Only New York.', s = await open({ prompt: own }), { w } = s;
    await s.edit(NEXT);
    const box = w.$('#ws-request-0'); box.value = box.value.replace(/\r\n?/g, '\n');
    await w.press('Apply changes');
    A.eq([s.step1(), s.jobs[0].prompt], [FIRST, own], 'nothing was saved: only the line breaks differ');
    A.ok(/Choose what runs ask for/.test(s.asked()), 'the choice is asked for: ' + s.asked());
    const again = w.$('#ws-request-0'); again.value = again.value.replace(/\r\n?/g, '\n');
    await w.press('Keep this request'); await w.press('Apply changes');
    A.eq([s.step1(), s.jobs[0].prompt], [NEXT, own], 'kept is kept to the letter, line breaks too');
  }
  // the typed request is part of the unsaved draft: it is there after StarNet was closed and opened again, and gone once saved
  {
    const store = new Map(), localStorage = { getItem: k => store.has(k) ? store.get(k) : null, setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) };
    const Kept = new Function('localStorage', 'Workstreams', 'module', require('node:fs').readFileSync(require('node:path').join(__dirname, '../frontend/app/stripmodel.js'), 'utf8') + ';return StripModel;');
    const all = () => ({ StripModel: Kept(localStorage, require('../frontend/app/workstreams.js')) }), rest = () => new Promise(r => setTimeout(r, 600));
    let s = await open({}, [], all());
    await s.edit(NEXT); await s.w.type('#ws-request-0', 'Include sales for Boston.'); await rest();
    s = await open({}, [], all()); const { w } = s;
    w.win.openHome(); await w.settle(); await w.press(w.$('[data-resume]') ? '[data-resume]' : '[data-route="' + s.key + '"]');
    await w.press('Save changes');
    A.eq(w.$('#ws-request-0')?.value, 'Include sales for Boston.', 'the typed request survives a restart');
    await w.press('Apply changes'); await rest();
    A.ok(/typed earlier and is not saved yet/.test(s.asked()) && s.jobs[0].prompt === OWN, 'words from before the restart are chosen, never saved along: ' + s.asked());
    await w.press('Keep the typed text'); await w.press('Apply changes'); await rest();
    A.eq(s.jobs[0].prompt, 'Include sales for Boston.', 'saved');
    A.ok(![...store.values()].some(v => /Boston/.test(v)), 'and nothing of it is left behind');
  }
  // another step changes: the request is shown and stays, with nothing to choose
  {
    const s = await open(), { w } = s;
    await s.edit('Check the names.', 1);
    A.eq(w.$('#ws-request-0')?.value, OWN, 'shown');
    await w.press('Apply changes');
    A.eq([s.jobs[0].prompt, s.step1(), s.ready()], [OWN, FIRST, ''], 'kept');
  }
  // two schedules, one with a request of its own: each is told apart by its name
  {
    const s = await open([{ name: 'Daily', prompt: FIRST }, { name: 'New York' }]), { w } = s;
    await s.edit(NEXT);
    A.ok(/“New York” also sends its own request:/.test(w.text()) && !/“Daily”/.test(w.text()), 'named: ' + w.text().slice(-260));
    await w.press('Keep this request'); await w.press('Apply changes');
    A.eq(s.jobs.map(j => j.prompt), [NEXT, OWN], 'one follows, one was kept');
  }

  /* ---- steps that changed without a review (Undo in Build Mode, an older copy of the station put back): the schedule waits, says "Reopen it
     in Work and review the steps", and Work had nothing to review: its save key shows for typed changes only ---- */
  for (const [what, from, change, first] of [
    ['its words', [{ aid: 'orion', text: FIRST }], [{ aid: 'orion', text: NEXT }], 0],
    ['its agent', [{ aid: 'orion', text: FIRST }], [{ aid: 'luna', text: FIRST }], 0],
    ['a first step that was added', [{ aid: 'orion', text: FIRST }], 'add', 0],
    ['a first step that was removed', [{ aid: 'luna', text: 'Collect.' }, { aid: 'orion', text: FIRST }], 'drop', 0]
  ]) {
    const s = await open({ prompt: FIRST, unattendedGrants: ['studio'] }), { w, key } = s;
    const write = tasks => { const row = w.line(key).route.row; const r = w.ctx.WorkRoutes.change(w.st, w.env, { ...row, routeVersion: JSON.stringify(row), tasks }, 'saved', key); if (!r.ok) throw Error(r.msg); };
    write(from.concat({ aid: 'sage', text: 'Polish the summary.' }));
    const was = w.line(key).route.row.tasks, now = change === 'add' ? [{ aid: 'luna', text: 'Collect.' }, ...was] : change === 'drop' ? was.slice(1) : [{ ...was[0], ...change[0] }, was[1]];
    Object.assign(s.jobs[0], { agentId: was[0].aid, dockId: was[0].id, prompt: was[0].text });
    // approved in the review
    const spec = { id: key, tasks: now }, seen = await s.send({ ...spec, op: 'review' }), held = await s.send({ ...spec, op: 'hold', stamp: seen.stamp });
    write(now); A.eq((await s.send({ op: 'finish', ticket: held.ticket })).ok, true, what + ': approved');
    A.eq(s.ready(), '', what + ': and it runs');
    const approved = JSON.stringify(s.jobs[0]);
    A.ok(w.st.undo().ok, 'Undo in Build Mode');
    A.ok(/Reopen it in Work and review the steps/.test(s.ready()), what + ': the schedule waits and says where to go: ' + s.ready());
    A.ok(w.st.redo().ok && s.ready() === '' && JSON.stringify(s.jobs[0]) === approved, what + ': Redo brings back the approved steps, and it runs with nothing to review');
    A.ok(w.st.undo().ok);
    w.ctx.World.startFacts = () => ({ cron: { enabled: true, jobs: s.listed() } });
    w.win.openHome(); await w.settle(); await w.press('[data-route="' + key + '"]');
    A.ok(/steps changed/i.test(w.$('footer')?.textContent || ''), what + ': Work says why it waits: ' + w.$('footer')?.textContent);
    await w.press('[data-strip="save"]');
    A.ok(/Apply to future runs\?/.test(w.text()) && was.every(t => w.text().includes(t.text)), what + ': Work shows the review it was sent for, with the steps as they are: ' + w.text().slice(-300));
    A.ok(!w.$('#ws-request-0'), what + ': the words the undone step left in the schedule are no request somebody wrote');
    await w.press('Apply changes');
    A.eq([s.ready(), s.jobs[0].enabled, s.jobs[0].agentId, s.jobs[0].dockId, s.jobs[0].prompt, s.jobs[0].unattendedGrants.length], ['', true, was[0].aid, was[0].id, was[0].text, 0], what + ': approved, the next run starts at step 1 with its words, and extra access is asked for again');
    A.eq(w.line(key).route.row.tasks, was, what + ': the workflow itself is as Undo left it');
    w.win.openHome(); await w.settle(); await w.press('[data-route="' + key + '"]');
    A.ok(!w.$('[data-strip="save"]') && !/steps changed/i.test(w.$('footer')?.textContent || ''), what + ': and Work asks no more');
  }
  /* the same with Work left open on that workflow. The page reads the schedules about once a minute, and the station knows the floor only
     once it has been sent: the page went on showing the undone words, without the review, for as long as it stood open (live, 12-23) */
  {
    const s = await open({ prompt: FIRST }), { w, key } = s;
    const foot = () => w.$('footer')?.textContent || '';
    let sent = s.plan(), facts = null, reads = 0;
    Object.assign(w.ctx.World, { startFacts: () => facts, syncPlan: async () => { sent = s.plan(); return { errors: [] }; }, pollFeed: async () => { reads++; facts = { cron: { enabled: true, jobs: s.listed(sent) }, chans: {}, lt: { triggers: [] } }; } });
    await s.edit(NEXT); await w.press('Apply changes'); await w.settle();
    A.eq([s.ready(), w.$('#ws-purpose')?.value, !!w.$('[data-strip="save"]')], ['', NEXT, false], 'approved, and the page stands open with nothing to do');
    A.ok(w.st.undo().ok); await w.settle(); await w.settle();
    A.eq([w.$('#ws-purpose')?.value, w.$('[data-strip="save"]')?.textContent], [FIRST, 'Review steps'], 'Undo in Build Mode: the open page shows the steps as they are now and offers the review');
    A.ok(/steps changed/i.test(foot()), 'and says why: ' + foot());
    A.ok(w.st.redo().ok); await w.settle(); await w.settle();
    A.eq([s.ready(), w.$('#ws-purpose')?.value, !!w.$('[data-strip="save"]')], ['', NEXT, false], 'Redo: what was approved is back, and the page asks for nothing');
    const n = reads; for (let i = 0; i < 5; i++) { w.win.refresh(); await w.settle(); }
    A.eq(reads, n, 'an unchanged floor is not asked about again');
    A.ok(w.st.undo().ok); await w.settle(); await w.settle();
    await w.press('[data-strip="save"]');
    A.ok(/Apply to future runs\?/.test(w.text()) && w.text().includes(FIRST) && !w.$('#ws-request-0') && !w.text().includes(NEXT), 'the review is of the steps as they are: ' + w.text().slice(-300));
    await w.press('Apply changes'); await w.settle();
    A.eq([s.ready(), s.step1(), s.jobs[0].prompt], ['', FIRST, FIRST], 'approved: the schedule runs what the floor has');
    // words being typed stay, whatever the floor does
    await s.edit(NEXT); await w.press('Apply changes'); await w.settle(); await w.type('#ws-purpose', 'Half a sent');
    A.ok(w.st.undo().ok); await w.settle(); await w.settle();
    A.eq(w.$('#ws-purpose')?.value, 'Half a sent', 'words being typed are never replaced');
  }

  /* ---- every schedule is tied to the steps it was made for (second review): sidecar/index.js runs bind at every write of the schedules, and
     once at a start that finds one an older build made. schedule-binding.http.test.js proves both on a real station. ---- */
  {
    const tie = (s, plan = s.plan(), read) => { const was = JSON.stringify(s.jobs); s.jobs = Edit.bind(s.jobs, read || (() => ({ status: 'ok', doc: { station: s.w.st.serialize() } })), () => { if (plan === 'held') throw Error('held'); return plan; }); return JSON.stringify(s.jobs) !== was; };
    const floor = (s, text, aid = 'orion') => { const row = s.w.line(s.key).route.row, r = s.w.ctx.WorkRoutes.change(s.w.st, s.w.env, { ...row, routeVersion: JSON.stringify(row), tasks: [{ ...row.tasks[0], text, aid }, row.tasks[1]] }, 'saved', s.key); if (!r.ok) throw Error(r.msg); };
    const s = await open([{ prompt: FIRST }, { name: 'New York' }]);
    A.ok(tie(s) && !tie(s), 'tied once, and a later write changes nothing');
    A.eq([s.jobs.map(j => j.prompt), s.jobs.map(Edit.stepWords), s.ready(0), s.ready(1)], [[FIRST, OWN], ['step', ''], '', ''], 'what they send is as it was, and both run');
    floor(s, NEXT);
    A.ok(/review the steps/.test(s.ready(0)) && /review the steps/.test(s.ready(1)) && s.listed().every(j => j.stepsChanged), 'step 1 changed on the floor: both wait for the person');
    // the save and the plan disagree while an edit is on its way: tying it to either could be wrong
    const mid = await open({ prompt: FIRST }), before = mid.plan(); floor(mid, NEXT);
    A.ok(!tie(mid, before) && !tie(mid, 'held') && !tie(mid, undefined, () => { throw Error('EBUSY'); }), 'left alone while the two differ, on a held floor and when the save cannot be read');
    A.ok(tie(mid) && mid.jobs[0].prompt === FIRST && mid.ready() === '', 'and tied at the next write, to the steps it runs, with the words it had');
    // from the start on the station looks again by itself: nothing else may write the schedules before the floor changes once more
    const late = await open({ prompt: FIRST }); let held = true, writes = 0;
    Edit.keepTied({ jobs: () => late.jobs, every: 5, write: async f => { writes++; late.jobs = f(late.jobs); tie(late); },
      tie: jobs => { const t = { ...late, jobs }; tie(t, held ? 'held' : undefined); return t.jobs; } });
    await new Promise(r => setTimeout(r, 40)); A.eq([writes, !!late.jobs[0].workflowBinding], [0, false], 'a floor that cannot be read at the start: nothing is written');
    held = false; await new Promise(r => setTimeout(r, 60)); A.eq([writes, late.jobs[0].prompt, !!late.jobs[0].workflowBinding], [1, FIRST, true], 'and it is tied once as soon as it can be');
    for (const [over, why] of [[{ agentId: 'luna' }, 'another agent'], [{ runsLine: false }, 'an ordinary schedule'], [{ state: 'completed', enabled: false }, 'one that is over'], [{ dockId: 'p12' }, 'a line drawn in Build Mode']]) {
      const o = await open({ prompt: FIRST, ...over }); A.ok(!tie(o) && !Edit.stepWords(o.jobs[0]), why + ': not touched');
    }
    // a request put back to step 1's words in EDIT TASK follows step 1 again
    const back = await open(); tie(back); A.eq(Edit.stepWords(back.jobs[0]), '', 'a request somebody wrote');
    back.jobs = Store.updateJob(back.jobs, 'job1', { prompt: FIRST }, { now: Date.now() }); A.ok(tie(back) && Edit.stepWords(back.jobs[0]) === 'step', 'put back to step 1: its words are step 1\'s again');
    back.jobs = Store.updateJob(back.jobs, 'job1', { prompt: 'Only Boston.' }, { now: Date.now() }); A.eq(Edit.stepWords(back.jobs[0]), '', 'and a new one is its own again');
    // an older one with only its automatic name: the review quotes its words, asks, and does not say that somebody wrote them
    const e = await open({ prompt: 'Summarize everything.', name: 'Summarize everything.', meta: { autoName: 'Summarize everything.' } }); tie(e);
    A.eq(Edit.stepWords(e.jobs[0]), 'earlier'); await e.edit(NEXT);
    A.ok(e.w.$('#ws-request-0')?.value === 'Summarize everything.' && /Your schedule also asks for:/.test(e.w.text()) && !/its own request/.test(e.w.text()), 'the review: ' + e.w.text().slice(-260));
    await e.w.press('Apply changes'); A.ok(/Choose what runs ask for/.test(e.asked()) && e.jobs[0].prompt === 'Summarize everything.', 'only a choice changes them');
  }

  /* ---- the station's write adds to the rows the review has just frozen (0.17 hold, A8): one that a build before the words' mark reviewed, or
     one made while its floor was being saved. The save was refused with "Could not confirm the schedule" and the schedule stayed off. ---- */
  for (const [tieFirst, why] of [[true, 'tied, its words not marked'], [false, 'not tied yet']]) {
    const s = (await open({ prompt: FIRST })).station();
    if (tieFirst) s.jobs = s.cron.tie(s.jobs).map(({ workflowWords, ...j }) => j);
    await s.edit(NEXT); await s.w.press('Apply changes');
    A.eq([s.step1(), s.jobs[0].prompt, s.jobs[0].enabled, s.jobs[0].state, s.ready()], [NEXT, NEXT, true, 'scheduled', ''], why + ': saved, on, and it runs');
    A.eq(s.asked(), '', why + ': nothing refused');
    // a save given up after the hold: the schedule is put back as it was, and stays on
    const c = (await open({ prompt: FIRST })).station(), spec = { id: c.key, tasks: [{ aid: 'orion', text: NEXT }, { aid: 'luna', text: 'Polish the summary.' }] };
    if (tieFirst) c.jobs = c.cron.tie(c.jobs).map(({ workflowWords, ...j }) => j);
    const seen = await c.send({ ...spec, op: 'review' }), held = await c.send({ ...spec, op: 'hold', stamp: seen.stamp }), back = await c.send({ op: 'finish', ticket: held.ticket, cancel: true });
    A.eq([held.__status, back.__status, c.jobs[0].prompt, c.jobs[0].enabled, c.ready()], [200, 200, FIRST, true, ''], why + ': cancelled, it is on again: ' + JSON.stringify([held.error, back.error]));
  }

  /* ---- a ONE-TIME schedule whose steps changed still owes its run (0.17 hold, A1): the review is what starts it, also after its time, and says so ---- */
  {
    const at = ms => new Date(Date.now() + ms).toISOString();
    const once = async over => { const runAt = at(over); const s = (await open({ prompt: FIRST, schedule: { kind: 'once', runAt }, nextRunAt: runAt })).station(); s.jobs = s.cron.tie(s.jobs); s.floor(NEXT); return s; };
    const review = async s => { s.w.ctx.World.startFacts = () => ({ cron: { enabled: true, jobs: s.listed() } }); s.w.win.openHome(); await s.w.settle(); await s.w.press('[data-route="' + s.key + '"]'); await s.w.press('Review steps'); return s.w.text(); };
    const late = await once(-60000);
    A.ok(/review the steps/.test(late.ready()), 'fixture: it waits');
    // the tick notes the hold while the review is open
    const text = await review(late); late.jobs = Store.markHeld(late.jobs, 'job1', { binding: 'workflow-review', say: 'x' }, { now: Date.now() });
    A.ok(/Its time passed while it waited: it runs as soon as you apply this\./.test(text) && !/Scheduled for/.test(text), 'the review says that it starts it: ' + text.slice(-260));
    await late.w.press('Apply changes');
    A.eq([late.asked(), late.jobs[0].enabled, late.jobs[0].state, Date.parse(late.jobs[0].nextRunAt) <= Date.now(), late.ready(), late.jobs[0].lastHold], ['', true, 'scheduled', true, '', undefined], 'reviewed: on, due now, ready, and its hold is over');
    late.cron.off = () => true; late.floor(FIRST);
    A.ok(/it runs once scheduling is on again\./.test(await review(late)), 'and nothing is promised while scheduling is off');
    late.cron.off = null; late.cron.spend = j => (j.agentId ? { kind: 'charge' } : null);
    A.ok(/it runs once the spending check in SETTINGS › USAGE allows it./.test(await review(late)), 'nor while the spending check would refuse it');
    const early = await once(3600000), due = early.jobs[0].nextRunAt, soon = await review(early);
    A.ok(/Scheduled for/.test(soon) && !/as soon as you apply/.test(soon), 'before its time: it keeps it: ' + soon.slice(-200));
    await early.w.press('Apply changes');
    A.eq([early.jobs[0].enabled, early.jobs[0].nextRunAt, early.ready()], [true, due, ''], 'and it runs at that time');
    // between two tries when its steps changed: nothing left to wait for, so the review is not refused for it
    const retry = await once(-60000); retry.jobs = [{ ...retry.jobs[0], retryCount: 1, retryAnchorAt: retry.jobs[0].nextRunAt }];
    await review(retry); await retry.w.press('Apply changes'); A.eq([retry.asked(), retry.jobs[0].enabled, retry.ready()], ['', true, ''], 'one between two tries can be reviewed too');
    // a run that died with the station left its claim: it refuses while that run may still be alive (cron.js claimLive), and no longer
    const Cron = require('../sidecar/cron.js'), MIN = 60000, claimed = async over => { const c = await once(-60000); c.cron.claimLive = j => Cron.claimLive(j, Date.now(), { maxRunMs: 8 * MIN, heartbeatStaleMs: 8 * MIN }); c.jobs = [{ ...c.jobs[0], ...over }]; return [await c.approve(), c.ready()]; };
    const WAIT = 'Wait for the current scheduled run or retry to finish.';
    for (const [over, why] of [[{ fireClaim: Date.now() - MIN }, 'a new claim'], [{ fireClaim: Date.now() - 60 * MIN, heartbeatAt: Date.now() - MIN }, 'an old one that still beats']]) { const [asked, ready] = await claimed(over); A.ok(asked.includes(WAIT) && ready, why + ': refused: ' + asked); }
    for (const [over, why] of [[{ fireClaim: Date.now() - 9 * MIN, heartbeatAt: Date.now() - 9 * MIN }, 'a dead one'], [{ fireClaim: Date.now() - 9 * MIN, enabled: false, state: 'paused' }, 'a dead one on a paused schedule, which no tick looks at']]) A.eq(await claimed(over), ['', ''], why + ': reviewed');
    /* an outside agent had the work when the station died (0.17 reread): the next tick closes that run and never does it again, but a review
       pressed after the claim ran out and before that tick (scheduling off, the E-STOP) started the work a second time. It closes it first now. */
    const outside = async over => { const c = await once(-60 * MIN), jobs = c.jobs, limits = { maxRunMs: 8 * MIN, heartbeatStaleMs: 8 * MIN }; c.cron.claimLive = j => Cron.claimLive(j, Date.now(), limits); c.jobs = [{ ...jobs[0], claimOutside: 'fire-1', ...over }];
      const driver = require('../sidecar/cron-driver.js').makeCronDriver({ getJobs: () => c.jobs, setJobs: j => { c.jobs = j; return true; }, runOnce: async () => { c.runs = 1; return { text: '' }; }, emit() {}, newId: () => 'r9', newAbort: () => new AbortController(), now: Date.now, getKey: () => 'k', defaultModel: 'm', persona: 'P', closedNote: () => 'it had written a file', ...limits });
      c.cron.cut = j => driver.closeCut(j, Date.now()); const asked = await c.approve(), j = c.jobs[0]; driver.applyTick(Date.now()); return [asked, j.enabled, j.state, j.lastError, c.runs]; };
    const dead = { fireClaim: Date.now() - 9 * MIN, heartbeatAt: Date.now() - 9 * MIN };
    A.eq(await outside(dead), ['', false, 'error', 'it had written a file', undefined], 'closed as interrupted with what it had done, and not started again');
    A.eq((await outside({ fireClaim: Date.now() - MIN }))[0], WAIT, 'that agent may still be at it: refused');
    A.eq((await outside({ ...dead, nextRunAt: at(-MIN) })).slice(0, 3), ['', true, 'scheduled'], 'given a new time since: a new word to run it, as the tick has it');
    // a review given up leaves it waiting, not switched off
    const kept = await once(-60000), spec = { id: kept.key, tasks: [{ aid: 'orion', text: NEXT }, { aid: 'luna', text: 'Polish the summary.' }] }, seen = await kept.send({ ...spec, op: 'review' });
    const held = await kept.send({ ...spec, op: 'hold', stamp: seen.stamp }); await kept.send({ op: 'finish', ticket: held.ticket, cancel: true });
    A.ok(kept.jobs[0].enabled && /review the steps/.test(kept.ready()), 'cancelled: it waits as before');
    /* it waits for something else than a review (0.17 reread): the agent of step 2 was deleted, and past its time the way out it names, another
       agent for that step in WORK, was refused with "A schedule is due. Wait for it to finish or pause it first." */
    const NAMES = { orion: 'ORION', sage: 'SAGE' }, put = async (s, aid) => { const [a, b] = s.w.line(s.key).route.row.tasks, spec = { id: s.key, tasks: [a, { ...b, aid }] }, seen = await s.send({ ...spec, op: 'review' }); if (seen.error) return [seen.error];
      const h = await s.send({ ...spec, op: 'hold', stamp: seen.stamp }); s.put(([x, y]) => [x, { ...y, aid }]); return [(await s.send({ op: 'finish', ticket: h.ticket })).error || '', seen.summary[0].owed]; };
    const waiting = async (over, own) => { const runAt = at(over), s = (await open({ prompt: FIRST, schedule: { kind: 'once', runAt }, nextRunAt: runAt, ...own })).station(); s.jobs = s.cron.tie(s.jobs);
      s.cron.waits = Edit.waitsFor(() => s.plan(), () => s.w.st.serialize(), id => NAMES[id] || ''); for (const p of s.w.st.serialize().props) if (p.agentId === 'luna') s.w.st.removeProp(p.id); return s; };
    const crew = await waiting(-60000);
    A.eq(crew.cron.waits(crew.jobs[0]), { kind: 'crew', step: 2 }, 'fixture: it waits for another agent');
    A.eq([await put(crew, 'sage'), crew.jobs[0].enabled, Date.parse(crew.jobs[0].nextRunAt) <= Date.now(), crew.ready()], [['', 'now'], true, true, ''], 'another agent is saved: on, due and ready, as the review said');
    NAMES.mira = 'MIRA'; const desk = await waiting(-60000); A.eq([(await put(desk, 'mira'))[1], desk.jobs[0].enabled], ['desk', true], 'an agent without a desk or computer: the review does not promise a run at once');
    const back = await waiting(-60000, { retryCount: 1, retryAnchorAt: at(-60000) }); NAMES.luna = 'LUNA'; A.eq(back.cron.waits(back.jobs[0]).kind, 'desk', 'fixture: a desk is away'); A.eq((await put(back, 'sage'))[0], '', 'a desk away, between two tries: saved too');
    const none = await waiting(-60000); none.cron.waits = () => null; A.ok(/A schedule is due/.test((await put(none, 'sage'))[0]), 'one that waits for nothing is about to run: refused as before');
    const over = await waiting(-60000, { lastRunAt: at(-1000) }); over.cron.waits = () => ({ kind: 'charge' }); A.ok(/A schedule is due/.test((await put(over, 'sage'))[0]), 'and so is one that has had its run');
  }

  /* ---- refused with words that were not true (0.17 reread, 6): one PAUSED between two tries has nothing under way, and one stopped for a
     missing key was sent to look at a schedule whose key was long back, where nothing could be done. The review puts both right. ---- */
  for (const [over, why] of [[{ enabled: false, state: 'paused', retryCount: 1, retryAnchorAt: new Date().toISOString() }, 'paused between two tries'],
    [{ state: 'blocked_config', blockedConfig: { fingerprint: 'x', reason: 'no key', since: new Date().toISOString() }, lastError: 'no key' }, 'stopped for a missing key']]) for (const waits of [true, false]) {
    const s = (await open({ prompt: FIRST })).station(); s.jobs = s.cron.tie(s.jobs).map(j => ({ ...j, ...over }));
    let asked;
    if (waits) { s.floor(NEXT); asked = await s.approve(); } else { await s.edit(NEXT); await s.w.press('Apply changes'); asked = s.asked(); }
    A.eq([asked, s.ready(), s.jobs[0].prompt, s.jobs[0].enabled, s.jobs[0].state], ['', '', NEXT, over.enabled !== false, over.state], why + (waits ? ', its steps changed' : '') + ': saved, and still ' + over.state);
  }
  {
    const s = (await open({ prompt: FIRST, retryCount: 1, retryAnchorAt: new Date().toISOString() })).station(); s.jobs = s.cron.tie(s.jobs);
    A.ok(/Wait for the current scheduled run or retry to finish\./.test(await s.approve()), 'one that is on and between two tries still has to be waited for');
  }

  /* ---- WHAT THE RUN REFUSES AND WHAT EVERY LIST SAYS IS ONE ANSWER (0.17 reread, 2 and 3). A one-time schedule lost its one run to a desk that
     was away, and a schedule that names somebody else than step 1 was listed with a time while each of its runs was held. ---- */
  {
    const NAMES = { orion: 'ORION', luna: 'LUNA', sage: 'SAGE' }, crew = { ...NAMES }, nameOf = id => crew[id] || '';
    const away = (s, ...ids) => { for (const p of s.w.st.serialize().props) if (ids.includes(p.agentId)) A.ok(s.w.st.removeProp(p.id).ok, 'fixture: the desk of ' + p.agentId + ' is removed'); };
    const shown = why => require('../frontend/app/friendlyerror.js').friendlyError(why).userMessage;   // what a screen makes of a refusal or of the record's reason
    const look = s => { const w = Edit.waitsFor(() => s.plan(), () => s.w.st.serialize(), nameOf)(s.jobs[0]); let e = {}; try { Edit.assertReady(s.jobs[0], s.cron.read, Date.now(), nameOf); } catch (x) { e = x; } if (e.message) A.eq(shown(e.message), e.message, 'every screen says it as it is'); return [w, e.message || '', e.hold ? e.hold.binding + ': ' + e.hold.say : '']; };
    const made = async (over, tied = true) => { const s = (await open({ prompt: FIRST, ...over })).station(); if (tied) s.jobs = s.cron.tie(s.jobs); return s; };
    const DESK = ' no desk or computer on the station, so this workflow cannot run. Open it in WORK: a button there adds one.', OUT = ' no desk or computer on the station, so it did not run.';
    const s = await made(), whole = JSON.stringify(s.w.st.serialize());
    A.eq(look(s), [null, '', ''], 'as it was approved: nothing to wait for, and it runs');
    away(s, 'luna');
    A.eq(look(s), [{ kind: 'desk', many: false, who: 'LUNA' }, 'LUNA has' + DESK, 'workflow-review: LUNA had' + OUT], 'the desk of step 2 is away: held, and who it is about');
    away(s, 'orion');
    A.eq(look(s), [{ kind: 'desk', many: true, who: 'ORION and LUNA' }, 'ORION and LUNA have' + DESK, 'workflow-review: ORION and LUNA had' + OUT], 'both');
    delete crew.luna;
    A.eq(look(s), [{ kind: 'crew', step: 2 }, 'The agent of step 2 is not on the station any more, so this workflow cannot run. Open it in WORK and choose another agent for that step.', 'workflow-review: The agent of step 2 was not on the station any more, so it did not run.'], 'the agent itself was deleted: a desk would not help');
    crew.luna = NAMES.luna;
    s.cron.read = () => ({ status: 'ok', doc: { station: JSON.parse(whole) } });
    A.eq(look(s)[1], '', 'the desks are back and the steps are the approved ones: no review is asked for');
    const other = await made({ agentId: 'luna' }, false), [names, refused, noted] = look(other);
    A.eq(names, { kind: 'agent', who: 'ORION', was: 'LUNA' }, 'it names another agent than step 1');
    A.ok(/^This schedule names another agent than the first step/.test(refused) && /^workflow-review: It named another agent/.test(noted), 'refused for it: ' + refused);
    other.jobs = other.jobs.map(j => ({ ...j, workflowBinding: s.jobs[0].workflowBinding })); other.floor(NEXT);
    A.eq(look(other)[0], { kind: 'steps' }, 'and its steps changed too: the review puts both right');
    // over is over: a one-time schedule that ran, or was stopped by a quit, waits for nothing whatever became of its workflow
    const over = await made({ schedule: { kind: 'once', runAt: 1 }, lastRunAt: new Date().toISOString(), state: 'stopped', enabled: false }); over.floor(NEXT);
    A.eq(look(over)[0], null, 'one that is over waits for nothing');
    // put away in Work: the station refuses it in its own words (routing/saved-hold.js), and no desk is asked for
    const put = await made(); away(put, 'luna'); put.w.st.setWorkflows(put.w.st.doc().meta.workflows.map(r => ({ ...r, mode: 'archived' })));
    A.eq(look(put), [null, '', ''], 'archived: neither a review nor a desk');
    /* a belt circle anywhere on the floor (0.17 reread): the station has no plan then, and a one-time schedule was used up on "this workflow has
       changed: it was archived, or one of its agents or computers is gone", none of which was so. One on a line drawn in Build Mode ran its
       first step alone and was called done. The real router and the real compiler. */
    const Pipeline = require('../frontend/app/pipeline.js'), { makeRouter } = require('../sidecar/routing/router.js');
    const routed = (s, ring) => { const g = s.w.st.projectGeometry(), r = makeRouter(), at = (x, y, dir) => ({ x: x + 500, y: y + 500, dir }); if (ring) { delete g.links; g.belts = [...g.belts || [], at(0, 0, 'E'), at(1, 0, 'S'), at(1, 1, 'W'), at(0, 1, 'N')]; }
      const took = r.setPlan(Pipeline.compileRoutingPlan(g)); A.eq(took.codes || [], ring ? ['CYCLE'] : [], 'fixture: the floor'); return () => r.getPlan(); };
    const ask = (s, getPlan) => { let e = {}; try { Edit.assertReady(s.jobs[0], s.cron.read, Date.now(), nameOf, getPlan); } catch (x) { e = x; } if (e.message) A.eq(shown(e.message), e.message, 'every screen says it as it is'); return [Edit.waitsFor(getPlan, () => s.w.st.serialize(), nameOf)(s.jobs[0]), e.message || '', e.hold ? e.hold.binding + ': ' + e.hold.say : '']; };
    const ROUND = [{ kind: 'circle' }, 'The belts on the station send work round in a circle, so no workflow can run. Open Build Mode and cut the circle it marks.', 'workflow-review: The belts on the station sent work round in a circle, so it did not run.'], FREE = [null, '', ''];
    const loop = await made(), line = await made({ dockId: 'b1' }, false);
    for (const [s, why] of [[loop, 'made in WORK'], [line, 'on a line drawn in Build Mode']]) A.eq([ask(s, routed(s, true)), ask(s, routed(s, false))], [ROUND, FREE], why + ': it waits, says why, and is ready once the circle is cut');
    loop.floor(NEXT); A.eq(ask(loop, routed(loop, true))[0], { kind: 'steps' }, 'its steps changed too: the review first');
    A.eq(ask(over, routed(over, true))[0], null, 'one that is over waits for nothing');
    A.eq([ask(loop, () => { throw Error('held'); })[0], Edit.waitsFor(() => null, () => null, nameOf)(line.jobs[0])], [null, null], 'a floor that cannot be read, or none at all, is no circle');
    // the words name a circle for every floor the compiler refuses: it refuses one for nothing else
    const hard = [...require('node:fs').readFileSync(require.resolve('../frontend/app/pipeline.js'), 'utf8').matchAll(/errors\.push\(([\s\S]*?)\);/g)].map(m => m[1]).filter(t => !/warn: true/.test(t)).flatMap(t => t.match(/code: '\w+'/g));
    A.eq([...new Set(hard)], ["code: 'CYCLE'", "code: 'CHAIN_CYCLE'"], 'what stops a floor');
    // the review of one past its time does not promise a run while the circle stands
    const late = await made({ schedule: { kind: 'once', runAt: new Date(Date.now() - 60000).toISOString() }, nextRunAt: new Date(Date.now() - 60000).toISOString() }); late.floor(NEXT);
    for (const [ring, owed] of [[true, 'circle'], [false, 'now']]) { late.cron.plan = routed(late, ring); A.eq((await late.send({ id: late.key, tasks: late.w.line(late.key).route.row.tasks, op: 'review' })).summary[0].owed, owed, 'the review: ' + owed); }
  }

  /* ---- the steps change WHILE a scheduled run is under way (0.17 hold, A5): an Undo or a floor edit put words in the later steps that nobody
     had reviewed, and they ran. The line asks again before each later step and ends there; what already ran is kept. The real line runner
     and chain on the real compiled plan. ---- */
  {
    const { makeChainRunner } = require('../sidecar/routing/chain.js'), { makeRouter } = require('../sidecar/routing/router.js'), { makeLineRunner, profiles } = require('../sidecar/routing/line-runner.js');
    // change(step) runs while that step does; the run starts as the timer and Run Now start it (assertReady), or by a person in WORK
    const run = async (change, person, over) => {
      const s = (await open({ prompt: FIRST, ...over }, [{ aid: 'sage', text: 'Send it.' }])).station(); if (!over) s.jobs = s.cron.tie(s.jobs);
      const router = makeRouter(), ran = []; let n = 0; const id = () => 'r' + (++n), plan = () => router.setPlan(s.plan()); plan();
      const station = () => s.w.st.serialize(), dockId = s.jobs[0].dockId;
      if (!person) A.eq(s.ready(), '', 'fixture: it starts');
      const chain = makeChainRunner({ nextAgent: (a, c) => router.chainNext(a, c), stepDock: (d, c) => router.chainStepDock(d, c), entryDockOf: a => router.entryDockOf(a), stageBrief: (a, d) => router.stageBrief(a, d),
        lineOfAgent: (a, d) => router.lineOfAgent(a, d), lastStage: (a, d) => router.chainShipsToOutbox(a, d), now: () => 1, newId: id });
      const runOnce = async o => { ran.push(o.agentId); change(ran.length, s); plan(); const row = { runId: o.runId, agentId: o.agentId, reason: 'done', outcome: 'succeeded' }; o.emit('agent.run.end', row); return { text: 'by ' + o.agentId, ...row }; };
      const runner = makeLineRunner({ chain, runOnce, newId: id, now: () => 1, restHeld: Edit.restHeld(() => s.noPlan ? null : s.plan(), station, id => id.toUpperCase()) }), config = () => ({ key: 'k', model: 'm' });
      const profile = person ? profiles.channel({ config }) : profiles.schedule({ config, system: () => '', station: () => null });
      const first = await runner.hopRunner(profile)({ agentId: 'orion', dockId, entry: true, text: FIRST });
      const line = await runner.runLineJob({ seed: { ...first, agentId: 'orion', dockId, lineId: router.lineOfAgent('orion', dockId), originalText: FIRST, ...(person ? {} : { origin: { routineId: 'job1' } }) }, profile });
      // the record of the fire, as the timer and Run Now both write it
      const fire = require('../sidecar/routing/line-fire.js').foldLineIntoFire({ buf: first.text, errMsg: null, reason: 'done', end: { reason: 'done' }, usd: 0 }, line, first.text), o = require('../sidecar/cron-driver.js').fireOutcome(fire, null);
      run.fire = [o.outcome, o.errMsg, o.crate];
      return [ran.join(' '), line.stop ? line.stop.code + ': ' + line.stopped : '', line.text];
    };
    const third = text => ([a, b, c]) => [a, b, { ...c, text }], REST = 'stage_incomplete: the steps of this workflow changed while it ran, so the rest was not started. Open the workflow in WORK and press Review steps';
    A.eq(await run(() => {}), ['orion luna sage', '', 'by sage'], 'nothing changed: all three steps run');
    A.eq(await run((n, s) => { if (n === 1) s.put(third('Delete it.')); }), ['orion', REST, 'by orion'], 'changed during step 1: step 2 does not start');
    A.eq(await run((n, s) => { if (n === 2) s.put(third('Delete it.')); }), ['orion luna', REST, 'by luna'], 'changed during step 2: what ran is kept, step 3 does not start');
    A.eq(await run((n, s) => { if (n === 3) s.put(third('Delete it.')); }), ['orion luna sage', '', 'by sage'], 'changed during the last step: every approved step ran, so it finished');
    A.eq(await run((n, s) => { if (n === 2) s.put(tasks => tasks.slice(0, 2)); }), ['orion luna', REST, 'by luna'], 'the last step was taken away: not a finished run');
    const gone = await run((n, s) => { if (n === 1) { const d = s.w.st.doc(); s.w.st.setWorkflows(d.meta.workflows.filter(w => w.id !== s.key)); } });
    A.eq(gone, ['orion', 'stage_incomplete: this workflow was taken off the station while it ran, so the rest was not started. Press Redo in Build Mode to bring it back, or delete the schedule', 'by orion'], 'the whole workflow was taken away: it says that');
    /* a desk taken away meanwhile (0.17 reread, 4): the station's plan has no route for the workflow then, so the record said "the belt from
       luna does not reach the OUTBOX", or nothing at all, and "succeeded". Never finished: the words, and a failed run, whatever ended it. */
    const drop = aid => (n, s) => { for (const p of s.w.st.serialize().props) if (p.agentId === aid) s.w.st.removeProp(p.id); };
    const during = (step, f) => (n, s) => { if (n === step) f(n, s); }, DESK = 'SAGE has no desk or computer on the station any more, so the rest was not started. Open the workflow in WORK: a button there adds one';
    const FAILED = why => ['failed', why.replace('stage_incomplete: ', ''), 'failed'], archive = (n, s) => s.w.st.setWorkflows(s.w.st.doc().meta.workflows.map(w => ({ ...w, mode: 'archived' })));
    const PUT = 'this workflow has changed: it was archived, or one of its agents or computers is gone. Open it in WORK to put it right';
    const CIRCLE = 'the belts on the station send work round in a circle, so the rest was not started. Open Build Mode and cut the circle it marks';
    for (const [step, change, ranNow, why] of [[1, (n, s) => { s.noPlan = true; }, 'orion', CIRCLE], [1, drop('sage'), 'orion', DESK], [2, drop('sage'), 'orion luna', DESK], [2, archive, 'orion luna', PUT], [1, (n, s) => s.put(third('Delete it.')), 'orion', REST], [2, (n, s) => s.put(tasks => tasks.slice(0, 2)), 'orion luna', REST]]) {
      const [did, said] = await run(during(step, change));
      A.eq([did, said, run.fire], [ranNow, 'stage_incomplete: ' + why.replace('stage_incomplete: ', ''), FAILED(why)], 'during step ' + step + ', ' + why.slice(0, 60) + ': said, and not finished');
      A.eq(require('../frontend/app/friendlyerror.js').friendlyError(run.fire[1]).userMessage, (run.fire[1].charAt(0).toUpperCase() + run.fire[1].slice(1)).replace(/\.?$/, '.'), 'and every screen says it as it is');
    }
    // RUN NOW on a one-time schedule that is over, and one that has no record of its steps yet: the same rule for their runs
    const old = { schedule: { kind: 'once', runAt: 1 }, lastRunAt: new Date().toISOString(), state: 'completed', enabled: false };
    for (const over of [old, {}]) { A.eq((await run(during(1, (n, s) => s.put(third('Delete it.'))), false, over)).slice(0, 2), ['orion', REST], 'its steps changed during its run'); A.eq((await run(during(2, drop('sage')), false, over)).slice(0, 2), ['orion luna', 'stage_incomplete: ' + DESK], 'and a desk that went away'); }
    A.eq([(await run(during(3, drop('sage'))))[0], run.fire], ['orion luna sage', ['succeeded', null, 'done']], 'every approved step ran: finished');
    const drawn = await run(during(2, drop('sage')), true);
    A.ok(drawn[0] === 'orion luna' && !/any more, so the rest was not started/.test(drawn[1]) && run.fire[0] === 'succeeded', 'a line that no schedule of WORK started keeps its own words and record: ' + JSON.stringify([drawn, run.fire]));
    // on a station the saved floor refuses to name a bay of a workflow that is gone, before the walk starts
    const job = {}, cut = makeLineRunner({ runOnce: () => null, restHeld: () => '' }).cutLine, floor = Object.assign(Error('held'), { held: true, why: 'the saved floor is still being saved' });
    A.eq([cut(floor, { routineId: 'job1', text: 'by orion', job }).stop, job.lastLine.text, cut(Error('boom'), { text: 'x' })], [{ code: 'stage_incomplete', why: floor.why }, 'by orion', null], 'that ends the line too, with the floor\'s own words, and no other error does');
    A.eq(await run((n, s) => { if (n === 1) s.put(third('Delete it.')); }, true), ['orion luna sage', '', 'by sage'], 'a person\'s own run is not tied to a review: it goes on');
  }

  // ---- no other door saves it silently: the station itself refuses a step 1 change with no choice ----
  {
    const s = await open(), tasks = [{ aid: 'orion', text: NEXT }, { aid: 'luna', text: 'Polish the summary.' }], spec = { id: s.key, tasks };
    const seen = await s.send({ ...spec, op: 'review' });
    A.eq([seen.summary[0].custom, seen.summary[0].ask, seen.summary[0].request], [true, true, OWN], 'the review names the request');
    const hold = requests => s.send({ ...spec, op: 'hold', stamp: seen.stamp, requests });
    for (const [bad, why] of [[undefined, /its own request/], [{ job1: { use: 'own', text: ' ' } }, /1 to 8,000/], [{ job1: { use: 'own', text: 'x'.repeat(8001) } }, /1 to 8,000/],
      [{ job1: { use: 'own', text: 'unsafe words' } }, /Check the schedule/], [{ job1: { use: 'other' } }, /changed/]]) {
      const r = await hold(bad);
      A.ok(r.__status === 409 && why.test(r.error) && s.jobs[0].enabled && s.jobs[0].prompt === OWN, 'refused, and the schedule is as it was: ' + JSON.stringify([bad, r.error]).slice(0, 160));
    }
  }

  // ---- the name of a schedule made before its automatic name was recorded ----
  {
    const shown = s => Edit.shownNames(() => ({ lines: [{ lineId: s.key, name: 'Weekly digest' }], dockBays: s.w.line(s.key).steps.map(t => ({ propId: t.id, brief: t.brief })) }))(s.jobs[0]);
    const s = await open({ name: FIRST, prompt: FIRST });
    A.eq(shown(s), 'Weekly digest', 'before: its workflow\'s name');
    await s.edit(NEXT); await s.w.press('Apply changes');
    A.eq([s.jobs[0].prompt, shown(s)], [NEXT, 'Weekly digest'], 'after step 1 changed');
    await s.edit('Three bullets.'); await s.w.press('Apply changes');
    A.eq(shown(s), 'Weekly digest', 'and after the next change');
    const own = await open({ name: FIRST });
    A.eq(shown(own), 'Weekly digest', 'one with a request of its own still has its step\'s words for a name');
    await own.edit(NEXT); await own.w.press('Keep this request'); await own.w.press('Apply changes');
    A.eq([own.jobs[0].prompt, shown(own)], [OWN, 'Weekly digest'], 'and keeps going by its workflow\'s name');
    const typed = await open({ name: 'Monday sales', prompt: FIRST });
    await typed.edit(NEXT); await typed.w.press('Apply changes');
    A.eq(shown(typed), 'Monday sales', 'a name somebody typed stays');
    // the other doors that change its words: SCHEDULES' editor and an agent's edit, both through the store
    const e = await open({ name: FIRST, prompt: FIRST });
    e.jobs = Store.updateJob(e.jobs, 'job1', { prompt: OWN }, { now: 1 });
    A.eq([e.jobs[0].prompt, shown(e)], [OWN, 'Weekly digest'], 'a new request in SCHEDULES keeps it too');
    e.jobs = Store.updateJob(e.jobs, 'job1', { name: 'Mine' }, { now: 1 });
    A.eq(shown(e), 'Mine', 'until somebody names it');
    const u = await open({ name: 'Old words.', prompt: 'Old words.' });
    u.jobs = Store.updateJob(u.jobs, 'job1', { prompt: FIRST }, { now: 1 });
    A.eq(shown(u), 'Weekly digest', 'and so does going back to step 1 after an Undo on the floor changed it');
    A.eq(Store.updateJob([{ id: 'x', name: FIRST, prompt: FIRST }], 'x', { prompt: OWN }, { now: 1 })[0].meta, undefined, 'an ordinary schedule gets no mark');
  }

  // ---- an agent that rewrites it is told what it changed ----
  {
    const job = { id: 'job1', name: 'Monday sales', runsLine: true, dockId: 'wf_' + 'a'.repeat(24) + '_d0', prompt: FIRST, schedule: {} };
    const tool = j => makeRoutineTools({ createJob: async () => ({}), listJobs: () => [j], schedulerState: () => true, updateRoutine: async (id, patch) => ({ ...j, ...patch }) }).manageTool;
    const said = JSON.parse((await tool(job).run({ action: 'update', id: 'job1', prompt: OWN })).content);
    A.ok(/own request/.test(said.note) && /did not change step 1/.test(said.note), 'the schedule\'s own request, never step 1: ' + said.note);
    A.eq(JSON.parse((await tool({ ...job, runsLine: false }).run({ action: 'update', id: 'job1', prompt: OWN })).content).note, undefined, 'an ordinary schedule: nothing to add');
  }
  A.report('schedule-own-request.test');

})().catch(e => { console.error(e); process.exit(1); });
