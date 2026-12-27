/* TextSize — above 100% the TEXT SIZE dial is mostly TYPE (2026-12-10, the bulky-laptop report: "users just want to see
   the text a bit bigger, but … it oversizes certain parts. Even when on large, it should apply mainly to text").

   The percent on the chip is the size the words read at. Applied as a body zoom alone (stationui.js applySettings, the
   way it was), every padding, key, icon, portrait and row grew by that same percent, so on a laptop the bigger steps
   spent the screen on chrome: at 1366x768 SETTINGS showed 7 sections at LARGE and 6 at X-LARGE where STANDARD shows 9.

   So the percent is split. The LAYOUT takes LAYOUT_SHARE of the growth, still as the body zoom (every zoom reader keeps
   working, and lines and keys get a little room for the bigger glyphs). The GLYPHS make up the rest through
   font-size-adjust, which scales what a font draws and leaves font-size alone, so no box grows with it; symbols and
   emoji scale with the letters (measured: 1.30 on all three at 130%). At or below 100% nothing is split: COMPACT is
   chosen FOR the smaller frame, and 100 leaves no trace. An engine without font-size-adjust keeps the whole percent as
   zoom, the look before this change, never a smaller face.

   split(tz) -> { layout, type }   layout = the body zoom in percent; type = the glyphs' factor (1 = none);
                                   layout / 100 * type is exactly tz / 100.
   set(tz)   -> layout             publishes the glyph share on <body> beside the zoom stationui writes there:
                                   --sn-type (font-size-adjust's number: VT323's x-height ratio x the factor; style.css
                                   reads it) and --sn-tk (the plain factor, for the few boxes whose WIDTH is cut to
                                   their words: a window's section rail). Both removed when there is no share. */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.TextSize = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const LAYOUT_SHARE = 0.3;
  const VT323_ASPECT = 0.4;   // x-height per em, measured in the page (1ex at 100px = 40px)
  let ok = null;
  function canAdjust() {
    if (ok === null) { try { ok = typeof CSS !== 'undefined' && !!CSS.supports && CSS.supports('font-size-adjust', '0.5'); } catch (_) { ok = false; } }
    return ok;
  }
  function split(tz) {
    if (!(tz > 100) || !canAdjust()) return { layout: tz, type: 1 };
    const layout = Math.round((100 + (tz - 100) * LAYOUT_SHARE) * 100) / 100;
    return { layout, type: tz / layout };
  }
  function set(tz) {
    const s = split(tz), st = document.body.style, r4 = v => String(Math.round(v * 1e4) / 1e4);
    if (s.type === 1) { st.removeProperty('--sn-type'); st.removeProperty('--sn-tk'); }
    else { st.setProperty('--sn-type', r4(VT323_ASPECT * s.type)); st.setProperty('--sn-tk', r4(s.type)); }
    return s.layout;
  }
  return { LAYOUT_SHARE, VT323_ASPECT, split, set };
});
