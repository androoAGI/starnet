'use strict';
const A = require('./_assert.js');
const { readAppCss } = require('./helpers/frontend-source.js');
const fs = require('fs');
const path = require('path');
const read = rel => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');

const ui = read('frontend/app/stationui.js');
const app = read('frontend/app/app.js');
const appCss = readAppCss();
const style = read('frontend/css/style.css');
const deliverables = read('frontend/app/deliverables.js');
const titlebar = read('frontend/app/titlebar.js');
const warroom = read('frontend/app/warroom.js');

A.ok(/max-height:\s*680px[\s\S]{0,500}#screen-game\.active[\s\S]{0,300}overflow-y:\s*auto/.test(appCss),
  'PL-01: short responsive layout owns a vertical reachability path');
A.ok(!/StationUI\.notify\(agent\.name \+ ' is online/.test(app),
  'PL-02: resume/reload does not mint another persistent online notification');
A.ok(/aria-label="Turn ' \+ \(s\.enabled \? 'off' : 'on'\) \+ ' ' \+ esc\(s\.name\)/.test(ui),
  'PL-04: each skill switch names its skill');
A.ok(/aria-label="Read instructions for ' \+ esc\(s\.name\)/.test(ui),
  'PL-04: each skill disclosure names its skill');
A.ok(/function setSearchContext\(/.test(ui) && /con-sec-nomatch\s*\{\s*display:\s*none/.test(appCss),
  'PL-07: settings search highlights a matching section and hides irrelevant headings');
// Exercise the actual dismiss buttons for both history and live items.
const { notifRow } = require('../frontend/app/easy-play.js');
for (const entry of [{ id: 'history' }, { key: 'pending' }]) {
  const row = notifRow({ ...entry, text: 'File "a" saved', tag: 'Alert', cls: '', kind: 'info', dismiss: true }, 0);
  A.ok(row.includes('aria-label="Dismiss File &quot;a&quot; saved"'),
    'PL-09: each notification dismiss action names its notification');
}
A.ok(/aria-pressed="' \+ \(s\.theme === t \? 'true' : 'false'\)/.test(ui) && /syncThemeSelection/.test(ui),
  'PL-10: theme buttons expose and update pressed state');
A.ok(/getBoundingClientRect\(\)[\s\S]{0,300}anchor/.test(ui) && /CASCADE_STEP/.test(ui),
  'PL-11: large consoles retain a visible offset from the window beneath');
A.ok(/class="deliverables-toolbar"/.test(deliverables) && /class="bb sm" id="dl-refresh"/.test(deliverables),
  'PL-12: Deliverables toolbar opts into themed controls');
A.ok(/previews open safely inside StarNet/i.test(deliverables) && !/opaque-origin sandbox/.test(deliverables),
  'PL-13: Deliverables introduction uses plain outcome language');
A.ok(/\.deliverables-toolbar/.test(style), 'PL-12: Deliverables toolbar has explicit themed layout');
A.ok(/controls\.setAttribute\('aria-hidden', 'true'\)/.test(titlebar) && /b\.tabIndex = -1/.test(titlebar),
  'PL-14: duplicate web titlebar controls are removed from installed AX/tab order');
A.ok(/\['active', 'IN PROGRESS'\]/.test(ui) && /running \+ ' RUNNING'/.test(ui) && /ready \+ ' READY TO OPEN'/.test(ui),
  'PL-15: task-board aggregate distinguishes running from finished, ready-to-open work');
{
  // (12-25) ‹ ALL ROOMS pressed in the full view framed the station for the full screen; leaving it kept that size, cut on all four sides
  const vm = require('vm'), set = [], cls = new Set(['active']);
  const ctx = vm.createContext({ cineRoom: null, sfx() {}, $: s => s === '#screen-game' ? { classList: { contains: c => cls.has(c), toggle: c => cls.has(c) ? (cls.delete(c), false) : (cls.add(c), true) } } : null,
    RoomScope: { room: 'r1', activeRoomId() { return this.room; }, setRoom(id) { this.room = id; set.push(id); } } });
  vm.runInContext(A.fnBody(warroom, 'function toggleCinema()'), ctx);
  const go = () => vm.runInContext('toggleCinema()', ctx);
  go(); go();
  A.eq(set, [], 'a room looked at in the full view is left as it is');
  go(); ctx.RoomScope.room = null; go();
  A.eq(set, [null], 'the whole station, chosen in there, is framed again on the smaller stage');
  go(); go();
  A.eq(set, [null], 'a view of the whole station from before is left alone');
}
{
  // (12-25) one Esc in the full view left it AND stepped back to ALL ROOMS; it does one thing now, as the EXIT key does
  const vm = require('vm'), rooms = [], here = new Set(['#screen-game.cinema']); let press;
  const ctx = vm.createContext({ activeRoom: 'r1', setRoom: id => rooms.push(id), document: { addEventListener: (t, f) => { press = f; }, querySelector: s => here.has(s) ? {} : null, activeElement: null } });
  vm.runInContext(A.fnBody(read('frontend/app/roomscope.js'), 'function wireEscapeReset()') + '\nwireEscapeReset();', ctx);
  const esc = () => { press({ key: 'Escape' }); return rooms.length; };
  A.eq(esc(), 0, 'Esc in the full view keeps the room');
  here.clear();
  A.eq([esc(), rooms[0]], [1, null], 'the next Esc steps back to ALL ROOMS');
}
A.ok(/e\.key === 'Escape'[\s\S]{0,180}cinema/.test(warroom),
  'PL-16: Escape exits Cinema without toggling it on');

A.report('poweruser-shell-repairs.test');
