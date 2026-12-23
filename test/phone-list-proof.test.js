'use strict';
/* node test/phone-list-proof.test.js: what a phone's chat list says and which chats it opens (0.17.0 review, 12-23).
   The real host (sidecar/remote/host.js) over the real transcript store; the segmented one on disk where the cost of a list matters.
     B  the list quotes a line only when the station answers for it: an undone message never comes back, however the save kept its row
     C  one row the station does not hold never holds up a chat: a phone's message and the desk both go on
     D  every chat has its line and every chat is listed, not the newest few, and a list reads a bounded part of the disk
     E  a chat the desk keeps to itself is neither opened nor sent to from a phone, and ACTIVITY gives no way into it */
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
const A = require('./_assert.js');
const rig = require('./helpers/chat-rig.js');
const { makeTranscriptStore } = require('../sidecar/transcriptstore.js');
const { makeMemoryTranscriptIo, makeSegmentedTranscriptIo } = require('../sidecar/transcript-history.js');
const { makeRemoteHost } = require('../sidecar/remote/host.js');
const Dual = require('../sidecar/turn-dual.js');
const HistoryRef = require('../frontend/app/historyref.js');
const Kinds = require('../frontend/app/turnkinds.js');
const Steer = require('../frontend/app/steering-message.js');

const T0 = Date.UTC(2026, 11, 20), turnOf = n => Kinds.runTurnId('run-0000-' + n), copy = v => JSON.parse(JSON.stringify(v));
function station(merge, io, more) {
  const live = new Set(), dual = Dual.make({ now: () => T0, hash: t => crypto.createHash('sha256').update(t).digest('hex'), env: k => (k === 'STARNET_TURNID_MERGE' ? merge : undefined) });
  const store = makeTranscriptStore(Object.assign({ io: io || makeMemoryTranscriptIo(), clock: { now: () => T0 + 9e6 }, live: () => live, pick: dual.pick }, more));
  const write = (streamId, role, content, x) => copy(store.append(Object.assign({ streamId, agentId: 'agent', role, content }, x)));
  const turn = (streamId, n, q, a) => { const b = { turnId: turnOf(n), sourceRunId: 'run-0000-' + n, kind: 'turn' }, at = T0 + n * 60000;
    return [write(streamId, 'user', q, Object.assign({ ts: at, directive: true }, b)), write(streamId, 'assistant', a, Object.assign({ ts: at + 1000 }, b))]; };
  const undo = (streamId, n) => { const r = store.retract({ streamId, agentId: 'agent', turnId: turnOf(n), reason: 'undo' }); if (r.state !== 'done') throw new Error(JSON.stringify(r)); };
  const ran = [];
  const host = (desks, x) => makeRemoteHost(Object.assign({ now: () => 1e13, newId: () => 'phone-run-' + (ran.length + 1), broadcast() {}, roster: () => [{ agentId: 'agent', name: 'NOVA' }], liveRuns: () => [], deskSessions: () => copy(desks()),
    transcript: store, turnDual: dual, turnProjection: (c, rows) => dual.project(c, rows, { liveRunIds: live }), credentials: () => ({ ok: true, model: 'm', provider: 'p', system: '' }), classify: () => false,
    runOnce: async o => { ran.push({ streamId: o.streamId, said: o.messages.map(m => m.content) }); return { text: '', outcome: 'succeeded' }; } }, x));
  return { store, live, write, turn, undo, host, ran };
}
const chat = (id, history, more) => Object.assign({ id, agentId: 'agent', title: 'Chat ' + id, history, lastActiveAt: T0 }, more);
const packed = (st, id, rows) => HistoryRef.pack(rows, { streamId: id, seal: new Map(st.store.view('display', id, { limit: 200 }).map(r => [HistoryRef.keyOf(id, r.rowId), HistoryRef.snapshotOf(r)])) });
const linesOf = async (host, o) => (await host.threads(Object.assign({ limit: 300 }, o))).map(r => [r.streamId, r.preview]);
const no = async fn => { try { const r = await fn(); return r && r.ok === false ? r.error : r; } catch (e) { return e.message; } };

