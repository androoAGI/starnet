/* STARNET — easy-work.js : MY WORK and AUTOMATE made plain (2026-12-07, the easy-StarNet pass; kit: easypanel.js).

   Andrew 12-07: "My work still feels a bit crowded", "Automate ... confusing as absolute hell. Noone can understand the away
   work menu or what its for", "ALL THESE PANELS SHOULD BE INTERCONNECTED AND MAKE SENSE TO BE THERE", and DELIVERABLES
   "should organize all different workflows an be an area where the user can see all their output from automations etc".

   Two small things every one of those panels shares live here, so the words and the look are in one place:

     DOORS   doors(ids) / wireDoors(root): a short list of cards at the foot of a panel, each one a way to the panel this
             one hands off to (a schedule's finished work is in DELIVERABLES; a workflow can run on a schedule). A door is
             a place in places.js opened through Places.open — the same navigation every other door uses, never a new
             window and never a second way to do a thing.
     FROM    sourceOf(row) / fromRows(rows, key) / railFrom(rows, on): where a finished piece of work CAME from, read off
             the library row the sidecar already sends (source 'workflow' with its line, a Workshop build, or a run).
             DELIVERABLES draws it as a second group in its rail and narrows the list to one source.

   Pure functions over what the page already holds. Nothing here asks the sidecar anything or claims a state. */
