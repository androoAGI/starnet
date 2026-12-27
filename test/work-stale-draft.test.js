'use strict';
/* test/work-stale-draft.test.js: a workflow with unsaved words in WORK changes in Build, or in another window (2026-12-21, review D4).

   Save said "This workflow changed. Reopen it before saving." and reopening brought the same draft back with the same refusal, for
   ever. The rule: reopening keeps what was typed, takes everything else from the station, and Save works. When both changed the
   same step the page says so and shows both. Real window, real Work view, real station (test/helpers/work-window.js). */
const assert = require('node:assert/strict');
const workWindow = require('./helpers/work-window');
const M = require('../frontend/app/stripmodel');

const TASKS = [{ aid: 'orion', text: 'Summarize the notes.' }, { aid: 'luna', text: 'Polish the summary.' }];
const KEPT = 'This workflow changed after you started editing. Your edits are kept.';
async function start(kind, tasks = TASKS) {
  const w = workWindow();
  w.pickedRoom = null;
  w.key = w[kind]('Weekly digest', tasks);
  w.open = async (step = 0) => {
    w.win.openHome(); await w.settle();
    await w.press('[data-route="' + w.key + '"]');
    if (step) await w.press('[data-pos="' + step + '"]');
  };
  w.steps = () => w.line(w.key).steps;
  w.box = () => w.$('#ws-purpose').value;
  w.other = () => w.$('.ws-page div.ws-received')?.textContent || '';
  w.alert = () => w.$('[role="alert"]')?.textContent || '';
  w.status = () => w.$('footer [role="status"]')?.textContent || '';
  w.saveIt = async () => { await w.press('Save changes'); assert.equal(w.alert(), '', 'saved without a refusal'); assert.match(w.status(), /^(✓ )?Saved/); };
  // a change made anywhere but on this page
  w.elsewhere = change => {
    const row = w.line(w.key).route?.row;
    const res = row ? w.ctx.WorkRoutes.change(w.st, w.env, { ...row, ...change(row), routeVersion: JSON.stringify(row) }, 'saved', row.id) : change(w.st, w.steps(), w.line(w.key));
    assert.ok(res.ok, res.msg);
  };
  await w.open();
  return w;
}
const plain = steps => steps.map(s => [s.agentId, s.brief]);

