/* sidecar/station-reader.js — what a SCHEDULED routine may read of the station, served from the saved station (GH #204).

   WHY. A scheduled watch ("tell me what waits on me each morning") could not read the task board, the station status or
   the session list: those tools live on the `orchestrator` object, which only a lead (or an owner DM) run is handed, and
   a routine run is never a lead. Even with the tools, task.list and station.status asked the live page over the station
   bridge, and with no page open they refused. No routine configuration could make the watch work.

   THE MOVE (recorded in test/authority-census.test.js, Andrew's ruling 2026-11-30: FULL POWER = FULL ACCESS, and
   reliability never comes from restricting agents). A routine-triggered run is conferred the `stationreader` object
   (capability/registry.js): task.list, station.status, routine.list, session.list, loop.list. Read-only, consent-free,
   no network. It carries the orchestrator capId, so the TASK DELEGATION switch turns it off, and readerConferred() below
   honours that switch even on a Full Access agent (Full Power otherwise overrides the switches). session.peek and
   station.settings stay OUT: another session's words plus web_fetch is an exfiltration path, and settings are the lead's.

   THE STORE, NOT THE PAGE. makeStationReader() answers the three page verbs those tools ask (station.sessions,
   station.tasks, station.status) from the agent save on disk and the host's own run facts, so a watch works with no page
   open. Every other verb is refused: this object only reads.

   ⛔ EMPTY IS NOT UNAVAILABLE. A save that does not exist yet is an empty station (nothing was ever saved: no card, no
   session). A save that exists but cannot be read (corrupt, unreadable) is UNAVAILABLE: the answer says so, flagged
   `unavailable: true`, and the tools report it as unknown, never as an empty list (the exact lie #204's watch told:
   "the scheduled job completing successfully did not mean it had full data coverage").

   PURE: no fs, no clock, no require of the host. Everything it reads is injected:
     makeStationReader({ readSave, setAside, threads, liveRuns, waitingRunIds })
       readSave()      -> { status, doc }   savestore.loadState('agent'): status 'ok' | 'recovered' | 'absent' | other
       setAside()      -> notice | null      savestore.recoveryNotice('agent') when its kind is 'quarantined': an 'absent'
                                             save the store set aside as unreadable is UNAVAILABLE, not a station never saved
       threads()       -> rows               overseer.threads(): the saved sessions merged with the overseer's own threads,
                                             deletes and archived ones already removed
       liveRuns()      -> [{ runId, streamId, internal }]   run-table live()
       waitingRunIds() -> iterable of runIds holding a prompt the Commander has not answered (approval or question)
     -> { request(verb, args) } the station-bridge shape tools/builtin/station.js asks: { ok, result } | { ok:false, error, unavailable? } */
'use strict';

const { isRoutineTrigger } = require('./routine-identity.js');

const SOURCE = 'the saved station (read from disk; no open StarNet page is needed)';
// the page's station.status shows the first 12 sessions (voice-live.js statusSnapshot); a busy or waiting one past them is kept
const STATUS_ROWS = 12;

/* isReaderRun — a run a routine fired (the clock, or Run Now pressed on it), unattended, with its own routine id. A lead, a
   delegated worker and an owner DM are not reader runs: they hold the orchestrator object or nothing of the station. */
function isReaderRun(origin, role) {
  origin = origin || {}; role = role || {};
  return origin.surface === 'autonomous' && isRoutineTrigger(origin.trigger) && !!String(origin.cronJobId || '')
    && !role.lead && !role.delegatedBy && !origin.ownerTrusted;
}

// disabledCaps in any shape resolve.js takes (Set, array, { capId: true })
function capSwitchedOff(disabledCaps, capId) {
  const dc = disabledCaps;
  if (!dc) return false;
  if (typeof dc.has === 'function') return !!dc.has(capId);
  if (Array.isArray(dc)) return dc.indexOf(capId) >= 0;
  return dc[capId] === true;
}

/* readerConferred — whether this run is handed the stationreader object: a reader run, while TASK DELEGATION is on. The
   switch is read here, not left to resolveTools, because Full Power overrides every switch there. */
function readerConferred(origin, role, disabledCaps) {
  return isReaderRun(origin, role) && !capSwitchedOff(disabledCaps, 'orchestrator');
}

