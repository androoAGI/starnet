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
// These checks run in the census's disposable station after its original measurements.
// Use actual CSS boxes at the largest selectable text size, not just the page viewport.
async function responsiveChecks(cdp, inPage) {
  const resize = (width, height) => cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  await resize(1280, 720);
  await inPage(async function () {
    const get = s => document.querySelector(s);
    const wait = async fn => {
      for (let i = 0; i < 100; i++) { if (fn()) return; await new Promise(resolve => setTimeout(resolve, 100)); }
      throw Error('Panel did not become ready: ' + fn);
    };
    const fit = s => {
      const nodes = [...document.querySelectorAll(s)].filter(e => e.checkVisibility() && e.clientWidth > 0);
      if (!nodes.length) throw Error('Missing controls for ' + s);
      for (const e of nodes) if (e.scrollWidth > e.clientWidth + 2)
        throw Error(s + ' exceeds its box by ' + (e.scrollWidth - e.clientWidth) + 'px');
    };
    StationUI.setLook({ textScale: 145 });
    await document.fonts.ready;
    StationUI.openTerm('settings', 'providers');
    await wait(() => get('.settings-console .prov-fold-stat')?.offsetWidth);
    fit('.settings-console .con-pane');
    const menu = get('.settings-console');
    const editors = ['#fbc-form', '#tm-form', '#vcm-form'].map(get);
    const linkView = get('.prov-way[data-group="credits"] #credits-store');
    const keyDoor = get('.prov-way[data-group="key"] .model-service-keys button');
    const heads = '.con-sec[data-section="providers"] .ez-head';
    if (!linkView || !keyDoor || editors.some(e => !e) || menu.querySelectorAll(heads).length !== 3)
      throw Error('Provider actions or model editors missing from their menus');
    const fallback = editors[0].closest('.ez-card').querySelector('.ez-head');
    if (fallback.getAttribute('aria-expanded') !== 'true') fallback.click();
    menu._refreshProviderStatus();
    menu._refreshProviderStatus();
    if (linkView !== get('#credits-store') || editors.some(e => e !== get('#' + e.id)) ||
        fallback.getAttribute('aria-expanded') !== 'true' || menu.querySelectorAll(heads).length !== 3)
      throw Error('Status refresh replaced a live editor, pairing view or disclosure');
    fallback.click();
    fit('.settings-console .prov-way > summary, .settings-console .prov-fold-txt');
    const searchSettings = value => {
      const field = menu.querySelector('.con-search-in');
      field.value = value;
      field.dispatchEvent(new Event('input', { bubbles: true }));
    };
    searchSettings('subscriptions');
    if (!get('.prov-way[data-group="subscription"] .prov-card.con-hit')?.offsetWidth)
      throw Error('Subscription group cannot be found by its name');
    searchSettings('');
    StationUI.openTerm('settings', 'autonomy');
    await wait(() => get('#auto-init [aria-pressed="true"]')?.offsetWidth);
    if (menu.querySelectorAll('#auto-init button svg.set-pixel').length !== 4 ||
        menu.querySelectorAll('#auto-init [aria-pressed="true"]').length !== 1 ||
        menu.querySelectorAll('.set-option').length !== 3 || menu.querySelector('.set-option[open]:not(.is-halted)'))
      throw Error('Autonomy should show one selected mode and compact settings until opened');
    fit('#auto-init button, #auto-desc, .settings-console .set-option > summary');
    for (const [fold, controls] of [['#auto-direction-fold', '#auto-pace button, #auto-reach button'],
      ['#auto-focus-fold', '#auto-steer, #auto-avoid-ref'], ['#auto-activity', '#ns-report-btn']]) {
      const d = get(fold);
      if (!d.open) d.querySelector('summary').click();
      fit(controls);
      fit('.settings-console .con-pane');
      d.querySelector('summary').click();
    }
    searchSettings('jobs per day');
    fit('#auto-pace button');
    searchSettings('focus');
    if (get('#auto-pace').checkVisibility() || !get('#auto-steer').checkVisibility())
      throw Error('Stale autonomy search results');
    searchSettings('');
    StationUI.openTerm('settings', 'budget');
    await wait(() => get('#usage-board .uh-scores .bg-stat b')?.offsetWidth);
    fit('#usage-board .uh-scores .bg-stat b, #usage-board .uh-scores .dim');
    StationUI.closeTerm('settings');
    StationUI.openTerm('agents', 'config');
    await wait(() => get('#cf-grp-behaves') && get('#ag-access-card .perk'));
    get('#cf-grp-behaves').open = true;
    get('.cf-access-more').open = true;
    await wait(() => ['#ag-execution-card','#ag-approval-card'].every(s =>
      get(s)?.checkVisibility() && !get(s).inert) && get('#ag-access-chips input[type=range]')?.disabled === false);
    fit('#ag-execution-chips button');
    fit('#ag-approval-chips button');
    fit('#ag-access-chips .access-stops button');
    for (const el of document.querySelectorAll('#ag-access-card .perk')) {
      const a = el.querySelector('.perk-name').getBoundingClientRect();
      const b = el.querySelector('.perk-stat').getBoundingClientRect();
      if (!a.width || !b.width || (a.right > b.left + 1 && a.bottom > b.top + 1)) throw Error('Tool name and availability need separate space');
    }
    StationUI.closeTerm('agents');

    StationUI.openTerm('connectors', 'toolsets');
    await wait(() => get('#ts-list .ts-row'));
    const search = get('#ts-list').closest('.term').querySelector('.con-search-in');
    search.value = 'browser.screenshot';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    const first = get('#ts-list .ts-row');
    get('#ts-refresh').click();
    await wait(() => !first.isConnected && get('#ts-list .ts-row'));
    const hits = [...document.querySelectorAll('#ts-list .ts-row')].filter(el => el.offsetWidth);
    if (hits.length !== 1 || !hits[0].classList.contains('con-hit') || !get('.ts-bar label').offsetWidth)
      throw Error('Refreshing tools lost the filter or picker caption');
    StationUI.closeTerm('connectors');

    StationUI.openTerm('commander', 'profile');
    await wait(() => get('.you-topics .ez-head')?.offsetWidth);
    const topics = '.you-topics > .ez-card';
    const list = () => [...document.querySelectorAll(topics)];
    const nine = list();
    if (nine.length !== 9 || new Set(nine.map(t => t.dataset.dim)).size !== nine.length ||
        nine.some(t => !t.querySelector('.ez-head svg.you-pixel') || !t.querySelector('.ez-head').getAttribute('aria-label')))
      throw Error('Missing profile topic, pixel icon or accessible label');
    const checkMeter = () => {
      if (Number(get('.cd-fam').getAttribute('aria-valuenow')) !== DossierStore.summary().known.length ||
          document.querySelectorAll('.cd-fam .filled').length !== DossierStore.summary().known.length)
        throw Error('Topic count and saved details disagree');
    };
    const back = () => get(topics + '.ez-open .ez-head')?.click();
    back();
    checkMeter();
    fit('.you-topics .ez-head, .you-topics .ez-name, .cd-overview');
    for (const topic of nine) {
      topic.querySelector('.ez-head').click();
      if (list().filter(t => t.offsetWidth).length !== 1 || !topic.querySelector('.cd-addbtn')?.offsetWidth ||
          topic.querySelector('.ez-head').getAttribute('aria-expanded') !== 'true')
        throw Error('Topic did not open alone: ' + topic.dataset.dim);
      fit('.commander-console .con-pane, .cd-rec, .cd-addbtn, .cd-acts');
      back();
      if (list().some(t => !t.offsetWidth)) throw Error('Closing a topic did not restore the profile');
    }
    StationUI.closeTerm('commander');
    StationUI.openTerm('quests', 'available');
    await wait(() => get('.q-filter[data-category="commander"]')?.offsetWidth);
    get('.q-filter[data-category="commander"]').click();
    const stackQuest = '.q-mission[data-quest-select="dim:stack"]';
    await wait(() => get(stackQuest)?.offsetWidth);
    get(stackQuest).click();
    const door = '.q-go[data-qid="dim:stack"]';
    await wait(() => get(door)?.offsetWidth);
    get(door).click();
    await wait(() => get(topics + '.ez-open')?.offsetWidth);
    if (get(topics + '.ez-open')?.dataset.dim !== 'stack') throw Error('Quest did not reach Tools');
    StationUI.closeTerm('quests');
    get(topics + '.ez-open .cd-addbtn').click();
    const input = get('.you-topics .cd-edit');
    if (!input || input.maxLength !== Dossier.TEXT_CHARS || !get('.cd-acts .cd-count')) throw Error('Missing detail editor or count');
    fit('.cd-edit, .cd-acts');
    get('.cd-add .cd-acts button:nth-child(2)').click();
    await wait(() => !get('.you-topics .cd-edit'));
    checkMeter();
    StationUI.openTerm('commander', 'briefing');
    await wait(() => get('.cd-brief')?.offsetWidth);
    if ((get('.cd-brief-text')?.textContent || '') !== (DossierStore.composeBlock() || ''))
      throw Error('Displayed briefing differs from the actual model input');
    get('.cd-flows summary').click();
    fit('.cd-brief, .cd-flow, .cd-brief-head, .commander-console .con-pane');
    StationUI.openTerm('commander', 'sources');
    await wait(() => get('.wh-source-settings [data-projects]')?.offsetWidth);
    if (!get('.wh-source-settings [data-sample]')?.offsetWidth || !get('.wh-boundary')?.offsetWidth)
      throw Error('Missing sample action or privacy notice');
    fit('.wh-doors button, .wh-source-settings, .commander-console .con-pane');
    StationUI.openTerm('commander', 'record');
    await wait(() => get('.cd-record-grid .cd-stat')?.offsetWidth);
    const stats = [...document.querySelectorAll('.cd-record-grid .cd-stat')].map(e => e.getBoundingClientRect());
    if (stats.length !== 4 || stats[0].top !== stats[1].top || stats[2].top !== stats[3].top || stats[0].bottom > stats[2].top)
      throw Error('Station Record needs two balanced rows');
    fit('.cd-stat, .cd-stat-l, .commander-console .con-pane');
    StationUI.closeTerm('commander');
  });
  check('profile tiles, editors, exact briefing, sources and lifetime stats work at 145%', true);
  check('large type fits provider summaries, usage values, access controls and tool rows', true);
  check('refreshing abilities keeps filtered tools and the agent label together', true);

  await inPage(async function () {
    const original = window.fetch;
    const get = s => document.querySelector(s);
    const off = { configured: false, connected: false };
    const on = { configured: true, connected: true, ownerLocked: true, acceptingDms: true, state: 'up', agentName: 'Atlas' };
    const sample = { slack: off, discord: off, matrix: off, signal: off,
      telegram: { ...on, bots: [{ ...on, username: 'sample_bot', botId: 'fixture', enabled: true }] } };
    let available = true;
    window.fetch = async function (req, ...args) {
      if (new URL(req.url || req, location.href).pathname !== '/api/channels/status') return original.call(this, req, ...args);
      return available ? Response.json(sample) : Response.json({}, { status: 503 });
    };
    const wait = async fn => {
      for (let i = 0; i < 80; i++) { if (fn()) return; await new Promise(resolve => setTimeout(resolve, 100)); }
      throw Error('Channel status did not update: ' + fn);
    };
    try {
      StationUI.openTerm('messaging', 'telegram');
      const connected = () => get('#tg-bots-list .tg-bot-row.on') && get('#tg-owner-revoke')?.offsetWidth;
      await wait(connected);
      get('#tg-token').value = 'draft';
      available = false;
      U.bus.emit('channel.connect', { channel: 'telegram' });
      await wait(() => get('#tg-status').textContent.includes('unavailable'));
      if (!get('#tg-sum').textContent.includes('unavailable') || !get('#tg-dot').classList.contains('st-off') ||
          get('#tg-bots-list .tg-bot-row.on') || get('#tg-answers').textContent.trim() || get('#tg-owner-revoke').offsetWidth ||
          !get('#ch-notify').disabled || get('#tg-token').value !== 'draft') throw Error('Stale channel state or lost input');
      available = true;
      U.bus.emit('channel.connect', { channel: 'telegram' });
      await wait(connected);
      if (get('#ch-notify').disabled || get('#tg-token').value !== 'draft') throw Error('Channel failed to recover');
    } finally {
      window.fetch = original;
      StationUI.closeTerm('messaging');
    }
  });
  check('channel failures clear stale indicators and preserve input through recovery', true);

  await resize(720, 700);
  await inPage(async function () {
    StationUI.openTerm('settings', 'permissions');
    const getPane = () => document.querySelector('.settings-console .con-pane');
    for (let i = 0; i < 50 && !getPane()?.clientHeight; i++) await new Promise(r => setTimeout(r, 100));
    const pane = getPane();
    if (!pane || pane.clientHeight < 100 || pane.scrollWidth > pane.clientWidth + 2)
      throw Error('Narrow navigation covered the permissions pane');
    StationUI.closeTerm('settings');
  });
  check('the horizontal rail leaves room for the panel at the 720px breakpoint', true);

  await resize(1640, 1024);
  await inPage(async function () {
    StationUI.setLook({ textScale: 100 });
    StationUI.openTerm('automation', 'routines-create');
    const get = s => document.querySelector(s);
    for (let i = 0; i < 80 && !get('.rt-simple-create .sn-menu-options'); i++) await new Promise(r => setTimeout(r, 100));
    get('.rt-simple-create .sn-menu-options').open = true;
    get('#rt-msg').textContent = 'Validation failed. ' + 'W'.repeat(155);
    const strip = get('.rt-simple-create .rt-save-strip');
    if (!strip.offsetHeight || getComputedStyle(strip).position === 'sticky') throw Error('A tall validation message may cover permission controls');
    StationUI.closeTerm('automation');
  });
  check('schedule validation leaves permission controls reachable', true);
}

let census = null;
try { census = await runCensus({ afterWalk: responsiveChecks }); }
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
