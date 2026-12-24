'use strict';
/* node test/work-page-words.test.js: what a workflow's own page says and offers (0.17.0 release hold, W8 and W10 to W21, 12-24).
   Real window, real Work view, real station (test/helpers/work-window.js). */
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const workWindow = require('./helpers/work-window');

const TASKS = [{ aid: 'orion', text: 'Summarize the notes.' }, { aid: 'luna', text: 'Polish the summary.' }];
globalThis.Friendly = require('../frontend/app/friendlyerror.js');   // the page's words for a provider's error
async function start({ kind = 'save', tasks = TASKS, ...opts } = {}) {
  const w = workWindow(opts);
  w.pickedRoom = null;
  w.key = w[kind]('Weekly digest', tasks);
  w.open = async () => { w.win.openHome(); await w.settle(); await w.press('[data-route="' + w.key + '"]'); };
  // a line from the Build Library, with roles: a review loop (build_test) or a straight one (research_line)
  w.shelf = (id, crew = []) => {
    for (let y = 0; y < 60; y++) for (let x = 0; x < 90; x++) {
      const was = w.win._floor().lines.map(l => l.key);
      if (!w.env.LineEdit.placeBlueprint(w.st, id, { x, y }).ok) continue;
      const l = w.win._floor().lines.find(l => !was.includes(l.key));
      l.steps.forEach((s, i) => { if (crew[i]) { w.st.assignPropAgent(s.id, crew[i]); w.st.setPropBrief(s.id, 'Do part ' + (i + 1) + '.'); } });
      return l.key;
    }
    throw Error('no space for ' + id);
  };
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
  },
  // W13: after Stop the page showed step 1 again, with the raw word "cancelled" over a face and no sentence
  async 'a run that did not deliver says how it ended, where, how long and at what cost, once, with Run again'() {
    for (const [end, says, tile] of [
      [{ status: 'stopped', error: 'LUNA was stopped', stop: { code: 'stopped', why: 'LUNA was stopped' }, ends: ['done', 'cancelled'] }, 'Last run stopped at step 2 of 2 · 1m 12s · $0.0090', 'Stopped'],
      [{ status: 'problem', error: 'LUNA failed: something odd', stop: { code: 'stage_failed', why: 'LUNA failed: something odd' }, ends: ['done', 'error'] }, 'Last run failed at step 2 of 2 · 1m 12s · $0.0090', 'Failed'],
      [{ status: 'problem', error: 'LUNA ran out of turns', stop: { code: 'stage_incomplete', why: 'x' }, ends: ['done', 'max_iters'] }, 'Last run ended at step 2 of 2: step limit · 1m 12s · $0.0090', 'Step limit'],
      [{ status: 'failed', error: 'the floor has a fault', ends: [] }, 'Last run didn’t start · 1m 12s', ''],
      [{ status: 'problem', error: 'LUNA failed: openrouter http 400 — Provider returned error', ends: ['done', 'error'] }, 'Last run failed at step 2 of 2 · 1m 12s · $0.0090', 'Failed']]) {
      const w = await start(), steps = w.line(w.key).steps, { ends, ...rest } = end;
      let done; w.reply = url => url.endsWith('/api/routing/sample') ? new Promise(go => { done = go; }) : null;
      await w.open(); await w.press('[data-strip="run"]'); await w.type('#ws-run-input', 'Notes about the harbor.'); await w.press('[data-strip="start-run"]');
      w.jobs.set('job-1', { id: 'job-1', line: w.key, name: 'Weekly digest', text: 'Notes about the harbor.', entry: 'sample', streamId: 's1', startedAt: 1000000, endedAt: 1072000, output: '', usd: ends.length ? .009 : 0, notes: [], ...rest,
        runs: ends.map((reason, i) => ({ runId: 'r' + i, dockId: steps[i].id, agentId: steps[i].agentId, reason })).reverse() });
      done({ ok: false, jobId: 'job-1' }); await w.settle();
      assert.ok(w.foot().startsWith(says), rest.status + ': ' + w.foot());
      assert.equal(w.text().split(says).length, 2, 'said once');
      assert.equal(w.keys().filter(k => k === 'Run again').length, 1);
      const small = w.$('.ws-tile[data-pos="1"] small')?.textContent || '';
      assert.equal(small, tile); assert.doesNotMatch(w.text(), /cancelled|max_iters/);
      if (ends.length) assert.equal(w.$('.ws-tile[data-pos="1"]').getAttribute('aria-pressed'), 'true', 'the step it ended at is open');
      assert.equal(!!w.alert(), rest.status !== 'stopped', 'a stop is no fault: ' + w.alert());
      if (/http 400/.test(rest.error)) assert.equal(w.alert(), 'LUNA could not finish. The AI provider answered with an error: openrouter http 400 — Provider returned error.');
      await w.press('.ws-tile[data-pos="0"]');
      assert.ok(w.foot().startsWith(says) && w.keys().includes('Run again'), 'still there on another step');
    }
  },
  // W21: time and cost of a finished run were three presses away
  async 'a delivered result has its time and cost under it, and nothing about a run that never ended'() {
    const w = await start(), steps = w.line(w.key).steps;
    w.jobs.set('job-1', { id: 'job-1', line: w.key, name: 'Weekly digest', text: 'Notes.', entry: 'sample', streamId: 's1', status: 'delivered', outcome: 'delivered', startedAt: 1000000, endedAt: 1085000, output: 'The brief.', usd: .009, notes: [],
      runs: ['done', 'done'].map((reason, i) => ({ runId: 'r' + i, dockId: steps[i].id, agentId: steps[i].agentId, reason, outcome: 'succeeded' })).reverse() });
    await w.open();
    assert.match(w.text(), /The brief\./); assert.equal(w.$('.ws-spent')?.textContent, '1m 25s · $0.0090');
    await w.press('[data-strip="final"]'); assert.equal(w.$('.ws-spent')?.textContent, '1m 25s · $0.0090');
    await w.press('.ws-tile[data-pos="0"]'); assert.equal(w.$('.ws-spent'), null, 'one step is not the whole run');
    assert.doesNotMatch(w.foot(), /Last run/);
  },
  // W15: five boxes with a name each, and nowhere what each step is there for
  async 'the role of a step is in its hover tip and in the opened step, and the tile itself is unchanged'() {
    const w = await start(); w.key = w.shelf('research_line', ['orion', 'luna']); await w.open();
    const tile = i => w.$('.ws-tile[data-pos="' + i + '"]');
    assert.deepEqual([tile(0).getAttribute('title'), tile(1).getAttribute('title')], ['ORION · Researcher', 'LUNA · Writer']);
    assert.match(tile(0).getAttribute('aria-label'), /^Step 1 · Researcher · ORION/i);
    assert.equal(tile(0).textContent.replace(/\s+/g, ''), '1ORION', 'number, face and name, as before');
    assert.match(w.$('.ws-current').textContent, /1 · ORION.*Researcher · Passes to LUNA/i);
    await w.press('.ws-tile[data-pos="1"]'); assert.match(w.$('.ws-current').textContent, /2 · LUNA.*Writer · /i);
    const own = await start(); await own.open();   // made in Work: no role to name
    assert.doesNotMatch(own.$('.ws-current').textContent, /generalist/i); assert.ok(!own.$('.ws-tile[data-pos="0"]').getAttribute('title'));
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
