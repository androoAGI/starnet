/* frontend/app/agycard.js — the ANTIGRAVITY card in SETTINGS › AI & MODELS › A SUBSCRIPTION YOU HAVE (docs/plans/AGY_CREW.md).

   Antigravity is the user's own Google Antigravity CLI (`agy`) working as a CREW MEMBER: a crew member whose brain is
   ANTIGRAVITY hands each task to agy, which works with its own tools on the person's Google plan. This card says only what
   agy itself said (/api/auth/antigravity/status: installed, signed in, its plan's windows) and offers SIGN IN, which runs
   agy's own `agy acp --login`: Google's page opens in the browser and agy keeps the sign-in; StarNet never sees it.

   It is never the station's brain: a card click does not switch the station (background passes cannot run on agy), it
   says where Antigravity is picked instead, the brain choice in RECRUIT and in an agent's dossier.

   stationui.js holds the card's place and calls in:
     AgyCard.refresh(force, repaint)            ask agy's status (once, or again with force); repaint() when it lands
     AgyCard.stat(readiness, configured)        the card's status line
     AgyCard.html()                             the card's buttons and sign-in line
     AgyCard.flowing()                          a sign-in is under way (the card stays open)
     AgyCard.wire(card, ui)                     the buttons' clicks; ui = { notify, sfx, openExternal, repaint, invalidate }
     AgyCard.explainSelect(notify)              a card click: where Antigravity is picked */
'use strict';

