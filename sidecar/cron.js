/* sidecar/cron.js — the PURE cron-math core of the scheduled-routines subsystem (CRON Commit 1).

   The determinism keystone of the whole cron feature: every function here is a pure transform
   over (input, now) — `now` is always a PARAMETER (injected ms epoch), never the wall clock. There
   is NO Date.now / Math.random / setTimeout / fs in this file, so it passes lint-determinism.js and
   is headless-testable exactly like loop.js / permissions.js. The ambient half (the setInterval
   timer, the real now-source, id minting, persistence) lives only in sidecar/index.js — see
   docs/archive/2026-07/CRON_INTEGRATION_PLAN.md §3.1.

   Scope (locked 2026-06-18): `interval`, `once`, and a deterministic 5-field cron subset:
   numeric fields with *, lists, ranges, and steps. It is intentionally not a full croniter port
   (no named months/days, seconds/year fields).

   --- TIMEZONE / DST (G4.1, 2026-06-23) ---------------------------------------------------------
   A `cron` schedule may carry an optional IANA `tz` (e.g. "America/New_York"). When present, cron
   fields are matched on LOCAL WALL-CLOCK time in that zone, so `0 9 * * *` fires at 09:00 LOCAL and
   shifts correctly across DST (09:00 EST = 14:00Z in winter, 09:00 EDT = 13:00Z in summer). The
   matcher stays PURE: `Intl.DateTimeFormat(en-US, { timeZone, ... })` is a pure function of the
   candidate ms + the tz string, so there is NO Date.now/new Date()/Math.random here and this file
   still passes lint-determinism.js. The host's real tz is NOT read from the ambient clock inside
   this module — it is INJECTED as `opts.defaultTz` by the host (sidecar/index.js), so a tz-less
   schedule resolves under a caller-supplied default while the module stays deterministic.

   Default tz = UTC: a tz-less schedule (or tz:'UTC') matches on UTC exactly as before this change —
   no signature break, no behavior change for existing callers/tests. An INVALID IANA tz string is
   REJECTED at parse time (parseSchedule -> null) so a typo can NEVER silently fall back to UTC and
   re-introduce a lie about when a routine fires.

   The two hard DST cases have an EXPLICIT, TESTED policy (test/cron.dst.test.js):
     · NONEXISTENT local time (spring-forward skipped hour — e.g. 02:30 on a US spring-forward day,
       when the local clock jumps 01:59 -> 03:00): fires EXACTLY ONCE at the POST-TRANSITION instant
       (the requested wall time shifted forward across the gap; 02:30 -> 03:30 local). Never silently
       skipped, never double-fired. Implemented by the offset-drift repair branch in nextCronFireAt.
     · AMBIGUOUS local time (fall-back doubled hour — e.g. 01:30 on a US fall-back day, which occurs
       twice): fires EXACTLY ONCE at the FIRST occurrence (the earlier UTC instant). The minute-by-
       minute forward scan naturally returns the first matching instant; advancing strictly after it
       skips the second occurrence, so it never double-fires.
   -----------------------------------------------------------------------------------------------

   --- ONE-SHOT FIRE-CLAIM / at-most-once-within-window (G4.5, 2026-06-23) -----------------------
   A recurring job is protected from a crash-restart double-fire by ADVANCE-BEFORE-RUN: planTick
   emits the advanced nextRunAt and the host persists it BEFORE the run launches, so a restart sees
   the advanced time and does not re-fire. A one-shot (kind:'once') has no "next" fire to advance, so
   it needs the analog: a FIRE-CLAIM. The host stamps a one-shot's `fireClaim` (= the fire-instant ms)
   at fire time and persists it BEFORE launching (cron-store.claimOnceFire). planTick then enforces an
   AT-MOST-ONCE-WITHIN-WINDOW policy on a one-shot:
     · FRESH claim (claim age = now - fireClaim, 0 <= age < maxRunMs): the run is in flight → NOT due,
       suppress re-fire. A crash-restart INSIDE the run window therefore does NOT re-fire the one-shot.
     · NS-0 LEASE HEARTBEAT (2026-07-07): the wall-clock maxRunMs claim ceiling is a FALLBACK; the primary
       liveness signal is `heartbeatAt`, renewed by the driver on every run-progress event. A one-shot whose
       heartbeat is fresher than heartbeatStaleMs (default maxRunMs*2) is provably still running and is NOT
       re-fired NO MATTER how old the claim is — so a legitimately-long research run that outlives maxRunMs
       fires EXACTLY ONCE. A STALE heartbeat (the holder crashed — beats stopped) falls through to the claim
       reclaim, so a genuinely-dead run is still recovered. markRun clears heartbeatAt alongside fireClaim.
     · ZOMBIE claim (age >= maxRunMs AND heartbeat stale/absent): the holder crashed and never settled within
       the lease ceiling → the claim is reclaimed and the one-shot re-fires (it never stays wedged forever).
     · SETTLED (lastRunAt set): permanently ineligible (the pre-existing guard), independent of claim.
   markRun CLEARS fireClaim on EVERY settlement (success / terminal failure / transient failure), so
   the not-due guard suppresses re-fire ONLY while the run is genuinely in flight. A TRANSIENT failure
   clears the claim and re-arms via the normal backoff nextRunAt — it is NOT suppressed by a stale
   claim. `maxRunMs` is injected via opts (the host's lease ceiling); default 8min if absent.
   -----------------------------------------------------------------------------------------------

   Surface (all `now`/`tz` are PARAMETERS — never ambient):
     parseSchedule(str, now, opts?)              -> schedule | null   // opts.tz = optional IANA tz for cron
     nextFireAt(schedule, lastRunIso, now, opts?)-> int ms | null     // opts.defaultTz applied to tz-less cron
     planTick(jobs, now, opts?)                  -> { fire[], skipped[], next[] }   // opts.defaultTz
     dueJobs(jobs, now, opts?)                   -> { fire[], advanced[] }          // opts.defaultTz
     computeGraceMs(schedule, anchor, opts?)     -> int ms

   A `schedule` is one of:
     { kind:'interval', minutes:int, display:str }
     { kind:'once', runAt:int(ms epoch), display:str }
     { kind:'cron', expr:str, fields:{...}, dayOfMonthWildcard:bool, dayOfWeekWildcard:bool,
       tz?:str(IANA), display:str } */
