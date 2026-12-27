'use strict';
/* node test/work-activity-live.test.js: Work > All automations follows the station while it stands open (12-24).
   It read the emergency stop once: after RESUME AUTOMATION in the top bar every row went on saying "Emergency stop", and a stop
   pressed while the page was open was never shown. Real window and Work view (test/helpers/work-window.js); the clock is ours. */
const assert = require('node:assert/strict');
const workWindow = require('./helpers/work-window');
(async () => {
  const waits = [], w = workWindow({ scripts: ['workactivity'], globals: { setTimeout: (f, ms, ...a) => ms > 1000 ? waits.push({ f, ms }) : ms > 50 ? setTimeout(f, ms, ...a) : setImmediate(f, ...a) } });
  w.pickedRoom = null; w.save('Weekly digest', [{ aid: 'orion', text: 'Summarize the notes.' }]);
  let halted = true, asked = 0, down = false;
  w.reply = url => /\/api\/(cron|loops)/.test(url) ? (asked++, down ? { __status: 503 } : { enabled: true, armed: true, halted, jobs: [{ id: 'c1', name: 'Morning news', enabled: true, state: 'scheduled', schedule: { kind: 'cron' }, nextFireAt: Date.now() + 9e6 }],
    loops: [{ id: 'g1', name: 'Tidy up', state: 'waiting', pendingCount: 0 }] }) : null;
  const rows = () => w.$('.ws-strip').querySelectorAll('[data-record]').map(n => n.textContent), beat = async () => { assert.equal(waits.length, 1, 'one look is planned'); waits.shift().f(); await w.settle(); };
  w.win.openHome(); await w.settle(); await w.press('[data-strip="activity"]'); await w.settle();
  assert.match(w.text(), /Emergency stop is on\./); assert.ok(rows().every(r => /Emergency stop/.test(r)), rows().join());
  assert.ok(waits[0].ms <= 5000, 'as often as the key in the top bar asks');
  const row = w.$('[data-record="c1"]'); row.focus(); await beat();
  assert.ok(w.$('[data-record="c1"]') === row, 'nothing changed: nothing is drawn');
  halted = false; await beat();
  assert.doesNotMatch(w.text(), /Emergency stop/, 'resumed beside the page: the page says so'); assert.match(w.text(), /Morning news.*Next /);
  assert.equal(w.doc.activeElement?.dataset.record, 'c1', 'the keyboard stays on its row');
  halted = true; await beat(); assert.match(w.text(), /Emergency stop is on\./, 'and stopped again');
  down = true; await beat(); assert.match(w.text(), /Couldn’t read schedules or goals\./, 'no answer is not an old answer');
  down = false; halted = false; await beat(); assert.match(w.text(), /Checked .*Open a job to review/);
  await w.press('[data-strip="home"]'); asked = 0; await beat();
  assert.equal(asked, 0, 'left: nothing is asked'); assert.equal(waits.length, 0, 'and no look is planned');
  await w.press('[data-strip="activity"]'); await w.settle(); w.close(); asked = 0; await beat();
  assert.deepEqual([asked, waits.length], [0, 0], 'the same when the window closes');
  console.log('PASS work-activity-live'); process.exit(0);
})().catch(e => { console.log('FAIL ' + (e.stack || e).split('\n').slice(0, 6).join('\n')); process.exit(1); });
