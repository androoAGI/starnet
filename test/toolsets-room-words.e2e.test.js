/* node test/toolsets-room-words.e2e.test.js — GitHub #192 through a REAL sidecar: GET /api/toolsets for a bayed agent whose
   CONSOLE is bound to it in an otherwise empty room (CHECK WITH ME, the station-gear profile: no profile grants).
   - TASK DELEGATION is AVAILABLE (the lead-run grant), never NEEDS PROP;
   - every other family is unplaced, and the answer names the room (HAB-01) and the workstation (CONSOLE) the TOOLS rows read;
   - the page's own placement (?placed=) gets the same scope when it matches the saved floor, and NONE when it does not (a
     stale save never names a room); a bayless agent gets none. No provider calls. */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const A = require('./_assert.js');
const { SidecarFixture } = require('./helpers/sidecar-fixture.js');
const { floorOf, seedSavedFloor } = require('./helpers/saved-floor.js');

(async () => {
  const fixture = SidecarFixture.create({ prefix: 'starnet-toolsets-room-', timeoutMs: 20000, env: { SKYNET_FULL_ACCESS: '0', STARNET_FULL_ACCESS: '0' } });
  try {
    fs.writeFileSync(path.join(fixture.workspace, 'agent.roster.json'), JSON.stringify({ version: 1, agents: [
      { agentId: 'zeus', name: 'Zeus', approvalMode: 'ask', executionProfile: 'station-gear' },
      { agentId: 'hermes', name: 'Hermes', approvalMode: 'ask', executionProfile: 'station-gear' }
    ] }));
    seedSavedFloor(fixture.workspace, floorOf({ props: [{ id: 'b1', t: 'bay', x: 0, y: 0, w: 1, h: 1, agentId: 'zeus' }] }, { equip: ['computer'] }));
    await fixture.start();
    const get = async q => (await fixture.json('GET', '/api/toolsets?' + q)).body;

    const v = await get('agent=zeus');
    const orch = (v.toolsets || []).find(t => t.id === 'orchestrator');
    A.ok(orch && orch.available === true && orch.grantSource === 'lead run', 'TASK DELEGATION is AVAILABLE for the lead (' + JSON.stringify(orch && { a: orch.available, g: orch.grantSource }) + ')');
    const rest = (v.toolsets || []).filter(t => t.id !== 'orchestrator');
    A.ok(rest.length >= 7 && rest.every(t => !t.available && !t.placed && !t.profileGranted && t.switchEffective && t.enabled), 'every other family needs gear in the empty room');
    A.eq(v.scope, { roomName: 'HAB-01', via: 'desk', workstation: { type: 'console', label: 'CONSOLE' } }, 'the answer names the room and the CONSOLE workstation');

    // the page sends its floor as World.heroCaps: the console (compute) and nothing else -> the same scope
    A.eq((await get('agent=zeus&placed=computer')).scope, v.scope, 'the page\'s placement that matches the saved floor names the same room');
    // a page floor the save does not hold (an unsaved DISH): no room is named
    A.eq((await get('agent=zeus&placed=computer,dish')).scope, null, 'a placement the saved floor does not reproduce names no room');
    // a bayless agent's scope is the whole station: nothing to name
    const bayless = await get('agent=hermes');
    A.ok(Array.isArray(bayless.toolsets) && bayless.scope === null, 'a bayless agent gets no room (scope ' + JSON.stringify(bayless.scope) + ')');
    console.log('scope for zeus: ' + JSON.stringify(v.scope));
  } finally { await fixture.dispose(); }
  A.report('toolsets-room-words.e2e');
})().catch(e => { console.error(e.stack || e); process.exit(1); });
