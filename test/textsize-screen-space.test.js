'use strict';

/* textsize-screen-space.test.js — THE "TEXT SIZE is a type dial, not a magnifying glass" gate.
 *
 * Two reports from Andrew, one root cause. TEXT SIZE is a `zoom` on <body> (stationui.js
 * applySettings) and zoom multiplies into EVERY descendant length, so it scaled things that are
 * HARDWARE rather than content:
 *   2026-08-02, the tube: "it kind of ruins the look… enlarges it in a strange way." The glass
 *     overlay's beam pitch is authored in hard px, so it stretched with the text — measured live at
 *     1440x900, a 3px pitch rendered at 3.45 / 3.90 / 4.35px at LARGE / X-LARGE / HUGE.
 *   2026-08-03, the cabinet: measured live at 1911x935, the crew rail went 232→336px and COMMS
 *     360→522px, which squeezed the station view 1279→995px — asking for bigger text made the thing
 *     you actually watch 29% SMALLER, while the nameplates, the baked logo, the dock and every
 *     corner radius inflated 45%.
 *
 * The law: the tube and the cabinet are HARDWARE — they sit in front of and around the picture,
 * they are not part of it. Only what you READ scales. stationui publishes `--sn-unzoom` (the exact
 * reciprocal of the zoom it applies); `body` binds it to `--cz`, and every hardware length is
 * written `calc(<designed>px * var(--cz))` so it lands back at the size it was drawn at.
 *
 * Guarded here, because each is one careless edit away:
 *   1. the reciprocal stops being published (or stops being removed at 100%) -> everything stretches
 *      again, or 100% stops being the untouched shipped default;
 *   2. a gradient re-tune drops `* var(--cz)` off one stop -> that stop stretches while its
 *      neighbours don't, which is worse than the original bug;
 *   3. a cabinet dimension gets written as a bare px -> the frame starts eating the station again;
 *   4. something inside a counter-zoomed block positions itself with U.uiZoom() -> it lands off by
 *      the zoom factor, because the cabinet's local frame is visual px while <body> is zoomed.
 *
 * Deliberately NOT guarded: the VALUES. Stop alphas, radii, rail widths are a look — tuned in
 * crtlab and by eye — and this gate must not freeze the look, only the screen-space property of it.
 */

const fs = require('node:fs');
const { readAppCss } = require('./helpers/frontend-source.js');
const path = require('node:path');
const A = require('./_assert.js');

