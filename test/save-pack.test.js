'use strict';
/* node test/save-pack.test.js — GH #207: the station packs a save that came in over the cap (sidecar/save-pack.js).

   The station names, by reference, exactly the rows the page would have named had it proved them itself: every inline, sealable row whose
   copy in the station's transcript (the turns POST /api/transcript/rows answers) it equals field for field, page-only fields kept as residue.
   Pinned here over the REAL transcript store and the REAL rows route (test/helpers/seal-rig.js), against the page's own HistoryRef:
     · what it packs expands back (HistoryRef.expand through the rows route) to exactly the rows the page saved, every session;
     · what it cannot prove stays inline, in place: a row the transcript does not hold, a drifted row, a row with no row id, a local note,
       a group chat, a session id the route cannot take; the input envelope is never mutated;
     · the biggest sessions go first and a deadline stops it with what it packed still valid; a reader that throws packs nothing more
       and loses nothing;
     · it packs what the page packs: a session the page sealed and packed itself is byte-identical to the station's packing of it. */
const assert = require('node:assert/strict');
const A = require('./_assert.js');
const Rig = require('./helpers/seal-rig.js');
const Store = require('../sidecar/transcriptstore.js'), History = require('../sidecar/transcript-history.js');
const HistoryRef = require('../frontend/app/historyref.js');
const SavePack = require('../sidecar/save-pack.js');

const clone = v => JSON.parse(JSON.stringify(v));
const sid = i => 'p' + String(i).padStart(3, '0');

function station(streams, rowsPer) {
  const io = History.makeMemoryTranscriptIo({ clock: { now: () => 1 } }), live = new Set(), store = Store.makeTranscriptStore({ io, live, deletedAt: () => 0 });
  let ts = 1700000000000;
  const ids = new Map(streams.map(s => [s, []]));
  for (let r = 0; r < 64; r++) for (let i = 0; i < streams.length; i++) if (r < rowsPer(i)) ids.get(streams[i]).push(io.appendDurable({ streamId: streams[i], agentId: 'agent', role: r % 2 ? 'assistant' : 'user', kind: 'turn', taintKnown: true, ts: ++ts, content: 'row ' + r + ' of ' + streams[i] + ' '.repeat(r % 7) }).rowId);
  const routes = Rig.routes({ store, live });
  // the host's binding (sidecar/index.js packOverCapSave): the rows-by-id read and the display projection the rows route answers
  const calls = [];
  const readBatch = asks => { calls.push(asks); return store.rowsByIdsBatch(asks).map((one, i) => ({ turns: routes.transcriptProjection(asks[i].streamId, one.rows).turns, missing: one.missing, retracted: one.retracted, forgotten: one.forgotten })); };
  const fetchRows = async (streamId, rowIds) => { const res = { code: 0, body: null }; await routes.handleTranscriptRows({ body: JSON.stringify({ streams: [{ streamId, rowIds }] }) }, res); return res.body.streams[0]; };
  const turnsOf = async s => (await fetchRows(s, ids.get(s))).turns;   // the page's copy after a read: the turns the rows route answers
  return { store, routes, readBatch, turnsOf, fetchRows, calls };
}
const record = (id, history, extra) => Object.assign({ id, title: 'T ' + id, agentId: 'agent', kind: 'chat', lane: 'active', history, createdAt: 1, lastActiveAt: 1 }, extra || {});
const envelope = list => ({ schema: 'starnet.save', version: 7, updatedAt: 5, agent: { id: 'agent', createdAt: 1 }, workstreams: list, activeId: list[0].id, generalId: list[0].id });
const inlineRows = w => w.history.filter(el => !HistoryRef.isRef(el)).length;

