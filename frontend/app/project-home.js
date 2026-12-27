'use strict';

// Projects own an existing COMMS workstream. Activity projects the existing worker ledger.
const ProjectHome = (() => {
  let panel, updates, actions, root = '', homeId = '', noteIn = '', epoch = 0, timer, crewDirty = false, crewSaves = 0, saving = Promise.resolve();
  const cards = new Map();
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  /* review 8.1: the worker ledger folds every unsuccessful end into status 'error' and keeps the end in its reason, so a worker that asked a
     question, hit a limit or was cut short read "Needs attention" in the fault red. RunOutcome.ofWorker reads the end back: [status words,
     the card's data-status]. 'error' is a FAILED worker's alone. */
  function workerEnd(worker) {
    if (worker.status === 'running') return [worker.working ? 'Working' : 'Starting', 'running'];
    const o = worker.status === 'error' && typeof RunOutcome !== 'undefined' && RunOutcome.ofWorker ? RunOutcome.ofWorker(worker) : null;
    if (o && o.outcome === 'asked') return ['Asked a question', 'asked'];
    if (o && o.outcome === 'stopped') return ['Stopped', 'stopped'];
    // review 9: a worker a restart or the liveness check cut off (the ledger's 'stale') is INTERRUPTED in its own words — it printed the bare
    // status word "stale"; and a stop is the stop's class alone ('stopped': a ledger stop wore the interrupted outcome's name)
    if (worker.status === 'stale') return [/^stalled\b/.test(String(worker.reason || '')) ? 'Interrupted: it made no progress' : 'Interrupted when the station restarted', 'interrupted'];
    if (o && o.outcome !== 'failed') return ['Did not finish: ' + RunOutcome.look(o).word, 'unfinished'];
    return [{ done: 'Completed', interrupted: 'Stopped', error: 'Needs attention' }[worker.status] || worker.status, worker.status === 'interrupted' ? 'stopped' : worker.status];
  }
  async function request(url, body) {
    const controller = new AbortController(), timeout = setTimeout(() => controller.abort(), 8000);
    try {
      const response = await fetch(url, { signal: controller.signal, cache: 'no-store', ...(body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}) });
      const data = await response.json();
      if (!response.ok || data.ok === false) throw Object.assign(new Error(data.error || data.reason || 'Request could not be completed.'), { status: response.status });
      return data;
    } finally { clearTimeout(timeout); }
  }
  function setup() {
    if (panel) return;
    panel = el('section', 'project-home'); panel.hidden = true; panel.setAttribute('aria-label', 'Project controls');
    panel.innerHTML = '<p class="ph-notice" role="status"></p>' +
      '<section class="ph-crew"><div class="ph-heading">Preferred crew <span class="ph-crew-note" role="status"></span><span class="ph-crew-count"></span></div>' +
      '<p class="ph-help">The orchestrator can still bring in other agents.</p><div class="ph-crew-list"></div></section>' +
      '<section class="ph-history"><div class="ph-heading">Delegated work</div><p class="ph-empty">No delegated work yet.</p><div class="ph-activity"></div></section>';
    // Keep the identity line intact, and keep the conversation context next to its transcript.
    const comms = document.getElementById('chat-panel');
    comms.insertBefore(panel, document.getElementById('cf-context') || document.getElementById('chat-log'));
    updates = el('div', 'ph-updates'); updates.setAttribute('aria-label', 'Agent updates');
    actions = el('nav', 'ph-actions ph-nav'); actions.hidden = true; actions.setAttribute('aria-label', 'Project views');
    const chat = el('button', 'btn ph-back', 'CHAT');
    const crew = el('button', 'btn ph-crew-toggle', 'CREW'), activity = el('button', 'btn ph-history-toggle', 'ACTIVITY');
    chat.onclick = () => showView('');
    crew.onclick = () => showView('crew'); activity.onclick = () => showView('activity');
    actions.append(chat, crew, activity); comms.insertBefore(actions, panel);
  }
  /* The conversation on screen is #chat-log, or #group-chat when the open chat is a group (which hides the log). The group
     shows and hides its own section on every bind, so an open view covers it by a class on the panel (project-home.css). */
  function placeUpdates() {
    const group = document.getElementById('group-chat'), open = Workstreams.get(Workstreams.activeId());
    if (group && open && open.conversationMode === 'group') {
      if (updates.parentNode !== group) group.insertBefore(updates, document.getElementById('gc-notice'));
      return;
    }
    const log = document.getElementById('chat-log');
    if (updates.parentNode !== log) log.appendChild(updates);
  }
  function showView(next) {
    panel.hidden = !next;
    document.getElementById('chat-log').hidden = !!next;
    document.getElementById('chat-panel').classList[next ? 'add' : 'remove']('ph-view');
    panel.querySelector('.ph-crew').hidden = next !== 'crew';
    panel.querySelector('.ph-history').hidden = next !== 'activity';
    panel.scrollTop = 0;
    actions.querySelector('.ph-back').setAttribute('aria-pressed', String(!next));
    actions.querySelector('.ph-crew-toggle').setAttribute('aria-pressed', String(next === 'crew'));
    actions.querySelector('.ph-history-toggle').setAttribute('aria-pressed', String(next === 'activity'));
  }
  function notice(text) {
    panel.querySelector('.ph-notice').textContent = text;
    let note = updates.querySelector('.ph-inline-notice');
    if (!note) { note = el('p', 'ph-inline-notice'); note.setAttribute('role', 'status'); updates.appendChild(note); }
    if (note.textContent !== text) note.textContent = text;
  }
  function close() {
    ++epoch; clearTimeout(timer); root = homeId = noteIn = '';
    if (panel) { showView(''); actions.hidden = true; updates.remove(); }
    // ORG P26: the project home hands the title back — the open session's name, never a bare 'COMMS'
    const title = document.getElementById('comms-title'); title.removeAttribute('data-session');
    delete title.dataset.project;
    if (typeof Chat !== 'undefined' && Chat.paintTitle) Chat.paintTitle(); else title.textContent = 'COMMS';
    document.getElementById('comms-idbar').classList.remove('ph-project');
  }
  async function open(projectRoot) {
    setup(); clearTimeout(timer); const token = ++epoch; root = projectRoot; homeId = noteIn = ''; crewDirty = false; cards.clear();
    panel.querySelector('.ph-activity').replaceChildren();
    const crewList = panel.querySelector('.ph-crew-list');
    crewList.replaceChildren(); delete crewList.dataset.signature;
    panel.querySelector('.ph-crew-note').textContent = ''; updates.replaceChildren(); showView(''); actions.hidden = true;
    document.getElementById('comms-idbar').classList.add('ph-project');
    placeUpdates(); notice('Opening project…');
    try {
      let data;
      try { data = await request('/api/projects/workspace', { root: projectRoot }); }
      catch (error) { data = await request('/api/projects/workspace?root=' + encodeURIComponent(projectRoot)); if (data.project.blessed) throw error; }
      if (token !== epoch) return;
      homeId = data.session && data.session.id;
      if (!homeId) throw new Error('No conversation is available for this project. Restore folder access before opening it.');
      if (homeId) {
        if (!Workstreams.get(homeId)) Workstreams.adopt({ ...data.session, revive: true });
        App.persist(); App.openWorkstream(homeId);
      }
      render(data); actions.hidden = false; poll(token);
    } catch (error) {
      if (token !== epoch) return;
      root = homeId = '';
      document.getElementById('comms-idbar').classList.remove('ph-project');
      notice('Could not open project. ' + error.message + ' Select the project to retry.');
      noteIn = Workstreams.activeId() || ''; if (noteIn) followNote(token);
    }
  }
  /* A failed open leaves its sentence in the conversation it was asked from, and nowhere else: a group chat keeps its own section when
     another one opens in it, so the sentence stood over every group from then on. Not every way to another chat tells onSession. */
  function followNote(token) {
    timer = setTimeout(() => { if (token === epoch && noteIn) { if (Workstreams.activeId() !== noteIn) close(); else followNote(token); } }, 2500);
  }
  /* StarNet opened again on the conversation it was closed on. When that is this project's own conversation its CHAT, CREW
     and ACTIVITY keys come back with it; in any other conversation the remembered folder means nothing. */
  async function resume(projectRoot, tries = 4) {
    if (!projectRoot || root) return false;
    try {
      const data = await request('/api/projects/workspace?root=' + encodeURIComponent(projectRoot));
      if (root || !data.session || !data.session.id || data.session.id !== Workstreams.activeId()) return false;
      await open(projectRoot); return true;
    } catch (_) {
      if (tries <= 1) return false;
      await new Promise(done => setTimeout(done, 1500));
      return resume(projectRoot, tries - 1);
    }
  }
  function countCrew() {
    const n = panel.querySelectorAll('.ph-crew-list input:checked').length;
    panel.querySelector('.ph-crew-count').textContent = n ? n + ' selected' : 'Any station agent';
  }
  function render(data) {
    placeUpdates();
    notice(data.project.blessed ? '' : 'Folder access is revoked. Re-add this folder before starting new work.');
    paintTitle(data.project.displayPath || root);
    const crewList = panel.querySelector('.ph-crew-list');
    const signature = JSON.stringify([data.crew, data.project.preferredAgents, data.project.blessed]);
    if ((!crewDirty || !data.project.blessed) && crewList.dataset.signature !== signature) {
      if (!data.project.blessed) { crewDirty = false; panel.querySelector('.ph-crew-note').textContent = ''; }
      const at = document.activeElement, ticked = at?.parentNode?.parentNode === crewList ? at.value : '';   // every tick saves and draws the list again: the keyboard stays on its row
      crewList.replaceChildren(); crewList.dataset.signature = signature;
      const roster = new Map((App.agents?.() || []).map(a => [a.id, a]));
      for (const agent of data.crew.filter(a => a.id !== 'agent')) {
        const label = el('label', 'ph-crew-choice'), input = el('input'); input.type = 'checkbox'; input.value = agent.id;
        input.checked = (data.project.preferredAgents || []).includes(agent.id); input.disabled = !data.project.blessed;
        input.onchange = () => { crewDirty = true; countCrew(); return saveCrew(); };
        const member = roster.get(agent.id);
        const identity = el('span', 'ph-member'), name = el('span', 'ph-member-name', agent.name);
        identity.appendChild(name);
        if (member && typeof AgentPortraits !== 'undefined') {
          const portrait = el('img', 'ph-portrait'); portrait.alt = '';
          AgentPortraits.paint(portrait, member); label.appendChild(portrait);
        }
        const spec = member?.specialtyId && typeof Specialties !== 'undefined' && Specialties.get(member.specialtyId);
        if (spec?.name && spec.name.toUpperCase() !== agent.name.toUpperCase()) identity.appendChild(el('span', 'ph-role', spec.name));
        label.append(identity, input); crewList.appendChild(label);
        if (ticked === agent.id) input.focus({ preventScroll: true });
      }
      if (!crewList.children.length) crewList.appendChild(el('p', 'ph-empty', 'Recruit agents on the station to choose your preferred crew.'));
      countCrew();
    }
    const activity = data.activity || [], running = activity.filter(w => w.status === 'running').length;
    const activityKey = actions.querySelector('.ph-history-toggle');
    const label = running ? 'ACTIVITY · ' + running : 'ACTIVITY';
    if (activityKey.textContent !== label) activityKey.textContent = label;
    panel.querySelector('.ph-history .ph-empty').hidden = activity.length > 0;
    const live = new Set(activity.map(w => w.id));
    for (const [id, card] of cards) if (!live.has(id)) { card.node.remove(); card.update.remove(); cards.delete(id); }
    for (const [index, worker] of activity.entries()) {
      let card = cards.get(worker.id);
      if (!card) {
        card = createCard(worker.id); cards.set(worker.id, card);
        updates.appendChild(card.update);
        const next = activity.slice(index + 1).map(w => cards.get(w.id)).find(Boolean);
        panel.querySelector('.ph-activity').insertBefore(card.node, next ? next.node : null);
      }
      card.worker = worker;
      card.title.textContent = String(worker.prompt || 'Delegated work').replace(/\s+/g, ' ').slice(0, 140);
      card.agent.textContent = (data.crew.find(a => a.id === worker.agentId) || {}).name || worker.agentId;
      const end = workerEnd(worker);
      card.status.textContent = end[0];
      const updateText = card.agent.textContent + ' · ' + card.status.textContent.toLowerCase() + ' · ' + (worker.status === 'running' ? 'View work' : 'View result');
      if (card.update.textContent !== updateText) card.update.textContent = updateText;
      card.node.dataset.status = end[1];
      card.prompt.textContent = worker.prompt || '';
      card.prompt.hidden = String(worker.prompt || '').replace(/\s+/g, ' ').length <= 140;
      card.update.setAttribute('aria-label', updateText + ': ' + String(worker.prompt || 'Delegated work'));
      card.update.dataset.status = end[1];
      card.result.textContent = worker.result || (worker.status === 'running' ? 'Waiting for the agent’s result.' : 'No result was recorded.');
      card.tools.textContent = (worker.tools || []).length ? 'Tools used: ' + worker.tools.join(', ') : '';
      card.artifacts.textContent = (worker.artifacts || []).map(a => typeof a === 'string' ? a : a.path || a.name || a.title || '').filter(Boolean).map(a => 'Output: ' + a).join('\n');
      card.directions.textContent = (worker.steerHistory || []).map(s => (s.status === 'applied' ? 'Direction applied: ' : 'Direction queued: ') + (s.text || '')).join('\n');
      card.controls.hidden = !worker.canInterrupt; card.stop.disabled = card.send.disabled = card.pending || !worker.canInterrupt;
    }
  }
  function createCard(id) {
    const node = el('details', 'ph-card'), summary = el('summary'), title = el('span', 'ph-task'), agent = el('span', 'ph-agent'), status = el('span', 'ph-status');
    const body = el('div', 'ph-card-body'), prompt = el('p'), result = el('pre', 'ph-result'), tools = el('p', 'ph-tools'), artifacts = el('p', 'ph-tools'), directions = el('pre', 'ph-directions'), controls = el('div', 'ph-controls');
    const input = el('textarea'); input.rows = 2; input.placeholder = 'Give this agent a direction…'; input.setAttribute('aria-label', 'Direction for this work');
    const send = el('button', 'btn ph-send', 'SEND DIRECTION'), stop = el('button', 'btn ph-stop', 'STOP WORK'), receipt = el('p', 'ph-receipt'); receipt.setAttribute('role', 'status');
    summary.append(agent, status, title); controls.append(input, send, stop); body.append(prompt, result, tools, artifacts, directions, controls, receipt); node.append(summary, body);
    const update = el('button', 'ph-inline');
    update.onclick = () => { showView('activity'); node.open = true; node.scrollIntoView({ block: 'nearest' }); summary.focus(); };
    const card = { node, update, title, agent, status, prompt, result, tools, artifacts, directions, controls, input, send, stop, receipt, worker: null };
    async function command(kind) {
      const token = epoch, worker = card.worker, text = input.value.trim(); if (kind === 'steer' && !text) { input.focus(); return; }
      card.pending = true; send.disabled = stop.disabled = true;
      try {
        await request('/api/subagents/' + kind, { id, generation: worker.generation, ...(kind === 'steer' ? { text } : {}) });
        if (token !== epoch) return;
        receipt.textContent = kind === 'steer' ? 'Direction queued for this agent. It will also be included in the orchestrator’s review.' : 'Stop requested.';
        if (kind === 'steer' && input.value.trim() === text) input.value = '';
      } catch (error) { if (token === epoch) receipt.textContent = error.message; }
      finally { card.pending = false; if (token === epoch) send.disabled = stop.disabled = !card.worker.canInterrupt; }
    }
    send.onclick = () => command('steer'); stop.onclick = () => command('interrupt'); return card;
  }
  // Every tick is kept at once, as a SETTINGS switch is. They go out one after the other, each with its own folder and choice, so leaving the page loses none.
  function saveCrew() {
    const token = epoch, folder = root, note = panel.querySelector('.ph-crew-note');
    const chosen = () => Array.from(panel.querySelectorAll('.ph-crew-list input:checked')).map(n => n.value), preferredAgents = chosen();
    const say = (text, failed) => { note.textContent = text; note.className = 'ph-crew-note' + (failed ? ' ph-not-saved' : ''); };
    crewSaves++; say('Saving…');
    return saving = saving.then(async () => {
      try {
        const data = await request('/api/projects/workspace', { root: folder, preferredAgents }); if (token !== epoch) return;
        crewSaves++; crewDirty = chosen().join() !== preferredAgents.join();   // a choice made after this one is still on its way
        render(data); say(crewDirty ? 'Saving…' : 'Saved');
      } catch (error) {
        if (token !== epoch || chosen().join() !== preferredAgents.join()) return;   // the later choice speaks for both
        crewSaves++; crewDirty = false; delete panel.querySelector('.ph-crew-list').dataset.signature;   // the next look at the station shows the crew it kept
        say('Not saved. ' + error.message + ' Choose again to retry.', true);
      }
    });
  }
  function poll(token) {
    timer = setTimeout(async () => {
      if (token !== epoch) return;
      if (homeId && Workstreams.activeId() !== homeId) { close(); return; }
      const saves = crewSaves;   // an answer that was asked for before a save still holds the crew of before it
      try { const data = await request('/api/projects/workspace?root=' + encodeURIComponent(root)); if (token !== epoch) return; if (saves === crewSaves) render(data); }
      catch (error) {
        // 404 is the station's answer, not an outage: the project was forgotten under this open home (PROJECTS › Forget).
        // Hand COMMS back instead of polling forever under a "reconnecting…" the station already answered.
        if (token === epoch && error && error.status === 404) { close(); return; }
        if (token === epoch) notice('Activity could not refresh. Showing the last confirmed state; reconnecting…');
      }
      if (token === epoch) poll(token);
    }, 2500);
  }
  // Reuse the session readout. Replacing the header every poll also removed the first-request key.
  function paintTitle(path) {
    const title = document.getElementById('comms-title');
    path = path || title.dataset.project || root;
    if (!path || document.documentElement?.classList.contains('hud-view-activity')) return;
    if (title.dataset.project === path && title.querySelector('.comms-session')) return;
    title.removeAttribute('data-session');
    title.dataset.project = path;
    title.textContent = 'COMMS';
    title.appendChild(el('span', 'comms-session', ' · ' + (path.split(/[\\/]/).filter(Boolean).pop() || path)));
    title.setAttribute('data-tip', path);
  }
  // owns(): the project home names the COMMS title while it is shown (Chat.paintTitle steps aside)
  return { open, close, resume, paintTitle, owns: () => !!root, onSession: id => { if (root ? id !== homeId : noteIn && id !== noteIn) close(); } };
})();
