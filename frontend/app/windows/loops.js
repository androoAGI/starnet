/* STARNET — windows/loops.js : the LOOPS lane of the AUTOMATION window (standing objectives).

   Loads AFTER stationui.js and windows/automation.js (see index.html) and registers itself as an
   AutomationWindow LANE — its two sections (ACTIVE LOOPS · START A LOOP) mount inside the shared
   AUTOMATION console rather than a window of their own (NAV CONDENSE 2026-08-04). The only
   stationui internals it touches are the enumerated StationUI.h helper surface.

   ROUTINES answer WHEN. LOOPS answer UNTIL. A loop keeps working at one standing objective and stops for the
   Commander's verdict — the verdict is what starts the next pass, not a clock. This panel is a thin polling
   client over /api/loops (the sidecar owns the record, the ledger and the gate), exactly as windows/routines.js
   is over /api/cron.

   THE PROBLEM THIS WINDOW EXISTS TO SOLVE is that loops are confusing to set up and nothing shows you how to
   do one properly. So START A LOOP does not offer a blank objective box — it offers SHAPES (loop-templates.js),
   each of which already knows its cycle, its stopping condition and its guard rails. Two fields and go.

   TRUTHFUL TELEMETRY, the three places it bites here:
     · a loop that is quiet always says WHY (the server's `binding` — never a spinner over an unknown);
     · a template's rigor is shown, because "runs until the tests pass" and "runs until it stops finding
       things" are different promises and the second is a convention, not a proof;
     · REJECT states what it will destroy BEFORE the click, because rejecting a stacked candidate discards
       everything built on top of it. */
