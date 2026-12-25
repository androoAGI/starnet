/* STARNET — slaglog.js : the SLAG post-mortem — wasted-spend, turned into a lesson.

   The standout teaching mechanic of the floor economy. Every run that burns real dollars
   without producing a deliverable (agent.run.end reason ∈ max_iters | budget | error |
   refusal) is diagnosed into a plain-English { title, cause, fix } pointing at a REAL,
   actionable cause — so the factory "optimise the line" instinct gets aimed at the genuinely
   valuable skill: operating real agents cheaply and well. (You don't get punished for the
   waste; you get told why it happened and what to change.)

   Pure heuristic over the signals already on the bus — the run's end reason, its turn count
   (agent.run.end.turns), and the most recent reconciled cache ratio (agent.cost.cachedTokens
   / tokensIn, the prompt-cache "smelter" temperature). No fabricated specifics: when a signal
   is unknown the wording stays general rather than inventing a number.

   Dependency-free + deterministic (no DOM / time / rng): a `SlagLog` global in the browser,
   module.exports under node — unit-testable headless like floorstats.js / ctxgauge.js. */
'use strict';
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else { root.SlagLog = api; }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const COLD_CACHE = 0.15;   // below this the prompt-cache is basically cold (the smelter is dark)
  // FriendlyError kinds whose message already names the real door (friendlyerror.js KINDS, retryable:false).
  // Absent on purpose: unknown + server_error (plausibly StarNet's own fault — those keep "report it").
  // managed_credit_empty: the StarNet relay found nothing free to spend; its message's first door is the top-up (#182)
  const KNOWN_ERROR_KINDS = { billing: 1, managed_credit: 1, managed_credit_empty: 1, managed_credit_link: 1, auth: 1, no_model: 1, oauth: 1, grok_oauth_unavailable: 1,
    claude_cli_missing: 1, claude_cli_signed_out: 1,
    quota_exhausted: 1, model_not_found: 1, context_overflow: 1, content_policy_blocked: 1, capdenied: 1,
    spotify_not_connected: 1, stale_session: 1, spend_unknown: 1, limits_unread: 1, local_model_memory: 1, local_timeout: 1,
    // the OLLAMA card points at a server that is not Ollama (GH#111): its message names the CUSTOM card that fixes it
    endpoint_mismatch: 1,
    // the StarNet relay refused one call's price: its message names the two fixes (fresh chat, cheaper model)
    call_too_expensive: 1,
    // ...and the relay's per-call time limit ended the call: its message says what was kept and billed, and a resend repeats it
    call_timeout: 1,
    // harness stops whose own message is the fix and a plain resend repeats them (2026-10-11): a tool call too big for
    // the model's output limit (ask in smaller parts / switch model), and a Commander hook that blocks the run
    output_limit: 1, hook_blocked: 1,
    // the station's own sentence names the fix and a resend is refused the same way (typed-outcomes, 2026-10-29): a model's chat
    // template that refused the conversation (pick another model), a TLS certificate this machine does not trust
    template_refusal: 1, tls_certificate: 1,
    // the station's own up-front refusals (typed outcomes, the unpark: each names its code at the refusal): a routine whose
    // pre-check script did not pass or whose required skill is gone, an agent being deleted, a model that cannot run the task, an
    // image task with no STUDIO route — the run never started, and its message names the fix
    routine_precheck: 1, routine_skill: 1, agent_deleting: 1, model_unsuitable: 1, image_blocked: 1,
    // the station refused the request and named it (truthful acks, X-StarNet-Code): a route's own refusal leads with its sentence,
    // and a page whose address the gate refused is told the address to use — a resend is refused the same way
    station_refused: 1, wrong_address: 1,
    // the outside agent's program is not on this computer: its message names the card that sets it up
    outside_agent_missing: 1 };
  // …and the retryable kinds whose message names a door that is NOT StarNet's bug: an unanswered StarNet balance check,
  // a provider's outage or rate limit, an agent still busy with its last run. Their own message is the fix; a resend in a
  // moment CAN go through, so the cause must not say it won't (2026-10-08: a refused link / an unanswered balance check
  // became "copy the diagnostics … report it"). network + timeout stay generic with unknown/server_error.
  // managed_credit_held: the balance sits in this station's own running runs' holds and comes back as they settle.
  // managed_credit_short: the StarNet relay could not cover a call; credit held for calls still open comes back as they end (#182)
  // unreachable: nothing answered at the provider's address — once that server is started, a resend goes through (typed-outcomes)
  // concurrency_limit: too many agents were working at once (typed outcomes) — a slot frees up as one finishes
  const RETRY_ERROR_KINDS = { managed_credit_unavailable: 1, managed_credit_held: 1, managed_credit_short: 1, provider_server_error: 1, provider_unreachable: 1, rate_limit: 1, agent_busy: 1, unreachable: 1, concurrency_limit: 1,
    managed_credit_pending: 1, managed_credit_funded: 1,
    claude_cli_checking: 1, claude_cli_status_unavailable: 1, agy_checking: 1, agy_status_unavailable: 1 };

  function clampFrac(n) { n = Number(n); if (!isFinite(n) || n < 0) return 0; return n > 1 ? 1 : n; }

  // reason + run signals -> a real, fixable post-mortem. ctx = { cacheFrac, turns, usd, error: { kind, msg } }, all optional.
  function diagnose(reason, ctx) {
    ctx = ctx || {};
    const turns = Math.max(0, ctx.turns | 0);
    const cacheKnown = ctx.cacheFrac != null && isFinite(Number(ctx.cacheFrac));
    const cachePct = Math.round(clampFrac(ctx.cacheFrac) * 100);
    switch (reason) {
      case 'max_iters':
        return { reason, title: 'looped without finishing',
          cause: 'The agent ran ' + (turns ? 'all ' + turns + ' turns' : 'its full iteration budget') + ' but never closed out the task.',
          fix: 'Tighten the ask or add the missing tool to the agent’s room — a cabinet for files or a console for compute.' };
      case 'budget':
        // A TOKEN CEILING IS NO $ CAP (2026-11-25, driving the 0.15.5 candidate by hand: three workers stopped at the SIGN-IN
        // TOKEN CEILING and each toast said "Raise PER RUN in SETTINGS › USAGE"). ctx.ceiling names which token
        // ceiling the run end carried (agent.run.end subscriptionModel -> 'signin', unpricedModel -> 'unpriced'): its lever is
        // that ceiling's own Runtime limits row, the one COMMS names for the same stop (chat.js budgetStopLine). No $ limit
        // and no cache lesson applies to either.
        if (ctx.ceiling === 'signin')
          return { reason, title: ctx.projected === true ? 'stopped before the sign-in token ceiling' : 'used the sign-in token ceiling',
            cause: ctx.projected === true
              ? 'The run stopped before its next call: that call would have passed the token ceiling a run and the workers it starts share on a sign-in plan.'
              : 'The run and the workers it started used the tokens one run may use on a sign-in plan before it delivered.',
            fix: 'Raise SIGN-IN TOKEN CEILING in SETTINGS › APP & BACKUP › Runtime limits (0 = no ceiling), or split the work into smaller work-items.' };
        if (ctx.ceiling === 'unpriced')
          return { reason, title: 'hit the token ceiling for a model with no price',
            cause: 'The run reached the token ceiling StarNet puts on a model it has no price for before it delivered.',
            fix: 'Raise UNPRICED MODEL TOKEN CEILING in SETTINGS › APP & BACKUP › Runtime limits (0 = no ceiling), or pick a priced model.' };
        // PROJECTED (agent.run.end budgetProjected): the run stopped BEFORE a call that would pass its PER RUN cap. It hit no cap.
        // Alone, its loop projected the next call (loop.js stopForSpend, support 12-10); with workers, calls already running
        // under the same cap had taken what was left (d3a76db3). The cause names both, so it is true for either.
        if (ctx.projected === true)
          return { reason, title: 'stopped before the budget cap',
            cause: 'The run stopped before its next call, because that call was projected to pass the PER RUN limit (counting any calls its workers already had running under the same limit).',
            fix: ctx.atBalance === true ? 'Add credits under SETTINGS → AI & MODELS to keep going, or split the work into smaller work-items.' : 'Raise PER RUN in SETTINGS › USAGE, or split the work into smaller work-items.' };
        // a StarNet run whose ceiling was the WALLET (agent.run.end budgetCapIsBalance — admission clamped it to the
        // reported balance): raising a budget buys nothing there, and COMMS already says "add credits" for the same stop
        if (ctx.atBalance === true)
          return { reason, title: 'used the rest of the StarNet balance',
            cause: 'The run used what was left on your StarNet balance before it delivered.',
            fix: 'Add credits under SETTINGS → AI & MODELS to keep going, or split the work into smaller work-items.' };
        if (cacheKnown && Number(ctx.cacheFrac) < COLD_CACHE)
          return { reason, title: 'budget cap on a cold cache',
            cause: 'The run hit its cap with the prompt-cache cold (' + cachePct + '%), so repeated input could not reuse much cache.',
            fix: 'Keep the system prompt + memory fence STABLE so repeated input can reuse cache.' };
        return { reason, title: 'hit the budget cap',
          cause: 'The run reached its envelope before it delivered.',
          fix: 'Raise the budget for this kind of order, or split it into smaller work-items.' };
      case 'error':
        // the run's OWN error, already classified by the caller (FriendlyError over its agent.run.error message):
        // a KNOWN cause — an empty provider wallet, a model the key can't use, a missing key — names its real
        // fix. "send it again, then report it" is wrong there: a resend hits the same wall and the "bug" is the
        // account (2026-10-07: three Anthropic "credit balance is too low" runs became a quest telling the
        // Commander to report StarNet).
        // An OUTSIDE AGENT's failed run (Antigravity): it works with its own tools, so "before doing any work" and "no useful work" are
        // never said of it. Its message is the reason and what had already run, whatever kind the reason was (a spent plan, a sign-in).
        if (ctx.error && ctx.error.msg && (ctx.error.kind === 'outside_agent' || /\bIt had already done: /.test(ctx.error.msg)))
          return { reason, title: 'errored out',
            cause: 'This run on Antigravity did not finish. Anything it had already done stays done.',
            fix: String(ctx.error.msg) };
        if (ctx.error && ctx.error.msg && KNOWN_ERROR_KINDS[ctx.error.kind])
          return { reason, title: 'errored out',
            // Allocation can fail after earlier turns already ran. Do not claim
            // that no work happened, or confuse this with an unexplained timeout.
            cause: ctx.error.kind === 'local_model_memory'
              ? 'The model could not allocate enough memory. A resend alone will not fix that; free memory or use a smaller model first.'
              : ctx.error.kind === 'local_timeout'
                ? 'The local model server stayed silent through the wait. A resend alone will not fix that; check the server or choose a smaller model first.'
              : 'The run stopped before doing any work, for a reason a resend will not fix.',
            fix: String(ctx.error.msg) };
        if (ctx.error && ctx.error.msg && RETRY_ERROR_KINDS[ctx.error.kind])
          return { reason, title: 'errored out',
            cause: 'The run was stopped by a temporary problem outside the task, so a resend in a moment can go through.',
            fix: String(ctx.error.msg) };
        return { reason, title: 'errored out',
          cause: 'The run failed partway, so no useful work was produced.',
          // no "agent log" exists and the cause is often the station's own bug (first-hour walk 2026-09-28): name
          // what a person can actually do — see the failed step, send it again, report it if it repeats.
          fix: 'Open the agent’s RECORD tab to see which step failed, then send the request again. If it fails the same way, copy the diagnostics from the failed reply and report it.' };
      case 'refusal':
        return { reason, title: 'the model refused',
          cause: 'The model declined the task, so no work was produced.',
          fix: 'Rephrase the request, or route this lane to an agent equipped for it.' };
      default:
        return { reason: reason || 'unknown', title: 'unproductive run',
          cause: 'A run ended without a deliverable.',
          fix: 'Review the run and adjust the task or the workstation.' };
    }
  }

  // a single-line summary for a notification/HUD line: "looped without finishing — Tighten the ask…"
  function line(diag) {
    if (!diag) return '';
    return diag.title + ' — ' + diag.fix;
  }

  // a small ring of the most-recent post-mortems (for a reviewable SLAG LOG surface).
  function create(cap) {
    cap = cap > 0 ? (cap | 0) : 20;
    let recent = [];
    function record(reason, ctx) {
      const d = diagnose(reason, ctx);
      // which agent's run died — the maintenance quest needs it to tell when THAT line runs clean again
      if (ctx && ctx.agentId) d.agentId = String(ctx.agentId);
      recent.push(d);
      if (recent.length > cap) recent = recent.slice(-cap);
      return d;
    }
    function reset() { recent = []; }
    return { record, recent: () => recent.slice(), reset };
  }

  return { diagnose, line, create, COLD_CACHE };
});
