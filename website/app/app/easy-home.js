/* STARNET — easy-home.js : ABOUT YOU, RECRUIT and BUILD MODE made plain (2026-12-07, the easy-StarNet pass; kit: easypanel.js). */
'use strict';
const EasyHome = (() => {
  const esc = s => (typeof U !== 'undefined' ? U : require('../js/util.js')).esc(s);
  /* ABOUT YOU (Andrew 12-07: "too complicated and annoying to look at ... a clean get straight to the point interface ...
     every user should easily understand the purpose of it"). The nine topics were spread over three tabs of open boxes.
     They are ONE list of cards: a topic's name, one plain line saying what it is, and how much is saved. A click opens the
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
      const c = EasyPanel.card({ icon: meta[0], name: d.label, line: meta[1], stat: n ? n + ' saved' : 'empty', body: inner });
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
  return { topics, TOPIC, coach };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = EasyHome;
