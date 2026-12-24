/* node test/remote-routines-scheduler.test.js — the phone's routine list says when scheduling is OFF or E-STOPped (quick win 30,
   bug 96dcbade).

   The phone's SETTINGS › Routines showed every enabled routine with a live green dot and its cadence ("every day at 9am") while
   the station's scheduling was OFF or the E-STOP was engaged — the same routines the desk panel, the apps list and GET /api/cron
   report as not running. The host now reads the scheduler's own state (cronStateSnapshot enabled / halted) and marks each row
   `held`; the phone shows a live dot and cadence only for a routine that can actually fire.

   Proves: (A) the host marks rows held 'off' / 'halted' from the scheduler, and leaves them unheld when it is on; (B) index.js
   hands the host that state (its wiring block, sliced); (C) the phone renders no live dot and no cadence for a held routine. */
'use strict';
const A = require('./_assert.js');
const fs = require('fs');
const path = require('path');
const { makeRemoteHost } = require('../sidecar/remote/host.js');
const { readSidecarSource } = require('./helpers/source.js');

(async () => {
  // ---- A. the host ----
  {
    let sched = { enabled: true, halted: false };
    const host = makeRemoteHost({ now: () => 1, newId: () => 'x', broadcast: () => {}, roster: () => [], liveRuns: () => [],
      routines: () => [{ id: 'j1', name: 'morning brief', agentId: 'a', enabled: true, nextRunAt: '2027-01-01T09:00:00Z', scheduleDisplay: 'every day at 9am' }, { id: 'j2', enabled: false }],
      scheduler: () => sched });
    let rows = await host.routines();
    A.eq(rows[0].held, null, 'scheduling ON: an enabled routine is not held');
    A.eq(rows[0].nextRunAt, '2027-01-01T09:00:00Z', 'an eligible routine carries its fire');
    sched = { enabled: false, halted: false };
    rows = await host.routines();
    A.eq(rows[0].held, 'off', 'scheduling OFF: every routine is held "off", whatever its own switch says');
    A.eq(rows[1].held, 'off', '…a paused one too (it could not fire either way)');
    A.eq(rows[0].enabled, true, 'the routine\'s own switch is still reported as it is (Pause / Resume acts on it)');
    sched = { enabled: true, halted: true };
    rows = await host.routines();
    A.eq(rows[0].held, 'halted', 'E-STOP engaged: held "halted"');
    A.eq(rows[0].nextRunAt, null, 'E-STOP withholds the clock without rewriting enabled intent');
    sched = { enabled: true, halted: false, degraded: true };
    rows = await host.routines();
    A.eq(rows[0].held, 'degraded', 'damaged scheduler storage is held');
    A.eq(rows[0].nextRunAt, null, 'damaged scheduler storage cannot promise a fire');
    const legacy = makeRemoteHost({ now: () => 1, newId: () => 'x', broadcast: () => {}, roster: () => [], liveRuns: () => [],
      routines: () => [{ id: 'j1', enabled: true }] });
    A.eq((await legacy.routines())[0].held, undefined, 'a host given no scheduler state says nothing about it (never a guessed "held")');
    const throwing = makeRemoteHost({ now: () => 1, newId: () => 'x', broadcast: () => {}, roster: () => [], liveRuns: () => [],
      routines: () => [{ id: 'j1', enabled: true }], scheduler: () => { throw new Error('boom'); } });
    A.eq((await throwing.routines())[0].held, undefined, 'an unreadable scheduler state is unknown, never "on"');
  }

  // ---- B. index.js hands the host the scheduler's own state ----
  {
    const src = readSidecarSource();
    const at = src.indexOf("const remoteHost = require('./remote/host.js').makeRemoteHost({");
    A.ok(at > 0, 'fixture: the remote host wiring is found');
    const block = src.slice(at, src.indexOf('\n});', at) + 4);
    A.ok(/scheduler: \(\) => schedulerState\(\)/.test(block), 'the host reads the shared scheduler projection');
  }

  // ---- C. the phone ----
  {
    const app = fs.readFileSync(path.join(__dirname, '..', 'relay', 'app', 'app.js'), 'utf8');
    const at = app.indexOf('function renderSettings(v) {');
    const fn = app.slice(at, app.indexOf('\n  function ', at + 10));
    A.ok(fn.length > 200, 'fixture: renderSettings is sliced');
    A.ok(/'dot' \+ \(j\.inFlight \? ' work' : \(j\.enabled && !j\.held && !j\.waits\) \? ' ok' : ''\)/.test(fn), 'a held routine gets no live dot');
    A.ok(/j\.held === 'halted'/.test(fn) && /j\.held === 'off'/.test(fn), 'and its line names the E-STOP or the scheduling switch instead of a cadence');
    A.ok(/j\.held === 'degraded'/.test(fn), 'the phone also names storage recovery instead of a cadence');
  }

  // ---- D. a one-time schedule that is over (0.17 review F7) ----
  // It read "paused" with a Resume button, and Resume always answered "Resumed" about a schedule that can never fire again.
  {
    const cronStore = require('../sidecar/cron-store.js');
    const now = Date.parse('2027-01-01T10:00:00Z'), once = { kind: 'once', runAt: '2027-01-01T09:00:00.000Z' }, ran = '2027-01-01T09:00:01.000Z';
    const rows = () => [
      { id: 'ok', name: 'one time', enabled: false, state: 'completed', schedule: once, lastRunAt: ran, nextRunAt: null },
      { id: 'cut', name: 'one time', enabled: false, state: 'stopped', schedule: once, lastRunAt: ran, nextRunAt: null },
      { id: 'bad', name: 'one time', enabled: false, state: 'error', schedule: once, lastRunAt: ran, nextRunAt: null },
      { id: 'off', name: 'daily', enabled: false, state: 'paused', schedule: { kind: 'interval', minutes: 60 }, lastRunAt: ran, nextRunAt: null },
      { id: 'on', name: 'daily', enabled: true, state: 'scheduled', schedule: { kind: 'interval', minutes: 60 }, lastRunAt: ran, nextRunAt: '2027-01-01T11:00:00.000Z', scheduleDisplay: 'every 1h' }];
    const host = makeRemoteHost({ now: () => 1, newId: () => 'x', broadcast: () => {}, roster: () => [], liveRuns: () => [], routines: rows, scheduler: () => ({ enabled: true, halted: false }) });
    A.eq((await host.routines()).map(r => r.done || ''), ['completed', 'stopped', 'failed', '', ''], 'the station names a finished one-time schedule with the desk\'s three words');

    // the station's own setRoutine, lifted from index.js, over the real store
    const src = readSidecarSource(), at = src.indexOf('  setRoutine: async (jobId, enabled) => {');
    A.ok(at > 0, 'fixture: setRoutine is found');
    const body = src.slice(at, src.indexOf('\n  }\n', at) + 4).replace('  setRoutine: ', 'return ');
    let jobs = rows(), writes = 0;
    const g = { withCronWrite: async f => { writes += 1; jobs = f(jobs); g.jobs = jobs; } };
    const setRoutine = (id, on) => new Function('cronStore', 'cronJobs', 'withCronWrite', 'CRON_HOST_TZ', 'cronDriver', 'failNote', 'SchedulerState', 'Date', 'box',
      body.replace(/cronJobs/g, 'box.jobs'))(cronStore, null, g.withCronWrite, 'UTC', { leases: new Map() }, () => {}, require('../sidecar/scheduler-state.js'), { now: () => now }, g)(id, on);
    g.jobs = jobs;
    for (const id of ['ok', 'cut', 'bad']) {
      const r = await setRoutine(id, true);
      A.ok(r.ok === false && /one time/.test(r.error) && /RESCHEDULE/.test(r.error), id + ': Resume is refused in plain words, with the way on: ' + JSON.stringify(r));
      const p = await setRoutine(id, false);
      A.eq([p.ok, g.jobs.find(j => j.id === id).state], [false, rows().find(j => j.id === id).state], id + ': and a late Pause never rewrites it as paused');
    }
    A.eq(writes, 0, 'nothing was written for any of them');
    A.eq(await setRoutine('off', true), { ok: true, enabled: true }, 'a paused routine still resumes');
    A.eq(await setRoutine('on', false), { ok: true, enabled: false }, 'and a running one still pauses');

    // the phone page's own list code, run on a small stand-in for the page
    const app = fs.readFileSync(path.join(__dirname, '..', 'relay', 'app', 'app.js'), 'utf8');
    const from = app.indexOf("      const rs = section('Schedules')"), code = app.slice(from, app.indexOf('rs.appendChild(l); v.appendChild(rs);', from));
    const draw = list => {
      const el = (tag, cls, text) => ({ tag, cls, text: text == null ? '' : text, kids: [], appendChild(k) { this.kids.push(k); } });
      const l = new Function('S', 'el', 'section', 'agentName', code + '\nreturn l;')({ routines: list }, el, () => el('section'), x => x);
      return l.kids.map(row => [row.kids[1].kids[1].text, (row.kids.find(k => k.tag === 'button') || { text: '' }).text]);
    };
    A.eq(draw(await host.routines()), [['completed', ''], ['stopped', ''], ['failed', ''], ['paused', 'Resume'], ['every 1h', 'Pause']], 'the phone says completed, stopped or failed, with no Resume that cannot work');
    A.eq(draw([{ id: 'x', enabled: false }, { id: 'y', enabled: true, schedule: 'every 1h' }]), [['paused', 'Resume'], ['every 1h', 'Pause']], 'and a station that does not send the word yet reads as before');
  }

  A.report('remote-routines-scheduler.test');
})().catch(e => { A.ok(false, e && e.stack); A.report('remote-routines-scheduler.test'); });
