/* node test/crew-payoff.test.js — Crew Card XP/SAT payoff & 1-click Build Mode room presets:
   1) Native CrewProgress LV / XP / calibrated SAT % formatting (zero fabrication before MIN_SAMPLES)
   2) XpStore.snapshot + XpStore.onChange live payoff notifications (zero MutationObserver!)
   3) RoomPresets canonical roomSpots + addRoom expansion and honest no-space refusal */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const A = require('./_assert.js');
const CrewProgress = require('../frontend/app/crewprogress.js');
const RoomPresets = require('../frontend/app/roompresets.js');
const Xp = require('../frontend/app/xp.js');
global.Xp = Xp;
const { XpStore } = require('../frontend/app/xpstore.js');

(async () => {
  // Verify CrewProgress uses ZERO MutationObserver
  const cpSrc = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'app', 'crewprogress.js'), 'utf8');
  A.ok(!/new\s+MutationObserver/.test(cpSrc), 'crewprogress.js uses zero MutationObserver overlays');

  /* 1. CrewProgress truthful formatting & calibration bounds */
  let st = Xp.fresh();
  const cold = CrewProgress.formatCard(st);
  A.eq([cold.level, cold.lvText, cold.satKnown, cold.satText, cold.dependable], [1, 'LV 1', false, '', false],
    'cold agent hides uncalibrated SAT % and shows LV 1');
  A.ok(/3 more ratings/i.test(cold.tip), 'tooltip explains calibration threshold honestly');

  // 2 ratings still below MIN_SAMPLES (3) -> satKnown MUST stay false
  st = Xp.applyEvent(st, { name: 'memory.feedback', payload: { id: 'f1', delta: 1, reason: 'work_great' } }).stats;
  st = Xp.applyEvent(st, { name: 'memory.feedback', payload: { id: 'f2', delta: 1, reason: 'work_great' } }).stats;
  const two = CrewProgress.formatCard(st);
  A.eq([two.satKnown, two.satText], [false, ''], '2 ratings still hide uncalibrated SAT %');
  A.ok(two.xp > 0 && two.pct > 0, 'positive ratings earn real XP');

  // 3rd rating calibrates SAT % honestly (never labeled RELIABLE)
  st = Xp.applyEvent(st, { name: 'memory.feedback', payload: { id: 'f3', delta: 1, reason: 'work_great' } }).stats;
  const three = CrewProgress.formatCard(st);
  A.eq(three.satKnown, true, '3rd rating calibrates SAT %');
  A.ok(/^\d+% SAT$/.test(three.satText) && !/RELIABLE/i.test(three.satText), 'calibrated label is N% SAT, never RELIABLE');

  /* 2. XpStore.snapshot + XpStore.onChange live notifications */
  const hero = { id: 'agent', name: 'NOVA', stats: Xp.fresh(), createdAt: 1000 };
  const heard = [];
  const off = XpStore.onChange(ev => heard.push(ev));
  await XpStore.init({ getAgent: () => hero, agents: () => [hero], persist: () => {} });
  A.ok(XpStore.snapshot('agent') && XpStore.snapshot('agent').stats === hero.stats, 'XpStore.snapshot returns real agent stats');
  const beforeCount = heard.length;
  XpStore.onEvent('memory.feedback', { agentId: 'agent', id: 'live-1', delta: 1, reason: 'work_great' });
  off();
  A.ok(heard.length > beforeCount, 'XpStore.onChange fires on live rating');
  const last = heard[heard.length - 1];
  A.eq([last.agentId, last.satMoved, last.silent], ['agent', true, false], 'live notification reports truthful agentId, satMoved, and non-silent flag');
  A.ok(last.deltaXp > 0, 'live positive rating carries positive deltaXp');

  /* 3. RoomPresets canonical roomSpots + addRoom + honest refusal */
  A.eq(RoomPresets.PRESETS.length, 4, '4 clean room presets defined');
  let addedArgs = null;
  const fakeStation = {
    roomSpots: (w, h, kind) => [{ x: 10, y: 2, w, h, kind }],
    addRoom: (arg) => { addedArgs = arg; return { ok: true, id: 'r_lab_1' }; }
  };
  const spot = RoomPresets.pickSpot(fakeStation, RoomPresets.PRESETS[0]);
  A.eq([spot.x, spot.y, spot.w, spot.h], [10, 2, 8, 6], 'pickSpot reads canonical roomSpots');
  const exp = RoomPresets.expandWithPreset(fakeStation, RoomPresets.PRESETS[0]);
  A.eq([exp.ok, addedArgs.kind], [true, 'lab'], 'expandWithPreset delegates to canonical station.addRoom');
  const fullStation = { roomSpots: () => [], addRoom: () => ({ ok: false }) };
  const blocked = RoomPresets.expandWithPreset(fullStation, RoomPresets.PRESETS[0]);
  A.eq(blocked.ok, false, 'full floor returns honest refusal');
  A.ok(/No clear space/i.test(blocked.error), 'refusal explains why and points to manual draw');

  A.report('crew-payoff.test');
})().catch(e => { console.error(e); process.exit(1); });
