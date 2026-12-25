/* node test/spend-wait.test.js: A ONE-TIME SCHEDULE THE SPENDING CHECK WOULD REFUSE (0.17 hold; sidecar/spend-wait.js).

   A run nobody watches is refused before its first call while an earlier call has no settled charge (GHSA-2hpj #8) or once a spending limit is
   reached. For a one-time schedule that refusal was its run: it was used up without any work. After a crash that is the usual case, because the
   call that was cut off is the unsettled one. It waits now, says why, and runs once when the charge is settled or the limit has room.
   The real ledger, budget, governor, store and driver; test/once-cut-short.http.test.js is the same on a station that is really stopped. */
'use strict';
const A = require('./_assert.js');
const cron = require('../sidecar/cron.js'), store = require('../sidecar/cron-store.js'), Billing = require('../sidecar/billing-class.js');
const { makeCronDriver } = require('../sidecar/cron-driver.js'), { makeLedger } = require('../sidecar/ledger.js'), { makeBudget } = require('../sidecar/budget.js');
const { makeSpendWait } = require('../sidecar/spend-wait.js'), { schedulerState, waitRow, whyOf, runsAgain } = require('../sidecar/scheduler-state.js');
const T0 = Date.parse('2026-01-01T09:00:00Z'), MIN = 6e4, HOUR = 60 * MIN, flush = () => new Promise(r => setImmediate(r)), limits = { maxRunMs: 8 * MIN, heartbeatStaleMs: 8 * MIN };

// one station: open = a call that was cut off, spent = what the last day cost; steps = the agents of its workflow after the first
function station(o) {
  const s = Object.assign({ now: T0, runs: [], steps: [], caps: { day: 25 }, sign: {}, asked: [], signins: [''] }, o), rows = s.spent ? [{ runId: 'old', agentId: s.by || 'nova', usd: s.spent, ts: T0 - HOUR }] : [];
  const clock = { now: () => s.now }, ledger = makeLedger({ clock, nextId: () => 'n' + rows.length, io: { readAll: () => rows.slice(), append: r => rows.push(r), beginRun() {}, finishRun() {},
    unsettled: () => (s.open ? [{ runId: 'open', agentId: 'nova', ts: T0 - MIN }] : []) } });
  const budget = makeBudget({ caps: s.caps, ledger, clock, strictScope: () => false }), payer = { known: a => a in s.sign, refresh: a => { s.asked.push(a); return Promise.resolve().then(() => { s.sign[a] = s.plan === true; }); } };
  const governor = Billing.makeGovernor({ budget, limitsLost: () => s.lost === true, classOfProvider: (p, how) => (p === 'claude-cli' && (how && typeof how.account === 'string' ? [how.account] : s.signins).every(a => s.sign[a] === true) ? 'subscription' : p === 'local' ? 'local' : 'metered') });
  s.budget = budget; s.settle = () => ledger.settleUnsettled('open', 0.01);
  s.governor = governor; s.wait = makeSpendWait({ admit: governor.admit, limitsLost: () => s.lost === true, payer, account: p => (p === 'claude-cli' ? s.signins[0] : undefined), now: clock.now, leased: id => s.driver.leases.has(id), onError: e => { throw e; },
    routes: j => [{ agentId: j.agentId, who: 'NOVA', provider: j.provider || 'openrouter' }].concat(s.steps) });
  const jobOf = (id, spec, more) => store.makeJob(Object.assign({ id, name: id, prompt: 'list the prices', agentId: 'nova', schedule: cron.parseSchedule(spec, T0) }, more), { id, now: T0 });
  s.jobs = (s.make || [['once', 'in 5m']]).map(a => jobOf(...a));
  s.boot = () => { let n = s.runs.length; s.driver = makeCronDriver({ getJobs: () => s.jobs, setJobs: j => { s.jobs = j; return true; }, emit: () => {}, newId: () => 'fire-' + (++n), newAbort: () => new AbortController(), now: clock.now, getKey: () => 'k', hasCredential: () => true,
    defaultModel: 'm', persona: 'P', maxRunMs: limits.maxRunMs, heartbeatStaleMs: limits.heartbeatStaleMs, onceHold: s.wait.hold,
    runOnce: r => { s.runs.push(r.runId); r.emit('agent.run.end', { runId: r.runId, reason: 'done', outcome: 'succeeded' }); return Promise.resolve({ text: 'done' }); } }); };
  s.boot();
  s.ticks = async (n, step = MIN) => { for (; n > 0; n--) { s.now += step; s.driver.applyTick(s.now); await flush(); await flush(); } };
  s.job = (id = 'once') => store.getJob(s.jobs, id);
  s.state = () => schedulerState({ enabled: true, jobs: s.jobs, waits: s.wait.waits, again: j => (s.driver.leases.has(j.id) ? null : cron.claimEndsAt(j, limits)) });
  s.row = (id = 'once') => waitRow(s.state(), s.job(id));
  return s;
}
const CHARGE = 'an earlier call has no settled charge, so this schedule does not run: press COUNT AS $2.00 or enter its charge in SETTINGS › USAGE, or set PER DAY to 0';

