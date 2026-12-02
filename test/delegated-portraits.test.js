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

// the row: portrait first, then the SAME lamp markup the census reads, then the name
ok(/AgentPortraits\.thumbHTML\(a, 34, 42, 'dg-av'\)[\s\S]{0,200}'<span class="dg-lamp ' \+ st\.cls/.test(js), 'a worker row draws its portrait right before its state lamp');
ok(/typeof AgentPortraits !== 'undefined' && AgentPortraits\.thumbHTML \?/.test(js), 'no portrait module (a bare test page) = no portrait, never a throw');
ok(/<span class="dg-lamp ' \+ st\.cls \+ \(st\.halted \? ' halted' : ''\) \+ '" aria-hidden="true"><\/span><span class="dg-li-who">/.test(js), 'the row lamp keeps its markup and its state classes');
ok(/'<span class="dg-lamp ' \+ tone \+ '" aria-hidden="true"><\/span>'/.test(js), 'the batch lamp in the head stays as it was');

// the look: a recessed well over both lines; the lamp on its corner, still square and housed
const av = /\.dg-li > \.dg-av \{([^}]*)\}/.exec(css);
ok(av && /grid-row: 1 \/ span 2/.test(av[1]) && /border-radius: 6px/.test(av[1]) && /inset 0 0 0 1px/.test(av[1]), 'the portrait sits in the recessed well across both lines');
const shadows = av ? ((/box-shadow:([^;]*)/.exec(av[1]) || [])[1] || '').split(/,(?![^(]*\))/).map(x => x.trim()) : [];
ok(av && !/(^|[^-])border:/.test(av[1]) && shadows.length && shadows.every(x => x.startsWith('inset ')), 'the well is an inset ring, never a border or an outer glow');
const lamp = /\.dg-li:has\(> \.dg-av\) > \.dg-lamp \{([^}]*)\}/.exec(css);
ok(lamp && /align-self: end/.test(lamp[1]) && /justify-self: end/.test(lamp[1]), 'the lamp rides the well\'s lower corner');
ok(lamp && !/border-radius|display: none|opacity: 0|width|height/.test(lamp[1]), 'the lamp is not hidden or reshaped there');
ok(/\.dg-line \.dg-lamp \{[^}]*width: 10px; height: 10px; border-radius: 2px;/.test(css), 'the lamp is still the 10px housed square');
ok(!/grid-template-columns: 10px auto/.test(css), 'no row keeps the old 10px lamp column that would crush the portrait');
console.log('delegated-portraits.test: OK (' + n + ' assertions)');
