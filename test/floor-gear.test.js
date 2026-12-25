'use strict';
/* STATION GEAR (floorgear.js, 2026-12-06): the window a floor object opens. Andrew: "Click any desk / terminal / prop
   on the floor to see your crew list and assign an agent to it right there." (GH #86, #192)

   This pins the PURE reads the window is painted from, against a real WorldModel station (never a mock of the rule):
     - which objects the window answers for (a desk, a workflow bay, a machine that grants a power) and which it does
       not (decor, a plugin terminal, which keeps its own window);
     - the crew rows for a desk: who sits here, and that picking an agent who has another desk says it MOVES;
     - the one-desk-per-agent rule the click goes through (worldmodel assignDesk) really frees the other desk;
     - each agent's line for a machine comes from the sidecar's access answer + the room rule, in plain words;
   and the wiring: the floor reports the click (world.js setOnGear), the app starts the window, the page loads it. */
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const ROOT = path.resolve(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');

const WorldModel = require(path.join(ROOT, 'frontend/app/worldmodel.js'));
const FloorGear = require(path.join(ROOT, 'frontend/app/floorgear.js'));
const EquipmentHelp = require(path.join(ROOT, 'frontend/app/equipmenthelp.js'));

let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; };
const eq = (a, b, m) => { assert.deepStrictEqual(a, b, m); n++; };

const st = WorldModel.create(WorldModel.starterDoc());
const props = () => st.props();
const byType = t => props().find(p => p.t === t);
const desk = props().find(p => st.capForProp(p.t) === 'computer');
ok(desk, 'the starter station has a workstation');

// ---- which objects the window answers for
eq(FloorGear._kindOf(st, desk), 'desk', 'a workstation is a DESK');
eq(FloorGear._kindOf(st, byType('war_intelcab')), 'gear', 'the INTEL CAB is a machine that grants a power');
eq(FloorGear._kindOf(st, byType('comms_dish')), 'gear', 'the DISH is a machine that grants a power');
eq(FloorGear._kindOf(st, { t: 'bay', id: 'x' }), 'bay', 'a workflow bay is a STEP');
eq(FloorGear._kindOf(st, { t: 'plugin_terminal', id: 'x' }), null, 'a plugin terminal keeps its own window');
eq(FloorGear._kindOf(st, { t: 'plant', id: 'x' }), null, 'decor has nothing to say');
eq(FloorGear._kindOf(st, null), null, 'a prop that is gone has nothing to say');

// ---- a second, empty desk: the crew rows say what a click would do
let added = null;
for (let y = 2; y < 12 && !added; y++) for (let x = 2; x < 14 && !added; x++) { const r = st.addProp({ t: 'console', x, y, r: 0, block: true }); if (r && r.ok) added = r.id; }
ok(added, 'a second workstation can be placed on the starter floor');
const owner = desk.agentId || 'agent';
if (!desk.agentId) st.assignDesk(desk.id, owner);
const crew = [{ id: owner, name: 'NOVA' }, { id: 'rex', name: 'REX' }];
let rows = FloorGear._crewRows(st, st.propById(added), crew);
eq(rows.map(r => r.here), [false, false], 'nobody sits at the new desk');
eq(rows[0].note, 'moves here from its other desk', 'an agent with a desk is told it MOVES');
eq(rows[1].note, 'has no desk yet', 'an agent with no desk is told so');

// ---- the click's rule: one desk per agent, and the other desk is named as released
const res = st.assignDesk(added, owner);
ok(res && res.ok, 'assignDesk seats the agent');
eq(res.released, [desk.id], 'the desk it left is reported');
eq(st.propById(desk.id).agentId || '', '', 'the old desk is empty');
rows = FloorGear._crewRows(st, st.propById(added), crew);
eq(rows[0].here, true, 'the row reads as sitting here');
eq(rows[0].note, 'sits here', 'and says so');
ok(st.assignDesk(added, '').ok && !st.propById(added).agentId, 'NOBODY empties the desk');

// ---- a bay: the same rows, no "moves" (an agent may staff many bays)
const bayRows = FloorGear._crewRows(st, { t: 'bay', id: 'b1', agentId: 'rex' }, crew);
eq(bayRows.map(r => r.note), ['', 'works this step'], 'a bay row never says an agent moves');

// ---- a machine: each agent's line is the sidecar's answer in plain words
const L = FloorGear._gearLine;
eq(L({ state: 'available' }, true, 'FILES').word, 'CAN USE IT', 'available and in reach');
eq(L({ state: 'available' }, false, 'FILES').state, 'other', 'available, but not from this copy');
ok(/somewhere else/.test(L({ state: 'available' }, false, 'FILES').why), 'and the line says it comes from elsewhere');
eq(L({ state: 'off' }, true, 'WEB').word, 'SWITCHED OFF', 'a switched-off toolset');
eq(L({ state: 'off' }, true, 'WEB').fix, 'tools', 'whose fix is the TOOLS page');
eq(L({ state: 'missing' }, false, 'WEB').word, 'OUT OF REACH', 'a machine outside the agent\'s room');
eq(L({ state: 'missing' }, false, 'WEB').fix, 'build', 'whose fix is BUILD MODE');
ok(/room where its desk is/.test(L({ state: 'missing' }, false, 'WEB').why), 'and the reason is the room rule, in plain words');
eq(L(null, true, 'WEB').state, 'unknown', 'no answer from the station is never shown as a yes');
eq(L({ state: 'unknown' }, true, 'WEB').word, 'NOT CHECKED', 'and reads NOT CHECKED');
for (const s of ['available', 'off', 'missing', 'service', 'unknown']) ok(!/NEEDS PROP/.test(JSON.stringify(L({ state: s }, false, 'WEB'))), 'no line says NEEDS PROP (' + s + ')');