(async () => {
  // ---- B ----
  const note = (words, more) => Object.assign({ role: 'system', sys: true, steerEcho: true, content: '[steering] ' + words, sourceRunId: 'run-0000-2', ts: T0 + 120500 }, more);
  const without = (row, ...keys) => { const r = Object.assign({}, row); for (const k of keys) delete r[k]; return r; };
  const LEFT = {   // the save still holds the undone turn 2, each time in another shape
    'its rows, each with the station\'s id': ([q, a]) => [q, a],
    'the question before the station gave it an id': ([q, a]) => [without(q, 'rowId'), a],
    'a second copy of the question, by run and words': ([q, a]) => [q, a, { role: 'user', content: q.content, sourceRunId: q.sourceRunId, ts: q.ts + 1 }],
    'plain words': ([q, a]) => [{ role: 'user', content: q.content, ts: q.ts }, { role: 'assistant', content: a.content, ts: a.ts }],
    'the question under another chat\'s name': ([q]) => [Object.assign({}, q, { streamId: 'zz' })],
    'the question whose id the station disowned': ([q]) => [Object.assign({}, q, { idFrom: 'collision' })],
    'a note with the station\'s id': (_t, steer) => [note('GONE note', { rowId: steer.rowId, streamId: 's' })],
    'a note known by its run alone': () => [note('GONE note')],
    'a note inside the reply': ([, a]) => [without(Object.assign({}, a, { content: 'x\n[steering] GONE note\ny' }), 'rowId')]
  };
  for (const merge of ['id', 'legacy']) for (const [shape, left] of Object.entries(LEFT)) {
    const st = station(merge), kept = st.turn('s', 1, 'keep q', 'keep a'), gone = st.turn('s', 2, 'GONE q', 'GONE a');
    const steer = st.write('s', 'system', Steer.encode({ text: 'GONE note', id: 'n1' }), { ts: T0 + 120500, kind: 'steer', turnId: turnOf(2), sourceRunId: 'run-0000-2' });
    const host = st.host(() => [chat('s', [...kept, ...left(gone, steer)])]);
    A.ok(/^GONE/.test((await linesOf(host))[0][1]), merge + ' · ' + shape + ': before the undo the list quotes that turn');
    st.undo('s', 2);
    A.eq(await linesOf(host), [['s', 'keep q']], merge + ' · ' + shape + ': after it the list quotes the turn before, though the same list had the line a moment ago');
  }
  {
    const st = station('id'), kept = st.turn('s', 1, 'station words', 'a');
    A.eq(await linesOf(st.host(() => [chat('s', [...kept, { role: 'user', content: 'words nobody can prove', ts: T0 + 9e5 }, note('read by a run that is here', { sourceRunId: 'run-0000-1' })]), chat('old', [{ role: 'user', content: 'only the desk has this', ts: T0 }])])),
      [['old', 'only the desk has this'], ['s', 'read by a run that is here']].sort((a, b) => (a[0] === 's' ? -1 : 1)), 'a note whose run is here is quoted, words without proof are not, and a chat the station never recorded still has its line');
    // a /branch copies the rows with the name of the chat they came from: they are asked about there
    const br = station('id'), one = br.turn('src', 1, 'first', 'a'), two = br.turn('src', 2, 'second', 'b'), copyOf = r => Object.assign({}, r, { streamId: 'src' });
    const brHost = br.host(() => [chat('branch', [...one, ...two].map(copyOf)), chat('src', [...one, ...two])]), at = async () => new Map(await linesOf(brHost)).get('branch');
    A.eq(await at(), 'second', 'a branched chat has its line before anything is written in it');
    br.undo('src', 2);
    A.eq(await at(), 'first', 'and never one the first chat took back');
    let forget = false; const st2 = station('id', null, { deletedAt: id => (forget && id === 's' ? T0 + 3e5 : 0) });
    st2.turn('s', 1, 'said before', 'a'); const host = st2.host(() => []);
    A.eq(await linesOf(host), [['s', 'said before']], 'a chat only the station has is listed with its line');
    forget = true;
    A.eq(await linesOf(host), [], 'and once it is deleted the kept line goes with it');
  }

  // ---- C ----
  for (const merge of ['id', 'legacy']) {
    const st = station(merge), other = st.turn('other', 7, 'of another chat', 'x')[0], [q, a] = st.turn('s', 1, 'ask', 'answer');
    const rows = [q, { role: 'user', content: 'DAMAGED', rowId: 999999, ts: T0 + 60500 }, Object.assign({}, other, { streamId: 's' }), a], host = st.host(() => [chat('s', rows)]);
    const r = await host.send({ agentId: 'agent', streamId: 's', text: 'go on', deviceId: 'd' }); await rig.settle();
    A.ok(r && r.runId, merge + ': a phone\'s message goes into a chat with a damaged row: ' + JSON.stringify(r));
    A.eq(st.ran.map(x => x.said), [['ask', 'answer', 'go on']], merge + ': and the model gets the chat without that row, once');
    // the desk's own page over the same station: the chat takes the station's newer rows, a message, and it opens again
    const desk = rig.makeStation({ env: k => (k === 'STARNET_TURNID_MERGE' ? merge : undefined) }), page = await rig.open({ station: desk }), w = page.chat('Budget', 'agent'), away = page.chat('Other', 'mira');
    await page.go(away); w.history.splice(1, 0, { role: 'user', content: 'a row nobody holds', rowId: 999999, ts: 5 });
    desk.write(w.id, 'user', 'from the phone'); desk.write(w.id, 'assistant', 'phone answer');
    await page.go(w); await page.send('next'); await rig.settle();
    A.eq(['hello', 'a row nobody holds', 'from the phone', 'phone answer', 'next'].filter(x => !page.lines().some(l => l.includes(x))), [], merge + ': the desk shows its own words and the phone\'s newer ones');
    A.eq(desk.runs.length, 1, merge + ': and its message is sent');
    A.eq(page.Workstreams.get(w.id).history.filter(x => x.rowId === 999999).length, 0, merge + ': the id that names nothing is not asked about again');
    await page.close();
  }

  // ---- D ----
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'phone-list-'));
  try {
    let reads = 0; const counted = Object.create(fs);
    counted.readFileSync = (file, ...rest) => { if (/segment-\d+\.jsonl$/.test(String(file))) reads++; return fs.readFileSync(file, ...rest); };
    const io = n => makeSegmentedTranscriptIo({ fs: counted, path, root: path.join(root, n), segmentBytes: 64 * 1024, cacheBytes: 0, sliceCacheBytes: 0, schedule() {} });
    const st = station('id', io('many')), desks = [];
    for (let i = 0; i < 130; i++) { const id = 'ws_' + i, rows = st.turn(id, i, 'question ' + i, 'answer ' + i + ' ' + 'x'.repeat(900)); desks.push(chat(id, packed(st, id, rows), { lastActiveAt: T0 + i })); }
    for (let i = 0; i < 130; i++) st.turn('cron-job-' + i, 200 + i, 'routine ' + i, 'done');   // newer than every chat, and no chat of a phone's
    for (let i = 0; i < 3; i++) st.turn('remote_agent_' + i, 400 + i, 'from the phone ' + i, 'ok');
    const host = st.host(() => desks);
    reads = 0; const first = await linesOf(host), cold = reads;
    A.eq(first.length, 133, 'every chat is listed, the newest routines take no place');
    A.eq(first.filter(([id, line]) => line !== (id.startsWith('ws_') ? 'question ' + id.slice(3) : 'from the phone ' + id.slice(13))), [], 'and each has its own last line, though the save only names its rows');
    A.ok(cold > 1 && cold <= 32, 'the first list reads each part of the record once: ' + cold);
    reads = 0; A.eq(await linesOf(host), first, 'the next list says the same');
    A.ok(reads <= 1, 'and reads nothing but the part being written: ' + reads);
    st.turn('ws_5', 500, 'and now this', 'ok'); st.undo('ws_7', 7);
    const next = new Map(await linesOf(host));
    A.eq([next.get('ws_5'), next.get('ws_7'), next.get('ws_9')], ['and now this', '', 'question 9'], 'a new message and an undo show in the next list, the others stand');
    // more conversations than one list may read: the rest come with the lists after it, and none is quoted before it was read
    const wide = station('id', makeSegmentedTranscriptIo({ fs: counted, path, root: path.join(root, 'wide'), segmentBytes: 1024, cacheBytes: 0, sliceCacheBytes: 0, schedule() {} }));
    for (let i = 0; i < 60; i++) wide.turn('remote_agent_' + i, i, 'wide ' + i, 'x'.repeat(1500));
    const far = wide.host(() => []); let counts = [];
    for (let i = 0; i < 6; i++) { reads = 0; const got = await linesOf(far); counts.push(got.filter(r => r[1]).length); A.eq(got.length, 60, 'every chat is listed'); A.ok(reads <= 24 + 8 + 24 * 2, 'a list never reads more than its share: ' + reads); }
    A.ok(counts[0] > 0 && counts[0] < counts[1] && counts[1] < counts[2] && counts[5] === 60, 'the older lines fill in list by list: ' + counts);
    for (const s of [st, wide]) if (s.store.close) s.store.close();
  } finally { try { fs.rmSync(root, { recursive: true, force: true }); } catch (_) { /* Windows still holds a handle */ } }

  // ---- E ----
  {
    const st = station('id'); let readable = true;
    ['g', 'ar', 'wk', 'helper', 'open', 'cron-1', 'remote_agent_x'].forEach((id, i) => st.turn(id, i + 1, 'words of ' + id, 'x'));
    const host = st.host(() => { if (!readable) throw new Error('unreadable'); return [chat('g', [], { conversationMode: 'group' }), chat('ar', [], { archived: true }), chat('wk', [], { worker: true }), chat('open', [])]; }, {
      workerThreadIds: () => ['helper'],
      runHistory: () => ['g', 'ar', 'wk', 'helper', 'open', 'cron-1'].map(id => ({ runId: 'r-' + id, streamId: id, agentId: 'agent', title: id, reason: 'done', outcome: 'succeeded', ts: T0 })) });
    for (const id of ['g', 'ar', 'wk', 'helper']) {
      A.eq(await no(() => host.thread({ streamId: id })), 'This chat cannot be opened from the phone. Open it on your computer.', id + ': not opened, in plain words');
      A.eq(await no(() => host.send({ agentId: 'agent', streamId: id, text: 'hi', deviceId: 'd' })), 'This chat cannot be opened from the phone. Open it on your computer. Nothing was sent', id + ': and nothing runs in it');
    }
    A.eq(st.ran, [], 'no run was started in any of them');
    for (const id of ['open', 'cron-1', 'remote_agent_x']) A.eq((await host.thread({ streamId: id })).map(r => r.content), ['words of ' + id, 'x'], id + ': opens as before');
    const act = await host.activity({ limit: 20 });
    A.eq(act.done.map(r => r.title + '>' + r.streamId), ['g>', 'ar>', 'wk>', 'helper>', 'open>open', 'cron-1>cron-1'], 'ACTIVITY still shows what ran and leads only into chats that open');
    readable = false;
    A.eq(await no(() => host.thread({ streamId: 'open' })), 'The station cannot read its saved chats right now', 'with the save unreadable a desk chat is not opened, for it may be one of those');
    A.eq((await host.thread({ streamId: 'remote_agent_x' })).length, 2, 'one the phone began itself still is');
  }
  A.report('phone-list-proof');
  process.exit(process.exitCode || 0);
})().catch(e => { console.error(e); process.exit(1); });
