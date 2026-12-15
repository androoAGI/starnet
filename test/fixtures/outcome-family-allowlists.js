/* Declarative allowlist tables for test/outcome-family.census.test.js.
   Every entry documents why a matched line or map is not an outcome-family violation (or is a documented fallback). */
'use strict';

/* file -> [[a substring of the line, why it is not a success decision (or why it is deferred)]] */
const ALLOWED = {
  'sidecar/channels/hub.js': [
    ["if (reason === 'done') {", "endNote: the stop note a 'done' end owes (StopReason names a provider cut); the delivery's outcome is decided by the lead's stamped end"]
  ],
  // (channel-delivery-ledger: a held reply is no longer replayed by the hub; the ledger's v1 migration takes it, below)
  'sidecar/channels/delivery-ledger.js': [
    ["reason: it.held.reason || 'done'", "the v1 migration of a HELD reply (inbox.json: a run that FINISHED and whose send the full outbox refused) keeps the delivery reason it was held with; a legacy receipt has none (delivery words, no success decision)"]
  ],
  'sidecar/channels/hub-delivery.js': [["if (EPHEMERAL[reason])", "not a run's end reason (the kind of hub message that is sent now and never queued: a command reply or a keyboard prompt)"]],
  'sidecar/billing.js': [["reason: str(o.reason || 'done')", "the managed spend ledger's receipt: read for dollars, never for success"]],
  'sidecar/browser-handoff-routes.js': [["[view.reason]", "not a run's end reason (a browser step-in's why: login / 2fa / captcha)"]],
  'sidecar/insights.js': [["byReason[reason] = (byReason[reason] || 0) + 1;", "reason is RunOutcome.reasonOf on the line above ('done' only for a SUCCEEDED run)"]],
  'sidecar/loop.js': [["return end(finalControl.reason || 'done');", "the loop PRODUCES its own 'it ended' word; the station stamps the outcome on that end (RunOutcome.sink)"]],
  'sidecar/agy/runner.js': [["reason = STOP_REASON[String(res && res.stopReason)] || 'done';", "the Antigravity runner PRODUCES its run's 'it ended' word from agy's own stopReason (end_turn), like the loop's end; a cut (max_tokens) maps to max_iters and the station stamps the outcome on that end (RunOutcome.sink)"]],
  'sidecar/mcp/transport.gmail-imap.js': [["AUTH_HELP[reason]", "not a run's end reason (an IMAP auth failure's kind)"]],
  'sidecar/outcomes.js': [
    ["k.failReasons[reason] = (k.failReasons[reason] || 0) + 1;", "the track record's fail tally, keyed on the reason the RunOutcome.ofRow check below re-decided"],
    ["let ok = SUCCESS[reason] === 1;", "the track record's first cut: a 'done' is re-decided by RunOutcome.ofRow a few lines below (asked / stopped skip, cut_short fails)"],
    ["if (!ok && FAILURE[reason] !== 1) continue;", "the track record's no-attempt skip (cancelled / clarifying / unknown)"]
  ],
  'sidecar/providers/errorClass.js': [["REASONS[reason] || REASONS.unknown", "not a run's end reason (the provider classifier's own reason)"]],
  'sidecar/recovery-policy.js': [["PRESTREAM_CONTINUABLE[cls.reason]", "not a run's end reason (the provider classifier's reason)"]],
  'sidecar/voice-chat-route.js': [["REASON_TEXT[reason]", "not a run's end reason (why the voice model was not used)"]],
  'sidecar/connector-continuation.js': [["row.reason !== 'done'", "a precondition to CONTINUE a connector task whose loop ended — a cut source is exactly what continue is for; no success claim"]],
  'sidecar/image-task.js': [["result.reason !== 'done' || input.clarifying", "it MAKES the failure: an image task whose loop ended 'done' without an image becomes an error"]],
  'sidecar/index.js': [
    ["if (reason === 'done') chanEmit('workitem.delivered'", "settleCronWorkitem's reason argument, 'done' only for a SUCCEEDED run (review 4.1 — the two event-driven callers fell back to the bare 'done'): cronEmitNotify passes RunOutcome.reasonOf (a cut reply 'cut_short'); a scheduled fire's crate is settled by the fire (cron-driver finishFire -> settleWorkitem: its outcome, its line included); Run Now passes fireOutcome's outcome; the backstops RunOutcome.resolve. FOLD below: cronEmitNotify, sliced"],
    ["AUTONOMY_SKIP_BINDING[p.reason]", "not a run's end reason (a cron.skipped event's skip reason)"],
    ["payload.runId === runId && payload.reason === 'done') {", "runOnceCore's BUFFER, no success claim: it holds the lead's own 'done' end (cut short or not — its finishReason rides the clone; a forwarded child's end never matches runId) until the image / Task Brief / postcondition assessment, and the re-emit settles its reason from the lead's facts (an image miss 'error', a question 'clarifying') before the outcome sink stamps it (the unpark; test/outcome-unpark.test.js drives the buffered end)"],
    ["if (imageTask && result && result.reason === 'done') {", "runOnceCore: it MAKES the image task's failure (image-task.js enforceCompletion); the late error names image_not_produced and outranks the apparent done (leadLateError, since the unpark)"],
    ["if (c && c.state === 'finished') return c.reason === 'done' ? 'completed'", "the continuation's reason is settled from its OUTCOME at the source (handleRun: a cut continuation is 'cut_short')"],
    ["(next.status === 'continued' && continuedReason === 'done') ? ''", "the same continuation reason, settled from its outcome at the source"],
    // review r7 REPLY_GATE: a route's own result, no chat reply
    ["if (!result || result.error) return json(400, { ok: false, error: (result && result.error) || 'rating failed' });", "no run's reply (the ratings route's own result: the rating store refused it)"],
    // review 7.1 CHAT_RECEIVER: the night shift's critique over nightshiftChat
    ["const crit = (qRes && !qRes.error) ? Autopilot.parseCritique(qRes.text", "the night shift's critique: nightshiftChat resolves a reply whose run did not SUCCEED as { error, outcome } (never parsed), and the line above stands the beat down for it (review 7.1: it shipped the draft as if reviewed); only a review whose run RAISED an error ships the finished draft unreviewed, as before (FOLD below)"]
  ],
  'sidecar/away-briefing.js': [["(dd ? (str(dd.reason) !== 'done' || (!str(dd.repairRunId) && failed(r))) : failed(r))", "the delivery's reason names a worker's non-success outcome (orchestration.js), and failed() is RunOutcome.ofRow; a worker stopped ('cancelled', halted on the line above) is said apart, never bad (review r7)"]],
  'sidecar/openai-compat.js': [
    ["if (contract.schema && acc.reason === 'done') {", "schema validation of a loop that ended; the response status is RunOutcome's (statusOf)"],
    ["if (repair.reason === 'done' && repaired.ok)", "the schema repair's own loop ended and validated"]
  ],
  'sidecar/skill-evaluation-runner.js': [["(result.reason === 'done' && streamAttempts.length === 0)", "accounting completeness, not success"]],
  'sidecar/skillevaluation.js': [["observation.reason !== 'done'", "the runner observes a provider-cut run as its outcome ('cut_short'), so 'done' here is a succeeded run"]],
  'sidecar/tools/builtin/orchestration.js': [
    ["if (row.reason === 'done' && !oc.ok)", "markWorkerOutcome: names a 'done' row's non-success outcome"],
    ["(row.reason === 'done' && row.outcome && row.outcome !== 'succeeded') ? row.outcome", "the delivery's reason names that outcome"],
    ["(r.reason === 'done' || r.reason === 'timeout')", "WHICH earlier workers' text a sequential dispatch hands on: a 'done' row that did not succeed (the provider cut it) left partial text, usable context as a timeout's is. The success claim is the block's label, which reads the row's outcome since review 5.2 (UNFINISHED — RunOutcome.line(ofRow); FOLD below): before, a cut worker went out unmarked under \"their finished output is your input\""]
  ],
  // (review 5.3: autosessions.js outcomeOfRun's `run.reason === 'done' ? 'failed' : null` was listed here as "a 'done' row that did not
  // succeed failed" — and that bare word left every other unsuccessful row (budget, step limit, refused, empty) with no verdict while it is
  // the older fire's fallback. It reads RunOutcome.ofRow now: ok only for a succeeded row, a stop no verdict, the rest failed; FOLD below.)
  'frontend/app/autosessions.js': [["return run.reason === 'done' ? 'ok' : null;", "outcomeOfRun's no-resolver fallback only (a node harness): the page loads runoutcome.js before autosessions.js (frontend/index.html), so on the page every row is settled by RunOutcome.ofRow on the line above"]],
  'frontend/app/delegated.js': [["if (reason === 'done') return { cls: 'done'", "fed by outcome-aware sources: the subagent's status, the delivery's reason (orchestration.js deliveryReasonOf on the LIVE station.deliver since review 4.1 — a cut worker's thread once arrived 'done' — and RunOutcome.reasonOf on the /api/runs reconcile), the board's noteRunEnd"]],
  'frontend/app/stationcommands.js': [
    ["indexOf(String(reason || 'done')) < 0) continue;", "the recovery policy for a delivery with no recorded reason (recover its text); noteOutcome never marks a missing reason ok"]
  ],
  'frontend/app/floorstats.js': [["else if (SLAG_REASONS[p.reason] || oc === 'failed')", "beside oc, the RunOutcome.ofEnd outcome computed on the line above: slag is a failed outcome or a slag reason"]],
  // (review 9.2: this row said x.reason is RunOutcome.reasonOf — but reasonOf kept any reason but 'done' as it was, so an end-only refusal reached the
  // deck as 'error', its FAULT; reasonOf reads the end's outcome now, FOLD r9.6)
  'frontend/app/hudmode.js': [["const w = END_WORDS[x.reason]", "x.reason is the recent row's RunOutcome.reasonOf (onRunEnd: the end's outcome decides it, an end-only refusal 'refusal' since review 9.2) or a run.error's own 'error' until the run's end supersedes it (onRunError)"]],
  'frontend/app/linewatch.js': [
    ["const endFailed = (x, reason) => {", "the lamp's FAILED test: a slag reason or a failed OUTCOME (ro.ofEnd), matching line-stats FAILED_OUTCOMES"],
    ["const endedFailed = !!ended && (row ? endFailed(row, ended)", "ended is endReason (RunOutcome.reasonOf) and endFailed reads the outcome"],
    ["state = endedFailed ? (unfinished ? 'unfinished' : 'failed') : ended === 'done' ? 'done' : 'ended';", "ended is RunOutcome.reasonOf: DONE only for a SUCCEEDED run (FOLD below); a dead run that did not fail is UNFINISHED by its outcome (deadOutcome, review 9.3, FOLD r9.11)"]
  ],
  'frontend/app/friendlyerror.js': [["REASON_TO_KIND[verdict.reason]", "not a run's end reason (the provider classifier's verdict)"]],
  'frontend/app/maintqueststore.js': [
    ["const c = t[reason];", "not a run's end reason (a maintenance jam's reason)"],
    ["JAM_REASON_WORD[jam.reason]", "not a run's end reason (a maintenance jam's reason)"],
    ["return !!(now[reason] && now[reason].count >= min);", "not a run's end reason (a maintenance jam's reason)"]
  ],
  'frontend/app/needsyou.js': [["STEPIN_WHY[h.reason]", "not a run's end reason (a browser step-in's why)"]],
  'frontend/app/stepin.js': [
    ["other: 'help with a page' }[p.reason]", "not a run's end reason (a browser step-in's why)"],
    ["(REASON[h.reason] || 'NEEDS YOU')", "not a run's end reason (a browser step-in's why)"]
  ],
  'frontend/app/xp.js': [
    ["if (RELIABILITY_ATTRIBUTED[p.reason]) {", "XP's S2 reliability BUCKET (who owns the run's ending), not its success: runsWon reads RunOutcome.ofEnd on the next line"],
    ["else if (RELIABILITY_EXCLUDED[p.reason] === 'faulted')", "the same reliability bucket (an error / empty run is excluded, never won)"],
    ["else if (RELIABILITY_EXCLUDED[p.reason] === 'neutral')", "the same reliability bucket (a stop / question is neutral, never won)"]
  ],
  // (frontend/app/deskscreen.js: its idle view read the history row's bare reason — listed here as rec.reason, which it never was. Review
  // 4.2: it reads lastRunRead's RunOutcome.reasonOf now, and the FOLD below drives it with a cut row.)
  // (review 9: chat.js's presence card `isStop = needsVerify || … opts.endReason !== 'done' || …` and the background notice's `(!endReason ||
  // endReason === 'done' || endReason === 'clarifying')` were listed here as "the outcome's own facts" / "words only" — the first put the
  // stop's class and the VERIFICATION / CUT SHORT words ahead of the run's outcome, the second took a reply with no end for a finished one.
  // presenceLook and the chain read the run's outcome (chipOc) now — FOLD r9.1)
  'frontend/app/chat.js': [
    ["if (!taskQuestion && (!endReason || endReason === 'done') && !cutShort && !postconditionUnmet", "COMMS' completed branch (reached only with no in-band error): cutShort + postconditionUnmet beside it are RunOutcome's facts"],
    ["if (endReason && endReason !== 'done' && endReason !== 'clarifying' && !taskQuestion) {", "COMMS' stop line for a non-'done' reason: its words read the end word (endWord, FOLD r9.4) and its mark and class the outcome's (endLogLine: RunOutcome.look, review 9.3, FOLD r9.14)"],
    ["if (!taskQuestion && (!endReason || endReason === 'done')) offerConnectorDoor", "the connector door offer after a reply (no success claim)"],
    ["if (wiPlaced && !taskQuestion && (!endReason || endReason === 'done') && !cutShort && !postconditionUnmet)", "the workitem delivery in COMMS' completed branch, with cutShort + postconditionUnmet beside it"],
    ["!VOICE_ROUTE_REASONS[vr.reason]", "not a run's end reason (why the voice route was not used)"],
    ["' not used — ' + VOICE_ROUTE_REASONS[vr.reason]", "not a run's end reason (why the voice route was not used)"]
  ],
  'bin/lib/cli-core.js': [["if (reason === 'done') return EXIT.OK;", "exitCodeForReason's legacy fallback when the caller passes no outcome (bin/starnet.js passes it)"]],
  // (review r8: the /goal step's pause read "the step stopped (<raw reason>)" off `if (reason && reason !== 'done')`; it words the step's outcome now —
  // goalStallOf, FOLD r8.6)
  'bin/lib/dashboard.js': [["raw = res && !res.error ? String(res.text || '') : '';", "the /goal judge over stationIO.chat, which resolves every reply whose run did not SUCCEED as { error, text, outcome } — an unfinished end (review r7) and, since review r8, a reply with NO end at all: a stall after some text, a stream that ended or closed before agent.run.end (no_terminal_outcome; FOLD r8.1). So !res.error is a succeeded verdict"]],
  // (review r8: bin/lib/floor.js's two \`why === 'done'\` lines folded every unsuccessful end into a red 'failed' flight, off the agent's LAST end; the
  // floor flies each ended run back by its own end through station-model endLook now — FOLD r8.4. bin/lib/station-io.js's reason-only end line
  // worded an unfinished reply with no text as "the run ended: <reason>", with no outcome; finish() words every one by RunOutcome — FOLD r8.1)
  // review r7 REPLY_GATE rows: a reply whose gate cannot read the outcome on its line because the outcome was settled where the reply was made
  'bin/lib/awaken.js': [
    // review r8: these claims were FALSE for a reply with no terminal outcome (review 7.3: a stall after one token resolved { text }); they hold now
    ["if (!res || res.error || !res.text) return null;", "stationIO.chat resolves every reply whose run did not SUCCEED as { error, text, outcome } (bin/lib/station-io.js): an unfinished end (review r7), and since review r8 a reply with no end at all — a stall past the time limit after some text, a stream that ended or closed before agent.run.end (no_terminal_outcome; FOLD r8.1). So !res.error is a succeeded reply"],
    ["if (res && !res.error && res.text) { try { ctx.birthLines = M.WakeMind.parseBirthScript(res.text); } catch (_) {} }", "the same stationIO.chat: an unfinished birth script — cut, limited, or cut off at the 90 s limit with no end (review r8) — is an error, never parsed"],
    // review 7.1 CHAT_RECEIVER
    ["if (wire && !wire.error && String(wire.text || '').trim()) return { provider: id, model };", "the wire test over the same stationIO.chat: a reply whose run did not succeed is { error, outcome } — a cut or stopped \"OK\", and since review r8 one streamed \"O\" that stalled past 30 s or a stream that closed with no end — so it never passes the wire (FOLD r8.1); the screen words a stop or a spending limit as itself (wireTestLine, FOLD r8.2)"]
  ],
  // (review r8: bin/lib/station-model.js's endRun log and statusOf compared the reason with 'done' and folded every other end into one red
  // "■ stopped"; both read the run's outcome through endLook now — FOLD r8.3)
};

