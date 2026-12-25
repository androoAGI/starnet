/* test/helpers/chat-rig.js — the REAL COMMS page in Node, driven the way a person drives it.

   open({ disk, search }) loads the page's own scripts, in the order frontend/index.html lists them, into one context over
   the message box markup index.html ships (test/helpers/page-dom.js), with app.js's own functions for opening, starting,
   picking, deleting and saving a chat lifted beside them. Stand-ins are at the edges only:
     - the station answers over fetch (`station`): it keeps who every uploaded file was stored for, every run it was asked for
       (a run stays open until the test ends it), its groups and the rows it wrote; station.hold(route) makes it slow there and
       station.refuse says no there ('/api/groups send' is one operation of a route). A chat's rows are kept by the real
       transcript store and answered with the identity the real station gives them (transcriptstore.js, turn-dual.js);
     - localStorage is `disk`; the microphone is a recognizer the test speaks through (page.mic()).
   A second open({ disk, station }) is the same person closing StarNet and opening it again; with beside: true it is a second window.

   A slash command goes through the station's own registry (sidecar/slash.js, with station.skills installed).
   Drivers: chat(title, agent) makes a chat with a past, go(chat) opens it from the rail, type / press / send / attach work
   the message box, and box() / files() / lines() / toasts read the screen. open({ also: ['workshopstore'] }) loads that page script too. Drawing is not covered: every size reads 0. */
'use strict';
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm'), crypto = require('node:crypto');
const Dom = require('./page-dom.js');
const { functionSourceIn } = require('./source.js');
const Slash = require('../../sidecar/slash.js');
const { makeTranscriptStore } = require('../../sidecar/transcriptstore.js');
const { redact } = require('../../sidecar/context.js');
const { makeMemoryTranscriptIo } = require('../../sidecar/transcript-history.js');
const { makeRunTranscript } = require('../../sidecar/transcript-run.js');
const Dual = require('../../sidecar/turn-dual.js');

const ROOT = path.join(__dirname, '..', '..');
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const PAGE = read('frontend/index.html');
const WANTED = new Set(['util', 'runoutcome', 'provider-registry', 'provider-readiness', 'apiticket', 'harness', 'updatecore', 'fork', 'goalloop', 'classify', 'friendlyerror',
  'inputlimits', 'turnkinds', 'turnmerge', 'historyref', 'historyfit', 'workstreams', 'channels', 'composer', 'group-chat', 'steering-message', 'steadyview', 'toolwords', 'pipeline',
  'starterstore', 'starters', 'needsyou', 'taskconversation', 'awaywords', 'chat', 'remotesessions', 'speech-split', 'voice-state', 'voice', 'save']);
const SCRIPTS = also => Array.from(PAGE.matchAll(/<script\b[^>]*\bsrc="((?:app|js)\/([\w-]+)\.js)"/g)).filter(m => WANTED.has(m[2]) || (also || []).includes(m[2])).map(m => 'frontend/' + m[1]);
const PANEL = PAGE.slice(PAGE.indexOf('<aside id="chat-panel"'), PAGE.indexOf('</aside>', PAGE.indexOf('<aside id="chat-panel"')) + 8);
const APP = read('frontend/app/app.js');
const LIFTED = ['yieldCommsToPick', 'switchWorkstream', 'openWorkstream', 'newWorkstream', 'isGroupWs', 'selectAgent', 'archiveSession', 'deleteWorkstream', 'deleteAgent', 'loadActiveStream', 'launchRecipe', 'persist'];
// app.js's own chat functions over plain stand-ins for the parts of the app they also touch (the floor, the rail, the crew)
const APP_PART = `const App = (() => {
  const crew = __crew, agents = new Map(crew.map(a => [a.id, a])), agent = agents.get('agent'); let railAgentFilter = null, railView = 'sessions', rosterPushFailed = false, saveFailureNotified = false;
  const station = null, focusAgent = id => { __page.focused = id; const a = agents.get(id); if (a && a.systemPrompt) Chat.setSystem(a.systemPrompt); if (a && a.model) Harness.setModel(a.model); }, refreshUsage = () => {}, renderRail = () => {}, renderProjects = () => {}, pushRoster = () => {}, recomposeOrchestrators = () => {}, railHasAgent = (w, id) => Workstreams.hasAgent(w, id);
  const liveAgents = () => [...agents.values()], serializeAgentLite = a => Object.assign({}, a);
  ${LIFTED.map(name => functionSourceIn(APP, name)).join('\n')}
  return { openWorkstream, newWorkstream, selectAgent, archiveSession, deleteWorkstream, deleteAgent, loadActiveStream, launchRecipe, focusAgent, heroId: () => __page.focused || 'agent', persist: () => { __page.saves++; return persist(); }, refreshRail() {}, refreshUsage() {}, filterRail: id => { railAgentFilter = id; },
    agents: liveAgents, agentName: id => (agents.get(id) || {}).name || '', getAgent: id => agents.get(id) || null };
})();`;

