/* STARNET — armconfirm.js : the ONE reusable "click to arm, click again to confirm" helper.

   The 2-step arm/confirm ritual (no native dialogs inside the phosphor terminal) is copy-pasted in at
   least three shapes today — the stored-key remove (stationui.js ~1990, dataset.armed + label swap +
   5s auto-disarm), the dossier forget (chat.js ~1078), and the study-card discard (chat.js ~1378). This
   extracts that idiom so the UX lanes adding NEW irreversible actions (quest dismiss, prospect dismiss)
   reuse one tested behaviour instead of forking a fourth copy.

   The chrome-voice call sites now compose this instead of forking their own dataset.armed + label-swap +
   setTimeout copies (settings key-remove / permission revoke / clear-notifications, marketplace re-spec +
   forget). The two context-menu rows (workstream/project delete) keep bespoke logic because they carry an
   aria-hidden glyph span this helper's textContent swap would flatten; the COMMS consent buttons keep their
   sentence-case register beside their siblings. All share ONE disarm timeout (4000ms) and the .armed skin.

     ArmConfirm.wire(btn, {
       armedLabel: 'DISMISS — SURE?',   // shown after the first click
       timeoutMs: 4000,                 // auto-disarm back to the resting label (default 4000)
       onArm: (b) => sfx('bad'),        // optional: danger cue / extra armed DOM (mirror in onDisarm)
       onConfirm: () => actuallyDismiss()   // fired on the second click; may return a Promise
     });

   The resting label is whatever text the button already has. On first click it arms (label → armedLabel,
   `.armed` class + data-armed for styling parity with the existing sites); a second click within the
   window confirms and calls onConfirm; no second click and it silently disarms. Returns a disposer.

   ONE QUESTION, ONE THING (0.17.0): a button that stays while the thing it acts on changes (a STOP that follows the running job, a
   DELETE that follows the picked prop) passes `about: () => id`. The answer counts only for the thing that was asked about: a press
   after it changed asks again. The site's paint calls ArmConfirm.recheck(btn), so the button never shows a question about another thing.

   HELD KEYS (0.17.0): this file also holds the page's one rule that a held Enter, Space or Escape is ONE press (heldPress
   below), for these buttons and for every row menu, key and window that asks twice in its own way.

   UMD: an `ArmConfirm` global in the browser; module.exports under node (pure logic is unit-testable via a
   fake button, but it needs no DOM to load). */
'use strict';
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else { root.ArmConfirm = api; }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const DEFAULT_TIMEOUT = 4000;
  const checks = new WeakMap();   // button → "is the open question still about the same thing?"

  /* wire(btn, opts) → disposer(). opts:
       armedLabel (string, required) — the "are you sure" label shown while armed.
       onConfirm  (function, required) — called on the confirming (second) click; may return a Promise.
       timeoutMs  (number) — auto-disarm delay; default 4000. <=0 means never auto-disarm.
       restLabel  (string) — override the resting label (default: the button's current textContent).
       about      (function) — returns the id of the thing the button acts on right now (see ONE QUESTION, ONE THING).
       onArm      (function) — fired after the button arms (first click); use for the danger sfx or
                               extra DOM the site wants armed alongside (e.g. a red row hairline + hint).
       onDisarm   (function) — fired after a real disarm (auto-timeout or the confirming click); the
                               mirror of onArm — tear down whatever onArm added. Not fired on dispose-
                               when-already-resting. Both receive the button as their only argument. */
  function wire(btn, opts) {
    opts = opts || {};
    if (!btn || typeof btn.addEventListener !== 'function') return function () {};
    const armedLabel = String(opts.armedLabel != null ? opts.armedLabel : 'Confirm?');
    const timeoutMs = (typeof opts.timeoutMs === 'number') ? opts.timeoutMs : DEFAULT_TIMEOUT;
    const onConfirm = (typeof opts.onConfirm === 'function') ? opts.onConfirm : function () {};
    const onArm = (typeof opts.onArm === 'function') ? opts.onArm : null;
    const onDisarm = (typeof opts.onDisarm === 'function') ? opts.onDisarm : null;
    const about = (typeof opts.about === 'function') ? opts.about : null;
    const restLabel = (opts.restLabel != null) ? String(opts.restLabel) : String(btn.textContent || '');

    let armed = false;
    let asked;            // what the open question is about
    let timer = null;

    function clearTimer() { if (timer) { try { clearTimeout(timer); } catch (_) {} timer = null; } }

    function disarm() {
      clearTimer();
      const wasArmed = armed;
      armed = false;
      try { btn.textContent = restLabel; } catch (_) {}
      if (btn.classList) btn.classList.remove('armed');
      if (btn.dataset) delete btn.dataset.armed;
      if (wasArmed && onDisarm) { try { onDisarm(btn); } catch (_) {} }
    }

    // the thing changed under an open question: that question is over
    function recheck() { if (armed && about && about() !== asked) disarm(); }

    function arm() {
      armed = true;
      if (about) asked = about();
      try { btn.textContent = armedLabel; } catch (_) {}
      if (btn.classList) btn.classList.add('armed');
      if (btn.dataset) btn.dataset.armed = '1';
      if (onArm) { try { onArm(btn); } catch (_) {} }
      clearTimer();
      if (timeoutMs > 0 && typeof setTimeout === 'function') {
        timer = setTimeout(function () {
          // also while the button is out of the page: put back later, it would still be armed, and one press would confirm
          if (armed) disarm();
        }, timeoutMs);
      }
    }

    function onClick(e) {
      if (e && typeof e.preventDefault === 'function') e.preventDefault();
      recheck();
      if (!armed) { arm(); return; }
      disarm();
      onConfirm(e);
    }

    btn.addEventListener('click', onClick);
    checks.set(btn, recheck);

    // disposer: unbind + restore the resting state.
    return function dispose() {
      clearTimer();
      btn.removeEventListener('click', onClick);
      checks.delete(btn);
      if (armed) disarm();
    };
  }

  function recheck(btn) { const check = btn && checks.get(btn); if (check) check(); }

  /* A HELD KEY NEVER ANSWERS WHAT IT ASKED. Holding Enter on a focused key makes the browser click it again with every automatic
     repeat: the first press asked SURE?, the same hold said yes, and a chat, a schedule or the whole floor was gone in half a second.
     It also pressed whatever the first press had put the keyboard on (a menu's first entry, a confirmation's yes). So a repeat stops
     here, before any handler and before the browser's own click; a second press is a new press and works at once. Only keys and menu
     entries: a repeat in a text field, on the floor or in a web page an agent shows belongs to that.
     Escape is one press wherever the keyboard is: held in a window with a typed draft it left the field, asked UNSAVED (close again to
     discard) and threw the draft away; held anywhere else it closed every open window. One press, one layer. */
  const PRESSABLE = 'button, summary, a[href], input[type="button"], input[type="submit"], input[type="checkbox"], input[type="radio"], [role="button"], [role^="menuitem"], [role="option"], [role="tab"], [role="switch"], [role="checkbox"], [role="radio"]';
  function heldPress(e) {
    if (!e.repeat || (e.key !== 'Enter' && e.key !== ' ' && e.key !== 'Escape')) return;
    const t = e.target;
    if (e.key !== 'Escape' && (!t || typeof t.matches !== 'function' || !t.matches(PRESSABLE))) return;
    e.preventDefault();
    e.stopImmediatePropagation();
  }
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') window.addEventListener('keydown', heldPress, true);

  return { wire, recheck, heldPress, DEFAULT_TIMEOUT };
});
