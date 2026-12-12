/* Room results. Show the same records as the Library and confirmed chat replies. */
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
    let records = [], rooms = new Map(), error = '', loading = false, seq = 0, reader, shown = 5;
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
      return '<section class="wh wh-reader" data-i="0"><div class="wh-bar">' + key('back', '‹ Results') + '<span>' + esc(byline(r)) + '</span></div>'
        + '<h2>' + esc(title(r)) + '</h2>'
        + (body ? '<div class="wh-answer">' + esc(body) + '</div>' : '<p>' + esc(r.summary || (files.length ? 'See the attached files.' : 'No text saved for this result.')) + '</p>')
        + (files.length ? '<div class="wh-files">' + attachments + '<div class="deliverable-preview" data-preview aria-live="polite"></div></div>' : '')
        + '<div class="wf-row">' + (body ? key('copy', 'COPY TEXT', 'bb sm') : '')
        + (typeof RepeatWork !== 'undefined' && RepeatWork.eligible(r) ? key('repeat', 'TURN INTO WORKFLOW', 'bb sm') : '')
        + (r.jobId ? key('details', 'OPEN JOB', 'bb sm') : r.status === 'chat' ? key('chat', 'OPEN CHAT', 'bb sm') : '')
        + (files.length || (!r.jobId && r.status !== 'chat') ? key('files', r.status === 'pending' ? 'REVIEW IN LIBRARY' : 'OPEN IN LIBRARY', 'bb sm') : '') + '</div></section>';
    }

    function html(f) {
      clearPreview();
      const room = scope(), filtered = f.lines.filter(l => !room || room.id === l.roomId);
      const list = records.filter(r => inRoom(r, room, filtered, streamRoom));
      if (reader && reader.room === roomKey() && inRoom(reader.item, room, filtered, streamRoom)) return readHTML(reader.item);
      reader = null;

      const entry = (action, i, agent, heading, meta, preview) => '<button type="button" class="wh-entry" data-wh="' + action + '" data-index="' + i + '">'
        + (agent ? thumb(agent, 32, 40, 'wfw-av') : '<span>▤</span>') + '<span class="wh-col"><small>' + esc(meta) + '</small><strong>' + esc(heading) + '</strong>'
        + (preview ? '<span>' + esc(compact(preview).slice(0, 140)) + '</span>' : '') + '</span><b aria-hidden="true">›</b></button>';

      const recent = list.slice(0, shown).map((r, i) => entry('read', i, r.agentId, title(r), byline(r), output(r) || r.summary || (r.files?.length ? 'View files' : ''))).join('');
      rendered = { list, room: roomKey() };
      return '<section class="wh"><div class="wh-bar">' + key('workflows', '‹ Workflows') + '<span>' + esc(room?.name || 'All rooms') + ' · Results</span></div>'
        + (error ? '<p role="status">Couldn’t read ' + esc(error) + '. ' + key('refresh', 'Retry') + '</p>' : '')
        + (recent || (error ? '' : '<p class="wh-empty">' + (loading ? 'Looking for results…' : 'Your results will appear here after your first job.') + '</p>'))
        + (list.length > shown ? key('more', 'Show more') : '')
        + '<div class="wh-bar wh-foot">' + key('library', 'All files &amp; results ›') + key('refresh', 'Refresh') + '</div></section>';
    }
    function wire(body) {
      const { list, room } = rendered;
      if (reader) {
        const r = reader.item, answer = body.querySelector('.wh-answer');
        body.querySelectorAll('.wh-files a[data-file]').forEach(a => {
          a.onclick = ev => Deliverables.handleOpenClick(ev, [r], preview, msg => notify(msg));
        });
        if (answer && r.agentId && typeof Chat !== 'undefined' && Chat.workspaceFileRefs && Chat.renderProse) {
          const files = Chat.workspaceFileRefs(r.agentId, null, r.run?.projectRoot || r.projectRoot || undefined);
          if (files) { answer.classList.add('wf-md'); Chat.renderProse(answer, output(r), { files }); }
        }
      }

      body.querySelectorAll('[data-wh]').forEach(b => { b.onclick = async () => {
        if (room !== roomKey() || !active()) return;
        const act = b.dataset.wh, i = +b.dataset.index, item = reader?.item;
        if (act === 'workflows') return WorkflowsWindow.openHome();
        if (act === 'refresh') return ui.refresh();
        if (act === 'timers') return ui.window('schedules');
        if (act === 'library') return ui.window('deliverables');
        if (act === 'files') return ui.files(item);
        if (act === 'repeat') return RepeatWork.open(item);
        if (act === 'chat') return ui.chat(item);
        if (act === 'details') return ui.job(item, () => reader?.item === item && roomKey() === room);
        if (act === 'copy') return copy(output(item), b);
        if (act === 'read' && ui.result?.(list[i])) return;
        if (act === 'read') reader = { item: list[i], room };
        if (act === 'back') reader = null;
        if (act === 'more') shown += 5;

        paint();
        if (act === 'read' || act === 'back') ui.top();
      }; });
    }
    function reset() {
      clearPreview();
      seq++; loading = false; records = []; reader = rendered = null; error = ''; shown = 5;
    }
    return { html, wire, refresh, reset, current, roomKey, clearPreview };
  }
  function copy(text, b) {
    if (!text) return;
    return U.copyText(text).then(ok => {
      if (ok) b.textContent = 'COPIED';
      else b.textContent = 'Select text to copy';
    });
  }
  return { create, rows, inRoom, reusable, copy };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = WorkHome;