const compiled = new Map();
const script = rel => { if (!compiled.has(rel)) compiled.set(rel, new vm.Script(read(rel), { filename: rel })); return compiled.get(rel); };
const sleep = ms => new Promise(done => setTimeout(done, ms || 0));
// let everything already answered reach the page
const settle = async (rounds = 30) => { for (let i = 0; i < rounds; i++) await new Promise(done => setImmediate(done)); await sleep(2); };
const reply = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

/* the station: what it was asked, and what it keeps */
// opts.env: the turn-identity switches this station runs with (sidecar/turn-dual.js)
function makeStation(opts) {
  const s = { uploads: [], removed: [], runs: [], groups: new Map(), asked: [], refuse: new Map(), crew: [], skills: [], late: 0 }, held = new Map();   // late: how far its clock was moved on (page.pass)
  const now = () => Date.now() + s.late, live = new Set(), dual = Dual.make({ now, hash: text => crypto.createHash('sha256').update(text).digest('hex'), env: opts && opts.env });
  // run.record: the station's own record of a run, once a test files one
  const runOf = id => { const r = s.runs.find(one => one.id === id); return r && r.record ? Object.assign({ runId: r.id, agentId: r.agent, streamId: r.chat, reason: 'done' }, r.record) : null; };
  s.store = makeTranscriptStore({ io: makeMemoryTranscriptIo(), clock: { now }, redact, live: () => live, pick: dual.pick, runOf });
  const project = (chat, rows) => dual.project(chat, rows, { liveRunIds: live });
  Object.assign(s, { dual, project, live });   // what a phone's host reads beside the store
  // hold(route) -> release(): requests to that route wait until then
  s.hold = route => { let open; const gate = new Promise(done => { open = done; }); held.set(route, gate); return () => { if (held.get(route) === gate) held.delete(route); open(); return settle(); }; };
  s.answer = async (url, init) => {
    const at = new URL(url, 'http://127.0.0.1:8787'), route = at.pathname, body = init && typeof init.body === 'string' ? JSON.parse(init.body) : null;
    const ways = [route + ' ' + ((body && body.op) || ''), route];
    s.asked.push({ route, method: (init && init.method) || 'GET', body, query: at.searchParams });
    for (const way of ways) if (held.has(way)) await held.get(way);
    for (const way of ways) if (s.refuse.has(way)) { const no = s.refuse.get(way); if (no === 'dead') throw new TypeError('Failed to fetch'); return reply(no.body, no.status); }
    if (route === '/api/run/stream') return reply({}, 404);   // no shared stream: each run answers on its own response
    if (route === '/api/attachments') {
      if (body.op === 'delete') { for (const p of body.paths || [body.path]) s.removed.push({ agent: body.agent, path: p }); return reply({ ok: true }); }
      const n = s.uploads.length + 1, file = { agent: body.agent, name: body.name, path: 'uploads/' + n + '-' + body.name, text: Buffer.from(String(body.dataUrl).split(',')[1] || '', 'base64').toString() };
      s.uploads.push(file);
      return reply({ ok: true, id: 'f' + n, name: body.name, path: file.path, mediaType: 'text/plain', kind: 'file' });
    }
    if (route === '/api/run') {
      const id = 'run-' + (s.runs.length + 1), enc = new TextEncoder(); let out;
      const stream = new ReadableStream({ start(c) { out = c; } });
      const line = (name, payload) => { try { out.enqueue(enc.encode(JSON.stringify({ name, payload: Object.assign({ runId: id, agentId: body.agentId }, payload) }) + '\n')); } catch (_) { /* stopped */ } return settle(); };
      const messages = body.messages.slice(), last = messages[messages.length - 1];
      // the run's own rows, written by the real writer: what was asked as it starts, what was answered as it ends
      const writer = body.streamId && makeRunTranscript({ store: s.store, streamId: body.streamId, agentId: body.agentId, runId: id, turnId: () => body.turnId, stamp: true, onFailure: (_at, e) => { throw e; } });
      const run = { id, body, agent: body.agentId, chat: body.streamId, said: String(last.content), files: (last.attachments || []).map(a => a.path), line, writer, messages,
        drop() { live.delete(id); try { out.error(new TypeError('network error')); } catch (_) {} return settle(); },   // the station vanished: the stream dies with no end
        async end(text, reason) { if (text) { await line('agent.token', { delta: text }); run.messages.push({ role: 'assistant', content: text }); } live.delete(id); if (writer) writer.drain(run.messages); await line('agent.run.end', { reason: reason || 'done' }); try { out.close(); } catch (_) {} return settle(); } };
      if (init.signal) init.signal.addEventListener('abort', () => { live.delete(id); try { out.error(init.signal.reason); } catch (_) {} });
      // a retry answers the message it names: the station takes the old try back and writes no second message (turn-directive.js reuse)
      const again = writer && body.retryOf && s.store.view('display', body.streamId, { limit: 500 }).find(r => r.directive && r.turnId === body.retryOf);
      if (again) s.store.retract({ streamId: body.streamId, agentId: body.agentId, turnId: again.turnId, directiveRowId: again.rowId, runId: id, reason: 'retry' });
      s.runs.push(run); live.add(id);
      if (writer) { if (!again) writer.setDirective({ text: last.content, attachments: last.attachments, kind: 'turn' }); s.store.markPersisted(messages); writer.start(messages); }
      line('agent.run.start', Object.assign({ model: 'm' }, writer && { turnId: body.turnId, directiveRowId: (again || writer.directiveRow()).rowId }));
      return new Response(stream, { status: 200, headers: { 'Content-Type': 'application/x-ndjson' } });
    }
    if (route === '/api/run/steer' && body) return reply({ ok: true, accepted: true });
    if (route === '/api/run/cancel') return reply({ ok: true, cancelled: true });
    if (route === '/api/consent') return reply({ ok: true, decision: body.decision });
    if (route === '/api/slash/catalog') return reply(Slash.catalog({ skills: s.skills }));
    if (route === '/api/slash/dispatch') { const out = Slash.dispatch(body.input, { skills: s.skills }); return reply(out, out.status || 200); }
    if (route === '/api/transcript') {   // the newest rows, or (after) the next ones behind a row, oldest first: sidecar/index.js serveTranscript
      const chat = at.searchParams.get('stream'), limit = Math.max(1, Math.min(500, Number(at.searchParams.get('limit')) || 200));
      if (!at.searchParams.has('after')) return reply(project(chat, s.store.view('display', chat, { limit })));
      const page = s.store.pageAfter(chat, Number(at.searchParams.get('after')), limit);
      return reply(Object.assign({}, project(chat, page.rows), { cursor: { last: page.last, count: page.rows.length, more: page.more } }));
    }
    if (route === '/api/turn-identity') return reply(dual.status());
    if (route === '/api/turn-identity/retract') { const r = s.store.retract({ streamId: body.streamId, turnId: body.turnId, rowIds: body.rowIds, reason: 'undo' }); return r.state === 'done' ? reply({ ok: true, targets: r.targets, rowId: r.rowId }) : reply({ error: r.why }, 409); }
    if (route === '/api/turn-identity/retractions') { const p = s.store.cacheRetractions(body.streamId, body.rowIds); return p.retracted ? reply(Object.assign({ streamId: body.streamId, retracted: p.retracted }, p.unproved && { unproved: p.unproved })) : reply({ error: 'unproved', code: 'TRANSCRIPT_UNVOUCHED' }, 503); }
    // a saved history names its rows by id: the page reads them back here
    if (route === '/api/transcript/rows') return reply({ streams: s.store.rowsByIdsBatch(body.streams).map((one, i) => Object.assign({}, one, { streamId: body.streams[i].streamId, turns: project(body.streams[i].streamId, one.rows).turns })) });
    // the station's own record of a finished run (run.record), read for the run's line and receipt
    if (route === '/api/runs') return reply({ runs: s.runs.filter(r => r.record && r.id === at.searchParams.get('runId')).map(r => Object.assign({ runId: r.id, agentId: r.agent, streamId: r.chat, reason: 'done', outcome: 'succeeded', toolTrace: [], artifacts: [] }, r.record)) });
    // what runs here now, and what a closed page left behind (sidecar/index.js handleStateSnapshot, serveRunRecoveries)
    if (route === '/api/state/snapshot') return reply({ ts: now(), runs: s.runs.filter(r => live.has(r.id)).map(r => ({ runId: r.id, agentId: r.agent, streamId: r.chat })), prompts: [], summons: [], queues: [] });
    if (route === '/api/run-recoveries') return reply({ recoveries: [] });
    if (route === '/api/stt') return reply({ text: s.heard || '' });
    if (route === '/api/file') { const f = s.uploads.find(u => u.path === at.searchParams.get('path') && u.agent === at.searchParams.get('agent')); return f ? new Response(f.text) : reply({ ok: false }, 404); }
    if (route === '/api/groups' && body && body.op !== 'attach' && Buffer.byteLength(init.body) > (2 << 20)) return reply({ ok: false, error: 'Group request is too large.' }, 413);   // sidecar/group-run-files.js readRequest
    if (route === '/api/groups') return s.group(at.searchParams.get('id'), body);
    return reply({ ok: true });
  };
  // group chats, as far as the message box needs them: who is in one, what was said and shared there, a question that waits
  s.group = (id, body) => {
    const yes = result => reply({ ok: true, result }), g = s.groups.get(body ? body.id : id);
    if (!body && !id) return yes({ groups: [...s.groups.values()], roster: s.crew });
    if (body && body.op === 'create') { const made = { id: body.id, title: body.title, members: body.members, leadId: body.leadId, revision: 1, paused: false, ...(body.earlier ? { earlier: body.earlier } : {}), updatedAt: Date.now(), turns: [], artifacts: [], questions: [], messages: (body.history || []).map((m, i) => ({ id: 'h' + i, author: m.role === 'user' ? 'user' : body.leadId, content: m.content, at: m.ts || 1 })) }; s.groups.set(made.id, made); return yes(made); }
    if (!g) return reply({ ok: false, error: 'Group not found' }, 404);
    if (!body) return yes(g);
    g.revision++;
    if (body.op === 'invite' && !g.members.includes(body.agentId)) g.members.push(body.agentId);
    if (body.op === 'attach') g.artifacts.push({ id: 'art' + (g.artifacts.length + 1), attachmentKey: body.key, agentId: 'user', name: body.name, text: Buffer.from(body.content, 'base64').toString() });
    if (body.op === 'send') g.messages.push({ id: 'm' + g.messages.length, key: body.key, author: 'user', content: body.text, at: Date.now(), artifactIds: body.artifactIds });
    if (body.op === 'answerQuestion') { const q = g.questions.find(x => x.id === body.questionId); q.state = 'answered'; q.answer = body.text; }
    return yes(structuredClone(g));
  };
  // a page that is gone took its runs with it: what was written of them is part of their chats now
  s.cut = () => live.clear();
  s.write = (chat, role, content, extra) => s.store.append(Object.assign({ streamId: chat, agentId: 'agent', role, content }, extra));
  // the only thing a chat's agent can read is a file stored for that agent
  s.fileFor = p => (s.uploads.find(f => f.path === p) || {}).agent;
  return s;
}

