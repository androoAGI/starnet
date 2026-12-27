/* STARNET — windows/trophies.js : the TROPHY CASE window (extracted verbatim from stationui.js).
   Loads AFTER stationui.js (see index.html) and registers itself via StationUI.registerWindow;
   the only stationui internals it touches are the enumerated StationUI.h helper surface. */
'use strict';
(() => {
  if (typeof StationUI === 'undefined' || !StationUI.registerWindow) return;
  const esc = StationUI.h.esc;

  /* ============== TROPHY CASE (G3b) ==============
     The station-wide surface the TROPHY CASE prop opens: REAL earned achievements made permanent. Every trophy
     is a genuine completion (a completed quest / an earned milestone) projected by the pure Trophies engine over
     the live quest view + the durable QuestState memory. Dates are honest — a completion with no knowable date
     (a resumed pre-fix save) renders "date unknown", NEVER 1969 (the whole point of the G3b hydrate fix). An
     empty case shows honest dust, not placeholder trophies. The LIVING TOOLS shelf lists Commander-saved seeds
     with their real lifetime + 7-day run counts (the seed-reuse aggregate). No XP is minted anywhere here. */
  function buildTrophies(body) {
    // fold the live memory first so a just-completed quest is a trophy the instant this opens (buildQuests idiom).
    const QSS = (typeof QuestStateStore !== 'undefined') ? QuestStateStore : null;
    const SQS = (typeof StationQuestStore !== 'undefined') ? StationQuestStore : null;
    if (SQS && SQS.sync) { try { SQS.sync(); } catch (_) {} }
    if (QSS && QSS.sync) { try { QSS.sync(); } catch (_) {} }
    const v = (typeof QuestStore !== 'undefined' && QuestStore.view) ? QuestStore.view() : null;
    const quests = (v && Array.isArray(v.quests)) ? v.quests : [];
    const stateOf = (QSS && QSS.stateOf) ? (id => QSS.stateOf(id)) : (() => null);
    const tools = (typeof SeedReuseStore !== 'undefined' && SeedReuseStore.livingTools) ? SeedReuseStore.livingTools() : [];
    const surf = (typeof Trophies !== 'undefined' && Trophies.build)
      ? Trophies.build({ quests, stateOf, tools })
      : { trophies: [], tools: [], earned: 0, empty: true };

    const KIND = { milestone: 'MILESTONE', 'station-gap': 'CAPABILITY', station: 'STATION', dossier: 'DOSSIER', idea: 'WORK' };
    // a date as the station prints one (old-UI review 10-26 #12): "Oct 13", the year only when it is not this one — not 10/13/2026
    const fmtDate = at => { if (at == null) return 'date unknown'; const d = new Date(at); if (isNaN(d.getTime())) return 'date unknown';
      const o = { month: 'short', day: 'numeric' }; if (d.getFullYear() !== new Date().getFullYear()) o.year = 'numeric'; return d.toLocaleDateString('en-US', o); };
    // the case's marks, drawn on the 16px icon grid in gold (old-UI review 10-26 #10) — the ★ and ◆ were fallback-font glyphs
    const STAR = '<svg viewBox="0 0 16 16" focusable="false"><path d="M8 1.5l1.9 4.2 4.6.5-3.4 3.1 1 4.5L8 11.5l-4.1 2.3 1-4.5-3.4-3.1 4.6-.5z"/></svg>';
    const GEM = '<svg viewBox="0 0 16 16" focusable="false"><path d="M8 2l5 6-5 6-5-6z"/></svg>';
    // The rim, ribbons and enamel are drawn locally. Only completed quests get a medal.
    const marks = {
      'st:crew': ['crew', 'Crew of two'], 'st:belt': ['flow', 'First conveyor'], 'st:connector': ['plug', 'First service'],
      'dim:identity': ['person', 'Identity'], 'dim:goals': ['target', 'Aims'], 'dim:standing_orders': ['shield', 'Standing orders'],
      'dim:stack': ['cube', 'Stack & tools'], 'dim:people': ['chat', 'People'], 'dim:style': ['pen', 'Working style'],
      'dim:pain': ['spark', 'Pain points'], 'dim:ambition': ['flag', 'Ambition'], 'dim:schedule': ['clock', 'Schedule']
    };
    const types = { 'station-gap': 'gear', station: 'home', dossier: 'book', work: 'bag', 'arc-step': 'flag',
      maintenance: 'gear', ledger: 'record', 'arc-goal': 'target', idea: 'spark' };
    const badge = t => {
      const name = marks[t.id]?.[0] || types[t.kind];
      const glyph = name === 'crew'
        ? '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><circle cx="6" cy="5" r="2.6"/><path d="M1 14v-1a5 4 0 0 1 10 0v1M10 3a2.5 2.5 0 1 1 0 4.5M12 9q3 0 3 5"/></svg>'
        : name && typeof RailIcons !== 'undefined' ? RailIcons.svg(name) : STAR;
      const metal = t.kind === 'station' ? 'sun' : t.kind === 'dossier' ? 'ice' : 'mint';
      return '<span class="tro-medal ' + metal + '" aria-hidden="true"><i></i><b>' + glyph + '</b></span>';
    };
    const card = (t, latest) => {
      const title = marks[t.id]?.[1] || t.title;
      const reward = t.id === 'st:crew' ? 'Your lead can delegate work to another agent.' : t.reward;
      const kind = KIND[t.kind] || 'QUEST';
      return '<details class="tro-award' + (latest ? ' tro-latest' : '') + '"><summary>' + badge(t) +
        '<span class="tro-copy"><span class="tro-kicker">' + (latest ? 'LATEST UNLOCK' : esc(kind)) + '</span>' +
        '<span class="tro-title">' + esc(title) + '</span><span class="tro-date">' + esc(fmtDate(t.completedAt)) + '</span></span>' +
        '<span class="tro-open" aria-hidden="true">›</span></summary>' +
        '<div class="tro-reward">' + esc(t.title === title ? kind : t.title) + (reward ? ' · ' + esc(reward) : '') + '</div></details>';
    };

    const toolRow = tl =>
      '<div class="gx-tro on">'
      + '<div class="tro-hd"><span class="gl" aria-hidden="true">' + GEM + '</span><span class="nm">' + esc(tl.name) + '</span>'
      + '<span class="gx-tag">' + tl.runs + '&times; LIFETIME</span></div>'
      + '<div class="sub">the seed you saved &middot; ' + tl.sevenDay + '&times; in the last 7 days</div></div>';

    const latest = surf.trophies[0]?.dateKnown ? surf.trophies[0] : null;
    const next = quests.find(q => q && q.status === 'open' && q.title);
    const shelf = latest ? surf.trophies.slice(1) : surf.trophies;
    const highlight = latest ? card(latest, true) : !surf.earned
      ? '<div class="tro-empty"><span class="gl" aria-hidden="true">' + STAR + '</span>Complete a quest and your first milestone lands here.</div>' : '';
    const target = next ? '<button type="button" class="tro-next"><span class="tro-kicker">NEXT CHALLENGE</span>' +
      '<span class="tro-title">' + esc(next.title) + '</span><span class="tro-link">VIEW QUESTS ›</span></button>' : '';
    const trophiesHtml = (highlight || target ? '<div class="tro-feature">' + highlight + target + '</div>' : '') +
      (shelf.length ? '<div class="tro-shelf">' + shelf.map(t => card(t, false)).join('') + '</div>' : '');

    const toolsHtml = surf.tools.length
      ? '<div class="gx-sec" style="margin-top:14px;"><span class="gx-title">LIVING TOOLS</span> <span class="gx-tag">' + surf.tools.length + '</span></div>'
        + '<div class="gx-tros">' + surf.tools.map(toolRow).join('') + '</div>'
      : '';

    body.innerHTML = '<div class="gx tro-case">'
      + '<div class="gx-sec"><span class="gx-title">MILESTONES</span> <span class="gx-tag">' + surf.earned + ' EARNED</span></div>'
      + trophiesHtml
      + toolsHtml
      + '</div>';
    const jump = body.querySelector('.tro-next');
    if (jump) jump.onclick = () => StationUI.openTerm('quests', 'available');
  }

  StationUI.registerWindow('trophies', 'TROPHY CASE', buildTrophies, { className: 'trophies-win' });   // G3b: the TROPHY CASE prop opens this station-wide surface. PANEL shell — see the two-sizes note in style.css
})();
