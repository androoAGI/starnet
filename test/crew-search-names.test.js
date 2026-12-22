/* node test/crew-search-names.test.js — the name of a chat in CREW search never breaks inside a word (1440x900 and 1280x720).

   0.17.0: click the search box and the station's chats list under it. "General" read "Genera" and, on the next line, "l": two
   sheets each gave that list a gutter, so a name had room for six letters, and the row let a word break where the room ended.
   A routine's name had less, beside its "21 runs" key. Now a name wraps between its words, one word too long for its line ends
   in "…", and the everyday names are whole in every kind of row.
   Measured, not pinned: the page's own markup and sheets (helpers/page-cascade.js), at the two laptop windows of the report. */
'use strict';
const A = require('./_assert.js');
const { openPage, el, split } = require('./helpers/page-cascade.js');
const { readFrontendFile } = require('./helpers/frontend-source.js');
globalThis.CSS = { supports: () => true };   // font-size-adjust: every engine the station ships in has it
const TextSize = require('../frontend/app/textsize.js');

const AUTO = 115;   // the TEXT SIZE a laptop starts with
const CASES = [[1440, 900, AUTO], [1280, 720, AUTO], [1440, 900, 90], [1440, 900, 100], [1440, 900, 130], [1440, 900, 145]];
const EVERYDAY = ['General', 'Weekly plan', 'Morning brief', 'Budget review'];
const NAMES = [...EVERYDAY, 'Quarterly numbers for the board', 'New session · STRATEGIST', 'Refactor authentication module', 'quarterly_report_2026.xlsx'];
const near = 0.01, n1 = x => Math.round(x * 10) / 10;
const few = list => (list.length > 4 ? [...list.slice(0, 4), 'and ' + (list.length - 4) + ' more'] : list);

/* what stands beside a name (railRowState and renderRail in app.js): the lamp, the time or the state, the row's class, its kind */
const ROWS = {
  'a read chat': ['seen', '23h'], 'an old chat': ['seen', '365d'], 'an unread chat': ['unseen', 'now', 'unread'], 'the open chat': ['seen', '2m', 'sel'],
  'a failed chat': ['failed', '12d'], 'a pinned chat': ['seen', '2m', 'pinned', 'pin'], 'a running chat': ['working', '59:59', 'busy'],
  'a chat whose crew works': ['working', '3 working', 'busy'], 'a chat that connects': ['connecting', 'Connecting', 'busy'],
  'a chat with an unread crew state': ['', 'crew · unknown'], 'a chat that waits': ['needsyou approval', 'Approval needed', 'attn'],
  'a routine': ['seen', '2h', '', 'runs'], 'a pinned routine': ['seen', '2h', 'pinned', 'runs pin'], 'a running routine': ['working', '0:42', 'busy', 'runs'], 'a routine that waits': ['needsyou reply', 'Reply needed', 'attn', 'runs'],
  'a group': ['seen', '2m', '', 'group'], 'a group at work': ['working', 'Working', 'busy', 'group'], 'a group that waits': ['needsyou reply', 'Reply needed', 'attn', 'group']
};
const rowHtml = ([dot, meta, cls = '', kind = '']) =>
  '<li class="ws-row ' + cls + '" data-id="w1"' + (/runs/.test(kind) ? ' data-runs="head"' : '') + ' tabindex="0"><span class="ws-dot ' + dot + '"></span>' + (/pin/.test(kind) ? '<span class="ws-pin"></span>' : '') +
  '<span class="ws-agent' + (kind === 'group' ? ' ws-agent-group' : '') + '">NOVA</span><span class="ws-title">NAME</span>' + (/runs/.test(kind) ? '<button class="ws-runs">21 runs</button>' : '') +
  '<span class="ws-meta">' + meta + '</span><span class="ws-receipt">Done.</span><button class="ws-kebab">⋯</button></li>';

