/* sidecar/routing/linejobs.js — LINE JOBS (2026-09-30, Andrew: "the easiest conveyor system we can possibly put together … clear as
   day"). Every job sent down a work line — from the WORKFLOWS window, or the Workflow panel's RUN ONE REAL JOB (one route, POST
   /api/routing/sample) — is kept as ONE record: what was asked, the line it rode, each step's run, what came out, what it cost and
   how it ended, plus what the Commander changed because of it (a suggested fix used or put back, a result kept as the example) and
   which earlier job it re-ran. The WORKFLOWS window and the OUTBOX open the same record, after a reload or a restart.

   TRUTH: a record says only what the route recorded. Its status is the route's own verdict (delivered = the route's `completed`:
   every stage ran clean and the line ships to the OUTBOX), its runs are runs.jsonl rows, its output is what the line delivered,
   and a job the station restarted under is said as interrupted — never left "running".

   SEND TO (2026-10-10): a job one line's OUTBOX handed on to another line is a record of ITS line, carrying `from` — the line
   and job it came from — and the job it came from carries `sentTo`, the line and job it went on to. Each line's result stays its
   own (the sending job's output is still what that line delivered); the two records point at each other.
   (2026-10-11 repair) A handed-on job's `text` is the job AS IT FIRST ARRIVED (never the machine frame the line was handed —
   2000 characters of it lost what the sending line delivered) and `handedIn` is what the sending line delivered (MAX_OUTPUT).
   A REFUSED hand-off links the sending job with sentTo.refused = why, so no surface says "sent on" for work that was not; a
   standing refusal (the same line, the same reason, back to back) is counted on ONE record (`repeats`), never a new record
   per job pushing every line's history out of the store.

   EVERY ENTRY IS A RECORD (line-job-runner, 2026-11-03): a chat message that rides a line, a scheduled or Run Now fire, a webhook or
   folder trigger, a SEND TO hand-off, a job you send and a step-through test each keep one (sidecar/routing/line-runner.js opens and
   settles them). Additive fields: `entry` (which door: channel | schedule | manual | trigger | sendto | sample | steptest), `outcome`
   (RunOutcome.LINE_OUTCOMES: how the job ended) and `stop` { code (RunOutcome.LINE_STOPS), why, agentId?, dockId? } (where its walk
   stopped). `status` stays the word every older reader knows (RunOutcome.lineStatus(outcome)); a record written before the codes has
   neither field and is read through its status (RunOutcome.lineOutcomeOf). Status 'paused' is a step-through test waiting on you: boot
   keeps it (an older build reads it as interrupted). Only the job's own finish rewrites a record.
   FAIR RETENTION: the store still keeps MAX_JOBS records in all, but the one that goes is the OLDEST FINISHED record of the line
   holding the most records — never a running or paused one — so one busy chat line cannot push every other line's history out.

   A JOB HELD FOR A PERSON (line-hold lane): a walk that stopped at a reviewer's gate is status 'held' with its saved walk (the version 1
   continuation). checkpoint writes it; claimDecision records ONE person's word on it (exactly-once: token + revision); refuseDecision marks a
   claimed decision refused when the station's authority changed while it waited, with the reason on the record (resumeRefused) and the job
   still held; boot turns a stage that was written down as an intent and never recorded into an UNCERTAIN attempt, which nothing runs.
   list() keeps every held row beside its limit (a hold is the one record nobody else finds: the window's page of the newest 100 used to lose it).
   THE STAGES OF AN UNFINISHED JOB (GitHub #191; additive `stages`): a job that is out says which of its stages started and how each
   stands - { runId, agentId, dockId, name?, entry?, state, at, endedAt?, outcome?, usd? }, oldest first, state 'running' | 'done' |
   'interrupted' | 'uncertain'. stage() writes a stage down BEFORE its run starts and again when the run reported back, so the saved record
   names the run, the agent and the bay that are working now beside every stage that already ran - it used to say runs: [] until the job
   ended. A job with a saved walk reads its stages off the continuation's attempts (one ledger, never two); a FINISHED job keeps none
   (its `runs` are its stages' durable rows). boot() turns a stage the station stopped in into 'interrupted', names it in the record's
   sentence and its stop, and counts what the finished stages cost.
   Pure: state in, state out ({ jobs: [...] }, newest last). The sidecar persists it (makeDomainStore → line-jobs.json). */
'use strict';
const RunOutcome = require('../../frontend/app/runoutcome.js');   // the line's stop codes and outcomes (LINE_STOPS / LINE_OUTCOMES)
const Continuation = require('./line-continuation.js');
const Accounting = require('./line-accounting.js');
const Verdict = require('./verdict.js');
const owns = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const PRESERVED_SOURCE = Symbol('line-jobs original non-rewriteable rows');

const MAX_JOBS = 120;       // newest kept; an older record drops off (its runs and transcripts stay in the logbook)
const MAX_TEXT = 2000;       // sample input and saved history. Schedules may execute longer prompts.
const MAX_OUTPUT = 12000;    // what the line delivered
const MAX_RUNS = 40;
const MAX_HELD = 40;        // jobs waiting for a person at once: a held job carries its whole saved walk and is never trimmed, so the count is bounded
const MAX_NOTES = 12;
const MAX_NOTE = 2000;
const STATUSES = Object.assign(Object.create(null), { running: 1, paused: 1, held: 1, delivered: 1, problem: 1, stopped: 1, failed: 1, interrupted: 1 });
const LIVE = Object.assign(Object.create(null), { running: 1, paused: 1, held: 1 });
const ENTRIES = Object.assign(Object.create(null), { channel: 1, schedule: 1, manual: 1, trigger: 1, sendto: 1, sample: 1, steptest: 1 });
const NOTE_KINDS = { fix: 1, example: 1, putback: 1 };
const ID_RE = /^job-[a-z0-9]{8,24}$/;
const KEY_RE = /^[A-Za-z0-9_.:-]{1,120}$/;   // a line key (its oldest machine's prop id) / a dock id / a run id / an agent id

const str = (v, max) => String(v == null ? '' : v).slice(0, max);
const num = v => (typeof v === 'number' && isFinite(v) && v >= 0 ? v : 0);
const key = v => { const s = str(v, 120).trim(); return KEY_RE.test(s) ? s : ''; };

// (typed-outcomes) a step's record keeps its run's OUTCOME (and finishReason) beside the reason: the WORKFLOWS window's "which step did not
// finish" reads RunOutcome.ofRow off it, and a provider-cut step ends 'done' too. A record with no reason proves no ending: 'error', never 'done'.
// Review 4.3: a failed step keeps its run's own failureCode (bounded), so its words name the real code, never the generic run_failure.
const OUTCOME_RE = /^[a-z_]{1,24}$/;
const FAILURE_CODE_RE = /^[A-Za-z0-9_.:-]{1,80}$/;
function normRun(r) {
  if (!r || typeof r !== 'object' || !key(r.runId)) return null;
  const out = { runId: key(r.runId), agentId: key(r.agentId), dockId: key(r.dockId) || null, reason: str(r.reason, 40) || 'error', usd: num(r.usd) };
  if (OUTCOME_RE.test(str(r.outcome, 24))) out.outcome = str(r.outcome, 24);
  if (FAILURE_CODE_RE.test(str(r.failureCode, 80))) out.failureCode = str(r.failureCode, 80);
  if (r.finishReason === 'length' || r.finishReason === 'content_filter') out.finishReason = r.finishReason;
  if (r.clarifying === true) out.clarifying = true;
  if (r.unmetered === true) out.unmetered = true;         // (0.17 sweep F10) what a $0 is: a sign-in plan's run…
  if (r.spendUnknown === true) out.spendUnknown = true;   // …or one whose spend nobody settled
  return out;
}
// a job written before its steps kept that, as its page reads it: a $0 step takes the word its own run row still proves (rowOf(runId))
function withBill(job, rowOf) {
  return !job || !Array.isArray(job.runs) ? job : Object.assign({}, job, { runs: job.runs.map(r => {
    const row = r.usd > 0 || r.unmetered || r.spendUnknown ? null : rowOf(r.runId);
    return row && (row.unmetered || row.spendUnknown) ? Object.assign({}, r, row.spendUnknown ? { spendUnknown: true } : { unmetered: true }) : r;
  }) });
}
/* A SCHEDULE'S HISTORY lists the run each fire began with. For a workflow that is step 1 alone, so the line said step 1's cost and time as if
   they were the fire's (12-24). ofFire(state, runId, rowOf) -> what the job of that run says of the whole: cost, time, tools, files, and
   `working` while its steps still go on. { firstStep: true } where no job of it is kept any more: the row is step 1's, and says so. */