/* review 4.3, the REPORT family: file -> [[a substring of the line, why handing that reason on reports no run's outcome (or why it is
   parked)]]. The lines review 4.3 fixed are gone from here: the MCP bridge's projection, station.test_line's steps, station.layout's
   last run, line-stats' docks, the diagnostics bundle's last run, a background worker's settled reason and the `starnet run` receipt
   all read RunOutcome now (FOLDS below). */
const NR = what => "not a run's end reason (" + what + ')';
const REPORTED = {
  'sidecar/acp/serve.js': [["(rt.readiness && rt.readiness.reason ?", NR("provider readiness, not a completed run")]],
  'sidecar/provider-readiness.js': [["reason: input.reason ||", NR("credential verification/readiness evidence")]],
  'frontend/app/keycta.js': [
    ["return { kind: 'reconnect', provider: p, reason: readiness.reason", NR("provider readiness prompt")],
    ["return { kind: 'notready', provider: p, reason: readiness.reason", NR("provider readiness prompt")],
    ["spokenLine = Chat.localLine(who + label + ': ' + gap.reason", NR("provider readiness prompt with cache disclosure")],
    ["return gap.provider.toUpperCase() + ': ' + gap.reason", NR("provider readiness prompt with cache disclosure")]
  ],
  'sidecar/browser-handoff.js': [["state: rec.state, reason: rec.reason, note: rec.note", NR("a browser step-in's why: login / 2fa / captcha")]],
  'sidecar/channels/hub.js': [
    ["could not be transcribed (' + ((tr && tr.reason)", NR('why a voice message could not be transcribed')],
    ["(q.reason ? ' — ' + q.reason : '')", NR("a Task Brief question's suggested-answer reason")]
  ],
  /* (channel-delivery-ledger: the OUTBOX and the held reply's receipt that store.js and hub.js kept are one delivery ledger,
     channels/delivery-ledger.js; what they listed here moved with them) */
  'sidecar/channels/delivery-ledger.js': [
    ["reason: str(d.reason, 60), runId: str(d.runId, 200)", "a delivery record read back from channels/delivery.json: the delivery reason its reply goes out with (the end note's word, or the send's own: 'command', 'note', 'routine'), never a success decision (the crate settled before the send)"],
    ["reason: str(t.reason, 60), error: str(t.error, 240)", "a tombstone: the delivery reason of a reply the platform refused for good (said once), never a success decision"],
    ["kind: str(x.kind || 'reply', 40), reason: str(x.reason, 60)", "a new delivery record: the delivery reason its reply goes out with, as above"],
    ["reason: it.reason, runId: it.runId, agentId: it.agentId, text: it.text, delayed: true", "the v1 migration of an OUTBOX item: the delivery reason its reply goes out with, as store.js kept it"]
  ],
  'sidecar/channels/outbound.js': [["kind: o.kind || 'notice', reason: String(o.reason || '')", NR("a send's path: 'routine', 'tool', 'notify', 'nudge', 'loop', 'note', 'offline'")]],
  // (sidecar/cron-driver.js: the routine record's reason was listed here as "the raw end word, its outcome code on the next line" — but
  // routine.list handed that word to the lead without the code, and cron.result carried the same bare 'done' to the HUD and the routine's
  // session. Review 5.1: finishFire settles ONE fireReason from the fire's outcome for both; the FOLD below drives a cut, raised and held fire.)
  'sidecar/cron-store.js': [["reason: String(info.reason || 'routine configuration is incomplete')", NR("a routine's configuration issue")]],
  'sidecar/dispatch-delivery.js': [["reason: String(value.reason || 'error'), repairRunId", "the dispatch delivery's reason: orchestration.js deliveryReasonOf (a worker's non-success outcome, never a bare 'done')"]],
  'sidecar/execution-router.js': [
    ["' but ' + res.reason + '. '", NR('why the sandbox profile is unavailable')],
    ["requested: res.requested, reason: res.reason", NR('why the sandbox profile is unavailable')]
  ],
  'sidecar/authorize.js': [["reason: capRes.reason", NR('capability gate refusal')], ["reason: layers.standingWork.reason", NR('standing-work gate refusal')], ["reason: (authRes && authRes.reason)", NR('run authority refusal')], ["reason: layers.pathFloor.reason", NR('path hardline floor refusal')], ["reason: (consentRes && consentRes.reason)", NR('consent denial')]],
  'sidecar/failreview.js': [["(r.reason ? (' (' + String(r.reason)", NR("a recovery attempt's classifier reason")]],
  'sidecar/group-sessions.js': [["sample: text(fields.sample, 2400), reason: text(fields.reason, 600),", NR("a participant's Task Brief question's suggested-answer reason")]],
  'sidecar/checkpoint-store.js': [
    ["restore point skipped: the folder could not be checked for links", NR("a restore point skipped because its folder could not be scanned for links")],
    ["reason: 'link_check_failed', detail:", NR("a rewind refused because the destination could not be scanned for links; a restore result")]
  ],
  'sidecar/routes/workshop-deliverables.js': [["'The library changed after preview. Preview cleanup again.', reason: out.reason", NR("the library cleanup's refusal")]],
  'sidecar/index.js': [
    ["if (!r.ok) return respondFail(res, r.reason === 'gone' ? 404 : 409", NR("a desk confirmation refused (deskproof.js approve: gone / words-differ / forbidden), not a run's end (GHSA-2hpj #1)")],
    ["out.reason === 'link_in_path'", NR("a rewind refused for a link on its destination: the restore endpoint's answer")],
    ["out.reason === 'uncaptured_in_path'", NR("a rewind refused for a file no restore point holds: the restore endpoint's answer")],
    ["credits link self-heal declined: ' + r.reason", NR("the credits link's self-heal refusal")],
    ["'[subagents] worker ' + w.id", NR("a worker stall's receipt ('stalled: …')")],
    ["reason: e.reason || (e.kind === 'outcome' ? (e.delivered ? 'delivered' : 'stood-down')", NR("a night-shift autonomy event's skip / defer reason; its outcome rows say delivered or stood-down")],
    ["streamId: r.streamId, reason: r.reason, internal: !!r.internal", "nightshiftRecentRuns: the context pack and the readiness count read titles and streams only, never the reason (no outcome is claimed)"],
    ["canInterrupt: !!w.canInterrupt, reason: w.reason || '',", "/api/overseer workers: the worker record's reason, outcome-aware since review 4.3 (orchestration.js workerReason: the background starts; team.resume since review 5.1; FOLD below), beside its outcome-aware status"],
    ["reason: r.reason, usd: r.usd || 0, spendUnknown: !!r.spendUnknown", "the routine history route: each row carries its outcome / failureCode three lines below (the RUN HISTORY line reads RunOutcome.ofRow)"],
    ["reason: pd.reason || 'held by the skill guard'", NR("the skill guard's hold")],
    ["'- ' + w.name + ' -- ' + w.reason", NR("the skill guard's hold")],
    ["held: false, fired: false, reason: r.reason, feedbackMemory", NR('a verdict review\'s refusal ("nothing held for this run")')],
    ["reason: String(r.continuation.reason || '')", "the continuation's reason, settled from its OUTCOME at the source (handleRun: a cut continuation is 'cut_short')"],
    ["' reason=' + status.reason + ' saved='", NR("the learning status's own reason (owner_preference_saved …)")],
    ["reason: String(body.reason || 'user')", NR('why a memory was forgotten')],
    // the saved floor is the routing authority (routing/saved-authority.js): POST /api/routing answers whether the floor a page holds is the saved one
    ["unroutable: true, identity: r.identity, revision: r.revision, reason: r.reason", NR('why the saved floor routes nothing (the compiler refused it)')],
    ["pending: true, reason: r.reason", NR('why the floor a page posted is not the saved floor (yet)')],
    // (red at 4152883a1 + S2 before this lane touched it: the routine store's read-only publication note came in with the routine-history merge)
    ["readOnly: true, reason: cronDegraded.reason", NR('why the routine store publishes read-only, from its own degraded record')],
    // context-budget-and-fold (summary-ledger.js, summary-cover.js): the log tag a kept summary's refusal rides on. Each names the
    // LEDGER's own answer (why a stored summary was not served, not claimed or not written); none says how a run ended.
    ["failNote('summary.not-served.' + verdict.reason", NR("why the summary ledger would not serve a kept summary to this run: its validity check (model, window, voice, forgotten, digest …)")],
    ["failNote('summary.not-served.' + sub.reason", NR("why a valid kept summary could not stand in for this run's window messages: the substitution's placement check")],
    ["failNote('summary.no-claim.' + claim.reason", NR("why a fold's summary was not kept: the rows it stands for could not be proven")],
    ["failNote('summary.put.' + wrote.reason", NR("why the ledger refused to write a kept summary (tombstoned / too-large / invalid)")],
    // turn identity commit 14 (the dossier push): the answer to a pushed beliefs block says whether it was KEPT and, when not, why - the push named a run the delete reached
    ["reason: verdict.reason, forgotten: verdict.forgotten", NR("why the dossier store did not keep a pushed block: a run its beliefs were learned from was forgotten")],
    // the run-wire-resolver lane (this lane's base since the rebase): a wire resolution's reason is why a pair was chosen or passed over
    ["now: { provider: r.provider, model: r.model }, reason: r.reason", NR("why pairCronJobWires re-paired a routine's stored pair on load (its wireMigration note)")],
    ["') stored half a pair ') + JSON.stringify(note.was)", NR("the same re-pairing note, logged once")],
    ["(RunWire.SOURCE_LABELS[x.source] || x.source) + ': ' + x.reason", NR("why the Live Doctor's run-wire resolution passed a provider over")],
    ["ignored: (doctorWire.ignored || []).map(x => ({ source: x.source, provider: x.provider, reason: x.reason }))", NR("the same passed-over providers, in the Live Doctor report's wire block")],
    ["readOnly: true, reason: cronDegraded.reason", NR("why the routine store is held read-only: its saved publication metadata could not be confirmed (the degraded block of GET /api/cron), never a run's end")],
    // review 5.3 (the guarded shape `(x && x.reason) || …`, which WRAP / REPORT_LABEL did not see before):
    ["did not land (' + ((chained && chained.reason) || '?')", NR("an implement build's chain result ('built' / 'no-manifest' / 'run-failed' …: runImplementBuild), said in the shift's log")],
    ["autoBuildFailed: (chained && chained.reason) || 'unknown'", NR("the same implement build's chain result")],
    // (the step test's runDock sink, `st.err = st.err || ('no ' + …`, listed here for a capdenied's reason, moved into the ONE hop
    // executor with every other hop sink: sidecar/routing/line-runner.js, line-job-runner)
    // (review 5.3 listed the on_session_end hook's `reason: (result && result.reason) || 'unknown'` here, PARKED; since the unpark it hands
    // hooks the lead's outcome-aware reason beside outcome / failure_code — test/outcome-unpark.test.js)
    ["credits.finishRun({ runId, agentId, usd: finalUsd", "runOnceCore: the managed spend ledger's receipt (billing.js finishRun) — read for dollars, never for success"],
    ["runStore.record({ runId, parentRunId: o.parentRunId || ''", "runOnceCore: the run-history row's raw end word; the row's outcome is stamped beside it (runstore outcomeOf, fed by the run's RunOutcome.sink), and every reader asks RunOutcome.ofRow"],
    ["reason: (result && result.reason) || 'error', turns: finalTurns, tokens: finalTokens", "runOnceCore: the crash-recovery journal's finish record (run-journal.js finishAndRetire): it proves the run reached its end for retirement; nothing reads its reason as how the run ended"]
    // (review 6.1 listed the skill review's prompt input and runOnceCore's learning-eligibility input here, PARKED; since the unpark both
    // carry the lead's outcome beside its outcome-aware reason, as do learningevidence.js and verdictreview.js — test/outcome-unpark.test.js)
  ],
  'sidecar/loop.js': [["'blocked by your hook' + (pre.by", NR("a hook's block")],
    ["const refusalOf = r => (r && r.isError && typeof r.reason === 'string'", NR("a host tool refusal's reason, on the tool result")]],
  'frontend/app/backup.js': [["lines.push('  ' + String(g.path) + ': ' + String(g.reason));", NR("why a backup left a file out")]],
  'sidecar/loopjob-driver.js': [["String(extra.reason || '')", NR("a loop job's skip reason (its dedupe key)")]],
  'sidecar/lsp-manager.js': [
    ["server: descriptor.id, reason: got.reason", NR('why an LSP server is unavailable')],
    ["x.server ? x.server + ': ' + x.reason : x.reason", NR('why an LSP server is unavailable')]
  ],
  'sidecar/media-service.js': [
    ["lastReason = engine + ': ' + result.reason;", NR("a transcription provider's failure")]
  ],
  'sidecar/observer.js': [["reason: str(p.reason), turns: num(p.turns)", "the observer view of agent.run.end: it carries the stamped outcome / failureCode a few lines below (review 4.2); `starnet watch` reads RunOutcome.reasonOf off it"]],
  'sidecar/openai-compat.js': [["(s.reason ? { reason: s.reason } : null)", "an end built for RunOutcome.ofEnd on the next line (statusOf)"]],
  'sidecar/outcomes.js': [["' (top failure: ' + p.topFail.reason", "the track record's top failure: its tally is keyed on the outcome RunOutcome.ofRow re-decided (a cut 'done' counts as cut_short)"]],
  'sidecar/process-identity.js': [["return { verdict: 'unknown', reason: String(p.reason || 'unknown') };", NR("why a process's identity could not be read")]],
  'sidecar/remote/relay-client.js': [["(ev.reason ? ' ' + ev.reason : '')", NR("a websocket close's reason")]],
  'sidecar/remote/voice.js': [["'the station could not speak that (' + first.reason", NR('why speech synthesis failed')]],
  // (line-hold S2) a verdict gate's HOLD reason — blocked | missing_verdict | spent: why the walk stopped AT A GATE for a person, said by
  // line-fire.js lineStop('blocked') and routing/verdict.js heldWhy. The stop's code stays 'blocked' (a LINE_STOPS member, the run outcome's name
  // only by coincidence); no run ended here — the reviewer's reply was read, and nothing after it was bought
  'sidecar/routing/chain.js': [["lineStop('blocked', { loop: step.loop, reason: d.reason })", NR("a gate HOLD's reason (blocked | missing_verdict | spent): why the walk stopped at a gate for a person, never a run's end")]],
  'sidecar/routing/steptest.js': [["lineStop('blocked', { loop: step.loop, reason: d.reason })", NR("the same gate HOLD's reason, said in the step-through session's stop")]],
  'sidecar/routing/linejobs.js': [["reason: str(r.reason, 40) || 'error', usd: num(r.usd)", "a line job's step record: it keeps the row's outcome and (since review 4.3) failureCode on the lines below — the WORKFLOWS window reads RunOutcome.ofRow (FOLD below)"],
    ["s.hold = { reason: h.reason, why: h.why", NR("(line-hold S3) the WORKFLOWS row's view of a saved hold: why the walk stopped at a gate for a person (blocked | missing_verdict | spent), never a run's end")]],
  // (line-hold S3) the SAVED hold carries the same gate-hold reason as the stop (line-continuation.js holdRecord): the continuation the walk is parked
  // in, and the two handles the runner keeps of it (job.held, line.held) — a job waiting for a person, no run ended there
  'sidecar/routing/line-hold.js': [["hold: { gateId: String(hold.gateId), reason: hold.reason,", NR("a saved hold's reason (blocked | missing_verdict | spent): why the walk stopped at a gate for a person, never a run's end")]],
  'sidecar/routing/line-runner.js': [["reason: line.hold.reason, gateId: line.hold.gateId, pass: line.hold.pass", NR("a parked job's gate-hold reason (blocked | missing_verdict | spent), as the walk said it; never a run's end")]],
  'sidecar/run-execution-state.js': [["reason: String(row.reason || '').slice(0, 80), attempt:", NR("a recovery attempt's classifier reason")]],
  'sidecar/run-journal.js': [["reason: String(payload.reason || 'unknown'),", "the continuation_finish record: the host hands it the continuation's reason, settled from its outcome at the source (handleRun)"]],
  'sidecar/runstore.js': [
    ["reason: str(v.reason).trim().slice(0, 80) || 'error', repairRunId", "the dispatch delivery's reason (orchestration.js deliveryReasonOf: a worker's non-success outcome)"],
    ["action: str(x.action).slice(0, 40), reason: str(x.reason).slice(0, 80)", NR("a recovery attempt's classifier reason")]
  ],
  'sidecar/skills/market-format.js': [["reason: str(r.reason).replace(/\\s+/g, ' ')", NR('why a skill was pulled from the market')]],
  'sidecar/skills/market.js': [["rec.pulled = { reason: hit.reason", NR('why a skill was pulled from the market')]],
  'sidecar/skills/runtime.js': [["return { visible: d.visible !== false, reason: str(d.reason) };", NR("the skill guard's hold")]],
  'sidecar/slash-actions.js': [["'No away shift ran — ' + shiftReason(r.reason)", NR('why an away shift did not run')]],
  'sidecar/station-recovery.js': [["agg = { path: groupPath(key), reason: r.reason", NR('why station recovery skipped a file')]],
  'sidecar/subagents.js': [["reason: (result && result.reason) || (status === 'refused' ? 'refused'", "the worker's settled record: its runner hands it the outcome-aware reason (orchestration.js workerReason, RunOutcome.reasonOf since review 4.3; team.resume since 5.1), beside the status RunOutcome resolved on the line above"],
    ["result: r.result || '', reason: r.reason || '', usd: r.usd || 0,", "the worker record's view: its reason is outcome-aware since review 4.3 (orchestration.js workerReason; a team.resume generation since review 5.1), beside the outcome-aware status on the line above"]],
  'sidecar/taskbrief-tools.js': [["recommended: q.recommended || '', reason: q.reason || ''", NR("a Task Brief question's suggested-answer reason")]],
  'sidecar/terminal-sessions.js': [
    ["droppedChars: r.droppedChars || 0, reason: r.reason || '', outputPath", NR('why a terminal session ended')],
    ["droppedChars: r.droppedChars || 0, reason: r.reason || '', metadataPersisted", NR('why a terminal session ended')]
  ],
  'sidecar/tools/builtin/connectors.js': [["'- ' + x.id + ' — ' + x.reason", NR('why a connector is suggested')]],
  'sidecar/tools/builtin/orchestration.js': [
    ["text: userTextOf(row), reason: row.reason ? why : ''", "deliverToSession: why is deliveryReasonOf (a worker's non-success outcome, never a bare 'done')"],
    ["...(delivery ? { reason: delivery.reason, dispatchDelivery: delivery } : {})", "the delivery's reason is deliveryReasonOf's (outcome-aware)"],
    ["reason: effective.reason || 'error',", "the worker row's raw end word: markWorkerOutcome stamps a non-success outcome on the row (row.outcome) a few lines below, and workerOk / deliveryReasonOf / workerReason read it"],
    ["settle(r); return { status: 'error', reason: r.reason, result: r.result, usd: 0 };", "a worker whose run threw or the host stopped: status 'error' with the stop's own reason (hostStopRow), never 'done'"],
    ["settle(r); return { status: 'error', reason: r.reason, result: r.result, usd: r.usd, taintedBy", "the same host-stopped worker"],
    ["settle(r); return { status: 'error', reason: r.reason, result: r.result, usd: 0, failureCode", "a clone the run host refused before it ran (#177): status 'error' with refusedRow's reason ('refused', or 'cancelled' for a run stopped while queued) and the host's own code, never 'done'"],
    ["out.dispatchDelivery = { state: row.dispatchDelivery.state, reason: row.dispatchDelivery.reason", "the dispatch delivery's reason (deliveryReasonOf, outcome-aware); the row's outcome is picked beside it"]
  ],
  'sidecar/tools/builtin/browser.js': [
    ["'Could not select: ' + ((r && r.reason)", NR('why a browser select failed')],
    ["'Could not inspect: ' + ((r && r.reason)", NR('why a browser inspect failed')],
    ["host.request({ reason: a && a.reason, note: a && a.note", NR("a browser step-in's why (login / 2fa / captcha), the agent's own ask of the Commander")]
  ],
  'sidecar/tools/builtin/web.js': [["(r && r.reason === 'challenge' ?", NR("why a page fetch was held (a verification wall)")]],
  'sidecar/tools/builtin/resolve.js': [["': not probed (' + m.reason + ')", NR('why a media file was not probed')]],
  'sidecar/tools/builtin/station-control.js': [["disposition: d, reason: a.reason", NR("the lead's reason for a quest disposition")]],
  'sidecar/tools/builtin/terminal.js': [["(s.reason ? ' · ' + s.reason : '')", NR('why a terminal session ended')]],
  'sidecar/tools/builtin/voice.js': [["'speech synthesis failed' + (r && r.reason", NR('why speech synthesis failed')]],
  'sidecar/tools/registry.js': [
    ["'user-control denied: ' + ((authority && authority.reason)", NR("a user-control authority's refusal")],
    ["'capability denied: ' + ((g && g.reason)", NR("the capability gate's refusal")],
    ["'consent denied for ' + call.name + (c && c.reason", NR("a consent decision's reason")],
    ["return errResult('blocked by your hook' + (pre.by", NR("a hook's block")]
  ],
  'sidecar/workshop-store.js': [["reason: String((info && info.reason) || '').slice(0, 60),", NR("a workshop shift's outcome word ('built' / 'plan-fallback' / …: runWorkshopShift's noteShift)")]],
  'sidecar/workspace-owner.js': [["start time could not be read (' + String(v.reason || 'unknown')", NR("why a process's start time could not be read")]],
  'sidecar/workspace-recovery.js': [["if (block) return { code: block.code, reason: block.reason };", NR("why automatic recovery imported nothing: the station record's auto-import block (an erase, or a record or reset choice it cannot read)")]],
  'frontend/app/chat.js': [
    ["retry: { attempt: p.attempt, maxAttempts: p.maxAttempts, reason: String(p.reason || '')", NR("a provider retry's classifier reason")],
    ["recommended: q.recommended || '', reason: q.reason || ''", NR("a Task Brief question's suggested-answer reason")],
    ["resolveChip({ callId: e.callId, summary: e.summary, isError: e.isError, ms: e.ms, reason: e.reason }", NR("a host tool refusal's reason, on its chip")],
    ["isError: ev.isError, ms: ev.ms, reason: ev.reason }); presenceToolResult(ws);", NR("a host tool refusal's reason, on its saved chip")]
  ],
  'frontend/app/app.js': [["{ ok: false, reason: (r.j && r.j.reason) || '", NR("the permissions route's refusal (grant / revoke / bypass)")]],
  'frontend/app/build.js': [["return { ok: false, reason: (res && res.reason) || 'rejected' };", NR("a build route's rejection")]],
  'frontend/app/delegated.js': [["live: 'failed' + (w.reason && w.reason !== 'error'", "the DELEGATED card's failed words for a worker whose status is error / refused (the status decides): the worker record's reason, outcome-aware since review 4.3 (orchestration.js workerReason)"]],
  'frontend/app/deskscreen.js': [
    ["handoffs.set(p.agentId, { id: String(p.id), state: p.state, reason: p.reason || ''", NR("a browser step-in's why")],
    ["h = { id: String(r.id), state: r.state, reason: r.reason || ''", NR("a browser step-in's why")]
  ],
  'frontend/app/firstvalue.js': [["esc(ctx.reason || proposed.reason)", NR('why a first-value task is proposed')]],
  'frontend/app/floorstats.js': [["s.lastFailover = { fromModel:", NR("a model failover's classifier reason")]],
  'frontend/app/friendlyerror.js': [["/^cloud_\\d+$/.test(String(j.reason || ''))", NR("the account service's link refusal")]],
  'frontend/app/goalloop.js': [
    ["verdict: 'done', reason: j.reason,", NR("the session-goal judge's reason")],
    ["'✓ session goal: judge says done — ' + j.reason", NR("the session-goal judge's reason")],
    ["verdict: 'continue', reason: j.reason,", NR("the session-goal judge's reason")],
    ["' — judge: not yet, ' + j.reason", NR("the session-goal judge's reason")],
    ["lastVerdict: raw.lastVerdict || null, lastReason: raw.lastReason || null,", NR("the session-goal judge's last reason, restored from the page's save")]
  ],
  'frontend/app/harness.js': [["'station service halted: ' + String(g.reason)", NR('why the station service halted')]],
  // (review 9.3: the bay lamp's seed and its lit state carry the outcome beside the reason now — the lamp says it, FOLD r9.11)
  'frontend/app/maintqueststore.js': [["out.push({ jobId: job, reason: j.reason, skips: j.skips.length })", NR("a maintenance jam's reason")]],
  'frontend/app/marketplace.js': [["(e.reason ? ' <span class=\"mkt-lbl-hint\">— ' + esc(e.reason)", NR("a recipe intake question's hint")]],
  'frontend/app/questrefreshstore.js': [["reason: String(e.reason || ''),", NR("a quest refresh ledger entry's reason; its outcome rides the line above")]],
  'frontend/app/stationcommands.js': [["const said = delivery ? delivery.reason : row.reason;", "noteOutcome's reconcile: a 'done' said is re-read through RunOutcome.reasonOf on the next line"]],
  'frontend/app/stationui.js': [
    ["'the shift didn’t run (' + (p.reason || 'unknown')", NR('why an away shift did not run')],
    ["expired: !!(j && j.expired), reason: (j && j.reason) || ''", NR("an account link's status (a consumed refresh token's reason)")]
  ],
  'frontend/app/topbar.js': [["'restarted, but the station service still reports: ' + after.reason", NR("the station service's degraded reason")]],
  'frontend/app/voice.js': [
    ["return { kind: 'fail', reason: v.reason || v.code, verdict: v };", NR("a voice verdict's reason")],
    ["return { kind: 'fail', reason: v.reason, verdict: v };", NR("a voice verdict's reason")],
    ["return { text: (j && j.text) || '', reason: j && j.reason };", NR("the speech-to-text route's reason (why a transcript is empty)")]
  ],
  'frontend/app/workshopstore.js': [
    ["return { ok: true, reason: j.reason, agentId: aid, needsGrant: true,", NR("the workshop route's answer")],
    ["return { ok: true, reason: j.reason, agentId: aid };", NR("the workshop route's answer")]
  ],
  'frontend/app/world.js': [
    ["lineId: (w && w.lineId) || '', reason: (run && run.reason) || '' }", "the SLAG crate of a run the caller already judged dead (a slag reason or its failed outcome): the crate card reads the run's row through endReason (RunOutcome.reasonOf), never this field"],
    ["'FAILED · ' + String(s.reason || 'error').toUpperCase()", "the FAILED bay lamp's word: linewatch's outcome-aware reason (a raised 'done' seeded after a reload reads FAILED · ERROR since review 4.3, never FAILED · DONE)"]
    // (review r7: the HUD's "✕ routine failed — …" toast was listed here as cron.result's reason beside a failed outcome. It decides a STOP now
    // from cron.result's own 'stopped' / runOutcome (or the reason's leading word, an older station's) and says an auto-pause as itself
    // (pausedAfter); its words are no longer a bare `p.reason` concat, and the r7 FOLD drives the listener whole)
  ],
  'bin/lib/dashboard.js': [["'the folder was not trusted: ' + ((r.json && r.json.reason)", NR('why the trust route refused a folder')]],
  'bin/lib/cli-core.js': [["    reason: s.reason,", "jsonResult: the raw end word, with the run's outcome / failureCode on the next line and the exit code read from the outcome"]],
  'bin/starnet.js': [
    ["lastVerified: p.lastVerified || null, reason: p.reason || 'unverified'", NR("provider readiness status")],
    ["out.providerReadiness.filter(p =>", NR("provider readiness status")],
    ["' — reported as ' + summary.reason + ' (nothing proves the run finished)'", "an UNPROVEN run: the CLI's own fallback reason ('error' / 'cancelled'), said beside 'nothing proves the run finished'"],
    ["log('starnet: ' + ws + ' — ' + r.reason)", NR('why `starnet init` wrote no workspace')]
  ]
};

