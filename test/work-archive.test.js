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
    assert.ok(w.keys().includes('Sure? Delete'), w.keys().join(' | '));
    await w.press('Sure? Delete');
    assert.equal(w.row(), undefined); assert.ok(w.row(w.other), 'only this one');
    assert.match(w.text(), /Deleted “Weekly digest”\. Its results are still in Work\./);
    await w.press('Undo');
    assert.equal(JSON.stringify(w.row()), row, 'the same workflow, still archived');
    assert.equal(w.line(), '▾ hide archived');
    await w.press('Delete'); await w.press('Sure? Delete');
    assert.ok(w.st.undo().ok !== false && w.row(), 'Undo in Build knows it too');
  },
  async 'a workflow with a schedule or an unfinished job is not deleted, and the page says why'() {
    for (const [reply, jobs, says] of [
      [{ jobs: [{ id: 'c1', dockId: 'KEY_d0', enabled: true, state: 'scheduled', schedule: { kind: 'cron' } }] }, [], /Remove this workflow’s schedule before deleting it\./],
      [{ __status: 500 }, [], /Couldn’t check schedules\. Try again\./],
      // the station lost its list of schedules and says so beside an empty one: nothing is known (12-24)
      [{ jobs: [], degraded: { since: 1 } }, [], /Your saved schedules can’t be read, so one may still start this workflow\. Open Schedules to recover them\./],
      [{ jobs: [] }, [{ status: 'held' }], /A job of this workflow is not finished\. Finish or stop it first\./]]) {
      const w = await start();
      jobs.forEach((j, i) => w.jobs.set('job-' + i, { id: 'job-' + i, line: w.key, name: 'Weekly digest', startedAt: 1, runs: [], stages: [], ...j }));
      const cron = JSON.parse(JSON.stringify(reply).replace('KEY', w.key));
      w.reply = url => url.includes('/api/cron') ? cron : null;
      w.win.openHome(); await w.settle();
      await w.press('[data-strip="archived"]'); await w.press('Delete'); await w.press('Sure? Delete');
      assert.ok(w.row(), 'still there'); assert.match(w.text(), says);
      assert.ok(w.keys().includes('Bring back'));
    }
  },
  async 'a workflow is not archived either while its schedules cannot be known'() {
    const w = await start(); await w.press('[data-strip="archived"]'); await w.press('Bring back');
    w.reply = url => url.includes('/api/cron') ? { jobs: [], degraded: { since: 1 } } : null;
    await w.archive(w.key);
    assert.equal(w.row().mode, 'saved', 'it stays'); assert.match(w.text(), /Open Schedules to recover them\./);
    w.reply = null; await w.archive(w.key); assert.equal(w.row().mode, 'archived', 'and goes once the list can be read');
  },
  // F7: the page was drawn anew and nobody had the keyboard
  async 'the keyboard stays in the archived list'() {
    const at = w => { const n = w.doc.activeElement; return !n ? 'nobody' : n.dataset.doom || n.dataset.strip || n.tagName; };
    const w = await start(); let due = { jobs: [] }; w.reply = url => url.includes('/api/cron') ? due : null;
    await w.press('[data-strip="archived"]'); const del = async () => { for (let i = 0; i < 2; i++) { w.$('[data-doom]').focus(); await w.press('[data-doom]'); } };
    await del(); assert.equal(at(w), 'undo-delete'); await w.press('Undo'); assert.equal(at(w), w.key, 'after Undo');
    due = { __status: 500 }; await del(); assert.match(w.text(), /Couldn’t check schedules/); assert.equal(at(w), w.key, 'after a refusal');
    // the question runs out: only whoever still stood on that key gets it back (a short wait ends inside settle(), as in the helper's own clock)
    const timers = []; w.ctx.setTimeout = (f, ms, ...a) => ms === 5000 ? timers.push(f) : ms > 50 ? setTimeout(f, ms, ...a) : setImmediate(f, ...a); w.ctx.clearTimeout = clearTimeout;
    await w.press('[data-doom]'); assert.ok(w.keys().includes('Sure? Delete')); timers.pop()(); await w.settle(); await new Promise(r => setTimeout(r, 5)); await w.settle();
    assert.ok(!w.keys().includes('Sure? Delete')); assert.equal(at(w), w.key, 'when the question runs out');
    const key = w.$('[data-doom]'); assert.equal(key.textContent, 'Delete'); assert.ok(!key.classList.contains('armed') && !key.getAttribute('aria-label')); assert.equal(w.doc.activeElement, key);
    for (const q of ['[data-strip="new"]', '[data-bring]', '[data-strip="archived"]']) {
      await w.press('[data-doom]'); assert.ok(w.keys().includes('Sure? Delete')); w.$(q).focus(); timers.pop()(); await w.settle();
      assert.ok(!w.keys().includes('Sure? Delete')); assert.ok(w.$(q) && w.doc.activeElement === w.$(q), 'whoever is elsewhere stays there: ' + q);
    }
    await w.press('[data-doom]'); assert.ok(w.keys().includes('Sure? Delete') && w.row(), 'the next press asks again, and deletes nothing');
  },
  // W23: the yes was for a name on a key, so a workflow changed, or started, since then went with it
  async 'the second press deletes only the workflow that was shown, as it was shown, after fresh checks'() {
    const change = (w, mode, more = {}) => {
      const R = w.ctx.WorkRoutes, was = R.rows(w.st, w.env.Pipeline).find(r => r.id === w.key);
      assert.ok(R.change(w.st, w.env, { ...was, ...more, routeVersion: JSON.stringify(was) }, mode, w.key).ok);
    };
    const replaced = w => { change(w, 'saved'); change(w, 'saved', { name: 'Quarterly plan', tasks: w.row().tasks.map(t => ({ ...t, text: 'Draft the budget.' })) }); change(w, 'archived'); };
    const running = w => w.jobs.set('job', { id: 'job', line: w.key, name: 'x', status: 'running', startedAt: 1, runs: [], stages: [] });
    const CHANGED = /This workflow changed\. Look at it again first\./, doom = w => '[data-doom="' + w.key + '"]';
    for (const [what, { before, during, jobs }, says] of [
      ['changed between the presses', { before: replaced }, CHANGED],
      ['changed during the check', { during: replaced }, CHANGED],
      ['brought back during the check', { during: w => change(w, 'saved') }, CHANGED],
      ['a job started during the check', { during: running }, /A job of this workflow is not finished/],
      ['the jobs could not be read', { jobs: { __status: 503 } }, /Couldn’t check this workflow’s jobs, so nothing was deleted\. Try again\./],
      ['the window was closed during the check', { during: w => w.close() }, null],
      ['closed and opened again during the check', { during: async w => { w.close(); w.win.openHome(); await w.settle(); } }, null],
      ['another page was opened during the check', { during: w => w.press('[data-route="' + w.other + '"]') }, null]]) {
      const w = await start(); await w.press('[data-strip="archived"]'); await w.press('Delete');
      let go; const wait = new Promise(done => { go = done; });
      w.reply = url => url.includes('/api/cron') ? wait : url.includes('/api/line-jobs?line=') && jobs || null;
      before?.(w); await w.press(doom(w));
      if (!before) assert.equal(w.$(doom(w)).textContent, 'Checking…', what);
      await during?.(w); go({ ok: true, jobs: [] }); await w.settle();
      assert.ok(w.row(), what + ': it is still there'); assert.ok(w.row(w.other));
      if (says) assert.match(w.text(), says, what); assert.doesNotMatch(w.text(), /Deleted/, what);
      w.reply = null; w.close(); w.win.openHome(); await w.settle();
      assert.ok(!w.$(doom(w)) || w.$(doom(w)).textContent === 'Delete', what + ': no question is left open');
    }
    // closing, leaving for another page and folding the archive away each end the question
    for (const leave of [w => w.close(), w => w.press('[data-route="' + w.other + '"]'), async w => { await w.press('[data-strip="archived"]'); await w.press('[data-strip="archived"]'); }]) {
      const w = await start(); await w.press('[data-strip="archived"]'); await w.press('Delete'); await leave(w);
      w.win.openHome(); await w.settle(); assert.equal(w.$(doom(w)).textContent, 'Delete');
      await w.press(doom(w)); assert.ok(w.row(), 'the next press asks again');
      await w.press(doom(w)); assert.equal(w.row(), undefined, 'and then it goes'); await w.press('Undo'); assert.equal(w.row().mode, 'archived');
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