function ofFire(state, runId, rowOf) {
  const steps = j => j.runs.length ? j.runs : j.stages || [], id = String(runId || '');
  const j = id && state && Array.isArray(state.jobs) ? state.jobs.filter(x => steps(x).some(r => r.runId === id)).pop() : null;
  if (!j) return { firstStep: true };
  const rows = steps(j).map(r => rowOf(r.runId)).filter(Boolean), sum = f => rows.reduce((n, r) => n + (Number(f(r)) || 0), 0), working = j.status === 'running';
  return Object.assign({ usd: working ? sum(r => r.usd) : j.usd, spendUnknown: rows.some(r => r.spendUnknown), unmetered: rows.length > 0 && rows.every(r => r.unmetered),
    toolsOk: sum(r => r.toolsOk), artifacts: sum(r => (r.artifacts || []).length) },
    working ? { working } : null, j.endedAt > j.startedAt ? { durationMs: j.endedAt - j.startedAt, at: j.endedAt } : null, j.error ? { error: j.error } : null);
}
function normNote(n) {
  if (!n || typeof n !== 'object' || !NOTE_KINDS[n.kind]) return null;
  // role: the step's NAME when it has one (setPropLabel keeps 48 characters), else its role — kept whole, never cut mid-word
  return { kind: n.kind, at: num(n.at), dockId: key(n.dockId) || null, role: str(n.role, 48), field: n.field === 'hands' ? 'hands' : 'does',
    text: str(n.text, MAX_NOTE), was: str(n.was, MAX_NOTE), why: str(n.why, 400) };
}
// (additive, GitHub #191) one stage of an unfinished job: the run, the agent and the bay, and how it stands (header: THE STAGES)
const STAGE_STATES = Object.assign(Object.create(null), { running: 1, done: 1, interrupted: 1, uncertain: 1 });
function normStage(s) {
  if (!s || typeof s !== 'object' || !key(s.runId) || !STAGE_STATES[s.state]) return null;
  const out = { runId: key(s.runId), agentId: key(s.agentId), dockId: key(s.dockId) || null, state: s.state, at: num(s.at) };
  const name = str(s.name, 48).replace(/\s+/g, ' ').trim();
  if (name) out.name = name;
  if (s.entry === true) out.entry = true;
  if (num(s.endedAt)) out.endedAt = num(s.endedAt);
  if (OUTCOME_RE.test(str(s.outcome, 24))) out.outcome = str(s.outcome, 24);
  if (typeof s.usd === 'number' && isFinite(s.usd) && s.usd >= 0) out.usd = s.usd;
  return out;
}
// a saved walk's attempts, read as stages: an intent is a stage working now, an observed one ran, an uncertain one may have been bought.
// A walk the station stopped under is 'uncertain' as a whole (boot): its open intent is then no stage at work, it is the uncertain one
const ATTEMPT_STAGE = { intent: 'running', observed: 'done', uncertain: 'uncertain' };
function stagesOfWalk(c) {
  return (Array.isArray(c.attempts) ? c.attempts : []).map(a => normStage({ runId: a.runId, agentId: a.node && a.node.agentId, dockId: a.node && a.node.dockId,
    state: (c.phase === 'uncertain' && a.state === 'intent') ? 'uncertain' : ATTEMPT_STAGE[a.state], at: a.at, endedAt: a.endedAt, outcome: a.outcome, usd: a.usd })).filter(Boolean).slice(-MAX_RUNS);
}
// a stage as the run row the WORKFLOWS window lists (a job the station stopped under shows what ran, and the stage it stopped in)
const stageRun = s => normRun({ runId: s.runId, agentId: s.agentId, dockId: s.dockId, reason: RunOutcome.reasonOf({ outcome: s.outcome || 'interrupted' }),
  usd: s.usd, outcome: s.outcome || 'interrupted' });