/* review r7, the AGGREGATE census: file -> [[a substring of the line, why a stop never reaches that failure counter]]. Counters of things that are
   no run's ending (a script, a frame, a send, a probe) are listed as such; a run counter is listed only when its predicate is stop-aware. */
const NOT_RUN = what => 'no run\'s ending (' + what + ')';
const AGGREGATED = {
  'frontend/app/bootguard.js': [["state.scriptFailures++;", NOT_RUN('a page script that failed to load')]],
  'frontend/app/build.js': [["frameFailures++;", NOT_RUN('a render frame that threw')]],
  'frontend/app/goalloop.js': [["if (j.parseFailed) s.parseFails += 1; else s.parseFails = 0;", NOT_RUN("the session-goal judge's unparseable verdicts")]],
  'frontend/app/propsprites.js': [
    ["try {image=responseOverlay(f,sample);} catch(_) {responseMetrics.failures++;return false;}", NOT_RUN('a sprite overlay that failed')],
    ["} catch(_) {responseMetrics.failures++;return false;", NOT_RUN('a sprite overlay that failed')]
  ],
  'frontend/app/voice.js': [["reply.fails++;", NOT_RUN("a spoken reply's sentence that failed to play: the reply's fail streak")]],
  'frontend/app/windows/connectors.js': [["catch (_) { fails++; }", NOT_RUN('a connector probe that failed')]],
  'sidecar/away-briefing.js': [
    ["if (bad) g.failed++;", "bad excludes a worker someone stopped (halted, the line above): its stop is g.stopped (review r7, FOLD below)"],
    ["f.failed = true; f.g.failed++;", "inside the failed(r) branch: failed() excludes a stop (review r7), which is the stopped branch below it"],
    ["if (failed(fire)) g.failed++;", "failed() is RunOutcome.ofRow's non-success EXCEPT a stop (review r7): a stopped fire is g.stopped (the invariant table's rows)"],
    ["if (failed(r)) g.failed++;", "the same stop-aware failed(): a stopped loop pass is g.stopped (FOLD below)"]
  ],
  'sidecar/channels/adapter.js': [["transientFailures++;", NOT_RUN('a channel send that failed')]],
  'sidecar/channels/delivery-ledger.js': [["l.fails++;", NOT_RUN("a chat lane's failed send (its backoff)")]],
  'sidecar/checkpoint-store.js': [["failures += r.failures;", NOT_RUN('a checkpoint write')]],
  'sidecar/index.js': [
    ["ledgerAppendFails++;", NOT_RUN('a ledger append that failed')]
  ],
  // (channel-delivery-ledger S1/S4: a routine's delivery left sidecar/index.js; one target that has not landed is one count)
  'sidecar/routine-delivery.js': [["failed++;", NOT_RUN("a routine delivery's chat target that has not landed")]],
  'sidecar/turn-soak.js': [["ledger.writeFailures++;", NOT_RUN('turn-identity soak ledger persistence; no agent execution outcome enters this counter')]],
  'sidecar/procledger.js': [
    ["if (failed) summary.killFailed++;", NOT_RUN('a process kill that failed')],
    ["summary.killFailed++; stale.push(r);", NOT_RUN('a process kill that failed')]
  ],
  'sidecar/providers/catalog-cache.js': [["const fail = () => { s.failAt = now(); s.fails++; };", NOT_RUN("a provider catalogue fetch")]],
  'sidecar/routing/line-stats.js': [["if (failedRow(r)) L.failed++;", "failedRow reads the FAILED reasons and FAILED_OUTCOMES (failed / refused / out_of_budget / step_limit) — never 'cancelled' / stopped"]]
};

