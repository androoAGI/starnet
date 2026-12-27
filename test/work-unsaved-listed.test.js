'use strict';
/* test/work-unsaved-listed.test.js: every word typed in Work has a row in its list until it is saved, sent or cleared
   (2026-12-21, review B1, second round).

   The list leaves out finished one-time workflows. The next request typed into the Inbox of one, or a step changed in it, was still
   held, but the list said "No saved workflows yet" and nothing led back to the words. Nor did anything once the workflow itself was
   removed: a conveyor in Build, a workflow by Undo. Real window, real Work view, real station. */
const assert = require('node:assert/strict');
const workWindow = require('./helpers/work-window');

const TASKS = [{ aid: 'orion', text: 'Read the notes.' }, { aid: 'luna', text: 'Write the summary.' }];
const NEXT = 'The notes of next week';
function start(kind, ...more) {
  const w = workWindow();
  w.pickedRoom = null;
  w.key = w[kind]('Weekly digest', TASKS, ...more);
  w.row = () => w.$('[data-route="' + w.key + '"]')?.textContent || '';
  w.home = async () => { if (w.$('.ws-studio')) await w.press('‹ Work'); else { w.win.openHome(); await w.settle(); } };
  w.reopen = () => w.press('[data-route="' + w.key + '"]');
  return w;
}
function ran(w) {
  w.jobs.set('job1', { id: 'job1', line: w.key, name: 'Weekly digest', text: 'The notes', inputStatus: 'full', status: 'delivered', outcome: 'delivered', startedAt: 1, endedAt: 2, output: 'Answer',
    streamId: 's1', runs: w.line(w.key).steps.map((s, i) => ({ agentId: s.agentId, runId: 'run' + i, dockId: s.id, reason: 'done' })).reverse() });
}
async function finished() {
  const w = start('save', 'past');
  ran(w);
  await w.home();
  assert.equal(w.row(), '', 'a finished one-time workflow is not listed');
  await w.press('.ws-last');
  assert.match(w.text(), /Answer/);
  return w;
}

