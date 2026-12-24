'use strict';
/* test/work-job-page.test.js: the page of one finished job, for a workflow made in WORK (2026-12-21, review D3).

   Its steps are not machines on the floor. The page offered ★ KEEP THIS STYLE and ✎ NEEDS CHANGES ("the step … is not on the
   floor any more"), an EDIT WORKFLOW that did nothing, a step box whose agent buttons failed, and ↻ SEND IT AGAIN on a one-time
   run the station refuses to repeat. The rule: every button on that page does what it says, or it is not shown.

   This opens the real window with the real Work view (test/helpers/work-window.js) and presses every button it finds. A button
   that is not in DOES below fails the test: decide what it promises here first. */
const assert = require('node:assert/strict');
const workWindow = require('./helpers/work-window');
const wait = ms => new Promise(done => setTimeout(done, ms));

const TASKS = [{ aid: 'orion', text: 'Read the inbox.' }, { aid: 'luna', text: 'Write the summary.' }];
const ASKED = 'Triage these tickets.', ANSWER = 'Here is the finished summary.';
const picker = { html: o => '<input id="' + o.inputId + '">', mount: host => ({ set: v => { host.querySelector('#wfw-time').value = v; } }) };
function record(l, more) {
  const at = Date.now();
  return { id: 'job1', line: l.key, name: l.name, text: ASKED, inputStatus: 'full', status: 'delivered', outcome: 'delivered', startedAt: at - 60000,
    endedAt: at - 30000, output: ANSWER, streamId: 's1',
    runs: l.steps.map((s, i) => ({ agentId: s.agentId, runId: 'run' + i, dockId: s.id, reason: 'done' })).reverse(), ...more };
}
const JOBS = {
  delivered: {}, stopped: { status: 'stopped', outcome: 'stopped', output: '' }, interrupted: { status: 'interrupted', outcome: 'interrupted', output: '' },
  problem: { status: 'problem', outcome: 'problem', output: '' }, review: { inputStatus: 'review' }, preview: { inputStatus: 'preview' }, steptest: { entry: 'steptest' }
};
async function page(mode, steps, kind, stationSays) {
  const w = workWindow({ globals: { SchedPicker: picker } });
  w.reply = stationSays;
  w.key = w.save('Weekly triage', TASKS.slice(0, steps), mode);
  w.jobs.set('job1', record(w.line(w.key), JOBS[kind]));
  assert.equal(await w.win.openJob('job1'), true);
  await w.settle();
  assert.ok(w.$('.wfw-result'), 'the job is on screen');
  return w;
}
const inWork = w => { assert.equal(w.S.view, 'strip'); assert.equal(w.S.line, w.key); };

// what each button promises, checked after it was pressed
const DOES = {
  '‹ ALL WORKFLOWS': w => assert.ok(w.keys('.ws-strip button').some(k => k.includes('New workflow')), 'the list of workflows is open'),
  'SHOW ON FLOOR'(w, mode) {
    assert.equal(mode, 'saved', 'the floor draws saved workflows only');
    assert.deepEqual([w.shown, w.closed], [[w.key], ['workflows']], 'the window steps aside and the floor shows the route');
  },
  'EDIT WORKFLOW'(w) {
    inWork(w);
    assert.equal(w.$('#ws-purpose').value, TASKS[0].text, 'the step can be edited');
    assert.deepEqual(w.edits, [], 'Build Mode has no machine to edit');
  },
  '+ NEW JOB'(w) {
    inWork(w);
    assert.equal(w.$('#ws-run-input').value, '', 'an empty Inbox is open');
    assert.equal(w.doc.activeElement?.id, 'ws-run-input', 'ready to type');
  },
  'REVIEW IN INBOX'(w) {
    inWork(w);
    assert.equal(w.$('#ws-run-input').value, ASKED, 'the words are in the Inbox');
    assert.match(w.text(), /This saved input may be incomplete\. Review the full request/);
    assert.deepEqual(w.posts, [], 'and nothing was sent');
  },
  '↻ SEND IT AGAIN'(w, mode) {
    assert.equal(mode, 'saved', 'the station repeats a job of a saved workflow only');
    const sent = w.posts.filter(p => p.url.includes('/api/routing/sample')).map(p => p.body);
    assert.deepEqual(sent.map(b => [b.line, b.text, b.retryOf]), [[w.key, ASKED, 'job1']]);
  },
  'SCHEDULE THIS JOB'(w, mode) {
    assert.equal(mode, 'saved', 'only a saved workflow runs on a schedule');
    assert.equal(w.$('#wfw-job').value, ASKED);
    assert.ok(w.$('#wfw-time') && w.find('SAVE SCHEDULE') && w.find('CANCEL'), 'the time can be chosen');
  },
  'COPY TEXT': w => assert.deepEqual(w.copied, [ANSWER]),
  step(w, mode, n) {
    const box = w.$('.wfw-stepbox');
    assert.ok(box.textContent.includes(TASKS[n].text), 'the step says what it does');
    assert.deepEqual(box.querySelectorAll('button').map(b => b.textContent), w.find('EDIT WORKFLOW') ? ['EDIT WORKFLOW'] : [], 'its agent and words change in Work');
  }
};

