/* node test/autonomy.test.js — the PURE autonomy-posture engine (frontend/app/autonomy.js), Slice 1 of the
   "alive between sessions" autonomy layer.

   Locks the posture model: the two independent axes (Initiative wait→propose→leash→free × Reach
   observe→sandbox→reach), the safe default floor, tolerant clamping of corrupt/old saves, the four concrete
   awakening cadence presets (and the deliberate rule that even 'free' caps Reach at 'sandbox'), and the derived
   read surface (summary booleans + describe line). Pure + deterministic — no clock, no RNG. */
'use strict';
const A = require('./_assert.js');
const Au = require('../frontend/app/autonomy.js');

/* ---------- the axes are ascending + exported ---------- */
A.eq(Au.INITIATIVE, ['wait', 'propose', 'leash', 'free'], 'Initiative axis is wait→propose→leash→free (ascending)');
A.eq(Au.REACH, ['observe', 'sandbox', 'reach'], 'Reach axis is observe→sandbox→reach (ascending)');

/* ---------- fresh(): the safe default floor ---------- */
A.eq(Au.fresh(), { v: 1, initiative: 'propose', reach: 'sandbox', leashPerDay: 3 }, 'fresh() = PROPOSE (suggest, never act), Sandbox ceiling, leash 3');

/* ---------- normalize(): tolerant hydrate, clamps to the floor per field ---------- */
A.eq(Au.normalize(null), Au.fresh(), 'normalize(null) → the safe floor, never throws');
A.eq(Au.normalize({}).initiative, 'wait', 'an empty object hydrates to the floor');
A.eq(Au.normalize({ initiative: 'bogus', reach: 'nope' }), { v: 1, initiative: 'wait', reach: 'sandbox', leashPerDay: 3 }, 'out-of-enum values in a corrupt save fall back to the wait-for-me floor (never MORE active, never invalid)');
A.eq(Au.normalize({ initiative: 'free', reach: 'reach', leashPerDay: 5 }), { v: 1, initiative: 'free', reach: 'reach', leashPerDay: 5 }, 'valid values are kept');
A.eq(Au.normalize({ leashPerDay: 0 }).leashPerDay, 1, 'leashPerDay clamps up to the min (1)');
A.eq(Au.normalize({ leashPerDay: 999 }).leashPerDay, 12, 'leashPerDay clamps down to the max (12)');
A.eq(Au.normalize({ leashPerDay: 'x' }).leashPerDay, 3, 'a non-numeric leash falls back to the default (3)');
A.eq(Au.normalize({ leashPerDay: 4.6 }).leashPerDay, 5, 'a fractional leash rounds');

/* ---------- atLeast(): the ordered axis predicate the runtime gates read through ---------- */
const free = { initiative: 'free', reach: 'reach', leashPerDay: 3 };
A.eq(Au.atLeast(free, 'initiative', 'leash'), true, 'free is at-least leash');
A.eq(Au.atLeast({ initiative: 'propose' }, 'initiative', 'leash'), false, 'propose is NOT at-least leash');
A.eq(Au.atLeast({ reach: 'sandbox' }, 'reach', 'sandbox'), true, 'sandbox is at-least sandbox (inclusive)');
A.eq(Au.atLeast({ reach: 'sandbox' }, 'reach', 'reach'), false, 'sandbox is NOT at-least reach');
A.eq(Au.atLeast(free, 'bogus-axis', 'x'), false, 'an unknown axis is false, never throws');
A.eq(Au.atLeast(free, 'reach', 'bogus-level'), false, 'an unknown level is false (never accidentally true)');