/* the CREW rail with its search box in use, as crewrail.js lays it out: the list of chats, or the chats found by a word */
function station({ w, h, text, inbox = false, typed = false }) {
  const win = { w, h, widths: {} }, page = openPage(win), size = TextSize.split(text), find = page.find;
  const body = find('body'), screen = find('#screen-game'), stack = el('div', { id: 'cf-stack' }), list = find('#workstreams');
  Object.assign(body.style, { '--sn-unzoom': String(100 / size.layout), '--sn-tk': String(size.type) });
  if (inbox) body.className += ' rows-inbox';
  screen.className += ' active';
  find('#left').className += ' cf-on cf-browse' + (typed ? ' cf-searching' : '');
  find('#crew').before(stack);
  stack.append(find('#crew'), find('#ws-wrap'));
  list.before(find('#ws-search-results'));
  win.widths.left = page.length(screen, split(page.value(screen, 'grid-template-columns'), /\s/)[0]);
  if (typed) find('#ws-search-results').innerHTML = '<li class="ws-search-hit" tabindex="0"><b>NAME</b><small>…numbers for the board…</small></li>';
  else list.innerHTML = Object.values(ROWS).map(rowHtml).join('');

  const px = (n, prop) => (/^(auto|normal)?$/.test(page.value(n, prop) || '') ? 0 : page.px(n, prop, 0));
  const sides = n => ['margin-left', 'border-left-width', 'padding-left', 'padding-right', 'border-right-width', 'margin-right'].reduce((sum, prop) => sum + px(n, prop), 0);
  // the width inside a block of the rail. A list that scrolls keeps 8px free for its bar (pipglass.css)
  const lane = n => (page.value(n, 'scrollbar-gutter') === 'stable' && page.value(n, 'overflow-y') === 'auto' ? 8 : 0);
  const inner = n => (n.id === 'left' ? win.widths.left : inner(n.parent)) - sides(n) - lane(n);
  // VT323 draws a letter .4em wide; TEXT SIZE scales the glyph, not the space after it
  const letter = n => px(n, 'font-size') * 0.4 * size.type + px(n, 'letter-spacing');
  const width = n => (px(n, 'width') || n.textContent.length * letter(n)) + sides(n);
  return { page, px, inner, letter, width, rows: list.kids, hit: find('.ws-search-hit') };
}

/* one row: the room its name has, and whether the time or state beside it is whole, cut with "…", or pushed out of the row */
function lay(s, row) {
  const { page, px, inner, width } = s, value = (n, prop) => page.value(n, prop), kid = c => row.kids.find(k => k.classes.includes(c));
  const title = kid('ws-title'), meta = kid('ws-meta'), shown = row.kids.filter(k => value(k, 'display') !== 'none'), gap = px(row, 'column-gap');
  const least = px(title, 'min-width');
  let room, over = 0, lost = [];
  const atLeast = free => { over = Math.max(0, least - free); return Math.max(free, least); };
  if (value(row, 'display') === 'flex') room = atLeast(inner(row) - shown.filter(k => k !== title).reduce((sum, k) => sum + width(k) + gap, 0));
  else {
    const lines = [...value(row, 'grid-template-areas').matchAll(/"([^"]+)"/g)].map(m => m[1].trim().split(/\s+/)), tracks = split(value(row, 'grid-template-columns'), /\s/);
    const alone = i => shown.filter(k => k !== title && lines.some(line => line[i] === value(k, 'grid-area') && line.filter(a => a === line[i]).length === 1));
    const fixed = tracks.map((t, i) => (/fr\)?$/.test(t) ? 0 : t === 'auto' ? Math.max(0, ...alone(i).map(width)) : page.length(row, t))), loose = tracks.findIndex(t => /fr\)?$/.test(t));
    const free = inner(row) - fixed.reduce((sum, x) => sum + x, 0) - gap * (tracks.length - 1), span = lines.find(line => line.includes('title')).flatMap((a, i) => (a === 'title' ? [i] : []));
    // only a plain 1fr minds what its item needs. minmax(0,1fr) lets the name run under what stands beside it
    fixed[loose] = tracks[loose] === '1fr' ? atLeast(free) : free;
    room = span.reduce((sum, i) => sum + fixed[i], 0) + gap * (span.length - 1);
    lost = shown.filter(k => !lines.flat().includes(value(k, 'grid-area'))).map(k => k.className);
  }
  const gives = shown.includes(meta) && value(meta, 'flex-shrink') === '1' && value(meta, 'min-width') === '0' &&
    value(meta, 'overflow-x') === 'hidden' && value(meta, 'text-overflow') === 'ellipsis' && value(meta, 'white-space') === 'nowrap';
  return { title, room, lost, gives, beside: over < near ? 'whole' : gives && over < width(meta) ? 'cut' : 'pushed out' };
}
/* how a name reads in the room it has */
function read(s, n, room, name) {
  const words = s.page.value(n, 'white-space') === 'nowrap' ? [name] : name.split(' ');
  if (words.every(word => word.length * s.letter(n) <= room + near)) return 'whole';
  if (s.page.value(n, 'overflow-wrap') !== 'normal') return 'broken inside a word';
  return s.page.value(n, 'overflow-x') === 'hidden' && s.page.value(n, 'text-overflow') === 'ellipsis' ? 'ends in …' : 'runs out of its row';
}
const reads = /^(whole|ends in …)$/, unread = new Set();

