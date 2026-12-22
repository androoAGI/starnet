'use strict';
/* test/work-unsaved-listed.test.js: every word typed in Work has a row in its list until it is saved, sent or cleared
   (2026-12-21, review B1, second round).

   The list leaves out finished one-time workflows. The next request typed into the Inbox of one, or a step changed in it, was still
   held, but the list said "No saved workflows yet" and nothing led back to the words. Real window, real Work view, real station. */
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
async function finished() {
  const w = start('save', 'past');
  w.jobs.set('job1', { id: 'job1', line: w.key, name: 'Weekly digest', text: 'The notes', inputStatus: 'full', status: 'delivered', outcome: 'delivered', startedAt: 1, endedAt: 2, output: 'Answer',
    streamId: 's1', runs: w.line(w.key).steps.map((s, i) => ({ agentId: s.agentId, runId: 'run' + i, dockId: s.id, reason: 'done' })).reverse() });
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
    await w.press('[data-pos="1"]');
    assert.equal(w.$('#ws-purpose').value, 'Write three bullets.');
  }
  console.log('PASS work-unsaved-listed');
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
