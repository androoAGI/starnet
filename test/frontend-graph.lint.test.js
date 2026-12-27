'use strict';
/* node test/frontend-graph.lint.test.js — Wave 0A/0C static guard over frontend/index.html asset graph.
   Verifies every <script> and <link rel="stylesheet"> in frontend/index.html exists on disk, has no
   duplicates, and never references paths outside frontend/ (except the explicitly staged /shared/specialties.js). */

const fs = require('node:fs');
const path = require('node:path');
const A = require('./_assert.js');

const ROOT = path.resolve(__dirname, '..');
const FE = path.join(ROOT, 'frontend');
const html = fs.readFileSync(path.join(FE, 'index.html'), 'utf8');

const scripts = [];
for (const m of html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g)) scripts.push(m[1].split(/[?#]/)[0]);

const styles = [];
for (const m of html.matchAll(/<link\b[^>]*\brel="stylesheet"[^>]*\bhref="([^"]+)"/g)) styles.push(m[1].split(/[?#]/)[0]);

A.ok(scripts.length > 150, 'index.html declares its runtime script graph (' + scripts.length + ' scripts)');
A.ok(styles.length > 10, 'index.html declares its stylesheet graph (' + styles.length + ' sheets)');

const seenScripts = new Set();
const dupScripts = [];
const missingScripts = [];
const badExternal = [];
for (const src of scripts) {
  if (seenScripts.has(src)) dupScripts.push(src);
  seenScripts.add(src);
  if (/^https?:\/\//i.test(src)) { badExternal.push(src); continue; }
  if (src === '/shared/specialties.js') {
    if (!fs.existsSync(path.join(ROOT, 'shared', 'specialties.js'))) missingScripts.push(src);
    continue;
  }
  if (src.startsWith('/') || src.includes('..')) { badExternal.push(src); continue; }
  if (!fs.existsSync(path.join(FE, src))) missingScripts.push(src);
}

const seenStyles = new Set();
const dupStyles = [];
const missingStyles = [];
for (const href of styles) {
  if (seenStyles.has(href)) dupStyles.push(href);
  seenStyles.add(href);
  if (/^https?:\/\//i.test(href) || href.startsWith('/') || href.includes('..')) { badExternal.push(href); continue; }
  if (!fs.existsSync(path.join(FE, href))) missingStyles.push(href);
}

A.eq(dupScripts, [], 'no duplicate <script src> entries in frontend/index.html');
A.eq(dupStyles, [], 'no duplicate <link rel="stylesheet"> entries in frontend/index.html');
A.eq(missingScripts, [], 'every <script src> in frontend/index.html exists on disk');
A.eq(missingStyles, [], 'every <link rel="stylesheet"> in frontend/index.html exists on disk');
A.eq(badExternal, [], 'no remote or out-of-frontend asset URLs in frontend/index.html');

// Wave 0C load-order locks: StateBus and LaneRegistry must load after js/util.js and before stationui.js / app.js.
const idxUtil = scripts.indexOf('js/util.js');
const idxStateBus = scripts.indexOf('app/statebus.js');
const idxLaneLoader = scripts.indexOf('app/laneloader.js');
const idxStationUI = scripts.indexOf('app/stationui.js');
const idxApp = scripts.indexOf('app/app.js');

A.ok(idxUtil >= 0, 'frontend/index.html loads js/util.js');
A.ok(idxStateBus >= 0, 'frontend/index.html loads app/statebus.js');
A.ok(idxLaneLoader >= 0, 'frontend/index.html loads app/laneloader.js');
A.ok(idxStationUI >= 0, 'frontend/index.html loads app/stationui.js');
A.ok(idxApp >= 0, 'frontend/index.html loads app/app.js');
A.ok(idxUtil < idxStateBus && idxUtil < idxLaneLoader, 'app/statebus.js and app/laneloader.js load after js/util.js');
A.ok(idxStateBus < idxStationUI && idxStateBus < idxApp, 'app/statebus.js loads before app/stationui.js and app/app.js');
A.ok(idxLaneLoader < idxStationUI && idxLaneLoader < idxApp, 'app/laneloader.js loads before app/stationui.js and app/app.js');

A.report('frontend-graph.lint.test');
