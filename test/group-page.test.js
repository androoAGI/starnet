/* node test/group-page.test.js — what the group chat page says and does (0.17 sweep, package B). The REAL
   frontend/app/group-chat.js runs in a vm over a small DOM and a fake /api/groups (as test/group-paint-index.test.js):
     1. B6: a group whose project folder is gone says that it works without it, in its header line and once in the transcript;
        a chat turned into a group says the folder came with it (anchored), so a lost one does not refuse the conversion;
     2. B10: renaming an agent repaints the open group's header and speaker names;
     3. B1: every built-in slash command is decided for a group (runs / refused), a refusal is said on the group's own line
        and keeps the typed text, and /title renames through the group's own rename;
     4. B9: a group exports its own copy: the person's words, and who said what;
     5. F8: a group that is open is read while it moves, so it is not unread when it is left. */
'use strict';
const A = require('./_assert.js');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

class El {
  constructor(tag) { this.tagName = tag; this.children = []; this.attrs = {}; this.dataset = {}; this.events = {}; this.value = ''; this.style = { setProperty() {} }; this._cls = new Set(); const self = this; this.classList = { add: c => self._cls.add(c), remove: c => self._cls.delete(c), contains: c => self._cls.has(c), toggle: (c, on) => { on === undefined ? (self._cls.has(c) ? self._cls.delete(c) : self._cls.add(c)) : on ? self._cls.add(c) : self._cls.delete(c); } }; }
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
const all = e => [e, ...e.children.flatMap(all)];
const ROOT = 'C:\\work\\atlas';

function page(group, over = {}) {
  const body = new El('body'), head = new El('head');
  for (const id of ['comms-idbar', 'chat-input', 'chat-log', 'chat-queued', 'chat-inputrow']) { const e = new El('div'); e.id = id; body.append(e); }
  const ws = Object.assign({ id: 'g1', agentId: 'agent', title: 'Launch', conversationMode: 'group', history: [], lastActiveAt: 10, lastReadAt: 10 }, over.ws);
  const crew = [{ id: 'agent', name: 'NOVA' }, { id: 'copy', name: 'COPY' }], posts = [], renamed = [], timers = [];
  let seq = 0, activeId = 'g1';
  const ctx = vm.createContext({
    document: { body, head, hidden: false, addEventListener() {}, createElement: t => new El(t), createTextNode: t => Object.assign(new El('#text'), { textContent: t }), getElementById: id => all(body).find(e => e.id === id) },
    console, crypto: { randomUUID: () => 'u' + ++seq }, queueMicrotask, Date, performance: { now: () => 1e9 },
    setTimeout: fn => { timers.push(fn); return timers.length; }, clearTimeout() {},
    fetch: async (url, opts) => {
      let result;
      if (opts && opts.body) { const b = JSON.parse(opts.body); posts.push(b); if (b.op === 'configure') { group.title = b.title || group.title; group.revision++; } result = group; }
      else result = /\?id=/.test(String(url)) ? Object.assign({}, group, { stamp: 'boot.' + group.revision }) : { roster: [{ id: 'agent', name: 'NOVA' }, { id: 'copy', name: 'COPY' }], groups: [] };
      return { status: 200, ok: true, json: async () => ({ ok: true, result: JSON.parse(JSON.stringify(result)) }) };
    },
    Chat: { consentPhrase: () => '', consentInspect: () => null, clockLabel: () => '', breakLabel: () => '', load() {} },
    App: { pushRoster: async () => {}, agents: () => crew, persist() {}, refreshRail() {}, openWorkstream() {},
      sessionControl: { rename: async (id, title) => { await ctx.GroupChat.rename(id, title); ws.title = title; renamed.push([id, title]); return true; } } },
    StationUI: { notify() {}, toggleTerm() {}, closeTerm() {} },
    Workstreams: over.Workstreams ? over.Workstreams(ws) : { get: id => (id === ws.id ? ws : null), list: () => [ws], activeId: () => activeId, adopt: o => Object.assign(ws, o), generalId: () => 'home' }
  });
  vm.runInContext(read('frontend/app/group-chat.js') + '\nglobalThis.GroupChat = GroupChat;', ctx);
  const settle = async () => { for (let n = 0; n < 80; n++) await Promise.resolve(); };
  return { ctx, G: ctx.GroupChat, ws, crew, posts, renamed, settle, el: id => ctx.document.getElementById(id), text: id => ctx.document.getElementById(id).textContent,
    log: () => all(ctx.document.getElementById('gc-log')), leave: id => { activeId = id; }, poll: async () => { const fn = timers.pop(); if (fn) fn(); await settle(); } };
}
const base = over => Object.assign({ id: 'g1', title: 'Launch', members: ['agent', 'copy'], leadId: 'agent', revision: 3, paused: false, artifacts: [], questions: [], updatedAt: 50,
  messages: [{ id: 'u1', author: 'user', content: 'plan it', at: 0 }, { id: 'a1', author: 'agent', content: 'the plan', at: 0, turnId: 't1' }, { id: 'b1', author: 'copy', content: 'the words', at: 0, turnId: 't2' }],
  turns: [{ id: 't1', origin: 'u1', agentId: 'agent', state: 'completed' }, { id: 't2', origin: 'u1', agentId: 'copy', state: 'completed' }] }, over);

(async () => {
  /* ---- 1. B6 ---- */
  for (const [why, header, said] of [
    ['missing', /atlas · folder is gone, this group works without it/, /The project folder “atlas” is no longer there\. This group works without it\./],
    ['removed', /atlas · removed from PROJECTS, this group works without it/, /“atlas” was removed from PROJECTS\. This group works without its folder\./]]) {
    const g = base({ projectRoot: ROOT, projectGone: { root: ROOT, why } });
    for (const t of g.turns) t.folderGone = why;
    g.messages.push({ id: 'u2', author: 'user', content: 'and again', at: 0 }, { id: 'a2', author: 'agent', content: 'again', at: 0, turnId: 't3' });
    g.turns.push({ id: 't3', origin: 'u2', agentId: 'agent', state: 'completed', folderGone: why });
    const p = page(g); p.G.bind(p.ws); await p.settle();
    A.ok(header.test(p.text('gc-project')), why + ': the header line says the group works without the folder — ' + p.text('gc-project'));
    const lines = p.log().filter(e => e._cls.has('gc-transfer')).map(e => e.textContent);
    A.eq(lines.filter(t => said.test(t)).length, 1, why + ': the conversation says it once, not under every message — ' + JSON.stringify(lines));
  }
  {
    // back again: the header has the plain project name, and a later loss is a new event
    const g = base({ projectRoot: ROOT });
    g.turns[0].folderGone = 'missing';
    g.messages.push({ id: 'u2', author: 'user', content: 'back', at: 0 }, { id: 'u3', author: 'user', content: 'lost again', at: 0 });
    g.turns = [g.turns[0], { id: 't3', origin: 'u2', agentId: 'agent', state: 'completed' }, { id: 't4', origin: 'u3', agentId: 'agent', state: 'completed', folderGone: 'missing' }];
    const p = page(g); p.G.bind(p.ws); await p.settle();
    A.eq(p.text('gc-project'), 'Project · atlas', 'a folder that is back is the plain project line');
    A.eq(p.log().filter(e => e._cls.has('gc-transfer')).length, 2, 'lost, back, lost again: said twice');
  }
  {
    const p = page(base({ projectGone: undefined }), { ws: { projectRoot: ROOT } }); p.G.bind(p.ws); await p.settle();
    A.ok(/applies on next send/.test(p.text('gc-project')), 'a folder the group does not have yet still says when it applies');
  }
  {
    const p = page(base(), { ws: { conversationMode: undefined, projectRoot: ROOT, history: [{ role: 'user', content: 'hi' }] } });
    p.G.bind(p.ws); await p.settle();
    await p.G.startWith(['copy']); await p.settle();
    const create = p.posts.find(b => b.op === 'create');
    A.eq([create && create.projectRoot, create && create.anchored], [ROOT, true], 'turning a project chat into a group says the chat already had this folder');
  }

  /* ---- 2. B10 ---- */
  {
    const p = page(base()); p.G.bind(p.ws); await p.settle();
    A.ok(/COPY/.test(p.text('gc-header')) && /COPY/.test(p.text('gc-log')), 'setup: the old name is on screen');
    p.crew[1].name = 'RANGER';
    p.G.crewChanged();
    A.ok(/RANGER/.test(p.text('gc-header')) && !/COPY/.test(p.text('gc-header')), 'the header has the new name at once');
    A.ok(/RANGER/.test(p.text('gc-log')) && !/COPY/.test(p.text('gc-log')), 'and so do the speaker names and the first line — ' + p.text('gc-log'));
    const chat = read('frontend/app/chat.js');
    A.ok(/GroupChat\.crewChanged\(\)/.test(A.fnBody(chat, 'function refreshAgentIdentity(')), 'the rename hook (App.setAgentName → Chat.refreshAgentIdentity) reaches the open group');
  }

  /* ---- 3. B1 ---- */
  {
    const p = page(base()); p.G.bind(p.ws); await p.settle();
    const chat = read('frontend/app/chat.js'), builtin = require('../sidecar/slash.js').BUILTIN_COMMANDS.map(c => c.name);
    const list = chat.slice(chat.indexOf('const FALLBACK_SLASH_COMMANDS'), chat.indexOf('function isSlashOpen'));
    const names = [...new Set([...builtin, ...[...list.matchAll(/name: '([^']+)'/g)].map(m => m[1])])];
    A.ok(names.length > 40, 'setup: the command list is read (' + names.length + ')');
    A.eq(names.filter(n => p.G.slashRule(n) === undefined), [], 'every command is decided for a group (group-chat.js SLASH)');
    A.eq([...Object.keys(p.G.slashRules())].filter(n => !names.includes(n)), [], 'and the list holds no command that does not exist');
    const box = p.el('chat-input'), run = (name, raw, source) => { box.value = raw; return p.G.slash({ name, source: source || 'builtin' }, raw); };
    for (const n of names) {
      const handled = run(n, '/' + n);
      if (handled) { A.ok(p.text('gc-notice').length > 10 && box.value === '/' + n, '/' + n + ' says why it does not run here, and the text stays'); p.G.say(''); }
    }
    for (const [n, raw] of [['new', '/new'], ['clear', '/clear'], ['branch', '/branch'], ['copy', '/copy'], ['resume', '/resume Launch'], ['blueprint', '/blueprint brief'], ['background', '/background write it'] ])
      A.eq([run(n, raw), p.text('gc-notice')], [false, ''], raw + ' does its work in a group');
    A.eq(run('anything', '/anything', 'recipe'), false, 'a recipe fills the message box here too');
    A.eq(run('anything', '/anything', 'skill'), false, 'and so does a skill');
    A.eq(run('standup', '/standup', 'user'), true, 'a command of your own can stand for any other one: refused');
    A.eq(run('made-later', '/made-later', 'server'), true, 'a command nobody decided is refused, never run in silence');
    run('yolo', '/yolo');
    A.ok(/SYSTEM › SETTINGS › PERMISSIONS/.test(p.text('gc-notice')), '/yolo names the place where access is set: ' + p.text('gc-notice'));
    A.ok(read('frontend/app/places.js').includes("'SYSTEM › SETTINGS › PERMISSIONS'"), 'and that place has that name');
    A.eq([run('stop', '/stop'), p.text('gc-notice'), p.posts.length], [true, 'Nothing is running to stop.', 0], '/stop in an idle group does not pause it');
    A.eq(run('title', '/title Autumn launch'), true, '/title is the group’s own'); await p.settle();
    A.eq([p.renamed, p.posts.filter(b => b.op === 'configure').map(b => b.title), box.value, p.text('gc-notice')], [[['g1', 'Autumn launch']], ['Autumn launch'], '', ''], 'it renames the group on the station, and the box is empty after');
    p.ctx.App.sessionControl.rename = async () => { throw new Error('The station did not answer.'); };
    run('title', '/title Other'); await p.settle();
    A.eq([box.value, p.text('gc-notice')], ['/title Other', 'The station did not answer.'], 'a rename that failed says so and keeps the text');
    // chat.js runs every command through one function: the gate is its first act, before the goal check and before the box is emptied
    const calls = [], input = { value: '/yolo', focus() {} }, src = A.fnBody(chat, 'async function runSlash(');
    const runSlash = new Function('activeWs', 'GroupChat', 'input', 'closeSlash', 'autoGrowInput', 'GoalLoop', 'Harness', src + '\nreturn runSlash;')(
      { id: 'g1', conversationMode: 'group' }, { slash: (item, raw) => { calls.push([item.name, raw]); return true; } }, input, () => {}, () => {}, { inputError: () => { throw new Error('reached'); } }, { getProv: () => '' });
    let ran = 0;
    for (const name of ['yolo', 'goal', 'steer']) { input.value = '/' + name; await runSlash({ name, action: name, source: 'builtin', run: () => { ran++; } }); A.eq(input.value, '/' + name, name + ': the text stays'); }
    A.eq([calls.map(c => c[0]), ran], [['yolo', 'goal', 'steer'], 0], 'the group decides first; nothing it refused has run');
    const said = [], enter = new Function('recordSent', 'commandFromLine', 'closeSlash', 'runSlash', 'localLine', 'sayHere', A.fnBody(chat, 'function enterCommand(') + '\nreturn enterCommand;')(
      () => {}, () => null, () => {}, () => {}, t => said.push(['log', t]), t => said.push(['here', t]));
    enter('/nonsense');
    A.eq(said.map(s => s[0]), ['here'], 'an unknown command is said where this chat shows it');
    const here = new Function('activeWs', 'GroupChat', 'localLine', A.fnBody(chat, 'function sayHere(') + '\nreturn sayHere;');
    const heard = []; here({ conversationMode: 'group' }, { say: t => heard.push('group ' + t) }, t => heard.push('log ' + t))('a'); here({}, { say: t => heard.push('group ' + t) }, t => heard.push('log ' + t))('b');
    A.eq(heard, ['group a', 'log b'], 'the group’s line in a group, the transcript in any other chat');
  }

  /* ---- 4. B9 ---- */
  {
    const real = ws => { const c = vm.createContext({ console, Date, setTimeout, clearTimeout }); vm.runInContext(read('frontend/app/workstreams.js') + '\nglobalThis.Workstreams = Workstreams;', c);
      c.Workstreams.init(null); const w = c.Workstreams.adopt({ id: 'g1', title: 'Launch', agentId: 'agent', conversationMode: 'group' }); Object.assign(ws, w); return c.Workstreams; };
    const g = base(); g.messages.push({ id: 'u2', author: 'user', content: 'my key is sk-proj-' + 'Ab12'.repeat(12), at: 0 });
    const p = page(g, { Workstreams: real });
    const md = await p.G.exportBundle('g1', 'markdown'), json = await p.G.exportBundle('g1', 'json');
    A.ok(/## Commander\s+plan it/.test(md.text) && /## NOVA\s+the plan/.test(md.text) && /## COPY\s+the words/.test(md.text), 'the file has your words and the name of each speaker:\n' + md.text);
    A.ok(!/sk-proj-Ab12/.test(md.text + json.text), 'and hides a key like every export does');
    A.eq(json.doc.messages.slice(0, 3).map(m => [m.role, m.speaker, m.content]), [['user', undefined, 'plan it'], ['assistant', 'NOVA', 'the plan'], ['assistant', 'COPY', 'the words']], 'the .json names them too');
  }

  /* ---- 5. F8 ---- */
  {
    const g = base({ updatedAt: 5000 }), p = page(g);
    p.G.bind(p.ws); await p.settle();
    A.eq([p.ws.lastActiveAt, p.ws.lastReadAt >= 5000], [5000, true], 'the group on screen is read as it moves');
    const q = page(base({ updatedAt: 5000 })); q.G.bind(q.ws); q.leave('other'); await q.settle();
    A.eq([q.ws.lastActiveAt, q.ws.lastReadAt], [5000, 10], 'one that is not the open chat stays unread');
  }
  A.report('group-page.test');
})().catch(e => { console.error(e); process.exitCode = 1; });
