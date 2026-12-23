/* node test/group-failed-reason.test.js — a group turn that FAILED says why (support report, 2026-11-20).

   A Windows user on ChatGPT (Codex) wrote in: every agent in his group chat showed a red "LARRY LD ENGINEER failed ·
   RETRY", even for "reply with exactly READY", and "the application provides no visible error explanation". The sidecar
   stored the provider's refusal on the turn (turn.reason) the whole time; the group status row printed only the verb
   ("failed") and kept the reason for QUEUED turns alone.

   A. the sidecar (sidecar/group-sessions.js, real coordinator, injected runner): a run that errors leaves its error on the
      failed turn's reason;
   B. the group status row (frontend/app/group-chat.js run in a small DOM, with the REAL frontend/app/friendlyerror.js):
      · a reason the classifier knows reads in its words (the one-on-one chat's sentence), after "failed —";
      · a reason it does not know is shown as recorded, never a generic "try again";
      · a stopped turn still reads "stopped" (its reason is the stop, already said). */
'use strict';
const A = require('./_assert.js');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { makeGroupSessions } = require('../sidecar/group-sessions.js');
const read = p => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

const REFUSAL = "codex http 400 — The 'gpt-6.2-sol' model is not supported when using Codex with a ChatGPT account.";
const ODD = 'Participant unavailable';

class El {
  constructor(tag) { this.tagName = tag; this.children = []; this.attrs = {}; this.dataset = {}; this.events = {}; this.value = ''; this.style = { setProperty() {} }; this._cls = new Set(); const self = this; this.classList = { add: (...c) => c.forEach(x => self._cls.add(x)), remove: (...c) => c.forEach(x => self._cls.delete(x)), toggle: (c, on) => { const v = on === undefined ? !self._cls.has(c) : !!on; if (v) self._cls.add(c); else self._cls.delete(c); return v; }, contains: c => self._cls.has(c) }; }
  get className() { return [...this._cls].join(' '); } set className(v) { this._cls = new Set(String(v || '').split(/\s+/).filter(Boolean)); }
  get isConnected() { return true; }
  setAttribute(k, v) { this.attrs[k] = String(v); if (k === 'id') this.id = v; if (k === 'class') this.className = v; }
  getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
  removeAttribute(k) { delete this.attrs[k]; }
  querySelectorAll() { return []; } querySelector() { return null; }
  addEventListener(k, fn) { (this.events[k] = this.events[k] || []).push(fn); }
  focus() {}
  append(...n) { for (const e of n) { const x = typeof e === 'string' ? Object.assign(new El('#text'), { textContent: e }) : e; if (x.parentElement) x.remove(); x.parentElement = this; this.children.push(x); } }
  appendChild(n) { this.append(n); return n; }
  replaceChildren(...n) { for (const c of this.children) c.parentElement = null; this.children = []; this.append(...n); }
  before(n) { this.parentElement && this.parentElement.append(n); }
  insertBefore(n, ref) { if (n.parentElement) n.remove(); const i = ref ? this.children.indexOf(ref) : -1; n.parentElement = this; if (i < 0) this.children.push(n); else this.children.splice(i, 0, n); return n; }
  get lastElementChild() { return this.children[this.children.length - 1] || null; }
  remove() { if (this.parentElement) { this.parentElement.children = this.parentElement.children.filter(e => e !== this); this.parentElement = null; } }
  get textContent() { return this._text != null ? this._text : this.children.map(c => c.textContent).join(''); }
  set textContent(v) { this._text = String(v); this.children = []; }
}
const settle = async () => { for (let n = 0; n < 80; n++) await Promise.resolve(); };
const all = e => [e, ...e.children.flatMap(all)];
const byClass = (root, c) => all(root).filter(e => e._cls && e._cls.has(c));