// (additive, line-job-runner) where the walk stopped: a typed code, its one sentence, and the stage it stopped at
function normStop(x) {
  if (!x || typeof x !== 'object' || !RunOutcome.isLineStop(x.code)) return null;
  const out = { code: x.code, why: str(x.why, 400) };
  if (key(x.agentId)) out.agentId = key(x.agentId);
  if (key(x.dockId)) out.dockId = key(x.dockId);
  return out;
}
// a hand-off end: the other line's key + its job (null when that job kept no record — a trigger's or a channel's) + its name then
function normEnd(e) {
  if (!e || typeof e !== 'object' || !key(e.line)) return null;
  const out = { line: key(e.line), jobId: ID_RE.test(String(e.jobId || '')) ? String(e.jobId) : null, name: str(e.name, 48) };
  const why = str(e.refused, 300).trim();
  if (why) out.refused = why;   // (additive) the hand-off was REFUSED: nothing was sent on — the reason
  // (additive, GitHub #122) the work handed on came out of a review loop that ran out of passes: nobody approved it — the reason
  const ua = str(e.unapproved, 300).trim();
  if (ua) out.unapproved = ua;
  return out;
}
// An app destination is a captured identity, not just a mutable slug. Never
// replay a pending write into a different app created under the same name.
function appDestination(d) {
  if (!d || typeof d.appId !== 'string' || !/^[a-z0-9][a-z0-9-]{0,47}$/.test(d.appId)
      || !Number.isSafeInteger(d.appCreatedAt) || d.appCreatedAt <= 0) return null;
  return { appId: d.appId, appCreatedAt: d.appCreatedAt };
}
function appReceipt(d) {
  const target = appDestination(d);
  if (!target || !['pending', 'failed', 'saved'].includes(d.state)) return null;
  if (d.state === 'pending') return { ...target, state: 'pending' };
  if (!num(d.at)) return null;
  if (d.state === 'failed') return { ...target, state: 'failed', at: d.at, error: str(d.error, 200) };
  return { ...target, state: 'saved', at: d.at };
}
function canDeliverToApp(j) {
  // Work's manual Run and Run once go through the live 'sample' route.
  // A floor simulation has no settled job and a step test is never a delivery.
  return !!(j && j.status === 'delivered' && j.outcome === 'delivered' && j.endedAt
    && ENTRIES[j.entry] && j.entry !== 'steptest' && !j.stop && !j.error
    && !j.unapproved && !(j.from && j.from.unapproved) && !j.entryIssue && !j.continuationIssue
    && j.runs.length && j.output.trim() && !pendingContinuation(j));
}
function normJob(j) {
  if (!j || typeof j !== 'object' || !ID_RE.test(String(j.id || '')) || !key(j.line)) return null;
  const job = {
    id: String(j.id), line: key(j.line), name: str(j.name, 60), text: str(j.text, MAX_TEXT), streamId: key(j.streamId),
    status: STATUSES[j.status] ? j.status : 'interrupted', startedAt: num(j.startedAt), endedAt: num(j.endedAt) || null,
    usd: num(j.usd), output: str(j.output, MAX_OUTPUT), error: str(j.error, 400),
    runs: (Array.isArray(j.runs) ? j.runs : []).map(normRun).filter(Boolean).slice(0, MAX_RUNS),
    notes: (Array.isArray(j.notes) ? j.notes : []).map(normNote).filter(Boolean).slice(-MAX_NOTES),
    retryOf: ID_RE.test(String(j.retryOf || '')) ? String(j.retryOf) : null,
    from: normEnd(j.from), sentTo: normEnd(j.sentTo),
  };
  // (additive, SEND TO) what the sending line delivered, beside the job as it first arrived — only on a handed-on job
  if (key(j.intakeId)) job.intakeId = key(j.intakeId);   // host-proved entry INBOX at admission; later floor edits never rewrite it
  if (job.from) { const h = str(j.handedIn, MAX_OUTPUT); if (h) job.handedIn = h; }
  // Host-owned webhook receipt. Hashes bind a request reservation to this exact job without keeping its secret/key.
  const delivery = j.delivery;
  if (delivery && /^trg_[a-z0-9]{8,24}$/.test(String(delivery.triggerId || ''))
    && /^[a-f0-9]{64}$/.test(String(delivery.reservationId || '')) && /^[a-f0-9]{64}$/.test(String(delivery.fingerprint || ''))) {
    job.delivery = { triggerId: String(delivery.triggerId), reservationId: String(delivery.reservationId), fingerprint: String(delivery.fingerprint) };
  }
  /* (additive, GitHub #122) a DELIVERED job whose review loop used all its passes without approving it: the LOOP sent the work on, so
     it is delivered — and this says, in words, that nobody approved it (the route's own reason; absent on every clean job) */
  const ua = str(j.unapproved, 300).trim();
  if (ua) job.unapproved = ua;
  // (additive) a standing refusal counted on one record: how many hand-offs it stands for
  const rep = Math.floor(num(j.repeats));
  if (rep > 1) job.repeats = Math.min(rep, 1e6);
  // (additive, line-job-runner) the door it came in by, how it ended and where its walk stopped (header)
  if (ENTRIES[j.entry]) job.entry = j.entry;
  // Preserve provenance across every mutation and restart. A legacy scheduled
  // job exactly at the storage limit might have lost its tail, unlike a new
  // run where we can check the original length before keeping a preview.
  if (j.inputStatus === 'preview' || String(j.text ?? '').length > MAX_TEXT) job.inputStatus = 'preview';
  else if (job.text.length === MAX_TEXT && ['schedule', 'manual', 'channel', 'trigger'].includes(job.entry)) {
    job.inputStatus = j.inputStatus === 'full' ? 'full' : 'review';
  }
  if (RunOutcome.LINE_OUTCOMES.indexOf(j.outcome) >= 0) job.outcome = j.outcome;
  const stop = normStop(j.stop);
  if (stop) job.stop = stop;
  // (additive, GitHub #191) the stages of an unfinished job; a job with a saved walk reads them off that walk below
  if (!owns(j, 'continuation') && Array.isArray(j.stages)) {
    const stages = j.stages.map(normStage).filter(Boolean).slice(-MAX_RUNS);
    if (stages.length) job.stages = stages;
  }
  if (owns(j, 'continuation')) {
    const c = Continuation.inspect(j.continuation, job);
    job.continuation = c.value; // includes opaque future/invalid JSON: never silently drop it
    if (!c.ok) job.continuationIssue = { code: c.issue.code, message: c.issue.message, readOnly: c.readOnly };
    if (c.ok && c.value.phase === 'held') {
      job.status = 'held'; job.outcome = 'blocked'; job.endedAt = null;
      job.stop = { code: 'blocked', why: c.value.hold.why };
      job.error = c.value.hold.why;
      /* A PARKED job still shows what it cost and which stages ran (line-hold lane, S3): the spend and the stage list are read from the
         saved continuation itself — derived, so a reload or a boot can never drift from it. It shows NO output: nothing was delivered, and
         the draft under review is the continuation's to show (a list row never carries it: test/linejobs.continuation.test.js) */
      const v = c.value;
      job.usd = num(v.accounting.entryUsd + v.accounting.hopUsd);
      job.runs = v.attempts.slice().reverse().map(a => normRun({ runId: a.runId, agentId: a.node.agentId, dockId: a.node.dockId,
        reason: RunOutcome.reasonOf({ outcome: a.outcome }), usd: a.usd, outcome: a.outcome })).filter(Boolean).slice(0, MAX_RUNS);
      job.output = '';
      /* (line-hold lane, S4) the reason the station refused the person's LAST decision on this hold (authority changed while it waited):
         kept only while that refused decision is still the last word on the hold, so a newer claim, an adoption or the end clears it */
      const last = v.decisions[v.decisions.length - 1], rr = j.resumeRefused;
      if (rr && typeof rr === 'object' && last && last.state === 'refused' && last.token === rr.token && v.activeDecision === null) {
        job.resumeRefused = { token: last.token, action: last.action, why: str(rr.why, 400), at: num(rr.at) };
      }
    } else if (job.status === 'held' || (!c.ok && job.status === 'running')) {
      job.status = 'interrupted'; job.outcome = 'interrupted'; job.endedAt = null;
      job.error = c.ok ? 'saved human hold has no held checkpoint' : c.issue.message;
    }
    if (c.ok && job.endedAt == null) { const stages = stagesOfWalk(c.value); if (stages.length) job.stages = stages; }
  } else if (job.status === 'held') {
    job.status = 'interrupted'; job.outcome = 'interrupted'; job.endedAt = null;
    job.error = 'saved human hold has no continuation';
  }
  if (owns(j, 'entryAdmission')) {
    const e = Continuation.inspectEntry(j.entryAdmission, job);
    job.entryAdmission = e.value;
    if (!e.ok) job.entryIssue = { code: e.issue.code, message: e.issue.message, readOnly: e.readOnly };
    if (!e.ok || e.value.state === 'uncertain') {
      const why = e.ok ? 'the saved entry attempt is uncertain; reconcile its original run before continuing' : e.issue.message;
      job.status = 'interrupted'; job.outcome = 'interrupted'; job.endedAt = null;
      job.error = why; job.stop = { code: 'restart', why };
    }
  }
  if (owns(j, 'entryAdmission') && owns(j, 'continuation')) {
    const p = Continuation.inspectEntryPair(job.entryAdmission, job.continuation, job);
    if (!p.ok) {
      job.entryIssue = { code: p.issue.code, message: p.issue.message, readOnly: true };
      job.status = 'interrupted'; job.outcome = 'interrupted'; job.endedAt = null;
      job.error = p.issue.message; job.stop = { code: 'restart', why: p.issue.message };
    }
  }
  const receipt = appReceipt(j.appDelivery);
  if (receipt && (receipt.state !== 'pending' || !job.endedAt || canDeliverToApp(job))) job.appDelivery = receipt;
  if (Array.isArray(j.appSaves)) job.appSaves = j.appSaves.slice(0, 64).map(appReceipt).filter(d => d && d.state === 'saved');
  return job;
}
function pendingContinuation(j) {
  if (owns(j, 'entryAdmission') && (!owns(j, 'continuation')
    || !Continuation.inspectEntryPair(j.entryAdmission, j.continuation, j).ok)) return true;
  if (!owns(j, 'continuation')) return false;
  const c = Continuation.inspect(j.continuation, j);
  return !c.ok || c.value.phase !== 'complete' || j.endedAt == null;
}
function writable(state) {
  Accounting.demand(state, 'jobs');
  if (state && (owns(state, PRESERVED_SOURCE) || (state.continuationIssue && state.continuationIssue.readOnly === true))) {
    const e = new Error('line-jobs: continuation has an invalid or duplicate enclosing record; original store must be preserved');
    e.code = 'ELINE_CONTINUATION_READONLY'; throw e;
  }
  for (const j of ((state && Array.isArray(state.jobs)) ? state.jobs : [])) {
    if (owns(j, 'entryAdmission') && (owns(j, 'continuation')
      ? !Continuation.inspectEntryPair(j.entryAdmission, j.continuation, j).ok
      : Continuation.inspectEntry(j.entryAdmission, j).readOnly)) {
      const e = new Error('line-jobs: entry authority cannot be rewritten or adopted by this operation; original store must be preserved');
      e.code = 'ELINE_ENTRY_READONLY'; throw e;
    }
    if (owns(j, 'continuation') && Continuation.inspect(j.continuation, j).readOnly) {
      const e = new Error('line-jobs: saved continuation cannot be rewritten losslessly; original store must be preserved');
      e.code = 'ELINE_CONTINUATION_READONLY'; throw e;
    }
  }
}
/* FAIR RETENTION (header): over MAX_JOBS, the oldest FINISHED record of the line holding the most records goes, one at a time; a
   running or paused record never does (a store of nothing but live records keeps them all). jobs: oldest first. */
