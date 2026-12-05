/* STARNET — crewprogress.js : Native LV, XP progress bar, and truthful Satisfaction % on left-rail Crew Cards.

   Reads strictly from XpStore + Xp (never fabricates numbers; never emits bus events; ZERO MutationObservers —
   crewcards.js calls paintRow() inside its single existing paint pass, and XpStore.onChange() triggers live
   repaints + finite surge/level-up payoff when real ratings or XP arrive).
   Satisfaction % is shown ONLY once calibrated (samples >= Xp.MIN_SAMPLES) and is explicitly labeled SAT
   (share of work you thumbed up), never RELIABLE. Dependability rides Xp.reliability(stats) separately at >= 10 runs.

   UMD-exported so Node unit tests can assert truthful formatting and calibration bounds. */
'use strict';
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else { root.CrewProgress = api; }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const pulseTimers = new Map();
  let wired = false;

  function getXp() {
    if (typeof Xp !== 'undefined') return Xp;
    if (typeof require === 'function') {
      try { return require('./xp.js'); } catch (_) {}
    }
    return null;
  }

  /* Pure, truthful card projection from raw agent.stats. */
  function formatCard(stats) {
    const X = getXp();
    if (!X || !X.compute) {
      return {
        level: 1, pct: 0, xp: 0, inLevel: 0, span: 50, toNext: 50,
        lvText: 'LV 1', satText: '', satTier: '', satKnown: false, satPct: null,
        dependable: false, relPct: null, samples: 0,
        tip: 'LV 1 · Rate completed tasks with thumbs up to earn XP'
      };
    }
    const s = stats || X.fresh();
    const m = X.compute(s);
    const r = X.reliability ? X.reliability(s) : null;
    const minSamples = X.MIN_SAMPLES || 3;
    const satKnown = !!m.known;
    const satPct = satKnown ? m.confidence : null;
    const satText = satKnown ? (satPct + '% SAT') : '';
    const satTier = !satKnown ? '' : m.band === 'trusted' ? 'trusted' : m.band === 'reliable' ? 'high' : m.band === 'steady' ? 'steady' : 'low';
    const runsOwned = (s && s.counters && Number(s.counters.runsOwned)) || 0;
    const dependable = !!(r && r.known && runsOwned >= 10 && r.band === 'dependable');

    const tipParts = ['LV ' + m.level + ' · ' + m.inLevel + '/' + m.span + ' XP (' + m.toNext + ' XP to LV ' + (m.level + 1) + ')'];
    if (satKnown) {
      tipParts.push('Satisfaction: ' + satPct + '% from your ' + m.samples + ' ratings' + (m.band === 'trusted' ? ' (trusted tier)' : ''));
    } else {
      const rem = Math.max(1, minSamples - m.samples);
      tipParts.push('Satisfaction calibrates after ' + rem + ' more rating' + (rem === 1 ? '' : 's'));
    }
    if (dependable && r && r.pct != null) {
      tipParts.push('Finish rate: ' + r.pct + '% across ' + runsOwned + ' runs (dependable)');
    }

    return {
      level: m.level,
      pct: Math.max(0, Math.min(100, m.pct || 0)),
      xp: m.xp,
      inLevel: m.inLevel,
      span: m.span,
      toNext: m.toNext,
      lvText: 'LV ' + m.level,
      satText,
      satTier,
      satKnown,
      satPct,
      dependable,
      relPct: (r && r.known) ? r.pct : null,
      samples: m.samples,
      tip: tipParts.join(' · ')
    };
  }

  function statsFor(agentId) {
    if (typeof XpStore !== 'undefined' && XpStore.snapshot) {
      const snap = XpStore.snapshot(agentId);
      if (snap && snap.stats) return snap.stats;
    }
    return null;
  }

  function ensureStrip(row) {
    const main = row && row.querySelector ? row.querySelector('.crew-main') : null;
    if (!main || typeof document === 'undefined') return null;
    let strip = main.querySelector('.crew-xp-strip');
    if (strip) return strip;
    strip = document.createElement('div');
    strip.className = 'crew-xp-strip';
    strip.innerHTML =
      '<div class="crew-xp-bar-row">'
      + '<span class="crew-xp-lv"></span>'
      + '<div class="crew-xp-track" role="progressbar" aria-valuemin="0" aria-valuemax="100">'
      + '<div class="crew-xp-fill"></div>'
      + '</div>'
      + '</div>'
      + '<div class="crew-xp-sat"></div>';
    main.appendChild(strip);
    return strip;
  }

  function paintRow(row) {
    if (!row || !row.dataset || !row.dataset.agentId) return;
    const strip = ensureStrip(row);
    if (!strip) return;
    const id = row.dataset.agentId;
    const info = formatCard(statsFor(id));

    const lv = strip.querySelector('.crew-xp-lv');
    const sat = strip.querySelector('.crew-xp-sat');
    const track = strip.querySelector('.crew-xp-track');
    const fill = strip.querySelector('.crew-xp-fill');

    if (lv && lv.textContent !== info.lvText) lv.textContent = info.lvText;
    if (sat) {
      if (sat.textContent !== info.satText) sat.textContent = info.satText;
      sat.className = 'crew-xp-sat' + (info.satTier ? ' tier-' + info.satTier : '') + (info.dependable ? ' is-dependable' : '');
      sat.hidden = !info.satKnown;
    }
    if (track) {
      track.setAttribute('aria-valuenow', String(info.pct));
      track.setAttribute('aria-label', info.lvText + ' XP progress ' + info.pct + '%');
    }
    if (fill) {
      const w = info.pct > 0 ? Math.max(4, info.pct) + '%' : '0%';
      if (fill.style.width !== w) fill.style.width = w;
    }
    if (strip.getAttribute('data-tip') !== info.tip) strip.setAttribute('data-tip', info.tip);
    if (!row.classList.contains('has-xp')) row.classList.add('has-xp');
  }

  function paint() {
    if (typeof document === 'undefined') return;
    const rows = document.querySelectorAll('#crew .crew-row[data-agent-id]');
    for (const row of rows) paintRow(row);
  }

  /* Trigger a finite phosphor/gold surge + floating XP delta badge on the agent's Crew Card. */
  function pulse(agentId, opts) {
    opts = opts || {};
    if (typeof document === 'undefined') return false;
    const id = String(agentId || 'agent');
    paint();
    const rows = document.querySelectorAll('#crew .crew-row[data-agent-id]');
    let row = null;
    for (const r of rows) { if (r.dataset && r.dataset.agentId === id) { row = r; break; } }
    if (!row) return false;

    const prev = pulseTimers.get(id);
    if (prev) { clearTimeout(prev.card); clearTimeout(prev.badge); }

    row.classList.remove('crew-xp-surge', 'crew-xp-levelup');
    void row.offsetWidth;
    row.classList.add(opts.levelUp ? 'crew-xp-levelup' : 'crew-xp-surge');

    const oldBadge = row.querySelector('.crew-xp-delta');
    if (oldBadge) oldBadge.remove();

    let label = '';
    if (opts.label) label = String(opts.label);
    else if (opts.levelUp && opts.levelTo) label = '★ LV ' + opts.levelTo;
    else if (opts.deltaXp > 0) label = '+' + Math.round(opts.deltaXp) + ' XP';
    else if (opts.satMoved) {
      const info = formatCard(statsFor(id));
      if (info.satPct != null) label = info.satPct + '% SAT';
    }

    let badge = null;
    if (label) {
      badge = document.createElement('span');
      badge.className = 'crew-xp-delta' + (opts.levelUp ? ' is-levelup' : '');
      badge.textContent = label;
      row.classList.add('has-xp-delta');
      row.classList.toggle('is-narrow-delta', (row.clientWidth || 0) > 0 && row.clientWidth < 210);
      row.appendChild(badge);
    }

    const cardTimer = setTimeout(() => {
      row.classList.remove('crew-xp-surge', 'crew-xp-levelup');
    }, opts.levelUp ? 1600 : 1100);
    const badgeTimer = setTimeout(() => {
      if (badge && badge.parentNode) badge.remove();
      row.classList.remove('has-xp-delta', 'is-narrow-delta');
      pulseTimers.delete(id);
    }, opts.levelUp ? 2200 : 1600);

    pulseTimers.set(id, { card: cardTimer, badge: badgeTimer });
    return true;
  }

  function wire() {
    if (wired || typeof document === 'undefined') return;
    wired = true;
    if (typeof XpStore !== 'undefined' && XpStore.onChange) {
      XpStore.onChange(ev => {
        paint();
        if (ev && !ev.silent && ev.agentId && (ev.levelUp || ev.deltaXp > 0 || ev.satMoved)) {
          pulse(ev.agentId, ev);
        }
      });
    }
    paint();
  }

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wire);
    else wire();
  }

  return { formatCard, paint, paintRow, pulse, wire };
});
