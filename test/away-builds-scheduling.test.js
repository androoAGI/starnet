/* node test/away-builds-scheduling.test.js — TURNING ON AWAY BUILDS NEVER TURNS SCHEDULING BACK ON (0.17 review A5).

   "Build while away" is a schedule of its own, and switching it on also switched scheduling on, whatever the Commander had set: every other
   schedule then ran again although they had turned scheduling off. Every save follows one rule (armOnSaveIfUnset): a switch nobody ever
   set is turned on, an explicit OFF stays off, an E-STOP is never lifted. Away builds now follow it too, and /away says when nothing will
   fire (the crew dossier's card already does: workshop-next-shift-truth.http.test.js, which also drives the real route), and so does QUEUE
   on a quest, which promised a build.

   REAL: armWorkshopShift, findWorkshopRoutine and armOnSaveIfUnset lifted from sidecar/index.js, the schedule store, the schedule parser,
   the /away command and the page's workshop store. STAND-IN: the timer, the switch's file and the workshop's own store. */
'use strict';
const crypto = require('node:crypto');
const A = require('./_assert.js');
const { readSidecarSource } = require('./helpers/source.js');
const cron = require('../sidecar/cron.js');
const cronStore = require('../sidecar/cron-store.js');
const { makeSlashActions } = require('../sidecar/slash-actions.js');
const { schedulerState } = require('../sidecar/scheduler-state.js');

const IDX = readSidecarSource();
const lifted = ['function armOnSaveIfUnset(', 'function findWorkshopRoutine(', 'async function armWorkshopShift('].map(at => A.fnBody(IDX, at)).join('\n');

// a station whose scheduling switch is as `at` says. -> { grant, switchState, wrote, timers, noted, say }
function station(at) {
  const wrote = [], noted = [];
  const make = new Function('crypto', 'cron', 'cronStore', 'at', 'wrote', 'noted', 'console', `
    let cronJobs = [], cronArmed = at.armed === true, cronArmSet = at.set === true, cronHalted = at.halted === true, timers = 0;
    const WORKSHOP_SHIFT_SCHEDULE = 'every 360m', WORKSHOP_MARK = '[workshop]', CRON_HOST_TZ = 'UTC';
    const parseCronScheduleOr400 = (s, now) => cron.parseSchedule(s, now);
    const withCronWrite = async change => { cronJobs = change(cronJobs); };
    const saveCronArmed = armed => { if (at.full) throw new Error('disk full'); wrote.push(armed); cronArmSet = true; };
    const armCron = () => { timers++; };
    const failNote = (tag, e) => { noted.push(tag + ': ' + e.message); };
    ${lifted}
    return { grant: armWorkshopShift, jobs: () => cronJobs, state: () => ({ armed: cronArmed, set: cronArmSet, halted: cronHalted, timers }) };`);
  const s = make(crypto, cron, cronStore, at, wrote, noted, { warn() {} });
  const slash = makeSlashActions({ now: () => Date.now(),
    cron: { jobs: s.jobs, armed: () => s.state().armed && !s.state().halted, halted: () => s.state().halted, offByChoice: () => !s.state().armed && s.state().set,
      scheduler: () => schedulerState({ enabled: s.state().armed, halted: s.state().halted, jobs: s.jobs() }) },
    workshop: { state: async () => ({ ok: true, granted: at.granted !== false, backlog: [], pending: 0, pendingIds: [] }), grant: async id => { await s.grant(id); return { ok: true }; },
      queue: async () => ({ ok: true, granted: at.granted !== false }) } });
  return Object.assign(s, { wrote, noted, say: async line => { const r = await slash.run('away', line, { agentId: 'scout' }); return r.lines ? r.lines.join('\n') : r.text; } });
}
const shifts = s => s.jobs().filter(j => j.meta && j.meta.workshop === true && j.agentId === 'scout' && j.enabled).length;
const OFF = /Scheduling is off \(you turned it off\), so nothing will fire — \/cron on to turn it on\./, STOPPED = /E-STOP, so nothing will fire — \/cron on to resume them\./;