function retain(jobs) {
  const list = jobs.slice();
  while (list.length > MAX_JOBS) {
    const count = Object.create(null);
    for (const j of list) count[j.line] = (count[j.line] || 0) + 1;
    let top = 0;
    for (const j of list) if (!LIVE[j.status] && !pendingContinuation(j) && count[j.line] > top) top = count[j.line];
    if (!top) break;
    list.splice(list.findIndex(j => !LIVE[j.status] && !pendingContinuation(j) && count[j.line] === top), 1);
  }
  return list;
}
function normalizeAll(value) {
  if (value && owns(value, PRESERVED_SOURCE)) return value;
  const seen = new Map(), jobs = [];
  let protectedRows = Accounting.owns(value, Accounting.FIELD) && !Array.isArray(value.jobs) ? 1 : 0;
  const source = (value && Array.isArray(value.jobs)) ? value.jobs : [];
  for (const j of source) {
    const hasContinuation = j && typeof j === 'object' && (owns(j, 'continuation') || owns(j, 'entryAdmission'));
    const n = normJob(j);
    if (!n) { if (hasContinuation) protectedRows++; continue; }
    if (seen.has(n.id)) {
      if (hasContinuation || seen.get(n.id)) protectedRows++;
      continue;
    }
    seen.set(n.id, !!hasContinuation); jobs.push(n);
  }
  jobs.sort((a, b) => a.startedAt - b.startedAt);
  if (protectedRows || (value && value.continuationIssue && value.continuationIssue.readOnly === true)) {
    // Keep the source objects alive without placing malformed rows into normal readers.
    // They are not a second store: all writes/boot rewrites are refused, so the original
    // existing file remains the durable authority. The strict host writer must use writable.
    const state = Accounting.preserve(value, { jobs, continuationIssue: { readOnly: true, code: 'enclosing_record',
      message: 'saved continuation has an invalid or duplicate enclosing job; original data is preserved', records: protectedRows } });
    Object.defineProperty(state, PRESERVED_SOURCE, { value: source });
    return state;
  }
  return Accounting.preserve(value, { jobs: retain(jobs) });
}
// Root enrollment outlives every completed job. All mutation helpers carry it,
// including ordinary legacy operations that know nothing about continuations.
const withJobs = (state, jobs) => Accounting.preserve(state, { jobs });
function decodeEnvelope(envelope) {
  return envelope && (envelope.version === undefined || envelope.version === 1) && Array.isArray(envelope.jobs)
    ? Accounting.preserve(envelope, { jobs: envelope.jobs }) : undefined;
}
function encodeEnvelope(state) { writable(state); return withJobs(state, state.jobs); }
function accounting(state) { return Accounting.demand(state, 'jobs'); }
function observeAccounting(previous, state) { return Accounting.observe(previous, state, 'jobs'); }
function enrollAccounting(state, ledgerId, phase) {
  writable(state);
  if (!Accounting.validId(ledgerId) || !['prepared', 'confirmed'].includes(phase)) throw new Error('line-jobs: invalid accounting enrollment');
  const prior = accounting(state);
  if (prior && prior.ledgerId !== ledgerId) throw new Error('line-jobs: accounting enrollment belongs to another ledger');
  if (!prior && phase !== 'prepared') throw new Error('line-jobs: accounting confirmation requires its prepared receipt');
  if (prior && (prior.state === 'confirmed' || prior.state === phase)) return { state, enrollment: prior, replayed: true };
  const enrollment = { version: 1, ledgerId, state: phase };
  return { state: Accounting.put(state, enrollment), enrollment, replayed: false };
}
const idx = (state, id) => (state && Array.isArray(state.jobs) ? state.jobs.findIndex(j => j.id === id) : -1);

// a job goes out: the record exists from the moment the line is dispatched, as running (entry: the door it came in by)
function start(state, o) {
  writable(state);
  const existing = get(state, o.id);
  if (existing && (owns(existing, 'continuation') || owns(existing, 'entryAdmission'))) throw new Error('line job paid-work authority cannot be replaced by a new admission');
  const job = normJob({ id: o.id, line: o.line, name: o.name, text: o.text, inputStatus: 'full', streamId: o.streamId, status: 'running', outcome: 'running', startedAt: o.at, retryOf: o.retryOf, from: o.from, handedIn: o.handedIn, entry: o.entry, delivery: o.delivery, intakeId: o.intakeId, appDelivery: o.appDelivery });
  if (!job) return { state, job: null };
  const jobs = (state && Array.isArray(state.jobs) ? state.jobs : []).filter(j => j.id !== job.id).concat([job]);
  return { state: withJobs(state, retain(jobs)), job };
}
/* the job's own end: status delivered | problem (steps ran, not all clean) | stopped | failed (nothing durable ran) | interrupted, with
   (additive) its outcome and typed stop — line-runner.js settle decides all three, once. A finish with no stop keeps none. */
function finish(state, id, o) {
  writable(state);
  const i = idx(state, id);
  if (i < 0) return { state, job: null };
  if (owns(state.jobs[i], 'entryAdmission') && !owns(state.jobs[i], 'continuation')) throw new Error('line entry must settle through its private receipt owner');
  if (owns(state.jobs[i], 'continuation')) {
    const c = Continuation.inspect(state.jobs[i].continuation, state.jobs[i]);
    if (!c.ok || !['terminal_pending', 'complete'].includes(c.value.phase)) throw new Error('line continuation must finish through its checkpoint owner');
    const t = c.value.terminal, runs = Array.isArray(o.runs) ? o.runs : [];
    if (o.outcome !== t.outcome || o.status !== RunOutcome.lineStatus(t.outcome) || o.output !== t.output || o.usd !== t.usd
      || JSON.stringify(normStop(o.stop)) !== JSON.stringify(normStop(t.stop)) || runs.length !== t.runIds.length
      || new Set(runs.map(r => r.runId)).size !== runs.length || runs.some(r => !t.runIds.includes(r.runId)
        || !c.value.attempts.some(a => a.runId === r.runId && a.usd === r.usd))) throw new Error('line finish does not match its exact continuation result');
  }
  // (a finished job keeps no stage ledger: its `runs` are the durable rows of the stages it had)
  const job = normJob(Object.assign({}, state.jobs[i], { status: o.status, endedAt: o.at, usd: o.usd, output: o.output, error: o.error, runs: o.runs, unapproved: o.unapproved,
    outcome: o.outcome, stop: o.stop || null, stages: undefined }));
  const jobs = state.jobs.slice(); jobs[i] = job;
  return { state: withJobs(state, retain(jobs)), job };
}
/* A STAGE OF A JOB THAT IS OUT (header: THE STAGES). s: { begin: true, runId, agentId, dockId?, name?, entry?, at } writes the stage down as
   'running' - the caller does this BEFORE the stage's run starts, and runs nothing when it throws; { runId, at, outcome, usd } marks that
   stage 'done' with how its run ended. Only a running job with no saved walk keeps this ledger (a saved walk's attempts are its own:
   line-resume.js writes each one before it is bought); anything else answers job: null and writes nothing. A new ENTRY attempt replaces an
   entry attempt that never reported back (the hub's retry of a refused start). */