(async () => {
  const run = async (name, fn) => { try { await fn(); A.ok(true, name); } catch (e) { A.ok(false, name + ' — ' + String(e && e.stack || e).split('\n').slice(0, 5).join(' | ')); } };
  const streams = Array.from({ length: 12 }, (_, i) => sid(i));
  const st = station(streams, i => 10 + i * 3);
  const turns = new Map();
  for (const s of streams) turns.set(s, await st.turnsOf(s));
  assert.equal(turns.get(sid(11)).length, 43, 'fixture: the station serves every row of the longest session');

  await run('it packs every provable row, and each stored history expands back to exactly the rows the page saved', async () => {
    const recs = streams.map(s => record(s, clone(turns.get(s)).map((t, i) => i % 4 === 0 ? Object.assign(t, { typedText: 'typed ' + i, attachments: [{ path: 'a' + i + '.png' }] }) : t)));
    const doc = envelope(recs), frozen = JSON.stringify(doc);
    const out = SavePack.packSave(doc, { readBatch: st.readBatch });
    assert.equal(JSON.stringify(doc), frozen, 'the envelope it was handed is not mutated');
    assert.equal(out.complete, true);
    assert.equal(out.packedRows, recs.reduce((n, w) => n + w.history.length, 0), 'every row is named by reference');
    assert.equal(out.streams, streams.length);
    assert.ok(JSON.stringify(out.doc).length < frozen.length / 5, 'the packed save is a fraction of the inline one (' + JSON.stringify(out.doc).length + ' of ' + frozen.length + ' bytes)');
    for (const w of out.doc.workstreams) {
      assert.ok(w.history.every(HistoryRef.isRef), w.id + ' holds only references');
      const ex = await HistoryRef.expand(clone(w.history), { streamId: w.id, fetchRows: st.fetchRows });
      assert.deepEqual(ex.rows, recs.find(r => r.id === w.id).history, w.id + ' expands to exactly the page rows (residue included)');
    }
    assert.ok(st.calls.every(c => c.length <= SavePack.MAX_STREAMS && c.reduce((n, a) => n + a.rowIds.length, 0) <= SavePack.MAX_IDS), 'every read stays within the rows route bounds');
  });

  await run('what it cannot prove stays inline, in place: an unknown row, a drifted row, no row id, a local note, a group chat, a session id the route cannot take', async () => {
    const t0 = clone(turns.get(sid(0)));
    const unknown = { streamId: sid(0), agentId: 'agent', role: 'assistant', kind: 'turn', taintKnown: true, ts: 9, content: 'a reply the station never kept', rowId: 987654 };
    const drifted = Object.assign(clone(t0[3]), { content: t0[3].content + ' (edited on the page)' });
    const legacy = { role: 'user', content: 'legacy row, no id', ts: 6 };
    const note = { role: 'system', sys: true, content: 'a local note' };
    const history = t0.slice(0, 3).concat([unknown, drifted, legacy, note], t0.slice(4));
    const recs = [record(sid(0), history), record(sid(1), clone(turns.get(sid(1))), { conversationMode: 'group' }), record('weird:id', clone(turns.get(sid(2))).map(t => Object.assign(t, { streamId: 'weird:id' })))];
    const out = SavePack.packSave(envelope(recs), { readBatch: st.readBatch });
    const h = out.doc.workstreams[0].history;
    assert.deepEqual(h.filter(el => !HistoryRef.isRef(el)), [unknown, drifted, legacy, note], 'exactly the four unprovable rows stay inline');
    const ex = await HistoryRef.expand(clone(h), { streamId: sid(0), fetchRows: st.fetchRows });
    assert.deepEqual(ex.rows, history, 'in place: the history expands to the very rows, in order');
    assert.equal(out.doc.workstreams[1], recs[1], 'a group chat is the same object');
    assert.equal(out.doc.workstreams[2], recs[2], 'a session the route cannot take is the same object');
  });

  await run('biggest sessions first; a deadline stops it with what it packed valid; a throwing reader packs nothing more and loses nothing', async () => {
    // 60 sessions: more than one read (<= 50 sessions a read); sessions 50-59 hold the most rows
    const many = Array.from({ length: 60 }, (_, i) => 'm' + String(i).padStart(3, '0'));
    const big = station(many, i => 2 + Math.floor(i / 10));
    const bigTurns = new Map();
    for (const s of many) bigTurns.set(s, await big.turnsOf(s));
    const recsMany = many.map(s => record(s, clone(bigTurns.get(s))));
    let clock = 0;
    const out = SavePack.packSave(envelope(recsMany), { readBatch: asks => { clock += 10; return big.readBatch(asks); }, now: () => clock, deadlineAt: 5 });
    assert.equal(out.complete, false, 'stopped by the deadline');
    assert.equal(big.calls.length, 1, 'one read before the deadline');
    assert.deepEqual(big.calls[0].slice(0, 10).map(a => a.streamId).sort(), many.slice(50).sort(), 'the biggest sessions were asked first');
    const changed = out.doc.workstreams.filter((w, i) => w !== recsMany[i]);
    assert.equal(changed.length, 50, 'the sessions of that read are packed, the rest are the same objects');
    assert.ok(changed.every(w => inlineRows(w) === 0), 'what it packed is whole');
    for (const w of changed) assert.deepEqual((await HistoryRef.expand(clone(w.history), { streamId: w.id, fetchRows: big.fetchRows })).rows, bigTurns.get(w.id));
    const recs = streams.map(s => record(s, clone(turns.get(s))));
    const boom = SavePack.packSave(envelope(recs), { readBatch: () => { throw new Error('disk gone'); } });
    assert.equal(boom.complete, false); assert.equal(boom.packedRows, 0);
    assert.equal(boom.doc.workstreams.every((w, i) => w === recs[i]), true, 'nothing changed');
  });

  await run('it packs what the page packs: a session the page sealed itself is byte-identical to the station packing of it', async () => {
    const rows = clone(turns.get(sid(5))).map((t, i) => i === 2 ? Object.assign(t, { stopNote: 'stopped' }) : t);
    const seals = new Map(turns.get(sid(5)).map(t => [HistoryRef.keyOf(sid(5), t.rowId), HistoryRef.snapshotOf(t)]));
    const byPage = HistoryRef.pack(rows, { streamId: sid(5), seal: seals });
    const byStation = SavePack.packSave(envelope([record(sid(5), rows)]), { readBatch: st.readBatch }).doc.workstreams[0].history;
    assert.equal(JSON.stringify(byStation), JSON.stringify(byPage));
    const again = SavePack.packSave(envelope([record(sid(5), byStation)]), { readBatch: st.readBatch });
    assert.equal(again.packedRows, 0, 'an already packed history is left as it is'); assert.equal(again.streams, 0);
  });

  A.report('save-pack (GH #207: the station packs an over-cap save from its own transcript)');
})().catch(e => { console.error(e); process.exit(1); });
