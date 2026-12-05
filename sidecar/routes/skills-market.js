/* sidecar/routes/skills-market.js — skills catalog, Skill Market, community maps, skill exchange,
   agent-owned skills, skill guard approvals, and candidate evaluation/promotion routes. */
'use strict';

const MARKET_REF_EXT = /\.(?:md|txt|json|ya?ml|csv)$/i;

function makeSkillsMarketRoutes(deps) {
  const {
    now, newUuid, readBody, readJsonBody, respondJson, readRouteFailure, refuseBadAgentId, failNote, chanEmit,
    skillsCatalog, skillLibrary, SKILL_LIBRARY, skillPrefs, skillMarket, communityMaps, skillStore, skillGate,
    makeSkillGate, skillGuard, FileBytes, PromptScrub, skillExchange, skillRegistry, skillMetrics,
    getSkillRegistrySources, saveSkillRegistrySources, goldensFor, getGoldensByKey, evaluationSuiteMetadata,
    getSkillApprovals, persistSkillApprovals, supersedeSkillApproval, dropRestampedSkillApprovals,
    skillEvaluationIo, getSkillEvaluationData, sampleRunConfigFor, SkillEvaluation, evaluationRunnerIdentity,
    isBlessedRoot, verifySkillPromotion, skillEvaluationsNow, normalizeProvider, billing, getEffectiveCaps,
    MANAGED_PER_RUN_DEFAULT, budgetCaps, evaluationSuitesFor, SkillEvaluationRunner, getStationOneShots,
    makeEvaluationAccounting, ledger, budget, providerForRunConfig, resolveReasoningEffort, makeCostEngine,
    governor, evaluationServiceFor
  } = deps;

  function serveSkills(req, res) {
    const json = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
    try {
      const u = new URL(req.url, 'http://127.0.0.1');
      const placedTypes = String(u.searchParams.get('placed') || '').split(',').map(s => s.trim()).filter(Boolean);
      json(200, { skills: skillsCatalog.catalog(skillLibrary(), { overrides: skillPrefs.overrides(), placedTypes }) });
    } catch (e) { json(500, readRouteFailure('skills', e)); }
  }

  async function serveSkillMarket(req, res) {
    const json = (code, obj) => respondJson(res, code, obj);
    try {
      const u = new URL(req.url, 'http://127.0.0.1');
      const placedTypes = String(u.searchParams.get('placed') || '').split(',').map(s => s.trim()).filter(Boolean);
      const out = await skillMarket.listing({ refresh: u.searchParams.get('refresh') === '1', bundled: SKILL_LIBRARY, placedTypes });
      json(200, Object.assign({ ok: true }, out));
    } catch (e) { json(200, { ok: false, error: (e && e.message) || 'could not reach the skill market' }); }
  }

  async function handleSkillMarketInstall(req, res) {
    const json = (code, obj) => respondJson(res, code, obj);
    const body = await readJsonBody(req, readBody, 1 << 16, res);
    if (body === null) return json(400, { ok: false, error: 'bad json' });
    try {
      const r = await skillMarket.install({ slug: body.slug });
      const keep = r.action === 'update' && skillPrefs.has(r.slug);
      const on = keep ? { ok: true, enabled: skillPrefs.get(r.slug) !== false } : skillPrefs.set(r.slug, true);
      json(200, Object.assign({}, r, { enabled: !!(on && on.ok && on.enabled) }));
    } catch (e) { json(400, { ok: false, error: (e && e.message) || 'could not install that skill' }); }
  }

  async function serveCommunityMaps(req, res) {
    try {
      const u = new URL(req.url, 'http://127.0.0.1');
      const c = await communityMaps.catalog({ refresh: u.searchParams.get('refresh') === '1' });
      respondJson(res, 200, c.ok ? { ok: true, serial: c.serial, maps: c.maps, linked: communityMaps.linked() } : Object.assign({ linked: communityMaps.linked() }, c));
    } catch (e) { respondJson(res, 200, { ok: false, linked: communityMaps.linked(), error: (e && e.message) || 'could not reach the community gallery' }); }
  }

  async function serveCommunityMapFile(req, res) {
    const q = new URL(req.url, 'http://127.0.0.1').searchParams;
    try {
      const f = await communityMaps.file(q.get('slug') || '', Number(q.get('v')), q.get('which') === 'still' ? 'still' : 'build');
      res.writeHead(200, { 'Content-Type': f.type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Length': f.bytes.length });
      return res.end(f.bytes);
    } catch (e) { return respondJson(res, 404, { ok: false, error: (e && e.message) || 'that map is not available' }); }
  }

  async function serveCommunityMapsMine(req, res) {
    const r = await communityMaps.mine();
    respondJson(res, 200, r);
  }

  async function handleCommunityMapShare(req, res) {
    const body = await readJsonBody(req, readBody, 7 * 1024 * 1024, res);
    if (body === null) return respondJson(res, 400, { ok: false, error: 'bad json' });
    const r = await communityMaps.share(body);
    respondJson(res, r.ok ? 202 : (r.outcome === 'unknown' ? 504 : (r.status >= 400 && r.status < 600 ? r.status : 502)), r);
  }

  async function handleSkillMarketShare(req, res) {
    const body = await readJsonBody(req, readBody, 1 << 16, res);
    if (body === null) return respondJson(res, 400, { ok: false, error: 'bad json' });
    const agentId = String(body.agentId || 'agent');
    if (refuseBadAgentId(res, agentId)) return;
    const s = skillStore.view(agentId, String(body.id || ''), { includeArchived: true, bump: false });
    if (!s) return respondJson(res, 404, { ok: false, error: 'That skill is not in this agent\'s library.' });
    if (String(s.createdBy || '') === 'community' || s.sourceUrl || s.sourceAuthor) {
      return respondJson(res, 409, { ok: false, outcome: 'refused', error: 'This skill came from ' + (s.sourceAuthor ? String(s.sourceAuthor).slice(0, 60) : 'someone else') + ', so it is theirs to publish. Only skills written on this station can be shared.' });
    }
    const gate = skillGate.annotate([s], { verify: true })[0] || {};
    if (gate.withheld) return respondJson(res, 409, { ok: false, outcome: 'refused', error: 'The skill guard is holding this skill back from the agent, so it can\'t be shared. Edit out what it flagged first.' });
    const files = Array.isArray(s.files) ? s.files : Object.values(s.files || {});
    const refs = [];
    for (const f of files) {
      if (!f || !MARKET_REF_EXT.test(String(f.path || '')) || refs.length >= communityMaps.SKILL_REFS_MAX) continue;
      const content = FileBytes.readableText(f);
      if (content != null) refs.push({ name: PromptScrub.scrubStored(String(f.path).split('/').pop()), content: PromptScrub.scrubStored(content) });
    }
    const setup = String(s.setup || '').trim(), steps = String(s.body || '');
    const skillText = PromptScrub.scrubStored(setup && !steps.includes(setup) ? '## Setup\n\n' + setup + '\n\n' + steps : steps);
    const r = await communityMaps.shareSkill({
      title: PromptScrub.scrubStored(body.title), description: PromptScrub.scrubStored(body.description), category: body.category, license: body.license, credit: body.credit,
      agree: body.agree === true, skillText, refs
    });
    respondJson(res, r.ok ? 202 : (r.outcome === 'unknown' ? 504 : (r.status >= 400 && r.status < 600 ? r.status : 502)), Object.assign({ referencesSent: refs.length, referencesLeftOut: files.length - refs.length }, r));
  }

  async function handleSkillMarketUninstall(req, res) {
    const json = (code, obj) => respondJson(res, code, obj);
    const body = await readJsonBody(req, readBody, 1 << 16, res);
    if (body === null) return json(400, { ok: false, error: 'bad json' });
    try { json(200, skillMarket.uninstall({ slug: body.slug })); }
    catch (e) { json(400, { ok: false, error: (e && e.message) || 'could not remove that skill' }); }
  }

  async function handleSkillToggle(req, res) {
    const json = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
    let body; try { body = JSON.parse(await readBody(req, 1 << 16)) || {}; } catch (e) { return json(400, { error: 'bad json' }); }
    const slug = String(body.slug || '').trim();
    if (!slug) return json(400, { error: 'slug required' });
    const r = skillPrefs.set(slug, !!body.enabled);
    if (!r.ok) return json(400, { error: r.error || 'could not save' });
    json(200, { ok: true, slug: r.slug, enabled: r.enabled });
  }

  async function handleSkillExchangeInspect(req, res) {
    const json = (code, obj) => respondJson(res, code, obj);
    const body = await readJsonBody(req, readBody, 1 << 16, res);
    if (body === null) return json(400, { ok: false, error: 'bad json' });
    try { const preview = await skillExchange.inspect({ url: body.url }); skillMetrics.record('inspect', 'success', { guardAction: preview.guardAction, fileCount: preview.files.length, bytes: preview.packageBytes }); return json(200, { ok: true, preview }); }
    catch (e) { skillMetrics.record('inspect', 'failed', { error: e && e.message }); return json(400, { ok: false, error: (e && e.message) || 'could not inspect that skill' }); }
  }

  async function handleSkillExchangeRegistry(req, res) {
    const json = (code, obj) => respondJson(res, code, obj);
    const body = await readJsonBody(req, readBody, 1 << 16, res); if (body === null) return json(400, { ok: false, error: 'bad json' });
    try { const result = await skillRegistry.search({ url: body.url, query: body.query }); skillMetrics.record('registry', 'success', {}); return json(200, Object.assign({ ok: true }, result)); }
    catch (e) { skillMetrics.record('registry', 'failed', { error: e && e.message }); return json(400, { ok: false, error: (e && e.message) || 'could not search that registry' }); }
  }

  async function handleSkillExchangeDiscover(req, res) {
    const json = (code, obj) => respondJson(res, code, obj);
    const body = await readJsonBody(req, readBody, 1 << 16, res); if (body === null) return json(400, { ok: false, error: 'bad json' });
    try { const result = await skillRegistry.discover({ site: body.site, query: body.query }); skillMetrics.record('discover', 'success', {}); return json(200, Object.assign({ ok: true }, result)); }
    catch (e) { skillMetrics.record('discover', 'failed', { error: e && e.message }); return json(400, { ok: false, error: (e && e.message) || 'could not discover that site registry' }); }
  }

  function serveSkillExchangeMetrics(req, res) {
    return respondJson(res, 200, { ok: true, metrics: skillMetrics.summary(skillStore.all()) });
  }

  function serveSkillExchangeRegistries(req, res) {
    return respondJson(res, 200, { ok: true, sources: getSkillRegistrySources().slice() });
  }

  async function handleSkillExchangeRegistries(req, res) {
    const json = (code, obj) => respondJson(res, code, obj);
    const body = await readJsonBody(req, readBody, 1 << 16, res); if (body === null) return json(400, { ok: false, error: 'bad json' });
    const action = String(body.action || 'add').toLowerCase();
    let url; try { url = new URL(String(body.url || '')); } catch (_) { return json(400, { ok: false, error: 'enter a public HTTPS registry URL' }); }
    if (url.protocol !== 'https:' || url.username || url.password) return json(400, { ok: false, error: 'skill registries must use public HTTPS' });
    url.hash = ''; const href = url.href;
    let next = getSkillRegistrySources().slice();
    if (action === 'remove') next = next.filter(s => s.url !== href);
    else if (!next.some(s => s.url === href)) {
      if (next.length >= 20) return json(400, { ok: false, error: 'registry source limit reached' });
      next.push({ url: href, label: String(body.label || url.hostname).trim().slice(0, 80), trust: 'community', addedAt: now() });
    }
    try { return json(200, { ok: true, sources: saveSkillRegistrySources(next) }); }
    catch (e) { return json(500, { ok: false, error: (e && e.message) || 'could not save registry sources' }); }
  }

  async function handleSkillExchangeImport(req, res) {
    const json = (code, obj) => respondJson(res, code, obj);
    const body = await readJsonBody(req, readBody, 2 << 20, res);
    if (body === null) return json(400, { ok: false, error: 'bad json' });
    try { const preview = await skillExchange.inspectEnvelope({ envelope: body.envelope }); skillMetrics.record('import', 'success', { guardAction: preview.guardAction, fileCount: preview.files.length, bytes: preview.packageBytes }); return json(200, { ok: true, preview }); }
    catch (e) { skillMetrics.record('import', 'failed', { error: e && e.message }); return json(400, { ok: false, error: (e && e.message) || 'could not inspect that package' }); }
  }

  async function handleSkillExchangeInstall(req, res) {
    const json = (code, obj) => respondJson(res, code, obj);
    const body = await readJsonBody(req, readBody, 1 << 16, res);
    if (body === null) return json(400, { ok: false, error: 'bad json' });
    const agentId = String(body.agentId || 'agent');
    if (refuseBadAgentId(res, agentId)) return;
    try {
      const result = skillExchange.install({ agentId, inspectionId: body.inspectionId, sourceDigest: body.sourceDigest });
      const live = skillStore.view(agentId, result.skill.id, { includeArchived: true, bump: false }) || result.skill;
      result.skill = skillGate.annotate([live], { verify: true })[0];
      skillMetrics.record(result.action === 'update' ? 'update' : 'install', 'success', { guardAction: result.guardAction, fileCount: result.skill.packageFileCount, bytes: result.skill.packageBytes });
      chanEmit('deliverable', { id: result.skill.id, agentId, kind: 'skill', title: result.skill.name });
      return json(200, result);
    } catch (e) { skillMetrics.record('install', 'failed', { error: e && e.message }); return json(400, { ok: false, error: (e && e.message) || 'could not install that skill' }); }
  }

  async function handleSkillExchangeCheck(req, res) {
    const json = (code, obj) => respondJson(res, code, obj);
    const body = await readJsonBody(req, readBody, 1 << 16, res);
    if (body === null) return json(400, { ok: false, error: 'bad json' });
    const agentId = String(body.agentId || 'agent');
    if (refuseBadAgentId(res, agentId)) return;
    try { const preview = await skillExchange.check({ agentId, id: body.id }); skillMetrics.record('check', 'success', {}); return json(200, { ok: true, preview }); }
    catch (e) { skillMetrics.record('check', 'failed', { error: e && e.message }); return json(400, { ok: false, error: (e && e.message) || 'could not check for updates' }); }
  }

  async function handleSkillExchangeExport(req, res) {
    const json = (code, obj) => respondJson(res, code, obj);
    const body = await readJsonBody(req, readBody, 1 << 16, res); if (body === null) return json(400, { ok: false, error: 'bad json' });
    const agentId = String(body.agentId || 'agent'); if (refuseBadAgentId(res, agentId)) return;
    try { const result = skillExchange.exportPackage({ agentId, id: body.id }); skillMetrics.record('export', 'success', {}); return json(200, Object.assign({ ok: true }, result)); }
    catch (e) { skillMetrics.record('export', 'failed', { error: e && e.message }); return json(400, { ok: false, error: (e && e.message) || 'could not export that skill' }); }
  }

  async function handleSkillExchangePublishHandoff(req, res) {
    const json = (code, obj) => respondJson(res, code, obj);
    const body = await readJsonBody(req, readBody, 1 << 16, res); if (body === null) return json(400, { ok: false, error: 'bad json' });
    const agentId = String(body.agentId || 'agent'); if (refuseBadAgentId(res, agentId)) return;
    try { return json(200, { ok: true, handoff: skillExchange.publishHandoff({ agentId, id: body.id }) }); }
    catch (e) { return json(400, { ok: false, error: (e && e.message) || 'could not prepare a publish handoff' }); }
  }

  async function handleSkillExchangeGenerations(req, res) {
    const json = (code, obj) => respondJson(res, code, obj);
    const body = await readJsonBody(req, readBody, 1 << 16, res); if (body === null) return json(400, { ok: false, error: 'bad json' });
    const agentId = String(body.agentId || 'agent'); if (refuseBadAgentId(res, agentId)) return;
    try { return json(200, Object.assign({ ok: true }, skillExchange.generations({ agentId, id: body.id }))); }
    catch (e) { return json(400, { ok: false, error: (e && e.message) || 'could not list skill generations' }); }
  }

  async function handleSkillExchangeRollback(req, res) {
    const json = (code, obj) => respondJson(res, code, obj);
    const body = await readJsonBody(req, readBody, 1 << 16, res); if (body === null) return json(400, { ok: false, error: 'bad json' });
    const agentId = String(body.agentId || 'agent'); if (refuseBadAgentId(res, agentId)) return;
    try { const result = skillExchange.rollback({ agentId, id: body.id, digest: body.digest, force: body.force === true }); skillMetrics.record('rollback', 'success', {}); return json(200, result); }
    catch (e) { skillMetrics.record('rollback', 'failed', { error: e && e.message }); return json(400, { ok: false, error: (e && e.message) || 'could not roll back that skill' }); }
  }

  function serveSkillGoldens(req, res) {
    const json = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
    let u; try { u = new URL(req.url, 'http://x'); } catch (_) { return json(400, { error: 'bad url' }); }
    const agentId = String(u.searchParams.get('agent') || 'agent');
    if (refuseBadAgentId(res, agentId)) return;
    const id = String(u.searchParams.get('id') || '').trim();
    if (id) return json(200, { agentId, skillId: id, goldens: goldensFor(agentId, id) });
    const out = {};
    const byKey = getGoldensByKey();
    for (const key of Object.keys(byKey)) { const parts = key.split('\x00'); if (parts[0] === agentId) out[parts[1]] = byKey[key]; }
    return json(200, { agentId, bySkill: out });
  }

  function serveAgentSkills(req, res) {
    const json = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
    const libState = typeof skillStore.loadState === 'function' ? skillStore.loadState() : { ok: true };
    if (!libState.ok) return json(500, { error: 'skill library failed to load', code: 'SKILLS_LOAD_FAILED', detail: libState.error });
    try {
      const u = new URL(req.url, 'http://127.0.0.1');
      const agentId = u.searchParams.get('agent') || 'agent';
      if (refuseBadAgentId(res, agentId)) return;
      const includeArchived = u.searchParams.get('archived') === '1' || u.searchParams.get('state') === 'all';
      const includeBody = u.searchParams.get('body') === '1';
      let skills = skillStore.list(agentId, { includeArchived });
      if (includeBody) skills = skills.map(s => skillStore.view(agentId, s.id, { includeArchived: true, bump: false }) || s);
      skills = skillGate.annotate(skills, { verify: includeBody }).map(s => Object.assign({}, s, { guardDigest: (includeBody && typeof s.body === 'string') ? skillGate.digestOf(s) : skillGate.stampOf(s), goldens: goldensFor(agentId, s.id).length }));
      const candidates = skillStore.candidates(agentId, { includeBody });
      json(200, { ok: true, agentId, skills, candidates, evaluationSuites: evaluationSuiteMetadata(agentId, candidates.map(c => c.skill)), withheld: skills.filter(s => s.withheld).length });
    } catch (e) { json(500, readRouteFailure('agent-skills', e)); }
  }

  async function handleAgentSkillManage(req, res) {
    const json = (code, obj) => { if (res.headersSent) return; res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
    let body; try { body = JSON.parse(await readBody(req, 1 << 20, res)) || {}; } catch (e) { return json(400, { error: 'bad json' }); }
    const agentId = String(body.agentId || 'agent');
    if (refuseBadAgentId(res, agentId)) return;
    const r = skillStore.manage(Object.assign({}, body, { agentId, createdBy: 'user' }));
    if (!r.ok) return json(400, { error: r.error || 'could not update skill' });
    chanEmit('deliverable', { id: r.skill.id, agentId, kind: 'skill', title: r.skill.name });
    json(200, { ok: true, action: r.action, skill: r.skill });
  }

  async function handleAgentSkillAllow(req, res) {
    const json = (code, obj) => { if (res.headersSent) return; res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
    let body; try { body = JSON.parse(await readBody(req, 1 << 16, res)) || {}; } catch (e) { return json(400, { error: 'bad json' }); }
    const agentId = String(body.agentId || 'agent');
    if (refuseBadAgentId(res, agentId)) return;
    const id = String(body.id || body.target || '').trim();
    if (!id) return json(400, { error: 'which skill?' });
    const skill = skillStore.view(agentId, id, { includeArchived: true, bump: false });
    if (!skill) return json(404, { error: 'no such skill' });
    const key = agentId + '\x00' + skill.id;
    const curApprovals = typeof getSkillApprovals === 'function' ? getSkillApprovals() : skillApprovals;
    if (body.allow === false) {
      const next = Object.assign({}, curApprovals); delete next[key];
      for (const candidateKey of Object.keys(next)) if (candidateKey.startsWith(key + '\x00')) delete next[candidateKey];
      try { persistSkillApprovals(next); }
      catch (e) { console.warn('[skills] approval revoke persist failed:', (e && e.message) || e); return json(507, { ok: false, approved: true, error: 'approval change could not be persisted; the existing decision was kept' }); }
      return json(200, { ok: true, approved: false, skill: skillGate.annotate([skill], { verify: true })[0] });
    }
    const decision = skillGate.decide(skill);
    if (decision.action === 'block') return json(400, { error: 'the skill guard blocked this skill outright - it cannot be approved. Edit the skill to remove the flagged content.', findings: decision.categories });
    const digest = typeof skill.body === 'string' ? skillGate.digestOf(skill) : skillGate.stampOf(skill);
    if (body.digest && String(body.digest) !== digest) return json(409, { error: 'skill changed since it was reviewed; read it again' });
    const entry = { digest, stamp: skillGate.stampOf(skill), action: 'allow', at: typeof now === 'function' ? now() : 0, name: skill.name };
    const released = makeSkillGate({ guard: skillGuard, approvals: { get: () => entry } }).verify(skill);
    if (!released.visible) return json(released.action === 'block' ? 400 : 409, { ok: false, approved: false, findings: released.categories,
      error: 'approving would not release this skill to the agent (' + (released.reason || 'held by the skill guard') + '); nothing was saved' });
    const stampless = !String(skill.contentDigest || '');
    if ((released.tampered || stampless) && !body.digest) return json(409, { ok: false, approved: false, error: released.tampered
      ? 'the package on disk changed after it was reviewed - read it in ABILITIES > SKILLS and approve it there; nothing was saved'
      : 'this skill has no recorded digest to approve - read it in ABILITIES > SKILLS and approve it there; nothing was saved' });
    const adopting = !!released.tampered && typeof skillStore.adoptView === 'function';
    if (adopting) {
      let check;
      try { check = skillStore.adoptView({ agentId, target: skill.id, actor: 'user', digest, check: true }); }
      catch (e) { check = { ok: false, error: (e && e.message) || String(e) }; }
      if (!check || !check.ok) return json(409, { ok: false, approved: false,
        error: 'the package on disk cannot become the skill (' + ((check && check.error) || 'refused') + ') - trim it and approve again; nothing was saved' });
    }
    const next = supersedeSkillApproval(curApprovals, key, entry);
    try { persistSkillApprovals(next); }
    catch (e) { console.warn('[skills] approval persist failed:', (e && e.message) || e); return json(507, { ok: false, approved: false, error: 'approval could not be persisted; the skill remains withheld' }); }
    if (adopting) {
      try { const adopted = skillStore.adoptView({ agentId, target: skill.id, actor: 'user', digest }); if (!adopted.ok) failNote('skills.approve.adopt', new Error(adopted.error || 'not adopted')); }
      catch (e) { failNote('skills.approve.adopt', e); }
    }
    const after = skillGate.annotate([skillStore.view(agentId, skill.id, { includeArchived: true, bump: false }) || skill], { verify: true })[0];
    json(200, { ok: true, approved: true, digest, skill: after });
  }

  function learningJson(res, code, value) {
    if (res.headersSent) return;
    res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(value));
  }

  function serveLearningStatus(req, res) {
    const u = new URL(req.url, 'http://localhost'), agentId = String(u.searchParams.get('agent') || 'agent');
    if (refuseBadAgentId(res, agentId)) return;
    const rows = skillEvaluationIo.get('learning:' + agentId) || [];
    const runId = u.searchParams.get('runId');
    learningJson(res, 200, { agentId, receipts: runId ? rows.filter(r => r.runId === runId) : rows });
  }

  function serveSkillCandidates(req, res) {
    try {
      const u = new URL(req.url, 'http://localhost'), agentId = String(u.searchParams.get('agent') || 'agent');
      if (refuseBadAgentId(res, agentId)) return;
      const id = String(u.searchParams.get('candidateId') || u.searchParams.get('id') || '');
      const receipts = skillEvaluationIo.get('skill-evaluation-receipts');
      const runCfg = sampleRunConfigFor(agentId);
      const runnerDigest = (runCfg && runCfg.ok !== false && runCfg.model) ? SkillEvaluation.digestTestSet(evaluationRunnerIdentity(runCfg)) : '';
      const approvable = r => r.status === 'passed' || (r.status === 'insufficient_evidence' && r.allCandidatePassed === true && !(r.regressions || []).length &&
        Array.isArray(r.cases) && r.cases.every(x => x && x.before && x.after && x.before.completed === true && x.after.completed === true));
      const latestFor = c => {
        if (!Array.isArray(receipts) || !c || !runnerDigest) return null;
        let newest = null;
        for (let i = receipts.length - 1; i >= 0; i--) {
          const r = receipts[i];
          if (!r || !r.receiptId || r.candidateDigest !== c.candidateDigest || r.baselineDigest !== c.baseDigest || r.runnerDigest !== runnerDigest) continue;
          if (approvable(r)) return r;
          if (!newest) newest = r;
        }
        return newest;
      };
      if (id) {
        const candidate = skillStore.candidate(agentId, id);
        if (!candidate) return learningJson(res, 404, { ok: false, error: 'no such candidate' });
        return learningJson(res, 200, { ok: true, candidate: Object.assign({}, candidate, { latestEvaluation: latestFor(candidate) }), active: skillStore.view(agentId, candidate.skill.id, { bump: false, includeArchived: true, hydrate: false }), evaluationSuites: evaluationSuiteMetadata(agentId, [candidate.skill]) });
      }
      const candidates = skillStore.candidates(agentId, { includeBody: u.searchParams.get('body') === '1', includeResolved: u.searchParams.get('resolved') === '1' });
      return learningJson(res, 200, { ok: true, agentId, candidates: candidates.map(c => Object.assign({}, c, { latestEvaluation: latestFor(c) })), evaluationSuites: evaluationSuiteMetadata(agentId, candidates.map(c => c.skill)) });
    } catch (e) { return learningJson(res, 500, readRouteFailure('skill-candidates', e)); }
  }

  async function handleSkillCandidateAction(req, res) {
    let body;
    try { body = JSON.parse(await readBody(req, 256 * 1024, res)) || {}; }
    catch (_) { return learningJson(res, 400, { ok: false, error: 'bad json' }); }
    const agentId = String(body.agentId || 'agent');
    if (refuseBadAgentId(res, agentId)) return;
    const action = new URL(req.url, 'http://localhost').pathname.split('/').pop();
    try {
      if (action === 'share') {
        if (body.scope === 'project' && !isBlessedRoot(String(body.projectRoot || ''))) return learningJson(res, 400, { ok: false, error: 'choose a currently trusted project folder' });
        const result = skillStore.share({ agentId, target: body.target || body.id, scope: body.scope, projectRoot: body.projectRoot, actor: 'user' });
        return learningJson(res, result.ok ? 200 : 400, result);
      }
      if (action === 'evaluation-suite') {
        const skill = skillStore.view(agentId, body.skillId, { bump: false, includeArchived: true }) || skillStore.candidates(agentId, { includeBody: true }).map(c => c.skill).find(c => c.id === body.skillId);
        if (!skill) return learningJson(res, 404, { ok: false, error: 'no such owned skill' });
        const suite = SkillEvaluation.validateSuite(Object.assign({}, body.suite, { skillName: skill.name }));
        SkillEvaluation.assertSuiteRunnable(suite, 'provider');
        if (!/^owner:[A-Za-z0-9_-]{1,60}$/.test(suite.id)) return learningJson(res, 400, { ok: false, error: 'custom suite id must start with owner: followed by a short name' });
        const prior = (getSkillEvaluationData().suites || []).filter(s => !(s.agentId === agentId && s.skillId === skill.id && s.suite.id === suite.id));
        if (prior.length >= 40) return learningJson(res, 400, { ok: false, error: 'the station already has 40 custom suites; update an existing one' });
        skillEvaluationIo.set('suites', prior.concat([{ agentId, skillId: skill.id, suite }]));
        return learningJson(res, 200, { ok: true, evaluationSuites: evaluationSuiteMetadata(agentId, [skill]) });
      }
      const candidate = skillStore.candidate(agentId, String(body.candidateId || ''));
      if (!candidate || candidate.status !== 'pending') return learningJson(res, 404, { ok: false, error: 'no pending candidate with that id' });
      if (String(body.candidateDigest || '') !== candidate.candidateDigest) return learningJson(res, 409, { ok: false, error: 'candidate changed; read its current revision' });
      if (action === 'reject-candidate') {
        const result = skillStore.rejectCandidate({ agentId, candidateId: candidate.candidateId, candidateDigest: candidate.candidateDigest });
        return learningJson(res, result.ok ? 200 : 409, result);
      }
      const guard = skillGate.verify(candidate.skill);
      if (guard.action === 'block') return learningJson(res, 400, { ok: false, error: 'the skill guard blocks this revision; edit the flagged content first' });
      if (action === 'approve-candidate') {
        const blocked = skillStore.promotionBlocker(agentId, candidate.candidateId);
        if (blocked) return learningJson(res, 409, { ok: false, error: blocked });
        const baseline = skillStore.view(agentId, candidate.skill.id, { bump: false, includeArchived: true, hydrate: false });
        const acknowledgedNoImprovement = body.acknowledgeNoImprovement === true;
        const expected = { candidate: candidate.skill, baseline, agentId, candidateDigest: candidate.candidateDigest, baselineDigest: candidate.baseDigest, acknowledgedNoImprovement };
        const checked = verifySkillPromotion(body.receiptId || body.evaluation, expected);
        if (!checked.ok) return learningJson(res, 409, { ok: false, error: checked.error || 'behavior evaluation has not passed' });
        if (SkillEvaluation.digestSkill(baseline) !== candidate.baseDigest) return learningJson(res, 409, { ok: false, error: 'the active skill changed after this proposal; reject it or wait for the agent to propose a new revision' });
        const key = agentId + '\x00' + candidate.skill.id + '\x00' + skillGate.digestOf(candidate.skill);
        persistSkillApprovals(Object.assign({}, getSkillApprovals(), { [key]: { digest: skillGate.digestOf(candidate.skill), action: 'allow', at: now(), name: candidate.name } }));
        const result = skillStore.approveCandidate({ agentId, candidateId: candidate.candidateId, candidateDigest: candidate.candidateDigest, evaluation: checked.receiptId, acknowledgedNoImprovement, approvedBy: 'user' });
        let warning = '';
        if (result.ok) {
          const skillApprovals = getSkillApprovals();
          const dropped = dropRestampedSkillApprovals(skillApprovals, agentId + '\x00' + candidate.skill.id);
          if (Object.keys(dropped).length !== Object.keys(skillApprovals).length) {
            try { persistSkillApprovals(dropped); }
            catch (e) {
              failNote('skills.promote.restamped', e);
              warning = 'the revision was promoted, but an older approval carried over to this skill could not be cleared ('
                + ((e && e.message) || String(e)) + '); it is cleared when StarNet next starts';
            }
          }
          chanEmit('deliverable', { agentId, id: result.skill.id, kind: 'skill', title: result.skill.name });
        }
        return learningJson(res, result.ok ? 200 : 409, warning ? Object.assign({}, result, { warning }) : result);
      }
      if (action !== 'evaluate-candidate') return learningJson(res, 400, { ok: false, error: 'unknown candidate action' });
      if (skillEvaluationsNow.has(agentId)) return learningJson(res, 409, { ok: false, error: 'an evaluation is already running for this agent' });
      const cfg = sampleRunConfigFor(agentId);
      if (!cfg || cfg.ok === false || !cfg.model || (!cfg.configured && !cfg.key)) return learningJson(res, 409, { ok: false, error: 'configure a model for this agent before evaluation' });
      const baseline = skillStore.view(agentId, candidate.skill.id, { bump: false, includeArchived: true, hydrate: false });
      if (SkillEvaluation.digestSkill(baseline) !== candidate.baseDigest) return learningJson(res, 409, { ok: false, error: 'the active skill changed after this proposal; reject it or wait for the agent to propose a new revision' });
      const effectiveCaps = getEffectiveCaps();
    const providerId = normalizeProvider(cfg.provider);
    const evalBilling = billing.evaluationBillingFor({ providerId, perRunUsd: effectiveCaps.perRun, managedDefaultUsd: MANAGED_PER_RUN_DEFAULT, shippedDefaultUsd: budgetCaps.DEFAULT_MANAGED_PER_RUN_USD });
    const { unmetered, managed } = evalBilling;
      const evalSuite = evaluationSuitesFor(agentId, candidate.skill).find(s => s.id === String(body.suiteId || ''));
      const lim = SkillEvaluationRunner.evaluationLimits({ cases: evalSuite ? evalSuite.cases.length : 0, runCapUsd: evalBilling.perRunCapUsd });
      let timedOut = false;
      const controller = new AbortController(), timer = setTimeout(() => { timedOut = true; controller.abort(); }, lim.wallClockMs);
      const onClose = () => { if (!res.writableEnded) controller.abort(); };
      const stationOneShots = getStationOneShots();
      res.once('close', onClose); stationOneShots.add(controller); skillEvaluationsNow.add(agentId);
      const accounting = makeEvaluationAccounting({ ledger, budget, agentId, provider: providerId, model: cfg.model, unmetered, managed, runCapUsd: lim.perRunUsd, maxUsd: lim.totalUsd });
      const evalPrefix = newUuid();
      try {
        const provider = await providerForRunConfig(cfg, resolveReasoningEffort(providerId, cfg.reasoningEffort));
        const runCase = SkillEvaluationRunner.makeAgentLoopCaseRunner({
          provider, model: cfg.model, unmetered, cost: makeCostEngine({ priceOf: provider.priceOf }), clock: { now },
          runIdPrefix: evalPrefix, limits: { maxIters: 8, maxCostUsd: lim.perRunUsd, grace: false },
          scrub: PromptScrub.scrubStored,
          authorize: async () => !controller.signal.aborted && accounting.canContinue() && !governor.admit('skill-evaluation', { providerId, agentId, attended: true }),
          beforeRun: accounting.beforeRun,
          beforeStream: ({ runId, spentUsd }) => !controller.signal.aborted && accounting.canContinue(spentUsd) &&
            !governor.admit('skill-evaluation', { providerId, agentId, runId, spentUsd, attended: true }),
          onStream: accounting.onStream,
          onRun: accounting.onRun
        });
        const receipt = await evaluationServiceFor(agentId, candidate.skill, cfg, runCase).evaluate({ candidate: candidate.skill, baseline, suiteId: String(body.suiteId || ''), signal: controller.signal });
        return learningJson(res, 200, { ok: true, receipt });
      } catch (e) {
        if (!timedOut) throw e;
        const cutOff = ledger.unsettledRuns().some(r => r && String(r.runId || '').startsWith('skill-eval-' + evalPrefix));
        failNote('skill-candidate.evaluate.timeout', e);
        return learningJson(res, 400, { ok: false, error: 'the evaluation stopped after ' + Math.round(lim.wallClockMs / 60000) + ' min, before every run finished' +
          (cutOff ? '; a provider call it cut off is unsettled — settle it in SETTINGS › SPENDING LIMITS' : '') });
      } finally { clearTimeout(timer); res.removeListener('close', onClose); stationOneShots.delete(controller); skillEvaluationsNow.delete(agentId); }
    } catch (e) { failNote('skill-candidate.' + action, e); return learningJson(res, 400, { ok: false, error: String(e && e.message || 'candidate action failed').slice(0, 300) }); }
  }

  return {
    routes: [
      { m: 'POST', exact: '/api/skills/toggle', h: handleSkillToggle },
      { m: 'GET', qsplit: '/api/skill-market', h: serveSkillMarket },
      { m: 'POST', exact: '/api/skill-market/install', h: handleSkillMarketInstall },
      { m: 'POST', exact: '/api/skill-market/uninstall', h: handleSkillMarketUninstall },
      { m: 'GET', qsplit: '/api/community-maps', h: serveCommunityMaps },
      { m: 'GET', qsplit: '/api/community-maps/file', h: serveCommunityMapFile },
      { m: 'GET', exact: '/api/community-maps/mine', h: serveCommunityMapsMine },
      { m: 'POST', exact: '/api/community-maps/share', h: handleCommunityMapShare },
      { m: 'POST', exact: '/api/skill-market/share', h: handleSkillMarketShare },
      { m: 'POST', exact: '/api/skill-exchange/inspect', h: handleSkillExchangeInspect },
      { m: 'POST', exact: '/api/skill-exchange/registry', h: handleSkillExchangeRegistry },
      { m: 'POST', exact: '/api/skill-exchange/discover', h: handleSkillExchangeDiscover },
      { m: 'GET', exact: '/api/skill-exchange/registries', h: serveSkillExchangeRegistries },
      { m: 'GET', exact: '/api/skill-exchange/metrics', h: serveSkillExchangeMetrics },
      { m: 'POST', exact: '/api/skill-exchange/registries', h: handleSkillExchangeRegistries },
      { m: 'POST', exact: '/api/skill-exchange/import', h: handleSkillExchangeImport },
      { m: 'POST', exact: '/api/skill-exchange/install', h: handleSkillExchangeInstall },
      { m: 'POST', exact: '/api/skill-exchange/check', h: handleSkillExchangeCheck },
      { m: 'POST', exact: '/api/skill-exchange/export', h: handleSkillExchangeExport },
      { m: 'POST', exact: '/api/skill-exchange/publish-handoff', h: handleSkillExchangePublishHandoff },
      { m: 'POST', exact: '/api/skill-exchange/generations', h: handleSkillExchangeGenerations },
      { m: 'POST', exact: '/api/skill-exchange/rollback', h: handleSkillExchangeRollback },
      { m: 'POST', exact: '/api/agent-skills/manage', h: handleAgentSkillManage },
      { m: 'GET', prefix: '/api/agent-skills/goldens', h: serveSkillGoldens },
      { m: 'POST', exact: '/api/agent-skills/allow', h: handleAgentSkillAllow },
      { m: 'GET', qsplit: '/api/agent-skills/candidates', h: serveSkillCandidates },
      { m: 'GET', qsplit: '/api/agent-skills/candidate', h: serveSkillCandidates },
      { m: 'POST', exact: '/api/agent-skills/evaluate-candidate', h: handleSkillCandidateAction },
      { m: 'POST', exact: '/api/agent-skills/approve-candidate', h: handleSkillCandidateAction },
      { m: 'POST', exact: '/api/agent-skills/reject-candidate', h: handleSkillCandidateAction },
      { m: 'POST', exact: '/api/agent-skills/evaluation-suite', h: handleSkillCandidateAction },
      { m: 'POST', exact: '/api/agent-skills/share', h: handleSkillCandidateAction },
      { m: 'GET', qsplit: '/api/learning-status', h: serveLearningStatus },
      { m: 'GET', prefix: '/api/agent-skills', h: serveAgentSkills },
      { m: 'GET', prefix: '/api/skills', h: serveSkills }
    ]
  };
}

module.exports = { makeSkillsMarketRoutes };