function stage(state, id, s) {
  writable(state);
  const i = idx(state, id), o = s || {};
  if (i < 0) return { state, job: null };
  const prior = state.jobs[i];
  if (prior.status !== 'running' || prior.endedAt != null || owns(prior, 'continuation') || owns(prior, 'entryAdmission')) return { state, job: null };
  const cur = Array.isArray(prior.stages) ? prior.stages : [];
  let next;
  if (o.begin === true) {
    const st = normStage({ runId: o.runId, agentId: o.agentId, dockId: o.dockId, name: o.name, entry: o.entry === true, state: 'running', at: o.at });
    if (!st || !st.agentId) return { state, job: null };
    next = cur.filter(x => x.runId !== st.runId && !(st.entry && x.entry && x.state === 'running')).concat([st]).slice(-MAX_RUNS);
  } else {
    const k = cur.findIndex(x => x.runId === key(o.runId));
    if (k < 0 || cur[k].state !== 'running') return { state, job: null };
    next = cur.slice();
    next[k] = normStage(Object.assign({}, cur[k], { state: 'done', endedAt: num(o.at) || cur[k].at, outcome: o.outcome, usd: o.usd }));
  }
  const job = normJob(Object.assign({}, prior, { stages: next }));
  const jobs = state.jobs.slice(); jobs[i] = job;
  return { state: withJobs(state, jobs), job };
}
// a step-through test paused on you (or carrying on): a live record moves between running and paused, its outcome with it
function mark(state, id, status) {
  writable(state);
  const i = idx(state, id);
  if (i < 0 || !['paused', 'running'].includes(status) || !['paused', 'running'].includes(state.jobs[i].status)
    || owns(state.jobs[i], 'continuation') || owns(state.jobs[i], 'entryAdmission')) return { state, job: null };
  const job = Object.assign({}, state.jobs[i], { status, outcome: status });
  const jobs = state.jobs.slice(); jobs[i] = job;
  return { state: withJobs(state, jobs), job };
}
// SEND TO: this job's work went on to another line's job (set as the hand-off goes out; finish() keeps it)
function link(state, id, sentTo) {
  writable(state);
  const i = idx(state, id), e = normEnd(sentTo);
  if (i < 0 || !e) return { state, job: null };
  const job = Object.assign({}, state.jobs[i], { sentTo: e });
  const jobs = state.jobs.slice(); jobs[i] = job;
  return { state: withJobs(state, jobs), job };
}
// a standing refusal again: the same record counts one more hand-off it refused (repeats), its end time moves to now
function again(state, id, at) {
  writable(state);
  const i = idx(state, id);
  if (i < 0) return { state, job: null };
  if (owns(state.jobs[i], 'entryAdmission')) return { state, job: null };
  const cur = state.jobs[i];
  const job = normJob(Object.assign({}, cur, { repeats: Math.max(1, cur.repeats || 1) + 1, endedAt: num(at) || cur.endedAt }));
  const jobs = state.jobs.slice(); jobs[i] = job;
  return { state: withJobs(state, jobs), job };
}
// the newest record on a line, or null (the handoff runner's standing-refusal check)
function latest(state, line) {
  const l = key(line), jobs = (state && Array.isArray(state.jobs)) ? state.jobs : [];
  if (!l) return null;
  for (let i = jobs.length - 1; i >= 0; i--) if (jobs[i].line === l) return jobs[i];
  return null;
}
// the job a stream's work belongs to (the newest record on that stream), or null
function byStream(state, streamId) {
  const s = key(streamId), jobs = (state && Array.isArray(state.jobs)) ? state.jobs : [];
  if (!s) return null;
  for (let i = jobs.length - 1; i >= 0; i--) if (jobs[i].streamId === s) return jobs[i];
  return null;
}
// what the Commander changed because of this job (a fix used or put back, the result kept as the example)
function note(state, id, n) {
  writable(state);
  const i = idx(state, id), nn = normNote(n);
  if (i < 0 || !nn) return { state, job: null };
  const cur = state.jobs[i];
  const job = Object.assign({}, cur, { notes: cur.notes.concat([nn]).slice(-MAX_NOTES) });
  const jobs = state.jobs.slice(); jobs[i] = job;
  return { state: withJobs(state, jobs), job };
}
/* the station (re)started: nothing is riding a line any more — a job left "running" is said as interrupted (outcome interrupted, code
   restart). A PAUSED record is a step-through test waiting on you: its session comes back paused, so its record stays as it is (the
   step test's own boot finishes one whose session is gone).
   closedNote(runId) -> text (optional): a stage an OUTSIDE AGENT was working on has perhaps done part of its job with its own tools, so the
   job says what the station recorded of it instead of a bare "send it again" ('' = any other stage; sidecar/agy/steps.js). */
const SEND_AGAIN = ' — send it again';   // sidecar/schedule-rerun.js takes it back while the job's own schedule runs it again
const BOOT_WHY = 'the station stopped while this job was out' + SEND_AGAIN;
/* A job the station restarted under before any stage of it was on record (a stage is written down BEFORE its run starts): what a webhook
   answers when its Idempotency-Key comes again, or '' for every other job. */
