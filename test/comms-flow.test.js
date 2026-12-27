/* node test/comms-flow.test.js — COMMS reads as a conversation while an agent works (Andrew 10-26: "SO many tool calls
   clutter up the chat and they never disappear … five QUEST COMPLETE rows … the send now is TERRIBLE").

     · ONE LINE PER BURST: a rail of two or more tool calls shows ONE summary row (chat.js syncRail) — the call it is on
       while it runs, what it used once done — and lists every chip on a click. A single call keeps its own row. The run-end
       fold counts chips only, never the summary row.
     · ONE QUEST LINE PER MOMENT: QUEST COMPLETE lines landing together fold into one line, like trophies; and a station line
       that lands while the live working card is pinned joins the block ABOVE the card, never a new row under it.

   GENUINE (executed): the real chip, rail and broadcast code is sliced out of chat.js and run over a small fake DOM. */
'use strict';
const A = require('./_assert.js');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const src = fs.readFileSync(path.join(__dirname, '../frontend/app/chat.js'), 'utf8');
const slice = (from, to) => { const a = src.indexOf(from), b = src.indexOf(to, a); A.ok(a > 0 && b > a, 'chat.js region: ' + from.trim().slice(0, 40)); return src.slice(a, b); };

/* ── a fake DOM: enough for the chip, rail and broadcast code (class/id selectors, :not(), ':scope > ') ── */
class El {
  constructor(tag) { this.tagName = String(tag).toUpperCase(); this.className = ''; this.id = ''; this.children = []; this.parentElement = null; this.dataset = {}; this.attrs = {}; this.hidden = false; this.listeners = {}; this.nodeType = 1; }
  get classList() {
    const el = this, list = () => el.className.split(/\s+/).filter(Boolean);
    const set = (c, on) => { const l = list().filter(x => x !== c); if (on) l.push(c); el.className = l.join(' '); return on; };
    return { add: (...cs) => cs.forEach(c => set(c, true)), remove: (...cs) => cs.forEach(c => set(c, false)), contains: c => list().includes(c),
      toggle: (c, force) => set(c, force === undefined ? !list().includes(c) : !!force) };
  }
  appendChild(n) { if (n.parentElement) n.remove(); n.parentElement = this; this.children.push(n); return n; }
  insertBefore(n, ref) { if (!ref) return this.appendChild(n); if (n.parentElement) n.remove(); n.parentElement = this; this.children.splice(this.children.indexOf(ref), 0, n); return n; }
  remove() { const p = this.parentElement; if (p) { p.children.splice(p.children.indexOf(this), 1); this.parentElement = null; } }
  get firstChild() { return this.children[0] || null; }
  get lastElementChild() { const e = this.children.filter(c => c.nodeType === 1); return e[e.length - 1] || null; }
  get previousElementSibling() { const p = this.parentElement; if (!p) return null; const e = p.children.filter(c => c.nodeType === 1); return e[e.indexOf(this) - 1] || null; }
  get isConnected() { let n = this; while (n.parentElement) n = n.parentElement; return n === ROOT; }
  get textContent() { return this.children.map(c => c.nodeType === 3 ? c.text : c.textContent).join(''); }
  set textContent(v) { this.children = []; if (v !== '' && v != null) this.children.push({ nodeType: 3, text: String(v) }); }
  setAttribute(k, v) { this.attrs[k] = String(v); } getAttribute(k) { return this.attrs[k] == null ? null : this.attrs[k]; }
  addEventListener(t, fn) { (this.listeners[t] = this.listeners[t] || []).push(fn); }
  click() { (this.listeners.click || []).forEach(fn => fn({ target: this })); }
  matches(sel) {
    return sel.split(',').some(one => {
      const m = one.trim(); const nots = [...m.matchAll(/:not\(([^)]*)\)/g)].map(x => x[1]); const base = m.replace(/:not\([^)]*\)/g, '');
      const ok = s => { const id = /#([\w-]+)/.exec(s); const cls = [...s.matchAll(/\.([\w-]+)/g)].map(x => x[1]); return (!id || this.id === id[1]) && cls.every(c => this.classList.contains(c)); };
      return ok(base) && !nots.some(n => n && ok(n));
    });
  }
  all() { return this.children.filter(c => c.nodeType === 1).flatMap(c => [c].concat(c.all())); }
  querySelectorAll(sel) { const direct = /^:scope > /.test(sel); const s = sel.replace(/^:scope > /, ''); return (direct ? this.children.filter(c => c.nodeType === 1) : this.all()).filter(n => n.matches(s)); }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
}
const ROOT = new El('body');
const document = { createElement: t => new El(t), createTextNode: t => ({ nodeType: 3, text: String(t) }) };
const reset = () => { ROOT.children = []; const log = new El('div'); log.id = 'chat-log'; ROOT.appendChild(log); return log; };