for (const [w, h, text] of CASES) {
  const at = w + 'x' + h + ' at TEXT SIZE ' + text, wrong = [], short = [], times = [];
  for (const inbox of [false, true]) {
    const s = station({ w, h, text, inbox });
    for (const pointed of [false, true]) {
      if (pointed) for (const row of s.rows) row.point();
      Object.entries(ROWS).forEach(([kind, [, meta]], i) => {
        const row = lay(s, s.rows[i]), where = ' (' + kind + (pointed ? ', pointed at' : '') + (inbox ? ', INBOX rows' : ', COMPACT rows') + ', room ' + n1(row.room) + 'px)';
        for (const name of NAMES) {
          const how = read(s, row.title, row.room, name);
          if (!reads.test(how)) wrong.push(name + ' ' + how + where);
          else if (how !== 'whole' && text <= AUTO && EVERYDAY.includes(name)) short.push(name + ' ' + how + where);
        }
        for (const part of row.lost) wrong.push(part + ' has no place of its own' + where);
        if (row.beside === 'pushed out') wrong.push(meta + ' is pushed out' + where);
        else if (/^(now|\d+[mhd])$/.test(meta) ? row.gives : /^\d+:\d+$/.test(meta) && text === AUTO && row.beside === 'cut') times.push(meta + where);
      });
    }
    for (const condition of s.page.unread) unread.add(condition);
  }
  A.eq(few(wrong), [], 'the chats behind the search box, ' + at + ': no name breaks inside a word or runs out of its row');
  A.eq(few(short), [], at + ': an everyday name is whole in every kind of row');
  A.eq(few(times), [], at + ': the time of an idle chat never gives way' + (text === AUTO ? ', and a running clock is whole' : ''));
  const s = station({ w, h, text, typed: true }), name = s.hit.querySelector('b'), room = s.inner(name);
  A.eq(NAMES.filter(x => !reads.test(read(s, name, room, x))), [], 'the chats found by a word, ' + at + ': no name breaks inside a word');
  A.eq(EVERYDAY.filter(x => read(s, name, room, x) !== 'whole'), [], 'and an everyday name is whole');
  for (const condition of s.page.unread) unread.add(condition);
}
A.eq([...unread], [], 'every condition on these elements was read');
const drawn = readFrontendFile('app/app.js');
A.eq(['"ws-title"', '"ws-meta"', 'class="ws-pin"', 'ws-agent-group', '"ws-runs"', 'data-runs="head"', '"ws-kebab"', 'ws-search-hit', "' working'", 'crew · unknown'].filter(c => !drawn.includes(c)), [], 'the station still draws the parts measured here');
A.report('crew-search-names.test');
