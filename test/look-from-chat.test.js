/* node test/look-from-chat.test.js — a look change asked for in chat (station.control look.set) shows on the screen, or says why it cannot.
   "Make it bluer" set only the hue: the answer named the hue as changed while the station kept its preset colours, because a hue shows
   only with the CUSTOM theme. The real setLook runs here on a small page; what counts is the settings that paint the station afterwards. */
'use strict';
const A = require('./_assert.js');
const { frontendFunctionSource, readFrontendFile } = require('./helpers/frontend-source.js');

const src = readFrontendFile('frontend/app/stationui.js');
const presets = (src.match(/const PRESET_HS = (\{[^\n]*\});/) || [])[1];
A.ok(!!presets, 'the presets\' own hues are still one table');

function page(settings) {
  const kept = {}, painted = [], store = { v: 1, settings: Object.assign({ theme: 'amber', themeHue: 35, themeSat: 100, themeGlow: 100, notifyPrefs: {} }, settings) };
  const env = { store, KEY: 'k', PRESET_HS: eval('(' + presets + ')'), THEMES: ['amber', 'green', 'blue', 'purple', 'red', 'white'].map(n => [n]), TEXT_SCALES: [[0, 'AUTO']], SCREEN_STYLES: ['enhanced'], GLASS_STEPS: [['full']], ROW_STEPS: [['inbox']],
    SpaceBG: { list: () => [] }, notifyDefaults: () => ({}), rerender() {}, localStorage: { getItem: k => kept[k] || null },
    applySettings: () => painted.push(store.settings.theme === 'custom' ? 'custom ' + store.settings.themeHue + ' ' + store.settings.themeSat : store.settings.theme),
    save: () => { kept.k = JSON.stringify(store); return true; } };
  const body = ['lookOptions', 'lookNow', 'setLook'].map(n => frontendFunctionSource(n, 'stationui')).join('\n');
  const names = Object.keys(env), api = new Function(...names, body + '\nreturn { setLook, lookNow };')(...names.map(n => env[n]));
  return { store, painted, setLook: api.setLook, shown: () => painted[painted.length - 1] };
}

{
  const p = page(), r = p.setLook({ themeHue: 216 });
  A.eq(p.shown(), 'custom 216 100', 'a hue alone is on the screen');
  A.eq([r.now.theme, r.now.themeHue, r.changed.includes('theme'), r.saved], ['custom', 216, true, true], 'and the answer says the theme is the custom one now');
}
{ const p = page({ theme: 'green', themeHue: 136 }); p.setLook({ themeSat: 40 }); A.eq(p.shown(), 'custom 136 40', 'so is a saturation alone, from the hue the preset had'); }
{ const p = page(); p.setLook({ theme: 'custom', themeHue: 300, themeSat: 20 }); A.eq(p.shown(), 'custom 300 20', 'theme custom with its hue stays as asked'); }
{ const p = page({ theme: 'custom', themeHue: 216, themeSat: 90 }); p.setLook({ theme: 'red' }); A.eq([p.shown(), p.store.settings.themeHue, p.store.settings.themeSat], ['red', 3, 100], 'a preset alone still brings its own hue for the sliders'); }
{ const p = page(); p.setLook({ themeGlow: 40 }); A.eq(p.shown(), 'amber', 'the glow applies to any theme and switches nothing'); }
{ const p = page(); p.setLook({ theme: 'green', themeHue: 136, themeSat: 100 }); A.eq(p.shown(), 'green', 'a preset named with its own numbers is that preset'); }
{
  const p = page(); let said = '';
  try { p.setLook({ theme: 'green', themeHue: 20 }); } catch (e) { said = e.message; }
  A.ok(/custom/.test(said), 'a preset with another hue cannot show both: it is refused and says how: ' + said);
  A.eq([p.painted.length, p.store.settings.theme, p.store.settings.themeHue], [0, 'amber', 35], 'and nothing changed');
}

A.report('look-from-chat.test');