const FOLD_OK = 'its catch-all is legitimate: ';
const OUTCOME_MAPS = {
  ...require('./work-outcome-maps.json'),
  'sidecar/acp/core.js': [
    ["const STOP_REASON = {", '2dd8f10a79a1', "the ACP protocol's stopReason vocabulary (end_turn · max_tokens · max_turn_requests · refusal · cancelled) is coarser than the run's outcomes by its spec: an editor gets the protocol's word, and the outcome rides beside it in _meta"],
    ["const STOP_REASON_OF = { succeeded: 'end_turn', asked: 'end_turn', step_limit: 'max_turn_requests', stopped: 'cancelled', refused: 'refusal',", 'cd872f8179f7', "the same ACP stopReason map, keyed on the outcome; cut_short is decided apart on the line below it (max_tokens / refusal by finishReason)"]
  ],
  'sidecar/failreview.js': [["const REVIEW_OUTCOMES = { failed: 1, refused: 1, step_limit: 1, out_of_budget: 1 };", '3c9777b6ca9c', "a SET (which outcomes earn a failure review), no word or colour map: a stop, a question, a cut reply and an empty reply earn none by design"]],
  'sidecar/openai-compat.js': [["const V1_STATUS = { succeeded: 'completed', asked: 'awaiting_input', cut_short: 'limited', out_of_budget: 'limited', step_limit: 'limited',", '95b19ab7529e', "the OpenAI Responses `status` vocabulary (completed · incomplete · failed · cancelled · …) is coarser by the API's spec — a cut reply and a spend cap are both 'incomplete' there, its incomplete_details.reason says which (statusOf / incompleteReasonOf)"]],
  'sidecar/outcomes.js': [["const FAILURE = { error: 1, max_iters: 1, budget: 1, refusal: 1, empty: 1 };", '885ad0ff5c9b', "a SET (the track record's FAILURE reasons), re-decided by RunOutcome.ofRow below it — no word or colour map"]],
  'sidecar/routing/linejobs.js': [["const STATUSES = Object.assign(Object.create(null), { running: 1, paused: 1, held: 1, delivered: 1, problem: 1, stopped: 1, failed: 1, interrupted: 1 });", 'f2ebff2adb06', "a SET of LINE JOB lifecycle statuses, never one run's outcome; held requires a validated continuation, while paused and terminal blocked keep their existing meanings"]],
  // (line-job-runner) a work line's typed stop: keyed by RunOutcome.LINE_STOPS, two of whose codes share a run outcome's name
  'sidecar/routing/line-fire.js': [["const STOP_WORDS = Object.freeze({", '52cbd8f3a64d', "the ONE sentence per LINE STOP code (RunOutcome.LINE_STOPS: where a work line's walk stopped, never one run's outcome) — 'stopped' and 'blocked' are line stop codes that share an outcome's name, and a hop's run outcome reaches these words only through line-runner.js hopVerdict's stopCode (stage_incomplete / stage_failed / stage_empty / stopped / station_fault)"]],
  // (review 8.2: publishTask published the bare ledger status — 'failed' for a stop, a question and a limit; FOLD r8.28 drives it)
  'sidecar/subagents.js': [["const TASK_STATUS = { succeeded: 'done', failed: 'failed', stopped: 'stopped', asked: 'asked' };", '9026e429bd1b', "the bus 'task' STATUS (publishTask): the v7 event's coarse lifecycle (queued · running · done · failed · stopped · asked · unfinished, shared/events.js) — a success, a failure, a stop and a question each their own, every other end that did not finish 'unfinished' with its outcome and failureCode riding beside it"]],
  'frontend/app/delegated.js': [
    ["const WHY = { refused: 'couldn\\'t start (too many running, or a sign-in is needed)', timeout: 'ran out of time', empty: 'the model sent an empty reply', refusal: 'the model declined the task',", '5c920a2a6b2f', "the subagent LEDGER's reason codes ('refused' = it couldn't start, timeout, output_limit, …), no run outcomes: words for a worker record's reason, read only after stateOf has settled its outcome"],
    ["const UNFINISHED_LIVE = { out_of_budget: 'budget limit reached', step_limit: 'step limit reached', cut_short: 'cut short by the provider', empty: 'the model sent an empty reply', refused: 'the model declined the task',", '9bdfab04cd00', "UNFINISHED_LIVE (review r8): the words for the unfinished outcomes ONLY — stateOf decides succeeded / stopped / asked / failed before it ever reads this map"],
    ["const WORD = { recorded: 'delivered', working: 'working', waiting: 'needs you', done: 'done', failed: 'failed', stopped: 'stopped', asked: 'asked a question', unfinished: 'did not finish', interrupted: 'interrupted', queued: 'starting', unknown: 'status unknown' };", '201b35df50bd', "the card's STATE words (cls: recorded / working / waiting / done / failed / stopped / asked / unfinished / interrupted …), keyed on stateOf's state, each distinct — not on a run's outcome"]
  ],
  'frontend/app/floorstats.js': [["const SLAG_REASONS = { max_iters: 1, budget: 1, error: 1, refusal: 1 };", '080269391c6f', "a SET (the floor's slag reasons, beside the failed outcome on its reader's line), no word or colour map"]],
  'frontend/app/group-chat.js': [["const VERB = { queued: 'queued', held: 'ready', connecting: 'connecting…', running: 'working', 'waiting for answer': 'waiting for your answer', 'waiting for approval': 'needs approval', stopping: 'stopping', failed: 'failed', unfinished: 'did not finish', interrupted: 'interrupted', stopped: 'stopped' };", 'b0b8a0e59cd8', "a group TURN's state words (queued / running / failed / unfinished / interrupted / stopped …), each distinct — a turn's state, not a run's outcome"]],
  'frontend/app/hudmode.js': [
    // (review 9.2: END_WORDS left this list — it was allowed with the reason 9.1 struck from FINISH, "one alarm colour": five unfinished ends in the
    // failure's 'bad' tone, and an interrupted or held run fell to the stop's 'dim'; each end has its own word and the unfinished ones warn, FOLD r9.7)
    // (review 9.1: FINISH left this list — it was allowed as "the HUD's one alarm lamp", five unfinished ends in the failure's fault red, two worded
    // "Stopped at …"; each outcome now has its own card word and the unfinished ones the warn card, FOLD r9.5)
    // (review 8.1: this row said "not a run outcome" while status 'error' WAS the fold of every unsuccessful end — a worker that asked or hit a
    // limit read a red "Needs attention". workerEnd reads such a worker's end back through RunOutcome.ofWorker first — FOLD r8.25)
    ["const WORKER_END = {", '9f58fe69b062', "a background WORKER's record STATUS words (done / interrupted / error / refused / stale), read only after workerEnd has said a worker whose 'error' status folds an unfinished end — a question, a limit, a cut reply (RunOutcome.ofWorker) — by its own end (FINISH): 'error' here is a FAILED worker's alone, 'refused' one that could not start, 'stale' (a restart) the interrupted card's own state (review 9: it was the fault red, FOLD r9.2)"]
  ],
  // (review 8.1: unseen until the census read every brace pair — FOLD r8.25 drives it)
  'frontend/app/project-home.js': [["return [{ done: 'Completed', interrupted: 'Stopped', error: 'Needs attention' }[worker.status] || worker.status, worker.status === 'interrupted' ? 'stopped' : worker.status];", '9eeb0b874b83', "a background WORKER's record STATUS words, read only after workerEnd has said a worker whose 'error' status folds a question, a limit or a cut reply (RunOutcome.ofWorker) by its own end: 'error' here is a FAILED worker's alone (review 9: a 'stale' worker is said as interrupted before it, never the bare word; FOLD r9.2)"]],
  'frontend/app/windows/loops.js': [["const map = {", 'f4e815e49325', "the LOOPS window's BINDING words (LJ.decide's binding: why a loop is not firing — queue-full · done · dormant · paused · stopped · budget · …), each distinct: a loop's state, never one run's outcome"]],
  // (review 8.1) NEEDS YOU's door labels, keyed on the row's END bucket (endOf: RunOutcome.look's tone), never on one run's outcome
  'frontend/app/needsyou.js': [
    ["const END_LABEL = { failed: { failed: 'Work failed', asked: 'Question', unfinished: 'Work did not finish', stopped: 'Work stopped' },", 'c65d8d25bb8f', "a worker row's door label per END bucket (endOf: failed · asked · unfinished · stopped, RunOutcome.look's tones), each distinct; the row's own words (reasonOf: RunOutcome.line) say which unfinished outcome it was"],
    ["routine: { failed: 'Routine failed', asked: 'Routine asked a question', unfinished: 'Routine did not finish', stopped: 'Routine stopped' } };", 'fbf135701235', "a routine row's door label per END bucket (endOf), each distinct; its line's verb names the unfinished outcome (routineVerb: RunOutcome.look's word)"]
  ],
  'frontend/app/linewatch.js': [
    ["const FAILED = { error: true, refusal: true, max_iters: true, budget: true };   // the floor's dead-run (slag) set", 'e30242af5bdd', "a SET (the floor's dead-run reasons, matching line-stats: which ends the bay holds), no word map — since review 9.3 the lamp's word and colour are the outcome's (deadOutcome: FAILED for a failure, UNFINISHED in its own word for a refusal or a limit, FOLD r9.11)"],
    ["const FAILED_OUTCOMES = { failed: true, refused: true, out_of_budget: true, step_limit: true };", '5a0759c83c90', "a SET (the dead-run outcomes, matching line-stats FAILED_OUTCOMES: which ends the bay holds), no word map — the lamp says each in its own word (review 9.3, FOLD r9.11)"]
  ],
  // (review 9.2: a recipe's last-run words, RUN_REASON_WORD, left this list — keyed on the bare reason, an end-only refusal read "errored", and its class
  // was the bare reason's too: a refusal and a cut reply the failure red, a limit or an empty reply a success's plain look. LAST_RUN_WORD covers every
  // outcome, the class is RunOutcome.look's tone, FOLD r9.8)
  'frontend/app/windows/logbook.js': [["const LB_REASON = { done: '✓ done', max_iters: '⟳ looped out', budget: 'over budget', cancelled: '⏹ cancelled', error: '✕ error', refusal: '⊘ refused', cut_short: '✂ cut short', clarifying: '? asked' };", '5dffdde902bb', "the LOGBOOK's RUNS words per REASON (each distinct); the row is read through RunOutcome.reasonOf, and an outcome with no word here prints its own reasonOf word"]],
  'frontend/app/windows/workflows.js': [
    ["const END ={ empty: 'gave no final answer', error: 'hit an error', max_iters: 'ran out of turns', budget: 'hit the spending cap', refusal: 'refused the work', interrupted: 'was interrupted', stopped: 'was stopped', cancelled: 'was stopped', clarifying: 'asked a question' };", '652c3249127e', "the words for a step that did NOT succeed, by its reason (each distinct; review r8 added 'cancelled' and 'clarifying'); a 'done' step that did not succeed reads RunOutcome.line (endOf)"],
    // (review 8.1: unseen until the census read every brace pair)
    ["const mark = s => ({ delivered: '<span class=\"wfw-st ok\">✓ DELIVERED</span>', running: '<span class=\"wfw-st run\">RUNNING</span>', stopped: '<span class=\"wfw-st\">STOPPED</span>',", '9502b0d61d69', "a LINE JOB's outcome/status badge: delivered, running, paused, blocked, stopped_short/problem, stopped, failed, interrupted; problem is the legacy stopped_short alias. Each is distinct, and none is one run's outcome"]
  ],
  'frontend/app/workflowpanel.js': [["const RUN_END = { empty: 'gave no final answer', error: 'hit an error', max_iters: 'ran out of turns', budget: 'hit the spending cap',", '49310d1a6382', "the same step-end words (RUN_END), each distinct; a 'done' step that did not succeed reads RunOutcome.line (stepEnd)"]],
  'frontend/app/workflowline.js': [["const TERMINAL = { done: 1, stopped: 1, failed: 1 };", '00a53a253cdf', "a SET of LINE JOB statuses that settle a job, not run outcomes"]],
  'frontend/app/workqueststore.js': [["const STALL_REASONS = { error: 1, budget: 1, max_iters: 1, refusal: 1 };", '479b8fd6dda0', "a SET (which ends earn the stall beat's warn), no word map: the card's words are workquests.js stallWord, each its own (review r8)"]],
  'frontend/app/xp.js': [
    ["const RELIABILITY_ATTRIBUTED = { done: 'done', max_iters: 'short', budget: 'short', refusal: 'short' };", 'ac067cc20082', "XP's S2 reliability BUCKET (who owns the run's ending: won / short / faulted / neutral), not its words or colour; runsWon reads RunOutcome.ofEnd"],
    ["const RELIABILITY_EXCLUDED = { error: 'faulted', empty: 'faulted', cancelled: 'neutral', clarifying: 'neutral' };", '113e9b6d8a7d', "the same reliability bucket: a stop and a question are neutral (never a fault, never a win)"]
  ],
  'bin/lib/floor.js': [
    ["const FLIGHT_OF = { done: 'result', stopped: 'stopped', asked: 'asked', unfinished: 'unfinished', failed: 'failed' };", 'a843a2f238b5', "keyed on station-model endLook's POSTURE (done · stopped · asked · unfinished · failed), which RunOutcome.look decides: the unfinished outcomes share one posture by design, each keeps its own word on the plate and in the LOG"],
    ["const LOG_STYLE = { done: 'ok', stopped: 'fg', asked: 'am', unfinished: 'am', failed: 'bad' };", '0ca5bd78996e', "the same endLook posture -> the LOG line's style"],
    ["const STATE_RGB = { needs: [255, 180, 58], done: [93, 255, 168], stopped: [70, 52, 56], asked: [255, 180, 58], unfinished: [217, 169, 91], failed: [255, 107, 61] };", '867a565b1aa8', "the floor's light per POSTURE (needs · done · stopped · asked · unfinished · failed): a question shares the live ask's amber by design (both wait on you)"],
    ["const ON_JOB = { working: 1, needs: 1, stopped: 1, asked: 1, unfinished: 1, failed: 1 };", '3b5fcfeb5f21', "a SET (which postures sit at the desk), no word map"],
    ["const MARK = { working: ['●', 'ph b'], needs: ['▲', 'am b'], done: ['✓', 'ok b'], stopped: ['■', 'dim'], asked: ['▲', 'am b'], unfinished: ['■', 'am'], failed: ['✗', 'bad'] };", '01b33b16117a', "the floor plate's mark per POSTURE, each distinct but asked = needs (both wait on you)"]
  ],
  'bin/lib/station-model.js': [["const JOB_LOOK = Object.freeze({ done: ['✓', 'ok', 'delivered'], problem: ['■', 'am', 'finished with a problem'], stopped: ['■', 'dim', 'stopped'],", '210066798d01', "JOB_LOOK: a LINE JOB's status (delivered · problem · stopped · interrupted · failed), never one run's outcome — the WORKFLOWS window's own words"]],
  'bin/lib/tui.js': [["const END_LAMP = Object.freeze({ asked: '▲', stopped: '■', unfinished: '■', failed: '✗' });", 'd06566778b68', "END_LAMP keyed on endLook's POSTURE: a stop and a run that did not finish share the ■ glyph, told apart by their tone (dim vs warn) and their word"]],
  // (review 9.3: the phone app joins the census; it loads no resolver — the station sends each row's and each end's RunOutcome.look tone)
  'relay/app/app.js': [["const STATE_TONE = { done: 'ok', stopped: 'stop', failed: 'bad' };", '3a705295f2c0', "the relay's three-state contract (done · stopped · failed) to a tone, for an OLDER station that sends neither a tone nor an outcome; a newer one sends RunOutcome.look's tone beside it (host.js; FOLD r9.15)"]]
};
const OUTCOME_FOLDS = {
  'sidecar/index.js': [["const status = runOc.ok ? 'produced' : (runOc.outcome === 'stopped' ? 'stopped' : 'failed');", FOLD_OK + "an away build's ATTEMPT record (produced / stopped / failed): a build that did not produce is a failed attempt to the retry ladder, a stop none (review r7)"]],
  // (review 9.3: the phone painted the state — every unfinished outcome 'failed', the failure red under "Did not finish" — so the outcome's tone rides beside it now)
  'sidecar/remote/host.js': [["const state = (oc.outcome === 'succeeded' || oc.outcome === 'asked') ? 'done' : oc.outcome === 'stopped' ? 'stopped' : 'failed';", FOLD_OK + "the phone's STATE (done / stopped / failed: the relay's three-state contract); the outcome, failureCode and RunOutcome.look's tone ride beside it, and the phone words and paints the row by that tone (relay/app endLook, FOLD r9.15)"]],
  'relay/app/app.js': [[": oc ? (oc === 'succeeded' ? 'ok' : oc === 'asked' ? 'ask' : oc === 'stopped' ? 'stop' : oc === 'failed' ? 'bad' : 'warn')", FOLD_OK + "the phone's fallback for an older station's run.ended (its outcome, no tone): RunOutcome.look's tones by hand, since the phone loads no resolver; a newer station sends the tone (FOLD r9.15)"]],
  'sidecar/openai-compat.js': [["if (status === 'limited') return (o.outcome === 'cut_short' && end.finishReason === 'content_filter') ? 'content_filter' : 'length';", FOLD_OK + "the OpenAI finish_reason vocabulary (length / content_filter) for a reply already decided limited"]],
  'sidecar/acp/core.js': [["if (o.outcome === 'cut_short') return finishReason === 'content_filter' ? 'refusal' : 'max_tokens';", FOLD_OK + "the ACP stopReason for a reply already decided cut short (the protocol's two words for it)"]],
  'frontend/app/autopilotstore.js': [["const unfinishedAct = r => ({ delivered: false, reason: r.outcome === 'stopped' ? 'stopped' : 'not-done' });", FOLD_OK + "the autopilot's act record for a reply that did NOT succeed: delivered false either way; 'not-done' is no failure word, a stop is said apart"]],
  'frontend/app/autosessions.js': [
    ["else if (Workstreams.noteRunEnd && outcome === 'failed') { const kind = unsucceededKind(why);", FOLD_OK + "the session's VERDICT (lastRunOk, review r8): a FAILED fire false, every other unsuccessful one no verdict (null) with its own outcome as the word"],
    ["function settledAs(o) { return o.ok ? 'ok' : (o.outcome === 'stopped' ? 'stopped' : 'failed'); }", FOLD_OK + "the routine session's SETTLE bucket (ok / stopped / unsuccessful): since review r8 every report reads the fire's own outcome from its reason (failedMarker, recordOutcome's unsucceededKind) — a question, a cut reply and a limit each say themselves and settle no verdict; only a FAILED fire is ok=false (FOLD r8.12)"]],
  'frontend/app/chat.js': [
    ["const endVerb = endReason === 'cancelled' ? 'stopped' :", FOLD_OK + "the COMMS stop toast's VERB (stopped · failed · did not finish, review r8); the outcome's own words ride after it (stopLine: Friendly.stopLine / budgetStopLine)"],
    // (review 8.1: unseen until FOLD_TEST read an outcome under any name)
    ["const chipOk = chipOc === 'succeeded' ? true : chipOc === 'failed' ? false : null;", FOLD_OK + "the board's VERDICT (lastRunOk, review r8): succeeded true, failed false, every other outcome no verdict — its own outcome (chipOc) is the word noteRunEnd records beside it, which boardEnd says (FOLD r8.8)"],
    ["Workstreams.noteRunEnd(ws.id, thisRunId, errOc ? null : false, errOc === 'refused' ? 'refusal' : (errOc || 'error'));", FOLD_OK + "the in-band error's VERDICT (review 8.1): a FAILED run false with its own word ('error'), a refused one (or any other non-failed stamp) no verdict with its outcome's end word (FOLD r8.26)"]
  ],
  // (review 9.3: the bay lamp lit FAILED for every dead end — "FAILED · BUDGET", "FAILED · REFUSAL" in the failure red, blinking)
  'frontend/app/linewatch.js': [["return { state: outcome === 'failed' ? 'failed' : 'unfinished', outcome: outcome,", FOLD_OK + "the bay lamp's STATE for a dead end the bay holds (failed / unfinished), the outcome beside it: its word and colour are that outcome's own (world.js bayGlanceText reads RunOutcome.look, FOLD r9.11)"]],
  'frontend/app/stationcommands.js': [["const verdict = oc === 'succeeded' ? true : oc === 'failed' ? false : null;", FOLD_OK + "a worker thread's VERDICT (lastRunOk, review r8): succeeded true, failed false, every other outcome no verdict with its own word (the board reads it)"]],
  'frontend/app/windows/routines.js': [["notify(failedPress ? 'routine run failed' : stoppedPress ?", FOLD_OK + "RUN NOW's toast verb per outcome (failed · stopped · asked · did not finish · ran, review r8), each followed by its RunOutcome.line words"]],
  'frontend/app/windows/workflows.js': [["const stepWarn = r => {", FOLD_OK + "the step chip's WARN predicate (review r8: a stopped step never warns), a decision with no words; the step's words are END / RunOutcome.line"],
    [": ok ? '<b class=\"ok\">\u2713 DELIVERED</b>' : outcome === 'stopped'", FOLD_OK + "the multiline LINE JOB header reads lineOutcomeOf, with distinct paused/running/blocked branches above and delivered/stopped/interrupted/failed/stopped_short here; it never folds a run outcome"]],
  'frontend/app/world.js': [
    ["const dead = (r === 'max_iters' || r === 'budget' || r === 'error' || r === 'refusal') ? r : ((oc && oc.outcome === 'failed') ? 'error' : '');", FOLD_OK + "the SLAG predicate (which ends are dead work for the floor's slag cell and its post-mortem), a decision, not a word: its lesson names the reason it caught"]]
    // (review 9.3: the HUD ticker's run-end tone left this list — "the ticker's tone only" was the 'one alarm colour' reason 9.1 struck from FINISH: a
    // refusal, a cut reply and every limit painted the failure's red, a stop and a question the success's plain line. It reads RunOutcome.look, FOLD r9.12)
};
const MISSING_OK = {};
const HARNESS_REPLY = "a Harness.chat reply: Harness.chat stamps res.outcome from the LEAD's own end through RunOutcome.ofEnd (an older station's unstamped end resolved from its reason + finishReason) and THROWS when no lead end arrived (transportLoss), so an empty outcome is never a missing END — only an older Harness or a page without the resolver, the documented compatibility fallback (since review r8 every page loads runoutcome.js before harness.js: agent-station-demo.html did not)";
for (const [rel, needle] of [['frontend/app/autojobstore.js', "(res && !res.error && (!res.outcome || res.outcome === 'succeeded'))"], ['frontend/app/autopilotstore.js', "const succeededReply = r => !!r && !r.error && (!r.outcome || r.outcome === 'succeeded');"],
  ['frontend/app/chat.js', "raw = (res && !res.error && (!res.outcome || res.outcome === 'succeeded')) ? (res.text || '') : '';"], ['frontend/app/onboarding.js', "if (res && !res.error && res.text && (!res.outcome || res.outcome === 'succeeded'))"],
  ['frontend/app/pitchstore.js', "const parsed = (res && !res.error && (!res.outcome || res.outcome === 'succeeded')) ? Pitch.parsePitch(res.text) : null;"], ['frontend/app/pitchstore.js', "const parsed = (res && !res.error && res.text && (!res.outcome || res.outcome === 'succeeded')) ? Pitch.parseStarter(res.text) : null;"],
  ['frontend/app/pitchstore.js', "const proposed = result && !result.error && (!result.outcome || result.outcome === 'succeeded') && Pitch.parseStarter(result.text);"], ['frontend/app/suggeststore.js', "const parsed = (res && !res.error && (!res.outcome || res.outcome === 'succeeded')) ? Pitch.parsePitch(res.text) : null;"]]) {
  (MISSING_OK[rel] = MISSING_OK[rel] || []).push([needle, HARNESS_REPLY]);
}
// review 9: a thread's lastRunOk true with no outcome word — the delegated card reads it as done only with its filed word now (FOLD r9.2); these
// keep the flag as the documented COMPATIBILITY fallback for a 0.14.x save (true for every completed stream, a question and a cut reply too)
const LEGACY_VERDICT = "the documented COMPATIBILITY fallback for a thread saved before outcomes were filed: since review 9 the page files a succeeded run's outcome word with its true (chat.js noteRunEnd: 'succeeded'; a delivery 'done'), so a true with no word is a 0.14.x save, which wrote true for every completed stream — its card reads finished as it did before the lane (the delegated card, whose 'delivered' state predates the lane, reads such a save as delivered)";
MISSING_OK['frontend/app/stationui.js'] = [["const k = s.lastRunOk === true ? 'succeeded' :", "boardEnd: " + LEGACY_VERDICT]];
MISSING_OK['frontend/app/workview.js'] = [["} else if (s.lastRunOk === true) {", "WorkView's finished bucket: " + LEGACY_VERDICT]];
MISSING_OK['frontend/app/workstreams.js'] = [["lastRunOk: opts.lastRunOk === true ? true : (opts.lastRunOk === false ? false : null),", "no success decision: the record's normalizer keeps the saved verdict as it was (true / false / null)"]];

/* review 9: THE OUTCOME TABLES — a surface's ONE outcome -> presentation table (its word, its own class, its colour token), pinned by the exact
   head line it starts on. It must be there, key EVERY RunOutcome outcome, give each its own value, its own word and its own class, and colour
   each by RunOutcome.look's tone (a stop the stop's alone, a question the ask's, a failure the failure's): the outcome-map census reads it complete
   and distinct, so no OUTCOME_MAPS row can excuse a fold inside it. */
const OUTCOME_TABLES = {
  'frontend/app/chat.js': [['const PRESENCE_END = Object.freeze({', "COMMS' presence card (presenceLook): the run's outcome decides the card's word, class and colour before any detail (review 8.3 majors)"]]
};

module.exports = { ALLOWED, REPORTED, AGGREGATED, OUTCOME_MAPS, OUTCOME_FOLDS, MISSING_OK, OUTCOME_TABLES };
