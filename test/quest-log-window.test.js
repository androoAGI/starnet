/* node test/quest-log-window.test.js — the QUEST LOG window contract (2026-08-13).

   Locks the four repairs of the quest-log lane so they cannot silently regress:
     1. NO FLASHING — journeystore compares a serialized SIGNATURE, never object identity, against
        polled JSON (identity never holds for a fresh JSON.parse; that guard was the 4s repaint loop).
        And every quest store's background poke is a DATA poke (rerender('quests', false)) — a poll
        must never play the body crossfade over a panel the Commander is reading.
     2. REFRESH FOLLOWS ITS CYCLE — the store runs a BOUNDED settle-watch on real status; the panel
        carries no blind setTimeout guess, and the outcome reads in plain language.
     3. A QUEST STARTS IN ITS OWN SESSION — work/ledger GO routes to 'session' (never the TASK BOARD),
        idempotent by title, composer PREFILLED never sent, ledger quests bind their OWN agent.
     4. QUESTS LEAD THE PANEL — quests, then goal settings and bookkeeping; kind badges name the source;
        the window is a steady-height shell so a data poke cannot re-centre it mid-read.

   stationui.js is browser-flow — like outbox-window.test.js we lock its invariants by reading the
   shipped source. quests.js IS pure and node-loadable, so its contract is asserted by execution. */
'use strict';
const A = require('./_assert.js');
const { readAppCss } = require('./helpers/frontend-source.js');
const fs = require('fs');
const path = require('path');

const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const station = read('frontend/app/stationui.js');
const journey = read('frontend/app/journeystore.js');
const refresh = read('frontend/app/questrefreshstore.js');
const css = readAppCss();
const motion = read('frontend/css/motion.css');

// A successful save clears only its submitted fields, including when the store has already
// replaced the original DOM. Newer input during an async save must remain dirty and intact.
const draftVm = require('vm');
const draftRenders = [];
const draftContext = draftVm.createContext({ rerender: (key, swap) => draftRenders.push({key,swap}), notify: () => {} });
draftVm.runInContext(station.slice(station.indexOf('  function questJourneyFields('), station.indexOf('  function buildQuests(')), draftContext);
const submittedField = { id: 'saved', value: 'My reflection', dataset: { dirty: '1' } };
const savedSnapshot = draftContext.questJourneyFields([submittedField]);
const freshField = { ...submittedField, dataset: { dirty: '1' } };
const otherDraft = { id: 'other', value: 'Unfinished goal', dataset: { dirty: '1' } };
draftContext.questJourneySaved({ querySelectorAll: () => [freshField, otherDraft] }, savedSnapshot, true);
A.eq(freshField.value, '', 'save clears the replacement control by stable id');
A.eq(freshField.dataset.dirty, '0', 'saved input no longer triggers the unsaved-close guard');
A.eq(otherDraft.value, 'Unfinished goal', 'saving a reflection preserves another goal draft');
A.eq(otherDraft.dataset.dirty, '1', 'the unrelated draft remains dirty');
freshField.value = 'New writing while the request was pending'; freshField.dataset.dirty = '1';
draftContext.questJourneySaved({ querySelectorAll: () => [freshField, otherDraft] }, savedSnapshot, true);
A.eq(freshField.value, 'New writing while the request was pending', 'async completion does not erase newer writing in the same field');
A.eq(freshField.dataset.dirty, '1', 'newer writing remains unsaved');
A.ok(draftRenders.every(r => r.key === 'quests' && r.swap === false), 'successful journey saves use the form-preserving repaint');
const metricValue = { id: 'metric', value: '3', dataset: { dirty: '1' } };
const metricNote = { id: 'note', value: 'Three people replied', dataset: { dirty: '1' } };
draftContext.questJourneySaved({ querySelectorAll: () => [metricValue, metricNote] }, draftContext.questJourneyFields([metricValue, metricNote]), new Set(['note']));
A.eq(metricValue.value, '3', 'saving a metric retains its displayed value');
A.eq(metricValue.dataset.dirty, '0', 'saved metric value is no longer dirty');
A.eq(metricNote.value, '', 'saving a metric clears its submitted note');

