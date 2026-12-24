/* The library owns browsing gestures. Placement, permissions and undo stay in Build. */
'use strict';

const BuildLibrary = (() => {
  // Keep the editor's real tools and shortcuts; give the five destinations a
  // consistent, legible mark independent of the current font and color theme.
  const icons = {
    props: 'M12 2 22 7.5V17L12 22 2 17V7.5L12 2ZM2 7.5 12 13 22 7.5M12 13V22M7 5 17 10.2',
    rooms: 'M3 3H21V21H3ZM3 12H10M14 12H21M12 3V8M10 12V16M10 20V21',
    room: 'M3 3H21V21H3ZM8 8L16 16M10 16H16V10',
    hall: 'M2 4V20M22 4V20M2 8H22M2 16H22M6 12H8M11 12H13M16 12H18',
    surfaces: 'M12 3 22 8 12 13 2 8 12 3ZM2 12 12 17 22 12M2 16 12 21 22 16',
    workflow: 'M5 13H19A4 4 0 0 1 19 21H5A4 4 0 0 1 5 13ZM7 13V4H17V13M12 4V7M5 17h.2M12 17h.2M19 17h.2',
    edit: 'M4 16 16 4 20 8 8 20 3 21 4 16ZM13 7 17 11M4 16 8 20M13 21H21',
    saved: 'M12 2 15 8.5 22 9.5 17 14.5 18.3 21.5 12 18.2 5.7 21.5 7 14.5 2 9.5 9 8.5 12 2Z',
    search: 'M17.5 10a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0ZM15.5 15.5 22 22',
    presets: 'M3 3H21V21H3ZM3 9H21M10 9V21',
    close: 'M14 5 7 12 14 19M20 5 13 12 20 19',
    build: 'M2.5 16.5 16.5 2.5 21.5 7.5 7.5 21.5ZM14 5 17 8M10 9 12 11M6 13 9 16'
  };
  function icon(name) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('class', 'refit-symbol');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS(svg.namespaceURI, 'path');
    path.setAttribute('d', icons[name]);
    svg.append(path);
    return svg;
  }
  function decorate(root,studio) {
    if(studio){
      const button=document.createElement('button');
      button.id='refit-studio';button.type='button';button.className='bb sm';
      button.textContent='WORKFLOWS';button.title='Edit, test and coach your agents';
      button.onclick=studio;
      root.querySelector('#refit-test').before(button);
    }
    const bar = root.querySelector('.refit-library-tabs');
    for (const b of bar.children) b.prepend(icon(b.dataset.buildGroup));
    root.querySelector('.refit-title').prepend(icon('build'));
    const head = root.querySelector('.refit-dock-head');
    const title = head.querySelector('.refit-dock-head-t');
    title.textContent = 'LIBRARY';
    const find = head.querySelector('#refit-find');
    find.setAttribute('aria-label', 'Search props');
    find.replaceChildren(icon('search'));
    const presets = head.querySelector('#refit-stations');
    presets.replaceChildren(icon('presets'), 'Presets');
    const fold = head.querySelector('#refit-kit-toggle');
    const label = document.createElement('span');
    label.textContent = 'Library';
    fold.replaceChildren(icon('close'), label);
    fold.title = 'Minimize library';
    fold.setAttribute('aria-label', fold.title);
  }
  function heading(root, group) {
    const tab = root.querySelector('.refit-library-tabs [aria-pressed="true"]');
    root.querySelector('.refit-dock-head-t').textContent = tab?.textContent || group;
  }

  // Saved items are a local preference. Only live, pickable catalog entries can
  // be shown. No world data or permission is stored alongside the ids.
  const savedKey = 'starnet.build.saved-props.v1';
  function readSaved() {
    try {
      const value = JSON.parse(localStorage.getItem(savedKey));
      return new Set(Array.isArray(value) ? value.filter(id => typeof id === 'string') : []);
    } catch { return new Set(); }
  }
  const saved = readSaved();
  function savedProps(items) {
    const byId = new Map(items.map(c => [c.id, c]));
    return Array.from(saved, id => byId.get(id)).filter(Boolean);
  }
  function card(tile, spec, remove) {
    const item = document.createElement('div');
    item.className = 'refit-item';
    const star = document.createElement('button');
    star.type = 'button';
    star.className = 'refit-save-prop';
    star.append(icon('saved'));
    function paint() {
      const on = saved.has(spec.id);
      star.setAttribute('aria-pressed', String(on));
      star.setAttribute('aria-label', 'Save ' + spec.label);
      star.title = on ? 'Remove from Saved' : 'Add to Saved';
    }
    paint();
    star.onclick = () => {
      if (saved.has(spec.id)) saved.delete(spec.id); else saved.add(spec.id);
      try { localStorage.setItem(savedKey, JSON.stringify([...saved])); } catch { /* session only */ }
      paint();
      if (remove && !saved.has(spec.id)) {
        const grid = item.parentElement;
        const i = Array.prototype.indexOf.call(grid.children, item);
        const dock = item.closest('.refit-dock');
        remove();
        const next = dock.querySelectorAll('.refit-save-prop');
        (next[Math.min(i, next.length - 1)] || dock.querySelector('[data-prop-section="saved"]'))?.focus();
      }
    };
    item.append(tile, star);
    return item;
  }

  // Keep category buttons, ability navigation and search feedback in step
  // with the full result set, even when only part of the shelf is mounted.
  function shelfHeader(root, host, { section, category, categoryLabel, query, searching, count, ability, clearSearch, allAbilities }) {
    const workspace = root.querySelector('.refit-propworkspace');
    workspace.dataset.section = section; workspace.classList.toggle('is-searching', searching);
    const overview = workspace.querySelector('.refit-ability-overview');
    if (overview) overview.hidden = section !== 'abilities' || searching;
    workspace.classList.toggle('is-core-view', !searching && section === 'abilities' && !ability);
    root.querySelectorAll('[data-prop-section]').forEach(b => {
      const active = !searching && b.dataset.propSection === section;
      b.classList.toggle('active', active); b.setAttribute('aria-pressed', String(active));
    });
    root.querySelectorAll('.refit-propcat').forEach(b => {
      const active = !searching && b.dataset.cat === category;
      b.classList.toggle('active', active); b.setAttribute('aria-pressed', String(active));
    });
    const clr = root.querySelector('.refit-searchclear');
    const menu = root.querySelector('.refit-category-menu');
    if (menu) {
      if (searching) menu.open = false;
      menu.hidden = searching || section === 'abilities' || section === 'saved';
      menu.querySelector('.refit-category-current').textContent = (category === 'all' ? 'ALL ' : '') + categoryLabel + (menu.hidden ? '' : ' · ' + count);
    }
    if (clr) clr.style.display = query ? '' : 'none';

    if (!searching && section === 'abilities') {
      const intro = document.createElement('div'); intro.className = 'refit-ability-intro';
      const title = document.createElement('b'), detail = document.createElement('span');
      title.textContent = ability ? ability + ' · CHOOSE A DESIGN' : 'FIVE CORE ABILITIES';
      detail.textContent = ability ? 'Same ability, different appearance. One matching prop is enough in the relevant room.' : 'Real tools. Pick one design per ability you need.';
      if (ability) {
        const back = document.createElement('button'); back.type = 'button'; back.className = 'bb sm refit-ability-back'; back.textContent = '← ALL ABILITIES';
        back.onclick = allAbilities;
        intro.appendChild(back);
      }
      intro.append(title, detail);
      host.appendChild(intro);
    }

    const note = document.createElement('div');
    note.className = 'refit-searchnote' + (count ? '' : ' none');
    note.setAttribute('role', 'status');
    if (searching) {
      note.textContent = count
        ? count + (count === 1 ? ' match' : ' matches') + ' across all props'
        : 'No props match “' + query.trim() + '”. Try a name or ability, such as web, files or desk.';
    } else {
      note.hidden = !!count || section === 'abilities';
      note.textContent = count
        ? (section === 'abilities' ? 'ABILITY EQUIPMENT' : categoryLabel) + ' / ' + count + ' ITEMS'
        : section === 'saved' ? 'Star a prop in the library to keep it here.' : 'No equipment in this category.';
    }
    host.appendChild(note);
    if (!count && searching) {
      const reset = document.createElement('button'); reset.type = 'button'; reset.className = 'bb sm'; reset.textContent = 'CLEAR SEARCH';
      reset.onclick = () => clearSearch(); host.appendChild(reset);
    }
  }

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
    if (window.matchMedia('(max-width: 700px)').matches) input.placeholder = 'Search ' + count + ' props';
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
    row.append(icon('search'), input, shortcut, reset);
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

  // Keep the whole scrollbar but mount only nearby rows of the long furniture
  // shelf. Even undrawn cards cost layout, font measurement and canvas memory.
  // Each group spans four rows of the same three-column grid. Keep its measured
  // height when retiring it, since some names wrap to more than one line.
  function pageShelf(host, grid, specs, mount) {
    const pages = [], near = new Set(), live = new Map();
    let focus = -1, stopped = false;
    const size = 12;
    function sync() {
      if (stopped) return;
      // Tab into either end and through either edge of a page, even when the
      // focused card has scrolled out of view. Never discard a focused card.
      const keep = new Set([0, pages.length - 1, ...near]);
      if (focus >= 0) for (const i of [focus - 1, focus, focus + 1]) if (pages[i]) keep.add(i);
      const retire = [];
      for (const [i, {release}] of live) if (!keep.has(i)) retire.push({i, release, height:pages[i].offsetHeight});
      for (const {i, release, height} of retire) {
        if (height) pages[i].style.setProperty('--shelf-height', height + 'px');
        release();
        pages[i].replaceChildren();
        live.delete(i);
      }
      for (const i of keep) if (!live.has(i)) live.set(i, mount(pages[i], specs.slice(i * size, (i + 1) * size)));
      // Keyboard targets can be far off-screen. Wait for the shelf, not a focus
      // change, to request their artwork and populate the animation list.
      for (const i of near) {
        const page = live.get(i);
        if (page.draw) { page.draw(); page.draw = null; }
      }
    }
    const observer = new IntersectionObserver(entries => {
      if (stopped || !grid.isConnected) return;
      for (const e of entries) {
        const i = pages.indexOf(e.target);
        if (e.isIntersecting) near.add(i); else near.delete(i);
      }
      // A wheel jump can reach the old bottom just before a wrapped label
      // expands the rows above it. Allow for fractional zoom rounding.
      const atEnd = near.has(pages.length - 1) && host.scrollTop > 0 &&
        host.scrollHeight - host.clientHeight - host.scrollTop <= 2;
      sync();
      if (atEnd) host.scrollTop = host.scrollHeight;
    }, { root:host, rootMargin:'240px 0px' });
    for (let start = 0; start < specs.length; start += size) {
      const page = document.createElement('div'), index = pages.length;
      page.className = 'refit-shelf-page';
      page.addEventListener('focusin', () => { focus = index; sync(); });
      page.addEventListener('focusout', () => { focus = -1; });
      grid.appendChild(page);
      pages.push(page);
      observer.observe(page);
    }
    sync();
    return { disconnect() {
      stopped = true;
      observer.disconnect();
      for (const {release} of live.values()) release();
      live.clear();
    } };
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

  // A card that floats over the floor rests where it covers no box of `avoid` (all in visual px): the first wanted spot that is
  // clear, else the clear spot nearest to it. null = this size fits nowhere. A free spot, pushed left and up, always ends against
  // the glass or a box, so only those edges are tried.
  function clearSpot({ w, h, left, top, right, bottom, wanted, avoid }) {
    const maxX = right - w, maxY = bottom - h;
    if (maxX < left || maxY < top) return null;
    const near = avoid.filter(m => m.r > left && m.l < right && m.b > top && m.t < bottom);
    const clear = (x, y) => !near.some(m => x < m.r && x + w > m.l && y < m.b && y + h > m.t);
    const spots = wanted.map(q => ({ x: Math.max(left, Math.min(q.x, maxX)), y: Math.max(top, Math.min(q.y, maxY)) }));
    const liked = spots.find(q => clear(q.x, q.y));
    if (liked) return liked;
    const xs = [left, spots[0].x, maxX], ys = [top, spots[0].y, maxY];
    for (const m of near) { xs.push(m.l - w, m.r); ys.push(m.t - h, m.b); }
    let best = null, far = Infinity;
    for (const x of xs) for (const y of ys) {
      if (x < left || x > maxX || y < top || y > maxY) continue;
      const away = Math.hypot(x - spots[0].x, y - spots[0].y);
      if (away < far && clear(x, y)) { best = { x, y }; far = away; }
    }
    return best;
  }

  return { clearSpot, searchRow, shelfHeader, wireDrag, watchShelf, pageShelf, finder, decorate, heading, icon, card, savedProps };
})();
