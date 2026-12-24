'use strict';
/* node test/work-archive.test.js: archived workflows keep a way back after the Undo line is gone, and one can be deleted as Build deletes a
   whole line (0.17.0 release hold, W4, 12-24). Real window, real Work view, real station (test/helpers/work-window.js). */
const assert = require('node:assert/strict');
const workWindow = require('./helpers/work-window');

async function start() {
  const w = workWindow();
  w.pickedRoom = null;
  w.key = w.save('Weekly digest', [{ aid: 'orion', text: 'Summarize the notes.' }, { aid: 'luna', text: 'Polish the summary.' }]);
  w.other = w.save('Daily list', [{ aid: 'luna', text: 'List the open points.' }]);
  w.row = (id = w.key) => w.st.doc().meta.workflows.find(r => r.id === id);
  w.line = () => w.$('[data-strip="archived"]')?.textContent || '';
  w.archive = async id => { w.win.openHome(); await w.settle(); await w.press('[data-route="' + id + '"]'); await w.press('[data-strip="options"]'); await w.press('Archive workflow'); };
  // the Undo line belongs to the last archived one: saving another workflow, or a new start of the app, takes it away
  await w.archive(w.key); await w.archive(w.other); await w.press('Undo');
  w.win.openHome(); await w.settle();
  assert.equal(w.row().mode, 'archived'); assert.equal(w.row(w.other).mode, 'saved');
  assert.ok(!w.keys().includes('Undo') && !w.$('[data-route="' + w.key + '"]'), 'no road to it but the archive');
  return w;
}
const tests = {
  async 'one quiet line opens the archive, and Bring back returns the workflow as it was'() {
    const w = await start(), before = { ...w.row(), mode: 'saved' };
    assert.equal(w.line(), '▸ 1 archived', w.text());
    assert.ok(!w.$('.ws-old'), 'closed until asked');
    await w.press('[data-strip="archived"]');
    assert.equal(w.line(), '▾ hide archived');
    assert.match(w.$('.ws-old').textContent, /Weekly digest.*ORION → LUNA.*Bring back.*Delete/i);
    await w.press('Bring back');
    assert.equal(JSON.stringify({ ...w.row() }, Object.keys(before).sort()), JSON.stringify(before, Object.keys(before).sort()));
    assert.match(w.text(), /Weekly digest|WORKFLOW ROOM|Workflow room/i, 'its own page is open');
    w.win.openHome(); await w.settle();
    assert.ok(w.$('[data-route="' + w.key + '"]'), 'it is in the list again'); assert.equal(w.line(), '', 'and no archive line is left');
  },
  async 'Delete names the workflow on the second press, and Undo puts it back'() {
    const w = await start(), row = JSON.stringify(w.row());
    await w.press('[data-strip="archived"]'); await w.press('Delete');
    assert.ok(w.row(), 'the first press deletes nothing');
    assert.ok(w.keys().includes('Delete “Weekly digest”?'), w.keys().join(' | '));
    await w.press('Delete “Weekly digest”?');
    assert.equal(w.row(), undefined); assert.ok(w.row(w.other), 'only this one');
    assert.match(w.text(), /Deleted “Weekly digest”\. Its results are still in Work\./);
    await w.press('Undo');
    assert.equal(JSON.stringify(w.row()), row, 'the same workflow, still archived');
    assert.equal(w.line(), '▾ hide archived');
    await w.press('Delete'); await w.press('Delete “Weekly digest”?');
    assert.ok(w.st.undo().ok !== false && w.row(), 'Undo in Build knows it too');
  },
  async 'a workflow with a schedule or an unfinished job is not deleted, and the page says why'() {
    for (const [reply, jobs, says] of [
      [{ jobs: [{ id: 'c1', dockId: 'KEY_d0', enabled: true, state: 'scheduled', schedule: { kind: 'cron' } }] }, [], /Remove this workflow’s schedule before deleting it\./],
      [{ __status: 500 }, [], /Couldn’t check schedules\. Try again\./],
      [{ jobs: [] }, [{ status: 'held' }], /A job of this workflow is not finished\. Finish or stop it first\./]]) {
      const w = await start();
      jobs.forEach((j, i) => w.jobs.set('job-' + i, { id: 'job-' + i, line: w.key, name: 'Weekly digest', startedAt: 1, runs: [], stages: [], ...j }));
      const cron = JSON.parse(JSON.stringify(reply).replace('KEY', w.key));
      w.reply = url => url.includes('/api/cron') ? cron : null;
      w.win.openHome(); await w.settle();
      await w.press('[data-strip="archived"]'); await w.press('Delete'); await w.press('Delete “Weekly digest”?');
      assert.ok(w.row(), 'still there'); assert.match(w.text(), says);
      assert.ok(w.keys().includes('Bring back'));
    }
  }
};
(async () => {
  let bad = 0;
  for (const [name, fn] of Object.entries(tests)) {
    try { await fn(); } catch (e) { bad++; console.log('FAIL ' + name + ': ' + (e.stack || e).split('\n').slice(0, 5).join('\n')); }
  }
  console.log(bad ? bad + ' of ' + Object.keys(tests).length + ' failed' : 'PASS work-archive (' + Object.keys(tests).length + ')');
  process.exit(bad ? 1 : 0);
})();
