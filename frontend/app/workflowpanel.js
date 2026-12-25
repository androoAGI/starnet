/* STARNET — workflowpanel.js : the DOCKED WORKFLOW PANEL of REFIT (2026-09-22, Andrew's rulings).

   One card for the whole line, docked to the side of build mode — NOT a modal. The floor stays visible
   and interactive: clicking the INBOX, any BAY or a LOOP/JOINER/MERGER/SPLITTER gate of a line (or the
   OUTBOX) opens THIS panel with that part selected; selecting a part here highlights and pans to it on
   the floor. The card and the floor are two views of one line.

   It replaced the two modal flow cards (openFlowCard for the INBOX/gates, openStepCard for the BAY) and
   keeps every capability they had, reorganized — never removed (project law: simplify = organization):
   line name · trigger zone (schedule picker + create + existing routines + channels) · LINE BUDGET ·
   loop/joiner gate config · agent picker + recruit + assign-by-id · the brief · compute check / ⊕ ADD A
   WORKSTATION · the line facts.

   TRUTH: every sentence, badge and count reads the compiled plan (WorkflowLine, fed by build.js's valPlan —
   the same compile the sidecar routes by) or a server answer (GET /api/cron, /api/channels/status, the
   step-test session). Tests are REAL runs (POST /api/routing/steptest, see the STEPTEST contract); the
   panel feature-detects that route and keeps the whole-line sample button when it is absent.

   build.js owns the floor and hands this module a HOST (see Build's `wfHost`): station, plan, camera,
   flash/sfx, the sample seam, the plan gate. This file owns only its own DOM. */
'use strict';

