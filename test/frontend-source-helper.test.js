'use strict';
/* node test/frontend-source-helper.test.js — Wave 0A tests for test/helpers/frontend-source.js
   and the modular route-table.js upgrade. */

const fs = require('node:fs');
const path = require('node:path');
const A = require('./_assert.js');

const ROOT = path.resolve(__dirname, '..');
const HELPER = path.join(__dirname, 'helpers', 'frontend-source.js');
const F = require(HELPER);
const RT = require('./helpers/route-table.js');

// 1. frontendSourceFiles & readFrontendSource
const files = F.frontendSourceFiles();
const rels = files.map(f => f.rel);
A.ok(rels.length > 200, 'frontendSourceFiles discovers the runtime frontend JS modules (' + rels.length + ')');
A.eq(rels, rels.slice().sort(), 'frontendSourceFiles are returned in deterministic sorted order');
A.ok(rels.every(r => (r.startsWith('frontend/app/') || r.startsWith('frontend/js/')) && r.endsWith('.js')),
  'only frontend/app and frontend/js .js files are included');
A.ok(!rels.includes('frontend/app/prop-catalog-data.js'), 'unloaded review catalog dump is excluded');
A.ok(rels.includes('frontend/app/stationui.js') && rels.includes('frontend/app/windows/loops.js'),
  'top-level and nested window modules are both included');

const all = F.readFrontendSource();
A.ok(all.includes('/* ---- frontend/app/stationui.js ---- */\n'), 'concatenated source carries file markers');
A.ok(F.readFrontendSource() === all, 'repeated calls return cached source');

// 2. Domain-scoped readers (primary file comes first)
for (const [dom, primary] of [
  ['stationui', 'frontend/app/stationui.js'],
  ['chat', 'frontend/app/chat.js'],
  ['world', 'frontend/app/world.js'],
  ['build', 'frontend/app/build.js'],
  ['app', 'frontend/app/app.js']
]) {
  const txt = F.readFrontendDomain(dom);
  A.ok(txt.startsWith('/* ---- ' + primary + ' ---- */\n'), dom + ' domain puts primary file first (' + primary + ')');
}
const uiDom = F.readFrontendDomain('stationui');
A.ok(uiDom.includes('/* ---- frontend/app/windows/routines.js ---- */\n'), 'stationui domain includes extracted windows');
const cssDom = F.readFrontendDomain('css');
A.ok(cssDom.includes('/* ---- frontend/css/app.css ---- */\n') && cssDom.includes('/* ---- frontend/css/vector.css ---- */\n'),
  'css domain includes ordered stylesheets');
A.ok(cssDom.indexOf('/* ---- frontend/css/app.css ---- */') < cssDom.indexOf('/* ---- frontend/css/vector.css ---- */'),
  'css domain preserves index.html cascade order');
const appCssAll = F.readAppCss();
A.eq(F.APP_CSS_FILES, ['frontend/css/app.css', 'frontend/css/app-features.css', 'frontend/css/app-windows.css'],
  'APP_CSS_FILES lists the modular app stylesheets in cascade order');
A.ok(
  appCssAll.indexOf('/* ---- frontend/css/app.css ---- */') < appCssAll.indexOf('/* ---- frontend/css/app-features.css ---- */') &&
  appCssAll.indexOf('/* ---- frontend/css/app-features.css ---- */') < appCssAll.indexOf('/* ---- frontend/css/app-windows.css ---- */'),
  'readAppCss concatenates app*.css in exact index.html cascade order'
);

// 3. Function locator & slicer across domains
const loc = F.locateFrontendFunction('buildSettings', 'stationui');
A.ok(loc && loc.rel === 'frontend/app/stationui.js', 'locateFrontendFunction finds inline stationui window builder');
const body = F.frontendFunctionSource('buildSettings', 'stationui');
A.ok(body.startsWith('function buildSettings(') && body.endsWith('}') && body.length > 500,
  'frontendFunctionSource slices buildSettings cleanly');
A.eq(F.frontendFunctionSource('noSuchFrontendFunctionAnywhere99', 'stationui'), '',
  'unknown function returns empty string');
A.eq(F.frontendFileContaining('function buildSettings(', 'stationui'), 'frontend/app/stationui.js',
  'frontendFileContaining identifies the owning file');

// 4. readFrontendFile exact + basename fallback (survives Wave 5 folder moves)
const exactUi = F.readFrontendFile('frontend/app/stationui.js');
A.ok(exactUi.includes('function buildSettings('), 'readFrontendFile reads exact path');
const viaBasename = F.readFrontendFile('frontend/app/core/stationui.js');
A.eq(viaBasename, exactUi, 'readFrontendFile falls back to unique basename when path moves under a subdir');

// 5. Immunity to later fs.readFileSync mocks
{
  delete require.cache[HELPER];
  const fresh = require(HELPER);
  const real = fs.readFileSync;
  fs.readFileSync = () => 'MOCK-FS-SENTINEL';
  let got;
  try { got = fresh.readFrontendDomain('stationui'); } finally { fs.readFileSync = real; }
  A.ok(got.length === uiDom.length && !got.includes('MOCK-FS-SENTINEL'), 'helper is immune to later fs mocks');
}

// 6. route-table.js handles both legacy and Wave 0B declarative route entries + allRoutes
const legacy = RT.parseEntry("{ m: 'POST', exact: '/api/foo', h: handleFoo }");
A.eq([legacy.methods, legacy.match, legacy.handler], [['POST'], "exact '/api/foo'", 'handleFoo'],
  'route-table parses legacy { m, exact, h } route entry');
const decl = RT.parseEntry("{ method: 'POST', exact: '/api/bar', auth: 'desk', handler: handleBar }");
A.eq([decl.methods, decl.match, decl.handler, decl.auth], [['POST'], "exact '/api/bar'", 'handleBar', 'desk'],
  'route-table parses Wave 0B declarative { method, exact, auth, handler } route entry');
const mut = RT.mutatingRoutes(ROOT);
const allR = RT.allRoutes(ROOT);
A.ok(mut.length > 100 && allR.length > mut.length,
  'route-table discovers mutating (' + mut.length + ') and total (' + allR.length + ') routes across index.js and sidecar/routes/');

A.report('frontend-source-helper.test');
