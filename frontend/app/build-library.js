/* The library owns browsing gestures. Placement, permissions and undo stay in Build. */
'use strict';

const BuildLibrary = (() => {
  function searchRow({ query, count, search, clear }) {
    const row = document.createElement('div');
    row.className = 'refit-propsearch';
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'refit-input refit-searchfield';
    input.id = 'refit-propsearch-input';
    input.value = query;
    input.spellcheck = false;
    input.autocomplete = 'off';
    input.setAttribute('aria-label', 'Search props');
    input.setAttribute('aria-keyshortcuts', '/');
    input.placeholder = 'Search ' + count + ' props or abilities';
    input.oninput = () => search(input.value);
    input.onkeydown = ev => {
      if (ev.isComposing) return;
      if (ev.key === 'Escape') {
        ev.stopPropagation();
        if (input.value) clear(); else input.blur();
      } else if (ev.key === 'Enter' && input.value.trim()) {
        ev.preventDefault();
        ev.stopPropagation();
        const tile = row.closest('.refit-propbrowser').querySelector('#refit-propgrid-host .refit-proptile');
        if (!tile) return;
        tile.scrollIntoView({ block: 'nearest' });
        tile.click();
        input.blur();
        if (tile.offsetWidth) tile.focus({ preventScroll: true });
      }
    };
    const shortcut = document.createElement('kbd');
    shortcut.textContent = '/';
    shortcut.setAttribute('aria-hidden', 'true');
    const reset = document.createElement('button');
    reset.type = 'button';
    reset.className = 'bb sm refit-searchclear';
    reset.textContent = '✕';
    reset.setAttribute('aria-label', 'Clear search');
    reset.onclick = clear;
    row.append(input, shortcut, reset);
    return row;
  }

  // One drag places one item. A click still picks up the repeating brush.
  // Leave touch scrolling and tap-to-place alone. Only capture after a real drag.
  function wireDrag(root, canvas, { preview, leave, drop, finish }) {
    let cancel;
    root.addEventListener('pointerdown', ev => {
      if (cancel) { cancel(); return; }
      const tile = ev.target.closest('#refit-propgrid-host .refit-proptile');
      if (!tile || ev.button !== 0 || !ev.isPrimary || ev.pointerType === 'touch') return;
      const id = ev.pointerId;
      const events = new AbortController();
      const options = { signal: events.signal, capture: true };
      let dragging = false;
      const onFloor = e => document.elementFromPoint(e.clientX, e.clientY) === canvas;
      function end(e) {
        events.abort();
        cancel = null;
        if (!dragging) return;
        if (root.hasPointerCapture(id)) root.releasePointerCapture(id);
        try {
          if (e && onFloor(e) && tile.isConnected) drop(e, tile.dataset.prop);
        } finally {
          root.classList.remove('library-drag');
          leave();
          finish(tile.dataset.prop);
        }
      }
      cancel = () => end();
      window.addEventListener('pointermove', e => {
        if (e.pointerId !== id) return;
        if (!(e.buttons & 1) || !tile.isConnected) { end(); return; }
        if (!dragging) {
          if (Math.hypot(e.clientX - ev.clientX, e.clientY - ev.clientY) < 8) return;
          root.setPointerCapture(id);
          dragging = true;
          root.classList.add('library-drag');
          tile.click();
        }
        if (onFloor(e)) preview(e); else leave();
      }, options);
      window.addEventListener('pointerup', e => { if (e.pointerId === id) end(e); }, options);
      window.addEventListener('pointercancel', e => { if (e.pointerId === id) end(); }, options);
      root.addEventListener('lostpointercapture', e => { if (e.pointerId === id && e.target === root) end(); }, options);
      window.addEventListener('blur', cancel, { signal: events.signal });
      window.addEventListener('keydown', e => {
        if (e.key === 'Escape' && dragging) {
          e.preventDefault(); e.stopImmediatePropagation(); end();
        }
      }, options);
    });
    return () => { if (cancel) cancel(); };
  }

  // Draw each thumbnail once as it approaches the visible shelf. Animated
  // selections keep using Build's normal frame loop.
  function watchShelf(host, thumbs, draw) {
    if (typeof IntersectionObserver === 'undefined' || thumbs.length <= 36) {
      draw(thumbs);
      return null;
    }
    const pending = new Map(thumbs.map(t => [t.dctx.canvas, t]));
    const observer = new IntersectionObserver(entries => {
      if (!host.isConnected) { observer.disconnect(); return; }
      const batch = [];
      for (const entry of entries) {
        if (!entry.isIntersecting || !pending.has(entry.target)) continue;
        observer.unobserve(entry.target);
        batch.push(pending.get(entry.target));
        pending.delete(entry.target);
      }
      if (batch.length) draw(batch);
      if (!pending.size) observer.disconnect();
    }, { root: host, rootMargin: '240px 0px' });
    for (const canvas of pending.keys()) observer.observe(canvas);
    return observer;
  }

  // Always inspect the current instance. Names can repeat and Undo can replace objects.
  function finder(station, label, art, inspect) {
    const panel = document.createElement('div');
    panel.className = 'refit-floor-finder';
    const input = document.createElement('input');
    input.className = 'refit-input';
    input.type = 'text';
    input.autocomplete = 'off';
    input.spellcheck = false;
    input.setAttribute('aria-label', 'Find a placed object');
    input.placeholder = 'Find by object or room name';
    const results = document.createElement('div');
    results.className = 'refit-floor-list';
    const more = document.createElement('button');
    more.className = 'bb sm';
    more.type = 'button';
    const empty = document.createElement('div');
    empty.setAttribute('role', 'status');
    panel.append(input, results, more, empty);
    const page = 12;
    let limit = page;
    function refresh() {
      const q = input.value.trim().toLowerCase();
      const list = station.props().map(p => {
        const room = station.roomById(station.roomAt(p.x, p.y));
        return { p, name: label(p.t), place: room?.name || '' };
      }).filter(({ name, place, p }) => (name + ' ' + place + ' ' + p.x + ', ' + p.y).toLowerCase().includes(q))
        .sort((a, b) => a.name.localeCompare(b.name));
      const fragment = document.createDocumentFragment();
      for (const { p, name, place } of list.slice(0, limit)) {
        const button = document.createElement('button');
        button.className = 'refit-floor-item';
        button.type = 'button';
        button.dataset.placed = p.id;
        const icon = document.createElement('span');
        art(icon, p);
        const nameEl = document.createElement('span');
        nameEl.textContent = name;
        const position = document.createElement('small');
        position.textContent = (place ? place + ' · ' : '') + p.x + ', ' + p.y;
        button.append(icon, nameEl, position);
        button.onclick = () => {
          const current = station.propById(p.id);
          if (current) inspect(current); else refresh();
        };
        fragment.append(button);
      }
      results.replaceChildren(fragment);
      more.hidden = list.length <= limit;
      more.textContent = 'SHOW MORE';
      empty.hidden = list.length > 0;
      empty.textContent = q ? 'No matching objects. Try another name.' : 'Place a prop to see it here.';
    }
    more.onclick = () => {
      const first = limit;
      limit += page;
      refresh();
      results.children[first]?.focus();
    };
    input.oninput = () => { limit = page; refresh(); };
    input.onkeydown = ev => {
      if (ev.isComposing) return;
      if (ev.key === 'Escape') {
        ev.stopPropagation();
        if (input.value) { input.value = ''; input.oninput(); } else input.blur();
      } else if (ev.key === 'Enter' && results.firstChild) {
        ev.preventDefault(); ev.stopPropagation();
        results.firstChild.click(); input.blur();
      }
    };
    panel.refresh = refresh;
    refresh();
    return panel;
  }

  return { searchRow, wireDrag, watchShelf, finder };
})();
