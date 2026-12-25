/* node test/front-doors-tabs.test.js — the one-menu tab strip never throws away unsaved work (sweep 2026-10-02):
   · the lit tab again is a no-op (RECIPES used to close + reopen and drop a recipe in progress);
   · a tab in the SAME window (AUTOMATE's SCHEDULES / GOAL LOOPS / AWAY WORK) meets the unsaved guard (a half-typed
     schedule vanished);
   · the second click on an armed guard switches tabs (it used to close the whole menu);
   · BRIEF's SEE FULL ACCESS opens CONFIG at the ACCESS group (it landed on six folded groups). */
'use strict';
const A = require('./_assert.js');
const fs = require('fs');
const path = require('path');
const ui = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'app', 'stationui.js'), 'utf8');

const sw = ui.slice(ui.indexOf('function switchFamilyTab('), ui.indexOf('function swapInPlace('));
A.ok(sw.length > 0, 'switchFamilyTab exists');
A.ok(/const lit = familyActiveTab\(famId, fromKey\);\s*if \(tab\.k === fromKey && lit && lit\.id === tab\.id\) return;/.test(sw), 'the lit tab again does nothing');
const guard = sw.indexOf('if (w && windowDirty(w) && !w._closeArmed) {');
A.ok(guard > 0, 'a dirty window arms the guard on the first click and never closes on it');
A.ok(guard < sw.indexOf("if (tab.k === fromKey) { openFamilyTab(famId, tab); return; }"), 'the guard also covers a tab in the same window');
A.ok(guard < sw.indexOf('swapInPlace(fromKey'), 'and a tab in another window');
A.ok(!/if \(w && windowDirty\(w\)\) \{ requestCloseTerm\(fromKey\); return; \}/.test(sw), 'an armed second click is not routed to close the menu');
// A warning can change its wording. Run the two presses and verify what they do.
{
  const warning = {}, w = { querySelector: () => warning }, calls = [];
  const ctx = {
    open: { settings: w }, windowDirty: () => true, familyActiveTab: () => ({ id: 'settings' }),
    requestCloseTerm: key => { w._closeArmed = true; calls.push('armed ' + key); },
    swapInPlace: (key, next) => { calls.push('swap ' + key); next(); },
    openFamilyTab: (id, tab) => calls.push('open ' + tab.id)
  };
  require('vm').runInNewContext(A.fnBody(ui, 'function switchFamilyTab(fromKey, famId, tab)'), ctx);
  const press = k => ctx.switchFamilyTab('settings', 'system', { id: k, k });
  press('settings');
  A.eq(calls, [], 'the lit tab leaves the draft alone');
  press('manual');
  A.eq(calls, ['armed settings'], 'first press keeps Settings open');
  A.ok(/again to discard/.test(warning.textContent), 'the warning explains the next press');
  press('manual');
  A.eq(calls, ['armed settings', 'swap settings', 'open manual'], 'the confirmed press opens the requested tab exactly once');
}
// requestCloseTerm arms (never closes) a dirty, un-armed window: the guard's first click is safe
{
  const calls = [], w = { querySelector: () => ({}) };
  const ctx = { open:{workflows:w}, windowDirty:()=>true, clearTimeout(){}, setTimeout:()=>1, sfx(){},
    closeTerm:key=>calls.push([key,w._userClosed]) };
  require('vm').runInNewContext(A.fnBody(ui,'function requestCloseTerm(key)'),ctx);
  ctx.requestCloseTerm('workflows');
  A.ok(w._closeArmed && !w._userClosed && !calls.length,'first close only arms a dirty window and cannot return to Build');
  ctx.requestCloseTerm('workflows');
  A.eq(calls,[['workflows',true]],'a confirmed close marks the return to Build before closing');
  w._closeArmed=false; w._userClosed=false; ctx.windowDirty=()=>false;
  ctx.requestCloseTerm('workflows');
  A.eq(calls,[['workflows',true],['workflows',true]],'a clean window closes in one click');
}