// Exercise the actual return-card renderer against empty, completed, and active records.
const renderVm = require('vm');
let returnBrief = { goal: null, completedGoal: null };
const returnCtx = renderVm.createContext({ GoalStore: { briefing: () => returnBrief },
  esc: s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'), qrRel: () => 'recently' });
renderVm.runInContext(station.slice(station.indexOf('  function statedGoal()'), station.indexOf('  function questTrackHtml(')), returnCtx);
A.ok(returnCtx.questBriefingHtml().includes('EXPLORE WITH MY CREW'), 'an undefined ambition has a usable exploration entry');
returnBrief.completedGoal = { text: 'My finished project', outcomeEvidence: '<script>unsafe</script>' };
const chapter = returnCtx.questBriefingHtml();
A.ok(chapter.includes('My finished project') && chapter.includes('Revisit the result'), 'completed ambition retains a visible chapter');
A.ok(!chapter.includes('<script>') && chapter.includes('&lt;script&gt;'), 'saved evidence renders as text, never executable markup');
returnBrief = { goal: { id: 'g', text: 'My goal', successCondition: 'People use it' }, next: { id: 'm', text: 'Prepare feedback' }, progress: {done:0,total:2}, inFlight: true };
A.ok(!returnCtx.questBriefingHtml().includes('q-arc-accept'), 'accepted work offers no duplicate launch');
A.ok(returnCtx.questBriefingHtml().includes('WORK ACCEPTED'), 'accepted work does not pretend the backend is already running');
returnBrief.next = null; returnBrief.progress.done = 2;
A.ok(returnCtx.questBriefingHtml().includes('REVIEW MY OUTCOME'), 'finished plan leads to outcome review, never automatic success');

/* ---- 1. the flashing stays dead: signature guard + data pokes ---- */
A.ok(/function signatureOf/.test(journey) && /JSON\.stringify\(journey\)/.test(journey), 'journeystore compares a serialized signature (identity never holds for polled JSON — the 4s repaint bug)');
A.ok(/sig === lastSig/.test(journey), 'an unchanged journey (same signature, new object) repaints NOTHING');
A.eq((journey.match(/lastSig = null/g) || []).length >= 2, true, 'BOTH reset paths clear the signature (a re-init must not suppress the first repaint)');
A.ok(/function rerender\(key, swap\)/.test(station), 'StationUI.rerender accepts the data-poke form (swap=false → no body crossfade)');
// 2026-10-07 QUEST LOG lag: buildQuests resyncs every quest store, and a store poking rerender('quests') mid-build
// recursed through the synchronous rerender ~1,600 frames deep. A poke during a build is owed ONE follow-up paint.
{
  const rb = (station.match(/let building = false, owed = false;\s*w\._render = \(swap\) => \{[\s\S]*?\n    \};/) || [''])[0];
  A.ok(/if \(building\) \{ owed = true; return; \}/.test(rb), 'a rerender landing while the window is still building never re-enters the builder');
  A.ok(/paint\(swap\);\s*if \(owed\) \{ owed = false; paint\(false\); \}/.test(rb), 'a poke owed mid-build gets exactly one follow-up data paint');
  A.ok(/finally \{ building = false; owed = false; \}/.test(rb), 'a builder that throws can never wedge the window in "building"');
}
for (const f of ['goalstore', 'journeystore', 'maintqueststore', 'stationqueststore', 'workqueststore', 'queststatestore', 'questledgerstore', 'questrefreshstore']) {
  const src = read('frontend/app/' + f + '.js');
  A.ok(!/StationUI\.rerender\('quests'\)(?!, )/.test(src.replace(/StationUI\.rerender\('quests', false\)/g, '')), f + ': every background poke is a DATA poke (rerender(\'quests\', false)) — no crossfade blink from a poll');
}

/* ---- 2. refresh follows its cycle to the end, boundedly ---- */
A.ok(/SETTLE_MAX_MS/.test(refresh) && /SETTLE_POLL_MS/.test(refresh), 'the settle-watch is BOUNDED (poll cadence + hard ceiling — never an unbounded spinner)');
A.ok(/if \(out\.started\) watchSettle\(\)/.test(refresh), 'a started refresh is FOLLOWED (watchSettle), not guessed at');
A.ok(/finally \{ watching = false; poke\(\); \}/.test(refresh), 'the watch pokes on give-up too — the button always comes back');
const buildFn = station.slice(station.indexOf('function buildQuests'), station.indexOf('function journeyHtml'));
A.ok(!/setTimeout\([^)]*rerender\('quests'\)/.test(buildFn), 'the panel carries NO blind re-render timer (the stuck-REFRESHING… bug)');
A.ok(/the station had nothing it could honestly ground/.test(station), 'a rejected cycle reads in plain language (the engine wording rides the tooltip)');

/* ---- 3. a quest starts in its own session ---- */
const stationFns = station.slice(station.indexOf('function questGoDest'), station.indexOf('function buildQuests'));
A.ok(/return 'session'/.test(station) && !/GO ▸ task board/.test(station), 'work/ledger quests route to their OWN session — the TASK BOARD misroute is dead');
// release audit 2026-11-28: a title alone picked another agent's (or another quest's) session; executed in test/quest-handoff.test.js
A.ok(/function questOpenSession/.test(station) && /\.find\(s => s && !s\.archived && String\(s\.agentId \|\| 'agent'\) === boundAgent\s*\n\s*&& \(s\.questId \? s\.questId === qid : \(!handed && s\.title === title\)\)\)/.test(station),
  'START QUEST is idempotent (a second click returns to the same conversation): the session of THAT quest and THAT agent by its stored quest id; a title alone only for an ask that is prepared, never sent, and belongs to no other quest');
A.ok(/Chat\.prefill\(/.test(station.slice(station.indexOf('function questOpenSession'), station.indexOf('function questSessionTitle') + 4000)), 'a quest the Commander performs, a revisit, or a busy COMMS keeps the PREFILL path');
{ const qos = station.slice(station.indexOf('function questOpenSession'), station.indexOf('function questOpenSession') + 3000);
  A.ok(/const startsWork = \(!existing \|\| handed\) && q\.executionMode === 'agent' && Chat\.send && !\(Chat\.isBusy && Chat\.isBusy\(\)\)/.test(qos), 'START QUEST sends only for an AGENT quest, only into its brand-new session (or a ledger quest handed again), only when COMMS is free');
  // quest plan Phase 4: a handed ledger quest's run carries its id (the sidecar binds and settles it), and the HAND button
  // is disabled while the server says a run holds it — so a re-hand in the same session can never double-send
  A.ok(/Chat\.send\(ask, handed \? \{ questId: q\.id \} : undefined\)/.test(qos), 'a handed quest\'s run carries the quest id');
  A.ok(/HAND TO ' \+ questAgentName\(q\)/.test(station) && /const handBusy = handTo && \(q\.runId \|\| q\.attest\);/.test(station) && /\(handBusy \? ' disabled' : ''\)/.test(station),
    'the hand-off names the agent and is disabled while a run holds the quest OR its report waits for the Commander (found live 11-23)');
  A.ok(/q\.attest \? 'Your agent reported back: confirm it or say not yet'/.test(station) && !/it settles the quest when it ends/.test(station),
    'the HAND TO tip never says the run settles the quest: its report waits for the Commander'); }
A.ok(/q\.agentId && String\(q\.agentId\)/.test(station), 'a ledger quest binds its OWN agent; agent-less kinds fall to the hero');
A.ok(/q\.id === 'st:crew'/.test(stationFns) && /return 'recruit'/.test(stationFns), 'the recruit quest routes to Recruitment Bay, never Refit');
A.ok(/App\.openSummonBay/.test(station.slice(station.indexOf("body.querySelectorAll('.q-go')"), station.indexOf("body.querySelectorAll('.q-attest-yes')"))), 'the recruit destination opens the real Recruitment Bay surface');
A.ok(/case 'prop':[\s\S]{0,120}return 'refit'/.test(stationFns), 'a capability contract routes to the placement surface');
A.ok(/case 'fact':|case 'attest':/.test(stationFns), 'fact and attest ledger contracts have a real action destination');

/* ---- 4. quests lead the panel; the shell holds steady ---- */
const renderStart = station.indexOf("body.innerHTML = '<div class=\"gx gx-quests\">");
const render = station.slice(renderStart, station.indexOf("const journeyFail", renderStart));
const orderOk = render.indexOf('journalHtml') < render.indexOf('questRefreshHtml()') && render.indexOf('questRefreshHtml()') < render.indexOf('journeyHtml()');
A.ok(orderOk, 'panel order: quests → goal settings → bookkeeping (the briefing and action lead the window)');
A.ok(/QUEST_KIND_TAG/.test(station) && /FOR YOU/.test(station), 'cards carry a kind badge naming which real source minted them');
A.ok(/className: 'quests-win'/.test(station), 'the window declares the steady-height shell class');
A.ok(/\.term\.quests-win \{ --con-h:/.test(css), 'quests-win RESTATES --con-h (declared only on .term.console — an undefined var would silently fall back to content-fit)');
A.ok(/\.gx-quests \.q-grid \{ grid-template-columns: repeat\(auto-fill/.test(motion), 'the quest grid follows the window width at its CANONICAL rule in motion.css (app.css copies are silent no-ops)');
A.ok(/align-items: stretch/.test(motion), 'cards in a row share a height — one action baseline per row');

/* ---- 5. THE GOAL TRACK — the active goal drawn as a path, before refresh controls ---- */
A.ok(/function questTrackHtml/.test(station), 'the goal track has its own renderer');
const trackFn = station.slice(station.indexOf('function questTrackHtml'), station.indexOf('function QSS_CELEBRATING'));
A.ok(render.indexOf('questTrackHtml(arcs)') >= 0 && render.indexOf('questTrackHtml(arcs)') < render.indexOf('questRefreshHtml()'),
  'the track leads goal settings, before the refresh controls');
A.ok(/const isArc = q =>/.test(station) && /const rest = qs\.filter\(q => !isArc\(q\)\)/.test(station),
  'arc quests are MOVED out of the card grid — the path is never printed twice');
/* the ordering bug this test exists for: Quests.build() returns open.concat(done), so a COMPLETED
   milestone jumps to the end of the array. A path rendered in that order shows step 1 after step 4. */
A.ok(/GoalStore\.activeGoal/.test(trackFn) && /\.sort\(\(a, b\) => at\(a\.milestoneId\) - at\(b\.milestoneId\)\)/.test(trackFn),
  'track nodes are re-sorted into the goal tree’s own milestone order (build() returns open-then-done)');
A.ok(/isDone \? 'done' : \(s\.isNext \? 'now' : 'ahead'\)/.test(trackFn), 'three honest node states: behind you (done), the one you are on (now), ahead');
A.ok(/YOU ARE HERE/.test(trackFn) && /RUNNING/.test(trackFn), 'the live front is named in words; a bound build in flight says RUNNING');
A.ok(/next && !next\.inFlight/.test(trackFn), 'ACCEPT is withheld while the step’s bound build is running (a second accept would double-mint it)');
A.ok(/goal\.pct/.test(trackFn) && /goal\.done/.test(trackFn) && /goal\.total/.test(trackFn), 'the meter reads the engine’s real done/total/pct — never an invented number');
/* Check the EMITTED markup, not the prose around it: the comments legitimately discuss the no-unlock rule,
   and grepping them made the guard fire on its own rationale. Strip comments, then assert on what ships. */
const trackEmitted = trackFn.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
A.ok(!/locked|unlock|LOCKED|TIER \d/i.test(trackEmitted), 'NOTHING the track RENDERS claims to be locked — the log reveals order, it never gates (standing law)');
A.ok(/q-track-empty/.test(trackFn) && /SET A GOAL/.test(trackFn), 'with no goal the track teaches what it is and offers the real door, never an empty frame');
A.ok(/GoalStore\.unplannedGoal/.test(trackFn) && /GOAL SAVED/.test(trackFn), 'a saved dossier goal appears in YOUR GOAL even before a milestone path exists');
A.ok(/PLAN THIS GOAL/.test(trackFn), 'an unplanned saved goal offers the explicit path-planning action');
const savedGoalRule = css.match(/\.q-track-saved \.q-track-goal\s*\{([^}]*)\}/);
A.ok(savedGoalRule && /color:\s*var\(--gold\)/.test(savedGoalRule[1]) && !/var\(--ink\)/.test(savedGoalRule[1]),
  'the saved goal title uses a visible track foreground, never the near-black inverted-text token');
/* A FINISHED path is not an empty one. Goals.project surfaces nothing for a completed goal, so without
   this the band snapped back to "no goal path yet" the instant the last milestone landed — telling a
   Commander who had just finished a goal that they never had one. */
A.ok(/evo\.goalsReached/.test(trackFn) && /' reached<\/b>'/.test(trackFn),
  'a completed path is ACKNOWLEDGED with the engine’s real goals-reached count, never reset to "no goal yet"');
A.ok(/SET THE NEXT GOAL/.test(trackFn), 'after a goal is reached the door invites the NEXT one');
A.ok(/q-track-reached-band/.test(trackFn) && /\.q-track-reached-band/.test(css), 'the finished band keeps the gold rail it earned');
A.ok(/\.q-track \{/.test(css) && /\.q-node-now \.q-node-dot/.test(css), 'the track ships its CSS layer');
A.ok(/const milestones = rest\.filter/.test(station) && /<details class="q-milestones\b[^"]*"><summary>/.test(station), 'lifetime milestones live in a collapsed shelf instead of inflating the current OPEN list');
/* the payoff: what the path cashes out in. The stage NAME must come from the engine, never a copy of the
   ladder in the frontend — and it must not read as an unlock, because evolution grants nothing. */
A.ok(/evo\.next/.test(trackFn) && !/DRIFT|VECTOR|ORBIT|CONSTELLATION|DEEP FIELD/.test(trackFn),
  'the payoff names the SIDECAR’s next stage (evolution.next) and never hardcodes the ladder in the UI');
A.ok(/never your tools/.test(trackEmitted), 'the payoff states the expressive-only boundary in the same breath');
const jstore = read('sidecar/journey-store.js');
A.ok(/function evolutionName/.test(jstore) && /next: evolutionName\(n \+ 1\)/.test(jstore),
  'evolutionFor exposes `next` from ONE naming formula (name and next cannot drift apart)');

/* ---- the pure engine: per-dimension WHY (executed, not grepped) ---- */
const Quests = require('../frontend/app/quests.js');
const dims = [
  { key: 'stack', label: 'Stack & tools', known: false },
  { key: 'pain', label: 'Pain points', known: false },
  { key: 'schedule', label: 'Schedule & cadence', known: false },
  { key: 'brand_new_dim', label: 'Brand new', known: false }
];
const built = Quests.build({ dossierDims: dims });
const descs = built.filter(q => q.kind === 'dossier').map(q => q.desc);
A.eq(descs.length, 4, 'one quest per dossier dimension');
A.eq(new Set(descs.slice(0, 3)).size, 3, 'known dimensions carry DISTINCT explanations (nine identical sentences read as one wall)');
A.ok(/every agent on the station will know this about you/.test(descs[3]), 'an unknown dimension keeps the honest generic line rather than an invented claim');

/* Execute the production journal renderer and its actual selection callbacks. The shell only models
   the two button collections; business state still comes through the real renderer's QuestStore seam. */
const vm = require('node:vm');
let questRows = [
  { id: 'st:crew', kind: 'station', title: 'Recruit a specialist', desc: 'Bring another mind aboard.', reward: 'A larger crew', status: 'open' },
  { id: 'ds:stack', kind: 'dossier', title: 'Your <tools>', desc: 'Share your tools.', reward: 'Better context', status: 'open' }
];
let rendered = '', buttons = {}, focused = '', detailNodes = [];
const resultDisclosure = () => ({ className: 'q-return-proof', open: true, closest: () => null,
  querySelector: () => ({ textContent: 'Last recorded result' }) });
const list = { scrollTop: 0 };
const viewDescription = { textContent: '' };
const body = {
  dataset: {}, classList: { add() {} },
  querySelector: s => s === '.q-mission-list' ? list : s === '.q-view-description' ? viewDescription
    : s.startsWith('#q-view-') ? buttons['.q-view-panel'].find(p => '#' + p.id === s) || null
    : s.startsWith('#q-tab-') ? buttons['[data-quest-view]'].find(b => '#q-tab-' + b.dataset.questView === s) || null : null,
  querySelectorAll: s => s === 'details' ? detailNodes : buttons[s] || [],
  get innerHTML() { return rendered; },
  set innerHTML(html) {
    rendered = html; buttons = { '.q-filter': [], '.q-mission': [], '[data-quest-view]': [], '.q-view-panel': [] };
    detailNodes = [resultDisclosure()];
    for (const id of ['pass', 'available', 'goals', 'progress', 'completed']) {
      // the render contract's lazy panes: a view not built yet renders as an empty panel marked data-lazy
      buttons['.q-view-panel'].push({ id: 'q-view-' + id, hidden: false, dataset: new RegExp('id="q-view-' + id + '"[^>]*data-lazy="1"').test(html) ? { lazy: '1' } : {} });
      buttons['[data-quest-view]'].push({ dataset: { questView: id }, attributes: {},
        setAttribute(k, v) { this.attributes[k] = v; },
        addEventListener(event, fn) { this[event === 'click' ? 'click' : 'keydown'] = fn; },
        focus() { focused = id; }
      });
    }
    for (const m of html.matchAll(/<button class="(q-filter|q-mission(?: selected)?)" ([^>]+)>/g)) {
      const data = /data-(category|quest-select)="([^"]*)"/.exec(m[2]);
      if (!data) continue;
      const key = data[1] === 'category' ? 'category' : 'questSelect';
      buttons[m[1] === 'q-filter' ? '.q-filter' : '.q-mission'].push({
        dataset: { [key]: data[2] },
        addEventListener(_event, handler) { this.click = handler; },
        focus() { focused = data[2]; }
      });
    }
  }
};
const ctx = vm.createContext({ body, QuestStore: { view: () => ({ quests: questRows }) },
  esc: s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'),
  QUEST_KIND_TAG: { station: 'STATION', dossier: 'ABOUT YOU' }, GO_LABEL: {},
  questGoDest: () => null, questCompletesWhen: () => 'the recorded condition is met', workshopGrantOn: () => false,
  passHtml: () => '<section class="bp"></section>', bpClaimed: () => 0, bpSetClaimed: () => {}, questBriefingHtml: () => '', questTrackHtml: () => '', lifeGoalsHtml: () => '', journeyChaptersHtml: () => '', questRefreshHtml: () => '', journeyHtml: () => '',
  systemsHtml: () => '', wireSystems: () => {}, stationPrestigeHtml: () => '', consoleSection: {},   // STATION SYSTEMS + prestige blocks + deep-link view (front doors)
  rerender: () => ctx.buildQuests(body)
});
const journalSource = station.slice(station.indexOf('  function buildQuests(body)'), station.indexOf('    // COMMANDER JOURNEY writes')) + '\n}';
vm.runInContext(journalSource, ctx);
ctx.buildQuests(body);
A.eq(body.dataset.questView, 'pass', 'the battle pass leads on first open (Andrew 2026-10-19)');
A.ok(rendered.includes('id="q-view-pass"') && rendered.includes('class="bp"'), 'the PASS view renders the pass');
buttons['[data-quest-view]'][1].click();
A.eq(body.dataset.questView, 'available', 'NEXT STEPS is one tab over');
A.ok(/data-quest-view="available"[^>]*>NEXT STEPS</.test(rendered) && /data-quest-view="completed"[^>]*>TROPHIES</.test(rendered), 'Phase 6: the log reads NEXT STEPS and TROPHIES');
A.ok(!/data-category="all"/.test(rendered), 'Phase 6: no mixed "All quests" list: the goal path is never buried under setup');
detailNodes[0].open = false;
ctx.buildQuests(body);
A.eq(detailNodes[0].open, false, 'a result the user collapsed stays closed after a data repaint');
detailNodes[0].open = true;
ctx.buildQuests(body);
A.eq(detailNodes[0].open, true, 'a result the user expanded stays open after a data repaint');
A.ok(/id="q-view-goals"[^>]*data-lazy="1"/.test(rendered) && /id="q-view-progress"[^>]*data-lazy="1"/.test(rendered), 'lazy panes: views never shown are not built');
buttons['[data-quest-view]'][2].click();
A.eq(body.dataset.questView, 'goals', 'Goals tab selects its own view');
A.ok(!/id="q-view-goals"[^>]*data-lazy/.test(rendered), 'the first visit builds the GOALS view');
const beforeTab = rendered;
buttons['[data-quest-view]'][1].click();
buttons['[data-quest-view]'][2].click();
A.eq(body.dataset.questView, 'goals', 'back on GOALS');
A.eq(rendered, beforeTab, 'moving between views already built rebuilds nothing, so no entered value is discarded');
A.eq(buttons['.q-view-panel'].filter(p => !p.hidden).map(p => p.id).join(','), 'q-view-goals', 'only the selected panel is exposed');
ctx.buildQuests(body);
A.eq(body.dataset.questView, 'goals', 'background refresh preserves the selected tab');
buttons['[data-quest-view]'][2].keydown({ key: 'ArrowRight', preventDefault() {} });
A.eq(body.dataset.questView, 'progress', 'arrow keys move to the next tab');
A.eq(focused, 'progress', 'keyboard selection moves focus with the tab');
buttons['[data-quest-view]'][1].click();
A.eq(body.dataset.questSelected, 'st:crew', 'with no goal steps open, the journal opens on the first list that has something (station setup)');
A.eq((rendered.match(/class="gx-tro q-card /g) || []).length, 1, 'journal renders exactly one open briefing, not nine competing cards');
A.eq(buttons['.q-mission'].length, 1, 'Phase 6: setup and about-you quests are separate lists, never mixed');
buttons['.q-filter'].find(b => b.dataset.category === 'commander').click();
buttons['.q-mission'][0].click();
A.eq(body.dataset.questSelected, 'ds:stack', 'selecting a mission replaces the briefing');
A.eq(focused, 'ds:stack', 'keyboard focus returns to the selected mission');
A.ok(rendered.includes('Your &lt;tools&gt;') && !rendered.includes('Your <tools>'), 'quest titles stay escaped in the list and briefing');
list.scrollTop = 120;
ctx.buildQuests(body);
A.eq(body.dataset.questSelected, 'ds:stack', 'background data pokes retain the selected quest');
A.eq(list.scrollTop, 120, 'background data pokes retain the mission-list scroll');
buttons['.q-filter'].find(b => b.dataset.category === 'station').click();
A.eq(body.dataset.questSelected, 'st:crew', 'category changes choose a quest in that category');
A.eq(buttons['.q-mission'].length, 1, 'category filters exclude unrelated quests');
buttons['.q-filter'].find(b => b.dataset.category === 'missions').click();
A.ok(rendered.includes('No goal steps open') && rendered.includes('GOALS'), 'an empty goal path says where its steps come from');
buttons['.q-filter'].find(b => b.dataset.category === 'station').click();
questRows[0].status = 'done';
ctx.buildQuests(body);
A.ok(rendered.includes('Nothing open in this list'), 'a finished list says so instead of jumping elsewhere under the user');
A.ok(rendered.includes('id="q-view-completed"'), 'completed quests remain accessible in TROPHIES');
buttons['[data-quest-view]'][4].click();
A.ok(/q-setup-done[^]*Station setup done \(1\)[^]*Recruit a specialist/.test(rendered), 'Phase 6: finished setup keeps its own TROPHIES fold, moved not dropped');
A.ok(rendered.includes('No finished goal steps yet') && !/No trophies yet/.test(rendered) && /q-journal-empty[^]*?data-open-trophies/.test(rendered), 'no goal step done yet reads honestly: of goal steps, beside the door to the medals already earned');
// release audit 2026-11-28: a finished ABOUT YOU quest is not station setup. It was filed under "Station setup done";
// it keeps its own fold, named as the open list names it.
questRows[1].status = 'done';
ctx.buildQuests(body);
{ const fold = label => { const at = rendered.indexOf('<summary>' + label); return at < 0 ? '' : rendered.slice(at, rendered.indexOf('</details>', at)); };
  A.ok(/^<summary>Station setup done \(1\)<\/summary>/.test(fold('Station setup done')) && fold('Station setup done').includes('Recruit a specialist') && !fold('Station setup done').includes('Your &lt;tools&gt;'),
    'the setup fold holds finished station setup only, and counts only that');
  A.ok(/^<summary>About you done \(1\)<\/summary>/.test(fold('About you done')) && fold('About you done').includes('Your &lt;tools&gt;') && !fold('About you done').includes('Recruit a specialist'),
    'a finished About you quest sits in its own fold, moved not dropped'); }
// 12-25: the page promises that a finished goal step lands here. One recorded with I DID THIS STEP never did: it was only on the GOALS track.
questRows.push({ id: 'arc:g', kind: 'arc-goal', title: 'Run a 10 km race', status: 'open', pct: 50 }, { id: 'arc:g:1', kind: 'arc-step', title: 'done — Run 3 km', desc: 'ran it on Monday', status: 'done' },
  { id: 'arc:g:2', kind: 'arc-step', title: 'Run 5 km', desc: 'next', status: 'open' });
ctx.buildQuests(body);
{ const page = rendered.slice(rendered.indexOf('id="q-view-completed"'));
  A.ok(!page.includes('No finished goal steps yet') && page.includes('Run 3 km') && page.includes('ran it on Monday') && !page.includes('Run 5 km') && !page.includes('Run a 10 km race'), 'a finished step of one’s own goal stands in TROPHIES with its proof, an open one does not'); }
buttons['[data-quest-view]'][1].click();
delete body.dataset.questCategory;
questRows = [];
ctx.buildQuests(body);
A.ok(rendered.includes('All caught up'), 'zero open quests has an honest empty state');
questRows = [
  { id: 'q:first', kind: 'ledger', title: 'First', status: 'open', executionMode: 'commander', contract: { type: 'attest' } },
  { id: 'q:second', kind: 'ledger', title: 'Second', status: 'open', executionMode: 'commander', contract: { type: 'attest' } }
];
body._questDrafts = new Map([['q:first', { evidence: 'First quest evidence', reason: 'First reason' }]]);
ctx.buildQuests(body);
A.ok(rendered.includes('id="q-evidence-q:first"') && rendered.includes('First quest evidence'), 'evidence drafts use stable quest-specific field IDs');
buttons['.q-mission'][1].click();
A.ok(rendered.includes('id="q-evidence-q:second"') && !rendered.includes('First quest evidence'), 'switching quests never puts the first quest evidence into the second');
buttons['.q-mission'][0].click();
A.ok(rendered.includes('First quest evidence'), 'returning to a quest restores its own evidence draft');
ctx.JourneyStore = { status: () => ({ progression: { level: 7 } }) };
ctx.buildQuests(body);
A.ok(rendered.includes('<strong>7</strong><span>Commander'), 'journal level reads Commander progression, not crew XP or a fabricated score');
vm.runInContext(station.slice(station.indexOf('  function windowDirty(w)'), station.indexOf('  function requestCloseTerm')), ctx);
const draftWindow = { querySelector: selector => selector === '.term-body' ? body : null };
body._questDrafts.set('q:first', { evidence: 'Unsaved result', dirty: true });
A.eq(ctx.windowDirty(draftWindow), true, 'a draft in another mission still triggers the existing unsaved-close guard');
body._questDrafts.set('q:first', { evidence: '', dirty: false });
A.eq(ctx.windowDirty(draftWindow), false, 'recorded or clean cached fields do not block closing');
A.eq(ctx.windowDirty({ querySelector: s => s === '.quests-content input[data-dirty="1"]' ? {} : null }), true, 'an unfinished journey input also protects the window from closing');
// Mixed-goal snapshots must not present every metric as belonging to the current focus.
vm.runInContext(station.slice(station.indexOf('  function journeyHtml()'), station.indexOf('  function lifeGoalsHtml()')), ctx);
let journeySnapshot = {
  activeGoal: { id: 'g1', text: 'Learn <piano>', done: 1, total: 3, next: 'Practice' },
  goals: [{ id: 'g2', text: 'Change careers' }],
  metrics: [
    { id: 'm1', label: 'Practice', goalId: 'g1', current: 1, target: 10 },
    { id: 'm2', label: 'Applications', goalId: 'g2', current: 2, target: 20 },
    { id: 'm3', label: 'Hours', current: 3, target: 30 },
    { id: 'm4', label: 'Legacy', goalId: 'missing', current: 0, target: 1 }
  ]
};
ctx.JourneyStore = { status: () => journeySnapshot };
const progressMarkup = ctx.journeyHtml();
A.ok(progressMarkup.includes('Goal: Learn &lt;piano&gt;'), 'focused metric uses the actual goal and escapes its title');
A.ok(progressMarkup.includes('Goal: Change careers'), 'another goal metric keeps its own goal label');
A.ok(progressMarkup.includes('General metric · no linked goal'), 'unlinked metrics never imply a focused goal association');
A.ok(progressMarkup.includes('Linked to another goal'), 'missing goal records do not invent a goal title');
A.ok(progressMarkup.includes('Linked to your current focus: Learn &lt;piano&gt;'), 'metric editor explains the same focus used by metric creation');
journeySnapshot = { metrics: [] };
A.ok(ctx.journeyHtml().includes('No focused goal. This metric will be tracked independently'), 'no-focus editor explains that the new metric will be independent');
// ONE GOAL on the screen (quest plan Phase 2/6, found live): a STATED goal leads NEXT STEPS even before it has a step
// plan, says honestly that only a planned goal moves the Commander level, prefills the plan form, and stays editable.
{
  const briefSrc = station.slice(station.indexOf('  function statedGoal()'), station.indexOf('    const latest = brief.latest'));
  const sctx = vm.createContext({ esc: s => String(s).replace(/</g, '&lt;'),
    QuestRefreshStore: { status: () => ({ northStar: { text: 'Grow the <channel>', source: 'goal', status: 'adopted' } }) },
    GoalStore: { briefing: () => ({ goal: null, completedGoal: null }) } });
  vm.runInContext(briefSrc + '\n}', sctx);
  const card = sctx.questBriefingHtml();
  A.ok(/YOUR GOAL/.test(card) && card.includes('Grow the &lt;channel') && !/Start with something that matters/.test(card), 'a stated goal leads NEXT STEPS instead of "start with something that matters"');
  A.ok(/count toward your Commander level/.test(card) && /PLAN IT IN STEPS/.test(card), 'the card says only a planned goal moves the level, and offers the plan');
  sctx.QuestRefreshStore = { status: () => ({ northStar: { text: 'a guess', source: 'model', status: 'proposed' } }) };
  A.ok(/Start with something that matters/.test(sctx.questBriefingHtml()), 'a GUESSED star is never presented as the Commander goal');
  A.ok(/!goals\.length && statedGoal\(\) \? ' value="' \+ esc\(statedGoal\(\)\.text\)/.test(station), 'the Start a goal form is prefilled with the stated goal');
  A.ok(/q-ns-change">CHANGE MY GOAL<\/button><\/div>' \+ goalBoxHtml\(ns\.text, false, true\)/.test(station), 'an adopted north star stays editable: CHANGE MY GOAL opens the own-words box');
}

// A BOX THE COMMANDER OPENED SURVIVES A BACKGROUND REPAINT (integration audit 11-24). The own-words goal box and a quest's
// "why not?" strip are emitted hidden and opened by a click; the quest stores poke the log whenever a refresh settles or
// a handed run reports, and that repaint folded the box shut under the Commander's typing (reproduced live: the box hidden
// again, focus gone). The window's own carry-over now re-opens a box the builder names (data-reveal) and a click opened
// (data-reveal-open). A box the builder itself drew open carries nothing. The two functions are run on a stand-in body.
{
  const at = station.indexOf('const captureForms = () => {'), end = station.indexOf('/* REENTRANCY:', at);
  A.ok(at > 0 && end > at, 'fixture: the window\'s carry-over functions are found');
  const mk = (key, hidden, opened) => ({ hidden, attrs: Object.assign({ 'data-reveal': key }, opened ? { 'data-reveal-open': '1' } : {}),
    getAttribute(n) { return n in this.attrs ? this.attrs[n] : null; }, setAttribute(n, v) { this.attrs[n] = String(v); } });
  const run = new Function('body', 'document', 'ctrlPath', 'ctrlFind', station.slice(at, end) + '\nreturn { captureForms, restoreForms };');
  // the goal box was opened by a click; q1's strip is closed; q2's was opened by a click; the "first goal" box is open because it was BUILT open
  let els = [mk('quest-goal', false, true), mk('quest-why:q1', true, false), mk('quest-why:q2', false, true), mk('first-goal', false, false)];
  const pick = sel => sel === '[data-reveal][data-reveal-open]' ? els.filter(e => 'data-reveal-open' in e.attrs) : sel === '[data-reveal]' ? els : [];
  const body = { querySelectorAll: pick };
  const fns = run(body, { activeElement: null }, () => [], () => null);
  const keep = fns.captureForms();
  A.eq(keep.reveal, ['quest-goal', 'quest-why:q2'], 'only the boxes a click opened are remembered, never one the builder drew open');
  A.eq(keep.length, 0, 'fixture: no form field is in play, so only the open boxes carry this repaint');
  els = [mk('quest-goal', true, false), mk('quest-why:q1', true, false), mk('quest-why:q3', true, false), mk('first-goal', true, false)];   // the rebuilt body: all hidden, q2 gone
  fns.restoreForms(keep);
  A.eq(els.map(e => e.hidden), [false, true, true, true], 'the rebuilt goal box is open again; a closed box, a box whose quest is gone, and a box the new build folded stay as built');
  A.eq(els[0].attrs['data-reveal-open'], '1', 'and it is still marked as opened, so the next repaint carries it too');
  A.ok(/if \(keep && \(keep\.length \|\| keep\.reveal\.length\)\) restoreForms\(keep\);/.test(station), 'a repaint with an open box but no field still restores it');
  A.ok(/'<div class="q-ns-own" data-reveal="quest-goal"'/.test(station), 'the own-words goal box is named');
  A.ok(/class="q-why-not" data-qid="' \+ esc\(q\.id\) \+ '" data-reveal="quest-why:' \+ esc\(q\.id\) \+ '" hidden>/.test(station), 'each quest\'s why-not strip is named by its quest');
  A.ok(/if \(ownBox\.hidden\) ownBox\.removeAttribute\('data-reveal-open'\); else ownBox\.setAttribute\('data-reveal-open', '1'\);/.test(station), 'CHANGE MY GOAL marks the box it opens and unmarks the one it closes');
  A.ok(/ownBox\.hidden = false; ownBox\.setAttribute\('data-reveal-open', '1'\);/.test(station), '"Not quite" marks the box it opens');
  A.ok(/if \(whyStrip\.hidden\) whyStrip\.removeAttribute\('data-reveal-open'\); else whyStrip\.setAttribute\('data-reveal-open', '1'\);/.test(station), 'a quest\'s ✕ marks the strip it opens');
  // what closes a box on purpose must not be undone by the repaint that follows it
  A.ok(/savedBox\.removeAttribute\('data-reveal-open'\);[\s\S]{0,160}await QuestRefreshStore\.setGoal\(text\)/.test(station), 'a saved goal folds its box before the save\'s own repaint');
  A.ok(/openBox\.removeAttribute\('data-reveal-open'\);[\s\S]{0,160}await QuestRefreshStore\.verdict\(decision\)/.test(station), 'a verdict on the guess folds the box with it');
  A.ok(/whyStrip\.removeAttribute\('data-reveal-open'\);   \/\/ answered/.test(station), 'an answered why-not strip folds');
}
A.report('quest-log-window.test');
