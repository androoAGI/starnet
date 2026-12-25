/* STARNET — leftrail.js : the CREW rail's own layout. Four things, in this order:
   (1) the ROSTER WINDOW — how many crew rows the rail shows whole before it scrolls;
   (2) the ROSTER SEAM — the horizontal handle between the WORKING/IDLE strip and SESSIONS, which
       lets the Commander choose that row count by dragging (up = a shorter roster, a taller
       SESSIONS; down = the reverse);
   (3) hide/show — ◂ in the rail header hides the whole left column (the stage absorbs the space
       via the body.crew-rail-off grid overrides in app.css); a slim ▸ CREW drawer tab on the
       stage's left edge brings it back;
   (4) WIDTH — the seam on the stage's left edge writes --crew-w, the same way chatresize.js
       writes --chat-w.
   All of them persist per machine; both seams also reset on double-click. (1) re-measures on any
   of the others moving — its ResizeObserver watches #left, which a width drag resizes too. */
'use strict';

(() => {
  const KEY = 'starnet.crewrail';

  /* ================= ROSTER WINDOW (2026-08-07) =================
     The roster used to be capped at a flat max-height:40% of the column, and a percentage is never
     a whole number of rows — so the cap landed MID-ROW and sliced the last agent in half. Measured
     on a 6-agent station that is 10px of a row at 1440x900, 18px at 780, 25px at 660: enough to
     read as BROKEN rather than as scrollable, which is exactly how it was reported.

     So the window is measured instead, and it always ends flush under a row:
       · it wants ROWS_MIN agents visible whole — the floor the rail promises;
       · past that it keeps the old 40% space split (RAIL SPACE SPLIT, 2026-07-27: the roster is
         content-sized and #ws-wrap takes the column's slack), so a tall rail still shows MORE
         than the floor rather than parking dead black under a short roster;
       · and it never takes so much that SESSIONS drops below WS_FLOOR.
     Whatever that budget works out to, the cap is then rounded DOWN to a whole row.

     …unless the Commander has dragged the ROSTER SEAM (below), in which case their row count
     replaces the automatic budget outright — the WS_FLOOR clamp and the whole-row rounding still
     apply, because those are what keep the result honest rather than what keeps it automatic.

     Rows are not a fixed height — a WORKING row grows the in-flight bar, a duplicate name grows an
     id chip — so the cap is summed from real row geometry every time, never from a constant. */
  const ROWS_MIN = 4;     // agents the rail shows whole even when the column is tight
  const SHARE = 0.4;      // …and past that, the roster's historic share of the column
  const WS_FLOOR = 132;   // px SESSIONS keeps below no matter how deep the crew: head + search + ~2 rows

  /* THE decision, kept separate from the measuring so it is testable without a layout engine.
     `cuts` is the max-height that would end the window flush under each row in turn (so it is
     already monotonically increasing and already carries the list's own padding). Returns the
     largest of those that the budget allows — never a value BETWEEN two cuts, which is the whole
     point — and never fewer than one row, however tight the column gets.
     `o.rows` is the Commander's dragged row count: it names the budget instead of the automatic
     ROWS_MIN/SHARE pair, and everything after it (the SESSIONS floor, the whole-row rounding, the
     one-row floor) still applies unchanged. ZERO is one of its legal values — the roster dragged
     shut, SESSIONS owning the column — and is NOT the same as null, which means "measure it". */
  function crewCap(cuts, o) {
    o = o || {};
    const n = cuts.length;
    if (!n) return 0;
    const rows = o.rows == null ? null : Math.max(0, Math.round(o.rows));
    if (rows === 0) return 0;
    const rowsMin = o.rowsMin > 0 ? o.rowsMin : ROWS_MIN;
    const share = o.share >= 0 ? o.share : SHARE;
    const spare = isFinite(o.spare) ? o.spare : Infinity;
    const want = rows
      ? cuts[Math.min(rows, n) - 1]
      : Math.max(cuts[Math.min(rowsMin, n) - 1], (o.railH || 0) * share);
    const budget = Math.min(want, spare);
    let i = n - 1;
    while (i > 0 && cuts[i] > budget) i--;
    return Math.ceil(cuts[i]);
  }

  /* The seam's other half: which row count a dragged height lands on. Snaps to the NEAREST cut
     (rows stay whole — that is the roster window's whole law — so the drag moves in notches), and
     the notch BELOW the first row is 0: the roster closes and SESSIONS takes the whole rail.
     That is not the panel lying about the crew — the header and the WORKING/IDLE totals stay, so
     the rail still reports the roster it is no longer listing, and the seam is the way back. */
  function rowsAtHeight(cuts, h) {
    const n = cuts.length;
    if (!n) return 0;
    let best = 0, bestD = Math.abs(h);
    for (let i = 0; i < n; i++) {
      const d = Math.abs(cuts[i] - h);
      if (d < bestD) { bestD = d; best = i + 1; }
    }
    return best;
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { crewCap, rowsAtHeight, ROWS_MIN, SHARE, WS_FLOOR };
  if (typeof document === 'undefined') return;   // headless require(): the decision only, no rail to wire

  const ul = document.getElementById('crew');
  const left = document.getElementById('left');
  const vseam = document.getElementById('crew-vresizer');
  const crewSearch = document.getElementById('ws-search');
  // NEEDS YOU (needsyou.js) rides between the roster and SESSIONS — it replaced the old #ws-attention button
  const needs = document.getElementById('ws-needs');

  // The dragged row count, or null for "measure it for me". Stored as a ROW COUNT and not as a
  // height on purpose: rows change height (a WORKING row opens its in-flight bar) and the roster
  // changes depth, so "show me 3 whole agents" survives both, where a stored px never would.
  const RKEY = 'starnet.crewrail.rows';
  let wantRows = null;                                     // null = measure it; 0 = dragged shut
  try { const s = parseInt(localStorage.getItem(RKEY), 10); if (s >= 0) wantRows = s; } catch (_) {}

  // the max-height that ends the list flush under each row in turn (border-box sizing, so the
  // list's own padding counts) — summed from REAL geometry every time, never from a row constant
  function rowCuts() {
    const rows = ul.querySelectorAll('.crew-row:not([hidden])');
    if (!rows.length) return [];
    const cs = getComputedStyle(ul);
    const padBottom = parseFloat(cs.paddingBottom) || 0;
    // offsetTop is measured from the offsetParent, which is #crew itself only if #crew is
    // positioned (then row tops exclude its border) and the shared ancestor otherwise.
    const base = rows[0].offsetParent === ul ? -(parseFloat(cs.borderTopWidth) || 0) : ul.offsetTop;
    // The CREW cards (crew-glass) carry a 4px margin, which the old "bottom + list padding" cut
    // ignored: the last notch left the list 4px taller than its window (a permanent scrollbar
    // sliver, the ▾ under the card) and every other notch let the NEXT card peek in. So a mid-list
    // cut ends exactly where the next row's box begins, and only the last one adds the trailing
    // margin + list padding — which is then the list's whole scrollHeight, so nothing scrolls.
    // The LAST cut is the list's whole scrollHeight, so it is read from the row's true (fractional) bottom and rounded UP:
    // offsetTop/offsetHeight round to whole pixels, and a card ending in .4 (TEXT SIZE zoom; a working card whose run clock
    // took the line under its name) left the list 1px taller than its window — a scrollbar that narrowed every card.
    const ulTop = ul.getBoundingClientRect().top, z = zoomOf();
    return [].map.call(rows, (r, i) => {
      const next = rows[i + 1];
      if (next) return next.offsetTop - base;
      const bottom = Math.max((r.offsetTop - base) + r.offsetHeight, Math.ceil((r.getBoundingClientRect().bottom - ulTop) / z + (ul.scrollTop || 0) - 0.01));
      return bottom + (parseFloat(getComputedStyle(r).marginBottom) || 0) + padBottom;
    });
  }

  // Everything riding between the roster's bottom edge and the seam, MEASURED from the seam itself.
  // It used to be "#crew-sum's height", which assumed the WORKING/IDLE strip sat under the list —
  // the CREW cards seat it in the header (crewcards.js seatSummary), so that guess turned into a
  // -99px error and the drag landed rows away from the cursor.
  function belowList() {
    if (!vseam || vseam.hidden) return 0;
    return Math.max(0, vseam.getBoundingClientRect().top - ul.getBoundingClientRect().bottom);
  }

  // TEXT SIZE is a body zoom: rects are VISUAL px while #crew's own px (the cap, clientHeight) are
  // zoomed ones. Convert exactly once, where the rects are read (uiZoom law).
  const zoomOf = () => ((typeof U !== 'undefined' && U.elZoom) ? (U.elZoom(ul) || 1) : 1);

  function fitCrew() {
    if (!ul || !left || left.offsetParent === null) return;   // rail hidden — nothing to measure
    const cuts = rowCuts();
    // Only an EMPTY roster has nothing to move — even one agent has two notches now (show it, or
    // close the roster and give SESSIONS the column). A handle that moves nothing would be a lie.
    if (vseam) vseam.hidden = !cuts.length;
    if (!cuts.length) { ul.style.removeProperty('--crew-cap'); return; }   // empty state sizes itself

    // What the column can actually spare.
    const z = zoomOf();
    // NEEDS YOU is not flex-shrunk, so it comes off the column whole, its margins with it (review app-shell-ui-04)
    let needsH = 0;
    if (needs && !needs.hidden) {
      const ns = getComputedStyle(needs);
      needsH = needs.getBoundingClientRect().height + (parseFloat(ns.marginTop) || 0) + (parseFloat(ns.marginBottom) || 0);
    }
    const spare = (left.getBoundingClientRect().bottom - ul.getBoundingClientRect().top - belowList() - needsH) / z - WS_FLOOR;

    // Search temporarily opens a deliberately shut roster, then restores the saved split on close.
    const searching = crewSearch && crewSearch.value.trim();
    const cap = crewCap(cuts, { railH: left.clientHeight, spare: spare, rows: searching && wantRows === 0 ? null : wantRows });
    // A SHUT roster must measure zero, and `max-height: 0` alone does not get there: #crew's
    // 1px/3px padding (panelchrome §4) is outside the capped box, so the closed list still painted
    // a 4px phosphor sliver under the header. The class is what takes the padding with it.
    ul.classList.toggle('shut', cap === 0);
    const next = cap + 'px';
    if (ul.style.getPropertyValue('--crew-cap') !== next) ul.style.setProperty('--crew-cap', next);
  }

  let pending = 0;
  function schedule() {
    if (pending) return;
    pending = requestAnimationFrame(() => { pending = 0; try { fitCrew(); } catch (_) {} });
  }

  if (ul && left) {
    // ROW COUNT — crewRender replaces the list wholesale. Deliberately NOT subtree: crewTick
    // rewrites every status line's textContent once a second, and a subtree childList observer
    // turns that into ~8 forced layouts a second for nothing.
    // ROW HEIGHT, the way no class announces: a working card's run clock takes the line under the name when the two do
    // not fit side by side (crew-glass.css), and a clock can outgrow its line mid-run (9:59 → 10:00). Each row is watched
    // for its own size (a ResizeObserver fires on a real size change only, never on the 1s status rewrite).
    const rowSize = typeof ResizeObserver === 'function' ? new ResizeObserver(schedule) : null;
    const watchRows = () => { if (!rowSize) return; rowSize.disconnect(); ul.querySelectorAll('.crew-row').forEach(r => rowSize.observe(r)); };
    new MutationObserver(() => { watchRows(); schedule(); }).observe(ul, { childList: true });
    watchRows();
    if (crewSearch) crewSearch.addEventListener('input', schedule);
    // NEEDS YOU appearing, gaining or losing an ask, or expanding "N more" — a ResizeObserver, not a hidden-attribute
    // watch: needsyou.js re-sets `hidden` on every 1s tick while the list is empty, and that would re-fit every second
    if (needs && typeof ResizeObserver === 'function') new ResizeObserver(schedule).observe(needs);
    // ROW HEIGHT — crewTick toggles .working, which opens the in-flight bar inside the row.
    new MutationObserver(schedule).observe(ul, { subtree: true, attributeFilter: ['class', 'hidden'] });
    // …and that bar is TRANSITIONED (motion.css §17, --t-med 220ms), so the class toggle above
    // fires while the row is still the OLD height and ANY single re-measure after it samples the
    // animation mid-flight — measured: 13px of the next agent showing until something else
    // happened to re-measure. So FOLLOW the animation instead of sampling it: while a row height
    // is in flight the whole list is still moving, so re-measure every frame until it settles, and
    // once more on transitionend for the exact landing. Frames are only spent while a run starts
    // or ends, and following is what keeps the window flush at every step of the collapse.
    let followUntil = 0, following = false;
    function follow() {
      fitCrew();
      if (performance.now() < followUntil) requestAnimationFrame(follow);
      else following = false;
    }
    ul.addEventListener('transitionrun', (e) => {
      if (e.propertyName !== 'height') return;
      followUntil = performance.now() + 400;   // covers --t-med plus a re-toggle queued behind it
      if (!following) { following = true; requestAnimationFrame(follow); }
    });
    ul.addEventListener('transitionend', (e) => {
      if (e.propertyName === 'height' || e.propertyName === 'margin-top') schedule();
    });
    // window resize, rail show/hide, and TEXT SIZE (a body zoom re-lays the column out)
    if (typeof ResizeObserver === 'function') new ResizeObserver(schedule).observe(left);
    window.addEventListener('resize', schedule);
    schedule();
  }

  /* ================= ROSTER SEAM (2026-08-10) =================
     Andrew: "users should have the option to raise the sessions way higher if they want more space
     to see their sessions." The roster window above is a good default and NOT a decision — a
     Commander running four agents and forty sessions wants the split the other way round, and
     until now the only lever was hiding the rail entirely.

     So the split gets a handle, in the same vocabulary as the two column seams (pointer capture,
     rAF-coalesced writes, per-machine persistence, double-click resets to the measured default) —
     with one thing they don't have: it SNAPS. The roster window's whole law is that a cap landing
     between two rows reads as broken, so a dragged cap lands on a row cut too. The drag moves in
     notches by design; dragging past the last row simply stops, and one whole row is the floor. */
  if (ul && left && vseam) {
    function applyRows(n) {
      const cuts = rowCuts();
      if (!cuts.length) return;
      wantRows = Math.max(0, Math.min(n, cuts.length));   // 0 = shut, and 0 is not "unset"
      fitCrew();
    }
    // Where the cursor is asking the roster's bottom edge to be. Whatever sits between #crew's
    // bottom edge and the handle rides along and comes off the target — measured, never a constant.
    function rowsAtCursor(clientY) {
      const cuts = rowCuts();
      if (!cuts.length) return 0;
      return rowsAtHeight(cuts, (clientY - ul.getBoundingClientRect().top - belowList()) / zoomOf());
    }

    // pendingRows is null-or-a-count, never 0-as-empty: 0 IS a notch (the roster dragged shut), so
    // a falsy guard here would silently refuse to close it.
    let vDrag = false, pendingRows = null, vRaf = 0;
    function flushRows() {
      vRaf = 0;
      if (pendingRows != null) { applyRows(pendingRows); pendingRows = null; }
    }
    function onVMove(e) {
      if (!vDrag) return;
      pendingRows = rowsAtCursor(e.clientY);
      if (!vRaf) vRaf = requestAnimationFrame(flushRows);
      e.preventDefault();
    }
    function onVUp(e) {
      if (!vDrag) return;
      vDrag = false;
      if (vRaf) { cancelAnimationFrame(vRaf); vRaf = 0; }
      flushRows();                                   // land the notch the rAF hadn't flushed
      document.body.classList.remove('row-resizing');
      try { vseam.releasePointerCapture(e.pointerId); } catch (_) {}
      try { if (wantRows != null) localStorage.setItem(RKEY, String(wantRows)); } catch (_) {}
      try { if (typeof SFX === 'object' && SFX.click) SFX.click(); } catch (_) {}
    }
    vseam.addEventListener('pointerdown', (e) => {
      vDrag = true;
      document.body.classList.add('row-resizing');
      try { vseam.setPointerCapture(e.pointerId); } catch (_) {}
      e.preventDefault();
    });
    vseam.addEventListener('pointermove', onVMove);
    vseam.addEventListener('pointerup', onVUp);
    vseam.addEventListener('pointercancel', onVUp);

    // double-click hands the split back to the measured default
    vseam.addEventListener('dblclick', () => {
      wantRows = null;
      try { localStorage.removeItem(RKEY); } catch (_) {}
      fitCrew();
      try { if (typeof SFX === 'object' && SFX.close) SFX.close(); } catch (_) {}
    });
  }

  /* ================= HIDE / SHOW ================= */
  const hideBtn = document.getElementById('crew-hide');
  const showTab = document.getElementById('crew-show');
  if (!hideBtn || !showTab) return;

  /* PHONE (css/phone.css: upright ≤600px wide, or on its side ≤500 tall, ≤1000 wide, at least 3:2): the rail is a
     DRAWER over the station, not a column. Same two controls — ▸ CREW opens it, ◂ shuts it — and the same body
     class (crew-rail-off = shut), but a phone always starts shut, never saves its choice (the saved key is this
     machine's DESKTOP preference, which a narrowed window must find intact when it widens again), shuts when the
     Commander taps past it, and shuts once a session is opened from it so the conversation they picked is what
     they see. This query is phone.css's two media lists; change them together. */
  const PHONE_MQ = '(max-width: 600px), (max-height: 500px) and (max-width: 1000px) and (min-aspect-ratio: 3/2)';
  const phoneMQ = typeof window.matchMedia === 'function' ? window.matchMedia(PHONE_MQ) : null;
  const onPhone = () => !!(phoneMQ && phoneMQ.matches);
  const savedOff = () => { try { return localStorage.getItem(KEY) === 'off'; } catch (_) { return false; } };

  function apply(off) {
    document.body.classList.toggle('crew-rail-off', off);
    showTab.hidden = !off;
    hideBtn.setAttribute('aria-expanded', String(!off));
    schedule();   // coming back from hidden, the rail must re-measure before it paints
  }
  function set(off) {
    apply(off);
    if (onPhone()) return;
    try { off ? localStorage.setItem(KEY, 'off') : localStorage.removeItem(KEY); } catch (_) {}
  }

  // restore the saved state (default: rail shown); a phone opens on the station with the drawer shut
  if (onPhone() || savedOff()) apply(true);
  if (phoneMQ) {
    const follow = () => apply(onPhone() || savedOff());
    if (typeof phoneMQ.addEventListener === 'function') phoneMQ.addEventListener('change', follow);
    else if (typeof phoneMQ.addListener === 'function') phoneMQ.addListener(follow);
  }
  // the drawer's backdrop: a tap anywhere past the rail shuts it (display:none outside the phone drawer)
  const railEl = document.getElementById('left');
  if (railEl && railEl.parentNode) {
    const scrim = document.createElement('div');
    scrim.id = 'crew-scrim';
    scrim.setAttribute('aria-hidden', 'true');
    scrim.addEventListener('click', () => { if (onPhone()) set(true); });
    railEl.parentNode.insertBefore(scrim, railEl);
    // picking a session shuts the drawer: capture reads the session BEFORE the row's own handler switches it
    railEl.addEventListener('click', (e) => {
      if (!onPhone() || document.body.classList.contains('crew-rail-off')) return;
      const t = e.target && e.target.closest ? e.target : null;
      const picked = !!t && (!!t.closest('#ws-new') || (!!t.closest('.ws-row, #ws-search-results li') && !t.closest('button, input, textarea, select, a, [contenteditable="true"]')));
      const active = () => { try { return typeof Workstreams !== 'undefined' && Workstreams.activeId ? Workstreams.activeId() : null; } catch (_) { return null; } };
      const before = active();
      setTimeout(() => { if (onPhone() && (picked || active() !== before)) set(true); }, 0);
    }, true);
  }

  // pressed from the keyboard (a click without a mouse has detail 0), the key that undoes it has the keyboard next
  hideBtn.addEventListener('click', (e) => {
    set(true); if (e.detail === 0) showTab.focus();
    try { if (typeof SFX === 'object' && SFX.close) SFX.close(); } catch (_) {}
  });
  showTab.addEventListener('click', (e) => {
    set(false); if (e.detail === 0) hideBtn.focus();
    try { if (typeof SFX === 'object' && SFX.click) SFX.click(); } catch (_) {}
  });

  /* ---------- the CREW seam: drag the panel wider and it says more ----------
     (Andrew 12-23: "if its dragged far the user can see more details of the sessions of each agent etc, similar to the overview
     but built right in by just dragging", then of the mock: "We need to do it exactly like this".)
     Up to FREE the seam stops wherever it is let go, as it always did. Past that the panel glides to the nearest STOP:
       mid   every chat of an open agent carries its last reply
       wide  each agent is a row and each chat a card, with the station still in view beside them
       full  the same, over the whole station; COMMS stays open
     The layout itself follows the panel's real width (crewrail.js asks layout()), never the stop: one width, one look.
     Visual px, rAF-coalesced writes and per-machine persistence as in chatresize.js. */
  const WKEY = 'starnet.crewrail.w', SKEY = 'starnet.crewrail.stop', HKEY = 'starnet.crewrail.here';
  const seam = document.getElementById('crew-resizer');
  const game = document.getElementById('screen-game');
  if (!seam || !game) return;

  // visual px, like --crew-w / --chat-w: the grid holds the cabinet at its designed size at every
  // TEXT SIZE (app.css `#screen-game.active` counter-zooms every frame dimension), so a dragged
  // width means the same thing at HUGE as it does at NORMAL.
  // WMIN is the rail's DESIGNED width, not an arbitrary floor: every fixed label in it was laid out against 232.
  const PAD = 11, GAP = 9, WMIN = 232, NORMAL = 400, FREE = 430, STAGE_MIN = 220, CHAT_DEFAULT = 360, CHAT_MIN = 300;
  const MID = 470, MEDIUM = 560, WIDE = 680, CARDS = 690, CARDS_MAX = 840, CARDS_STAGE = 240, SHUT = 130;
  const railBox = document.getElementById('left');
  const zoom = () => (typeof U !== 'undefined' && U.uiZoom ? U.uiZoom() : 1);
  const store = { get: k => { try { return localStorage.getItem(k); } catch (_) { return null; } },
    set: (k, v) => { try { if (v) localStorage.setItem(k, v); else localStorage.removeItem(k); } catch (_) {} } };
  // At 1000px and under the columns are hard-coded (app-features.css) and the phone has a drawer: no seam, no wide layout.
  const deskMQ = typeof window.matchMedia === 'function' ? window.matchMedia('(min-width: 1001px)') : null;
  const desk = () => !deskMQ || deskMQ.matches;

  // What the panel, the station and COMMS share: the window less the cabinet's own frame, which a laptop draws slimmer.
  function shared() {
    const s = getComputedStyle(game), z = zoom(), px = v => parseFloat(v) * z;
    const frame = px(s.paddingLeft) + px(s.paddingRight) + 2 * px(s.columnGap);
    return Math.round(window.innerWidth - (frame > 0 ? frame : PAD * 2 + GAP * 2));
  }
  // The width the Commander gave COMMS, else the design's own. In a window too small to hold it, or beside the cards, COMMS is
  // narrower for now; its own width still counts (chatresize.js knows it).
  const chatWidth = () => (typeof CommsWidth === 'function' && CommsWidth()) || parseInt(store.get('starnet.chatw'), 10) || CHAT_DEFAULT;
  // Everything left of COMMS. A COMMS so wide that no card fits beside it gives way, down to its own minimum (chatresize.js
  // hands the width back when the panel narrows): the drag always reaches the cards.
  function full() {
    const all = shared();
    return Math.max(WMIN, all - chatWidth(), Math.min(CARDS, all - CHAT_MIN));
  }
  // The free range keeps the station in view. It is the whole range the seam used to have.
  const freeMax = () => Math.max(WMIN, Math.min(FREE, shared() - chatWidth() - STAGE_MIN));
  const cards = f => Math.max(CARDS, Math.min(CARDS_MAX, f - CARDS_STAGE));
  function stops() {
    const f = full(), room = shared() - chatWidth(), out = [{ kind: '', w: Math.min(NORMAL, freeMax()) }];
    for (const [kind, w] of [['mid', MEDIUM], ['wide', cards(f)], ['full', f]]) {
      const at = room - w < SHUT ? { kind: 'full', w: f } : { kind, w };   // a sliver of station is no station: cover it
      if (at.w - out[out.length - 1].w > 50) out.push(at);
    }
    return out;
  }
  const nearest = w => stops().reduce((a, b) => Math.abs(b.w - w) < Math.abs(a.w - w) ? b : a);
  const layout = w => !desk() || w < MID ? '' : w < WIDE ? 'mid' : 'wide';

  let stop = store.get(SKEY) || '';           // the stop it rests on, '' in the free range
  const saved = () => parseInt(store.get(WKEY), 10) || 0;   // the free width to come back to, 0 = the designed one
  const width = () => Math.round(railBox.getBoundingClientRect().width) || parseInt(getComputedStyle(game).getPropertyValue('--crew-w'), 10) || WMIN;
  function setW(w) {
    if (w) game.style.setProperty('--crew-w', Math.round(w) + 'px'); else game.style.removeProperty('--crew-w');
    say(w || width());
  }
  function rest(kind, w) {
    stop = kind;
    store.set(SKEY, kind);
    if (!kind) store.set(WKEY, w ? String(Math.round(w)) : '');
    store.set(HKEY, '');
    fitted = frameNow();
  }
  // The width a choice has in THIS window. A smaller window never hides the station by itself: cards that would cover it
  // fold to the last replies, then to the names, and come back with the window. Only "full" means to cover it,
  // and "over" (Session Overview in a window with no room for both) does so until there is room.
  function widthOf(kind) {
    const f = full(), room = shared() - chatWidth();
    if (!desk()) kind = '';
    if ((kind === 'wide' || kind === 'over') && room - cards(f) >= SHUT) return cards(f);
    if ((kind === 'full' || kind === 'over') && f >= MID) return f;
    if (kind && room - MEDIUM >= SHUT) return MEDIUM;
    return saved() ? Math.max(WMIN, Math.min(freeMax(), saved())) : 0;
  }
  // Beside a COMMS dragged to another width the panel stays at the width it had, which is not always the one its stop has
  // there. That width is remembered for exactly this window and this COMMS (HKEY), so a restart brings back what was on screen.
  let fitted = '';
  const shows = () => railBox.getClientRects().length > 0;
  const frameNow = () => desk() + ' ' + shared() + ' ' + chatWidth();
  const kept = now => { const at = store.get(HKEY) || ''; return at.startsWith(now + ' ') ? parseInt(at.slice(now.length), 10) || 0 : 0; };
  const fit = () => {
    if (dragging) return;
    cancelAnimationFrame(anim);
    const now = frameNow();
    fitted = shows() ? now : '';
    setW(kept(now) || widthOf(stop));
  };
  // Choosing a room, EXPAND and a new TEXT SIZE announce a resize too, though the window is the same: the panel stays as it is.
  // Folded away it has no width to judge: it is looked at again when it comes back (the observer below).
  const refit = () => { if (shows() && (fitted !== frameNow() || width() > full())) fit(); };

  /* What the drag shows: a plate on the seam names what the panel will say at this width, and a line stands at every stop
     still ahead, the one it would land on lit. Both hang on the seam, so they move with it and cost no measuring. */
  const plate = document.createElement('span');
  plate.className = 'crew-say';
  plate.setAttribute('aria-hidden', 'true');
  const lines = [0, 1, 2].map(() => { const l = document.createElement('i'); l.className = 'crew-stop'; l.setAttribute('aria-hidden', 'true'); return l; });
  seam.append(plate, ...lines);
  const words = (w, f) => f - w < SHUT && w >= WIDE ? 'Cards, full width' : { '': 'Chat names', mid: 'Last replies', wide: 'Chat cards' }[layout(w)];
  function say(w) {
    const f = full(), text = words(w, f);
    if (seam.getAttribute('aria-valuetext') !== text) seam.setAttribute('aria-valuetext', text);
    seam.setAttribute('aria-valuemin', String(WMIN)); seam.setAttribute('aria-valuemax', String(f)); seam.setAttribute('aria-valuenow', String(Math.round(w)));
    if (!dragging) return;
    if (plate.textContent !== text) plate.textContent = text;
    plate.classList.toggle('crew-say-left', window.innerWidth - w < chatWidth() + 260);
    const all = stops(), next = w > freeMax() ? nearest(w) : all[0], z = zoom();
    lines.forEach((l, i) => {
      const s = all[i + 1];
      l.hidden = !s || s.w < w + 6;
      if (l.hidden) return;
      l.style.left = ((s.w - w) / z + 5) + 'px';
      l.classList.toggle('crew-stop-at', s.w === next.w);
    });
  }

  let dragging = false, moved = false, grab = 0, downX = 0, pendingW = null, moveRaf = 0, anim = 0;
  const still = () => document.hidden || (typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  function glide(to, done) {
    cancelAnimationFrame(anim);
    const end = () => { setW(to || 0); if (done) done(); };
    const from = width(), goal = to || designed();
    if (still() || Math.abs(goal - from) < 2) { end(); return; }
    const t0 = performance.now(), ms = 220;
    const step = t => {
      const p = Math.max(0, Math.min(1, (t - t0) / ms));
      if (p >= 1) { end(); return; }
      setW(from + (goal - from) * (1 - Math.pow(1 - p, 3)));
      anim = requestAnimationFrame(step);
    };
    anim = requestAnimationFrame(step);
  }
  // the width with no choice made (app.css, comms-layout.css): what the last frame of a glide back has to meet
  function designed() {
    const lap = typeof window.matchMedia === 'function' && window.matchMedia('(min-width: 861px) and (max-width: 1440px), (min-width: 861px) and (max-height: 740px)').matches;
    return lap ? Math.max(200, Math.min(WMIN, window.innerWidth * .176)) : WMIN;
  }
  function go(s, done) { rest(s.kind, s.kind ? 0 : s.w); glide(s.w, done); }
  function back() { rest('', saved()); glide(widthOf('')); }
  // Session Overview: the same chats, as cards. The station stays in view where the window has room for both.
  function open(done) {
    if (!desk()) return;   // a phone's drawer has no cards, and its width is not the one to come back to
    const all = stops();
    if (layout(width()) === 'wide') { if (done) done(); return; }
    const s = all.find(s => s.kind === 'wide') || all[all.length - 1];
    go(s.kind === 'full' ? { kind: 'over', w: s.w } : s, done);   // it covers the station because this window has no room for both
  }
  // COMMS was given another width by its own seam. The panel stays, unless its cards would leave a sliver of station (they
  // cover it, as they do when the panel itself is dragged there) or COMMS needs the room back.
  function beside() {
    if (!shows()) return;
    const w = width(), left = shared() - chatWidth() - w;
    if (left < -2 || (layout(w) === 'wide' && left < SHUT && (left > 2 || (stop !== 'full' && stop !== 'over')))) { go(nearest(w)); return; }
    if ((stop === 'full' || stop === 'over') && left >= SHUT) rest(layout(w) || 'wide');   // the station was let back in: a later window keeps it in view
    fitted = frameNow();
    store.set(HKEY, Math.abs(w - (widthOf(stop) || designed())) < 2 ? '' : fitted + ' ' + w);
    say(w);
  }
  const click = (k) => { try { if (typeof SFX === 'object' && SFX[k]) SFX[k](); } catch (_) {} };

  // one width write per frame: each write re-lays the grid and resizes the stage canvas, so batching
  // to rAF keeps the resize cadence in step with paint (world.js observes #stage-wrap).
  function flushMove() {
    moveRaf = 0;
    if (pendingW != null) { setW(Math.max(WMIN, Math.min(full(), pendingW))); pendingW = null; }
  }
  seam.addEventListener('pointerdown', e => {
    if (e.button) return;
    cancelAnimationFrame(anim);
    const w = width();
    dragging = true; moved = false; downX = e.clientX; grab = e.clientX - w; pendingW = null;
    document.body.classList.add('col-resizing');
    seam.classList.add('crew-held');
    try { seam.setPointerCapture(e.pointerId); } catch (_) {}
    say(w);
    e.preventDefault();
    // Whoever was typing goes on typing. With the keyboard nowhere, the arrows go on from here; crew-hand: that focus came
    // from the hand, so the grip rests when it leaves.
    const at = document.activeElement;
    if (!at || at === document.body || at === seam) { seam.classList.add('crew-hand'); seam.focus({ preventScroll: true }); }
  });
  seam.addEventListener('pointermove', e => {
    if (!dragging) return;
    if (Math.abs(e.clientX - downX) > 3) moved = true;
    if (!moved) return;
    pendingW = e.clientX - grab;
    if (!moveRaf) moveRaf = requestAnimationFrame(flushMove);
    e.preventDefault();
  });
  function drop(e) {
    if (!dragging) return;
    if (moveRaf) { cancelAnimationFrame(moveRaf); moveRaf = 0; }
    flushMove();   // land the position the rAF hadn't flushed
    dragging = false;
    document.body.classList.remove('col-resizing');
    seam.classList.remove('crew-held');
    try { seam.releasePointerCapture(e.pointerId); } catch (_) {}
    if (!moved) return;
    const w = width();
    if (w <= freeMax()) rest('', w); else go(nearest(w));
    click('click');
  }
  seam.addEventListener('pointerup', drop);
  seam.addEventListener('pointercancel', drop);

  // double-click: out of the cards and back to the names; from the names, back to the designed width
  seam.addEventListener('dblclick', () => {
    if (!stop) store.set(WKEY, '');
    back();
    click('close');
  });
  seam.tabIndex = 0;
  seam.addEventListener('blur', () => seam.classList.remove('crew-hand'));
  seam.addEventListener('keydown', e => {
    seam.classList.remove('crew-hand');
    if (e.altKey || e.ctrlKey || e.metaKey || (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft')) return;
    e.preventDefault();
    const w = width(), all = stops();
    const s = e.key === 'ArrowRight' ? all.find(x => x.w > w + 4) : all.reverse().find(x => x.w < w - 4) || (w > WMIN + 4 ? { kind: '', w: WMIN } : null);
    if (s) go(s);
  });

  // A smaller or larger window: the width to come back to is the Commander's own choice, never the last fitted one (seen
  // 2026-11-28: a round trip through HUD MODE, which folds the window to a 400px panel, brought a 307px rail back at 232).
  // Heard before chatresize.js (capture), so the panel is out of the way when COMMS takes its own width again.
  window.addEventListener('resize', refit, true);
  // A hidden station screen has no boxes: the restore below cannot measure it, so the first time it is shown it is fitted again.
  if (typeof ResizeObserver === 'function') {
    let shown = false;
    new ResizeObserver(() => {
      const now = shows();
      if (now && !shown) refit();
      shown = now;
    }).observe(railBox);
  }
  if (stop || saved()) fit();
  window.CrewWidth = { open, back, layout, beside, able: desk };

  // SESSIONS / PROJECTS that don't fit (Andrew 10-25 circled the + key sitting on PROJECTS): pipglass.css spaces the tabs
  // by the strip's width, but a width rule only guesses at the words. This reads the real thing — any tab cut at its own
  // edge marks the strip .tabs-tight (the narrowest rail's spacing). Unmarked first, so a strip that has room again
  // gets its spacing back.
  const head = document.querySelector('#left .ws-head');
  if (head) {
    const fitTabs = () => {
      head.classList.remove('tabs-tight');
      const cut = Array.from(head.querySelectorAll('.ws-tab')).some(t => t.offsetWidth && t.scrollWidth > t.clientWidth + 1);
      if (cut) head.classList.add('tabs-tight');
    };
    if (typeof ResizeObserver === 'function') new ResizeObserver(fitTabs).observe(head);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(fitTabs, () => {});
    fitTabs();
  }
})();
