/* node test/logo-seat.test.js — the STARNET mark keeps its seat while the top bar is hidden.

   The mark floats over the screen and follows the seat the top bar keeps for it. CINEMA hides the top bar, so the seat has no place: a window
   that changed size meanwhile (F11, maximize) sent the mark to the corner of the window, half cut off, and it stayed there after Esc, because
   nothing seats it again when only the seat comes back. Runs app.js's own function and its own watcher. */
'use strict';
const A = require('./_assert.js');
const { readFrontendFile } = require('./helpers/frontend-source.js');
const { callRegion, functionSourceIn } = require('./helpers/source.js');
const app = readFrontendFile('app/app.js');
const box = (o) => Object.assign({ shown: true, style: {}, w: 177, h: 30,
  getClientRects() { return this.shown ? [1] : []; }, get offsetWidth() { return this.shown ? this.w : 0; }, get offsetHeight() { return this.shown ? this.h : 0; },
  getBoundingClientRect() { return this.shown ? { left: this.x(), top: this.y(), width: this.w, height: this.h } : { left: 0, top: 0, width: 0, height: 0 }; } }, o);
const logo = box({ x() { return parseFloat(this.style.left) || 0; }, y() { return parseFloat(this.style.top) || 0; } });
const seat = box({ x: () => 48, y: () => 28 }), bar = box({ x: () => 11, y: () => 11, w: 1898, h: 64 });
const els = { logo, 'logo-anchor': seat, topbar: bar, 'screen-game': { classList: { contains: () => true } } };
const watched = [];
class Watch { constructor(fn) { this.fn = fn; } observe(e) { watched.push([e, this.fn]); } }
const watcher = callRegion(app, "if (typeof document !== 'undefined' && typeof ResizeObserver === 'function') {", '\n  }\n');
const positionLogo = new Function('el', 'U', 'window', 'document', 'ResizeObserver', 'queueLogoOcclusion',
  functionSourceIn(app, 'logoZoom') + '\n' + functionSourceIn(app, 'positionLogo') + '\n' + watcher + '\nreturn positionLogo;')(id => els[id], undefined, { devicePixelRatio: 1 }, {}, Watch, () => {});
const cinema = on => { seat.shown = bar.shown = !on; for (const [e, fn] of watched) if (e === seat) fn(); };   // a watcher speaks after the page is laid out
const at = () => [parseFloat(logo.style.left), parseFloat(logo.style.top)];

positionLogo();
const home = at();
A.eq(home, [48, 28], 'the mark sits on its seat');
cinema(true); positionLogo();
A.eq(at(), home, 'the window changes size in CINEMA: the mark stays where it was');
bar.h = 80;   // the top bar comes back another size
cinema(false);
A.eq(at(), [48, 36], 'CINEMA ends: the mark is seated again without another resize');
A.report('logo-seat');
