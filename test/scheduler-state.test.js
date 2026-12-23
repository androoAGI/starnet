'use strict';
const A = require('./_assert.js');
const { schedulerState, nextFireOf, holdOf } = require('../sidecar/scheduler-state.js');

const EARLY = '2026-01-01T10:00:00.000Z', LATE = '2026-01-01T11:00:00.000Z';
for (const enabled of [false, true]) for (const halted of [false, true]) for (const degraded of [false, true]) {
  for (const jobEnabled of [false, true]) {
    const job = { id: 'routine', enabled: jobEnabled, nextRunAt: EARLY };
    const state = schedulerState({ enabled, halted, degraded, jobs: [job] });
    const expected = enabled && !halted && !degraded && jobEnabled ? EARLY : null;
    const label = JSON.stringify({ enabled, halted, degraded, jobEnabled });
    A.eq([state.nextFireAt, nextFireOf(state, job)], [expected, expected], label + ': aggregate and individual clocks share authority');
    A.eq([state.enabled, state.halted, state.degraded], [enabled, halted, degraded], label + ': intent, halt and damage stay distinct');
    A.eq(job.nextRunAt, EARLY, label + ': projection never rewrites the stored schedule');
  }
}
const jobs = [null, { enabled: true, nextRunAt: 'invalid' }, { enabled: false, nextRunAt: '2020-01-01T00:00:00Z' },
  { id: 'later', enabled: true, nextRunAt: LATE }, { id: 'earlier', enabled: true, nextRunAt: EARLY }];
A.eq(schedulerState({ enabled: true, jobs }).nextFireAt, EARLY, 'the soonest eligible fire wins regardless of job order');
A.eq(schedulerState({ enabled: true, jobs: jobs.slice().reverse() }).nextFireAt, EARLY, 'reversed rows have the same clock');
A.eq(schedulerState({ enabled: true, jobs: [] }).nextFireAt, null, 'an empty scheduler has no next fire');
A.eq(schedulerState({}).nextFireAt, null, 'missing scheduler state supplies no fire authority');
A.eq(nextFireOf({ enabled: true }, { nextRunAt: EARLY }), EARLY, 'legacy jobs lacking an enabled field retain their default');
A.eq(holdOf({ enabled: true, halted: true, degraded: true }), 'halted', 'E-STOP remains explicit even alongside degraded storage');
A.eq(holdOf({ enabled: false, degraded: true }), 'off', 'the off switch remains explicit alongside degraded storage');
A.eq(holdOf({ enabled: true, degraded: true }), 'degraded', 'an armed but degraded scheduler cannot promise a fire');

/* A SCHEDULE WITH A SET NUMBER OF REPEATS that has done them all read "paused" everywhere, as if someone had stopped it (0.17 list). The real
   store runs it to its end, GET /api/cron's own row shape goes to every reader, and each says what happened. */
{
  const fs = require('fs'), path = require('path'), cron = require('../sidecar/cron.js'), store = require('../sidecar/cron-store.js');
  const { doneOf, overSay } = require('../sidecar/scheduler-state.js'), { makeSlashActions } = require('../sidecar/slash-actions.js');
  const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8'), now = Date.parse('2026-01-01T09:00:00Z');
  const WorkActivity = require('../frontend/app/workactivity.js'), Line = require('../frontend/app/workflowline.js');
  const card = new Function('esc', 'human', 'fmtRel', 'schedulerArmed', 'runsLine', 'lastResult', 'spendLine', 'failureStreakLine', 'deliveryLine', 'failureWords',
    A.fnBody(read('frontend/app/windows/routines.js'), 'function row(j)') + '\nreturn row;')(String, String, String, true, ...Array(6).fill(() => ''));
  const make = (times, spec) => store.createJob([], Object.assign({ name: 'Board note', prompt: 'write it', agentId: 'nova', schedule: cron.parseSchedule('every 1h', now), repeat: { times } }, spec), { now, id: 'j1' });
  const run = (jobs, result, at) => store.markRun(jobs, 'j1', result, { now: at, maxRetries: 0 });
  const rowOf = j => Object.assign({}, j, { nextFireAt: nextFireOf({ enabled: true }, j) }, overSay(j) ? { done: overSay(j) } : {});   // what index.js handleCronList adds (pinned below)
  A.ok(/SchedulerState\.overSay\(j\) \? \{ done: SchedulerState\.overSay\(j\) \}/.test(require('./helpers/source.js').readSidecarSource()), 'GET /api/cron carries the word');
  const slash = jobs => makeSlashActions({ now: () => now, cron: { jobs: () => jobs, armed: () => true, halted: () => false, scheduler: () => schedulerState({ enabled: true, jobs }) } });
  const said = async jobs => {
    const j = rowOf(jobs[0]), r = await slash(jobs).run('routine', '', { agentId: 'nova' });
    return [/(?:✓|○|●|■) [a-z ]+/.exec(card(j))[0], WorkActivity.records({ cron: { enabled: true, jobs: [j] } }, String, now)[0].status.replace(/^Next .*/, 'Next'),
      Line.lineRoutines([j], ['nova'], ['nova'])[0].paused, /\[([^\]]*)\]/.exec((r.lines || [r.text]).join('\n'))[1].replace(/next .*/, 'next')];
  };
  (async () => {
    let jobs = run(make(2), { status: 'ok' }, now + 36e5);
    A.eq(await said(jobs), ['● scheduled', 'Next', false, 'scheduled, next'], 'one of two done: it is still scheduled');
    const done = run(jobs, { status: 'ok' }, now + 72e5), OVER = ['✓ finished its repeats', 'Finished its repeats', false, 'finished its repeats'];
    A.eq([done[0].enabled, done[0].state], [false, 'completed'], 'the store switches it off by itself');
    A.eq(await said(done), OVER, 'two of two: finished, never paused');
    A.eq(await said(run(jobs, { status: 'error', error: 'offline' }, now + 72e5)), OVER, 'also when the last one failed');
    A.eq(doneOf(done[0]), '', 'it can still be switched on again, so nothing refuses that');
    const paused = store.pauseJob(jobs, 'j1', { now: now + 4e6 });
    A.eq(await said(paused), ['○ paused', 'Paused', true, 'paused, paused'], 'one that a person paused half way is still paused');
    A.eq((await said(store.pauseJob(make(null), 'j1', { now })))[0], '○ paused', 'and so is one that repeats for ever');
    A.report('scheduler-state.test');
  })();
}
