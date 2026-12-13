/* CREW ORDER (Andrew 11-27: "organize the order of the agents in the crew window so it was reflected in the comms window";
   into v0.16.0 on his 12-08 word). The Commander drags CREW rows; frontend/app/crew-order.js holds the order helpers and the
   drag, app.js reorderCrew lays the live registry out through it, and everything that lists agents reads the registry.
   Locks, each on the shipped code (the module loaded, app.js / stationui.js functions lifted from the source):
     1. reorder lays a Map out in the named order, keeps unnamed ids after, ignores unknown/repeated ids, reports a change;
        App.reorderCrew saves, pushes and repaints only when the order really changed;
     2. a resume restores the saved order (the hero included) and leaves an older or partial save as it was;
     3. a group row on the COMMS rail names its lead, then the other members in the crew order;
     4. Alt+Up / Alt+Down moves one row and hands the order to App.reorderCrew; the ends do nothing;
     5. the CREW rows carry the grip and the drag wiring, and a selection follows its agent through a reorder. */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const A = require('./_assert.js');
const { readFrontendFile } = require('./helpers/frontend-source.js');

const app = readFrontendFile('frontend/app/app.js');
const station = readFrontendFile('frontend/app/stationui.js');
const CrewOrder = require('../frontend/app/crew-order.js');
const html = fs.readFileSync(path.join(__dirname, '../frontend/index.html'), 'utf8');

/* ---- 1. the registry order ---- */
{
  const m = new Map([['agent', 1], ['atlas', 2], ['cypher', 3], ['ultron', 4]]);
  const order = () => [...m.keys()].join(',');
  A.eq(CrewOrder.reorder(m, ['ultron', 'agent', 'atlas', 'cypher']), true, 'a new order is applied');
  A.eq(order(), 'ultron,agent,atlas,cypher', 'the registry takes the dragged order, the hero wherever it was put');
  A.eq(m.get('ultron'), 4, 'each id keeps its own agent');
  A.eq(CrewOrder.reorder(m, ['ultron', 'agent', 'atlas', 'cypher']), false, 'the same order again changes nothing');
  A.eq(CrewOrder.reorder(m, ['cypher', 'ghost', 'cypher']), true, 'a partial order with an unknown and a repeated id still applies');
  A.eq(order(), 'cypher,ultron,agent,atlas', 'named first, the rest keep their place after, the unknown id is ignored');
  A.eq(CrewOrder.reorder(m, 'nonsense'), false, 'a malformed order is a no-op');
  A.eq(CrewOrder.reorder(null, ['a']), false, 'no registry, no change');

  const calls = [];
  const ctx = vm.createContext({
    CrewOrder,
    agents: new Map([['agent', { id: 'agent' }], ['atlas', { id: 'atlas' }], ['ultron', { id: 'ultron' }]]),
    persist: () => calls.push('persist'), pushRoster: () => calls.push('push'), renderRail: () => calls.push('rail'),
    StationUI: { setRoster: list => calls.push('roster:' + list.map(a => a.id).join(',')) },
  });
  vm.runInContext(A.fnBody(app, 'function liveAgents()') + '\n' + A.fnBody(app, 'function reorderCrew(ids)'), ctx);
  A.eq(ctx.reorderCrew(['ultron', 'agent']), true, 'App.reorderCrew applies a new order');
  A.eq(calls.join(' '), 'persist push roster:ultron,agent,atlas rail', 'saved, pushed to the sidecar roster, CREW and the COMMS rail repainted');
  calls.length = 0;
  A.eq(ctx.reorderCrew(['ultron', 'agent', 'atlas']), false, 'the same order changes nothing');
  A.eq(calls.length, 0, 'an unchanged order neither saves nor pushes');
  A.ok(/filterRailByAgent: setRailAgentFilter, reorderCrew,/.test(app), 'App exposes reorderCrew for the CREW drag');
}

/* ---- 2. resume restores the saved order ---- */
{
  const restore = app.match(/function rehydrateRoster\(savedAgents\) \{[\s\S]*?\n  \}/)[0];
  const reload = (hero, rows) => {
    const agents = new Map([[hero, { id: hero }]]);   // registerHero founded the registry
    new Function('agents', 'agent', 'DATA', 'executionProfileOf', 'agentDocs', 'composeSystemPrompt', 'registerAgent', 'SUITS', 'CrewOrder',
      restore + '; rehydrateRoster(' + JSON.stringify(rows) + ');')(agents, { model: 'm' }, { DEFAULT_SKIN: 'default' }, () => 'local', () => {}, () => '', () => {}, ['#123456'], CrewOrder);
    return [...agents.keys()].join(',');
  };
  A.eq(reload('agent', [{ id: 'ultron' }, { id: 'agent' }, { id: 'atlas' }]), 'ultron,agent,atlas', 'the saved crew order comes back, the hero in its saved place');
  A.eq(reload('agent', [{ id: 'agent' }, { id: 'atlas' }, { id: 'ultron' }]), 'agent,atlas,ultron', 'an older save (registry order) is unchanged');
  A.eq(reload('agent', [{ id: 'ultron' }, { id: 'atlas' }]), 'agent,ultron,atlas', 'a save that does not list the hero never moves it');
}

