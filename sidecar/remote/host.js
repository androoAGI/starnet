/* sidecar/remote/host.js — what each gateway verb actually does on this station.

   index.js builds this with the SAME in-process functions the desktop and the channels use (the roster, the
   transcript store, runOnce, the channel consent waiter, the deliverable library, the fs jail, the cron store),
   so a phone's answer is the desk's answer and nothing here re-implements station logic.

   Remote runs are DETACHED: they belong to the station, not to the phone's connection. A phone that drops,
   sleeps or changes network mid-run changes nothing; the run finishes, its transcript lands in the same
   conversation, and the phone catches up by reading the thread when it comes back. That is the difference
   from a desktop /api/run, whose run dies with its socket by design.

   Events a phone sees:
     run.started  { runId, agentId, streamId }
     run.text     { runId, text }                 the whole reply so far (the first frame, and every eighth)
     run.delta    { runId, at, add }              what it grew by from `at` (≤ ~4 per second). Its OWN type: a phone app from
                                                  before deltas ignores it (and catches up on the next whole frame) — as a
                                                  run.text it read the missing `text` and blanked the reply
     run.tool     { runId, callId, name, summary } a step the agent took
     run.step     { runId, callId, ok, ms }       how that step went
     run.ended    { runId, agentId, streamId, reason, usd, error, outcome, failureCode?, tone }   (outcome: RunOutcome's, review r7; tone:
                                                  RunOutcome.look's — ok · ask · stop · warn · bad — the phone's toast and row colour, review 9.3)
     approval.opened / approval.closed            from the shared registry
     station      { name, payload }               the station floor's own redacted feed (SSE tee)

   PICTURES FROM THE PHONE (attach): a phone sends a picture in parts; the last part saves it with the desk's own
   attachment saver (sidecar/attachments.js, the agent's workspace .attachments/ folder) and the phone gets back the same
   reference the desk's composer gets. A send names those references by path, and the host only accepts paths it saved
   for THAT phone and agent: a phone never points a turn at any other file. The run expands them exactly as a desk turn.
   Send was pressed before the first part left, so an E-STOP that comes while a picture is on its way holds the message too: halted()
   (index.js handleHalt) marks every upload begun before it, and a send that names one is refused. The phone keeps the draft. */
'use strict';
const nodePath = require('path');
const SchedulerState = require('../scheduler-state.js');
const SteeringMessage = require('../../frontend/app/steering-message.js');

const { note } = require('../failopen.js');
const { withVoiceStyle } = require('./voice-style.js');
const { makeRunFrames } = require('./run-frames.js');   // the run.* frames a phone reads (the held-call stamp, the coalescer, the typed end)
// TYPED OUTCOMES: a finished run's state on the phone is its recorded outcome, read through the ONE resolver every surface shares
const RunOutcome = require('../../frontend/app/runoutcome.js');
// TURN IDENTITY: the one turnId grammar, the phone host's mint ('ph' + runId) and the client time conversion
const TurnKinds = require('../../frontend/app/turnkinds.js');
const TurnMerge = require('../../frontend/app/turnmerge.js');
const HistoryRef = require('../../frontend/app/historyref.js');
const TurnWindow = require('../turn-window.js');
const TurnView = require('../turn-view.js');
const TurnAttachment = require('../turn-attachment.js');   // wordsOf: a turn sent with only pictures has no words to show (its label is not said)   // the display view's forgotten side channel rides to the identity block (commit 11)

