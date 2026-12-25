/* sidecar/cron-store.js — the PURE lifecycle reducer for the scheduled-routines store (CRON Commit 2).

   This is the second half of the determinism split (see cron.js header + docs/archive/2026-07/CRON_INTEGRATION_PLAN.md
   §3.2): cron.js owns the schedule MATH, this file owns the job-RECORD lifecycle. Both are pure — every
   function is a transform over (jobs, args) with `now`/`id`/`runId` INJECTED as parameters, never read
   from the wall clock or rng. There is NO Date.now / Math.random / new Date() / setTimeout / fs here, so
   it passes lint-determinism.js and is headless-testable exactly like cron.js / loop.js / permissions.js.

   The ambient half — JSON file load/persist (atomic temp+rename, fail-closed), id minting
   (crypto.randomUUID), the real now-source — lives ONLY in sidecar/index.js, which copies the allowlist
   persistence idiom (index.js:76-88) and feeds these reducers an injected `now`/`id`.

   Surface (every op returns a NEW jobs array; the input is never mutated):
     makeJob(spec, { id, now })                  -> CronJob          // normalize a new record
     createJob(jobs, spec, { id, now })          -> jobs'           // append (throws on dup/invalid id)
     updateJob(jobs, id, patch, { now })         -> jobs'           // patch editable fields (id is immutable)
     pauseJob(jobs, id)                          -> jobs'           // disable (state:'paused')
     resumeJob(jobs, id, { now })                -> jobs'           // enable + re-anchor nextRunAt at now
     claimOnceFire(jobs, id, { now })            -> jobs'           // G4.5: stamp a one-shot fire-claim (advance-before-run analog)
     renewOnceHeartbeat(jobs, id, { now })       -> jobs'           // NS-0: bump a one-shot's liveness heartbeat while in flight
     noteOutsideStart(jobs, id, runId)           -> jobs'           // the one-shot in flight handed its work to an outside agent: never re-fired
     markRun(jobs, id, result, { now, ... })     -> jobs'           // record an outcome (+ transient backoff; clears the fire-claim)
     markHeld(jobs, id, hold, { now })           -> jobs'           // a held fire's receipt: lastHold { at, binding, say } (ops-1115 T1)
     removeJob(jobs, id)                         -> jobs'           // delete
     getJob(jobs, id)                            -> CronJob | null
     loadEnvelope(rawObjOrString)               -> { version, jobs } // tolerant, fail-closed
     toEnvelope(jobs)                           -> { version, jobs } // for persistence
     isValidId(id)                              -> boolean

   A CronJob (see cron.js for schedule shapes):
     { id, name, prompt, schedule, scheduleDisplay, agentId, model, provider, deliver, enabled,
       state:'scheduled'|'paused'|'completed'|'error'|'stopped' (a one-shot someone stopped), repeat:{times,completed},
       createdAt, nextRunAt, plannedAt, lastRunAt, lastRunId, lastStatus ('ok'|'error'|'stopped'), lastError, lastReason, retryCount,
       lastOutcome, lastFailureCode,                                  // TYPED OUTCOMES: the last run's outcome code (markRun)
       lastFire,                                                      // the last FIRE's receipt { runId, outcome, failureCode, reason } (lastFireOf)
       fireReceipts,                                                  // the receipts of recent fires that did not succeed, newest last (firesOf / fireOf)
       lastRefused,                                                   // the last fire's calls a gate refused or withheld { runId, count, tools } (markRun); absent = none
       lastRetryHeld,                                                 // the last fire was owed a retry and got none: it had started calls a retry would repeat { runId, tools } (markRun); absent = none
       fireClaim, lastFireAttemptAt, heartbeatAt,                      // G4.5 claim + NS-0 in-flight liveness heartbeat
       skills, script, workdir, contextFrom,                          // record-the-field, defer-the-consumer
       meta }                                                         // ADDITIVE provenance bag (e.g. {recipeId}); null when absent

   G4.5 — ONE-SHOT FIRE-CLAIM (at-most-once-within-window). A recurring job is protected from a
   crash-restart double-fire by advance-before-run (planTick persists the ADVANCED nextRunAt before the
   run launches), but a one-shot has no "next" fire to advance. Instead the host stamps a FIRE-CLAIM
   (claimOnceFire: fireClaim = the fire-instant ms, lastFireAttemptAt = its ISO) and persists it BEFORE
   launching the run; cron.planTick then treats a one-shot carrying a FRESH claim (claim age < maxRunMs
   and no settlement) as NOT due, so a crash-restart INSIDE the run window does not re-fire it. A ZOMBIE
   claim past the maxRunMs ceiling (a crashed holder) IS reclaimed and re-fires. CRITICALLY, markRun
   CLEARS fireClaim on EVERY settlement — success, terminal failure, AND transient failure — so the
   not-due guard only suppresses re-fire while the run is ACTUALLY in flight: a transient failure clears
   the claim and re-arms via the normal backoff path (NOT suppressed by a stale claim); a terminal
   settlement clears the claim and the (now-set) lastRunAt makes the one-shot permanently ineligible. */
