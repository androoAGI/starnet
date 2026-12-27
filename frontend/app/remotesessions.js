/* STARNET — remotesessions.js : a conversation you have from your phone is a SESSION on the desk too.

   StarNet Remote runs a phone's task on the station, detached from any page (sidecar/remote/host.js). Without
   this module the desk never learns about it: a conversation started on the phone has no row in the rail, and a
   phone turn sent into a desk session only shows up the next time that session happens to be reopened.

   WHAT IT DOES (read-only on U.bus, no new events — the contract is owned):
     · GET /api/remote/recent lists the runs a phone started ({runId, agentId, streamId, title, startedAt, endedAt,
       live}). A stream the desk has never seen (they are named 'remote_<agent>_<time>') is ADOPTED as a session,
       titled with what you said, without stealing focus. A session you deleted stays deleted (adopt refuses it).
     · While a phone run is live its session shows busy through the SAME per-session channel state chat.js and
       autosessions.js drive. When it ends the busy state clears, and if that session is the one on screen it is
       refreshed in place (chat.js refreshFromStation, #205: the reader and the draft stay put), which merges the
       station's transcript into it (chat.js reconcileServerHistory). Otherwise the
       merge happens when you open it, exactly as for every other session.
     · It looks again whenever the floor feed reports a run starting or ending, and once after boot. The boot pass
       also reads /api/runs for 'remote_' streams, so phone conversations held while the desk was closed (or across
       a station restart) still appear.

   TRUTH RULE: a row is only ever created from a run the station reports; busy is only ever set while the station
   says that run is live; nothing here writes dialogue — the transcript is fetched by the normal session load.

   Follows autosessions.js: plain init()/reset(), never emits, fail-open (a route error changes nothing). */
