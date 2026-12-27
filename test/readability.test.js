'use strict';
const fs = require('node:fs');
const path = require('node:path');
const A = require('./_assert.js');
const root = path.resolve(__dirname, '..');
const css = fs.readFileSync(path.join(root, 'frontend/css/readability.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const html = fs.readFileSync(path.join(root, 'frontend/index.html'), 'utf8');
const tokens = Object.fromEntries([...css.matchAll(/--sn-type-([a-z]+):\s*([\d.]+)px/g)].map(m => [m[1], Number(m[2])]));
// Keep the normal reading hierarchy bounded; making the whole app bigger is not this repair.
A.ok(tokens.meta >= 14 && tokens.meta <= 15, 'secondary text has a readable, compact floor');
A.ok(tokens.control >= 16 && tokens.control <= 17, 'control labels have normal reading size');
A.ok(tokens.prose >= 17 && tokens.prose <= 18, 'conversation prose remains readable without becoming a heading');
A.ok(tokens.title >= tokens.prose && tokens.title <= 20, 'agent names keep the agreed restrained upper bound');
A.ok(!/(?:^|[;{])\s*(?:zoom|transform|scale)\s*:/.test(css), 'readability never magnifies the cabinet or viewport');
A.ok(!/body\s*\*\s*\{/.test(css), 'no universal font override that would resize icons and artwork');
A.ok(!/\.(?:cmsg-copy|md-copy|gd-window-button)\b/.test(css), 'icon-only controls keep their explicit icon metrics');
A.ok(html.includes('href="css/readability.css"'), 'the shared frontend loads the reading scale outside the glass demo too');
A.ok(html.indexOf('css/readability.css') > html.indexOf('css/refit-kit.css'), 'legacy skins load before the reading scale');
for (const role of ['.crew-status','.ws-meta','#ws-kind-filter','.comms-agent-model','.model-dock-row-name','.con-rail-label','.cf-desc','.win-note','.refit-proptile-lbl','.set-bd-name']) {
  A.ok(css.includes(role), 'reading scale covers ' + role);
}
const station = fs.readFileSync(path.join(root, 'frontend/app/stationui.js'), 'utf8');
A.ok(/textScale:\s*0/.test(station), 'fresh users keep the existing automatic text-size preference');
// 2026-12-10 (Andrew, the bulky-laptop report): a saved percent is still what the WORDS read at, but above 100 the
// layout zooms by its smaller share (lz, from app/textsize.js) and the glyphs take the rest. At or below 100, lz = tz.
A.ok(/document\.body\.style\.zoom\s*=\s*String\(lz\s*\/\s*100\)/.test(station) && /TextSize\.set\(tz\) : tz;/.test(station),
  'explicit saved text-size choices keep their meaning for the words: the layout share of tz is the zoom');
// Review finding world-render-11: the TEXT SIZE hotkey toast names the key the user pressed (Cmd on a Mac),
// in plain ASCII (U+2212 is a VT323 fallback glyph).
{
  const start = station.indexOf("  window.addEventListener('keydown', ev => {\n    if (!(ev.ctrlKey || ev.metaKey)");
  const end = station.indexOf('  let resizeClampTimer', start);
  A.ok(start >= 0 && end > start, 'the TEXT SIZE hotkey handler is present');
  const toasts = [];
  let handler = null;
  const scales = station.match(/const TEXT_SCALES = (\[[^\n]*\]);/);
  new Function('window', 'TEXT_SCALES', 'resolveTextScale', 'store', 'applySettings', 'save', 'rerender', 'autoTextScale', 'notify', station.slice(start, end))(
    { addEventListener: (type, fn) => { if (type === 'keydown') handler = fn; } }, JSON.parse(scales[1].replace(/'/g, '"')),
    v => Number(v) || 100, { settings: { textScale: 100 } }, () => {}, () => {}, () => {}, () => 100, text => toasts.push(text));
  const press = mods => handler(Object.assign({ key: '=', altKey: false, defaultPrevented: false, preventDefault() {} }, mods));
  press({ metaKey: true, ctrlKey: false });
  A.ok(toasts[0] && toasts[0].includes('Cmd + and Cmd - change it, Cmd 0 resets'), 'Cmd+= teaches the Cmd chord: ' + toasts[0]);
  A.ok(toasts[0] && !toasts[0].includes('Ctrl'), 'a Mac toast never says Ctrl');
  press({ metaKey: false, ctrlKey: true });
  A.ok(toasts[1] && toasts[1].includes('Ctrl + and Ctrl - change it, Ctrl 0 resets'), 'Ctrl+= teaches the Ctrl chord: ' + toasts[1]);
  A.ok(toasts.every(t => !t.includes('−')), 'the toast uses the plain minus the user types');
}
// The help tone is one rule for many small words. A word that carries a state keeps the state's colour: the counter of a name that is too long.
{
  const tone = fs.readFileSync(path.join(__dirname, '../frontend/css/readability.css'), 'utf8');
  A.ok(tone.includes('.mkt-name-count:not(.over)') && !/\.mkt-name-count(?!:not\(\.over\))/.test(tone), 'the counter turns to the warning colour when the name is too long');
  A.ok(tone.includes('.sk-stat:not(.on,.want)') && tone.includes('.sk-attr:not(.sk-held)') && !/\.sk-(?:stat|attr)(?!:not\()/.test(tone), 'a skill that is approved, waits for an OK or is held back says so in its colour');
  const keys = fs.readFileSync(path.join(__dirname, '../frontend/app/windows/connectors.js'), 'utf8');
  A.ok(/'<div class="mc-url ' \+ \(k\.refReady \? 'warn' : 'bad'\) \+ '" style="color:/.test(keys) && /:not\([^{]*\.warn,\.err,\.bad\) \{/.test(tone), 'a 1Password value that could not be read again stands out');
  const strip = fs.readFileSync(path.join(__dirname, '../frontend/css/workflow-strip.css'), 'utf8');
  A.ok(strip.indexOf('.ws-strip .sp .sp-note.warn { color: var(--gold); }') > strip.indexOf('.ws-strip .sp :is(.sp-lbl,.sp-tz,.sp-hint,.sp-note)'), 'the timer of a workflow warns in gold, as SCHEDULES does');
}
A.report('readability.test');
