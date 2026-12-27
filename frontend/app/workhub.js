/* Discovery stays with the Commander profile. Draft setup opens in Recipes. */
'use strict';
(() => {
  const esc = StationUI.h.esc;
  const path = '/api/discovery/sources';
  async function post(url, body) {
    const r = await Harness.apiFetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const j = await r.json();
    if (!r.ok || j.ok === false) throw new Error(j.error || j.reason || 'Could not save the change.');
    return j;
  }
  function openDraft(options) {
    StationUI.closeTerm('commander');
    Marketplace.open({ intent: 'first-value', tab: 'recipes', firstValue: options || {}, onLaunch: App.launchRecipe });
    return true;
  }
  // Hand-drawn folder and paper sprites use the station palette at both text scales.
  const folder = '<path d="M1 2h5v1h2v1h6v1h1v8h-1v1H1v-1H0V3h1z"/><path class="wh-lit" d="M1 3h5v1h1v1h7v1H1zM1 7h13v1H1z"/><path class="wh-shade" d="M2 12h11V9h1v4H2z"/>';
  const sample = '<path d="M2 1h8v1h1v1h1v1h1v1h1v10H2z"/><path class="wh-lit" d="M3 2h6v4h4v8H3z"/><path class="wh-shade" d="M5 7h6v1H5zM5 9h6v1H5zM5 11h4v1H5zM10 3h1v1h1v1h-2z"/>';
  const sprite = art => '<svg viewBox="0 0 16 16" aria-hidden="true" shape-rendering="crispEdges">' + art + '</svg>';

  function sourceControls(source, roots, enabled) {
    const available = source && source.available !== false;
    // Never submit a second save for the active folder: saving clears its pending suggestions.
    const choices = roots.filter(root => !source || source.root !== root);
    const choose = choices.length ? '<div class="wh-picker">' +
      '<div class="wh-folders" role="group" aria-label="Approved folders">' +
      choices.map((root, i) => '<label class="wh-choice"><input class="wh-source-radio" type="radio" name="wh-notes-folder" value="' + esc(root) + '"' +
        (i ? '' : ' checked') + '><span>' + esc(root) + '</span></label>').join('') +
      '</div><button class="bb sm" type="button" data-save>USE FOLDER</button></div>' : '';
    if (!source) return '<p>Choose a notes folder for client updates.</p>' + choose;
    return '<div class="wh-current">' + esc(source.root) + '</div>' +
      '<div class="wh-actions">' +
      (available && enabled && source.enabled ? '<button class="bb sm" type="button" data-scan>SCAN NOW</button>' : '') +
      (available || source.enabled ? '<button class="bb sm" type="button" data-toggle>' + (source.enabled ? 'PAUSE' : 'RESUME') + '</button>' : '') +
      (choose ? '<button class="bb sm" type="button" data-change aria-controls="wh-change-folder" aria-expanded="false">CHANGE FOLDER</button>' : '') +
      '<button class="bb sm" type="button" data-remove>REMOVE SOURCE</button></div>' +
      (choose ? '<div class="wh-change" id="wh-change-folder" hidden>' + choose + '</div>' : '');
  }

  function suggestion(f, i) {
    const evidence = (f.evidence || []).map(e => '<p>' + esc(e.path) + ':' + esc(e.line) + ' — ' + esc(e.quote) + '</p>').join('');
    return '<article class="wh-card"><b>' + esc(f.title) + '</b><p>' + esc(f.quote) + '</p>' +
      (evidence ? '<details class="wh-evidence"><summary>Evidence</summary>' + evidence + '</details>' : '') +
      '<div class="wh-actions"><button class="bb sm" type="button" data-finding="' + i + '">REVIEW DRAFT</button>' +
      '<button class="bb sm" type="button" data-dismiss="' + i + '">DISMISS</button></div></article>';
  }

  function mountSources(parent) {
    const panel = document.createElement('div');
    panel.className = 'wh-notes';
    panel.innerHTML = '<details class="wh-source-settings">' +
      '<summary>PROJECT NOTES<span class="wh-state" role="status"></span></summary>' +
      '<div class="wh"><div class="wh-content"></div>' +
      '<div class="wh-doors"><button type="button" class="bb sm" data-projects>' + sprite(folder) + '<span>PROJECT FOLDERS</span></button>' +
      '<button type="button" class="bb sm" data-sample>' + sprite(sample) + '<span>USE A SAMPLE</span></button></div>' +
      '<p class="wh-boundary">Scans stay local. Starting a draft sends task context to your model.</p></div>' +
      '<p class="wh-message" role="status"></p><div class="wh-results"></div></details>';
    parent.appendChild(panel);
    const detail = panel.querySelector('.wh-source-settings'), state = panel.querySelector('.wh-state');
    const host = panel.querySelector('.wh-content'), results = panel.querySelector('.wh-results');
    const message = panel.querySelector('.wh-message');
    let source, findings = [], busy = false;

    async function refresh() {
      if (busy || !detail.isConnected) return;
      busy = true;
      message.textContent = '';
      state.textContent = 'Reading…';
      results.replaceChildren();
      try {
        const j = await Harness.api.get(path);
        if (!j?.ok || !Array.isArray(j.sources)) throw new Error('No sources');
        const d = await Harness.api.get('/api/discovery');
        if (!Array.isArray(d?.staged)) throw new Error('No suggestions');
        if (!detail.isConnected) return;
        source = j.sources.find(s => s.kind === 'client-update');
        findings = d.staged;
        const roots = (j.approvedRoots || []).map(r => typeof r === 'string' ? r : r.root || r.path).filter(Boolean);
        const paused = d.enabled === false;
        state.textContent = !source ? 'No folder' : source.available === false ? 'Unavailable' : paused || !source.enabled ? 'Paused' : 'On';
        const notice = paused ? (d.personalizationEnabled === false ? 'Personalization is paused.' : 'Scanning is off.') : '';
        host.innerHTML = sourceControls(source, roots, !paused) + (notice ? '<p>' + notice + '</p>' : '');
        results.innerHTML = findings.length ? '<h4>SUGGESTIONS</h4>' + findings.map(suggestion).join('') :
          source && source.enabled && source.available !== false && !paused ? '<p>No suggestions yet.</p>' : '';
      } catch (_) {
        if (!detail.isConnected) return;
        state.textContent = 'Unavailable';
        host.innerHTML = '<p>Couldn’t load notes.</p><button type="button" class="bb sm" data-retry>RETRY</button>';
        results.replaceChildren();
      } finally { busy = false; }
    }

    detail.addEventListener('toggle', ev => { if (ev.target === detail && detail.open) refresh(); });
    // mountConsole runs onShow only once. Recheck folder access on return, without
    // interrupting an uncommitted folder change or polling a hidden window.
    const pane = parent.closest('.con-sec');
    if (pane) new MutationObserver(() => {
      if (detail.open && host.firstChild && !pane.classList.contains('con-sec-hidden') && !host.querySelector('.wh-change:not([hidden]), input:checked:not([checked])')) refresh();
    }).observe(pane, { attributes: true, attributeFilter: ['class'] });

    panel.addEventListener('click', async ev => {
      const b = ev.target.closest('button');
      if (!b || !panel.contains(b)) return;
      if (b.hasAttribute('data-sample')) { openDraft(); return; }
      if (b.hasAttribute('data-projects')) { StationUI.closeTerm('commander'); document.getElementById('ws-tab-projects')?.click(); return; }
      if (busy) return;
      message.textContent = '';
      if (b.hasAttribute('data-retry')) { refresh(); return; }
      if (b.hasAttribute('data-change')) {
        const change = host.querySelector('.wh-change');
        change.hidden = !change.hidden;
        b.setAttribute('aria-expanded', String(!change.hidden));
        return;
      }
      if (b.dataset.finding !== undefined) {
        const f = findings[Number(b.dataset.finding)];
        if (f) openDraft({ findingId: f.id, root: f.root, intent: 'client-update', pain: f.title, reason: 'Suggested from your project' });
        return;
      }
      busy = true;
      b.disabled = true;
      const scan = b.hasAttribute('data-scan');
      try {
        if (b.hasAttribute('data-save')) await post(path, { root: host.querySelector('.wh-source-radio:checked').value, enabled: true });
        // Resuming must revalidate the existing folder, not the candidate in the picker.
        else if (b.hasAttribute('data-toggle') && source) await post(path, source.enabled ? { enabled: false } : { root: source.root, enabled: true });
        else if (b.hasAttribute('data-remove')) await post(path, { remove: true });
        else if (scan) {
          message.textContent = 'Scanning…';
          await post('/api/discovery/scan', {});
        } else if (b.dataset.dismiss !== undefined) {
          const f = findings[Number(b.dataset.dismiss)];
          if (f) await post('/api/discovery/decide', { id: f.id, decision: 'dismiss' });
        }
        message.textContent = '';
      } catch (e) {
        message.textContent = e.message === 'busy' ? 'A scan is already running.' : scan ? 'Scan failed. Try again.' : 'Couldn’t save. Try again.';
        return;
      } finally {
        busy = false;
        b.disabled = false;
      }
      await refresh();
    });
  }
  function open(pane, options) {
    if (pane === 'draft' || pane === 'start') return openDraft(options);
    if (pane === 'sources') return StationUI.openTerm('commander', 'sources');
    return StationUI.openTerm(pane === 'station' ? 'quests' : 'tasks');
  }
  window.WorkHub = { mountSources, open };
  FirstValue.configure({ onOpen: openDraft });
})();
