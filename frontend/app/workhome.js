/* The Work dock's everyday view. Read the same records as the Library. Only
   supplement those with proved, visible chat turns. No separate work store. */
const WorkHome = (() => {
  'use strict';
  const compact = t => String(t || '').replace(/\s+/g, ' ').trim();
  const label = s => ({ pending: 'Needs review', failed: 'Failed', stopped: 'Stopped', kept: 'Kept', produced: 'Result', chat: 'Reply' })[s] || s || 'Record';
  function rows(items, runs, messages, successful) {
    const seen = new Set(items.map(r => r.runId).filter(Boolean));
    const list = items.filter(r => r.status !== 'discarded');
    for (const r of runs) {
      if (!r.runId || !r.streamId || !r.agentId || seen.has(r.runId) || r.internal || r.stepTest ||
          r.lineId || r.delegatedBy || r.deliverable || r.artifacts?.length || r.surface !== 'interactive' || !successful(r)) continue;
      const reply = messages(r).filter(t => t.sourceRunId === r.runId && (!t.agentId || t.agentId === r.agentId) &&
        t.role === 'assistant' && !t.error && !t.stopped && compact(t.content) && compact(t.content) !== '[SILENT]').pop();
      if (!reply) continue;
      let output = reply.content;
      if (typeof TaskIntent !== 'undefined' && TaskIntent.strip) output = TaskIntent.strip(output);
      if (typeof Fork !== 'undefined' && Fork.stripMarkers) output = Fork.stripMarkers(output);
      if (!compact(output) || compact(output) === '[SILENT]') continue;
      seen.add(r.runId);
      list.push({ id: 'chat:' + r.runId, runId: r.runId, streamId: r.streamId, agentId: r.agentId,
        status: 'chat', title: r.title || 'Chat reply', output, projectRoot: r.projectRoot, createdAt: r.ts, files: [] });
    }
    return list.sort((a, b) => (+b.createdAt || 0) - (+a.createdAt || 0));
  }
  function inRoom(row, room, lines, streamRoom) {
    if (!room) return true;
    if (row.jobId) return !!row.line && lines.some(l => l.key === row.line && l.roomId === room.id);
    const home = streamRoom(row);
    return home ? home === room.id : room.crewIds.includes(row.agentId);
  }
  // Only a unique, ready, exact match can skip building a new conveyor.
  function reusable(lines, aid, request, target) {
    const matches = lines.filter(l => {
      const t = target(l);
      return t && t.agent === aid && t.brief === request && !t.hands && !l.senderNames?.length;
    });
    return matches.length === 1 ? matches[0] : null;
  }
  function create(ui) {
    const { esc, name, thumb, ago, getJSON, paint, active, demo, roster, notify } = ui;
    const drafts = new Map(), preview = {};
    const clearPreview = () => { if (typeof Deliverables !== 'undefined') Deliverables.revokePreview?.(preview); };
    let records = [], rooms = new Map(), error = '', loading = false, seq = 0, reader, tab = 'results', shown = 5;
    let rendered;
    const scope = () => typeof RoomScope !== 'undefined' && RoomScope.activeRoomObj?.() || null;
    const ws = id => id && typeof Workstreams !== 'undefined' && Workstreams.get(id);
    const streamRoom = r => ws(r.streamId || r.run?.streamId)?.roomId || rooms.get(r.runId);
    const roomKey = () => scope()?.id || '';
    const current = () => {
      const k = roomKey();
      if (!drafts.has(k)) drafts.set(k, { text: '', aid: '' });
      return drafts.get(k);
    };
    async function refresh() {
      const token = ++seq;
      loading = true;
      const read = async (url, k) => {
        const { status, j } = await getJSON(url);
        if (status !== 200 || !Array.isArray(j?.[k])) throw Error(k);
        return j[k];
      };
      const [lib, recent] = await Promise.allSettled([read('/api/deliverables', 'items'), read('/api/runs?agent=*&limit=100', 'runs')]);
      if (token !== seq || !active()) return;
      loading = false;
      error = [lib.status === 'rejected' && 'the library', recent.status === 'rejected' && 'recent replies'].filter(Boolean).join(' and ');
      const runs = recent.value || [];
      rooms = new Map(runs.map(r => [r.runId, ws(r.streamId)?.roomId]));
      const cache = new Map();
      records = rows(lib.value || [], runs, r => {
        const w = ws(r.streamId);
        if (!w || w.automation || w.archived || w.conversationMode === 'group' || Workstreams.isHidden(w)) return [];
        if (!cache.has(w.id)) cache.set(w.id, Workstreams.visibleMessages(w));
        return cache.get(w.id);
      }, r => typeof RunOutcome !== 'undefined' && RunOutcome.ofRow(r).ok);
      paint();
    }
    const byline = r => [r.agentId && name(r.agentId), demo && r.jobId ? 'Offline example' : label(r.status),
      r.createdAt && ago(r.createdAt)].filter(Boolean).join(' · ');
    const title = r => compact((r.jobId && r.ask) || r.title || r.ask || 'Untitled result');
    const output = r => r.jobId ? ui.plain(r.output) : r.run?.deliveryText || r.output || '';
    const key = (action, text, cls = 'wf-link') => '<button type="button" class="' + cls + '" data-wh="' + action + '">' + text + '</button>';
    function readHTML(r) {
      const body = output(r), files = r.files || [];
      const attachments = files.map((f, i) => {
        const title = esc(f.name || f.path || f.rel || 'File');
        if (!f.openUrl || typeof Deliverables === 'undefined') return '<div>' + title + ' · unavailable</div>';
        return '<div><a class="wf-link" data-file="' + i + '" href="' + esc(Deliverables.openHref(f)) + '" target="_blank" rel="noopener">Open ' + title + '</a></div>';
      }).join('');
      return '<section class="wh wh-reader" data-i="0"><div class="wh-bar">' + key('back', '‹ Work') + '<span>' + esc(byline(r)) + '</span></div>'
        + '<h2>' + esc(title(r)) + '</h2>'
        + (body ? '<div class="wh-answer">' + esc(body) + '</div>' : '<p>' + esc(r.summary || (files.length ? 'See the attached files.' : 'No text saved for this result.')) + '</p>')
        + (files.length ? '<div class="wh-files">' + attachments + '<div class="deliverable-preview" data-preview aria-live="polite"></div></div>' : '')
        + '<div class="wf-row">' + (body ? key('copy', 'COPY TEXT', 'bb sm') : '')
        + (typeof RepeatWork !== 'undefined' && RepeatWork.eligible(r) ? key('repeat', 'REPEAT THIS', 'bb sm') : '')
        + (r.jobId ? key('details', 'OPEN JOB', 'bb sm') : r.status === 'chat' ? key('chat', 'OPEN CHAT', 'bb sm') : '')
        + (files.length || (!r.jobId && r.status !== 'chat') ? key('files', r.status === 'pending' ? 'REVIEW IN LIBRARY' : 'OPEN IN LIBRARY', 'bb sm') : '') + '</div></section>';
    }
    const timed = d => d.timed ?? !!ui.time(d.text);
    const hint = d => timed(d) ? ui.time(d.text) || 'Choose a time in the preview.' : demo ? 'Offline preview · Samples only' : 'Run once, or include a day and time.';
    function html(f) {
      clearPreview();
      const room = scope(), draft = current(), filtered = f.lines.filter(l => !room || room.id === l.roomId);
      const list = records.filter(r => inRoom(r, room, filtered, streamRoom));
      if (reader && reader.room === roomKey() && inRoom(reader.item, room, filtered, streamRoom)) return readHTML(reader.item);
      reader = null;
      const crew = roster().filter(a => !room || room.crewIds.includes(a.id));
      const aid = draft.aid || ui.defaultAgent() || crew[0]?.id || '';
      const valid = crew.some(a => a.id === aid);
      const options = crew.map(a => '<option value="' + esc(a.id) + '"' + (aid === a.id ? ' selected' : '') + '>' + esc(name(a.id)) + '</option>').join('');
      const choice = '<select id="wh-agent" aria-label="Who should do this?">' + (valid ? '' : '<option value="">Choose an agent</option>') + options + '</select>';
      const lineTitle = l => [l.ready.ready ? '' : 'Needs setup', l.steps.map(s => s.agentId && name(s.agentId)).filter(Boolean).join(' → '),
        (ui.starts(l) || '').replace(/^by hand only$/, 'On request').replace(/^by hand · /, '')].filter(Boolean).join(' · ');
      const entry = (action, i, agent, heading, meta, preview) => '<button type="button" class="wh-entry" data-wh="' + action + '" data-index="' + i + '">'
        + (agent ? thumb(agent, 32, 40, 'wfw-av') : '<span>▤</span>') + '<span class="wh-col"><small>' + esc(meta) + '</small><strong>' + esc(heading) + '</strong>'
        + (preview ? '<span>' + esc(compact(preview).slice(0, 140)) + '</span>' : '') + '</span><b aria-hidden="true">›</b></button>';
      const results = tab === 'results';
      const recent = list.slice(0, shown).map((r, i) => entry('read', i, r.agentId, title(r), byline(r), output(r) || r.summary || (r.files?.length ? 'View files' : ''))).join('');
      const lines = filtered.map((l, i) => entry('line', i, l.steps[0]?.agentId, l.name, lineTitle(l))).join('');
      const tabs = (id, title) => '<button type="button" aria-pressed="' + (tab === id) + '" data-wh="' + id + '">' + title + '</button>';
      rendered = { list, filtered, draft, aid, room: roomKey() };
      return '<section class="wh"><div class="wh-bar"><span>' + esc(room?.name || 'All rooms') + '</span>' + key('advanced', 'Advanced tools ›') + '</div>'
        + '<div class="wh-compose"><label for="wh-request">What do you need?</label>'
        + '<textarea rows="2" maxlength="2000" class="wfw-field" id="wh-request" placeholder="Find the latest AI news every weekday at 8:30 AM.">' + esc(draft.text) + '</textarea>'
        + '<div class="cj-host" data-work-team hidden></div>'
        + '<div class="wh-send">' + (valid ? thumb(aid, 28, 35, 'wfw-av') : '') + choice
        + '<button id="wh-timing" type="button" data-wh="timing" aria-pressed="' + timed(draft) + '">' + (timed(draft) ? '✓ Repeat' : 'Repeat') + '</button>'
        + '<button type="button" id="wh-review" class="bb refit-primary" data-wh="review"' + (!valid || !draft.text.trim() ? ' disabled' : '') + '>REVIEW ›</button></div>'
        + (!crew.length ? '<p>This room has no agents. Choose a room with a crew or return to All rooms.</p>' : '')
        + '<div class="wh-help"><span id="wh-hint">' + esc(hint(draft)) + '</span>'
        + (demo ? '<button type="button" class="wf-link" data-wh="sample"' + (draft.text.trim() ? ' hidden' : '') + '>Try a team task</button>' : '') + '</div></div>'
        + ui.progress(filtered)
        + '<div class="wh-tabs">' + tabs('results', 'Results') + tabs('lines', 'Workflows' + (filtered.length ? ' · ' + filtered.length : '')) + '</div>'
        + (results ? (error ? '<p role="status">Couldn’t read ' + esc(error) + '. ' + key('refresh', 'Retry') + '</p>' : '')
          + (recent || (error ? '' : '<p class="wh-empty">' + (loading ? 'Looking for results…' : 'Your results will appear here after your first job.') + '</p>'))
          + (list.length > shown ? key('more', 'Show more') : '')
          : lines || '<p class="wh-empty">Type a task above to set up your first workflow.</p>')
        + '<div class="wh-bar wh-foot">' + (results ? key('library', 'All files &amp; results ›') : key('timers', 'Manage schedules ›')) + key('refresh', 'Refresh') + '</div></section>';
    }
    function wire(body) {
      const { list, filtered, draft, aid, room } = rendered;
      const field = body.querySelector('#wh-request'), agent = body.querySelector('#wh-agent');
      if (reader && !field) {
        const r = reader.item, answer = body.querySelector('.wh-answer');
        body.querySelectorAll('.wh-files a[data-file]').forEach(a => {
          a.onclick = ev => Deliverables.handleOpenClick(ev, [r], preview, msg => notify(msg));
        });
        if (answer && r.agentId && typeof Chat !== 'undefined' && Chat.workspaceFileRefs && Chat.renderProse) {
          const files = Chat.workspaceFileRefs(r.agentId, null, r.run?.projectRoot || r.projectRoot || undefined);
          if (files) { answer.classList.add('wf-md'); Chat.renderProse(answer, output(r), { files }); }
        }
      }
      let team;
      if (field) {
        field.oninput = () => {
          if (draft.text !== field.value && draft.timed === false) delete draft.timed;
          draft.text = field.value; draft.aid = agent.value;
          body.querySelector('#wh-review').disabled = !draft.text.trim() || !agent.value;
          body.querySelector('#wh-hint').textContent = hint(draft);
          if (demo) body.querySelector('[data-wh="sample"]').hidden = !!draft.text.trim();
          const repeat = body.querySelector('#wh-timing');
          repeat.setAttribute('aria-pressed', timed(draft)); repeat.textContent = timed(draft) ? '✓ Repeat' : 'Repeat';
        };
        team = ui.bindTeam?.(body.querySelector('[data-work-team]'), field, () => ({ key: room, aid: agent.value }), null, draft);
        field.onkeydown = ev => {
          if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing) {
            ev.preventDefault(); if (!team?.review()) body.querySelector('#wh-review').click();
          }
        };
        agent.onchange = () => { draft.aid = agent.value; paint(); };
      }
      body.querySelectorAll('[data-wh]').forEach(b => { b.onclick = async () => {
        if (room !== roomKey() || !active()) return;
        const act = b.dataset.wh, i = +b.dataset.index, item = reader?.item;
        if (act === 'timing') {
          draft.timed = !timed(draft); field.oninput(); field.focus(); return;
        }
        if (act === 'review' && team?.review()) return;
        if (act === 'review') return ui.review(aid, draft.text.trim(), room, filtered, draft.timed);
        if (act === 'sample') {
          if (field.value.trim()) { field.select(); return; }
          delete draft.timed; field.value = team ? CrewJob.example : ui.sample;
          field.dispatchEvent(new Event('input', { bubbles: true })); field.focus(); team?.review(); return;
        }
        if (act === 'line' || act === 'progress') return ui.line(filtered[i]);
        if (act === 'advanced') return ui.advanced();
        if (act === 'refresh') return ui.refresh();
        if (act === 'timers') return ui.window('schedules');
        if (act === 'library') return ui.window('deliverables');
        if (act === 'files') return ui.files(item);
        if (act === 'repeat') return RepeatWork.open(item);
        if (act === 'chat') return ui.chat(item);
        if (act === 'details') return ui.job(item, () => reader?.item === item && roomKey() === room);
        if (act === 'copy') {
          try { await navigator.clipboard.writeText(output(item)); b.textContent = 'COPIED'; }
          catch (_) { notify('Select the result text to copy it.', 'warn'); }
          return;
        }
        if (act === 'read') reader = { item: list[i], room };
        if (act === 'back') reader = null;
        if (act === 'more') shown += 5;
        if (act === 'lines' || act === 'results') tab = act;
        paint();
        if (act === 'read' || act === 'back') ui.top();
      }; });
    }
    function reset() {
      clearPreview();
      seq++; loading = false; records = []; reader = rendered = null; error = ''; tab = 'results'; shown = 5;
    }
    return { html, wire, refresh, reset, current, roomKey, clearPreview };
  }
  return { create, rows, inRoom, reusable };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = WorkHome;