(async () => {
  // Build changes other things: the name, an agent and another step
  {
    const w = await start('place');
    await w.type('#ws-purpose', 'Summarize the notes in five bullets.');
    w.elsewhere((st, steps, l) => [st.setPropLabel(l.intakeId, 'Monday digest'), st.assignPropAgent(steps[1].id, 'sage'), st.setPropBrief(steps[1].id, 'Check the names.')].find(r => !r.ok) || { ok: true });
    await w.press('Save changes');
    assert.match(w.alert(), /This workflow changed\. Reopen it before saving\./);
    assert.equal(w.steps()[0].brief, TASKS[0].text, 'nothing was overwritten');
    await w.open();
    assert.equal(w.box(), 'Summarize the notes in five bullets.', 'the typed words');
    assert.deepEqual([w.alert(), w.status(), w.other()], ['', KEPT, '']);
    assert.equal(w.$('#ws-name').value, 'Monday digest', 'the new name');
    await w.press('[data-pos="1"]');
    assert.equal(w.box(), 'Check the names.', 'the new step');
    await w.saveIt();
    assert.deepEqual(plain(w.steps()), [['orion', 'Summarize the notes in five bullets.'], ['sage', 'Check the names.']]);
    assert.equal(w.line(w.key).name, 'Monday digest');
    await w.open();
    assert.doesNotMatch(w.text(), /Your edits are kept|Unsaved/);
  }

  // both changed the same step
  for (const kind of ['place', 'save']) {
    const w = await start(kind);
    await w.press('[data-pos="1"]');
    await w.type('#ws-purpose', 'Polish it for customers.');
    w.elsewhere(kind === 'place' ? (st, steps) => st.setPropBrief(steps[1].id, 'Polish it for <the board>.')
      : row => ({ tasks: row.tasks.map((t, i) => i ? { ...t, text: 'Polish it for <the board>.' } : t) }));
    await w.open();
    assert.match(w.alert(), /^Step 2 also changed somewhere else\. Your version is kept, and the other one is below it\.$/, kind);
    assert.equal(w.box(), 'Polish it for customers.', 'the changed step is open');
    await w.press('[data-pos="0"]');
    assert.equal(w.other(), '', 'step 1 has one version');
    await w.press('[data-pos="1"]');
    assert.equal(w.box(), 'Polish it for customers.');
    assert.equal(w.other(), 'Other version of this step · LUNAPolish it for <the board>.');
    // leaving without saving keeps both, and so does a later change to the other step
    await w.open(1);
    assert.equal(w.other(), 'Other version of this step · LUNAPolish it for <the board>.');
    w.elsewhere(kind === 'place' ? (st, steps) => st.setPropBrief(steps[0].id, 'Read the notes.')
      : row => ({ tasks: row.tasks.map((t, i) => i ? t : { ...t, text: 'Read the notes.' }) }));
    await w.open();
    await w.press('[data-pos="0"]');
    assert.deepEqual([w.alert(), w.status(), w.box()], ['', KEPT, 'Read the notes.']);
    await w.press('[data-pos="1"]');
    assert.equal(w.other(), 'Other version of this step · LUNAPolish it for <the board>.');
    await w.type('#ws-purpose', 'Polish it for customers and the board.');
    w.win.refresh?.(); await w.settle();
    await w.saveIt();
    assert.equal(w.steps()[1].brief, 'Polish it for customers and the board.');
    assert.match(w.other(), /Polish it for <the board>\.$/, 'still there to copy from after saving');
    if (kind === 'place') { w.win.openMachine(w.steps()[1].id); await w.settle(); } else await w.open(1);
    assert.deepEqual([w.box(), w.other()], ['Polish it for customers and the board.', ''], 'gone once the saved workflow is opened again');
  }

  // a change that touches no step (another window asks for Inbox text) is taken without a word
  {
    const w = await start('save');
    await w.type('#ws-purpose', 'Five bullets.');
    w.elsewhere(() => ({ requireInput: true }));
    await w.press('Save changes');
    assert.match(w.alert(), /This workflow changed\. Reopen it in Work\./);
    await w.open();
    assert.deepEqual([w.alert(), w.box()], ['', 'Five bullets.']);
    assert.doesNotMatch(w.status(), /changed/);
    await w.saveIt();
    assert.deepEqual([w.line(w.key).route.row.requireInput, w.steps()[0].brief], [true, 'Five bullets.']);
  }

  // the step on screen when it opens shows its words, not the last run
  {
    const w = await start('save');
    w.jobs.set('job1', { id: 'job1', line: w.key, text: 'x', status: 'delivered', startedAt: 1, endedAt: 2, output: 'Old answer', streamId: 's',
      runs: w.steps().map((s, i) => ({ agentId: s.agentId, runId: 'r' + i, dockId: s.id, reason: 'done' })).reverse() });
    await w.open();
    assert.match(w.text(), /Old answer/);
    await w.press('[data-pos="0"]');
    await w.press('[data-strip="instructions"]');
    await w.type('#ws-purpose', 'Mine.');
    w.elsewhere(row => ({ tasks: row.tasks.map((t, i) => i ? t : { ...t, text: 'Theirs.' }) }));
    await w.open();
    assert.deepEqual([w.box(), w.other()], ['Mine.', 'Other version of this step · ORIONTheirs.']);
    // and the station's own words are one press away
    await w.press('[data-strip="options"]');
    await w.press('Undo changes');
    await w.press('[data-strip="instructions"]');
    assert.deepEqual([w.box(), w.other(), w.alert()], ['Theirs.', '', '']);
  }

  // Build adds a step, or takes one away
  {
    const w = await start('place');
    await w.press('[data-pos="1"]');
    await w.type('#ws-purpose', 'Polish it for customers.');
    w.elsewhere((st, steps) => {
      const r = w.ctx.LineEdit.run(st, steps[0].id, 'insertStep', { from: steps[0].id, to: steps[1].id, role: 'GENERALIST' }, { tidy: false });
      if (!r.ok) return r;
      const id = r.id || r.focus;
      return [st.assignPropAgent(id, 'sage', { onboard: true }), st.setPropBrief(id, 'Check the facts.')].find(x => !x.ok) || r;
    });
    assert.deepEqual(w.steps().map(s => s.agentId), ['orion', 'sage', 'luna']);
    await w.open();
    assert.equal(w.box(), 'Polish it for customers.', 'the words follow their step, and that step is open');
    await w.saveIt();
    assert.deepEqual(plain(w.steps()), [['orion', TASKS[0].text], ['sage', 'Check the facts.'], ['luna', 'Polish it for customers.']]);
  }

  {
    const w = await start('place');
    await w.press('[data-pos="1"]');
    await w.type('#ws-purpose', 'Polish it for customers.');
    w.elsewhere((st, steps) => w.ctx.LineEdit.run(st, steps[1].id, 'removeStep', { id: steps[1].id }, { tidy: false }));
    assert.equal(w.steps().length, 1);
    await w.open();
    assert.equal(w.alert(), 'A step you edited was removed. Your words are kept as a new last step.');
    assert.equal(w.box(), 'Polish it for customers.');
    await w.press('[data-pos="0"]');
    assert.equal(w.box(), TASKS[0].text);
    await w.press('Save changes');
    assert.deepEqual(plain(w.steps()), [['orion', TASKS[0].text], ['luna', 'Polish it for customers.']]);
  }

  // Build gives a step a role, so Work can no longer save it: the words stay to copy, next to the button that can
  {
    const w = await start('place');
    await w.type('#ws-purpose', 'Five bullets.');
    w.elsewhere((st, steps) => st.setPropRole(steps[1].id, 'REVIEWER'));
    await w.open();
    assert.equal(w.alert(), 'This workflow can now only be changed in Route settings. Your words are kept here, ready to copy.');
    assert.ok(w.find('Route settings ›') && !w.find('Save changes'));
    assert.deepEqual([w.box(), w.$('#ws-purpose').hasAttribute('readonly')], ['Five bullets.', true]);
  }

  // the same change made in both places leaves nothing unsaved
  {
    const w = await start('place');
    await w.type('#ws-purpose', 'Five bullets.');
    w.elsewhere((st, steps) => st.setPropBrief(steps[0].id, 'Five bullets.'));
    await w.open();
    assert.equal(w.find('Save changes'), undefined);
    assert.deepEqual([w.box(), w.alert()], ['Five bullets.', '']);
    w.win.openHome(); await w.settle();
    assert.doesNotMatch(w.text(), /Unsaved/);
  }

  // Undo in Build while the workflow runs: the end of the run does not hide that the steps changed, so the next save keeps the Undo
  for (const running of [true, false]) {
    const w = await start('save'), why = running ? 'during a run' : 'at rest';
    await w.press('[data-pos="1"]');
    await w.type('#ws-purpose', 'Polish it for customers.');
    await w.saveIt();
    let answer;
    if (running) {
      w.reply = url => url.includes('/api/routing/sample') ? new Promise(done => { answer = done; }) : null;
      await w.press('▶ Run…');
      await w.type('#ws-run-input', 'Notes of this week');
      await w.press('[data-strip="start-run"]');
      assert.ok(answer, 'the run is out');
    }
    assert.ok(w.st.undo().ok);
    if (running) {
      w.jobs.set('job1', { id: 'job1', line: w.key, text: 'x', status: 'delivered', startedAt: 1, endedAt: 2, output: 'Answer', streamId: 's',
        runs: w.steps().map((s, i) => ({ agentId: s.agentId, runId: 'r' + i, dockId: s.id, reason: 'done' })).reverse() });
      answer({ ok: true, jobId: 'job1', delivered: { reason: 'done' } });
      await w.settle();
      assert.equal(w.S.out, null, 'the run is over');
    }
    const edit = async () => { await w.press('[data-pos="0"]'); if (!w.$('#ws-purpose')) await w.press('[data-strip="instructions"]'); };
    await edit();
    await w.type('#ws-purpose', 'Five bullets.');
    await w.press('Save changes');
    assert.match(w.alert(), /This workflow changed\. Reopen it in Work\./, why);
    assert.deepEqual(plain(w.steps()), TASKS.map(t => [t.aid, t.text]), why + ': the Undo stands');
    await w.open();
    await edit();
    assert.equal(w.box(), 'Five bullets.');
    await w.saveIt();
    assert.deepEqual(plain(w.steps()), [['orion', 'Five bullets.'], ['luna', TASKS[1].text]], why);
  }

  // the end of a one-time run changes the workflow itself, and Work follows: it can be kept without opening it again
  {
    const w = await start('save');
    let answer;
    w.reply = url => url.includes('/api/routing/sample') ? new Promise(done => { answer = done; }) : null;
    w.win.openHome(); await w.settle();
    await w.press('+ New workflow');
    await w.type('#ws-purpose', 'Read the notes.');
    await w.press('▶ Run once');
    const l = w.win._floor().lines.find(x => x.route?.row.mode === 'once');
    w.jobs.set('job1', { id: 'job1', line: l.key, text: 'x', status: 'delivered', startedAt: 1, endedAt: 2, output: 'Answer', streamId: 's', runs: [{ agentId: l.steps[0].agentId, runId: 'r0', dockId: l.steps[0].id, reason: 'done' }] });
    answer({ ok: true, jobId: 'job1', delivered: { reason: 'done' } });
    await w.settle();
    assert.equal(w.line(l.key).route.row.mode, 'past');
    await w.press('Save workflow');
    assert.deepEqual([w.alert(), w.line(l.key).route.row.mode], ['', 'saved']);
  }

  // which side wins, field by field
  {
    const line = (tasks, more = {}) => {
      const row = { id: 'wf_1', room: 'r1', name: 'Digest', mode: 'saved', tasks, ...more };
      return { key: 'wf_1', roomId: row.room, name: row.name, intakeId: 'i', intakes: ['i'], outboxes: ['o'], route: { row },
        steps: tasks.map(t => ({ id: t.id, agentId: t.aid, brief: t.text })) };
    };
    const a = { id: 'a', aid: 'orion', text: 'One' }, b = { id: 'b', aid: 'luna', text: 'Two' }, c = { id: 'c', aid: 'sage', text: 'Three' };
    const first = line([a, b]);
    const merge = (mine, station) => M.rebase({ room: 'r1', name: 'Digest', tasks: [a, b], version: M.sig(first), routeVersion: JSON.stringify(first.route.row), ...mine }, station);
    const tasks = r => r.out.tasks.map(t => [t.id || 'new', t.aid, t.text].join(' '));
    let r = merge({ tasks: [{ ...a, aid: 'sage' }, b, { aid: 'orion', text: 'Mine' }] }, line([{ ...a, text: 'One, shorter' }, b, c]));
    assert.deepEqual(tasks(r), ['a sage One, shorter', 'b luna Two', 'c sage Three', 'new orion Mine'], 'agent from here, words from there, both new steps');
    assert.deepEqual([r.out.dirty, r.out.others, r.removed, r.back], [true, {}, false, false]);
    r = merge({ tasks: [{ ...a, aid: 'sage' }, b] }, line([{ ...a, aid: 'luna' }, b]));
    assert.deepEqual([tasks(r)[0], r.out.others.a.aid], ['a sage One', 'luna'], 'two choices of agent');
    r = merge({ tasks: [a, { ...b, text: 'Two, edited' }] }, line([a]));
    assert.deepEqual([tasks(r), r.removed], [['a orion One', 'new luna Two, edited'], true], 'typed words outlive their step');
    r = merge({ tasks: [a, { ...b, text: 'Two ' }], name: 'Mine' }, line([a]));
    assert.deepEqual([tasks(r), r.removed, r.out.name], [['a orion One'], false, 'Mine'], 'an untouched step goes');
    r = merge({ tasks: [a] }, line([a, { ...b, text: 'Two, again' }]));
    assert.deepEqual([tasks(r), r.back], [['a orion One', 'b luna Two, again'], true], 'a removed step that changed comes back');
    r = merge({ tasks: [a] }, line([{ ...a, text: 'Uno' }, b]));
    assert.deepEqual([tasks(r), r.back], [['a orion Uno'], false], 'a removed step stays removed');
    r = merge({ tasks: [a] }, line([b]));
    assert.deepEqual(tasks(r), ['b luna Two'], 'never an empty workflow');
    r = merge({ requireInput: true, name: 'Mine' }, line([a, b], { room: 'r2', appId: 'app', appCreatedAt: 5 }));
    assert.deepEqual([r.out.requireInput, r.out.room, r.out.appId, r.out.appCreatedAt, r.out.name], [true, 'r2', 'app', 5, 'Mine']);
    r = merge({ room: 'r3', appId: 'mine', appCreatedAt: 1 }, line([a, b], { room: 'r2', requireInput: true, appId: 'app', appCreatedAt: 5 }));
    assert.deepEqual([r.out.requireInput, r.out.room, r.out.appId, r.out.appCreatedAt, r.out.dirty], [true, 'r3', 'mine', 1, true]);
  }
  console.log('PASS work-stale-draft');
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
