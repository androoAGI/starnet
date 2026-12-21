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
  { key: 'updates', title: 'UPDATE CENTER', builder: 'buildUpdates' }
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

// A press can arrive while a Work child or a different window is covering the editor.
{
  const events = [], ctx = {
    open: {}, minimized: {}, U: { zTop: () => 9 }, sfx() {},
    minimizeTerm(k) { ctx.minimized[k] = true; events.push('hide ' + k); },
    restoreTerm(k) { delete ctx.minimized[k]; events.push('restore ' + k); }
  };
  const src = [A.fnBody(sui, 'function toggleDockWindows('), A.fnBody(sui, 'function workDockKeys()'), A.fnBody(sui, 'function toggleWork()')].join('\n');
  require('node:vm').runInNewContext(src, ctx);
  A.ok(/StationUI\.toggleWork\(\)/.test(fs.readFileSync(require.resolve('../frontend/app/navdock.js'), 'utf8')),
    'the Work key handles an existing window before it considers opening Home');
  A.eq(ctx.toggleWork(), false, 'first press may open Home');
  for (const key of ['tasks','automation','deliverables']) {
    ctx.open[key] = { style:{ zIndex: '4' }, querySelector: () => null };
    A.eq(ctx.toggleWork(), false, 'direct ' + key + ' does not steal Work');
  }
  const draft = { style: { zIndex: '1' }, value: 'keep this draft' };
  ctx.open.workflows = draft;
  A.ok(ctx.toggleWork() && ctx.toggleWork(), 'repeat presses handled without rebuilding Home');
  A.eq(events.splice(0), ['hide workflows','restore workflows'], 'the same draft collapses and comes back');
  ctx.minimized.workflows = true;
  ctx.open.tasks = { style: { zIndex: '2' }, querySelector: sel => sel === '.work-path[data-via-work] .work-back' };
  ctx.open.apps = { style: { zIndex: '3' } };
  ctx.toggleWork();
  A.eq(ctx.open.tasks.style.zIndex, '2', 'a repeated Work press collapses even a buried child');
  ctx.toggleWork();
  A.eq(events, ['hide tasks', 'restore tasks'], 'nested Work sheet is the one toggled');
  A.ok(ctx.open.workflows === draft && ctx.minimized.workflows, 'hidden editor was left intact');
  events.length = 0;
  for (const other of ['agents','connectors','apps']) {
    ctx.open[other] = { style: { zIndex: '1' } };
    ctx.toggleDockWindows([other]);
    ctx.toggleDockWindows([other]);
    A.eq(events.splice(0), ['hide ' + other, 'restore ' + other], 'buried ' + other + ' collapses, then restores');
  }
}
A.report('dock-terms-open.test');
