/* node test/autojobs-ui.test.js — source-lock for the SELF-INITIATION entry point in the ROUTINES panel
   (stationui.js). stationui.js is browser-flow (DOM/terminal panels), not node-loadable, so — like
   autonomy-ui.test.js / newhero-reset.test.js — we lock the invariant by reading the source: the ROUTINES panel
   must expose a "propose standing jobs" control that routes through AutoJobStore.propose() and refreshes the list,
   so the manual entry point can never silently disappear or drift off the store API. */
'use strict';
const { readSidecarSource } = require('./helpers/source');
const A = require('./_assert.js');
const fs = require('fs');
const path = require('path');

const src = fs.readFileSync(path.join(__dirname, '../frontend/app/windows/routines.js'), 'utf8');   // ROUTINES window extracted from stationui.js (BUILDERS split)
const chatSrc = fs.readFileSync(path.join(__dirname, '../frontend/app/chat.js'), 'utf8');
const { AutoJobStore } = require('../frontend/app/autojobstore.js');

// the button exists in the ROUTINES panel.
A.ok(/id="rt-propose"/.test(src), 'the ROUTINES panel has a propose-standing-jobs button (#rt-propose)');
// it routes through the store's propose() (not some ad-hoc path).
A.ok(/AutoJobStore\.propose\(/.test(src), 'the button calls AutoJobStore.propose()');
A.ok(/r\.scheduled \+ ' schedule' \+ \(r\.scheduled === 1 \? '' : 's'\) \+ ' added'/.test(src), 'the toast says "2 schedules added", never "schedules scheduled"');
// it is guarded so a missing store degrades, never throws.
A.ok(/typeof AutoJobStore\s*[!=]==\s*'undefined'/.test(src), 'the handler guards on AutoJobStore being present');
// after scheduling it refreshes the routines list so new jobs appear inline.
A.ok(/AutoJobStore\.propose\([\s\S]{0,200}refresh\(\)/.test(src), 'after proposing it refreshes the routines list');

// E-STOP preserves enabled intent while freezing the global scheduler. Every browser consumer must use BOTH
// facts or it promises work over a durable stop.
A.ok(/schedulerArmed = j && j\.scheduler \? !j\.scheduler\.held/.test(src),
  'the ROUTINES panel prefers the shared server scheduler state');
{
  const vm = require('node:vm');
  const fn = A.fnBody(src, 'function row(j) {');
  const ctx = { schedulerArmed: true, esc: String, fmtRel: String, human: String,
    runsLine: () => '', failureWords: String, lastResult: () => '', spendLine: () => '', failureStreakLine: () => '', deliveryLine: () => '' };
  vm.createContext(ctx); vm.runInContext(fn + '\nthis.row = row;', ctx);
  const atTime = '2027-01-01T09:00:00Z', job = { id: 'j', enabled: true, nextRunAt: atTime };
  A.ok(ctx.row(job).includes('next ' + atTime), 'legacy host keeps its eligible countdown');
  // the model a schedule was given for itself (an agent can set one): changing its agent's model does nothing for it, so the card names it
  A.eq([{ source: 'routine', model: 'openai/gpt-5.5' }, { source: 'agent', model: 'openai/gpt-5.5' }, null].map(wire => (/ · runs on ([^<]*)/.exec(ctx.row({ ...job, wire })) || [])[1]),
    ['gpt-5.5', undefined, undefined], 'the card names a schedule\'s own model, and nothing when it follows its agent');
  A.ok(!ctx.row({ ...job, nextFireAt: null }).includes('next ' + atTime), 'server null fire wins over stored time and legacy armed state');
  // its workflow's steps changed without a review: the run will refuse, so the card says so before it does, once (0.17 hold)
  const waits = ctx.row({ ...job, stepsChanged: true, waits: 'waits for a review in WORK', lastError: 'The workflow or schedule changed. Reopen it in Work and review the steps.' });
  A.ok(/It does not run until you review them: open the workflow in WORK and press Review steps\./.test(waits) && !/Reopen it in Work/.test(waits), 'a schedule that waits for a review says so, and where: ' + waits.slice(0, 400));
  A.ok(waits.includes('next —') && !waits.includes(atTime), 'and it names no next run, since it would not run then');
  A.ok(!/Review steps/.test(ctx.row(job)), 'no other one does');
  const badge = over => /(○ waiting|● scheduled|● running)/.exec(ctx.row({ ...job, ...over }))[1];
  A.eq([badge({ stepsChanged: true, waits: 'waits for a review in WORK' }), badge({ workflowGone: true, waits: 'its workflow is gone' }), badge({}), badge({ waits: 'x', inFlight: true })],
    ['○ waiting', '○ waiting', '● scheduled', '● running'], 'a lit "scheduled" stands only beside a schedule that will run by itself');
  // SCHEDULING IS OFF stands above the list: no card beside it says "scheduled" (12-24)
  ctx.schedulerArmed = false;
  const state = over => /○ [a-z ]+|● [a-z]+/.exec(ctx.row({ ...job, nextFireAt: null, ...over }))[0].trim();
  A.eq([state({}), state({ enabled: false }), state({ inFlight: true }), state({ waits: 'x' })], ['○ scheduling is off', '○ paused', '● running', '○ waiting'], 'with the switch off a card promises nothing');
  ctx.schedulerArmed = true;
  // a run under way: its own start is no "next 3m ago", and it is no schedule that has never run
  ctx.fmtRel = t => t === atTime ? 'in 2h' : '3m ago';
  const nextOf = over => / next (.*?) ·/.exec(ctx.row({ ...job, ...over }))[1], then = '2026-01-01T09:00:00Z';
  A.eq([nextOf({ inFlight: true, nextFireAt: then }), nextOf({ inFlight: true, nextFireAt: atTime }), nextOf({ nextFireAt: then })], ['—', 'in 2h', 'now'], 'next is never in the past');
  ctx.fmtRel = String;
  const last = new Function('fmtRel', 'esc', A.fnBody(src, 'function lastResult(j) {') + '\nreturn lastResult;')(String, String);
  A.eq([last({ inFlight: true }), last({})].map(h => h.replace(/<[^>]+>/g, '')), ['—', 'never run'], '"never run" only while it does not run');
  // 12-24: a run made while the computer's clock stood a year ahead read "✓ ok in 366d"
  const ran = lastRunAt => ({ lastStatus: 'ok', lastRunAt }), plain = h => h.replace(/<[^>]+>/g, ''), early = '2026-01-01T09:00:00Z';
  A.eq([last(ran(new Date(Date.now() + 366 * 864e5).toISOString())), last({ ...ran(early), lastRunClock: 'wrong' }), last(ran(early))].map(plain), ['✓ ok while the computer’s clock was wrong', '✓ ok while the computer’s clock was wrong', '✓ ok ' + early], 'a time that cannot be is not shown as if it were one');
  // its workflow is not on the station any more (an Undo past its making): never "review the steps", there are none
  const gone = ctx.row({ ...job, workflowGone: true, nextFireAt: null, waits: 'its workflow is gone', lastError: 'The workflow of this schedule is not on the station any more. Press Redo in Build Mode to bring it back, or delete the schedule.' });
  A.ok(/Its workflow is not on the station any more, so this schedule cannot run\. Press Redo in Build Mode to bring it back, or delete the schedule\./.test(gone) && gone.match(/Press Redo/g).length === 1 && !/[Rr]eview/.test(gone) && gone.includes('next —'), 'a schedule without its workflow says so once: ' + gone.slice(0, 400));
  const starts = new Function('esc', 'agentLabel', 'stepAgent', A.fnBody(src, 'function runsLine(j) {') + '\nreturn runsLine;')(String, String, () => null), wf = { agentId: 'nova', runsLine: true, dockId: 'wf_' + 'a'.repeat(24) + '_d0' };
  A.eq([starts({ ...wf, workflowGone: true, waits: 'its workflow is gone' }), /Verify the first step in Work/.test(starts(wf))], ['starts a workflow', true], 'and nothing sends the person to check a first step that is not there');
  // a desk that is away, or step 1 with another agent: the station's own sentence, once, and no next run (0.17 reread, 2 and 3)
  const DESK = 'KAI has no desk or computer on the station, so this schedule does not run: open the workflow in WORK, where a button adds one', desk = over => ctx.row({ ...job, waits: 'KAI needs a desk or computer', waitsWhy: DESK, waitsAt: 'WORK', nextFireAt: null, ...over });
  const away = desk({ lastError: 'KAI has no desk or computer on the station, so this workflow cannot run. Open it in WORK: a button there adds one.' });
  A.ok(away.includes('<div class="mc-detail">' + DESK + '.</div>') && away.match(/no desk or computer/g).length === 1 && away.includes('next —') && /○ waiting/.test(away), 'the card of one whose agent has no desk: ' + away.slice(0, 500));
  A.eq(starts({ ...wf, waits: 'KAI needs a desk or computer' }), 'starts a workflow', 'and nothing sends the person to check its first step');
  A.ok(/Its time has passed, so it runs once when that is done\./.test(desk({ schedule: { kind: 'once', runAt: 1 } })) && !/Its time has passed/.test(away), 'a one-time one that is overdue still owes its run');
  A.ok(desk({ lastError: 'offline' }).includes('offline'), 'another failure is still shown');
  A.ok(desk({ lastError: 'KAI has no desk or computer on the station any more, so the rest was not started. Open the workflow in WORK: a button there adds one' }).includes('so the rest was not started'), 'and so is a run that ended before its last step');
  // a one-time one whose time came while it waited still owes its run, so the card says when it comes (0.17 hold, A1)
  const oneTime = (runAt, over) => ctx.row({ ...job, stepsChanged: true, waits: 'waits for a review in WORK', schedule: { kind: 'once', runAt }, ...over }), past = Date.parse('2020-01-01T09:00:00Z');   // runAt is a number (cron.js parseSchedule)
  A.ok(/Its time has passed, so it runs once after your review\./.test(oneTime(past)), 'overdue: it runs after the review');
  A.ok(/Its time has passed, so it runs once when the workflow is back\./.test(oneTime(past, { stepsChanged: undefined, workflowGone: true })), 'overdue without its workflow: it runs when that is back');
  A.ok(![oneTime(Date.parse('2999-01-01T09:00:00Z')), oneTime(past, { enabled: false }), oneTime(past, { schedule: { kind: 'cron' } })].some(html => /Its time has passed/.test(html)), 'not before its time, not while paused, and not a repeating one');
  ctx.schedulerArmed = false;
  A.ok(!ctx.row(job).includes('next ' + atTime), 'legacy held host keeps its old countdown gate');
  A.ok(ctx.row({ ...job, nextFireAt: atTime }).includes('next ' + atTime), 'shared fire is the new host authority');

  const once = { ...job, enabled: false, schedule: { kind: 'once' }, nextRunAt: null, state: 'error', lastRunAt: atTime };
  const failed = ctx.row(once);
  A.ok(failed.includes('failed') && !failed.includes('paused'), 'a settled failed one-shot is failed, not paused');
  A.ok(!failed.includes('data-act="toggle"') && failed.includes('data-act="resched"'), 'only Reschedule can re-arm a failed one-shot');
  A.ok(ctx.row({ ...once, state: 'paused', lastPressAt: atTime }).includes('data-act="toggle"'), 'an early press shown as last run does not hide Enable on a real pause');
  A.ok(ctx.row({ ...once, schedule: { kind: 'interval' }, disabledReason: 'consecutive-failures' }).includes('data-act="toggle"'), 'an auto-paused repeat remains resumable');
}
A.eq(AutoJobStore._cronRunnable({ enabled: true, halted: true }), false,
  'self-initiation confirmations treat E-STOP as not runnable');
A.eq(AutoJobStore._cronRunnable({ enabled: true, halted: false }), true,
  'self-initiation confirmations recognize a genuinely armed scheduler');
A.eq(AutoJobStore._cronRunnable({ enabled: true, scheduler: { held: 'degraded' } }), false,
  'self-initiation confirmations share the storage hold');
A.ok(/scheduler && scheduler\.halted \? 'stopped \(E-STOP\)'/.test(chatSrc),
  '/cron names the durable E-STOP instead of reporting scheduler on');

/* ROUTINE ROW FEEDBACK (stranded-user sweep, 2026-08-22): a row must survive a job without `skills`
   (an unguarded `j.skills.length` threw and the catch painted "sidecar offline"), must say it runs the
   WHOLE line when the record carries runsLine, and must show the line's recorded spend (lastUsd). */
A.ok((src.match(/j\.skills\.length/g) || []).length === 1 && /Array\.isArray\(j\.skills\) \? j\.skills\.length/.test(src), 'routine row only reads j.skills.length behind the Array.isArray guard');
A.ok(/Array\.isArray\(j\.skills\)/.test(src), 'routine row guards the skills array');
A.ok(/runs the <b>/.test(src) && /j\.runsLine !== true\) return 'runs as '/.test(src), "a runsLine routine says it runs the line; others keep 'runs as'");
A.ok(/Build\.lineOfAgentInfo/.test(src), 'the line name/dock count come from the compiled plan (Build.lineOfAgentInfo), never guessed');
A.ok(/Number\(j\.lastUsd\)/.test(src) && /mc-spend/.test(src), 'the row shows the recorded spend (lastUsd)');

// the delivery-backlog ceiling is the SERVER's (GET /api/cron .maxPendingDeliveries), never a hardcoded copy; the
// EDIT TASK textarea is capped and the save refuses a request over the update route's 64 KB body limit
A.ok(/maxPendingDeliveries = (j && Number(j.maxPendingDeliveries)) || 0;/.test(src) && !/pending.length >= 100/.test(src), 'deliveryLine quotes the server backlog ceiling (no hardcoded 100)');
A.ok(/data-edit-prompt rows="5" maxlength="' \+ EDIT_PROMPT_MAX \+ '"/.test(src) && /EDIT_BODY_MAX = 1 << 16/.test(src), 'EDIT TASK is capped under the 64 KB update body');
const idx = readSidecarSource();
A.ok(/maxPendingDeliveries: cronStore.MAX_PENDING_DELIVERIES/.test(idx), 'GET /api/cron exposes the backlog ceiling');
/* The REAL deliveryLine, sliced and run (review 2026-10-23): the backlog collapse leaves ONE receipt that stands for
   many (`superseded`), and the driver defers on that undelivered total — so the row must say so; a routine the
   Commander paused holds its results until resumed, so it never promises a retry. */
{
  const vm = require('vm');
  const m = src.match(/\n {4}function deliveryLine\(j\) \{[\s\S]*?\n {4}\}\n/);
  A.ok(!!m, 'fixture: deliveryLine is sliceable from routines.js');
  const ctx = { esc: s => String(s), wallClock: () => '09:00', fmtRel: () => '1m ago', maxPendingDeliveries: 100 };
  vm.createContext(ctx);
  vm.runInContext(m[0] + '\nthis.deliveryLine = deliveryLine;', ctx);
  const past = new Date(Date.now() - 3600000).toISOString();
  const collapsed = ctx.deliveryLine({ enabled: true, state: 'scheduled',
    finalization: { runId: 'r100', state: 'pending', superseded: 99, nextAttemptAt: past } });
  A.ok(/1 result awaiting delivery/.test(collapsed), 'one collapsed receipt reads as one result awaiting delivery');
  A.ok(/new runs deferred until the destination recovers/.test(collapsed), 'a receipt standing for 100 undelivered results says new runs are deferred (the driver defers on undeliveredCount)');
  const few = ctx.deliveryLine({ enabled: true, state: 'scheduled',
    finalization: { runId: 'r3', state: 'pending', superseded: 2, nextAttemptAt: past } });
  A.ok(!/deferred/.test(few) && /next retry 09:00/.test(few), 'below the ceiling: a retry time, no deferral claim');
  const held = ctx.deliveryLine({ enabled: false, state: 'paused',
    finalization: { runId: 'p1', state: 'pending', superseded: 120, nextAttemptAt: past } });
  A.ok(/held until the schedule is resumed/.test(held), 'a paused routine says its result is held until it is resumed');
  A.ok(!/next retry/.test(held) && !/deferred/.test(held), 'a paused routine promises no retry and no deferred runs');
  const autoPaused = ctx.deliveryLine({ enabled: false, state: 'error', disabledReason: 'consecutive-failures',
    finalization: { runId: 'e1', state: 'pending', nextAttemptAt: past } });
  A.ok(/next retry 09:00/.test(autoPaused) && !/held/.test(autoPaused), 'an auto-paused routine still delivers its notice (not held): its retry is shown');
}

/* ---------- org P16 (2026-10-14): one arm rule, a true status line, one switch name, RUN BY ---------- */
{
  // the create-state line tells the truth for each of the four states (never "will not run until you enable" while saving arms)
  A.ok(src.includes("'Scheduling is off. Saving turns it on for the whole station, so every saved schedule runs at its time.'"), 'a never-set switch: the line says scheduling is off and saving turns it on — the INBOX form\'s own words');
  A.ok(src.includes('id="rt-add">▸ SAVE SCHEDULE<'), 'the SCHEDULES save key wears the INBOX key\'s ▸');
  A.ok(src.includes("(j && j.armSet) ? 'Scheduling is off — you turned it off. Saving keeps it off"), 'an explicit OFF: saving keeps it off (armSet from GET /api/cron)');
  A.ok(!src.includes('it will not run automatically until you enable scheduling'), 'the old line that contradicted arm-on-save is gone');
  // (org wire AUTO-P16-2) the lines send the Commander to a page that exists, by its key: AUTOMATE calls the routines page 'Schedules'
  const autoSrc = fs.readFileSync(path.join(__dirname, '../frontend/app/windows/automation.js'), 'utf8');
  const jobsPage = (autoSrc.match(/const labels = \{ routines: '([^']+)'/) || [])[1];
  A.eq(jobsPage, 'Schedules', 'fixture: AUTOMATE labels the routines page Schedules');
  A.ok(!/Active Routines/.test(src), 'no line sends the Commander to an "Active Routines" no page is called');
  A.ok(src.includes('Saving keeps it stopped: it runs only after you press ▶ TURN SCHEDULING ON in ' + jobsPage + '.') && src.includes('Saving keeps it off: press ▶ TURN SCHEDULING ON in ' + jobsPage + ' when'), 'the E-STOP and OFF lines name the key and the page it is on');
  A.ok(src.includes('nothing runs until you press ▶ TURN SCHEDULING ON in WORK › AUTOMATIONS › ' + jobsPage.toUpperCase() + "'") && !/until you resume it in AUTOMATE/.test(src), 'the E-STOP save toast names the key, never a RESUME there is none of');
  // one switch name: ▶ TURN SCHEDULING ON / ⏸ TURN SCHEDULING OFF
  A.ok(!/ENABLE SCHEDULING<|RESUME SCHEDULING<|DISABLE SCHEDULING</.test(src), 'no ENABLE / RESUME / DISABLE SCHEDULING keys remain');
  A.eq((src.match(/>▶ TURN SCHEDULING ON</g) || []).length >= 3, true, 'E-STOP, OFF and the save note all offer ▶ TURN SCHEDULING ON');
  A.ok(src.includes('>⏸ TURN SCHEDULING OFF</button>'), 'the armed state offers ⏸ TURN SCHEDULING OFF');
  // the save says what it did: armedNow → "scheduling is now on"; offByChoice → the switch, never a silent override
  A.ok(src.includes("msgEl.textContent = '✓ saved · scheduling is now on'") && src.includes('r.scheduler.offByChoice') && src.includes('id="rt-msg-arm"'), 'the save confirm follows the server verdict');
  // RUN BY: agents, then workflows; a workflow posts its first step's agent + BAY + runsLine:true
  A.ok(src.includes("'<label class=\"sn-menu-field\">Run by<select id=\"rt-agent-select\"") && /optgroup label="AGENTS"[\s\S]*optgroup label="WORKFLOWS"/.test(src), 'RUN BY lists agents, then workflows');
  A.ok(src.includes("dockId: line ? line.dockId : undefined, runsLine: line ? true : undefined,"), 'a workflow choice posts dockId + runsLine:true (the line-schedule path)');
  /* (org wire AUTO-P16-3) a draft opened into the form never inherits a WORKFLOW picked earlier: the REAL applyDraftAgent over a fake form */
  {
    const autoSrc = fs.readFileSync(path.join(__dirname, '../frontend/app/windows/automation.js'), 'utf8');
    const m = autoSrc.match(/\n  function applyDraftAgent\(body, agentId\) \{[\s\S]*?\n  \}\n/);
    A.ok(!!m && /applyDraftAgent\(body, draft\.agentId\);/.test(autoSrc), 'openDraft applies the draft\'s agent through applyDraftAgent');
    const applyDraftAgent = new Function('Event', m[0] + '; return applyDraftAgent;')(class { constructor(t) { this.type = t; } });
    const form = (selValue) => {
      const clicked = [], changes = [];
      const btns = ['nova', 'ada'].map(id => ({ dataset: { agent: id }, click: () => clicked.push(id) }));
      const sel = { value: selValue, options: [{ value: 'nova' }, { value: 'ada' }, { value: 'line:L1' }], dispatchEvent: e => changes.push([e.type, sel.value]) };
      return { clicked, changes, sel, body: { querySelectorAll: q => (q === '.rt-agent-btn' ? btns : []), querySelector: q => (q === '#rt-agent-select' ? sel : null) } };
    };
    let f = form('line:L1'); applyDraftAgent(f.body, 'ada');
    A.ok(f.clicked.join() === 'ada' && !f.changes.length, 'a draft naming an agent aboard picks that agent (its button clears the workflow pick)');
    f = form('line:L1'); applyDraftAgent(f.body, undefined);
    A.ok(f.sel.value === 'nova' && f.changes.length === 1 && f.changes[0][0] === 'change', 'a draft naming no agent puts RUN BY back on an agent when a workflow was picked: ' + JSON.stringify(f.changes));
    f = form('line:L1'); applyDraftAgent(f.body, 'ghost');
    A.ok(f.sel.value === 'nova' && f.changes.length === 1, '…and so does a draft whose agent is not aboard');
    f = form('ada'); applyDraftAgent(f.body, 'ghost');
    A.ok(f.sel.value === 'ada' && !f.changes.length && !f.clicked.length, 'an agent already picked is kept as before');
    A.ok(/if \(v\.indexOf\('line:'\) === 0\) \{ routineLineKey = v\.slice\(5\);[^\n]*\n\s*routineLineKey = null;/.test(src), 'the select\'s change handler clears the workflow pick for an agent value (what the reset relies on)');
  }
  const wfw = fs.readFileSync(path.join(__dirname, '../frontend/app/windows/workflows.js'), 'utf8');
  A.ok(/function startLines\(\)[\s\S]*Wl\.entryDocksOf/.test(wfw) && /showJob, startLines,/.test(wfw), 'WORKFLOWS exports each line\'s schedule entry (its first routed step) for RUN BY');
  // the server: one rule for the form, the INBOX form and station.start_line
  A.ok(/function armOnSaveIfUnset\(\) \{\n  if \(cronArmed \|\| cronArmSet\) return false;/.test(idx), 'arm on save only when the switch was never set');
  // (org wire AUTO-P16-1) every SAVE path: handleCronCreate, startLineFor, routine.create's armScheduler, /routine add's host create and
  // away builds (0.17 review A5: turning them on switched scheduling back on over an explicit OFF; away-builds-scheduling.test.js)
  A.ok((idx.match(/armOnSaveIfUnset\(\)/g) || []).length === 6, 'handleCronCreate, startLineFor, routine.create, /routine add and away builds all use the one rule (definition + 5 callers)');
  A.ok(/if \(enabled === true\) \{ armOnSaveIfUnset\(\); return cronArmed; \}/.test(idx), 'routine.create\'s default arm never overrides an explicit OFF');
  const mkt = fs.readFileSync(path.join(__dirname, '../frontend/app/marketplace.js'), 'utf8');
  const mr = mkt.slice(mkt.indexOf('function makeRoutine(r, values, schedule, tz) {'), mkt.indexOf('function makeRoutine(r, values, schedule, tz) {') + 4200);
  A.ok(/\n\s*arm: true\n\s*\};/.test(mr) && /const sch = \(d && d\.scheduler\) \|\| null/.test(mr), 'RECIPES › SCHEDULE IT saves with arm:true and reads the server\'s scheduler verdict');
  A.ok(/name: r\.name, prompt, schedule, tz, agentId,/.test(mr) && /SchedPicker\.html\(\{ inputId: 'mkt-l-custom', compact: true \}\)/.test(mkt) && !/>CADENCE</.test(mkt), 'its time comes from the one picker, in this computer\'s time zone');
  A.ok(/else if \(sch && !sch\.armed\) note\('schedule saved: '/.test(mr) && /sch\.offByChoice \? ' \(you turned it off\)' : ''/.test(mr) && /sch && sch\.armedNow \? ' · scheduling is now on' : ''/.test(mr), '…and never says "scheduled" about one that cannot fire');
  A.ok(/armSet: !!cronArmSet/.test(idx) && /armedNow: armedNow, offByChoice: !cronArmed && !!cronArmSet/.test(idx), 'GET /api/cron and the create reply carry armSet / armedNow / offByChoice');
}
/* THE CARD SAYS WHAT ITS HISTORY LINE SAYS (0.17 sweep F10): a run on a subscription read "$0" on the card and "subscription" in HISTORY. */
{
  const { functionSourceIn, sidecarTopLevelFunction } = require('./helpers/source');
  const RunOutcome = require('../frontend/app/runoutcome.js');
  const card = new Function('esc', 'RunOutcome', ['perFireLine', 'spendLine', 'historyLine'].map(n => functionSourceIn(src, n)).join('\n') + '\nreturn { spendLine, historyLine };')(v => String(v), RunOutcome);
  const cost = (job, run) => [card.spendLine({ lastRunAt: 'x', ...job }).replace(/<[^>]*>/g, '').replace(/^ · /, ''), card.historyLine({ reason: 'done', ...run }).split(' · ')[2]];
  A.eq(cost({ lastUsd: 0, lastBill: 'subscription' }, { usd: 0, unmetered: true }), ['subscription', 'subscription'], 'a run on a sign-in plan');
  A.eq(cost({ lastUsd: 0, lastBill: 'unknown' }, { usd: 0, spendUnknown: true }), ['spend unknown', 'spend unknown'], 'a run whose spend was never settled');
  A.eq(cost({ lastUsd: 0, lastBill: '' }, { usd: 0 }), ['$0', '$0'], 'a proven zero stays $0');
  A.eq(cost({ lastUsd: 0 }, { usd: 0 }), ['$0', '$0'], 'an old record nothing is known about keeps what it shows');
  A.eq(cost({ lastUsd: 0.123, lastBill: 'unknown', runsLine: true }, { usd: 0.0042 }), ['at least $0.12 line', '$0.0042'], 'a line with one unsettled step names the amount as a floor');

  // the station: a local model draws on no sign-in, and an old record takes the word its own run row proves
  const rows = { plan: { runId: 'plan', provider: 'codex', unmetered: true }, local: { runId: 'local', provider: 'ollama', unmetered: true }, lost: { runId: 'lost', spendUnknown: true }, paid: { runId: 'paid', usd: 0 } };
  const billing = { classOf: p => (p === 'ollama' ? 'local' : 'subscription') };
  const host = new Function('runStore', 'billing', 'RunOutcome', ['billedRow', 'fireBill'].map(n => sidecarTopLevelFunction(n).split('\n')[0]).join('\n') + '\nreturn { billedRow, fireBill };')({ latest: id => rows[id] || null }, billing, RunOutcome);
  A.eq(['plan', 'local', 'lost', 'paid', 'gone'].map(id => host.fireBill([id])), ['subscription', '', 'unknown', '', ''], 'what each run proves');
  A.eq([host.fireBill(['plan', 'paid']), host.fireBill(['plan', 'lost'])], ['', 'unknown'], 'a line is a subscription only when every step was');

}
A.report('autojobs-ui.test');