/* ---------- setters: valid changes stick, invalid are ignored (posture stays valid) ---------- */
A.eq(Au.setInitiative(Au.fresh(), 'free').initiative, 'free', 'setInitiative applies a valid level');
A.eq(Au.setInitiative(Au.fresh(), 'ludicrous').initiative, 'propose', 'setInitiative ignores an invalid level');
A.eq(Au.setReach(Au.fresh(), 'reach').reach, 'reach', 'setReach applies a valid level');
A.eq(Au.setReach(Au.fresh(), 'orbit').reach, 'sandbox', 'setReach ignores an invalid level');
A.eq(Au.setLeash(Au.fresh(), 8).leashPerDay, 8, 'setLeash applies a clamped value');
A.eq(Au.setLeash(Au.fresh(), 50).leashPerDay, 12, 'setLeash clamps to the max');

/* ---------- cadencePresets(): the four concrete awakening choices ---------- */
const presets = Au.cadencePresets();
A.eq(presets.length, 4, 'exactly four cadence presets');
A.eq(presets.map(p => p.id), ['wait', 'suggest', 'build', 'free'], 'presets run least → most autonomous');
A.eq(presets.map(p => p.initiative), ['wait', 'propose', 'leash', 'free'], 'each preset maps to an ascending Initiative');
// the deliberate safety rule: even the most autonomous opening posture caps Reach at sandbox (never reach-out).
A.eq(presetsReachById('free'), 'sandbox', "'free' caps Reach at sandbox — running free never silently sends/spends");
A.eq(presetsReachById('build'), 'sandbox', "'build' writes locally (sandbox)");
A.eq(presetsReachById('suggest'), 'observe', "'suggest' only observes (proposing needs no write)");
A.eq(presetsReachById('wait'), 'observe', "'wait' observes nothing-runs");
A.ok(presets.every(p => p.label && p.label.length > 0 && Au.INITIATIVE.indexOf(p.initiative) >= 0 && Au.REACH.indexOf(p.reach) >= 0), 'every preset has a concrete label and valid axes');
function presetsReachById(id) { return Au.presetById(id).reach; }

/* ---------- applyPreset / matchPreset: round-trip ---------- */
A.eq(Au.applyPreset(Au.fresh(), 'build'), { v: 1, initiative: 'leash', reach: 'sandbox', leashPerDay: 3 }, "applyPreset('build') sets leash+sandbox, keeps leashPerDay");
A.eq(Au.applyPreset(Au.fresh(), 'ghost'), Au.fresh(), 'applyPreset(unknown id) leaves the posture unchanged (normalized)');
A.eq(Au.matchPreset(Au.applyPreset(Au.fresh(), 'free')), 'free', 'matchPreset round-trips an applied preset');
A.eq(Au.matchPreset({ initiative: 'free', reach: 'reach' }), null, 'a hand-tuned posture off any preset → matchPreset null (custom is legitimate)');
A.eq(Au.presetById('nope'), null, 'presetById(unknown) → null');

/* ---------- summary(): the derived read surface (AND of both axes, honest) ---------- */
A.eq([Au.summary(Au.fresh()).enabled, Au.summary(Au.fresh()).proposesOnly, Au.summary(Au.fresh()).actsUnattended], [true, true, false], 'the default posture lines up suggestions and NEVER acts unattended');
A.eq(Au.summary(Au.setInitiative(Au.fresh(), 'wait')).enabled, false, 'wait-for-me stays one tap away and is honored exactly (enabled:false)');
const sFree = Au.summary({ initiative: 'free', reach: 'reach' });
A.eq([sFree.actsUnattended, sFree.buildsUnattended, sFree.reachesOut], [true, true, true], 'free+reach: acts, builds, and reaches out unattended');
const sBuild = Au.summary({ initiative: 'leash', reach: 'sandbox', leashPerDay: 2 });
A.eq([sBuild.actsUnattended, sBuild.buildsUnattended, sBuild.reachesOut], [true, true, false], 'leash+sandbox: acts + builds, but never reaches out');
A.eq(sBuild.leashPerDay, 2, 'summary carries the leash allowance');
A.eq(Au.summary(Au.setLeash(Au.fresh(), 6)).leashPerDay, 6, 'a setLeash change is reflected in summary().leashPerDay (the dial reads it back)');
const sProp = Au.summary({ initiative: 'propose', reach: 'sandbox' });
A.eq([sProp.proposesOnly, sProp.actsUnattended], [true, false], 'propose: proposes only, never acts unattended (even with a sandbox ceiling)');
// the key coexistence guarantee: free INITIATIVE but only sandbox REACH → builds all day, never sends/spends.
const sFreeSandbox = Au.summary({ initiative: 'free', reach: 'sandbox' });
A.eq([sFreeSandbox.actsUnattended, sFreeSandbox.buildsUnattended, sFreeSandbox.reachesOut], [true, true, false], 'free+sandbox = productive all day, never anything irreversible (the headline coexistence)');

