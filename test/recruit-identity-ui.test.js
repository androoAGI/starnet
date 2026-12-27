/* node test/recruit-identity-ui.test.js — PU-08 display identity wiring.
   Locks the Recruitment Bay candidate, validation, summon, and duplicate-rendering seams. */
'use strict';
const A = require('./_assert.js');
const vm = require('node:vm');
const fs = require('fs'); const path = require('path');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const app = read('frontend/app/app.js');
const mkt = read('frontend/app/marketplace.js');
const ui = read('frontend/app/stationui.js');
const chat = read('frontend/app/chat.js');
const world = read('frontend/app/world.js');

// Render the actual dossier before SkinStage mounts or a sprite manifest resolves.
// Bind only the view under test and its inputs in the test copy of the module.
const job = { id: 'pilot', name: 'Pilot', tagline: 'Plot a course', blurb: 'Plans routes.', purpose: 'Find a path.' };
const bay = vm.runInNewContext(read('frontend/app/data-shim.js') + '\n' + mkt.replace(
  'return { open, close, refreshIfOpen,',
  `return { preview(skin, name) {
    ctx = { mode: 'pick', summon: true };
    pickedSummonSkin = skin;
    pickedSummonName = name;
    return agentDossierHTML();
  }, marks(on, where) {
    const seen = {}; root = { classList: { toggle(c, v) { seen[c] = !!v; } }, querySelector: s => s === '#mkt-stage' ? {} : null }; tab = on; view = where;
    try { renderStage(); } catch (_) {}   // the page's own wiring needs a real page: only its marks are read
    root = null; return seen;
  }, open, close, refreshIfOpen,`
) + '\nMarketplace', { U: require('../frontend/js/util.js'), Specialties: { builtins: () => [job] } });
const fresh = bay.preview(null, '');
const alternate = bay.preview('astronaut', 'ORBIT');
A.ok(fresh.includes('id="mkt-skin-stage-img" src="assets/sprites/approved_android/rot_south.png" alt=""') &&
  fresh.includes('id="mkt-skin-stage-name">Cadet</span>'), 'the first render has a real Cadet portrait and caption before the walk frames load');
A.ok(alternate.includes('id="mkt-skin-stage-img" src="assets/sprites/approved_astronaut/rot_south.png"') &&
  alternate.includes('id="mkt-skin-stage-name">Retro Astronaut</span>') &&
  alternate.includes('class="mkt-candidate-name">ORBIT</span>'), 'changing classes keeps both the selected character and the typed name');
A.ok(fresh.includes('Plot a course') && fresh.indexOf('Plans routes.') > fresh.indexOf('id="recruit-panel-2"') &&
  !fresh.includes('mkt-appearance-heading'), 'the full brief is in Role and the appearance picker has one heading');
const pasted = bay.preview(null, 'A'.repeat(200));
A.ok(pasted.includes('aria-invalid="true"') && pasted.includes('200 / 18') && pasted.includes('class="mkt-candidate-name"></span>'),
  'an invalid long paste stays in the field without expanding the pinned action');

