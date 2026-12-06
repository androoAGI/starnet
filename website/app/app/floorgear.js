/* STARNET — floorgear.js : STATION GEAR, the window a floor object opens (2026-12-06).

   Andrew: "Click any desk / terminal / prop on the floor to see your crew list and assign an agent to it right there
   ... Convenience is key." Until now three kinds of object ignored a click or sent it elsewhere: a workstation nobody
   sits at did nothing, an empty workflow bay threw the Commander into BUILD MODE, and a machine that grants a power
   (INTEL CAB, DISH, WORKBENCH, STUDIO ...) showed its name on hover and nothing more (GH #86, #192).

   One window answers all three, and it is a normal station WINDOW ('gear'): it rises from the bottom dock, resizes and
   minimizes like every other, never a card beside the prop.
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
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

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
    return !room || station.roomAt(p.x, p.y) === room;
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
  let propId = null, cur = null, note = '', views = new Map(), viewsFor = '';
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
    if (!kind) { setTitle(body, 'STATION GEAR'); body.innerHTML = '<p class="fg-dim">Click a desk, a workflow step or a machine on the floor to see what it does.</p>'; return; }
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
      setTitle(body, (p.label ? String(p.label).toUpperCase() : 'WORKFLOW STEP'));
      h = head('A WORKFLOW STEP', 'The agent here does one step of a line of work.')
        + '<p class="fg-sec">WHO WORKS THIS STEP</p>' + crewHtml(crewRows(st, p, agents), 'NOBODY')
        + '<p class="fg-note" role="status">' + esc(note) + '</p>'
        + '<div class="fg-foot"><button type="button" class="bb sm" data-a="build">EDIT THIS STEP</button></div>';
    } else {
      const cap = st.capForProp(p.t), power = String((typeof WorldModel !== 'undefined' && WorldModel.grantLabelForProp && WorldModel.grantLabelForProp(p.t)) || cap).toUpperCase();
      const purpose = (typeof EquipmentHelp !== 'undefined' && EquipmentHelp.PURPOSE[cap]) || '';
      setTitle(body, label);
      const key = propId + '|' + agents.map(a => a.id).join(',');
      if (viewsFor !== key) { viewsFor = key; views = new Map(); ask(st, p, agents, key); }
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
    body.innerHTML = '<div class="fg">' + h + '</div>';
  }
  // the sidecar's own answer, one agent at a time; a late answer for a prop no longer shown is dropped
  function ask(st, p, agents, key) {
    if (typeof Harness === 'undefined' || !Harness.api || typeof EquipmentHelp === 'undefined') { for (const a of agents) views.set(a.id, null); return; }
    for (const a of agents) {
      const placed = EquipmentHelp.inspect(st, a.id, p.t).placed;
      Harness.api.get('/api/toolsets?agent=' + encodeURIComponent(a.id) + '&placed=' + encodeURIComponent(placed.join(',')))
        .then(v => { if (viewsFor === key) { views.set(a.id, v || null); paint(); } })
        .catch(() => { if (viewsFor === key) { views.set(a.id, null); paint(); } });
    }
  }
  function onClick(e) {
    const st = station(), p = st && propId ? st.propById(propId) : null; if (!p) return;
    const row = e.target.closest('button.fg-row'), door = e.target.closest('[data-a]');
    if (row) {
      const aid = row.dataset.aid || '', kind = kindOf(st, p);
      if ((p.agentId || '') === aid) return;
      const res = kind === 'desk' ? st.assignDesk(p.id, aid) : st.assignPropAgent(p.id, aid);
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
    if (a === 'desk' && p.agentId && typeof DeskScreen !== 'undefined') DeskScreen.open(p.agentId);
    else if (a === 'tools' && typeof StationUI !== 'undefined') StationUI.openTerm('connectors', 'toolsets');
    else if (a === 'build' && typeof Build !== 'undefined' && Build.openAssign) Build.openAssign(p.id);
  }
  function build(body) {
    cur = { body };
    body.addEventListener('click', onClick);
    paint();
  }
  // open the window on one floor object (a click on it); a second click on another object re-targets the open window
  function open(id) {
    if (!id || typeof StationUI === 'undefined') return false;
    if (id !== propId) note = '';
    propId = id;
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
    _kindOf: kindOf, _crewRows: crewRows, _inReach: inReach, _gearLine: gearLine };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = FloorGear;
