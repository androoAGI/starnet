/* STARNET — consolesearch.js : what the search box of a console window (AGENTS, SETTINGS, ABILITIES) finds on ONE page (12-24).

   A person searches for a word they have read or expect to read: the name of a card, a heading, the second line of a shut
   card, a saved memory. The box used to look only at a fixed list of row classes, so in the agent window "purpose",
   "personality", "instructions" and "delete" found nothing while they stood on the screen. Now a page is looked at twice:

     rows    the blocks that are shown or hidden whole (ROWS). A row also answers to its data-search words.
     words   any other word a person can read there (find). A name found this way brings its card along.

   mark(pane, word, page) marks .con-hit / .con-miss, opens the folds that hold a hit (once for a word: one the person shuts
   stays shut) and shuts the ones the last word opened; first(host, word) is the hit to scroll to; clear(pane) puts everything back. stationui.js (mountConsole) owns the box, the tabs and the empty line. */
'use strict';
const ConsoleSearch = (() => {
  // `.cc-card` is the platform card of ABILITIES: without it 48 platforms on the screen were found by none of their names
  const ROWS = '.set-row, .prov-card, .key-row, .set-about, .ms-h, .perk, .sk-card, .mc-hint, .mc-row, .ts-row, .cc-card, .perm-postures, ' +
    '.ag-hero, .ag-mission, .ag-setup-row, .ag-effective, .ag-foot-row, .ag-growth-hero, .ag-next-challenge, .gx-tro, .gx-2 > div, ' +
    '.cf, .cf-card, .ag-cmd-sec, .mc-rec';
  // a row inside one of these is part of it: a pulled skill once showed REMOVE while its reason was hidden as a miss
  const WHOLE = '.cc-card, .sk-card, .ts-bar, .skill-picker, .cf, .cf-card, .ag-cmd-sec, .mc-rec, .ag-growth-hero, .gx-2 > div';
  const HEADS = '.gx-trohead, .sec, .gx-sec, .ms-h, .ag-growth-section-title';
  const WRAPS = '.gx, .con-lane, .ag-setup, .ag-achievements, .cf-group, .cf-group-body';   // a trimmed page is trimmed inside these too
  const EDITOR = '.cf-ta';   // the field EDIT opens in a card: its words stand in the field, not on the card. A field that is always there, in a fold of the card (a skill proposal's task checks), is no EDIT
  const inEdit = r => [...r.querySelectorAll(EDITOR)].some(t => { const d = t.closest('details'); return !d || d === r || !r.contains(d); });
  const UNREAD = new Set(['option', 'textarea', 'script', 'style', 'template']);
  const plain = s => String(s || '').replace(/\s+/g, ' ').toLowerCase();

  // the smallest elements under `el` that hold the word, left out what is not on the screen and what `skip` holds
  function find(el, q, skip, out) {
    if (UNREAD.has(el.localName) || skip.has(el) || (el.hidden && !el.classList.contains('ez-body'))) return '';
    const before = out.length;
    let text = '';
    for (const c of el.childNodes) text += c.nodeType === 3 ? c.data : c.nodeType === 1 ? ' ' + find(c, q, skip, out) + ' ' : '';
    if (out.length === before && plain(text).includes(q)) out.push(el);
    return text;
  }
  const headOf = el => el.closest('.gx-trohead') || el.closest(HEADS);
  // what a found name stands for: the card it opens, or everything up to the next heading
  function under(el) {
    const top = el.closest('summary, .ez-head');
    if (top && top.parentElement) return [top.parentElement];
    const out = [];
    for (let n = headOf(el); n && (n = n.nextElementSibling) && !n.matches(HEADS);) out.push(n);
    return out;
  }
  // leave only what was found, and the headings above it
  function trim(box) {
    let shown = false;
    for (const el of [...box.children].reverse()) {
      const hit = el.matches('.con-hit') || !!el.querySelector('.con-hit'), head = el.matches(HEADS);
      if (!hit && !(head && shown)) el.classList.add('con-miss');
      else if (el.matches(WRAPS) && !el.matches('.con-hit')) trim(el);
      shown = head ? false : shown || hit;
    }
  }
  const openFold = (d, q) => { if (d._openedFor === q) return; d._openedFor = q; if (!d.open) { d.open = true; d.dataset.searchOpened = '1'; } };
  // the mark goes after the fold has told its toggle: a window that remembers what a person opens and shuts leaves these out
  const shutFold = d => {
    if (!d.open) { delete d.dataset.searchOpened; return; }
    d.open = false;
    d.addEventListener('toggle', () => { if (!d.open) delete d.dataset.searchOpened; }, { once: true });
  };
  const wipe = pane => pane.querySelectorAll('.con-hit, .con-miss').forEach(r => r.classList.remove('con-hit', 'con-miss'));

  function clear(pane) {
    wipe(pane);
    pane.querySelectorAll('details').forEach(d => { d._openedFor = ''; if (d.dataset.searchOpened) shutFold(d); });   // only the folds the search opened
  }

  // page = { label, words, trim }: `words` are other names people type for this page, used when the word itself is not on it
  function mark(pane, q, page) {
    const body = pane.querySelector('.con-sec-body');
    q = plain(q);
    wipe(pane);
    const rows = [...body.querySelectorAll(ROWS)].filter(r => !(r.parentElement && r.parentElement.closest(WHOLE)));
    // data-search carries words that are deliberately not on the screen (a Google Workspace card and "gdrive")
    const found = rows.filter(r => inEdit(r) || plain(r.textContent + ' ' + ((r.dataset && r.dataset.search) || '')).includes(q));
    const loose = [];
    find(body, q, new Set(rows), loose);
    const all = plain(page.label).includes(q) || (!found.length && !loose.length && q.length > 2 && plain(page.words).includes(q));
    const show = (list, on) => list.forEach(r => { r.classList.toggle('con-hit', on); r.classList.toggle('con-miss', !on); });
    show(rows, all); show(found, true); show(loose, true);
    // SEARCH OPENS WHAT IT FINDS: a hit inside a shut fold would be a dead end the search made
    const folds = [...pane.querySelectorAll('details')], keep = new Set(folds.filter(d => d.querySelector('.con-hit')));
    // a found row whose word stands only in a fold of its own
    if (!all) for (const r of found) {
      const at = []; find(r, q, new Set(), at);
      const inFold = at.map(el => { const d = el.closest('details'); return d && d !== r && r.contains(d) && !el.closest('summary') ? d : null; });
      if (inFold.length && inFold.every(Boolean)) for (let d of inFold) for (; d && r.contains(d); d = d.parentElement.closest('details')) keep.add(d);
    }
    for (const d of folds) if (keep.has(d)) openFold(d, q); else { d._openedFor = ''; if (d.dataset.searchOpened) shutFold(d); }
    if (!all) {
      const named = new Set([...loose, ...found.filter(r => r.matches(HEADS))].flatMap(under));
      show(rows.filter(r => [...named].some(n => n.contains(r))), true);
      if (page.trim) trim(body);
    }
    return all || found.length + loose.length > 0;
  }
  // where the page is scrolled to: a card or heading of that name, then one with the word in its name (STATION BACKUP), before
  // a memory that happens to use the word. The second line of a shut card is not its name.
  function first(host, q) {
    const hits = [...host.querySelectorAll('.con-hit')].filter(el => el.offsetHeight), name = el => el.closest('summary, .ez-head') || headOf(el);
    const words = el => { const h = name(el); return h ? plain((h.querySelector('.ez-name') || h).textContent).split(/[^\p{L}\p{N}]+/u) : []; };
    return hits.find(el => name(el) && plain(name(el).textContent).trim().startsWith(plain(q))) || hits.find(el => words(el).includes(plain(q))) || hits[0] || null;
  }
  // did these records bring anything to read? A clock or a level written again with the same words did not
  const said = list => [...list].map(n => n.textContent).join('');
  const arrived = records => records.some(m => [...m.addedNodes].some(n => n.nodeType === 1) || said(m.addedNodes) !== said(m.removedNodes));
  return { mark, clear, find, first, arrived };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = ConsoleSearch;
