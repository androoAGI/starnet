'use strict';
/* DELEGATION CARD PORTRAITS (Andrew 12-02: "each profile picture of the agent next to the name instead of the red square").
   Each worker row draws that worker's own station figure (AgentPortraits.thumbHTML, the crew rail / Workflow panel well);
   the state lamp is never dropped: it stays a housed square, moved onto the well's lower corner. */
const A = require('assert');
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const js = fs.readFileSync(path.join(root, 'frontend/app/delegated.js'), 'utf8');
const css = fs.readFileSync(path.join(root, 'frontend/css/beat-cards.css'), 'utf8');
let n = 0; const ok = (c, m) => { A.ok(c, m); n++; };

// the row: the figure with its lamp pinned inside one box, then the name; with no portrait module the old bare lamp
ok(/const lamp = '<span class="dg-lamp ' \+ st\.cls \+ \(st\.halted \? ' halted' : ''\) \+ '" aria-hidden="true"><\/span>';/.test(js), 'the row lamp keeps its markup and its state classes');
ok(/AgentPortraits\.thumbHTML\(a\.skin \|\| a\.id === 'ULTRON' \? a : null, 34, 42, 'dg-av'\)/.test(js), 'a worker row draws its own figure at the well size');
ok(/a\.skin \|\| a\.id === 'ULTRON' \? a : null/.test(js), 'a worker gone from the roster shows the silhouette, never the default body');
ok(/typeof AgentPortraits !== 'undefined' && AgentPortraits\.thumbHTML \?/.test(js), 'no portrait module (a bare test page) = no portrait, never a throw');
ok(/\(pic \? '<span class="dg-pic">' \+ pic \+ lamp \+ '<\/span>' : lamp\) \+ '<span class="dg-li-who">'/.test(js), 'the lamp rides inside the figure box, else stands where it always did');
ok(/'<span class="dg-lamp ' \+ tone \+ '" aria-hidden="true"><\/span>'/.test(js), 'the batch lamp in the head stays as it was');

// the look: a recessed well over both lines; the lamp pinned on its corner, still square and housed
const pic = /\.dg-li > \.dg-pic \{([^}]*)\}/.exec(css);
ok(pic && /grid-row: 1 \/ span 2/.test(pic[1]) && /position: relative/.test(pic[1]), 'the figure box spans the name and status lines and anchors its lamp');
const av = /\.dg-pic > \.dg-av \{([^}]*)\}/.exec(css);
ok(av && /border-radius: 6px/.test(av[1]) && /inset 0 0 0 1px/.test(av[1]), 'the figure sits in the recessed well');
const shadows = av ? ((/box-shadow:([^;]*)/.exec(av[1]) || [])[1] || '').split(/,(?![^(]*\))/).map(x => x.trim()) : [];
ok(av && !/(^|[^-])border:/.test(av[1]) && shadows.length && shadows.every(x => x.startsWith('inset ')), 'the well is an inset ring, never a border or an outer glow');
const lamp = /\.dg-pic > \.dg-lamp \{([^}]*)\}/.exec(css);
ok(lamp && /position: absolute/.test(lamp[1]) && /right: -3px/.test(lamp[1]) && /bottom: -3px/.test(lamp[1]), 'the lamp is pinned to the figure\'s lower corner');
ok(lamp && !/border-radius|display: none|opacity: 0|width|height/.test(lamp[1]), 'the lamp is not hidden or reshaped there');
ok(/\.dg-line \.dg-lamp \{[^}]*width: 10px; height: 10px; border-radius: 2px;/.test(css), 'the lamp is still the 10px housed square');
ok(!/grid-template-columns: 10px auto/.test(css), 'no row keeps the old 10px lamp column that would crush the figure');

// friction found on the sweep (12-02): a waiting worker's two keys ran past the card (Deny clipped at TEXT 130), and at
// COMMS's 300px the shared name column left its ask a letter per line
ok(/\.dg-line \.dg-keys \{ display: flex; flex-wrap: wrap; gap: 6px; \}/.test(css), 'Approve once and Deny wrap instead of running off the card');
const narrow = (/@container delegated \(max-width: 420px\) \{([\s\S]*?)\n\}/.exec(css) || [])[1] || '';
for (const [cls, row] of [['.dg-li-who', 1], ['.dg-li-task', 2], ['.dg-li-st', 3], [':is(.dg-key, .dg-keys)', 4]])
  ok(narrow.includes('.dg-li:has(> .dg-pic) > ' + cls + ' { grid-column: 2 / -1; grid-row: ' + row + '; }'), 'narrow COMMS stacks ' + cls + ' beside the figure on line ' + row);
const waitAt = css.indexOf('.dg-li.waiting .dg-li-st { grid-column: 3 / -1'), narrowAt = css.indexOf('@container delegated (max-width: 420px)');
ok(waitAt > 0 && narrowAt > waitAt, 'the narrow stack comes after the waiting row rules, so at equal weight it wins there too');
console.log('delegated-portraits.test: OK (' + n + ' assertions)');
