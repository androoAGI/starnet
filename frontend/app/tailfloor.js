/* STARNET — tailfloor.js : THE TRANSCRIPT NEVER DROPS UNDER ITS READER.
   The one resolver for "the chat scrolls up a slight bit" (2026-11-15 COMMS, 2026-11-16 group chat). A transcript that
   gets SHORTER at its end under a reader (COMMS: the brief card folds, the live card shrinks to "■ RUN COMPLETE", a
   nudge vanishes) or whose view gets TALLER at the bottom while its content grows less (group chat: the "NAME · running"
   strip under the log goes away as the finished reply replaces its draft) leaves the view hanging past the content's
   end. The browser clamps scrollTop, or the follow-the-bottom code pins to the new end, and every line on screen drops.
   Following the bottom cannot undo that: there is nothing below to follow.
   So the log keeps a FLOOR: its content may not end above the bottom of the view whose top the reader last had. The room
   a collapse frees stays as blank space under the last line (an abspos ::after marker at --tail-floor holds the scroll
   height and takes no part in the flex flow: `.tail-hold::after` in app.css; the log must be positioned) and the next
   rows fill it. The blank is capped so at least KEEP px of real transcript stay on screen.
   - A reader mid-gesture (wheel, touch, a key, a press on the log, or the host's own reading() test) is never moved:
     their view is the truth and the floor follows it.
   - A following reader (host's following(), else "was at the end") is re-pinned to the end, which with a floor is
     where they already are; growth still scrolls them on as before.
   - A window resize or a new log width (the COMMS seam, EXPAND) is the Commander's own layout change: the floor lets go
     and the view settles normally.
   - A whole-log clear (a conversation switch) starts a new transcript with no floor.
   Resizes are caught by a ResizeObserver (after layout, before paint, so the drop is never painted) and child removals by
   a MutationObserver. A host that pins the view itself must call follow() instead of `scrollTop = scrollHeight`. */
'use strict';
(function (root) {
  const KEEP = 120;
  const GESTURE_MS = 1200;
  const CONTROLS = 'button, a, input, textarea, select, summary, label, [role="button"], [contenteditable="true"]';
  function watch(log, opts) {
    if (!log) return null;
    if (log.__tailFloor) return log.__tailFloor;
    opts = opts || {};
    let floor = 0, top = log.scrollTop, stuck = true, syncing = false, gestureAt = 0;
    // the layout the floor was kept for: a window resize, a dragged COMMS seam, EXPAND or a scrollbar arriving changes
    // the log's width or the window's size — the Commander's own layout change, so the floor lets go and the view settles.
    // A run's end changes neither (COMMS: rows fold; group chat: only the log's HEIGHT grows as the strip under it goes).
    let laidW = log.clientWidth, laidWin = winSize();
    function winSize() { return typeof window !== 'undefined' ? window.innerWidth + 'x' + window.innerHeight : ''; }
    const reading = () => Date.now() - gestureAt < GESTURE_MS || !!(opts.reading && opts.reading());
    const following = () => (opts.following ? !!opts.following() : stuck);
    function setFloor(f) {
      if (f === floor) return;
      floor = f;
      if (f) log.style.setProperty('--tail-floor', f + 'px'); else log.style.removeProperty('--tail-floor');
      log.classList.toggle('tail-hold', !!f);
    }
    // the content's own end: the scroll height with the marker parked at the top
    function natural() {
      if (!floor) return log.scrollHeight;
      log.style.setProperty('--tail-floor', '0px');
      const h = log.scrollHeight;
      log.style.setProperty('--tail-floor', floor + 'px');
      return h;
    }
    function sync(pin) {
      const ch = log.clientHeight;
      if (syncing || !ch) return;   // no layout (the log is hidden): nothing on screen to keep
      syncing = true;
      try {
        const w = log.clientWidth, win = winSize(), relaid = w !== laidW || win !== laidWin;
        laidW = w; laidWin = win;
        if (relaid) {
          setFloor(0);
          if (!reading() && (pin || following())) log.scrollTop = log.scrollHeight;
        } else {
          const r = reading();
          if (r) top = log.scrollTop;
          const nat = natural();
          const want = Math.min(top + ch, nat + Math.max(0, ch - KEEP));
          setFloor(want > nat + 0.5 ? Math.ceil(want) : 0);   // sub-pixel: a 1px slack read as a 1-2px drop
          if (r) { /* hands off: the reader is moving the view */ }
          else if (pin || following()) { if (log.scrollTop < log.scrollHeight - ch - 0.5) log.scrollTop = log.scrollHeight; }
          else if (floor && log.scrollTop < top - 0.5) log.scrollTop = top;   // undo the browser's clamp for a reader parked above the end
        }
        top = log.scrollTop;
        stuck = log.scrollHeight - top - ch < 2;
      } finally { syncing = false; }
    }
    if (typeof ResizeObserver === 'function') {
      const ro = new ResizeObserver(() => sync(false));
      ro.observe(log);
      for (const c of log.children) ro.observe(c);
      if (typeof MutationObserver === 'function') new MutationObserver(recs => {
        for (const r of recs) {
          if (r.removedNodes.length && !r.previousSibling && !r.nextSibling) { top = 0; stuck = true; setFloor(0); }
          for (const a of r.addedNodes) if (a.nodeType === 1) ro.observe(a);
          for (const d of r.removedNodes) if (d.nodeType === 1) ro.unobserve(d);
        }
        sync(false);
      }).observe(log, { childList: true });
    }
    // A transition inside the log can move its end without resizing any row the observer watches (a vanishing card,
    // already 0px tall, still eases its margin away: a 2-4px slip). While one runs, check once a frame.
    let animUntil = 0, animRaf = 0;
    const animLoop = () => { animRaf = 0; if (Date.now() > animUntil) return; sync(false); animRaf = requestAnimationFrame(animLoop); };
    const animating = () => { animUntil = Math.max(animUntil, Date.now() + 700); if (!animRaf && typeof requestAnimationFrame === 'function') animRaf = requestAnimationFrame(animLoop); };
    for (const t of ['transitionrun', 'transitionend', 'animationstart', 'animationend']) log.addEventListener(t, animating, { passive: true });
    // a press on a control in the log (Approve once, a copy key, a fold) is not a reading gesture: the follow goes on
    const gesture = e => { const t = e && e.target; if (t && t.closest && t.closest(CONTROLS)) return; gestureAt = Date.now(); };
    for (const t of ['wheel', 'touchstart', 'touchmove', 'pointerdown', 'keydown']) log.addEventListener(t, gesture, { passive: true });
    log.addEventListener('scroll', () => {
      if (syncing || !log.clientHeight) return;
      const st = log.scrollTop, ch = log.clientHeight, atEnd = log.scrollHeight - st - ch < 2;
      // the browser clamping a log that just got shorter (no gesture, at the new end, above the kept top): not the reader's move
      if (atEnd && st < top - 0.5 && !reading()) { sync(false); return; }
      top = st; stuck = atEnd;
    }, { passive: true });
    top = log.scrollTop;
    const api = { follow: () => sync(true), sync: () => sync(false), floor: () => floor };
    log.__tailFloor = api;
    return api;
  }
  root.TailFloor = { watch, KEEP };
})(typeof window !== 'undefined' ? window : globalThis);
