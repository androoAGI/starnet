/* sidecar/save-pack.js — the station packs a save that came in over the station file's cap (GH #207).

   A v7 save names a run of rows the transcript holds instead of repeating them (frontend/app/historyref.js), but only for rows the
   PAGE has proved: its seals are page memory, filled by the reads it makes and by its idle seal sweep, and that sweep asks nothing
   while any run is live. On a busy station (routines, delegated work: some run is always live) the sweep never runs, every session
   the page has not reopened stays inline, and the save grows into the 16 MiB cap. From then on every save was refused with a 413 and
   the station file stopped advancing (#207: "558 bytes shy of the 16 MiB cap ... the main save hasn't advanced").

   The station holds the very proof the page is missing: its own transcript. packSave() lays the station's copy of every inline,
   sealable row beside it, by the SAME rule the page packs by (HistoryRef.pack over seals = the turns POST /api/transcript/rows
   answers, field-for-field equal, page-only fields kept as residue), so what it writes is exactly what the page would have written had
   it proved those rows itself, and expands back to the same rows on the next read. A row the transcript does not hold, or holds
   differently, is not packed: it stays inline, the save gets no lossier. Nothing here ever drops or rewrites a row.

     packSave(doc, { readBatch, deadlineAt?, now? }) -> { doc, packedRows, streams, complete }   (now: the host's clock, injected; no now = no deadline)
       doc        the save envelope (never mutated: changed sessions are copies, the rest are the same objects)
       readBatch  (asks: [{ streamId, rowIds }]) -> [{ turns, missing?, retracted?, forgotten? }] in the order asked, synchronous, may throw;
                  the host binds it to the transcript store's rows-by-id read and the display projection (the turns the rows route
                  answers). At most MAX_STREAMS streams and MAX_IDS ids a call.
       packedRows how many inline rows are now named by reference; streams: how many sessions changed
       complete   false when the deadline or a failed read stopped it early (what it packed before is still valid)

   Biggest sessions first (by inline sealable rows), so a deadline still buys the most bytes. Pure apart from readBatch. */
'use strict';
const HistoryRef = require('../frontend/app/historyref.js');
const { note: failNote } = require('./failopen.js');

const MAX_IDS = HistoryRef.MAX_IDS;   // 1000: the rows route's own bound
const MAX_STREAMS = 50;
const MAX_ROUNDS = 8;                 // a budgeted read answers part of its ids: ask again for only the rest, until a round adds nothing
const STREAM_ID = /^[A-Za-z0-9_-]{1,64}$/;
const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);

// the inline rows of one session the page could pack if it held their seals (HistoryRef.sealable), each id once
function candidatesOf(w) {
  if (!isObj(w) || w.conversationMode === 'group' || !Array.isArray(w.history) || !STREAM_ID.test(String(w.id || ''))) return [];
  const ids = [], seen = new Set();
  for (const el of w.history) {
    if (HistoryRef.isRef(el) || HistoryRef.isStub(el) || !HistoryRef.sealable(el, w.id) || seen.has(el.rowId)) continue;
    seen.add(el.rowId); ids.push(el.rowId);
  }
  return ids;
}

