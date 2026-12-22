/* test/helpers/page-cascade.js — what is one element really given on the page?

   crew-card-fit.test.js pinned the crew card's rules one by one and stayed green while later sheets took the room those rules
   gave the name (0.17.0: RESEARCHER read "RESEA…" on a laptop). A lock on a rule cannot see another rule beat it. This loads
   the page's own markup and every style sheet index.html links, in its order, and answers which declaration wins for one
   element at one window size, so a test can measure the result.

     const page = openPage({ w: 1440, h: 900, widths: { left: 191 } });   widths: the size containers, px by id or container name
     const card = page.find('#crew .crew-row');                           elements: a small DOM (see El)
     page.value(card, 'padding-right')      '8px'     var() resolved, inherited where CSS inherits; null: no rule gives it one
     page.px(card, 'flex-basis', 67)        93        a length, calc()/min()/max()/clamp()/round() too; 67 is what 100% is
     page.unread                            what it could not judge about the measured elements: a test wants none

   It knows what the station's sheets use: nesting, :is/:where/:not/:has, @media, nearest and named @container, !important.
   :hover, :focus … hold only where the test turned them on (point(), node.states). The browser's own sheet is not in it.
   It is not a layout engine. The test does the adding up. page-cascade-helper.test.js holds the reader itself. */
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const FRONTEND = path.join(__dirname, '..', '..', 'frontend');

/* cut at a separator that is not inside brackets or quotes */
function split(text, separator) {
  const out = [];
  let depth = 0, quote = '', cur = '';
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote) { cur += c; if (c === '\\') cur += text[++i] || ''; else if (c === quote) quote = ''; continue; }
    if (c === '"' || c === "'") quote = c;
    else if (c === '(' || c === '[') depth++;
    else if (c === ')' || c === ']') depth--;
    if (!depth && !quote && separator.test(c)) { out.push(cur); cur = ''; } else cur += c;
  }
  return out.concat(cur).map(x => x.trim()).filter(Boolean);
}
/* the end of the bracket that opens at `from` */
function closing(text, from) {
  let depth = 0;
  for (let i = from; i < text.length; i++) { if (text[i] === '(') depth++; else if (text[i] === ')' && !--depth) return i; }
  return text.length;
}

/* ---------- elements: just enough DOM to hold the page's markup and to let a script dress it ---------- */
const VOID = /^(area|base|br|col|embed|hr|img|input|link|meta|source|track|wbr)$/;
let edits = 0;   // any change to any element: every cached answer is stale
class El {
  constructor(tag, attrs, kids) {
    this.tag = tag; this.attrs = Object.assign({}, attrs); this.kids = []; this.parent = null; this.text = '';
    this.states = new Set(); this.style = {};   // states: 'hover', 'focus-visible' …; style: the inline declarations
    this.append(...(kids || []));
  }
  get id() { return this.attrs.id || ''; }
  get classes() { return (this.attrs.class || '').split(/\s+/).filter(Boolean); }
  get className() { return this.attrs.class || ''; }
  set className(v) { this.setAttribute('class', v); }
  get dataset() {
    const key = k => 'data-' + k.replace(/[A-Z]/g, c => '-' + c.toLowerCase());
    return new Proxy(this, { get: (n, k) => n.attrs[key(k)], set: (n, k, v) => { n.setAttribute(key(k), v); return true; } });
  }
  setAttribute(k, v) { this.attrs[k] = String(v); edits++; }
  set textContent(v) { this.kids = []; this.text = String(v); edits++; }
  get textContent() { return this.text + this.kids.map(k => k.textContent).join(''); }
  set innerHTML(v) { this.kids = []; this.text = ''; this.append(...parseHtml(v)); }
  remove() { if (this.parent) this.parent.kids = this.parent.kids.filter(k => k !== this); this.parent = null; edits++; }
  append(...nodes) { for (const n of nodes) { n.remove(); n.parent = this; this.kids.push(n); } edits++; }
  before(node) { node.remove(); node.parent = this.parent; this.parent.kids.splice(this.parent.kids.indexOf(this), 0, node); edits++; }
  after(node) { node.remove(); node.parent = this.parent; this.parent.kids.splice(this.parent.kids.indexOf(this) + 1, 0, node); edits++; }
  all() { return this.kids.flatMap(k => [k, ...k.all()]); }
  querySelector(selector) { return this.all().find(n => split(selector, /,/).some(s => matches(n, s))) || null; }
  /* put the pointer on this element: everything around it is hovered too */
  point(on = true) { for (let n = this; n; n = n.parent) n.states[on ? 'add' : 'delete']('hover'); edits++; }
}
const el = (tag, attrs, kids) => new El(tag, attrs, kids);

