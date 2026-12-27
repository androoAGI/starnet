/* node test/steady-view.test.js — STEADY VIEW (frontend/app/steadyview.js): a change that SHRINKS the COMMS transcript where
   the reader can see it waits until it cannot move what they are reading.

   THE BUG (Andrew 2026-11-28: "the chat area with the agent does not stay in the spot that I put it and it snaps back scrolling
   slightly above where I want every time"). At the end of every run COMMS compacted itself under the reader: the rails folded,
   the footer settled under the reply and the rows the rails had split merged their headers, the "my read" folded, the live card
   shrank to a one-line footer. Under a reader at the bottom the browser has to clamp the scroll offset, so every row above the
   change slid DOWN — 64-102 px a run, measured live at Andrew's settings (1440x900, TEXT SIZE 90), plus ~21 px at every send as
   the previous run's rating row collapsed a frame after the new turn's rows. The 11-15 fix held a blank "tail floor" under the
   last line instead and was reverted 11-22 (up to 276 px of empty COMMS); there is no spacer here.

   1. the pure core (where, heldTop) · 2. a simulated scroll box that clamps like a browser and has NO scroll anchoring (WebKit):
   the old path reproduces the drop, the steady path moves nothing on screen · 3. chat.js's helpers, executed · 4. the wiring.
   The live proof (paint-timed probe at Andrew's settings) is in the lane's report; this file locks the mechanism. */
'use strict';
const A = require('./_assert.js');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const SteadyView = require('../frontend/app/steadyview.js');

const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

/* ---------- 1. the pure core ---------- */
{
  const { where, heldTop, EDGE } = SteadyView;
  const view = { top: 600, height: 400 };   // the reader sees content px 600..1000
  A.eq(where({ top: 100, bottom: 250 }, view), 'above', 'a region wholly above the view is above');
  A.eq(where({ top: 1100, bottom: 1300 }, view), 'below', 'a region wholly below the view is below');
  A.eq(where({ top: 750, bottom: 1000 }, view), 'seen', 'a region inside the view is seen');
  A.eq(where({ top: 100, bottom: 2000 }, view), 'seen', 'a region taller than the view, around it, is seen');
  A.eq(where({ top: 100, bottom: 600 - EDGE + 1 }, view), 'seen', 'a region that grazes the view top (within EDGE) still counts as seen');
  A.eq(where({ top: 100, bottom: 600 - EDGE }, view), 'above', '…one EDGE clear of it is above');
  A.eq(where({ top: 1000 + EDGE - 1, bottom: 1200 }, view), 'seen', 'a region that grazes the view bottom still counts as seen');
  A.eq(where({ top: 1000 + EDGE, bottom: 1200 }, view), 'below', '…one EDGE clear of it is below');
  A.eq(where(null, view), 'gone', 'no box at all is gone');
  A.eq(where({ top: 300, bottom: 300 }, view), 'gone', 'an empty box is gone');
  A.eq(heldTop(500, 100, 60, 1), 460, 'the anchor rose 40 px: scroll back up 40');
  A.eq(heldTop(500, 100, 64, 0.9), 460, 'TEXT SIZE 90: 36 visual px are 40 layout px of scrollTop');
  A.eq(heldTop(500, 100, 140, 1), 540, 'the anchor fell 40 px: scroll down 40');
  A.eq(heldTop(500, 100, 60, 0), 460, 'no usable scale reads as 1');
}

