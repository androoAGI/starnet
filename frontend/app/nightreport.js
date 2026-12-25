/* STARNET — nightreport.js : the PURE engine for the MORNING REPORT (NS-4).

   THE PROMISE: Andrew must never again wonder "what did you do all night, and if nothing, why?". On the first
   activity after a real absence, the station owes ONE honest digest — the acts it fired AND the honest other half
   (what it DECLINED, and the one plain reason it did nothing at all). This module composes that digest from the
   three truthful-telemetry surfaces the night-shift already serves:

     • GET /api/nightshift/status  → { active, away, beatsUsedToday, leashPerDay, lastBeatAt, nextEligibleAt, binding }
     • GET /api/autonomy/ledger    → recent decisions (source:'nightshift', kind:'act'|'decline'|'note', binding, reason)
     • GET /api/nightshift/drafts  → the acts left on the desk ({ title, archetype, at, body, note })

   EVERY line here maps to one of those provable fields — the report never asserts state the harness can't prove
   (the product's core law). PURE + node-testable, mirroring autonomy.js / autopilot.js: a `NightReport` global in
   the browser, module.exports under node. NO Date.now / Math.random — the report is a deterministic function of the
   three payloads + an explicit `nowMs`. Time formatting takes an explicit tz-offset so LOCAL time is testable. */
