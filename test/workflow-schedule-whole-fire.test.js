/* node test/workflow-schedule-whole-fire.test.js — A WORKFLOW'S SCHEDULE SPEAKS FOR THE WHOLE WORKFLOW (0.17 hold, r5work-1).
   RUN NOW showed step 1's text as the result, and HISTORY step 1's cost and time, though the schedule's own record holds what the last step
   made and what all of them cost. The real reader of the button, the real /api/cron/history and the real history line, two steps. */
'use strict';
const A = require('./_assert.js');
const fs = require('node:fs'), path = require('node:path');
const { sidecarTopLevelFunction, functionSourceIn } = require('./helpers/source.js');
const RunOutcome = require('../frontend/app/runoutcome.js'), LineJobs = require('../sidecar/routing/linejobs.js'), cronStore = require('../sidecar/cron-store.js');
const page = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'app', 'windows', 'routines.js'), 'utf8').replace(/\r\n/g, '\n');

const at = 1700000000000;
const row = (runId, over) => Object.assign({ runId, cronJobId: runId === 'r1' ? 'j1' : '', startedAt: at, endedAt: at + 5000, durationMs: 5000, reason: 'done', outcome: 'succeeded', usd: 0.0015, toolsOk: 1, artifacts: [], streamId: 'cron-r1' }, over);
const step = (runId, agentId) => ({ runId, agentId, dockId: 'd-' + agentId, reason: 'done', usd: 0.0015, outcome: 'succeeded' });
const lineJob = over => LineJobs.normJob(Object.assign({ id: 'job-abcd1234ef', line: 'in-1', text: 'digest', status: 'done', outcome: 'delivered', streamId: 'cron-r1', startedAt: at, endedAt: at + 75000, usd: 0.003, output: 'RESULT of step 2', runs: [step('r1', 'rhea'), step('r2', 'vesper')] }, over));
const history = (job, jobs, rows) => {
  let body = '';
  new Function('cronStore', 'cronJobs', 'runStore', 'billedRow', 'withRerun', 'LineJobs', 'lineJobs', sidecarTopLevelFunction('handleCronHistory') + '\nreturn handleCronHistory;')(
    cronStore, [job], { all: () => rows, latest: id => rows.find(r => r.runId === id) || null }, r => r, { row: r => r }, LineJobs, { jobs })({ url: '/api/cron/history?id=j1' }, { writeHead() {}, end(b) { body = b; } });
  const line = new Function('esc', 'RunOutcome', ['failedAs', 'endMark', 'historyLine'].map(n => functionSourceIn(page, n)).filter(Boolean).join('\n') + '\nreturn historyLine;')(v => String(v == null ? '' : v), RunOutcome);
  return JSON.parse(body).runs.map(r => line(r).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' '));
};
const from = page.indexOf('            const reader = resp.body.getReader()');
const BUTTON = page.slice(from, page.indexOf('\n', page.indexOf('notify(', from)));
async function press(record, reply) {
  const events = [['agent.run.start', { runId: 'r1' }], ['agent.token', { runId: 'r1', delta: reply }], ['agent.run.end', { runId: 'r1', reason: 'done', outcome: 'succeeded' }]];
  let sent = false; const ob = { innerHTML: '' };
  const reader = { async read() { if (sent) return { done: true }; sent = true; return { done: false, value: new TextEncoder().encode(events.map(([name, payload]) => JSON.stringify({ name, payload })).join('\n') + '\n') }; } };
  await new Function('resp', 'TextDecoder', 'ob', 'esc', 'notify', 'RunOutcome', 'Harness', 'id', 'return (async () => {\n' + BUTTON + '\n})();')(
    { body: { getReader: () => reader } }, TextDecoder, ob, v => String(v == null ? '' : v), () => {}, RunOutcome, { api: { get: async () => ({ jobs: [record] }) } }, 'j1');
  return ob.innerHTML.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
}

(async () => {
  const job = { id: 'j1', runsLine: true, lastRunId: 'r1', lastOutput: 'RESULT of step 2', lastFire: { runId: 'r1', outcome: 'succeeded' } };
  A.eq(await press(job, 'RESULT of step 1'), 'RESULT of step 2', 'RUN NOW shows what the workflow made, not what its first step handed on');
  A.eq(await press(Object.assign({}, job, { runsLine: false }), 'My answer'), 'My answer', 'a schedule of one agent shows that agent’s reply');
  A.eq(await press(Object.assign({}, job, { lastRunId: 'r0', lastFire: { runId: 'r0', outcome: 'succeeded' } }), 'RESULT of step 1'), 'RESULT of step 1', 'the record of another run is never shown as this one’s');
  const held = await press(Object.assign({}, job, { lastOutput: 'yesterday', lastFire: { runId: 'r1', outcome: 'failed', failureCode: 'provider_error' } }), 'RESULT of step 1');
  A.ok(/Step 1: RESULT of step 1/.test(held) && !/yesterday/.test(held), 'a workflow that did not finish shows step 1’s words as step 1’s: ' + held);

  const rows = [row('r1'), row('r2', { toolsOk: 2 })];
  const [whole] = history(job, [lineJob()], rows);
  A.ok(/✓ ok/.test(whole) && /1m 15s/.test(whole) && /\$0\.0030/.test(whole) && /3 tool calls/.test(whole), 'HISTORY says what the whole workflow took and cost: ' + whole);
  const [gone] = history(job, [], rows);
  A.ok(/\$0\.0015 for step 1/.test(gone), 'where the job is no longer kept the line says whose cost it is: ' + gone);
  const [on] = history(Object.assign({}, job, { lastFire: null }), [lineJob({ status: 'running', outcome: null, endedAt: 0, output: '' })], [rows[0]]);
  A.ok(/still working/.test(on) && !/✓ ok/.test(on), 'a workflow that is still on a later step is not called ok: ' + on);
  A.ok(!/step 1/.test(history(Object.assign({}, job, { runsLine: false }), [], rows)[0]), 'a schedule of one agent reads as before');
  A.report('workflow-schedule-whole-fire');
})();