/* ---------- 2. a scroll box that clamps like a browser (and anchors nothing, like WebKit) ---------- */
// rows stacked in a column; scrollTop is layout px and clamps to [0, scrollHeight - clientHeight]; rects are VISUAL px (× k,
// TEXT SIZE is a body zoom). A row's room = its box + its bottom margin (CSS mb0, or an inline style.marginBottom). LIKE A
// BROWSER, EVERY LAYOUT READ CLAMPS: reading a row's offsetTop/offsetHeight/rect, the log's scrollTop/scrollHeight, lays the
// rows out first, so a read taken while the transcript is shorter pulls the view right there. Style reads do not.
function box(heights, viewH, k) {
  k = k || 1;
  const kids = [];
  const margin = c => (c.style.marginBottom ? parseFloat(c.style.marginBottom) : c.mb0);
  const room = c => c.h + margin(c);
  const yOf = c => { let y = 0; for (const o of kids) { if (o === c) break; if (!o.gone) y += room(o); } return y; };
  const drawn = () => kids.filter(c => !c.gone);
  const height = () => Math.max(viewH, drawn().reduce((s, c) => s + room(c), 0));
  const layout = () => { log._st = Math.max(0, Math.min(log._st, height() - viewH)); };
  const log = {
    clientHeight: viewH, offsetHeight: viewH, _st: 0,
    get scrollHeight() { layout(); return height(); },
    get scrollTop() { layout(); return this._st; },
    set scrollTop(v) { this._st = Math.max(0, Math.min(Number(v) || 0, height() - this.clientHeight)); },
    get children() { return drawn(); },
    get lastElementChild() { const d = drawn(); return d[d.length - 1] || null; },
    contains(n) { return kids.includes(n) && !n.gone; },
    getBoundingClientRect() { layout(); return { top: 50 * k, height: viewH * k, bottom: (50 + viewH) * k }; }
  };
  const add = (h, mb0) => {
    const c = { id: 'r' + kids.length, h, mb0: mb0 || 0, gone: false, style: { marginBottom: '' } };
    Object.defineProperty(c, 'isConnected', { get: () => !c.gone });
    Object.defineProperty(c, 'offsetTop', { get: () => { layout(); return yOf(c); } });
    Object.defineProperty(c, 'offsetHeight', { get: () => { layout(); return c.h; } });
    Object.defineProperty(c, 'previousElementSibling', { get: () => { const d = drawn(), i = d.indexOf(c); return i > 0 ? d[i - 1] : null; } });
    c.getClientRects = () => { layout(); return c.gone || !c.h ? [] : [1]; };
    c.getBoundingClientRect = () => { layout(); const top = (50 + yOf(c) - log._st) * k; return { top, bottom: top + c.h * k, height: c.h * k }; };
    kids.push(c);
    return c;
  };
  heights.forEach(h => add(h));
  const style = n => ({ marginTop: '0px', marginBottom: margin(n) + 'px' });
  const reflow = () => layout();
  const bottom = () => { log.scrollTop = log.scrollHeight; };
  // where every row the reader can see sits on screen (visual px)
  const onScreen = () => {
    const out = new Map();
    for (const c of kids) {
      if (c.gone) continue;
      const r = c.getBoundingClientRect(), lt = 50 * k, lb = (50 + viewH) * k;
      if (r.bottom > lt && r.top < lb) out.set(c.id, Math.round(r.top * 100) / 100);
    }
    return out;
  };
  const moved = (before, after) => { let m = 0; for (const [id, t] of before) if (after.has(id)) m = Math.max(m, Math.abs(after.get(id) - t)); return m; };
  const shrink = (i, by) => () => { kids[i].h -= by; reflow(); };
  const resolver = extra => SteadyView.create(log, Object.assign({ style }, extra || {}));
  return { log, kids, add, reflow, bottom, onScreen, moved, shrink, resolver };
}

{
  // THE BUG, reproduced: a reader at the bottom, the last run's rows on screen, a 40 px compaction inside them
  const b = box(Array(20).fill(50), 400);
  b.bottom();
  const before = b.onScreen();
  b.shrink(17, 40)();
  const after = b.onScreen();
  A.ok(b.log.scrollTop === 560, 'the old path: the clamp pulled the bottom reader\'s scroll offset 40 px up');
  A.ok(after.get('r12') - before.get('r12') === 40, 'the old path: every row above the change slid 40 px DOWN on screen (the reported snap)');
}

{
  // the steady path, same reader: the change WAITS, so nothing on screen moves; then flush lands it in one go
  const b = box(Array(20).fill(50), 400);
  b.bottom();
  const sv = b.resolver();
  const before = b.onScreen();
  let applied = 0;
  const res = sv.shrink(b.kids.slice(15), () => { applied++; b.shrink(17, 40)(); });
  A.eq(res, 'wait', 'a compaction inside the reader\'s view waits');
  A.eq(applied, 0, '…and nothing was applied');
  A.eq(b.moved(before, b.onScreen()), 0, '…so no row on screen moved');
  A.eq(sv.readout(), { waiting: 1, landed: 0, waited: 1, held: 0, booked: false }, 'the readout counts it waiting');
  A.eq(sv.check(), 0, 'a check while it is still on screen lands nothing');
  A.eq(sv.flush(), 1, 'flush (the next turn) lands it');
  A.eq(applied, 1, '…exactly once');
  A.eq(sv.pending(), 0, '…and the queue is empty');
}

