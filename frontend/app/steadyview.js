/* STARNET — steadyview.js : ONE resolver for a transcript that SHRINKS on its own under the reader.

   THE BUG (Andrew 2026-11-28: "the chat area with the agent does not stay in the spot that I put it and it snaps back
   scrolling slightly above where I want every time"; the same report came in 11-15). At the end of EVERY run COMMS
   compacts itself: the live card becomes a one-line footer, the run's tool rails fold under it, the reply rows they
   split merge their headers, the "my read" card folds, the typing caret's line closes. Each one makes the transcript
   SHORTER. Under a reader at the bottom the browser has to clamp the scroll offset, so everything above the change slid
   DOWN — measured 64-102 px at Andrew's settings (1440x900, TEXT SIZE 90) on every run, and ~21 px more at every send as
   the previous run's rating row went. Follow-the-bottom code cannot undo a shrink: there is nothing under the last line
   to scroll to.

   THE LAW: a change the reader did not make never moves what they can see. A shrink lands at once only where it cannot
   be seen — wholly ABOVE the view (the first row on screen is held still) or wholly BELOW it (nothing on screen moves,
   and a shrink no taller than the region cannot pull the view, because the region itself is transcript under the view).
   Anything else WAITS, exactly as it is on screen, until:
     · the reader's own scrolling takes it out of view (check, on scroll) — it lands unseen;
     · the next turn starts (flush): the Commander just sent, the view follows their new message, and the change lands in
       the same task as that growth, before anything paints;
     · the conversation is drawn again (drop): history renders every finished run compact already.

   HELD ROOM. Two changes cannot wait, because what they would keep showing is untrue once the run is over: the live card
   becomes its footer, and the typing caret goes. Each gives back about a line (~20 px). That room is held as bottom margin
   (keep: the footer goes on taking the live card's room; closing: the caret's line, held on the transcript's last row)
   so nothing above it moves. It is given up to whatever
   lands under it (absorbSoon, on every follow, absorbs at the next frame: a post-run row such as the rating ask takes the
   room instead of pushing below it) and all of it when the run compacts (release). So at most ~two lines of room wait at the foot of COMMS, and only
   until the next turn, the reader's own scroll, or the next row — never a growing blank strip. (The 11-15 "tail floor" held
   EVERY shrink as a blank strip under the last line; it opened up to 276 px of empty COMMS and was reverted 11-22.)

   Pure core (node test: test/steady-view.test.js): where(region, view), heldTop(...). DOM glue: create(log, opts). */
