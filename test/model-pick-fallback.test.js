'use strict';
/* node test/model-pick-fallback.test.js — the onboarding Model button opens the model picker on a WebKit without showModal.

   An "inert model-choice button" report: overseer-setup.js wires #ov-model-open to openModel, which called
   HTMLDialogElement.prototype.showModal. WebKit before Safari 15.4 (the engine floor bootguard.js names in its banner) has no
   showModal, so the click threw and the picker never opened. Now:
     M1 with showModal: exactly as before (showModal opens it, close() closes it, nothing else touched);
     M2 showModal removed from the prototype, show() kept: the click opens the picker non-modally; CANCEL and USE THIS MODEL ID close it;
     M3 no <dialog> support at all (an unknown element: no showModal, show, close or open): the click opens it by the open attribute,
        `open` reads true (the property the key handlers check), and CANCEL / USE THIS MODEL ID close it and put the typed text back
        on cancel;
     M4 the stylesheet hides a closed picker and lifts an open fallback one (an engine with no <dialog> does neither by itself).
   The REAL overseer-setup.js runs in a DOM harness (init() wires the real buttons; the test clicks them). */
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const A = require('./_assert.js');

const ROOT = path.join(__dirname, '..');
const SRC = fs.readFileSync(path.join(ROOT, 'frontend', 'app', 'overseer-setup.js'), 'utf8');
const CSS = fs.readFileSync(path.join(ROOT, 'frontend', 'css', 'overseer-setup.css'), 'utf8');

// a generic element: enough DOM for init() to wire the setup screen
function element(id) {
  const attrs = new Map(), classes = new Set();
  return {
    id, value: '', textContent: '', hidden: false, dataset: {}, style: { setProperty() {} }, scrollTop: 0, focused: 0,
    classList: { add: c => classes.add(c), remove: c => classes.delete(c), contains: c => classes.has(c), toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)) },
    setAttribute: (k, v) => attrs.set(k, String(v)), removeAttribute: k => attrs.delete(k), hasAttribute: k => attrs.has(k), getAttribute: k => (attrs.has(k) ? attrs.get(k) : null),
    querySelector: () => element('child'), querySelectorAll: () => [], addEventListener() {}, append() {}, replaceChildren() {}, appendChild() {},
    focus() { this.focused++; }, select() {}
  };
}
// the dialog, on an engine shaped as asked: proto = the HTMLDialogElement.prototype that engine has (null = no <dialog> at all)
function dialogOn(proto) {
  const d = element('ov-model-dialog');
  if (!proto) return d;   // HTMLUnknownElement: no showModal, show, close, or open
  const calls = [];
  const P = Object.create(null);
  Object.defineProperty(P, 'open', { get() { return this.hasAttribute('open'); }, configurable: true });
  for (const name of Object.keys(proto)) P[name] = function () { calls.push(name); return proto[name].call(this); };
  const real = Object.assign(Object.create(P), d);
  real.calls = calls;
  return real;
}
const NATIVE = {
  showModal() { this.setAttribute('open', ''); this.modal = true; },
  show() { this.setAttribute('open', ''); this.modal = false; },
  close() { this.removeAttribute('open'); }
};

function station(dialog) {
  const els = new Map([['ov-model-dialog', dialog]]);
  const el = id => { if (!els.has(id)) els.set(id, element(id)); return els.get(id); };
  const hooks = { closed: 0, refreshed: 0 };
  const ctx = vm.createContext({
    window: {}, document: { getElementById: el, querySelectorAll: () => [], baseURI: 'http://127.0.0.1:8787/' }, URL,
    Harness: { getReasoningEffort: () => null }, ModelDock: { labels: { model: m => m.id }, efforts: { optionsFor: () => [], presetsFor: () => [], presetFor: () => null } }
  });
  vm.runInContext(SRC, ctx, { filename: 'frontend/app/overseer-setup.js' });
  const setup = ctx.window.OverseerSetup;
  setup.init(false, { closeModel: () => hooks.closed++, refreshModel: () => hooks.refreshed++ });
  return { el, setup, hooks };
}

function drive(label, dialog) {
  const s = station(dialog), t = label + ': ';
  s.el('in-model').value = 'before';
  let threw = null;
  try { s.el('ov-model-open').onclick(); } catch (e) { threw = e; }
  A.ok(!threw, t + 'the Model button does not throw (' + (threw && threw.message) + ')');
  A.ok(dialog.open === true && dialog.hasAttribute('open'), t + 'the click opens the picker');
  A.ok(s.el('in-model').focused > 0, t + 'and puts the cursor in the model field');
  // CANCEL closes it and puts the typed text back
  s.el('in-model').value = 'typed then cancelled';
  s.el('ov-model-cancel').onclick();
  A.ok(!dialog.open && !dialog.hasAttribute('open'), t + 'CANCEL closes the picker');
  A.eq(s.el('in-model').value, 'before', t + 'and restores the model field');
  A.eq([s.hooks.closed, s.hooks.refreshed], [1, 1], t + 'the close runs the same hooks');
  // open again, then USE THIS MODEL ID closes it keeping the text
  s.el('ov-model-open').onclick();
  A.ok(dialog.open === true, t + 'it opens again');
  s.el('in-model').value = 'vendor/model-x';
  s.el('ov-model-custom').onclick();
  A.ok(!dialog.open, t + 'USE THIS MODEL ID closes it');
  A.eq(s.el('in-model').value, 'vendor/model-x', t + 'keeping the typed id');
  A.eq(s.setup.cancelModel(), false, t + 'a cancel with the picker closed does nothing');
  return s;
}

