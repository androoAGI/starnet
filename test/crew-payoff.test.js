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
const { readFrontendFile } = require('./helpers/frontend-source.js');
global.Xp = Xp;
const { XpStore } = require('../frontend/app/xpstore.js');

(async () => {
  // Verify CrewProgress uses ZERO MutationObserver
  const cpSrc = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'app', 'crewprogress.js'), 'utf8');
  A.ok(!/new\s+MutationObserver/.test(cpSrc), 'crewprogress.js uses zero MutationObserver overlays');

  /* 0. WHERE THE LEVEL SITS (2026-12-07). Three looks were tried on top of the v0.15.5 card (an "LV 1" row with a bar, a
     plate on the portrait, the level on the status line with a thin bar) and Andrew turned each down; of the v0.15.5 rail
     itself: "i dont think it needs the bar ... it looks great and we should just keep it this way". So the card IS the
     v0.15.5 card: the level is the muted tag beside the name, and this script only keeps its number current. */
  {
    const css = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'css', 'crew-glass.css'), 'utf8');
    const ui = readFrontendFile('frontend/app/stationui.js');
    A.ok(!/crew-xp-(?:bar-row|lv|strip|track|fill|meta|sat)|crew-lv\b/.test(cpSrc + css), 'no XP bar, no level row and no status-line level: none of those parts is made or styled');
    A.ok(!/has-xp(?!-delta)/.test(cpSrc + css), 'nothing hides the level tag beside the name any more');
    A.ok(!/crew-portrait/.test(cpSrc), 'nothing of the level is made in the portrait');
    const pr = cpSrc.slice(cpSrc.indexOf('function paintRow'), cpSrc.indexOf('function paint()'));
    A.ok(pr.length > 200 && !/createElement|appendChild|innerHTML|insertBefore|\.after\(/.test(pr), 'painting a card adds no part to it');
    A.ok(ui.includes("'<span class=\"crew-room\">' + (a.stats && a.stats.level ? 'Lv ' + a.stats.level : '') + '</span></div>' +"), 'the level tag beside the name is drawn exactly as v0.15.5 drew it');
    A.ok(/body\.glass-demo:not\(\.hud-mode\) #crew \.crew-name \.crew-room \{ margin-left: auto; font-size: 13px; letter-spacing: \.5px; opacity: 1; color: var\(--cg-mute\); \}/.test(css),
      'the tag keeps its v0.15.5 style rule, untouched: right of the name, muted');
    A.ok(/const tag = row\.querySelector\('\.crew-name \.crew-room'\);/.test(cpSrc) && /const text = 'Lv ' \+ info\.level;\s*if \(tag\.textContent !== text\) tag\.textContent = text;/.test(cpSrc),
      'the script keeps that tag\'s number current from the XP store, in the same words');
    A.ok(/if \(!stats\) return;/.test(cpSrc), 'an agent the XP store does not know keeps whatever the roster drew (never an invented level)');
    A.ok(/tag\.setAttribute\('data-tip', info\.tip\)/.test(cpSrc) && !/\btitle\s*=/.test(cpSrc), 'XP to the next level and satisfaction ride the station tooltip on the tag, never a native title');
    A.ok(/body\.glass-demo:not\(\.hud-mode\) #crew \.crew-row \.crew-step \{ line-height: 18\.2px; \}/.test(css), 'the live step keeps the status line\'s height, so a card does not grow when work starts');
    const sec = css.slice(css.indexOf('6 · Crew Card level payoff'));
    A.ok(sec.length > 200 && !/dashed|dotted/.test(sec) && !/#[0-9a-fA-F]{3,8}\b/.test(sec.replace(/#crew/g, '')), 'theme tokens only: no dashed borders, no fixed colours');
  }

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
