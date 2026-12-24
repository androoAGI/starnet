/* node test/mint-ledger.test.js — the PURE mint-ledger dedup gate + per-agent ledger + boot sweep (W6).
   Proves the disease from docs/archive/2026-07/AWAY_WORKSHOP_PLAN.md is cured: an agent can't re-create a routine it already
   made (exact OR near-dup name), a deleted routine is never resurrected, the ledger is FIFO-capped and pure
   (input never mutated), the "you already maintain: …" summary reads plainly, and the boot sweep collapses an
   exact (agentId, name, prompt) triple keeping the OLDEST. Deterministic — `now` injected, no wall clock. */
'use strict';
const A = require('./_assert.js');
const M = require('../sidecar/mint-ledger.js');

// ---- 1. normName: lowercase, strip non-alnum, collapse whitespace ----
{
  A.eq(M.normName('  ULTRON  Daily Operating Loop '), 'ultron daily operating loop', 'normName collapses + lowercases');
  A.eq(M.normName('ULTRON daily operating loop'), M.normName('  Ultron   Daily  Operating   Loop  '), 'trivial restatements fingerprint identically');
  A.eq(M.normName(null), '', 'null -> empty');
}

// ---- 2. isDup: exact normalized match AND Jaccard near-dup; distinct names are NOT dups ----
{
  A.ok(M.isDup('ULTRON daily operating loop', 'ultron  daily  operating  loop'), 'exact-normalized names are dups');
  A.ok(M.isDup('ULTRON daily operating loop', 'ULTRON operating loop daily routine'), 'reordered/near names are dups (Jaccard)');
  A.ok(!M.isDup('morning market brief', 'evening code review'), 'unrelated names are NOT dups');
  A.ok(!M.isDup('', 'anything'), 'empty name never a dup');
}

// ---- 3. dupOf: the GATE returns the existing live job (exact or near), else null ----
{
  const live = [
    { id: 'a', name: 'Morning market brief', agentId: 'agent' },
    { id: 'b', name: 'ULTRON daily operating loop', agentId: 'agent' }
  ];
  A.eq(M.dupOf('ultron daily operating loop', live).id, 'b', 'exact dup -> existing job b');
  A.eq(M.dupOf('ULTRON operating loop daily', live).id, 'b', 'near dup -> existing job b');
  A.eq(M.dupOf('quarterly planning digest', live), null, 'a genuinely new name mints (no dup)');
  A.eq(M.ANTI_RETRY, 'this routine already exists — do not recreate it', 'plain-language anti-retry line');
}

// ---- 4. ledger record: append, dedupe-by-fp with recency, FIFO cap, purity ----
{
  let led = M.load(null);
  A.eq(led, [], 'null loads to empty ledger');
  led = M.record(led, { title: 'Morning market brief', kind: 'routine' }, { now: 100 });
  led = M.record(led, { title: 'ULTRON daily operating loop', kind: 'routine' }, { now: 200 });
  A.eq(led.length, 2, 'two distinct creations recorded');
  const before = JSON.stringify(led);
  const led2 = M.record(led, { title: '  ultron daily operating loop ', kind: 'routine' }, { now: 300 });
  A.eq(JSON.stringify(led), before, 'record does not mutate its input (purity)');
  A.eq(led2.length, 2, 're-recording the same fp does not grow the ledger');
  A.eq(led2[led2.length - 1].at, 300, 'the re-record moves the entry to the tail with the new timestamp');
}

// ---- 5. markDeclined + isDeclined: a deleted creation is sticky, never re-minted ----
{
  let led = M.record(M.load(null), { title: 'ULTRON daily operating loop' }, { now: 100 });
  A.ok(!M.isDeclined(led, 'ULTRON daily operating loop'), 'freshly created is not declined');
  led = M.markDeclined(led, 'ultron  daily operating loop', { now: 200 });
  A.ok(M.isDeclined(led, 'ULTRON daily operating loop'), 'after delete the name is declined (sticky, normalized match)');
  // recording a create for a declined fp must NOT flip it back to created (the gate/isDeclined stays the block).
  led = M.record(led, { title: 'ULTRON daily operating loop' }, { now: 300 });
  A.ok(M.isDeclined(led, 'ULTRON daily operating loop'), 'a declined verdict survives a later record attempt');
  // markDeclined on an unknown name appends a declined stub.
  const led2 = M.markDeclined(M.load(null), 'never seen before', { now: 400 });
  A.ok(M.isDeclined(led2, 'never seen before'), 'declining an unrecorded name appends a declined stub');
}

