/* Station windows have no minimize gesture or dock chip. The HUD and Back can
   temporarily hide a mounted window to preserve drafts and keyboard focus. */
'use strict';
const A = require('./_assert.js');
const fs = require('fs');
const path = require('path');
const { clampTerminalSize } = require('../frontend/app/stationui.js');

/* ---- the geometry primitive preserves a valid rect, clamps a bad one ---- */
const desktop = { width: 1440, height: 900 };
const limits = { minWidth: 560, minHeight: 360, maxWidth: 1200, maxHeight: 840 };
A.eq(clampTerminalSize({ width: 900, height: 640 }, limits, desktop), { width: 900, height: 640 }, 'a restored in-range size is preserved unchanged');
A.eq(clampTerminalSize({ width: 'bad', height: null }, limits, desktop), { width: 560, height: 360 }, 'a malformed persisted size fails closed to the usable minimum (no NaN rect on restore)');

const src = fs.readFileSync(path.join(__dirname, '../frontend/app/stationui.js'), 'utf8');
const vm = require('node:vm');
A.ok(!/minimizeTerm|_minimize\b|term-strip|term-chip|head\.addEventListener\('dblclick'/.test(src),
  'the base window has no minimize action, title double-click or chip strip');
A.ok(/captureForms\(\)/.test(src) && /restoreForms\(keep\)/.test(src) && /swap === false \? captureForms\(\)/.test(src),
  'a data refresh preserves typed fields');
A.ok(/function placeTerm\([\s\S]{0,400}const p = termPos\[key\]/.test(src), 'placeTerm reads the saved rectangle');

// Exercise the real HUD transition and geometry guard with an edited field.
{
  const calls = [], classes = new Set(), input = { focus: () => calls.push('focus input') };
  const win = {
    contains: el => el === input, style:{zIndex:'7'}, value:'draft',
    classList:{add:c=>classes.add(c),remove:c=>classes.delete(c),contains:c=>classes.has(c)},
    setAttribute(k,v) { this[k] = v; }, removeAttribute(k) { delete this[k]; },
    _fitDockedSheet() { calls.push('fit'); return true; },
    focus() { calls.push('focus panel'); }
  };
  const ctx = { open:{agents:win}, suspended:{}, document:{activeElement:input,querySelector:()=>null},
    CSS:{escape:s=>s}, familyOf:()=>null, staleWins:{}, staleFresh:{}, syncScrim(){}, syncBB(){},
    rerender:(k,swap)=>calls.push([k,swap]), U:{zTop:()=>12} };
  vm.runInNewContext(['suspendTerm','resumeTerm','parkForHud','fitTermInViewport']
    .map(name=>A.fnBody(src,'function '+name+'(')).join('\n'),ctx);
  const back=ctx.parkForHud();
  A.ok(win['aria-hidden']==='true' && classes.has('term-suspended'), 'a HUD transition hides the mounted window');
  ctx.fitTermInViewport(win,'agents',true);
  A.eq(calls,[], 'the geometry guard skips a hidden window');
  back();
  A.eq(calls,[['agents',false],'fit','focus input'], 'return refreshes counters, refits once and restores the draft focus');
  A.ok(!win['aria-hidden'] && !classes.size && win.value==='draft' && win.style.zIndex==='7', 'return keeps the same draft and stack position');
}

// The HUD shares the station's document. Its own chat can still open a
// window, but pre-existing sheets must step aside and come back intact.
{
  const seen = [], input = { focus() { seen.push('focus draft'); } };
  const draft = { style:{zIndex:'13'}, value:'still editing', contains: el => el === input };
  const ctx = {
    document: { activeElement: input },
    open: { apps:draft, agents:{style:{zIndex:'7'}}, unopened:{}, notifs:{style:{zIndex:'8'}}, tasks:{_closing:true} },
    suspended: { unopened:true },
    suspendTerm(k) { seen.push('hide ' + k); ctx.suspended[k] = true; },
    resumeTerm(k) {
      A.eq(ctx.open[k]._hudParked, 'returning', 'unpark has a distinct restore mode');
      seen.push('restore ' + k);
      delete ctx.suspended[k];
    }
  };
  require('node:vm').runInNewContext(A.fnBody(src, 'function parkForHud()'), ctx);
  const back = ctx.parkForHud();
  A.eq(seen.splice(0), ['hide agents','hide notifs','hide apps'], 'the HUD parks only visible windows, in stack order');
  ctx.open.notifs = {style:{zIndex:'17'}};
  ctx.open.settings = {style:{zIndex:'18'}};
  back();
  A.eq(seen, ['restore agents','restore apps'], 'a new or replaced HUD window never gets resurrected');
  A.ok(ctx.open.apps === draft && !ctx.suspended.apps && ctx.suspended.unopened, 'preserves the draft and previously suspended windows');
  delete ctx.open.settings;
  const restore = ctx.parkForHud();
  seen.length = 0;
  restore();
  A.eq(seen, ['restore agents','restore apps','focus draft'], 'without a HUD sheet the original input has focus again');
}
A.report('window-minimize');
