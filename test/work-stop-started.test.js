'use strict';
/* node test/work-stop-started.test.js: a job that a schedule, a trigger or another workflow started can be stopped on the page of
   its workflow (12-24). The page said only "In progress"; the way out was to find its schedule and switch that off.
   Real window and real Work view (test/helpers/work-window.js); the station's answers are fixtures. */
const assert = require('node:assert/strict');
const workWindow = require('./helpers/work-window');

async function start(more) {
  const w = workWindow(); w.pickedRoom = null;
  w.key = w.save('Weekly digest', [{ aid: 'orion', text: 'Summarize the notes.' }, { aid: 'luna', text: 'Polish the summary.' }]);
  const at = w.line(w.key).steps[0];
  w.jobs.set('job-1', { id: 'job-1', line: w.key, name: 'Weekly digest', text: 'Notes', inputStatus: 'full', status: 'running', startedAt: Date.now() - 9000, streamId: 's1', runs: [],
    stages: [{ runId: 'r1', agentId: 'orion', dockId: at.id, state: 'running' }], ...more });
  w.stops = () => w.posts.filter(p => p.url.includes('stop')).map(p => [p.url.replace(/^.*(?=\/api\/)/, ''), p.body]);
  w.win.openHome(); await w.settle(); await w.press('[data-route="' + w.key + '"]'); await w.settle();
  return w;
}
const tests = {
  async 'Stop is there for every kind of start, and stops exactly that job'() {
    for (const more of [{ entry: 'schedule' }, { entry: 'webhook' }, { entry: 'handoff', from: { line: 'p1', jobId: 'job-0', name: 'Other' } }]) {
      const w = await start(more), what = more.entry + ': ';
      assert.ok(w.keys().includes('Stop'), what + 'the key is there: ' + w.keys().join(' | '));
      assert.ok(!/In progress/.test(w.$('.ws-toolbar').textContent), what + 'in place of the words');
      w.reply = url => url.endsWith('/stop') ? { ok: true, stopRequested: true } : null;
      await w.press('Stop'); await w.settle();
      assert.deepEqual(w.stops(), [['/api/line-jobs/job-1/stop', {}]], what);
      assert.deepEqual(w.notes, [], what);
      Object.assign(w.jobs.get('job-1'), { status: 'stopped', endedAt: Date.now(), stages: undefined, error: 'you stopped this job' });
      w.win.openHome(); await w.settle(); await w.press('[data-route="' + w.key + '"]'); await w.settle();
      assert.ok(!w.keys().includes('Stop'), what + 'gone with the job');
    }
  },
  async 'a job started by hand is stopped as before'() {
    const w = await start({ entry: 'sample' });
    w.reply = url => url.endsWith('/stop') ? { ok: true, stopped: true } : null;
    await w.press('Stop'); assert.deepEqual(w.stops(), [['/api/routing/sample/stop', { jobId: 'job-1', line: w.key }]]);
  },
  async 'a stop the station did not carry out is said, and Stop stays'() {
    for (const [reply, says] of [[{ __status: 409, ok: false, error: 'This job has no live stop owner.' }, /The station did not stop this job\. Press Stop again\./], [null, /could not be reached/]]) {
      const w = await start({ entry: 'schedule' });
      w.reply = url => !url.endsWith('/stop') ? null : reply || Promise.reject(Error('offline'));
      await w.press('Stop'); await w.settle();
      assert.equal(w.notes.length, 1); assert.match(w.notes[0], says); assert.ok(w.keys().includes('Stop'));
    }
  }
};
(async () => {
  let bad = 0;
  for (const [name, fn] of Object.entries(tests)) {
    try { await fn(); } catch (e) { bad++; console.log('FAIL ' + name + ': ' + (e.stack || e).split('\n').slice(0, 5).join('\n')); }
  }
  console.log(bad ? bad + ' of ' + Object.keys(tests).length + ' failed' : 'PASS work-stop-started (' + Object.keys(tests).length + ')');
  process.exit(bad ? 1 : 0);
})();
