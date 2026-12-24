/* StarNet — Crew access. Dragging previews a setting. Only release or an explicit
   choice commits it, and Full Access always needs its own confirmation. */
'use strict';
const CrewAccess = (() => {
  // Keep the live agents and the station save unchanged until the sidecar has
  // acknowledged both axes for this exact crew. Ordinary roster pushes cannot
  // replay a pending raise, even if a save fires with the desk dialog open.
  let pending = null;
  const member = a => ({
    agentId: a.id, name: String(a.name || a.id).slice(0, 40), approvalMode: a.approvalMode === 'full' ? 'full' : 'ask',
    executionProfile: a.executionProfile || 'station-gear'
  });
  const profiles = ['station-gear', 'safe-cell', 'remote-ssh', 'trusted-project', 'this-computer'];
  // A suspended window keeps its selected pane mounted. HUD parking and the
  // Back action both remove aria-hidden from the enclosing terminal.
  // refresh runs when the pane is shown again, left when it is put out of sight.
  function watchSettings(pane, refresh, left) {
    if (!pane || typeof MutationObserver === 'undefined') return;
    const terminal = pane.closest('.term');
    const inView = () => !pane.classList.contains('con-sec-hidden') && !terminal?.hasAttribute('aria-hidden');
    let seen = inView();
    // only coming into view reads and only going out of it leaves: a search changes classes on every page it looks at
    const observer = new MutationObserver(() => {
      if (!pane.isConnected) return observer.disconnect();
      if (inView() === seen) return;
      if ((seen = !seen)) refresh(); else left?.();
    });
    observer.observe(pane, { attributes: true, attributeFilter: ['class'] });
    if (terminal) observer.observe(terminal, { attributes: true, attributeFilter: ['aria-hidden'] });
    refresh.disconnect = () => observer.disconnect();
  }
  // Re-read the station override with every roster read. A previously loaded
  // cache can carry an error and its old value together after a failed GET.
  async function readSettings(readCrew, permissions) {
    const [crew, snap] = await Promise.all([readCrew(), permissions.refresh()]);
    return snap?.loaded && !snap.error ? crew : null;
  }
  // A change in another window has no local click. Reconcile old notices
  // on every authoritative read, including when returning from HUD.
  function reconcileOverrideNotices(stack, snap) {
    if (!stack) return;
    const current = snap?.loaded && !snap.error ? 'station-override-' + !!(snap.masterBypass || snap.envFullAccess) : null;
    for (const card of Array.from(stack.children)) {
      const key = card.dataset?.toastKey;
      if ((key === 'station-override-true' || key === 'station-override-false') && key !== current) {
        card._killed = true;
        card.remove();
      }
    }
  }
  function sameAuthority(a, authority) {
    const m = member(a);
    return !!authority && authority.agentId === m.agentId && authority.name === m.name &&
      authority.profile === m.executionProfile && profiles.includes(authority.profile) &&
      (m.approvalMode === 'full' ? authority.source === 'agent' : authority.source === null);
  }
  // Mirror the server's per-agent rule for previews and receipt checks.
  // The server derives its own plan, never a reach supplied by the page.
  function plan(members, preset) {
    const full = preset === 'open', asking = !members.some(m => m.approvalMode === 'full');
    const projects = preset === 'balanced' && asking, gear = preset === 'careful' && asking;
    return members.map(m => ({
      approvalMode: full ? 'full' : 'ask',
      executionProfile: full && m.approvalMode !== 'full' && m.executionProfile === 'trusted-project' ? 'this-computer'
        : projects && ['station-gear', 'this-computer'].includes(m.executionProfile) ? 'trusted-project'
        : gear && ['trusted-project', 'this-computer'].includes(m.executionProfile) ? 'station-gear' : m.executionProfile
    }));
  }
  const moves = (members, next) => next.some((r,i) => r.executionProfile !== members[i].executionProfile);
  // The preset an access reads as (the page's agentPostureOf).
  const presetOf = m => m.approvalMode === 'full' ? 'open' : m.executionProfile === 'trusted-project' ? 'balanced' : 'careful';
  const labels = { 'remote-ssh':'Remote SSH', 'safe-cell':'Safe Cell', 'station-gear':'Station Gear',
    'trusted-project':'Trusted Project', 'this-computer':'This Computer' };
  function reach(a, full) {
    if (!full) return labels[a.executionProfile] || 'Station Gear';
    switch (a.executionProfile) {
      case 'remote-ssh': return 'Remote SSH only';
      case 'safe-cell': return 'Safe Cell · commands blocked';
      case 'station-gear': return 'Station Gear · full local access';
      case 'trusted-project': return 'Approved folders only';
      default: return 'Whole local computer';
    }
  }
  function describe(preset, agents) {
    // where everybody already is: said as it is. Otherwise what the press leads to, Full Access off first (applyCrew)
    const members = agents.map(member), full = preset === 'open', off = !full && members.some(m => m.approvalMode === 'full');
    const asked = off ? members.map(m => ({ ...m, approvalMode: 'ask' })) : members;
    const next = asked.every(m => presetOf(m) === preset) && !off ? asked : plan(asked, preset);
    const changes = moves(asked, next);
    const counts = new Map();
    for (const r of next) {
      const label = reach(r, full);
      counts.set(label, (counts.get(label) || 0) + 1);
    }
    const scope = [...counts].map(([label,n]) => (counts.size > 1 ? n + ' ' : '') + label).join(' · ');
    const action = full ? (changes ? 'Trusted Project moves to This Computer for agents turning Full Access on. ' : '') +
      'Skips routine approvals. ' : (off ? 'Full Access goes off. ' : '') + 'Asks before risky steps. ' +
      (!changes ? '' : preset === 'balanced' ? 'Local work goes to approved project folders. ' : 'Local work goes back to what you placed on the station. ');
    return action + scope + '.' + (agents.length > 1 ? ' Autonomy stays unchanged.' : '');
  }
  function snapshot(agents, liveAgents, single = false) {
    const members = agents.map(member);
    const current = () => {
      const live = new Set(liveAgents());
      return (single || live.size === agents.length) && agents.every((a, i) => {
        const m = members[i], now = member(a);
        return live.has(a) && m.agentId === now.agentId && m.name === now.name &&
          m.approvalMode === now.approvalMode && m.executionProfile === now.executionProfile;
      });
    };
    return { members, current };
  }
  // Read only the authority for the exact, named crew. A replacement, an
  // incomplete snapshot or an older sidecar without names cannot be inferred.
  function verified(truth, members) {
    if (!Array.isArray(truth?.agents) || truth.agents.length !== members.length) return null;
    const rows = new Map(truth.agents.map(r => [r?.agentId, r]));
    if (rows.size !== members.length || !members.every(m => {
      const r = rows.get(m.agentId);
      return r?.name === m.name && profiles.includes(r.profile?.id) && ['ask', 'full'].includes(r.profile.approvalMode);
    })) return null;
    return members.map(m => {
      const profile = rows.get(m.agentId).profile;
      return {agentId: m.agentId, approvalMode: profile.approvalMode, executionProfile: profile.id};
    });
  }
  function reflect(agents, rows, accepted) {
    const changed = agents.some((a,i) => member(a).approvalMode !== rows[i].approvalMode ||
      member(a).executionProfile !== rows[i].executionProfile);
    if (!changed) return false;
    // Preserve the last accepted identity and other fields used by pushRoster.
    // Never post the local station over a newer roster after a read-back.
    const prior = rows.map(r => accepted.has(r.agentId) ? JSON.parse(accepted.get(r.agentId)) : null);
    agents.forEach((a, i) => {
      const { approvalMode, executionProfile } = rows[i];
      Object.assign(a, { approvalMode, executionProfile });
      if (prior[i]) accepted.set(a.id, JSON.stringify({ ...prior[i], approvalMode, executionProfile }));
    });
    globalThis.document?.getElementById?.('rt-list')?.dispatchEvent?.(new Event('starnet:roster-saved'));
    return true;
  }
  // Wait for the access change and the crew list (synced()) on their way to the station. -> did another one start since?
  // An answer read across one is about a crew that is gone: a rename redraws first and sends the new name right after.
  async function quiet(synced) {
    if (pending) await pending;
    const sync = synced();
    await sync;
    return () => !!pending || sync !== synced();
  }
  // restate(): the window rewrites the instructions of an agent whose access changed elsewhere.
  async function readCrew(agents, valid, { api, liveAgents, accepted, synced, restate }) {
    // A reopened pane can race a native dialog, a rename or an individual profile push, so an answer one of them
    // overtook is asked for again. Only the newest read, on the same live objects, may reconcile the view.
    for (let tries = 0; tries < 8; tries++) {
      const overtaken = await quiet(synced);
      if (overtaken()) continue;
      const { members, current } = snapshot(agents, liveAgents);
      if (!valid() || !current()) return null;
      const truth = await api.get('/api/execution-profiles');
      if (!valid()) return null;
      if (overtaken() || !current()) continue;
      const rows = verified(truth, members);
      if (rows && reflect(agents, rows, accepted())) restate?.();
      return rows && truth;
    }
    return null;
  }
  // One press, two steps when somebody has Full Access: it goes off at once, whatever is answered about the reach after it.
  // choice.approvalOnly: only the asking was changed (More options), so the reach stays.
  async function applyCrew(agents, choice, deps) {
    const off = choice.id !== 'open' && agents.some(a => a.approvalMode === 'full');
    const failed = await applyOnce(agents, choice, deps);
    if (failed || !off || choice.approvalOnly) return failed;
    const members = agents.map(member);
    if (!moves(members, plan(members, choice.id))) return '';
    const rest = await applyOnce(agents, choice, deps);
    return rest && 'Full Access is off. ' + (rest === CANCELLED ? 'The rest was cancelled: the reach stays as it was.' : rest);
  }
  const CANCELLED = 'Crew access change cancelled.';
  async function applyOnce(agents, choice, { api, liveAgents, accepted, persist, single = false }) {
    if (pending) return 'A crew access change is already pending.';
    let done;
    pending = new Promise(resolve => { done = resolve; });
    try {
      const { members, current } = snapshot(agents, liveAgents, single);
      const uncertain = 'Crew access was not confirmed. Check your crew before retrying.';
      if ((single && members.length !== 1) || !current()) return uncertain;
      const expected = plan(members, choice.id);
      const crewAccess = { members, preset: choice.id };
      if (single) crewAccess.agentId = members[0].agentId;
      let result;
      try { result = await api.post('/api/roster', { crewAccess }); }
      catch (_) { result = null; } // A lost reply is not proof the write failed. Read back without replaying it.
      let saved = result?.ok && result.j?.ok === true ? result.j.crewAccess : null;
      if (!Array.isArray(saved)) {
        // Only the person's own No is a cancel. Every other refusal is told in the station's words.
        if (result?.declined) return CANCELLED;
        if (result?.j?.error) return result.j.error;
        try {
          const truth = await api.get('/api/execution-profiles');
          saved = verified(single ? {agents: truth.agents.filter(a => a.agentId === crewAccess.agentId)} : truth, members);
        } catch (_) { return uncertain; }
      }
      if (!saved || saved.length !== members.length || !current()) return uncertain;
      const byId = new Map(saved.map(r => [r?.agentId, r]));
      const rows = members.map(m => byId.get(m.agentId));
      if (byId.size !== members.length || rows.some((r,i) => r?.executionProfile !== expected[i].executionProfile ||
          r.approvalMode !== expected[i].approvalMode)) return uncertain;
      reflect(agents, rows, accepted());
      if (persist() === false) return 'Crew access was saved. Check the station save indicator before closing.';
      return '';
    } finally { pending = null; done(); }
  }

  function mount(host, choices, apply, sound, agentName) {
    const title = agentName ? agentName + ' · ACCESS' : 'CREW ACCESS';
    const noteId = agentName ? 'ag-access-note' : 'access-note';
    const explain = p => agentName ? p.agentBlurb : p.blurb;
    const icons = ['shield', 'folder', 'monitor'];
    host.innerHTML =
      '<div class="access-head"><span>' + U.esc(title) + '</span><span class="access-state"></span></div>' +
      '<div class="access-track">' +
        '<div class="access-well" aria-hidden="true"><i></i></div>' +
        '<div class="access-path" aria-hidden="true"><b></b><b></b><b></b><i class="access-grip"></i></div>' +
        '<input type="range" min="0" max="100" step="1" aria-label="' + U.esc(title) + '" aria-describedby="' + noteId + '">' +
      '</div>' +
      '<div class="access-stops">' + choices.map((p, i) =>
        '<button type="button" data-posture="' + p.id + '" aria-description="' + U.esc(explain(p)) + '">' +
          '<span aria-hidden="true">' + RailIcons.svg(icons[i]) + '</span>' + U.esc(p.label) + '</button>').join('') +
      '</div>' +
      '<div id="' + noteId + '" role="status"></div><div class="access-error" role="alert"></div>' +
      '<div class="access-confirm" hidden><button type="button" class="bb sm danger" data-access-confirm>CONFIRM FULL ACCESS</button>' +
        '<button type="button" class="bb sm" data-access-cancel>CANCEL</button></div>';
    const range = host.querySelector('input');
    const state = host.querySelector('.access-state');
    const note = host.querySelector('#' + noteId);
    const error = host.querySelector('.access-error');
    const stops = Array.from(host.querySelectorAll('[data-posture]'));
    const confirm = host.querySelector('.access-confirm');
    const yes = host.querySelector('[data-access-confirm]');
    const no = host.querySelector('[data-access-cancel]');
    // asking: CONFIRM FULL ACCESS is up. It waits for its answer, the slider or the person leaving, never for a clock.
    let live, current, preview, saving, asking = false, keyboard = false, cancelled = false, hint = '';
    // The dossier is rebuilt around a new control on every crew refresh. What it was asking waits on its window.
    const term = host.closest?.('.term');
    const ask = on => { asking = on; if (term) term._accessAsking = on ? live.key : null; };
    const position = p => p ? choices.indexOf(p) * 50 : 25;
    const paint = (pos = position(preview || current)) => {
      const shown = preview || current;
      const disabled = !!saving || !!live.lock;
      const label = shown ? shown.label : live.lock || live.label || 'CUSTOM';
      host.style.setProperty('--access-pos', pos + '%');
      host.dataset.access = shown ? shown.id : 'custom';
      range.disabled = disabled;
      if (Number(range.value) !== pos) range.value = pos;
      range.setAttribute('aria-valuetext', label + (preview ? ' preview' : ''));
      stops.forEach((b, i) => {
        b.disabled = disabled;
        b.setAttribute('aria-pressed', String(current === choices[i]));
        b.classList.toggle('picked', shown === choices[i]);
      });
      state.textContent = saving ? 'SAVING…' : asking ? 'PENDING' : preview ? 'PREVIEW' : label;
      confirm.hidden = !asking;
      const copy = live.lock && !asking ? live.summary : shown ? (live.agents ? describe(shown.id, live.agents) : explain(shown)) : live.summary;
      const text = (asking ? (agentName ? agentName + ' only. ' : 'Preview for all agents. ') : '') + copy +
        (keyboard ? ' Press Enter to select.' : !preview && !live.lock && hint ? ' ' + hint : '');
      if (note.textContent !== text) note.textContent = text;
    };
    const clear = () => {
      ask(false);
      keyboard = false;
      preview = null;
    };
    const cancel = () => {
      const returnFocus = asking && confirm.contains?.(host.ownerDocument.activeElement);
      clear(); paint();
      if (returnFocus) range.focus();
    };
    const save = async p => {
      // An answer given while the same crew is being checked counts: the station compares the crew it names.
      if ((live.lock && !live.checking) || saving || !p) return;
      clear();
      preview = saving = p;
      sound(p.id === 'open' ? 'bad' : 'click');
      paint();
      try {
        error.textContent = await apply(p) || '';
      }
      catch (_) { error.textContent = 'Access change not confirmed. Try again.'; }
      finally { saving = preview = null; paint(); }
    };
    const choose = (p, fromKey = false) => {
      if (live.lock || saving) return;
      clear();
      error.textContent = '';
      hint = '';
      if (p === current) return paint();
      const members = (live.agents || []).map(member);
      if (members.length && p.id !== 'open' && members.every(m => m.approvalMode !== 'full') && !moves(members, plan(members, p.id))) {
        // Remote SSH and Safe Cell are kept by every preset, so there is nothing to change for them here.
        hint = 'Already asks first. Remote SSH and Safe Cell change in More options.';
        return paint();
      }
      if (p.id !== 'open') return save(p);
      preview = p;
      sound('bad');
      ask(true);
      paint();
      // The prompt can grow past the pane after a drag. Keep both choices in view.
      confirm.scrollIntoView?.({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
      if (fromKey) yes.focus();
    };
    stops.forEach((b, i) => b.addEventListener('click', e => choose(choices[i], e.detail === 0)));
    yes.addEventListener('keydown', e => { if (e.repeat) e.preventDefault(); });
    yes.addEventListener('click', () => { if (asking && preview?.id === 'open') save(preview); });
    no.addEventListener('click', cancel);
    // A continuous native range follows the pointer exactly. Snap to the three
    // real presets at release. Custom is parked between stops with no active key.
    range.addEventListener('pointerdown', () => { cancelled = false; });
    range.addEventListener('pointerup', () => { cancelled = false; });
    range.addEventListener('input', () => {
      if (cancelled) { paint(); return; }
      clear();
      error.textContent = '';
      const pos = Number(range.value);
      preview = choices[Math.round(pos / 50)];
      paint(pos);
    });
    range.addEventListener('change', () => { if (preview && !asking && !keyboard) choose(preview); });
    range.addEventListener('pointercancel', cancel);
    range.addEventListener('blur', () => { if (keyboard) cancel(); });
    host.addEventListener('keydown', e => {
      if (saving || (live.lock && !asking)) return;
      if (e.key === 'Escape' && preview) {
        e.preventDefault(); e.stopPropagation();
        cancelled = !keyboard && !asking;
        cancel(); range.focus(); return;
      }
      if (e.target !== range) return;
      const pos = Number(range.value);
      const keys = { Home: 0, End: 2, ArrowLeft: Math.ceil(pos / 50) - 1, ArrowDown: Math.ceil(pos / 50) - 1,
        ArrowRight: Math.floor(pos / 50) + 1, ArrowUp: Math.floor(pos / 50) + 1, PageDown: 0, PageUp: 2 };
      if (Object.hasOwn(keys, e.key)) {
        e.preventDefault(); e.stopPropagation();
        clear(); keyboard = true;
        preview = choices[Math.max(0, Math.min(2, keys[e.key]))];
        paint();
      } else if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault(); e.stopPropagation();
        if (!e.repeat && keyboard) choose(preview, true);
      }
    });
    watchSettings(host.closest?.('.con-sec'), () => {}, () => { if (asking) cancel(); });
    // Keep the control (and pointer capture) through truth polls. A new crew
    // or changed authority must never inherit a previous confirmation: next.key
    // is who is asked about and at what access. A check of that same crew
    // (next.checking) leaves the question standing, any other lock ends it.
    return next => {
      const same = live ? live.key === next.key : term?._accessAsking === next.key;
      if (live && same && live.lock === next.lock && live.summary === next.summary) return;
      const stands = same && (live ? asking : true) && (!next.lock || next.checking);
      live = next;
      hint = '';
      current = next.current;
      if (stands && !saving) { ask(true); keyboard = false; preview = choices.find(p => p.id === 'open'); }
      else if (!saving) clear();
      paint();
    };
  }
  return { mount, applyCrew, readCrew, quiet, describe, reach, plan, watchSettings, readSettings, sameAuthority, reconcileOverrideNotices };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = CrewAccess;
