/* STARNET — crew-order.js : CREW ORDER (Andrew 11-27: "organize the order of the agents in the crew window so it was
   reflected in the comms window"; the drag picked from the proposal; into v0.16.0 on his 12-08 word).

   The Commander drags a CREW row to a new place. app.js owns the roster: App.reorderCrew lays the live registry (the
   `agents` Map) out in the new order through reorder() below, then saves, pushes the sidecar roster and repaints. Every
   surface that lists agents reads that registry (CREW, the group-chat pickers and @mentions, the COMMS rail's group rows),
   so one change reaches them all. persist() saves the roster as a list, so the order travels with the station, and a
   resume lays the registry out in the saved order through laySaved(). Seats never move: the world homes bodies by agent
   id from the floor plan, not by roster position.

   The drag (wire): the grip shows while a row is pointed at (always on a touch screen), drawn as SVG (a glyph would come
   from a fallback font), laid OVER the row's right edge so no skin's row layout moves. A drag starts from the grip at
   once, or from anywhere on the row after a 6px vertical move (mouse/pen); a finger holds the row for 350ms first, so a
   swipe still scrolls the list. The row moves in the DOM as it passes its neighbours' midpoints; the drop hands the new
   order to App.reorderCrew. A search filter hides rows, so no drag while one is typed. The click that ends a drag never
   opens anything. Alt+Up / Alt+Down moves a focused row (move).

   stationui.js and app.js are at their file-size ratchet, so the feature lives here; they call it through four one-line
   hooks. StationUI hands wire()/move() a hooks object: ids() the rows' agent ids in order, busy() true when no drag may
   start (one agent, or a search typed), render() repaints CREW from the roster, sfx(kind) the station's click. */