// ---- 6. FIFO cap: the ledger never grows past LEDGER_CAP ----
{
  let led = M.load(null);
  for (let i = 0; i < M.LEDGER_CAP + 25; i++) led = M.record(led, { title: 'routine number ' + i }, { now: i });
  A.eq(led.length, M.LEDGER_CAP, 'ledger is FIFO-capped at LEDGER_CAP');
  A.ok(!M.findByName(led, 'routine number 0'), 'the oldest entry was evicted');
  A.ok(!!M.findByName(led, 'routine number ' + (M.LEDGER_CAP + 24)), 'the newest entry is kept');
}

// ---- 7. summary: the plain "you already maintain: …" line, live entries newest-first, empty when none ----
{
  A.eq(M.summary(M.load(null)), '', 'empty ledger -> no summary');
  let led = M.record(M.load(null), { title: 'Morning market brief' }, { now: 100 });
  led = M.record(led, { title: 'Quarterly planning digest' }, { now: 200 });
  led = M.markDeclined(led, 'Morning market brief', { now: 300 });   // declined entries are NOT advertised
  const s = M.summary(led);
  A.ok(s.indexOf('Quarterly planning digest') >= 0, 'summary lists the live routine');
  A.ok(s.indexOf('Morning market brief') < 0, 'summary omits a declined routine');
  A.ok(s.indexOf('do not recreate them') >= 0, 'summary is plain-language anti-recreate');
}

// ---- 8. sweepDuplicates: collapse a schedule saved twice within a minute, keep the OLDEST, log the rest ----
{
  const jobs = [
    { id: 'old', name: 'ULTRON daily operating loop', prompt: 'run the loop', agentId: 'agent', createdAt: '2026-07-03T10:00:00.000Z' },
    { id: 'new', name: 'ULTRON daily operating loop', prompt: 'run the loop', agentId: 'agent', createdAt: '2026-07-03T10:00:05.000Z', intakeBinding: { mode: 'direct' } },
    { id: 'diff-prompt', name: 'ULTRON daily operating loop', prompt: 'a DIFFERENT instruction', agentId: 'agent', createdAt: '2026-07-03T10:00:06.000Z' },
    { id: 'diff-agent', name: 'ULTRON daily operating loop', prompt: 'run the loop', agentId: 'scout', createdAt: '2026-07-03T10:00:07.000Z' }
  ];
  const before = JSON.stringify(jobs);
  const res = M.sweepDuplicates(jobs);
  A.eq(JSON.stringify(jobs), before, 'sweep does not mutate its input');
  A.eq(res.removed.length, 1, 'exactly one accidental twin removed');
  A.eq(res.removed[0].id, 'new', 'the NEWER of the identical pair is the one removed (oldest kept)');
  A.ok(res.jobs.some(j => j.id === 'old'), 'the oldest identical job is kept');
  A.ok(res.jobs.some(j => j.id === 'diff-prompt'), 'a same-name job with a different prompt is NOT a dup');
  A.ok(res.jobs.some(j => j.id === 'diff-agent'), 'a same-name job for a different agent is NOT a dup');
  A.eq(res.jobs.length, 3, 'three distinct jobs remain');
  // original array order preserved among the kept.
  A.eq(res.jobs.map(j => j.id), ['old', 'diff-prompt', 'diff-agent'], 'kept jobs stay in original order');
}

// ---- 9. sweep no-op when there are no duplicates ----
{
  const jobs = [
    { id: 'a', name: 'one', prompt: 'p1', agentId: 'agent', createdAt: '2026-07-03T10:00:00.000Z' },
    { id: 'b', name: 'two', prompt: 'p2', agentId: 'agent', createdAt: '2026-07-03T10:01:00.000Z' }
  ];
  const res = M.sweepDuplicates(jobs);
  A.eq(res.removed.length, 0, 'no duplicates -> nothing removed');
  A.eq(res.jobs.length, 2, 'all jobs kept');
}