/* ── 1. ONE LINE PER BURST ── */
{
  const log = reset();
  const ctx = vm.createContext({ document, log, JSON, Array, Map, Set, Math, Number, String, Object, autoscroll() {}, clearEmptyState() {}, activeWs: { id: 'ws1' }, App: { agentName: () => '' } });
  const code = A.fnBody(src, 'function brief(s)') + '\n' + A.fnBody(src, 'function fmtMs(ms)') + '\n'
    + slice('  let toolRail = null;', '  // a clickable COMMS row for a file the agent produced')
    + '\n;this.__t = { toolChip, resolveChip, toolRailOf, syncRail, railChips, endToolRail, runRails: () => runRails };';
  vm.runInContext(code, ctx);
  const T = ctx.__t;
  const sumOf = rail => rail.querySelector(':scope > .tr-sum');
  const read = rail => { const s = sumOf(rail); return s && !s.hidden ? ['.tr-glyph', '.tr-count', '.tr-names', '.tr-stat'].map(k => s.querySelector(k).textContent) : null; };

  const c1 = T.toolChip({ callId: 'c1', name: 'fs_read', argsSummary: '{"path":"notes.md"}' });
  const rail = c1.parentElement;
  A.eq([rail.className, read(rail)], ['tool-rail', null], 'one call keeps its own row: no summary');
  T.toolChip({ callId: 'c2', name: 'fs_list', argsSummary: '{"path":"src"}' });
  A.ok(rail.classList.contains('tr-multi') && !rail.classList.contains('open'), 'a second call folds the rail (CSS hides its chips until opened)');
  A.ok(rail.children[0] === sumOf(rail), 'the summary row leads the rail');
  A.eq(read(rail), ['▸', '2 steps', 'fs.list src', ''], 'while it runs, the summary names the call it is on');
  T.resolveChip({ callId: 'c1', summary: 'ok', isError: false, ms: 30 });
  A.eq(read(rail), ['▸', '2 steps', 'fs.list src', ''], 'one call still running: still the running call');
  T.resolveChip({ callId: 'c2', summary: 'ENOENT', isError: true, ms: 12 });
  A.eq(read(rail), ['✓', '2 steps', 'fs.read, fs.list', '1 failed'], 'done with a failed step: a plain check, and the stat says how many failed');
  A.ok(sumOf(rail).classList.contains('mixed') && !sumOf(rail).classList.contains('err'), 'a partly failed burst is not an alarm');
  sumOf(rail).click();
  A.ok(rail.classList.contains('open') && sumOf(rail).getAttribute('aria-expanded') === 'true', 'a click lists every chip');
  A.eq(T.railChips(rail).length, 2, 'the rail still holds both chips, unchanged');

  T.endToolRail();
  T.toolChip({ callId: 'c3', name: 'fs_read', argsSummary: '{"path":"a.md"}' });
  const rail2 = log.lastElementChild;
  T.toolChip({ callId: 'c4', name: 'fs_read', argsSummary: '{"path":"b.md"}' });
  T.toolChip({ callId: 'c5', name: 'fs_search', argsSummary: '{"pattern":"x"}' });
  ['c3', 'c4', 'c5'].forEach((id, i) => T.resolveChip({ callId: id, summary: 'ok', isError: false, ms: 20 + i * 10 }));
  A.ok(rail2 !== rail && rail2.classList.contains('tool-rail'), 'a break starts a new rail');
  A.eq(read(rail2), ['✓', '3 steps', 'fs.read, fs.search', '90ms'], 'all done: a check, each tool named once, the summed time');
  T.endToolRail();
  T.toolChip({ callId: 'c6', name: 'fs_read', argsSummary: '{"path":"c.md"}' });
  T.toolChip({ callId: 'c7', name: 'fs_read', argsSummary: '{"path":"d.md"}' });
  T.resolveChip({ callId: 'c6', summary: 'nope', isError: true, ms: 5 });
  T.resolveChip({ callId: 'c7', summary: 'nope', isError: true, ms: 5 });
  const rail3 = log.lastElementChild;
  A.eq(read(rail3), ['✗', '2 steps', 'fs.read', '2 failed'], 'every step failed: the red ✗');
  A.eq(T.runRails().map(r => T.railChips(r).length), [2, 3, 2], 'the run-end fold counts chips, never the summary rows');

  const group = T.toolRailOf([{ name: 'fs_list', args: '{"path":"."}', done: true, ms: 10, callId: 'g1' }, { name: 'fs_read', args: '{"path":"x"}', done: false, callId: 'g2' }]);
  A.eq(read(group), ['▸', '2 steps', 'fs.read x', ''], 'the group chat folds a burst the same way');
  A.eq(read(T.toolRailOf([{ name: 'fs_list', args: '{}', done: true }])), null, 'and keeps a single call as its own row');

  const rp = A.fnBody(src, 'function resolvePresence(ws, opts)');
  A.ok(/runRails\.filter\(r => r && r\.isConnected && railChips\(r\)\.length > 0\)/.test(rp) && /n \+ railChips\(r\)\.length/.test(rp), 'resolvePresence folds rails by their chips');
}

