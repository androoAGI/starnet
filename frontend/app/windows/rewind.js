/* STARNET — windows/rewind.js : the RESTORE lane of the AGENT DOSSIER (was the RESTORE POINTS window).
   NAV CONDENSE 2 (2026-08-04): restore points are agent-scoped, so they live in the dossier — this
   file registers a DossierLane ((body)=>({sections,wire})) that stationui's buildAgents mounts as a
   RESTORE section. The dossier roster rail drives agent switching (the lane reads H.present/H.sel
   on every rebuild), so the old in-window roster switcher is gone. */
'use strict';
(() => {
  if (typeof StationUI === 'undefined' || !StationUI.h) return;
  const H = StationUI.h;
  const esc = H.esc, sfx = H.sfx, fmtRel = H.fmtRel, notify = H.notify;

  /* ============== REWIND — restore points (the execution-spine checkpoint net) ==============
     Every command an agent runs auto-saves a workspace snapshot FIRST; this lists them per agent and
     restores one with a two-step confirm. Server-owned (GET/POST /api/checkpoint); honest — only real
     snapshots show, and it says plainly when there are none yet. */
  function rewindLane(body) {
    const a = H.present[H.sel] || {};   // live core state via the h getters
    const agentId = a.id || 'agent';
    const nm = a.name || agentId;   // display NAME, never the raw id
    const secRestore =
      '<div class="rec-restore-controls"><span class="rec-scope">' + esc(nm) + '</span>' +
      '<button type="button" class="bb xs" id="rw-refresh" title="Refresh restore points">↻ REFRESH</button></div>' +
      '<div id="rw-list" class="mc-list"><span class="loading pulse">loading…</span></div>' +
      '<div id="rw-msg" class="msg" role="status"></div>';
    const sections = [
      { id: 'restore', label: 'RESTORE', glyph: '↶', desc: 'Workspace restore points for ' + nm + ' — roll back to before a bad change.',
        build: el => {
          el.innerHTML = secRestore;
          // In RECORD the shared jump heading already names this block.
          const head = el.previousElementSibling;
          if (head && head.matches('.sec')) {
            if (typeof RailIcons !== 'undefined') head.insertAdjacentHTML('afterbegin', RailIcons.svg('loop'));
            head.appendChild(el.querySelector('.rec-restore-controls'));
          }
        } }
    ];
    function wire() {
    const listEl = body.querySelector('#rw-list'), msgEl = body.querySelector('#rw-msg');
    // what the station was about to do when it saved this point, in plain words (the stored label is the tool's own name)
    const savedBefore = label => {
      const l = String(label || '');
      return /^fs[. ]/.test(l) ? 'Before a file was changed' : /^(shell|verify|terminal)\./.test(l) ? 'Before a command ran'
        : /^pre-restore/.test(l) ? 'Before a restore' : /^baseline/.test(l) ? 'Fresh start of this history' : l || 'Restore point';
    };
    function row(s) {
      const when = s.ts ? esc(fmtRel(new Date(s.ts).toISOString())) : '';
      const target = s.workTree ? String(s.workTree) : (nm + '\'s agent workspace');
      const targetKind = s.workTree ? 'PROJECT ROOT' : 'AGENT WORKSPACE';
      const available = s.restoreAvailable !== false;
      return '<div class="mc-row" data-id="' + esc(s.id) + '" data-when="' + when + '" data-root="' + esc(target) + '">' +
        '<div class="mc-top"><b>' + esc(savedBefore(s.label)) + '</b> <span class="dim">' + when + '</span></div>' +
        '<div class="mc-url"><b>' + targetKind + '</b> · ' + esc(target) + '</div>' +
        '<div class="mc-url dim">' + esc(String(s.id).slice(0, 12)) + (s.turn > 0 ? ' · step ' + s.turn : '') + (s.files ? (' · ' + s.files + ' file' + (s.files === 1 ? '' : 's')) : '') + '</div>' +
        '<div class="mc-acts">' + (available
          ? '<button class="bb xs danger" data-act="restore">↶ RESTORE</button>'
          : '<span class="dim">PROJECT ACCESS REVOKED · REAUTHORIZE THIS ROOT TO RESTORE</span>') + '</div>' +
        '</div>';
    }
    // TRUTHFUL NET STATE: automatic snapshots are fail-open —
    // when one cannot be saved (a killed Git command's lock, a timeout on a huge workspace, a project file an IDE
    // holds) the run goes on with no undo point. The server's health record (GET /api/checkpoint .health: the LAST
    // automatic attempt of each root this boot) says so here, naming the root, instead of the list silently looking
    // complete. No health yet = nothing attempted = no claim.
    const rel = at => esc(fmtRel(new Date(at).toISOString()));
    // the same root label a row prints: AGENT WORKSPACE · <name>'s agent workspace, or PROJECT ROOT · <path>
    const rootLabel = r => (r && r.kind === 'project' && r.workTree)
      ? '<b>PROJECT ROOT</b> · ' + esc(String(r.workTree)) : '<b>AGENT WORKSPACE</b> · ' + esc(nm + '\'s agent workspace');
    // a row belongs to a root by scopeId ('' = the agent workspace); a never-authorized project root has no rows
    const ownsRow = (r, s) => (r && r.kind === 'project') ? !!r.scopeId && String(s.scopeId || '') === String(r.scopeId) : !s.scopeId;
    // what the station does about a missing point (sidecar/save-first.js): a file tool copies first, a command cannot. With restore points for
    // file edits switched off (enabled false) a file tool asks for none and copies nothing, so nothing of the kind is said then
    const KEPT = ' Before the agent\'s file tools edited, replaced or deleted a file meanwhile, the earlier version was copied to kept-originals in its workspace, unless the agent wrote that version itself in the same job. Of each file the first copy and the newest five stay there. What a command changed was not copied.';
    const NOT_KEPT = ' Restore points for file edits are off here, so nothing was copied first either.';
    function healthNote(h, snaps, kept) {
      if (!h || !h.lastFailure) return '';
      // fmtRel reads 'now' / '5m ago': keep each time in parentheses so every value reads as a sentence
      const failureOf = r => {
        const f = r.lastFailure || {};
        return ' (' + (f.at ? rel(f.at) : 'recently') + '): ' + esc(String(f.reason || 'the restore point could not be saved').replace(/[.\s]+$/, ''));
      };
      if (h.ok === false) {
        const roots = (Array.isArray(h.roots) ? h.roots : []).filter(r => r && r.ok === false && r.lastFailure);
        if (!roots.length) roots.push(Object.assign({}, h.lastFailure, { lastFailure: h.lastFailure }));   // no per-root record: the top-level one
        // Both halves are literal: restoring the newest point DOES roll back everything since it (in one step, with no
        // finer point in between), and a restore first saves the current state through the same failing `add`, so it
        // may be refused (safely, nothing changed) until a point saves.
        const lines = roots.map(r => {
          const newest = (snaps || []).find(s => ownsRow(r, s));   // snaps are newest first
          const tail = newest
            ? 'Nothing done in this root since its newest restore point' + (newest.ts ? ' (' + rel(newest.ts) + ')' : '') +
              ' has a point of its own, and a restore here may be refused until one saves, because the current state is saved first.'
            : 'It has no restore point yet, so nothing done there can be rolled back until one saves.';
          return '<div data-kind="' + (r.kind === 'project' ? 'project' : 'workspace') + '">' + rootLabel(r) + ' · last attempt' + failureOf(r) + '. ' + tail + '</div>';
        });
        return '<div class="mc-detail" id="rw-health" data-state="failing">RESTORE POINTS ARE NOT SAVING' + lines.join('') + '<div>' + kept.trim() + '</div></div>';
      }
      return '<div class="mc-url dim" id="rw-health" data-state="missed">A restore point could not be saved for ' + rootLabel(h.lastFailure) + failureOf(h) +
        '. The change made right after it has no restore point of its own.' + kept + '</div>';
    }
    // THE LINE STANDS BESIDE THE KEY IT SPEAKS OF: what a restore undoes, and how it went, stood below the whole list, out of view
    // while CONFIRM was asking (S-C 2026-12-24). A rebuilt list gets the line back in the same row.
    let spokenAt = '';
    const speakAt = id => {
      spokenAt = id;
      const rowEl = id && listEl.querySelectorAll ? Array.from(listEl.querySelectorAll('.mc-row')).find(r => r.dataset.id === id) : null;
      const acts = rowEl && rowEl.querySelector('.mc-acts');
      if (acts) acts.append(msgEl); else if (listEl.after) listEl.after(msgEl);
    };
    async function refresh() {
      try {
        const j = await Harness.api.get('/api/checkpoint?agent=' + encodeURIComponent(agentId));
        const snaps = ((j && j.snapshots) || []).slice().reverse();   // newest first
        // honest empty-state: file-edit snapshots are opt-in (SKYNET_CHECKPOINTS); shell commands ALWAYS snapshot.
        // Tell the user what actually triggers a restore point under their current config, not an aspirational promise.
        const triggers = (j && j.enabled) ? 'Saved before commands and file edits.' : 'Saved before shell commands only.';
        const content = snaps.length
          ? '<div class="mc-detail rec-warning">' + triggers + ' Restoring undoes all later changes and removes new files in the listed location.</div>' + snaps.map(row).join('')
          : '<div class="fb-empty">NO RESTORE POINTS YET. <span>' + triggers + '</span></div>';
        disarm();   // the row that asked is gone with the old list
        listEl.innerHTML = healthNote(j && j.health, snaps, j && j.enabled ? KEPT : NOT_KEPT) + content;
      } catch (_) { listEl.innerHTML = '<div class="mc-detail">The station is not answering. Restore points show here once it is back.</div>'; }
      speakAt(spokenAt);
    }
    /* ONE QUESTION AT A TIME: the line below names what the armed row would roll back, so asking about another row takes the first
       question back. (One timer was shared by all rows: arming a second row stopped the first one's, and that row stayed on CONFIRM
       for good. A single press on it, much later, rolled the workspace back.) */
    let armed = null, armTimer = 0;
    const disarm = () => {
      clearTimeout(armTimer);
      if (armed) { delete armed.dataset.armed; armed.textContent = '↶ RESTORE'; }
      armed = null;
    };
    listEl.addEventListener('click', async ev => {
      const btn = ev.target.closest('button[data-act="restore"]'); if (!btn) return;
      const rowEl = ev.target.closest('.mc-row'); const id = rowEl && rowEl.dataset.id; if (!id) return;
      if (armed !== btn) {
        disarm(); armed = btn;
        // arm + STATE THE STAKES: name what a restore removes (everything created since this point's time).
        btn.dataset.armed = '1'; btn.textContent = '↶ CONFIRM'; sfx('bad');
        const when = rowEl.dataset.when || 'this point';
        const root = rowEl.dataset.root || (nm + '\'s agent workspace');
        speakAt(id);
        msgEl.className = 'msg'; msgEl.innerHTML = 'Undoes every change made in <b>' + esc(root) + '</b> after this point (<b>' + esc(when) + '</b>) and removes files made there since. Press CONFIRM to go on.';
        armTimer = setTimeout(() => { disarm(); msgEl.innerHTML = ''; }, 5000);
        return;
      }
      disarm();
      sfx('bad'); btn.disabled = true; msgEl.className = 'msg'; msgEl.textContent = 'restoring…';
      try {
        const r = (await Harness.api.post('/api/checkpoint/restore', { agentId: agentId, snapshotId: id })).j;
        if (r && r.ok) { notify('restored ' + (rowEl.dataset.root || nm + '\'s workspace') + ' to an earlier point', 'warn'); msgEl.className = 'msg ok'; msgEl.textContent = '✓ restored.'; }
        else { msgEl.innerHTML = '<span style="color:var(--bad)">✕ ' + esc((r && r.error) || 'restore failed') + '</span>'; sfx('bad'); }
      } catch (e) { msgEl.innerHTML = '<span style="color:var(--bad)">✕ ' + esc((e && e.message) || 'restore failed') + '</span>'; sfx('bad'); }
      btn.disabled = false; refresh();
    });
    const refreshBtn = body.querySelector('#rw-refresh');
    if (refreshBtn) refreshBtn.addEventListener('click', () => { sfx('click'); if (armed) { disarm(); msgEl.innerHTML = ''; } listEl.innerHTML = '<span class="loading pulse">loading…</span>'; refresh(); });
    refresh();
    }

    return { sections, wire };
  }

  window.DossierLanes = window.DossierLanes || [];
  window.DossierLanes.push(rewindLane);
})();