(async () => {
  {
    const s = station({ armed: false, set: true });
    const said = await s.say('on');
    A.eq([s.state(), s.wrote, shifts(s)], [{ armed: false, set: true, halted: false, timers: 0 }, [], 1], 'scheduling turned OFF: the shift is saved, the switch stays off, no timer starts, nothing is written over it');
    A.ok(/"Build while away" is ON/.test(said) && OFF.test(said), 'and /away on says that nothing will fire, and what turns it on: ' + said);
    A.ok(OFF.test(await s.say('build me a dashboard')), 'so does queueing a build');
    A.ok(/Build while away: ON\./.test(await s.say('list')) && OFF.test(await s.say('list')), 'and the list');
  }
  {
    const s = station({ armed: false, set: false });
    const said = await s.say('on');
    A.eq([s.state(), s.wrote, shifts(s)], [{ armed: true, set: true, halted: false, timers: 1 }, [true], 1], 'a switch nobody ever set is turned on, as with any first schedule');
    A.ok(/on its next away shift while the station is up\.$/.test(said), 'and nothing is said to be off: ' + said);
    await s.say('on');
    A.eq([s.state().timers, s.wrote, shifts(s)], [1, [true], 1], 'a second /away on changes nothing');
  }
  {
    const s = station({ armed: false, set: false, halted: true });
    const said = await s.say('on');
    A.eq([s.state(), s.wrote], [{ armed: true, set: true, halted: true, timers: 0 }, [true]], 'under an E-STOP the timer stays down');
    A.ok(STOPPED.test(said), 'and /away on says so: ' + said);
  }
  {
    const s = station({ armed: true, set: true });
    await s.say('on');
    A.eq([s.state(), s.wrote, shifts(s)], [{ armed: true, set: true, halted: false, timers: 0 }, [], 1], 'scheduling already on: nothing is switched or written');
  }
  {
    const s = station({ armed: false, set: false, full: true });
    await s.say('on');
    A.eq([s.state(), s.noted, shifts(s)], [{ armed: false, set: false, halted: false, timers: 0 }, ['workshop.arm.cron: disk full'], 1], 'a switch that could not be saved is not claimed to be on');
  }
  {
    const s = station({ armed: false, set: true, granted: false });
    const said = await s.say('build me a dashboard');
    A.ok(/"Build while away" is OFF for this agent/.test(said) && !OFF.test(said), 'with away builds off, that is the one thing to fix first: ' + said);
  }
  // the page: QUEUE on a quest reads the same answer as the dossier's card (GET /api/workshop/backlog)
  {
    let away = null;
    global.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
    global.fetch = async url => (String(url).indexOf('/api/workshop/queue') === 0 ? { ok: true, json: async () => ({ ok: true, reason: 'added' }) }
      : String(url).indexOf('/api/workshop/backlog') === 0 ? { ok: !!away, json: async () => away } : { ok: false, json: async () => null });
    const { WorkshopStore } = require('../frontend/app/workshopstore.js');
    const queued = async state => { away = state; return WorkshopStore.queue({ agentId: 'scout', text: 'a dashboard', sourceType: 'quest', sourceId: 'q1' }); };
    const off = await queued({ granted: true, shiftsPaused: 'scheduler-off' });
    A.ok(off.ok && /scheduling is OFF, so it won’t be built yet/.test(off.warn) && /TURN SCHEDULING ON/.test(off.warn) && !off.needsGrant, 'a queued quest says that scheduling is off, and names the button: ' + off.warn);
    A.ok(/scheduling is stopped \(E-STOP\)[^]*TURN SCHEDULING ON/.test((await queued({ granted: true, shiftsPaused: 'halted' })).warn), 'or that the E-STOP holds it');
    A.eq(await queued({ granted: true, shiftsPaused: null }), { ok: true, reason: 'added', agentId: 'scout' }, 'and nothing when the shift will run');
    A.eq(await queued(null), { ok: true, reason: 'added', agentId: 'scout' }, 'nor when the station could not say');
    const ungranted = await queued({ granted: false, shiftsPaused: 'scheduler-off' });
    A.ok(ungranted.needsGrant === true && /“build while away” is OFF for scout/.test(ungranted.warn), 'away builds off is still what it says first');
    A.eq([await WorkshopStore.grantOf('scout'), (away = null, await WorkshopStore.grantOf('scout'))], [false, null], 'reading the grant alone answers as before');
    const ui = require('fs').readFileSync(require('path').join(__dirname, '..', 'frontend', 'app', 'stationui.js'), 'utf8');
    A.ok(/WorkshopStore\.queue\([^\n]*\n[^\n]*notify\(res\.warn \|\| '[^\n]*res\.warn \? 'warn' : 'good'\)/.test(ui), 'the quest list shows it in place of the promise');
  }
  A.report('away-builds-scheduling.test');
})().catch(e => { console.error(e); process.exit(1); });
