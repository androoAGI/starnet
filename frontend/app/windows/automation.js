/* STARNET — windows/automation.js : the AUTOMATION window (ROUTINES + LOOPS, one console).

   NAV CONDENSE (2026-08-04): the WORK dock sold three flavours of "job" — TASKS, ROUTINES, LOOPS —
   and the subtitles were already apologising for it. ROUTINES answer WHEN, LOOPS answer UNTIL; both
   are standing automation over the same crew, and their windows had the identical shape (an ACTIVE
   list + a CREATE flow). So they now share ONE dock item and ONE console window with four sections:
   ACTIVE ROUTINES · CREATE ROUTINE · ACTIVE LOOPS · START A LOOP.

   Mechanics: this file owns the window slot (key `automation`) and a tiny lane registry. Loads AFTER
   stationui.js and BEFORE windows/routines.js + windows/loops.js (see index.html); each of those
   registers a LANE — a function of (body) returning { sections, wire } — instead of mounting its own
   console. buildAutomation concatenates the lanes' sections into one mountConsole call, then runs
   each lane's wire() against the shared body. All panes are mounted up-front (mountConsole's design),
   the two lanes' ids are disjoint (rt-* / lp-*), so both wirings coexist untouched. */
'use strict';
(() => {
  if (typeof StationUI === 'undefined' || !StationUI.registerWindow) return;
  const lanes = [];
  // the seam routines.js / loops.js register through. Kept deliberately tiny: order of registration
  // (script order in index.html) is the section order in the rail — routines first, loops second.
  let draft = null;
  let awayAgent = null;
  // A door to this window while it is already open under another one: bring it forward, or the press looks like it did nothing (0.17 hold)
  function forward() {
    const w = document.querySelector('.automation-win');
    if (!w || typeof U === 'undefined' || !U.zTop) return;
    w.style.zIndex = U.zTop();
    try { w.focus({ preventScroll: true }); } catch (_) {}
  }
  window.AutomationWindow = {
    registerLane(fn) { if (typeof fn === 'function') lanes.push(fn); },
    manage(section,id) {
      if (StationUI.h.resumeDraft?.('automation')) return;
      StationUI.h.navigateWork('workflows','automation',section);
      if (id) reveal(section,id);
    },
    openAway(agentId) {
      if (StationUI.h.resumeDraft?.('automation')) return;
      awayAgent = agentId || null;
      StationUI.openTerm('automation', 'away');
      StationUI.h.rerender('automation');
      forward();
    },
    openDraft(value) {
      draft = Object.assign({}, value || {});
      StationUI.openTerm('automation', 'routines-create');
      forward();
    }
  };

  /* A DRAFT IS AN AGENT'S TASK (org wire AUTO-P16-3): RUN BY is set to the draft's agent; a draft whose agent has no button on this roster
     (none named, or one not aboard) puts RUN BY back on an agent when it sits on a WORKFLOW — routines.js keeps that pick as window state
     (routineLineKey), and a stale one would save the draft's prompt as runsLine at that workflow's first BAY. The select's own change
     handler clears the pick, so the form and the save read one choice. */
  function applyDraftAgent(body, agentId) {
    const agentButton = Array.from(body.querySelectorAll('.rt-agent-btn')).find(b => b.dataset.agent === agentId);
    if (agentButton) { agentButton.click(); return; }
    const sel = body.querySelector('#rt-agent-select');
    if (!sel || String(sel.value || '').indexOf('line:') !== 0) return;
    const first = Array.from(sel.options || []).find(o => o && !o.disabled && String(o.value || '').indexOf('line:') !== 0);
    if (first) { sel.value = first.value; sel.dispatchEvent(new Event('change')); }
  }

  // The two managers fetch independently. Wait only for the selected record,
  // scoped to this visit, then leave their normal controls and refresh alone.
  function reveal(section, id) {
    const page = document.querySelector('.automation-win .con-sec[data-section="' + section + '"]');
    if (!page) return;
    const observer = new MutationObserver(find);
    const timer = setTimeout(stop, 8000);
    function stop() { observer.disconnect(); clearTimeout(timer); }
    function find() {
      if (!page.isConnected || StationUI.h.consoleSection.automation !== section) return stop();
      const row = Array.from(page.querySelectorAll('.mc-row[data-id]')).find(r=>r.dataset.id === id);
      if (!row) return;
      stop();
      row.tabIndex = -1; row.focus({preventScroll:true}); row.scrollIntoView({block:'nearest'});
    }
    observer.observe(page,{childList:true,subtree:true}); find();
  }

  function buildAutomation(body) {
    const built = lanes.map(fn => fn(body)).filter(b => b && Array.isArray(b.sections));
    const sections = built.reduce((acc, b) => acc.concat(b.sections), []);
    const H = StationUI.h;
    sections.push({ id: 'away', label: 'WHILE I’M AWAY', glyph: '◈', desc: 'A list of jobs your agent builds by itself while you do something else.', build: pane => {
      pane.innerHTML = '<div class="away-picker"><label for="auto-away-agent">Agent</label><select id="auto-away-agent" class="key-input">' + H.present.map(a => '<option value="' + H.esc(a.id) + '">' + H.esc(a.name || a.id) + '</option>').join('') + '</select></div><div id="auto-away-body"></div>' +
        // 12-07 (Andrew: "Noone can understand the away work menu"): the fold and its paragraph are two doors now (easy-work.js);
        // #auto-initiative is the same control with the same handler below, drawn as a card. Without the kit it is the old key.
        (typeof EasyWork !== 'undefined' ? EasyWork.doors(['deliverables:away', 'settings-autonomy:away#auto-initiative']) : '<button class="bb sm" id="auto-initiative">OPEN INITIATIVE SETTINGS</button>');
    }});
    const labels = { routines: 'Schedules', 'routines-create': 'New schedule', loops: 'Until complete', 'loops-start': 'New goal', away: 'Away work' };
    const fromWorkflow = sections.find(s=>s.id==='loops-start')?.fromWorkflow;
    const hints = { routines: 'Next runs and recent results', 'routines-create': 'Repeat a task at a chosen time', loops: 'Progress and work to review', 'loops-start': 'Work toward a defined stopping point', away: 'Queued work between messages' };
    if (fromWorkflow) labels['loops-start']='Until complete';
    sections.forEach(sec => { sec.label = labels[sec.id] || sec.label; });
    StationUI.h.mountConsole(body, 'automation', sections, { search: false });
    /* ONE SCREEN PER TAB (2026-11-11, Andrew: "All three"). AUTOMATE's own tabs (SCHEDULES / GOAL LOOPS / AWAY WORK)
       already pick the area and every page here fits one screen, so the second side rail (one or two entries per area)
       is not drawn any more. A list page carries a NEW key at the end of its heading that opens the form in the same
       screen, the form carries the way back, and ON ITS OWN is a strip over the screen. Nothing is removed: the page
       ids, the CHANGE door and the console's tab buttons are the same ones. The tab buttons stay in the page unseen
       (utility-menus.css), because routines.js, loops.js, the chat doors and the QA journey move between pages by
       clicking them. */
    // ONE AUTOMATION DOOR: the agents' initiative lives in SETTINGS › AUTONOMY, but whoever opens AUTOMATION sees it
    // here (read from the confirmed posture, never assumed) with a CHANGE door — no hunting through two windows. The rung
    // name comes from the dial's one INITIATIVE_RUNGS table (StationUI.initiativeLabel), so AUTOMATE reads SMALL JOBS
    // exactly where SETTINGS › AUTONOMY does.
    const pane = body.querySelector('.con-pane');
    const col = document.createElement('div'); col.className = 'con-col';
    const own = document.createElement('div'); own.className = 'auto-init-head auto-own';
    const sum = (typeof AutonomyStore !== 'undefined' && AutonomyStore.summary) ? AutonomyStore.summary() : null;
    own.innerHTML = '<div class="set-sub"><span class="set-sub-k">ON ITS OWN</span><span class="set-sub-d">'
      + (sum ? H.esc(StationUI.initiativeLabel(sum.initiative)) : 'not loaded yet') + '</span></div>'
      + '<button type="button" class="bb sm" id="auto-init-change" data-tip="Whether agents start work nobody asked for. It does not change the schedules here.">CHANGE</button>';
    own.querySelector('#auto-init-change').addEventListener('click', () => H.openTerm('settings', 'autonomy'));
    body.insertBefore(col, pane); col.appendChild(own); col.appendChild(pane);
    // The agent's initiative is unrelated to the user's schedule or goal.
    own.hidden = H.consoleSection.automation !== 'away';
    const secOf = id => body.querySelector('.con-sec[data-section="' + id + '"]');
    // where the keyboard lands on a page: a form's first control, or a list page's own NEW key
    const land = (id, form) => {
      const sec = secOf(id); if (!sec) return;
      const first = form ? Array.from(sec.querySelectorAll('.con-sec-body :is(input, textarea, select, button)')).find(e => !e.disabled && e.getClientRects().length) : null;
      const to = first || sec.querySelector('.auto-page-key');
      try { if (to) to.focus(); } catch (_) {}
    };
    // The console focuses its tab button after a click, and that button is not drawn here. So whoever changed the page
    // (a page key, an empty-state key in routines.js or loops.js), a keyboard left on nothing lands on the page it opened.
    body.querySelectorAll('.con-rail-item').forEach(tab => tab.addEventListener('click', () => {
      const at = document.activeElement, id = tab.dataset.section;
      own.hidden = id !== 'away';
      if (!at || at === document.body || !at.getClientRects().length) land(id, id === 'routines-create' || id === 'loops-start');
    }));
    [['routines', 'routines-create'], ['loops', 'loops-start']].forEach(([list, form]) => {
      [[list, form, '+ '], [form, list, '← ']].forEach(([from, to, mark]) => {
        const head = secOf(from) && secOf(from).querySelector('.con-sec-head');
        if (!head || !secOf(to) || (fromWorkflow && from==='loops-start')) return;
        const key = document.createElement('button'); key.type = 'button'; key.className = 'bb sm auto-page-key';
        key.dataset.autoGo = to; key.dataset.tip = hints[to] || '';
        key.textContent = mark + String(labels[to] || to).toUpperCase();
        key.addEventListener('click', () => {
          const tab = body.querySelector('#con-tab-automation-' + to); if (!tab) return;
          tab.click(); land(to, to === form);
        });
        head.appendChild(key);
      });
    });
    body.querySelectorAll('[data-auto-tab]').forEach(button => button.addEventListener('click', () => {
      body.querySelectorAll('[data-auto-tab]').forEach(b => b.setAttribute('aria-pressed', String(b === button)));
      body.querySelectorAll('[data-auto-panel]').forEach(p => { p.hidden = p.dataset.autoPanel !== button.dataset.autoTab; });
    }));
    built.forEach(b => { if (typeof b.wire === 'function') b.wire(); });
    // WHERE THIS LEADS (12-07, "ALL THESE PANELS SHOULD BE INTERCONNECTED"): each list page ends in doors to the panels it hands off to.
    // They sit at the foot of the page itself, outside the lists the lanes redraw; a form page gets none.
    if (typeof EasyWork !== 'undefined') {
      EasyWork.footDoors(secOf('routines'), ['deliverables:schedules', 'workflows:schedules']);
      EasyWork.footDoors(secOf('loops'), ['deliverables:loops']);
      EasyWork.wireDoors(body);
    }
    const picker = body.querySelector('#auto-away-agent');
    const awayBody = body.querySelector('#auto-away-body');
    picker.value = H.present.some(a => a.id === awayAgent) ? awayAgent : (H.present[H.sel] || H.present[0] || {}).id || '';
    const renderAway = () => {
      awayAgent = picker.value;
      const a = H.present.find(a => a.id === awayAgent);
      awayBody.innerHTML = a ? H.workshopCard(a) : '<p>No agents on this station. Recruit one to configure away work.</p>';
      if (a) H.wireWorkshop(awayBody, a);
    };
    picker.addEventListener('change', renderAway);
    body.querySelector('#auto-initiative').onclick = () => H.openTerm('settings', 'autonomy');
    renderAway();
    if (draft) {
      if (draft.widgetId) {
        const prompt = body.querySelector('#rt-prompt');
        if (prompt) prompt.dataset.widgetId = draft.widgetId;
      }
      if (draft.workflowTakeoverId) {
        const prompt = body.querySelector('#rt-prompt');
        if (prompt) {
          prompt.dataset.workflowTakeoverId = draft.workflowTakeoverId;
          const note = document.createElement('p'); note.className = 'set-about';
          note.textContent = 'Takeover review — ' + draft.count + ' separate completed requests. Check sources, changing dates, saved choices and required access. Choose when it runs below; nothing is scheduled until you add the schedule.';
          prompt.insertAdjacentElement('beforebegin', note);
          const evidence = document.createElement('details');
          const summary = document.createElement('summary'); summary.textContent = 'Requests behind this offer'; evidence.appendChild(summary);
          for (const item of (draft.evidence || [])) {
            const line = document.createElement('p'); line.textContent = new Date(item.at).toLocaleDateString() + ' — ' + item.quote; evidence.appendChild(line);
          }
          prompt.insertAdjacentElement('beforebegin', evidence);
        }
      }
      if(String(draft.prompt || '').includes('Pasted source (JSON string):')) {
        const note=document.createElement('p');note.className='warn';note.textContent='This draft contains a fixed pasted sample. For fresh updates on each run, replace that sample with an approved source folder before adding the schedule.';
        const prompt=body.querySelector('#rt-prompt');if(prompt)prompt.insertAdjacentElement('beforebegin',note);
      }
      for (const [selector, key] of [['#rt-name','name'],['#rt-prompt','prompt'],['#rt-workdir','workdir']]) {
        const el = body.querySelector(selector); if (el) el.value = String(draft[key] || '');
      }
      applyDraftAgent(body, draft.agentId);
      // REPEAT SENSE: a takeover carries the rhythm read off when the Commander actually asked. It only
      // pre-selects the picker; nothing is scheduled until the existing ADD click.
      const sug = draft.suggest;
      if (sug && sug.schedule && body._rtPicker && typeof body._rtPicker.set === 'function') {
        body._rtPicker.set(String(sug.schedule));
        const when = body.querySelector('#rt-when');
        if (when) {
          const hint = document.createElement('p'); hint.className = 'set-about'; hint.dataset.rtSuggest = '1';
          hint.textContent = 'Suggested: ' + String(sug.display || sug.schedule) + (sug.why ? ' — ' + String(sug.why) : '') + '. Change it if you like.';
          when.insertAdjacentElement('beforebegin', hint);
        }
      }
      draft = null; // a draft is not a routine; only the existing CREATE click can persist one.
    }
  }

  // another window, COMMS or a phone moved the switch this page shows: the page is read again from the station
  if (typeof U !== 'undefined' && U.bus) U.bus.on('workshop.grant', p => {
    const box = document.querySelector('.automation-win #ag-workshop-on');
    if (box && p && p.agentId === awayAgent && !box.disabled && box.checked !== p.on) document.querySelector('.automation-win #auto-away-agent').dispatchEvent(new Event('change'));
  });

  StationUI.registerWindow('automation', 'AUTOMATION', buildAutomation, { console: true, className: 'automation-win' });
})();
