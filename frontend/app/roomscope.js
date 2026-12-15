/* STARNET — roomscope.js : Named Room Scoping & Room-Focus Floor Helpers.
   Activates the dormant Workstreams `roomId` seam (workstreams.js:245) without breaking single-room
   simplicity, the Overseer hierarchy, or bottom-docked windows:
     • Single-room stations need no navigation controls.
     • On larger stations, clicking a room on the floor or its nameplate narrows the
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

  // Hit areas come from the rendered plates in world coordinates, including camera zoom.
  const signs = [];
  function signAt(point) {
    const hit = signs.find(s => point.x >= s.x && point.x <= s.x + s.w && point.y >= s.y && point.y <= s.y + s.h);
    return hit?.id;
  }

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
    const bay = dockId ? geo.props.find(p => p.t === 'bay' && p.id === dockId && p.agentId === aid) : fallbackBay;
    if (!bay || bay.deskId) return null;   // the normal desk path seats the agent at a linked workstation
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

  // Floor and hit testing share the same small, zoom-aware plates. Keep
  // an overview quiet and give a connected desk's built-in name priority.
  const deskSigns = [];
  function deskSignAt(point, geo, room) {
    return deskSigns.find(b => b.geo === geo && b.room === room && point.x >= b.x && point.x <= b.x + b.w &&
      point.y >= b.y && (point.y <= b.y + b.h || (point.x >= b.left && point.x < b.right && point.y <= b.top)))?.desk;
  }
  function drawDeskSigns(ctx, geo, T, zoom, room, bodyOf, hover) {
    deskSigns.length = 0;
    if (!geo?.props || !geo.zones) return;
    const obstacles = typeof RoomDisplays !== 'undefined' ? RoomDisplays.obstacles(geo) : geo.props;
    const zone = room && geo.zones[room];
    const overview = !zone && Object.keys(geo.zones).length > 1;
    if (overview && !hover) return;
    const px = 1 / Math.max(.6, zoom), h = 19 * px;
    const overlaps = (x, y, w, b) => x < b.x + b.w && x + w > b.x && y < b.y + b.h && y + h > b.y;
    ctx.save();
    ctx.font = Math.round(16 * px) + 'px VT323, monospace';
    ctx.textBaseline = 'middle'; ctx.textAlign = 'center';
    for (const desk of geo.props) {
      const hot = desk.id === hover;
      if (!desk.agentId || (desk.t !== 'desk' && desk.t !== 'desk2') || (overview && !hot)) continue;
      if (zone && (desk.x < zone.x1 || desk.x > zone.x2 || desk.y < zone.y1 || desk.y > zone.y2)
          && !(typeof FloorRoutes!=='undefined' && FloorRoutes.visibleDesk?.(desk.id))) continue;
      const body = bodyOf(desk.agentId);
      if (!body?.name || body.working || geo.props.some(p => p.deskId === desk.id)) continue;
      // The name is already over this operator's active bay. Retain desk
      // hover, interaction and distant-room labels without a second sign.
      if (!hot && zone && geo.props.some(p => p.t === 'bay' && p.agentId === desk.agentId &&
          p.x >= zone.x1 && p.x <= zone.x2 && p.y >= zone.y1 && p.y <= zone.y2)) continue;
      const name = Array.from(String(body.name).trim().toUpperCase());
      const label = (name.length > 12 ? name.slice(0, 11).join('') + '…' : name.join('')) + (hot ? ' · OPEN DESK' : ' ›');
      const w = ctx.measureText(label).width + 12 * px;
      const cx = (desk.x + desk.w / 2) * T, above = desk.y * T - T - h;
      // If a belt runs straight up the desk, keep the label beside it.
      // Keep its inner edge anchored when the hover label gets wider.
      const gap = T * desk.w / 2 + 2 * px;
      const beside = desk.y * T - h / 2;
      const plate = [[cx - w / 2, above], [cx + gap, above], [cx - gap - w, above],
        [cx + gap, beside], [cx - gap - w, beside]].find(([x,y]) =>
        !(typeof FloorRoutes !== 'undefined' && FloorRoutes.coversRoute?.(x, y, w, h)) &&
        !deskSigns.some(b => overlaps(x, y, w, b)) && !obstacles.some(p => p !== desk &&
          x < (p.x + p.w) * T && x + w > p.x * T && y < (p.y + p.h) * T && y + h > p.y * T - (typeof DisplayProp !== 'undefined' ? DisplayProp.rise(p.t) : 0)));
      if (!plate) continue;
      const [x,y] = plate;
      deskSigns.push({ desk, geo, room, x, y, w, h, left: desk.x * T, right: (desk.x + desk.w) * T, top: desk.y * T });
      ctx.fillStyle = hot ? '#302416' : '#0c1015';
      ctx.fillRect(x, y, w, h);
      ctx.lineWidth = px; ctx.strokeStyle = hot ? '#ffcc78' : '#746141';
      ctx.strokeRect(x, y, w, h);
      ctx.fillStyle = hot ? '#ffe3af' : '#e6c899';
      ctx.fillText(label, x + w / 2, y + h / 2);
    }
    ctx.restore();
  }

  // Label both ends of the paired workstation, leaving the
  // workflow title, counters, belt and shipping pallet unobstructed.
  function drawPortNames(ctx, plates, T, scale) {
    if (scale * T < 18) return;
    ctx.save();
    ctx.font = "7px VT323, monospace";
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    function stamp(p, label) {
      const x = p.x * T + 1, y = (p.y + p.h) * T - 8, w = p.w * T - 2;
      ctx.fillStyle = '#0b1014'; ctx.fillRect(x, y, w, 7);
      ctx.fillStyle = '#675a45'; ctx.fillRect(x, y, w, .5);
      ctx.fillStyle = '#ffe0a2'; ctx.fillText(label, x + w / 2, y + 3.5, w - 1);
    }
    for (const plate of plates) {
      if (!plate.linked || !plate.exit) continue;
      stamp(plate.ip, 'INBOX');
      stamp(plate.exit, 'OUTBOX');
    }
    ctx.restore();
  }
  function inboxSignAt(plates, point) {
    return plates.find(({ linked, box }) => linked && box && point.x >= box.x && point.x < box.x + box.w &&
      point.y >= box.y && point.y < box.y + box.h)?.ip;
  }

  // Reuse the INBOX plate's collision and hover layout. Its title comes
  // from the named intake, its counters only from a real server reading.
  function directIntake(plan, geo, id) {
    const l = plan?.lines?.find(l => l.intakes?.length === 1 && l.intakes[0] === id);
    if (l?.name && l.outboxes?.length === 1 && l.stages > 0 && l.propIds?.length === l.stages + 2 &&
        geo?.props?.filter(p => p.t === 'bay' && l.propIds.includes(p.id) && p.agentId && p.brief && p.role === 'GENERALIST').length === l.stages) return true;
    return (typeof Workstation !== 'undefined' && Workstation.single(plan, geo, id)) ||
      (typeof CrewJob !== 'undefined' && CrewJob.manual(plan, geo, id));
  }
  // VT323 draws the ellipsis glyph as a bar. Reserve three literal dots and
  // keep whole words when possible, even when the room or strip narrows.
  function fitLabel(title, fits, cap = Infinity) {
    const chars = Array.from(title);
    if (chars.length <= cap && fits(title)) return title;
    let low = 0, high = Math.min(cap - 3, chars.length - 1);
    while (low < high) {
      const mid = Math.ceil((low + high) / 2);
      if (fits(chars.slice(0, mid).join('').trimEnd() + '...')) low = mid;
      else high = mid - 1;
    }
    if (!low) return '';
    const prefix = chars.slice(0, low).join('');
    const whole = chars[low] === ' ' ? prefix : prefix.replace(/\s+\S*$/, '');
    return whole.trimEnd() + '...';
  }
  let labelMeasure;
  function fitLine(label,full) {
    const width=label.clientWidth;
    if (!width) { label.textContent = full; return; }
    labelMeasure ||= document.createElement('canvas').getContext('2d');
    const style = getComputedStyle(label);
    labelMeasure.font = style.fontWeight+' '+style.fontSize+' '+style.fontFamily;
    const tracking = parseFloat(style.letterSpacing) || 0;
    label.textContent = fitLabel(full, text =>
      labelMeasure.measureText(text).width + tracking * text.length <= width - 1);
  }
  function inboxPlate(name, stats, lines, room, measure, linked) {
    const title = String(name || '').trim().replace(/\s+/g, ' ').toUpperCase();
    if (!title || !room) return lines;
    const idle = stats && stats.runs === 0 && stats.shipped === 0 && !stats.shippedAtLeast &&
      !stats.tests && !stats.failed && !stats.unfinished;
    const compact = linked && stats && !stats.shipped && !stats.shippedAtLeast && !stats.tests && !stats.failed && !stats.unfinished;
    const suffix = lines && !idle ? ' · ' + (compact ? stats.runs + (stats.runs === 1 ? ' RUN' : ' RUNS') : lines[0]) : '';
    const label = fitLabel(title, text => measure(text + suffix) + 6 <= room.w, 24);
    if (!label) return lines;
    const text = label + suffix;
    return [text, lines ? lines[1] : '', lines ? (compact ? lines[0] : lines[2]) : title];
  }

  // A temporary locator, not run status. Match the actual props of the chosen workflow.
  let locator = null;
  function showLine(line, watching) {
    const st = currentStation();
    if (line?.route && typeof FloorRoutes!=='undefined') return FloorRoutes.focus(line);
    const inbox = st && line && st.propById(line.intakeId);
    if (!inbox || typeof World === 'undefined') return false;
    const room = st.roomAt(inbox.x, inbox.y);
    if (!room) return false;
    if (rooms().length > 1) setRoom(room, { pan: true });
    if (typeof WorkflowsWindow !== 'undefined' && WorkflowsWindow.stripOpen?.()) World.frameReviewRoom?.(room);
    else if (rooms().length === 1 && World.frameReviewRoom) World.frameReviewRoom(room);
    if (watching && (line.steps.length > 1 || line.steps.some(s => s.workstation))) { locator = null; return true; }
    const ids = new Map([[inbox.id, 'INBOX']]);
    for (const s of line.steps) {
      const name = s.agentId && typeof App !== 'undefined' && App.agentName && App.agentName(s.agentId);
      ids.set(s.id, s.workstation ? (name || 'WORKSTATION').toUpperCase() : name && name.length <= 9 ? 'BAY · ' + name.toUpperCase() : 'BAY ' + s.n);
    }
    for (const id of line.outboxes) ids.set(id, 'OUTBOX');
    const selection = locator = { st, ids };
    setTimeout(() => {
      if (locator !== selection) return;
      locator = null;
      if (World.setFocusRoom) World.setFocusRoom(activeRoom, { pan: false });
    }, 6500);
    return true;
  }
  function drawLocator(ctx, station, geo, T, scale) {
    if (typeof CrewJob !== 'undefined') CrewJob.drawTeamPreview(ctx, station, geo, T, scale);
    if (!locator || locator.st !== station || !geo || !geo.props) return;
    ctx.save();
    const pixel = 1 / Math.max(0.5, scale || 1);
    ctx.font = Math.round(15 * pixel) + 'px VT323, monospace';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (const p of geo.props) {
      const text = locator.ids.get(p.id);
      if (!text) continue;
      const x = p.x * T, y = p.y * T, w = (p.w || 1) * T, h = (p.deskId ? 2 : p.h || 1) * T;
      const width = ctx.measureText(text).width + 10 * pixel, mid = x + w / 2;
      ctx.strokeStyle = '#ffd98a'; ctx.lineWidth = 2 * pixel;
      ctx.strokeRect(x - 2 * pixel, y - 2 * pixel, w + 4 * pixel, h + 4 * pixel);
      if (p.deskId) continue;   // the workstation already wears its operator’s live name
      ctx.fillStyle = '#101319'; ctx.fillRect(mid - width / 2, y + h - 17 * pixel, width, 17 * pixel);
      ctx.fillStyle = '#ffd98a'; ctx.fillText(text, mid, y + h - 8 * pixel);
    }
    ctx.restore();
  }

  function bayLinkOrigin(geo, T, link) {
    const bay = geo && geo.props && geo.props.find(p => p.t === 'bay' && p.id === link.fromBayId);
    if (!bay || bay.deskId || bay.agentId !== link.toId) return null;
    return { px: (bay.x + (bay.w || 1) / 2) * T, py: (bay.y + (bay.h || 1) / 2) * T };
  }

  // Canvas helper (extracted from world.js): draw room nameplates (2+ rooms) + active room scope highlight/dim.
  function drawRoomFocus(ctx, station, geo, T, scale, focusRoomId) {
    signs.length = 0;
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
      if (focusRoomId && !isFocus && !(typeof FloorRoutes!=='undefined' && FloorRoutes.visibleRoom?.(r.id))) {
        ctx.fillStyle = 'rgba(4, 6, 10, 0.36)';
        ctx.fillRect(x, y, w, h);
      }
      if (isFocus) {
        ctx.strokeStyle = ph;
        ctx.lineWidth = Math.max(1.5, 2 / (scale || 1));
        const len = Math.min(T * .65, w * .15, h * .15);
        ctx.beginPath();
        for (const dx of [1, -1]) for (const dy of [1, -1]) {
          const ax = x + (dx === 1 ? 1 : w - 1), ay = y + (dy === 1 ? 1 : h - 1);
          ctx.moveTo(ax + len * dx, ay); ctx.lineTo(ax, ay); ctx.lineTo(ax, ay + len * dy);
        }
        ctx.stroke();
      }
      const label = String(r.name || r.id).toUpperCase();
      const px = Math.max(10, Math.round(13 / Math.max(0.65, scale || 1)));
      ctx.font = px + 'px VT323, monospace';
      const tw = ctx.measureText(label).width + 12, th = px + 6;
      const routes = typeof FloorRoutes !== 'undefined' && FloorRoutes;
      const {lx,ly} = typeof DisplayProp !== 'undefined' ? DisplayProp.plate(
        typeof RoomDisplays !== 'undefined' ? RoomDisplays.obstacles(geo) : geo.props,x,y,w,tw,th,routes) : {
        lx:[x+(w-tw)/2,x+w-tw-4,x+4].find(left=>!routes?.coversRoute?.(left,y-th-4,tw,th)) ?? x+(w-tw)/2, ly:y-th-4
      };
      const plate = { id: r.id, x: lx, y: ly, w: tw, h: th };
      signs.push(plate);
      routes?.reserveRoom?.(plate);
      ctx.fillStyle = isFocus ? 'rgba(10, 12, 18, 0.92)' : 'rgba(8, 10, 14, 0.72)';
      ctx.fillRect(lx, ly, tw, th);
      ctx.strokeStyle = isFocus ? ph : 'rgba(255, 255, 255, 0.22)';
      ctx.lineWidth = 1 / Math.max(0.65, scale || 1);
      ctx.strokeRect(lx, ly, tw, th);
      ctx.fillStyle = isFocus ? ph : 'rgba(235, 228, 212, 0.78)';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(label, lx + tw * 0.5, ly + th * 0.52);
    }
    ctx.restore();
  }

  // Helper (extracted from world.js): stamp/clear walk-up conveyor bay tracking on hero + crew bodies.
  function markConveyorRun(p, agent, crew, active, links) {
    if (!p || !p.agentId) return;
    const dock = active ? (p.dockId || null) : null;
    active = !!dock;
    if (dock && links && !/^wf_[0-9a-f]{24}_d[0-5]$/.test(dock)) {
      const now = performance.now();
      links.push({ fromBayId: dock, toId: p.agentId, t0: now, tEnd: now + 900, endCol: '#e8a63e' });
    }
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
    signs.length = 0;
    if (st && typeof st.onChange === 'function') {
      unsubStation = st.onChange(() => { signs.length = 0; try { sync(); } catch (_) {} });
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

  function matchesWorkstream(w,strictRoom=false) {
    if (!activeRoom) return true;
    // An explicit click on the pinned overseer opens their station-wide chats without losing the room.
    if (strictRoom!==true && hooks.getAgentFilter && hooks.getAgentFilter() === 'agent') return true;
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

  // The map is the room picker. A single keyboard stop offers the same rooms without
  // a second permanent directory. Leave the native selection intact during ordinary rail refreshes.
  function renderNavigation(rs) {
    if (typeof document === 'undefined') return;
    const back = document.getElementById('room-back');
    const picker = document.getElementById('room-picker');
    if (!back || !picker) return;
    back.hidden = !activeRoom;
    picker.hidden = rs.length < 2;
    const sig = JSON.stringify(rs.map(r => [r.id, r.name]));
    if (sig !== lastSig) {
      lastSig = sig;
      picker.replaceChildren(new Option('All rooms', ''), ...rs.map(r => new Option(r.name, r.id)));
      picker.onchange = () => setRoom(picker.value || null, { pan: true });
      back.onclick = () => setRoom(null, { pan: true });
    }
    if (picker.value !== (activeRoom || '')) picker.value = activeRoom || '';
  }

  let lastFocus = null;
  function sync() {
    watchStation();
    const rs = rooms();
    if (activeRoom && (rs.length < 2 || !rs.some(r => r.id === activeRoom))) activeRoom = null;
    renderNavigation(rs);
    applyCrewFilter(rs);
    if (typeof World !== 'undefined' && World.setFocusRoom && lastFocus !== activeRoom) { lastFocus = activeRoom; World.setFocusRoom(activeRoom, { pan: false }); }
  }

  function setRoom(roomId, opts) {
    opts = opts || {};
    watchStation();
    const rs = rooms();
    const next = roomId && rs.length > 1 && rs.some(r => r.id === roomId) ? String(roomId) : null;
    if (next !== activeRoom) locator = null;
    lastFocus = activeRoom = next;
    // Clear single-agent filter when switching to a room that agent doesn't live in
    if (next && hooks.getAgentFilter && hooks.clearAgentFilter) {
      const af = hooks.getAgentFilter();
      const cur = rs.find(r => r.id === next);
      if (af && cur && !cur.crewIds.includes(af)) hooks.clearAgentFilter();
    }
    renderNavigation(rs);
    applyCrewFilter(rs);
    if (typeof StationUI !== 'undefined' && StationUI.refreshCrew) StationUI.refreshCrew();
    if (typeof World !== 'undefined' && World.setFocusRoom) World.setFocusRoom(activeRoom, { pan: opts.pan !== false });
    if (hooks.renderRail) hooks.renderRail();
    if (typeof WorkflowsWindow !== 'undefined') WorkflowsWindow.roomChanged?.();
    if (typeof window !== 'undefined') window.dispatchEvent(new Event('resize'));
    return activeRoom;
  }

  function preferredAgentForActiveRoom() {
    const cur = activeRoomObj();
    if (!cur || !cur.crewIds.length) return null;
    const spec = cur.crewIds.find(id => id !== 'agent');
    return spec || cur.crewIds[0];
  }

  function sessionOptions(filter) {
    if (!activeRoom) return {};
    return { roomId: activeRoom, agentId: filter || preferredAgentForActiveRoom() || 'agent' };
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
    belongsToRoom: w=>matchesWorkstream(w), strictlyInRoom: w=>matchesWorkstream(w,true),
    sessionOptions,
    conveyorApproachTile,
    pickFloorRoom,
    roomCamTarget,
    drawRoomFocus, signAt, drawDeskSigns, deskSignAt, drawPortNames, inboxSignAt, drawLocator, showLine, bayLinkOrigin, inboxPlate, fitLabel, fitLine, directIntake,
    markConveyorRun,
    _roomOfAgent: roomOfAgent,
    _listRooms: listRooms,
    _belongsToRoom: belongsToRoom,
    _reset: () => { deskSigns.length = signs.length = 0; locator = lastFocus = activeRoom = null; lastSig = ''; watchedStation = null; if (unsubStation) { try { unsubStation(); } catch (_) {} unsubStation = null; } }
  };
});
