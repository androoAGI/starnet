/* STARNET shared model picker — a per-TARGET model/effort chooser for the recruitment bay (a NEW agent's
   model) and the agent dossier (an EXISTING agent's model). Unlike the COMMS ModelDock (a global singleton
   bound to the FOCUSED agent's live transport), this writes nothing on its own: it renders a grouped native
   <select>, fills it from ModelDock.catalog() (same fallbacks/gating), and hands the picked {model,provider,
   effort} back via read()/onChange so the caller persists it against whichever agent it means. The <option>
   value carries BOTH provider and id, so a chosen model can never desync from its provider. */
'use strict';

const ModelPicker = (() => {
  const SEP = '|';   // provider/id delimiter in the option value — never appears in a provider id or model id
  // Delegates to the one complete implementation (U.esc escapes & < > " ' — quotes included, so the many
  // id="…" / aria-label="…" attribute contexts this picker builds are injection-safe).
  const esc = s => (typeof U !== 'undefined' ? U : require('../js/util.js')).esc(s);
  function md() { return (typeof ModelDock !== 'undefined' && ModelDock && ModelDock.catalog) ? ModelDock : null; }
  function norm(p) { const M = md(); return M ? M.labels.normProvider(p) : String(p || '').trim().toLowerCase(); }

  // The control shell: a model <select> (+ optional effort <select>). Options are filled later by populate().
  // opts: { id, inheritLabel, ariaLabel, effort:boolean }
  function shellHTML(opts) {
    opts = opts || {};
    const id = opts.id || 'mp';
    const inherit = opts.inheritLabel || 'Follow station default';
    let h = '<span class="mp-wrap" data-mp="' + esc(id) + '">';
    h += '<select class="mp-model" id="' + esc(id) + '-model" aria-label="' + esc(opts.ariaLabel || 'Model') + '">';
    h += '<option value="">' + esc(inherit) + '</option>';
    h += '<option value="__loading" disabled>loading catalog…</option>';
    h += '</select>';
    if (opts.effort) {
      h += '<select class="mp-effort" id="' + esc(id) + '-effort" aria-label="Reasoning effort" title="Reasoning effort — how hard this model thinks">';
      h += '<option value="">effort: auto</option>';
      h += '</select>';
    }
    h += '</span>';
    return h;
  }

  function modelSel(root) { return root && root.querySelector && root.querySelector('.mp-model'); }
  function effortSel(root) { return root && root.querySelector && root.querySelector('.mp-effort'); }

  function groupLabelFor(item) {
    const M = md(); if (!M) return 'MODELS';
    const p = norm(item.provider);
    if (p === 'openrouter') return 'OPENROUTER · ' + M.labels.orGroup(item);
    if (p === 'starnet' && M.starnetDry && M.starnetDry()) return M.labels.provider(p) + ' · NO CREDITS';   // same reported-balance truth as the dock
    return M.labels.provider(p);
  }
  function optValue(item) { return norm(item.provider) + SEP + String(item.id || ''); }

  // Fill the effort <select> with the efforts a given model supports, preselecting `selected`. fit: a level this model lacks becomes
  // the nearest it has (the dock's rule), as it will when the model is saved.
  function fillEfforts(sel, item, selected, fit) {
    const M = md(); if (!sel) return;
    sel.innerHTML = '<option value="">effort: auto</option>';
    if (!M) return;
    const opts = M.efforts.optionsFor(item || {}) || [];
    for (const e of opts) { const o = document.createElement('option'); o.value = e; o.textContent = 'effort: ' + M.efforts.label(e); sel.appendChild(o); }
    let want = M.normalizeEffort(selected == null ? '' : selected);
    if (fit && selected && opts.some(e => e !== 'none')) want = M.efforts.clamp(want, item);
    sel.value = (selected && opts.indexOf(want) >= 0) ? want : '';
  }

  // Rebuild a model <select> from catalog items: the inherit option first, then one optgroup per provider. Shared with
  // SETTINGS › New agent defaults (12-08), whose selects keep their own look, so it takes the <select> itself.
  function fillOptions(sel, list, inheritLabel) {
    const M = md();
    sel.innerHTML = '';
    sel.appendChild(new Option(inheritLabel || 'Follow station default', ''));
    let group = '', og = null;
    for (const item of (list || [])) {
      const gl = groupLabelFor(item);
      if (gl !== group) { group = gl; og = document.createElement('optgroup'); og.label = gl; sel.appendChild(og); }
      const opt = document.createElement('option');
      opt.value = optValue(item);
      // E4: an item flagged `fallback` came from the hardcoded seed list (live catalog fetch failed for
      // its provider) — label it so this picker doesn't assert an unverified model as a live one, the
      // same honesty the model dock and the connect screen's "(catalog offline)" carry.
      opt.textContent = (M ? M.labels.model(item) : item.id) + (item.fallback ? '  (catalog offline)' : '');
      opt.title = item.id + '  ·  ' + norm(item.provider) + (item.fallback ? '  ·  fallback (catalog offline, unverified)' : '');
      (og || sel).appendChild(opt);
    }
  }
  // an option value back to { model, provider } ('' model = the inherit option or a placeholder row)
  function parseValue(val) {
    if (!val || val === '__loading' || val === '__none' || val === '__link') return { model: '', provider: '' };
    const i = String(val).indexOf(SEP);
    return i >= 0 ? { model: val.slice(i + 1), provider: val.slice(0, i) } : { model: String(val), provider: '' };
  }

  // Async: fill the model options from the live catalog and preselect `current` (if any).
  // opts: { current:{model,provider,effort,choice}, inheritLabel, force }. effort: the level that runs; choice: the one the agent chose,
  // which the next model picked here gets back (an agent that never chose gets the usual one, as in the dock)
  async function populate(root, opts) {
    opts = opts || {};
    const M = md(); const sel = modelSel(root); if (!sel) return [];
    const current = opts.current || {}, es = effortSel(root);
    // its level is known before the list is: a save made while the list still loads keeps it too
    const own = item => (current.effort && M ? M.efforts.chosen(M.normalizeEffort(current.effort), current.choice, item) || 'medium' : current.choice) || '';
    root._mpWant = null; root._mpKeeps = 'choice' in current; root._mpEffort = own({ id: current.model, provider: current.provider });
    let list = [];
    try { list = M ? await M.catalog({ force: !!opts.force, ensure: current.model ? { id: current.model, provider: current.provider } : null }) : []; }
    catch (_) { list = []; }
    root._mpList = list;   // stash the full items so onChange can recompute effort options accurately

    const inheritLabel = opts.inheritLabel || (sel.querySelector('option[value=""]') ? sel.querySelector('option[value=""]').textContent : 'Follow station default');
    fillOptions(sel, list, inheritLabel);
    if (!list.length) { const o2 = document.createElement('option'); o2.value = '__none'; o2.disabled = true; o2.textContent = 'no models found — add a provider key in Settings'; sel.appendChild(o2); }
    // STRANDED-STATE DOOR: an empty catalog means no key is connected — a <select> option can't be clicked, so we
    // render a sibling BUTTON inside the shell that opens the key-entry surface (Settings ▸ PROVIDERS). Purely
    // additive to the DOM (a `.mp-none` node next to the <select>), so read()/onChange/shellHTML are untouched and
    // every consumer (recruitment bay, dossier) gets the door for free without any wiring change. Toggled each
    // populate so it appears exactly when the list is empty and vanishes the moment a key lands + a re-populate runs.
    try { syncNoneDoor(root, !list.length); } catch (_) {}

    // preselect the agent's current model (ensure guaranteed it's present in the list)
    const curKey = current.model ? (norm(current.provider) + SEP + current.model) : '';
    if (curKey) { sel.value = curKey; if (sel.value !== curKey) sel.value = ''; }

    if (root._mpWant) choose(root, root._mpWant);   // typed or picked while the list was loading: the newer choice
    else if (es) { const item = list.find(m => optValue(m) === sel.value) || (current.model ? { id: current.model, provider: current.provider } : {}); root._mpEffort = own(item); fillEfforts(es, item, current.effort); }
    // the credits door is decided after the list is filled: a newer populate of the same picker wins the race
    const gen = root._mpGen = (root._mpGen || 0) + 1;
    try { await syncCreditsDoor(root, sel, gen); } catch (_) {}
    return list;
  }

  /* NOT LINKED YET, SAID WHERE THE USER LOOKS (customer, 11-06: bought $25 of StarNet Credits, then "StarNet does not
     appear as a model or provider option when configuring an agent"). It did not: the catalog has a STARNET group only
     once this station is linked to the StarNet account (computeCatalog drops a provider that is not configured), and
     buying credits on the website does not link a station; linking is a one-time step on the StarNet card in
     Settings › AI & MODELS. So while this station could link and has not, the list leads with a STARNET CREDITS row
     that says so, and a button beside the list lands on that card (StationUI.focusProvider), whose ↗ LINK STATION
     starts the pairing. "Could link" is the sidecar's own /api/credits/linkable answer, the one that decides whether
     Settings draws the StarNet card at all, so the button never points at a card that is not there. A linked station,
     a build with no StarNet cloud, or a failed check shows nothing new. */
  function starnetConfigured() {
    try { return typeof Harness !== 'undefined' && !!(Harness.configured && Harness.configured('starnet')); } catch (_) { return false; }
  }
  async function starnetLinkable() {
    if (typeof Harness === 'undefined' || !Harness.api || typeof Harness.api.get !== 'function') return false;
    try { const j = await Harness.api.get('/api/credits/linkable'); return !!(j && j.available === true); } catch (_) { return false; }
  }
  async function syncCreditsDoor(root, sel, gen) {
    const show = !starnetConfigured() && await starnetLinkable();
    if (root._mpGen !== gen) return;   // a newer populate rebuilt this picker while the check was out
    if (show && sel && !sel.querySelector('.mp-credits-hint')) {
      const og = document.createElement('optgroup');
      og.className = 'mp-credits-hint';
      og.label = 'STARNET CREDITS';
      const o = document.createElement('option');
      o.value = '__link'; o.disabled = true;
      o.textContent = 'not linked to this station yet: press LINK STARNET CREDITS';
      og.appendChild(o);
      const first = sel.firstChild;   // the inherit option stays first
      sel.insertBefore(og, first ? first.nextSibling : null);
    }
    const host = doorHost(root);
    if (!host) return;
    let door = host.querySelector('.mp-credits');
    if (!show) { if (door) door.hidden = true; return; }
    if (!door) {
      door = document.createElement('button');
      door.type = 'button';
      door.className = 'mp-credits bb sm';
      door.textContent = '◆ LINK STARNET CREDITS';
      door.title = 'StarNet models appear here once this station is linked to your StarNet account. Buying credits does not link it: open the StarNet card in Settings › AI & MODELS and press LINK STATION (one time).';
      door.addEventListener('click', (ev) => { try { ev.preventDefault(); ev.stopPropagation(); } catch (_) {} openCreditsLink(); });
      host.appendChild(door);
    }
    door.hidden = false;
  }
  // Land on the StarNet card in Settings › AI & MODELS (its ↗ LINK STATION starts the pairing); bare Settings otherwise.
  function openCreditsLink() {
    if (typeof StationUI === 'undefined') return;
    try { if (StationUI.focusProvider) { StationUI.focusProvider('starnet'); return; } } catch (_) {}
    try { if (StationUI.openTerm) StationUI.openTerm('settings', 'providers'); } catch (_) {}
  }
  function doorHost(root) {
    const wrap = (root && root.querySelector && root.matches && root.matches('.mp-wrap')) ? root
               : (root && root.querySelector) ? root.querySelector('.mp-wrap') : null;
    const host = wrap || root;
    return host && host.querySelector ? host : null;
  }

  // Open Settings on the PROVIDERS (key entry) section — the same door friendlyerror routes no-key/auth errors to.
  // Prefers Lane C's openTerm(key, section) when it ships (arity ≥ 2); falls back to the bare settings window today.
  function openKeyEntry() {
    if (typeof StationUI === 'undefined' || !StationUI.openTerm) return;
    try { if (StationUI.openTerm.length >= 2) { StationUI.openTerm('settings', 'providers'); return; } } catch (_) {}
    try { StationUI.openTerm('settings'); } catch (_) {}
  }

  // Show/hide the stranded-state door — a `.mp-none` row (button) rendered as a sibling of the <select> inside the
  // `.mp-wrap` shell. Idempotent: created once, then toggled hidden. Never throws (fail-open: no shell → no door).
  function syncNoneDoor(root, show) {
    const wrap = (root && root.querySelector && root.matches && root.matches('.mp-wrap')) ? root
               : (root && root.querySelector) ? root.querySelector('.mp-wrap') : null;
    const host = wrap || root;
    if (!host || !host.querySelector) return;
    let door = host.querySelector('.mp-none');
    if (!show) { if (door) door.hidden = true; return; }
    if (!door) {
      door = document.createElement('button');
      door.type = 'button';
      door.className = 'mp-none bb sm';
      door.textContent = 'add a provider key';
      door.title = 'No models are available yet — connect a provider key to fill this list';
      door.addEventListener('click', (ev) => { try { ev.preventDefault(); ev.stopPropagation(); } catch (_) {} openKeyEntry(); });
      host.appendChild(door);
    }
    door.hidden = false;
  }

  // Read the current selection. model==='' means "inherit / follow default" (a deliberate clear).
  function read(root) {
    const sel = modelSel(root);
    const val = sel ? sel.value : '';
    let model = '', provider = '';
    if (val && val !== '__loading' && val !== '__none' && val !== '__link') { const i = val.indexOf(SEP); if (i >= 0) { provider = val.slice(0, i); model = val.slice(i + 1); } else { model = val; } }
    const es = effortSel(root);
    const out = { model: model, provider: provider, effort: (es ? es.value : '') };
    if (root && root._mpKeeps) out.keepsChoice = true;   // an agent's form in which no level was picked by hand: its own choice comes along with the model
    return out;
  }

  // Pick `item` ({ id, provider }; no id = the inherit row) as if it had been picked in the list, with a row of its own when the list
  // has none: a model typed by hand. The list, the level and read() then name one model, also when the list arrives after the typing.
  function choose(root, item) {
    const sel = modelSel(root), es = effortSel(root); if (!sel) return;
    root._mpWant = item;
    if (root._mpRow) { root._mpRow.remove(); root._mpRow = null; }
    const val = item.id ? optValue(item) : '';
    sel.value = val;
    if (sel.value !== val) {
      const row = root._mpRow = document.createElement('option');
      row.value = val; row.textContent = item.id + '  ·  ' + (norm(item.provider) || item.provider) + '  ·  (typed)';
      sel.appendChild(row); sel.value = val;
    }
    if (es) refit(root, sel, es);
  }
  function refit(root, sel, es) { const item = (root._mpList || []).find(m => optValue(m) === sel.value) || itemFromValue(sel.value); fillEfforts(es, item, root._mpEffort || es.value, true); }   // a model without levels empties the select, never the level wanted for the next one

  // Wire change events. When the model changes, the effort options re-fit the new model; cb gets the fresh read() (and 'level' when only that changed).
  function onChange(root, cb) {
    const sel = modelSel(root); const es = effortSel(root);
    if (sel) sel.addEventListener('change', () => {
      root._mpWant = itemFromValue(sel.value);
      if (es) refit(root, sel, es);
      if (cb) cb(read(root));
    });
    if (es) es.addEventListener('change', () => { root._mpEffort = es.value; root._mpKeeps = false; if (cb) cb(read(root), 'level'); });
  }
  function itemFromValue(val) { if (!val || val === '__loading' || val === '__none' || val === '__link') return {}; const i = val.indexOf(SEP); return (i >= 0) ? { id: val.slice(i + 1), provider: val.slice(0, i) } : { id: val }; }

  return { shellHTML, populate, read, choose, onChange, fillEfforts, fillOptions, optionValue: optValue, parseValue };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = ModelPicker;