'use strict';
(() => {
  if (typeof StationUI === 'undefined' || typeof AutomationWindow === 'undefined') return;
  const H = StationUI.h;
  const esc = H.esc, sfx = H.sfx, notify = H.notify, fmtRel = H.fmtRel;
  const consoleSection = H.consoleSection;

  let pickedId = 'build-test-verify';   // window-local: which shape the START pane is showing
  let loopAgentId = 'agent';
  let pickedDir = '';                   // the blessed project root for a project-shaped loop
  let dailyCap = 5;                     // $/day — a real default, so an unattended loop is never born uncapped
  // armed by a pre-flight warning: the NEXT start proceeds anyway. Reset on any edit so a new mistake re-warns.
  // It holds the folder and command that were warned about, so a late answer never arms another project.
  let preflightOk = '';
  // the one-use approval a desk-confirmed pre-flight hands back for exactly that folder and command (review2 #4), so
  // START asks at the desk once for the try and the loop together
  let checkApproval = null;
  let fromStep = null;
  // A goal belongs to one agent and has its own budget and proof. Never dispatch
  // or schedule a chain here. The user still reviews the real form and presses Start.
  AutomationWindow.openGoal = step => {
    if (!step || !H.present.some(a => a.id === step.aid) || H.resumeDraft?.('automation')) return false;
    fromStep = { text: String(step.text || ''), aid: step.aid, index: step.index, count: step.count, previous: step.previous };
    try { H.navigateWork('workflows','automation','loops-start',false,step.workflow); }
    finally { fromStep = null; }
    return true;
  };

  const T = () => (typeof LoopTemplates !== 'undefined' ? LoopTemplates : null);

  function loopsLane(body) {
    const roster = H.present.length ? H.present : [{ id: 'agent', name: 'Agent', color: 'var(--ph)' }];
    const source = fromStep;
    if (source) {
      loopAgentId = source.aid; pickedId = 'step-goal'; pickedDir = '';
      checkApproval = null; preflightOk = ''; dailyCap = 5;
    }
    if (!source && pickedId === 'step-goal') pickedId = 'build-test-verify';
    if (!roster.some(a => a && a.id === loopAgentId)) loopAgentId = (H.present[H.sel] && H.present[H.sel].id) || roster[0].id || 'agent';

    const secActive =
      '<div id="lp-gate" class="set-about"></div>' +
      '<div id="lp-list" class="mc-list"><span class="loading pulse">loading…</span></div>';
    /* THE STEPPED CREATE FLOW. The old pane put eight controls on screen at once, with the scariest field
       (the check command) as a bare textbox and no way to know if any of it was right. Now: one decision at a
       time, revealed as the previous one is answered, ending in a plain-English confirmation that says what
       will happen, when it stops, and what it costs. No step is ever HIDDEN as a gate — later steps simply
       have nothing to show until they do (this is a sandbox product; nothing is locked). */
    const secStart =
      '<div class="lp-wiz' + (source ? ' lp-from-step' : '') + '">' +
        (source?.count>1 ? '<div class="lp-scope">Step ' + (source.index+1) + ' only. ' + (source.previous ?
          esc(source.previous) + ' won’t run. Paste any needed input below.' :
          source.index ? 'The other steps won’t run. Paste any needed input below.' : 'The other steps won’t run.') + '</div>' : '') +
        (source ? '<details class="lp-method"><summary id="lp-method-title">How to stop</summary>' :
          '<div class="lp-step-h">How will you know it’s done?</div>') +
        '<div id="lp-shapes" class="lp-shapes"></div>' + (source ? '</details>' : '') +
        '<div id="lp-s2" class="lp-stage" hidden>' +
          (source ? '' : '<div class="lp-step-h">Your goal</div>') +
          '<div id="lp-form" class="mc-form"></div>' +
        '</div>' +
        '<div id="lp-limit" role="alert" hidden></div>' +
        '<div id="lp-s3" class="lp-stage" hidden>' +
          (source ? '' : '<div class="lp-step-h">Review and start</div>') +
          '<div id="lp-ready" class="lp-ready"></div>' +
          '<button class="bb sm lp-go" id="lp-create">✦ START GOAL</button>' +
        '</div>' +
      '</div>' +
      '<div id="lp-msg" class="msg"></div>';
    const frag = h => (el => { el.innerHTML = h; });
    // section ids are namespaced (loops / loops-start) because they share the AUTOMATION console's rail
    // with the routines lane. wire() runs after mountConsole has appended every pane to `body`, so all
    // the querySelector wiring below resolves exactly as it always did.
    const sections = [
      { id: 'loops', label: 'ACTIVE GOALS', glyph: '∞', desc: 'One job that repeats until its goal is reached.', build: frag(secActive) },
      { id: 'loops-start', fromWorkflow: !!source, label: 'START A GOAL', glyph: '✦', desc: source ? '' : 'Choose one agent, when to stop and how much to spend.', build: frag(secStart) }
    ];
    function wire() {
    const listEl = body.querySelector('#lp-list'), gateEl = body.querySelector('#lp-gate');
    const shapesEl = body.querySelector('#lp-shapes'), formEl = body.querySelector('#lp-form'), msgEl = body.querySelector('#lp-msg');
    // EVERY JSON EXCHANGE HERE IS Harness.api.post (truthful acks, 2026-11-03): a refusal is the station's answer, worded by
    // Harness.api.why, and a success word appears only on r.ok. START used to say "loop started" over a 409 {ok:false}.

    /* ---------- the live stepper: which stage of its cycle a loop is in RIGHT NOW ----------
       Derived only from server state. `running` means an iteration is genuinely in flight; a pending candidate
       means it is on the Commander; anything else is the honest resting state named by `binding`. */
    function stepper(l) {
      const t = T() && T().get((l.meta && l.meta.templateId) || '');
      const shape = (t && t.shape) || ['WORK', 'CHECK', 'REVIEW'];
      /* ONLY LIGHT WHAT THE SERVER PROVES. An earlier version inferred the middle stage from "a check exists
         and we are not waiting", which lit RUN YOUR CHECK on a loop that was idle between passes — inference
         dressed as state, in the one panel built to be honest. Two provable stages: an iteration is genuinely
         in flight (stage 0), or work is queued on the Commander (the last stage). Anything else lights
         nothing and the binding line carries the truth. */
      let at = -1;
      if (l.state === 'running') at = 0;
      else if (l.pendingCount > 0) at = shape.length - 1;
      return '<div class="lp-step">' + shape.map((s, i) =>
        '<span class="lp-step-i' + (i === at ? ' on' : '') + '">' + esc(s) + '</span>'
      ).join('<span class="lp-step-sep">›</span>') + '</div>';
    }

    // the honest one-line answer to "why isn't it doing anything?" — always from the server's binding.
    function bindingLine(l) {
      if (l.state === 'running') return '<span style="color:var(--gold)">● working</span>';
      const b = l.binding, d = l.bindingDetail || l.stopReason || '';
      if (!b) return '<span style="color:var(--gold)">● ready</span>';
      const map = {
        'queue-full': ['◆', 'waiting on your review'],
        'done': ['✓', 'objective met'],
        'dormant': ['◌', 'nothing left to do'],
        'paused': ['⏸', 'paused'],
        'stopped': ['■', 'stopped'],
        'budget': ['$', 'daily budget spent'],
        'halted': ['✕', 'E-STOP engaged'],
        'precheck': ['!', 'not ready'],
        'concurrency': ['…', 'agent busy'],
        'in-flight': ['●', 'working'],
        'max-iterations': ['#', 'iteration limit reached'],
        'disabled': ['○', 'disabled']
      };
      const m = map[b] || ['○', b];
      const bad = (b === 'halted' || b === 'precheck');
      // Prefer the server's own detail when it already SAYS the generic label ("3 waiting on your review"
      // contains "waiting on your review") — otherwise the line reads as a stutter.
      const generic = m[1];
      const text = (d && d.toLowerCase().indexOf(generic.toLowerCase()) >= 0) ? d
        : (d ? generic + ' — ' + d : generic);
      return '<span' + (bad ? ' style="color:var(--bad)"' : ' class="dim"') + '>' + m[0] + ' ' + esc(text) + '</span>';
    }

    // the last check result, stated by the exit code — never a bare summary that could flatter a red run.
    function checkLine(l) {
      const c = l.lastCheck;
      if (!c) return '';
      if (c.tampered) {
        return '<div class="mc-detail" style="color:var(--bad)">⚠ this pass changed the check itself (' +
          esc((c.tamperedPaths || []).slice(0, 3).join(', ')) + ') — a pass here proves nothing until you look</div>';
      }
      if (!c.passed) return '<div class="mc-detail" style="color:var(--bad)">✕ check failed — ' + esc(c.summary || '') + '</div>';
      if (!c.trusted) return '<div class="mc-detail">✓ check passed <span class="dim">— but unverifiable: ' + esc(c.note || '') + '</span></div>';
      return '<div class="mc-detail"><span class="pos">✓ check passed</span> <span class="dim">' + esc(c.summary || '') + '</span></div>';
    }

    /* diffHTML — colourise a unified diff. Every line is escaped FIRST and only then wrapped in a span, so
       diff content (which is arbitrary file text the agent wrote) can never inject markup into the panel. */
    function diffHTML(text) {
      return String(text || '').split('\n').map(line => {
        const safe = esc(line);
        if (/^\+\+\+|^---/.test(line)) return '<span class="d-file">' + safe + '</span>';
        if (line.charAt(0) === '@') return '<span class="d-hunk">' + safe + '</span>';
        if (line.charAt(0) === '+') return '<span class="d-add">' + safe + '</span>';
        if (line.charAt(0) === '-') return '<span class="d-del">' + safe + '</span>';
        return '<span class="d-ctx">' + safe + '</span>';
      }).join('\n');
    }

    /* a pending candidate — the review gate. The REJECT button carries its true cost in the label, because a
       stacked queue means rejecting #3 also discards #4 and #5 (they were built on top of it). */
    function pendingCard(l, p, idx, pending) {
      const stacked = pending.length - 1 - idx;   // un-approved candidates ABOVE this one
      const rejectLabel = stacked > 0 ? '✕ REJECT (+' + stacked + ' built on it)' : '✕ REJECT';
      return '<div class="lp-pend" data-n="' + p.n + '">' +
        '<div class="lp-pend-h"><b>#' + p.n + ' ' + esc(p.title || 'untitled') + '</b>' +
          (p.usd ? ' <span class="dim">$' + esc(String(p.usd.toFixed ? p.usd.toFixed(3) : p.usd)) + '</span>' : '') +
          ' <span class="dim">' + esc(fmtRel(p.endedAt)) + '</span></div>' +
        (p.summary ? '<div class="lp-pend-b">' + esc(String(p.summary).slice(0, 400)) + '</div>' : '') +
        (p.commit ? '<div class="mc-detail dim">commit ' + esc(String(p.commit).slice(0, 8)) + '</div>' : '') +
        /* WHAT CHANGED. "Deliverable = OPEN, not read" is a locked product law — approving work you cannot
           see makes the review gate theatre. The file list is the minimum honest answer to "what did it do". */
        /* THE DIFF. "Deliverable = OPEN, not read" is a locked product law, and a review gate you cannot see
           through is theatre — the file list said WHICH files, this says WHAT CHANGED. Folded by default so a
           queue of candidates stays scannable; the label states exactly what it is measured against, because a
           loop does not commit between passes and an earlier un-approved pass may have touched these files too. */
        (p.diff
          ? '<details class="lp-diff"><summary>▸ view the change</summary>' +
            '<div class="lp-diff-note dim">unified diff for the files this pass touched, against your last commit</div>' +
            '<pre class="lp-diff-body">' + diffHTML(p.diff) + '</pre></details>'
          : '') +
        ((p.files && p.files.length)
          ? '<div class="lp-files"><span class="dim">changed ' + p.files.length + ' file' + (p.files.length === 1 ? '' : 's') + ':</span> ' +
            p.files.slice(0, 6).map(f => '<code>' + esc(String(f.path || f).split(/[\/]/).pop()) + '</code>').join(' ') +
            (p.files.length > 6 ? ' <span class="dim">+' + (p.files.length - 6) + ' more</span>' : '') + '</div>'
          : '') +
        '<div class="mc-acts">' +
          // FIFO: a pass built on an unreviewed older one is kept only after that one is (the station refuses otherwise)
          (idx > 0 ? '<button class="bb xs" disabled title="review #' + pending[0].n + ' first — this pass was built on top of it">✓ APPROVE</button>'
            : '<button class="bb xs" data-vact="approve" data-n="' + p.n + '">✓ APPROVE</button>') +
          '<button class="bb xs danger" data-vact="reject" data-n="' + p.n + '" data-stacked="' + stacked + '">' + rejectLabel + '</button>' +
        '</div>' +
        /* THE REJECTION REASON, inline. This was a window.prompt() — a native modal, wrong for the station's
           vocabulary and unreliable in the Tauri webview — holding the single most valuable input in the whole
           subsystem: the reason rides into the NEXT pass's prompt and is what stops the loop repeating itself. */
        '<div class="lp-why" hidden>' +
          '<textarea class="key-input lp-why-in" rows="2" placeholder="why? the goal is told this, so it does not repeat the mistake" style="resize:vertical"></textarea>' +
          '<div class="mc-acts">' +
            '<button class="bb xs danger" data-vact="reject-confirm" data-n="' + p.n + '">✕ CONFIRM REJECT</button>' +
            '<button class="bb xs" data-vact="reject-cancel">CANCEL</button>' +
            '<span class="dim lp-why-cost"></span>' +
          '</div>' +
        '</div></div>';
    }

    /* askLine — the loop's own objective, trimmed to one readable line, plus the folder it works in. A loop
       can sit for days; nobody remembers exactly how they worded it, and a panel that shows STATE without
       PURPOSE forces you to open the record just to recall what the thing is for. */
    function askLine(l) {
      const obj = String(l.objective || '').split('\n').map(s => s.trim()).filter(Boolean);
      // the objective's first meaningful line is the goal; the template preamble that follows is boilerplate.
      const goal = obj.find(s => /^(GOAL|HUNTING|QUESTION):/i.test(s)) || obj[0] || '';
      const text = goal.replace(/^(GOAL|HUNTING|QUESTION):\s*/i, '');
      if (!text) return '';
      const where = l.workdir ? String(l.workdir).split(/[\\/]/).filter(Boolean).pop() : '';
      return '<div class="lp-ask">' + esc(text.slice(0, 160)) + (text.length > 160 ? '…' : '') +
        (where ? ' <span class="dim">in ' + esc(where) + '</span>' : '') + '</div>';
    }

    /* historyFold — what this loop has actually DONE. Approving a candidate used to make it vanish: the row
       kept a count and nothing else, so there was no way to see what you had accepted, what you rejected, or
       WHY. `recent` has carried all of it (including your own rejection note) since the projection was
       written — the panel simply never rendered it. Folded, because the live queue outranks the archive. */
    function historyFold(l) {
      const past = (l.recent || []).filter(r => r.outcome !== 'running' && !(r.outcome === 'candidate' && !r.verdict));
      if (!past.length) return '';
      const mark = {
        approved:  ['✓', 'var(--gold)'],
        rejected:  ['✕', 'var(--bad)'],
        discarded: ['⌫', 'var(--ph-dim)']
      };
      const rowOf = (r) => {
        const m = r.verdict ? (mark[r.verdict] || ['·', 'var(--ph-dim)']) : null;
        const what = r.outcome === 'noop' ? 'found nothing'
          : r.outcome === 'red' ? 'check failed'
          : r.outcome === 'failed' ? ('failed — ' + String(r.error || '').slice(0, 60))
          // review r8: a pass whose run did not finish says how, in its outcome's words (it read "failed — run ended without completion — …")
          : r.outcome === 'unfinished' ? ('did not finish — ' + (typeof RunOutcome !== 'undefined' && RunOutcome.isOutcome(r.unfinishedAs) ? RunOutcome.line({ outcome: r.unfinishedAs }) : String(r.error || '').slice(0, 60)))
          : r.outcome === 'cancelled' ? 'stopped'
          // a candidate the stall breaker marked: it claimed work the ledger cannot see. Said plainly, from the record.
          : r.stall ? ((r.title || 'untitled') + ' — changed nothing')
          : (r.title || 'untitled');
        return '<div class="lp-hist-r">' +
          '<span class="lp-hist-n">#' + r.n + '</span>' +
          (m ? '<span class="lp-hist-v" style="color:' + m[1] + '">' + m[0] + '</span>' : '<span class="lp-hist-v dim">·</span>') +
          '<span class="lp-hist-t">' + esc(what) + '</span>' +
          '</div>' +
          // the Commander's own words are the most valuable line in the archive — never drop them.
          (r.verdictNote && r.verdict === 'rejected'
            ? '<div class="lp-hist-why">“' + esc(String(r.verdictNote).slice(0, 180)) + '”</div>' : '');
      };
      return '<details class="lp-hist"><summary>' + past.length + ' earlier pass' + (past.length === 1 ? '' : 'es') +
        '</summary>' + past.slice().reverse().map(rowOf).join('') + '</details>';
    }

    function row(l) {
      const t = T() && T().get((l.meta && l.meta.templateId) || '');
      // a loop created from a shape defaults its NAME to that shape's name, so printing both reads
      // "Research Loop ◈ Research Loop". Show the shape only when it adds something.
      const shapeName = !t ? 'custom' : (t.name === (l.name || '') ? t.emoji : (t.emoji + ' ' + t.name));
      const pending = l.pending || [];
      // spend against its cap — a number with no ceiling beside it tells the Commander nothing about risk.
      const bg = l.budget || {};
      const spent = bg.spentTodayUsd
        ? ' · $' + bg.spentTodayUsd.toFixed(2) + (bg.perDayUsd ? ' of $' + Number(bg.perDayUsd).toFixed(2) : '') + ' today'
        : (bg.perDayUsd ? ' · $' + Number(bg.perDayUsd).toFixed(2) + '/day cap' : '');
      return '<div class="mc-row" data-id="' + esc(l.id) + '">' +
        '<div class="mc-top"><b>' + esc(l.name || '(unnamed)') + '</b> <span class="dim">' + esc(shapeName) + '</span> ' + bindingLine(l) + '</div>' +
        /* WHAT YOU ASKED FOR. A loop can sit for days; nobody remembers the exact wording, and a panel that
           shows a loop's state without its purpose makes you open the record to find out what it is doing. */
        askLine(l) +
        stepper(l) +
        '<div class="mc-url dim">pass ' + (l.iterationCount || 0) +
          (l.maxIterations ? '/' + l.maxIterations : '') +
          ' · ' + (l.approvedCount || 0) + ' approved · ' + (l.rejectedCount || 0) + ' rejected' + esc(spent) + '</div>' +
        checkLine(l) +
        historyFold(l) +
        (l.lastError ? '<div class="mc-detail" style="color:var(--bad)">' + esc(l.lastError) + '</div>' : '') +
        (pending.length ? '<div class="lp-pends">' + pending.map((p, i) => pendingCard(l, p, i, pending)).join('') + '</div>' : '') +
        '<div class="mc-acts">' +
          (l.state === 'paused' || l.state === 'dormant' || l.state === 'done'
            ? '<button class="bb xs" data-act="resume">▶ RESUME</button>'
            : '<button class="bb xs" data-act="pause">⏸ PAUSE</button>') +
          '<button class="bb xs danger" data-act="remove">✕ DELETE</button>' +
        '</div></div>';
    }

    let refreshGeneration = 0;
    let refreshing = false, refreshAgain = false;
    const pendingControls = new Set();
    const pendingVerdicts = new Set();
    async function refresh() {
      if (refreshing) { refreshAgain = true; return; }
      refreshing = true;
      const generation = ++refreshGeneration;
      try {
        const j = await Harness.api.get('/api/loops');
        if (generation !== refreshGeneration || !body.isConnected) return;
        if (!j || !Array.isArray(j.loops)) throw new Error('invalid goals response');
        const loops = (j && j.loops) || [];
        // the same read says what waits on review: an APPROVE / REJECT / DELETE here (each ends in this refresh) clears the
        // NEEDS YOU row, the bell and the AUTOMATE badge at once, never up to 25 s later on the watcher's next sweep
        applyReview(loops);
        // HONEST ARM STATE. `armed` is whether a timer is genuinely running — not whether loops exist. A halted
        // station must say so loudly, with the one-click lift, rather than showing loops that will never advance.
        if (j && j.halted) {
          gateEl.innerHTML = '<div class="brief-block" style="border-left-color:var(--bad);margin-bottom:8px">' +
            '<div class="brief-k" style="color:var(--bad)">✕ GOALS ARE STOPPED (E-STOP)</div>' +
            '<div class="brief-v">' + (j.haltUnread ? 'The saved E-STOP was damaged and could not be read, so StarNet stays stopped. Your goals are saved but <b>will not run</b> until you resume them.'
              : 'Your goals are saved but <b>will not run</b> — an emergency stop is engaged and it survives a restart.') +
            '<div style="margin-top:8px"><button class="bb xs" id="lp-unhalt">▶ RESUME GOALS</button></div></div></div>';
          const ub = gateEl.querySelector('#lp-unhalt');
          if (ub) ub.addEventListener('click', async () => {
            ub.disabled = true; sfx('click');
            // The E-STOP lift is a SAFETY claim: a refused request left the durable halt engaged while the station
            // said "loops resumed". Only a 2xx proves the stand-down was lifted (refresh() re-reads it either way).
            try { const r = await Harness.api.post('/api/loops/control', { action: 'unhalt' }); notify(r.ok ? 'goals resumed' : 'could NOT resume: ' + Harness.api.why(r) + ' — the emergency stop is still engaged', r.ok ? 'good' : 'warn'); }
            catch (_) { notify('could not reach the station — goals are still stopped', 'warn'); }
            refresh();
          });
        } else if (loops.length) {
          gateEl.innerHTML = j.armed
            ? '<span style="color:var(--gold)">● goals running</span> <span class="dim">— they advance when you rule on their work' +
              (j.inFlight ? ', ' + j.inFlight + ' working now' : '') + '.</span>'
            : '<span class="dim">○ nothing to advance right now — every goal is waiting, paused or finished.</span>';
        } else gateEl.innerHTML = '';

        if (loops.length) {
          const existing = new Map(Array.from(listEl.querySelectorAll('.mc-row')).map(el => [el.dataset.id, el]));
          if (!existing.size) listEl.replaceChildren();
          for (const l of loops) {
            const old = existing.get(l.id);
            existing.delete(l.id);
            const html = row(l);
            if (old && old._rendered === html) continue;
            const holder = document.createElement('div'); holder.innerHTML = html;
            const next = holder.firstElementChild;
            next._rendered = html;
            if (old) {
              const focused = old.contains(document.activeElement) ? document.activeElement : null;
              const selection = focused && typeof focused.selectionStart === 'number' ? [focused.selectionStart, focused.selectionEnd] : null;
              // Keep the actual editor node (selection, focus, draft) for surviving review identities.
              for (const card of next.querySelectorAll('.lp-pend')) {
                const previous = Array.from(old.querySelectorAll('.lp-pend')).find(el => el.dataset.n === card.dataset.n);
                if (!previous) continue;
                const why = previous.querySelector('.lp-why');
                if (why) {
                  const stacked = Number(card.querySelector('button[data-vact="reject"]').dataset.stacked) || 0;
                  why.querySelector('.lp-why-cost').textContent = stacked > 0 ? 'also discards ' + stacked + ' built on top of this' : '';
                  card.querySelector('.lp-why').replaceWith(why);
                }
              }
              const folds = Array.from(old.querySelectorAll('details')).map(el => el.open);
              next.querySelectorAll('details').forEach((el, i) => { el.open = !!folds[i]; });
              old.replaceWith(next);
              if (focused && next.contains(focused)) { focused.focus({ preventScroll: true }); if (selection) focused.setSelectionRange(...selection); }
            } else listEl.appendChild(next);
            if (pendingControls.has(l.id)) next.querySelectorAll('button[data-act]').forEach(el => { el.disabled = true; });
            next.querySelectorAll('.lp-pend').forEach(card => {
              if (pendingVerdicts.has(l.id + ':' + card.dataset.n)) card.querySelectorAll('button[data-vact]').forEach(el => { el.disabled = true; });
            });
          }
          for (const old of existing.values()) old.remove();
        }
        else {
          listEl.innerHTML = '<div class="empty-state"><span class="es-glyph">∞</span>' +
            '<b>NO GOALS YET</b><span>An agent keeps working on one goal and stops for you to check it.</span>' +
            '<button class="es-cta" id="lp-empty-cta" type="button">+ NEW GOAL</button></div>';
          const cta = listEl.querySelector('#lp-empty-cta');
          if (cta) cta.addEventListener('click', () => {
            sfx('click');
            consoleSection['automation'] = 'loops-start';
            const tab = body.querySelector('#con-tab-automation-loops-start'); if (tab) tab.click();
          });
        }
      } catch (_) {
        if (generation !== refreshGeneration || !body.isConnected) return;
        gateEl.textContent = 'Could not read your goals again. What you see may be old. Trying again…';
      } finally {
        refreshing = false;
        if (refreshAgain && body.isConnected) { refreshAgain = false; refresh(); }
      }
    }

    // ---------- row + verdict actions ----------
    listEl.addEventListener('click', async ev => {
      const vb = ev.target.closest('button[data-vact]');
      const rowEl = ev.target.closest('.mc-row');
      const id = rowEl && rowEl.dataset.id; if (!id) return;

      if (vb) {
        const act = vb.dataset.vact;
        const card = vb.closest('.lp-pend');

        // REJECT opens the reason panel inline and STATES ITS COST there — a stacked queue means rejecting
        // this one also discards everything built on top of it, and the UI must never destroy work the
        // Commander can still see without saying so first.
        if (act === 'reject') {
          const stacked = parseInt(vb.dataset.stacked, 10) || 0;
          const why = card.querySelector('.lp-why');
          why.hidden = false;
          why.querySelector('.lp-why-cost').textContent = stacked > 0
            ? 'also discards ' + stacked + ' built on top of this' : '';
          why.querySelector('.lp-why-in').focus();
          sfx('bad');
          return;
        }
        if (act === 'reject-cancel') { card.querySelector('.lp-why').hidden = true; sfx('click'); return; }

        const n = parseInt(vb.dataset.n, 10);
        const verdictKey = id + ':' + n;
        if (pendingVerdicts.has(verdictKey)) return;
        const verdict = act === 'approve' ? 'approved' : 'rejected';
        const note = verdict === 'rejected' ? ((card.querySelector('.lp-why-in') || {}).value || '') : undefined;
        if (note && note.length > 800) { notify('Shorten your feedback to 800 characters. No changes made.', 'warn'); card.querySelector('.lp-why-in').focus(); return; }
        pendingVerdicts.add(verdictKey);   // only a review that really goes out holds the keys
        card.querySelectorAll('button[data-vact]').forEach(el => { el.disabled = true; }); sfx('click');
        ++refreshGeneration;
        try {
          const response = await Harness.api.post('/api/loops/verdict', { id, n, verdict, note });
          const r = response.j;
          if (!response.ok) { notify('could not record this review: ' + Harness.api.why(response), 'warn'); sfx('bad'); }
          else {
            const cas = (r && r.cascaded && r.cascaded.length) || 0;
            /* SAY WHAT HAPPENED TO THE CODE, not just to the row. A rejection now really reverts the
               iteration's commits, so the toast must say so — and in the one case where it CANNOT (a project
               that is not a git repo) it must say that instead, because "rejected" over files still sitting
               on disk is the app claiming a tree state that does not exist. */
            const undone = (r && r.undone && r.undone.length) || 0;
            notify(verdict === 'approved'
              ? 'approved #' + n + ' — kept' + (r && r.branch ? ' on ' + r.branch : '') + ', the goal continues'
              : 'rejected #' + n + (cas ? ' (+' + cas + ' discarded)' : '')
                + (undone ? ' — ' + undone + ' commit' + (undone === 1 ? '' : 's') + ' reverted' : '')
                + ' — the goal will try again',
              verdict === 'approved' ? 'good' : 'warn');
            if (r && r.undoNote) notify(r.undoNote, 'warn');
          }
        } catch (_) { notify('could not reach the station', 'warn'); sfx('bad'); }
        finally {
          pendingVerdicts.delete(verdictKey); ++refreshGeneration;
          listEl.querySelectorAll('.mc-row').forEach(el => {
            if (el.dataset.id === id) el.querySelectorAll('.lp-pend').forEach(c => {
              if (String(c.dataset.n) === String(n)) c.querySelectorAll('button[data-vact]').forEach(b => { b.disabled = false; });
            });
          });
        }
        refresh(); return;
      }

      const btn = ev.target.closest('button[data-act]'); if (!btn) return;
      const act = btn.dataset.act;
      if (act === 'remove') {
        if (!btn.dataset.armed) { btn.dataset.armed = '1'; btn.classList.add('armed'); btn.textContent = 'SURE? DELETE'; sfx('bad'); setTimeout(() => { if (btn.isConnected) { delete btn.dataset.armed; btn.classList.remove('armed'); btn.textContent = '✕ DELETE'; } }, 5000); return; }
        // ⛔ A REFUSAL RESOLVES — Harness.api.post rejects only when no answer came, so this toast reads r.ok. It used to
        // announce a delete the sidecar refused, with the still-present row re-drawn underneath it by refresh().
        sfx('bad');
        try { const r = await Harness.api.post('/api/loops/remove', { id }); notify(r.ok ? 'goal deleted' : 'could not delete this goal: ' + Harness.api.why(r), r.ok ? 'good' : 'warn'); }
        catch (_) { notify('could not reach the station — the goal was not deleted', 'warn'); }
        refresh(); return;
      }
      if (act === 'pause' || act === 'resume') {
        if (pendingControls.has(id)) return;
        pendingControls.add(id);
        rowEl.querySelectorAll('button[data-act]').forEach(el => { el.disabled = true; });
        ++refreshGeneration; // retire a read that predates this mutation
        sfx('click');
        const controller = new AbortController(); let deadline;
        try {
          await Promise.race([
            (async () => {
              const response = await Harness.api.post('/api/loops/control', { id, action: act }, { signal: controller.signal });
              if (!response.ok) throw new Error('Could not ' + act + ' this goal: ' + Harness.api.why(response));
            })(),
            new Promise((_, reject) => { deadline = setTimeout(() => { reject(new Error('The station did not answer. See what the goal says before you try again.')); controller.abort(); }, 15000); })
          ]);
          notify(act === 'pause' ? 'goal paused' : 'goal resumed', 'good');
        } catch (error) { notify(error.message || 'could not reach the station', 'warn'); sfx('bad'); }
        finally {
          clearTimeout(deadline); ++refreshGeneration;
          pendingControls.delete(id);
          listEl.querySelectorAll('.mc-row').forEach(el => { if (el.dataset.id === id) el.querySelectorAll('button[data-act]').forEach(b => { b.disabled = false; }); });
        }
        refresh(); return;
      }
    });

    // ---------- START A LOOP: pick a shape, fill two blanks ----------
    // ---------- STEP 1: pick a shape ----------
    function shapeCards() {
      const tpl = T(); if (!tpl) { shapesEl.innerHTML = '<div class="mc-detail">the kinds of goal could not be loaded — close and open this window again</div>'; return; }
      shapesEl.innerHTML = tpl.list(!!source).map(t =>
        // (org D10 polish) a picker tile is glyph + name + one short stat: what the loop does is its tip, never a sentence under the name
        '<button type="button" class="lp-shape' + (t.id === pickedId ? ' on' : '') + '" aria-pressed="' + (t.id === pickedId) + '" data-tpl="' + esc(t.id) + '" data-tip="' + esc(t.tagline) + '" aria-description="' + esc(t.tagline) + '">' +
          '<span class="lp-shape-e">' + esc(t.emoji) + '</span>' +
          '<span class="lp-shape-n">' + esc(t.name) + '</span>' +
          // rigor is on the CARD, not buried — it is the difference between a proof and a convention.
          '<span class="lp-shape-r ' + (t.rigor === 'hard' ? 'hard' : 'soft') + '">' +
            (t.rigor === 'hard' ? '✓ ends on a real check' : '~ ends on its own report') + '</span>' +
        '</button>').join('');
      shapesEl.querySelectorAll('.lp-shape').forEach(b => b.addEventListener('click', () => {
        if (pickedId === b.dataset.tpl) return;
        const purpose = formEl.querySelector('textarea.lp-p');
        const goal = purpose?.value;
        const budget = formEl.querySelector('#lp-cap');
        const edited = purpose?.dataset.dirty || budget?.dataset.dirty;
        dailyCap = budget?.value ?? dailyCap;
        pickedId = b.dataset.tpl; sfx('click'); checkApproval = null; shapeCards(); renderForm(goal);
        if (edited) formEl.querySelector('textarea.lp-p').dataset.dirty='1';
      }));
    }

    // ---------- STEP 2: describe it ----------
    // one field per row. The placeholder carries the example; suggestion chips under every field turned out to
    // be scaffolding the form did not need.
    function fieldRow(pm) {
      const label = source && pickedId==='step-goal' ? '<span class="lp-task-label"></span>' : esc(pm.label);
      return '<label class="mc-lbl">' + label +
        (pm.required ? ' <span style="color:var(--bad)">*</span>' : ' <span class="dim">(optional)</span>') +
        '<textarea class="key-input lp-p" data-key="' + esc(pm.key) + '" rows="2" placeholder="' + esc(pm.placeholder || '') + '" style="resize:vertical"></textarea>' +
        '</label>';
    }

    let checkRead = 0;   // the newest look for a check command: an older answer belongs to another folder or form
    function renderForm(goal = source?.text) {
      const tpl = T(); if (!tpl) return;
      const t = tpl.get(pickedId); if (!t) return;
      body.querySelector('#lp-s2').hidden = false;
      ++checkRead;
      if (source) {
        const summary=body.querySelector('#lp-method-title');
        summary.textContent=t.id==='step-goal'?'Stop after '+t.dryStopAfter+' passes with no reported progress · Change':'Stop when ' + (t.rigor==='hard'?'the project check passes':t.id==='research'?'research turns up nothing new':'the agent finds no more fixes')+' · Change';
        summary.parentElement.open=false;
      }

      const projectRow = t.needsProject
        ? '<label class="mc-lbl">Which project? <span style="color:var(--bad)">*</span>' +
          '<div class="lp-dir"><input id="lp-dir" class="key-input" placeholder="the folder this goal works in" value="' + esc(pickedDir) + '" autocomplete="off">' +
          '<button class="bb xs" id="lp-pick" type="button">PICK</button></div></label>'
        : '';
      /* THE CHECK COMMAND IS NO LONGER A QUESTION when we can answer it ourselves. Typing a shell command is
         the most technical thing this form ever asked for, and /api/loops/detect already reads the project's
         real manifests. So: detected -> state it as a FACT, no field. Not detected -> ask, because the loop
         cannot have a machine-checked ending without one. The command stays visible either way: it is run at
         your project root and you are entitled to see exactly what that is. */
      const checkRow = t.check
        ? '<div id="lp-checkrow" class="lp-checkline dim">Pick a project folder. StarNet then finds the command that tests it.</div>' +
          '<input id="lp-check" class="lp-p" data-key="check" type="hidden">'
        : '';

      formEl.innerHTML =
        projectRow +
        t.params.filter(pm => pm.key !== 'check').map(fieldRow).join('') +
        checkRow +
        // WHO RUNS IT is a real choice, not an advanced setting — it belongs in the open.
        (source ? '<details class="lp-who"><summary></summary>' : '<div class="mc-lbl"><span>Which agent runs it</span>')+
          '<div class="lp-agent-pick" role="group" aria-label="Goal agent">' +
            roster.map(a => '<button type="button" class="rt-agent-btn' + (a.id === loopAgentId ? ' active' : '') + '" aria-pressed="' + (a.id === loopAgentId) + '" data-agent="' + esc(a.id) + '" style="--rt-agent-color:' + esc(a.color || 'var(--ph)') + '">' +
              '<span class="rt-agent-dot"></span><span class="rt-agent-name">' + esc(a.name || a.id) + '</span></button>').join('') +
          '</div>' + (source ? '</details>' : '</div>') +
        '<details class="lp-adv"><summary>Daily budget &amp; full instructions</summary>' +
        '<div class="lp-cycle"><span class="dim">each pass:</span> ' +
          t.shape.map(s => '<span class="lp-step-i">' + esc(s) + '</span>').join('<span class="lp-step-sep">›</span>') + '</div>' +
        '<div class="mc-detail ' + (t.rigor === 'hard' ? '' : 'dim') + '" style="margin-bottom:8px">' + esc(tpl.rigorNote(t)) + '</div>' +
          '<label class="mc-lbl">Stop for the day after <span class="dim">(0 = no limit)</span>' +
            '<div class="lp-dir"><span class="dim">$</span><input id="lp-cap" class="key-input" type="decimal" inputmode="decimal" autocomplete="off" value="' + esc(String(dailyCap)) + '"></div></label>' +
          (source ? '<pre id="lp-prev"></pre>' : '<details class="lp-preview"><summary>Preview the full instructions</summary><pre id="lp-prev"></pre></details>') +
        '</details>';
      const purpose = formEl.querySelector('textarea.lp-p');
      if (goal && purpose) purpose.value = goal;
      if (source) {
        // Show the spending limit without opening the full prompt and cycle.
        const advanced = formEl.querySelector('.lp-adv');
        const cap=formEl.querySelector('#lp-cap').closest('label');
        cap.firstChild.textContent='Daily limit ';
        formEl.querySelector('.lp-who').before(cap);
        advanced.querySelector('summary').textContent='Full instructions';
      }
      formEl.querySelectorAll('.rt-agent-btn').forEach(b => b.addEventListener('click', () => {
        loopAgentId = b.dataset.agent || 'agent'; sfx('click');
        if (source) formEl.querySelector('.lp-who').open=false;
        formEl.querySelectorAll('.rt-agent-btn').forEach(btn => { const selected = btn === b; btn.classList.toggle('active', selected); btn.setAttribute('aria-pressed', String(selected)); });
        gate();
      }));

      const dirEl = formEl.querySelector('#lp-dir');
      const checkEl = formEl.querySelector('#lp-check');
      const capEl = formEl.querySelector('#lp-cap');

      if (dirEl) {
        /* DETECT, then STATE IT — the user should not have to know their own test command by heart. When the
           project's manifests answer the question we say what will run and why, as a fact with no field. Only
           when nothing is recognisable do we ask, because a machine-checked ending is impossible without one.
           The command is always SHOWN: it runs at your project root, so you are entitled to see it. */
        const detect = async drawn => {
          const val = (dirEl.value || '').trim(), read = ++checkRead;
          const rowEl = formEl.querySelector('#lp-checkrow');
          if (checkEl) checkEl.dataset.dir = val;
          if (!val && checkEl && rowEl) {
            checkEl.value = '';
            rowEl.className = 'lp-checkline dim';
            rowEl.textContent = 'Pick a project folder. StarNet then finds the command that tests it.';
          } else if (checkEl && rowEl) {
            rowEl.className = 'lp-checkline dim'; rowEl.textContent = 'reading the project…';
            checkEl.value = ''; gate();   // the command of another project never stays
            try {
              const res = await Harness.api.post('/api/loops/detect', { path: val });
              if (read !== checkRead) return;
              const r = res.j;
              if (res.ok && r.cmd) {
                checkEl.value = r.cmd;
                rowEl.className = 'lp-checkline';
                rowEl.innerHTML = 'After each pass the station will run <code>' + esc(r.cmd) + '</code> ' +
                  '<span class="dim">— ' + esc(r.why) + '.</span> ' +
                  '<button type="button" class="lp-link" id="lp-checkedit">change</button>';
                const ed = rowEl.querySelector('#lp-checkedit');
                if (ed) ed.addEventListener('click', () => { sfx('click'); askForCheck(r.cmd); });
              } else {
                // nothing recognisable is the station's answer (ok, no cmd); a refusal says why it could not read the project
                askForCheck('', res.ok ? (r.why || '') : 'the station could not read the project: ' + Harness.api.why(res), drawn);
              }
            } catch (_) { if (read !== checkRead) return; askForCheck('', 'the station did not answer, so the project was not read', drawn); }
          }
          gate();
        };
        // the fallback: nothing recognisable here, so the one question we cannot answer for them.
        function askForCheck(current, why, drawn) {
          const rowEl = formEl.querySelector('#lp-checkrow'); if (!rowEl) return;
          rowEl.className = 'lp-checkline';
          rowEl.innerHTML = '<label class="mc-lbl">What command checks this project? <span style="color:var(--bad)">*</span>' +
            '<input id="lp-checktext" class="key-input" placeholder="npm test" value="' + esc(current || '') + '" autocomplete="off">' +
            '<span class="dim">' + esc(why || 'the station runs it after each pass to know when the goal is done') + '</span></label>';
          const inp = rowEl.querySelector('#lp-checktext');
          inp.addEventListener('input', () => { checkEl.value = inp.value; gate(); });
          if (!drawn) inp.focus();
        }
        dirEl.addEventListener('change', () => detect());
        if (checkEl && dirEl.value.trim()) detect(true);   // the folder is already filled in: nobody will pick it again
        dirEl.addEventListener('input', gate);
        const pick = formEl.querySelector('#lp-pick');
        if (pick) pick.addEventListener('click', async () => {
          sfx('click');
          // the station's native chooser (POST /api/projects/pickfolder; this used to post to /api/folderpick, a route that never
          // existed). A cancel ({ok:true, cancelled:true}) says nothing; a refusal says why.
          try {
            const res = await Harness.api.post('/api/projects/pickfolder', {}, { timeoutMs: 6 * 60 * 1000 });   // a human is browsing (5 min)
            if (res.ok && res.j.path) { pickedDir = res.j.path; dirEl.value = res.j.path; dirEl.dispatchEvent(new Event('change')); }
            else if (!res.ok) notify('could not open the folder picker: ' + Harness.api.why(res) + ' — type the path instead', 'warn');
          } catch (_) { notify('could not open the folder picker — type the path instead', 'warn'); }
        });
      }

      formEl.querySelectorAll('.lp-p').forEach(el => el.addEventListener('input', gate));
      if (capEl) capEl.addEventListener('input', () => { capEl.dataset.dirty='1'; gate(); });
      gate();
    }

    // ---------- STEP 3: the plain-English confirmation ----------
    function currentValues() {
      const values = {};
      formEl.querySelectorAll('.lp-p').forEach(el => { values[el.dataset.key] = el.value; });
      // a check counts only for the folder it was found in or typed for
      const checkEl = formEl.querySelector('#lp-check');
      if (checkEl && checkEl.dataset.dir !== currentExtra().workdir) values.check = '';
      return values;
    }
    function currentExtra() {
      const dirEl = formEl.querySelector('#lp-dir');
      const capEl = formEl.querySelector('#lp-cap');
      return {
        workdir: dirEl ? (dirEl.value || '').trim() : '',
        agentId: loopAgentId,
        perDayUsd: capEl && !U.money(capEl).why ? U.money(capEl).n : 0
      };
    }
    // a daily limit that cannot be read is no "no limit": the goal waits, and #lp-limit says why
    const capWhy = () => { const el = formEl.querySelector('#lp-cap'), why = el ? U.money(el).why : ''; return why && 'Daily limit: ' + why + '.'; };
    /* gate — reveal step 3 once the loop is actually describable, and keep the summary + prompt preview in
       sync. Nothing is DISABLED here: a missing field simply means there is not yet a loop to summarise,
       which is a statement of fact rather than a permission wall. */
    function gate() {
      preflightOk = '';   // the form changed — re-check before starting
      const tpl = T(); const t = tpl && tpl.get(pickedId); if (!t) return;
      const taskLabel=formEl.querySelector('.lp-task-label');
      const agentName=roster.find(a=>a.id===loopAgentId)?.name || loopAgentId;
      if (taskLabel) taskLabel.textContent='What should '+agentName+' work on?';
      if (source) formEl.querySelector('.lp-who > summary').textContent='Agent · '+agentName+' · Change';
      const values = currentValues(), extra = currentExtra();
      const missing = tpl.requiredMissing(t, values);
      const needDir = t.needsProject && !extra.workdir;
      const s3 = body.querySelector('#lp-s3');
      const prev = formEl.querySelector('#lp-prev');
      const spec = tpl.buildSpec(t, values, extra);
      if (prev) prev.textContent = spec?.objective || '';
      {
        // loopjob-store caps the whole objective, including the stopping instructions.
        const excess=spec.objective.length-4000;
        const limit=body.querySelector('#lp-limit');
        limit.textContent=excess>0?'Shorten the task by '+excess+' characters so the full instructions fit.':capWhy();
        limit.hidden=!limit.textContent;
        if (!limit.hidden) { s3.hidden=true; return; }
      }
      if (missing.length || needDir) { s3.hidden = true; return; }
      s3.hidden = false;
      const ready=body.querySelector('#lp-ready');
      ready.classList.toggle('lp-brief',t.id==='step-goal');
      if (t.id==='step-goal') {
        ready.textContent=(extra.perDayUsd?'':'No daily limit. ')+'Pauses at '+spec.queueCap+' results awaiting your review. Stop anytime.';
        return;
      }
      ready.innerHTML = tpl.readySummary(t, values, extra)
        .map(r => '<div class="lp-ready-r"><b>' + esc(r.k) + '</b><span>' + esc(r.v) + '</span></div>').join('');
    }

    async function createLoop() {
      const tpl = T(); const t = tpl && tpl.get(pickedId); if (!t) return;
      const values = currentValues(), extra = currentExtra();
      if (tpl.buildSpec(t,values,extra).objective.length>4000 || capWhy()) { gate(); return; }
      const missing = tpl.requiredMissing(t, values);
      if (missing.length) {
        sfx('bad');
        const el = formEl.querySelector('.lp-p[data-key="' + missing[0] + '"]');
        if (el) { el.classList.add('mkt-bad'); el.focus(); }
        msgEl.innerHTML = '<span style="color:var(--bad)">fill in: ' + esc(missing.join(', ')) + '</span>';
        return;
      }
      if (t.needsProject && !extra.workdir) { sfx('bad'); msgEl.innerHTML = '<span style="color:var(--bad)">this shape needs a project folder</span>'; return; }
      pickedDir = extra.workdir; dailyCap = extra.perDayUsd;

      /* IN-FLIGHT GUARD: START awaits bless -> testcheck -> POST /api/loops (~1s). Unguarded, a double-
         click created TWO paid loops — and the second click could also satisfy the preflight's own
         "press START again to go ahead anyway" arm on a SINGLE intent. Held for the whole sequence. */
      const startBtn = body.querySelector('#lp-create');
      if (startBtn && startBtn.disabled) return;
      if (startBtn) startBtn.disabled = true;
      const releaseStart = () => { if (startBtn) startBtn.disabled = false; };

      msgEl.textContent = 'starting…';
      if (extra.workdir) {
        try {
          const b = await Harness.api.post('/api/projects/bless', { path: extra.workdir, surface: 'interactive' });
          if (!b.ok) { msgEl.innerHTML = '<span style="color:var(--bad)">✕ that folder could not be approved: ' + esc(Harness.api.why(b)) + '</span>'; sfx('bad'); releaseStart(); return; }
        } catch (_) { msgEl.innerHTML = '<span style="color:var(--bad)">✕ could not reach the station</span>'; sfx('bad'); releaseStart(); return; }
      }

      /* THE CHECK PRE-FLIGHT, now automatic. It used to be a TEST button, which asked the user to know to
         press it; the form reads fine without that scaffolding, but the guard behind it is not scaffolding —
         a check that ALREADY passes makes the loop finish on its first pass and declare "objective met"
         having done nothing, which is the app claiming a success that never happened. So START runs it and
         only speaks up when something is actually wrong.

         NOT A WALL. A second click proceeds anyway (someone may genuinely intend a check that cannot run yet,
         e.g. deps this loop will install). It makes the mistake visible; it does not overrule the Commander. */
      const cmdNow = (values.check || '').trim(), tried = extra.workdir + ' | ' + cmdNow;
      if (cmdNow && extra.workdir && preflightOk !== tried) {
        try {
          // the station runs the project's check for up to 120 s: wait for its verdict, never the page's own deadline
          const res = await Harness.api.post('/api/loops/testcheck', { path: extra.workdir, cmd: cmdNow }, { timeoutMs: 150000 });
          const r = res.j || {};
          if (r && typeof r.checkApproval === 'string') checkApproval = { id: r.checkApproval, workdir: extra.workdir, cmd: cmdNow };
          const warn = !res.ok ? 'the check could not be tried: ' + Harness.api.why(res)
            : r.alreadyGreen ? 'that check ALREADY passes — this goal would finish immediately with nothing to do'
            : r.couldNotRun ? 'that command could not run — ' + String(r.summary || '').slice(0, 90) : null;
          if (warn) {
            preflightOk = tried;   // armed: the next click goes ahead regardless
            msgEl.innerHTML = '<span style="color:var(--gold)">⚠ ' + esc(warn) + '</span>' +
              '<span class="dim"> — fix it above, or press START again to go ahead anyway.</span>';
            sfx('bad');
            releaseStart();
            return;
          }
        } catch (_) { /* the pre-flight is a courtesy; never block creation on a station hiccup */ }
      }

      const spec = tpl.buildSpec(t, values, Object.assign({}, extra, { workdir: extra.workdir || undefined }));
      if (checkApproval && spec.checkCmd === checkApproval.cmd && extra.workdir === checkApproval.workdir) spec.checkApproval = checkApproval.id;
      checkApproval = null;   // one use, whatever the station answers
      try {
        // "loop started" only on the station's yes: a 409 {ok:false, code} without an error key used to read as started
        const res = await Harness.api.post('/api/loops', spec);
        if (!res.ok) { msgEl.innerHTML = '<span style="color:var(--bad)">✕ ' + esc(Harness.api.why(res)) + '</span>'; sfx('bad'); releaseStart(); return; }
        msgEl.textContent = '';
        notify(t.id==='step-goal' ? 'Goal started. Review progress in Work › Automations.' : 'goal started — it runs until ' + (t.rigor === 'hard' ? 'your check passes' : 'it stops finding things'), 'good');
        sfx('click');
        // the found command stays with its folder: the line above still says that it will run
        formEl.querySelectorAll('.lp-p').forEach(el => { if (el.id !== 'lp-check') el.value = ''; delete el.dataset.dirty; });
        delete formEl.querySelector('#lp-cap').dataset.dirty;
        body.querySelector('#lp-s3').hidden = true;
        consoleSection['automation'] = 'loops';
        const tab = body.querySelector('#con-tab-automation-loops'); if (tab) tab.click();
        refresh();
      } catch (e) { msgEl.innerHTML = '<span style="color:var(--bad)">✕ ' + esc((e && e.message) || 'could not reach the station') + '</span>'; sfx('bad'); }
      releaseStart();
    }
    body.querySelector('#lp-create').addEventListener('click', createLoop);
    shapeCards(); renderForm(); refresh();
    // poll while the window is open — a loop advances on its own tick, so the panel must not go stale.
    // ONE POLLER PER WINDOW BODY (idle CPU piece 3, 2026-10-20): StationUI re-renders a window by running its builder
    // again on the SAME connected body, and every wire() armed one more 4 s poller that died only once the body left the
    // DOM. Re-arming replaces the body's one poller, so this render's refresh is the only one reading /api/loops.
    if (body.__lpPoll) clearInterval(body.__lpPoll);
    const poll = body.__lpPoll = setInterval(() => {
      if (body.isConnected) { refresh(); return; }
      clearInterval(poll);
      if (body.__lpPoll === poll) body.__lpPoll = 0;
    }, 4000);
    // the render contract: closing the window stops this poller at once (not on its next beat)
    if (H.scopeOf) H.scopeOf(body).own('loops-poll', () => { clearInterval(poll); if (body.__lpPoll === poll) body.__lpPoll = 0; });
    }

    return { sections, wire };
  }

  AutomationWindow.registerLane(loopsLane);

  /* ================= THE WATCHER — a loop that needs you must SAY so =====================================
     A loop's whole cadence depends on the Commander noticing that it stopped. Without this it parks on a full
     queue and waits in silence forever, which turns "it stops for your verdict" into "it stops" — the loop
     looks broken and the feature quietly fails. This runs whenever the app is up (not only while the window
     is open) and does two things:

       · a COUNT BADGE on the AUTOMATION dock item (the loops' home since the ROUTINES+LOOPS merge),
         so the state is visible at a glance;
       · ONE toast per newly-arrived candidate, keyed by (loopId, iteration) so a poll never re-announces
         work already announced — including across a reload, because the seen-set is persisted.

     Deliberately NOT a COMMS beat: the beat slot is governed by locked rules (one post-run beat at a time,
     decided cards vanish) and a loop finishing is not a conversational turn. A badge plus a toast is the
     honest, low-risk surface; a channel ping for a Commander who is genuinely away is a later, separate call
     that belongs server-side next to cron's autoNotify. */
  const SEEN_KEY = 'starnet.loops.seen.v1';
  const loadSeen = () => { try { return new Set(JSON.parse(localStorage.getItem(SEEN_KEY) || '[]')); } catch (_) { return new Set(); } };
  const saveSeen = (s) => { try { localStorage.setItem(SEEN_KEY, JSON.stringify([...s].slice(-400))); } catch (_) {} };

  function paintBadge(n) {
    const btn = document.querySelector('#bb-work');
    if (!btn) return;
    let dot = btn.querySelector('.lp-badge');
    if (!n) { if (dot) dot.remove(); return; }
    if (!dot) { dot = document.createElement('span'); dot.className = 'lp-badge'; btn.appendChild(dot); }
    dot.textContent = String(n);
    dot.title = n + ' goal result' + (n === 1 ? '' : 's') + ' waiting on you';
  }

  let reviewWaiting = [];
  if (typeof window !== 'undefined') window.LoopsReview = { waiting: () => reviewWaiting.map(l => Object.assign({}, l)) };
  /* what waits on review, from ANY /api/loops read: this 25 s watcher's, and the GOAL LOOPS window's own (every 4 s while it
     is open, and right after an APPROVE / REJECT / DELETE). One place sets the AUTOMATE badge, settles the bell and feeds
     NEEDS YOU, so a verdict clears all three together. */
  function applyReview(loops) {
    let waiting = 0;
    for (const l of loops) waiting += (l && l.pendingCount) || 0;
    paintBadge(waiting);
    // every result reviewed: the bell's "waiting on your review" leaves NEEDS YOU (it stayed lit for good)
    if (!waiting && typeof StationUI !== 'undefined' && StationUI.settleNotifs) StationUI.settleNotifs('loops-review');
    // org P01: NEEDS YOU lists each loop with results waiting on review, from this same read (never the bell's entry)
    const before = JSON.stringify(reviewWaiting);
    reviewWaiting = loops.filter(l => l && l.id && (l.pendingCount || 0) > 0).map(l => ({ id: l.id, name: l.name || '', agentId: l.agentId || '', count: l.pendingCount,
      since: Math.min(...(l.pending || []).map(p => Number(p.endedAt) || Infinity)) }))
      .map(l => Object.assign(l, { since: isFinite(l.since) ? l.since : 0 }));
    // the list moved: the rail (SESSIONS only — NeedsYou.render keeps itself hidden elsewhere) and the bell follow now, not on
    // the rail's next heartbeat
    if (JSON.stringify(reviewWaiting) !== before) {
      if (typeof NeedsYou !== 'undefined' && NeedsYou.render) NeedsYou.render();
      if (typeof StationUI !== 'undefined' && StationUI.badges) StationUI.badges();
    }
  }
  async function watch() {
    if (typeof PollGate !== 'undefined' && PollGate.away && PollGate.away()) return;
    let j;
    try {
      const r = await fetch('/api/loops', { headers: { 'X-StarNet-Token': window.__STARNET_API_TOKEN__ || '' } });
      if (!r.ok) return;                        // an errored read must not clear the waiting badge
      j = await r.json();
    }
    catch (_) { return; }                       // station offline — say nothing rather than guess
    const loops = (j && j.loops) || [];
    const seen = loadSeen();
    const fresh = [];
    for (const l of loops) {
      for (const p of (l.pending || [])) {
        const key = l.id + ':' + p.n;
        if (!seen.has(key)) { seen.add(key); fresh.push({ l, p }); }
      }
    }
    applyReview(loops);
    if (fresh.length) saveSeen(seen);
    // announce at most one line per sweep — N new candidates at once is one event to a human, not N.
    if (fresh.length && typeof StationUI !== 'undefined' && StationUI.h && StationUI.h.notify) {
      const f = fresh[0];
      StationUI.h.notify(fresh.length === 1
        ? '∞ ' + (f.l.name || 'a goal') + ' has work for you — #' + f.p.n + ' ' + (f.p.title || '')
        : '∞ ' + fresh.length + ' goal results are waiting on your review', 'good', undefined, { kind: 'needs', key: 'loops-review', go: { term: 'loops' } });
    }
  }
  // first sweep after boot settles, then a slow heartbeat (watch() gates itself via PollGate.away()).
  setTimeout(() => { watch(); setInterval(watch, 25000); }, 6000);
})();
