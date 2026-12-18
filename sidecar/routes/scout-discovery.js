/* sidecar/routes/scout-discovery.js — Scout, Environment Discovery, Recommendations,
   Workflow Takeovers, and Personalization routes. */
'use strict';

function makeScoutDiscoveryRoutes(deps) {
  const {
    now, readBody, respondJson, failNote, swallow,
    Scout, Interests, commanderPosture, personalizationStore, recommendationLedger,
    scoutSweep, getScoutState, setScoutState, persistScout,
    getInterestsState, setInterestsState, persistInterests,
    Discovery, DiscoveryDocuments, documentDiscovery, isDocumentSourceAuthorized, isBlessedRoot,
    blessedRoots, activeDocumentSource, getDocumentSourceRevision, bumpDocumentSourceRevision,
    getDiscoveryState, setDiscoveryState, pruneDocumentFindings, persistDiscovery, writeDiscovery,
    getDiscoveringNow, setDiscoveringNow, runDiscoveryCycle, envDiscoveryFlag,
    RecommendationEval, workflowTakeoverCandidates, workflowTakeoverStore,
    studyDeclinedByAgent, persistStudyState, nightshiftPreferenceWeights, resetNightshiftLearn
  } = deps;

  function handleScoutGet(req, res) {
    scoutSweep();
    const ts = now();
    const scoutState = getScoutState();
    const interestsState = getInterestsState();
    const gate = Scout.decide(scoutState, { now: ts, warm: Interests.warm(interestsState, ts, { trustedOnly: true }), dossierWarm: commanderPosture.ready() });
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({
      warm: Interests.warm(interestsState, ts, { trustedOnly: true }),
      gate: { fire: gate.fire, binding: gate.binding, kind: gate.kind, runsSinceMint: scoutState.runsSinceMint, mintEveryRuns: Scout.MINT_EVERY_RUNS },
      interests: Interests.summary(interestsState, { trustedOnly: true, now: ts, limit: 10 }),
      staged: scoutState.staged,
      ledger: scoutState.ledger.slice(-20),
      usage: scoutState.usage,
      personalizationEnabled: personalizationStore.read().enabled,
      preferenceModel: personalizationStore.read().enabled ? recommendationLedger.summary() : null
    }));
  }

  async function handleScoutTelemetry(req, res) {
    let body; try { body = JSON.parse(await readBody(req, 1 << 14)) || {}; } catch (e) { res.writeHead(400); return res.end('bad json'); }
    const json = (code, obj) => respondJson(res, code, obj);
    if (!personalizationStore.read().enabled) return json(200, { ok: true, stored: false, reason: 'personalization-paused' });
    const id = String(body.id || '').slice(0, 60);
    if (body.kind === 'recipe.launch' && id) {
      setScoutState(Scout.noteLaunch(getScoutState(), { id, name: body.name }, { now: now() }));
    } else if (body.kind === 'recipe.rated' && id) {
      const verdict = String(body.verdict || '');
      if (['great', 'ok', 'miss'].indexOf(verdict) === -1) return json(400, { ok: false, error: 'verdict must be great|ok|miss' });
      setScoutState(Scout.noteRated(getScoutState(), { id, verdict }, { now: now() }));
    } else {
      return json(400, { ok: false, error: 'kind must be recipe.launch or recipe.rated with an id' });
    }
    persistScout();
    json(200, { ok: true });
  }

  async function handleScoutContext(req, res) {
    let body; try { body = JSON.parse(await readBody(req, 1 << 18)) || {}; } catch (e) { res.writeHead(400); return res.end('bad json'); }
    if (!personalizationStore.read().enabled) {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      return res.end(JSON.stringify({ ok: true, stored: false, reason: 'personalization-paused' }));
    }
    setScoutState(Scout.setContext(getScoutState(), body, { now: now() }));
    persistScout();
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ ok: true }));
  }

  async function handleScoutDecide(req, res) {
    let body; try { body = JSON.parse(await readBody(req, 1 << 16)) || {}; } catch (e) { res.writeHead(400); return res.end('bad json'); }
    const id = String(body.id || '');
    const decision = body.decision === 'accept' ? 'accept' : (body.decision === 'dismiss' ? 'dismiss' : '');
    const scoutState = getScoutState();
    const item = scoutState.staged.find(it => it.id === id) || null;
    const json = (code, obj) => respondJson(res, code, obj);
    if (!decision) return json(400, { ok: false, error: 'decision must be accept|dismiss' });
    if (!item) return json(200, { ok: false, error: 'unknown id' });
    let next = decision === 'accept' ? Scout.accept(scoutState, id, { now: now() }) : Scout.dismiss(scoutState, id, { now: now() });
    next = Scout.note(next, { kind: item.kind, outcome: decision === 'accept' ? 'accepted' : 'dismissed', reason: 'commander verdict', title: (item.draft && item.draft.name) || '' }, { now: now() });
    setScoutState(next);
    await recommendationLedger.verdict('scout:' + id, decision === 'accept' ? 'accepted' : 'declined', decision === 'accept' ? 'accepted' : String(body.reason || 'not_relevant'), now()).catch(swallow('recledger.verdict', null));
    persistScout();
    json(200, { ok: true, item });
  }

  function handleDiscoveryGet(req, res) {
    let discoveryState = getDiscoveryState();
    const preSweepStaged = discoveryState.staged.length;
    discoveryState = Discovery.sweep(discoveryState, now());
    setDiscoveryState(discoveryState);
    pruneDocumentFindings();
    discoveryState = getDiscoveryState();
    if (discoveryState.staged.length !== preSweepStaged) persistDiscovery();
    let roots = [];
    try { roots = blessedRoots(); } catch (e) { failNote('discovery.blessedRoots', e); roots = []; }
    const d = Discovery.decide(discoveryState, { now: now(), roots });
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({
      ok: true,
      enabled: envDiscoveryFlag() !== '0' && personalizationStore.read().enabled,
      personalizationEnabled: personalizationStore.read().enabled,
      rootsBlessed: roots.length,
      sources: discoveryState.sources.map(s => ({ ...s, available: isDocumentSourceAuthorized(s.root) })),
      binding: d.fire ? 'due' : d.binding,
      staged: discoveryState.staged,
      ledger: discoveryState.ledger.slice(-20),
      lastCycleAt: discoveryState.lastCycleAt
    }));
  }

  async function handleDiscoveryDecide(req, res) {
    let body; try { body = JSON.parse(await readBody(req, 1 << 14)) || {}; } catch (e) { res.writeHead(400); return res.end('bad json'); }
    const json = (code, obj) => respondJson(res, code, obj);
    const id = String(body.id || '');
    const decision = ['validate', 'accept', 'dismiss'].includes(body.decision) ? body.decision : '';
    if (!decision) return json(400, { ok: false, error: 'decision must be validate|accept|dismiss' });
    let discoveryState = getDiscoveryState();
    const item = discoveryState.staged.find(f => f.id === id) || null;
    if (!item) return json(200, { ok: false, error: 'unknown id' });
    if (decision === 'validate' && (item.at < now() - Discovery.FINDING_TTL_MS || !personalizationStore.read().enabled)) return json(409, { ok: false, error: 'finding expired or discovery paused; scan again' });
    if (decision === 'validate' && item.kind !== 'client-update' && !isBlessedRoot(item.root)) return json(409, { ok: false, error: 'project permission revoked; approve and scan again' });
    if (item.kind === 'client-update' && decision !== 'dismiss') {
      const source = activeDocumentSource();
      const revision = getDocumentSourceRevision();
      if (!source || source.root !== item.root || !personalizationStore.read().enabled) return json(409, { ok: false, error: 'source paused or revoked; scan again after enabling it' });
      const fresh = await documentDiscovery.scan(source, now());
      discoveryState = getDiscoveryState();
      if (revision !== getDocumentSourceRevision() || !activeDocumentSource() || !personalizationStore.read().enabled || !fresh.ok || !fresh.findings.some(f => f.fingerprint === item.fingerprint) || !discoveryState.staged.some(f => f.id === id)) {
        if (decision !== 'validate') {
          discoveryState.staged = discoveryState.staged.filter(f => f.id !== id);
          persistDiscovery();
        }
        return json(409, { ok: false, error: 'source evidence changed; scan again before starting this work' });
      }
    }
    if (decision === 'validate') return json(200, { ok: true, validated: true, item });
    discoveryState = getDiscoveryState();
    setDiscoveryState(decision === 'accept' ? Discovery.accept(discoveryState, id, { now: now() }) : Discovery.dismiss(discoveryState, id, { now: now() }));
    // Before 0.17 a clipped ledger id could name another finding in the same project.
    // Only update a legacy impression if its stored target, kind and citation agree.
    let ledgerId = Discovery.recommendationId(item);
    if (item.kind !== 'client-update' && item.fingerprint.length > 100) {
      const rows = recommendationLedger.read().entries;
      const legacyId = 'discovery:' + item.fingerprint.slice(0, 100);
      if (!rows.some(e => e.id === ledgerId) && rows.some(e => e.surface === 'discovery' && e.id === legacyId && e.kind === item.kind &&
          e.target === item.root.slice(0, 240) && e.evidence.some(v => v.quote === item.quote.slice(0, 280)))) ledgerId = legacyId;
    }
    await recommendationLedger.verdict(ledgerId,
      decision === 'accept' ? 'accepted' : 'declined',
      decision === 'accept' ? 'accepted' : String(body.reason || 'not_relevant'), now()).catch(swallow('recledger.verdict', null));
    persistDiscovery();
    json(200, { ok: true, item });
  }

  function handleDiscoverySourcesGet(req, res) {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({
      ok: true,
      sources: getDiscoveryState().sources.map(s => ({ ...s, available: isDocumentSourceAuthorized(s.root) })),
      approvedRoots: blessedRoots(),
      policy: DiscoveryDocuments.POLICY
    }));
  }

  async function handleDiscoverySourcesPost(req, res) {
    const json = (code, body) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(body)); };
    let body;
    try { body = JSON.parse(await readBody(req, 1 << 14)); } catch (_) { return json(400, { ok: false, error: 'bad json' }); }
    if (!body || typeof body !== 'object') return json(400, { ok: false, error: 'source settings required' });
    const discoveryState = getDiscoveryState();
    let sources;
    if (body.remove === true) sources = [];
    else if (body.enabled === false && !body.root) sources = discoveryState.sources.map(s => ({ ...s, enabled: false, status: 'paused' }));
    else {
      if (body.enabled !== true && body.enabled !== false) return json(400, { ok: false, error: 'enabled must be true or false' });
      let root;
      try { root = await documentDiscovery.canonicalRoot(body.root); } catch (e) { return json(400, { ok: false, error: e.message }); }
      sources = [{ id: 'client-update', kind: 'client-update', root, enabled: body.enabled, lookbackDays: 7, lastScanAt: 0, status: body.enabled ? 'not-scanned' : 'paused' }];
    }
    const next = Discovery.normalize({ ...discoveryState, sources });
    next.staged = next.staged.filter(f => f.kind !== 'client-update');
    try { writeDiscovery(next); } catch (_) { return json(500, { ok: false, error: 'could not persist source settings' }); }
    setDiscoveryState(next);
    bumpDocumentSourceRevision();
    return json(200, { ok: true, sources: next.sources, grantsChanged: false });
  }

  async function handleDiscoveryScan(req, res) {
    const json = (code, obj) => respondJson(res, code, obj);
    if (envDiscoveryFlag() === '0') return json(200, { ok: false, reason: 'disabled' });
    if (!personalizationStore.read().enabled) return json(200, { ok: false, reason: 'personalization-paused' });
    if (getDiscoveringNow()) return json(200, { ok: false, reason: 'busy' });
    setDiscoveringNow(true);
    try {
      const out = await runDiscoveryCycle({ force: true });
      json(200, out);
    } catch (e) {
      failNote('discovery.scan', e);
      json(200, { ok: false, reason: 'cycle failed' });
    } finally { setDiscoveringNow(false); }
  }

  function handleRecommendationsEval(req, res) {
    const json = (code, obj) => respondJson(res, code, obj);
    try {
      const u = new URL(req.url, 'http://127.0.0.1');
      const surface = String(u.searchParams.get('surface') || '').slice(0, 40);
      const rows = recommendationLedger.read();
      json(200, { ok: true, evaluation: RecommendationEval.evaluate(rows, Object.assign({ now: now() }, surface ? { surface } : {})) });
    } catch (e) { json(200, { ok: false, error: (e && e.message) || 'recommendation eval failed' }); }
  }

  async function handleWorkflowTakeovers(req, res) {
    const json = (code, body) => respondJson(res, code, body);
    try {
      if (req.method === 'GET') return json(200, { ok: true, candidates: workflowTakeoverCandidates(false) });
      const body = JSON.parse(await readBody(req, 4096, res));
      if (!body || !['shown', 'defer', 'never', 'review'].includes(body.action)) return json(400, { ok: false, error: 'invalid workflow decision' });
      const c = workflowTakeoverCandidates(body.action !== 'shown').find(x => x.id === body.id);
      if (!c) return json(409, { ok: false, error: 'This workflow is no longer available. Refresh before setting it up.' });
      await workflowTakeoverStore.decide(c.id, body.action, now(), c.core);
      return json(200, { ok: true, candidate: body.action === 'review' ? c : undefined });
    } catch (e) {
      if (!res.headersSent) json(400, { ok: false, error: 'Could not read or save the workflow offer.' });
    }
  }

  function handleRecommendationsGet(req, res) {
    const json = (code, obj) => respondJson(res, code, obj);
    try {
      try { recommendationLedger.sweep(now()).catch(swallow('recledger.sweep')); } catch (e) { failNote('recledger.sweep.sync', e); }
      const u = new URL(req.url, 'http://127.0.0.1');
      const surface = String(u.searchParams.get('surface') || '').slice(0, 40);
      const state = String(u.searchParams.get('state') || '').slice(0, 20);
      const limit = Math.max(1, Math.min(250, Number(u.searchParams.get('limit')) || 100));
      const learning = personalizationStore.read().enabled;
      json(200, { entries: recommendationLedger.list({ surface: surface || undefined, state: state || undefined, limit }), metrics: recommendationLedger.summary({ surface: surface || undefined }), model: learning ? recommendationLedger.summary() : null, learningEnabled: learning });
    } catch (_) { json(200, { entries: [], metrics: recommendationLedger.summary() }); }
  }

  async function handleRecommendationsPost(req, res) {
    const json = (code, obj) => respondJson(res, code, obj);
    let body; try { body = JSON.parse(await readBody(req, 1 << 18, res)) || {}; } catch (_) { if (!res.headersSent) json(400, { error: 'bad json' }); return; }
    try {
      if (body.outcome && body.id) {
        const entry = await recommendationLedger.outcome(body.id, body.outcome, now());
        return json(200, { ok: !!entry, entry });
      }
      if (body.state || body.verdict) {
        const state = String(body.state || body.verdict || '');
        const entry = body.id
          ? await recommendationLedger.verdict(body.id, state, String(body.reason || ''), now())
          : await recommendationLedger.verdictTarget(String(body.surface || ''), String(body.target || ''), state, String(body.reason || ''), now());
        return json(200, { ok: !!entry, entry });
      }
      const entry = await recommendationLedger.record(body, now());
      return json(entry ? 200 : 400, entry ? { ok: true, entry } : { ok: false, reason: 'id and title required' });
    } catch (e) { return json(200, { ok: false, error: (e && e.message) || 'recommendation ledger failed' }); }
  }

  function personalizationInventory() {
    let topics = 0, scoutDrafts = 0, recommendations = 0, studyDeclines = 0, nightTraits = 0;
    try { const st = getInterestsState(); topics = Object.keys((st && st.topics) || {}).length; } catch (e) { failNote('personalization.inv.topics', e); }
    try { scoutDrafts = (getScoutState().staged || []).length; } catch (e) { failNote('personalization.inv.scout', e); }
    try { recommendations = recommendationLedger.read().entries.length; } catch (e) { failNote('personalization.inv.rec', e); }
    try { for (const v of studyDeclinedByAgent.values()) studyDeclines += Array.isArray(v) ? v.length : 0; } catch (e) { failNote('personalization.inv.study', e); }
    try { nightTraits = Object.keys(nightshiftPreferenceWeights()).length; } catch (e) { failNote('personalization.inv.night', e); }
    return { topics, scoutDrafts, recommendations, studyDeclines, nightTraits };
  }

  async function handlePersonalization(req, res) {
    const json = (code, obj) => respondJson(res, code, obj);
    if (req.method === 'GET') {
      const s = personalizationStore.read();
      return json(200, { ok: true, enabled: s.enabled, revision: s.revision, updatedAt: s.updatedAt, inventory: personalizationInventory(),
        disclosure: 'Derived summaries stay local except when a configured model is asked to draft a recommendation; explicit dossier, goals, threads, and projects are separate Commander records.' });
    }
    if (req.method === 'POST') {
      let body; try { body = JSON.parse(await readBody(req, 4096, res)) || {}; } catch (_) { if (!res.headersSent) json(400, { ok: false, error: 'bad json' }); return; }
      if (typeof body.enabled !== 'boolean') return json(400, { ok: false, error: 'enabled must be boolean' });
      const s = await personalizationStore.setEnabled(body.enabled, now());
      return json(200, { ok: true, enabled: s.enabled, revision: s.revision, inventory: personalizationInventory() });
    }
    if (req.method === 'DELETE') {
      setInterestsState(Interests.fresh(now())); persistInterests();
      setScoutState(Scout.fresh(now())); persistScout();
      resetNightshiftLearn();
      studyDeclinedByAgent.clear(); persistStudyState();
      await recommendationLedger.clear();
      await workflowTakeoverStore.forget(now());
      const s = await personalizationStore.markForgotten(now());
      return json(200, { ok: true, enabled: s.enabled, revision: s.revision, inventory: personalizationInventory(),
        preserved: ['commander dossier', 'explicit goals', 'open threads', 'projects', 'task history'] });
    }
    return json(405, { ok: false, error: 'method not allowed' });
  }

  return {
    routes: [
      { m: 'GET', exact: '/api/scout', h: handleScoutGet },
      { m: 'POST', exact: '/api/scout/context', h: handleScoutContext },
      { m: 'POST', exact: '/api/scout/decide', h: handleScoutDecide },
      { m: 'POST', exact: '/api/scout/telemetry', h: handleScoutTelemetry },
      { m: 'GET', exact: '/api/discovery', h: handleDiscoveryGet },
      { m: 'GET', exact: '/api/discovery/sources', h: handleDiscoverySourcesGet },
      { m: 'POST', exact: '/api/discovery/sources', h: handleDiscoverySourcesPost },
      { m: 'POST', exact: '/api/discovery/decide', h: handleDiscoveryDecide },
      { m: 'POST', exact: '/api/discovery/scan', h: handleDiscoveryScan },
      { m: 'GET', qsplit: '/api/recommendations/eval', h: handleRecommendationsEval },
      { m: ['GET', 'POST'], qsplit: '/api/workflow-takeovers', h: handleWorkflowTakeovers },
      { m: 'GET', qsplit: '/api/recommendations', h: handleRecommendationsGet },
      { m: 'POST', exact: '/api/recommendations', h: handleRecommendationsPost },
      { m: ['GET', 'POST', 'DELETE'], exact: '/api/personalization', h: handlePersonalization }
    ]
  };
}

module.exports = { makeScoutDiscoveryRoutes };