const WorkflowPanel = (() => {
  let H = null, el = null;
  const S = {
    lineKey: null, lone: null, sel: null, view: 'edit', insertAt: null,
    seam: null, trying: {}, tryErr: {}, session: null, sessionErr: null, pollTimer: 0, pollFor: null,
    hop: null, handoff: null, handoffFor: null, busy: false,
    unread: null,   // the four facts the INBOX card reads, until each has answered once (startsReading)
    cron: null, chans: null, trgOpen: false, trgDock: null, drafts: {}, testJob: {}, testMode: null,   // testMode: the TEST view's last-picked mode
    projects: null, projectMsg: null,   // GET /api/projects answer (trusted folders for the INBOX working-folder pick)
    lt: null, ltSig: null, ltForm: null, ltMsg: null, ltReveal: null, ltTimer: 0, ltReadError: '',   // live line triggers + the once-only webhook key
    note: null,   // the panel's own answer line ({ t, bad, at, ts }): said under the control that was clicked (note / placeNote)
  };
  const WL = () => (typeof WorkflowLine !== 'undefined' ? WorkflowLine : null);
  const esc = s => (H && H.esc ? H.esc(s) : (typeof U !== 'undefined' ? U : require('../js/util.js')).esc(s));
  const $ = q => (el ? el.querySelector(q) : null);
  const $$ = q => (el ? Array.prototype.slice.call(el.querySelectorAll(q)) : []);
  const api = (path, method, body) => fetch(H.api(path), method ? { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}) } : { cache: 'no-store' })
    .then(r => r.json().catch(() => null).then(j => ({ status: r.status, j })));

  /* ---------- tests: real step-test answers, remembered per station (a per-viewer convenience) ---------- */
  const TKEY = station => 'starnet.refit.wftests.' + station;
  let tests = null, stationKey;
  const currentTests=new WeakMap();
  // The Inbox text outlives a reload, as it did in 0.16.0. A pasted key is left out of the save. No schedule takes it by itself: the
  // schedule form copies it on "Use Inbox text".
  function readTests(station) {
    try { const o = JSON.parse(localStorage.getItem(TKEY(station)) || '{}'); return (o && typeof o === 'object') ? o : {}; } catch (e) { return {}; }
  }
  function savedJobs(o) {
    const jobs = {}, from = o.__jobs && typeof o.__jobs === 'object' ? o.__jobs : {};
    for (const line in from) if (typeof from[line] === 'string' && from[line]) jobs[line] = from[line];
    return jobs;
  }
  const inboxFor=(station,line)=>(station===stationKey ? S.testJob : savedJobs(readTests(station)))[line]||'';
  // A stored test may be read as history. Only successful tests of the
  // current inputs and exact upstream assignments can feed a paid test.
  function basis(f,pid){
    const ids=f.order.slice(0,f.order.indexOf(pid)+1);
    return JSON.stringify([S.lineKey,S.testJob[S.lineKey]||'',ids.map(id=>{
      const p=prop(id);
      return [id,p?.agentId,p?.role,p?.brief,p?.hands,WL().neighbours(f,id)?.prev];
    })]);
  }
  function stepInput(f,id) {
    const rows={};
    for(const pid of f.order){
      const t=testOf(pid);
      if(t && currentTests.get(t)===basis(f,pid))rows[pid]=t;
    }
    return WL().testInputFor(f,id,rows,(S.testJob[S.lineKey]||'').trim());
  }
  function loadTests() {
    stationKey=H.stationKey();
    tests = readTests(stationKey);
    S.testJob = savedJobs(tests);
    testsHeld = JSON.stringify(tests);
  }
  /* Two windows keep their tests in one place. A window writes only what changed in it since it last read or wrote there (testsHeld),
     and takes over what the other one wrote, so neither puts old words back. */
  let testsHeld = '{}';
  function carry(to, now, was) {
    for (const k of new Set([...Object.keys(now), ...Object.keys(was)])) {
      if (k === '__jobs' || JSON.stringify(now[k]) === JSON.stringify(was[k])) continue;
      if (k in now) to[k] = now[k]; else delete to[k];
    }
  }
  function storedElsewhere(e) {
    if (!tests || e.key !== TKEY(stationKey)) return;
    const now = readTests(stationKey), was = JSON.parse(testsHeld), box = $('#wf-send-in');
    carry(tests, now, was); carry(S.testJob, savedJobs(now), savedJobs(was));
    testsHeld = JSON.stringify(now);
    if (box) box.value = S.testJob[S.lineKey] || '';
    if (el) paintAll();
  }
  if (typeof addEventListener === 'function') addEventListener('storage', storedElsewhere);
  function saveTests() {
    const cut = typeof Workstreams !== 'undefined' && Workstreams.cutKeys ? Workstreams.cutKeys : String;
    tests.__jobs = {};
    for (const line in S.testJob) if (S.testJob[line]) tests.__jobs[line] = cut(S.testJob[line]);
    // a step's test keeps the text it was given, so a key pasted there is left out of the save as well
    try {
      const mine = JSON.stringify(tests, (k, v) => k === 'input' && typeof v === 'string' ? cut(v) : v), there = localStorage.getItem(TKEY(stationKey));
      const now = JSON.parse(mine), was = there ? JSON.parse(testsHeld) : {}, all = readTests(stationKey);
      all.__jobs = savedJobs(all);
      carry(all, now, was); carry(all.__jobs, now.__jobs, savedJobs(was));
      localStorage.setItem(TKEY(stationKey), JSON.stringify(all));
      testsHeld = mine;
    } catch (e) {}
  }
  const testOf = pid => (tests && pid && tests[pid] && typeof tests[pid] === 'object' && pid !== '__jobs') ? tests[pid] : null;
  function testsMap() { const o = {}; for (const k in (tests || {})) if (k !== '__jobs') o[k] = tests[k]; return o; }

  /* ---------- the line under the panel ---------- */
  function comp() {
    const comps = H.comps() || [];
    return comps.find(c => c.key === S.lineKey) || null;
  }
  function flow() {
    const c = comp(), W = WL();
    if (!W || !c) return null;
    const g = H.geo();
    return W.lineFlow(H.plan(), c, typeof Pipeline !== 'undefined' ? Pipeline : null, g ? g.props : []);
  }
  const prop = id => (id && H.station().propById(id)) || null;
  const nameOf = aid => H.agentLabel(aid);
  /* an agent is shown by its SKIN — the same body the floor draws (AgentPortraits.thumbHTML: crisp, cached per skin
     + size + device scale, a neutral silhouette while a skin loads). An id the roster does not know gets the
     silhouette, never a guessed skin. */
  const agentOf = aid => (aid && (H.agents() || []).find(a => a && a.id === aid)) || null;
  // crew membership for readiness: an id not on the roster still RUNS, on the station's default identity. An unread
  // (empty) roster says nothing, so the whole crew is never flagged just because the list has not loaded yet.
  const isCrew = aid => { const list = H.agents() || []; return !list.length || list.some(a => a && a.id === aid); };
  // the belt INTO an escalation column says when that lane is taken — never "on DONE" (station.layout audit 2026-09-28)
  const escCarry = e => !e.live ? 'never: no pass condition' : 'if still ' + (e.when === 'approved' ? 'not approved' : 'unmet') + ' after ' + (e.max || 5);
  const thumb = (aid, w, h, cls) => (typeof AgentPortraits !== 'undefined' && AgentPortraits.thumbHTML) ? AgentPortraits.thumbHTML(agentOf(aid), w, h, cls) : '';
  const lineName = () => { const c = comp(); return c ? H.lineNameOf(c) : null; };
  function dockLabel(f, pid) {
    const d = f && f.docks[pid]; if (!d) { const p = prop(pid); return p ? (p.label || p.role || 'STEP') : 'STEP'; }
    const i = f.order.indexOf(pid);
    return ((prop(pid) || {}).label || d.role || 'STEP ' + (i + 1)) + (d.agentId ? ' · ' + nameOf(d.agentId) : '');
  }
  // (multi-bay) the ENTRY DOCKS themselves — a routine that fires at one bay of a multi-dock agent is judged by its bay
  const entryDocks = f => { const W = WL(); return W ? W.entryDocksOf(f) : []; };

  // what starts this line — composed by WorkflowLine.lineStarts, the ONE reader the lead's station.layout shares
  function triggers(f) {
    const W = WL();
    if (!W || !f) return { schedules: [], channels: [], routines: [], chanRows: [], events: [], offSchedules: [] };
    return W.lineStarts(f, { lt: S.lt, lineKey: S.lineKey, cron: S.cron, chans: S.chans, agents: H.agents(), human: H.human });
  }
  /* THE FIRST READ (0.17 hold): every answer drew its rows above the keys of the next start, so a press landed on another key than the one
     aimed at. Until all four have answered once the INBOX card keeps the place of its automatic starts, and they come together. A failed
     read counts as an answer, and one that never comes holds them back for a few seconds only. */
  const READ_MS = 4000;
  const startsReading = () => !!S.unread && S.unread.size > 0;
  function refreshServerFacts() {
    const panel = el;
    if (!S.unread) {
      S.unread = new Set(['cron', 'chans', 'projects', 'lt']);
      setTimeout(() => { if (startsReading()) { S.unread.clear(); paint(); } }, READ_MS);
    }
    const came = k => S.unread.delete(k);
    api('/api/cron').catch(() => null).then(r => {
      came('cron');
      if (panel !== el) return;
      if (r?.status === 200 && Array.isArray(r.j?.jobs)) S.cron = r.j;
      paint(false);
    });
    api('/api/channels/status').then(r => { came('chans'); if (r.j && typeof r.j === 'object' && r.status === 200) S.chans = r.j; paint(); }).catch(() => { if (came('chans')) paint(); });
    api('/api/projects').then(r => {
      came('projects');
      S.projects = (r.status === 200 && r.j && Array.isArray(r.j.projects)) ? { rows: r.j.projects.filter(x => x && x.blessed === true) } : { err: 'Could not load trusted projects.' };
      paint();
    }).catch(() => { came('projects'); S.projects = { err: 'Could not load trusted projects.' }; paint(); });
    ltRefresh().then(() => { if (came('lt')) paint(); });
    H.pollFeed().then(() => paint(), () => {});   // the floor-wide FEED truth, re-asked now (never a 60 s-stale NO FEED)
  }
  function probeSeam() {
    if (S.seam !== null) return;
    S.seam = 'probing';
    api('/api/routing/steptest').then(r => {
      S.seam = !!(r && r.status !== 404 && r.status !== 405 && r.j && r.j.ok === true);
      const s = S.seam && r.j.session;
      if (s && s.lineId === S.lineKey && !s.single && WL().isLive(s)) { S.session = s; S.view = 'test'; poll(); }
      paint();
    }).catch(() => { S.seam = false; paint(); });
  }

  /* ---------- open / close / select ---------- */
  function open(host, propId, opts) {
    H = host;
    const p = prop(propId); if (!p) return;
    if (!tests || stationKey!==H.stationKey()) loadTests();
    const c = H.lineOfProp(propId);
    const newLine = !el || (c ? c.key : null) !== S.lineKey || (!c && S.lone !== propId);
    if (newLine) H.resetPreview?.();   // captions belong to the previous line
    S.lineKey = c ? c.key : null; S.lone = c ? null : propId;
    S.sel = propId; S.insertAt = null;
    if (!el) mount();
    else setOverview(false);
    if (opts?.fromFloor && !(S.session && WL()?.isLive(S.session))) S.view = 'edit';
    if (newLine) { S.drafts = {}; S.trgOpen = false; S.trgMsg = null; S.ltForm = null; S.ltMsg = null; S.ltReveal = null; S.hop = null; if (!S.session || S.session.lineId !== S.lineKey) S.view = 'edit'; refreshServerFacts(); refreshToday(); }
    if (!todayTimer) todayTimer = setInterval(() => { if (el) paintToday(); }, 60000);
    probeSeam();
    // line triggers change on their own (a file lands, a webhook is called): re-read them while the INBOX is open
    if (!S.ltTimer) S.ltTimer = setInterval(() => { const sp = el && S.sel ? prop(S.sel) : null; if (sp && sp.t === 'intake') ltRefresh(); }, 5000);
    paint(true);
    if (newLine) { const sc = $('#wf-scroll'), bd = $('#wf-body'); if (bd) bd.style.minHeight = ''; if (sc) sc.scrollTop = 0; } else toCard();
    H.highlight(propId);
    // the panel may have just docked over the line: a newly shown line is framed in the visible floor; a part
    // picked in the panel is centred; a floor click leaves the camera alone unless the part went under the panel
    if (newLine && S.lineKey) H.frameLine(S.lineKey);
    else H.focusProp(propId, !!(opts && opts.fromFloor));
  }
  function mount() {
    el = document.createElement('aside');
    el.className = 'wf-panel';
    el.setAttribute('role', 'region');
    el.setAttribute('aria-label', 'Workflow');
    el.innerHTML = '<header class="wf-head" id="wf-head"></header>'
      + '<div class="wf-workspace"><div class="wf-strip-wrap" id="wf-map">'
      + '<div id="wf-overview"></div><nav id="wf-routing" aria-label="Routing controls"></nav>'
      + '<div class="wf-strip" id="wf-strip"></div></div>'
      + '<div class="wf-scroll" id="wf-scroll"><div class="wf-ins" id="wf-ins"></div>'
      + '<div class="wf-body" id="wf-body"></div></div></div><footer class="wf-foot" id="wf-foot"></footer>';
    H.root().appendChild(el);
    if (typeof ResizeObserver !== 'undefined') {
      el._routeObserver = new ResizeObserver(() => {
        if (el?.classList.contains('show-route')) fitRoute(flow());
      });
      el._routeObserver.observe(el);
    }
    el.addEventListener('keydown', e => { if (e.key === 'Escape' && !/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) { e.stopPropagation(); close(); } });
    el.addEventListener('input', e => { const t = e.target; if (t && t.dataset && t.dataset.keep) { t.dataset.typed = '1'; S.drafts[t.dataset.keep] = t.value; } }, true);
    H.panelShown(true);   // the Build Library steps aside so the floor is not squeezed between two panels
  }
  function close() {
    if (!el) return;
    S.closing = true;
    try { saveOpenFields(); } finally { S.closing = false; }
    stopPoll();
    if (todayTimer) { clearInterval(todayTimer); todayTimer = 0; }
    if (S.ltTimer) { clearInterval(S.ltTimer); S.ltTimer = 0; }
    S.ltReveal = null; S.ltForm = null;   // a key shown once is gone once the panel closes
    /* A REFUSAL SAID AS THE PANEL CLOSES IS NEVER LOST (wave-2 repair, conveyor-ui-12): ✕, DONE or BUILD pressed with the mouse blur a
       name field on mousedown — its save is refused and said in the panel — and the click then closes the panel before anyone could
       read it. A refusal that young is said again by the floor's tip; one that had its time on screen is not repeated. */
    const last = S.note;
    if (last && last.bad && Date.now() - last.ts < NOTE_FRESH_MS) H.flashTip(last.t, false);
    S.note = null; clearTimeout(noteTimer);
    el._routeObserver?.disconnect();
    el.remove(); el = null;
    S.sel = null; S.lineKey = null; S.lone = null;
    H.highlight(null); H.pausedMarker(null);
    H.panelShown(false);   // the Build Library comes back as it was — unless the Commander reopened it meanwhile
  }
  const isOpen = () => !!el;
  // the floor's click lands here while the panel is open: the same part, selected in the card
  function selectFromFloor(propId) { if (el && H) open(H, propId, { fromFloor: true }); }
  function select(propId) {
    if (!el || !H) return;
    saveOpenFields();
    setOverview(false);
    S.sel = propId; S.insertAt = null; S.view = 'edit';
    paint(true);
    toCard();
    H.highlight(propId); H.focusProp(propId);
  }
  // The line and the current form have independent scroll positions. Switching
  // the view never rebuilds the form or discards an in-progress schedule.
  function setOverview(on) {
    const toggle = $('#wf-overview-key');
    if (!toggle) return;
    el.classList.toggle('show-route', on);
    toggle.setAttribute('aria-expanded', String(on));
    toggle.textContent = on ? 'Back' : 'Overview';
    if (on) $('#wf-map').scrollTop = 0;
    else el.classList.remove('stack-route');
  }
  // Measure the rendered route (including long names and parallel groups).
  // When the diagram won't fit, use the same connected list as the editor.
  function fitRoute(f) {
    const map = $('#wf-map'), strip = $('#wf-strip');
    strip.querySelector('.wf-arcs')?.remove();
    el.classList.remove('stack-route');
    const stack = map.clientWidth < 510 || strip.scrollWidth > map.clientWidth;
    el.classList.toggle('stack-route', stack);
    if (!stack) drawArcs(strip, f);
  }
  function toCard() {
    setOverview(false);
    const sc = $('#wf-scroll');
    if (sc) sc.scrollTop = 0;
    revealNode();
  }
  function revealNode() {
    const map = $('#wf-map'), sel = map && map.querySelector('.wf-node.sel');
    if (!sel || !map.clientHeight || el.classList.contains('show-route')) return;
    const r = sel.getBoundingClientRect(), b = map.getBoundingClientRect();
    const dy = r.top < b.top ? r.top - b.top - 6 : r.bottom > b.bottom ? r.bottom - b.bottom + 6 : 0;
    if (dy) map.scrollTop += dy * map.offsetHeight / b.height;
  }
  // called by build.js after every plan recompile (and on edits) — the card follows the floor
  function refresh() {
    if (!el || !H) return;
    // the selected part may have moved lines (a belt connected it) or been deleted
    if (S.sel && !prop(S.sel)) {   // an UNDO / delete took the selected part: stay on its line if the line survives
      const c0 = comp();
      const next = c0 && ((c0.intakes || [])[0] || ((c0.bays || [])[0] || {}).propId);
      if (!next) { close(); return; }
      S.sel = next; H.highlight(next, false); paint(true); return;   // lit, never picked: a held Delete key would take the INBOX next
    }
    const c = S.sel ? H.lineOfProp(S.sel) : null;
    if (c && c.key !== S.lineKey) { S.lineKey = c.key; S.lone = null; }
    else if (!c && S.lineKey && !comp()) { S.lineKey = null; S.lone = S.sel; }
    paint(false);
  }

  /* ---------- painting ---------- */
  const typing = () => { const a = document.activeElement; return !!(a && el && el.contains(a) && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)); };
  // a draft is only what the Commander TYPED: a field painted empty (e.g. before the INBOX had a test job) must
  // never be remembered as an empty draft and later clobber the real default it now has
  function keepDrafts() { for (const n of $$('[data-keep]')) if (n.dataset.typed === '1') S.drafts[n.dataset.keep] = n.value; }
  function paint(force) {
    if (!el || !H) return;
    // A field saves on blur, between pressing the next button and its click.
    // Defer external refreshes so they cannot replace that button mid-click.
    if (!force && el.querySelector('button:active,summary:active')) {
      if (!el._pendingPaint) {
        const host = el;
        host._pendingPaint = requestAnimationFrame(() => {
          host._pendingPaint = 0;
          if (el === host) paint(false);
        });
      }
      return;
    }
    paintAll(force);
    if (S.revealUntil && Date.now() < S.revealUntil) scrollToStarts();
  }
  /* ⊕ MAKE IT AUTOMATIC (org P15, 2026-10-14): WORKFLOWS' door lands on this INBOX's 'Or start it automatically' — the one
     place a line's starts are made (no second trigger editor). It stays in view through the first repaints the open sets off
     (server facts, TODAY) for a moment, then the Commander's own scrolling owns the view again.
     (live walk 10-14: the section landed at the scroll's top edge — UNDER the pinned line map, which is sticky at top:0, so
     'Or start it automatically' and its 'A schedule' row were hidden. The section now lands just below the map's bottom.) */
  const STARTS_GAP = 8;   // visual px between the pinned map's bottom edge and the section's heading
  function startsScrollBy(secTop, scTop, mapH, z) { return (secTop - scTop - (mapH > 0 ? mapH + STARTS_GAP : 0)) / (z || 1); }
  function scrollToStarts(target) {
    const sc = $('#wf-scroll'), sec = target || $('#wf-starts'), map = $('#wf-map');
    if (!sc || !sec) return false;
    // the map covers the scroll's top only while it is actually sticky (.pin on a one-row diagram, and not on a short panel)
    const pinned = !!(map && typeof getComputedStyle === 'function' && getComputedStyle(map).position === 'sticky');
    // rects are VISUAL px, scrollTop is ZOOMED px (the uiZoom law): divide once
    const z = (typeof U !== 'undefined' && U.uiZoom) ? (U.uiZoom() || 1) : 1;
    sc.scrollTop += startsScrollBy(sec.getBoundingClientRect().top, sc.getBoundingClientRect().top, pinned ? map.getBoundingClientRect().height : 0, z);
    return true;
  }
  function revealStarts() {
    S.revealUntil = Date.now() + 1500;
    return scrollToStarts();
  }
  // The station checks a scheduled workflow in its own file, so what this window changed (brought it back, made it) goes there first.
  // '' once it is there, else what to say: without it the station would answer that this workflow is not on it any more.
  async function floorUnsaved() {
    const held = 'The station could not save your latest changes yet, so nothing was scheduled. Try again in a moment.';
    if (typeof CloudSave === 'undefined' || !CloudSave.flushForUpdate) return '';
    // on a busy station a run that starts or ends queues a newer save while this one is out: that one goes too, before it counts as not saved
    try { for (let i = 0, end = Date.now() + 3000; i < 3 && (!i || Date.now() < end); i++) if ((await CloudSave.flushForUpdate())?.ok) return ''; } catch (_) { return held; }
    return held;
  }
  // The physical Inbox and Build use one scheduler contract. The caller owns its
  // UI state so opening a schedule never mounts, freezes or edits the floor.
  async function saveLineSchedule(api, { name, prompt, schedule, agentId, dockId, tz, meta }) {
    const unknown = 'Could not confirm the save. Check Schedules before retrying.';
    try {
      const held = await floorUnsaved();
      if (held) return { error: held };
      const { status, j: r } = await api('/api/cron', 'POST', { name, prompt, schedule, agentId, dockId, tz, meta, runsLine: true, arm: true });
      if (r?.error) return { error: r.error };
      if (r?.declined) return { error: r.message || 'A schedule with this name was deleted. Change its name before trying again.' };
      if (r?.duplicate) return { error: 'This schedule already exists. Open Schedules to change it.' };
      if (status !== 200 || !r?.ok || !r.job?.id) return { error: unknown };
      const rb = await api('/api/cron');
      const cur = rb.j, saved = Array.isArray(cur?.jobs) && cur.jobs.find(x => x.id === r.job.id);
      if (rb.status !== 200 || !saved || cur.degraded || saved.agentId !== agentId ||
          saved.dockId !== dockId || saved.runsLine !== true || saved.prompt !== prompt) return { error: unknown };
      return { saved, cur, r };
    } catch (_) { return { error: unknown }; }
  }
  function paintAll(force) {
    const f = flow();
    if (S.view === 'test') S.insertAt = null;
    paintHead(f);
    paintStrip(f);
    paintFoot(f);
    if (force || !typing()) { keepDrafts(); paintBody(f); }
    else paintLive(f);
    if (S.session && S.session.state === 'paused') {
      const h = S.session.hops[S.session.paused.afterHop];
      H.pausedMarker(h ? { agentId: h.agentId, dockId: h.dockId || null, label: 'HANDOFF WAITING ▸ ' + ((WL().pausedNext(S.session, nameOf) || {}).label || '') } : null);
    } else H.pausedMarker(null);
    placeNote();
  }

  /* A PANEL ANSWER IS SAID WHERE THE CLICK WAS (2026-10-09 P0 — "not enough clear floor" landed as a toast at the far-left
     edge of the screen, outside the panel, where nobody looking at the panel saw it): what an edit key, a + or a raise key
     answers is a line INSIDE the panel, right under the row of the control that was clicked (above the footer
     for route and footer controls). It survives the repaint the edit causes and goes after a few seconds or with the
     next answer. `anchor` is the clicked element; its key finds the same control again after a repaint. */
  const NOTE_MS = 9000, NOTE_FRESH_MS = 2000;   // (FRESH: a refusal this young when the panel closes was never read — close() says it again)
  let noteTimer = 0;
  const anchorKey = b => {
    if (!b || !b.dataset) return '';
    if (b.dataset.smode) return 'mode:' + b.dataset.smode;
    if (b.dataset.nameFor) return 'name:' + b.dataset.nameFor;   // a NAME field answers for ITS part: never another BAY's or line's same-id field
    if (b.dataset.edit) return 'edit:' + b.dataset.edit + '|' + (b.dataset.editId || '') + '|' + (b.dataset.editArgs || '');
    if (b.dataset.plusAt != null) return 'plus:' + b.dataset.plusAt;
    if (b.dataset.insRole != null) return 'ins:' + b.dataset.insRole;
    return b.id ? 'id:' + b.id : '';
  };
  function findAnchor(k) { if (!k || !el) return null; return $$('button, input, [data-edit]').find(b => anchorKey(b) === k) || null; }
  function placeNote() {
    if (!el) return;
    for (const o of $$('.wf-note')) o.remove();
    const n = S.note;
    if (!n) return;
    if (Date.now() - n.ts > NOTE_MS) { S.note = null; return; }
    /* A NAME'S ANSWER STAYS WITH ITS PART (wave-2 repair): picking another BAY or opening another line repaints a NAME field with the
       same id — the answer is never shown under it. A saved name needs no echo (the strip shows it); a refusal no card can show any
       more is said once by the floor's tip, so its reason is never lost. */
    const a = findAnchor(n.at);
    if (!a && /^name:/.test(n.at)) { S.note = null; clearTimeout(noteTimer); if (n.bad) H.flashTip(n.t, false); return; }
    const p = document.createElement('p');
    p.className = 'wf-note' + (n.bad ? ' bad' : '');
    p.setAttribute('role', n.bad ? 'alert' : 'status');
    p.textContent = n.t;
    const map = $('#wf-map'), foot = $('#wf-foot');
    const after = (ref, cls) => { if (cls) p.classList.add(cls); ref.parentNode.insertBefore(p, ref.nextSibling); };
    if (a && foot && (a.closest('details:not([open])') || (a.closest('#wf-scroll') && el.classList.contains('show-route')))) { p.classList.add('top'); el.insertBefore(p, foot); return; }
    if (a && foot && foot.contains(a)) { p.classList.add('top'); el.insertBefore(p, foot); return; }
    if (a && map && map.contains(a)) { p.classList.add('top'); el.insertBefore(p, foot); return; }
    const row = a && a.closest('.wf-chips, .wf-row, .wf-toolong, .wf-inserter .h');
    if (row) { after(row); return; }
    const field = a && a.tagName === 'INPUT' ? a.closest('label') : null;   // (a field's answer goes under its whole label, never inside it)
    if (field) { after(field); return; }
    if (a) { after(a); return; }
    if (map) { p.classList.add('top'); el.insertBefore(p, foot); }
  }
  function note(t, bad, anchor) {
    if (!el) return;
    S.note = { t: String(t || ''), bad: !!bad, at: anchorKey(anchor), ts: Date.now() };
    clearTimeout(noteTimer);
    noteTimer = setTimeout(() => { if (S.note && Date.now() - S.note.ts >= NOTE_MS - 50) { S.note = null; placeNote(); } }, NOTE_MS);
    placeNote();
    const p = el.querySelector('.wf-note'), sc = $('#wf-scroll');
    if (p && sc && sc.contains(p)) { const r = p.getBoundingClientRect(), b = sc.getBoundingClientRect(); if (r.bottom > b.bottom) sc.scrollTop += r.bottom - b.bottom + 8; }
  }

  /* TOO LONG, SAID BEFORE A JOB IS PAID FOR (2026-10-09 P0). A line whose longest way runs more stages than its LINE BUDGET allows
     stops a job that goes that way part-way (chain.js preHopRefusal; on a FILTER or TAKE TURNS line the short ways still finish — so
     the row says "the longest way", never "every job": conveyor-ui-06) — the compiler's LINE_TOO_LONG (flow.tooLong) is said here, under the pill, with
     the numbers and ONE key that raises this line's "max stages after the first" to fit: the INBOX's own LINE BUDGET setter, its
     $ limits kept, one UNDO. Past the ceiling (24 after the first) no budget fits — the row says to shorten the line instead. */
  function paintTooLong(f) {
    const row = $('#wf-toolong'); if (!row) return;
    const W = WL();
    // the numbers are the one stage count's (WorkflowLine.tooLongNumbers over Pipeline.stageCeiling — what the executor stops by)
    const tl = f && comp() ? f.tooLong : null, n = tl && W && W.tooLongNumbers ? W.tooLongNumbers(tl) : null;
    const ip = tl && tl.propId ? prop(tl.propId) : null;
    const to = n ? n.raiseTo : null;
    const sig = n ? tl.stages + '|' + tl.maxHops + '|' + (ip ? ip.id : '') : '';
    row.hidden = !n;
    if (!n) { row.innerHTML = ''; row.dataset.sig = ''; return; }
    if (row.dataset.sig === sig) return;
    row.dataset.sig = sig;
    row.innerHTML = '<b>TOO LONG</b> — the longest way through this line runs <b>' + tl.stages + ' stages</b>, but its LINE BUDGET allows <b>' + n.allows + '</b> (the first + ' + tl.maxHops + ' more), so a job that goes that way would stop at stage ' + n.stopsAt + '. '
      + (to != null && ip && typeof H.station().setPropLimits === 'function'
        ? '<button type="button" class="bb sm refit-primary" id="wf-raise" data-tip="sets this INBOX’s LINE BUDGET › max stages after the first to ' + to + ' — its $ limits stay as they are · one UNDO">▲ ALLOW ' + tl.stages + ' STAGES</button>'
        : 'No LINE BUDGET allows that many (' + n.most + ' stages at most): shorten the line.');
    const b = $('#wf-raise');
    if (b) b.onclick = () => {
      const p = prop(tl.propId);
      const cur = (p && p.limits && typeof p.limits === 'object') ? p.limits : {};
      const res = p ? H.station().setPropLimits(p.id, Object.assign({}, cur, { maxHops: to })) : null;
      if (!res || !res.ok) { H.sfx('bad'); note('the LINE BUDGET could not be changed' + (res && res.msg ? ' — ' + res.msg : ''), true, b); return; }
      H.sfx('chime');
      note('✓ LINE BUDGET raised: ' + to + ' stages after the first — the line fits · UNDO takes it back', false, b);
      paint(true);
    };
  }

  /* LINE WATCH (2026-09-23): today's numbers for THIS line — runs / shipped / failed / $ today vs the daily cap /
     median time per run — read from the floor's own reconciled cache (World.lineStatsFor, fed by GET
     /api/routing/lines/stats on the SHIPPED counter's 60 s cadence). Nothing is shown until the server answered. */
  function paintToday() {
    const row = $('#wf-today'); if (!row) return;
    const st = (S.lineKey && typeof World !== 'undefined' && World.lineStatsFor) ? World.lineStatsFor(S.lineKey) : null;
    const cells = (st && typeof LineWatch !== 'undefined') ? LineWatch.statsRow(st) : null;
    // a line that has done nothing today has no TODAY to show: six zeros were the tallest noise in the header (2026-09-30)
    const quiet = !!st && !(st.runs | 0) && !(st.tests | 0) && !(+st.usdToday > 0);
    row.hidden = !cells || quiet;
    if (!cells || quiet) { row.innerHTML = ''; return; }
    row.innerHTML = '<span class="wf-today-l">TODAY</span>' + cells.map(c => '<span data-tip="' + esc(todayTip(c[0], c[1])) + '"><span class="k">' + esc(c[0]) + '</span> <b' + (c[0] === 'FAILED' && c[1] !== '0' ? ' class="bad"' : '') + '>' + esc(c[1]) + '</b></span>').join('');
  }
  // the delivered job card's word for a job SHIPPED leaves out (rc walk #30) — the same rule as the SHIPPED tip below
  const NOT_SHIPPED_RULE = 'NOT IN SHIPPED\nSHIPPED counts jobs that reached the OUTBOX after a tool succeeded or a file was saved. ';
  /* only what the server PROVED: shipped:false = no SHIPPED receipt for this job; the reason ("a text answer") is said only when the
     server's shippedWhy says no step had a tool succeed or saved a file — an empty final text or an unmatched run row has no
     receipt either, and is never called a text answer. */
  function notShippedNote(mine) {
    if (!mine || mine.shipped !== false) return '';
    const textOnly = mine.shippedWhy === 'no-proven-work';
    // (GitHub #122) the server's other proven reason: a review loop used all its passes without approving this job
    const unapproved = mine.shippedWhy === 'unapproved';
    const tip = NOT_SHIPPED_RULE + (unapproved ? 'Its review loop used all its passes without an approval, and SHIPPED never counts unapproved work'
      : textOnly ? 'No step of this job had a tool succeed or saved a file — it answered in text' : 'The station holds no SHIPPED receipt for this job')
      + ': it is delivered (the result is below), just not counted there';
    return ' · <span class="wf-noship" data-tip="' + esc(tip) + '">' + (unapproved ? 'unapproved: ' : textOnly ? 'a text answer: ' : '') + 'not counted in SHIPPED</span>';
  }
  /* WHAT EACH TODAY NUMBER COUNTS: RUNS counts stages; SHIPPED counts recorded productive OUTBOX jobs.
     Older runs without shipment receipts cannot prove a historic delivery total. Each tip names its scope. */
  function todayTip(k, v) {
    // SHIPPED UNKNOWN (runtime audit 2026-10-12): the shipment history could not be read — the count is unknown, never 0
    /* (runtime repair 2026-10-12) a job that ships meanwhile is held in memory and counted once the history reads again — not across a
       restart, so the tip says so instead of promising the whole number back; N+ = a lower bound (line-stats shippedAtLeast) */
    if (k === 'SHIPPED' && v === '?') return 'SHIPPED\nunknown right now: the saved shipment history can\'t be read. RUNS, FAILED and $ TODAY still count. Jobs that ship meanwhile are counted once it can be read again, unless the station restarts first';
    if (k === 'SHIPPED' && /\+$/.test(String(v))) return 'SHIPPED\nat least this many: some jobs that shipped today have no saved record (more than the history keeps, or they shipped while it could not be read), so the real number is higher';
    if (k === 'RUNS') return 'RUNS\nevery time a step of this line ran today: one job through a 3-step line is 3 runs';
    if (k === 'SHIPPED') return 'SHIPPED\nrecorded jobs that reached the OUTBOX after a tool succeeded or a file was saved. Earlier deliveries without a saved shipment record are not included. Text-only answers still reach the OUTBOX, but do not count here, and neither does work a review loop sent on without an approval';
    if (k === 'FAILED') return 'FAILED\nstep runs that ended in an error';
    if (k === 'UNFINISHED') return 'UNFINISHED\nstep runs that did not finish: a refusal, a spend cap or too many turns';
    if (k === 'TESTS') return 'TESTS\nstep tests (TEST THIS STEP, STEP THROUGH): not jobs, but their cost is in $ TODAY';
    if (k === 'MEDIAN') return 'MEDIAN\nthe middle time of a step run today';
    return /^\$ TODAY/.test(k) ? '$ TODAY\nwhat this line spent today, against its daily cap when one is set (LINE BUDGET on the INBOX)' : '';
  }
  let todayTimer = 0;
  function refreshToday() {
    if (typeof World === 'undefined' || !World.pollLineStats) return;
    World.pollLineStats();
    setTimeout(() => { if (el) paintToday(); }, 1500);   // the answer lands in the floor's cache; repaint from it
  }
  // a job sent from this panel moves: repaint, and once it has settled re-read TODAY so RUNS / SHIPPED agree with the job card
  // now, not on the next 60 s poll (rc walk #30)
  function jobUpdate() {
    paint(false);
    const sr = H.sampleState ? H.sampleState() : null;
    if (sr && !sr.pending && sr.view) refreshToday();
  }
  function paintHead(f) {
    const head = $('#wf-head'); if (!head) return;
    const W = WL(), c = comp(), intake = f && f.trigger.propId ? prop(f.trigger.propId) : null;
    const tr = triggers(f);
    const r = folderCheck(intake, f && c ? W.readiness(f, c, { stepWord: 'STEP ', hasCompute: H.hasCompute, errors: (H.plan() || {}).errors || [], labelOf: H.valLabel, isCrew,
      briefOf: pid => { const p = prop(pid); return p && (p.brief || p.hands); }, stepName: pid => { const p = prop(pid); return p && p.label; }, triggers: tr }) : null);
    const est = f ? W.costEstimate(f, testsMap()) : null;
    const loneStep = prop(S.lone)?.t === 'bay';
    const nSteps = f ? f.order.length : loneStep ? 1 : 0;
    const headKey = (S.lineKey ? 'line:' + S.lineKey : 'lone:' + S.lone) + (intake ? '|' + intake.id : '');   // (a line's key can BE its first machine's id: tell a lone part from its line, and a line that gained its INBOX)
    if (!head.dataset.line || head.dataset.line !== headKey) {
      head.dataset.line = headKey;
      head.innerHTML = '<div class="wf-head-row"><span class="wf-kick" id="wf-kick"></span><button type="button" class="bb sm" id="wf-studio">Edit &amp; coach</button><button type="button" class="bb sm" id="wf-overview-key" aria-expanded="false" aria-controls="wf-map">Overview</button><button type="button" class="bb sm wf-x" id="wf-close" aria-label="Close workflow panel">✕</button></div>'
        + '<div class="wf-name">' + (intake
          ? '<input id="wf-name" data-name-for="' + esc(intake.id) + '" class="wf-name-in" type="text" maxlength="48" aria-label="Workflow name" placeholder="Name this workflow" value="' + esc(intake.label || '') + '" />'
          : '<span class="wf-name-none">' + (c ? 'Unnamed line' : loneStep ? 'Standalone step' : 'Unconnected machine') + '</span>') + '</div>'
        + '<div class="wf-ready"><button type="button" class="wf-pill" id="wf-pill"></button><button type="button" class="bb sm refit-primary" id="wf-sendnow" hidden>▶ SEND A JOB</button><span class="wf-est" id="wf-est"></span></div>'
        + '<div class="wf-warnline wf-toolong" id="wf-toolong" role="status" hidden></div>';
      $('#wf-overview').innerHTML = '<h3>How it runs</h3>'
        + '<p class="wf-today" id="wf-today" aria-label="This line today"></p>'
        + '<p class="wf-sentence" id="wf-sentence" aria-live="polite"></p><ul class="wf-hints" id="wf-hints"></ul>';
      $('#wf-studio').onclick=()=>{
        if(S.busy)return;
        saveOpenFields();
        H.openStudio(S.sel,S.testJob[S.lineKey]);
      };
      const overview = $('#wf-overview-key');
      overview.onclick = () => {
        setOverview(!el.classList.contains('show-route'));
        paintStrip(flow());
        H.sfx('click');
      };
      setOverview(el.classList.contains('show-route'));
      $('#wf-close').onclick = () => { H.sfx('click'); close(); };
      const nameIn = $('#wf-name');
      if (nameIn) {
        let saved = intake.label || '';
        const save = () => { const v = nameIn.value.trim(); if (v === saved) return; const res = H.station().setPropLabel(intake.id, v);
          if (res && res.ok) { saved = res.label || ''; said(v ? 'line named — ' + (res.label || v) : 'line name cleared', false, nameIn); H.lineRenamed(); } else { nameIn.value = saved; said((res && res.msg) || 'name not saved', true, nameIn); } };
        nameIn.addEventListener('blur', save);
        nameIn.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); save(); nameIn.blur(); } if (e.key === 'Escape') { e.stopPropagation(); nameIn.blur(); } });
        el._saveName = save;
      } else el._saveName = null;
    }
    $('#wf-studio').hidden=!intake||!nSteps;
    $('#wf-studio').disabled=!!S.busy;
    $('#wf-kick').textContent = 'WORKFLOW · ' + nSteps + ' STEP' + (nSteps === 1 ? '' : 'S');
    const pill = $('#wf-pill');
    /* A READY LINE SAYS WHAT TO DO NEXT (2026-09-30, found walking a fresh station: "READY TO RUN" sat over a BAY card with no way
       on — the send box lives on the INBOX card). The pill keeps the station's own word — the status an agent reads with
       station.layout, held equal by station-layout.e2e — and beside it a key, ▶ SEND A JOB, takes you to that box (hidden while
       the INBOX card is the one open: the box is right there). */
    const sendTo = r && r.ready && f && f.trigger && f.trigger.propId ? f.trigger.propId : '';
    if (r) { pill.textContent = W.pillText(r); pill.className = 'wf-pill' + (r.ready ? ' ok' : ''); pill.dataset.go = r.ready ? sendTo : (r.blocking[0].propId || ''); }
    else { pill.textContent = 'CONNECT IT TO A LINE'; pill.className = 'wf-pill'; pill.dataset.go = ''; }
    const toSend = () => { select(sendTo); setTimeout(() => { const t = $('#wf-send-in'); if (t) t.focus(); }, 0); };
    pill.onclick = () => { if (!pill.dataset.go) return; if (pill.dataset.go === sendTo) toSend(); else { select(pill.dataset.go); $('.wf-compute:has(.wf-warnline)')?.scrollIntoView({ block: 'nearest' }); } };   // (a step that needs a desk: its keys may stand below the crew)
    pill.disabled = !pill.dataset.go;
    const sendNow = $('#wf-sendnow');
    if (sendNow) { sendNow.hidden = !sendTo || S.sel === sendTo; sendNow.onclick = toSend; }
    $('#wf-est').textContent = est && est.tested ? est.text : '';   // a real number only: "test a step to see its cost" is an instruction, and the TEST key is right below
    paintTooLong(f);
    paintToday();
    const sent = $('#wf-sentence');
    if (f && c) {
      const segs = W.howItRuns(f, { nameOf, handsOf: pid => { const p = prop(pid); return p && p.hands; }, triggers: tr });
      // (the first clause is what starts the line: it opens the INBOX, where that is set up)
      sent.innerHTML = segs.map((s, i) => s.t === 'agent' ? '<b class="wf-ag" data-go="' + esc(s.propId) + '">' + esc(s.s) + '</b>'
        : s.t === 'miss' ? '<button type="button" class="wf-miss" data-go="' + esc(s.propId || '') + '">' + esc(s.s) + '</button>'
        : s.t === 'loop' ? '<span class="wf-lp">' + esc(s.s) + '</span>'
        : (i === 0 && intake) ? '<span class="wf-st" data-go="' + esc(intake.id) + '">' + esc(s.s) + '</span>' : esc(s.s)).join('');
      sent.querySelectorAll('[data-go]').forEach(n => { n.onclick = () => { if (n.dataset.go) select(n.dataset.go); }; });
    } else sent.textContent = !loneStep ? 'Connect this machine to a conveyor to use it.' : 'This step isn’t on any line, so it only works when you message its agent directly. MAKE IT A LINE gives it a line of its own; JOIN A LINE belts it onto a line already on the floor.';
    const hints = $('#wf-hints');
    // the sentence above already says what starts the line, or that nothing does: that one is never said twice
    // (TOO LONG has its own row under the pill, with its key — never a second chip saying the same)
    // Keep the station's canonical readiness pill. Give each local hint
    // the same name as the step or linked workstation it opens.
    const hintText = h => {
      const p = h.propId && prop(h.propId);
      if (p?.t !== 'bay') return h.what;
      return h.what.replace(/^BAY (?=[0-9])/, p.deskId && H.station().deskMate?.(p) ? 'WORKSTATION ' : 'STEP ');
    };
    const tips = r ? r.blocking.slice(1).filter(h => h.code !== 'LINE_TOO_LONG').concat(r.hints.filter(h => !/^nothing starts it/.test(h.what))).slice(0, 4) : [];
    hints.innerHTML = tips.map(h => '<li><button type="button" class="wf-hint" data-go="' + esc(h.propId || '') + '">' + esc(hintText(h)) + '</button></li>').join('');
    hints.hidden = !tips.length;
    hints.querySelectorAll('[data-go]').forEach(n => { n.onclick = () => { if (n.dataset.go) select(n.dataset.go); }; });
  }

  /* ---------- the flow strip: trigger ▸ docks in compiled order ▸ OUTBOX, loop gates as back-arcs ---------- */
  function paintStrip(f) {
    const strip = $('#wf-strip'); if (!strip) return;
    const W = WL();
    const nodes = [];   // {kind, propId, html, from, to}
    const tr = triggers(f);
    if (f && comp()) {
      const ip = f.trigger.propId;
      const sch = tr.schedules.length, ch = tr.channels.length, ev = tr.events.length, off = (tr.offSchedules || []).length;
      const kinds = (sch ? 1 : 0) + (ch ? 1 : 0) + (ev ? 1 : 0);
      nodes.push({ kind: 'trigger', propId: ip, mach: 'intake', cls: 'wf-term' + (ip ? '' : ' none'), ok: !!ip && (sch + ch + ev) > 0, name: 'INBOX', warn: !ip,
        meta: !ip ? 'none yet' : kinds > 1 ? (sch + ch + ev) + ' ways in' : sch ? tr.schedules[0] : ch ? tr.channels[0] : ev ? (tr.events.length === 1 ? tr.events[0].replace(/^when /, '') : tr.events.length + ' events') : off ? 'schedule off' : 'by hand',
        tip: 'INBOX · ' + (ip ? (kinds > 1 ? 'AUTO' : sch ? 'SCHEDULE' : ch ? 'CHANNEL' : ev ? 'TRIGGER' : off ? 'SCHEDULE · OFF' : 'BY HAND') : 'NO INBOX') + '\n'
          + (ip ? (tr.channels.concat(tr.schedules, tr.events).join('\n') || (off ? tr.offSchedules[0] + ' · scheduling is off' : 'no trigger yet: it runs when you send it a job')) : 'add one on the floor') });
      f.cols.forEach(col => {
        nodes.push({ kind: 'col', col, ok: col.docks.every(d => d.agentId && H.hasCompute(d.agentId, d.propId)) });
        if (col.gate) nodes.push({ kind: 'gate', gate: col.gate, propId: col.gate.propId });
      });
      const lastCol = f.cols[f.cols.length - 1];
      const endId = lastCol ? (lastCol.gate ? lastCol.gate.propId : lastCol.docks.length === 1 ? lastCol.docks[0].propId : null) : null;
      const sendsTo = sendTarget(f.outbox.propId);   // SEND TO: where this line's finished work rides on to (one short thing) — or OFF
      nodes.push({ kind: 'outbox', propId: f.outbox.propId, mach: 'outbox', addAfter: !f.outbox.propId && endId && H.lineEdit ? endId : null, cls: 'wf-term', ok: f.outbox.reached, name: 'OUTBOX',
        meta: f.outbox.reached ? (sendsTo ? 'sends to ' + sendsTo.name + (sendsTo.off ? ' · OFF' : '') : 'the result') : f.outbox.reachedOnceCrewed ? 'a step needs an agent' : 'not connected',
        warn: (!f.outbox.reached && !f.outbox.reachedOnceCrewed) || !!(sendsTo && sendsTo.off),
        tip: 'OUTBOX\n' + (f.outbox.reached ? (sendsTo ? (sendsTo.off ? 'the line ends here — its SEND TO ' + sendsTo.name + ' is off: nothing is sent on' : 'the line ends here — every job that finishes cleanly is sent on to ' + sendsTo.name) : 'the line ends here') : f.outbox.propId ? (f.outbox.reachedOnceCrewed ? 'connected · waiting on agents' : 'not connected yet') : 'no OUTBOX') });
    } else if (S.lone && prop(S.lone)?.t === 'bay') {
      nodes.push({ kind: 'col', col: { docks: [{ propId: S.lone, agentId: (prop(S.lone) || {}).agentId || null, role: (prop(S.lone) || {}).role || null, routed: false }], mode: 'single' }, ok: false });
    }
    let html = '';
    const machineOf = n => n.kind === 'trigger' || n.kind === 'outbox' ? n.propId : n.kind === 'col' && n.col.docks.length === 1 ? n.col.docks[0].propId : null;
    nodes.forEach((n, i) => {
      if (i > 0 && n.kind === 'col' && n.col.detached) html += '<div class="wf-belt gap"><span class="carry">not connected</span></div>';
      else if (i > 0) {
        const prev = nodes[i - 1], a = machineOf(prev), b = machineOf(n);
        const carry = n.kind === 'col' && n.col.escalation ? escCarry(n.col.escalation) : prev.kind === 'trigger' ? 'the job' : prev.kind === 'col' && prev.col.docks.length === 1 ? ((prop(prev.col.docks[0].propId) || {}).hands || '') : prev.kind === 'gate' ? (prev.gate.kind === 'loop' ? 'on DONE' : 'as one') : '';
        const canPlus = !!(a && b && S.lineKey);
        // a + that can only refuse is shown OFF with its reason (2026-09-27 audit B3) — never a role picker that ends in an error
        const lined = canPlus && H.lineEdit ? canEdit('insertStep', a, { from: a, to: b }) : null;
        const chk = lined && lined.ok ? lined : canPlus && H.canInsertBay ? (H.canInsertBay(a, b) || { ok: true }) : { ok: true };
        html += '<div class="wf-belt">' + (carry ? '<span class="carry" data-tip="' + esc(carry) + '">' + esc(carry) + '</span>' : '') + '<span class="rail"></span>'
          + (canPlus ? (chk.ok
            ? '<button type="button" class="wf-plus" data-plus="' + i + '" data-plus-at="' + i + '" data-from="' + esc(a) + '" data-to="' + esc(b) + '" aria-label="Add a step here" data-tip="Add a step here">+</button>'
            // OFF: its reason is the hover tip (the station card, like every key here) and, clicked, the panel's own answer line
            : '<button type="button" class="wf-plus off" aria-disabled="true" data-plus-at="' + i + '" data-plus-off="' + esc(plusWhy(chk)) + '" aria-label="' + esc('Adding a step here is not possible: ' + plusWhy(chk)) + '" data-tip="' + esc(plusWhy(chk)) + '">+</button>') : '')
          + '</div>';
      }
      html += nodeHTML(n, f);
    });
    strip.innerHTML = html;
    // The compiler groups parallel steps. Junctions such as the splitter
    // are real configurable machines, even when they are not a step or gate.
    const listed = new Set(Array.from(strip.querySelectorAll('[data-node]'), b => b.dataset.node));
    const routing = $('#wf-routing'), line = comp();
    const extra = (line?.props || [S.sel]).map(prop).filter(p => p && !listed.has(p.id)
      && ['splitter','filter','merger','joiner','loop','intake','outbox'].includes(p.t));
    routing.hidden = !extra.length;
    routing.innerHTML = extra.length ? '<span class="wf-rail-title">Routing</span>' + extra.map(p => {
      const same = extra.filter(x => x.t === p.t);
      const label = p.t.toUpperCase() + (same.length > 1 ? ' ' + (same.indexOf(p) + 1) : '');
      const action = { splitter: 'Split work', filter: 'Route jobs', merger: 'Merge lanes', joiner: 'Combine', loop: 'Review', intake: 'Start', outbox: 'Deliver' }[p.t];
      return tileHTML({ cls: 'junction', sel: p.id === S.sel, attrs: ' data-node="' + esc(p.id) + '"',
        mach: p.t, name: label, meta: p.label || action, label, tip: p.label ? label + ' · ' + action : '' });   // (the card itself says both, unless it was named)
    }).join('') : '';
    for (const b of routing.querySelectorAll('[data-node]')) b.onclick = () => { H.sfx('click'); select(b.dataset.node); };
    for (const b of $('#wf-map').querySelectorAll('.wf-node[data-node]')) b.setAttribute('aria-pressed', String(b.dataset.node === S.sel));
    el.classList.toggle('testing', S.view === 'test');
    const ins = $('#wf-ins'), open = S.insertAt != null && strip.querySelector('[data-plus="' + S.insertAt + '"]');
    ins.innerHTML = open ? inserterHTML(open.dataset.from, open.dataset.to, f) : '';
    ins.hidden = !open;
    if (open) open.classList.add('on');
    strip.querySelectorAll('[data-node]').forEach(b => { b.onclick = () => { if (b.dataset.node) { H.sfx('click'); select(b.dataset.node); } }; });
    strip.querySelectorAll('.wf-plus').forEach(b => { b.onclick = e => { e.stopPropagation(); if (b.dataset.plusOff) { refuse(b.dataset.plusOff, b); return; } S.insertAt = S.insertAt === +b.dataset.plus ? null : +b.dataset.plus; setOverview(false); paintStrip(flow()); if (S.insertAt != null) toCard(); }; });
    // a role chip: the step goes in; with no room where the line stands it ARMS like an edit key (a second click tidies round it)
    ins.querySelectorAll('[data-ins-role]').forEach(b => { b.onclick = e => {
      e.stopPropagation();
      const from = open.dataset.from, to = open.dataset.to, role = b.dataset.insRole || null;
      const tidy = !!b.getAttribute('data-tidy-armed') && !!S.armTidy && S.armTidy.key === armKey('insertStep', from, { from, to, role });
      insertStep(from, to, role, b, tidy);
    }; });
    wireEdits(ins);
    wireEdits(strip);   // (an OUTBOX the line still needs is added from its place on the strip)
    const cx = ins.querySelector('[data-ins-close]'); if (cx) cx.onclick = () => { S.insertAt = null; paintStrip(flow()); };
    strip.classList.toggle('has-arcs', !!(f && f.gates && f.gates.some(g => g.kind === 'loop' && g.backTo)));   // room under the cards only when a loop's way back is drawn there
    /* A LINE THAT CAN RUN (a job entering its INBOX would reach its OUTBOX — the rule the floor energizes a route by) draws its
       joins a shade brighter; nothing in the diagram moves on a line that cannot run. (2026-09-30: the joins are a clean line —
       the floor's own conveyor art drawn here was rejected outright: never put the real belt in the diagram.) */
    strip.classList.toggle('live', !!(f && f.trigger.propId && f.outbox.reached));
    strip.parentNode.classList.toggle('pin', !nodes.some(n => n.kind === 'col' && n.col.docks.length > 1));   // (a one-row diagram stays pinned as the panel's map; stacked branches would hold too much of it)
    if (el.classList.contains('show-route')) fitRoute(f);
    else revealNode();
    placeNote();
  }
  /* THE LINE'S MACHINES AS TILES (2026-09-30 — Andrew on this diagram: "make this look way better"). Each part is a glass tile in
     the Build Library's language: the machine's own floor art big in a lit well (the still the Build host renders from the sprite
     the floor draws; a BAY's agent stands at its machine), its name, and one short line — how work gets in, who works the step,
     where the result goes. The lamp keeps the part's state and a BAY's number sits in its corner. Everything the old card spelled
     out in sentences ("no trigger yet", "no instructions yet", "connected · waiting on agents") is the tile's hover tip, name
     first. No art (an older host, a part not placed yet) → the name alone. */
  const mthumb = t => { const u = (t === 'desk' || t === 'desk2') && H.workstationStill ? H.workstationStill(t) : (t && H.machineStill) ? H.machineStill(t) : ''; return u ? '<img class="wf-mthumb" src="' + u + '" alt="" aria-hidden="true" draggable="false">' : ''; };
  function tileHTML(o) {
    return '<button type="button" class="wf-node ' + o.cls + (o.sel ? ' sel' : '') + '"' + o.attrs + ' data-tip="' + esc(o.tip) + '" aria-label="' + esc(o.label) + '">'
      + (o.badge ? '<span class="wf-nbadge' + (o.badgeOk ? ' ok' : '') + '">' + esc(o.badge) + '</span>' : '')
      + (o.lamp != null ? '<span class="dot' + (o.lamp ? ' ok' : '') + '"></span>' : '')
      + '<span class="wf-nart">' + mthumb(o.mach) + (o.agent || '') + '</span>'
      + '<span class="wf-nname">' + esc(o.name) + '</span>'
      + '<span class="wf-nmeta' + (o.warn ? ' warn' : '') + '">' + esc(o.meta) + '</span></button>';
  }
  // the roles a step can take, in the order the inserter and a BAY's ROLE chips offer them
  const STEP_ROLES = ['RESEARCHER', 'WRITER', 'REVIEWER', 'ENGINEER', 'TESTER', 'ANALYST', 'SHIPPER', 'GENERALIST'];
  function inserterHTML(from, to, f) {
    const roles = STEP_ROLES;
    const nm = id => { const p = prop(id); return !p ? '?' : p.t === 'intake' ? 'the INBOX' : p.t === 'outbox' ? 'the OUTBOX' : dockLabel(f, id); };
    const B = prop(to), JN = { splitter: 1, filter: 1, merger: 1, joiner: 1, loop: 1 };
    const lined = !!(H.lineEdit && canEdit('insertStep', from, { from, to }).ok);
    const shapes = lined ? '<div class="wf-chips" aria-label="Or a junction">'
      + editBtn('addBranch', from, { from, to, mode: 'copy' }, '⑂ BRANCH · COPY TO EACH', 'two new steps both get the job and a JOINER combines their results')
      + editBtn('addBranch', from, { from, to, mode: 'turns' }, '⑂ BRANCH · TAKE TURNS', 'two new steps take turns and a MERGER passes each job on')
      + (B && !JN[B.t] ? editBtn('addSorter', from, { from, to }, '⧩ SORT BY TASK TYPE', 'a FILTER: CODE work to an ENGINEER, RESEARCH to a RESEARCHER, everything else straight on') : '')
      + '</div>' : '';
    return '<div class="wf-inserter" role="group" aria-label="Add to the line"><div class="h">' + (lined ? 'ADD BETWEEN ' : 'ADD A STEP BETWEEN ') + esc(nm(from)) + ' AND ' + esc(nm(to)) + '<button type="button" class="bb sm" data-ins-close aria-label="Cancel">✕</button></div>'
      + '<div class="wf-chips" aria-label="A step">' + roles.concat(['']).map(r => {
        // a chip whose step found no room where the line stands is ARMED: its second click lays the line out afresh round it
        const armed = lined && S.armTidy && S.armTidy.key === armKey('insertStep', from, { from, to, role: r || null }) && Date.now() - S.armTidy.t < ARM_MS;
        return '<button type="button" class="wf-chip' + (armed ? ' armed' : '') + '" data-ins-role="' + r + '"' + (armed ? ' data-tidy-armed="1" data-rest="' + esc(r || 'NO ROLE') + '" data-tip="the line where it stands has no room for this: a second click lays the whole line out afresh with it (its INBOX stays put) — one UNDO"' : '') + '>' + esc(armed ? '⌗ TIDY LINE TO FIT IT?' : (r || 'NO ROLE')) + '</button>';
      }).join('') + '</div>' + shapes
      + '<span class="n">' + (lined ? 'A step, or a branch or sorter with its steps: real machines are placed on the floor with their belts, and every other belt stays where it is — one UNDO takes it all back. If there is no room, nothing changes.'
        : 'A workstation goes beside this belt and the belts connect through it. UNDO reverses the change. If there is no room, nothing changes.') + '</span></div>';
  }
  function nodeHTML(n, f) {
    const isSel = id => !!id && id === S.sel;
    if (n.kind === 'outbox' && n.addAfter) return editBtn('addOutbox', n.addAfter, { after: n.addAfter }, '+ OUTBOX', 'an OUTBOX after the last step — where finished work lands', 'wf-node wf-term wf-addend');
    if (n.kind === 'trigger' || n.kind === 'outbox') {
      return tileHTML({ cls: n.cls, sel: isSel(n.propId), attrs: ' data-node="' + esc(n.propId || '') + '"' + (n.propId ? '' : ' disabled'),
        mach: n.propId ? n.mach : null, lamp: n.ok, name: n.name, meta: n.meta, warn: n.warn, tip: n.tip, label: n.name + ', ' + n.meta });
    }
    if (n.kind === 'gate') {
      const g = n.gate, back = g.backTo && f.docks[g.backTo], loop = g.kind === 'loop';
      const who = back ? (back.agentId ? nameOf(back.agentId) : back.role || 'STEP') : '?';
      const txt = loop ? '⟲ back to ' + who + ' · up to ' + (g.max || 5) + '×' : 'waits for every part';
      return tileHTML({ cls: 'gate ' + g.kind, sel: isSel(g.propId), attrs: ' data-node="' + esc(g.propId || '') + '" data-gate="' + esc(g.key) + '"',
        mach: loop ? 'loop' : 'joiner', lamp: null, name: loop ? 'LOOP' : 'JOINER', meta: loop ? 'back to ' + who : 'waits for all',   // (how many times: the way back's label and the tip)
        tip: (loop ? 'LOOP' : 'JOINER') + '\n' + txt, label: (loop ? 'LOOP, ' : 'JOINER, ') + txt });
    }
    const col = n.col;
    const inner = col.docks.map(d => {
      const p = prop(d.propId) || {}, t = testOf(d.propId), i = f ? f.order.indexOf(d.propId) + 1 : 1;
      const ok = !!(d.agentId && H.hasCompute(d.agentId, d.propId)), who = d.agentId ? nameOf(d.agentId) : null, role = (prop(d.propId) || {}).label || d.role || 'STEP';
      const desk = p.deskId && H.station().deskMate?.(p);
      const brief = p.brief ? String(p.brief) : '';
      const unit = desk ? 'WORKSTATION ' : 'STEP ';
      const tip = unit + i + ' · ' + role + '\n' + (who ? who + ' works this step' : 'no agent yet')
        + (who && !ok ? '\nneeds a desk' : '') + (d.agentId && !d.routed ? '\nnot routed yet' : '')
        + '\n' + (brief ? '“' + brief.slice(0, 140) + (brief.length > 140 ? '…' : '') + '”' : 'no instructions yet') + (t ? '\n✓ tested' : '');
      return tileHTML({ cls: 'dock', sel: isSel(d.propId), attrs: ' data-node="' + esc(d.propId) + '"', badge: String(i) + (t ? ' ✓' : ''), badgeOk: !!t,
        mach: desk ? desk.t : 'bay', agent: d.agentId ? thumb(d.agentId, 26, 32, 'wf-nthumb') : '', lamp: ok, name: desk ? 'WORKSTATION' : role, meta: who || 'needs an agent', warn: !who,
        tip, label: unit + i + ', ' + role + ', ' + (who || 'no agent yet') });
    }).join('');
    if (col.docks.length === 1) return inner;
    return '<div class="wf-colgroup ' + col.mode + '"><span class="wf-colmode">' + (col.detached ? 'NOT CONNECTED' : col.mode === 'all' ? 'ALL RUN' : col.mode === 'turns' ? 'TAKE TURNS' : 'ONE BY CONTENT') + '</span>' + inner + '</div>';
  }
  function drawArcs(strip, f) {
    if (!f) return;
    const loops = f.gates.filter(g => g.kind === 'loop' && g.backTo);
    if (!loops.length) return;
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg'); svg.setAttribute('class', 'wf-arcs'); svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('width', strip.scrollWidth); svg.setAttribute('height', strip.scrollHeight);
    // a part's box in the strip's own px (a BAY inside a branch group is offset from its group, not from the strip)
    const box = el => { let x = 0, y = 0; for (let e = el; e && e !== strip; e = e.offsetParent) { x += e.offsetLeft; y += e.offsetTop; } return { x, y, w: el.offsetWidth, h: el.offsetHeight }; };
    for (const g of loops) {
      const a = strip.querySelector('[data-gate="' + g.key + '"]'), b = strip.querySelector('[data-node="' + g.backTo + '"]');
      if (!a || !b) continue;
      const A = box(a), B = box(b), ax = A.x + A.w / 2, bx = B.x + B.w / 2, aEnd = A.y + A.h, bEnd = B.y + B.h;
      // the way back runs under everything between the two (the parts sit on the line's middle: a branch group between them hangs lower)
      let y0 = Math.max(aEnd, bEnd);
      for (const el of strip.children) if (el.offsetLeft < Math.max(ax, bx) && el.offsetLeft + el.offsetWidth > Math.min(ax, bx)) y0 = Math.max(y0, el.offsetTop + el.offsetHeight);
      const y1 = y0 + 18, neck = bEnd + 10;
      const d = 'M' + ax + ' ' + aEnd + ' L' + ax + ' ' + y1 + ' L' + bx + ' ' + y1 + ' L' + bx + ' ' + (neck + 8), stem = 'M' + bx + ' ' + (neck + 8) + ' L' + bx + ' ' + neck;
      for (const [c, pd] of [['', d + ' L' + bx + ' ' + neck], ['chev', d], ['stem', stem]]) { const p = document.createElementNS(NS, 'path'); p.setAttribute('d', pd); if (c) p.setAttribute('class', c); svg.appendChild(p); }
      // …and ends in the joins' arrowhead on a solid stem (a dash gap never leaves the head floating), up into the part it goes back to
      const head = document.createElementNS(NS, 'polygon'); head.setAttribute('class', 'head');
      head.setAttribute('points', (bx - 5) + ',' + neck + ' ' + bx + ',' + (bEnd + 1) + ' ' + (bx + 5) + ',' + neck); svg.appendChild(head);
      const t = document.createElementNS(NS, 'text'); t.setAttribute('x', (ax + bx) / 2); t.setAttribute('y', y1 + 15); t.setAttribute('text-anchor', 'middle');
      t.textContent = '⟲ ' + (g.when === 'approved' || g.when === 'revise' ? 'UNTIL ' + g.when.toUpperCase() : g.when ? 'WHILE ' + String(g.when).toUpperCase() : 'EVERY PASS') + ' · ' + (g.max || 5) + '×';
      svg.appendChild(t);
    }
    strip.appendChild(svg);
  }
  // why a + is off, in words (never the bare "not possible" its old label said)
  const plusWhy = chk => (chk && chk.msg) || 'a step cannot be added on this belt automatically — add a WORKSTATION by hand (Conveyors › MACHINES › WORKSTATION) and connect it with BELT';
  // a refusal: the bad sound and the panel's own answer line under the control that was clicked (note) — never an off-panel toast
  function refuse(msg, anchor) { H.sfx('bad'); note(msg, true, anchor); }
  /* a NAME's answer (line or step), said under its own field like every other panel answer (conveyor-ui-12: a refused name
     reverted quietly and its reason was a toast at the far-left edge of the screen). A name saved as the panel CLOSES (✕ / Esc
     blur the field) has no panel left to say it in: then, and only then, the floor's tip says it. */
  function said(msg, bad, anchor) {
    if (S.closing || !el) { H.sfx(bad ? 'bad' : 'click'); H.flashTip(msg, !bad); return; }
    if (bad) refuse(msg, anchor); else { H.sfx('click'); note(msg, false, anchor); }
  }
  function insertStep(fromId, toId, role, anchor, tidy) {
    // a floor that builds by links: the step goes in as a LINE EDIT (only what changed moves); an older floor keeps the
    // insert that lays its belts by the ring rule
    if (H.lineEdit && canEdit('insertStep', fromId, { from: fromId, to: toId }).ok) return lineEdit('insertStep', fromId, { from: fromId, to: toId, role: role || null }, 'step added', tidy ? { tidy: true } : null, anchor);
    const res = H.insertBay(fromId, toId, role || null);
    if (res && res.ok) { S.insertAt = null; H.sfx('chime'); note('WORKSTATION added · belts reconnected · UNDO removes it', false, anchor); S.sel = res.id; paint(true); H.highlight(res.id); H.focusProp(res.id); }
    else { paintStrip(flow()); refuse((res && res.msg) || 'could not add a step here', anchor); }   // (the inserter stays open: try another step, or close it)
    return res;
  }

  /* ---------- SHAPE THE LINE (conveyor-links phase D, 2026-09-29): the panel edits the line itself ----------
     A step, a branch (COPY TO EACH / TAKE TURNS), a review loop, a sorter, a removal, a move, an OUTBOX, TIDY LINE: each is ONE
     edit of the line's graph, laid out by the engine and written back in one UNDO slot (H.lineEdit → LineEdit). A button whose
     edit could only fail is shown OFF with the reason as its tip — never a click that ends in an error. */
  const canEdit = (op, id, args) => (H && H.canLineEdit) ? (H.canLineEdit(op, id, args) || { ok: false }) : { ok: false, msg: 'this station cannot edit lines' };
  const EDIT_DONE = { insertStep: 'step added', appendStep: 'step added', addBranch: 'branch added', addLoop: 'review added', addSorter: 'sorter added',
    removeStep: 'step removed', removeLoop: 'review removed', moveStep: 'step moved', tidy: 'line tidied', addOutbox: 'OUTBOX added', wrapLine: 'line made',
    addArm: 'branch added', removeArm: 'branch removed', addRoute: 'route added', removeSorter: 'sorter removed' };
  /* NO ROOM WHERE THE LINE STANDS (the edit would fit with the line laid out afresh): the button ARMS in place — its label says
     what a second click does (TIDY the line round the change, one UNDO) and it rests again after a few seconds. Never a silent
     re-layout of the whole line: every machine of it may move, so that takes the Commander's second click. */
  const ARM_MS = 4000;
  const armKey = (op, id, args) => op + '|' + id + '|' + JSON.stringify(args || {});
  /* `anchor` = the control that was clicked: the answer is said under it, inside the panel (note) — the refusal ("not enough
     clear floor", "no room … click it again to TIDY") used to be a toast at the screen's far-left edge. A refused step keeps the
     + inserter open, so its chips (and the armed one) are still there to click. */
  function lineEdit(op, id, args, okMsg, how, anchor) {
    if (!H.lineEdit) return null;
    saveOpenFields();   // a half-typed brief is saved before the floor changes under it
    const res = H.lineEdit(op, id, args, how);
    S.armTidy = null;
    if (res && res.ok) {
      S.insertAt = null;
      H.sfx('chime'); note((okMsg || EDIT_DONE[op] || 'line changed') + (res.tidied ? ' · the whole line laid out afresh round it' : res.relaid ? ' · the belts round it re-routed' : '') + ' · UNDO takes it back', false, anchor);
      const focus = res.focus && prop(res.focus) ? res.focus : (prop(S.sel) ? S.sel : null);
      if (focus) { S.sel = focus; H.highlight(focus); }
      refresh(); paint(true); toCard();
      if (focus) H.focusProp(focus, true);
    } else if (res && res.canTidy && op !== 'tidy' && !(how && how.tidy)) {
      const key = armKey(op, id, args);
      S.armTidy = { key, t: Date.now() };
      paint(true);
      refuse('no room for that with the line where it stands — click it again to TIDY the line round it (every machine may move · one UNDO)', anchor);
      setTimeout(() => { if (S.armTidy && S.armTidy.key === key && Date.now() - S.armTidy.t >= ARM_MS - 50) { S.armTidy = null; if (el) el.querySelectorAll('[data-tidy-armed]').forEach(disarmBtn); } }, ARM_MS);
    } else { paint(true); refuse((res && res.msg) || 'that change cannot be made here', anchor); }
    return res;
  }
  function disarmBtn(b) { b.textContent = b.dataset.rest || b.textContent; b.classList.remove('armed'); b.removeAttribute('data-tidy-armed'); }
  // one edit as a button: live when it can be made, OFF with its reason when it cannot, ARMED when a second click tidies round it
  function editBtn(op, id, args, label, tip, cls) {
    const c = canEdit(op, id, args);
    const armed = c.ok && S.armTidy && S.armTidy.key === armKey(op, id, args) && Date.now() - S.armTidy.t < ARM_MS;
    return '<button type="button" class="' + (cls || 'wf-chip') + (c.ok ? '' : ' off') + (armed ? ' armed' : '') + '" data-edit="' + esc(op) + '" data-edit-id="' + esc(id) + '" data-edit-args="' + esc(JSON.stringify(args)) + '"'
      + (c.ok ? '' : ' aria-disabled="true"') + (armed ? ' data-tidy-armed="1" data-rest="' + esc(label) + '"' : '')
      + ' data-tip="' + esc(armed ? 'the line where it stands has no room for this: a second click lays the whole line out afresh with it (its INBOX stays put) — one UNDO' : c.ok ? tip : (c.msg || tip)) + '">' + esc(armed ? '⌗ TIDY LINE TO FIT IT?' : label) + '</button>';
  }
  function wireEdits(scope) {
    if (!scope) return;
    scope.querySelectorAll('[data-edit]').forEach(b => { b.onclick = e => {
      e.stopPropagation();
      if (b.classList.contains('off')) { refuse(b.dataset.tip, b); return; }
      let args = {}; try { args = JSON.parse(b.dataset.editArgs || '{}'); } catch (x) { args = {}; }
      const tidy = !!b.getAttribute('data-tidy-armed') && !!S.armTidy && S.armTidy.key === armKey(b.dataset.edit, b.dataset.editId, args);
      lineEdit(b.dataset.edit, b.dataset.editId, args, null, tidy ? { tidy: true } : null, b);
    }; });
  }
  // a BAY's line edits: move it, review it, give it a partner, take it out — or, for a BAY on no line, make it one
  function shapeHTML(p) {
    if (!H.lineEdit) return '';
    /* A BAY ON NO LINE (2026-10-09 P0): its own line (MAKE IT A LINE), or a place on a line that already exists — JOIN A LINE arms
       the BELT tool with this BAY as the destination, so the next machine clicked on the floor is the one that hands it work */
    if (S.lone === p.id) return '<section class="wf-sec wf-shape"><h3>Put it on a line</h3><div class="wf-chips">'
      + editBtn('wrapLine', p.id, { id: p.id }, '▸ MAKE IT A LINE', 'an INBOX feeds this step and an OUTBOX takes its work')
      + (H.joinLine ? '<button type="button" class="wf-chip" id="wf-join" data-tip="arms BELT with this workstation as the destination — then click the machine on the floor that should hand it work">⊕ JOIN A LINE</button>' : '')
      + '</div><p class="wf-help dim">MAKE IT A LINE places an INBOX before it and an OUTBOX after it, belts laid — one UNDO takes it back.'
      + (H.joinLine ? ' JOIN A LINE belts it onto a line that is already on the floor: click the machine that should hand it work.' : '') + '</p></section>';
    return '<section class="wf-sec wf-shape"><h3>Shape the line</h3><div class="wf-chips">'
      + editBtn('moveStep', p.id, { id: p.id, dir: -1 }, '◂ EARLIER', 'swap this step with the one before it')
      + editBtn('moveStep', p.id, { id: p.id, dir: 1 }, 'LATER ▸', 'swap this step with the one after it')
      + editBtn('addLoop', p.id, { around: p.id }, '⟲ ADD A REVIEW', 'a REVIEWER checks this step\'s work and sends it back until it is approved (up to 3 times)')
      + editBtn('addBranch', p.id, { around: p.id, mode: 'copy' }, '⑂ SECOND OPINION', 'a second step gets the same job and a JOINER combines both results (COPY TO EACH)')
      + editBtn('addBranch', p.id, { around: p.id, mode: 'turns' }, '⑂ SHARE THE LOAD', 'a second step takes turns with this one and a MERGER passes each job on (TAKE TURNS)')
      + editBtn('removeStep', p.id, { id: p.id }, '✕ REMOVE STEP', 'take this step out; the step before it hands straight on')
      + '</div><p class="wf-help dim">Each change places real machines and belts on the floor and keeps every other belt where it is — one UNDO takes it back.</p></section>';
  }

  /* ---------- the footer: step-test the line (or the whole-line sample when the route is absent) ---------- */
  function paintFoot(f) {
    const foot = $('#wf-foot'); if (!foot) return;
    const c = comp(), W = WL();
    const s = S.session && S.session.lineId === S.lineKey ? S.session : null;
    let html = '<span class="wf-foot-note">' + (S.view === 'test' ? (testModeNow() === 'watch' && !(S.session && S.session.lineId === S.lineKey && WL() && WL().isLive(S.session)) ? 'WATCH IT is free: no agent runs.' : 'Real test runs count against the LINE BUDGET.') : 'Edits save as you go.') + '</span>';
    /* ONE TEST CONTROL (2026-09-28): the footer's single TEST opens the TEST view, whose modes say what each test is —
       WATCH IT (free) · STEP THROUGH (real, pauses) · SEND A REAL JOB (real, lands in the OUTBOX). */
    if (c && S.seam !== null) {
      html += S.view === 'test' ? '<button type="button" class="bb sm" id="wf-back">◂ SETUP</button>'
        : '<button type="button" class="bb sm refit-primary" id="wf-test">' + (s && W.isLive(s) ? '▶ TEST · ' + s.state.toUpperCase() : '▶ TEST') + '</button>';
    }
    if (c && S.view !== 'test' && H.lineEdit && S.sel) html += editBtn('tidy', S.sel, {}, '⌗ TIDY LINE', 'lay the whole line out afresh — its INBOX stays where it is', 'bb sm');
    html += '<button type="button" class="bb sm" id="wf-done">✓ DONE</button>';
    foot.innerHTML = html;
    wireEdits(foot);
    const b1 = $('#wf-test'); if (b1) b1.onclick = () => { H.sfx('click'); S.view = 'test'; paint(true); toCard(true); if (s && s.state === 'paused') refreshPaused(); };
    const b2 = $('#wf-back'); if (b2) b2.onclick = () => { H.sfx('click'); S.view = 'edit'; paint(true); toCard(); };
    $('#wf-done').onclick = () => { H.sfx('click'); close(); };
  }

  /* ---------- the body: the selected part's editor (or the step-test view) ---------- */
  /* an OPEN section stays open across a repaint of the SAME card (a floor edit, a server answer) — keyed by the
     section's class + its ordinal among same-class sections, so a card whose shape changed simply starts fresh */
  const detailsKeys = body => { const seen = {}; return Array.from(body.querySelectorAll('details')).map(d => { const c = d.className || '-'; seen[c] = (seen[c] || 0) + 1; return [c + '#' + seen[c], d]; }); };
  function paintBody(f) {
    const body = $('#wf-body'); if (!body) return;
    const cardKey = S.view + '|' + (S.sel || '');
    const agentSearch = body.dataset.card === cardKey && $('#wf-agent-find')?.value;
    const wasOpen = body.dataset.card === cardKey ? new Map(detailsKeys(body).map(([k, d]) => [k, d.open])) : null;
    body.dataset.card = cardKey;
    el._saveBay = el._saveGate = el._saveLimits = null;
    paintBodyInner(body, f);
    const find = $('#wf-agent-find');
    if (find && agentSearch) { find.value = agentSearch; find.oninput(); }
    if (wasOpen) for (const [k, d] of detailsKeys(body)) if (wasOpen.has(k) && d.open !== wasOpen.get(k)) d.open = wasOpen.get(k);
  }
  function paintBodyInner(body, f) {
    // The picker owns capability fallback; an older sidecar still offers WATCH IT and SEND A REAL JOB.
    if (S.view === 'test' && comp()) { paintTest(body, f); restoreDrafts(); return; }
    const p = prop(S.sel);
    if (!p) { body.innerHTML = '<p class="wf-help">Select a part of the line.</p>'; return; }
    if (p.t === 'bay') paintBay(body, f, p);
    else if (p.t === 'intake') paintTrigger(body, f, p);
    else if (p.t === 'loop' || p.t === 'joiner') paintGate(body, f, p);
    else paintPlain(body, f, p);
    restoreDrafts();
  }
  function restoreDrafts() { for (const n of $$('[data-keep]')) { const v = S.drafts[n.dataset.keep]; if (typeof v === 'string' && v !== n.value && n.dataset.keepRestore !== '0') n.value = v; } }
  function paintLive(f) {
    // a field has focus: refresh only the facts that follow the floor, never the field being typed in
    for (const n of $$('[data-live]')) { const fn = LIVE[n.dataset.live]; if (fn) { const h = fn(f, n); if (h != null) n.innerHTML = h; } }   // (null: leave it — the cursor is inside)
    wireLive();
    // the first read came while a job was being typed: its starts appear, and the typing goes on
    const job = $('#wf-send-in');
    if ($('.wf-starts-wait') && !startsReading()) {
      const at = job && document.activeElement === job ? [job.selectionStart, job.selectionEnd] : null;
      paintBody(f);
      const now = at && $('#wf-send-in');
      if (now) { now.focus({ preventScroll: true }); now.setSelectionRange(at[0], at[1]); }
    }
  }
  const LIVE = {};
  LIVE.send = (f, n) => (n.contains(document.activeElement) ? null : sendDynHTML(f));   // the SEND box follows the job; never rebuilt under the cursor
  function wireLive() {
    const b = $('#wf-pc');
    if (b && !b._wired) { b._wired = true; b.onclick = () => addWorkstation(b); }
    const home = $('#wf-home');
    if (home) home.onclick = () => {
      const p = prop(S.sel);
      if (!p || home.dataset.owner !== p.agentId || home.dataset.prop !== p.id) { paint(true); return; }
      const r = H.station().setHomeWorkstation(p.agentId,p.id);
      if (!r.ok) { refuse(r.msg); return; }
      H.sfx('click'); paint(true);
    };
    wireSend();
  }
  function saveOpenFields() {
    if (!el) return;
    if (el._saveName) el._saveName();
    if (el._saveBay) el._saveBay();
    if (el._saveLimits) el._saveLimits();
    if (el._saveGate) el._saveGate();
  }

  /* ===== BAY: who works here · the contract (GETS → DOES → HANDS OFF → TO) · try this step ===== */
  function contractRows(f, p) {
    const W = WL(), nb = f ? W.neighbours(f, p.id) : null;
    const d = f && f.docks[p.id];
    let gets = 'work addressed to ' + (p.agentId ? nameOf(p.agentId) : 'its agent') + ' (not on a line)';
    if (nb) {
      if (nb.detached && !nb.prev.length) gets = 'nothing — no INBOX reaches this step';
      else if (nb.first || !nb.prev.length) gets = f.trigger.propId ? 'the job from the INBOX' : 'nothing — no INBOX feeds this line';
      else gets = nb.prev.map(pid => { const pp = prop(pid) || {}; return (pp.hands ? pp.hands + ' from ' : 'the output of ') + dockLabel(f, pid); }).join(' or ');
      if (nb.backFrom && nb.backFrom.length) gets += ', or the draft sent back by the LOOP gate';
    }
    let to = 'no onward connection';
    if (nb && d) {
      const g = nb.gate;
      if (g && g.kind === 'loop') {
        const nx = g.next ? dockLabel(f, g.next) : (f.outbox.reached ? 'the OUTBOX' : 'nowhere yet');
        to = 'the LOOP gate: ' + (g.when === 'approved' ? 'on VERDICT: revise' : 'each pass') + ' back to ' + (g.backTo ? dockLabel(f, g.backTo) : '?') + ', else on to ' + nx
          + (g.escTo ? (g.when ? '; after ' + (g.max || 5) + ' tries unmet, ' + dockLabel(f, g.escTo) : '; its escalation lane to ' + dockLabel(f, g.escTo) + ' never runs (no pass condition)') : '');
      } else if (g && g.kind === 'join') to = 'the JOINER, then ' + (g.next ? dockLabel(f, g.next) : 'onward');
      else if (nb.next.length) to = nb.next.map(pid => dockLabel(f, pid)).join(' or ');
      else if (!d.agentId) to = 'decided once it has an agent';
      else if (f.outbox.reached && !d.deadEnd) to = 'the OUTBOX';
      // the belt IS there — the bay it leads to just has no agent yet (never "connect a belt" for a belt that exists)
      else if (f.probeNext && f.probeNext[p.id]) to = 'nowhere yet — ' + f.probeNext[p.id].map(pid => dockLabel(f, pid)).join(' or ') + ' needs an agent';
      else to = d.deadEnd ? 'nowhere — connect a belt to the next workstation or the OUTBOX' : 'no onward connection confirmed yet';
    }
    return { gets, to };
  }
  LIVE.gets = (f) => { const p = prop(S.sel); return p ? '→ <b>' + esc(contractRows(f, p).gets) + '</b>' : ''; };
  LIVE.to = (f) => { const p = prop(S.sel); return p ? '→ <b>' + esc(contractRows(f, p).to) + '</b>' : ''; };
  LIVE.compute = () => computeHTML(prop(S.sel));
  LIVE.asks = () => asksHTML(prop(S.sel));
  const computeHTML = p => deskHTML(p) + outsideHTML(p);
  // which starts leave this step without the web, said on the step once this workflow has one (0.17 review D8; equipmenthelp.js webGaps)
  function outsideHTML(p) {
    const a = p && agentOf(p.agentId);
    if (!a || typeof EquipmentHelp === 'undefined') return '';
    const fed = Object.values(H.plan?.()?.sendTo || {}).some(s => s.toLine === S.lineKey), f = flow();   // SEND TO: another workflow starts this one
    const said = EquipmentHelp.stepWeb({ station: H.station(), step: p, agent: a, agentName: nameOf(p.agentId), flow: f, starts: triggers(f), rules: ltMine().length, fed, prop });
    return said ? '<p class="wf-help wf-outside">' + esc(said) + '</p>' : '';
  }
  /* WHAT ITS SCHEDULES ASK FOR (0.17 hold): the job somebody typed for the schedule goes out with this step's instructions at every run, so it is
     in the schedule's row and beside the instructions. Changing one never changes the other. */
  const quoted = t => { t = String(t || '').replace(/\s+/g, ' ').trim(); return !t ? '' : '“' + esc(t.length > 160 ? t.slice(0, 159).trim() + '…' : t) + '”'; };
  function asksHTML(p) {
    const f = flow(), at = r => r.dockId ? r.dockId === p.id : r.agentId === p.agentId && entryDocks(f).includes(p.id);
    const mine = p && S.cron ? triggers(f).routines.filter(r => r.runsLine && (r.enabled || r.paused) && quoted(r.prompt) && at(r)) : [], more = mine.length - 3;
    return mine.slice(0, 3).map(r => '<p class="wf-help">Along with these instructions, the schedule “' + esc(r.name) + '” asks for: ' + quoted(r.prompt) + '</p>').join('')
      + (more > 0 ? '<p class="wf-help">…and ' + more + ' more schedule' + (more === 1 ? ' starts' : 's start') + ' this step.</p>' : '');
  }
  function deskHTML(p) {
    if (!p || !p.agentId) return '';
    if (p.deskId && H.station().deskMate?.(p) && H.hasCompute(p.agentId, p.id)) return '';
    const home = typeof Workstation !== 'undefined' && Workstation.homeChoice?.(H.station(),p);
    if (home?.here) return '<span class="wf-ok">' + esc(home.note) + '</span>';
    const needs = '<span class="wf-warnline">' + esc(nameOf(p.agentId)) + ' needs a desk in this room before this step can run.</span>';   // (org D9) one word, desk, for the line and its ⊕ key
    if (home) {
      const use = '<span class="wf-help">' + esc(home.note) + '</span><button type="button" class="bb sm" id="wf-home" data-owner="' +
        esc(p.agentId) + '" data-prop="' + esc(p.id) + '">' + esc(home.label) + '</button>';
      if (H.hasCompute(p.agentId,p.id)) return use;
      return needs + use + '<button type="button" class="bb sm" id="wf-pc">Give a separate desk</button>';
    }
    if (H.hasCompute(p.agentId, p.id)) return '<span class="wf-ok">✓ ' + esc(nameOf(p.agentId)) + ' has a workstation for this step.</span>';
    return needs + '<button type="button" class="bb sm refit-primary" id="wf-pc">⊕ GIVE ' + esc(String(nameOf(p.agentId)).toUpperCase()) + ' A DESK</button>';
  }
  function addWorkstation(b) {
    b.disabled = true;
    const res = H.requisitionPcFor(S.sel);
    if (res.ok) { H.sfx('chime'); H.flashTip('PC placed + assigned — compute is on', true); paint(true); }
    else { b.disabled = false; refuse(res.reason === 'no-room-for-a-desk' ? 'no clear 2×1 floor in this room — make space first' : 'could not place a PC here', b); }
  }
  /* MULTI-BAY (Andrew's ruling, 2026-09-22): each bay has ONE agent, but one agent may crew MANY bays — so an
     agent already on another bay is NOT disabled here; the row says where else it works ("also on WRITER bay").
     Picking it adds this bay to its docks; its body stays at its home dock and this bay lights when work lands. */
  function agentStatus(aid, bayId) {
    const others = H.station().props().filter(q => q.t === 'bay' && q.agentId === aid && q.id !== bayId);
    if (!others.length) return { busy: false, txt: 'free' };
    const other = others[0];
    const c = H.lineOfProp(other.id), ln = c ? H.lineNameOf(c) : null;
    // a named BAY is said by its NAME (conveyor-ui-15): "also on LINE A · Fact checker"; an unnamed one by its role, as before
    return { busy: false, also: true, txt: 'also on ' + (other.label ? (ln ? ln + ' · ' : '') + other.label : (ln ? ln + ' ' : '') + (other.role || 'another') + ' step') + (others.length > 1 ? ' +' + (others.length - 1) : '') };
  }
  /* WHAT A STEP'S INSTRUCTIONS ARE (2026-09-30, issue #28: "Are these BAY instructions being used instead of the Agent's Purpose
     or in addition to it?" · "It's not obvious when I'm supposed to include instructions in a BAY versus in the Dossier"): the
     agent works as itself — its own purpose and skills — and DOES is ADDED for every job at this step (router.stageBrief: prompt
     text riding the run, never a replacement). The line names the agent and quotes its purpose, so the two are never confused. */
  function addsOnTopHTML(p) {
    const a = p.agentId ? agentOf(p.agentId) : null, who = a ? '<b>' + esc(String(a.name || a.id).toUpperCase()) + '</b>' : 'Whoever works this step';
    const purpose = a && typeof a.purpose === 'string' ? a.purpose.replace(/\s+/g, ' ').trim() : '';
    const q = purpose ? ' — “' + esc(purpose.length > 90 ? purpose.slice(0, 90).replace(/\s+\S*$/, '') + '…' : purpose) + '” —' : '';
    return who + ' keeps their own purpose' + q + ' and skills. <b>DOES</b> is added on top, for every job at this step: put what this step needs here, and what '
      + (a ? esc(String(a.name || a.id).toUpperCase()) : 'the agent') + ' should do everywhere in ' + (a ? 'their' : 'the agent’s') + ' dossier.';
  }
  function paintBay(body, f, p) {
    const W = WL(), ri = p.role ? H.roleInfo(p.role) : null, agents = H.agents();
    const cur = p.agentId || '', canSummon = !!(ri && H.canSummon());
    const rows = agents.map(a => {
      const st = a.id === cur ? { busy: false, txt: 'Assigned to this step' } : agentStatus(a.id, p.id);
      return '<button type="button" class="wf-agent' + (a.id === cur ? ' on' : '') + (st.also ? ' also' : '') + '" data-aid="' + esc(a.id) + '" aria-pressed="' + (a.id === cur) + '">'
        + thumb(a.id, 42, 52, 'av')
        + '<span class="nm">' + esc(String(a.name || a.id).toUpperCase()) + '</span><span class="st' + (st.txt === 'free' ? ' free' : '') + '">' + esc(st.txt) + '</span></button>';
    }).join('') + (canSummon ? '<button type="button" class="wf-agent recruit" id="wf-recruit"><span class="av">+</span><span class="nm">RECRUIT</span><span class="st">a new ' + esc(p.role.toLowerCase()) + '</span></button>' : '');
    const pos = H.stepPositionOf(cur, p.id);   // THIS bay's position (multi-bay: the agent may crew another)
    const ph = pos === 'entry' ? 'The arriving job is the task. What does this step always do with it?' : pos === 'chain' ? "Work arrives as the previous step's output. What does this step do with it?" : 'What this step does with arriving work' + (ri ? ' — e.g. ' + ri.desc : '');
    const st = W.starters(p.role);
    const cr = contractRows(f, p);
    const tr = tryInfo(f, p);
    const paired = p.deskId && H.station().deskMate?.(p);
    body.innerHTML = '<section class="wf-sec"><h3><span class="n">STEP ' + (f ? f.order.indexOf(p.id) + 1 : 1) + '</span>' + (paired ? 'Linked workstation' : 'Choose an agent') + '</h3>'
      + (paired ? '<p class="wf-help">This step uses ' + esc(nameOf(p.agentId)) + '’s desk. Changing the agent unlinks the desk.</p>' : '<p class="wf-help">An agent can use several workstations without moving their home desk.</p>')
      + (ri ? '<p class="wf-help">Suggested role: <b>' + esc(p.role) + '</b> — ' + esc(ri.desc) + '.</p>' : '')
      + (agents.length > 8 ? '<input id="wf-agent-find" class="refit-input wf-find" type="search" placeholder="Find an agent" aria-label="Find an agent" />' : '')
      + '<div class="wf-agents" id="wf-agents">' + (agents.length || canSummon ? rows : '<p class="wf-help">No agents yet — recruit one from CREW.</p>') + '</div>'
      + '<details class="wf-more"><summary>Assign by agent ID</summary><div class="wf-row"><input id="wf-aid" class="refit-input" type="text" maxlength="40" placeholder="agent id" value="' + esc(cur) + '" />'
      + '<button type="button" class="bb sm" id="wf-aid-ok">▸ ASSIGN</button><button type="button" class="bb sm" id="wf-aid-clear">UNASSIGN</button></div><div class="refit-error" id="wf-aid-err">unknown agent — pick one above, or check the id</div></details>'
      + '<div class="wf-compute" data-live="compute">' + computeHTML(p) + '</div></section>'
      + '<section class="wf-sec"><h3>Instructions</h3>'
      + '<label class="refit-field" for="wf-bay-name">NAME <input id="wf-bay-name" data-name-for="' + esc(p.id) + '" class="refit-input" type="text" maxlength="48" aria-label="Step name" value="' + esc(p.label || '') + '" placeholder="Name this step" /></label>'
      + '<details class="wf-more wf-starters"><summary>Role &amp; templates' + (p.role ? ' · ' + esc(p.role) : '') + '</summary>'
      // the step's ROLE is its name on the line (and which starters it offers) — click the pressed one again to clear it. A role
      // the inserter does not offer (SPLIT THE JOB's PLANNER, an older blueprint's CREW / FIXER) is shown pressed too, never roleless
      + (H.station().setPropRole ? '<div class="wf-chips wf-roles" aria-label="This step’s role">' + (p.role && STEP_ROLES.indexOf(p.role) < 0 ? STEP_ROLES.concat([p.role]) : STEP_ROLES).map(r => '<button type="button" class="wf-chip" data-role="' + esc(r) + '" aria-pressed="' + (p.role === r) + '">' + esc(r) + '</button>').join('') + '</div>' : '')
      + '<div class="wf-chips" aria-label="Starters">' + st.map((x, i) => '<button type="button" class="wf-chip" data-st="' + i + '">' + esc(x.label) + '</button>').join('') + '</div>'
      + '</details><div class="wf-contract">'
      + '<div class="row"><span class="lab">GETS</span><span class="val ro" data-live="gets">→ <b>' + esc(cr.gets) + '</b></span></div>'
      + '<div class="row"><label class="lab" for="wf-does">DOES</label><span class="val"><textarea id="wf-does" data-keep="does:' + esc(p.id) + '" maxlength="2000" rows="4" placeholder="' + esc(ph) + '">' + esc(p.brief || '') + '</textarea></span></div>'
      + '<div class="row"><label class="lab" for="wf-hands">OUTPUT</label><span class="val"><input id="wf-hands" data-keep="hands:' + esc(p.id) + '" type="text" maxlength="160" placeholder="optional — e.g. a 200-word draft" value="' + esc(p.hands || '') + '" /></span></div>'
      + '<div class="row"><span class="lab">TO</span><span class="val ro" data-live="to">→ <b>' + esc(cr.to) + '</b></span></div></div>'
      + '<p class="wf-help wf-adds">' + addsOnTopHTML(p) + '</p>'
      + '<div class="wf-asks" data-live="asks">' + asksHTML(p) + '</div>'
      + '<details class="wf-more"><summary>How handoffs work</summary><p class="wf-help dim">The output instruction is added as <i>' + esc((typeof Pipeline !== 'undefined' && Pipeline.HANDS_LEAD) || "When you're done, hand off: ") + '…</i></p>'
      + (f && f.order.length > 1 ? '<p class="wf-help dim">A direct COMMS message to this agent runs only this step. The whole line runs from its INBOX: send it a job there, or let a schedule or channel start it.</p>' : '')
      + '</details></section>' + shapeHTML(p) + tr.html;
    wireEdits(body);
    const bayName = $('#wf-bay-name');
    let savedName = p.label || '';
    const saveName = () => { const v = bayName.value.trim(); if (v === savedName) return; const r = H.station().setPropLabel(p.id, v); if (r && r.ok) { savedName = r.label || ''; paint(false); said(v ? 'step named — ' + (r.label || v) : 'step name cleared', false, $('#wf-bay-name') || bayName); } else { bayName.value = savedName; said((r && r.msg) || 'name not saved', true, bayName); } };
    bayName.addEventListener('blur', saveName);
    bayName.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); saveName(); } if (e.key === 'Escape') { e.stopPropagation(); bayName.value = savedName; bayName.blur(); } });
    const join = $('#wf-join');
    if (join) join.onclick = () => {
      const ok = H.joinLine(p.id);
      if (!ok) { H.sfx('bad'); note('BELT could not be armed for this workstation', true, join); return; }
      note('BELT is ready. Click the workstation or INBOX that should send work here. ESC cancels.', false, join);
    };
    $$('[data-role]').forEach(b => b.onclick = () => {
      const res = H.station().setPropRole(p.id, b.getAttribute('aria-pressed') === 'true' ? '' : b.dataset.role);
      if (res && res.ok) { H.sfx('click'); H.flashTip(res.role ? 'this step is the ' + res.role : 'role cleared', true); paint(true); } else H.sfx('bad');
    });
    function confirmAgent(aid) {
      if (!p.agentId || p.agentId === aid || typeof Workstation === 'undefined') return true;
      const warning = Workstation.reassignment?.([{id:p.id,aid}], 'editor', S.cron);
      if (warning) H.flashTip(warning, false);
      return !warning;
    }
    $$('.wf-agent[data-aid]').forEach(b => b.onclick = () => {
      if (!confirmAgent(b.dataset.aid)) return;
      const res = H.station().assignPropAgent(p.id, b.dataset.aid, {onboard:true});
      if (res && res.ok) { H.sfx('click'); H.flashTip('step → ' + nameOf(b.dataset.aid), true); paint(true); } else H.sfx('bad');
    });
    const find = $('#wf-agent-find');
    if (find) find.oninput = () => { const q = find.value.trim().toLowerCase(); $$('.wf-agent[data-aid]').forEach(b => { b.hidden = !b.textContent.toLowerCase().includes(q); }); };
    const rec = $('#wf-recruit');
    if (rec) rec.onclick = () => {
      rec.disabled = true;
      if (!confirmAgent('recruit')) { rec.disabled=false; return; }
      const a = H.summonForRole(p.role, ri), res = a && H.station().assignPropAgent(p.id, a.id, {onboard:true});
      if (res && res.ok) { H.sfx('chime'); H.flashTip(a.name + ' recruited and assigned to this step', true); paint(true); }
      else { rec.disabled = false; refuse(a ? 'recruited, but the workstation refused the assignment' : 'recruit failed — pick an agent above', rec); }
    };
    const aid = $('#wf-aid'), aerr = $('#wf-aid-err');
    aid.oninput = () => aerr.classList.remove('show');
    $('#wf-aid-ok').onclick = () => { if (!confirmAgent(aid.value.trim())) return; const res = H.station().assignPropAgent(p.id, aid.value.trim(), {onboard:true}); if (res && res.ok) { H.sfx('click'); paint(true); } else { aerr.classList.add('show'); H.sfx('bad'); } };
    $('#wf-aid-clear').onclick = () => { if (!confirmAgent('')) return; H.station().assignPropAgent(p.id, ''); H.sfx('click'); paint(true); };
    wireLive();
    // the contract: DOES (the standing brief) + HANDS OFF save on blur / Ctrl-Enter / close
    const does = $('#wf-does'), hands = $('#wf-hands');
    const saveBay = () => {
      const pp = prop(p.id); if (!pp) return;
      let changed = false;
      if (does && does.value.trim() !== (pp.brief || '')) { const r = H.station().setPropBrief(p.id, does.value); changed = !!(r && r.ok); }
      if (hands && hands.value.replace(/\s+/g, ' ').trim() !== (pp.hands || '') && H.station().setPropHands) { const r = H.station().setPropHands(p.id, hands.value); changed = changed || !!(r && r.ok); }
      if (changed) { H.sfx('click'); H.flashTip('step saved', true); }
    };
    el._saveBay = saveBay;
    for (const n of [does, hands]) {
      n.addEventListener('blur', saveBay);
      n.addEventListener('keydown', e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey || n === hands)) { e.preventDefault(); saveBay(); } if (e.key === 'Escape') { e.stopPropagation(); n.blur(); } });
      n.addEventListener('input', () => { S.drafts[n.dataset.keep] = n.value; });
    }
    $$('[data-st]').forEach(b => b.onclick = () => {
      const x = st[+b.dataset.st]; if (!x) return;
      does.value = x.does; hands.value = x.hands;
      S.drafts[does.dataset.keep] = x.does; S.drafts[hands.dataset.keep] = x.hands;
      saveBay(); H.sfx('click');
    });
    tr.wire();
  }

  /* ===== TRY THIS STEP — a real single run (POST /api/routing/steptest {single:true}) ===== */
  function tryInfo(f, p) {
    const c = comp(), W = WL();
    const none = { html: '', wire() {} };
    if (!c || !p.agentId || S.seam !== true) return none;
    const t = testOf(p.id), src = stepInput(f,p.id);
    const pending = !!S.trying[p.id], err = S.tryErr[p.id];
    const nb = f ? W.neighbours(f, p.id) : null;
    const nextPid = nb && nb.gate && nb.gate.kind === 'loop' ? nb.gate.next : nb && nb.next.length === 1 ? nb.next[0] : null;
    // Test output and coaching stay pinned to this bay's own attempt.
    let inputHtml;
    if(src)inputHtml='<details><summary>Next test will receive</summary><div class="wf-io out">'+esc(src.text)+'</div></details>';
    else if(nb && (nb.first || !nb.prev.length)) inputHtml='<p class="wf-help">Add the job to the <button type="button" class="wf-link" data-go="'+esc(f.trigger.propId||'')+'">Inbox</button> first.</p>';
    else inputHtml = '<p class="wf-help">This step\'s input is ' + esc(dockLabel(f, nb.prev[0])) + '\'s output. <b>Test that step first</b>, then its result flows in here.</p>'
      + '<div class="wf-row"><button type="button" class="bb sm" data-go="' + esc(nb.prev[0]) + '">◂ Go to ' + esc(dockLabel(f, nb.prev[0])) + '</button></div>';
    let outHtml = '';
    if (pending) outHtml = '<div class="wf-log"><span class="wf-spin"></span>' + thumb(p.agentId, 16, 20, 'wf-ithumb') + esc(nameOf(p.agentId)) + ' is working… (a real run)</div>';
    else if (err) outHtml = '<div class="wf-warnline">✕ ' + esc(err) + '</div>';
    else if (t) {
      // the three canonical verdicts (sidecar/routing/verdict.js): a reviewer that answers BLOCKED holds the work at its gate (GitHub #122)
      const v = /VERDICT:\s*(approved|revise|blocked)/i.exec(t.output || ''), held = !!v && v[1].toLowerCase() === 'blocked';
      outHtml = '<details><summary>View received data</summary><div class="wf-io out">'+esc(t.input||'No recorded input')+'</div></details>'+
        '<div class="wf-from"><span>LAST TEST · OUTPUT</span><span class="src">' + (t.ms ? Math.round(t.ms / 1000) + 's' : '') + '</span></div>'
        + '<div class="wf-io out">' + esc(t.output || '(empty reply)') + '</div>'
        + '<div class="wf-meta"><span>cost <b>' + (typeof t.usd === 'number' ? RunOutcome.costWords(t, t.usd, 4) : '$?') + '</b></span><span>' + (t.tools || 0) + ' tool call' + (t.tools === 1 ? '' : 's') + '</span><span>' + esc(nameOf(t.agentId || p.agentId)) + '</span></div>'
        + (v ? '<div class="wf-verdict">VERDICT: ' + esc(v[1].toUpperCase()) + '</div>' : '')
        + (currentTests.get(t)!==basis(f,p.id)?'<p class="wf-help">Past test. Test again to use this handoff.</p>':held ? '<div class="wf-flowon">↳ A reviewer BLOCKED this: on the line the work would be HELD here — not sent on, not shipped.</div>' : nextPid ? '<div class="wf-flowon">↳ This is now <b>' + esc(dockLabel(f, nextPid)) + '</b>\'s test input.</div><div class="wf-row"><button type="button" class="bb sm refit-primary" data-go="' + esc(nextPid) + '">Next: set up ' + esc(dockLabel(f, nextPid).split(' · ')[0]) + ' ▸</button></div>'
          : '<div class="wf-flowon">↳ This is what would land in the OUTBOX.</div>');
    } else outHtml = '<p class="wf-help">Runs ' + esc(nameOf(p.agentId)) + ' once with this step\'s real brief and model, for real cost. Nothing else on the line runs.</p>';
    const canRun = !!src && !pending && !S.busy;
    const html = '<section class="wf-sec wf-try"><h3>Try this step</h3>' + inputHtml
      + '<div class="wf-row"><button type="button" class="bb sm' + (t ? '' : ' refit-primary') + '" id="wf-run"' + (canRun ? '' : ' disabled') + '>▶ ' + (t ? 'TEST IT AGAIN' : 'TEST THIS STEP') + '</button>'
      + (!pending && !err && t?.jobId && t.runId && t.agentId===p.agentId?'<button type="button" class="bb sm" id="wf-coach">Improve output</button>':'') + '</div>' + outHtml + '</section>';
    return { html, wire() {
      $$('[data-go]').forEach(b => { if (!b._go) { b._go = true; b.onclick = () => { if (b.dataset.go) select(b.dataset.go); }; } });
      const coach=$('#wf-coach');
      if(coach)coach.onclick=()=>{saveOpenFields();H.openStudio(p.id,S.testJob[S.lineKey],t.jobId,p.id,t.runId);};
      const run = $('#wf-run');
      if (run) run.onclick = () => {
        saveOpenFields();
        const text=stepInput(flow(),p.id)?.text.trim()||'';
        if (!text) { refuse('give this step a test input first', run); return; }
        tryStep(p.id, p.agentId, text);   // startAt = THIS bay (multi-bay: the agent may crew another)
      };
    } };
  }
  function tryStep(pid, agentId, text) {
    const c = comp(); if (!c) return;
    saveOpenFields();
    const f=flow(), signature=basis(f,pid), original=(S.testJob[S.lineKey]||'').trim();
    for(const id of f.order.slice(f.order.indexOf(pid)))currentTests.delete(testOf(id));
    S.trying[pid] = true; delete S.tryErr[pid]; S.busy = true; paint(true);
    H.planGate(c).then(gate => {
      if (gate && gate.refuse) throw new Error(gate.refuse);
      return api('/api/routing/steptest', 'POST', { line: c.key, text, startAt: pid, single: true, original });
    }).then(r => {
      if (!r.j || !r.j.ok || !r.j.session) throw new Error((r.j && r.j.error) || 'step test refused (HTTP ' + r.status + ')');
      return waitDone(r.j.session);
    }).then(sess => {
      const h = (sess.hops || []).find(x => x.dockId===pid && x.agentId===agentId);
      if (sess.state!=='done' || !h || h.error || !h.output?.trim())throw new Error(sess.error||'No completed reply. Check this step and try again.');
      if(!el || c.key!==S.lineKey || signature!==basis(flow(),pid))throw new Error('The line changed. Test this step again.');
      tests[pid] = { jobId:sess.jobId, runId:h.runId, input: h.input != null ? h.input : text, output: String(h.output || ''), usd: typeof h.usd === 'number' ? h.usd : null, unmetered: h.unmetered, spendUnknown: h.spendUnknown, tools: Array.isArray(h.tools) ? h.tools.length : (+h.tools || 0), ms: h.ms || null, agentId: h.agentId, at: sess.updatedAt || null };
      currentTests.set(tests[pid],signature);
      saveTests(); H.sfx('chime');
    }).catch(e => { S.tryErr[pid] = String((e && e.message) || e); H.sfx('bad'); })
      .then(() => { delete S.trying[pid]; S.busy = false; paint(true); });
  }
  // poll a single-run session to its end (contract: ~700 ms while running)
  function waitDone(sess) {
    return new Promise((resolve, reject) => {
      let n = 0;
      const tick = s => {
        if (!s) return reject(new Error('session lost'));
        if (!WL().isLive(s) || (s.single && s.state !== 'running')) return resolve(s);
        // the panel closed: stop polling (a closed panel must not keep asking the sidecar for ~14 minutes). The run itself
        // is real and carries on — its result lands in COMMS and the run history (sweep 2026-09-25)
        if (!el) return reject(new Error('the panel was closed while this step ran — it kept running; its result is in COMMS'));
        if (++n > 1200) return reject(new Error('the step is still running — check COMMS'));
        setTimeout(() => api('/api/routing/steptest/' + encodeURIComponent(s.id)).then(r => tick(r.j && r.j.session)).catch(reject), 700);
      };
      tick(sess);
    });
  }

  /* ===== THE TRIGGER (INBOX): name lives in the header; here — schedules, channels, the test job, LINE BUDGET ===== */
  function channelRowsHtml(tr) {
    return tr.chanRows.map(r => '<div class="trg-row"><span class="trg-state' + (r.connected ? ' on' : '') + '">' + (r.connected ? '●' : '○') + '</span> <b>' + esc(r.label) + '</b>'
      + '<div class="trg-row-meta">' + (r.answersAs ? 'answers as ' + esc(String(r.answersAs).toUpperCase()) : 'no fixed agent') + ' · '
      + (r.filtered ? 'message rules apply to this line' : r.feeds === true ? 'a message runs this whole line' : r.feeds === false ? 'not this line’s first step — a message runs only that agent' : 'the floor routes it')
      + (r.connected ? '' : ' · <span class="trg-warn">not connected</span>') + '</div></div>').join('');
  }
  function triggerFeedText(p, tr) {
    const incoming = Object.values((H.plan() || {}).sendTo || {}).filter(s => s.intakeId === p.id);
    if (incoming.length) {
      const incomingNames = incoming.map(s => { const st = H.station(); return (st && st.lineName ? st.lineName(s.fromLine) : null) || 'another line'; });
      return '✓ FED — ' + [...new Set(incomingNames)].join(' / ') + ' sends its finished work here.';
    }
    if (tr.events.length || tr.schedules.length || tr.channels.length) return '✓ FED — this workflow has an automatic start.';
    if (tr.held && tr.held.length) return 'Waiting for the automatic starts shown above.';
    if (!S.lt || !S.chans || !S.cron || S.ltReadError) return 'Automatic starts are not yet confirmed.';
    return (tr.offSchedules || []).length ? 'SCHEDULE OFF — this line’s schedule is saved, but scheduling is off for the whole station. Turn it on above.'
      : 'No automatic start is active for this workflow.';
  }
  function paintTrigger(body, f, p) {
    const W = WL(), tr = triggers(f), c = comp();
    const docks = f ? f.order.map(pid => f.docks[pid]).filter(d => d.agentId) : [];
    const firstName = docks.length ? ((prop(docks[0].propId) || {}).label || docks[0].role) : '';   // the first step by its NAME, else its role (conveyor-ui-15)
    // FIRES AT a BAY (multi-bay): S.trgDock is the chosen dock's prop id — the writer's two bays are two choices
    const entries = entryDocks(f);
    if (!S.trgDock || !docks.some(d => d.propId === S.trgDock)) S.trgDock = entries[0] || (docks[0] && docks[0].propId) || null;
    const trgAgent = () => { const d = docks.find(x => x.propId === S.trgDock); return d ? d.agentId : null; };
    const armed = !!(S.cron && S.cron.enabled && !S.cron.halted);
    const routines = tr.routines;
    const rtRows = (!S.cron || !routines.length) ? ''
      : routines.map(r => {
        const said = H.human(r.display);
        return '<div class="trg-row"><span class="trg-state' + (r.enabled && armed ? ' on' : '') + '">' + (r.enabled ? (armed ? '●' : '◍') : '○') + '</span> <b>' + esc(r.name) + '</b>'
          + '<div class="trg-row-meta"><span' + (said !== r.display ? ' data-tip="' + esc(r.display) + '"' : '') + '>' + esc(said) + '</span> · fires at ' + thumb(r.agentId, 16, 20, 'wf-ithumb') + esc(nameOf(r.agentId))
          + (r.startsLine ? (armed ? ' · <b class="wf-okc">runs the whole line</b>' : ' · <span class="trg-warn">saved — scheduler OFF</span>')
            : r.waits ? ' · <span class="trg-warn">' + esc(r.waits) + '</span>'   // enabled, but no run starts until a person acts: said as SCHEDULES says it
            : r.runsLine && !r.atEntry ? ' · <span class="trg-warn">runs from a mid-line step</span>' : r.runsLine ? '' : ' · <span class="dim">runs only that agent</span>')
          + (r.enabled ? '' : ' · paused') + '</div>'
          + (r.runsLine && quoted(r.prompt) && !r.name.includes(r.prompt.trim()) ? '<div class="trg-row-meta">Asks for: ' + quoted(r.prompt) + '</div>' : '') + '</div>';
      }).join('');
    // the switch next to the schedule it blocks: the same POST /api/cron/arm the AUTOMATION panel uses, then re-read the truth
    const wireArm = () => { const b = $('#trg-arm'); if (!b || b._wired) return; b._wired = true; b.onclick = () => AutoJobs.armDoor(b, () => Harness.api.get('/api/cron'), () => routines.filter(r => r.enabled).length, () => {
      b.disabled = true; b.textContent = '… turning on';
      api('/api/cron/arm', 'POST', { enabled: true }).then(({ status, j: r }) => {
        if (status === 200 && r && r.ok) { H.sfx('chime'); S.trgMsg = { t: '✓ scheduling is on — saved schedules will fire at their times', bad: false }; }
        else { H.sfx('bad'); S.trgMsg = { t: 'could not turn scheduling on' + (r && r.error ? ' — ' + r.error : ''), bad: true }; }
        refreshServerFacts();
      }).catch(() => { H.sfx('bad'); S.trgMsg = { t: 'the station did not answer — scheduling was not changed', bad: true }; paint(true); });
    }); };
    setTimeout(wireArm, 0);
    const feedTxt = triggerFeedText(p, tr);
    const dockChip = d => '<button type="button" class="bb sm trg-dock' + (d.propId === S.trgDock ? ' active' : '') + '" data-dock="' + esc(d.propId) + '" data-aid="' + esc(d.agentId) + '">' + thumb(d.agentId, 16, 20, 'wf-ithumb') + esc(dockLabel(f, d.propId)) + '</button>';   // the BAY, not just the agent: one agent may crew several (sweep 2026-09-25)
    const dockHint = pid => { const order = docks.map(d => d.propId), i = order.indexOf(pid); if (i <= 0) return 'starts at the first step — the whole line runs, ' + docks.length + ' step' + (docks.length === 1 ? '' : 's');
      return 'skips ' + order.slice(0, i).map(x => dockLabel(f, x)).join(' and ') + ' — the line runs from ' + dockLabel(f, pid) + ' on (' + (docks.length - i) + ' of ' + docks.length + ' steps)'; };
    const LD = (typeof Pipeline !== 'undefined' && Pipeline.LINE_LIMIT_DEFAULTS) || { maxHops: 6, maxUsdPerMessage: 2, maxUsdPerDay: null };
    const LC = (typeof Pipeline !== 'undefined' && Pipeline.LINE_LIMIT_CEILINGS) || { maxHops: 24, maxUsdPerMessage: 50, maxUsdPerDay: 500 };
    const lim0 = (p.limits && typeof p.limits === 'object') ? p.limits : {};
    const limVal = k => (typeof lim0[k] === 'number' && isFinite(lim0[k]) && lim0[k] > 0) ? String(lim0[k]) : '';
    const lbDefaultNote = 'blank = station default · ceilings ' + LC.maxHops + ' stages / $' + LC.maxUsdPerMessage + ' / $' + LC.maxUsdPerDay + ' a day, never above the global pool — saved on Enter / blur';
    const limField = (id, k, label, ph, step) => '<label class="refit-field lb-field" for="' + id + '">' + label
      + '<input id="' + id + '" class="refit-num lb-num" ' + (step === '1' ? 'type="number" min="0" step="1"' : 'type="decimal" inputmode="decimal" autocomplete="off"') + ' data-k="' + k + '" placeholder="' + esc(ph) + '" value="' + esc(limVal(k)) + '" /></label>';
    /* SEND IT A JOB (2026-09-30, issue #28: "I still haven't figured out how to add a new work item to an INBOX"): the INBOX card
       opens on the one thing a Commander came to do — type the job, send it down the line. It is the same real job the TEST view's
       RUN ONE REAL JOB sends (H.runSample → POST /api/routing/sample: real agents, real cost, delivered to the OUTBOX), its verdict
       read back from the server; the text is also this line's test job (TEST THIS STEP and the TEST view start from it). The
       automatic starts (schedule, channel, folder) follow it. */
    const sendHTML = '<section class="wf-sec wf-send"><h3><span class="n">INBOX</span>Send a job</h3>'
      + '<textarea id="wf-send-in" class="refit-input refit-brief" rows="3" maxlength="2000" aria-label="The job to send down this line" placeholder="What should the line work on? e.g. Find this week’s most useful research on sleep and memory.">'
      + esc(S.testJob[S.lineKey] || '') + '</textarea>'
      + '<div data-live="send">' + sendDynHTML(f) + '</div></section>';
    const wireInbox = () => { const job = $('#wf-send-in'); job.addEventListener('input', () => { S.testJob[S.lineKey] = job.value; saveTests(); }); wireSend(); };   // the job to send (it is also this line's test job)
    if (startsReading()) {
      body.innerHTML = sendHTML + '<section class="wf-sec wf-starts-wait" id="wf-starts"><h3>Or start it automatically</h3><p class="wf-help" role="status">Reading what starts this workflow…</p></section>';
      return wireInbox();
    }
    body.innerHTML = sendHTML + '<section class="wf-sec" id="wf-starts"><h3>Or start it automatically</h3>'
      + '<p class="wf-help">Any of these runs the <b>whole line</b> by itself. A direct COMMS message only runs the agent you message.</p>'
      + startHead('A schedule', !S.cron ? 'reading…' : routines.length ? '' : 'none yet', 'rt',
        '<button type="button" class="bb sm' + (S.trgOpen ? ' active' : '') + '" id="trg-new" aria-expanded="' + S.trgOpen + '" aria-controls="trg-form">⊕ ADD A SCHEDULE</button><button type="button" class="bb sm" id="trg-auto">MANAGE</button>')
      + '<div class="trg-list" id="wf-routines">' + rtRows + '</div>'
      + (S.cron && !armed && routines.some(r => r.startsLine && r.enabled !== false)
        ? '<div class="wf-warnline trg-armline">Scheduling is ' + (S.cron.halted ? 'STOPPED' : 'OFF') + ' for the whole station, so ' + (routines.filter(r => r.startsLine).length === 1 ? 'this schedule' : 'these schedules') + ' will not run. <button type="button" class="bb sm refit-primary" id="trg-arm">▶ TURN SCHEDULING ON</button></div>' : '')
      + '<div id="trg-form" class="trg-form"' + (S.trgOpen ? '' : ' hidden') + '>'
        + '<label class="trg-form-k" for="trg-prompt">What task should start each run?</label>'
        + '<p class="wf-help">Each time you choose, the workflow runs this same request. Each run can cost money. Use the INBOX for different requests.</p>'
        + '<button type="button" class="bb sm" id="wf-use-inbox">Use Inbox text</button>'
        + '<textarea id="trg-prompt" data-keep="trgprompt:' + esc(p.id) + '" class="refit-input refit-brief" maxlength="2000" rows="3" placeholder="e.g. Find this week’s AI news and summarize the three biggest stories."></textarea>'
        + '<div class="rt-when trg-when" id="trg-when"><div class="trg-form-k">WHEN SHOULD IT RUN?</div>'
        + (typeof SchedPicker !== 'undefined' ? SchedPicker.html({ inputId: 'trg-sched', compact: true }) : '<input id="trg-sched" class="refit-input" type="text" maxlength="80" placeholder="schedule — every 30m · 0 9 * * * · in 2h" />')
        + '</div><div class="trg-preview" id="trg-preview"></div>'
        + (docks.length > 1 ? '<details class="wf-more"><summary>Run by · ' + esc(nameOf(trgAgent())) + '</summary><p class="wf-help">Usually, start with the first step. Choosing a later step skips the steps before it.</p><div class="wf-chips" id="trg-docks">' + docks.map(dockChip).join('') + '</div><div class="wf-help trg-dock-hint" id="trg-dock-hint">' + esc(dockHint(S.trgDock)) + '</div></details>'
          : docks.length === 1 ? '<div class="wf-help">fires at ' + thumb(docks[0].agentId, 16, 20, 'wf-ithumb') + '<b>' + esc((firstName ? firstName + ' · ' : '') + nameOf(docks[0].agentId)) + '</b> — this line’s first step</div>'
          : '<div class="wf-warnline">Assign an agent to a connected workstation first. A schedule needs an agent to start the work.</div>')
        /* ONE ARM RULE (org P16, 2026-10-14 — the SCHEDULES form's rule, one server seam): the first save on a scheduling switch nobody
           ever set turns it ON; after the Commander turned it OFF a save keeps it off and offers ▶ TURN SCHEDULING ON; an E-STOP is
           never lifted from here. One SAVE SCHEDULE key — the help line says which of the three this save will do (GET /api/cron armSet). */
        + ((S.cron && !S.cron.enabled && !S.cron.halted)
          ? '<div class="wf-help dim">' + (S.cron.armSet ? 'Scheduling is off — you turned it off. Saving keeps it off; press ▶ TURN SCHEDULING ON when you want it to run.'
            : 'Scheduling is off. Saving turns it on for the whole station, so every saved schedule runs at its time.') + '</div>'
          : (S.cron && S.cron.halted) ? '<div class="wf-help dim">Scheduling is stopped (E-STOP). Saving keeps it stopped — turn scheduling on in WORK › AUTOMATIONS › SCHEDULES.</div>' : '')
        + '<div class="wf-row"><button type="button" class="bb sm refit-primary" id="trg-create"' + (docks.length ? '' : ' disabled') + '>▸ SAVE SCHEDULE</button><button type="button" class="bb sm" id="trg-cancel">CANCEL</button></div>'
        + '</div><div class="wf-help trg-msg' + (S.trgMsg && S.trgMsg.bad ? ' bad' : '') + '" id="trg-msg"' + (S.trgMsg ? '' : ' hidden') + '>' + esc(S.trgMsg ? S.trgMsg.t : '') + '</div></div>'
      + startHead('A channel message', !S.chans ? 'checking…' : tr.chanRows.length ? '' : 'none connected', 'ch',
        '<button type="button" class="bb sm" id="trg-chan">CONNECT A CHANNEL ▸</button>' + (S.lineKey && (!S.ltForm || S.ltForm.kind !== 'channel') ? '<button type="button" class="bb sm" id="lt-new-channel">⊕ MESSAGE RULE</button>' : ''))
      + '<div class="trg-list" id="wf-chans">' + channelRowsHtml(tr) + '</div>'
      + (S.lineKey ? '<div class="trg-list" id="lt-channels">' + ltListHtml('channel') + '</div>' + (S.ltForm && S.ltForm.kind === 'channel' ? ltFormHtml('channel') : '') : '') + '</div>'
      + (S.lineKey ? ltSectionHtml() : '')
      + '<p class="wf-help dim" id="trg-feed">' + esc(feedTxt) + '</p></section>'
      + projectSectionHtml(p)
      + '<details class="wf-sec refit-workflow-advanced"><summary>Optional limits · LINE BUDGET</summary>'
      + limField('lb-hops', 'maxHops', 'max stages after the first', String(LD.maxHops), '1')
      + limField('lb-msg', 'maxUsdPerMessage', '$ per message, whole line', LD.maxUsdPerMessage.toFixed(2), '0.05')
      + limField('lb-day', 'maxUsdPerDay', '$ per day, this line', 'off', '0.50')
      + '<div class="wf-help lb-note" id="lb-note">' + esc(lbDefaultNote) + '</div></details>';
    wireInbox();
    $$('[data-go]').forEach(b => b.onclick = () => { if (b.dataset.go) select(b.dataset.go); });
    // LINE BUDGET: one save for the three fields; the saved (clamped) answer is re-painted INTO the fields
    const lbNums = $$('.lb-num'), lbNote = $('#lb-note');
    let lbSaved = JSON.stringify(Object.keys(lim0).length ? lim0 : null);
    const lbName = k => k === 'maxHops' ? 'stages' : k === 'maxUsdPerMessage' ? '$ per message' : '$ per day';
    const saveLimits = () => {
      if (!lbNums.length || typeof H.station().setPropLimits !== 'function') return;
      const raw = {};
      let wrong = '';   // what cannot be read clears nothing: the saved limits stay, and the field keeps its text
      for (const n of lbNums) {
        const v = U.money(n); n.classList.toggle('is-error', !!v.why);
        if (v.why) wrong = wrong || lbName(n.dataset.k) + ': ' + v.why + '. Nothing was saved.'; else if (v.n > 0) raw[n.dataset.k] = v.n;
      }
      if (wrong) { H.sfx('bad'); if (lbNote) lbNote.textContent = wrong; return; }
      const res = H.station().setPropLimits(p.id, Object.keys(raw).length ? raw : null);
      if (!res || !res.ok) { H.sfx('bad'); return; }
      const next = JSON.stringify(res.limits || null);
      for (const n of lbNums) { const k = n.dataset.k, v = res.limits && res.limits[k]; n.value = (typeof v === 'number' && v > 0) ? String(v) : ''; }
      if (lbNote) lbNote.textContent = (res.clamped && res.clamped.length) ? 'clamped to the ceiling — ' + res.clamped.map(x => lbName(x.split('>')[0])).join(', ') + ' (the numbers shown are the ones in force)' : lbDefaultNote;
      if (next === lbSaved) return;
      lbSaved = next; H.sfx('click');
      if (lbNote) lbNote.textContent = (res.limits ? '✓ line budget saved · ' : '✓ cleared — station defaults · ') + lbNote.textContent;
      H.flashTip(res.limits ? 'line budget saved' : 'line budget cleared — station defaults', true);
    };
    el._saveLimits = saveLimits;
    for (const n of lbNums) {
      n.addEventListener('blur', saveLimits);
      n.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); saveLimits(); } if (e.key === 'Escape') { e.stopPropagation(); n.blur(); } });
    }
    wireProjectPick(p);
    wireScheduleForm(p, docks, dockHint);
    if (S.lineKey) wireLineTriggers();
    $('#trg-chan').onclick = () => { H.sfx('click'); saveOpenFields(); H.openTerm('messaging'); };
    $('#trg-auto').onclick = () => { H.sfx('click'); saveOpenFields(); H.openTerm('routines'); };
  }
  /* WORKING FOLDER (#25): the trusted project every stage of this line runs in. The value shown is the INBOX's own
     saved field (setPropProject writes every connected INBOX in one step, and the compiler copies it onto the plan
     line the sidecar routes by — the compiled line only answers if the prop is gone). Only folders the server reports as still trusted are offered; a saved folder that lost its trust
     stays visible, disabled, and says so — the sidecar refuses to run a stage there anyway. */
  function projectOf(p) {
    const live = prop(p.id);
    if (live) return live.projectRoot || '';
    const plan = H.plan(), line = plan && (plan.lines || []).find(l => (l.intakes || []).indexOf(p.id) >= 0);
    return (line && line.projectRoot) || '';
  }
  const folderGone = root => !!root && !!(S.projects && (S.projects.rows || []).find(r => r.root === root && r.missing === true));
  // a line whose working folder was deleted or moved cannot run, however well it is built (every stage is refused there)
  function folderCheck(intake, r) {
    const root = r && intake ? projectOf(intake) : '';
    return !folderGone(root) ? r : Object.assign({}, r, { ready: false, blocking: r.blocking.concat({ what: 'its working folder "' + root.split(/[\\/]/).pop() + '" is not there any more', propId: intake.id }) });
  }
  function projectSectionHtml(p) {
    const cur = projectOf(p), P = S.projects;
    const chip = (root, label, on, off) => '<button type="button" class="bb sm wf-proj' + (on ? ' active' : '') + '" data-root="' + esc(root) + '" aria-pressed="' + on + '"' + (off ? ' disabled' : '') + '>' + esc(label) + '</button>';
    let chips = '', note = 'All workflow stages use this folder. Add trusted folders in Projects.';
    if (!P) chips = '<div class="wf-help dim">Loading projects…</div>';
    else if (P.err) note = P.err;
    else {
      chips = chip('', 'Agent workspace (default)', !cur, false)
        + P.rows.map(r => chip(r.root, r.displayPath || r.root, r.root === cur, false)).join('');
      if (cur && !P.rows.some(r => r.root === cur)) {
        chips += chip(cur, cur + ' (unavailable)', true, true);
        note = 'This project is no longer trusted. Restore access in Projects or choose another folder.';
      } else if (folderGone(cur)) note = 'This folder is not there any more, so nothing can run. Put it back, or choose another one here.';
    }
    if (S.projectMsg && S.projectMsg.id === p.id) note = S.projectMsg.t;
    return '<section class="wf-sec"><h3>Working folder</h3><div class="trg-form-k">Trusted project</div>'
      + '<div class="wf-chips" id="wf-project" role="group" aria-label="Trusted project">' + chips + '</div>'
      + '<p class="wf-help" id="wf-project-note">' + esc(note) + '</p></section>';
  }
  function wireProjectPick(p) {
    $$('.wf-proj').forEach(b => b.onclick = () => {
      if (b.disabled || b.getAttribute('aria-pressed') === 'true') return;
      const st = H.station();
      const res = typeof st.setPropProject === 'function' ? st.setPropProject(p.id, b.dataset.root || '') : { ok: false, message: 'this station model cannot save a project' };
      S.projectMsg = { id: p.id, t: res && res.ok ? 'Working folder saved for all workflow stages. Existing tool permissions still apply.' : ((res && (res.msg || res.message)) || 'Could not save the project.') };
      H.sfx(res && res.ok ? 'click' : 'bad');
      H.layoutChanged();
      paint();
    });
  }
  /* ===== LINE TRIGGERS: channel messages, new mail, files and webhooks =====
     Every row is the SERVER's record (GET /api/routing/triggers): enabled, blockedBy (the same preflight a fire
     runs), fires, lastFiredAt, lastOutcome, lastError. The webhook key is answered ONCE by create/regenerate and
     lives only in S.ltReveal until the Commander dismisses it or leaves the line — it is never fetched again. */
  const ago = iso => { const t = Date.parse(iso || ''); if (!isFinite(t)) return ''; const s = Math.max(0, Math.round((Date.now() - t) / 1000));
    return s < 60 ? s + 's ago' : s < 3600 ? Math.round(s / 60) + 'm ago' : s < 172800 ? Math.round(s / 3600) + 'h ago' : Math.round(s / 86400) + 'd ago'; };
  const ltMine = () => (S.lt && Array.isArray(S.lt.triggers) ? S.lt.triggers : []).filter(t => t.lineId === S.lineKey);
  /* THE 5 s RE-READ NEVER REBUILDS THE CARD (2026-09-24). It used to call paint(), which rebuilt the whole INBOX
     card: the WHEN picker remounted (a picked schedule snapped back to daily 9:00), an ARMED DELETE / NEW KEY
     button was replaced mid-confirm, and open sections collapsed. Now: an unchanged answer touches nothing but the
     "x ago" text; a changed one patches only the rows that changed (WorkflowLine.rowPatch) plus the head/strip
     sentences that quote the triggers. Only the FIRST answer (the lists still say "reading triggers…") paints. */
  function ltRefresh() {
    const readError = msg => {
      S.ltReadError = msg;
      const n = $('#lt-read-error');
      if (n) { n.hidden = !msg; n.textContent = msg; }
    };
    const failed = () => readError('Could not refresh triggers. Retrying in a few seconds. Any details shown may be out of date.');
    return api('/api/routing/triggers').then(r => {
      if (!(r.status === 200 && r.j && Array.isArray(r.j.triggers))) return failed();
      if (S.ltReadError) readError('');
      const sig = JSON.stringify(r.j);
      if (S.lt && sig === S.ltSig) { ltTickAgo(); return; }
      const first = !S.lt;
      S.lt = r.j; S.ltSig = sig;
      if (first) paint(); else ltPatch();
    }).catch(failed);
  }
  const ltRowSig = t => WL().triggerSig(t, S.ltReveal && S.ltReveal.id === t.id ? 'reveal' : ltSourceName(t));
  function ltListHtml(kind) {
    return S.lt ? ltMine().filter(t => t.kind === kind).map(ltRowHtml).join('') : '';
  }
  // what a block's header says when its list is empty (the list itself then shows nothing)
  const ltNote = kind => !S.lt ? 'reading…' : ltMine().some(t => t.kind === kind) ? '' : kind === 'folder' ? 'none watched'
    : kind === 'email' && !(S.lt.email && S.lt.email.available) ? 'setup needed' : 'none yet';
  /* Each start gets one block. Rows and the add form open under the header.
     The opening <div class="wf-start"> is closed by the caller, after the block's rows. */
  const startHead = (name, note, id, keys) => '<div class="wf-start"><div class="wf-start-h"><h4>' + name + '</h4><span class="wf-start-n" id="wf-start-n-' + id + '">' + esc(note) + '</span>'
    + (keys ? '<span class="wf-row">' + keys + '</span>' : '') + '</div>';
  function ltPatch() {
    if (!el || !H) return;
    const f = flow();
    paintHead(f); paintStrip(f);   // the header + strip quote the live trigger sentences
    const channels = $('#wf-chans'), tr = triggers(f), feed = $('#trg-feed');
    if (feed && prop(S.sel)) {
      const next = triggerFeedText(prop(S.sel), tr);
      if (feed.textContent !== next) feed.textContent = next;
    }
    if (channels) {
      const html = channelRowsHtml(tr);
      if (channels.innerHTML !== html) channels.innerHTML = html;
    }
    ltUpdateSource();
    for (const pair of [['#lt-folders', 'folder', 'fo'], ['#lt-hooks', 'webhook', 'wh'], ['#lt-emails', 'email', 'em'], ['#lt-channels', 'channel']]) {
      const box = $(pair[0]), rowKind = pair[1]; if (!box) continue;
      const list = ltMine().filter(t => t.kind === rowKind);
      const prev = Array.from(box.children).filter(n => n.classList.contains('lt-row')).map(n => [n.dataset.lt, n.dataset.sig]);
      const plan = WL().rowPatch(prev, list.map(t => [t.id, ltRowSig(t)]));
      const noteEl = pair[2] && $('#wf-start-n-' + pair[2]); if (noteEl) noteEl.textContent = ltNote(rowKind);
      if (plan.all) { box.innerHTML = ltListHtml(rowKind); wireLtRows(box); continue; }
      for (const id of plan.changed) {
        const old = Array.from(box.children).find(n => n.dataset.lt === id), t = list.find(x => x.id === id);
        if (!old || !t) continue;
        const tmp = document.createElement('div'); tmp.innerHTML = ltRowHtml(t);
        const row = tmp.firstElementChild; old.replaceWith(row); wireLtRows(row);
      }
    }
    ltTickAgo();
  }
  // the one thing that moves with no data change: "last fired 3m ago"
  function ltTickAgo() { if (el) for (const n of $$('.lt-ago')) { const s = ago(n.dataset.at); if (s && n.textContent !== s) n.textContent = s; } }
  function ltRowHtml(t) {
    const blocked = t.enabled && t.blockedBy;
    const glyph = !t.enabled ? '○' : blocked ? '◍' : '●';
    const cfg = t.config || {}, rules = cfg.conditions || [], source = ltSourceName(t);
    const title = [t.name ? '“' + t.name + '”' : '', source].filter(Boolean).join(' · ') || '(unnamed)';
    const mail = t.mailState;
    const lo = t.lastOutcome;
    const last = t.running ? '<b class="wf-okc">running now</b>'
      : t.lastFiredAt ? 'last fired <span class="lt-ago" data-at="' + esc(t.lastFiredAt) + '">' + esc(ago(t.lastFiredAt)) + '</span>' + (lo ? (lo.ok ? ' · <b class="wf-okc">✓ reached the OUTBOX</b>' + (lo.runs ? ' (' + lo.runs + ' run' + (lo.runs === 1 ? '' : 's') + ')' : '')
        // (GitHub #122) reached it, but a review loop sent it on without an approval: said beside the ✓, the reason as its tip
        + (lo.unapproved ? ' · <span class="trg-warn" data-tip="' + esc(lo.unapproved) + '">unapproved</span>' : '')
        // a job someone STOPPED (review r7) is no failure: said as the stop, never the warn "✕ did not finish"
        : lo.stopped ? ' · <span class="dim">■ stopped before it finished</span>' : ' · <span class="trg-warn">✕ did not finish</span>') : '')
      : 'never fired';
    const state = !t.enabled ? 'paused' : blocked ? '<span class="trg-warn">' + (/^waiting\b/i.test(blocked) ? '' : 'waiting — ') + esc(t.blockedBy) + '</span>'
      : t.kind === 'email' && mail && !mail.ready ? 'waiting for the first mailbox check' : 'enabled';
    const match = rules.length ? rules.map(c => ltRuleText(t.kind, c)).join(cfg.match === 'any' ? ' OR ' : ' AND ') : 'Every ' + LT_KIND[t.kind].item;
    let html = '<div class="trg-row lt-row" data-lt="' + esc(t.id) + '" data-sig="' + esc(ltRowSig(t)) + '"><span class="trg-state' + (t.enabled && !blocked ? ' on' : '') + '">' + glyph + '</span> <b>' + LT_KIND[t.kind].label + ' </b>' + esc(title)
      + '<div class="trg-row-meta">' + state + '</div>'
      + '<div class="trg-row-meta">' + esc(match) + '</div>'
      + (t.kind === 'channel' && t.enabled ? '<div class="trg-row-meta">First matching rule wins. Other messages on this route are skipped. Pause all its rules to restore chat.</div>' : '')
      + (mail && mail.lastCheckedAt ? '<div class="trg-row-meta">mail last checked <span class="lt-ago" data-at="' + esc(mail.lastCheckedAt) + '">' + esc(ago(mail.lastCheckedAt)) + '</span></div>' : '')
      + (mail && mail.error && mail.error !== t.lastError && mail.error !== blocked ? '<div class="trg-row-meta trg-warn">' + esc(mail.error) + '</div>' : '')
      + '<div class="trg-row-meta">fired ' + (t.fires || 0) + '× · ' + last + (t.queued ? ' · ' + t.queued + ' waiting' : '') + ' · at most ' + t.maxPerHour + '/hour</div>'
      + (cfg.task ? '<div class="trg-row-meta">Task · ' + esc(cfg.task.length > 90 ? cfg.task.slice(0, 88) + '…' : cfg.task) + '</div>' : '')
      + (t.lastError && t.lastError !== blocked ? '<div class="trg-row-meta"><span class="trg-warn">' + (/^(?:this folder has more than|some files here are) /.test(t.lastError) ? 'Note' : 'Last error') + ' · ' + esc(t.lastError) + '</span></div>' : '');
    if (t.kind === 'webhook') {
      html += '<div class="trg-row-meta lt-url">POST <code class="lt-code">' + esc(t.url || '') + '</code> <button type="button" class="bb sm" data-lt-copy="' + esc(t.url || '') + '">COPY URL</button></div>';
      const rv = S.ltReveal && S.ltReveal.id === t.id ? S.ltReveal : null;
      if (rv) html += '<div class="lt-reveal" role="status"><div class="trg-form-k">YOUR KEY — SHOWN ONCE</div>'
        + '<code class="lt-code lt-key">' + esc(rv.secret) + '</code>'
        + '<div class="wf-row"><button type="button" class="bb sm refit-primary" data-lt-copy="' + esc(rv.secret) + '">COPY KEY</button><button type="button" class="bb sm" id="lt-reveal-done">I SAVED IT</button></div>'
        + '<p class="wf-help">Send it as the <b>X-StarNet-Hook-Key</b> header (or <b>Authorization: Bearer …</b>, or <b>?key=</b> on the URL). StarNet keeps only a fingerprint of it: once this box closes it cannot be shown again. Lost it? Make a new key.</p></div>';
    }
    html += '<div class="wf-row lt-acts"><button type="button" class="bb sm" data-lt-act="toggle">' + (t.enabled ? 'PAUSE' : 'RESUME') + '</button>'
      + '<button type="button" class="bb sm" data-lt-act="edit">EDIT</button>'
      + (t.kind === 'webhook' ? '<button type="button" class="bb sm" data-lt-act="rekey">NEW KEY</button>' : '')
      + '<button type="button" class="bb sm" data-lt-act="delete">DELETE</button></div></div>';
    return html;
  }
  const LT_KIND = {
    email: { label: 'GMAIL', item: 'new email', fields: { from: 'Sender address', subject: 'Subject', body: 'Body' }, save: 'WATCH GMAIL' },
    channel: { label: 'MESSAGE', item: 'authorized message', fields: { text: 'Message', senderId: 'Sender ID', chatId: 'Chat ID' }, save: 'ENABLE MESSAGE RULE' },
    folder: { label: 'FOLDER', item: 'new file', fields: { name: 'File name' }, save: 'WATCH THIS FOLDER' },
    webhook: { label: 'WEBHOOK', item: 'webhook call', fields: { body: 'Request body', json: 'JSON field' }, save: 'CREATE WEBHOOK' }
  };
  const LT_OP = { contains: 'contains', equals: 'equals', startsWith: 'starts with', endsWith: 'ends with', notContains: 'does not contain' };
  function ltSources(kind) {
    const data = S.lt || {};
    const choices = kind === 'email' ? data.email && data.email.accounts : kind === 'channel' ? data.channels : null;
    return Array.isArray(choices) ? choices : [];
  }
  function ltSourceName(t) {
    const cfg = t.config || {}, source = cfg.accountId || cfg.channel;
    const found = ltSources(t.kind).find(a => a.id === source);
    return (found && found.label) || cfg.path || source || '';
  }
  function ltRuleText(kind, c) {
    const field = c.field === 'json' ? c.key : LT_KIND[kind].fields[c.field] || c.field.replace(/^json\./, '');
    return (field || 'JSON field') + ' ' + LT_OP[c.op] + ' ' + (c.value ? '“' + c.value + '”' : '…');
  }
  function ltBlankRule(kind) {
    return { field: kind === 'email' ? 'subject' : Object.keys(LT_KIND[kind].fields)[0], key: '', op: 'contains', value: '' };
  }
  // The draft owns copies of the conditions, never the polled records. A disconnect must never silently change mailboxes.
  function ltDraft(kind, t) {
    const cfg = t && t.config || {}, sources = ltSources(kind);
    const conditions = (cfg.conditions || []).map(c => c.field.startsWith('json.')
      ? { field: 'json', key: c.field.slice(5), op: c.op, value: c.value } : Object.assign({ key: '' }, c));
    if (!t && (kind === 'email' || kind === 'channel')) conditions.push(ltBlankRule(kind));
    return { kind, id: t && t.id, name: t && t.name || '', rate: t ? t.maxPerHour : 20, task: cfg.task || '', path: cfg.path || '',
      source: cfg.accountId || cfg.channel || (!t && sources.length === 1 ? sources[0].id : ''),
      match: cfg.match || 'all', conditions, editing: conditions.length ? 0 : -1 };
  }
  function ltChoices(group, label, choices, selected) {
    return '<div class="wf-chips" role="group" aria-label="' + esc(label) + '">' + choices.map(c =>
      '<button type="button" class="wf-chip" data-lt-choice="' + group + '" data-value="' + esc(c.id) + '" aria-pressed="' + (c.id === selected) + '">' + esc(c.label) + '</button>').join('') + '</div>';
  }
  function ltSourceHtml(F) {
    const email = F.kind === 'email', name = email ? 'Gmail account' : 'Messaging app', choices = ltSources(F.kind);
    const unavailable = email && S.lt && S.lt.email && !S.lt.email.available;
    const missing = F.source && !choices.some(c => c.id === F.source);
    const hint = !S.lt ? 'Reading connections…' : unavailable ? S.lt.email.reason || 'Connect Gmail with an app password.'
      : missing ? 'The saved connection is unavailable. Choose a connection to continue.'
      : choices.length ? '' : email ? 'Connect Gmail with an app password.' : 'Connect a channel to this line’s first agent.';
    return '<div class="trg-form-k">' + name + '</div>' + ltChoices('source', name, choices, F.source)
      + (hint ? '<div class="wf-help trg-warn">' + esc(hint) + '</div>' : '')
      + (email && (unavailable || missing || !choices.length) ? '<div class="wf-row"><button type="button" class="bb sm" id="lt-connect-gmail">CONNECT GMAIL ▸</button></div>' : '');
  }
  function ltUpdateSource() {
    const box = $('#lt-source'), F = S.ltForm;
    if (!box || !F) return;
    const html = ltSourceHtml(F);
    if (box.innerHTML !== html) box.innerHTML = html;
  }
  function ltRulesHtml(F) {
    const spec = LT_KIND[F.kind], rules = F.conditions;
    const choices = (group, label, items, value) => ltChoices(group, label, Object.keys(items).map(id => ({ id, label: items[id] })), value);
    const intro = rules.length > 1 ? choices('match', 'When to start', { all: 'Match ALL conditions', any: 'Match ANY condition' }, F.match)
      : rules.length ? '' : '<p class="wf-help">Every ' + spec.item + ' can start this workflow.</p>';
    return intro + rules.map((c, i) => {
      const open = F.editing === i;
      return '<div class="lt-rule"><div class="lt-rule-head"><button type="button" class="wf-chip" aria-expanded="' + open + '" data-lt-edit="' + i + '">'
        + esc(ltRuleText(F.kind, c)) + '</button><button type="button" class="bb sm" aria-label="Remove condition ' + (i + 1) + '" data-lt-remove="' + i + '">✕</button></div>'
        + (open ? choices('field', 'Field to check', spec.fields, c.field)
          + (c.field === 'json' ? '<input class="refit-input" id="lt-key" data-lt-input="key" maxlength="123" aria-label="JSON field path" placeholder="Field path, e.g. order.status" value="' + esc(c.key) + '">' : '')
          + choices('op', 'Comparison', LT_OP, c.op)
          + '<input class="refit-input" id="lt-value" data-lt-input="value" aria-label="Value for condition ' + (i + 1) + '" maxlength="256" placeholder="Text to match" value="' + esc(c.value) + '">' : '') + '</div>';
    }).join('') + '<div class="wf-row">' + (rules.length < 8 ? '<button type="button" class="bb sm" id="lt-add">⊕ CONDITION</button>' : '8 conditions')
      + (rules.length ? '<span class="dim">Matches ignore capitalization.</span>' : '') + '</div>';
  }
  function ltFormHtml(kind) {
    const F = S.ltForm, spec = LT_KIND[kind];
    const ceil = (S.lt && S.lt.maxPerHourCeiling) || 120;
    const source = kind === 'email' || kind === 'channel';
    return '<div class="trg-form lt-form" id="lt-form">'
      + (source ? '<div id="lt-source">' + ltSourceHtml(F) + '</div>' : '')
      + (kind === 'email' ? '<p class="wf-help">StarNet checks your Gmail Inbox while running and skips existing mail. Matching messages go to your workflow. Use a Gmail app password and your own model provider for every step.</p>'
        : kind === 'channel' ? '<p class="wf-help">Rules replace chat on this line for all bots on the selected app. The first enabled rule that matches an authorized message runs the workflow. Other messages are skipped. See results in WORK. Pause all rules for this app to restore chat.</p>'
        : kind === 'folder' ? '<label class="trg-form-k" for="lt-path">Folder to watch (full path)</label>'
          + '<input id="lt-path" data-lt-input="path" class="refit-input" type="text" maxlength="1024" spellcheck="false" placeholder="e.g. C:\\Users\\you\\Drops\\invoices" value="' + esc(F.path) + '" />'
          + '<p class="wf-help dim">Choose a folder under your home folder or a project you added. StarNet checks new files once they finish writing. Existing files and subfolders are skipped.</p>'
        : '<p class="wf-help dim">Send a POST with the secret key. A matching request starts the workflow with its body as the job.</p>')
      + '<div id="lt-rules">' + ltRulesHtml(F) + '</div>'
      + '<label class="trg-form-k" for="lt-task">What should the workflow do? (optional)</label>'
      + '<textarea id="lt-task" data-lt-input="task" class="refit-input refit-brief" maxlength="2000" rows="2" placeholder="Summarize the order and flag any missing details.">' + esc(F.task) + '</textarea>'
      + '<label class="trg-form-k" for="lt-name">Name (optional)</label>'
      + '<input id="lt-name" data-lt-input="name" class="refit-input" type="text" maxlength="60" placeholder="New orders" value="' + esc(F.name) + '" />'
      + '<label class="refit-field lb-field" for="lt-rate">Maximum runs per hour'
      + '<input id="lt-rate" data-lt-input="rate" class="refit-num lb-num" type="number" min="1" max="' + ceil + '" step="1" value="' + esc(F.rate) + '" /></label>'
      + '<div class="wf-row"><button type="button" class="bb sm refit-primary" id="lt-save"' + (F.saving ? ' disabled' : '') + '>▸ ' + (F.id ? 'SAVE CHANGES' : spec.save) + '</button><button type="button" class="bb sm" id="lt-cancel">CANCEL</button></div>'
      + ltMessageHtml() + '</div>';
  }
  function ltSectionHtml() {
    const F = S.ltForm;
    const rows = ltListHtml;
    const port = (S.lt && /:(\d+)\//.exec(S.lt.hookBase || '')) ? /:(\d+)\//.exec(S.lt.hookBase)[1] : '';
    // where a webhook can be reached from is said where a webhook IS: with one on the line, or while one is being made
    const hooked = (F && F.kind === 'webhook') || ltMine().some(t => t.kind === 'webhook');
    return '<div id="lt-read-error" class="wf-help bad" role="status"' + (S.ltReadError ? '' : ' hidden') + '>' + esc(S.ltReadError) + '</div>'
      + startHead('New email', ltNote('email'), 'em', F && F.kind === 'email' ? '' : '<button type="button" class="bb sm" id="lt-new-email">⊕ WATCH GMAIL</button>')
      + '<div class="trg-list" id="lt-emails">' + rows('email') + '</div>' + (F && F.kind === 'email' ? ltFormHtml('email') : '') + '</div>'
      + startHead('A file lands in a folder', ltNote('folder'), 'fo', F && F.kind === 'folder' ? '' : '<button type="button" class="bb sm" id="lt-new-folder">⊕ WATCH A FOLDER</button>')
      + '<div class="trg-list" id="lt-folders">' + rows('folder') + '</div>' + (F && F.kind === 'folder' ? ltFormHtml('folder') : '') + '</div>'
      + startHead('A webhook is called', ltNote('webhook'), 'wh', F && F.kind === 'webhook' ? '' : '<button type="button" class="bb sm" id="lt-new-hook">⊕ ADD A WEBHOOK</button>')
      + '<div class="trg-list" id="lt-hooks">' + rows('webhook') + '</div>' + (F && F.kind === 'webhook' ? ltFormHtml('webhook') : '')
      + (hooked ? '<p class="wf-help dim">A webhook address lives on this computer (127.0.0.1' + (port ? ':' + port : '') + '). Nothing outside this machine can reach it unless you set up a tunnel yourself (for example cloudflared or ngrok) pointed at that port.</p>' : '')
      + '</div>' + (F ? '' : ltMessageHtml());
  }
  const ltMessageHtml = () => '<div class="wf-help trg-msg' + (S.ltMsg && S.ltMsg.bad ? ' bad' : '') + '" id="lt-msg" role="status"' + (S.ltMsg ? '' : ' hidden') + '>' + esc(S.ltMsg ? S.ltMsg.t : '') + '</div>';
  const ltSay = (t, bad) => { S.ltMsg = { t, bad: !!bad }; const m = $('#lt-msg'); if (m) { m.hidden = false; m.classList.toggle('bad', !!bad); m.textContent = t; } };
  const ltClearForm = () => { S.ltForm = null; S.ltMsg = null; };
  function ltOpen(kind, t) {
    H.sfx('click');
    S.ltMsg = null; S.revealUntil = 0; S.ltForm = ltDraft(kind, t);
    paint(true);
    const first = $('#lt-source button') || $('#lt-path') || $('#lt-value') || $('#lt-add');
    if (first) first.focus({ preventScroll: true });
    const form = $('#lt-form');
    if (form) scrollToStarts(form);
  }
  // a Commander action changed the triggers: re-read, then ONE deliberate repaint (the action's own result)
  const ltAfter = (msg, bad) => { S.ltMsg = msg ? { t: msg, bad: !!bad } : null; return ltRefresh().then(() => H.pollFeed()).then(() => paint(true), () => paint(true)); };
  /* the per-row controls (COPY / PAUSE / EDIT / NEW KEY / DELETE / I SAVED IT) inside `scope` — the whole card on a
     paint, or just the rows ltPatch replaced (an untouched row keeps its handlers AND an armed confirm) */
  function wireLtRows(scope) {
    const say = ltSay, clearForm = ltClearForm, after = ltAfter;
    const q = s => (scope.matches && scope.matches(s) ? [scope] : []).concat(Array.from(scope.querySelectorAll(s)));
    q('#lt-reveal-done').forEach(done => { done.onclick = () => { H.sfx('click'); S.ltReveal = null; paint(true); }; });
    q('[data-lt-copy]').forEach(b => b.onclick = () => {
      const v = b.dataset.ltCopy || '', rest = b.textContent;
      // the one clipboard: COPIED only when the copy happened
      U.copyText(v).then(ok => {
        if (ok) { H.sfx('click'); b.textContent = 'COPIED'; setTimeout(() => { if (b.isConnected) b.textContent = rest; }, 1400); }
        else say('copy failed — select the text and copy it by hand', true);
      });
    });
    q('.lt-row').forEach(row => {
      const id = row.dataset.lt, t = ltMine().find(x => x.id === id); if (!t) return;
      row.querySelectorAll('[data-lt-act]').forEach(b => {
        const act = b.dataset.ltAct;
        if (act === 'toggle') b.onclick = () => { b.disabled = true; api('/api/routing/triggers/' + encodeURIComponent(id), 'PATCH', { enabled: !t.enabled })
          .then(({ status, j }) => { if (status !== 200 || !j || !j.ok) { H.sfx('bad'); say('✕ ' + ((j && j.error) || 'not changed'), true); b.disabled = false; return; } H.sfx('click'); return after(t.enabled ? '✓ paused' : '✓ resumed' + (t.kind === 'folder' ? ' — files already in the folder are skipped' : '')); })
          .catch(() => { b.disabled = false; say('✕ not changed', true); }); };
        else if (act === 'edit') b.onclick = () => ltOpen(t.kind, t);
        else if (act === 'rekey' && typeof ArmConfirm !== 'undefined') ArmConfirm.wire(b, { armedLabel: 'OLD KEY STOPS — SURE?', onArm: () => H.sfx('bad'),
          onConfirm: () => api('/api/routing/triggers/' + encodeURIComponent(id) + '/secret', 'POST', {}).then(({ status, j }) => {
            if (status !== 200 || !j || !j.secret) { H.sfx('bad'); say('✕ ' + ((j && j.error) || 'no new key'), true); return; }
            S.ltReveal = { id, secret: j.secret }; H.sfx('chime'); return after('✓ new key made — the old one no longer works; copy this one now');
          }) });
        else if (act === 'delete' && typeof ArmConfirm !== 'undefined') ArmConfirm.wire(b, { armedLabel: 'REALLY DELETE?', onArm: () => H.sfx('bad'),
          onConfirm: () => api('/api/routing/triggers/' + encodeURIComponent(id), 'DELETE').then(({ status, j }) => {
            if (status !== 200 || !j || !j.ok) { H.sfx('bad'); say('✕ ' + ((j && j.error) || 'not deleted'), true); return; }
            if (S.ltReveal && S.ltReveal.id === id) S.ltReveal = null;
            if (S.ltForm && S.ltForm.id === id) clearForm();
            H.sfx('click'); return after('✓ trigger deleted');
          }) });
      });
    });
  }
  function ltRequest(F) {
    const cfg = { task: F.task.trim(), match: F.match, conditions: [] }, max = (S.lt && S.lt.maxPerHourCeiling) || 120;
    const rate = Number(F.rate);
    if (!Number.isInteger(rate) || rate < 1 || rate > max) return { error: 'Enter a whole number from 1 to ' + max + ' for runs per hour.' };
    if (F.kind === 'folder') {
      cfg.path = F.path.trim();
      if (!cfg.path) return { error: 'Enter the folder to watch.' };
    } else if (F.kind === 'email' || F.kind === 'channel') {
      const email = F.kind === 'email';
      if (email && S.lt && S.lt.email && !S.lt.email.available) return { error: S.lt.email.reason || 'Connect Gmail using an app password first.' };
      if (!ltSources(F.kind).some(c => c.id === F.source)) return { error: email ? 'Choose an available Gmail account.' : 'Choose a messaging app.' };
      cfg[email ? 'accountId' : 'channel'] = F.source;
    }
    for (const c of F.conditions) {
      const index = cfg.conditions.length;
      if (c.field === 'json' && !c.key.trim()) return { error: 'Enter the JSON field path for condition ' + (index + 1) + '.', index };
      if (!c.value.trim()) return { error: 'Enter text for condition ' + (index + 1) + ' or remove it.', index };
      cfg.conditions.push({ field: c.field === 'json' ? 'json.' + c.key.trim() : c.field, op: c.op, value: c.value });
    }
    return { body: { name: F.name.trim(), config: cfg, maxPerHour: rate } };
  }
  function ltShowRules(F) {
    $('#lt-rules').innerHTML = ltRulesHtml(F);
    const entry = $('#lt-key') || $('#lt-value') || $('#lt-add');
    if (entry) entry.focus();
  }
  function wireLtEditor(form, F) {
    // Delegate inside this form so a refreshed list of connections cannot lose a click handler or reset a draft.
    form.oninput = e => {
      const n = e.target, key = n.dataset.ltInput;
      if (key === 'value' || key === 'key') {
        const c = F.conditions[F.editing];
        c[key] = n.value;
        $('[data-lt-edit="' + F.editing + '"]').textContent = ltRuleText(F.kind, c);
      } else if (key) F[key] = n.value;
    };
    form.onclick = e => {
      const b = e.target, d = b.dataset;
      if (F.saving || !d) return;
      if (b.id === 'lt-connect-gmail') {
        H.sfx('click'); saveOpenFields(); H.openTerm('connectors');
        if (typeof StationUI !== 'undefined' && StationUI.connectorJump) StationUI.connectorJump('gmail-app-password');
        return;
      }
      if (d.ltChoice === 'source') { F.source = d.value; ltUpdateSource(); }
      else if (d.ltChoice === 'match') F.match = d.value;
      else if (d.ltChoice === 'field' || d.ltChoice === 'op') F.conditions[F.editing][d.ltChoice] = d.value;
      else if (b.id === 'lt-add' && F.conditions.length < 8) F.editing = F.conditions.push(ltBlankRule(F.kind)) - 1;
      else if (d.ltEdit != null) F.editing = F.editing === +d.ltEdit ? -1 : +d.ltEdit;
      else if (d.ltRemove != null) {
        F.conditions.splice(+d.ltRemove, 1);
        F.editing = Math.min(F.conditions.length - 1, +d.ltRemove);
      } else return;
      H.sfx('click');
      ltShowRules(F);
    };
  }
  function wireLineTriggers() {
    const say = ltSay, clearForm = ltClearForm, after = ltAfter;
    for (const kind of Object.keys(LT_KIND)) {
      const add = $('#lt-new-' + (kind === 'webhook' ? 'hook' : kind));
      if (add) add.onclick = () => ltOpen(kind);
    }
    const form = $('#lt-form');
    if (form) wireLtEditor(form, S.ltForm);
    const cancel = $('#lt-cancel'); if (cancel) cancel.onclick = () => { H.sfx('click'); clearForm(); paint(true); };
    const save = $('#lt-save');
    if (save) save.onclick = () => {
      const F = S.ltForm; if (!F || F.saving) return;
      if (!S.lineKey) { H.sfx('bad'); say('connect this INBOX to a line first', true); return; }
      const { body, error, index } = ltRequest(F);
      if (error) {
        if (index != null) { F.editing = index; ltShowRules(F); }
        H.sfx('bad'); say(error, true); return;
      }
      F.saving = save.disabled = true; say('saving…');
      const failed = reason => {
        F.saving = false;
        if (S.ltForm !== F) return;
        const button = $('#lt-save'); if (button) button.disabled = false;
        H.sfx('bad'); say('✕ ' + reason, true);
      };
      const req = F.id ? api('/api/routing/triggers/' + encodeURIComponent(F.id), 'PATCH', body)
        : api('/api/routing/triggers', 'POST', Object.assign({ kind: F.kind, lineId: S.lineKey }, body));
      req.then(({ status, j }) => {
        if (status !== 200 || !j || !j.ok || !j.trigger) return failed((j && j.error) || 'not saved');
        if (S.ltForm !== F) return ltRefresh();
        H.sfx('chime'); clearForm();
        if (j.secret) S.ltReveal = { id: j.trigger.id, secret: j.secret };
        return after(F.id ? '✓ changes saved' + (j.existingSkipped ? ' — files already in the folder are skipped' : '') : F.kind === 'folder' ? '✓ folder saved — existing files are skipped' : F.kind === 'webhook'
          ? '✓ webhook created — copy the key now, it is shown once' : F.kind === 'email' ? '✓ Gmail rule saved' : '✓ message rule saved');
      }).catch(() => failed('Could not confirm the save. Check the trigger list before trying again.'));
    };
    const card = $('#wf-body'); if (card) wireLtRows(card);
  }

  /* the schedule form: the SAME SchedPicker + /api/cron/preview + the SAME create body the AUTOMATION
     window posts, plus runsLine:true — minted here, under FOR THIS LINE, it is the Commander asking for the
     line to run (cron-store `runsLine`). No unattendedGrants, no toolsets. Read-back confirms the saved id. */
  function wireScheduleForm(p, docks, dockHint) {
    const reuse=$('#wf-use-inbox');
    if(reuse)reuse.onclick=()=>{
      if(promptEl.value.trim())return refuse('Clear the schedule text first.',reuse);
      promptEl.value=S.testJob[S.lineKey]||'';
      promptEl.dispatchEvent(new Event('input',{bubbles:true}));promptEl.focus();
    };
    const formEl = $('#trg-form'), newBtn = $('#trg-new'), promptEl = $('#trg-prompt'), schedEl = $('#trg-sched');
    const pvEl = $('#trg-preview');
    // the chosen BAY's agent, resolved from THIS function's docks (paintTrigger's own lookup is not in scope here —
    // reaching for it threw a ReferenceError and SAVE SCHEDULE never saved; locked by test/sibling-scope.test.js)
    const agentOfDock = pid => { const d = docks.find(x => x.propId === pid); return d ? d.agentId : null; };
    // the answer outlives a re-render (a save repaints the card): kept on S, painted wherever #trg-msg is now
    const say = (t, bad) => { S.trgMsg = { t, bad: !!bad }; const m = $('#trg-msg'); if (m) { m.hidden = false; m.classList.toggle('bad', !!bad); m.textContent = t; } };
    const relFmt = iso => { const d = Date.parse(iso) - Date.now(); if (!isFinite(d)) return ''; const m = Math.round(d / 60000); return m < 1 ? 'under a minute' : m < 60 ? 'in ' + m + 'm' : m < 2880 ? 'in ' + Math.round(m / 60) + 'h' : 'in ' + Math.round(m / 1440) + 'd'; };
    // ONE timezone for the preview AND the create (the preview used to omit it, so its 'next:' could name a different
    // hour than the routine the server then saved)
    const tz = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined; } catch (e) { return undefined; } })();
    let pvTimer = null;
    const preview = () => {
      clearTimeout(pvTimer);
      const v = schedEl.value.trim();
      if (!v) { pvEl.textContent = ''; return; }
      pvTimer = setTimeout(() => {
        api('/api/cron/preview', 'POST', { schedule: v, tz }).then(({ j: r }) => {
          if (!pvEl.isConnected || schedEl.value.trim() !== v) return;
          if (r && r.ok) {
            const nx = (Array.isArray(r.localNext) && r.localNext[0]) ? r.localNext[0] : (Array.isArray(r.next) && r.next[0] ? relFmt(r.next[0]) : '');
            const said = H.human(r.display);
            pvEl.innerHTML = '✓ <span' + (said !== r.display ? ' data-tip="' + esc(r.display) + '"' : '') + '>' + esc(said) + '</span>' + (nx ? ' → next: ' + esc(nx) : '');
          } else pvEl.innerHTML = '<span class="trg-warn">' + esc((r && r.error) || 'unrecognized schedule') + '</span>';
        }).catch(() => {});
      }, 300);
    };
    schedEl.addEventListener('input', preview);
    /* THE PICKED SCHEDULE SURVIVES A REPAINT (2026-09-24): #trg-sched is a kept draft. The picker's mount seeds its
       default (daily 9:00) into the input, so the Commander's pick is read BEFORE the mount and put back through
       set() — which also rebuilds the picker's own mode/day/hour controls, not just the text. */
    const schedKey = 'trgsched:' + p.id, wantSched = S.drafts[schedKey];
    schedEl.dataset.keep = schedKey;
    // mount the WHEN picker AFTER the listener exists (it types its default schedule in on mount)
    const picker = typeof SchedPicker !== 'undefined' ? SchedPicker.mount($('#trg-when'), { onChange: () => H.sfx('click') }) : null;
    if (typeof wantSched === 'string' && wantSched.trim() && wantSched !== schedEl.value) {
      if (picker && typeof picker.set === 'function') picker.set(wantSched); else schedEl.value = wantSched;
    }
    $$('.trg-dock').forEach(b => b.onclick = () => {
      S.trgDock = b.dataset.dock; H.sfx('click');
      $$('.trg-dock').forEach(x => x.classList.toggle('active', x.dataset.dock === S.trgDock));
      const hintEl = $('#trg-dock-hint'); if (hintEl) hintEl.textContent = dockHint(S.trgDock);
      b.closest('details').querySelector('summary').textContent = 'Run by · ' + nameOf(b.dataset.aid);
    });
    const showForm = on => { S.trgOpen = on; S.trgMsg = null; const m = $('#trg-msg'); if (m) m.hidden = true; formEl.hidden = !on; newBtn.classList.toggle('active', on); newBtn.setAttribute('aria-expanded', on ? 'true' : 'false'); if (on) promptEl.focus(); else newBtn.focus(); };
    newBtn.onclick = () => { H.sfx('click'); showForm(formEl.hidden); };
    $('#trg-cancel').onclick = () => { H.sfx('click'); showForm(false); };
    const create = () => {
      const prompt = promptEl.value.trim(), schedule = schedEl.value.trim();
      if (!prompt || !schedule) { H.sfx('bad'); say('a task and a schedule are required', true); return; }
      const dockId = S.trgDock, agentId = agentOfDock(dockId);
      if (!dockId || !agentId) { H.sfx('bad'); say('assign an agent to a step first — a schedule needs an agent to run it', true); return; }
      const btns = [$('#trg-create')].filter(Boolean), hold = on => btns.forEach(b => { b.disabled = on; });
      hold(true); say('saving…');
      const ln = lineName();
      const name = (ln ? ln + ' — ' : '') + (prompt.length > 48 ? prompt.slice(0, 45) + '…' : prompt);
      const refuse = m => { hold(false); H.sfx('bad'); say('✕ ' + m, true); };
      // FIRES AT a bay: the agent that runs + WHICH of its bays (multi-bay; cron-store keeps dockId additively).
      // No provider: the routine inherits its agent's (or the station default's) model AND provider together, exactly
      // like the ROUTINES window — freezing the dock's current wire here paired one provider with another's model (#24 class).
      // arm:true — the one arm rule, decided server-side (handleCronCreate → armOnSaveIfUnset): on only when never set (org P16)
      saveLineSchedule(api, { name, prompt, schedule, agentId, dockId, tz }).then(({ error, saved, cur, r }) => {
        if (error) return refuse(error);
        S.cron = cur; hold(false); H.sfx('chime');
        // what the save did to the switch: the create reply's own verdict (armedNow), checked against the re-read truth
        const sch = (r && r.scheduler) || {}, armedNow = !!(cur.enabled && !cur.halted), armedHere = !!sch.armedNow && armedNow, offByChoice = !armedNow && !cur.halted && !!sch.offByChoice;
        // A schedule's reusable prompt never becomes the next manual job.
        // saved: the form starts clean (un-flag the fields too, or the next paint's keepDrafts re-remembers them)
        S.drafts['trgprompt:' + p.id] = ''; delete S.drafts[schedKey]; promptEl.dataset.typed = ''; schedEl.dataset.typed = '';
        S.trgOpen = false;
        H.pollFeed().then(() => paint(true), () => paint(true));
        say(saved.state === 'completed' ? '✓ schedule completed — see its result in WORK › AUTOMATIONS' : !saved.enabled ? '✓ saved — this schedule is paused; manage it in WORK › AUTOMATIONS'
          : armedHere ? '✓ saved · scheduling is now on — fires at ' + nameOf(agentId)
          : armedNow ? '✓ schedule saved — fires at ' + nameOf(agentId)
          : cur.halted ? '✓ saved — scheduling is stopped (E-STOP), so it will not run until you turn scheduling on in WORK › AUTOMATIONS › SCHEDULES'
          : offByChoice ? '✓ saved — scheduling is off (you turned it off), so it will not run: press ▶ TURN SCHEDULING ON above'
          : '✓ saved — scheduling is off for the whole station, so it will not run until you turn it on (above)', !saved.enabled || !armedNow);
        paint(true);
      }).catch(() => refuse('save not confirmed — check WORK › AUTOMATIONS before retrying'));
    };
    $('#trg-create').onclick = () => create();
  }

  /* ===== LOOP / JOINER gates — the same configureJunction path, the same compiled-plan labels ===== */
  function paintGate(body, f, p) {
    const isJoiner = p.t === 'joiner', isLoop = p.t === 'loop';
    const jnField = (id, label, min, max, step, val, ph) => '<label class="refit-field lb-field" for="' + id + '">' + label
      + '<input id="' + id + '" class="refit-num lb-num" type="number" min="' + min + '" max="' + max + '" step="' + step + '" placeholder="' + esc(ph) + '" value="' + esc(val) + '" /></label>';
    // each way out by the name the list beside it uses; one that leads nowhere yet keeps its direction (two of them must not read alike)
    const loopExits = isLoop ? H.loopExits(p.id).map(x => Object.assign({}, x, { label: x.kind === 'none' ? x.label : laneName(f, Object.assign({}, x, { label: '→ ' + String(x.to).replace(/^to /, '') }), true) })) : [];
    const backTxt = done => { const b = loopExits.find(x => x.dir !== done); return b && b.kind === 'bay' ? 'Another pass goes back to ' + laneName(f, b, false) + '.' : H.loopBackTxt(loopExits, done); };
    const exitTo = d => (loopExits.find(x => x.dir === d) || { label: d }).label;
    const loopMaxDef = (typeof Pipeline !== 'undefined' && Pipeline.LOOP_MAX_DEFAULT) || 5;
    const loopMaxCeil = (typeof Pipeline !== 'undefined' && Pipeline.LOOP_MAX_CEILING) || 20;
    const loopDoneCur = (p.done && loopExits.some(x => x.dir === p.done)) ? p.done : (loopExits[0] ? loopExits[0].dir : null);
    const joinerHtml = isJoiner
      ? '<section class="wf-sec"><h3><span class="n">JOINER</span>How long should it wait?</h3><div class="wf-mode">' + (H.machineDiagram ? H.machineDiagram('joiner') : '') + '<p>Work waits here for <b>every</b> branch of the same job, then continues as <b>one combined result</b>. (A MERGER is different: it only lets belts share one, nothing waits.)</p></div>'
        + jnField('jn-timeout', 'minutes to wait for a late branch', 1, 120, 1, p.timeoutMin ? String(p.timeoutMin) : '', '10')
        + '<div class="wf-help" id="jn-note">If a part is late, the available results continue without it, marked PARTIAL. Leave blank for 10 minutes. Choose 1–120 minutes.</div></section>'
      : '';
    const loopHtml = isLoop
      ? '<section class="wf-sec"><h3><span class="n">LOOP</span>Where should finished work go?</h3><div class="wf-mode">' + (H.machineDiagram ? H.machineDiagram('loop') : '') + '<p>The loop sends work <b>back</b> to an earlier step for another pass, until the reviewer approves it or the passes run out, then sends it <b>on</b>.</p></div>'
        + (loopExits.length
            ? '<div class="wf-chips loop-exits" id="loop-exits">' + loopExits.map(x => '<button type="button" class="bb sm loop-exit' + (x.dir === loopDoneCur ? ' active' : '') + '" data-dir="' + x.dir + '">' + esc(x.label) + '</button>').join('') + '</div>'
              + '<div class="wf-help" id="loop-back">' + esc(backTxt(loopDoneCur)) + '</div>'
            : '<div class="wf-warnline">Add two outgoing belts first: one to the next step and one back to an earlier step.</div>')
        + '</section><section class="wf-sec"><h3>Limit the number of attempts</h3>'
        + jnField('loop-max', 'MAX PASSES', 1, loopMaxCeil, 1, p.maxIter ? String(p.maxIter) : '', String(loopMaxDef))
        + '<p class="wf-help">A pass is one attempt. The line stops repeating when it reaches this limit.</p></section>'
        + '<section class="wf-sec"><h3>When should it stop repeating?</h3><p class="wf-help">Choose the reviewer’s verdict that lets work move on. Ask the reviewer to end with <b>VERDICT: approved</b> or <b>VERDICT: revise</b> — the REVIEWER starters already do.</p>'
        + '<div class="wf-chips loop-when-row">' + [['approved', 'APPROVED'], ['revise', 'REVISE']].map(([tag, lbl]) => '<button type="button" class="bb sm loop-when loop-verdict' + (p.when === tag ? ' sel' : '') + '" data-tag="' + tag + '">' + lbl + '</button>').join('') + '</div>'
        + '<details class="wf-more"' + (p.when && p.when !== 'approved' && p.when !== 'revise' ? ' open' : '') + '><summary>Repeat based on content instead</summary>'
        + '<p class="wf-help">Repeat while the result matches this type. Other results move on.</p><div class="wf-chips loop-when-row">'
        + [['code', 'CODE'], ['research', 'RESEARCH'], ['general', 'GENERAL']].map(([tag, lbl]) => '<button type="button" class="bb sm loop-when' + (p.when === tag ? ' sel' : '') + '" data-tag="' + tag + '">' + lbl + '</button>').join('')
        + '</div></details>'
        + '<div class="wf-help" id="loop-note">' + esc(H.loopRuleTxt(p.when, p.maxIter || loopMaxDef)) + ' MAX PASSES left blank is ' + loopMaxDef + '.</div></section>'
        + (H.lineEdit ? '<section class="wf-sec wf-shape"><h3>Shape the line</h3><div class="wf-chips">'
          + editBtn('removeLoop', p.id, { id: p.id }, '✕ REMOVE THE REVIEW', 'the LOOP gate and the REVIEWER it came with go; the step they reviewed hands straight on')
          + '</div></section>' : '')
      : '';
    body.innerHTML = joinerHtml + loopHtml;
    wireEdits(body);
    const jnTimeout = $('#jn-timeout'), jnNote = $('#jn-note');
    const loopMax = $('#loop-max'), loopNote = $('#loop-note'), loopBackEl = $('#loop-back');
    const gate = { done: loopDoneCur, when: p.when || null };
    const asSaved = c => JSON.stringify(isJoiner ? { timeoutMin: c.timeoutMin || null } : { maxIter: c.maxIter || null, done: c.done || null, when: c.when || null });
    const showSaved = c => { if (jnTimeout) jnTimeout.value = c.timeoutMin ? String(c.timeoutMin) : ''; if (loopMax) loopMax.value = c.maxIter ? String(c.maxIter) : ''; };
    let gateSaved = asSaved(isLoop ? Object.assign({}, p, { done: loopDoneCur }) : p);   // (a LOOP with no exit picked leaves on the one lit here)
    const saveGate = () => {
      if (!prop(p.id) || typeof H.station().configureJunction !== 'function') return;
      const cfg = {};
      if (isJoiner) { const v = +String((jnTimeout && jnTimeout.value) || '').trim(); if (isFinite(v) && v >= 1) cfg.timeoutMin = Math.min(120, Math.floor(v)); }
      if (isLoop) {
        const v = +String((loopMax && loopMax.value) || '').trim(); if (isFinite(v) && v >= 1) cfg.maxIter = Math.min(loopMaxCeil, Math.floor(v));
        if (gate.done) cfg.done = gate.done;
        if (gate.when) cfg.when = gate.when;
        if (p.onSpent) cfg.onSpent = p.onSpent;   // the gate's policy when its passes run out is not edited here, but a save replaces the settings wholesale: it names what the gate already says
      }
      // left as it was (DONE, a click past the field): nothing is written, so UNDO gets no empty step and REDO keeps what it held
      if (asSaved(cfg) === gateSaved) { showSaved(cfg); return; }
      const res = H.station().configureJunction(p.id, Object.keys(cfg).length ? cfg : null);
      if (!res || !res.ok) { H.sfx('bad'); return; }
      showSaved(res); gateSaved = asSaved(res); H.sfx('click');
      const said = isJoiner
        ? (res.timeoutMin ? '✓ saved — waits ' + res.timeoutMin + ' min, then releases partial' : '✓ saved — station default (10 min), then releases partial')
        : '✓ saved — ' + H.loopRuleTxt(res.when, res.maxIter || loopMaxDef) + (res.done ? ' Finished work goes ' + exitTo(res.done) + '.' : '');
      if (isJoiner && jnNote) jnNote.textContent = said;
      if (isLoop && loopNote) loopNote.textContent = said;
      // THE WRONG DONE LANE IS A CYCLE: said HERE, on the field that caused it, with the lane that fixes it
      if (isLoop && loopNote && H.lineCycles()) {
        const onward = loopExits.find(x => x.dir !== (res.done || gate.done));
        loopNote.textContent = '⚠ with finished work going ' + exitTo(res.done || gate.done) + ' the line goes round with no way out — it is refused until DONE points onward' + (onward ? ' (' + onward.label + ')' : '');
      }
      H.flashTip(isJoiner ? 'joiner timeout saved' : 'loop gate saved', true);
    };
    el._saveGate = saveGate;
    for (const n of [jnTimeout, loopMax]) {
      if (!n) continue;
      n.addEventListener('blur', saveGate);
      n.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); saveGate(); } if (e.key === 'Escape') { e.stopPropagation(); n.blur(); } });
    }
    $$('.loop-exit').forEach(b => b.onclick = () => {
      gate.done = b.dataset.dir;
      $$('.loop-exit').forEach(x => x.classList.toggle('active', x.dataset.dir === gate.done));
      if (loopBackEl) loopBackEl.textContent = backTxt(gate.done);
      if ((prop(p.id) || {}).done !== gate.done) gateSaved = '';   // (a pick is written, even of the one that was lit by itself)
      saveGate();
    });
    $$('.loop-when').forEach(b => b.onclick = () => {
      gate.when = (gate.when === b.dataset.tag) ? null : b.dataset.tag;   // click again to clear
      $$('.loop-when').forEach(x => x.classList.toggle('sel', x.dataset.tag === gate.when));
      saveGate();
    });
  }
  // OUTBOX / MERGER / SPLITTER — pure topology, explained (no settings to fill in)
  /* ===== SPLITTER · MERGER · FILTER · OUTBOX (2026-09-27 audit P1/P3/P4) =====
     Each machine says what it DOES here, in plain words, with its wiring drawn — and the splitter says which MODE it is in, read
     from the compiled plan (a JOINER downstream = every branch gets a copy; none = the branches take turns) plus how to switch.
     The FILTER's routes are edited here too (they used to open a full-screen modal): pick the belt each task type takes. */
  /* a junction's belt, named by where it lands: a BAY on this line by the panel's own name for it ("BAY 2 · NOVA", or "BAY 2
     (no agent yet)" — 2026-09-28 retest: a fresh split listed both branches as "nowhere yet"); anything else keeps the floor's label */
  // a branch on its ✕ chip, named the way the strip names it — BAY n · ROLE (two WRITER branches must never read alike)
  function branchLabel(f, pid) {
    const i = f && f.order ? f.order.indexOf(pid) : -1, d = f && f.docks ? f.docks[pid] : null;
    return i < 0 || (prop(pid) || {}).label ? dockLabel(f, pid) : 'STEP ' + (i + 1) + (d && d.role ? ' · ' + d.role : '');
  }
  function laneName(f, l, arrow) {
    const d = l && l.dock && f && f.docks ? f.docks[l.dock] : null;
    if (!d) return l.label;
    return (arrow ? '→ ' : '') + dockLabel(f, l.dock) + (d.agentId ? '' : ' (no agent yet)');
  }
  /* ===== SEND TO (2026-10-10) — the OUTBOX card: where this line's finished work rides on to =====
     One chip per OTHER line (named by its INBOX) + NOWHERE. A chip that would send work round in a circle is disabled and says
     why, right under the chips (never a hover-only reason). station.setSendTo is the one writer (one UNDO); the floor's drag
     (the OUTBOX onto another line's INBOX) and the BELT tool's two clicks write the same pointer. */
  function sendChoices(outboxId) { const st = H.station(); return (outboxId && st && typeof st.sendToChoices === 'function') ? st.sendToChoices(outboxId) : []; }
  /* (10-11) the doc's pointer and the ONE verdict (station.sendToRefusal — the compiler's own rules: both ends on a line, two lines,
     no circle) decide whether it SENDS. A pointer it refuses is OFF — never "rides on to LINE B" for a SEND TO the plan dropped. */
  function sendState(outboxId) {
    const st = H.station(), o = st && outboxId ? st.propById(outboxId) : null;
    if (!o || !o.sendTo) return null;
    const no = typeof st.sendToRefusal === 'function' ? st.sendToRefusal(o.id, o.sendTo) : null;
    return { to: o.sendTo, off: !!no, why: no ? (no.msg || no.error || 'it cannot send there') : '' };
  }
  // a SEND TO chip's line: sendToChoices names it by the one line name (worldmodel.lineName) already
  const sendChipName = c => c.name || Pipeline.lineWord('', H.station().lineLetter ? 'LINE ' + H.station().lineLetter(c.intakeId) : 'ANOTHER LINE');
  function sendTarget(outboxId) {
    const s = sendState(outboxId); if (!s) return null;
    const on = sendChoices(outboxId).find(c => c.on);
    return { name: on ? sendChipName(on) : 'an INBOX', off: s.off };
  }
  /* A JOB SENT HERE STARTS ANOTHER LINE'S PAID JOB (conveyor-ui-01): the line's SEND TO, said where a job is sent (SEND IT DOWN
     THE LINE, RUN ONE REAL JOB) — from the compiled plan's live pointers on THIS line (plan.sendTo), named as the OUTBOX card names
     them (sendTarget). A line with an OUTBOX that sends nowhere hands on only the jobs that land in the one that sends. A target the
     hand-off runner would refuse NOW (no agent on its first BAY, its daily limit spent — the OUTBOX card's own check, sendBlocked) is
     never promised a job: the key says nothing will be sent on, and why. The words are WorkflowLine.onwardPromise — the floor
     FINISH card's ③ RUN ONE REAL JOB says the same (wave-2 repair). */
  function onwardNote() {
    const c = comp(), W = WL();
    if (!c || !W || !W.onwardPromise) return '';
    return W.onwardPromise((H && H.plan && H.plan()) || {}, c.key, (c.outboxes || []).length, typeof Pipeline !== 'undefined' ? Pipeline : null, {
      nameOf: k => { const t = sendTarget(k); return t && !t.off ? t.name : null; }, statsOf: (typeof World !== 'undefined' && World.lineStatsFor ? id => World.lineStatsFor(id) : null), mark: n => '<b>' + esc(n) + '</b>' });
  }
  /* A HAND-OFF THE STATION WOULD REFUSE IS SAID BEFORE ANY JOB (conveyor-ui-05): the hand-off runner refuses a target line with no
     crewed entry dock, or whose daily limit is spent (handoff-runner preflight). The OUTBOX card reads the same floor facts — the
     compiled plan's crewed docks on that line (the question trigger-runner crewedDocksOnLine asks) and the line's TODAY spend
     against its cap (World.lineStatsFor, the LINE BUDGET ledger) — so it never promises a hand-off that would be refused. A spend
     the floor has not read yet says nothing. (The check is WorkflowLine.sendRefusal: the send keys and the FINISH card ask it too.) */
  function sendBlocked(outboxId, name) {
    const W = WL(), r = W && W.sendRefusal ? W.sendRefusal((H.plan && H.plan()) || {}, outboxId, typeof Pipeline !== 'undefined' ? Pipeline : null, (typeof World !== 'undefined' && World.lineStatsFor ? id => World.lineStatsFor(id) : null)) : null;
    if (!r) return '';
    return '<p class="wf-warnline" id="send-blocked">' + esc(W.sendRefusalText(name, r))
      + (r.code === 'CAP' ? ' — nothing is sent on until tomorrow, or until its LINE BUDGET is raised.' : ' — nothing is sent on until it has one.') + '</p>';
  }
  function paintOutbox(body, f, p) {
    const choices = sendChoices(p.id), on = choices.find(c => c.on), ss = sendState(p.id);
    const nameOf = sendChipName;
    const oldBelts = H.station().oldHandoffBelts ? H.station().oldHandoffBelts(p.id) : [];
    const onName = on ? nameOf(on, choices.indexOf(on)) : null;
    // NOWHERE is pressed only when the OUTBOX points nowhere — a pointer the compiler turned off is still a pointer NOWHERE clears
    const chips = '<button type="button" class="wf-chip" data-sendto="" aria-pressed="' + !ss + '">NOWHERE</button>'
      + choices.map((c, i) => '<button type="button" class="wf-chip' + (c.refusal ? ' off' : '') + '" data-sendto="' + esc(c.intakeId) + '" aria-pressed="' + c.on + '"'
        + (c.refusal ? ' aria-disabled="true"' : '') + '>' + esc(nameOf(c, i)) + '</button>').join('');
    /* AN OUTBOX ON NO LINE (conveyor-ui-16) refuses every line for the one same reason: no chip per line, one sentence (NOWHERE
       stays while a stale pointer is there to clear). Any other reason shared by several lines is said once, naming them. */
    const endsNoLine = !(H.lineOfProp && H.lineOfProp(p.id));
    const whyBy = new Map();
    choices.forEach((c, i) => { if (!c.refusal) return; const m = c.refusal.msg || c.refusal.error; if (!whyBy.has(m)) whyBy.set(m, []); whyBy.get(m).push(nameOf(c, i)); });
    const why = [...whyBy].map(([m, names]) => '<p class="wf-help dim wf-sendwhy">' + esc(names.join(', ')) + ' — ' + esc(m) + '</p>').join('');
    const blocked = ss && !ss.off && on ? sendBlocked(p.id, onName) : '';
    body.innerHTML = '<section class="wf-sec"><h3><span class="n">OUTBOX</span>Collect the finished work</h3>'
      + '<p class="wf-help">' + (f && f.outbox.reached ? 'This line’s finished work lands here — leave build mode and click it to read what came back.' : f && f.outbox.reachedOnceCrewed ? 'Connected. Give every step an agent and this line’s finished work lands here.' : 'Drag the last workstation onto this OUTBOX, or pick BELT and click them in that order.') + '</p>'
      + '<h4 class="wf-sub">SEND TO ›</h4>'
      + (oldBelts.length ? '<p class="wf-warnline">An old belt joins these lines into one.</p><button type="button" class="bb sm" id="wf-convert-sendto">MAKE IT A SEND TO</button>' : '')
      + (choices.length && endsNoLine
          ? (ss ? '<div class="wf-chips" role="group" aria-label="Where this line sends its finished work"><button type="button" class="wf-chip" data-sendto="" aria-pressed="false">NOWHERE</button></div>' : '')
            + '<p class="wf-help dim" id="send-noline">Once this OUTBOX ends a line, pick the line its finished work goes on to.</p>'
        : choices.length ? '<div class="wf-chips" role="group" aria-label="Where this line sends its finished work">' + chips + '</div>' + why
        : oldBelts.length ? '' : '<p class="wf-help dim">There is no other line on the floor yet. Build one, then pick it here to hand this line’s finished work on to it.</p>')
      // (a job is handed on only when it finishes CLEAN — handoff-runner — and only while the target line can take it: sendBlocked)
      + (ss || !endsNoLine ? '<p class="wf-help' + (ss && ss.off ? ' wf-warnline' : '') + '" id="send-note">' + (ss && !ss.off && onName ? 'Every job that finishes cleanly here is sent on to <b>' + esc(onName) + '</b> — that line’s crew works it next, under its own budget. This line’s result stays here too.'
        : ss ? '✕ Its SEND TO' + (onName ? ' <b>' + esc(onName) + '</b>' : '') + ' is off, so nothing is sent on — ' + esc(ss.why) + ' (Or pick NOWHERE.)' : 'This line’s work stops here.') + '</p>' : '')

      + blocked
      + (endsNoLine ? '' : '<p class="wf-help dim">Or drag this OUTBOX onto another line’s INBOX. One UNDO takes it back.</p>') + '</section>';
    const convert = body.querySelector('#wf-convert-sendto');
    if (convert) convert.onclick = () => { const r = H.station().convertHandoffBelt(p.id); if (r && r.ok) { H.sfx('click'); paint(true); } else { H.sfx('bad'); note((r && r.msg) || 'the old belt could not be converted', true, convert); } };
    body.querySelectorAll('[data-sendto]').forEach(b => { b.onclick = () => {
      const note = $('#send-note');
      if (b.getAttribute('aria-pressed') === 'true') return;
      if (b.classList.contains('off')) { H.sfx('bad'); const c = choices.find(x => x.intakeId === b.dataset.sendto); if (note) note.textContent = '✕ ' + ((c && c.refusal && c.refusal.msg) || 'cannot send there'); return; }
      const r = H.station().setSendTo(p.id, b.dataset.sendto || null);
      if (!r || !r.ok) { H.sfx('bad'); if (note) note.textContent = '✕ ' + ((r && r.msg) || 'not saved'); return; }
      H.sfx('click'); paint(true);
    }; });
  }
  function paintPlain(body, f, p) {
    if (p.t === 'filter') return paintFilter(body, f, p);
    if (p.t === 'outbox') return paintOutbox(body, f, p);
    const info = H.junctionInfo ? H.junctionInfo(p.id) : null, cfg = (info && info.cfg) || null, lanes = (info && info.lanes) || [];
    const dia = H.machineDiagram ? H.machineDiagram(p.t) : '';
    // Floor directions can put the second numbered step first. Order only
    // the links and removal controls here, leaving the actual belt order alone.
    const rank = l => l.dock && f?.order?.includes(l.dock) ? f.order.indexOf(l.dock) : Infinity;
    const byStep = lanes.slice().sort((a, b) => rank(a) - rank(b));
    const branches = n => byStep.length
      ? '<ul class="wf-branches">' + byStep.map(l => {
        const d = l.dock && f?.docks?.[l.dock];
        if (!d || rank(l) === Infinity) return '<li>' + esc(laneName(f, l, true)) + '</li>';
        const named = (prop(l.dock) || {}).label || d.role;
        const target = named ? laneName(f, l, false) : d.agentId ? nameOf(d.agentId) : 'Choose an agent';
        return '<li><button type="button" class="wf-branch" data-branch="' + esc(l.dock) + '">'
          + '<span>Step ' + (rank(l) + 1) + '</span>' + esc(target) + '<span aria-hidden="true">›</span></button></li>';
      }).join('') + '</ul>'
      : '<p class="wf-warnline">' + n + '</p>';
    if (p.t === 'splitter') {
      /* THE MODE IS A CHOICE (2026-09-28): COPY TO EACH / TAKE TURNS, right here. The floor's rule stands — a JOINER where
         the branches meet makes a split copy, a MERGER lets it take turns — and the switch swaps that junction for you. */
      /* THREE CHOICES (2026-10-10 — "the option is greyed out"): COPY TO EACH, SPLIT THE JOB, TAKE TURNS. A choice the floor
         can't make yet says WHY right under the picks, in the panel — the reason used to live only in a hover tip. */
      const sm = H.splitModeInfo ? H.splitModeInfo(p.id) : null;
      const mode = sm ? sm.mode : (cfg && cfg.fanout ? 'copy' : 'turns');
      const copies = mode !== 'turns';
      const stepOf = m => (sm ? (m === 'divide' ? sm.toDivide : m === 'copy' ? sm.toCopy : sm.toTurns) : null);
      const LABEL = { copy: 'COPY TO EACH', divide: 'SPLIT THE JOB', turns: 'TAKE TURNS' };
      const isOff = m => m !== mode && (!stepOf(m) || !stepOf(m).ok);
      const pick = (m, sub) => {
        const on = m === mode, step = stepOf(m), off = isOff(m);
        return '<button type="button" class="wf-chip wf-modepick' + (off ? ' off' : '') + '" data-smode="' + m + '" aria-pressed="' + on + '"'
          + (off ? ' aria-disabled="true" data-tip="' + esc((step && step.msg) || 'not available on this floor yet') + '"' : '') + '><b>' + LABEL[m] + '</b><small>' + esc(sub) + '</small></button>';
      };
      const whyOff = ['copy', 'divide', 'turns'].filter(isOff).map(m => '<li><b>' + LABEL[m] + '</b> — ' + esc((stepOf(m) && stepOf(m).msg) || 'not available on this floor yet') + '</li>').join('');
      const leadNote = mode !== 'divide' && sm && sm.toDivide && sm.toDivide.ok && sm.toDivide.addLead ? '<p class="wf-help dim">SPLIT THE JOB adds a PLANNER step to divide the work.</p>' : '';
      const MODE_TEXT = {
        copy: 'Each job is copied to <b>every</b> branch. The JOINER after the branches waits for all of them, then sends one combined result on. Branches that are one step each work at the same time.',
        divide: 'The step before the splitter writes the job as numbered parts, one per branch. Each branch is handed <b>only its own part</b>, they work at the same time, and the JOINER puts the parts back together. A branch that fails is named in the result; the others still finish.',
        turns: 'Each job goes down <b>one</b> branch, and the next job takes the next branch — jobs from different chats, schedules or triggers are shared between the agents (a new message in the SAME chat still replaces the one before it). A branch with no agent yet is skipped. To share ONE job between agents, use SPLIT THE JOB.'
      };
      body.innerHTML = '<section class="wf-sec"><h3><span class="n">SPLITTER</span>' + (mode === 'divide' ? 'The job is split into parts' : copies ? 'Every branch gets a copy' : 'Branches take turns') + '</h3>'
        + '<div class="wf-modepicks wf-modepicks-3" role="group" aria-label="What this splitter does with each job">'
        + pick('copy', 'Everyone gets the full job. Combine their results.')
        + pick('divide', 'Give each branch one part. Combine the parts.')
        + pick('turns', 'Send each new job to the next branch in turn.')
        + '</div>'
        + (whyOff ? '<ul class="wf-why" aria-label="Why a choice is not available yet">' + whyOff + '</ul>' : '') + leadNote
        + '<h4 class="wf-sub">Branches</h4>' + branches('No branches yet. Run two belts OUT of the splitter: drag from the SPLITTER onto the next machine, then again for the second branch.')
        + '<details class="wf-more"><summary>How this mode works</summary><div class="wf-mode">' + dia + '<p>' + MODE_TEXT[mode] + '</p></div>'
        // (COPY TO EACH and SPLIT THE JOB both meet at a JOINER: only TAKE TURNS swaps it for a MERGER)
        + '<p class="wf-help" id="split-note">Switching to or from TAKE TURNS swaps the JOINER or MERGER where the branches meet; COPY TO EACH and SPLIT THE JOB share the JOINER. Same belts, one UNDO.</p></details></section>'
        + (H.lineEdit ? '<section class="wf-sec wf-shape"><h3>Shape the line</h3><div class="wf-chips">'
          + editBtn('addArm', p.id, { split: p.id }, '⑂ ADD A BRANCH', mode === 'divide' ? 'one more step takes one more part of the job — the step before the splitter writes one part per branch, and the JOINER waits for it too'
            : copies ? 'one more step gets a copy of every job — the JOINER waits for it too' : 'one more step takes its turn with the others')
          + byStep.filter(l => l.dock).map(l => editBtn('removeArm', p.id, { split: p.id, head: l.dock }, '✕ ' + branchLabel(f, l.dock), 'take this branch out, every step on it; a split left with one branch folds away')).join('')
          + '</div><p class="wf-help dim">A branch comes out whole — the steps on it and their belts. One UNDO takes it back.</p></section>' : '');
      wireEdits(body);
      body.querySelectorAll('[data-branch]').forEach(b => { b.onclick = () => { H.sfx('click'); select(b.dataset.branch); }; });
      body.querySelectorAll('[data-smode]').forEach(b => { b.onclick = () => {
        const report = msg => refuse(msg, b);
        if (b.getAttribute('aria-pressed') === 'true') return;
        if (b.classList.contains('off')) { report(b.getAttribute('data-tip') || 'not available on this floor yet'); return; }
        const r = H.setSplitMode ? H.setSplitMode(p.id, b.dataset.smode) : null;
        if (!r || !r.ok) { report((r && r.msg) || 'could not switch'); return; }
        H.sfx('click'); paint(true);
      }; });
      return;
    }
    if (p.t === 'merger') {
      body.innerHTML = '<section class="wf-sec"><h3><span class="n">MERGER</span>Several belts share one</h3>'
        + '<div class="wf-mode">' + dia + '<p>Belts that run into the merger continue as one belt. <b>Nothing waits and nothing is combined</b>: every job goes on by itself.</p></div>'
        + '<p class="wf-help">Want the branches of ONE job combined into a single result? Use a JOINER instead.</p></section>';
      return;
    }
    // (the OUTBOX never reaches here: paintOutbox above is the one place its help is written)
    const TXT = [String(p.t).toUpperCase(), 'Part of the line', 'Drag from one machine onto the next to connect them.'];
    body.innerHTML = '<section class="wf-sec workflow-no-settings"><h3><span class="n">' + esc(TXT[0]) + '</span>' + esc(TXT[1]) + '</h3><p class="wf-help">' + esc(TXT[2]) + '</p>'
      + '<p class="wf-help dim">No extra settings needed — the belts you draw decide the paths.</p></section>';
  }
  function paintFilter(body, f, p) {
    const info = H.junctionInfo ? H.junctionInfo(p.id) : null, lanes = (info && info.lanes) || [];
    const cur = { routes: (p.routes && typeof p.routes === 'object') ? Object.assign({}, p.routes) : {}, def: p.def || null };
    const selOf = tag => (tag === '__def__' ? cur.def : cur.routes[tag]);
    const ROWS = [['code', 'CODE', 'building or fixing software'], ['research', 'RESEARCH', 'finding and reading sources'], ['__def__', 'EVERYTHING ELSE', 'the fallback for any other task']];
    const rows = ROWS.map(([tag, label, hint]) => '<div class="wf-route"><span class="wf-route-k">' + label + '<small>' + esc(hint) + '</small></span><span class="wf-chips">'
      + (lanes.length ? lanes.map(l => '<button type="button" class="wf-chip" data-ftag="' + tag + '" data-fdir="' + l.dir + '" aria-pressed="' + (selOf(tag) === l.dir) + '">' + esc(laneName(f, l, false)) + '</button>').join('') : '<span class="dim">no belt out yet</span>')
      + '</span></div>').join('');
    body.innerHTML = '<section class="wf-sec"><h3><span class="n">FILTER</span>Send each type of task its own way</h3>'
      + '<div class="wf-mode">' + (H.machineDiagram ? H.machineDiagram('filter') : '') + '<p>The filter reads each task and sorts it by <b>type</b>: code, research, or everything else. Pick the belt each type takes.</p></div>'
      + (lanes.length ? '' : '<p class="wf-warnline">Run belts OUT of the filter first (drag from the FILTER onto the next machine). Each belt out appears here.</p>')
      + '<div class="wf-routes">' + rows + '</div>'
      + '<p class="wf-help" id="flt-note">' + (cur.def ? 'Saved as you choose.' : 'Choose a belt for EVERYTHING ELSE so no task is left without a way out.') + '</p>'
      + '<p class="wf-help dim">The filter only knows these three types. A task already addressed to one agent follows that agent’s belt instead.</p></section>'
      + (H.lineEdit ? '<section class="wf-sec wf-shape"><h3>Shape the line</h3><div class="wf-chips">'
        + [['code', 'CODE', 'an ENGINEER'], ['research', 'RESEARCH', 'a RESEARCHER']].filter(([tag]) => canEdit('addRoute', p.id, { id: p.id, tag }).error !== 'HAS_ROUTE')
          .map(([tag, lbl, who]) => editBtn('addRoute', p.id, { id: p.id, tag }, '+ A STEP FOR ' + lbl, who + ' takes ' + lbl + ' work, then hands on to where everything else goes')).join('')
        + editBtn('removeSorter', p.id, { id: p.id }, '✕ REMOVE THE SORTER', 'the FILTER and the steps it sorts work to go; the line runs straight on to where everything else went')
        + '</div><p class="wf-help dim">Take out a route step (its card: ✕ REMOVE STEP) and that type goes with everything else. One UNDO takes any change back.</p></section>' : '');
    wireEdits(body);
    const note = $('#flt-note');
    body.querySelectorAll('[data-ftag]').forEach(b => { b.onclick = () => {
      const tag = b.dataset.ftag, dir = b.dataset.fdir;
      if (tag === '__def__') cur.def = cur.def === dir ? null : dir;
      else if (cur.routes[tag] === dir) delete cur.routes[tag]; else cur.routes[tag] = dir;
      const res = H.station().configureJunction(p.id, { routes: cur.routes, def: cur.def });
      if (!res || !res.ok) { H.sfx('bad'); if (note) note.textContent = '✕ not saved — ' + ((res && (res.msg || res.error)) || 'try again'); return; }
      H.sfx('click');
      body.querySelectorAll('[data-ftag="' + tag + '"]').forEach(x => x.setAttribute('aria-pressed', String(selOf(tag) === x.dataset.fdir)));
      if (note) note.textContent = cur.def ? '✓ saved' : 'Saved. Now choose a belt for EVERYTHING ELSE so no task is left without a way out.';
    }; });
  }

  /* ===== THE STEP TEST — the whole line, pausing at every handoff (STEPTEST contract) ===== */
  function stopPoll() { clearTimeout(S.pollTimer); S.pollTimer = 0; S.pollFor = null; }
  function poll() {
    stopPoll();
    if (S.session && typeof World !== 'undefined' && World.noteStepTest) World.noteStepTest(S.session);   // LINE WATCH: the bay lamps follow this session
    const s = S.session; if (!s || !WL().isLive(s) || s.state !== 'running') return;
    S.pollFor = s.id;
    S.pollTimer = setTimeout(() => {
      const id = S.pollFor;
      api('/api/routing/steptest/' + encodeURIComponent(id)).then(r => {
        if (!el || S.pollFor !== id) return;
        if (r.j && r.j.session) { S.session = r.j.session; S.sessionErr = null; if (S.session.state === 'paused') { S.handoff = null; S.handoffFor = null; H.sfx('chime'); } }
        else S.sessionErr = (r.j && r.j.error) || 'lost the session (HTTP ' + r.status + ')';
        paint(!typing()); poll();
      }).catch(() => { S.sessionErr = 'the station did not answer — the test may still be running'; paint(!typing()); S.pollTimer = setTimeout(poll, 2000); });
    }, 700);
  }
  /* (sweep 2026-09-25) THE FLOOR FIRST: the sidecar resolves a paused crate's next dock (and a re-run's brief) from the
     plan it HOLDS — a bay added or crewed in the panel reaches it only when the plan is posted. Every verb that walks
     the line flushes the plan first (as the brief rewrite always did): CONTINUE after "add a BAY" + crewing it used to
     end the test at the old plan's dead end. */
  function afterFlush(fn) {
    S.busy = true; paint(true);
    H.planGate(comp()).then(gate => {
      S.busy = false;
      if (gate && gate.refuse) { S.sessionErr = gate.refuse; H.sfx('bad'); paint(true); return; }
      fn();
    }, () => { S.busy = false; fn(); });
  }
  // re-read a paused session after the floor may have changed: the server re-previews the next dock on GET
  function refreshPaused() {
    const id = S.session && S.session.id; if (!id) return;
    H.planGate(comp()).then(() => api('/api/routing/steptest/' + encodeURIComponent(id))).then(r => {
      if (el && r && r.j && r.j.session && S.session && S.session.id === id) { S.session = r.j.session; paint(!typing()); }
    }).catch(() => {});
  }
  function sessionCall(verb, body) {
    const s = S.session; if (!s) return Promise.resolve();
    S.busy = true; paint(true);
    return api('/api/routing/steptest/' + encodeURIComponent(s.id) + '/' + verb, 'POST', body || {}).then(r => {
      if (r.j && r.j.session) { S.session = r.j.session; S.sessionErr = null; }
      else S.sessionErr = (r.j && r.j.error) || verb + ' refused (HTTP ' + r.status + ')';
    }).catch(() => { S.sessionErr = 'the station did not answer'; }).then(() => { S.busy = false; paint(true); poll(); });
  }
  function startSession(text, pause) {
    const c = comp(); if (!c) return;
    const issue = stepTestUnavailable();
    if (issue) { S.sessionErr = issue; paint(true); return; }
    saveOpenFields();
    S.busy = true; S.sessionErr = null; S.hop = null; paint(true);
    H.planGate(c).then(gate => {
      if (gate && gate.refuse) throw new Error(gate.refuse);
      return api('/api/routing/steptest', 'POST', { line: c.key, text, pause });
    }).then(r => {
      if (!r.j || !r.j.ok || !r.j.session) throw new Error((r.j && r.j.error) || 'step test refused (HTTP ' + r.status + ')');
      S.session = r.j.session; S.testJob[S.lineKey] = text; saveTests();
    }).catch(e => { S.sessionErr = String((e && e.message) || e); H.sfx('bad'); })
      .then(() => { S.busy = false; paint(true); poll(); });
  }
  // the BAY a hop ran at: its own dockId (multi-bay), else the first bay the agent crews on this line (older sessions)
  function hopDock(f, h) { if (!f || !h) return null; if (h.dockId && f.docks[h.dockId]) return h.dockId; const pid = f.order.find(x => f.docks[x].agentId === h.agentId); return pid || null; }
  const nextDockOf = (f, nx) => !f || !nx || nx.kind !== 'agent' ? null : ((nx.dockId && f.docks[nx.dockId]) ? nx.dockId : f.order.find(x => f.docks[x].agentId === nx.agentId) || null);
  /* THE TEST VIEW'S MODES (2026-09-28 — one TEST control instead of four buttons that meant four different things). Each
     mode says what it spends and where its result goes; STEP THROUGH needs the sidecar's step-test seam, and a station
     without it says so and offers SEND A REAL JOB. The test job typed here is the INBOX's test job. */
  const TEST_MODES = [
    ['watch', 'WATCH IT · FREE', 'a crate rides the belts; no agent runs'],
    ['step', 'STEP THROUGH · REAL', 'pauses at every hand-off; nothing is delivered'],
    ['real', 'SEND A REAL JOB', 'find the result in FILES & REVIEWS']   // (org D10) where its ✓ DELIVERED line points
  ];
  /* THE JOB, READ BACK (2026-09-30 — Andrew: "if the output is terrible and not consistent … how the user can properly correct
     it"): a job sent from the panel (SEND A JOB, or TEST's SEND A REAL JOB) comes back as the WHOLE result — never 80 characters
     — and HOW EACH STEP DID IT: every stage's own reply, read from its run's transcript (GET /api/transcript by runId: the OUTBOX
     window's own read), in line order and named by its BAY, so a Commander can see which step made the result what it is. A
     refused or stopped job keeps the server's verdict as before. A step whose reply cannot be read says so — nothing is guessed. */
  const stepOut = {};   // runId → 'loading' | { output } | { err }
  /* A REPLY READS AS COMMS READS IT (2026-09-30 — a real model's result showed its **bold** as asterisks): the result, each step's
     reply and last time's result are drawn by COMMS' own renderer (Chat.renderProse: escape-first — bold, lists, headings, links),
     plain text where it is not loaded. */
  function proseInto(n, raw) {
    if (!n) return;
    if (typeof Chat !== 'undefined' && Chat.renderProse) { n.classList.add('wf-md'); Chat.renderProse(n, raw); }
    else n.textContent = raw;
  }
  const stepText = got => !got || got === 'loading' ? 'reading…' : got.err ? '⚠ ' + got.err : (got.output || 'this step replied with nothing');
  function readStep(r, streamId) {
    if (!r || !r.runId || stepOut[r.runId]) return;
    stepOut[r.runId] = 'loading';
    const done = got => {
      stepOut[r.runId] = got;
      if (el) el.querySelectorAll('.wf-step-out').forEach(n => { if (n.dataset.run === r.runId) { const io = n.querySelector('.wf-io'); if (io) { if (got && got.output) proseInto(io, got.output); else io.textContent = stepText(got); } } });
    };
    api('/api/transcript?stream=' + encodeURIComponent(streamId || r.streamId || '') + '&agent=' + encodeURIComponent(r.agentId || 'agent') + '&runId=' + encodeURIComponent(r.runId) + '&limit=50')
      .then(({ status, j }) => {
        const turns = status === 200 && j && Array.isArray(j.turns) ? j.turns : null;
        if (!turns) return done({ err: 'this step’s reply could not be read' });
        const said = turns.filter(m => m && m.role === 'assistant' && String(m.content || '').trim() && String(m.content).trim() !== '[SILENT]');
        done({ output: said.length ? String(said[said.length - 1].content) : '' });
      }, () => done({ err: 'this step’s reply could not be read — is the station running?' }));
  }
  function readJobSteps() {
    const sr = H.sampleState ? H.sampleState() : null, c = comp();
    if (sr && c && sr.key === c.key && sr.view && (sr.runs || []).length) (sr.runs || []).forEach(r => readStep(r, sr.streamId));
  }
  /* THE LOOP'S NOTE, IN WORDS (2026-09-30): a review loop that ran out of tries staples its machine note to the result
     ("[LOOP — exhausted: 3 passes round the gate at 19,10 without VERDICT: approved — leaving on DONE unapproved]"). The card
     lifts it out of the result and says what it means; the result box shows the work alone. */
  const LOOP_NOTE = /^\[LOOP — (exhausted|escalated): (\d+) pass(?:es)? round the gate[^\n]*\]\s*/gm;
  function loopNotes(text) {
    const notes = [];
    const rest = String(text || '').replace(LOOP_NOTE, (m, kind, n) => {
      notes.push(kind === 'escalated' ? 'The review loop used all ' + n + ' tries without an approval, so the work went on to the escalation step.'
        : 'The review loop used all ' + n + ' tries without an approval, so the last version shipped as it was.');
      return '';
    });
    return { notes, rest };
  }
  /* WHERE THE JOB IS NOW (2026-09-30 — ease of use): while a sent job rides the line, the send box names the step working it —
     "Now: step 2 of 3 · REVIEWER · NOVA is working · 12s" — read from the floor's own bay lamps (LineWatch: WORKING only once the
     sidecar confirmed the run at that bay), re-read every second while the job is out. Between steps it says the job is being
     handed on; it never guesses a step. */
  let liveTimer = 0, liveSeen = false;   // liveSeen: a step of THIS job has been seen working (else it is still going in)
  function liveNow(f) {
    const order = (f && f.order) || [];
    if (!H.bayLive || !order.length) return { text: 'The job is riding the line…', id: null };
    const at = st => { for (let i = 0; i < order.length; i++) { const s = H.bayLive(order[i]); if (s && s.state === st) return { i, s, id: order[i], p: prop(order[i]) || {} }; } return null; };
    const w = at('working');
    if (w) { liveSeen = true; return { id: w.id, text: 'Now: step ' + (w.i + 1) + ' of ' + order.length + ' · ' + (w.p.label || w.p.role || 'STEP') + ' · ' + String(nameOf(w.s.agentId || w.p.agentId)).toUpperCase() + ' is working' + (w.s.forMs != null ? ' · ' + Math.round(w.s.forMs / 1000) + 's' : '') }; }
    const q = at('waiting');
    if (q) return { id: null, text: 'Next: step ' + (q.i + 1) + ' of ' + order.length + ' · ' + (q.p.label || q.p.role || 'STEP') + ' · waiting for ' + String(nameOf(q.p.agentId)).toUpperCase() };
    return { id: null, text: liveSeen ? 'Handing the job on to the next step…' : 'Sending the job into the line…' };
  }
  const liveText = f => liveNow(f).text;
  // the diagram's tile of the step working now wears the working edge (only the lamp's WORKING — never a guess)
  function markWorking(id) { if (el) el.querySelectorAll('#wf-strip .wf-node').forEach(n => n.classList.toggle('working', !!id && n.dataset.node === id)); }
  function tickLive() {
    const sr = H.sampleState ? H.sampleState() : null;
    if (!el || !sr || !sr.pending) { clearInterval(liveTimer); liveTimer = 0; markWorking(null); return; }
    const now = liveNow(flow()), n = el.querySelector('#wf-send-live');
    if (n) n.textContent = now.text;
    markWorking(now.id);
  }
  function startLive() { if (!liveTimer) liveTimer = setInterval(tickLive, 1000); }
  /* THE SEND BOX'S MOVING PARTS ARE LIVE (2026-09-30, found walking a fresh station): its keys, where the job is now, and the job
     read back. The panel never rebuilds its body while a field has focus (paintLive), and a Commander who types the job and
     presses SEND can keep the cursor in the box (WebKit leaves focus in a textarea when a button is clicked) — the job ran, and
     the card never showed it riding or what came back. As a LIVE region this part follows the job whatever has focus, and is
     left alone only while the cursor is INSIDE it (the NEEDS CHANGES box), so nothing being typed there is rebuilt. */
  function sendDynHTML(f) {
    const c = comp(), sr = H.sampleState ? H.sampleState() : null, mine = sr && c && sr.key === c.key ? sr : null;
    return '<div class="wf-row"><button type="button" class="bb sm refit-primary" id="wf-send"' + ((mine && mine.pending) || !c ? ' disabled' : '') + '>'
      + (mine && mine.pending ? (mine.phase === 'post' ? 'POSTING LINE…' : 'THE JOB IS RIDING THE LINE…') : '▶ SEND A JOB') + '</button>'
      + (mine && mine.pending && mine.phase === 'run' && H.stopSample ? '<button type="button" class="bb sm" id="wf-send-stop"' + (mine.stopping ? ' disabled' : '') + ' data-tip="stop this job: the running step is cut off and nothing more runs — what already ran is counted">' + (mine.stopping ? 'STOPPING…' : '■ STOP') + '</button>' : '')
      + '</div>' + (mine && mine.pending && mine.phase === 'run' ? '<p class="wf-help wf-live" id="wf-send-live" role="status">' + esc(liveText(f)) + '</p>' : '')
      + '<p class="wf-help dim">The whole line works on it for real — real agents, real cost — and the result lands in this line’s OUTBOX and is also filed in FILES &amp; REVIEWS.' + onwardNote() + '</p>'
      + (mine && mine.view ? jobResultHTML(mine, f) : '');
  }
  // wire the SEND box's keys (again after paintLive rebuilt the region: one wiring per element)
  function wireSend() {
    const send = $('#wf-send'); if (!send || send._wired) return;
    send._wired = true;
    send.onclick = () => {
      const job = $('#wf-send-in'), cc = comp(); if (!cc || !job) return;
      const t = job.value.trim();
      if (!t) { refuse('write the job first: what should the line work on?', send); job.focus(); return; }
      if (t.length > 2000) { refuse('Shorten the job to 2,000 characters or fewer. Nothing was sent.', send); job.focus(); return; }
      job.blur();   // the cursor leaves the box: the card follows the job from here
      S.testJob[S.lineKey] = job.value; saveTests(); S.prevJob = null; liveSeen = false;   // a new job: nothing to compare it with, nothing seen working yet
      H.runSample(cc, { text: t, onUpdate: jobUpdate }); startLive();
    };
    const sendStop = $('#wf-send-stop'); if (sendStop) sendStop.onclick = () => {
      H.sfx('click');
      H.stopSample().then(r => {
        if (!r || !r.ok) { H.sfx('bad'); H.flashTip('✕ ' + ((r && r.error) || 'could not stop the job'), false); }
        else H.flashTip('stopping — the running step is cut off and nothing more runs', true);
        paint(false);
      });
      paint(false);
    };
    wireJob();
    const sr = H.sampleState ? H.sampleState() : null, c = comp();
    if (sr && c && sr.key === c.key && sr.pending) startLive();   // (a job already out when the card opens: the read-out picks it up)
  }
  // a run's recorded end, in words (the step list and the problem line say it this way — never the raw reason code)
  // review r8: a step someone stopped ('cancelled') and one that asked a question ('clarifying') each say so — they printed the raw word
  const RUN_END = { empty: 'gave no final answer', error: 'hit an error', max_iters: 'ran out of turns', budget: 'hit the spending cap',
    refusal: 'refused the work', interrupted: 'was interrupted', stopped: 'was stopped', cancelled: 'was stopped', clarifying: 'asked a question', 'interrupted-resumable': 'was interrupted' };
  const runEnd = r => RUN_END[r] || String(r || 'did not finish').replace(/_/g, ' ');
  function jobResultHTML(mine, f) {
    // in a schedule's history words when a sign-in plan paid or nobody settled it, never "$0.0000" (runoutcome.js costWords)
    const costOf = (rows, usd) => typeof RunOutcome !== 'undefined' && RunOutcome.costWords ? RunOutcome.costWords(rows, usd, 4) : '$' + (+usd || 0).toFixed(4);
    // (typed-outcomes) a step finished only when its run row's outcome SUCCEEDED; a 'done' that did not names its outcome
    const stepOk = r => (typeof RunOutcome !== 'undefined' ? RunOutcome.ofRow(r).ok : r.reason === 'done');
    // a stopped step is no problem: never the warn tone (review r8)
    const stepStopped = r => (typeof RunOutcome !== 'undefined' ? RunOutcome.ofRow(r).outcome === 'stopped' : r.reason === 'cancelled');
    const noDesk = r => r.failureCode === 'capability_denied';   // the station's own gate: no desk, so the step never started and a resend changes nothing
    const limitsLost = r => r.failureCode === 'spend_limits_unread';   // the saved spending limits: a resend is refused the same way
    const stepEnd = r => (noDesk(r) ? 'has no desk in this room' : r.reason !== 'done' ? runEnd(r.reason) : (typeof RunOutcome !== 'undefined' ? 'ended: ' + RunOutcome.line(RunOutcome.ofRow(r)) : 'did not finish'));
    const v = mine && mine.view; if (!v) return '';
    const runs = (mine.runs || []).slice().reverse();   // line order (the server lists the newest first)
    // STOPPED by the Commander, or REFUSED before any step ran: the server's own verdict card, as before
    if (v.stopped || (!v.ok && !runs.length)) return '<div class="wf-sample-res">' + H.sampleHTML(v) + '</div>';
    const P = typeof Pipeline !== 'undefined' ? Pipeline : null, out = String(mine.output || '');
    const ln = loopNotes(P && P.stripVerdictLine ? P.stripVerdictLine(out) : out), shown = ln.rest;   // a reviewer's VERDICT line and the loop's note steer the line; they are not the work
    const prev = S.prevJob && S.prevJob.stamp !== mine.stamp && S.prevJob.text === mine.text ? S.prevJob : null;
    const passes = {};   // a looping line runs a BAY more than once: its later runs say which pass they were
    const steps = runs.map((r, i) => {
      // a step goes by its NAME first, then its role — the strip's and the tiles' word for it (conveyor-ui-15)
      const pr = r.dockId ? prop(r.dockId) : null, role = (pr && (pr.label || pr.role)) || null, k = r.dockId || r.agentId, pass = passes[k] = (passes[k] || 0) + 1;
      return '<details class="wf-more wf-step-out" data-run="' + esc(r.runId) + '"><summary><span>' + (i + 1) + ' · ' + esc((role ? role + ' · ' : '') + String(nameOf(r.agentId)).toUpperCase() + (pass > 1 ? ' · pass ' + pass : '')) + '</span>'
        + '<span class="src' + (r.reason && !stepOk(r) && !stepStopped(r) ? ' warn' : '') + '">' + (r.reason && !stepOk(r) ? esc(stepEnd(r)) + ' · ' : '') + costOf(r, r.usd) + '</span></summary>'
        + '<div class="wf-io">' + esc(stepText(stepOut[r.runId])) + '</div></details>';
    }).join('');
    /* A JOB WHOSE STEPS RAN BUT DID NOT ALL FINISH CLEAN (2026-09-30, real model: a RESEARCHER answered, then its model sent empty
       turns — the run ended "empty", the WRITER still wrote a good answer, and the card said only "REFUSED — sample job did not
       complete cleanly"). It is said as FINISHED WITH A PROBLEM: which step, what happened, in words; what came out, and every step. */
    const bad = v.ok ? null : runs.find(r => r.reason && !stepOk(r));
    const badLine = v.ok ? '' : bad
      ? (() => { const pr = bad.dockId ? prop(bad.dockId) : null, nm = pr && (pr.label || pr.role); return 'The ' + (nm ? nm + ' step' : 'step') + ' (' + String(nameOf(bad.agentId)).toUpperCase() + ') ' + stepEnd(bad) + ', so this job did not finish cleanly and was not put in the OUTBOX. ' + (noDesk(bad) ? 'Add the desk, then send it again.' : limitsLost(bad) ? 'Set your spending limits again in SETTINGS › USAGE, then send it again.' : 'Sending it again often works.'); })()
      : String(v.reason || 'the job did not finish cleanly');
    /* WHERE IT WENT ON TO (conveyor-ui-01): the job's own record (sample answer `sentTo`) says SENT ON / NOT SENT ON, in the words
       WORKFLOWS uses; a record the hand-off runner has not written yet (it links the two jobs on its own) says only what is proven
       — that this line sends on, and where to see what happened. The line's name: the record's, else the floor's (World.lineName).
       Only THIS job's OUTBOX counts (wave-2 repair): the route lists every SEND TO of the line, so a job that landed in an OUTBOX that
       sends nowhere says nothing, and one whose OUTBOX the floor cannot tell is said conditionally (WorkflowLine.onwardResult — the
       FINISH card reads the same). */
    const W = WL(), o = W && W.onwardResult && P ? W.onwardResult(mine, (H.plan && H.plan()) || {}, P, typeof World !== 'undefined' && World.lineName ? id => World.lineName(id) : null) : null;
    const to = o && o.names ? o.names.map(n => '<b>' + esc(n) + '</b>').join(' and ') : '';
    const onward = !o ? ''
      : o.kind === 'refused' ? '<div class="wf-warnline wf-sent">NOT sent on to ' + esc(o.name) + ' — ' + esc(o.why) + '.</div>'
      : o.kind === 'sent' ? '<p class="wf-help wf-sent">Sent on to <b>' + esc(o.name) + '</b> — that line works on this result next, at its own cost.'
          + (o.jobId ? ' <button type="button" class="wf-link" data-open-job="' + esc(o.jobId) + '">OPEN ITS JOB</button>' : '') + '</p>'
      : o.kind === 'sends' ? '<p class="wf-help wf-sent">This line sends its finished work on to ' + to + ' (SEND TO). To see its job, or why it was not sent, open that line in WORK and press ••• for its run history.</p>'
      : '<p class="wf-help wf-sent">An OUTBOX on this line sends on to ' + to + ' (SEND TO). If this job was handed on, open that line in WORK and press ••• for its run history: it shows the job, or why it was not sent.</p>';
    /* (org P14) a delivered job folded into the finished-work ledger says WHERE it waits for its rating — DELIVERABLES › TO REVIEW,
       a door there — never "in the OUTBOX" (the floor OUTBOX holds no verdict control). Once it is rated it no longer waits, so the
       ledger is read again (ReturnStore.pendingRows); a page with no ledger loaded keeps what the fold said. */
    const waits = !!mine.folded && (typeof ReturnStore === 'undefined' || !ReturnStore.pendingRows || ReturnStore.pendingRows().some(r => r && runs.some(x => x && x.runId === r.runId)));
    /* (org D9 polish) where the job is (TO REVIEW, not counted in SHIPPED) is ONE unbreakable unit: when the row is too long it moves to
       the next line whole, never stranding '· not counted in SHIPPED' alone under the stats. Only the ✓ DELIVERED header reads it, so
       a job that FINISHED WITH A PROBLEM never asks for its SHIPPED note (org wire AUTO-GATE-1). */
    const ns = v.ok ? notShippedNote(mine) : '';
    const where = !v.ok ? '' : (waits ? '<button type="button" class="wf-link" data-to-review data-tip="Opens FILES &amp; REVIEWS at TO REVIEW, where finished work waits for your rating.">waiting in FILES &amp; REVIEWS › TO REVIEW</button>' + ns : ns.replace(/^ · /, ''));
    return '<div class="wf-job' + (v.ok ? '' : ' problem') + '">'
      /* DELIVERED AND SHIPPED SAY ONE THING (rc walk #30: "✓ DELIVERED" sat under TODAY "SHIPPED 0"): a job the server says was not
         counted in SHIPPED says so here, with the rule as its tip (notShippedNote: the reason only when the server proved it). The
         server's own answer (true / false / unknown) — never guessed from the reply text. */
      + (v.ok ? '<div class="wf-job-h"><b>✓ DELIVERED</b> · ' + runs.length + ' step' + (runs.length === 1 ? '' : 's') + (v.usd != null ? ' · ' + costOf(runs, v.usd) : '') + (where ? ' · <span class="wf-job-where">' + where + '</span>' : '') + '</div>'
        : '<div class="wf-job-h"><b class="warn">⚠ FINISHED WITH A PROBLEM</b> · ' + runs.length + ' step' + (runs.length === 1 ? '' : 's') + (v.usd != null ? ' · ' + costOf(runs, v.usd) : '') + '</div><div class="wf-warnline">' + esc(badLine) + '</div>')
      + onward
      + ln.notes.map(t => '<div class="wf-warnline">⚠ ' + esc(t) + '</div>').join('')
      // (GitHub #122) a review loop that ran out of passes before a later step (a publisher) leaves no note in the result: the server's own
      // mark says it, in the same line the loop's note uses
      + (v.ok && mine.unapproved && !ln.notes.length ? '<div class="wf-warnline">⚠ ' + esc(String(mine.unapproved).charAt(0).toUpperCase() + String(mine.unapproved).slice(1).replace(/[.\s]+$/, '') + '.') + '</div>' : '')
      + (v.ok || shown.trim() ? '<div class="wf-from"><span>' + (v.ok ? 'THE RESULT' : 'WHAT CAME OUT') + '</span></div><div class="wf-io out wf-job-out">' + esc(shown.trim() || '(the line delivered an empty reply)') + '</div>' : '')
      + (!v.ok ? '' : '<div class="wf-row">' + (S.exampleStamp === mine.stamp && exampleKept(mine) ? '<span class="wf-tag">★ STYLE KEPT</span>'
        : '<button type="button" class="bb sm" id="wf-keep-ex" data-tip="The step that wrote this result will match its format, length and tone every time: the result is added to that step’s instructions as its example, and the whole crew matches its style in similar work. UNDO takes it back.">★ KEEP THIS STYLE</button>') + '</div>')
      // the same job run again after a fix: what it gave LAST time stays one click away, to see the change
      + (prev ? '<details class="wf-more wf-lasttime"><summary>Last time, before your fix</summary><div class="wf-io">' + esc(loopNotes(P && P.stripVerdictLine ? P.stripVerdictLine(prev.output) : prev.output).rest.trim() || '(empty)') + '</div></details>' : '')
      + (runs.length ? '<div class="wf-from"><span>HOW EACH STEP DID IT</span><span class="src">open a step to read its reply</span></div><div class="wf-steps">' + steps + '</div>' : '')
      + notRightHTML(mine, f) + '</div>';
  }
  /* ✎ NEEDS CHANGES (was NOT RIGHT?; org P17 gave both editors one word set) (2026-09-30 — "if they run the belt and its not as intended … how the user can fix the conveyor system to their
     liking"): under a delivered job, the Commander says in plain words what is wrong; the station's own model reads each step's
     instructions and what it actually produced (POST /api/routing/fix-suggest — one billed call, its cost shown) and suggests the
     exact changes: which step's DOES or HANDS OFF to rewrite, and why. Each is a card to USE (the ordinary brief edit: saved, one
     UNDO) or ignore; nothing changes on its own. ↻ RUN AGAIN is the proof: the new result comes back in this same card.
     S.fix = { stamp (the job it is for), state 'asking'|'done'|'error', complaint, diagnosis, fixes:[{dockId, does?, hands?, why,
     was, applied?}], usd, model, error }. */
  function notRightHTML(mine, f) {
    const fx = S.fix && S.fix.stamp === mine.stamp ? S.fix : null, asking = !!(fx && fx.state === 'asking');
    let h = '<div class="wf-notright"><div class="wf-from"><span>✎ NEEDS CHANGES</span><span class="src">say what’s wrong: the station suggests exact changes</span></div>'
      + '<textarea id="wf-nr-in" class="wf-io" rows="2" maxlength="1200" aria-label="What is wrong with the result" placeholder="e.g. too long, no sources, the wrong tone, it missed the main point">' + esc(fx ? fx.complaint : (S.fixDraft || '')) + '</textarea>'
      + '<div class="wf-row"><button type="button" class="bb sm refit-primary" id="wf-nr-go"' + (asking ? ' disabled' : '') + '>' + (asking ? 'THINKING…' : 'SUGGEST CHANGES') + '</button></div>';
    if (fx && fx.state === 'error') h += '<div class="wf-warnline">✕ ' + esc(fx.error) + '</div>';
    if (fx && fx.state === 'done') {
      h += (fx.diagnosis ? '<p class="wf-help">' + esc(fx.diagnosis) + '</p>' : '') + fx.fixes.map((x, i) => fixCardHTML(x, i, f)).join('')
        + '<div class="wf-row"><button type="button" class="bb sm' + (fx.fixes.some(fixInUse) ? ' refit-primary' : '') + '" id="wf-nr-again">↻ RUN AGAIN</button></div>'
        + '<p class="wf-help dim">Suggested by ' + esc(fx.model || 'the station’s model') + (fx.usd ? ' · $' + (+fx.usd).toFixed(4) : '') + '. Nothing changes until you use a fix, and UNDO takes it back.</p>';
    }
    return h + '</div>';
  }
  // a fix is IN USE while the step's instructions say exactly what it suggested (read live: an UNDO puts USE THIS back)
  const fixInUse = x => { const p = prop(x.dockId) || {}; return (x.does == null || (p.brief || '') === x.does) && (x.hands == null || (p.hands || '') === x.hands); };
  function fixCardHTML(x, i, f) {
    const p = prop(x.dockId) || {}, n = f ? f.order.indexOf(x.dockId) + 1 : 0, inUse = fixInUse(x);
    const label = (n > 0 ? 'STEP ' + n + ' · ' : '') + (p.label || p.role || 'WORKSTATION') + (p.agentId ? ' · ' + String(nameOf(p.agentId)).toUpperCase() : '');
    return '<div class="wf-fix' + (inUse ? ' applied' : '') + '"><div class="wf-fix-h"><b>' + esc(label) + '</b>' + (inUse ? '<span class="wf-tag">IN USE</span>' : '') + '</div>'
      + (x.why ? '<p class="wf-help">' + esc(x.why) + '</p>' : '')
      + (x.does != null ? '<div class="wf-from"><span>DOES · NEW</span></div><div class="wf-io edited">' + esc(x.does) + '</div>'
        + '<details class="wf-more"><summary>What it said before</summary><div class="wf-io">' + esc(x.was || '(no instructions)') + '</div></details>' : '')
      + (x.hands != null ? '<div class="wf-from"><span>HANDS OFF · NEW</span></div><div class="wf-io edited">' + esc(x.hands) + '</div>' : '')
      + (inUse ? '' : '<div class="wf-row"><button type="button" class="bb sm refit-primary" data-fix-use="' + i + '">✓ USE THIS</button></div>') + '</div>';
  }
  function askFixes(mine, complaint) {
    if (!complaint) { H.sfx('bad'); H.flashTip('say what’s wrong with the result first', false); const n = $('#wf-nr-in'); if (n) n.focus(); return; }
    // one entry per BAY, with its LAST reply (a line that loops runs a BAY more than once)
    const byDock = new Map();
    for (const r of (mine.runs || []).slice().reverse()) { if (!r.dockId) continue; const got = stepOut[r.runId]; byDock.set(r.dockId, got && got.output ? got.output.slice(0, 2600) : ''); }   // (as much as the question holds of each: LineFix.MAX, 12 steps; and a little more, so that it says "cut")
    const steps = [...byDock.entries()].slice(0, 12).map(([dockId, output]) => { const p = prop(dockId) || {}; return { dockId, role: p.role || '', name: p.label || '', agent: p.agentId ? nameOf(p.agentId) : '', does: p.brief || '', hands: p.hands || '', output }; });
    S.fix = { stamp: mine.stamp, state: 'asking', complaint, fixes: [] };
    const nrIn = $('#wf-nr-in'); if (nrIn) nrIn.blur();   // the cursor leaves the box: the card can show THINKING… and the fixes
    paint(false);
    api('/api/routing/fix-suggest', 'POST', { complaint, job: mine.text || '', result: (mine.output || '').slice(0, 6100), steps, jobId: mine.jobId || '' }).then(({ status, j }) => {
      if (!S.fix || S.fix.stamp !== mine.stamp) return;
      if (status === 200 && j && j.ok) {
        S.fix = Object.assign(S.fix, { state: 'done', diagnosis: j.diagnosis || '', usd: j.usd || 0, model: j.model || '',
          fixes: (j.fixes || []).map(x => Object.assign({}, x, { was: (prop(x.dockId) || {}).brief || '' })) });
        H.sfx('chime');
      } else { S.fix = Object.assign(S.fix, { state: 'error', error: (j && j.error) || ('the station refused (HTTP ' + status + ')') }); H.sfx('bad'); }
      paint(false);
    }, () => { if (S.fix && S.fix.stamp === mine.stamp) { S.fix = Object.assign(S.fix, { state: 'error', error: 'the station could not be reached' }); paint(false); } });
  }
  function useFix(i) {
    const x = S.fix && S.fix.fixes[i]; if (!x || fixInUse(x)) return;
    const st = H.station(); let ok = true;
    if (x.does != null) { const r = st.setPropBrief(x.dockId, x.does); ok = !!(r && r.ok); }
    if (ok && x.hands != null && st.setPropHands) { const r = st.setPropHands(x.dockId, x.hands); ok = !!(r && r.ok); }
    if (!ok) { H.sfx('bad'); H.flashTip('this step could not be changed — it may have been removed', false); return; }
    H.sfx('chime'); H.flashTip('step instructions changed · UNDO takes it back', true);
    paint(false);
  }
  /* ★ KEEP THIS STYLE (was KEEP AS THE EXAMPLE) (2026-09-30 — "if the output is … not consistent"): a result the Commander likes becomes the model the
     step whose reply shipped (writerOf) matches every time. It is written INTO that step's
     DOES as one marked block — visible and editable on the BAY card, one UNDO, replacing any earlier example — so it rides the
     step's standing brief like every other instruction (router.stageBrief): no hidden state. */
  const EX_HEAD = 'MATCH THIS EXAMPLE of a good result — its format, length and tone, not its facts:';
  function exampleBrief(does, example) {
    const base = String(does || '').replace(/\n*MATCH THIS EXAMPLE of a good result[\s\S]*$/, '').trim();
    const room = 2000 - base.length - EX_HEAD.length - 12;
    if (room < 300) return null;
    return (base ? base + '\n\n' : '') + EX_HEAD + '\n"""\n' + String(example).trim().slice(0, Math.min(1200, room)) + '\n"""';
  }
  // is this job's result still the example? — read from the delivered step's CURRENT instructions (an UNDO takes the tag away)
  const writerOf = mine => mine.writer || (mine.runs || [])[0];   // whose reply the result is: the station says when it was not the last step's
  function exampleKept(mine) { const last = writerOf(mine), p = last && last.dockId ? prop(last.dockId) : null; return !!(p && String(p.brief || '').indexOf(EX_HEAD) >= 0); }
  function keepExample(mine) {
    const last = writerOf(mine), dockId = last && last.dockId, p = dockId ? prop(dockId) : null;
    if (!p || p.t !== 'bay') { H.sfx('bad'); H.flashTip('the step that made this result is not on the floor any more', false); return; }
    const P = typeof Pipeline !== 'undefined' ? Pipeline : null, text = loopNotes(String((P && P.stripVerdictLine ? P.stripVerdictLine(mine.output || '') : mine.output) || '')).rest.trim();
    if (!text) { H.sfx('bad'); H.flashTip('this result is empty — there is nothing to keep', false); return; }
    const next = exampleBrief(p.brief, text);
    if (!next) { H.sfx('bad'); H.flashTip('this step’s instructions are too long to hold an example — shorten them first', false); return; }
    const r = H.station().setPropBrief(dockId, next);
    if (!r || !r.ok) { H.sfx('bad'); H.flashTip('the example could not be saved', false); return; }
    // only the step's own fact is said now: whether the CREW learned the style is the keep-style answer's to say (keepTaste)
    S.exampleStamp = mine.stamp; H.sfx('chime'); H.flashTip((p.label || p.role || 'the step that wrote it') + ' will match this example · UNDO takes it back', true);
    keepTaste(mine, last.runId);
    paint(false);
  }
  /* DESIGN ANCHOR (2026-10-11): the example in the step's DOES is text only that step reads. The same approval becomes the
     Commander's station-wide taste with the delivered run's REAL reference (files, palette, fonts, image prompt — read by the
     sidecar from the run, POST /api/taste/keep-style), so every crew member's similar work matches it. The panel's UNDO
     takes the example out of the step; wireJob() sees that on the next paint and takes the crew's copy back too (after the
     keep itself has landed, so the two can never cross). A failure is said, never hidden. */
  function keepTaste(mine, runId) {
    if (!runId) return;
    /* the crew learned it only when the station STORED it (feedbackMemory.stored) — said then, never before the answer
       (conveyor-ui-14). Resolves true only for a stored style: that is the one the panel's UNDO has to take back. */
    const sent = api('/api/taste/keep-style', 'POST', { runId }).then(({ status, j }) => {
      if (status !== 200 || !(j && j.ok)) { H.flashTip('kept for this step, but the crew could not learn the style: ' + ((j && j.error) || 'http ' + status), false); return false; }
      const fm = j.feedbackMemory || {};
      /* stored = the kept flag is newly on the record (FeedbackMemory.apply): learned, whether the record is new or an earlier verdict on
         that run gained it (created:false — a 👎 then a keep is a NEW approval). 'nothing to learn' = that run's style is ALREADY kept
         (★ KEEP THIS STYLE in WORKFLOWS): true and calm — and false here, so this panel's UNDO never takes back the earlier keep. */
      if (fm.stored === true) { H.flashTip('the crew learned this style · UNDO takes it back', true); return true; }
      if (fm.reason === 'nothing to learn') { H.flashTip('kept for this step — the crew already keeps this style', true); return false; }
      if (fm.reason === 'personalization-paused') H.flashTip('kept for this step — learning is paused, so the rest of the crew will not learn this style', false);
      else H.flashTip('kept for this step, but the crew did not learn the style: ' + (fm.reason || 'the station did not say why'), false);
      return false;
    }, () => { H.flashTip('kept for this step — the crew could not learn the style (is the station running?)', false); return false; });
    S.tasteKept = { stamp: mine.stamp, runId, sent };
  }
  function unkeepTasteIfUndone(mine) {
    const k = S.tasteKept;
    if (!k || k.stamp !== mine.stamp || exampleKept(mine)) return;
    S.tasteKept = null;
    k.sent.then(stored => stored && api('/api/taste/keep-style', 'POST', { runId: k.runId, undo: true }).then(({ status, j }) => {
      if (status !== 200 || !(j && j.ok)) H.flashTip('the example is out of the step, but the crew still remembers its style: ' + ((j && j.error) || 'http ' + status), false);
    }, () => H.flashTip('the example is out of the step, but the crew’s copy of its style could not be taken back', false)));
  }
  // after a job's card is painted: read each step's reply, and wire NEEDS CHANGES
  function wireJob() {
    readJobSteps();
    const sr = H.sampleState ? H.sampleState() : null, c = comp();
    const mine = sr && c && sr.key === c.key && sr.view && !sr.view.stopped && (sr.view.ok || (sr.runs || []).length) ? sr : null;
    if (!mine) return;
    unkeepTasteIfUndone(mine);
    const inp = $('#wf-nr-in'), go = $('#wf-nr-go');
    if (inp) inp.addEventListener('input', () => { if (S.fix && S.fix.stamp === mine.stamp) S.fix.complaint = inp.value; else S.fixDraft = inp.value; });
    if (go) go.onclick = () => askFixes(mine, ((inp && inp.value) || '').trim());
    $$('[data-fix-use]').forEach(b => { b.onclick = () => useFix(+b.dataset.fixUse); });
    const kx = $('#wf-keep-ex'); if (kx) kx.onclick = () => keepExample(mine);
    // OPEN ITS JOB: the next line's job record, in WORKFLOWS (Build Mode steps aside, as for every window the panel opens)
    $$('[data-to-review]').forEach(b => { b.onclick = () => { H.sfx('click'); saveOpenFields(); H.openTerm('outbox'); }; });   // (org P14) the 'outbox' key = DELIVERABLES › TO REVIEW
    $$('[data-open-job]').forEach(b => { b.onclick = () => { H.sfx('click'); saveOpenFields(); H.openTerm('workflows'); if (typeof WorkflowsWindow !== 'undefined' && WorkflowsWindow.showJob) WorkflowsWindow.showJob(b.dataset.openJob); }; });
    // the job's words drawn as a reply (the card painted them as plain text)
    const P = typeof Pipeline !== 'undefined' ? Pipeline : null, clean = t => loopNotes(P && P.stripVerdictLine ? P.stripVerdictLine(t || '') : (t || '')).rest.trim();
    proseInto(el && el.querySelector('.wf-job-out'), clean(mine.output) || '(the line delivered an empty reply)');
    const lt = el && el.querySelector('.wf-lasttime .wf-io'); if (lt && S.prevJob) proseInto(lt, clean(S.prevJob.output) || '(empty)');
    if (el) el.querySelectorAll('.wf-step-out').forEach(d => { const got = stepOut[d.dataset.run]; if (got && got.output) proseInto(d.querySelector('.wf-io'), got.output); });
    const again = $('#wf-nr-again');
    if (again) again.onclick = () => { const cc = comp(); if (!cc) return; H.sfx('click'); S.fixDraft = ''; liveSeen = false; S.prevJob = { text: mine.text, output: mine.output, stamp: mine.stamp }; H.runSample(cc, { text: mine.text || (S.testJob[S.lineKey] || '').trim() || undefined, onUpdate: jobUpdate }); startLive(); };
  }
  function stepTestUnavailable() {
    if (S.seam !== true) return 'this station cannot pause a line between steps — SEND A REAL JOB runs it end to end';
    return typeof Pipeline !== 'undefined' && Pipeline.stepTestRefusal ? Pipeline.stepTestRefusal(H.plan(), S.lineKey) : null;
  }
  function testModeNow() {
    const m = S.testMode || (S.seam === true ? 'step' : 'real');
    return m === 'step' && stepTestUnavailable() ? 'real' : m;
  }
  function testPickerHTML(s) {
    const mode = testModeNow(), c = comp(), stepIssue = stepTestUnavailable();
    const chips = TEST_MODES.map(([m, label, sub]) => {
      const off = m === 'step' && !!stepIssue;
      return '<button type="button" class="wf-chip wf-modepick' + (off ? ' off' : '') + '" data-tmode="' + m + '" aria-pressed="' + (mode === m) + '"'
        + (off ? ' aria-disabled="true" data-tip="' + esc(stepIssue) + '"' : '')
        + '><b>' + label + '</b><small>' + esc(sub) + '</small></button>';
    }).join('');
    const input='<button type="button" class="bb sm" id="wf-test-inbox">Edit Inbox</button>'+
      ((S.testJob[S.lineKey]||'').trim()?'<div class="wf-io out">'+esc(S.testJob[S.lineKey])+'</div>':'<p class="wf-help">Add the job in the Inbox first.</p>');
    let body;
    if (mode === 'watch') {
      body = '<p class="wf-help">A crate rides the belts and every machine says what it <b>would</b> do: who works it, where it splits, where it waits, where it ships. No agent runs and nothing is spent.</p>'
        + '<div class="wf-row"><button type="button" class="bb sm refit-primary" id="wf-watch">▶ WATCH IT</button></div>';
    } else if (mode === 'step') {
      body = '<p class="wf-help">Your test job runs through the real line and <b>pauses after each step</b>, showing the exact text handed to the next one. Edit it, re-run a step with a better brief, or add a step right there. A paused test holds no model connection and spends nothing. Nothing is put in the OUTBOX.</p>'
        + input
        + '<div class="wf-chips" role="group" aria-label="When to pause"><button type="button" class="wf-chip" data-pause="every" aria-pressed="' + (S.pauseMode !== 'none') + '">PAUSE AT EVERY HANDOFF</button><button type="button" class="wf-chip" data-pause="none" aria-pressed="' + (S.pauseMode === 'none') + '">RUN TO THE END</button></div>'
        + '<div class="wf-row"><button type="button" class="bb sm refit-primary" id="wf-st-go"' + (S.busy ? ' disabled' : '') + '>▶ START STEP-THROUGH</button></div>';
    } else {
      const sr = H.sampleState ? H.sampleState() : null, mine = sr && c && sr.key === c.key ? sr : null;   // the server's own verdict on the job, here
      body = '<p class="wf-help">Your test job runs through the line for real, end to end: real agents, real cost, and the result lands in this line’s <b>OUTBOX</b> and is also filed in <b>FILES &amp; REVIEWS</b>, like any job.' + onwardNote() + '</p>'
        + input
        + '<div class="wf-row"><button type="button" class="bb sm refit-primary" id="wf-real"' + (mine && mine.pending ? ' disabled' : '') + '>'
        + (mine && mine.pending ? (mine.phase === 'post' ? 'POSTING LINE…' : 'THE JOB IS RIDING THE LINE…') : '▶ SEND A REAL JOB') + '</button>'   // (org D4 polish) the cost is the sentence above it ('real agents, real cost'), never a suffix on one key
        // ■ STOP (2026-09-29): a real job can be stopped while it rides — THIS job only (the station's E-STOP stops everything)
        + (mine && mine.pending && mine.phase === 'run' && H.stopSample ? '<button type="button" class="bb sm" id="wf-real-stop"' + (mine.stopping ? ' disabled' : '') + ' data-tip="stop this job: the running step is cut off and nothing more runs — what already ran is counted">' + (mine.stopping ? 'STOPPING…' : '■ STOP') + '</button>' : '')
        + '</div>'
        // the verdict lands UNDER the keys that asked for it (above them, it pushed RUN down the panel as it arrived)
        + (mine && mine.view ? jobResultHTML(mine, flow()) : '');
    }
    return '<section class="wf-sec"><h3><span class="n">TEST</span>' + (s ? 'Test it again' : 'How do you want to test it?') + '</h3>'
      + '<div class="wf-modepicks wf-modepicks-3" role="group" aria-label="How to test">' + chips + '</div>'
      + (stepIssue && S.seam === true ? '<p class="wf-help">' + esc(stepIssue) + '</p>' : '') + body + '</section>';
  }
  function showTest(mode) {   // the top bar's TEST opens this view on the panel's line (build.js openTest)
    if (!el) return false;
    if (mode) S.testMode = mode;
    S.view = 'test'; paint(true); toCard(true);
    return true;
  }
  function paintTest(body, f) {
    const W = WL(), s = S.session && S.session.lineId === S.lineKey ? S.session : null;
    const live = s && W.isLive(s);
    const budget = s && s.limits ? '<div class="wf-budget"><span>$' + (+s.totalUsd || 0).toFixed(3) + '</span><span class="meter"><i style="width:' + Math.min(100, ((+s.totalUsd || 0) / (+s.limits.maxUsdPerMessage || 2)) * 100) + '%"></i></span><span class="dim">of $' + (+s.limits.maxUsdPerMessage || 2).toFixed(2) + ' line cap' + (+s.droppedUsd > 0 ? ' · includes $' + (+s.droppedUsd).toFixed(3) + ' from rewound steps' : '') + '</span></div>' : '';
    const log = s && s.hops && s.hops.length ? '<div class="wf-runlog" aria-label="Run log"><span class="lbl">RUN LOG</span>' + s.hops.map((h, i) => (i ? '<span class="arr">▸</span>' : '')
      + '<button type="button" class="wf-hop' + (S.hop === i ? ' sel' : '') + (h.edited ? ' edited' : '') + (h.verdict === 'revise' ? ' revise' : '') + '" data-hop="' + i + '">' + thumb(h.agentId, 16, 20, 'wf-ithumb') + esc(W.hopLabel(h, nameOf)) + '</button>').join('') + '</div>' : '';
    const err = S.sessionErr ? '<div class="wf-warnline">✕ ' + esc(S.sessionErr) + '</div>' : '';
    let main = '';
    if (S.hop != null && s && s.hops[S.hop]) main = hopDetailHTML(s, S.hop);
    else if (!s || !live) {
      const done = s && s.state === 'done', stopped = s && (s.state === 'stopped' || s.state === 'failed');
      const lastH = s && s.hops && s.hops[s.hops.length - 1];
      const shipped = done && !s.ended && typeof s.final === 'string';
      const meta = s ? '<div class="wf-meta"><span>total cost <b>' + RunOutcome.costWords(s.hops, s.totalUsd, 4) + '</b></span>' + (+s.droppedUsd > 0 ? '<span>incl. <b>$' + (+s.droppedUsd).toFixed(4) + '</b> from rewound steps</span>' : '')
        + '<span>' + s.hops.length + ' step run' + (s.hops.length === 1 ? '' : 's') + '</span><span>' + s.hops.filter(h => h.edited).length + ' edited by you</span></div>' : '';
      main = (shipped ? '<div class="wf-sec"><h3>✓ Test finished at the OUTBOX</h3><p class="wf-help">This is what the line would deliver. A test is not put in the OUTBOX; real runs are.</p><div class="wf-io out">' + esc(s.final) + '</div>' + meta + '</div>'
        : done ? '<div class="wf-sec"><h3>The line ended before the OUTBOX</h3><p class="wf-help">' + esc(s.ended || 'there was no next step') + '</p>'
          + (lastH ? '<div class="wf-from"><span>LAST OUTPUT · ' + esc(nameOf(lastH.agentId)) + '</span></div><div class="wf-io">' + esc(lastH.output || '') + '</div>' : '') + meta + '</div>' : '')
        + (stopped ? '<div class="wf-sec"><h3>' + (s.state === 'failed' ? 'Test failed' : 'Test stopped') + '</h3><p class="wf-help">' + esc(s.error || 'Stopped by you · nothing shipped.') + '</p>' + meta + '</div>' : '')
        + testPickerHTML(s);
    } else if (s.state === 'running') {
      const who = s.running ? nameOf(s.running.agentId) : 'the line';
      main = '<section class="wf-sec"><h3><span class="wf-spin"></span>' + (s.running ? thumb(s.running.agentId, 16, 20, 'wf-ithumb') : '') + esc(who) + ' is working…</h3><p class="wf-help">A real run. It pauses when this step hands off.</p>'
        + '<div class="wf-row"><button type="button" class="bb sm" id="wf-st-stop">■ STOP</button></div></section>';
    } else if (s.state === 'paused') main = pausedHTML(s, f);
    /* (2026-09-30) the view used to open on a second title — TEST · the line's name, which the panel's header already
       carries — and that pushed the RUN key under the fold. The mode picker's own heading wears the TEST tag now; the
       only thing kept above it is a session's spend against the line cap, when there is a session. */
    body.innerHTML = (budget ? '<section class="wf-sec wf-sthead">' + budget + '</section>' : '') + err + log + main;
    // wiring
    $$('[data-tmode]').forEach(b => b.onclick = () => {
      if (b.classList.contains('off')) { refuse(b.getAttribute('data-tip') || 'not available here', b); return; }
      // The same Inbox follows the job through all test modes.
      S.testMode = b.dataset.tmode; H.sfx('click'); paint(true);
    });
    const watch = $('#wf-watch'); if (watch) watch.onclick = () => { H.sfx('click'); if (H.preview) H.preview(); };
    wireJob();
    const inbox=$('#wf-test-inbox');
    if(inbox)inbox.onclick=()=>{if(f?.trigger?.propId){select(f.trigger.propId);$('#wf-send-in')?.focus();}};
    const real = $('#wf-real'); if (real) real.onclick = () => {
      const c = comp(); if (!c) return;
      const t=(S.testJob[S.lineKey]||'').trim();
      if(!t){refuse('Add the job in the Inbox first.',real);return;}
      if(t.length>2000){refuse('Shorten the Inbox job to 2,000 characters or fewer. Nothing was sent.',real);return;}
      H.runSample(c, { text: t || undefined, onUpdate: jobUpdate }); startLive();
    };
    const realStop = $('#wf-real-stop'); if (realStop) realStop.onclick = () => {
      H.sfx('click');
      H.stopSample().then(r => {
        if (!r || !r.ok) { H.sfx('bad'); H.flashTip('✕ ' + ((r && r.error) || 'could not stop the job'), false); }
        else H.flashTip('stopping — the running step is cut off and nothing more runs', true);
        paint(false);
      });
      paint(false);
    };
    $$('[data-hop]').forEach(b => b.onclick = () => { S.hop = S.hop === +b.dataset.hop ? null : +b.dataset.hop; paint(true); });
    $$('[data-pause]').forEach(b => b.onclick = () => { S.pauseMode = b.dataset.pause; $$('[data-pause]').forEach(x => x.setAttribute('aria-pressed', String(x === b))); });
    const go = $('#wf-st-go'); if (go) go.onclick = () => { const t = (S.testJob[S.lineKey]||'').trim(); if (!t) { refuse('Add the job in the Inbox first.', go); return; } H.sfx('click'); startSession(t, S.pauseMode === 'none' ? 'none' : 'every'); };
    const stp = $('#wf-st-stop'); if (stp) stp.onclick = () => sessionCall('stop');
    wirePaused(s, f);
    const back = $('#wf-hop-back'); if (back) back.onclick = () => { S.hop = null; paint(true); };
    const rew = $('#wf-hop-rewind'); if (rew) rew.onclick = () => { const i = S.hop; S.hop = null; H.sfx('click'); afterFlush(() => sessionCall('rewind', { hop: i })); };
  }
  /* a step whose tool the consent gate REFUSED (X3): a test run has nobody to approve tools, so the step could not do that part —
     and its reply may be asking for permission instead of doing the work. Read from the hop's recorded refusals, never guessed. */
  function deniedLine(h) {
    const d = h && Array.isArray(h.denied) ? h.denied : [];
    if (!d.length) return '';
    return '<div class="wf-warnline">⚠ ' + esc(nameOf(h.agentId)) + ' was not allowed to use ' + esc(d.join(', ')) + ' — a test run has no one to approve tools, so that part was not done and the reply below may be asking for permission instead of giving the work. Ask for the result in the reply (its brief), or give the agent FULL ACCESS in its dossier.</div>';
  }
  function hopDetailHTML(s, i) {
    const h = s.hops[i];
    const canRewind = s.state === 'paused' || s.state === 'done' || s.state === 'stopped' || s.state === 'failed';
    return '<section class="wf-sec"><h3>' + esc(nameOf(h.agentId)) + (h.pass > 1 ? ' · pass ' + h.pass : '') + (h.rerun ? ' · re-run' : '') + '</h3>'
      + '<div class="wf-from"><span>WHAT IT GOT</span></div><div class="wf-io">' + esc(h.input || '') + '</div>'
      + (h.turn && h.turn !== h.input ? '<details class="wf-more"><summary>The exact turn it was sent (brief + handoff)</summary><div class="wf-io">' + esc(h.turn) + '</div></details>' : '')
      + (h.error ? '<div class="wf-warnline">✕ ' + esc(h.error) + '</div>' : '') + deniedLine(h)
      + '<div class="wf-from"><span>WHAT IT REPLIED</span><span class="src">' + RunOutcome.costWords(h, h.usd, 4) + ' · ' + (Array.isArray(h.tools) ? h.tools.length : (+h.tools || 0)) + ' tools</span></div><div class="wf-io out">' + esc(h.output || '') + '</div>'
      + (h.edited ? '<div class="wf-from"><span>WHAT YOU SENT ON</span><span class="wf-tag">EDITED BY YOU</span></div><div class="wf-io edited">' + esc(h.sent || '') + '</div>' : '')
      + '<div class="wf-row"><button type="button" class="bb sm" id="wf-hop-back">◂ BACK</button>' + (canRewind ? '<button type="button" class="bb sm refit-primary" id="wf-hop-rewind">↺ RE-RUN FROM ' + esc(nameOf(h.agentId)) + '</button>' : '') + '</div>'
      + '<p class="wf-help dim">Re-running from here keeps the earlier steps and their cost; everything after is run again.</p></section>';
  }
  function pausedHTML(s, f) {
    const W = WL(), h = s.hops[s.paused.afterHop], nx = W.pausedNext(s, nameOf) || { kind: 'end', label: 'the end' };
    const pid = hopDock(f, h), p = prop(pid) || {};
    if (S.handoffFor !== s.id + ':' + s.paused.afterHop + ':' + s.updatedAt) { S.handoffFor = s.id + ':' + s.paused.afterHop + ':' + s.updatedAt; S.handoff = s.paused.text; }
    const edited = S.handoff !== s.paused.text;
    const toOut = nx.kind === 'outbox';
    const nextPid = nextDockOf(f, nx);
    const v = (h.verdict ? '<div class="wf-verdict' + (h.verdict === 'revise' ? ' revise' : '') + '">VERDICT: ' + esc(h.verdict.toUpperCase()) + (nx.back ? ' — goes back for another pass' : '') + '</div>' : '')
      + (s.paused.next && s.paused.next.blocked ? '<div class="wf-warnline">⚠ Continuing will stop here: ' + esc(s.paused.next.blocked) + '</div>' : '');
    return '<section class="wf-sec"><h3>' + (deniedLine(h) ? '⚠ ' : '✓ ') + esc(nameOf(h.agentId)) + ' finished' + (h.pass > 1 ? ' (pass ' + h.pass + ')' : '') + '</h3>' + deniedLine(h)
      + '<div class="wf-meta"><span>cost <b>' + RunOutcome.costWords(h, h.usd, 4) + '</b></span><span>' + (n => n + (n === 1 ? ' tool call' : ' tool calls'))(Array.isArray(h.tools) ? h.tools.length : (+h.tools || 0)) + '</span>' + (h.ms ? '<span>' + Math.round(h.ms / 1000) + 's</span>' : '') + '</div>' + v
      + '<div class="wf-from"><span>' + (toOut ? 'FINAL RESULT · WHAT THE LINE WOULD DELIVER' : nx.kind === 'end' ? 'THE LINE ENDS HERE · ' + esc(nx.label) : 'EXACT TEXT ' + esc(nx.label) + ' WILL GET') + '</span><span class="wf-tag" id="wf-edtag"' + (edited ? '' : ' hidden') + '>EDITED BY YOU</span></div>'
      + '<textarea id="wf-handoff" class="wf-io' + (edited ? ' edited' : '') + '" rows="5" aria-label="Handoff text">' + esc(S.handoff) + '</textarea>'
      + '<div class="wf-row"><button type="button" class="bb sm" id="wf-restore"' + (edited ? '' : ' hidden') + '>UNDO MY EDIT</button></div>'
      + '<div class="wf-row"><button type="button" class="bb sm refit-primary' + (edited ? ' cyan' : '') + '" id="wf-cont"' + (S.busy ? ' disabled' : '') + '>' + (edited ? (toOut ? '▶ FINISH WITH MY EDIT' : '▶ CONTINUE WITH MY EDIT') : (toOut ? '▶ FINISH TEST' : '▶ CONTINUE')) + '</button>'
      + '<button type="button" class="bb sm" id="wf-rerun"' + (S.busy ? ' disabled' : '') + '>↻ RE-RUN STEP</button><button type="button" class="bb sm" id="wf-toend"' + (S.busy ? ' disabled' : '') + '>▶▶ RUN TO END</button><button type="button" class="bb sm" id="wf-st-stop2"' + (S.busy ? ' disabled' : '') + '>■ STOP</button></div>'
      + (pid ? '<details class="wf-more" id="wf-rebrief"><summary>Rewrite ' + esc(p.label || p.role || nameOf(h.agentId)) + '’s brief &amp; re-run</summary>'
        + '<textarea id="wf-rebrief-in" data-keep="rebrief:' + esc(pid) + '" class="wf-io" rows="4">' + esc(p.brief || '') + '</textarea>'
        + '<div class="wf-row"><button type="button" class="bb sm refit-primary" id="wf-rebrief-go">↻ SAVE BRIEF &amp; RE-RUN ' + esc(nameOf(h.agentId)) + '</button></div></details>' : '')
      + (pid && (nextPid || toOut) ? '<details class="wf-more" id="wf-addbay"><summary>Add a step before ' + esc(nextPid ? dockLabel(f, nextPid) : 'the OUTBOX') + '</summary>'
        + '<p class="wf-help">It is placed on the floor between ' + esc(dockLabel(f, pid)) + ' and ' + esc(nextPid ? dockLabel(f, nextPid) : nx.label) + ', and the paused work rides into it when you continue.</p>'
        + '<div class="wf-chips">' + ['REVIEWER', 'RESEARCHER', 'WRITER', 'GENERALIST'].map(r => '<button type="button" class="wf-chip" data-addbay="' + r + '">' + r + '</button>').join('') + '</div></details>' : '')
      + '</section>';
  }
  function wirePaused(s, f) {
    if (!s || s.state !== 'paused') return;
    const ta = $('#wf-handoff'); if (!ta) return;
    const tag = $('#wf-edtag'), rs = $('#wf-restore'), cont = $('#wf-cont');
    const nx = WL().pausedNext(s, nameOf) || {}, toOut = nx.kind === 'outbox';
    const sync = () => {
      S.handoff = ta.value;
      const ed = ta.value !== s.paused.text;
      tag.hidden = !ed; rs.hidden = !ed; ta.classList.toggle('edited', ed); cont.classList.toggle('cyan', ed);
      cont.textContent = ed ? (toOut ? '▶ FINISH WITH MY EDIT' : '▶ CONTINUE WITH MY EDIT') : (toOut ? '▶ FINISH TEST' : '▶ CONTINUE');
    };
    ta.addEventListener('input', sync);
    rs.onclick = () => { ta.value = s.paused.text; sync(); };
    cont.onclick = () => { H.sfx('click'); const ed = ta.value !== s.paused.text, text = ta.value; afterFlush(() => sessionCall('continue', ed ? { text } : {})); };
    $('#wf-rerun').onclick = () => { H.sfx('click'); afterFlush(() => sessionCall('rerun')); };
    $('#wf-toend').onclick = () => { H.sfx('click'); const ed = ta.value !== s.paused.text, text = ta.value;
      afterFlush(() => sessionCall('pause', { pause: 'none' }).then(() => { if (S.session && S.session.state === 'paused') sessionCall('continue', ed ? { text } : {}); })); };
    $('#wf-st-stop2').onclick = () => { H.sfx('click'); sessionCall('stop'); };
    const rb = $('#wf-rebrief-go');
    if (rb) rb.onclick = () => {
      const h = s.hops[s.paused.afterHop], pid = hopDock(f, h), v = $('#wf-rebrief-in').value;
      const res = H.station().setPropBrief(pid, v);
      if (!res || !res.ok) { H.sfx('bad'); return; }
      rb.disabled = true; S.busy = true;
      // the rerun reads the dock's CURRENT brief from the CURRENT plan: flush the plan post first
      H.planGate(comp()).then(gate => {
        S.busy = false;
        if (gate && gate.refuse) { S.sessionErr = gate.refuse; H.sfx('bad'); paint(true); return; }
        H.flashTip('brief saved · re-running ' + nameOf(h.agentId), true);
        sessionCall('rerun');
      });
    };
    $$('[data-addbay]').forEach(b => b.onclick = () => {
      const h = s.hops[s.paused.afterHop], from = hopDock(f, h);
      const to = nx.kind === 'agent' ? nextDockOf(f, nx) : f.outbox.propId;
      const res = insertStep(from, to, b.dataset.addbay);
      if (res && res.ok) {
        S.view = 'edit';   // the new BAY needs its agent: set it up, then ▶ STEP TEST · PAUSED returns here
        H.planGate(comp()).then(gate => { if (gate && gate.refuse) S.sessionErr = gate.refuse + ' — crew the new step, then continue'; paint(true); });
        H.flashTip('Step added — pick an agent, then choose CONTINUE in the STEP TEST.', true);
      }
    });
  }

  return { open, close, isOpen, inboxFor, currentLine: comp, refresh, select, selectFromFloor, revealStarts, showTest, _state: S, _flow: () => flow(), _startsScrollBy: startsScrollBy, saveLineSchedule, floorUnsaved };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = WorkflowPanel;