(async () => {
  // the next request, typed into the Inbox of a finished one-time workflow
  {
    const w = await finished();
    await w.press('[data-strip="inbox"]');
    await w.type('#ws-run-input', NEXT);
    await w.home();
    assert.match(w.row(), /Weekly digest.*Unsaved ›$/);
    assert.doesNotMatch(w.text(), /No saved workflows/);
    await w.reopen();
    assert.equal(w.$('#ws-run-input')?.value, NEXT, 'one press leads to the words');
    await w.press('Clear & back');
    await w.home();
    assert.equal(w.row(), '', 'nothing is waiting in it any more');
  }

  // a step changed in one
  {
    const w = await finished();
    await w.press('[data-pos="1"]');
    await w.press('[data-strip="instructions"]');
    await w.type('#ws-purpose', 'Write three bullets.');
    await w.home();
    assert.match(w.row(), /Unsaved changes ›$/);
    await w.reopen();
    // the press on "Unsaved changes" lands on the changed step with the words open, not on step 1 and its last output (12-25)
    assert.equal(w.$('.ws-tile[data-pos="1"]').getAttribute('aria-pressed'), 'true');
    assert.equal(w.$('#ws-purpose')?.value, 'Write three bullets.');
  }
  // the workflow is removed while words wait in it, with Work on another page or still on this one
  for (const kind of ['place', 'save']) for (const what of ['step', 'inbox', 'both']) for (const away of [true, false]) {
    const w = start(kind), why = [kind, what, away ? 'from the list' : 'on its page'].join(', ');
    await w.home();
    await w.reopen();
    if (what !== 'inbox') await w.type('#ws-purpose', 'Read them twice.');
    if (what !== 'step') { await w.press('[data-strip="inbox"]'); await w.type('#ws-run-input', NEXT); }
    if (away) await w.home();
    const l = w.line(w.key), rows = w.st.doc().meta.workflows;
    if (kind === 'save') w.st.setWorkflows([]);
    else for (const id of [...l.steps.map(s => s.id), l.intakeId, l.outbox]) assert.ok(w.st.removeProp(id).ok);
    assert.equal(w.line(w.key), undefined);
    w.win.refresh(); await w.settle();
    if (!away) { assert.match(w.text(), /no longer on the floor/); await w.press('‹ Work'); }
    assert.equal(w.row(), '');
    assert.equal(w.keys('[data-resume]').length, 1, why + ': one row');
    assert.match(w.keys('[data-resume]')[0], /^Weekly digest.*Unsaved ›$/, why);

    // the workflow comes back (Undo) before the row was opened: the words are in it again
    if (kind === 'save') {
      w.st.setWorkflows(rows); w.win.refresh(); await w.settle();
      assert.deepEqual([w.keys('[data-resume]').length, !!w.row()], [0, true], why);
      w.st.setWorkflows([]); w.win.refresh(); await w.settle();
    }
    await w.press('[data-resume]');
    await w.home();
    assert.equal(w.keys('[data-resume]').length, 1, why + ': still one row');
    await w.press('[data-resume]');
    if (what !== 'step') assert.equal(w.$('#ws-run-input')?.value, NEXT, why);
    await w.press('[data-pos="0"]');
    if (!w.$('#ws-purpose')) await w.press('[data-strip="instructions"]');
    assert.equal(w.$('#ws-purpose').value, what === 'inbox' ? TASKS[0].text : 'Read them twice.', why);
    await w.press('Save');
    assert.equal(w.$('[role="alert"]')?.textContent || '', '', why);
    const made = w.st.doc().meta.workflows[0];
    assert.notEqual(made.id, w.key);
    assert.deepEqual([made.mode, made.name, made.tasks.map(t => t.text)], ['saved', 'Weekly digest', [what === 'inbox' ? TASKS[0].text : 'Read them twice.', TASKS[1].text]], why);
    if (what !== 'step') { await w.press('[data-strip="inbox"]'); assert.equal(w.$('#ws-run-input').value, NEXT, why + ': the Inbox moved with it'); }
    await w.home();
    assert.deepEqual([w.keys('[data-resume]').length, w.keys('[data-route]').length], [0, 1], why + ': one workflow, nothing left over');
  }
  // archived with words waiting in its Inbox: they stay in the list, and Undo puts them back where they were
  for (const at of ['inbox', 'step']) for (const undo of [true, false]) {
    const w = start('save'), why = 'archived from its ' + at;
    w.reply = url => url.includes('/api/cron') ? { ok: true, jobs: [] } : null;
    await w.home();
    await w.reopen();
    await w.press('[data-strip="inbox"]');
    await w.type('#ws-run-input', NEXT);
    if (at === 'step') await w.press('[data-pos="1"]');
    await w.press('[data-strip="options"]');
    await w.press('Archive workflow');
    assert.equal(w.line(w.key).route.row.mode, 'archived');
    assert.match(w.keys('[data-resume]').join('|'), /^Weekly digest[^|]*Unsaved ›$/, why);
    assert.equal(w.row(), '', why);
    if (undo) {
      await w.press('Undo');
      assert.ok(w.$('.ws-studio'), 'the workflow is open again');
      await w.home();
      assert.deepEqual([w.keys('[data-resume]').length, !!w.row()], [0, true], why);
      await w.reopen();
      await w.press('[data-strip="inbox"]');
    } else await w.press('[data-resume]');
    assert.equal(w.$('#ws-run-input')?.value, NEXT, why + (undo ? ', Undo' : ': one press leads to the words'));
    if (undo) continue;
    await w.press('Save');
    await w.home();
    assert.deepEqual([w.keys('[data-resume]').length, w.keys('[data-route]').length, w.line(w.key).route.row.mode], [0, 1, 'archived'], why + ': saved as a new one');
  }

  /* a one-time schedule that had its turn does not keep its workflow from being archived: the list calls the workflow Manual, and the real
     scheduler never fires that schedule again by itself, not after a restart, a resume or a trigger. One that still can fire keeps it. */
  {
    const Cron = require('../sidecar/cron.js'), Store = require('../sidecar/cron-store.js');
    const T0 = Date.UTC(2027, 0, 1), DAY = 86400000, made = Store.createJob([], { id: 'j1', agentId: 'orion', prompt: 'x', schedule: Cron.parseSchedule('in 1d', T0) }, { now: T0 });
    const settled = (status, more) => Store.markRun(made, 'j1', Object.assign({ runId: 'r1', status }, more), { now: T0 + DAY });
    const pressed = Store.markRun(Store.pauseJob(made, 'j1'), 'j1', { runId: 'r1', status: 'error', manual: true }, { now: T0 + 1000 });
    for (const [why, jobs, over] of [['ran', settled('ok'), true], ['failed', settled('error'), true], ['stopped', settled('stopped'), true],
      ['cut off by a restart', Store.markInterrupted(made, 'j1', { runId: 'r1', startedAt: T0 + DAY, closed: true }), true],
      ['still to come', made, false], ['paused', Store.pauseJob(made, 'j1'), false], ['paused, after an extra run', pressed.map(j => ({ ...j, lastRunAt: j.lastRunAt || j.lastPressAt })), false]]) {
      const later = { now: T0 + 40 * DAY }, fires = list => Cron.planTick(list, later.now).fire.length;
      if (over) assert.deepEqual([jobs, Store.resumeJob(jobs, 'j1', later), Store.triggerJob(jobs, 'j1', later), Store.loadEnvelope(JSON.stringify({ version: 1, jobs })).jobs].map(fires), [0, 0, 0, 0], why + ': nothing can fire from it');
      const w = start('save');
      w.reply = url => url.includes('/api/cron') ? { ok: true, jobs: jobs.map(j => ({ ...j, dockId: w.key + '_d0' })) } : null;
      await w.home();
      await w.reopen();
      await w.press('[data-strip="options"]');
      await w.press('Archive workflow');
      assert.deepEqual([w.line(w.key).route.row.mode, /Remove this workflow’s schedule/.test(w.text())], over ? ['archived', false] : ['saved', true], why);
    }
  }

  // removed while a finished Output fills the page: the row still opens at the words
  {
    const w = start('save');
    ran(w);
    await w.home();
    await w.reopen();
    await w.press('[data-strip="inbox"]');
    await w.type('#ws-run-input', NEXT);
    await w.press('[data-pos="1"]');
    await w.press('[data-strip="expand"]');
    await w.home();
    w.st.setWorkflows([]); w.win.refresh(); await w.settle();
    await w.press('[data-resume]');
    assert.equal(w.$('#ws-run-input')?.value, NEXT);
  }

  // words a run has taken are not offered again when the workflow is removed during that run, unless the run was refused
  for (const refused of [true, false]) {
    const w = start('save');
    let answer;
    await w.home();
    await w.reopen();
    await w.press('[data-strip="inbox"]');
    await w.type('#ws-run-input', NEXT);
    w.reply = url => url.includes('/api/routing/sample') ? new Promise(done => { answer = done; }) : null;
    await w.press('[data-strip="start-run"]');
    assert.ok(answer, 'the run is out');
    await w.home();
    w.st.setWorkflows([]); w.win.refresh(); await w.settle();
    assert.deepEqual(w.keys('[data-resume]'), [], 'the run has these words');
    answer(refused ? { __status: 409, error: 'LUNA has no model yet.' } : { ok: true, jobId: 'job1', delivered: { reason: 'done' } });
    await w.settle();
    w.win.refresh(); await w.settle();
    assert.equal(w.keys('[data-resume]').length, refused ? 1 : 0, refused ? 'no run took them' : 'delivered');
    if (!refused) continue;
    await w.press('[data-resume]');
    assert.equal(w.$('#ws-run-input')?.value, NEXT);
  }

  // a new workflow made of old words has not run
  {
    const w = start('save'), ticks = () => w.keys('[data-pos]').filter(t => t.includes('✓')).length;
    ran(w);
    await w.home();
    await w.reopen();
    await w.press('[data-pos="1"]');
    assert.equal(ticks(), 2);
    await w.press('[data-strip="instructions"]');
    await w.type('#ws-purpose', 'Write three bullets.');
    await w.press('[data-strip="step"]');
    await w.home();
    w.st.setWorkflows([]); w.win.refresh(); await w.settle();
    await w.press('[data-resume]');
    assert.equal(w.$('#ws-purpose')?.value, 'Write three bullets.');
    for (const saved of [false, true]) {
      if (saved) await w.press('Save');
      for (const at of [0, 1]) { await w.press('[data-pos="' + at + '"]'); assert.doesNotMatch(w.text(), /Answer/); }
      assert.deepEqual([ticks(), !!w.find('Try again')], [0, false], saved ? 'saved' : 'not saved');
    }
  }
  console.log('PASS work-unsaved-listed');
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