/* ---- 3. the COMMS rail's group row follows the crew order ---- */
{
  const GroupChat = { membersOf: () => ['agent', 'ultron', 'atlas', 'cypher'] };   // joined in this order
  const ctx = vm.createContext({ GroupChat, U: { esc: s => String(s) }, AgentPortraits: { thumbHTML: a => '[' + (a && a.name) + ']' },
    agents: new Map([['atlas', { name: 'ATLAS' }], ['agent', { name: 'NOVA' }], ['cypher', { name: 'CYPHER' }], ['ultron', { name: 'ULTRON' }]]) });
  vm.runInContext(A.fnBody(app, 'function railAgentName(w)') + '\n' + A.fnBody(app, 'function railAgentLine(w)') + '\n' + A.fnBody(app, 'function railAgentFaces(w)'), ctx);
  const w = { id: 'g1', conversationMode: 'group', agentId: 'agent' };
  A.eq(ctx.railAgentLine(w).replace(/<[^>]+>/g, '|'), '|NOVA, ATLAS||+2|', 'the lead first, then the next member in the CREW order (not the join order)');
  A.ok(/\[NOVA\]\[ATLAS\]\[CYPHER\]/.test(ctx.railAgentFaces(w)), 'the faces follow the same order as the names');
  ctx.GroupChat = { membersOf: () => ['agent', 'stranger', 'ultron'] };
  A.eq(ctx.railAgentLine(w).replace(/<[^>]+>/g, '|'), '|NOVA, ULTRON||+1|', 'a member off the roster goes after the crew');
}

/* ---- 4. Alt+Up / Alt+Down ---- */
{
  const handed = [];
  global.App = { reorderCrew: ids => { handed.push(ids.join(',')); return true; } };
  global.document = { getElementById: () => null };
  const sfx = [];
  const hooks = { ids: () => ['agent', 'atlas', 'ultron'], busy: () => false, render() {}, sfx: k => sfx.push(k) };
  A.eq(CrewOrder.move('ultron', -1, hooks), true, 'Alt+Up moves a row one place');
  A.eq(CrewOrder.move('agent', 1, hooks), true, 'Alt+Down moves a row one place');
  A.eq(CrewOrder.move('agent', -1, hooks), false, 'the top row cannot move up');
  A.eq(CrewOrder.move('ultron', 1, hooks), false, 'the bottom row cannot move down');
  A.eq(handed, ['agent,ultron,atlas', 'atlas,agent,ultron'], 'the new order goes to App.reorderCrew, the roster owner');
  A.eq(sfx, ['click', 'click'], 'a real move clicks');
  delete global.App; delete global.document;
}

/* ---- 5. the CREW rows ---- */
{
  A.ok(/\(present\.length > 1 && typeof CrewOrder !== 'undefined' \? CrewOrder\.GRIP : ''\) \+ '<\/li>'/.test(station), 'every row of a crew of two or more carries the grip');
  A.ok(/crewTick\(\); if \(typeof CrewOrder !== 'undefined'\) CrewOrder\.wire\(ul, crewOrderHooks\);/.test(station), 'crewRender wires the drag');
  A.ok(/busy: \(\) => present\.length < 2 \|\| !!crewQuery/.test(station), 'no drag with one agent or while a search filters the rows');
  A.ok(/ev\.altKey && \(ev\.key === 'ArrowUp' \|\| ev\.key === 'ArrowDown'\)[^\n]*CrewOrder\.move\(li\.dataset\.agentId/.test(station), 'Alt+Up / Alt+Down moves a focused row');
  A.ok(/aria-keyshortcuts="Shift\+F10 Alt\+ArrowUp Alt\+ArrowDown/.test(station), 'the row advertises the keys');
  A.ok(/<svg viewBox="0 0 6 14"/.test(CrewOrder.GRIP) && !/title=/.test(CrewOrder.GRIP), 'the grip is drawn (never a glyph from a fallback font) and tips through data-tip');
  const mod = fs.readFileSync(path.join(__dirname, '../frontend/app/crew-order.js'), 'utf8');
  A.ok(/Date\.now\(\) - endedAt < 400\) \{ ev\.stopPropagation\(\)/.test(mod), 'the click that ends a drag never opens anything');
  const at = html.indexOf('<script src="app/crew-order.js">'), su = html.indexOf('<script src="app/stationui.js">');
  A.ok(at > 0 && at < su, 'index.html loads crew-order.js before stationui.js');

  // setRoster keeps the selection on its agent
  const ctx = vm.createContext({ present: [{ id: 'agent' }, { id: 'atlas' }, { id: 'ultron' }], sel: 2, crewRender() {}, open: {}, rerender() {}, repaintPermAgents: null });
  vm.runInContext(A.fnBody(station, 'function setRoster(agents)') + '\nsetRoster([{ id: "ultron" }, { id: "agent" }, { id: "atlas" }]); this.after = sel;', ctx);
  A.eq(ctx.after, 0, 'the selected agent (ULTRON) stays selected at its new row');
  vm.runInContext('present = [{ id: "a" }, { id: "b" }, { id: "c" }]; sel = 2; setRoster([{ id: "a" }]); this.gone = sel;', ctx);
  A.eq(ctx.gone, 0, 'a selected agent that left falls back to the first row');
}

A.report('crew-order.test');
