/* node test/work-starts-live.test.js — WORK'S OWN LIST FOLLOWS THE EMERGENCY STOP (0.17 hold, r5work-2). The line under a workflow says when it
   starts. It was read once, when the window opened: stopped from a chat it went on promising the next run, resumed it went on saying stopped. */
'use strict';
const A = require('./_assert.js');
const fs = require('node:fs'), path = require('node:path');
const { functionSourceIn } = require('./helpers/source.js');
const src = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'app', 'windows', 'workflows.js'), 'utf8').replace(/\r\n/g, '\n');
const said = (/  const startsSaid = .*\n/.exec(src) || [''])[0], fn = functionSourceIn(src, 'followStarts') || 'function followStarts() {}';

(async () => {
  let hear = null, drawn = 0, asked = 0, live = true, stopped = 0, server;
  const cron = (over, job) => Object.assign({ enabled: true, halted: false, jobs: [Object.assign({ id: 'j1', enabled: true, nextFireAt: '2026-12-25T21:30:00.000Z', scheduleDisplay: 'cron 30 16 * * 5' }, job)] }, over);
  let facts = { cron: cron() }; server = cron();
  const start = new Function('QuerySpine', 'World', 'alive', 'stopTimers', 'schedule', 'ownTimers', 'let stopStarts = null;\n' + said + fn + '\nreturn followStarts;')(
    { subscribe: (key, f, o) => { A.eq([key, o.refresh], ['cron', false], 'it listens to the read the page already makes'); hear = f; return () => {}; } },
    { startFacts: () => facts, pollFeed: async () => { asked++; facts = { cron: server }; } }, () => live, () => { stopped++; }, () => { drawn++; }, () => {});
  const tell = async data => { server = data; if (hear) hear({ data }); await new Promise(r => setImmediate(r)); };
  start(); start();
  await tell(cron());
  A.eq([asked, drawn], [0, 0], 'nothing changed: nothing is read or drawn');
  await tell(cron({ halted: true }));
  A.eq([asked, drawn, facts.cron.halted], [1, 1, true], 'stopped from a chat: the line is drawn again with the stop');
  await tell(cron({ halted: true }));
  A.eq([asked, drawn], [1, 1], 'and once, not at every read');
  await tell(cron());
  A.eq([asked, drawn, facts.cron.halted], [2, 2, false], 'resumed: it no longer says stopped');
  await tell(cron({}, { enabled: false }));
  A.eq([asked, drawn], [3, 3], 'a schedule paused elsewhere is seen too');
  if (hear) hear({ error: 'offline', data: cron({ halted: true }) });
  A.eq(asked, 3, 'a read that failed says nothing');
  live = false; await tell(cron({ halted: true }));
  A.eq([asked, stopped], [3, 1], 'a closed window stops listening');
  A.report('work-starts-live');
})();
