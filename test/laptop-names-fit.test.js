/* node test/laptop-names-fit.test.js — on a laptop an agent's name gets the room first (1440x900, the stock rail and COMMS).

   0.17.0 gave the crew card a ⋯ key and the Overseer a crown, and both kept their room all the time: a name had 67px, the
   Overseer's 45, so RESEARCHER read "RESEA…" beside an empty corner. In COMMS the word next to the name was cut to a stub
   ("pi"). 0.16.0 gave the name the whole line. Now, until the card is pointed at, the name has the key's column too, and the
   mark or word beside a name is there whole or not at all. No line moves when the key shows.
   Measured, not pinned: the page's own markup and sheets (helpers/page-cascade.js), in both default text sizes. */
'use strict';
const vm = require('node:vm');
const A = require('./_assert.js');
const { openPage, el, split } = require('./helpers/page-cascade.js');
const { functionSourceIn } = require('./helpers/source.js');
const { readFrontendFile } = require('./helpers/frontend-source.js');
globalThis.CSS = { supports: () => true };   // font-size-adjust: every engine the station ships in has it
const TextSize = require('../frontend/app/textsize.js');

const markOverseer = vm.runInNewContext(functionSourceIn(readFrontendFile('app/crewrail.js'), 'markOverseer') + '\nmarkOverseer',
  { document: { createElement: tag => el(tag) }, RailIcons: require('../frontend/app/railicons.js') });
const NAME = 'SHIPWRIGHT-ONE';   // cut to a length: VT323 draws every letter equally wide
const near = 0.01, n1 = x => Math.round(x * 10) / 10;

/* The station screen with what the scripts add to it: one agent's card on the CREW rail (stationui.js, crewcards.js,
   crewrail.js) and the name button in COMMS (glass-comms.js). text = TEXT SIZE in percent, chat = COMMS dragged to a width. */
function station({ w = 1440, h = 900, text = 115, id = 'agent-2', chat = 0, working = false, warn = false, touch = false } = {}) {
  const win = { w, h, touch, widths: {} }, page = openPage(win), size = TextSize.split(text), find = page.find;
  Object.assign(find('body').style, { '--sn-unzoom': String(100 / size.layout), '--sn-tk': String(size.type) });
  const screen = find('#screen-game'), crew = find('#crew'), stack = el('div', { id: 'cf-stack' });
  screen.className += ' active';
  if (chat) screen.style['--chat-w'] = chat + 'px';   // chatresize.js
  find('#left').className += ' cf-on';
  crew.before(stack);
  stack.append(crew, find('#ws-wrap'));
  const tracks = split(page.value(screen, 'grid-template-columns'), /\s/);
  win.widths.left = page.length(screen, tracks[0]);
  win.widths['chat-panel'] = page.length(screen, tracks[tracks.length - 1]);
  crew.innerHTML = '<li class="crew-row' + (working ? ' working has-clock' : '') + '" role="button" tabindex="0" data-agent-id="' + id + '" aria-expanded="false">' +
    '<span class="crew-portrait"><img alt=""><span class="dot on"></span></span><div class="crew-main">' +
    '<div class="crew-name"><span class="crew-nm">NAME</span><span class="crew-room">Lv 1</span><span class="crew-clock">' + (working ? '0:05' : '') + '</span></div>' +
    '<div class="crew-status">idle</div><span class="crew-step"></span><div class="crew-prog bar-active"><div></div></div></div>' +
    '<span class="cf-count">1</span><button type="button" data-cf="options" aria-expanded="false"></button></li>';
  markOverseer(crew.kids[0]);
  find('.comms-agent-wrap').append(el('button', { type: 'button', class: 'gd-agent-toggle' }));
  find('.gd-agent-toggle').innerHTML = '<span>NAME</span><svg></svg>';
  find('#comms-idbar').append(el('button', { type: 'button', id: 'gc-add-agents' }), el('button', { type: 'button', id: 'comms-browser', class: 'comms-browser' }));
  if (warn) find('#comms-agent-model').className += ' comms-agent-warn';
  const px = (n, prop, whole) => page.px(n, prop, whole) || 0;
  const sides = (n, prop, whole) => px(n, prop + '-left', whole) + px(n, prop + '-right', whole);
  // VT323 draws a letter .4em wide; TEXT SIZE scales the glyph, not the space after it
  const letter = n => px(n, 'font-size') * 0.4 * size.type + px(n, 'letter-spacing');
  return { page, find, px, sides, letter, card: crew.kids[0], widths: win.widths };
}

