/* STARNET — questdirectorui.js : Single-Goal Harness Step Checklists, Clean Playable Quest
   Actions, and Blank-Session COMMS Active Quest Card.

   Built directly into StationUI's buildQuests() and Chat's maybeEmptyState() — ZERO MutationObservers,
   ZERO polling timers, ZERO raw API fetches, ZERO synchronous StationUI.rerender calls.
   Vocabulary: Goal, Quest, Step (button: ▶ PLAY). All power-user forms remain preserved inside closed folds.
     1) renderSteps(q, opts): renders the harness-generated q.steps checklist inside any open Quest card.
     2) renderRecommendedNext(opts): renders a compact active-goal strip when open quests already list below,
        or a clean "Generate quests" card when the Commander has a Goal with zero open quests.
     3) mountBlankSessionCard(container, deps): leads blank new COMMS sessions with the active harness
        Quest, its next step, ▶ PLAY (launches/briefs directly), ✓ COMPLETE (1-tap for attest),
        and NEXT (1/N) paging right above starter cards.
     4) wire(body, deps): binds native listeners inside buildQuests() via deps.invalidate().

   UMD-exported so Node unit tests verify every HTML projection, escaping, and action path headlessly. */
'use strict';
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else { root.QuestDirectorUI = api; }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const _U = (typeof U !== 'undefined' && U && typeof U.esc === 'function')
    ? U
    : (typeof require === 'function' ? require('../js/util.js') : null);
  const esc = s => (_U && _U.esc ? _U.esc(s == null ? '' : s) : String(s == null ? '' : s));

  /* Resolve the Commander's active single goal (northStar goal / adopted star, or GoalStore brief).
     Never treats an unconfirmed proposed guess as adopted. */
  function activeGoalText(refresh, brief) {
    const ns = refresh && typeof refresh === 'object' ? refresh.northStar : null;
    if (ns && ns.source === 'goal' && String(ns.text || '').trim()) return String(ns.text).trim();
    if (brief && brief.goal && String(brief.goal.text || '').trim()) return String(brief.goal.text).trim();
    if (ns && ns.status === 'adopted' && String(ns.text || '').trim()) return String(ns.text).trim();
    return '';
  }

  /* Ordered list of playable open quests (ledger/work/station-gap/maintenance), preferring
     pending-attest and harness-generated ledger quests first. Never invents a quest. */
  function playableQuests(open) {
    if (!Array.isArray(open) || !open.length) return [];
    const rank = q => {
      if (!q || q.status === 'done') return 99;
      if (q.kind === 'ledger' && q.attest) return 0;
      if (q.kind === 'ledger') return 1;
      if (q.kind === 'work') return 2;
      if (q.kind === 'station-gap') return 3;
      if (q.kind === 'maintenance') return 4;
      return 10;
    };
    return open
      .filter(q => q && q.status !== 'done' && rank(q) < 10 && String(q.title || '').trim())
      .slice()
      .sort((a, b) => rank(a) - rank(b));
  }

  function pickRecommendedQuest(open) {
    const list = playableQuests(open);
    return list.length ? list[0] : null;
  }

  /* Render harness-generated steps (q.steps) cleanly inside a Quest card or Blank COMMS briefing. */
  function renderSteps(q, opts) {
    opts = opts || {};
    const steps = q && Array.isArray(q.steps)
      ? q.steps.filter(s => s && String(s.label || s.key || '').trim())
      : [];
    if (!steps.length) return '';
    const limit = Number(opts.limit) > 0 ? Number(opts.limit) : steps.length;
    // openFirst (the compact COMMS card): lead with the steps still to do, so a one-line list names the NEXT step
    const open = opts.openFirst ? steps.filter(s => !s.done) : [];
    const pool = open.length ? open : steps;
    const shown = pool.slice(0, limit);
    const extra = pool.length - shown.length;
    return '<div class="qd-steps" aria-label="Quest steps">'
      + '<div class="qd-steps-head">STEPS CONFIGURED BY STARNET</div>'
      + '<ol class="qd-step-list">'
      + shown.map(s => {
        const done = !!s.done;
        return '<li class="qd-step-item' + (done ? ' is-done' : '') + '">'
          + '<span class="qd-step-mark" aria-hidden="true">' + (done ? '&#10003;' : '&#9671;') + '</span>'
          + '<span class="qd-step-label">' + esc(String(s.label || s.key || '').trim()) + '</span>'
          + '</li>';
      }).join('')
      + (extra > 0 ? '<li class="qd-step-more">+' + extra + ' more step' + (extra === 1 ? '' : 's') + '</li>' : '')
      + '</ol></div>';
  }

  /* Resolve the single best real next Quest or Goal step (shared by QUEST LOG and blank COMMS). */
  function resolveNextStep(opts) {
    opts = opts || {};
    const brief = opts.brief || null;
    const refresh = opts.refresh || null;
    const goalText = activeGoalText(refresh, brief);

    const queue = playableQuests(opts.open);
    const idx = queue.length ? (((Number(opts.index) || 0) % queue.length) + queue.length) % queue.length : 0;
    const rec = queue.length ? queue[idx] : null;
    if (rec) {
      return {
        kind: 'quest',
        quest: rec,
        queueLen: queue.length,
        queueIndex: idx,
        goalText,
        id: rec.id || '',
        title: String(rec.title).trim(),
        why: String(rec.desc || rec.whyNow || '').trim(),
        desc: String(rec.desc || rec.whyNow || '').trim(),
        steps: Array.isArray(rec.steps) ? rec.steps : [],
        domain: rec.domain || '',
        contractType: (rec.contract && rec.contract.type) || '',
        attest: rec.attest || null,
        executionMode: rec.executionMode || '',
        agentId: rec.agentId || '',
        planComplete: !!(brief && brief.goal && !brief.next)
      };
    }
    if (!goalText) return null;
    if (brief && brief.goal && brief.next && !brief.inFlight && String(brief.next.text || '').trim()) {
      return {
        kind: 'milestone',
        quest: null,
        queueLen: 0,
        queueIndex: 0,
        goalText,
        id: '',
        title: String(brief.next.text).trim(),
        why: brief.goal.successCondition ? ('Working toward: ' + String(brief.goal.successCondition).trim()) : ('Next step toward ' + goalText),
        desc: 'Work on this next step toward my goal (' + goalText + '): ' + String(brief.next.text).trim(),
        steps: [],
        domain: '',
        contractType: '',
        attest: null,
        executionMode: '',
        agentId: '',
        planComplete: false
      };
    }
    return {
      kind: 'empty',
      quest: null,
      queueLen: 0,
      queueIndex: 0,
      goalText,
      id: '',
      title: '',
      why: '',
      desc: '',
      steps: [],
      domain: '',
      contractType: '',
      attest: null,
      executionMode: '',
      agentId: '',
      planComplete: !!(brief && brief.goal && !brief.next)
    };
  }

  /* Build a clean, concrete COMMS prompt including harness-generated steps when the user hits PLAY. */
  function launchPromptFor(step) {
    if (!step || !step.title) return '';
    const lines = [];
    lines.push('Let\'s play this quest: ' + String(step.title).trim());
    if (step.goalText) lines.push('Goal: ' + String(step.goalText).trim());
    if (step.desc && step.desc.toLowerCase() !== String(step.title).toLowerCase()) {
      lines.push(String(step.desc).trim());
    }
    const openSteps = (Array.isArray(step.steps) ? step.steps : [])
      .filter(s => s && !s.done && String(s.label || s.key || '').trim())
      .map((s, i) => (i + 1) + '. ' + String(s.label || s.key || '').trim());
    if (openSteps.length) {
      lines.push('Steps:\n' + openSteps.join('\n'));
    }
    return lines.join('\n\n');
  }

  /* Format open steps block for StationUI's questOpenSession prompt. */
  function formatStepsBlock(q) {
    if (!q || !Array.isArray(q.steps)) return '';
    const lines = q.steps
      .filter(s => s && !s.done && String(s.label || '').trim())
      .map((s, i) => (i + 1) + '. ' + String(s.label).trim());
    return lines.length ? '\n\nSteps:\n' + lines.join('\n') : '';
  }

  /* 1) Clean Next-Quest Banner for QUEST LOG › NEXT STEPS.
        Never duplicates an open ledger quest that is already visible in the quest list below:
        when open quests exist, only renders a compact active-goal strip with refresh; when zero
        open quests exist for a goal, renders the automatic generation / refresh prompt. */
  function renderRecommendedNext(opts) {
    opts = opts || {};
    const brief = opts.brief || null;
    const refresh = opts.refresh || null;
    const running = !!opts.running;
    if (brief && brief.goal && brief.next && brief.inFlight) return '';

    const step = resolveNextStep(opts);
    if (!step) return '';

    const disabledRefresh = !!(refresh && refresh.enabled === false);
    const outcomeBtn = step.planComplete
      ? '<button type="button" class="consent-btn qd-review-outcome">REVIEW OUTCOME</button>'
      : '';

    if (step.kind === 'quest' && opts.hasListBelow) {
      return '<div class="qd-goal-strip" aria-label="Active goal direction">'
        + '<div class="qd-goal-strip-copy">'
        + '<span class="qd-eyebrow">ACTIVE GOAL</span>'
        + '<strong class="qd-goal-strip-title">' + esc(step.goalText || step.title) + '</strong>'
        + '</div>'
        + '<div class="qd-goal-strip-acts">'
        + '<button type="button" class="consent-btn qd-recommend-more"' + (running || disabledRefresh ? ' disabled' : '') + '>'
        + (running ? 'PLANNING&hellip;' : '&#8635; NEW QUESTS') + '</button>'
        + outcomeBtn
        + '</div></div>';
    }

    if (step.kind === 'quest' || step.kind === 'milestone') {
      const stepsHtml = renderSteps(step.quest || step, { limit: 4 });
      const canQuickDone = step.kind === 'quest' && step.id && step.contractType === 'attest';
      return '<section class="qd-next-card" aria-label="Recommended quest">'
        + '<div class="qd-eyebrow">ACTIVE QUEST</div>'
        + '<h4 class="qd-next-title">' + esc(step.title) + '</h4>'
        + (step.goalText ? '<div class="qd-next-goal">Goal: ' + esc(step.goalText) + '</div>' : '')
        + (step.why ? '<p class="qd-next-why">' + esc(step.why) + '</p>' : '')
        + stepsHtml
        + '<div class="qd-actions">'
        + '<button type="button" class="consent-btn qd-start-rec" data-rec-qid="' + esc(step.id || '') + '" data-rec-title="' + esc(step.title) + '" data-rec-desc="' + esc(step.desc || step.why || '') + '" data-rec-agent="' + esc(step.agentId || '') + '">&#9654; PLAY</button>'
        + (canQuickDone ? '<button type="button" class="consent-btn qd-quick-done" data-rec-qid="' + esc(step.id) + '">&#10003; COMPLETE</button>' : '')
        + '<button type="button" class="consent-btn qd-recommend-more"' + (running || disabledRefresh ? ' disabled' : '') + '>'
        + (running ? 'PLANNING&hellip;' : '&#8635; NEW QUESTS') + '</button>'
        + outcomeBtn
        + '</div>'
        + '</section>';
    }

    const pausedWhy = (refresh && refresh.paused && refresh.paused.reason) ? String(refresh.paused.reason) : '';
    return '<section class="qd-next-card qd-next-empty" aria-label="Generate quests">'
      + '<div class="qd-eyebrow">READY FOR YOUR NEXT QUESTS</div>'
      + '<h4 class="qd-next-title">' + esc(step.goalText) + '</h4>'
      + '<p class="qd-next-why">'
      + (running
          ? 'StarNet is reviewing your goal and recent work to configure your next quests&hellip;'
          : (pausedWhy
              ? 'Automatic quest refresh is paused: ' + esc(pausedWhy)
              : 'StarNet builds your quests automatically from your goal and work — click below to generate your next set now.'))
      + '</p>'
      + '<div class="qd-actions">'
      + '<button type="button" class="consent-btn qd-recommend-more"' + (running || disabledRefresh ? ' disabled' : '') + '>'
      + (running ? 'GENERATING&hellip;' : '&#10022; GENERATE QUESTS') + '</button>'
      + outcomeBtn
      + '</div>'
      + '</section>';
  }

  /* 2) Blank-Session COMMS Active Quest Card (reuses existing empty COMMS surface — zero new top-bar chrome).
        Shows the Commander's top harness-configured Quest + its next Step + ▶ PLAY (starts/briefs directly),
        1-tap ✓ COMPLETE (for open attest quests), and NEXT (1/N) paging right above starter cards. */
  function readLiveNextStep(index) {
    try {
      const refresh = typeof QuestRefreshStore !== 'undefined' && QuestRefreshStore.status ? QuestRefreshStore.status() : null;
      const brief = typeof GoalStore !== 'undefined' && GoalStore.briefing ? GoalStore.briefing() : null;
      const view = typeof QuestStore !== 'undefined' && QuestStore.view ? QuestStore.view() : null;
      const all = (view && Array.isArray(view.quests)) ? view.quests : [];
      const open = all.filter(q => q && q.status !== 'done'
        && !(typeof QuestLedgerStore !== 'undefined' && QuestLedgerStore.paused && QuestLedgerStore.paused(q)));
      return resolveNextStep({ open, brief, refresh, index: index || 0 });
    } catch (_) {
      return null;
    }
  }

  function renderBlankSessionCardHtml(step) {
    if (!step || (step.kind !== 'quest' && step.kind !== 'milestone') || !step.title) return '';
    const stepsHtml = renderSteps(step.quest || step, { limit: 1, openFirst: true });   // one line: the next step + how many more
    const hasPendingAttest = !!(step.attest);
    const canQuickDone = step.kind === 'quest' && step.id && (step.contractType === 'attest' || hasPendingAttest);
    // the pager sits in the card's head (it pages the card); the key row keeps the two acts and one quiet door
    const cycleBtn = step.queueLen > 1
      ? '<button type="button" class="qd-comms-cycle" data-tip="Show another open quest" aria-label="Show another open quest">'
        + 'NEXT (' + (step.queueIndex + 1) + '/' + step.queueLen + ') &rsaquo;</button>'
      : '';
    return '<div class="qd-comms-head">'
      + '<span class="qd-eyebrow">' + (hasPendingAttest ? 'AWAITING CONFIRMATION' : 'ACTIVE QUEST')
      + (step.domain ? ' &middot; ' + esc(String(step.domain).toUpperCase()) : '') + '</span>'
      + cycleBtn
      + '</div>'
      + '<div class="qd-comms-title">' + esc(step.title) + '</div>'
      + (step.goalText ? '<div class="qd-comms-goal">Goal: ' + esc(step.goalText) + '</div>' : '')
      + (!stepsHtml && step.why ? '<div class="qd-comms-why">' + esc(step.why) + '</div>' : '')
      + stepsHtml
      + '<div class="qd-comms-acts">'
      + '<button type="button" class="choice qd-comms-use">&#9654; PLAY</button>'
      + (canQuickDone ? '<button type="button" class="choice qd-comms-done">' + (hasPendingAttest ? '&#10003; CONFIRM' : '&#10003; COMPLETE') + '</button>' : '')
      + '<button type="button" class="qd-comms-open">QUEST LOG &rsaquo;</button>'
      + '</div>';
  }

  function mountBlankSessionCard(container, deps) {
    deps = deps || {};
    if (!container || typeof document === 'undefined') return false;
    const prev = container.querySelector('.qd-comms-next');
    const curIndex = Number(container.dataset.qdQuestIdx || 0) || 0;
    const step = deps.step !== undefined ? deps.step : readLiveNextStep(curIndex);
    const html = renderBlankSessionCardHtml(step);
    if (!html) {
      if (prev) prev.remove();
      return false;
    }
    // the idle starter refresh re-enters here every 15 s: an unchanged card is left alone, so its keys keep keyboard
    // focus and the Commander's scroll position is theirs (the card is rebuilt, and pinned, only when it really changed)
    const sig = String(step.id || '') + '|' + (step.queueIndex || 0) + '|' + html;
    if (prev && prev.__qdSig === sig) return true;
    const card = prev || document.createElement('section');
    card.className = 'qd-comms-next' + (step.attest ? ' is-gold' : '');
    card.setAttribute('aria-label', 'Active quest');
    card.innerHTML = html;
    card.__qdSig = sig;

    const useBtn = card.querySelector('.qd-comms-use');
    if (useBtn) {
      useBtn.addEventListener('click', () => {
        const prompt = launchPromptFor(step);
        if (!prompt) return;
        const canSendNow = typeof deps.send === 'function' && !(typeof deps.isBusy === 'function' && deps.isBusy());
        const isProp = step.contractType === 'prop';
        if (isProp && typeof Build !== 'undefined' && Build.open) {
          try { Build.open(); } catch (_) {}
          return;
        }
        if (canSendNow) {
          if (typeof deps.clearEmptyState === 'function') deps.clearEmptyState();
          deps.send(prompt, step.id ? { questId: step.id } : undefined);
          return;
        }
        if (typeof deps.prefill === 'function') {
          if (typeof deps.clearEmptyState === 'function') deps.clearEmptyState();
          deps.prefill(prompt + '\n\n', step.id ? { questId: step.id } : undefined);
        } else if (typeof Chat !== 'undefined' && Chat.prefill) {
          Chat.prefill(prompt + '\n\n', step.id ? { questId: step.id } : undefined);
        }
      });
    }

    const doneBtn = card.querySelector('.qd-comms-done');
    if (doneBtn && step.quest) {
      doneBtn.addEventListener('click', async () => {
        doneBtn.disabled = true;
        doneBtn.textContent = 'COMPLETING…';
        let r = null;
        if (typeof QuestPayoff !== 'undefined' && QuestPayoff.completeQuest) {
          r = await QuestPayoff.completeQuest(step.quest);
        } else if (typeof QuestLedgerStore !== 'undefined' && QuestLedgerStore.report) {
          r = await QuestLedgerStore.report(step.quest.id, 'Commander confirmed completed: ' + step.title);
        }
        if (r && r.ok) {
          container.dataset.qdQuestIdx = '0';
          mountBlankSessionCard(container, deps);
        } else {
          doneBtn.disabled = false;
          doneBtn.textContent = step.attest ? '✓ CONFIRM' : '✓ COMPLETE';
        }
      });
    }

    const cycleBtn = card.querySelector('.qd-comms-cycle');
    if (cycleBtn) {
      cycleBtn.addEventListener('click', () => {
        container.dataset.qdQuestIdx = String((curIndex + 1) % Math.max(1, step.queueLen || 1));
        mountBlankSessionCard(container, deps);
      });
    }

    const openBtn = card.querySelector('.qd-comms-open');
    if (openBtn) {
      openBtn.addEventListener('click', () => {
        if (typeof deps.openQuestLog === 'function') deps.openQuestLog();
        else if (typeof StationUI !== 'undefined' && StationUI.openTerm) StationUI.openTerm('quests', 'available');
      });
    }

    if (!prev) {
      const hint = container.querySelector('.cmsg-empty-hint');
      if (hint && hint.parentNode === container) container.insertBefore(card, hint);
      else container.appendChild(card);
    }
    const pinTop = () => {
      if (container && container.isConnected && container.parentNode && typeof container.parentNode.scrollTop === 'number') {
        container.parentNode.scrollTop = 0;
      }
    };
    if (!prev) {   // a first mount opens the session on the quest; a later repaint never moves the Commander's scroll
      pinTop();
      if (typeof requestAnimationFrame === 'function') requestAnimationFrame(pinTop);
    }
    return true;
  }

  /* 3) Wire native event listeners inside buildQuests(body). Uses deps.invalidate() only. */
  function wire(body, deps) {
    if (!body || typeof body.querySelectorAll !== 'function') return;
    deps = deps || {};
    const store = deps.store || (typeof QuestRefreshStore !== 'undefined' ? QuestRefreshStore : null);
    const notify = typeof deps.notify === 'function' ? deps.notify : () => {};
    const sfx = typeof deps.sfx === 'function' ? deps.sfx : () => {};
    const invalidate = typeof deps.invalidate === 'function' ? deps.invalidate : () => {};
    const openSession = typeof deps.openSession === 'function' ? deps.openSession : null;
    const selectView = typeof deps.selectView === 'function' ? deps.selectView : null;
    const quests = Array.isArray(deps.quests) ? deps.quests : [];
    const clearDraft = typeof deps.clearDraft === 'function' ? deps.clearDraft : () => {};
    const onFail = typeof deps.onFail === 'function' ? deps.onFail : (r => notify((r && r.error) || 'could not complete quest', 'warn'));

    const finish = (ok, okMsg, failMsg) => {
      if (ok) { sfx('click'); if (okMsg) notify(okMsg, 'good'); }
      else if (failMsg) notify(failMsg, 'warn');
      invalidate();
    };

    body.querySelectorAll('.q-quick-complete').forEach(b => b.addEventListener('click', async ev => {
      ev.stopPropagation();
      const qid = b.dataset.qid || '';
      const q = quests.find(x => x && x.id === qid)
        || ((typeof QuestLedgerStore !== 'undefined' && QuestLedgerStore.quests)
          ? QuestLedgerStore.quests().find(x => x && x.id === qid) : null);
      if (!q) return;
      b.disabled = true;
      const r = (typeof QuestPayoff !== 'undefined' && QuestPayoff.completeQuest)
        ? await QuestPayoff.completeQuest(q)
        : (typeof QuestLedgerStore !== 'undefined' && QuestLedgerStore.report
          ? await QuestLedgerStore.report(q.id, 'Commander confirmed completed: ' + String(q.title || q.id)) : null);
      if (r && r.ok) { clearDraft(q.id); invalidate(); }
      else { b.disabled = false; onFail(r); }
    }));

    body.querySelectorAll('.qd-start-rec').forEach(b => b.addEventListener('click', ev => {
      ev.stopPropagation();
      const q = {
        id: b.dataset.recQid || '',
        title: b.dataset.recTitle || '',
        desc: b.dataset.recDesc || '',
        agentId: b.dataset.recAgent || null,
        kind: b.dataset.recQid ? 'ledger' : 'goal-step'   // a step of the person's own plan is no build: it counts when they record it in GOALS
      };
      if (openSession && openSession(q)) sfx('click');
      else notify('could not open a session for that quest', 'warn');
    }));

    body.querySelectorAll('.qd-quick-done').forEach(b => b.addEventListener('click', async ev => {
      ev.stopPropagation();
      const qid = b.dataset.recQid || '';
      if (!qid) return;
      b.disabled = true;
      const q = (typeof QuestLedgerStore !== 'undefined' && QuestLedgerStore.quests)
        ? QuestLedgerStore.quests().find(x => x && x.id === qid) : { id: qid, title: 'quest' };
      const r = (typeof QuestPayoff !== 'undefined' && QuestPayoff.completeQuest)
        ? await QuestPayoff.completeQuest(q || { id: qid, title: 'quest' })
        : (typeof QuestLedgerStore !== 'undefined' && QuestLedgerStore.report ? await QuestLedgerStore.report(qid, 'Commander confirmed completed: ' + ((q && q.title) || qid)) : null);
      if (r && r.ok) { notify('★ Quest complete!', 'gold'); invalidate(); }
      else { b.disabled = false; notify((r && r.error) || 'could not complete quest', 'warn'); }
    }));

    body.querySelectorAll('.qd-review-outcome').forEach(b => b.addEventListener('click', ev => {
      ev.stopPropagation();
      if (selectView) selectView('goals');
      sfx('click');
    }));

    body.querySelectorAll('.qd-recommend-more').forEach(b => b.addEventListener('click', async ev => {
      ev.stopPropagation();
      if (!store || !store.run) return;
      b.disabled = true;
      b.textContent = 'PLANNING…';
      const r = await store.run();
      if (r && r.started) finish(true, '◆ configuring your next quests from your goal and work');
      else { b.disabled = false; finish(false, '', (r && r.error) || 'quest refresh unavailable'); }
    }));
  }

  return {
    activeGoalText,
    playableQuests,
    pickRecommendedQuest,
    renderSteps,
    formatStepsBlock,
    resolveNextStep,
    launchPromptFor,
    renderRecommendedNext,
    renderBlankSessionCardHtml,
    mountBlankSessionCard,
    wire
  };
});
