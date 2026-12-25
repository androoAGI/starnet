/* STARNET — roomscope.js : Named Room Scoping & Room-Focus Floor Helpers.
   Activates the dormant Workstreams `roomId` seam (workstreams.js:245) without breaking single-room
   simplicity, the Overseer hierarchy, or bottom-docked windows:
     • Single-room stations need no navigation controls.
     • On larger stations, clicking a room on the floor or its nameplate narrows the
       CREW roster + SESSIONS list to ONLY that room's agents and work, while keeping the Station
       Overseer pinned at the top when their desk is in another room.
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

  // A module stays a separate building part. The room a person sees is the
  // connected component of open floor, using exactly the renderer's wall test.
  const layouts = new WeakMap();
  function hasCustomName(st,r,name=r.name) {
    const kind=st.ROOM_KINDS?.[r.kind]?.label;
    return !!name && !(kind && name.startsWith(kind+'-') && /^\d+$/.test(name.slice(kind.length+1)));
  }
  function layout(st, projection) {
    if (!st?.rooms) return null;
    const seq = st.getSeq?.(), cached = layouts.get(st);
    if (seq != null && cached?.seq === seq) return cached;
    const modules = st.rooms().filter(r => r?.id && r.kind !== 'corridor');
    const geo = modules.length > 1 && (projection?.doorDefs ? projection : st.projectGeometry?.());
    const byId = new Map(modules.map(r => [r.id, {id:r.id, memberIds:[r.id]}]));
    if (geo?.doorDefs?.length) {
      const baker = typeof StationBake !== 'undefined' ? StationBake :
        typeof module !== 'undefined' && module.exports ? require('./stationbake.js') : null;
      const open = new Set(baker?.seamOpenJoins?.(geo));
      const at = (x,y) => byId.get(geo.zoneGrid[geo.idx(x,y)]);
      for (const [x,y,u,v] of geo.doorDefs) {
        const a = at(x,y), b = at(u,v);
        if (!a || !b || a === b || !open.has(x+','+y+','+(u>x?'e':'s'))) continue;
        const [keep, drop] = a.memberIds.length >= b.memberIds.length ? [a,b] : [b,a];
        for (const id of drop.memberIds) { byId.set(id,keep); keep.memberIds.push(id); }
      }
    }
    const groups = [], spawn = st.spawnRoomId?.();
    // Prefer an existing human name over HAB-34, independent of drawing order.
    // Never write the display name into every section: detaching restores its own name.
    for (const r of modules) {
      const g = byId.get(r.id);
      if (!g.primary) { g.primary=r; groups.push(g); }
      if (!g.named && hasCustomName(st,r)) g.named=r;
      if (r.id===spawn) g.primary=r;
    }
    for (const g of groups) {
      g.id=g.primary.id;
      g.title=g.named || g.primary;
      g.name=String(g.title.name || g.id).trim() || String(g.id);
    }
    const result={seq, byId, groups};
    if (seq!=null) layouts.set(st,result);
    return result;
  }
  function displayId(id, st=currentStation()) {
    return id && (layout(st)?.byId.get(id)?.id || id);
  }
  function nameRecord(st,id) {
    return layout(st)?.byId.get(id)?.title || st.roomById(id);
  }
  // Layout and Crew use the same open-floor groups. A section keeps its own
  // coordinates and stored name for edits and when the floor is split again.
  function roomInfo(st,id) {
    const plan=layout(st), group=plan?.byId.get(id), sections=group?.memberIds.length || 0;
    return { rooms:plan?.groups.length || 0, name:group?.name, sections,
      shared:sections>1 ? sections+' connected sections share this name and Crew. Separate them with a hallway for different names.' : '' };
  }
  function rename(st, id, value) {
    const target=nameRecord(st,id), name=String(value || '').trim();
    if (!target) return {ok:false,msg:'That room no longer exists.'};
    if (!name || name.length>24 || /[\x00-\x1F\x7F]/.test(name)) return {ok:false,msg:'Use a room name of 1 to 24 characters.'};
    if (target.name===name) return {ok:true};
    if (st.rooms().some(r=>r.id!==target.id && r.kind!=='corridor' && String(r.name).trim().toUpperCase()===name.toUpperCase()))
      return {ok:false,msg:'Another room already has that name.'};
    const group=layout(st)?.byId.get(id);
    if (group && !hasCustomName(st,target,name) && (group.primary.id!==target.id ||
        st.rooms().some(r=>r.id!==target.id && group.memberIds.includes(r.id) && hasCustomName(st,r))))
      return {ok:false,msg:'Choose a custom name. A section number would hide this shared name.'};
    return st.renameRoom(target.id,name);
  }

  // Crew and session membership are display concerns. Physical desk, tool
  // access, placement and persisted room IDs still belong to the original module.
  function listRooms(station, agentIds) {
    const plan=layout(station);
    if (!plan) return [];
    const spawn=station.spawnRoomId?.();
    const home=new Map(plan.groups.map(g=>[g,[]]));
    const crews=new Map(plan.groups.map(g=>[g,new Set()]));
    const stations=station.props?.().filter(p=>p.t==='bay' && p.agentId) || [];
    for (const aid of agentIds || []) {
      const group=plan.byId.get(roomOfAgent(aid,station) || spawn);
      home.get(group)?.push(aid);
      crews.get(group)?.add(aid);
      for (const p of stations) if (p.agentId===aid)
        crews.get(plan.byId.get(station.roomAt?.(p.x,p.y)))?.add(aid);
    }
    return plan.groups.map(g=>({id:g.id, name:g.name, isMain:g.id===spawn,
      memberIds:g.memberIds.slice(), crewIds:[...crews.get(g)], homeCrewIds:home.get(g)}));
  }

  // All Rooms can show an operator on many lines. Placement defaults still follow the home desk.
  function preferredRoomForAgent(rooms, aid) {
    return rooms.find(r => r.homeCrewIds?.includes(aid)) || rooms.find(r => r.crewIds?.includes(aid));
  }

  // Each action applies to the listed equipment and named recipient only.
  // The station tracks the exact devices, even when this room has several sections.
  function addEquipment(dialog,st,id,choices,focus) {
    const panel=document.createElement('section');
    panel.className='rs-equipment';
    panel.setAttribute('aria-label','Shared equipment');
    const write=(parent,tag,text)=>{
      const n=document.createElement(tag);
      n.textContent=text;
      parent.appendChild(n);
      return n;
    };
    const nameOf=aid=>typeof App!=='undefined' && App.agentName?.(aid) || aid;
    const friendly=aid=>{
      const name=nameOf(aid);
      return currentAgentIds().some(id=>id!==aid && nameOf(id)===name)?name+' ('+aid+')':name;
    };
    const h=write(panel,'h2',focus?'Use the room’s Web dish?':'Shared equipment');
    if(focus) {
      h.id='rs-equipment-title';
      dialog.setAttribute('aria-labelledby',h.id);
    }
    write(panel,'p','Includes scheduled jobs. Sharing ends if the room splits.');
    const error=write(panel,'div','');
    error.setAttribute('role','alert'); error.hidden=true;
    for(const [kind,title,desc] of [['dish','Web','Search and browse online.'],
      ['studio','Images','Create or inspect. May use credits.']]) {
      const options=choices.filter(o=>o.kind===kind);
      if(!options.length) continue;
      const group=document.createElement('div');
      group.className='rs-device';
      const heading=write(group,'p','');
      write(heading,'b',title);
      write(heading,'span','· '+desc);
      for(const option of options) {
        const row=document.createElement('div');
        const name=friendly(option.agentId);
        const multiple=options.some(o=>o!==option && o.agentId===option.agentId);
        const seats=option.count>1?' · '+option.count+' seats':multiple?' · 1 seat':'';
        write(row,'strong',name+seats+(option.shared?' ✓':''));
        const label=option.shared?'Stop sharing':'Share '+title;
        const action=write(row,'button',label);
        action.type='button';
        action.setAttribute('aria-label',option.shared?'Stop sharing '+title+' with '+name:label+' with '+name);
        const index=options.indexOf(option)+panel.querySelectorAll('button').length;
        action.onclick=()=>{
          const result=st===currentStation() && name===friendly(option.agentId) && st.setEquipmentSharing(option,!option.shared);
          if(!result?.ok) {
            error.textContent=result?.msg || 'The crew changed. Reopen this room.';
            error.hidden=false; return;
          }
          if(focus) {dialog.close();return;}
          // A tool action never submits a pending rename. Re-read the real settings
          // so each subsequent approval has its own current floor review.
          const next=st.equipmentChoices(id);
          panel.remove();
          addEquipment(dialog,st,id,next);
          const status=dialog.querySelector('.rs-equipment [role="alert"]');
          status.hidden=false;
          status.textContent=option.shared?'Stopped sharing '+title+' with '+name+'.':title+' sharing on for '+name+'.';
          const actions=dialog.querySelectorAll('.rs-equipment button');
          actions[index]?.focus();
        };
        group.appendChild(row);
      }
      panel.appendChild(group);
    }
    write(panel,'small',focus?'Other permissions stay the same.':'Computers, files, terminals and accounts stay local. Agent permissions still apply.');
    if(focus) {
      const close=write(panel,'button','Cancel');
      close.type='button'; close.onclick=()=>dialog.close();
    }
    dialog.appendChild(panel);
    dialog.classList.add('rs-with-tools');
  }
  function reviewWebFor(aid,dockId) {
    const st=currentStation(), review=st?.webSharingFor?.(aid,dockId);
    return !!(review && editRoom(review.roomId,review));
  }
  function editRoom(id,focus) {
    const st=currentStation(), owner=st && nameRecord(st,id);
    if (!owner || typeof document==='undefined' || document.getElementById('rs-rename')) return;
    const choices=(st.equipmentChoices?.(id,focus?.seatId)||[]).filter(c=>!focus ||
      c.agentId===focus.agentId && c.kind==='dish' && !c.shared);
    if(focus && !choices.length) return false;
    const before=owner.name, ownerId=owner.id;
    const dialog=document.createElement('dialog');
    dialog.id='rs-rename';
    dialog.setAttribute('aria-labelledby','rs-rename-title');
    const info=roomInfo(st,id);
    dialog.innerHTML='<form><h2 id="rs-rename-title">Room settings</h2><label for="rs-room-name">'+(info.shared?'Shared room name':'Room name')+'</label>'+
      (info.shared?'<span>'+info.shared+'</span>':'')+
      '<input id="rs-room-name" type="text" maxlength="24" autocomplete="off" spellcheck="false" required>'+
      '<div role="alert" hidden></div><footer><button type="button">Cancel</button><button type="submit">Save name</button></footer></form>';
    const input=dialog.querySelector('input'), error=dialog.querySelector('[role=alert]');
    input.value=before;
    dialog.querySelector('[type=button]').onclick=()=>dialog.close();
    dialog.onclose=()=>dialog.remove();
    dialog.onkeydown=e=>e.stopPropagation();
    dialog.querySelector('form').onsubmit=e=>{
      e.preventDefault();
      const current=st===currentStation() && nameRecord(st,id);
      const result=current?.id===ownerId && current.name===before ? rename(st,id,input.value) :
        {ok:false,msg:'The room changed. Reopen it to edit its name.'};
      if (!result?.ok) {
        error.hidden=false; error.textContent=result?.msg || 'Could not rename this room.';
        input.focus(); input.select(); return;
      }
      dialog.close();
    };
    if(focus) dialog.querySelector('form').remove();
    else if(choices.length) dialog.querySelector('form button[type=button]').textContent='Close';
    if(choices.length) addEquipment(dialog,st,id,choices,focus);
    document.body.appendChild(dialog);
    dialog.showModal();
    if(focus) dialog.querySelector('.rs-equipment button').focus();
    else { input.focus(); input.select(); }
    return true;
  }
  function editSignAt(point) {
    const id=signAt(point);
    if (!id || (id!==activeRoom && layout(currentStation())?.groups.length!==1)) return false;
    editRoom(id);
    return true;
  }

  // Pure helper: does workstream `w` belong in the active `roomId` filter?
  // Uses explicit `w.roomId` when that room still exists; falls back gracefully for legacy/deleted rooms.
  function belongsToRoom(w, roomId, ctx) {
    if (!roomId || !w) return true;
    ctx = ctx || {};
    const valid = ctx.validRooms;
    if (w.roomId && (!valid || valid.has(w.roomId))) return ctx.members ? ctx.members.includes(w.roomId) : w.roomId === roomId;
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

  // Prefer the operator side, then another reachable edge. Never stand
  // diagonally across a wall or silently substitute another agent's dock.
  function conveyorApproachTile(geo, blocked, aid, dockId, fallbackBay, reachable) {
    if (!geo || !geo.props || !aid) return null;
    const bay = dockId ? geo.props.find(p => p.t === 'bay' && p.id === dockId && p.agentId === aid) : fallbackBay;
    if (!bay || bay.deskId) return null;   // paired ports use their existing computer and chair
    const w = bay.w || 1, h = bay.h || 1;
    const sides = [[], [], [], []];
    for (let i = 0; i < w; i++) {
      sides[0].push([bay.x + i, bay.y + h, 'north']);
      sides[2].push([bay.x + w - 1 - i, bay.y - 1, 'south']);
    }
    for (let i = 0; i < h; i++) {
      sides[1].push([bay.x - 1, bay.y + i, 'east']);
      sides[3].push([bay.x + w, bay.y + h - 1 - i, 'west']);
    }
    for (const offset of [0, 1, 3, 2]) {
      for (const [x, y, face] of sides[((bay.r || 0) + offset) & 3]) {
        if (geo.walkable(x, y, blocked) && (!reachable || reachable(x, y))) return { x, y, face };
      }
    }
    return null;
  }

  // Pure helper (extracted from world.js): resolve an open-floor canvas click into a room scope target.
  // Returns roomId (focus that room), null (reset to ALL), or undefined (no-op).
  function pickFloorRoom(station, rid, focusRoomId) {
    if (!station || typeof station.rooms !== 'function') return undefined;
    if (layout(station).groups.length < 2) return undefined;
    const rm = rid && typeof station.roomById === 'function' ? station.roomById(rid) : null;
    if (rid && rm && rm.kind !== 'corridor') return displayId(rid,station);
    if (!rid && focusRoomId) return null;
    return undefined;
  }

  // Pure helper (extracted from world.js): compute smooth camera lerp target for a focused room.
  function roomCamTarget(geo, cv, T, clampz, MINZ, MAXZ, focusRoomId) {
    if (!focusRoomId || !geo || !cv || !geo.zones) return null;
    const z = roomBounds(geo,focusRoomId);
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
  // A sign that says an agent waits on you keeps its place. Its agent's name goes
  // beside it, close above it, or beside the agent on the floor it stands on.
  function besideWait(s, w, h, gap) {
    const mid = s.x + s.w / 2, level = s.y + (s.h - h) / 2, floor = s.y + s.h + 8;
    return [[s.x + s.w + gap, level], [s.x - gap - w, level], [mid - w / 2, s.y - gap - h],
      [mid + 9, floor], [mid - 9 - w, floor]];
  }
  // The same for the name shown while you point at the agent, in the view's own pixels.
  function hoverSpot(s, w, h, { k, x, y, right }) {
    const [beside, left] = besideWait({ x: s.x * k + x, y: s.y * k + y, w: s.w * k, h: s.h * k }, w, h, 3);
    return beside[0] + w > right - 4 && left[0] >= 4 ? left : beside;
  }
  function drawDeskSigns(ctx, geo, T, zoom, room, bodyOf, hover, waits) {
    deskSigns.length = 0;
    if (!geo?.props || !geo.zones) return;
    const obstacles = typeof RoomDisplays !== 'undefined' ? RoomDisplays.obstacles(geo) : geo.props;
    const plan=layout(currentStation());
    const zone = room && geo.zones[room];
    const overview = !zone && (plan?.groups.length ?? Object.keys(geo.zones).length) > 1;
    const inRoom = p => plan && geo.zoneGrid && geo.idx ? plan.byId.get(geo.zoneGrid[geo.idx(p.x,p.y)])===plan.byId.get(room) :
      p.x>=zone.x1 && p.x<=zone.x2 && p.y>=zone.y1 && p.y<=zone.y2;
    if (overview && !hover) return;
    const waiting = (waits || []).filter(Boolean), held = signs.concat(waiting);
    const px = 1 / Math.max(.6, zoom), h = 19 * px;
    const overlaps = (x, y, w, b) => x < b.x + b.w && x + w > b.x && y < b.y + b.h && y + h > b.y;
    ctx.save();
    ctx.font = Math.round(16 * px) + 'px VT323, monospace';
    ctx.textBaseline = 'middle'; ctx.textAlign = 'center';
    for (const desk of geo.props) {
      const hot = desk.id === hover;
      if (!desk.agentId || (desk.t !== 'desk' && desk.t !== 'desk2') || (overview && !hot)) continue;
      if (zone && !inRoom(desk)
          && !(typeof FloorRoutes!=='undefined' && FloorRoutes.visibleDesk?.(desk.id))) continue;
      const body = bodyOf(desk.agentId);
      if (!body?.name || body.working || geo.props.some(p => p.deskId === desk.id)) continue;
      // The name is already over this operator's active bay. Retain desk
      // hover, interaction and distant-room labels without a second sign.
      if (!hot && zone && geo.props.some(p => p.t === 'bay' && p.agentId === desk.agentId &&
          inRoom(p))) continue;
      const letters = Array.from(String(body.name).trim().toUpperCase());
      const name = letters.length > 12 ? letters.slice(0, 11).join('') + '…' : letters.join('');
      const label = name + (hot ? ' · OPEN DESK' : ' ›');
      const wide = t => ctx.measureText(t).width + 12 * px, w = wide(label), rest = wide(name + ' ›');
      const cx = (desk.x + desk.w / 2) * T, above = desk.y * T - T - h;
      // If a belt runs straight up the desk, keep the label beside it.
      // Keep its inner edge anchored when the hover label gets wider.
      const gap = T * desk.w / 2 + 2 * px;
      const beside = desk.y * T - h / 2;
      const own = waiting.find(s => s.who === body);
      const places = w => [[cx - w / 2, above], [cx + gap, above], [cx - gap - w, above],
        [cx + gap, beside], [cx - gap - w, beside], ...(own ? besideWait(own, w, h, 2 * px) : [])];
      const clear = keep => places(rest).findIndex(([x,y]) =>
        !(typeof FloorRoutes !== 'undefined' && FloorRoutes.coversRoute?.(x, y, rest, h)) &&
        !deskSigns.some(b => overlaps(x, y, rest, b)) && !keep.some(b => overlaps(x, y, rest, b)) && !obstacles.some(p => p !== desk &&
          x < (p.x + p.w) * T && x + rest > p.x * T && y < (p.y + p.h) * T && y + h > p.y * T - (typeof DisplayProp !== 'undefined' ? DisplayProp.rise(p.t) : 0)));
      // Clear of the room's name too, where there is a place for that. Pointing at the
      // name only widens it where it stands: it never jumps out from under the pointer.
      let spot = clear(held);
      if (spot < 0 && !own) spot = clear(waiting);
      if (spot < 0) continue;
      const [x,y] = places(w)[spot];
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
    // A hand-built sequence with a brief at every connected stop also
    // accepts manual jobs. A role or a missing title does not require a feed.
    if (l?.outboxes?.length === 1 && l.stages > 0 && l.propIds?.length === l.stages + 2) {
      const stops = new Set(geo?.props?.filter(p => p.t === 'bay' && l.propIds.includes(p.id) &&
        p.agentId && p.brief?.trim()).map(p => p.id));
      let dock = l.propIds.find(pid => plan.reachDock?.[pid]);
      if (stops.size === l.stages) while (stops.delete(dock)) {
        const route = plan.dockChains?.[dock];
        if (!route || route.deadEnd) break;
        if (route.outbox) return !stops.size && !route.next?.length;
        if (route.next?.length !== 1) break;
        dock = route.next[0];
      }
    }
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
    // Showing all rooms already shows this one: only the camera goes there. Narrowing Crew here hid the agents of every other room,
    // and nothing widened it again (floorroutes.js frameRoom has the same rule).
    if (activeRoom) setRoom(room, { pan: true });
    if (!activeRoom || typeof WorkflowsWindow !== 'undefined' && WorkflowsWindow.stripOpen?.()) World.frameReviewRoom?.(room);
    if (watching && (line.steps.length > 1 || line.steps.some(s => s.workstation))) { locator = null; return true; }
    const ids = new Map([[inbox.id, 'INBOX']]);
    for (const s of line.steps) {
      const name = s.agentId && typeof App !== 'undefined' && App.agentName && App.agentName(s.agentId);
      ids.set(s.id, s.workstation ? (name || 'WORKSTATION').toUpperCase() : name && name.length <= 9 ? 'STEP · ' + name.toUpperCase() : 'STEP ' + s.n);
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
      if (p.t === 'bay' && p.agentId) continue;   // already wears its operator’s name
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

  // Frame the union, but paint only real floor. A bounding box can also
  // contain empty space or a different room inside the elbow of an L.
  function roomBounds(geo, id, plan=layout(currentStation())) {
    const parts=plan?.byId.get(id)?.memberIds || [id];
    if (parts.length===1) return geo.zones[id];
    const zs=parts.map(k=>geo.zones[k]).filter(Boolean);
    if (!zs.length) return null;
    return {x1:Math.min(...zs.map(z=>z.x1)),y1:Math.min(...zs.map(z=>z.y1)),
      x2:Math.max(...zs.map(z=>z.x2)),y2:Math.max(...zs.map(z=>z.y2))};
  }
  const shapes=new WeakMap();
  function shape(geo,g) {
    let cache=shapes.get(geo);
    if (!cache) {cache=new Map();shapes.set(geo,cache);}
    if (cache.has(g)) return cache.get(g);
    const parts=geo.allRects?.filter(r=>g.memberIds.includes(r.z)) || g.memberIds.map(id=>geo.zones[id]).filter(Boolean);
    if (!parts.length) return null;
    const inside=(x,y)=>parts.some(z=>x>=z.x1 && x<=z.x2 && y>=z.y1 && y<=z.y2);
    const corners=[];
    let wall;
    for (const z of parts) {
      for (const dx of [1,-1]) for (const dy of [1,-1]) {
        const x=dx===1?z.x1:z.x2, y=dy===1?z.y1:z.y2;
        if (!inside(x-dx,y) && !inside(x,y-dy)) corners.push({x,y,dx,dy});
      }
      // Use a real, continuous north edge. Shared horizontal boundaries
      // are interior floor, never a place for a second sign.
      for (let x=z.x1;x<=z.x2;x++) {
        const y=z.y1;
        if (inside(x,y-1) || (inside(x-1,y) && !inside(x-1,y-1))) continue;
        let end=x+1;
        while (inside(end,y) && !inside(end,y-1)) end++;
        if (!wall || end-x>wall.span || (end-x===wall.span && y<wall.y)) wall={x,y,span:end-x};
      }
    }
    const result={parts,corners,wall};
    cache.set(g,result);
    return result;
  }
  function drawRoomFocus(ctx, station, geo, T, scale, focusRoomId, night) {
    signs.length = 0;
    if (!ctx || !station || !geo?.zones || !station.rooms) return;
    const plan=layout(station,geo), focus=plan.byId.get(focusRoomId);
    const ph = (typeof getComputedStyle !== 'undefined' && typeof document !== 'undefined' && document.body)
      ? (getComputedStyle(document.body).getPropertyValue('--ph').trim() || '#e8a63e') : '#e8a63e';
    const routes=typeof FloorRoutes!=='undefined' && FloorRoutes;
    const fixtures=typeof RoomDisplays!=='undefined' ? RoomDisplays.obstacles(geo) : geo.props;
    const machines=routes?.stations?.(station,geo)?.filter(p=>!p.hidden) || [];
    const obstacles=machines.length?[...(fixtures || []),...machines]:fixtures;
    ctx.save();
    for (const group of plan.groups) {
      const region=shape(geo,group);
      if (!region?.wall) continue;
      const isFocus=group===focus, editable=isFocus || plan.groups.length===1;
      if (focus && !isFocus && !group.memberIds.some(id=>routes?.visibleRoom?.(id))) {
        ctx.fillStyle='rgba(4, 6, 10, 0.36)';
        for (const z of region.parts) ctx.fillRect(z.x1*T,z.y1*T,(z.x2-z.x1+1)*T,(z.y2-z.y1+1)*T);
      }
      if (isFocus) {
        ctx.strokeStyle=ph;
        ctx.lineWidth=Math.max(1.5,2/(scale||1));
        ctx.beginPath();
        for (const {x,y,dx,dy} of region.corners) {
          const ax=(dx>0?x:x+1)*T+dx, ay=(dy>0?y:y+1)*T+dy;
          ctx.moveTo(ax+T*.65*dx,ay); ctx.lineTo(ax,ay); ctx.lineTo(ax,ay+T*.65*dy);
        }
        ctx.stroke();
      }
      const {wall}=region, x=wall.x*T, y=wall.y*T, w=wall.span*T;
      const label=group.name.toUpperCase();
      const stencil = night && !editable;
      const px=stencil ? Math.max(11,Math.round(16/Math.max(.65,scale||1))) : Math.max(10,Math.round(14/Math.max(.65,scale||1)));
      ctx.font=px+'px VT323, monospace';
      const extra=editable?px+4:0, th=px+7;
      const tw=Math.min(ctx.measureText(label).width+(stencil?22:14)+extra,Math.max(extra+30,w-6));
      const {lx,ly} = typeof DisplayProp !== 'undefined' ? DisplayProp.plate(
        obstacles,x,y,w,tw,th,routes) : {
        lx:[x+(w-tw)/2,x+w-tw-4,x+4].find(left=>!routes?.coversRoute?.(left,y-th-4,tw,th)) ?? x+(w-tw)/2, ly:y-th-4
      };
      const plate={id:group.id,x:lx,y:ly,w:tw,h:th};
      signs.push(plate);
      routes?.reserveRoom?.(plate);
      if (stencil) {
        // Dark enamel insert with a satin steel lip and two recessed fixings.
        // All hardware stays inside the same rectangle reserved for the label.
        const u=Math.min(1.35,Math.max(.84,1/(scale||1)));
        const mid=ly+th/2;
        ctx.fillStyle='#06090d';
        ctx.fillRect(lx+u,ly,tw-2*u,th);
        ctx.fillRect(lx,ly+u,tw,th-2*u);
        ctx.fillStyle='#121e25'; ctx.fillRect(lx+2*u,ly+2*u,tw-4*u,th-5*u);
        ctx.fillStyle='#0b141a'; ctx.fillRect(lx+2*u,mid,tw-4*u,th*.5-3*u);
        ctx.fillStyle='#627983'; ctx.fillRect(lx+2*u,ly+u,tw-4*u,u);
        ctx.fillStyle='#384c57'; ctx.fillRect(lx+2*u,ly+th-2*u,tw-4*u,u);
        for(const x of [lx+u,lx+tw-5*u]){
          ctx.fillStyle='#273740'; ctx.fillRect(x,ly+2*u,4*u,th-4*u);
          ctx.fillStyle='#617785'; ctx.fillRect(x,ly+2*u,4*u,th*.5-2*u);
          ctx.fillStyle='#a2b4b8'; ctx.fillRect(x,ly+2*u,4*u,u);
          ctx.fillStyle='#9eafb2'; ctx.fillRect(x,mid-3*u,4*u,2*u);
          ctx.fillStyle='#71848a'; ctx.fillRect(x,mid+u,4*u,th*.5-4*u);
          ctx.fillStyle='#111b22'; ctx.fillRect(x+u,mid-u,2*u,2*u);
          ctx.fillStyle='#c0d4ce'; ctx.fillRect(x+u,mid+u,2*u,u);
        }
        ctx.fillStyle='#f3efdf';
      } else {
        ctx.fillStyle=editable?'rgba(10, 12, 18, 0.94)':'rgba(8, 10, 14, 0.76)';
        ctx.fillRect(lx,ly,tw,th);
        ctx.strokeStyle=editable?ph:'rgba(255, 255, 255, 0.22)';
        ctx.lineWidth=1/Math.max(.65,scale||1);
        ctx.strokeRect(lx,ly,tw,th);
        ctx.fillStyle=editable?ph:'rgba(235, 228, 212, 0.86)';
      }
      ctx.textAlign='center'; ctx.textBaseline='middle';
      ctx.fillText(label,lx+(tw-extra)*.5,ly+th*.52,tw-extra-(stencil?17:10));
      if (editable) {
        const u=px/16, a=lx+tw-extra, b=ly+(th-px)/2;
        ctx.lineWidth=1.6*u;
        ctx.beginPath();
        ctx.moveTo(a+2*u,b+14*u);
        ctx.lineTo(a+3*u,b+10*u);ctx.lineTo(a+11*u,b+2*u);ctx.lineTo(a+14*u,b+5*u);
        ctx.lineTo(a+6*u,b+13*u);ctx.lineTo(a+2*u,b+14*u);
        ctx.moveTo(a+9*u,b+4*u);ctx.lineTo(a+12*u,b+7*u);ctx.stroke();
      }
    }
    ctx.restore();
  }

  // Helper (extracted from world.js): stamp/clear walk-up conveyor bay tracking on hero + crew bodies.
  function markConveyorRun(p, agent, crew, active, links) {
    if (!p || !p.agentId) return;
    const dock = active ? (p.dockId || null) : null;
    active = !!dock;
    if (dock && links && !/^wf_[a-f0-9]{24}_d[a-f0-9]{1,8}$/.test(dock)) {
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
      unsubStation = st.onChange(() => {
        signs.length = 0;
        sync();
        if (typeof CrewRail!=='undefined') CrewRail.sync();
      });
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
    const validRooms = new Set(rs.flatMap(r => r.memberIds));
    const cur = rs.find(r => r.id === activeRoom);
    if (!cur) return true;
    return belongsToRoom(w, activeRoom, {
      validRooms, members: cur.memberIds,
      roomCrewIds: new Set(cur.homeCrewIds),
      groupMembersOf: typeof GroupChat !== 'undefined' ? GroupChat.membersOf : null
    });
  }

  function applyCrewFilter(rs) {
    if (typeof document === 'undefined') return;
    const ul = document.getElementById('crew');
    if (!ul) return;
    const cur = activeRoom ? rs.find(r => r.id === activeRoom) : null;
    const inRoom = cur ? new Set(cur.crewIds) : null;
    ul.querySelectorAll('.crew-row[data-agent-id]').forEach(row => {
      const aid = row.dataset.agentId;
      const away = inRoom && !inRoom.has(aid);
      // Pinning varies with room focus. The role on the card does not.
      if (away && aid === 'agent') row.setAttribute('data-rs-overseer', '1');
      else row.removeAttribute('data-rs-overseer');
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
    let renameKey=document.getElementById('rs-rename-key');
    if (!renameKey) {
      renameKey=document.createElement('button');
      renameKey.id='rs-rename-key'; renameKey.type='button';
      picker.after(renameKey);
    }
    const lone=rs.length===1 && rs[0];
    renameKey.hidden=!lone;
    if (lone && renameKey.textContent!=='Room settings for '+lone.name) {
      renameKey.textContent='Room settings for '+lone.name;
      renameKey.onclick=()=>editRoom(rooms()[0]?.id);
    }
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
    activeRoom=displayId(activeRoom);
    if (activeRoom && (rs.length < 2 || !rs.some(r => r.id === activeRoom))) activeRoom = null;
    renderNavigation(rs);
    applyCrewFilter(rs);
    // One owner hides rows: the crew list, which knows the room and what is typed in Search.
    if (typeof StationUI !== 'undefined' && StationUI.refreshCrew) StationUI.refreshCrew();
    if (typeof World !== 'undefined' && World.setFocusRoom && lastFocus !== activeRoom) { lastFocus = activeRoom; World.setFocusRoom(activeRoom, { pan: false }); }
  }

  function setRoom(roomId, opts) {
    opts = opts || {};
    watchStation();
    const rs = rooms();
    roomId=displayId(roomId);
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
    const agentId=filter || preferredAgentForActiveRoom() || 'agent';
    const home=roomOfAgent(agentId,currentStation());
    return {roomId:displayId(home)===activeRoom?home:activeRoom,agentId};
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
      // An open window owns Escape. One that is put away is still mounted, but not on screen.
      if (document.querySelector('#terms .term:not(.term-suspended)')) return;
      // So does the full view: this press leaves it (warroom.js), and the room stays, as with its EXIT key.
      if (document.querySelector('#screen-game.cinema')) return;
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

  /* The line under a Crew search that found nothing says where it looked. The room limits the agents and the chats, a chosen
     agent only the chats. The Overseer's chats are searched on the whole station whatever the room (matchesWorkstream). */
  function noMatch(agentName) {
    const room = activeRoomObj(), where = room ? ' in ' + room.name.toUpperCase() : '', chats = agentName ? agentName + ' chats' : 'chats';
    if (room && hooks.getAgentFilter && hooks.getAgentFilter() === 'agent') return 'No agents' + where + ' and no ' + chats + ' found.';
    return 'No agents or ' + chats + ' found' + where + '.';
  }

  return {
    init, sync, rooms, activeRoomId, activeRoomObj, setRoom, showsAgent, noMatch,
    displayId, nameRecord, roomInfo, rename, editRoom, editSignAt, reviewWebFor,
    roomOfAgent: aid => roomOfAgent(aid, currentStation()),
    preferredAgentForActiveRoom, preferredRoomForAgent,
    belongsToRoom: w=>matchesWorkstream(w), strictlyInRoom: w=>matchesWorkstream(w,true),
    sessionOptions,
    conveyorApproachTile,
    pickFloorRoom,
    roomCamTarget,
    drawRoomFocus, signAt, drawDeskSigns, deskSignAt, hoverSpot, drawPortNames, inboxSignAt, drawLocator, showLine, bayLinkOrigin, inboxPlate, fitLabel, fitLine, directIntake,
    markConveyorRun,
    _roomOfAgent: roomOfAgent,
    _listRooms: listRooms,
    _belongsToRoom: belongsToRoom,
    _reset: () => { deskSigns.length = signs.length = 0; locator = lastFocus = activeRoom = null; lastSig = ''; watchedStation = null; if (unsubStation) { try { unsubStation(); } catch (_) {} unsubStation = null; } }
  };
});
