/* node test/outcome-family.census.test.js — THE FAMILY, CLOSED: no surface decides a run's success from its bare reason
   (typed-outcomes lane, review r4, 2026-10-29).

   THE FAMILY (the reliability audit's law: a fix in a known family closes the family). A surface decided whether a run
   succeeded, finished, was delivered or counted from `reason === 'done'` — the loop's "it ended" word — instead of the run's ONE
   outcome (frontend/app/runoutcome.js: RunOutcome.ofEnd / ofRow / resolve / reasonOf). A reply the provider cut ends 'done' too
   (finishReason 'length'), as does a run whose own error outranks its end, and a run that never reported an end defaulted to
   'done' in places. Review r4 found the copies outside the lane's ten surfaces: the build quest, the floor's product crate, the
   group-chat turn, the away briefing, the trust window, XP, the floor stats, the board chip, the crew's worker rows, line hand-offs,
   triggers and shipments, the HUD deck's view helper (HudMode.view, which no page mounts), the desk screen, the terminal dashboard, the phone's live run, …

   Review 4.1 found the copies the r4 census could not see, because they compare no reason with 'done': a REASON-KEYED word map
   (the HUD's finished cards `FINISH[row.reason] || FINISH.done`, the LOGBOOK's RUNS row, the recipe last-run helper (lastRunHTML, no caller), the floor crate card's
   DONE), a `|| 'done'` default for a run with no reason (the insights fold's "% success", the bay lamp, a line job's step record), a
   reason under another name (`why === 'done'`), a success rate keyed on the bare bucket, and copies whose reason was outcome-aware
   but whose INPUT dropped the outcome (XP's history catch-up, the sample route's step rows, a worker's live thread delivery), plus the
   routine crates and the line hops, whose success words fell back to the bare reason.

   1. THE CENSUS (static ratchet). Every line in sidecar/, frontend/app/, bin/ and shared/ that compares a reason with 'done', keys a
      map on a reason, defaults a missing reason to 'done', or compares a reason held under another name (why / ended / said) with
      'done' must either read the run's outcome on the same line (RunOutcome / fireOutcome / an `oc` the line computed from it) or be
      listed in ALLOWED below with why 'done' there means only "the loop ended" and claims no success, why the key is no run reason at
      all — or why it is deferred. A new copy fails this test; a listed line that no longer exists fails it too (the list stays true).
      Since review 4.3 the census also holds the REPORT family: a run's bare reason handed on AS how the run ended — a projection
      (`reason: run.reason`, `ended: x.reason || 'unknown'`, `result: d.reason`, `status: recent.reason`) or a printed line
      (`'■ ' + p.reason`, `${x.reason}`). The MCP bridge, station.test_line and station.layout / station.map told a client or the lead
      that a cut run ended 'done' through exactly such lines, and no comparison-shaped regex could see them. A REPORT line passes when
      it reads the outcome (RunOutcome …), carries the row's outcome beside the reason (`outcome:` on the same line, so a reader
      resolves it), or reads only a reason that is no run's end by its receiver's name (a classifier's cls / decision / policy /
      gate / risk …: NOT_RUN_REASON); every other hit is listed in REPORTED below with why.
   2. THE FOLDS (behavioural). The page's pure folds and the crew's worker rows, fed a provider-cut end the station stamped
      cut_short, never count it as a finished task — and a worker result that proves no ending is an error (gh#57). Since 4.1 also: the
      insights fold, the bay lamp and crate card, the HUD's finished cards, a line job's step record, a cut worker's live delivery to
      its thread, cronEmitNotify's crate settle (sliced from the sidecar), and a channel message's crate (the hub's onSettled: a
      Telegram / dev-channel crate rode to the OUTBOX for any reply that went out, a failed or provider-cut run's included).
      Since 4.2 (copies whose input or whose timing dropped the outcome, which no line-regex can see): the hub's settle reads its
      work line (a line a reviewer BLOCKED is no delivered crate — RunOutcome.ofLine, as a routine's fire); the hub's ENTRY stage
      hands its text down the line only when its run SUCCEEDED (a cut, limited, asking or endless entry bought every stage on its
      partial answer); the Telegram / dev-channel host delivers a crate only on the hub's proof (an unsettled message — no model, an
      E-STOP, a throw — rode to the OUTBOX); the trigger and SEND TO runners' run rows (index.js runsFor) and a hand-off's job record
      keep each row's outcome; the recipe run cache keeps the row's outcome for that helper, and the desk screen's idle view reads it; `starnet watch` prints
      the outcome-aware reason, and /api/observe carries the stamped outcome it reads.
      Since 4.3 (the REPORT copies, each driven with a cut and an error-outranked row): the MCP bridge's conversations_list /
      conversation_get carry the row's outcome and an outcome-aware reason; station.test_line labels each step by its run's outcome;
      line-stats' bay docks (station.layout / station.map's last run, and the bay lamp's seed after a reload) keep the outcome-aware
      reason and the outcome; the diagnostics bundle's last run; a background worker's settled record (the DELEGATED card's "failed ·
      done", /api/overseer, the subagent_stop hook); the `starnet run` receipt's headline; and ONE crate rule for a work line that
      stopped short or joined partial (routing/line-fire.js lineDelivered: the channel hub's crate rode to the OUTBOX for it, while the
      trigger / SEND TO runners and chain.js's own receipt refused it — the routine paths are held by the invariant table).
      Since 5.1 (the REASON a routine's fire hands on, which no line-regex saw: a local, a function argument, a `.lastReason`): a cut,
      raised or held fire's cron.result and record read cut_short / error / blocked on the scheduled path and through Run Now's settle
      (the HUD's "✕ schedule failed — done"); routine.list carries the outcome-aware lastReason and the outcome; the routine's COMMS
      session marker, live and after a reload (the backfill and the busy reconcile); WorkView's last run; and team.resume, the third
      settle site of a background worker (its record, its durable delivery and team.subagents { runId }). The REPORT census now also
      reads a record's `lastReason` and a row's `x.error || x.reason` handed on as why it failed.
      Since 5.2 (a RIGHT resolver over the WRONG row, and a label inside a ternary, which no line-regex sees): a held fire's COMMS session
      after a reload and after a busy reconcile settles by its routine's record (the fire's outcome), never its entry run's 'succeeded' row,
      and the reconcile leaves a fire still in flight busy; a sequential team.dispatch hands a cut worker's partial answer on marked
      UNFINISHED by its outcome. (The two other readers of a fire's entry row, the routine's RUN HISTORY line and the away briefing, are
      held by the invariant table's held rows.)
      Since 5.3 (a right reader over the wrong FIELD, and a guard no REPORT regex saw): a routine record's lastStatus is no fire's outcome —
      a config block and an unfireable mark write 'error' beside the previous fire's lastRunId — so the page settles a fire by its record
      only when the record keeps the fire's outcome (lastOutcome: a clean fire stays ok after a block, a stop is no verdict); an older fire
      settled from its row fails for every unsuccessful row; a reload while a fire's work line runs leaves its session busy (GET /api/cron's
      inFlightRunId names the fire), the reconcile's poll outlives a long line, and a session a row settled ok says why once its fire's
      record holds it. The REPORT census reads a GUARDED reason too (`(x && x.reason) || 'unknown'`): the on_session_end hook's payload
      handed user hooks a cut run's bare 'done' through that shape — PARKED (runOnceCore freeze) then, closed by the unpark below.
      Since 6.1 (a right field that a mark which runs no fire clears): a config block and an unfireable mark clear lastOutcome beside the
      previous fire's lastRunId, so a HELD fire (its entry row 'succeeded') read ok after a reload or a busy reconcile once its routine was
      blocked — the fire's receipt (cron-store lastFire, written by markRun / markInterrupted only) keeps it failed. The REPORT census reads
      the `string(` wrapper and a guard with no opening paren (`reason: o && o.reason`): the skill review's evidence and input, and
      runOnceCore's learning-eligibility input, hand on the bare reason that way — PARKED then, closed by the unpark below.
      Since 6.2 (a coarse event word read as the outcome, a receipt kept for one fire only, and a predicate no pattern saw): a stopped fire's
      live cron.result ('failed' for every fire that did not succeed) settles its session by the fire's receipt, as a reload does — no
      verdict, never "⚠ Schedule failed — cancelled" — and the HUD never toasts it as a failure; a held fire stays failed on the page once its
      routine fires again cleanly (the record keeps each unsucceeded fire's receipt: cron-store fireReceipts; RUN HISTORY and the away
      briefing are the table's). The decision census reads a reason PREDICATE (REVIEWABLE: `reviewableReason(result.reason)`): runOnceCore's
      _auxFail gate, the failure review's table and learning-eligibility's 'failed' kind — PARKED then, closed by the unpark below.
   Sidecar source is read only through test/helpers/source.js. The per-review measurements of this file stay with the lane's history on
   agent/typed-outcomes-1029, frozen at bb0a62df0.
   THE UNPARK (r7, 2026-10-30: runOnceCore is no longer frozen after the rebase onto run-wire-resolver). Every consumer parked above
   reads the run's outcome now, and its PARKED row is gone from ALLOWED / REPORTED: the quest sweep, the Task Brief settle, the
   postconditions' cleanTerminal and its input, the on_session_end hook's payload (reason outcome-aware, plus outcome / failure_code),
   the aux passes' gates (_auxDone, _auxFail) and their inputs (the failure review, the skill review, the verdict-review packet,
   learning-eligibility's base kind, failreview.js's table and prompt, learningevidence.js and verdictreview.js carry the outcome).
   Each decides from the LEAD's own facts (sidecar/lead-outcome.js: an own late error outranks the provider's cut, which outranks
   the end word), never the outcome sink's cache: the Task Brief / postcondition / hook decisions run before the buffered end
   reaches the sink, and runStore.record consumes endedOutcomes before the aux decisions. The buffer gate stays listed (it holds
   the lead's own end, cut short or not, until those assessments: no success claim). runOnceCore's up-front refusals and the image
   task's late error name their own failureCode (FriendlyError.CODE_TO_KIND words each), so none reads the sink's run_failure.
   Each is driven by test/outcome-unpark.test.js.
   THE STOP FAMILY and THE ERROR-FLAG FAMILY (review r7, 2026-10-30; the family law: a STOP is its own outcome — never reported or counted
   as a failure, and never as a success — and no surface takes a run's verdict from an error flag). The decision census reads three more
   shapes: ERROR_FLAG (a success word chosen by an error flag: the phone push titled every run "<agent> finished" unless evt.error was set),
   REPLY_GATE (a chat round trip's reply consumed on its error flag alone — Harness.chat / stationIO.chat hand back the run's outcome beside
   it, and a cut reply's lines became a goal's milestones, a pitch, an awakening's speech, a work-line stage's finished answer), and the
   AGGREGATE census (a failure COUNTER or RATE: every Stop counted toward the routine auto-pause, the briefing's "(K failed)", the "% success"
   denominator) — each hit reads the outcome on its line, names the stop apart, or is listed with why. The r7 folds drive the HUD's cron.result
   toast and ticker, the routine session's no-output stop, the phone push, a stopped worker's thread and batch lamp, the terminal floor, the
   counters (insights, recipe drift, the habit detector), the away briefing's loops / builds / delegated work / line stages, the work line's
   stop (halted), the build quest card, a stopped recommendation, the trigger / hand-off / sample / step-test jobs, an away build's attempt,
   DELIVERABLES' pill, the terminal's chat, Run Now's verdict and the routine's status word; the routine record, cron.result, the delivery
   headline, the auto-pause and a pause mid-run are the invariant table's r7 rows.
   Review 7.1 widened the reply gate to CHAT_RECEIVER (any name a file assigns a chat round trip's reply to: the page autopilot's cRes / dRes /
   qRes, the session starters' response) and drove the page autopilot (fold 22), the session starters (23), the night shift's review (24) and
   the habit detector's ok rule (13).
   Review 7.2 widened it again: the RELAY (a receiver handed on through `await Promise.race([name, …])` or `await until(name)` is a receiver)
   and the BARE GATE (`if (X.error || …`), for the page's wire preflight, which raced its Harness.chat from `call` into `res` and gated on
   `res.error || !text`: a cut, stopped, budget-ended or refused "OK" passed the wire, which its terminal twin (bin/lib/awaken.js) refuses.
   Fold 25 drives it.
   EACH OUTCOME ITS OWN WORD AND COLOUR, and THE MISSING OUTCOME (review r8, 2026-10-30; the family law: a stop is never a failure or a
   success, a question ('asked') never STOPPED and never failed, a failure never a stop, and a cut reply, a spend or step limit, an empty
   reply and a refusal each keep their own word; a reply or row with NO terminal outcome is never a success outside a documented
   compatibility fallback derived through RunOutcome). Review 7.3 found stationIO.chat resolving a stalled or end-less reply as a finished one
   (the census rows above that leaned on it were false), the Workshop's BUILD NOW toasting a stop as a failure, the task board filing a
   question under STOPPED and the terminal's crew card folding every unsuccessful end into one red "■ stopped"; the r8 sweep found the same
   folds across the terminal (the /goal pause, the floor, the FLOWS lamps, `starnet watch`, `starnet flow run`'s exit, the exit-code help),
   the page (the board, COMMS' presence card and stop toast, the delegated card, the routine session and NEEDS YOU, the HUD's routine toast,
   the ROUTINES card and RUN NOW, a loop pass, the build quest, a group turn, the desk screen, a recommendation's score, the summon link, the
   FINISH card and the step words) and the sidecar (the away briefing, a slash-command routine's hand-emitted 'done'). The census reads
   three more shapes across sidecar/, frontend/app/ and bin/: the OUTCOME MAP (a word / bucket / colour map keyed on the run-end vocabulary
   covers every outcome distinctly, or is listed in OUTCOME_MAPS with why), the OUTCOME FOLD (a one-kind ternary onto a literal bucket reads
   RunOutcome.look, or is listed in OUTCOME_FOLDS) and the MISSING OUTCOME (MISSING_OK lists the documented fallbacks). RunOutcome carries
   the one look per outcome (look / LOOK) and the word reader (ofWord). The r8 OUTCOME TABLE (folds r8.1 – r8.23) drives each fixed surface
   over the outcomes.
   REVIEW 8.2 (2026-10-30) found three copies no shape above saw. COMMS' presence card swapped a task run's own end word for 'done' when its
   reply carried a TASK_QUESTION marker (`taskQuestion ? 'done' : endWord`), so a run that ended asking read "■ RUN COMPLETE" under its own
   question card while the board read ASKED (a spend cap with the marker read RUN COMPLETE too). The worker ledger's bus 'task' event took its
   status from the bare ledger status (`r.status === 'done' ? 'done' : 'failed'`) and published every Stop as the literal 'failed' — the page's
   sound director played the failure sting for a stop, a question and a spend cap (shared/events.js widened the task status, additively) — and
   the subagent_stop hook carried no outcome. And the delegated card read the board's lastRunReason only as an END word, so an outcome word
   there ('asked', 'out_of_budget', 'step_limit', 'blocked', 'refused') read the red failed "ended · asked". The decision census reads three
   more shapes: DONE_OVER (an end word swapped for 'done'), STATUS_DONE (a ledger status read as the verdict) and FAILED_LITERAL (a terminal
   'failed' handed on as a literal); folds r8.27 – r8.29 drive the call site, the real worker manager with the page's task listener and the
   hook, and the delegated card.
   REVIEW 9 (2026-10-30; the 8.3 findings). COMMS' presence card, and the completed branch's else-if chain under it, read postconditionUnmet
   and the provider's cut BEFORE the run's outcome: a recipe run with acceptance rows read "■ VERIFICATION REQUIRED" when it asked, was
   stopped, hit a limit or was refused, a question whose reply was cut read "■ CUT SHORT", and a recipe run that asked toasted "finished but
   couldn't prove it worked"; the card gave every end but done the stop's 'stopped' class and gold, and an end-only failure 'stopped' after
   'err' (drawn gold). The card now reads ONE outcome table (chat.js PRESENCE_END: word, class, colour token) through presenceLook, the
   OUTCOME TABLES pin it (every outcome, each its own word, class and RunOutcome.look tone) and fold r9.1 drives the call site, the chain and
   the three stylesheets' cascade.
   A worker a restart or the liveness check cut off (the ledger's 'stale') was a stop in the failure red on the delegated card (cls 'stopped' with
   no halt, "stopped when the station restarted", a red "1 stopped" batch), the HUD's red fault "Lost when the station restarted" / "Stopped: made
   no progress" (an interrupted run the stop's lamp), NEEDS YOU's "Work stopped" and the project home's bare "stale", while RunOutcome.ofWorker
   and the bus said interrupted; and the delegated card read a 0.14.x thread's lastRunOk true (written then for every completed stream) as done.
   Each says INTERRUPTED in its own words and lamp now, a stop is never red, the page files a succeeded run's word beside its true, and the
   MISSING OUTCOME census reads a verdict flag taken as a success with no word (the board's and WorkView's are the listed compatibility
   fallback); law() reads an interruption too, and fold r9.2 drives the five surfaces.
   The 8.3 review also ran variant lines through the 8.2 shapes and found respellings they missed (a reversed `!x ? endWord : 'done'`, `?? 'done'`,
   `(r.outcome ?? 'succeeded') === 'succeeded'`, a double-quoted "failed", `emit('task', { status: 'failed' })`, a negated `status !== 'done' ?
   'failed'` and a tone else-branch), and OUTCOME_MAPS allowed a map by a substring needle, so a fold added inside an allowlisted map passed.
   Each shape reads its respellings (no live line spells them today), and a map row is the map's exact head line plus its content digest.
   The review 9 sweep found WorkView saying a FAILED run as "Run stopped or failed" and a question, a stop and every run that did not finish as
   one "Run outcome is unconfirmed"; fold r9.3 drives it over the board's verdict lines.
   REVIEW 9.2 (2026-10-30; the 9.1 findings). A failed run's stop line and toast said it "stopped on an error" (Friendly.stopLine and
   stop-reason.js stopSentence, in step), and fold r9.4 deleted the failed case before law(): it is under the law again. RunOutcome.reasonOf
   kept any reason but 'done' as it was, so an END-ONLY refusal (reason 'error', stamped 'refused') reached every reason-keyed reader as
   'error' — the HUD deck helper's FAULT, the logbook's "✕ error", the desk screen's FAILED lamp, the recipe helper's "errored", `starnet watch`, the MCP
   bridge, the bay docks, a routine's fire reason and runOnceCore's lead word (sidecar/lead-outcome.js); reasonOf reads the end's outcome
   now (a word the outcome contradicts reads the outcome's own end word), fold r9.6 drives the readers, r8.19 the desk screen and the
   recipe fixture its last run. The HUD deck helper's END_WORDS was still allowlisted with the reason 9.1 struck from FINISH ("one alarm colour":
   five unfinished ends in the failure's tone, an interrupted or held run in the stop's): it covers every outcome now, the unfinished ones
   warn, and fold r9.7 drives the helper (HudMode.view, which no page mounts). The recipe last-run helper (lastRunHTML, no caller yet) chose its class from the bare reason (a refusal and a cut reply the failure's
   red, a limit or an empty reply a success's plain look) under a word map no row allowed for colour: it says the row's outcome in its own
   word and RunOutcome.look's tone now, and fold r9.8 drives the helper with marketplace.css's cascade. COMMS' in-band background toast ("ROOK hit
   a problem", chosen by the error branch, never its stamp) and the phone push ("<agent> hit a problem" for a failed and a refused run alike,
   an error flag over any stamp) said a refusal in the failure's words: a refusal did not finish, a stop stopped, and fold r9.9 drives both.
   REVIEW 9.3 (2026-10-30; the 9.2 findings). routine.list invented a 'failed' stamp from a record's coarse lastStatus 'error', and since 9.2's
   reasonOf honours a stamp its reason contradicts, a PRE-LANE record's own end (a stop, a limit, a refusal, a question) listed as 'error'
   (B3-CD663-01): the status names the failure beside 'done' alone, and the routine.list block lists every pre-lane end word. The ROUTINES card
   drew such a record as the failure's red ✕ and /routine said "last error (…)" for any unsuccessful fire; both read the record's outcome
   (its stamp, else its own end word), fold r9.10. RunOutcome.PHRASE said a spend cap "stopped at a spending limit", the stop's word, on every
   RunOutcome.line surface: it hit one, and law() now fails an unfinished outcome worded or toned as the stop (and reads a hold against the
   failure). The bay lamp lit FAILED for a refusal and the two limits (UNFINISHED in its own word and the warn lamp now, counted apart: r9.11);
   the floor ticker tagged a run end with two tones (each run end carries its outcome's tone class now, its OUTCOME_FOLDS row gone: r9.12; `.cam-hud span`
   outranks those classes, so the colour on the page is follow-up B3-E01-01); the floor's two error beats said a refusal was a
   RUN FAULT, from the error event alone (r9.13, and THE ERROR BEAT census reads such a listener); COMMS' work log put the stop's ⏹ on every
   end (its outcome's mark now, live and replayed: r9.14); and the phone painted every unfinished run the failure red off the relay's state
   (the station sends RunOutcome.look's tone: r9.15, and the census walk reads relay/app). STATUS_DONE reads a negated test with a failure
   else branch again (B3-2C594-01).
   NOT CLOSED HERE: GitHub androoAGI/starnet-releases#9 (rel#9: a Deny should end the run 'denied' or 'stopped by user'). This lane
   adds no 'denied' outcome; rel#9 is deferred to the follow-up lane denied-outcome, which waits on the per-surface semantics
   (learning-eligibility.js's 'denied' kind moves with it; its base kind reads the outcome since the unpark). */
