/* STARNET — easy-play.js : QUESTS, NOTIFICATIONS and the FIELD MANUAL made plain (2026-12-07, the easy-StarNet pass; kit: easypanel.js).

   Andrew 12-07:
     QUESTS         "should be easy to use and FEEL LIKE A DAMN GAME. NOT SOME CONFUSING WHAT IS THIS MENU."
     FIELD MANUAL   "Beginners dont want some confusing all over the place guide, they want their questions answered"
     NOTIFICATIONS  "need real purpose, other wise whats the damn point of it"

   Three presentation passes over panels that already work. None of them owns state, and none removes a control:

     quests(body, ctx)   called at the end of stationui.js buildQuests. Puts THE CURRENT QUEST in the log's header (its name,
                         one line, the active goal's real done / total bar, ONE button), and turns every fold that sits
                         inside another fold into a plain headed block, so nothing in the log is two clicks deep.
     manualHome(tabs)    the FIELD MANUAL's front page: the questions a beginner asks, in seven cards. An answer is one to
     wireManual(body)    three short lines and one door to the real place. The eight full chapters stay one click away.
     notifInbox / notifRow    NOTIFICATIONS view, shared by the bell and station shortcuts.
     notifDoors()        the two places NOTIFICATIONS connects to: what pings you, and finished work.

   Doors open through places.js (the station's one list of where things are): data-ez-go="<place id>".
   Every number shown is read from the store that owns it (Goals.progress, NeedsYou); nothing is counted here. */