const root = path.resolve(__dirname, '..');
// strip comments: this file's own prose names the very things it forbids (`background-size`,
// `zoom:`), and control-floor-theming.test hit the same self-trip before it.
const read = (...p) => fs.readFileSync(path.join(root, ...p), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const stationui = read('frontend', 'app', 'stationui.js');
const styleCss = read('frontend', 'css', 'style.css');
const marketCss = read('frontend', 'css', 'marketplace.css');

// ---- 1. stationui publishes the reciprocal beside the zoom it applies ---------------------
// 2026-12-10: the zoom is the LAYOUT's share of the percent (`lz`), not the whole of it — see section 1b.
A.ok(/document\.body\.style\.zoom\s*=\s*String\(lz\s*\/\s*100\)/.test(stationui),
  'stationui still applies the layout share of TEXT SIZE as a body zoom (this gate is about that zoom)');
A.ok(/setProperty\(\s*'--sn-unzoom'\s*,\s*String\(100\s*\/\s*lz\)\s*\)/.test(stationui),
  'stationui publishes --sn-unzoom as the EXACT reciprocal of the applied zoom (100 / lz)');
A.ok(/const lz = typeof TextSize !== 'undefined' \? TextSize\.set\(tz\) : tz;/.test(stationui),
  'the zoom and its reciprocal both read lz, the layout share TextSize.set resolved from tz (the whole percent without the module)');
A.ok(/removeProperty\(\s*'--sn-unzoom'\s*\)/.test(stationui),
  'stationui removes --sn-unzoom at 100%, so the plain-desktop default leaves no inline style behind');
// The reciprocal is only correct if it is written from the SAME resolved scale as the zoom. Both
// must read `tz` (resolveTextScale's output), never the raw stored setting — AUTO stores 0 and
// resolves to a screen-derived percent, so a reciprocal taken from the raw value would be nonsense.
A.ok(/const tz = resolveTextScale\(s\.textScale\);[\s\S]{0,2000}?'--sn-unzoom'/.test(stationui),
  'the --sn-unzoom publish sits in the same applySettings block that resolves tz');
// ...and `body` turns it into the multiplier every hardware length is written against.
A.ok(/--cz:\s*var\(--sn-unzoom,\s*1\)/.test(styleCss),
  'style.css `body` binds --cz from --sn-unzoom, defaulting to 1 (= the untouched shipped look)');

// ---- 1b. ABOVE 100% THE DIAL IS MOSTLY TYPE (2026-12-10, the bulky-laptop report) ---------
// Andrew: "users just want to see the text a bit bigger, but … it oversizes certain parts. Even when on large, it
// should apply mainly to text." A body zoom grows every padding, key, icon, portrait and row by the same percent as
// the words: measured at 1366x768, SETTINGS showed 7 sections at LARGE and 6 at X-LARGE where STANDARD shows 9. So above 100 the layout
// takes a minor share of the growth (as zoom) and the glyphs take the rest through font-size-adjust, which scales what
// a font draws and no box. Guarded: the split itself, its three edges, and the three style rules that carry it.
const textsizePath = path.join(root, 'frontend', 'app', 'textsize.js');
const textsizeJs = read('frontend', 'app', 'textsize.js');
// The module remembers whether the engine has font-size-adjust, so each case loads its own copy.
const loadTextSize = (supports) => {
  const had = Object.prototype.hasOwnProperty.call(global, 'CSS'), prev = global.CSS;
  global.CSS = { supports: (prop) => supports && prop === 'font-size-adjust' };
  delete require.cache[require.resolve(textsizePath)];
  try { const api = require(textsizePath); api.split(115); return api; }
  finally { delete require.cache[require.resolve(textsizePath)]; if (had) global.CSS = prev; else delete global.CSS; }
};
{
  const on = loadTextSize(true);
  A.ok(on.LAYOUT_SHARE > 0 && on.LAYOUT_SHARE <= 0.5, 'the layout takes a MINOR share of the growth (mainly text): ' + on.LAYOUT_SHARE);
  A.eq(on.VT323_ASPECT, 0.4, 'font-size-adjust is written against VT323\'s measured x-height ratio');
  for (const tz of [110, 115, 130, 145, 150]) {
    const r = on.split(tz);
    A.ok(r.layout > 100 && r.layout < tz, tz + '%: the layout grows, but by less than the dial (' + r.layout + ')');
    A.ok(Math.abs(r.layout / 100 * r.type - tz / 100) < 1e-9, tz + '%: layout share x glyph share is exactly the percent on the chip');
    A.ok((r.layout - 100) <= (tz - 100) * 0.5 + 1e-9, tz + '%: the frame takes at most half the growth');
  }
  // at or below 100 nothing changes: COMPACT is chosen FOR the smaller frame, and 100 leaves no trace
  for (const tz of [90, 100]) { const r = on.split(tz); A.eq(r.layout, tz, tz + '%: the whole percent stays layout'); A.eq(r.type, 1, tz + '%: no glyph share'); }
  // an engine without font-size-adjust keeps the whole percent as zoom (the behaviour before this change), never a smaller face
  const off = loadTextSize(false);
  for (const tz of [115, 145]) { const r = off.split(tz); A.eq(r.layout, tz, 'no font-size-adjust: ' + tz + '% stays a whole zoom'); A.eq(r.type, 1, 'no font-size-adjust: no glyph share'); }

  // set(tz) writes the glyph share beside the zoom, on <body>, and returns the layout share stationui zooms by
  const drive = (api, tz, seed) => {
    const props = new Map(seed || []);
    const had = Object.prototype.hasOwnProperty.call(global, 'document'), prev = global.document;
    global.document = { body: { style: { setProperty: (k, v) => props.set(k, v), removeProperty: (k) => props.delete(k) } } };
    try { return { layout: api.set(tz), props }; }
    finally { if (had) global.document = prev; else delete global.document; }
  };
  const big = drive(on, 130);
  A.eq(big.layout, 109, 'X-LARGE: the layout zooms 109%, not 130%');
  A.ok(Math.abs(Number(big.props.get('--sn-tk')) - 130 / 109) < 1e-3, 'X-LARGE: --sn-tk is the glyph factor (' + big.props.get('--sn-tk') + ')');
  A.ok(Math.abs(Number(big.props.get('--sn-type')) - 0.4 * 130 / 109) < 1e-3, 'X-LARGE: --sn-type is that factor times the x-height ratio (' + big.props.get('--sn-type') + ')');
  const back = drive(on, 100, [['--sn-type', '0.4771'], ['--sn-tk', '1.1927']]);
  A.eq(back.layout, 100, 'STANDARD: no zoom share');
  A.ok(!back.props.has('--sn-type') && !back.props.has('--sn-tk'), 'STANDARD removes both tokens (100% leaves no inline style)');
  const plain = drive(off, 130);
  A.eq(plain.layout, 130, 'no font-size-adjust: set() hands the whole percent back as the zoom');
  A.ok(!plain.props.has('--sn-type') && !plain.props.has('--sn-tk'), 'no font-size-adjust: no glyph tokens are written');
}
// The tokens are written on <body> beside the zoom (panel-brightness.test keeps stationui off <html>'s inline style;
// this keeps the module off it too), and style.css reads them where they are written.
A.ok(/st = document\.body\.style/.test(textsizeJs) && !/documentElement/.test(textsizeJs),
  'textsize.js writes its tokens on <body>, never on <html>');
A.ok(!/--sn-type|--sn-tk/.test(stationui), 'stationui leaves the glyph tokens to textsize.js (one writer)');
A.ok(/(?:^|\})\s*body\s*\{\s*font-size-adjust:\s*var\(--sn-type,\s*none\)\s*!important;\s*\}/m.test(styleCss),
  'style.css applies the glyph share on <body>, defaulting to none (= the shipped faces)');
// The module has to exist before stationui applies the saved settings at boot, or the first paint is a whole zoom.
{
  const index = fs.readFileSync(path.join(root, 'frontend', 'index.html'), 'utf8');
  const at = index.indexOf('<script src="app/textsize.js"></script>'), ui = index.indexOf('<script src="app/stationui.js"></script>');
  A.ok(at >= 0 && ui > at, 'index.html loads app/textsize.js before app/stationui.js');
}
// The `font` shorthand resets font-size-adjust (every key and field), so it must be handed back to everything.
A.ok(/\*,\s*\*::before,\s*\*::after\s*\{\s*font-size-adjust:\s*inherit\s*!important;\s*\}/.test(styleCss),
  'every element and pseudo-element inherits the glyph share, or keys and fields (font shorthand) keep the old size');
// ...except the cabinet: the same blocks app.css counter-zooms keep their engraved labels at the size they were cut.
const typeOff = /([^{}]*)\{\s*font-size-adjust:\s*none\s*!important;\s*\}/.exec(styleCss);
A.ok(typeOff, 'style.css keeps the cabinet labels out of the glyph share');
for (const sel of ['#topbar', '#bottombar', '#logo', '#left > h3', '#chat-panel > h3', '.ws-head']) {
  A.ok(typeOff && typeOff[1].includes(sel), sel + ' is cabinet: its labels do not grow with TEXT SIZE');
}