// QA 2026-10-02: a typed one-line draft (TASKS' composer) is unsaved work too — run the REAL windowDirty on fake windows
{
  const wd = ui.slice(ui.indexOf('function windowDirty(w) {'), ui.indexOf('function requestCloseTerm('));
  const vm = require('vm');
  const ctx = {}; vm.createContext(ctx); vm.runInContext(wd, ctx);
  const win = (draftValue) => ({ querySelector: () => null, querySelectorAll: (sel) => (sel === 'input[data-draft]' && draftValue != null ? [{ value: draftValue }] : []) });
  A.eq(ctx.windowDirty(win('send the invoice to Sam')), true, 'a typed task in the TASKS composer arms the guard (a tab click no longer drops it)');
  A.eq(ctx.windowDirty(win('   ')), false, 'an empty composer is clean');
  A.eq(ctx.windowDirty(win(null)), false, 'a window without a draft input is clean');
  A.ok(/<textarea id="kb-in" data-draft /.test(ui), 'the TASKS composer is marked as a draft input');
  // A typed textarea arms the guard. Work's Inbox keeps its own text through a close, so "discard" would not be true there.
  const typed = kept => ({ querySelectorAll: () => [], querySelector: sel => sel.startsWith('textarea[data-dirty="1"]') && !(kept && sel.includes(':not([data-kept])')) ? {} : null });
  A.eq([ctx.windowDirty(typed(false)), ctx.windowDirty(typed(true))], [true, false], 'only text that closing would lose asks for a second press');
}
A.ok(/\[data-access-full\]'\)\.onclick = \(\) => \{ cfOpen\.set\(a\.id \+ ':cf-grp-behaves', true\); consoleSection\['agents'\] = 'config';/.test(ui), 'SEE FULL ACCESS opens the ACCESS group');
A.ok(/\{ id: 'cf-grp-behaves', label: 'ACCESS' \}/.test(ui) && /const key = a\.id \+ ':' \+ g\.id;[\s\S]{0,200}cfOpen\.get\(key\) \? ' open'/.test(ui), 'the ACCESS group reads its open state from cfOpen by agent + group id');

// a remembered SETTINGS section that was renamed (LIVE VOICE -> LOOK & SOUND, models -> providers) reopens on its new page
A.ok(/if \(key === 'settings' && \(activeId === 'models' \|\| activeId === 'livevoice'\)\) activeId = activeId === 'models' \? 'providers' : 'appearance';/.test(ui), 'mountConsole applies the same section aliases openTerm does');
// the rating card's "missed" thumb is the up-thumb SVG flipped: the flip must hold in EVERY skin (HUD mode, ?glass=0),
// not only inside the glass skin, or both thumbs point up and the right-hand one files a miss (sweep 10-02)
const appCss = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'css', 'app.css'), 'utf8');
A.ok(/^\.thumb-down \.thumb-px \{ transform: rotate\(180deg\); \}/m.test(appCss), 'app.css flips the down-thumb unscoped');
// Exercise the actual cold entry, tab routing and suspended draft path. A remembered
// secondary tab must not divert a fresh open, or overwrite an existing draft.
{
  const vm = require('vm');
  const fam = ui.slice(ui.indexOf('const FAMILIES = {'), ui.indexOf('function familyActiveTab('));
  const functions = ['function showTerm(key, section)', 'function windowDirty(w)', 'function toggleDockWindows(keys)', 'function toggleTerm(key, title, builder, opts)', 'function toggleFamily(famId)', 'function openFamilyTab(famId, tab)', 'function rememberFamilyTab(famId, tabId)'];
  const calls = [];
  let intent = 'recipes';
  const ctx = {
    open: {}, suspended: {}, store: { famLast: { crew: 'commander', connect: 'channels', system: 'manual' } },
    present: [{ id: 'nova' }, { id: 'mina' }], sel: 0, consoleSection: { agents: 'memory', settings: 'budget' },
    Marketplace: { currentIntent: () => intent },
    App: { currentAgent: () => ({ id: 'nova' }), railAgentFilter: () => 'mina', openSummonBay: () => calls.push('recruit') },
    TERM_ALIAS: {}, shown: key => ({ key, open: true }),
    save() {}, openTerm: (key, section) => calls.push([key, section]), resumeTerm: key => calls.push(['resume', key])
  };
  vm.runInNewContext([fam, ...functions.map(name => A.fnBody(ui, name)), 'this.families = FAMILIES;'].join('\n'), ctx);
  const tabs = id => ctx.families[id].tabs.map(t => [t.id, t.k]);
  A.eq(Object.keys(ctx.families).sort(), ['connect', 'crew', 'system'], 'only the three multi-view docks have tabs');
  A.eq(tabs('crew'), [['agents', 'agents'], ['recruit', 'marketplace'], ['commander', 'commander'], ['quests', 'quests']], 'Crew has a direct Quests tab alongside Agents, Recruit and You');
  A.eq(ctx.familyOf('quests'), 'crew', 'the quest log shares Crew navigation');
  ctx.openFamilyTab('crew', ctx.families.crew.tabs.find(t => t.id === 'quests'));
  A.eq(calls.splice(0), [['quests', 'available']], 'Crew opens Next Steps, leaving Pass to the Commander gauge');
  A.eq(tabs('connect'), [['abilities', 'connectors'], ['channels', 'messaging']], 'Abilities and Channels use separate windows');
  A.eq(tabs('system'), [['settings', 'settings'], ['updates', 'updates'], ['manual', 'manual']], 'System has only settings, updates and help');
  A.eq(ctx.familyOf('notifs'), null, 'the bell does not activate a dock family');
  ctx.toggleFamily('connect');
  ctx.toggleFamily('system');
  ctx.toggleFamily('crew');
  A.eq(calls.splice(0), [['connectors', 'catalog'], ['settings', undefined], ['agents', undefined]], 'closed buttons open Services, Settings and Agents');
  A.eq([ctx.sel, ctx.consoleSection.agents, ctx.consoleSection.settings], [1, 'brief', 'budget'], 'Crew opens the selected Brief and System respects the saved section');
  A.eq(ctx.familyOf('marketplace'), null, 'recipes are not part of Crew');
  intent = 'recruit';
  A.eq(ctx.familyOf('marketplace'), 'crew', 'recruitment belongs to Crew');
  ctx.openFamilyTab('crew', ctx.families.crew.tabs.find(t => t.id === 'recruit'));
  ctx.present = [];
  ctx.toggleFamily('crew');
  A.eq(calls.splice(0), ['recruit', 'recruit'], 'the tab and a fresh empty roster both enter the recruitment bay');
  ctx.App.currentAgent = () => null;
  ctx.toggleFamily('crew');
  A.eq(calls.splice(0), [['agents', undefined]], 'an uninitialized roster still opens Crew when recruitment has no current agent');
  ctx.openFamilyTab('system', ctx.families.system.tabs.find(t => t.id === 'updates'));
  ctx.openFamilyTab('crew', ctx.families.crew.tabs.find(t => t.id === 'commander'));
  A.eq(calls.splice(0), [['updates', undefined], ['commander', undefined]], 'Updates and You open their panels via the same tab handler');
  ctx.open.messaging = { style: { zIndex: 1 } };
  ctx.suspended.messaging = true;
  ctx.toggleFamily('connect');
  A.eq(calls, [['resume', 'messaging']], 'a suspended Channels draft wins over the Services default');
}
// org D9 (10-14): a door that moves an OPEN menu window to another section (AWAY WORK while SCHEDULES shows) lights that tab too
A.ok(/if \(suspended\[key\]\) resumeTerm\(key\);[\s\S]{0,300}if \(section\) \{ const word = w\.querySelector\('\.con-search-in'\), tab = key === 'settings' && [^;]+; if \(tab\) \{ tab\.click\(\); w\._sections\?\.\[section\]\?\.\(\); \} else \{ if \(word\) word\.value = ''; rerender\(key, !\(windowDirty\(w\) && w\.classList\.contains\('console'\)\)\); \} syncFamilyTabs\(w, key\); \}/.test(ui),
  'openTerm on an open window drops the search word, re-renders the section and re-syncs the menu tab strip (SETTINGS with something typed only turns the page: dock-terms-open.test.js)');

