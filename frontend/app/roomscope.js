/* STARNET — roomscope.js : Named Room Scoping & Room-Focus Floor Helpers.
   Activates the dormant Workstreams `roomId` seam (workstreams.js:245) without breaking single-room
   simplicity, the Overseer hierarchy, or bottom-docked windows:
     • On a 1-room station: the room bar stays hidden (zero Day-1 chrome).
     • On a 2+ room station: clicking a room on the floor or its pill on the CREW rail narrows the
       CREW roster + SESSIONS list to ONLY that room's agents and work, while keeping the Station
       Overseer 1-click pinned at the top with a quiet OVERSEER tag when she lives in another room.
     • Legacy sessions (`roomId == null`) or sessions whose room was deleted stay visible under ALL
       and under their agent's current room — nothing is ever lost.
   Also houses the canvas room-focus overlay, camera framing math, and walk-up BAY approach helper
   so world.js and app.js stay under their file-size ratchets. Pure helpers are exported for node tests. */
'use strict';

(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.RoomScope = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  let activeRoom = null;   // null = ALL station rooms; else roomId string
  let hooks = {};          // { station, agentIds, renderRail, getAgentFilter, clearAgentFilter, world }
  let lastSig = '';
  let wired = false;
  let watchedStation = null;
  let unsubStation = null;
  let crewObs = null;

  const esc = s => (typeof U !== 'undefined' && U.esc) ? U.esc(s) : String(s == null ? '' : s);

  // Pure helper: resolve which room an agent lives in from station props (desk room first, hero -> spawnRoomId)
  function roomOfAgent(agentId, station) {
    if (!agentId || !station) return null;
    try {
      const props = typeof station.props === 'function' ? station.props() : [];
      for (const p of props) {
        if (!p || p.agentId !== agentId) continue;
        const cap = typeof station.capForProp === 'function' ? station.capForProp(p.t) : null;
        if (cap === 'computer' || /desk|console/i.test(String(p.t || ''))) {
          const rid = typeof station.roomAt === 'function' ? station.roomAt(p.x, p.y) : null;
          if (rid) return rid;
        }
      }
      if (typeof station.agentRoomId === 'function') {
        const rid = station.agentRoomId(agentId);
        if (rid) return rid;
      }
      if (agentId === 'agent' && typeof station.spawnRoomId === 'function') return station.spawnRoomId();
    } catch (_) {}
    return null;
  }

  // Pure helper: list non-corridor rooms in station order with crew membership counts
  function listRooms(station, agentIds) {
    if (!station || typeof station.rooms !== 'function') return [];
    const raw = station.rooms() || [];
    const spawnId = typeof station.spawnRoomId === 'function' ? station.spawnRoomId() : null;
    const ids = Array.isArray(agentIds) ? agentIds : [];
    const byRoom = new Map();
    for (const r of raw) if (r && r.id) byRoom.set(r.id, []);
    for (const aid of ids) {
      const rid = roomOfAgent(aid, station) || spawnId;
      if (rid && byRoom.has(rid)) byRoom.get(rid).push(aid);
    }
    return raw.filter(r => r && r.id && r.kind !== 'corridor').map(r => ({
      id: String(r.id),
      name: String(r.name || r.id).trim() || String(r.id),
      isMain: r.id === spawnId,
      crewIds: byRoom.get(r.id) || []
    }));
  }

  // Pure helper: does workstream `w` belong in the active `roomId` filter?
  // Uses explicit `w.roomId` when that room still exists; falls back gracefully for legacy/deleted rooms.
  function belongsToRoom(w, roomId, ctx) {
    if (!roomId || !w) return true;
    ctx = ctx || {};
    const valid = ctx.validRooms;
    if (w.roomId && (!valid || valid.has(w.roomId))) return w.roomId === roomId;
    const roomCrew = ctx.roomCrewIds;
    if (!roomCrew) return true;
    const aid = w.agentId || 'agent';
    if (roomCrew.has(aid)) return true;
    if (w.conversationMode === 'group' && typeof ctx.groupMembersOf === 'function') {
      const mems = ctx.groupMembersOf(w.id) || [];
      for (const m of mems) if (roomCrew.has(m)) return true;
    }
    return false;
  }

  // Pure helper (extracted from world.js): pick the walkable tile immediately around a walk-up conveyor BAY.
  // Prefers standing south of the BAY facing north for workstation readability.
  function conveyorApproachTile(geo, blocked, aid, dockId, fallbackBay) {
    if (!geo || !geo.props || !aid) return null;
    const bay = (dockId && geo.props.find(p => p.t === 'bay' && p.id === dockId)) || fallbackBay;
    if (!bay) return null;
    const bw = bay.w || 1, bh = bay.h || 1;
    const order = [];
    for (let xx = bay.x; xx < bay.x + bw; xx++) order.push([xx, bay.y + bh, 'north']);
    for (let yy = bay.y - 1; yy <= bay.y + bh; yy++) {
      for (let xx = bay.x - 1; xx <= bay.x + bw; xx++) {
        if (xx >= bay.x && xx < bay.x + bw && yy >= bay.y && yy < bay.y + bh) continue;
        const face = yy >= bay.y + bh ? 'north' : yy < bay.y ? 'south' : xx < bay.x ? 'east' : 'west';
        order.push([xx, yy, face]);
      }
    }
    for (const [xx, yy, face] of order) {
      if (geo.walkable(xx, yy, blocked)) return { x: xx, y: yy, face };
    }
    return null;
  }

  // Pure helper (extracted from world.js): resolve an open-floor canvas click into a room scope target.
  // Returns roomId (focus that room), null (reset to ALL), or undefined (no-op).
  function pickFloorRoom(station, rid, focusRoomId) {
    if (!station || typeof station.rooms !== 'function') return undefined;
    if (station.rooms().filter(r => r && r.kind !== 'corridor').length < 2) return undefined;
    const rm = rid && typeof station.roomById === 'function' ? station.roomById(rid) : null;
    if (rid && rm && rm.kind !== 'corridor') return rid;
    if (!rid && focusRoomId) return null;
    return undefined;
  }

  // Pure helper (extracted from world.js): compute smooth camera lerp target for a focused room.
  function roomCamTarget(geo, cv, T, clampz, MINZ, MAXZ, focusRoomId) {
    if (!focusRoomId || !geo || !cv || !geo.zones) return null;
    const z = geo.zones[focusRoomId];
    if (!z) return null;
    const cx = ((z.x1 + z.x2 + 1) * 0.5) * T, cy = ((z.y1 + z.y2 + 1) * 0.5) * T;
    const rw = Math.max(4, (z.x2 - z.x1 + 1)) * T, rh = Math.max(4, (z.y2 - z.y1 + 1)) * T;
    const wantScale = clampz(Math.min((cv.width * 0.72) / rw, (cv.height * 0.72) / rh), MINZ, Math.min(MAXZ, 2.2));
    return { scale: wantScale, panX: cv.width * 0.5 - cx * wantScale, panY: cv.height * 0.5 - cy * wantScale };
  }

  // Canvas helper (extracted from world.js): draw room nameplates (2+ rooms) + active room scope highlight/dim.
  function drawRoomFocus(ctx, station, geo, T, scale, focusRoomId) {
    if (!ctx || !station || !geo || !geo.zones || !station.rooms) return;
    const rs = station.rooms().filter(r => r && r.id && r.kind !== 'corridor');
    if (!rs || rs.length < 2) return;
    const ph = (typeof getComputedStyle !== 'undefined' && typeof document !== 'undefined' && document.body)
      ? (getComputedStyle(document.body).getPropertyValue('--ph').trim() || '#e8a63e') : '#e8a63e';
    ctx.save();
    for (const r of rs) {
      const z = geo.zones[r.id];
      if (!z) continue;
      const x = z.x1 * T, y = z.y1 * T, w = (z.x2 - z.x1 + 1) * T, h = (z.y2 - z.y1 + 1) * T;
      const isFocus = focusRoomId && r.id === focusRoomId;
      if (focusRoomId && !isFocus) {
        ctx.fillStyle = 'rgba(4, 6, 10, 0.36)';
        ctx.fillRect(x, y, w, h);
      }
      if (isFocus) {
        ctx.strokeStyle = ph;
        ctx.lineWidth = Math.max(1.5, 2 / (scale || 1));
        ctx.strokeRect(x + 1, y + 1, w - 2, h - 2);
      }
      const label = String(r.name || r.id).toUpperCase();
      const px = Math.max(10, Math.round(13 / Math.max(0.65, scale || 1)));
      ctx.font = px + 'px VT323, monospace';
      const tw = ctx.measureText(label).width + 12, th = px + 6;
      const lx = x + w * 0.5 - tw * 0.5, ly = y - th - 4;
      ctx.fillStyle = isFocus ? 'rgba(10, 12, 18, 0.92)' : 'rgba(8, 10, 14, 0.72)';
      ctx.fillRect(lx, ly, tw, th);
      ctx.strokeStyle = isFocus ? ph : 'rgba(255, 255, 255, 0.22)';
      ctx.lineWidth = 1 / Math.max(0.65, scale || 1);
      ctx.strokeRect(lx, ly, tw, th);
      ctx.fillStyle = isFocus ? ph : 'rgba(235, 228, 212, 0.78)';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(label, x + w * 0.5, ly + th * 0.52);
    }
    ctx.restore();
  }

  // Helper (extracted from world.js): stamp/clear walk-up conveyor bay tracking on hero + crew bodies.
  function markConveyorRun(p, agent, crew, active) {
    if (!p || !p.agentId) return;
    const dock = active ? (p.dockId || null) : null;
    if (agent && p.agentId === agent.id) { agent.taskViaConveyor = !!active; agent.conveyorDockId = dock; }
    const cb = Array.isArray(crew) ? crew.find(x => x && x.agentId === p.agentId) : null;
    if (cb) { cb.taskViaConveyor = !!active; cb.conveyorDockId = dock; }
  }

  function currentStation() {
    if (hooks.station) return hooks.station();
    return (typeof App !== 'undefined' && App.station) ? App.station() : null;
  }

  function watchStation() {
    const st = currentStation();
    if (st === watchedStation) return;
    if (unsubStation) { try { unsubStation(); } catch (_) {} unsubStation = null; }
    watchedStation = st;
    if (st && typeof st.onChange === 'function') {
      unsubStation = st.onChange(() => { try { sync(); } catch (_) {} });
    }
  }

  function currentAgentIds() {
    if (hooks.agentIds) return hooks.agentIds();
    if (typeof StationUI !== 'undefined' && StationUI.h && Array.isArray(StationUI.h.present)) {
      return StationUI.h.present.map(a => a && a.id).filter(Boolean);
    }
    return [];
  }

  function rooms() {
    return listRooms(currentStation(), currentAgentIds());
  }

  function activeRoomId() {
    return activeRoom;
  }

  function activeRoomObj() {
    if (!activeRoom) return null;
    return rooms().find(r => r.id === activeRoom) || null;
  }

  function matchesWorkstream(w) {
    if (!activeRoom) return true;
    const rs = rooms();
    const validRooms = new Set(rs.map(r => r.id));
    const cur = rs.find(r => r.id === activeRoom);
    if (!cur) return true;
    return belongsToRoom(w, activeRoom, {
      validRooms,
      roomCrewIds: new Set(cur.crewIds),
      groupMembersOf: typeof GroupChat !== 'undefined' ? GroupChat.membersOf : null
    });
  }

  function applyCrewFilter(rs) {
    if (typeof document === 'undefined') return;
    const ul = document.getElementById('crew');
    if (!ul) return;
    const cur = activeRoom ? rs.find(r => r.id === activeRoom) : null;
    const inRoom = cur ? new Set(cur.crewIds) : null;
    const rows = ul.querySelectorAll('.crew-row[data-agent-id]');
    rows.forEach(row => {
      const aid = row.dataset.agentId;
      if (!inRoom) {
        row.hidden = false;
        row.removeAttribute('data-rs-overseer');
        const tag = row.querySelector('.rs-ovr-tag');
        if (tag) tag.remove();
        return;
      }
      const isMember = inRoom.has(aid);
      const isStationOverseer = aid === 'agent' && !isMember;
      row.hidden = !(isMember || isStationOverseer);
      if (isStationOverseer) {
        row.setAttribute('data-rs-overseer', '1');
        if (!row.querySelector('.rs-ovr-tag')) {
          const badge = document.createElement('span');
          badge.className = 'rs-ovr-tag';
          badge.textContent = 'OVERSEER';
          // Seat inside .crew-main (below .crew-name) so .crew-name's single-line max-height never clips it
          const main = row.querySelector('.crew-main') || row;
          main.appendChild(badge);
        }
      } else {
        row.removeAttribute('data-rs-overseer');
        const tag = row.querySelector('.rs-ovr-tag');
        if (tag) tag.remove();
      }
    });
  }

  function renderBar(rs) {
    if (typeof document === 'undefined') return;
    const bar = document.getElementById('room-scope-bar');
    if (!bar) return;
    // Day-1 beginner law: hide the room strip completely on a 1-room station
    if (rs.length < 2) {
      bar.hidden = true;
      lastSig = '';
      if (activeRoom) { activeRoom = null; }
      return;
    }
    bar.hidden = false;
    const sig = (activeRoom || '*') + '|' + rs.map(r => r.id + ':' + r.name + ':' + r.crewIds.length).join(',');
    if (sig === lastSig) return;
    lastSig = sig;
    bar.innerHTML = '<button type="button" class="rs-pill' + (!activeRoom ? ' on' : '') + '" role="tab" aria-selected="' + (!activeRoom) + '" data-room-id="">ALL</button>'
      + rs.map(r => '<button type="button" class="rs-pill' + (activeRoom === r.id ? ' on' : '') + '" role="tab" aria-selected="' + (activeRoom === r.id) + '" data-room-id="' + esc(r.id) + '">'
        + '<span class="rs-pname">' + esc(r.name) + '</span>'
        + (r.crewIds.length ? '<span class="rs-pcnt">' + r.crewIds.length + '</span>' : '')
        + '</button>').join('');
    bar.querySelectorAll('.rs-pill').forEach(btn => {
      btn.onclick = () => {
        if (typeof SFX !== 'undefined' && SFX.click) SFX.click();
        setRoom(btn.dataset.roomId || null, { pan: true });
      };
    });
  }

  function sync() {
    watchStation();
    const rs = rooms();
    if (activeRoom && !rs.some(r => r.id === activeRoom)) activeRoom = null;
    renderBar(rs);
    applyCrewFilter(rs);
    if (typeof World !== 'undefined' && World.setFocusRoom) World.setFocusRoom(activeRoom, { pan: false });
  }

  function setRoom(roomId, opts) {
    opts = opts || {};
    watchStation();
    const rs = rooms();
    const next = roomId && rs.some(r => r.id === roomId) ? String(roomId) : null;
    const changed = next !== activeRoom;
    activeRoom = next;
    // Clear single-agent filter when switching to a room that agent doesn't live in
    if (next && hooks.getAgentFilter && hooks.clearAgentFilter) {
      const af = hooks.getAgentFilter();
      const cur = rs.find(r => r.id === next);
      if (af && cur && !cur.crewIds.includes(af) && af !== 'agent') hooks.clearAgentFilter();
    }
    renderBar(rs);
    applyCrewFilter(rs);
    if (typeof StationUI !== 'undefined' && StationUI.refreshCrew) StationUI.refreshCrew();
    if (typeof World !== 'undefined' && World.setFocusRoom) World.setFocusRoom(activeRoom, { pan: opts.pan !== false });
    if (hooks.renderRail) hooks.renderRail();
    if (typeof window !== 'undefined') window.dispatchEvent(new Event('resize'));
    if (changed && typeof U !== 'undefined' && U.bus) U.bus.emit('room.scope', { roomId: activeRoom });
    return activeRoom;
  }

  function preferredAgentForActiveRoom() {
    const cur = activeRoomObj();
    if (!cur || !cur.crewIds.length) return null;
    const spec = cur.crewIds.find(id => id !== 'agent');
    return spec || cur.crewIds[0];
  }

  // Helper (extracted from app.js): create or bind a new workstream respecting active room scope + agent filter.
  function startWorkstream(Workstreams, agents, railAgentFilter) {
    const f = (railAgentFilter && agents && agents.has(railAgentFilter)) ? railAgentFilter : preferredAgentForActiveRoom();
    let ws = activeRoom ? Workstreams.create(null, { agentId: f || 'agent', roomId: activeRoom }) : Workstreams.startSession();
    if (f && ws && (ws.agentId || 'agent') !== f && (ws.id === Workstreams.generalId() || !Workstreams.setAgent(ws.id, f))) {
      ws = Workstreams.create(null, { agentId: f, roomId: activeRoom || null });
    }
    return { ws, focusId: f };
  }

  function observeCrewDom() {
    if (typeof document === 'undefined' || typeof MutationObserver === 'undefined' || crewObs) return;
    const ul = document.getElementById('crew');
    if (!ul) return;
    crewObs = new MutationObserver(() => {
      if (activeRoom) applyCrewFilter(rooms());
    });
    crewObs.observe(ul, { childList: true });
  }

  function wireEscapeReset() {
    if (typeof document === 'undefined') return;
    document.addEventListener('keydown', ev => {
      if (ev.key !== 'Escape' || !activeRoom || ev.defaultPrevented) return;
      const ae = document.activeElement;
      if (ae && /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName)) return;
      if (typeof Build !== 'undefined' && Build.isOpen && Build.isOpen()) return;
      if (document.querySelector('.term.open, .modal.open, .ov.open, #desk-screen.open')) return;
      setRoom(null, { pan: true });
    });
  }

  function init(h) {
    if (h) hooks = Object.assign(hooks, h);
    if (h && h.world && typeof h.world.setOnRoomClick === 'function') {
      h.world.setOnRoomClick(rid => setRoom(rid, { pan: true }));
    }
    if (wired) { sync(); return; }
    wired = true;
    if (typeof U !== 'undefined' && U.bus) {
      for (const ev of ['station.changed', 'build.exit', 'roster.changed', 'agent.summoned']) {
        U.bus.on(ev, () => { try { sync(); } catch (_) {} });
      }
    }
    observeCrewDom();
    wireEscapeReset();
    sync();
  }

  function showsAgent(aid) {
    if (!activeRoom || !aid) return true;
    const cur = activeRoomObj();
    if (!cur) return true;
    return cur.crewIds.includes(aid) || aid === 'agent';
  }

  return {
    init, sync, rooms, activeRoomId, activeRoomObj, setRoom, showsAgent,
    roomOfAgent: aid => roomOfAgent(aid, currentStation()),
    preferredAgentForActiveRoom,
    belongsToRoom: matchesWorkstream,
    startWorkstream,
    conveyorApproachTile,
    pickFloorRoom,
    roomCamTarget,
    drawRoomFocus,
    markConveyorRun,
    _roomOfAgent: roomOfAgent,
    _listRooms: listRooms,
    _belongsToRoom: belongsToRoom,
    _reset: () => { activeRoom = null; lastSig = ''; watchedStation = null; if (unsubStation) { try { unsubStation(); } catch (_) {} unsubStation = null; } }
  };
});
