/* node test/authority-census.test.js — the surface x origin x role x tool authority matrix, ONE projection, and declared
   impact (authority-census lane, TIER 1: zero authority change; 2026-10-30. Re-captured on the v0.14.2 merge-back,
   2026-11-01, for one recorded move: Andrew kept 0.14.2's stricter readers, A5-Q2/Q3).

   THE CHAIN (each link pinned by hash, each move an exact list with an empty diff):
     history  authority-matrix.748b0462595.json  (run-wire's final tip, before the census moved anything)
       + THE RECORDED MOVE (0.14.2's four readers)                     = prior
     prior    authority-matrix.9d5481215d8.json  (the v0.14.2 merge-back)
       + RECORDED MOVE 2 (work.decide, GitHub #197)                    = prior2
     prior2   authority-matrix.0b455c058.json    (the #197 tip; trunk's snapshot until the GH #204 merge, kept unchanged)
       + RECORDED MOVE 3 (the routine station reader, GH #204)        = snapshot
     snapshot authority-matrix.json              (captured on the merge of the 0.15.5 intake candidate with trunk)
   Where the text below says "the snapshot" about moves 1 and 2, it means the capture that move produced.

   WHAT IS LOCKED
   1. SNAPSHOT. test/fixtures/authority-matrix.json is the matrix captured on the 0.15.5 intake merge (RECORDED MOVE 3,
      below); the one it replaced, captured on 0b455c0585f06f0b4326bd258ef27c1183e14f78 (RECORDED MOVE 2), is kept as PRIOR2,
      and the one before that, captured on 9d5481215d84c29da105ed7216964d216bb13ecd (the v0.14.2
      release merged back into trunk d0e579a61), is kept as the PRIOR capture, each unchanged and pinned by hash: 71 scenarios — every origin that starts a run (the call
      site each copies is named in test/helpers/authority-census.js ORIGINS) x ASK / FULL POWER, plus host-fact variants —
      and for each one the ordered grant, the ordered advertised and deferred wire lists, which withheld tools carry an
      explanation, which are certainly unavailable, and one row per tool the room offered: state (advertised / deferred /
      granted / withheld), impact class, consent class, grant source and limiting reason. Nothing was transcribed by hand:
      it is cellsFromRunOnce(runOnceMatrix) of every scenario through encodeMatrix, as JSON.stringify(x, null, 1).
      HISTORY. test/fixtures/authority-matrix.748b0462595.json is the capture it replaced, unchanged and pinned by hash: the
      same matrix on 748b0462595530c190acda10b703243d413939b4 (run-wire's final tip, before this lane moved anything). The
      snapshot cuts a runOnceCore that already asks projectTools, so alone it could not show the move was faithful. The
      history still does: THE RECORDED MOVE below requires history + the list = snapshot, with an empty diff.
      WHAT WAS EXECUTED ON THE BASE, AND WHAT WAS NOT. In the history, the ordered lists, the room and the step that put
      each object in it come from EXECUTING the base runOnceCore tool assembly: cut out of that tree's sidecar/index.js
      between fixed anchors and run in a vm with each scenario's host facts over the base's own tool factories
      (runOnceMatrix). The per-tool ROWS do not: 748b0462595 has no row classifier, so each row's state, consent class,
      limiting reason, why and grant source is this lane's rowsOf (capability/project-tools.js: consentClassOf, limitOf)
      applied to those base-executed outputs (cellsFromRunOnce). The row half of the empty diff below therefore compares the
      lane's classifier with itself, and cannot catch a defect that was already in rowsOf when the history was captured.
      What holds the rows to policy independently of rowsOf: (a) ROWS AGREE WITH THE LISTS, in every scenario of both
      captures (a row's state is the list it sits in, a `why` is exactly a withheld explanation, an unavailable reason is
      exactly an unavailable tool); (b) named rows pinned to literal values hand-checked against the declarations
      (tools/builtin shell.js, terminal.js, web.js, comms.js, fs.js: 748b0's, and 0.14.2's for the four readers), the broker
      key (permissions.js dangerKey, unchanged since 748b0 but for its export) and the run authority (inputpolicy.js
      makeRunAuthority, unchanged since 748b0, asked directly below, not through limitOf).
   2. ONE PURE PROJECTION. sidecar/capability/project-tools.js projectTools(agent, origin, role, facts) is that assembly,
      moved; runOnceCore, GET /api/toolsets (its `run` preview) and a channel's /tools now ask it. This test recomputes the
      whole matrix twice — through projectTools directly, and through THIS tree's runOnceCore cut (which now calls it) —
      and requires both to equal the snapshot cell for cell. An empty diff is the whole claim: any non-empty cell is a bug,
      or a policy change nobody recorded; one needs Andrew's ruling and a re-capture that records its list, as below.
      Three mutations prove the instruments bite (a declaration, a runOnce source edit and a wrong move list).
   3. THE DECLARED CATALOGUE. sidecar/tools/catalog.js — the host tools a readout projects over — is locked to the
      factories runOnceCore actually calls. (Declared impact and register()'s refusal: test/register-impact.test.js.)

   PRESERVED (A5 preserve list): FULL POWER host-wide semantics and origin withholding (channel.guest / facts.bypass.guest
   keep the unattended floor); delegated ASK worker shell policy (worker@ask: no shell.exec, and since the recorded move no
   terminal reads either); per-routine and per-key grants (routine.schedule.granted); owner direct orchestration; run-wire's
   manual-routine identity (routine.manual: routine.notepad is a routine run); group/widget scope; connector provenance
   (mcp__/plugin__ tools keep external-unknown, fail closed). The one thing that moved on purpose is below.

   ---- MERGED WITH agent/release-0142: THE RECORDED MOVE (re-captured 2026-11-01, Andrew's A5-Q2/Q3 ruling) ----
   0.14.2 declares terminal.read, terminal.status, shell.bg.read and channel.targets external-unknown (2aff904d5, the lane
   they fell into in 0.14.1). The history has them impact none, which is looser and never shipped. Andrew ruled that trunk
   keeps the release's class, so the snapshot takes it: a watched run asks an exact per-call confirmation, an unattended ASK
   run is not offered them (a routine granted the terminal included), and an owner DM or Full Access keeps them.
   From the history to the snapshot, 281 cells moved in 69 scenarios, all on those four tools: 247 rows and 34 lists.
   desktop.bare@ask and widget.update@ask did not move: their rooms offer none of the four.
   - CLASS ONLY, still offered in the same state, in 50 scenarios each (200 rows): impact none -> external-unknown, consent
     none -> exact:workbench:read (the three workbench readers) / exact:comms:read (channel.targets).
   - WITHHELD, the same class move and advertised -> withheld, reason authority:external-unknown (43 rows): terminal.read,
     terminal.status and shell.bg.read in facts.profile.trusted@ask, line.hop.guest@ask / @full, routine.bay@ask,
     routine.line.hop@ask, routine.manual@ask, routine.schedule.granted@ask, worker@ask and worker.builder@ask (9 each);
     channel.targets in the same ones except routine.line.hop@ask (no dish there), plus api.v1@ask, channel.guest@ask
     / @full, facts.bypass.guest@ask, loop@ask, routine.schedule@ask, routine.widget@ask and trigger.entry@ask (16).
   - ALREADY WITHHELD, in routine.schedule.toolsets@ask (all four, 4 rows): the same class move, reason routine-toolsets ->
     authority:external-unknown, because the run authority now removes them first.
   - LISTS: granted and advertised in each of the 17 scenarios above that lost a reader (34 lists), which only lose it.
   Nothing else moved, and the check named THE RECORDED MOVE below applies exactly this list to the history and requires an
   empty diff with the PRIOR capture (the snapshot of that day, kept as test/fixtures/authority-matrix.9d5481215d8.json,
   pinned by hash): another move is a finding for Andrew, never a reason to capture again.

   ---- RECORDED MOVE 2 (re-captured 2026-11-30 on 0b455c058, Andrew's go: GitHub #197) ----
   One new lead tool, work.decide (tools/builtin/work-decide.js): the WORKFLOWS window's decision keys on a HELD Work job,
   reachable by the lead, so the owner's DM answer decides the SAME job, once. Declared capability orchestrator, scope
   write, impact none, no consent prompt, deferred (capability/registry.js) — the same orchestrator grant as the lead's
   other held-work control station.test_line. Who may decide is enforced in the tool itself, not by the projection: only a
   run the owner started with their own words (TrustedLearning's "who gave this directive"), taint-locked.
   From the prior capture to the snapshot, 112 cells moved in 38 scenarios, all on that one tool, and NOTHING else:
   - ROWS (38): a work.decide row in exactly the 38 scenarios that hold a station.test_line row, in the same state, source
     and limiting reason as that row there, impact none, consent none (35 deferred: catalog-deferred; desktop.chat@ask /
     @full granted; facts.deferral-off@ask advertised).
   - LISTS (74): its name, right after station.start_line, in each of those scenarios' granted (38), deferred (35) and
     advertised (1) lists that hold station.start_line.
   THE RECORDED MOVE 2 check below applies exactly this to the prior capture and requires an empty diff with PRIOR2 (the
   snapshot of that day, kept as test/fixtures/authority-matrix.0b455c058.json, pinned by hash);
   MUTATION 4 (a list that forgets line.hop@ask) must be a non-empty diff.

   ---- RECORDED MOVE 3: THE ROUTINE STATION READER (re-captured 2026-12-01, GH #204, Andrew's ruling) ----
   A scheduled watch could not read the task board, the station status, the routines, the sessions or the loops: those tools
   sat only on the orchestrator object, which a routine run (never a lead) is never handed, so no configuration could work.
   Andrew ruled FULL POWER = FULL ACCESS (a Full Access agent's own job is never refused or silently dropped) and that
   reliability never comes from restricting agents: build it. capability/registry.js gains a 'stationreader' object (the
   orchestrator capId, so the TASK DELEGATION switch turns it off) with exactly five reads — routine.list, session.list,
   station.status (deferred, as the lead's), task.list, loop.list — conferred by capability/project-tools.js projectStation
   (sidecar/station-reader.js readerConferred) on a run that is autonomous, routine-triggered (schedule or Run Now) and
   carries its own cronJobId; never a lead, worker or owner DM; never swept in by FULL POWER; and NOT on Full Access either
   while TASK DELEGATION is off. session.peek and station.settings stay out (peek + web_fetch is an exfiltration path).
   From PRIOR2 to the snapshot, 109 cells moved in 14 scenarios, all of them the five reads, nothing removed and nothing else:
   - ADDED, granted from the routine reader (source stationreader/routine-reader, impact none, consent none) in 13
     scenarios: routine.schedule, routine.schedule.granted, routine.manual, routine.bay, routine.widget @ask and @full,
     routine.schedule.toolsets@full, facts.profile.trusted@ask and facts.bypass@ask — routine.list, session.list, task.list
     and loop.list advertised, station.status deferred (catalog-deferred): 5 rows + the granted, advertised and deferred
     lists each = 104 cells. In every one the five sit together in the granted list in registry order, and PRIOR2's lists
     are exactly what is left when they are taken out.
   - WITHHELD in routine.schedule.toolsets@ask (5 rows): its routine's own toolset list ([web]) narrows them away, reason
     routine-toolsets, exactly as it narrows the rest of the orchestrator family.
   - UNMOVED: every other scenario — no watched run, lead, worker, owner DM, channel, loop beat, /v1 or line hop (a scheduled
     hop has no routine of its own: routine.line.hop) gains anything. THE RECORDED MOVE 3 check below takes the five back
     out of exactly these scenarios and requires an empty diff with PRIOR2; MUTATION 5 (a list that forgets
     routine.manual@ask) must be a non-empty diff. The TASK DELEGATION switch (off -> none of the five, ASK and Full
     Access) is held by test/station-reader.test.js. What pins the class:
   the worker@ask and desktop.floor@ask terminal.read named cells, the reader pins in (b), check (c) and MUTATION 1, which
   declares terminal.read none again and must put back the history's row. test/register-impact.test.js holds every
   declaration to the snapshot's class, and to the history's for every tool but these four.

   ---- TIER-2 PROPOSAL FOR ANDREW (NOT CODE: no cell below is changed by this lane) ----
   Computed by projecting the same 71 scenarios with each rule applied to a scratch copy of the projection, diffed against
   the history, before the recorded move.

   A. Spec step 6 — derive orchestrator authority from the run's ROLE (owner-DM direct keeps it; line stages and hops drop
      it; narrowing only). Exactly four cells move; nothing is gained anywhere:
        line.entry.owner@ask, line.entry.owner@full, line.hop@ask, line.hop@full each LOSE the 33 orchestrator tools —
        team.dispatch / spawn / summon / subagents / steer / interrupt / resume, routine.list / create / manage,
        session.list / create / peek / focus, task.list / create / manage, team.config / configure, station.status /
        layout / map / plan / build / make_prop / test_line / start_line / settings / control / power, loop.list /
        create / manage.
      Unchanged: channel.owner* and channel.bay (owner DM direct), remote.phone* , desktop / editor / group leads, every
      worker (already lead-less), every routine. Under FULL POWER the same 33 drop for a line role (the sweep's
      `role.lead || ownerTrusted` clause would read the role, not the ingress). Today a line stage reached through an owner
      DM can re-delegate and reconfigure the station because hub.js carries ownerTrusted into it (a5 R4).
   B. Spec step 4 — an origin table on the SAVED floor instead of the hard-coded offices (A5-Q4). Today every headless
      origin (channel.*, line.*, routine.*, loop, api.v1, trigger.entry, worker*) is handed office/composeOffice's full
      default office — computer, dish, cabinet, notebook, studio, jukebox — whatever the agent's saved floor holds: 76 tools
      in ASK (75 since the recorded move, which withholds channel.targets there), 86 when the jukebox clears (owner DM,
      FULL POWER). The editor / CLI copy a coding office (acp/serve.js, bin/lib/cli-core.js: computer, cabinet, workbench,
      dish, notebook) and a worker its WORKER_KIT. A saved-floor-only table would replace each with the agent's saved
      placement, so for an agent with an empty saved floor a scheduled routine would lose web (dish: 42 tools incl.
      web_request and the browser), files (cabinet: 7), memory (notebook: 10), studio (6) and jukebox (8); the editor would
      lose its terminal unless a workbench is placed. Which origins keep which exception (CLI/editor, headless, worker,
      owner DM, group) is Andrew's call; the per-agent diff is the matrix this test prints with the rule applied.
   C. Not proposed here (OUT OF SCOPE until Andrew answers): A5-Q1 AUTO terminology, Q6 exact-call Always / session / Full
      choices. Q2/Q3, the four readers' class, is answered: the recorded move above. */