/* ---------- describe(): a non-empty honest line at every level ---------- */
A.ok(/waiting/i.test(Au.describe({ initiative: 'wait' })), 'describe(wait) says it waits');
A.ok(/approve|suggestions/i.test(Au.describe({ initiative: 'propose' })), 'describe(propose) says it only suggests');
A.ok(/3 small jobs/i.test(Au.describe({ initiative: 'leash', reach: 'sandbox', leashPerDay: 3 })), 'describe(leash) names the daily allowance');
A.ok(/freely toward your goals/i.test(Au.describe({ initiative: 'free', reach: 'sandbox' })), 'describe(free) says it works freely');
A.ok(/up to 7 jobs a day/i.test(Au.describe({ initiative: 'free', reach: 'sandbox', leashPerDay: 7 })), 'describe(free) also names the daily leash cap (full autonomy is honest about the pace)');
// hold 0.17.0 item 22: no host gate holds an away job back at LOCAL ONLY (test/reach-levels.e2e.test.js asks a real station), so the
// line says what is left, what still can go out, and where the model runs, and never that nothing leaves
for (const reach of Au.REACH) {
  const line = Au.describe({ initiative: 'free', reach });
  A.ok(!/nothing leaves|never leaves|stays on (?:this|the|your) (?:machine|computer)/i.test(line), 'describe(' + reach + ') never promises that nothing leaves');
  A.ok(/The AI model runs wherever you connected it/.test(line), 'describe(' + reach + ') says apart where the model runs');
}
A.ok(/no tools and no files/.test(Au.describe({ initiative: 'free', reach: 'observe' })), 'describe(observe): a draft, no tools, no files');
A.ok(/told not to send or publish, but an agent on FULL ACCESS still can/.test(Au.describe({ initiative: 'free', reach: 'sandbox' })), 'describe(sandbox) names who can still send');
// call #57 (org pass 10-14): the work lands somewhere REAL — a new ⚒ session, or LAST REPORT for a draft — never "your desk"
A.ok(/new session in CREW/.test(Au.describe({ initiative: 'leash', reach: 'sandbox' })) && /LAST REPORT below/.test(Au.describe({ initiative: 'leash', reach: 'sandbox' })), 'describe(leash) names the real destinations');
A.ok(!/⚒|SETTINGS ›/.test(Au.describe({ initiative: 'leash', reach: 'sandbox' })), 'describe carries no fallback-font glyph and no breadcrumb to the AUTONOMY page it is shown on');
A.ok(!/desk/i.test(Au.describe({ initiative: 'free', reach: 'reach' })), 'describe never points at a desk that does not exist');
A.ok(/send|publish|external/i.test(Au.describe({ initiative: 'free', reach: 'reach' })), 'describe(reach) is explicit it can act externally');
A.ok(Au.describe({ initiative: 'free', reach: 'reach' }).indexOf('see everything it did') >= 0, 'describe always promises legibility (you see everything)');

/* ---------- purity / determinism ---------- */
A.eq(Au.cadencePresets(), Au.cadencePresets(), 'cadencePresets() is deterministic (no clock/RNG)');
const snap = Au.fresh(); Au.setInitiative(snap, 'free');
A.eq(snap.initiative, 'propose', 'setters do not mutate their input (return a fresh posture)');

A.report('autonomy.test');
