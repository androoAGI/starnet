/* Room results. Show the same records as Files & reviews and confirmed chat replies. */
const WorkHome = (() => {
  'use strict';
  const compact = t => String(t || '').replace(/\s+/g, ' ').trim();
  const label = s => ({ pending: 'Needs review', delivered: 'Delivered', held: 'On hold', running: 'Working', interrupted: 'Interrupted', failed: 'Failed', stopped: 'Stopped', kept: 'Kept', produced: 'Result', chat: 'Reply' })[s] || s || 'Record';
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
    const belongs=id=>id===room.id || !!room.memberIds?.includes(id);
    if (row.jobId) return !!row.line && lines.some(l => l.key === row.line && (belongs(l.displayRoom || l.roomId) || l.route?.rooms?.some(belongs)));
    const home = streamRoom(row);
    return home ? belongs(home) : room.crewIds.includes(row.agentId);
  }
  // Only a unique, ready, exact match can skip building a new conveyor.
  function reusable(lines, aid, request, target) {
    const matches = lines.filter(l => {
      const t = target(l);
      return t && t.agent === aid && t.brief === request && !t.hands && !l.senderNames?.length;
    });
    return matches.length === 1 ? matches[0] : null;
  }
  // A checkpoint survives review. Only the final, confirmed job may expose its result.
  // The list API summarizes a validated checkpoint. The detail API also has its publication receipt.
  function checkpointStatus(j, detail=false) {
    if (j.status==='held' || j.unapproved || j.from?.unapproved || j.entryIssue || j.continuationIssue) return 'pending';
    const c=j.continuation;
    if (!c) return j.status;
    if (c.version!==1 || !Number.isSafeInteger(c.revision) || c.revision<1 || c.issue || c.phase==='held') return 'pending';
    if (['running','interrupted','stopped','failed','problem'].includes(j.status)) return j.status;
    if (c.phase!=='complete' || j.status!=='delivered' || j.outcome!=='delivered' || !j.endedAt || j.stop || j.error) return 'pending';
    if ((detail || c.publication) && c.publication?.state!=='confirmed') return 'pending';
    return 'delivered';
  }
  // The word a job has in every list of jobs (runoutcome.js jobLook). A checkpoint that is not confirmed needs a look.
  const word = j => (typeof RunOutcome !== 'undefined' ? RunOutcome : require('./runoutcome.js')).jobWord(j, checkpointStatus(j)==='pending');
  // Why an attempt has no result, in the words its own page uses. A stop somebody pressed needs no reason.
  function reason(j) {
    if (j.status==='stopped' && j.stop?.code!=='station_fault') return '';
    const said=j.hold?.why || j.stop?.why || j.error || '';
    return typeof StripModel !== 'undefined' && StripModel.plainWhy ? StripModel.plainWhy(said) : said;
  }
  // Keep workflow attempts, non-workflow files and chat replies together. The
  // job id joins a delivery to its actual attempt, even after a rename.
  function combined(records,jobs,lines) {
    const byJob = new Map();
    for (const row of records) if (row.jobId && !byJob.has(row.jobId)) byJob.set(row.jobId,row);
    const seen = new Set();
    const merged = [];
    for (const j of jobs || []) {
      if (!j?.id || seen.has(j.id)) continue;
      const line=lines.find(l=>l.key===j.line);
      const row=byJob.get(j.id);
      if (!line && !row && !/^wf_[a-f0-9]{24}$/.test(j.line)) continue;
      seen.add(j.id);
      const status=checkpointStatus(j);
      const delivered=status==='delivered';
      merged.push({jobId:j.id,line:j.line,heading:j.name || line?.name || row?.title || 'Earlier workflow',
        agentId:row?.agentId || j.stop?.agentId,status:delivered && row?.status || status,word:delivered && row?.status ? '' : word(j),createdAt:j.startedAt || row?.createdAt,
        attempt:true,output:delivered ? (j.continuation ? j.preview : row?.output || j.preview) : '',summary:delivered ? '' : reason(j)});
    }
    return merged.concat(records.filter(r=>!seen.has(r.jobId))).sort((a,b)=>+new Date(b.createdAt||0)-new Date(a.createdAt||0));
  }
  function create(ui) {
    const { esc, name, thumb, ago, getJSON, paint, active, demo, roster, notify } = ui;
    const drafts = new Map(), preview = {};
    let previewWidths;
    const clearPreview = () => { previewWidths?.disconnect(); if (typeof Deliverables !== 'undefined') Deliverables.revokePreview?.(preview); };
    let records = [], rooms = new Map(), error = '', loaded = false, seq = 0, reader, shown = 5;
    let rendered;
    let allRooms = false;
    const activeRoom = () => typeof RoomScope !== 'undefined' && RoomScope.activeRoomObj?.() || null;
    const scope = () => allRooms ? null : activeRoom();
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
      const read = async (url, k) => {
        const { status, j } = await getJSON(url);
        if (status !== 200 || !Array.isArray(j?.[k])) throw Error(k);
        return j[k];
      };
      const [lib, recent] = await Promise.allSettled([read('/api/deliverables', 'items'), read('/api/runs?agent=*&limit=100', 'runs')]);
      if (token !== seq || !active()) return;
      error = [lib.status === 'rejected' && 'Files & reviews', recent.status === 'rejected' && 'recent replies'].filter(Boolean).join(' and ');
      loaded = !error;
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
    const byline = r => [r.agentId && name(r.agentId), (demo && r.jobId ? 'Offline example · ' : '')+(r.word || label(r.status)),
      r.createdAt && ago(r.createdAt)].filter(Boolean).join(' · ');
    const plainTitle = t => (typeof Deliverables !== 'undefined' && Deliverables.plainLine ? Deliverables.plainLine(t) : compact(t));   // **bold** marks are not words
    const title = r => plainTitle(r.heading || (r.jobId && r.ask) || r.title || r.ask || 'Untitled result');
    const output = r => r.jobId ? ui.plain(r.output) : r.run?.deliveryText || r.output || '';
    const key = (action, text, cls = '') => '<button type="button" class="' + cls + '" data-wh="' + action + '">' + text + '</button>';
    const toolbar = html => '<div class="ws-strip wh-controls"><div class="ws-toolbar">'+html+'</div></div>';
    function excerpt(value) {
      const text=plainTitle(value);
      if (text.length<=140) return text;
      const prefix=Array.from(text.slice(0,160)).slice(0,137).join('');
      return prefix.replace(/\s+\S*$/, '').trimEnd()+'...';
    }
    function readHTML(r) {
      const body = output(r), files = r.files || [];
      const attachments = files.map((f, i) => {
        const title = esc(f.name || f.path || f.rel || 'File');
        if (!f.openUrl || typeof Deliverables === 'undefined') return '<div>' + title + ' · unavailable</div>';
        return '<div><a class="wf-link" data-file="' + i + '" href="' + esc(Deliverables.openHref(f)) + '" target="_blank" rel="noopener">Open ' + title + '</a></div>';
      }).join('');
      return '<section class="wh wh-reader" data-i="0">' + toolbar(key('back', '‹ Results') + '<strong>' + esc(byline(r)) + '</strong>')
        + '<h2>' + esc(title(r)) + '</h2>'
        + (body ? '<div class="wh-answer">' + esc(body) + '</div>' : '<p>' + esc(r.summary || (files.length ? 'See the attached files.' : 'No text saved for this result.')) + '</p>')
        + (files.length ? '<div class="wh-files">' + attachments + '<div class="deliverable-preview" data-preview aria-live="polite"></div></div>' : '')
        + '<div class="wf-row">' + (body ? key('copy', 'COPY TEXT', 'bb sm') : '')
        + (typeof RepeatWork !== 'undefined' && RepeatWork.eligible(r) ? key('repeat', 'TURN INTO WORKFLOW', 'bb sm') : '')
        + (r.jobId ? key('details', 'OPEN JOB', 'bb sm') : r.status === 'chat' ? key('chat', 'OPEN CHAT', 'bb sm') : '')
        + (files.length || (!r.jobId && r.status !== 'chat') ? key('files', r.status === 'pending' ? 'REVIEW IN FILES &amp; REVIEWS' : 'OPEN IN FILES &amp; REVIEWS', 'bb sm') : '') + '</div></section>';
    }

    function html(f) {
      clearPreview();
      const room = scope();
      const list = combined(records,ui.jobs?.(),f.lines).filter(r => inRoom(r,room,f.lines,streamRoom));
      if (reader && reader.room === roomKey() && inRoom(reader.item, room, f.lines, streamRoom)) return readHTML(reader.item);
      reader = null;

      const entry = (action, i, agent, heading, meta, preview) => '<button type="button" class="wh-entry" data-wh="' + action + '" data-index="' + i + '">'
        + (agent ? thumb(agent, 32, 40, 'wfw-av') : '<span>▤</span>') + '<span class="wh-col"><small>' + esc(meta) + '</small><strong>' + esc(heading) + '</strong>'
        + (preview ? '<span class="wh-excerpt">' + esc(excerpt(preview)) + '</span>' : '') + '</span><b aria-hidden="true">›</b></button>';

      const recent = list.slice(0, shown).map((r, i) => entry('read', i, r.agentId, title(r), byline(r), output(r) || r.summary || (r.files?.length ? 'View files' : ''))).join('');
      rendered = { list, room: roomKey() };
      return '<section class="wh">' + toolbar(key('workflows', '‹ Work') + '<strong>Results · '+esc(room?.name || 'All rooms')+'</strong>'
        + (activeRoom()?key('scope',allRooms?'This room':'All rooms'):'') + key('refresh', 'Refresh') + key('library','Files &amp; reviews ›'))
        + (ui.jobsError?.()?'<div role="status">Couldn’t update workflow history. '+key('refresh','Retry','bb sm')+'</div>':'')
        + (error ? '<p role="status">Couldn’t read ' + esc(error) + '. ' + key('refresh', 'Retry', 'bb sm') + '</p>' : '')
        + (recent || (error || ui.jobsError?.() ? '' : '<p class="wh-empty">' + (!loaded || ui.jobs && !ui.jobs() ? 'Looking for results…' : 'Your results will appear here after your first job.') + '</p>'))
        + (list.length > shown ? key('more', 'Show more', 'bb sm') : '')
        + '</section>';
    }
    function wire(body) {
      if (typeof StationUI !== 'undefined') StationUI.h?.ownLive?.(body, 'work-preview', clearPreview);   // closing WORK ends a preview still being fetched
      const { list, room } = rendered;
      if (!reader && typeof ResizeObserver!=='undefined') {
        const full = new WeakMap();
        previewWidths = new ResizeObserver(entries => {
          for (const {target} of entries) if (target.isConnected) RoomScope.fitLine(target,full.get(target));
        });
        body.querySelectorAll('.wh-excerpt').forEach(node=>{
          full.set(node,node.textContent);
          previewWidths.observe(node);
        });
      }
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
        if (act === 'scope') { allRooms=!allRooms; shown=5; paint(); return; }
        if (act === 'refresh') return ui.refresh();
        if (act === 'timers') return ui.window('schedules');
        if (act === 'library') return ui.window('deliverables');
        if (act === 'files') return ui.files(item);
        if (act === 'repeat') return RepeatWork.open(item);
        if (act === 'chat') return ui.chat(item);
        if (act === 'details') return ui.job(item, () => reader?.item === item && roomKey() === room);
        if (act === 'copy') return copy(output(item), b);
        if (act === 'read' && ui.result?.(list[i])) return;
        if (act === 'read' && list[i]?.attempt && ui.attempt) return ui.attempt(list[i].jobId);
        if (act === 'read') reader = { item: list[i], room };
        if (act === 'back') reader = null;
        if (act === 'more') shown += 5;

        paint();
        if (act === 'read' || act === 'back') ui.top();
      }; });
    }
    function reset(all=false) {
      allRooms=all;
      clearPreview();
      seq++; loaded = false; records = []; reader = rendered = null; error = ''; shown = 5;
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
  return { create, rows, checkpointStatus, word, combined, inRoom, reusable, copy };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = WorkHome;