function makeStationReader(deps) {
  deps = deps || {};
  const call = (fn, fallback) => (typeof fn === 'function' ? fn() : fallback);

  // { doc } a readable save ({} when none was ever saved, `never: true`), or { error } why it cannot be read
  function saved() {
    let r;
    try { r = call(deps.readSave, null); } catch (e) { return { error: 'the saved station could not be read (' + ((e && e.message) || e) + ')' }; }
    const status = r && r.status;
    /* A save the store SET ASIDE (it could not be parsed, savestore.js quarantine) leaves no file behind, so the next read
       says 'absent': that is a lost save, not a station that never saved. The store's own recovery notice tells them apart. */
    if (status === 'absent') {
      let aside = null;
      try { aside = call(deps.setAside, null); } catch (e) { return { error: 'the saved station could not be checked (' + ((e && e.message) || e) + ')' }; }
      if (aside) return { error: 'its save file could not be read and was set aside' + (aside.quarantinedTo ? ' (' + String(aside.quarantinedTo).split(/[\\/]/).pop() + ')' : '') + ', and no readable copy has been saved since' };
      return { doc: {}, never: true };
    }
    if ((status === 'ok' || status === 'recovered') && r.doc && typeof r.doc === 'object') return { doc: r.doc };
    return { error: 'the saved station could not be read (its save file is ' + String(status || 'unreadable') + ')' };
  }
  const unavailable = (what, why) => ({ ok: false, unavailable: true, error: what + ' is UNAVAILABLE: ' + why + '. Its contents are UNKNOWN, not empty' });
  const freshness = (s) => {
    const out = { source: SOURCE };
    if (s.never) out.note = 'no station has been saved yet, so it holds nothing';
    else if (Number.isFinite(Number(s.doc.updatedAt)) && Number(s.doc.updatedAt) > 0) out.savedAt = new Date(Number(s.doc.updatedAt)).toISOString();
    return out;
  };
  // the saved rows (sessions and task cards), never a delegated worker's own thread
  function rowsOf(s) {
    if (s.never) return [];
    const rows = call(deps.threads, []);
    return (Array.isArray(rows) ? rows : []).filter(w => w && typeof w.id === 'string' && w.worker !== true && !w.archived);
  }
  // the page's display order: pinned first, then most recently active
  const ordered = rows => rows.slice().sort((a, b) => (Number(!!b.pinned) - Number(!!a.pinned)) || ((Number(b.lastActiveAt) || 0) - (Number(a.lastActiveAt) || 0)));
  const isTask = w => w.kind === 'task';

  function sessions(s) {
    const focused = s.doc.activeId || null;
    const rows = ordered(rowsOf(s)).map(w => ({ id: w.id, title: w.title || null, agentId: w.agentId || 'agent', kind: isTask(w) ? 'task' : 'chat',
      lane: w.lane || null, group: w.conversationMode === 'group', lastFocused: w.id === focused }));
    return Object.assign({ count: rows.length, sessions: rows }, freshness(s));
  }
  function tasks(s) {
    const rows = ordered(rowsOf(s).filter(isTask)).map(w => ({ id: w.id, title: w.title || 'Untitled task', agentId: w.agentId || 'agent',
      lane: w.lane || 'todo', archived: false, projectRoot: w.projectRoot || null }));
    return Object.assign({ count: rows.length, tasks: rows }, freshness(s));
  }
  function status(s) {
    const live = call(deps.liveRuns, []) || [];
    const waitingIds = new Set(Array.from(call(deps.waitingRunIds, []) || []).map(String));
    const busy = new Set(), waiting = new Set();
    for (const r of live) {
      if (!r || !r.streamId || r.internal) continue;
      busy.add(String(r.streamId));
      if (waitingIds.has(String(r.runId))) waiting.add(String(r.streamId));
    }
    const all = ordered(rowsOf(s)).map(w => ({ id: w.id, title: w.title || null, kind: isTask(w) ? 'task' : 'chat', lane: w.lane || null,
      busy: busy.has(w.id), approvalRequired: waiting.has(w.id) }));
    // the first rows the page would show, plus every busy or waiting session past them: a watch never misses what waits
    const shown = all.filter((w, i) => i < STATUS_ROWS || w.busy || w.approvalRequired);
    const out = { lastFocused: s.doc.activeId || null, workstreams: shown };
    if (shown.length < all.length) out.moreSessions = all.length - shown.length;
    out.note = 'busy and approvalRequired are the station\'s own run facts right now; lastFocused is the session the Commander last had open';
    return Object.assign(out, freshness(s));
  }

  const READS = {
    'station.sessions': ['the session list', sessions],
    'station.tasks': ['the task board', tasks],
    'station.status': ['the station status', status]
  };
  async function request(verb, args) {
    const read = Object.prototype.hasOwnProperty.call(READS, verb) ? READS[verb] : null;
    if (!read) return { ok: false, error: 'a scheduled routine only reads the station (task board, status, sessions); "' + String(verb) + '" is not something it can do' };
    const s = saved();
    if (s.error) return unavailable(read[0], s.error);
    try { return { ok: true, result: read[1](s) }; }
    catch (e) { return unavailable(read[0], String((e && e.message) || e)); }
  }
  return { request, reads: Object.keys(READS) };
}

module.exports = { makeStationReader, isReaderRun, readerConferred, capSwitchedOff, SOURCE };
