/* sidecar/routing/trigger-runner.js — LINE TRIGGERS, the runner (2026-09-23).

   Owns the live side of line triggers: the durable record mirror, admission (rate limit + a small bounded
   queue, ONE fire in flight per trigger), the folder poll, and the dispatch of each admitted work item into its
   line's INBOX. Dispatch is the SAME path the sample proof rides (index.js handleRoutingSample): a channel hub
   whose ONE resolution is scoped to the trigger's line (router.resolveDock with ctx.lineId), a real runOnce at
   the entry dock (budget governor, ledger, real cost), the shared chain runner for every stage drawn past it,
   surface:'autonomous' and NO unattendedGrants (the chain-grants law — a trigger body can never carry
   authority). Every outcome is read back from the durable run rows scoped by the fire's own streamId — never
   synthesized — and recorded on the trigger (lastFiredAt / lastOutcome / lastError / fires).

   Determinism-clean: every ambient thing is injected (clock, ids, fs, timers stay in index.js).

   makeTriggerRunner(deps)
     deps.load() -> {triggers:[…]}           the durable store read (normalized by triggers.normalizeAll)
     deps.save({triggers}) -> void           durable write (throws on failure)
     deps.seen: { load() -> {id:{key:at}}, save(obj) }   the folder trigger's fired-file record
     deps.makeHub(hooks) -> hub               a channel hub wired to the hooks (see index.js makeTriggerHub)
     deps.plan() -> the armed routing plan | null
     deps.held() -> the sentence that says the saved floor is held right now, or null  (a held floor fires nothing: the trigger's lastError says why)
     deps.noDesk(lineId) -> 'the … step (…) has no desk in its room' when every way through the line has to pass it, or null (line-desks.js)
     deps.lineRunner -> the shared line-job book (open/settle/deliverCrate); the walk's actual OUTBOX receipt decides delivery
     deps.dayCap(lineId) -> { cap:number|null, spent:number }
     deps.halted() -> bool                    the durable automation E-STOP (cron halt)
     deps.updating() -> bool                  an update (or a backup) is holding new work: nothing is claimed meanwhile. A file stays in its
                                              folder and a mail message in its mailbox, unmarked, so each is found again afterwards; a
                                              webhook is told when to come back. Work accepted before that still runs: the update waits for it
     deps.runsFor(streamId) -> [{runId, agentId, reason, usd}]
     deps.emit(name, payload), deps.bumpQueue(agentId, d) -> depth, deps.queueCap
     deps.watcher (trigger-folder makeFolderWatcher), deps.now(), deps.newId(), deps.warn(msg)
     deps.label(agentId) -> display name|null     for the sentences the owner reads (lastError)
     deps.folderConflict(path) -> reason|null  a watched folder inside a line's working folder (checked every fire)
     deps.unattendedHold(t) -> the hold's words|null   OPTIONAL W3.1 (index.js holdLineStart, origin 'trigger'): a trigger's fire
                                              is unattended work, asked last in the preflight, so a held fire is said like any
                                              closed gate (a folder file waits unfired, a webhook is refused, lastError and
                                              blockedBy say why) and nothing waits to burst out after the reset
     deps.asUnattended(t, streamId, fn) -> fn()'s result   OPTIONAL W3.1: runs the fire (its entry, its line, a hand-off it
                                              ships) as the trigger's unattended start, so its usage receipts say who started it */
'use strict';
const T = require('./triggers.js');
const Events = require('./trigger-events.js');
const { OVER_RE } = require('./trigger-folder.js');
const { makeLineRunner } = require('./line-runner.js');
const Pipeline = require('../../frontend/app/pipeline.js');
// TYPED OUTCOMES: a stage finished only when its run row's outcome SUCCEEDED (a provider-cut 'done' did not)

const MAX_PENDING = 5;   // work items waiting behind the one in flight, per trigger — a burst beyond this is refused
const UNRECORDED = 'the files already in this folder could not be recorded, so nothing starts from it yet';
const UPDATING = 'StarNet is holding new work for an update or a backup — this trigger works again when that is done';
const GONE_MS = 60 * 60 * 1000;   // a file that every look missed for this long has left the folder
const LOOK_MS = 5 * 60 * 1000;    // looks further apart than this: the computer slept or its clock was set, and that time does not count
const SEEN_OVER = 1000;           // how much longer than T.SEEN_MAX a record may get while it waits for that hour
const READ_BACKOFF_MS = 15000, READ_BACKOFF_MAX_MS = 10 * 60 * 1000;   // an unreadable folder file's retry backoff

/* crewedDocksOnLine(plan, lineId?) -> the reached, crewed entry points of a line (lineId null = any line). Side-effect
   free and lane-choice-blind (plan.reach / plan.reachDock are BFS answers over every junction lane), so it can
   refuse but never names the dock a real dispatch will take.
   MULTI-BAY (2026-09-24): the question is asked of the DOCK layer — reachDock + lineOfDock — because an agent that
   crews bays on two lines has ONE lineOfAgent entry (its entry dock's line): reading the agent view refused a
   working line-2 trigger "routes work to no crewed dock" and painted the floor NO FEED. Only a plan with no dock
   layer at all (an older compile) falls back to the agent view. Shared by the trigger preflight and the sample route. */
function crewedDocksOnLine(plan, lineId) {
  if (!plan || typeof plan !== 'object') return [];
  const want = lineId == null || lineId === '' ? null : String(lineId);
  if (Pipeline.hasDockLayer(plan)) {
    const L = Pipeline.dockLayer(plan);
    return Object.keys(L.reachDock || {}).filter(d => L.reachDock[d] && L.agentOfDock[d] && (want == null || L.lineOfDock[d] === want));
  }
  const reach = plan.reach || {}, loa = plan.lineOfAgent || {};
  return Object.keys(reach).filter(a => reach[a] && (want == null || loa[a] === want));
}

