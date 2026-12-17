/* STARNET — easypanel.js : THE EASY PANEL KIT (2026-12-07).

   Andrew 12-07, after opening every panel: "big dense annoying uninformative menus that make the users scratch their
   head", "A 10 YEAR OLD SHOULD UNDERSTAND IT", "less paragraph just a CLEAN INFORMATIVE EASY TO USE MENU". The one panel
   he called right is the RECRUITMENT BAY: a short list of cards, each an icon, a name and one plain line.

   This gives every panel that shape without rebuilding what is inside it:

     cards(pane)   a pane made of headed groups (SETTINGS: section.settings-group > h4.ms-h + its controls) becomes a
                   LIST OF CARDS. Each card: icon, the group's name, one plain line saying what it is for. A click opens
                   the card IN PLACE, one at a time. The controls inside are the SAME nodes with the same ids and the
                   same wiring: they are moved into the card, never rebuilt, so nothing is lost and every saved link,
                   search hit and test that finds a control by id still finds it.
     card(opts)    one card built by hand (icon, name, line, stat, body); list(parent, key) makes a parent of them a list.
     reveal(node)  opens the card that holds a control (a deep link landing on a setting).
     A heading marked `ez-main` is the pane's MAIN MENU: its group stays open and plain above the cards.

   The plain lines live in LINES below, keyed by the group's own heading, so the words are in one place. A heading with
   no line of its own keeps its old sub-heading. Pure DOM; no state but which card was last open in each pane. */
