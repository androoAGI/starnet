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
    head.textContent = 'QUICK EXPAND (1-CLICK ROOMS)';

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

  return { PRESETS, pickSpot, expandWithPreset, mountInPalette };
});
