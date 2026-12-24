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
  // Sixteen-pixel game menu sprites. Four ink levels follow the station's palette.
  const settingSprites = {
    credits: ['M5 0h6v1h-6zM3 1h2v1h-2zM11 1h2v1h-2zM2 2h1v1h-1zM13 2h1v1h-1zM1 3h1v1h-1zM14 3h1v1h-1zM1 4h1v1h-1zM14 4h1v1h-1zM0 5h1v1h-1zM14 5h2v1h-2zM0 6h1v1h-1zM14 6h2v1h-2zM0 7h1v1h-1zM14 7h2v1h-2zM0 8h1v1h-1zM14 8h2v1h-2zM0 9h1v1h-1zM14 9h2v1h-2zM0 10h2v1h-2zM14 10h2v1h-2zM1 11h2v1h-2zM13 11h2v1h-2zM1 12h2v1h-2zM13 12h2v1h-2zM2 13h2v1h-2zM12 13h2v1h-2zM3 14h10v1h-10zM5 15h6v1h-6z', 'M5 3h6v1h-6zM4 4h2v1h-2zM10 4h2v1h-2zM3 5h3v1h-3zM10 5h3v1h-3zM3 6h2v1h-2zM11 6h2v1h-2zM3 7h1v1h-1zM7 7h3v1h-3zM12 7h1v1h-1zM3 8h1v1h-1zM7 8h3v1h-3zM12 8h1v1h-1zM3 9h2v1h-2zM11 9h2v1h-2zM3 10h3v1h-3zM10 10h3v1h-3zM4 11h2v1h-2zM10 11h2v1h-2zM5 12h6v1h-6z', 'M5 2h6v1h-6zM3 3h2v1h-2zM11 3h2v1h-2zM3 4h1v1h-1zM6 4h1v1h-1zM9 4h1v1h-1zM12 4h1v1h-1zM2 5h1v1h-1zM6 5h1v1h-1zM9 5h1v1h-1zM13 5h1v1h-1zM2 6h1v1h-1zM13 6h1v1h-1zM2 7h1v1h-1zM6 7h1v1h-1zM13 7h1v1h-1zM2 8h1v1h-1zM6 8h1v1h-1zM13 8h1v1h-1zM2 9h1v1h-1zM13 9h1v1h-1zM2 10h1v1h-1zM6 10h1v1h-1zM9 10h1v1h-1zM13 10h1v1h-1zM3 11h1v1h-1zM6 11h1v1h-1zM9 11h1v1h-1zM12 11h1v1h-1zM3 12h2v1h-2zM11 12h2v1h-2zM4 13h8v1h-8z', 'M5 1h6v1h-6zM3 2h2v1h-2zM11 2h2v1h-2zM2 3h1v1h-1zM13 3h1v1h-1zM2 4h1v1h-1zM7 4h2v1h-2zM13 4h1v1h-1zM1 5h1v1h-1zM7 5h2v1h-2zM1 6h1v1h-1zM5 6h6v1h-6zM1 7h1v1h-1zM4 7h2v1h-2zM10 7h2v1h-2zM1 8h1v1h-1zM4 8h2v1h-2zM10 8h2v1h-2zM1 9h1v1h-1zM5 9h6v1h-6zM7 10h2v1h-2zM7 11h2v1h-2z'],
    subscription: ['M1 2h14v1h-14zM0 3h1v1h-1zM15 3h1v1h-1zM0 4h1v1h-1zM14 4h2v1h-2zM0 5h1v1h-1zM15 5h1v1h-1zM0 6h1v1h-1zM15 6h1v1h-1zM0 7h1v1h-1zM15 7h1v1h-1zM0 8h1v1h-1zM15 8h1v1h-1zM0 9h1v1h-1zM15 9h1v1h-1zM0 10h1v1h-1zM15 10h1v1h-1zM0 11h1v1h-1zM15 11h1v1h-1zM1 12h14v1h-14z', 'M8 5h6v1h-6zM3 6h1v1h-1zM8 6h6v1h-6zM3 7h1v1h-1zM8 7h1v1h-1zM8 8h6v1h-6zM3 9h6v1h-6zM13 9h1v1h-1zM8 10h6v1h-6z', 'M2 4h12v1h-12zM2 5h2v1h-2zM7 5h1v1h-1zM14 5h1v1h-1zM2 6h1v1h-1zM14 6h1v1h-1zM2 7h1v1h-1zM9 7h1v1h-1zM14 7h1v1h-1zM2 8h2v1h-2zM7 8h1v1h-1zM14 8h1v1h-1zM2 9h1v1h-1zM9 9h1v1h-1zM12 9h1v1h-1zM14 9h1v1h-1zM2 10h1v1h-1zM14 10h1v1h-1z', 'M1 3h14v1h-14zM1 4h1v1h-1zM1 5h1v1h-1zM4 5h3v1h-3zM1 6h1v1h-1zM4 6h4v1h-4zM1 7h1v1h-1zM4 7h4v1h-4zM10 7h4v1h-4zM1 8h1v1h-1zM4 8h3v1h-3zM1 9h1v1h-1zM10 9h2v1h-2zM1 10h1v1h-1zM3 10h5v1h-5zM1 11h14v1h-14z'],
    key: ['M10 1h4v1h-4zM9 2h1v1h-1zM14 2h1v1h-1zM8 3h1v1h-1zM15 3h1v1h-1zM7 4h1v1h-1zM15 4h1v1h-1zM7 5h1v1h-1zM15 5h1v1h-1zM7 6h1v1h-1zM15 6h1v1h-1zM6 7h1v1h-1zM14 7h1v1h-1zM5 8h1v1h-1zM9 8h5v1h-5zM4 9h1v1h-1zM8 9h1v1h-1zM3 10h1v1h-1zM8 10h1v1h-1zM2 11h1v1h-1zM8 11h1v1h-1zM1 12h1v1h-1zM5 12h3v1h-3zM1 13h1v1h-1zM6 13h1v1h-1zM1 14h6v1h-6z', '', 'M11 3h2v1h-2zM10 4h1v1h-1zM13 4h1v1h-1zM10 5h1v1h-1zM13 5h1v1h-1zM11 6h2v1h-2zM8 8h1v1h-1zM7 9h1v1h-1zM6 10h2v1h-2zM5 11h3v1h-3zM4 12h1v1h-1zM4 13h2v1h-2z', 'M10 2h4v1h-4zM9 3h2v1h-2zM13 3h2v1h-2zM8 4h2v1h-2zM14 4h1v1h-1zM8 5h2v1h-2zM14 5h1v1h-1zM8 6h3v1h-3zM13 6h2v1h-2zM7 7h7v1h-7zM6 8h2v1h-2zM5 9h2v1h-2zM4 10h2v1h-2zM3 11h2v1h-2zM2 12h2v1h-2zM2 13h2v1h-2z'],
    own: ['M1 1h14v1h-14zM0 2h1v1h-1zM15 2h1v1h-1zM0 3h1v1h-1zM14 3h2v1h-2zM0 4h1v1h-1zM15 4h1v1h-1zM0 5h1v1h-1zM15 5h1v1h-1zM0 6h1v1h-1zM15 6h1v1h-1zM0 7h1v1h-1zM15 7h1v1h-1zM0 8h1v1h-1zM15 8h1v1h-1zM0 9h1v1h-1zM14 9h2v1h-2zM0 10h1v1h-1zM15 10h1v1h-1zM1 11h5v1h-5zM10 11h5v1h-5zM6 12h1v1h-1zM9 12h1v1h-1zM4 13h2v1h-2zM10 13h2v1h-2zM4 14h1v1h-1zM11 14h1v1h-1z', '', 'M2 3h12v1h-12zM2 4h1v1h-1zM13 4h2v1h-2zM2 5h1v1h-1zM13 5h2v1h-2zM2 6h1v1h-1zM13 6h2v1h-2zM2 7h1v1h-1zM13 7h2v1h-2zM2 8h1v1h-1zM13 8h2v1h-2zM2 9h12v1h-12zM12 10h3v1h-3zM6 11h4v1h-4zM8 12h1v1h-1zM6 13h1v1h-1zM8 13h2v1h-2z', 'M1 2h14v1h-14zM1 3h1v1h-1zM1 4h1v1h-1zM1 5h1v1h-1zM4 5h1v1h-1zM1 6h1v1h-1zM5 6h1v1h-1zM1 7h1v1h-1zM4 7h1v1h-1zM7 7h3v1h-3zM1 8h1v1h-1zM1 9h1v1h-1zM1 10h11v1h-11zM7 12h1v1h-1zM7 13h1v1h-1zM5 14h6v1h-6z'],
    wait: ['M2 2h5v1h-5zM9 2h5v1h-5zM2 3h1v1h-1zM6 3h1v1h-1zM9 3h1v1h-1zM13 3h1v1h-1zM2 4h1v1h-1zM6 4h1v1h-1zM9 4h1v1h-1zM13 4h1v1h-1zM2 5h1v1h-1zM6 5h1v1h-1zM9 5h1v1h-1zM13 5h1v1h-1zM2 6h1v1h-1zM6 6h1v1h-1zM9 6h1v1h-1zM13 6h1v1h-1zM2 7h1v1h-1zM6 7h1v1h-1zM9 7h1v1h-1zM13 7h1v1h-1zM2 8h1v1h-1zM6 8h1v1h-1zM9 8h1v1h-1zM13 8h1v1h-1zM2 9h1v1h-1zM6 9h1v1h-1zM9 9h1v1h-1zM13 9h1v1h-1zM2 10h1v1h-1zM6 10h1v1h-1zM9 10h1v1h-1zM13 10h1v1h-1zM2 11h1v1h-1zM6 11h1v1h-1zM9 11h1v1h-1zM13 11h1v1h-1zM2 12h1v1h-1zM6 12h1v1h-1zM9 12h1v1h-1zM13 12h1v1h-1zM2 13h5v1h-5zM9 13h5v1h-5z', '', 'M5 4h1v1h-1zM12 4h1v1h-1zM5 5h1v1h-1zM12 5h1v1h-1zM5 6h1v1h-1zM12 6h1v1h-1zM5 7h1v1h-1zM12 7h1v1h-1zM5 8h1v1h-1zM12 8h1v1h-1zM5 9h1v1h-1zM12 9h1v1h-1zM5 10h1v1h-1zM12 10h1v1h-1zM5 11h1v1h-1zM12 11h1v1h-1zM5 12h1v1h-1zM12 12h1v1h-1z', 'M3 3h3v1h-3zM10 3h3v1h-3zM3 4h2v1h-2zM10 4h2v1h-2zM3 5h2v1h-2zM10 5h2v1h-2zM3 6h2v1h-2zM10 6h2v1h-2zM3 7h2v1h-2zM10 7h2v1h-2zM3 8h2v1h-2zM10 8h2v1h-2zM3 9h2v1h-2zM10 9h2v1h-2zM3 10h2v1h-2zM10 10h2v1h-2zM3 11h2v1h-2zM10 11h2v1h-2zM3 12h2v1h-2zM10 12h2v1h-2z'],
    propose: ['M3 8h1v1h-1zM12 8h1v1h-1zM4 9h1v1h-1zM11 9h1v1h-1zM5 10h1v1h-1zM10 10h1v1h-1zM5 11h6v1h-6zM6 13h4v1h-4z', '', 'M7 0h2v1h-2zM2 1h1v1h-1zM7 1h2v1h-2zM13 1h1v1h-1zM3 2h1v1h-1zM12 2h1v1h-1zM6 3h1v1h-1zM9 3h1v1h-1zM4 4h1v1h-1zM11 4h1v1h-1zM3 5h1v1h-1zM7 5h4v1h-4zM12 5h1v1h-1zM0 6h2v1h-2zM3 6h1v1h-1zM6 6h2v1h-2zM10 6h1v1h-1zM12 6h1v1h-1zM14 6h2v1h-2zM3 7h1v1h-1zM5 7h2v1h-2zM11 7h2v1h-2zM4 8h3v1h-3zM9 8h3v1h-3zM2 9h1v1h-1zM5 9h6v1h-6zM13 9h1v1h-1zM1 10h1v1h-1zM6 10h4v1h-4zM14 10h1v1h-1zM5 12h1v1h-1zM10 12h1v1h-1zM6 14h1v1h-1zM9 14h1v1h-1z', 'M7 3h2v1h-2zM5 4h6v1h-6zM4 5h3v1h-3zM11 5h1v1h-1zM4 6h2v1h-2zM8 6h2v1h-2zM11 6h1v1h-1zM4 7h1v1h-1zM7 7h4v1h-4zM7 8h2v1h-2zM6 12h4v1h-4zM7 14h2v1h-2z'],
    leash: ['M5 1h6v1h-6zM4 2h1v1h-1zM11 2h1v1h-1zM4 3h1v1h-1zM6 3h4v1h-4zM11 3h1v1h-1zM1 4h5v1h-5zM10 4h5v1h-5zM0 5h1v1h-1zM15 5h1v1h-1zM0 6h1v1h-1zM14 6h2v1h-2zM0 7h1v1h-1zM14 7h2v1h-2zM0 8h2v1h-2zM4 8h2v1h-2zM10 8h2v1h-2zM14 8h2v1h-2zM1 9h2v1h-2zM5 9h5v1h-5zM13 9h2v1h-2zM1 10h1v1h-1zM5 10h1v1h-1zM10 10h1v1h-1zM14 10h1v1h-1zM1 11h1v1h-1zM13 11h2v1h-2zM1 12h1v1h-1zM13 12h2v1h-2zM1 13h1v1h-1zM13 13h2v1h-2zM1 14h14v1h-14z', '', 'M2 6h12v1h-12zM2 7h12v1h-12zM2 8h2v1h-2zM6 8h4v1h-4zM12 8h2v1h-2zM4 9h1v1h-1zM10 9h1v1h-1zM12 9h1v1h-1zM4 10h1v1h-1zM6 10h4v1h-4zM12 10h2v1h-2zM3 11h10v1h-10zM3 12h10v1h-10zM3 13h10v1h-10z', 'M5 2h6v1h-6zM5 3h1v1h-1zM10 3h1v1h-1zM1 5h14v1h-14zM1 6h1v1h-1zM1 7h1v1h-1zM3 9h1v1h-1zM11 9h1v1h-1zM2 10h2v1h-2zM11 10h1v1h-1zM2 11h1v1h-1zM2 12h1v1h-1zM2 13h1v1h-1z'],
    free: ['M12 0h4v1h-4zM9 1h3v1h-3zM15 1h1v1h-1zM8 2h1v1h-1zM15 2h1v1h-1zM7 3h1v1h-1zM15 3h1v1h-1zM6 4h1v1h-1zM11 4h2v1h-2zM15 4h1v1h-1zM5 5h1v1h-1zM11 5h2v1h-2zM15 5h1v1h-1zM2 6h3v1h-3zM14 6h2v1h-2zM1 7h1v1h-1zM13 7h2v1h-2zM0 8h1v1h-1zM4 8h1v1h-1zM12 8h2v1h-2zM0 9h5v1h-5zM11 9h2v1h-2zM4 10h2v1h-2zM11 10h2v1h-2zM5 11h2v1h-2zM9 11h2v1h-2zM12 11h1v1h-1zM6 12h2v1h-2zM10 12h1v1h-1zM12 12h1v1h-1zM10 13h2v1h-2zM10 14h1v1h-1z', '', 'M11 3h3v1h-3zM10 4h1v1h-1zM13 4h1v1h-1zM9 5h2v1h-2zM13 5h1v1h-1zM8 6h3v1h-3zM13 6h1v1h-1zM4 7h1v1h-1zM8 7h5v1h-5zM1 8h3v1h-3zM7 8h5v1h-5zM5 9h1v1h-1zM7 9h3v1h-3zM6 10h3v1h-3zM10 10h1v1h-1zM2 11h1v1h-1zM7 11h2v1h-2zM11 11h1v1h-1zM1 12h1v1h-1zM3 12h1v1h-1zM11 12h1v1h-1zM0 13h1v1h-1zM2 13h1v1h-1zM4 13h1v1h-1zM0 14h2v1h-2zM3 14h1v1h-1zM0 15h1v1h-1z', 'M12 1h3v1h-3zM9 2h6v1h-6zM8 3h3v1h-3zM14 3h1v1h-1zM7 4h3v1h-3zM14 4h1v1h-1zM6 5h3v1h-3zM14 5h1v1h-1zM5 6h3v1h-3zM11 6h2v1h-2zM2 7h2v1h-2zM5 7h3v1h-3zM5 8h2v1h-2zM6 9h1v1h-1zM10 9h1v1h-1zM9 10h1v1h-1zM2 12h1v1h-1zM1 13h1v1h-1z']
  };
  function settingIcon(name) {
    const paths = settingSprites[name];
    if (!paths) return icon(name);
    return '<svg class="set-pixel" viewBox="0 0 16 16" aria-hidden="true" shape-rendering="crispEdges">' +
      paths.map((d, i) => d ? '<path class="px-' + i + '" d="' + d + '"/>' : '').join('') + '</svg>';
  }
  function settingFold(id, glyph, label, search, value) {
    return '<details class="set-option" id="' + id + '"><summary>' +
      '<span class="ez-ico" aria-hidden="true">' + icon(glyph) + '</span>' +
      '<span class="ms-h" data-search="' + search + '">' + label + '</span>' +
      '<span class="set-summary" id="' + value + '">…</span><span class="ez-chev" aria-hidden="true"></span></summary>';
  }
  function autonomySummary(line, limits, a, sync, description) {
    const reach = { observe: 'Draft only', sandbox: 'Local only', reach: 'Send & publish' }[a.reach];
    const state = !sync.loaded ? 'Unavailable' : reach + ' · ' + a.leashPerDay + '/day';
    if (limits) limits.textContent = sync.saving ? 'Saving…' : sync.pending ? 'Checking…' : state;
    if (!line) return;
    const effect = { wait: 'Only works when you ask.', propose: 'Suggests jobs and waits for approval.',
      leash: 'Takes on small jobs while you’re away.', free: 'Chooses work toward your goals while you’re away.' }[a.initiative];
    line.dataset.tip = sync.loaded ? description : '';
    line.textContent = sync.pending ? 'Confirming autonomy settings…' :
      sync.error ? sync.error + (sync.loaded ? ' Current setting: ' + description : ' StarNet asks again by itself.') :
      sync.loaded ? effect : 'Autonomy settings have not been confirmed.';
  }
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
  // The status probe may replace a key form mid-typing. Match the same provider
  // and input type only. Drafts never enter markup, logs or persistent state.
  function providerInputs(group) {
    // Account indices change when a sign-in arrives. A draft may only return
    // to the same provider and field, never to another account at that index.
    const drafts = Array.from(group.querySelectorAll('.key-edit:not([hidden]) input[id]')).map(input => ({
      input, owner: input.closest('[data-key-owner]')?.dataset.keyOwner,
      kind: /^(key|base|pool)-in-\d+$/.exec(input.id)?.[1]
    }));
    const focus = document.activeElement;
    const way = focus?.closest('.prov-way')?.dataset.group;
    return () => {
      for (const { input, owner, kind } of drafts) {
        const next = owner && kind
          ? group.querySelector('[data-key-owner="' + CSS.escape(owner) + '"] input[id^="' + kind + '-in-"]')
          : group.querySelector('.prov-key-edit #' + CSS.escape(input.id));
        if (!next || next.type !== input.type || !next.closest('.key-edit')) continue;
        next.closest('.key-edit').hidden = false;
        next.value = input.value;
        if (input === focus) {
          next.focus({ preventScroll: true });
          if (input.selectionStart != null) next.setSelectionRange(input.selectionStart, input.selectionEnd);
        }
      }
      if (way && focus.tagName === 'SUMMARY') {
        group.querySelector('.prov-way[data-group="' + way + '"] > summary')?.focus({ preventScroll: true });
      }
    };
  }
  function groupProviderAccounts(el, provName) {
    const list = el.querySelector('.prov-list');
    const keys = el.querySelector('.key-list');
    if (!list || !keys) return;
    // These controls belong to the provider groups. If a group is absent, keep
    // its controls at the original location so account recovery is still possible.
    const intoGroup = (name, selector) => {
      const box = list.querySelector('.prov-way[data-group="' + name + '"] .prov-fold-body');
      const row = el.querySelector(selector);
      if (box && row) box.appendChild(row);
    };
    intoGroup('credits', '#credits-store');
    intoGroup('key', '.model-service-keys');
    const cards = new Map(Array.from(list.querySelectorAll('.prov-card[data-provider]'), card => [card.dataset.provider, card]));
    for (const account of keys.querySelectorAll('[data-key-owner]')) {
      const id = account.dataset.keyOwner, card = cards.get(id);
      if (!card) continue;
      const drawer = card.querySelector('.provider-management');
      if (drawer) { drawer.appendChild(account); continue; }
      // nothing in it to press (Claude Code keeps its own sign-in): the card already says all of it, so no key opens it
      if (!account.querySelector('button, input')) { account.remove(); continue; }
      const box = document.createElement('div');
      box.className = 'key-list provider-management';
      box.id = 'provider-management-' + id;
      box.appendChild(account);
      const manage = document.createElement('button');
      manage.className = 'bb sm prov-addkey prov-manage'; manage.textContent = 'MANAGE';
      manage.type = 'button';
      manage.setAttribute('aria-label', 'Manage ' + provName(id));
      manage.setAttribute('aria-controls', box.id);
      const show = on => {
        box.hidden = !on;
        manage.setAttribute('aria-expanded', String(on));
      };
      // an account row in the card already carries a lapsed sign-in and its code: the drawer opens by itself only without one
      show(managedProviders.has(id) || (!card.querySelector('.prov-acct') && !!account.querySelector('.expired, .codex-inline:not([hidden])')));
      manage.addEventListener('click', ev => {
        ev.stopPropagation();
        if (box.hidden) managedProviders.add(id); else managedProviders.delete(id);
        show(box.hidden);
      });
      (card.querySelector('.prov-keys') || card).appendChild(manage);
      card.appendChild(box);
    }
    if (!keys.children.length) keys.hidden = true;
    const heading = keys.previousElementSibling;
    if (heading && heading.matches('.ms-h')) heading.remove();
    // Search indexes individual cards, so include the visible group label as an alias.
    for (const fold of list.querySelectorAll('.prov-way')) {
      const label = fold.querySelector('.prov-fold-names').textContent;
      fold.querySelectorAll('.prov-card, .key-row').forEach(row => { row.dataset.search = label; });
    }
  }

  return { settingIcon, settingFold, autonomySummary, providerInputs, cards, card, list, reveal, choices, wireChoices, groupProviderAccounts, LINES, _nameOf: nameOf };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = EasyPanel;
