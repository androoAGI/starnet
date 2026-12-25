/* STARNET — floorgear.js : STATION GEAR, the window a floor object opens (2026-12-06).

   Andrew: "Click any desk / terminal / prop on the floor to see your crew list and assign an agent to it right there
   ... Convenience is key." Until now three kinds of object ignored a click or sent it elsewhere: a workstation nobody
   sits at did nothing, an empty workflow bay threw the Commander into BUILD MODE, and a machine that grants a power
   (INTEL CAB, DISH, WORKBENCH, STUDIO ...) showed its name on hover and nothing more (GH #86, #192).

   One window answers all three, and it is a normal station WINDOW ('gear'): it rises from the bottom dock, and
   resizes like every other, never a card beside the prop.
     a DESK   who sits here: the crew, one click each (the station's own one-desk-per-agent rule, worldmodel assignDesk)
     a BAY    who works this step: the crew, one click each (assignPropAgent; an agent may staff many bays)
     GEAR     what it lets agents do, and for each agent whether it can use it and, when it cannot, why

   TRUTH: who sits where is the station document. Whether an agent can use a machine is the SIDECAR's answer
   (GET /api/toolsets, the same read BUILD MODE's equipment card makes through EquipmentHelp), never a guess from
   where the prop stands; while that answer is on its way the row says so, and when it cannot be read it says that.
   Nothing here grants or removes access: assigning a desk is the same edit BUILD MODE's WHO SITS HERE makes, saved by
   the app's own station watcher. */
'use strict';

