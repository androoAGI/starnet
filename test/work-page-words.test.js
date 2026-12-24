'use strict';
/* node test/work-page-words.test.js: what a workflow's own page says and offers (0.17.0 release hold, W8 and W10 to W21, 12-24).
   Real window, real Work view, real station (test/helpers/work-window.js). */
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const workWindow = require('./helpers/work-window');

const TASKS = [{ aid: 'orion', text: 'Summarize the notes.' }, { aid: 'luna', text: 'Polish the summary.' }];
async function start({ kind = 'save', tasks = TASKS, ...opts } = {}) {
  const w = workWindow(opts);
  w.pickedRoom = null;
  w.key = w[kind]('Weekly digest', tasks);
  w.open = async () => { w.win.openHome(); await w.settle(); await w.press('[data-route="' + w.key + '"]'); };
  w.alert = () => w.$('[role="alert"]')?.textContent || '';
  w.foot = () => w.$('footer')?.textContent || '';
  return w;
}

const tests = {
  // W8: any warning took the whole last line of the page away, with the keys in it
  async 'a warning leaves the keys at the foot of the page'() {
    const undo = { create: () => ({ canUndo: () => true, undo() {}, html: () => '', wire() {}, click: () => false, reset() {}, holds: () => false }) };
    const apps = { create: () => ({ pending: () => false, picker: () => '', result: () => '', close() {}, click() {}, target: () => '<button data-work-app="target">When done…</button>' }) };
    for (const [what, more, has] of [
      ['Undo of a coached step', { globals: { ImproveCommit: undo } }, /Undo/],
      ['the app its results go to', { globals: { AppsUI: {}, WorkflowApps: apps } }, /When done…/]]) {
      const w = await start(more);
      await w.open();
      assert.match(w.foot(), has, what + ' is there: ' + w.text().slice(-200));
      w.reply = url => url.includes('/api/cron') ? { __status: 500 } : null;
      await w.press('[data-strip="options"]'); await w.press('Archive workflow');
      assert.match(w.alert(), /Couldn’t check schedules\. Try again\./);
      assert.match(w.foot(), has, what + ' stays beside the warning');
      assert.doesNotMatch(w.foot(), /Couldn’t check/, 'the warning is said once');
    }
    // a save nobody confirmed, then another warning: the way to ask again stays, with its reason
    const w = await start(); await w.open();
    w.reply = url => url.includes('/api/save') ? { ok: true, save: { station: null } } : null;
    await w.press('Instructions'); await w.type('#ws-purpose', 'Summarize the notes in five bullets.'); await w.press('Save changes');
    assert.match(w.foot(), /Save unconfirmed\. Keep this window open\.Check again/);
    w.reply = url => url.includes('/api/save') ? { ok: true, save: { station: null } } : url.includes('/api/cron') ? { __status: 500 } : null;
    await w.press('[data-strip="options"]'); await w.press('Archive workflow');
    assert.match(w.alert(), /Couldn’t check schedules/);
    assert.match(w.foot(), /Save unconfirmed\. Keep this window open\.Check again/, 'still there: ' + w.foot());
  },
  // W12: the time beside the working step stood still between two steps, so a long step looked stuck
  async 'the time of the working step counts on, also when nothing else changes'() {
    for (const kind of ['save', 'place']) {
      let forMs = 6000;
      const w = await start({ kind, globals: { World: { syncPlan: () => Promise.resolve({ errors: [] }), bayLive: () => ({ state: 'working', agentId: 'orion', forMs }) } } });
      w.reply = url => url.endsWith('/api/routing/sample') ? new Promise(() => {}) : null;
      await w.open(); await w.press(w.$('[data-strip="run"]') ? '[data-strip="run"]' : '[data-strip="inbox"]');
      if (w.$('[data-strip="start-run"]')) await w.press('[data-strip="start-run"]');
      assert.match(w.foot(), /Step 1 of 2 · ORION is working · 6s/i, w.foot());
      const page = w.$('.ws-strip'), clock = w.$('footer [role="status"]');
      forMs = 65000; await new Promise(done => setTimeout(done, 1300));
      assert.match(w.foot(), /ORION is working · 1m 05s/i, kind + ': ' + w.foot());
      assert.ok(w.$('.ws-strip') === page && w.$('footer [role="status"]') === clock, 'the page was not drawn again for it');
      assert.equal(clock.getAttribute('aria-live'), 'off', 'and a screen reader is not told every second');
      w.win.close?.();
    }
  }
};
(async () => {
  let bad = 0;
  for (const [name, fn] of Object.entries(tests)) {
    try { await fn(); } catch (e) { bad++; console.log('FAIL ' + name + ': ' + (e.stack || e).split('\n').slice(0, 4).join('\n')); }
  }
  console.log(bad ? bad + ' of ' + Object.keys(tests).length + ' failed' : 'PASS work-page-words (' + Object.keys(tests).length + ')');
  process.exit(bad ? 1 : 0);
})();