const named = keys => keys.map(k => /^\d/.test(k) ? 'step' : k);
async function shows(mode, steps, kind, expected) {
  const keys = (await page(mode, steps, kind)).keys();
  assert.deepEqual(named(keys), expected, [mode, steps, kind].join(' · '));
  return keys;
}
async function every(mode, steps, kind, expected) {
  const label = [mode, steps + ' step' + (steps > 1 ? 's' : ''), kind].join(' · ');
  const keys = await shows(mode, steps, kind, expected);
  for (let i = 0; i < keys.length; i++) {
    const w = await page(mode, steps, kind), step = /^\d/.test(keys[i]);
    assert.ok(DOES[step ? 'step' : keys[i]], label + ': decide what "' + keys[i] + '" does here');
    try {
      await w.press(step ? '.wf-node[data-step="' + w.line(w.key).steps[parseInt(keys[i], 10) - 1].id + '"]' : keys[i]);
      DOES[step ? 'step' : keys[i]](w, mode, step ? parseInt(keys[i], 10) - 1 : 0);
      assert.deepEqual(w.notes, [], 'no refusal');
    } catch (e) { e.message = label + ' · ' + keys[i] + ': ' + e.message; throw e; }
  }
}

(async () => {
  const back = '‹ ALL WORKFLOWS', floor = 'SHOW ON FLOOR', edit = 'EDIT WORKFLOW', job = '+ NEW JOB', again = '↻ SEND IT AGAIN';
  await every('saved', 1, 'delivered', [back, floor, edit, 'step', 'COPY TEXT', 'SCHEDULE THIS JOB', job, again]);
  await every('saved', 2, 'review', [back, floor, edit, 'step', 'step', 'REVIEW IN INBOX', job]);
  for (const mode of ['past', 'archived']) await every(mode, 1, 'delivered', [back, edit, 'step', 'COPY TEXT', job]);
  await every('past', 2, 'steptest', [back, 'step', 'step']);
  for (const kind of ['delivered', 'problem', 'stopped', 'interrupted']) {
    await shows('saved', 2, kind, [back, floor, edit, 'step', 'step', job, again]);
    await shows('past', 2, kind, [back, edit, 'step', 'step', job]);
  }
  await shows('saved', 2, 'preview', [back, floor, edit, 'step', 'step', job]);

  // the page never advises a button it does not show
  for (const [mode, kind] of [['past', 'interrupted'], ['archived', 'interrupted']])
    assert.doesNotMatch((await page(mode, 2, kind)).text(), /send(ing)? it again/i);
  assert.match((await page('saved', 2, 'interrupted')).text(), /The station stopped while this job was out\. Send it again\./);
  assert.equal((await page('past', 2, 'delivered')).$('.wf-more .wfw-acts'), null);

  // What was typed under NEEDS CHANGES is held for that job, so closing the window does not say "close again to discard" (2026-12-23)
  {
    const w = workWindow({ globals: { SchedPicker: picker } });
    w.key = w.place('Weekly triage', TASKS);
    const l = w.line(w.key);
    w.jobs.set('job1', { ...record(l, {}), runs: l.steps.map((s, i) => ({ agentId: s.agentId, runId: 'run' + i, dockId: s.id, reason: 'done' })).reverse() });
    assert.equal(await w.win.openJob('job1'), true); await w.settle();
    if (!w.$('#wfw-fix-in')) await w.press('[data-act="needs"]');
    assert.equal(w.asks(), false);
    await w.type('#wfw-fix-in', 'Too long.');
    assert.equal(w.$('#wfw-fix-in').dataset.dirty, '1'); assert.equal(w.asks(), false, 'held, so not asked about');
    w.close(); await w.settle();
    assert.equal(await w.win.openJob('job1'), true); await w.settle();
    if (!w.$('#wfw-fix-in')) await w.press('[data-act="needs"]');
    assert.equal(w.$('#wfw-fix-in').value, 'Too long.', 'and there again');
    // the time form is not held: it still asks
    const s = await page('saved', 1, 'delivered'); await s.press('SCHEDULE THIS JOB'); await s.type('#wfw-job', 'Triage these tickets, newest first.');
    assert.equal(s.asks(), true, 'a schedule being written would be lost');
  }

  // A job its own one-time schedule runs again by itself (sidecar/schedule-rerun.js): the page says so and when, and does not offer to send it too
  {
    const why = 'the station stopped while LUNA was working on this job. ', at = new Date(Date.now() + 5 * 60000).toISOString();
    const cut = (state, said, time) => { JOBS.cut = { ...JOBS.interrupted, entry: 'schedule', rerun: { state, at: time || null }, error: why + said, stop: { code: 'restart', why: why + said } }; return page('saved', 2, 'cut'); };
    const owed = await cut('owed', 'Its schedule runs it again from the start by itself', at), clock = new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    assert.ok(!owed.keys('.wfw-result button').includes(again), 'no second way to run the same work');
    assert.ok(owed.text().includes('Its schedule runs it again from the start by itself at about ') && owed.text().includes(clock + '.'), owed.text());
    const held = await cut('owed', 'Its schedule runs it again from the start once scheduling is on again');
    assert.match(held.text(), /once scheduling is on again\./);
    assert.ok(!held.keys('.wfw-result button').includes(again));
    assert.ok(!(await cut('running', 'Its schedule is running it again now')).keys('.wfw-result button').includes(again));
    assert.ok((await cut('ran', 'Its schedule has run it again since')).keys('.wfw-result button').includes(again), 'it had its turn: it can be repeated like any other job');
    delete JOBS.cut;
  }

  // EDIT WORKFLOW opens the step that was picked. Words typed in Work are still there from every way in.
  {
    const w = await page('saved', 2, 'delivered');
    const open = async () => { await w.win.openJob('job1'); await w.settle(); };
    await w.press('.wf-node[data-step="' + w.line(w.key).steps[1].id + '"]');
    await w.press('.wfw-stepbox [data-act="edit"]');
    assert.equal(w.$('#ws-purpose').value, TASKS[1].text, 'the second step');
    await w.type('#ws-purpose', 'Write three short lines.');
    await open();
    await w.press(job);
    await w.type('#ws-run-input', 'Tickets 7 and 9');
    await open();
    await w.press(edit);
    assert.equal(w.$('#ws-purpose').value, TASKS[0].text);
    await open();
    await w.press('.wf-node[data-step="' + w.line(w.key).steps[1].id + '"]');
    await w.press('.wfw-stepbox [data-act="edit"]');
    assert.equal(w.$('#ws-purpose').value, 'Write three short lines.', 'typed instructions');
    await open();
    await w.press(job);
    assert.equal(w.$('#ws-run-input').value, 'Tickets 7 and 9', 'typed Inbox text');
    // an older job never replaces them
    w.jobs.set('job1', { ...w.jobs.get('job1'), inputStatus: 'review' });
    await open();
    await w.press('REVIEW IN INBOX');
    assert.deepEqual(w.notes.splice(0), ['You have another Inbox draft. Finish or clear it first.']);
    assert.ok(w.$('.wfw-result'), 'still on the job');
    await w.press(job);
    assert.equal(w.$('#ws-run-input').value, 'Tickets 7 and 9');
  }

  // SEND IT AGAIN: a refusal comes back to the job with its reason, a delivery opens the new result
  {
    let refuse = true;
    const w = await page('saved', 2, 'delivered', (url, body) => {
      if (!url.includes('/api/routing/sample')) return;
      if (refuse) return { __status: 409, error: 'LUNA has no model yet.' };
      w.jobs.set('job2', { ...record(w.line(w.key)), id: 'job2', output: 'The second answer.', startedAt: Date.now() });
      return { ok: true, jobId: 'job2', delivered: { runId: 'run1', agentId: 'luna', reason: 'done' } };
    });
    await w.press(job);
    await w.type('#ws-run-input', 'For later');
    await w.win.openJob('job1');
    await w.settle();
    await w.press(again);
    assert.ok(w.$('.wfw-result'), 'the job is still on screen');
    assert.match(w.$('.wfw-result').textContent, /✕ LUNA has no model yet\./);
    assert.deepEqual([w.S.job.id, w.notes], ['job1', []]);
    refuse = false;
    await w.press(again);
    assert.equal(w.S.job.id, 'job2');
    assert.match(w.$('.wfw-result').textContent, /The second answer\./);
    assert.doesNotMatch(w.text(), /LUNA has no model yet/);
    await w.press(job);
    assert.equal(w.$('#ws-run-input').value, 'For later', 'sending an old job again leaves the Inbox alone');
  }

  // SCHEDULE THIS JOB, saved: the page says when, and keeps the way to the jobs and to a new one
  {
    const cron = { ok: true, enabled: true, armSet: true, jobs: [] };
    const w = workWindow({ globals: { SchedPicker: picker, WorkflowPanel: require('../frontend/app/workflowpanel') } });
    w.reply = (url, body) => {
      if (url.includes('/api/cron/preview')) return { ok: true, localNext: ['Mon 08:30'] };
      if (!url.endsWith('/api/cron')) return;
      if (body) cron.jobs.push({ ...body, id: 'c1', enabled: true, state: 'scheduled' });
      return body ? { ok: true, job: cron.jobs[0] } : cron;
    };
    w.key = w.save('Weekly triage', TASKS.slice(0, 1));
    w.jobs.set('job1', record(w.line(w.key)));
    await w.win.openJob('job1');
    await w.settle();
    await w.press('SCHEDULE THIS JOB');
    await w.type('#wfw-time', '30 8 * * 1-5');
    await wait(260);
    await w.press('SAVE SCHEDULE');
    assert.equal(cron.jobs[0].dockId, w.line(w.key).steps[0].id);
    assert.match(w.text(), /Scheduled · /);
    assert.deepEqual(named(w.keys()).slice(0, 5), [back, floor, edit, 'step', job]);
    await w.press('.wfw-send [data-act="newjob"]');
    DOES[job](w);
  }

  // nobody is shown the older list of workflows any more: what asks for it gets the Work list (work-one-list.test.js has the roads)
  {
    const w = await page('saved', 2, 'delivered');
    w.win.open({ view: 'list', job: null, step: null, more: true });
    await w.settle();
    assert.ok(w.S.view === 'strip' && !w.$('.wfw-row') && w.$('.ws-list [data-route="' + w.key + '"]'), w.text().slice(0, 200));
  }
  // one job, one word: the Work list, its run history, Results and the older job table (0.17 sweep A8)
  const HELD = { status: 'held', outcome: 'blocked', endedAt: null, output: '' };
  for (const [more, word, chip] of [[{}, 'Delivered', '✓ DELIVERED'], [HELD, 'Waiting for you', '⏸ WAITING FOR YOU'],
    [{ status: 'problem', outcome: 'stopped_short', output: '' }, 'Problem', '⚠ PROBLEM'], [{ status: 'problem', outcome: 'blocked', output: '' }, 'Blocked', 'BLOCKED'],
    [{ status: 'stopped', outcome: 'stopped', output: '' }, 'Stopped', 'STOPPED'], [{ status: 'interrupted', outcome: 'interrupted', output: '' }, 'Interrupted', 'INTERRUPTED'],
    [{ status: 'failed', outcome: 'failed', output: '' }, 'Didn’t run', 'DIDN’T RUN'], [{ status: 'problem', outcome: undefined, output: '' }, 'Problem', '⚠ PROBLEM'],
    [{ unapproved: 'nobody approved it' }, 'Needs review', 'NEEDS REVIEW'], [{ continuationIssue: {} }, 'Needs review', 'NEEDS REVIEW'],
    [{ status: 'stopped', outcome: 'stopped', stop: { code: 'station_fault', why: 'EPERM: operation not permitted, rename C:/x/line-jobs.json' } }, 'Interrupted', 'INTERRUPTED']]) {
    const w = workWindow({ globals: { SchedPicker: picker } });
    w.key = w.save('Weekly triage', TASKS, 'saved');
    w.jobs.set('job1', record(w.line(w.key), more));
    w.win.openHome(); await w.settle();
    const listed = w.$('[data-route="' + w.key + '"]').children.at(-1).textContent;
    await w.press('[data-route="' + w.key + '"]'); await w.press('[data-strip="options"]');
    const history = w.$('[data-history="job1"]').textContent.split(' · ').at(-1).split('›')[0] + '›';   // under it: the first line of the request
    w.win.openHome(); await w.settle(); await w.press('[data-strip="results"]');
    const result = w.$('.wh-byline')?.textContent || w.text();
    w.win.open({ view: 'line', line: w.key, job: null, step: null, more: false }); await w.settle();
    assert.deepEqual([listed, history, w.$('.wfw-jobrow .wfw-st').textContent], [word + ' ›', word + ' ›', chip], JSON.stringify(more));
    assert.ok(result.includes(word), JSON.stringify(more) + ' in Results: ' + result.slice(0, 300));
  }
  // what a job cost, in the words a schedule's history uses (0.17 sweep F10): never "$0.0000" for a sign-in plan or an unsettled spend
  for (const [bills, usd, words] of [[[{ unmetered: true }, { unmetered: true }], 0, ['subscription', 'subscription', 'subscription']],
    [[{ spendUnknown: true }, { unmetered: true }], 0, ['spend unknown', 'subscription', 'spend unknown']],
    [[{ spendUnknown: true }, { usd: 0.2 }], 0.2, ['at least $0.20', '$0.20', 'spend unknown']],
    [[{ usd: 0.1 }, { unmetered: true }], 0.1, ['$0.10', 'subscription', '$0.10']], [[{}, {}], 0, ['$0.0000', '$0.0000', '$0.0000']]]) {
    const w = workWindow({ globals: { SchedPicker: picker } });
    w.key = w.save('Weekly triage', TASKS, 'saved');
    const job = record(w.line(w.key), { usd });
    job.runs.forEach((r, i) => Object.assign(r, bills[i]));
    w.jobs.set('job1', job);
    await w.win.openJob('job1'); await w.settle();
    const page = w.$('.wfw-result').textContent, steps = w.keys('.wf-step-out .src');
    assert.deepEqual([page.match(/2 steps · (.*?) · /)?.[1], ...steps], words, JSON.stringify(bills));
  }
  console.log('PASS work-job-page');
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