// M1 showModal present: unchanged
{
  const d = dialogOn(NATIVE);
  drive('M1 showModal', d);
  A.eq(d.calls, ['showModal', 'close', 'showModal', 'close'], 'M1: with showModal the picker opens modally and closes through close(), as before');
  A.ok(!d.classList.contains('ov-dialog-fallback'), 'M1: no fallback class');
}
// M2 showModal removed from the prototype, show() kept
{
  const d = dialogOn({ show: NATIVE.show, close: NATIVE.close });
  drive('M2 no showModal', d);
  A.eq(d.calls, ['show', 'close', 'show', 'close'], 'M2: the picker opens non-modally through show()');
  const s2 = station(dialogOn({ show: NATIVE.show, close: NATIVE.close }));
  s2.el('ov-model-open').onclick();
  A.ok(s2.el('ov-model-dialog').classList.contains('ov-dialog-fallback'), 'M2: an open non-modal picker wears the fallback class (lifted over the setup screen)');
  s2.el('ov-model-cancel').onclick();
  A.ok(!s2.el('ov-model-dialog').classList.contains('ov-dialog-fallback'), 'M2: and sheds it on close');
}
// M3 no <dialog> at all (Safari before 15.4)
{
  const d = dialogOn(null);
  A.ok(!('open' in d) && typeof d.showModal !== 'function' && typeof d.show !== 'function', 'M3: fixture: the element has no dialog API');
  drive('M3 no dialog', d);
  A.ok(!d.classList.contains('ov-dialog-fallback'), 'M3: the fallback class leaves with the close');
  const s = station(dialogOn(null));
  s.el('ov-model-open').onclick();
  A.ok(s.el('ov-model-dialog').classList.contains('ov-dialog-fallback'), 'M3: an open fallback picker wears the fallback class');
}
// M4 the stylesheet
A.ok(/#ov-model-dialog:not\(\[open\]\)\s*\{\s*display:none;/.test(CSS), 'M4: a closed picker is hidden by the stylesheet, not only by the engine');
A.ok(/#ov-model-dialog\.ov-dialog-fallback\s*\{[^}]*position:fixed/.test(CSS), 'M4: an open fallback picker is lifted over the setup screen');

// The Antigravity picker is backed only by the signed-in catalog. A provider switch restores custom IDs.
{
  const s = station(dialogOn(NATIVE)), msg = s.el('connect-msg'), button = s.el('ov-model-open');
  const neon = { id: 'gemini-4-neon-high', name: 'Gemini 4 Neon (High)' };
  s.setup.reflectProvider('antigravity');
  msg.textContent = s.setup.agyModelRequired;
  s.setup.reflectModel(neon, 'antigravity', []);
  A.ok(button.disabled && !s.el('ov-model-name').textContent.includes(neon.id), 'no stale selection or empty picker after sign-out');
  A.ok(!!msg.textContent, 'the sign-in warning stays until a plan model is available');
  s.setup.reflectModel(neon, 'antigravity', [neon]);
  A.ok(!button.disabled && !msg.textContent, 'a verified model clears the stale sign-in warning and enables selection');
  msg.textContent = 'Another wake failure';
  s.setup.reflectModel(neon, 'antigravity', [neon]);
  A.eq(msg.textContent, 'Another wake failure', 'refresh does not erase an unrelated failure');
  button.onclick();
  const app = fs.readFileSync(path.join(ROOT, 'frontend/app/app.js'), 'utf8');
  const ctx = { el:s.el, window:{ OverseerSetup:s.setup }, pickedProvider:'antigravity', modelPopRows:[] };
  vm.runInNewContext(A.fnBody(app,'function wireModelField(') + '\nwireModelField();',ctx);
  const enter = () => s.el('in-model').onkeydown({ key:'Enter', preventDefault() {} });
  s.el('in-model').value = 'no-match'; enter();
  A.ok(s.el('ov-model-dialog').open, 'Enter cannot commit an unlisted plan model');
  s.setup.cancelModel();
  s.setup.reflectModel(neon, 'antigravity', []);
  ctx.pickedProvider = 'custom';
  s.setup.reflectProvider('custom');
  A.ok(!button.disabled && !s.el('ov-model-custom').hidden, 'switching restores manual model entry');
  button.onclick(); s.el('in-model').value = 'custom-model'; enter();
  A.ok(!s.el('ov-model-dialog').open && s.el('in-model').value === 'custom-model', 'custom IDs can still be confirmed with Enter');
}

A.report('model-pick-fallback');
