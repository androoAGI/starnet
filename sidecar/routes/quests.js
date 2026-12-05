/* sidecar/routes/quests.js — Quest Ledger V2 + Quest Refresh V3 routes (except handleQuestsRefreshGoal). */
'use strict';

function makeQuestsRoutes(deps) {
  const {
    now, readBody, failNote, swallow,
    questStore, completeQuestRecommendationIds, questRefreshTick, QUEST_DISMISS_REASONS,
    recommendationLedger, advanceGoalFromQuests, envQuestRefreshFlag,
    getQuestRefreshingNow, setQuestRefreshingNow,
    QuestRefresh, getQuestRefreshState, setQuestRefreshState, persistQuestRefresh,
    questContextKey, runQuestRefreshCycle, questRefreshOpenCount, mintQuestRecommendations
  } = deps;

  async function handleQuestsList(req, res) {
    const json = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
    let quests; try { quests = questStore.list(); } catch (e) { return json(500, { ok: false, error: 'could not read the quest ledger' }); }
    json(200, { ok: true, quests });
  }

  async function handleQuestsMint(req, res) {
    const json = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
    let body; try { body = JSON.parse(await readBody(req, 1 << 16)) || {}; } catch (e) { return json(400, { ok: false, error: 'bad request' }); }
    let r; try { r = await questStore.mint(body, now()); } catch (e) { return json(500, { ok: false, error: 'could not mint that quest' }); }
    if (!r || !r.ok) return json(400, { ok: false, error: (r && r.error) || 'could not mint that quest', id: r && r.id });
    json(200, { ok: true, id: r.id });
  }

  async function handleQuestsUpdate(req, res) {
    const json = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
    let body; try { body = JSON.parse(await readBody(req, 1 << 16)) || {}; } catch (e) { return json(400, { ok: false, error: 'bad request' }); }
    const id = String(body.id || '');
    const op = String(body.op || '');
    if (!id) return json(400, { ok: false, error: 'which quest?' });
    try {
      if (op === 'tick') {
        const ok = await questStore.tickStep(id, body.stepKey, body.note, now());
        return json(200, { ok: !!ok });
      }
      if (op === 'attest') {
        const r = await questStore.attest(id, { agentId: body.agentId, runId: body.runId, evidence: body.evidence }, now());
        if (!r || !r.ok) return json(200, { ok: false, error: (r && r.error) || 'could not attest completion' });
        return json(200, { ok: true });
      }
      return json(400, { ok: false, error: 'unknown op' });
    } catch (e) { return json(500, { ok: false, error: 'could not update that quest' }); }
  }

  async function handleQuestsConfirm(req, res) {
    const json = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
    let body; try { body = JSON.parse(await readBody(req, 4096)) || {}; } catch (e) { return json(400, { ok: false, error: 'bad request' }); }
    const id = String(body.id || '');
    if (!id) return json(400, { ok: false, error: 'which quest?' });
    const ok = body.ok === true || body.ok === 'true';
    let did; try { did = await questStore.confirmAttest(id, ok, body.note, now()); } catch (e) { return json(500, { ok: false, error: 'could not record that verdict' }); }
    if (did && ok) await completeQuestRecommendationIds([id]);
    if (did) { try { questRefreshTick({ immediate: questRefreshOpenCount() === 0 }); } catch (e) { failNote('quests.confirm.tick', e); } }
    json(200, { ok: !!did });
  }

  async function handleQuestsDismiss(req, res) {
    const json = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
    let body; try { body = JSON.parse(await readBody(req, 4096)) || {}; } catch (e) { return json(400, { ok: false, error: 'bad request' }); }
    const id = String(body.id || '');
    if (!id) return json(400, { ok: false, error: 'which quest?' });
    const why = QUEST_DISMISS_REASONS.indexOf(String(body.reason || '')) >= 0 ? String(body.reason) : null;
    let did; try { did = await questStore.dismiss(id, now(), why); } catch (e) { return json(500, { ok: false, error: 'could not dismiss that quest' }); }
    const ledgerReason = why === 'wrong_direction' ? 'wrong_thing' : why === 'already_done' ? 'already_done' : why === 'too_big' ? 'unspecified' : String(body.reason || 'wrong_thing');
    if (did) await recommendationLedger.verdict('quest:' + id, 'declined', ledgerReason, now()).catch(swallow('recledger.verdict', null));
    if (did) await advanceGoalFromQuests();
    if (did) { try { questRefreshTick({ immediate: questRefreshOpenCount() === 0 }); } catch (e) { failNote('quests.dismiss.tick', e); } }
    json(200, { ok: !!did });
  }

  async function handleQuestsDisposition(req, res) {
    const json = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
    let body; try { body = JSON.parse(await readBody(req, 4096)) || {}; } catch (_) { return json(400, { ok: false, error: 'bad request' }); }
    try {
      const result = await questStore.setDisposition(body.id, body, now());
      if (result.ok) questRefreshTick();
      return json(result.ok ? 200 : 400, result);
    } catch (_) { return json(500, { ok: false, error: 'could not save quest feedback' }); }
  }

  async function handleQuestsReport(req, res) {
    const json = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
    let body; try { body = JSON.parse(await readBody(req, 4096)) || {}; } catch (_) { return json(400, { ok: false, error: 'bad request' }); }
    try {
      const result = await questStore.reportCompletion(body.id, body.evidence, now());
      if (result.ok) { await completeQuestRecommendationIds([String(body.id)]); questRefreshTick({ immediate: questRefreshOpenCount() === 0 }); }
      return json(result.ok ? 200 : 400, result);
    } catch (_) { return json(500, { ok: false, error: 'could not save your completion report' }); }
  }

  async function handleQuestsRefreshRun(req, res) {
    const json = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
    try { await readBody(req, 4096); } catch (e) { failNote('quests.refresh.body', e); }
    if (envQuestRefreshFlag() === '0') return json(200, { ok: false, started: false, error: 'quest refresh is disabled (SKYNET_QUEST_REFRESH=0)' });
    if (getQuestRefreshingNow()) return json(200, { ok: false, started: false, error: 'a refresh cycle is already running' });
    setQuestRefreshState(QuestRefresh.stampCycle(getQuestRefreshState(), { now: now(), contextKey: questContextKey() }));
    persistQuestRefresh();
    setQuestRefreshingNow(true);
    runQuestRefreshCycle('manual').catch(swallow('aux.questrefresh.envelope')).finally(() => { setQuestRefreshingNow(false); });
    json(200, { ok: true, started: true });
  }

  function handleQuestsRefreshStatus(req, res) {
    const s = QuestRefresh.normalize(getQuestRefreshState());
    const d = QuestRefresh.decide(s, { now: now(), openCount: questRefreshOpenCount(), contextKey: questContextKey() });
    const eff = QuestRefresh.effectiveNorthStar(s);
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({
      ok: true,
      enabled: envQuestRefreshFlag() !== '0',
      northStar: eff,
      northStarProposed: !!s.proposedNorthStar,
      pendingQuestCount: s.pendingQuests.length,
      pendingTitles: s.pendingQuests.map(q => q.title),
      lastCycleAt: s.lastCycleAt,
      dueAt: s.lastCycleAt + QuestRefresh.REFRESH_EVERY_MS,
      due: d.fire, why: d.why, binding: d.binding,
      inFlight: getQuestRefreshingNow(),
      openCount: questRefreshOpenCount(),
      paused: QuestRefresh.paused(s),
      ledger: s.ledger.slice(-20)
    }));
  }

  async function handleQuestsRefreshNorthStar(req, res) {
    const json = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
    let body; try { body = JSON.parse(await readBody(req, 4096)) || {}; } catch (e) { return json(400, { ok: false, error: 'bad request' }); }
    const decision = String(body.decision || '');
    if (decision !== 'confirm' && decision !== 'decline') return json(400, { ok: false, error: 'decision must be confirm or decline' });
    const before = QuestRefresh.normalize(getQuestRefreshState());
    const had = !!before.proposedNorthStar;
    const staged = QuestRefresh.pendingQuests(before);
    let next = (decision === 'confirm')
      ? QuestRefresh.confirmNorthStar(getQuestRefreshState(), { now: now() })
      : QuestRefresh.declineNorthStar(getQuestRefreshState(), { now: now() });
    if (decision === 'confirm') next = QuestRefresh.clearPendingQuests(next);
    setQuestRefreshState(next);
    persistQuestRefresh();
    let minted = 0;
    if (had && decision === 'confirm' && staged.length) minted = await mintQuestRecommendations(staged, 'confirmed-direction');
    if (had) {
      const decided = await recommendationLedger.verdictTarget('northstar', 'pending', decision === 'confirm' ? 'completed' : 'declined', decision === 'confirm' ? 'completed' : 'wrong_thing', now()).catch(swallow('recledger.verdict', null));
      if (decided) await recommendationLedger.outcome(decided.id, { adopted: decision === 'confirm' }, now()).catch(swallow('recledger.outcome'));
    }
    const s = QuestRefresh.normalize(getQuestRefreshState());
    json(200, { ok: true, applied: had, decision, minted, northStar: QuestRefresh.effectiveNorthStar(s), northStarProposed: !!s.proposedNorthStar });
  }

  return {
    routes: [
      { m: 'GET', qsplit: '/api/quests', h: handleQuestsList },
      { m: 'POST', exact: '/api/quests/mint', h: handleQuestsMint },
      { m: 'POST', exact: '/api/quests/update', h: handleQuestsUpdate },
      { m: 'POST', exact: '/api/quests/confirm', h: handleQuestsConfirm },
      { m: 'POST', exact: '/api/quests/dismiss', h: handleQuestsDismiss },
      { m: 'POST', exact: '/api/quests/disposition', h: handleQuestsDisposition },
      { m: 'POST', exact: '/api/quests/report', h: handleQuestsReport },
      { m: 'GET', qsplit: '/api/quests/refresh', h: handleQuestsRefreshStatus },
      { m: 'POST', exact: '/api/quests/refresh/run', h: handleQuestsRefreshRun },
      { m: 'POST', exact: '/api/quests/refresh/northstar', h: handleQuestsRefreshNorthStar }
    ]
  };
}

module.exports = { makeQuestsRoutes };
