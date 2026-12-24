'use strict';

/* DELETE AGENT must stay findable. It used to live in a DANGER block at the bottom of the collapsed
   APPEARANCE group in the dossier's CONFIG tab, and people kept asking how to delete an agent at all.
   It is now its own row under every group. This pins both halves: the row renders with the right
   gating, and CONFIG places it OUTSIDE the <details> groups (never back inside agCommand). */

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const A = require('./_assert.js');

const source = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'app', 'stationui.js'), 'utf8');
const slice = (from, to) => {
  const s = source.indexOf(from);
  const e = source.indexOf(to, s + from.length);
  A.ok(s >= 0 && e > s, 'can isolate ' + from.trim());
  return source.slice(s, e);
};

const delSrc = slice('  function agDeleteRow(a) {', '\n  // COMMANDER CONTROLS');
const page = (crew, jobs) => vm.runInNewContext(delSrc + '\n({ row: agDeleteRow, done: agDeletedText });', {
  access: { config: { crewCount: () => crew } }, present: [], esc: String, World: { startFacts: () => jobs ? { cron: { jobs } } : null }
});
const render = (crew, agent, jobs) => page(crew, jobs).row(agent);

const live = render(3, { id: 'scout', role: 'researcher' });
A.ok(/id="ag-del-card"/.test(live), 'the delete row is its own card');
A.ok(/<button class="bb sm ag-del" id="ag-del-btn" title=[^>]*>✕ DELETE AGENT<\/button>/.test(live), 'a crew agent gets a live DELETE AGENT button');
A.ok(!/disabled/.test(live), 'a crew agent’s delete is not disabled');

// its schedules go with it: said beside the button before the delete, and with the station's own count after it
const scout = { id: 'scout', role: 'researcher' }, one = { agentId: 'scout' }, other = { agentId: 'vex' };
const gone = 'its chats leave the list, its files stay in a folder on this computer';   // what the station does with them (12-24)
A.ok(live.includes(gone + '</span>'), 'schedules not read yet: nothing is claimed about them');
A.ok(render(3, scout, [other]).includes(gone + '</span>'), 'no schedule of its own: nothing to add');
A.ok(render(3, scout, [one, other]).includes(gone + ', its 1 schedule is deleted</span>'), 'one schedule is said before deleting');
A.ok(render(3, scout, [one, other, one]).includes(gone + ', its 2 schedules are deleted</span>'), 'and so are several');
A.eq([0, 1, 3].map(schedules => page(3).done('scout', { schedules, files: false })), ['', ', its 1 schedule is deleted', ', its 3 schedules are deleted'].map(s => 'SCOUT deleted — its chats left the list' + s), 'nothing was moved: no folder is named (review of 12-24)');
A.eq([0, 1, 3].map(schedules => page(3).done('scout', { schedules, files: true })), ['', ', its 1 schedule is deleted', ', its 3 schedules are deleted'].map(s => 'SCOUT deleted — its chats left the list, its files are in the _archive folder of StarNet’s workspaces' + s), 'the notice after it says how many went');
A.eq([true, false].map(files => page(3).done('scout', { schedules: 0, files, stayed: true })), Array(2).fill('SCOUT deleted — its chats left the list, some of its files are in use and stay in its folder in StarNet’s workspaces'), 'a file a program still holds is not called archived');
A.ok(/notify\(agDeletedText\(nm, ok\), 'warn'\);/.test(source), 'the DELETE button gives that notice');

const hero = render(3, { id: 'agent', role: 'orchestrator' });
A.ok(/id="ag-del-btn" disabled/.test(hero), 'the overseer’s delete is disabled');
A.ok(hero.includes('the overseer can’t be deleted'), 'and says why');

const last = render(1, { id: 'scout', role: 'researcher' });
A.ok(/id="ag-del-btn" disabled/.test(last), 'the last agent’s delete is disabled');
A.ok(last.includes('the last agent can’t be deleted'), 'and says why');

const cmdSrc = slice('  function agCommand(a) {', '\n  function agGrowth(a) {');
A.ok(!cmdSrc.includes('ag-del-btn') && !cmdSrc.includes('agDeleteRow'), 'APPEARANCE (agCommand) no longer holds the delete button');

const cfgSrc = slice('  function agConfig(a) {', '\n  // W3 per-agent AWAY-WORKSHOP');
const groupsEnd = cfgSrc.indexOf("}).join('')");
const delAt = cfgSrc.indexOf('agDeleteRow(a)');
A.ok(groupsEnd > 0 && delAt > groupsEnd, 'CONFIG renders the delete row after (outside) every collapsible group');

A.report('dossier-delete-visible.test');