function cutBeforeStart(j) {
  return j && j.status === 'interrupted' && j.stop && j.stop.code === 'restart' && !(j.stages || []).length && !(j.runs || []).length && !owns(j, 'entryAdmission') && !owns(j, 'continuation')
    ? 'StarNet restarted before any step of this job was on record, and the job will not run any more. Look at it in Workflows, then send the work with a new key if it is still needed.' : '';
}
function boot(state, at, ownedIds, closedNote) {
  // Do not replace original bytes while boot-normalizing another row beside an
  // oversized/uncapturable payload. Every public mutation helper refuses it too.
  try { writable(state); } catch (error) { return { state, changed: false, issue: error.message }; }
  let changed = false;
  const jobs = (state && Array.isArray(state.jobs) ? state.jobs : []).map(j => {
    if (ownedIds && !ownedIds.has(j.id)) return j;
    if (owns(j, 'entryAdmission') && !owns(j, 'continuation')) {
      const e = Continuation.inspectEntry(j.entryAdmission, j);
      if (!e.ok || e.value.state === 'uncertain') return j;
      entryEnrollment(state, e.value);
      if (e.value.state === 'observed') {
        if (j.status !== 'running') return j;
        const why = 'the saved entry result is retained; the line has not resumed after restart';
        changed = true;
        return Object.assign({}, j, { status: 'interrupted', outcome: 'interrupted', endedAt: null,
          stop: { code: 'restart', why }, error: why });
      }
      const next = Object.assign({}, e.value, { revision: e.value.revision + 1, state: 'uncertain' });
      const r = Continuation.checkpointEntry(e.value, j, e.value.revision, next);
      changed = true;
      return normJob(Object.assign({}, j, { entryAdmission: r.receipt }));
    }
    if (j.status !== 'running') return j;
    changed = true;
    const continued = owns(j, 'continuation');
    /* THE STAGE THE STATION STOPPED IN (GitHub #191, #189): the record wrote each stage down before its run started, so it names the one
       that was working (the last of them when a split had several out), keeps the ones that finished, and counts what those cost. A
       record written before the ledger names none and says what it always said. */
    const ledger = continued ? [] : (Array.isArray(j.stages) ? j.stages : []);
    const cut = ledger.filter(x => x.state === 'running');
    const told = typeof closedNote === 'function' ? cut.map(x => ({ x, note: str(closedNote(x.runId), 300) })).filter(t => t.note).pop() : null;
    const at0 = told ? told.x : cut[cut.length - 1] || null;
    const stages = ledger.map(x => x.state === 'running' ? normStage(Object.assign({}, x, { state: 'interrupted', endedAt: num(at) || x.at, outcome: 'interrupted' })) : x);
    const saved = continued ? Continuation.inspect(j.continuation, j) : null;
    const open = saved && saved.ok && saved.value.phase === 'intent' ? saved.value.attempts.filter(a => a.state === 'intent').pop() : null;
    const why = open ? 'the station stopped while ' + open.node.agentId + ' was working on this job, so it is not known whether that stage was paid for and nothing runs it again — STOP closes the job; what already ran is counted'
      : continued ? 'the station stopped during this saved walk; its exact run receipts must be reconciled before continuing'
      : at0 ? ('the station stopped while ' + (at0.name || at0.agentId) + ' was working on this job' + (told ? '. ' + told.note : SEND_AGAIN)) : BOOT_WHY;
    const where = open ? { agentId: open.node.agentId, dockId: open.node.dockId } : at0 ? { agentId: at0.agentId, dockId: at0.dockId } : null;
    const stop = Object.assign({ code: 'restart', why }, where && where.agentId ? { agentId: where.agentId } : null, where && where.dockId ? { dockId: where.dockId } : null);
    /* (line-hold lane, S4) a resumed job's stage was written down as an INTENT before it was bought. If the station died before its result
       was written, whether it was bought is not known: the saved attempt turns UNCERTAIN, the one phase nothing runs from (a person
       reconciles it), so the same stage is never paid for twice. An invalid or any other saved walk is left exactly as it is. */
    let carried = null;
    if (continued) {
      const c = Continuation.inspect(j.continuation, j);
      if (c.ok && c.value.phase === 'intent') {
        try { carried = Continuation.checkpoint(c.value, j, c.value.revision, Object.assign({}, c.value, { revision: c.value.revision + 1, phase: 'uncertain' })); }
        catch (e) { carried = null; }
      }
    }
    return Object.assign({}, j, { status: 'interrupted', outcome: 'interrupted', stop, endedAt: continued ? null : num(at) || j.startedAt, error: why },
      stages.length ? { stages, runs: stages.slice().reverse().map(stageRun).filter(Boolean), usd: stages.reduce((n, x) => n + (x.state === 'done' ? num(x.usd) : 0), 0) } : null,
      carried ? { continuation: carried } : null);
  });
  return { state: withJobs(state, jobs), changed };
}
// the window's list: newest first, the heavy output cut to a glance (the full record is one GET away)
function summary(j) {
  const s = { id: j.id, line: j.line, name: j.name, text: j.text.slice(0, 240), status: j.status, startedAt: j.startedAt, endedAt: j.endedAt,
    usd: j.usd, steps: j.runs.length, preview: glance(j.output, 240), error: j.error, retryOf: j.retryOf,
    streamId: j.streamId, notes: j.notes.length, from: j.from || null, sentTo: j.sentTo || null };
  if (s.text.length < j.text.length || j.inputStatus === 'preview') s.inputStatus = 'preview';
  if (j.repeats > 1) s.repeats = j.repeats;
  if (j.unapproved) s.unapproved = j.unapproved;
  if (j.appDelivery) s.appDelivery = j.appDelivery;
  // (additive, line-job-runner) the door, the job's end and where it stopped — the WORKFLOWS rows and card read them
  if (j.entry) s.entry = j.entry;
  if (j.outcome) s.outcome = j.outcome;
  if (j.stop) s.stop = j.stop;
  if (owns(j, 'continuation')) {
    const c = Continuation.inspect(j.continuation, j);
    s.continuation = c.ok ? { version: c.value.version, revision: c.value.revision, phase: c.value.phase }
      : { issue: c.issue.code, message: c.issue.message, readOnly: c.readOnly };
    // (line-hold lane) a parked job tells the window why it is held, where, and what a person may decide — bounded, never the work itself
    if (c.ok && c.value.phase === 'held') {
      const h = c.value.hold;
      s.hold = { reason: h.reason, why: h.why, gateId: h.gateId, pass: h.pass, allowed: h.allowed.slice(), revision: c.value.revision };
      if (j.resumeRefused) s.hold.refused = { action: j.resumeRefused.action, why: j.resumeRefused.why, at: j.resumeRefused.at };
      const live = c.value.decisions.find(d => d.token === c.value.activeDecision);
      if (live) s.hold.deciding = { action: live.action, state: live.state };   // a decision was recorded and is not carried out yet
    } else if (c.ok && c.value.decisions.some(d => d.state !== 'refused')) s.decided = true;   // it was held, and a person's decision took it on
  }
  return s;
}
function list(state, o) {
  o = o || {};
  const line = o.line ? key(o.line) : '', stream = o.stream ? key(o.stream) : '';
  const hasRun = o.runId != null, runId = hasRun ? String(o.runId) : '';
  if (hasRun && !KEY_RE.test(runId)) return []; // an invalid exact identity never widens to newest-in-stream
  if (hasRun && ((o.stream && !stream) || (o.line && !line))) return [];
  const limit = Math.max(1, Math.min(100, Number(o.limit) || 30));
  const out = [];
  const jobs = (state && Array.isArray(state.jobs)) ? state.jobs : [];
  /* A JOB WAITING FOR A PERSON IS NEVER CUT FROM A PAGE (line-hold lane). A hold is kept until somebody decides it, and this list is the
     only place a person finds it (the WORKFLOWS window reads GET /api/line-jobs?limit=100): the newest `limit` rows dropped it after that
     many later jobs, and the work was stranded with nobody able to approve, send back or stop it. Held rows ride BESIDE the limit —
     every one that matches the filters, newest first among the rest — and ordinary rows are bounded exactly as they were. The filters
     still apply: an exact identity read (a stream, a run) never gains a hold that is not that identity. */
  let ordinary = 0;
  for (let i = jobs.length - 1; i >= 0; i--) {
    const j = jobs[i], held = j.status === 'held';
    if (!held && ordinary >= limit) continue;
    if (line && j.line !== line) continue;
    if (stream && j.streamId !== stream) continue;
    if (hasRun && !j.runs.some(r => r.runId === runId)) continue;
    if (!held) ordinary++;
    out.push(summary(j));
  }
  return out;
}
function get(state, id) { const i = idx(state, id); return i < 0 ? null : state.jobs[i]; }
const isId = id => ID_RE.test(String(id || ''));
/* Was this job under way before `at` (the moment an update began to wait for the station)? One that came in by then is; so is one a
   workflow handed on (SEND TO), since only a job that was itself allowed to finish can have sent it. */
function underWay(state, id, at) {
  const job = get(state, id);
  return !!job && (!!job.from || (job.startedAt > 0 && job.startedAt <= at));
}

// Retry is a new full run. Only offer it for a known job on this line
// whose input can be supplied by the person at the Inbox.
function sampleRetryError(job, line, text) {
  if (!job || !line || job.line !== line) return 'Could not verify the original job on this workflow. Reopen it in Work.';
  if (job.entry === 'steptest') return 'Reopen the workflow and use Test to here. A step test cannot be retried as a full run.';
  if (job.from || job.entry === 'sendto') return 'Run the sending workflow again to supply this step’s input.';
  if (job.inputStatus === 'preview') return 'Only a preview was saved. Run the original workflow or supply a new job in the Inbox.';
  if (job.inputStatus === 'review') return 'This older job may be incomplete. Review the saved text in the Inbox and send it as a new job.';
  if (text !== undefined && text !== String(job.text ?? '').trim()) return 'The input differs from the original job. Send edited text as a new job.';
  return '';
}

/* Pure mutations only. No host route calls these yet; the next slice must persist and
   read back before publishing their state or using an accepted decision. */
