/* STARNET — chatresize.js : draggable COMMS / stage divider.
   The station grid pins COMMS to a fixed width; this lets the Commander grab the seam on the
   panel's left edge and drag it LEFT to widen COMMS (the centre stage gives up the space) or
   RIGHT to shrink it. The width is a CSS var (--chat-w) the grid reads, persisted per machine.
   The stage canvas re-fits on its own — world.js observes #stage-wrap via ResizeObserver. */
'use strict';

(() => {
  const KEY = 'starnet.chatw';
  const handle = document.getElementById('comms-resizer');
  const game = document.getElementById('screen-game');
  if (!handle || !game) return;

  // Focus is temporary: never overwrite either saved divider width or the crew preference.
  const expand = document.getElementById('comms-expand');
  if (expand) expand.addEventListener('click', () => {
    const expanded = game.classList.toggle('comms-expanded');
    expand.textContent = expanded ? 'RESTORE' : 'EXPAND';
    expand.setAttribute('aria-pressed', String(expanded));
    expand.setAttribute('aria-label', expanded ? 'Restore station layout' : 'Expand conversation');
    // Existing canvas, overlays and logo trackers share this layout notification.
    window.dispatchEvent(new Event('resize'));
  });

  // All of these are VISUAL px, and so is --chat-w. The grid holds the cabinet at its designed
  // size regardless of TEXT SIZE (app.css `#screen-game.active` counter-zooms every frame
  // dimension), so the padding/gap/rail the seam has to clear no longer move with the zoom — and a
  // width the Commander dragged means the same thing at every text size instead of silently
  // meaning 45% more at HUGE.
  const LEFT_COL = 232, PAD = 11, GAP = 9, MIN = 300;
  const stageWrap = document.getElementById('stage-wrap');
  // COMMS may swallow the centre stage ENTIRELY (stage width → 0) — Commanders who don't want
  // to see the station while they work drag the seam all the way to the crew rail. The stage's
  // left edge is fixed by the grid, so the ceiling is everything right of it minus one gap;
  // world.js's resize() floors the canvas at 1px, so a zero-width stage is safe.
  // A HIDDEN STATION SCREEN HAS NO BOXES (Andrew 2026-11-27: the right side of the window cut off at first open). The
  // saved width is restored while the page loads, before #screen-game is .active, and a hidden stage reads left 0. The
  // fit then allowed the whole window, so a width dragged in a maximized window opened up to 252px past the edge of a
  // smaller one (the app opens 1280 wide), and nothing fitted it again until the window was resized. Hidden, the fit
  // uses the designed rail; sayShut() fits again against the real stage each time the screen is shown.
  const stageShown = () => !!stageWrap && stageWrap.getClientRects().length > 0;
  // The frame around COMMS as it is drawn: a laptop's is slimmer (comms-layout.css, 6 + 5 for 11 + 9). Fitted against the
  // desk's own numbers there, COMMS stopped 9 px short of the room it had.
  const zoom = () => (typeof U !== 'undefined' && U.uiZoom ? U.uiZoom() : 1);
  function frame() {
    const s = stageShown() ? getComputedStyle(game) : {}, z = zoom();
    return { pad: parseFloat(s.paddingRight) * z || PAD, gap: parseFloat(s.columnGap) * z || GAP };
  }
  function maxWidth() {
    const { pad, gap } = frame();
    const stageLeft = stageShown() ? stageWrap.getBoundingClientRect().left : LEFT_COL + PAD + GAP;
    return Math.max(MIN, Math.round(window.innerWidth - pad - gap - stageLeft));
  }
  const clamp = w => Math.max(MIN, Math.min(maxWidth(), w));
  function apply(w) { game.style.setProperty('--chat-w', clamp(w) + 'px'); }
  // THE WIDTH THE COMMANDER CHOSE (saved, or last dragged) outlives a window too small to hold it: a smaller window
  // holds COMMS under it and a larger one gives it back. Fitting the already-fitted width instead left COMMS narrow
  // for the rest of the session once any smaller window had held it.
  let wanted = null, dragging = false, wasShown = false, moved = false;
  let lent = 0, lentIn = '', tookWide = false;   // what the wide crew panel took from COMMS (below)
  const rail = document.getElementById('left'), panel = document.getElementById('chat-panel');
  // UNDER THE COMMANDER'S HAND the seam is never snapped back to the old choice, but it is still held inside the
  // window: a window that shrank while the seam was held left COMMS past the right edge, and letting go saved that
  // width (regression hunt 2026-11-28; 0.15.4 fitted it). So a fit in mid-drag fits the width the seam is at.
  const inUse = () => parseInt(getComputedStyle(game).getPropertyValue('--chat-w'), 10) || 0;
  function refit() {
    if (game.classList.contains('comms-expanded')) return;
    if (!dragging) turned();
    const w = dragging ? inUse() : (wanted || inUse());
    if (!dragging && wanted && crewWide() && wanted > maxWidth()) { lent = wanted; tookWide = true; }
    if (w) apply(w);
    if (!dragging) holdInside();
  }

  // THE STAGE CAN BE SHUT, and the grid says so. Swallowed, the stage is a 0-2px sliver and the crew seam and this
  // seam stand side by side: a skin has to draw that pair as ONE seam (two sets of seam hardware sat half a step
  // apart, one over the other). So the grid carries the state it is really in, read off the stage's own box:
  // .stage-shut while the stage is narrower than a seam's hardware, with the sliver's width in --stage-now (the
  // grid's own px). Whatever moved it counts: this seam, the crew seam, the window.
  if (stageWrap && typeof ResizeObserver === 'function') {
    const SHUT_UNDER = 34;
    const sayShut = () => {
      // the screen just came on: the first moment the stage can be measured, so the chosen width is fitted for real
      const shown = stageShown();
      if (shown && !wasShown) refit();
      wasShown = shown;
      const w = stageWrap.clientWidth, shut = w < SHUT_UNDER;
      if (game.classList.contains('stage-shut') !== shut) game.classList.toggle('stage-shut', shut);
      if (shut) game.style.setProperty('--stage-now', w + 'px'); else game.style.removeProperty('--stage-now');
      if (typeof World !== 'undefined' && World.setStageOccluded) World.setStageOccluded(shut);
    };
    new ResizeObserver(sayShut).observe(stageWrap);
    sayShut();
  }
  // THE CREW RAIL MOVES THE STAGE'S LEFT EDGE TOO (regression hunt 2026-11-28, the same family as the report above).
  // Shown again after COMMS was widened with the rail hidden, or dragged wider beside a full COMMS, the rail pushed
  // COMMS up to 199px past the right edge until the window was resized: nothing but a window resize ever asked for a
  // fit, and a stage that stays swallowed (0 wide) tells its own observer nothing. So the rail's box changing holds
  // COMMS inside the window. It only ever brings COMMS back in: it never widens it toward the chosen width (the window
  // growing does that). Widening here took the strip of station a shrinking window leaves beside a wide rail, which
  // 0.15.4 kept (measured in the page: COMMS 867 and a 141px stage, against 1008 and none).
  // ONE exception (12-23, the crew panel that drags wide, leftrail.js): what the panel took for its replies and cards, past
  // the 430 px of its names, COMMS takes back as the panel narrows again. `lent` is the width it had before.
  // (At 1000 px and under the columns are fixed, and on a phone the panel is a row as wide as the window.)
  function crewWide() { return !!(rail && rail.getBoundingClientRect && window.innerWidth > 1000 && rail.getBoundingClientRect().width > 430); }
  function panelWidth() { return panel && panel.getBoundingClientRect ? Math.round(panel.getBoundingClientRect().width) : 0; }
  function windowNow() { return window.innerWidth + 'x' + window.innerHeight; }
  // Another window: the width to give back is the Commander's own one, and where they never chose, the one the design has
  // for this window. The width it was pressed to belongs to the window before.
  function turned() {
    if (!lent || windowNow() === lentIn) return;
    lentIn = windowNow();
    if (wanted) lent = wanted; else { lent = 0; tookWide = false; game.style.removeProperty('--chat-w'); }
  }
  function holdInside() {
    if (game.classList.contains('comms-expanded')) return;
    turned();
    const cur = inUse(), have = cur || panelWidth(), most = maxWidth(), wide = crewWide();
    if (!have || (!cur && !wide)) return;   // the design's own width beside a list of names is the grid's business
    if (lent && wide) tookWide = true;
    if (lent && tookWide) {
      if (most >= lent && !wanted) game.style.removeProperty('--chat-w'); else apply(lent);
      if (most >= lent) { lent = 0; tookWide = false; }
    } else if (have > most) {
      // Under the hand on the crew edge the names press it too: what springs back gives COMMS its width back.
      if (stageShown() && !dragging) { if (!lent) lent = have; lentIn = windowNow(); tookWide = wide || document.body.classList.contains('col-resizing'); }
      apply(have);
    } else if (cur) apply(cur);
  }
  // For the crew panel's own sums: COMMS as it is with nothing pressing on it. Read off the pressed width instead, the panel
  // took a little more of an unsized COMMS every time it was fitted.
  window.CommsWidth = () => { if (!dragging) turned(); return (!dragging && (wanted || lent)) || inUse() || panelWidth(); };
  if (rail && typeof ResizeObserver === 'function') new ResizeObserver(holdInside).observe(rail);

  // restore a saved width (re-clamped to the current window)
  try { const s = parseInt(localStorage.getItem(KEY), 10); if (s) { wanted = s; apply(s); } } catch (_) {}

  // the crew panel beside it makes sense of the new width (leftrail.js)
  const beside = () => { if (typeof CrewWidth !== 'undefined' && CrewWidth.beside) CrewWidth.beside(); };
  let pendingW = null, moveRaf = 0, downX = 0, before = null;
  // A COMMS reading the newest line stays on it while the seam moves: re-wrapping at a new width
  // changes row heights, and the browser's scroll anchoring holds the TOP of the view still, so the
  // bottom drifted up to ~180px mid-drag. Pinned = at the bottom when the drag began.
  const log = document.getElementById('chat-log');
  let pinned = false;
  const repin = () => { if (pinned && log) log.scrollTop = log.scrollHeight; };
  // coalesce to one width write per frame: pointermove can fire several times between paints, and each
  // write resizes the centre stage's canvas — batching to rAF keeps the resize cadence in step with paint.
  function flushMove() {
    moveRaf = 0;
    if (pendingW != null) { apply(pendingW); pendingW = null; repin(); }
  }
  function onMove(e) {
    if (!dragging) return;
    if (!moved) { if (Math.abs(e.clientX - downX) < 2) return; moved = true; lent = 0; tookWide = false; }
    // COMMS right edge is the window edge minus padding; its width is that edge minus the cursor x.
    // clientX/innerWidth and --chat-w are all visual px now, so there is nothing to convert.
    pendingW = (window.innerWidth - e.clientX) - frame().pad;
    if (!moveRaf) moveRaf = requestAnimationFrame(flushMove);
    e.preventDefault();
  }
  function onUp(e) {
    if (!dragging) return;
    dragging = false;
    if (moveRaf) { cancelAnimationFrame(moveRaf); moveRaf = 0; }
    if (pendingW != null) { apply(pendingW); pendingW = null; }   // land the final position the rAF hadn't flushed yet
    document.body.classList.remove('col-resizing');
    repin();   // rows that sat out the drag (app.css col-resizing) wrap to the final width now
    pinned = false;
    try { handle.releasePointerCapture(e.pointerId); } catch (_) {}
    // Where the seam was let go is the new choice. A press that never moved, or a pull at a seam that could not move (the
    // cards press COMMS already), chooses nothing: the width it has beside the names is still the Commander's own.
    const cur = inUse();
    if (moved && cur === before.w) { lent = before.lent; tookWide = before.tookWide; }
    else if (moved) {
      if (cur) wanted = cur;
      try { if (cur) localStorage.setItem(KEY, cur); } catch (_) {}
      beside();
    }
    try { if (typeof SFX === 'object' && SFX.press) SFX.press(); } catch (_) {}
  }
  handle.addEventListener('pointerdown', e => {
    dragging = true; moved = false; downX = e.clientX; before = { w: inUse(), lent, tookWide };
    pinned = !!log && log.scrollHeight - log.clientHeight - log.scrollTop <= 2;
    document.body.classList.add('col-resizing');
    try { handle.setPointerCapture(e.pointerId); } catch (_) {}
    e.preventDefault();
  });
  handle.addEventListener('pointermove', onMove);
  handle.addEventListener('pointerup', onUp);
  handle.addEventListener('pointercancel', onUp);

  // double-click the seam to snap COMMS back to its default width
  handle.addEventListener('dblclick', () => {
    wanted = null; lent = 0; tookWide = false;
    game.style.removeProperty('--chat-w');
    try { localStorage.removeItem(KEY); } catch (_) {}
    beside();
    try { if (typeof SFX === 'object' && SFX.close) SFX.close(); } catch (_) {}
  });

  // a shrinking window can leave the chosen width too wide, and a growing one has room for it again: fit on resize
  window.addEventListener('resize', refit);
})();
