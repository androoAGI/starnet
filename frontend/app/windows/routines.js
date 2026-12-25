/* STARNET — windows/routines.js : the ROUTINES lane of the AUTOMATION window (extracted from stationui.js).
   Loads AFTER stationui.js and windows/automation.js (see index.html) and registers itself as an
   AutomationWindow LANE — its two sections (ACTIVE ROUTINES · CREATE ROUTINE) mount inside the shared
   AUTOMATION console rather than a window of their own (NAV CONDENSE 2026-08-04). The only stationui
   internals it touches are the enumerated StationUI.h helper surface
   (esc/sfx/notify/fmtRel and the live present/sel views). */
'use strict';
(() => {
  if (typeof StationUI === 'undefined' || typeof AutomationWindow === 'undefined') return;
  const H = StationUI.h;
  const esc = H.esc, sfx = H.sfx, notify = H.notify, fmtRel = H.fmtRel;
  let routineAgentId = 'agent'; // selected roster agent for new scheduled routines (window-local state)
  let lastTry = null;           // the last save the form sent: { asked, id } (a press after a lost answer keeps its id)
  let routineLineKey = null;    // RUN BY a workflow (org P16): the picked line's key, or null when an agent runs it
  /* RUN BY's workflows (org P16, 2026-10-14): every line on the floor, read the way WORKFLOWS reads it (its compiled plan —
     WorkflowsWindow.startLines). A line with no agent on its first step has no dockId and is offered disabled. [] when the
     floor is not loaded: the form then offers agents only, as before. */
  function startLines() {
    try { return (typeof WorkflowsWindow !== 'undefined' && WorkflowsWindow.startLines) ? (WorkflowsWindow.startLines() || []) : []; }
    catch (e) { return []; }
  }

  // the browser's IANA zone, or undefined when the runtime won't resolve one (then the host default
  // applies server-side, exactly as before). Sent with create and its preview; rescheduling uses the
  // routine's saved zone so opening it on another device cannot move its wall-clock time.
  function deviceTz() {
    try { return (Intl.DateTimeFormat().resolvedOptions().timeZone) || undefined; } catch (_) { return undefined; }
  }
  /* UPSTREAM ROUTINES IN EDIT (routine-deps, 2026-11-30). A routine reading a deleted routine's results kept its id and every
     fire failed on it, and only the CREATE form had the field, so nothing on the panel could take it away. EDIT has the same
     field now. contextEdit reads it the way the station stores it (trimmed, de-duplicated, in order) against what the routine
     reads now: `changed` decides whether the save sends contextFrom at all, `adds` whether the edit names a NEW upstream (only
     that one is new text for its unattended permissions, so only that asks to keep them), `bad` an entry that is no routine id. */
  const CONTEXT_ID = /^[A-Za-z0-9_-]{1,40}$/, CONTEXT_MAX = 8;
  function contextEdit(saved, text) {
    const was = Array.isArray(saved) ? saved.map(String) : [];
    const list = [];
    for (const raw of String(text == null ? '' : text).split(',')) { const s = raw.trim(); if (s && list.indexOf(s) < 0) list.push(s); }
    return { list, changed: list.length !== was.length || list.some((r, i) => r !== was[i]),
      adds: list.filter(r => was.indexOf(r) < 0), bad: list.filter(r => !CONTEXT_ID.test(r)) };
  }
  // what each upstream id is, by name; one that no longer exists says so (the station refuses nothing for keeping or removing it)
  function contextNames(ids, jobs) {
    return (Array.isArray(ids) ? ids : []).map(id => {
      const up = (Array.isArray(jobs) ? jobs : []).find(x => x && x.id === id);
      return up ? (up.name || id) : '⚠ ' + String(id).slice(0, 8) + '… (deleted)';
    }).join(', ');
  }
  // one tick per other schedule, by its name (0.17.0: both forms asked for typed IDs that no screen shows). The ones it reads now come
  // first and in their order, so ticks left alone save what was saved; a deleted one can only be taken out.
  function contextPicks(ids, jobs, selfId) {
    const on = (Array.isArray(ids) ? ids : []).map(String), rest = (Array.isArray(jobs) ? jobs : []).filter(j => j && j.id !== selfId && on.indexOf(j.id) < 0).map(j => j.id);
    return on.concat(rest).map((id, i) => '<label class="set-row rt-term"><input type="checkbox" value="' + esc(id) + '"' + (i < on.length ? ' checked' : '') + '><span>' + esc(contextNames([id], jobs)) + '</span></label>').join('')
      || '<span class="dim">No other schedules yet.</span>';
  }
  const contextTicked = el => Array.from(el.querySelectorAll('input')).filter(x => x.checked).map(x => x.value);
  const CONTEXT_FULL = 'a schedule can read from at most ' + CONTEXT_MAX + ' others';
  // the delete's toast when other routines still read from the deleted one (POST /api/cron/remove `dependents`)
  function deletedWithReaders(dependents) {
    const names = (Array.isArray(dependents) ? dependents : []).map(d => (d && (d.name || d.id)) || '').filter(Boolean);
    if (!names.length) return 'schedule deleted';
    return 'schedule deleted — ' + names.join(', ') + (names.length === 1 ? ' still reads' : ' still read') + ' from it: open EDIT TASK on ' + (names.length === 1 ? 'it' : 'each') + ' to take it out';
  }
  /* an authoritative ISO instant -> the viewer's own wall clock ("Thu, Aug 13, 5:30 PM EDT"). Pure
     display: the instant comes from the server's schedule math, this only decides which clock face it is
     read off. '' when the runtime has no Intl/zone, so callers fall back to the server's own rendering. */
  function wallClock(iso) {
    const t = Date.parse(String(iso || ''));
    if (isNaN(t)) return '';
    try {
      return new Intl.DateTimeFormat('en-US', {
        weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
        hour12: true, timeZoneName: 'short', year: t - Date.now() > 300 * 86400000 ? 'numeric' : undefined
      }).format(t);
    } catch (_) { return ''; }
  }
  /* cron.js's display string -> the sentence we actually show ("cron 0 9 * * 2" -> "every Tuesday at
     9:00 AM"). CronHuman falls back to the RAW display for any shape it cannot state exactly, and so do
     we if the module is missing — a schedule label never guesses. */
  function human(display) {
    return (typeof CronHuman !== 'undefined' && CronHuman.describeDisplay)
      ? CronHuman.describeDisplay(display, { tz: deviceTz() })
      : String(display == null ? '' : display);
  }

  /* ============== ROUTINES — scheduled autonomous runs (server-owned cron) ==============
     A routine wakes on a schedule and runs the agent UNATTENDED. The definitions live SERVER-side
     (schedule + boot-frozen secrets never touch the browser), so this panel is a thin CRUD client over
     /api/cron — render from GET, mutate via POST, re-fetch. Honest by construction: it shows a next-fire /
     last-result only from real server data, and says plainly when the scheduler tick is off. */
  function routinesLane(body) {
    const roster = H.present.length ? H.present : [{ id: 'agent', name: 'Agent', color: 'var(--ph)' }];
    const lines = startLines();
    if (routineLineKey && !lines.some(l => l.key === routineLineKey && l.dockId)) routineLineKey = null;
    const hasSelected = roster.some(a => a && a.id === routineAgentId);
    if (!hasSelected) routineAgentId = (H.present[H.sel] && H.present[H.sel].id) || (roster[0] && roster[0].id) || 'agent';
    function agentFor(id) { return roster.find(a => a && a.id === id) || null; }
    function agentLabel(id) {
      const a = agentFor(id);
      if (!a) return id || 'agent';
      const nm = a.name || a.id;
      // the id only tells two agents of one name apart
      return nm === a.id || !roster.some(b => b && b !== a && b.name === nm) ? nm : (nm + ' [' + a.id + ']');
    }
    function agentButton(a) {
      const id = (a && a.id) || 'agent';
      const nm = (a && (a.name || a.id)) || id;
      const active = id === routineAgentId;
      return '<button type="button" class="rt-agent-btn' + (active ? ' active' : '') + '" data-agent="' + esc(id) + '" aria-pressed="' + (active ? 'true' : 'false') + '" style="--rt-agent-color:' + esc((a && a.color) || 'var(--ph)') + '">' +
        '<span class="rt-agent-dot"></span><span class="rt-agent-name">' + esc(nm) + '</span><span class="rt-agent-id">' + esc(id) + '</span></button>';
    }
    // CONSOLE MODE: two sections — ACTIVE ROUTINES (the state you check: gate badge + suggest CTA + list) and
    // CREATE ROUTINE (the whole form + preview + run-output). A third grouping felt forced, so 2 it is. Every id /
    // data-attr / wiring stays; the markup just moved into panes (mountConsole appends its host to `body`, so the
    // body.querySelector wiring below resolves unchanged).
    const secActive =
      '<div id="rt-propose-note" class="msg info" role="status"></div>' +
      '<div id="rt-gate" class="set-about"></div>' +
      // SELF-INITIATION (autonomy Slice 2): let the agent propose standing jobs grounded in what it knows about you.
      '<button class="bb sm" id="rt-propose">✦ SUGGEST SCHEDULES</button>' +
      '<div id="rt-list" class="mc-list"><span class="loading pulse">loading…</span></div>' +
      // P0 #11: a RUN NOW result renders HERE, inline under the row the user clicked — never into the hidden CREATE
      // pane. It lives in the ACTIVE pane (sibling of #rt-list) so a list re-render can't destroy it; positionOut()
      // re-slots it under its row after each refresh.
      '<div id="rt-out" class="msg rt-out" hidden></div>';
    const secCreate =
      '<div class="mc-form rt-simple-create">' +
        '<div class="rt-identity"><label class="sn-menu-field">Name<input id="rt-name" class="key-input" placeholder="e.g. Morning brief" maxlength="80" autocomplete="off"></label>' +
        // RUN BY (org P16): agents first, then workflows — a workflow runs the WHOLE line from its first step (runsLine)
        '<label class="sn-menu-field">Run by<select id="rt-agent-select" class="key-input">' +
          (lines.length ? '<optgroup label="AGENTS">' : '') +
          roster.map(a => '<option value="' + esc(a.id) + '"' + (!routineLineKey && a.id === routineAgentId ? ' selected' : '') + '>' + esc(a.name || a.id) + '</option>').join('') +
          (lines.length ? '</optgroup><optgroup label="WORKFLOWS">' + lines.map(l => '<option value="line:' + esc(l.key) + '"' + (l.dockId ? '' : ' disabled') + (routineLineKey === l.key ? ' selected' : '') + '>' +
            esc(String(l.name || 'workflow').toUpperCase()) + (l.dockId ? '' : ' (no agent on its first step)') + '</option>').join('') + '</optgroup>' : '') +
        '</select></label></div>' +
        '<div hidden><div class="rt-agent-pick">' + roster.map(agentButton).join('') + '</div></div><input id="rt-agent" type="hidden" value="' + esc(routineAgentId) + '">' +
        '<label class="sn-menu-field">Task<textarea id="rt-prompt" class="key-input" rows="2" placeholder="Summarize the latest research with links." style="resize:vertical"></textarea></label>' +
        // WHEN — the schedule PICKER (frontend/app/schedpicker.js). It owns the `#rt-sched` text input and
        // types into it, so the preview below, #rt-add, the QA journey and every existing selector are
        // unchanged; without the module we fall back to that same bare input, never to a dead form.
        '<div class="rt-when" id="rt-when">' +
        (typeof SchedPicker !== 'undefined'
          ? SchedPicker.html({ inputId: 'rt-sched', compact: true })
          : '<input id="rt-sched" class="key-input" placeholder="schedule — every 30m · 0 9 * * * · in 2h" autocomplete="off">') +
        '</div>' +
        '<details class="sn-menu-options"><summary>Access &amp; options</summary>' +
          '<div class="sn-menu-tabs" role="group" aria-label="Advanced schedule options">' +
          ['Context', 'Execution', 'Delivery', 'Access'].map((label, i) => '<button type="button" data-auto-tab="' + i + '" aria-pressed="' + (i === 0) + '">' + label + '</button>').join('') + '</div>' +
          '<div data-auto-panel="0"><p class="sn-menu-note">Give each run the files and background it needs.</p>' +
            '<label class="sn-menu-field">Project folder<div class="lp-dir"><input id="rt-workdir" class="key-input" placeholder="Choose a folder, or leave it empty" autocomplete="off"><button class="bb xs" id="rt-pick" type="button">BROWSE…</button></div></label>' +
            '<label class="sn-menu-field">Saved skills<input id="rt-skills" class="key-input" placeholder="Skill names, separated by commas"></label>' +
            '<div class="sn-menu-field" role="group" aria-label="Results from other schedules">Results from other schedules<div id="rt-context" class="rt-from"><span class="dim">Reading the list…</span></div></div></div>' +
          '<div data-auto-panel="1" hidden><p class="sn-menu-note">Optional script and tool restrictions for this job.</p>' +
            '<label class="sn-menu-field">Pre-check script<input id="rt-script" class="key-input" placeholder="Path relative to the project"></label>' +
            '<label class="set-row rt-term"><input type="checkbox" id="rt-no-agent"><span>Run the script only, without a model</span></label>' +
            '<label class="sn-menu-field">Allowed tool groups<input id="rt-toolsets" class="key-input" placeholder="For example web, cabinet. Empty means the usual ones"></label></div>' +
          '<div data-auto-panel="2" hidden><p class="sn-menu-note">Choose where the result goes.</p>' +
            '<label class="sn-menu-field">Result destination<select id="rt-deliver" class="key-input"><option value="local">Keep in StarNet</option><option value="origin">Return to this conversation</option></select></label>' +
            '<label class="set-row rt-term"><input type="checkbox" id="rt-continue"><span>Allow follow-up in that conversation</span></label></div>' +
        '<div data-auto-panel="3" hidden><p class="sn-menu-note">This schedule inherits the agent’s existing access. Extra unattended permissions are off unless you grant them below. Placing a WORKBENCH on the floor does not grant them.</p>' +
        // UNATTENDED TERMINAL GRANT — default OFF, and it must stay a deliberate tick: this is the one control
        // that lets a scheduled run execute commands with nobody watching. The label states the risk plainly
        // rather than selling the feature (truthful telemetry applies to consent copy too).
        '<label class="set-row rt-term" for="rt-term">' +
          '<input type="checkbox" id="rt-term">' +
          '<span>Let this schedule use the <b>terminal</b> ' +
          '<span class="dim">— runs shell commands and tests unattended, with nobody watching. Only for schedules you trust.</span></span>' +
        '</label>' +
        // UNATTENDED CONNECTOR GRANT — separate tick from the terminal: an MCP call reaches an outside service
        // but gets no host-process capability, so the two have genuinely different blast radii and must not be
        // bundled behind one consent. Also default OFF.
        '<label class="set-row rt-term" for="rt-conn">' +
          '<input type="checkbox" id="rt-conn">' +
          '<span>Let this schedule use your <b>connected tools</b> ' +
          '<span class="dim">— the services you set up in CONNECT › ABILITIES, used unattended on your behalf. What you switched off there stays off.</span></span>' +
        '</label>' +
        // UNATTENDED IMAGES GRANT — its own tick: making a picture opens no shell and no outside account, but each
        // one can cost money, so it is never bundled with the two above. Also default OFF.
        '<label class="set-row rt-term" for="rt-img">' +
          '<input type="checkbox" id="rt-img">' +
          '<span>Let this schedule make <b>images</b> ' +
          '<span class="dim">— generates pictures unattended, with nobody approving each one. Each picture can cost money and counts toward your spend caps.</span></span>' +
        '</label>' +
        '</div>' +
        '</details>' +
        '<div class="rt-save-strip"><div class="rt-save-info">' +
          '<div id="rt-preview" role="status"></div>' +
          '<div id="rt-create-state" class="set-about" role="status">Checking scheduling status…</div>' +
        '</div><button class="bb sm refit-primary" aria-describedby="rt-preview rt-create-state" id="rt-add">▸ SAVE SCHEDULE</button>' +
          '<div id="rt-msg" class="msg" role="status"></div>' +
        '</div>' +
      '</div>';
    const frag = h => (el => { el.innerHTML = h; });
    // section ids are namespaced (routines / routines-create) because they share the AUTOMATION console's
    // rail with the loops lane — 'active' alone would collide. wire() runs after mountConsole has appended
    // every pane to `body`, so all the querySelector wiring below resolves exactly as it always did.
    const sections = [
      { id: 'routines', label: 'ACTIVE SCHEDULES', glyph: '◷', build: frag(secActive) },
      { id: 'routines-create', label: 'CREATE SCHEDULE', glyph: '✦', build: frag(secCreate) }
    ];
    function wire() {
    const listEl = body.querySelector('#rt-list'), gateEl = body.querySelector('#rt-gate');
    const msgEl = body.querySelector('#rt-msg'), outEl = body.querySelector('#rt-out');
    // One entry point for both empty and populated schedules. The automation
    // header already opens the form and focuses Name for keyboard users.
    const createKey = body.querySelector('[data-auto-go="routines-create"]');
    const propBtn = body.querySelector('#rt-propose');
    if (createKey) {
      createKey.id = 'rt-empty-cta';
      createKey.classList.add('refit-primary');
      if (propBtn) createKey.before(propBtn);
    }
    // EVERY JSON EXCHANGE HERE IS Harness.api.post (truthful acks, 2026-11-03): a refusal is the station's answer, worded by
    // Harness.api.why, and a success word appears only on r.ok. The bare fetch helper threw away the Response, so a plain-text
    // refusal read as "could not reach the sidecar". RUN NOW's /api/cron/run is a stream and stays a raw fetch with resp.ok.
    // P0 #11 — run-output placement. lastRunId = the routine whose RUN NOW result #rt-out currently shows.
    // schedulerArmed mirrors GET /api/cron `.enabled` (set in refresh) so the create-confirm can tell the honest
    // armed/disarmed story via AutoJobs.armStateLine. #rt-out lives in the ACTIVE pane (sibling of #rt-list); when a
    // run fires we splice it in right AFTER its row, and after every list re-render positionOut() re-slots it there.
    let lastRunId = null, schedulerArmed = false, listedJobs = [], editSaving = false;
    // EDIT TASK size: POST /api/cron/update reads at most 64 KB of JSON (readBody 1 << 16). The textarea caps the
    // characters a little under it; the save re-checks the REAL serialized request bytes (UTF-8 + JSON escapes) so an
    // oversized edit is refused here with a reason instead of dying as a bare 'bad body' from the server.
    const EDIT_BODY_MAX = 1 << 16, EDIT_PROMPT_MAX = 60000;
    const utf8Bytes = s => { try { return new TextEncoder().encode(String(s)).length; } catch (e) { return String(s).length * 3; } };
    function showRunOut(rowEl, id) {
      lastRunId = id;
      const nmEl = rowEl && rowEl.querySelector('.mc-top b');
      const nm = (nmEl && nmEl.textContent) || 'schedule';
      outEl.hidden = false;
      outEl.innerHTML = '<div class="rt-out-h">▶ RAN <b>' + esc(nm) + '</b><button class="rt-out-x bb xs" type="button" title="dismiss">✕</button></div><div class="rt-out-b">running…</div>';
      if (rowEl) rowEl.insertAdjacentElement('afterend', outEl);
    }
    function positionOut() {
      if (outEl.hidden) return;
      let placed = false;
      if (lastRunId) listEl.querySelectorAll('.mc-row').forEach(r => { if (!placed && r.dataset.id === lastRunId) { r.insertAdjacentElement('afterend', outEl); placed = true; } });
      if (!placed) listEl.insertAdjacentElement('afterend', outEl);   // its row is gone (deleted) → park below the list
    }
    outEl.addEventListener('click', ev => { if (ev.target.closest('.rt-out-x')) { outEl.hidden = true; outEl.innerHTML = ''; lastRunId = null; sfx('click'); } });

    /* WHAT THIS ROUTINE RUNS. A routine whose record carries `runsLine` (minted from a line's INBOX trigger
       zone) fires the WHOLE line from its dock — say so, naming the line and the dock count, read off the
       same compiled plan the sidecar routes by (Build.lineOfAgentInfo). No line resolvable (floor edited,
       REFIT not loaded) -> the plain "runs as" copy: never claim a line the harness can't prove. */
    function runsLine(j) {
      const who = esc(agentLabel(j.agentId || 'agent'));
      if (j.runsLine !== true) return 'runs as ' + who;
      if (j.waits && !j.stepsChanged) return 'starts a workflow';   // its own line below says what keeps it from running
      // A missing personal workflow cannot be identified by an agent's other bay.
      const other = stepAgent(j);
      if (other) return '<b>Check schedule</b> · Step 1 is ' + esc(agentLabel(other)) + ' now, and this schedule still names ' + who + '. Open MANAGE › EDIT TASK and save to put it right';
      if (j.dockId?.startsWith('wf_')) return '<b>Check schedule</b> · Verify the first step in Work.';
      const info = (typeof Build !== 'undefined' && Build.lineOfAgentInfo) ? Build.lineOfAgentInfo(j.agentId, j.dockId) : null;   // (multi-bay) the bay it FIRES AT
      if (!info) return 'runs as ' + who;
      const actual = info.dockOrder?.[info.index];
      if (j.dockId && !j.dockId.startsWith('wf_') && actual && actual !== j.dockId)
        return '<b>Check schedule</b> · Original workstation changed. Now starts at step ' + (info.index + 1) + ' with ' + who;
      return 'runs the <b>' + esc((info.name || 'unnamed').toUpperCase()) + '</b> line from ' + who + ' (' + info.docks + ' dock' + (info.docks === 1 ? '' : 's') + ')';
    }
    const savedFlow = j => j.runsLine === true && /^wf_/.test(String(j.dockId || ''));   // a schedule of a workflow made in WORK
    const startOf = j => j.runsLine === true ? scheduleLines.find(l => l.dockId === j.dockId) : null, flowOf = j => savedFlow(j) ? startOf(j) : null;
    // who the workflow's first step has now, when that is not who its schedule names ('' = they agree, or the floor does not say)
    const stepAgent = j => { const l = flowOf(j); return l && l.agentId && l.agentId !== (j.agentId || 'agent') ? l.agentId : ''; };
    /* WHAT ITS RUNS ASK FOR. A schedule made in WORK asks for its first step's words. One can carry a request of its own, sent along with
       that step: `own` says so when the floor says what step 1 is. Never a guess: '' for a step this page cannot read. */
    const plainText = t => String(t || '').replace(/\r\n?/g, '\n').trim();
    const stepText = j => plainText(flowOf(j)?.task);
    const ownRequest = j => { const step = plainText(startOf(j)?.task), asks = plainText(j.prompt); return step && asks && asks !== step ? asks : ''; };
    const clip = (t, n) => { t = t.replace(/\s+/g, ' '); return t.length > n ? t.slice(0, n - 1).trim() + '…' : t; };
    // The words step 1 had when the schedule was made are nobody's own request: they follow step 1 once its steps are reviewed ('step'). Of an
    // older schedule's nobody knows who wrote them ('earlier'), so they are quoted and no more. (GET /api/cron stepWords)
    const askedLine = j => {
      const asks = j.stepWords !== 'step' ? ownRequest(j) : '';   // a conveyor drawn in Build says it too
      return !asks ? '' : '<div class="mc-url dim" data-own-request>' + (j.stepWords ? 'Also asks for' : 'Also sends its own request') + ': “' + esc(clip(asks, 160)) + '” · change it in MANAGE › EDIT TASK</div>';
    };
    const requestNote = (j, asks) => {
      const step = stepText(j), kept = j.stepWords && plainText(asks) === plainText(j.prompt) && plainText(asks) !== step ? j.stepWords : '';
      return !step ? '' : kept === 'step' ? 'Step 1 said this before it changed. Review the steps in WORK, and runs ask for step 1 as it is now.'
        : kept ? 'Sent along with step 1, which says: “' + clip(step, 240) + '”' : plainText(asks) === step ? 'Same as step 1. It follows step 1 when that changes in WORK.'
        : 'This schedule’s own request. It is sent along with step 1, which says: “' + clip(step, 240) + '”';
    };
    /* THE LAST RUN'S SPEND — the routine's own record (`lastUsd`), which for a runsLine routine is the WHOLE
       line's spend (entry run + every hop; cron-driver / Run Now both add the chain's usd before markRun).
       Shown only once a run has settled. A sign-in plan's run and one whose spend nobody settled say so (`lastBill`), never $0. */
    function spendLine(j) {
      if (!j.lastRunAt) return '';
      const usd = Number(j.lastUsd);
      if (!isFinite(usd)) return perFireLine(j);
      const txt = RunOutcome.costWords(j.lastBill || '', usd);   // the words its history line uses
      return ' · <span class="mc-spend" title="' + (j.runsLine === true ? 'what the whole line spent on its last run (entry + every hop)' : 'what the last run spent') + '">' + txt + (j.runsLine === true ? ' line' : '') + '</span>' + perFireLine(j);   // W3.1: tokens per fire, beside the spend
    }
    /* TOKENS PER FIRE (cost fix W3.1) — what one SCHEDULED fire of this routine used, weighted the way the unattended rail counts
       it (fresh input + cache writes + output + a tenth of the cache reads), averaged over its newest fires: GET /api/cron `tokensPerFire`.
       Absent until a scheduled fire is recorded (RUN NOW, or a fire you asked for from a message, is your own run, never one of them);
       a fire's work line and a SEND TO it ships count with it. */
    function perFireLine(j) {
      const t = j.tokensPerFire, n = t ? Number(t.tokens) : 0;
      if (!(n > 0)) return '';
      const k = n >= 1e6 ? (Math.round(n / 1e5) / 10) + 'M' : n >= 1e3 ? Math.round(n / 1e3) + 'k' : String(Math.round(n));
      const of = Number(t.starts) > 0 ? Number(t.starts) : 1;
      return ' · <span class="mc-spend" title="what one run counts toward the limit for unattended work, averaged over its last ' + of + ' run' + (of === 1 ? '' : 's') + '. Cached text counts at a tenth' + (t.cached ? ', so the model read more than this' : '') + '. The limit covers sign-in plans">~' + k + ' tokens a run, cached text at a tenth</span>';
    }
    // TYPED OUTCOMES: a run that did not succeed reads as the outcome the station recorded for it (RunOutcome.line: "the reply
    // was cut short", "failed (rate_limit)"), never its bare end reason — a provider-cut reply ends 'done' and read "✕ done"
    function failedAs(outcome, failureCode, reason) {
      const RO = typeof RunOutcome !== 'undefined' ? RunOutcome : null;
      return RO && RO.isOutcome(outcome) && outcome !== 'succeeded' ? RO.line({ outcome: outcome, failureCode: failureCode || '' }) : reason === 'context-error' ? 'could not start' : (reason || 'error');   // the line below the row says why
    }
    /* review r8: how a fire that did not succeed is DRAWN — its glyph and colour by its outcome (RunOutcome.look's tone), its words by
       failedAs: a stop the neutral ■, a question the ask's ▲, a cut reply or a limit the warn ⚠, only a failure the red ✕ (a question read
       "✕ asked a question" in red) */
    function endMark(outcome, failureCode, reason) {
      const RO = typeof RunOutcome !== 'undefined' ? RunOutcome : null;
      const tone = RO && RO.isOutcome(outcome) ? RO.look(outcome).tone : 'bad';
      const words = esc(failedAs(outcome, failureCode, reason));
      return tone === 'stop' ? '<span class="dim">■ ' + words + '</span>'
        : tone === 'ask' ? '<span style="color:var(--gold)">▲ ' + words + '</span>'
        : tone === 'warn' ? '<span style="color:var(--warn)">⚠ ' + words + '</span>'
        : '<span style="color:var(--bad)">✕ ' + words + '</span>';
    }
    /* review 9.3: the outcome a routine RECORD names. A stamped record's is its lastOutcome. A record a PRE-LANE station settled kept none, only
       lastStatus 'error' beside the fire's own end word, and that word names the outcome (RunOutcome.ofWord): a stop's 'cancelled', a limit's
       'budget' and a question's 'clarifying' each drew the failure's red "✕ cancelled". A 'done' (or no word) beside 'error' is the failure the
       status says ("✕ done" before). A word outside the end vocabulary (a config block's) names no outcome: it keeps its own words. So does a bare
       'blocked': that is a security scan's refusal (cron-driver), and a reviewer's hold is always stamped. Same rule as sidecar/slash-actions.js
       recordOutcome. */
    function recordOutcome(j) {
      const RO = typeof RunOutcome !== 'undefined' ? RunOutcome : null;
      return RO && typeof RO.recordOutcome === 'function' ? RO.recordOutcome(j) : null;   // the one rule: RunOutcome.recordOutcome (lane T6)
    }
    /* lane T6: the verdict is RunOutcome.fireLook's, the one the /routine list, the agent's routines tool and the phone's row read too. A fire the
       unattended hold refused (job.lastHold) and a fire whose work line stopped mid-way (lastStatus stays 'ok' by the line law, lastLine says
       where) are no green ✓; every other record is drawn exactly as before. */
    function lastResult(j) {
      // when a run was: nobody knows for one made while the computer's clock stood ahead (cron-store setNext marks it, the next run clears it)
      const ranWhen = at => j.lastRunClock || Date.parse(at) > Date.now() + 300000 ? 'while the computer’s clock was wrong' : fmtRel(at);
      const RO = typeof RunOutcome !== 'undefined' ? RunOutcome : null;
      const fl = RO && typeof RO.fireLook === 'function' ? RO.fireLook(j) : null;
      if (fl && (fl.tone === 'held' || fl.tone === 'problem')) {
        return '<span style="color:var(--warn)">' + (fl.tone === 'held' ? '⏸ ' : '⚠ ') + esc(fl.word) + '</span> <span class="dim">' + esc(ranWhen(fl.at)) +
          (fl.why && !(j.waits && ['workflow-review', 'spend', 'limits-unread'].includes(j.lastHold?.binding)) ? ' — ' + esc(fl.why) : '') + '</span>';   // what it waits for has its own line below
      }
      if (!j.lastRunAt) return j.runsAgain || j.cutOffAt ? '<span style="color:var(--warn)">⚠ did not finish</span> <span class="dim">' + esc(fmtRel(j.cutOffAt || j.lastFireAttemptAt)) + '</span>' : '<span class="dim">' + (j.inFlight === true ? '—' : 'never run') + '</span>';
      const ok = j.lastStatus === 'ok';
      // a fire someone STOPPED (review r7: lastStatus 'stopped'; an older record's 'error' beside lastOutcome 'stopped', or a pre-lane one's beside
      // its 'cancelled') is no failure — never the red ✕ a crash gets — and no success: said as the stop, in the neutral colour
      const oc = ok ? null : recordOutcome(j);
      const stoppedRun = !ok && (j.lastStatus === 'stopped' || oc === 'stopped');
      return (ok ? '<span class="pos">✓ ok</span>'
        : stoppedRun ? endMark('stopped', '', j.lastReason)
        : endMark(oc, j.lastFailureCode, j.lastReason)) + ' <span class="dim">' + esc(ranWhen(j.lastRunAt)) + '</span>';
    }
    // TICKER HEALTH (scheduler-audit GA-9): armed alone can't prove ticks are completing. GET /api/cron carries a
    // real observed `health` block; render it beside the armed banner. Only meaningful when armed (a disarmed
    // scheduler is honestly idle — the OFF banner already owns that story), so return '' otherwise.
    function tickHealthLine(cron) {
      const hh = cron && cron.health;
      if (!cron || !cron.enabled || !hh) return '';
      // cronHealth timestamps are epoch-ms NUMBERS (Date.now()), not ISO strings like the per-job fields — normalize
      // to ISO so fmtRel (which Date.parse()es a string) reads them instead of falling through to '—'.
      const relOf = t => fmtRel(typeof t === 'number' ? new Date(t).toISOString() : t);
      if (hh.healthy) {
        const age = hh.lastSuccessAt != null ? relOf(hh.lastSuccessAt) : 'just now';
        return ' <span class="dim">Last looked for due work ' + esc(/^(now|in .*)$/.test(age) ? 'just now' : age) + '</span>';   // "in 366d": the clock was set back since, less than one look ago
      }
      // Armed but not proven healthy: surface WHY, never a fake-green. A real tick error wins; otherwise we honestly
      // say we're still waiting for the first successful tick (no success timestamp yet).
      if (hh.lastTickError) return ' <span style="color:var(--bad)">The last look for due work failed: ' + esc(hh.lastTickError) + '. If this stays, restart StarNet.</span>';
      return ' <span class="dim">About to look for due work for the first time…</span>';
    }
    // Per-job DELIVERY OUTCOME (scheduler-audit): a routine can succeed while its channel notification fails — that
    // failure is durable (cron-store markDelivery) and must be visible, never swallowed. Show ONLY a failure (the
    // error string already carries the channel in [brackets]); a success or a never-delivered job shows nothing
    // (honest no-signal — we never invent a "delivered" state the job never attempted).
    function deliveryLine(j) {
      const pending = (Array.isArray(j.deliveryBacklog) ? j.deliveryBacklog : []).concat(j.finalization ? [j.finalization] : []).filter(f => f && f.state === 'pending');
      let line = '';
      if (pending.length) {
        // a routine the Commander PAUSED holds its results until resumed (cron-store deliveriesHeld): no retry is due — but a RUN NOW
        // pressed on it while paused (its receipt's pausedAtStart, review 7.1) is not held, and retries as any result does
        const held = j.enabled === false && j.state === 'paused' && pending.every(f => f.pausedAtStart !== true);
        const retry = pending.map(f => Date.parse(f.nextAttemptAt)).filter(Number.isFinite).sort((a, b) => a - b)[0];
        // the driver defers on UNDELIVERED results (cron-store undeliveredCount): one collapsed receipt stands for
        // itself plus every earlier result it superseded
        const undelivered = pending.reduce((n, f) => n + 1 + Math.max(0, Number(f.superseded) || 0), 0);
        line = '<div class="mc-detail">' + pending.length + ' result' + (pending.length === 1 ? '' : 's') + ' awaiting delivery' +
          (held ? ' · held until the schedule is resumed'
            : (retry ? ' · next retry ' + esc(wallClock(new Date(retry).toISOString())) : '') +
              (maxPendingDeliveries > 0 && undelivered >= maxPendingDeliveries ? ' · new runs deferred until the destination recovers' : '')) + '</div>';
      }
      if (j.lastDeliveryAt && j.lastDeliveryOk === false) line += '<div class="mc-detail" style="color:var(--bad)">✕ delivery failed — ' + esc(j.lastDeliveryError || 'notification could not be sent') +
        ' <span class="dim">' + esc(fmtRel(j.lastDeliveryAt)) + '</span></div>';
      return line;
    }
    // CONSECUTIVE-FAILURE AUTO-PAUSE (routine hardening, 2026-08-21): the store counts terminal failures in a row
    // and disables the job at the ceiling with disabledReason:'consecutive-failures'. Both fields come straight
    // off GET /api/cron (real store state) — a paused-by-failures row says so, and a still-enabled row with a
    // streak shows how close it is to the ceiling. Nothing is rendered for a clean job (honest no-signal).
    // what went wrong, in the words the chat uses for the same failure; one it cannot name keeps the station's own words
    function failureWords(raw) {
      if (raw === 'schedule-unfireable') return 'its time never comes — press RESCHEDULE and pick another time';
      const f = typeof Friendly !== 'undefined' ? Friendly.friendlyError(raw) : null;
      return f && f.kind && f.kind !== 'unknown' && f.userMessage ? f.userMessage : raw;
    }
    let maxConsecutive = 0;   // GET /api/cron .maxConsecutiveFailures (0 = the ceiling is off)
    let maxPendingDeliveries = 0;   // GET /api/cron .maxPendingDeliveries (0 = an older sidecar that does not say)
    function failureStreakLine(j) {
      const n = Number(j.consecutiveFailures) || 0;
      if (j.enabled === false && j.disabledReason === 'consecutive-failures') {
        return '<div class="mc-detail" style="color:var(--bad)">paused automatically after ' + n + ' failure' + (n === 1 ? '' : 's') + ' in a row' +
          (j.disabledAt ? ' <span class="dim">' + esc(fmtRel(j.disabledAt)) + '</span>' : '') +
          ' <span class="dim">— fix it, then ENABLE to clear the streak</span></div>';
      }
      if (n > 0 && j.enabled !== false) {
        return '<div class="mc-detail dim">' + n + ' failure' + (n === 1 ? '' : 's') + ' in a row' +
          (maxConsecutive > 0 ? ' — pauses at ' + maxConsecutive : '') + '</div>';
      }
      return '';
    }
    let scheduleLines = [];
    function row(j) {
      const on = j.enabled;
      const autoPaused = !on && j.disabledReason === 'consecutive-failures';
      // A SETTLED ONE-SHOT is DONE, not paused: the backend permanently refuses to re-arm it (planTick's
      // lastRunAt bar), so drawing "○ paused" with an ENABLE button promised a fire that can never happen —
      // ENABLE round-tripped and the row then read "● scheduled · next 3d ago" forever. RESCHEDULE (which
      // genuinely re-arms it with a fresh time) is the honest re-run path and stays.
      const completedOnce = !on && j.state === 'completed' && j.schedule && j.schedule.kind === 'once';
      // a one-shot someone STOPPED (review r7: cron-store state 'stopped') is settled too — never "○ paused" with an ENABLE that cannot re-arm it
      const stoppedOnce = !on && j.state === 'stopped' && j.schedule && j.schedule.kind === 'once';
      const failedOnce = !on && j.state === 'error' && j.schedule && j.schedule.kind === 'once' && !!j.lastRunAt;
      // real lease state off GET /api/cron (additive `inFlight`) — never synthesized client-side.
      const running = j.inFlight === true;
      const stateBadge = running ? '<span style="color:var(--gold)">● running</span>'
        : completedOnce ? '<span style="color:var(--good,var(--gold))">✓ completed</span>'
        : stoppedOnce ? '<span class="dim">■ stopped</span>'
        : failedOnce ? '<span style="color:var(--bad)">× failed</span>'
        : on && !j.waits && !schedulerArmed ? '<span class="dim">○ scheduling is off</span>'   // the switch above the list: nothing starts by itself (12-24)
        : on ? '<span style="color:var(--gold)">' + (j.waits ? '○ waiting' : '● scheduled') + '</span>'   // waits: no run starts until a person acts, and its own line says what for
        : autoPaused ? '<span style="color:var(--bad)">○ paused — failing</span>'
        : j.done === 'finished its repeats' ? '<span class="dim">✓ finished its repeats</span>' : '<span class="dim">○ paused</span>';
      // A routine can remain switched on while E-STOP has durably stood down the global scheduler: never a moving countdown for work the
      // host has proven will not fire, nor a "next 3m ago": the time of a run that is under way is its start, and one that is due is due now.
      const nextFireAt = Object.prototype.hasOwnProperty.call(j, 'nextFireAt') ? j.nextFireAt : on && schedulerArmed ? j.nextRunAt : null;
      const rel = nextFireAt ? fmtRel(nextFireAt) : '', past = / ago$|^now$/.test(rel);
      const next = !nextFireAt || j.waits || (past && running) ? '—' : past ? 'now' : esc(rel);   // one that waits for a person would not run then
      // R3 provenance: a routine minted from a recipe (meta.recipeId) shows "from recipe: <name>". Resolve the live
      // recipe name when we can; fall back to the id (never lies — a deleted recipe still shows its id). Tolerates
      // an absent meta (every pre-R3 job) — no badge then.
      const recipeId = j.meta && j.meta.recipeId;
      let fromRecipe = '';
      if (recipeId) {
        const rec = (typeof Recipes !== 'undefined' && Recipes.get) ? Recipes.get(recipeId) : null;
        fromRecipe = ' <span class="mc-from-recipe" title="made from a task in the Task library">❒ from Task library: ' + esc(rec ? rec.name : recipeId) + '</span>';
      }
      // UNATTENDED TERMINAL GRANT — a standing permission to run commands with nobody watching must be VISIBLE
      // on the row that holds it, not buried in the record. Absent/empty on every ungranted routine -> no badge.
      const grantsOf = Array.isArray(j.unattendedGrants) ? j.unattendedGrants : [];
      const grantBadge = (on2, label, title) => on2
        ? ' <span class="mc-term-grant" title="' + esc(title) + '" style="color:var(--warn,var(--gold))">' + label + '</span>'
        : '';
      // WHAT THE NEXT RUN GETS (0.17 review C5, C6): the station names the access it would go without, by the rule the run itself follows; the
      // rest is in force. A script that changed since it was allowed does not run at all.
      const paused = j.accessPaused || null;
      const inForce = g => !j.scriptChanged && grantsOf.indexOf(g) >= 0 && !(paused && paused.missing.indexOf(g) >= 0);
      const termBadge =
        (paused ? grantBadge(true, '⚠ access paused · review ' + (/^(?:model|provider|instructions)$/.test(paused.kind) ? paused.kind : 'access'),
          'Runs without ' + paused.missing.map(g => ({ workbench: 'the terminal', connectors: 'your connected tools', studio: 'images' })[g] || g).join(' and ') + ': ' + paused.why
          + (paused.kind === 'held' ? '' : '. Press REVIEW ACCESS to allow it again')) : '') +
        grantBadge(!!j.scriptChanged, '⚠ script changed', 'Review this version before the script runs again') +
        grantBadge(inForce('workbench'), '⌘ terminal', 'this schedule may run shell commands unattended') +
        grantBadge(inForce('connectors'), '⧉ connected tools', 'this schedule may use your connected tools unattended') +
        grantBadge(inForce('studio'), '▣ images', 'this schedule may make images unattended');
      // a routine made from a chat (the agent's routine.create) carries no grant, and the create form is the only other
      // place one is set — so images can be allowed on the row itself. A script-only routine never calls a model.
      // On one whose access is paused it gives back images alone; REVIEW ACCESS gives back all of it.
      const canAllowImages = !inForce('studio') && !j.noAgent && !j.scriptChanged;
      const skillCount = Array.isArray(j.skills) ? j.skills.length : 0;
      const runtimeBadge =
        grantBadge(!!j.noAgent, '⚙ script only', 'this schedule completes without calling a model') +
        grantBadge(!!j.script && !j.noAgent, '⚙ pre-check', 'a script decides whether the agent should wake') +
        // `skills` may be absent on a hand-seeded / older job — an undefined read here threw and the catch painted
        // "sidecar offline" over a perfectly live panel (stranded-user sweep, 2026-08-22). Guard every array read.
        grantBadge(skillCount > 0, '✦ ' + skillCount + ' skill' + (skillCount === 1 ? '' : 's'), 'saved skills preload on every run') +
        grantBadge(!!(j.contextFrom && j.contextFrom.length), '⇢ pipeline', 'starts from the results of other schedules') +
        grantBadge(j.enabledToolsets != null, '⊣ restricted tools', 'this schedule may use only some groups of tools') +
        grantBadge(String(j.deliver || 'local') !== 'local', '↗ delivery', 'results are delivered to approved destinations');
      // the cadence in words, with the exact expression kept as the tip — a beginner reads "every Tuesday
      // at 9:00 AM", and the audit string that actually fires the job is one hover away, never hidden.
      const sched = j.scheduleDisplay || '';
      const schedHuman = human(sched);
      const summary = j.runsLine === true && typeof WorkflowsWindow !== 'undefined'
        ? WorkflowsWindow.scheduleSummary?.(j, schedHuman, scheduleLines) : '';
      // a schedule can be given a model of its own (an agent can set one): changing its agent's model changes nothing here, so the card names it
      const ownModel = j.wire && j.wire.source === 'routine' && j.wire.model ? ' · runs on ' + esc(String(j.wire.model).split('/').pop()) : '';
      const repeated = (j.name || '') + ' · ';
      const detail = summary?.startsWith(repeated) ? summary.slice(repeated.length) : summary;
      const schedTz = j.schedule && j.schedule.kind === 'cron' ? String(j.schedule.tz || '') : '';
      const tzLabel = schedTz && schedTz !== deviceTz() ? ' [' + schedTz + ']' : '';
      // what a workflow's schedule waits for before it runs again. A one-time one whose time came meanwhile is still owed its run.
      const owed = on && j.schedule && j.schedule.kind === 'once' && new Date(j.schedule.runAt) <= Date.now();
      const waits = j.stepsChanged ? 'The steps of its workflow changed after this schedule was set. It does not run until you review them: open the workflow in WORK and press Review steps.' +
        (owed ? ' Its time has passed, so it runs once after your review.' : '') :
        j.workflowGone ? 'Its workflow is not on the station any more, so this schedule cannot run. Press Redo in Build Mode to bring it back, or delete the schedule.' +
        (owed ? ' Its time has passed, so it runs once when the workflow is back.' : '') :
        j.waits && j.waitsWhy ? esc(j.waitsWhy.charAt(0).toUpperCase() + j.waitsWhy.slice(1)) + '.' + (owed ? ' Its time has passed, so it runs once when that is done.' : '') : '';
      // a one-time run the station stopped under: the schedule starts it again by itself, so nobody has to
      const cutOff = j.runsAgain ? 'Its last run did not finish.' + (waits ? '' : ' It runs again from the start ' + esc(j.runsAgain) + '.') : '';
      return '<div class="mc-row" data-id="' + esc(j.id) + '" data-agent="' + esc(j.agentId || 'agent') + '" data-name="' + esc(j.name || '') + '" data-on="' + (on ? '1' : '0') + '" data-sched="' + esc(sched) + '" data-tz="' + esc(schedTz) + '">' +
        '<div class="mc-top"><b>' + esc(j.name || '(unnamed)') + '</b> <span class="dim"' +
          (schedHuman !== sched && !/^once at /.test(sched) ? ' title="' + esc(sched) + '"' : '') + '>' + esc((detail || schedHuman) + tzLabel) + '</span> ' + stateBadge + '<span class="rt-grants">' + termBadge + '</span>' + runtimeBadge + fromRecipe + '</div>' +
        '<div class="mc-url dim">' + (summary ? '' : runsLine(j) + ' · ') + 'next ' + next + ' · ' + (/>never run</.test(lastResult(j)) ? 'has not run yet' : 'last ' + lastResult(j)) + spendLine(j) + ownModel + '</div>' +
        (j.runsLine === true ? askedLine(j) : '') +
        (cutOff || waits ? '<div class="mc-detail">' + [cutOff, waits].filter(Boolean).join(' ') + '</div>' : '') +
        (j.lastError && !(waits && /review the steps|not on the station any more|no desk or computer on the station|names another agent/.test(j.lastError) && !/the rest was not started/.test(j.lastError)) ? '<div class="mc-detail">' + esc(failureWords(j.lastError)) + '</div>' : '') +
        failureStreakLine(j) +
        deliveryLine(j) +
        '<div class="mc-acts">' +
          '<button class="bb xs" data-act="run"' + (running ? ' disabled title="already running — one run per schedule"' : '') + '>▶ RUN NOW</button>' +
          // A settled one-shot can be rescheduled, never switched on again.
          ((completedOnce || stoppedOnce || failedOnce) ? '' : '<button class="bb xs" data-act="toggle">' + (on ? '⏸ DISABLE' : '▶ ENABLE') + '</button>') +
          '<button class="bb xs" data-act="history"' + (j.lastRunAt || j.runsAgain || j.cutOffAt ? '' : ' disabled title="no runs yet"') + '>☰ HISTORY</button>' +
          '<span class="rt-access" style="display:contents">' +
          (paused ? '<button class="bb xs" data-act="review-access" data-tip="Review the current model, task and saved permissions before confirming">REVIEW ACCESS</button>' :
            j.scriptChanged ? '<button class="bb xs" data-act="allow-script" title="the script file changed since you allowed it; StarNet shows you the new version and asks you to confirm">✓ ALLOW THIS VERSION</button>' : '') +
          (grantsOf.length ? '<button class="bb xs" data-act="revoke" title="stop this schedule using the terminal / your connected tools / making images">⌫ REVOKE ACCESS</button>' : '') +
          '</span>' +
          '<details class="rt-manage"><summary>MANAGE</summary><div class="mc-acts">' +
          '<button class="bb xs" data-act="edit">✎ EDIT TASK</button>' +
          '<button class="bb xs" data-act="resched">◷ RESCHEDULE</button>' +
          '<span class="rt-image-access" style="display:contents">' +
          (canAllowImages ? '<button class="bb xs" data-act="allow-images" title="let this schedule make images with nobody approving each one — each picture can cost money and counts toward your spend caps">▣ ALLOW IMAGES</button>' : '') +
          '</span>' +
          '<button class="bb xs danger" data-act="remove">✕ DELETE</button>' +
          '</div></details>' +
        '</div></div>';
    }
    // A roster save can change the grants on an open schedule. Repaint only the permission controls
    // so a task draft, reschedule picker, history or live run in the same list stays exactly where it is.
    function repaintAccess(jobs) {
      const byId = new Map(jobs.map(j => [j.id, j]));
      const view = document.createElement('div');
      drawn.clear();
      for (const el of listEl.querySelectorAll('.mc-row')) {
        const job = byId.get(el.dataset.id);
        if (!job) {
          el.querySelector('.rt-grants').textContent = ' ⚠ access unverified · reopen Schedules';
          el.querySelector('.rt-access').replaceChildren();
          el.querySelector('.rt-image-access').replaceChildren();
          continue;
        }
        view.innerHTML = row(job);
        for (const part of ['.rt-grants', '.rt-access', '.rt-image-access']) el.querySelector(part).replaceWith(view.querySelector(part));
      }
    }
    /* A SCHEDULE THAT STARTS OR ENDS WHILE THIS WINDOW IS OPEN shows on its row (it said "scheduled, never run" until someone reopened
       the window). Only a row that changed, and in it the facts above its keys and the keys themselves (what a key says and what it does are
       always from the same read): an open MANAGE, an editor, a history or a key waiting for its second press stays exactly as it is. */
    const drawn = new Map();   // schedule id -> the row it was last drawn from
    function repaintFacts(jobs) {
      const byId = new Map(jobs.map(j => [j.id, j]));
      const view = document.createElement('div');
      for (const el of listEl.querySelectorAll('.mc-row')) {
        const job = byId.get(el.dataset.id), html = job && row(job);
        if (!job || drawn.get(job.id) === html || (U.selecting && U.selecting(el))) continue;
        drawn.set(job.id, html);
        view.innerHTML = html;
        const next = view.querySelector('.mc-row'), acts = el.querySelector('.mc-acts'), nextActs = next.querySelector('.mc-acts');
        el.dataset.on = next.dataset.on;
        for (const act of ['run', 'history', 'toggle']) {
          const key = acts.querySelector('button[data-act="' + act + '"]'), want = nextActs.querySelector('button[data-act="' + act + '"]');
          if (key && key.textContent.startsWith('…')) continue;   // pressed, and still working on it
          if (key && !want) key.remove();
          else if (!key && want) acts.querySelector('button[data-act="run"]').after(want);
          else if (key && (key.disabled !== want.disabled || key.textContent !== want.textContent)) { const held = document.activeElement === key; key.replaceWith(want); if (held) want.focus({ preventScroll: true }); }
        }
        for (const part of ['.rt-access', '.rt-image-access']) {
          const was = acts.querySelector(part), now = nextActs.querySelector(part);
          if (was.textContent !== now.textContent && !was.querySelector('[data-armed]')) was.replaceWith(now);
        }
        while (el.firstElementChild !== acts) el.firstElementChild.remove();
        while (next.firstElementChild !== nextActs) el.insertBefore(next.firstElementChild, acts);
      }
    }
    // what a full paint shows beyond the rows: the switch, the stop, the storage, and which schedules there are
    const paintKey = j => JSON.stringify([!!j.enabled, !!j.halted, !!j.degraded, !!(j.scheduler && j.scheduler.held), j.jobs.map(x => x.id)]);
    const working = () => !!listEl.querySelector('.rt-edit, .rt-resched, .rt-hist, .rt-manage[open]') || !!(U.selecting && U.selecting(listEl));
    let painted = '', shown = false, stopLive = null, rereading = false;
    function onLive(snap) {
      if (!listEl.isConnected) { if (shown && stopLive) { stopLive(); stopLive = null; } return; }
      shown = true;
      const j = snap && !snap.error && snap.data;
      if (!j || fullRead) return;   // a full paint is on its way with a newer read
      if (paintKey(j) !== painted && !working()) { refresh(false, true); return; }
      listedJobs = j.jobs;
      repaintOpen(j);
    }
    // a read that set out before the event would answer with the time before it: it is superseded, not shared
    function reread() {
      if (QuerySpine.state('cron').pending) QuerySpine.invalidate('cron');
      rereading = true;
      QuerySpine.refresh('cron').catch(() => {}).then(() => { rereading = false; });
    }
    if (typeof QuerySpine !== 'undefined' && QuerySpine.subscribe) {
      stopLive = QuerySpine.subscribe('cron', onLive, { immediate: false, refresh: false });
      const live = U.follow ? U.follow(listEl, ['cron.fire', 'cron.result'], reread, () => rereading || fullRead) : null;
      if (H.ownLive) H.ownLive(body, 'schedules-live', () => { if (live) live.stop(); if (stopLive) { stopLive(); stopLive = null; } });
    }
    let refreshId = 0, fullRead = false, asked = false;
    listEl.addEventListener('starnet:roster-saved', () => {
      if (fullRead || listedJobs.some(j => !j.noAgent && j.unattendedGrants?.length)) refresh(true);
    });
    // the switch line above the list, and what the create form says about it: from one read, whoever asked for it
    const gateKey = j => JSON.stringify([!!(j && j.enabled), !!(j && j.halted), !!(j && j.degraded), !!(j && j.scheduler && j.scheduler.held), !!(j && j.switchUnread), !!(j && j.haltUnread)]);
    let gateShown = '';
    function paintGate(j) {
      const held = document.activeElement && document.activeElement.id === 'rt-arm';
      gateShown = gateKey(j);
      // the live cronArmed — feeds the create-confirm's honest arm-state line. A HALTED scheduler is not armed no
      // matter what the intent flag says, or the create-confirm promises a fire that an E-STOP is holding down.
      schedulerArmed = j && j.scheduler ? !j.scheduler.held : !!(j && j.enabled && !j.halted && !j.degraded);
      const createState = body.querySelector('#rt-create-state');
      // ONE ARM RULE (org P16): the line says what saving will really do — it turns a never-set switch on, never an explicit OFF
      // (GET /api/cron armSet), never an E-STOP. It names the switch by its key and the page it is on, as AUTOMATE labels it
      // (automation.js labels.routines = 'Schedules' — never an old page name no tab carries; org wire AUTO-P16-2)
      if (createState) createState.textContent = schedulerArmed ? 'Scheduling is on.'
        : (j && j.halted) ? 'Scheduling is stopped (E-STOP). Saving keeps it stopped: it runs only after you press ▶ TURN SCHEDULING ON in Schedules.'
        : (j && j.degraded) ? 'Scheduling paused. Open Schedules to recover your saved jobs.'
        : (j && j.switchUnread) ? 'Scheduling is off: its saved switch could not be read. Press ▶ TURN SCHEDULING ON in Schedules, or nothing runs by itself.'
        : (j && j.armSet) ? 'Scheduling is off — you turned it off. Saving keeps it off: press ▶ TURN SCHEDULING ON in Schedules when you want it to run.'
        : 'Scheduling is off. Saving turns it on for the whole station, so every saved schedule runs at its time.';
      maxConsecutive = (j && Number(j.maxConsecutiveFailures)) || 0;
      maxPendingDeliveries = (j && Number(j.maxPendingDeliveries)) || 0;
      // DEGRADED STORE (routine hardening, 2026-08-21): GET /api/cron carries `degraded` when cron.jobs.json AND
      // its .bak were both unreadable at boot. The sidecar quarantined the file, froze the scheduler, and refuses
      // to persist an empty list until the Commander accepts the loss. Say so loudly; the one action is explicit.
      const degraded = j && j.degraded;
      const degradedBlock = degraded
        ? '<div class="brief-block" style="border-left-color:var(--bad);margin-bottom:8px">' +
            '<div class="brief-k" style="color:var(--bad)">✕ THE SCHEDULES FILE IS DAMAGED</div>' +
            '<div class="brief-v">The saved schedules file could not be read and no backup was usable. It was moved aside, <b>not erased</b>, and ' +
            'schedules are frozen so nothing is overwritten.' +
            (degraded.quarantinePath ? '<div class="dim" style="margin-top:4px;word-break:break-all">The damaged copy: ' + esc(degraded.quarantinePath) + '</div>' : '') +
            '<div class="dim" style="margin-top:4px">Restore that file as cron.jobs.json and restart, or accept the loss to start over.</div>' +
            '<div style="margin-top:8px"><button class="bb xs danger" id="rt-degraded-clear">✕ ACCEPT LOSS AND CONTINUE</button></div>' +
          '</div></div>'
        : '';
      // HONEST disabled-state + one-click ENABLE (G4.6): when the scheduler is OFF, say plainly that routines
      // will NOT fire and offer a one-click ENABLE that arms the live timer (no env edit / restart). When ON,
      // show the armed state + a DISABLE control. `enabled` comes straight from GET /api/cron (the live
      // cronArmed), so the badge reflects a runtime arm/disarm immediately.
      // G4.6 — when OFF, this is not a whisper: promote it to a .brief-block banner (same vocabulary the quest
      // APPROVE ask uses) with the ▶ TURN SCHEDULING ON action inline, so "saved but won't fire" reads loudly and
      // the fix is one click away. When ON, the calm one-liner + DISABLE control is enough. `#rt-arm`/data-arm
      // stay identical so the arm/disarm wiring below binds unchanged.
      // E-STOP WINS OVER `enabled` (bug-sweep P0). GET /api/cron carries `halted` — the durable stand-down written
      // by the emergency stop. `enabled` still records the user's ARM INTENT while halted, so rendering off
      // `enabled` alone printed "● scheduler armed — routines fire automatically" over a frozen timer. Say the
      // truth loudly and offer the one-click lift (POST /api/cron/arm {enabled:true} clears the halt server-side,
      // which is exactly what the existing #rt-arm data-arm="1" handler already does). Mirrors windows/loops.js.
      gateEl.innerHTML = degradedBlock + (j && j.halted
        ? '<div class="brief-block" style="border-left-color:var(--bad);margin-bottom:8px">' +
            '<div class="brief-k" style="color:var(--bad)">✕ SCHEDULING IS STOPPED (E-STOP)</div>' +
            '<div class="brief-v">' + (j.haltUnread ? 'The saved E-STOP was damaged and could not be read, so StarNet stays stopped. Your schedules are saved but <b>will not run</b> until you turn scheduling on.'
              : 'Your schedules are saved but <b>will not run</b> — an emergency stop is on, and it stays on after a restart.') +
            '<div style="margin-top:8px"><button class="bb xs" id="rt-arm" data-arm="1">▶ TURN SCHEDULING ON</button></div>' +
          '</div></div>'
        : degraded ? '<span class="dim">Scheduling is paused until storage recovery.</span>'
        : schedulerArmed
        ? '<div class="brief-block rt-switch"><div><div class="brief-k">● SCHEDULING IS ON</div>' +
          tickHealthLine(j) + '</div><button class="bb xs" id="rt-arm" data-arm="0">⏸ TURN SCHEDULING OFF</button></div>'
        : '<div class="brief-block rt-switch rt-off"><div><div class="brief-k">○ SCHEDULING IS OFF</div>' +
            '<div class="brief-v">' + (j && j.switchUnread ? 'The saved switch was damaged and could not be read, so StarNet left scheduling off. ' : '') + 'Saved jobs <b>will not run</b> automatically.</div></div>' +
            '<button class="bb xs" id="rt-arm" data-arm="1">▶ TURN SCHEDULING ON</button></div>');
      const degradedBtn = gateEl.querySelector('#rt-degraded-clear');
      if (degradedBtn) degradedBtn.addEventListener('click', async () => {
        degradedBtn.disabled = true; degradedBtn.textContent = '… accepting';
        try {
          const r = await Harness.api.post('/api/cron/degraded/clear', { confirm: true });
          if (r.ok) { notify('started with an empty schedules file — the damaged copy stays on disk', 'warn'); sfx('click'); }
          else { notify('could not start a new schedules file: ' + Harness.api.why(r), 'warn'); sfx('bad'); }
        } catch (_) { notify('could not reach the station — the schedules file was not changed', 'warn'); sfx('bad'); }
        refresh();
      });
      const armBtn = gateEl.querySelector('#rt-arm');
      if (armBtn) armBtn.addEventListener('click', async () => {
        const want = armBtn.dataset.arm === '1';
        armBtn.disabled = true; armBtn.textContent = want ? '… turning on' : '… turning off';
        try {
          const r = await Harness.api.post('/api/cron/arm', { enabled: want });
          if (r.ok) { notify(want ? 'scheduling is on — your schedules run at their times' : 'scheduling is off', want ? 'good' : 'warn'); sfx('click'); }
          else { notify('could not change scheduling: ' + Harness.api.why(r), 'warn'); sfx('bad'); }
        } catch (_) { notify('could not reach the station — scheduling was not changed', 'warn'); sfx('bad'); }
        refresh();   // re-render the badge from the authoritative GET /api/cron enabled
      });
      if (held) gateEl.querySelector('#rt-arm')?.focus({ preventScroll: true });
    }
    // the list waits for someone working in it; the switch line does not (it said SCHEDULING IS ON over an E-STOP while a MANAGE was open)
    function repaintOpen(j) {
      if (gateKey(j) !== gateShown && !gateEl.querySelector('#rt-arm')?.disabled) paintGate(j);
      repaintFacts(j.jobs);
    }
    // `quiet` = the station changed by itself: such a paint never lands on an editor opened meanwhile, and a failed one says nothing
    async function refresh(accessOnly = false, quiet = false) {
      if (!accessOnly) { fullRead = true; if (!quiet) asked = true; }   // a pending full paint must survive a newer read
      const id = ++refreshId;
      try {
        // A pending widget poll may predate a station pause or scheduling edit.
        // Supersede it so neither this window nor the rail accepts the old reply.
        if (typeof QuerySpine !== 'undefined' && QuerySpine.state?.('cron')?.pending) QuerySpine.invalidate('cron');
        // Publish the same read-back to the widget rail and every scheduler consumer.
        // Otherwise create/arm/pause updates this panel while NEXT ROUTINE lags a full poll.
        const j = typeof QuerySpine !== 'undefined' && QuerySpine.refresh
          ? (await QuerySpine.refresh('cron')).data : await Harness.api.get('/api/cron');
        if (id !== refreshId) return;
        const jobs = (j && j.jobs) || [];
        if (!fullRead) { repaintAccess(jobs); return; }
        listedJobs = jobs;
        if (!asked && working()) { repaintOpen(Object.assign({}, j, { jobs })); return; }
        painted = paintKey(Object.assign({}, j, { jobs }));
        const from = body.querySelector('#rt-context'); if (from) from.innerHTML = contextPicks(contextTicked(from).filter(x => jobs.some(r => r.id === x)), jobs);
        const at = document.activeElement, atRow = at && listEl.contains(at) && at.closest('.mc-row'), atKey = !atRow ? '' : at.dataset.act ? 'button[data-act="' + at.dataset.act + '"]' : at.localName === 'summary' ? '.rt-manage > summary' : '';
        scheduleLines = jobs.some(job => job?.runsLine) ? startLines() : [];
        paintGate(j);
        // a press on one row never throws away what is being typed under another: the open form goes back under its own row
        const form = listEl.querySelector('.rt-edit, .rt-resched'); let formRow = form;
        while (formRow && !formRow.matches('.mc-row')) formRow = formRow.previousElementSibling;
        drawn.clear();
        if (jobs.length) { listEl.innerHTML = jobs.map((j, i) => (drawn.set(j.id, row(j)), drawn.get(j.id)).replace('<div class="mc-row"', '<div class="mc-row" style="--ci:' + i + '"')).join(''); }
        else {
          listEl.innerHTML = '<div class="empty-state"><span class="es-glyph" aria-hidden="true">' +
            (typeof RailIcons !== 'undefined' ? RailIcons.svg('clock') : '◷') + '</span>' +
            '<b>NO SCHEDULED JOBS YET</b><span>Try a daily briefing or a weekly recap.</span></div>';
        }
        const under = formRow && Array.from(listEl.querySelectorAll('.mc-row')).find(r => r.dataset.id === formRow.dataset.id);
        if (under) { under.after(form); under.querySelector('button[data-act="' + (form.matches('.rt-edit') ? 'edit' : 'resched') + '"]')?.classList.add('on'); }
        positionOut();   // re-slot a live RUN NOW result under its row after the list re-renders (P0 #11)
        if (atKey) Array.from(listEl.querySelectorAll('.mc-row')).find(r => r.dataset.id === atRow.dataset.id)?.querySelector(atKey)?.focus({ preventScroll: true });
      } catch (_) {
        if (id !== refreshId) return;
        if (!fullRead) { repaintAccess([]); return; }
        if (!asked) return;
        schedulerArmed = false;
        listedJobs = []; painted = '';
        const createState = body.querySelector('#rt-create-state');
        if (createState) createState.textContent = 'Scheduling status could not be checked. Reconnect to the station before relying on an automatic run.';
        listEl.innerHTML = '<div class="mc-detail">The station is not answering. Your schedules show here once it is back.</div>';
      } finally { if (id === refreshId) fullRead = asked = false; }
    }

    // SELF-INITIATION: the agent reasons out a few standing-job proposals from the dossier, the Commander approves
    // the ones they want (a Dialogue beat), and each approved one is created via POST /api/cron — then we refresh
    // the list so the new routines appear inline. An explicit ask, always allowed (it's the manual counterpart to
    // the one-time proactive offer). Falls back gracefully if the engine/store isn't present.
    if (propBtn) propBtn.addEventListener('click', async () => {
      if (typeof AutoJobStore === 'undefined' || !AutoJobStore.propose) { notify('self-initiation is unavailable', 'warn'); return; }
      propBtn.disabled = true; sfx('click');
      // the page may have been left and opened again by then: the line goes to the one that is open, else it is a notice
      const say = line => { const at = document.getElementById('rt-propose-note'); if (at) at.textContent = line; else if (line && !/…$/.test(line)) notify(line); };
      try {
        const r = await AutoJobStore.propose({ say });
        if (r && r.scheduled) { notify(r.scheduled + ' schedule' + (r.scheduled === 1 ? '' : 's') + ' added', 'good'); refresh(); }
      } catch (_) {} finally { propBtn.disabled = false; }
    });

    /* live schedule preview (debounced) — the honest "next fires", straight from the server math. Bound
       as a function so the RESCHEDULE editor previews through the IDENTICAL path: two implementations of
       "when does this run" would eventually disagree, and this panel's entire job is to be right about it. */
    function wirePreview(inp, pvEl, scheduleTz) {
      let pvTimer = null, previewRevision = 0, previewAbort = null;
      inp.addEventListener('input', () => {
      clearTimeout(pvTimer);
      if (previewAbort) { previewAbort.abort(); previewAbort = null; }
      const revision = ++previewRevision;
      const v = inp.value.trim();
      if (!v) { pvEl.textContent = ''; return; }
      pvEl.textContent = 'Checking next run…';
      pvTimer = setTimeout(async () => {
        const controller = new AbortController(); previewAbort = controller;
        const timeout = setTimeout(() => controller.abort(), 15000);
        const current = () => revision === previewRevision && inp.value.trim() === v && pvEl.isConnected !== false;
        try {
          // tz honesty in the PREVIEW too: the create POST sends the device zone, so a preview computed
          // without it would quote a different 9:00 than the routine will actually keep.
          const response = await Harness.api.post('/api/cron/preview', { schedule: v, tz: scheduleTz === undefined ? deviceTz() : scheduleTz }, { signal: controller.signal });
          const r = response.j;
          if (!current()) return;
          if (response.ok && r.ok === true) {
            if (!Array.isArray(r.next) || r.next.some(t => !Number.isFinite(Date.parse(String(t))))) throw new Error('Invalid preview response');
            // show the LOCAL wall-clock time the routine fires (with its tz), not just a relative delta, so a
            // cron schedule reads honestly across DST (e.g. "next: 9:00 AM EDT (in 3h)"). Falls back to the
            // relative-only line when the server didn't supply a localNext (interval/once).
            const ln = Array.isArray(r.localNext) ? r.localNext : [];
            const tzNote = (r.kind === 'cron' && r.tz && r.tz !== 'UTC' && r.tz !== deviceTz()) ? ' <span class="dim">[' + esc(r.tz) + ']</span>' : '';
            const nxt = r.next.slice(0, 1).map((t, i) => {
              // r.next carries the AUTHORITATIVE instants; r.localNext is the server rendering them in the
              // SCHEDULE's zone, which for an interval or a one-shot is UTC. Rendering the same instant in
              // the VIEWER's zone stops the panel printing "9:30 PM UTC" under a picker that says 5:30 PM —
              // same moment, two clocks, and the beginner has no way to know that. Server text is the
              // fallback whenever the runtime won't give us a zone.
              const local = esc(wallClock(t) || ln[i] || '');
              return local ? (local + ' <span class="dim">(' + esc(fmtRel(t)) + ')</span>') : esc(fmtRel(t));
            }).join(', ');
            pvEl.innerHTML = nxt ? '<span class="rt-next-label">Next run</span> ' + nxt : 'No upcoming run for this schedule.';
          }
          // the station's own reason (a bad schedule's error, or a gate refusal's sentence), never "unrecognized" for a refusal
          else pvEl.innerHTML = '<span style="color:var(--bad)">' + esc(response.ok ? 'unrecognized schedule' : Harness.api.why(response)) + '</span>';
        } catch (_) { if (current()) pvEl.textContent = 'Could not check the next run. Edit the schedule to retry.'; }
        finally { clearTimeout(timeout); if (previewAbort === controller) previewAbort = null; }
      }, 300);
      });
    }
    const schedInp = body.querySelector('#rt-sched'), pvEl = body.querySelector('#rt-preview');
    wirePreview(schedInp, pvEl);

    /* Mount the WHEN picker LAST of the create-form wiring, so the seed value it types into #rt-sched
       lands on a preview listener that already exists — the form opens showing a real server-computed
       "next fires" for its default (every day, 9:00 AM) instead of an empty line. */
    const picker = (typeof SchedPicker !== 'undefined')
      ? SchedPicker.mount(body.querySelector('#rt-when'), { onChange: () => sfx('click') })
      : null;
    body._rtPicker = picker;   // AUTOMATION.openDraft pre-selects a takeover's suggested cadence through set()

    body.querySelector('#rt-agent-select').addEventListener('change', e => {
      const v = String(e.target.value || '');
      if (v.indexOf('line:') === 0) { routineLineKey = v.slice(5); sfx('click'); return; }   // RUN BY a workflow (org P16)
      routineLineKey = null;
      const btn = Array.from(body.querySelectorAll('.rt-agent-btn')).find(b => b.dataset.agent === v); if (btn) btn.click();
    });
    body.querySelectorAll('.rt-agent-btn').forEach(btn => btn.addEventListener('click', () => {
      routineAgentId = btn.dataset.agent || 'agent';
      routineLineKey = null;
      body.querySelector('#rt-agent-select').value = routineAgentId;
      const input = body.querySelector('#rt-agent');
      if (input) input.value = routineAgentId;
      body.querySelectorAll('.rt-agent-btn').forEach(b => {
        const on = b.dataset.agent === routineAgentId;
        b.classList.toggle('active', on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
      sfx('click');
    }));

    /* RESCHEDULE — the same WHEN picker, inline under the row, opened on the routine's CURRENT schedule.
       It patches only `schedule`; the update route retains the saved zone, so
       the routine keeps its id, its history and its grants — moving a routine an hour used to mean
       deleting it and re-creating it from scratch. */
    function closeResched() {
      listEl.querySelectorAll('.rt-resched').forEach(el => el.remove());
      listEl.querySelectorAll('button[data-act="resched"]').forEach(b => b.classList.remove('on'));
    }

    function closeEdit() {
      listEl.querySelectorAll('.rt-edit').forEach(el => el.remove());
      listEl.querySelectorAll('button[data-act="edit"]').forEach(b => b.classList.remove('on'));
    }
    function openEdit(rowEl, id, btn) {
      const job = listedJobs.find(j => j.id === id);
      if (!job) { notify('could not load this schedule — refresh and try again', 'warn'); return; }
      const host = document.createElement('div');
      host.className = 'rt-edit mc-form';
      // RUN AS — reassign a routine to another crew member without asking the lead in COMMS (user feedback
      // 10-03: recipe schedules landed on the Overseer and could only be moved by chat). A routine whose agent
      // left the station keeps its own id as an option, so opening the form never silently retargets it.
      const curAgent = job.agentId || 'agent';
      const runAsOpts = roster.map(a => ({ id: a.id, name: a.name || a.id }));
      if (!runAsOpts.some(a => a.id === curAgent)) runAsOpts.unshift({ id: curAgent, name: curAgent + ' (not on station)' });
      // A WORKFLOW'S SCHEDULE starts it at step 1. Who works and on what are the steps' own, so this form does not ask for them again:
      // another agent here made a schedule that could never start, and other words were nowhere to be seen in WORK (12-22).
      const flow = savedFlow(job), flowAgent = stepAgent(job);
      const flowNote = !flow ? '' : '<div class="mc-detail" data-edit-flow>This schedule starts the workflow' + (flowOf(job)?.name ? ' <b>' + esc(flowOf(job).name) + '</b>' : '') +
        '. Its steps, instructions and agents are changed in WORK. The time is changed with RESCHEDULE.' +
        (flowAgent ? '<br>Step 1 is ' + esc(agentLabel(flowAgent)) + ' now, and this schedule still names ' + esc(agentLabel(curAgent)) + ', so it cannot start. SAVE CHANGES puts ' + esc(agentLabel(flowAgent)) + ' back.' : '') + '</div>';
      const runAsField = job.noAgent || flow ? '' :
        '<label class="sn-menu-field">Run as<select class="key-input" data-edit-agent>' +
          runAsOpts.map(a => '<option value="' + esc(a.id) + '"' + (a.id === curAgent ? ' selected' : '') + '>' + esc(a.name) + '</option>').join('') +
        '</select></label>';
      host.innerHTML = flowNote +
        '<label class="sn-menu-field">Name<input class="key-input" data-edit-name maxlength="80" autocomplete="off"></label>' + runAsField +
        '<label class="sn-menu-field">' + (flow ? 'What should its runs ask for?' : 'What should it do?') + '<textarea class="key-input" data-edit-prompt rows="5" maxlength="' + EDIT_PROMPT_MAX + '" style="resize:vertical"></textarea></label>' +
        (flow && stepText(job) ? '<div class="dim" data-edit-request></div><div class="mc-acts" data-edit-same><button class="bb xs" data-edit="step">USE STEP 1 ONLY</button></div>' : '') +
        // the CREATE form's own field (#rt-context), so a stale upstream can be taken away here (routine-deps)
        '<div class="sn-menu-field" role="group" aria-label="Results from other schedules">Results from other schedules<div class="rt-from" data-edit-context>' + contextPicks(job.contextFrom, listedJobs, id) + '</div></div>' +
        '<div class="mc-detail" data-edit-error role="alert" hidden></div>' +
        '<div class="mc-acts"><button class="bb xs" data-edit="save">✓ SAVE CHANGES</button>' +
        // shown only after the desk did not keep a granted routine's permissions through this change (review2 #2)
        '<button class="bb xs danger" data-edit="save-without" style="display:none" title="save this change, and the schedule stops doing what it was allowed to do with nobody watching">SAVE WITHOUT ITS PERMISSIONS</button>' +
        '<button class="bb xs" data-edit="cancel">CANCEL</button></div>';
      rowEl.insertAdjacentElement('afterend', host);
      btn.classList.add('on');
      const nameEl = host.querySelector('[data-edit-name]');
      const promptEl = host.querySelector('[data-edit-prompt]');
      const errorEl = host.querySelector('[data-edit-error]');
      const cancelBtn = host.querySelector('[data-edit="cancel"]');
      const withoutBtn = host.querySelector('[data-edit="save-without"]');
      const contextEl = host.querySelector('[data-edit-context]');
      nameEl.value = job.name || '';
      promptEl.value = job.prompt || '';
      const requestEl = host.querySelector('[data-edit-request]');
      const sayRequest = () => {
        if (!requestEl) return;
        requestEl.textContent = requestNote(job, promptEl.value);
        host.querySelector('[data-edit-same]').style.display = plainText(promptEl.value) === stepText(job) ? 'none' : '';
      };
      promptEl.addEventListener('input', sayRequest);
      sayRequest();
      nameEl.focus();
      // What this form showed for each field. The station refuses a change to a field that says something else by now, and the
      // form then says what stands there: another window's or an agent's edit is never replaced unseen (12-23).
      const shown = { name: job.name || '', prompt: job.prompt || '', agentId: job.agentId || '', contextFrom: job.contextFrom || [] };
      const nowSays = { name: v => 'The name is now “' + v + '”.', prompt: v => (flow ? 'Its runs now ask for: “' : 'The instructions now say: “') + v + '”', agentId: v => 'It now runs as ' + agentLabel(v || 'agent') + '.',
        contextFrom: v => (v || []).length ? 'It now reads from ' + contextNames(v, listedJobs) + '.' : 'It no longer reads from other schedules.' };
      host.addEventListener('click', async ev2 => {
        const action = ev2.target.closest('button[data-edit]'); if (!action) return;
        if (editSaving) return;
        if (action.dataset.edit === 'cancel') { sfx('click'); closeEdit(); return; }
        if (action.dataset.edit === 'step') { sfx('click'); promptEl.value = stepText(job); sayRequest(); promptEl.focus(); return; }
        const name = nameEl.value.trim(), prompt = plainText(promptEl.value) === plainText(shown.prompt) ? shown.prompt : promptEl.value.trim();
        const ctx = contextEdit(shown.contextFrom, contextTicked(contextEl).join(','));
        const error = !name ? 'give this schedule a name' : (!prompt && !job.script ? (flow ? 'write what its runs ask for' + (stepText(job) ? ', or use step 1 only' : '') : 'enter instructions for this schedule') : '')
          || (ctx.bad.length ? '"' + ctx.bad[0].slice(0, 60) + '" is not a schedule ID' : ctx.list.length > CONTEXT_MAX ? CONTEXT_FULL : '')
          || (utf8Bytes(JSON.stringify({ id, patch: { name, prompt } })) > EDIT_BODY_MAX ? 'these instructions are too long (the station accepts up to 64 KB) — shorten them' : '');
        if (error) { errorEl.textContent = error; errorEl.hidden = false; sfx('bad'); return; }
        // Only send changed fields. An agent may have edited the other field since this form opened;
        // posting both old values would silently undo that newer edit.
        const patch = {};
        if (name !== shown.name) patch.name = name;
        if (prompt !== shown.prompt) patch.prompt = prompt;
        const agentEl = host.querySelector('[data-edit-agent]');
        if (agentEl && agentEl.value && agentEl.value !== (shown.agentId || 'agent')) patch.agentId = agentEl.value;
        if (flowAgent) patch.agentId = flowAgent;
        if (ctx.changed) patch.contextFrom = ctx.list;   // sent only when changed, like the fields above
        if (!Object.keys(patch).length) { closeEdit(); return; }
        const withoutGrants = action.dataset.edit === 'save-without';
        const restLabel = action.textContent;
        editSaving = true;
        action.disabled = true; action.textContent = '… saving';
        cancelBtn.disabled = true;
        errorEl.hidden = true;
        withoutBtn.style.display = 'none';   // .bb.xs is inline-flex, which a [hidden] attribute would not hide
        try {
          // WHAT IT WAS ALLOWED FOR (fix-sec2, review2 #2): a routine's unattended permissions were given for what it
          // runs. A new task or a new agent keeps them only with a yes at the desk; when that is declined, the change can
          // still be saved without them (taking a permission away never needs the desk). That second choice is this form's
          // own SAVE WITHOUT ITS PERMISSIONS button, shown with the reason, never a native dialog.
          // routine-deps: a NEW upstream is new text for them too; letting one go (or reordering) keeps them with no question
          const holds = !withoutGrants && Array.isArray(job.unattendedGrants) && job.unattendedGrants.length > 0 && ('prompt' in patch || 'agentId' in patch || ('contextFrom' in patch && ctx.adds.length > 0));
          const was = Object.fromEntries(Object.keys(patch).map(k => [k, shown[k]]));
          const response = await Harness.api.post('/api/cron/update', holds ? { id, patch, was, keepGrants: true } : { id, patch, was });
          if (!response.ok && response.j && response.j.code === 'routine_changed') {
            const now = response.j.job || {};
            errorEl.textContent = 'Not saved: this schedule was changed somewhere else while this form was open. ' + (response.j.fields || []).map(k => nowSays[k] ? nowSays[k](now[k]) : '').filter(Boolean).join(' ') +
              ' Save again to replace that with what you have here, or cancel to keep it.';
            errorEl.hidden = false; sfx('bad');
            for (const k of response.j.fields || []) shown[k] = now[k] || (k === 'contextFrom' ? [] : '');
            return;
          }
          if (holds && !response.ok && (response.code === 'desk_confirm_required' || response.code === 'desk_only' || response.code === 'desk_locked')) {
            errorEl.textContent = 'Not saved: ' + Harness.api.why(response) + ', so this schedule cannot keep its unattended permissions through this change. ' +
              'You can save it without them: it keeps running on its schedule, but no longer does what it was allowed to do with nobody watching.';
            errorEl.hidden = false; withoutBtn.style.display = ''; sfx('bad');
            return;
          }
          const result = response.j;
          if (!response.ok) throw new Error('changes were not saved: ' + Harness.api.why(response));
          // a list is read back by its items (the station stores contextFrom as it was sent, already normalized here)
          const savedAs = (got, want) => Array.isArray(want) ? JSON.stringify((Array.isArray(got) ? got : []).map(String)) === JSON.stringify(want) : got === want;
          if (!result.job || Object.keys(patch).some(k => !savedAs(result.job[k], patch[k]))) throw new Error('could not verify the saved changes');
          const dropped = Array.isArray(result.grantsDropped) ? result.grantsDropped : [];
          notify(dropped.length ? 'schedule updated — it no longer works unattended, because what it runs changed' : 'schedule updated', 'good'); sfx('click'); closeEdit(); refresh();
        } catch (e) {
          errorEl.textContent = (e && e.message) || 'could not reach the station — changes were not saved';
          errorEl.hidden = false; sfx('bad');
          if (withoutGrants) withoutBtn.style.display = '';   // that choice is still open
        } finally {
          editSaving = false;
          action.disabled = false; action.textContent = restLabel;
          cancelBtn.disabled = false;
        }
      });
    }
    function openResched(rowEl, id, btn) {
      const host = document.createElement('div');
      host.className = 'rt-resched';
      host.innerHTML =
        '<div class="rt-when-k">When should it run?</div>' +
        (typeof SchedPicker !== 'undefined' ? SchedPicker.html({ compact: true }) : '<input class="key-input" data-sp-input autocomplete="off">') +
        '<div class="rt-resched-pv"></div>' +
        '<div class="mc-acts"><button class="bb xs" data-resched="save">✓ SAVE SCHEDULE</button>' +
        '<button class="bb xs" data-resched="cancel">CANCEL</button></div>';
      rowEl.insertAdjacentElement('afterend', host);
      btn.classList.add('on');
      const savedTz = rowEl.dataset.tz || '';
      const zoneLabel = host.querySelector('.sp-tz');
      if (zoneLabel && savedTz !== deviceTz()) zoneLabel.textContent = 'repeats in ' + (savedTz || 'the station’s time') + ' · just once is your time';
      const inp = host.querySelector('[data-sp-input]'), pv = host.querySelector('.rt-resched-pv');
      if (inp && pv) wirePreview(inp, pv, savedTz);
      const p = (typeof SchedPicker !== 'undefined') ? SchedPicker.mount(host, {}) : null;
      if (p) p.set(rowEl.dataset.sched || '');
      else if (inp) { inp.value = String(rowEl.dataset.sched || '').replace(/^cron /, ''); inp.dispatchEvent(new Event('input', { bubbles: true })); }
      host.scrollIntoView({ block: 'nearest' });   // its SAVE key opened under the window's edge
      host.addEventListener('click', async ev2 => {
        const b = ev2.target.closest('button[data-resched]'); if (!b) return;
        if (b.dataset.resched === 'cancel') { sfx('click'); closeResched(); return; }
        const value = (p ? p.value() : (inp ? inp.value : '')).trim();
        if (!value) { sfx('bad'); notify('pick a schedule first', 'warn'); return; }
        b.disabled = true; b.textContent = '… saving';
        // A RESCHEDULE CLAIM MUST BE PROVEN: fetch resolves on 4xx, so a rejected schedule would otherwise
        // toast "rescheduled" over a routine still firing on its old time.
        try {
          const res = await Harness.api.post('/api/cron/update', { id, patch: { schedule: value } });
          const r = res.j;
          const off = !!(r && r.job && r.job.enabled === false);   // a finished or paused job stays off until ENABLE, whatever its new time
          if (res.ok) { notify('rescheduled — ' + human((r.job && r.job.scheduleDisplay) || value) + (off ? '. It is paused: press ENABLE so it runs' : ''), off ? 'warn' : 'good'); sfx('click'); closeResched(); }
          else { notify('could not reschedule: ' + Harness.api.why(res) + ' — it still runs on its old schedule', 'warn'); sfx('bad'); b.disabled = false; b.textContent = '✓ SAVE SCHEDULE'; return; }
        } catch (_) {
          notify('could not reach the station — the schedule was NOT changed', 'warn'); sfx('bad');
          b.disabled = false; b.textContent = '✓ SAVE SCHEDULE'; return;
        }
        refresh();
      });
    }

    /* RUN HISTORY (2026-10-01): one routine's past runs, newest first, from GET /api/cron/history — each line is
       that run's own durable record (status, when, how long, spend, tool calls, error). A list redraw closes it. */
    function historyLine(r) {
      // the row's own outcome (RunOutcome.ofRow), as the card reads the job's: a reply the provider cut ended 'done' and read "✓ ok"
      const oc = typeof RunOutcome !== 'undefined' ? RunOutcome.ofRow(r) : { ok: r.reason === 'done', outcome: '', failureCode: '' };
      const ok = oc.ok;
      const cost = RunOutcome.costWords(r, r.usd) + (r.firstStep ? ' for step 1' : '');   // an interrupted run's spend was never reconciled (runstore spendUnknown): never $0
      const secs = Math.round((Number(r.durationMs) || 0) / 1000);
      const took = secs >= 60 ? Math.floor(secs / 60) + 'm ' + (secs % 60) + 's' : secs + 's';
      const tools = Number(r.toolsOk) || 0, files = Number(r.artifacts) || 0;
      // a run someone STOPPED is no failure (review r7): the neutral '■', never the red ✕ a crash gets
      return '<div class="mc-detail">' + (r.working ? '<span class="dim">still working</span>' : ok ? '<span class="pos">✓ ok</span>' : endMark(oc.outcome, oc.outcome === 'stopped' ? '' : oc.failureCode, r.reason)) +
        ' <span class="dim">' + esc(r.at ? new Date(r.at).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '') +
        ' · ' + took + ' · ' + cost + ' · ' + tools + ' tool call' + (tools === 1 ? '' : 's') +
        (files ? ' · ' + files + ' file' + (files === 1 ? '' : 's') : '') + '</span>' +
        (r.error && !ok && !r.working ? '<div class="dim">' + esc(String(failureWords(r.error)).slice(0, 240)) + '</div>' : '') +
        // (2026-10-09) every past run opens the run itself — its session holds what it said and did
        (r.runId ? ' <button class="bb xs" data-act="open-run" data-run="' + esc(r.runId) + '" data-stream="' + esc(r.streamId || ('cron-' + r.runId)) + '">OPEN</button>' : '') + '</div>';
    }
    async function toggleHistory(rowEl, id, btn) {
      const open = rowEl.querySelector('.rt-hist');
      if (open) { open.remove(); btn.classList.remove('on'); return; }
      btn.classList.add('on');
      const box = document.createElement('div'); box.className = 'rt-hist'; box.innerHTML = '<div class="mc-detail dim">loading…</div>';
      rowEl.appendChild(box);
      try {
        const h = await Harness.api.get('/api/cron/history?id=' + encodeURIComponent(id) + '&limit=10');
        if (!box.isConnected) return;
        const runs = (h && h.ok && Array.isArray(h.runs)) ? h.runs : null;
        box.innerHTML = runs == null ? '<div class="mc-detail" style="color:var(--bad)">could not read this schedule’s history</div>'
          : runs.length ? runs.map(historyLine).join('')
          : '<div class="mc-detail dim">no recorded runs yet</div>';
      } catch (_) { if (box.isConnected) box.innerHTML = '<div class="mc-detail" style="color:var(--bad)">could not reach the station</div>'; }
    }

    // row actions: run-now (stream + show the reply), toggle enable/disable, delete (two-step arm/confirm).
    listEl.addEventListener('click', async ev => {
      const btn = ev.target.closest('button[data-act]'); if (!btn) return;
      if (editSaving) return;
      const rowEl = ev.target.closest('.mc-row'); const id = rowEl && rowEl.dataset.id; if (!id) return;
      const act = btn.dataset.act;
      if (act === 'history') { sfx('click'); toggleHistory(rowEl, id, btn); return; }
      if (act === 'open-run') {
        sfx('click');
        let opened = false;
        try { if (typeof ReturnStore !== 'undefined' && ReturnStore.openWork) opened = await ReturnStore.openWork({ runId: btn.dataset.run, streamId: btn.dataset.stream, agentId: rowEl.dataset.agent || 'agent', title: rowEl.dataset.name || '' }); } catch (_) { opened = false; }
        if (!opened && typeof StationUI !== 'undefined' && StationUI.notify) StationUI.notify('That run’s conversation could not be loaded.', 'warn');
        return;
      }
      if (act === 'edit') {
        sfx('click');
        const wasOpen = btn.classList.contains('on');
        closeEdit(); closeResched();
        if (!wasOpen) openEdit(rowEl, id, btn);
        return;
      }
      if (act === 'resched') {
        sfx('click');
        const wasOpen = btn.classList.contains('on');
        closeEdit(); closeResched();          // one editor at a time; the button toggles its own
        if (!wasOpen) openResched(rowEl, id, btn);
        return;
      }
      if (act === 'remove') {
        if (!btn.dataset.armed) { btn.dataset.armed = '1'; btn.classList.add('armed'); btn.textContent = 'SURE? DELETE'; sfx('bad'); setTimeout(() => { if (btn.isConnected) { delete btn.dataset.armed; btn.classList.remove('armed'); btn.textContent = '✕ DELETE'; } }, 5000); return; }
        // ⛔ A REFUSAL RESOLVES: Harness.api.post rejects only when no answer came, so the toast reads r.ok. It used to
        // announce a delete the sidecar had REFUSED — and then refresh() re-drew the still-present row underneath it.
        sfx('bad');
        // routine-deps: a delete names the routines that still read from it (their fires fail on it until it is edited out)
        try { const r = await Harness.api.post('/api/cron/remove', { id }); const readers = r.ok && r.j && Array.isArray(r.j.dependents) ? r.j.dependents : [];
          notify(r.ok ? deletedWithReaders(readers) : 'could not delete this schedule: ' + Harness.api.why(r), r.ok && !readers.length ? 'good' : 'warn'); }
        catch (_) { notify('could not reach the station — the schedule was not deleted', 'warn'); }
        if (typeof NeedsYou !== 'undefined' && NeedsYou.refreshFeeds) NeedsYou.refreshFeeds(true);   // its failed runs have nothing left to run again
        refresh(); return;
      }
      if (act === 'revoke') {
        // withdraw every unattended grant. Immediate and unconfirmed BY DESIGN: revoking a permission is the
        // safe direction, so it must never be harder than granting it was (delete keeps its two-step arm).
        sfx('click');
        // A REVOKE CLAIM MUST BE PROVEN, not assumed: a rejected request left the standing unattended grant in
        // force while the station said "access revoked" — the one lie a permission surface can never tell.
        try { const r = await Harness.api.post('/api/cron/update', { id, patch: { unattendedGrants: [] } }); notify(r.ok ? 'access revoked' : 'could NOT revoke access: ' + Harness.api.why(r) + ' — the schedule still has it', r.ok ? 'good' : 'warn'); }
        catch (_) { notify('could not reach the station — access was NOT revoked', 'warn'); }
        refresh(); return;
      }
      if (act === 'allow-script' || act === 'review-access') {
        // Ask about the routine as it resolves now. A stale row can also yield a successful no-op.
        sfx('click');
        try {
          const r = await Harness.api.post('/api/cron/update', { id, patch: {}, keepGrants: true });
          const ok = !!(r.ok && r.j?.grantsConfirmed);
          notify(ok ? 'unattended access confirmed' : r.ok ? 'no access changes to confirm' : 'access not confirmed — ' + Harness.api.why(r), ok ? 'good' : 'warn');
        } catch (_) { notify('could not verify access — check the refreshed schedule', 'warn'); }
        refresh(); return;
      }
      if (act === 'allow-images') {
        // GRANTING is the direction that needs a deliberate second click (the create form's is a tick + save):
        // a standing permission must never come from one stray click on a crowded row.
        if (!btn.dataset.armed) { btn.dataset.armed = '1'; btn.textContent = '▣ CONFIRM IMAGES'; sfx('click'); setTimeout(() => { if (btn.isConnected) { delete btn.dataset.armed; btn.textContent = '▣ ALLOW IMAGES'; } }, 5000); return; }
        sfx('click');
        // addGrants: the station adds 'studio' to the grants the routine holds NOW (read under its lock), never to this
        // row's possibly stale copy. The claim is proven off the saved job the station hands back.
        try {
          const r = await Harness.api.post('/api/cron/update', { id, patch: {}, addGrants: ['studio'] });
          const job = r.ok ? r.j.job : null;
          const saved = !!(job && Array.isArray(job.unattendedGrants) && job.unattendedGrants.indexOf('studio') >= 0);
          notify(saved ? 'this schedule may now make images' : 'could NOT allow images' + (r.ok ? '' : ': ' + Harness.api.why(r)) + ' — the schedule still cannot make them', saved ? 'good' : 'warn');
        } catch (_) { notify('could not reach the station — images were NOT allowed', 'warn'); }
        refresh(); return;
      }
      if (act === 'toggle') {
        // A PAUSE/RESUME CLAIM MUST BE PROVEN (same law as delete/revoke above): fetch resolves on 4xx/5xx,
        // and the swallowed catch meant a failed DISABLE clicked, toasted nothing, and left the routine armed
        // while the user walked away believing it was stopped.
        sfx('click'); const on = rowEl.dataset.on === '1';
        try {
          const r = await Harness.api.post('/api/cron/update', { id, patch: { enabled: !on } });
          if (!r.ok) notify(on ? 'could NOT pause: ' + Harness.api.why(r) + ' — the schedule is still on' : 'could NOT enable this schedule: ' + Harness.api.why(r), 'warn');
        } catch (_) { notify('could not reach the station — the schedule was NOT ' + (on ? 'paused' : 'enabled'), 'warn'); }
        refresh(); return;
      }
      if (act === 'run') {
        sfx('click'); btn.disabled = true; const old = btn.textContent; btn.textContent = '… posting line';
        showRunOut(rowEl, id);   // P0 #11: the result panel opens inline right under THIS row (visible ACTIVE pane)
        const ob = outEl.querySelector('.rt-out-b');
        /* POST THE LINE FIRST (2026-08-22): with REFIT open the world is frozen, so the sidecar still routes by
           the plan posted at the LAST REFIT close. World.syncPlan() recompiles a dirty floor and resolves on the
           server's verdict; only then does the run dispatch. Mid-edit (REFIT open) a floor with blocking errors
           REFUSES — the scheduler would route by a stale line, which is the one lie a RUN NOW can't tell. */
        try {
          const W = (typeof World !== 'undefined') ? World : null;
          const sync = (W && typeof W.syncPlan === 'function') ? await W.syncPlan() : null;
          const editing = (typeof Build !== 'undefined' && Build.isOpen) ? Build.isOpen() : false;
          if (sync && editing && sync.errors && sync.errors.length) {
            ob.innerHTML = '<span style="color:var(--bad)">✕ line not posted — fix the floor first: ' + esc(sync.errors.map(e => (Build && Build.nagLabel) ? Build.nagLabel(e.code) : e.code).filter((v, i, a) => a.indexOf(v) === i).join(' · ')) + '</span>';
            sfx('bad'); btn.disabled = false; btn.textContent = old; return;
          }
          if (sync && (sync.stale || sync.inflight || sync.retryPending)) {
            ob.innerHTML = '<span style="color:var(--bad)">✕ the station did not answer, so the schedule did NOT run</span>';
            sfx('bad'); btn.disabled = false; btn.textContent = old; return;
          }
        } catch (_) {}
        btn.textContent = '… running';
        try {
          // a stream (NDJSON run events), so a raw fetch with the Response in scope; a refusal is read once and said in its words
          const resp = await fetch('/api/cron/run', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) });
          if (!resp.ok || !resp.body) { const e = resp.ok ? null : await Harness.api.read(resp); ob.innerHTML = '<span style="color:var(--bad)">✕ ' + esc(e ? Harness.api.why(e) : 'the station sent no run stream') + '</span>'; sfx('bad'); }
          else {
            // latch the run's OWN runId from the first run.start and key everything to it (mirrors
            // harness.js chat): a forwarded CHILD run's error/tokens riding the same stream must never
            // hijack this run's reply or fail its verdict.
            const reader = resp.body.getReader(), dec = new TextDecoder(); let sbuf = '', reply = '', err = '', ownRunId = null, errP = null, endP = null;
            const mine = (p) => !p || !p.runId || !ownRunId || p.runId === ownRunId;
            for (;;) {
              const r = await reader.read(); if (r.done) break;
              sbuf += dec.decode(r.value, { stream: true });
              let nl; while ((nl = sbuf.indexOf('\n')) >= 0) { const line = sbuf.slice(0, nl); sbuf = sbuf.slice(nl + 1); if (!line.trim()) continue; try { const e = JSON.parse(line); const p = e.payload || {}; if (e.name === 'agent.run.start' && !ownRunId && p.runId) ownRunId = p.runId; else if (e.name === 'agent.token' && mine(p)) reply += (p.delta || ''); else if (e.name === 'agent.tool_call' && mine(p)) reply = ''; else if (e.name === 'agent.run.error' && mine(p)) { err = p.message || 'run error'; errP = p; } else if (e.name === 'agent.run.end' && mine(p)) endP = p; } catch (_) {} }
            }
            /* TYPED OUTCOMES: the press SUCCEEDED only when the run's OWN outcome did (RunOutcome.ofEnd over its end + its error) — a
               reply the provider cut, a spending limit, the step limit or an empty reply carry no error event, and toasted "routine ran"
               in green over a card the same press had just recorded "✕ the reply was cut short" */
            const RO = typeof RunOutcome !== 'undefined' ? RunOutcome : null;
            let oc = RO ? RO.ofEnd(endP, errP) : { ok: !err && !!endP && endP.reason === 'done' };
            /* THE FIRE'S OWN OUTCOME (review r7): the stream carries the ENTRY run only, so a press whose work line was stopped or held at
               stage two toasted green "routine ran". The fire settled its record before the stream closed (handleCronRun's finally): its
               receipt (lastFire, keyed to this run) speaks for the whole fire. */
            /* FINISHED, BUT NOT ALLOWED AN ACTION (2026-11-30): a call a gate refused or withheld is only a tool error handed back to the model, so
               the press's run ends done and this toasted a green "routine ran" beside a row saying "⚠ not all allowed". The same record read
               says it: its lastRefused (keyed to this run) in the sentence the row and the HUD use (RunOutcome.notAllowedSaid). */
            let notOk = '';
            if (oc.ok && RO && ownRunId) {
              try {
                const cj = await Harness.api.get('/api/cron');
                const rj = ((cj && cj.jobs) || []).find(x => x && x.id === id);
                const f = rj && rj.lastFire && String(rj.lastFire.runId) === String(ownRunId) ? rj.lastFire : null;
                if (f && RO.isOutcome(f.outcome)) oc = { outcome: f.outcome, failureCode: f.failureCode || '', ok: f.outcome === 'succeeded' };
                const nf = rj && rj.lastRefused && String(rj.lastRefused.runId) === String(ownRunId) ? rj.lastRefused : null;
                const said = nf && typeof RO.notAllowedSaid === 'function' ? RO.notAllowedSaid(nf.count, nf.tools) : '';
                if (oc.ok && said) notOk = 'schedule finished, but ' + said;
                // a workflow's stream is step 1's: its result is the one the schedule's record keeps
                if (f && rj.runsLine === true) reply = oc.ok ? String(rj.lastOutput || '') : reply && 'Step 1: ' + reply;
              } catch (_) { /* the entry run's own outcome stands */ }
            }
            // a STOP is its own outcome: neither the red ✕ of a failure nor the green "routine ran"
            const stoppedPress = !err && !oc.ok && oc.outcome === 'stopped';
            const why = err || (oc.ok ? '' : (RO ? RO.line(oc) : 'the run did not finish'));
            ob.innerHTML = stoppedPress ? ('<span class="dim">■ ' + esc(why) + '</span>' + (reply ? '<div class="dim">' + esc(reply) + '</div>' : ''))
              // review r8: a question the ask's ▲, a fire that did not finish the warn ⚠ — only a failure the red ✕
              : why ? ((oc.outcome === 'failed' || !oc.outcome ? '<span style="color:var(--bad)">✕ ' : oc.outcome === 'asked' ? '<span style="color:var(--gold)">▲ ' : '<span style="color:var(--warn)">⚠ ') + esc(why) + '</span>' + (!err && reply ? '<div class="dim">' + esc(reply) + '</div>' : ''))
              // a press that finished but was not allowed an action: the warn ⚠ and that sentence above its reply, never the bare reply
              : notOk ? ('<span style="color:var(--warn)">⚠ ' + esc(notOk) + '</span>' + (reply ? '<div class="dim">' + esc(reply) + '</div>' : '')) : esc(reply || '(no output)');
            // review r8: the toast names the press's OUTCOME — a refusal the provider raised as an error (oc 'refused') is no "routine run
            // failed", and a question is said as one
            const failedPress = oc.outcome === 'failed' || (err && !oc.outcome);
            notify(failedPress ? 'schedule run failed' : stoppedPress ? 'schedule stopped before it finished' : oc.outcome === 'asked' ? 'schedule asked a question — ' + why : (why ? 'schedule did not finish — ' + (RO && err ? RO.line(oc) : why) : (notOk || 'schedule ran')), stoppedPress ? '' : (why || notOk) ? 'warn' : 'good');
          }
        } catch (e) { ob.innerHTML = '<span style="color:var(--bad)">✕ ' + esc((e && e.message) || 'run failed') + '</span>'; sfx('bad'); }
        btn.disabled = false; btn.textContent = old;
        refresh(false, true);   // a run takes minutes: what was opened or typed here meanwhile stays, the rows still follow
      }
    });

    const pickBtn = body.querySelector('#rt-pick');
    if (pickBtn) pickBtn.addEventListener('click', async () => {   // the goal form's PICK, and adding a project's BROWSE…
      sfx('click');
      try {
        const res = await Harness.api.post('/api/projects/pickfolder', {}, { timeoutMs: 6 * 60 * 1000 });   // a human is browsing (5 min)
        if (res.ok && res.j.path) body.querySelector('#rt-workdir').value = res.j.path;
        else if (!res.ok) notify('could not open the folder picker: ' + Harness.api.why(res) + ' — type the path instead', 'warn');
      } catch (_) { notify('could not open the folder picker — type the path instead', 'warn'); }
    });
    body.querySelector('#rt-add').addEventListener('click', async () => {
      // IN-FLIGHT GUARD (every other async control in this file has one; this was the omission): a
      // double-click created TWO identical routines, both firing on the same schedule forever.
      const addBtn = body.querySelector('#rt-add');
      if (addBtn.disabled) return;
      const name = (body.querySelector('#rt-name').value || '').trim();
      const prompt = (body.querySelector('#rt-prompt').value || '').trim();
      const schedule = (body.querySelector('#rt-sched').value || '').trim();
      const runBy = (body.querySelector('#rt-agent').value || '').trim();
      let agentId = runBy;
      /* RUN BY a workflow (org P16): the line's first-step agent at that step's BAY, runsLine:true — the very body the INBOX
         form posts (createCronJobFromSpec's line path). Re-read at save so a floor edit since the paint is honoured. */
      let line = null;
      if (routineLineKey) {
        line = startLines().find(l => l.key === routineLineKey && l.dockId && l.agentId) || null;
        if (!line) { sfx('bad'); msgEl.className = 'msg'; msgEl.textContent = 'that workflow has no agent on its first step any more — pick it again or choose an agent'; return; }
        agentId = line.agentId;
      }
      // Inherit the selected agent's provider; the station's chat selection is not an override.
      const nothingToDo = !prompt && !(body.querySelector('#rt-script').value || '').trim();   // a pre-check script alone is a job too
      if (nothingToDo || !schedule) { sfx('bad'); msgEl.className = 'msg'; msgEl.textContent = nothingToDo ? 'Fill in Task first: what should it do?' : 'Say when it runs first.'; return; }
      if (contextTicked(body.querySelector('#rt-context')).length > CONTEXT_MAX) { sfx('bad'); msgEl.className = 'msg'; msgEl.textContent = CONTEXT_FULL + '.'; return; }
      addBtn.disabled = true;
      // a save's own lines read in the success ink (.msg.ok); refusals below paint their own --bad span
      msgEl.className = 'msg ok'; msgEl.textContent = 'saving…';
      try {
        // tz honesty (G4.1): send the browser's IANA timezone so a wall-clock schedule ("every morning 9:00")
        // fires in the user's LOCAL time, not the server host's. Backend validates + persists it (invalid tz 400s).
        const tz = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined; } catch (_) { return undefined; } })();
        // UNATTENDED TERMINAL GRANT: send it only when ticked, so an untouched form posts exactly the body it
        // always did. The server whitelists the value and the authority re-filters it at the gate.
        const grants = [];
        if ((body.querySelector('#rt-term') || {}).checked) grants.push('workbench');
        if ((body.querySelector('#rt-conn') || {}).checked) grants.push('connectors');
        if ((body.querySelector('#rt-img') || {}).checked) grants.push('studio');
        const split = id => (body.querySelector(id).value || '').split(',').map(x => x.trim()).filter(Boolean);
        const script = (body.querySelector('#rt-script').value || '').trim();
        const toolsetText = (body.querySelector('#rt-toolsets').value || '').trim();
        const workdir = (body.querySelector('#rt-workdir').value || '').trim();
        const deliveryMode = body.querySelector('#rt-deliver').value;
        const activeSession = (typeof Workstreams !== 'undefined' && Workstreams.active) ? Workstreams.active() : null;
        const attachToSession = !!body.querySelector('#rt-continue').checked;
        if ((deliveryMode === 'origin' || attachToSession) && !activeSession) throw new Error('Open the conversation this schedule should return to, then save again.');
        const spec = {
          name, prompt, schedule, agentId: agentId || undefined, tz, arm: true,   // ONE ARM RULE (org P16): turns a never-set switch on; an explicit OFF and an E-STOP hold
          dockId: line ? line.dockId : undefined, runsLine: line ? true : undefined,
          meta: body.querySelector('#rt-prompt').dataset.widgetId
            ? { widgetId: body.querySelector('#rt-prompt').dataset.widgetId }
            : body.querySelector('#rt-prompt').dataset.workflowTakeoverId
              ? { workflowTakeoverId: body.querySelector('#rt-prompt').dataset.workflowTakeoverId } : undefined,
          unattendedGrants: grants.length ? grants : undefined,
          skills: split('#rt-skills'), contextFrom: contextTicked(body.querySelector('#rt-context')),
          workdir: workdir || undefined, script: script || undefined,
          noAgent: !!body.querySelector('#rt-no-agent').checked,
          enabledToolsets: toolsetText ? split('#rt-toolsets') : undefined,
          deliver: deliveryMode,
          origin: (deliveryMode === 'origin' || attachToSession) && activeSession ? { sessionId: activeSession.id, streamId: activeSession.id, sessionTitle: activeSession.title || '' } : undefined,
          attachToSession
        };
        // THE SAME PRESS AGAIN AFTER A LOST ANSWER is the same save: it keeps its id, so the station finds the schedule it already made
        // instead of making a second one. Anything changed on the form is another schedule, with an id of its own.
        const held = line ? await WorkflowPanel.floorUnsaved() : '';   // a workflow just made or changed: the station must have it first
        if (held) throw new Error(held);
        const asked = JSON.stringify(spec);
        if (!lastTry || lastTry.asked !== asked) lastTry = { asked, id: typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : '' };
        const res = await Harness.api.post('/api/cron', Object.assign({ requestId: lastTry.id }, spec));
        const r = res.j || {};
        const made = !!(r.duplicate && r.job && r.job.id === lastTry.id);   // saved by the first press, whose answer was lost
        // THE STATION'S REFUSALS ARE 200s (declined / the same press twice within a minute): treating "no error key" as
        // success toasted "scheduled", cleared the form, and the list redrew WITHOUT the routine — the
        // user's work silently gone. Say what actually happened and keep their text in the form.
        if (r.declined) { msgEl.innerHTML = '<span style="color:var(--bad)">✕ ' + esc(r.message || 'a schedule with this name was deleted before — pick a different name') + '</span>'; sfx('bad'); }
        // any other refusal is the station's answer in its words (a plain-text refusal used to read as "the station did not answer")
        else if (!res.ok) { msgEl.innerHTML = '<span style="color:var(--bad)">✕ ' + esc(Harness.api.why(res)) + '</span>'; sfx('bad'); }
        else if (r && r.duplicate && !made) { msgEl.innerHTML = '<span style="color:var(--warn,var(--gold))">◈ ' + esc('a similar schedule already exists' + (r.job && r.job.name ? (': "' + r.job.name + '"') : '') + ' — nothing new was created') + '</span>'; sfx('bad'); }
        else {
          msgEl.textContent = '';
          // HONEST create-confirm: don't claim "scheduled" if the scheduler that fires it is off. armStateLine
          // returns null when armed (→ the normal "scheduled for <agent>" line) and an honest {text} when disarmed
          // ("saved, but the scheduler is off — this won't run until you enable scheduling"). Built for exactly this.
          if (r && r.scheduler) schedulerArmed = !!r.scheduler.armed;   // the create reply carries the live arm state
          const arm = (typeof AutoJobs !== 'undefined' && AutoJobs.armStateLine) ? AutoJobs.armStateLine(schedulerArmed) : null;
          const who = line ? 'the ' + String(line.name || 'workflow').toUpperCase() + ' workflow' : agentLabel(agentId || 'agent');
          // said on the form, beside the key that was pressed; a notice stands over that key, so it is for a page that was left meanwhile
          const seen = addBtn.getClientRects().length > 0, tell = (line, tone) => { if (!seen) notify(line, tone); };
          const kept = '✓ saved · “' + (name || 'unnamed') + '” is on the SCHEDULES page now';
          if (r && r.scheduler && r.scheduler.halted) { msgEl.textContent = kept + ', and scheduling is stopped (E-STOP), so it will not run yet'; tell('schedule "' + (name || 'unnamed') + '" saved — scheduling is stopped (E-STOP), so nothing runs until you press ▶ TURN SCHEDULING ON in WORK › AUTOMATIONS › SCHEDULES', 'warn'); }
          // ONE ARM RULE (org P16): said as it happened — this save turned scheduling on, or it kept the Commander's OFF and offers the switch
          else if (r && r.scheduler && r.scheduler.armedNow) { msgEl.textContent = '✓ saved · scheduling is now on'; tell('schedule "' + (name || 'unnamed') + '" scheduled for ' + who + ' — scheduling is now on', 'good'); }
          else if (r && r.scheduler && r.scheduler.offByChoice) {
            msgEl.innerHTML = '✓ saved · scheduling is off (you turned it off), so it will not run yet. <button class="bb xs" id="rt-msg-arm" type="button">▶ TURN SCHEDULING ON</button>';
            const mArm = msgEl.querySelector('#rt-msg-arm');
            if (mArm) mArm.addEventListener('click', async () => {
              mArm.disabled = true; mArm.textContent = '… turning on';
              try {
                const ar = await Harness.api.post('/api/cron/arm', { enabled: true });
                if (ar.ok) { msgEl.textContent = '✓ scheduling is on'; sfx('click'); } else { mArm.disabled = false; mArm.textContent = '▶ TURN SCHEDULING ON'; notify('could not turn scheduling on: ' + Harness.api.why(ar), 'warn'); sfx('bad'); }
              } catch (e) { mArm.disabled = false; mArm.textContent = '▶ TURN SCHEDULING ON'; notify('could not reach the station — scheduling was not turned on', 'warn'); sfx('bad'); }
              refresh();
            });
          }
          else if (arm) { msgEl.textContent = kept + ', and scheduling is off, so it will not run yet'; tell('schedule "' + (name || 'unnamed') + '" ' + arm.text, 'warn'); }
          else { msgEl.textContent = kept; tell('schedule "' + (name || 'unnamed') + '" scheduled for ' + who, 'good'); }
          msgEl.scrollIntoView({ block: 'nearest' });
          sfx('click');
          lastTry = null;
          const box = body.querySelector('#rt-prompt'), sent = spec.meta || {};
          if (box.dataset.workflowTakeoverId === sent.workflowTakeoverId) delete box.dataset.workflowTakeoverId;
          if (box.dataset.widgetId === sent.widgetId) delete box.dataset.widgetId;
          [['#rt-term', 'workbench'], ['#rt-conn', 'connectors'], ['#rt-img', 'studio']].forEach(([s, g]) => { const el = body.querySelector(s); if (el && grants.includes(g)) el.checked = false; });   // a grant is never sticky across creates
          // the answer can take a while: what was filled in meanwhile is the NEXT schedule and stays as it was typed
          const now = s => (body.querySelector(s).value || '').trim();
          if (now('#rt-name') !== name || now('#rt-prompt') !== prompt || now('#rt-sched') !== schedule || now('#rt-agent') !== runBy) { addBtn.disabled = false; refresh(); return; }
          ['#rt-name', '#rt-prompt'].forEach(s => { body.querySelector(s).value = ''; });
          delete box.dataset.dirty;
          // the WHEN selection SURVIVES a create (people add three morning routines in a row) — but a
          // sticky cadence with a cleared field would be a lie, so we re-emit it and let the preview
          // redraw from the server rather than blanking one half of the pair.
          if (picker) picker.refresh(); else { body.querySelector('#rt-sched').value = ''; pvEl.textContent = ''; }
        }
      } catch (e) { msgEl.innerHTML = '<span style="color:var(--bad)">✕ ' + esc((e && e.message) || 'the station did not answer') + '</span>'; sfx('bad'); }
      addBtn.disabled = false;
      refresh();
    });

    refresh();
    }

    return { sections, wire };
  }

  AutomationWindow.registerLane(routinesLane);
})();