'use strict';
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else { root.NightReport = api; }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // The night-shift decision gates, in the order the driver checks them (nightshift.js). Each maps to ONE plain,
  // honest sentence naming why a beat could not fire — so an empty night reads as a reason, never a shrug.
  //   posture: the dial itself forbade acting; present: Andrew was here; the rest are transient runtime gates.
  const BINDING_PHRASE = {
    posture: 'it is set to WAIT or SUGGEST, so it is not allowed to act on its own',
    // "present" confused real users (2026-07-15): "while you're away" read as "while the app is closed". It isn't —
    // away = no clicks/keys for the idle threshold; the app stays open 24/7. Say the actual rule.
    present: 'you were using the station — it waits until you step away (no clicks or keys for a while); the app stays open',
    halt: 'the emergency stop was engaged — press an ON ITS OWN rung in SETTINGS › AUTONOMY, or RESUME AUTOMATION in the top bar, to lift it',
    leash: 'today’s job limit was already used',
    // NS-2 pre-spend readiness: no current grounded aim in the dossier AND no recent run, so a beat could not have
    // reached a model call. Honest about what feeds it — one answer or one task, never "a few" (bug 41b2d015: the bar is
    // grounding, not usage). ONE sentence true in EVERY non-hot state (41b2d015 review): nothing known, only a seed (a
    // quick-setup chip, a thin run, a doc copy), aims past the recency window, or other areas without an aim. It is shown
    // beside readinessText (SETTINGS › AUTONOMY), so it never says "nothing of yours" next to "aims too old to act on".
    readiness: 'the station has no current aim or recent run to ground a job on — tell it in your own words what you want help with now, or run one task',
    // NS-2 pre-spend gates the precheck can also bind on (they flow through statusDecision as bindings):
    budget: 'the spending budget is exhausted — raise the cap or resume to let jobs run',
    // NOT an exhausted budget: spend history is uncertain (usually an interrupted run that never recorded its spend), so
    // a limit the Commander chose can't be checked. Raising the cap or resuming changes nothing; USAGE names
    // the cause and its fix (settle that run, or restart after a failed save).
    'spend-unknown': 'StarNet can’t verify past spending (usually a run that was interrupted before it recorded its spend), so your spending limits can’t be checked — see SETTINGS › USAGE',
    // #89: the provider-less form of the station's ONE no-credential sentence (sidecar/engine-credential.js
    // UNATTENDED_REMEDY, locked equal in test/engine-credential.test.js) — a key saved in a browser page now reaches the
    // station when it is saved, so re-saving it is a real way out, and so is the env var on a headless station.
    'no-provider': 'no runnable provider/model is configured for unattended runs — connect or re-save a provider key under SETTINGS → AI & MODELS (or set its API key variable in the environment that starts StarNet) and pick a model',
    cooldown: 'it wasn’t time for the next job yet',
    concurrency: 'the desk was busy with another run',
    'in-flight': 'a job was still running',
    'precheck-error': 'the station could not verify its budget, provider, or readiness checks, so it stood down safely',
    // a build runs in its bay room, which a saved floor that can’t be proved right now can’t name: held before the job limit is spent
    'routing-held': 'the saved floor can’t be proved right now, so building is held until it is readable',
    'persist-failed': 'the station couldn’t safely record the work, so it stood down',
    // the futile-beat skip (W1.6): the last job only proposed a build still undecided on the desk, and nothing it reads has
    // changed since — held before the job limit is spent (status.waitingOn names the build). It names only what is SURE to
    // lift it (the verdict, an owner run, the goal, the steered priority and the rung are all in sidecar futileBeatFingerprint);
    // never "anything new": a change the fingerprint does not read (a learned interest, a job-limit change) lifts nothing
    'awaiting-verdict': 'it is waiting on your verdict — its last job only proposed a build already waiting on your desk, so it won’t spend another job until you keep or discard that one, message it, or change your goal, priority or autonomy rung',
    'limits-unread': 'your saved spending limits could not be read, so jobs wait until you set them again in SETTINGS › USAGE',
    // the unattended hold (cost fix W3.1): held before the job limit is spent, on the provider's own window reading or on the
    // 24-hour rail of unattended tokens (status.hold names the reading or the count: unattendedHoldPhrase)
    'window-reserve': 'your plan’s usage window is nearly used — the rest is kept for you, so jobs wait until it resets',
    // RESUME is a press of a rung that turns unattended work on (the sidecar resumes the rail only for SMALL JOBS or FREE)
    'unattended-rail': 'unattended work reached its 24-hour limit, so jobs are paused — to go on, press SMALL JOBS or FREE under ON ITS OWN in SETTINGS › AUTONOMY'
  };
  // the same two holds in the station's own numbers (status.hold.why, or a ledger row's detail): the reading, its source and the
  // reset, or the count and how it resumes — in LOCAL time; the plain phrase when the numbers are missing
  function unattendedHoldPhrase(binding, why, tzOffsetMin, keptPct, nowMs) {
    const w = why && typeof why === 'object' ? why : null;
    const pct = w && Number(w.usedPct), at = w && fmtLocalWhen(w.resetsAt, tzOffsetMin, nowMs);
    if (binding === 'window-reserve' && w && w.provider && Number.isFinite(pct) && at) {
      const read = fmtLocalWhen(w.seenAt, tzOffsetMin, nowMs);
      return String(w.provider) + '’s ' + String(w.window || 'usage') + ' window is ' + pct + '% used (read ' + (read ? read + ' ' : '') + 'from the ' + String(w.source || 'provider') + ') — '
        + (Number.isFinite(Number(keptPct)) ? 'the last ' + Number(keptPct) + '%' : 'the rest') + ' is kept for you, so jobs wait until it resets at ' + at;
    }
    const n = w && Number(w.tokens), lim = w && Number(w.limit);
    if (binding === 'unattended-rail' && Number.isFinite(n) && Number.isFinite(lim)) {
      const lifts = fmtLocalWhen(w.liftsAt, tzOffsetMin, nowMs);
      const back = fmtLocalWhen(w.resumed, tzOffsetMin, nowMs);   // the count began when it was turned back on, less than 24 hours ago
      return 'unattended work used ' + shortTokens(n) + ' tokens ' + (back ? 'since it was turned back on at ' + back : 'in the last 24 hours') + ', cached text counted at a tenth (the limit is ' + shortTokens(lim) + '), so jobs are paused' + (lifts ? ' until ' + lifts : '')
        + ' — to go on now, press SMALL JOBS or FREE under ON ITS OWN in SETTINGS › AUTONOMY';
    }
    return BINDING_PHRASE[binding] || bindingPhrase(binding);
  }
  // 2100000 -> '2.1M', 150400 -> '150k' (the weighted tokens the hold and the per-job stat name)
  function shortTokens(n) {
    n = Number(n) || 0;
    return n >= 1e6 ? (Math.round(n / 1e5) / 10) + 'M' : n >= 1e3 ? Math.round(n / 1e3) + 'k' : String(Math.round(n));
  }
  // the same hold, naming the build from status.waitingOn (the live backlog's title); the plain phrase when the status has none
  function awaitingVerdictPhrase(waitingOn) {
    const t = waitingOn && typeof waitingOn.title === 'string' ? waitingOn.title.replace(/\s+/g, ' ').trim().slice(0, 120) : '';
    return t ? 'it is waiting on your verdict on “' + t + '” — its last job only proposed that build again, so it won’t spend another job until you keep or discard it, message it, or change your goal, priority or autonomy rung'
      : BINDING_PHRASE['awaiting-verdict'];
  }

  // a stable, HONEST label for a binding we don't recognise (forward-compat: a new gate name renders as itself,
  // never a fabricated reason). Used by both the report's idle sentence and the panel's decision trail.
  // gates no wall clock clears: until their cause is fixed, NEXT JOB EARLIEST has no honest time to show
  const NO_CLOCK_BINDINGS = new Set(['budget', 'spend-unknown', 'limits-unread', 'no-provider', 'readiness', 'precheck-error', 'routing-held', 'persist-failed', 'awaiting-verdict']);
  function bindingPhrase(binding) {
    if (binding == null || binding === '') return 'nothing is blocking the next job right now';
    return BINDING_PHRASE[binding] || ('held back by the ' + String(binding) + ' gate');
  }

  // ---- LOCAL-TIME formatting (GB-13 timezone honesty) ------------------------------------------------------------
  // Format an epoch-ms as a LOCAL "1:10 AM" clock. tzOffsetMin = minutes to ADD to UTC to reach local (i.e. the
  // NEGATIVE of Date#getTimezoneOffset — the browser store passes -new Date().getTimezoneOffset()). Pure + testable:
  // no Date construction, no ambient zone. 0/invalid ms → '' (a report never prints a fake "12:00 AM" for no data).
  function fmtLocalTime(ms, tzOffsetMin) {
    const n = Number(ms);
    if (!Number.isFinite(n) || n <= 0) return '';
    const off = Number.isFinite(Number(tzOffsetMin)) ? Number(tzOffsetMin) : 0;
    const local = n + off * 60000;
    let mins = Math.floor(local / 60000) % 1440;
    if (mins < 0) mins += 1440;
    let h = Math.floor(mins / 60);
    const m = mins % 60;
    const ampm = h < 12 ? 'AM' : 'PM';
    h = h % 12; if (h === 0) h = 12;
    return h + ':' + (m < 10 ? '0' : '') + m + ' ' + ampm;
  }
  // the same LOCAL clock, with the local date beside it when the moment is not on nowMs's local day ("Nov 12, 1:10 AM"): a weekly
  // window's reset days away must never read as a clock time today. No nowMs: the clock alone.
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function fmtLocalWhen(ms, tzOffsetMin, nowMs) {
    const clock = fmtLocalTime(ms, tzOffsetMin);
    const now = Number(nowMs);
    if (!clock || !Number.isFinite(now) || now <= 0) return clock;
    const off = (Number.isFinite(Number(tzOffsetMin)) ? Number(tzOffsetMin) : 0) * 60000;
    const day = t => Math.floor((t + off) / 86400000);
    if (day(Number(ms)) === day(now)) return clock;
    const d = new Date(Number(ms) + off);   // read in UTC: the offset is already applied (no ambient zone)
    return MONTHS[d.getUTCMonth()] + ' ' + d.getUTCDate() + ', ' + clock;
  }

  // pluralise a count with its noun ("1 beat" / "2 beats"). Pure helper the headline + lines share.
  function plural(n, noun) { return n + ' ' + noun + (n === 1 ? '' : 's'); }

  // THE AWAY RULE, in plain words (clarity fix 2026-07-15): "away" never meant "app closed" — it means no clicks or
  // keys for status.awayAfterMs. Compose the one sentence that kills that misread, with the REAL threshold when the
  // sidecar sends it (truthful telemetry — the number is the exact enforced knob, never a hardcoded guess). An older
  // sidecar without the field still gets the honest rule, just without the number.
  function awayRuleText(status) {
    const ms = status && Number(status.awayAfterMs);
    const mins = (Number.isFinite(ms) && ms > 0) ? Math.round(ms / 60000) : 0;
    const span = mins > 0 ? (mins + ' min without clicks or keys') : 'a stretch without clicks or keys';
    return 'Leave the app running — “away” just means ' + span + '. Autonomy starts by itself once you stop using the station, and stands down the moment you’re back.';
  }

  // ---- report composition ----------------------------------------------------------------------------------------
  // compose({ status, ledger, drafts, awaySince, nowMs, tzOffsetMin }) → the full morning-report view model, or
  // { hasReport:false } when there is genuinely nothing to say (so the caller shows NO beat — never a nag).
  //
  //   status  : GET /api/nightshift/status payload (or null if unreachable)
  //   ledger  : array of ledger entries (already newest-first); we scope to source:'nightshift' + the away window
  //   drafts  : GET /api/nightshift/drafts payload's drafts array
  //   awaySince: ms epoch the away window opened (only decisions after this belong to THIS absence)
  //
  // hasReport is true iff the night shift ACTED (≥1 draft/act) OR DECLINED at least once in this window — i.e. there
  // is a real decision to report. A window with zero night-shift decisions (the shift never even considered a beat,
  // e.g. the dial was off the whole time) → { hasReport:false }: nothing happened AND nothing was suppressed, so
  // there is nothing honest to announce. (The panel still shows the always-on posture; the BEAT stays silent.)
  function compose(input) {
    input = input || {};
    const status = input.status || null;
    const nowMs = Number(input.nowMs) || 0;
    const awaySince = Number(input.awaySince) || 0;
    const tz = input.tzOffsetMin;

    // ledger: only THIS station's night-shift decisions inside the away window, newest-first as given.
    const rawLedger = Array.isArray(input.ledger) ? input.ledger : [];
    const scoped = rawLedger.filter(e => e && e.source === 'nightshift' && Number(e.ts) >= awaySince && e.kind !== 'note');
    const acts = scoped.filter(e => e.kind === 'act');
    const declines = scoped.filter(e => e.kind === 'decline');

    // drafts are the RICHEST act surface (real titles + bodies); they lead. Fall back to ledger acts for a title
    // when the drafts route was unreachable but the ledger recorded the act (honest, never invented).
    const rawDrafts = Array.isArray(input.drafts) ? input.drafts : [];
    const draftList = rawDrafts
      .filter(d => d && Number(d.at) >= awaySince && d.title)
      .map(d => ({ title: String(d.title), at: Number(d.at) || 0, body: String(d.body || ''), note: String(d.note || ''), archetype: d.archetype || '' }));

    const actCount = Math.max(draftList.length, acts.length);
    const declineCount = declines.length;

    // NOTHING to report: no act, no decline in this window. Caller shows no beat.
    if (actCount === 0 && declineCount === 0) return { hasReport: false, actCount: 0, declineCount: 0 };

    // NS-5b: the report LEADS with the declared night FOCUS + its cited evidence, so a wrong guess is visible and
    // correctable ("actually, focus on Y"). Every claim maps to status.focus (truthful telemetry — never invented).
    const focus = (status && status.focus) || input.focus || null;
    let priorityLine = '';
    if (focus && (focus.label || focus.ref)) {
      const why = Array.isArray(focus.why) ? focus.why.filter(Boolean).join('; ') : '';
      priorityLine = 'priority: ' + String(focus.label || focus.ref) + (focus.source === 'steer' ? ' (you steered this)' : '') + (why ? ' — because ' + why : '');
    }

    // headline — "N jobs done, M drafts on your desk" (plain words: a "job" is one small unattended run).
    const headline = actCount > 0
      ? (plural(actCount, 'job') + ' done' + (draftList.length ? ', ' + plural(draftList.length, 'draft') + ' on your desk' : ''))
      : (plural(declineCount, 'job') + ' skipped — nothing landed on your desk');

    // ACT lines: one per draft (real title). If the drafts route was down but the ledger has acts, list the count.
    const actLines = draftList.length
      ? draftList.map(d => '✓ ' + d.title)
      : (acts.length ? [plural(acts.length, 'job') + ' done (drafts unavailable to list)'] : []);

    // DECLINE lines: the honest other half. Group declines by their binding, name the gate + the time of the last
    // occurrence in LOCAL clock ("2 beats skipped — leash spent by 1:10 AM"). Deterministic ordering by binding.
    const byBinding = {};
    for (const d of declines) {
      const b = (d.binding == null || d.binding === '') ? 'unknown' : String(d.binding);
      if (!byBinding[b]) byBinding[b] = { count: 0, lastTs: 0 };
      byBinding[b].count += 1;
      const ts = Number(d.ts) || 0;
      if (ts > byBinding[b].lastTs) byBinding[b].lastTs = ts;
    }
    const declineLines = Object.keys(byBinding).sort().map(b => {
      const g = byBinding[b];
      const when = fmtLocalWhen(g.lastTs, tz, input.nowMs);
      return '— ' + plural(g.count, 'job') + ' skipped: ' + bindingPhrase(b) + (when ? ' (by ' + when + ')' : '');
    });

    // THE "DID NOTHING AND WHY" sentence: only when the shift fired zero acts. Derive the dominant reason from the
    // most-common decline binding in the window; if there were no declines either the current live binding (status)
    // explains it. Always ONE plain sentence, always provable.
    let idleReason = '';
    if (actCount === 0) {
      let dominant = null, best = -1;
      for (const b of Object.keys(byBinding)) { if (byBinding[b].count > best) { best = byBinding[b].count; dominant = b; } }
      const bind = dominant || (status && status.binding) || null;
      idleReason = 'Nothing landed on your desk — ' + bindingPhrase(bind === 'unknown' ? null : bind) + '.';
    }

    return {
      hasReport: true,
      actCount: actCount,
      declineCount: declineCount,
      priorityLine: priorityLine,
      headline: headline,
      actLines: actLines,
      declineLines: declineLines,
      idleReason: idleReason,
      drafts: draftList   // the caller reveals full bodies on "show me"
    };
  }

  // ---- the NIGHT SHIFT PANEL view model (item #2) -----------------------------------------------------------------
  // panelModel({ status, tzOffsetMin, nowMs }) → the honest status surface for the dial panel. Every field maps to a
  // status route field; a null status → an explicit unreachable model (never a fake-zero). No decision-trail here —
  // the panel renders that straight from the ledger rows (see trailLine).
  function panelModel(input) {
    input = input || {};
    const s = input.status;
    const tz = input.tzOffsetMin;
    if (!s || typeof s !== 'object') {
      return { reachable: false, stateText: 'station telemetry unreachable', detail: '' };
    }
    const active = !!s.active;
    const away = !!s.away;
    const used = Number(s.beatsUsedToday) || 0;
    // leashPerDay is null when never configured (the status route sends null, not 0). Number(null)===0 is finite, so
    // guard on the RAW value being a real number before trusting it — a null leash must never render as "used/0".
    const leash = (typeof s.leashPerDay === 'number' && Number.isFinite(s.leashPerDay)) ? s.leashPerDay : null;
    const halted = !!s.halted;
    const leashText = leash == null ? (plural(used, 'job') + ' today') : (used + ' of ' + leash + ' jobs today');
    const now = Number(input.nowMs) > 0 ? Number(input.nowMs) : 0;   // no clock passed: a time reads alone, without its date
    // THE DURABLE E-STOP HALT WINS OVER EVERYTHING (EL-11 FIX 1). status.halted means the shift is stood down
    // until the Commander re-writes the dial (handleAutonomyPosture → clearHalt) — rendering "ACTIVE · standing
    // by / NEXT ELIGIBLE <time>" here affirmatively claimed a run the E-STOP guarantees won't happen. The halted
    // model never shows a next-eligible clock and names WHICH control lifts the halt.
    if (halted) {
      return {
        reachable: true,
        active: active,
        away: away,
        halted: true,
        stateText: '■ HALTED — E-STOP engaged',
        why: 'autonomy is stopped and will not run until you lift the halt — press an ON ITS OWN rung above, or RESUME AUTOMATION in the top bar',
        presence: away ? 'you’re away' : 'you’re present',
        awayRuleText: awayRuleText(s),
        leashText: leashText,
        leashSpent: leash != null && used >= leash,
        lastBeatText: fmtLocalWhen(s.lastBeatAt, tz, now) || 'no job yet',
        nextEligibleText: 'not scheduled — the E-STOP is engaged'
      };
    }
    // STATE: ACTIVE (armed) vs OFF, and the honest WHY when OFF (the live binding names the blocking gate).
    const off = !active;
    const stateText = off ? 'OFF' : (away ? 'ACTIVE · on watch' : 'ACTIVE · standing by');
    // the unattended hold (W3.1): the reading or the count it rests on, from the same precheck the tick runs (status.hold)
    const unattended = (s.binding === 'window-reserve' || s.binding === 'unattended-rail') ? (s.hold && s.hold.binding === s.binding ? s.hold : {}) : null;
    const whyOff = s.binding === 'awaiting-verdict' ? awaitingVerdictPhrase(s.waitingOn)
      : unattended ? unattendedHoldPhrase(s.binding, unattended.why, tz, unattended.keptPct, now)
      : off ? bindingPhrase(s.binding) : (s.binding ? bindingPhrase(s.binding) : bindingPhrase(null));
    const heldUntil = unattended && unattended.why ? fmtLocalWhen(s.binding === 'window-reserve' ? unattended.why.resetsAt : unattended.why.liftsAt, tz, now) : '';
    return {
      reachable: true,
      active: active,
      away: away,
      halted: false,
      stateText: stateText,
      why: whyOff,
      presence: away ? 'you’re away — it can act' : 'you’re at the station — it’s waiting',
      awayRuleText: awayRuleText(s),
      leashText: leashText,
      leashSpent: leash != null && used >= leash,
      lastBeatText: fmtLocalWhen(s.lastBeatAt, tz, now) || 'no job yet',
      // binding 'posture' = the dial is on WAIT / SUGGEST, so NO job will run at any time: a cooldown clock here read as a
      // scheduled job the line under the grid says cannot happen (org pass P09-a). Same rule as the halted model above.
      nextEligibleText: s.binding === 'posture' ? 'not scheduled — ON ITS OWN is set to WAIT or SUGGEST'
        // the cooldown clock does not clear these (sweep/autonomy 2026-10-20): a spent leash refills at the local
        // midnight the station reports, and a budget/provider/readiness gate holds until its cause is fixed
        : s.binding === 'leash' ? ((fmtLocalWhen(s.leashResetsAt, tz, now) ? 'not before ' + fmtLocalWhen(s.leashResetsAt, tz, now) : 'tomorrow') + ' — today’s job limit is used')
        // the unattended hold: the window's own reset, or the rail's re-arm (and when its oldest use rolls off)
        : s.binding === 'window-reserve' ? (heldUntil ? 'not before ' + heldUntil + ' — when the usage window resets' : 'when the usage window resets')
        : s.binding === 'unattended-rail' ? 'when you press SMALL JOBS or FREE' + (heldUntil ? ', or ' + heldUntil : '')
        : NO_CLOCK_BINDINGS.has(String(s.binding || '')) ? 'not scheduled — held until the reason above is fixed'
        : (fmtLocalWhen(s.nextEligibleAt, tz, now) || 'when the next window opens'),
      // W3.1: what one away job spent, weighted (fresh input + cache writes + output + a tenth of cache reads), over its newest jobs; '' until one is recorded
      perJobText: (s.tokensPerBeat && Number(s.tokensPerBeat.tokens) > 0) ? '~' + shortTokens(s.tokensPerBeat.tokens) + ' tokens a job, cached text at a tenth' : '',
      modeText: modeText(s),
      modeWarn: s.buildMode === 'draft' && s.draftReason === 'no-workshop-grant',
      readinessText: readinessText(s.readiness)
    };
  }

  // BUILD-vs-DRAFT honesty (2026-07-13): name which mode the next beat runs in, straight from the status route's
  // buildMode/draftReason (server-proven). An older sidecar without the field → '' (render nothing, never guess).
  function modeText(s) {
    if (!s || (s.buildMode !== 'build' && s.buildMode !== 'draft')) return '';
    if (s.buildMode === 'build') return 'jobs build real deliverables — each arrives as a new session in CREW';
    if (s.draftReason === 'no-workshop-grant') return 'drafts only — the away-workshop grant is off, so jobs can only draft';
    return 'drafts only — to let it build real things while you’re away, set REACH to LOCAL ONLY under FINE-TUNE above';
  }

  // the cold-start explanation behind a 'readiness' stand-down: what the station is missing on EITHER grounding path
  // (your current aims in the dossier, or a recent run). '' when already hot / no detail (an empty line is never invented).
  // THE BAR IS GROUNDING, NOT USAGE (bug 41b2d015, 2026-10-21): it used to read "it knows 2 of 4 areas and has 1 of 4
  // recent runs" — a counter the Commander had to grind before the posture they chose took effect. Hot now means one
  // usable GROUNDED aim (never a seed: a quick-setup chip's canned purpose is not "your aims") OR hotRunsMin recent runs
  // (1), so the line names exactly that, never an area count that no longer gates.
  // goalsStale (the aims on file are past the recency window) is named as such — "doesn't know your aims" would be false.
  // Otherwise it says it has no aim it can ACT on, never that it doesn't know them (41b2d015 review): a seed-only goals
  // area (a quick-setup chip, a thin run, a hand-edited purpose.md) holds words the Commander may well call their aims.
  // The ending names the BAR itself (org pass P09-c: 'until one of those is complete' named nothing that can complete).
  // A NECESSARY condition, never a promise: clearing it does not make it act while the dial is on WAIT / SUGGEST (the
  // 'posture' gate binds first) or while you are at the station — so the line says what it needs, which is
  // true on every surface that shows it (the AUTONOMY panel beside the posture reason, and LAST REPORT with no dial).
  // (g1 P09 final round) it says EITHER one, never read as needing both.
  function readinessText(rd) {
    if (!rd || typeof rd !== 'object' || rd.tier === 'hot') return '';
    const runsBar = Number.isFinite(Number(rd.hotRunsMin)) ? Number(rd.hotRunsMin) : 1;
    const runs = Number(rd.activityCount) || 0;
    const runWord = runsBar === 1 ? 'recent run' : 'recent runs';
    const aims = rd.goalsStale ? 'the aims it has for you are too old to act on' : 'it has no aim it can act on yet';
    return 'still learning you — ' + aims + ' and it has ' + runs + ' of ' + runsBar + ' ' + runWord + '; to act on its own it needs either your current aims or ' + runsBar + ' ' + runWord;
  }

  // THE PLAIN HOLD-BACK REASON (org pass 10-14, call #57): the readout's one sentence for a cold-start station — what
  // happens, never a counter or an unlock ladder. The exact counts stay in readinessText (SETTINGS › AUTONOMY and LAST
  // REPORT). '' when the station is hot / the route sent no detail, exactly when readinessText is ''. It names the one
  // thing that grounds a job (bug 41b2d015) — the awakening asks what you want help with before the away question, so
  // once an answer in the Commander's own words (or a synthesis of them) has synced, the station is hot there and this
  // line stays silent. A quick-setup chip or a thin run lands as a seed, so the line stays — that is the truth. It names
  // the REQUIREMENT, never "once I know what you want" (41b2d015 review): a seed may already say what they want.
  function readinessPlain(rd) {
    if (!readinessText(rd)) return '';
    const runsBar = Number.isFinite(Number(rd.hotRunsMin)) ? Number(rd.hotRunsMin) : 1;
    const runs = runsBar === 1 ? 'one of your runs' : runsBar + ' of your runs';
    return rd.goalsStale
      ? 'I’ll start once you tell me what you want help with now, or I’ve seen ' + runs + '.'
      : 'I’ll start once you tell me in your own words what you want help with, or I’ve seen ' + runs + '.';
  }

  // THE PRESENT-TENSE MODE LINE for the readout (org pass 10-14, call #57): what an away job WILL do, in the agent's
  // own voice, composed only from status fields (buildMode, draftReason, leashPerDay). '' for an older sidecar
  // without buildMode — never a guess. A null leashPerDay drops the number rather than inventing one.
  function modePlain(s) {
    if (!s || (s.buildMode !== 'build' && s.buildMode !== 'draft')) return '';
    if (s.buildMode === 'build') {
      const n = Number(s.leashPerDay);
      const jobs = Number.isFinite(n) && n > 0 ? 'up to ' + plural(n, 'small job') + ' a day' : 'small jobs';
      // (org P09/P31 wire) no ⚒: postureOutlook speaks this in the Dialogue panel, where a symbol glyph falls back to another font
      return 'While you’re away I’ll do ' + jobs + '; each arrives as a new session in CREW.';
    }
    const why = s.draftReason === 'no-workshop-grant' ? ' (the away-workshop grant is off)' : '';
    return 'While you’re away I’ll draft small jobs, not build them' + why + ' — see LAST REPORT in SETTINGS › AUTONOMY.';
  }

  // THE DIAL-RAISE OUTLOOK (NS visibility 2026-07-13): the one honest sentence shown the INSTANT the Commander raises
  // the autonomy dial (the awakening cadence beat / the station panel) — what a beat will ACTUALLY do while they're
  // away (build vs draft) and how far the station still is from being allowed to act (cold-start readiness). Composed
  // straight from a /api/nightshift/status payload via modePlain/readinessPlain, which read the SAME fields (and the
  // same readinessText test) the panel's modeText/readinessText use — so the dial
  // feedback and the panel can never disagree (truthful telemetry). Returns '' when there is nothing honest to add:
  // an unreachable/absent status, OR a fully-hot build-capable station whose only truthful line ('beats BUILD…') the
  // caller may still choose to show. NEVER invents — every clause maps to a status field. Pure + node-testable.
  // PRESENT TENSE (org pass 10-14, call #57): it says what WILL happen — "I’ll do up to 3 small jobs a day; each
  // arrives as a new session in your rail" — never an unlock ladder ("set REACH to…", "reaching either lets it act"). The
  // exact N-of-M readiness counts are not dropped: they stay on readinessText, shown in SETTINGS › AUTONOMY and LAST
  // REPORT. Still composed only from status fields; '' when the status carries nothing to say.
  // NOTHING RUNS UNATTENDED (org pass fix): binding 'posture' is the driver's FIRST gate — the dial is below SMALL
  // JOBS (WAIT / SUGGEST), so no away job or draft ever fires and the night shift never arms. Its buildMode still
  // reads 'draft' (buildsUnattended is false), but promising drafts would be a lie: say nothing.
  function postureOutlook(status) {
    if (!status || typeof status !== 'object') return '';
    if (status.binding === 'posture') return '';
    const mode = modePlain(status);                      // build-vs-draft, straight from status.buildMode/draftReason/leashPerDay
    const ready = readinessPlain(status && status.readiness);   // '' once a hot bar is cleared (nothing to caveat)
    return [mode, ready].filter(Boolean).join(' ');
  }

  // THE UNSEEN-DRAFTS PREDICATE (NS live-session nudge 2026-07-13): the drafts a night-shift beat left on the desk
  // that the Commander has NOT yet been shown — i.e. those stamped AFTER the durable lastSeenDraftAt mark (set when
  // the morning report or the NIGHT SHIFT panel surfaces them). Newest-first order is preserved from the drafts route.
  // Pure: no Date.now — "unseen" is purely (draft.at > lastSeenAt). A missing/invalid stamp (0) → every real draft is
  // unseen (honest: nothing has been surfaced yet). Guards each row so a malformed entry never throws.
  function unseenDrafts(drafts, lastSeenAt) {
    const seen = Number(lastSeenAt) || 0;
    const list = Array.isArray(drafts) ? drafts : [];
    return list.filter(d => d && Number(d.at) > seen && d.title);
  }

  // one decision-trail row for the panel's scrollable ledger: "1:10 AM · declined · leash spent". Pure; a bad row
  // still renders its time + kind (never throws). kindLabel keeps the vocabulary honest (act/decline/note → words).
  // a decline row's reason: the unattended hold names its reading or count from the row's own detail (W3.1), every other gate its phrase
  function declinePhrase(e, tzOffsetMin) {
    return (e.binding === 'window-reserve' || e.binding === 'unattended-rail') ? unattendedHoldPhrase(e.binding, e.detail, tzOffsetMin, undefined, Number(e.ts) || 0)
      : bindingPhrase(e.binding);
  }
  // a note row's words. The ledger holds the station's own code for what happened (index.js recordAutonomy, runNightshiftAct); a person reads
  // this sentence. A code with none here is left out: the row still says when, and names the job when it has a title.
  const NOTE_SAID = {
    focus: 'chose what to work on', 'off-focus': 'left out ideas that do not fit its priority',
    'duplicate-veto': 'left out an idea it already had', 'duplicate-backlog': 'its idea was already on its list, so nothing new was made',
    'queue-refused': 'its idea could not be added to its list', 'source-forgotten': 'dropped it: it was about something you had it forget',
    'no-workshop-grant': 'wrote a draft: it may not build while you are away', 'not-granted': 'it may not build while you are away',
    'workshop-grant:auto': 'ON ITS OWN was turned up, so it may build while you are away', 'posture-revoked': 'stopped: ON ITS OWN was turned down',
    'no-capability': 'no AI model was ready for it', 'no-deliverable': 'the job ended with nothing to show', 'self-rejected': 'its own check turned the result down',
    'routing-held': 'its desk is on hold until you look at it', aborted: 'the job was stopped', 'stood-down': 'the job ended with nothing to show',
    approved: 'you found a result useful', denied: 'you did not find a result useful', built: 'finished a build', delivered: 'left a draft'
  };
  function noteSaid(reason) {
    const code = String(reason || '');
    return Object.prototype.hasOwnProperty.call(NOTE_SAID, code) ? NOTE_SAID[code] : /^not-ready:/.test(code) ? 'it does not know enough about your work yet' : /^error:/.test(code) ? 'the job failed' : '';
  }
  function noteTail(e) {
    if (e.reason === 'unattended-rail:resumed' && e.detail && e.detail.note) return String(e.detail.note);
    const said = noteSaid(e.reason), title = e.detail && String(e.reason) !== 'focus' && e.detail.title, label = e.reason === 'focus' && e.detail && e.detail.label;
    return label ? 'its priority: ' + String(label) : said && title ? String(title) + ': ' + said : said || (title ? String(title) : '');
  }
  function trailLine(entry, tzOffsetMin, nowMs) {
    const e = entry || {};
    const when = fmtLocalWhen(e.ts, tzOffsetMin, nowMs) || '—';
    const kind = e.kind === 'act' ? 'acted' : (e.kind === 'decline' ? 'declined' : 'noted');
    let tail = '';
    if (e.kind === 'decline') tail = declinePhrase(e, tzOffsetMin);
    else if (e.kind === 'act') tail = (e.detail && e.detail.title) ? String(e.detail.title) : (noteSaid(e.reason) || 'started a job');   // the row written as a job starts: what came of it is a row of its own
    else tail = noteTail(e);
    return when + ' · ' + kind + (tail ? ' · ' + tail : '');
  }

  // COLLAPSE the decision trail (clarity fix 2026-07-15). The driver honestly records a decision EVERY tick
  // (~1/min), so a present/leash-bound hour renders as dozens of IDENTICAL "declined · …" rows — which reads as
  // "this feature is broken". Group CONSECUTIVE rows with the same kind+binding+reason into one entry carrying
  // count + the span's first/last ts. Pure, order-preserving (expects newest-first, works either way), truthful:
  // every collapsed row is derived from real ledger rows, nothing is dropped — only summed.
  function collapseTrail(entries) {
    const list = Array.isArray(entries) ? entries : [];
    const out = [];
    for (const e of list) {
      if (!e) continue;
      const prev = out[out.length - 1];
      const sameRun = prev && prev.kind === e.kind && String(prev.binding || '') === String(e.binding || '') &&
        String(prev.reason || '') === String(e.reason || '') && e.kind !== 'act';   // acts are never collapsed (each is real work)
      if (sameRun) {
        prev.count += 1;
        const ts = Number(e.ts) || 0;
        if (ts < prev.spanFromTs || !prev.spanFromTs) prev.spanFromTs = ts;
        if (ts > prev.ts) prev.ts = ts;   // the row keeps the NEWEST ts (what "when" means for a span)
      } else {
        out.push(Object.assign({}, e, { count: 1, spanFromTs: Number(e.ts) || 0 }));
      }
    }
    return out;
  }

  // the display strings for a collapsed trail: a single row renders exactly like trailLine (locked format); a
  // span renders "4:26–4:37 PM · declined ×12 · <reason>" — one line instead of twelve identical ones.
  // nowMs: a row from another day says its date (12-22: "4:26 PM" was yesterday's)
  function trailLines(entries, tzOffsetMin, nowMs) {
    return collapseTrail(entries).map(e => {
      if (!e.count || e.count === 1) return trailLine(e, tzOffsetMin, nowMs);
      const from = fmtLocalWhen(e.spanFromTs, tzOffsetMin, nowMs) || '—';
      const to = fmtLocalWhen(e.ts, tzOffsetMin, nowMs ? e.spanFromTs : 0) || '—';   // a span over midnight names both days
      const kind = e.kind === 'decline' ? 'declined' : (e.kind === 'act' ? 'acted' : 'noted');
      let tail = '';
      if (e.kind === 'decline') tail = declinePhrase(e, tzOffsetMin);
      else tail = noteTail(e);
      return from + '–' + to + ' · ' + kind + ' ×' + e.count + (tail ? ' · ' + tail : '');
    });
  }

  return { compose, panelModel, trailLine, collapseTrail, trailLines, awayRuleText, fmtLocalTime, bindingPhrase, plural, modeText, readinessText, modePlain, readinessPlain, postureOutlook, unseenDrafts, BINDING_PHRASE };
});