(async () => {
  let s = station({ open: true });
  A.eq([s.row(), s.state().nextFireAt], [{}, s.job().nextRunAt], 'its time is still to come: nothing is said to wait');
  await s.ticks(4); const due = s.job().nextRunAt; await s.ticks(60);
  A.eq([s.runs, s.job().enabled, s.job().state, s.job().nextRunAt, s.job().lastRunAt, s.job().fireClaim, s.job().lastFireAttemptAt], [[], true, 'scheduled', due, null, null, null], 'an hour past its time: not one run, still on and still due');
  A.eq(s.job().lastHold, { at: new Date(T0 + 5 * MIN).toISOString(), binding: 'spend', say: 'An earlier call had no settled charge, so it did not run.' }, 'its record says so, once');
  A.eq([s.row(), s.state().nextFireAt], [{ waits: 'waits for a charge to be settled', waitsWhy: CHARGE, waitsAt: 'USAGE', nextFireAt: null }, null], 'every page: what it waits for, and the way out');
  A.eq(whyOf(await s.wait.press(s.job())), CHARGE.charAt(0).toUpperCase() + CHARGE.slice(1) + '.', 'RUN NOW is refused with the same words, not spent on the refusal');
  s.settle(); A.eq([s.row(), await s.wait.press(s.job())], [{}, null], 'settled: it waits for nothing');
  await s.ticks(1); A.eq([s.runs.length, s.job().state, s.job().lastStatus, s.job().lastHold], [1, 'completed', 'ok', undefined], 'the next tick starts it by itself');
  await s.ticks(60); A.eq(s.runs.length, 1, 'once');

  // the station stopped under it: the call that was cut off is the unsettled one
  s = station({ open: true }); s.jobs = store.claimOnceFire(s.jobs, 'once', { now: T0 + 5 * MIN }); s.now = T0 + 6 * MIN;
  A.eq([s.row().waits, runsAgain(s.state(), s.job())], ['waits for a charge to be settled', 'once the charge of an earlier call is settled'], 'at once after the restart: it does not say that it runs again by itself');
  await s.ticks(30); A.eq([s.runs, s.job().enabled, s.job().fireClaim, s.row().waits], [[], true, null, 'waits for a charge to be settled'], 'its claim ran out and it was not started');
  s.settle(); await s.ticks(30); A.eq([s.runs.length, s.job().state], [1, 'completed'], 'settled: once');

  // a limit that is reached is the same loss, and the same answer
  s = station({ spent: 30 }); await s.ticks(20);
  A.eq([s.runs, s.job().enabled, s.row().waits, s.row().waitsWhy], [[], true, 'the PER DAY limit is reached', 'the PER DAY limit is reached, so this schedule does not run until there is room: RESUME it or raise it in SETTINGS › USAGE'], 'PER DAY');
  s.budget.resume('day'); await s.ticks(2); A.eq([s.runs.length, s.job().state], [1, 'completed'], 'RESUME: it runs');
  s = station({ spent: 30 }); await s.ticks(24 * 60 + 5); A.eq([s.runs.length, s.job().state], [1, 'completed'], 'or the day has room again');
  s = station({ spent: 30, caps: { agent: 20 } }); await s.ticks(20);
  A.eq([s.runs, s.row().waitsWhy], [[], 'the PER AGENT limit of NOVA is reached, so this schedule does not run until there is room: raise it in SETTINGS › USAGE'], 'PER AGENT, which has no RESUME');
  // each step of a workflow is asked: a first step that may run is no use when the second may not
  s = station({ spent: 30, by: 'kai', caps: { agent: 20 }, steps: [{ agentId: 'kai', who: 'KAI', provider: 'openrouter' }] }); await s.ticks(20);
  A.eq([s.runs, s.row().waits], [[], 'the PER AGENT limit of KAI is reached'], 'the agent of its second step');

  // what no limit holds is not asked to wait: a repeating schedule goes on as it did, a local model, a script, a command
  s = station({ open: true, make: [['hourly', 'every 5m']] }); await s.ticks(6); A.eq([s.runs.length > 0, s.row('hourly')], [true, {}], 'a repeating schedule has a next time');
  s = station({ open: true, make: [['local', 'in 5m', { provider: 'local' }], ['script', 'in 5m', { noAgent: true, script: 'a.js' }], ['command', 'in 5m', { prompt: '/usage' }]] }); await s.ticks(4);
  A.eq(s.jobs.map(j => s.wait.hold(Object.assign({}, j, { nextRunAt: new Date(T0).toISOString() }))), [null, null, null], 'nothing here is refused by the check');
  // a sign-in may be on a plan, which no dollar limit holds: it is asked first, and nothing is said until it has answered
  s = station({ open: true, plan: true, make: [['once', 'in 5m', { provider: 'claude-cli' }]] }); await s.ticks(4); s.now += MIN;
  A.eq([s.row(), s.wait.hold(s.job()), s.asked.length > 0], [{}, { quiet: true }, true], 'not known yet'); await flush(); await s.ticks(1); A.eq(s.runs.length, 1, 'on a plan: it runs');
  s = station({ open: true, plan: false, make: [['once', 'in 5m', { provider: 'claude-cli' }]] }); await s.ticks(8); A.eq([s.runs, s.row().waits], [[], 'waits for a charge to be settled'], 'on a key: it waits');
  // two sign-ins: the one a run starts on now answers, as it does for the run itself; the other one's kind holds nothing and lets nothing through
  const two = (first, second) => station({ open: true, signins: ['', 'extra'], sign: { '': first, extra: second }, make: [['once', 'in 5m', { provider: 'claude-cli' }]] });
  s = two(true, false); await s.ticks(8); A.eq([s.runs.length, s.job().state], [1, 'completed'], 'it starts on the plan: it runs at its time, whatever the second sign-in bills');
  s = two(false, true); await s.ticks(8); A.eq([s.runs, s.row().waits], [[], 'waits for a charge to be settled'], 'it starts on the billed one: it waits');
  delete s.sign['']; A.eq(s.row().waits, 'waits for a charge to be settled', 'while that sign-in is asked again the last answer stands');

  // SAVED LIMITS THAT COULD NOT BE READ (12-24): the built-in ones stand in for them and may be looser, so what nobody watches waits for new ones
  const UNREAD = 'your saved spending limits could not be read, so this schedule does not run: set them again in SETTINGS › USAGE';
  s = station({ lost: true, make: [['once', 'in 5m'], ['hourly', 'every 5m'], ['local', 'in 5m', { provider: 'local' }], ['script', 'every 5m', { noAgent: true, script: 'a.js' }]] });
  for (const id of ['once', 'hourly']) A.eq(s.row(id), { waits: 'waits for your spending limits', waitsWhy: UNREAD, waitsAt: 'USAGE', nextFireAt: null, limitsUnread: true }, id + ': waits at once, whatever its time');
  A.eq([s.row('local'), s.row('script')], [{}, {}], 'a local model and a script spend nothing: no dollar limit holds them');
  A.eq([whyOf(await s.wait.press(s.job('hourly'))).slice(0, 53), s.wait.unread('openrouter'), s.wait.unread('local')], ['Your saved spending limits could not be read, so this', { binding: 'limits-unread', say: 'your saved spending limits could not be read, so unattended work waits: set them again in SETTINGS › USAGE' }, null], 'RUN NOW, a goal, away work and a trigger: the same answer');
  A.eq([s.governor.admit('run', { providerId: 'openrouter', agentId: 'nova', attended: true }), s.governor.admit('oneshot', { providerId: 'openrouter', attended: true }), s.governor.admit('quest-refresh', { providerId: 'openrouter', trigger: 'commander' })], [null, null, null], 'what a person watches or pressed goes on under the built-in limits');
  let reserved = 0; const no = s.governor.admit('run', { providerId: 'openrouter', agentId: 'nova', pool: { admit: () => { reserved++; return null; }, withdraw() {} } });
  A.eq([no.code, no.cause, no.why, no.exit, reserved], ['spend_limits_unread', 'limits', 'your saved spending limits could not be read', 'set them again in SETTINGS › USAGE', 0], 'a run nobody watches: refused, named, and nothing reserved');
  A.eq(['aux', 'skill-review', 'skill-curator', 'nightshift', 'media'].map(k => (s.governor.admit(k, { providerId: 'openrouter' }) || {}).cause), Array(5).fill('limits'), 'and so is every other paid call nobody watches');
  // a workflow a person starts (r7work-5): refused at the press, with the reason and the way out, when one of its steps would be
  const hand = (...providers) => s.wait.started(providers.map(provider => ({ provider, agentId: 'nova' })));
  A.eq([await hand('local', 'openrouter'), await hand('local')], ['Your saved spending limits could not be read, so this workflow did not start. Set them again in SETTINGS › USAGE and press SAVE LIMITS.', ''], 'started by hand: refused whole, unless no step of it is paid');
  s.lost = false; A.eq(await hand('openrouter'), '', 'limits that can be read refuse nothing here'); s.lost = true;
  s.jobs = s.jobs.filter(j => j.id === 'once'); await s.ticks(30); A.eq([s.runs, s.job().enabled, s.job().lastHold.say], [[], true, 'Your saved spending limits could not be read, so it did not run.'], 'its time has passed: still due, and the record says why');
  s.lost = false; await s.ticks(1); A.eq([s.runs.length, s.job().state, s.row()], [1, 'completed', {}], 'limits are saved again: it runs, once');
  s = station({ lost: true, signins: [''], sign: { '': true }, make: [['once', 'in 5m', { provider: 'claude-cli' }]] }); await s.ticks(8); A.eq([s.runs.length, s.row()], [1, {}], 'on a plan: no dollar limit is about it');
  A.report('spend-wait.test');
})().catch(e => { console.error(e); process.exit(1); });