'use strict';
const RemoteSessions = (() => {
  const STREAM_RE = /^[A-Za-z0-9_-]{1,64}$/;
  const PHONE_STREAM = /^remote_/;
  let wired = false, timer = null, syncing = false, again = false;
  const busyMine = new Set();     // session ids this module marked busy
  const settled = new Set();      // runIds whose end has already been applied

  const hasWS = () => typeof Workstreams !== 'undefined' && Workstreams;
  const hasCh = () => typeof Channels !== 'undefined' && Channels;
  const hasChat = () => typeof Chat !== 'undefined' && Chat;
  const hasApp = () => typeof App !== 'undefined' && App;
  const hasU = () => typeof U !== 'undefined' && U && U.bus && U.bus.on;
  function refreshRail() { try { if (hasApp() && App.refreshRail) App.refreshRail(); } catch (_) {} }
  function persist() { try { if (hasApp() && App.persist) App.persist(); } catch (_) {} }
  const titleOf = (t) => { const s = String(t == null ? '' : t).replace(/\s+/g, ' ').trim(); return s ? s.slice(0, 80) : 'From your phone'; };

  async function getJson(url) {
    try { const r = await fetch(url, { cache: 'no-store' }); if (!r.ok) return null; return (await r.json()) || null; }
    catch (_) { return null; }
  }

  /* A QUESTION A REPLY ENDED ON, ANSWERED FROM THE PHONE, LEAVES NEEDS YOU (0.17 review F9). The desk files needs:<chat> when its
     own run asks, and only opening the chat or another desk run settled it. A phone run settles it too, as a desk run's end does,
     but only one SENT after the chat's last activity (this list is read again after a reload, and an old run is no answer to a
     newer question), never over a prompt still open in that chat, and never when that run ended by asking again or its ending
     cannot be read (`outcome`, from the run history: the recent list says only ok or not). */
  const needsKey = id => 'needs:' + id;
  const waitsAtDesk = id => typeof StationUI !== 'undefined' && !!StationUI && !!StationUI.settleNotifs && !!StationUI.waitingNotifKeys && StationUI.waitingNotifKeys(needsKey(id)).indexOf(needsKey(id)) >= 0;
  const outcomeOf = row => (row && typeof RunOutcome !== 'undefined') ? RunOutcome.ofRow(row).outcome : '';
  function answersDesk(run, ws) {
    return !!run.outcome && run.outcome !== 'asked' && Number(run.startedAt) > (Number(ws.lastActiveAt) || 0) && waitsAtDesk(ws.id)
      && !(hasCh() && Channels.pendingAllOf && Channels.pendingAllOf(ws.id).length);
  }

  // one run the station reports -> the desk's session state. Returns true when something visible changed.
  function applyRun(run) {
    if (!run || !STREAM_RE.test(String(run.streamId || ''))) return false;
    const id = String(run.streamId);
    let changed = false;
    let ws = Workstreams.get(id);
    if (!ws) {
      if (!PHONE_STREAM.test(id)) return false;   // a desk session the phone wrote into always exists already
      ws = Workstreams.adopt({ id: id, title: titleOf(run.title), agentId: String(run.agentId || 'agent'), lane: 'active', history: [] });
      if (!ws) return false;                        // deleted on the desk: stays deleted
      changed = true;
    }
    if (run.live) {
      if (hasCh() && !Channels.isBusy(id)) {
        Channels.begin(id, Number(run.startedAt) || Date.now());
        Channels.setStatus(id, 'working on a task from your phone…');
        busyMine.add(id);
        changed = true;
      }
      return changed;
    }
    if (run.runId && settled.has(run.runId)) return changed;
    if (run.runId) settled.add(run.runId);
    if (answersDesk(run, ws)) StationUI.settleNotifs(needsKey(id));   // before the busy state and lastActiveAt below move
    // clear only a busy state this module set (or one a reload restored with no page run behind it)
    if (hasCh() && Channels.isBusy(id) && (busyMine.has(id) || !(Channels.runIdOf && Channels.runIdOf(id)))) {
      Channels.end(id);
      if (hasChat() && Chat.runOver) Chat.runOver(id, run.ok === true || run.outcome === 'succeeded');   // what was typed at the desk behind it
    }
    busyMine.delete(id);
    if (Number(run.endedAt) > (Number(ws.lastActiveAt) || 0)) ws.lastActiveAt = Number(run.endedAt);
    if (Workstreams.activeId && Workstreams.activeId() === id) ws.lastReadAt = Math.max(Number(ws.lastReadAt) || 0, Number(ws.lastActiveAt) || 0);   // on screen: read as it lands, not unread once it is left
    // on screen: the station's transcript is merged in now; elsewhere the normal open does it. #205: as a QUIET refresh
    // (Chat.refreshFromStation: debounced, only while the conversation is idle, the reader and the draft stay put), never a
    // reload that pinned the view to the bottom under someone reading (it waits out a run of the page's own itself); an older
    // chat.js without it reloads as before, and only while idle
    if (hasChat() && Workstreams.activeId && Workstreams.activeId() === id) {
      try {
        if (typeof Chat.refreshFromStation === 'function') Chat.refreshFromStation(ws);
        else if (!(hasCh() && Channels.isBusy(id))) Chat.load(ws);
      } catch (_) {}
    }
    return true;
  }

  /* ANOTHER WINDOW'S RUN IN THE CHAT ON SCREEN. A run's events go to the window that sent it, and the list above names a phone's runs
     only: a second window stood at the question and never showed the reply. The station's live runs tell (GET /api/state/snapshot, which
     the station link reads every 30 s and an opened chat asks for at once): a run in this chat whose start this page never heard is looked
     at every 4 s, and once the station lists it no more its reply is read in quietly, as a phone's is. */
  const heard = new Set();        // runIds whose start reached this page: it follows those itself. Kept from the moment this script is there, not from init(): a slow first load can miss that
  if (hasU()) U.bus.on('agent.run.start', p => { if (p && p.runId) heard.add(p.runId); });
  let abroad = null, looking = null, opened = '';
  function seen(snap) {
    const id = hasWS() && Workstreams.activeId ? Workstreams.activeId() : null, ws = id && Workstreams.get(id);
    if (!ws || ws.conversationMode === 'group' || !snap || !Array.isArray(snap.runs) || !hasChat() || !Chat.refreshFromStation) return;
    if (hasCh() && Channels.runIdOf && Channels.runIdOf(id)) heard.add(Channels.runIdOf(id));   // the run this page is showing now
    const was = abroad && abroad.id === id ? abroad.runs.filter(r => !heard.has(r)) : [], last = (ws.history || [])[(ws.history || []).length - 1];
    const runs = snap.runs.filter(r => r && r.runId && r.streamId === id && !r.internal && !heard.has(r.runId)).map(r => r.runId);
    // (a chat opened on a question without a reply, and no run: it ended between the two reads)
    const over = was.some(r => !runs.includes(r)) || (opened === id && !runs.length && !!last && last.role === 'user' && !(hasCh() && Channels.isBusy(id)));
    abroad = runs.length ? { id: id, runs: runs } : null; opened = '';
    if (over) { Chat.refreshFromStation(ws); if (typeof NeedsYou !== 'undefined' && NeedsYou.readQuestions) NeedsYou.readQuestions(); }
    if (runs.length && Chat.restoreTaskQuestion) Chat.restoreTaskQuestion(ws, true);   // its question may be answered there: the keys here leave
    if (runs.length && !looking) looking = setTimeout(() => { looking = null; look(); }, 4000);
  }
  async function look(ws) {
    if (ws) opened = ws.id;
    const snap = await getJson('/api/state/snapshot');   // no answer: the link's next read tells
    if (snap && hasChat() && Chat.reconcileBackgroundAsks) Chat.reconcileBackgroundAsks(snap); else seen(snap);
    return snap;
  }
  /* A QUESTION THAT RUN STILL WAITS ON (0.17.0, two windows by hand). Offered here as if the run were over, the answer began a second run
     that waited for the first. The station's list of open asks carries it (index.js handleStateSnapshot): it is shown as that run's own card
     and answered through its own door (chat.js reconcileBackgroundAsks, clarifyRow), and the window that asked is told. */
  function asks(row) {
    const ws = row && row.tool === 'brief.ask' && row.argsSummary && row.streamId && !heard.has(row.runId) && hasWS() && Workstreams.get(row.streamId);
    return !!ws && ws.conversationMode !== 'group';
  }
  const live = id => !!(abroad && abroad.id === id);   // a run of another window goes on in this chat (the one on screen)
  async function asking(id) { const snap = await look(); return !!(snap && Array.isArray(snap.prompts) && snap.prompts.some(p => p && p.streamId === id && asks(p))); }

  async function sync(withBackfill) {
    if (!hasWS()) return;
    if (syncing) { again = true; return; }
    syncing = true;
    try {
      let changed = false;
      if (withBackfill) {
        const hist = await getJson('/api/runs?agent=*');
        const rows = (hist && Array.isArray(hist.runs)) ? hist.runs : [];
        for (const r of rows.slice().reverse()) {   // oldest first, so a conversation's title is its first message
          if (!r || !PHONE_STREAM.test(String(r.streamId || ''))) continue;
          if (r.runId) { if (settled.has(r.runId)) continue; }
          if (applyRun({ runId: r.runId, agentId: r.agentId, streamId: r.streamId, title: r.title, startedAt: r.startedAt, endedAt: r.endedAt || r.ts || 0, live: false, outcome: outcomeOf(r) })) changed = true;
        }
      }
      const j = await getJson('/api/remote/recent');
      const runs = (j && Array.isArray(j.runs)) ? j.runs.slice().reverse() : [];   // route is newest first
      let anyLive = false;
      for (const run of runs) {
        if (run && run.live) anyLive = true;
        else if (run && run.runId && !settled.has(run.runId) && waitsAtDesk(String(run.streamId))) {
          const hist = await getJson('/api/runs?agent=' + encodeURIComponent(run.agentId || 'agent') + '&runId=' + encodeURIComponent(run.runId));
          run.outcome = outcomeOf(((hist && Array.isArray(hist.runs)) ? hist.runs : []).find(r => r && r.runId === run.runId));
        }
        if (applyRun(run)) changed = true;
      }
      if (changed) { refreshRail(); persist(); }
      // a live phone run: look again shortly even if the floor feed drops its end event
      if (anyLive) schedule(4000);
    } finally {
      syncing = false;
      if (again) { again = false; schedule(200); }
    }
  }
  function schedule(ms) { if (timer) clearTimeout(timer); timer = setTimeout(() => { timer = null; sync(false); }, ms); }

  function init() {
    if (!wired && hasU()) {
      wired = true;
      U.bus.on('agent.run.start', () => schedule(250));
      U.bus.on('agent.run.end', () => schedule(250));
    }
    setTimeout(() => { sync(true); }, 1800);   // after the save load + rail settle (autosessions runs at 1400)
  }
  function reset() { if (timer) { clearTimeout(timer); timer = null; } if (looking) { clearTimeout(looking); looking = null; } abroad = null; opened = ''; busyMine.clear(); settled.clear(); }

  return { init, reset, look, seen, asks, asking, live, _internals: { applyRun, sync, titleOf } };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = { RemoteSessions };