'use strict';
const A = require('./_assert.js');
const fs = require('fs');
const path = require('path');
const { sidecarSourceFiles, sidecarTopLevelFunction } = require('./helpers/source.js');

const ROOT = path.join(__dirname, '..');
const RunOutcome = require('../frontend/app/runoutcome.js');
const { ALLOWED, REPORTED, AGGREGATED, OUTCOME_MAPS, OUTCOME_FOLDS, MISSING_OK, OUTCOME_TABLES } = require('./fixtures/outcome-family-allowlists.js');
const { replyGateIn, errorBeatsIn, OUTCOME_VOCAB, topEntries, outcomeMapsIn, mapDigest, mapRowFor } = require('./fixtures/outcome-family-scanners.js');
const { runCoreFolds } = require('./fixtures/outcome-family-folds-core.js');
const { runR7Folds } = require('./fixtures/outcome-family-folds-r7.js');
const { runR8Folds } = require('./fixtures/outcome-family-folds-r8.js');

// ================================================= 1. THE CENSUS =====================================================
const BARE = /\b\w*[rR]eason\b\)?\s*(===|!==)\s*'done'|'done'\s*(===|!==)\s*[\w.()]*[rR]eason\b|\|\|\s*'done'\)\s*(===|!==)\s*'done'/;
// review 4.1: the same decision with no `=== 'done'` for BARE to see
const KEYED = /\[\s*(?:[A-Za-z_$][\w$]*\.)*(?:reason|ended)\s*\]/;      // a word map keyed on the reason: FINISH[row.reason]
const DEFAULT_DONE = /(?:\|\||\?\?)\s*(['"])done\1/;                        // a missing reason defaulted to 'done' (review 9: `?? 'done'`, either quote)
const ALIAS = /\b(?:why|ended|said)\s*(?:===|!==)\s*'done'/;               // the reason under another name
// review 6.2: a PREDICATE fed the bare reason — runOnceCore's _auxFail gate (`Failreview.reviewableReason(result.reason)`) decides from the
// end word alone whether a run failed in a way worth a failure review, the mirror of the parked _auxDone gate, and no pattern above saw it
const REVIEWABLE = /\breviewableReason\(\s*(?:[A-Za-z_$][\w$]*\.)*(?:reason|lastReason|why|ended)\b/;
// review r7, ERROR_FLAG: a SUCCESS word chosen by an error flag — the phone push titled a phone-started run `(evt.error ? ' hit a problem' :
// ' finished')`, so a cut, budget, step-limit, empty or never-ended run (none of which raise agent.run.error) pushed "<agent> finished"
const SUCCESS_WORD = '(?:finished|completed?|done|ran|succeeded|success(?:ful)?|delivered|shipped|COMPLETE|DONE|✓)';
const FLAG_WORD = '(?:[A-Za-z_$][\\w$]*\\.)*(?:error|err|errMsg|errorMessage|failed|threw)';
const ERROR_FLAG = new RegExp('\\b' + FLAG_WORD + '\\s*\\?\\s*([\'"`])[^\'"`]*\\1\\s*:\\s*([\'"`])[^\'"`]*\\b' + SUCCESS_WORD + '|!\\s*' + FLAG_WORD + '\\s*\\?\\s*([\'"`])[^\'"`]*\\b' + SUCCESS_WORD);
// review r7, REPLY_GATE: a chat round trip's reply consumed on its ERROR FLAG alone (`res && !res.error`, `!res || res.error`, a gate that ends
// `|| (res && res.error)) {`): Harness.chat and the terminal's stationIO.chat hand back the run's outcome beside the text, and a reply the provider
// cut (or a limit or a STOP ended) was taken whole. A gate line passes when it reads that outcome (`.outcome`) on the same line. (An error
// message read off a reply — `(result && result.error) || 'unknown'` — is no gate.)
// review 7.2, the BARE GATE: an `if` that opens on the reply's error flag (`if (res.error || !text)`) is the same gate — the page's wire preflight
// (app.js preflightWire) passed a cut or stopped "OK" on it and no shape above saw it (an error message read off a reply — `(wire.error ||
// wire.text)` — is still no gate)
const REPLY_GATE = /\b(res|result|reply)\s*&&\s*!\s*\1\.error\b|!\s*(res|result|reply)\s*\|\|\s*\2\.error\b|\|\|\s*\(\s*(res|result|reply)\s*&&\s*\3\.error\s*\)\s*\)\s*\{|\bif\s*\(\s*(res|result|reply)\.error\s*\|\|/;
// the widening's own teeth (review 7.2): a relayed receiver's gate and a bare `if (X.error ||` gate are caught; a message read is not
{
  const relayed = replyGateIn("const call = Harness.chat({ internal: true }).catch(() => null);\nconst wireRes = await Promise.race([call, stall]);\nconst late = await until(wireRes);\n");
  A.ok(!!relayed && relayed.test('if (wireRes && !wireRes.error) go();') && relayed.test('if (late.error || !late.text) return;') && relayed.test('if (call.error || x) return;')
    && !relayed.test("const why = String((late && (late.error || late.text)) || 'no reply');"),
    'review 7.2: the reply-gate census follows a chat reply relayed through Promise.race / until to its last receiver and reads a bare `if (X.error ||` gate; an error message read off a reply is no gate');
  A.ok(REPLY_GATE.test("if (res.error || !String(res.text || '').trim()) return { ok: false };") && !REPLY_GATE.test("return (res.error || 'StarNet refused it.') + ' Nothing was shared.';"),
    'review 7.2: REPLY_GATE reads a bare `if (res.error ||` gate, never an error message read off a route result');
}
// review 8.2, DONE_OVER: a run's OWN end word swapped for the literal 'done' before it is reported (COMMS' presence card took `taskQuestion ?
// 'done' : endWord`, so a task run that ended asking read "■ RUN COMPLETE" while the board read ASKED), STATUS_DONE: a ledger STATUS read as
// the verdict (`r.status === 'done' ? 'done' : 'failed'`: the worker ledger published a question, a limit and a cut reply as failed work) and
// FAILED_LITERAL: a terminal 'failed' handed on as a literal (subagents.interrupt / cancelChildren published every Stop as `'failed'`)
// review 9 (the 8.3 review ran variant lines through these shapes): each also reads its common RESPELLINGS — DONE_OVER the reversed ternary
// (`!taskQuestion ? endWord : 'done'`), STATUS_DONE the negated test (`r.status !== 'done' ? 'failed' : 'done'`) and a TONE else-branch
// (`w.status === 'done' ? 'ok' : 'bad'`), FAILED_LITERAL either quote and a status key handed to an emitter (`emit('task', { status:
// 'failed' })`); DEFAULT_DONE above and MISSING_OUTCOME below read `??` and either quote
const REASONISH = "[A-Za-z_$][\\w$.]*(?:[rR]eason|[eE]nd[A-Z]?\\w*|Word|ended|why)\\b";
const DONE_OVER = new RegExp("\\?\\s*(['\"])done\\1\\s*:\\s*\\(?\\s*" + REASONISH + "|\\?\\s*\\(?\\s*" + REASONISH + "\\s*\\)?\\s*:\\s*(['\"])done\\2");
// (review 9.3, B3-2C594-01: the review 9 rewrite read only `===` before a failure ELSE branch and lost a spelling the 8.2 shape caught —
// `r.status !== 'done' ? 'done' : 'failed'`, a negated test with a failure else; either comparison reads it again)
const STATUS_DONE = /\bstatus\s*(?:===|!==)\s*(['"])done\1\s*\?\s*(?:'[^']*'|"[^"]*"|true|false|null)\s*:\s*(?:(['"])(?:failed|error|bad|fault|err)\2|false)|\bstatus\s*!==\s*(['"])done\3\s*\?\s*(?:(['"])(?:failed|error|bad|fault|err)\4|false)/;
const FAILED_LITERAL = /,\s*(['"])failed\1\s*\)|\b(?:emit|publish\w*|[\w$]+Emit)\s*\([^)]*\bstatus\s*:\s*(['"])failed\2/;
A.ok(DONE_OVER.test("resolvePresence(ws, { endReason: taskQuestion ? 'done' : endWord, cutShort: cutShort });") && !DONE_OVER.test("resolvePresence(ws, { endReason: endWord, cutShort: cutShort });")
  && STATUS_DONE.test("publishTask(r, r.status === 'done' ? 'done' : 'failed');") && !STATUS_DONE.test("publishTask(r);")
  && FAILED_LITERAL.test("publishTask(next || rec, 'failed');") && !FAILED_LITERAL.test("publishTask(next || rec);") && !FAILED_LITERAL.test("const w = kind === 'failed' ? 'failed' : 'did not finish';"),
  'review 8.2: the decision census reads an end word swapped for \'done\', a ledger status read as the verdict and a literal \'failed\' handed on; their replacements are not');
{
  const RESPELT = { DONE_OVER: [DONE_OVER, "resolvePresence(ws, { endReason: !taskQuestion ? endWord : 'done' });"], DEFAULT_DONE: [DEFAULT_DONE, "const r = p.reason ?? 'done';"],
    DEFAULT_DONE_DQ: [DEFAULT_DONE, 'const r = p.reason || "done";'], FAILED_LITERAL_DQ: [FAILED_LITERAL, 'publishTask(r, "failed");'],
    FAILED_LITERAL_KEY: [FAILED_LITERAL, "emit('task', { id: r.id, status: 'failed' });"], STATUS_DONE_NOT: [STATUS_DONE, "const s = r.status !== 'done' ? 'failed' : 'done';"],
    STATUS_DONE_TONE: [STATUS_DONE, "const tone = w.status === 'done' ? 'ok' : 'bad';"],
    // (review 9.3: the negated test with a failure ELSE branch, which the 8.2 shape caught and the review 9 rewrite dropped)
    STATUS_DONE_NOT_ELSE: [STATUS_DONE, "const word = r.status !== 'done' ? 'done' : 'failed';"], STATUS_DONE_NOT_ELSE_DQ: [STATUS_DONE, 'const word = r.status !== "done" ? "done" : "failed";'] };
  const missed = Object.entries(RESPELT).filter(([, [re, line]]) => !re.test(line)).map(([k]) => k);
  A.ok(!missed.length && !FAILED_LITERAL.test("job.status = 'failed';") && !FAILED_LITERAL.test("const row = { status: 'failed', at: now };") && !STATUS_DONE.test("const ok = r.status === 'done' ? 'shipped' : 'held';")
    && !STATUS_DONE.test("const ok = r.status !== 'done' ? 'held' : 'shipped';"),
    'review 9: the decision census reads the 8.3 review\'s respellings — a reversed ternary, `??`, either quote, a status key handed to an emitter, a negated status test (with a failure THEN or a failure ELSE, review 9.3) and a tone else-branch — and a record\'s own status is no hit (missed: ' + JSON.stringify(missed) + ')');
}
const FAMILY = [BARE, KEYED, DEFAULT_DONE, ALIAS, REVIEWABLE, ERROR_FLAG, DONE_OVER, STATUS_DONE, FAILED_LITERAL];
const READS_OUTCOME = /RunOutcome|fireOutcome\(|\bRO\.ofEnd\(|\boc \?|\(oc \?|&& oc\)/;
// review r7, AGGREGATE: a failure COUNTER or RATE — a Stop counted as a failure in each: the routine's consecutive-failure auto-pause (cron-store
// markRun), the away briefing's "(K failed)" / counts.failed, the "% success" denominator (insights `byReason.cancelled`). A hit passes when the
// line names the stop apart (NAMES_STOP) or is listed in AGGREGATED below with why a stop never reaches it.
const AGGREGATE = /\b[A-Za-z_$.]*(?:[fF]ailed|[fF]ailures|[fF]ailCount|[fF]ails)\s*(?:\+\+|\+=)|\bconsecutiveFailures\s*=(?!=)|\bbyReason\.(?:cancelled|stopped)\b/;
const NAMES_STOP = /\bstopped\b|'cancelled'|\blastRunOk\b/;
// review 4.3: the REPORT family — a run's bare reason handed on as how it ended (header, 1.)
// review 5.1: a routine record's last-run reason (job.lastReason) is a run's reason too — routine.list projected it bare
const RREF = '[A-Za-z_$][\\w$]*(?:\\.[\\w$]+)*\\.(?:reason|lastReason|lastRunReason)\\b(?!\\s*\\()';   // x.reason / run.dispatchDelivery.reason / job.lastReason, never x.reasonOf(…)
// review 5.3: or GUARDED — `(result && result.reason) || 'unknown'` (the on_session_end hook handed user hooks a cut run's bare 'done'
// through exactly that shape, and no WRAP saw it)
// review 6.1: and the `string(` wrapper (learningevidence.js) and a guard with no opening paren (`reason: o && o.reason`): the skill
// review's evidence and its input handed the model a provider-cut run's bare 'done' through those shapes, and the census printed OK
const WRAP = '(?:(?:\\(\\s*)?(?:str|String|string|text)\\()?(?:\\(*\\s*[\\w$.]+\\s*&&\\s*)?';   // the reason as is, wrapped: str(x.reason) / String(…) / string(…) / (text(job.lastReason) …, or guarded: (x && x.reason) / o && o.reason
const REPORT_KEY = new RegExp('\\b(?:reason|ended|end|result|status|state|said|why|lastReason|endReason|lastRunReason)\\s*:\\s*' + WRAP + '\\s*' + RREF);
const REPORT_CONCAT = new RegExp('\\+\\s*' + WRAP + RREF + '|' + RREF + '\\)?\\s*\\+\\s*[\'"`]');   // '■ ' + p.reason / x.reason + ' …'
const REPORT_TEMPLATE = new RegExp('\\$\\{\\s*' + WRAP + RREF);                                    // `${x.reason}`
const REPORT_LABEL = /\.reason\s*\)*\s*\|\|\s*'(?:unknown|ended|finished|ok|none)'/;                            // x.reason || 'unknown', (x && x.reason) || 'unknown'
// review 5.1: a row's error words, else its bare reason, handed on as why it failed (a routine session's "⚠ Schedule failed — done" after a
// reload: a run-history row keeps no error field). A comparison (`run.error || run.reason === 'error'`) is the decision family's.
// The receiver is a run's by name (an HTTP answer's `j.error || j.reason` is a route's refusal, not a run's end).
const REPORT_ERR_OR_REASON = /\b(run|row|done|rec|recent|last|entry|res|result|job)\.error\s*\|\|\s*\1\.reason\b(?!\s*(?:===|!==|\())/;
const REPORT = [REPORT_KEY, REPORT_CONCAT, REPORT_TEMPLATE, REPORT_LABEL, REPORT_ERR_OR_REASON];
const CARRIES_OUTCOME = /\boutcome\s*:/;   // the projection carries the row's outcome beside its reason: its reader resolves it (RunOutcome.ofRow)
// receivers that by name hold a classifier's / policy's / gate's reason, never a run's end (the provider classifier, the recovery policy,
// a hook or consent decision, a safety gate, a sandbox / LSP / browser availability probe, a skill guard, a cron skip, a failover …)
const NOT_RUN_REASON = /\b(?:cls|decision|policy|gate|risk|safetyDeny|sel|avail|dec|fb|peer|plan|vr|voiceRoute|scanned|launchDown|marker|lastFailure|failure|configIssue|checked|sk|hit|pulledRow|tq|delta|sgg|fatal|initialFallback|startupWorkspaceRecovery|proposed)\.reason\b/;
const onlyNotRun = line => { const refs = line.match(/[A-Za-z_$][\w$]*(?:\.[\w$]+)*\.(?:reason|lastReason|lastRunReason)\b/g) || []; return refs.length > 0 && refs.every(m => NOT_RUN_REASON.test(m)); };

function sourceFiles() {
  const out = sidecarSourceFiles().filter(f => /\.js$/.test(f.rel)).map(f => ({ rel: f.rel.replace(/\\/g, '/'), text: f.text }));
  const walk = dir => {
    for (const ent of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
      const rel = dir + '/' + ent.name;
      if (ent.isDirectory()) { if (ent.name !== 'node_modules' && ent.name !== 'vendor') walk(rel); }
      else if (/\.js$/.test(ent.name)) out.push({ rel, text: fs.readFileSync(path.join(ROOT, rel), 'utf8') });
    }
  };
  // (review 9.3: and the phone app — relay/app, a separate deploy — which painted every unfinished run the failure red off the relay's state)
  for (const d of ['frontend/app', 'bin', 'shared', 'relay/app']) walk(d);
  return out;
}
const files = sourceFiles();
A.ok(files.some(f => f.rel === 'sidecar/index.js') && files.some(f => f.rel === 'frontend/app/chat.js'), 'fixture: the census reads the sidecar (through the source helper) and the page');
const unlisted = [], unreported = [], unaggregated = [], used = new Set();
for (const f of files) {
  if (f.rel === 'frontend/app/runoutcome.js') continue;   // the resolver itself
  const chatGate = replyGateIn(f.text);   // review 7.1: this file's own chat-reply receivers
  f.text.split(/\r?\n/).forEach((line, i) => {
    const t = line.trim();
    if (/^(\/\/|\*|\/\*)/.test(t)) return;   // a comment is not a decision
    const decides = FAMILY.some(re => re.test(line)) || ((REPLY_GATE.test(line) || (chatGate && chatGate.test(line))) && !/\.outcome\b/.test(line)), reports = REPORT.some(re => re.test(line));
    // review r7: a failure counter or rate — passes when it names the stop apart, or is listed in AGGREGATED with why a stop never reaches it
    if (!decides && !reports && AGGREGATE.test(line)) {
      if (NAMES_STOP.test(line)) return;
      const agg = (AGGREGATED[f.rel] || []).find(([needle]) => line.indexOf(needle) >= 0);
      if (agg) { used.add(f.rel + '::' + agg[0]); return; }
      unaggregated.push(f.rel + ':' + (i + 1) + '  ' + t.slice(0, 150));
      return;
    }
    if (!decides && !reports) return;
    if (READS_OUTCOME.test(line)) return;
    // a REPORT-only line that carries the row's outcome beside its reason, or reads only a classifier's / gate's reason, reports no run's end
    if (!decides && (CARRIES_OUTCOME.test(line) || onlyNotRun(line))) return;
    const allow = (ALLOWED[f.rel] || []).concat(REPORTED[f.rel] || []).find(([needle]) => line.indexOf(needle) >= 0);
    if (allow) { used.add(f.rel + '::' + allow[0]); return; }
    (decides ? unlisted : unreported).push(f.rel + ':' + (i + 1) + '  ' + t.slice(0, 150));
  });
}
A.ok(unlisted.length === 0, 'every bare-reason success decision reads the run\'s outcome, or is listed with why it claims no success (' + unlisted.length + ' unlisted):\n    ' + unlisted.slice(0, 40).join('\n    '));
A.ok(unreported.length === 0, 'every line that REPORTS a run\'s reason as how it ended reads the run\'s outcome, carries it, or is listed in REPORTED with why (' + unreported.length + ' unlisted):\n    ' + unreported.slice(0, 40).join('\n    '));
A.ok(unaggregated.length === 0, 'review r7: every failure COUNTER or RATE names the stop apart, or is listed in AGGREGATED with why a stop never reaches it (' + unaggregated.length + ' unlisted):\n    ' + unaggregated.slice(0, 40).join('\n    '));
for (const [rel, rows] of Object.entries(ALLOWED).concat(Object.entries(REPORTED), Object.entries(AGGREGATED))) for (const [needle] of rows) {
  A.ok(used.has(rel + '::' + needle), 'the census list stays true: ' + rel + ' still holds "' + needle.slice(0, 70) + '"');
}
A.ok(errorBeatsIn("    U.bus.on('agent.run.error', p => {\n      if (!p) return;\n      pushTicker(name + ' ▸ RUN FAULT · ' + msg, 'bad', suit);\n    });\n").length === 1
  && errorBeatsIn("    U.bus.on('agent.run.error', p => {\n      flashDesk(p && p.agentId, '#ff4a3d');\n    });\n").length === 1
  && errorBeatsIn("    U.bus.on('agent.run.error', p => {\n      const declined = RunOutcome.ofEnd(null, p).outcome === 'refused';\n      pushTicker(declined ? 'RUN DECLINED' : 'RUN FAULT', declined ? 'warn' : 'bad');\n    });\n").length === 0
  && errorBeatsIn("    U.bus.on('agent.run.error', p => { onRunError(S.feed, p, now()); if (S.active) render(); });\n").length === 0,
  'review 9.3: the error-beat census reads a failure said from the error event alone (a fault word, the failure\'s tone or red), and passes a beat that reads the error\'s code');
const beats = [];
for (const f of files) for (const b of errorBeatsIn(f.text)) beats.push(f.rel + ':' + b.line + '  ' + b.head.slice(0, 120));
A.ok(beats.length === 0, 'review 9.3: no agent.run.error listener says a failure from the error event alone — it reads the error\'s code (RunOutcome.ofEnd(null, error): a refusal is no fault) (' + beats.length + ' unread):\n    ' + beats.join('\n    '));

// =========================== 1b. review r8: THE OUTCOME MAPS, THE OUTCOME FOLDS and THE MISSING OUTCOME (static) ===========================
/* THE OUTCOME MAP (review r8, the family law: each outcome keeps its own word and colour). A word / bucket / colour map keyed on the run-end
   vocabulary (RunOutcome.OUTCOMES and the end reasons: an object literal with three or more of those keys) either covers EVERY outcome
   distinctly — its keys resolve (RunOutcome.ofWord) to all eleven outcomes, and no two outcomes share one value — or it is listed in
   OUTCOME_MAPS with why its fold is legitimate (a sub-map that only some outcomes reach, a protocol's coarser vocabulary, a posture key that is
   no outcome, …). The terminal's crew card, the delegated card, the board chip and the step words each folded distinct outcomes into one
   bucket ("■ stopped" for a failure, "1 stopped" for a spend cap, "✕ asked a question") and no census saw a map. */
/* THE OUTCOME FOLD: a line that tests a run's OUTCOME against one or two kinds and sends every other to ONE literal bucket — `o.ok ? 'ok' :
   (o.outcome === 'stopped' ? 'stopped' : 'failed')` (the routine session: a question, a cut reply and a spend cap all 'failed'), `chipOk = … ?
   null : false` (the board: a cut reply FAILED). It passes when it reads RunOutcome.look (the one look per outcome); every other hit is listed in
   OUTCOME_FOLDS with why its catch-all is legitimate. (An if-chain fold — the CLI's exit codes, the HUD's routine toast — is driven by the r8
   OUTCOME TABLE below.) */
const FOLD_KIND = '(?:succeeded|asked|cut_short|failed|refused|stopped|out_of_budget|step_limit|empty|interrupted|blocked)';
// (review 8.1: the outcome under any name — chipOc, fireOc, errOc, a `kind` or `k` an outcome was read into — not only outcome / oc / runOc / ended)
const FOLD_TEST = new RegExp("(?:[oO]utcome|\\boc|[\\w$]Oc|\\bkind|[\\w$]Kind|\\bk)\\s*[!=]==\\s*'" + FOLD_KIND + "'|\\.test\\([\\w$.]*outcome\\b|\\b(?:oc|runOc|ended|outcome|[\\w$]*Oc|[\\w$]*Outcome)\\.ok\\s*\\?");
const FOLD_TAIL = /\?\s*(?:'[^']*'|"[^"]*"|true|false|null)\s*:\s*(?:'[^']*'|"[^"]*"|true|false|null)\s*\)*\s*(?:[;,}\]]|$)/;
/* THE MISSING OUTCOME (review r8): a reply or row with NO terminal outcome is never a success — `!res.outcome || res.outcome === 'succeeded'`,
   `!runOutcome ||`, `|| 'succeeded'`, `outcome == null ? true`, and a resolver SKIPPED for a missing end (`endP ? RunOutcome.ofEnd(endP) : null`:
   stationIO.chat resolved a stalled or end-less reply as a finished one). A hit is listed in MISSING_OK only as a DOCUMENTED compatibility
   fallback whose outcome is derived through RunOutcome from the facts it has; anything else fails. Review 8.1 widened it to the same rule in
   other words: `x.outcome == null ||` / `=== undefined ||`, `typeof x.outcome !== 'string' ||`, `x.outcome ? x.outcome === 'succeeded' : true`
   (or `: !x.error`), and a skipped resolver whose else branch is a success (`endP ? RunOutcome.ofEnd(endP) : { ok: true }`). */
const MISSING_OUTCOME = new RegExp([
  /!\s*[A-Za-z_$][\w$.]*\.outcome\s*\|\||!\s*runOutcome\s*\|\||(?:\|\||\?\?)\s*(?:'succeeded'|"succeeded")|[oO]utcome\s*==\s*null\s*\?\s*(?:true|'ok'|'done'|'succeeded')/.source,
  /\b([A-Za-z_$][\w$.]*)\s*\?\s*(?:RunOutcome|RO)\.of(?:End|Row)\(\s*\1\b[^)]*\)\s*:\s*(?:null|undefined|''|true|'ok'|'succeeded'|\{\s*(?:ok\s*:\s*true|outcome\s*:\s*'succeeded'))/.source,
  /\b[A-Za-z_$][\w$.]*\.outcome\s*===?\s*(?:null|undefined)\s*\|\||\b(?:runOutcome|outcome)\s*===?\s*(?:null|undefined)\s*\|\|/.source,
  /\btypeof\s+(?:[A-Za-z_$][\w$.]*\.outcome|runOutcome|outcome)\s*(?:!==?\s*'string'|===?\s*'undefined')\s*\|\|/.source,
  /[oO]utcome\s*\)?\s*\?[^:;?]*:\s*(?:true|'ok'|'done'|'succeeded'|!\s*[A-Za-z_$][\w$.]*\.(?:error|err)\b)\s*\)*\s*(?:[;,}\]]|$)/.source,
  // review 9: a thread's VERDICT flag read as a success with no outcome beside it — a 0.14.x save wrote lastRunOk true for every completed
  // stream (a question, a cut reply) with no word; a reader passes when the same line reads the filed word (RunOutcome.ofWord(…lastRunReason))
  /\blastRunOk\s*===\s*true\b(?![^;]*RunOutcome\.ofWord\([^)]*lastRunReason)/.source
].join('|'));
A.ok(files.some(f => f.rel === 'bin/lib/station-model.js') && files.some(f => f.rel === 'bin/lib/station-io.js') && files.some(f => f.rel === 'sidecar/away-briefing.js') && files.some(f => f.rel === 'frontend/app/stationui.js'),
  'review r8 fixture: the outcome-map, fold and missing-outcome census read bin/ as well as sidecar/ (through the source helper) and frontend/app/');
// the widening's own teeth: a fold, a map and a skipped resolver the r8 fixes removed are caught; their replacements are not
{
  const foldHit = l => FOLD_TEST.test(l) && FOLD_TAIL.test(l) && !/RunOutcome\.look\(/.test(l);
  A.ok(foldHit("function settledAs(o) { return o.ok ? 'ok' : (o.outcome === 'stopped' ? 'stopped' : 'failed'); }") && foldHit("const chipOk = !runOutcome || runOutcome === 'succeeded' ? true : (runOutcome === 'asked' || runOutcome === 'stopped') ? null : false;")
    && !foldHit("if (L) L.endCol = oc ? SUMMON_END_COL[RunOutcome.look(oc).tone] : '#d9a95b';") && !foldHit("sfx(r.ok ? 'click' : 'bad');"),
    'review r8: the OUTCOME FOLD census reads a one-kind ternary fold onto a literal bucket, never a RunOutcome.look reader or an HTTP result');
  const maps = outcomeMapsIn("const A = { done: 'ok', cancelled: 'dim', error: 'bad' };\nconst B = " + JSON.stringify(Object.fromEntries(RunOutcome.OUTCOMES.map(o => [o, o.toUpperCase()]))) + ";\nconst C = " + JSON.stringify(Object.fromEntries(RunOutcome.OUTCOMES.map(o => [o, o === 'stopped' || o === 'failed' ? 'X' : o]))) + ';');
  A.ok(maps.length === 3 && maps[0].missing.length === 8 && !maps[1].missing.length && !maps[1].shared.length && maps[2].shared.join() === 'failed=stopped',
    'review r8: the OUTCOME MAP census reads a partial map, a whole distinct one and a whole map that folds two outcomes (got ' + JSON.stringify(maps.map(m => ({ missing: m.missing.length, shared: m.shared }))) + ')');
  A.ok(MISSING_OUTCOME.test("const unfinished = () => { const oc = endP ? RunOutcome.ofEnd(endP, null) : null; return oc && !oc.ok ? oc : null; };") && MISSING_OUTCOME.test("const chipOk = !runOutcome || runOutcome === 'succeeded' ? true : null;")
    && !MISSING_OUTCOME.test("const oc = RunOutcome.ofEnd(endP, errP);"),
    'review r8: the MISSING OUTCOME census reads a resolver skipped for a missing end and a missing outcome taken as success');
  // review 8.1: a map inside a SHALLOW block (a function body whose inner braces nest one level) was swallowed by the consuming MAP_LITERAL —
  // the presence card's endLabel, the project home's worker words; a quote inside a regex literal or a template's ${…} must not derail the walk
  const FOLDING = "{ succeeded: 'ok', asked: 'bad', stopped: 'bad', failed: 'bad', cut_short: 'bad', refused: 'bad', out_of_budget: 'bad', step_limit: 'bad', empty: 'bad', interrupted: 'bad', blocked: 'bad' }";
  const shallow = outcomeMapsIn("function f(oc) {\n  if (x) { y(); }\n  const W = " + FOLDING + ";\n  return W[oc.outcome];\n}\n");
  const tricky = outcomeMapsIn("const re = /'/g, q = `a ${ { b: 1 }.b } \"`;\nfunction g() { if (a) { b(); } const M = { done: 'x', error: 'y', cancelled: 'x' }; return M; }\n");
  const nested = outcomeMapsIn("const T = { a: { b: { c: 1 } }, M: { done: 'x', error: 'y', cancelled: 'z' } };");
  A.ok(shallow.length === 1 && shallow[0].shared.length === 9 && shallow[0].line === 3 && tricky.length === 1 && tricky[0].shared.join() === 'succeeded=stopped' && nested.length === 1,
    'review 8.1: the OUTCOME MAP census reads a map inside a shallow block, past a regex literal and a template, and inside a deep object (got ' + JSON.stringify({ shallow: shallow.map(m => m.shared.length), tricky: tricky.map(m => m.shared), nested: nested.length }) + ')');
  const missWiden = ["const ok = !res.error && (res.outcome == null || res.outcome === 'succeeded');", "const ok = !res.error && (res.outcome === undefined || res.outcome === 'succeeded');",
    "const ok = !res.error && (typeof res.outcome !== 'string' || res.outcome === 'succeeded');", "const ok = x.outcome ? x.outcome === 'succeeded' : true;",
    "const ok = (o && o.outcome) ? o.outcome === 'succeeded' : true;", "const ok = res.outcome ? res.outcome === 'succeeded' : !res.error;", "const oc = endP ? RunOutcome.ofEnd(endP, null) : { ok: true };"];
  A.ok(missWiden.every(l => MISSING_OUTCOME.test(l)) && !MISSING_OUTCOME.test("const oc = RunOutcome.ofEnd(endP, errP);") && !MISSING_OUTCOME.test("const ok = oc.outcome === 'succeeded';"),
    'review 8.1: the MISSING OUTCOME census reads == null / === undefined / typeof guards, an outcome ternary whose else is a success, and a resolver skipped for a success literal (missed: ' + JSON.stringify(missWiden.filter(l => !MISSING_OUTCOME.test(l))) + ')');
  A.ok(foldHit("const chipOk = chipOc === 'succeeded' ? true : chipOc === 'failed' ? false : null;") && foldHit("const w = kind === 'failed' ? 'failed' : 'did not finish';") && foldHit("const tone = fireOc.ok ? 'ok' : 'bad';"),
    'review 8.1: the OUTCOME FOLD census reads an outcome under any name (chipOc, kind, fireOc)');
  A.ok(MISSING_OUTCOME.test("if (!w && k.lastRunOk === true) return { cls: 'done', live: 'done', t: '' };") && MISSING_OUTCOME.test("const k = s.lastRunOk === true ? 'succeeded' : 'unknown';")
    && !MISSING_OUTCOME.test("if (!w && k.lastRunOk === true && RunOutcome.ofWord(k.lastRunReason).outcome === 'succeeded') return done;"),
    'review 9: the MISSING OUTCOME census reads a verdict flag taken as a success with no outcome word beside it, never one read with its filed word');
  A.ok(MISSING_OUTCOME.test("const ok = (r.outcome ?? 'succeeded') === 'succeeded';") && MISSING_OUTCOME.test('const ok = (r.outcome || "succeeded") === "succeeded";')
    && MISSING_OUTCOME.test("const unfinished = () => { const oc = endP ? RunOutcome.ofEnd(endP, null) : null; return oc; };"),
    'review 9: the MISSING OUTCOME census reads a missing outcome defaulted to success through `??` and either quote (and its skipped-resolver shape still holds its backreference)');
  // review 9: an OUTCOME_MAPS row allows its one map by exact head and digest — a fold added inside it, the same body under another head, or a
  // head the needle merely contains is no longer allowed
  const FIN = "const FINISH = {\n  done: ['done', 'Completed'], clarifying: ['ask', 'Asked you a question'], cancelled: ['stopped', 'Stopped'],\n  error: ['fault', 'Needs attention'], budget: ['fault', 'Stopped at the spend cap']\n};\n";
  const m0 = outcomeMapsIn(FIN)[0];
  const T = { 'x.js': [[m0.head.trim(), mapDigest(m0), 'why']] };
  const folded = outcomeMapsIn(FIN.replace("cancelled: ['stopped', 'Stopped']", "cancelled: ['fault', 'Stopped']"))[0];
  const renamed = outcomeMapsIn(FIN.replace('const FINISH = {', 'const FINISH_OLD = {'))[0];
  const needleOnly = { 'x.js': [['const FINISH', mapDigest(m0), 'why']] };
  A.ok(!!mapRowFor(T, 'x.js', m0) && !mapRowFor(T, 'x.js', folded) && !mapRowFor(T, 'x.js', renamed) && !mapRowFor(needleOnly, 'x.js', m0),
    'review 9: an OUTCOME_MAPS row allows its one map by its exact head line and content digest — a new fold inside it, its body under another head and a substring needle are not allowed');
}
for (const [rel, rows] of Object.entries(OUTCOME_TABLES)) for (const [anchor, why] of rows) {
  const f = files.find(x => x.rel === rel);
  const m = f ? outcomeMapsIn(f.text).find(x => x.head.trim() === anchor) : null;
  const entries = m ? topEntries(m.src).filter(e => OUTCOME_VOCAB.has(e.key)) : [];
  const field = (e, k) => { const r = new RegExp('\\b' + k + "\\s*:\\s*'([^']*)'").exec(e.value); return r ? r[1] : ''; };
  const distinct = k => new Set(entries.map(e => field(e, k))).size === entries.length && entries.every(e => field(e, k));
  const offTone = entries.filter(e => field(e, 'tone') !== RunOutcome.look(e.key).tone).map(e => e.key + ':' + field(e, 'tone'));
  A.ok(!!m && !m.missing.length && !m.shared.length && entries.length === RunOutcome.OUTCOMES.length && entries.every(e => RunOutcome.isOutcome(e.key)) && distinct('word') && distinct('cls') && !offTone.length,
    'review 9: ' + rel + ' keeps its outcome table "' + anchor + '" (' + why + ') — every outcome its own word, class and RunOutcome.look tone (got ' + (m ? JSON.stringify({ missing: m.missing, shared: m.shared, keys: entries.map(e => e.key), offTone }) : 'no such table') + ')');
}
const unmapped = [], unfolded = [], unmissing = [], usedR8 = new Set();
for (const f of files) {
  if (f.rel === 'frontend/app/runoutcome.js') continue;   // the resolver itself
  for (const m of outcomeMapsIn(f.text)) {
    if (!m.missing.length && !m.shared.length) continue;   // covers every outcome, each its own value
    const row = mapRowFor(OUTCOME_MAPS, f.rel, m);
    if (row) { usedR8.add('map::' + f.rel + '::' + row[0] + '::' + row[1]); continue; }
    unmapped.push(f.rel + ':' + m.line + '  ' + (m.missing.length ? 'misses ' + m.missing.join(',') : '') + (m.shared.length ? ' folds ' + m.shared.join(',') : '') + '  ' + m.src.replace(/\s+/g, ' ').slice(0, 110)
      + '  [head ' + JSON.stringify(m.head.trim().slice(0, 90)) + ', digest ' + mapDigest(m) + ']');
  }
  f.text.split(/\r?\n/).forEach((line, i) => {
    const t = line.trim();
    if (/^(\/\/|\*|\/\*)/.test(t)) return;
    if (FOLD_TEST.test(line) && FOLD_TAIL.test(line) && !/RunOutcome\.look\(/.test(line)) {
      const row = (OUTCOME_FOLDS[f.rel] || []).find(([needle]) => line.indexOf(needle) >= 0);
      if (row) usedR8.add('fold::' + f.rel + '::' + row[0]); else unfolded.push(f.rel + ':' + (i + 1) + '  ' + t.slice(0, 150));
    }
    if (MISSING_OUTCOME.test(line)) {
      const row = (MISSING_OK[f.rel] || []).find(([needle]) => line.indexOf(needle) >= 0);
      if (row) usedR8.add('miss::' + f.rel + '::' + row[0]); else unmissing.push(f.rel + ':' + (i + 1) + '  ' + t.slice(0, 150));
    }
  });
}
A.ok(unmapped.length === 0, 'review r8: every outcome -> word / bucket / colour map covers each outcome distinctly, or is listed in OUTCOME_MAPS with why its fold is legitimate (' + unmapped.length + ' unlisted):\n    ' + unmapped.slice(0, 40).join('\n    '));
A.ok(unfolded.length === 0, 'review r8: every one-kind outcome fold onto a literal bucket reads RunOutcome.look, or is listed in OUTCOME_FOLDS with why (' + unfolded.length + ' unlisted):\n    ' + unfolded.slice(0, 40).join('\n    '));
A.ok(unmissing.length === 0, 'review r8: no reply or row with NO terminal outcome is taken as a success outside a listed compatibility fallback (MISSING_OK) (' + unmissing.length + ' unlisted):\n    ' + unmissing.slice(0, 40).join('\n    '));
for (const [kind, table] of [['map', OUTCOME_MAPS], ['fold', OUTCOME_FOLDS], ['miss', MISSING_OK]]) for (const [rel, rows] of Object.entries(table)) for (const row of rows) {
  const key = kind === 'map' ? row[0] + '::' + row[1] : row[0];   // (review 9: a map row is its exact head line AND its content's digest)
  A.ok(usedR8.has(kind + '::' + rel + '::' + key), 'the r8 census list stays true: ' + rel + ' still holds the ' + kind + ' "' + row[0].slice(0, 70) + '"' + (kind === 'map' ? ' with the digest ' + row[1] : ''));
}

// ================================================= 2. THE FOLDS ======================================================
// the page loads runoutcome.js before every fold; a node fold sees it as the same global
global.RunOutcome = RunOutcome;
const CUT = { agentId: 'agent', runId: 'r-cut', reason: 'done', finishReason: 'length', outcome: 'cut_short', turns: 1, usd: 0.01 };
const DONE = { agentId: 'agent', runId: 'r-done', reason: 'done', outcome: 'succeeded', turns: 1, usd: 0.01 };
// a 'done' end an error the run raised outranks (an image task's unmet completion), stamped failed by the station's sink
const RAISED = { agentId: 'agent', runId: 'r-raised', reason: 'done', outcome: 'failed', failureCode: 'run_failure', turns: 1, usd: 0.01 };


(async () => {
  const ctx = { A, ROOT, RunOutcome, CUT, DONE, RAISED, sidecarSourceFiles, sidecarTopLevelFunction };
  await runCoreFolds(ctx);
  await runR7Folds(ctx);
  await runR8Folds(ctx);

  A.report('outcome-family.census.test');
})().catch(e => { console.log('FAIL: unexpected throw — ' + (e && e.stack || e)); process.exit(1); });