// ---- 10. a schedule somebody saved never disappears at start (12-24): any choice that differs keeps both, and so does time ----
{
  const cron = require('../sidecar/cron.js'), store = require('../sidecar/cron-store.js');
  const T0 = Date.parse('2026-12-24T09:00:00.000Z');
  const save = (over, afterMs) => store.makeJob(Object.assign({ name: '', prompt: 'Summarize incoming mail', agentId: 'nova', schedule: cron.parseSchedule('0 8 * * *', T0, { tz: 'UTC' }) }, over || {}),
    { id: 'j' + (++save.n), now: T0 + (afterMs || 0), defaultTz: 'UTC' });
  save.n = 0;
  const left = (over, afterMs) => M.sweepDuplicates([save(), save(over, afterMs == null ? 5000 : afterMs)]).jobs.length;
  A.eq(left({}), 1, 'the very same schedule saved twice within a minute is one accident');
  A.eq(left({}, 5 * 60000), 2, 'the same one saved again five minutes later was meant');
  const at = (text, tz) => cron.parseSchedule(text, T0, { tz: tz || 'UTC' });
  for (const [what, over] of [['another time', { schedule: at('0 16 * * *') }], ['another day', { schedule: at('0 8 * * 1') }], ['another time zone', { schedule: at('0 8 * * *', 'Asia/Tokyo') }],
    ['another bay', { dockId: 'dock_2' }], ['a workflow', { runsLine: true }], ['another access', { unattendedGrants: ['workbench'] }], ['another delivery', { deliver: 'all' }], ['another model', { model: 'm2' }],
    ['another folder', { workdir: 'C:/work' }], ['switched off', { enabled: false }], ['another name', { name: 'Mail' }], ['another task', { prompt: 'Summarize outgoing mail' }], ['another agent', { agentId: 'luna' }],
    ['another task in Chinese', { prompt: '整理本周的计划' }]]) A.eq(left(over), 2, what + ' keeps both');
  const zh = [save({ name: '每日摘要', prompt: '总结今天的邮件' }), save({ name: '每周规划', prompt: '整理本周的计划' }, 1000)];
  A.eq(M.sweepDuplicates(zh).jobs.length, 2, 'two different schedules written wholly in Chinese are two');
  const ran = Object.assign(save(), { lastRunId: 'r1', lastStatus: 'ok', lastRunAt: '2026-12-24T09:30:00.000Z' });
  A.eq(M.sweepDuplicates([ran, save({}, 5000)]).jobs.length, 1, 'what the station noted about its runs is no choice');
}