'use strict';
const EasyPlay = (() => {
  const esc = s => (typeof U !== 'undefined' ? U : require('../js/util.js')).esc(s);
  const icon = n => (typeof RailIcons !== 'undefined' && RailIcons.svg && n) ? (RailIcons.svg(n) || '') : '';
  const g = () => (typeof globalThis !== 'undefined' ? globalThis : {});
  const lastOpen = new Map();   // card list key -> the card last opened there (a list is rebuilt on a repaint)

  /* ---- the card (css/easypanel.css draws the head and body; css/easy-play.css the box) ---- */
  function card(id, ico, name, line, bodyHtml, open) {
    return '<section class="ez-card ezp-card' + (open ? ' ez-open' : '') + '" data-ezp="' + esc(id) + '">'
      + '<button type="button" class="ez-head" aria-expanded="' + (open ? 'true' : 'false') + '">'
      + '<span class="ez-ico" aria-hidden="true">' + icon(ico) + '</span>'
      + '<span class="ez-txt"><span class="ez-name">' + esc(name) + '</span>' + (line ? '<span class="ez-line">' + esc(line) + '</span>' : '') + '</span>'
      + '<span class="ez-chev" aria-hidden="true"></span></button>'
      + '<div class="ez-body"' + (open ? '' : ' hidden') + '>' + bodyHtml + '</div></section>';
  }
  function setOpen(c, on) {
    const head = c.querySelector(':scope > .ez-head'), body = c.querySelector(':scope > .ez-body');
    if (!head || !body) return;
    c.classList.toggle('ez-open', !!on); head.setAttribute('aria-expanded', on ? 'true' : 'false'); body.hidden = !on;
  }
  function toggleCard(c) {
    const list = c.parentElement, on = !c.classList.contains('ez-open');
    Array.from(list.children).forEach(x => { if (x !== c && x.classList && x.classList.contains('ez-open')) setOpen(x, false); });
    setOpen(c, on);
    const key = list.dataset && list.dataset.ezpKey;
    if (key) { if (on) lastOpen.set(key, c.dataset.ezp); else lastOpen.delete(key); }
    if (on) { try { c.scrollIntoView({ block: 'nearest' }); } catch (_) { /* already in view */ } }
  }

  /* ---- doors: one opener, the station's own (places.js) ---- */
  function go(placeId) {
    const G = g(), P = G.Places || (typeof Places !== 'undefined' ? Places : null);
    const place = P && P.get ? P.get(placeId) : null;
    if (!place || typeof StationUI === 'undefined') return false;
    const env = { ui: StationUI, build: typeof Build !== 'undefined' ? Build : null, app: typeof App !== 'undefined' ? App : null, market: typeof Marketplace !== 'undefined' ? Marketplace : null };
    try { const r = P.open(place, env); if (r && r.catch) r.catch(() => {}); } catch (_) { return false; }
    return true;
  }
  function onClick(ev) {
    const t = ev.target && ev.target.closest ? ev.target : null;
    if (!t) return;
    const head = t.closest('.ezp-card > .ez-head');
    if (head) { toggleCard(head.parentElement); return; }
    const door = t.closest('[data-ez-go]');
    if (door) {
      // a door out of the FIELD MANUAL closes the manual first, as its own doors do: it never covers the place it opened
      if (door.closest('.fm-body') && typeof StationUI !== 'undefined' && StationUI.closeTerm) { try { StationUI.closeTerm('manual'); } catch (_) { /* not open */ } }
      if (door.dataset.ezGo !== 'settings-alerts' && door.closest('.notifs-win') && typeof StationUI !== 'undefined') StationUI.closeTerm('notifs');
      go(door.dataset.ezGo);
      // a door that names a card inside the place (SPENDING LIMITS inside USAGE) lands with that card open, as the chat's own door does
      const rv = door.dataset.ezReveal;
      if (rv && typeof EasyPanel !== 'undefined' && EasyPanel.reveal) setTimeout(() => { try { EasyPanel.reveal(document.getElementById(rv)); } catch (_) { /* the place did not open */ } }, 0);
    }
  }
  if (typeof document !== 'undefined' && document.addEventListener) document.addEventListener('click', onClick);

  /* ================= FIELD MANUAL: the questions a beginner asks =================
     door kinds: go = a place id (places.js) · open = the manual's own door (comms, refit) · chapter = a full chapter ·
     platform = the connection guide's own start · replay = the quick tour. One door per answer, or none. */
  const MANUAL = [
    { id: 'start', icon: 'flag', name: 'START HERE', line: 'Your first job, in one minute', qa: [
      ['How do I get an agent to do something?', 'Type what you want in COMMS, the chat on the right, and press Enter. Say what to work from and what the finished result looks like.', { open: 'comms', label: 'GO TO COMMS' }],
      ['What should I ask for first?', 'Try: “Turn these notes into a checklist for tomorrow.” Paste your notes after it. Or start a ready-made job.', { go: 'recipes', label: 'OPEN TASK LIBRARY' }],
      ['How do I know what the agent is doing?', 'Watch COMMS. It shows the reply and every tool the agent uses. If it asks you something, answer there.', null],
      ['Can I see the quick tour again?', 'Yes. It takes a minute and you can leave it at any time.', { replay: true, label: 'REPLAY QUICK TOUR' }]
    ] },
    { id: 'ai', icon: 'coin', name: 'AI & MONEY', line: 'Connect an AI, cap what it spends', qa: [
      ['How do I connect an AI?', 'Open SYSTEM › SETTINGS › AI & MODELS and pick one way in: StarNet credits, a subscription you have, an API key, or your own models. One is enough.', { go: 'settings-ai', label: 'OPEN AI & MODELS' }],
      ['How do I stop spending?', 'Open SYSTEM › SETTINGS › USAGE, then SPENDING LIMITS, and set the most a job, an agent or a day may cost.', { go: 'settings-spending', label: 'OPEN SPENDING LIMITS', reveal: 'bg-perRun' }],
      ['How do I stop a job right now?', 'Press the stop control in COMMS. Stopping does not undo what the job already did.', { open: 'comms', label: 'GO TO COMMS' }],
      ['My agent does not answer.', 'Check the sign-in or key of your AI in AI & MODELS, then the agent’s model in COMMS. Read the error before you try again.', { go: 'settings-ai', label: 'OPEN AI & MODELS' }]
    ] },
    { id: 'crew', icon: 'person', name: 'YOUR CREW', line: 'Add agents and shape them', qa: [
      ['How do I add another agent?', 'Open CREW › RECRUIT and pick a class. It joins your station as its own agent, with its own memory.', { go: 'recruit', label: 'OPEN RECRUIT' }],
      ['How do I change what an agent is like?', 'Open CREW › AGENTS. Its dossier holds its name, instructions, model and access.', { open: 'agents', label: 'INSPECT CREW' }],
      ['Can I talk instead of type?', 'Yes. Use the microphone in COMMS. Voices are chosen in SYSTEM › SETTINGS › LOOK & SOUND.', { go: 'settings-look', label: 'OPEN LOOK & SOUND' }],
      ['How much can an agent do without asking me?', 'SYSTEM › SETTINGS › PERMISSIONS decides what runs without asking. FULL ACCESS covers the whole computer.', { go: 'settings-permissions', label: 'OPEN PERMISSIONS' }]
    ] },
    { id: 'work', icon: 'doc', name: 'YOUR WORK', line: 'Find results, repeat jobs and create apps', qa: [
      ['Where does finished work go?', 'Open WORK › RESULTS › FILES & REVIEWS to check finished work. Choose OPEN to see a file.', { go: 'deliverables', label: 'OPEN FILES & REVIEWS' }],
      ['An agent is waiting on me. Where?', 'Look under each agent in CREW for requests, live work and new replies. Choose ALL ROOMS for the whole crew. The top-right bell lists all requests.', { go: 'notifications', label: 'OPEN NOTIFICATIONS' }],
      ['How do I make a job repeat by itself?', 'Open a workflow in WORK. Choose REPEAT to set a schedule or give one agent a goal. Check or pause it in WORK › AUTOMATIONS.', { go: 'workflows', label: 'OPEN WORK' }],
      ['How do I make an app?', 'Open APPS and describe what you want. If you already have an app, choose + NEW APP first.', { go: 'apps', label: 'OPEN APPS' }],
      ['How do I connect my mail, calendar or chat apps?', 'Use CONNECT › ABILITIES › SERVICES for mail and calendars. Use CONNECT › CHANNELS to chat from another platform.', { chapter: 'CONNECT PLATFORMS', label: 'OPEN THE CONNECTION GUIDE' }]
    ] },
    { id: 'build', icon: 'cube', name: 'BUILD MODE', line: 'Rooms, equipment and conveyor lines', qa: [
      ['What is BUILD MODE for?', 'Choose BUILD to add rooms, place equipment and lay conveyor lines that pass work between agents.', { open: 'refit', label: 'ENTER BUILD MODE' }],
      ['What does equipment do?', 'A prop gives the station an ability: a dish searches the web, a cabinet reads and writes files, a workbench runs commands. Decoration grants nothing.', { chapter: 'GEAR', label: 'READ: GEAR' }],
      ['What is a conveyor line?', 'A repeatable job. Work arrives at an INBOX, an agent does one step at each WORKSTATION, and the result leaves at the OUTBOX.', { chapter: 'LINES', label: 'READ: LINES' }],
      ['Which keys does it use?', 'Every key is listed in one chapter, with the ones that work on any screen.', { chapter: 'CONTROLS', label: 'READ: CONTROLS' }]
    ] },
    { id: 'quests', icon: 'target', name: 'QUESTS & LEVELS', line: 'Goals, points and what they are for', qa: [
      ['What are quests for?', 'Small next steps toward a goal you set. Points come only from real progress on your goals.', { go: 'quests', label: 'OPEN QUEST LOG' }],
      ['Do levels unlock anything?', 'No. Tiers give titles and frames only. Every tool works from the first minute.', { chapter: 'PROGRESS', label: 'READ: PROGRESS' }]
    ] },
    { id: 'fix', icon: 'search', name: 'SOMETHING IS WRONG', line: 'Quick checks when the station stalls', qa: [
      ['An agent says a tool is missing.', 'Check the agent in CREW › AGENTS, then its abilities in CONNECT › ABILITIES.', { go: 'abilities', label: 'OPEN ABILITIES' }],
      ['My conveyor line does nothing.', 'In BUILD MODE check the INBOX source, the agent assigned to each step, each agent’s home desk and the belt connections.', { chapter: 'HELP', label: 'READ: HELP' }],
      ['I cannot find a result.', 'Find the chat under its agent in CREW, or use Search above the crew. Files are in WORK › RESULTS › FILES & REVIEWS. Open APPS for apps your crew built.', { go: 'deliverables', label: 'OPEN FILES & REVIEWS' }]
    ] }
  ];
  function doorHtml(d) {
    if (!d) return '';
    const label = esc(d.label) + ' ↗';
    if (d.go) return '<button type="button" class="fm-action" data-ez-go="' + esc(d.go) + '"' + (d.reveal ? ' data-ez-reveal="' + esc(d.reveal) + '"' : '') + '>' + label + '</button>';
    if (d.open) return '<button type="button" class="fm-action" data-fm-open="' + esc(d.open) + '">' + label + '</button>';
    if (d.chapter) return '<button type="button" class="fm-action" data-fm-chapter="' + esc(d.chapter) + '">' + esc(d.label) + ' →</button>';
    if (d.replay) return '<button type="button" class="fm-action fm-replay">' + esc(d.label) + '</button>';
    return '';
  }
  // the front page. `tabs` = the manual's own chapter names (tutorial.js FM_TABS): the same buttons, wired by the manual.
  function manualHome(tabs) {
    const open = lastOpen.get('manual');
    const cards = MANUAL.map(c => card(c.id, c.icon, c.name, c.line,
      c.qa.map(([q, a, d]) => '<div class="ezp-qa"><h3 class="ezp-q">' + esc(q) + '</h3><p class="ezp-a">' + esc(a) + '</p>' + doorHtml(d) + '</div>').join(''), c.id === open)).join('');
    return '<header class="fm-cover ezp-fm-cover"><h2>What do you want to do?</h2><p>Pick a topic. Every answer is short and opens the right place.</p></header>'
      + '<div class="ezp-cards" data-ezp-key="manual">' + cards + '</div>'
      + '<section class="ezp-book" aria-label="The full manual"><h3 class="ezp-book-h">THE FULL MANUAL</h3>'
      + '<nav class="fm-tabs" aria-label="Manual chapters">' + (tabs || []).map(t => '<button type="button" class="fm-tab" aria-pressed="false" data-t="' + esc(t) + '">' + esc(t) + '</button>').join('') + '</nav></section>';
  }
  // a READ: door turns to that chapter through the chapter's own button (the manual wired it)
  function wireManual(body) {
    if (!body || !body.querySelectorAll) return;
    body.querySelectorAll('[data-fm-chapter]').forEach(b => { b.onclick = () => {
      const tab = Array.from(body.querySelectorAll('.fm-tab[data-t]')).find(x => x.dataset.t === b.dataset.fmChapter);
      if (tab) tab.click();
    }; });
  }

  /* ================= NOTIFICATIONS ================= */
  // Prefix older entries with their local date. Keep the station's 12-hour clock.
  const shortDate = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' });
  function notifStamp(t, clock) {
    if (!t) return '';
    const date = new Date(t);
    if (!Number.isFinite(date.getTime())) return '';
    return (date.toDateString() === new Date().toDateString() ? '' : shortDate.format(date) + ' ') + clock(t);
  }
  // Old station saves include the entire ordered edit plan in each alert.
  // Only the glance line changes. The approval and its history keep every edit.
  function notifSummary(text) {
    const line = String(text || '').replace(/\s+/g, ' ').trim();
    const plan = /^(.{1,80}?) wants to build this on your station: BUILD MODE, (\d+) edits?, in order:/i.exec(line);
    if (line.length <= 140 && !plan) return line;
    // Keep the outcome and next action ahead of repeated explanations. A
    // successful early step must never stand in for a failed later one.
    const problem = /\b(?:fail(?:ed|ure|ures|ing)?|errors?|denied|blocked|refused|cancelled|canceled|stopped|interrupted|unavailable|unable|unsuccessful|missing|incomplete|timed out|could not|cannot|did not|not (?:saved|ready|completed)|(?:could|did|was|is|ca)n['’]t)\b/i;
    const action = /\b(?:approval|action required|needs? (?:your|attention)|please|must|requires?|confirm|retry|try again|sign in)\b|\?$/i;
    const outcome = /\b(?:resolved|succeeded|success(?:ful(?:ly)?)?|recovered|fixed|completed|finished|works now|saved|published|created|delivered|ready|done)\b/i;
    const neutral = 'See the full update for the outcome and next steps.';
    let firstProblem = '', lastProblem = '', next = '', result = '', start = 0;
    for (const end of line.matchAll(/[.!?](?=\s|$)|$/g)) {
      const sentence = line.slice(start, end.index + 1).trim();
      start = end.index + 1;
      const failed = problem.test(sentence);
      const needed = action.test(sentence);
      if (failed) {
        firstProblem ||= sentence;
        lastProblem = sentence;
      }
      if (needed) next = sentence;
      if (failed || needed) result = '';
      else if (outcome.test(sentence)) result ||= sentence;
    }
    if (plan && !firstProblem && !next) {
      return plan[1] + ' requested ' + plan[2] + ' station change' + (plan[2] === '1' ? '' : 's') + '.';
    }
    // Quote complete sentences. Don't repeat an error or hide the whole
    // outcome just because its explanation is longer than the preview.
    const chosen = [];
    for (const sentence of new Set([firstProblem, next, result || lastProblem])) {
      if (!sentence) continue;
      // A long list after a status heading can stay in the disclosure.
      const quote = sentence.length > 140 ? sentence.split(/:\s|\s[—–]\s/, 1)[0] + '…' : sentence;
      if ([...chosen, quote].join(' ').length > 140) continue;
      if (sentence.length > 140 && !(problem.test(quote) || action.test(quote) || outcome.test(quote))) continue;
      chosen.push(quote);
    }
    if (firstProblem && !chosen.some(s => problem.test(s))) return neutral;
    if (next && !firstProblem && !chosen.some(s => action.test(s))) return neutral;
    return chosen.join(' ') || neutral;
  }
  // Both sources use the same row. The live list decides where an item goes
  // and whether it can be dismissed. Only history carries an unread flag.
  function notifRow({ key, id, kind, tag, text, stamp, sev, cls, read, door, dismiss, action }, i) {
    const live = key != null;
    const mark = sev === 'gold' ? 'star' : sev === 'bad' ? 'bell' : ({ needs: 'shield', result: 'flag' }[kind] || 'bell');
    const target = live ? 'data-ny-key="' + esc(key) + '"' : 'data-nid="' + esc(id) + '"';
    const remove = live ? 'data-ny-dismiss="' + esc(key) + '"' : target;
    const tip = live ? 'Dismiss from Notifications and Needs You' : 'Dismiss notification';
    const summary = notifSummary(text);
    const detail = summary !== text
      ? '<details class="nf-full"><summary>View details</summary><div>' + esc(text) + '</div></details>' : '';
    return '<div class="nf ' + esc(cls) + ' sev-' + sev + ' nf-k-' + esc(kind) + (read ? ' read' : '') + (door ? ' nf-door' : '') +
      (live ? ' nf-live' : '') + '" style="--ci:' + i + '" ' + target + '>' +
      '<div class="nf-copy"><div class="nf-meta"><span class="nf-kind">' + esc(tag) + '</span>' +
      (!read && !live ? '<span class="nf-unread">New</span>' : '') + (stamp ? '<span class="nf-ts">' + stamp + '</span>' : '') +
      '</div>' + (door ? '<button type="button" class="nf-open" data-tip="Open where this happened">' : '') +
      '<span class="nf-txt">' + esc(summary) + '</span>' + (door ? '<span class="nf-go">OPEN ▸</span></button>' : '') + detail + '</div>' +
      '<span class="nf-sev" aria-hidden="true">' + icon(mark) + '</span>' +
      (action ? '<button type="button" class="bb sm nf-key" data-ny-press="' + esc(key) + '" aria-label="' + esc(action.label + ': ' + summary) + '"' + (action.off ? ' disabled' : '') + '>' + esc(action.label) + '</button>' : '') +
      (dismiss ? '<button type="button" class="nf-x" ' + remove + ' data-tip="' + tip + '" aria-label="Dismiss ' + esc(summary) + '">✕</button>' : '') + '</div>';
  }
  function notifEmpty(view) {
    const fresh = view === 'unread';
    return '<div class="nf-empty"><span class="nf-emblem" aria-hidden="true">' + icon('bell') + '</span>' +
      '<b>' + (fresh ? 'You’re all caught up' : 'No notifications yet') + '</b>' +
      '<span>' + (fresh ? 'Select All to see earlier notifications.' : 'Requests, finished work and alerts will appear here.') + '</span></div>';
  }
  function notifDoors() {
    return '<nav class="nf-actions" aria-label="Notification shortcuts">' +
      '<button type="button" class="bb sm" data-ez-go="settings-alerts">' + icon('gear') + 'Alert settings</button>' +
      '<button type="button" class="bb sm" data-ez-go="deliverables">' + icon('folder') + 'Finished work</button></nav>';
  }
  function notifInbox({ view, live, rest, unread, history }) {
    // Both views include pending requests, so New always matches the bell.
    const n = live.length, total = rest + n;
    const filters = '<div class="nf-toolbar"><div class="nf-filters" role="group" aria-label="Show notifications">' +
      '<button type="button" data-nf-view="all" aria-pressed="' + (view === 'all') + '">All · ' + total + '</button>' +
      '<button type="button" data-nf-view="unread" aria-pressed="' + (view === 'unread') + '">New · ' + (unread + n) + '</button></div>' +
      '<button type="button" class="bb sm" id="nf-clear"' + (!unread ? ' disabled' : '') + '>Mark all read</button></div>';
    const needs = n ? '<section class="nf-needs"><h4 class="ms-h">NEEDS YOU <span class="dim">— ' + n +
      ' waiting</span></h4><div class="nf-list nf-list-needs">' + live.join('') + '</div></section>' : '';
    const recent = history.length ? (n ? '<h4 class="ms-h">ACTIVITY</h4>' : '') + '<div class="nf-list">' + history.join('') + '</div>' : '';
    return '<div class="nf-inbox">' + (total ? filters : '') + '<div class="nf-feed" data-view="' + view + '">' +
      (needs || recent ? needs + recent : notifEmpty(total ? view : 'all')) + '</div>' + notifDoors() + '</div>';
  }

  // The notification tray owns rendering and keyboard focus. Actions that
  // touch saved state or other windows are supplied by the station.
  function wireNotifyPrefs(body, { onPreference, onTest, sfx, flashSaved }) {
    const bind = (id, key) => {
      body.querySelector(id).addEventListener('change', ev => {
        onPreference(key, ev.target.checked);
        sfx('click');
        flashSaved(body.querySelector('#notifs-msg'));
      });
    };
    bind('#ntp-runComplete', 'runComplete');
    bind('#ntp-needsApproval', 'needsApproval');
    bind('#ntp-cronDigest', 'cronDigest');
    bind('#ntp-sound', 'sound');
    body.querySelector('#ntp-test').addEventListener('click', onTest);
  }

  function mountAlertPrefs(body, actions) {
    const { prefs, canClear, back, ArmConfirm, sfx, notifsClear, flashSaved } = actions;
    const checked = key => prefs[key] !== false ? ' checked' : '';
    body.innerHTML = '<section class="nf-prefs">' +
      '<div class="nf-toolbar"><button type="button" class="bb sm" id="nf-back">‹ Inbox</button><h4 class="ms-h">ALERT SETTINGS</h4></div>' +
      '<label class="set-row nf-setting"><input type="checkbox" id="ntp-runComplete"' + checked('runComplete') + '><span>Work finished<small>An agent saved or made something</small></span></label>' +
      '<label class="set-row nf-setting"><input type="checkbox" id="ntp-needsApproval"' + checked('needsApproval') + '><span>Approval requests<small>An agent needs your decision</small></span></label>' +
      '<label class="set-row nf-setting"><input type="checkbox" id="ntp-cronDigest"' + checked('cronDigest') + '><span>Away report<small>What your agents did while you were away</small></span></label>' +
      '<label class="set-row nf-setting"><input type="checkbox" id="ntp-sound"' + checked('sound') + '><span>Chime<small>Requires terminal audio in Look & Sound</small></span></label>' +
      '<div class="nf-actions"><button type="button" class="bb sm" id="ntp-test">Test alert</button>' +
      '<button type="button" class="bb sm danger" id="nf-history"' + (canClear ? '' : ' disabled') + '>CLEAR HISTORY</button></div>' +
      '<small>Clearing history keeps pending requests.</small><span class="msg" id="notifs-msg" aria-live="polite"></span></section>';
    body.querySelector('#nf-back').addEventListener('click', () => {
      back();
      body.querySelector('[data-ez-go="settings-alerts"]')?.focus();
    });
    wireNotifyPrefs(body, actions);
    const clr = body.querySelector('#nf-history');
    if (canClear) ArmConfirm.wire(clr, {
      armedLabel: 'CONFIRM CLEAR', restLabel: 'CLEAR HISTORY', timeoutMs: 4000,
      onArm: () => sfx('bad'),
      onConfirm: () => {
        const result = notifsClear();
        flashSaved(body.querySelector('#notifs-msg'), 'Cleared ' + result.cleared + ' from history');
      }
    });
  }

  function mountNotifInbox(body, options) {
    const { view, NY, live, waiting, history, severityOf, stamp, sfx, notifsMarkRead,
      selectView, onConversation, onWindow, openSaved, dismissSaved, onDismiss } = options;
    // NEEDS YOU stays first until answered. Every entry with a destination is a door.
    const unread = history.filter(n => !n.read).length;
    const rows = history.slice().reverse().filter(n => view !== 'unread' || !n.read);
    const row = (n, i) => {
      const sev = severityOf(n.cls);
      const door = !!(n.go && (n.go.ws || n.go.term));
      /* a stored wait under the NEEDS YOU heading (no live list on this page) is tagged NEEDS YOU. In the history every wait
         is over: answered / its run ended (Handled), or a question you went and read without answering — its conversation
         opened, or dismissed with no conversation left — which says what it was: the agent asked you */
      const tag = n.kind === 'needs' ? (!n.done ? 'NEEDS YOU' : n.opened ? 'Asked you' : 'Handled') : (n.kind === 'result' ? 'Result' : 'Alert');
      return notifRow({ id: n.id, kind: n.kind, cls: n.cls || '', sev, tag, text: n.txt,
        stamp: stamp(n.t), read: n.read, door, dismiss: true }, i);
    };
    const LIVE_SEV = { stepin: 'gold', build: 'gold', attest: 'good', loop: 'good', failed: 'bad', routine: 'bad' };
    const liveRow = (it, i) => {
      // (a stored wait whose conversation is gone has no door: no OPEN, only its Dismiss)
      // (review 8.1: failed work and a routine row are ✗ for a FAILED end alone — one that asked or did not finish ⚠, a stop ▸)
      const endSev = (it.kind === 'failed' || it.kind === 'routine') && it.oc && it.oc !== 'failed' ? (it.oc === 'stopped' ? 'info' : 'warn') : '';
      const dis = NY.canDismiss(it), sev = endSev || LIVE_SEV[it.kind] || 'warn', door = !it.noDoor;
      const line = (it.who ? it.who + ' ' : '') + NY.lineOf(it);
      // Deny and Retry need nothing more to be read, so they stand on the row (its ✕ is the Dismiss of the others)
      const key = NY.keyFor?.(it), action = key && key.act !== 'dismiss' ? key : null;
      // a sentence that holds the title already is not headed by it again: the tag says what waits
      const cut = s => String(s || '').replace(/…$/, '').trim(), place = cut(it.where), title = cut((/"([^"]+)"/.exec(line) || [])[1]);
      const named = line.includes(place) || (title.length > 11 && place.startsWith(title));   // either one can be cut short
      return notifRow({ key: it.key, kind: 'needs', cls: sev, sev, tag: named ? NY.kindLabel(it) : 'in ' + it.where, text: line,
        stamp: it.since ? stamp(it.since) : '', door, dismiss: dis, action }, i);
    };
    // Keep your place during a live update. Switching filters starts at the top.
    const scroll = body.querySelector('.nf-feed[data-view="' + view + '"]')?.scrollTop || 0;
    const detailKey = el => {
      const row = el.closest('.nf');
      return row.dataset.nyKey ? 'live:' + row.dataset.nyKey : 'saved:' + row.dataset.nid;
    };
    const active = body.querySelector('.nf-full summary:focus')?.parentElement;
    const focused = active && detailKey(active);
    const expanded = new Map(Array.from(body.querySelectorAll('.nf-full[open]'), el => [detailKey(el), el.textContent]));
    const at = body.querySelector('.nf :is(.nf-key,.nf-open,.nf-x):focus'), atRow = at?.closest('.nf'), atKey = atRow && detailKey(at);
    const atPlace = atRow ? Array.from(body.querySelectorAll('.nf')).indexOf(atRow) : -1;
    body.innerHTML = notifInbox({ view, live: NY ? live.map(liveRow) : waiting.map(row),
      rest: history.length, unread, history: rows.map(row) });
    body.querySelectorAll('.nf-full').forEach(el => {
      if (expanded.get(detailKey(el)) === el.textContent) el.open = true;
      if (focused === detailKey(el) && active.textContent === el.textContent) el.querySelector('summary').focus({ preventScroll: true });
      // Reading a proposal must not follow its door or mark it read.
      el.addEventListener('click', ev => ev.stopPropagation());
    });
    // The key that was pressed is locked while its answer is on the way: the keyboard stays on its row, and on the next one when the row is done.
    if (atRow) {
      const rows = Array.from(body.querySelectorAll('.nf')), same = rows.find(el => detailKey(el) === atKey);
      const row = same || rows[Math.min(atPlace, rows.length - 1)], own = same && ['nf-key', 'nf-open', 'nf-x'].find(c => at.classList.contains(c));
      (row ? (own && row.querySelector('.' + own + ':not([disabled])')) || row.querySelector('.nf-open') || row.querySelector('.nf-x') : body.querySelector('[data-nf-view="' + view + '"]'))?.focus({ preventScroll: true });
    }
    if (scroll) body.querySelector('.nf-feed').scrollTop = scroll;
    body.querySelectorAll('[data-nf-view]').forEach(b => b.addEventListener('click', () => {
      const next = b.dataset.nfView;
      selectView(next);
      body.querySelector('[data-nf-view="' + next + '"]')?.focus();
    }));
    body.querySelector('#nf-clear')?.addEventListener('click', () => {
      notifsMarkRead(); sfx('click');
    });
    body.querySelectorAll('.nf.nf-live.nf-door').forEach(el => {
      // a session door (a conversation, or a build's own keep/discard session) steps NOTIFICATIONS aside with a way back (as a
      // stored entry's go.ws does); a window door (STEP-IN, EXTENSIONS, QUESTS, GOAL LOOPS, and DELIVERABLES for a build whose
      // session cannot be had) opens its window and closes the bell, which would lie over it (as go.term does)
      const go = () => {
        sfx('click');
        const opened = NY?.openKey(el.dataset.nyKey);
        if (opened?.conversation) onConversation(); else if (opened) onWindow?.();
      };
      el.addEventListener('click', go);
    });
    body.querySelectorAll('[data-ny-press]').forEach(b => b.addEventListener('click', ev => {
      ev.stopPropagation();
      const sent = NY?.press(b.dataset.nyPress);
      if (!sent) return;
      onDismiss();
      Promise.resolve(sent).then(() => onDismiss(true));
    }));
    body.querySelectorAll('[data-ny-dismiss]').forEach(b => b.addEventListener('click', ev => {
      ev.stopPropagation();
      if (NY?.dismissKey(b.dataset.nyDismiss)) onDismiss();
    }));
    body.querySelectorAll('.nf.nf-door:not(.nf-live)').forEach(el => {
      el.addEventListener('click', () => openSaved(el.dataset.nid));
    });
    body.querySelectorAll('.nf-x[data-nid]').forEach(b => b.addEventListener('click', ev => {
      ev.stopPropagation();
      dismissSaved(b.dataset.nid);
      onDismiss();
    }));
  }

  /* ================= QUESTS ================= */
  // every fold that sits inside another fold becomes a plain headed block: the same nodes (and their listeners), moved
  function flatten(root) {
    if (!root || !root.querySelectorAll) return 0;
    const inner = Array.from(root.querySelectorAll('details details'));
    inner.forEach(d => {
      const sum = d.querySelector(':scope > summary');
      const box = document.createElement('section');
      box.className = (d.className ? d.className + ' ' : '') + 'ezq-flat';
      Array.from(d.attributes).forEach(a => { if (a.name !== 'class' && a.name !== 'open') box.setAttribute(a.name, a.value); });
      const h = document.createElement('h4'); h.className = 'ezq-flat-h';
      if (sum) while (sum.firstChild) h.appendChild(sum.firstChild);
      box.appendChild(h);
      Array.from(d.childNodes).forEach(n => { if (n !== sum) box.appendChild(n); });
      d.replaceWith(box);
    });
    return inner.length;
  }
  /* THE CURRENT QUEST, in the log's header. ctx (from buildQuests): open = the open quests on screen, categories = the
     log's own three lists, selectView(id), repaint(). The bar is the active goal's own done / total (Goals.progress);
     a goal with no planned step has no bar, and no quest means the card says how to get one. */
  function quests(body, ctx) {
    if (!body || !body.querySelector) return;
    flatten(body);
    const header = body.querySelector('.q-journal-header');
    if (!header || header.querySelector('.ezq-hero')) return;
    const open = (ctx && Array.isArray(ctx.open)) ? ctx.open : [];
    const cats = (ctx && ctx.categories) || [];
    const quest = (cats[0] && open.find(cats[0][2])) || open[0] || null;
    const goal = (typeof GoalStore !== 'undefined' && GoalStore.activeGoal) ? GoalStore.activeGoal() : null;
    let pr = null;
    try { pr = goal && typeof Goals !== 'undefined' && Goals.progress ? Goals.progress(goal) : null; } catch (_) { pr = null; }
    const hasBar = !!(pr && pr.total > 0);
    const pct = hasBar ? Math.max(0, Math.min(100, Math.round(pr.done / pr.total * 100))) : 0;
    // a goal planned in steps IS the current quest: its next open step, under the goal's own done / total (the COMMS quest card reads the same)
    let step = null;
    try { step = hasBar && Goals.nextMilestone ? Goals.nextMilestone(goal) : null; } catch (_) { step = null; }
    const title = hasBar ? (step ? step.text : goal.text) : quest ? quest.title : goal ? goal.text : 'No quest yet';
    const up = s => { s = String(s || ''); return s.charAt(0).toUpperCase() + s.slice(1); };
    const line = hasBar ? (step ? 'Goal: ' + goal.text : 'Every planned step is done. Say how it turned out.') : quest ? up(quest.whyNow) : goal ? 'Plan it in steps and your first quest lands here.' : 'Set a goal and your first quest lands here.';
    const act = hasBar ? (step ? ['step', 'OPEN QUEST'] : ['plan', 'REVIEW MY OUTCOME']) : quest ? ['quest', 'OPEN QUEST'] : goal ? ['plan', 'PLAN IT IN STEPS'] : ['goal', 'SET A GOAL'];
    const hero = document.createElement('div');
    hero.className = 'ezq-hero';
    hero.innerHTML = '<span class="ezq-eyebrow">' + ((hasBar ? step : quest) ? 'CURRENT QUEST' : goal ? 'YOUR GOAL' : 'YOUR QUESTS') + '</span>'
      + '<h2 class="ezq-title">' + esc(title) + '</h2>'
      + (line ? '<p class="ezq-line">' + esc(line) + '</p>' : '')
      + (hasBar ? '<div class="ezq-bar" role="img" aria-label="Goal steps done: ' + pr.done + ' of ' + pr.total + '"><span class="ezq-bar-track"><i style="width:' + pct + '%"></i></span><span class="ezq-bar-n"><b>' + pr.done + '</b> / ' + pr.total + ' STEPS</span></div>' : '')
      + '<button type="button" class="bb sm ezq-go" data-ezq="' + act[0] + '">' + act[1] + ' ▸</button>';
    const old = header.firstElementChild;
    if (old) old.classList.add('ezq-old-title');   // the log's own title stays in the page for its outline, not drawn twice
    header.insertBefore(hero, header.firstChild);
    header.classList.add('ezq-header');
    hero.querySelector('.ezq-go').addEventListener('click', () => {
      if (act[0] === 'quest') {
        const cat = cats.find(c => c[2](quest));
        body.dataset.questView = 'available'; body.dataset.questCategory = cat ? cat[0] : ''; body.dataset.questSelected = quest.id;
        if (ctx.repaint) ctx.repaint();
        body.scrollTop = 0;
        return;
      }
      if (ctx.selectView) ctx.selectView(act[0] === 'step' ? 'available' : 'goals');
      body.scrollTop = 0;
      if (act[0] === 'goal') {
        const form = body.querySelector('.q-life-manage');
        if (form) { form.open = true; const f = form.querySelector('.q-new-goal'); if (f) f.focus(); }
      }
    });
  }

  return { manualHome, wireManual, mountAlertPrefs, mountNotifInbox, notifInbox, notifRow,
    notifStamp, notifSummary, quests, go, MANUAL, _flatten: flatten, _card: card };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = EasyPlay;
