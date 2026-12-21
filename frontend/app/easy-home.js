/* STARNET — easy-home.js : ABOUT YOU, RECRUIT and BUILD MODE made plain (2026-12-07, the easy-StarNet pass; kit: easypanel.js). */
'use strict';
const EasyHome = (() => {
  const esc = s => (typeof U !== 'undefined' ? U : require('../js/util.js')).esc(s);
  /* ABOUT YOU (Andrew 12-07: "too complicated and annoying to look at ... a clean get straight to the point interface ...
     every user should easily understand the purpose of it"). The nine topics were spread over three tabs of open boxes.
     Each tile names a topic and shows how many details it holds. A click opens the
     topic in place; inside is the topic's own block (its details, its add row, its starters), the same nodes. */
  const TOPIC = {
    identity: ['person', 'Who you are'],
    stack: ['cube', 'The tools you use'],
    people: ['chat', 'Who you work with'],
    goals: ['target', 'What you want to get done'],
    pain: ['flag', 'Where you need help'],
    ambition: ['star', 'Your big dream'],
    style: ['sliders', 'How you like to work'],
    standing_orders: ['shield', 'Rules every agent follows'],
    schedule: ['clock', 'When you work']
  };
  // The profile grid and station record share a small, two-ink sprite set.
  // The 16-unit grid stays crisp at the game's whole-pixel zoom levels.
  const marks = {
    identity: ['M5 1h6v1h2v2h1v7h-2v2h-1v2H5v-2H4v-2H2V4h1V2h2z', 'M5 2h5v1H5zM4 3h1v1H4zM4 5h8v5H4zM6 12h4v1H6z', 'M6 6h2v2H6zM9 8h2v1H9zM2 7h1v3H2zM13 7h1v3h-1z'],
    stack: ['M3 1h5v3H6v2H4V4H2v3h1v2h4v2h2v2h2v2h4v-4h-2V9h-2V7H9V3H8V1zM10 5l3-3h2v2l-4 4zM1 13l5-5 2 2-5 5H1z','M3 5h1v2h3v1H4V7H3zM9 9h2v2H9zM11 11h2v2h-2zM13 2h2v2h-2zM4 11h2v1H4zM2 13h2v1H2z'],
    goals: ['M1 1h2v13h2v1H0v-1h1zM3 2h6v1h5v1h1v1h-1v1h-1v2h1v1h1v1H9V9H3z','M3 3h5v2H6v2H3zM9 5h3v2H9zM5 13h6v1H5zM13 12h2v1h-2z'],
    style: ['M2 3h13v2H2zM2 11h13v2H2zM3 1h4v6H3zM9 9h4v6H9z','M4 2h2v4H4zM10 10h2v4h-2zM8 3h6v1H8zM2 11h6v1H2z'],
    standing_orders: ['M6 1h4v1h3v1h2v6h-1v2h-2v2h-2v1H9v1H7v-1H6v-1H4v-2H2V9H1V3h2V2h3z','M6 2h3v1H6zM3 3h3v1H3zM2 4h1v5H2zM4 7h2v1h1v1h1V8h1V7h1V6h1V5h2v2h-1v1h-1v1h-1v1H9v1H8v1H7v-1H6v-1H5V9H4z'],
    pain: ['M7 1h6v1h-1v2h-1v1h-1v1h4v1h-1v1h-1v1h-1v1h-1v1H9v1H8v1H7v1H6v1H4v-2h1v-2h1v-1H2V9h1V7h1V6h1V4h1V3h1z','M8 2h3v1h-1v1H9v1H8v2h4v1H8v1H5V8h1V6h1V4h1zM7 10h2v1H8v1H7z'],
    ambition: ['M7 1h2v2h1v2h5v2h-1v1h-1v1h-1v2h1v3h-2v-1H9v-1H7v1H5v1H3v-3h1V9H3V8H2V7H1V5h5V3h1z','M7 4h2v2h3v1H9v2H7v2H6V9H5V8H4V7H3V6h4zM11 11h1v1h-1z'],
    people: ['M5 2h5v1h1v4h-1v1H5V7H4V3h1zM4 9h7v1h1v1h1v3H2v-3h1v-1h1zM12 4h3v4h-3zM13 9h2v1h1v3h-2v-2h-1zM1 4h2v4H1zM0 9h2v2H1v2H0z','M5 3h4v1H6v2H5zM5 10h5v1H5zM3 11h2v2H3zM12 5h2v1h-2zM1 5h1v2H1z'],
    schedule: ['M2 3h12v1h1v10H1V4h1zM4 1h2v4H4zM10 1h2v4h-2z','M4 1h2v3H4zM10 1h2v3h-2zM2 5h12v1H2zM3 8h2v1H3zM7 8h2v1H7zM11 8h2v1h-2zM3 11h2v1H3zM7 11h2v1H7zM11 11h2v1h-2z']
  };
  function badge(key) {
    const art = marks[key];
    if (!art) return '';
    return '<svg class="you-pixel" viewBox="0 0 16 16" shape-rendering="crispEdges" aria-hidden="true">' +
      '<path fill="currentColor" d="' + art[0] + '"/><path fill="var(--you-ink)" d="' + art[1] + '"/>' +
      (art[2] ? '<path fill="var(--you-shadow)" d="' + art[2] + '"/>' : '') + '</svg>';
  }
  const topicNames = { stack: 'Tools', style: 'Work style', standing_orders: 'Rules', pain: 'Challenges', people: 'People', schedule: 'Schedule' };
  function topicFromQuest(root, id) {
    if (!id || !id.startsWith('dim:')) return;
    const card = Array.from(root.querySelectorAll('.you-topics .ez-card')).find(c => c.dataset.dim === id.slice(4));
    if (card && EasyPanel.reveal(card)) card.querySelector('.ez-head').focus();
  }
  // dims: [{ key, label }], blocks: { key: the topic's own element }, counts: { key: saved details }, extra: { key: a node to put first inside }
  function topics(host, dims, blocks, counts, extra) {
    if (typeof EasyPanel === 'undefined' || !EasyPanel.card) { dims.forEach(d => { if (blocks[d.key]) host.appendChild(blocks[d.key]); }); return null; }
    const wrap = document.createElement('div'); wrap.className = 'you-topics';
    dims.forEach(d => {
      const block = blocks[d.key]; if (!block) return;
      const meta = TOPIC[d.key] || ['doc', ''], n = (counts && counts[d.key]) || 0;
      const inner = document.createElement('div');
      if (extra && extra[d.key]) inner.appendChild(extra[d.key]);
      inner.appendChild(block);
      const c = EasyPanel.card({ icon: meta[0], name: topicNames[d.key] || d.label, line: meta[1], stat: n ? n + ' saved' : 'empty', body: inner });
      c.dataset.dim = d.key;
      const head = c.querySelector('.ez-head');
      const mark = head.querySelector('.ez-ico');
      if (mark && marks[d.key]) mark.innerHTML = badge(d.key);
      const title = topicNames[d.key] || d.label;
      head.setAttribute('aria-label', title + ', ' + n + ' saved. ' + meta[1]);
      head.dataset.tip = meta[1];
      const stat = head.querySelector('.ez-stat');
      if (stat) { stat.textContent = n ? String(n) : '+'; stat.setAttribute('aria-hidden', 'true'); }
      c.classList.toggle('you-known', n > 0);
      wrap.appendChild(c);
    });
    host.appendChild(wrap);
    EasyPanel.list(wrap, 'you');
    return wrap;
  }
  /* BUILD MODE'S COACH BAR (Andrew 12-07: "should feel and operate like a real videogame"). The words that say what to do
     next were one cut-off line at the foot of the library ("Pick a prop, then click the floor to place it · cli…"), or
     hidden while a tool was armed. They are now where a game puts them: one bar at the bottom of the play field. The first
     clause is the move, big; the rest are short tips; the camera keys are key caps. The words are build.js's own (setHint),
     never a second copy. It takes no clicks and never covers a control. */
  function coach(root, text, keys, urgent) {
    if (!root || !root.querySelector) return null;
    let bar = root.querySelector(':scope > .build-coach');
    if (!bar) {
      bar = document.createElement('div'); bar.className = 'build-coach'; bar.setAttribute('role', 'status'); bar.setAttribute('aria-live', 'polite');
      root.appendChild(bar); root.classList.add('has-coach');
    }
    const parts = String(text || '').split(' · ').map(x => x.trim()).filter(Boolean);
    const caps = String(keys || '').split(' · ').map(x => x.trim()).filter(Boolean).map(k => { const i = k.indexOf(' '); return i < 0 ? [k, ''] : [k.slice(0, i), k.slice(i + 1)]; });
    const html = '<div class="bc-do">' + esc(parts[0] || '') + '</div>'
      + (parts.length > 1 ? '<div class="bc-tips">' + parts.slice(1).map(p => '<span class="bc-tip">' + esc(p) + '</span>').join('') + '</div>' : '')
      + (caps.length ? '<div class="bc-keys">' + caps.map(c => '<span class="bc-key"><b>' + esc(c[0].toUpperCase()) + '</b>' + esc(c[1]) + '</span>').join('') + '</div>' : '');
    if (bar._html !== html) { bar._html = html; bar.innerHTML = html; }
    bar.classList.toggle('is-urgent', !!urgent);
    // sit beside the library, wherever it is (open, minimised, on the other side)
    const dock = root.querySelector('.refit-dock');
    if (dock && dock.getBoundingClientRect) { const r = dock.getBoundingClientRect(); bar.style.setProperty('--bc-left', (r.width && r.left < 200 ? Math.round(r.right) : 0) + 'px'); }
    return bar;
  }
  return { topics, TOPIC, coach, topicFromQuest, badge };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = EasyHome;
