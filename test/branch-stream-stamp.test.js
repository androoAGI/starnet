'use strict';
/* node test/branch-stream-stamp.test.js — a COMMS /branch never makes the new session ask the station about rows it never wrote.

   /branch (chat.js branchWorkstreamCommand) copies the source session's rows into a new session. A copied row that carries a rowId
   but no streamId reads, in the new session, as ONE OF ITS OWN numbered rows: the open asks the cached-row proof
   (POST /api/turn-identity/retractions) about it under the NEW session's id, the station has no such row in that session and cannot
   vouch (503 TRANSCRIPT_UNVOUCHED), and the page notes history-unavailable and holds every send, on every open. (A customer build,
   a dirty 0.15.3, showed it; this is the defensive fix.) The branch now stamps the SOURCE session's id on a copied row that has
   none, so the row is the source's row, as it is; a row that names its stream already is copied untouched.
   Through the real page read seam and the REAL transcript store behind the REAL route handlers (test/helpers/seal-rig.js), with the
   real branchWorkstreamCommand lifted from chat.js. Both trees. */
const A = require('./_assert.js');
const Rig = require('./helpers/seal-rig.js');
const Store = require('../sidecar/transcriptstore.js'), History = require('../sidecar/transcript-history.js');

const record = (id, history) => ({ id, title: 'session ' + id, agentId: 'agent', kind: 'chat', lane: 'active', history, runIds: [], createdAt: 1800000000000, lastActiveAt: 1800000000000, lastReadAt: 1800000000001 });
const slice = rec => ({ workstreams: [rec], activeId: rec.id, generalId: rec.id });

function station() {
  const io = History.makeMemoryTranscriptIo({ clock: { now: () => 1 } }), live = new Set();
  const store = Store.makeTranscriptStore({ io, live, deletedAt: () => 0 });
  let ts = 1700000000000;
  const put = (role, content) => io.appendDurable(Object.assign({ streamId: 'talk', agentId: 'agent', role, kind: 'turn', taintKnown: true, ts: ++ts, content },
    role === 'assistant' ? { sourceRunId: 'run-' + ts } : null));
  const rows = [put('user', 'question one'), put('assistant', 'answer one'), put('user', 'question two'), put('assistant', 'answer two')];
  return { rows, routes: Rig.routes({ store, live }) };
}

(async () => {
  for (const root of ['frontend/app']) {
    const t = root + ': ';
    const T = Rig.tree(root), st = station(), tp = Rig.transport(st.routes);
    // the source session as a page held it: rows numbered by the station, some of them WITHOUT a streamId (the shape that broke),
    // one naming its stream already
    const held = st.rows.map((r, i) => i === 1
      ? { streamId: 'talk', rowId: r.rowId, role: r.role, content: r.content, ts: r.ts }
      : { rowId: r.rowId, role: r.role, content: r.content, ts: r.ts });
    const p = Rig.page({ tree: T, tp, init: slice(record('talk', Rig.clone(held))) });
    A.eq(await p.load('talk'), true, t + 'fixture: the source session loads');
    const branch = A.fnBody(T.chat, 'function branchWorkstreamCommand(args)');
    A.ok(branch.length > 200 && branch.length < 3000, t + 'the real branchWorkstreamCommand is sliced on its own (' + branch.length + ' chars)');
    p.ctx.streamLabel = ws => (ws && ws.id) || '';
    require('node:vm').runInContext(branch + '\nthis.branchWorkstreamCommand = branchWorkstreamCommand;', p.ctx);
    const before = new Set(p.W.list ? p.W.list().map(ws => ws.id) : []);
    let made = null;
    const create = p.W.create;
    p.W.create = function () { made = create.apply(this, arguments); return made; };
    try { p.ctx.branchWorkstreamCommand('side quest'); } finally { p.W.create = create; }
    A.ok(made && made.id !== 'talk' && !before.has(made.id), t + 'the branch made a new session');
    const copied = made.history.filter(r => r && Number.isSafeInteger(r.rowId));
    A.eq(copied.length, held.length, t + 'every numbered row was copied');
    A.ok(copied.every(r => r.streamId === 'talk'), t + 'each copied row names the SOURCE session as its stream: ' + JSON.stringify(copied.map(r => r.streamId)));
    A.eq(copied.map(r => r.content), held.map(r => r.content), t + 'the rows themselves are the source\'s rows, in order');
    const src = p.W.get('talk').history.filter(r => r && Number.isSafeInteger(r.rowId));
    A.eq(src.map(r => r.streamId === undefined ? null : r.streamId), held.map(r => r.streamId === undefined ? null : r.streamId), t + 'the source session\'s own rows are not touched');

    // a GROUP's branch is a chat with its lead that holds everyone's replies: each says who said it (0.17 list). A plain branch's are untouched (above)
    const g = p.W.create('Group', { agentId: 'agent' }); g.conversationMode = 'group';
    g.history = [{ role: 'user', content: 'who counts?' }, { role: 'assistant', agentId: 'vesper', content: 'I count.' }, { role: 'assistant', agentId: 'agent', content: 'I lead.' }];
    p.ctx.activeWs = g; p.ctx.App = Object.assign({}, p.ctx.App, { agentName: id => (id === 'vesper' ? 'VESPER' : 'NOVA') });
    let of = null; p.W.create = function () { of = create.apply(this, arguments); return of; };
    try { p.ctx.branchWorkstreamCommand(''); } finally { p.W.create = create; }
    A.eq(of && of.history.map(r => r.content), ['who counts?', '**VESPER:** I count.', '**NOVA:** I lead.'], t + 'a branch of a group names the agent of every reply');

    // the open of the branch: no cached-row proof about rows the branch never wrote, no history-unavailable, a send admitted
    const asksBefore = tp.calls.filter(c => c.path === '/api/turn-identity/retractions').length;
    const loaded = await p.load(made.id);
    const asks = tp.calls.filter(c => c.path === '/api/turn-identity/retractions').slice(asksBefore);
    A.ok(!asks.some(c => c.body && c.body.streamId === made.id), t + 'the branch never asks the station about the copied rows as its own: ' + JSON.stringify(asks.map(c => c.body)));
    A.ok(!p.events().includes('history-unavailable'), t + 'no "history unavailable" on opening the branch (' + p.events().join(',') + ')');
    A.eq(loaded, true, t + 'the branch opens');
    let held503 = null;
    try { await p.api.ensureHistoryReady(made, new AbortController().signal); } catch (e) { held503 = e; }
    A.ok(!held503, t + 'a send in the branch is admitted, not held (' + (held503 && held503.message) + ')');
    A.ok(made.history.filter(r => r && Number.isSafeInteger(r.rowId)).length === held.length, t + 'and the branch keeps every copied row');
  }
  A.report('branch-stream-stamp');
})().catch(e => { A.ok(false, e && e.stack || String(e)); A.report('branch-stream-stamp'); });
