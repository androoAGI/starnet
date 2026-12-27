/* test/helpers/page-dom.js — a small DOM for running real page modules in Node: elements, text, the markup of a string
   (innerHTML and html()), the selectors the page uses, and events that travel window -> document -> element and back.

   It draws nothing. Every size reads 0 until a test sets it (el.box for getBoundingClientRect, or the offset / client /
   scroll numbers), so nothing here can prove how something looks. A selector it does not know matches nothing.
   MutationObserver hears added and taken nodes and attributes; a <details> tells its toggle a moment later, both as in a browser. */
'use strict';

const VOID = new Set(['AREA', 'BR', 'COL', 'HR', 'IMG', 'INPUT', 'LINK', 'META', 'SOURCE', 'WBR']);
const ENTITY = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const decode = s => String(s).replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (all, e) => e[0] !== '#' ? (e.toLowerCase() in ENTITY ? ENTITY[e.toLowerCase()] : all)
  : String.fromCodePoint(/^#x/i.test(e) ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)));
const encode = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const kebab = s => String(s).replace(/[A-Z]/g, c => '-' + c.toLowerCase());

class Target {
  constructor() { this._on = []; }
  addEventListener(type, fn, opts) {
    const capture = opts === true || !!(opts && opts.capture), once = !!(opts && opts.once);
    if (typeof fn === 'function' && !this._on.some(l => l.type === type && l.fn === fn && l.capture === capture)) this._on.push({ type, fn, capture, once });
  }
  removeEventListener(type, fn, opts) {
    const capture = opts === true || !!(opts && opts.capture);
    this._on = this._on.filter(l => !(l.type === type && l.fn === fn && l.capture === capture));
  }
  _fire(ev, capture) {
    ev.currentTarget = this;
    for (const l of this._on.slice()) {
      if (l.type !== ev.type || (capture !== null && l.capture !== capture)) continue;
      if (l.once) this._on = this._on.filter(x => x !== l);
      l.fn.call(this, ev);
      if (ev._halt) return;
    }
    if (capture !== true && typeof this['on' + ev.type] === 'function') this['on' + ev.type](ev);
  }
  dispatchEvent(ev) {
    ev.target = ev.target || this;
    const path = []; for (let x = this; x; x = x._up ? x._up() : null) path.push(x);
    for (const x of path.slice(1).reverse()) { x._fire(ev, true); if (ev._stop) return !ev.defaultPrevented; }
    this._fire(ev, null);
    if (ev.bubbles) for (const x of path.slice(1)) { if (ev._stop) break; x._fire(ev, false); }
    return !ev.defaultPrevented;
  }
}
/* event(type, fields): bubbles unless told otherwise */
function event(type, fields) {
  return Object.assign({ type, bubbles: true, defaultPrevented: false, _stop: false, _halt: false,
    preventDefault() { this.defaultPrevented = true; }, stopPropagation() { this._stop = true; }, stopImmediatePropagation() { this._stop = this._halt = true; } }, fields || {});
}

class Node extends Target {
  constructor(doc, nodeType) { super(); this.ownerDocument = doc; this.nodeType = nodeType; this.childNodes = []; this.parentNode = null; }
  _up() { return this.parentNode || (this === this.ownerDocument.documentElement ? this.ownerDocument : null); }
  get parentElement() { return this.parentNode && this.parentNode.nodeType === 1 ? this.parentNode : null; }
  get children() { return this.childNodes.filter(n => n.nodeType === 1); }
  get firstChild() { return this.childNodes[0] || null; } get lastChild() { return this.childNodes[this.childNodes.length - 1] || null; }
  get firstElementChild() { return this.children[0] || null; } get lastElementChild() { const c = this.children; return c[c.length - 1] || null; }
  get childElementCount() { return this.children.length; }
  _beside(step, el) { const p = this.parentNode; if (!p) return null; const list = el ? p.children : p.childNodes; return list[list.indexOf(this) + step] || null; }
  get nextSibling() { return this._beside(1); } get previousSibling() { return this._beside(-1); }
  get nextElementSibling() { return this._beside(1, true); } get previousElementSibling() { return this._beside(-1, true); }
  get isConnected() { let x = this; while (x.parentNode) x = x.parentNode; return x === this.ownerDocument.documentElement; }
  contains(n) { for (let x = n; x; x = x.parentNode) if (x === this) return true; return false; }
  hasChildNodes() { return !!this.childNodes.length; }
  _nodes(list) { return list.flatMap(n => n && n.nodeType === 11 ? n.childNodes.slice() : [n && n.nodeType ? n : this.ownerDocument.createTextNode(n)]); }
  insertBefore(n, ref, quiet) {
    for (const x of this._nodes([n])) { x.remove(); const at = ref ? this.childNodes.indexOf(ref) : -1; x.parentNode = this; if (at < 0) this.childNodes.push(x); else this.childNodes.splice(at, 0, x); if (!quiet) this._note('childList', { addedNodes: [x], removedNodes: [] }); }
    return n;
  }
  appendChild(n) { return this.insertBefore(n, null); }
  append(...list) { for (const n of this._nodes(list)) this.appendChild(n); }
  prepend(...list) { const first = this.firstChild; for (const n of this._nodes(list)) this.insertBefore(n, first); }
  before(...list) { for (const n of this._nodes(list)) if (this.parentNode) this.parentNode.insertBefore(n, this); }
  after(...list) { const next = this.nextSibling; for (const n of this._nodes(list)) if (this.parentNode) this.parentNode.insertBefore(n, next); }
  replaceWith(...list) { this.before(...list); this.remove(); }
  replaceChildren(...list) { const gone = this.childNodes; for (const c of gone) c.parentNode = null; this.childNodes = []; for (const n of this._nodes(list)) this.insertBefore(n, null, true); if (gone.length || this.childNodes.length) this._note('childList', { addedNodes: this.childNodes.slice(), removedNodes: gone }); }
  removeChild(n) { n.remove(); return n; } replaceChild(n, old) { old.replaceWith(n); return old; }
  remove() { const p = this.parentNode; if (p) { p.childNodes = p.childNodes.filter(c => c !== this); this.parentNode = null; p._note('childList', { addedNodes: [], removedNodes: [this] }); } }
  _note(type, more) {
    for (const w of this.ownerDocument._watch || []) if ((w.at === this || (w.opts.subtree && w.at.contains(this))) && (type === 'childList' ? w.opts.childList : w.opts.attributes && (!w.opts.attributeFilter || w.opts.attributeFilter.includes(more.attributeName)))) w.by._hear(Object.assign({ type, target: this }, more));
  }
  get textContent() { return this.nodeType === 3 ? this.data : this.childNodes.filter(n => n.nodeType !== 8).map(n => n.textContent).join(''); }
  set textContent(v) { if (this.nodeType === 3) this.data = String(v); else this.replaceChildren(...(v == null || v === '' ? [] : [String(v)])); }
  get nodeValue() { return this.nodeType === 3 ? this.data : null; } set nodeValue(v) { this.data = String(v); }
  querySelectorAll(sel) { const list = parse(sel), out = []; const walk = n => { for (const c of n.children) { if (list.some(s => matches(c, s, this))) out.push(c); walk(c); } }; walk(this); return out; }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
}

class Element extends Node {
  constructor(doc, tag) {
    super(doc, 1); this.localName = String(tag).toLowerCase(); this.tagName = this.nodeName = this.localName.toUpperCase(); this.attrs = {}; this.box = null; this._value = null;
    this.style = Object.assign(Object.create({ setProperty(k, v) { this[k] = String(v); }, removeProperty(k) { delete this[k]; }, getPropertyValue(k) { return this[k] || ''; } }), {});
    for (const k of ['offsetHeight', 'offsetWidth', 'offsetTop', 'offsetLeft', 'clientHeight', 'clientWidth', 'clientTop', 'scrollHeight', 'scrollWidth', 'scrollTop']) this[k] = 0;
    const el = this;
    this.classList = {
      add: (...c) => el._classes(s => c.forEach(x => s.add(x))), remove: (...c) => el._classes(s => c.forEach(x => s.delete(x))),
      contains: c => el._classes().has(c), toggle(c, on) { const has = this.contains(c), want = on === undefined ? !has : !!on; if (want !== has) { if (want) this.add(c); else this.remove(c); } return want; },
      [Symbol.iterator]: () => el._classes()[Symbol.iterator](), get length() { return el._classes().size; }
    };
    this.dataset = new Proxy({}, {
      get: (_, k) => typeof k === 'string' && ('data-' + kebab(k)) in el.attrs ? el.attrs['data-' + kebab(k)] : undefined, set: (_, k, v) => { el.attrs['data-' + kebab(k)] = String(v); return true; },
      deleteProperty: (_, k) => { delete el.attrs['data-' + kebab(k)]; return true; }, has: (_, k) => ('data-' + kebab(k)) in el.attrs
    });
  }
  _classes(edit) { const s = new Set(String(this.attrs.class || '').split(/\s+/).filter(Boolean)); if (edit) { edit(s); this.setAttribute('class', [...s].join(' ')); } return s; }
  get className() { return this.attrs.class || ''; } set className(v) { this.attrs.class = String(v); }
  get id() { return this.attrs.id || ''; } set id(v) { this.attrs.id = String(v); }
  get hidden() { return 'hidden' in this.attrs; } set hidden(v) { if (v) this.attrs.hidden = ''; else delete this.attrs.hidden; }
  get open() { return 'open' in this.attrs; } set open(v) { if (!!v === this.open) return; if (v) this.attrs.open = ''; else delete this.attrs.open; if (this.localName === 'details') setTimeout(() => this.dispatchEvent(event('toggle', { bubbles: false })), 0); }
  get disabled() { return 'disabled' in this.attrs; } set disabled(v) { if (v) this.attrs.disabled = ''; else delete this.attrs.disabled; }
  get checked() { return 'checked' in this.attrs; } set checked(v) { if (v) this.attrs.checked = ''; else delete this.attrs.checked; }
  get value() { return this._value != null ? this._value : this.localName === 'textarea' ? this.textContent : this.attrs.value || ''; } set value(v) { this._value = v == null ? '' : String(v); this.selectionStart = this.selectionEnd = this._value.length; }
  setSelectionRange(a, b) { this.selectionStart = a; this.selectionEnd = b; }
  getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; } setAttribute(k, v) { this.attrs[k] = String(v); this._note('attributes', { attributeName: k }); } hasAttribute(k) { return k in this.attrs; } removeAttribute(k) { if (k in this.attrs) { delete this.attrs[k]; this._note('attributes', { attributeName: k }); } }
  toggleAttribute(k, on) { const want = on === undefined ? !(k in this.attrs) : !!on; if (want) this.attrs[k] = ''; else delete this.attrs[k]; return want; }
  get innerHTML() { return this.childNodes.map(markup).join(''); } set innerHTML(v) { this.replaceChildren(...build(this.ownerDocument, v)); }
  get outerHTML() { return markup(this); }
  insertAdjacentHTML(where, v) { this.insertAdjacentElement(where, ...build(this.ownerDocument, v)); }
  insertAdjacentElement(where, ...n) { ({ beforebegin: () => this.before(...n), afterbegin: () => this.prepend(...n), beforeend: () => this.append(...n), afterend: () => this.after(...n) })[where](); return n[0]; }
  matches(sel) { return parse(sel).some(s => matches(this, s, null)); }
  closest(sel) { for (let x = this; x && x.nodeType === 1; x = x.parentNode) if (x.matches(sel)) return x; return null; }
  cloneNode(deep) { const c = new Element(this.ownerDocument, this.localName); Object.assign(c.attrs, this.attrs); if (deep) c.append(...this.childNodes.map(n => n.nodeType === 1 ? n.cloneNode(true) : this.ownerDocument.createTextNode(n.textContent))); return c; }
  getBoundingClientRect() { const b = Object.assign({ top: 0, left: 0, width: 0, height: 0 }, this.box); return Object.assign(b, { bottom: b.top + b.height, right: b.left + b.width, x: b.left, y: b.top }); }
  getClientRects() { return this.box ? [this.getBoundingClientRect()] : []; }
  focus() { const d = this.ownerDocument; if (d.activeElement === this) return; if (d.activeElement && d.activeElement.blur) d.activeElement.blur(); d.activeElement = this; this.dispatchEvent(event('focus', { bubbles: false })); }
  blur() { const d = this.ownerDocument; if (d.activeElement !== this) return; d.activeElement = d.body; this.dispatchEvent(event('blur', { bubbles: false })); }
  click() { if (!this.disabled) this.dispatchEvent(event('click', { button: 0, detail: 1 })); }
  scrollIntoView() {} scrollTo() {} animate() { return { finished: Promise.resolve(), cancel() {}, addEventListener() {} }; }
}

