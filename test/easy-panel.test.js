'use strict';
/* THE EASY PANEL KIT (easypanel.js, easy-home.js; 2026-12-07). Andrew, after opening every panel: "big dense annoying
   uninformative menus", "less paragraph just a CLEAN INFORMATIVE EASY TO USE MENU", "A 10 YEAR OLD SHOULD UNDERSTAND IT";
   the one panel he called right is the RECRUITMENT BAY (a short list of cards: icon, name, one plain line).

   Pins, without a browser:
     - the kit's words: every card line is a short TAGLINE (it must fit one line of the window at its opening width), and
       every icon it names exists in railicons.js;
     - cards() on a pane of headed groups: the SAME control nodes are moved into the card (nothing rebuilt, nothing lost),
       one card opens at a time, a group marked ez-main stays open as the pane's main menu, and reveal() opens the card
       that holds a control;
     - SPENDING LIMITS keeps its four inputs and says what each limit stops in one short line;
     - ABOUT YOU's topic list covers every topic the dossier has; BUILD MODE's coach bar shows build.js's own words;
     - the page loads the kit before the panels that use it. */
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const ROOT = path.resolve(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; };
const eq = (a, b, m) => { assert.deepStrictEqual(a, b, m); n++; };

// ---- a small DOM: just what the kit touches
function el(tag) {
  const node = {
    nodeType: 1, tagName: String(tag).toUpperCase(), children: [], parentElement: null, attrs: {}, dataset: {}, hidden: false, _cls: new Set(), _on: {}, style: { setProperty(k, v) { node.style[k] = v; } }, textContent: '',
    get className() { return Array.from(node._cls).join(' '); }, set className(v) { node._cls = new Set(String(v).split(' ').filter(Boolean)); },
    classList: { add: c => node._cls.add(c), remove: c => node._cls.delete(c), contains: c => node._cls.has(c), toggle: (c, on) => { const want = on === undefined ? !node._cls.has(c) : !!on; if (want) node._cls.add(c); else node._cls.delete(c); return want; } },
    get childNodes() { return node.children; }, get firstChild() { return node.children[0] || null; }, get firstElementChild() { return node.children[0] || null; },
    appendChild(c) { if (c.parentElement) c.parentElement.children.splice(c.parentElement.children.indexOf(c), 1); c.parentElement = node; node.children.push(c); return c; },
    setAttribute(k, v) { node.attrs[k] = String(v); }, getAttribute(k) { return node.attrs[k]; },
    addEventListener(t, fn) { (node._on[t] = node._on[t] || []).push(fn); }, click() { (node._on.click || []).forEach(fn => fn({})); },
    matches(sel) { return sel.split(',').some(s => matchOne(node, s.trim())); },
    closest(sel) { let x = node; while (x) { if (x.matches(sel)) return x; x = x.parentElement; } return null; },
    querySelector(sel) { return node.querySelectorAll(sel)[0] || null; },
    querySelectorAll(sel) {
      const direct = /^:scope > /.test(sel); const s = sel.replace(/^:scope > /, '');
      const out = []; const walk = x => x.children.forEach(c => { if (c.matches(s)) out.push(c); if (!direct) walk(c); });
      walk(node); return out;
    },
    scrollIntoView() {}, set innerHTML(v) { node._html = String(v); }, get innerHTML() { return node._html || ''; }
  };
  return node;
}
function matchOne(node, s) {
  const m = /^([a-z0-9]*)((?:\.[\w-]+)*)$/i.exec(s); if (!m) return false;
  if (m[1] && node.tagName !== m[1].toUpperCase()) return false;
  return (m[2] ? m[2].slice(1).split('.') : []).every(c => node._cls.has(c));
}
const mk = (tag, cls, text) => { const x = el(tag); if (cls) x.className = cls; if (text) x.textContent = text; return x; };
global.document = { createElement: el };

const RailIcons = require(path.join(ROOT, 'frontend/app/railicons.js'));
global.RailIcons = RailIcons;
const EasyPanel = require(path.join(ROOT, 'frontend/app/easypanel.js'));
global.EasyPanel = EasyPanel;
const EasyHome = require(path.join(ROOT, 'frontend/app/easy-home.js'));

// ---- the words
for (const [name, meta] of Object.entries(EasyPanel.LINES)) {
  ok(meta[1].length > 0 && meta[1].length <= 28, name + ': its line is a tagline of at most 28 characters ("' + meta[1] + '")');
  ok(!/[.!]$/.test(meta[1]), name + ': a tagline, not a sentence');
  ok(!!RailIcons.svg(meta[0]), name + ': its icon "' + meta[0] + '" is in railicons.js');
}
for (const [key, meta] of Object.entries(EasyHome.TOPIC)) ok(!!RailIcons.svg(meta[0]) && meta[1].length <= 28, 'topic ' + key + ': a real icon and a short line');