function checkpoint(state, id, expectedRevision, next) {
  writable(state);
  const i = idx(state, id);
  if (i < 0) return { state, job: null };
  const prior = state.jobs[i];
  if (owns(prior, 'entryAdmission') && !owns(prior, 'continuation')) throw new Error('entry adoption belongs to its private receipt owner');
  if (!owns(prior, 'continuation') && prior.status !== 'running') throw new Error('a settled or paused job cannot acquire a review continuation');
  const c = Continuation.checkpoint(owns(prior, 'continuation') ? prior.continuation : undefined, prior, expectedRevision, next);
  if (owns(prior, 'entryAdmission')) Continuation.demandEntryPair(prior.entryAdmission, c, prior);
  if (prior.endedAt == null && (c.phase === 'complete' || (c.publication && c.publication.state === 'confirmed'))) throw new Error('line publication requires an accepted terminal job first');
  // a job that parks for a person is kept until someone decides it (retain never trims it): past MAX_HELD the next one is refused here and
  // its line ends the way it always did, the reason said — a flaky reviewer cannot grow the saved store without bound
  if (!owns(prior, 'continuation') && c.phase === 'held' && state.jobs.filter(j => j.status === 'held').length >= MAX_HELD) {
    throw new Error('line-jobs: ' + MAX_HELD + ' jobs are already waiting for a decision, so this one cannot be held');
  }
  const uncertain = c.phase === 'uncertain';
  const why = uncertain ? 'a saved attempt has no confirmed terminal receipt; reconcile it before continuing' : '';
  const projection = prior.endedAt != null ? {} : { endedAt: null,
    status: uncertain ? 'interrupted' : 'running', outcome: uncertain ? 'interrupted' : 'running',
    stop: uncertain ? { code: 'restart', why } : null, error: why };
  // A verified terminal job may still await publication receipts. Confirming those
  // receipts must never reopen the job, and publication must not precede strict finish.
  const job = normJob(Object.assign({}, prior, projection, { continuation: c }));
  const jobs = state.jobs.slice(); jobs[i] = job;
  return { state: withJobs(state, jobs), job };
}
function claimDecision(state, id, request) {
  writable(state);
  const i = idx(state, id);
  if (i < 0) return { state, job: null };
  const prior = state.jobs[i];
  if (!owns(prior, 'continuation')) throw new Error('job has no saved review checkpoint');
  const r = Continuation.claimDecision(prior.continuation, prior, request);
  if (r.replayed) return { state, job: prior, receipt: r.receipt, replayed: true };
  const job = normJob(Object.assign({}, prior, { continuation: r.continuation }));
  const jobs = state.jobs.slice(); jobs[i] = job;
  return { state: withJobs(state, jobs), job, receipt: r.receipt, replayed: false };
}
/* The station REFUSED a person's decision after claiming it (line-hold lane, S4): the floor, E-STOP, a cap or a file the work carries
   changed while the job waited. The claimed decision is marked refused (nothing was bought, the job stays HELD at the same gate) and the
   reason rides on the record, so the window says why and a LATER, new decision is the only way on: clearing the cause never approves
   anything. request: { token, why, at }. A refusal already recorded for that token is a replay and writes nothing. */
function refuseDecision(state, id, request) {
  writable(state);
  const i = idx(state, id), r = request || {};
  if (i < 0) return { state, job: null };
  const prior = state.jobs[i];
  if (!owns(prior, 'continuation')) throw new Error('job has no saved review checkpoint');
  const before = Continuation.demand(prior.continuation, prior), d = before.decisions.find(x => x.token === r.token);
  if (!d) throw new Error('no such line decision');
  if (d.state === 'refused') return { state, job: prior, receipt: d, replayed: true };
  if (before.phase !== 'held' || before.activeDecision !== d.token || d.state !== 'accepted') throw new Error('only the claimed decision on a held job can be refused');
  const c = Continuation.refuseDecision(before, prior, d.token);
  const job = normJob(Object.assign({}, prior, { continuation: c, resumeRefused: { token: d.token, action: d.action, why: str(r.why, 400), at: num(r.at) } }));
  const jobs = state.jobs.slice(); jobs[i] = job;
  return { state: withJobs(state, jobs), job, receipt: c.decisions.find(x => x.token === d.token), replayed: false };
}

function entryEnrollment(state, receipt) {
  const enrolled = Accounting.demand(state, 'jobs');
  if (!enrolled || enrolled.state !== 'confirmed' || enrolled.ledgerId !== receipt.ledgerId) throw new Error('line entry requires its exact confirmed accounting enrollment');
}
function entryMutation(state, id, change) {
  writable(state);
  const i = idx(state, id);
  if (i < 0) return { state, job: null };
  const prior = state.jobs[i];
  if (owns(prior, 'continuation')) throw new Error('a saved continuation cannot acquire another entry');
  const r = change(prior);
  entryEnrollment(state, r.receipt);
  if (r.replayed) return { state, job: prior, receipt: r.receipt, replayed: true };
  const job = normJob(Object.assign({}, prior, { entryAdmission: r.receipt, status: 'running', outcome: 'running',
    endedAt: null, stop: null, error: '' }));
  const jobs = state.jobs.slice(); jobs[i] = job;
  return { state: withJobs(state, jobs), job, receipt: job.entryAdmission, replayed: false };
}
function prepareEntry(state, id, request) {
  return entryMutation(state, id, prior => {
    if (!owns(prior, 'entryAdmission') && (prior.status !== 'running' || prior.endedAt != null)) throw new Error('only an existing running job may prepare its first entry');
    return Continuation.prepareEntry(owns(prior, 'entryAdmission') ? prior.entryAdmission : undefined, prior, request);
  });
}
function checkpointEntry(state, id, expectedRevision, next) {
  return entryMutation(state, id, prior => {
    if (!owns(prior, 'entryAdmission')) throw new Error('job has no prepared entry');
    return Continuation.checkpointEntry(prior.entryAdmission, prior, expectedRevision, next);
  });
}
function adoptEntry(state, id, expectedRevision, continuation) {
  writable(state);
  const i = idx(state, id), prior = i < 0 ? null : state.jobs[i];
  if (!prior || !owns(prior, 'entryAdmission')) throw new Error('line adoption has no existing entry receipt');
  const entry = Continuation.adoptableEntry(prior.entryAdmission, prior);
  entryEnrollment(state, entry);
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision !== entry.revision) throw new Error('line adoption entry revision conflict');
  const c = Continuation.demandEntryPair(entry, continuation, prior).continuation;
  const initial = Continuation.seedEntryContinuation(entry, prior, c.walk);
  if (JSON.stringify(c) !== JSON.stringify(initial)) throw new Error('line adoption requires the exact original initial continuation');
  if (owns(prior, 'continuation')) {
    if (JSON.stringify(prior.continuation) !== JSON.stringify(c)) throw new Error('line adoption cannot replace its saved continuation');
    return { state, job: prior, replayed: true };
  }
  if (prior.endedAt != null || !['running', 'interrupted'].includes(prior.status)
    || c.revision !== 1 || c.phase !== 'ready') throw new Error('line adoption cannot reopen a settled job or invent a progressed cursor');
  const job = normJob(Object.assign({}, prior, { continuation: c, status: 'running', outcome: 'running', endedAt: null, stop: null, error: '' }));
  const jobs = state.jobs.slice(); jobs[i] = job;
  return { state: withJobs(state, jobs), job, replayed: false };
}
function entryBootPending(job) {
  if (!owns(job, 'entryAdmission')) return false;
  const e = Continuation.inspectEntry(job.entryAdmission, job);
  return e.ok && e.value.state === 'intent';
}

/* FORGET (turn identity registry, entry 'line-jobs'): a job that is still waiting carries words of the chat that started it - the ask, the
   draft under review and every product on its saved walk (the continuation), or the entry receipt of a walk that has not started. When
   that chat is deleted, or the job's run read a deleted one, the unfinished record is ENDED with the station's existing refusal and the words
   go: no continuation, no entry receipt, no text, no output, no hand-in. A decision on it then finds nothing waiting (line-resume.js: 'this
   job has nothing waiting for a decision'). A running or paused record is a live walk, which the station stops by itself (stopLive) and its own
   end writes; a FINISHED record is filed under the line and keeps what it delivered (the store's exemption for finished jobs), including a
   complete continuation, whose publication receipts are accounting. bound(job) -> true for a job in the delete's scope.
   Returns { state, ids }: the state with those jobs ended, and their ids. */