// the group status rows, as painted for one group with one turn in the given state/reason
async function paint(turn, withFriendly, turns) {
  const group = { id: 'g1', title: 'Diag', members: ['agent', 'eng'], leadId: 'agent', revision: 3, paused: false, artifacts: [], questions: [],
    messages: [{ id: 'm1', seq: 1, author: 'user', content: 'Reply with exactly: READY', at: 1 }],
    turns: [Object.assign({ id: 't1', origin: 'm1', agentId: 'eng', endedAt: 2 }, turn)] };
  if (turns) group.turns = turns;
  const body = new El('body'), head = new El('head');
  for (const id of ['comms-idbar', 'chat-input', 'chat-log', 'chat-queued', 'chat-inputrow']) { const e = new El('div'); e.id = id; body.append(e); }
  const ws = { id: 'g1', agentId: 'agent', title: 'Diag', conversationMode: 'group', history: [] };
  const roster = [{ id: 'agent', name: 'RICARO' }, { id: 'eng', name: 'LARRY' }];
  const ctx = vm.createContext({
    document: { body, head, createElement: tg => new El(tg), createTextNode: tx => Object.assign(new El('#text'), { textContent: tx }), getElementById: id => all(body).find(e => e.id === id) },
    console, crypto: { randomUUID: () => 'u' }, clearTimeout() {}, setTimeout: () => 1, queueMicrotask,
    fetch: async url => (!/\?id=/.test(String(url))
      ? { status: 200, ok: true, json: async () => ({ ok: true, result: { roster, groups: [group] } }) }
      : { status: 200, ok: true, json: async () => ({ ok: true, result: group }) }),
    Chat: { consentPhrase: () => '', consentInspect: () => null, clockLabel: () => '', breakLabel: () => '' },
    App: { pushRoster: async () => {}, agents: () => roster, persist() {}, refreshRail() {}, openWorkstream() {} },
    StationUI: { notify() {}, toggleTerm() {}, closeTerm() {} },
    Workstreams: { get: id => (id === 'g1' ? ws : null), list: () => [ws], activeId: () => 'g1', adopt: o => Object.assign(ws, o), generalId: () => 'home' }
  });
  if (withFriendly) vm.runInContext(read('frontend/app/friendlyerror.js') + '\nglobalThis.Friendly = Friendly;', ctx);
  vm.runInContext(read('frontend/app/group-chat.js') + '\nglobalThis.GroupChat = GroupChat;', ctx);
  ctx.GroupChat.bind(ws); await settle();
  const states = ctx.document.getElementById('gc-states');
  return { states, log: ctx.document.getElementById('gc-log'), rows: states ? byClass(states, 'gc-state') : [], Friendly: ctx.Friendly };
}

