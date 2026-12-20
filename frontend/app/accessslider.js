/* StarNet — Crew access. Dragging previews a setting. Only release or an explicit
   choice commits it, and Full Access always needs its own confirmation. */
'use strict';
const CrewAccess = (() => {
  // Keep the live agents and the station save unchanged until the sidecar has
  // acknowledged both axes for this exact crew. Ordinary roster pushes cannot
  // replay a pending raise, even if a save fires with the desk dialog open.
  let pending = false;
  async function applyCrew(agents, choice, { api, liveAgents, accepted, persist }) {
    if (pending) return 'A crew access change is already pending.';
    pending = true;
    try {
      const members = agents.map(a => ({
        agentId: a.id, name: a.name || a.id, approvalMode: a.approvalMode === 'full' ? 'full' : 'ask',
        executionProfile: a.executionProfile || 'station-gear'
      }));
      const uncertain = 'Crew access was not confirmed. Check your crew before retrying.';
      let result;
      try { result = await api.post('/api/roster', { crewAccess: { members, preset: choice.id } }); }
      catch (_) { result = null; } // A lost reply is not proof the write failed. Read back without replaying it.
      let saved = result?.ok && result.j?.ok === true ? result.j.crewAccess : null;
      if (!Array.isArray(saved)) {
        if (result?.code === 'desk_confirm_required') return 'Crew access was not confirmed. Nothing changed.';
        if (result?.j?.error) return result.j.error;
        try {
          const truth = await api.get('/api/execution-profiles');
          saved = truth.agents.map(r => ({ agentId: r.agentId, approvalMode: r.profile.approvalMode, executionProfile: r.profile.id }));
        } catch (_) { return uncertain; }
      }
      const current = new Set(liveAgents()), byId = new Map(saved.map(r => [r.agentId, r]));
      const matches = saved.length === agents.length && byId.size === agents.length && current.size === agents.length &&
        members.every((m, i) => {
          const a = agents[i], row = byId.get(m.agentId);
          return current.has(a) && a.id === m.agentId && m.name === (a.name || a.id) &&
            m.approvalMode === (a.approvalMode === 'full' ? 'full' : 'ask') && m.executionProfile === (a.executionProfile || 'station-gear') &&
            row && row.executionProfile === choice.profile && row.approvalMode === choice.approval;
        });
      if (!matches) return uncertain;
      const rosterAccepted = accepted();
      for (const a of agents) {
        a.approvalMode = choice.approval;
        a.executionProfile = choice.profile;
        // Keep pushRoster's last accepted rows in sync without replacing unrelated fields.
        const previous = rosterAccepted.get(a.id);
        if (previous) {
          const row = JSON.parse(previous);
          row.approvalMode = a.approvalMode;
          row.executionProfile = a.executionProfile;
          rosterAccepted.set(a.id, JSON.stringify(row));
        }
      }
      if (persist() === false) return 'Crew access was saved. Check the station save indicator before closing.';
      return '';
    } finally { pending = false; }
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
    let live, current, preview, saving, timer, keyboard = false, cancelled = false;
    const position = p => p ? choices.indexOf(p) * 50 : 25;
    const paint = (pos = position(preview || current)) => {
      const shown = preview || current;
      const disabled = !!saving || !!live.lock;
      const label = shown ? shown.label : live.lock || 'CUSTOM';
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
      state.textContent = saving ? 'SAVING…' : timer ? 'PENDING' : preview ? 'PREVIEW' : label;
      confirm.hidden = !timer;
      const copy = live.lock ? live.summary : shown ? explain(shown) : live.summary;
      const text = (timer ? (agentName ? agentName + ' only. ' : 'Preview for all agents. ') : '') + copy + (keyboard ? ' Press Enter to select.' : '');
      if (note.textContent !== text) note.textContent = text;
    };
    const clear = () => {
      clearTimeout(timer);
      timer = null;
      keyboard = false;
      preview = null;
    };
    const cancel = () => {
      const returnFocus = timer && confirm.contains?.(host.ownerDocument.activeElement);
      clear(); paint();
      if (returnFocus) range.focus();
    };
    const save = async p => {
      if (live.lock || saving || !p) return;
      clear();
      preview = saving = p;
      sound(p.id === 'open' ? 'bad' : 'click');
      paint();
      try { error.textContent = await apply(p) || ''; }
      catch (_) { error.textContent = 'Access change not confirmed. Try again.'; }
      finally { saving = preview = null; paint(); }
    };
    const choose = (p, fromKey = false) => {
      if (live.lock || saving) return;
      clear();
      error.textContent = '';
      if (p === current) return paint();
      if (p.id !== 'open') return save(p);
      preview = p;
      sound('bad');
      timer = setTimeout(cancel, 4000);
      paint();
      // The prompt can grow past the pane after a drag. Keep both choices in view.
      confirm.scrollIntoView?.({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
      if (fromKey) yes.focus();
    };
    stops.forEach((b, i) => b.addEventListener('click', e => choose(choices[i], e.detail === 0)));
    yes.addEventListener('keydown', e => { if (e.repeat) e.preventDefault(); });
    yes.addEventListener('click', () => { if (timer && preview?.id === 'open') save(preview); });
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
    range.addEventListener('change', () => { if (preview && !timer && !keyboard) choose(preview); });
    range.addEventListener('pointercancel', cancel);
    range.addEventListener('blur', () => { if (keyboard) cancel(); });
    host.addEventListener('keydown', e => {
      if (saving || live.lock) return;
      if (e.key === 'Escape' && preview) {
        e.preventDefault(); e.stopPropagation();
        cancelled = !keyboard && !timer;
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
    // Keep the control (and pointer capture) through truth polls. A new crew
    // or changed authority must never inherit a previous confirmation.
    return next => {
      if (live && live.key === next.key) return;
      live = next;
      current = next.current;
      if (!saving) clear();
      paint();
    };
  }
  return { mount, applyCrew };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = CrewAccess;