{
  // the reader scrolls up past the waiting run: it lands BELOW the view, and the rows they are looking at stay put
  const b = box(Array(20).fill(50), 400);
  b.bottom();
  const sv = b.resolver();
  sv.shrink(b.kids.slice(15), b.shrink(17, 40));
  b.log.scrollTop = 100;   // their own scroll: the run (content 750..1000) is now under the view (100..500)
  const before = b.onScreen();
  A.eq(sv.check(), 1, 'their scroll took it out of view: check lands it');
  A.eq(b.moved(before, b.onScreen()), 0, 'landing below the view moved nothing they can see');
  A.eq(b.log.scrollTop, 100, '…and did not pull the view (the region itself is transcript under it)');
  A.eq(b.log.scrollHeight, 960, 'the compaction is in');
}

{
  // the run is ABOVE the reader: it lands at once, and the first row on screen is held (no browser anchoring needed)
  for (const k of [1, 0.9]) {
    const b = box(Array(20).fill(50), 400, k);
    b.log.scrollTop = 300;   // view 300..700; rows 1..3 are content 50..200
    const sv = b.resolver();
    const before = b.onScreen();
    A.eq(sv.shrink(b.kids.slice(1, 4), b.shrink(2, 40)), 'now', 'k=' + k + ': a compaction wholly above the view lands at once');
    A.ok(b.moved(before, b.onScreen()) < 0.01, 'k=' + k + ': …and every row on screen stays where it was');
    A.ok(Math.abs(b.log.scrollTop - 260) < 0.01, 'k=' + k + ': …by taking the 40 layout px off the scroll offset');
  }
}

{
  // the run is below a reader who scrolled up before it ended: lands at once, nothing moves
  const b = box(Array(20).fill(50), 400);
  b.log.scrollTop = 0;
  const sv = b.resolver();
  const before = b.onScreen();
  A.eq(sv.shrink(b.kids.slice(15), b.shrink(17, 40)), 'now', 'a compaction wholly below the view lands at once');
  A.eq(b.moved(before, b.onScreen()), 0, '…and nothing on screen moved');
}

{
  // no layout (COMMS behind another view): there is no view to move, so it lands now; nodes already gone land now too
  const b = box(Array(20).fill(50), 400);
  b.log.clientHeight = 0;
  const sv = b.resolver();
  let n = 0;
  A.eq(sv.shrink([b.kids[3]], () => { n++; }), 'now', 'a 0-tall COMMS lands at once');
  A.eq(n, 1, '…applied');
  const b2 = box(Array(20).fill(50), 400);
  b2.bottom();
  const sv2 = b2.resolver();
  b2.kids[18].gone = true;
  A.eq(sv2.shrink([b2.kids[18]], () => { n++; }), 'now', 'a change whose rows are no longer drawn lands at once');
}

{
  // drop (the transcript is drawn again) forgets; a failing change never wedges the queue
  const b = box(Array(20).fill(50), 400);
  b.bottom();
  const sv = b.resolver();
  let n = 0;
  sv.shrink(b.kids.slice(15), () => { n++; });
  A.eq(sv.drop(), 1, 'drop forgets what waited');
  A.eq(sv.flush(), 0, '…so a later flush has nothing');
  A.eq(n, 0, '…and it never applied to the old rows');
  sv.shrink(b.kids.slice(15), () => { throw new Error('boom'); });
  sv.shrink(b.kids.slice(16), () => { n++; });
  A.eq(sv.flush(), 2, 'a change that throws still leaves the queue');
  A.eq(n, 1, '…and the next one lands');
  sv.shrink(b.kids.slice(15), () => { throw new Error('boom'); });
  sv.shrink(b.kids.slice(15), () => { n++; });
  b.log.scrollTop = 0;
  A.eq(sv.check(), 2, 'check lands past a throwing change too');
  A.eq(n, 2, '…the one after it included');
}

