/* STARNET — windows/logbook.js : the LOGBOOK lane of the AGENT DOSSIER (extracted from stationui.js).
   NAV CONDENSE 2 (2026-08-04): the LOGBOOK is agent-scoped, so it lives where the agent lives — a
   section of the dossier instead of a SYSTEM-dock window. This file registers a DossierLane
   ((body)=>({sections,wire})); stationui's buildAgents mounts the section and runs wire() after its
   own console mount. The dossier's roster rail drives agent switching (this lane reads the live
   H.present/H.sel views on every rebuild), so the old rail-top roster switcher is gone. */
'use strict';
(() => {
  if (typeof StationUI === 'undefined' || !StationUI.h) return;
  const H = StationUI.h;
  const esc = H.esc, fmtRel = H.fmtRel;

  /* ============== LOGBOOK — the reviewable run-history + SLAG post-mortems (the durable record) ==============
     Two read-only surfaces the audit found were written-but-never-read: RUNS folds the append-only run-history
     logbook (GET /api/runs — every finished run's outcome/reason), and SLAG renders World.slagLog() — the
     unproductive-run post-mortems (cause + fix) that used to live only as a fading toast. (WIRING_AUDIT P7.) */
  const LB_REASON = { done: '✓ done', max_iters: '⟳ looped out', budget: 'over budget', cancelled: '⏹ cancelled', error: '✕ error', refusal: '⊘ refused', cut_short: '✂ cut short', clarifying: '? asked' };
  // A run's words as its chat shows them (TurnMerge.shownRows, the one rule): who spoke by name, every message whole, what the tools gave back
  // as one short line. The machine's own text in full, under the names of its roles, is no answer to "what happened here" (12-24).
  function transcriptHtml(turns, name) {
    const rows = [];
    for (const m of typeof TurnMerge !== 'undefined' ? TurnMerge.shownRows(turns) : turns) {
      if (m.role === 'tool') { const last = rows[rows.length - 1]; if (last && last.tools) last.tools++; else rows.push({ tools: 1 }); continue; }
      let text = String(m.typed != null ? m.typed : m.content || '');
      if (typeof TaskIntent !== 'undefined' && TaskIntent.strip) text = TaskIntent.strip(text);
      if (typeof Fork !== 'undefined' && Fork.stripMarkers) text = Fork.stripMarkers(text);
      if (text.trim()) rows.push({ who: m.station || m.role === 'system' ? 'STATION' : m.role === 'user' ? 'YOU' : name, text: text.trim() });
    }
    return rows.map(r => '<div class="mc-detail' + (r.tools ? ' dim">used ' + r.tools + ' tool' + (r.tools === 1 ? '' : 's') : '"><b>' + esc(r.who) + ':</b> <span class="lb-tx-say' + (r.who === name ? ' lb-tx-own' : '') + '">' + esc(r.text) + '</span>') + '</div>').join('');
  }
  function logbookLane(body) {
    const a = H.present[H.sel] || {};   // live core state via the h getters
    const agentId = a.id || 'agent';
    const nm = a.name || agentId;   // the LOGBOOK is agent-scoped — name it, don't imply a station-wide record
    // ONE dossier section, three stacked blocks (RUNS · SLAG · INSIGHTS) under the sub-header
    // vocabulary the SKILL LIBRARY uses. Each block keeps its OWN host (#lb-list / #lb-slag /
    // #lb-insights) so a mid-fetch agent switch can't write into a sibling's list.
    // Keep .sec-l just the jump label. The issue log is station-wide, unlike runs and insights.
    const heading = (icon, label, scope) => '<div class="sec">' +
      (typeof RailIcons !== 'undefined' ? RailIcons.svg(icon) : '') +
      '<span class="sec-l">' + label + '</span><span class="sec-r"></span><span class="rec-scope">' + esc(scope) + '</span></div>';
    const secLogbook =
      heading('clock', 'RUNS', nm) +
      '<div id="lb-list" class="mc-list"><span class="loading pulse">loading…</span></div>' +
      heading('flag', 'RUN ISSUES', 'Station') +
      '<div id="lb-slag" class="mc-list"><span class="loading pulse">loading…</span></div>' +
      heading('grid', 'INSIGHTS', nm) +
      '<div id="lb-insights" class="mc-list"><span class="loading pulse">loading…</span></div>';
    const sections = [
      { id: 'logbook', label: 'LOGBOOK', glyph: '▦', desc: 'Run history for ' + nm + ' — real work, dead-run post-mortems, and outcome insights.',
        build: (el => { el.innerHTML = secLogbook; }) }
    ];
    function wire() {
    const listEl = body.querySelector('#lb-list');
    function runRow(r) {
      const when = r.ts ? esc(fmtRel(new Date(r.ts).toISOString())) : '';
      // (typed-outcomes) the row's OUTCOME-aware reason: a provider-cut 'done' reads cut short, a row with no reason never "✓ done"
      const rk = typeof RunOutcome !== 'undefined' ? RunOutcome.reasonOf(r) : String(r.reason || 'error');
      const rl = LB_REASON[rk] || esc(rk);
      // why it failed stands in the row itself: the reason the station recorded, as the away card in COMMS says it
      const code = rk === 'error' && typeof RunOutcome !== 'undefined' ? RunOutcome.ofRow(r).failureCode : '';
      const how = rk !== 'error' ? rl : '✕ failed' + (code && !/^(run_failure|no_terminal_outcome|unknown)$/.test(code) ? ': ' + esc(code.replace(/_/g, ' ')) : '');
      const title = esc(TurnKinds.runName(r));
      const model = esc(r.model || '(unknown)');
      // H3.2: a run with a streamId can OPEN its transcript inline (the join the audit found was missing).
      const sid = r.streamId ? esc(String(r.streamId)) : '';
      const cls = sid ? 'mc-row lb-run-open' : 'mc-row';
      const attr = sid ? ' data-stream="' + sid + '" data-run="' + esc(String(r.runId || '')) + '"' : '';
      // explicit ▸ toggle button for the transcript (keyboard-reachable), plus the whole row stays clickable —
      // but the row handler ignores clicks made while selecting text (so you can copy a title without collapsing).
      const txBtn = sid ? ' <button type="button" class="bb xs lb-tx-btn" aria-expanded="false" title="show / hide this run\'s transcript">▸ transcript</button>' : '';
      // a delegated run names its lead and runId, so it can be matched to the runId the lead's team.dispatch reported.
      const delegated = r.delegatedBy ? ' · ↳ delegated by ' + esc(r.delegatedBy) + ' · run ' + esc(String(r.runId || '').slice(0, 8)) : '';
      return '<div class="' + cls + '"' + attr + '><div class="mc-top"><b>' + title + '</b> <span class="dim">' + when + '</span>' + txBtn + '</div>' +
        '<div class="mc-url dim">' + how + ' · ' + model + ' · ' + (r.turns || 0) + ' turn' + (r.turns === 1 ? '' : 's') + delegated + '</div>' +
        (sid ? '<div class="lb-tx" hidden></div>' : '') + '</div>';
    }
    function insightsHtml(j) {
      j = j || {};
      if (!j.totalRuns) return '<div class="fb-empty">Finish a run to see results.</div>';
      const ov = '<div class="mc-row"><div class="mc-top"><b>' + j.totalRuns + ' run' + (j.totalRuns === 1 ? '' : 's') + '</b></div>' +
        '<div class="mc-url dim">' + (j.successPct == null ? '—' : j.successPct + '% success') + (j.forgotten ? ' · ' + j.forgotten + ' from chats you deleted' : '') + (j.newest ? ' · of the newest ' + Number(j.newest) : '') + '</div></div>';
      const models = (j.byModel || []).slice(0, 8).map(m =>
        '<div class="mc-row"><div class="mc-top"><b>' + esc(m.model) + '</b> <span class="dim">' + m.runs + ' run' + (m.runs === 1 ? '' : 's') + '</span></div></div>').join('');
      // pretty-label the outcome enum with the same map RUNS uses (LB_REASON) instead of leaking raw keys.
      const reasons = Object.keys(j.byReason || {}).map(k => (LB_REASON[k] || esc(k)) + ' ' + j.byReason[k]).join(' · ');
      return ov + '<div class="mc-detail" style="margin:6px 0 2px;opacity:.7">BY MODEL</div>' + (models || '<div class="mc-detail dim">—</div>') +
        '<div class="mc-detail" style="margin:6px 0 2px;opacity:.7">OUTCOMES</div><div class="mc-detail dim">' + (reasons || '—') + '</div>';
    }
    function noSpendText(s) {
      return String(s || '')
        .replace(/\bspend\b/ig, 'run resources')
        .replace(/\bdollars?\b/ig, 'limits')
        .replace(/billed at full price every turn/ig, 'processed cold every turn')
        .replace(/~10× cheaper input/ig, 'more efficient input');
    }
    // the notice's own way out names the RECORD tab; here that is this page, or another agent's (the issue list is the whole station's)
    const wayOut = d => { const who = (H.present || []).find(p => p && p.id === d.agentId);
      return String(d.fix).replace(/^Open the agent’s RECORD tab/, d.agentId && d.agentId === agentId ? 'Open that run under RUNS above' : who ? 'Open ' + who.name + '’s RECORD tab' : 'Open the RECORD tab of the agent that ran it'); };
    function slagRow(d) {
      return '<div class="mc-row"><div class="mc-top"><b style="color:var(--bad)">⚠ ' + esc(noSpendText(d.title || 'unproductive run')) + '</b></div>' +
        '<div class="mc-url dim">' + esc(noSpendText(d.cause || '')) + '</div>' +
        (d.fix ? '<div class="mc-detail">→ ' + esc(noSpendText(wayOut(d))) + '</div>' : '') + '</div>';
    }
    // RUNS: the append-only run history (GET /api/runs), with each run's transcript lazy-expandable inline.
    // Each loader re-queries its host by id after the await so a panel closed mid-fetch is a safe no-op (mirrors
    // loadMemoryCore), and only ever writes its OWN section host — never a sibling's.
    // `quiet` = a run ended while the page was open: the list is read again without a word, and an unfolded list stays unfolded.
    // Only the newest read draws, only on the page it was asked for (another agent's RECORD is another host), and only what changed.
    async function loadRuns(quiet) {
      const host = body.querySelector('#lb-list'); if (!host) return;
      const seq = ++runsSeq;
      try {
        const j = await Harness.api.get('/api/runs?agent=' + encodeURIComponent(agentId) + '&limit=300');
        const h = body.querySelector('#lb-list'); if (h !== host || seq !== runsSeq) return;
        if (quiet && reading()) { runsLive.again(); return; }   // a transcript opened while this was on its way
        // the station's own housekeeping (suggested tasks, summaries) runs under the lead's id: never a reply the agent gave.
        // Not `internal`: that also marks scheduled runs and overnight work, which ARE this agent's (INSIGHTS counts them too).
        const runs = ((j && j.runs) || []).filter(r => r && !r.housekeeping).slice(0, 100), view = JSON.stringify(runs);
        if (quiet && view === runsView) return;
        runsView = view;
        const unfolded = !!h.querySelector('#lb-chat-fold[aria-expanded="true"]');
        const at = quiet ? document.activeElement : null, atRow = at && at.closest && h.contains(at) ? at.closest('.mc-row') : null, atFold = !!at && at.id === 'lb-chat-fold', atRun = atRow && atRow.dataset.run;
        // PRACTICAL FOLD: every chat message is a run, so an interactive station's history is mostly talk-only
        // rows that bury the record that matters (away/cron runs, failures, real work). A row is CHATTER when the
        // run ended fine with ZERO successful tool calls and ZERO artifacts — provable from the row's own recorded
        // fields (toolsOk / artifacts), never a guess. Chatter folds behind an honest count; work renders up front.
        // A DELEGATED run (delegatedBy: another agent's team.dispatch started it) is never chatter, even with no tools:
        // it is assigned work, and folding it made a real dispatch look like it never reached this agent (#57).
        const isChat = r => (typeof RunOutcome !== 'undefined' ? RunOutcome.ofRow(r).ok : r.reason === 'done') && !r.delegatedBy && !(r.toolsOk > 0) && !(r.artifacts && r.artifacts.length);
        const work = runs.filter(r => !isChat(r)), more = runs.length < 100 ? '' : '<div class="mc-detail dim">These are the newest 100 runs. INSIGHTS counts older ones too.</div>';
        const chatter = runs.filter(isChat);
        const foldLabel = open => (open ? '▾ ' : '▸ ') + chatter.length + ' CHAT-ONLY ' + (chatter.length === 1 ? 'REPLY' : 'REPLIES');
        h.innerHTML = runs.length
          ? (work.length ? work.map(runRow).join('')
              : '<div class="fb-empty">No task runs yet.</div>')
            + (chatter.length
              ? '<button type="button" class="bb sm" id="lb-chat-fold" aria-controls="lb-chat-rows" aria-expanded="false" title="Replies with no tools or files">' + foldLabel(false) + '</button>'
                + '<div id="lb-chat-rows" hidden>' + chatter.map(runRow).join('') + '</div>'
              : '') + more
          : '<div class="fb-empty">No runs yet.</div>';
        const fold = h.querySelector('#lb-chat-fold');
        const setFold = open => {
          const rowsEl = h.querySelector('#lb-chat-rows'); if (!rowsEl) return;
          rowsEl.hidden = !open;
          fold.setAttribute('aria-expanded', String(open));
          fold.textContent = foldLabel(open);
        };
        if (fold) fold.addEventListener('click', () => setFold(fold.getAttribute('aria-expanded') !== 'true'));
        if (fold && unfolded) setFold(true);
        if (atFold && fold) fold.focus({ preventScroll: true });
        else if (atRun) Array.from(h.querySelectorAll('.lb-run-open')).find(r => r.dataset.run === atRun)?.querySelector('.lb-tx-btn')?.focus({ preventScroll: true });
        // H3.2: a run opens its durable transcript (GET /api/transcript?stream=&runId=) inline — toggle + lazy-load. Its own words: without
        // the runId every run of a chat opened the chat's last 50 messages (12-24).
        const toggleTx = async (row) => {
          const tx = row.querySelector('.lb-tx'); if (!tx) return;
          const btn = row.querySelector('.lb-tx-btn');
          if (!tx.hidden) { tx.hidden = true; row.classList.remove('tx-open'); if (btn) { btn.setAttribute('aria-expanded', 'false'); btn.textContent = '▸ transcript'; } return; }
          tx.hidden = false; row.classList.add('tx-open'); if (btn) { btn.setAttribute('aria-expanded', 'true'); btn.textContent = '▾ transcript'; }
          if (tx.dataset.loaded) return;
          tx.innerHTML = '<div class="mc-detail"><span class="loading">loading transcript…</span></div>';
          try {
            const t = await Harness.api.get('/api/transcript?stream=' + encodeURIComponent(row.dataset.stream) + '&agent=' + encodeURIComponent(agentId) + '&runId=' + encodeURIComponent(row.dataset.run) + '&limit=500');
            const turns = (t && t.turns) || [];
            tx.innerHTML = transcriptHtml(turns, nm) || '<div class="mc-detail">no transcript recorded for this run.</div>';
            // an agent's answer reads as in COMMS: its one renderer (escape-first) draws it, as TO REVIEW and the job view do
            if (typeof Chat !== 'undefined' && Chat.renderProse) tx.querySelectorAll('.lb-tx-own').forEach(n => { n.classList.add('wf-md'); Chat.renderProse(n, n.textContent, { files: false }); });
            tx.dataset.loaded = '1';
          } catch (_) { tx.innerHTML = '<div class="mc-detail">could not load transcript.</div>'; }
        };
        h.querySelectorAll('.lb-run-open').forEach(row => {
          row.addEventListener('click', ev => {
            if (ev.target.closest('.lb-tx-btn')) return;                 // the button owns its own click (below)
            if (ev.target.closest('.lb-tx')) return;                     // clicks inside an open transcript don't collapse it
            const selTxt = (window.getSelection && window.getSelection().toString()) || '';
            if (selTxt.trim()) return;                                   // dragging to SELECT text must not toggle
            toggleTx(row);
          });
          const btn = row.querySelector('.lb-tx-btn');
          if (btn) btn.addEventListener('click', ev => { ev.stopPropagation(); toggleTx(row); });
        });
      } catch (_) { const h = body.querySelector('#lb-list'); if (h === host && seq === runsSeq && (!quiet || !runsView)) { runsView = h.textContent = ''; H.sayUnread(h, 'Past runs could not be read.', () => loadRuns()); } }
    }
    // SLAG: the unproductive-run post-mortems (World.slagLog), synchronous — no fetch, just the live ring.
    function loadSlag() {
      const host = body.querySelector('#lb-slag'); if (!host) return;
      let slag = [];
      try { if (typeof World !== 'undefined' && World.slagLog) slag = World.slagLog().slice().reverse(); } catch (_) {}
      const html = slag.length ? slag.map(slagRow).join('') : '<div class="fb-empty">No issues reported.</div>';
      if (html !== slagHtml) host.innerHTML = slagHtml = html;
    }
    // INSIGHTS: aggregate outcomes folded from the run history (GET /api/insights). H3.3.
    async function loadInsights(quiet) {
      const host = body.querySelector('#lb-insights'); if (!host) return;
      const seq = ++insightsSeq;
      try {
        const j = await Harness.api.get('/api/insights?agent=' + encodeURIComponent(agentId) + '&internal=0');
        const h = body.querySelector('#lb-insights'), html = insightsHtml(j);
        if (h === host && seq === insightsSeq && html !== insightsShown) h.innerHTML = insightsShown = html;
      } catch (_) { const h = body.querySelector('#lb-insights'); if (h === host && seq === insightsSeq && (!quiet || !insightsShown)) { insightsShown = h.textContent = ''; H.sayUnread(h, 'Insights could not be read.', () => loadInsights()); } }
    }
    // all three hosts exist up-front in the one section, so load each once — no tab gating.
    // LEFT OPEN, RECORD FOLLOWS THE WORK (0.17 live look, 2026-12-22): it kept the run count it was opened with. A run that ends is
    // read again; a transcript being read (or text being selected) stays and the list waits for it, the counts do not.
    let runsSeq = 0, insightsSeq = 0, runsView = '', slagHtml = '', insightsShown = '', runsLive = { again() {} };
    const reading = () => !!body.querySelector('#lb-list .tx-open') || U.selecting(listEl);
    loadRuns(); loadSlag(); loadInsights();
    if (listEl && typeof U !== 'undefined' && U.follow) {
      runsLive = U.follow(listEl, ['agent.run.end'], () => loadRuns(true), reading);
      const counts = U.follow(listEl, ['agent.run.end'], () => { loadSlag(); loadInsights(true); }, () => ['#lb-slag', '#lb-insights'].some(s => U.selecting(body.querySelector(s))));
      if (H.ownLive) H.ownLive(body, 'record-live', () => { runsLive.stop(); counts.stop(); });
    }
    }

    return { sections, wire };
  }

  window.DossierLanes = window.DossierLanes || [];
  window.DossierLanes.push(logbookLane);
})();
