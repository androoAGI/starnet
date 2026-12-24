/* Reflect a single pointer light on VECTOR's hardware. No idle animation. */
(() => {
  'use strict';
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const plate = '#sn-titlebar, #topbar, #bottombar, #chat-inputrow, .term-head, #left > h3, #chat-panel > h3';
  const key = '.bb-grp, .term-title, #comms-title, .cam-cine, .wg-add, #tb-notifs, .gd-controls > button, .term-x';
  const hardware = plate + ', ' + key;
  let active = [];
  let pending = 0;
  let pointer = null;

  function paint() {
    pending = 0;
    const next = [];
    if (pointer) {
      const { target, clientX, clientY } = pointer;
      pointer = null;
      const rail = target.closest(plate);
      const button = target.closest(key);
      // Measure before writing. A title's key can be drawn by a much narrower
      // pseudo-element, so give it the local distance, not a percentage.
      for (const el of [rail, button]) {
        if (!el || !el.isConnected) continue;
        const rect = el.getBoundingClientRect();
        if (!rect.width || !rect.height) continue;
        const x = Math.round((clientX - rect.left) * el.offsetWidth / rect.width);
        const y = Math.round((clientY - rect.top) * el.offsetHeight / rect.height);
        next.push({ el, point: x + 'px ' + y + 'px' });
      }
    }
    for (const { el } of active) {
      if (!next.some(item => item.el === el)) el.style.removeProperty('--silver-point');
    }
    for (const { el, point } of next) {
      if (el.style.getPropertyValue('--silver-point') !== point) el.style.setProperty('--silver-point', point);
    }
    active = next;
  }

  function clear() {
    pointer = null;
    if (pending) cancelAnimationFrame(pending);
    if (active.length || pending) paint();
  }

  document.addEventListener('pointermove', event => {
    if (motion.matches) return;
    if (event.pointerType === 'touch') return clear();
    if (!active.length && !pending && !event.target.closest(hardware)) return;
    if (!document.body.matches('.vx:not(.hud-mode)')) return clear();
    pointer = event;
    if (!pending) pending = requestAnimationFrame(paint);
  }, { passive: true });
  document.documentElement.addEventListener('pointerleave', clear);
  document.addEventListener('pointercancel', clear);
  window.addEventListener('blur', clear);
  motion.addEventListener('change', clear);
})();