function makeRemoteHost(d) {
  const now = d.now;
  if (typeof now !== 'function') throw new Error('makeRemoteHost needs an injected clock (deps.now)');
  const remoteRuns = new Map();   // runId -> { ac, agentId, streamId, deviceId, startedAt }
  const uploads = new Map();      // deviceId|upload -> { agentId, mime, name, parts, bytes, at }: a picture still arriving
  const saved = new Map();        // deviceId -> Map(path -> { agentId, ref }): pictures this host saved for that phone (newest last)
  const clip = (s, n) => String(s == null ? '' : s).slice(0, n);
  const spriteSetOf = (skin) => { try { return (d.spriteSet && d.spriteSet(skin)) || ''; } catch (e) { note('remote.host.spriteSet', e); return ''; } };
  const broadcast = (evt) => { try { d.broadcast(evt); } catch (e) { note('remote.host.d.broadcast', e); } };

  function agentsList() {
    let looks = {};
    try { looks = (d.crewLooks && d.crewLooks()) || {}; } catch (e) { note('remote.host.crewLooks', e); looks = {}; }
    return d.roster().map(a => ({ agentId: a.agentId, name: a.name || a.agentId, model: a.model || null, provider: a.provider || null,
      skin: clip((looks[a.agentId] && looks[a.agentId].skin) || '', 40), color: clip((looks[a.agentId] && looks[a.agentId].color) || '', 16),
      // the sprite set its skin draws with, so a device can fetch its walk/type tracks with no desk page open
      sprite: clip(spriteSetOf((looks[a.agentId] && looks[a.agentId].skin) || ''), 40) }));
  }

  async function status() {
    dropStaleUploads();   // a phone asks for status every few seconds: an upload it abandoned is let go here too
    const live = d.liveRuns();
    for (const [runId, r] of remoteRuns) if (!live.some(x => x.runId === runId)) live.push({ runId, agentId: r.agentId, startedAt: r.startedAt, source: 'remote' });
    const busy = new Map();
    for (const r of live) if (!busy.has(r.agentId)) busy.set(r.agentId, r);
    const agents = agentsList().map(a => {
      const r = busy.get(a.agentId);
      return Object.assign(a, r ? { state: 'working', runId: r.runId, since: r.startedAt, source: r.source || null } : { state: 'idle' });
    });
    return { station: d.stationName ? d.stationName() : 'StarNet', at: now(), agents, runs: live.map(r => ({ runId: r.runId, agentId: r.agentId, startedAt: r.startedAt, source: r.source || null })) };
  }

  /* SESSIONS. The desk keeps its sessions (title, agent, history) in the station save; the transcript store holds
     what runs wrote. A phone must see the SAME sessions the desk shows and continue them under the same id, so:
       · the list = the desk's sessions (save.workstreams) ∪ any transcript stream the desk has not adopted yet
       · a thread = the desk's history for that session, plus any newer turns the station recorded that the desk
         page has not merged yet (a phone turn sent while the desk was closed)
     The desk reconciles the other way on its own: opening a session merges the station's transcript into it. */
  const isProse = (m) => m && (m.role === 'user' || m.role === 'assistant') && !m.sys && typeof m.content === 'string' && m.content.trim();
  /* A FILE A RUN WROTE is a row of the thread too (turn identity, commit 10): the station's canonical file row (kind deliverable), shown to the
     phone as a display row with its `deliverable` field and never as prose. Only the thread asks for it; every replay array (the legacy
     window a send hands the model, the previews, the activity feed) keeps filtering with isProse, so a file row never reaches a model. */
  const isFileRow = (m) => !!m && m.role === 'system' && m.kind === 'deliverable' && !!TurnMerge.deliverableOf(m);
  /* A NOTE THE RUN READ is a row of the thread too (commit 10): the station's canonical steer row (kind steer, the Commander's words),
     shown as a display row and, outside the rollback window, replayed to the model as the user line '[steering] <words>' that the
     station's own replay makes of it. Never prose of the agent's. keeps(true) is the thread (prose, file rows, steer rows); keeps('steer')
     is a replay window outside window:legacy (prose and steer rows, never a failure's line: the page wrote that); anything else is prose only, byte for byte as before. */
  const isSteerRow = (m) => !!m && m.role === 'system' && m.kind === 'steer' && typeof m.content === 'string' && !!m.content.trim();
  // HOW A RUN ENDED without finishing (12-23) is a line of the thread too: TurnMerge.shownRows makes it, from what the desk saved and from the
  // station's own last line of a run (a `sys` row with a synthId). Never prose, never a row a model reads
  const isEndRow = (m) => !!m && (m.station === 'ended' || (m.sys === true && !!m.synthId)) && typeof m.content === 'string' && !!m.content.trim();
  const keeps = (more) => (more === true ? (m) => isProse(m) || isFileRow(m) || isSteerRow(m) || isEndRow(m) : more === 'steer' ? (m) => isProse(m) && !m.error || isSteerRow(m) : isProse);
  const steerLine = (m) => (isSteerRow(m) ? Object.assign({}, m, { role: 'user', content: m.content.startsWith('[steering] ') ? m.content : '[steering] ' + m.content }) : m);
  // the window mode the phone's replay is built under ('legacy' = the rollback: today's bytes, no note rows, no split)
  const windowMode = () => { try { return d.turnDual && typeof d.turnDual.modes === 'function' ? d.turnDual.modes().window : 'legacy'; } catch (e) { note('remote.host.windowMode', e); return 'legacy'; } };
  // every session of the desk's save, the ones a phone does not list too; null when the save cannot be read
  function savedSessions(tag) {
    try { const list = (d.deskSessions && d.deskSessions()) || []; return Array.isArray(list) ? list : null; } catch (e) { note(tag, e); return null; }
  }
  function deskSessions(saved) {
    return ((saved === undefined ? savedSessions('remote.host.deskSessions') : saved) || []).filter(listedSession);
  }
  // a desk session a phone lists: a well-formed id, not archived, not a group chat, not a delegated worker's own thread
  function listedSession(w) { return !!w && typeof w.id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(w.id) && !w.archived && w.conversationMode !== 'group' && w.worker !== true; }
  // a delegated worker's own thread is the asking conversation's record, never a phone thread of its own
  function workerStreams() {
    try { return new Set(((d.workerThreadIds && d.workerThreadIds()) || []).map(String)); }
    catch (e) { note('remote.host.workerThreads', e); return new Set(); }
  }
  // The transcript store checks at most 2,000 identities per request. Keep nearby row IDs together
  // on disk, and finish every check before using any cached turn, even for a one-session preview.
  /* ONE DAMAGED ROW HIDES ITSELF (12-23): a cached row the store does not hold (or holds for another chat) can never be proved, and the
     phone refused the whole list, and the whole chat, for it. The store names such rows (`unproved`); they are left out and everything
     else is shown. A store that can prove nothing at all is still refused: an undone message must never come back. */
  const PROOF_BATCH = 2000;
  const UNPROVED = 'the station cannot check the saved messages of this chat right now';
  const refuse = said => { throw Object.assign(new Error(said), { plain: true }); };   // a sentence for the person at the phone: the gateway passes it on as it stands
  function cachedUndos(ids, prove) {
    if (ids.length > PROOF_BATCH) ids.sort((a, b) => a - b);
    const undone = [], unproved = [];
    for (let i = 0; i < ids.length; i += PROOF_BATCH) {
      const proof = prove(ids.slice(i, i + PROOF_BATCH));
      if (!proof || !Array.isArray(proof.retracted) || (proof.state !== 'done' && !Array.isArray(proof.unproved))) refuse(UNPROVED);
      undone.push(...proof.retracted); unproved.push(...(proof.unproved || []));
    }
    return { undone, unproved };
  }
  const STATION_TURNS = 2000;
  function stationTurns(streamId, limit, more) {
    try {
      const rows = d.transcript.view('display', streamId, { limit: limit || STATION_TURNS }) || [];
      const kept = rows.filter(keeps(more));
      // the rows the quote rule hid ride along (non-enumerable), so the merge below drops this phone's cached copies of them (TurnMerge R2/R4)
      if (rows[TurnView.FORGOTTEN]) Object.defineProperty(kept, TurnView.FORGOTTEN, { value: rows[TurnView.FORGOTTEN], enumerable: false });
      return kept;
    }
    catch (e) { note('remote.host.stationTurns', e); return []; }
  }
  /* ONE CONVERSATION, TWO COPIES: the desk's save (its own order, its status lines) and the station's transcript
     (every turn any run recorded, from the desk, the phone, a channel). A phone used to take the desk copy and add
     only station turns NEWER than its last line — so once the desk saved anything later, every phone turn before it
     vanished ("session history disappears", Andrew 10-02 on the road). Now the phone merges exactly the way the desk
     does (frontend/app/chat.js mergeCanonicalHistory, copied here; keep the two in step): the desk's rows keep their
     order, a station turn with a twin enriches it, and a turn the desk never saw is inserted after the last row a
     station turn matched. Nothing is dropped and nothing is reordered, except what the desk itself drops at the end of its own merge
     (TurnMerge.settled, the same step: an October chat's second copy of a question came back after its answer, 12-23), and a note stands
     where the agent read it (TurnMerge.placeNotes, the desk's last step too: without it a phone under the rollback merge read the note after the answer to it). */
  function mergeCanonical(local, turns, identity) { return TurnMerge.placeNotes(TurnMerge.settled(mergedCopies(local, turns, identity), turns, identity)); }
  function mergedCopies(local, turns, identity) {
    const legacy = () => TurnMerge.legacyWithIdentity(local.map(r => r && typeof r.content === 'string' ? Object.assign({}, r, { content: redactText(r.content) }) : r), turns, identity);
    if (!d.turnDual || !identity) return legacy();
    return d.turnDual.pick('merge', legacy, () => {
      const next = TurnMerge.merge(local, turns, { identity, cap: STATION_TURNS, legacyKey: redactText });
      const diff = TurnMerge.compare(legacy(), next.rows);
      if (!diff.same) d.turnDual.record('merge', { streamId: identity.streamId, classes: diff.classes.concat(next.report.classes) });
      return next.rows;
    });
  }
  // the whole conversation, prose only, oldest first
  /* The desk save is raw; the station transcript is redacted when it is written. Redact the desk copy first, so a turn holding a
     secret-shaped token is ONE turn (the two copies' keys match) and its raw text never reaches the relay. */
  const redactText = (t) => { try { return typeof d.redact === 'function' ? String(d.redact(String(t))) : String(t); } catch (e) { note('remote.host.redact', e); throw e; } };
  // limit: the newest N turns (a phone SEND hands the model at most 100, as it always did; a page reads them all); more: true keeps the
  // station's file and steer rows too (the thread asks; nothing that feeds a model does), 'steer' keeps its steer rows (a replay window
  // outside the rollback mode)
  // The thread (more === true) reads the rows as a chat draws them (TurnMerge.shownRows); what a send hands the model keeps its own shape.
  // Both leave out a damaged row: a send was refused while one stood in the chat, and it stands there for good.
  function mergedTurns(streamId, limit, more, desk) {
    const w = desk === undefined ? deskSessions().find(x => x.id === streamId) : desk;   // desk: the session a caller already read (a save read is the whole save)
    let local = w && Array.isArray(w.history) ? w.history : [];
    const st = stationTurns(streamId, undefined, more);
    const projection = typeof d.turnProjection === 'function' ? d.turnProjection(streamId, st) : { turns: st, identity: null };
    const ids = [...new Set(local.filter(row => row && row.idFrom !== 'collision' &&
      (!row.streamId || row.streamId === streamId) && Number.isSafeInteger(row.rowId) && row.rowId > 0).map(row => row.rowId))];
    if (ids.length) {
      const { undone: retracted, unproved } = cachedUndos(ids, batch => typeof d.transcript.cacheRetractions === 'function' &&
        d.transcript.cacheRetractions(streamId, batch));
      if (unproved.length) {
        const lost = new Set(unproved);
        local = local.filter(row => !(row && row.idFrom !== 'collision' && (!row.streamId || row.streamId === streamId) && lost.has(row.rowId)));
      }
      const removed = new Set(retracted);
      projection.turns = projection.turns.filter(row => !removed.has(row.rowId));
      projection.identity = Object.assign({ streamId }, projection.identity, { retracted });
    }
    const merged = mergeCanonical(local, projection.turns, projection.identity);
    const all = (more === true ? TurnMerge.shownRows(merged) : SteeringMessage.displayRows(merged)).filter(keeps(more)).map(r => Object.assign({}, r, { content: redactText(r.content) }, typeof r.typed === 'string' ? { typed: redactText(r.typed) } : null));
    return Number(limit) > 0 ? all.slice(-Number(limit)) : all;
  }
  // a workflow's hand-off is the station's text, not words somebody typed: its line in the list is the request it carries
  const asSaid = (text) => {
    const row = { role: 'user', content: String(text || '') }, sent = TurnMerge.stationSent(row);
    if (sent && sent.hidden) return '';   // a screen capture's header, a group's shared text: no name and no line for a chat
    if (!sent || !sent.step) { const goal = TurnKinds.goalOf(row); return goal != null ? goal : text; }
    const m = /The original request was:\s*([\s\S]+?)(?:\s+The upst(?:r|re|rea|ream)?(?![a-z])[\s\S]*)?$/.exec(row.content);
    return m ? m[1] : 'Workflow step';
  };
  /* WHAT YOU SAID LAST, for a line in the list: read by the rule the conversation is drawn with (TurnMerge.shownRows), newest first, so
     the list never quotes what the conversation hides. A chat nobody wrote in names what the station was sent to do (asSaid). */
  const flat = (text) => String(text == null ? '' : text).replace(/\s+/g, ' ').trim();
  function lastSaid(rows) {
    let sent = null;
    for (let i = rows.length - 1; i >= 0; i--) {
      const row = rows[i];
      for (const r of TurnMerge.shownRows([row]).reverse()) {
        if (r.role !== 'user' || r.sys) continue;
        const words = flat(r.typed != null && flat(r.typed) ? r.typed : r.content);
        if (words && !r.station && !r.from) return { words, ts: r.ts, row };
        if (!sent && r.station !== 'note') sent = { words: flat(asSaid(r.from ? r.content : row.content)), ts: r.ts, row };
      }
    }
    return sent || { words: '', ts: 0 };
  }

  /* A LINE IS QUOTED ONLY WHEN IT IS PROVED (12-23). An undone message came back in the list from the desk's save: the rows without the
     station's id were never asked about. So a saved row is quoted when the station answers for its id; a note filed without one, when
     its run still has a message here; and nothing else is, once the station holds a record of the chat (that record has the last thing
     you wrote). A chat the station holds nothing of has only the desk's copy, and nothing in it was ever undone. */
  const LIST_MAX = 500;
  const lines = new Map();   // streamId -> { turns, lastAt, last, runs, agentId }: the line the station's record gave, while its count and time stand
  const runsIn = turns => new Set(turns.filter(r => r && r.role !== 'system' && !r.sys && r.sourceRunId).map(r => String(r.sourceRunId)));
  function goneSince(row) {   // a memory forgotten since, or the chat deleted, writes no row there
    return !!row && [d.transcript.isForgotten, d.transcript.isQuoteForgotten].some(ask => typeof ask === 'function' && ask(row) === true);
  }
  const lineStands = c => { const l = lines.get(c.streamId); return !!l && l.turns === c.turns && l.lastAt === c.lastAt && !goneSince(l.last.row); };

  async function threads(o) {
    const out = [], seen = new Set();
    const names = new Map(agentsList().map(a => [a.agentId, String(a.name || '').toLowerCase()]));
    const workers = workerStreams();
    const saved = savedSessions('remote.host.deskSessions'), sessions = deskSessions(saved), atDesk = new Set(sessions.map(w => w.id));
    const tails = new Map();   // streamId -> the last thing you wrote there by the station's record, and the runs that have a message in it
    const said = (turns, streamId) => { const last = lastSaid(turns); tails.set(streamId, { last, runs: runsIn(turns) }); return clip(last.words, 140); };
    let rows = null;
    // a record the station cannot vouch for right now takes only its own lines away: the desk's chats are still listed
    try { rows = d.transcript.view('display', null, { op: 'streams', limit: LIST_MAX, previewChars: 140, said, have: lineStands, only: id => atDesk.has(id) || seesStream(id, { saved, workers }) }) || []; } catch (e) { note('remote.host.streams', e); }
    const recorded = rows && rows.length < LIST_MAX ? new Set(rows.map(r => r.streamId)) : null;   // null: which chats the station has a record of is not known
    for (const r of rows || []) {
      if (r.held) { const l = lines.get(r.streamId); tails.set(r.streamId, l); r.preview = clip(l.last.words, 140); r.agentId = r.agentId || l.agentId; }
      else if (tails.has(r.streamId) && !r.partial) lines.set(r.streamId, Object.assign({ turns: r.turns, lastAt: r.lastAt, agentId: r.agentId || '' }, tails.get(r.streamId)));
      else lines.delete(r.streamId);
    }
    if (recorded) for (const id of lines.keys()) if (!recorded.has(id)) lines.delete(id);
    if (!saved || (!rows && !sessions.length)) refuse('The station cannot read its saved chats right now');   // the phone keeps its last list and says so; an empty one reads "No sessions yet"
    rows = rows || [];
    const stationHas = new Set(rows.filter(r => Number(r.turns) > 0).map(r => r.streamId));
    // One owner per row and batch: a second chat that claims the same row is asked about on its own (the store refuses both in one ask).
    // A row a /branch copied names the chat it came from, and is asked about there.
    const claims = [], key = (streamId, rowId) => streamId + '\u0000' + rowId, holder = (w, row) => String(row.streamId || w.id);
    for (const w of sessions) {
      if (o.agentId && String(w.agentId || 'agent') !== o.agentId) continue;
      for (const row of Array.isArray(w.history) ? w.history : []) {
        if (!(isProse(row) || (row && row.steerEcho)) || row.idFrom === 'collision' || !Number.isSafeInteger(row.rowId) || row.rowId <= 0) continue;
        let i = 0;
        while (claims[i] && claims[i].has(row.rowId) && claims[i].get(row.rowId) !== holder(w, row)) i++;
        (claims[i] = claims[i] || new Map()).set(row.rowId, holder(w, row));
      }
    }
    const undone = new Set(), unproved = new Set();
    for (const owners of claims) {
      const ids = [...owners.keys()], ask = batch => typeof d.transcript.cacheRetractionsBatch === 'function' &&
        d.transcript.cacheRetractionsBatch(batch.map(rowId => ({ streamId: owners.get(rowId), rowId })));
      try {
        const got = cachedUndos(ids, ask);
        for (const row of got.undone) undone.add(key(row.streamId, row.rowId));
        for (const row of got.unproved) unproved.add(key(row.streamId, row.rowId));
      } catch (e) { note('remote.host.listProof', e); for (const id of ids) unproved.add(key(owners.get(id), id)); }   // counted, never quoted
    }
    for (const w of sessions) {
      const agentId = String(w.agentId || 'agent');
      seen.add(w.id);
      if (o.agentId && agentId !== o.agentId) continue;
      const own = row => row.idFrom !== 'collision' && !(row.streamId && row.streamId !== w.id);
      const hist = Array.isArray(w.history) ? w.history.filter(row => (isProse(row) || (row && row.steerEcho)) && !(own(row) && undone.has(key(w.id, row.rowId)))) : [];
      // a save names most of a chat's rows instead of repeating them (historyref.js): those count too
      const turns = hist.filter(row => isProse(row) && !(TurnMerge.stationSent(row) || {}).hidden).length + HistoryRef.idsOf(w.history).length;
      // an untouched blank session (no title, or only the agent's own name as one, and nothing recorded anywhere) is
      // noise on a phone; one whose turns live only in the station's record (the desk never opened it since) is not
      if (!turns && !stationHas.has(w.id) && (!w.title || String(w.title).trim().toLowerCase() === (names.get(agentId) || agentId.toLowerCase()))) continue;
      // the newer of the desk's last message and the station's: a chat answered from the phone keeps its old copy in the save until the desk opens it
      const tail = tails.get(w.id) || { runs: new Set(), last: { words: '', ts: 0 } };
      const byId = row => row.idFrom !== 'collision' && Number.isSafeInteger(row.rowId) && row.rowId > 0, at = row => key(holder(w, row), row.rowId);
      const proved = hist.filter(row => byId(row) && !unproved.has(at(row)) && !undone.has(at(row)));
      const runs = new Set([...tail.runs, ...runsIn(proved)]), alone = !!recorded && !recorded.has(w.id);
      const known = alone ? hist.filter(row => !byId(row) || proved.includes(row)) : hist.filter(row => proved.includes(row) || (row.steerEcho && !byId(row) && runs.has(String(row.sourceRunId || ''))));
      const mine = lastSaid(TurnMerge.settled(known, [], null));
      const preview = clip((mine.words && !(tail.last.words && Number(tail.last.ts) > (Number(mine.ts) || 0)) ? mine : tail.last).words, 140);
      out.push({ streamId: w.id, agentId, title: w.title ? clip(w.title, 80) : '', turns, lastAt: Number(w.lastActiveAt) || 0, preview, source: 'desk' });
    }
    let asked = 0;   // a chat whose agent its newest rows did not name costs a read of its own: so many a list, the rest with the next one
    for (const r of rows) {
      if (seen.has(r.streamId)) {   // the station may have newer turns than the desk save: surface the later time
        const row = out.find(x => x.streamId === r.streamId);
        if (row && Number(r.lastAt) > row.lastAt) { row.lastAt = Number(r.lastAt); if (r.preview && !tails.has(r.streamId)) row.preview = r.preview; }
        continue;
      }
      if (!seesStream(r.streamId, { saved, workers })) continue;   // background work has its own surfaces, and a chat the desk hides (archived, a group) stays hidden here too
      let agentId = r.agentId || '';
      if (!agentId && asked++ < 24) { try { const h = d.transcript.view('display', r.streamId, { limit: 1 }); agentId = (h[0] && h[0].agentId) || ''; if (lines.has(r.streamId)) lines.get(r.streamId).agentId = agentId; } catch (e) { note('remote.host.threadAgent', e); } }
      if (o.agentId && agentId !== o.agentId) continue;
      out.push({ streamId: r.streamId, agentId, title: '', turns: r.turns, lastAt: r.lastAt, preview: r.preview || '', source: /^remote_/.test(r.streamId) ? 'phone' : 'station' });
    }
    out.sort((a, b) => (b.lastAt || 0) - (a.lastAt || 0));
    return out.slice(0, o.limit).map(r => Object.assign({}, r, { title: redactText(asSaid(r.title)), preview: redactText(asSaid(r.preview)) }));
  }

  /* A CHAT THE DESK KEEPS TO ITSELF (12-23): archived, a group chat, or a helper's own thread. The list left them out, and a request that
     named one still opened it and even ran a task inside a group chat, as one agent, past the group's own rules. It is refused by the
     list's rule, and ACTIVITY gives no way into it. A save that cannot be read refuses too, but for a chat this phone began itself. */
  const AT_DESK = 'This chat cannot be opened from the phone. Open it on your computer.';
  const keptAtDesk = (streamId, saved, workers) => (workers || workerStreams()).has(streamId) || (saved || []).some(w => w && w.id === streamId && !listedSession(w));

  /* WHICH CONVERSATIONS A PHONE SEES, as one yes/no (#205: a desk run streams to the phones only inside one of these). The
     thread list's own rule above: never the global stream or a background lane (cron, night shift, workshop), never a
     delegated worker's thread, and a desk session only while the list would show it (not archived, not a group chat, not
     a worker). A save that cannot be read says no (a phone is never shown more on an error). */
  function seesStream(streamId, read) {   // read: the save and the worker threads a caller already read (the list asks once per row)
    const id = String(streamId == null ? '' : streamId);
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(id) || id === 'global' || /^(cron|nightshift|workshop)-/.test(id)) return false;
    if ((read ? read.workers : workerStreams()).has(id)) return false;
    const raw = read ? read.saved : savedSessions('remote.host.seesStream');
    if (!raw) return false;
    const w = raw.find(x => x && x.id === id);
    return !w || listedSession(w);
  }

  /* A PAGE OF A CONVERSATION: the newest `limit` turns before the newest `before` ones, within a byte budget so it
     always fits one sealed frame through the relay. A phone that asks for pages ({ page: true }) is also told how
     many older turns remain, and pulls them with SHOW EARLIER, so a long conversation is never cut off. */
  const THREAD_BUDGET = 180 * 1024;
  /* a user turn's attachments as the phone may show them: references only (never bytes), each under the agent's
     .attachments/ folder (the one place the desk and this host save them), so the phone fetches them with `fetch` */
  function attachmentsOf(r) {
    if (!r || r.role !== 'user' || !Array.isArray(r.attachments)) return null;
    const out = [];
    for (const a of r.attachments) {
      if (out.length >= 16) break;
      if (!a || typeof a !== 'object' || typeof a.path !== 'string' || a.path.indexOf('.attachments/') !== 0 || a.path.indexOf('..') >= 0) continue;
      out.push({ path: clip(a.path, 300), name: clip(redactText(clip(a.name, 200)), 200), kind: a.kind === 'image' ? 'image' : 'file', mediaType: clip(a.mediaType, 100) });
    }
    if (!out.length) return null;
    /* a turn sent with only pictures is stored with their label ('[image: name]') as its words: labelOnly tells a phone that draws the
       pictures not to print the label too. An ADDED field, never a changed one: a phone app from before pictures keeps showing the
       label it always showed (an emptied `typed` would leave it an empty bubble) */
    return TurnAttachment.wordsOf(r) === '' ? { attachments: out, labelOnly: true } : { attachments: out };
  }
  async function thread(o) {
    const saved = savedSessions('remote.host.thread');
    if (!saved && !/^remote_/.test(o.streamId)) refuse('The station cannot read its saved chats right now');
    if (keptAtDesk(o.streamId, saved)) refuse(AT_DESK);
    const all = mergedTurns(o.streamId, undefined, true, deskSessions(saved).find(x => x.id === o.streamId) || null);   // already as a chat draws them: what the station sent itself is left out, or one line of its own
    const cursor = Number(o.beforeRowId);
    const cursorAt = Number.isSafeInteger(cursor) && cursor > 0 ? all.findIndex(r => r.streamId === o.streamId && r.rowId >= cursor) : -1;
    const end = cursorAt >= 0 ? cursorAt : Number.isSafeInteger(cursor) && cursor > 0 ? all.length : Math.max(0, all.length - (Number(o.before) || 0));
    const rows = all.slice(Math.max(0, end - (o.limit || 60)), end).map(r => Object.assign({ role: r.role, agentId: r.agentId || null, ts: r.ts || null, content: r.station && r.content.length > 200 ? clip(r.content, 199) + '…' : clip(r.content, 20000) }, r.station ? { station: true, line: r.station } : r.from ? { from: clip(r.from, 64) } : null, TurnMerge.idsOf(r), typeof r.typed === 'string' ? { typed: clip(r.typed, 20000) } : null, isFileRow(r) ? { deliverable: TurnKinds.deliverableFields(r.deliverable) } : null, r.kind === 'steer' && !r.station && r.noteId ? { noteId: r.noteId } : null, attachmentsOf(r)));
    let used = 0, keep = rows.length;
    for (let i = rows.length - 1; i >= 0; i--) { used += Buffer.byteLength(JSON.stringify(rows[i])) + 1; if (used > THREAD_BUDGET && i < rows.length - 1) break; keep = i; }
    const page = rows.slice(keep);
    if (!o.page) return page;
    // A legacy local row at the seam has no identity cursor. Keep the offset fallback for that page; jumping to a
    // later keyed row would repeat the local prefix in the next page.
    const firstKeyed = page[0] && page[0].streamId === o.streamId && Number.isSafeInteger(page[0].rowId) && page[0].rowId > 0 ? page[0] : null;
    return { turns: page, earlier: end - page.length, total: all.length, beforeRowId: firstKeyed ? firstKeyed.rowId : null };
  }

  // what the desk needs to show a phone conversation as one of its own sessions (GET /api/remote/recent)
  const recent = [];   // newest last, bounded
  function noteRecent(row) {
    const i = recent.findIndex(x => x.runId === row.runId);
    if (i >= 0) recent[i] = Object.assign(recent[i], row); else recent.push(row);
    while (recent.length > 60) recent.shift();
  }
  function recentRuns() { return recent.slice().reverse(); }

  let halts = 0;   // how many E-STOPs so far; an upload carries the number it began under
  function halted() { halts++; }
  async function send(o) {
    const who = agentsList().find(a => a.agentId === o.agentId);
    if (!who) return { ok: false, error: 'there is no agent called ' + o.agentId + ' on this station' };
    const cred = d.credentials(o.agentId);
    if (!cred || !cred.ok) return { ok: false, error: (cred && cred.error) || 'this agent has no model set up yet' };
    const mine = saved.get(String(o.deviceId || '')) || new Map();
    const refs = [];
    for (const p of Array.isArray(o.attachments) ? o.attachments : []) {
      const hit = mine.get(String(p));
      if (!hit || hit.agentId !== o.agentId) return { ok: false, error: 'that picture is no longer on the station — attach it again' };
      if (hit.halts !== halts) return { ok: false, error: 'the E-STOP was pressed while your picture was on its way, so nothing was sent. Send it again if you still want it' };
      if (!refs.includes(hit.ref)) refs.push(hit.ref);
    }
    const text = String(o.text == null ? '' : o.text);
    if (!text.trim() && !refs.length) return { ok: false, error: 'the message is empty' };
    const streamId = o.streamId || ('remote_' + String(o.agentId).replace(/[^A-Za-z0-9_-]/g, '_') + '_' + now().toString(36)).slice(0, 64);
    const runId = d.newId();
    // this phone turn's id: the phone's own (a relay resend stays one turn), else this run's ('ph' + runId, never looked up)
    const turnId = TurnKinds.isTurnId(o.turnId) ? o.turnId : TurnKinds.phoneTurnId(runId);
    const ac = new AbortController();
    const rec = { ac, agentId: o.agentId, streamId, deviceId: o.deviceId || '', startedAt: now() };
    // a chat of the desk's runs in its own project with its own history: neither can be known while the save cannot be read
    const desks = savedSessions('remote.host.send');
    if (!desks && o.streamId && !/^remote_/.test(streamId)) return { ok: false, error: 'the station cannot read its saved chats right now, so nothing was sent. Try again in a moment' };
    if (keptAtDesk(streamId, desks)) return { ok: false, error: AT_DESK + ' Nothing was sent' };
    const desk = deskSessions(desks).find(x => x.id === streamId) || null;

    // the conversation so far: the desk's memory of this session plus anything the station recorded since
    // Outside the rollback window (A2-REB-1) a reply the Commander steered is never replayed with the note inside the agent's message:
    // it is split at its notes (TurnMerge.splitSteer, the one helper the desk's window uses), and the station's own steer rows ride as
    // the user lines they replay as. window:legacy keeps today's rows byte for byte.
    const legacyRows = (windowMode() === 'legacy' ? mergedTurns(streamId, 100, undefined, desk) : TurnMerge.splitSteer(mergedTurns(streamId, 100, 'steer', desk).map(steerLine))).map(m => ({ role: m.role, content: m.content }));
    const legacyReplay = () => legacyRows;   // one cache-authority proof serves this comparison and selection
    const replay = () => d.transcript.view('model-replay', streamId, { limit: 100, shape: 'prose', form: 'pre', forAgent: o.agentId });
    const prior = d.turnDual ? d.turnDual.pick('window', legacyReplay, () => {
      const canonical = replay();
      d.turnDual.record('window', Object.assign({ caller: 'phone', streamId, runId }, TurnWindow.compare(legacyReplay(), canonical, streamId)));
      return canonical;
    }) : replay();
    // a turn with pictures carries their references exactly as a desk turn does (runOnce expands them for the model)
    const messages = prior.concat([refs.length ? { role: 'user', content: text, attachments: refs.map(r => Object.assign({}, r)) } : { role: 'user', content: text }]);
    let isTask = true;
    // the agent's last turn rides along, as on COMMS and the channels: "yes" to "want me to draft it?" is a TASK (tools),
    // not chat that can only promise (sweep 2026-10-02)
    let priorAgentTurn = '';
    for (let i = messages.length - 2; i >= 0; i--) if (messages[i] && messages[i].role === 'assistant') { priorAgentTurn = String(messages[i].content || ''); break; }
    try { if (typeof d.classify === 'function' && text.trim()) isTask = !!d.classify(text, { priorAgentTurn }); } catch (e) { note('remote.host.classify', e); }
    // An unproven history rejects before acceptance. It must not leave a live phone run whose
    // runOnce/finally was never scheduled (including a failed affirmative cache-removal proof).
    remoteRuns.set(runId, rec);
    noteRecent({ runId, agentId: o.agentId, streamId, title: clip(text.replace(/\s+/g, ' ').trim() || (refs.length === 1 ? 'a picture' : refs.length + ' pictures'), 80), startedAt: rec.startedAt, endedAt: null, live: true });

    // the reply, coalesced: a phone on cellular gets a few frames a second, not one per token (run-frames.js: the ONE coalescer,
    // shared with the desk runs a phone now watches too, #205)
    const frames = makeRunFrames({ runId, broadcast });
    const emit = frames.emit;
    const prompt = (call, tool) => d.askConsent({ agentId: o.agentId, runId, signal: ac.signal, call, tool, surface: 'remote', onPrompt: () => {} });

    broadcast({ type: 'run.started', runId, agentId: o.agentId, streamId, turnId });
    // setImmediate, not a microtask: runOnce does a second or more of synchronous set-up before its first await,
    // and the phone's "accepted" reply must leave first (measured: the ack took 1.3 s behind a microtask start).
    new Promise((resolve) => setImmediate(resolve)).then(async () => {
      /* A PROJECT CHAT KEEPS ITS FOLDER (12-22): answered from the phone it worked in the agent's private workspace while the desk chat stood in
         the project. The folder is the one the desk saved with this chat (never one a phone names), and deps.project answers for it as the desk's
         own run is answered: approved right now, with its line and house rules, or no folder and the line that says so. */
      const folder = desk && desk.projectRoot && typeof d.project === 'function' ? await d.project(desk.projectRoot) : null;
      return d.runOnce({
      ...(folder && folder.root ? { projectRoot: folder.root } : null),
      key: cred.key, model: cred.model, provider: cred.provider, baseUrl: cred.baseUrl || '', reasoningEffort: cred.reasoningEffort, wireSource: cred.wireSource,
      system: (o.voice ? withVoiceStyle(cred.system) : cred.system) + (folder ? folder.system : ''), messages, agentId: o.agentId, isTask,
      // the persona (host credentials()) carries only its standing half; the station's observed evidence rides this run's
      // context note (a phone task's brief already carries it, so the host adds it only to a run without one)
      stationEvidence: true,
      voiceTurn: o.voice === true || undefined,   // a question spoken on a voice-only device is a voice turn: the voice chat model may answer it
      emit, signal: ac.signal, runId, streamId, trigger: 'event',
      // the phone's elapsed time since the turn's first submission, from the station's now (a phone clock's offset cancels)
      turnId, ...TurnKinds.clientTurnTime(o, now()), turnRowId: (Number.isSafeInteger(o.turnRowId) && o.turnRowId > 0) ? o.turnRowId : undefined,
      surface: 'interactive', prompt, ownerTrusted: true, floorless: true, broadcast: true, reflect: true,
      // A PHONE WORKS WITH THE DESK'S PERMISSIONS (Andrew 2026-10-02: "full access so I can vibe code on the go"): an
      // agent on Full Access acts from the phone without asking, exactly as at the desk. A phone the Commander marked
      // ALWAYS ASK (desk > Remote > that phone) never inherits Full Access or the station bypass: every gated step asks
      // on the phone. Host-minted, never from text, and it rides into delegated workers (run-origin.js). If the
      // setting cannot be read, the phone asks (never more power on an error).
      connectorAuthority: { withholdHostPower: phoneAsksFirst(o.deviceId) },
      taskKey: 'remote:' + (o.deviceId || 'phone'), taskSource: 'remote'
      });
    }).catch((e) => { frames.fail((e && e.message) || e); })
      .finally(() => {
        frames.settle();
        remoteRuns.delete(runId);
        const { errMsg, end } = frames.state;
        // TYPED OUTCOMES: ok only when the run SUCCEEDED (a provider-cut 'done', a spending or step limit is not ok), and the ended
        // reason reads its outcome (RunOutcome.reasonOf: 'cut_short'); a run that never reported its end is an error, never 'done'
        noteRecent({ runId, endedAt: now(), live: false, ok: !errMsg && !!end && RunOutcome.ofEnd(end, null).ok });
        // (additive, review r7) the run's ONE outcome rides beside its reason (run-frames.js endFrame): the phone push (index.js
        // remoteNotify) said "finished" for any end that raised no error event
        broadcast(frames.endFrame({ agentId: o.agentId, streamId, aborted: ac.signal.aborted }));
      });
    return { runId, streamId };
  }

  const UPLOAD_TTL_MS = 10 * 60 * 1000;
  const UPLOAD_MAX_BYTES = 8 * 1024 * 1024;   // the desk's own attachment ceiling (attachments.js MAX_BYTES)
  const UPLOADS_PER_DEVICE = 6;
  const SAVED_PER_DEVICE = 40;
  const PHONE_PICTURE = /^image\/(png|jpeg|gif|webp)$/;   // the picture types a model can see (attachments.js IMAGE_MIME)
  function dropStaleUploads() {
    const t = now();
    for (const [k, u] of uploads) if (t - u.at > UPLOAD_TTL_MS) uploads.delete(k);
  }
  async function attach(o) {
    if (typeof d.saveAttachment !== 'function') return { ok: false, error: 'this station cannot take pictures from a phone yet' };
    const deviceId = String(o.deviceId || '');
    if (!deviceId) return { ok: false, error: 'unknown device' };
    if (!agentsList().some(a => a.agentId === o.agentId)) return { ok: false, error: 'there is no agent called ' + o.agentId + ' on this station' };
    const mime = String(o.mime || '').toLowerCase();
    if (!PHONE_PICTURE.test(mime)) return { ok: false, error: 'only pictures (PNG, JPEG, GIF or WebP) can be sent from the phone' };
    dropStaleUploads();
    const key = deviceId + '|' + o.upload;
    let u = uploads.get(key);
    if (o.part === 0) {
      uploads.delete(key);
      let open = 0;
      for (const k of uploads.keys()) if (k.startsWith(deviceId + '|')) open++;
      if (open >= UPLOADS_PER_DEVICE) return { ok: false, error: 'too many pictures are still arriving from this phone — wait for them, then try again' };
      u = { agentId: o.agentId, mime, name: String(o.name || '').trim() || 'photo', parts: [], bytes: 0, at: now(), halts };
      uploads.set(key, u);
    }
    if (!u || u.agentId !== o.agentId || u.mime !== mime) return { ok: false, error: 'that picture upload was lost — attach it again' };
    if (o.part !== u.parts.length) { uploads.delete(key); return { ok: false, error: 'a part of that picture went missing — attach it again' }; }
    const buf = Buffer.from(String(o.data || ''), 'base64');
    u.bytes += buf.length;
    if (u.bytes > UPLOAD_MAX_BYTES) { uploads.delete(key); return { ok: false, error: 'that picture is too large (8 MB at most)' }; }
    u.parts.push(buf); u.at = now();
    if (!o.last) return { received: u.bytes };
    uploads.delete(key);
    let r;
    try { r = await d.saveAttachment(o.agentId, u.name, 'data:' + mime + ';base64,' + Buffer.concat(u.parts).toString('base64')); }
    catch (e) { note('remote.host.attach', e); r = null; }
    if (!r || !r.ok) return { ok: false, error: 'the station could not save that picture' + (r && r.error ? ' (' + clip(r.error, 80) + ')' : '') };
    const ref = { id: r.id, name: r.name, path: r.path, mediaType: r.mediaType, kind: r.kind };
    let mine = saved.get(deviceId);
    if (!mine) { mine = new Map(); saved.set(deviceId, mine); }
    mine.set(ref.path, { agentId: o.agentId, ref, halts: u.halts });
    while (mine.size > SAVED_PER_DEVICE) mine.delete(mine.keys().next().value);
    return Object.assign({ size: Number(r.size) || u.bytes }, ref);
  }

  async function stop(o) {
    const r = remoteRuns.get(o.runId);
    if (r) { try { r.ac.abort(); } catch (e) { note('remote.host.r.ac.abort', e); } return { ok: true }; }
    return d.stopRun(o.runId) ? { ok: true } : { ok: false, error: 'that run is not running' };
  }

  async function files(o) {
    let rows = await d.deliverables();
    if (o.query) rows = rows.filter(r => [r.title, r.summary, r.ask, r.agentId].join(' ').toLowerCase().indexOf(o.query) >= 0);
    rows = rows.slice().sort((a, b) => (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0)).slice(0, o.limit);
    return rows.map(r => ({
      id: r.id, title: r.title || null, kind: r.kind || null, status: r.status || null, agentId: r.agentId || null, createdAt: r.createdAt || null,
      summary: clip(r.summary, 300),
      files: (Array.isArray(r.files) ? r.files : []).slice(0, 20).map(f => ({ path: f.path, bytes: Number.isFinite(f.bytes) ? f.bytes : null }))
    }));
  }

  /* A PHONE READS WHAT THE STATION SHOWED IT, nothing else: a file inside that agent's own workspace (a relative
     path), or a file outside it only when one of that agent's runs or deliverables recorded it (the file chips the
     phone was given). A free-form absolute path is refused even under a folder the agents may use at the desk. */
  const isAbsPath = (p) => /^([A-Za-z]:|[\\/])/.test(String(p || ''));
  /* ONE SPELLING OF A SHOWN PATH: a run in a project folder records its files as the agent wrote them (often relative to that
     folder, with either slash), and the phone asks for the folder joined to that path (a file row's root + path). Both sides are
     resolved to one absolute form (case-folded on Windows) before they are compared, so a project run's picture opens on the
     phone. It widens nothing: only a file one of that agent's runs or deliverables recorded is ever matched. */
  const pathKey = (p) => { const r = nodePath.resolve(String(p)); return process.platform === 'win32' ? r.toLowerCase() : r; };
  async function shownPaths(agentId) {
    const set = new Set();
    const add = (p, root) => {
      const s = String(p == null ? '' : p).slice(0, 4096);
      if (!s) return;
      set.add(s);
      if (isAbsPath(s)) set.add(pathKey(s));
      else if (root && isAbsPath(root)) set.add(pathKey(nodePath.join(String(root), s)));
    };
    let rows = [];
    try { rows = (d.runHistory && d.runHistory(300)) || []; } catch (e) { note('remote.host.shownRuns', e); rows = []; }
    for (const r of rows) {
      if (!r || r.agentId !== agentId) continue;
      for (const a of Array.isArray(r.artifacts) ? r.artifacts : []) if (a && a.path) add(a.path, r.projectRoot);
      if (r.deliverable && r.deliverable.main) add(r.deliverable.main, r.projectRoot);
    }
    let dl = [];
    try { dl = (await d.deliverables()) || []; } catch (e) { note('remote.host.shownDeliverables', e); dl = []; }
    for (const r of dl) if (r && r.agentId === agentId) for (const f of Array.isArray(r.files) ? r.files : []) if (f && f.path) add(f.path, r.projectRoot || r.root);
    return set;
  }
  function phoneAsksFirst(deviceId) {
    if (typeof d.phoneAsksFirst !== 'function') return true;   // no way to read the setting = the phone asks (never more power on a missing wire)
    try { return d.phoneAsksFirst(deviceId) === true; } catch (e) { note('remote.host.phoneAsksFirst', e); return true; }
  }
  async function fetchFile(o) {
    if (!agentsList().some(a => a.agentId === o.agentId)) return { ok: false, error: 'unknown file' };   // never make a folder for a made-up agent
    if (isAbsPath(o.path)) {
      const shown = await shownPaths(o.agentId);
      if (!shown.has(String(o.path)) && !shown.has(pathKey(o.path))) return { ok: false, error: 'unknown file' };
    }
    return d.readFile(o.agentId, o.path, o.offset, o.length);
  }

  /* THE SCHEDULER'S OWN STATE (quick win 30, bug 96dcbade): a routine's switch says nothing about whether the station is
     scheduling at all. With scheduling OFF or the E-STOP engaged no routine fires, so each row says it is `held` ('off' /
     'halted') and the phone shows neither a live dot nor a cadence for it. null = scheduling is on; absent = the host was
     not told (never a guess either way). */
  function schedulerHold() {
    if (typeof d.scheduler !== 'function') return undefined;
    let s = null;
    try { s = d.scheduler(); } catch (e) { note('remote.host.scheduler', e); return undefined; }
    if (!s || typeof s !== 'object') return undefined;
    return SchedulerState.holdOf(s);
  }
  function fireLookOf(j) {
    const fl = RunOutcome.fireLook(j);
    return { tone: fl.tone, word: fl.word, why: fl.why };
  }
  async function routines() {
    const held = schedulerHold();
    return (d.routines() || []).map(j => Object.assign({
      id: j.id, name: j.name || null, agentId: j.agentId || null, enabled: j.enabled !== false, inFlight: !!j.inFlight,
      schedule: j.scheduleDisplay || (j.schedule && (j.schedule.display || j.schedule.kind)) || null,
      // a fire someone STOPPED reads 'stopped' (review r7), never 'error' — an older record kept 'error' beside its outcome 'stopped'
      nextRunAt: Object.prototype.hasOwnProperty.call(j, 'nextFireAt') ? j.nextFireAt :
        (held || j.enabled === false ? null : j.nextRunAt || null),
      lastRunAt: j.lastRunAt || null, lastStatus: (j.lastStatus === 'error' && j.lastOutcome === 'stopped') ? 'stopped' : (j.lastStatus || null),
      // (additive, lane T6) the last fire's ONE verdict, the one the desk's card, /routine and the agent's routines tool read (RunOutcome.fireLook):
      // a held fire and a work line that stopped mid-way show here though lastStatus stays as stored. The phone page does not read it yet.
      look: fireLookOf(j), done: SchedulerState.doneOf(j) || undefined, waits: j.waits || undefined,   // done: a one-time schedule that is over (the phone offers no Resume); waits: on, but no run starts until a person acts at the desk
      prompt: clip(j.prompt, 200)
    }, held === undefined ? null : { held: held }));
  }

  /* A phone set to ALWAYS ASK may pause a routine but never switch one back on: a resumed routine fires later under the
     agent's standing (Full Access) authority, which that phone is not allowed to hand out — the same line
     run-origin.js standingWorkEscalates draws for tool calls (QA 2026-10-02). */
  async function setRoutine(o) {
    if (o.enabled === true && phoneAsksFirst(o.deviceId)) return { ok: false, error: 'this phone is set to ALWAYS ASK, so it can pause schedules but not switch them back on — turn it on at the desk' };
    return d.setRoutine(o.jobId, o.enabled);
  }

  /* A REMOVED phone's work stops with it: revoking a phone (a lost or stolen one) aborts every run it started, which
     otherwise kept going with whatever permissions it began with (QA 2026-10-02). Returns how many it stopped. */
  function stopDevice(deviceId) {
    const id = String(deviceId || '');
    if (!id) return 0;
    let n = 0;
    for (const r of remoteRuns.values()) if (r.deviceId === id) { try { r.ac.abort(); n += 1; } catch (e) { note('remote.host.stopDevice', e); } }
    saved.delete(id);
    for (const k of [...uploads.keys()]) if (k.startsWith(id + '|')) uploads.delete(k);
    return n;
  }

  /* THE STATION VIEW. The desk page draws the still (the sidecar has no renderer); this hands it to a phone in
     sealed chunks and notes that a phone is looking, which is what makes the desk keep it fresh. The phone gets
     the time the desk drew it and shows that age: an old picture is never passed off as live. */
  async function view(o) {
    if (!d.view) return { none: true, now: now() };
    d.view.want(o.deviceId);
    const m = d.view.meta();
    let desk = false;
    try { desk = !!(d.deskOpen && d.deskOpen()); } catch (e) { note('remote.host.deskOpen', e); }
    if (!m) return { none: true, desk, now: now() };
    // `now` is this station's clock at the moment of the answer: the phone works out the picture's age from
    // (now - at), so a phone whose own clock is off still shows the right age
    if (!o.offset && o.have && o.have === m.at) return { at: m.at, checked: m.checkedAt || m.at, now: now(), same: true, crewPaused: !!m.crewPaused };
    if (o.offset && o.at !== m.at) return { at: m.at, now: now(), changed: true };   // the desk drew a newer one mid-read: start over
    const buf = d.view.read(o.offset, o.length);
    const out = { at: m.at, now: now(), w: m.w, h: m.h, mime: m.mime, size: m.size, offset: o.offset, bytes: buf.length, eof: o.offset + buf.length >= m.size, data: buf.toString('base64') };
    if (!o.offset) { out.checked = m.checkedAt || m.at; out.crewPaused = !!m.crewPaused; out.bodies = m.bodies; out.crewFree = !!m.crewFree; out.scale = m.scale || 0; out.crew = d.view.crew ? d.view.crew() : null; }
    return out;
  }

  // an agent's own sprite (the same art the desk's crew list shows), so the phone draws the real crew
  async function portrait(o) {
    const a = agentsList().find(x => x.agentId === o.agentId);
    if (!a || !d.portrait) return { ok: false, error: 'unknown agent' };
    const p = d.portrait(a.skin);
    return p ? { agentId: a.agentId, skin: p.skin, mime: p.mime, data: p.data } : { ok: false, error: 'no portrait' };
  }

  // every drawing of one sprite track, so the phone can draw a crew member exactly as the stage does
  async function sprite(o) {
    const t = d.sprites ? d.sprites(o.key) : null;
    return t ? t : { ok: false, error: 'unknown sprite' };
  }

  /* ACTIVITY: the station's work in one list, newest first — what is running now (and what the phone knows of its
     steps), then what finished, with its result line and the files it made. Background self-talk is left out.
     It reads the same run history the desk's activity feed reads; nothing here is inferred. */
  async function activity(o) {
    const saved = savedSessions('remote.host.activity'), workers = workerStreams(), way = streamId => (streamId && !keptAtDesk(streamId, saved, workers) ? streamId : '');
    const live = (await status()).runs.map(r => {
      const rec = recent.find(x => x.runId === r.runId);
      return { runId: r.runId, agentId: r.agentId, state: 'working', startedAt: r.startedAt || null, source: r.source || null,
        title: rec ? rec.title : '', streamId: way(rec ? rec.streamId : r.streamId) };
    });
    let rows = [];
    try { rows = (d.runHistory && d.runHistory(o.limit + 20)) || []; } catch (e) { note('remote.host.runHistory', e); rows = []; }
    const liveIds = new Set(live.map(r => r.runId));
    const done = [], resultOf = new Set();
    for (const r of rows) {
      if (!r || r.internal || r.parentRunId || liveIds.has(r.runId)) continue;
      const files = [];
      for (const a of Array.isArray(r.artifacts) ? r.artifacts : []) if (a && a.path && files.length < 6) files.push(String(a.path).slice(0, 300));
      if (r.deliverable && r.deliverable.main && files.indexOf(r.deliverable.main) < 0 && files.length < 6) files.push(String(r.deliverable.main).slice(0, 300));
      let said = String(r.deliveryText || (r.deliverable && r.deliverable.summary) || '').replace(/\s+/g, ' ').trim();
      /* THE ROW'S OUTCOME (typed-outcomes, 2026-10-29), not its bare reason: a reply the provider cut is not 'done', a thrown run
         names no_terminal_outcome, and a stop reads in words ("reached the step limit"), never a raw reason code. A question
         the run asked shows as its result. */
      const oc = RunOutcome.ofRow(r);
      const state = (oc.outcome === 'succeeded' || oc.outcome === 'asked') ? 'done' : oc.outcome === 'stopped' ? 'stopped' : 'failed';
      // a conversational reply has no delivery note: its result line is the newest reply in that conversation (only
      // the newest finished run of a conversation is shown against it, so that is this run's own reply)
      if (!said && state === 'done' && r.streamId && !resultOf.has(r.streamId)) {
        resultOf.add(r.streamId);
        const turns = TurnMerge.shownRows(stationTurns(r.streamId, 6));
        for (let i = turns.length - 1; i >= 0; i--) if (turns[i].role === 'assistant') { said = turns[i].content.replace(/\s+/g, ' ').trim(); break; }
      }
      // (review 9.3) the outcome's TONE rides beside the three-state contract: the phone painted every unfinished run the failure red under
      // "Did not finish", a failure's own words, reading the state alone
      done.push({ runId: r.runId, agentId: r.agentId, state, outcome: oc.outcome, tone: RunOutcome.look(oc).tone, ...(oc.failureCode ? { failureCode: oc.failureCode } : {}),
        title: clip(flat(asSaid(r.sessionTitle || (r.title ? TurnKinds.runName(r) : ''))), 140), result: clip(said, 240),
        error: state === 'done' ? '' : clip(oc.outcome === 'failed' ? oc.failureCode : RunOutcome.line(oc), 80),
        startedAt: r.startedAt || null, endedAt: r.endedAt || null, usd: Number(r.usd) || 0, streamId: way(r.streamId), files });
      if (done.length >= o.limit) break;
    }
    return { at: now(), live, done };
  }

  function liveRemoteRuns() { return Array.from(remoteRuns, ([runId, r]) => ({ runId, agentId: r.agentId, startedAt: r.startedAt, source: 'remote' })); }

  return { status, threads, thread, seesStream, send, attach, halted, stop, stopDevice, files, fetchFile, routines, setRoutine, view, portrait, sprite, activity, liveRemoteRuns, recentRuns, _remoteRuns: remoteRuns };
}

module.exports = { makeRemoteHost };
