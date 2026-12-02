'use strict';
/* node test/save-over-cap.http.test.js — GH #207 on a real, hermetic sidecar: a station save that grew past the 16 MiB cap keeps advancing.

   #207 (v0.15.4): "Our main station save is 558 bytes shy of the 16 MiB cap. The run logs are still updating, but the main save hasn't
   advanced." The page names a row by reference only once IT has proved the station holds it, and its idle proving pass asks nothing while
   any run is live: on a busy station every session it had not reopened stayed inline, the save grew into the cap, and from there on POST
   /api/save answered every save 413. The station file froze on the last save under the cap, silently, while the run logs moved on.

   Reproduced here: a station whose transcript holds every row of 40 sessions; the page's save repeats them all inline.
     (a) the save of 30 sessions (under the cap) lands;
     (b) the save of all 40 (over the cap) lands: the station packs every row its transcript holds (sidecar/save-pack.js), the station file
         advances to it, it is far under the cap, and every stored history expands back, through the station's own rows route, to exactly
         the rows the page saved (RED before the fix: 413, the station file still holds (a));
     (c) a save over the cap whose bulk the transcript does NOT hold is still refused by name (413 tooLarge, with how far packing got) and
         the station file keeps the last save that landed: never a silent half-save.
   Hermetic: SidecarFixture (a scratch workspace and scratch APPDATA/LOCALAPPDATA/XDG), never a real profile. */
const fs = require('node:fs'), path = require('node:path');
const assert = require('node:assert/strict');
const A = require('./_assert.js');
const { SidecarFixture } = require('./helpers/sidecar-fixture.js');
const History = require('../sidecar/transcript-history.js');
const HistoryRef = require('../frontend/app/historyref.js');

const STREAMS = 40, ROWS = 120, BYTES = 3700, MiB = 1048576;
const hermeticEnv = () => {
  const env = {};
  for (const k of Object.keys(process.env)) if (/^(OPENROUTER|ANTHROPIC|OPENAI|GEMINI|GOOGLE_API|XAI|GROQ|MISTRAL|DEEPSEEK|TOGETHER|FIREWORKS|PERPLEXITY|CEREBRAS|KIMI|ELEVENLABS|STARNET_|SKYNET_)/i.test(k)) env[k] = '';
  return Object.assign(env, { SKYNET_SKILL_REVIEW: '0', SKYNET_SKILL_CURATOR: '0', SKYNET_THREAD_MINE: '0', SKYNET_AUX_BUDGET: '0', STARNET_LIVE_PRICES: '0', STARNET_CREDITS_URL: '', SKYNET_CREDITS_URL: '' });
};
const sid = i => 'ws_cap' + String(i).padStart(3, '0');
// deterministic prose-like text (no repetition a compressor or a dedupe could hide behind)
function words(n, seed) { let s = '', x = seed + 1; while (s.length < n) { x = (x * 1103515245 + 12345) & 0x7fffffff; s += 'w' + (x % 99991).toString(36) + ' '; } return s.slice(0, n); }