/* 0.14.1 review (window-open lag lane): a sheet is seated the moment its frame mounts (SEAT BEFORE BUILD), reading its OWN
   dock state. A deep link to a sibling tab (TASKS' ▸ DELIVERABLES → openTerm('deliverables')) swapped in place without
   naming the window, so the source's docked height was carried only AFTER the seat and the switch snapped to the sibling's
   own height. Run the REAL swapInPlace: the height the opening sheet is seated at must be the source's. */
{
  const vm = require('vm');
  const src = A.fnBody(ui, 'function swapInPlace(fromKey, openNext, toKey)');
  const run = (toKeyArg, defaults = false) => {
    const seatedAt = [];
    const ctx = {
      termPos: { tasks: { left: 40, top: 300 } }, termSize: {}, store: { termDock: { tasks: { height: 610, expanded: false }, deliverables: { height: 260, expanded: false } } },
      open: { tasks: {} }, save() {}, closeTerm(k) { delete ctx.open[k]; }, placeTerm() {}, familyOf: () => 'mywork',
      document: { body: { setAttribute() {}, removeAttribute() {} } }, setTimeout: () => 0, clearTimeout() {}
    };
    if (defaults) {
      delete ctx.termPos.tasks;
      delete ctx.store.termDock.tasks;
      ctx.termSize.deliverables = { width: 720 };
    }
    // the opener = toggleTerm: the sheet seats from the store the moment it mounts; a later re-seat reads it again
    const openDeliverables = () => {
      const w = { _reseatDock: () => seatedAt.push(ctx.store.termDock.deliverables.height) };
      ctx.open.deliverables = w;
      seatedAt.push(ctx.store.termDock.deliverables?.height ?? ctx.termSize.deliverables?.width ?? 'default');
    };
    vm.createContext(ctx); vm.runInContext(src + '\nthis.swapInPlace = swapInPlace;', ctx);
    ctx.swapInPlace('tasks', openDeliverables, toKeyArg);
    return seatedAt;
  };
  A.eq(run('deliverables').join(','), '610', 'a named swap carries the source\'s docked height before the sheet seats (it opens at 610, never at its own 260)');
  A.eq(run('deliverables', true)[0], 'default', 'an unresized source clears stale destination size and docking before paint');
  A.eq(run(undefined).slice(-1)[0], 610, 'an unnamed swap re-seats the opened sheet from the carried height (its last seat is the source\'s 610)');
  A.ok(/swapInPlace\(sib, \(\) => toggleTerm\(key, def\[0\], def\[1\], def\[2\]\), key\)/.test(ui), 'openTerm\'s sibling switch names the window it opens');
  const glass = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'app', 'glass-demo.js'), 'utf8');
  A.ok(/w\._reseatDock = \(\) => \{[\s\S]{0,260}_readDockState\(\)[\s\S]{0,200}seat\(w,s\);/.test(glass), 'a sheet can re-seat from its (carried) dock state');
}
A.report('front-doors-tabs');
