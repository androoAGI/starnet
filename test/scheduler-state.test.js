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

    /* A WORKFLOW'S SCHEDULE THAT WAITS FOR A PERSON (0.17 hold, B1 and B2): its steps changed without a review, or its workflow is not on the
       station any more. It is on, no run starts, and only its card and WORK's review said so: the WORK list, Automations, the terminal, the
       phone and the agent's own tool still showed it as scheduled, with a time. One word from the station (waitRow), read by all of them. */
    const { waitOf, waitRow } = require('../sidecar/scheduler-state.js'), { makeRoutineTools } = require('../sidecar/tools/builtin/routines.js'), { makeRemoteHost } = require('../sidecar/remote/host.js');
    const tui = require('../bin/lib/tui.js'), at = iso => new Date(Date.parse(iso) + 36e5).toISOString();
    const phone = read('relay/app/app.js'), pick = re => { const m = re.exec(phone); A.ok(m, 'the phone\'s row code is found: ' + re); return m[1]; };
    const phoneSays = new Function('j', 'return [' + pick(/el\('i', ('dot' \+ [^;]*?)\)\);/) + ', ' + pick(/const when = (.*);/) + ']');
    const flow = { trigger: { propId: 'i' }, order: ['p1'], docks: { p1: { agentId: 'nova', col: 0, routed: true } } };
    const station = async (kind, over) => {
      const jobs = make(null, Object.assign({ runsLine: true, dockId: 'p1' }, over)), state = schedulerState({ enabled: true, jobs, waits: () => (kind ? typeof kind === 'string' ? { kind } : kind : null) }), row = Object.assign({}, jobs[0], { nextFireAt: nextFireOf(state, jobs[0]) }, waitRow(state, jobs[0]));
      const tools = makeRoutineTools({ roster: () => new Map([['nova', { id: 'nova', name: 'Nova' }]]), listJobs: () => jobs, scheduler: () => state, describeSchedule: () => ({ when: 'hourly', next: 'soon' }), triggerRoutine: async () => { throw new Error('it was started'); } });
      const listed = JSON.parse((await tools.listTool.run({}, { agentId: 'nova' })).content), mine = (listed.jobs || listed.routines || listed)[0];
      let started = ''; try { await tools.manageTool.run({ action: 'run_now', id: 'j1' }, { agentId: 'nova' }); } catch (e) { started = e.message; }
      const host = makeRemoteHost({ now: () => 1, newId: () => 'x', broadcast: () => {}, roster: () => [], liveRuns: () => [], routines: () => [row], scheduler: () => state });
      const chat = makeSlashActions({ now: () => now, cron: { jobs: () => jobs, armed: () => true, halted: () => false, scheduler: () => state } });
      const listedChat = await chat.run('routine', '', { agentId: 'nova' });
      const starts = Line.lineStarts(flow, { cron: { enabled: true, jobs: [row] } });
      return { next: [state.nextFireAt, row.nextFireAt, mine.nextFireAt, mine.nextRunLocal], tool: mine.waits, started, phone: phoneSays((await host.routines())[0]),
        automations: WorkActivity.records({ cron: { enabled: true, jobs: [row] } }, String, now)[0].status, chat: /\[([^\]]*)\]/.exec((listedChat.lines || [listedChat.text]).join('\n'))[1], starts: [starts.schedules, starts.held], sent: JSON.stringify(state) };
    };
    const steps = await station('steps'), gone = await station('gone'), fine = await station('');
    A.eq([steps.next, gone.next], [[null, null, null, null], [null, null, null, null]], 'one that waits has no next run, anywhere');
    A.eq([steps.automations, gone.automations], ['Waits for a review in WORK', 'Its workflow is gone'], 'Automations');
    A.eq([steps.starts, gone.starts], [[[], ['every 1h (waits for a review in WORK)']], [[], ['every 1h (its workflow is gone)']]], 'WORK\'s list, the Workflow panel and the lead\'s floor tool: held, with its reason');
    A.eq([steps.phone, gone.phone], [['dot', 'waits for a review in WORK'], ['dot', 'its workflow is gone']], 'the phone: no live dot, and why');
    A.eq([steps.chat, gone.chat], ['scheduled, waits for a review in WORK', 'scheduled, its workflow is gone'], '/routine');
    A.ok(/a person reviews them: open the workflow in WORK and press Review steps/.test(steps.tool) && /press Redo in Build Mode to bring it back, or delete the schedule/.test(gone.tool) && !/[Rr]eview/.test(gone.tool), 'the agent\'s routines tool: why, and the way out: ' + JSON.stringify([steps.tool, gone.tool]));
    A.ok(/was not started: the steps of its workflow changed/.test(steps.started) && /was not started: its workflow is not on the station/.test(gone.started), 'and it queues no run that would not start: ' + JSON.stringify([steps.started, gone.started]));
    A.eq([fine.next[0] !== null, fine.tool, fine.started, fine.phone, fine.chat.replace(/next .*/, 'next'), fine.starts, fine.sent.includes('waits')], [true, undefined, 'it was started', ['dot ok', 'every 1h'], 'scheduled, next', [['every 1h'], []], false], 'one that waits for nobody reads as before');
    // three more that kept it from running and were only met at its time (0.17 reread, 2 and 3): the same word on every surface, and no "its steps changed"
    for (const [kind, word, why, at] of [[{ kind: 'desk', who: 'KAI' }, 'KAI needs a desk or computer', 'KAI has no desk or computer on the station, so this schedule does not run: open the workflow in WORK, where a button adds one', 'WORK'],
      [{ kind: 'desk', who: 'KAI and MIRA', many: true }, 'KAI and MIRA need a desk or computer', 'KAI and MIRA have no desk or computer on the station, so this schedule does not run: open the workflow in WORK, where a button adds one', 'WORK'],
      [{ kind: 'crew', step: 2 }, 'step 2 needs another agent', 'the agent of step 2 is not on the station any more, so this schedule does not run: open the workflow in WORK and choose another agent for that step', 'WORK'],
      [{ kind: 'agent', who: 'KAI', was: 'NOVA' }, 'step 1 is KAI now, not NOVA', 'step 1 of its workflow is KAI now and this schedule still names NOVA, so it does not run: open MANAGE › EDIT TASK in SCHEDULES and press SAVE CHANGES', 'SCHEDULES'],
      [{ kind: 'circle' }, 'the belts go round in a circle', 'the belts on the station send work round in a circle, so no workflow can run: open Build Mode and cut the circle it marks', 'SCHEDULES'],
      // and what the spending check would refuse (spend-wait.js)
      [{ kind: 'charge', cause: 'unsettled', exit: 'press COUNT AS $2.00' }, 'waits for a charge to be settled', 'an earlier call has no settled charge, so this schedule does not run: press COUNT AS $2.00', 'USAGE'],
      [{ kind: 'record', cause: 'write', exit: 'restart StarNet' }, 'waits for its spending check', 'the spend record could not be saved, so this schedule does not run: restart StarNet', 'USAGE'],
      [{ kind: 'limit', limit: 'PER AGENT', who: 'KAI', exit: 'raise it in SETTINGS › USAGE' }, 'the PER AGENT limit of KAI is reached', 'the PER AGENT limit of KAI is reached, so this schedule does not run until there is room: raise it in SETTINGS › USAGE', 'USAGE']]) {
      const s = await station(kind), row = waitRow({ enabled: true, waits: () => kind }, { id: 'j1' });
      A.eq([s.next, s.automations, s.starts, s.phone, s.chat, s.tool, s.started], [[null, null, null, null], word.charAt(0).toUpperCase() + word.slice(1), [[], ['every 1h (' + word + ')']], ['dot', word], 'scheduled, ' + word, why, '"Board note" was not started: ' + why + '.'], word + ': on every page, with its way out');
      A.eq(row, { waits: word, waitsWhy: why, waitsAt: at, nextFireAt: null }, word + ': its row');
    }
    A.eq(['steps', 'gone'].map(kind => { const r = waitRow({ enabled: true, waits: () => ({ kind }) }, { id: 'j1' }); return [r.waitsAt, r.stepsChanged, r.workflowGone]; }), [['WORK', true, undefined], ['SCHEDULES', undefined, true]], 'the two before them keep their own flag, and each names the window its way out is in');
    const off = schedulerState({ enabled: true, waits: () => ({ kind: 'steps' }) }), paused1 = store.pauseJob(make(null), 'j1', { now });
    A.eq([(await makeSlashActions({ now: () => now, cron: { jobs: () => paused1, armed: () => true, halted: () => false, scheduler: () => off } }).run('routine', '', { agentId: 'nova' })).text || '', waitOf({ enabled: true }, paused1[0])].map(x => /review/.test(String(x))), [false, false], 'a paused one is paused, and a host that says nothing about it claims nothing');

    /* A ONE-TIME SCHEDULE THE STATION STOPPED UNDER (0.17 hold): it runs again by itself, from step 1, once its claim has run out (cron.js
       planTick, unchanged and the same in 0.16.0). Until then every list said "scheduled", a time already gone and "never run". */
    const MIN = 6e4, due = now + 5 * MIN, limits = { maxRunMs: 8 * MIN, heartbeatStaleMs: 6 * MIN };
    const fresh = store.createJob([], { name: 'Board note', prompt: 'write it', agentId: 'nova', runsLine: true, schedule: cron.parseSchedule('in 5m', now) }, { now, id: 'j1' });
    const claimed = store.claimOnceFire(fresh, 'j1', { now: due }), beat = at => store.renewOnceHeartbeat(claimed, 'j1', { now: due + at });
    const dropped = store.releaseHeldOnce(claimed, 'j1', { dead: true, hold: { binding: 'workflow-review', say: 'It waited.' }, now: due + 9 * MIN });
    // the time it names is the scheduler's own: planTick fires at that instant and not a millisecond sooner
    for (const [name, jobs] of Object.entries({ silent: claimed, 'last sign of life at 1m': beat(MIN), 'at 7m': beat(7 * MIN), 'given a later time': store.updateJob(claimed, 'j1', { schedule: cron.parseSchedule('in 30m', due) }, { now: due }),
      'given a later time after an outside agent began': store.updateJob(store.noteOutsideStart(claimed, 'j1', 'r1'), 'j1', { schedule: cron.parseSchedule('in 30m', due) }, { now: due }), 'its dead claim given up while it waited': dropped })) {
      const at = cron.claimEndsAt(jobs[0], limits), fires = t => cron.planTick(jobs, t, limits).fire.length;
      A.eq([fires(at - 1), fires(at)], [0, 1], name + ': fired exactly then (' + (at - due) / MIN + 'm after it began)');
    }
    for (const [name, jobs] of Object.entries({ unclaimed: fresh, paused: store.pauseJob(claimed, 'j1', { now: due }), settled: store.markRun(claimed, 'j1', { status: 'ok', runId: 'r1' }, { now: due + MIN }), 'an outside agent began it': store.noteOutsideStart(claimed, 'j1', 'r1') }))
      A.eq([cron.claimEndsAt(jobs[0], limits), name === 'unclaimed' ? 0 : cron.planTick(jobs, due + 60 * MIN, limits).fire.length], [null, 0], name + ': no second run to name');
    const lists = async (over, going, jobs = claimed) => {
      const state = schedulerState(Object.assign({ enabled: true, jobs, again: j => (going ? null : cron.claimEndsAt(j, limits)) }, over)), row = Object.assign({}, jobs[0], { nextFireAt: nextFireOf(state, jobs[0]) }, waitRow(state, jobs[0]));
      const tools = makeRoutineTools({ roster: () => new Map([['nova', { id: 'nova', name: 'Nova' }]]), listJobs: () => jobs, scheduler: () => state, describeSchedule: () => ({ when: 'once', next: 'soon' }) });
      const listed = JSON.parse((await tools.listTool.run({}, { agentId: 'nova' })).content), mine = (listed.jobs || listed.routines || listed)[0];
      const host = makeRemoteHost({ now: () => 1, newId: () => 'x', broadcast: () => {}, roster: () => [], liveRuns: () => [], routines: () => [row], scheduler: () => state });
      const chat = await makeSlashActions({ now: () => now, cron: { jobs: () => jobs, armed: () => true, halted: () => false, scheduler: () => state } }).run('routine', '', { agentId: 'nova' });
      const last = new Function('RunOutcome', 'esc', 'fmtRel', 'recordOutcome', 'endMark', A.fnBody(read('frontend/app/windows/routines.js'), 'function lastResult(j)') + '\nreturn lastResult;')(undefined, String, String, () => '', () => '');
      const drawn = new Function('esc', 'human', 'fmtRel', 'schedulerArmed', 'runsLine', 'askedLine', 'lastResult', 'spendLine', 'failureStreakLine', 'deliveryLine', 'failureWords', A.fnBody(read('frontend/app/windows/routines.js'), 'function row(j)') + '\nreturn row;')(String, String, String, true, () => '', () => '', last, ...Array(4).fill(() => ''))(row);
      return { next: [state.nextFireAt, row.nextFireAt, mine.nextFireAt, (await host.routines())[0].nextRunAt], tool: mine.runsAgain, chat: (chat.lines || [chat.text]).join('\n'), home: require('../frontend/app/workview.js').routineView(row, { enabled: true }).last,
        automations: WorkActivity.records({ cron: { enabled: true, jobs: [row] } }, String, due + 2 * MIN)[0].status, card: drawn.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' '), history: /data-act="history"[^>]*disabled/.test(drawn) };
    };
    const end = new Date(due + 8 * MIN).toISOString(), cut = await lists();
    A.eq(cut.next, [end, end, end, end], 'the schedule, its row, the agent\'s tool and the phone: the time it really starts again');
    A.ok(/^Next /.test(cut.automations) && cut.home === 'Last run did not finish', 'Automations and Work: ' + JSON.stringify([cut.automations, cut.home]));
    A.ok(cut.card.includes('next ' + end) && /⚠ did not finish/.test(cut.card) && /Its last run did not finish\. It runs again from the start by itself\./.test(cut.card) && !/never run/.test(cut.card) && !cut.history, 'its card: ' + cut.card);
    A.ok(cut.chat.includes('[scheduled, next ' + end + ']; last run did not finish, it runs again from the start by itself'), '/routine: ' + cut.chat);
    A.eq(cut.tool, 'its last run did not finish, so it runs again from the start by itself', 'the agent\'s tool, so it does not start it a second time');
    for (const [over, when] of [[{ enabled: false }, 'once scheduling is on again'], [{ halted: true }, 'once the E-STOP is lifted'], [{ degraded: true }, 'once the scheduler storage is recovered'], [{ waits: () => ({ kind: 'steps' }) }, 'after the review it waits for in WORK'], [{ waits: () => ({ kind: 'gone' }) }, 'once its workflow is back'],
      [{ waits: () => ({ kind: 'agent', who: 'Vela', was: 'Nova' }) }, 'once the schedule names the right agent'], [{ waits: () => ({ kind: 'desk', who: 'Nova' }) }, 'once every agent of its workflow has a desk or computer'], [{ waits: () => ({ kind: 'crew', step: 2 }) }, 'once every step has an agent'], [{ waits: () => ({ kind: 'circle' }) }, 'once no belts go round in a circle'],
      [{ waits: () => ({ kind: 'charge' }) }, 'once the charge of an earlier call is settled'], [{ waits: () => ({ kind: 'record' }) }, 'once its spending can be checked'], [{ waits: () => ({ kind: 'limit' }) }, 'once its spending limit has room']]) {
      const r = await lists(over);
      A.eq([r.next, r.tool.endsWith('from the start ' + when)], [[null, null, null, null], true], when + ': no time is promised');
    }
    // its claim was given up while it waited (0.17 reread): that run had still begun, and SCHEDULES said "never run" with HISTORY switched off
    for (const [jobs, over, when, card] of [[dropped, { waits: () => ({ kind: 'steps' }) }, 'after the review it waits for in WORK', /Its last run did not finish\. The steps of its workflow changed/], [dropped, { halted: true }, 'once the E-STOP is lifted', /It runs again from the start once the E-STOP is lifted\./],
      [store.claimOnceFire(claimed, 'j1', { now: due + 9 * MIN }).map(j => store.releaseHeldOnce([j], 'j1', { retryAt: due + 10 * MIN, now: due + 9 * MIN })[0]), {}, 'by itself', /It runs again from the start by itself\./]]) {
      const r = await lists(over, false, jobs);
      A.eq([/never run/.test(r.card), r.history, r.home, String(r.tool).endsWith('from the start ' + when), card.test(r.card), jobs[0].fireClaim, jobs[0].cutOffAt], [false, false, 'Last run did not finish', true, true, null, new Date(due).toISOString()], when + ', its claim given up: ' + r.card);
    }
    const off1 = await lists({}, false, store.pauseJob(dropped, 'j1', { now: due + 9 * MIN }));
    A.eq([/⚠ did not finish 2026/.test(off1.card), off1.history, off1.tool], [true, false, undefined], 'switched off meanwhile: it did begin, and nothing is promised');
    A.eq(store.markRun(dropped, 'j1', { status: 'ok', runId: 'r2' }, { now: due + 20 * MIN })[0].cutOffAt, undefined, 'a run that settles ends it');
    const ended = store.markInterrupted(store.claimOnceFire(dropped, 'j1', { now: due + 10 * MIN }), 'j1', { runId: 'r3', startedAt: due + 10 * MIN, closed: true }), moved = store.resumeJob(store.updateJob(ended, 'j1', { schedule: { kind: 'once', runAt: due + 60 * MIN } }, { now: due + 20 * MIN }), 'j1', { now: due + 20 * MIN });
    A.eq([ended[0].lastStatus, moved[0].enabled, moved[0].lastRunAt, (await lists({}, false, moved)).tool], ['error', true, null, undefined], 'one that was ended and then given a new time owes no earlier run');
    const again = await lists({}, true);
    A.eq([again.tool, /did not finish/.test(again.card + again.chat + again.home)], [undefined, false], 'while its second run is going nothing says it is still to come');
    A.report('scheduler-state.test');
  })();
}