function forgetUnfinished(state, bound, why, at) {
  writable(state);
  const ids = [], jobs = state.jobs.slice();
  for (let i = 0; i < jobs.length; i++) {
    const j = jobs[i];
    if (!j || LIVE[j.status] && j.status !== 'held') continue;
    const waiting = owns(j, 'entryAdmission') || (owns(j, 'continuation') && (j.status === 'held' || j.endedAt == null));
    if (!waiting || !bound(j)) continue;
    const next = Object.assign({}, j, { status: 'failed', outcome: 'failed', endedAt: num(j.endedAt) || num(at) || 1, text: '', output: '', error: str(why, 400),
      stop: { code: 'refused', why: str(why, 400) } });
    for (const k of ['continuation', 'continuationIssue', 'entryAdmission', 'entryIssue', 'resumeRefused', 'handedIn', 'unapproved', 'stages']) delete next[k];
    jobs[i] = normJob(next);
    ids.push(j.id);
  }
  return ids.length ? { state: withJobs(state, jobs), ids } : { state, ids };
}
// the same, through the host's one mutator (index.js lineJobsSet): the change is computed against the fresh saved state, written and read back
function forgetVia(mutate, bound, why, at) {
  let ids = [];
  mutate(cur => { const out = forgetUnfinished(cur, bound, why, at); ids = out.ids; return ids.length ? { state: out.state, job: get(out.state, ids[0]) } : null; });
  return ids.length;
}

// The latest attempt is all the UI needs. Keep prior successes too so an
// explicit second destination cannot reinsert an evicted result in the first.
function recordAppDelivery(state, id, attempt) {
  writable(state);
  const i = idx(state, id), j = state.jobs[i], receipt = appReceipt(attempt);
  if (!canDeliverToApp(j) || !receipt || receipt.state === 'pending') throw new Error('No confirmed app delivery to record.');
  const appSaves = (j.appSaves || []).slice();
  if (receipt.state === 'saved' && !appSaves.some(x => x.appId === receipt.appId && x.appCreatedAt === receipt.appCreatedAt)) {
    if (appSaves.length >= 64) throw new Error('This result has reached its app limit.');
    appSaves.push(receipt);
  }
  const jobs = state.jobs.slice(), job = { ...j, appDelivery: receipt, appSaves };
  jobs[i] = job;
  return { state: withJobs(state, jobs), job };
}
/* THE WHOLE RESULT (12-24). A record keeps the first MAX_OUTPUT characters of what the line delivered: the store is one file, written again at
   every step. A longer result is read back from the reply it was, in the logbook, whenever a job leaves for a page or an app; when that is not
   found, the text says that it is cut. Cut in the middle of a word it used to say nothing.
   WHOSE REPLY (chain.js): not always the last step's. A reviewer who only approves hands on the work it was handed; a review loop out of passes
   puts its own line above the reply; a merge puts one above each branch. So the steps are read newest first, and past those lines.
   rowsOf(streamId, runId) -> the run's display rows; left out (a list of many jobs), nothing is read and the text says where the rest is. */
const STATION_LINE = /(?:^|\n)(?:\[LOOP — [^\n]*\]|=== BRANCH (\d+) of (\d+) — [^\n]* ===)\n/g;
function replyOf(job, rowsOf) {
  const head = job.output.trim(), found = [], is = job.output.length < MAX_OUTPUT ? (t, x) => t === x : (t, x) => t.startsWith(x);   // (a short result is all there)
  let at = 0, branch = null, unread = false;
  for (const m of head.matchAll(STATION_LINE)) { at = m.index + m[0].length; if (m[1]) branch = { last: m[1] === m[2] }; }
  const tail = head.slice(at).trimStart();
  for (const run of job.runs || []) {
    // (the VERDICT line that let the work out is no part of it: chain.js R1)
    const said = (rowsOf(job.streamId, run.runId) || []).filter(m => m.role === 'assistant' && typeof m.content === 'string' && m.content.trim())
      .map(m => (Verdict.parseVerdict(m.content) === 'approved' ? Verdict.stripVerdict(m.content) : m.content).trim()).reverse();
    if (!said.length) unread = true;
    const all = said.find(t => is(t, head)), rest = said.find(t => is(t, tail));
    if (all) return { text: all, run };
    if (rest && !branch) return { text: head.slice(0, at) + rest, run };
    if (rest) found.push({ dock: run.dockId, text: rest });
  }
  // a merge: only its last branch can be finished from one reply, and only when no other step's reply begins the same way
  if (branch && branch.last && found.length && found.every(x => x.dock === found[0].dock || x.text === found[0].text)) return { text: head.slice(0, at) + found[0].text };
  return { text: '', inSteps: !!branch && !unread };
}
// the first `max` characters, and one sentence that says so and where the rest is
const cutTo = (text, max, rest) => text.slice(0, max) + '\n\n[This is the first ' + max.toLocaleString('en-US') + ' characters. ' + rest + ']';
const IN_WORK = 'Open this workflow result in Work to read all of it.';
function whole(job, rowsOf) {
  if (!job || typeof job.output !== 'string' || job.output.length < MAX_OUTPUT) return job;
  const { text, inSteps } = rowsOf ? replyOf(job, rowsOf) : {};
  return Object.assign({}, job, { output: text || cutTo(job.output, MAX_OUTPUT, !rowsOf ? IN_WORK
    : inSteps ? 'Open the steps of this job in Work to read the rest.' : 'The rest was not found in the logbook.') });
}
/* WHO WROTE IT (12-24). NEEDS CHANGES, KEEP THIS STYLE and the rating taught the agent of the last step; after a bare approval that is the
   reviewer, and the text is the writer's. writer() -> the run whose reply the result is, or null when that is not known (a merge, a reply that is
   not in the logbook): the last step then stands for it, as before. named() -> the job for a page, with writerRunId when it was not the last step. */
const writer = (job, rowsOf) => (job && (job.runs || []).length > 1 && String(job.output || '').trim() && replyOf(job, rowsOf).run) || null;
function named(job, rowsOf) {
  const w = writer(job, rowsOf);
  return w && w.runId !== job.runs[0].runId ? Object.assign({}, job, { writerRunId: w.runId }) : job;
}
/* fitted(items, fits) -> an app's results (newest first), made to fit. Whole results are long (12-24): the older ones go back to the MAX_OUTPUT
   characters they always had, oldest first, then the newest is shortened, and each says so. One is left out only when all that is not enough. */
function fitted(items, fits) {
  const out = items.slice();
  const shorten = (i, max) => { if (out[i].output.length > max + 200) out[i] = { ...out[i], output: cutTo(out[i].output, max, 'The app has no room for the rest. ' + IN_WORK) }; };
  for (let i = out.length - 1; i > 0 && !fits(out); i--) shorten(i, MAX_OUTPUT);
  for (const max of [50000, 25000, MAX_OUTPUT]) if (!fits(out)) shorten(0, max);
  while (out.length > 1 && !fits(out)) out.pop();
  return out;
}
// a job's answer on one row: whole words, and three dots when there is more
function glance(text, max) {
  const s = String(text || '').replace(/\s+/g, ' ').trim();
  if (s.length <= max) return s;
  const cut = s.slice(0, max - 1), at = cut.lastIndexOf(' ');
  return (at > max / 2 ? cut.slice(0, at) : cut).replace(/[\s,;:.\u2014-]+$/, '') + '…';
}
module.exports = { SEND_AGAIN, cutBeforeStart, glance, whole, writer, named, fitted, appDestination, canDeliverToApp, recordAppDelivery, start, finish, stage, mark, note, link, again, latest, byStream, boot, list, get, isId, underWay, sampleRetryError, normalizeAll, normJob, withBill, ofFire, summary, retain, checkpoint, claimDecision, refuseDecision, assertWritable: writable, forgetUnfinished, forgetVia,
  accounting, observeAccounting, enrollAccounting, decodeEnvelope, encodeEnvelope, prepareEntry, checkpointEntry, entryBootPending, adoptEntry,
  MAX_JOBS, MAX_HELD, MAX_OUTPUT, MAX_TEXT, MAX_NOTES, ENTRIES: Object.keys(ENTRIES) };