/* ---------- 2b. HELD ROOM: the two changes that cannot wait (the caret goes, the live card becomes its footer) ---------- */
{
  // THE CLAMP RULE, shown: a shrink, then ANY layout read, then a hold — the hold is too late, the view was already pulled
  const b = box(Array(18).fill(50), 400);
  const reply = b.add(120), card = b.add(31, 8);
  b.bottom();
  const sv = b.resolver();
  const before = b.onScreen();
  reply.h -= 20;
  void b.log.scrollTop;   // a layout read while the transcript is shorter
  sv.hold(card, 20);
  A.eq(b.moved(before, b.onScreen()), 20, 'the naive order (shrink, read, hold) still slid every row 20 px: the clamp happened at the read');
}
{
  // the run ends under a bottom reader: the reply's caret line (20) closes and the live card (31 + 8) becomes a 19 px footer
  const b = box(Array(18).fill(50), 400);
  const reply = b.add(120), card = b.add(31, 8);
  b.bottom();
  const sv = b.resolver();
  const before = b.onScreen(), st0 = b.log.scrollTop, sh0 = b.log.scrollHeight;
  // the caret: the paragraph closes now (closing measures it with a provisional hold in place), its line held on the last row
  A.eq(sv.closing(reply, () => { reply.h -= 20; }), 20, 'closing holds the caret\'s line');
  A.eq(card.style.marginBottom, '28px', '…on the row that ends the transcript (the card: its own 8 + 20)');
  // the card: it resolves (31 px + 8 → 19 px + 2), then goes on taking the room it took live — the caret's held line included
  const liveRoom = sv.room(card);
  A.eq(liveRoom, 59, 'the live card\'s room, measured with the caret\'s line already held on it');
  card.h = 19; card.mb0 = 2;
  A.eq(sv.keep(card, liveRoom), 38, 'keep holds what the footer falls short by (18 of its own + the caret\'s 20)');
  A.eq(b.log.scrollHeight, sh0, 'the transcript kept its height');
  A.eq(b.log.scrollTop, st0, '…so the clamp never pulled the bottom reader');
  const after = b.onScreen();
  after.delete(card.id); before.delete(card.id);
  A.eq(b.moved(before, after), 0, 'every row above the footer stayed exactly where it was');
  A.eq(card.style.marginBottom, '40px', 'both rooms ride the footer as one bottom margin (its own 2 + 38 held)');
  A.eq(sv.readout().held, 38, 'the readout says how much room is held');
  // a post-run row (the rating ask, 26 px) lands under it: it takes the held room instead of pushing below it
  const rate = b.add(26);
  const pre = b.onScreen();
  A.eq(sv.absorb(), 26, 'absorb gives the new row the room it needs');
  A.eq(b.log.scrollHeight, sh0, '…so the transcript still has the same height');
  const post = b.onScreen();
  post.delete(rate.id);
  A.eq(b.moved(pre, post), 0, '…and nothing above the new row moved');
  A.eq(card.style.marginBottom, '14px', 'the footer still holds the rest (2 + 12)');
  A.eq(sv.absorb(), 0, 'a follow with nothing new under it gives nothing');
  // a bigger row takes the rest, and grows the transcript only by what is left over
  b.add(60);
  A.eq(sv.absorb(), 12, 'a row bigger than what is held takes all of it');
  A.eq(card.style.marginBottom, '', 'the footer is back to its own margin');
  A.eq(sv.readout().held, 0, 'nothing is held');
}
{
  // ABSORB AT THE FRAME (live probe 11-28: the bottom reader slid 12-15 px as the rating ask landed). row() appends a PLAIN
  // row and follows; its caller then dresses it SMALLER (workRateBeat: the stamp line goes, the margins change). The run end
  // left 40 px held on the footer.
  const setup = extra => {
    const b = box(Array(18).fill(50), 400);
    const card = b.add(59, 2);
    b.bottom();
    const sv = b.resolver(extra);
    const liveRoom = sv.room(card);
    card.h = 19;
    sv.keep(card, liveRoom);
    return { b, card, sv, sh0: b.log.scrollHeight, before: b.onScreen() };
  };
  {
    const frames = [];
    const { b, card, sv, sh0, before } = setup({ frame: fn => { frames.push(fn); return frames.length; } });
    A.eq(card.style.marginBottom, '42px', 'the footer holds 40 px (its own 2 + 40)');
    const rate = b.add(45);   // row(): the plain row, stamp line shown
    A.eq(sv.absorbSoon(), 'booked', 'a follow books the absorb for the next frame');
    A.eq(card.style.marginBottom, '42px', '…and gives nothing yet');
    b.bottom();
    rate.h = 26;              // workRateBeat dresses it
    const ran = [];
    A.eq(sv.absorbSoon(() => ran.push(card.style.marginBottom)), 'booked', 'a second follow in the same task books nothing new');
    A.eq(frames.length, 1, '…one frame, one absorb');
    A.eq(ran.length, 0, 'its follow waits for the frame too');
    A.eq(b.log.scrollHeight, sh0 + 26, 'dressed, the transcript is still taller than before: no read in between can clamp');
    b.bottom();
    frames.shift()();
    A.eq(card.style.marginBottom, '16px', 'at the frame the DRESSED row takes its 26 px (2 + 14 left)');
    A.eq(ran, ['16px'], 'the follow runs once, in that frame, right behind the absorb (the room already given)');
    A.eq(b.log.scrollHeight, sh0, 'the transcript keeps its height');
    const after = b.onScreen();
    after.delete(rate.id);
    A.eq(b.moved(before, after), 0, 'nothing the reader saw moved');
    A.eq(sv.readout().booked, false, 'nothing is booked once it ran');
  }
  {
    // negative control: the old follow, absorbing at the append, measured the plain row
    const { b, sv, before } = setup();
    const rate = b.add(45);
    A.eq(sv.absorb(), 40, 'the old path: the plain 45 px row took all 40 px held');
    b.bottom();
    rate.h = 26;
    b.bottom();
    const after = b.onScreen();
    after.delete(rate.id);
    A.eq(b.moved(before, after), 14, 'the old path: dressed, the transcript came out 14 px short and every row the reader saw slid 14 px');
  }
  {
    // a host with no animation frames (node): the follow absorbs at once
    const { b, sv } = setup();
    b.add(26);
    let heldWhenFollowed = -1;
    A.eq(sv.absorbSoon(() => { heldWhenFollowed = sv.readout().held; }), 'now', 'no frames: it absorbs at once');
    A.eq(sv.readout().held, 14, '…26 of the 40 px taken');
    A.eq(heldWhenFollowed, 14, '…and its follow ran right behind the absorb');
  }
  {
    // a booking outlived by its holds: release / drop leave the frame nothing to do; nothing held books nothing
    const frames = [];
    const { b, card, sv } = setup({ frame: fn => { frames.push(fn); return frames.length; } });
    b.add(26);
    let followed = 0;
    A.eq(sv.absorbSoon(() => followed++), 'booked', 'booked');
    sv.release();
    frames.shift()();
    A.eq(card.style.marginBottom, '', 'release gave the room back and the stale frame did nothing');
    A.eq(followed, 0, '…not even the follow it carried (the compaction that released it follows on its own)');
    A.eq(sv.absorbSoon(() => followed++), 'none', 'nothing held: nothing to book');
    A.eq(frames.length, 0, '…and no frame');
    A.eq(followed, 0, '…and no follow from it (the caller follows as it always did)');
  }
}
{
  // a quick run: the footer resolved ABOVE the reply (the live card had not re-pinned under it yet). Nothing moves either way.
  const b = box(Array(18).fill(50), 400);
  const card = b.add(31, 8), reply = b.add(120);
  b.bottom();
  const sv = b.resolver();
  const before = b.onScreen(), sh0 = b.log.scrollHeight;
  A.eq(sv.closing(reply, () => { reply.h -= 20; }), 20, 'the reply ends the transcript: its own caret line is held on it');
  A.eq([reply.style.marginBottom, card.style.marginBottom], ['20px', ''], '…and the provisional hold on the row above is gone');
  const liveRoom = sv.room(card);
  card.h = 19; card.mb0 = 2;
  A.eq(sv.keep(card, liveRoom), 18, 'the footer above it keeps its own room');
  A.eq(b.log.scrollHeight, sh0, 'the transcript kept its height');
  A.eq(b.moved(before, b.onScreen()), 0, 'no row moved, the reply\'s text included');
}
{
  // an empty stub row that ends the transcript goes whole: its room is held on the row above it
  const b = box(Array(18).fill(50), 400);
  const card = b.add(31, 8), stub = b.add(44);
  b.bottom();
  const sv = b.resolver();
  const before = b.onScreen(), sh0 = b.log.scrollHeight;
  A.eq(sv.closing(stub, () => { stub.gone = true; }), 44, 'a removed stub gives back its whole room');
  A.eq(card.style.marginBottom, '52px', '…held on the row that now ends the transcript');
  A.eq(b.log.scrollHeight, sh0, 'the transcript kept its height');
  before.delete(stub.id);
  A.eq(b.moved(before, b.onScreen()), 0, 'nothing above it moved');
  let ran = 0;
  A.eq(sv.closing(null, () => { ran++; }), 0, 'no row: it only closes');
  A.eq(ran, 1, '…and the close still ran');
}
{
  // the lowest hold gives first; release gives everything back; flush releases too; drop forgets
  const b = box(Array(10).fill(50), 300);
  const a = b.add(40), c = b.add(40);
  b.bottom();
  const sv = b.resolver();
  sv.hold(a, 10); sv.hold(c, 15);
  b.add(20);
  A.eq(sv.absorb(), 20, 'a 20 px row takes 20 px of held room');
  A.eq([a.style.marginBottom, c.style.marginBottom], ['5px', ''], 'the lowest hold (15) gave first, then the one above it (5 of 10)');
  A.eq(sv.release(), 1, 'release gives back what was still held');
  A.eq(a.style.marginBottom, '', '…to the row\'s own margin');
  sv.hold(c, 12);
  sv.shrink(b.kids.slice(10), () => {});
  A.eq(sv.flush(), 1, 'flush lands the waiting change');
  A.eq(c.style.marginBottom, '', '…and releases held room with it');
  sv.hold(c, 12);
  A.eq(sv.drop(), 0, 'drop forgets (the rows are about to be drawn again)');
  A.eq(sv.readout().held, 0, '…held room included');
  const gone = b.add(30);
  gone.gone = true;
  A.eq(sv.hold(gone, 10), 0, 'a row that is not drawn holds nothing');
}

