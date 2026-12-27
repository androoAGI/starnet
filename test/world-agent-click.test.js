/* node test/world-agent-click.test.js — every visible floor body opens its own AGENT DOSSIER.

   The regression had two coupled causes: world.js discarded every agentHit that was not the hero, and
   app.js hard-coded the surviving click to StationUI.openAgent(0). The canvas and app are browser IIFEs,
   so this test executes the id-to-roster-index resolver against a two-agent station and source-locks the
   mouse-up seam that supplies the clicked body's stable id. Live canvas proof remains part of verification. */
'use strict';
const fs = require('fs');
const path = require('path');
const A = require('./_assert.js');

const readApp = root => fs.readFileSync(path.join(__dirname, '..', root, 'app', 'app.js'), 'utf8');
const readWorld = root => fs.readFileSync(path.join(__dirname, '..', root, 'app', 'world.js'), 'utf8');
const appSrc = readApp('frontend');
const worldSrc = readWorld('frontend');

/* ---- 1. Execute the app-side resolver: stable id -> the matching dossier roster index. ---- */
const resolverMatch = appSrc.match(/function openWorldAgent\(agentId, dossier\) \{[\s\S]*?\n  \}/);
A.ok(resolverMatch, 'app.js defines the world-body -> dossier resolver');
if (!resolverMatch) { A.report('world-agent-click.test'); process.exit(); }

const roster = [{ id: 'agent', name: 'NOVA' }, { id: 'strategist-1', name: 'STRATEGIST' }];
const opened = [], talked = [];
let crewRail = false;
// eslint-disable-next-line no-new-func
const openWorldAgent = new Function('liveAgents', 'StationUI', 'CrewRail', resolverMatch[0] + '; return openWorldAgent;')(
  () => roster.slice(),
  { openAgent: i => opened.push(i) },
  { talk: id => { if (crewRail) talked.push(id); return crewRail; } }
);

A.eq(openWorldAgent('agent'), true, 'the Overseer body remains clickable');
A.eq(opened, [0], 'the Overseer opens roster index 0');
A.eq(openWorldAgent('strategist-1'), true, 'a specialist body is clickable too');
A.eq(opened, [0, 1], 'the specialist opens its own dossier index, not the Overseer');
A.eq(openWorldAgent('stale-agent'), false, 'a stale world body fails closed');
A.eq(opened, [0, 1], 'a stale body never opens the wrong dossier');
// with the crew list on: a click talks, the right button opens the dossier, as the manual says (0.16.0 opened it with either button)
crewRail = true; openWorldAgent('strategist-1'); openWorldAgent('strategist-1', true);
A.eq([talked, opened], [['strategist-1'], [0, 1, 1]], 'a click opens the chat, the right button the dossier');

/* ---- 2. Lock the canvas seam: the shared agentHit result supplies its id for hero or crew. ---- */
const mouseup = worldSrc.slice(worldSrc.indexOf("cv.addEventListener('mouseup'"), worldSrc.indexOf("cv.addEventListener('mouseleave'"));
A.ok(mouseup.length > 0, 'world.js mouse-up handler is present');
A.ok(/const hit = agentHit\(wp\)/.test(mouseup), 'mouse-up captures the same body hit used by hover');
A.ok(/if \(hit\) \{[\s\S]*?onClick\(hit\.agentId \|\| hit\.id, ev\.button === 2\)/.test(mouseup), 'every hit body sends its stable roster id through the click callback');
A.ok(!/agentHit\(wp\) === agent/.test(mouseup), 'the old hero-only click gate is gone');
A.ok(/if \(hit === agent && activity !== 'task'\)/.test(mouseup), 'the greeting animation remains hero-only');
A.ok(/World\.setOnClick\(openWorldAgent\)/.test(appSrc), 'the world click callback is wired to the id resolver');
A.ok(!/World\.setOnClick\([^\n]*openAgent\(0\)/.test(appSrc), 'the hard-coded Overseer dossier callback is gone');



/* Curve regression: execute the real input conversion against independently projected
   visible points. CSS size/backing size, camera pan/zoom and both CRT presets vary. */
const vm = require('node:vm');
const mapping = ['toCanvas', 'uncurvePoint', 'curvePoint', 'toWorld', 'overAmt']
  .map(name => A.fnBody(worldSrc, 'function ' + name + '(')).join('\n');
const sandbox = {
  CRT: { curve: .09, over: 1.2 },
  document: { body: { classList: { contains: () => false } } },
  cv: { width: 1600, height: 900, getBoundingClientRect: () => ({ left: 37, top: 83, width: 800, height: 450 }) },
  panX: 125, panY: -63, scale: .8,
  // toCanvas reads the rect through U.pointerRect (js/util.js; WebKit TEXT SIZE correction, locked by
  // webkit-zoom-pointer.test) — an engine whose rects carry the zoom gets the plain rect, which is this canvas
  U: { pointerRect: el => el.getBoundingClientRect() },
};
vm.createContext(sandbox); vm.runInContext(mapping, sandbox);
for (const [curve, over] of [[.09,1.2],[.04,1.08],[0,1.2]]) {
  sandbox.CRT.curve = curve; sandbox.CRT.over = over;
  for (const [fx,fy] of [[.5,.5],[.15,.5],[.85,.5],[.2,.2],[.8,.8],[.8,.2],[.2,.8]]) {
    const sx=fx*1600, sy=fy*900, nx=fx*2-1, ny=fy*2-1;
    const f=curve>0 ? (1-curve*(nx*nx+ny*ny))*over : 1;
    const x=800+nx*f*800,y=450+ny*f*450;
    const actual=sandbox.toWorld({clientX:37+x/2,clientY:83+y/2});
    A.ok(actual && Math.abs(actual.x-(sx-125)/.8)<.001 && Math.abs(actual.y-(sy+63)/.8)<.001,
      `visible body maps to its world hitbox: curve=${curve}, position=${fx},${fy}`);
  }
}
sandbox.CRT.curve=.09; sandbox.CRT.over=1.2;
sandbox.document.body.classList.contains=()=>true;
A.eq(JSON.stringify(sandbox.uncurvePoint({x:120,y:170})), JSON.stringify({x:120,y:170}), 'no-scan bypasses curve and overscan');
sandbox.document.body.classList.contains=()=>false;
sandbox.CRT.curve=.04; sandbox.CRT.over=1;
A.eq(sandbox.uncurvePoint({x:0,y:0}),null,'black CRT corner cannot select an invisible body');
A.ok(/uncurvePoint\(toCanvas\(ev\)\)/.test(worldSrc.slice(worldSrc.indexOf("cv.addEventListener('wheel'"),worldSrc.indexOf("cv.addEventListener('mousedown'"))), 'wheel anchors to the visible scene point');

A.report('world-agent-click.test');