'use strict';
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else { (root.SK = root.SK || {}).cron = api; }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const MIN = 60000, HOUR = 3600000, DAY = 86400000;
  const REWIND_SLACK_MS = 5 * MIN;                 // a time already written down this far past now = the wall clock went backwards
  const CRON_SEARCH_LIMIT_MS = 5 * 366 * DAY;       // enough to cover leap-day schedules
  const UNIT_MS = { s: 1000, m: MIN, h: HOUR, d: DAY };

  // ---- timezone support (pure: Intl.DateTimeFormat is deterministic given the ms epoch + tz) ----

  // true iff `tz` is a usable IANA zone (UTC, or any zone Intl accepts). A typo throws -> false, so
  // an invalid tz is rejected at parse time rather than silently treated as UTC.
  function isValidTz(tz) {
    if (tz == null || tz === '') return true;          // absent tz means "UTC default" — valid
    if (typeof tz !== 'string') return false;
    if (tz === 'UTC') return true;
    try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true; }
    catch (_) { return false; }
  }

  // a tiny per-(tz) formatter cache so a long minute-by-minute scan doesn't rebuild the formatter each step.
  const _fmtCache = Object.create(null);
  function localFmt(tz) {
    const key = tz || 'UTC';
    let f = _fmtCache[key];
    if (!f) {
      f = new Intl.DateTimeFormat('en-US', {
        timeZone: key, hour12: false,
        year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit'
      });
      _fmtCache[key] = f;
    }
    return f;
  }

  // local wall-clock fields of an instant in a tz: { year, month(1-12), day, hour(0-23), minute, minOfDay }.
  // Pure in (ms, tz). `hour:'2-digit', hour12:false` yields "24" at local midnight in some engines — fold to 0.
  function localFieldsOf(ms, tz) {
    const parts = localFmt(tz).formatToParts(ms);
    const g = {};
    for (const p of parts) if (p.type !== 'literal') g[p.type] = p.value;
    let hour = parseInt(g.hour, 10); if (hour === 24) hour = 0;
    const minute = parseInt(g.minute, 10);
    return {
      year: parseInt(g.year, 10),
      month: parseInt(g.month, 10),
      day: parseInt(g.day, 10),
      hour: hour,
      minute: minute,
      minOfDay: hour * 60 + minute
    };
  }

  /* THE SAME FIELDS FOR A SCAN, MINUTE BY MINUTE (12-24). Asking Intl for every minute of a day made one look at SCHEDULES compute for
     ~0.2 s and stopped the whole station meanwhile. Between the first and the last minute of an hour the local clock runs evenly unless
     it was changed in that hour, and then the two ends do not lie 59 minutes apart: that hour (and one over midnight) is asked minute by
     minute as before. Answers exactly what localFieldsOf answers. */
  function minuteReader(tz) {
    let from = NaN, first = null;
    return ms => {
      const hour = Math.floor(ms / HOUR) * HOUR;
      if (hour !== from) {
        const a = localFieldsOf(hour, tz), z = localFieldsOf(hour + 59 * MIN, tz);
        from = hour; first = z.day === a.day && z.minOfDay - a.minOfDay === 59 ? a : null;
      }
      if (!first) return localFieldsOf(ms, tz);
      const minOfDay = first.minOfDay + Math.floor((ms - hour) / MIN);
      return { year: first.year, month: first.month, day: first.day, hour: Math.floor(minOfDay / 60), minute: minOfDay % 60, minOfDay };
    };
  }

  // day-of-week (0=Sun..6=Sat) of an instant in a tz. Pure in (ms, tz).
  const _dowCache = Object.create(null);
  function localDow(ms, tz) {
    const key = tz || 'UTC';
    let f = _dowCache[key];
    if (!f) { f = new Intl.DateTimeFormat('en-US', { timeZone: key, weekday: 'short' }); _dowCache[key] = f; }
    const wd = f.format(ms);
    const idx = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }[wd];
    return idx == null ? new Date(ms).getUTCDay() : idx;
  }

  // resolve the effective tz for a cron schedule: its own tz, else the injected default, else UTC.
  function tzFor(schedule, defaultTz) {
    const t = schedule && schedule.tz != null ? schedule.tz : defaultTz;
    return t == null || t === '' ? 'UTC' : t;
  }

  // normalize a unit token to one of s/m/h/d, or null if unrecognised.
  function normalizeUnit(u) {
    u = String(u || '').toLowerCase();
    if (/^(s|sec|secs|second|seconds)$/.test(u)) return 's';
    if (/^(m|min|mins|minute|minutes)$/.test(u)) return 'm';
    if (/^(h|hr|hrs|hour|hours)$/.test(u)) return 'h';
    if (/^(d|day|days)$/.test(u)) return 'd';
    return null;
  }

  // ms (with an argument — the lint bans only the zero-arg new Date()) -> ISO string. Deterministic in ms.
  function iso(ms) { return new Date(ms).toISOString(); }

  // a compact human label for an interval/duration in ms: prefers whole days/hours, else minutes.
  function humanDuration(ms) {
    const min = Math.round(ms / MIN);
    if (min > 0 && min % 1440 === 0) return (min / 1440) + 'd';
    if (min > 0 && min % 60 === 0) return (min / 60) + 'h';
    return min + 'm';
  }

  // The interval period in ms (0 for non-interval schedules).
  function periodMs(schedule) {
    return schedule && schedule.kind === 'interval' ? schedule.minutes * MIN : 0;
  }

  function parseUInt(s) {
    return /^\d+$/.test(String(s || '')) ? parseInt(s, 10) : NaN;
  }

  function uniqueSorted(values) {
    const seen = Object.create(null), out = [];
    for (const v of values) {
      const k = String(v);
      if (!seen[k]) { seen[k] = true; out.push(v); }
    }
    return out.sort((a, b) => a - b);
  }

  function isFullRange(values, min, max) {
    if (!values || values.length !== (max - min + 1)) return false;
    for (let v = min; v <= max; v++) if (values.indexOf(v) < 0) return false;
    return true;
  }

  function parseCronField(raw, min, max, opts) {
    opts = opts || {};
    const normMin = opts.normMin != null ? opts.normMin : min;
    const normMax = opts.normMax != null ? opts.normMax : max;
    const sevenAsSunday = !!opts.sevenAsSunday;
    const text = String(raw == null ? '' : raw).trim();
    if (!text) return null;
    const values = [];
    const parts = text.split(',');
    for (const part of parts) {
      if (!part) return null;
      const stepBits = part.split('/');
      if (stepBits.length > 2) return null;
      const base = stepBits[0];
      const step = stepBits.length === 2 ? parseUInt(stepBits[1]) : 1;
      if (!step || step <= 0 || isNaN(step)) return null;

      let start, end;
      if (base === '*') {
        start = min; end = max;
      } else if (base.indexOf('-') >= 0) {
        const rangeBits = base.split('-');
        if (rangeBits.length !== 2) return null;
        start = parseUInt(rangeBits[0]); end = parseUInt(rangeBits[1]);
      } else {
        start = parseUInt(base);
        end = stepBits.length === 2 ? max : start;  // "5/10" means 5-max/10
      }
      if (isNaN(start) || isNaN(end) || start < min || end > max || start > end) return null;
      for (let v = start; v <= end; v += step) values.push(sevenAsSunday && v === 7 ? 0 : v);
    }
    const sorted = uniqueSorted(values);
    if (!sorted.length) return null;
    return { values: sorted, wildcard: isFullRange(sorted, normMin, normMax) };
  }

  function parseCronExpression(raw) {
    const expr = String(raw == null ? '' : raw).trim().split(/\s+/).join(' ');
    const parts = expr ? expr.split(/\s+/) : [];
    if (parts.length !== 5) return null;
    const minute = parseCronField(parts[0], 0, 59);
    const hour = parseCronField(parts[1], 0, 23);
    const dayOfMonth = parseCronField(parts[2], 1, 31);
    const month = parseCronField(parts[3], 1, 12);
    const dayOfWeek = parseCronField(parts[4], 0, 7, { sevenAsSunday: true, normMin: 0, normMax: 6 });
    if (!minute || !hour || !dayOfMonth || !month || !dayOfWeek) return null;
    return {
      kind: 'cron',
      expr: expr,
      fields: {
        minute: minute.values,
        hour: hour.values,
        dayOfMonth: dayOfMonth.values,
        month: month.values,
        dayOfWeek: dayOfWeek.values
      },
      dayOfMonthWildcard: dayOfMonth.wildcard,
      dayOfWeekWildcard: dayOfWeek.wildcard,
      display: 'cron ' + expr
    };
  }

  function cronSpec(schedule) {
    if (!schedule || schedule.kind !== 'cron') return null;
    const f = schedule.fields;
    if (f && Array.isArray(f.minute) && Array.isArray(f.hour) && Array.isArray(f.dayOfMonth) &&
      Array.isArray(f.month) && Array.isArray(f.dayOfWeek)) return schedule;
    return parseCronExpression(schedule.expr || '');
  }

  function has(values, value) { return values.indexOf(value) >= 0; }

  /* cronDateOk — can any minute of the LOCAL calendar date holding `ms` match the spec's date fields?
     The single source of the Vixie/croniter day semantics: if both DOM and DOW are restricted, either may
     match; if one is wildcard/full-range, the restricted field controls through ordinary AND matching.
     Used by the matcher below AND by the scan's day-skip (a date this rejects has no matchable minute). */
  function cronDateOk(spec, ms, tz, lf) {
    const f = spec.fields;
    if (!has(f.month, lf.month)) return false;
    const dom = has(f.dayOfMonth, lf.day);
    const dow = has(f.dayOfWeek, localDow(ms, tz));
    if (!spec.dayOfMonthWildcard && !spec.dayOfWeekWildcard) return dom || dow;
    return dom && dow;
  }

  // does the cron spec match the LOCAL wall-clock of `ms` in `tz`? (tz='UTC' reproduces the old UTC match.)
  function cronMatchesSpec(spec, ms, tz, fields) {
    const f = spec.fields;
    const lf = fields || localFieldsOf(ms, tz);
    if (!has(f.minute, lf.minute)) return false;
    if (!has(f.hour, lf.hour)) return false;
    return cronDateOk(spec, ms, tz, lf);
  }

  /* cronDateFeasible — can the spec's date fields EVER name a real calendar date? false only for a
     well-formed but IMPOSSIBLE dom/month combination (e.g. "0 0 30 2 *" — Feb 30, "0 0 31 4 *" — Apr 31).
     Such an expression parses cleanly, matches nothing, and before this check the rejection was produced
     by grinding the ENTIRE bounded search (5y × 366d × 1440min of formatToParts) synchronously — a
     multi-second event-loop stall reachable straight from POST /api/cron[/preview]. Feb 29 stays feasible
     (leap years exist; whether one falls inside the bounded window is the scan's business, not this check's).
     Only the dom-controls case can be infeasible: with both DOM and DOW restricted the day rule is OR, so
     the DOW leg alone can always satisfy some date. */
  const MONTH_MAX_DAY = { 1: 31, 2: 29, 3: 31, 4: 30, 5: 31, 6: 30, 7: 31, 8: 31, 9: 30, 10: 31, 11: 30, 12: 31 };
  function cronDateFeasible(spec) {
    if (spec.dayOfMonthWildcard || !spec.dayOfWeekWildcard) return true;
    const f = spec.fields;
    for (const mo of f.month) {
      const mx = MONTH_MAX_DAY[mo] || 31;
      for (const d of f.dayOfMonth) if (d <= mx) return true;
    }
    return false;
  }

  // does a cron spec match a SYNTHETIC local time (the skipped wall-time inside a spring-forward gap)?
  // Reuses the local calendar date of the post-transition instant `ms` (the gap never crosses a date in
  // the IANA zones we support) but substitutes the skipped hour/minute. dow uses the post-transition dow,
  // which is identical across the gap (the gap is sub-day). Pure: no clock read.
  function cronMatchesLocalHM(spec, ms, tz, hour, minute) {
    const f = spec.fields;
    const lf = localFieldsOf(ms, tz);
    if (!has(f.minute, minute)) return false;
    if (!has(f.hour, hour)) return false;
    if (!has(f.month, lf.month)) return false;
    const dom = has(f.dayOfMonth, lf.day);
    const dow = has(f.dayOfWeek, localDow(ms, tz));
    if (!spec.dayOfMonthWildcard && !spec.dayOfWeekWildcard) return dom || dow;
    return dom && dow;
  }

  /* nextCronFireAt(schedule, anchorMs, tz) — the first instant strictly after the anchor whose LOCAL
     wall-clock (in `tz`) matches the cron fields, scanning minute-by-minute. Two DST subtleties handled
     by an OFFSET-DRIFT detector that watches the local minute-of-day move between adjacent UTC minutes:
       · NONEXISTENT (spring-forward gap): the local clock jumps FORWARD (e.g. 01:59 -> 03:00), so the
         requested wall minute (02:30) never appears in the scan and would be skipped forever. POLICY:
         fire EXACTLY ONCE at the POST-TRANSITION EQUIVALENT — the requested time shifted forward across
         the gap (02:30 -> 03:30). We compute that equivalent and fire when the (real) local clock reaches
         it, so a skipped local time is neither dropped nor doubled.
       · AMBIGUOUS (fall-back repeat): the local clock jumps BACKWARD (e.g. 01:59 EDT -> 01:00 EST), so a
         matching wall minute (01:30) occurs TWICE. POLICY: fire EXACTLY ONCE at the FIRST occurrence. The
         forward scan reaches the first occurrence first; the SECOND occurrence is in a repeated band, which
         we SUPPRESS until the local clock climbs back past the fall-back point (leaving the ambiguous hour).
     tz defaults to UTC, reproducing the original UTC matcher byte-for-byte (no transitions -> no drift). */
  function nextCronFireAt(schedule, anchorMs, tz) {
    const spec = cronSpec(schedule);
    if (!spec) return null;
    if (!cronDateFeasible(spec)) return null;   // an impossible dom/month combo answers in O(fields), not a 2.6M-step scan
    const zone = tz == null || tz === '' ? 'UTC' : tz;
    let t = Math.floor((anchorMs || 0) / MIN) * MIN + MIN;  // strictly after the anchor, minute-granular
    const stop = t + CRON_SEARCH_LIMIT_MS;
    let prev = localFieldsOf(t - MIN, zone);
    // when a fall-back repeats an hour, suppress matches whose local minute-of-day is <= this watermark
    // on the day the repeat began, until the clock climbs past it (we've exited the doubled window).
    let repeatBand = -1, repeatDay = -1;
    /* ANCHOR ALREADY INSIDE THE REPEAT (sweep/autonomy 2026-10-20): the band below is armed only when the scan
       CROSSES the fall-back, so an advance computed from an anchor in the second pass (a late wake at 01:10 EST, a
       transient retry landing there) re-matched the day's 01:30 and fired it twice. If the UTC offset dropped in
       the last 2h (a fall-back; the repeat lasts <= 1h), find the transition minute and pre-arm the same band. */
    if (zone !== 'UTC') {
      const offOf = ms => { const f = localFieldsOf(ms, zone); return Date.UTC(f.year, f.month - 1, f.day, f.hour, f.minute) - Math.floor(ms / MIN) * MIN; };
      let lo = t - MIN - 2 * HOUR, hi = t - MIN;
      const offLo = offOf(lo);
      if (offOf(hi) < offLo) {
        while (hi - lo > MIN) { const mid = lo + Math.floor((hi - lo) / 2 / MIN) * MIN; if (offOf(mid) === offLo) lo = mid; else hi = mid; }
        const before = localFieldsOf(hi - MIN, zone), after = localFieldsOf(hi, zone);
        if (before.day === after.day && before.month === after.month && prev.day === after.day && prev.minOfDay <= before.minOfDay) {
          repeatBand = before.minOfDay; repeatDay = after.year * 10000 + after.month * 100 + after.day;
        }
      }
    }
    const fieldsAt = minuteReader(zone);
    let okDay = '', dateOk = false;   // the date rule hangs on the local day alone: asked once per day
    for (; t <= stop; t += MIN) {
      const lf = fieldsAt(t);
      if (zone !== 'UTC') {
        // A spring-forward gap can straddle LOCAL MIDNIGHT (Havana/Santiago: transition at 00:00, so the
        // clock reads 23:59 -> 01:00 next day). On the raw minute-of-day axis that is 1439 -> 60 and the
        // plain `>` test saw NO gap — a 00:30 routine silently skipped its fire that day, violating this
        // function's own never-skipped policy. Compare on a rollover-adjusted axis instead: when the day
        // changed, the previous minute sits at (minOfDay - 1440) relative to the new day, so the ordinary
        // midnight step (1439 -> 0) reads as -1 -> 0 (no gap) while Havana reads -1 -> 60 (a 60min gap).
        const dayChanged = lf.day !== prev.day || lf.month !== prev.month || lf.year !== prev.year;
        const effPrev = (dayChanged && lf.minOfDay < prev.minOfDay) ? prev.minOfDay - 1440 : prev.minOfDay;
        if (lf.minOfDay > effPrev + 1) {
          // SPRING-FORWARD gap (effPrev+1 .. lf.minOfDay-1 are skipped). Fire any matching skipped
          // wall time at its post-transition equivalent (skipped minute + gap size = this side of the gap).
          const gap = lf.minOfDay - effPrev - 1;
          for (let m = effPrev + 1; m < lf.minOfDay; m++) {
            const hm = ((m % 1440) + 1440) % 1440;   // m < 0 = a pre-midnight minute of the PREVIOUS day
            if (cronMatchesLocalHM(spec, m < 0 ? t - MIN : t, zone, Math.floor(hm / 60) % 24, hm % 60)) {
              return t + (m + gap - lf.minOfDay) * MIN;       // the instant whose local clock reads m+gap
            }
          }
        } else if (lf.minOfDay < prev.minOfDay && lf.day === prev.day) {
          // FALL-BACK repeat began: the hour [lf.minOfDay .. prev.minOfDay] is being replayed this day.
          repeatBand = prev.minOfDay; repeatDay = lf.year * 10000 + lf.month * 100 + lf.day;
        }
        if (repeatBand >= 0) {
          const curDay = lf.year * 10000 + lf.month * 100 + lf.day;
          if (curDay !== repeatDay || lf.minOfDay > repeatBand) { repeatBand = -1; repeatDay = -1; }
        }
      }
      const inRepeat = repeatBand >= 0 && lf.minOfDay <= repeatBand;
      if (!inRepeat && cronMatchesSpec(spec, t, zone, lf)) return t;
      /* DAY-SKIP (perf, bug-sweep 2026-08-28): when this local DATE can never match (wrong month/dom/dow),
         leap toward local midnight instead of grinding ~1440 formatToParts calls through it — a sparse
         schedule ("0 0 29 2 *", monthly grace scans) cost seconds of synchronous event-loop stall. The
         jump UNDERSHOOTS midnight by >= 61 minutes so the day boundary — where the midnight-straddling
         spring-forward gaps (Havana/Santiago) live — is still crossed one minute at a time, exactly as the
         adjacent-minute drift detector above requires. A mid-skip DST transition is invisible by
         construction: `prev` is re-derived at (landing - 1min), so the detector always compares ADJACENT
         minutes, and no skipped minute could have matched (that is the skip's precondition), so no gap-fire
         or repeat-suppression decision is ever lost. Never jump while a fall-back repeat band is armed.
         The worst DST shift is +-1h, so landing stays strictly inside the same local day (1440-61+60 < 1440). */
      const day = lf.year + '-' + lf.month + '-' + lf.day;
      if (day !== okDay) { okDay = day; dateOk = cronDateOk(spec, t, zone, lf); }
      if (repeatBand < 0 && !dateOk) {
        const skip = 1440 - lf.minOfDay - 61;
        if (skip > 1) {
          t += (skip - 1) * MIN;                 // the for-step adds the final minute of the jump
          prev = localFieldsOf(t, zone);         // adjacent-minute baseline at the landing point
          continue;
        }
      }
      prev = lf;
    }
    return null;
  }

  /* isFireable — can this schedule ever PRODUCE a fire time? Kind alone is not enough: a migrated/hand-edited
     record like { kind:'interval', minutes:NaN } or { kind:'cron', expr:'garbage' } passed the old kind-only
     check, so the driver's unfireable-marking (step 1c) never saw it and the routine sat "scheduled" forever —
     and a NaN period flowed into iso(NaN) and threw the WHOLE tick out for every routine in the store. */
  function isFireable(schedule) {
    if (!schedule) return false;
    if (schedule.kind === 'once') return isFinite(onceAt(schedule));
    if (schedule.kind === 'interval') { const p = periodMs(schedule); return isFinite(p) && p > 0; }
    if (schedule.kind === 'cron') {
      const spec = cronSpec(schedule);
      return spec != null && cronDateFeasible(spec);   // an impossible dom/month combo can never fire — visible, not idle-forever
    }
    return false;
  }

  // a one-off's own date in ms (NaN when it has none): an old save may hold it as text
  function onceAt(schedule) { const at = schedule && schedule.runAt; return typeof at === 'number' ? at : Date.parse(at); }

  function isRecurring(schedule) {
    return !!(schedule && (schedule.kind === 'interval' || schedule.kind === 'cron'));
  }

  function nextRecurringAt(schedule, now, defaultTz) {
    if (!schedule) return null;
    if (schedule.kind === 'interval') return now + periodMs(schedule);
    if (schedule.kind === 'cron') return nextCronFireAt(schedule, now, tzFor(schedule, defaultTz));
    return null;
  }

  /* ---- PLAIN-ENGLISH SCHEDULES (routine reliability, 2026-10-01) -------------------------------------------
     Models (and people typing into CUSTOM) say "every day at 7am", "weekdays at 9", "mondays and thursdays at
     8pm", "the 1st of every month at 8am", "tomorrow at 9am". The parser used to accept only intervals, ISO and
     5-field cron, so those were refused and a live run burned three failed routine.create calls before retrying
     in cron. englishSchedule() turns the common shapes into the SAME stored forms (a cron expression, an
     interval, or a one-shot instant) — nothing new is stored, and anything it cannot read exactly still
     returns null (refused loudly), never a guessed time. Pure: `now` + tz are injected. */
  const DOW_WORDS = [
    [/\bsun(?:day)?s?\b/, 0], [/\bmon(?:day)?s?\b/, 1], [/\btue(?:s(?:day)?)?s?\b/, 2], [/\bwed(?:nesday)?s?\b/, 3],
    [/\bthu(?:r(?:s(?:day)?)?)?s?\b/, 4], [/\bfri(?:day)?s?\b/, 5], [/\bsat(?:urday)?s?\b/, 6]
  ];
  const ORD_WORDS = { first: 1, second: 2, third: 3, fourth: 4, fifth: 5, tenth: 10, fifteenth: 15, twentieth: 20 };
  const MONTH_WORD = /\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b/i;
  const ZONE_WORD = /\b(?:utc|gmt|[ecmp][sd]?t|cest|cet|bst|ist|jst|aes?t|eastern|central|pacific|mountain)\b/i;
  /* WHAT IS LEFT UNREAD (12-24). A phrase is saved only when no word left over could change WHEN. Where both the day and the clock time
     were read, that is a number, a date, a day, a zone, a place, a condition ... (WHEN_WORD): "remind me tomorrow at 9am" is read, "tomorrow
     at 9am if it rains" is not. Where only one of them was read, the word left over may be the other one ("9am demain", "every day at
     sunrise"), so there only words known to say nothing about time pass (CALM_WORD). */
  const CALM_WORD = /^(?:at|on|by|the|this|next|in|of|and|a|an|to|for|once|only|just|please|pls|around|about|my|your|our|local|time|start|run|runs|remind|send|do|it|me|us|check|task|job|one|single|all|o|clock|sharp|exactly|precisely|approximately|approx|roughly|ish|every|each|coming)$/;
  const WHEN_WORD = new RegExp('^(?:' + [
    'two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|half|quarter|couple|few|several|dozen',
    'first|second|third|fourth|fifth|last|final|other|alternate|alternating|odd|even|twice|thrice|times|repeat|repeats|repeating|repeatedly|recurring|again',
    'secs?|seconds|mins?|minutes?|hours?|hrs?|days?|dai?ly|nightly|hourly|weeks?|weekly|wks?|months?|monthly|years?|yearly|yrs?|weekends?|weekdays?|workdays?|fortnights?|business|working|every|each',
    'after|before|from|since|until|till?|between|through|throughout|thru|past|ago|away|hence|within|during|except|excluding|but|not|never|no|without|unless|if|when|whenever|while|soon|sooner|earlier|now|or|nor|than|instead|skip|skipping|following|previous|starting|beginning|ending|ends?|stop|stops|stopping',
    'yesterday|today|tonight|tomorrow|noon|midnight|morning|afternoon|evening|night|am|pm|eve|holidays?|christmas|xmas|easter|thanksgiving|halloween|birthday|sunrise|sunset|dawn|dusk',
    '(?:sun|mon|tues?|wed(?:s|nes)?|thu(?:rs?)?|fri|sat(?:ur)?)(?:days?)?|(?:jan|feb|mar|apr|may|jun|jul|aug|sept?|oct|nov|dec)[a-z]*|zulu|z|msk|sgt|hkt|sast|brt|eet|eest|wet|nz[sd]t|a[ck][sd]t|hst|wib'
  ].join('|') + ')$');
  // a place says whose clock is meant, and only the station's own is stored: every zone's city, and the usual ones no zone is named after
  let placeWord = null;
  function namesPlace(rest) {
    if (!placeWord) {
      const cities = (typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : []).map(z => z.split('/').pop().replace(/_/g, ' ').toLowerCase()).filter(c => !/^(?:wake|center|troll|reunion)$/.test(c));
      placeWord = new RegExp('(?:^| )(?:' + cities.concat('boston|san francisco|seattle|miami|atlanta|dallas|houston|washington|austin|california|texas|florida|mumbai|delhi|bangalore|beijing|munich|hamburg|frankfurt|barcelona|milan|geneva|manchester|edinburgh|uk|usa|england|britain|scotland|ireland|germany|france|spain|italy|poland|india|china|japan|korea|australia|canada|mexico|brazil|europe|asia'.split('|')).join('|') + ')(?= |$)');
    }
    return placeWord.test(rest);
  }
  // may the phrase be saved with these words unread? all: the day and the clock time were both read
  function harmless(rest, all) {
    const words = (rest.match(/[\p{L}\p{M}\p{N}]+/gu) || []), text = words.join(' ');
    if (!all) return words.every(w => CALM_WORD.test(w));
    if (words.some(w => /\p{N}/u.test(w) || WHEN_WORD.test(w)) || namesPlace(text)) return false;
    return !(text.match(/\S+ time\b/g) || []).some(x => !CALM_WORD.test(x.split(' ')[0])) && !/\bin (?!the\b|an?\b)\S/.test(text);   // "german time", "in kyoto"
  }

  // CLOCK TIMES AS PEOPLE WRITE THEM become "9:30am" or "14:30": 14.30 · 2.15pm · 14h30 · 17h · 0900 · 9 o'clock · @ 9am · at seven. Only what can be
  // nothing else: "15.01" without "at" may be a date, "2h" after "in" or "every" is a length. What stays as it was is left over, and refused.
  const HOUR_NAMES = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
  const HOUR_NAME = '(' + HOUR_NAMES.join('|') + ')', NOT_LENGTH = '(?<!\\b(?:every|in|for|after|before|next|within|than|last) )';
  const RE_HOUR_AT = new RegExp('\\bat ' + HOUR_NAME + "\\b(?= ?(?:am|pm|o'?clock|in the|at night|on |every|each|tomorrow|today|tonight|sharp|daily|week|$))", 'g');
  const RE_HOUR_AP = new RegExp('\\b' + HOUR_NAME + " ?(am|pm|o'?clock)\\b", 'g');
  const RE_H_MIN = new RegExp(NOT_LENGTH + '(?<![\\d.:])\\b(\\d{1,2})h([0-5]\\d)\\b', 'g'), RE_H = new RegExp(NOT_LENGTH + '(?<![\\d.:])\\b(\\d\\d) ?h\\b', 'g');
  const RE_FOUR = new RegExp(NOT_LENGTH + '(?<![\\d.:/-])\\b(at )?([01]\\d|2[0-3])([0-5]\\d)( ?(?:h|hrs?|hours|uhr))?\\b(?![.:/-]\\d| ?(?:m|mins?|minutes?|s|secs?|seconds?|days?|weeks?)\\b)', 'g');
  function plainTimes(s) {
    const n = w => String(HOUR_NAMES.indexOf(w) + 1);
    return s.replace(/\b(\d{1,2}(?:[:.]\d{2})?) ?([ap])\.? ?m\b\.?/g, '$1$2m')
      .replace(/@ ?(?=\d)/g, ' at ').replace(/\bat at\b/g, 'at')
      .replace(RE_HOUR_AP, (x, w, u) => n(w) + (u[0] === 'o' ? " o'clock" : u)).replace(RE_HOUR_AT, (x, w) => 'at ' + n(w))
      .replace(/\b(?:at )?(\d{1,2}(?::\d{2})?) ?o'?clock\b/g, 'at $1').replace(/(\d) (?=(?:am|pm)\b)/g, '$1')
      .replace(/\b(?:(?:12|twelve) )?(?:noon|midday)\b/g, '12:00pm').replace(/\b(?:(?:12|twelve) )?midnight\b/g, '12:00am')
      .replace(/(?<![\d.:/-])\b(at )?(\d{1,2})\.(\d{2})(am|pm)?(?![\d.:/-]|(?!h\b|hrs?\b|hours|uhr)\w)/g, (x, at, h, m, ap) => at || ap || +m > 12 || +m === 0 ? (at || '') + h + ':' + m + (ap || '') : x)
      .replace(/\b(\d{1,2})([0-5]\d)(am|pm)\b/g, '$1:$2$3').replace(RE_H_MIN, '$1:$2').replace(RE_H, '$1:00')
      .replace(RE_FOUR, (x, at, h, m, u) => at || u || +h < 19 ? (at || '') + h + ':' + m : x)
      .replace(/\b(\d{1,2}:\d{2}):00\b/g, '$1').replace(/(\d{1,2}:\d{2}) ?(?:h|hrs?|hours|uhr)\b/g, '$1').replace(/\b(?:at )?(\d{1,2}) uhr\b/g, 'at $1').replace(/\bat (\d{1,2}) ?(?:hrs?|hours|h)\b/g, 'at $1').replace(/(:\d{2}),(?=\d)/g, '$1 ')
      .replace(/(?<!\b(?:at|every) )(?<![\d.:/-])\b(\d{1,2}) (?=in the (?:morning|afternoon|evening)\b|at night\b)/g, 'at $1 ').replace(/\s+/g, ' ');
  }
  // a lone hour first or last beside the day: "tomorrow 9", "9 every day", "mon-fri 9". Not "monday 9" or "monthly 9", which may be the 9th
  function loneHour(s) {
    if (/\bat \d|\d:\d|\d[ap]m\b/.test(s) || (/\bmonth/.test(s) && !/\d(?:st|nd|rd|th)\b|\bfirst\b/.test(s))) return s;
    const on = englishDays(s);
    if (!/\b(?:every|daily|weekly|monthly|of the month|tomorrow|today|tonight|this evening|(?:sun|mon|tues|wednes|thurs|fri|satur)days)\b/.test(s) && !(on && (on.range || on.names > 1))) return s;
    return s.replace(/^ (\d{1,2}) (?=[a-z])(?!(?:of|and|to|or|x|times?|days?|weeks?|hours?|hrs?|h|min|mins|minutes?|m|d|w)\b)/, ' at $1 ')
      .replace(/([a-z]+) (\d{1,2}) $/, (x, w, h) => /^(?:and|to|or|x|on|the|of|by|every|between|from|until|till?|for|in|after|before|next|last|times)$/.test(w) ? x : w + ' at ' + h + ' ');
  }
  const PART_OF_DAY = { morning: 9, afternoon: 14, evening: 18, night: 21, tonight: 21 };
  // an hour without am or pm, in a named part of the day: the hour of the clock, or null where it is not in it ("every evening at 2")
  function hourIn(pod, h) {
    if (h === 0 || h > 12 || !pod) return h;
    if (pod === 'morning') return h === 12 ? null : h;
    if (pod === 'afternoon') return h === 12 ? 12 : h < 8 ? h + 12 : null;
    if (pod === 'evening') return h > 3 && h < 12 ? h + 12 : null;
    return h === 12 ? 0 : h < 5 ? h : h + 12;                 // night at 12 is midnight, at 2 it is 2 in the night
  }
  // every "at <hour>" / "<hour>am|pm" / "HH:MM" in order, and the words without them; null where one of them is no time of day
  function englishTimes(s, pod) {
    const times = []; let bad = false;
    const rest = s.replace(/(\bat )?(?<![\d.:]|\d[-–,])\b(\d{1,2})(?::(\d{2}))?(am|pm)?(?![\w:.]|[-–]\d)/g, (x, at, hh, mm, ap) => {
      if (!at && !mm && !ap) return x;                        // a bare number ("every 2 hours", "15th") is not a time
      let h = parseInt(hh, 10); const min = mm ? parseInt(mm, 10) : 0;
      if (h > 23 || min > 59 || (ap === 'am' && h > 12) || (ap === 'pm' && h === 0)) bad = true;
      if (ap === 'pm' && h < 12) h += 12; else if (ap === 'am' && h === 12) h = 0; else if (!ap) h = hourIn(pod, h);
      if (h == null) bad = true;
      times.push({ h: h, m: min, said: !!ap || parseInt(hh, 10) > 12 });
      return ' \u0001 ';
    });
    return bad ? null : { times: times, rest: rest.replace(/\s+/g, ' ') };
  }
  const DAY3 = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };
  const DAY_END = '(sun|mon|tue|wed|thu|fri|sat)(?:s|day|sday|nesday|r|rs|rsday|urday)?s?', RE_RANGE = new RegExp('\\b' + DAY_END + ' ?(?:-|–|—|to|through|thru) ?' + DAY_END + '\\b', 'g');
  // the days of the week in the words, and the words without them. A RANGE ("monday-friday", "tue to thu") is every day in it, and what is
  // named beside it counts too ("weekdays and saturday"); null for a range from a day to itself
  function englishDays(s) {
    const days = new Set(); let names = 0, range = false, bad = false;
    let rest = s.replace(RE_RANGE, (x, a, b) => { range = true; if (a === b) bad = true; else for (let d = DAY3[a]; ; d = (d + 1) % 7) { days.add(d); if (d === DAY3[b]) break; } return ' '; })
      .replace(/\bweekdays?\b/g, () => { range = true; [1, 2, 3, 4, 5].forEach(d => days.add(d)); return ' '; })
      .replace(/\bweekends?\b/g, () => { range = true; days.add(0); days.add(6); return ' '; });
    for (const [re, d] of DOW_WORDS) rest = rest.replace(new RegExp(re.source, 'g'), () => { if (!days.has(d) || !range) names++; days.add(d); return ' '; });
    return bad ? null : { days: Array.from(days).sort((x, y) => x - y), names: names, range: range, rest: rest };
  }
  const PODS = /\b(morning|afternoon|evening|night|tonight)s?\b/g;
  function plainWords(raw) {
    const s = ' ' + String(raw || '').toLowerCase().replace(/[’`]/g, "'").replace(/[()"“”]/g, ' ').replace(/\b([ap])\.m\.?/g, '$1m').replace(/[.,;!?]+(\s|$)/g, ' ').replace(/\s+/g, ' ').trim() + ' ';
    return plainTimes(s.replace(/\beach\b/g, 'every').replace(/\beveryday\b/g, 'every day').replace(/\bnightly\b/g, 'every night').replace(/\bfirst thing\b|\bor so\b/g, ' ').replace(/(\d|am|pm) ?-?ish\b/g, '$1')
      .replace(/\btwice (?:a day|daily|every day)\b/g, 'every day twice').replace(/\s+/g, ' '));
  }
  function englishSchedule(raw) {
    if (/^\s*\d+h\d+\s*$/i.test(raw)) return null;          // "2h30" alone is as much a length as a time
    const s = loneHour(plainWords(raw));
    if (/ @/.test(s)) return null;                             // cron's own "@daily" is midnight, "daily" here is 9 in the morning
    // every-other-week has no cron form; refuse it rather than silently firing weekly ("every other monday"
    // otherwise matches the Monday rule below). Twice a month is offered as "the 1st and 15th of every month".
    // any "every N weeks" with N >= 2 (QA 2026-10-02: "every 6 weeks on mondays at 9am" saved WEEKLY)
    if (/\bevery other\b|\bbi-?weekly\b|\bfortnight(?:ly)?\b|\bevery (?:[2-9]|[1-9]\d+|two|three|four|five|six|seven|eight|nine|ten) weeks\b|\btwice a month\b/.test(s)) return null;
    // More shapes the rules below would quietly turn into a DIFFERENT schedule than the words the Commander
    // approves on the card (sweep 2026-10-01) — refuse them all, never guess:
    //   "every day except sunday at 9am" saved Sundays ONLY · "every 2 days at 9am" / "every year on jan 1" /
    //   "every quarter" saved DAILY · "the first monday of every month" saved the 1st (or every Monday) ·
    //   "the last friday of every month" saved the 1st · "9am on the 15th" saved a one-shot tomorrow.
    if (/\b(?:except|excluding|but not|other than|apart from)\b/.test(s)) return null;
    if (/\bevery (?:[2-9]|[1-9]\d+|two|three|four|five|six|seven|ten) days?\b/.test(s)) return null;
    // ANY count of weeks or days but one has no cron form (sweep 2026-10-02: "every few weeks" / "every few days" saved DAILY,
    // "every twelve weeks on monday" / "every second week" / "every 2 wks" / "every 3 week" saved WEEKLY)
    if (/\bevery (?:[2-9]|[1-9]\d+|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|few|several|couple(?: of)?|second|third|fourth|fifth|sixth) (?:weeks?|wks?|days?)\b/.test(s)) return null;
    if (/\b(?:years?|yearly|annual(?:ly)?|quarters?|quarterly)\b/.test(s)) return null;
    if (/\b(?:first|second|third|fourth|fifth|last|[1-5](?:st|nd|rd|th))\s+(?:sun|mon|tue|wed|thu|fri|sat)/.test(s)) return null;
    if (/\blast\b/.test(s) && /\bmonth/.test(s)) return null;
    // a month, a year or a time zone has no place in what is stored: "every january 15 at 9am"
    // saved every day at 9, "9am PST" saved the station's own 9 (12-24)
    if (MONTH_WORD.test(s) || ZONE_WORD.test(s) || /\b\d{4}\b/.test(s)) return null;
    // a day-of-month with no month in the words has no safe reading (QA 2026-10-02: "every 15th at 9am" saved DAILY)
    if (/\b\d{1,2}(?:st|nd|rd|th)\b/.test(s) && !/\bmonth/.test(s)) return null;
    const pods = Array.from(new Set((s.match(PODS) || []).map(w => w.replace(/s$/, '').replace('tonight', 'night'))));
    const lateDay = pods.length === 2 && !pods.includes('morning') && !pods.includes('afternoon');   // "tonight at 7 in the evening"
    const pod = pods.length === 1 ? pods[0] : lateDay ? 'evening' : null;

    // "every N minutes|hours between A and B" (optionally on some days) -> a stepped cron window
    let m = s.match(/\bevery (\d+) ?(minutes?|mins?|hours?|hrs?)\b(.*?)\b(?:between|from) (\d{1,2})(?::00)? ?(am|pm)? (?:and|to|-|until) (\d{1,2})(?::00)? ?(am|pm)?(?![\d:])/);
    if (m) {
      const n = parseInt(m[1], 10), unitH = /^h/.test(m[2]);
      let a = parseInt(m[4], 10), b = parseInt(m[6], 10);
      if (m[5] === 'pm' && a < 12) a += 12; if (m[7] === 'pm' && b < 12) b += 12;
      if ((m[5] === 'am' && a === 12) || (m[7] === 'am' && b === 12)) return null;   // to midnight is no hour of the same day
      if (!m[7] && b < a && b < 12) b += 12;                 // "between 9 and 5" -> 9..17
      if (!(n > 0) || a > 23 || b > 23 || b < a) return null;
      const on = englishDays(s.replace(m[0], () => ' ' + m[3] + ' '));
      if (!on || !harmless(on.rest.replace(/\bevery(?: day)?\b|\bdaily\b/g, ' '), true)) return null;
      const dow = on.days.join() === '1,2,3,4,5' ? '1-5' : on.days.join() || '*';
      if (unitH) return { cron: '0 ' + a + '-' + b + '/' + n + ' * * ' + dow };
      if (n >= 60 || 60 % n !== 0) return null;
      return { cron: '*/' + n + ' ' + a + '-' + Math.max(a, b - 1) + ' * * ' + dow };
    }
    if (/^ ?(hourly|every hour)\s*$/.test(s)) return { interval: 60 };
    // a schedule with an END or a START ("until friday", "starting monday", "for a week") has no cron form: it was saved
    // as the named day alone ("every day at 9am until friday" → Fridays only) or as forever — refuse (sweep 2026-10-02)
    if (/\buntil\b|\bstarting\b|\bbeginning\b|\bfrom (?:next |this )?(?:sun|mon|tue|wed|thu|fri|sat)|\bfor (?:a|an|one|two|three|\d+) (?:day|week|month|year)s?\b/.test(s)) return null;

    const read = englishTimes(s, pod);
    if (read == null) return null;
    const times = read.times, hours = Array.from(new Set(times.map(t => t.h)));
    const words = times.length === 1 ? read.rest.replace(/\bfrom (?=\u0001(?! (?:to|till?|until|-|–)))/, '') : hours.length === 2 ? read.rest.replace(/\btwice /, '') : read.rest;
    if (!times.length && /\bevery (\d+ )?(minutes?|mins?|hours?|hrs?|days?)\b/.test(s) && !/\bat\b/.test(s)) return null;   // plain intervals are step 1's job
    if (times.some(t => t.m !== times[0].m)) return null;     // "9:15 and 5:40" is not one cron line
    if (pods.length > 1 && !(lateDay && times.length === 1) && !(times.length > 1 && times.every(t => t.said))) return null;   // "every morning and evening at 8" saved the morning
    // "mondays at 9am and fridays at 5pm" is two schedules: it saved both hours on both days
    const order = (words.match(/\u0001|\b(?:weekdays?|weekends?|(?:sun|mon|tues?|wed(?:nes)?|thu(?:rs?)?|fri|sat(?:ur)?)(?:days?)?)\b/g) || []).map(w => w === '\u0001' ? 'T' : 'D').join('');
    if (hours.length > 1 && (/DT+D|TD+T/.test(order) || (/D/.test(order) && /\bevery day\b|\bdaily\b/.test(words) && !englishDays(words).range))) return null;
    const hour = times.length ? hours.join(',') : String(pod != null ? PART_OF_DAY[pod] : 9);
    const minute = times.length ? String(times[0].m) : '0', timed = times.length > 0;
    const lateNight = pod === 'night' && times.some(t => t.h < 5);   // "friday night at 1" is on Saturday
    const left = w => w.replace(/\u0001/g, ' ').replace(PODS, ' ');

    // one-shots: tomorrow / today / tonight / next <day> / on <day> / <time> <day> (singular, no "every")
    const every = /\bevery\b|\bof (?:the|each) month\b|\bdaily\b|\bweekly\b|\bmonthly\b|\bweekdays\b|\bweekends\b|\b(mon|tues|wednes|thurs|fri|satur|sun)days\b/.test(s);
    if (!every) {
      const on = englishDays(words); if (!on) return null;
      const several = on.range || on.names > 1, day = !several && on.names ? on.days[0] : null, first = /^ ?\u0001/.test(words);
      const once = (o, gone, all) => several || times.length > 1 || !harmless(left(on.rest.replace(gone, ' ')), all) ? null : Object.assign({ hour: parseInt(hour, 10), minute: parseInt(minute, 10) }, o);
      if (/\btomorrow\b/.test(s)) return lateNight ? null : once({ onceDayOffset: 1, sameDow: day }, /\btomorrow\b/, timed);
      if (/\b(today|tonight|this (morning|afternoon|evening))\b/.test(s)) return once({ onceDayOffset: 0, sameDow: day }, pod ? /\blater\b|\btoday\b/g : /\btoday\b/, timed);
      if (day != null && /\bnext week\b/.test(s)) return lateNight ? null : once({ onceDow: day, nextWeek: true }, /\bnext week\b/, timed);
      if (on.days.length && (/\b(next|this|coming)\b/.test(s) || (/\bon\b/.test(s) && !on.range))) return lateNight ? null : once({ onceDow: day, today: /\bthis (?:sun|mon|tue|wed|thu|fri|sat)/.test(s) }, /\bcoming\b/, timed);
      if (first && day != null) return lateNight ? null : once({ onceDow: day }, /$/, true);   // "9am monday" saved the next 9 o'clock
      if (times.length === 1 && !on.days.length && !several && !/\b(?:mornings|afternoons|evenings|nights)\b/.test(s)) {
        // "at 5pm to leave": what it is for says no day, unless one of its words does
        const why = (left(on.rest).match(/ to (?!the ).+$/) || [''])[0];
        if (why && !harmless(why, true)) return null;
        return harmless(left(on.rest).replace(why, ' '), false) ? { hour: hours[0], minute: times[0].m, onceDayOffset: 0, rollToTomorrow: true } : null;
      }
    }

    // two dates a month: "the 1st and 15th of every month"
    const rest = r => { const on = englishDays(r); return !!on && !on.days.length && !lateNight && harmless(left(r).replace(/\bevery\b/g, ' '), timed); };
    m = words.match(/\b(\d{1,2})(?:st|nd|rd|th)? and (?:the )?(\d{1,2})(?:st|nd|rd|th)? of (?:every|the|each) month\b/);
    if (m) {
      const a = parseInt(m[1], 10), b = parseInt(m[2], 10);
      if (!(a >= 1 && a <= 31 && b >= 1 && b <= 31) || a === b || !rest(words.replace(m[0], ' '))) return null;
      return { cron: minute + ' ' + hour + ' ' + Math.min(a, b) + ',' + Math.max(a, b) + ' * *' };
    }
    // monthly: "1st of every month", "on the 15th of the month", "first day of each month", "monthly on the 3rd"
    m = words.match(/\b(?:on )?(?:the )?(\d{1,2})(?:st|nd|rd|th)?(?: day)? of (?:every|the|each) month\b/) ||
      words.match(/\bmonthly on the (\d{1,2})(?:st|nd|rd|th)?\b/) || words.match(/\bevery month on the (\d{1,2})(?:st|nd|rd|th)?\b/);
    const ordWord = words.match(/\b(first|second|third|fourth|fifth|tenth|fifteenth|twentieth)(?: day)? of (?:every|the|each) month\b/);
    if (m || ordWord || /\bmonthly\b|\bevery month\b/.test(words)) {
      if (/\blast day\b/.test(s)) return null;               // cron has no "last day of month"; refuse, never guess
      const dom = m ? parseInt(m[1], 10) : ordWord ? ORD_WORDS[ordWord[1]] : 1;
      if (!(dom >= 1 && dom <= 31)) return null;
      // what is left ("the 15th monthly", "the 1st, 10th and 20th of every month") was dropped without a word
      if (!rest((m || ordWord ? words.replace((m || ordWord)[0], ' ') : words).replace(/\bmonthly\b|\bevery month\b/g, ' '))) return null;
      return { cron: minute + ' ' + hour + ' ' + dom + ' * *' };
    }

    // weekly shapes
    const on = englishDays(words); if (!on) return null;
    const daily = /\bevery (?:single )?(?:day|morning|afternoon|evening|night)\b|\bdaily\b|\bevery \u0001/.test(words), weekly = /\bweekly\b|\bevery week\b/.test(words);
    const unread = left(on.rest.replace(/\bevery (?:single |1 |one )?(?:day|week|morning|afternoon|evening|night)s?\b|\bdaily\b|\bweekly\b|\bevery\b/g, ' '));
    if (on.days.length) {
      if (!harmless(unread, timed)) return null;
      let days = on.days;
      if (lateNight && !daily) {
        if (!/day nights?\b|\b(?:sun|mon|tue|wed|thu|fri|sat) nights?\b/.test(s) || times.some(t => t.h >= 5)) return null;
        days = days.map(d => (d + 1) % 7).sort((x, y) => x - y);
      }
      return { cron: minute + ' ' + hour + ' * * ' + days.join(',') };
    }
    if (weekly) return harmless(unread, false) ? { cron: minute + ' ' + hour + ' * * 1' } : null;
    if (daily) return harmless(unread, timed) ? { cron: minute + ' ' + hour + ' * * *' } : null;
    // "every" and a time, and no day anybody knows ("every wendesday at 9am", "every working day at 9am" saved every day)
    if (timed && /\bevery\b/.test(words) && harmless(unread, false)) return { cron: minute + ' ' + hour + ' * * *' };
    return null;
  }
  // a one-shot "tomorrow at 9" / "next friday at 3pm" -> the absolute instant on that local wall-clock date.
  function englishOnceAt(e, now, zone) {
    // the day is counted on the calendar: 24 hours on is another day beside a clock change (12-24)
    const lf = localFieldsOf(now, zone), today = localDow(now, zone);
    let offset = e.onceDayOffset;
    if (e.onceDow != null) {
      offset = (e.onceDow - today + 7) % 7 || (e.today ? 0 : 7);   // "next/on friday" never means today, "this friday" does while its hour is ahead
      if (e.nextWeek) {
        if (!today || !e.onceDow) return null;               // whether a week begins on Sunday or on Monday nobody said
        offset = 7 - today + e.onceDow;
      }
    }
    for (let tries = 0; tries < 2; tries++) {
      const day = new Date(Date.UTC(lf.year, lf.month - 1, lf.day + offset));
      if (e.sameDow != null && day.getUTCDay() !== e.sameDow) return null;   // "tomorrow, monday" said on a Thursday
      const spec = parseCronExpression(e.minute + ' ' + e.hour + ' ' + day.getUTCDate() + ' ' + (day.getUTCMonth() + 1) + ' *');
      const at = spec ? nextCronFireAt(spec, now, zone) : null;
      if (at != null && at - now <= (offset + 1) * DAY + HOUR) return at;
      if (!(e.rollToTomorrow || (e.today && !offset)) || tries) return null;   // "today at 5pm" after 5pm is refused, not moved
      offset = e.today ? 7 : 1;
    }
    return null;
  }

  // the instant a wall clock in `zone` shows y-mo-d h:min. An hour that comes twice is the first one, one the clock skips is as much later
  function wallInstant(y, mo, d, h, min, zone) {
    if (!zone) return new Date(y, mo - 1, d, h, min).getTime();
    const want = Date.UTC(y, mo - 1, d, h, min);
    const off = t => { const f = localFieldsOf(t, zone); return Date.UTC(f.year, f.month - 1, f.day, f.hour, f.minute) - t; };
    const a = want - off(want - DAY), b = want - off(want + DAY);
    return a + off(a) !== want && b + off(b) === want ? b : a;
  }
  // "2027-01-15 09:00", also "… at 9am", "… 14.30": the date first, then one clock time. A day the month does not have is no date
  // (30 February was saved as 2 March). ms, or null
  function typedDateAt(raw, zone) {
    const y = +raw.slice(0, 4), mo = +raw.slice(5, 7), d = +raw.slice(8, 10), tail = raw.slice(10), day = new Date(Date.UTC(y, mo - 1, d));
    if (day.getUTCMonth() !== mo - 1 || day.getUTCDate() !== d) return null;
    if (/(?:\dz|\b(?:utc|gmt|[ecmp][sd]t)|\d ?[+-](?:0\d|1[0-4]):?[0-5]\d)$/i.test(tail)) { const t = Date.parse(raw); return isNaN(t) ? null : t; }
    const clock = tail.match(/^(?:T|[ ,]+)(\d{1,2}):([0-5]\d)(?::([0-5]\d)(?:\.\d+)?)?$/i);
    if (clock) return +clock[1] < 24 || (+clock[1] === 24 && !+clock[2]) ? wallInstant(y, mo, d, +clock[1], +clock[2], zone) + (+clock[3] || 0) * 1000 : null;
    const s = plainWords(tail), pods = s.match(PODS) || [], read = pods.length > 1 ? null : englishTimes(s, pods.length ? pods[0].replace(/s$/, '') : null), on = read && englishDays(read.rest);
    if (!/^[ ,]/.test(tail) || !on || read.times.length !== 1 || on.days.some(x => x !== day.getUTCDay()) || !harmless(on.rest.replace(/\u0001/g, ' ').replace(PODS, ' '), false)) return null;
    return pods.length && read.times[0].h < 5 ? null : wallInstant(y, mo, d, read.times[0].h, read.times[0].m, zone);
  }

  /* parseSchedule(str, now, opts?) — turn a human string into a tagged schedule, or null if unparseable.
     `now` is used ONLY to resolve a relative duration ("in 2h") into an absolute runAt; it is a
     parameter so the result is reproducible. Match order: interval -> once-duration -> ISO -> cron.
     opts.tz (optional IANA string) is attached to a CRON schedule so it matches on local wall-clock;
     an INVALID tz returns null (never a silent UTC fallback). tz is ignored for interval/once (which
     are absolute-ms by construction and have no wall-clock ambiguity). */
  function parseSchedule(str, now, opts) {
    const raw = String(str == null ? '' : str).trim();
    if (!raw) return null;
    now = now || 0;
    opts = opts || {};
    const tz = opts.tz != null && opts.tz !== '' ? String(opts.tz) : null;
    if (tz != null && !isValidTz(tz)) return null;          // a typo'd tz is rejected, never silently UTC
    const lower = raw.toLowerCase();

    // 1. INTERVAL — "every <N> <unit>" (N optional => 1, e.g. "every hour"). Minute-granular: m/h/d only.
    let m = lower.match(/^every\s+(?:(\d+)\s*)?([a-z]+)$/);
    // a non-unit word ("every friday", "every morning") is not an interval — it falls through to step 5
    if (m && !normalizeUnit(m[2])) m = null;
    if (m) {
      const n = m[1] ? parseInt(m[1], 10) : 1;
      const u = normalizeUnit(m[2]);
      if (!u || u === 's' || n <= 0) return null;           // sub-minute intervals are meaningless vs a 60s tick
      const minutes = n * (u === 'm' ? 1 : u === 'h' ? 60 : 1440);
      if (minutes < 1) return null;
      return { kind: 'interval', minutes: minutes, display: 'every ' + humanDuration(minutes * MIN) };
    }

    // 2. ONCE (relative) — "in <N> <unit>" or a bare "<N><unit>". Seconds allowed for a one-shot.
    m = lower.match(/^(?:in\s+)?(\d+)\s*([a-z]+)$/);
    if (m) {
      const n = parseInt(m[1], 10);
      const u = normalizeUnit(m[2]);
      if (u && n <= 0) return null;
      const runAt = now + n * UNIT_MS[u];                     // ("9am" and "0900 daily" are no length: step 5 reads them)
      if (u) return { kind: 'once', runAt: runAt, display: 'once at ' + iso(runAt) };
    }

    // 3. ONCE (absolute) — an ISO-8601-ish timestamp.
    //    A date alone is no time (midnight in London is the evening before in New York), and it is read in the zone asked for.
    const zone = tz || (opts.defaultTz && isValidTz(opts.defaultTz) ? String(opts.defaultTz) : null);
    if (/^\d{4}-\d{2}-\d{2}(?!\d)/.test(raw)) {
      const t = typedDateAt(raw, zone);
      return t == null ? null : { kind: 'once', runAt: t, display: 'once at ' + iso(t) };
    }

    // 4. CRON — deterministic 5-field subset: numeric fields with *, lists, ranges, and steps; months and days by name too ("30 8 * * MON" saved 9:00).
    const named = lower.match(/^([\d*,\/-]+(?:\s+[\d*,\/-]+){2})\s+(\S+)\s+(\S+)$/);
    const cron = parseCronExpression(!named ? raw : named[1] + ' ' + named[2].replace(/[a-z]+/g, w => ('janfebmaraprmayjunjulaugsepoctnovdec'.indexOf(w) / 3 + 1) || w) + ' ' + named[3].replace(/\b(?:sun|mon|tue|wed|thu|fri|sat)\b/g, w => DAY3[w]));
    if (cron) {
      if (tz != null) cron.tz = tz;                         // attach the (already-validated) IANA tz
      if (nextCronFireAt(cron, now, tzFor(cron, null)) != null) return cron;
    }

    // 5. PLAIN ENGLISH — "every day at 7am", "weekdays at 9", "tomorrow at 9am" (see englishSchedule above).
    //    opts.defaultTz is the host zone a one-shot wall-clock time is read in when no tz was given.
    const e = named ? null : englishSchedule(raw);
    if (e) {
      if (e.interval) return { kind: 'interval', minutes: e.interval, display: 'every ' + humanDuration(e.interval * MIN) };
      if (e.cron) {
        const c = parseCronExpression(e.cron);
        if (!c) return null;
        if (tz != null) c.tz = tz;
        return nextCronFireAt(c, now, tzFor(c, null)) != null ? c : null;
      }
      const at = englishOnceAt(e, now, zone || 'UTC');
      if (at != null && at > now) return { kind: 'once', runAt: at, display: 'once at ' + iso(at) };
    }

    return null;
  }

  /* nextFireAt(schedule, lastRunIso, now, opts?) — the SINGLE next fire time strictly after the anchor
     (the last run if present, else now). Returns null when there is no future fire (a once-job that
     has already run, or an invalid cron schedule). opts.defaultTz is applied to a tz-LESS cron schedule
     (the host injects its real tz here) — a schedule's own tz always wins. Pure: no clock read. */
  function nextFireAt(schedule, lastRunIso, now, opts) {
    if (!schedule) return null;
    now = now || 0;
    const defaultTz = opts && opts.defaultTz != null ? opts.defaultTz : null;
    if (schedule.kind === 'once') {
      if (lastRunIso) return null;            // one-shot already ran -> permanently ineligible
      return onceAt(schedule);
    }
    if (schedule.kind === 'interval') {
      const p = periodMs(schedule);
      if (p <= 0) return null;
      const parsed = lastRunIso ? Date.parse(lastRunIso) : NaN;
      const anchor = isNaN(parsed) ? now : parsed;
      return anchor + p;                      // the next occurrence one period after the anchor
    }
    if (schedule.kind === 'cron') {
      const parsed = lastRunIso ? Date.parse(lastRunIso) : NaN;
      const anchor = isNaN(parsed) ? now : parsed;
      return nextCronFireAt(schedule, anchor, tzFor(schedule, defaultTz));
    }
    return null;
  }

  /* computeGraceMs(schedule, anchor, defaultTz?) — how late a recurring fire may be and still run once
     (vs being declared a stale missed run and fast-forwarded). Mirrors the reference harness's half-period clamped
     2min..2h. The cron branch measures the inter-fire gap in the schedule's tz so a DST-stretched day
     still yields a sane grace. */
  function computeGraceMs(schedule, anchor, defaultTz) {
    if (schedule && schedule.kind === 'interval') {
      return Math.max(2 * MIN, Math.min(2 * HOUR, periodMs(schedule) / 2));
    }
    if (schedule && schedule.kind === 'cron') {
      const base = anchor || 0;
      const zone = tzFor(schedule, defaultTz);
      const first = nextCronFireAt(schedule, base, zone);
      const second = first != null ? nextCronFireAt(schedule, first, zone) : null;
      if (first != null && second != null) return Math.max(2 * MIN, Math.min(2 * HOUR, (second - first) / 2));
    }
    return 5 * MIN;                            // unused for once-jobs (they fire whenever first noticed)
  }

  /* misfirePolicy(job) — what to do with a recurring fire noticed PAST its grace window (2026-07-15
     reliability audit). 'fire_once' collapses the whole missed backlog into ONE catch-up run (a 9:00 daily
     noticed at 12:01 still does the day's work, exactly once); 'skip' fast-forwards without running (the
     pre-policy behavior). job.misfire is the explicit per-job setting; when absent the DEFAULT is derived
     from the schedule: cron schedules and SLOW intervals (period >= 1h — daily-ish work whose output is
     still wanted late) fire_once, FAST intervals skip (a missed 5-minute poll is worthless by the next one).
     Either way the fast-forward to the next FUTURE occurrence still happens — never a backlog burst. */
  function misfirePolicy(job) {
    const m = job && job.misfire;
    if (m === 'skip' || m === 'fire_once') return m;
    const sched = job && job.schedule;
    if (sched && sched.kind === 'cron') return 'fire_once';
    if (sched && sched.kind === 'interval') return periodMs(sched) >= HOUR ? 'fire_once' : 'skip';
    return 'skip';
  }

  // current due time for a job: the persisted nextRunAt if present, else freshly computed. ms | null.
  function dueAtOf(job, now, defaultTz) {
    if (job && job.nextRunAt) { const t = Date.parse(job.nextRunAt); return isNaN(t) ? null : t; }
    return nextFireAt(job && job.schedule, job && job.lastRunAt, now, { defaultTz: defaultTz });
  }

  /* planTick(jobs, now, opts?) — the entire scheduler tick expressed as DATA (no side effects). For each
     ENABLED job it decides: fire now / skip-as-caught-up / leave alone, and what next-fire to persist.
       fire    : [{ jobId, scheduledFor }]               the jobs to launch this tick
       skipped : [{ jobId, reason, scheduledFor }]       stale recurring jobs fast-forwarded (no backlog)
       next    : [{ jobId, nextAt, prevAt, clock? }]     the advanced next-fire to persist (advance-before-run); clock: this job was
                                                         written under a wrong clock ('moved' | 'kept', cron-store setNext puts it right)
       cut     : [{ jobId, runId, claimedAt }]           one-shots whose holder died after handing the work to an outside agent: the
                                                         host settles each (cron-store markInterrupted), never fires it again
     The host (index.js) applies this: persist `next`, then launch `fire`, emitting cron.* events.
     opts.defaultTz is the host's injected tz, applied to any tz-LESS cron schedule.
     Disabled/invalid schedules are ignored entirely (no skip noise). */
  /* Is a one-shot's fire-claim still a run that may be under way (planTick's own rule, below), or that of a holder that died? */
  function claimLive(job, now, limits) {
    if (!job || job.fireClaim == null) return false;
    // NS-0: a FRESH heartbeat proves the run is still alive → suppress re-fire regardless of claim age.
    // This is what makes a legitimately-long research run fire EXACTLY ONCE: as long as its driver keeps
    // renewing heartbeatAt (on run-progress events), age-of-claim never triggers a zombie reclaim.
    // NEGATIVE age (a backwards clock step — NTP correction, manual set) means the stamp is in the
    // future: that is unambiguously NOT stale, so it must suppress like a fresh beat. Requiring
    // age >= 0 here made both in-flight guards fall through on a clock rewind and DOUBLE-FIRED a
    // genuinely-running one-shot across a restart.
    if (job.heartbeatAt != null && now - job.heartbeatAt < limits.heartbeatStaleMs) return true;   // fresh (or future-stamped) heartbeat → in-flight → not due
    return now - job.fireClaim < limits.maxRunMs;   // heartbeat stale (holder crashed — beats stopped): a fresh (or future-stamped) claim → in-flight → not due
  }
  /* Was this repeating job written while the clock stood AHEAD? The proof is a time the station itself wrote down that lies past now: when its
     last run ended, or when its next time was set (plannedAt; when it was created, if nobody set one since). A next time that is merely far
     away proves nothing: monthly and yearly schedules, a back-off, one the person moved. */
  function aheadOfClock(job, now) {
    return [job.lastRunAt, job.plannedAt || job.createdAt].some(function (t) { return !!t && Date.parse(t) > now + REWIND_SLACK_MS; });
  }
  function planTick(jobs, now, opts) {
    now = now || 0;
    const defaultTz = opts && opts.defaultTz != null ? opts.defaultTz : null;
    // G4.5: the one-shot fire-claim ceiling. A one-shot with a claim younger than this is treated as
    // in-flight (NOT due → no re-fire); a claim AT/PAST this age is a zombie (a crashed holder) → reclaimed.
    // Injected by the host (the same lease ceiling cron-driver uses). Defaults to 8min if not supplied.
    const maxRunMs = opts && opts.maxRunMs != null ? opts.maxRunMs : (8 * 60 * 1000);
    // NS-0 LEASE HEARTBEAT: the staleness ceiling for the in-flight liveness heartbeat. A one-shot whose
    // heartbeat is FRESHER than this is provably still running (its driver keeps renewing it on run progress),
    // so it is NOT re-fired NO MATTER how old the wall-clock fireClaim is — this is the fix for the duplicate
    // fire where a >maxRunMs research run was wrongly declared a zombie and re-fired. A STALE heartbeat (the
    // holder process crashed — heartbeats stopped) falls through to the fireClaim zombie reclaim below so a
    // truly-dead run is still recovered. Injected by the host (cron-driver threads its computed value). Default
    // = maxRunMs, so absent a heartbeat this reduces to the exact pre-NS-0 zombie-reclaim timing (a heartbeat
    // only ever EXTENDS liveness past the fixed ceiling; it never shortens it). Matches the cron-driver default.
    const heartbeatStaleMs = opts && opts.heartbeatStaleMs != null ? opts.heartbeatStaleMs : maxRunMs;
    const fire = [], skipped = [], next = [], cut = [];
    for (const job of (jobs || [])) {
      if (!job || job.enabled === false) continue;
      const sched = job.schedule;
      if (!isFireable(sched)) continue;
      if (sched.kind === 'once' && job.lastRunAt) continue;     // one-shot already ran (settled)

      // G4.5 ONE-SHOT FIRE-CLAIM: a one-shot carrying a FRESH claim has a run in flight — suppress re-fire
      // so a crash-restart inside the window does NOT double-fire. A ZOMBIE claim (age >= maxRunMs, a crashed
      // holder) falls through and re-fires. markRun clears the claim on settlement, so a transient-failed
      // one-shot (claim cleared, lastRunAt still null) re-arms via its backoff nextRunAt rather than being
      // suppressed here.
      if (sched.kind === 'once' && job.fireClaim != null) {
        if (claimLive(job, now, { maxRunMs, heartbeatStaleMs })) continue;
        // a zombie whose work an outside agent had begun (cron-store noteOutsideStart): a second fire would do it all again. Unless it was
        // given a new time since (rescheduled, triggered): that is a new word to run it, and the dead claim says nothing about it.
        if (job.claimOutside && !(dueAtOf(job, now, defaultTz) > job.fireClaim)) { cut.push({ jobId: job.id, runId: job.claimOutside, claimedAt: job.fireClaim }); continue; }
        // else: zombie claim → fall through and re-fire (reclaim)
      }

      const dueAt = dueAtOf(job, now, defaultTz);
      /* CLOCK REWOUND (sweep/autonomy 2026-10-20): a recurring job written in the FUTURE was advanced by a wall
         clock that jumped ahead and was then corrected back — its nextRunAt is a period past a time that never
         happened, and waiting for it silenced the routine for the whole jump. Re-anchor from the real now (no fire).
         The last run's end alone missed a run that ended after the correction, and a job moved on without a run (12-24). */
      const rewound = isRecurring(sched) && aheadOfClock(job, now);
      if (rewound && dueAt != null && dueAt > now) {
        const re = sched.kind === 'interval' ? now + periodMs(sched) : nextRecurringAt(sched, now, defaultTz);
        if (re != null && isFinite(re)) next.push(re < dueAt ? { jobId: job.id, nextAt: re, prevAt: dueAt, clock: 'moved' } : { jobId: job.id, nextAt: dueAt, prevAt: dueAt, clock: 'kept' });
        continue;
      }
      const planned = function (nextAt) { return rewound ? { jobId: job.id, nextAt: nextAt, prevAt: dueAt, clock: 'kept' } : { jobId: job.id, nextAt: nextAt, prevAt: dueAt }; };
      if (dueAt == null || isNaN(dueAt) || dueAt > now) continue;   // not due yet (or no computable fire)

      if (sched.kind === 'once') {
        // fire a one-shot whenever we first notice it is due — never silently drop a scheduled run.
        // The host stamps a fire-claim (claimOnceFire) and persists it BEFORE launching; markRun then sets
        // lastRunAt on settlement, making it permanently ineligible.
        fire.push({ jobId: job.id, scheduledFor: dueAt });
        continue;                                              // one-shots don't recur -> no `next`
      }

      // recurring (interval or cron)
      const lateness = now - dueAt;
      if (lateness <= computeGraceMs(sched, dueAt, defaultTz)) {
        // DRIFT FIX: an INTERVAL advances from the SCHEDULED instant (dueAt + k*period, smallest k that lands
        // in the future), never from the tick instant — anchoring on `now` walked an hourly routine later by
        // up to one tick per fire. A cron schedule is wall-clock-anchored already, so `now` is exact for it.
        let nextAt = null;
        if (sched.kind === 'interval') {
          const p = periodMs(sched);
          if (!(p > 0)) continue;                    // NaN-safe: NaN <= 0 is false, but !(NaN > 0) is true
          /* RE-ANCHOR AFTER A TRANSIENT RETRY: markRun's backoff rewinds nextRunAt to now+backoff so the
             SAME occurrence retries — but advancing from that instant phase-shifted the interval
             PERMANENTLY (+backoff per transient failure, compounding forever; the header's own no-walk
             promise). retryAnchorAt (stamped by the backoff, cleared on terminal settlement) preserves
             the occurrence the schedule had already advanced to; the interval advances from IT. */
          const ra = job.retryAnchorAt && !rewound ? Date.parse(job.retryAnchorAt) : NaN;
          const anchor = isFinite(ra) ? ra : dueAt;
          nextAt = anchor > now ? anchor : anchor + (Math.floor((now - anchor) / p) + 1) * p;
        } else {
          nextAt = nextRecurringAt(sched, now, defaultTz);
        }
        if (nextAt == null || !isFinite(nextAt)) continue;   // a NaN advance would throw iso(NaN) out of the whole tick
        fire.push({ jobId: job.id, scheduledFor: dueAt });
        next.push(planned(nextAt));
      } else {
        // stale missed run: fast-forward to the next FUTURE occurrence (at-most-one catch-up, never a
        // backlog burst) — then the job's MISFIRE POLICY decides whether the missed occurrence still runs
        // ONCE (fire_once) or is dropped (skip). Intervals use O(1) arithmetic; cron the bounded search.
        let nextAt = null;
        if (sched.kind === 'interval') {
          const p = periodMs(sched);
          if (!(p > 0)) continue;                    // NaN-safe (see the on-time branch)
          // same retry re-anchor as the on-time branch above — a stale backoff instant is not the schedule
          const ra = job.retryAnchorAt && !rewound ? Date.parse(job.retryAnchorAt) : NaN;
          const anchor = isFinite(ra) ? ra : dueAt;
          nextAt = anchor > now ? anchor : anchor + (Math.floor((now - anchor) / p) + 1) * p;   // smallest k with anchor + k*p > now
        } else if (isRecurring(sched)) {
          nextAt = nextRecurringAt(sched, now, defaultTz);
        }
        if (nextAt == null || !isFinite(nextAt)) continue;   // NaN-safe (see the on-time branch)
        next.push(planned(nextAt));
        if (misfirePolicy(job) === 'fire_once') {
          // the backlog collapses to ONE catch-up run: advance-before-run still persists the FUTURE
          // nextRunAt above, so a crash mid-catch-up never re-fires and there is never a burst.
          fire.push({ jobId: job.id, scheduledFor: dueAt });
        } else {
          skipped.push({ jobId: job.id, reason: 'caught-up', scheduledFor: dueAt });
        }
      }
    }
    return cut.length ? { fire: fire, skipped: skipped, next: next, cut: cut } : { fire: fire, skipped: skipped, next: next };
  }

  /* claimEndsAt(job, opts) — planTick's one-shot claim rule, read as a time: when a one-shot whose run never settled is fired again (ms).
     One whose dead claim was given up while it waited for a person or for room (cron-store cutOffAt) is due as it stands.
     null = it will not be: no run of it was cut off, it settled, it is switched off, or an outside agent had begun the work (`cut`). It decides
     nothing: planTick alone fires, and test/scheduler-state.test.js holds the two together. */
  function claimEndsAt(job, opts) {
    if (!job || job.enabled === false || (job.fireClaim == null && !job.cutOffAt) || job.lastRunAt || !(job.schedule && job.schedule.kind === 'once')) return null;
    const maxRunMs = opts && opts.maxRunMs != null ? opts.maxRunMs : (8 * 60 * 1000);
    const staleMs = opts && opts.heartbeatStaleMs != null ? opts.heartbeatStaleMs : maxRunMs;
    const due = dueAtOf(job, 0, null);
    if (job.fireClaim == null) return due != null && isFinite(due) ? due : null;
    if (due == null || !isFinite(due) || (job.claimOutside && !(due > job.fireClaim))) return null;
    return Math.max(due, job.fireClaim + maxRunMs, job.heartbeatAt != null ? job.heartbeatAt + staleMs : 0);
  }

  /* dueJobs(jobs, now, opts?) — the no-backlog PAIR: the fire set AND the advanced next-fire that must be
     persisted together (advancing nextFireAt without the planTick fast-forward loses the guarantee). */
  function dueJobs(jobs, now, opts) {
    const r = planTick(jobs, now, opts);
    return { fire: r.fire, advanced: r.next };
  }

  return {
    parseSchedule: parseSchedule,
    nextFireAt: nextFireAt,
    onceAt: onceAt,
    ZONE_WORD: ZONE_WORD,
    planTick: planTick,
    claimLive: claimLive,
    dueJobs: dueJobs,
    claimEndsAt: claimEndsAt,
    computeGraceMs: computeGraceMs,
    misfirePolicy: misfirePolicy,
    periodMs: periodMs,
    isValidTz: isValidTz,
    isFireable: isFireable,
    _internals: {
      normalizeUnit: normalizeUnit,
      humanDuration: humanDuration,
      iso: iso,
      dueAtOf: dueAtOf,
      parseCronExpression: parseCronExpression,
      englishSchedule: englishSchedule,
      nextCronFireAt: nextCronFireAt,
      isValidTz: isValidTz,
      localFieldsOf: localFieldsOf, minuteReader: minuteReader,
      tzFor: tzFor
    }
  };
});