class MutationObserver {
  constructor(fn) { this._fn = fn; this._records = []; }
  observe(at, opts) { const d = at.ownerDocument; (d._watch || (d._watch = [])).push({ at, opts, by: this }); this._doc = d; }
  disconnect() { if (this._doc) this._doc._watch = this._doc._watch.filter(w => w.by !== this); this._records = []; }
  takeRecords() { const r = this._records; this._records = []; return r; }
  _hear(r) { if (this._records.push(r) === 1) queueMicrotask(() => { const all = this.takeRecords(); if (all.length) this._fn(all, this); }); }
}

const markup = n => n.nodeType === 3 ? encode(n.data) : n.nodeType !== 1 ? '' : '<' + n.localName + Object.entries(n.attrs).map(([k, v]) => ' ' + k + '="' + encode(v).replace(/"/g, '&quot;') + '"').join('') + '>' + (VOID.has(n.tagName) ? '' : n.innerHTML + '</' + n.localName + '>');
/* the nodes of a string of markup */
function build(doc, html) {
  const root = new Node(doc, 11), open = [root], re = /<!--[\s\S]*?-->|<\/([a-z][\w-]*)\s*>|<([a-z][\w-]*)((?:\s+[^\s=>/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*(\/?)>|[^<]+|</gi;
  for (const m of String(html == null ? '' : html).matchAll(re)) {
    const top = open[open.length - 1];
    if (m[1]) { const at = open.map(n => n.localName).lastIndexOf(m[1].toLowerCase()); if (at > 0) open.length = at; } else if (m[2]) {
      const el = doc.createElement(m[2]);
      for (const a of (m[3] || '').matchAll(/([^\s=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s]+)))?/g)) el.attrs[a[1]] = decode(a[2] ?? a[3] ?? a[4] ?? '');
      top.appendChild(el);
      if (!m[4] && !VOID.has(el.tagName)) open.push(el);
    } else if (!m[0].startsWith('<!--')) top.appendChild(doc.createTextNode(decode(m[0])));
  }
  return root.childNodes.slice();
}

/* selectors: tag * #id .class [attr op "v"] :not() :is() :where() :has() :nth-child() :scope :root :empty :first-child :last-child :checked :disabled,
   with the four combinators */
const cache = new Map();
/* the place of the bracket that closes the one at `at` */
function closing(s, at) { let depth = 0, quote = ''; for (let i = at; i < s.length; i++) { const c = s[i]; if (quote) { if (c === '\\') i++; else if (c === quote) quote = ''; } else if (c === '"' || c === "'") quote = c; else if (c === '(' || c === '[' || c === '{') depth++; else if ((c === ')' || c === ']' || c === '}') && !--depth) return i; } return s.length; }
function split(s, on) { const out = ['']; let depth = 0, quote = ''; for (const c of s) { if (quote) { if (c === quote) quote = ''; } else if (c === '"' || c === "'") quote = c; else if (c === '(' || c === '[') depth++; else if (c === ')' || c === ']') depth--; if (!depth && !quote && c === on) out.push(''); else out[out.length - 1] += c; } return out; }
function parse(sel) {
  if (cache.has(sel)) return cache.get(sel);
  const list = split(String(sel), ',').map(one => {
    const parts = []; let comb = '', rest = one.trim();
    while (rest) {
      const c = /^\s*([>+~])\s*|^\s+/.exec(rest);
      if (c && (parts.length || c[1])) { comb = c[1] || ' '; rest = rest.slice(c[0].length); }
      const tests = []; let m;
      while ((m = /^(\*|[a-z][\w-]*|#[\w-]+|\.[\w-]+|\[\s*([\w-]+)\s*(?:([~|^$*]?=)\s*(?:"([^"]*)"|'([^']*)'|([^\]\s]+))\s*)?\]|::?([\w-]+))/i.exec(rest))) {
        rest = rest.slice(m[0].length); tests.push(m);
        if (m[7] && rest[0] === '(') { const end = closing(rest, 0); m[8] = rest.slice(1, end); rest = rest.slice(end + 1); }
      }
      if (!tests.length) return null;   // something this small engine does not know: it matches nothing
      parts.push({ comb: parts.length || comb ? comb || ' ' : '', tests }); comb = '';
    }
    return parts;
  }).filter(Boolean);
  cache.set(sel, list); return list;
}
function test(el, m, scope) {
  const t = m[0];
  if (t === '*') return true;
  if (t[0] === '#') return el.id === t.slice(1);
  if (t[0] === '.') return el.classList.contains(t.slice(1));
  if (t[0] === '[') {
    if (!m[3]) return el.hasAttribute(m[2]);
    const v = el.getAttribute(m[2]), w = m[4] ?? m[5] ?? m[6] ?? ''; if (v == null) return false;
    return m[3] === '=' ? v === w : m[3] === '^=' ? v.startsWith(w) : m[3] === '$=' ? v.endsWith(w) : m[3] === '*=' ? v.includes(w) : m[3] === '~=' ? v.split(/\s+/).includes(w) : v === w || v.startsWith(w + '-');
  }
  if (t[0] === ':') {
    switch (m[7]) {
      case 'not': return !parse(m[8]).some(s => matches(el, s, scope)); case 'is': case 'where': return parse(m[8]).some(s => matches(el, s, scope));
      case 'has': return !!el.querySelector(m[8]); case 'root': return el === el.ownerDocument.documentElement;
      case 'nth-child': { const n = /^\s*(?:([+-]?\d*)n)?\s*([+-]?\s*\d+)?\s*$/.exec(m[8].replace('odd', '2n+1').replace('even', '2n')); if (!n || !el.parentNode) return false;
        const a = n[1] === undefined ? 0 : n[1] === '' || n[1] === '+' ? 1 : n[1] === '-' ? -1 : +n[1], off = el.parentNode.children.indexOf(el) + 1 - +(n[2] || '0').replace(/\s/g, ''); return a ? off / a >= 0 && off % a === 0 : off === 0; }
      case 'scope': return el === scope; case 'empty': return !el.childNodes.length; case 'checked': return el.checked; case 'disabled': return el.disabled;
      case 'first-child': return !el.previousElementSibling; case 'last-child': return !el.nextElementSibling; default: return false;
    }
  }
  return el.localName === t.toLowerCase();
}
function matches(el, parts, scope, at = parts.length - 1) {
  if (!parts[at].tests.every(m => test(el, m, scope))) return false;
  const comb = parts[at].comb;
  if (at === 0) return !comb || (comb === '>' && el.parentNode === scope);
  if (comb === '>') return !!el.parentElement && matches(el.parentElement, parts, scope, at - 1);
  if (comb === '+') return !!el.previousElementSibling && matches(el.previousElementSibling, parts, scope, at - 1);
  if (comb === '~') { for (let x = el.previousElementSibling; x; x = x.previousElementSibling) if (matches(x, parts, scope, at - 1)) return true; return false; }
  for (let x = el.parentElement; x; x = x.parentElement) if (matches(x, parts, scope, at - 1)) return true;
  return false;
}

/* page(bodyMarkup) -> { window, document }: the window is an event target only, for a vm context to be built on */
function page(html) {
  const window = new Target(), doc = new Target();
  Object.assign(doc, { nodeType: 9, readyState: 'complete', visibilityState: 'visible', hidden: false, title: '', cookie: '', defaultView: window, _up: () => window,
    createElement: t => new Element(doc, t), createElementNS: (_, t) => new Element(doc, t), createDocumentFragment: () => new Node(doc, 11),
    createTextNode: v => { const n = new Node(doc, 3); n.data = String(v); return n; }, createRange: () => ({ selectNodeContents() {}, setStart() {}, setEnd() {}, getClientRects: () => [], getBoundingClientRect: () => ({ top: 0, left: 0, width: 0, height: 0 }) }),
    getElementById: id => doc.querySelector('#' + id), querySelector: s => doc.documentElement.querySelector(s), querySelectorAll: s => doc.documentElement.querySelectorAll(s),
    contains: n => doc.documentElement.contains(n), execCommand: () => false });
  doc.documentElement = doc.createElement('html'); doc.head = doc.createElement('head'); doc.body = doc.createElement('body');
  doc.documentElement.append(doc.head, doc.body); doc.activeElement = doc.body;
  doc.body.innerHTML = html || '';
  return { window, document: doc };
}

module.exports = { page, event, Target, Element, MutationObserver, split, closing, parse, matches };