function parseHtml(html) {
  const top = el('top'), open = [top];
  const token = /<!--[\s\S]*?-->|<!doctype[^>]*>|<\/([\w-]+)\s*>|<([\w-]+)((?:\s+[^\s=>/"']+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?|\s*\/(?!>))*)\s*(\/?)>|[^<]+|</gi;
  for (let m; (m = token.exec(html));) {
    const [, end, tag, attrs, selfClosed] = m, here = open[open.length - 1];
    if (end) { const at = open.map(n => n.tag).lastIndexOf(end.toLowerCase()); if (at > 0) open.length = at; continue; }
    if (!tag) { if (m[0].trim() && !/^<[!]/.test(m[0])) here.text += m[0].trim(); continue; }
    const node = el(tag.toLowerCase());
    for (const [, k, a, b, c] of attrs.matchAll(/([^\s=>/"']+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) node.attrs[k.toLowerCase()] = a ?? b ?? c ?? '';
    here.append(node);
    if (/^(script|style|textarea|title)$/.test(node.tag)) { const stop = html.indexOf('</' + node.tag, token.lastIndex); token.lastIndex = stop < 0 ? html.length : stop; }
    if (!selfClosed && !VOID.test(node.tag)) open.push(node);
  }
  return top.kids.slice();
}

/* ---------- selectors ---------- */
const readSelectors = new Map();
const NAME = String.raw`(?:\\.|[\w-]|[^\x00-\x7F])+`;
const PART = new RegExp(String.raw`^(?:(\*)|#(${NAME})|\.(${NAME})|\[\s*([\w-]+)\s*(?:([~|^$*]?=)\s*("[^"]*"|'[^']*'|[^\]\s]+)[^\]]*)?\]|(::?)([\w-]+)|(${NAME}))`);
/* 'a.b > c' -> [{ join, parts }], left to right */
function readSelector(text) {
  if (readSelectors.has(text)) return readSelectors.get(text);
  const steps = [];
  let join = ' ', parts = [];
  const push = () => { if (parts.length) { steps.push({ join, parts }); join = ' '; parts = []; } };
  for (let i = 0; i < text.length;) {
    if (/[\s>+~]/.test(text[i])) { push(); if (/[>+~]/.test(text[i])) join = text[i]; i++; continue; }
    const m = PART.exec(text.slice(i));
    if (!m) { parts.push({ kind: 'unknown', name: text }); break; }
    i += m[0].length;
    const plain = s => s.replace(/\\(.)/g, '$1');
    if (m[1]) parts.push({ kind: 'any' });
    else if (m[2]) parts.push({ kind: 'id', name: plain(m[2]) });
    else if (m[3]) parts.push({ kind: 'class', name: plain(m[3]) });
    else if (m[4]) parts.push({ kind: 'attr', name: m[4], op: m[5], value: m[6] && m[6].replace(/^["']|["']$/g, '') });
    else if (m[9]) parts.push({ kind: 'tag', name: m[9].toLowerCase() });
    else {
      let args = null;
      if (text[i] === '(') { const end = closing(text, i); args = text.slice(i + 1, end); i = end + 1; }
      const element = m[7] === '::' || /^(before|after|first-line|first-letter)$/.test(m[8]);
      parts.push({ kind: element ? 'pseudo-element' : 'pseudo', name: m[8], args: args == null ? null : split(args, /,/), raw: args });
    }
  }
  push();
  readSelectors.set(text, steps);
  return steps;
}
const siblings = n => (n.parent ? n.parent.kids : [n]);
let doubt = () => {};   // hears of every condition this file cannot judge; the page being read keeps them in `unread`
const CONTROL = /^(button|fieldset|input|optgroup|option|select|textarea)$/;
const STATE = /^(hover|active|focus|focus-visible|focus-within|target|link|visited|valid|invalid|user-invalid|indeterminate|read-only|open|modal|popover-open|fullscreen|-webkit-autofill)$/;
function hasPart(n, p) {
  if (p.kind === 'any') return true;
  if (p.kind === 'id') return n.attrs.id === p.name;
  if (p.kind === 'class') return n.classes.includes(p.name);
  if (p.kind === 'tag') return n.tag === p.name;
  if (p.kind === 'attr') {
    const v = n.attrs[p.name];
    if (v == null || !p.op) return v != null;
    return p.op === '=' ? v === p.value : p.op === '^=' ? v.startsWith(p.value) : p.op === '$=' ? v.endsWith(p.value)
      : p.op === '*=' ? v.includes(p.value) : p.op === '~=' ? v.split(/\s+/).includes(p.value) : v === p.value || v.startsWith(p.value + '-');
  }
  if (p.kind === 'pseudo-element') return false;   // ::before is another box
  if (p.kind !== 'pseudo') { doubt(p.name); return false; }
  const row = siblings(n), same = row.filter(k => k.tag === n.tag), on = n.states.has(p.name);
  switch (p.name) {
    case 'root': return !n.parent;
    case 'is': case 'where': return p.args.some(s => matches(n, s));
    case 'not': return !p.args.some(s => matches(n, s));
    case 'has': return p.args.some(s => holds(n, s));
    case 'empty': return !n.kids.length && !n.text;
    case 'first-child': return row[0] === n;
    case 'last-child': return row[row.length - 1] === n;
    case 'only-child': return row.length === 1;
    case 'first-of-type': return same[0] === n;
    case 'last-of-type': return same[same.length - 1] === n;
    case 'nth-child': case 'nth-last-child': case 'nth-of-type': case 'nth-last-of-type': {
      const list = (/type$/.test(p.name) ? same : row).slice(), m = /^(?:(-?\d*)n)?\s*([+-]?\s*\d+)?$/.exec(p.raw.trim().replace('even', '2n').replace('odd', '2n+1'));
      if (!m) { doubt(':' + p.name + '(' + p.raw + ')'); return false; }
      if (/last/.test(p.name)) list.reverse();
      const at = list.indexOf(n) + 1, step = m[1] === undefined ? 0 : m[1] === '' ? 1 : m[1] === '-' ? -1 : +m[1], from = +(m[2] || '0').replace(/\s/g, '');
      return step ? (at - from) / step >= 0 && (at - from) % step === 0 : at === from;
    }
    case 'disabled': return on || (CONTROL.test(n.tag) && n.attrs.disabled != null);
    case 'enabled': return CONTROL.test(n.tag) && !n.states.has('disabled') && n.attrs.disabled == null;
    case 'checked': return on || n.attrs.checked != null || n.attrs.selected != null;
    case 'placeholder-shown': return on || (n.attrs.placeholder != null && !n.attrs.value && !n.text);
    default: if (!STATE.test(p.name)) doubt(':' + p.name); return on;
  }
}
/* scope: the element a :has() stands on, and how the first part of its selector hangs on that */
function matches(node, selector, scope) {
  const steps = readSelector(selector);
  const from = (n, i) => {
    if (!steps[i].parts.every(p => hasPart(n, p))) return false;
    if (!i && !scope) return true;
    const join = i ? steps[i].join : scope.join, next = k => (i ? from(k, i - 1) : k === scope.node), row = siblings(n), at = row.indexOf(n);
    if (join === '>') return !!n.parent && next(n.parent);
    if (join === '+') return at > 0 && next(row[at - 1]);
    if (join === '~') return row.slice(0, at).some(next);
    for (let p = n.parent; p; p = p.parent) if (next(p)) return true;
    return false;
  };
  return steps.length > 0 && from(node, steps.length - 1);
}
/* :has(> .x), :has(> .x > .y), :has(+ .x), :has(.x) */
function holds(node, selector) {
  const m = /^([>+~])?\s*([\s\S]*)$/.exec(selector), join = m[1] || ' ', row = siblings(node);
  const first = join === '+' || join === '~' ? row.slice(row.indexOf(node) + 1) : node.kids;
  const where = join !== ' ' && readSelector(m[2]).length === 1 ? first : first.flatMap(k => [k, ...k.all()]);
  return where.some(k => matches(k, m[2], { node, join }));
}
const compare = (a, b) => { for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] - b[i]; return 0; };
function specificity(selector) {
  const sum = [0, 0, 0];
  for (const step of readSelector(selector)) for (const p of step.parts) {
    if (p.kind === 'id') sum[0]++;
    else if (p.kind === 'class' || p.kind === 'attr') sum[1]++;
    else if (p.kind === 'tag' || p.kind === 'pseudo-element') sum[2]++;
    else if (p.kind === 'pseudo' && /^(is|not|has)$/.test(p.name)) p.args.map(specificity).sort(compare).pop().forEach((x, i) => { sum[i] += x; });
    else if (p.kind === 'pseudo' && p.name !== 'where') sum[1]++;
  }
  return sum;
}

/* ---------- sheets ---------- */
function readSheet(file, text, rules, registered) {
  const s = text.replace(/\/\*[\s\S]*?\*\//g, ' ');
  let i = 0;
  const upTo = () => {   // to the next ; { or } that is not inside brackets or quotes
    const from = i;
    let depth = 0, quote = '';
    for (; i < s.length; i++) {
      const c = s[i];
      if (quote) { if (c === '\\') i++; else if (c === quote) quote = ''; }
      else if (c === '"' || c === "'") quote = c;
      else if (c === '(' || c === '[') depth++;
      else if (c === ')' || c === ']') depth--;
      else if (!depth && (c === ';' || c === '{' || c === '}')) break;
    }
    return s.slice(from, i).trim();
  };
  const block = (selectors, conditions) => {
    let own = [];
    const flush = () => { if (own.length && selectors) rules.push({ file, selectors, conditions, own, order: rules.length }); own = []; };
    while (i < s.length) {
      const head = upTo(), stop = s[i++];
      if (stop === '{') {
        flush();
        if (/^@(media|container|supports|layer|scope)\b/.test(head)) block(selectors, conditions.concat(head.replace(/\s+/g, ' ')));
        else if (head[0] === '@') {   // @font-face, @keyframes, @starting-style …: nothing an element at rest is given
          const from = i, own = /^@property\s+(--[\w-]+)/.exec(head);
          for (let depth = 1; i < s.length && depth; i++) depth += s[i] === '{' ? 1 : s[i] === '}' ? -1 : 0;
          if (own && /inherits\s*:\s*false/.test(s.slice(from, i))) registered.set(own[1], (/initial-value\s*:\s*([^;}]+)/.exec(s.slice(from, i)) || [])[1]);
        }
        else {
          const outer = selectors && ':is(' + selectors.join(',') + ')';
          block(split(head, /,/).map(x => !outer ? x : x.includes('&') ? x.replace(/&/g, outer) : outer + ' ' + x), conditions);
        }
        continue;
      }
      const colon = head.indexOf(':');
      if (colon > 0 && head[0] !== '@') {
        const important = /!\s*important\s*$/i.test(head), name = head.slice(0, colon).trim();
        const value = head.slice(colon + 1).replace(/!\s*important\s*$/i, '').trim();
        for (const [prop, v] of longhands(name.startsWith('--') ? name : name.toLowerCase(), value)) own.push({ prop, value: v, important });
      }
      if (stop === '}') break;
    }
    flush();
  };
  block(null, []);
}
/* the shorthands a width or a height can come from; a start or an end is a side, the station reads left to right */
const WIDE = /^(inherit|initial|unset|revert)$/;
const SIDE = { 'inline-start': 'left', 'inline-end': 'right', 'block-start': 'top', 'block-end': 'bottom' };
const ON = { inline: ['left', 'right'], block: ['top', 'bottom'], top: ['top'], right: ['right'], bottom: ['bottom'], left: ['left'] };
function longhands(name, value) {
  const prop = name.replace(/\b(inline|block)-(start|end)\b/, m => SIDE[m]).replace(/^inset-(?=top|right|bottom|left)/, '')
    .replace(/\b(inline|block)-size$/, m => (m === 'inline-size' ? 'width' : 'height')).replace(/^word-wrap$/, 'overflow-wrap');
  if (name.startsWith('--')) return [[name, value]];
  const w = split(value, /\s/), wide = WIDE.test(value), sides = (named, v = w) => [['top', v[0]], ['right', v[1] ?? v[0]], ['bottom', v[2] ?? v[0]], ['left', v[3] ?? v[1] ?? v[0]]].map(([s, x]) => [named(s), x]);
  if (prop === 'padding' || prop === 'margin') return sides(s => prop + '-' + s);
  if (prop === 'inset') return sides(s => s);
  const axis = /^(padding|margin|inset)-(inline|block)$/.exec(prop);
  if (axis) return ON[axis[2]].map((s, i) => [(axis[1] === 'inset' ? '' : axis[1] + '-') + s, w[i] ?? w[0]]);
  if (prop === 'gap') return [['row-gap', w[0]], ['column-gap', w[1] ?? w[0]]];
  if (prop === 'overflow') return [['overflow-x', w[0]], ['overflow-y', w[1] ?? w[0]]];
  if (prop === 'container') { const [names, type] = split(value, /\//); return [['container-name', names], ['container-type', type ?? 'normal']]; }
  if (prop === 'flex-flow') return [['flex-direction', w.find(x => /^(row|column)/.test(x)) ?? 'row'], ['flex-wrap', w.find(x => /wrap/.test(x)) ?? 'nowrap']];
  if (prop === 'flex') {
    const n = w.filter(x => /^[\d.]+$/.test(x)), basis = w.find(x => !/^[\d.]+$/.test(x));
    const [grow, shrink, size] = { none: ['0', '0', 'auto'], auto: ['1', '1', 'auto'], initial: ['0', '1', 'auto'] }[value] || (wide ? [value, value, value] : [n[0] ?? '1', n[1] ?? '1', basis ?? n[2] ?? '0px']);
    return [['flex-grow', grow], ['flex-shrink', shrink], ['flex-basis', size]];
  }
  const line = /^border(?:-(top|right|bottom|left|inline|block))?(-width)?$/.exec(prop);
  if (line) {
    if (line[2] && !line[1]) return sides(s => 'border-' + s + '-width');
    const thick = x => (x === 'none' ? '0' : { thin: '1px', medium: '3px', thick: '5px' }[x] || (/^([\d.]+(px|em)?$|(calc|min|max|clamp)\()/.test(x) ? x : null));
    const width = wide ? value : w.map(thick).find(x => x != null) ?? w.find(x => x.startsWith('var(')) ?? '3px';
    return (ON[line[1]] || ['top', 'right', 'bottom', 'left']).map((s, i) => ['border-' + s + '-width', line[2] ? w[i] ?? w[0] : width]);
  }
  if (prop === 'font') {
    if (wide) return ['font-size', 'line-height', 'font-family', 'font-weight', 'font-style'].map(k => [k, value]);
    const f = split(value.replace(/\s*\/\s*/g, '/'), /\s/), at = f.findIndex(x => /^([\d.]+(px|em|%)|(var|calc|min|max|clamp|round)\()/.test(x));
    if (at >= 0) { const [size, height] = split(f[at], /\//), before = f.slice(0, at); return [['font-size', size], ['line-height', height ?? 'normal'], ['font-family', f.slice(at + 1).join(' ')], ['font-weight', before.find(x => /^(bold|bolder|lighter|\d+)$/.test(x)) ?? 'normal'], ['font-style', before.find(x => /^(italic|oblique)$/.test(x)) ?? 'normal']]; }
  }
  return [[prop, value]];
}

/* ---------- the page ---------- */
const INHERITED = /^(--.*|accent-color|border-collapse|border-spacing|caret-color|color|color-scheme|cursor|direction|font-.*|hyphens|letter-spacing|line-break|line-height|list-style.*|overflow-wrap|pointer-events|quotes|scrollbar-color|tab-size|text-(align|indent|orientation|shadow|transform|underline-offset|wrap)|visibility|white-space|word-break|word-spacing|writing-mode)$/;
const ratio = v => { const [a, b = 1] = v.split('/'); return a / b; };
const MEDIA = {
  'min-width': (w, v) => w.w >= parseFloat(v), 'max-width': (w, v) => w.w <= parseFloat(v),
  'min-height': (w, v) => w.h >= parseFloat(v), 'max-height': (w, v) => w.h <= parseFloat(v),
  hover: (w, v) => (v === 'none') === !!w.touch, 'any-hover': (w, v) => (v === 'none') === !!w.touch,
  pointer: (w, v) => v === (w.touch ? 'coarse' : 'fine'), 'any-pointer': (w, v) => v === (w.touch ? 'coarse' : 'fine'),
  'prefers-reduced-motion': (w, v) => v === 'no-preference', 'prefers-color-scheme': (w, v) => v === 'dark',
  'prefers-contrast': (w, v) => v === 'no-preference', 'forced-colors': (w, v) => v === 'none',
  orientation: (w, v) => v === (w.w > w.h ? 'landscape' : 'portrait'),
  'min-aspect-ratio': (w, v) => w.w / w.h >= ratio(v), 'max-aspect-ratio': (w, v) => w.w / w.h <= ratio(v),
  'min-resolution': (w, v) => (w.dpr || 1) >= parseFloat(v), 'max-resolution': (w, v) => (w.dpr || 1) <= parseFloat(v)
};
const MEDIA_VALUE = /^([\d.]+px|0|[\d.]+(dppx|x)|[\d.]+( ?\/ ?[\d.]+)?|[a-z][a-z-]*)$/;
/* the id, class or tag a selector's own element must carry: only those rules are tried on an element */
function handles(selector) {
  const last = readSelector(selector).slice(-1)[0], parts = last ? last.parts : [];
  const own = parts.find(p => p.kind === 'id') || parts.find(p => p.kind === 'class') || parts.find(p => p.kind === 'tag');
  if (own) return [own.kind + ' ' + own.name];
  for (const p of parts) if (p.kind === 'pseudo' && (p.name === 'is' || p.name === 'where')) { const each = p.args.map(handles); if (each.every(Boolean)) return each.flat(); }
  return null;
}
/* a page's rules, kept by what their selectors end in */
function shelve(html, sheets) {
  const rules = [], shelf = new Map(), registered = new Map(), put = (key, x) => { if (!shelf.has(key)) shelf.set(key, []); shelf.get(key).push(x); };
  for (const [name, css] of sheets) readSheet(name, css, rules, registered);
  for (const rule of rules) for (const selector of rule.selectors) for (const key of new Set(handles(selector) || ['any'])) put(key, { rule, selector, weight: specificity(selector) });
  return { html, shelf, registered };   // registered: the @property names that do not inherit
}
let station = null;   // the station's own page; its files do not change while a test runs
function stationPage() {
  const read = file => fs.readFileSync(path.join(FRONTEND, file), 'utf8'), html = station ? '' : read('index.html');
  return station ||= shelve(html, [...html.matchAll(/<link rel="stylesheet" href="(css\/[^"?]+)/g)].map(([, href]) => [href, read(href)]));
}
/* own = { html, css }: another page than the station's (the reader's own test) */
function openPage(win, own) {
  const { html, shelf, registered } = own ? shelve(own.html, [['own.css', own.css]]) : stationPage();
  const root = parseHtml(html).find(n => n.tag === 'html'), unread = new Set();
  root.parent = null;
  let answers = new Map(), at = -1;

  const media = condition => split(condition.replace(/^@media\s*/, ''), /,/).some(query => {
    const not = /^not\s+/.test(query);
    const all = query.replace(/^(not|only)\s+/, '').split(/\band\b/).every(part => {
      const m = /^\(\s*([\w-]+)\s*:\s*([^)]+?)\s*\)$/.exec(part.trim());
      if (/^(all|screen|print)$/.test(part.trim())) return part.trim() !== 'print';
      if (m && MEDIA[m[1]] && MEDIA_VALUE.test(m[2])) return MEDIA[m[1]](win, m[2]);
      unread.add(condition);
      return false;
    });
    return all !== not;
  });
  const container = (node, condition) => {
    const m = /^@container (?:(?!not\b)([\w-]+) )?((?:\((?:min|max)-width: ?[\d.]+px\)(?: and )?)+)$/.exec(condition);
    if (!m) { unread.add(condition); return false; }
    for (let p = node.parent; p; p = p.parent) {
      const names = split(page.value(p, 'container-name') || '', /\s/), widths = win.widths || {};
      if (!/size/.test(page.value(p, 'container-type') || '') || (m[1] && !names.includes(m[1]))) continue;
      const width = widths[p.id] ?? widths[names.find(k => widths[k] != null)];
      if (width == null) { unread.add(condition + ' (the width of ' + (p.id ? '#' + p.id : names[0] || p.tag + '.' + p.classes[0]) + ')'); return false; }
      return [...m[2].matchAll(/(min|max)-width: ?([\d.]+)px/g)].every(([, side, px]) => (side === 'min' ? width >= +px : width <= +px));
    }
    return false;
  };
  const applies = (node, condition) => condition.startsWith('@media') ? media(condition)
    : condition.startsWith('@supports') ? !/\bnot\b/.test(condition) : container(node, condition);   // @supports: as in Chrome and WebView2

  /* every declaration that wins on this element */
  function given(node) {
    if (at !== edits) { answers = new Map(); at = edits; }
    if (answers.has(node)) return answers.get(node);
    const won = new Map();
    answers.set(node, won);
    doubt = condition => unread.add(condition);
    const offer = (d, rank) => { const old = won.get(d.prop); if (!old || compare(rank, old.rank) >= 0) won.set(d.prop, { value: d.value, rank, file: d.file }); };
    const best = new Map();   // a rule counts once, with the strongest of its selectors that fits
    for (const key of ['any', 'tag ' + node.tag, 'id ' + node.id, ...node.classes.map(c => 'class ' + c)]) for (const { rule, selector, weight } of shelf.get(key) || []) {
      if ((!best.has(rule) || compare(weight, best.get(rule)) > 0) && matches(node, selector)) best.set(rule, weight);
    }
    for (const [rule, weight] of best) {
      if (rule.conditions.every(c => applies(node, c))) for (const d of rule.own) offer(Object.assign({ file: rule.file }, d), [+d.important, 0, ...weight, rule.order]);
    }
    for (const [prop, value] of Object.entries(node.style)) offer({ prop, value, file: 'style' }, [0, 1, 0, 0, 0, 0]);
    return won;
  }
  /* the declaration that counts here: the element's own, or an ancestor's where CSS inherits */
  function source(node, prop) {
    const inherits = INHERITED.test(prop) && !registered.has(prop), first = registered.get(prop);
    for (let n = node; n; n = n.parent) {
      const own = given(n).get(prop), word = own ? own.value : inherits ? 'inherit' : 'initial';
      if (word === 'inherit' || (word === 'unset' && inherits)) continue;
      return !WIDE.test(word) ? { node: n, value: word } : first == null ? null : { node: n, value: first.trim() };
    }
    return null;
  }
  const fontSize = node => (node && page.px(node, 'font-size')) ?? 16;
  const page = {
    root, unread,
    find: selector => (matches(root, selector) ? root : root.querySelector(selector)),
    from: (node, prop) => (given(node).get(prop) || {}).file || null,
    value(node, prop) { const at = source(node, prop); return at && page.fill(at.node, at.value); },
    /* var(--a, fallback), as this element sees it */
    fill(node, value) {
      for (let i; (i = value.indexOf('var(')) >= 0;) {
        const end = closing(value, i), inner = value.slice(i + 4, end), comma = inner.indexOf(',');
        const known = page.value(node, (comma < 0 ? inner : inner.slice(0, comma)).trim());
        value = value.slice(0, i) + (known ?? (comma < 0 ? 'unset' : page.fill(node, inner.slice(comma + 1).trim()))) + value.slice(end + 1);
      }
      return value;
    },
    /* measured where it is declared: an em that is inherited keeps its size; an em or a % of a font size is of the parent's */
    px(node, prop, whole) {
      const at = source(node, prop), type = prop === 'font-size';
      return at && page.length(type ? at.node.parent : at.node, page.fill(at.node, at.value), type ? fontSize(at.node.parent) : whole);
    },
    length(node, text, whole) {
      if (text === 'none') return Infinity;
      const all = () => { if (whole == null) throw new Error('page-cascade: what is 100% of ' + text + '?'); return whole; };
      const unit = { px: () => 1, em: () => fontSize(node), rem: () => fontSize(root), '%': () => all() / 100, vw: () => win.w / 100, vh: () => win.h / 100, dvh: () => win.h / 100 };
      const sum = text.replace(/calc\(/g, '(').replace(/\b(min|max)\(/g, 'Math.$1(').replace(/\bround\(\s*(up|down|nearest)\s*,/g, 'round_$1(').replace(/([\d.]+)(px|rem|em|%|vw|d?vh)?/g, (m, n, u) => (u ? '(' + n * unit[u]() + ')' : n));
      if (/[a-z]/i.test(sum.replace(/Math\.(min|max)\(|\bclamp\(|\bround_(up|down|nearest)\(/g, ''))) throw new Error('page-cascade: not a length it can read: ' + text);
      const step = how => (x, by) => how(x / by) * by;
      return new Function('clamp', 'round_up', 'round_down', 'round_nearest', 'return ' + sum)((lo, x, hi) => Math.max(lo, Math.min(x, hi)), step(Math.ceil), step(Math.floor), step(Math.round));
    }
  };
  return page;
}

module.exports = { openPage, el, parseHtml, split };