function makeTriggerRunner(deps) {
  const d = deps || {};
  const now = d.now, newId = d.newId;
  if (typeof now !== 'function' || typeof newId !== 'function') throw new Error('trigger-runner: now/newId are required');
  if (typeof d.load !== 'function' || typeof d.save !== 'function') throw new Error('trigger-runner: load/save are required');
  const warn = typeof d.warn === 'function' ? d.warn : function () {};
  const emit = typeof d.emit === 'function' ? d.emit : function () {};
  const lineRunner = d.lineRunner || makeLineRunner({ runOnce: async () => {}, now, newId, emit, label: d.label });
  const noDesk = typeof d.noDesk === 'function' ? d.noDesk : function () { return null; };
  const bumpQueue = typeof d.bumpQueue === 'function' ? d.bumpQueue : function () { return 0; };
  const halted = typeof d.halted === 'function' ? d.halted : function () { return false; };
  // the station is shutting down (a quit is no E-STOP, so halted() stays false): the fire in flight is being stopped, and the
  // item waiting behind it must not start a run the exit would kill a moment later with its spend unbooked
  const closing = typeof d.closing === 'function' ? d.closing : function () { return false; };
  const updating = typeof d.updating === 'function' ? d.updating : function () { return false; };
  // the halt is the station's own process-fault containment, not the Commander's E-STOP: only the words differ (see handoff-runner)
  const faulted = typeof d.faulted === 'function' ? d.faulted : function () { return false; };
  const dayCap = typeof d.dayCap === 'function' ? d.dayCap : function () { return { cap: null, spent: 0 }; };
  const runsFor = typeof d.runsFor === 'function' ? d.runsFor : function () { return []; };
  const planOf = typeof d.plan === 'function' ? d.plan : function () { return null; };
  const heldOf = typeof d.held === 'function' ? d.held : function () { return null; };
  const seenStore = d.seen || { load: function () { return {}; }, save: function () {} };

  let records = T.normalizeAll(d.load()).triggers;
  let seen = (function () { try { const s = seenStore.load(); return (s && typeof s === 'object') ? s : {}; } catch (e) { warn('[triggers] fired-file record unreadable: ' + ((e && e.message) || e)); return {}; } })();
  const live = new Map();   // id -> { queue:[], busy:false, hub:null, current:null, pending:Map, scanning:false }

  function stateOf(id) {
    let s = live.get(id);
    if (!s) { s = { queue: [], busy: false, hub: null, current: null, pending: new Map(), scanning: false, queuedKeys: new Set(), readBackoff: new Map() }; live.set(id, s); }
    return s;
  }
  const get = id => records.find(t => t.id === id) || null;

  /* persist the WHOLE list; on failure the in-memory mirror rolls back so live state never outruns disk. */
  function commit(next) {
    const prev = records;
    try {
      records = typeof d.intakeReceiptFor !== 'function' ? next : next.map(t => {
        const receipt = d.intakeReceiptFor({ lineId: t.lineId });
        return T.normalizeTrigger(Object.assign({}, t, { intakeId: receipt && receipt.mode === 'line' && receipt.lineId === t.lineId ? receipt.intakeId : undefined }));
      });
      d.save({ triggers: records }); return true;
    }
    catch (e) { records = prev; warn('[triggers] persist failed: ' + ((e && e.message) || e)); return false; }
  }
  function patch(id, fn) {
    const i = records.findIndex(t => t.id === id);
    if (i < 0) return null;
    const cur = records[i];
    const nx = T.normalizeTrigger(Object.assign({}, cur, fn(cur)));
    if (!nx) return null;
    const next = records.slice(); next[i] = nx;
    return commit(next) ? get(id) : null;
  }
  // what a look, or an arming, found in the folder: since which look a name is missing (one that was in none of them: since the first),
  // in the time this rule was looked at (s.watched)
  function looked(s, names) {
    const here = new Set(names), step = now() - s.lookedAt;
    s.watched = (s.watched || 0) + (step > 0 && step <= LOOK_MS ? step : 0); s.lookedAt = now();
    const at = s.watched;
    if (!s.gone) s.gone = new Map();
    for (const n of s.here || []) if (!here.has(n)) s.gone.set(n, at);
    for (const [n, since] of s.gone) if (here.has(n) || at - since >= GONE_MS) s.gone.delete(n);
    s.here = here;
  }
  function saveSeen() {
    /* bound each trigger's record in place (callers hold references to the inner maps): drop the OLDEST stamps, but never the one a file
       that is still in the folder goes by. Those were the first to go: the files that were there when the rule was armed carry the oldest
       stamps of all, and each of them then started a job (0.17 hold). A look can miss a file for a moment (a network drive, a sync), so one
       is gone when every look missed it for an hour (`looked`); the record is longer until then (past SEEN_OVER it is cut at
       once, but never by a file this run of StarNet has seen in the folder). A version that was replaced an hour
       ago goes too, not at once: a file put back as it was, date included, is no new one. Going by the dates of
       the files instead skipped every file of a big drop that had not had its turn. */
    for (const id of Object.keys(seen)) {
      const m = seen[id], keys = m ? Object.keys(m) : [], s = live.get(id);
      if (keys.length <= T.SEEN_MAX || !(s && s.here)) continue;
      const over = keys.length > T.SEEN_MAX + SEEN_OVER, current = new Map();   // a file saved again has a key per version: only its newest is kept for it
      keys.sort((a, b) => m[a] - m[b]).forEach(k => current.set(T.nameOfKey(k), k));
      keys.filter(k => {
        const name = T.nameOfKey(k), last = current.get(name);
        return last !== k ? over || now() - m[last] >= GONE_MS : !s.here.has(name) && ((over && !s.gone.has(name)) || s.watched - (s.gone.get(name) || 0) >= GONE_MS);
      }).slice(0, keys.length - T.SEEN_MAX).forEach(k => { delete m[k]; });
    }
    try { seenStore.save(seen); return true; } catch (e) { warn('[triggers] fired-file record persist failed: ' + ((e && e.message) || e)); return false; }
  }
  /* an honest, de-duplicated failure note on the trigger (the UI shows lastError). Same message twice = one write. */
  function recordError(id, msg) {
    // while the station closes nothing is saved as the trigger's standing error: the note would outlive the quit and read, at the
    // next start, as a problem the trigger has (the caller still gets the words, and a dropped job is settled with them)
    if (closing()) return;
    const t = get(id); if (!t) return;
    const m = String(msg || 'failed').slice(0, 400);
    if (t.lastError === m) return;
    patch(id, () => ({ lastError: m, lastErrorAt: now() }));
  }
  function clearError(id) { const t = get(id); if (t && t.lastError) patch(id, () => ({ lastError: null, lastErrorAt: null })); }

  /* ---- preflight: can THIS line take work right now? (no side effects) ---- */
  function preflight(t) {
    if (closing()) return 'StarNet was closing, and nothing new starts while it shuts down';
    if (halted()) return faulted() ? 'the station hit an internal fault and stopped its background work — restart StarNet and this trigger fires again' : 'automation is stopped (E-STOP) — resume it and this trigger fires again';
    const heldWhy = heldOf();
    if (heldWhy) return heldWhy;   // the saved floor cannot be proved right now: nothing fires from a guess about it
    const plan = planOf();
    if (!plan) return 'no work line is armed — the floor has no complete line to run';
    if (!(Array.isArray(plan.lines) ? plan.lines : []).some(l => l && String(l.lineId) === t.lineId)) return 'its line is no longer on the floor (the line changed or was removed) — delete this trigger or re-create it on the line';
    if (!crewedDocksOnLine(plan, t.lineId).length) return 'its line routes work to no crewed dock — assign an agent to the first step';
    const bare = noDesk(t.lineId);
    if (bare) return bare + ', so its line cannot run — add the desk in Build Mode';
    // a folder that is (now) inside a line's working folder would feed that line its own output — re-asked every fire,
    // because a line's project can change after the trigger was created
    if (t.kind === 'folder' && typeof d.folderConflict === 'function') {
      let why = null;
      try { why = d.folderConflict(t.config.path); } catch (e) { why = 'the station could not check this folder against its lines\' working folders'; warn('[triggers] folder conflict check failed: ' + ((e && e.message) || e)); }
      if (why) return why;
    }
    if (t.kind === 'email' && d.mailBlocked) {
      const reason = d.mailBlocked(t, plan);
      if (reason) return reason;
    }
    let cap = null;
    try { cap = dayCap(t.lineId); } catch (e) { cap = null; warn('[triggers] day-cap read failed: ' + ((e && e.message) || e)); }
    if (cap && typeof cap.cap === 'number' && cap.cap > 0 && (cap.spent || 0) >= cap.cap) return 'the line reached its $' + cap.cap.toFixed(2) + ' daily limit — it fires again tomorrow';
    // W3.1 THE UNATTENDED HOLD: armed like a routine and fired by no one, a trigger's fire is unattended work (a check that
    // throws admits: a hold is said only on a reading the station holds)
    if (typeof d.unattendedHold === 'function') {
      let why = null;
      try { why = d.unattendedHold(t); } catch (e) { why = null; warn('[triggers] unattended hold check failed: ' + ((e && e.message) || e)); }
      if (why) return String(why);
    }
    return null;
  }

  /* canAccept(id) — would enqueue() admit one more item now? Pure read, used by the folder poll BEFORE it reads
     or marks a file, so a file that cannot run yet simply waits in the folder for a later scan. */
  function canAccept(id, nowMs) {
    const t = get(id);
    if (!t) return { ok: false, code: 'unknown', error: 'no such trigger' };
    if (!t.enabled) return { ok: false, code: 'disabled', error: 'this trigger is disabled' };
    if (updating()) return { ok: false, code: 'updating', error: UPDATING, retryAfterMs: 60000 };   // no fault of the trigger's: never saved as its error
    const pf = preflight(t);
    if (pf) return { ok: false, code: 'refused', error: pf };
    const s = stateOf(id);
    if (s.queue.length >= MAX_PENDING) return { ok: false, code: 'busy', error: 'this trigger already has ' + s.queue.length + ' items waiting behind the one running' };
    const a = T.admit(t, nowMs == null ? now() : nowMs);
    if (!a.ok) return { ok: false, code: 'rate', error: a.error, retryAfterMs: a.retryAfterMs };
    return { ok: true };
  }

  /* enqueue(id, item) — admit ONE work item { text, preview, source }. Admission is durable before the item
     queues (the rate window lives on the record), so a restart can never hand a burst a fresh allowance. */
  function releaseQueued(s, item, result) {
    const index = s.queue.indexOf(item);
    if (index >= 0) s.queue.splice(index, 1);
    if (s.starting === item) s.starting = null;
    if (item.seenKey) s.queuedKeys.delete(item.seenKey);
    const finish = item.afterFinish;
    delete item.afterFinish;
    if (typeof finish === 'function') {
      try { finish(result); } catch (e) { warn('[triggers] terminal projection failed: ' + ((e && e.message) || e)); }
    }
  }
  function queueStopOwner(id, s, item) {
    return () => {
      if (s.queue.indexOf(item) < 0 && s.starting !== item) return; // the active hub owns it until that paid run unwinds
      const result = lineRunner.settle(item.job, item.job.pendingFinish || item.withdrawalFacts || {});
      releaseQueued(s, item, result);
      if (s.removed && !s.busy && !s.queue.length) { retire(id, s); return; }
      if (!s.busy && s.queue.length) Promise.resolve().then(() => pump(id)).catch(e => {
        warn('[triggers] queue resume failed: ' + ((e && e.message) || e));
        recordError(id, 'queue resume failed: ' + ((e && e.message) || e));
      });
    };
  }
  function holdFinish(id, s, item, job) {
    item.job = job;
    item.finishHeld = true;
    if (s.starting === item) s.starting = null;
    if (s.queue.indexOf(item) < 0) s.queue.unshift(item);
    job.stopHandle = queueStopOwner(id, s, item);
  }
  /* AN ENDING THE DISK REFUSED IS WRITTEN AGAIN by the next delivery and the next tick, not by a STOP alone: until it is on disk nothing
     behind it may start, so a rule whose disk had been full once took every later delivery and ran none of them. This only writes the end
     of an item that never started, was withdrawn or has already run: it never runs one. */
  function writeHeld(id, s) {
    for (const item of s.queue.filter(x => x.finishHeld)) {
      let result = null;
      try { result = item.job ? lineRunner.settle(item.job, item.job.pendingFinish || item.withdrawalFacts || {}) : null; }
      catch (e) { s.heldAt = now(); warn('[triggers] the refused ending still cannot be written: ' + ((e && e.message) || e)); return; }
      releaseQueued(s, item, result);
    }
    if (s.removed && !s.busy && !s.queue.length) retire(id, s);
  }
  function enqueue(id, item) {
    const nowMs = now();
    if (live.has(id)) writeHeld(id, live.get(id));
    const c = canAccept(id, nowMs);
    if (!c.ok) { if (c.code === 'refused' || c.code === 'rate' || c.code === 'busy') recordError(id, c.error); return c; }
    const t = get(id);
    const a = T.admit(t, nowMs);
    const s = stateOf(id);
    const seenKey = item.seenKey ? String(item.seenKey) : null;   // a folder file: marked fired only when it dispatches
    const queued = { text: String(item.text || ''), preview: String(item.preview || '').slice(0, 40), source: String(item.source || '').slice(0, 200), at: nowMs, seenKey };
    // A saved message job is also the duplicate receipt. Reserve its allowance first
    // so a failed rate write cannot consume the message before a job exists.
    const message = t.kind === 'email' || t.kind === 'channel';
    const reserve = () => patch(id, () => ({ recent: a.recent }));
    const refused = { ok: false, code: 'persist', error: 'the fire could not be recorded durably — refused' };
    if (message && !reserve()) return refused;
    if (item.jobId) {
      if (item.route) queued.route = item.route;
      queued.streamId = 'trigger-' + String(item.jobId).replace(/^job-/, '');
      try {
        queued.job = lineRunner.open({ id: item.jobId, line: t.lineId, entry: 'trigger', text: queued.text,
          streamId: queued.streamId, at: nowMs, delivery: item.delivery,
          stopHandle: queueStopOwner(id, s, queued) });
      } catch (e) {
        if (!message) throw e;
        // Dispatch never began. If rollback also fails, leave the allowance consumed.
        patch(id, () => ({ recent: t.recent }));
        warn('[triggers] could not save the message job');
        return refused;
      }
    }
    if (!message && !reserve()) {
      if (queued.job) {
        try { lineRunner.settle(queued.job, { error: 'The trigger rate admission could not be saved; nothing ran.' }); }
        catch (error) { holdFinish(id, s, queued, queued.job); error.nothingRan = true; throw error; }   // the sender's key is let go (index.js)
      }
      return refused;
    }
    s.queue.push(queued);
    if (seenKey) s.queuedKeys.add(seenKey);
    const position = s.queue.length + (s.busy ? 1 : 0);
    pump(id);
    return Object.assign({ ok: true, queued: position }, queued.job ? { jobId: queued.job.id, streamId: queued.streamId } : null);
  }

  function admitEvent(t, event) {
    const current = get(t.id);
    if (!current || !current.enabled || current.updatedAt !== t.updatedAt)
      return { ok: false, error: 'This rule changed. Check the new settings.' };
    if (!Events.matches(t.config, event)) return { ok: true, ignored: true };
    const jobId = Events.eventJobId(t, event) || 'job-' + String(newId()).replace(/[^a-z0-9]/gi, '').toLowerCase().slice(0, 24);
    if (d.hasJob && d.hasJob(jobId)) return { ok: true, duplicate: true, jobId };
    const item = Events.eventItem(t, event);
    if (t.kind === 'channel') item.route = { agentId: event.agentId, dockId: event.dockId || null };
    return enqueue(t.id, Object.assign(item, { jobId }));
  }

  // Only the already-resolved route owns this message. Matching replaces its usual dispatch.
  const channelRules = (channel, lineId) => records.filter(t => t.enabled && t.kind === 'channel' && t.lineId === lineId && t.config.channel === String(channel || '').split(':')[0]);
  function channelTrigger(event) {
    const routes = channelRules(event.channel, event.lineId);
    if (!routes.length) return null;
    for (const t of routes) {
      if (!event.text || !event.text.trim()) continue;
      const result = admitEvent(t, event);
      if (result.ignored) continue;
      const bare = result.ok ? null : noDesk(t.lineId);
      if (!result.ok) return { handled: true, reply: bare ? 'This workflow could not start: ' + bare + '. Add the desk, then send it again.' : 'This workflow could not start. Check its status in Workflows.' };
      return result.duplicate ? { handled: true } : { handled: true, reply: 'Job received. Follow its progress in Workflows.' };
    }
    return { handled: true };
  }

  function pump(id) {
    const s = stateOf(id);
    if (s.busy || !s.queue.length || s.queue[0].finishHeld) return;
    const t = get(id);
    if (!t) { dropQueue(s); return; }
    // THE PRE-FIRE CHECKS AGAIN AT DISPATCH (sweep 2026-09-25): an item waited behind the fire in flight, and while it
    // waited the line may have hit its daily $ cap, been disarmed or left the floor, or E-STOP was pressed. Admission's
    // answer is stale by now — every waiting item is dropped with the reason on record, never run past a closed gate.
    const why = !t.enabled ? 'the trigger was paused' : preflight(t);
    if (why) {
      const n = s.queue.length;
      dropQueue(s, { refusedSaid: why });
      recordError(id, n + ' waiting item' + (n === 1 ? ' was' : 's were') + ' dropped before running: ' + why);
      return;
    }
    const item = s.queue.shift();
    s.busy = true;
    // Keep the exact waiting owner across the microtask before the hub adopts it. A synchronous
    // disable/remove/E-STOP here must still withdraw this item, even though it has left the FIFO.
    s.starting = item;
    Promise.resolve().then(() => dispatch(t, item, s)).catch(e => {
      const job = (s.current && s.current.job) || item.job;
      try {
        if (job && !job.result) {
          const result = lineRunner.settle(job, Object.assign({}, job.pendingFinish || { error: (e && e.message) || String(e) }, faulted() ? { stopCause: 'fault' } : null));
          releaseQueued(s, item, result);
        }
      } catch (writeError) {
        holdFinish(id, s, item, job);
        warn('[triggers] the failed dispatch could not be recorded: ' + ((writeError && writeError.message) || writeError));
      }
      recordError(id, 'dispatch failed: ' + ((e && e.message) || e));
    }).then(() => {
      if (s.starting === item) s.starting = null;
      s.busy = false; s.current = null;
      if (s.removed && !s.queue.length) { retire(id, s); return; } // a failed terminal write still owns its exact stop path
      pump(id);
    });
  }
  // Withdrawal is a dispatch barrier BEFORE its first strict terminal write. A failure must not leave later
  // items runnable when the active fire unwinds after resume/re-enable. Keep facts on the existing exact item;
  // its existing STOP owner retries persistence and releases capacity only after that write succeeds.
  function markQueueWithdrawn(s, facts) {
    for (const it of (s.starting ? [s.starting].concat(s.queue) : s.queue)) {
      if (!it.withdrawalFacts) it.withdrawalFacts = Object.assign({}, it.job && it.job.pendingFinish,
        { refusedSaid: 'This queued trigger job was withdrawn before it ran.', stopped: !!it.finishHeld }, facts);
      else if (facts) Object.assign(it.withdrawalFacts, facts);
      it.finishHeld = true;
      if (it.job && facts && facts.stopped && it.job.stopRequested !== 'fault') {
        it.job.stopRequested = facts.stopCause === 'fault' ? 'fault' : 'user';
      }
    }
  }
  // drop every WAITING item; a folder file among them was never marked fired, so it simply fires on a later scan
  function dropQueue(s, facts) {
    const waiting = s.starting ? [s.starting].concat(s.queue) : s.queue.slice();
    markQueueWithdrawn(s, facts);
    for (const it of waiting) {
      const result = it.job ? lineRunner.settle(it.job, it.withdrawalFacts) : null;
      releaseQueued(s, it, result);
    }
    return waiting.length;
  }

  /* ---- the hub: one per trigger, built lazily, bound to hooks that read THIS trigger's live record ---- */
  function hubFor(id, s) {
    if (s.hub) return s.hub;
    s.hub = d.makeHub({
      routedEntry: () => s.current && s.current.route,
      lineId: () => { const t = get(id); return t ? t.lineId : null; },
      // the ONE counter-advancing resolution the hub makes; remembered so the entry run config can refuse
      // any agent the line did not route to (a fallback agent must never run a trigger's work)
      onRouted: (r) => { if (s.current) s.current.routed = r || null; return r; },
      entryAllowed: (agentId) => !!(s.current && s.current.routed && s.current.routed.agentId === agentId),
      onResolved: (info) => { if (s.current && !s.current.resolved) s.current.resolved = info; },
      onLineOutcome: (info) => { if (s.current) s.current.lineOutcome = info; },
      jobEntry: 'trigger', jobId: () => s.current && s.current.job && s.current.job.id,
      jobOrigin: () => (s.current && s.current.origin) || null,   // a saved hold names this trigger (line-hold lane; the host digests a folder file's text)
      onJobSettled: result => { if (s.current) s.current.result = result; },
      streamId: () => (s.current && s.current.streamId) || undefined,
      // a fire is ONE standalone job: the hub's per-agent turn history lives only for this fire (never a prior fire's)
      turns: (agentId) => { if (!s.current) return []; const k = String(agentId || ''); return s.current.turns[k] || (s.current.turns[k] = []); },
      send: (text) => { if (s.current) { s.current.replies.push(String(text == null ? '' : text)); if (s.current.replies.length > 20) s.current.replies.shift(); } }
    });
    return s.hub;
  }

  async function dispatch(t, item, s) {
    const startedAt = now();
    const streamId = item.streamId || ('trigger-' + String(newId()).replace(/[^A-Za-z0-9]/g, '').slice(0, 12));
    if (item.finishHeld || (item.job && item.job.stopRequested)) {
      if (!item.job) return null;
      try { lineRunner.settle(item.job, item.job.pendingFinish || item.withdrawalFacts || {}); }
      catch (e) {
        // The queue still owns work cancelled before hub adoption. Keep its exact item and capacity
        // until DELETE, disable/remove, or E-STOP can prove the terminal write; never dispatch it again.
        holdFinish(t.id, s, item, item.job);
        throw e;
      }
      return null;
    }
    // a file that waited behind the fire before it goes back to its folder unmarked when an update holds new work (canAccept)
    if (item.seenKey && updating()) { releaseQueued(s, item, null); return null; }
    if (s.starting === item) s.starting = null; // synchronous hub adoption below owns every subsequent stop
    if (item.seenKey) {
      // the folder file is recorded as FIRED now, as its run begins (durably, before any spend): a restart after this
      // point never refires it. A record that cannot be written refuses the fire rather than risk running it twice.
      s.queuedKeys.delete(item.seenKey);
      const mine = seen[t.id] || (seen[t.id] = {});
      mine[item.seenKey] = startedAt;
      if (!saveSeen()) { delete mine[item.seenKey]; recordError(t.id, 'could not record fired files — paused to avoid refiring'); return null; }
    }
    s.current = { streamId, route: item.route, routed: null, resolved: null, lineOutcome: null, replies: [], turns: {},
      job: item.job || lineRunner.open({ line: t.lineId, entry: 'trigger', text: item.text, streamId, at: startedAt }),
      origin: { triggerId: t.id, triggerKind: t.kind, sourceText: String(item.text || ''), reservationId: item.delivery && item.delivery.reservationId, fingerprint: item.delivery && item.delivery.fingerprint } };
    // the previous fire's outcome is cleared as this one starts: a fire that dies mid-run (a restart, a crash) must
    // never leave the OLD "✓ reached the OUTBOX" standing beside the NEW lastFiredAt (sweep 2026-09-25)
    patch(t.id, cur => ({ fires: cur.fires + 1, lastFiredAt: startedAt, lastOutcome: null }));
    const hub = hubFor(t.id, s);
    // W3.1: the fire runs as the trigger's unattended start (its first synchronous slice still runs here, so the resolution below holds)
    const enter = () => hub.onInbound({ chatId: 'trg-' + t.id, userId: 'trigger', text: item.text, chatType: 'dm' });
    const settled = Promise.resolve(typeof d.asUnattended === 'function' ? d.asUnattended(t, streamId, enter) : enter())
      .catch(e => ({ error: (e && e.message) || String(e) }));
    // resolution lands in onInbound's first synchronous slice (the one-resolver law); the crate follows it
    const info = s.current.resolved;
    let workitemId = '', agentId = '';
    // a crate only for the dock the LINE routed to (a hub fallback agent is refused its run config and gets none)
    if (info && info.agentId && s.current.routed && s.current.routed.agentId === info.agentId) {
      agentId = String(info.agentId);
      workitemId = String(newId());
      const depth = bumpQueue(agentId, +1);
      emit('workitem.placed', { workitemId, queueId: agentId, agentId, kind: 'trigger', trigger: t.kind, triggerId: t.id,
        lineId: info.lineId || undefined, dockId: info.dockId || undefined, preview: item.preview, queueDepth: depth, ts: startedAt });
      emit('queue.status', { queueId: agentId, depth, maxCapacity: d.queueCap || 64, nextAdvanceAt: 0 });
    }
    const threw = await settled;
    let runs = [];
    try { runs = (runsFor(streamId) || []).filter(r => r && String(r.streamId || streamId) === streamId); } catch (e) { runs = []; warn('[triggers] run read-back failed: ' + ((e && e.message) || e)); }
    const lo = s.current.lineOutcome;
    // No routed line is a refusal, not evidence that a different line ran the job.
    const onLine = info && info.lineId ? info.lineId === t.lineId : undefined;
    const firstReply = (s.current.replies.find(x => /^⚠/.test(String(x).trim())) || '').replace(/^⚠\s*/, '').trim();
    const job = s.current.job;
    let projected = false;
    const afterFinish = result => {
      if (projected) return null;
      projected = true;
      const completed = result.delivered, usd = result.usd;
      if (workitemId) {
        const dep = bumpQueue(agentId, -1);
        // (GitHub #122, additive) the line's review loop ran out of passes: delivered, said as unapproved
        lineRunner.deliverCrate(result, { workitemId, agentId, ms: now() - startedAt, ts: now() });
        emit('queue.status', { queueId: agentId, depth: dep, maxCapacity: d.queueCap || 64, nextAdvanceAt: 0 });
      }
      const stopped = result.outcome === 'stopped';
      const err = stopped ? null : result.error || null;
      const outcome = { ok: completed, outcome: result.outcome, code: result.stop && result.stop.code, jobId: job.id,
        at: now(), streamId, runs: result.runs.length, usd, agentId: (lo && lo.agentId) || agentId || null, source: item.source || null };
      if (stopped) outcome.stopped = true;
      // (GitHub #122, additive) reached the OUTBOX, but a review loop used all its passes without approving it — said, never read as clean
      if (completed && lo && lo.unapproved) outcome.unapproved = String(lo.unapproved).slice(0, 300);
      patch(t.id, () => (err ? { lastOutcome: outcome, lastError: err.slice(0, 400), lastErrorAt: now() } : { lastOutcome: outcome, lastError: null, lastErrorAt: null }));
      return outcome;
    };
    // The entry retains its original floor/trigger projection until the durable job can finish.
    // A later STOP retries only this write and projection; it never re-enters the paid hub.
    item.afterFinish = afterFinish;
    const result = s.current.result || lineRunner.settle(job, { line: lo, runs, onLine,
      output: s.current.replies.join(''), error: threw && threw.error, refusedSaid: firstReply,
      stopCause: faulted() ? 'fault' : undefined });
    delete item.afterFinish;
    return afterFinish(result);
  }

  /* ---- CRUD (the host validates the folder path before calling create/update with it) ---- */
  /* the live facts a record cannot hold: queue depth, a fire in flight, and blockedBy — what stops the NEXT fire
     right now (the fire preflight, or a folder the last scan could not read). The panel, the how-it-runs sentence
     and the floor's FEED truth all read blockedBy, so a trigger that cannot fire is never claimed as a feed. */
  function liveView(t, n) {
    const s = stateOf(t.id);
    return Object.assign(T.publicView(t, n), { queued: s.queue.length, running: !!s.busy,
      blockedBy: t.enabled ? ((updating() ? UPDATING : preflight(t)) || (t.kind === 'folder' && s.scanError ? s.scanError : null)) : null });
  }
  function list(nowMs) { const n = nowMs == null ? now() : nowMs; return records.map(t => liveView(t, n)); }
  function view(id) { const t = get(id); return t ? liveView(t, now()) : null; }

  /* create(fields, { secretHash, baselineKeys, oldBefore }) -> { ok, trigger } | { ok:false, error }   (the last two: the watcher's baseline) */
  function create(fields, extra) {
    if (records.length >= T.MAX_TRIGGERS) return { ok: false, error: 'at most ' + T.MAX_TRIGGERS + ' triggers per station' };
    const at = now();
    const id = 'trg_' + String(newId()).replace(/[^a-z0-9]/gi, '').toLowerCase().slice(0, 12);
    const raw = Object.assign({ id, enabled: true, createdAt: at, updatedAt: at, fires: 0, recent: [] }, fields);
    if (raw.kind === 'webhook') { raw.secretHash = extra && extra.secretHash; raw.secretSetAt = at; }
    if (raw.kind === 'folder') { raw.allRecorded = true; raw.oldBefore = extra && extra.oldBefore; }
    const t = T.normalizeTrigger(raw);
    if (!t) return { ok: false, error: 'invalid trigger' };
    if (t.kind === 'folder') {
      seen[t.id] = {};
      for (const k of ((extra && extra.baselineKeys) || [])) seen[t.id][k] = at;   // baseline = armed now (never fires)
      if (!saveSeen()) { delete seen[t.id]; return { ok: false, error: 'the folder\'s existing files could not be recorded — refused (they would all fire)' }; }
    }
    if (!commit(records.concat([t]))) return { ok: false, error: 'the trigger could not be saved' };
    return { ok: true, trigger: view(t.id) };
  }

  /* update(id, fields, { secretHash?, baselineKeys?, oldBefore? }) — a folder that is re-pointed, re-enabled or given other conditions is
     re-baselined. In the SAME folder what fired stays on record (a file away for a moment must not fire again when it is back),
     and a file already admitted is not marked: it keeps its turn, also when it has to wait in the folder again (releaseQueued). */
  function update(id, fields, extra) {
    const t = get(id);
    if (!t) return { ok: false, code: 'unknown', error: 'no such trigger' };
    if (fields.kind && fields.kind !== t.kind) return { ok: false, error: 'a trigger\'s kind cannot change — delete it and create a new one' };
    const rebase = t.kind === 'folder' && !!extra && Array.isArray(extra.baselineKeys), prev = seen[id];
    if (rebase) {
      const sameFolder = !fields.config || fields.config.path === undefined || fields.config.path === t.config.path;
      seen[id] = Object.assign({}, sameFolder ? prev : null);
      { const at = now(), waiting = stateOf(id).queuedKeys; for (const k of extra.baselineKeys) if (!waiting.has(k)) seen[id][k] = at; }
      looked(stateOf(id), extra.baselineKeys.map(T.nameOfKey));
      if (!saveSeen()) { seen[id] = prev; return { ok: false, error: 'the folder\'s existing files could not be recorded — refused' }; }
      stateOf(id).pending = new Map(); stateOf(id).scanError = null;
    }
    const changes = Object.assign({}, fields);
    if (fields.config) changes.config = Object.assign({}, t.config, fields.config);
    if (extra && extra.secretHash) { changes.secretHash = extra.secretHash; changes.secretSetAt = now(); }
    /* updatedAt IS WHICH RULE THIS IS: a delivery or a mail read under another one is not taken, and the Gmail watcher starts at the next
       new mail after a change (trigger-mail.js revision). A new name or hourly limit leaves what starts, and what is asked, as it was:
       the rule stays the same one, so mail waiting for its turn is not skipped (0.17 hold). */
    const starts = r => r && JSON.stringify([r.enabled, r.lineId, r.config, r.secretHash]);
    if (rebase) { changes.allRecorded = true; changes.oldBefore = extra.oldBefore; changes.leftAt = 0; }
    if (rebase || starts(T.normalizeTrigger(Object.assign({}, t, changes))) !== starts(t)) changes.updatedAt = Math.max(now(), t.updatedAt + 1);
    // re-enabling (or editing) clears a stale failure: the next fire writes the new truth
    if (fields.enabled === true || fields.config || fields.lineId) { changes.lastError = null; changes.lastErrorAt = null; }
    const nx = patch(id, () => changes);
    if (!nx) {
      if (rebase) { seen[id] = prev || {}; saveSeen(); }   // nothing changed, so what waited in the folder still waits
      return { ok: false, error: 'the trigger could not be saved' };
    }
    if (fields.enabled === false) dropQueue(stateOf(id));   // a disabled trigger drops what was waiting (files stay unfired)
    return { ok: true, trigger: view(id) };
  }

  function remove(id) {
    if (!get(id)) return { ok: false, code: 'unknown', error: 'no such trigger' };
    if (!commit(records.filter(t => t.id !== id))) return { ok: false, error: 'the trigger could not be deleted' };
    const s = live.get(id);
    if (s) {
      s.removed = true; // keep deletion's cleanup intent even if a queued terminal write refuses
      dropQueue(s);
      // A FIRE IN FLIGHT STAYS REACHABLE (sweep 2026-09-25): its hub's inflight record is what E-STOP kills
      // (inflights() reads `live`). Dropping the state mid-fire hid a still-spending run from every stop — so a
      // deleted trigger's state is retired only once its fire settles (pump's settle step), never before.
      if (s.busy) s.removed = true;
      else retire(id, s);
    }
    if (seen[id]) { delete seen[id]; saveSeen(); }
    return { ok: true };
  }
  function retire(id, s) {
    if (s.hub && typeof s.hub.close === 'function') { try { s.hub.close(); } catch (e) { warn('[triggers] hub close: ' + ((e && e.message) || e)); } }
    if (live.get(id) === s) live.delete(id);
    if (s.removed && seen[id]) { delete seen[id]; saveSeen(); }
  }

  /* a folder armed before 0.17: the old files its arming left out are written down once, before anything may start from it */
  async function recordLeftOut(t, s, mine) {
    const left = typeof d.watcher.leftOut === 'function' ? await d.watcher.leftOut(t.config.path, mine) : { ok: true, at: 0 };
    if (!get(t.id) || get(t.id).updatedAt !== t.updatedAt || seen[t.id] !== mine) return false;
    if (!left.ok) return true;   // unreadable: the scan says so, and it is asked again
    if (left.at) {
      looked(s, left.names);
      for (const k of left.keys) mine[k] = left.at;
      if (!saveSeen() || !patch(t.id, cur => ({ allRecorded: true, leftAt: left.leftAt, oldBefore: Math.max(cur.oldBefore || 0, left.oldBefore) }))) {
        for (const k of left.keys) delete mine[k];
        recordError(t.id, UNRECORDED);
        return false;
      }
      if (t.lastError === UNRECORDED) clearError(t.id);
    }
    s.allRecorded = true;
    return true;
  }

  /* ---- the FOLDER poll: one pass over every enabled folder trigger (the host arms the interval) ---- */
  async function tickFolders() {
    for (const [id, s] of Array.from(live)) if (s.queue.some(x => x.finishHeld) && !(now() - s.heldAt < READ_BACKOFF_MS)) { writeHeld(id, s); pump(id); }
    if (!d.watcher) return 0;
    let admitted = 0;
    for (const t of records.slice()) {
      if (t.kind !== 'folder' || !t.enabled || !t.config.path) continue;
      const s = stateOf(t.id);
      if (s.scanning) continue;
      s.scanning = true;
      try {
        const mine = seen[t.id] || (seen[t.id] = {});
        if (!t.allRecorded && !s.allRecorded && !await recordLeftOut(t, s, mine)) continue;
        const res = await d.watcher.scan(t.config.path, mine, s.pending, now(), (get(t.id) || t).oldBefore, (get(t.id) || t).leftAt);
        if (!get(t.id) || get(t.id).updatedAt !== t.updatedAt) continue;
        if (!res.ok) { s.scanError = res.error; recordError(t.id, res.error); s.pending = new Map(); continue; }
        // the folder is readable again: a scan failure on record is no longer true — clear it (a fire error stays)
        if (s.scanError || /^(the folder no longer exists|cannot read the folder)/.test(t.lastError || '')) { s.scanError = null; clearError(t.id); }
        // over the limit of one look, or with old files that start nothing (trigger-folder.js): the rule still runs for the other files, and
        // says what it can miss. A real failure is never painted over, and the note goes when there is nothing to say any more.
        { const last = get(t.id).lastError; if (!last || OVER_RE.test(last)) { if (res.over) recordError(t.id, res.over); else if (last) clearError(t.id); } }
        s.pending = res.pending; looked(s, res.names);
        /* NO prune on absence (live proof 2026-09-23): a folder moved by copy+delete, a cloud-sync placeholder or a
           flaky share makes files vanish for a moment — forgetting them would refire every one of them (real spend)
           the instant they reappear. The record is bounded by count instead (SEEN_MAX per trigger: saveSeen). */
        const ready = res.ready.slice().sort((a, b) => a.mtimeMs - b.mtimeMs);
        for (const f of ready) {
          if (!Events.matches(t.config, { name: f.name })) continue;
          const c = canAccept(t.id);
          if (!c.ok) { if (c.code === 'refused' || c.code === 'rate') recordError(t.id, c.error); break; }   // the file waits in the folder
          if (s.queuedKeys.has(f.key)) continue;   // already admitted, waiting its turn (marked fired when it dispatches)
          const bo = s.readBackoff.get(f.key);
          if (bo && bo.until > now()) continue;    // it failed to read recently: wait out its backoff
          const body = await d.watcher.readItem(f.abs, f.name);
          if (!get(t.id) || get(t.id).updatedAt !== t.updatedAt) break;
          // a file that could not be READ (EBUSY / locked by the app still holding it / a sync placeholder) did not
          // fire: it stays unmarked so a later scan retries it, instead of recording it as fired and dropping it forever.
          // Each retry BACKS OFF (15 s doubling to 10 min, sweep 2026-09-25) so a file that stays unreadable is not
          // re-opened on every 3 s poll forever.
          if (!body.ok) {
            const k = (bo ? bo.n : 0) + 1;
            s.readBackoff.set(f.key, { n: k, until: now() + Math.min(READ_BACKOFF_MAX_MS, READ_BACKOFF_MS * Math.pow(2, k - 1)) });
            if (s.readBackoff.size > 200) s.readBackoff.delete(s.readBackoff.keys().next().value);
            recordError(t.id, body.error + ' — retrying it later');
            continue;
          }
          if (bo) s.readBackoff.delete(f.key);
          const text = T.composeFolderItem({ name: t.name, task: t.config.task, filePath: f.abs, size: f.size,
            mtimeIso: new Date(f.mtimeMs).toISOString(), binary: body.binary, content: body.content, truncated: body.truncated });
          /* ADMITTED IS NOT FIRED (sweep 2026-09-25): the waiting queue is in memory, so a file is recorded as fired
             only when its item DISPATCHES (dispatch marks `seenKey`). A restart, an E-STOP or a pause that drops the
             waiting item leaves the file unmarked in the folder — it fires on a later scan, never silently lost. */
          const r = enqueue(t.id, { text, preview: 'FILE ' + f.name, source: f.abs, seenKey: f.key });
          if (!r.ok) break;
          admitted++;
        }
      } catch (e) {
        recordError(t.id, 'folder scan failed: ' + ((e && e.message) || e));
      } finally { s.scanning = false; }
    }
    return admitted;
  }

  /* E-STOP: drop every waiting item; the host kills the in-flight runs through the hubs' inflight maps. */
  function haltAll() {
    const states = Array.from(live.values());
    const facts = { stopped: true, stopCause: faulted() ? 'fault' : 'user' };
    // Mark ALL triggers before any one queue's durable write can throw. Resuming automation never resumes
    // these withdrawn identities, including queues whose persistence has not yet been attempted.
    for (const s of states) markQueueWithdrawn(s, facts);
    let n = 0;
    for (const s of states) n += dropQueue(s, facts);
    return n;
  }
  function inflights() { const out = []; for (const s of live.values()) if (s.hub && s.hub._internals && s.hub._internals.inflight) out.push(s.hub._internals.inflight); return out; }
  // fires under way, from the moment one leaves its queue until its job is over (an update waits for them)
  function firing() { let n = 0; for (const s of live.values()) if (s.busy) n++; return n; }
  function seenFor(id) { return Object.assign({}, seen[id] || {}); }

  return { list, view, get, records: () => records.slice(), admitEvent, channelTrigger, takesChannel: (channel, lineId) => channelRules(channel, lineId).length > 0, create, update, remove, enqueue, canAccept, tickFolders, recordError, clearError, preflight,
    haltAll, inflights, firing, seenFor, _internals: { dispatch, live, MAX_PENDING } };
}

module.exports = { makeTriggerRunner, crewedDocksOnLine, MAX_PENDING };
