/* sidecar/tools/builtin/routines.js -- StarNet ROUTINES tools.

   These tools let the lead/orchestrator create and inspect scheduled routines through the SAME server-owned
   cron store that backs the ROUTINES panel. They intentionally do not use shell, crontab, Windows Task
   Scheduler, or any OS-level scheduler: a created job is a StarNet CronJob and fires through the harness. */
'use strict';
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else { root.SK = root.SK || {}; root.SK.tools = root.SK.tools || {}; (root.SK.tools.builtin = root.SK.tools.builtin || {}).routines = api; }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // the run-outcome resolver (frontend/app/runoutcome.js): a job's last run reads as its outcome, never the loop's bare 'done'
  const RunOutcome = (typeof require === 'function') ? require('../../../frontend/app/runoutcome.js') : (typeof globalThis !== 'undefined' ? globalThis.RunOutcome : null);
  const Scheduler = (typeof require === 'function') ? require('../../scheduler-state.js') : null;
  // DORMANT FOLLOW-UP CONTROLS (cost audit W1.3): a station with no routine holds routine.manage off the wire; a result
  // that shows a real routine reveals it (capability/followups.js, loop.js revealTools)
  const ROUTINE_CONTROLS = (typeof require === 'function') ? require('../../capability/followups.js').revealFor('routines') : [];
  const ID_RE = /^[A-Za-z0-9_-]{1,40}$/;
  const NAME_CHARS = 80;
  const PROMPT_CHARS = 12000;

  function clean(s, n) {
    s = String(s == null ? '' : s).trim();
    return n && s.length > n ? s.slice(0, n) : s;
  }
  function lower(s) { return String(s == null ? '' : s).toLowerCase(); }
  function validId(id) { return ID_RE.test(String(id || '')); }

  function asEntries(rosterLike) {
    const out = [];
    if (rosterLike && typeof rosterLike.forEach === 'function') {
      rosterLike.forEach((ident, id) => out.push({ id: String(id || ''), ident: ident || {} }));
    } else if (rosterLike && typeof rosterLike === 'object') {
      for (const id in rosterLike) out.push({ id: String(id || ''), ident: rosterLike[id] || {} });
    }
    return out.filter(e => validId(e.id));
  }

  function agentHaystack(e) {
    const i = e.ident || {};
    return lower([
      e.id, i.name, i.role, i.purpose, i.specId, i.specialty, i.persona, i.system
    ].filter(Boolean).join(' '));
  }

  const ROUTES = [
    {
      name: 'research',
      triggers: ['research', 'news', 'latest', 'source', 'sources', 'web', 'paper', 'papers', 'arxiv', 'scan', 'monitor', 'brief'],
      roles: ['research', 'researcher', 'scout', 'analyst', 'intelligence', 'web', 'prospector', 'strategist', 'paralegal', 'jobhunter', 'opportunist', 'sentinel', 'harvester', 'hiring', 'pitchwriter']
    },
    {
      name: 'engineering',
      triggers: ['code', 'repo', 'bug', 'test', 'build', 'implement', 'fix', 'debug', 'ci'],
      roles: ['engineer', 'engineering', 'developer', 'coder', 'reviewer', 'drafter', 'apptester', 'auditor', 'deployer', 'dbhelper', 'a11y']
    },
    {
      name: 'writing',
      triggers: ['write', 'draft', 'copy', 'post', 'email', 'newsletter', 'document', 'summary', 'script', 'publish'],
      roles: ['scribe', 'writer', 'editor', 'publisher', 'envoy', 'marketer', 'ghostwriter', 'negotiator', 'anchor', 'diplomat', 'copywriter', 'webdesigner', 'support', 'processwriter']
    },
    {
      name: 'ops',
      triggers: ['check', 'remind', 'watch', 'backup', 'sync', 'ops', 'operate', 'admin'],
      roles: ['operator', 'ops', 'chief', 'treasurer', 'nightwatch', 'foreman', 'pilot', 'taskmaster', 'registrar', 'provisioner', 'medic']
    },
    {
      name: 'design',
      triggers: ['design', 'image', 'visual', 'ui', 'ux', 'mockup', 'sprite'],
      roles: ['designer', 'design', 'artist', 'producer']
    }
  ];

  function words(s) {
    const m = lower(s).match(/[a-z0-9_-]{4,}/g);
    return m || [];
  }

  function hasAny(text, arr) {
    for (const x of arr) if (text.indexOf(x) >= 0) return true;
    return false;
  }

  function scoreEntry(e, intent) {
    const hay = agentHaystack(e);
    let score = 0;
    const hint = clean(intent.hint, 80);
    if (hint) {
      const h = lower(hint);
      if (e.id.toLowerCase() === h) score += 100;
      if (hay.indexOf(h) >= 0) score += 35;
    }
    for (const r of ROUTES) {
      if (!hasAny(intent.text, r.triggers)) continue;
      if (hasAny(hay, r.roles)) score += 30;
      if (hasAny(lower(e.id), r.roles)) score += 10;
      if (hasAny(lower((e.ident && e.ident.name) || ''), r.roles)) score += 8;
    }
    for (const w of words(intent.text).slice(0, 24)) {
      if (hay.indexOf(w) >= 0) score += 1;
    }
    return score;
  }

  function chooseAgent(args, ctx, rosterEntries) {
    const requested = clean(args && args.agentId, 80);
    if (requested) {
      if (!validId(requested)) throw new Error('agentId must be one of your station agents');
      const known = rosterEntries.some(e => e.id === requested);
      if (rosterEntries.length && !known && requested !== 'agent') {
        throw new Error('unknown routine agentId "' + requested + '" (known: ' + rosterEntries.map(e => e.id).join(', ') + ')');
      }
      return { agentId: requested, reason: 'requested' };
    }

    const fallback = (ctx && validId(ctx.agentId)) ? ctx.agentId : 'agent';
    if (!rosterEntries.length) return { agentId: fallback, reason: 'no roster available; used current agent' };

    const intent = {
      hint: clean((args && args.agentHint) || '', 80),
      text: lower([args && args.name, args && args.prompt, args && args.agentHint].filter(Boolean).join(' '))
    };
    let best = null;
    for (const e of rosterEntries) {
      const score = scoreEntry(e, intent);
      if (!best || score > best.score) best = { entry: e, score: score };
    }
    if (best && best.score > 0) return { agentId: best.entry.id, reason: 'matched roster specialty' };
    if (rosterEntries.some(e => e.id === fallback)) return { agentId: fallback, reason: 'used current agent' };
    if (rosterEntries.some(e => e.id === 'agent')) return { agentId: 'agent', reason: 'used default agent' };
    return { agentId: rosterEntries[0].id, reason: 'used first available agent' };
  }

  // describe (injected by the host) turns a job into plain words: { when, next } on the host's wall clock. The model
  // reports a routine's cadence back to the Commander, and reading `cron 0 10 * * 1` it once told them "bi-weekly".
  // wireOf (injected by the host: index.js routineWireRow -> run-wire.js) is the {provider, model, source} the routine's
  // next run really goes out on — the raw provider/model fields are what the routine itself saved (a bare model has no
  // provider of its own; an empty pair follows its agent). null for a script-only routine; absent host -> no `wire`.
  function packJob(job, describe, wireOf, scheduler) {
    if (!job) return null;
    let words = null;
    try { words = typeof describe === 'function' ? describe(job) : null; } catch (_) { words = null; }
    let wire;
    if (typeof wireOf === 'function') {
      const w = wireOf(job);
      wire = w ? { provider: w.provider || null, model: w.model || null, source: w.source || null } : null;
    }
    const nextFireAt = scheduler && Scheduler ? Scheduler.nextFireOf(scheduler, job) : job.nextRunAt;
    const waits = scheduler && Scheduler ? Scheduler.waitOf(scheduler, job) : null;   // on, with a time, and no run starts until a person acts
    const again = scheduler && Scheduler ? Scheduler.runsAgain(scheduler, job) : '';   // a one-time schedule the station stopped under
    // lane T6: the last fire's one verdict (RunOutcome.fireLook), said when lastStatus alone would mislead: a fire the unattended hold refused, or
    // whose work line stopped mid-way (lastStatus stays 'ok' by the line law). Every other record lists exactly as before.
    const fl = RunOutcome && typeof RunOutcome.fireLook === 'function' ? RunOutcome.fireLook(job) : null;
    const look = fl && (fl.tone === 'held' || fl.tone === 'problem') ? { tone: fl.tone, word: fl.word, why: fl.why, at: fl.at } : null;
    return {
      id: job.id,
      name: job.name,
      agentId: job.agentId,
      scheduleDisplay: job.scheduleDisplay,
      when: (words && words.when) || undefined,
      nextRunLocal: nextFireAt ? (words && words.next) || undefined : null,
      enabled: !!job.enabled,
      state: job.state,
      nextRunAt: nextFireAt,
      nextFireAt,
      held: scheduler && Scheduler ? Scheduler.holdOf(scheduler) : undefined,
      ...(waits ? { waits: waits.why } : {}),
      ...(again ? { runsAgain: 'its last run did not finish, so it runs again from the start ' + again } : {}),
      lastRunAt: job.lastRunAt || job.lastPressAt || null,   // lastPressAt: a RUN NOW on a one-shot still owed its own fire
      // a fire someone STOPPED is 'stopped' (review r7), never 'error' — an older record kept 'error' beside its outcome 'stopped', and a
      // record a pre-lane station settled kept it beside the stop's own end word 'cancelled', with no outcome at all (review 9.3)
      lastStatus: (job.lastStatus === 'error' && (job.lastOutcome === 'stopped' || (!job.lastOutcome && job.lastReason === 'cancelled'))) ? 'stopped' : job.lastStatus,
      lastError: job.lastError || (job.blockedConfig && job.blockedConfig.reason) || null,
      // (review 5.1) the last run's outcome-aware end word and its outcome code: a record a cut fire settled (or one written before the
      // fire's reason read its outcome) told the lead lastStatus 'error' beside lastReason 'done' (an older record with no outcome: its status).
      // Review 9.3: the status names the failure only beside 'done'. A pre-lane record kept lastStatus 'error' beside EVERY unsuccessful fire's
      // own end word (a stop's 'cancelled', a limit's 'budget' / 'max_iters', a 'refusal', a question's 'clarifying'), and a 'failed' stamp
      // invented from that status overrode each one ('error') once reasonOf honoured a stamp its reason contradicts. A real stamp still decides.
      lastReason: job.lastReason ? (RunOutcome ? RunOutcome.reasonOf({ reason: job.lastReason, outcome: job.lastOutcome || (job.lastStatus === 'error' && job.lastReason === 'done' ? 'failed' : undefined) }) : job.lastReason) : null,
      lastOutcome: job.lastOutcome || undefined, lastFailureCode: job.lastFailureCode || undefined,
      lastLine: job.lastLine || null,   // the work line stopped short / came out partial / unapproved on its last fire (quick win 25)
      ...(look ? { look } : {}),
      deliver: job.deliver || 'local',
      completedRuns: job.repeat && job.repeat.completed || 0,
      provider: job.provider || null,
      model: job.model || null,
      wire
    };
  }

  /* ---- routine.manage: resolve a job REFERENCE -----------------------------------------------------------
     A model that just called routine.list has the NAME in front of it far more often than the uuid, and a
     re-listed uuid is the single most likely thing for it to mistype. So a reference resolves by id first
     (exact), then by name: exact case-insensitive, then unique case-insensitive substring. AMBIGUITY IS AN
     ERROR, never a guess — silently picking one of two routines called "morning brief" would edit or delete
     the wrong standing job, and the agent has no way to notice. Mirrors the reference harness's
     resolve_job_ref (cron/jobs.py), which learned the same lesson. */
  function resolveJobRef(jobs, ref) {
    const want = clean(ref, 200);
    if (!want) throw new Error('id or name is required');
    const all = (jobs || []).filter(j => j && j.id);
    const byId = all.find(j => String(j.id) === want);
    if (byId) return byId;
    const w = lower(want);
    const exactName = all.filter(j => lower(j.name) === w);
    if (exactName.length === 1) return exactName[0];
    if (exactName.length > 1) throw new Error(ambiguous(want, exactName));
    const partial = all.filter(j => lower(j.name).indexOf(w) >= 0);
    if (partial.length === 1) return partial[0];
    if (partial.length > 1) throw new Error(ambiguous(want, partial));
    throw new Error('no routine matches "' + want + '" — call routine.list to see the current routines');
  }
  function ambiguous(want, matches) {
    return '"' + want + '" matches ' + matches.length + ' routines — pass an exact id: '
      + matches.slice(0, 6).map(j => j.id + ' (' + j.name + ')').join(', ');
  }

  /* THE PATCH WHITELIST — a hard privilege boundary, not a convenience.
     cron-store's updateJob patches more fields than an agent may ever touch: the standing unattended
     capability grant the COMMANDER ticks in the ROUTINES panel (the one that hands a routine a terminal with
     nobody watching), plus `script` / `workdir` / `skills` / `contextFrom`. An agent that could patch those
     could give its OWN scheduled routine powers it was never granted — a straight escalation off one hostile
     web page. So this path ENUMERATES what it may touch and silently drops everything else; widening a
     routine's power stays a human action in the panel. Deliberately an allowlist and not a denylist: a field
     added to the store later is then withheld by default instead of quietly becoming agent-writable.
     (test/tool-withheld-message.test.js additionally source-greps this file to prove no code path here even
     NAMES that grant field — which is why the sentence above describes it instead of spelling it.) */
  /* A ROUTINE NEVER STORES A PROVIDER WITHOUT A MODEL (run-wire-resolver lane, sidecar/run-wire.js). A provider with no
     model names no model, so the host would store it cleared and the routine would follow its agent — refuse it here
     instead, so the tool never answers "updated (provider)" over a value that did not stick. A model alone is fine and is
     stored as it is: each run borrows the provider its agent runs on (so it follows a station provider switch), and the
     job in the reply names the pair that run uses (`wire`). */
  function providerOnlyRefusal(provider) {
    return 'provider ' + provider + ' needs a model too: a provider alone names no model. Pass both, or omit provider to run on the agent\'s own model';
  }
  const AGENT_PATCHABLE = ['name', 'prompt', 'schedule', 'model', 'provider', 'repeatTimes', 'timezone', 'monitorMode', 'deliver', 'attachToSession'];

  function makeRoutineTools(deps) {
    deps = deps || {};
    const listJobs = typeof deps.listJobs === 'function' ? deps.listJobs : function () { return []; };
    const createRoutine = deps.createRoutine;
    // routine.manage's four store verbs. Kept as DISCRETE injected verbs (not one host-side `manage`) so the
    // policy — reference resolution, the patch whitelist, the queued-not-run wording — lives here where it is
    // node-testable, and the host keeps only the locked read-modify-write it already owns for the HTTP routes.
    // Each is async and returns the updated job (or undefined); absent => the tool answers "unavailable".
    const updateRoutine = deps.updateRoutine;
    const removeRoutine = deps.removeRoutine;
    const setRoutineEnabled = deps.setRoutineEnabled;
    const triggerRoutine = deps.triggerRoutine;
    const getRoutineNotepad = deps.getRoutineNotepad;
    const setRoutineNotepad = deps.setRoutineNotepad;
    const armScheduler = deps.armScheduler;
    const schedulerSnapshot = function () {
      if (typeof deps.scheduler === 'function') return deps.scheduler();
      const legacy = { enabled: typeof deps.schedulerState === 'function' && deps.schedulerState() === true,
        halted: typeof deps.schedulerHalted === 'function' && deps.schedulerHalted() === true };
      return Scheduler ? Scheduler.schedulerState(legacy) : legacy;
    };
    const schedulerState = () => schedulerSnapshot().enabled === true;
    /* THE E-STOP IS A SECOND, INDEPENDENT FACT. `schedulerArmed` reports the arm INTENT, which E-STOP deliberately
       leaves true — so every readout here said "armed" about a scheduler the Commander had durably stood down, and
       run_now told the model the routine "fires on its next tick (within ~1 minute)" when no tick was coming. */
    const schedulerHalted = () => schedulerSnapshot().halted === true;
    /* (org wire AUTO-P16-1) the Commander TURNED SCHEDULING OFF: a create keeps it off (the one arm rule), so the note names their
       choice and their switch — never "DISARMED" as if a create could fix it */
    const schedulerOffByChoice = typeof deps.schedulerOffByChoice === 'function' ? deps.schedulerOffByChoice : function () { return false; };
    const armedNote = function () {
      if (schedulerHalted()) return "the scheduler is STOPPED by the Commander's E-STOP — nothing fires until they resume it";
      if (schedulerSnapshot().degraded) return 'scheduler storage needs recovery — no routine fire is promised until it is recovered';
      if (schedulerState()) return null;
      if (schedulerOffByChoice()) return 'scheduling is OFF because the Commander turned it off — saving a routine keeps it off, so nothing fires until they turn scheduling on (WORK › AUTOMATIONS › SCHEDULES › ▶ TURN SCHEDULING ON)';
      return 'the scheduler is DISARMED — nothing fires until it is armed';
    };
    const roster = typeof deps.roster === 'function' ? deps.roster : function () { return new Map(); };
    const pack = function (job) { return packJob(job, deps.describeSchedule, deps.wireOf, schedulerSnapshot()); };
    // W6: the plain anti-retry line + the per-agent "you already maintain: …" summary. Injected so this tool
    // stays node-testable; defaults keep it a no-op when the host doesn't wire the mint ledger.
    const ANTI_RETRY = 'this routine already exists — do not recreate it';
    const mintSummary = typeof deps.mintSummary === 'function' ? deps.mintSummary : function () { return ''; };
    /* A ROUTINE RUNS ONE AGENT ALONE (capability/solo-routine.js createHint, injected so this tool stays node-testable and
       names no floor fact itself): what a create's answer says on a station that has workflow lines. A host that wires
       nothing, a station with no line, or a hint that throws: '' and the answer is the one it always was. */
    const soloHint = function (agentId) {
      if (typeof deps.soloHint !== 'function') return '';
      try { const s = deps.soloHint(agentId); return typeof s === 'string' ? s : ''; } catch (_) { return ''; }
    };
    const normalizeProvider = typeof deps.normalizeProvider === 'function' ? deps.normalizeProvider : function (p) {
      p = lower(p).trim();
      if (!p) return null;
      return p === 'codex' || p === 'openai-codex' ? 'codex' : (p === 'openrouter' ? 'openrouter' : '');
    };
    /* ⛔ AN ALLOWLIST IS A DENYLIST FOR EVERY CLASS ADDED LATER. `provider` was hardcoded
       enum:['openrouter','codex'] in BOTH tool schemas while the station shipped 17 providers. A Commander
       running on Kimi, Grok, Ollama or a custom endpoint had an agent that could not pin a routine to the very
       provider the station runs on: shared/schema.js enforces `enum`, so the call died with
       '"kimi" not in enum' before run() was ever reached. Read the live registry instead (injected, so this
       module stays node-testable), and fall back to the historical pair only when the host wires nothing. */
    const providerIds = typeof deps.providerIds === 'function' ? deps.providerIds : function () { return ['openrouter', 'codex']; };
    const providerEnum = (function () {
      let ids = [];
      try { ids = providerIds() || []; } catch (_) { ids = []; }
      ids = ids.map(x => lower(x).trim()).filter(Boolean);
      return ids.length ? Array.from(new Set(ids)) : ['openrouter', 'codex'];
    })();

    const listTool = {
      name: 'routine.list', capability: 'orchestrator', impact: 'none', scope: 'read', requiresConsent: false,
      description: 'List StarNet ROUTINES scheduled jobs; check them before creating another.',
      schema: { type: 'object', properties: { agentId: { type: 'string' } } },
      run: async (args) => {
        const agentId = clean(args && args.agentId, 80);
        if (agentId && !validId(agentId)) throw new Error('agentId must be one of your station agents');
        const all = (listJobs() || []).map(pack).filter(Boolean);
        const jobs = agentId ? all.filter(j => j.agentId === agentId) : all;
        /* UNAVAILABLE IS NOT EMPTY (GH #204): a routines file the station could not read in full (the store is DEGRADED) is said,
           so a scheduled watch never reports "no routines" over a list it could not read. A healthy store adds nothing. */
        const degraded = schedulerSnapshot().degraded === true;
        const body = { schedulerArmed: !!schedulerState(), schedulerHalted: !!schedulerHalted(), schedulerNote: armedNote() || undefined, jobs: jobs };
        if (degraded) body.listUnavailable = 'the routines file could not be read in full, so this list may be missing routines: report it as incomplete (unknown), never as the complete list';
        const out = { content: JSON.stringify(body), summary: jobs.length + (jobs.length === 1 ? ' schedule' : ' schedules') + (degraded ? ' - list INCOMPLETE (store needs recovery)' : '') };
        // routine.manage acts on any station routine, whether or not this filter listed it
        if (all.some(j => j && j.id)) out.control = { revealTools: ROUTINE_CONTROLS.slice() };
        return out;
      }
    };

    const createTool = {
      name: 'routine.create', capability: 'orchestrator', impact: 'none', scope: 'write', requiresConsent: true, timeoutMs: 15000, taintLocked: true,
      /* Trimmed 2026-07-26 (tool-schema cost pass). Re-sent every turn, so it keeps only what changes a
         decision and lives nowhere better: what this is, the trigger words that route work HERE instead of
         to a shell, and the check-first rule. Dropped: the agentId auto-routing and `arm` default, both of
         which the schema below already states at the point of use, and the explanation that the server
         rejects a duplicate name — it says so itself, at call time, more precisely than a remembered note.
         A ROUTINE RUNS ONE AGENT ALONE (2026-11-30, capability/solo-routine.js): "one agent runs alone" and the pointer
         at station.start_line are what stop "put my workflow on a schedule" from becoming a routine that never walks
         the line (cron-store `runsLine`) and can never delegate. Paid for in place, to the byte ("Use it
         whenever the Commander wants" -> "Use for", "automate something broadly" -> "automate broadly", "do not ask
         where to send them" -> "do not ask where"): 584 bytes before and after, because the claude-cli prompt file had 7
         bytes of budget left (test/payload.budget.test.js). The rest is said at call time (soloHint). */
      description: 'Create a StarNet ROUTINE: work one agent runs alone on a schedule (digests, research, monitoring, reports, drafts, reminders). Use for anything recurring, scheduled or automated; never shell.exec, crontab or an OS scheduler. For a workflow line use station.start_line. Results come back to this chat by default; do not ask where. Write a self-contained prompt: task, sources, format, what to flag. Asked to automate broadly? Create 2-5 routines your own tools can run now (web research, writing, checks; no connection needed), then list them. Call routine.list first; never duplicate.',
      schema: {
        type: 'object',
        required: ['prompt', 'schedule'],
        properties: {
          name: { type: 'string' },
          prompt: { type: 'string', description: 'What the agent runs each time it fires.' },
          schedule: { type: 'string', description: 'Plain English (every day at 7am, weekdays at 9am, 1st of every month, tomorrow at 9am), every 30m, in 2h, or cron.' },
          agentId: { type: 'string', description: 'Exact station agent id; omit to auto-route by specialty.' },
          agentHint: { type: 'string', description: 'Specialty hint, e.g. research, engineer, scribe.' },
          timezone: { type: 'string', description: 'IANA timezone for cron, e.g. America/New_York.' },
          provider: { type: 'string', enum: providerEnum },
          model: { type: 'string' },
          enabled: { type: 'boolean' },
          arm: { type: 'boolean', description: 'Default true: turns scheduling on if never set; keeps an OFF or E-STOP.' },
          repeatTimes: { type: ['integer', 'null'], description: 'Omit/null for recurring forever; one-shot schedules still run once.' }
          ,deliver: { type: 'string', enum: ['local', 'origin'], description: 'origin returns each result to this chat/session.' }
          ,attachToSession: { type: 'boolean', description: 'Keep delivered results in the origin conversation for follow-up replies.' }
          ,skills: { type: 'array', items: { type: 'string' }, maxItems: 8, description: 'Saved skills to preload each run.' }
          ,contextFrom: { type: 'array', items: { type: 'string' }, maxItems: 8, description: 'Routine ids whose latest successful outputs feed this routine.' }
          ,monitorMode: { type: 'boolean', description: 'With contextFrom: run only when the upstream source changes.' }
          ,enabledToolsets: { type: 'array', items: { type: 'string' }, maxItems: 16, description: 'Only these toolset ids (e.g. web, cabinet); omit = station defaults.' }
        }
      },
      run: async (args, ctx) => {
        if (typeof createRoutine !== 'function') throw new Error('routine creation unavailable');
        const prompt = clean(args && args.prompt, PROMPT_CHARS);
        const schedule = clean(args && args.schedule, 200);
        if (!prompt) throw new Error('prompt is required');
        if (!schedule) throw new Error('schedule is required');

        const entries = asEntries(roster());
        const route = chooseAgent(args || {}, ctx || {}, entries);
        let provider = null;
        if (args && args.provider != null && args.provider !== '') {
          provider = normalizeProvider(args.provider);
          if (!provider) throw new Error('provider must be openrouter or codex');
          if (!clean(args.model, 120)) throw new Error(providerOnlyRefusal(provider));
        }
        const repeatTimes = (args && Object.prototype.hasOwnProperty.call(args, 'repeatTimes')) ? args.repeatTimes : null;
        const spec = {
          name: clean((args && args.name) || 'Schedule', NAME_CHARS),
          prompt: prompt,
          schedule: schedule,
          timezone: clean((args && args.timezone) || '', 80),
          agentId: route.agentId,
          provider: provider,
          model: args && args.model != null ? clean(args.model, 120) : null,
          enabled: !(args && args.enabled === false),
          deliver: clean((args && args.deliver) || (ctx && ctx.deliveryOrigin ? 'origin' : 'local'), 40),
          origin: ctx && ctx.deliveryOrigin ? ctx.deliveryOrigin : null,
          attachToSession: !!(args && args.attachToSession),
          skills: Array.isArray(args && args.skills) ? args.skills.slice(0, 8) : [],
          contextFrom: Array.isArray(args && args.contextFrom) ? args.contextFrom.slice(0, 8) : null,
          monitorMode: !!(args && args.monitorMode),
          enabledToolsets: Array.isArray(args && args.enabledToolsets) && args.enabledToolsets.length ? args.enabledToolsets.slice(0, 16) : null,   // [] = no restriction, never "no tools"
          repeat: { times: repeatTimes == null ? null : Math.max(1, parseInt(repeatTimes, 10) || 1) }
        };
        const job = await createRoutine(spec);

        // W6 MINT GATE: the server refused to mint a duplicate. `_duplicate` -> this agent already runs an
        // exact/near-identical routine (job is the existing one); `_declined` -> the Commander previously deleted
        // this routine and it must not be resurrected. Either way, answer plainly with the anti-retry line and do
        // NOT arm — nothing new was created (server is the authority; this is truthful, not a second store entry).
        if (job && job._declined) {
          return {
            content: JSON.stringify({ ok: false, declined: true, message: ANTI_RETRY, routedTo: route.agentId }),
            summary: 'not created — this schedule was removed and must not be recreated'
          };
        }
        if (job && job._duplicate) {
          const existing = pack(job);
          return {
            content: JSON.stringify({ ok: true, duplicate: true, message: ANTI_RETRY, routedTo: route.agentId, job: existing }),
            summary: 'already exists — did not create a duplicate for ' + route.agentId,
            control: existing && existing.id ? { revealTools: ROUTINE_CONTROLS.slice() } : undefined   // the existing routine is manageable
          };
        }

        let armError = null;
        const wasArmed = !!schedulerState();
        if (!args || args.arm !== false) {
          try { if (typeof armScheduler === 'function') armScheduler(true); }
          catch (e) { armError = (e && e.message) || String(e); }
        }
        const offByChoice = !schedulerState() && !!schedulerOffByChoice();

        const body = {
          ok: true,
          schedulerArmed: !!schedulerState(),
          schedulerHalted: !!schedulerHalted(),
          // so the model cannot report "this will run daily" over a stopped scheduler. (AUTO-P16-1: the arm schema has ~0 payload
          // headroom, so the arm rule's detail lives HERE, in the result the model reads after the call — a save never lifts an E-STOP.)
          schedulerNote: schedulerHalted() ? armedNote() + ' (saving this routine did not lift it — only the Commander resumes)' : (armedNote() || undefined),
          // the one arm rule, said as it happened: THIS create turned scheduling on, or kept the Commander's OFF
          schedulerArmedNow: !wasArmed && !!schedulerState() && !schedulerHalted(),
          schedulerOffByChoice: offByChoice,
          armError: armError,
          routedTo: route.agentId,
          routingReason: route.reason,
          job: pack(job),
          // W6: the plain "you already maintain: …" reminder so the model tracks what exists across turns.
          maintains: mintSummary(route.agentId) || undefined,
          // A ROUTINE RUNS ONE AGENT ALONE: only on a station that has workflow lines (host-counted), so the lead learns the
          // difference at the one call where it matters and no other turn pays for it. '' -> the key is absent, as before.
          runsAlone: soloHint(route.agentId) || undefined
        };
        return {
          content: JSON.stringify(body),
          summary: 'schedule for ' + route.agentId + (armError ? ' (arm failed)' : offByChoice ? ' — scheduling is off (the Commander turned it off), so it will not run yet' : ''),
          // the routine is saved: routine.manage rides the next call (only for a real record)
          control: job && job.id ? { revealTools: ROUTINE_CONTROLS.slice() } : undefined
        };
      }
    };

    /* ---- routine.manage — edit / pause / resume / delete / fire-now ------------------------------------
       ONE action-oriented tool, not five. Every tool schema is re-sent on EVERY turn of every run (the
       tool-schema cost pass measured the whole surface at 37.7KB/req), so five near-identical
       {id,name} schemas would buy the same five verbs at five times the standing cost. The reference
       harness collapsed its cron tools for exactly this reason ("a single compressed action-oriented tool
       to avoid schema/context bloat", tools/cronjob_tools.py) — same call here.

       Consent-gated as a whole, like routine.create: an EDIT is the same attack surface as a create (a
       routine authored clean can be patched into a payload), and pausing or deleting standing autonomous
       work is a Commander-visible change to what the station does while nobody watches.

       `run_now` QUEUES rather than runs. The panel's POST /api/cron/run streams a real run to a watching
       human; doing that from inside a tool call would nest a run inside a run (re-entrant runOnce, a second
       spend path with no separate cap, and a stream nobody is reading). Re-anchoring nextRunAt to now makes
       the SCHEDULER fire it on its next tick through the ordinary unattended path — which is also what the
       reference harness's trigger_job does. It reports the armed time, never "it ran". */
    const manageTool = {
      name: 'routine.manage', capability: 'orchestrator', impact: 'none', scope: 'write', requiresConsent: true, timeoutMs: 15000,
      // taint lock per ACTION (taint.js): a run that read outside content may still pause a routine (stopping work
      // schedules nothing); update/resume/run_now re-arm what a later run obeys and remove throws it away. Same
      // action reading as run() below, so the lock and the tool can never disagree about which action this is.
      taintLocked: (a) => lower(clean(a && a.action, 20)) !== 'pause',
      description: 'Edit, pause, resume, delete, or queue an immediate fire of an existing StarNet ROUTINES job. Call routine.list first to see what exists.',
      schema: {
        type: 'object',
        required: ['action'],
        properties: {
          action: { type: 'string', enum: ['update', 'pause', 'resume', 'remove', 'run_now'] },
          id: { type: 'string', description: 'The routine id, or its name when unambiguous.' },
          name: { type: 'string', description: 'update: the NEW name; reference the routine by `id`.' },
          prompt: { type: 'string', description: 'update: replace the instruction the routine runs.' },
          schedule: { type: 'string', description: 'update: a new schedule, e.g. every 30m, 0 9 * * *, in 2h.' },
          timezone: { type: 'string', description: 'update: IANA timezone for a cron schedule.' },
          provider: { type: 'string', enum: providerEnum },
          model: { type: 'string' },
          repeatTimes: { type: ['integer', 'null'], description: 'update: null for recurring forever.' }
          ,monitorMode: { type: 'boolean', description: 'update: suppress runs while contextFrom source bytes are unchanged.' }
          ,deliver: { type: 'string', enum: ['local', 'origin'], description: 'update: local output or return to the captured chat/session.' }
          ,attachToSession: { type: 'boolean', description: 'update: keep local results in the captured session.' }
        }
      },
      run: async (args) => {
        const action = lower(clean(args && args.action, 20));
        if (['update', 'pause', 'resume', 'remove', 'run_now'].indexOf(action) < 0) {
          throw new Error('action must be update, pause, resume, remove, or run_now');
        }
        const job = resolveJobRef(listJobs() || [], args && args.id);

        if (action === 'remove') {
          if (typeof removeRoutine !== 'function') throw new Error('routine removal unavailable');
          await removeRoutine(job.id);
          return {
            content: JSON.stringify({ ok: true, action: action, removed: { id: job.id, name: job.name } }),
            summary: 'deleted schedule "' + job.name + '"'
          };
        }

        if (action === 'pause' || action === 'resume') {
          if (typeof setRoutineEnabled !== 'function') throw new Error('routine pause/resume unavailable');
          const updated = await setRoutineEnabled(job.id, action === 'resume');
          return {
            content: JSON.stringify({ ok: true, action: action, schedulerArmed: !!schedulerState(), schedulerHalted: !!schedulerHalted(), schedulerNote: armedNote() || undefined, job: pack(updated || job) }),
            summary: (action === 'resume' ? 'resumed' : 'paused') + ' schedule "' + job.name + '"'
          };
        }

        if (action === 'run_now') {
          if (typeof triggerRoutine !== 'function') throw new Error('routine trigger unavailable');
          const waits = Scheduler ? Scheduler.waitOf(schedulerSnapshot(), job) : null;
          if (waits) throw new Error('"' + job.name + '" was not started: ' + waits.why + '.');
          const updated = await triggerRoutine(job.id);
          const state = schedulerSnapshot(), halted = !!state.halted, degraded = !!state.degraded;
          const armed = state.enabled === true && !halted && !degraded;
          return {
            content: JSON.stringify({
              ok: true, action: action, queued: true, schedulerArmed: state.enabled === true, schedulerHalted: halted,
              // TRUTHFUL TELEMETRY: this did NOT run the routine, it moved its next fire to now. Say so, or the
              // model reports "I ran it" to the Commander and then reads no result. And an E-STOP means no tick
              // is coming at all — promising one "within ~1 minute" is the same lie with a deadline on it.
              note: halted
                ? "queued, but the scheduler is STOPPED by the Commander's E-STOP so nothing will fire until they resume it"
                : degraded ? 'queued, but scheduler storage needs recovery; nothing will fire until it is recovered'
                : armed
                  ? 'queued — the scheduler fires this routine on its next tick (within ~1 minute); it has not run yet'
                  : 'queued, but the scheduler is DISARMED so nothing will fire until it is armed',
              job: pack(updated || job)
            }),
            summary: 'queued schedule "' + job.name + '"' + (armed ? ' to fire on the next tick' : halted ? ' (scheduler stopped)' : degraded ? ' (scheduler storage needs recovery)' : ' (scheduler disarmed)')
          };
        }

        // ---- update ----
        if (typeof updateRoutine !== 'function') throw new Error('routine editing unavailable');
        const patch = {};
        // Test the CLEANED value, not the raw one: `name: '   '` is not-null and not-'' but cleans to empty, and
        // the first cut happily persisted a routine with a blank name and reported "updated (name)".
        const set = (key, raw, max) => { const v = clean(raw, max); if (v) patch[key] = v; };
        if (args) {
          set('name', args.name, NAME_CHARS);
          set('prompt', args.prompt, PROMPT_CHARS);
          set('schedule', args.schedule, 200);
          set('timezone', args.timezone, 80);
          set('model', args.model, 120);
          if (args.deliver != null) {
            if (args.deliver !== 'local' && args.deliver !== 'origin') throw new Error('deliver must be local or origin');
            patch.deliver = args.deliver;
          }
          if (Object.prototype.hasOwnProperty.call(args, 'attachToSession')) patch.attachToSession = args.attachToSession === true;
          if (Object.prototype.hasOwnProperty.call(args, 'monitorMode')) patch.monitorMode = args.monitorMode === true;
        }
        /* A TIMEZONE ONLY MEANS SOMETHING WITH A SCHEDULE. The host resolves tz inside the schedule parse
           (parseCronScheduleOr400(schedule, now, tz)), so a patch carrying tz and no schedule reaches the store
           as an empty patch: nothing changes, while the tool answers "updated routine (timezone)". Refuse it and
           say what to pass instead — a false "done" is worse than a rejected call. */
        if (patch.timezone && !patch.schedule) {
          throw new Error('a timezone only applies to a schedule — pass `schedule` as well (e.g. schedule "0 9 * * *" + timezone "America/New_York")');
        }
        if (args && args.provider != null && args.provider !== '') {
          const p = normalizeProvider(args.provider);
          if (!p) throw new Error('provider must be openrouter or codex');
          if (!patch.model && !String(job.model || '').trim()) throw new Error(providerOnlyRefusal(p));
          patch.provider = p;
        }
        if (args && Object.prototype.hasOwnProperty.call(args, 'repeatTimes')) patch.repeatTimes = args.repeatTimes;
        const touched = Object.keys(patch).filter(k => AGENT_PATCHABLE.indexOf(k) >= 0);
        if (!touched.length) throw new Error('nothing to update — pass at least one of ' + AGENT_PATCHABLE.join(', '));
        const updated = await updateRoutine(job.id, patch);
        // TRUTHFUL TELEMETRY: a rewritten prompt drops the routine's unattended grants (host rule, see updateRoutine
        // in index.js) — say so, or the model promises the Commander a routine that will now be locked out.
        const cleared = updated && Array.isArray(updated._grantsCleared) ? updated._grantsCleared : [];
        const out = { ok: true, action: action, changed: touched, job: pack(updated || job) };
        // A schedule made in WORK starts a workflow: words given here become its own request, beside step 1's, never step 1 itself.
        const own = patch.prompt != null && job.runsLine === true && /^wf_/.test(String(job.dockId || ''));
        if (own) out.note = 'this schedule starts a workflow: the new prompt is the schedule\'s own request, sent along with step 1\'s instructions. It did not change step 1; the Commander sees both in WORK › AUTOMATIONS › SCHEDULES and can go back to step 1 only there';
        if (cleared.length) out.standingGrantsCleared = { grants: cleared, note: 'the new instruction was not approved by the Commander, so its unattended ' + cleared.join('/') + ' grant was removed; the Commander can re-grant it in WORK › AUTOMATIONS › SCHEDULES' };
        return {
          content: JSON.stringify(out),
          summary: 'updated schedule "' + job.name + '" (' + touched.join(', ') + ')' + (own ? ' — its own request, step 1 is unchanged' : '') + (cleared.length ? ' — unattended grants cleared' : '')
        };
      }
    };

    // impact 'none' STATED (#155): undeclared, the fail-closed classifier filed it as external-unknown and stripped it from
    // every unattended ASK routine — the only runs it works in. Declared on THIS def, not the 'routinescratch' cap: a
    // connector/plugin re-registering the name replaces the whole registry entry and keeps its own (external-unknown) class.
    const notepadTool = {
      name: 'routine.notepad', capability: 'routinescratch', scope: 'write', requiresConsent: false, impact: 'none',
      description: 'Read or replace the bounded private scratchpad for THIS scheduled routine. The host selects the job from the current scheduled run; no job id is accepted, so one routine cannot read or write another routine\'s notes. Notes survive restart. Use action=write with empty text to clear it.',
      schema: {
        type: 'object', required: ['action'],
        properties: { action: { type: 'string', enum: ['read', 'write'] }, text: { type: 'string' } }
      },
      run: async (args, ctx) => {
        const jobId = String((ctx && ctx.cronJobId) || '');
        if (!jobId) return { content: 'routine.notepad is available only inside a scheduled routine run', summary: 'unavailable' };
        const action = lower(clean(args && args.action, 20));
        if (action === 'read') {
          if (typeof getRoutineNotepad !== 'function') return { content: 'routine notepad unavailable', summary: 'unavailable' };
          const got = await getRoutineNotepad(jobId);
          // the host hands back { text, taintedBy } (a bare string from an older host): a note a tainted run wrote taints
          // the run that reads it (GHSA-2hpj #5) through the host's relayed-taint latch, like a tainted worker's text
          const note = got && typeof got === 'object' ? got.text : got;
          const taint = got && typeof got === 'object' && typeof got.taintedBy === 'string' ? got.taintedBy.trim() : '';
          const out = { content: String(note == null ? '' : note).slice(0, 8000), summary: String(note || '').length + ' character(s)' };
          if (taint && String(note || '')) out.taintedBy = 'routine notepad written by a run that read ' + taint.slice(0, 120);
          return out;
        }
        if (action !== 'write') throw new Error('action must be read or write');
        if (typeof setRoutineNotepad !== 'function') return { content: 'routine notepad unavailable', summary: 'unavailable' };
        const note = String(args && args.text != null ? args.text : '').slice(0, 8000);
        const saved = await setRoutineNotepad(jobId, note);
        if (saved === false) throw new Error('routine notepad could not be persisted');
        return { content: JSON.stringify({ ok: true, characters: note.length }), summary: note ? 'schedule notepad saved' : 'schedule notepad cleared' };
      }
    };

    return {
      listTool: listTool,
      createTool: createTool,
      manageTool: manageTool,
      notepadTool: notepadTool,
      _chooseAgent: chooseAgent,
      _resolveJobRef: resolveJobRef,
      register(reg) { reg.register(listTool); reg.register(createTool); reg.register(manageTool); reg.register(notepadTool); return reg; }
    };
  }

  return { makeRoutineTools };
});
