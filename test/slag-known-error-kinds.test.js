'use strict';
const { readSidecarSource } = require('./helpers/source');
/* node test/slag-known-error-kinds.test.js — a failed run's post-mortem names the REAL door for every error kind the
   page classifies (audit B3, 2026-10-08).

   slaglog.js KNOWN_ERROR_KINDS predated the 10-07 StarNet-credit kinds, so a refused StarNet link (managed_credit_link —
   not retryable, its door is RELINK) or an unanswered balance check (managed_credit_unavailable — try again) became a
   maintenance quest saying "send the request again… copy the diagnostics and report it". And a stalled BUILD's beat
   (workqueststore.js stallBeat) passed no error at all, so even an empty wallet read as a StarNet bug to report.

   Locked here, by running the code:
     1. DRIFT LOCK — every kind friendlyerror.js can return is sorted into exactly one post-mortem bucket; a new Friendly
        kind fails this test until someone decides which door its post-mortem names;
     2. the sidecar's three real managed-admission refusals (read from sidecar/index.js), through the real Friendly ladder
        and the real SlagLog, name relink / retry / top up — never "report it";
     3. a stalled build whose run errored on a refused link says relink, using the run's own agent.run.error text. */
const A = require('./_assert.js');
const fs = require('fs');
const path = require('path');
const Friendly = require('../frontend/app/friendlyerror.js');
const SlagLog = require(process.env.SLAG_LOCAL_TIMEOUT_CONTROL || '../frontend/app/slaglog.js');

const friendlySrc = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'app', 'friendlyerror.js'), 'utf8');
const host = readSidecarSource();