const AgyCard = (() => {
  const BASE = '/api/auth/antigravity/';
  const GET_URL = 'https://antigravity.google/';
  let st;                      // undefined = not asked yet, null = the station couldn't answer, else agy's own status
  let pending = false;
  let attempt = 0;
  let cancelling = null;
  const flow = { on: false, msg: '', failed: false, timer: null };
  let lastRepaint = null;

  const H = () => (typeof Harness === 'object' && Harness && Harness.api) ? Harness : null;
  const esc = s => (typeof U !== 'undefined' ? U : require('../js/util.js')).esc(s);

  function refresh(force, repaint) {
    if (typeof repaint === 'function') lastRepaint = repaint;
    const h = H();
    if (!h || pending || (!force && st !== undefined)) return;
    pending = true;
    h.api.get(BASE + 'status', { timeoutMs: 45000 })
      .then(j => { st = (j && typeof j.installed === 'boolean') ? j : null; })
      .catch(() => { st = null; })
      .finally(async () => {
        if (h.refreshProviderReadiness) { try { await h.refreshProviderReadiness(); } catch (_) { /* the card keeps its last paint */ } }
        pending = false;
        if (lastRepaint) lastRepaint();
      });
  }

  // the plan's tightest window, as agy reported it (SETTINGS › USAGE has every window)
  function planLeft() {
    let low = null;
    for (const g of (st && Array.isArray(st.plan) ? st.plan : [])) {
      for (const b of (Array.isArray(g.buckets) ? g.buckets : [])) if (typeof b.remaining === 'number' && (low === null || b.remaining < low)) low = b.remaining;
    }
    return low === null ? '' : ' · PLAN ' + Math.round(low * 100) + '% LEFT';
  }

  function stat(readiness, configured) {
    if (st === null || (st && st.signedIn === null) || (readiness && readiness.credential && readiness.credential.status === 'unavailable')) return '○ COULDN’T CHECK ANTIGRAVITY';
    if (readiness && readiness.credential && readiness.credential.status === 'unknown') return '◐ CHECKING ANTIGRAVITY…';
    if (!configured) return String((readiness && readiness.reason) || '○ NOT SIGNED IN').toUpperCase();
    return '● SIGNED IN · A CREW BRAIN' + planLeft();
  }

  function html() {
    if (st === null || (st && st.signedIn === null)) return '<button class="bb sm prov-addkey" data-act="prov-agy-retry" aria-label="Check Antigravity sign-in again">⏼ TRY AGAIN</button>';
    if (!st) return '';
    if (!st.installed) return '<button class="bb sm prov-addkey" data-act="prov-agy-install" aria-label="Get Antigravity" title="Antigravity is Google’s agent app; StarNet uses its agy command">↗ GET ANTIGRAVITY</button>';
    let out = '';
    if (!st.signedIn && !flow.on) out += '<button class="bb sm prov-addkey" data-act="prov-agy-signin" aria-label="Sign in to Antigravity" title="opens Google’s sign-in in your browser — Antigravity keeps the sign-in, StarNet never sees it">' + (flow.failed ? '⏼ TRY AGAIN' : '⏼ SIGN IN') + '</button>';
    if (flow.on || flow.msg) {
      out += '<div class="key-edit prov-agy-inline"><span class="dim" id="prov-agy-status">' + esc(flow.msg) + '</span>' +
        (flow.on ? '<button class="bb sm" data-act="prov-agy-cancel">CANCEL</button>' : '') + '</div>';
    }
    return out;
  }

  function stop() { if (flow.timer) { clearTimeout(flow.timer); flow.timer = null; } }

  function done(ok, err, ui) {
    stop();
    flow.on = false; flow.failed = !ok;
    flow.msg = ok ? '' : String(err || 'Antigravity is still not signed in.');
    if (ok && ui.notify) ui.notify('✓ Antigravity signed in — pick it as a crew member’s brain in RECRUIT or in an agent’s dossier', 'good');
    if (ui.invalidate) ui.invalidate('antigravity');
    refresh(true);
    if (ui.repaint) ui.repaint();
  }

  async function signIn(ui) {
    const h = H();
    if (!h || flow.on) return;
    stop();
    const current = ++attempt;
    flow.on = true; flow.failed = false; flow.msg = 'checking Antigravity sign-in…';
    if (ui.repaint) ui.repaint();
    if (cancelling) await cancelling;
    if (current !== attempt) return;
    const r = await h.api.post(BASE + 'start', {}, { timeoutMs: 60000 }).catch(() => null);
    if (current !== attempt) return;
    const j = r && r.ok ? r.j : null;
    if (j && j.status === 'connected') return done(true, '', ui);
    if (!j || j.status !== 'pending') return done(false, (j && j.error) || (r && h.api.why ? h.api.why(r) : '') || 'couldn’t start the Antigravity sign-in — try again', ui);
    flow.msg = 'finish the Google sign-in in your browser — Antigravity keeps it, StarNet never sees it';
    if (ui.repaint) ui.repaint();
    const tick = async () => {
      flow.timer = null;
      if (!flow.on || current !== attempt) return;
      const p = await h.api.post(BASE + 'poll', {}, { timeoutMs: 60000 }).catch(() => null);
      if (!flow.on || current !== attempt) return;
      const pj = p && p.ok ? p.j : null;
      if (!pj || pj.status === 'pending') { flow.timer = setTimeout(tick, 1500); return; }   // a blip keeps polling
      done(pj.status === 'connected', pj.error, ui);
    };
    flow.timer = setTimeout(tick, 1500);
  }

  function cancel(ui) {
    ++attempt;
    stop();
    flow.on = false; flow.msg = ''; flow.failed = false;
    const h = H();
    if (h) cancelling = h.api.post(BASE + 'cancel', {}, { timeoutMs: 10000 }).catch(() => null);
    if (ui.repaint) ui.repaint();
  }

  function wire(card, ui) {
    if (!card || card.dataset.provider !== 'antigravity') return;
    ui = ui || {};
    const on = (act, fn) => { const b = card.querySelector('[data-act="' + act + '"]'); if (b) b.addEventListener('click', ev => { ev.stopPropagation(); if (ui.sfx) ui.sfx('click'); fn(); }); };
    on('prov-agy-retry', () => refresh(true));
    on('prov-agy-signin', () => signIn(ui));
    on('prov-agy-cancel', () => cancel(ui));
    on('prov-agy-install', () => { if (ui.openExternal) ui.openExternal(GET_URL); });
    const box = card.querySelector('.prov-agy-inline');
    if (box) box.addEventListener('click', ev => ev.stopPropagation());
  }

  function explainSelect(notify) {
    if (typeof notify === 'function') notify('ANTIGRAVITY is a crew member’s brain, never the station’s: pick it in RECRUIT, or in an agent’s dossier under BRAIN.', 'warn');
  }

  return { refresh, stat, html, flowing: () => flow.on, wire, explainSelect, _state: () => ({ st, flow: Object.assign({}, flow, { timer: !!flow.timer }) }) };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = AgyCard;
if (typeof window !== 'undefined') window.AgyCard = AgyCard;