'use strict';
const A = require('./_assert.js');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const C = require('./helpers/authority-census.js');
const { sidecarTopLevelFunction, readSidecarIndex } = require('./helpers/source');
const { IMPACTS } = require('../sidecar/inputpolicy.js');
const Catalog = require('../sidecar/tools/catalog.js');

const ROOT = path.resolve(__dirname, '..');

// the four readers of THE RECORDED MOVE (see the header), and the exact confirmation each one asks a watched run for
const READER_CONSENT = { 'terminal.read': 'exact:workbench:read', 'terminal.status': 'exact:workbench:read', 'shell.bg.read': 'exact:workbench:read', 'channel.targets': 'exact:comms:read' };
const READERS = Object.keys(READER_CONSENT);

(async () => {
  const fixture = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'authority-matrix.json'), 'utf8'));
  A.eq(fixture.capturedOn, '38621ba0d77f13e27e6b0269108b6a897ec00204', 'the snapshot was captured on the 0.15.5 intake merge (the routine station reader, RECORDED MOVE 3)');
  const snapshot = C.decodeMatrix(fixture);
  A.eq(fixture.prior2, 'authority-matrix.0b455c058.json', 'the snapshot names the capture it replaced');
  const prior2Fixture = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', fixture.prior2), 'utf8'));
  A.eq(prior2Fixture.capturedOn, '0b455c0585f06f0b4326bd258ef27c1183e14f78', 'PRIOR2 was captured on the #197 tip (work.decide, RECORDED MOVE 2)');
  A.eq(crypto.createHash('sha256').update(JSON.stringify(prior2Fixture)).digest('hex'), '6a8f0a6c63ae23d654e5654bd4209d31f74fb03499bb913de58f15a5066cee8b', '...and is kept unchanged');
  const prior2 = C.decodeMatrix(prior2Fixture);
  A.eq(prior2Fixture.prior, fixture.prior, '...and names the same prior capture');
  A.eq(fixture.prior, 'authority-matrix.9d5481215d8.json', 'the snapshot names the capture it replaced');
  const priorFixture = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', fixture.prior), 'utf8'));
  A.eq(priorFixture.capturedOn, '9d5481215d84c29da105ed7216964d216bb13ecd', 'the prior capture was taken on the v0.14.2 merge-back (the release merged into trunk d0e579a61)');
  A.eq(crypto.createHash('sha256').update(JSON.stringify(priorFixture)).digest('hex'), '96ab056dbdd336e970187d91bf14079074fb0bcd483aae4a7eff725d152707fe', '...and is kept unchanged');
  const prior = C.decodeMatrix(priorFixture);
  A.eq(fixture.history, 'authority-matrix.748b0462595.json', 'the snapshot names the capture it replaced');
  const historyFixture = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', fixture.history), 'utf8'));
  A.eq(historyFixture.capturedOn, '748b0462595530c190acda10b703243d413939b4', 'the history was captured on run-wire\'s final tip, before this lane moved anything');
  A.eq(crypto.createHash('sha256').update(JSON.stringify(historyFixture)).digest('hex'), '5f421654398905b414ff78681b8732ea19e727126ade768d4c506fa129387481', '...and is kept unchanged');
  const history = C.decodeMatrix(historyFixture);
  const ids = C.scenarios().map(s => s.id);
  A.eq(Object.keys(snapshot).sort(), ids.slice().sort(), 'the snapshot holds every scenario the census defines (' + ids.length + ')');
  A.ok(ids.length >= 70, 'the matrix covers every origin x posture plus the host-fact variants');
  A.eq(C.diffMatrix(snapshot, C.decodeMatrix(C.encodeMatrix(snapshot, {}))), [], 'the fixture packing round-trips');

  // ---- 2. the move: the projection and this tree's runOnce both reproduce every cell ----
  const viaProjection = {}, viaRunOnce = {};
  for (const s of C.scenarios()) {
    viaProjection[s.id] = await C.projectMatrix(ROOT, s);
    const cap = await C.runOnceMatrix(ROOT, s);
    A.eq(cap.failNotes, [], s.id + ': the runOnce assembly ran without a fail-open note');
    A.ok(cap.out.projection && cap.out.projection.rows, s.id + ': this tree\'s runOnceCore decides its tools through ProjectTools.projectTools');
    viaRunOnce[s.id] = C.cellsFromRunOnce(cap, ROOT);
  }
  const d1 = C.diffMatrix(snapshot, viaProjection);
  A.eq(d1.length, 0, 'projectTools reproduces the captured matrix: an EMPTY diff (' + d1.slice(0, 6).join(' | ') + ')');
  const d2 = C.diffMatrix(snapshot, viaRunOnce);
  A.eq(d2.length, 0, 'runOnceCore (which now calls projectTools) reproduces it too: an EMPTY diff (' + d2.slice(0, 6).join(' | ') + ')');
  // Only a real line run confers the workflow browser. A generic scheduled
  // agent with a line hint keeps exactly the original capability matrix.
  {
    const base=C.scenarios().find(s=>s.id==='routine.line.hop@ask');
    for(const [patch,web] of [[{lineJobId:'job1'},true],[{trigger:'event',taskSource:'sample'},true],
      [{trigger:'event',stepTest:true},true],[{trigger:'event',taskSource:'trigger',lineJobId:'job1'},false],
      [{trigger:'schedule',cronJobId:'terminal',lineJobId:'job1'},false],
      [{trigger:'event',taskSource:'sample',delegatedBy:'agent'},false]]){
      const scenario={...base,origin:{...base.origin,o:{...base.origin.o,...patch}}};
      const cap=await C.runOnceMatrix(ROOT,scenario);
      A.eq(cap.out.projection.resolved.tools.includes('browser.navigate'),web,'real workflow projection for '+JSON.stringify(patch));
      A.eq(cap.browserProfile === null,web,'new workflow research uses a temporary signed-out browser');
      if (web) {
        const normal = await C.runOnceMatrix(ROOT,base);
        const added = cap.out.projection.resolved.tools.filter(t => !normal.out.projection.resolved.tools.includes(t));
        A.ok(added.includes('browser.get_text') && added.every(t => /^(?:web_search|web_fetch|browser\.(?:navigate|snapshot|get_text|wait|find|scroll|back|forward))$/.test(t)),
          'only research can be new on a real workflow: '+added);
        const off = await C.runOnceMatrix(ROOT,{...scenario,facts:{...scenario.facts,disabledCaps:{web:true}}});
        A.ok(added.every(t => !off.out.projection.resolved.tools.includes(t)), 'disabled web cannot add any research tools');
      }
    }
  }

  // ---- THE RECORDED MOVE: the history plus the header's list IS the snapshot, so nothing else can ride a re-capture ----
  {
    const WORKBENCH_WITHHELD = ['facts.profile.trusted@ask', 'line.hop.guest@ask', 'line.hop.guest@full', 'routine.bay@ask', 'routine.line.hop@ask', 'routine.manual@ask', 'routine.schedule.granted@ask', 'worker@ask', 'worker.builder@ask'];
    const DISH_WITHHELD = WORKBENCH_WITHHELD.filter(id => id !== 'routine.line.hop@ask').concat(['api.v1@ask', 'channel.guest@ask', 'channel.guest@full', 'facts.bypass.guest@ask', 'loop@ask', 'routine.schedule@ask', 'routine.widget@ask', 'trigger.entry@ask']);
    A.eq([WORKBENCH_WITHHELD.length, DISH_WITHHELD.length], [9, 16], 'the list withholds the workbench readers in 9 scenarios and channel.targets in 16');
    const authorityReason = 'authority:' + IMPACTS.EXTERNAL_UNKNOWN;
    const applyMove = (matrix, forgotten) => {
      const out = JSON.parse(JSON.stringify(matrix));
      for (const id of Object.keys(out)) for (const name of READERS) {
        const row = out[id].rows[name];
        if (!row) continue;
        row.impact = IMPACTS.EXTERNAL_UNKNOWN;
        row.consent = READER_CONSENT[name];
        if (id !== forgotten && (name === 'channel.targets' ? DISH_WITHHELD : WORKBENCH_WITHHELD).indexOf(id) >= 0) {
          row.state = 'withheld';
          row.reason = authorityReason;
          out[id].granted = out[id].granted.filter(n => n !== name);
          out[id].advertised = out[id].advertised.filter(n => n !== name);
        } else if (row.reason === 'routine-toolsets') {
          row.reason = authorityReason;
        }
      }
      return out;
    };
    const d = C.diffMatrix(applyMove(history), prior);
    A.eq(d.length, 0, 'the history plus the recorded move is the prior capture: an EMPTY diff (' + d.slice(0, 6).join(' | ') + ')');
    const moved = C.diffMatrix(history, prior);
    A.eq(moved.length, 281, 'history -> prior moved 281 cells');
    A.eq(new Set(moved.map(l => l.split(' ')[0])).size, 69, '...in 69 scenarios');
    A.eq(moved.filter(l => !/^\S+ (?:granted|advertised|terminal\.read|terminal\.status|shell\.bg\.read|channel\.targets):/.test(l)), [], '...each a row of the four readers, or a grant or advertised list that lost one');
    const wrongList = C.diffMatrix(applyMove(history, 'worker@ask'), prior);
    A.ok(wrongList.some(l => /^worker@ask /.test(l)), 'MUTATION 3 (a move list that forgets worker@ask) is a non-empty diff: ' + wrongList.slice(0, 2).join(' | '));
  }

  // ---- THE RECORDED MOVE 2 (#197): the prior capture plus work.decide IS the snapshot ----
  {
    const applyMove2 = (matrix, forgotten) => {
      const out = JSON.parse(JSON.stringify(matrix));
      for (const id of Object.keys(out)) {
        const tl = out[id].rows['station.test_line'];
        if (!tl || id === forgotten) continue;
        const row = { state: tl.state, impact: IMPACTS.NONE, consent: 'none', source: tl.source };
        if (tl.reason) row.reason = tl.reason;
        out[id].rows['work.decide'] = row;
        for (const k of ['granted', 'advertised', 'deferred']) {
          const i = out[id][k].indexOf('station.start_line');
          if (i >= 0) out[id][k].splice(i + 1, 0, 'work.decide');
        }
      }
      return out;
    };
    const d = C.diffMatrix(applyMove2(prior), prior2);
    A.eq(d.length, 0, 'the prior capture plus RECORDED MOVE 2 is PRIOR2: an EMPTY diff (' + d.slice(0, 6).join(' | ') + ')');
    const moved = C.diffMatrix(prior, prior2);
    A.eq([moved.length, new Set(moved.map(l => l.split(' ')[0])).size], [112, 38], 'prior -> prior2 moved 112 cells in 38 scenarios');
    A.eq(moved.filter(l => !/^\S+ (?:granted|advertised|deferred|work\.decide):/.test(l)), [], '...each the work.decide row or a list that gained it');
    const wrongList = C.diffMatrix(applyMove2(prior, 'line.hop@ask'), prior2);
    A.ok(wrongList.some(l => /^line\.hop@ask /.test(l)), 'MUTATION 4 (a move list that forgets line.hop@ask) is a non-empty diff: ' + wrongList.slice(0, 2).join(' | '));
  }

  // ---- THE RECORDED MOVE 3 (GH #204): PRIOR2 plus the routine station reader IS the snapshot ----
  {
    const READS = ['routine.list', 'session.list', 'station.status', 'task.list', 'loop.list'];
    const ADVERTISED = ['routine.list', 'session.list', 'task.list', 'loop.list'];
    const GRANTED = ['routine.schedule@ask', 'routine.schedule@full', 'routine.schedule.granted@ask', 'routine.schedule.granted@full',
      'routine.manual@ask', 'routine.manual@full', 'routine.bay@ask', 'routine.bay@full', 'routine.widget@ask', 'routine.widget@full',
      'routine.schedule.toolsets@full', 'facts.profile.trusted@ask', 'facts.bypass@ask'];
    const NARROWED = ['routine.schedule.toolsets@ask'];
    A.eq([GRANTED.length, NARROWED.length], [13, 1], 'the list grants the reader in 13 scenarios and narrows it away in 1');
    const reader = { state: null, impact: IMPACTS.NONE, consent: 'none', source: 'stationreader/routine-reader' };
    const off = [];
    for (const id of GRANTED) {
      const m = snapshot[id];
      for (const n of READS) {
        const want = Object.assign({}, reader, { state: n === 'station.status' ? 'deferred' : 'advertised' }, n === 'station.status' ? { reason: 'catalog-deferred' } : {});
        if (JSON.stringify(m.rows[n]) !== JSON.stringify(want)) off.push(id + ' ' + n + ': ' + JSON.stringify(m.rows[n]));
      }
      const at = m.granted.indexOf(READS[0]);
      if (at < 0 || JSON.stringify(m.granted.slice(at, at + READS.length)) !== JSON.stringify(READS)) off.push(id + ': the five are not together in registry order in the grant');
      if (ADVERTISED.some(n => m.advertised.indexOf(n) < 0) || m.deferred.indexOf('station.status') < 0) off.push(id + ': not on the wire as listed');
    }
    for (const id of NARROWED) for (const n of READS) {
      const want = Object.assign({}, reader, { state: 'withheld', reason: 'routine-toolsets' });
      if (JSON.stringify(snapshot[id].rows[n]) !== JSON.stringify(want)) off.push(id + ' ' + n + ': ' + JSON.stringify(snapshot[id].rows[n]));
    }
    A.eq(off, [], 'every reader cell is the listed one: granted by the routine reader, consent-free, station.status deferred; narrowed away by a [web] routine');
    // take the five back out of exactly the listed scenarios: what is left must be PRIOR2, cell for cell
    const strip = (matrix, forgotten) => {
      const out = JSON.parse(JSON.stringify(matrix));
      for (const id of GRANTED.concat(NARROWED)) {
        if (id === forgotten) continue;
        for (const n of READS) delete out[id].rows[n];
        for (const k of ['granted', 'advertised', 'deferred']) out[id][k] = out[id][k].filter(n => READS.indexOf(n) < 0);
      }
      return out;
    };
    const d = C.diffMatrix(strip(snapshot), prior2);
    A.eq(d.length, 0, 'the snapshot without the routine reader is PRIOR2: an EMPTY diff (' + d.slice(0, 6).join(' | ') + ')');
    const moved = C.diffMatrix(prior2, snapshot);
    A.eq([moved.length, new Set(moved.map(l => l.split(' ')[0])).size], [109, 14], 'prior2 -> snapshot moved 109 cells in 14 scenarios');
    A.eq(moved.filter(l => !/^\S+ (?:granted|advertised|deferred|routine\.list|session\.list|station\.status|task\.list|loop\.list):/.test(l)), [], '...each a row of the five reads, or a list that gained them');
    const wrong = C.diffMatrix(strip(snapshot, 'routine.manual@ask'), prior2);
    A.ok(wrong.some(l => /^routine\.manual@ask /.test(l)), 'MUTATION 5 (a move list that forgets routine.manual@ask) is a non-empty diff: ' + wrong.slice(0, 2).join(' | '));
  }

  // the cells that carry the preserved policy, named so a reader sees what the empty diff protects
  const cell = (id, name) => snapshot[id].rows[name] || { state: 'absent' };
  A.eq(cell('worker@ask', 'shell.exec').state, 'withheld', 'delegated ASK worker: no shell, WORKBENCH or not');
  A.eq(cell('worker@ask', 'shell.exec').reason, 'authority:workspace-process', '...withheld by the run authority, and explained');
  A.ok(/delegated by leadagent/.test(cell('worker@ask', 'shell.exec').why || ''), '...with the delegated-command-gap remedy (issue #77)');
  A.eq(cell('worker@ask', 'terminal.read').state, 'withheld', 'delegated ASK worker: no terminal readers either (0.14.2\'s class, Andrew\'s A5-Q2/Q3 ruling)');
  A.eq(cell('worker@ask', 'terminal.read').reason, 'authority:external-unknown', '...withheld by the run authority as an unknown external effect');
  A.eq(cell('routine.schedule.granted@ask', 'shell.exec').state, 'advertised', 'a routine granted the terminal gets shell.exec');
  A.eq(cell('routine.schedule@ask', 'shell.exec').state, 'absent', '...and an ungranted one does not (its office has no workbench to grant one)');
  A.eq(cell('routine.bay@ask', 'shell.exec').reason, 'authority:workspace-process', '...nor does one whose bay holds a workbench: the run authority withholds it');
  A.eq(cell('routine.schedule.granted@ask', 'mcp__gh__create_issue').state, 'advertised', 'the connectors grant reaches real connector tools');
  A.eq(cell('routine.schedule@ask', 'mcp__gh__create_issue').reason, 'authority:external-unknown', '...an ungranted routine never does');
  A.eq(cell('channel.guest@full', 'shell.exec').state, 'absent', 'FULL POWER follows the owner: a channel guest on a Full Access agent has no terminal');
  A.eq(cell('facts.bypass.guest@ask', 'shell.exec').state, 'absent', '...nor under the station master bypass');
  A.eq(cell('channel.owner@ask', 'team.dispatch').state, 'deferred', 'owner DM direct keeps lead orchestration (deferred while crewless)');
  A.ok(['advertised', 'deferred'].indexOf(cell('line.hop@ask', 'team.dispatch').state) >= 0, 'a hop of an owner-DM line still holds it (Tier-2 proposal A, unchanged here)');
  A.eq(cell('routine.manual@ask', 'routine.notepad').state, 'advertised', 'a Run Now routine is a routine run (run-wire\'s manual-routine identity)');
  A.eq(cell('desktop.floor@ask', 'routine.notepad').reason, 'unavailable:routine-run', '...a desk run is not');
  A.eq(cell('desktop.bare@ask', 'computer.use').state, 'absent', 'no physical input without the desktop lease');
  A.eq(cell('remote.phone.desktop@ask', 'computer.use').source, 'desktop-lease', 'the paired owner phone\'s lease is a host injection');
  A.eq(cell('group.lead@ask', 'team.dispatch').state, 'absent', 'a group turn trades team.*/session.* for its own scoped closures');
  A.eq(cell('group.lead@ask', 'group.handoff').source, 'group-turn', '...whose source is the live group turn');
  A.eq(cell('widget.update@ask', 'widget.set').source, 'widget-scope', 'the widget\'s own run gets its two widget tools');
  A.eq(cell('facts.plugin@ask', 'plugin__p1__ping').impact, 'external-unknown', 'a plugin tool keeps the connector trust class');
  A.eq(cell('desktop.floor@ask', 'channel.send').consent, 'exact:comms:execute', 'channel.send is an exact per-call confirmation');
  A.eq(cell('desktop.floor@ask', 'mcp__gh__create_issue').consent, 'broker:mcp:gh:execute', 'a real connector rides the standing-grant broker');
  A.eq(cell('desktop.floor@ask', 'terminal.read').impact, IMPACTS.EXTERNAL_UNKNOWN, 'terminal.read is external-unknown (0.14.2\'s class, Andrew\'s A5-Q2/Q3 ruling)');
  A.eq(cell('desktop.floor@ask', 'terminal.read').consent, 'exact:workbench:read', '...so a watched run asks an exact per-call confirmation for it');
  // RECORDED MOVE 3 leaves these alone (GH #204)
  A.eq(cell('routine.schedule@ask', 'task.list').source, 'stationreader/routine-reader', 'a scheduled routine reads the task board, from its routine reader');
  A.eq(cell('routine.schedule@ask', 'session.peek').state, 'absent', '...never another session\'s words (peek + web_fetch is an exfiltration path)');
  A.eq(cell('routine.schedule@full', 'station.settings').state, 'absent', '...nor the station settings, on Full Access either');
  A.eq(cell('routine.schedule@full', 'team.dispatch').state, 'absent', '...and never delegates: a scheduled run is never a lead');
  A.eq(cell('routine.schedule@full', 'work.decide').state, 'absent', '...nor decides a held Work job');
  A.eq(cell('routine.line.hop@full', 'task.list').state, 'absent', 'a scheduled line hop has no routine of its own: no reader');
  A.eq(cell('worker@full', 'task.list').state, 'absent', 'FULL POWER does not sweep the reader into a worker');
  A.eq(cell('channel.guest@full', 'task.list').state, 'absent', 'a channel guest gains nothing, on Full Access either');
  A.eq(cell('desktop.floor@ask', 'task.list').source, 'orchestrator/lead', 'a watched lead keeps reading the board from its own orchestrator, unchanged');

  // ---- the rows, held to policy WITHOUT rowsOf (see WHAT WAS EXECUTED ON THE BASE above) ----
  // (a) ROWS AGREE WITH THE LISTS: the lists are executed (in the history, by the base), so a row may only restate them
  const rowsOffTheLists = (matrix) => {
    const off = [];
    for (const id of Object.keys(matrix)) {
      const m = matrix[id];
      const adv = new Set(m.advertised), def = new Set(m.deferred), gr = new Set(m.granted), wx = new Set(m.withheldExplained), un = new Set(m.unavailable);
      for (const n of Object.keys(m.rows)) {
        const r = m.rows[n];
        if ((r.state === 'advertised') !== adv.has(n)) off.push(id + ' ' + n + ': advertised row <-> advertised list');
        if ((r.state === 'deferred') !== (def.has(n) && !adv.has(n))) off.push(id + ' ' + n + ': deferred row <-> deferred list');
        if (r.state === 'granted' && !(gr.has(n) && !adv.has(n) && !def.has(n))) off.push(id + ' ' + n + ': granted row is granted and not on the wire');
        if (r.state === 'withheld' && (adv.has(n) || def.has(n))) off.push(id + ' ' + n + ': a withheld row is on the wire');
        if ((r.why != null) !== wx.has(n)) off.push(id + ' ' + n + ': a why <-> a withheld explanation');
        if (/^unavailable:/.test(r.reason || '') !== (un.has(n) && r.state === 'deferred')) off.push(id + ' ' + n + ': an unavailable reason <-> an unavailable tool');
        if ((r.state === 'withheld' || r.state === 'deferred') !== !!r.reason) off.push(id + ' ' + n + ': a reason exactly when withheld or deferred');
        if (/^authority:/.test(r.reason || '') && r.reason !== 'authority:' + r.impact) off.push(id + ' ' + n + ': an authority reason names the row\'s own impact');
      }
      for (const n of m.granted.concat(m.advertised, m.deferred, m.withheldExplained, m.unavailable)) if (!m.rows[n]) off.push(id + ' ' + n + ': a listed tool has no row');
    }
    return off;
  };
  A.eq(rowsOffTheLists(snapshot), [], 'in all ' + ids.length + ' scenarios every row restates the executed lists, and every listed tool has a row');
  A.eq(rowsOffTheLists(history), [], '...and in the history, whose lists the base executed');
  A.eq(rowsOffTheLists(prior), [], '...and in the prior capture');
  A.eq(rowsOffTheLists(prior2), [], '...and in PRIOR2');
  A.eq(cell('desktop.floor@ask', 'work.decide'), { state: 'deferred', impact: 'none', consent: 'none', source: 'orchestrator/lead', reason: 'catalog-deferred' }, 'work.decide: the lead\'s deferred orchestrator tool, no prompt (its owner gate is in the tool)');
  A.eq(cell('worker@ask', 'work.decide').state, 'absent', '...never a worker\'s');
  // (b) named rows, literal values hand-checked against the declarations and policy (748b0's; 0.14.2's for the readers):
  //   shell.exec / terminal.start: workbench, scope execute, workspace-process, requiresConsent  -> broker:workbench:execute
  //   terminal.read / status, shell.bg.read: workbench, scope read, external-unknown, not a connector -> exact:workbench:read
  //   channel.targets: comms, scope read, external-unknown, not a connector                      -> exact:comms:read
  //   web_request: web, scope write, external-credentialed, requiresConsent                      -> broker:web:write
  //   web_search: web, scope read, no consent (impact inferred external-service)                 -> none
  //   fs.write: cabinet, scope write, requiresConsent (impact inferred none)                     -> broker:cabinet:write
  //   channel.send: comms, scope execute, external-unknown, not a connector                      -> exact:comms:execute
  //   (permissions.js dangerKey = capability + ':' + scope; inputpolicy.js authorize: a non-connector external-unknown
  //   call is a one-shot exact confirmation, never the standing-grant broker)
  {
    const pick = (r) => r.state === 'absent' ? r : { state: r.state, impact: r.impact, consent: r.consent, source: r.source, reason: r.reason || null };
    const pins = [
      ['desktop.floor@ask', 'shell.exec', 'advertised', 'workspace-process', 'broker:workbench:execute', 'workbench/placed', null],
      ['desktop.floor@ask', 'terminal.start', 'advertised', 'workspace-process', 'broker:workbench:execute', 'workbench/placed', null],
      ['desktop.floor@ask', 'terminal.read', 'advertised', 'external-unknown', 'exact:workbench:read', 'workbench/placed', null],
      ['desktop.floor@ask', 'terminal.status', 'advertised', 'external-unknown', 'exact:workbench:read', 'workbench/placed', null],
      ['desktop.floor@ask', 'shell.bg.read', 'advertised', 'external-unknown', 'exact:workbench:read', 'workbench/placed', null],
      ['desktop.floor@ask', 'channel.targets', 'advertised', 'external-unknown', 'exact:comms:read', 'dish/placed', null],
      ['desktop.floor@ask', 'web_request', 'advertised', 'external-credentialed', 'broker:web:write', 'dish/placed', null],
      ['desktop.floor@ask', 'web_search', 'advertised', 'external-service', 'none', 'dish/placed', null],
      ['desktop.floor@ask', 'fs.write', 'advertised', 'none', 'broker:cabinet:write', 'cabinet/placed', null],
      ['routine.schedule@ask', 'web_request', 'advertised', 'external-credentialed', 'broker:web:write', 'dish/office', null],
      ['routine.schedule@ask', 'channel.send', 'withheld', 'external-unknown', 'exact:comms:execute', 'dish/office', 'authority:external-unknown'],
      ['routine.schedule@ask', 'channel.targets', 'withheld', 'external-unknown', 'exact:comms:read', 'dish/office', 'authority:external-unknown'],
      ['routine.schedule@ask', 'fs.write', 'advertised', 'none', 'broker:cabinet:write', 'cabinet/office', null],
      ['routine.bay@ask', 'shell.exec', 'withheld', 'workspace-process', 'broker:workbench:execute', 'workbench/bay', 'authority:workspace-process'],
      ['routine.bay@ask', 'terminal.start', 'withheld', 'workspace-process', 'broker:workbench:execute', 'workbench/bay', 'authority:workspace-process'],
      ['routine.bay@ask', 'terminal.read', 'withheld', 'external-unknown', 'exact:workbench:read', 'workbench/bay', 'authority:external-unknown'],
      ['routine.schedule.granted@ask', 'shell.exec', 'advertised', 'workspace-process', 'broker:workbench:execute', 'workbench/routine-grant', null],
      ['routine.schedule.granted@ask', 'terminal.start', 'advertised', 'workspace-process', 'broker:workbench:execute', 'workbench/routine-grant', null],
      ['routine.schedule.granted@ask', 'terminal.read', 'withheld', 'external-unknown', 'exact:workbench:read', 'workbench/routine-grant', 'authority:external-unknown'],
      ['channel.owner@ask', 'terminal.read', 'advertised', 'external-unknown', 'exact:workbench:read', 'workbench/owner-dm', null],
      ['worker@full', 'terminal.read', 'advertised', 'external-unknown', 'exact:workbench:read', 'workbench/placed', null]
    ];
    for (const [id, name, state, impact, consent, source, reason] of pins) {
      A.eq(pick(cell(id, name)), { state, impact, consent, source, reason }, id + ' ' + name + ': the row is the hand-checked value');
    }
    A.eq(cell('routine.schedule@ask', 'shell.exec').state, 'absent', 'routine.schedule@ask: no workbench in the office and no grant, so no shell.exec row');
    A.eq(cell('routine.schedule@ask', 'terminal.start').state, 'absent', '...and no terminal.start row');
  }
  // (c) the limiting reasons, against the run authority itself (inputpolicy.js, unchanged since 748b0), not limitOf
  {
    const { makeRunAuthority } = require('../sidecar/inputpolicy.js');
    const reg = Catalog.buildCatalog();
    const tool = (n) => reg.get(n);
    const unattended = makeRunAuthority({ surface: 'autonomous', isTask: true, unattendedGrants: [] });
    const granted = makeRunAuthority({ surface: 'autonomous', isTask: true, unattendedGrants: ['workbench'] });
    A.eq(['shell.exec', 'terminal.start', 'terminal.read', 'web_request', 'channel.send'].map(n => unattended.project(tool(n))), [false, false, false, true, false],
      'an ungranted unattended run: no host process, no unknown external effect, no terminal read; web requests stay (the routine.bay@ask / routine.schedule@ask rows)');
    A.eq(READERS.map(n => unattended.project(tool(n))), [false, false, false, false], '...and none of the four readers');
    A.eq(['shell.exec', 'terminal.start'].map(n => granted.project(tool(n))), [true, true], 'a routine granted the terminal is offered it (the routine.schedule.granted@ask rows)');
    A.eq(READERS.map(n => granted.project(tool(n))), [false, false, false, false], '...but not the readers: the grant starts a terminal, it does not read one');
    A.eq(READERS.map(n => makeRunAuthority({ surface: 'autonomous', isTask: true, unattendedGrants: [], ownerTrusted: true }).project(tool(n))), [true, true, true, true], 'an owner DM keeps the four readers (the channel.owner@ask rows)');
    A.eq(READERS.map(n => makeRunAuthority({ surface: 'autonomous', isTask: true, unattendedGrants: [], fullAccess: () => true }).project(tool(n))), [true, true, true, true], '...and so does Full Access (the worker@full rows)');
    let asked = 0;
    const watched = makeRunAuthority({ surface: 'interactive', isTask: true, confirm: async () => { asked++; return 'always'; } });
    A.eq(watched.project(tool('channel.send')), true, 'a watched run is offered channel.send (desktop.floor@ask)');
    const auth = await watched.authorize({ id: 'c1', name: 'channel.send', args: {} }, tool('channel.send'));
    A.ok(auth && auth.ok === true && auth.oneShot === true && asked === 1, '...and a call is one exact confirmation even when the answer is "always": the exact: consent class, not broker:');
    for (const n of READERS) {
      asked = 0;
      A.eq(watched.project(tool(n)), true, 'a watched run is offered ' + n + ' (desktop.floor@ask)');
      const read = await watched.authorize({ id: 'c-' + n, name: n, args: {} }, tool(n));
      A.ok(read && read.ok === true && read.oneShot === true && asked === 1, '...and each call of it is one exact confirmation too, even when the answer is "always"');
    }
  }

  // ---- the instrument bites: a declaration change and a runOnce source change both show up as cells ----
  {
    const mutated = await C.projectMatrix(ROOT, C.scenarios().find(s => s.id === 'worker@ask'), {
      registry: (() => { const r = Catalog.buildCatalog(); const t = r.get('terminal.read'); t.impact = IMPACTS.NONE; return r; })()
    });
    const d = C.diffMatrix({ 'worker@ask': snapshot['worker@ask'] }, { 'worker@ask': mutated });
    A.ok(d.some(l => /terminal\.read/.test(l)), 'MUTATION 1 (terminal.read declared none again, the class 748b0 gave it) is a non-empty diff on worker@ask: ' + d.slice(0, 2).join(' | '));
    A.eq(mutated.rows['terminal.read'], history['worker@ask'].rows['terminal.read'], '...and puts back exactly the row the history holds');
  }
  {
    const s = C.scenarios().find(x => x.id === 'routine.schedule.granted@ask');
    const cap = await C.runOnceMatrix(ROOT, s, { extend: { normalizeUnattendedGrants: () => new Set() } });
    const d = C.diffMatrix({ [s.id]: snapshot[s.id] }, { [s.id]: C.cellsFromRunOnce(cap, ROOT) });
    A.ok(d.some(l => /shell\.exec/.test(l)), 'MUTATION 2 (runOnce drops the routine\'s recorded grants) is a non-empty diff: ' + d.slice(0, 2).join(' | '));
  }

  // ---- 3. the declared catalogue (tools/catalog.js) is the run's: every factory runOnceCore calls, nothing else ----
  // (declared impact itself, and register()'s refusal of an undeclared host tool: test/register-impact.test.js)
  const catalog = Catalog.buildCatalog();
  A.ok(catalog.list().length >= 140, 'the declared catalogue holds every host tool a run registers (' + catalog.list().length + ')');
  {
    const res = await Catalog.buildCatalog().dispatch({ id: 'x', name: 'fs.read', args: { path: 'a' } }, {});
    A.ok(res.isError && /catalogue declaration/.test(String(res.content)), 'a catalogue tool never runs, whoever dispatches it');
  }
  // the catalogue is the run's: every factory runOnceCore calls, and nothing else
  {
    const core = sidecarTopLevelFunction('runOnceCore');
    const called = Array.from(new Set((core.match(/\bmake[A-Z][A-Za-z]*Tools?\(/g) || []).map(m => m.slice(0, -1))));
    const alternates = ['makeCuaComputerTools'];   // the cua driver's computer.use: the same declaration as makeComputerTools
    const expected = called.filter(n => alternates.indexOf(n) < 0).concat(['makeWidgetTools']).sort();
    A.eq(Catalog.FACTORY_NAMES.slice().sort(), expected, 'tools/catalog.js builds exactly the factories runOnceCore registers (+ the module-level widget tools)');
    A.ok(/widgetTools\.register\(registry\)/.test(core) && /const widgetTools = makeWidgetTools\(/.test(readSidecarIndex()), 'the widget tools are the module-level makeWidgetTools a run registers');
    A.ok(/registerTaskBriefTools\(registry, /.test(core), 'the Task Brief controls a briefed run registers are in the catalogue too');
    A.eq(C.FACTORIES.map(f => f[0]).sort(), Catalog.FACTORY_NAMES.slice().sort(), 'the base list the history was captured with names the same factories');
  }

  // ---- the readouts ask the same projection ----
  {
    const idx = readSidecarIndex();   // deliberately index.js itself: these are its own wiring
    const core = sidecarTopLevelFunction('runOnceCore');
    A.ok(/let projection = ProjectTools\.projectTools\(projectionAgent, projectionOrigin, projectionRole, projectionFacts\);/.test(core), 'runOnceCore decides its tools with ProjectTools.projectTools');
    A.ok(/const deferredNames = projection\.deferredNames;/.test(core) && /const coreNames = projection\.coreNames;/.test(core), 'the wire lists are the projection\'s');
    const preview = sidecarTopLevelFunction('toolsetsPreview');
    A.ok(/ProjectTools\.projectTools\(\{ id: agentId \}, origin, role, facts\)/.test(preview) && /ToolCatalog\.buildCatalog\(\)/.test(preview)
      && /registerRoomTools\(registry, projectedStation, agentId, providerId\)/.test(preview), 'GET /api/toolsets previews a COMMS run through the same projection, catalogue and room tools');
    A.ok(/toolsetsPreview\(agentId, extraObjects, fromQuery \? 'query' : 'saved'\)/.test(sidecarTopLevelFunction('handleToolsetsList')), 'handleToolsetsList answers with that preview');
    A.ok(/ProjectTools\.projectStation\(/.test(sidecarTopLevelFunction('runSlashForChannel')), 'a channel\'s /tools reads the room from the same projection');
    A.ok(/projectionFacts\.dynamicTools = await registerRoomTools\(registry, projectedStation, agentId, providerId\);/.test(core), 'the run registers its room\'s connector/plugin tools through the one shared helper');
    A.ok(!/composeOffice\(|stationWithObject\(|enforceRunAuthority\(|withheldCommandTools\(/.test(idx), 'index.js keeps no second copy of the office, augmentation, authority or withheld assembly');
  }

  // Physical desks can lack a dish. Work/Build must continue to honour
  // explicit capability, approval and routine restrictions in that case.
  {
    const {projectTools,workflowWebAllowed}=require('../sidecar/capability/project-tools.js');
    for(const run of [{stepTest:true},{taskSource:'sample'}]){
      A.ok(workflowWebAllowed(run,'line',true),'an admitted workflow may request browser tools');
      for(const blocked of [{internal:true},{outputOnly:true},{delegatedBy:'other'}])
        A.ok(!workflowWebAllowed({...run,...blocked},'line',true),'internal, delegated and output-only runs cannot inherit workflow access');
      A.ok(!workflowWebAllowed(run,null,true)&&!workflowWebAllowed(run,'line',false),'a verified line and task are required');
    }
    for (const run of [{runsLine:true},{lineJobId:'j',taskSource:'cron'}]) {
      for(const trigger of ['manual','schedule'])A.ok(workflowWebAllowed(run,'line',true,trigger),'a routine on this line is eligible');
      for(const trigger of ['channel','trigger','event'])A.ok(!workflowWebAllowed(run,'line',true,trigger),'other entry types do not grant workflow access');
    }
    const registry=require('./helpers/authority-census.js').catalogRegistry(require('node:path').resolve(__dirname,'..'));
    const station={agents:{a:{id:'a',room:'r'}},rooms:{r:{id:'r',objects:[{instanceId:'desk',objectType:'computer'}]}}};
    const project=(o={},f={})=>projectTools({id:'a'},{station,surface:'autonomous',isTask:true,workflowWeb:true,...o},{},
      {registry,connectorIds:[],authority:{project:()=>true},disabledCaps:new Set(),deferralOff:true,...f}).resolved;
    const live=project();
    A.ok(live.tools.includes('browser.navigate')&&live.tools.includes('browser.get_text'),'workflows expose browser reads without a prop');
    const ordinary = project({workflowWeb:false});
    const additions = live.tools.filter(t=>!ordinary.tools.includes(t)).sort();
    A.eq(additions,['web_search','web_fetch','browser.navigate','browser.snapshot','browser.get_text','browser.wait',
      'browser.find','browser.scroll','browser.back','browser.forward'].sort(),'workflow grants research only, even with permissive authority');
    for (const t of ['channel.targets','channel.send','web_request','connectors.list','keys.save','browser.eval','browser.attach','browser.upload','browser.type']) {
      A.ok(!live.tools.includes(t) && !live.approvalRules[t] && !live.grants.some(g=>g.tool===t),'no new workflow authority for '+t);
    }
    A.eq(project({},{disabledCaps:new Set(['web'])}).tools,ordinary.tools,'switching web off leaves exactly the ordinary tools');
    const equipped = { ...station, rooms:{r:{id:'r',objects:[...station.rooms.r.objects,{instanceId:'dish',objectType:'dish'}]}} };
    const neighbours = {
      agents:{...station.agents,b:{id:'b',room:'other'}},
      rooms:{...station.rooms,other:{id:'other',objects:[...equipped.rooms.r.objects,{instanceId:'bench',objectType:'workbench'}]}}
    };
    A.eq(project({station:neighbours}).tools,live.tools,'a neighbouring dish and workbench never extend the workflow');
    A.eq(project({station:neighbours,workflowWeb:false}).tools,ordinary.tools,'a non-workflow still only sees its own room');
    for (const agentId of ['a','b']) {
      const resolve = (off,allow) => projectTools({id:agentId},{station:neighbours,surface:'autonomous',isTask:true,workflowWeb:true},{},
        {registry,connectorIds:[],authority:{project:()=>allow},disabledCaps:off,deferralOff:true}).resolved.tools;
      A.ok(resolve(new Set(),true).includes('browser.navigate'),agentId+' has an eligible research path');
      A.ok(!resolve(new Set(['web']),true).includes('browser.navigate'),agentId+' respects the same disabled capability');
      A.ok(!resolve(new Set(),false).includes('browser.navigate'),agentId+' respects denied host authority');
    }
    for(const [origin,facts] of [[{station:equipped},{}],[{},{executionProfile:{capabilityObjects:['dish']}}],[{},{fullPower:true}]]) {
      const previous = project({...origin,workflowWeb:false},facts), current = project(origin,facts);
      A.eq(current.tools,previous.tools,'an existing grant is unchanged');
      A.ok(current.approvalRules.web_request.requiresConsent && current.approvalRules['channel.send'].requiresConsent,
        'existing dish keeps its normal approval rules');
    }
    A.eq(station.rooms.r.objects.length,1,'a workflow cannot install a dish for the agent or neighbours');
    for (const p of [project({workflowWeb:false}),project({isTask:false}),project({},{disabledCaps:new Set(['web'])}),
      project({enabledToolsets:['compute']}),project({},{authority:{project:()=>false}})])
      A.ok(!p.tools.includes('browser.navigate'),'no projection past a missing or denied workflow grant');
  }
  A.report('authority-census.test');
})().catch(e => { console.error('FAIL: authority-census.test threw — ' + (e && e.stack || e)); process.exit(1); });
