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

  // Descriptions explain what the other agents see. Moving focus alone must never opt into more turns.
  {
    const p = page(base()); p.G.bind(p.ws); await p.settle();
    const bar = p.el('gc-modes'), info = p.el('gc-mode-info');
    const lead = p.el('gc-mode-lead'), discussion = p.el('gc-mode-discussion'), independent = p.el('gc-mode-independent');
    const trigger = p.el('gc-audience');
    A.eq([info.attrs.role, trigger.hidden, info.textContent], ['status', false, 'NOVA replies'], 'the visible control names the default responder');
    A.ok(bar.hidden && trigger.attrs['aria-expanded'] === 'false', 'the reply choices start collapsed');
    A.ok(!p.text('gc-log').includes('GROUP CHAT') && !p.text('gc-log').includes('leads ·'), 'no duplicate roster or stale mode in history');
    trigger.events.click[0]();
    A.eq([bar.hidden, trigger.attrs['aria-expanded']], [false, 'true'], 'the control opens the reply choices');
    let focused = lead;
    for (const [button, meaning] of [[lead, /NOVA only.*@name/i], [discussion, /in order.*earlier replies/i], [independent, /separately.*NOVA compares.*extra turn/i]]) {
      A.ok(meaning.test(button.textContent), button.id + ' explains the result directly in the menu');
      button.focus = () => { focused = button; };
    }
    const move = (key, expected, mods = {}, handled = true) => {
      let prevented = false, stopped = false;
      const event = { key, target: focused, ...mods, preventDefault() { prevented = true; }, stopPropagation() { stopped = true; } };
      for (const fn of bar.events.keydown) fn(event);
      A.eq([focused.id, prevented, stopped], [expected.id, handled, handled], key + ' moves focus only for unmodified navigation keys');
    };
    move('ArrowLeft', independent); move('ArrowRight', lead); move('ArrowRight', discussion);
    move('ArrowUp', lead); move('ArrowDown', discussion);
    move('End', independent); move('Home', lead); move('ArrowRight', lead, { ctrlKey: true }, false); move('Tab', lead, {}, false);
    const pressed = () => bar.children.filter(b => b.attrs['aria-pressed'] === 'true').map(b => b.id);
    A.eq([pressed(), info.textContent, p.posts.length], [[lead.id], 'NOVA replies', 0], 'navigation alone neither changes mode nor sends anything');
    discussion.events.click[0]();
    A.eq([pressed(), info.textContent, bar.hidden], [[discussion.id], 'All in order', true], 'choosing closes the menu and changes who replies');
    A.ok(/in order/.test(p.el('chat-input').placeholder), 'the input follows the discussion setting');
    A.ok(/All in order/.test(trigger.attrs['data-tip']) && !trigger.attrs.title, 'one current station tooltip after switching the audience');
    trigger.events.click[0]();
    independent.events.click[0]();
    A.eq([pressed(), info.textContent], [[independent.id], 'Separate replies'], 'the separate answer choice changes the label');
    A.ok(/separate/.test(p.el('chat-input').placeholder), 'the separate answer choice changes the input hint');
    trigger.focus = () => { focused = trigger; };
    trigger.events.click[0](); move('Escape', trigger);
    A.ok(bar.hidden && trigger.attrs['aria-expanded'] === 'false', 'Escape dismisses the chooser');
    const solo = page(base({ members: ['agent'], messages: [], turns: [] })); solo.G.bind(solo.ws); await solo.settle();
    A.ok(solo.el('gc-audience').hidden, 'hide the choice when only one participant remains');
    A.eq(solo.text('gc-mode-info'), 'NOVA replies', 'one remaining participant cannot produce a comparison');
  }

  // An omission belongs to the affected reply only, even when its turn updates after the message was painted.
  {
    const g = base(), p = page(g); p.G.bind(p.ws); await p.settle();
    const notes = () => p.log().filter(n => n.classList.contains('gc-image-omitted'));
    A.eq(notes().length, 0, 'no warning without an omission reported by the host');
    g.turns[1].imagesOmitted = true; g.revision++;
    p.ctx.performance.now = () => 1e9 + 2000; await p.poll();
    const affected = notes()[0];
    A.eq([notes().length, affected?.parentElement.attrs['data-message-id']], [1, 'b1'], 'only the affected agent reply gains a warning on refresh');
    A.ok(/model received a request without its images/i.test(affected?.textContent), 'the warning describes the request, not what the model understood');
    const saved = page(g); saved.G.bind(saved.ws); await saved.settle();
    A.eq(saved.log().filter(n => n.classList.contains('gc-image-omitted')).length, 1, 'the warning survives reopening the conversation');
    delete g.turns[1].imagesOmitted;
    g.turns[1].imagesOverBudget = 1; g.turns[1].attachmentsMissing = 1;
    const partial = page(g); partial.G.bind(partial.ws); await partial.settle();
    const note = partial.log().find(n => n.classList.contains('gc-image-omitted')).textContent;
    A.ok(/size limit/i.test(note) && /unavailable/i.test(note) && !/without its images/i.test(note), 'missing or oversized files can coexist with received images');
  }

  // A clicked speaker is the fallback while a manual address is in the composer.
  {
    const p = page(base()); p.G.bind(p.ws); await p.settle();
    const box = p.el('chat-input');
    const type = value => { box.value = value; for (const fn of box.events.input) fn(); };
    const select = () => p.log().find(e => e.attrs['aria-label'] === 'Reply to COPY').events.click[0]();
    const send = async () => { A.ok(await p.G.sendText(box.value), 'message sent'); return p.posts.at(-1); };
    type('Keep the draft'); select();
    A.eq(p.text('gc-mode-info'), 'To COPY', 'a clicked recipient replaces the mode explanation');
    p.el('gc-mode-lead').events.click[0]();
    A.eq([box.value, p.text('gc-recipients'), p.text('gc-mode-info')],
      ['Keep the draft', '', 'NOVA replies'], 'reselecting the current mode clears the target and preserves the draft');
    const plain = await send();
    A.eq([plain.recipients, plain.replyTo, !!plain.all], [[], null, false], 'neither the target nor its reply reference leaks into the next send');
    select();
    A.ok(p.text('gc-recipients').includes('COPY'), 'clicked speaker is selected');
    type('@NOVA please review');
    A.eq(p.text('gc-recipients'), '', 'a pasted mention takes precedence over the clicked speaker');
    A.ok(!box.placeholder.includes('COPY'), 'the composer no longer names the overridden recipient');
    type('please review');
    A.ok(p.text('gc-recipients').includes('COPY'), 'removing the mention restores the clicked speaker');
    for (const example of ['> @NOVA', 'Example `say @NOVA', '```text\n@NOVA']) {
      type(example);
      A.eq(p.el('gc-mentions').children.length, 0, 'Enter must not select an agent inside a quote or code example');
    }
    type('> @NOVA\n```text\n@NOVA\n```\n@NOV');
    A.ok(p.el('gc-mentions').children.length, 'autocomplete resumes outside the quote and code fence');
    type('Example `@NOVA`\n> @all quoted\n```\n@NOVA\n```');
    A.ok(p.text('gc-recipients').includes('COPY'), 'code and quoted mentions leave the clicked speaker selected');
    const reply = await send();
    A.eq([reply.recipients, reply.replyTo], [['copy'], 'b1'], 'the clicked speaker and original message travel together');
    for (const mention of ['@NOVA please review', '@all please review']) {
      type(''); select(); type(mention);
      A.eq(p.text('gc-recipients'), '', mention + ' hides the fallback recipient');
      A.eq([p.text('gc-mode-info'), p.el('gc-mode-lead').attrs['aria-pressed']], [mention.startsWith('@all') ? 'All in order' : '@NOVA', 'true'], 'a typed address explains this turn without changing the selected mode');
      const sent = await send();
      A.eq([sent.text, sent.recipients, sent.replyTo], [mention, [], null], 'only the typed address determines who receives this message');
    }
  }
  {
    const p = page(base({ questions: [{ id: 'q1', agentId: 'agent', state: 'pending', question: 'What was the example?' }] }));
    p.G.bind(p.ws); await p.settle();
    A.eq(p.text('gc-mode-info'), 'Answering NOVA', 'a waiting question takes precedence over the selected mode');
    p.ctx.Composer = { touched() {}, hasAttachments: () => true }; p.G.refreshRecipients();
    A.ok(/New request/.test(p.el('gc-audience').attrs['data-tip']) && !p.el('chat-input').placeholder.startsWith('Answer '), 'a staged file cannot be an answer to a pending question');
    p.ctx.Composer.hasAttachments = () => false; p.G.refreshRecipients();
    p.log().find(e => e.attrs['aria-label'] === 'Reply to NOVA').events.click[0]();
    await p.G.sendText('> @COPY was the example');
    A.eq([p.posts.at(-1).op, p.posts.at(-1).questionId], ['answerQuestion', 'q1'], 'a quote does not redirect a pending answer');
    A.eq(p.text('gc-recipients'), '', 'answering a clicked asker clears that target');
  }
  {
    const p = page(base()); p.crew[1].name = 'All'; p.G.bind(p.ws); await p.settle();
    const box = p.el('chat-input'); box.value = '@Al'; for (const fn of box.events.input) fn();
    const choices = all(p.el('gc-mentions')).filter(e => e.attrs.role === 'option');
    A.eq(choices.length, 2, 'both the broadcast and a person named All can be selected');
    await choices[1].events.click[0](); await p.settle();
    A.eq(box.value, '@copy ', 'choosing a person named All uses a stable, non-broadcast address');
  }

  // OV10. Exercise the real composer's draft lifecycle. The coordinator records a send once per key,
  // before the page receives its acknowledgment, even if the response is lost on the way back.
  async function replyPage(firstAck, group = base()) {
    const p = page(group), input = p.el('chat-input'), other = { id: 'other', agentId: 'agent', history: [] };
    p.ctx.Workstreams.all = () => [p.ws, other];
    p.ctx.Workstreams.watchUnsent = () => {};
    vm.runInContext(read('frontend/app/composer.js') + '\nglobalThis.Composer = Composer;', p.ctx);
    const C = p.ctx.Composer;
    C.connect({ input, files: () => [], set() {}, changed: () => p.G.refreshRecipients(), agent: () => 'agent', waiting: () => [], held: () => false });
    const show = async ws => { p.leave(ws.id); C.show(ws); p.G.bind(ws); await p.settle(); };
    await show(p.ws);
    const transport = p.ctx.fetch, delivered = new Map();
    p.ctx.fetch = async (url, opts) => {
      const response = await transport(url, opts);
      if (opts?.body) {
        const request = p.posts.at(-1);
        if (!delivered.has(request.key)) delivered.set(request.key, [request.text, request.recipients, request.replyTo]);
        if (p.posts.length === 1) await firstAck();
      }
      return response;
    };
    const type = text => { input.value = text; for (const fn of input.events.input) fn(); };
    const select = name => p.log().find(e => e.attrs['aria-label'] === 'Reply to ' + name).events.click[0]();
    const send = async () => {
      const text = input.value.trim(), ok = await p.G.sendText(text, { attachments: [], attachmentAgent: p.ws.agentId });
      if (ok) C.sent(p.ws.id, text, []);
      return ok;
    };
    return { p, input, type, select, send, deliveries: () => [...delivered.values()], roundTrip: async () => { await show(other); await show(p.ws); } };
  }
  {
    let release;
    const pending = new Promise(resolve => { release = resolve; });
    const t = await replyPage(() => pending);
    t.type('First message');
    const first = t.send(); await t.p.settle();
    A.eq(t.deliveries(), [['First message', [], null]], 'the first request reached the group before its response');
    A.eq(await t.send(), false, 'a second send while waiting cannot submit the first message twice');
    t.type('Second message'); t.select('COPY');
    release(); A.ok(await first, 'the earlier send completed');
    A.eq([t.input.value, t.p.text('gc-mode-info')], ['Second message', 'To COPY'], 'late acknowledgment preserves the new words and target');
    A.ok(await t.send(), 'send the newer draft');
    A.eq(t.deliveries(), [['First message', [], null], ['Second message', ['copy'], 'b1']], 'the newer draft goes to the selected speaker');
    A.eq(t.p.posts.length, 2, 'only two requests were made');
  }
  for (const scenario of ['unchanged', 'switch chats', 'change target']) {
    const t = await replyPage(() => { throw new Error('Response lost after commit'); });
    const original = ['Please check', ['copy'], 'b1'];
    t.type(original[0]); t.select('COPY');
    A.eq(await t.send(), false, scenario + ': a lost acknowledgment leaves the send unconfirmed');
    A.eq(t.deliveries(), [original], scenario + ': original send was committed');
    if (scenario === 'switch chats') await t.roundTrip();
    const changed = scenario === 'change target';
    if (changed) t.select('NOVA');
    A.eq([t.input.value, t.p.text('gc-mode-info')], [original[0], changed ? 'To NOVA' : 'To COPY'], scenario + ': draft and target before retry');
    A.ok(await t.send(), scenario + ': retry was acknowledged');
    const [first, retry] = t.p.posts;
    A.ok(first.key && retry.key && (first.key !== retry.key) === changed, scenario + ': only a new target needs a new key');
    const expected = changed ? [original, [original[0], ['agent'], 'a1']] : [original];
    A.eq(t.deliveries(), expected, scenario + ': retries do not duplicate or silently redirect a delivery');
    A.eq([t.input.value, t.p.G.aimOf(t.p.ws.id)], ['', null], scenario + ': the confirmed draft and target clear together');
    t.type(original[0]); t.select(changed ? 'NOVA' : 'COPY');
    A.ok(await t.send(), scenario + ': an intentional repeat after confirmation succeeds');
    A.eq(t.deliveries(), [...expected, expected.at(-1)], scenario + ': the repeat creates one fresh delivery');
  }

  // A message whose answer got lost is remembered for its retry, never for longer: the same words typed later are a new message.
  {
    const t = await replyPage(() => { throw new Error('Response lost after commit'); });
    t.type('ok'); await t.send();
    t.type(''); t.type('ok');
    A.ok(await t.send(), 'the same words after the box was emptied');
    A.eq(t.p.posts.map(p => p.text).join() + (t.p.posts[0].key !== t.p.posts[1].key), 'ok,oktrue', 'go as a second message');
  }
  {
    const g = base(), t = await replyPage(() => { throw new Error('Response lost after commit'); }, g);
    t.type('ok'); await t.send();
    t.type('okay'); t.type('ok'); await t.send();
    A.eq(t.p.posts[1].key, t.p.posts[0].key, 'while nobody knows whether it arrived, words typed over and back are its retry');
    const u = await replyPage(() => { throw new Error('Response lost after commit'); }, g);
    u.type('ok'); await u.send();
    g.messages.push({ id: 'm9', seq: g.messages.length + 1, author: 'user', content: 'ok', at: 9, key: u.p.posts[0].key }); g.revision++;
    await u.roundTrip();
    u.type('o'); u.type('ok'); await u.send();
    A.ok(u.p.posts[1].key !== u.p.posts[0].key, 'seen in the chat, it is done: typed again it is a new message');
  }
  {
    const t = await replyPage(() => {}), through = t.p.ctx.fetch;
    let no = true;
    t.p.ctx.fetch = async (url, opts) => { const r = await through(url, opts); return opts?.body && no ? { status: 409, ok: false, json: async () => ({ ok: false, error: 'Finish pending replies first' }) } : r; };
    t.type('ok'); A.eq(await t.send(), false, 'the station refuses');
    no = false; A.ok(await t.send(), 'and takes it at the next press');
    A.ok(t.p.posts[1].key !== t.p.posts[0].key, 'which asks anew: nothing of the refused one is under way');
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
    const news = base({ updatedAt: 6000 }); news.messages.push({ id: 'n', author: 'copy', content: 'new words', at: 5000 });
    const q = page(news); q.G.bind(q.ws); q.leave('other'); await q.settle();
    A.eq([q.ws.lastActiveAt, q.ws.lastReadAt], [5000, 10], 'one that is not the open chat stays unread: it is as new as its last message');
    const same = page(base({ updatedAt: 6000 })); same.G.bind(same.ws); same.leave('other'); await same.settle();
    A.eq([same.ws.lastActiveAt, same.ws.lastReadAt], [10, 10], '…a change without a message (a new name) is not news');
  }
  A.report('group-page.test');
})().catch(e => { console.error(e); process.exitCode = 1; });