'use strict';
(function (root, factory) {
  const api = factory(typeof require === 'function' ? require('./cron.js') : (root.SK && root.SK.cron));
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else { (root.SK = root.SK || {}).cronStore = api; }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (cron) {
  'use strict';

  const ENVELOPE_VERSION = 1;
  const DEFAULT_MAX_CONSECUTIVE_FAILURES = 5;   // terminal failures in a row before a recurring job auto-pauses
  const ID_RE = /^[A-Za-z0-9_-]{1,40}$/;      // a single safe path component (matches index.js agentId guard)
  const iso = cron._internals.iso;            // ms(arg) -> ISO; deterministic (no zero-arg new Date)
  // a fire's work-line stop facts, bounded (routing/line-fire.js lineFacts — the one shape the routine paths record)
  const lineFactsOf = (typeof require === 'function') ? require('./routing/line-fire.js').lineFacts : function () { return null; };
  /* THE CALLS A FIRE WAS NOT ALLOWED (2026-11-30). A tool call a gate refused or withheld is only a tool error handed back to the model:
     the run goes on, ends done and its fire settles ok, so the routine read a green "ok" over work nobody did. The driver counts the
     LEAD run's own such calls (cron-driver noteLeaseEvent) and markRun keeps them here, bounded and bound to their fire by its runId:
     { runId, count, tools } — every refused call counted, at most MAX_REFUSED_TOOLS distinct tool names. null = none; markRun then
     keeps NO key on the record, so a fire with nothing refused is the record it always was. lastStatus, the streak, the delivery and
     the next fire are untouched by it: the run itself finished. The readers say it (RunOutcome.fireLook: no plain ok). */
  const MAX_REFUSED_TOOLS = 6;
  function refusedFactsOf(v, runId) {
    if (!v || typeof v !== 'object') return null;
    const count = Math.floor(Number(v.count));
    if (!(count > 0)) return null;
    const tools = [];
    for (const t of (Array.isArray(v.tools) ? v.tools : [])) {
      const name = String(t == null ? '' : t).trim().slice(0, 80);
      if (name && tools.indexOf(name) < 0 && tools.length < MAX_REFUSED_TOOLS) tools.push(name);
    }
    return { runId: runId != null ? String(runId) : null, count: Math.min(count, 9999), tools: tools };
  }
  const historyPublication = typeof require === 'function' ? require('./channels/history-publication.js') : null;
  function publicationError(message, cause) {
    return Object.assign(new Error(message), { code: 'CRON_PUBLICATION_UNPROVEN', ...(cause ? { cause } : {}) });
  }
  const owns = (o, key) => !!o && Object.prototype.hasOwnProperty.call(o, key);
  const publicationMetadata = f => owns(f, 'historyPublications') || owns(f, 'historyReleased');
  function hasPublicationMetadata(raw) {
    return !!raw && Array.isArray(raw.jobs) && raw.jobs.some(j => j && (publicationMetadata(j.finalization) ||
      publicationMetadata(j.deliveryBacklog) || (Array.isArray(j.deliveryBacklog) && j.deliveryBacklog.some(publicationMetadata))));
  }
  function assertPublicationEnvelope(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return;
    if (owns(raw, 'version') && raw.version !== ENVELOPE_VERSION) throw publicationError('The saved schedules file has an unknown version');
    if (!Array.isArray(raw.jobs)) return; // preserve the unrelated legacy envelope policy
    try {
      for (const job of raw.jobs) {
        if (!job || typeof job !== 'object') continue;
        if (publicationMetadata(job.deliveryBacklog)) throw new Error('The saved publication backlog is malformed');
        const all = (Array.isArray(job.deliveryBacklog) ? job.deliveryBacklog : []).concat(job.finalization ? [job.finalization] : []);
        for (const f of all) {
          if (!publicationMetadata(f)) continue;
          if (!isValidId(job.id) || !owns(f, 'historyPublications') || (owns(f, 'historyReleased') && typeof f.historyReleased !== 'boolean')) {
            throw new Error('The saved publication owner or release marker is malformed');
          }
          const rows = publicationReceipts(job, f, f.historyPublications);
          const targetList = value => Array.isArray(value) && value.length <= 16 && value.every(t => typeof t === 'string' && t.length > 0 && t.length <= 200) && new Set(value).size === value.length;
          if (publicationTargets(f).length > 16 || (owns(f, 'deliveredTargets') && !targetList(f.deliveredTargets)) ||
              (owns(f, 'givenUpTargets') && !targetList(f.givenUpTargets)) || (f.historyReleased === true && (f.state !== 'delivered' || !rows.length))) {
            throw new Error('The saved publication completion metadata is malformed');
          }
          if (rows.length && (!['pending', 'delivered'].includes(f.state) || (f.deliveryContext || job).attachToSession !== true ||
              !Array.isArray(f.deliveredTargets) || rows.some(r => !f.deliveredTargets.includes(r.target)) ||
              (Array.isArray(f.givenUpTargets) && rows.some(r => f.givenUpTargets.includes(r.target))))) {
            throw new Error('The saved publication contradicts its schedule transport receipt');
          }
        }
      }
    } catch (error) { throw publicationError('The saved schedule publication metadata could not be confirmed: ' + error.message, error); }
  }

  // fields a user may edit via updateJob. `id`, timestamps, run-state and counters are NOT editable here.
  const EDITABLE = ['name', 'prompt', 'agentId', 'model', 'provider', 'deliver', 'skills', 'script', 'scriptTimeoutMs', 'workdir', 'contextFrom', 'monitorMode', 'misfire', 'unattendedGrants', 'noAgent', 'enabledToolsets', 'attachToSession', 'origin', 'runsLine', 'dockId'];
  const SCRIPT_DIGEST_RE = /^sha256:[0-9a-f]{64}$/;
  // what drove the routine when the desk said yes to its grants (index.js routineDriveFor, final review #2): the model and
  // provider it resolves to, and the endpoint ('-' when it was not known then); since GHSA-2hpj NEW-1 also the agent's own
  // instructions and the routine's skills as they were then (a fourth part; granted-context.js instructionsDigest)
  const GRANT_DRIVE_RE = /^d1:[0-9a-f]{32}:(?:[0-9a-f]{32}|-)(?::[0-9a-f]{32})?$/;

  /* UNATTENDED CAPABILITY GRANT (2026-07-25) — the capability families the Commander explicitly approved for
     THIS routine to use with nobody watching. Default EMPTY: a routine grants nothing extra unless the user
     ticked it, so every pre-existing job loads with no new power. 'workbench' = terminal (shell.exec) +
     verify.run. 'connectors' = the Commander's connected MCP servers (capability 'mcp:<connectorId>'); a
     connector the Commander switched OFF still contributes no tools, so this can never re-enable one.
     'studio' = image_generate: the routine may make images with nobody there to approve each one.

     This list is STORAGE, not authority. sidecar/inputpolicy.js owns the authoritative whitelist
     (GRANTABLE_UNATTENDED) and re-filters it at the gate on every run, so a hand-edited or migrated
     cron.jobs.json can never widen a run past what the host models — the two filters are deliberately
     independent (defense in depth), which is also why this module needs no cross-require of the policy. */
  const GRANTABLE = ['workbench', 'connectors', 'studio'];
  function normGrants(v) {
    if (!Array.isArray(v)) return [];
    const out = [];
    for (const g of v) {
      const name = String(g == null ? '' : g).trim();
      if (name && GRANTABLE.indexOf(name) >= 0 && out.indexOf(name) < 0) out.push(name);
    }
    return out;
  }

  // MISFIRE POLICY (2026-07-15 reliability audit): what planTick does with a recurring fire noticed past its
  // grace window — 'fire_once' (run the missed occurrence exactly once) or 'skip' (fast-forward, drop it).
  // null = derive the default from the schedule (cron/slow-interval -> fire_once, fast interval -> skip;
  // see cron.misfirePolicy). Normalized here so a bogus patch value can never persist an unknown policy.
  function normMisfire(v) { return (v === 'skip' || v === 'fire_once') ? v : null; }
  function normList(v, max, re) {
    if (!Array.isArray(v)) return [];
    const out = [];
    for (const raw of v) { const s = String(raw == null ? '' : raw).trim(); if (s && (!re || re.test(s)) && out.indexOf(s) < 0) out.push(s.slice(0, 120)); if (out.length >= max) break; }
    return out;
  }

  function isValidId(id) { return typeof id === 'string' && ID_RE.test(id); }

  function getJob(jobs, id) { return (jobs || []).find(j => j && j.id === id) || null; }

  // return a NEW jobs array with the matching job replaced by fn(job); other jobs untouched, input not mutated.
  function mapJob(jobs, id, fn) {
    return (jobs || []).map(j => (j && j.id === id ? fn(j) : j));
  }

  /* the next-fire ISO for an enabled, fireable schedule re-anchored at `now`, else null.

     `defaultTz` is NOT optional decoration. cron.js resolves a tz-less schedule against
     tzFor(schedule, defaultTz), which falls back to 'UTC' when nothing is injected — and this helper is
     what stamps nextRunAt in makeJob, updateJob's re-anchor, resumeJob and markRun's error re-arm. The
     DRIVER plans with the real host zone (CRON_HOST_TZ, from Intl), and planTick's dueAtOf PREFERS the
     persisted nextRunAt, so a UTC-anchored stamp became the real FIRST fire instant: on America/New_York,
     "every morning" (0 9 * * *) was promised for today 09:00 by the preview and persisted as tomorrow
     05:00 local. It fired ~20 hours late at 5am, and only settled onto the correct local 09:00 from the
     SECOND fire onward. Every tz-less creation path hit it — the marketplace MAKE ROUTINE, routine.create
     without `timezone`, the /routine slash action — plus every un-pause and every terminal-error re-arm. */
  function armAt(schedule, lastRunIso, now, defaultTz) {
    const ms = cron.nextFireAt(schedule, lastRunIso, now, defaultTz ? { defaultTz: defaultTz } : undefined);
    // finite-only: a corrupt schedule (NaN minutes/runAt) must arm to null (visible as unfireable), never
    // reach iso(NaN) — new Date(NaN).toISOString() THROWS, and from markRun's re-arm that throw left the
    // settlement uncommitted and the lease retried forever.
    return (ms != null && isFinite(ms)) ? iso(ms) : null;
  }

  /* makeJob — normalize a creation spec into a full CronJob record. `id` comes from spec.id or ctx.id
     (minted by the host); `now` anchors createdAt + the initial nextRunAt. Throws on an invalid id so a
     bad path component never reaches an output dir. */
  function makeJob(spec, ctx) {
    spec = spec || {}; ctx = ctx || {};
    const rawId = spec.id != null ? spec.id : ctx.id;
    const id = String(rawId);
    if (rawId == null || !isValidId(id)) throw new Error('cron-store: invalid job id (must match ' + ID_RE + ')');
    const now = ctx.now || 0;
    const schedule = spec.schedule || null;
    const enabled = spec.enabled !== false;                          // default true
    const isOnce = !!(schedule && schedule.kind === 'once');
    const fireable = !!(schedule && (schedule.kind === 'once' || schedule.kind === 'interval' || schedule.kind === 'cron'));

    // repeat: a one-shot is exactly once; recurring schedules are forever (null) unless a finite times is given.
    let times = null;
    if (isOnce) times = 1;
    else if (spec.repeat && spec.repeat.times != null) times = Math.max(1, parseInt(spec.repeat.times, 10) || 1);

    return {
      id: id,
      name: String(spec.name || ''),
      prompt: String(spec.prompt || ''),
      schedule: schedule,
      scheduleDisplay: schedule && schedule.display ? schedule.display : '',
      agentId: String(spec.agentId || 'agent'),
      model: spec.model != null ? String(spec.model) : null,        // null -> host's boot-frozen default
      provider: spec.provider != null ? String(spec.provider) : null, // null -> selected agent/global provider
      deliver: String(spec.deliver || 'local'),
      origin: normOrigin(spec.origin),
      enabled: enabled,
      state: enabled ? 'scheduled' : 'paused',
      repeat: { times: times, completed: 0 },
      createdAt: iso(now),
      nextRunAt: (enabled && fireable) ? armAt(schedule, null, now, ctx.defaultTz) : null,
      lastRunAt: null, lastRunId: null, lastStatus: null, lastError: null, lastReason: null,
      // Bounded final output is the durable data plane for contextFrom. It is runtime data, never editable.
      lastOutput: null,
      lastLine: null,   // the last fire's work-line stop facts { stopped?, unapproved?, partial? } (markRun)
      lastFire: null,   // the last fire's receipt (markRun / markInterrupted; lastFireOf)
      retryCount: 0,
      // misfire policy for a recurring job (see normMisfire above). null -> schedule-derived default.
      misfire: normMisfire(spec.misfire),
      // DELIVERY OUTCOME (2026-07-15 audit): the last channel-notification attempt for this job's runs —
      // separate from the run's own success so a routine that WORKED but whose ping DIED is visible
      // (previously the send rejection was swallowed and the failure left no trace anywhere). Additive:
      // old jobs load these as undefined and every consumer tolerates absence.
      lastDeliveryAt: null, lastDeliveryOk: null, lastDeliveryError: null,
      // Durable terminal receipt. `pending` is replayed on boot with the same run id, result, cost and destination.
      finalization: null, lastUsd: 0,
      // G4.5 one-shot fire-claim: stamped at fire time (claimOnceFire), cleared on settlement (markRun).
      // null on a fresh job; only ever non-null while a one-shot run is in flight (or a zombie past maxRunMs).
      fireClaim: null, lastFireAttemptAt: null,
      // NS-0 LEASE HEARTBEAT (2026-07-07): a LIVENESS timestamp renewed while a one-shot run is genuinely in
      // flight (the driver bumps it on every run-progress event via renewOnceHeartbeat, persisted). planTick
      // suppresses re-fire of a one-shot whose heartbeat is FRESH (age < staleMs) REGARDLESS of wall-clock claim
      // age — so a real research run that outlives maxRunMs is NOT declared a zombie and re-fired. A STALE
      // heartbeat (a crashed/dead-process holder — heartbeats stop) falls through to the fireClaim zombie reclaim.
      // null on a fresh job; cleared alongside fireClaim on EVERY settlement. Additive — old jobs load as null.
      heartbeatAt: null,
      // ---- record-the-field, defer-the-consumer (no v1 runtime consumer; stored so a later commit wires it) ----
      // UNATTENDED CAPABILITY GRANT (see normGrants): [] on every existing job, so this is purely additive.
      unattendedGrants: normGrants(spec.unattendedGrants),
      skills: normList(spec.skills, 8, /^[A-Za-z0-9_. -]{1,120}$/),
      script: spec.script != null ? String(spec.script) : null,
      // the bytes of the script the desk's yes for its grants was given to (review2 #3). Set by the station only: not in
      // EDITABLE, so a patch never writes it; updateJob takes it from ctx.scriptDigest when the station records a yes.
      scriptDigest: SCRIPT_DIGEST_RE.test(String(spec.scriptDigest || '')) ? String(spec.scriptDigest) : null,
      // final review #2: set by the station only, like scriptDigest (not in EDITABLE; updateJob takes ctx.grantDrive)
      // (imagesDrive, set the same way, only when images were allowed alone: routine-access.js)
      grantDrive: GRANT_DRIVE_RE.test(String(spec.grantDrive || '')) ? String(spec.grantDrive) : null,
      scriptTimeoutMs: spec.scriptTimeoutMs != null ? Math.min(120000, Math.max(1000, parseInt(spec.scriptTimeoutMs, 10) || 30000)) : 30000,
      workdir: spec.workdir != null ? String(spec.workdir) : null,
      contextFrom: spec.contextFrom == null ? null : normList(spec.contextFrom, 8, ID_RE),
      // G7 monitor state: the user-controlled mode is editable; hashes/check timestamps are runtime receipts.
      // The hash advances only after a successful run, so a failed changed source remains retryable.
      monitorMode: spec.monitorMode === true,
      monitorHash: null,
      monitorLastCheckedAt: null,
      // G7 fail-closed configuration state. One fingerprint receives one durable alert until configuration changes.
      blockedConfig: null,
      // G7 job-local scratchpad. It is never model-addressable by job id; the host mints the current cronJobId.
      notepad: '',
      notepadUpdatedAt: null,
      noAgent: spec.noAgent === true,
      /* ONLY A ROUTINE THAT BELONGS TO A LINE RUNS THE LINE (Andrew's ruling, 2026-08-07). A routine fires AT
         a dock; if the floor draws stages past that dock, running them buys a provider call per stage. Deciding
         that from the dock alone made every PRE-EXISTING routine buy a whole work line the instant its agent was
         crewed onto one — money the Commander never asked for, and a delivered answer that was the LAST stage's
         instead of the routine's. So the intent is DURABLE and OPT-IN: true only for a routine created from a
         line's own INBOX trigger zone (which posts runsLine:true to /api/cron). Absent/false — every routine
         that predates this, every routine made in AUTOMATION, by the routine.* tools, by a recipe or a slash
         command — is TERMINAL: one run, its own answer, nothing downstream spends.
         Deliberately a FLAG, not a stored lineId: which line a dock belongs to is the compiled plan's single
         answer (router.lineOfAgent), and a second copy on disk would be a second derivation that drifts the
         first time the Commander edits the floor. The flag records the INTENT; the line is looked up live. */
      runsLine: spec.runsLine === true,
      /* FIRES AT A BAY (multi-bay agents, 2026-09-22): which of the agent's bays this routine fires at, when the
         Commander picked one (the workflow panel's FIRES AT chips). OPTIONAL and additive — present only when a
         safe id was given, so every existing job record is byte-identical. The fire resolves it against the
         live plan (router.dockOf): a dock the floor no longer has falls back to the agent's ENTRY dock. */
      ...(ID_RE.test(String(spec.dockId == null ? '' : spec.dockId)) ? { dockId: String(spec.dockId) } : {}),
      enabledToolsets: spec.enabledToolsets == null ? null : normList(spec.enabledToolsets, 16, /^[A-Za-z0-9:_-]{1,80}$/),
      attachToSession: spec.attachToSession === true,
      // ADDITIVE provenance (Recipe Marketplace R3): a sibling `meta` bag for caller-supplied provenance, e.g.
      // { recipeId } stamped by MAKE ROUTINE so the ROUTINES console + the recipe dossier can show the link. Old
      // jobs with no `meta` load as null and every consumer tolerates its absence — this NEVER breaks an existing
      // job. Normalized to a plain shallow object (or null); the driver/schedule math never reads it.
      meta: normMeta(spec.meta)
    };
  }
  function normOrigin(origin) {
    if (!origin || typeof origin !== 'object' || Array.isArray(origin)) return null;
    const target = origin.target != null ? String(origin.target).slice(0, 200) : '';
    const channel = origin.channel != null ? String(origin.channel).slice(0, 80) : '';
    const chatId = origin.chatId != null ? String(origin.chatId).slice(0, 200) : '';
    const threadId = origin.threadId != null ? String(origin.threadId).slice(0, 200) : '';
    const sessionId = origin.sessionId != null ? String(origin.sessionId).slice(0, 200) : '';
    const streamId = origin.streamId != null ? String(origin.streamId).slice(0, 200) : '';
    const sessionTitle = origin.sessionTitle != null ? String(origin.sessionTitle).slice(0, 200) : '';
    return (target || (channel && chatId) || sessionId || streamId) ? { target: target || null, channel: channel || null, chatId: chatId || null, threadId: threadId || null, sessionId: sessionId || null, streamId: streamId || null, sessionTitle: sessionTitle || null } : null;
  }
  // normalize a caller-supplied meta bag: keep it only if it is a plain object, shallow-cloned; else null. This is
  // pure provenance (no runtime behavior keys), so we don't validate its shape beyond "plain object" — a recipeId
  // that isn't a string just won't resolve in the UI (a no-op), never a crash.
  function normMeta(meta) {
    if (!meta || typeof meta !== 'object' || Array.isArray(meta)) return null;
    const out = {};
    for (const k of Object.keys(meta)) { const v = meta[k]; if (v != null && typeof v !== 'function') out[k] = v; }
    return Object.keys(out).length ? out : null;
  }

  function createJob(jobs, spec, ctx) {
    jobs = jobs || [];
    const job = makeJob(spec, ctx);
    if (jobs.some(j => j && j.id === job.id)) throw new Error('cron-store: duplicate job id ' + job.id);
    return jobs.concat([job]);
  }

  /* THE NAME NOBODY TYPED. A schedule made in WORK is named with its first step's words and shown under its workflow's name
     (workflow-edit.js shownNames) for as long as it has them. meta.autoName records that. A schedule made before the record was
     kept is known by its words alone, so the record is made before those words change. */
  const autoName = text => String(text || '').replace(/\s+/g, ' ').trim().slice(0, 64).trim();
  function keepAutoName(job, words) {
    if (!job || job.runsLine !== true || (job.meta && job.meta.autoName) || !autoName(words) || String(job.name || '').trim() !== autoName(words)) return job;
    return Object.assign({}, job, { meta: Object.assign({}, job.meta, { autoName: autoName(words) }) });
  }

  /* updateJob — patch the EDITABLE fields (and repeat.times). `id` is immutable: a patch.id is ignored,
     never copied. Changing the schedule re-anchors nextRunAt at `now` (unless the job is paused). */
  function updateJob(jobs, id, patch, ctx) {
    ctx = ctx || {}; patch = patch || {};
    const now = ctx.now || 0;
    return mapJob(jobs, id, (job) => {
      const next = Object.assign({}, Object.prototype.hasOwnProperty.call(patch, 'prompt') ? keepAutoName(job, job.prompt) : job);
      for (const k of EDITABLE) if (Object.prototype.hasOwnProperty.call(patch, k)) next[k] = patch[k];
      if (Object.prototype.hasOwnProperty.call(ctx, 'scriptDigest')) next.scriptDigest = SCRIPT_DIGEST_RE.test(String(ctx.scriptDigest || '')) ? String(ctx.scriptDigest) : null;
      if (Object.prototype.hasOwnProperty.call(ctx, 'grantDrive')) { next.grantDrive = GRANT_DRIVE_RE.test(String(ctx.grantDrive || '')) ? String(ctx.grantDrive) : null; delete next.imagesDrive; }   // a yes for everything covers images too
      if (GRANT_DRIVE_RE.test(String(ctx.imagesDrive || ''))) next.imagesDrive = String(ctx.imagesDrive);
      if (Object.prototype.hasOwnProperty.call(patch, 'misfire')) next.misfire = normMisfire(patch.misfire);
      // dockId: a safe id or nothing (a cleared/garbage value removes the key — the job fires at the entry dock)
      if (Object.prototype.hasOwnProperty.call(patch, 'dockId')) { if (ID_RE.test(String(patch.dockId == null ? '' : patch.dockId))) next.dockId = String(patch.dockId); else delete next.dockId; }
      // re-normalize through the whitelist: the EDITABLE loop above copies the RAW patch value, so without this
      // a patch could persist an ungrantable capability name (same trap misfire guards against).
      if (Object.prototype.hasOwnProperty.call(patch, 'unattendedGrants')) next.unattendedGrants = normGrants(patch.unattendedGrants);
      if (Object.prototype.hasOwnProperty.call(patch, 'origin')) next.origin = normOrigin(patch.origin);
      if (Object.prototype.hasOwnProperty.call(patch, 'noAgent')) next.noAgent = patch.noAgent === true;
      // re-normalize through the same === true rule as creation: a patch may never persist a truthy-ish value
      // that later reads as "this routine may buy a whole line" (see the runsLine note in makeJob).
      if (Object.prototype.hasOwnProperty.call(patch, 'runsLine')) next.runsLine = patch.runsLine === true;
      if (Object.prototype.hasOwnProperty.call(patch, 'attachToSession')) next.attachToSession = patch.attachToSession === true;
      if (Object.prototype.hasOwnProperty.call(patch, 'scriptTimeoutMs')) next.scriptTimeoutMs = Math.min(120000, Math.max(1000, parseInt(patch.scriptTimeoutMs, 10) || 30000));
      if (Object.prototype.hasOwnProperty.call(patch, 'enabledToolsets')) next.enabledToolsets = Array.isArray(patch.enabledToolsets) ? patch.enabledToolsets.slice() : null;
      if (Object.prototype.hasOwnProperty.call(patch, 'skills')) next.skills = normList(patch.skills, 8, /^[A-Za-z0-9_. -]{1,120}$/);
      if (Object.prototype.hasOwnProperty.call(patch, 'contextFrom')) next.contextFrom = patch.contextFrom == null ? null : normList(patch.contextFrom, 8, ID_RE);
      if (Object.prototype.hasOwnProperty.call(patch, 'monitorMode')) {
        next.monitorMode = patch.monitorMode === true;
        if (!next.monitorMode) { next.monitorHash = null; next.monitorLastCheckedAt = null; }
      }
      if (Object.prototype.hasOwnProperty.call(patch, 'enabledToolsets')) next.enabledToolsets = patch.enabledToolsets == null ? null : normList(patch.enabledToolsets, 16, /^[A-Za-z0-9:_-]{1,80}$/);
      if (patch.repeat && patch.repeat.times !== undefined) {
        const t = patch.repeat.times;
        next.repeat = Object.assign({}, job.repeat, { times: t == null ? null : Math.max(1, parseInt(t, 10) || 1) });
      }
      if (Object.prototype.hasOwnProperty.call(patch, 'schedule')) {
        next.schedule = patch.schedule || null;
        // "ONCE" WAS THE OLD SCHEDULE'S OWN LIMIT, not a number anybody chose: kept, a one-shot changed to every day ran one more time and
        // switched itself off as "finished its repeats" (12-24). The new schedule brings its own, and nothing of it has run yet.
        const wasOnce = !!(job.schedule && job.schedule.kind === 'once'), isOnce = !!(next.schedule && next.schedule.kind === 'once');
        if (wasOnce || isOnce) next.repeat = { times: isOnce ? 1 : (patch.repeat && patch.repeat.times != null ? next.repeat.times : null), completed: 0 };
        if (wasOnce && !isOnce && !next.enabled && ['completed', 'stopped', 'error'].includes(next.state)) next.state = 'paused';   // as below: it can run again
        next.scheduleDisplay = next.schedule && next.schedule.display ? next.schedule.display : '';
        // A NEW once-schedule on a SETTLED one-shot is a fresh commitment: clear the settled markers so the
        // new time genuinely arms. Without this, planTick's lastRunAt bar silently made every reschedule of
        // a completed one-shot a dead promise ("next in 3d" about a fire that could never happen). A plain
        // re-enable WITHOUT a new schedule stays refused (resumeJob's settled-one-shot guard).
        if (next.schedule && next.schedule.kind === 'once' && next.lastRunAt) {
          next.lastRunAt = null; next.fireClaim = null; next.heartbeatAt = null; delete next.cutOffAt;
          if (!next.enabled && (next.state === 'completed' || next.state === 'stopped' || next.state === 'error')) next.state = 'paused';   // re-armable again, honestly labeled
        }
        /* HOW MANY TIMES GOES WITH THE KIND OF SCHEDULE. A one-time routine moved to "every day" kept its "1 time": it ran once and switched
           itself off. One time is 1; a repeating one runs on unless a number was chosen, which it keeps, and it starts that number afresh
           once it is used up. A repeating one that is done after 1 run is that same old fault on a saved routine: it runs on too. */
        if (next.schedule) {
          const once = next.schedule.kind === 'once', was = !!job.schedule && job.schedule.kind === 'once', had = next.repeat || {};
          const chosen = !!patch.repeat && patch.repeat.times !== undefined, old = job.repeat || {};
          const used = old.times != null && (Number(old.completed) || 0) >= Number(old.times);
          if (once !== was || (used && !once)) next.repeat = { times: once ? 1 : chosen || !(was || (used && Number(old.times) === 1)) ? had.times : null, completed: 0 };
          if (used && !once && !next.enabled && ['completed', 'stopped', 'error'].includes(next.state)) next.state = 'paused';   // it can be switched on again
        }
        if (next.enabled) { next.nextRunAt = armAt(next.schedule, null, now, ctx && ctx.defaultTz); next.plannedAt = iso(now); }   // re-anchor at now
        next.retryAnchorAt = null;   // the OLD schedule's retry anchor must never phase-lock the new cadence
        next.retryCount = 0;         // nor its spent retries follow it to the new date (as resumeJob)
        next.occurrenceScope = null;
      }
      if (['agentId', 'model', 'provider', 'deliver', 'origin'].some(k => Object.prototype.hasOwnProperty.call(patch, k))) {
        next.blockedConfig = null;
        if (next.state === 'blocked_config') next.state = next.enabled ? 'scheduled' : 'paused';
      }
      return next;
    });
  }

  function pauseJob(jobs, id) {
    return mapJob(jobs, id, (job) => Object.assign({}, job, { enabled: false, state: 'paused', disabledReason: 'paused', disabledAt: null }));
  }

  /* setNext — the scheduler's look (cron.planTick's `next`) writes a repeating job's next time, and when it did: plannedAt, by which a later
     look sees that this one was made under a clock that stood ahead. When that is so (nx.clock) the rest of what the wrong clock wrote goes
     with it: the retry anchor, and the times of the last run and the last success. Nobody knows when that run really was, only that it was
     before now; lastRunClock says so and the page names no time. 'moved': the retry it stood in is over, so its count and scope are too. */
  function setNext(jobs, nx, now) {
    return mapJob(jobs, nx.jobId, (job) => {
      const next = Object.assign({}, job, { nextRunAt: iso(nx.nextAt), plannedAt: iso(now) });
      if (!nx.clock) return next;
      next.retryAnchorAt = null;
      if (nx.clock === 'moved') { next.retryCount = 0; next.occurrenceScope = null; }
      if (Date.parse(job.lastRunAt || '') > now) { next.lastRunAt = iso(now); next.lastRunClock = 'wrong'; }
      if (Date.parse(job.lastOkAt || '') > now) next.lastOkAt = iso(now);
      return next;
    });
  }

  function resumeJob(jobs, id, ctx) {
    const now = (ctx && ctx.now) || 0;
    return mapJob(jobs, id, (job) => {
      // A SETTLED ONE-SHOT is never re-armable (same guard as triggerJob): planTick permanently rejects a
      // once-job with lastRunAt set, so stamping it enabled+scheduled here promised "next run at <past>"
      // about a fire that can never happen — the exact claim the harness may never make.
      if (job.schedule && job.schedule.kind === 'once' && job.lastRunAt) return job;
      return Object.assign({}, job, {
        enabled: true, state: 'scheduled', nextRunAt: armAt(job.schedule, null, now, ctx && ctx.defaultTz), plannedAt: iso(now),
        // a deliberate re-enable forgives the failure streak: the counter restarts from zero and the
        // auto-disable reason is cleared (otherwise one more failure would re-pause it instantly).
        // The pre-pause retry anchor goes with it — a resumed job advances from ITS re-anchored
        // nextRunAt, never the grid of the failure it was paused during.
        consecutiveFailures: 0, disabledReason: null, disabledAt: null, retryAnchorAt: null, retryCount: 0, occurrenceScope: null
      });
    });
  }

  /* triggerJob — make a job DUE on the very next scheduler tick, without running it inline.

     This is NOT resumeJob. resumeJob RE-ANCHORS: it recomputes the next fire of the job's own schedule from
     `now`, which for a cron routine is the next matching WALL-CLOCK time — so "resume at 10:00 a `0 9 * * *`
     job" yields 09:00 TOMORROW and the job does not fire now at all. Using it as a trigger would report
     "queued to fire within a tick" about something a day away, which is precisely the kind of claim the
     harness may never make. A trigger instead writes nextRunAt = NOW, which planTick's dueAtOf reads back as
     already-due (it prefers the persisted nextRunAt over a fresh computation), so the job fires on the next
     tick through the ordinary unattended path and then advances normally from markRun. Same shape as the
     reference harness's trigger_job (cron/jobs.py), which also just stamps next_run_at = now.

     A paused job is un-paused, exactly as resume does — asking to fire a paused routine and having nothing
     happen is a silent no-op, and the caller is told (state comes back 'scheduled'). A one-shot that has
     ALREADY settled (lastRunAt set) is deliberately left alone: planTick treats a settled one-shot as
     permanently ineligible, so stamping it due would promise a fire that can never happen.

     A PERSON'S TRIGGER (cost fix W3.1). ctx.personAsked: the host was asked from a person's own run (routine.manage
     run_now in a message's run, never inside an unattended start), so the fire this makes due is that person's, not
     the schedule's. personAskedAt names the occurrence (the nextRunAt stamped here); the cron driver admits THAT fire
     without the unattended hold and outside its scope, and drops the mark in the same write that advances it. A
     trigger made inside an unattended start leaves its fire unattended, unless a person's is still waiting (the mark
     moves with the occurrence it re-stamps). A mark the occurrence no longer matches (a retry rewound nextRunAt)
     admits nothing. */
  function triggerJob(jobs, id, ctx) {
    const now = (ctx && ctx.now) || 0;
    return mapJob(jobs, id, (job) => {
      if (job.schedule && job.schedule.kind === 'once' && job.lastRunAt) return job;   // settled one-shot: never re-armable
      // a manual trigger owns the next fire completely — a stale retry anchor advancing from an old grid
      // after the triggered run settles would phase-shift the schedule the Commander just touched.
      const next = Object.assign({}, job, { enabled: true, state: 'scheduled', nextRunAt: iso(now), retryAnchorAt: null, occurrenceScope: null });
      const waiting = job.personAskedAt != null && job.personAskedAt === job.nextRunAt;   // a person's fire not taken yet
      if ((ctx && ctx.personAsked === true) || waiting) next.personAskedAt = iso(now);
      else delete next.personAskedAt;
      return next;
    });
  }

  // A claim that gives way without a settlement was a run the station stopped under. It is remembered (cutOffAt: when that run began) until a
  // run settles: the schedule still owes that run, so no page may say that it never ran (cron.js claimEndsAt).
  function cutOff(job) { return job.fireClaim != null ? Object.assign({}, job, { cutOffAt: iso(job.fireClaim) }) : job; }

  /* releaseHeldOnce — the unattended hold (cost fix W3.1) held a ONE-SHOT's fire: no run started, so the fire-claim the tick
     stamped (it says "in flight") is released and the one occurrence is rechecked at retryAt, the shape a blocked or an
     unchanged one-shot takes. A trigger then makes it due at once. A recurring job is returned as it is: the tick's advance
     already dropped its occurrence. No-op-safe on an absent or settled job. */
  function releaseHeldOnce(jobs, id, info) {
    const retryAt = info && info.retryAt;
    return mapJob(jobs, id, (job) => {
      if (!(job.schedule && job.schedule.kind === 'once') || job.lastRunAt) return job;
      const next = Object.assign({}, info && info.dead ? cutOff(job) : job, { fireClaim: null, heartbeatAt: null });   // dead: not this tick's own claim
      if (retryAt != null) next.nextRunAt = iso(retryAt);
      // (ops-1115 T1) the hold's receipt rides this same write (info.hold, at info.now), so a held one-shot pays one write
      if (info && info.hold) { const h = holdOf(info.hold, info.now); if (!sameHold(job.lastHold, h)) next.lastHold = h; }
      return next;
    });
  }

  /* markHeld — HELD ON THE RECORD (ops-1115 T1): the unattended hold (W3.1) held a recurring routine's fire. The additive
     job.lastHold = { at, binding, say } is the receipt the routine's card shows; lastStatus, the streaks, nextRunAt and NEEDS
     YOU are untouched (a hold is no run and no failure), and markRun removes it on the next real fire. The same hold again
     returns the job unchanged (its first time kept). Pure: `now` is injected. Older builds ignore the field (loadEnvelope). */
  function holdOf(hold, now) {
    return { at: iso(now || 0), binding: String((hold && hold.binding) || '').slice(0, 60), say: String((hold && hold.say) || '').slice(0, 240) };
  }
  function sameHold(was, h) { return !!was && typeof was === 'object' && was.binding === h.binding && was.say === h.say; }
  function markHeld(jobs, id, hold, ctx) {
    const h = holdOf(hold, ctx && ctx.now);
    // A hold that takes a repeating routine's retry drops that occurrence (the tick advanced past it), so the retry's own state goes with
    // it: the next fire is a new occurrence, never a second try of this one under its idempotency scope. A one-shot keeps its one.
    const dropped = (job) => (Number(job.retryCount) > 0 && !(job.schedule && job.schedule.kind === 'once') ? { retryCount: 0, retryAnchorAt: null, occurrenceScope: null } : null);
    return mapJob(jobs, id, (job) => (sameHold(job.lastHold, h) ? job : Object.assign({}, job, { lastHold: h }, dropped(job))));
  }

  function removeJob(jobs, id) { return (jobs || []).filter(j => !(j && j.id === id)); }

  /* claimOnceFire — G4.5: stamp a one-shot's FIRE-CLAIM at fire time (the advance-before-run analog for a
     non-recurring job). The host calls this for each due one-shot it is about to launch and PERSISTS the
     result BEFORE launching, so a crash-restart inside the run window sees the claim and does not re-fire
     (planTick suppresses a fresh-claimed one-shot; a zombie claim past maxRunMs is reclaimed). `now` is the
     fire instant ms (injected). No-op shape on a non-once job (still records the attempt timestamp). The
     claim is cleared by markRun on settlement, so it only ever marks an in-flight run. */
  function claimOnceFire(jobs, id, ctx) {
    const now = (ctx && ctx.now) || 0;
    // NS-0: do NOT stamp heartbeatAt here — the heartbeat is proof a run is ACTUALLY EMITTING progress, which a
    // just-claimed (or no-capability, never-launched) one-shot has not yet done. Leaving heartbeatAt null means
    // planTick falls through to the pure maxRunMs fireClaim reclaim (unchanged backoff for a non-firing one-shot);
    // once the run emits its first progress event, renewOnceHeartbeat sets a fresh heartbeat that extends liveness.
    return mapJob(jobs, id, (job) => { const next = Object.assign({}, cutOff(job), { fireClaim: now, lastFireAttemptAt: iso(now) }); delete next.claimOutside; return next; });
  }

  /* noteOutsideStart — the claimed one-shot's work is now with an outside agent (agy/steps.js), which acts with its own tools. The claim
     names that run from here on, written before the agent is handed anything: should the holder die, planTick answers `cut` for this
     job, never `fire`, because a second fire would do the whole job again. Read only beside a live fireClaim, so a settled job's is inert. */
  function noteOutsideStart(jobs, id, runId) {
    return mapJob(jobs, id, (job) => (job.fireClaim == null || !runId ? job : Object.assign({}, job, { claimOutside: String(runId).slice(0, 100) })));
  }

  /* renewOnceHeartbeat — NS-0: bump a one-shot's durable liveness timestamp to `now` (the driver calls this on
     each run-progress event so an in-flight run keeps proving it is alive). No-op-safe on a non-once/absent job.
     Only meaningful while a fireClaim is live; markRun clears BOTH on settlement so a stale heartbeat never
     wedges the job. Pure: `now` is injected. Kept minimal (heartbeat only) so a hot renewal path is cheap. */
  function renewOnceHeartbeat(jobs, id, ctx) {
    const now = (ctx && ctx.now) || 0;
    return mapJob(jobs, id, (job) => (job.fireClaim == null ? job : Object.assign({}, job, { heartbeatAt: now })));
  }

  /* markDelivery — DELIVERY OUTCOME (2026-07-15 audit): record the result of a channel-notification send
     for this job, separate from the run outcome (a routine can succeed while its ping fails — that failure
     must be durable and visible, never swallowed). result = { ok:bool, error?:string, channel?:string }.
     Pure: `now` is injected. No-op-safe on an absent job (mapJob leaves the array unchanged). */
  // A later occurrence must never overwrite an undelivered result. Bound retained
  // work through backpressure, not by discarding the oldest notification.
  const MAX_PENDING_DELIVERIES = 100;
  function pendingDeliveries(job) {
    return (Array.isArray(job && job.deliveryBacklog) ? job.deliveryBacklog : [])
      .concat(job && job.finalization ? [job.finalization] : [])
      .filter(f => f && f.state === 'pending');
  }
  function publicationReleasePending(f) {
    // Malformed/future proof remains held, not silently dropped during a later settlement.
    if (!f || !Object.prototype.hasOwnProperty.call(f, 'historyPublications')) return false;
    if (!historyPublication) return true;
    historyPublication.receipts(f.historyPublications); // malformed proof blocks mutation; its bytes remain held
    return f.historyPublications.length > 0 && f.historyReleased !== true;
  }
  function publicationReleases(job) {
    const all = (Array.isArray(job && job.deliveryBacklog) ? job.deliveryBacklog : []).concat(job && job.finalization ? [job.finalization] : []);
    for (const f of all) if (f && Object.prototype.hasOwnProperty.call(f, 'historyPublications')) publicationReceipts(job, f, f.historyPublications);
    return all.filter(f => f && f.state === 'delivered' && publicationReleasePending(f));
  }
  function publicationTargets(f) {
    const mode = String(f.deliver || 'local'), origin = f.origin || {};
    if (mode === 'origin') return origin.target ? [String(origin.target)] : origin.channel && origin.chatId ? ['@origin'] : [];
    return mode.startsWith('targets:') ? [...new Set(mode.slice(8).split(',').map(t => t.trim()).filter(Boolean))] : [];
  }
  function publicationReceipts(job, f, raw) {
    if (!historyPublication) throw new Error('The schedule publication owner is unavailable');
    return historyPublication.receipts(raw, { jobId: job.id, runId: f.runId,
      agentId: (f.deliveryContext || job).agentId, targets: publicationTargets(f) });
  }
  function markPublicationReleased(jobs, id, result) {
    return mapJob(jobs, id, job => {
      const matches = f => f && f.runId === result.runId;
      const update = f => {
        const current = publicationReceipts(job, f, f.historyPublications);
        const proof = publicationReceipts(job, f, result.historyPublications);
        if (f.state !== 'delivered' || !current.length) throw new Error('Only completed schedule publications can be released');
        if (!historyPublication.same(current, proof)) throw new Error('The released publication receipt changed');
        return Object.assign({}, f, { historyReleased: true });
      };
      const next = Object.assign({}, job);
      if (matches(job.finalization)) next.finalization = update(job.finalization);
      if (Array.isArray(job.deliveryBacklog)) next.deliveryBacklog = job.deliveryBacklog.map(f => matches(f) ? update(f) : f)
        .filter(f => f.state === 'pending' || publicationReleasePending(f));
      return next;
    });
  }

  function markDelivery(jobs, id, result, ctx) {
    result = result || {}; ctx = ctx || {};
    const now = ctx.now || 0;
    const ok = result.ok === true;
    return mapJob(jobs, id, (job) => {
      publicationReleases(job); // validate prior proof before changing any result or status
      const error = ok ? null : String(result.error != null ? result.error : 'delivery failed') +
        (result.channel ? ' [' + String(result.channel) + ']' : '');
      const next = Object.assign({}, job, { lastDeliveryAt: iso(now), lastDeliveryOk: ok, lastDeliveryError: error });
      // Legacy notifier outcomes lack a run id; they may update the status line,
      // but cannot acknowledge unrelated durable result receipts.
      const matches = f => f && result.runId && String(result.runId) === String(f.runId);
      const update = f => {
        const attempts = (f.attempts || 0) + 1;
        const hasPrior = Object.prototype.hasOwnProperty.call(f, 'historyPublications');
        const hasNext = Object.prototype.hasOwnProperty.call(result, 'historyPublications');
        const attached = (f.deliveryContext || job).attachToSession === true;
        let publication = {};
        if (hasPrior || hasNext || (attached && f.outcome !== 'silent' && publicationTargets(f).length)) {
          const old = publicationReceipts(job, f, hasPrior ? f.historyPublications : []);
          const added = publicationReceipts(job, f, hasNext ? result.historyPublications : []);
          const byTarget = new Map(old.map(p => [p.target, p]));
          for (const proof of added) {
            if (byTarget.has(proof.target) && !historyPublication.same(byTarget.get(proof.target), proof)) throw new Error('The schedule publication receipt conflicts with its saved identity');
            byTarget.set(proof.target, proof);
          }
          const all = publicationReceipts(job, f, [...byTarget.values()]);
          const givenUp = Array.isArray(result.givenUpTargets) ? result.givenUpTargets : f.givenUpTargets || [];
          const delivered = Array.isArray(result.deliveredTargets) ? result.deliveredTargets.slice(0, 16) : f.deliveredTargets || [];
          if (all.some(p => !delivered.includes(p.target))) throw new Error('The schedule publication has no completed transport receipt');
          if (all.some(p => givenUp.includes(p.target))) throw new Error('A refused target cannot claim schedule publication');
          if (ok && attached && f.outcome !== 'silent' && publicationTargets(f).some(t => !byTarget.has(t))) throw new Error('The schedule publication is incomplete');
          publication = { historyPublications: all, historyReleased: f.historyReleased === true && historyPublication.same(old, all) };
        }
        return Object.assign({}, f, {
          state: ok ? 'delivered' : 'pending', attempts: attempts,
          deliveredAt: ok ? iso(now) : null, lastError: error,
          deliveredTargets: Array.isArray(result.deliveredTargets) ? result.deliveredTargets.slice(0, 16) : (f.deliveredTargets || []),
          // the targets the host gave up on for good (routine-delivery.js): kept with the receipt, so a later ask never sends
          // to them again once the host's own bounded record of that refusal is gone
          givenUpTargets: Array.isArray(result.givenUpTargets) ? result.givenUpTargets.slice(0, 16) : (f.givenUpTargets || []),
          nextAttemptAt: ok ? null : iso(now + Math.min(900000, 60000 * Math.pow(2, Math.min(attempts - 1, 4))))
        }, publication);
      };
      if (matches(job.finalization)) next.finalization = update(job.finalization);
      if (Array.isArray(job.deliveryBacklog)) next.deliveryBacklog = job.deliveryBacklog
        .map(f => matches(f) ? update(f) : f).filter(f => f.state === 'pending' || publicationReleasePending(f));
      return next;
    });
  }

  /* ONE CURRENT RESULT PER CHAT (upgrade review 2026-10-23). 0.13.x sent a routine's reply as one message, so every
     digest past Telegram's 4096 / Discord's 2000 characters stayed `pending` for good (retried, never expired) and
     each later fire queued another behind it. 0.14 splits long replies, so all of those became deliverable at once:
     the first boot sent weeks of old digests in a burst. A chat gets the routine's NEWEST result per destination;
     the older idle ones are closed as 'superseded' (never resent) and the newest carries the count, so the delivery
     says how many earlier results did not come. Returns the SAME array when nothing changes. Pure: `now` is injected.
     Who replaces whom (review 2026-10-23):
       * a [SILENT] result sends nothing, so it never replaces a result and is never counted as one — it is left to
         be acknowledged on its own (a monitor's quiet fire must not swallow the alert still waiting before it);
       * a failure notice never replaces a real result: per destination the keepers are the newest result AND, when
         it is newer still, the newest failure notice; every other receipt goes to the nearest NEWER keeper;
       * `busy` = run ids whose send is in flight or whose acknowledgement is not yet on disk. A busy receipt is
         never superseded (it may already have landed), and never takes over others either: its text is already on
         the wire, so a count it gained could never be said. Receipts whose keeper is busy wait for a later pass. */
  function deliveryDestination(f) {
    const o = (f && f.origin) || {};
    return [String((f && f.deliver) || 'local'), o.target || '', o.channel || '', o.chatId || '', o.threadId || '', o.sessionId || '', o.streamId || ''].join('\u0001');
  }
  function supersedeDeliveries(jobs, id, ctx) {
    ctx = ctx || {};
    const job = getJob(jobs, id);
    publicationReleases(job);
    const pending = pendingDeliveries(job).filter(f => f.outcome !== 'silent');
    if (pending.length < 2) return jobs;
    const busy = (Array.isArray(ctx.busy) ? ctx.busy : []).map(String);
    const isBusy = f => busy.indexOf(String(f.runId)) >= 0 || (Array.isArray(f.historyPublications) && f.historyPublications.length > 0);
    const byDest = new Map();   // destination -> its receipts, oldest first (pendingDeliveries is oldest-first)
    for (const f of pending) {
      const d = deliveryDestination(f);
      if (!byDest.has(d)) byDest.set(d, []);
      byDest.get(d).push(f);
    }
    const drop = new Map();     // superseded receipt -> the receipt that replaces it
    for (const list of byDest.values()) {
      let result = -1, failure = -1;
      list.forEach((f, i) => { if (f.outcome === 'failed') failure = i; else result = i; });
      const keepers = [result, failure > result ? failure : -1].filter(i => i >= 0).sort((a, b) => a - b);
      list.forEach((f, i) => {
        if (keepers.indexOf(i) >= 0 || isBusy(f)) return;
        const k = keepers.find(x => x > i);
        if (k != null && !isBusy(list[k])) drop.set(f, list[k]);
      });
    }
    if (!drop.size) return jobs;
    const gained = new Map();   // a superseded receipt hands on the count it was already carrying
    for (const [f, keep] of drop) gained.set(keep, (gained.get(keep) || 0) + 1 + (Number(f.superseded) || 0));
    const at = iso(ctx.now || 0);
    const mark = f => {
      if (drop.has(f)) return Object.assign({}, f, { state: 'superseded', supersededAt: at, supersededBy: String(drop.get(f).runId || ''), nextAttemptAt: null });
      if (gained.has(f)) return Object.assign({}, f, { superseded: (Number(f.superseded) || 0) + gained.get(f) });
      return f;
    };
    return mapJob(jobs, id, (j) => {
      const next = Object.assign({}, j);
      if (j.finalization) next.finalization = mark(j.finalization);
      if (Array.isArray(j.deliveryBacklog)) next.deliveryBacklog = j.deliveryBacklog.map(mark).filter(f => f && (f.state === 'pending' || publicationReleasePending(f)));
      return next;
    });
  }
  /* A routine the Commander PAUSED keeps its undelivered results until it is resumed — pausing it must not be the
     moment its old results start arriving. A completed one-shot, an exhausted repeat and an auto-paused routine are
     not 'paused' (their last result is the notice the Commander needs) and deliver as before. With a `receipt`, it answers for that one
     result: a RUN NOW the Commander pressed on the paused routine (receipt.pausedAtStart, markRun) is theirs to see now, never held (review
     7.1: it waited for a resume that might never come). Without one, it answers whether the routine itself is paused by the Commander. */
  function deliveriesHeld(job, receipt) {
    return !!(job && job.enabled === false && job.state === 'paused') && !(receipt && receipt.pausedAtStart === true);
  }
  /* undeliveredCount(job) -> the routine's results that have not reached their destination: every pending receipt plus
     the earlier ones it superseded. This, not the receipt count, is what MAX_PENDING_DELIVERIES bounds — a chat that
     refuses every message (bot blocked, chat deleted) keeps ONE receipt after the collapse, and counting receipts alone
     let such a routine fire (and spend) forever. Once a result lands, its count is spent and the routine runs again. */
  function undeliveredCount(job) {
    return pendingDeliveries(job).reduce((n, f) => n + 1 + Math.max(0, Number(f.superseded) || 0), 0) + publicationReleases(job).length;
  }

  function markBlockedConfig(jobs, id, info, ctx) {
    info = info || {}; ctx = ctx || {};
    const now = ctx.now || 0;
    return mapJob(jobs, id, (job) => {
      const fingerprint = String(info.fingerprint || '').slice(0, 200);
      const same = !!(job.blockedConfig && job.blockedConfig.fingerprint === fingerprint);
      const blocked = {
        fingerprint: fingerprint,
        reason: String(info.reason || 'the schedule is not set up completely').slice(0, 1000),
        since: same ? job.blockedConfig.since : iso(now),
        alertedAt: info.alerted ? (same && job.blockedConfig.alertedAt ? job.blockedConfig.alertedAt : iso(now))
          : (same ? job.blockedConfig.alertedAt || null : null)
      };
      const next = Object.assign({}, job, {
        state: 'blocked_config', blockedConfig: blocked, fireClaim: null, heartbeatAt: null,
        lastError: blocked.reason, lastReason: 'blocked_config', lastStatus: 'error',
        lastOutcome: null, lastFailureCode: null   // no run ended: an earlier run's outcome must not speak for this record (its fire's receipt, lastFire, stays the fire's)
      });
      // A blocked one-shot otherwise remains due every scheduler tick. Recheck at a bounded time without
      // finalizing its only occurrence; a configuration edit clears the block and can re-anchor/trigger it.
      if (job.schedule && job.schedule.kind === 'once' && info.retryAt != null) next.nextRunAt = iso(info.retryAt);
      return next;
    });
  }

  function clearBlockedConfig(jobs, id) {
    return mapJob(jobs, id, (job) => {
      if (!job.blockedConfig && job.state !== 'blocked_config') return job;
      const cleared = Object.assign({}, job, { blockedConfig: null, state: job.enabled ? 'scheduled' : 'paused', lastError: null });
      delete cleared.lastRetryHeld;   // it explained the error just cleared
      return cleared;
    });
  }

  function markMonitorCheck(jobs, id, info, ctx) {
    info = info || {}; ctx = ctx || {};
    return mapJob(jobs, id, (job) => {
      const next = Object.assign({}, job, {
        monitorLastCheckedAt: iso(ctx.now || 0),
        monitorHash: info.commit === true ? String(info.hash || '').slice(0, 200) : (job.monitorHash || null)
      });
      if (info.unchanged === true) {
        next.fireClaim = null; next.heartbeatAt = null;
        if (job.schedule && job.schedule.kind === 'once' && info.retryAt != null) next.nextRunAt = iso(info.retryAt);
      }
      return next;
    });
  }

  /* markUnfireable — a job whose schedule can never fire (malformed/unknown kind). Idempotent: the mark is
     applied ONCE (the lastError sentinel is the durable dedup key) so a tick never re-writes it. Returns the
     same array reference when nothing changed, so the host can tell "marked now" from "already marked". */
  const UNFIREABLE_ERROR = 'schedule-unfireable';
  function markUnfireable(jobs, id, ctx) {
    ctx = ctx || {};
    const cur = getJob(jobs, id);
    if (!cur || cur.lastError === UNFIREABLE_ERROR) return jobs;
    return mapJob(jobs, id, (job) => Object.assign({}, job, {
      lastStatus: 'error', lastError: UNFIREABLE_ERROR, state: 'error', lastErrorAt: iso(ctx.now || 0),
      // no run ended: an earlier run's outcome AND its reason must not speak for this record (the card read "✕ done"); lastFire stays the fire's
      lastOutcome: null, lastFailureCode: null, lastReason: UNFIREABLE_ERROR
    }));
  }

  /* lastFireOf(job) -> the record's receipt of its LAST FIRE { runId, outcome, failureCode, reason }, or null (review 6.1). A fire's
     outcome is bound to the fire: markRun and markInterrupted write the receipt with lastRunId, and a mark that runs no fire (a config
     block: markBlockedConfig; an unfireable schedule: markUnfireable) never touches it. Those marks clear lastOutcome — the routine's
     STATUS readers (the card, WorkView, routine.list) read the block there — while lastRunId still names the previous fire: keyed on
     lastOutcome, a HELD fire (its entry run's row reads 'succeeded': a hold is its line's, RunOutcome.ofLine) read as a success on the
     page, in the away briefing and in RUN HISTORY once its routine was blocked. A record settled before the receipt keeps its fire's
     outcome in lastOutcome (null once such a mark cleared it). The page reads the same receipt (autosessions.js fireOfRecord). */
  function lastFireOf(job) {
    if (!job || !job.lastRunId) return null;
    const f = job.lastFire, runId = String(job.lastRunId);
    if (f && typeof f === 'object' && String(f.runId || '') === runId) return { runId: runId, outcome: f.outcome || null, failureCode: f.failureCode || null, reason: f.reason || null };
    return { runId: runId, outcome: job.lastOutcome || null, failureCode: job.lastFailureCode || null, reason: job.lastReason || null };
  }

  /* THE FIRES' RECEIPTS (review 6.2). lastFire is the LAST fire's receipt only: once its routine fired again, a HELD fire (its entry run's
     row reads 'succeeded') fell back to that row, and RUN HISTORY, the away briefing and the page's backfill read the hold as a success —
     a daily digest held on Monday read "✓ ok" from Tuesday on. markRun and markInterrupted also keep the receipt of each fire that did NOT
     succeed (fireReceipts, newest last, at most MAX_FIRE_RECEIPTS): a succeeded fire's entry row already reads succeeded (a work line can
     hold a fire, never rescue one: RunOutcome.ofLine), so a fire with no receipt reads its row. firesOf(job) -> every receipt the record
     keeps, the last fire's last; fireOf(job, runId) -> that fire's receipt, or null. */
  const MAX_FIRE_RECEIPTS = 50;   // RUN HISTORY's own page limit (GET /api/cron/history)
  const isReceipt = f => !!(f && typeof f === 'object' && f.runId != null && String(f.runId));
  function withFireReceipt(job, receipt) {
    const runId = isReceipt(receipt) ? String(receipt.runId) : '';
    const kept = (Array.isArray(job.fireReceipts) ? job.fireReceipts : []).filter(f => isReceipt(f) && String(f.runId) !== runId);
    if (runId && receipt.outcome && receipt.outcome !== 'succeeded') {
      const failureCode = receipt.failureCode ? String(receipt.failureCode).slice(0, 80) : null;
      kept.push({ runId: runId, outcome: String(receipt.outcome).slice(0, 40), failureCode: failureCode, reason: receipt.reason != null ? String(receipt.reason).slice(0, 120) : null });
    }
    return kept.slice(-MAX_FIRE_RECEIPTS);
  }
  function firesOf(job) {
    if (!job) return [];
    const last = lastFireOf(job);
    const ring = (Array.isArray(job.fireReceipts) ? job.fireReceipts : []).filter(f => isReceipt(f) && (!last || String(f.runId) !== last.runId))
      .map(f => ({ runId: String(f.runId), outcome: f.outcome || null, failureCode: f.failureCode || null, reason: f.reason || null }));
    return last ? ring.concat([last]) : ring;
  }
  function fireOf(job, runId) {
    const id = runId == null ? '' : String(runId);
    return id ? (firesOf(job).filter(f => f.runId === id).pop() || null) : null;
  }

  /* markInterrupted — a RECURRING routine's run whose process died between fire and settlement (advance-before-run
     already moved nextRunAt; markRun never ran). Honest abandonment: the record names THAT run instead of still
     reporting the previous occurrence's ok. Nothing is re-armed, finalized or counted toward auto-pause — the run may
     have acted, and its review/continuation lives in run recovery. A one-shot keeps its own fire-claim reclaim (G4.5),
     unless the run was on an outside agent (info.closed, agy/steps.js): nothing continues that one and nothing may start it again, so
     the one-shot it was the fire of is settled for good (RUN NOW or a new time runs it again, on the person's word). A press made before
     its time was an extra run, and leaves it waiting. Its time is its own date, schedule.runAt (text in an old save), as in markRun: one that
     was held or blocked past it carries a later nextRunAt, one moved while paused or finished an older one or none. nextRunAt counts where it
     was asked for sooner than its date, retryAnchorAt between tries (a new date clears it; tries spent on the old one say nothing).
     A record that already settled this run or a LATER occurrence is left exactly as it is (idempotent per boot). */
  function markInterrupted(jobs, id, info) {
    info = info || {};
    const runId = String(info.runId || ''), startedAt = Number(info.startedAt) || 0;
    return mapJob(jobs, id, (job) => {
      const kind = job.schedule && job.schedule.kind, once = info.closed === true && kind === 'once';
      if (!runId || !startedAt || job.lastRunId === runId || !(once || kind === 'interval' || kind === 'cron')) return job;
      const last = job.lastRunAt ? Date.parse(job.lastRunAt) : NaN;
      if (isFinite(last) && last >= startedAt) return job;
      if (once) {
        const askedSooner = job.enabled !== false && Date.parse(job.nextRunAt || '') <= startedAt;
        if (job.lastRunAt || !(job.retryAnchorAt || askedSooner || !(cron.onceAt(job.schedule) > startedAt))) return job;
      }
      const receipt = { runId: runId, outcome: 'interrupted', failureCode: null, reason: 'interrupted' };
      const next = Object.assign({}, job, { lastRunId: runId, lastRunAt: iso(startedAt), lastStatus: 'error', lastReason: 'interrupted',
        lastOutcome: 'interrupted', lastFailureCode: null, lastFire: receipt, fireReceipts: withFireReceipt(job, receipt),
        lastError: String(info.error || 'interrupted: StarNet stopped before this run finished'), state: job.enabled === false ? job.state : 'error' });
      if (once) Object.assign(next, { enabled: false, nextRunAt: null, state: 'error', fireClaim: null, heartbeatAt: null, retryCount: 0, retryAnchorAt: null, occurrenceScope: null });
      return next;
    });
  }

  // ctx.taint: the WRITING run's taint source (host-proven), or none. A note a tainted run wrote carries it, and the run that
  // reads it back inherits it (GHSA-2hpj #5): otherwise a page read today could steer tomorrow's untainted fire. A write
  // replaces the whole note, so a clean write clears the stamp.
  function setNotepad(jobs, id, text, ctx) {
    ctx = ctx || {};
    return mapJob(jobs, id, (job) => Object.assign({}, job, {
      notepad: String(text == null ? '' : text).slice(0, 8000),
      notepadUpdatedAt: iso(ctx.now || 0),
      notepadTaint: typeof ctx.taint === 'string' && ctx.taint.trim() ? ctx.taint.trim().slice(0, 200) : null
    }));
  }

  /* markRun — record the outcome of a fired run. `result = { runId, status:'ok'|'error'|'stopped', reason, error, transient, pausedAtStart }`
     (pausedAtStart: the fire started on a routine the Commander had already paused — a RUN NOW press; review 7.1).
     ctx = { now, maxRetries=3, backoffMs=90000 }.

       - transient error with retries left -> back off (nextRunAt = now + backoffMs), retryCount++, stay
         eligible (lastRunAt UNTOUCHED so it re-fires; repeat.completed NOT incremented). Bounded retry, no storm.
       - otherwise (success / permanent error / retries exhausted) -> finalize the occurrence: stamp
         lastRunAt, reset retryCount, increment repeat.completed, then:
           * one-shot OR finite repeat exhausted -> enabled:false, state:'completed' (ok) / 'error' (failed).
           * recurring continues -> on success leave nextRunAt as planTick already advanced it (advance-
             before-run); on a terminal error re-arm one period out and flag state:'error' but stay ENABLED
             (never silently disable a recurring job). */
  function markRun(jobs, id, result, ctx) {
    result = result || {}; ctx = ctx || {};
    const now = ctx.now || 0;
    const maxRetries = ctx.maxRetries != null ? ctx.maxRetries : 3;
    const backoffMs = ctx.backoffMs != null ? ctx.backoffMs : 90000;
    const maxConsecutive = ctx.maxConsecutiveFailures != null ? ctx.maxConsecutiveFailures : DEFAULT_MAX_CONSECUTIVE_FAILURES;
    return mapJob(jobs, id, (job) => {
      const ok = result.status === 'ok';
      /* A STOP IS ITS OWN OUTCOME (review r7, the family law: never reported or counted as a failure, never as a success). A fire someone
         stopped (Stop, pausing the routine mid-run, deleting it, E-STOP, a STOP on its work line: cron-driver finishFire's status 'stopped',
         its outcome 'stopped') records lastStatus 'stopped', leaves the failure streak exactly as it was (it neither resets nor counts toward
         the consecutive-failure auto-pause), and never flags the routine 'error'. */
      const stopped = !ok && (result.status === 'stopped' || result.outcome === 'stopped');
      /* A SPEND-CHECK PAUSE IS NO BROKEN ROUTINE (B1, stabilization plan C0-5). While spend history is incomplete (an open or
         damaged spend item) the shipped soft rail pauses unattended work and a limit the Commander chose refuses it (budget.js
         check: paused / strict); both end the run 'error' with failureCode spend_history_unavailable (loop.js stopForSpend),
         and the fire hands that code on (cron-driver finishFire). Counting it toward the auto-pause switched a station's hourly
         routines off within five hours of one stale receipt, and settling the receipt turned none of them back on. Such a fire
         stays a FAILURE (lastStatus and state 'error', its code kept: NEEDS YOU lists it with its way out, COUNT AS; a stop it
         would skip), leaves the streak exactly as it was, never trips the auto-pause, and the routine stays on its schedule. */
      const spendPaused = !ok && !stopped && ['spend_history_unavailable', 'spend_limits_unread'].includes(String(result.failureCode || ''));   // the second: saved limits that could not be read
      /* PAUSED WHILE IT RAN (review r7): pausing a routine writes pauseJob (enabled false, state 'paused') BEFORE its running fire is
         aborted, and the settlement then rewrote 'paused' to 'error' (or 'scheduled'), re-armed nextRunAt and — with prior failures —
         relabelled the Commander's own pause 'consecutive-failures'. deliveriesHeld read false, so the result went out at once instead
         of waiting for the resume. The Commander's pause stands: no re-arm, no relabel, the result held. */
      const pausedByYou = job.enabled === false && job.state === 'paused';
      /* RUN NOW ON A PAUSED ROUTINE (review 7.1): the button stays live on a paused routine, and that press settles here too. A fire that
         STARTED on the paused routine (result.pausedAtStart: handleCronRun's lease records it at the press, finishFire hands it on) was
         asked for by hand: the pause still stands (no re-arm, no relabel), but its result is not held for the resume — its receipt says
         pausedAtStart and deliveriesHeld lets it go. Only a fire the routine was paused WHILE it ran waits. */
      const askedWhilePaused = pausedByYou && result.pausedAtStart === true;
      const isOnce = !!(job.schedule && job.schedule.kind === 'once');
      /* RUN NOW IS AN EXTRA RUN, NOT THE SCHEDULED ONE (2026-12-10). A press by hand (result.manual: handleCronRun's lease, handed on
         by finishFire) settled exactly like the routine's own fire: a one-shot still waiting for its time was switched off with its
         time erased (the press silently cancelled it), and a routine with a repeat limit lost one of its counted runs. A press now
         leaves the schedule as it found it: a one-shot stays whatever it was (waiting, paused or finished) and no repeat is counted.
         It also takes no automatic retry on those two kinds: the retry is a scheduled fire, which would use the occurrence up after
         all; the failure is in front of the person who pressed, and the press can be made again.
         THE ONE PRESS THAT IS THE ROUTINE'S OWN RUN (review round 1): a one-shot whose time has already come (it fell due while
         scheduling was stopped or held, or it is waiting between retries) and has not run yet. Pressing RUN NOW on that is how a
         person gets it done, so the press settles as its fire; leaving it armed ran its work a second time on resume. */
      // Judged at the PRESS (result.manualAt, the press lease's start), never at this settlement: a press made five minutes before the
      // one-shot's time whose run ends a minute after it is still an extra run. Judged at the end, a press that was stopped or
      // failed across that instant finished the one-shot for good, unrun (review of the round 1 fix).
      const pressedAt = Number.isFinite(result.manualAt) ? Number(result.manualAt) : now;
      /* AND BY THE ONE-SHOT'S OWN DATE, schedule.runAt (0.17 review A6), not by nextRunAt alone: a one-shot moved while it was paused still
         carries its old nextRunAt (ENABLE re-anchors it), and one given a new date after it finished carries none, so once the old time had
         passed a press counted as the run and the new date never ran. The other way round, one moved to an earlier date, or held past its own
         (releaseHeldOnce looks again later), took the press for an extra run and ran a second time. nextRunAt still counts where an armed
         one-shot was asked for sooner than its date (triggerJob), and retryAnchorAt where it is between retries. */
      const askedSooner = job.enabled !== false && Date.parse(job.nextRunAt || '') <= pressedAt;
      const onceOwed = isOnce && !job.lastRunAt && (!!job.retryAnchorAt || askedSooner || !(cron.onceAt(job.schedule) > pressedAt));
      const manual = result.manual === true && !onceOwed;
      /* GIVEN A NEW TIME WHILE IT RAN (0.17 hold). RESCHEDULE answers "rescheduled" during the job's own run too, and that run's end then
         finished the one-shot and wiped the new time: it never ran. result.firedFor is the date this fire was launched for (cron-driver's
         lease; null for a job that was repeating then). Another date now is a run still owed: this one is settled and the date stands. A
         failure takes no retry, which would use the new date up. The press below already goes by its own instant. */
      const moved = isOnce && result.manual !== true && result.firedFor !== undefined && cron.onceAt(job.schedule) !== result.firedFor;
      const counted = isOnce || (job.repeat && job.repeat.times != null);
      /* NO AUTOMATIC RETRY ONCE THE RUN HAS CHANGED SOMETHING (replay-safety.js, 2026-12-10). The retry below is a new run from the
         first turn, so it repeats whatever the failed attempt already did: the message goes out twice, the command runs twice.
         result.changed (cron-driver: the tool calls of this fire that started and are not repeatable) holds it: the fire settles as
         a failure that says why, counts as one, and the next scheduled occurrence runs as usual. A fire that only read (and kept
         its own checklist) still retries exactly as before. */
      const changed = Array.isArray(result.changed) ? result.changed.map(function (t) { return String(t == null ? '' : t).slice(0, 80); }).filter(Boolean).slice(0, 6) : [];
      const next = Object.assign({}, job);
      delete next.cutOffAt;
      delete next.lastHold;   // a real fire ends the hold receipt (markHeld); deleted, not nulled, so a record that never held is unchanged
      next.lastRunId = result.runId != null ? String(result.runId) : job.lastRunId;
      next.lastReason = result.reason != null ? String(result.reason) : null;
      // TYPED OUTCOMES (additive): the run's outcome code (frontend/app/runoutcome.js) — a 'done' reason can still be cut_short
      next.lastOutcome = result.outcome != null ? String(result.outcome).slice(0, 40) : null;
      next.lastFailureCode = result.failureCode ? String(result.failureCode).slice(0, 80) : null;   // which failure (rate_limit, …): the card names it
      // the FIRE's receipt (review 6.1: lastFireOf): bound to its runId, so a later block or unfireable mark never unsays it
      next.lastFire = { runId: next.lastRunId != null ? String(next.lastRunId) : null, outcome: next.lastOutcome, failureCode: next.lastFailureCode, reason: next.lastReason };
      next.fireReceipts = withFireReceipt(job, next.lastFire);   // review 6.2: and kept per fire once its routine fires again (firesOf / fireOf)
      next.lastStatus = ok ? 'ok' : (stopped ? 'stopped' : 'error');
      next.lastError = ok ? null : (result.error != null ? String(result.error) : 'error');
      if (ok && result.output != null) next.lastOutput = String(result.output).slice(0, 32000);
      // the WORK LINE's stop facts for this fire (routing/line-fire.js lineFacts): null = no line, or a clean one
      next.lastLine = lineFactsOf(result.line);
      // the calls this fire's lead run was not allowed (refusedFactsOf): kept beside whatever status the fire settled with, and the key
      // DELETED, not nulled, on a fire with none, so a record nothing was ever refused on is unchanged (as lastHold above)
      const refused = refusedFactsOf(result.refused, next.lastRunId);
      if (refused) next.lastRefused = refused; else delete next.lastRefused;
      if (ok && result.monitorHash != null) {
        next.monitorHash = String(result.monitorHash).slice(0, 200);
        next.monitorLastCheckedAt = iso(now);
      }
      // G4.5: ANY settlement (success, terminal failure, OR transient failure) means the run is no longer
      // in flight, so CLEAR the one-shot fire-claim. The not-due guard must only suppress re-fire WHILE
      // actually running — a transient settlement clears the claim so the backoff path below can re-arm
      // the one-shot without being suppressed by a stale claim. (lastFireAttemptAt is left as the audit trail.)
      next.fireClaim = null;
      // NS-0: clear the liveness heartbeat on the SAME settlement — the run is no longer in flight, so a
      // stale heartbeat must never suppress a legitimately-re-arming (transient-backoff) one-shot.
      next.heartbeatAt = null;

      // transient failure with retries left: back off, stay eligible, do NOT finalize the occurrence (a stop is no failure to retry). A RUN NOW
      // pressed on the paused routine has no retry to wait for (a paused routine never fires one): its failure settles now and is delivered.
      const retryDue = !ok && !stopped && result.transient && !askedWhilePaused && !moved && !(manual && counted) && (job.retryCount || 0) < maxRetries;
      if (retryDue && changed.length) {
        const said = String(next.lastError || 'The run failed').trim();
        next.lastError = said + (/[.!?\u2026]$/.test(said) ? ' ' : '. ') + 'Not retried automatically: this run had already started ' + changed.join(', ') + ', and a retry would do that again.';
        next.lastRetryHeld = { runId: next.lastRunId != null ? String(next.lastRunId) : null, tools: changed };
      } else delete next.lastRetryHeld;   // deleted, not nulled: a record that never held a retry is unchanged (as lastHold)
      if (retryDue && !changed.length) {
        next.retryCount = (job.retryCount || 0) + 1;
        // Preserve the ANCHORED occurrence before rewinding to the backoff instant: planTick advances an
        // interval from its due instant, and anchoring on `now+backoff` phase-shifted the schedule
        // permanently (+backoff per transient). The first transient of this occurrence stamps the anchor
        // (nextRunAt still holds the advance-before-run value); later retries keep the original.
        next.retryAnchorAt = job.retryAnchorAt || job.nextRunAt || null;
        // GHSA-2hpj #9: and the occurrence's idempotency scope, from its FIRST fire, so a retry never re-sends what it already sent
        next.occurrenceScope = job.occurrenceScope || (typeof result.idempotencyScope === 'string' && result.idempotencyScope ? result.idempotencyScope.slice(0, 200) : null);
        // RAMPED BACKOFF (2026-10-01): 1×, 3×, 9× the base (90s → 4.5m → 13.5m by default). A fixed 90s burned
        // all three retries inside ~5 minutes — shorter than most provider blips and network drops it exists for.
        next.nextRunAt = iso(now + backoffMs * Math.pow(3, Math.min(job.retryCount || 0, 3)));
        next.state = pausedByYou ? 'paused' : 'error';   // visible as failing-and-retrying, but still scheduled to fire (a pause stands)
        return next;
      }

      // terminal: finalize this occurrence.
      const releases = publicationReleases(job);
      if (releases.some(f => f.runId === String(next.lastRunId || ''))) throw new Error('The prior schedule publication is still awaiting release');
      const pending = pendingDeliveries(job).concat(releases).filter(f => f.runId !== String(next.lastRunId || ''));
      if (pending.length >= MAX_PENDING_DELIVERIES) throw new Error('the delivery backlog of this schedule is full; reconnect the destination');
      next.deliveryBacklog = pending;
      next.lastUsd = Number.isFinite(Number(result.usd)) ? Number(result.usd) : 0;
      // (additive, 0.17 sweep F10) what that amount is: 'subscription' | 'unknown' | '' (RunOutcome.billOf). No key: nobody could say
      if (typeof result.bill === 'string') next.lastBill = result.bill; else delete next.lastBill;
      next.finalization = {
        id: String(next.lastRunId || job.id) + ':final', runId: String(next.lastRunId || ''), state: 'pending',
        outcome: ok ? (String(result.output || '').trim() === '[SILENT]' ? 'silent' : 'ok') : 'failed',
        // (additive, review r7) the fire's OWN outcome code: deliverCronResult words a stop as one, never "✦ <routine> failed"
        runOutcome: next.lastOutcome || (ok ? 'succeeded' : null),
        result: ok ? String(result.output || '').slice(0, 32000) : '', error: ok ? null : next.lastError,
        usd: next.lastUsd, deliver: String(job.deliver || 'local'), origin: job.origin || null,
        deliveryContext: { name: job.name, prompt: job.prompt, agentId: job.agentId, noAgent: job.noAgent, attachToSession: job.attachToSession },
        destination: String(job.deliver || 'local'), committedAt: iso(now), attempts: 0
      };
      if (askedWhilePaused) next.finalization.pausedAtStart = true;   // a RUN NOW pressed on the paused routine: its result goes out (header)
      if (!(manual && counted)) {   // an extra run (RUN NOW, above) settles no occurrence: a retry the routine was between keeps its count, anchor and scope
        next.retryCount = 0;
        next.retryAnchorAt = null;   // the occurrence is settled — the retry re-anchor must not outlive it
        next.occurrenceScope = null; // ...nor its idempotency scope: the next occurrence may send again
      }
      // CONSECUTIVE-FAILURE COUNTER (durable): terminal failures in a row; any ok/silent settlement resets it. A stop and a
      // spend-check pause (B1, header) leave it as it was.
      next.consecutiveFailures = ok ? 0 : (stopped || spendPaused) ? (Number(job.consecutiveFailures) || 0) : ((Number(job.consecutiveFailures) || 0) + 1);
      next.lastRunAt = iso(now); delete next.lastRunClock;
      if (ok) next.lastOkAt = next.lastRunAt;   // the newest success, kept past later failures: a failure older than it is settled (autosessions.js overtaken)
      next.repeat = Object.assign({}, job.repeat, { completed: ((job.repeat && job.repeat.completed) || 0) + (manual || moved ? 0 : 1) });
      const exhausted = next.repeat.times != null && next.repeat.completed >= next.repeat.times;

      if (isOnce && (manual || moved)) {
        // enabled, nextRunAt and state are the one-shot's own: the press (or the run it was moved during) changed none of them (header). A one-shot's lastRunAt is the
        // scheduler's "its own fire happened" mark (planTick, nextFireAt, resumeJob all refuse a once-job that has one), so a press on
        // a one-shot still owed its fire is recorded as lastPressAt instead; the views show it as the last run (index.js, routine.list).
        if (!job.lastRunAt) { next.lastRunAt = null; next.lastPressAt = iso(now); }
        return next;
      }
      if (isOnce || exhausted) {
        next.enabled = false;
        next.nextRunAt = null;
        next.state = ok ? 'completed' : stopped ? 'stopped' : 'error';   // a stopped one-shot was stopped, never 'error' (RESCHEDULE re-arms it)
        return next;
      }
      // the Commander paused it while this fire ran: their pause stands (header) — its results wait for the resume (deliveriesHeld);
      // a RUN NOW pressed on the paused routine keeps the pause too, its result marked to go out (askedWhilePaused)
      if (pausedByYou) return next;
      // recurring continues
      if (ok) {
        next.state = 'scheduled';              // nextRunAt left as planTick advanced it (advance-before-run)
      } else if (stopped) {
        next.state = 'scheduled';              // a stop is no failure: the routine stays on its schedule (nextRunAt as planTick advanced it)
        next.nextRunAt = job.nextRunAt || armAt(job.schedule, next.lastRunAt, now, ctx && ctx.defaultTz);
      } else if (!spendPaused && maxConsecutive > 0 && next.consecutiveFailures >= maxConsecutive) {
        // AUTO-DISABLE: N terminal failures in a row means the routine is broken, not unlucky — re-arming it
        // forever would spend forever. Pause it durably with a governed reason; the finalization (which rides
        // the normal delivery path) tells the Commander, and resumeJob clears the streak on re-enable.
        next.enabled = false;
        next.nextRunAt = null;
        next.state = 'error';
        next.disabledReason = 'consecutive-failures';
        next.disabledAt = iso(now);
        next.finalization.error = String(next.finalization.error || 'The run failed.')
          // ENABLE is on the routine's row in WORK › AUTOMATIONS › SCHEDULES (windows/routines.js); ROUTINES is no door any more
          + '\n\nSchedule paused after ' + next.consecutiveFailures + ' consecutive failures. Fix it, then re-enable it from WORK › AUTOMATIONS › SCHEDULES.';
      } else {
        // a failed extra run (RUN NOW on a repeat-limited routine) takes no retry and leaves the routine's next time where it was:
        // re-arming from `now` moved an interval routine later by however long before its time the press was made
        const keeps = (manual && counted) ? Date.parse(job.nextRunAt || '') : NaN;
        // A HELD RETRY ENDS THE OCCURRENCE ON THE SCHEDULE'S OWN GRID: planTick advanced nextRunAt before the run (kept as retryAnchorAt
        // once a retry rewound it), and re-arming from `now` moved an interval routine later by the length of the failed run.
        // The earliest of the two that is still ahead: after several retries the anchor may already be behind (a short interval),
        // while nextRunAt holds the instant planTick advanced to when THIS attempt fired, which is on the grid (review round 2).
        // A spend refusal is recorded at settlement, but the planner already advanced the routine.
        // Keep the next scheduled slot, even after a late tick or restart. Fall back if no future slot exists.
        const ahead = (next.lastRetryHeld || spendPaused) ? [Date.parse(job.retryAnchorAt || ''), Date.parse(job.nextRunAt || '')].filter(function (t) { return t > now; }) : [];
        next.nextRunAt = (keeps > now) ? job.nextRunAt : ahead.length ? iso(Math.min.apply(null, ahead)) : (armAt(job.schedule, next.lastRunAt, now, ctx && ctx.defaultTz) || job.nextRunAt);  // re-arm defensively
        next.state = 'error';                  // visible, but enabled stays true (a recurring routine's spend-check pause lands here: B1)
      }
      return next;
    });
  }

  /* loadEnvelope — normalize whatever came off disk into a valid { version, jobs } envelope. Tolerates a
     JSON string, a parsed object, null, or garbage; fail-closed to an empty store. Drops malformed job
     records (missing/invalid id) rather than trusting them. */
  function loadEnvelope(raw) {
    let obj = raw;
    if (typeof raw === 'string') { try { obj = JSON.parse(raw); } catch (e) { obj = null; } }
    assertPublicationEnvelope(obj);
    if (!obj || typeof obj !== 'object' || !Array.isArray(obj.jobs)) return { version: ENVELOPE_VERSION, jobs: [] };
    const jobs = obj.jobs.filter(j => j && typeof j === 'object' && isValidId(j.id));
    return { version: ENVELOPE_VERSION, jobs: jobs };
  }

  /* GRANTS BIND TO THE APPROVED INSTRUCTION (2026-09-23 security audit). Returns the unattended grants an AGENT
     edit must drop: rewriting a granted routine's prompt would otherwise inherit the Commander's standing
     workbench/connectors power for an instruction the Commander never saw. Kept as the agent-edit name of
     grantsRevokedByEdit below, which since review2 #2 covers every field that changes what the routine runs. */
  function grantsRevokedByAgentEdit(current, patch) {
    return grantsRevokedByEdit(current, patch);
  }
  /* WHAT A GRANT WAS GIVEN TO (fix-sec2, review2 #2). A grant covers what the routine RUNS: its task, its script (and
     whether it runs with no agent), which agent runs it, the folder it runs in, the toolsets and skills it carries, the
     routines whose output it reads first, and whether it may buy a whole line. Changing any of them on a granted routine
     revokes every grant it holds, whoever makes the change; the Commander's own edit keeps them only with the desk's yes
     for the changed routine (POST /api/cron/update keepGrants). A rename, a new schedule or delivery target leaves what it
     runs alone. Pure: the caller drops the grants (or asks the desk).
     THE MODEL IS WHAT RUNS IT (final review #2, 2026-11-08). A routine's model and provider pick the model that reads the
     prompt and calls the tools its grants allow: the page key switched a granted routine to a model on an endpoint it
     controlled, and that model ran the terminal unattended. Both are run fields now. */
  const RUN_FIELDS = ['prompt', 'script', 'noAgent', 'agentId', 'workdir', 'enabledToolsets', 'skills', 'contextFrom', 'runsLine', 'model', 'provider'];
  function runValue(k, v) {
    if (k === 'noAgent' || k === 'runsLine') return v === true;
    if (k === 'provider') return String(v == null ? '' : v).trim().toLowerCase();
    if (k === 'model') return String(v == null ? '' : v).trim();
    if (k === 'enabledToolsets' || k === 'skills' || k === 'contextFrom') return Array.isArray(v) ? JSON.stringify(v.map(String)) : '';
    return String(v == null ? '' : v);
  }
  /* LETTING GO OF AN UPSTREAM IS NOT A NEW INSTRUCTION (routine-deps, 2026-11-30). contextFrom is a run field because
     an upstream's output rides the prompt the grant's power acts on: a NEW upstream is new text the desk never saw, so it
     drops the grants like any rewrite. Taking one away (a deleted routine's stale id, most often) or reordering them only
     takes input away: the prompt, script, agent, model and tools are the ones the desk confirmed. So the contextFrom
     test is "does the edit name an upstream the routine does not read now", never "is the list different". */
  function addsUpstream(current, next) {
    const held = Array.isArray(current) ? current.map(String) : [];
    return (Array.isArray(next) ? next : []).some(r => held.indexOf(String(r)) < 0);
  }
  function runChanged(current, patch) {
    if (!current || !patch) return false;
    return RUN_FIELDS.some(k => Object.prototype.hasOwnProperty.call(patch, k) &&
      (k === 'contextFrom' ? addsUpstream(current[k], patch[k]) : runValue(k, patch[k]) !== runValue(k, current[k])));
  }
  function grantsRevokedByEdit(current, patch) {
    return runChanged(current, patch) ? normGrants(current.unattendedGrants) : [];
  }

  /* AN EDIT FROM A FORM THAT IS BEHIND (0.17.0 release hold, 12-23). The edit form sends what it showed for each field it
     changes (`was`). When the routine says something else by now, somebody (another window, an agent) changed it after the
     form was opened: the edit is refused with the routine as it is, so that person can look before they replace it. Fields
     that already hold what the edit wants are fine. No `was`: nothing to compare, as before. */
  function editBehind(current, patch, was) {
    if (!current || !was || typeof was !== 'object') return null;
    const val = (k, v) => Array.isArray(v) && !v.length ? '' : runValue(k, v), same = (k, a, b) => val(k, a) === val(k, b);   // no list and an empty one are the same
    const fields = Object.keys(was).filter(k => EDITABLE.includes(k) && Object.prototype.hasOwnProperty.call(patch || {}, k) && !same(k, current[k], was[k]) && !same(k, current[k], patch[k]));
    return fields.length ? { error: 'this schedule was changed somewhere else after this form was opened', code: 'routine_changed', fields, job: current } : null;
  }

  function toEnvelope(jobs, intakeReceiptFor) {
    return { version: ENVELOPE_VERSION, jobs: (jobs || []).map(job => {
      if (typeof intakeReceiptFor !== 'function') return job;
      const next = Object.assign({}, job), receipt = intakeReceiptFor(job);
      delete next.intakeBinding;
      if (receipt) next.intakeBinding = receipt;   // host observation only; never in EDITABLE or used to dispatch
      return next;
    }) };
  }

  return {
    makeJob: makeJob,
    createJob: createJob,
    updateJob: updateJob,
    autoName: autoName,
    keepAutoName: keepAutoName,
    grantsRevokedByAgentEdit: grantsRevokedByAgentEdit,
    grantsRevokedByEdit: grantsRevokedByEdit, editBehind,
    RUN_FIELDS: RUN_FIELDS,
    pauseJob: pauseJob,
    resumeJob: resumeJob,
    triggerJob: triggerJob,
    releaseHeldOnce: releaseHeldOnce,
    markHeld: markHeld,
    claimOnceFire: claimOnceFire,
    renewOnceHeartbeat: renewOnceHeartbeat,
    noteOutsideStart: noteOutsideStart,
    markRun: markRun,
    markDelivery: markDelivery,
    publicationReleases: publicationReleases,
    markPublicationReleased: markPublicationReleased,
    assertPublicationEnvelope: assertPublicationEnvelope,
    hasPublicationMetadata: hasPublicationMetadata,
    publicationError: publicationError,
    pendingDeliveries: pendingDeliveries,
    supersedeDeliveries: supersedeDeliveries,
    deliveriesHeld: deliveriesHeld,
    undeliveredCount: undeliveredCount,
    MAX_PENDING_DELIVERIES: MAX_PENDING_DELIVERIES,
    markBlockedConfig: markBlockedConfig,
    clearBlockedConfig: clearBlockedConfig,
    markMonitorCheck: markMonitorCheck,
    setNotepad: setNotepad,
    markUnfireable: markUnfireable,
    markInterrupted: markInterrupted,
    lastFireOf: lastFireOf,
    firesOf: firesOf,
    fireOf: fireOf,
    MAX_FIRE_RECEIPTS: MAX_FIRE_RECEIPTS,
    UNFIREABLE_ERROR: UNFIREABLE_ERROR,
    DEFAULT_MAX_CONSECUTIVE_FAILURES: DEFAULT_MAX_CONSECUTIVE_FAILURES,
    removeJob: removeJob,
    setNext: setNext,
    getJob: getJob,
    loadEnvelope: loadEnvelope,
    toEnvelope: toEnvelope,
    isValidId: isValidId,
    ENVELOPE_VERSION: ENVELOPE_VERSION
  };
});
