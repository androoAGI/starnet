'use strict';
/* node test/work-one-list.test.js: WORK has one list, and opening a workflow leaves the crew whole (0.17.0 release hold, W5 and W6,
   12-24).

   The window still held the list of 0.16.0 and drew it whenever nothing else was named: ‹ WORK from Tasks after the window was
   closed, an OUTBOX on no workflow, a page whose workflow is gone, CANCEL. And a workflow that stands on the floor chose its room for
   the whole station, so the agents of every other room left the crew list. Real window, real Work view (test/helpers/work-window.js). */
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const workWindow = require('./helpers/work-window');

const TASKS = [{ aid: 'orion', text: 'Summarize the notes.' }, { aid: 'luna', text: 'Polish the summary.' }];
const OLD = /Your workflows|ALL WORKFLOWS|NEW WORKFLOW|OPEN INBOX|SEND A JOB|READY TO RUN/;
async function start(kinds = ['save', 'place']) {
  const w = workWindow(); w.pickedRoom = null;
  w.made = kinds.map((k, i) => w[k]('Weekly ' + i, TASKS));
  w.home = where => {
    assert.ok(w.$('.ws-directory-toolbar') && w.keys().includes('+ New workflow'), where + ': the Work list: ' + w.text().slice(0, 200));
    for (const key of w.made) assert.ok(w.$('.ws-list [data-route="' + key + '"]'), where + ': every workflow is on it');
    assert.doesNotMatch(w.text(), OLD, where);
    assert.ok(w.win.stripOpen(), where + ': and its keys answer');
  };
  // the way back from Tasks, Files and Automations: the window is mounted again as it was left (stationui.js navigateWork)
  w.back = async () => { w.ctx.StationUI.openTerm('workflows'); w.win.returned?.(); await w.settle(); };
  return w;
}

const tests = {
  async '‹ WORK after the window was closed'() {
    for (const from of ['the list', 'a workflow', 'an empty new workflow', 'results']) {
      const w = await start();
      w.win.openHome(); await w.settle();
      if (from === 'a workflow') await w.press('[data-route="' + w.made[0] + '"]');
      if (from === 'an empty new workflow') await w.press('+ New workflow');
      if (from === 'results') await w.press('Results');
      w.close(); await w.back();
      w.home(from);
      await w.press('[data-route="' + w.made[1] + '"]');
      assert.ok(w.$('#ws-purpose') || w.$('.ws-output'), from + ': a row opens');
    }
  },
  async 'the window opened with no page named, on a station with and without workflows'() {
    const w = await start(); await w.back(); w.home('first open');
    const none = await start([]); await none.back(); none.home('nothing made yet');
    assert.match(none.text(), /Choose New workflow/);
  },
  async 'an OUTBOX on no workflow, and a request for the old pages'() {
    const w = await start(); w.win.openOutbox('nothing'); await w.settle();
    w.home('OUTBOX'); assert.match(w.notes.join(), /isn’t at the end of a workflow/);
    for (const view of ['list', 'new']) { const x = await start(); x.win.open({ view, job: null, step: null, more: true }); await x.settle(); x.home(view); }
  },
  async 'a page whose workflow was taken away'() {
    const w = await start(['save']); const key = w.made[0];
    w.win.open({ view: 'line', line: key, job: null, step: null, msg: null }); await w.settle();
    assert.doesNotMatch(w.text(), /Your workflows/);
    w.st.setWorkflows([], true); w.made = []; await w.settle(); await w.settle();
    w.win.open(); await w.settle();
    w.home('gone');
  },
  async 'unsaved words are still there on the way back'() {
    const w = await start(); w.win.openHome(); await w.settle();
    await w.press('+ New workflow'); await w.type('#ws-purpose', 'Read the harbor log.');
    w.close(); await w.back();
    assert.ok(w.$('[data-resume]'), w.text().slice(0, 200));
    await w.press('[data-resume]');
    assert.equal(w.$('#ws-purpose').value, 'Read the harbor log.');
  },
  // roomscope.js itself: the room is chosen only when one was chosen before
  async 'a workflow on the floor moves the camera, never the crew list'() {
    const src = fs.readFileSync(path.join(__dirname, '../frontend/app/roomscope.js'), 'utf8'), { fnBody } = require('./_fnbody');
    const at = async (active, strip, many = true) => {
      const did = [], ctx = vm.createContext({ setTimeout() {}, Map, activeRoom: active, locator: null, currentStation: () => ({ propById: id => ({ id, x: 1, y: 1 }), roomAt: () => 'lab' }),
        rooms: () => many ? [{ id: 'bridge' }, { id: 'lab' }] : [{ id: 'lab' }], World: { frameReviewRoom: r => did.push('camera ' + r) }, WorkflowsWindow: { stripOpen: () => strip } });
      ctx.setRoom = r => { did.push('crew ' + r); ctx.activeRoom = many ? r : null; };
      assert.equal(vm.runInContext('(' + fnBody(src, 'function showLine(line, watching)') + ')', ctx)({ intakeId: 'in', steps: [{ id: 'a' }, { id: 'b' }], outboxes: [] }, true), true);
      return did;
    };
    for (const strip of [true, false]) {
      assert.deepEqual(await at(null, strip), ['camera lab'], 'every room is showing');
      assert.deepEqual((await at('bridge', strip))[0], 'crew lab', 'another room is chosen: the workflow’s room takes its place');
      assert.deepEqual(await at(null, strip, false), ['camera lab'], 'a station of one room');
    }
  }
};
(async () => {
  let bad = 0;
  for (const [name, fn] of Object.entries(tests)) {
    try { await fn(); } catch (e) { bad++; console.log('FAIL ' + name + ': ' + (e.stack || e).split('\n').slice(0, 4).join('\n')); }
  }
  console.log(bad ? bad + ' of ' + Object.keys(tests).length + ' failed' : 'PASS work-one-list (' + Object.keys(tests).length + ')');
  process.exit(bad ? 1 : 0);
})();