/* ── 1b. SAID ONCE, IN VERBS (comms-say-once-1210): the same chip and rail code with app/toolwords.js loaded ── */
{
  const log = reset();
  const ToolWords = require('../frontend/app/toolwords.js');
  const ctx = vm.createContext({ document, log, JSON, Array, Map, Set, Math, Number, String, Object, ToolWords, TaskIntent: require('../frontend/app/fork.js').TaskIntent, autoscroll() {}, clearEmptyState() {}, activeWs: { id: 'ws1' }, App: { agentName: () => '' } });
  const code = A.fnBody(src, 'function brief(s)') + '\n' + A.fnBody(src, 'function fmtMs(ms)') + '\n'
    + slice('  let toolRail = null;', '  // a clickable COMMS row for a file the agent produced')
    + '\n;this.__t = { toolChip, resolveChip, toolRailOf, syncRail, endToolRail, holdAskedChip, toolSaid, retirePendingTools };';
  vm.runInContext(code, ctx);
  const T = ctx.__t;
  const head = c => ['.tc-glyph', '.tc-name', '.tc-args', '.tc-stat'].map(k => { const n = c.querySelector(k); return n ? n.textContent : ''; });
  const read = rail => { const s = rail.querySelector(':scope > .tr-sum'); return s && !s.hidden ? ['.tr-glyph', '.tr-count', '.tr-names', '.tr-stat'].map(k => s.querySelector(k).textContent) : null; };

  // one call: a verb and its file, the tool id one click in
  const c1 = T.toolChip({ callId: 'v1', name: 'fs_read', argsSummary: '{"path":"notes.md"}' });
  A.eq(head(c1), ['▸', 'Reading', 'notes.md', ''], 'a running call reads as its verb and its file');
  T.resolveChip({ callId: 'v1', summary: 'ok', isError: false, ms: 200 });
  A.eq(head(c1), ['✓', 'Read', 'notes.md', '200ms'], 'once it ran: the past tense and its time');
  A.eq(c1.querySelector('.tc-d-args').textContent, 'fs.read {"path":"notes.md"}', 'the raw tool id and its arguments stay one click in');
  const u = T.toolChip({ callId: 'v2', name: 'station.build', argsSummary: '{"query":"bug"}' });
  A.eq(head(u).slice(1, 3), ['station.build', 'bug'], 'a tool the module does not word keeps its id');
  T.resolveChip({ callId: 'v2', summary: 'ok', isError: false, ms: 10 });
  A.eq(head(u)[1], 'station.build', '…once it ran too');
  A.eq(T.toolSaid('fs_list', '{"path":"."}', 'live'), 'Listing the workspace', 'the presence line words the running call the same way');
  A.eq(T.toolSaid('brief.proceed', '', 'live'), 'brief.proceed', '…and keeps an unworded tool\'s id');

  // a burst: the call it is on, then what ran, counted by kind
  const rail = c1.parentElement;
  T.toolChip({ callId: 'v3', name: 'fs_list', argsSummary: '{"path":"."}' });
  A.eq(read(rail), ['▸', '3 steps', 'Listing the workspace', ''], 'a running burst names the call it is on, in words');
  T.resolveChip({ callId: 'v3', summary: 'ok', isError: false, ms: 20 });
  A.eq(read(rail), ['✓', '', 'Read 1 file, listed 1 folder, +1 more', '230ms'], 'a finished burst says what ran (its verbs carry the count) and its time');

  // what failed or did not run is never counted as done
  T.endToolRail();
  const f1 = T.toolChip({ callId: 'v4', name: 'fs_read', argsSummary: '{"path":"gone.md"}' });
  const f2 = T.toolChip({ callId: 'v5', name: 'fs_write', argsSummary: '{"path":"out.md"}' });
  T.resolveChip({ callId: 'v4', summary: 'ENOENT', isError: true, ms: 5 });
  T.resolveChip({ callId: 'v5', summary: 'denied', isError: true, ms: 0 });
  A.eq(head(f1), ['✗', 'Read', 'gone.md', '5ms'], 'a failed read: the red ✗ beside the plain verb');
  A.eq(head(f2), ['▸', 'Write', 'out.md', 'denied'], 'a denied write reads "Write … denied", never "Wrote"');
  A.eq(read(f1.parentElement), ['–', '2 steps', 'Read, Write', '1 failed · 1 denied'], 'nothing ran: no check, the burst names its calls and counts, never a tally of work done');

  // NEVER A TICK OVER WORK NOT DONE (12-24): "✓ 2 steps Write" stood over two writes that both read "not run yet"
  {
    const heldSaid = 'not run yet — waiting on the task brief';
    const burst = (...calls) => { T.endToolRail(); let c; for (const [id, name, path, sum, bad] of calls) { c = T.toolChip({ callId: id, name, argsSummary: JSON.stringify({ path }) }); if (sum) T.resolveChip({ callId: id, summary: sum, isError: !!bad, ms: 4 }); } return c.parentElement; };
    const both = burst(['h1', 'fs_write', 'a.md', heldSaid, true], ['h2', 'fs_write', 'b.md', heldSaid, true]);
    A.eq(read(both), ['–', '2 steps', 'Write', 'not run yet'], 'two held writes: no check, and the folded line says they did not run');
    A.ok(!both.querySelector(':scope > .tr-sum').classList.contains('ok'), '…and it is not painted as done');
    A.eq(read(burst(['h3', 'fs_write', 'a.md', 'denied', true], ['h4', 'fs_write', 'b.md', 'denied', true])), ['–', '2 steps', 'Write', 'denied'], 'two denied writes say so the same way');
    A.eq(read(burst(['h5', 'fs_read', 'n.md', 'ok'], ['h6', 'fs_write', 'b.md', heldSaid, true])), ['✓', '', 'Read 1 file', '1 not run yet'], 'one ran, one is held: what ran keeps its check and the held one is counted');
    A.eq(read(burst(['h7', 'fs_write', 'b.md', heldSaid, true], ['h8', 'fs_write', 'b.md', 'ok'])), ['✓', '', 'Wrote 1 file', '8ms'], 'the held write ran when it was made again: nothing is left to say');
  }

  // the approval card holds its call: the rail does not say it a second time, and its result brings it back
  T.endToolRail();
  T.toolChip({ callId: 'v6', name: 'fs_read', argsSummary: '{"path":"a.md"}' });
  T.resolveChip({ callId: 'v6', summary: 'ok', isError: false, ms: 3 });
  const w = T.toolChip({ callId: 'v7', name: 'fs_write', argsSummary: '{"path":"report.md"}' });
  T.holdAskedChip({ tool: 'fs.write', workerRunId: 'w1' });
  A.ok(!w.classList.contains('asked'), 'a worker\'s ask is answered on the worker\'s row: the lead\'s chip stays');
  T.holdAskedChip({ tool: 'fs.write', promptId: 'p1' });
  A.ok(w.classList.contains('asked'), 'the call its approval card holds leaves the rail');
  A.eq(read(w.parentElement), null, 'one call left in view keeps its own row: no summary line names the held write');
  T.resolveChip({ callId: 'v7', summary: 'wrote', isError: false, ms: 12 });
  A.ok(!w.classList.contains('asked') && !w.classList.contains('pending'), 'its result brings it back');
  A.eq(read(w.parentElement), ['✓', '', 'Read 1 file, wrote 1 file', '15ms'], '…and the burst counts it');
  T.endToolRail();
  const solo = T.toolChip({ callId: 'v8', name: 'shell_exec', argsSummary: '{"command":"npm test"}' });
  T.holdAskedChip({ tool: 'shell.exec', promptId: 'p2' });
  A.ok(solo.parentElement.classList.contains('all-asked'), 'a rail that holds only the asked call goes with it');
  T.resolveChip({ callId: 'v8', summary: 'denied', isError: true });
  A.ok(!solo.parentElement.classList.contains('all-asked'), 'and comes back with its result');
  A.eq(read(T.toolRailOf([{ name: 'fs_list', args: '{"path":"."}', done: true, ms: 10 }, { name: 'fs_read', args: '{"path":"x"}', done: false }])), ['▸', '2 steps', 'Reading x', ''], 'the group chat speaks the same verbs');

  T.endToolRail();
  A.eq(T.toolSaid('agy_execute', 'Run a long build', 'live'), 'Running a long build', 'ACP presence uses one verb');
  A.eq(T.toolSaid('agy_read', 'Read notes.txt · notes.txt', 'live'), 'Reading notes.txt', 'the title and location name the file once');
  const edit = T.toolChip({ callId: 'agy', name: 'agy_edit', argsSummary: 'Write hello.txt · hello.txt' });
  A.eq(head(edit).slice(1, 3), ['Editing', 'hello.txt'], 'the ACP chip uses the same words');
  A.eq(edit.querySelector('.tc-d-args').textContent, 'agy_edit · Write hello.txt · hello.txt', 'raw id and plain title survive without a false truncation warning');
  T.resolveChip({ callId: 'agy', summary: 'denied', isError: true });
  A.eq(head(edit).slice(1), ['Edit', 'hello.txt', 'denied'], 'denied edits never claim success');
  T.endToolRail();
  const unfinished = T.toolChip({ callId: 'lost', name: 'agy_execute', argsSummary: 'Run a long build' });
  const finished = T.toolChip({ callId: 'reported', name: 'fs_read', argsSummary: '{"path":"x"}' });
  T.resolveChip({ callId: 'reported', summary: 'ok', ms: 4 });
  T.retirePendingTools(unfinished.parentElement);
  A.eq(head(unfinished), ['–', 'Run', 'a long build', 'no result'], 'a stopped stream never leaves a tool running on screen');
  A.eq(head(finished), ['✓', 'Read', 'x', '4ms'], 'reported results survive the stop');
  A.eq(read(finished.parentElement), ['–', '', 'Read 1 file', '1 unconfirmed'], 'only confirmed work counts in the closed rail');
  A.ok(!unfinished.classList.contains('pending') && /retirePendingTools\(rail\)/.test(A.fnBody(src, 'function resolvePresence(ws, opts)')), 'a settled run retires pending tools');
  T.resolveChip({ callId: 'lost', summary: 'received', ms: 5 });
  A.ok(!unfinished.classList.contains('unconfirmed') && unfinished.classList.contains('ok'), 'a real late result replaces the provisional status');
}