/* ---- the CREW card: how its name line is laid out for a name of k letters and a run clock ---- */
function nameLine(s) {
  const { page, card, px, sides, letter } = s, q = sel => card.querySelector(sel), stack = s.find('#cf-stack');
  const main = q('.crew-main'), line = q('.crew-name'), nm = q('.crew-nm'), crown = q('.cf-crown'), clock = q('.crew-clock'), key = q('[data-cf=options]');
  // the rail less its gutters and the scrollbar's slot (8px in motion.css; the list keeps it free)
  const cardW = s.widths.left - sides(stack, 'margin') - sides(stack, 'padding') - 8 - sides(card, 'margin');
  const portrait = page.length(card, split(page.value(card, 'grid-template-columns'), /\s/)[0]);
  const row = cardW - sides(card, 'padding') - portrait - sides(main, 'padding');
  const wide = px(line, 'flex-basis', row), gap = px(line, 'column-gap'), space = px(clock, 'margin-right', wide);
  const piece = nm.parent === line ? null : nm.parent;   // the name and its crown as one piece
  const wraps = !!piece && page.value(piece, 'flex-wrap') === 'wrap';
  const mark = crown ? px(crown, 'width') + (piece ? px(piece, 'column-gap') : gap) : 0, each = letter(nm), tick = letter(clock);
  const most = px(nm, 'max-width', piece ? Math.min(wide, page.px(piece, 'max-width', wide)) : wide), room = Math.min(wide, most) - (piece && !wraps ? mark : 0);
  return {
    room, cardW, end: portrait + wide,
    keyShows: page.value(key, 'opacity') !== '0', keyLeft: cardW - px(key, 'right') - px(key, 'width'),
    alone: Math.abs(wide + sides(line, 'margin', row) - row) < near,   // a full row of its own: the status cannot join it
    // what waits on the piece's second line is out of sight: its box is cut where the name's own line ends
    cuts: wraps && page.value(piece, 'overflow-y') === 'hidden' && (page.px(piece, 'max-height') ?? Infinity) <= px(nm, 'font-size') * parseFloat(page.value(nm, 'line-height')) + near,
    lay(k, time = '') {
      const need = k * each, first = piece ? Math.min(wide, need + mark) : Math.min(room, need) + mark;
      return { need, whole: need <= room + near, crown: !!crown && (!wraps || need + mark <= room + near), clockBeside: first + gap + time.length * tick + space <= wide + near };
    }
  };
}
const AGENTS = [['agent-2', 'an agent'], ['agent', 'the Overseer']];

