'use strict';
/* test/helpers/work-window.js: the real WORK window (windows/workflows.js) with the real Work view (workflowstrip.js) in it, on
   the seeded station. The page is a small real HTML tree, so a test reads what is on screen and presses what a person presses.

     const w = require('./helpers/work-window')({ globals, scripts: ['workflowrehearsal'] });   more of the page, when a test needs it
     w.save('Weekly triage', [{ aid, text }], mode?)   a workflow made in Work, straight into the station's plan
     w.place('Weekly digest', [{ aid, text }])         a conveyor on the floor, in the first room with space
     w.jobs.set(id, record)                            what /api/line-jobs/<id> answers (its transcript turns: w.said[runId])
     await w.win.openJob(id); await w.settle()
     w.keys()                                          the words on every button in the window, in order
     w.press('EDIT WORKFLOW')                          by its words, or by a selector ('.wf-node[data-step="…"]')
     w.type('#ws-run-input', 'text'); w.$('.wfw-result'); w.text()
     w.posts, w.notes, w.shown, w.edits, w.closed, w.copied   requests, notices, SHOW ON FLOOR, Build Mode's editor, closed
                                                       windows, COPY TEXT

   The station server is a stub (w.reply(url, body) may answer first). Nothing here reads sidecar source. */
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const APP = path.join(__dirname, '..', '..', 'frontend', 'app');
const m = f => require(path.join(APP, f));