/* a microphone the test speaks through (the browser's own recognizer: ?stt=web) */
function makeMic(list) {
  return class {
    constructor() { list.push(this); }
    start() { this.on = true; } abort() { this.on = false; setTimeout(() => this.onend && this.onend(), 0); }
    stop() { this.stopped = true; }                        // finished talking; the words are still being worked out
    hear(text) { this.onresult({ resultIndex: 0, results: [Object.assign([{ transcript: text }], { isFinal: false })] }); }
    async finish(text) { if (text) this.onresult({ resultIndex: 0, results: [Object.assign([{ transcript: text }], { isFinal: true })] }); this.on = false; this.onend(); await settle(); }
  };
}

async function open(opts) {
  const o = opts || {}, disk = o.disk || new Map(), station = o.station || makeStation(), mics = [];
  const crew = o.crew || [{ id: 'agent', name: 'NOVA', color: '#ffd34a' }, { id: 'mira', name: 'MIRA', color: '#8fd3ff' }, { id: 'finn', name: 'FINN', color: '#b0ffa0' }];
  const { window, document } = Dom.page('<ul id="workstreams"></ul>' + PANEL);
  station.crew = crew; if (!o.beside) station.cut();   // beside: a second window of a StarNet that is open already
  const page = { saves: 0, focused: '', toasts: [], windows: [], station, disk, document, gone: false };   // gone: the window is closed, so it writes and asks nothing more
  const store = { getItem: k => disk.has(k) ? disk.get(k) : null, setItem: (k, v) => { if (!page.gone) disk.set(k, String(v)); }, removeItem: k => { if (!page.gone) disk.delete(k); }, key: i => [...disk.keys()][i] ?? null, get length() { return disk.size; } };
  const Recognizer = makeMic(mics), errors = [], slow = new Map();
  const ctx = vm.createContext(Object.assign(window, {
    console: { log() {}, info() {}, debug() {}, warn() {}, error: (...a) => { errors.push(a.map(String).join(' ')); } },
    // a slow timer (a poll, a retry) never keeps the test's own process alive
    setTimeout: (fn, ms, ...more) => { const t = setTimeout(fn, ms, ...more); if (ms > 400) { t.unref(); slow.set(t, { fn, ms }); } return t; }, clearTimeout: t => { slow.delete(t); clearTimeout(t); }, setInterval: () => 0, clearInterval() {}, queueMicrotask, setImmediate, performance, structuredClone, requestAnimationFrame: fn => setTimeout(() => fn(Date.now()), 0), cancelAnimationFrame: clearTimeout,
    AbortController, AbortSignal, DOMException, URL: Object.assign(function (...a) { return new URL(...a); }, { createObjectURL: () => 'blob:' + Math.random(), revokeObjectURL() {} }), URLSearchParams, TextEncoder, TextDecoder, ReadableStream, Response, Headers, Blob, File, crypto, btoa, atob,
    document, localStorage: store, sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} }, fetch: (url, init) => page.gone ? new Promise(() => {}) : station.answer(String(url), init),
    location: { href: 'http://127.0.0.1:8787/', origin: 'http://127.0.0.1:8787', protocol: 'http:', hostname: '127.0.0.1', pathname: '/', search: o.search || '?stt=web', hash: '' },
    navigator: { userAgent: 'test', platform: 'Win32', language: 'en-US', onLine: true }, SpeechRecognition: Recognizer, webkitSpeechRecognition: Recognizer,
    getComputedStyle: () => ({ getPropertyValue: () => '', transform: 'none', overflowY: 'auto' }), getSelection: () => '', matchMedia: () => ({ matches: true, addEventListener() {}, addListener() {} }),
    ResizeObserver: class { observe() {} unobserve() {} disconnect() {} }, MutationObserver: class { observe() {} disconnect() {} }, IntersectionObserver: class { observe() {} disconnect() {} },
    FileReader: class { readAsDataURL(f) { f.arrayBuffer().then(b => { this.result = 'data:' + (f.type || 'text/plain') + ';base64,' + Buffer.from(b).toString('base64'); this.onload(); }, () => this.onerror()); } },
    Event: class { constructor(type, init) { Object.assign(this, Dom.event(type, init)); } }, CustomEvent: class { constructor(type, init) { Object.assign(this, Dom.event(type, init)); } },
    SFX: new Proxy({}, { get: () => () => {} }), World: { setActivity() {}, setActivityFor() {}, focusAgent() {}, say() {} },
    StationUI: { notify: (text, cls, cat, extra) => { page.toasts.push({ text: String(text), cls, go: extra && extra.go }); }, focusProvider: id => { page.windows.push('provider:' + id); }, flashSave() {}, refreshSave() {}, seenSession() {}, refreshCrew() {} },
    __crew: crew, __page: page
  }));
  vm.runInContext('var window = globalThis, self = globalThis; Date.now = (now => () => now() + __page.station.late)(Date.now);', ctx);
  disk.set('starnet.model', disk.get('starnet.model') || 'm');
  for (const rel of SCRIPTS(o.also)) script(rel).runInContext(ctx);
  vm.runInContext(APP_PART, ctx, { filename: 'app.js (lifted)' });
  const get = name => vm.runInContext('typeof ' + name + ' === "undefined" ? undefined : ' + name, ctx);
  const { Workstreams, Chat, GroupChat, Harness, Save, App, Voice, Channels } = Object.fromEntries(['Workstreams', 'Chat', 'GroupChat', 'Harness', 'Save', 'App', 'Voice', 'Channels'].map(n => [n, get(n)]));
  Harness.setProv('ollama'); Harness.setModel('m');
  // what app.js does with a save on the way in: the chats, then the open one on screen, then the first save
  const saved = Save.load(); Workstreams.init(saved || {});
  Voice.init({ name: 'NOVA' }); Chat.init({ system: 'S', name: 'NOVA', ws: Workstreams.active(), onTurn: App.persist }); App.persist(); if (!o.uninit) get('RemoteSessions').init();   // uninit: a slow first load, whose station started before remotesessions.js was there (app.js skips it)
  const input = document.getElementById('chat-input'), fire = (target, type, fields) => target.dispatchEvent(Dom.event(type, fields));
  Object.assign(page, {
    ctx, get, errors, Workstreams, Chat, GroupChat, Harness, App, Voice, Channels, input, settle, sleep,
    // a chat with an agent that already has something said in it
    chat(title, agent) { const w = Workstreams.create(title, { agentId: agent || 'agent', activate: false }); w.history.push({ role: 'user', content: 'hello', ts: 1000 }, { role: 'assistant', content: 'hi', ts: 1001 }); station.write(w.id, 'user', 'hello', { ts: 1000 }); station.write(w.id, 'assistant', 'hi', { ts: 1001 }); return w; },
    async go(w) { App.openWorkstream(w.id || w); await settle(); return page.now(); },
    now: () => Workstreams.active(),
    // typing replaces what is in the box, as select-all and type does; add() goes on from what is there
    type(text) { input.focus(); input.value = text; fire(input, 'input', { inputType: 'insertText' }); return page; },
    add(text) { return page.type(input.value + text); },
    press(key, fields) { input.focus(); const ev = Dom.event('keydown', Object.assign({ key }, fields)); input.dispatchEvent(ev); return ev; },
    async send(text) { if (text != null) page.type(text); page.press('Enter'); await settle(); },
    // files pasted into the message box: paste('plan.txt') returns before one byte is read, attach() once they are uploaded
    paste(...names) { fire(input, 'paste', { clipboardData: { files: names.map(n => new File(['inside ' + n], n, { type: 'text/plain' })) } }); },
    async attach(...names) { page.paste(...names); await settle(); },
    box: () => input.value,
    chips: () => [...document.querySelectorAll('#chat-attach-strip .chat-attach-chip')],
    files: () => page.chips().map(c => c.querySelector('.nm').textContent + (c.classList.contains('uploading') ? ' (uploading)' : c.classList.contains('err') ? ' (failed)' : '')),
    // the × on a file's chip
    async unattach(name) { page.chips().find(c => c.querySelector('.nm').textContent === name).querySelector('.rm').click(); await settle(); },
    pills: () => [...document.querySelectorAll('#chat-queued .queued-pill')].map(p => p.textContent),
    lines: () => [...document.querySelectorAll('#chat-log .cmsg, #chat-log .sys, #chat-log .nudge')].map(r => r.textContent.replace(/\s+/g, ' ').trim()),
    log: () => document.getElementById('chat-log').textContent,
    // time passes on the page's clock and the station's (timers stay in real time)
    pass(ms) { station.late += ms; },
    // …and one that was set for exactly ms (or one that ms(its time) picks) runs now
    async ring(ms) { for (const [t, one] of [...slow]) if (typeof ms === 'function' ? ms(one.ms) : one.ms === ms) { clearTimeout(t); slow.delete(t); one.fn(); } await settle(); },
    mic: () => mics[mics.length - 1],
    // leave the page the way a closed window does: hidden, then gone
    async close() { document.visibilityState = 'hidden'; document.hidden = true; document.dispatchEvent(Dom.event('visibilitychange')); window.dispatchEvent(Dom.event('pagehide', { bubbles: false })); page.gone = true; await settle(); },
    reopen: async () => { await page.close(); return open(Object.assign({}, o, { disk, station })); }
  });
  await settle();
  return page;
}

module.exports = { open, settle, sleep, makeStation };