/* ---------- 3. chat.js's helpers, executed ---------- */
const chat = read('frontend/app/chat.js');
const lift = (header, ctx, name) => {
  const body = A.fnBody(chat, header);
  A.ok(body.length > 20 && body.length < 4000, name + ' sliced (' + body.length + ' chars)');
  vm.runInContext(body + '\nthis.' + name + ' = ' + name + ';', ctx);
  return ctx[name];
};
{
  // room(): fractional layout px at TEXT SIZE 90 (offsetHeight would round 18.2 to 18: a visible 1 px slide per measurement)
  const b = box([50, 18.2], 400, 0.9);
  const sv = b.resolver();
  b.kids[1].mb0 = 2;
  A.ok(Math.abs(sv.room(b.kids[1]) - 20.2) < 1e-9, 'room = the box in fractional layout px + its margins (' + sv.room(b.kids[1]) + ')');
  b.kids[1].gone = true;
  A.eq(sv.room(b.kids[1]), 0, 'a row that is not drawn takes no room');
}
{
  const ctx = vm.createContext({});
  const runStretch = lift('  function runStretch(card) {', ctx, 'runStretch');
  const mk = (cls) => ({ cls: cls.split(' '), classList: null });
  const rows = ['user', 'rail', 'agent cmsg', 'user steer-echo', 'agent cmsg', 'card', 'rate', 'user', 'agent cmsg'].map(mk);
  rows.forEach((r, i) => {
    r.classList = { contains: c => r.cls.includes(c) };
    r.previousElementSibling = rows[i - 1] || null;
    r.nextElementSibling = rows[i + 1] || null;
  });
  const got = runStretch(rows[5]).map(r => rows.indexOf(r)).sort((a, b) => a - b);
  A.eq(got, [1, 2, 3, 4, 5, 6], 'the run\'s stretch runs from the turn that started it to the next turn (a mid-run note is inside it)');
}
{
  const calls = [];
  const ctx = vm.createContext({ briefCards: [] });
  vm.runInContext('var briefCards = [];', ctx);
  const spend = lift('  function spendBriefCards() {', ctx, 'spendBriefCards');
  const fold = lift('  function foldBriefCards(cards) {', ctx, 'foldBriefCards');
  const card = id => ({ node: id, shut: () => calls.push('shut ' + id), close: () => calls.push('close ' + id) });
  vm.runInContext('briefCards.push(this.a, this.b);', Object.assign(ctx, { a: card('a'), b: { node: 'b', shut: () => { throw new Error('detached'); }, close: () => calls.push('close b') } }));
  const spent = spend();
  A.eq(calls, ['shut a'], 'spendBriefCards shuts each card now (a throwing one never stops the rest)');
  A.eq(vm.runInContext('briefCards.length', ctx), 0, '…and empties the registry, so it can never hold a stale card');
  fold(spent);
  A.eq(calls, ['shut a', 'close a', 'close b'], 'foldBriefCards(spent) folds exactly the cards that run spent');
  calls.length = 0;
  vm.runInContext('briefCards.push(this.c);', Object.assign(ctx, { c: card('c') }));
  fold();
  A.eq(calls, ['shut c', 'close c'], 'foldBriefCards() with nothing handed spends the registry first');
}

