/* STARNET — roomscope.js : Named Room Scoping (organizes crew & conversations by station room).
   Activates the dormant Workstreams `roomId` seam (workstreams.js:245) without breaking single-room
   simplicity, the Overseer hierarchy, or bottom-docked windows:
     • On a 1-room station: the room bar stays hidden (zero Day-1 chrome).
     • On a 2+ room station: clicking a room on the floor or its pill on the CREW rail narrows the
       CREW roster + SESSIONS list to ONLY that room's agents and work, while keeping the Station
       Overseer 1-click pinned at the top with a quiet OVERSEER tag when she lives in another room.
     • Legacy sessions (`roomId == null`) or sessions whose room was deleted stay visible under ALL
       and under their agent's current room — nothing is ever lost.
   Pure helpers are exported for headless node unit tests. */
'use strict';

(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.RoomScope = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  let activeRoom = null;   // null = ALL station rooms; else roomId string
  let hooks = {};          // { station, agents, renderRail, refreshCrew, setFocusRoom, clearAgentFilter, getAgentFilter }
  let lastSig = '';
  let wired = false;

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

  // Pure helper: list rooms in station order with crew membership counts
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

  function currentStation() {
    if (hooks.station) return hooks.station();
    return (typeof App !== 'undefined' && App.station) ? App.station() : null;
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
          const head = row.querySelector('.cc-name, .crew-name') || row;
          head.appendChild(badge);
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
    const esc = s => (typeof U !== 'undefined' && U.esc) ? U.esc(s) : String(s).replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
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
    const rs = rooms();
    if (activeRoom && !rs.some(r => r.id === activeRoom)) activeRoom = null;
    renderBar(rs);
    applyCrewFilter(rs);
    if (typeof World !== 'undefined' && World.setFocusRoom) World.setFocusRoom(activeRoom, { pan: false });
  }

  function setRoom(roomId, opts) {
    opts = opts || {};
    const rs = rooms();
    const next = roomId && rs.some(r => r.id === roomId) ? String(roomId) : null;
    const changed = next !== activeRoom;
    activeRoom = next;
    // If the Commander had narrowed the rail to a single agent who does NOT live in the newly selected room, clear that filter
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
    // Prefer a specialist living in this room over the station Overseer when creating a new room session
    const spec = cur.crewIds.find(id => id !== 'agent');
    return spec || cur.crewIds[0];
  }

  function init(h) {
    if (h) hooks = Object.assign(hooks, h);
    if (wired) { sync(); return; }
    wired = true;
    if (typeof U !== 'undefined' && U.bus) {
      for (const ev of ['station.changed', 'build.exit', 'roster.changed', 'agent.summoned']) {
        U.bus.on(ev, () => { try { sync(); } catch (_) {} });
      }
    }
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
    _roomOfAgent: roomOfAgent,
    _listRooms: listRooms,
    _belongsToRoom: belongsToRoom,
    _reset: () => { activeRoom = null; lastSig = ''; }
  };
});
