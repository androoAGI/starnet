'use strict';
/* node test/build-undo-schedule.test.js: Build Mode says when its UNDO stops a schedule (0.17 release hold).

   Every schedule of a workflow made in WORK is tied to the steps it was set for. Its steps are changed in WORK, with a review, and such a
   workflow has no card in Build Mode. UNDO and REDO are the one way to change its steps there: the floor said UNDID · WORKFLOW, and nothing
   that the schedule waits from then on. An UNDO past the making of the workflow leaves its schedule with nothing to run, and the notice said
   that all was well (third review). The real floor model, the real compiler, the station's own check and the notice's own code. */
const A = require('./_assert.js');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const workWindow = require('./helpers/work-window');
const Edit = require('../sidecar/workflow-edit'), Scheduler = require('../sidecar/scheduler-state');
const APP = path.join(__dirname, '..', 'frontend', 'app'), src = f => fs.readFileSync(path.join(APP, f), 'utf8'), later = () => new Promise(r => setTimeout(r, 10));
const said = /j\.stepsChanged \? '(The steps of its workflow changed[^']*)'/.exec(src('windows/routines.js'))?.[1];

function fixture() {
  const w = workWindow({ scripts: ['workflowedit'] }), P = w.env.Pipeline, plan = () => P.compileRoutingPlan(w.st.projectGeometry());
  const key = w.save('Weekly digest', [{ aid: 'orion', text: 'Summarize the notes.' }, { aid: 'luna', text: 'Polish the summary.' }]);
  const brief = (text, id = key) => A.ok(w.st.setWorkflows(w.st.doc().meta.workflows.map(r => r.id === id ? { ...r, tasks: r.tasks.map((t, i) => i ? t : { ...t, text }) } : r)).ok, 'fixture: step 1 is changed');
  const read = () => ({ status: 'ok', doc: { station: w.st.serialize() } });
  const s = { w, st: w.st, key, brief, plan, asked: 0, synced: null, notes: [], floats: [], fail: false };
  s.job = (id, over) => ({ id, name: 'Weekly digest', agentId: 'orion', dockId: w.line(key).steps[0].id, runsLine: true, enabled: true, state: 'scheduled', prompt: 'Summarize the notes.', ...over });
  s.tie = () => { s.jobs = Edit.bind(s.jobs, read, plan); A.ok(s.jobs.every(j => j.workflowBinding), 'fixture: the schedules are tied to the steps as they are'); };
  s.jobs = [];
  const ctx = vm.createContext({ console, Array, Infinity, Math, String, cv: null, tool: 'place', floaters: [], sfxVanish() {}, sfxLand() {}, pushFlash() {}, floatAt: (at, text) => s.floats.push(text), finApi: p => p,
    // the station knows a changed floor only once its plan has arrived
    opts: { world: { syncPlan: async () => { s.synced = { plan: plan(), station: w.st.serialize() }; } } },
    fetch: async url => { s.asked++; if (s.fail) throw new Error('down'); A.eq(url, '/api/cron', 'it asks for the schedules'); return { ok: true, json: async () => ({ jobs: s.jobs.map(j => ({ ...j, ...Scheduler.waitRow({ waits: Edit.waitsFor(() => s.synced.plan, () => s.synced.station) }, j) })) }) }; },
    StationUI: { notify: (text, tone, cat, o) => s.notes.push({ text, tone, key: o && o.key }) } });
  const code = src('build.js'), from = code.indexOf('  function floatHistory(r, word) {'), to = code.indexOf('  /* every float SPEAKS', from);
  A.ok(from > 0 && to > from, 'the notice\'s code is found');
  vm.runInContext(code.slice(from, to) + '\nthis.floatHistory = floatHistory;', ctx);
  s.undo = async () => { ctx.floatHistory(s.st.undo(), 'UNDID'); await later(); };
  s.redo = async () => { ctx.floatHistory(s.st.redo(), 'REDID'); await later(); };
  return s;
}

