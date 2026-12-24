'use strict';
/* node test/workflow-schedule-edit.test.js: a schedule that starts a workflow leaves the workflow's own things to WORK (12-22, findings 3 and
   11 of the use-it-for-real check).

   MANAGE › EDIT TASK on it offered "Run as" and a task text. Another agent there made a schedule that could never start: RUN NOW and every
   fire ended in "sidecar failure: Saved routing authority is held: workflow-changed". And its name was the first step's words, never the
   workflow's. The real form, the real check before a run, the real words.
   12-23 (release hold, item 4a): the form shows what its runs ask for. A request that differs from step 1 was kept and sent, and no screen
   showed it. */
const A = require('./_assert.js');
const fs = require('node:fs'), path = require('node:path');
const { esc } = require('./helpers/frontend-esc');
const src = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'app', 'windows', 'routines.js'), 'utf8');
const Friendly = require('../frontend/app/friendlyerror.js');
const Held = require('../sidecar/routing/saved-hold.js');
const WE = require('../sidecar/workflow-edit.js');
const ID = 'wf_' + 'a'.repeat(24), DOCK = ID + '_d0';
const names = { orion: 'NOVA', luna: 'PIXEL', agent: 'ULTRON' };

(async () => {
  // ---- the form and the row, lifted as they are ----
  const cut = (a, b) => { const i = src.indexOf(a), j = src.indexOf(b, i); A.ok(i > 0 && j > i, 'fixture: ' + a.trim()); return src.slice(i, j); };
  const lines = [{ key: ID, name: 'Shop <digest>', dockId: DOCK, agentId: 'orion', ready: true, task: 'Collect three facts.' },
    { key: 'p7', name: 'Daily digest', dockId: 'p7', agentId: 'orion', ready: true, task: 'Write the digest.' }];
  const doc = require('./helpers/work-window')().doc;
  const lifted = cut('  const CONTEXT_ID = ', '\n  function deletedWithReaders(') + '\n' + cut('    function runsLine(j)', "    /* THE LAST RUN'S SPEND") + '\n' + cut('    function perFireLine(', '\n    }\n') + '\n    }\n' + cut('    function openEdit(', '\n    }\n') + '\n    }\n';
  const page = new Function('esc', 'scheduleLines', 'roster', 'document', 'listedJobs', 'Harness', 'agentLabel', 'WorkflowsWindow', 'closeEdit', 'let editSaving = false; const EDIT_PROMPT_MAX = 8000, EDIT_BODY_MAX = 65536, human = String, notify = () => {}, sfx = () => {}, refresh = () => {}, utf8Bytes = s => s.length;\n' +
    lifted + '\nreturn { runsLine, openEdit, ownRequest, askedLine, perFireLine };');
  function open(job, station) {   // station: a store the save goes to; without one every save is taken as it is
    const posts = []; let host = null;
    const p = page(esc, lines, Object.keys(names).map(id => ({ id, name: names[id] })), doc, [job],
      { api: { why: () => '', post: async (url, { was, ...body }) => {
        posts.push([url, body]); A.eq(Object.keys(was || {}), Object.keys(body.patch), 'each changed field is sent with what the form showed for it');
        return station ? station(body, was) : { ok: true, j: { job: { ...job, ...body.patch } } }; } } }, id => names[id] || id, { scheduleSummary: () => '' }, () => {});
    p.openEdit({ insertAdjacentElement: (_, h) => { host = doc.documentElement.appendChild(h); } }, job.id, { classList: { add() {} } });
    const press = async q => { host.dispatchEvent({ type: 'click', target: host.querySelector(q) }); await new Promise(r => setTimeout(r, 5)); };
    return { posts, runs: p.runsLine(job), own: p.ownRequest(job), asked: p.askedLine(job).replace(/<[^>]*>/g, ''), spend: p.perFireLine(job), text: host.textContent, has: q => !!host.querySelector(q), of: q => host.querySelector(q)?.value,
      note: () => host.querySelector('[data-edit-request]')?.textContent, back: () => host.querySelector('[data-edit-same]')?.style.display !== 'none', said: () => host.querySelector('[data-edit-error]').textContent,
      type: (q, v) => { const n = host.querySelector(q); n.value = v; n.dispatchEvent({ type: 'input', target: n }); }, press, save: () => press('[data-edit="save"]') };
  }
  const flowJob = { id: 'j1', runsLine: true, dockId: DOCK, agentId: 'orion', name: 'Shop <digest>', prompt: 'Collect three facts.', enabled: true };
  {
    const f = open(flowJob);
    A.ok(!f.has('[data-edit-agent]'), 'a workflow\'s schedule: no Run as');
    A.eq([f.of('[data-edit-prompt]'), f.back(), f.own], ['Collect three facts.', false, ''], 'it shows what its runs ask for: step 1\'s own words, nothing to go back from');
    A.ok(/Same as step 1\./.test(f.note()), 'and says they are step 1\'s: ' + f.note());
    A.ok(f.has('[data-edit-name]') && f.has('[data-edit-context]') && /starts the workflow Shop <digest>\./.test(f.text) && /changed in WORK\. The time is changed with RESCHEDULE\./.test(f.text), 'it says which workflow and where the rest is changed: ' + f.text.slice(0, 160));
    await f.save();
    A.eq(f.posts, [], 'nothing changed, nothing sent');
    f.type('[data-edit-name]', 'Every morning'); await f.save();
    A.eq(f.posts, [['/api/cron/update', { id: 'j1', patch: { name: 'Every morning' } }]], 'a new name alone is sent, never the task or the agent');
  }
  // a request of its own (one an agent, an older build or START THIS LINE saved): shown, editable, and back to step 1 in one press
  {
    const own = { ...flowJob, name: 'New York', prompt: 'Include sales for New York.' };
    const f = open(own);
    A.eq([f.own, f.of('[data-edit-prompt]'), f.back()], ['Include sales for New York.', 'Include sales for New York.', true], 'the row and the form both show it');
    A.ok(/own request/.test(f.note()) && /sent along with step 1, which says: “Collect three facts\.”/.test(f.note()), 'beside what step 1 says: ' + f.note());
    await f.save();
    A.eq(f.posts, [], 'looking changes nothing');
    f.type('[data-edit-prompt]', 'Include sales for Boston.'); await f.save();
    A.eq(f.posts, [['/api/cron/update', { id: 'j1', patch: { prompt: 'Include sales for Boston.' } }]], 'new words are sent as its request');
    const g = open(own);
    await g.press('[data-edit="step"]');
    A.ok(g.of('[data-edit-prompt]') === 'Collect three facts.' && /Same as step 1/.test(g.note()) && !g.back() && !g.posts.length, 'USE STEP 1 ONLY fills in step 1\'s words and saves nothing yet');
    await g.save();
    A.eq(g.posts, [['/api/cron/update', { id: 'j1', patch: { prompt: 'Collect three facts.' } }]], 'and SAVE CHANGES puts it back to step 1');
    const e = open(own);
    e.type('[data-edit-prompt]', ' '); await e.save();
    A.ok(!e.posts.length && /what its runs ask for, or use step 1 only/.test(e.said()), 'an empty one is refused in words: ' + e.said());
    const crlf = open({ ...own, prompt: 'Two\r\nlines \n' });
    crlf.type('[data-edit-prompt]', 'Two\nlines \n'); crlf.type('[data-edit-name]', 'NY'); await crlf.save();
    A.eq(crlf.posts, [['/api/cron/update', { id: 'j1', patch: { name: 'NY' } }]], 'a line ending the field changed is no new request');
    const gone = open({ ...own, dockId: 'wf_' + 'b'.repeat(24) + '_d0' });
    A.eq([gone.of('[data-edit-prompt]'), gone.has('[data-edit-request]'), gone.own], ['Include sales for New York.', false, ''], 'a step this page cannot read: the request is shown, nothing is said about step 1');
  }
  // a conveyor drawn in Build Mode: its step 1 is changed without a review, so the row says what else its runs are sent (12-23)
  A.eq(['Include sales for New York.', ' Write the digest.\r\n'].map(prompt => open({ ...flowJob, dockId: 'p7', prompt }).asked), ['Also sends its own request: “Include sales for New York.” · change it in MANAGE › EDIT TASK', ''], 'a drawn conveyor\'s schedule');
  // words that were step 1's before it changed are no request of its own, and nobody is said to have written them (second review)
  {
    const old = { ...flowJob, prompt: 'Collect two facts.' }, asked = job => open(job).asked;
    A.eq(asked(old), 'Also sends its own request: “Collect two facts.” · change it in MANAGE › EDIT TASK', 'a request somebody wrote is called one');
    A.eq(asked({ ...old, stepWords: 'earlier' }), 'Also asks for: “Collect two facts.” · change it in MANAGE › EDIT TASK', 'where nobody knows who wrote it, the words are quoted and no more');
    A.eq(asked({ ...old, stepWords: 'step', stepsChanged: true }), '', 'step 1\'s own earlier words are no request: the row says that the steps wait for a review');
    const step = open({ ...old, stepWords: 'step', stepsChanged: true }), earlier = open({ ...old, stepWords: 'earlier' });
    A.eq([step.note(), step.back()], ['Step 1 said this before it changed. Review the steps in WORK, and runs ask for step 1 as it is now.', true], 'EDIT TASK says whose words they were');
    A.eq(earlier.note(), 'Sent along with step 1, which says: “Collect three facts.”', 'or what happens to them');
    step.type('[data-edit-prompt]', 'Only Boston.');
    A.ok(/^This schedule’s own request\. /.test(step.note()), 'new words are its own: ' + step.note());
  }
  // the number beside its spend says what it counts (item 10)
  {
    const f = open({ ...flowJob, tokensPerFire: { tokens: 26400, starts: 3 } });
    A.ok(/~26k tokens a run, cached text at a tenth</.test(f.spend) && /counts toward the limit for unattended work, averaged over its last 3 runs\. Cached text counts at a tenth/.test(f.spend) && !/tokens one run used/.test(f.spend), 'tokens a run: ' + f.spend);
    const more = cached => /read more than this/.test(open({ ...flowJob, tokensPerFire: { tokens: 26400, starts: 3, ...cached } }).spend);
    A.eq([more({ cached: true }), more({})], [true, false], 'the model read more than that only when cached text was in it');
  }
  {
    const f = open({ ...flowJob, agentId: 'agent' });
    A.ok(/Check schedule/.test(f.runs) && /Step 1 is NOVA now, and this schedule still names ULTRON/.test(f.runs) && /EDIT TASK/.test(f.runs), 'a broken one says what is wrong and where it is put right: ' + f.runs);
    await f.save();
    A.eq(f.posts, [['/api/cron/update', { id: 'j1', patch: { agentId: 'orion' } }]], 'and saving puts step 1\'s agent back');
  }
  {
    const f = open({ id: 'j2', agentId: 'agent', name: 'Daily scout', prompt: 'Look around.', enabled: true });
    A.ok(f.has('[data-edit-agent]') && f.has('[data-edit-prompt]') && !f.has('[data-edit-flow]') && !f.has('[data-edit-request]') && !f.own, 'an ordinary schedule keeps both');
  }

  // a fire refused before it began says so, never the station's own word for it
  const ended = new Function(cut('    function failedAs(', '\n    }\n') + '\n    }\nreturn failedAs;')();
  A.eq([ended(null, '', 'context-error'), ended(null, '', 'timeout')], ['could not start', 'timeout'], 'the row says it could not start');

  // ---- the check before every run (RUN NOW and the timer) ----
  const plan = { status: 'ok', doc: { station: { meta: { workflows: [{ id: ID, room: 'r1', name: 'Shop <digest>', mode: 'saved', tasks: [{ id: DOCK, aid: 'orion', text: 'Collect.' }, { id: ID + '_d1', aid: 'luna', text: 'Write.' }] }] } } } };
  const check = job => { try { WE.assertReady(job, () => plan, 1); return ''; } catch (e) { return e.message; } };
  A.eq(check(flowJob), '', 'a whole one runs');
  const refused = check({ ...flowJob, agentId: 'agent' });
  A.ok(/names another agent than the first step/.test(refused) && /EDIT TASK/.test(refused), 'a broken one is refused in words: ' + refused);
  A.eq(check({ ...flowJob, agentId: 'agent', runsLine: false }), '', 'an ordinary schedule is not this check\'s business');

  // ---- no internals anywhere: what the station writes, and what an old record already holds ----
  const internal = /sidecar failure|routing authority|held:|workflow-changed/;
  const held = Object.assign(new Error('Saved routing authority is held: workflow-changed'), { held: true, status: 'workflow-changed' });
  A.ok(Held.holdOf(held), 'fixture: a held workflow as the router throws it');
  A.ok(!internal.test(Held.thrownWords(held)), 'the run says: ' + Held.thrownWords(held));
  const sent = [];
  require('../sidecar/run-table.js').thrownReceipt((name, p) => sent.push(p), { agentId: 'agent', runId: 'r1' }, held, true, 0);
  A.ok(sent.length > 0 && !internal.test(JSON.stringify(sent)), 'and so does the end it is recorded with: ' + JSON.stringify(sent).slice(0, 200));
  A.eq(Held.thrownWords(new Error('boom')), 'sidecar failure: boom', 'any other fault keeps its words');
  for (const raw of ['sidecar failure: Saved routing authority is held: workflow-changed', held.message, Held.thrownWords(held), refused]) {
    const said = Friendly.friendlyError(raw);
    A.ok(said.kind === 'workflow_changed' && !internal.test(said.userMessage), 'SCHEDULES and the chat say: ' + said.userMessage);
  }

  // ---- the name ----
  let floor = [{ lineId: ID, name: 'Shop digest' }];
  const shown = job => WE.shownNames(() => ({ lines: floor }))(job);
  const auto = { ...flowJob, name: 'Collect three facts.', meta: { autoName: 'Collect three facts.' } };
  A.eq(shown(auto), 'Shop digest', 'the workflow\'s name, not its first step\'s words');
  floor = [{ lineId: ID, name: 'Shop news' }];
  A.eq(shown(auto), 'Shop news', 'renamed: the new one');
  A.eq(shown({ ...auto, meta: undefined }), 'Shop news', 'one made before the mark was kept, still called by its words');
  A.eq(shown({ ...auto, name: 'Every morning' }), 'Every morning', 'a name you gave the schedule stays');
  A.eq(shown({ ...auto, dockId: 'p18' }), 'Collect three facts.', 'a conveyor on the floor is no workflow');
  floor = [];
  A.eq(shown(auto), 'Collect three facts.', 'no such workflow on the floor: nothing is made up');
  A.eq(WE.shownNames(() => { throw held; })(auto), 'Collect three facts.', 'nor while the floor is held');
  /* A WORKFLOW THE PLAN LEAVES OUT IS STILL ON THE STATION (0.17 hold, work3-9). Once the agent of its second step was deleted, its
     schedule was called by its first step's words again. The floor is compiled here as the station compiles it. */
  {
    const P = require('../frontend/app/pipeline.js'), row = { id: ID, room: 'r1', name: 'Shop digest', mode: 'saved', tasks: [{ id: DOCK, aid: 'orion', text: 'Collect three facts.' }, { id: ID + '_d1', aid: 'luna', text: 'Write.' }] };
    const under = (computerAgents, o) => { const w = { ...row, ...(o && o.row) }, geo = { props: [], belts: [], workflows: [w], computerAgents };
      return WE.shownNames(() => (o && o.circle) ? null : P.compileRoutingPlan(geo), () => ({ meta: { workflows: [w] } })); };
    const typed = { ...auto, name: 'Every morning' }, old = { ...auto, meta: undefined }, own = { ...old, prompt: 'Something else today.' };
    for (const [why, name] of [['both agents at their desks', under(['orion', 'luna'])], ['the agent of step 2 deleted', under(['orion'])], ['the agent of step 1 deleted', under(['luna'])],
      ['a belt circle: no plan at all', under(['orion', 'luna'], { circle: true })], ['put away in Work', under(['orion', 'luna'], { row: { mode: 'archived' } })]])
      A.eq([auto, old, own, typed].map(name), ['Shop digest', 'Shop digest', 'Shop digest', 'Every morning'], why + ': the workflow\'s name, and a name you typed stays');
    A.eq(WE.shownNames(() => null, () => ({ meta: { workflows: [] } }))(auto), 'Collect three facts.', 'taken off the station: nothing is made up');
    A.eq(WE.shownNames(() => null, () => { throw held; })(auto), 'Collect three facts.', 'the station cannot be read: the stored name');
  }

  // the station's list, its phone messages and its return briefing all ask that one rule
  const host = require('./helpers/source.js').readSidecarSource();
  A.ok(/const routineName = require\('\.\/workflow-edit\.js'\)\.shownNames\(\(\) => admit\.getPlan\(\), \(\) => admit\.getStation\(\)\);/.test(host) && /\{ name: routineName\(j\) \}/.test(host)
    && /jobName: [^\n]*routineName\(j\)/.test(host) && /row\.name = routineName\(cronJobs\[i\]\)/.test(host), 'GET /api/cron, the phone and the briefing name it alike');

  // ---- RESCHEDULE on a finished or paused job leaves it paused, and the notice said only "rescheduled" (0.17 hold) ----
  {
    const heard = [];
    const go = async enabled => {
      let host = null;
      const row = { dataset: { sched: '', tz: '' }, insertAdjacentElement: (_, h) => { host = doc.documentElement.appendChild(h); } };
      const openResched = new Function('document', 'notify', 'Harness', cut('    function openResched(', '\n    }\n') + '\n    }\nconst human = String, sfx = () => {}, refresh = () => {}, closeResched = () => {}, wirePreview = () => {};\nreturn openResched;')(
        doc, (t, kind) => heard.push([t, kind]), { api: { why: () => '', post: async () => ({ ok: true, j: { job: { enabled, scheduleDisplay: 'once at 9:00' } } }) } });
      openResched(row, 'j1', { classList: { add() {} } });
      host.querySelector('[data-sp-input]').value = 'in 2h';
      host.dispatchEvent({ type: 'click', target: host.querySelector('[data-resched="save"]') });
      await new Promise(r => setTimeout(r, 5));
    };
    await go(true); await go(false);
    A.eq(heard, [['rescheduled — once at 9:00', 'good'], ['rescheduled — once at 9:00. It is paused: press ENABLE so it runs', 'warn']], 'a paused one says it will not run until it is enabled');
  }
  /* TWO OPEN FORMS (Codex on c56ba7999, R12-46; 0.16.0 did it too): the second save replaced the first without a word. The station's
     own rule (cronStore.editBehind, POST /api/cron/update) refuses it once, and the form says what stands there now. */
  {
    const Store = require('../sidecar/cron-store.js');
    let jobs = [{ ...flowJob, prompt: 'Include New York.', contextFrom: undefined }];
    const station = async ({ id, patch }, was) => {
      const behind = Store.editBehind(jobs[0], patch, JSON.parse(JSON.stringify(was)));
      if (behind) return { ok: false, status: 409, j: JSON.parse(JSON.stringify(behind)) };
      jobs = Store.updateJob(jobs, id, patch, { now: 0, defaultTz: 'UTC' });
      return { ok: true, j: { job: jobs[0] } };
    };
    const a = open({ ...jobs[0] }, station), b = open({ ...jobs[0] }, station), c = open({ ...jobs[0] }, station);
    a.type('[data-edit-prompt]', 'Only Boston.'); b.type('[data-edit-prompt]', 'Include New York and Denver.');
    await a.save(); await b.save();
    A.eq([jobs[0].prompt, b.of('[data-edit-prompt]')], ['Only Boston.', 'Include New York and Denver.'], 'the first save stands, and what the second form typed is still in it');
    A.ok(/^Not saved: .*changed somewhere else.*Its runs now ask for: “Only Boston\.” Save again to replace that with what you have here, or cancel to keep it\.$/.test(b.said()), 'it says what stands there: ' + b.said());
    await b.save();
    A.eq(jobs[0].prompt, 'Include New York and Denver.', 'pressed again with that in view: it is replaced');
    // told about the newer text, the person types the text this form opened with: that is a change now, and it is saved (R12-59)
    const d = open({ ...jobs[0] }, station), was = jobs[0].prompt; jobs[0].prompt = 'Only Boston.';
    d.type('[data-edit-prompt]', 'Something else.'); await d.save(); d.type('[data-edit-prompt]', was); await d.save();
    A.eq(jobs[0].prompt, was, 'the opening text again: saved over the newer one, not closed as if nothing had changed');
    const e = open({ ...jobs[0] }, station); jobs[0].prompt = 'Only Boston.';
    e.type('[data-edit-prompt]', 'Something else.'); await e.save(); const sent = e.posts.length; e.type('[data-edit-prompt]', 'Only Boston.'); await e.save();
    A.eq([e.posts.length, jobs[0].prompt], [sent, 'Only Boston.'], 'typed what stands there already: nothing to send'); jobs[0].prompt = was;
    c.type('[data-edit-name]', 'Mornings'); c.type('[data-edit-context]', ''); await c.save();
    A.eq([jobs[0].name, jobs[0].prompt], ['Mornings', 'Include New York and Denver.'], 'a form that changed another field is not held up');
    const gone = { ...jobs[0], contextFrom: ['up1'] };
    A.eq([Store.editBehind(gone, { contextFrom: ['up2'] }, { contextFrom: null })?.fields, Store.editBehind({ ...gone, contextFrom: [] }, { contextFrom: ['up2'] }, { contextFrom: null }), Store.editBehind(gone, { prompt: 'x' }, undefined),
      Store.editBehind(gone, { prompt: gone.prompt }, { prompt: 'older' })], [['contextFrom'], null, null, null], 'an empty list is no list; nothing sent along, or the same words already there: nothing to ask');
  }
  A.report('workflow-schedule-edit.test');
})().catch(e => { console.error(e); process.exit(1); });