/* ── 1c. ONE FILE, ONE ROW; THE DEADLINE BY THE STATION'S CLOCK (comms-say-once-1210) ── */
{
  const log = reset();
  const link = new El('a'); link.className = 'deliverable-link';
  link.after = n => { const p = link.parentElement; p.children.splice(p.children.indexOf(link) + 1, 0, n); n.parentElement = p; };
  const rowEl = new El('div'); rowEl.className = 'cmsg agent tool deliverable'; rowEl.dataset.saved = 'notes.md'; rowEl.appendChild(link); log.appendChild(rowEl);
  const keys = new El('span'); keys.className = 'consent-btns';
  const card = new El('div'); card.className = 'cmsg agent tool consent'; card.dataset.consentPrompt = 'p9'; card.appendChild(keys); log.appendChild(card);
  let snap = { ts: 1000, prompts: [{ promptId: 'p9', deadlineAt: 1000 + 125000 }] };
  const ctx = vm.createContext({ document, log, Array, String, Number, Math, Date, Harness: { api: { get: async () => snap } } });
  vm.runInContext(A.fnBody(src, 'function fmtBytes(n)') + '\n' + A.fnBody(src, 'function savedOnce(a)') + '\n' + A.fnBody(src, 'async function consentDeadline(ev)') + '\n;this.__t = { savedOnce, consentDeadline };', ctx);
  const T = ctx.__t;
  A.eq([T.savedOnce({ kind: 'file', path: 'notes.md', bytes: 64 }), rowEl.textContent], [true, ' · 64 B'], 'one saved file: its size joins its row');
  A.eq([T.savedOnce({ kind: 'file', path: 'notes.md', bytes: 64 }), rowEl.querySelectorAll('.deliv-size').length], [true, 1], 'said once, however often asked');
  A.eq(T.savedOnce({ kind: 'file', path: 'other.md', bytes: 9 }), false, 'a file with no row on screen keeps its card');
  globalThis.__sayOnceAsync = (async () => {   // A.report waits for it (it exits the process)
    const before = Date.now();
    await T.consentDeadline({ promptId: 'p9', tool: 'fs.write' });
    const line = keys.querySelector('.consent-deadline');
    const at = t => new Date(Math.ceil((t + 125000) / 60000) * 60000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    A.ok(!!line && [at(before), at(Date.now())].includes(line.textContent.replace(/^No answer by (.*): it won't run$/, '$1')),
      'the card says what an unanswered ask does, by the station\'s own deadline rounded up to the minute (got ' + (line && line.textContent) + ')');
    await T.consentDeadline({ promptId: 'p9', tool: 'fs.write' });
    A.eq(keys.querySelectorAll('.consent-deadline').length, 1, 'said once');
    keys.children = []; snap = { ts: 1000, prompts: [{ promptId: 'p9' }] };
    await T.consentDeadline({ promptId: 'p9', tool: 'fs.write' });
    A.eq(keys.querySelector('.consent-deadline'), null, 'a station that names no deadline gets no line: never a number of ours');
    snap = { ts: 1000, prompts: [{ promptId: 'p9', deadlineAt: 99999 }] };
    await T.consentDeadline({ promptId: 'p9', tool: 'brief.ask' });
    A.eq(keys.querySelector('.consent-deadline'), null, 'a question is not an approval: no "won\'t run" line');
  })().catch(e => { console.log('FAIL: 1c threw — ' + (e && e.stack || e)); process.exitCode = 1; });

  // the wiring around them (source locks)
  const rr = A.fnBody(src, 'async function renderRunRecap(ws, runId, durMs)');
  A.ok(/if \(oc && oc\.ok && arts\.length === 1 && arts\[0\]\.kind === 'file' && deliverableAlreadyShown\(runId, arts\[0\]\.path\) && savedOnce\(arts\[0\]\)\) return;/.test(rr)
    && rr.indexOf('savedOnce(') < rr.indexOf('recapCard('), 'a clean run with one saved file already on screen gets no delivered card');
  A.ok(/r\.d\.dataset\.saved = String\(title\)/.test(A.fnBody(src, 'function deliverableLine(title, agentId, projectRoot)')), 'the "▤ saved" row is findable by its path');
  A.eq(src.split('if (!(v && v.ok)) consentAckFailed(ws, ev, v); else consentDeadline(ev); }').length - 1, 2, 'both acked cards (the live run\'s and a background worker\'s) get their deadline after the ack earns its extension');
  A.ok(/permissionRow\(ev, ws\); holdAskedChip\(ev\);/.test(src), 'the live approval card holds its call\'s chip');
  const rp = A.fnBody(src, 'function resolvePresence(ws, opts)'), ht = A.fnBody(src, 'function hydrateRunTelemetry(ws, entry, runId)');
  A.ok(/card\.dataset\.chips = String\(tools\)/.test(rp) && /ToolWords\.did\(/.test(rp) && !/opts\.cost/.test(rp) && !/' tools'/.test(rp), 'the footer says what ran in the chips\' words, once; no cost or tool count of its own');
  A.ok(/const hasChips = Number\(card\.dataset\.chips\) > 0/.test(ht), 'the fold lists the lead\'s calls once: chips the steady view has not moved yet still count');
  A.ok(!/entry\.model/.test(ht.slice(ht.indexOf('if (sum)'), ht.indexOf('let fold'))), 'the model is not on the footer: the fold\'s run line carries it with the cost');
  for (const page of ['frontend/index.html']) {
    const html = fs.readFileSync(path.join(__dirname, '..', page), 'utf8');
    const tw = html.indexOf('<script src="app/toolwords.js"></script>'), ch = html.indexOf('<script src="app/chat.js"></script>');
    A.ok(tw > 0 && ch > tw, page + ' loads app/toolwords.js before chat.js');
  }
}

/* ── 2. ONE QUEST LINE PER MOMENT, ABOVE THE LIVE CARD ── */
{
  const log = reset();
  const game = new El('section'); game.id = 'screen-game'; game.classList.add('active'); ROOT.appendChild(game);
  let now = 1000000; const timers = [];
  const ctx = vm.createContext({ document, log, JSON, Array, Math, String, Object,
    Date: { now: () => now }, setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    el: id => (id === 'screen-game' ? game : null), autoscroll() {}, clearEmptyState() {} });
  vm.runInContext(slice('  const BROADCAST_COALESCE_MS', '  // a compact tool-activity line in COMMS') + '\n;this.__b = { broadcast };', ctx);
  const card = new El('div'); card.id = 'comms-presence'; card.className = 'comms-presence'; log.appendChild(new El('div')); log.appendChild(card);
  const B = ctx.__b;
  const lines = () => log.querySelectorAll('.bc-line').map(l => l.textContent);
  B.broadcast('QUEST COMPLETE · NOVA CAN REACH WEB NOW', { highlight: 'NOVA CAN REACH WEB NOW' });
  A.ok(log.lastElementChild === card, 'the live working card stays pinned at the bottom');
  A.ok(card.previousElementSibling.classList.contains('broadcast'), 'the station line lands above it');
  now += 400; B.broadcast('QUEST COMPLETE · SAM ALTMAN CAN REACH WEB NOW', { highlight: 'SAM ALTMAN CAN REACH WEB NOW' });
  now += 400; B.broadcast('QUEST COMPLETE · NOVA CAN REACH IMAGES NOW', { highlight: 'NOVA CAN REACH IMAGES NOW' });
  now += 400; B.broadcast('QUEST COMPLETE · TERMINATOR CAN REACH FILES NOW', {});
  A.eq(lines(), ['▸ 4 QUESTS COMPLETE · NOVA CAN REACH WEB NOW · SAM ALTMAN CAN REACH WEB NOW +2 (see QUEST LOG)'], 'quests completing together fold into ONE line: two named, the rest counted');
  A.eq(log.querySelectorAll('.cmsg.broadcast').length, 1, 'one block, not four rows');
  A.eq(timers.length, 0, 'a folded quest never waits in the rate-limit queue');
  now += 20000; B.broadcast('QUEST COMPLETE · A NEW MOMENT', {});
  A.eq(lines().length, 2, 'a quest from a later moment is its own line');
  A.eq(log.querySelectorAll('.cmsg.broadcast').length, 1, 'and it joins the block above the live card, never a new row under it');
  A.ok(log.lastElementChild === card, 'the card is still the last row');
}

/* ── 3. A NOTE SENT MID-RUN SURVIVES A RELOAD, WHERE THE AGENT READ IT ──
   The page saves only the reply's last stretch (every tool call starts it over) and the station's transcript never holds
   the note, so a reload dropped it (reproduced on trunk e1bfd6dda). The run's end files each note it streamed as a station
   row unless the saved reply shows it; reading the conversation back puts the note after the turn it followed, by time. */
{
  const fns = A.fnBody(src, 'function steerEchoesOf(delta)') + '\n' + A.fnBody(src, 'function fileRunSteers(ws, notes, runId, savedText)') + '\n'
    + A.fnBody(src, 'function placeSteerNotes(rows)') + '\n;this.__s = { steerEchoesOf, fileRunSteers, placeSteerNotes };';
  const ctx = vm.createContext({ String, Number, Array, Object, TurnMerge: require('../frontend/app/turnmerge.js') });
  vm.runInContext(fns, ctx);
  const S = ctx.__s;
  A.eq(S.steerEchoesOf('Looking.\n[steering] use the blue folder\nOk.\n[steering] and skip tests\n'), ['use the blue folder', 'and skip tests'], 'every steering line in a delta is read');

  // filing: a note the last stretch shows stays in it; a note an earlier tool call wiped is filed once
  const ws = { history: [{ role: 'user', content: 'redesign the station', sourceRunId: 'r1', ts: 100 }] };
  const notes = [{ text: 'everything should change', ts: 400 }, { text: 'keep the command room', ts: 900 }];
  A.eq(S.fileRunSteers(ws, notes, 'r1', 'Done.\n[steering] keep the command room\nKept it.'), 1, 'only the note the saved reply does not show is filed');
  A.eq(ws.history[1], { role: 'system', sys: true, steerEcho: true, content: '[steering] everything should change', sourceRunId: 'r1', ts: 400 },
    'filed as the station row a reload already knows (sys: never model context), stamped when it arrived');
  A.eq(S.fileRunSteers(ws, notes, 'r1', 'Done.\n[steering] keep the command room\nKept it.'), 0, 'and never twice');
  A.eq(S.fileRunSteers(ws, notes, null, ''), 0, 'a run with no id files nothing');

  // reading back: the station inserts the run's middle turns AHEAD of the filed note; the note returns after the turn it followed
  const merged = [
    { role: 'user', content: 'redesign the station', sourceRunId: 'r1', ts: 100 },
    { role: 'assistant', content: 'Clearing the old rooms.', sourceRunId: 'r1', ts: 200 },
    { role: 'assistant', content: 'Checking the room list.', sourceRunId: 'r1', ts: 350 },
    { role: 'assistant', content: 'Got your note: replacing the whole layout.', sourceRunId: 'r1', ts: 600 },
    { role: 'system', sys: true, steerEcho: true, content: '[steering] everything should change', sourceRunId: 'r1', ts: 400 },
    { role: 'assistant', content: 'Done.', sourceRunId: 'r1', ts: 1000 },
    { role: 'user', content: 'next task', sourceRunId: 'r2', ts: 1100 }
  ];
  const placed = S.placeSteerNotes(merged);
  A.eq(placed.map(r => r.content), ['redesign the station', 'Clearing the old rooms.', 'Checking the room list.', '[steering] everything should change',
    'Got your note: replacing the whole layout.', 'Done.', 'next task'], 'the note sits after the turn it followed, before the reply to it');
  A.eq(S.placeSteerNotes(placed).map(r => r.content), placed.map(r => r.content), 'placing again changes nothing (the next load reads the saved order)');
  A.ok(merged[4].steerEcho, 'the input is not mutated');
  const unstamped = [{ role: 'user', content: 'go', sourceRunId: 'rA' }, { role: 'assistant', content: 'Halfway.', sourceRunId: 'rA' },
    { role: 'system', sys: true, steerEcho: true, content: '[steering] use the blue folder', sourceRunId: 'rA', ts: 4 }, { role: 'user', content: 'again', sourceRunId: 'rB' }];
  A.eq(S.placeSteerNotes(unstamped).map(r => r.content), unstamped.map(r => r.content), 'a run with no stamped rows keeps the note where the merge put it');

  // the wiring: the stream collects, the run's end files before branching, the read-back places
  A.ok(/fileRunSteers\(ws, runSteers, thisRunId, error \? '' : \(reply \|\| acc\)\);\s*\n\s*if \(error\) \{/.test(src), 'the run files its notes the moment it ends, before its reply is saved');
  const readBack = A.fnBody(src, 'async function reconcileServerHistory(ws, loadToken, read)');
  A.ok(readBack.length > 1000 && readBack.length < 12000, 'the read-back slice is the one function (fnBody length guard)');
  A.ok(/const out = await TurnMerge\.reconcile\(ws\.history,/.test(readBack) && /const merged = out\.rows;/.test(readBack) && /const next = placeSteerNotes\(merged\);/.test(readBack), 'reading the conversation back places notes on the authoritative shared merge');
}

Promise.resolve(globalThis.__sayOnceAsync).then(() => A.report('comms-flow.test'));
