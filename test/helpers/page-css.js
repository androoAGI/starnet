/* test/helpers/page-css.js — what the station's own stylesheets give an element of the small page (page-dom.js), read in Node. Every sheet
   index.html links is read in its order, nested rules are opened out, and the winner is picked as a browser picks it: !important, then
   specificity, then order. Custom properties are inherited, and var(), calc() and color-mix() are worked out.

   It draws nothing and lays nothing out. Left out: a rule that waits on a container's size, hover and focus, filters, and what a picture
   (url()) paints. A colour it cannot read throws, so a check never passes on a guess. */
'use strict';
const { split, closing, parse, matches } = require('./page-dom.js');
const { readFrontendFile } = require('./frontend-source.js');

/* ---- the sheets, as one flat list of rules ---- */
const rules = [];
function readRules(css, parent, when) {
  let from = 0, i = 0, own = [];
  const declare = text => {
    const at = text.indexOf(':'); if (at < 0) return;
    const value = text.slice(at + 1).trim();
    own.push({ prop: text.slice(0, at).trim(), value: value.replace(/\s*!\s*important$/i, ''), important: /!\s*important$/i.test(value) });
  };
  const file = () => { if (own.length && parent) rules.push({ parent, when, own, at: rules.length }); own = []; };
  while (i < css.length) {
    const c = css[i];
    if (c === '"' || c === "'") { for (i++; i < css.length && css[i] !== c; i++) if (css[i] === '\\') i++; i++; } else if (c === '(') i = closing(css, i) + 1;
    else if (c === ';') { declare(css.slice(from, i)); from = ++i; } else if (c === '{') {
      const head = css.slice(from, i).trim(), end = closing(css, i), body = css.slice(i + 1, end); file(); from = i = end + 1;
      if (/^@(media|supports)\b/.test(head)) readRules(body, parent, head.startsWith('@media') ? when.concat(head.slice(6)) : when);   // the app's own browser has what these sheets ask for
      else if (head[0] !== '@') readRules(body, split(head, ',').map(s => s.includes('&') ? s.replace(/&/g, ':is(' + parent + ')') : parent ? ':is(' + parent + ') ' + s.trim() : s).join(','), when);
    } else i++;
  }
  declare(css.slice(from)); file();
}
function sheets() {
  if (!rules.length) for (const link of readFrontendFile('frontend/index.html').matchAll(/<link rel="stylesheet" href="([^"?]+)/g)) readRules(readFrontendFile('frontend/' + link[1]).replace(/\/\*[\s\S]*?\*\//g, ''), '', []);
  return rules;
}
/* how much a selector weighs: ids, then classes, then tags */
const most = list => Math.max(0, ...list.map(weight));
function weight(parts) {
  return parts.flatMap(p => p.tests).reduce((sum, m) => sum + (m[0] === '*' || m[7] === 'where' ? 0 : m[0][0] === '#' ? 1e6 : m[8] != null && /^(not|is|has)$/.test(m[7]) ? most(parse(m[8]))
    : m[0].startsWith('::') || !/^[.[:]/.test(m[0]) ? 1 : 1e3), 0);
}

/* pageCss({ width, height }) reads for a window of that size */
function pageCss(view) {
  const size = Object.assign({ width: 1440, height: 900 }, view), found = new WeakMap();
  const holds = list => split(list, ',').some(query => query.trim().split(/\s+and\s+/).every(f => {
    const m = /^\(\s*(min|max)-(width|height)\s*:\s*([\d.]+)px\s*\)$/.exec(f.trim());
    return m ? (m[1] === 'min' ? size[m[2]] >= +m[3] : size[m[2]] <= +m[3]) : /^\(\s*(hover\s*:\s*hover|pointer\s*:\s*fine)\s*\)$/.test(f.trim());
  }));
  const seen = new Map(), open = when => when.every(q => { if (!seen.has(q)) seen.set(q, holds(q)); return seen.get(q); });
  function rulesOf(el) {
    if (!found.has(el)) found.set(el, sheets().filter(r => open(r.when)).map(r => ({ own: r.own, at: r.at, hit: parse(r.parent).filter(s => matches(el, s, null)) })).filter(r => r.hit.length).map(r => ({ own: r.own, at: r.at, weight: most(r.hit) })));
    return found.get(el);
  }
  /* the declaration that wins among these properties (a shorthand and its long form compete) */
  function winner(el, ...props) {
    let best = null;
    const take = (d, important, w, at) => { if (!best || important > best.important || (important === best.important && (w > best.weight || (w === best.weight && at >= best.at)))) best = { prop: d.prop, value: d.value, important, weight: w, at }; };
    for (const r of rulesOf(el)) for (const d of r.own) if (props.includes(d.prop)) take(d, +d.important, r.weight, r.at);
    for (const p of props) if (el.style[p]) take({ prop: p, value: el.style[p] }, 0, Infinity, Infinity);
    return best;
  }
  function custom(el, name) { for (let x = el; x; x = x.parentElement) { const d = winner(x, name); if (d) return fill(x, d.value); } return undefined; }
  /* the text with every var() worked out; undefined when one has no value, as a browser drops the whole declaration */
  function fill(el, text) {
    for (let at; (at = text.search(/var\(/)) >= 0;) {
      const end = closing(text, at + 3), [name, ...rest] = split(text.slice(at + 4, end), ',');
      const v = custom(el, name.trim()) ?? (rest.length ? fill(el, rest.join(',').trim()) : undefined);
      if (v === undefined) return undefined;
      text = text.slice(0, at) + v + text.slice(end + 1);
    }
    return text;
  }
  function get(el, ...props) { const d = winner(el, ...props), v = d && fill(el, d.value); return v == null ? '' : v; }
  function inherited(el, prop) { for (let x = el; x; x = x.parentElement) { const v = get(x, prop); if (v && v !== 'inherit') return [x, v]; } throw Error('page-css: nothing sets ' + prop); }

  /* ---- colours: [r, g, b, alpha] ---- */
  const number = text => { const t = String(text).replace(/%|px/g, ''); if (!/^(?:[\d.+\-*/(),\s]|calc|clamp|min|max)+$/.test(t)) throw Error('page-css: not a number: ' + text); return Function('calc', 'clamp', 'min', 'max', 'return ' + t)(x => x, (a, b, c) => Math.max(a, Math.min(b, c)), Math.min, Math.max); };
  function color(el, text) {
    const t = text.trim(), call = /^([\w-]+)\(([\s\S]*)\)$/.exec(t);
    if (/^#[\da-f]{3,8}$/i.test(t)) { const h = t.length < 6 ? t.slice(1).replace(/./g, '$&$&') : t.slice(1); return [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16)).concat(h.length > 6 ? parseInt(h.slice(6), 16) / 255 : 1); }
    if (t === 'transparent') return [0, 0, 0, 0]; if (t === 'black') return [0, 0, 0, 1]; if (t === 'white') return [255, 255, 255, 1];
    if (/^currentcolor$/i.test(t)) return ink(el);
    if (call && /^rgba?$/.test(call[1])) { const n = split(call[2], ',').map(number); return [n[0], n[1], n[2], n[3] ?? 1]; }
    if (call && call[1] === 'color-mix' && /^\s*in srgb\s*,/.test(call[2])) {
      const [a, b] = split(call[2], ',').slice(1).map(part => { const m = /^([\s\S]*?)(?:\s+([\d.]+%|calc\([\s\S]*\)))?$/.exec(part.trim()); return { c: color(el, m[1]), p: m[2] ? number(m[2]) / 100 : null }; });
      const p = a.p ?? (b.p == null ? .5 : 1 - b.p), q = b.p ?? 1 - p, sum = p + q, alpha = (a.c[3] * p + b.c[3] * q) / sum;
      return [0, 1, 2].map(i => alpha ? (a.c[i] * a.c[3] * p + b.c[i] * b.c[3] * q) / sum / alpha : 0).concat(alpha * Math.min(1, sum));
    }
    throw Error('page-css: cannot read the colour ' + text);
  }
  function ink(el) { const [from, v] = inherited(el, 'color'); return color(from, v); }

  /* ---- contrast: the words against everything that can be behind them ---- */
  const over = (top, under, alpha) => [0, 1, 2].map(i => under[i] + (top[i] - under[i]) * (alpha ?? top[3])).concat(1);
  const light = c => { const [r, g, b] = c.map(v => (v /= 255) <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4); return .2126 * r + .7152 * g + .0722 * b; };
  const ends = list => { const by = list.slice().sort((a, b) => light(a) - light(b)); return [by[0], by[by.length - 1]]; };
  const ratio = (a, b) => (Math.max(light(a), light(b)) + .05) / (Math.min(light(a), light(b)) + .05);
  /* what an element paints behind its words, from the top down: each layer as the colours in it (a gradient has several) */
  function layers(el) {
    const picture = winner(el, 'background', 'background-image'), plain = winner(el, 'background', 'background-color'), out = [];
    const list = d => { const v = d && fill(el, d.value); return v ? split(v, ',').map(s => s.trim()) : []; };
    for (const layer of list(picture)) {
      const at = layer.search(/(linear|radial|conic)-gradient\(/);
      if (/url\(/.test(layer)) throw Error('page-css: a picture is behind ' + el.className);
      if (at < 0) continue;
      const open = layer.indexOf('(', at), stops = split(layer.slice(open + 1, closing(layer, open)), ',').map(s => s.trim());
      out.push(stops.filter((s, i) => i || !/^(to |from |circle|ellipse|closest|farthest|at |[\d.+-]+(deg|turn|%)|calc)/.test(s)).filter(s => !/^[\d.]+(%|px)$/.test(s)).map(s => color(el, s.startsWith('#') || !/^[\w-]+\(/.test(s) ? s.split(/\s/)[0] : s.slice(0, closing(s, s.indexOf('(')) + 1))));
    }
    const last = list(plain).pop();
    if (last && /^(#|rgba?\(|color-mix\(|[a-z]+$)/i.test(last) && last !== 'none') out.push([color(el, last)]);
    return out;
  }
  const opacity = el => { const v = get(el, 'opacity'); return v ? number(v) : 1; };
  /* the lowest contrast the element's words can have, down to the first ground nothing shows through */
  function contrast(el) {
    const chain = []; let x = el;
    for (; x; x = x.parentElement) { chain.unshift(x); if (opacity(x) === 1 && layers(x).some(l => l.every(c => c[3] === 1))) break; }
    if (!x) throw Error('page-css: nothing solid behind ' + el.className);
    const words = ink(el), walk = (i, under) => {
      const grounds = layers(chain[i]).reverse().reduce((g, layer) => ends(g.flatMap(b => layer.map(c => over(c, b)))), [under]);
      const pairs = grounds.flatMap(g => i < chain.length - 1 ? walk(i + 1, g) : [{ g, w: over(words, g) }]), o = opacity(chain[i]);
      return pairs.map(p => ({ g: over(p.g, under, o), w: over(p.w, under, o) }));
    };
    return Math.min(...walk(0, [0, 0, 0, 1]).map(p => ratio(p.g, p.w)));
  }
  return { get, custom, color, ink, contrast };
}

module.exports = { pageCss };
