/* STARNET — roompresets.js : Native 1-Click Room-Expansion Presets inside BUILD MODE.

   Lives directly inside BUILD MODE's Rooms drawer (no separate overlay window). Uses the station's
   canonical WorldModel.roomSpots + WorldModel.addRoom adjacency and undo stack, while leaving
   full tile-by-tile room drawing untouched. Pure helpers UMD-exported for Node tests.
   Zero raw API fetches; zero native title=; zero U.bus.emit calls. */
'use strict';
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else { root.RoomPresets = api; }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const PRESETS = Object.freeze([
    { id: 'lab',      kind: 'lab',      label: '+ LAB',      w: 8, h: 6, tip: 'Add an adjacent 8×6 Research Lab room (Undo removes it)' },
    { id: 'bridge',   kind: 'bridge',   label: '+ BRIDGE',   w: 8, h: 6, tip: 'Add an adjacent 8×6 Operations Bridge room (Undo removes it)' },
    { id: 'factory',  kind: 'factory',  label: '+ FOUNDRY',  w: 8, h: 6, tip: 'Add an adjacent 8×6 Foundry build bay (Undo removes it)' },
    { id: 'quarters', kind: 'quarters', label: '+ QUARTERS', w: 7, h: 6, tip: 'Add an adjacent 7×6 Crew Quarters lounge (Undo removes it)' }
  ]);

  function pickSpot(station, preset) {
    if (!station || !preset) return null;
    if (typeof station.roomSpots === 'function') {
      const spots = station.roomSpots(preset.w, preset.h, preset.kind) || [];
      if (spots.length) return spots[0];
    }
    return null;
  }

  function expandWithPreset(station, preset) {
    if (!station || !preset || typeof station.addRoom !== 'function') {
      return { ok: false, error: 'Station floor is not ready.' };
    }
    const spots = typeof station.roomSpots === 'function'
      ? (station.roomSpots(preset.w, preset.h, preset.kind) || [])
      : [];
    for (const rect of spots) {
      const res = station.addRoom({ kind: preset.kind, rect });
      if (res && res.ok) return { ok: true, rect, room: res };
    }
    return { ok: false, error: 'No clear space beside the station for a ' + preset.w + '×' + preset.h + ' room — draw one manually in Rooms.' };
  }

  function mountInPalette(pal, ctx) {
    if (typeof document === 'undefined' || !pal || !ctx || !ctx.station) return null;
    if (pal.querySelector('.refit-quick-rooms')) return null;

    const wrap = document.createElement('div');
    wrap.className = 'refit-quick-rooms';

    const head = document.createElement('div');
    head.className = 'refit-quick-rooms-head';
    head.textContent = 'Add beside the station';

    const row = document.createElement('div');
    row.className = 'refit-quick-rooms-row';

    for (const p of PRESETS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'bb sm refit-quick-room-btn';
      btn.setAttribute('data-room-preset', p.id);
      btn.setAttribute('data-tip', p.tip);
      btn.textContent = p.label;
      btn.addEventListener('click', (ev) => {
        const out = expandWithPreset(ctx.station, p);
        if (out.ok) {
          try { if (ctx.sfx) ctx.sfx('chime'); } catch (_) {}
          try { if (ctx.flashTip) ctx.flashTip(ev, p.label.replace(/^\+\s*/, '') + ' ADDED — Undo removes it anytime', true); } catch (_) {}
          if (ctx.added) ctx.added();
          try { if (ctx.fitCamera) ctx.fitCamera(); } catch (_) {}
        } else {
          try { if (ctx.sfx) ctx.sfx('bad'); } catch (_) {}
          try { if (ctx.flashTip) ctx.flashTip(ev, out.error, false); } catch (_) {}
        }
      });
      row.appendChild(btn);
    }

    wrap.appendChild(head);
    wrap.appendChild(row);
    pal.appendChild(wrap);
    return wrap;
  }

  // The diagram is illustrative. The canvas owns the snapped footprint, size and verdict.
  function drawingGuide(hall) {
    const edge = hall ? 'M0 16H64V144H0M320 16H256V144H320' : 'M0 16H80V144H0';
    const box = hall ? 'M64 64H256V96H64Z' : 'M80 32H240V128H80Z';
    const line = hall ? 'M64 80H237m-10 -9 10 9 -10 9' : 'M80 32L222 117m-15 1 15 -1 -6 -14';
    const origin = hall ? '64 80' : '80 32', end = hall ? '256 80' : '240 128';
    return '<svg class="refit-draw-plan" viewBox="0 0 320 160" aria-hidden="true" fill="none">'
      + '<path d="' + edge + '" fill="#869db535" stroke="#a6bfd6" stroke-width="4"/>'
      + '<path d="' + box + '" fill="currentColor" fill-opacity=".14" stroke="currentColor" stroke-width="2" stroke-dasharray="6 4"/>'
      + '<path d="' + line + '" stroke="currentColor" stroke-width="2.5"/>'
      + '<g transform="translate(' + origin + ')"><circle r="10" fill="#111921" stroke="currentColor" stroke-width="2"/><circle r="4" fill="currentColor"/></g>'
      + '<path transform="translate(' + end + ')" d="M0 0L4 24L10 17L16 27L21 24L15 14H24Z" fill="#f2f8ff" stroke="#0a131f" stroke-width="2" stroke-linejoin="round"/>'
      + '</svg>';
  }

  function mountDrawing(pal, ctx) {
    const { station, tool, stampRoom, stampW, stampH } = ctx;
    const hall = tool === 'hall', idle = tool === 'select';
    const panel = document.createElement('div');
    panel.className = 'refit-drawing';
    const size = stampW + ' × ' + stampH;
    const title = hall ? 'Connect two rooms' : idle ? 'Select a room' : stampRoom ? 'Place a ' + size + ' room' : 'Drag to draw a room';
    const hint = hall ? 'Drag a straight line between two walls.'
      : idle ? 'Pick a room to edit it or choose Draw room to build another.'
      : stampRoom ? 'Choose an empty spot on the grid. Drag to change the size.'
      : 'Start beside a wall. Drag across the empty grid and release to build.';
    const guide = document.createElement('div');
    guide.className = 'refit-draw-guide';
    if (!idle && !stampRoom) guide.innerHTML = drawingGuide(hall);
    const heading = document.createElement('strong'), copy = document.createElement('p');
    heading.textContent = title;
    copy.textContent = hint;
    guide.append(heading, copy);
    panel.append(guide);
    pal.append(panel);

    const button = (label, action) => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'bb sm'; b.textContent = label; b.onclick = action;
      return b;
    };
    if (hall) {
      const row = document.createElement('div');
      row.className = 'refit-draw-width';
      row.setAttribute('role', 'group'); row.setAttribute('aria-label', 'Hallway width');
      for (const w of [1, 2, 3]) {
        const b = button(w + (w === 1 ? ' tile' : ' tiles'), () => ctx.chooseWidth(w));
        b.classList.toggle('active', w === ctx.hallWidth);
        b.setAttribute('aria-pressed', String(w === ctx.hallWidth));
        row.append(b);
      }
      panel.append(row);
      return;
    }
    if (!idle && !stampRoom) {
      const min = document.createElement('span');
      min.className = 'refit-draw-min';
      min.textContent = 'Minimum ' + station.MIN_ROOM + ' × ' + station.MIN_ROOM + ' tiles';
      guide.append(min);
    }
    const options = document.createElement('details');
    options.className = 'refit-room-options';
    options.ontoggle = () => { if (options.open) options.scrollIntoView({ block: 'nearest' }); };
    const summary = document.createElement('summary');
    summary.textContent = 'Room options';
    if (ctx.kind !== 'hab') summary.textContent += ' · ' + station.ROOM_KINDS[ctx.kind].label;
    const kind = document.createElement('label');
    kind.textContent = 'Room type';
    const picker = document.createElement('select');
    for (const k of station.KIND_ORDER) {
      const def = station.ROOM_KINDS[k];
      if (def) picker.add(new Option(def.label, k, false, k === ctx.kind));
    }
    picker.onchange = () => ctx.chooseKind(picker.value);
    kind.append(picker);
    options.append(summary, kind, button('Place by size · ' + size, ctx.stamp));
    mountInPalette(options, ctx);
    panel.append(options);
  }

  return { PRESETS, pickSpot, expandWithPreset, mountInPalette, mountDrawing };
});