'use strict';
const EasyWork = (() => {
  const esc = s => (typeof U !== 'undefined' ? U : require('../js/util.js')).esc(s);
  const icon = n => (typeof RailIcons !== 'undefined' && RailIcons.svg && n) ? (RailIcons.svg(n) || '') : '';

  // ---- DOORS: place id (places.js) -> [icon in railicons.js, the door's name, the one plain line]
  const DOORS = {
    'deliverables:schedules': ['download', 'FILES & REVIEWS', 'See what your schedules made'],
    'deliverables:loops': ['download', 'FILES & REVIEWS', 'See what your goals made'],
    'deliverables:away': ['download', 'FILES & REVIEWS', 'See what your agent built'],
    'deliverables:workflows': ['download', 'FILES & REVIEWS', 'See what your workflows made'],
    'workflows:schedules': ['flow', 'WORKFLOWS', 'Schedule a whole line of agents'],
    'schedules:workflows': ['clock', 'SCHEDULES', 'Run a workflow at a set time'],
    'recipes:tasks': ['book', 'TASK LIBRARY', 'Start from a ready-made job'],
    'settings-autonomy:away': ['sliders', 'AUTONOMY', 'Let agents pick their own jobs']
  };
  /* The cards for a panel: ids are 'place:panel' keys of DOORS (the place before the colon is the one that opens). `ids`
     may carry an element id for a door another module already wires ('settings-autonomy:away#auto-initiative'). */
  function doors(ids) {
    const rows = (ids || []).map(raw => {
      const hash = String(raw).indexOf('#'), key = hash < 0 ? String(raw) : String(raw).slice(0, hash), id = hash < 0 ? '' : String(raw).slice(hash + 1);
      const d = DOORS[key]; if (!d) return '';
      return '<button type="button" class="ew-door"' + (id ? ' id="' + esc(id) + '"' : '') + ' data-ew-go="' + esc(key.split(':')[0]) + '">'
        + '<span class="ez-ico" aria-hidden="true">' + icon(d[0]) + '</span>'
        + '<span class="ez-txt"><span class="ez-name">' + esc(d[1]) + '</span><span class="ez-line">' + esc(d[2]) + '</span></span>'
        + '<span class="ez-chev" aria-hidden="true"></span></button>';
    }).join('');
    return rows ? '<nav class="ew-doors" aria-label="Where this leads">' + rows + '</nav>' : '';
  }
  // open a door's place through the one navigation (Places.open); a door that carries its own id is wired by its owner
  function go(place) {
    if (typeof Places === 'undefined' || typeof StationUI === 'undefined') return false;
    if (place === 'settings-autonomy') { StationUI.openTerm('settings', 'autonomy'); return true; }
    const p = Places.get(place); if (!p) return false;
    try {
      Places.open(p, { ui: StationUI, app: typeof App !== 'undefined' ? App : null, build: typeof Build !== 'undefined' ? Build : null, market: typeof Marketplace !== 'undefined' ? Marketplace : null });
    } catch (_) { return false; }
    return true;
  }
  function wireDoors(root) {
    if (!root || !root.querySelectorAll) return;
    root.querySelectorAll('[data-ew-go]').forEach(b => {
      if (b.dataset.ewWired === '1' || b.id) return;   // an id'd door belongs to the module that owns that id
      b.dataset.ewWired = '1';
      b.addEventListener('click', () => { if (typeof StationUI !== 'undefined' && StationUI.h && StationUI.h.sfx) StationUI.h.sfx('click'); go(b.dataset.ewGo); });
    });
  }
  // put a panel's doors at its foot once (a section the console keeps mounted is never given a second set)
  function footDoors(host, ids) {
    if (!host || host.querySelector(':scope > .ew-doors')) return;
    host.insertAdjacentHTML('beforeend', doors(ids));
    wireDoors(host);
  }

  // ---- FROM: where a library row came from. Read off the row; a line's name is the floor's own (WORKFLOWS' list).
  function lineName(key) {
    if (typeof WorkflowsWindow === 'undefined' || !WorkflowsWindow.startLines) return 'A WORKFLOW';
    let lines = []; try { lines = WorkflowsWindow.startLines() || []; } catch (_) { lines = []; }
    const l = lines.find(x => x && x.key === key);
    if (l && l.name) return String(l.name);
    // Not among the lines the floor lists. Only a floor that listed some can show this one is gone from it; a floor that
    // listed none may simply not be read yet, so those rows are named for what they are and nothing more.
    return lines.length ? 'A WORKFLOW NO LONGER ON THE FLOOR' : 'A WORKFLOW';
  }
  function sourceOf(r) {
    const s = String((r && r.source) || '');
    if (s === 'workflow') {
      const key = String((r && r.line) || '');
      return { key: 'line:' + key, label: lineName(key), kind: 'WORKFLOW' };   // each line is its own group, whatever it is called
    }
    if (s === 'run') return { key: 'run', label: 'CHATS AND JOBS', kind: '' };
    return { key: 'away', label: 'AWAY WORK', kind: '' };   // a Workshop build: the queue AUTOMATE › AWAY WORK works through
  }
  const fromRows = (rows, key) => (Array.isArray(rows) ? rows : []).filter(r => sourceOf(r).key === key);
  /* The rail's second group. Counts are of the rows this view was sent (after the search and the status / kind / project
     filters, before this one), so picking a source never hides the others. Nothing is drawn for an empty library. */
  function railFrom(rows, on) {
    const by = new Map();
    for (const r of (Array.isArray(rows) ? rows : [])) {
      const s = sourceOf(r), hit = by.get(s.key);
      if (hit) hit.count++; else by.set(s.key, { key: s.key, label: s.label, kind: s.kind, count: 1 });
    }
    if (!by.size) return '';
    const order = k => k === 'run' ? 0 : k === 'away' ? 1 : 2;
    const list = Array.from(by.values()).sort((a, b) => (order(a.key) - order(b.key)) || a.label.localeCompare(b.label));
    return '<span class="dlv-from-h">MADE BY</span>' + list.map(s =>
      '<button class="dlv-proj dlv-from' + (on === s.key ? ' on' : '') + '" data-from="' + esc(s.key) + '" data-from-label="' + esc(s.label) + '">'
      + '<span class="dlv-proj-n">' + esc(s.label) + '</span><span class="dlv-proj-c">' + s.count + '</span>'
      + (s.kind ? '<span class="dlv-from-k">' + esc(s.kind) + '</span>' : '') + '</button>').join('');
  }

  return { doors, wireDoors, footDoors, go, sourceOf, fromRows, railFrom, DOORS };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = EasyWork;