'use strict';
const EasyPanel = (() => {
  // heading (upper-cased, up to its dash or dot) -> [icon in railicons.js, the one plain line]. A line is a TAGLINE the
  // length of a RECRUIT card's ("Direction, bets & next moves"): it must fit one line at the window's opening width.
  const LINES = {
    // SETTINGS › APP & BACKUP
    'POWER': ['plug', 'Stay awake, start at login'],
    'RUNTIME LIMITS': ['clock', 'How long an agent may run'],
    'RECOVERY BUNDLE': ['download', 'Save your whole station'],
    'STATION BACKUP': ['doc', 'Save just your setup'],
    'UPDATES': ['loop', 'Get the newest StarNet'],
    'DIAGNOSTICS': ['search', 'A safe report for a bug'],
    'LIVE DOCTOR': ['target', 'Test that it all works'],
    'ABOUT': ['book', 'What StarNet is'],
    // SETTINGS › LOOK & SOUND
    'PHOSPHOR THEME': ['sun', 'Your station’s colour'],
    'SCREEN STYLE': ['monitor', 'CREW and COMMS'],
    'CUSTOM PHOSPHOR': ['sliders', 'Mix your own colour'],
    'ROOM LIGHTING': ['moon', 'How bright rooms are'],
    'BACKDROP': ['globe', 'The view outside'],
    'DISPLAY': ['monitor', 'Text size and hints'],
    'CRT': ['spark', 'The old-screen effect'],
    'SOUND': ['bell', 'Clicks, hum and chimes'],
    'SPOKEN VOICE': ['chat', 'Each agent’s voice'],
    'VOICE EFFECT': ['sliders', 'A radio sound on voices'],
    // SETTINGS › AI & MODELS
    'API KEYS': ['key', 'Paste a key (optional)'],
    'FALLBACK MODELS': ['loop', 'A backup if your AI fails'],
    'NEW AGENT DEFAULTS': ['person', 'The AI new agents get'],
    'VOICE CHAT MODEL': ['chat', 'A faster AI for speech'],
    // SETTINGS › AUTONOMY, PERMISSIONS, REMOTE
    'FINE-TUNE': ['sliders', 'How far agents go alone'],
    'WHILE YOU’RE AWAY': ['moon', 'What they did, and why'],
    'EACH CREW MEMBER': ['person', 'One agent, its own rule'],
    'STANDING APPROVALS': ['shield', 'Your ALWAYS answers'],
    'PHONE ACCESS': ['phone', 'Run it from your phone'],
    'PAIRED PHONES': ['link', 'Phones that can reach it'],
    // SETTINGS › USAGE
    'SPENDING LIMITS': ['coin', 'The most agents may spend'],
    'THE FINE PRINT': ['doc', 'What a limit can’t stop'],
    'WHAT CAN STOP A RUN': ['shield', 'Every limit in force now']
  };
  const esc = s => (typeof U !== 'undefined' ? U : require('../js/util.js')).esc(s);
  const nameOf = h => String((h.firstChild && h.firstChild.textContent) || h.textContent || '').replace(/\s*[—·].*$/, '').trim().toUpperCase();
  const oldLine = h => { const d = h.querySelector('.dim'); return d ? d.textContent.replace(/^[\s—·-]+/, '').trim() : ''; };
  const icon = n => (typeof RailIcons !== 'undefined' && RailIcons.svg && n) ? (RailIcons.svg(n) || '') : '';
  const lastOpen = new Map();   // pane key -> the card name last opened there (a pane is rebuilt on a re-read)
  let seq = 0;

  function setOpen(card, on) {
    const head = card.querySelector(':scope > .ez-head'), body = card.querySelector(':scope > .ez-body');
    if (!head || !body) return;
    card.classList.toggle('ez-open', !!on);
    head.setAttribute('aria-expanded', on ? 'true' : 'false');
    body.hidden = !on;
  }
  function openOnly(pane, card, on) {
    pane.querySelectorAll(':scope > .ez-card.ez-open').forEach(c => { if (c !== card) setOpen(c, false); });
    setOpen(card, on);
    if (pane.dataset.ezKey) { if (on) lastOpen.set(pane.dataset.ezKey, card.dataset.ezName); else lastOpen.delete(pane.dataset.ezKey); }
  }

  // Single-choice button rows. Keep the original data attributes for the
  // settings search and callers that address individual buttons.
  function choices(attr, rows, current) {
    return rows.map(([value, label, help]) => {
      const on = value === current;
      const title = help ? ' title="' + esc(help) + '"' : '';
      return '<button type="button" class="set-theme' + (on ? ' sel' : '') + '" aria-pressed="' + on +
        '" data-' + attr + '="' + esc(value) + '"' + title + '>' + esc(label) + '</button>';
    }).join('');
  }
  function wireChoices(host, attr, select) {
    const key = 'data-' + attr;
    const buttons = host.querySelectorAll('button[' + key + ']');
    buttons.forEach(button => button.addEventListener('click', () => {
      const current = select(button.getAttribute(key));
      buttons.forEach(b => {
        const on = b.getAttribute(key) === current;
        b.classList.toggle('sel', on);
        b.setAttribute('aria-pressed', String(on));
      });
    }));
  }

  /* Turn a pane's headed groups into cards. `key` names the pane (so the open card survives a rebuild); a pane with
     fewer than two headed groups is left as it is. Returns how many cards it made. */
  function cards(pane, key) {
    if (!pane || pane.classList.contains('ez-cards')) return 0;
    const headed = Array.from(pane.children).filter(g => g.matches('section.settings-group') && g.querySelector(':scope > h4.ms-h'));
    // a heading marked ez-main is the pane's MAIN MENU: it stays open and plain, and the rest become cards under it
    const groups = headed.filter(g => !g.querySelector(':scope > h4.ms-h.ez-main'));
    if (!groups.length || headed.length < 2) return 0;
    pane.classList.add('ez-cards');
    if (key) pane.dataset.ezKey = key;
    groups.forEach(g => {
      const h = g.querySelector(':scope > h4.ms-h'), name = nameOf(h), meta = LINES[name] || ['', ''];
      const line = meta[1] || oldLine(h);
      const id = 'ez-body-' + (++seq);
      const body = document.createElement('div');
      body.className = 'ez-body'; body.id = id; body.hidden = true;
      Array.from(g.childNodes).forEach(n => { if (n !== h) body.appendChild(n); });   // the same nodes, moved
      const head = document.createElement('button');
      head.type = 'button'; head.className = 'ez-head';
      head.setAttribute('aria-expanded', 'false'); head.setAttribute('aria-controls', id);
      head.innerHTML = '<span class="ez-ico" aria-hidden="true">' + icon(meta[0] || 'gear') + '</span>'
        + '<span class="ez-txt"><span class="ez-name">' + esc(name) + '</span>' + (line ? '<span class="ez-line">' + esc(line) + '</span>' : '') + '</span>'
        + '<span class="ez-chev" aria-hidden="true"></span>';
      head.addEventListener('click', () => {
        const on = !g.classList.contains('ez-open');
        openOnly(pane, g, on);
        if (on) { try { g.scrollIntoView({ block: 'nearest' }); } catch (_) { /* already in view */ } }
      });
      h.classList.add('ez-h');   // kept in the page (ids, search hits, screen readers' outline), not drawn twice
      g.classList.add('ez-card'); g.dataset.ezName = name;
      g.appendChild(head); g.appendChild(body);
    });
    const want = key && lastOpen.get(key);
    if (want) { const c = groups.find(g => g.dataset.ezName === want); if (c) setOpen(c, true); }
    return groups.length;
  }

  /* A card built by hand, for a panel that is not made of settings groups. opts: icon (a railicons.js name), name, line (one
     short plain line), stat (a few words at the right: "3 saved"), body (a node, or html). Returns the card. Put the cards
     in one parent and call list(parent, key): they open one at a time and the parent remembers which. */
  function card(opts) {
    const o = opts || {}, id = 'ez-body-' + (++seq);
    const c = document.createElement('section'); c.className = 'ez-card'; c.dataset.ezName = String(o.name || '');
    const body = document.createElement('div'); body.className = 'ez-body'; body.id = id; body.hidden = true;
    if (o.body && o.body.nodeType) body.appendChild(o.body); else if (o.body) body.innerHTML = String(o.body);
    const head = document.createElement('button');
    head.type = 'button'; head.className = 'ez-head' + (o.stat ? ' ez-has-stat' : '');
    head.setAttribute('aria-expanded', 'false'); head.setAttribute('aria-controls', id);
    head.innerHTML = '<span class="ez-ico" aria-hidden="true">' + icon(o.icon || 'gear') + '</span>'
      + '<span class="ez-txt"><span class="ez-name">' + esc(o.name || '') + '</span>' + (o.line ? '<span class="ez-line">' + esc(o.line) + '</span>' : '') + '</span>'
      + (o.stat ? '<span class="ez-stat">' + esc(o.stat) + '</span>' : '') + '<span class="ez-chev" aria-hidden="true"></span>';
    head.addEventListener('click', () => {
      const on = !c.classList.contains('ez-open');
      if (c.parentElement) openOnly(c.parentElement, c, on); else setOpen(c, on);
      if (on) { try { c.scrollIntoView({ block: 'nearest' }); } catch (_) { /* already in view */ } }
    });
    c.appendChild(head); c.appendChild(body);
    return c;
  }
  function list(parent, key) {
    if (!parent) return;
    parent.classList.add('ez-list');
    if (key) { parent.dataset.ezKey = key; const want = lastOpen.get(key); const c = want && Array.from(parent.children).find(x => x.dataset && x.dataset.ezName === want); if (c) setOpen(c, true); }
  }

  // open the card that holds this node (a deep link, "VOICE FOR <agent>", a search result the Commander clicked)
  function reveal(node) {
    const card = node && node.closest ? node.closest('.ez-card') : null;
    if (!card || card.classList.contains('ez-open')) return !!card;
    openOnly(card.parentElement, card, true);
    return true;
  }

  // Keep each provider's existing key editor, account status and recovery actions together.
  // An unknown provider stays visible in the fallback list, even when no matching card exists.
  const managedProviders = new Set();
  function groupProviderAccounts(el, provName) {
    const list = el.querySelector('.prov-list');
    const keys = el.querySelector('.key-list');
    if (!list || !keys) return;
    const cards = new Map(Array.from(list.querySelectorAll('.prov-card[data-provider]'), card => [card.dataset.provider, card]));
    for (const account of keys.querySelectorAll('[data-key-owner]')) {
      const id = account.dataset.keyOwner, card = cards.get(id);
      if (!card) continue;
      const key = card.querySelector('.prov-manage');
      if (key) { card.nextElementSibling.appendChild(account); continue; }
      const box = document.createElement('div');
      box.className = 'key-list provider-management';
      box.id = 'provider-management-' + id;
      box.appendChild(account);
      card.after(box);
      const manage = document.createElement('button');
      manage.className = 'bb sm prov-addkey prov-manage'; manage.textContent = 'MANAGE';
      manage.type = 'button';
      manage.setAttribute('aria-label', 'Manage ' + provName(id));
      manage.setAttribute('aria-controls', box.id);
      const show = on => {
        box.hidden = !on;
        manage.setAttribute('aria-expanded', String(on));
      };
      show(managedProviders.has(id) || !!account.querySelector('.expired, .codex-inline:not([hidden])'));
      manage.addEventListener('click', ev => {
        ev.stopPropagation();
        if (box.hidden) managedProviders.add(id); else managedProviders.delete(id);
        show(box.hidden);
      });
      card.appendChild(manage);
    }
    if (!keys.children.length) keys.hidden = true;
    const heading = keys.previousElementSibling;
    if (heading && heading.matches('.ms-h')) heading.remove();
    list.querySelectorAll('.prov-way[data-group="key"] .prov-card, .key-row').forEach(row => { row.dataset.search = 'api keys'; });
  }

  return { cards, card, list, reveal, choices, wireChoices, groupProviderAccounts, LINES, _nameOf: nameOf };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = EasyPanel;
