/* STARNET — windows/workflows.js : WORK › AUTOMATE › WORKFLOWS (2026-09-30 — Andrew: "the easiest conveyor system we can possibly put together.
   It should be clear as day to the user how to use it").

   ONE PATH, in its own docked window — never inside Build Mode:
     pick a workflow → send it a job → see the step working on it → read the result → NEEDS CHANGES / KEEP THIS STYLE → send it again.
   The opening view lists every workflow on the floor: its name, who works it, an honest status and ONE key — ▶ SEND A JOB when it is
   ready, FINISH SETUP when it is not. NEW WORKFLOW puts a ready-made line on the floor for you — a starter you pick, or one the station
   sets up from what you describe — with an agent on every step (one agent may do every step: no recruiting needed). The diagram's
   editing, step instructions, triggers, budgets and floor work stay one key away: EDIT WORKFLOW opens the full editor (REFIT's
   Workflow panel) on this line.

   TRUTH (the station's first law): every status is WorkflowLine.readiness over the compiled plan with the Workflow panel's own facts
   (the pill an agent reads with station.layout); "now at step N" is the floor's bay lamp (LineWatch: WORKING only once the sidecar
   confirmed the run there); a job, its steps, what came out and what it cost are the job's server record (GET /api/line-jobs — the
   route's own verdict, kept across reloads and restarts); "in the OUTBOX" only while the OUTBOX ledger holds the delivered run. */