(async () => {
  /* ---- A. the sidecar keeps the run's error on the failed turn ---- */
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'group-failed-'));
  let seq = 0;
  const api = makeGroupSessions({ fs, path, root, now: () => ++seq, id: () => 'id' + (++seq), log: () => {},
    roster: () => [{ id: 'agent', name: 'RICARO' }, { id: 'eng', name: 'LARRY' }],
    execute: async o => { o.emit('agent.run.start', { runId: o.runId }); o.emit('agent.run.error', { runId: o.runId, message: REFUSAL }); return { reason: 'error', messages: [] }; },
    readFile: async () => ({ name: 'x.md', content: 'aGk=', bytes: 2, hash: 'h' }), decodeFile: f => ({ text: 'hi', hash: f.hash }), uploadFile: (name, content) => ({ name, content, hash: 'h' }) });
  await api.ready;
  const g = await api.create({ members: ['agent', 'eng'] });
  await api.send(g.id, { key: 'k1', text: 'Reply with exactly: READY' });
  await api.idle(g.id);
  const t = (await api.get(g.id)).turns.at(-1);
  A.eq([t.state, t.reason], ['failed', REFUSAL], 'the failed turn carries the provider\'s refusal as its reason');
  fs.rmSync(root, { recursive: true, force: true });

  /* ---- B. the status row says it ---- */
  let p = await paint({ state: 'failed', reason: REFUSAL }, true);
  A.ok(p.Friendly && p.Friendly.friendlyError, 'fixture: the real classifier loaded');
  const known = p.Friendly.friendlyError(new Error(REFUSAL), null, { engineAlive: true });
  A.ok(known.kind !== 'unknown' && known.userMessage, 'fixture: the classifier knows this refusal (' + known.kind + ')');
  A.eq(p.rows.length, 1, 'one status row for the failed last turn');
  let what = p.rows[0] ? byClass(p.rows[0], 'gc-what').map(e => e.textContent).join(' ') : '';
  A.eq(what, 'failed — ' + known.userMessage, 'a known refusal reads in the classifier\'s words: ' + what);
  A.ok(p.rows[0] && p.rows[0]._cls.has('bad'), 'still in the failure tone');
  A.ok(p.rows[0] && all(p.rows[0]).some(e => e.tagName === 'button' && e.textContent === 'RETRY'), 'RETRY stays');

  p = await paint({ state: 'failed', reason: ODD }, true);
  what = p.rows[0] ? byClass(p.rows[0], 'gc-what').map(e => e.textContent).join(' ') : '';
  A.eq(what, 'failed — ' + ODD, 'a reason the classifier does not know is shown as recorded: ' + what);

  p = await paint({ state: 'failed', reason: REFUSAL }, false);
  what = p.rows[0] ? byClass(p.rows[0], 'gc-what').map(e => e.textContent).join(' ') : '';
  A.eq(what, 'failed — ' + REFUSAL, 'with no classifier on the page, the recorded reason itself');

  p = await paint({ state: 'interrupted', reason: ODD }, true);
  what = p.rows[0] ? byClass(p.rows[0], 'gc-what').map(e => e.textContent).join(' ') : '';
  A.eq(what, 'interrupted — ' + ODD, 'an interrupted turn says why too');

  p = await paint({ state: 'failed', reason: 'word '.repeat(200) }, true);
  what = p.rows[0] ? byClass(p.rows[0], 'gc-what').map(e => e.textContent).join(' ') : '';
  A.eq(what.length, 'failed — '.length + 300, 'a very long reason is cut to 300 characters');

  /* audit 11-22: a reason the classifier does not know is readable and safe, still never a generic "try again" */
  const whatOf = async reason => { const q = await paint({ state: 'failed', reason }, true); return q.rows[0] ? byClass(q.rows[0], 'gc-what').map(e => e.textContent).join(' ') : ''; };
  what = await whatOf('anthropic http 400 {"type":"error","error":{"type":"invalid_request_error","message":"prompt is too long: 250000 tokens > 200000 maximum"}}');
  A.eq(what, 'failed — anthropic http 400 — prompt is too long: 250000 tokens > 200000 maximum', 'a provider JSON body reads as its own message: ' + what);
  what = await whatOf("ENOENT: no such file or directory, open 'C:\\Users\\andro\\secret\\notes.json'");
  A.ok(/…notes\.json/.test(what) && !/Users|andro|secret/.test(what), 'a path on this computer is cut to its file name: ' + what);
  what = await whatOf('/home/sam/projects/app/run.log: permission denied');
  A.ok(/…run\.log/.test(what) && !/sam|projects/.test(what), 'a POSIX home path too: ' + what);
  what = await whatOf('upstream said token=sk-ant-api03-ABCDEFGHIJKLMNOPQRSTUVWXYZ012345 is bad');
  A.ok(/\[key hidden\]/.test(what) && !/ABCDEFGHIJ/.test(what), 'a key-shaped token is hidden: ' + what);
  what = await whatOf('The operation was aborted due to timeout');
  A.eq(what, 'failed — the model took too long to answer (timed out)', 'a timeout is not read as the Commander\'s STOP: ' + what);

  // an outside agent's reason names what RETRY may repeat, so it is shown whole (0.17 finding D1), commands it ran never read as the cause
  const acted = 'Antigravity stopped: its program closed (exit code 3). It had already done: ' + 'npm run publish -- --package one-with-a-long-name; '.repeat(6) + 'git rebase --abort. Trying again may repeat that.';
  what = await whatOf(acted);
  A.ok(acted.length > 300 && acted.length < 600, 'fixture: longer than an ordinary reason is shown');
  A.eq(what, 'failed — ' + acted, 'what it had already done is there to the last word, beside RETRY');

  // Every failed reply in an @all round remains actionable, including an earlier participant.
  const fail = { id: 'tf', origin: 'm1', agentId: 'eng', state: 'failed', reason: ODD };
  const success = { id: 'tc', origin: 'm1', agentId: 'agent', state: 'completed' };
  for (const turns of [[fail, success], [success, fail]]) {
    const round = await paint({}, true, turns);
    A.eq(round.rows.length, 1, 'the failed turn is shown in either order');
    A.ok(round.states.textContent.includes(ODD) && round.states.textContent.includes('RETRY'), 'both reason and retry stay visible');
    A.eq(round.rows[0].attrs['data-turn-id'], 'tf', 'the retry belongs to the failed member');
  }
  const later = await paint({}, true, [fail, success, { ...success, id: 'next', origin: 'm2' }]);
  A.ok(later.log.textContent.includes(ODD) && later.log.textContent.includes('RETRY'), 'older round failure travels with the original message');
  const fixed = await paint({}, true, [fail, success, { ...fail, id: 'new', state: 'completed', retryOf: fail.id }]);
  A.ok(fixed.log.textContent.includes('READY') && !fixed.states.textContent.includes('RETRY') && !fixed.log.textContent.includes('RETRY'), 'a retried failure is retired');
  const approval = await paint({ state: 'waiting for approval', approval: { promptId: 'a', tool: 'test', expiresAt: 1950000061000 } }, true);   // one second into a minute
  const by = new Date(1950000120000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  A.ok(approval.states.textContent.includes('No answer by ' + by + ': it won\'t run') && approval.states.textContent.includes('Approve once'), 'a pending action shows its deadline in a chat\'s words, to the next full minute, and its decision');
  A.report('group-failed-reason');
})().catch(e => { console.error(e); process.exit(1); });