for (const text of [115, 100]) for (const [id, who] of AGENTS) {
  const s = station({ text, id }), whole = (k, when) => {
    const line = nameLine(s), at = line.lay(k);
    A.ok(at.whole && line.end < line.cardW, 'a name of ' + k + ' letters, ' + who + ' at TEXT SIZE ' + text + ': whole ' + when + ' (needs ' + n1(at.need) + 'px, has ' + n1(line.room) + ')');
  };
  whole(7, 'at rest'); whole(10, 'at rest');
  s.card.point();
  whole(7, 'when pointed at');
}
{
  const line = nameLine(station({ id: 'agent' }));
  A.ok(line.lay(4).whole && line.lay(4).crown, 'NOVA keeps the crown beside the name');
  A.ok(line.lay(10).whole && line.lay(10).crown, 'the wider laptop rail (0.17.0) holds a ten-letter name AND its crown');
  A.ok(line.lay(12).whole && !line.lay(12).crown && line.cuts, 'a crown that would cut the name is not drawn, not even its top edge');
  const desk = nameLine(station({ w: 1920, h: 1080, text: 100, id: 'agent' })).lay(10);
  A.ok(desk.whole && desk.crown, 'at the desk size a ten-letter Overseer has both, name and crown');
}
// the ⋯ key shows when the card is pointed at or focused or its menu is open, and always on a touch screen
const SHOW = {
  'pointed at': s => s.card.point(),
  focused: s => { s.card.states.add('focus-visible'); s.card.setAttribute('tabindex', '0'); },
  'with its menu open': s => s.card.querySelector('[data-cf=options]').setAttribute('aria-expanded', 'true')
};
for (const [id, who] of AGENTS) {
  A.ok(!nameLine(station({ id })).keyShows, who + ': the key is out of sight at rest, so its column is free');
  for (const [how, act] of Object.entries(SHOW)) {
    const s = station({ id });
    act(s);
    const line = nameLine(s);
    A.ok(line.keyShows && line.end <= line.keyLeft, who + ' ' + how + ': the name line ends before the key (' + n1(line.end) + ' of ' + n1(line.keyLeft) + ')');
  }
  const line = nameLine(station({ id, touch: true }));
  A.ok(line.keyShows && line.end <= line.keyLeft, who + ' on a touch screen: the key is always there, and the name line ends before it');
}
// nothing changes lines when the key shows: not the clock, not the status under the name
{
  const moved = [], joined = [];
  let beside = 0, below = 0;
  for (const [w, h, text] of [[1440, 900, 115], [1440, 900, 100], [1920, 1080, 100], [1366, 768, 150]]) for (const [id] of AGENTS) for (const working of [false, true]) {
    const s = station({ w, h, text, id, working }), rest = nameLine(s), where = [w, text, id, working ? 'working' : 'idle'].join(' ');
    s.card.point();
    const at = nameLine(s);
    if (!rest.alone || !at.alone) joined.push(where);
    if (working) for (const time of ['0:05', '12:34', '1:02:33']) for (let k = 1; k <= 14; k++) {
      const before = rest.lay(k, time).clockBeside;
      if (before !== at.lay(k, time).clockBeside) moved.push(where + ', ' + k + ' letters, ' + time);
      if (before) beside++; else below++;
    }
  }
  A.eq(moved, [], 'the run clock keeps its line when the card is pointed at');
  A.ok(beside > 20 && below > 20, 'both places of the clock were measured: ' + beside + ' beside the name, ' + below + ' under it');
  A.eq(joined, [], 'the status keeps the line under the name');
}