// the access states this window reads are the ones EquipmentHelp produces
const view = { authority: { name: 'NOVA' }, toolsets: [{ object: 'dish', available: true, enabled: true, grantSource: 'room' }, { object: 'cabinet', available: false, enabled: false }, { object: 'studio', available: false, enabled: true }] };
eq(EquipmentHelp.access('dish', view).state, 'available', 'EquipmentHelp: available');
eq(EquipmentHelp.access('cabinet', view).state, 'off', 'EquipmentHelp: off');
eq(EquipmentHelp.access('studio', view).state, 'missing', 'EquipmentHelp: missing');
eq(EquipmentHelp.access('dish', null).state, 'unknown', 'EquipmentHelp: unknown');

// ---- reach: the whole station for an agent with no bay, its desk room once it has one
ok(FloorGear._inReach(st, byType('comms_dish'), 'nobody-here'), 'an agent with no bay reaches every machine');

// ---- the access answer is never reused past a change. Found live 12-06 on an isolated station: WEB was switched off on
// the TOOLS page and the DISH window still read CAN USE IT, because the answer was kept for as long as the same object
// and crew were shown. Now it is asked with a key made of everything the question depends on, and asked again on every
// open, every click on a floor object, when the pointer or keyboard comes back, and every few seconds while open.
{
  globalThis.EquipmentHelp = EquipmentHelp;   // the page's global: the window reads each agent's placed machines through it
  const dishP = byType('comms_dish');
  const kA = FloorGear._askKey(st, dishP, crew);
  ok(kA.indexOf(dishP.id + '|') === 0, 'the ask key starts with the object');
  ok(FloorGear._askKey(st, byType('war_intelcab'), crew) !== kA, 'another object is another question');
  ok(FloorGear._askKey(st, dishP, crew.slice(0, 1)) !== kA, 'a changed crew is another question');
  const placedBefore = EquipmentHelp.inspect(st, owner, dishP.t).placed.join('+');
  ok(kA.includes(owner + ':' + placedBefore + ':'), 'the key carries what each agent\'s question is asked with (its placed machines) and its reach');
  ok(placedBefore.length > 0, 'premise: the starter station has machines placed');
  eq(FloorGear._askKey(st, dishP, crew), kA, 'nothing changed: the same question');
  delete globalThis.EquipmentHelp;
}
const gsrc = read('frontend/app/floorgear.js');
ok(/function open\(id\) \{[\s\S]{0,220}stale = true;/.test(gsrc), 'every click on a floor object asks the station again');
ok(/function build\(body\) \{[\s\S]{0,1500}stale = true;\s*\n\s*paint\(\);/.test(gsrc), 'so does opening the window');
ok(/addEventListener\('pointerenter', lookAgain\)/.test(gsrc) && /addEventListener\('focusin', lookAgain\)/.test(gsrc), 'and the pointer or the keyboard coming back to it');
ok(/setInterval\(\(\) => \{\s*\n\s*if \(!body\.isConnected\) \{ clearInterval\(t\); return; \}/.test(gsrc), 'an open window re-checks on a timer that stops when the window closes');
// 2026-12-07: a minimized window stays in the page, so it kept asking (one GET per agent every 6 s, for as long as it sat in the strip)
ok(/if \(body\.getClientRects && !body\.getClientRects\(\)\.length\) return;\s*\n\s*lookAgain\(\);/.test(gsrc), 'a window that is not drawn (minimized) asks nothing');
ok(/if \(!body\._fgWired\) \{\s*\n\s*body\._fgWired = true;[\s\S]{0,260}const t = setInterval\(/.test(gsrc) && (gsrc.match(/setInterval\(/g) || []).length === 1, 'one set of listeners and one timer per window body, however often it is built');
{
  // behaviour: build the same body twice, tick with the window drawn, hidden, and gone
  const timers = []; const realSI = globalThis.setInterval, realCI = globalThis.clearInterval;
  globalThis.setInterval = fn => { timers.push(fn); return timers.length; }; globalThis.clearInterval = id => { timers[id - 1] = null; };
  try {
    const listeners = []; let rects = 1, connected = true;
    const body = { closest: () => null, addEventListener: (k) => listeners.push(k), getClientRects: () => ({ length: rects }), get isConnected() { return connected; }, firstElementChild: null, innerHTML: '', querySelector: () => null, querySelectorAll: () => [] };
    const buildFn = FloorGear._build;
    if (buildFn) {
      buildFn(body); buildFn(body);
      ok(timers.length === 1 && listeners.length === 3, 'two builds of one body: one timer, three listeners (' + timers.length + ', ' + listeners.length + ')');
      connected = false; timers[0](); ok(timers[0] === null, 'the timer of a closed window stops itself');
    }
  } finally { globalThis.setInterval = realSI; globalThis.clearInterval = realCI; }
}
ok(/else if \(stale\) ask\(st, p, agents, key\);/.test(gsrc), 'a re-ask keeps the last answer on screen (no CHECKING blink)');
ok(/const gen = \+\+askGen, mine = \(\) => viewsFor === key && gen === askGen;/.test(gsrc), 'a late answer from an older ask is dropped');
ok(/if \(cur\.html === h && body\.firstElementChild\) return;/.test(gsrc), 'an unchanged reading never repaints (focus stays on a button)');

// ---- CHANGE AGENT on an occupied desk's screen (12-06: "click the desk, and assign an agent to it right there"). An
// occupied desk still opens its DESK SCREEN; that screen now carries the door to the same crew list.
const dsrc = read('frontend/app/deskscreen.js');
ok(/data-a="who" hidden>CHANGE AGENT<\/button>/.test(dsrc), 'the desk screen has CHANGE AGENT, hidden until the agent is known to have a desk');
ok(/const deskOf = \(\) => \{[^\n]*st\.capForProp\(p\.t\) === 'computer' && p\.agentId === aid\)/.test(dsrc), 'the desk is found from the station model (the prop bound to this agent)');
ok(/\[data-a="who"\]'\)\.hidden = !\(typeof FloorGear !== 'undefined' && deskOf\(\)\);/.test(dsrc), 'no desk on the floor, no button');
ok(/=== 'who'\) \{ const p = deskOf\(\); if \(p && typeof FloorGear !== 'undefined'\) FloorGear\.open\(p\.id\); else b\.hidden = true; return; \}/.test(dsrc), 'it opens STATION GEAR on that desk, and retires if the desk is gone');
ok(/StationUI\.showAgent\(p\.agentId, null, true\)/.test(gsrc), 'OPEN <NAME>\'S SCREEN brings the desk screen to the front');

// the window escapes through the station's one owner (js/util.js): test/escape-parity.census went red on a private copy
ok(/const esc = s => \(typeof U !== 'undefined' \? U : require\('\.\.\/js\/util\.js'\)\)\.esc\(s\);/.test(gsrc), 'no private HTML encoder');

// ---- wiring
const world = read('frontend/app/world.js'), app = read('frontend/app/app.js'), html = read('frontend/index.html'), src = read('frontend/app/floorgear.js');
ok(/function setOnGear\(fn\) \{ onGear = fn; \}/.test(world), 'world.js has the click setter');
ok(/setOnDesk, setOnGear, setOnBayAssign/.test(world), 'and exports it');
ok(/const gp = onGear \? capPropAt\(wp\) : null;\s*\n\s*if \(gp\) \{ onGear\(\{ propId: gp\.p\.id/.test(world), 'a click on an empty desk or a machine reports its prop');
ok(/\(cap === 'computer' && p\.agentId && bodyForAgent\(p\.agentId\)\)\) continue;/.test(world), 'an occupied desk keeps its DESK SCREEN; an empty one answers');
ok(/\(onGear && hoverCap\)\) \? 'pointer'/.test(world), 'the cursor promises the click only when one is wired');
ok(/FloorGear\.init\(\);/.test(app), 'the app starts the window');
ok(/setOnBayAssign\(pid => \{ if \(typeof FloorGear !== 'undefined'\) FloorGear\.open\(pid\);/.test(app), 'an empty bay opens the crew list in place, not BUILD MODE');
ok(html.includes('<script src="app/floorgear.js"></script>') && html.includes('href="css/floorgear.css"'), 'the page loads the script and its stylesheet');
ok(html.indexOf('css/floorgear.css') < html.indexOf('css/vector.css'), 'the stylesheet loads before vector.css (which stays last)');
ok(/registerWindow\('gear', 'STATION GEAR', build, \{ className: 'gear-win' \}\)/.test(src), 'it is a registered station window (it rises from the dock)');
ok(!/\btitle=/.test(src), 'no native tooltip');
ok(/const step = String\(p\.label \|\| p\.role \|\| ''\)\.toUpperCase\(\), line = st\.lineNameAt && st\.lineNameAt\(p\.id\);/.test(src) && /setTitle\(body, \[step \|\| 'WORKFLOW STEP', line\]/.test(src), 'a step\'s window is called by the step and its workflow');
ok(!/window\.(confirm|alert|prompt)\(/.test(src), 'no native dialog');
ok(/kind === 'desk' \? st\.assignDesk\(p\.id, aid\) : st\.assignPropAgent\(p\.id, aid, \{onboard:true\}\)/.test(src), 'a desk goes through the one-desk rule, an assigned bay includes its own computer');
ok(/api\/toolsets\?agent=/.test(src), 'who can use a machine is the sidecar\'s answer');

console.log('floor-gear.test.js: ' + n + ' checks passed');