/* ---- the page: markup becomes elements, selectors are matched against them ---- */
const VOID = new Set(['BR', 'HR', 'IMG', 'INPUT']);
const decode = s => s.replace(/&(amp|lt|gt|quot|#39);/g, (_, e) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" })[e]);
const kebab = k => 'data-' + k.replace(/[A-Z]/g, c => '-' + c.toLowerCase());
class Text { constructor(t) { this.textContent = t; } }
class El {
  constructor(tag, doc) { this.tagName = tag.toUpperCase(); this.doc = doc; this.attrs = new Map(); this.nodes = []; this.parentNode = null; this.on = {}; this.style = {}; }
  // a box scrolls as far as its text is long, one px a letter: a short text pulls it back to its top
  get scrollTop() { return Math.min(this.top || 0, this.textContent.length); }
  set scrollTop(v) { this.top = Math.min(v, this.textContent.length); }
  get children() { return this.nodes.filter(n => n instanceof El); }
  getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; }
  setAttribute(k, v) { this.attrs.set(k, String(v)); }
  hasAttribute(k) { return this.attrs.has(k); }
  removeAttribute(k) { this.attrs.delete(k); }
  get id() { return this.getAttribute('id') || ''; }
  set id(v) { this.setAttribute('id', v); }
  get className() { return this.getAttribute('class') || ''; }
  set className(v) { this.setAttribute('class', v); }
  get classList() {
    const el = this, has = c => el.className.split(/\s+/).includes(c);
    const put = (c, on) => { el.className = el.className.split(/\s+/).filter(x => x && x !== c).concat(on ? [c] : []).join(' '); };
    return { contains: has, add: c => put(c, true), remove: c => put(c, false), toggle: (c, on = !has(c)) => { put(c, on); return on; } };
  }
  get dataset() {
    return new Proxy(this, { get: (el, k) => el.getAttribute(kebab(k)) ?? undefined, set: (el, k, v) => { el.setAttribute(kebab(k), v); return true; } });
  }
  get disabled() { return this.hasAttribute('disabled'); }
  set disabled(v) { if (v) this.setAttribute('disabled', ''); else this.removeAttribute('disabled'); }
  get hidden() { return this.hasAttribute('hidden'); }
  set hidden(v) { if (v) this.setAttribute('hidden', ''); else this.removeAttribute('hidden'); }
  get defaultValue() { return this.tagName === 'TEXTAREA' ? this.textContent : this.getAttribute('value') || ''; }
  get value() { return this.typed ?? this.defaultValue; }
  set value(v) { this.typed = String(v); }
  get textContent() { return this.nodes.map(n => n.textContent).join(''); }
  set textContent(t) { this.empty(); this.nodes = [new Text(String(t))]; }
  get innerHTML() { return this.markup || ''; }
  set innerHTML(html) { this.empty(); this.markup = String(html); parse(this, this.markup); }
  empty() { for (const n of this.children) n.parentNode = null; this.nodes = []; }
  appendChild(n) { if (n.parentNode) n.parentNode.nodes.splice(n.parentNode.nodes.indexOf(n), 1); if (n instanceof El) n.parentNode = this; this.nodes.push(n); return n; }
  append(...all) { for (const n of all) this.appendChild(n); }
  get childNodes() { return this.nodes; }
  replaceChildren(...all) { this.empty(); this.append(...all); }
  insertBefore(n, ref) { this.appendChild(n); this.nodes.pop(); this.nodes.splice(this.nodes.indexOf(ref), 0, n); return n; }
  replaceWith(n) { const p = this.parentNode; if (typeof n === 'string') n = new Text(n); if (n.parentNode) n.parentNode.nodes.splice(n.parentNode.nodes.indexOf(n), 1); p.nodes[p.nodes.indexOf(this)] = n; n.parentNode = p; this.parentNode = null; }
  contains(n) { for (; n; n = n.parentNode) if (n === this) return true; return false; }
  get isConnected() { return this.doc.documentElement.contains(this); }
  addEventListener(t, fn) { (this.on[t] ||= []).push(fn); }
  dispatchEvent(ev) { for (const fn of this.on[ev.type] || []) fn(ev); }
  focus(o) { this.doc.activeElement = this; if (!o?.preventScroll) this.doc.revealed = this; }   // the browser scrolls it into view
  blur() { if (this.doc.activeElement === this) this.doc.activeElement = null; }
  setSelectionRange(a, b) { this.selectionStart = a; this.selectionEnd = b; }
  getBoundingClientRect() { return { top: 0, left: 0, width: 0, height: 0 }; }
  querySelectorAll(sel) { const out = []; const walk = el => el.children.forEach(c => { if (matches(c, sel)) out.push(c); walk(c); }); walk(this); return out; }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  closest(sel) { for (let n = this; n; n = n.parentNode) if (matches(n, sel)) return n; return null; }
  scrollIntoView() {}
}
function parse(root, html) {
  const re = /<\/([a-z][\w-]*)>|<([a-z][\w-]*)((?:\s+[^\s=/>]+(?:="[^"]*")?)*)\s*\/?>|([^<]+)|(<)/gi;
  let cur = root;
  for (let t; (t = re.exec(html));) {
    if (t[1]) { let n = cur; while (n !== root && n.tagName !== t[1].toUpperCase()) n = n.parentNode; if (n !== root) cur = n.parentNode; continue; }
    if (!t[2]) { cur.nodes.push(new Text(decode(t[4] || t[5]))); continue; }
    const el = new El(t[2], root.doc);
    for (const a of t[3].matchAll(/([^\s=]+)(?:="([^"]*)")?/g)) el.setAttribute(a[1], decode(a[2] || ''));
    cur.appendChild(el);
    if (!VOID.has(el.tagName)) cur = el;
  }
}
function matches(el, sel) {
  return sel.split(',').some(one => {
    const parts = one.trim().match(/(?:[^\s"[]+|\[[^\]]*\])+/g);
    if (!fits(el, parts.pop())) return false;
    let n = el.parentNode;
    for (const part of parts.reverse()) {
      while (n && !fits(n, part)) n = n.parentNode;
      if (!n) return false;
      n = n.parentNode;
    }
    return true;
  });
}
function fits(el, part) {
  const nots = []; let seen = 0;
  const plain = part.replace(/:not\(([^)]*)\)/g, (_, x) => { nots.push(x); return ''; });
  for (const t of plain.matchAll(/([a-z][\w-]*)|#([\w-]+)|\.([\w-]+)|\[([\w-]+)(?:="?([^"\]]*)"?)?\]/gi)) {
    seen += t[0].length;
    if (t[1] && el.tagName !== t[1].toUpperCase() || t[2] && el.id !== t[2] || t[3] && !el.classList.contains(t[3]) ||
        t[4] && (!el.hasAttribute(t[4]) || t[5] != null && el.getAttribute(t[4]) !== t[5])) return false;
  }
  if (seen !== plain.length) throw Error('the test page cannot read the selector ' + part);
  return nots.every(x => !fits(el, x));
}

function page(html = '') {
  const doc = { hidden: false, activeElement: null, addEventListener() {}, createElement: t => new El(t, doc), getElementById: id => doc.querySelector('#' + id) };
  doc.documentElement = new El('html', doc);
  doc.querySelector = s => doc.documentElement.querySelector(s);
  doc.documentElement.innerHTML = html;
  return doc;
}

/* ---- the window, on a station of its own ---- */
const STATION = fs.readFileSync(path.join(APP, 'stationui.js'), 'utf8');
const dirtyRule = ctx => vm.runInContext('(() => { ' + STATION.slice(STATION.indexOf('  function windowDirty(w) {'), STATION.indexOf('  function requestCloseTerm(')) + '; return windowDirty; })()', ctx);
let seed = null;
const scripts = new Map(), script = f => scripts.get(f) || scripts.set(f, new vm.Script(fs.readFileSync(path.join(APP, f + '.js'), 'utf8'), { filename: f + '.js' })).get(f);
module.exports = function workWindow(opts = {}) {
  seed ||= JSON.stringify(require('../../dev/seed-living-repeat').fixture({ prewired: false }));
  const demo = JSON.parse(seed);
  const env = { WorldModel: m('worldmodel'), Pipeline: m('pipeline'), WorkflowLine: m('workflowline'), LineLayout: m('linelayout'),
    LineEdit: m('lineedit'), RoomStyles: m('roomstyles'), PropSprites: m('propsprites'), builder: m('stationbuilder'),
    heroId: 'agent', crew: demo.save.doc.agents };
  const st = env.WorldModel.create(demo.save.doc.station), room = demo.rooms.r3, R = m('workroutes');
  const doc = page();
  const w = { st, env, room, rooms: demo.rooms, crew: env.crew, doc, jobs: new Map(), said: {}, posts: [], notes: [], shown: [], edits: [], closed: [], copied: [], pickedRoom: room };
  const list = st.rooms().filter(r => r.kind !== 'corridor' && r.name).map(r => ({ id: r.id, name: r.name, kind: 'room', crewIds: r.id === room ? ['orion', 'luna', 'sage'] : [] }));
  const answer = (url, body) => {
    const own = w.reply?.(url, body);
    if (own) return own;
    if (url.includes('/api/line-jobs/')) { const job = w.jobs.get(decodeURIComponent(url.split('/').pop())); return job ? { ok: true, job } : { __status: 404 }; }
    if (url.includes('/api/line-jobs')) {
      const line = decodeURIComponent((/[?&]line=([^&]*)/.exec(url) || [])[1] || '');
      return { ok: true, jobs: [...w.jobs.values()].filter(j => !line || j.line === line).sort((a, b) => b.startedAt - a.startedAt) };
    }
    if (url.includes('/api/transcript')) {
      const runId = /[?&]runId=([^&]*)/.exec(url)[1];
      return { ok: true, turns: w.said[runId] ? [{ role: 'assistant', sourceRunId: runId, content: w.said[runId] }] : [] };
    }
    if (url.includes('/api/runs')) return { ok: true, runs: [] };
    if (url.includes('/api/save')) return { ok: true, save: { station: st.serialize() } };
    return { ok: true, jobs: [] };
  };
  const request = (url, init) => {
    const body = init?.body ? JSON.parse(init.body) : null;
    if (body) w.posts.push({ url: String(url), body });
    return Promise.resolve(answer(String(url), body)).then(r => ({ status: r.__status || 200, json: () => Promise.resolve(r) }));
  };
  const windows = {};
  let shell = null;
  const openTerm = k => {
    if (k !== 'workflows' || shell) return;
    shell = doc.documentElement.appendChild(new El('div', doc)); shell.className = 'term wfw-win';
    const pane = shell.appendChild(new El('div', doc)); pane.className = 'term-body';
    windows.workflows.fn(pane.appendChild(new El('div', doc)));
  };
  const closeTerm = k => {
    w.closed.push(k);
    if (k !== 'workflows' || !shell) return;
    const gone = shell; shell = null; gone._userClosed = true;
    windows.workflows.o.onClose(gone);
    doc.documentElement.nodes.splice(doc.documentElement.nodes.indexOf(gone), 1); gone.parentNode = null;
  };
  // the window's own short delays (a repaint, a focus) run at once, so a test does not wait for the clock
  const soon = (f, ms, ...a) => ms > 50 ? setTimeout(f, ms, ...a) : setImmediate(f, ...a);
  const ctx = vm.createContext({ ...env, console, setTimeout: soon, clearTimeout, setInterval, clearInterval, queueMicrotask, encodeURIComponent, decodeURIComponent, structuredClone,
    Event: class { constructor(type) { this.type = type; } }, crypto: require('node:crypto').webcrypto, module: { exports: {} }, window: {}, document: doc,
    U: { bus: { on() {} }, copyText: t => { w.copied.push(t); return Promise.resolve(true); } }, App: { station: () => st }, StationBuilder: env.builder, WorkRoutes: R, StripModel: m('stripmodel'), RunOutcome: m('runoutcome'), LineVerdict: m('line-verdict'), CrewJob: m('crewjob'), RepeatWork: m('repeatwork'),
    StationUI: { registerWindow: (k, t, fn, o) => { windows[k] = { fn, o }; }, openTerm, closeTerm,
      h: { present: env.crew, sfx() {}, notify: t => w.notes.push(t), navigateWork: (from, to) => openTerm(to) } },
    RoomScope: { rooms: () => list, activeRoomObj: () => list.find(r => r.id === w.pickedRoom) || null, activeRoomId: () => w.pickedRoom,
      roomOfAgent: () => room, showLine: l => { w.shown.push(l.key); return true; } },
    Build: { nagWhy: c => c, lineSchematic: () => null, machineStill: () => '', lineWords: () => ({ plain: {}, purpose: {} }), isOpen: () => false, editLine: id => { w.edits.push(id); return true; } },
    World: { syncPlan: () => Promise.resolve({ errors: [] }), bayLive: () => null }, ReturnStore: { foldRow: () => true, pendingRows: () => [] }, fetch: request,
    CloudSave: { flushForUpdate: async () => ({ ok: true }) }, ...opts.globals });
  require('./frontend-esc').installEsc(ctx);
  for (const f of [...opts.scripts || [], 'workhome', 'workflowstrip', 'windows/workflows']) script(f).runInContext(ctx);
  const win = ctx.module.exports, S = win._state;
  const $ = q => shell && shell.querySelector(q);
  const words = el => el.textContent.replace(/\s+/g, ' ').trim();
  const find = q => $(q.startsWith('.') || q.startsWith('#') || q.startsWith('[') ? q : 'nothing') || shell?.querySelectorAll('button').find(b => words(b) === q);
  let saved = 0;
  return Object.assign(w, { win, S, ctx, $, find,
    line: key => win._floor().lines.find(l => l.key === key),
    save(name, tasks, mode = 'saved') {
      const id = 'wf_' + String(++saved).padStart(24, 'c'), res = R.change(st, env, { room, name, tasks }, mode === 'archived' ? 'saved' : mode, id);
      if (!res.ok) throw Error(res.msg);
      if (mode === 'archived') w.mode(id, mode);
      return id;
    },
    place(name, tasks) {
      for (const { id } of list) {
        const res = ctx.StripModel.save({ room: id, name, tasks }, st, env, (_, k) => w.line(k));
        if (res.ok) return res.key;
      }
      throw Error('no room has space for a conveyor');
    },
    mode(id, mode) { st.setWorkflows(st.doc().meta.workflows.map(x => x.id === id ? { ...x, mode } : x), true); },
    keys: (q = 'button') => shell ? shell.querySelectorAll(q).map(words) : [],
    text: () => shell ? words(shell) : '',
    press(q) {
      const b = find(q);
      if (!b) throw Error('no button "' + q + '" on the page: ' + w.keys().join(' | '));
      if (b.disabled) throw Error('"' + q + '" is disabled');
      let go = true;
      for (let n = b; n && go; n = n.parentNode) n.onclick?.({ target: b, preventDefault() {}, stopPropagation() { go = false; } });
      return w.settle();
    },
    type(q, value) { const n = $(q); if (!n) throw Error('no field ' + q); n.focus(); n.value = value; n.oninput?.({ target: n }); n.dispatchEvent({ type: 'input', target: n }); if (n.tagName === 'TEXTAREA') n.dataset.dirty = '1'; return w.settle(); },
    asks: () => dirtyRule(ctx)(shell),   // would closing it now say UNSAVED? The station's own rule, on the page as it stands (type() marks a box the way toggleTerm does)
    close: () => closeTerm('workflows'),
    async settle() { for (let i = 0; i < 20; i++) await new Promise(setImmediate); }
  });
};
module.exports.page = page;   // the page alone, for a test that brings its own markup
