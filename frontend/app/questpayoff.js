/* STARNET — questpayoff.js : Truthful 1-tap post-run Quest confirmation & Completion Payoff.

   Keeps EVERY StarNet law intact:
     • ZERO new top-bar chrome or crowded UI — reuses existing COMMS beat slot (Chat.nudge),
       existing floor gold ring (World.pulseLevelUp), existing Crew Cards (CrewProgress),
       and existing COMMANDER gauge (#tb-station).
     • NEVER auto-completes a quest from a text match — a finished COMMS run that appears to
       advance an open attest quest only offers a calm 1-tap confirm button; the Commander decides.
     • NEVER invents Crew XP or Commander points — Crew XP stays strictly 👍 feedback (XpStore),
       and Commander level/points stay strictly server-verified Journey completions (JourneyStore).
     • Plain vocabulary only: Goal, Quest, Step (never "mission").
     • ZERO MutationObservers, ZERO U.bus emits, ZERO raw API fetches.

   UMD-exported so Node unit tests verify relevance matching, anti-nag bounds, and payoff guards. */
'use strict';
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else { root.QuestPayoff = api; }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const DECLINE_LIMIT = 2;
  const CELEBRATE_DEDUPE_MS = 4000;
  const MIN_TOKEN = 4;

  const STOP = new Set((
    'about after again also been before being build check could create does done each every from have help '
    + 'into just like make more most much need next only over same should some such take than that them then '
    + 'there these they this those through under very want what when where which while will with work would '
    + 'your yours first step goal quest task thing things using used give gave good great please thanks'
  ).split(/\s+/));

  const seenRuns = new Set();
  const declinesByQuest = new Map();
  const celebratedAt = new Map();

  function tokenize(text) {
    const out = new Set();
    const parts = String(text == null ? '' : text).toLowerCase().split(/[^a-z0-9]+/);
    for (let i = 0; i < parts.length; i++) {
      const t = parts[i];
      if (t.length < MIN_TOKEN || STOP.has(t)) continue;
      const stem = t.replace(/(?:ing|ed|es|s)$/, '').replace(/e$/, '') || t;
      if (stem.length >= 3) out.add(stem);
    }
    return out;
  }

  function overlapCount(aText, bText) {
    const a = tokenize(aText);
    const b = tokenize(bText);
    if (!a.size || !b.size) return 0;
    let hits = 0;
    for (const t of a) if (b.has(t)) hits++;
    return hits;
  }

  /* Pure matcher: find the single open attest ledger quest that a successful, real-work COMMS run
     most clearly advanced. Never returns non-attest quests (prop/artifact complete mechanically) and
     never auto-completes anything — the caller only uses this to offer a 1-tap Commander confirmation. */
  function matchRunToQuest(run, openQuests, declinedMap) {
    if (!run || !run.ok || !run.runId) return null;
    if (!Array.isArray(openQuests) || !openQuests.length) return null;
    const realWork = (Number(run.toolsOk) || 0) >= 1 || (Number(run.delivered) || 0) >= 1;
    const hasReply = String(run.text || '').trim().length > 0;
    const boundId = String(run.questId || '').trim();
    if (!realWork && !(boundId && hasReply)) return null;

    const eligible = openQuests.filter(q => {
      if (!q || q.status === 'done' || q.kind !== 'ledger') return false;
      if (!q.contract || q.contract.type !== 'attest') return false;
      if (q.attest) return false;   // already awaiting confirm via its own attest beat
      const dec = declinedMap && typeof declinedMap.get === 'function' ? (declinedMap.get(q.id) || 0) : 0;
      if (dec >= DECLINE_LIMIT) return false;
      return true;
    });
    if (!eligible.length) return null;

    // 1. Exact quest session binding wins (when the run was launched from PLAY on that quest)
    if (boundId) {
      const exact = eligible.find(q => String(q.id) === boundId);
      if (exact) return exact;
    }

    // 2. Topic overlap between real run title/reply and open quest title + steps
    if (!realWork) return null;
    const runCorpus = String(run.title || '') + ' ' + String(run.text || '').slice(0, 600);
    let best = null, bestScore = 0;
    for (const q of eligible) {
      const stepsText = Array.isArray(q.steps) ? q.steps.map(s => (s && s.label) || '').join(' ') : '';
      const qCorpus = String(q.title || '') + ' ' + stepsText;
      const score = overlapCount(runCorpus, qCorpus);
      if (score >= 2 && score > bestScore) {
        best = q;
        bestScore = score;
      }
    }
    return best;
  }

  /* Build an honest, non-empty evidence summary (>= 10 chars) for POST /api/quests/report. */
  function evidenceForRun(run, quest) {
    const title = String((quest && quest.title) || 'quest').replace(/\s+/g, ' ').trim();
    const runTitle = String((run && run.title) || '').replace(/^quest:\s*/i, '').replace(/\s+/g, ' ').trim();
    const tools = Number(run && run.toolsOk) || 0;
    const deliv = Number(run && run.delivered) || 0;
    const detail = deliv > 0
      ? (deliv + ' deliverable' + (deliv === 1 ? '' : 's') + ' produced')
      : (tools > 0 ? (tools + ' tool step' + (tools === 1 ? '' : 's') + ' completed') : 'confirmed by Commander');
    const base = 'Completed in COMMS' + (runTitle ? ' (' + runTitle.slice(0, 80) + ')' : '') + ' — ' + detail + ' for "' + title.slice(0, 90) + '"';
    return base.slice(0, 400);
  }

  function evidenceForQuickComplete(quest) {
    const title = String((quest && quest.title) || 'quest').replace(/\s+/g, ' ').trim();
    return ('Commander confirmed completed: ' + title).slice(0, 400);
  }

  function openLedgerQuests() {
    try {
      if (typeof QuestLedgerStore !== 'undefined' && QuestLedgerStore.quests) {
        return QuestLedgerStore.quests().filter(q => q && q.status !== 'done'
          && !(QuestLedgerStore.paused && QuestLedgerStore.paused(q)));
      }
    } catch (_) {}
    return [];
  }

  /* Payoff on EXISTING surfaces (zero new HUD bars, zero fabricated XP/points):
       1. Crisp quest fanfare (SFX.quest)
       2. Gold expanding sonar ring + bloom on the agent on the station floor (World.pulseLevelUp)
       3. Commander gauge highlight pulse (#tb-station) + JourneyStore.sync(true) for real points
       4. Crew Card acknowledgement flash (CrewProgress.pulse with label only — zero fake Crew XP!)
       5. Quest Log repaint so the next quest slots in immediately. */
  function celebrate(quest, opts) {
    opts = opts || {};
    const qid = String((quest && quest.id) || opts.id || '');
    const now = Date.now();
    if (qid) {
      const prev = celebratedAt.get(qid) || 0;
      if (now - prev < CELEBRATE_DEDUPE_MS) return false;
      celebratedAt.set(qid, now);
    }

    // 1. Audio sting
    try { if (typeof SFX === 'object' && SFX && SFX.quest) SFX.quest(); } catch (_) {}

    // 2. Station floor gold bloom + ring on the agent who worked on it (or the Overseer)
    const agentId = String(opts.agentId || (quest && quest.completedBy) || (quest && quest.agentId) || 'agent');
    try {
      if (typeof World !== 'undefined' && World && typeof World.pulseLevelUp === 'function') {
        World.pulseLevelUp(agentId, null);
      }
    } catch (_) {}

    // 3. Crew Card visual acknowledgement (strictly visual — never alters Crew XP or level)
    try {
      if (typeof CrewProgress !== 'undefined' && typeof CrewProgress.pulse === 'function') {
        CrewProgress.pulse(agentId, { label: 'QUEST ✓', levelUp: false });
      }
    } catch (_) {}

    // 4. Existing COMMANDER top-bar chip gold flash + real JourneyStore sync
    try {
      if (typeof document !== 'undefined') {
        const chip = document.getElementById('tb-station');
        if (chip && chip.classList) {
          chip.classList.remove('lvup');
          void chip.offsetWidth;
          chip.classList.add('lvup');
        }
      }
      if (typeof JourneyStore !== 'undefined' && JourneyStore.sync) {
        Promise.resolve(JourneyStore.sync(true)).then(() => {
          try { if (typeof Topbar !== 'undefined' && Topbar._paintXp) Topbar._paintXp(); } catch (_) {}
        }).catch(() => {});
      }
    } catch (_) {}

    // 5. Repaint Quest Log if open (data poke, never crossfade blink)
    try {
      if (typeof StationUI !== 'undefined' && StationUI.invalidate) StationUI.invalidate('quests');
    } catch (_) {}

    return true;
  }

  /* 1-tap completion helper shared by Quest Board cards, Blank COMMS card, and post-run confirm beat. */
  async function completeQuest(quest, opts) {
    opts = opts || {};
    if (!quest || !quest.id) return { ok: false, error: 'no quest specified' };
    const QLS = typeof QuestLedgerStore !== 'undefined' ? QuestLedgerStore : null;
    if (!QLS) return { ok: false, error: 'quest store unavailable' };

    let res;
    if (quest.attest && QLS.confirm) {
      res = await QLS.confirm(quest.id, true);
    } else if (QLS.report) {
      const ev = String(opts.evidence || '').trim().length >= 10
        ? String(opts.evidence).trim()
        : evidenceForQuickComplete(quest);
      res = await QLS.report(quest.id, ev);
    } else {
      return { ok: false, error: 'quest completion unavailable' };
    }

    if (res && res.ok) {
      celebrate(quest, { agentId: opts.agentId || quest.agentId || 'agent' });
      try {
        if (typeof QuestRefreshStore !== 'undefined' && QuestRefreshStore.sync) QuestRefreshStore.sync();
      } catch (_) {}
    }
    return res || { ok: false };
  }

  function confirmQuestionFor(quest) {
    return 'did that finish “' + String((quest && quest.title) || '').trim() + '”?';
  }

  /* Called right after a COMMS run ends cleanly. Never auto-completes; surfaces ONE calm 1-tap
     confirm question in COMMS without claiming the run proved progress. */
  function offerCountAfterRun(run) {
    if (!run || !run.runId || seenRuns.has(run.runId)) return false;
    seenRuns.add(run.runId);
    if (seenRuns.size > 120) seenRuns.delete(seenRuns.keys().next().value);

    const quest = matchRunToQuest(run, openLedgerQuests(), declinesByQuest);
    if (!quest) return false;
    if (typeof Chat === 'undefined' || typeof Chat.nudge !== 'function') return false;

    const busy = (typeof Chat.isBusy === 'function' && Chat.isBusy())
      || (typeof Chat.beatBusy === 'function' && Chat.beatBusy())
      || (typeof Chat.askBudgetSpent === 'function' && Chat.askBudgetSpent());
    if (busy) return false;

    const line = confirmQuestionFor(quest);
    const shown = Chat.nudge(line, [
      { label: '✓ Complete Quest', value: 'complete' },
      { label: 'Not yet', value: 'later', skip: true }
    ], choice => {
      if (choice && choice.value === 'complete') {
        completeQuest(quest, {
          agentId: run.agentId || quest.agentId || 'agent',
          evidence: evidenceForRun(run, quest)
        }).then(r => {
          if (r && r.ok && typeof StationUI !== 'undefined' && StationUI.notify) {
            StationUI.notify('★ Quest complete — ' + String(quest.title || ''), 'gold', undefined, { transient: true });
          }
        });
      } else {
        declinesByQuest.set(quest.id, (declinesByQuest.get(quest.id) || 0) + 1);
      }
    });
    if (shown && typeof Chat.spendAsk === 'function') {
      try { Chat.spendAsk(); } catch (_) {}
    }
    return !!shown;
  }

  /* Defer post-run offer slightly so recap and higher-priority turn-in beats claim the slot first. */
  function scheduleAfterRun(run) {
    setTimeout(() => { try { offerCountAfterRun(run); } catch (_) {} }, 160);
  }

  function _resetForTests() {
    seenRuns.clear();
    declinesByQuest.clear();
    celebratedAt.clear();
  }

  return {
    matchRunToQuest,
    confirmQuestionFor,
    evidenceForRun,
    evidenceForQuickComplete,
    celebrate,
    completeQuest,
    offerCountAfterRun,
    scheduleAfterRun,
    DECLINE_LIMIT,
    _resetForTests
  };
});
