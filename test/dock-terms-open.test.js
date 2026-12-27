/* node test/dock-terms-open.test.js — the dock routes to QUEST LOG and UPDATE CENTER.
   CREW → QUESTS and SYSTEM → UPDATES both reach a real builder. APPS still
   uses the direct data-term route. Guard both paths and their shared builder map. */
'use strict';
const A = require('./_assert.js');
const fs = require('fs');

const html = fs.readFileSync(require.resolve('../frontend/index.html'), 'utf8');
const sui = fs.readFileSync(require.resolve('../frontend/app/stationui.js'), 'utf8');

// Direct dock buttons still toggle the builder named by data-term.
A.ok(/<button [^>]*id="bb-apps"[^>]*data-term="apps"/.test(html) &&
  /querySelectorAll\('#bottombar \[data-term\]'\)[\s\S]{0,200}addEventListener\('click'/.test(sui),
  'the direct Apps button is included in the dock click binding');
A.ok(/const k = b\.dataset\.term, def = BUILDERS\[k\];[\s\S]{0,80}toggleTerm\(k, def\[0\], def\[1\], def\[2\]\)/.test(sui),
  'the dock-button click opens the window keyed by data-term via BUILDERS[k] → toggleTerm');

// The two tabbed dock buttons open their own family. Exercise the tab registry
// itself so a stale label or another reference to the window cannot pass.
A.ok(/querySelectorAll\('\.bb-grp\[data-family\]'\)[\s\S]{0,100}addEventListener\('click', \(\) => toggleFamily\(b\.dataset\.family\)/.test(sui),
  'the family binding includes Crew and Connect in the dock and System on the top rail');
A.ok(/querySelectorAll\('\[data-fam-tab\]'\)[\s\S]{0,100}addEventListener\('click'[\s\S]{0,160}switchFamilyTab\(key, famId, tab\)/.test(sui),
  'tab clicks select the corresponding family destination');
const registry = sui.slice(sui.indexOf('const FAMILIES = {'), sui.indexOf('function familyOf('));
const families = require('node:vm').runInNewContext(registry + '\nFAMILIES');
for (const [family, label, target] of [['crew', 'YOU', 'commander'], ['crew', 'QUESTS', 'quests'], ['system', 'UPDATES', 'updates']]) {
  A.ok(new RegExp('<button [^>]*id="bb-' + family + '"[^>]*data-family="' + family + '"').test(html),
    'the dock contains a button for ' + family);
  A.eq(families[family].tabs.find(t => t.label === label)?.k, target, family + ' → ' + label + ' targets ' + target);
}

const TERMS = [
  { key: 'quests', title: 'QUEST LOG', builder: 'buildQuests' },
  { key: 'updates', title: 'UPDATES', builder: 'buildUpdates' }
];
for (const t of TERMS) {
  if (t.key==='quests') A.ok(sui.includes("mkEl('button', 'bb sm', 'Quests ›')") &&
    sui.includes("questsKey.onclick = () => navigateWork('commander','quests')"), 'Commander profile opens the same QUESTS builder');
  // BUILDERS[key] = ['TITLE', builderFn, ...] — assert the title + builder are bound to this key.
  const entry = new RegExp(t.key + ':\\s*\\[\\s*\'' + t.title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\'[\\s\\S]{0,40}?' + t.builder + '\\b');
  A.ok(entry.test(sui), 'BUILDERS.' + t.key + " maps to ['" + t.title + "', " + t.builder + ', …] (title + builder bound to the dock key)');
  A.ok(new RegExp('function ' + t.builder + '\\b').test(sui) || new RegExp(t.builder + '\\s*=\\s*function').test(sui) || new RegExp('const ' + t.builder + '\\s*=').test(sui),
    t.builder + ' is a defined window builder (the OPEN produces a real panel, never a dead key)');
}

// openTerm (the deep-link door the mission board / quest-review rows use to reach the SAME window) also
// routes through BUILDERS, so a beginner reaches the QUEST LOG from either the dock OR a projection click.
A.ok(/function openTerm\(key, section\)[\s\S]{0,300}const def = BUILDERS\[key\]/.test(sui),
  'openTerm(key) resolves the SAME BUILDERS map (dock button + projection deep-links share one open path)');

// Another page of SETTINGS while something typed is not saved: its tab is pressed, so nothing is drawn again (a limit whose field is filled in
// after the station answered had no place to go back to).
{
  const calls = []; let dirty = true;
  const tab = { click: () => calls.push('tab') }, word = { value: '' };
  const win = { classList: { contains: c => c === 'console' }, style: {}, contains: () => true, focus() {}, querySelector: sel => sel === '#con-tab-settings-usage' ? tab : sel === '.con-search-in' ? word : null };
  const ctx = { TERM_ALIAS: {}, SECTION_ALIAS: {}, BUILDERS: { settings: ['SETTINGS', () => {}], connectors: ['CONNECT', () => {}] }, open: { settings: win, connectors: Object.assign({}, win, { querySelector: () => tab }) }, suspended: {}, consoleSection: {}, U: { zTop: () => 5 }, document: { activeElement: null }, familyOf: () => null,
    windowDirty: () => dirty, rerender: (k, fresh) => calls.push('drawn ' + fresh), syncFamilyTabs() {}, resumeTerm() {}, sfx() {} };
  const vm = require('node:vm'); vm.createContext(ctx); vm.runInContext(A.fnBody(sui, 'function openTerm(') + '\nthis.go = openTerm;', ctx);
  ctx.go('settings', 'usage'); A.eq(calls.splice(0), ['tab'], 'typed and not saved: the page is shown as it stands');
  win._sections = { usage: () => calls.push('read anew') };
  ctx.go('settings', 'usage'); A.eq(calls.splice(0), ['tab', 'read anew'], 'a page that reads its own numbers does so: the limit just reached is why the person was sent there');
  delete win._sections; A.ok(/readUsage\(\); \}\); \}; sectionsOf\(body\)\.budget = refresh;/.test(sui), 'and USAGE is such a page');
  ctx.go('settings', 'gone'); A.eq(calls.splice(0), ['drawn false'], 'a page this window has no tab for is drawn, and keeps what is typed');
  ctx.go('connectors', 'agent'); A.eq(calls.splice(0), ['drawn false'], 'the other consoles are drawn: a door may have asked for one agent or one service');
  dirty = false; ctx.go('settings', 'usage'); A.eq(calls.splice(0), ['drawn true'], 'nothing typed: drawn new, as before');
}
// Use the real toggle, including the guard, without building an entire station.
{
  const events = [], ctx = {
    open: {}, suspended: {}, U: { zTop: () => 20 }, sfx() {},
    termFocusables: () => [], windowDirty: w => !!w.dirty,
    setTimeout: () => 1, clearTimeout() {},
    closeTerm(k) { events.push('close ' + k); delete ctx.open[k]; },
    resumeTerm(k) { delete ctx.suspended[k]; events.push('resume ' + k); }
  };
  const src = ['toggleDockWindows', 'toggleTerm', 'requestCloseTerm', 'workDockKeys', 'toggleWork']
    .map(name => A.fnBody(sui, 'function ' + name + '(')).join('\n');
  require('node:vm').runInNewContext(src, ctx);
  const mount = (key, zIndex, viaWork = false) => ctx.open[key] = {
    style: { zIndex }, focus: () => events.push('focus ' + key),
    querySelector: sel => sel === '.work-path[data-via-work] .work-back' && viaWork
  };
  A.ok(/StationUI\.toggleWork\(\)/.test(fs.readFileSync(require.resolve('../frontend/app/navdock.js'), 'utf8')),
    'Work checks for a mounted destination before opening Home');
  A.eq(ctx.toggleWork(), false, 'first press may open Home');
  for (const key of ['tasks','automation','deliverables']) {
    mount(key, 4);
    A.eq(ctx.toggleWork(), false, 'direct ' + key + ' does not steal Work');
  }
  mount('workflows', 9);
  A.ok(ctx.toggleWork(), 'second press handles Work');
  A.eq(events.splice(0), ['close workflows'], 'the Work key closes its frontmost panel');
  A.eq(ctx.toggleWork(), false, 'next press may open Home again');

  const draft = mount('workflows', 10);
  ctx.suspended.workflows = true;
  mount('tasks', 2, true);
  mount('apps', 6);
  ctx.toggleWork();
  ctx.toggleWork();
  A.eq(events.splice(0), ['focus tasks', 'close tasks'], 'raise a buried Work detail, then close it');
  A.ok(ctx.open.workflows === draft && ctx.suspended.workflows, 'the parent kept for Back stays intact');
  ctx.toggleWork();
  A.eq(events.splice(0), ['resume workflows'], 'the Work key can return to the draft');
  delete ctx.open.workflows;
  for (const key of ['agents','connectors','apps']) {
    const w = mount(key, 1);
    const warning = { hidden: true };
    w.dirty = true;
    w.querySelector = () => warning;
    ctx.toggleDockWindows([key]);
    A.eq(events.splice(0), ['focus ' + key], 'raise a covered ' + key + ' without arming discard');
    ctx.toggleDockWindows([key]);
    A.ok(ctx.open[key] === w && !warning.hidden && w._closeArmed, key + ' warns before closing an edited panel');
    ctx.toggleDockWindows([key]);
    A.eq(events.splice(0), ['close ' + key], 'a confirmed press closes ' + key + ' once');
    A.ok(w._userClosed, 'a dock close has the same semantics as X');
  }
}
A.report('dock-terms-open.test');