// A box whose WIDTH is cut to its words has to follow the glyph share, or the bigger words run off it (measured at
// 1366x720 X-LARGE: the COMMANDER DOSSIER rail read "AGENT BRIEFIN"). textsize.js publishes the share as a plain factor.
A.ok(/\.con-rail\s*\{[^{}]*flex:\s*0 0 calc\(190px \* var\(--sn-tk,\s*1\)\)/.test(readAppCss()),
  'a console window\'s section rail widens with the glyph share (its labels are one line)');

// ---- 1c. A LAPTOP KEEPS A SLIM FRAME ------------------------------------------------------
// "try to maintain a minimal frame for maximum space": on a laptop-sized window the rails and gutters give room back.
// Guarded: the rule exists, is laptop-only (never phones), and every px in it still rides the cabinet multiplier.
const layoutCss = read('frontend', 'css', 'comms-layout.css');
const slim = /@media \(min-width: 861px\) and \(max-height: 880px\), \(min-width: 861px\) and \(max-width: 1440px\) \{\s*body #screen-game\.active \{([^{}]*)\}/.exec(layoutCss);
A.ok(slim, 'comms-layout.css slims the frame on a laptop-sized window, above the phone layouts');
if (slim) {
  for (const prop of ['grid-template-rows', 'padding', 'gap']) {
    const m = new RegExp(prop + ':([^;]*);').exec(slim[1]);
    A.ok(m, 'the slim frame declares ' + prop);
    if (!m) continue;
    const bare = (m[1].replace(/calc\(\s*\d+(?:\.\d+)?px\s*\*\s*var\(--cz\)\s*\)/g, ' ').match(/\b\d+(?:\.\d+)?px\b/g) || []).filter(v => parseFloat(v) !== 0);
    A.eq(bare, [], 'slim frame ' + prop + ' is cabinet: every px rides --cz');
  }
  const rows = (/grid-template-rows:([^;]*);/.exec(slim[1]) || [, ''])[1].match(/calc\(\s*(\d+)px/g) || [];
  const px = rows.map(r => parseInt(r.replace(/\D+/g, ''), 10));
  A.ok(px.length === 2 && px[0] < 64 && px[1] < 44, 'the slim rails are slimmer than the desk rails (64 / 44): ' + px.join(' / '));
  A.ok(px[0] >= 48 && px[1] >= 38, 'the slim rails still hold a 36px readout well and 34px dock keys: ' + px.join(' / '));
}
// The readout well is sized for the slim rail in css/laptop.css (section 1d checks it adds up to the rail): the slim-frame
// block itself no longer touches the well, or the two files would fight over one margin.
A.ok(!/#topbar \.tb-stats/.test(layoutCss), 'comms-layout.css leaves the readout well to laptop.css');

// ---- 1d. A LAPTOP KEEPS TIGHT PANELS ------------------------------------------------------
// Andrew's yes to "tighten the insides of the panels on laptops" (2026-12-10), then his "this STILL doesnt look
// proportioned right ... we need to fix the proportions of elements in the UI": css/laptop.css sets the proportions of
// the CREW rail, COMMS and every window's title bar and console rail on the SAME query the slim frame uses. Guarded: it is linked between
// phone.css and vector.css, holds nothing outside that one query (a desk-sized window, a phone and the HUD never take
// it), every rule opens on the station screen and keeps the HUD out, it sets places only (never a font-size, so TEXT
// SIZE keeps the words), and it never pins a length a script writes (the composer's height, a window's size).
const laptopCss = read('frontend', 'css', 'laptop.css');
const sheetOrder = [...fs.readFileSync(path.join(root, 'frontend', 'index.html'), 'utf8').matchAll(/<link rel="stylesheet" href="([^"?]+)/g)].map(m => m[1]);
const iLap = sheetOrder.indexOf('css/laptop.css');
A.ok(iLap >= 0, 'index.html links css/laptop.css');
A.ok(iLap > sheetOrder.indexOf('css/phone.css') && iLap < sheetOrder.indexOf('css/vector.css'), 'laptop.css loads after phone.css and before vector.css (vector stays last)');
const LAPTOP_Q = '@media (min-width: 861px) and (max-height: 880px), (min-width: 861px) and (max-width: 1440px) {';
const lapAt = laptopCss.indexOf(LAPTOP_Q);
A.ok(lapAt >= 0, 'laptop.css opens on the slim frame\'s own query');
A.ok(layoutCss.includes(LAPTOP_Q), 'the slim frame and the tight panels switch on one query');
A.eq(laptopCss.slice(0, Math.max(0, lapAt)).trim(), '', 'laptop.css holds nothing before its query');
A.ok(/\.term\.gd-sheet:not\(\.pw\) \.term-head \{ padding-top: 12px !important; \}/.test(laptopCss), 'a docked window\'s name and keys start below its 11px metal frame (they were cut off at the top on every laptop, 12-24)');
A.eq((laptopCss.match(/@media/g) || []).length, 1, 'laptop.css is one query, nothing else');
const lapBody = lapAt >= 0 ? laptopCss.slice(lapAt + LAPTOP_Q.length) : '';
A.eq(lapBody.slice(lapBody.lastIndexOf('}') + 1).trim(), '', 'laptop.css holds nothing after its query');
const lapRules = [...lapBody.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(m => ({ sel: m[1].trim(), decl: m[2] }));
A.ok(lapRules.length >= 20, 'laptop.css tightens the rail, COMMS and the windows (' + lapRules.length + ' rules)');
const LAP_OPEN = 'html:where(:not(.hud-mode)) body:not(.hud-mode) #screen-game ';
A.eq(lapRules.filter(r => !r.sel.startsWith(LAP_OPEN)).map(r => r.sel), [], 'every laptop rule opens on the station screen and keeps the HUD out');
A.eq(lapRules.filter(r => /font-size|font-family|letter-spacing|display\s*:|visibility|content\s*:/.test(r.decl)).map(r => r.sel), [],
  'laptop.css sets places only: no type, nothing hidden, nothing added');
A.eq(lapRules.filter(r => /#chat-input\b|#stage|\.term(?:[:.][^ ]*)?\s*$/.test(r.sel) && /(?:^|[\s;])(?:width|height)\s*:/.test(r.decl)).map(r => r.sel), [],
  'laptop.css never pins a length a script writes (the composer, the station view, a window\'s own box)');
for (const [sel, label] of [[':is(#left, #chat-panel) > h3', 'the two panel heads'], ['#left #crew .crew-row', 'the crew card'],
  ['#left #ws-rail-search #ws-search', 'the session finder'], ['#left :is(#workstreams, #projects) .ws-row', 'the session rows'],
  ['#chat-panel #comms-idbar', 'the COMMS identity strip'], ['#chat-panel #chat-inputrow .chat-editline', 'the composer'],
  ['#terms .term:not(.pw) .term-head', 'a window\'s title bar'], ['#terms .term.gd-sheet:not(.pw) .term-head', 'a docked window\'s title bar'], ['#terms .term .con-rail-item:not(.con-toptab)', 'a console rail row']]) {
  A.ok(lapRules.some(r => r.sel === LAP_OPEN + sel), 'laptop.css tightens ' + label);
}
// The CREW head centres its label by a line box as tall as the head: the two numbers move together.
const headH = /height:\s*(\d+)px/.exec((lapRules.find(r => r.sel === LAP_OPEN + ':is(#left, #chat-panel) > h3') || { decl: '' }).decl);
const headLh = /line-height:\s*(\d+)px/.exec((lapRules.find(r => r.sel === LAP_OPEN + '#left > h3') || { decl: '' }).decl);
A.ok(headH && headLh && headH[1] === headLh[1], 'the CREW head\'s line box follows its height (the label stays centred)');
A.ok(headH && +headH[1] >= 30 && +headH[1] < 42, 'the laptop panel head is shorter than the desk\'s 42px and still holds its 28px knobs');
// ONE COMMS STRIP: when the panel is wide enough the identity strip rises into the head's capsule. The lift is the
// head's own height plus its bottom margin, the two halves share the row (the head's right padding and the strip's
// left margin add to 100%), and it rides the panel's existing size container (vector.css), never a new one.
const mergeAt = lapBody.indexOf('@container (min-width:');
A.ok(mergeAt >= 0, 'laptop.css merges the COMMS head and identity strip on a size query of the panel');
const merge = mergeAt >= 0 ? [...lapBody.slice(mergeAt).matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(m => ({ sel: m[1].replace(/^@container[^{]*\{/, '').trim(), decl: m[2] })) : [];
const mHead = merge.find(r => /#chat-panel > h3$/.test(r.sel)), mBar = merge.find(r => /#chat-panel #comms-idbar$/.test(r.sel));
A.ok(mHead && mBar, 'the merge moves the head and the identity strip');
if (mHead && mBar) {
  const padR = /padding-right:\s*(\d+)%/.exec(mHead.decl), mar = /margin:\s*calc\(-(\d+)px \* var\(--sn-unzoom, 1\)\)\s+0\s+(\d+)(?:px)?\s+(\d+)%/.exec(mBar.decl);
  const headMb = /margin-bottom:\s*(\d+)/.exec((lapRules.find(r => r.sel === LAP_OPEN + ':is(#left, #chat-panel) > h3') || { decl: '' }).decl);
  A.ok(padR && mar && +padR[1] + +mar[3] === 100, 'the head and the strip share the row: ' + (padR && padR[1]) + '% + ' + (mar && mar[3]) + '%');
  A.ok(mar && headH && headMb && +mar[1] === +headH[1] + +headMb[1], 'the strip rises by the head\'s height plus its margin, so the two line up');
  // the head's zoom is taken off, the strip's is not: as page px it grew with the text and pushed the portrait up under the frame (12-24)
  A.ok(headH && new RegExp('height:\\s*calc\\(' + headH[1] + 'px \\* var\\(--sn-unzoom, 1\\)\\)').test(mBar.decl), 'and it is as tall as the head at every TEXT SIZE');
  A.ok(!/z-index/.test(mBar.decl), 'the merged strip takes no z-index (it would trap the agent menu under the transcript)');
}
A.ok(!/container(?:-type|-name)?\s*:/.test(laptopCss), 'laptop.css makes no container of its own');
A.ok(/#screen-game #chat-panel \{ container: vx-comms \/ inline-size; \}/.test(read('frontend', 'css', 'vector.css')), 'the COMMS panel is a size container (vector.css): the merge reads it');
// the name and its model line share one line, and the model line is the one that gives way
const model = lapRules.find(r => r.sel === LAP_OPEN + '#chat-panel #comms-idbar .comms-identity .comms-agent-model');
A.ok(model && /text-overflow:\s*ellipsis/.test(model.decl) && /min-width:\s*0/.test(model.decl), 'the model line gives way with an ellipsis beside the agent\'s name');
// the composer is a one-line well: only its padding moves, chat.js still sizes the box to its content
const well = lapRules.find(r => r.sel === LAP_OPEN + '#chat-panel #chat-inputrow .chat-editline #chat-input');
A.ok(well && /^\s*padding-block:\s*\d+px\s*!important;\s*$/.test(well.decl), 'the composer\'s field gives up padding only (its height stays chat.js\'s)');
// the top rail's two wells (Andrew 12-10: "commander level and uplink, it doesnt fit really well ... the starnet logo ...
// they are simply too long"): one height, centred in the slim rail, the brand well cut around the mark's own axis
const declOf = (sel) => (lapRules.find(r => r.sel === LAP_OPEN + sel) || { decl: '' }).decl;
const num = (re, decl) => { const m = re.exec(decl); return m ? parseFloat(m[1]) : NaN; };
const wellH = num(/(?:^|[\s;])height:\s*(\d+)px/, declOf('#topbar .tb-stats'));
const wellM = num(/margin-block:\s*(\d+)px/, declOf('#topbar .tb-stats'));
const slimTop = num(/grid-template-rows:\s*calc\(\s*(\d+)px/, slim ? slim[1] : '');
A.ok(wellH >= 34 && wellH < 42, 'the laptop readout well is shorter than the desk\'s 42px and still holds two lines: ' + wellH);
A.eq(wellH + 2 * wellM, slimTop, 'the readout well and its two margins are exactly the slim top rail');
const brand = declOf('#topbar > #logo-anchor::before');
A.eq(num(/(?:^|[\s;])height:\s*(\d+)px/, brand), wellH, 'the brand well is as tall as the readout well');
A.eq(num(/top:\s*-(\d+)px/, brand) * 2, wellH, 'the brand well is centred on the mark\'s axis (top = minus half its height)');
const over = num(/left:\s*-(\d+)px/, brand);
A.ok(over === num(/right:\s*-(\d+)px/, brand) && over >= 8 && over < 18, 'the brand well overhangs the mark evenly and by less than the desk\'s 18px: ' + over);
A.eq(num(/padding-left:\s*(\d+)px/, declOf('#topbar')), 18 + over, 'the top rail\'s left padding keeps the brand well 18px off the rail\'s end');
const markH = num(/#logo \.logo-img \{\s*height:\s*(\d+)px;\s*\}/, layoutCss.slice(layoutCss.indexOf('@media (min-width: 861px) and (max-height: 880px)')));
A.ok(markH >= 24 && markH <= wellH - 10, 'the slim rail carries a mark with air above and below it in the brand well (never under the 24px floor): ' + markH);
const station = (declOf('#topbar #tb-station .tb-lbl') + declOf('#topbar #tb-station .tb-val')).match(/line-height:\s*(\d+)px/g) || [];
A.ok(station.length === 2 && station.reduce((n, d) => n + parseInt(d.replace(/\D+/g, ''), 10), 0) <= wellH - 2, 'the two commander lines fit inside the well');
const cells = num(/min-width:\s*(\d+)px/, declOf('#topbar #tb-station .tb-xp'));
A.ok((cells + 2) % 9 === 0 && cells < 70, 'the level bar ends on a whole cell (9px pitch, 2px gap) and is shorter than the desk\'s 70px: ' + cells);
// the dock keys (Andrew 12-10: "the bottom left buttons are also overly sized, need slight condension"): shorter than the
// desk's 34px, their seat (5px a side, vector.css) inside the 40px rail, and the smaller LED pocket keeps the LED's own
// centre (vector.css: 9px + 3px in from the key's end, 13px + 3px on SYSTEM) with air before the legend
const keyDecl = declOf('#bottombar .bb-group > .bb-grp');
const keyH = num(/(?:^|[\s;])height:\s*(\d+)px/, keyDecl);
const slimBot = ((/grid-template-rows:([^;]*);/.exec(slim ? slim[1] : '') || [, ''])[1].match(/calc\(\s*(\d+)px/g) || []).map(r => parseInt(r.replace(/\D+/g, ''), 10))[1];
A.ok(keyH >= 26 && keyH < 34 && keyH + 10 <= slimBot, 'a laptop dock key is shorter than the desk\'s 34px and its seat fits the slim dock rail: ' + keyH + ' / ' + slimBot);
const keyR = num(/padding-inline:\s*\d+px\s+(\d+)px/, keyDecl);
const pocket = declOf('#bottombar .bb-group > .bb-grp::before');
const pR = num(/right:\s*(\d+)px/, pocket), pW = num(/(?:^|[\s;])width:\s*(\d+)px/, pocket);
A.eq(pR + pW / 2, 12, 'the smaller LED pocket keeps the LED\'s centre (12px in from the key\'s end)');
A.ok(keyR - (pR + pW) >= 3, 'the legend ends at least 3px before the LED pocket: ' + (keyR - (pR + pW)));
const sysR = num(/padding-right:\s*(\d+)px/, declOf('#bottombar .bb-group[data-group="system"] > .bb-grp'));
const sysPR = num(/right:\s*(\d+)px/, declOf('#bottombar .bb-group[data-group="system"] > .bb-grp::before'));
A.eq(sysPR + pW / 2, 16, 'SYSTEM\'s pocket keeps its LED\'s centre (16px in)');
A.ok(sysR - (sysPR + pW) >= 3, 'SYSTEM\'s legend ends at least 3px before its pocket: ' + (sysR - (sysPR + pW)));
// a portrait shrinks WHOLE: vector.css draws the crew lens's sprite at a fixed scale inside the well, so a smaller width or
// height only crops the face tighter (Andrew 12-10: "weirdly zoom ... it just gives less space within"). zoom is the one knob
const portraits = lapRules.filter(r => /-portrait(?:\s+img)?$/.test(r.sel));
A.ok(portraits.length >= 3, 'laptop.css sizes the crew portrait and both COMMS portraits (' + portraits.length + ')');
A.eq(portraits.filter(r => /(?:^|[\s;])(?:max-|min-)?(?:width|height)\s*:|--pf|object-|transform/.test(r.decl) || /img$/.test(r.sel)).map(r => r.sel), [],
  'a laptop portrait never gets a new box, a new sprite scale or an image rule of its own');
A.eq(portraits.filter(r => !/zoom:\s*\.\d+\s*!important/.test(r.decl)).map(r => r.sel), [], 'every laptop portrait is the drawn portrait, zoomed down whole');
A.ok(/#crew \.crew-portrait img \{[^}]*object-fit:\s*none[^}]*transform:\s*scale\(var\(--pf\)\)/.test(read('frontend', 'css', 'vector.css')),
  'the crew lens still draws its sprite at a fixed scale (if that changes, the laptop portrait rule can be rethought)');

// ---- the two screen-space glass layers ---------------------------------------------------
// marketplace.css's own comment names body::after as its source of truth ("retune both together"),
// so they are gated together by that same rule.
const LAYERS = [
  { what: 'style.css body::after (the station glass)', css: styleCss, sel: 'body::after' },
];

// every rule in the sheet whose selector ENDS in this exact selector (base rule + @media overrides)
function rulesFor(css, sel) {
  const esc = sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return (css.match(new RegExp('(?:^|[},])[^{}]*?' + esc + '\\s*\\{[^{}]*\\}', 'gm')) || [])
    .map(r => r.slice(r.indexOf('{') + 1, r.lastIndexOf('}')));
}

for (const layer of LAYERS) {
  const all = rulesFor(layer.css, layer.sel);
  A.ok(all.length, layer.what + ' still exists as a rule');

  // ---- 2. the layer re-binds the reciprocal (base rule; @media overrides inherit it) ------
  A.ok(all.some(b => /--cz:\s*var\(--sn-unzoom,\s*1\)/.test(b)),
    layer.what + ' re-binds --cz from --sn-unzoom, defaulting to 1 (= the untouched shipped look)');

  // ---- 3. EVERY px stop in EVERY glass gradient carries the reciprocal --------------------
  // The hi-DPI (min-resolution) branch is a SEPARATE rule with its own full copy of the
  // gradients — a re-tune that only fixes the base branch leaves dense displays stretching.
  const painting = all.filter(b => b.includes('repeating-linear-gradient'));
  A.ok(painting.length >= 2, layer.what + ' has both the base gradients and their hi-DPI override');

  painting.forEach((body, i) => {
    const tag = `${layer.what} rule #${i + 1}`;
    A.ok(/repeating-linear-gradient\(0deg/.test(body), tag + ' still paints the beam scanlines');
    A.ok(/repeating-linear-gradient\(90deg/.test(body), tag + ' still paints the aperture grille');
    // every non-zero px length in the rule...
    const lengths = (body.match(/\b\d+(?:\.\d+)?px\b/g) || []).filter(s => parseFloat(s) !== 0);
    // ...must appear as calc(<px> * var(--cz)). `0px`/`0` is the gradient origin: it scales trivially.
    const wrapped = body.match(/calc\(\s*\d+(?:\.\d+)?px\s*\*\s*var\(--cz\)\s*\)/g) || [];
    A.ok(lengths.length > 0, tag + ' actually declares beam geometry');
    A.eq(wrapped.length, lengths.length,
      tag + ': every non-zero px stop is calc(<px> * var(--cz)) — ' +
      `${lengths.length} px length(s) present, ${wrapped.length} carrying the reciprocal`);
  });

  // ---- 4. the glass must not fight the layout it sits over --------------------------------
  // The reciprocal is applied to the gradient STOPS on purpose. Applying it as `zoom`/`transform`
  // on the overlay instead would change the fixed-position containing block and the stacking
  // order; a tiled `background-size` would re-introduce the tile-seam moire that the hi-DPI
  // branch exists to avoid. Keep both out of the glass rules.
  for (const body of all) {
    A.ok(!/(?:^|[\s;{])zoom\s*:/.test(body), layer.what + ' cancels the zoom in its stops, not with its own zoom');
    A.ok(!/(?:^|[\s;{])transform\s*:/.test(body), layer.what + ' does not scale itself with a transform');
    A.ok(!/(?:^|[\s;{])background-size\s*:/.test(body), layer.what + ' keeps ONE continuous rasterisation (no tiled background-size)');
  }
}

/* ================= THE CABINET ================= */
const appCss = readAppCss().replace(/\/\*[\s\S]*?\*\//g, '');

// ---- 5. every cabinet DIMENSION is written against the multiplier -------------------------
// This is the one that keeps the station view whole: the rails, the bar heights and the frame
// padding must resolve to the size they were designed at, so `1fr` hands the rest to the stage.
const grid = rulesFor(appCss, '#screen-game.active')[0];   // rulesFor escapes the selector itself
A.ok(grid, 'app.css still lays the station grid out on #screen-game.active');
/* Strip every balanced `calc(… * var(--cz))` group. Whatever px survives is a length that does
   NOT ride the multiplier — a bare regex can't do this because `calc(var(--chat-w, 360px) *
   var(--cz))` nests parens, and that 360px IS covered (the whole var expression is multiplied). */
function stripMultiplied(decl) {
  for (;;) {
    const i = decl.indexOf('calc(');
    if (i < 0) return decl;
    let depth = 0, end = -1;
    for (let j = i + 4; j < decl.length; j++) {
      if (decl[j] === '(') depth++;
      else if (decl[j] === ')' && --depth === 0) { end = j; break; }
    }
    if (end < 0) return decl;                       // unbalanced — leave it to be counted
    const inner = decl.slice(i + 5, end);
    const covered = /\*\s*var\(--cz\)\s*$/.test(inner.trim());
    decl = decl.slice(0, i) + (covered ? ' ' : ' ‹' + inner + '› ') + decl.slice(end + 1);
    if (!covered) decl = decl.replace('‹', '').replace('›', '');   // keep its px, drop the calc()
  }
}
for (const prop of ['grid-template-rows', 'grid-template-columns', 'padding', 'gap']) {
  const m = new RegExp(prop + ':([^;]*);').exec(grid || '');
  A.ok(m, `the grid still declares ${prop}`);
  if (!m) continue;
  const left = (stripMultiplied(m[1]).match(/\b\d+(?:\.\d+)?px\b/g) || []).filter(s => parseFloat(s) !== 0);
  A.eq(left, [],
    `${prop} is cabinet — every px must be calc(<designed>px * var(--cz)), or the frame eats the ` +
    `station again. Not riding the multiplier: ${left.join(', ') || 'none'}`);
}
// --chat-w rides the multiplier too, so a width the Commander dragged means the same thing at
// every text size instead of silently meaning 45% more at HUGE.
A.ok(/var\(--chat-w[^)]*\)\s*\*\s*var\(--cz\)/.test(grid || ''),
  'the dragged COMMS width is measured in the same visual frame as the rest of the cabinet');

// ---- 6. the counter-zoomed blocks --------------------------------------------------------
// Their boxes are fixed by the grid above, so their CONTENTS have to come back to 1:1 or they
// overflow a box that no longer grows with them. `--cz: 1` inside keeps the shared
// `calc(<designed>px * var(--cz))` rules correct on both sides of that line.
const frameRule = /([^{}]*)\{\s*zoom:\s*var\(--sn-unzoom,\s*1\);\s*--cz:\s*1;\s*\}/.exec(appCss);
A.ok(frameRule, 'app.css counter-zooms the cabinet blocks back to 1:1 and resets --cz to 1 inside them');
for (const sel of ['#topbar', '#bottombar', '#logo', '#left > h3', '#chat-panel > h3', '.ws-head']) {
  A.ok(frameRule && frameRule[1].includes(sel), `${sel} is cabinet — it holds its designed size`);
}

// ---- 7. the bezel keeps the geometry it was drawn with ------------------------------------
// A zoomed 9px corner reads as 13px and the casing goes blobby; the phosphor ring thickens the
// same way. These are the panels that KEEP the type zoom, so they need the multiplier explicitly.
A.ok(/#topbar, #left, #right, #bottombar, #center\s*\{[^{}]*border-radius:\s*calc\(9px \* var\(--cz\)\)/.test(styleCss),
  'the panel bezel radius holds its drawn size at every text size');
for (const sel of ['#stage-wrap', '#chat-panel']) {
  const body = rulesFor(appCss, sel).find(b => /border-radius/.test(b));
  A.ok(body, `${sel} still declares its bezel`);
  if (!body) continue;
  A.ok(/border-radius:\s*calc\([^)]*var\(--cz\)\)/.test(body), `${sel}'s corner holds its drawn radius`);
  A.ok(/box-shadow:[^;]*calc\([^)]*var\(--cz\)\)/.test(body), `${sel}'s phosphor ring holds its drawn thickness`);
}

// ---- 8. the coordinate law follows the counter-zoom ---------------------------------------
// uiZoom() is only the right divisor for a <body> CHILD. Anything positioned INSIDE a cabinet
// block writes visual px, so it must measure the zoom the engine actually applied to it.
const util = read('frontend', 'js', 'util.js');
A.ok(/elZoom\(el\)/.test(util), 'U.elZoom exists — the divisor for an element that may live in the cabinet');
A.ok(/getComputedStyle\(n\)\.zoom/.test(util), 'U.elZoom composes the zooms the engine actually applied, rather than assuming');
const navdock = read('frontend', 'app', 'navdock.js');
const clamp = /function clampMenu\([\s\S]*?\n  \}/.exec(navdock);
A.ok(clamp, 'navdock still clamps its popover');
if (clamp) {
  A.ok(/U\.elZoom\(menu\)/.test(clamp[0]),
    'the dock popover divides by ITS OWN zoom — it lives inside #bottombar, which is counter-zoomed');
  A.ok(!/U\.uiZoom\(\)/.test(clamp[0]),
    'the dock popover no longer uses the <body> zoom, which is now the wrong frame for it');
}

// The FINISH-THE-LINE card is appended directly to `.refit-overlay`, itself a fixed BODY
// child. Canvas/card/dock rects and innerWidth are visual pixels; offsetWidth is not. Keep the
// complete placement and clamp calculation in visual px, then divide the two style writes once.
const build = read('frontend', 'app', 'build.js');
const finStart = build.indexOf('function positionFinCard()');
const finEnd = build.indexOf('function finLiveStation(', finStart);
const finPos = finStart >= 0 && finEnd > finStart ? build.slice(finStart, finEnd) : '';
A.ok(finPos, 'build.js still positions the FINISH-THE-LINE card');
A.ok(/const\s+uiz\s*=\s*U\.uiZoom\(\)/.test(finPos),
  'finish card reads the body-child uiZoom divisor');
A.ok(/finCardEl\.getBoundingClientRect\(\)/.test(finPos) && !/finCardEl\.offset(?:Width|Height)/.test(finPos),
  'finish card clamps with its VISUAL rect dimensions, not unzoomed offset dimensions');
A.ok(/style\.left\s*=\s*Math\.round\(x\s*\/\s*uiz\)\s*\+\s*'px'/.test(finPos),
  'finish card divides the final visual left coordinate by uiZoom exactly once');
A.ok(/style\.top\s*=\s*Math\.round\(y\s*\/\s*uiz\)\s*\+\s*'px'/.test(finPos),
  'finish card divides the final visual top coordinate by uiZoom exactly once');
A.eq((finPos.match(/\/\s*uiz/g) || []).length, 2,
  'finish card performs exactly two uiZoom divisions: the final left/top style writes');

/* ---- 9. a VIEWPORT-RELATIVE cap inside the zoomed subtree carries the reciprocal too ------
   The mirror image of rule 5. A vh/vw length inside <body> resolves against the REAL viewport and
   is THEN multiplied by the zoom, so `86vh` renders as 129vh at 150% — the cap stops capping at
   exactly the size where it matters. It cost two reports: the REFIT dock's tail fell off the glass
   (2026-08-05), then every floating window grew taller than the frame and hid its own titlebar
   under the chrome bars (2026-08-06, "the top of the popup windows get cut off under the header
   bar (I'm using the largest possible font)").
   Windows are capped by the measured BAND (StationUI.syncTermBand — the strip between #topbar /
   the desktop shell's #sn-titlebar and #bottombar); the vh/vw fallbacks behind it, and the width
   caps beside it, must ride --sn-unzoom. */
A.ok(/setProperty\('--term-top'/.test(stationui) && /setProperty\('--term-band'/.test(stationui),
  'stationui publishes the window band so the CSS shell and the JS clamps agree on where a window may live');

// every vw/vh length in a declaration must sit inside a calc() that multiplies by --sn-unzoom
function unzoomed(decl) {
  const bare = [];
  for (const m of decl.matchAll(/\b\d+(?:\.\d+)?v[hw]\b/g)) {
    const after = decl.slice(m.index, m.index + 120);
    if (!/^\d+(?:\.\d+)?v[hw]\s*\*\s*var\(--sn-unzoom/.test(after)) bare.push(m[0]);
  }
  return bare;
}
const WINDOW_RULES = [
  { what: "style.css .term (the shared window shell)", css: styleCss, sel: '.term', needs: ['--term-band', '--term-top'] },
  { what: 'app.css .term.console (the two-pane console)', css: appCss, sel: '.term.console', needs: ['--term-band'] },
  { what: 'app.css .term.skills-term', css: appCss, sel: '.term.skills-term', needs: ['--term-band'] },
];
for (const r of WINDOW_RULES) {
  const bodies = rulesFor(r.css, r.sel);
  A.ok(bodies.length, r.what + ' still exists as a rule');
  const joined = bodies.join('\n');
  for (const v of r.needs) A.ok(joined.includes(v), `${r.what} sizes itself against ${v}`);
  bodies.forEach((body, i) => A.eq(unzoomed(body), [],
    `${r.what} rule #${i + 1}: a vw/vh cap inside the body zoom must be written ` +
    `calc(<n>vh * var(--sn-unzoom, 1)) or it caps ${'>'}100% of the glass at large TEXT SIZE`));
}
// The .term shell must not go back to centring on the raw viewport — that IS the reported bug.
A.ok(!/(^|[\s;{])top:\s*50%/.test(rulesFor(styleCss, '.term')[0] || ''),
  'the window shell centres in the band, never on the raw glass');

/* ================= NO SURFACE MAY BE TOO BIG TO FIT IN STARNET =================
 * Reported 2026-08-15: at any TEXT SIZE above STANDARD the RECRUITMENT BAY and the RECIPES bay
 * hung off the top AND the bottom of the frame, taking the ✕ with them — the only mouse way out
 * of a modal sat OFF the glass, so the bay could not be used or closed without going back to
 * STANDARD first. Measured live at 1440x900 before the fix, `.mkt` box vs the real viewport:
 *     100% 1180x828 fits · 115% 1357x952 (±26) · 130% 1440x1076 (±88) · 145% 1440x1201 (±150)
 * and the ✕ at top:-4 / -63 / -122. 115% is what AUTO picks on a <=1470px laptop, so this was
 * the DEFAULT on a small screen. One cause, several surfaces: `92vh` inside the body zoom is not
 * 92% of the glass — the viewport unit resolves against the REAL viewport and is THEN multiplied
 * by the zoom, so it renders as 133vh at HUGE. The same bare cap was on the COMMS lightbox
 * (measured ±5 / ±65 / ±124 with an oversized image).
 *
 * A frame gets ONE of two treatments, and this gate accepts either:
 *   · it is a child of a `position:fixed; inset:0` layer (a scrim, `.screen`) — that layer is
 *     viewport-exact under zoom (probed: 1440x900 at every scale), so a PERCENTAGE of it is the
 *     glass in the frame's own zoomed coordinate space. Preferred: no reciprocal to forget.
 *   · it is a body-level fixed panel with nothing to be a percentage of — then every viewport
 *     cap is written `calc(<n>vh * var(--sn-unzoom, 1))`, like `.term` above.
 * What is FORBIDDEN either way is a bare vw/vh cap, which is not a cap at all above 100%.
 */
const commsCss = read('frontend', 'css', 'comms.css');
const tutorialCss = read('frontend', 'css', 'tutorial.css');
const OVERLAY_RULES = [
  { what: 'marketplace.css .mkt (the RECRUITMENT BAY / RECIPES frame)', css: marketCss, sel: '.mkt' },
  { what: 'comms.css .comms-lightbox .lb-frame', css: commsCss, sel: '.comms-lightbox .lb-frame' },
  { what: 'comms.css .comms-lightbox .lb-frame img', css: commsCss, sel: '.comms-lightbox .lb-frame img' },
  { what: 'comms.css .comms-lightbox .lb-name', css: commsCss, sel: '.comms-lightbox .lb-name' },
  { what: 'app.css .fnv-floating (the free-floating dialogue panel)', css: appCss, sel: '.fnv-floating' },
  { what: 'app.css .connect-panel', css: appCss, sel: '.connect-panel' },
  { what: 'style.css #boot-inner', css: styleCss, sel: '#boot-inner' },
  { what: 'style.css .pw (a prop window, which overrides .term max-width)', css: styleCss, sel: '.pw' },
  { what: 'tutorial.css .tut-coach.kit', css: tutorialCss, sel: '.tut-coach.kit' },
];
for (const r of OVERLAY_RULES) {
  const bodies = rulesFor(r.css, r.sel);
  A.ok(bodies.length, r.what + ' still exists as a rule');
  bodies.forEach((body, i) => A.eq(unzoomed(body), [],
    `${r.what} rule #${i + 1}: a bare vw/vh inside the TEXT SIZE body zoom is NOT a fit cap — ` +
    `size off the fixed inset:0 parent with %, or write calc(<n>vh * var(--sn-unzoom, 1)). ` +
    `Not riding either: ${unzoomed(body).join(', ')}`));
}
// Recruitment and Recipes now inherit the normal terminal's zoom-aware geometry and glass.
const marketJs = require('fs').readFileSync(require('path').join(__dirname, '../frontend/app/marketplace.js'), 'utf8');
A.ok(/StationUI\.toggleTerm\('marketplace'/.test(marketJs), 'the catalog uses the shared terminal manager');
A.ok(/wide: true/.test(marketJs), 'the catalog uses the standard wide tier');
A.ok(!/mkEl\('div', 'mkt-scrim'\)/.test(marketJs), 'no independent viewport overlay is mounted');
const mkt = rulesFor(marketCss, '.mkt').join('\n');
A.ok(/width:\s*100%/.test(mkt) && /min-height:\s*0/.test(mkt), 'the inner catalog fits its resizable parent');
A.ok(!/\.mkt-scrim\s*::after/.test(marketCss), 'no extra scanline layer doubles the shared window glass');

// A docked window on a laptop: the section rail is cut to its words (glyph-scaled, so TEXT SIZE still fits them),
// and the dossier's five tabs give up side air to share one row. Wrapping stays allowed; nothing is cut.
{
  const railR = lapRules.find((r) => /\.con-rail:not\(:has\(\.con-intents\)\)\s*$/.test(r.sel));
  A.ok(railR, 'laptop.css narrows the docked window\'s section rail');
  const basis = railR && /flex-basis:\s*calc\((\d+)px\s*\*\s*var\(--sn-tk,\s*1\)\)\s*!important/.exec(railR.decl);
  A.ok(basis, 'the laptop rail still rides the glyph share of TEXT SIZE (--sn-tk)');
  const baseRail = /\.con-rail\s*\{[^}]*flex:\s*0 0 calc\((\d+)px\s*\*\s*var\(--sn-tk/.exec(readAppCss());
  A.ok(baseRail, 'app.css keeps the desk rail width');
  if (basis && baseRail) A.ok(+basis[1] < +baseRail[1] && +basis[1] >= 150, 'the laptop rail is narrower than the desk one, never under 150px (' + basis[1] + ' vs ' + baseRail[1] + ')');
  A.ok(railR && !/\b(?:width|max-width|min-width)\s*:/.test(railR.decl), 'the rail sets its basis only (no width cap that could cut a label)');
  const tabR = lapRules.find((r) => /\.term\.dossier \.con-toptabs > \.con-toptab\s*$/.test(r.sel));
  A.ok(tabR && /padding-inline:\s*\d+px\s*!important/.test(tabR.decl), 'the dossier tabs give up side air on a laptop');
  A.ok(tabR && !/flex-wrap|overflow|text-overflow|white-space/.test(tabR.decl), 'the dossier tabs may still wrap, never clip');
}

A.report('textsize-screen-space.test');
