/* The homepage flies a camera through one ship (2026-12-22). Its pictures and recordings come from the REAL renderer:
   scripts/website-ship loads a sample station into a local station page, steps the clock and plays the harness's own events
   onto the app's bus. These pins keep the promises: every room the page visits has its picture and recording, the page says
   it is a replay, nothing on it needs the network beyond this site, and it still reads without scripts or motion. The second
   half pins the separate /app/ embed (demo-boot.js), which the homepage does not load. */
'use strict';
const A = require('./_assert.js');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');
const js = read('website', 'home.js');
const css = read('website', 'home.css');
const html = read('website', 'index.html');
const script = read('scripts', 'website-ship', 'script.js');
const demo = read('website', 'app', 'demo-boot.js');

// ---- the page ----
A.ok(/Recorded from the actual StarNet renderer/.test(html) && /scripted replay/i.test(html) && /no model is running on this page/.test(html),
  'the page says plainly that the ship is a recording of a scripted replay and no model runs');
A.ok(/The StarNet app with a sample station and a scripted chat/.test(html), 'the app picture says it shows a sample station and a scripted chat');
A.eq(/<iframe|app\/embed\.htm/.test(html), false, 'the homepage does not boot the whole app');
A.ok(/id="station"/.test(html), 'the generator-owned PRODUCT nav link (#station) lands on the first room');
A.ok(/<img class="still"[^>]+src="assets\/ship\/ship\.webp"/.test(html) && /html:not\(\.live\)/.test(css), 'without scripts the page shows the ship as a picture and the texts below it');
A.ok(/prefers-reduced-motion: reduce/.test(js) && /prefers-reduced-motion:reduce/.test(css), 'reduced motion is respected');
A.ok(/IntersectionObserver/.test(js) && /document\.hidden/.test(js), 'the loop stops off screen and in hidden tabs');
A.eq(/https?:\/\//.test(js), false, 'the homepage script talks to no other server');

// ---- every room the page visits has its picture and its recording ----
const rooms = [...html.matchAll(/data-shot="([a-z]+)"/g)].map(m => m[1]).filter(n => n !== 'hero' && n !== 'ship');
A.eq(rooms, ['bridge', 'crew', 'fabrication', 'reactor', 'quarters', 'signal'], 'six rooms, in the order the camera visits them');
const size = f => { const p = path.join(ROOT, 'website', 'assets', 'ship', f); return fs.existsSync(p) ? fs.statSync(p).size : 0; };
for (const n of rooms) {
  A.ok(new RegExp('^    ' + n + ':', 'm').test(js), n + ' has its place on the ship');
  A.ok(size(n + '.webp') > 0 && size(n + '.webp') < 700 * 1024, n + ' has a picture under 700 KB');
  A.ok(size(n + '.mp4') > 0 && size(n + '.mp4') < 3.5 * 1024 * 1024, n + ' has a recording under 3.5 MB');
}
for (const f of ['ship.webp', 'ship-2x.webp', 'ship-s.webp', 'ship.mp4', 'sky.webp', 'app.webp']) A.ok(size(f) > 0, f + ' is there');
const total = fs.readdirSync(path.join(ROOT, 'website', 'assets', 'ship')).reduce((a, f) => a + size(f), 0);
A.ok(total < 16 * 1024 * 1024, 'everything the homepage can load stays under 16 MB');

// ---- the recording is driven only by the harness's own events ----
A.ok(/U\.bus\.emit\(/.test(script), 'the recording plays events onto the app bus');
for (const ev of ['agent.run.start', 'agent.tool_call', 'workitem.placed']) A.ok(script.includes("'" + ev + "'"), 'the recording uses the real ' + ev + ' event');

// ---- demo-boot: starter room + crew, bridge is emit-only ----
A.ok(/function scopeTextures\(\)/.test(demo) && /ROOM_PROPS = \/\^\(desk\|war_intelcab\|gigs_servercart\|comms_dish\|workbench\|studio\|plant\|intake\|bay\|outbox\)/.test(demo),
  'the embed downloads only the textures this room draws (the full catalogue was ~240 MB)');
A.ok(/World\.setFrameCap\(1000 \/ 30\)/.test(demo),
  'the embed caps its own draw rate: an iframe is never focused, so the 5 fps blur pace would otherwise apply');
A.ok(/window\.StarnetDemoBridge = \{\s*crew: function\(\)[\s\S]*?emit: function\(name, payload\)\{ U\.bus\.emit\(name, payload\); \}\s*\};/.test(demo),
  'the bridge exposes exactly a crew count and an emit onto the app bus');

function bootDemo(initial) {
  const rows = Object.assign({}, initial || {});
  const localStorage = {
    getItem: (key) => Object.prototype.hasOwnProperty.call(rows, key) ? rows[key] : null,
    setItem: (key, value) => { rows[key] = String(value); }
  };
  vm.runInNewContext(demo, { window: {}, localStorage, setInterval: () => 1, clearInterval: () => {}, console });
  return rows;
}

const upgraded = bootDemo({ 'starnet.save': '{"retired":"station"}' });
const save = JSON.parse(upgraded['starnet.save']);
const starter = require('../frontend/app/worldmodel.js').starterDoc();
starter.meta.createdAt = 0;
const starterRevision = 'starter-' + require('crypto').createHash('sha256').update(JSON.stringify(starter)).digest('hex').slice(0, 16);

A.eq(save.station.rooms, starter.rooms, 'the room and its materials come from the current product starter factory');
for (const p of starter.props) {
  const got = save.station.props.find(q => q.id === p.id);
  A.ok(got && got.t === p.t && got.x === p.x && got.y === p.y, 'starter prop ' + p.id + ' (' + p.t + ') is kept in place');
}
const ids = new Set(save.station.props.map(p => p.id));
A.eq(ids.size, save.station.props.length, 'the crew scene adds props without colliding with starter ids');
A.ok(save.station._nid > Math.max(...save.station.props.map(p => Number(String(p.id).slice(1)) || 0)), 'the next prop id stays ahead of every placed prop');

const crew = (save.agents || []).map(a => a.id).sort();
A.eq(crew, ['forge', 'quill', 'scout'], 'the scene seeds the three crew agents the replay drives');
for (const id of crew) {
  const desk = save.station.props.find(p => p.t === 'desk' && p.agentId === id);
  A.ok(desk, id + ' has its own desk, so its bay has compute (no NO COMPUTE nag)');
}
const bays = save.station.props.filter(p => p.t === 'bay').map(p => p.agentId).sort();
A.eq(bays, ['quill', 'scout'], 'the conveyor line has SCOUT and QUILL bays');
A.ok(save.station.props.some(p => p.t === 'intake') && save.station.props.some(p => p.t === 'outbox'), 'the line has an INBOX and an OUTBOX');
A.ok(Object.keys(save.station.belts).length >= 10, 'one belt runs the length of the floor');
A.eq(save.station.props.find(p => p.t === 'desk' && p.id === 'p2').agentId, save.agent.id, 'the starter desk belongs to the overseer');

A.eq(upgraded['starnet.website.demo.rev'], starterRevision + '+crew1',
  'a layout-derived revision (plus the crew-scene marker) moves returning visitors off obsolete saves');
const already = bootDemo({ 'starnet.website.demo.rev': starterRevision + '+crew1', 'starnet.save': '{"preserved":true}' });
A.eq(already['starnet.save'], '{"preserved":true}', 'the demo revision migrates once instead of overwriting storage on every load');

A.report('website-live-preview.test');