// ---- cards(): a pane of headed groups becomes a list of cards
function pane(specs) {
  const p = mk('div', 'settings-pane');
  const made = specs.map(([heading, main]) => {
    const g = mk('section', 'settings-group');
    const h = mk('h4', 'ms-h' + (main ? ' ez-main' : ''), heading); h.appendChild(mk('span', '', heading)); h.firstChild.textContent = heading;
    const a = mk('input', 'ctl'), b = mk('button', 'ctl');
    g.appendChild(h); g.appendChild(a); g.appendChild(b); p.appendChild(g);
    return { g, h, a, b };
  });
  return { p, made };
}
{
  const { p, made } = pane([['POWER'], ['UPDATES'], ['SOMETHING NEW']]);
  eq(EasyPanel.cards(p, 'set:test'), 3, 'three headed groups make three cards');
  ok(p.classList.contains('ez-cards'), 'the pane is marked as a card list');
  made.forEach(({ g, h, a, b }) => {
    const head = g.querySelector(':scope > .ez-head'), body = g.querySelector(':scope > .ez-body');
    ok(g.classList.contains('ez-card') && head && body, 'a group is a card with a head and a body');
    ok(a.parentElement === body && b.parentElement === body, 'the SAME control nodes moved into the card body');
    ok(h.parentElement === g && h.classList.contains('ez-h'), 'the heading stays in the page for search and the outline');
    ok(body.hidden === true && head.attrs['aria-expanded'] === 'false' && head.attrs['aria-controls'] === body.id, 'closed to start, and the head says so');
  });
  ok(/POWER/.test(made[0].g.querySelector('.ez-head').innerHTML) && /Stay awake, start at login/.test(made[0].g.querySelector('.ez-head').innerHTML), 'the head carries the name and its plain line');
  ok(/SOMETHING NEW/.test(made[2].g.querySelector('.ez-head').innerHTML), 'a heading with no line of its own still gets a card');
  made[0].g.querySelector('.ez-head').click();
  ok(made[0].g.classList.contains('ez-open') && made[0].g.querySelector('.ez-body').hidden === false, 'a click opens the card in place');
  made[1].g.querySelector('.ez-head').click();
  ok(!made[0].g.classList.contains('ez-open') && made[1].g.classList.contains('ez-open'), 'one card open at a time');
  made[1].g.querySelector('.ez-head').click();
  ok(!made[1].g.classList.contains('ez-open'), 'a second click closes it');
  ok(EasyPanel.reveal(made[2].a) && made[2].g.classList.contains('ez-open'), 'reveal() opens the card that holds a control');
  eq(EasyPanel.cards(p, 'set:test'), 0, 'a pane is carded once');
  // the pane is rebuilt on a re-read: the card last opened is open again
  const again = pane([['POWER'], ['UPDATES'], ['SOMETHING NEW']]);
  EasyPanel.cards(again.p, 'set:test');
  ok(again.made[2].g.classList.contains('ez-open') && !again.made[0].g.classList.contains('ez-open'), 'the open card survives a rebuild of the pane');
}
{
  const { p, made } = pane([['SPENDING LIMITS', true], ['THE FINE PRINT'], ['WHAT CAN STOP A RUN']]);
  eq(EasyPanel.cards(p, 'set:budget'), 2, 'the main menu is not a card; the two groups under it are');
  ok(!made[0].g.classList.contains('ez-card') && made[0].a.parentElement === made[0].g, 'the main menu stays open and plain, its controls untouched');
  const one = pane([['ONLY ONE']]);
  eq(EasyPanel.cards(one.p, 'x'), 0, 'a pane with one headed group is left alone');
}
// ---- card() + list(): a hand-built list
{
  const host = mk('div', '');
  const inner = mk('div', 'block');
  const a = EasyPanel.card({ icon: 'person', name: 'IDENTITY', line: 'Who you are', stat: '2 saved', body: inner });
  const b = EasyPanel.card({ icon: 'clock', name: 'SCHEDULE', line: 'When you work' });
  host.appendChild(a); host.appendChild(b); EasyPanel.list(host, 'hand');
  ok(host.classList.contains('ez-list') && inner.parentElement === a.querySelector('.ez-body'), 'the body node is placed inside the card, not copied');
  ok(/2 saved/.test(a.querySelector('.ez-head').innerHTML) && a.querySelector('.ez-head').classList.contains('ez-has-stat'), 'the head shows a few words of status');
  a.querySelector('.ez-head').click(); b.querySelector('.ez-head').click();
  ok(!a.classList.contains('ez-open') && b.classList.contains('ez-open'), 'a hand-built list opens one card at a time too');
}
// ---- ABOUT YOU covers every topic the dossier has
{
  const Dossier = require(path.join(ROOT, 'frontend/app/dossier.js'));
  const dims = (Dossier.DIMS || (Dossier.dims && Dossier.dims()) || []).map(d => d.key);
  ok(dims.length >= 9, 'the dossier lists its topics (' + dims.length + ')');
  eq(dims.filter(k => !EasyHome.TOPIC[k]), [], 'every dossier topic has a card line');
  const host = mk('div', ''); const blocks = {}; dims.forEach(k => { blocks[k] = mk('div', 'cd-sec'); });
  const door = mk('p', 'cd-privacy');
  const wrap = EasyHome.topics(host, dims.map(k => ({ key: k, label: k.toUpperCase() })), blocks, { [dims[0]]: 2 }, { goals: door });
  eq(wrap.children.length, dims.length, 'one card per topic, all in one list');
  ok(dims.every(k => blocks[k].closest('.ez-card')), 'each topic\'s own block is inside its card');
  ok(/2 saved/.test(wrap.children[0].querySelector('.ez-head').innerHTML) && /empty/.test(wrap.children[1].querySelector('.ez-head').innerHTML), 'a card says how much is saved, or that it is empty');
  ok(door.closest('.ez-card') === blocks.goals.closest('.ez-card'), 'the door to QUESTS › Goals sits inside the goals topic');
}
// ---- BUILD MODE's coach bar
{
  const root = mk('div', 'refit-overlay'); const dock = mk('div', 'refit-dock'); dock.getBoundingClientRect = () => ({ left: 10, right: 434, width: 424 }); root.appendChild(dock);
  const bar = EasyHome.coach(root, 'Pick a prop, then click the floor to place it · click a placed one to edit it', 'wheel zoom · space-drag pan · ESC deselect', false);
  ok(bar.parentElement === root && root.classList.contains('has-coach'), 'the bar is on the play field, not in the library');
  ok(/<div class="bc-do">Pick a prop, then click the floor to place it<\/div>/.test(bar.innerHTML), 'the move is the first clause, on its own');
  ok(/<span class="bc-tip">click a placed one to edit it<\/span>/.test(bar.innerHTML), 'the rest are tips');
  ok(/<span class="bc-key"><b>WHEEL<\/b>zoom<\/span>/.test(bar.innerHTML) && /<b>SPACE-DRAG<\/b>pan/.test(bar.innerHTML) && /<b>ESC<\/b>deselect/.test(bar.innerHTML), 'the camera keys are key caps');
  eq(bar.style['--bc-left'], '434px', 'it sits beside the library');
  ok(EasyHome.coach(root, 'A <b>bold</b> claim', '', true) === bar && /A &lt;b&gt;bold&lt;\/b&gt; claim/.test(bar.innerHTML) && bar.classList.contains('is-urgent'), 'one bar, text only, lit for a message');
}
// ---- wiring
{
  const html = read('frontend/index.html');
  const at = s => html.indexOf(s);
  ok(at('app/railicons.js') > 0 && at('app/railicons.js') < at('app/easypanel.js') && at('app/easypanel.js') < at('app/easy-home.js') && at('app/easy-home.js') < at('app/stationui.js'), 'the page loads the icons, the kit, then the panels that use it');
  ok(at('css/easypanel.css') > 0 && at('css/easypanel.css') < at('css/easy-home.css'), 'and the kit\'s styles before the panels\'');
  const ui = read('frontend/app/stationui.js');
  ok(/if \(typeof EasyPanel !== 'undefined'\) EasyPanel\.cards\(el, 'set:'/.test(ui), 'every SETTINGS pane is handed to the kit in the one place panes are arranged');
  ok(/EasyPanel\.reveal\(pick\)/.test(ui), 'a deep link to a setting opens its card');
  for (const k of ['perRun', 'perAgent', 'perDay', 'global']) ok(new RegExp('<span class="bg-what">[^<]{8,48}</span></label><span class="bg-money"><input id="bg-' + k + '"').test(ui), 'SPENDING LIMITS › ' + k + ': one short line, then its dollar box');
  ok(/<h4 class="ms-h ez-main">Usage<\/h4>/.test(ui) && /<h4 class="ms-h">Spending limits /.test(ui) &&/<h4 class="ms-h">THE FINE PRINT<\/h4>/.test(ui), 'the limits are the main menu; the long truths are one card');
  ok(/EasyHome\.topics\(el, dims, cards,/.test(ui), 'ABOUT YOU draws its topics as the one list');
  const build = read('frontend/app/build.js');
  ok(/if \(typeof EasyHome !== 'undefined' && EasyHome\.coach\) EasyHome\.coach\(root, /.test(build), 'BUILD MODE feeds the coach bar from setHint, and runs without it');
  const mkt = read('frontend/app/marketplace.js');
  ok(/'<div class="mkt-grid mkt-rows">' \+ buildTile \+ customs\.map\(cardHTML\)/.test(mkt) && /if \(!pinCustoms\) html \+= '<div class="mkt-grid mkt-rows mkt-build-first">' \+ buildTile \+ '<\/div>';/.test(mkt), 'RECRUIT: the build-a-class tile is the first tile');
  ok(!/customs\.map\(cardHTML\)\.join\(''\) \+ buildTile/.test(mkt), 'and never under the roster again');
  for (const f of ['frontend/css/easypanel.css', 'frontend/css/easy-home.css']) {
    const css = read(f).replace(/\/\*[\s\S]*?\*\//g, '');
    ok(!/dashed|dotted/.test(css), f + ': no dashed or dotted line');
    ok(!/#[0-9a-f]{3,8}\b/i.test(css), f + ': theme tokens only, no fixed colour');
  }
}
console.log('easy-panel.test: OK (' + n + ' assertions)');