(async () => {
  const fixture = SidecarFixture.create({ prefix: 'starnet-save-cap-', timeoutMs: 60000, env: hermeticEnv() });
  try {
    // the station's transcript, on disk before it boots: every row of every session
    const io = History.makeSegmentedTranscriptIo({ fs, path, root: path.join(fixture.workspace, 'transcript-history-v2'), segmentBytes: 4 * MiB,
      recentPerStream: 1200, writeDurable: (_, file, data) => fs.writeFileSync(file, data) });
    const rowIds = new Map(Array.from({ length: STREAMS }, (_, s) => [sid(s), []]));
    let ts = 1764000000000;
    for (let r = 0; r < ROWS; r++) for (let s = 0; s < STREAMS; s++)
      rowIds.get(sid(s)).push(io.appendDurable({ streamId: sid(s), agentId: 'agent', role: r % 2 ? 'assistant' : 'user', kind: 'turn', taintKnown: true, ts: ++ts, content: words(BYTES, s * 1000 + r) }).rowId);
    await fixture.start();
    const rowsOf = async (streamId, ids) => {
      const got = await fixture.json('POST', '/api/transcript/rows', { streams: [{ streamId, rowIds: ids }] });
      assert.equal(got.status, 200, 'rows route: ' + got.text.slice(0, 200));
      return got.body.streams[0];
    };
    // the page's copy of each session: the turns the station serves (what a page holds after a read), some carrying page-only fields
    const workstreams = [];
    for (let s = 0; s < STREAMS; s++) {
      const ids = rowIds.get(sid(s)), turns = [];
      for (let at = 0; at < ids.length; at += 500) turns.push(...(await rowsOf(sid(s), ids.slice(at, at + 500))).turns);
      assert.equal(turns.length, ROWS, sid(s) + ': the station serves every row');
      workstreams.push({ id: sid(s), title: 'session ' + s, agentId: 'agent', conversationMode: 'direct', lane: 'active', kind: 'chat', createdAt: ts - 1e6, lastActiveAt: ts - s,
        history: turns.map((t, i) => i % 9 === 0 ? Object.assign({}, t, { typedText: t.content.slice(0, 40) }) : t), cost: { tokens: 0, usd: 0, calls: 0 } });
    }
    const envelope = (list, at, extra) => Object.assign({ schema: 'starnet.save', version: 7, updatedAt: at, agent: { id: 'agent', name: 'Agent 1234567', createdAt: 1763000000000 },
      workstreams: list, activeId: sid(0), generalId: sid(0), deletedIds: [], forgetIds: [] }, extra || {});
    const post = async doc => {
      const raw = JSON.stringify(doc);
      const r = await fixture.request('/api/save', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: raw });
      const text = await r.text();
      let body = null; try { body = JSON.parse(text); } catch (_) {}
      return { bytes: Buffer.byteLength(raw), status: r.status, body, text };
    };
    const stored = async () => (await fixture.json('GET', '/api/save')).body.save;

    // (a) the station as it was: under the cap, its save lands
    const a = await post(envelope(workstreams.slice(0, 30), Date.now()));
    assert.ok(a.bytes < 16 * MiB, '(a) is under the cap (' + (a.bytes / MiB).toFixed(2) + ' MiB)');
    assert.equal(a.status, 200); assert.equal(a.body.ok, true, '(a) lands: ' + a.text.slice(0, 200));
    assert.equal(a.body.stationPacked, undefined, '(a) needed no packing');
    const saveA = await stored();
    A.ok(saveA.workstreams.length === 30, '(a) a save under the cap lands as it was sent');

    // (b) more chats: the next save is over the cap
    const b = await post(envelope(workstreams, Date.now() + 1000, { _saveRevision: a.body.revision }));
    assert.ok(b.bytes > 16 * MiB, '(b) is over the cap (' + (b.bytes / MiB).toFixed(2) + ' MiB)');
    A.ok(b.status === 200 && b.body && b.body.ok === true, '(b) a save over the cap whose rows the transcript holds LANDS (got ' + b.status + ' ' + b.text.slice(0, 200) + ')');
    assert.deepEqual(b.body.stationPacked && [b.body.stationPacked.rows, b.body.stationPacked.sessions], [STREAMS * ROWS, STREAMS], '(b) the reply says the station packed every row of every session');
    const saveB = await stored();
    A.ok(saveB.updatedAt !== saveA.updatedAt && saveB.workstreams.length === STREAMS, '(b) the station file advanced to it (all ' + saveB.workstreams.length + ' sessions)');
    const onDisk = Buffer.byteLength(JSON.stringify(saveB));
    A.ok(onDisk < 2 * MiB, '(b) and is far under the cap (' + (onDisk / MiB).toFixed(2) + ' MiB on disk, from ' + (b.bytes / MiB).toFixed(2) + ' MiB sent)');
    let exact = 0;
    for (const w of saveB.workstreams) {
      const ex = await HistoryRef.expand(w.history, { streamId: w.id, fetchRows: rowsOf });
      if (ex.complete !== false && JSON.stringify(ex.rows) === JSON.stringify(workstreams.find(x => x.id === w.id).history)) exact++;
    }
    A.ok(exact === STREAMS, '(b) every stored history expands, through the station rows route, to exactly the rows the page saved (' + exact + '/' + STREAMS + ')');

    // (c) over the cap with bulk the transcript does not hold (rows with no row id: nothing is matched by content): refused by name
    const legacy = Array.from({ length: 4600 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: words(BYTES, 777000 + i), ts: 1600000000000 + i }));
    const c = await post(envelope(workstreams.concat([{ id: 'ws_legacy', title: 'old', agentId: 'agent', conversationMode: 'direct', lane: 'active', kind: 'chat', createdAt: 1, lastActiveAt: 1, history: legacy }]),
      Date.now() + 2000, { _saveRevision: b.body.revision }));
    assert.ok(c.bytes > 16 * MiB, '(c) is over the cap');
    A.ok(c.status === 413 && c.body && c.body.tooLarge === true && /16 MiB/.test(c.body.error), '(c) a save still over the cap after packing is refused by name (' + c.status + ' ' + c.text.slice(0, 160) + ')');
    A.ok(c.body && c.body.stationPacked && c.body.stationPacked.rows === STREAMS * ROWS && c.body.stationPacked.bytes > 16 * MiB, '(c) and says how far packing got (' + JSON.stringify(c.body && c.body.stationPacked) + ')');
    const saveC = await stored();
    A.ok(saveC.updatedAt === saveB.updatedAt && saveC.workstreams.length === STREAMS, '(c) the station file keeps the last save that landed (no half-save)');
  } finally {
    await fixture.dispose();
  }
  A.report('save-over-cap http (GH #207: a save over the 16 MiB cap keeps advancing; a save that cannot is refused by name)');
})().catch(e => { console.error(e); process.exit(1); });
