/* node test/toolsets-room-words.test.js — GitHub #192: ABILITIES > TOOLS names the ROOM and the WORKSTATION.

   The report: a bayed agent with a bound CONSOLE read "no computer in this agent's workspace" and TASK DELEGATION as NEEDS PROP.
   At HEAD TASK DELEGATION cannot read NEEDS PROP (GET /api/toolsets answers for the interactive lead, so the orchestrator is a
   runtime grant: AVAILABLE unless its switch is off); the real gap was the words. A NEEDS PROP row named an objectType and
   "this agent's workspace", never WHICH room the gear must stand in, nor that the CONSOLE already is the agent's workstation
   (compute, nothing more). Now:
   - capScope (cap-scope.js) also says which workstation the agent owns (its type + the floor's label);
   - GET /api/toolsets carries that scope (room + workstation) when the saved floor reproduces the placement it answered for;
   - a NEEDS PROP row reads "CONSOLE = this agent's workstation (compute); other abilities come from gear in <ROOM>";
   - TASK DELEGATION never reads NEEDS PROP and never offers PLACE ONE (no prop grants it: it comes from the lead run). */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const A = require('./_assert.js');
const { floorOf } = require('./helpers/saved-floor.js');
const { capScope, consistentScope } = require('../sidecar/capability/cap-scope.js');
const { checkedStation } = require('../sidecar/capability/saved-placement.js');
const { effectiveToolsets } = require('../sidecar/capability/effective-toolsets.js');
const { CAP_REGISTRY } = require('../sidecar/capability/registry.js');

// the #192 floor: one bayed agent, its CONSOLE bound to it, nothing else in the room
const station = floorOf({ props: [{ id: 'b1', t: 'bay', x: 0, y: 0, w: 1, h: 1, agentId: 'zeus' }] }, { equip: ['computer'] });
const saved = checkedStation({ station });

/* 1. the scope names the workstation */
{
  const s = capScope(saved, 'zeus');
  A.ok(s && s.scoped && s.via === 'desk' && s.roomName === 'HAB-01', 'zeus is scoped to its console\'s room');
  A.eq(s && s.workstation, { type: 'console', label: 'CONSOLE' }, 'capScope names the workstation zeus owns');
  const c = consistentScope(saved, 'zeus', { grantedTypes: [{ objectType: 'computer' }] });
  A.ok(c && c.workstation && c.workstation.label === 'CONSOLE', 'consistentScope carries it (the console is compute, never floor gear)');
  // a desk-less bay agent owns no workstation
  const bayOnly = floorOf({ props: [{ id: 'b1', t: 'bay', x: 0, y: 0, w: 1, h: 1, agentId: 'zeus' }] }, { equip: [] });
  const s2 = capScope(checkedStation({ station: bayOnly }), 'zeus');
  A.ok(s2 && s2.via === 'bay' && s2.workstation === null, 'a desk-less agent: no workstation, scoped by its bay');
  const L = JSON.parse(JSON.stringify(station)); L.props.find(p => p.t === 'console').t = 'consoleL';
  A.eq((capScope(checkedStation({ station: L }), 'zeus') || {}).workstation, { type: 'consoleL', label: 'CONSOLE L' }, 'a CONSOLE L reads as itself');
}

/* 1b. every workstation label is the floor's own (PropSprites CATALOG), and every seat workstation has one */
{
  const { WORKSTATION_LABEL } = require('../sidecar/capability/cap-scope.js');
  const Sprites = require('../frontend/app/propsprites.js');
  for (const t of ['desk', 'desk2', 'console', 'consoleL', 'pixelrig', 'bench']) A.eq((WORKSTATION_LABEL || {})[t], (Sprites.spec(t) || {}).label, 'a ' + t + ' is named as the floor labels it');
}