(async () => {
  A.ok(said, 'SCHEDULES has the words');
  // ---- its steps go back: the schedule waits, and Build Mode says it as SCHEDULES does ----
  {
    const s = fixture(); s.brief('Collect the sales by city.'); s.jobs = [s.job('a')]; s.tie();
    await s.undo();
    A.eq(s.floats, ['UNDID · WORKFLOW'], 'what was undone is said as before');
    A.eq(s.notes.map(n => [n.text, n.tone]), [['Weekly digest: ' + said, 'warn']], 'and that its schedule waits, and what starts it again');
    // and forward again: the steps are the ones it was set for, so the notice does not stay behind
    await s.redo();
    A.eq(s.notes.length, 2, 'put back: said once');
    A.ok(/does not wait/.test(s.notes[1].text) && s.notes[1].tone === 'good' && s.notes[1].key && s.notes[1].key === s.notes[0].key, 'in place of the first: ' + JSON.stringify(s.notes[1]));
  }
  // ---- only when it is so ----
  {
    const s = fixture(); s.brief('Collect the sales by city.');
    await s.undo(); A.eq(s.notes, [], 'a workflow without a schedule: nothing');
  }
  {
    const s = fixture(); s.jobs = [s.job('a')]; s.tie(); s.brief('Collect the sales by city.');
    await s.undo(); A.eq(s.notes, [], 'back to the steps it was set for: nothing');
  }
  {
    const s = fixture(); s.brief('Collect the sales by city.'); s.jobs = [s.job('a')]; s.tie(); s.jobs[0].enabled = false;
    await s.undo(); A.eq(s.notes, [], 'one that is switched off waits for nothing');
  }
  {
    const s = fixture(); s.brief('Collect the sales by city.'); s.jobs = [s.job('a')]; s.tie(); s.fail = true;
    await s.undo(); A.eq([s.asked, s.notes], [1, []], 'the station does not answer: nothing is claimed');
  }
  {
    const s = fixture(); s.brief('Collect the sales by city.'); s.jobs = [s.job('a'), s.job('b', { name: 'Monday' })]; s.tie();
    await s.undo();
    A.ok(s.notes.length === 1 && /Weekly digest/.test(s.notes[0].text) && /Monday/.test(s.notes[0].text) && /press Review steps/.test(s.notes[0].text), 'two: one notice that names both: ' + JSON.stringify(s.notes));
  }
  /* ---- the UNDO goes past the making of the workflow (0.17 hold, B1): its schedule has nothing to run any more. The notice said "The steps
     are as they were when the schedule was set, so it does not wait for a review", in green, or nothing at all. ---- */
  const GONE = 'Weekly digest: The workflow of this schedule is not on the station any more, so it cannot run. Press Redo to bring it back, or delete the schedule.';
  {
    const s = fixture(); s.brief('Collect the sales by city.'); s.jobs = [s.job('a')]; s.tie();
    await s.undo(); await s.undo();
    A.eq(s.notes.slice(1).map(n => [n.text, n.tone]), [[GONE, 'warn']], 'one more undo: the workflow is gone, and that is what it says');
    await s.redo(); A.ok(/press Review steps/.test(s.notes[2]?.text) && s.notes[2].tone === 'warn', 'back with its earlier step: it waits for a review: ' + JSON.stringify(s.notes[2]));
    await s.redo(); A.ok(/does not wait/.test(s.notes[3]?.text) && s.notes[3].tone === 'good', 'and as it was set: it does not wait');
  }
  {
    const s = fixture(); s.jobs = [s.job('a')]; s.tie();
    await s.undo(); A.eq(s.notes.map(n => [n.text, n.tone]), [[GONE, 'warn']], 'nothing was edited before the undo: the same notice');
    let why = ''; try { Edit.assertReady(s.jobs[0], () => ({ status: 'ok', doc: { station: s.st.serialize() } }), Date.now()); } catch (e) { why = e.message; }
    A.eq(why, 'The workflow of this schedule is not on the station any more. Press Redo in Build Mode to bring it back, or delete the schedule.', 'a run is refused for the same reason');
    s.jobs[0].name = 'List three facts.'; await s.redo(); await s.undo(); A.ok(/^List three facts: The workflow of this/.test(s.notes[s.notes.length - 1].text), 'a name that is a sentence: ' + s.notes[s.notes.length - 1].text.slice(0, 60)); s.notes.length = 1;
    s.jobs = []; await s.redo(); A.eq(s.notes.length, 1, 'its schedule was deleted meanwhile: nothing is claimed about it');
  }
  // an undo that leaves it waiting for something else: the station's own words, not "it does not wait" (0.17 reread, 2 and 3)
  {
    const s = fixture(); s.brief('Collect the sales by city.'); s.jobs = [s.job('a', { agentId: 'luna' })];
    await s.undo();
    A.eq(s.notes.map(n => [n.text, n.tone]), [['Weekly digest: Step 1 of its workflow is orion now and this schedule still names luna, so it does not run: open MANAGE › EDIT TASK in SCHEDULES and press SAVE CHANGES.', 'warn']], 'it names another agent than step 1');
  }
  // an undo of anything else asks nothing
  {
    const s = fixture(); s.jobs = [s.job('a')]; s.tie();
    const room = s.st.rooms()[0]; A.ok(s.st.renameRoom(room.id, 'Harbour').ok, 'fixture: another edit');
    await s.undo(); A.eq([s.asked, s.notes], [0, []], 'an undo that changes no such workflow asks the station nothing');
  }
  A.report('build-undo-schedule.test');
  process.exit(process.exitCode || 0);
})().catch(e => { console.error(e); process.exit(1); });