/* ---- the COMMS strip: the name button, then a word on its model ("pinned", "pin: …", "follows station default") ---- */
function strip(s) {
  const { page, px, sides, letter, find } = s, bar = find('#comms-idbar'), box = find('.comms-identity'), button = find('.gd-agent-toggle'), word = find('#comms-agent-model');
  const panel = s.widths['chat-panel'], portrait = find('.comms-portrait'), edge = side => px(button, 'padding-' + side) + px(button, 'border-' + side + '-width');
  const room = panel - sides(bar, 'margin', panel) - sides(bar, 'padding', panel) - px(portrait, 'width') * px(portrait, 'zoom')
    - px(find('#gc-add-agents'), 'width') - px(find('#comms-browser'), 'width') - (bar.kids.length - 1) * px(bar, 'column-gap');
  const frame = edge('left') + edge('right') + px(button, 'column-gap') + px(button.kids[1], 'width') + sides(button, 'margin');
  const tall = px(button, 'font-size') * parseFloat(page.value(button, 'line-height')) + edge('top') + edge('bottom');
  const cut = /^inset\((.*)\)$/.exec(page.value(box, 'clip-path') || ''), clip = cut && split(cut[1], /\s/).map(x => -page.length(box, x));
  return {
    room, tall, stacked: page.value(box, 'flex-direction') === 'column', height: page.px(box, 'height'), wraps: page.value(box, 'flex-wrap') === 'wrap', second: tall + px(box, 'row-gap'),
    clip: clip && { top: clip[0], side: clip[1] ?? clip[0], bottom: clip[2] ?? clip[0] },   // how far past its edges it is drawn; null = not cut
    lay(k, note = 'pinned') {
      const name = k * letter(button) + frame, left = room - name - px(box, 'column-gap');
      if (this.stacked) return { name, need: note.length * letter(word), drawn: this.height == null ? room : 0 };   // a line of its own
      const waits = this.wraps && px(word, 'flex-basis') > left + near;
      return { name, need: note.length * letter(word), drawn: waits ? 0 : Math.max(0, left) };
    }
  };
}
for (const [text, chat] of [[115, 0], [100, 0], [115, 360]]) {
  const s = strip(station({ text, chat })), cut = [], where = 'COMMS at TEXT SIZE ' + text + (chat ? ', dragged to ' + chat + 'px' : '');
  for (let k = 3; k <= 11; k++) {
    const at = s.lay(k);
    if (at.name > s.room + near) cut.push(NAME.slice(0, k) + ' needs ' + n1(at.name) + ' of ' + n1(s.room));
    if (at.drawn && at.drawn < at.need - near) cut.push(NAME.slice(0, k) + ': "pinned" needs ' + n1(at.need) + ' and has ' + n1(at.drawn));
  }
  A.eq(cut, [], where + ': the name is whole, and "pinned" is whole or not there');
  for (const k of [4, 7]) A.ok(s.lay(k).drawn >= s.lay(k).need, where + ': a name of ' + k + ' letters has "pinned" beside it, whole');
  A.ok(s.wraps && s.clip && s.height === s.tall && s.second >= s.height + s.clip.bottom, where + ': a word with no room waits on a line below the strip, out of sight');
}
// A larger window has room for two lines: the word stands under the name there, so the longest name cannot cut it.
for (const [w, h] of [[1441, 881], [1800, 1125], [1920, 1080], [2560, 1440]]) for (const text of [100, 115, 150]) {
  const s = strip(station({ w, h, text })), at = s.lay(18);
  A.ok(s.stacked && !s.wraps && s.height == null && !s.clip && at.drawn >= at.need, 'COMMS at ' + w + 'x' + h + ', TEXT SIZE ' + text + ': "pinned" is whole on its own line under a name of 18 letters');
}
{
  const s = strip(station());
  A.ok(!s.clip || (s.clip.top >= 4 && s.clip.bottom >= 4 && s.clip.side >= 8), 'the name button keeps its whole focus ring (2px thick, 2px off the button, which starts 4px left of the strip)');
  A.ok(strip(station({ warn: true })).lay(10, 'agent unavailable — roster out of sync').drawn > 0, 'a roster warning is never put out of sight');
}
{
  const s = station({ id: 'agent', working: true });
  nameLine(s); strip(s);
  A.eq([...s.page.unread], [], 'every condition on these elements was read');
  const drawn = ['stationui', 'crewcards', 'crewrail', 'glass-comms'].map(f => readFrontendFile('app/' + f + '.js')).join('\n');
  A.eq(['crew-portrait', 'crew-main', 'crew-name', 'crew-nm', 'crew-room', 'crew-clock', 'crew-status', 'crew-step', 'cf-count', 'cf-stack', 'gd-agent-toggle'].filter(c => !drawn.includes(c)), [], 'the station still draws the parts measured here');
}
/* ---- Crew search with nothing found: the line names the room and the agent it was limited to (roomscope.js noMatch) ---- */
{
  const words = ('No agents or ' + 'W'.repeat(18) + ' chats found in ' + 'W'.repeat(24) + '.').split(' ');   // the longest names the fields take
  for (const [w, h, text, seam] of [[1280, 720, 150], [1280, 720, 100], [1440, 900, 115], [1440, 900, 150], [1920, 1080, 150], [1440, 900, 150, 232]]) {
    const s = station({ w, h, text }), { page, find, sides } = s, left = find('#left'), list = find('#ws-search-results'), line = el('li', { class: 'ws-search-empty' });
    left.className += ' cf-browse cf-searching';
    list.append(line);
    if (seam) find('#screen-game').style['--crew-w'] = seam + 'px';   // the seam dragged as far in as it goes (leftrail.js)
    let room = page.length(find('#screen-game'), split(page.value(find('#screen-game'), 'grid-template-columns'), /\s/)[0]) - 8;
    for (let n = line; n !== left; n = n.parent) room -= sides(n, 'margin') + sides(n, 'padding');
    const fits = Math.floor((room - sides(left, 'padding')) / s.letter(line)), breaks = /^(anywhere|break-word)$/.test(page.value(line, 'overflow-wrap') || '');
    const where = w + 'x' + h + ' at ' + text + '%' + (seam ? ', rail dragged in' : '');
    A.ok(fits >= 'agents'.length, where + ': every word of the line itself is whole (' + fits + ' letters a line)');
    A.ok(!/nowrap|pre$/.test(page.value(line, 'white-space') || '') && (breaks || words.every(x => x.length <= fits)), where + ': a long room or agent name goes on to the next line, never off the edge');
    A.eq([page.value(line, 'max-height') || 'none', page.value(list, 'max-height'), page.value(list, 'overflow-y')], ['none', 'none', 'auto'], where + ': none of its lines is cut off');
  }
}

A.report('laptop-names-fit.test');