const CrewOrder = (() => {
  const GRIP = '<span class="crew-grip" aria-hidden="true" data-tip="Drag to change the crew order (or Alt+Up / Alt+Down)">' +
    '<svg viewBox="0 0 6 14" focusable="false"><rect x="0" y="0" width="2" height="2"/><rect x="4" y="0" width="2" height="2"/>' +
    '<rect x="0" y="6" width="2" height="2"/><rect x="4" y="6" width="2" height="2"/><rect x="0" y="12" width="2" height="2"/><rect x="4" y="12" width="2" height="2"/></svg></span>';

  /* ---- the registry (pure: a Map in, the same Map laid out again) ---- */
  // Ids named come first in that order; ids not named keep their relative place after them; unknown and repeated ids are
  // ignored. Returns true only when the order really changed (then the caller saves, pushes and repaints).
  function reorder(map, ids) {
    if (!map || typeof map.keys !== 'function') return false;
    const want = (Array.isArray(ids) ? ids : []).map(String).filter((id, i, all) => map.has(id) && all.indexOf(id) === i);
    const before = [...map.keys()];
    const after = want.concat(before.filter(id => want.indexOf(id) < 0));
    if (after.every((id, i) => id === before[i])) return false;
    const rows = after.map(id => [id, map.get(id)]);
    map.clear();
    for (const [id, a] of rows) map.set(id, a);
    return true;
  }
  // A resume registers the hero first, then the saved crew. The save lists the whole roster in the Commander's order, the
  // hero included: lay the registry out in that order. Only when the save lists the registry's founder (an older save
  // always does, in registry order, so this is a no-op there); ids the save does not list keep their place after.
  function laySaved(map, savedAgents) {
    if (!map || typeof map.keys !== 'function' || map.size < 2 || !Array.isArray(savedAgents)) return false;
    const order = savedAgents.map(s => s && s.id).filter(Boolean);
    if (order.indexOf(map.keys().next().value) < 0) return false;
    const pos = id => { const i = order.indexOf(id); return i < 0 ? order.length : i; };
    const laid = [...map.entries()].sort((x, y) => pos(x[0]) - pos(y[0]));
    map.clear();
    for (const [id, a] of laid) map.set(id, a);
    return true;
  }

  /* ---- the CREW rows ---- */
  let drag = null, endedAt = 0;
  function commit(ul, hooks, ids, focusId) {
    if (typeof App === 'undefined' || !App.reorderCrew) return false;
    const changed = App.reorderCrew(ids);
    if (changed && hooks.sfx) hooks.sfx('click');
    if (focusId) { const list = ul || document.getElementById('crew'); const row = list && [...list.querySelectorAll('.crew-row')].find(r => r.dataset.agentId === focusId); if (row) row.focus(); }
    return changed;
  }
  function move(id, step, hooks) {
    const ids = hooks.ids(), at = ids.indexOf(id), away = offScreen();
    let to = at + step; while (away.has(ids[to])) to += step;   // past the agents of other rooms, which nobody sees
    if (at < 0 || to < 0 || to >= ids.length) return false;
    ids.splice(at, 1); ids.splice(to, 0, id);
    return commit(null, hooks, ids, id);
  }
  // the agents another room or a search keeps out of the list
  function offScreen() {
    const ul = typeof document !== 'undefined' && document.getElementById('crew');
    return new Set(ul ? [...ul.querySelectorAll('.crew-row')].filter(unlisted).map(r => r.dataset.agentId) : []);
  }
  // among the cards of the wide panel a chat that matches lists its agent, and an agent with nothing to show is left out (crewrail.js)
  const has = (r, c) => !!r.classList && r.classList.contains(c);
  const unlisted = r => has(r, 'cf-out') || (r.hidden && !has(r, 'cf-hit'));
  function scroller(ul) {
    for (let el = ul; el && el !== document.body; el = el.parentElement) {
      const oy = getComputedStyle(el).overflowY;
      if ((oy === 'auto' || oy === 'scroll') && el.scrollHeight > el.clientHeight) return el;
    }
    return null;
  }
  function onMove(ev) {
    const d = drag; if (!d) return;
    const dy = ev.clientY - d.y0;
    if (!d.started) {
      if (!d.armed) { if (Math.abs(dy) > 8 || Math.abs(ev.clientX - d.x0) > 8) end(false); return; }   // a finger that moves before the hold is a scroll
      if (!d.fromGrip && Math.abs(dy) < 6) return;
      start();
    }
    ev.preventDefault();
    // rects and clientY are both visual px: no uiZoom conversion, nothing is positioned by style
    const y = ev.clientY;
    if (d.scroller) {
      const b = d.scroller.getBoundingClientRect();
      if (y < b.top + 24) d.scroller.scrollTop -= 8; else if (y > b.bottom - 24) d.scroller.scrollTop += 8;
    }
    const rows = [...d.ul.querySelectorAll('.crew-row')].filter(r => r !== d.li && !unlisted(r));
    let before = null;
    for (const r of rows) { const b = r.getBoundingClientRect(); if (y < b.top + b.height / 2) { before = r; break; } }
    // below the last one in sight, never behind the agents of other rooms at the very end
    const place = before || (rows.length ? rows[rows.length - 1].nextElementSibling : null);
    if (place !== d.li && d.li.nextElementSibling !== place) d.ul.insertBefore(d.li, place);
  }
  function start() {
    const d = drag; if (!d || d.started) return;
    d.started = true;
    d.scroller = scroller(d.ul);
    d.li.classList.add('crew-dragging');
    d.ul.classList.add('crew-sorting');
  }
  function end(drop) {
    const d = drag; if (!d) return;
    drag = null;
    clearTimeout(d.timer);
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onCancel);
    document.removeEventListener('touchmove', onTouchHold);
    if (!d.started) return;
    endedAt = Date.now();
    d.li.classList.remove('crew-dragging');
    d.ul.classList.remove('crew-sorting');
    const ids = [...d.ul.querySelectorAll('.crew-row')].map(r => r.dataset.agentId).filter(Boolean);
    // a cancelled drag (the browser took the pointer) or a drop that changed nothing puts the rows back as the roster has them
    if (!drop || !commit(d.ul, d.hooks, ids)) d.hooks.render();
  }
  function onUp() { end(true); }
  function onCancel() { end(false); }
  // once a finger's hold has armed the drag, its moves are the drag's, never a scroll of the list (non-passive on purpose)
  function onTouchHold(ev) { if (drag && drag.armed) ev.preventDefault(); }
  // crewRender rebuilds the rows on every repaint but keeps the list element: wire it once
  function wire(ul, hooks) {
    if (!ul || !hooks || ul.dataset.dragWired) return;
    ul.dataset.dragWired = '1';
    ul.addEventListener('pointerdown', ev => {
      if (drag || ev.button !== 0 || hooks.busy()) return;
      const li = ev.target.closest && ev.target.closest('.crew-row');
      if (!li || !ul.contains(li) || ev.target.closest('button')) return;
      const fromGrip = !!ev.target.closest('.crew-grip'), touch = ev.pointerType === 'touch';
      drag = { ul, li, hooks, x0: ev.clientX, y0: ev.clientY, fromGrip, armed: fromGrip || !touch, started: false, timer: 0, scroller: null };
      if (fromGrip) ev.preventDefault();   // no text selection, no focus jump: the grip only ever drags
      if (!drag.armed) drag.timer = setTimeout(() => { if (drag && drag.li === li) { drag.armed = true; start(); } }, 350);
      window.addEventListener('pointermove', onMove, { passive: false });
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onCancel);
      if (touch) document.addEventListener('touchmove', onTouchHold, { passive: false });
    });
    // the click a drag ends with (on the row, or on the list once the row moved) is the drop, never a row click
    ul.addEventListener('click', ev => { if (Date.now() - endedAt < 400) { ev.stopPropagation(); ev.preventDefault(); } }, true);
    ul.addEventListener('contextmenu', ev => { if (drag && drag.started) ev.preventDefault(); }, true);
  }

  // The drawer handles clicks in capture phase before the list sees them.
  return { GRIP, reorder, laySaved, move, wire, justDragged: () => Date.now() - endedAt < 400 };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = CrewOrder;
