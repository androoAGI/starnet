/* node test/attach-chip-contrast.test.js — the name of a file waiting in the message box can be read (0.17 review, E1).

   On the new metal the name sat almost straight on bright chrome: the chip's own fill let 96% of it through, and a file still
   uploading was faded as a whole. The chips here are drawn by the real chat.js (helpers/chat-rig.js), put into the real page and
   coloured by its real stylesheets (helpers/page-css.js). The number is the lowest contrast the words can have against any colour
   that can be behind them. */
'use strict';
const A = require('./_assert.js');
const { open } = require('./helpers/chat-rig.js');
const { page } = require('./helpers/page-dom.js');
const { pageCss } = require('./helpers/page-css.js');
const { readFrontendFile } = require('./helpers/frontend-source.js');

const [, bodyClass, body] = /<body class="([^"]*)"[^>]*>([\s\S]*)<\/body>/.exec(readFrontendFile('frontend/index.html').replace(/<script[\s\S]*?<\/script>/g, ''));
const ui = readFrontendFile('frontend/app/stationui.js'), cut = re => re.exec(ui)[0];
const paletteOf = new Function([/function hslToRgb\(h, s, l\)\s*\{[\s\S]*?\n  \}/, /const rgbHex = [^\n]+/, /const clampN = [^\n]+/, /function deriveCustomTheme\(hue, sat, glowPct\)\s*\{[\s\S]*?\n  \}/].map(cut).join('\n') + '\nreturn deriveCustomTheme;')();

/* the page in one look, with the strip as chat.js drew it */
function lit(strip, look) {
  const { document } = page(body), classes = bodyClass.split(' ').filter(c => c !== 'theme-amber' && c !== look.without);
  document.body.className = classes.concat(look.hue == null ? look.theme || 'theme-amber' : 'theme-custom', look.body || []).join(' ');
  for (const [k, v] of Object.entries(Object.assign({}, look.hue == null ? {} : paletteOf(look.hue, 100, 100), look.vars))) document.body.style.setProperty(k, v);
  if (look.html) document.documentElement.className = look.html;
  document.getElementById('screen-game').classList.add('active');
  const here = document.getElementById('chat-attach-strip'); here.hidden = false; here.innerHTML = strip;
  const css = pageCss({ width: 1440, height: 900 });
  return here.querySelectorAll('.chat-attach-chip').map(chip => { const name = chip.querySelector('.nm'); return { file: name.textContent, state: chip.className.replace('chat-attach-chip', '').trim() || 'ready', at: css.contrast(name) }; });
}

(async () => {
  const p = await open();
  await p.go(p.chat('Report', 'mira'));
  await p.attach('salary.csv');
  p.station.refuse.set('/api/attachments', { status: 500, body: { error: 'disk full' } }); await p.attach('photo.png'); p.station.refuse.delete('/api/attachments');
  const free = p.station.hold('/api/attachments'); const last = p.attach('a-big-one.zip'); await p.settle();
  const strip = p.document.getElementById('chat-attach-strip').innerHTML; free(); await last;

  const metal = { body: ['screens-enhanced'] }, looks = {
    'amber': metal, 'hue 216': { ...metal, hue: 216 }, 'hue 359': { ...metal, hue: 359 },
    'green': { ...metal, theme: 'theme-green' }, 'blue': { ...metal, theme: 'theme-blue' }, 'purple': { ...metal, theme: 'theme-purple' }, 'red': { ...metal, theme: 'theme-red' }, 'white': { ...metal, theme: 'theme-white' },
    'the plain screens': {}, 'hue 216, plain screens': { hue: 216 }, 'BRIGHTNESS all the way down': { body: ['screens-enhanced', 'vx-dimmed'], vars: { '--vx-dim': '.85' } }, 'the HUD': { body: ['hud-mode'], html: 'hud-mode' }
  };
  const first = lit(strip, metal);
  A.eq(first.map(c => [c.file, c.state]), [['salary.csv', 'ready'], ['photo.png', 'err'], ['a-big-one.zip', 'uploading']], 'the strip holds a file that is ready, one that failed and one on its way');
  for (const [name, look] of Object.entries(looks)) A.eq(lit(strip, look).filter(c => !(c.at >= 4.5)).map(c => c.file + ' (' + c.state + ') ' + c.at.toFixed(2)), [], name + ': every name has a contrast of 4.5 or more');
  p.close();
  A.report('attach-chip-contrast.test');
})().catch(e => { console.error('FAIL: attach-chip-contrast.test threw — ' + (e && e.stack || e)); process.exit(1); });