const FloorGear = (() => {
  const esc = s => (typeof U !== 'undefined' ? U : require('../js/util.js')).esc(s);   // the ONE escape (js/util.js), never a copy

  /* ---------------- pure reads over the station document (exported for tests) ---------------- */
  // which of the three an object is; null = an object this window has nothing to say about
  function kindOf(station, p) {
    if (!p) return null;
    if (p.t === 'bay') return 'bay';
    const cap = station.capForProp(p.t);
    if (cap === 'computer') return 'desk';
    return cap && cap !== 'plugin' ? 'gear' : null;
  }
  // the crew as rows for a desk or a bay: who is here now, and what a click on each would move
  function crewRows(station, p, agents) {
    const desk = kindOf(station, p) === 'desk';
    return (agents || []).map(a => {
      const here = (p.agentId || '') === a.id;
      const other = desk && !here && station.propsByAgent(a.id).some(q => q.id !== p.id && station.capForProp(q.t) === 'computer');
      return { id: a.id, name: a.name || a.id, here, note: here ? (desk ? 'sits here' : 'works this step') : other ? 'moves here from its other desk' : (desk ? 'has no desk yet' : '') };
    });
  }
  // is THIS copy inside the agent's reach: the room its desk is in, or the whole station for an agent with no bay
  function inReach(station, p, agentId) {
    const room = station.agentRoomId(agentId);
    return !room || station.roomAt(p.x, p.y) === room || !!station.equipmentSharedFrom?.(agentId,p.id);
  }
  /* one agent's line for a machine, from the sidecar's access answer (EquipmentHelp.access) and the room rule.
     state: can | off | far | other | check | unknown. `fix` names the door that changes it. */
  function gearLine(access, reach, power) {
    const s = access && access.state;
    if (s === 'available') return reach ? { state: 'can', word: 'CAN USE IT', why: '' }
      : { state: 'other', word: 'HAS ' + power, why: 'It has ' + power + ' from somewhere else, not from this one.' };
    if (s === 'off') return { state: 'off', word: 'SWITCHED OFF', why: power + ' is switched off in TOOLS. Turn it on there.', fix: 'tools' };
    if (s === 'missing') return { state: 'far', word: 'OUT OF REACH', why: 'An agent uses the machines in the room where its desk is. Move this there, or give it a desk here.', fix: 'build' };
    if (s === 'service') return { state: 'check', word: 'CHECK IN CONNECT', why: 'This one works through a connected app. CONNECT shows whether it is connected.', fix: 'tools' };
    return { state: 'unknown', word: 'NOT CHECKED', why: 'The station could not be asked right now.' };
  }
  const labelOf = p => { const s = (typeof PropSprites !== 'undefined' && PropSprites.spec) ? PropSprites.spec(p.t) : null; return String((s && s.label) || p.label || p.t || 'OBJECT').toUpperCase(); };

  /* ---------------- the window ---------------- */
  /* The access answers are the station's, and they go stale: a toolset is switched off on the TOOLS page, a machine is
     moved to another room, an agent changes desk. (Found live 12-06: WEB switched off, the DISH still read CAN USE IT.)
     So an answer is only reused while NOTHING it was asked with has changed (askKey), and it is asked again every time
     the window is opened, a floor object is clicked, or the pointer or keyboard comes back to it (stale). While the
     station is asked again the rows keep their last answer, so they never blink through CHECKING. */
  let propId = null, cur = null, note = '', views = new Map(), viewsFor = '', stale = true, asked = 0, askGen = 0;
  const placedFor = (st, p, agentId) => (typeof EquipmentHelp !== 'undefined' ? EquipmentHelp.inspect(st, agentId, p.t).placed : []);
  const askKey = (st, p, agents) => p.id + '|' + agents.map(a => a.id + ':' + placedFor(st, p, a.id).join('+') + ':' + (inReach(st, p, a.id) ? 1 : 0)).join(',');
  const station = () => (typeof App !== 'undefined' && App.station) ? App.station() : null;
  const crew = () => (typeof App !== 'undefined' && App.agents) ? (App.agents() || []) : [];
  function setTitle(body, title) {
    const term = body.closest('.term'), t = term && term.querySelector('.term-title');
    if (t && t.textContent !== title) t.textContent = title;
  }
  function head(kicker, purpose) { return '<p class="fg-kick">' + esc(kicker) + '</p><p class="fg-purpose">' + esc(purpose) + '</p>'; }
  function crewHtml(rows, emptyWord) {
    if (!rows.length) return '<p class="fg-dim">No crew yet. Recruit an agent, then pick it here.</p>';
    return '<div class="fg-rows" role="group">' + rows.map(r =>
      '<button type="button" class="fg-row' + (r.here ? ' on' : '') + '" data-aid="' + esc(r.id) + '" aria-pressed="' + r.here + '">'
      + '<span class="fg-name">' + esc(r.name) + '</span><span class="fg-what">' + esc(r.note) + '</span>'
      + '<span class="fg-val">' + (r.here ? 'HERE' : 'PICK') + '</span></button>').join('')
      + (rows.some(r => r.here) ? '<button type="button" class="fg-row" data-aid=""><span class="fg-name">' + esc(emptyWord) + '</span><span class="fg-what">leave it empty</span><span class="fg-val">PICK</span></button>' : '')
      + '</div>';
  }
  function paint() {
    if (!cur || !cur.body.isConnected) return;
    const body = cur.body, st = station(), p = st && propId ? st.propById(propId) : null, kind = st ? kindOf(st, p) : null;
    if (!kind) { setTitle(body, 'STATION GEAR'); cur.html = ''; body.innerHTML = '<p class="fg-dim">Click a desk, a workflow step or a machine on the floor to see what it does.</p>'; return; }
    const label = labelOf(p), agents = crew(), nameOf = id => { const a = agents.find(x => x.id === id); return a ? (a.name || a.id) : id; };
    let h = '';
    if (kind === 'desk') {
      setTitle(body, label);
      h = head('A DESK', (typeof EquipmentHelp !== 'undefined' && EquipmentHelp.PURPOSE.computer) || 'A desk gives an agent a place to work.')
        + '<p class="fg-sec">WHO SITS HERE</p>' + crewHtml(crewRows(st, p, agents), 'NOBODY')
        + '<p class="fg-note" role="status">' + esc(note) + '</p>'
        + '<div class="fg-foot">' + (p.agentId ? '<button type="button" class="bb sm" data-a="desk">OPEN ' + esc(nameOf(p.agentId).toUpperCase()) + '’S SCREEN</button>' : '')
        + '<button type="button" class="bb sm" data-a="build">OPEN IN BUILD MODE</button></div>';
    } else if (kind === 'bay') {
      const step = String(p.label || p.role || '').toUpperCase(), line = st.lineNameAt && st.lineNameAt(p.id);   // the same two names the floor and Build's panel use
      setTitle(body, [step || 'WORKFLOW STEP', line].filter(Boolean).join(' · '));
      const home = typeof Workstation !== 'undefined' && Workstation.homeChoice?.(st,p);
      h = head('A WORKFLOW STEP', line ? 'The agent you pick here works ' + (step ? 'the step ' + step : 'one step') + ' of ' + line + '.' : 'This step is on no line yet. The agent here works it once it is connected.')
        + '<p class="fg-sec">WHO WORKS THIS STEP</p>' + crewHtml(crewRows(st, p, agents), 'NOBODY')
        + '<p class="fg-note" role="status">' + esc(note) + '</p>'
        + (home ? '<p class="fg-dim">' + esc(home.note) + '</p>' : '')
        + '<div class="fg-foot">' + (home?.label ? '<button type="button" class="bb sm" data-a="home" data-owner="' + esc(p.agentId) + '" data-prop="' + esc(p.id) + '">' + esc(home.label) + '</button>' : '')
        + '<button type="button" class="bb sm" data-a="build">EDIT THIS STEP</button></div>';
    } else {
      const cap = st.capForProp(p.t), power = String((typeof WorldModel !== 'undefined' && WorldModel.grantLabelForProp && WorldModel.grantLabelForProp(p.t)) || cap).toUpperCase();
      const purpose = (typeof EquipmentHelp !== 'undefined' && EquipmentHelp.PURPOSE[cap]) || '';
      setTitle(body, label);
      const key = askKey(st, p, agents);
      if (viewsFor !== key) { viewsFor = key; views = new Map(); ask(st, p, agents, key); }
      else if (stale) ask(st, p, agents, key);
      const lines = agents.map(a => {
        const v = views.get(a.id);
        const l = v === undefined ? { state: 'wait', word: 'CHECKING', why: '' }
          : gearLine(v && typeof EquipmentHelp !== 'undefined' ? EquipmentHelp.access(cap, v) : null, inReach(st, p, a.id), power);
        return { a, l };
      });
      h = head(power, purpose)
        + '<p class="fg-sec">WHO CAN USE IT</p>'
        + (lines.length ? '<div class="fg-rows">' + lines.map(x => '<div class="fg-row fg-read" data-state="' + x.l.state + '"><span class="fg-name">' + esc(x.a.name || x.a.id) + '</span>'
            + '<span class="fg-what">' + esc(x.l.why) + '</span><span class="fg-val">' + esc(x.l.word) + '</span></div>').join('') + '</div>'
          : '<p class="fg-dim">No crew yet.</p>')
        + '<div class="fg-foot"><button type="button" class="bb sm" data-a="tools">OPEN TOOLS</button><button type="button" class="bb sm" data-a="build">OPEN IN BUILD MODE</button></div>';
    }
    // only a CHANGED reading touches the page: a re-ask that comes back the same must not take focus off a button
    if (cur.html === h && body.firstElementChild) return;
    cur.html = h;
    body.innerHTML = '<div class="fg">' + h + '</div>';
  }
  // the sidecar's own answer, one agent at a time; a late answer for a prop no longer shown is dropped
  function ask(st, p, agents, key) {
    stale = false; asked = Date.now();
    const gen = ++askGen, mine = () => viewsFor === key && gen === askGen;   // a newer ask, or another object, wins
    if (typeof Harness === 'undefined' || !Harness.api || typeof EquipmentHelp === 'undefined') { for (const a of agents) views.set(a.id, null); return; }
    for (const a of agents) {
      Harness.api.get('/api/toolsets?agent=' + encodeURIComponent(a.id) + '&placed=' + encodeURIComponent(placedFor(st, p, a.id).join(',')))
        .then(v => { if (mine()) { views.set(a.id, v || null); paint(); } })
        .catch(() => { if (mine()) { views.set(a.id, null); paint(); } });
    }
  }
  // the Commander is looking at the window again (back from the TOOLS page, say): ask again, at most every 2 s
  function lookAgain() { if (Date.now() - asked < 2000) return; stale = true; paint(); }
  const RECHECK_MS = 6000;   // an open window left alone still follows the station (a switch flipped in another window)
  function onClick(e) {
    const st = station(), p = st && propId ? st.propById(propId) : null; if (!p) return;
    const row = e.target.closest('button.fg-row'), door = e.target.closest('[data-a]');
    if (row) {
      const aid = row.dataset.aid || '', kind = kindOf(st, p);
      if ((p.agentId || '') === aid) return;
      const risk = p.t === 'bay' && typeof Workstation !== 'undefined' && Workstation.reassignment?.([{id:p.id,aid}], 'gear');
      if (risk) { note = risk; paint(); return; }
      const res = kind === 'desk' ? st.assignDesk(p.id, aid) : st.assignPropAgent(p.id, aid, {onboard:true});
      const who = aid ? ((crew().find(a => a.id === aid) || {}).name || aid) : '';
      if (!res || !res.ok) note = 'That could not be saved' + (res && res.msg ? ': ' + res.msg : '.');
      else if (!aid) note = 'Nobody ' + (kind === 'desk' ? 'sits here' : 'works this step') + ' now.';
      else note = who + (kind === 'desk' ? ' sits here now.' : ' works this step now.') + (res.released && res.released.length ? ' Its other desk is free.' : '');
      try { const n = res && res.ok ? 'click' : 'bad'; if (typeof SFX === 'object' && SFX[n]) SFX[n](); } catch (_) {}
      paint();
      return;
    }
    if (!door) return;
    const a = door.dataset.a;
    if (a === 'home' && p.agentId) {
      if (door.dataset.owner !== p.agentId || door.dataset.prop !== p.id) { paint(); return; }
      const result = st.setHomeWorkstation(p.agentId,p.id);
      note = result.ok ? '' : result.msg;
      paint();
      return;
    }
    // the desk screen comes to the FRONT (showAgent raises it; a plain open leaves an already-open one behind this window)
    if (a === 'desk' && p.agentId) { if (typeof StationUI !== 'undefined' && StationUI.showAgent) StationUI.showAgent(p.agentId, null, true); else if (typeof DeskScreen !== 'undefined') DeskScreen.open(p.agentId); }
    else if (a === 'tools' && typeof StationUI !== 'undefined') StationUI.openTerm('connectors', 'toolsets');
    else if (a === 'build' && typeof Build !== 'undefined' && Build.openAssign) Build.openAssign(p.id);
  }
  function build(body) {
    cur = { body };
    // one set of listeners and ONE timer per window body, however often it is built (a rebuild in place must not stack them)
    if (!body._fgWired) {
      body._fgWired = true;
      body.addEventListener('click', onClick);
      body.addEventListener('pointerenter', lookAgain);
      body.addEventListener('focusin', lookAgain);
      const t = setInterval(() => {
        if (!body.isConnected) { clearInterval(t); return; }   // the window was closed: stop asking
        if (typeof document !== 'undefined' && document.hidden) return;
        // a suspended window stays in the page but is not drawn: nobody is reading it, so it asks nothing (it asks again
        // the moment it is restored: the pointer or the keyboard coming back runs lookAgain, and so does the next tick)
        if (body.getClientRects && !body.getClientRects().length) return;
        lookAgain();
      }, RECHECK_MS);
    }
    stale = true;
    paint();
  }
  // open the window on one floor object (a click on it); a second click on another object re-targets the open window
  function open(id) {
    if (!id || typeof StationUI === 'undefined') return false;
    if (id !== propId) note = '';
    propId = id;
    stale = true;   // every click on a floor object asks the station again
    if (cur && cur.body.isConnected) { paint(); return StationUI.showTerm('gear').open; }
    StationUI.openTerm('gear');
    return true;
  }
  let wired = false;
  function init() {
    if (typeof StationUI !== 'undefined' && StationUI.registerWindow) StationUI.registerWindow('gear', 'STATION GEAR', build, { className: 'gear-win' });
    if (wired || typeof World === 'undefined' || !World.setOnGear) return;
    wired = true;
    World.setOnGear(o => open(o.propId));
  }
  const isOpen = () => !!(cur && cur.body && cur.body.isConnected);
  return { init, open, isOpen, propOfOpen: () => (isOpen() ? propId : null), text: () => (isOpen() ? cur.body.innerText : null),
    _build: build, _kindOf: kindOf, _crewRows: crewRows, _inReach: inReach, _gearLine: gearLine, _askKey: askKey };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = FloorGear;