'use strict';
const SteadyView = (() => {
  const EDGE = 12;   // px of margin around a region: a row's own margins sit just outside its box, so a region that only
                     // grazes the view edge still counts as seen

  /** Pure: where a content region { top, bottom } (the log's content px, scrollTop-relative origin = the content top) sits
      against the view { top: scrollTop, height: clientHeight }: 'above' | 'below' | 'seen'; 'gone' for no box at all. */
  function where(region, view) {
    if (!region || !(Number(region.bottom) > Number(region.top))) return 'gone';
    const vt = Number(view && view.top) || 0, vb = vt + (Number(view && view.height) || 0);
    if (Number(region.bottom) + EDGE <= vt) return 'above';
    if (Number(region.top) - EDGE >= vb) return 'below';
    return 'seen';
  }

  /** Pure: the scrollTop that puts an anchor back where it was on screen. before/after = the anchor's screen top (VISUAL px:
      a rect), scale = visual px per layout px (TEXT SIZE is a body zoom: the log's scrollTop is layout px). */
  function heldTop(scrollTop, before, after, scale) {
    const k = Number(scale) > 0 ? Number(scale) : 1;
    return Number(scrollTop) + (Number(after) - Number(before)) / k;
  }

  /** opts.style: the computed-style reader (getComputedStyle; tests hand in their own). opts.frame: books a callback for the
      next animation frame (requestAnimationFrame; tests hand in their own). */
  function create(log, opts) {
    opts = opts || {};
    const style = typeof opts.style === 'function' ? opts.style : (n => getComputedStyle(n));
    const queue = [];
    let landed = 0, waited = 0;
    const scale = () => { const h = log.offsetHeight; return h ? (log.getBoundingClientRect().height / h) || 1 : 1; };
    const view = () => ({ top: log.scrollTop, height: log.clientHeight });
    function live(n) { return !!(n && n.isConnected && log.contains(n) && n.getClientRects && n.getClientRects().length); }
    // the union box of the nodes a change touches, in the log's content px
    function regionOf(nodes) {
      const k = scale(), lt = log.getBoundingClientRect().top;
      let top = Infinity, bottom = -Infinity;
      for (const n of nodes) {
        if (!live(n)) continue;
        const r = n.getBoundingClientRect();
        top = Math.min(top, log.scrollTop + (r.top - lt) / k);
        bottom = Math.max(bottom, log.scrollTop + (r.bottom - lt) / k);
      }
      return top < bottom ? { top, bottom } : null;
    }
    // the first row on screen: what the reader is looking at from the top of the view down
    function anchorRow() {
      const lt = log.getBoundingClientRect().top;
      for (const n of log.children) {
        if (!n.getClientRects().length) continue;
        if (n.getBoundingClientRect().bottom > lt + 1) return n;
      }
      return null;
    }
    // apply a change and hold the first row on screen where it was (a no-op wherever the browser's own scroll anchoring
    // or the bottom clamp already did it; WebKit has no scroll anchoring at all)
    function land(apply) {
      const a = anchorRow(), before = a ? a.getBoundingClientRect().top : 0;
      try { apply(); } catch (_) { /* a change that fails must never wedge the queue */ }
      landed++;
      if (a && a.isConnected) {
        const after = a.getBoundingClientRect().top;
        if (Math.abs(after - before) > 0.5) log.scrollTop = heldTop(log.scrollTop, before, after, scale());
      }
    }
    /** a change that will shrink `nodes`: lands now when it cannot be seen, else waits. Returns 'now' | 'wait'. */
    function shrink(nodes, apply) {
      const list = (Array.isArray(nodes) ? nodes : [nodes]).filter(Boolean);
      // COMMS has no layout (behind another view, a 0-tall pane): there is no view for it to move
      if (!log.clientHeight) { try { apply(); } catch (_) {} landed++; return 'now'; }
      if (where(regionOf(list), view()) !== 'seen') { land(apply); return 'now'; }
      queue.push({ nodes: list, apply });
      waited++;
      return 'wait';
    }
    /** the reader moved: land whatever their scrolling has taken out of view. Returns how many landed. */
    function check() {
      if (!queue.length || !log.clientHeight) return 0;
      let n = 0;
      for (let i = 0; i < queue.length;) {
        const item = queue[i];
        if (where(regionOf(item.nodes), view()) === 'seen') { i++; continue; }
        queue.splice(i, 1);
        land(item.apply);
        n++;
      }
      return n;
    }

    /* ---- HELD ROOM (see the header) ----
       THE CLAMP RULE: any layout read (offsetHeight, a rect, scrollTop…) while the transcript is SHORTER than it was clamps the
       view right there, and no hold written afterwards can undo it. So a change that gives room back is measured with a
       provisional hold already in place (more than it can give back), then the hold is trimmed to the exact px — and only
       style reads (fixed px margins resolve without layout) happen between a shrink and its hold. */
    const holds = [];   // { node, px, base: its own inline margin-bottom, under: the room under it when last measured }
    function marginOf(n) { const v = parseFloat(style(n).marginBottom); return Number.isFinite(v) ? v : 0; }
    const drawn = n => !!(n && n.getClientRects && n.getClientRects().length);
    function lastRow() { for (let n = log.lastElementChild; n; n = n.previousElementSibling) if (drawn(n)) return n; return null; }
    function prevRow(n) { for (let p = n.previousElementSibling; p; p = p.previousElementSibling) if (drawn(p)) return p; return null; }
    const ours = n => !!(n && n.isConnected && log.contains(n));   // no layout read: safe right after a shrink
    function holdOf(node) {
      let h = holds.find(x => x.node === node);
      if (!h) { h = { node, px: 0, base: node.style.marginBottom || '', under: 0 }; holds.push(h); }
      return h;
    }
    // the inline margin = the row's CSS margin now + what it holds (style reads only: never a layout read)
    function paint(h) {
      h.node.style.marginBottom = h.base;
      if (h.px > 0.5) h.node.style.marginBottom = (marginOf(h.node) + h.px) + 'px';
    }
    function prune() { for (let i = holds.length - 1; i >= 0; i--) if (!(holds[i].px > 0.5) || !holds[i].node.isConnected) holds.splice(i, 1); }
    // LAYOUT reads (see the clamp rule), in fractional layout px: offsetHeight rounds, and at TEXT SIZE 90 a rounded px is a
    // visible 1 px slide. A row's room = its box + both margins (#chat-log is a flex column: margins never collapse).
    function boxOf(n) { const r = n.getBoundingClientRect(), k = scale(); return { top: r.top / k, bottom: r.bottom / k }; }
    /** a row's whole room, held room included */
    function room(n) {
      if (!drawn(n)) return 0;
      const b = boxOf(n);
      return (b.bottom - b.top) + (parseFloat(style(n).marginTop) || 0) + marginOf(n);
    }
    // …without what it holds
    function ownRoom(n) { const h = holds.find(x => x.node === n); return room(n) - (h ? h.px : 0); }
    // the transcript's room under a row, read from the rows themselves (scrollHeight never reads below the view)
    function under(n) {
      const last = lastRow();
      if (!last || !n || !n.isConnected || !drawn(n)) return 0;
      return Math.max(0, (boxOf(last).bottom + marginOf(last)) - (boxOf(n).bottom + marginOf(n)));
    }
    function remeasure() { for (const h of holds) h.under = under(h.node); }
    /** hold `px` more room on `node`, as bottom margin. Returns the px held. */
    function hold(node, px) {
      px = Number(px) || 0;
      if (!(px > 0.5) || !ours(node)) return 0;
      const h = holdOf(node);
      h.px += px;
      paint(h);
      remeasure();
      return px;
    }
    /** a row closes in a way that cannot wait (the typing caret's line goes, an empty stub row goes): `close` runs now, and
        the room it gave back is held on the row that ends the transcript. Returns the px held. */
    function closing(node, close) {
      const tail = lastRow();   // layout reads BEFORE anything shrinks
      const spare = !ours(node) || !tail ? null : (tail !== node ? tail : prevRow(node));   // a row that outlives the close
      if (!spare) { close(); return 0; }
      const before = ownRoom(node);
      const hs = holdOf(spare);
      hs.px += before; paint(hs);   // provisional: the transcript can only grow while the row closes
      try { close(); } catch (_) { /* a close that throws still gets its room settled below */ }
      const stays = ours(node);
      const lost = Math.max(0, before - (stays ? ownRoom(node) : 0));   // a layout read, safe: the provisional is in place
      hs.px -= before;
      const end = stays && tail === node ? holdOf(node) : hs;   // the closing row itself, when it still ends the transcript
      end.px += lost;
      paint(hs); if (end !== hs) paint(end);
      prune(); remeasure();
      return lost;
    }
    /** `node` goes on taking `room` px in all (its box + both margins, room held on it included) after it changed shape:
        it holds whatever its own room now falls short by. Call it straight after the change, before any layout read.
        Returns the px it holds. */
    function keep(node, room) {
      room = Number(room) || 0;
      if (!ours(node) || !(room > 0)) return 0;
      const h = holdOf(node);
      h.px += room; paint(h);   // provisional (with its CSS margin as it is NOW): the read below cannot clamp
      const own = ownRoom(node);
      h.px = Math.max(0, room - own);
      paint(h);
      prune(); remeasure();
      return h.px;
    }
    /** rows landed under held room (the caller follows the bottom right after): they take that room, lowest hold first,
        so the transcript's height — and every row above them — stays put. Returns the px given up. */
    function absorb() {
      if (!holds.length) return 0;
      prune();
      let gave = 0;
      // (each give is at most what grew under it, so the transcript never reads shorter than before: the reads stay safe)
      for (const h of holds.slice().sort((a, b) => boxOf(b.node).top - boxOf(a.node).top)) {
        const grew = under(h.node) - h.under;
        if (grew > 0.5 && h.px > 0.5) { const give = Math.min(h.px, grew); h.px -= give; gave += give; paint(h); }
        h.under = under(h.node);
      }
      prune(); remeasure();
      return gave;
    }
    /* ABSORB AT THE FRAME. A follow runs the moment a row is appended, but that row is not finished yet: row() appends a
       PLAIN agent row and follows, and only then does its caller dress it. workRateBeat adds tool/turnin/rate-inline,
       fills it, and its margins start a .26 s transition. Measured at the append, the rating ask was a full plain row,
       with its stamp line shown whenever it landed in a new minute. absorb gave that whole height away, the dressed row
       came out shorter, and the bottom reader slid (probe 11-28: 12-15 px). So a follow only BOOKS the absorb. It runs
       once, at the next animation frame: after the task that appended and dressed the row, and before that frame paints.
       Until then the held room stays, so no read in between can find the transcript shorter (the clamp rule).
       `after` runs right behind that absorb, in the same frame (the caller re-pins a follower there): the room given away sits
       ABOVE the new row, and on a short COMMS (a phone: ~140 px) the browser's scroll anchoring can pick a row at the bottom as
       its anchor and move the view up for it — 14-15 px for one frame (probe 11-28, 390x664) — and a view left a pixel off the
       bottom also stops the browser following the new row's own margin transition (it ended 3-10 px short). */
    const frame = typeof opts.frame === 'function' ? opts.frame
      : (typeof requestAnimationFrame === 'function' ? (fn => requestAnimationFrame(fn)) : null);
    let booked = null;
    /** Returns 'none' (nothing held: `after` does not run), 'booked' (it runs at the next frame, `after` right behind it; a
        second follow in the same task adds its `after` to that booking), or 'now' (no frames here: both ran at once). */
    function absorbSoon(after) {
      if (!holds.length) return 'none';
      const then = typeof after === 'function' ? after : null;
      if (booked) { if (then) booked.after.push(then); return 'booked'; }
      if (!frame) { absorb(); if (then) then(); return 'now'; }
      const token = booked = { after: then ? [then] : [] };
      frame(() => {
        if (booked !== token) return;   // released or dropped since: that room is gone, and so is the follow it owed
        booked = null; absorb();
        for (const fn of token.after) { try { fn(); } catch (_) { /* one caller's follow never stops another's */ } }
      });
      return 'booked';
    }
    /** the run compacted: every held room goes with it. Returns how many rows gave theirs back. */
    function release() {
      booked = null;
      const all = holds.splice(0);
      for (const h of all) if (h.node && h.node.style) h.node.style.marginBottom = h.base;
      return all.length;
    }
    function heldPx() { return holds.reduce((s, h) => s + h.px, 0); }

    /** the next turn starts: land everything now, in order (the caller follows the new turn's rows right after, in the
        same task), and give back every held room. Returns how many changes landed. */
    function flush() {
      const items = queue.splice(0);
      for (const item of items) { try { item.apply(); } catch (_) {} landed++; }
      release();
      return items.length;
    }
    /** the transcript is drawn again: forget what waited and what was held (its rows are gone; history draws them compact). */
    function drop() { const n = queue.length; queue.length = 0; holds.length = 0; booked = null; return n; }
    function readout() { return { waiting: queue.length, landed, waited, held: Math.round(heldPx() * 10) / 10, booked: !!booked }; }
    return { shrink, check, flush, drop, hold, closing, keep, absorb, absorbSoon, release, room, readout, pending: () => queue.length };
  }

  return { where, heldTop, create, EDGE };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = SteadyView;
