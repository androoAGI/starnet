/* node test/evidence-read-once.test.js: the owner evidence reads a long history once, not once per old request (12-24).
   Opening SYSTEM on a station with months of history stopped the whole station for 4 to 40 seconds: evidenceRows made one view
   per old request (up to sixty), and every view read and parsed the whole active segment again for its retract context. The same
   assembly runs with every message sent.
   GENUINE: the REAL segmented io and store on a temp folder through an fs that counts whole-file segment reads, and the REAL
   evidenceRows lifted out of sidecar/index.js. What must stay true: the rows are the ones a read per request gives, a write by
   anyone is seen, a retract counts at once, and bytes that could have changed within the same file clock tick are read again. */
'use strict';
const A = require('./_assert.js');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), vm = require('node:vm');
const Store = require('../sidecar/transcriptstore.js'), History = require('../sidecar/transcript-history.js'), Learning = require('../sidecar/trusted-learning.js');
const { sidecarFunctionSource } = require('./helpers/source.js');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'evidence-read-once-'));
let reads = 0, clock = 1000;
const isSegment = f => typeof f === 'string' && /segment-\d+\.jsonl$/.test(f);
const counted = Object.assign({}, fs, { readFileSync(f, ...rest) { if (isSegment(f)) reads++; return fs.readFileSync(f, ...rest); } });
const open = () => History.makeSegmentedTranscriptIo({ fs: counted, path, root, segmentBytes: 64 * 1024, now: () => clock });
const io = open(), runs = [], briefs = [];
const store = Store.makeTranscriptStore({ io, clock: { now: () => 100 }, ramPerStream: 2, ramMax: 3,
  runOf: id => runs.find(row => row.runId === id), quotedMaterial: Learning.quotedMaterial });
const say = (role, runId, streamId, content) => store.appendStrict({ role, kind: 'turn', directive: role === 'user', sourceRunId: runId, streamId, agentId: 'agent', content, taint: null });
const segments = () => fs.readdirSync(root, { recursive: true }).map(String).filter(n => /segment-\d+\.jsonl$/.test(n)).sort();
try {
  for (let i = 0; i < 40; i++) {
    const runId = 'old-' + i, streamId = 's' + (i % 3);
    runs.push({ runId, streamId, agentId: 'agent', ownerDirective: true, internal: false });
    say('user', runId, streamId, 'request number ' + i); say('assistant', runId, streamId, 'answer ' + i + ' ' + 'x'.repeat(6000));
    briefs.push({ id: 'tb_' + runId, originalRunId: runId, agentId: 'agent', streamId, originalDirective: 'request number ' + i });
  }
  A.ok(segments().length >= 3, 'the fixture spans several segments (' + segments().length + ')');
  const sandbox = { Map, Set, transcriptStore: store, runView: (name, r) => r, runStore: { all: () => runs }, taskBriefStore: { list: () => briefs }, failNote(tag, error) { throw error; } };
  vm.createContext(sandbox); vm.runInContext(sidecarFunctionSource('evidenceRows'), sandbox);
  const evidence = () => { reads = 0; const rows = sandbox.evidenceRows({}).transcript; return { rows, reads, ids: rows.map(r => r.rowId).sort((a, b) => a - b).join() }; };
  clock += 1000;
  const first = evidence();
  A.eq(first.rows.filter(r => /^request number/.test(r.content)).length, 40, 'every old request is found');
  A.ok(first.reads <= segments().length + 1, 'the first look reads each segment at most once and the active one for the proof (' + first.reads + ' reads of ' + segments().length + ' segments)');
  clock += 1000; evidence(); clock += 1000;
  const again = evidence();
  A.eq(again.reads, 0, 'nothing changed: the next look reads no segment');
  A.eq(again.ids, first.ids, 'and gives the same rows');
  const each = briefs.flatMap(b => store.view('owner-evidence', b.streamId, { sourceRunId: b.originalRunId, limit: 5000 }));
  const together = store.view('owner-evidence', null, { runs: briefs.map(b => ({ streamId: b.streamId, runId: b.originalRunId })) });
  A.eq(JSON.stringify(together), JSON.stringify(each), 'one read for all requests gives exactly the rows, and the order, of a read for each');

  // a new row of our own: seen at once, and a retract in it counts at once
  const newest = say('user', 'old-39', 's0', 'one more word'), target = first.rows.find(r => r.content === 'request number 2');
  A.ok(evidence().rows.some(r => r.rowId === newest.rowId), 'a row just written is in the next look');
  store.retract({ streamId: target.streamId, rowIds: [target.rowId], reason: 'undo' });
  A.ok(!evidence().rows.some(r => r.rowId === target.rowId), 'a request taken back is gone from the next look');

  // the proof read (strict): settled bytes are kept, fresh or foreign bytes are read again
  const active = path.join(root, segments().pop()), ask = () => { reads = 0; const found = io.readByIds([newest.rowId]); return { reads, row: found.get(newest.rowId) }; };
  say('user', 'old-39', 's0', 'and another'); ask();
  A.eq(ask().reads, 1, 'a parse made the moment the file was first seen is not trusted by a proof: another write could share its time');
  clock += 1000; ask();
  A.eq(ask().reads, 0, 'once the file has rested the proof reads it no second time');
  const text = fs.readFileSync(active, 'utf8'), other = text.replace('one more word', 'one more w0rd');
  A.ok(other !== text && other.length === text.length, 'the fixture changes one letter and no size');
  fs.writeFileSync(active, other);
  const changed = ask();
  A.eq(changed.reads, 1, 'a write by another program of the same size is noticed');
  A.ok(!changed.row || changed.row.content === 'one more w0rd', 'and never answered with the old words');
} finally { try { io.close(); } catch (e) { console.log('close: ' + e.message); } fs.rmSync(root, { recursive: true, force: true }); }
A.report('evidence-read-once');