'use strict';
const WorkflowsWindow = (() => {
  const UI = () => (typeof StationUI !== 'undefined' ? StationUI : null);
  const H = () => (UI() && UI().h) || null;
  const P = () => (typeof Pipeline !== 'undefined' ? Pipeline : null);
  const W = () => (typeof WorkflowLine !== 'undefined' ? WorkflowLine : null);
  const B = () => (typeof Build !== 'undefined' ? Build : null);
  const esc = s => (typeof U !== 'undefined' ? U : require('../../js/util.js')).esc(s);
  const sfx = k => { try { const h = H(); if (h && h.sfx) h.sfx(k); } catch (_) {} };
  const notify = (t, kind) => { try { const h = H(); if (h && h.notify) h.notify(t, kind || ''); } catch (_) {} };
  const api = p => ((typeof window !== 'undefined' && window.__STARNET_API__) ? window.__STARNET_API__ : '') + p;
  const getJSON = p => fetch(api(p), { cache: 'no-store' }).then(r => r.json().catch(() => null).then(j => ({ status: r.status, j })));
  const postJSON = (p, b, signal) => fetch(api(p), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b || {}), signal })
    .then(r => r.json().catch(() => null).then(j => ({ status: r.status, j })));
  const stationOf = () => { try { return (typeof App !== 'undefined' && App.station) ? App.station() : null; } catch (_) { return null; } };
  const roster = () => { const h = H(); const a = h ? h.present : []; return (Array.isArray(a) ? a : []).filter(x => x && x.id); };
  const agentOf = aid => roster().find(a => a.id === aid) || null;
  const nameOf = aid => { const a = agentOf(aid); return String((a && a.name) || aid || 'agent'); };
  const NAME = aid => nameOf(aid).toUpperCase();
  const thumb = (aid, w, h, cls, head) => (typeof AgentPortraits !== 'undefined' && AgentPortraits.thumbHTML) ? AgentPortraits.thumbHTML(agentOf(aid), w, h, cls, head) : '';
  const ago = ts => { const s = Math.max(0, Math.round((Date.now() - (+ts || 0)) / 1000)); return s < 60 ? 'just now' : s < 3600 ? Math.round(s / 60) + 'm ago' : s < 86400 ? Math.round(s / 3600) + 'h ago' : Math.round(s / 86400) + 'd ago'; };
  // what it cost: never "$0.0000" for a run that did cost something
  const usd = v => { const n = +v || 0; return n > 0 && n < 0.0001 ? 'under $0.0001' : '$' + n.toFixed(n >= 0.1 ? 2 : 4); };
  const secs = ms => { const s = Math.max(0, Math.round((+ms || 0) / 1000)); return s < 60 ? s + 's' : Math.floor(s / 60) + 'm ' + String(s % 60).padStart(2, '0') + 's'; };

  /* ---------- state ---------- */
  // Keep every request alive when the Commander changes rooms, closes
  // Work, or opens another job. S.out is only the current line's view.
  const outgoing = new Map();
  const pending = key => outgoing.get(key) || null;
  const S = {
    view: 'list',       // 'list' | 'new' | 'line' | 'repeat'
    repeat: null,       // editable reference and its uncommitted station plan
    line: null,         // the line the 'line' view shows (its key: the line's oldest machine's prop id)
    step: null,         // the step (BAY prop id) opened under the line's diagram
    jobs: null,         // every recent job record summary, newest first (GET /api/line-jobs) — null until read
    jobsErr: false,
    job: null,          // the whole record on screen in the line view (GET /api/line-jobs/<id>), or null: the job box
    get out() { return pending(this.line); },
    msg: null,          // { text, bad } — one line under the job box (a refusal: nothing was sent)
    fix: null,          // NEEDS CHANGES for S.job: { jobId, open, state, complaint, diagnosis, fixes, usd, model, error }
    when: null, port: null, proof: Object.create(null),
    stepOut: {},        // runId → 'loading' | { output } | { err } — each step's own reply (its run's transcript)
    prev: {},           // jobId → the record it re-ran (LAST TIME, BEFORE YOUR FIX)
    draft: {},          // what is being typed, by field: 'job:<line>', 'fix:<job>', 'describe', 'name'
    pick: null,         // NEW: { bp, name, agents: [aid per step], briefs: {ROLE: {does, hands}}, job, drafted }
    drafting: null,     // NEW: { state: 'asking'|'error', error } while the station sets a line up from a description
    made: null,         // NEW: { error, needs } when placing a line failed
    watching: null,     // the running job (not sent from here) the window is following, to show its result when it settles
    tokens: {},         // a HELD job's decision tokens, by 'job:revision:action' — a second click on a button is the same decision, never a second one
    deciding: null,     // { jobId, action } while a decision is out to the station
    heldMsg: null,      // { jobId, text, bad } — the station's answer to the last decision on a held job
  };
  let body = null, liveTimer = 0, pollTimer = 0, unsub = null, paintQueued = false;

  /* ---------- the floor, read the way the Workflow panel reads it ---------- */
  /* Every workflow on the floor, compiled the way the router routes: one entry per line that has an INBOX and at least one step.
     Its status is WorkflowLine.readiness with the Workflow panel's own facts (build.js wfHost: hasCompute PER BAY, every blocking
     error on the floor, the floor's nag copy, crew membership, a step's instructions) — the same facts station.layout gives the lead
     (stationcommands.js describeLayout), so the window, the panel and the lead never disagree about whether a line can run. */
  function floor() {
    const st = stationOf(), Pp = P(), Wl = W();
    if (!st || !Pp || !Wl || typeof st.projectGeometry !== 'function') return null;
    let geo, plan, comps;
    try { geo = st.projectGeometry(); plan = Pp.compileRoutingPlan(geo) || {}; comps = Pp.lineComponents(geo) || []; } catch (e) { return null; }
    const crew = roster();
    const hasCompute = (aid, pid) => { try { return !!aid && (st.bayObjects(aid, pid) || []).indexOf('computer') >= 0; } catch (_) { return false; } };
    const isCrew = aid => !crew.length || crew.some(a => a.id === aid);
    const labelOf = code => (B() && B().nagWhy) ? B().nagWhy(code) : code;
    const briefOf = pid => { const p = st.propById(pid); return p && (p.brief || p.hands); };
    const lines = [];
    comps.filter(c => (c.intakes || []).length && (c.bays || []).length).forEach((c, i) => {
      let flow, ready;
      try { flow = Wl.lineFlow(plan, c, Pp, geo.props); ready = Wl.readiness(flow, c, { stepWord: 'STEP ', hasCompute, errors: plan.errors || [], labelOf, isCrew, briefOf }); } catch (e) { return; }
      const intake = st.propById(c.intakes[0]) || {};
      const steps = flow.order.map((pid, k) => { const p = st.propById(pid) || {}; return { id: pid, n: k + 1, label: p.label || '', role: p.role || '', agentId: p.agentId || '', brief: p.brief || '', hands: p.hands || '', workstation: p.deskId && st.deskMate && st.deskMate(p), desk: hasCompute(p.agentId, pid) }; });
      // its name: the first NAMED INBOX's own words (the compiled record's name), else the floor's LINE <letter> (worldmodel.lineName)
      const named = (c.intakes || []).map(id => st.propById(id)).find(p => p && typeof p.label === 'string' && p.label.trim());
      // A line lives at its INBOX, even when a specialist has moved to a different room.
      const homes = new Set(c.intakes.map(id => {
        const p = st.propById(id);
        return p && st.roomAt && st.roomAt(p.x, p.y);
      }));
      const roomId = homes.size === 1 ? homes.values().next().value : null;
      const scopeIds = new Set([...homes].map(id => typeof RoomScope !== 'undefined' && RoomScope.displayId ? RoomScope.displayId(id,st) : id));
      lines.push({ key: c.key, roomId, displayRoom: scopeIds.size===1 ? [...scopeIds][0] : null, name: named ? named.label.trim() : ((st.lineName && st.lineName(c.key)) || (st.lineLetter ? 'LINE ' + st.lineLetter(intake.id) : 'LINE ' + c.key)), intakeId: c.intakes[0], intakes: c.intakes.slice(), flow, ready, steps,
        single: c.intakes.length === 1 && c.bays.length === 1 && c.outboxes.length === 1 && !(flow.gates || []).length,
        loops: (flow.gates || []).some(g => g.kind === 'loop'), outbox: flow.outbox && flow.outbox.propId, outboxes: (c.outboxes || []).slice(), sends: Object.values(plan.sendTo || {}).filter(s => s.fromLine === c.key) });
    });
    for (const l of lines) { l.sendNames = [...new Set(l.sends.map(s => { const to = lines.find(x => x.key === s.toLine); return Pp.lineWord(to && to.name, (st.lineName && st.lineName(s.toLine)) || 'ANOTHER LINE'); }))]; l.sendsAll = l.outboxes.length > 0 && l.outboxes.length <= l.sends.length; }
    // the lines whose SEND TO feeds this one (org wire AUTO-P15-1): the same sender rule as BUILD's FED BY (Pipeline.lineSenders — a
    // sender counts only if it can run), named the way sendNames are — STARTS says 'when LINE A sends its finished work'
    for (const l of lines) l.senderNames = [...new Set((Pp.lineSenders ? Pp.lineSenders(plan, l.key) : []).map(id => { const from = lines.find(x => x.key === id); return Pp.lineWord(from && from.name, (st.lineName && st.lineName(id)) || 'ANOTHER LINE'); }))];
    if (typeof WorkRoutes!=='undefined' && Pp.workflowRows && st.setWorkflows) lines.push(...WorkRoutes.lines(st,Pp));
    return { st, lines };
  }
  const lineOf = (f, key) => (f && f.lines.find(l => l.key === key)) || null;
  // a line's route in words: the hover tip of its row (the description lives in the tip, never as a sentence under the name)
  // GENERALIST is the one-bay template’s default role. A custom label always wins.
  const agentFirst = s => !s.label && s.role === 'GENERALIST' && !!s.agentId;
  const routeTip = l => 'INBOX → ' + l.steps.map(s => (s.workstation ? 'WORKSTATION' : agentFirst(s) ? 'STEP ' + s.n : s.label || s.role || 'STEP ' + s.n) + (s.agentId ? ' · ' + NAME(s.agentId) : ' · no agent yet')).join(' → ') + (l.loops ? ' (with a review loop)' : '') + ' → OUTBOX' + ((l.sendNames || []).length ? ' → ' + l.sendNames.join(' / ') : '');

  /* ---------- the jobs: the server's records ---------- */
  let issued = 0, received = 0;
  function loadJobs() {
    const ticket = ++issued;
    return getJSON('/api/line-jobs?limit=100').then(({ status, j }) => {
      if (ticket < received) return;
      received = ticket;
      S.jobsErr = !(status === 200 && j && Array.isArray(j.jobs));
      if (!S.jobsErr) { S.jobs = j.jobs; strip?.reconcile?.(j.jobs); }
      // a job this window was following (not one it sent) has settled: its line's view becomes that job's result
      const was = S.watching, now = runningJob();
      if (onHome() && was && (!now || now.id !== was)) home.refresh();
      S.watching = now ? now.id : null;
      if (was && (!now || now.id !== was) && !S.out && S.view === 'line' && !S.job) {
        const done = (S.jobs || []).find(x => x.id === was);
        if (done && done.line === S.line && done.status !== 'running') showJob(was, () => S.view === 'line' && done.line === S.line && !S.job && !S.out);
      }
      watchRunning(); schedule();
    }, () => { if (ticket >= received) { S.jobsErr = true; schedule(); } });
  }
  const jobsOf = key => (S.jobs || []).filter(j => j.entry!=='steptest' && j.line === key);
  const isHeld = j => !!j && j.status === 'held';   // waiting for a person (line-hold lane): the one record nobody else finds
  /* the holds of a workflow that is no longer on the floor (line-hold lane): the station keeps them until somebody decides, and the floor
     can no longer vouch for the walk, so a person can only STOP them — they are listed under the workflows, never lost with the line */
  const heldStrays = f => { const known = new Set(((f && f.lines) || []).map(l => l.key)); return (S.jobs || []).filter(j => isHeld(j) && !known.has(j.line)); };
  // the start facts (org P15): World's feed poll — the STARTS line repaints once the server has answered
  /* a poll that ENDED with nothing answered (the station down or restarting, a page with no feed API) never leaves STARTS on 'checking…'
     (org wire AUTO-P15-2): S.startsPolled marks that a read was tried, so startsText says what could not be read */
  function pollStarts() {
    const done = () => { S.startsPolled = true; if (S.view === 'line' || S.view === 'strip' || onHome()) schedule(); };
    if (typeof QuerySpine !== 'undefined') QuerySpine.invalidate('cron', { refresh: true })?.catch?.(() => {});   // a change made here can end what a schedule waits for: NEEDS YOU and SCHEDULES follow
    if (typeof World === 'undefined' || !World.pollFeed) { S.startsPolled = true; return; }
    try { Promise.resolve(World.pollFeed()).then(done, done); } catch (e) { done(); }
  }
  /* What starts each workflow can change beside this window: E-STOP from a chat, RESUME in the top bar, a schedule paused in SCHEDULES. The page's
     shared schedule read hears of it; when it says something else than the facts these lines were drawn from, they are read again. */
  let stopStarts = null;
  const startsSaid = c => JSON.stringify([!!c.enabled, !!c.halted, (c.jobs || []).map(j => [j.id, j.enabled, j.state, j.nextFireAt, j.scheduleDisplay])]);
  function followStarts() {
    if (stopStarts || typeof QuerySpine === 'undefined' || !QuerySpine.subscribe) return;
    stopStarts = QuerySpine.subscribe('cron', snap => {
      if (!alive()) return stopTimers();
      const now = snap && !snap.error && snap.data, had = typeof World !== 'undefined' && World.startFacts?.()?.cron;
      if (now && had && startsSaid(now) !== startsSaid(had)) Promise.resolve(World.pollFeed()).then(schedule, () => {});
    }, { immediate: false, refresh: false });
    ownTimers();
  }
  // Only manual jobs have a sample Stop address. A schedule, trigger or
  // automatic hand-off must never be stopped by the manual job control.
  const runningJob = (key = S.line) => (S.jobs || []).find(j => (key === null || j.line === key) && j.status === 'running' && !j.from && (!j.entry || j.entry === 'sample')) || null;
  const jobOutcome = j => typeof RunOutcome !== 'undefined' && RunOutcome.lineOutcomeOf ? RunOutcome.lineOutcomeOf(j) : (j.outcome || j.status);
  const runningHandoff = key => (S.jobs || []).find(j => j.status === 'running' && j.from && (key == null || j.line === key)) || null;
  /* the words a SEND TO end is said in: the floor's own name for that line (worldmodel.lineName — the plates and this window's
     list say LINE N for an unnamed line), else the name the job recorded. A job end is { line, jobId, name } (linejobs normEnd):
     it never carried a lineId, so every unnamed line read 'another line' here while its plate said LINE N (repair). */
  const lineWord = e => { const st = stationOf(), w = e && e.line != null && st && st.lineName ? st.lineName(e.line) : null; return w || P().lineWord(e && e.name, 'another line'); };
  let paintFloor = null;   // paint() lends its floor here for the length of one render
  function loadJob(id,signal) {
    const path = '/api/line-jobs/' + encodeURIComponent(id);
    if (signal) return Harness.api.get(api(path), { signal }).then(j => j?.ok ? whenAgain(j.job) : null);
    return getJSON(path).then(({ status, j }) => (status === 200 && j && j.ok && j.job) ? whenAgain(j.job) : null, () => null);
  }
  // A job the station stopped under, which its one-time schedule runs again by itself (sidecar/schedule-rerun.js): the reason names the time.
  function whenAgain(job) {
    const at = new Date(job.rerun?.at || 0), now = new Date();
    if (!(at > now)) return job;
    const said = ' at about ' + at.toLocaleString([], { ...(at.toDateString() === now.toDateString() ? {} : { month: 'short', day: 'numeric' }), hour: 'numeric', minute: '2-digit' });
    return { ...job, error: job.error + said, ...(job.stop ? { stop: { ...job.stop, why: job.stop.why + said } } : {}) };
  }
  function showJob(id, accept, known) {
    return (known ? Promise.resolve(known) : loadJob(id)).then(job => {
      if (accept && !accept(job)) return false;
      if (!job) { notify('that job’s record could not be read', 'warn'); return false; }
      // a page that opens starts at its top, with its name and the way back; a result that comes back to it, or a decision it waits for, is brought into view
      const here = S.view === 'line' && S.line === job.line || isHeld(job);
      S.view = 'line'; S.line = job.line; S.job = job; S.fix = null; S.msg = null; S.scrollTo = here ? '.wfw-port-result, .wfw-result' : '.wfw';
      if (job.retryOf && !S.prev[job.id]) loadJob(job.retryOf).then(p => { if (p) { S.prev[job.id] = p; schedule(); } });
      (job.runs || []).forEach(r => readStep(r, job.streamId));
      readEvidence(job);
      schedule();
      return true;
    });
  }
  /* a job out on a line that this window did not send (the panel's SEND A JOB, or sent before a reload): its record says
     running — the window follows it on the floor's lamps and re-reads the record until the route settles it */
  function watchRunning() {
    const r = runningJob(null), h = runningHandoff();   // (a handed-on job is followed too: its row and its line's view settle when it does)
    if ((r || h) && !pollTimer) { pollTimer = setInterval(() => { if (!alive()) return stopTimers(); loadJobs(); }, 2500); ownTimers(); }
    if (!r && !h && pollTimer && !outgoing.size) { clearInterval(pollTimer); pollTimer = 0; }
    if (r || outgoing.size) startLive();
  }

  /* ---------- sending a job ---------- */
  /* THE LINE IS POSTED BEFORE IT RUNS (build.js finPlanGate's rule): the job is sent only once the sidecar holds THIS floor — a
     line with a blocking problem, or a station that did not answer, is refused with the floor's own words and nothing runs. */
  function planGate() {
    if (typeof World === 'undefined' || !World.syncPlan) return Promise.resolve(null);
    let p; try { p = World.syncPlan(); } catch (_) { p = null; }
    return Promise.resolve(p).then(s => {
      if (!s) return null;
      const errs = s.errors || [];
      if (errs.length) return { refuse: 'the floor has something to fix first: ' + errs.map(e => (B() && B().nagWhy) ? B().nagWhy(e.code) : e.code).filter((v, i, a) => a.indexOf(v) === i).join(' · ') };
      if (s.refusedHash && s.refusedHash === s.lastHash) return { refuse: 'the station refused this line — open EDIT WORKFLOW to see what to fix' };
      if (s.stale || s.inflight || s.retryPending) return { refuse: 'the station did not answer, so the job was not sent' };
      return null;
    }, () => ({ refuse: 'the job was not sent: the line could not be saved to the station' }));
  }
  function canResend(job) {
    return !!job && !job.from && job.entry !== 'sendto' && job.entry !== 'steptest'
      && !/^(owed|running)$/.test(job.rerun?.state)   // its own schedule runs it again: sent too, the work would be done twice
      && job.inputStatus !== 'preview' && job.inputStatus !== 'review';
  }
  // A one-time run that has finished and an archived workflow keep their records. The station will not run them again as they are.
  const repeats = l => !l?.route || l.route.row.mode === 'saved';
  // A refused retry can be corrected in an empty inbox. Never replace a
  // different client's unfinished draft, even with an identical saved brief.
  function sendAgain(l) {
    if (pending(l?.key) || runningJob(l?.key) || (l && S.job && l.key !== S.job.line)) return;
    // Work holds the Inbox of a workflow made there. Its words stay as they are.
    if (l?.route) return repeats(l) && canResend(S.job) ? send(l, S.job.text, S.job.id) : undefined;
    const key = l && 'job:' + l.key, restore = S.draft[key] == null;
    if (!l || !canResend(S.job)) return;
    S.draft[key] ??= S.job.text;
    send(l, S.job.text, S.job.id, restore);
  }
  function send(line, text, retryOf, restored, receipt) {
    if (pending(line.key) || runningJob(line.key)) return;
    if (text?.length > 2000) return notify('Shorten the job to 2,000 characters or fewer. Nothing was sent.', 'warn');
    if (line.route && !line.ready.ready) { S.msg={bad:true,text:'Assign a computer to each agent first.'}; paint(); return; }
    if (demoStation() && !canDemo(text)) {
      S.msg = { bad: true, text: 'This offline station can run the Etsy, welcome email and waitlist examples. Other tasks need a connected model.' };
      S.job = null; paint(); return;
    }
    sfx('click');
    const draft = S.view === 'strip' || (retryOf && !restored) ? null : S.draft['job:' + line.key];
    S.review = null;
    const requestId = Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, '0')).join('');
    const request = { requestId, line: line.key, text, draft, retryOf: retryOf || null, phase: 'post', at: Date.now(), receipt };
    outgoing.set(line.key, request);
    const settleHere = (j, status) => settle(line, request, j, status);
    S.job = null; S.msg = null; S.fix = null; S.step = null; S.scrollTo = '.wfw-run';
    const expectedSteps = line.route?.row?.tasks?.map(({ id, aid, text }) => ({ id, aid, text }));
    const teamProof = (receipt || line.route || teamBox(line) || strip?.attached(line.key)) && CrewJob.signature(line);
    if ((line.single || teamProof || line.route) && typeof RoomScope !== 'undefined' && RoomScope.showLine) RoomScope.showLine(line, true);
    if (receipt) receipt.start();
    paint(); startLive();
    planGate().then(gate => {
      if (gate && gate.refuse) return settleHere({ ok: false, error: gate.refuse }, 409);
      if (teamProof && CrewJob.signature(lineOf(floor(), line.key)) !== teamProof)
        return settleHere({ ok: false, error: 'The team changed. Check each step before running.' }, 409);
      if (line.single && boxTarget(line) && !sameTarget(boxTarget(line), boxTarget(lineOf(floor(), line.key))))
        return settleHere({ ok: false, error: 'The assignment changed. Check the Inbox before sending.' }, 409);
      request.phase = 'run';
      schedule();
      // A cleared destination is an explicit expectation. The server must never
      // reuse a stale link after a concurrent save, even from another window.
      const row = line.route?.row;
      const expectedApp = row && (row.appId ? { appId: row.appId, appCreatedAt: row.appCreatedAt } : null);
      postJSON('/api/routing/sample', Object.assign({ line: line.key, text, name: line.name, requestId }, row ? { expectedApp, expectedSteps } : {}, retryOf ? { retryOf } : {}))
        .then(({ status, j }) => settleHere(j, status), () => settleHere(null, 0));
    });
    return requestId;
  }
  function settle(line, request, j, status) {
    if (pending(line.key) !== request) return;
    outgoing.delete(line.key);
    const receipt = request.receipt, visible = S.line === line.key;
    // THE OUTBOX IS TOLD (the panel's rule): a job that delivered clean is folded into the OUTBOX's ledger
    if (j && j.ok && j.delivered && (typeof RunOutcome !== 'undefined' ? RunOutcome.ofRow(j.delivered).ok : j.delivered.reason === 'done')) {
      // A confirmed delivery consumes only its own unchanged submission. A retry reads the job record, never the next draft.
      const key = 'job:' + line.key, sent = request;
      if (sent && sent.line === line.key && sent.draft && sent.draft.trim() === sent.text && S.draft[key] === sent.draft) delete S.draft[key];
      try { if (!demoStation() && typeof ReturnStore !== 'undefined' && ReturnStore.foldRow) ReturnStore.foldRow(j.delivered, j.totalUsd); } catch (_) {}
    }
    if (j?.jobId || !line.route || (status && status<500) || j?.unstarted===true) strip?.finish(line.key, j?.jobId);   // unstarted: the station says that nothing was sent
    else strip?.lost?.(line.key,request.jobId,request.requestId,!!j?.error);
    if (j && j.jobId) {
      if (receipt) receipt.finish(j.jobId);
      if (j.shipped === false && j.shippedWhy === 'no-proven-work') S.proof[j.jobId] = 'text';
      sfx(j.ok ? 'chime' : 'bad');
      loadJobs();
      if (onHome()) home.refresh();
      // the result opens where the job was sent from; a Commander who moved on finds it in that line's run history (and the list row)
      if (S.view === 'line' && visible && !S.job) showJob(j.jobId, () => S.view === 'line' && S.line === line.key && !S.job && !S.out); else schedule();
      return;
    }
    // nothing was sent down the line (a refusal): say why, the job text stays in the box
    sfx('bad');
    const refusal = { bad: true, text: (j && j.error) ? String(j.error) : status ? 'the station refused the job (HTTP ' + status + ')' : 'the station could not be reached — is it running?' };
    if (visible) S.msg = refusal;
    if (receipt) receipt.finish(null, refusal.text);
    else if (!visible) notify((line.name || 'Workflow') + ' · ' + refusal.text, 'warn');
    // a workflow made in Work has no job box here to correct: the job comes back with the reason, so it can be sent again
    if (visible && line.route && request.retryOf && S.view === 'line' && !S.job)
      showJob(request.retryOf, () => S.view === 'line' && S.line === line.key && !S.job && !S.out).then(ok => { if (ok) { S.msg = refusal; schedule(); } });
    loadJobs(); schedule();
  }
  function stop(key = S.line, jobId) {
    const sent = pending(key), current = runningJob(key);
    if (!key || (!sent && !current)) return;
    if (jobId && (sent ? sent.jobId : current.id) !== jobId) return;
    if (sent && (sent.phase !== 'run' || sent.stopping)) return;
    const address = sent ? { requestId:sent.requestId, line:key } : { jobId:current.id, line:key };
    sfx('click');
    if (sent) sent.stopping = true;
    schedule();
    function refused(message) {
      if (sent && pending(key) === sent) sent.stopping = false;
      notify(message, 'warn');
      loadJobs(); schedule();
    }
    postJSON('/api/routing/sample/stop', address).then(({ j }) => {
      if (!(j && j.ok)) return refused((j && j.error) || 'The stop was not accepted.');
      loadJobs(); schedule();
    }, () => refused('The station could not be reached. Check this run in Work.'));
  }
  // A run that a schedule, a trigger or another workflow started: the station stops it by its job. The schedule itself stays on.
  function stopStarted(id) {
    const missed = text => { notify(text, 'warn'); loadJobs(); schedule(); };
    sfx('click');
    postJSON('/api/line-jobs/' + encodeURIComponent(id) + '/stop', {}).then(({ j }) => {
      if (!(j && j.ok)) return missed('The station did not stop this job. Press Stop again. E-STOP stops everything.');
      loadJobs(); schedule();
    }, () => missed('The station could not be reached. Check this run in Work.'));
  }

  /* ---------- where the job is now: the floor's own bay lamps ---------- */
  function liveNow(line) {
    const order = (line && line.flow && line.flow.order) || [];
    const lamp = id => (typeof World !== 'undefined' && World.bayLive) ? World.bayLive(id) : null;
    const sending = pending(line.key);
    if (sending && sending.phase === 'post') return { id: null, text: 'Checking the floor before sending…' };
    const waiting = { id: null, text: sending ? 'Waiting for the station to report progress…' : 'Waiting for a step update…' };
    if (!order.length || typeof World === 'undefined' || !World.bayLive) return waiting;
    const at = st => { for (let i = 0; i < order.length; i++) { const s = lamp(order[i]); if (s && s.state === st) return { i, s, id: order[i] }; } return null; };
    const w = at('working');
    const q = w || at('waiting');
    if (!q) return waiting;
    const st = line.steps[q.i] || {}, task = agentFirst(st) ? '' : st.label || st.role || 'STEP';
    const who = q.s.agentId || st.agentId;
    const prefix = 'Step ' + (q.i + 1) + ' of ' + order.length + (task ? ' · ' + task : '') + ' · ';
    // its model is being asked again: the chat's own words for that (r6bad-9)
    const again = w && typeof Chat !== 'undefined' && Chat.retrySaid ? Chat.retrySaid(q.s.runId) : '';
    const label = w ? (who ? NAME(who) + ' is working' : 'Working') + (q.s.forMs != null ? ' · ' + secs(q.s.forMs) : '') + (again ? ' · ' + again : '')
      : who ? 'Waiting for ' + NAME(who) : 'Waiting';
    return { id: w ? w.id : null, text: line.single ? label : prefix + label };
  }
  function tickLive() {
    if (!alive() || !(S.out || runningJob() || strip?.watching())) { if (liveTimer) { clearInterval(liveTimer); liveTimer = 0; } return; }
    if (S.view === 'strip') return strip?.tick();
    const f = floor(), line = lineOf(f, S.line), n = body.querySelector('#wfw-live');
    if (!line || !n) return;
    const now = liveNow(line);
    n.textContent = now.text;
    body.querySelectorAll('[data-cj-dock]').forEach(t => t.classList.toggle('cj-live', t.dataset.cjDock === now.id));
    body.querySelectorAll('.wfw-map .wf-node[data-step]').forEach(t => t.classList.toggle('working', t.dataset.step === now.id));
  }
  function startLive() { if (!liveTimer) { liveTimer = setInterval(tickLive, 1000); ownTimers(); } }
  // the render contract: the window's scope stops both timers (and the floor subscription) the moment it closes
  function ownTimers() { const u = UI(); if (body && u && u.h && u.h.scopeOf) u.h.scopeOf(body).own('workflow-timers', stopTimers); }

  /* ---------- each step's own reply (its run's transcript: the OUTBOX's own read) ---------- */
  function readStep(r, streamId) {
    if (!r || !r.runId || S.stepOut[r.runId]) return;
    S.stepOut[r.runId] = 'loading';
    getJSON('/api/transcript?stream=' + encodeURIComponent(streamId || '') + '&agent=' + encodeURIComponent(r.agentId || 'agent') + '&runId=' + encodeURIComponent(r.runId) + '&limit=50')
      .then(({ status, j }) => {
        const turns = status === 200 && j && Array.isArray(j.turns) ? j.turns : null;
        if (!turns) { S.stepOut[r.runId] = { err: 'this step’s reply could not be read' }; return schedule(); }
        const said = turns.filter(m => m && m.role === 'assistant' && String(m.content || '').trim() && String(m.content).trim() !== '[SILENT]');
        S.stepOut[r.runId] = { output: said.length ? String(said[said.length - 1].content) : '' };
        schedule();
      }, () => { S.stepOut[r.runId] = { err: 'this step’s reply could not be read — is the station running?' }; schedule(); });
  }
  // what the line delivered, as the work alone: a reviewer's VERDICT line and a loop's machine note steer the line, they are not the work
  const LOOP_NOTE = /^\[LOOP — (exhausted|escalated): (\d+) pass(?:es)? round the gate[^\n]*\]\s*/gm;
  function workOf(text) {
    const notes = [], Pp = P();
    const rest = String((Pp && Pp.stripVerdictLine) ? Pp.stripVerdictLine(text || '') : (text || '')).replace(LOOP_NOTE, (m, kind, n) => {
      notes.push(kind === 'escalated' ? 'The review loop used all ' + n + ' tries without an approval, so the work went on to the escalation step.'
        : 'The review loop used all ' + n + ' tries without an approval, so the last version came out as it was.');
      return '';
    }).trim();
    return { notes, rest };
  }

  /* ---------- NEEDS CHANGES: say what's wrong → exact changes to the steps → send it again ---------- */
  function askFixes(job, line, complaint) {
    if (!complaint) { sfx('bad'); notify('say what’s wrong with the result first', 'warn'); return; }
    const st = stationOf();
    const byDock = new Map();
    for (const r of (job.runs || []).slice().reverse()) { if (!r.dockId) continue; const got = S.stepOut[r.runId]; byDock.set(r.dockId, got && got.output ? got.output.slice(0, 2600) : ''); }   // (as much as the question holds of each: LineFix.MAX, 12 steps; and a little more, so that it says "cut")
    const steps = [...byDock.entries()].slice(0, 12).map(([dockId, output]) => { const p = (st && st.propById(dockId)) || {}; return { dockId, role: p.role || '', name: p.label || '', agent: p.agentId ? nameOf(p.agentId) : '', does: p.brief || '', hands: p.hands || '', output }; });
    if (!steps.length) { sfx('bad'); notify('this job’s steps are not on the floor any more', 'warn'); return; }
    S.fix = { jobId: job.id, open: true, state: 'asking', complaint, fixes: [] };
    blurIn('#wfw-fix-in'); schedule();
    postJSON('/api/routing/fix-suggest', { complaint, job: job.text || '', result: (job.output || '').slice(0, 6100), steps, jobId: job.id || '' }).then(({ status, j }) => {
      if (!S.fix || S.fix.jobId !== job.id) return;
      if (status === 200 && j && j.ok) {
        Object.assign(S.fix, { state: 'done', diagnosis: j.diagnosis || '', usd: j.usd || 0, model: j.model || '',
          fixes: (j.fixes || []).map(x => Object.assign({}, x, { was: ((st && st.propById(x.dockId)) || {}).brief || '', wasHands: ((st && st.propById(x.dockId)) || {}).hands || '' })) });
        sfx('chime'); S.scrollTo = '[data-fixes]';
      } else { Object.assign(S.fix, { state: 'error', error: (j && j.error) || ('the station refused (HTTP ' + status + ')') }); sfx('bad'); }
      schedule();
    }, () => { if (S.fix && S.fix.jobId === job.id) { Object.assign(S.fix, { state: 'error', error: 'the station could not be reached' }); schedule(); } });
  }
  // a fix is IN USE while the step's instructions say exactly what it suggested (read live: putting it back shows USE THIS again)
  const fixInUse = x => { const st = stationOf(), p = (st && st.propById(x.dockId)) || {}; return (x.does == null || (p.brief || '') === x.does) && (x.hands == null || (p.hands || '') === x.hands); };
  function noteJob(job, n) { if (job && job.id) postJSON('/api/line-jobs/' + encodeURIComponent(job.id) + '/note', n).then(({ j }) => { if (j && j.ok && j.job && S.job && S.job.id === job.id) { S.job = j.job; schedule(); } }, () => {}); }
  function useFix(job, i, back) {
    const x = S.fix && S.fix.fixes[i], st = stationOf(); if (!x || !st) return;
    const p = st.propById(x.dockId);
    if (!p) { sfx('bad'); notify('this step is not on the floor any more', 'warn'); return; }
    let ok = true;
    if (x.does != null) { const r = st.setPropBrief(x.dockId, back ? x.was : x.does); ok = !!(r && r.ok); }
    if (ok && x.hands != null && st.setPropHands) { const r = st.setPropHands(x.dockId, back ? x.wasHands : x.hands); ok = !!(r && r.ok); }
    if (!ok) { sfx('bad'); notify('this step could not be changed', 'warn'); return; }
    sfx(back ? 'click' : 'chime');   // (the card says it: IN USE, or USE THIS again — no toast over the window's keys)
    // one note per field the fix changed, each with ITS OWN before and after (a hand-off put back saved the old instructions)
    for (const [field, now, was] of [['does', x.does, x.was], ['hands', x.hands, x.wasHands]]) {
      if (now == null) continue;
      noteJob(job, { kind: back ? 'putback' : 'fix', dockId: x.dockId, role: p.label || p.role || '', field, text: back ? (was || '') : now, was: back ? now : (was || ''), why: x.why || '' });
    }
    schedule();
  }
  /* ★ KEEP THIS STYLE: the result becomes the example the step whose reply came out (writerOf) matches every time — written
     INTO that step's instructions as one marked block, the Workflow panel's own ★ KEEP THIS STYLE block (EX_HEAD is the same
     words, so the panel and this window both see it), replacing any earlier example. PUT IT BACK restores what the step said before. */
  const EX_HEAD = 'MATCH THIS EXAMPLE of a good result — its format, length and tone, not its facts:';
  function exampleBrief(does, example) {
    const base = String(does || '').replace(/\n*MATCH THIS EXAMPLE of a good result[\s\S]*$/, '').trim();
    const room = 2000 - base.length - EX_HEAD.length - 12;
    if (room < 300) return null;
    return (base ? base + '\n\n' : '') + EX_HEAD + '\n"""\n' + String(example).trim().slice(0, Math.min(1200, room)) + '\n"""';
  }
  // the run whose reply the result is: the station names it when it was not the last step's (a reviewer who only approved). A style kept
  // before stays with the step that keeps it, so PUT IT BACK finds it there.
  const writerOf = job => {
    const runs = (job && job.runs) || [], n = ((job && job.notes) || []).filter(x => x.kind === 'example' || x.kind === 'putback').pop();
    return (n && n.kind === 'example' && runs.find(r => r.dockId === n.dockId)) || runs.find(r => job.writerRunId && r.runId === job.writerRunId) || runs[0] || null;
  };
  const lastDockOf = job => (writerOf(job) || {}).dockId || null;
  function styleKept(job) {
    const st = stationOf(), d = lastDockOf(job), p = d && st ? st.propById(d) : null;
    if (!p) return false;
    const want = exampleBrief(p.brief, workOf(job.output).rest);
    return !!want && String(p.brief || '') === want;
  }
  function keepStyle(job) {
    const st = stationOf(), d = lastDockOf(job), p = d && st ? st.propById(d) : null;
    if (!p || p.t !== 'bay') { sfx('bad'); notify('the step that made this result is not on the floor any more', 'warn'); return; }
    const text = workOf(job.output).rest;
    if (!text) { sfx('bad'); notify('this result is empty — there is nothing to keep', 'warn'); return; }
    const next = exampleBrief(p.brief, text);
    if (!next) { sfx('bad'); notify('that step’s instructions are too long to hold an example — shorten them in EDIT WORKFLOW first', 'warn'); return; }
    const was = p.brief || '';
    const r = st.setPropBrief(d, next);
    if (!r || !r.ok) { sfx('bad'); notify('the style could not be saved', 'warn'); return; }
    sfx('chime');   // (the key says it: ★ STYLE KEPT)
    noteJob(job, { kind: 'example', dockId: d, role: p.label || p.role || '', field: 'does', text: next, was });
    keptTaste(job, false);
    schedule();
  }
  /* DESIGN ANCHOR (2026-10-11): the step's example is text only that step reads. The same approval also becomes the
     Commander's station-wide taste with the delivered run's REAL reference (its files, palette, fonts, image prompt — the
     sidecar reads them from the run, POST /api/taste/keep-style), so every crew member's next similar work matches it.
     PUT IT BACK takes that approval back too. A failure says so: the key still truthfully reports the step's example. */
  // The keep route captures the reference before writing memory. Wait for the previous operation on this
  // run before sending its next one: a fast PUT IT BACK must not land before its delayed KEEP THIS STYLE.
  // Keep the queue outside the view so closing/changing jobs does not lose the pending withdrawal.
  const tasteWrites = new Map();
  function keptTaste(job, undo) {
    const run = writerOf(job);
    if (!run || !run.runId) return;
    const runId = run.runId;
    const sent = (tasteWrites.get(runId) || Promise.resolve()).then(() =>
      postJSON('/api/taste/keep-style', undo ? { runId, undo: true } : { runId })).then(({ status, j }) => {
      if (status !== 200 || !(j && j.ok)) { notify((undo ? 'the crew still remembers this style: ' : 'kept for this step, but the crew could not learn the style: ') + ((j && j.error) || 'http ' + status), 'warn'); return; }
      const fm = j.feedbackMemory;
      if (!undo && fm && fm.reason === 'personalization-paused') notify('kept for this step — learning is paused, so the rest of the crew will not learn this style', 'warn');
    }, () => notify(undo ? 'the crew’s copy of this style could not be taken back — is the station running?' : 'kept for this step — the crew could not learn the style (is the station running?)', 'warn'));
    tasteWrites.set(runId, sent);
    sent.then(() => { if (tasteWrites.get(runId) === sent) tasteWrites.delete(runId); });
  }
  function putStyleBack(job) {
    const st = stationOf(), d = lastDockOf(job), p = d && st ? st.propById(d) : null;
    const n = (job.notes || []).slice().reverse().find(x => x.kind === 'example' && x.dockId === d);
    if (!p) { sfx('bad'); notify('the step that made this result is not on the floor any more', 'warn'); return; }
    // kept in the Workflow panel (its ★ KEEP THIS STYLE notes no job): putting it back takes the example block out (the key did nothing)
    const was = n ? (n.was || '') : String(p.brief || '').replace(/\n*MATCH THIS EXAMPLE of a good result[\s\S]*$/, '').trim();
    const r = st.setPropBrief(d, was);
    if (!r || !r.ok) { sfx('bad'); return; }
    sfx('click');
    noteJob(job, { kind: 'putback', dockId: d, role: p.label || p.role || '', field: 'does', text: was, was: p.brief || '' });
    keptTaste(job, true);
    schedule();
  }

  /* ---------- setting a line up: who works each step, a desk to work at ---------- */
  function assign(stepId, aid) {
    const st = stationOf(); if (!st) return;
    const risk = typeof Workstation !== 'undefined' && st.propById(stepId)?.agentId !== aid && Workstation.reassignment?.([{id:stepId,aid}], 'work');
    if (risk) return notify(risk,'warn');
    const r = st.assignPropAgent(stepId, aid, {onboard:true});
    if (r && r.ok) { sfx('click'); syncSoon(); schedule(); return true; } else { sfx('bad'); notify('that step could not be given to ' + NAME(aid), 'warn'); }
  }
  function assignAll(line, aid) {
    const st = stationOf(); if (!st) return;
    let ok = true;
    const changes=line.steps.filter(s=>s.agentId!==aid).map(s=>({id:s.id,aid}));
    const risk=typeof Workstation !== 'undefined' && Workstation.reassignment?.(changes, 'all');
    if (risk) return notify(risk,'warn');
    for (const s of line.steps) if (s.agentId !== aid) { const r = st.assignPropAgent(s.id, aid, {onboard:true}); ok = ok && !!(r && r.ok); }
    sfx(ok ? 'click' : 'bad'); syncSoon(); schedule();
  }
  /* a step's agent needs a workstation in reach (the router's compute gate): the agent's own desk first (worldmodel.ensureWorkstation
     adopts a free one or builds one in the spawn room); else a desk in the step's own room — build.js requisitionPcFor's search */
  function giveDesk(step) {
    const st = stationOf(); if (!st || !step.agentId) return;
    let r = null;
    try { r = st.ensureWorkstation ? st.ensureWorkstation(step.agentId) : null; } catch (_) { r = null; }
    const has = () => { try { return (st.bayObjects(step.agentId, step.id) || []).indexOf('computer') >= 0; } catch (_) { return false; } };
    if (!has()) {
      const p = st.propById(step.id), rid = p && st.roomAt(p.x, p.y), rm = rid && st.roomById(rid);
      outer: for (const rc of ((rm && rm.rects) || [])) for (let y = rc.y1; y <= rc.y2; y++) for (let x = rc.x1; x <= rc.x2; x++) {
        if (!(st.canPlaceProp('desk', x, y, 2, 1) || {}).ok) continue;
        const res = st.addProp({ t: 'desk', x, y, w: 2, h: 1, agentId: step.agentId });
        if (res && res.ok) { r = res; break outer; }
      }
    }
    if (has()) { sfx('chime'); syncSoon(); }   // (the setup list says it: the item is gone)
    else { sfx('bad'); notify('there is no free floor for a desk there — open EDIT WORKFLOW to make room', 'warn'); }
    schedule();
  }
  // the station has the plan: a renamed workflow's schedule, and the chats of its runs, are called by the new name now
  const renamed = () => { if (typeof AutoSessions !== 'undefined' && AutoSessions.refresh) AutoSessions.refresh(); };
  function syncSoon() { try { if (typeof World !== 'undefined' && World.syncPlan) World.syncPlan()?.then?.(renamed, () => {}); } catch (_) {} }

  /* ---------- a new workflow ---------- */
  /* THE STARTERS: four lines that cover most work, each a real shelf line (worldmodel BLUEPRINTS), named the way the Build Library
     names it. Every other line is one key away (MORE LINES opens the Build Library's Conveyors tab). (org P18) The Commander's
     FOR YOUR GOAL line (Build.goalLine — the shelf's own pick from their dossier words) leads when it is not one of the four, and
     SET IT UP FOR ME chooses from the WHOLE shelf, not just the tiles shown. */
  const STARTERS = ['research_line', 'revision_loop', 'front_desk', 'build_test'];
  const catalogLines = () => (typeof WorldModel !== 'undefined' && WorldModel.BLUEPRINTS) || [];
  const bpOf = id => catalogLines().find(b => b.id === id) || null;
  function goalStarter() {
    let g = null;
    try { g = B() && B().goalLine ? B().goalLine() : null; } catch (e) { g = null; }   // no dossier read yet: no goal tile (never a guess)
    // a goal the shelf can NAME (the Commander's own words), or no goal shelf at all (org g7 D2)
    return g && g.id && String(g.quote || '').trim() && bpOf(g.id) && STARTERS.indexOf(g.id) < 0 ? g : null;
  }
  const starterOf = id => { const bp = bpOf(id); return bp ? { id, name: plainName(id), purpose: (words().purpose || {})[id] || '', roles: bayRoles(bp) } : null; };
  const words = () => (B() && B().lineWords) ? B().lineWords() : { plain: {}, purpose: {} };
  const plainName = id => { const w = words(); const bp = bpOf(id); return (w.plain && w.plain[id]) || (bp ? bp.label : id); };
  const bayRoles = bp => (bp ? bp.props.filter(p => p.t === 'bay').map(p => p.role || 'STEP') : []);
  const artCache = {};
  function lineArt(id) {
    if (artCache[id] != null) return artCache[id];
    let url = '';
    try { const bp = bpOf(id), c = bp && B() && B().lineSchematic ? B().lineSchematic(bp) : null; url = c && c.toDataURL ? c.toDataURL('image/png') : ''; } catch (_) { url = ''; }
    return (artCache[id] = url);
  }
  // the job box's example, by what the first step does (never a blank box: an example says what kind of job this line takes)
  const guidance = l => typeof RepeatWork !== 'undefined' && RepeatWork.guidance ? RepeatWork.guidance(l) : null;
  function exampleJob(line) {
    const preset = guidance(line);
    if (preset) return preset.hint;
    const r = ((line && line.steps[0]) || {}).role || '';
    return ({ RESEARCHER: 'e.g. the three biggest AI stories this week, kept short', WRITER: 'e.g. a friendly 150-word welcome email for new customers',
      ENGINEER: 'e.g. a script that renames my photos by the date they were taken', BUILDER: 'e.g. a script that renames my photos by the date they were taken',
      ANALYST: 'e.g. what changed in our sales numbers this month, and why' })[r] || 'Describe the job the way you would ask a person';
  }
  function pickStarter(id, drafted) {
    const bp = bpOf(id); if (!bp) return;
    const crew = roster(), first = crew[0] ? crew[0].id : '';
    const roles = bayRoles(bp), Wl = W(), briefs = {};
    for (const r of roles) if (!briefs[r]) { const d = Wl && Wl.defaultBrief ? Wl.defaultBrief(r) : null; briefs[r] = { does: (d && d.does) || '', hands: (d && d.hands) || '' }; }
    const keep = S.pick && S.pick.bp === id ? S.pick : null;
    S.pick = Object.assign({ bp: id, name: plainName(id), agents: roles.map(() => first), briefs, job: '', drafted: false }, keep || {}, drafted || {});
    if (drafted && drafted.briefs) S.pick.briefs = Object.assign({}, briefs, drafted.briefs);
    S.draft.name = S.pick.name; S.made = null;
    sfx('click'); schedule();
    setTimeout(() => { const n = body && body.querySelector('#wfw-picked'); if (n && n.scrollIntoView) n.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }, 30);
  }
  /* SET IT UP FOR ME: the station's own model reads what you want and picks the starter that fits, a short name, each step's
     instructions and a first job (POST /api/routing/line-draft — one billed call; nothing is placed until you press CREATE). */
  function askDraft(want, fits = () => true) {
    // the whole shelf, the four starters first (one billed call either way: the model reads one row per line)
    const ids = STARTERS.concat(catalogLines().map(b => b.id).filter(id => STARTERS.indexOf(id) < 0));
    const starters = ids.map(starterOf).filter(s => s && s.roles.length && fits(bpOf(s.id)));
    // a reply that is no use was paid for all the same, so what it cost is said with the reason
    return postJSON('/api/routing/line-draft', { want, starters }).then(({ status, j }) => status === 200 && j && j.ok && bpOf(j.starter) ? j
      : { error: (j && j.error) || ('the station refused (HTTP ' + status + ')'), cost: j?.usd > 0 ? 'The call cost ' + usd(j.usd) + '.' : '' }, 
      // the connection broke: whether the call was made is not known, so nobody is told to try again as if it were free
      () => ({ error: 'no answer came from the station', cost: 'The call may have been paid for already, and another try can cost again.' }));
  }
  // The Work page draws steps that follow each other, so it asks for one of those: no loop, no side branch. Nor one with a
  // spending limit of its own ("One agent, $5 a day"): this page keeps no limit, so the promise in its name would be lost.
  const inARow = bp => bp.props.every(p => ['intake', 'bay', 'outbox'].includes(p.t) && !p.limits) && ['intake', 'outbox'].every(t => bp.props.filter(p => p.t === t).length === 1);
  const roleText = r => W()?.defaultBrief?.(r)?.does || '';
  // The same ready-made workflows without a model: their own names, what each is for, and each step's standard instructions.
  const readyMade = () => catalogLines().filter(inARow).map(b => {
    const what = (words().purpose || {})[b.id] || '';
    return { id: b.id, name: plainName(b.id), tip: what && what.charAt(0).toUpperCase() + what.slice(1) + '.', steps: bayRoles(b).map(roleText) };
  });
  // The rest (review loops, side branches) stand in Build's library: Build's own keys Conveyors and LINES, wherever Build was left.
  // (Its openWorkflows() is another road: it opens the first machine on the floor and leaves LINES or MACHINES as it was.)
  function moreReadyMade() {
    const key = q => document.querySelector('.refit-overlay ' + q);
    B()?.open?.();
    if (!B()?.isOpen?.()) return false;
    buildReturn = null;   // this is the way back to Build: closing Work later must not open it once more
    if (typeof WorkflowPanel !== 'undefined' && WorkflowPanel.isOpen?.()) WorkflowPanel.close();
    if (key('.refit-dock.is-collapsed')) key('#refit-kit-toggle')?.click();
    key('[data-build-group="workflow"]')?.click();
    key('[data-conv-section="lines"]')?.click();
    const tiles = document.querySelectorAll('.refit-overlay .refit-linetile');
    for (const t of [tiles[2], tiles[0]]) t?.scrollIntoView({ block: 'nearest' });   // a low window shows the machines first
    return true;
  }
  function draftSteps(want) {
    return askDraft(want, inARow).then(j => j.error ? j : { name: j.name || plainName(j.starter), job: j.job || '', by: j.usd ? (j.model || 'the station’s model') + ' · ' + usd(j.usd) : '',
      steps: bayRoles(bpOf(j.starter)).map(r => String((j.briefs || {})[r] || roleText(r))) });
  }
  function draftIt(want) {
    if (!want) { sfx('bad'); notify('say what you want the workflow to make first', 'warn'); return; }
    S.drafting = { state: 'asking' }; blurIn('#wfw-describe'); schedule();
    askDraft(want).then(j => {
      if (!j.error) {
        S.drafting = null;
        const briefs = {}; for (const r in (j.briefs || {})) briefs[r] = { does: String(j.briefs[r] || ''), hands: '' };
        pickStarter(j.starter, { name: j.name || plainName(j.starter), briefs, job: j.job || '', drafted: true, usd: j.usd || 0, model: j.model || '' });
        sfx('chime');
      } else { S.drafting = { state: 'error', error: j.error + (j.cost ? ' · ' + j.cost : '') }; sfx('bad'); schedule(); }
    });
  }
  /* CREATE: the line is laid on the floor by the layout engine (LineEdit.placeBlueprint — the Build Library's own MAKE ROOM-aware
     placement, in the clear floor nearest the middle of the station), each step gets its agent and its instructions, the INBOX
     carries the name, and the agent gets a desk if a step needs one. Then the window opens the new line on its job box. */
  function create() {
    const pk = S.pick, st = stationOf(), bp = pk && bpOf(pk.bp);
    if (!pk || !st || !bp || typeof LineEdit === 'undefined' || !LineEdit.placeBlueprint) { sfx('bad'); return; }
    const base = String(S.draft.name == null ? pk.name : S.draft.name).replace(/\s+/g, ' ').trim().slice(0, 40) || plainName(pk.bp);
    let near = null;
    try { const b = st.bounds(); near = { x: (b.minTx + b.maxTx) >> 1, y: (b.minTy + b.maxTy) >> 1 }; } catch (_) { near = null; }
    const r = LineEdit.placeBlueprint(st, pk.bp, near, { stamp: { briefs: pk.briefs } });
    if (!r || !r.ok) {
      sfx('bad');
      S.made = { error: r && r.error === 'NO_ROOM' ? 'There is no clear floor big enough for this line' + (r.needs ? ' (it needs ' + r.needs.w + ' × ' + r.needs.h + ' tiles)' : '') + '.'
        : 'This line could not be placed: ' + ((r && r.msg) || (r && r.error) || 'no clear floor for it') + '.' };
      schedule(); return;
    }
    const ids = r.ids || [], bays = ids.map(id => st.propById(id)).filter(p => p && p.t === 'bay');
    const intake = ids.map(id => st.propById(id)).find(p => p && p.t === 'intake');
    bays.forEach((p, i) => { const aid = pk.agents[i] || pk.agents[0]; if (aid) st.assignPropAgent(p.id, aid, {onboard:true}); });
    /* one name per workflow, judged by what the floor SHOWS (worldmodel.lineNameTaken — the key setPropLabel refuses on): a second
       "Research + write" is "Research + write 2", "Line Research" beside "Research" is "Line Research 2", and an unnamed line's
       LINE <letter> is taken too. Then the window says the name the floor STORED, never the one it asked for (final floor lane M18:
       a refused name left the line unnamed while the window said "✓ Line Research is on your floor"). */
    const own = new Set(intake ? [intake.id] : []);
    const taken = v => st.lineNameTaken ? st.lineNameTaken(v, own) : ((floor() || { lines: [] }).lines).some(l => l.name.toLowerCase() === v.toLowerCase());
    let name = base; for (let n = 2; taken(name) && n < 100; n++) name = base.slice(0, 37) + ' ' + n;
    const lr = intake && st.setPropLabel ? st.setPropLabel(intake.id, name) : null;
    const kept = intake && st.propById(intake.id), shown = (kept && kept.label) || (intake && st.lineName ? st.lineName(intake.id) : null) || name;   // (the row's own words: the stored name, else the floor's LINE <letter>)
    // a step with no workstation in reach gets one (the agent's own desk first)
    for (const p of bays) { const q = st.propById(p.id); if (q && q.agentId) { let ok = false; try { ok = (st.bayObjects(q.agentId, q.id) || []).indexOf('computer') >= 0; } catch (_) {} if (!ok) giveDesk({ id: q.id, agentId: q.agentId }); } }
    syncSoon();
    const f = floor(), made = f && intake ? f.lines.find(l => l.intakeId === intake.id || (l.flow && l.flow.trigger && l.flow.trigger.propId === intake.id)) : null;
    sfx('chime');
    if (made && pk.job) S.draft['job:' + made.key] = pk.job;
    S.pick = null; S.drafting = null; S.quick = null; S.more = false; S.made = null; S.draft.name = ''; S.draft.describe = '';
    S.view = made ? 'line' : 'list'; S.line = made ? made.key : null; S.job = null; S.step = null;
    // said in the window, under the job box — a toast would sit over the SEND key
    S.msg = made ? { text: '✓ ' + shown + ' is on your floor' + (lr && !lr.ok ? ' (not named ' + name + ' — ' + String(lr.short || lr.msg || 'that name was refused').toLowerCase() + ')' : '') + (pk.job ? ', with a first job written for you' : '') + '. Send a job whenever you like.' } : null;
    paint();
    focusIn('#wfw-job');
  }

  /* ---------- painting ---------- */
  const alive = () => !!(body && body.isConnected);
  // one repaint per burst of changes (a timer, not a frame: a window behind the REFIT overlay or in a hidden tab still catches up)
  function schedule() { if (paintQueued) return; paintQueued = true; setTimeout(() => { paintQueued = false; paint(); }, 0); }
  function blurIn(q) { const n = body && body.querySelector(q); if (n && document.activeElement === n) n.blur(); }
  function focusIn(q) { setTimeout(() => { const n = body && body.querySelector(q); if (n) { n.focus(); try { n.setSelectionRange(n.value.length, n.value.length); } catch (_) {} } }, 0); }
  // Floor clicks borrow the same window and editor. Keep the floor's name
  // while inside that port, then restore the host window's own title and tabs.
  function portChrome() {
    const win = body.closest('.term'), tabs = win?.querySelector('.fam-tabs');
    win?.classList.toggle('ws-docked', S.view === 'strip' || S.view === 'home');
    if (!win) return;
    const port = S.view === 'line' && S.port === S.line;
    const name = S.view === 'strip' ? 'WORK' : S.view === 'home' || (S.view === 'repeat' && S.repeat?.fromHome) ? 'WORK' :
      S.view === 'repeat' && S.repeat?.fromDesk ? 'AUTOMATE A TASK' :
      port && (body.querySelector('.wfw-inbox') ? 'INBOX' :
      body.querySelector('.wfw-ride') ? 'WORKING' : body.querySelector('.wfw-result') ? 'OUTBOX' : '') || (S.view === 'line' && strip ? 'WORK' : '');   // a workflow's own page is a page of Work
    if (!name && !win.classList.contains('wfw-port')) return;
    const label = name || tabs?.getAttribute('aria-label') || 'WORKFLOWS';
    win.classList.toggle('wfw-port', !!name);
    for (const n of win.querySelectorAll('.term-title,.term-foot-k')) n.textContent = label;
    const x = win.querySelector('.term-x'); if (x) { x.setAttribute('aria-label', 'Close ' + label); if (x.dataset.tip) x.dataset.tip = 'Close ' + label; }
  }
  /* The boxes that scroll on their own in this window. Every refresh builds them again. On the same page each one goes back to
     where the reader left it, as long as it still shows the same text (data-of names a reply by its run). */
  const SCROLLS = ['.ws-studio', '.ws-page', '#ws-output', 'details .ws-value', '#ws-purpose', '#ws-run-input', '.ws-timer', '.ws-list', '.ws-options', '.wfw-out'];
  const textOf = n => n.dataset?.of ?? n.dataset?.mdSrc;
  let crewShown = [];   // [id, name] of the crew this page was painted with (crewChanged)
  let paintedAt = '';
  function paint() {
    if (!alive()) return stopTimers();
    // a field being typed in keeps its cursor through a repaint (the values ride S.draft, so the new field says the same)
    const a = document.activeElement, keep = (a && body.contains(a) && a.id) ? { id: a.id, of: textOf(a), s: a.selectionStart, e: a.selectionEnd, top: a.scrollTop } : null;
    const old = SCROLLS.map(q => { const n = body.querySelector(q); return n && { n, top: n.scrollTop }; });
    const scroller = body.closest('.term-body') || body, top = scroller.scrollTop;
    crewShown = roster().map(a => [a.id, a.name]);
    const f = floor();
    let html;
    paintFloor = f;   // (lent for this render only — a render that throws still hands it back)
    try {
      if (!f) { html = '<div class="wfw-empty">The station floor is still loading…</div>'; setTimeout(() => { if (alive() && !floor()) schedule(); else if (alive()) { attachFloor(); schedule(); } }, 1000); }
      else html = pageHTML(f);
    } finally { paintFloor = null; }
    const at = [S.job?.id, S.view === 'strip' && strip?.at()].join(), stays = at === paintedAt, told = S.told;
    paintedAt = at; S.told = false;
    /* WHERE THIS LEADS (12-07, Andrew: "ALL THESE PANELS SHOULD BE INTERCONNECTED"): the LIST of workflows ends in two doors
       (easy-work.js). Never a line's own page: its OUTBOX shows that line's results and does not link back to DELIVERABLES
       (Andrew 10-03, openOutbox below). */
    const doors = f && f.lines.length && S.view === 'list' && typeof EasyWork !== 'undefined' ? EasyWork.doors(['schedules:workflows', 'deliverables:workflows']) : '';
    body.innerHTML = '<div class="wfw">' + (demoStation() && S.view !== 'home' && S.view !== 'strip' ? '<div class="wfw-demo">' + demoNote + '</div>' : '') + html + doors + '</div>';
    body.closest('.term')?.classList.toggle('ws-build',!!buildReturn && S.view==='strip');
    const coach=body.querySelector('.wi-host');
    if(coach) {
      if(!coachPanel){coachPanel=document.createElement('div');coachPanel.className='wi-comms';}
      coach.appendChild(coachPanel);
    }
    portChrome();
    if (S.view === 'strip') UI()?.reseatToasts?.();   // Work can open under an existing notification
    if (f && S.view === 'strip') dock().wire(body);
    else if (f && S.view === 'home') home.wire(body);
    else if (f && S.view === 'repeat' && S.repeat) repeatWire(); else wire(f);
    if (doors) EasyWork.wireDoors(body);
    // A visible result counts as read. Opening a directory, step input or hidden window never does.
    if (typeof CrewJobs!=='undefined' && !document.hidden && !body.closest('.term-suspended')) {
      if (S.view==='strip' && body.querySelector('.ws-output .ws-value')) CrewJobs.seen(strip.resultOnScreen());
      else if (S.view==='line' && S.job && body.querySelector('.wfw-result')) CrewJobs.seen(S.job);
    }
    scroller.scrollTop = top;
    // a new stage of the job (it went out, its result came back) is brought into view once; every other repaint keeps the scroll
    if (S.scrollTo) { const n = body.querySelector(S.scrollTo); S.scrollTo = null; if (n) { const sr = scroller.getBoundingClientRect(), nr = n.getBoundingClientRect(); scroller.scrollTop += (nr.top - sr.top) - 8; } }
    const twins = SCROLLS.map((q, i) => ({ n: body.querySelector(q), old: old[i] })).filter(t => stays && t.n && t.old && textOf(t.n) === textOf(t.old.n));
    body.querySelectorAll('[data-md]').forEach(n => {
      if (typeof Chat === 'undefined' || !Chat.renderProse) return;
      const raw = n.getAttribute('data-md-src') ?? n.textContent, was = twins.find(t => t.n === n);
      if (was) n.replaceChildren(...was.old.n.childNodes);   // renderProse keeps the pictures that are already loaded, so the text below them stays put
      n.classList.add('wf-md');
      Chat.renderProse(n, raw, n.closest?.('.ws-strip') ? {files:n.__workflowFiles || false} : undefined);
    });
    if (keep) { const n = body.querySelector('#' + keep.id); if (n) { n.focus({ preventScroll: stays }); try { n.setSelectionRange(keep.s, keep.e); } catch (_) {} if (textOf(n) === keep.of) n.scrollTop = keep.top; } }
    // a press that was just refused says why at the top of its page: that box shows the reason, every other one keeps its place
    for (const t of twins) t.n.scrollTop = told && t.n.querySelector('[role="alert"]') ? 0 : t.old.top;
    if (S.out || runningJob() || strip?.watching()) { startLive(); tickLive(); }
  }

  // Prefer the chosen agent or a specialist seated in the selected room. No billable
  // suggestion is needed to preview a one-person workflow.
  function simpleDraft() {
    if (typeof RepeatWork === 'undefined' || !RepeatWork.fresh || typeof StationBuilder === 'undefined') return null;
    const crew = roster(), scope = typeof RoomScope !== 'undefined' && RoomScope;
    const cur = scope && scope.activeRoomObj && scope.activeRoomObj();
    const chosen = typeof App !== 'undefined' && App.railAgentFilter && App.railAgentFilter();
    const local = crew.filter(a => !cur || cur.crewIds.includes(a.id));
    const st = stationOf();
    const free = a => a.id !== 'agent' && st?.capForProp && RepeatWork.available?.(st, a.id, cur?.id || scope?.roomOfAgent?.(a.id));
    const a = local.find(a => a.id === chosen) || local.find(free) || local.find(a => a.id !== 'agent') || local[0];
    const home = (a && scope && scope.roomOfAgent && scope.roomOfAgent(a.id)) || (cur && cur.id) || stationOf()?.spawnRoomId?.() || '';
    return RepeatWork.fresh(a ? a.id : '', home, cur && cur.id);
  }

  // Only a unique assigned computer can identify its own setup or Inbox.
  // Never infer a line from the crew filter, a previous job or the current room.
  function deskAction(aid) {
    const st = stationOf();
    if (!agentOf(aid) || !st?.capForProp || typeof RepeatWork === 'undefined' || typeof StationBuilder === 'undefined') return null;
    const own = st.props().filter(p => p.agentId === aid && st.capForProp(p.t) === 'computer');
    if (own.length !== 1) return null;
    const desk = own[0], room = st.roomAt(desk.x, desk.y);
    if (!room) return null;
    const target = { aid, room, id: desk.id, st };
    if (RepeatWork.available(st, aid, room)?.id === desk.id) return { ...target, label: 'AUTOMATE A TASK' };
    const mate = st.deskMate?.(desk);
    if (!mate) return null;
    const lines = floor()?.lines.filter(l => paired(l) && l.steps[0].id === mate.id &&
      l.steps[0].agentId === aid && l.steps[0].workstation.id === desk.id);
    if (lines?.length !== 1) return null;
    const l = lines[0];
    return { ...target, label: 'OPEN INBOX', intake: l.intakeId, key: l.key, name: l.name };
  }
  function openDeskAction(shown) {
    const cur = shown && deskAction(shown.aid);
    if (!cur || !UI()?.openTerm || cur.st !== shown.st || cur.id !== shown.id || cur.room !== shown.room ||
        cur.intake !== shown.intake || cur.key !== shown.key) return false;
    if (S.when || S.drafting?.state === 'asking' || (S.view === 'new' && (S.pick || S.quick?.edited))) {
      notify('Kept your open setup. Finish or cancel it first.');
      open();
      return true;
    }
    if (keepDraft()) return true;
    if (cur.intake) return openInbox({ propId: cur.intake, onMachine: true });
    if (dock()) { strip.fresh({ aid: cur.aid, room: cur.room }); return true; }
    const draft = RepeatWork.fresh(cur.aid, cur.room, cur.room);
    draft.fromDesk = { aid: cur.aid, id: cur.id, room: cur.room };
    startDraft(draft);
    focusIn('#repeat-brief');
    return true;
  }

  // One everyday path. The existing window owns edits, floor transactions,
  // dispatch and scheduling. WorkHome only holds room drafts and read models.
  let home;
  const onHome = () => S.view === 'home' && alive();
  function refreshHome() {
    if (!onHome()) return;
    home.refresh(); loadJobs(); pollStarts();
  }
  function homeTime(text) {
    const clock = suggestedTime(text);
    return clock && (CronHuman.describeExpr(clock) || 'Review the suggested time') || '';
  }
  function homeAction(d) {
    const text = RepeatWork.firstRequest(d);
    if (!d.fromHome || !text) return null;
    if (d.plan?.ready && agentOf(d.agentId) && (d.fromHome.timed ?? !!suggestedTime(text))) {
      const w = d.clock ||= { text, value: suggestedTime(text), tz: Intl.DateTimeFormat().resolvedOptions().timeZone, setup: true };
      return { clock: clockHTML(w), web: webRequest(text) };
    }
    if (!runningJob() && !S.out && (demoStation() ? canDemo(text) : !webRequest(text))) {
      return { label: demoStation() ? 'ADD &amp; RUN SAMPLE' : 'ADD &amp; RUN ONCE',
        note: demoStation() ? 'Adds the conveyor and runs the offline example.' : 'Adds the conveyor and runs once. May cost money.', run: true };
    }
    return { label: 'ADD &amp; OPEN INBOX', note: 'Adds the conveyor. Review the request before running.' };
  }
  function reviewWork(aid, text, room, lines, timed) {
    if (!text || !agentOf(aid) || text.length > 2000 || room !== home.roomKey()) return;
    const st = stationOf(), where = room || RoomScope.roomOfAgent(aid) || st.spawnRoomId?.() || '';
    const recurring = timed ?? !!suggestedTime(text);
    const local = lines.filter(l => l.roomId === where);
    const same = WorkHome.reusable(local, aid, text, boxTarget) ||
      WorkHome.reusable(local, aid, RepeatWork.inboxTask, boxTarget);
    if (same) {
      const l = lineOf(floor(), same.key);
      if (!sameTarget(boxTarget(same), boxTarget(l)) || l.roomId !== where) return notify('The assignment changed. Check it again.', 'warn');
      const key = 'job:' + l.key;
      if (S.draft[key]?.trim() && S.draft[key].trim() !== text) {
        openBrief(l); notify('Your Inbox draft is still here. The new request is saved in Work.'); return;
      }
      const prior = S.draft[key];
      S.draft[key] = text;
      Object.assign(home.current(), { text: '', timed: undefined });
      openBrief(l);
      S.review = { room, key, prior, text, timed, target: boxTarget(l) };
      if (recurring) beginSchedule(l, false);
      return;
    }
    const d = RepeatWork.fresh(aid, where, room);
    d.brief = text; d.edited = true; d.fromHome = { room, text, aid, timed };
    if (!recurring) {
      d.manualInbox = true;
      d.name = [...NAME(aid)].slice(0, 30).join('') + ' Inbox';
    }
    const ctx = repeatContext();
    const result = ctx.busy ? { error: 'Finish editing the floor before placing this workflow.' } : RepeatWork.preview(d, ctx.st, ctx.env);
    if (result.ok) d.plan = result.plan;
    else d.error = result.error || 'Check the room and assignment.';
    startDraft(d);
  }
  // Going back from an existing Inbox should restore the Work composer. A
  // draft that was already at that Inbox stays there, including whitespace.
  function returnDraft() {
    const r = S.review;
    S.review = null;
    if (!r || S.view !== 'line' || S.job || S.out || S.when?.saving || S.line !== r.target.key ||
        r.room !== home.roomKey() || home.current().text || !sameTarget(r.target, boxTarget(lineOf(floor(), S.line)))) return false;
    const value = S.draft[r.key];
    if (value == null) return false;
    Object.assign(home.current(), { text: value, timed: value === r.text ? r.timed : undefined, aid: r.target.agent });
    if (r.prior == null) delete S.draft[r.key]; else S.draft[r.key] = r.prior;
    return true;
  }
  let strip;
  let buildReturn=null,coachPanel=null;
  function openFromBuild({prop,resume,text,jobId,step,runId}={}) {
    if(!dock() || S.when?.saving || B()?.isOpen?.())return false;
    buildReturn=resume;
    if(!prop||!strip.machine(prop,{text,jobId,step,runId}))strip.home();
    return true;
  }
  function backToBuild(){
    if(!buildReturn || S.when?.saving)return;
    body?.closest('.term')?.querySelector('.term-x')?.click();
  }
  // The schedules that start this workflow, as the page last read them.
  function ownJobs(l) {
    const jobs = typeof World !== 'undefined' && World.startFacts?.()?.cron?.jobs;
    return (jobs || []).filter(j => j.runsLine && j.state !== 'completed' &&
      (l.route ? String(j.dockId).startsWith(l.key + '_d') : j.dockId === l.steps[0]?.id));
  }
  // The schedules are read about once a minute. When a scheduled workflow's steps changed on the floor since (Undo in Build Mode), they
  // are read again as soon as the station has the new floor.
  const stepsSeen = new Map();
  function readAgain(l) {
    const now = JSON.stringify((l.steps || []).map(s => [s.id, s.agentId, s.brief]));
    if (stepsSeen.get(l.key) === now || !ownJobs(l).length) return;
    stepsSeen.set(l.key, now);
    try { Promise.resolve(World.syncPlan?.()).then(pollStarts, () => stepsSeen.delete(l.key)); } catch (_) { stepsSeen.delete(l.key); }
  }
  // The station file after this page's own changes are in it, or null when that could not be confirmed.
  async function stationFile() {
    // onChange coalesces station edits in a microtask. Flush that edit
    // before checking the station file, including multi-window merges.
    await Promise.resolve();
    if (typeof CloudSave === 'undefined' || !(await CloudSave.flushForUpdate()).ok) return null;
    const res = await getJSON('/api/save?agent=agent');
    return res.status===200 && res.j?.save?.station || null;
  }
  function dock() {
    if (typeof WorkflowStrip === 'undefined') return null;
    return strip ||= WorkflowStrip.create({
      fromBuild:()=>!!buildReturn,backToBuild,coachMount:()=>coachPanel,
      S, esc, thumb, name: NAME, floor, get: getJSON, post: postJSON, open, paint, schedule, lineOf, env: teamEnv, demo: demoStation,
      routes: typeof WorkRoutes!=='undefined' && WorkRoutes,
      alive, crew: roster, live: liveNow, loadJob, poll: pollStarts, refresh: loadJobs, starts: startsText,
      web: webRequest, evidence: runEvidence, plain: t => workOf(t).rest, focus: focusIn, pending, runningJob: key => key ? runningJob(key) : null, canDemo, building: () => !!B()?.isOpen?.(),
      draftSteps: demoStation() ? null : draftSteps, readyMade, moreReadyMade,
      sync: syncSoon, planGate, stop, stopStarted, send, canResend, spent: j => [jobTook(j), jobCost(j)].filter(Boolean).join(' · '), cost: jobCost, asked: jobAsked, locate: l => RoomScope.showLine(l, true),
      testAlert: text=>notify(text,'warn'), notify,
      // These requests acknowledge a command or report status. A normal
      // sample or coaching POST can span the entire model run.
      testControl: {
        get: async (path, signal) => ({ j: await Harness.api.get(api(path), { signal }) }),
        post: (path, body, signal) => Harness.api.post(api(path), body, { signal })
      },
      locateRoute: l => RoomScope.showLine(l, false),
      layout: l => !!B()?.editLineLayout?.(l.intakeId),
      held: heldStrays,
      advanced: l => open({ view: 'line', line: l.key, more: false, job: null, step: null, msg: null }),
      automatic,
      stationFile,
      async confirmWorkflow(record) {
        const doc = await stationFile();
        return !!doc && (record.workflow ? WorkRoutes.recorded(doc,record.workflow,record.was) : StripModel.recorded(doc,record));
      },
      details: id => openJob(id), results: openResults, clockHTML, mountTime: mountClock, assign,
      manage: (section='routines',id) => AutomationWindow.manage(section,id),
      goal: step => AutomationWindow.openGoal(step),
      tasks: () => H().navigateWork('workflows','tasks'),
      planned: () => H()?.boardStreams?.() || [],
      recipes: () => App.openRecipes(),
      nextRun(l) {
        if (!l?.route || typeof World==='undefined') return '';
        const cron=World.startFacts?.()?.cron;
        if (!cron?.enabled || cron.halted || cron.degraded) return '';
        const times=(cron.jobs||[]).filter(j=>j.runsLine && j.enabled && j.state!=='completed' &&
          j.dockId===l.steps[0]?.id && j.nextFireAt).map(j=>new Date(j.nextFireAt).getTime()).filter(t=>t>Date.now());
        return times.length?'Next '+new Date(Math.min(...times)).toLocaleString([],{weekday:'short',month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}):'';
      },
      routine: l => ownJobs(l)[0],
      // A schedule of its own waits: the steps changed after they were approved for it (Undo in Build Mode, an older station put back).
      waits: l => { readAgain(l); return ownJobs(l).some(j => j.stepsChanged); },
      // …or it waits for a person for another reason (its list row says so too): the station's own sentence, '' when none does
      waitsWhy: l => { const why = ownJobs(l).find(j => j.enabled && j.waitsWhy && !j.stepsChanged)?.waitsWhy || ''; return why && why.charAt(0).toUpperCase() + why.slice(1) + '.'; },
      // false only when the schedules were read and this one is not among them any more
      scheduled: id => { const jobs = typeof World !== 'undefined' && World.startFacts?.()?.cron?.jobs; return !Array.isArray(jobs) || jobs.some(j => j.id === id && j.state !== 'completed'); },
      webNote,
      // What can start this workflow by itself: its enabled schedules, and its enabled folder, webhook, mail and message rules.
      // Only what this page has read. A fact it has not read is left out, so a notice never claims it.
      armed: l => [ownJobs(l).some(j => j.enabled) && 'schedules',
        typeof World !== 'undefined' && World.startFacts?.()?.lt?.triggers?.some(t => t.enabled && t.lineId === l.key) && 'rules'].filter(Boolean),
      beginTime(d) {
        const text = d.tasks[0].text.trim();
        const w = S.when = { strip: true, text, value: suggestedTime(text) || '30 8 * * 1-5',
          tz: Intl.DateTimeFormat().resolvedOptions().timeZone };
        paint(); checkSchedules(w);
      },
      saveTime(w, l) {
        w.target = boxTarget(l);
        if (!w.target) { w.error = 'Check the first step before scheduling.'; return updateClock(w); }
        saveTime(w);
      }
    });
  }
  function fromReply(row, room, from) {
    const draft = RepeatWork.draft(row, room);
    if (!draft || !dock() || S.when?.saving || keepDraft()) return false;
    strip.fresh({ source: row.runId, aid: row.agentId, room, name: draft.name,
      text: row.ask || row.title || draft.brief, example: draft.example }, from);
    return true;
  }
  function openHome() {
    if (!dock()) return openResults();
    if (!S.when?.saving && !keepDraft()) strip.home();
  }
  function openResults(allRooms=false) {
    if (typeof WorkHome === 'undefined' || typeof RepeatWork === 'undefined') return open();
    if (S.when || S.drafting?.state === 'asking' || (S.view === 'new' && (S.pick || S.quick?.edited))) {
      notify('Your setup is open. Finish it or go back first.'); return open();
    }
    returnDraft();
    if (S.view === 'repeat' && S.repeat?.fromHome) {
      const d = S.repeat;
      if (d.fromHome.room === home.roomKey()) Object.assign(home.current(), { text: d.brief, aid: d.agentId });
      S.repeat = null;
    }
    if (keepDraft()) return;
    const show = key => H()?.navigateWork ? H().navigateWork('workflows',key) : (UI().showTerm || UI().openTerm)(key);
    home ||= WorkHome.create({
      esc, name: NAME, thumb, ago, getJSON, paint, active: onHome, demo: demoStation(), sample: demoExample, roster, notify,
      top: () => { (body.closest('.term-body') || body).scrollTop = 0; },
      starts: startsText, plain: text => workOf(text).rest, refresh: refreshHome,
      jobs: () => S.jobs?.filter(j=>j.entry!=='steptest'), jobsError: () => S.jobsErr,
      attempt: id => openJob(id),
      result(r) {
        if (!r?.jobId || !dock()) return false;
        const l = lineOf(floor(), r.line);
        if (!l || strip.hasDraft(l.key)) return false;
        strip.loadLine(l, l.steps.length-1, true, r.jobId);
        return true;
      },
      defaultAgent: () => simpleDraft()?.agentId,
      time: homeTime, bindTeam,
      review: reviewWork, window: key => {
        show(key);
        if (key === 'deliverables') {
          const library = document.getElementById('dl-head')?.closest('.term-body');
          if (library) { Deliverables.showStatus(library, ''); library.scrollTop = 0; }
        }
      },
      advanced: () => open({ view: 'list', job: null, step: null, more: true, scrollTo: '.wfw' }),
      line: shown => {
        const l = lineOf(floor(), shown.key);
        if (!l || l.roomId !== shown.roomId) return refreshHome();
        openBrief(l);
      },
      progress: lines => lines.map((l, i) => {
        const j = (S.jobs || []).find(x => x.line === l.key && (x.status === 'running' || x.status === 'held'));
        if (!j && !pending(l.key)) return '';
        const label = j?.status === 'held' ? 'Needs you' : j ? 'Working' : 'Sending';
        return '<button type="button" class="wh-progress" data-wh="progress" data-index="' + i + '">' + label + ' · ' + esc(l.name) + ' ›</button>';
      }).join(''),
      files: r => {
        show('deliverables');
        const library = document.getElementById('dl-head')?.closest('.term-body');
        if (r.runId && !Deliverables.showRun(library, r.runId, r.title, r.id)) notify('Opened the full library. Search by title.', 'warn');
      },
      chat: async r => {
        if (typeof ReturnStore === 'undefined' || !await ReturnStore.openWork(r).catch(() => false)) notify('Could not open that conversation.', 'warn');
      },
      job: (r, current) => {
        const token = outboxRead;
        showJob(r.jobId, j => {
          if (!onHome() || !current() || token !== outboxRead) return false;
          if (!j) return true;
          if (j.id !== r.jobId || j.line !== r.line) return false;
          S.port = j.line;
          return true;
        });
      }
    });
    const wasOpen = alive();
    if (!home.current().text) home.current().aid = '';
    home.reset(allRooms===true);
    open({ view: 'home', step: null, job: null, msg: null, more: false, scrollTo: '.wh' });
    if (wasOpen) loadJobs();
    home.refresh(); pollStarts(); focusIn('#wh-request');
  }
  // One ordered request can come from COMMS or the room's Work box. The
  // reviewed steps form the job. Only the order persists on the floor.
  function teamEnv() {
    return { ...repeatContext().env, LineEdit, LineLayout, RoomStyles, PropSprites };
  }
  function teamContext(source, text) {
    if (!source || typeof CrewJob === 'undefined' || typeof RoomScope === 'undefined' ||
        typeof StationBuilder === 'undefined' || !stationOf()) return null;
    const crew = roster(), rooms = RoomScope.rooms(), room = RoomScope.activeRoomObj();
    if (!rooms.length || crew.length < 2) return null;
    const timed = !!suggestedTime(text);
    return { key: JSON.stringify([source.key, room?.id, source.aid]), crew, rooms, fresh: source.fresh, room: room?.id,
      web: webRequest, lead: source.aid, local: room?.crewIds || [], timed, scheduled: suggestedTime, demo: demoStation(), example: canDemo,
      prepare: (r, tasks) => {
        const ctx = repeatContext();
        if (!ctx.st || ctx.busy) return { error: 'Finish editing the room first.' };
        if (!r) return { error: 'Choose a room for the team.' };
        return CrewJob.prepare(floor(), r, tasks, teamEnv());
      }
    };
  }
  let chatDelivery = null;
  function launchTeam(o, source) {
    const f = floor(), p = o.prepared;
    if (!p || p.error || !f || B()?.isOpen?.()) return 'Check this plan again.';
    if (S.when || S.repeat?.edited || S.repeat?.plan || S.drafting?.state === 'asking' || S.pick || S.review)
      return 'A setup is in progress. Finish it or cancel it first.';
    if (p.line && (pending(p.line) || runningJob(p.line))) return 'Wait for this workflow to finish.';
    if (o.tasks.some(t => !agentOf(t.aid))) return 'The crew changed. Check each assignment.';
    const text = CrewJob.request(o.tasks), timed = suggestedTime(text) || suggestedTime(o.text);
    const reviewWeb = !demoStation() && webRequest(text);
    if (!timed && demoStation() && !canDemo(text)) return 'Only the sample runs in this offline station.';
    let key = p.line;
    if (key) {
      if (CrewJob.signature(lineOf(f, key)) !== p.signature) return 'The conveyor changed. Check the assignments again.';
      if (S.draft['job:' + key]?.trim() && S.draft['job:' + key].trim() !== text) return 'This team has an unfinished request. Open its Inbox first.';
    } else {
      // StationBuilder checks the reviewed floor signature and transacts the entire route.
      const built = StationBuilder.apply(f.st, p.plan, teamEnv());
      if (!built.ok) return built.error || 'The floor changed. Review the placement again.';
      key = built.lines?.[0]?.lineId;
      syncSoon();
    }
    const l = lineOf(floor(), key);
    if (!CrewJob.matches(l, o.tasks, o.room)) return 'Check the saved line in Work. Nothing was sent.';
    S.draft['job:' + key] = text;
    const receipt = !timed && !reviewWeb && source && CrewJob.chatReceipt(l, source, {
      esc, teamFace, liveNow, stop: () => stop(key), loadJob, workOf, demoStation, isHeld, open, openJob, openHome,
      goal: o.text, running: () => pending(key), dismiss: token => { if (chatDelivery === token) chatDelivery = null; }
    });
    if (receipt) {
      chatDelivery = receipt;
      send(l, text, null, false, receipt);
      return '';
    }
    open({ view: 'line', line: key, port: key, team: key, job: null, step: null, fix: null, msg: null, scrollTo: '.wfw' });
    if (timed) beginSchedule(l, false, timed);
    else if (!reviewWeb) send(l, text);
    return '';
  }
  function bindTeam(host, field, source, changed, remember) {
    if (!host || !field || typeof CrewJob === 'undefined') return;
    const controller = CrewJob.bind(host, field, { esc, thumb, remember, changed, station: stationOf,
      context: () => teamContext(source(), field.value),
      launch: o => {
        const reason = launchTeam(o, remember ? null : source);
        if (!reason && remember) Object.assign(remember, { text: '', timed: undefined, team: null });
        return reason;
      }
    });
    if (remember) return controller;
    return { ...controller, sync() { controller.sync(); chatDelivery?.sync(); } };
  }
  function simpleTeam(l) {
    if (typeof CrewJob === 'undefined' || !l || l.steps.length < 2 || !l.steps.every(s => agentOf(s.agentId))) return false;
    return CrewJob.matches(l, l.steps.map(s => ({aid:s.agentId})), l.roomId);
  }
  function teamBox(line) {
    return !!(line && S.team === line.key && S.port === line.key && !line.single);
  }
  function teamFace(l) {
    return '<div class="cj-route">' + l.steps.map(s => '<span data-cj-dock="' + esc(s.id) + '">' +
      thumb(s.agentId, 24, 30, 'wfw-av') + esc(NAME(s.agentId)) + '</span>').join('<b>→</b>') + '</div>';
  }
  function teamView(l) {
    const face = teamFace(l);
    const settings = '<button class="wf-link" data-act="team-details">Details ›</button>';
    const bar = '<header class="wh-bar"><button class="wf-link" data-act="home">‹ Work</button>' + settings + '</header>';
    if (S.job && !S.when && !webRequest(S.job.text || '') && S.job.line === l.key && S.job.status === 'delivered' && !S.job.unapproved && !S.job.continuation) {
      const work = workOf(S.job.output);
      if (work.rest && !work.notes.length) return '<section class="wh wh-reader wfw-result wfw-port-result">' + bar + face
        + '<h2>' + (demoStation() ? 'Offline example' : 'Team reply') + '</h2>'
        + '<div class="wh-answer" data-md data-md-src="' + esc(work.rest) + '">' + esc(work.rest) + '</div>'
        + '<div class="wf-row"><button class="bb sm" data-act="copy-result">Copy</button>'
        + '<button class="bb sm" data-act="newjob">Run…</button></div></section>';
    }
    if (S.job && !S.when) return '';
    const text = S.when ? S.when.text : S.draft['job:' + l.key] || '';
    const note = S.msg ? '<p role="status" class="' + (S.msg.bad ? 'wfw-bad' : 'wfw-okline') + '">' + esc(S.msg.text) + '</p>' : '';
    return '<section class="wh wfw-inbox">' + bar + face + note
      + '<label for="wfw-job">What should this team work on?</label><textarea id="wfw-job" class="wfw-field" maxlength="2000">' + esc(text) + '</textarea>'
      + '<div class="wf-row wfw-web" hidden><span></span></div>'
      + (S.when ? clockHTML(S.when) : '<div class="wf-row"><button class="bb refit-primary" data-act="send"' +
        (S.out || runningJob() || !text.trim() || (demoStation() && !canDemo(text)) ? ' disabled' : '') + '>' +
        (demoStation() ? 'RUN SAMPLE' : 'RUN TEAM') + '</button><button class="bb" data-act="when">SCHEDULE</button></div>')
      + (demoStation() ? '' : '<div class="wfw-note">Each step may cost money.</div>') + '</section>';
  }

  function reviewChat(aid, text) {
    if (S.when || S.repeat?.edited || S.repeat?.plan || S.drafting || S.pick || !agentOf(aid) || !suggestedTime(text)) return false;
    const room = RoomScope.activeRoomObj();
    if (room && !room.crewIds.includes(aid)) return false;
    const f = floor();
    if (!f) return false;
    openHome();
    if (!onHome()) return false;
    if (home.current().text.trim() && home.current().text.trim() !== text) {
      notify('Your Work draft is open. The scheduled request is still in chat.'); return false;
    }
    Object.assign(home.current(), { aid, text, timed: true });
    reviewWork(aid, text, home.roomKey(), f.lines, true);
    return true;
  }
  function roomChanged() {
    strip?.roomChanged();
    chatDelivery?.sync();
    if (typeof RepeatIntent !== 'undefined') RepeatIntent.sync?.();
    if (onHome()) { home.reset(); paint(); refreshHome(); }
  }

  function openNew() {
    if (dock() && !keepDraft()) return strip.fresh();
    if (S.view === 'repeat' && S.repeat && (S.repeat.edited || S.repeat.plan)) return open();
    if (S.drafting?.state === 'asking') return open();
    startDraft(simpleDraft());
  }
  function startDraft(d) {
    open({ view: d ? 'repeat' : 'new', repeat: d, more: false, quick: null, pick: null, drafting: null, made: null,
      step: null, job: null, msg: null, scrollTo: d ? '.wfw-repeat' : '.wfw-head' });
  }

  function repeatContext() {
    const build = B();
    return { st: stationOf(), busy: !!(build && build.isOpen && build.isOpen()), env: {
      builder: StationBuilder, WorldModel, WorkflowLine: W(), Pipeline: P(), crew: roster(), heroId: 'agent'
    } };
  }
  function repeatWire() {
    const draft = S.repeat, w = draft.clock;
    if (w && body.querySelector('[data-clock]')) {
      if (!w.reading) { w.reading = true; checkSchedules(w); }
      mountClock(w, body.querySelector('[data-clock]'));
    }
    RepeatWork.wire(body, draft, {
      allowTime: () => !!(w && ownsClock(w) && w.valid && w.cron && !w.saving && !demoStation() && w.text === draft.brief.trim()),
      context: repeatContext, floor,
      reuse: line => {
        const roomId = S.repeat.roomId;
        S.repeat = null;
        if (typeof RoomScope !== 'undefined' && RoomScope.rooms().length > 1) RoomScope.setRoom(roomId, { pan: true });
        openLine(line.key, true);
      },
      paint: target => { if (target) S.scrollTo = target; paint(); },
      advanced: () => {
        const r = S.repeat;
        if (dock()) { S.repeat = null; return strip.fresh({ aid: r.agentId, room: r.roomId, name: r.name, text: r.brief }); }
        S.quick = S.repeat; S.repeat = null; S.more = true; S.view = 'new'; S.scrollTo = '.wfw-head';
        paint();
      },
      cancel: () => {
        if (S.repeat.fromHome) return openHome();
        const first = S.repeat.fromDesk || (S.repeat.fresh && !floor()?.lines.length);
        S.view = 'list'; S.repeat = S.quick = null; S.more = false;
        if (first && UI()?.closeTerm) UI().closeTerm('workflows');
        else paint();
      },
      placed: result => {
        const origin = S.repeat.fromHome, agent = S.repeat.agentId;
        const reviewed = S.repeat.manualInbox ? RepeatWork.inboxTask : S.repeat.brief.trim();
        const request = RepeatWork.firstRequest(S.repeat);
        S.repeat = S.quick = null; S.more = false;
        if (request) S.draft['job:' + result.lineKey] ??= request;
        syncSoon();
        if (typeof RoomScope !== 'undefined' && RoomScope.rooms().length > 1 && result.roomIds.length)
          RoomScope.setRoom(result.roomIds[0], { pan: true });
        openLine(result.lineKey, true, true);
        const l = lineOf(floor(), result.lineKey), target = boxTarget(l);
        if (origin && request && home.roomKey() === origin.room && home.current().text.trim() === origin.text)
          Object.assign(home.current(), { text: '', aid: agent, timed: undefined });
        if (request && target && target.agent === agent && target.brief === reviewed && S.draft['job:' + result.lineKey] === request) {
          if (w && result.timed && w.text === request) {
            // Placement succeeded. Only the reviewed assignment may receive this schedule.
            // A new room may still need permission or equipment for web access.
            if (webRequest(request)) return beginSchedule(l, false, w.value);
            S.when = { text: w.text, value: w.value, tz: w.tz, valid: w.valid, cron: w.cron, target, from: null };
            return saveTime(S.when);
          }
          if (origin?.timed ?? !!suggestedTime(request)) return beginSchedule(l, false);
          if (origin && result.runOnce && !runningJob(l.key) && !pending(l.key)) return send(l, request);
        }
        if (result.timed) notify('Added the conveyor. Review the assignment before saving a schedule.', 'warn');
        else if (!request) notify('Add the details for your first job.');
      }
    });
  }
  // A recorded result still belongs to its own run even when its old line is gone, unready or busy.
  // Offer no step controls against a different floor.
  // The bar of Work's own pages (workhome.js toolbar), for the pages of one workflow and one job.
  const workBar = (name, more = '') => '<div class="ws-strip wh-controls wfw-bar"><div class="ws-toolbar"><button type="button" data-act="back">‹ Work</button><strong class="ws-own">'
    + esc(name) + '</strong>' + more + '</div></div>';
  function savedResult(job, line) {
    const work = workOf(job.output);
    const why = !line ? 'This workflow is no longer on the floor.' : !line.ready.ready
      ? 'The workflow now needs setup.' : 'Another job is using this workflow.';
    return workBar(job.name || 'Saved job')
      + '<section class="wfw-sec wfw-result"><div class="wfw-note">' + esc(why) + ' Showing the recorded job.</div>'
      + '<h3>' + esc(jobOutcome(job).replace(/_/g, ' ').toUpperCase()) + '</h3>'
      + (job.inputStatus === 'preview' ? '<p class="wfw-note">Only a preview of the input was saved.</p>' : job.inputStatus === 'review' ? '<p class="wfw-note">The saved input may be incomplete.</p>' : '')
      + '<div class="wfw-quote">' + esc(job.text || '') + '</div>'
      + work.notes.map(t => '<p class="wfw-why">' + esc(t) + '</p>').join('')
      + '<div class="wf-io out wfw-out" data-md data-md-src="' + esc(work.rest || (typeof StripModel !== 'undefined' && StripModel.plainWhy ? StripModel.plainWhy(job.error) : job.error) || 'No recorded output.') + '"></div></section>';
  }

  /* WORK has one list: the strip's (12-24). A road that ends at the old list or the old new-workflow page ends there instead: ‹ WORK
     after this window was closed, an OUTBOX on no workflow, a page whose workflow is gone, CANCEL. The old pages stay for a
     station without the strip. */
  function landHome(f) {
    Object.assign(S, { view: 'strip', line: null, job: null, step: null, fix: null, port: null, team: null, pick: null, quick: null, repeat: null, more: false, scrollTo: null });
    strip.land(); pollStarts();
    return strip.html(f);
  }
  function pageHTML(f) {
    if (dock() && (S.view === 'list' || S.view === 'new' || (S.view === 'repeat' && !S.repeat))) return landHome(f);
    if (S.view === 'strip') return dock().html(f);
    if (S.view === 'home') return home.html(f);
    if (!S.more && !S.pick && !S.drafting && (S.view === 'new' || (S.view === 'list' && !f.lines.length && !heldStrays(f).length))) {
      const d = simpleDraft();
      if (d) { S.repeat = d; S.view = 'repeat'; }
    }
    if (S.view === 'repeat' && S.repeat) {
      const ctx = repeatContext();
      return RepeatWork.html(S.repeat, ctx.st, ctx.env, { esc, art: machineArt, name: NAME, lines: f.lines, action: homeAction(S.repeat) });
    }
    const strays = heldStrays(f);
    if (S.view === 'line' && S.job && S.job.line === S.line && !isHeld(S.job) && S.job.status !== 'running') {
      const current = lineOf(f, S.line), running = runningJob();
      if (!current || !current.ready.ready || (S.out && S.out.line === S.line) || (running && running.line === S.line && running.id !== S.job.id)) return savedResult(S.job, current);
    }
    if (S.view === 'new' || (!f.lines.length && S.view !== 'line' && !strays.length)) return newHTML(f);
    if (S.view === 'line' && lineOf(f, S.line)) return lineHTML(f, lineOf(f, S.line));
    if (S.view === 'line' && S.job && isHeld(S.job) && S.job.line === S.line) return strayHTML(S.job);
    if (dock()) return landHome(f);
    S.view = 'list';
    return listHTML(f);
  }

  const paired = l => !!(l && l.single && l.steps.length === 1 && l.steps[0].workstation && l.steps[0].agentId);
  function groupLines(f, row) {
    const rooms = f.st && f.st.rooms ? f.st.rooms().filter(r => r && r.kind !== 'corridor') : [];
    if (rooms.length < 2) return f.lines.map(row).join('');
    const groups = new Map(rooms.map(r => [r.id, []]));
    groups.set(null, []);
    for (const l of f.lines) (groups.get(l.roomId) || groups.get(null)).push(l);
    return Array.from(groups, ([id, lines]) => {
      if (!lines.length) return '';
      const room = id && rooms.find(r => r.id === id);
      const label = room ? room.name || room.id : 'Station';
      return '<section class="wfw-deck"><h3><span>' + esc(label) + '</span><span>' + lines.length
        + (lines.length === 1 ? ' workflow' : ' workflows') + '</span></h3>' + lines.map(row).join('') + '</section>';
    }).join('');
  }

  /* THE LIST: every workflow, one row each — who works it (their bodies), its name, a short stat, its honest status and ONE key */
  function listHTML(f) {
    const strays = heldStrays(f);
    const rows = groupLines(f, l => {
      const r = l.ready, last = jobsOf(l.key)[0], waiting = jobsOf(l.key).filter(isHeld).length;
      const crew = [...new Set(l.steps.map(s => s.agentId).filter(Boolean))];
      const assignment = paired(l) ? NAME(l.steps[0].agentId) + ' · Workstation' : l.single && l.steps[0]?.agentId ? NAME(l.steps[0].agentId) : l.steps.length + ' step' + (l.steps.length === 1 ? '' : 's');
      const stat = assignment + (last ? ' · last job ' + ago(last.startedAt) + (last.status === 'delivered' ? ' ✓' : last.status === 'running' ? ' · running' : '') : '');
      return '<div class="wfw-row" data-line="' + esc(l.key) + '" role="button" tabindex="0" data-tip="' + esc(routeTip(l)) + '">'
        + '<span class="wfw-crew">' + (crew.length ? crew.slice(0, 3).map(a => thumb(a, 30, 38, 'wfw-av')).join('') : '<span class="wfw-av none">?</span>') + '</span>'
        + '<span class="wfw-rt"><b class="wfw-rname">' + esc(l.name) + '</b><span class="wfw-rstat">' + esc(stat) + (waiting ? ' · <b class="warn">⏸ ' + waiting + ' waiting for you</b>' : '') + '</span></span>'
        + '<span class="wf-pill' + (r.ready ? ' ok' : '') + '">' + esc(r.ready ? 'READY TO RUN' : 'NEEDS SETUP') + '</span>'
        + (r.ready ? (l.single ? '<button type="button" class="bb refit-primary" data-run="' + esc(l.key) + '">OPEN INBOX</button>'
          : '<button type="button" class="bb refit-primary" data-run="' + esc(l.key) + '">▶ SEND A JOB</button>')
          : '<button type="button" class="bb" data-setup="' + esc(l.key) + '">FINISH SETUP</button>')
        + '</div>';
    });
    return '<header class="wfw-head"><h2 class="wfw-title">Your workflows</h2><span class="wfw-grow"></span><button type="button" class="bb refit-primary" data-act="new">+ NEW WORKFLOW</button></header>'
      + '<div class="wfw-list">' + rows + '</div>'
      + (strays.length ? '<section class="wfw-sec"><h3>Waiting for you</h3><p class="wfw-note">From a workflow that is no longer on your floor — a job like this can only be stopped.</p>' + jobTable(strays) + '</section>' : '');
  }

  /* NEW WORKFLOW: describe it, or pick a starter — then who does each step, a name, CREATE */
  function newHTML(f) {
    const first = !f.lines.length, pk = S.pick, dr = S.drafting;
    // the Build Library's tile: the line's miniature, its name, one small line; what it is for is its tip (the goal tile's tip quotes
    // the Commander's own words first — the shelf's FOR YOUR GOAL tip). (org D2/D3) the goal tile leads on a row of its own above the
    // four, and its small line is the step count like every tile and like CONVEYORS › LINES — the goal it fits is its tip, never a
    // stat that reads as if it matched the still-empty field above
    const goal = goalStarter();
    const tiles = (goal ? [goal.id] : []).concat(STARTERS).map(id => {
      const bp = bpOf(id); if (!bp) return '';
      const roles = bayRoles(bp), art = lineArt(id), on = pk && pk.bp === id, isGoal = !!goal && goal.id === id, purpose = (words().purpose || {})[id] || '';
      const tip = (isGoal ? '“' + goal.quote + '” — ' + goal.why + '\n' : '') + (purpose ? purpose.charAt(0).toUpperCase() + purpose.slice(1) + '.' : plainName(id));
      // (org D2 polish) the stat names the line's shape, not only its count: a SPLITTER's two steps work side by side, so the goal
      // tile no longer reads '2 steps' like Research + write while its picture draws two parallel bays
      const shape = bp.props.some(p => p.t === 'loop') ? ' · reviewed' : bp.props.some(p => p.t === 'splitter') ? ' · side by side' : '';
      // (org g7 D2, final round) the shelf claims a goal only by NAMING it: the Commander's own words (their dossier goal) ride the
      // heading, so FOR YOUR GOAL never reads as a match for the still-empty 'What should it make?' box above it
      return (isGoal ? '<div class="wfw-tgroup wfw-goalhd" data-tip="Your own words: the goal you told the station. This ready-made workflow has its shape.">FOR YOUR GOAL <span class="wfw-goalq">“' + esc(goal.quote) + '”</span></div>' : '')
        + '<button type="button" class="wfw-tile' + (on ? ' on' : '') + (isGoal ? ' wfw-goal' : '') + '" data-starter="' + esc(id) + '" aria-pressed="' + !!on + '" data-tip="' + esc(tip) + '">'
        + '<span class="wfw-tart">' + (art ? '<img alt="" src="' + art + '">' : '') + '</span><b>' + esc(plainName(id)) + '</b><span class="wfw-tstat">' + roles.length + ' step' + (roles.length === 1 ? '' : 's') + shape + '</span></button>'
        // the four starters under the goal tile get the shelf's second heading, so FOR YOUR GOAL heads only its own tile
        + (isGoal ? '<div class="wfw-tgroup">COMMON WORKFLOWS</div>' : '');
    }).join('');
    let h = '<header class="wfw-head">' + (first ? '' : '<button type="button" class="bb sm" data-act="back">‹ ALL WORKFLOWS</button>')
      + '<h2 class="wfw-title">' + (first ? 'Make your first workflow' : 'New workflow') + '</h2>'
      + (S.more ? '<span class="wfw-grow"></span><button type="button" class="bb sm" data-act="simple"' + (dr?.state === 'asking' ? ' disabled' : '') + '>‹ ONE AGENT</button>' : '') + '</header>'
      + (first ? '<p class="wfw-lead">A workflow is a line of agents. Send it a job and each agent does one step.</p>' : '')
      + '<section class="wfw-sec"><h3>What should it make?</h3>'
      + '<textarea id="wfw-describe" class="wfw-field" rows="2" maxlength="600" placeholder="e.g. a weekly digest of AI news for my newsletter">' + esc(S.draft.describe || '') + '</textarea>'
      + '<div class="wf-row"><button type="button" class="bb refit-primary" data-act="draft"' + (dr && dr.state === 'asking' ? ' disabled' : '') + '>' + (dr && dr.state === 'asking' ? 'SETTING IT UP…' : '✦ SET IT UP FOR ME') + '</button>'
      + '<span class="wfw-note">One short model call picks one of ' + catalogLines().length + ' ready-made workflows and writes its steps.</span></div>'   // (org D11) this page's word, workflows; (org D5 polish) short enough for one line
      + (dr && dr.state === 'error' ? '<p class="wfw-bad">✕ ' + esc(dr.error) + '</p>' : '')
      + '</section>'
      + '<section class="wfw-sec"><h3>Or pick one</h3><div class="wfw-tiles">' + tiles + '</div>'
      + '<div class="wf-row"><button type="button" class="wf-link" data-act="more">More ready-made workflows are in the Build Library ›</button></div></section>';
    if (pk) h += pickedHTML(pk);
    return h;
  }
  function pickedHTML(pk) {
    const bp = bpOf(pk.bp), roles = bayRoles(bp), crew = roster();
    const one = crew.length === 1;
    const stepRows = roles.map((role, i) => {
      const cur = pk.agents[i] || '';
      return '<div class="wfw-pstep"><span class="wfw-pn">' + (i + 1) + ' · ' + esc(role) + '</span>'
        + (crew.length ? '<span class="wfw-agents">' + crew.map(a => '<button type="button" class="wfw-agent' + (a.id === cur ? ' on' : '') + '" data-pick-agent="' + i + '" data-aid="' + esc(a.id) + '" aria-pressed="' + (a.id === cur) + '">'
          + thumb(a.id, 26, 32, 'wfw-av') + '<span>' + esc(String(a.name || a.id).toUpperCase()) + '</span></button>').join('') + '</span>'
          : '<span class="wfw-bad">No agents yet — recruit one from CREW first.</span>')
        + (pk.briefs[role] && pk.briefs[role].does ? '<details class="wf-more wfw-pdoes"><summary>What it does</summary><div class="wf-io">' + esc(pk.briefs[role].does) + '</div></details>' : '')
        + '</div>';
    }).join('');
    return '<section class="wfw-sec wfw-picked" id="wfw-picked"><h3>' + esc(plainName(pk.bp)) + (pk.drafted ? ' <span class="wf-tag">SET UP FOR YOU</span>' : '') + '</h3>'
      + (pk.drafted && pk.usd ? '<p class="wfw-note">Set up by ' + esc(pk.model || 'the station’s model') + ' · ' + usd(pk.usd) + '. Nothing is on the floor until you press CREATE.</p>' : '')
      + '<label class="wfw-k" for="wfw-name">Name</label><input id="wfw-name" class="wfw-field" type="text" maxlength="40" value="' + esc(S.draft.name != null ? S.draft.name : pk.name) + '">'
      + '<div class="wfw-k">Who does each step?' + (one ? ' <span class="wfw-note">— one agent can do every step</span>' : '') + '</div>'
      + stepRows
      + (crew.length > 1 && roles.length > 1 ? '<div class="wf-row"><span class="wfw-note">One agent can do every step:</span>' + crew.slice(0, 4).map(a => '<button type="button" class="bb sm" data-pick-all="' + esc(a.id) + '">GIVE ' + esc(String(a.name || a.id).toUpperCase()) + ' EVERY STEP</button>').join('') + '</div>' : '')
      + (S.made && S.made.error ? '<p class="wfw-bad">✕ ' + esc(S.made.error) + ' Clear some space in Build Mode, then press CREATE again.</p><div class="wf-row"><button type="button" class="bb" data-act="more">OPEN BUILD MODE</button></div>' : '')
      + '<div class="wf-row"><button type="button" class="bb refit-primary" data-act="create"' + (crew.length ? '' : ' disabled') + '>✓ CREATE WORKFLOW</button><span class="wfw-note">It is placed on your floor, ready for jobs.</span></div></section>';
  }

  /* ONE WORKFLOW: its line (the floor's own machines), then — setup, the job box, the job riding, or the job's result */
  function machineArt(t, aid) {
    const still = t => (B() && B().machineStill) ? B().machineStill(t, t === 'desk' || t === 'desk2') : '';
    const u = still(t); return '<span class="wf-nart">' + (u ? '<img class="wf-mthumb" alt="" src="' + u + '">' : '') + (aid ? thumb(aid, 28, 36, 'wf-nthumb') : '') + '</span>';
  }
  function mapHTML(l, workingId) {
    const art = machineArt, preset = guidance(l);
    const join = '<span class="wf-belt"><span class="rail"></span></span>';
    const tiles = ['<span class="wf-node" data-tip="INBOX: you send jobs in here.">' + art('intake') + '<span class="wf-nname">INBOX</span><span class="wf-nmeta">' + esc(preset ? preset.input : 'jobs go in') + '</span><span class="dot ok"></span></span>'];
    for (const s of l.steps) {
      const okay = !!s.agentId && s.desk, task = agentFirst(s) ? '' : s.label || s.role;
      const title = task || (s.agentId ? NAME(s.agentId) : 'STEP ' + s.n);
      const caption = !s.agentId ? 'needs an agent' : !s.desk ? 'needs a desk' : task ? NAME(s.agentId) : 'Workstation';
      tiles.push('<button type="button" class="wf-node' + (S.step === s.id ? ' sel' : '') + (workingId === s.id ? ' working' : '') + '" data-step="' + esc(s.id) + '" aria-pressed="' + (S.step === s.id) + '" data-tip="' + esc('Step ' + s.n + (task ? ' · ' + task : '') + (s.agentId ? ' · ' + NAME(s.agentId) : '') + (s.brief ? ': ' + (preset ? preset.task : s.brief).slice(0, 220) : '')) + '">'
        + '<span class="wf-nbadge' + (okay ? ' ok' : '') + '">' + s.n + '</span>' + art(s.workstation ? s.workstation.t : 'bay', s.agentId)
        + '<span class="wf-nname">' + esc(title) + '</span><span class="wf-nmeta' + (okay ? '' : ' warn') + '">' + esc(caption) + '</span><span class="dot' + (okay ? ' ok' : '') + '"></span></button>');
    }
    tiles.push('<span class="wf-node" data-tip="OUTBOX: the finished result lands here.">' + art('outbox') + '<span class="wf-nname">OUTBOX</span><span class="wf-nmeta">' + esc((l.sendNames || []).length ? 'sends on to ' + l.sendNames.join(' / ') : preset ? preset.output : 'results out') + '</span><span class="dot ok"></span></span>');
    return '<div class="wfw-mapwrap"><div class="wf-strip wfw-map' + (l.ready.ready ? ' live' : '') + '">' + tiles.join(join) + '</div></div>';
  }
  // a step, opened: who does it (one click changes it) and what it does (edited in the full editor)
  // Which starts leave this step without the web, in the words Build's step card uses (equipmenthelp.js webGaps). '' = none of its own.
  function webNote(l, s) {
    const read = typeof World !== 'undefined' && World.startFacts?.(), st = stationOf(), agent = roster().find(a => a.id === s.agentId);
    if (!read || !st || !agent || !l?.flow || typeof EquipmentHelp === 'undefined') return '';
    const starts = W().lineStarts(l.flow, { lt: read.lt, lineKey: l.key, cron: read.cron, chans: read.chans, agents: roster() });
    return EquipmentHelp.stepWeb({ station: st, step: s, agent, agentName: NAME(agent.id), flow: l.flow, starts,
      rules: (read.lt?.triggers || []).filter(t => t.lineId === l.key).length, fed: !!l.senderNames?.length, prop: id => st.propById(id) });
  }
  const webHTML = (l, s) => (t => t ? '<p class="wfw-note">' + esc(t) + '</p>' : '')(webNote(l, s));
  function stepHTML(l, s) {
    const crew = roster();
    // a workflow made in Work keeps its steps there: this box reads them, and EDIT WORKFLOW opens the step in Work
    if (l.route) return '<section class="wfw-sec wfw-stepbox"><h3>Step ' + s.n + ' · ' + esc(s.agentId ? NAME(s.agentId) : s.label || s.role || 'Workstation') + '</h3>'
      + '<div class="wfw-k">What it does</div><div class="wf-io wfw-does">' + esc(s.brief) + '</div>' + webHTML(l, s)
      + (testCopy(l) ? '' : '<div class="wf-row"><button type="button" class="wf-link" data-act="edit">Edit workflow</button></div>') + '</section>';
    return '<section class="wfw-sec wfw-stepbox"><h3>Step ' + s.n + ' · ' + esc(agentFirst(s) ? NAME(s.agentId) : s.label || s.role || 'Workstation') + '</h3>'
      + '<div class="wfw-k">Who does it?</div><div class="wfw-agents">' + crew.map(a => '<button type="button" class="wfw-agent' + (a.id === s.agentId ? ' on' : '') + '" data-assign="' + esc(s.id) + '" data-aid="' + esc(a.id) + '" aria-pressed="' + (a.id === s.agentId) + '">'
        + thumb(a.id, 26, 32, 'wfw-av') + '<span>' + esc(String(a.name || a.id).toUpperCase()) + '</span></button>').join('') + '</div>'
      + (s.agentId && !s.desk ? '<div class="wf-row"><span class="wfw-bad">' + esc(NAME(s.agentId)) + ' needs a desk to work this step.</span><button type="button" class="bb sm refit-primary" data-desk="' + esc(s.id) + '">⊕ GIVE ' + esc(NAME(s.agentId)) + ' A DESK</button></div>' : '')
      + (l.single ? '<label for="wfw-task">Instructions for every job on this conveyor</label>'
        + '<textarea class="wfw-field" id="wfw-task" rows="4" maxlength="2000">' + esc(s.brief) + '</textarea>'
        + '<div class="wf-row"><button class="bb refit-primary" data-act="save-task">SAVE INSTRUCTIONS</button><button class="bb" data-act="operator">BACK TO INBOX</button></div>'
        : '<div class="wfw-k">What it does</div><div class="wf-io wfw-does">' + esc(s.brief || '(no instructions — it does what the job asks)') + '</div>'
        + '<div class="wf-row"><button type="button" class="wf-link" data-act="edit">Edit workflow</button></div>') + webHTML(l, s) + '</section>';
  }
  function setupHTML(l) {
    const crew = roster(), items = [];
    const missing = l.steps.filter(s => !s.agentId);
    for (const s of missing) items.push('<div class="wfw-fixrow"><div class="wfw-fixh">Who does step ' + s.n + ((s.label || s.role) ? ' · ' + esc(s.label || s.role) : '') + '?</div><div class="wfw-agents">'
      + (crew.length ? crew.map(a => '<button type="button" class="wfw-agent" data-assign="' + esc(s.id) + '" data-aid="' + esc(a.id) + '">' + thumb(a.id, 26, 32, 'wfw-av') + '<span>' + esc(String(a.name || a.id).toUpperCase()) + '</span></button>').join('')
        : '<span class="wfw-bad">No agents yet — recruit one from CREW first.</span>') + '</div></div>');
    for (const s of l.steps.filter(s => s.agentId && !s.desk)) items.push('<div class="wfw-fixrow"><div class="wfw-fixh">' + esc(NAME(s.agentId)) + ' needs a desk to work step ' + s.n + '.</div><div class="wf-row"><button type="button" class="bb sm refit-primary" data-desk="' + esc(s.id) + '">⊕ GIVE ' + esc(NAME(s.agentId)) + ' A DESK</button></div></div>');
    const handled = /needs an agent|needs a desk/;
    for (const b of l.ready.blocking.filter(b => !handled.test(b.what))) items.push('<div class="wfw-fixrow"><div class="wfw-fixh">' + esc(b.what.charAt(0).toUpperCase() + b.what.slice(1)) + '</div><div class="wf-row"><button type="button" class="bb sm" data-act="edit">FIX IT IN THE EDITOR</button></div></div>');
    return '<section class="wfw-sec wfw-setup"><h3>Finish setting it up</h3><p class="wfw-note">' + (l.ready.blocking.length === 1 ? 'One thing' : l.ready.blocking.length + ' things') + ' before it can take a job:</p>'
      + (missing.length > 1 && crew.length ? '<div class="wf-row">' + crew.slice(0, 4).map(a => '<button type="button" class="bb sm" data-assign-all="' + esc(a.id) + '">GIVE ' + esc(String(a.name || a.id).toUpperCase()) + ' EVERY STEP</button>').join('') + '</div>' : '')
      + items.join('') + '</section>';
  }
  function jobRows(l) {
    // a job waiting for you is pinned above the newest eight (line-hold lane): however many jobs followed it, it is one press from APPROVE / SEND BACK / STOP
    const all = jobsOf(l.key), rows = all.filter(isHeld).concat(all.filter(j => !isHeld(j)).slice(0, 8));
    if (S.jobsErr && !rows.length) return '<p class="wfw-note">The job history could not be read — is the station running?</p>';
    if (!rows.length) return '<p class="wfw-note">No recorded jobs on this line yet.</p>';
    return jobTable(rows);
  }
  const jobAsked = j => { const h = j.from && !j.handedIn && P() && P().parseHandoffInput ? P().parseHandoffInput(j.text) : null; return h && h.original ? h.original : String(j.text || ''); };
  // What a job took and what it cost, in the words of its own page. A refusal counted on one record spans the refusals, not a run.
  const jobTook = j => j.endedAt && j.startedAt && !(j.repeats > 1) ? secs(j.endedAt - j.startedAt) : '';
  const jobCost = j => j.usd || RunOutcome.billOf(j.runs || []) ? RunOutcome.costWords(j.runs || '', j.usd, usd) : '';
  function jobTable(rows) {
    // the one word a job has in every list (runoutcome.js jobLook), as this table's chip
    const MARK = { delivered: '✓ ', problem: '⚠ ', 'waiting for you': '⏸ ' }, TONE = { ok: ' ok', run: ' run', warn: ' warn' };
    const mark = (word, tone, more) => '<span class="wfw-st' + (TONE[tone] || '') + '">' + esc((MARK[word] || '') + word.toUpperCase() + (more || '')) + '</span>';
    // a handed-on job reads as FROM LINE A · the job (its text is the job as it first arrived); a standing refusal says ×N
    // (an older record held the hand-off frame as its text: read the job back out of it)
    const said = j => (j.from ? 'FROM ' + lineWord(j.from) + ' · ' : '') + jobAsked(j).replace(/\s+/g, ' ');
    // a job HELD at a reviewer's gate waits for a person (line-hold lane): not a problem and not delivered — the chip says whose move it is
    const markOf = j => {
      const look = RunOutcome.jobLook(j, typeof WorkHome !== 'undefined' && WorkHome.checkpointStatus(j) === 'pending');
      return demoResult(j) ? mark('offline example', 'warn') : mark(look.word, look.tone, j.repeats > 1 ? ' ×' + j.repeats : '');
    };
    return '<div class="wfw-jobs">' + rows.map(j => '<button type="button" class="wfw-jobrow" data-job="' + esc(j.id) + '">' + markOf(j) + '<span class="wfw-jtext">' + esc(said(j).slice(0, 120) || '(no text)') + '</span><span class="wfw-jmeta">' + esc(ago(j.startedAt) + (j.usd ? ' · ' + RunOutcome.costWords(j.runs || '', j.usd, usd) : '')) + '</span></button>').join('') + '</div>';
  }
  // The single Inbox is both the run and the schedule editor. Only a live,
  // uniquely routed entry can arm a job. Keep the target fixed through async reads.
  const demoStation = () => typeof Topbar !== 'undefined' && Topbar.sampleStation ? Topbar.sampleStation() :
    typeof window !== 'undefined' && ['starnet/offline-workstation-demo', 'test/model'].includes(window.__STARNET_DEV__?.model);
  const demoExample = 'Write a welcome email for Jo at Sunrise Bakery.';
  const canDemo = text => /\betsy\b|welcome (?:email|jo)|invite jo|sunrise bakery|meadow (?:flowers|florist)/i.test(text);
  const demoNote = 'Offline preview · Only sample jobs can run.';
  const demoResult = j => demoStation() && j?.status === 'delivered';
  // Equipment follows the actual desk, which may be in a different room from
  // the conveyor. A suggestion never changes permissions or dispatches a job.
  const webRequest = text => /\b(news|latest|today['’]s|live data|search the web|brows(?:e|er|ing)|look up|online|current events|current prices|web search|headlines|internet)\b|https?:\/\//i.test(text);
  // The host projects web access for workflow runs. A physical dish at an
  // agent's desk is neither required nor evidence of effective permissions.
  function wireWeb(l, field, box) {
    if (!l?.steps?.length || demoStation()) return;
    const update = () => {
      box.hidden = !webRequest(field.value + ' ' + l.steps[0].brief);
      if (!box.hidden) box.querySelector('span').textContent = 'Web use follows each agent’s permissions.';
    };
    field.addEventListener('input', update);
    update();
  }
  // A reply reaching an Outbox is not proof of research. Only the exact
  // run's trace can say which tools succeeded. Never infer that from prose.
  const saveInterrupted = job => RunOutcome.saveInterrupted(job);
  function runEvidence(row) {
    const trace = row.toolTrace || [];
    // web_fetch can finish successfully with a refusal, and web_search with no hits.
    // Count only returned results and pages. Never turn a site refusal into a source.
    const names = [], canon = name => String(name || '').replace(/_/g, '.');
    // Older builds recorded error pages as successful reads. A new read
    // with its own 2xx receipt can also prove recovery on a different tab.
    let web = false, attempted = false, blocked = false;
    for (const t of trace) {
      const name = canon(t.name);
      const ok = t.ok === true && !t.isError;
      if (['web.search','web.fetch','browser.navigate','browser.get.text'].includes(name)) attempted = true;
      if (name === 'browser.navigate') {
        if (!ok || /verification wall|failed|\b(?:[1345]\d\d|20[45])\b/i.test(t.summary || '')) blocked = true;
        else if (/^navigated 2\d\d$/i.test(t.summary || '')) blocked = false;
        if (blocked) continue;
      }
      if (!ok) continue;
      if (name === 'web.search' || name === 'web.fetch') {
        if (!(name === 'web.search' ? /^[1-9]\d* result/i : /^[1-9]\d* chars/i).test(t.summary || '')) continue;
        web = true;
      }
      // Navigation alone, including HTTP 200, is not a successful read.
      if (name === 'browser.get.text') {
        const receipt = /^read [1-9]\d* chars( \(HTTP 2\d\d\))?$/i.exec(t.summary || '');
        if (!receipt || (blocked && !receipt[1])) continue;
        web = true;
      }
      names.push(t.name);
    }
    if (!attempted && row.toolsOk === 0 && !row.artifacts?.length && !names.length) return 'text';
    const otherWork = !!row.artifacts?.length || names.some(n => !/^(?:web|browser|tool)[_.]/.test(n));
    return { web, attempted, otherWork, label: names.length ? (typeof ToolWords !== 'undefined' ? ToolWords.tally(names) : names.join(', ')) : '' };
  }
  function readEvidence(job) {
    if ((job.status !== 'delivered' && !saveInterrupted(job)) || job.runs?.length !== 1 || demoStation()) return;
    const run = job.runs[0];
    if (!run.runId || !run.agentId) return;
    getJSON('/api/runs?agent=' + encodeURIComponent(run.agentId) + '&runId=' + encodeURIComponent(run.runId))
      .then(({ status, j }) => {
        const row = status === 200 && j?.runs?.find(r => r.runId === run.runId && r.agentId === run.agentId &&
          r.dockId === run.dockId && r.lineId === job.line);
        if (!row || S.job?.id !== job.id) return;
        S.proof[job.id] = runEvidence(row);
        schedule();
      }, () => {});
  }
  const boxTarget = l => {
    if ((teamBox(l) || (l && strip?.attached(l.key))) && l.ready.ready && !l.sends.length && !l.loops && l.steps.length > 1 &&
        W()?.entryDocksOf(l.flow)?.length === 1 && W().entryDocksOf(l.flow)[0] === l.steps[0].id) {
      return { key: l.key, dock: l.steps[0].id, agent: l.steps[0].agentId, team: CrewJob.signature(l) };
    }
    if (!l?.ready?.ready || !l.single || l.steps.length !== 1 || l.sends?.length) return null;
    const s = l.steps[0];
    if (!s.agentId || W()?.entryDocksOf(l.flow)?.[0] !== s.id) return null;
    return { key: l.key, intake: l.intakeId, dock: s.id, agent: s.agentId, outbox: l.outbox, brief: s.brief, hands: s.hands };
  };
  const sameTarget = (a, b) => !!a && !!b && Object.keys(a).every(k => a[k] === b[k]);
  const scheduleAPI = (p, method, data) => method ? postJSON(p, data) : getJSON(p);
  // Suggest a wall clock only for an explicit, single cadence at the end
  // of the request. This never dispatches, rewrites text, or saves a timer.
  function suggestedTime(text) {
    if (typeof CronHuman === 'undefined' || !CronHuman.build) return '';
    const m = typeof RepeatWork !== 'undefined' && RepeatWork.requestTiming?.(text);
    if (!m) return '';
    const day = (m[1] || m[0]).toLowerCase();
    const i = CronHuman.DAY_NAMES.findIndex(n => n.toLowerCase() === day);
    const days = i >= 0 ? [i] : day.startsWith('weekday') ? [1, 2, 3, 4, 5] : [];
    const hour = m[2] ? +m[2] % 12 + (m[4].toLowerCase() === 'pm' ? 12 : 0) : 9;
    return CronHuman.build({ mode: days.length ? 'weekly' : 'daily', days, hour, minute: +(m[3] || 0) });
  }
  function beginSchedule(l, fromResult, time) {
    const target = boxTarget(l), source = fromResult && scheduleSource(l, S.job);
    if (!target || (fromResult && !source)) return notify('The assignment changed. Check this Inbox again.', 'warn');
    if (S.when?.saving) return;
    const w = S.when = { target, value: '', from: source ? S.job.id : null,
      text: source ? source.text : S.draft['job:' + l.key] || '', tz: Intl.DateTimeFormat().resolvedOptions().timeZone };
    w.value = time || suggestedTime(w.text);
    S.step = null; S.msg = null; S.scrollTo = '.wfw-inbox'; paint();
    if (!w.text) focusIn('#wfw-job');
    checkSchedules(w);
  }
  function ownsClock(w) {
    return w.setup ? S.view === 'repeat' && S.repeat?.clock === w && !!S.repeat.plan : S.when === w;
  }
  function checkSchedules(w) {
    getJSON('/api/cron').then(({ status, j }) => {
      if (!ownsClock(w)) return;
      if (status !== 200 || !Array.isArray(j?.jobs) || j.degraded) throw Error('unavailable');
      w.cron = j; updateClock(w);
    }).catch(() => { w.error = 'Could not check scheduling. Try again in a moment.'; updateClock(w); });
  }
  function armNote(c) {
    if (!c) return 'Checking schedules…';
    if (c.halted) return 'Emergency stop is on. Saving keeps schedules stopped.';
    if (c.enabled) return '';
    if (c.armSet) return 'Scheduling is off. Saving keeps it off until you enable it in Schedules.';
    return c.jobs?.length ? 'Saving turns on scheduling for this station, including other saved schedules.'
      : 'Saving turns on scheduling for this station.';
  }
  function updateClock(w) {
    if (!ownsClock(w) || !alive()) return;
    const card = body.querySelector('[data-clock]');
    if (!card) return;
    const note = card.querySelector('[data-clock-note]');
    note.textContent = w.error || (demoStation() ? 'Preview only. Connect a model in a regular station to save.' : armNote(w.cron));
    note.classList.toggle('wfw-bad', !!w.error);
    card.querySelector('[data-act="save-time"]').disabled = !w.cron || !w.valid || !!w.saving || demoStation() || !!w.stale;
  }
  function mountClock(w, card) {
    // An empty weekly selection and partial custom text cannot be rebuilt
    // from a cron string. Keep the real controls through floor refreshes.
    if (w.clock && w.clock.querySelector('fieldset').disabled === !!w.saving) {
      card.replaceWith(w.clock);
      updateClock(w);
      return;
    }
    w.clock = card;
    const input = card.querySelector('#wfw-time'), preview = card.querySelector('[data-next]');
    let timer;
    const change = () => {
      clearTimeout(timer);
      const v = input.value.trim();
      w.value = v; w.valid = false; updateClock(w);
      preview.textContent = v ? 'Checking the next run…' : 'Choose a time.';
      if (!v) return;
      timer = setTimeout(async () => {
        if (!ownsClock(w) || !card.isConnected) return;
        const { status, j } = await postJSON('/api/cron/preview', { schedule: v, tz: w.tz }).catch(() => ({}));
        if (!ownsClock(w) || !card.isConnected || input.value.trim() !== v) return;
        w.valid = !!(status === 200 && j?.ok && (j.localNext?.[0] || j.next?.[0]));
        preview.textContent = w.valid ? 'Next run · ' + (j.localNext?.[0] || new Date(j.next[0]).toLocaleString()) : j?.error || 'Could not verify that time.';
        updateClock(w);
      }, 220);
    };
    const initial = w.value;
    input.addEventListener('input', change);
    const picker = SchedPicker.mount(card.querySelector('.rt-when'), { onChange: () => sfx('click') });
    if (initial && initial !== input.value) picker.set(initial);
    change();
  }
  async function saveTime(w) {
    if (!w || w !== S.when || w.saving || !w.cron || !w.valid || demoStation() || w.stale) return;
    const prompt = w.text.trim(), schedule = w.value, { target, tz } = w;
    if (!prompt) { w.error = 'Write the job first.'; updateClock(w); focusIn('#wfw-job'); return; }
    const name = prompt.replace(/\s+/g, ' ').slice(0, 64);
    const request = { prompt, schedule, tz, agentId: target.agent, dockId: target.dock, name, meta: { autoName: name } };   // shown under the workflow's name (sidecar/workflow-edit.js shownNames)
    w.saving = true; w.error = ''; paint();
    const refuse = msg => { w.saving = false; w.error = msg; if (S.when === w) paint(); else notify(msg, 'warn'); };
    const gate = await planGate();
    const l = lineOf(floor(), target.key);
    if (gate?.refuse) return refuse(gate.refuse);
    if (S.when !== w || (S.view !== 'line' && S.view !== 'strip') || S.line !== target.key || !sameTarget(target, boxTarget(l)) ||
        (w.from && (w.from !== S.job?.id || !scheduleSource(l, S.job)))) {
      w.stale = true;
      return refuse('The workflow changed. Reopen its Inbox before saving.');
    }
    const result = await WorkflowPanel.saveLineSchedule(scheduleAPI, request);
    if (result.error) return refuse(result.error);
    const { saved, cur } = result;
    const off = !saved.enabled || !cur.enabled || cur.halted;
    const raw = saved.scheduleDisplay || schedule;
    const timing = typeof CronHuman !== 'undefined' && CronHuman.describeDisplay ? CronHuman.describeDisplay(raw, { tz }) || raw : raw;
    const summary = scheduleSummary(saved, timing);
    const text = saved.state === 'completed' ? 'The scheduled run finished. Open Work → Results.'
      : off ? 'Schedule saved and paused. Open Schedules to resume.'
      : (summary ? 'Scheduled · ' + summary : 'Scheduled for ' + NAME(target.agent) + ' · ' + timing) +
        (w.strip ? '' : ' · Results go to this Outbox.');
    w.saving = false;
    if (w === S.when) {
      S.when = null; S.review = null;
      if ((S.view === 'line' || S.view === 'strip') && S.line === target.key) {
        S.job = null; S.msg = { text, bad: !!off };
        if (!w.strip && !w.from && S.draft['job:' + target.key] === w.text) delete S.draft['job:' + target.key];
      } else notify(text);
    } else notify(text);
    pollStarts(); paint();
  }
  function clockHTML(w) {
    const action = w.setup ? 'data-repeat-action="place" data-timed="yes"' : '';
    const label = w.setup ? webRequest(w.text) ? 'ADD &amp; CHECK WEB ACCESS' : 'ADD &amp; SCHEDULE' : w.saving ? 'Saving…' : 'Save schedule';
    const cancel = w.setup ? 'data-repeat-action="cancel"' : 'data-act="cancel-time"';
    return '<div data-clock><fieldset' + (w.saving ? ' disabled' : '') + '><legend>When should it run?</legend>'
      + '<div class="rt-when">' + SchedPicker.html({ inputId: 'wfw-time', compact: true, inbox: true }) + '</div>'
      + '<div data-next role="status"></div><div data-clock-note role="status"></div>'
      + '<div class="wf-row"><button class="bb refit-primary" type="button" data-act="save-time" ' + action + ' disabled>' + label + '</button>'
      + '<button class="bb" type="button" ' + cancel + '>' + (w.setup ? 'CANCEL' : 'Cancel') + '</button></div></fieldset></div>';
  }
  function operatorHTML(s, task) {
    const options = roster().map(a => '<button type="button" class="wfw-agent' + (a.id === s.agentId ? ' on' : '') +
      '" data-choose="' + esc(a.id) + '" aria-pressed="' + (a.id === s.agentId) + '">' +
      thumb(a.id, 26, 32, 'wfw-av') + '<span>' + esc(String(a.name || a.id).toUpperCase()) + '</span></button>').join('');
    return '<section class="wfw-sec wfw-operator-edit">'
      + '<label for="wfw-task">Instructions for every job</label>'
      + '<textarea class="wfw-field" id="wfw-task" rows="3" maxlength="2000">' + esc(task) + '</textarea>'
      + (s.brief.trim() !== task ? '<span class="wfw-note">The saved style example stays attached.</span>' : '')
      + '<div class="wf-row"><button type="button" class="bb refit-primary" data-act="save-task">SAVE INSTRUCTIONS</button>'
      + '<button type="button" class="bb" data-act="operator">BACK TO INBOX</button></div>'
      + '<div id="wfw-worker-label">Who handles this conveyor?</div>'
      + '<div role="group" aria-labelledby="wfw-worker-label" class="wfw-agents" id="wfw-worker" data-owner="' + esc(s.agentId) + '">' + options + '</div>'
      + '<div class="wfw-bad" data-reassign role="status" hidden></div>'
      + '<div class="wf-row"><button type="button" class="bb" data-act="change-agent" hidden>CHANGE AGENT</button></div></section>';
  }
  function inboxHTML(l) {
    const s = l.steps[0], who = NAME(s.agentId), w = S.when?.target.key === l.key ? S.when : null;
    const text = w ? w.text : S.draft['job:' + l.key] || '';
    const preset = guidance(l), savedTask = typeof RepeatWork !== 'undefined' && RepeatWork.savedTask ? RepeatWork.savedTask(l) : s.brief;
    const task = typeof RepeatWork !== 'undefined' && savedTask === RepeatWork.inboxTask && s.brief === savedTask ? '' : savedTask;
    const busy = !!(runningJob() || S.out), changed = w && !sameTarget(w.target, boxTarget(l));
    const starts = !w && startsText(l);
    const canTime = boxTarget(l) && typeof SchedPicker !== 'undefined';
    const message = S.msg ? '<p role="status" class="' + (S.msg.bad ? 'wfw-bad' : 'wfw-okline') + '">' + esc(S.msg.text) + '</p>' : '';
    const agent = thumb(s.agentId, 26, 32, 'wfw-av');
    const label = l.name === who + ' Inbox' ? '' : l.name;
    const heading = '<header class="wfw-head">' + agent
      + (w ? '<strong>' + esc(who) + '</strong>' : '<button type="button" class="wf-link wfw-operator" data-act="operator" aria-expanded="' +
        (S.step === s.id) + '" aria-label="' + esc(who) + ' · Change agent or instructions">' + esc(who) + ' ▾</button>')
      + (S.port === l.key ? '' : '<span class="wfw-k">INBOX</span>') + '<span class="wfw-line-name">' + esc(label) + '</span>'
      + (!w ? '<button type="button" class="wf-link" data-act="home">‹ Work</button>' : '') + '</header>';
    if (changed) return heading + '<p class="wfw-bad">The assignment changed. Review it before saving.</p><button class="bb" data-act="cancel-time">BACK TO INBOX</button>';
    if (S.step === s.id && !w) return '<section class="wfw-inbox">' + heading + operatorHTML(s, savedTask) + webHTML(l, s) + '</section>';
    const prompt = text && text.trim() === task ? 'Your request' : preset && !text && preset.hint ? preset.hint : 'What should ' + who + ' do' + (w ? ' each time' : '') + '?';
    const example = demoStation() ? demoExample : preset?.sample;
    const name = demoStation() ? 'Load sample' : 'Use example';
    const hint = /\bnews\b/i.test(l.name) ? 'Find the latest news every weekday at 8:30 AM.' : preset?.sample || 'Type your request…';
    const recent = jobsOf(l.key);
    return '<section class="wfw-inbox">' + heading + message
      + '<div class="wfw-send"><label for="wfw-job">' + esc(prompt) + '</label>'
      + '<textarea id="wfw-job" class="wfw-field" rows="2" maxlength="2000" placeholder="' + esc(hint) + '"' + (w?.saving ? ' disabled' : '') + '>' + esc(text) + '</textarea>'
      + (task ? '<details class="wfw-task"><summary>Saved instructions <span' + (text.trim() === task ? ' hidden' : '') + '>' + esc(task) + '</span></summary><div>' + esc(task) + '</div>'
        + (w ? '' : '<button type="button" class="wf-link" data-act="operator">Edit instructions</button>'
          + (!preset ? ' <button type="button" class="wf-link" data-act="use-task"' + (text ? ' disabled' : '') + '>Use as request</button>' : '')) + '</details>' : '')
      + '<div class="wf-row wfw-web" hidden><span></span></div>'
      + (w ? clockHTML(w) : '<div class="wf-row wfw-send-keys"><button type="button" class="bb refit-primary" data-act="send"' + (busy || !text.trim() || (demoStation() && !canDemo(text)) ? ' disabled' : '') + '>' + (demoStation() ? '▶ RUN SAMPLE' : '▶ RUN NOW') + '</button>'
        + (canTime ? '<button type="button" class="bb" data-act="when">SCHEDULE</button>' : '')
        + (example ? '<button type="button" class="wf-link" data-act="sample"' + (text ? ' hidden' : '') + '>' + name + '</button>' : '') + '</div>')
      + (busy ? '<div class="wfw-note">Another job is running. You can send this one when it finishes.</div>' : '')
      + (demoStation() ? '' : '<div class="wfw-note">Each run may cost money.' + (l.sendNames?.length ? ' Work can continue to ' + esc(l.sendNames.join(' / ')) + ' at additional cost.' : '') + '</div>') + '</div>'
      + (w ? '' : '<div class="wfw-bottom">' + (starts && !/^by hand( only)?$/.test(starts) ? '<div class="wfw-timing">' + esc(starts.replace(/^by hand · /, '')) + '</div>' : '')
        + '<details class="wf-more"><summary>Outbox · ' + (recent.length ? 'Recent jobs' : 'Results appear here') + '</summary>' + jobRows(l) + '</details>'
        + '<details class="wf-more"><summary>Workflow settings</summary><div class="wf-row">'
        + '<button class="bb sm" data-act="operator">AGENT &amp; INSTRUCTIONS</button><button class="bb sm" data-act="edit">EDIT WORKFLOW</button>'
        + '<button class="bb sm" data-act="locate">SHOW ON FLOOR</button></div>' + mapHTML(l, null) + startsHTML(l) + '</details></div>') + '</section>';
  }
  const saidHTML = () => S.msg ? '<p class="' + (S.msg.bad ? 'wfw-bad' : 'wfw-okline') + '">' + (S.msg.bad ? '✕ ' : '') + esc(S.msg.text) + '</p>' : '';
  // A workflow made in Work takes its jobs in Work. With no job to show, this page keeps its records and the way there.
  function recordsHTML(l) {
    return '<section class="wfw-sec wfw-send">' + saidHTML() + '<div class="wf-row"><button type="button" class="bb refit-primary" data-act="newjob">Run…</button></div></section>'
      + '<section class="wfw-sec"><h3>Last jobs</h3>' + jobRows(l) + '</section>';
  }
  // a step test of unsaved changes runs on a copy: the copy is no workflow to edit or send jobs to
  const testCopy = l => !repeats(l) && S.job?.entry === 'steptest';
  function composeHTML(l) {
    // one job runs at a time (the station's rule): the one this window sent counts before the server's list shows it
    const busy = runningJob(l.key) || pending(l.key);
    const preset = guidance(l);
    const task = !preset && l.single && l.steps.length === 1 && agentFirst(l.steps[0]) &&
      typeof RepeatWork !== 'undefined' && RepeatWork.savedTask?.(l);
    const heading = preset?.sample || task ? 'What changes this time?' : preset && preset.kind !== 'brief' ? 'New ' + preset.input.toLowerCase() + ' for ' + NAME(l.steps[0].agentId) : 'Send a job';
    const help = preset ? '<div class="rw-help"><label for="wfw-job">' + esc(preset.hint.replace(/^e\.g\. /, 'For example, ')) + '</label>'
      + (preset.sample ? '<button type="button" class="bb sm" data-act="sample"' + (S.draft['job:' + l.key] ? ' disabled' : '') + '>USE EXAMPLE</button>' : '') + '</div>'
      : task ? '<div class="rw-reminder"><b>Saved task · </b>' + esc(task) + '</div>' : '';
    return '<section class="wfw-sec wfw-send"><h3>' + esc(heading) + (!task && l.single && l.name ? ' · ' + esc(l.name) : '') + '</h3>'
      + help + '<textarea id="wfw-job" class="wfw-field" rows="' + (preset || task ? 2 : 3) + '" maxlength="2000" aria-label="The job for this workflow" placeholder="' + esc(preset || task ? 'Add the details for this job…' : exampleJob(l)) + '">' + esc(S.draft['job:' + l.key] || '') + '</textarea>'
      + '<div class="wf-row"><button type="button" class="bb refit-primary" data-act="send"' + (busy ? ' disabled' : '') + '>▶ SEND A JOB</button>'
      + '<span class="wfw-note">' + (busy ? 'This workflow is running.' : 'Sending runs this job once and can cost money. The result comes back here, lands in this line’s OUTBOX and is also filed in FILES &amp; REVIEWS.' + ((l.sendNames || []).length ? ' Then it ' + (l.sendsAll ? 'rides on' : 'can ride on') + ' to ' + esc(l.sendNames.join(' / ')) + ' — its crew, at its cost.' : '')) + '</span></div>'
      + saidHTML() + '</section>' + startsHTML(l) + '<section class="wfw-sec"><h3>Last jobs</h3>' + jobRows(l) + '</section>';
  }
  /* WHAT STARTS IT (org P15, 2026-10-14): one read-only line — WorkflowLine.lineStarts over the server answers World's feed poll
     read (GET /api/cron, /api/routing/triggers, /api/channels/status): the same composition the Workflow panel, BUILD MODE's
     finish card and the lead's station.layout read, so the four never disagree. A schedule saved while scheduling is off is said
     as off, never as a start. ⊕ MAKE IT AUTOMATIC opens the ONE place starts are made (EDIT WORKFLOW › INBOX › Or start it
     automatically) — never a second trigger editor here; working folder and LINE BUDGET stay there too. */
  function startsText(l) {
    const read = (typeof World !== 'undefined' && World.startFacts) ? World.startFacts() : null;
    // a read that was tried and came back with nothing is UNREAD (every fact unknown), never 'checking…' forever
    const Wl = W(), facts = read || (S.startsPolled ? { chans: null, cron: null, lt: null } : null);
    if (!Wl || !Wl.lineStarts || !l.flow || !facts) return null;
    const human = d => { const tz = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) { return ''; } })();
      return (typeof CronHuman !== 'undefined' && CronHuman.describeDisplay) ? CronHuman.describeDisplay(d, { tz }) : String(d == null ? '' : d); };
    let st;
    try { st = Wl.lineStarts(l.flow, { lt: facts.lt, lineKey: l.key, cron: facts.cron, chans: facts.chans, agents: roster(), human }); } catch (e) { return null; }
    // another line's SEND TO starts this one too (the panel's '✓ FED — LINE A sends its finished work here'; BUILD's FED BY)
    const fed = (l.senderNames || []).map(n => 'when ' + n + ' sends its finished work');
    const auto = [].concat(st.schedules || [], (st.channels || []).map(c => 'when a ' + c + ' message arrives'), st.events || [], fed);
    // a schedule the E-STOP holds is named as the E-STOP (the /cron line and the Workflow panel say 'stopped (E-STOP)'), never as an OFF switch
    const offWhy = facts.cron && facts.cron.halted ? ' (stopped by E-STOP)' : ' (scheduling is off)';
    // …and a folder/webhook trigger or a channel the server holds back (E-STOP, the day cap, not connected) is a start, held, with its reason
    const off = (st.offSchedules || []).map(s => s + offWhy).concat(st.held || []);
    // World keeps a fact only once its endpoint has answered: a fact never read is UNKNOWN, so 'by hand only' would be a claim it can't prove
    const unread = [facts.cron ? '' : 'schedules', facts.chans ? '' : 'channels', facts.lt ? '' : 'event triggers'].filter(Boolean);
    const unknown = unread.length ? ' · ' + unread.join(', ').replace(/, ([^,]*)$/, ' and $1') + ' could not be read' : '';
    // its own schedule, switched off, is what it has: 'by hand only' would hide it (and archiving asks to remove it first)
    if (!auto.length && !off.length) return (st.pausedSchedules || []).length ? 'Schedule paused' + unknown : unknown ? 'by hand' + unknown : 'by hand only';
    return ['by hand'].concat(auto, off).join(' · ') + unknown;
  }
  function automatic(l) {
    sfx('click');
    if (!(B() && B().editLine && B().editLine(l.intakeId))) return false;
    if (typeof WorkflowPanel !== 'undefined' && WorkflowPanel.revealStarts) setTimeout(() => { try { WorkflowPanel.revealStarts(); } catch (e) { /* the editor is open on the INBOX either way */ } }, 0);
    return true;
  }
  function startsHTML(l) {
    const t = startsText(l);
    // a line that already has a start (on or off) is not offered MAKE IT AUTOMATIC beside it — the key says it changes the starts
    const started = !!t && t.split(' · ').slice(1).some(p => !/could not be read$/.test(p));
    // each start is an alternative, so the line SAYS 'or' ('by hand or every day at 9:00 AM' — a ' · ' read as 'by hand every day');
    // what could not be read stays a separate ' · ' note after them (startsText keeps its composed form for the panel and tests)
    const said = t == null ? 'checking…' : (parts => parts.filter(p => !/could not be read$/.test(p)).join(' or ')
      + parts.filter(p => /could not be read$/.test(p)).map(p => ' · ' + p).join(''))(t.split(' · '));
    return '<section class="wfw-sec wfw-starts"><div class="wf-row"><span class="wfw-k">STARTS:</span><span class="wfw-startsv">' + esc(said) + '</span>'
      + (started || /^Schedule paused/.test(t)
        ? '<button type="button" class="bb sm" data-act="automatic" data-tip="Open the INBOX to edit schedules, message rules, Gmail, folders or webhooks.">⊕ CHANGE STARTS</button>'
        : '<button type="button" class="bb sm" data-act="automatic" data-tip="Open the INBOX to add a schedule, channel message, Gmail, folder or webhook trigger.">⊕ MAKE IT AUTOMATIC</button>')
      + '</div></section>';
  }
  function runningHTML(l, rec) {
    const mine = !!S.out && S.out.line === l.key;
    const text = mine ? S.out.text : (rec && rec.text) || '';
    const now = liveNow(l);
    return '<section class="wfw-sec wfw-run"><h3>Job progress</h3><div class="wfw-you"><span class="wfw-k">You sent</span><div class="wfw-quote">' + esc(text) + '</div></div>'
      + '<p class="wfw-live" id="wfw-live" role="status">' + esc(now.text) + '</p>'
      + '<div class="wf-row"><button type="button" class="bb" data-act="stop"' + ((mine && (S.out.phase !== 'run' || S.out.stopping)) ? ' disabled' : '') + '>' + (mine && S.out.stopping ? 'STOPPING…' : '■ STOP') + '</button>'
      + '<button type="button" class="bb sm" data-act="locate" data-watching="true">WATCH ON FLOOR</button></div>'
      + '<span class="wfw-note">You can follow this job on the floor and return here for the result.</span></section>';
  }
  /* a job another line handed on, working right now (SEND TO): the job as it first arrived and where it came from — never "You
     sent", never the sample's STOP (it is not the sample: E-STOP stops it); this line can still be sent a job of its own */
  function handoffRunningHTML(l, rec) {
    return '<section class="wfw-sec wfw-run wfw-hrun"><h3>Working on a job from ' + esc(lineWord(rec.from)) + '</h3>'
      + '<p class="wfw-why wfw-from">' + esc(lineWord(rec.from)) + ' finished its part and sent its result on — this line’s crew is working on it now.'
      + (rec.from.jobId ? ' <button type="button" class="wf-link" data-job="' + esc(rec.from.jobId) + '">OPEN ITS JOB</button>' : '') + '</p>'
      + '<div class="wfw-you"><span class="wfw-k">The job</span><div class="wfw-quote">' + esc(rec.text || '') + '</div></div>'
      + '<p class="wfw-note">The result lands in this line’s OUTBOX and in its run history (••• in WORK). E-STOP stops it.</p></section>';
  }
  function scheduleSource(l, job) {
    if (!repeats(l)) return null;
    if (!l || !l.single || !l.ready?.ready || l.steps.length !== 1 || l.sends?.length || !job || demoResult(job) || job.line !== l.key ||
        job.status !== 'delivered' || !canResend(job) || job.unapproved || !job.text?.trim() || job.text.length > 2000) return null;
    const step = l.steps[0];
    if (!step.agentId || !job.runs?.some(r => r.dockId === step.id && r.agentId === step.agentId)) return null;
    return { key: l.key, intake: l.intakeId, dock: step.id, agent: step.agentId, text: job.text };
  }
  function resultHTML(l, job) {
    const st = stationOf(), runs = (job.runs || []).slice().reverse(), work = workOf(job.output), outcome = typeof demoResult === 'function' && demoResult(job) ? 'demo' : jobOutcome(job), ok = outcome === 'delivered';
    const fault = typeof saveInterrupted === 'function' && saveInterrupted(job);
    const evidence = (ok || fault) && l.single && S.proof?.[job.id], plain = evidence === 'text';
    const proof = plain ? 'text' : evidence?.label;
    const delivered = ok && (job.runs || [])[0], writer = ok && writerOf(job);
    // A workflow made in Work is changed in Work, where each step has Improve. Only a saved one can repeat a job (repeats()).
    const made = !!l.route, canRepeat = !made || l.route.row.mode === 'saved';
    const step = l.single && l.steps?.[0];
    const sameStep = step && step.id === delivered?.dockId && step.agentId === delivered?.agentId;
    const wantsWeb = typeof webRequest === 'function' && (webRequest(job.text) || (sameStep && webRequest(step.brief)));
    const webMiss = ok && l.single && !evidence?.web && (wantsWeb || (evidence?.attempted && !evidence.otherWork));
    // the TO REVIEW row this delivered run still waits on (ReturnStore's ledger) — none once it was rated, or if it was never folded
    const waitRow = writer && writer.runId && typeof ReturnStore !== 'undefined' && ReturnStore.pendingRows ? (ReturnStore.pendingRows().find(r => r && r.runId === writer.runId) || null) : null, waits = !!waitRow;
    // (a refusal counted on one record spans the refusals, not a run: no "took")
    const took = job.endedAt && job.startedAt && !(job.repeats > 1) ? secs(job.endedAt - job.startedAt) : '';
    const bad = runs.find(r => r.reason && !(typeof RunOutcome !== 'undefined' ? RunOutcome.ofRow(r).ok : r.reason === 'done'));   // (typed-outcomes) a cut-short step did not finish either
    // a hand-off the station REFUSED (SEND TO): the line above this says "it was not sent on", so the reason is shown bare — never
    // "not sent on: … — nothing was sent on" after it (wave 2 review, conveyor-backend-09)
    const wasRefused = !!(job.from && job.status === 'failed' && /^not sent on:/.test(String(job.error || '')));
    // a stored reason is a bare clause ("the station hit an internal fault and stopped this job"): the card says it as a sentence
    // (wave 2 repair — the stopped and failed branches opened their paragraph in lowercase)
    const sentence = (t, empty) => { t = String(t == null ? '' : typeof StripModel !== 'undefined' && StripModel.plainWhy ? StripModel.plainWhy(t) : t).trim().replace(/[.\s]+$/, ''); return t ? t.charAt(0).toUpperCase() + t.slice(1) + '.' : empty; };
    const refusedWhy = () => sentence(String(job.error).replace(/^not sent on:\s*/, ''), 'Nothing ran.');
    // review r8: a step someone stopped ('cancelled') and one that asked a question ('clarifying') each say so — they printed the raw word
    const END ={ empty: 'gave no final answer', error: 'hit an error', max_iters: 'ran out of turns', budget: 'hit the spending cap', refusal: 'refused the work', interrupted: 'was interrupted', stopped: 'was stopped', cancelled: 'was stopped', clarifying: 'asked a question' };
    // a step that did not succeed is drawn in the warn tone — except a stop, which is no problem (review r8: a stopped step's chip read warn)
    const stepWarn = r => { const o = typeof RunOutcome !== 'undefined' ? RunOutcome.ofRow(r) : { ok: r.reason === 'done', outcome: r.reason === 'cancelled' ? 'stopped' : '' }; return !o.ok && o.outcome !== 'stopped'; };
    // (typed-outcomes) a step's end in words: a 'done' row that did not SUCCEED names its outcome ("ended: the reply was cut short")
    const noDesk = r => r.failureCode === 'capability_denied';   // the station's own gate: no desk, so the step never started and a resend changes nothing
    const endOf = r => (noDesk(r) ? 'has no desk in its room' : r.reason !== 'done' ? (END[r.reason] || String(r.reason || 'did not finish').replace(/_/g, ' ')) : (typeof RunOutcome !== 'undefined' ? 'ended: ' + RunOutcome.line(RunOutcome.ofRow(r)) : 'did not finish'));
    const held = job.status === 'held' && job.continuation && job.continuation.phase === 'held' && job.continuation.hold;   // waiting for a person (line-hold lane)
    const bounded=job.entry==='steptest' && job.outcome==='stopped_short' && job.stop?.code==='no_outbox' &&
      runs.length>0 && runs.every(r=>r.outcome==='succeeded' && !stepWarn(r));
    const head = bounded && !fault ? '<b>STEP TEST · NO OUTBOX DELIVERY</b>' : fault ? '<b class="warn">DELIVERY INTERRUPTED</b>' : held ? '<b class="warn">⏸ WAITING FOR YOU</b>' : outcome === 'paused' ? '<b>PAUSED</b>' : outcome === 'running' ? '<b>RUNNING</b>' : outcome === 'blocked' ? '<b class="warn">BLOCKED</b>'
      : outcome === 'demo' ? '<b class="warn">OFFLINE EXAMPLE</b>' : webMiss ? '<b class="warn">NO WEB RESULTS VERIFIED</b>' : plain ? '<b>REPLY RECEIVED</b>' : ok && l.single && !proof ? '<b>REPLY RECEIVED</b>' : ok ? '<b class="ok">✓ DELIVERED</b>' : outcome === 'stopped' ? '<b>■ STOPPED</b>' : outcome === 'interrupted' ? '<b class="warn">⚠ INTERRUPTED</b>' : outcome === 'failed' ? '<b class="warn">✕ IT DIDN’T RUN</b>' : '<b class="warn">⚠ FINISHED WITH A PROBLEM</b>';
    const meta = [runs.length + ' step' + (runs.length === 1 ? '' : 's'), RunOutcome.costWords(runs, job.usd, usd), took].filter(Boolean).join(' · ');
    // a step goes by its NAME first, then its role — the map's word for it (conveyor-ui-15)
    const why = fault ? 'StarNet couldn’t finish saving the job.' + (work.rest ? ' You can still read the reply below.' : '') + ' Running it again may cost money.'
      : bounded || ok || held || outcome === 'demo' ? '' : outcome === 'paused' ? 'The step-through test is waiting for you to continue.' : outcome === 'running' ? 'This job is still running.'
      : job.stop && job.stop.why ? sentence(job.stop.why, '') : job.status === 'problem' && bad ? (() => { const p = bad.dockId && st ? st.propById(bad.dockId) : null, nm = p && (p.label || p.role); return 'The ' + (nm ? nm + ' step' : 'step') + ' (' + NAME(bad.agentId) + ') ' + endOf(bad) + ', so this job did not finish cleanly.' + (!canRepeat ? '' : noDesk(bad) ? ' Add the desk, then send it again.' : bad.failureCode === 'spend_limits_unread' ? ' Set your spending limits again in SETTINGS › USAGE, then send it again.' : ' Sending it again often works.'); })()
      // (a stopped record says WHO stopped it — "you stopped this job", E-STOP, or the station's own fault — never "You stopped" for all)
      : job.status === 'stopped' ? sentence(job.error, 'You stopped this job.') + ' What already ran is counted.' : job.status === 'interrupted' ? 'The station stopped while this job was out.' + (canRepeat ? ' Send it again.' : '')
      : (wasRefused ? refusedWhy() : sentence(job.error, 'Nothing ran.')) + (job.repeats > 1 ? ' (' + job.repeats + ' hand-offs from ' + lineWord(job.from) + ' were refused like this — the last ' + ago(job.endedAt) + ')' : '');
    const passes = {};
    const steps = runs.map((r, i) => {
      const p = r.dockId && st ? st.propById(r.dockId) : null, k = r.dockId || r.agentId, pass = passes[k] = (passes[k] || 0) + 1, got = S.stepOut[r.runId];
      const txt = !got || got === 'loading' ? 'reading…' : got.err ? '⚠ ' + got.err : (got.output || 'this step replied with nothing');
      return '<details class="wf-more wf-step-out"><summary><span>' + (i + 1) + ' · ' + esc(((p && (p.label || p.role)) ? (p.label || p.role) + ' · ' : '') + NAME(r.agentId) + (pass > 1 ? ' · pass ' + pass : '')) + '</span><span class="src' + (stepWarn(r) ? ' warn' : '') + '">' + (!(typeof RunOutcome !== 'undefined' ? RunOutcome.ofRow(r).ok : r.reason === 'done') ? esc(endOf(r)) + ' · ' : '') + RunOutcome.costWords(r, r.usd, usd) + '</span></summary>'
        + '<div class="wf-io"' + (got && got.output ? ' data-md data-md-src="' + esc(got.output) + '"' : '') + '>' + esc(txt) + '</div></details>';
    }).join('');
    const prev = S.prev[job.id];
    const kept = ok && styleKept(job);
    const changes = (job.notes || []).map(n => '<li>' + esc(n.kind === 'fix' ? 'You changed the ' + (n.role || 'step') + ' step’s ' + (n.field === 'hands' ? 'hand-off' : 'instructions') + (n.why ? ' — ' + n.why : '')
      : n.kind === 'example' ? 'You kept this result’s style for ' + (n.role ? 'the ' + n.role + ' step' : 'the step that wrote it') : 'You put the ' + (n.role || 'step') + ' step back the way it was') + ' · ' + ago(n.at) + '</li>').join('');
    // SEND TO (2026-10-10): where this job came from / went on to — each line's result stays its own, the two records point at each other.
    // (10-11) A REFUSED hand-off is said as NOT sent on, with why — never "sent on" for work the station did not send. A handed-on
    // job's record keeps the job as it first arrived (`text`) and what the sending line handed in (`handedIn`) apart.
    const hin = !job.from ? null : (typeof job.handedIn === 'string' && job.handedIn) ? { original: job.text, output: job.handedIn }
      : (typeof Pipeline !== 'undefined' && Pipeline.parseHandoffInput) ? Pipeline.parseHandoffInput(job.text) : null;
    const prov =(job.from ? '<p class="wfw-why wfw-from">' + (wasRefused ? esc(lineWord(job.from)) + ' tried to send its result on to this line — it was not sent on, so nothing ran here.' : 'From ' + esc(lineWord(job.from)) + ' — that line finished its part and sent its result on to this one.'
          // (GitHub #122) the work it handed in came out of a review loop that ran out of passes: nobody approved it
          + (job.from.unapproved ? ' ' + esc(sentence('on ' + lineWord(job.from) + ', ' + job.from.unapproved, '')) : ''))
        + (job.from.jobId ? ' <button type="button" class="wf-link" data-job="' + esc(job.from.jobId) + '">OPEN ITS JOB</button>' : '') + '</p>' : '')
      + (job.sentTo ? (job.sentTo.refused ? '<p class="wfw-why wfw-sent warn">NOT sent on to ' + esc(lineWord(job.sentTo)) + ' — ' + esc(job.sentTo.refused) + '.'
          : '<p class="wfw-why wfw-sent">Sent on to ' + esc(lineWord(job.sentTo)) + ' — that line works on this result next.')
        + (job.sentTo.jobId ? ' <button type="button" class="wf-link" data-job="' + esc(job.sentTo.jobId) + '">OPEN ITS JOB</button>' : '') + '</p>' : '');
    const acts = (!made && !fault && (ok || work.rest) ? '<button type="button" class="bb' + (S.fix && S.fix.jobId === job.id && S.fix.open ? ' active' : '') + '" data-act="needs" aria-expanded="' + !!(S.fix && S.fix.jobId === job.id && S.fix.open) + '">✎ NEEDS CHANGES</button>' : '')
      + (ok && !made ? (kept ? '<button type="button" class="bb" data-act="unkeep" data-tip="The step that wrote this result stops copying its format, length and tone, and the crew forgets its style.">★ STYLE KEPT · PUT IT BACK</button>'
        : '<button type="button" class="bb" data-act="keep" data-tip="The step that wrote this result will match its format, length and tone every time, and the whole crew matches its style in similar work.">★ KEEP THIS STYLE</button>') : '')
      // a handed-on job is never re-sent from here: its input is what the sending line delivered, and only that line sends it on
      + (webMiss || fault || !canRepeat ? '' : (!canResend(job) ? '' : '<button type="button" class="bb refit-primary" data-act="again"' + (runningJob() || held ? ' disabled' : '') + ' data-tip="Runs the same input again now. This can cost money.">Run again</button>'))
      + (waits ? '<div class="wfw-rate" data-rate-for="' + esc(waitRow.runId) + '"></div>' : '');
    /* (org P14, final round) a delivered job still waiting for its verdict is rated RIGHT HERE: the same rate control TO REVIEW mounts
       sits under the result, so rating it here clears it there too (Chat.awayRate + ReturnStore.resolve, exactly as windows/outbox.js
       does). This is the view a floor OUTBOX click opens, so it never links on to DELIVERABLES (Andrew 10-03: "the outbox should only
       show output of the specific conveyor system, it should never link back to deliverables") — the result is filed there as well,
       but the OUTBOX's page holds only this line's work. */
    let h = '<section class="wfw-sec wfw-result"><div class="wfw-rhead">' + head + '<span class="wfw-rmeta">' + esc(meta) + '</span></div>'
      + prov
      + (proof ? '<div class="wfw-note">' + (plain ? 'No successful tool calls or saved files recorded.' : esc(proof)) + '</div>' : '')
      + (ok && !webMiss && evidence?.attempted && !evidence.web ? '<p class="wfw-note">No web results verified.</p>' : '')
      + (job.inputStatus === 'preview' ? '<p class="wfw-note">Only an input preview was saved. To repeat the whole job, use the original workflow.</p>'
        : job.inputStatus === 'review' && !job.from ? '<p class="wfw-note">This older job may be missing instructions after character 2,000. Check the original before sending.</p><button type="button" class="bb" data-act="check-web">REVIEW IN INBOX</button>'
        : (webMiss || fault) && canResend(job) ? '<button type="button" class="bb" data-act="check-web">' + (fault || made ? 'REVIEW IN INBOX' : 'CHECK WEB ACCESS IN INBOX') + '</button>' : '')
      + (S.msg ? saidHTML() : '')
      + (why ? '<p class="wfw-why">' + esc(why) + '</p>' : '')
      + (held ? heldHTML(job) : job.continuation ? unstartedHTML(job) + runningStopHTML(job) : '')
      + work.notes.map(t => '<p class="wfw-why">⚠ ' + esc(t) + '</p>').join('')
      // (GitHub #122) delivered, but its review loop used all its passes without an approval — the record's own mark, in the loop note's
      // line, when the result itself carries no loop note (a step after the loop wrote it)
      + (ok && job.unapproved && !work.notes.length ? '<p class="wfw-why">⚠ ' + esc(sentence(job.unapproved, '')) + '</p>' : '')
      // a handed-on job: the job as it first arrived (what the Commander asked), and what the sending line handed in beside it
      + (hin ? '<div class="wfw-you"><span class="wfw-k">The job</span><div class="wfw-quote">' + esc(hin.original || job.text) + '</div></div>'
          + '<details class="wf-more wfw-handedin"><summary>What ' + esc(lineWord(job.from)) + ' handed in</summary><div class="wf-io" data-md data-md-src="' + esc(hin.output || '(nothing)') + '">' + esc(hin.output || '(nothing)') + '</div></details>'
        : '<div class="wfw-you"><span class="wfw-k">You asked</span><div class="wfw-quote">' + esc(job.text) + '</div></div>')
      + (ok || work.rest ? '<div class="wfw-k">' + (fault || webMiss || plain ? 'Reply' : ok ? 'The result' : 'What came out') + '</div><div class="wf-io out wfw-out" data-md data-md-src="' + esc(work.rest || '(the line delivered an empty reply)') + '">' + esc(work.rest || '(the line delivered an empty reply)') + '</div>' : '')
      + '<div class="wf-row wfw-acts">'
      + (l.single && work.rest ? '<button type="button" class="bb" data-act="copy-result">Copy</button>' : '')
      + (ok && !webMiss && l.single && scheduleSource(l, job) ? '<button type="button" class="bb refit-primary" data-act="schedule-job" data-tip="Choose when to repeat this exact request. Review before saving.">Schedule this job</button>' : '')
      + (made && testCopy(l) ? '' : '<button type="button" class="bb" data-act="newjob">Run…</button>')
      + (job.from ? '<span class="wfw-note">To run it again, send ' + esc(lineWord(job.from)) + '’s job again — it hands its result on to this line.</span>' : '') + '</div>'
      + (fault || !acts ? acts : l.single ? '<details class="wf-more"><summary>More actions</summary><div class="wf-row">' + acts + '</div></details>' : '<div class="wf-row">' + acts + '</div>')
      + (S.fix && S.fix.jobId === job.id && S.fix.open ? fixHTML(job, l) : '')
      + (prev ? '<details class="wf-more wfw-last"><summary>' + ((prev.notes || []).some(n => n.kind === 'fix' || n.kind === 'example') ? 'Last time, before your change' : 'Last time') + '</summary><div class="wf-io" data-md data-md-src="' + esc(workOf(prev.output).rest || '(empty)') + '">' + esc(workOf(prev.output).rest || '(empty)') + '</div></details>' : '')
      + (runs.length ? '<details class="wf-more wfw-steps"><summary>How each step did it</summary><div class="wf-steps">' + steps + '</div></details>' : '')
      + (changes ? '<details class="wf-more"><summary>What you changed after this job</summary><ul class="wfw-changes">' + changes + '</ul></details>' : '')
      + '</section>';
    return h;
  }
  // the rating TO REVIEW asks for, mounted into the delivered result's host (resultHTML draws it only while its run waits there)
  function mountRate() {
    const host = body && body.querySelector('.wfw-rate[data-rate-for]'); if (!host) return;
    const id = host.dataset.rateFor, rw = typeof ReturnStore !== 'undefined' && ReturnStore.pendingRows ? ReturnStore.pendingRows().find(r => r && r.runId === id) : null;
    if (!rw) { host.remove(); return; }
    const clear = () => { if (typeof ReturnStore !== 'undefined' && ReturnStore.resolve) ReturnStore.resolve(rw.runId, 'workflows'); schedule(); };   // (ReturnStore repaints TO REVIEW; this window repaints itself)
    const mounted = (typeof Chat !== 'undefined' && Chat.awayRate) ? Chat.awayRate(host, rw, clear) : false;
    if (!mounted) {   // already judged this session: the plain collect, so the job never waits in TO REVIEW forever
      const b = document.createElement('button'); b.type = 'button'; b.className = 'bb sm'; b.textContent = '✓ MARK REVIEWED';
      b.addEventListener('click', ev => { ev.stopPropagation(); clear(); });
      host.appendChild(b);
    }
  }
  /* A JOB HELD FOR YOU (line-hold lane, S4). The work line stopped at a reviewer's gate and saved its walk on this job: the window shows why,
     the work that was under review and what the reviewer said, and the three things a person can do — APPROVE (the work goes on exactly as
     it is), SEND BACK (the note goes round the gate once more), STOP (nothing more is spent). Each press posts ONE decision with a token of
     its own for this checkpoint, so a second press is the same decision (the station answers the saved receipt) and never a second one. A
     decision the station refused after claiming it (the floor changed, E-STOP, a limit, a file) shows its reason here and the job stays held. */
  const WORD = { approve: 'APPROVE', send_back: 'SEND BACK', stop: 'STOP' };
  const sentenceOf = t => { t = (typeof LineVerdict !== 'undefined' && LineVerdict.plainGate ? LineVerdict.plainGate(t) : String(t == null ? '' : t)).trim().replace(/[.\s]+$/, ''); return t ? t.charAt(0).toUpperCase() + t.slice(1) + '.' : ''; };
  const tokenFor = (job, action) => {
    const k = job.id + ':' + (job.continuation && job.continuation.revision) + ':' + action;
    return S.tokens[k] || (S.tokens[k] = 'ui-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10));
  };
  /* `only` (a hold whose workflow is gone from the floor): the keys it is offered, STOP alone — the floor it was bound to can no longer vouch for the walk */
  function heldHTML(job, only) {
    const c = job.continuation, h = c.hold, w = c.walk, allowed = (h.allowed || []).filter(a => !only || only.indexOf(a) >= 0), busy = !!(S.deciding && S.deciding.jobId === job.id);
    const live = c.decisions.find(d => d.token === c.activeDecision) || null;   // a decision the station recorded and has not carried out
    const refused = job.resumeRefused, msg = S.heldMsg && S.heldMsg.jobId === job.id ? S.heldMsg : null;
    const said = String(w.product && w.product.text || '');
    /* THE WORK UNDER REVIEW IS EXACTLY WHAT APPROVE CARRIES ON: the one function the station itself releases it by (LineVerdict.approvedWork,
       chain.js). The draft the reviewer was handed — or, for a gate whose back lane re-enters the reviewing dock (the walk saved the
       reviewer's reply as the draft) and for a crate a JOINER merged, the reviewer's reply without its VERDICT line. Beside it, the rest of
       what goes on with it: the files the work carries, and the parts of sibling branches parked at the join that APPROVE merges in. */
    const merged = !!(w.product && w.product.producer && w.product.producer.kind === 'join');
    const draft = typeof LineVerdict !== 'undefined' && LineVerdict.approvedWork ? String(LineVerdict.approvedWork(w.lastHanded, said, merged)) : String(w.lastHanded || '');
    const kb = n => n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : n >= 1024 ? (n / 1024).toFixed(1) + ' KB' : n + ' B';
    const files = (c.files || []).map(f => '<li>' + esc(String(f.path || '').split(/[\\/]/).pop() + ' · ' + kb(+f.size || 0)) + '</li>').join('');
    const parts = [].concat(...(c.barriers || []).map(b => b.parts || [])).map(p => {
      const a = (c.attempts || []).find(x => x.runId === p.runId), t = String(p.product && p.product.text || '');
      return '<div class="wfw-k">' + esc(a && a.node ? NAME(a.node.agentId) : 'Another branch') + '</div><div class="wf-io" data-md data-md-src="' + esc(t || '(nothing)') + '">' + esc(t || '(nothing)') + '</div>';
    }).join('');
    const btn = (act, label, primary, tip) => '<button type="button" class="bb' + (primary ? ' refit-primary' : '') + '" data-act="decide" data-decision="' + act + '"' + (busy ? ' disabled' : '') + ' data-tip="' + esc(tip) + '">' + label + '</button>';
    return '<div class="wfw-fix wfw-held" data-held="' + esc(job.id) + '">'
      + '<div class="wfw-k">Waiting for your decision</div><p class="wfw-why">' + esc(sentenceOf(h.why)) + '</p>'
      + (refused ? '<p class="wfw-bad">✕ Your ' + esc(WORD[refused.action] || 'decision') + ' was not carried out: ' + esc(sentenceOf(refused.why)) + ' Nothing was spent; the job is still waiting.</p>' : '')
      + '<div class="wfw-k">The work under review</div><div class="wf-io out wfw-out wfw-draft" data-md data-md-src="' + esc(draft || '(nothing)') + '">' + esc(draft || '(nothing)') + '</div>'
      + (files ? '<details class="wf-more wfw-held-files"><summary>Files that go on with it</summary><ul class="wfw-changes">' + files + '</ul></details>' : '')
      + (parts ? '<details class="wf-more wfw-held-parts"><summary>Parts of the other branches waiting at the join — they go on with it</summary>' + parts + '</details>' : '')
      + (said ? '<details class="wf-more"><summary>What the reviewer said</summary><div class="wf-io" data-md data-md-src="' + esc(said) + '">' + esc(said) + '</div></details>' : '')
      + (live
        ? '<p class="wfw-why warn">Your ' + esc(WORD[live.action]) + ' was recorded but not carried out yet.</p><div class="wf-row"><button type="button" class="bb refit-primary" data-act="decide-apply"' + (busy ? ' disabled' : '') + '>' + (busy ? 'WORKING…' : '↻ CARRY IT OUT') + '</button>'
          + '<span class="wfw-note">It is carried out once, however many times you press this.</span></div>'
        : (allowed.indexOf('send_back') >= 0 ? '<div class="wfw-k">Your note <span class="wfw-note">(goes with SEND BACK)</span></div>'
          + '<textarea id="wfw-decide-note" class="wfw-field" rows="2" maxlength="2000" aria-label="Your note for the review loop" placeholder="e.g. cut the second paragraph, and give the number">' + esc(S.draft['decide:' + job.id] || '') + '</textarea>' : '')
          + '<div class="wf-row">' + (allowed.indexOf('approve') >= 0 ? btn('approve', busy && S.deciding.action === 'approve' ? 'WORKING…' : '✓ APPROVE', true, 'The work goes on exactly as it is shown here, past the gate.') : '')
          + (allowed.indexOf('send_back') >= 0 ? btn('send_back', busy && S.deciding.action === 'send_back' ? 'WORKING…' : '↩ SEND BACK', false, 'Round the gate once more, with your note. It counts as another pass of the gate.') : '')
          + (allowed.indexOf('stop') >= 0 ? btn('stop', busy && S.deciding.action === 'stop' ? 'STOPPING…' : '■ STOP', false, 'Nothing more is spent and nothing is delivered.') : '')
          + '</div>' + (!only && allowed.indexOf('send_back') < 0 ? '<span class="wfw-note">This gate has used all its passes, so it cannot send the work back again.</span>' : ''))
      + (msg ? '<p class="' + (msg.bad ? 'wfw-bad' : 'wfw-okline') + '">' + (msg.bad ? '✕ ' : '') + esc(msg.text) + '</p>' : '')
      + '</div>';
  }
  /* A HOLD WHOSE WORKFLOW IS GONE (line-hold lane): the station keeps it until somebody decides, but the line it was bound to is no longer on the
     floor, so the walk can no longer be vouched for — the card offers STOP alone, on a page of its own with a way back to the list */
  function strayHTML(job) {
    return workBar(job.name || 'A workflow that is gone')
      + '<section class="wfw-sec wfw-result"><div class="wfw-rhead"><b class="warn">⏸ WAITING FOR YOU</b></div>'
      + '<p class="wfw-why">This workflow is no longer on your floor, so its job can only be stopped.</p>'
      + heldHTML(job, ['stop'])
      + '<div class="wfw-you"><span class="wfw-k">You asked</span><div class="wfw-quote">' + esc(job.text) + '</div></div></section>';
  }
  // a decision the station adopted whose walk never started (an acknowledgement was lost, or the station stopped first): nothing was bought since,
  // and pressing this carries the very same decision out, once
  function unstartedHTML(job) {
    const c = job.continuation, d = c && c.phase === 'ready' && c.activeDecision && (job.status === 'interrupted' || job.status === 'running')
      ? c.decisions.find(x => x.token === c.activeDecision && x.state === 'adopted') : null;
    if (!d) return '';
    const busy = !!(S.deciding && S.deciding.jobId === job.id), msg = S.heldMsg && S.heldMsg.jobId === job.id ? S.heldMsg : null;
    return '<div class="wfw-fix wfw-held" data-held="' + esc(job.id) + '"><p class="wfw-why warn">Your ' + esc(WORD[d.action]) + ' was recorded, but the job never started (the station stopped first). Nothing was spent for it.</p>'
      + '<div class="wf-row"><button type="button" class="bb refit-primary" data-act="decide-apply"' + (busy ? ' disabled' : '') + '>' + (busy ? 'WORKING…' : '↻ CARRY IT OUT') + '</button>'
      + '<span class="wfw-note">It starts once, however many times you press this.</span></div>'
      + (msg ? '<p class="' + (msg.bad ? 'wfw-bad' : 'wfw-okline') + '">' + (msg.bad ? '✕ ' : '') + esc(msg.text) + '</p>' : '') + '</div>';
  }
  // a walk a person let go on is out and costs money: its STOP asks the station to stop it after the stage that is out (what ran is counted)
  function runningStopHTML(job) {
    const c = job.continuation;
    /* …and a walk the station DIED in (line-hold lane): a resumed job a crash left open — not held, not finished, nothing carrying it — can only be
       closed, and nothing else on this card can: its STOP closes the record (what already ran is counted, nothing is delivered) */
    const dead = !!c && job.status === 'interrupted' && job.endedAt == null && c.phase !== 'held' && c.phase !== 'complete';
    if (!dead && (job.status !== 'running' || !c || (c.phase !== 'ready' && c.phase !== 'intent'))) return '';
    const busy = !!(S.deciding && S.deciding.jobId === job.id), msg = S.heldMsg && S.heldMsg.jobId === job.id ? S.heldMsg : null;
    return '<div class="wf-row"><button type="button" class="bb" data-act="stop-walk"' + (busy ? ' disabled' : '') + '>' + (busy ? 'STOPPING…' : '■ STOP') + '</button>'
      + '<span class="wfw-note">' + (dead ? 'The station stopped while this job was out, so it cannot go on from where it was. STOP closes it: what already ran is counted, and nothing is delivered.'
        : 'Stops after the stage that is out. What already ran is counted, and nothing is delivered.') + '</span></div>'
      + (msg ? '<p class="wfw-bad">✕ ' + esc(msg.text) + '</p>' : '');
  }
  function stopWalk(job) {
    if (!job || !job.id || S.deciding) return;
    S.deciding = { jobId: job.id, action: 'stop' }; S.heldMsg = null; sfx('click'); schedule();
    return postJSON('/api/line-jobs/' + encodeURIComponent(job.id) + '/stop', {}).then(({ status, j }) => {
      S.deciding = null;
      if (typeof CrewJobs!=='undefined') CrewJobs.wake();
      if (j && j.job && S.job && S.job.id === job.id) S.job = j.job;
      if (status === 200 || status === 202) { S.heldMsg = null; follow(job.id); }
      else { sfx('bad'); S.heldMsg = { jobId: job.id, bad: true, text: (j && j.error) || ('the station refused (HTTP ' + status + ')') }; }
      loadJobs(); schedule();
    }, () => { S.deciding = null; S.heldMsg = { jobId: job.id, bad: true, text: 'the station could not be reached — E-STOP stops everything' }; schedule(); });
  }
  function decide(job, action, stored) {
    if (!job || !job.id || !job.continuation || S.deciding) return;
    const c = job.continuation;
    const note = action === 'send_back' ? String(S.draft['decide:' + job.id] || '').trim() : '';
    if (!stored && note.length > 2000) return notify('Shorten the note to 2,000 characters or fewer. Nothing was sent.', 'warn');
    const d = stored || { action, token: tokenFor(job, action), revision: c.revision, note };
    S.deciding = { jobId: job.id, action: d.action }; S.heldMsg = null; sfx('click'); schedule();
    return postJSON('/api/line-jobs/' + encodeURIComponent(job.id) + '/decision', { action: d.action, token: d.token, revision: d.revision, note: d.note || '' }).then(({ status, j }) => {
      S.deciding = null;
      if (typeof CrewJobs!=='undefined') CrewJobs.wake();
      if (j && j.job && S.job && S.job.id === job.id) S.job = j.job;
      if (status === 200 || status === 202) { sfx('chime'); S.heldMsg = null; if (j && j.job && j.job.status === 'running') follow(job.id); }
      else { sfx('bad'); S.heldMsg = { jobId: job.id, bad: true, text: (j && j.error) || ('the station refused (HTTP ' + status + ')') }; }
      loadJobs(); schedule();
    }, () => { S.deciding = null; S.heldMsg = { jobId: job.id, bad: true, text: 'the station could not be reached, so nothing was decided — press it again' }; schedule(); });
  }
  // a decided job runs on in the background: its record is re-read until it leaves 'running' (the result card then shows where it landed)
  function follow(id) {
    const tick = () => {
      if (!alive()) return;
      loadJob(id).then(job => {
        if (!job) return;
        if (S.job && S.job.id === id) { S.job = job; schedule(); }
        if (job.status === 'running') setTimeout(tick, 2500); else loadJobs();
      }, () => {});
    };
    setTimeout(tick, 1500);
  }
  function fixHTML(job, l) {
    const fx = S.fix, asking = fx.state === 'asking';
    let h = '<div class="wfw-fix"><div class="wfw-k">What’s wrong with it?</div>'
      + '<textarea id="wfw-fix-in" class="wfw-field" rows="2" maxlength="1200" placeholder="e.g. too long, no sources, the wrong tone, it missed the main point">' + esc(S.draft['fix:' + job.id] != null ? S.draft['fix:' + job.id] : (fx.complaint || '')) + '</textarea>'
      + '<div class="wf-row"><button type="button" class="bb refit-primary" data-act="suggest"' + (asking ? ' disabled' : '') + '>' + (asking ? 'THINKING…' : 'SUGGEST CHANGES') + '</button><span class="wfw-note">The station reads each step and what it produced, and suggests exact changes. Nothing changes until you use one.</span></div>';
    if (fx.state === 'error') h += '<p class="wfw-bad">✕ ' + esc(fx.error) + '</p>';
    if (fx.state === 'done') {
      const st = stationOf();
      h += '<div class="wfw-fixes" data-fixes>' + (fx.diagnosis ? '<p class="wfw-why">' + esc(fx.diagnosis) + '</p>' : '') + fx.fixes.map((x, i) => {
        const p = (st && st.propById(x.dockId)) || {}, inUse = fixInUse(x), n = l ? l.steps.findIndex(s => s.id === x.dockId) + 1 : 0;
        return '<div class="wf-fix' + (inUse ? ' applied' : '') + '"><div class="wf-fix-h"><b>' + esc((n > 0 ? 'STEP ' + n + ' · ' : '') + (p.label || p.role || 'STEP') + (p.agentId ? ' · ' + NAME(p.agentId) : '')) + '</b>' + (inUse ? '<span class="wf-tag">IN USE</span>' : '') + '</div>'
          + (x.why ? '<p class="wfw-why">' + esc(x.why) + '</p>' : '')
          + (x.does != null ? '<div class="wfw-k">New instructions</div><div class="wf-io edited">' + esc(x.does) + '</div><details class="wf-more"><summary>What it said before</summary><div class="wf-io">' + esc(x.was || '(no instructions)') + '</div></details>' : '')
          + (x.hands != null ? '<div class="wfw-k">New hand-off</div><div class="wf-io edited">' + esc(x.hands) + '</div>' : '')
          + '<div class="wf-row">' + (inUse ? '<button type="button" class="bb sm" data-fix-back="' + i + '">PUT IT BACK</button>' : '<button type="button" class="bb sm refit-primary" data-fix-use="' + i + '">✓ USE THIS</button>') + '</div></div>';
      }).join('')
        + '<div class="wf-row">' + (!canResend(job) ? '' : '<button type="button" class="bb' + (fx.fixes.some(fixInUse) ? ' refit-primary' : '') + '" data-act="rerun"' + (runningJob() ? ' disabled' : '') + '>Run again</button>')
        + '<span class="wfw-note">Suggested by ' + esc(fx.model || 'the station’s model') + (fx.usd ? ' · ' + usd(fx.usd) : '') + '.</span></div></div>';
    }
    return h + '</div>';
  }
  function lineHTML(f, l) {
    const rec = S.out && S.out.line === l.key ? null : (runningJob() && runningJob().line === l.key ? runningJob() : null);
    const riding = (S.out && S.out.line === l.key) || !!rec;
    const workingId = riding ? liveNow(l).id : null;
    if ((l.single || teamBox(l)) && riding) return '<div class="wfw-ride wfw-run"><strong>' + (teamBox(l) ? teamFace(l) : esc(l.name))
      + '</strong><p id="wfw-live" class="wfw-live" role="status">' + esc(liveNow(l).text)
      + '</p><button type="button" class="bb sm" data-act="stop"' + (S.out && (S.out.phase !== 'run' || S.out.stopping) ? ' disabled' : '') + '>■ STOP</button></div>';
    if (teamBox(l) && l.ready.ready && !runningHandoff(l.key)) {
      const simple = teamView(l);
      if (simple) return simple;
    }
    if (l.single && l.ready.ready && (!S.job && !l.route || S.when?.target.key === l.key) && !runningHandoff(l.key))
      return inboxHTML(l);
    const step = S.step ? l.steps.find(s => s.id === S.step) : null;
    const locate = repeats(l) ? '<button type="button" class="bb sm" data-act="locate">Show in room</button>' : '';
    const edit = testCopy(l) ? '' : '<button type="button" class="bb sm" data-act="edit" data-tip="' + (l.route ? 'Change its steps in Work.'
      : 'The full editor: the line on the floor, each step’s instructions, what starts it automatically, its budget.') + '">Edit workflow</button>';
    let main;
    if (!l.ready.ready && !riding && !l.route) main = setupHTML(l);
    else if (riding) main = runningHTML(l, rec);
    else if (S.job && S.job.line === l.key) {
      main = resultHTML(l, S.job);
      if (S.port === l.key && l.single && !isHeld(S.job)) return '<div class="wfw-port-result"><header class="wfw-head">'
        + '<button type="button" class="wf-link" data-act="newjob">‹ Inbox</button><span class="wfw-grow"></span>'
        + '<strong>' + esc(l.name) + '</strong><button type="button" class="wf-link" data-act="home">Work</button></header>'
        + main + '<details class="wf-more"><summary>Workflow settings</summary>' + mapHTML(l, workingId) + (step ? stepHTML(l, step) : '')
        + '<div class="wf-row">' + locate + edit + '</div></details></div>';
    }
    else if (l.route) main = recordsHTML(l);
    else main = (runningHandoff(l.key) ? handoffRunningHTML(l, runningHandoff(l.key)) : '') + composeHTML(l);
    return workBar(l.name, (riding || !repeats(l) ? '' : '<span' + (l.ready.ready ? '' : ' class="ws-warn"') + '>' + (l.ready.ready ? 'Ready to run' : 'Needs setup') + '</span>')
      + (riding ? '' : locate) + edit)
      + mapHTML(l, workingId) + (step ? stepHTML(l, step) : '') + main;
  }

  /* ---------- wiring ---------- */
  function wire(f) {
    const on = (q, fn) => body.querySelectorAll(q).forEach(n => { n.onclick = ev => { ev.stopPropagation(); fn(n, ev); }; });
    const line = () => lineOf(floor(), S.line);
    // drafts: whatever is typed is kept, so a repaint never loses it
    body.querySelectorAll('#wfw-job,#wfw-fix-in,#wfw-describe,#wfw-name,#wfw-decide-note').forEach(n => n.addEventListener('input', () => {
      const k = n.id === 'wfw-job' ? 'job:' + S.line : n.id === 'wfw-fix-in' ? 'fix:' + (S.job && S.job.id) : n.id === 'wfw-decide-note' ? 'decide:' + (S.job && S.job.id) : n.id === 'wfw-describe' ? 'describe' : 'name';
      if (n.id === 'wfw-job' && S.when) {
        S.when.text = n.value;
        if (S.when.from) return;
      }
      S.draft[k] = n.value; if (!S.when) n.dataset.kept = '';   // held here, so closing loses nothing and does not ask (a schedule's form is not held)
    }));
    const job = body.querySelector('#wfw-job');
    const sample = body.querySelector('[data-act="sample"]'), useTask = body.querySelector('[data-act="use-task"]');
    const sendButton = body.querySelector('.wfw-inbox [data-act="send"]');
    const timeKey = body.querySelector('.wfw-inbox [data-act="when"]');
    const preferSchedule = () => {
      if (!timeKey || !sendButton || !job) return;
      const timed = !!suggestedTime(job.value);
      timeKey.classList.toggle('refit-primary', timed);
      sendButton.classList.toggle('refit-primary', !timed);
      timeKey.textContent = timed ? 'REVIEW SCHEDULE' : 'SCHEDULE';
    };
    preferSchedule();
    const savedPreview = body.querySelector('.wfw-task summary span');
    if (job && (sample || useTask || sendButton || savedPreview)) {
      job.addEventListener('input', () => {
        preferSchedule();
        if (sendButton) sendButton.disabled = !!(runningJob() || S.out || !job.value.trim() || (demoStation() && !canDemo(job.value)));
        if (savedPreview) savedPreview.hidden = job.value.trim() === savedPreview.textContent;
        if (sample) sample.hidden = !!job.value;
        if (useTask) useTask.disabled = !!job.value;
      });
      const fill = text => {
        if (!text || job.value || S.when) return;
        job.value = text;
        job.dispatchEvent(new Event('input', { bubbles: true }));
        job.focus();
      };
      if (sample) sample.onclick = () => fill(demoStation() && line()?.single ? demoExample : guidance(line())?.sample);
      if (useTask) useTask.onclick = () => fill(RepeatWork.savedTask(line()));
    }
    if (job) job.addEventListener('keydown', ev => {
      if (ev.key !== 'Enter' || ev.shiftKey || ev.isComposing || S.when) return;
      if (ev.ctrlKey || ev.metaKey || line()?.single) {
        ev.preventDefault();
        const b = timeKey && suggestedTime(job.value) ? timeKey : body.querySelector('[data-act="send"]');
        if (b && !b.disabled) b.click();
      }
    });
    const clock = S.when && body.querySelector('[data-clock]');
    if (clock) mountClock(S.when, clock);
    on('[data-act="operator"]', () => {
      const s = line()?.steps[0];
      if (s) { S.step = S.step ? null : s.id; S.scrollTo = '.wfw-inbox'; paint(); focusIn(S.step ? '#wfw-task' : '#wfw-job'); }
    });
    const worker = body.querySelector('#wfw-worker');
    if (worker) {
      const target = line()?.steps[0], button = body.querySelector('[data-act="change-agent"]'), info = body.querySelector('[data-reassign]');
      let choice = worker.dataset.owner;
      on('[data-choose]', n => {
        choice = n.dataset.choose;
        worker.querySelectorAll('[data-choose]').forEach(item => {
          const picked = item.dataset.choose === choice;
          item.classList.toggle('on', picked);
          item.setAttribute('aria-pressed', String(picked));
        });
        info.hidden = button.hidden = choice === worker.dataset.owner;
        button.textContent = 'ASSIGN TO ' + NAME(choice);
        info.textContent = (target.workstation ? 'This disconnects ' + NAME(target.agentId) + '’s desk from this conveyor. ' : '') +
          'Check existing schedules after changing agents.';
      });
      button.onclick = () => {
        const current = line()?.steps[0];
        if (!current || current.id !== S.step || worker.dataset.owner !== current.agentId || !roster().some(a => a.id === choice))
          return notify('The assignment changed. Check the Inbox again.', 'warn');
        if (choice !== current.agentId) assign(current.id, choice);
      };
    }
    on('[data-act="save-task"]', () => {
      const l = line(), s = l?.steps[0], input = body.querySelector('#wfw-task');
      const old = l?.single && worker && typeof RepeatWork !== 'undefined' && RepeatWork.savedTask ? RepeatWork.savedTask(l) : s?.brief;
      if (!input || !l?.single || s.id !== S.step || old !== input.defaultValue) return notify('The instructions changed. Reopen this Inbox.', 'warn');
      const tail = s.brief.trim().startsWith(old) ? s.brief.trim().slice(old.length) : '';
      const next = input.value.trim() + tail;
      if (next.length > 2000) return notify('Shorten the instructions to leave room for the style example.', 'warn');
      const r = stationOf().setPropBrief(s.id, next);
      if (!r?.ok) return notify(r?.msg || 'Could not update the task.', 'warn');
      delete S.draft['task:' + s.id]; S.step = null; syncSoon(); paint();
    });
    const web = body.querySelector('.wfw-web');
    if (web && job) wireWeb(line(), job, web);
    on('[data-act="check-web"]', () => {
      const l = line(), job = S.job;
      if (!l || !job || l.key !== job.line || job.from || job.entry === 'sendto' || job.entry === 'steptest' || job.inputStatus === 'preview') return;
      const key = 'job:' + l.key;
      const msg = job.inputStatus === 'review' ? { bad: true, text: 'This saved input may be incomplete. Review the full request before sending it as a new job.' } : null;
      if (l.route ? !dock()?.write(l, job.text) : S.draft[key] && S.draft[key] !== job.text) return notify('You have another Inbox draft. Finish or clear it first.', 'warn');
      if (l.route) { S.msg = msg; return paint(); }
      S.draft[key] = job.text;
      openBrief(l, msg);
    });
    on('[data-act="when"]', () => beginSchedule(line(), false));
    on('[data-act="cancel-time"]', () => {
      if (S.when?.saving) return;
      S.when = null;
      if (returnDraft()) return openHome();
      paint();
    });
    on('[data-act="save-time"]', () => saveTime(S.when));
    const task = body.querySelector('#wfw-task');
    if (task) {
      const key = 'task:' + S.step;
      task.value = S.draft[key] ?? task.value;
      task.addEventListener('input', () => { S.draft[key] = task.value; task.dataset.kept = ''; });
    }
    on('.wfw-row[data-line]', n => { sfx('click'); openLine(n.dataset.line); });
    body.querySelectorAll('.wfw-row[data-line]').forEach(n => n.addEventListener('keydown', ev => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); openLine(n.dataset.line); } }));
    // Work holds the Inbox and the steps of a workflow made there
    on('[data-run]', n => { sfx('click'); const l = lineOf(floor(), n.dataset.run); if (l?.route) return dock()?.write(l); openLine(n.dataset.run); focusIn('#wfw-job'); });
    on('[data-setup]', n => { sfx('click'); const l = lineOf(floor(), n.dataset.setup); if (l?.route) return dock()?.edit(l, 0); openLine(n.dataset.setup); });
    on('[data-act="new"]', () => { sfx('click'); openNew(); });
    const oneAgent = () => {
      if (S.drafting?.state === 'asking') return;
      const d = S.quick || simpleDraft();
      if (!d) return pickStarter('front_desk');
      S.repeat = d; S.view = 'repeat'; S.quick = null; S.more = false; S.scrollTo = '.wfw-repeat'; paint();
    };
    on('[data-act="simple"]', oneAgent);
    on('[data-act="locate"]', el => {
      if (typeof RoomScope === 'undefined' || !RoomScope.showLine(line(), el?.dataset?.watching === 'true')) return notify('Could not locate this workflow on the floor.', 'warn');
      UI()?.closeTerm('workflows');
    });
    on('[data-act="team-details"]', () => { if (S.when?.saving) return; S.when = null; S.team = S.port = null; paint(); });
    on('[data-act="home"]', openHome);
    on('[data-act="back"]', () => { sfx('click'); if (dock()) return strip.home(); S.port = null; S.view = 'list'; S.job = null; S.step = null; S.msg = null; S.pick = null; paint(); });
    on('[data-act="more"]', () => { sfx('click'); if (B() && B().openWorkflows) B().openWorkflows(); });
    on('[data-act="edit"]', () => {
      const l = line(); if (!l) return; sfx('click');
      if (l.route) return dock()?.edit(l, Math.max(0, l.steps.findIndex(s => s.id === S.step)));   // made in Work: there is no machine on the floor to edit
      if (B() && B().editLine) B().editLine(l.intakeId);
    });
    // ⊕ MAKE IT AUTOMATIC (org P15): the full editor on this line's INBOX, scrolled to 'Or start it automatically'
    on('[data-act="automatic"]', () => { const l = line(); if (l) automatic(l); });
    on('[data-starter]', n => n.dataset.starter === 'front_desk' ? oneAgent() : pickStarter(n.dataset.starter));
    on('[data-act="draft"]', () => draftIt(String(S.draft.describe || '').trim()));
    on('[data-pick-agent]', n => { if (!S.pick) return; S.pick.agents[+n.dataset.pickAgent] = n.dataset.aid; sfx('click'); schedule(); });
    on('[data-pick-all]', n => { if (!S.pick) return; S.pick.agents = S.pick.agents.map(() => n.dataset.pickAll); sfx('click'); schedule(); });
    on('[data-act="create"]', () => create());
    on('.wfw-map .wf-node[data-step]', n => { sfx('click'); S.step = S.step === n.dataset.step ? null : n.dataset.step; schedule(); });
    on('[data-assign]', n => assign(n.dataset.assign, n.dataset.aid));
    on('[data-assign-all]', n => { const l = line(); if (l) assignAll(l, n.dataset.assignAll); });
    on('[data-desk]', n => { const l = line(); const s = l && l.steps.find(x => x.id === n.dataset.desk); if (s) giveDesk(s); });
    on('[data-act="send"]', () => {
      const l = line(), n = body.querySelector('#wfw-job'); if (!l || !n) return;
      const t = n.value.trim();
      if (!t) { sfx('bad'); notify('write the job first — what should this workflow work on?', 'warn'); n.focus(); return; }
      if (t.length > 2000) { notify('Shorten the job to 2,000 characters or fewer. Nothing was sent.', 'warn'); n.focus(); return; }
      n.blur(); S.draft['job:' + l.key] = n.value; send(l, t, null);
    });
    on('[data-act="copy-result"]', async n => {
      const text = workOf(S.job?.output).rest;
      if (!text) return;
      await WorkHome.copy(text, n);
    });
    on('[data-act="stop"]', () => stop());
    on('[data-job]', n => { sfx('click'); showJob(n.dataset.job); });
    on('[data-act="decide"]', n => { if (S.job) decide(S.job, n.dataset.decision); });
    on('[data-act="stop-walk"]', () => { if (S.job) stopWalk(S.job); });
    on('[data-act="decide-apply"]', () => {
      const c = S.job && S.job.continuation, d = c && c.decisions.find(x => x.token === c.activeDecision);
      if (d) decide(S.job, d.action, { action: d.action, token: d.token, revision: d.revision, note: d.note });
    });
    on('[data-act="newjob"]', () => { sfx('click'); if (line()?.route) return dock()?.write(line()); S.job = null; S.fix = null; S.msg = null; S.step = null; S.scrollTo = '.wfw-send'; paint(); focusIn('#wfw-job'); });
    on('[data-act="schedule-job"]', () => beginSchedule(line(), true));
    on('[data-act="again"], [data-act="rerun"]', () => sendAgain(line()));
    on('[data-act="needs"]', () => { if (!S.job) return; sfx('click'); if (S.fix && S.fix.jobId === S.job.id) S.fix.open = !S.fix.open; else S.fix = { jobId: S.job.id, open: true, state: 'idle', fixes: [] }; paint(); if (S.fix.open) focusIn('#wfw-fix-in'); });
    on('[data-act="suggest"]', () => { if (!S.job) return; askFixes(S.job, line(), String(S.draft['fix:' + S.job.id] || '').trim()); });
    on('[data-fix-use]', n => { if (S.job) useFix(S.job, +n.dataset.fixUse, false); });
    on('[data-fix-back]', n => { if (S.job) useFix(S.job, +n.dataset.fixBack, true); });
    on('[data-act="keep"]', () => { if (S.job) keepStyle(S.job); });
    on('[data-act="unkeep"]', () => { if (S.job) putStyleBack(S.job); });
    mountRate();
    // each step's reply, read when its row is opened (and the result's own words drawn as COMMS draws them)
    body.querySelectorAll('.wfw-steps').forEach(d => d.addEventListener('toggle', () => { if (d.open && S.job) (S.job.runs || []).forEach(r => readStep(r, S.job.streamId)); }));
  }
  // An OUTBOX lookup can span two reads. A later INBOX or different selection wins.
  let outboxRead = 0;
  function openLine(key, showBrief, fromFloor) {
    outboxRead++;
    S.port = fromFloor ? key : null;
    S.when = null;
    S.view = 'line'; S.line = key; S.job = null; S.fix = null; S.msg = null; S.step = null;
    if (showBrief) S.scrollTo = '.wfw-inbox, .wfw-mapwrap';
    paint();
    pollStarts();
    if (showBrief) return focusIn('#wfw-job');
    const sc = body && (body.closest('.term-body') || body); if (sc) sc.scrollTop = 0;
  }
  function stopTimers() {
    if (liveTimer) { clearInterval(liveTimer); liveTimer = 0; }
    if (pollTimer) { clearInterval(pollTimer); pollTimer = 0; }
    if (unsub) { try { unsub(); } catch (_) {} unsub = null; }
    if (stopStarts) { stopStarts(); stopStarts = null; }
    watchedStation = null;
  }

  /* ---------- the window ---------- */
  // the floor changes (a step re-crewed in REFIT, a line placed or removed): the window repaints with it
  let watchedStation = null;
  function attachFloor() {
    const st = stationOf();
    if (!st || st === watchedStation || typeof st.onChange !== 'function') return;
    if (unsub) { try { unsub(); } catch (_) {} unsub = null; }
    watchedStation = st;
    unsub = st.onChange(() => { if (!alive()) return stopTimers(); schedule(); });
  }
  function build(el) {
    body = el;
    watchedStation = null; attachFloor();
    paint();
    loadJobs();
    followStarts();
    if (S.view === 'line') pollStarts();
  }
  function open(view, from) {
    if (view && S.when?.saving) return notify('Finishing the schedule save…');
    if (view && view.view !== 'strip' && S.view === 'strip') strip?.park();
    if (view) { S.when = null; S.review = null; }
    outboxRead++;
    const ui = UI(); if (!ui || !ui.openTerm) return;
    if (view && view.view === 'repeat' && S.view === 'repeat' && S.repeat && (S.repeat.edited || S.repeat.plan)) {
      notify('Kept your open workflow draft. Place or cancel it before starting another.');
      view = null;
    }
    if (view && S.view === 'home' && view.view !== 'home') home?.clearPreview();
    if (view && view.view !== 'repeat') S.repeat = null;
    if (view) Object.assign(S, { port: null, team: null }, view);
    if (alive()) paint();
    if (S.view === 'line' || S.view === 'strip') pollStarts();
    // from another work window (the OUTBOX): that window steps aside and this one keeps a ‹ back to it (StationUI.navigateWork)
    const h = H();
    if (from && h && h.navigateWork) h.navigateWork(from, 'workflows'); else ui.openTerm('workflows');
    // already open under another window: it comes to the top
    const w = document.querySelector('.term.wfw-win');
    if (w && typeof U !== 'undefined' && U.zTop) w.style.zIndex = U.zTop();
  }
  // A Crew row names a particular attempt, even when a newer job is on the same line.
  async function openCrewJob(ref, valid) {
    if (S.when || S.deciding) { notify('Finish the open workflow change first.'); return false; }
    if (keepDraft()) return false;
    const token=outboxRead, job=await loadJob(ref.jobId);
    if (token!==outboxRead || !valid() || S.when || S.deciding || keepDraft() ||
        job?.id!==ref.jobId || job.line!==ref.line) return false;
    const l=lineOf(floor(),job.line), index=l?.steps.findIndex(s=>s.id===ref.dockId && s.agentId===ref.agentId);
    const current=job.status==='running';
    const attempt=[...(job.runs || []),...(job.stages || [])].find(a=>a.runId===ref.runId && a.agentId===ref.agentId && a.dockId===ref.dockId);
    const binding=job.entryAdmission?.binding;
    const entry=binding?.entryRunId===ref.runId && binding.entryNode?.agentId===ref.agentId && binding.entryNode?.dockId===ref.dockId;
    if (current && !entry && attempt?.state!=='running') return false;
    if (l && index>=0 && dock() && (attempt || entry) && !job.unapproved && !isHeld(job) &&
        (!job.continuation || current) && !strip.hasDraft(l.key) && !strip.editing(l.key) && (current || ref.state==='ready')) {
      strip.loadLine(l,index,!current,job.id,{job,runId:ref.runId});
      return strip.current() && strip.showing(job.id);
    }
    if (current) return false;
    if (S.view==='strip') strip?.park();
    const ok=await showJob(job.id,valid,job);
    if (!ok) return false;
    open();
    return alive() && S.job?.id===job.id && S.view==='line' && !!body.querySelector('.wfw-result');
  }
  function viewingCrewJob(id,run) {
    if (!alive() || document.hidden || body.closest('.term-suspended')) return false;
    if (S.view==='strip') return strip.showing(id,run) && !!body.querySelector('.ws-output');
    return S.view==='line' && S.job?.id===id && !!body.querySelector('.wfw-result') &&
      (!run || S.job.runs?.some(r=>r.runId===run) || S.job.stages?.some(r=>r.runId===run));
  }
  function openJob(id, from) {
    return showJob(id).then(ok => {
      if (!ok) return false;
      open(null, from);
      return true;
    });
  }
  // Reused channel streams require an exact run. Only legacy per-job streams can resolve without one.
  function openByStream(streamId, from, runId) {
    if (runId == null && !/^(sample|handoff)-/.test(String(streamId || ''))) return Promise.resolve(false);
    const query = '/api/line-jobs?stream=' + encodeURIComponent(streamId) + (runId != null ? '&runId=' + encodeURIComponent(runId) : '') + '&limit=2';
    return getJSON(query).then(({ status, j }) => {
      const hit = status === 200 && j && Array.isArray(j.jobs) && j.jobs.length === 1 ? j.jobs[0] : null;
      if (!hit) return false;
      return openJob(hit.id, from);
    }, () => false);
  }
  // A press on the floor takes the keyboard out of an open window. The one that answers takes it back, so one Escape closes it.
  function takeKeyboard() {
    setTimeout(() => {
      const w = body?.closest('.term'), at = document.activeElement;
      if (w && !w.contains(at)) w.focus({ preventScroll: true });
    }, 0);
    return true;
  }
  // A saved Build test is an editable suggestion. It never changes where the
  // machine opens and never supersedes an unsent request for this Inbox.
  function openInbox(opts) {
    if (dock()?.machine(opts.propId)) return takeKeyboard();
    if (!UI()?.openTerm) return false;
    const f = floor(), inbox = f?.st.propById(opts.propId);
    if (!inbox || inbox.t !== 'intake') return false;
    const line = f.lines.find(l => l.intakeId === inbox.id);
    if (!line || (!opts.onMachine && !paired(line))) return false;
    const test = B()?.testJobForProp?.(inbox.id);
    if (test?.text && (!test.line || test.line === line.key)) S.draft['job:' + line.key] ??= test.text;
    return openBrief(line);
  }

  function keepDraft() {
    if (S.view !== 'repeat' || !S.repeat || (S.repeat.fresh && !S.repeat.edited && !S.repeat.plan)) return false;
    notify('Finish or cancel the open workflow draft first.');
    open();
    return true;
  }
  function openBrief(line, msg = null) {
    if (keepDraft()) return true;
    open({ view: 'line', line: line.key, port: line.single || simpleTeam(line) ? line.key : null, team: simpleTeam(line) ? line.key : null, job: null, step: null, fix: null, msg, scrollTo: '.wfw-inbox, .wfw-mapwrap' });
    if (line.ready.ready) focusIn('#wfw-job');
    return true;
  }

  /* THE FLOOR OUTBOX IS ITS OWN LINE'S (Andrew 10-03: "the outbox should only show output of the specific conveyor system, it
     should never link back to deliverables"): clicking an OUTBOX on the floor opens the workflow that ships into it — its newest
     finished result first (NEW JOB + its last jobs one key away), or the job riding it right now. Never DELIVERABLES, never another
     line's work. An OUTBOX on no workflow ships nothing: it says so and shows the workflows (false = the caller had no window to open). */
  function openOutbox(propId) {
    if (dock()?.machine(propId)) return takeKeyboard();
    if (keepDraft()) return true;
    const f = floor();
    const l = f && propId ? f.lines.find(x => x.outbox === propId || (x.outboxes || []).indexOf(propId) >= 0) : null;
    if (!l) { notify('This OUTBOX isn’t at the end of a workflow yet — nothing ships into it. Belt it to a line in Build Mode.', 'warn'); open({ view: 'list', job: null, step: null }); return false; }
    open({ view: 'line', line: l.key, port: l.single || simpleTeam(l) ? l.key : null, team: simpleTeam(l) ? l.key : null, job: null, step: null, msg: null });
    const token = outboxRead;
    const current = job => token === outboxRead && S.view === 'line' && S.line === l.key && !S.job && (!job || job.line === l.key);
    return getJSON('/api/line-jobs?line=' + encodeURIComponent(l.key) + '&limit=1').then(({ status, j }) => {
      const last = status === 200 && j && Array.isArray(j.jobs) ? j.jobs[0] : null;
      if (last && last.status !== 'running' && current(last)) return showJob(last.id, current).then(() => true);
      return true;
    }, () => true);
  }
  /* CLOSED MEANS LET GO (night-leak, 2026-10-15): `body` is module state, so a closed WORKFLOWS window stayed reachable through it
     (and through every module closure that shares this scope, the bus handlers below included) until the next open. Closing drops
     the body and the floor subscription; every reader already treats a null body as closed (alive()). */
  function closed(w) {
    const back=w?._userClosed && buildReturn;
    if(back)queueMicrotask(back);
    buildReturn=null; coachPanel=null;
    if (S.view === 'strip' || (S.view === 'home' && strip)) {
      strip?.close(); S.view = 'list';
      if (!back && typeof World !== 'undefined' && typeof RoomScope !== 'undefined')
        World.setFocusRoom?.(RoomScope.activeRoomId(), { pan: true });
    }
    outboxRead++; S.port = null; S.quick = null; S.more = false; body = null; stopTimers();
    returnDraft();
    if (!S.when?.saving) S.when = null;
    // Opening the Work menu should not lead back to an empty job from a different room.
    // Unsent briefs, a job being watched, and its result keep their place.
    home?.reset();
    S.team = null;
    if (S.view === 'home') S.view = 'list';
    if (S.view === 'repeat' || (S.view === 'line' && !S.job && !S.out && !S.step && !S.draft['job:' + S.line])) S.view = 'list';
    S.repeat = null;
  }
  if (demoStation() && typeof document !== 'undefined') {
    const row = document.getElementById?.('chat-inputrow');
    if (row) {
      const notice = document.createElement('div');
      notice.className = 'wfw-demo'; notice.textContent = demoNote;
      row.before(notice);
    }
  }
  if (UI() && UI().registerWindow) UI().registerWindow('workflows', 'WORKFLOWS', build, { className: 'wfw-win', onClose: closed });
  /* SEND TO (2026-10-10): a job another line handed on runs in the background — no window posted it, so nothing folded its
     delivered run into DELIVERABLES › TO REVIEW, and the receiving line's result never reached the Commander's review pile. The
     floor's own events say when one lands in its OUTBOX (workitem.placed kind:'handoff', then workitem.delivered to 'outbox' for
     the same crate); the delivered run is read back from that line's job record (the route's own verdict) — never guessed. */
  // workitemId -> the receiving job's own record id (the crate names it — 10-11: reading "the line's newest" missed a delivered job
  // whenever a queued hand-off or a refusal had already written a newer record on that line)
  const handoffCrates = new Map();
  if (typeof U !== 'undefined' && U.bus) {
    U.bus.on('workitem.placed', p => {
      strip?.placed(p);
      if (!p || p.kind !== 'handoff' || !p.workitemId || !p.lineId || !p.jobId) return;
      handoffCrates.set(String(p.workitemId), String(p.jobId));
      if (handoffCrates.size > 20) handoffCrates.delete(handoffCrates.keys().next().value);
    });
    U.bus.on('workitem.delivered', p => {
      const jobId = (p && p.finalQueueId === 'outbox') ? handoffCrates.get(String(p.workitemId || '')) : null;
      if (!jobId) return;
      handoffCrates.delete(String(p.workitemId));
      setTimeout(() => {
        loadJob(jobId).then(job => {
          const run = job && job.status === 'delivered' && job.from ? writerOf(job) : null;
          if (!run || !(typeof RunOutcome !== 'undefined' ? RunOutcome.ofRow(run).ok : run.reason === 'done') || typeof ReturnStore === 'undefined' || !ReturnStore.foldRow) return;
          // its title is the job as it first arrived (the record's own text; an older record held the frame)
          const hin = !job.handedIn && P() && P().parseHandoffInput ? P().parseHandoffInput(job.text) : null;
          ReturnStore.foldRow({ runId: run.runId, jobId: job.id, agentId: run.agentId, usd: job.usd, ts: job.endedAt || Date.now(), streamId: job.streamId, title: (hin ? hin.original : job.text) || job.name || '' });
        }).catch(() => null);
      }, 600);
    });
  }
  /* every workflow and where a schedule would start it (org P16 — SCHEDULES' RUN BY): the line's first routed step with an agent
     (WorkflowLine.entryDocksOf — the same entry the INBOX form's schedule fires at). dockId/agentId are null when no agent works
     its first step yet: the form offers that line disabled, never a guess. `task` is that step's own text. */
  function startLines() {
    const f = floor(), Wl = W();
    if (!f || !Wl) return [];
    return f.lines.map(l => {
      const entries = Wl.entryDocksOf ? Wl.entryDocksOf(l.flow) : [];
      const entry = entries[0], d = l.flow?.docks?.[entry], ready = !!l.ready?.ready;
      // A branch's display order includes alternatives. Only say A → B if
      // the saved sequence or each real edge proves that exact path.
      const linear = l.route ? l.route.row.mode === 'saved' : entries.length === 1 && l.steps[0]?.id === entry &&
        !l.flow.gates.length && !l.sends.length && l.outboxes.length === 1 && l.steps.every((s,i) => {
          const next = l.flow.edges[s.id], after = l.steps[i+1];
          return l.flow.docks[s.id]?.routed && (after ? next?.length === 1 && next[0] === after.id : next?.length === 0);
        });
      const path = !d?.agentId || (l.route && l.route.row.mode !== 'saved') ? '' :
        !ready || l.steps.some(s => !agentOf(s.agentId)) ? 'Check setup in Work' :
        linear ? l.steps.map(s => NAME(s.agentId)).join(' → ') : 'Starts with ' + NAME(d.agentId);
      return { key: l.key, name: l.name, dockId: d?.agentId ? entry : null, agentId: d?.agentId || null, ready, path, task: l.steps.find(s => s.id === entry)?.brief || '' };
    });
  }
  function scheduleSummary(job, timing, lines = startLines()) {
    if (job.runsLine !== true || !job.dockId || job.noAgent) return '';
    const matches = lines.filter(l => l.dockId === job.dockId);
    const line = matches.length === 1 && matches[0];
    if (!line?.path || line.agentId !== job.agentId) return '';
    return [line.name, line.path, timing.replace(/^every weekday at /, 'Weekdays at ')].filter(Boolean).join(' · ');
  }
  // ReturnStore's nudge when a crate this window may be showing a rate control for is rated elsewhere (no-op while closed). Given the
  // rated run ids it repaints ONLY when the delivered result shows the rate control for one of them (org P14 review): paint() rebuilds
  // the body, which shuts every open <details> drawer, and alive() stays true while the window is suspended.
  const refresh = runIds => {
    if (!alive()) return;
    if (runIds != null) {
      const host = body.querySelector('.wfw-rate[data-rate-for]'), ids = [].concat(runIds).map(String);
      if (!host || ids.indexOf(String(host.getAttribute('data-rate-for'))) < 0) return;
    }
    schedule();
  };
  /* The crew list changed (StationUI.setRoster). An agent this page names was renamed or removed: draw the page again. A new agent
     changes no name here. A field being typed in is never drawn over: look again a second later. */
  let crewLook = 0;
  function crewChanged() {
    clearTimeout(crewLook);
    const crew = roster(), at = document.activeElement;
    if (!alive() || crewShown.every(([id, name]) => crew.some(a => a.id === id && a.name === name))) return;
    if (at && body.contains(at) && /^(INPUT|TEXTAREA|SELECT)$/.test(at.tagName)) crewLook = setTimeout(crewChanged, 1000);
    else schedule();
  }
  function confirmHandoff(tasks,runNow) {
    if (!dock() || !Array.isArray(tasks) || !tasks.length || S.when || keepDraft() || B()?.isOpen?.()) return false;
    strip.fresh({aid:tasks[0].aid,tasks,runNow});
    return true;
  }
  function openActivity() {
    if (!dock() || S.when || keepDraft()) return openHome();
    strip.home();
    return strip.monitor();
  }
  return { openFromBuild, openActivity, crewChanged, returned: () => onHome() ? refreshHome() : strip?.returned(), open, openHome, fromReply, confirmHandoff, chooseRoutes: keys => !!dock()?.chooseRoutes(keys), openMachine: id => !!dock()?.machine(id), stripOpen: () => !!strip?.current(), bindTeam, chatCrew: roster, reviewChat, roomChanged, refresh, openLine: key => dock() ? strip.loadLine(lineOf(floor(), key)) : open({ view: 'line', line: key, job: null }), openNew, deskAction, openDeskAction, openByStream, openJob, openCrewJob, viewingCrewJob, openInbox, openOutbox, showJob, startLines, scheduleSummary,
    _state: S, _suggestedTime: suggestedTime, _beginSchedule: beginSchedule, _saveTime: saveTime, _body: () => body, _floor: floor, _scheduleSource: scheduleSource, _lineWord: lineWord, _pick: pickStarter, _create: create, _send: send, _stop: stop, _pending: pending, _sendAgain: sendAgain, _useFix: useFix, _styleKept: styleKept, _keepStyle: keepStyle, _putStyleBack: putStyleBack, _exampleBrief: exampleBrief, _resultHTML: resultHTML, _runEvidence: runEvidence, _jobRows: jobRows, _listHTML: listHTML, _pageHTML: pageHTML, _decide: decide, _stopWalk: stopWalk, _startsText: startsText, _newHTML: newHTML, EX_HEAD };   // (the _ seams are test/eval reads)
})();
if (typeof module !== 'undefined' && module.exports) module.exports = WorkflowsWindow;