function packSave(doc, deps) {
  const o = deps || {};
  const out = { doc, packedRows: 0, streams: 0, complete: true };
  if (!isObj(doc) || !Array.isArray(doc.workstreams) || typeof o.readBatch !== 'function') return out;
  const late = () => typeof o.now === 'function' && Number.isFinite(o.deadlineAt) && o.now() > o.deadlineAt;
  const work = [];
  doc.workstreams.forEach((w, index) => { const ids = candidatesOf(w); if (ids.length) work.push({ index, w, ids }); });
  work.sort((a, b) => b.ids.length - a.ids.length);
  const list = doc.workstreams.slice();
  let changed = false;
  // sessions in groups the rows route takes in one call (<= MAX_STREAMS sessions, <= MAX_IDS ids); a bigger session is read alone, in chunks
  for (let at = 0; at < work.length;) {
    if (late()) { out.complete = false; break; }
    const group = [];
    let ids = 0;
    while (at < work.length && group.length < MAX_STREAMS && (group.length === 0 || ids + work[at].ids.length <= MAX_IDS)) { group.push(work[at]); ids += work[at].ids.length; at++; }
    const seals = group.map(() => new Map());
    let pending = group.map(g => g.ids.slice());
    try {
      for (let round = 0; round < MAX_ROUNDS && pending.some(p => p.length); round++) {
        if (late()) { out.complete = false; break; }
        let progress = 0;
        // one call per MAX_IDS slice of what is still pending, the sessions of this group together
        const slices = [];
        pending.forEach((p, i) => { for (let k = 0; k < p.length; k += MAX_IDS) slices.push({ i, rowIds: p.slice(k, k + MAX_IDS) }); });
        for (let s = 0; s < slices.length;) {
          const call = [];
          let n = 0;
          while (s < slices.length && call.length < MAX_STREAMS && (call.length === 0 || n + slices[s].rowIds.length <= MAX_IDS)) { call.push(slices[s]); n += slices[s].rowIds.length; s++; }
          const reply = o.readBatch(call.map(c => ({ streamId: group[c.i].w.id, rowIds: c.rowIds })));
          if (!Array.isArray(reply) || reply.length !== call.length) throw new Error('the rows read answered ' + (Array.isArray(reply) ? reply.length : typeof reply) + ' streams for ' + call.length);
          call.forEach((c, k) => {
            const one = reply[k], streamId = group[c.i].w.id, asked = new Set(c.rowIds);
            for (const turn of (one && Array.isArray(one.turns) ? one.turns : [])) {
              if (!isObj(turn) || !asked.has(turn.rowId) || (turn.streamId && turn.streamId !== streamId)) continue;
              const key = HistoryRef.keyOf(streamId, turn.rowId);
              if (seals[c.i].has(key)) continue;
              const snap = HistoryRef.snapshotOf(turn);
              if (snap) { seals[c.i].set(key, snap); progress++; }
            }
            // an undone or forgotten row is answered without a turn: never sealed, it stays inline (the page's own reads settle it)
          });
        }
        pending = pending.map((p, i) => p.filter(id => !seals[i].has(HistoryRef.keyOf(group[i].w.id, id))));
        if (!progress) break;
      }
    } catch (e) { failNote('save.pack.read', e); out.complete = false; }
    group.forEach((g, i) => {
      if (!seals[i].size) return;
      const packed = HistoryRef.pack(g.w.history, { streamId: g.w.id, seal: seals[i] });
      const left = candidatesOf({ id: g.w.id, history: packed, conversationMode: g.w.conversationMode }).length;
      const n = g.ids.length - left;
      if (n <= 0) return;
      list[g.index] = Object.assign({}, g.w, { history: packed });
      out.packedRows += n; out.streams++; changed = true;
    });
    if (!out.complete) break;
  }
  if (changed) out.doc = Object.assign({}, doc, { workstreams: list });
  return out;
}

/* overCapSave(body, { transcriptStore, transcriptProjection, now, budgetMs? }) — what POST /api/save does with a body over the station
   file's cap (sidecar/index.js handleSaveWrite): packSave() bound to the station's transcript store and its display projection (the
   turns the rows route answers), bounded in time. What it packed before the deadline is valid on its own; a save still over the cap is
   refused by name, as before.
   -> { doc, packed: { rows, sessions, bytes } } when the packed save fits the cap, else { refused: the named 413 body, with how far it got } */
const SAVE_PACK_MS = 6000;
function overCapSave(body, { transcriptStore, transcriptProjection, now, budgetMs = SAVE_PACK_MS, log = console.log }) {
  const SaveWire = require('./save-wire.js');
  const t0 = typeof now === 'function' ? now() : NaN;   // the host's clock (injected: lint-determinism); none = no deadline
  const out = packSave(body, { now, deadlineAt: t0 + budgetMs, readBatch: asks => transcriptStore.rowsByIdsBatch(asks).map((one, i) => ({
    turns: transcriptProjection(asks[i].streamId, one.rows).turns, missing: one.missing, retracted: one.retracted, forgotten: one.forgotten })) });
  const bytes = Buffer.byteLength(JSON.stringify(out.doc), 'utf8');
  log('[save] an over-cap save: the station packed ' + out.packedRows + ' row(s) of ' + out.streams + ' session(s) its transcript holds in ' + (Number.isFinite(t0) ? now() - t0 : '?') + ' ms'
    + (out.complete ? '' : ' (stopped early)') + ', ' + bytes + ' bytes: ' + (bytes > SaveWire.SAVE_BODY_MAX ? 'still over the cap, refused' : 'taken'));
  if (bytes > SaveWire.SAVE_BODY_MAX) return { refused: SaveWire.tooLargeReply({ rows: out.packedRows, bytes }) };
  return { doc: out.doc, packed: { rows: out.packedRows, sessions: out.streams, bytes } };
}

module.exports = { packSave, overCapSave, candidatesOf, MAX_IDS, MAX_STREAMS };