// ---- 10b. the gate for what an agent mints reads the start too; one press twice is one schedule ----
{
  const cron = require('../sidecar/cron.js'), store = require('../sidecar/cron-store.js'), T0 = Date.parse('2026-12-24T09:00:00.000Z');
  const at = (text, tz) => cron.parseSchedule(text, T0, { tz: tz || 'UTC' });
  const job = (id, over, ms) => store.makeJob(Object.assign({ name: 'Write the daily sales report for Berlin', prompt: 'p', agentId: 'rhea', schedule: at('30 8 * * *'), runsLine: true, dockId: 'berlin' }, over), { id, now: T0 + (ms || 0), defaultTz: 'UTC' });
  const live = [job('b')], ask = over => M.dupOf('Write the daily sales report for Paris', live, Object.assign({ schedule: at('30 8 * * *'), dockId: 'berlin', runsLine: true }, over));
  A.eq(ask({}).id, 'b', 'near-same words at the same time, bay and workflow: an agent is handed the one it has');
  A.eq([ask({ schedule: at('45 8 * * *') }), ask({ schedule: at('30 8 * * *', 'Asia/Tokyo') }), ask({ schedule: at('every 30m') }), ask({ dockId: 'paris' }), ask({ runsLine: false })], [null, null, null, null, null], 'another time, zone, bay or workflow is another schedule');
  // a one-time schedule set twice ran twice: its date is a number, and "in 2h" asked for again moves with the clock
  const once = (text, ms, over) => store.makeJob(Object.assign({ name: 'Call Kim', prompt: 'Remind me to call Kim', agentId: 'rhea', schedule: cron.parseSchedule(text, T0 + ms, { defaultTz: 'UTC' }), origin: { sessionId: 's1' } }, over), { id: 'o', now: T0 + ms, defaultTz: 'UTC' });
  const again = (had, text, ms, over) => { const o = Object.assign({ name: 'Call Kim', prompt: 'Remind me to call Kim', origin: { sessionId: 's1' } }, over); return !!M.dupOf(o.name, [had], Object.assign(o, { schedule: cron.parseSchedule(text, T0 + ms, { defaultTz: 'UTC' }), hostTz: 'UTC' })); };
  const nine = once('tomorrow at 9am', 0), text = Object.assign({}, nine, { schedule: { kind: 'once', runAt: new Date(nine.schedule.runAt).toISOString() } }), inTwo = once('in 2h', 0);
  A.eq([again(nine, 'tomorrow at 9am', 40000), again(text, 'tomorrow at 9am', 40000), again(nine, 'tomorrow at 9am', 36e5, { origin: null, prompt: 'Call Kim now' })], [true, true, true], 'the same one-time schedule again is the one it has, its date kept as a number or as text');
  A.eq([again(inTwo, 'in 2h', 5000), again(inTwo, 'in 2h', 70000), again(inTwo, 'in 2 hours', 240000)], [true, true, true], '"in 2h" again within minutes is a repeat, though its time moved');
  A.eq([again(nine, 'tomorrow at 9:30am', 40000), again(nine, 'tomorrow at 9:05am', 1000), again(inTwo, 'in 2h', 70000, { name: 'Call Tom' }), again(inTwo, 'in 2h', 70000, { prompt: 'Remind me to call Tom' }), again(inTwo, 'in 2h', 70000, { origin: { sessionId: 's2' } })], [false, false, false, false, false], 'another time, name, words or chat is another reminder');
  const topic = t => ({ origin: { channel: 'telegram', chatId: '7', threadId: t } });
  A.eq([again(once('in 2h', 0, topic('1')), 'in 2h', 70000, topic('1')), again(once('in 2h', 0, topic('1')), 'in 2h', 70000, topic('2'))], [true, false], 'a chat on a phone is told by its channel and its topic too');
  A.eq([again(Object.assign({}, once('in 1m', 0), { lastRunAt: new Date(T0 + 60000).toISOString(), enabled: false }), 'in 1m', 120000), again(once('every 2h', 0), 'in 2h', 5000)], [false, false], 'nor does one that ran, or a repeating one, stand for it');
  A.ok(M.twinOf(job('x', {}, 5000), live) && !M.twinOf(job('x', {}, 120000), live) && !M.twinOf(job('x', { name: 'Daily sales report for Paris' }, 5000), live), 'the same press twice is one; the same words later, or other words, are another');
}

// ---- 11. a name in any script is its own name: neither the gate nor the ledger mixes two up ----
{
  A.ok(M.normName('每日摘要') && M.normName('每日摘要') !== M.normName('每周规划'), 'a Chinese name keeps its letters');
  A.ok(!M.isDup('AI 每日摘要', 'AI 每周规划'), 'two names that share only their Latin word are two');
  A.ok(!M.isDup('Tech news 每日', 'Tech news 每周'), 'the near-match does not judge a name by its Latin words alone');
  A.ok(!M.isDup('Утренняя сводка', 'Вечерняя сводка'), 'nor in Cyrillic');
  A.ok(M.isDup('每日摘要', ' 每日摘要! '), 'the same Chinese name is the same');
  const led = M.markDeclined(M.load([{ fp: 'ai', title: 'AI 每日摘要', status: 'created', at: 1 }]), 'AI 每日摘要', { now: 2 });
  A.eq(led.length, 1, 'an entry stored under the old fingerprint is found by its title'); A.ok(M.isDeclined(led, 'AI 每日摘要')); A.ok(!M.isDeclined(led, 'AI 每周规划'));
}

A.report('mint-ledger');
