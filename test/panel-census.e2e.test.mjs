/* node test/panel-census.e2e.test.mjs — THE PANEL RULES, held by machine (2026-12-06, the easy-StarNet plan, stage 1).

   Andrew 12-06: "no user complains about the tabs … its more about the panel itself being so dense and confusing".
   The plan (docs/MASTER_PLAN_EASY_STARNET_2026-12-06.md, sections 4 and 10) rebuilds every panel to one standard and says
   two of its rules "stay in the test list after shipping, so a later change cannot quietly undo them". This is that test.

   It runs the census (scripts/qa/panel-census.mjs): an isolated seeded station in real headless Chromium at 1280 x 832,
   every place in places.js opened through its own door, each one read off the page as drawn. Then, against the pinned
   numbers in test/fixtures/panel-census.json:

     1. every place still OPENS (a door that stops opening is a lost place);
     2. the walk raises no page exception;
     3. RATCHET: a place's count of NESTED folds (a fold inside a fold, the plan's rule 3) may only shrink, and a place
        the fixture has never seen starts at zero;
     4. STANDARD: a place the fixture lists under `standard` (a panel already rebuilt) fits ONE screen with no nested
        fold, and may not gain replaced words. The list is empty until the first rebuilt panel lands; it only grows.

   What it does NOT pin: screens, words and control counts of panels not yet rebuilt. Those are recorded (the before
   picture) and other lanes may still add to those panels. Re-pin after a deliberate change:
     node scripts/qa/panel-census.mjs --fixture test/fixtures/panel-census.json
   Skips LOUDLY with no Chromium. In test:http. */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { runCensus, diffCensus, toFixture, NOT_A_WINDOW, OFF_WORDS } from '../scripts/qa/panel-census.mjs';

const require = createRequire(import.meta.url);
const HERE = dirname(fileURLToPath(import.meta.url));
const Places = require(join(HERE, '..', 'frontend', 'app', 'places.js'));
const fixture = JSON.parse(readFileSync(join(HERE, 'fixtures', 'panel-census.json'), 'utf8'));

const failures = [];
const check = (name, ok, detail = '') => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? ' :: ' + detail : '')); if (!ok) failures.push(name); };

// ---- the fixture and the helpers agree with the place list (no browser needed)
const windows = Places.ids().filter(id => !NOT_A_WINDOW.includes(id));
const stale = Object.keys(fixture.places).filter(id => !windows.includes(id));
check('fixture: no row for a place that no longer exists', stale.length === 0, stale.join(', '));
const unknownStd = (fixture.standard || []).filter(id => !windows.includes(id));
check('fixture: every place under standard is a real place', unknownStd.length === 0, unknownStd.join(', '));
check('the two places that are not a window are real places', NOT_A_WINDOW.every(id => !!Places.get(id)), NOT_A_WINDOW.join(', '));
check('the replaced-word list names no word twice', (() => { const all = Object.values(OFF_WORDS).flat(); return new Set(all).size === all.length; })());
{
  const before = { places: { a: { ids: ['x', 'y'], labels: ['button:SAVE', 'button:DELETE'] }, b: { ids: [], labels: [] } } };
  const after = { places: { a: { ids: ['x'], labels: ['button:SAVE', 'button:NEW'] } } };
  const lost = diffCensus(before, after);
  check('the nothing-lost diff names a lost id, a lost control and a lost place', JSON.stringify(lost) === JSON.stringify({ a: { ids: ['y'], labels: ['button:DELETE'] }, b: { place: 'gone' } }), JSON.stringify(lost));
  const fx = toFixture({ view: { width: 1, height: 1 }, state: 's', places: { a: { screens: 2, words: 3, controls: 4, firstScreenControls: 1, folds: 2, nestedFolds: 1, offWordsTotal: 0, nested: ['.f:x', '.f:x'], ids: ['q'], labels: ['l'] } } }, ['a']);
  check('the pinned form keeps numbers and fold names, never ids or labels', JSON.stringify(fx.places.a) === JSON.stringify({ screens: 2, words: 3, controls: 4, firstScreenControls: 1, folds: 2, nestedFolds: 1, offWordsTotal: 0, nested: ['.f:x'] }) && fx.standard.join() === 'a', JSON.stringify(fx.places.a));
}

// ---- the walk
let census = null;
try { census = await runCensus({}); }
catch (e) { check('the census ran to the end', false, (e && e.stack) || String(e)); }

if (census && census.skipped) {
  console.log('panel-census.e2e: SKIPPED the walk — ' + census.reason + ' (this box cannot open the panels)');
} else if (census) {
  check('the page is measured at 1280 x 832', Array.isArray(census.viewport) && census.viewport[0] === 1280 && census.viewport[1] === 832, JSON.stringify(census.viewport));
  const notMeasured = windows.filter(id => !census.places[id]);
  check('every place was walked', notMeasured.length === 0, notMeasured.join(', '));
  const notOpen = windows.filter(id => census.places[id] && !census.places[id].open);
  check('every place opens through its own door', notOpen.length === 0, notOpen.map(id => id + (census.places[id].error ? ' (' + census.places[id].error + ')' : '')).join(', '));
  check('no uncaught page exception during the walk', census.exceptions.length === 0, census.exceptions.slice(0, 3).join(' | '));

  // RATCHET: nested folds may only shrink; a place the fixture has never seen starts clean
  const grew = [];
  for (const id of windows) {
    const now = census.places[id]; if (!now || !now.open) continue;
    const cap = fixture.places[id] ? fixture.places[id].nestedFolds : 0;
    if (now.nestedFolds > cap) grew.push(id + ' ' + cap + ' -> ' + now.nestedFolds + ' [' + (now.nested || []).filter(n => !((fixture.places[id] || {}).nested || []).includes(n)).slice(0, 3).join(' ; ') + ']');
  }
  check('no place gained a fold inside a fold', grew.length === 0, grew.join(' | '));
  const shrank = windows.filter(id => census.places[id] && fixture.places[id] && census.places[id].nestedFolds < fixture.places[id].nestedFolds);
  if (shrank.length) console.log('NOTE nested folds went DOWN in: ' + shrank.join(', ') + ' — re-pin to keep the gain: node scripts/qa/panel-census.mjs --fixture test/fixtures/panel-census.json');

  // STANDARD: a rebuilt panel stays rebuilt
  const broke = [];
  for (const id of fixture.standard || []) {
    const now = census.places[id]; if (!now || !now.open) continue;
    if (now.screens > 1) broke.push(id + ' scrolls (' + now.screens + ' screens)');
    if (now.nestedFolds > 0) broke.push(id + ' has a fold inside a fold');
    if (now.offWordsTotal > ((fixture.places[id] || {}).offWordsTotal || 0)) broke.push(id + ' gained replaced words (' + JSON.stringify(now.offWords) + ')');
  }
  check('every rebuilt panel still meets the standard (' + (fixture.standard || []).length + ' so far)', broke.length === 0, broke.join(' | '));
}

if (failures.length) { console.log('\n' + failures.length + ' FAILED: ' + failures.join(' | ')); process.exit(1); }
console.log('\npanel-census.e2e: all checks passed');
process.exit(0);
