/* STARNET — easy-dossier.js : AGENT DOSSIER: BRIEF, GROWTH, MEMORY and CONFIG made plain (2026-12-07, the easy-StarNet pass;
   kit: easypanel.js).

   Andrew 12-07, tab by tab: BRIEF "so hideous needs to look cleaner"; GROWTH "can use some love feel more like a game";
   MEMORY "the most hideous confusing thing ever with paragraphs of BS ... A 10 YEAR OLD SHOULD UNDERSTAND IT"; CONFIG
   "okay, very straight forward" but "all these different access things are too confusing".

   stationui.js still builds every tab (agHead / agBrief / agGrowth / agMemory / agConfig) and still owns every id and all
   the wiring. This file only ARRANGES what was built, right after a pane is filled, by moving the same nodes:

     memory(pane)  the memories come first; the learning switches (reflection, cooldown, token ceiling and their long
                   notes) move, whole, into ONE card at the foot: HOW IT LEARNS. Nothing in it is rebuilt.
     growth(pane)  the trophy case rides directly under the next challenge; the three meters follow.
     config(pane)  each group's strip gets the kit's icon well and chevron (the strip stays the same <summary>).

   BRIEF needs no script: it is the same markup drawn as one compact card list (css/easy-dossier.css).
   Pure DOM; the only state is which card the Commander left open, so a repaint does not close it under their hand. */
'use strict';
const EasyDossier = (() => {
  const esc = s => (typeof U !== 'undefined' ? U : require('../js/util.js')).esc(s);
  const icon = n => (typeof RailIcons !== 'undefined' && RailIcons.svg && n) ? (RailIcons.svg(n) || '') : '';
  const span = (cls, html) => { const s = document.createElement('span'); s.className = cls; s.setAttribute('aria-hidden', 'true'); if (html) s.innerHTML = html; return s; };
  const leftOpen = new Map();   // card key -> true while the Commander has it open (a pane is rebuilt on every repaint)
  let seq = 0;

  const headHTML = (name, line, ico) => '<span class="ez-ico" aria-hidden="true">' + icon(ico) + '</span>'
    + '<span class="ez-txt"><span class="ez-name">' + esc(name) + '</span><span class="ez-line">' + esc(line) + '</span></span>'
    + '<span class="ez-chev" aria-hidden="true"></span>';
  /* One card in the kit's shape (easypanel.css: ez-head / ez-ico / ez-name / ez-line / ez-chev / ez-body) around nodes
     that already exist. The nodes are MOVED into the body, so their ids, values and listeners come with them. */
  function card(key, name, line, ico, nodes) {
    const sec = document.createElement('section');
    sec.className = 'ez-card ezd-card'; sec.dataset.ezName = name;
    const id = 'ezd-body-' + (++seq);
    const head = document.createElement('button');
    head.type = 'button'; head.className = 'ez-head';
    head.setAttribute('aria-controls', id);
    head.innerHTML = headHTML(name, line, ico);
    const body = document.createElement('div');
    body.className = 'ez-body'; body.id = id;
    nodes.forEach(n => body.appendChild(n));
    const set = on => { sec.classList.toggle('ez-open', on); head.setAttribute('aria-expanded', on ? 'true' : 'false'); body.hidden = !on; };
    set(!!leftOpen.get(key));
    head.addEventListener('click', () => {
      const on = !sec.classList.contains('ez-open');
      set(on); if (on) leftOpen.set(key, true); else leftOpen.delete(key);
      if (on) { try { sec.scrollIntoView({ block: 'nearest' }); } catch (_) { /* already in view */ } }
    });
    sec.appendChild(head); sec.appendChild(body);
    return sec;
  }

  // MEMORY: what it remembers leads; how it learns is one card at the foot
  function memory(pane) {
    const gx = pane && pane.querySelector(':scope > .gx');
    const learn = gx && gx.querySelector(':scope > .ag-reflection-panel');
    if (!gx || !learn || gx.classList.contains('ezd-memory')) return false;
    gx.classList.add('ezd-memory');
    // inside the card the switch, the two numbers and SAVE come first; the two long notes follow, whole, as the fine print
    ['#mc-scope', '#mc-aux-tokens-note'].forEach(sel => { const n = learn.querySelector(sel); if (n) { n.classList.add('ezd-fine'); learn.appendChild(n); } });
    gx.appendChild(card('memory:learn', 'HOW IT LEARNS', 'Notes it saves after a job', 'book', [learn]));
    return true;
  }

  // GROWTH: level, next challenge, trophy case, then the three meters
  function growth(pane) {
    const g = pane && pane.querySelector('.ag-growth');
    if (!g || g.classList.contains('ezd-growth')) return false;
    g.classList.add('ezd-growth');
    const trophies = g.querySelector(':scope > .ag-achievements'), meters = g.querySelector(':scope > .ag-growth-section-title');
    if (trophies && meters) g.insertBefore(trophies, meters);
    const next = g.querySelector(':scope > .ag-next-challenge');
    if (next && !next.querySelector('.ez-ico')) next.insertBefore(span('ez-ico', icon('target')), next.firstChild);
    const star = icon('star');
    if (trophies && star) trophies.querySelectorAll('.gx-tro .gl').forEach(mark => { mark.innerHTML = star; });
    return true;
  }

  // CONFIG: each group's strip reads like every other card (icon well · name over one line · chevron)
  const CONFIG_ICON = { 'cf-grp-purpose': 'target', 'cf-grp-knows': 'doc', 'cf-grp-model': 'cube', 'cf-grp-personality': 'chat', 'cf-grp-behaves': 'shield', 'cf-grp-unit': 'person' };
  function config(pane) {
    if (!pane) return 0;
    let n = 0;
    pane.querySelectorAll(':scope > details.cf-group > summary').forEach(sum => {
      if (sum.querySelector(':scope > .ez-ico')) return;
      sum.insertBefore(span('ez-ico', icon(CONFIG_ICON[sum.parentElement.id] || 'gear')), sum.firstChild);
      sum.appendChild(span('ez-chev'));
      sum.parentElement.classList.add('ezd-group');
      n++;
    });
    // AWAY WORK leads to its own page: the same strip, its one key the whole of it
    const away = pane.querySelector(':scope > #ag-away-link'), door = away && away.querySelector('[data-away-open]');
    if (door && !door.classList.contains('ez-head')) {
      away.className = 'cf-group ez-card ezd-door'; door.className = 'ez-head';
      door.innerHTML = headHTML('AWAY WORK', 'What it works on while you are away', 'moon');
    }
    return n;
  }

  return { memory, growth, config, _card: card };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = EasyDossier;