/* ---- 1. every Friendly kind has a decided post-mortem ---- */
const KINDS = {};
{
  const body = A.fnBody(friendlySrc, 'const KINDS = {');
  A.ok(body.length > 500 && body.length < friendlySrc.length / 2, 'friendlyerror.js KINDS table located (length guard: shorter than half the file, so a runaway scan still trips it but a table that grows kind by kind does not)');
  for (const m of body.matchAll(/^\s+([a-z_]+):\s*\{\s*retryable:\s*(true|false)/gm)) KINDS[m[1]] = m[2] === 'true';
}
// the door each kind's post-mortem names. NAMED: the kind's own message is the fix, and a resend will not fix it.
// RETRY: the kind's own message is the fix, and the cause says a resend in a moment can go through (never "will not fix").
// GENERIC: StarNet's own fault is plausible (or the cause is unknown) — keep "see RECORD, resend, report it if it repeats".
// DECIDE: the message is the fix, and the cause neither sends the person to a resend nor says that nothing was done.
// NOT_A_FAILURE: a deliberate stop never becomes a post-mortem (it ends 'cancelled', not 'error').
const BUCKET = {
  claude_cli_missing: 'NAMED', claude_cli_signed_out: 'NAMED', claude_cli_checking: 'RETRY', claude_cli_status_unavailable: 'RETRY',
  agy_checking: 'RETRY', agy_status_unavailable: 'RETRY',
  billing: 'NAMED', managed_credit: 'NAMED', managed_credit_link: 'NAMED', managed_credit_short: 'RETRY', managed_credit_empty: 'NAMED', auth: 'NAMED', no_model: 'NAMED', oauth: 'NAMED',
  grok_oauth_unavailable: 'NAMED', quota_exhausted: 'NAMED', model_not_found: 'NAMED', context_overflow: 'NAMED',
  content_policy_blocked: 'NAMED', capdenied: 'NAMED', spotify_not_connected: 'NAMED', stale_session: 'NAMED', spend_unknown: 'NAMED',
  output_limit: 'NAMED', hook_blocked: 'NAMED', local_model_memory: 'NAMED', local_timeout: 'NAMED', endpoint_mismatch: 'NAMED',
  // the StarNet relay refused one call's price (2026-10-27): a resend is refused the same way; its message names the fixes
  call_too_expensive: 'NAMED',
  limits_unread: 'NAMED',
  // the StarNet relay's per-call time limit ended the call (2026-11-08): kept and billed; a resend bills the same work again
  call_timeout: 'NAMED',
  // typed-outcomes (2026-10-29): a refused chat template / an untrusted TLS certificate name their fix; nothing answering at the
  // provider's address clears once that server is started
  template_refusal: 'NAMED', tls_certificate: 'NAMED', unreachable: 'RETRY',
  // typed outcomes, the unpark (2026-10-30): the station's own up-front refusals name their fix (a routine's pre-check or skill, an agent
  // being deleted, a model that cannot run the task, an image task with no STUDIO route); too many agents at once clears as one finishes;
  // an image task that ran and produced no image may be StarNet's own fault, so it keeps "report it"
  routine_precheck: 'NAMED', routine_skill: 'NAMED', agent_deleting: 'NAMED', model_unsuitable: 'NAMED', image_blocked: 'NAMED',
  concurrency_limit: 'RETRY', image_not_produced: 'GENERIC',
  // truthful acks (2026-11-03): the station refused the request and named it (X-StarNet-Code) — a route's own refusal leads with
  // its sentence, a page at the wrong address is told the address to use; a resend is refused the same way
  station_refused: 'NAMED', wrong_address: 'NAMED',
  // harness stops (2026-10-11) — the agent got stuck / stopped early / failed to save: the cause may be the model or StarNet
  // itself, so the post-mortem keeps "see RECORD, resend, report it if it repeats"
  loop_stuck: 'GENERIC', unknown_tools: 'GENERIC', tool_keeps_failing: 'GENERIC', no_progress: 'GENERIC', incomplete_work: 'GENERIC',
  memory_unverified: 'GENERIC', checkpoint_failed: 'GENERIC',
  managed_credit_unavailable: 'RETRY', managed_credit_held: 'RETRY', provider_server_error: 'RETRY', provider_unreachable: 'RETRY', rate_limit: 'RETRY', agent_busy: 'RETRY',
  managed_credit_pending: 'RETRY', managed_credit_funded: 'RETRY',
  // an outside agent's failed run (Antigravity, 2026-12-21): it may have acted with its own tools, so its message says what a second go repeats
  outside_agent: 'DECIDE', outside_agent_missing: 'NAMED',
  unknown: 'GENERIC', server_error: 'GENERIC', network: 'GENERIC', timeout: 'GENERIC',
  user_abort: 'NOT_A_FAILURE'
};
A.eq(Object.keys(KINDS).sort(), Object.keys(BUCKET).sort(),
  'every Friendly kind has a decided post-mortem bucket (a NEW kind must be sorted here, and into slaglog.js, before it ships)');
const NOT_FIXABLE_BY_RESEND = /will not fix/;
for (const kind of Object.keys(BUCKET)) {
  const msg = 'THE ' + kind.toUpperCase() + ' DOOR';
  const d = SlagLog.diagnose('error', { error: { kind, msg } });
  A.eq(d.title, 'errored out', kind + ': the post-mortem title stays "errored out" (the quest reads "N runs errored out")');
  if (BUCKET[kind] === 'NAMED') {
    A.eq(d.fix, msg, kind + ': the fix is the kind\'s own door');
    A.ok(NOT_FIXABLE_BY_RESEND.test(d.cause), kind + ': the cause says a resend will not fix it');
    A.ok(KINDS[kind] === false, kind + ': a NAMED kind is one Friendly marks not retryable');
  } else if (BUCKET[kind] === 'RETRY') {
    A.eq(d.fix, msg, kind + ': the fix is the kind\'s own door');
    A.ok(!NOT_FIXABLE_BY_RESEND.test(d.cause) && /resend in a moment/.test(d.cause), kind + ': the cause says a retry can go through: ' + d.cause);
    A.ok(KINDS[kind] === true, kind + ': a RETRY kind is one Friendly marks retryable');
  } else if (BUCKET[kind] === 'DECIDE') {
    A.eq(d.fix, msg, kind + ': the fix is the station\'s own sentence');
    A.ok(!NOT_FIXABLE_BY_RESEND.test(d.cause) && !/resend in a moment|no useful work|before doing any work/.test(d.cause) && /already done stays done/.test(d.cause), kind + ': the cause claims neither: ' + d.cause);
  } else if (BUCKET[kind] === 'GENERIC') {
    A.ok(/report it/.test(d.fix) && /diagnostics/.test(d.fix), kind + ': keeps the resend + report fix (it may be StarNet\'s own bug)');
  }
}

/* ---- 2. the sidecar's real admission refusals → Friendly → SlagLog ---- */
// the refusal wording lives in budgetcaps.managedRefusalMessage (moved there with audit B11's held refusal); the
// admission path must still build its refusal from it, so these are the sidecar's real strings
A.ok(/budgetCaps\.managedRefusalMessage\(\{ exhausted, linkRefused, held: [^\n]*\}\)/.test(host), 'refuseManaged builds its refusal from budgetcaps.managedRefusalMessage');
const refusalOf = require(path.join(__dirname, '..', 'sidecar', 'budgetcaps.js')).managedRefusalMessage;
const refusedLink = refusalOf({ linkRefused: true }).message;
const unanswered = refusalOf({}).message;
const outOf = refusalOf({ exhausted: true }).message;
const heldBy = refusalOf({ exhausted: true, held: { counted: true, runs: 2, usd: 4 }, balanceUsd: 0 }).message;
A.ok(/refused this station's link/.test(refusedLink) && /did not answer/.test(unanswered) && /^Out of managed credit/.test(outOf) && /held by 2 running StarNet runs/.test(heldBy),
  'the sidecar still emits the refused-link, unanswered, out-of-credit and held refusals');
const postMortem = (text) => {
  const v = Friendly.friendlyError(new Error(text));
  return { kind: v.kind, d: SlagLog.diagnose('error', { error: { kind: v.kind, msg: v.userMessage } }) };
};
{
  const r = postMortem(refusedLink);
  A.eq(r.kind, 'managed_credit_link', 'a refused link classifies as managed_credit_link');
  A.ok(/Relink it/.test(r.d.fix) && /credits are safe/.test(r.d.fix), 'a refused link\'s post-mortem says relink: ' + r.d.fix);
  A.ok(!/report it|diagnostics|send the request again/.test(r.d.fix), 'a refused link is never "send it again, report it"');
}
{
  const r = postMortem(unanswered);
  A.eq(r.kind, 'managed_credit_unavailable', 'an unanswered balance check classifies as managed_credit_unavailable');
  A.ok(/couldn't check your credit balance/.test(r.d.fix) && /Try again in a moment/.test(r.d.fix), 'an unanswered check says the balance could not be read, try again: ' + r.d.fix);
  A.ok(!/report it|diagnostics/.test(r.d.fix) && !NOT_FIXABLE_BY_RESEND.test(r.d.cause), 'an unanswered check is never "report it", and never "a resend will not fix it"');
  A.ok(!/out of StarNet credits|top up/i.test(r.d.fix), 'an unanswered check never claims an empty wallet');
}
{
  const r = postMortem(outOf);
  A.eq(r.kind, 'managed_credit', 'a reported empty wallet classifies as managed_credit');
  A.ok(/out of StarNet credits/.test(r.d.fix), 'only a reported empty wallet says top up');
}
{
  const r = postMortem(heldBy);
  A.eq(r.kind, 'managed_credit_held', 'a balance held by running runs classifies as managed_credit_held');
  A.ok(/still working/.test(r.d.fix) && !/out of StarNet credits|report it|diagnostics/.test(r.d.fix), 'a held balance says wait, never empty or report it: ' + r.d.fix);
  A.ok(!NOT_FIXABLE_BY_RESEND.test(r.d.cause) && /resend in a moment/.test(r.d.cause), 'a held balance is a retry: a resend after the runs settle can go through');
}

{
  // an outside agent that ran out of plan half way: the plan's own words, and never "it ended before doing any work"
  const v = Friendly.friendlyError('Antigravity says this Google plan is out of quota for now: RESOURCE_EXHAUSTED. It had already done: git push origin main. Trying again may repeat that.', null, { code: 'quota_exhausted', provider: 'antigravity' });
  const d = SlagLog.diagnose('error', { turns: 0, error: { kind: v.kind, msg: v.userMessage } });
  A.ok(v.kind === 'quota_exhausted' && /git push origin main/.test(d.fix) && /already done stays done/.test(d.cause) && !/no useful work|before doing any work/.test(d.cause), 'a spent plan after a push names the push: ' + d.cause + ' | ' + d.fix);
}

/* ---- allocation failures name memory recovery, without inventing an empty run ---- */
const allocationFailure = 'Local model ran out of memory. [llama runner failed: failed to allocate CUDA0 buffer]';
{
  const verdict = Friendly.friendlyError(new Error(allocationFailure));
  const d = SlagLog.diagnose('error', { turns: 2, error: { kind: verdict.kind, msg: verdict.userMessage } });
  A.eq(verdict.kind, 'local_model_memory', 'adapter-proven allocation failure keeps its explicit memory kind');
  A.eq(d.fix, verdict.userMessage, 'the memory post-mortem preserves the real Friendly recovery guidance');
  A.ok(/could not allocate enough memory/.test(d.cause) && NOT_FIXABLE_BY_RESEND.test(d.cause), 'memory cause names the failed allocation and requires a change before retry');
  A.ok(!/before doing any work|no useful work/.test(d.cause), 'allocation failure after earlier turns never asserts that no work occurred');
  A.ok(/Close other local models|memory-heavy apps/.test(d.fix) && /smaller model.*COMMS/.test(d.fix), 'memory fix names freeing memory and choosing a smaller local model');
  A.ok(!/report it|diagnostics|send the request again/.test(d.fix), 'proven allocation failure is not an unexplained bug-report or blind-resend door');
  for (const raw of ['Ollama request timed out waiting for the first token', 'an unexplained provider failure']) {
    const r = postMortem(raw);
    A.ok(['timeout', 'unknown'].includes(r.kind), 'unproven local failure stays timeout or unknown: ' + r.kind);
    A.ok(/diagnostics/.test(r.d.fix) && /report it/.test(r.d.fix) && !/allocate|memory/.test(r.d.cause), 'timeout and unknown retain their existing generic post-mortem');
  }
}

// A silent local server may already have produced earlier turns; preserve its specific recovery door.
{
  const verdict = Friendly.friendlyError(new Error('local server silent'), null, { code: 'local_timeout' });
  const d = SlagLog.diagnose('error', { turns: 2, error: { kind: verdict.kind, msg: verdict.userMessage } });
  A.eq(verdict.kind, 'local_timeout', 'the host local-timeout code keeps its specific kind');
  A.eq(d.fix, verdict.userMessage, 'the post-mortem retains the local server log and model-picker guidance');
  A.ok(NOT_FIXABLE_BY_RESEND.test(d.cause) && !/before doing any work|no useful work/.test(d.cause), 'local silence does not erase work from earlier turns');
  A.ok(!/report it|copy the diagnostics|send the request again/.test(d.fix), 'known local silence does not prescribe blind resending or a generic bug report');
}

/* ---- 3. a stalled BUILD names the run's own error door (workqueststore.js stallBeat) ---- */
global.localStorage = { _s: {}, getItem(k) { return this._s[k] || null; }, setItem(k, v) { this._s[k] = String(v); }, removeItem(k) { delete this._s[k]; } };
global.WorkQuests = require('../frontend/app/workquests.js');
global.Recipes = { get: () => null, requiredMissing: () => [] };
const listeners = {};
global.U = { bus: { emit: () => { throw new Error('LAW VIOLATION: workqueststore must never emit on U.bus'); }, on: (name, fn) => { (listeners[name] = listeners[name] || []).push(fn); } } };
const notifs = [];
global.StationUI = { rerender() {}, notify: (txt, cls) => notifs.push({ txt, cls }) };
global.SlagLog = SlagLog;
global.Friendly = Friendly;
const { WorkQuestStore } = require('../frontend/app/workqueststore.js');
const fire = (name, p) => (listeners[name] || []).forEach(fn => fn(p));
WorkQuestStore.init();
A.eq((listeners['agent.run.end'] || []).length, 1, 'the store subscribes to run.end once');
{
  WorkQuestStore.accept({ title: 'the price watcher', build: { kind: 'workflow', recipeId: null } });
  fire('agent.run.start', { agentId: 'agent', runId: 'run-link', trigger: 'directive' });
  fire('agent.run.error', { agentId: 'agent', runId: 'run-link', transient: false, reason: 'billing', message: refusedLink });
  notifs.length = 0;
  fire('agent.run.end', { agentId: 'agent', runId: 'run-link', reason: 'error', turns: 0, usd: 0 });
  A.eq(notifs.length, 1, 'a stalled build surfaces exactly one beat');
  A.ok(/price watcher/.test(notifs[0].txt) && /Relink it/.test(notifs[0].txt), 'a build stalled on a refused link says relink: ' + notifs[0].txt);
  A.ok(!/report it|diagnostics/.test(notifs[0].txt), 'a refused link never tells the Commander to report StarNet');
  A.eq(notifs[0].cls, 'warn', 'the beat stays in the neutral WARN family');
}
{
  WorkQuestStore.accept({ title: 'the local model report', build: { kind: 'workflow', recipeId: null } });
  fire('agent.run.start', { agentId: 'agent', runId: 'run-memory', trigger: 'directive' });
  fire('agent.run.error', { agentId: 'agent', runId: 'run-memory', transient: false, reason: 'local_error', message: allocationFailure });
  notifs.length = 0;
  fire('agent.run.end', { agentId: 'agent', runId: 'run-memory', reason: 'error', turns: 2, usd: 0 });
  A.ok(notifs.length === 1 && /local model report/.test(notifs[0].txt) && /smaller model.*COMMS/.test(notifs[0].txt), 'a build stalled on explicit allocation failure surfaces its memory recovery door');
  A.ok(!/report it|diagnostics/.test(notifs[0].txt), 'memory-stalled build does not substitute generic reporting advice');
}
{
  // typed-outcomes (review r2): the run's failure code decides the door, as COMMS reads it. A ChatGPT 429 the station classed as a
  // rate limit says its words "Codex quota exceeded"; read from the words alone it was a spent plan ("resets on ChatGPT's own
  // schedule … up to a week") while COMMS said "busy, wait a few seconds"
  const codex429 = 'codex http 429 — Codex quota exceeded';
  A.eq(Friendly.friendlyError(codex429, null, { code: 'rate_limit' }).kind, 'rate_limit', 'fixture: COMMS reads the coded Codex 429 as a rate limit');
  WorkQuestStore.accept({ title: 'the inbox digest', build: { kind: 'workflow', recipeId: null } });
  fire('agent.run.start', { agentId: 'agent', runId: 'run-codex', trigger: 'directive' });
  fire('agent.run.error', { agentId: 'agent', runId: 'run-codex', transient: true, failureCode: 'rate_limit', message: codex429 });
  notifs.length = 0;
  fire('agent.run.end', { agentId: 'agent', runId: 'run-codex', reason: 'error', outcome: 'failed', failureCode: 'rate_limit', turns: 0, usd: 0 });
  A.ok(notifs.length === 1 && /inbox digest/.test(notifs[0].txt) && /too many requests/.test(notifs[0].txt), 'a build stalled on a coded rate limit says wait a few seconds, as COMMS does: ' + (notifs[0] && notifs[0].txt));
  A.ok(!/plan allowance|ChatGPT's own schedule/.test(notifs[0].txt), 'a coded rate limit is never re-read from its words as a spent ChatGPT plan');
}
{
  // a run with NO recorded error keeps the honest generic fix, and an error from an UNBOUND run never leaks into it
  WorkQuestStore.accept({ title: 'the weekly roundup', build: { kind: 'workflow', recipeId: null } });
  fire('agent.run.error', { agentId: 'agent', runId: 'someone-else', transient: false, message: refusedLink });
  fire('agent.run.start', { agentId: 'agent', runId: 'run-plain', trigger: 'directive' });
  notifs.length = 0;
  fire('agent.run.end', { agentId: 'agent', runId: 'run-plain', reason: 'error', turns: 2, usd: 0.01 });
  A.ok(notifs.length === 1 && /report it/.test(notifs[0].txt) && !/Relink/.test(notifs[0].txt), 'an errored build with no error text of its own keeps the generic fix: ' + (notifs[0] && notifs[0].txt));
}
A.report('slag-known-error-kinds.test');