/* 2. the lead view: TASK DELEGATION is AVAILABLE with an empty room (re-verifying the #192 claim at HEAD) */
{
  const view = effectiveToolsets({ registry: CAP_REGISTRY, agentId: 'zeus', agent: { approvalMode: 'ask', executionProfile: 'station-gear' }, placed: [], lead: true });
  const orch = view.toolsets.find(t => t.id === 'orchestrator');
  A.ok(orch && orch.available === true && orch.runtimeGranted === true && orch.placed === false, 'orchestrator is a lead-run grant: AVAILABLE with no prop');
  A.ok(view.toolsets.filter(t => t.id !== 'orchestrator').every(t => !t.available && !t.placed && !t.profileGranted), 'every other family needs gear in this empty room');
}

/* 3. the TOOLS rows say it */
const src = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'app', 'windows', 'connectors.js'), 'utf8');
const esc = s => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const availability = vm.runInNewContext('(' + A.fnBody(src, 'function tsAvailability(') + ')');
A.eq(availability({ id: 'orchestrator', object: 'orchestrator', available: false, enabled: true, placed: false, profileGranted: false, runtimeGranted: false, switchEffective: true }),
  'UNAVAILABLE', 'TASK DELEGATION never reads NEEDS PROP: no prop grants it');
A.eq(availability({ id: 'cabinet', object: 'cabinet', available: false, enabled: true, placed: false, profileGranted: false, switchEffective: true }), 'NEEDS PROP', 'a gear family still reads NEEDS PROP');
A.ok(src.indexOf('function tsInertHint(') >= 0, 'connectors.js has tsInertHint');
if (src.indexOf('function tsInertHint(') >= 0) {
  const hint = vm.runInNewContext('(' + A.fnBody(src, 'function tsInertHint(') + ')', { esc, H: { gearNames: { cabinet: 'INTEL CAB', dish: 'DISH' } } });
  const scope = { roomName: 'HAB-01', via: 'desk', workstation: { type: 'console', label: 'CONSOLE' } };
  const cab = hint({ id: 'cabinet', object: 'cabinet' }, scope);
  A.ok(/CONSOLE = this agent’s workstation \(compute\); other abilities come from gear in HAB-01/.test(cab), 'the row names the workstation and the room (' + cab + ')');
  A.ok(/it needs an INTEL CAB there/.test(cab) && />Needs an INTEL CAB in HAB-01</.test(cab), '...and the missing gear, by the name BUILD and SKILLS use');
  A.ok(/data-ts-place="cabinet"/.test(cab) && />PLACE INTEL CAB</.test(cab), 'its key still arms the prop');
  const bay = hint({ id: 'web', object: 'dish' }, { roomName: 'OPS', via: 'bay', workstation: null });
  A.ok(/abilities come from gear in OPS — it needs a DISH there/.test(bay) && !/workstation|\bbay\b/i.test(bay), 'a desk-less agent: the bay\'s room, no workstation claim (' + bay + ')');
  const none = hint({ id: 'cabinet', object: 'cabinet' }, null);
  A.ok(/needs an INTEL CAB in this agent’s room/.test(none) && />Needs an INTEL CAB in the room</.test(none), 'no provable scope: never a guessed room');
  const orch = hint({ id: 'orchestrator', object: 'orchestrator' }, scope);
  A.ok(!/<button/.test(orch) && !/data-ts-place/.test(orch), 'TASK DELEGATION never offers PLACE ONE');
  const evil = hint({ id: 'cabinet', object: 'cabinet' }, { roomName: '<b>X</b>', via: 'desk', workstation: { type: 'console', label: 'CONSOLE' } });
  A.ok(evil.indexOf('<b>X</b>') < 0, 'the room name is escaped');
}
A.ok(/tsScope = j\.scope \|\| null/.test(src), 'tsRefresh reads the scope GET /api/toolsets answers with');

/* 4. GET /api/toolsets answers with it (source seam; the live answer is test/toolsets-room-words.e2e.test.js) */
{
  const { sidecarTopLevelFunction } = require('./helpers/source.js');
  const h = sidecarTopLevelFunction('handleToolsetsList');
  A.ok(/view\.scope = toolsetsScope\(agentId, fromQuery \? queryObjects : savedObjects\)/.test(h), 'handleToolsetsList adds the scope for the placement it answered for');
}

A.report('toolsets-room-words');
