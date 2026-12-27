'use strict';

const fs = require('node:fs');
const path = require('node:path');
const A = require('./_assert.js');
const { readFrontendFile } = require('./helpers/frontend-source.js');

const root = path.resolve(__dirname, '..');
const ui = readFrontendFile('frontend/app/stationui.js');
const css = fs.readFileSync(path.join(root, 'frontend', 'css', 'app.css'), 'utf8');

// These components landed as one Commander Dossier redesign. A later merge kept the markup but
// dropped its CSS, leaving prompt text overflowing the window and starter chips rendered as raw
// browser controls. Keep the render contract coupled so that class of lost work fails test:fast.
const refreshCss = fs.readFileSync(path.join(root, 'frontend', 'css', 'commander.css'), 'utf8');
const required = [
  'cd-brief', 'cd-brief-head', 'cd-brief-h', 'cd-brief-meter', 'cd-brief-text',
  'cd-brief-empty', 'cd-brief-foot', 'cd-flows', 'cd-flow', 'cd-brief-copy',
  'cd-trim-tag', 'cd-starters', 'cd-starter'
];

for (const cls of required) {
  A.ok(ui.includes(cls), 'Commander Dossier markup still emits .' + cls);
  A.ok(new RegExp('\\.' + cls + '(?:[\\s:{.,>#]|$)').test(css), 'Commander Dossier CSS still styles .' + cls);
}

A.ok(/\.cd-brief-text\s*\{[^}]*white-space:\s*pre-wrap;[^}]*word-break:\s*break-word;/s.test(css),
  'verbatim briefing text wraps inside its terminal well');
A.ok(/\.commander-console \.cd-dims\s*\{[^}]*grid-template-columns:\s*1fr/s.test(refreshCss),
  'Commander detail sections use a readable single column within the console');
// 2026-12-06, the easy-panel pass: the nine topics were three tabs of open boxes (ABOUT YOU, GOALS, PREFERENCES); they are
// ONE list of topic cards on ABOUT YOU now (easy-home.js EasyHome.topics), each opening in place. So the navigation is four
// sections, GOALS and PREFERENCES are topics inside the first, and the old three-tab grid (.cd-dims) is no longer drawn.
for (const section of ['profile', 'briefing', 'sources', 'record']) {
  A.ok(ui.includes("id: '" + section + "', label:"), 'Commander navigation includes ' + section);
}
{
  const from = ui.indexOf("mountConsole(body, 'commander', [");
  const nav = ui.slice(from, ui.indexOf("{ id: 'record', label:", from));
  A.ok(from > 0 && nav.length > 400, 'the Commander navigation is found');
  A.ok(!/id: '(?:goals|preferences)', label:/.test(nav), 'GOALS and PREFERENCES are not tabs of their own any more');
  A.ok(nav.includes('EasyHome.topics(el, dims, cards,') && nav.includes('{ goals: goalsDoor }'),
    'every topic (goals and preferences among them) is one card in the ABOUT YOU list, with the door to QUESTS › Goals inside GOALS');
  A.ok(!ui.includes("'cd-dims'") && !ui.includes('"cd-dims"') && !/mkEl\('div', 'cd-dims/.test(ui), 'the three-tab grid is not drawn');
}
A.ok(ui.includes("className: 'commander-console'"), 'Commander uses its scoped console styling');
A.ok(ui.includes("ta.setAttribute('aria-label', 'Edit ' + dim"), 'detail editor has an accessible label');


A.report('commander-dossier-css.test');