/* ---------- 4. the wiring ---------- */
{
  const rp = A.fnBody(chat, '  function resolvePresence(ws, opts) {');
  A.ok(rp.length > 1000 && rp.length < 12000, 'resolvePresence sliced (' + rp.length + ' chars)');
  const i = s => rp.indexOf(s);
  A.ok(i('const spent = spendBriefCards();') > 0 && i('const spent = spendBriefCards();') < i('if (!isActiveWs(ws))'),
    'the run\'s "my read" is spent (shut) at once, before any early-out');
  A.ok(i('const liveRoom = steady ? steady.room(card) : 0;') > 0 && i('const liveRoom = steady ? steady.room(card) : 0;') < i("card.classList.remove('cp-live');"),
    'the live card\'s room is measured before it resolves');
  A.ok(i('if (steady) steady.keep(card, liveRoom);') > i("card.appendChild(sum);"), 'the resolved footer goes on taking that room once its summary is written');
  A.ok(/const compact = \(\) => \{\s*if \(steady\) steady\.release\(\);[\s\S]*rails\.forEach\(r => fold\.insertBefore\(r, fold\.querySelector\(':scope > \.run-telemetry'\)\)\)[\s\S]*foldBriefCards\(spent\);\s*settleSummaryUnderReply\(card\);\s*\};/.test(rp),
    'the compaction = the held room back, the rail fold, the spent read\'s fold and the footer settling under the reply');
  // ONE FOLD PER RUN (comms-say-once-1210): when the run's numbers landed first, their fold (the one the click opens) takes the calls
  A.ok(/const had = card\.nextElementSibling && card\.nextElementSibling\.classList\.contains\('run-fold'\) \? card\.nextElementSibling : null, fold = had \|\| document\.createElement\('div'\);/.test(rp)
    && /if \(!had\) \{ fold\.className = 'run-fold'; fold\.hidden = true;/.test(rp) && /if \(!card\.querySelector\('\.cp-chev'\)\) \{/.test(rp),
    'one fold per run and one chevron: a footer hydrated before the compaction never gets a second, unopenable fold');
  A.ok(/steadyShrink\(runStretch\(card\)\.concat\(rails, spent\.map\(c => c\.node\)\), compact\);\s*autoscroll\(\);\s*\}$/.test(rp),
    'resolvePresence hands the compaction to the steady view, never applies it under the reader');
  A.ok(!/\n    settleSummaryUnderReply\(card\);|\n    foldBriefCards\(\);/.test(rp), 'no compaction step runs outside it');
  A.ok(/if \(!card\) \{ steadyShrink\(spent\.map\(c => c\.node\), \(\) => foldBriefCards\(spent\)\); return; \}/.test(rp),
    'a run with no live card still folds its read through the steady view');

  const send = A.fnBody(chat, '  async function send(text, opts) {');
  A.ok(send.length > 1000 && send.length < chat.length / 2, 'send sliced');
  const st = send.indexOf('    stick = true;   // sending a message'), settle = send.indexOf("if (typeof settleForTurn === 'function') settleForTurn(ws);");
  A.ok(st > 0 && settle > st && settle < send.indexOf('addUser(text, attsIn, uts)'),
    'send settles the last run (flush + its rating) right after re-following the bottom, before the new turn\'s row lands');
  const sft = A.fnBody(chat, '  function settleForTurn(ws) {');
  A.ok(/if \(steady\) steady\.flush\(\);\s*vanishNow\+\+;\s*try \{ if \(ws\) retirePriorRatings\(ws\.id\); \} finally \{ vanishNow--; \}/.test(sft),
    'settleForTurn flushes, then retires the rating row instantly (vanishNow), always releasing the flag');
  const sa = A.fnBody(chat, '  function streamingAgent(whoName, whoAgentId, runRoot) {');
  A.ok(/done\(result\) \{\s+if \(result && seg && typeof RepeatWork !== 'undefined'\) RepeatWork\.chatButton\([^\n]+;\s+if \(typeof steady !== 'undefined' && steady && seg\) steady\.closing\(seg\.d, closeSeg\); else closeSeg\(\);\s+\}/.test(sa),
    'the run\'s last paragraph closes through steady.closing (its caret\'s line is held), guarded for the sandboxes that lift streamingAgent');
  A.ok(/function autoscroll\(\) \{(\s*\/\/[^\n]*)*\s*if \(steady\) steady\.absorbSoon\(refollow\);/.test(chat), 'every follow books held room for the row that landed under it (absorbed at the next frame, a follower re-pinned right behind it)');
  const resized = A.fnBody(chat, '  function followLiveResize() {');
  const runResize = ctx => require('node:vm').runInNewContext(resized + '\nfollowLiveResize()', ctx);
  for (const [change, follow] of [[{},true],[{stick:false},false],[{userScrollHeld:true},false],[{userScrollAt:Date.now()},false],[{runPendingOf:()=>true},false],[{historyPinPending:3},false],[{greeting:true},false]]) {
    const log = { scrollTop:12, scrollHeight:830, clientHeight:380, querySelector:()=>change.greeting ? {} : null };
    runResize({log, stick:true, userScrollHeld:false, userScrollAt:0, historyPinPending:0, activeWs:{}, runPendingOf:()=>null, ...change});
    A.eq(log.scrollTop,follow ? 830 : 12,'a resize keeps a follower on the newest line, working or idle, and leaves readers, approvals, loading history and a greeting alone');
  }
  const rf = A.fnBody(chat, '  function refollow() {');
  A.ok(/^\s*function refollow\(\) \{\s*if \(!\(stick && log\)\) return;\s*log\.scrollTop = log\.scrollHeight;/.test(rf), 'that re-pin moves only a follower: a reader scrolled up stays where they are');
  A.ok(/const until = Date\.now\(\) \+ 400;/.test(rf) && /if \(!stick \|\| !log \|\| userScrollHeld \|\| Date\.now\(\) - userScrollAt < 1200 \|\| Date\.now\(\) > until\) return;/.test(rf),
    'while the new row eases in it keeps a follower on the newest line, for 400 ms at most, and stops at the reader\'s own hand');
  A.ok(!/steady\.absorb\(\)/.test(chat), 'nothing in chat.js absorbs synchronously: a row is measured only once its caller has dressed it');
  const van = A.fnBody(chat, '  function vanish(node, onGone) {');
  A.ok(van.indexOf('if (vanishNow)') > 0 && van.indexOf('if (vanishNow)') < van.indexOf('if (node.__vanishing) return;'),
    'vanish removes a card in this task while a turn is starting (no collapse animated over the next frames)');

  const load = A.fnBody(chat, '  function load(ws) {');
  A.ok(load.length > 200 && load.length < 20000, 'load sliced');
  const drop = load.indexOf("if (typeof steady !== 'undefined' && steady) steady.drop();");
  A.ok(drop > 0 && drop < load.indexOf("if (log) log.innerHTML = '';") && drop < load.indexOf('loadGroupConversation(activeWs)'),
    'load forgets what waited before the transcript is drawn again (history draws every finished run compact)');

  const init = A.fnBody(chat, '  function init(opts) {');
  A.ok(init.length > 500 && init.length < chat.length / 2, 'init sliced');
  const lg = init.indexOf("log = el('chat-log');"), mk = init.indexOf('SteadyView.create(log)');
  A.ok(lg > 0 && mk > lg && init.indexOf('if (steady) steady.flush();') < mk, 'init flushes the last session\'s resolver, then makes one for this log');
  A.ok(init.indexOf("log.addEventListener('scroll', steadyOnScroll, { passive: true });") > 0, 'the reader\'s scrolling is checked through ONE named listener (re-init never stacks it)');
  A.ok(/function steadyOnScroll\(\) \{ if \(steady\) steady\.check\(\); \}/.test(chat), 'steadyOnScroll only asks the resolver');

  const brief = A.fnBody(chat, '  function briefReadCard(ws, p) {');
  A.ok(/briefCards\.push\(\{ node: r\.d, shut: shut, close: closeCard \}\);/.test(brief), 'a "my read" registers its row, its shut and its fold');
  A.ok(/const shut = \(\) => \{\s*retire\(\);\s*if \(input\.isConnected\) \{ input\.disabled = true;/.test(brief), 'shut retires the chips and closes the steer box in place');
  A.ok(/let steady = null;/.test(chat) && /let vanishNow = 0;/.test(chat), 'chat.js holds one resolver and one turn-start flag');

  for (const page of ['frontend/index.html']) {
    const html = read(page);
    const sv = html.indexOf('<script src="app/steadyview.js"></script>'), cj = html.indexOf('<script src="app/chat.js"></script>');
    A.ok(sv > 0 && cj > sv, page + ' loads steadyview.js before chat.js');
  }
}

A.report('steady-view.test');