// S-A 2026-12-24: the suggested name is a suggestion, and nothing is counted before a letter is typed
A.ok(/<span class="mkt-name-count"><\/span>/.test(fresh) && alternate.includes('5 / 18'), 'an empty NAME box shows no count; a typed name does');
const baySheet = read('frontend/css/marketplace.css').replace(/\/\*[\s\S]*?\*\//g, '');
A.ok(/\.mkt-namebar \.mkt-in::placeholder \{[^}]*color: var\(--ph-dim\)/.test(baySheet) && !/#mkt-summon-name[^{]*::placeholder/.test(baySheet), 'the suggested name is dim, as it was in 0.16.0, never as bright as a typed one');
const roleOf = html => html.slice(html.indexOf('id="recruit-panel-2"'));
Object.assign(job, { tagline: '', blurb: '', purpose: 'Checks every invoice.' });
A.ok(roleOf(bay.preview(null, '')).includes('<p class="mkt-agent-purpose">Checks every invoice.</p>'), 'the Role page of a class with only a name and a job shows the job, never an empty gap');
// AGY-24: nothing on the two pages is written smaller than 14px, and no dead legend explains signs no card shows
const tiny = (baySheet.match(/font(?:-size)?:\s*(?:[a-z]+\s+)*[\d.]+px/g) || []).filter(d => parseFloat(d.replace(/^\D+/, '')) < 14);
A.eq(tiny.length, 0, 'marketplace.css has no text under 14px (' + tiny.slice(0, 5).join(', ') + ')');
A.ok(!/footLegendHTML|mkt-foot-legend/.test(mkt), 'no legend for the signs the cards no longer show');
// one name for one thing: what a recipe makes is a schedule, as WORK › AUTOMATIONS › SCHEDULES calls it
for (const old of ["◷ MAKE ROUTINE'", '◷ MAKE ROUTINE<', '</span> live as a routine', 'becomes a ROUTINE you', "'routine saved: '", "'routine scheduled: '", 'add one in ⇄ ABILITIES'])
  A.ok(!mkt.includes(old), 'the library speaks of schedules, never of a "routine": ' + old);

A.ok(/AgentId\.allocName\([^\n]+liveAgents\(\)/.test(app), 'summon derives a collision-free default display name from the live roster');
A.ok(/nextAgentName:/.test(app), 'the bay receives the same live default-name allocator used by summon');
A.ok(/function summonCandidateName\(/.test(mkt), 'the bay has one candidate-name resolver for summary, CTA, and payload');
A.ok(/agentName:\s*summonCandidateName\(s\)/.test(mkt), 'the exact visible candidate is handed to summon');
A.ok(!/id="mkt-summon-name"[^>]*maxlength="18"/.test(mkt), 'the summon input does not silently truncate pasted text');
A.ok(/mkt-name-count/.test(mkt) && /NAME_MAX/.test(mkt), 'the summon input renders a live used / 18 counter');
A.ok(/nameIssue/.test(mkt) && /too long/i.test(mkt), 'over-cap names receive clear inline validation');
A.ok(/nameConflict/.test(mkt) && /duplicate/i.test(mkt), 'explicit duplicate names receive an inline warning and confirmation path');
A.ok(/duplicateAgentName/.test(ui), 'crew roster duplicate labels include a stable secondary id');
A.ok(/duplicateAgentName/.test(chat), 'COMMS duplicate labels include a stable secondary id');
/* CUSTOM CLASS (12-24): the bar of the class list stood over the form, and a letter in its search or a filter drew the page again: the name and
   the job typed in the form were gone. A form of RECRUIT has no such bar; the list, and the task library, keep theirs. */
A.eq([['agents', 'build'], ['agents', 'grid'], ['recipes', 'grid'], ['recipes', 'launch'], ['recipes', 'recipesave']].map(p => bay.marks(...p)['mkt-classform']), [true, false, false, false, true], 'the forms of RECRUIT are marked, and the one that writes a task: its words were lost the same way');
A.ok(/:is\(\.mkt-firstvalue,\.mkt-classform\) :is\(\.mkt-lanes,\.mkt-lanes-lbl,\.mkt-import,\.mkt-search\),\.mkt-classform \.mkt-bar\{display:none!important\}/.test(read('frontend/css/workhub.css')), 'and the mark takes the search, the filters and IMPORT AGENT away, also where a wide library lays its bar out as a grid');

A.ok(/floorDisplayName/.test(world) && /\[/.test(world), 'floor hover labels disambiguate historical duplicate names without renaming them');
A.ok(/serializeAgentLite[\s\S]{0,180}name:\s*a\.name/.test(app), 'the distinct summoned display name persists in the saved roster');
A.ok(/function rehydrateRoster[\s\S]{0,700}name:\s*s\.name/.test(app), 'reload restores the exact persisted display name');

A.report('recruit-identity-ui.test');
