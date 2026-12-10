/* sidecar/routes/workshop-deliverables.js — Away Workshop and Deliverable Library routes. */
'use strict';

function makeWorkshopDeliverablesRoutes(deps) {
  const {
    now, newUuid, fs, fsp, path, os, readBody, refuseBadAgentId, failNote, chanEmit, redact,
    workshopOf, workshopRaiseAtDesk, workshopStore, armWorkshopShift, disarmWorkshopShift,
    deliverableStore, deliverableRows, lifecycleRow, getDeliverablePreviewMax, getDeliverableImageMax,
    isBlessedRoot, blessedRoots, findWorkshopRoutine, schedulerState, SchedulerState,
    getWorkshopShiftSchedule, validateWorkshopManifest, workshopBecause, workshopGoal, workshopBuiltAtOf,
    fsJail, runGit, nightpatch, nightshiftDecideLearn,
    pageRunSink, openRunAnswer, attachStreamKeepAlive, runLineWriter, wrapEmitDiag, makeEmitter,
    runWorkshopShift, runImplementBuild
  } = deps;

  async function handleWorkshopGrant(req, res) {
    const json = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
    let body; try { body = JSON.parse(await readBody(req, 4096)) || {}; } catch (e) { return json(400, { error: 'bad request' }); }
    const agentId = String(body.agentId || '');
    if (refuseBadAgentId(res, agentId)) return;
    const on = body.on === true || body.on === 'true';
    if (on && !workshopOf(agentId) && !workshopRaiseAtDesk(req, res, agentId, false)) return;
    try { await workshopStore.setGrant(agentId, on); } catch (e) { return json(500, { error: 'could not save that setting' }); }
    try { if (on) await armWorkshopShift(agentId); else await disarmWorkshopShift(agentId); } catch (e) { failNote('workshop.grant.arm', e); }
    json(200, { ok: true, agentId, on });
  }

  async function handleWorkshopQueue(req, res) {
    const json = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
    let body; try { body = JSON.parse(await readBody(req, 1 << 16)) || {}; } catch (e) { return json(400, { error: 'bad request' }); }
    const agentId = String(body.agentId || '');
    if (refuseBadAgentId(res, agentId)) return;
    const title = String(body.title || '').trim();
    if (!title && !String(body.detail || '').trim()) return json(400, { error: 'say what to build' });
    const item = {
      id: (body.id && /^[A-Za-z0-9_-]{1,64}$/.test(String(body.id))) ? String(body.id) : newUuid(),
      title, detail: body.detail, source: (body.source === 'quest' ? 'quest' : 'queued')
    };
    let r;
    try { r = await workshopStore.queue(agentId, item, now()); } catch (e) { return json(500, { error: 'could not queue that' }); }
    if (r.reason === 'duplicate') return json(200, { ok: false, reason: 'duplicate', item: r.item, message: 'That is already on the build list — no need to add it again.' });
    if (r.reason === 'discarded') return json(200, { ok: false, reason: 'discarded', message: 'That work was discarded before and will not be built again — do not re-queue it.' });
    if (r.reason === 'exists') return json(200, { ok: true, item: r.item, reason: 'exists', message: 'Already queued.' });
    json(200, { ok: true, item: r.item, reason: 'added' });
  }

  function deliverableProjectFacet(rows) {
    const leaf = p => { const s = String(p || '').replace(/[\\/]+$/, ''); const parts = s.split(/[\\/]/); return parts[parts.length - 1] || s; };
    const byRoot = new Map();
    let unfiled = 0, unfiledAt = 0;
    for (const r of (Array.isArray(rows) ? rows : [])) {
      const root = String((r && r.project) || '');
      if (!root) { unfiled++; unfiledAt = Math.max(unfiledAt, Number(r && r.updatedAt) || 0); continue; }
      const cur = byRoot.get(root) || { root, name: leaf(root), count: 0, lastAt: 0, blessed: false };
      cur.count++;
      cur.lastAt = Math.max(cur.lastAt, Number(r && r.updatedAt) || 0);
      byRoot.set(root, cur);
    }
    for (const row of byRoot.values()) { try { row.blessed = !!isBlessedRoot(row.root); } catch (_) { row.blessed = false; } }
    const out = Array.from(byRoot.values()).sort((a, b) => (b.lastAt - a.lastAt) || a.name.localeCompare(b.name));
    if (unfiled) out.push({ root: '', name: 'UNFILED', count: unfiled, lastAt: unfiledAt, blessed: true, unfiled: true });
    return out;
  }

  function deliverableKindFacet(rows) {
    const byKind = new Map();
    for (const r of (Array.isArray(rows) ? rows : [])) {
      const k = String((r && r.kind) || 'files');
      byKind.set(k, (byKind.get(k) || 0) + 1);
    }
    return Array.from(byKind.entries()).map(([kind, count]) => ({ kind, count }))
      .sort((a, b) => (b.count - a.count) || a.kind.localeCompare(b.kind));
  }

  function deliverableFilterOf(src) {
    const get = k => (src && typeof src.get === 'function') ? src.get(k) : (src ? src[k] : '');
    return {
      query: String(get('query') || '').trim().toLowerCase().slice(0, 120),
      status: String(get('status') || '').trim(),
      kind: String(get('kind') || '').trim(),
      project: String(get('project') || '').trim().slice(0, 4096),
      before: Math.max(0, Number(get('before')) || 0), after: Math.max(0, Number(get('after')) || 0)
    };
  }

  function deliverableFilter(items, f) {
    if (f.status) items = items.filter(r => r.status === f.status);
    if (f.kind) items = items.filter(r => r.kind === f.kind);
    if (f.project) items = items.filter(r => f.project === 'unfiled' ? !r.project : r.project === f.project);
    if (f.before) items = items.filter(r => (Number(r.createdAt) || 0) < f.before);
    if (f.after) items = items.filter(r => (Number(r.createdAt) || 0) >= f.after);
    if (f.query) items = items.filter(r => [r.title, r.summary, r.ask, r.source, r.agentId, r.runId, r.project, (r.contributors || []).map(c => c.agentId).join(' ')].join(' ').toLowerCase().indexOf(f.query) >= 0);
    return items;
  }

  async function visibleDeliverableRows() {
    const hidden = deliverableStore.clearedIds();
    return (await deliverableRows()).filter(r => r.status === 'pending' || !hidden.has(r.id));
  }

  async function handleDeliverablesList(req, res) {
    const json = typeof deps.sendJson === 'function' ? (code, obj) => deps.sendJson(req, res, code, obj) : (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
    const u = new URL(req.url, 'http://x');
    const filter = deliverableFilterOf(u.searchParams);
    const includeCleared = u.searchParams.get('includeCleared') === '1';
    try {
      let items = includeCleared ? await deliverableRows() : await visibleDeliverableRows();
      const projects = deliverableProjectFacet(items);
      const kinds = deliverableKindFacet(items);
      const summary = {
        total: items.length,
        pending: items.filter(r => r.status === 'pending').length,
        failed: items.filter(r => r.status === 'failed').length,
        oldestAt: items.reduce((m, r) => (r.createdAt && (!m || r.createdAt < m)) ? r.createdAt : m, 0),
        newestAt: items.reduce((m, r) => Math.max(m, Number(r.createdAt) || 0), 0)
      };
      items = deliverableFilter(items, filter);
      json(200, { ok: true, items: items.slice(0, 500), total: items.length, clearable: items.filter(r => r.status !== 'pending').length, projects, kinds, summary, previewLimits: { markdown: getDeliverablePreviewMax(), csv: getDeliverablePreviewMax(), image: getDeliverableImageMax() } });
    } catch (e) { json(500, { ok: false, error: 'could not read the deliverable library' }); }
  }

  async function handleDeliverablesCleanupPreview(req, res) {
    const json = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
    let body; try { body = JSON.parse(await readBody(req, 4096)) || {}; } catch (_) { return json(400, { ok: false, error: 'bad request' }); }
    const p = deliverableStore.previewCleanup({ statuses: body.statuses });
    const all = await deliverableRows(); const targetIds = new Set(p.targets.map(r => r.id));
    json(200, { ok: true, statuses: p.statuses, fingerprint: p.fingerprint, targets: p.targets, protected: all.filter(r => !targetIds.has(r.id)), note: 'Cleanup removes library metadata only; deliverable files are never deleted by this bulk action.' });
  }

  async function handleDeliverablesCleanup(req, res) {
    const json = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
    let body; try { body = JSON.parse(await readBody(req, 4096)) || {}; } catch (_) { return json(400, { ok: false, error: 'bad request' }); }
    const token = newUuid();
    const out = await deliverableStore.applyCleanup({ statuses: body.statuses, fingerprint: body.fingerprint }, token, now());
    if (!out.ok) return json(409, { ok: false, error: 'The library changed after preview. Preview cleanup again.', reason: out.reason });
    json(200, Object.assign({ metadataOnly: true }, out));
  }

  async function handleDeliverablesClear(req, res) {
    const json = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
    let body; try { body = JSON.parse(await readBody(req, 1 << 18)) || {}; } catch (_) { return json(400, { ok: false, error: 'bad request' }); }
    const byIds = Array.isArray(body.ids), byFilter = !!(body.filter && typeof body.filter === 'object');
    if (byIds === byFilter) return json(400, { ok: false, error: 'name what to clear: ids or a filter' });
    let rows; try { rows = await visibleDeliverableRows(); } catch (_) { return json(500, { ok: false, error: 'could not read the deliverable library' }); }
    if (byIds) { const want = new Set(body.ids.slice(0, 5000).map(String)); rows = rows.filter(r => want.has(String(r.id))); }
    else rows = deliverableFilter(rows, deliverableFilterOf(body.filter));
    const skipped = rows.filter(r => r.status === 'pending').length;
    const ids = rows.filter(r => r.status !== 'pending').map(r => r.id);
    const out = await deliverableStore.clear(ids, newUuid(), now());
    if (!out.ok) return json(500, { ok: false, error: 'could not clear those deliverables' });
    json(200, { ok: true, cleared: out.cleared, skipped, undoToken: out.undoToken, filesKept: true });
  }

  async function handleDeliverablesClearUndo(req, res) {
    const json = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
    let body; try { body = JSON.parse(await readBody(req, 4096)) || {}; } catch (_) { return json(400, { ok: false, error: 'bad request' }); }
    const out = await deliverableStore.unclear(String(body.undoToken || ''), now());
    if (!out.ok) return json(404, { ok: false, error: 'That clear can no longer be undone.' });
    json(200, out);
  }

  async function handleDeliverablesCleanupUndo(req, res) {
    const json = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
    let body; try { body = JSON.parse(await readBody(req, 4096)) || {}; } catch (_) { return json(400, { ok: false, error: 'bad request' }); }
    const out = await deliverableStore.undoCleanup(String(body.undoToken || ''), now());
    if (!out.ok) return json(404, { ok: false, error: 'That cleanup can no longer be undone.' });
    json(200, out);
  }

  async function handleWorkshopBacklog(req, res) {
    const json = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
    const agentId = String((new URL(req.url, 'http://x')).searchParams.get('agent') || '');
    if (refuseBadAgentId(res, agentId)) return;
    let rec; try { rec = workshopStore.read(agentId); } catch (e) { return json(500, { error: 'could not read the backlog' }); }
    const MAX_ATTEMPTS = 2;
    const items = rec.backlog.map(b => ({
      id: b.id, title: b.title || '', source: b.source || 'queued', ts: b.ts || 0,
      state: b.builtRunId ? 'built' : (b.buildingRunId ? 'building' : ((Number(b.attempts) || 0) >= MAX_ATTEMPTS ? 'parked' : 'queued')),
      builtRunId: b.builtRunId || undefined,
      attempts: Number(b.attempts) || 0
    }));
    const routine = findWorkshopRoutine(agentId);
    const scheduler = schedulerState();
    const shiftsPaused = scheduler.held === 'off' ? 'scheduler-off' : scheduler.held;
    json(200, {
      ok: true, agentId, granted: rec.grant, backlog: rec.backlog,
      items, shiftsPaused, nextShiftAt: SchedulerState.nextFireOf(scheduler, routine),
      shiftEvery: getWorkshopShiftSchedule(), lastShift: rec.lastShift || null
    });
  }

  async function handleWorkshopRemove(req, res) {
    const json = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
    let body; try { body = JSON.parse(await readBody(req, 1 << 14)) || {}; } catch (e) { return json(400, { error: 'bad request' }); }
    const agentId = String(body.agentId || '');
    if (refuseBadAgentId(res, agentId)) return;
    let r; try { r = await workshopStore.remove(agentId, String(body.backlogId || '')); } catch (e) { return json(500, { error: 'could not update the queue' }); }
    if (r.removed) return json(200, { ok: true, removed: true });
    if (r.reason === 'built') return json(409, { ok: false, error: 'that one is already built — review it from its session (Implement / Discard) instead' });
    return json(404, { ok: false, error: 'that idea is no longer on the queue' });
  }

  function workshopDefaultDest(man, runId) {
    const home = os.homedir();
    let base = path.join(home, 'Desktop');
    try { if (!fs.existsSync(base)) base = home; } catch (_) { base = home; }
    const slug = String((man && man.title) || 'deliverable').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'deliverable';
    const runTag = String(runId || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 8) || 'run';
    return path.join(base, 'StarNet deliverables', slug + '-' + runTag);
  }

  function workshopImplementPlan(man) {
    const t = nightpatch.patchTargetFrom(man, blessedRoots(), { winish: path.sep === '\\' });
    if (t.ok) return { action: 'apply', root: t.root };
    const plan = { action: 'copy', dest: workshopDefaultDest(man, man && man.runId) };
    if (man && man.kind === 'patch') plan.patchRefused = t.reason || 'cannot apply this patch';
    return plan;
  }

  async function handleWorkshopPending(req, res) {
    const json = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
    const agentId = String((new URL(req.url, 'http://x')).searchParams.get('agent') || '');
    if (refuseBadAgentId(res, agentId)) return;
    const rec = workshopStore.read(agentId);
    const out = [];
    for (const it of rec.backlog) {
      if (!it.builtRunId) continue;
      const man = await validateWorkshopManifest(agentId, it.builtRunId);
      if (!man) continue;
      try { man.implementPlan = workshopImplementPlan(man); } catch (e) { failNote('workshop.pending.plan', e); }
      try { man.because = workshopBecause(it); } catch (e) { failNote('workshop.pending.because', e); }
      try { const g = workshopGoal ? workshopGoal(it) : null; if (g) man.goal = g; } catch (e) { failNote('workshop.pending.goal', e); }   // the goal this build serves
      man.builtAt = workshopBuiltAtOf(it);
      out.push(man);
    }
    json(200, { ok: true, agentId, pending: out });
  }

  async function applyNightPatch(agentId, runId, relDir, target, title) {
    const root = target.root;
    let patchAbs;
    try { ({ abs: patchAbs } = await fsJail.resolveInside(agentId, relDir + '/' + target.patchRel)); }
    catch (_) { return { ok: false, error: 'the patch file named by the manifest is not in the workshop' }; }
    try { const st = await fsp.stat(patchAbs); if (!st.isFile()) return { ok: false, error: 'the patch path is not a file' }; }
    catch (_) { return { ok: false, error: 'the patch file is no longer there' }; }
    const isRepo = await runGit(root, ['rev-parse', '--is-inside-work-tree']);
    if (!/true/.test(isRepo.stdout)) return { ok: false, error: 'the target project is not a git repo — cannot apply a patch there' };
    const status = await runGit(root, ['status', '--porcelain']);
    if (status.stdout.trim()) return { ok: false, error: 'the project has uncommitted changes — commit or stash them first, then Keep again (I never overwrite your work)' };
    const cur = await runGit(root, ['rev-parse', '--abbrev-ref', 'HEAD']);
    const curBranch = cur.stdout.trim() || 'HEAD';
    const check = await runGit(root, ['apply', '--check', patchAbs]);
    if (!check.ok) return { ok: false, error: 'the patch does not apply cleanly to the current code:\n' + String(check.stderr || check.stdout).slice(0, 600) };
    const date = new Date(now()).toISOString().slice(0, 10).replace(/-/g, '');
    const branch = nightpatch.branchName(date, title);
    if (nightpatch.isProtectedRef(branch)) return { ok: false, error: 'refusing to write a protected ref' };
    const co = await runGit(root, ['checkout', '-b', branch]);
    if (!co.ok) return { ok: false, error: 'could not create branch ' + branch + ':\n' + String(co.stderr).slice(0, 300), branch };
    const ap = await runGit(root, ['apply', patchAbs]);
    if (!ap.ok) {
      await runGit(root, ['checkout', curBranch]); await runGit(root, ['branch', '-D', branch]);
      return { ok: false, error: 'the patch failed to apply after branching (rolled back, no change kept):\n' + String(ap.stderr).slice(0, 400), branch };
    }
    await runGit(root, ['add', '-A']);
    const commit = await runGit(root, ['-c', 'user.name=StarNet Autonomy', '-c', 'user.email=autonomy@starnet.local', 'commit', '-m', 'autonomy: ' + String(title || 'patch').slice(0, 80)]);
    if (!commit.ok) return { ok: false, error: 'applied the patch but could not commit it:\n' + String(commit.stderr).slice(0, 300), branch };
    const head = await runGit(root, ['rev-parse', '--short', 'HEAD']);
    return { ok: true, branch, commit: head.stdout.trim(), root, prevBranch: curBranch };
  }

  async function handleWorkshopDecide(req, res) {
    const json = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
    let body; try { body = JSON.parse(await readBody(req, 1 << 16)) || {}; } catch (e) { return json(400, { error: 'bad request' }); }
    const agentId = String(body.agentId || '');
    const runId = String(body.runId || '');
    const decision = String(body.decision || '');
    if (refuseBadAgentId(res, agentId)) return;
    if (['keep', 'discard', 'later'].indexOf(decision) < 0) return json(400, { error: 'unknown decision' });
    const item = workshopStore.itemForRun(agentId, runId);
    const relDir = 'workshop/' + runId;
    if (decision === 'later') {
      try { chanEmit('workshop.decided', { agentId, runId, decision: 'later' }); } catch (e) { failNote('workshop.decide.emit', e); }
      return json(200, { ok: true, decision: 'later' });
    }
    if (decision === 'discard') {
      const discardMan = await validateWorkshopManifest(agentId, runId);
      try { await deliverableStore.record(lifecycleRow('discarded', agentId, runId, item, discardMan), now()); }
      catch (_) { return json(500, { ok: false, error: 'could not record the discard, so no files were removed' }); }
      try { const { abs } = await fsJail.resolveInside(agentId, relDir); await fsp.rm(abs, { recursive: true, force: true }); } catch (e) { failNote('workshop.discard.rm', e); }
      if (item) { try { await workshopStore.discard(agentId, item.id); } catch (e) { failNote('workshop.discard.store', e); } }
      nightshiftDecideLearn(agentId, runId, false);
      try { chanEmit('workshop.decided', { agentId, runId, decision: 'discard' }); } catch (e) { failNote('workshop.discard.emit', e); }
      return json(200, { ok: true, decision: 'discard' });
    }
    const man = await validateWorkshopManifest(agentId, runId);
    if (!man) return json(404, { error: 'that deliverable is no longer available' });
    const patchTarget = nightpatch.patchTargetFrom(man, blessedRoots(), { winish: path.sep === '\\' });
    if (patchTarget.ok) {
      let applied; try { applied = await applyNightPatch(agentId, runId, relDir, patchTarget, man.title); }
      catch (e) { applied = { ok: false, error: 'apply crashed: ' + ((e && e.message) || e) }; }
      if (applied.ok) {
        if (item) { try { await workshopStore.complete(agentId, item.id); } catch (e) { failNote('workshop.keep.complete', e); } }
        try { await deliverableStore.record(lifecycleRow('kept', agentId, runId, item, man), now()); }
        catch (_) { return json(500, { ok: false, error: 'the patch landed, but its library record could not be saved', applied: true, branch: applied.branch, commit: applied.commit }); }
        nightshiftDecideLearn(agentId, runId, true);
        try { chanEmit('workshop.decided', { agentId, runId, decision: 'keep', branch: applied.branch, root: applied.root }); } catch (e) { failNote('workshop.keep.emit', e); }
        return json(200, { ok: true, decision: 'keep', applied: true, branch: applied.branch, commit: applied.commit, root: applied.root });
      }
      return json(200, { ok: false, decision: 'keep', applied: false, error: applied.error || 'could not apply the patch', branch: applied.branch || null });
    }
    let destPath = String(body.destPath || '');
    let defaulted = false;
    if (!destPath) { destPath = workshopDefaultDest(man, runId); defaulted = true; }
    const overwrite = body.overwrite === true || defaulted;
    const copyFlags = overwrite ? 0 : fs.constants.COPYFILE_EXCL;
    let copied = 0;
    try {
      for (const f of man.files) {
        const { abs: srcAbs } = await fsJail.resolveInside(agentId, relDir + '/' + f.path);
        const destAbs = path.join(destPath, f.path);
        await fsp.mkdir(path.dirname(destAbs), { recursive: true });
        await fsp.copyFile(srcAbs, destAbs, copyFlags);
        copied++;
      }
    } catch (e) {
      if (e && e.code === 'EEXIST') return json(409, { error: 'some files already exist in that folder — pick an empty folder, or the same one to overwrite.', code: 'EEXIST', overwritable: true });
      return json(500, { error: 'could not copy the files: ' + ((e && e.message) || e) });
    }
    if (item) { try { await workshopStore.complete(agentId, item.id); } catch (e) { failNote('workshop.keep.complete', e); } }
    try { await deliverableStore.record(lifecycleRow('kept', agentId, runId, item, man), now()); }
    catch (_) { return json(500, { ok: false, error: 'the files were copied, but their library record could not be saved', destPath, copied }); }
    const opened = false;
    nightshiftDecideLearn(agentId, runId, true);
    try { chanEmit('workshop.decided', { agentId, runId, decision: 'keep', destPath }); } catch (e) { failNote('workshop.keep.emit', e); }
    const out = { ok: true, decision: 'keep', destPath, copied, opened };
    if (man.kind === 'patch') { out.savedOnly = true; out.patchRefused = patchTarget.reason || 'could not apply this patch'; }
    json(200, out);
  }

  async function handleWorkshopUndo(req, res) {
    const json = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
    let body; try { body = JSON.parse(await readBody(req, 1 << 14)) || {}; } catch (e) { return json(400, { error: 'bad request' }); }
    const agentId = String(body.agentId || '');
    const runId = String(body.runId || '');
    if (refuseBadAgentId(res, agentId)) return;
    if (!/^[A-Za-z0-9_-]{1,80}$/.test(runId)) return json(400, { error: 'choose a valid run' });
    const rowId = 'workshop:' + agentId + ':' + runId;
    let keptRow = null;
    try { keptRow = deliverableStore.list().find(r => r.id === rowId && r.status === 'kept') || null; } catch (_) { keptRow = null; }
    if (!keptRow) return json(404, { ok: false, error: 'no kept copy to undo for that build' });
    const man = await validateWorkshopManifest(agentId, runId);
    const files = (man && man.files && man.files.length) ? man.files : (keptRow.files || []);
    let destPath = String(body.destPath || '');
    if (!destPath && man) destPath = workshopDefaultDest(man, runId);
    if (!destPath) return json(400, { ok: false, error: 'need the folder the files were kept in to undo' });
    const rd = path.resolve(destPath);
    const removed = [], missing = [], dirsTouched = new Set();
    for (const f of files) {
      const rel = String((f && f.path) || '').replace(/^[\\/]+/, '');
      if (!rel || rel === 'deliverable.json') continue;
      const abs = path.join(destPath, rel);
      const rp = path.resolve(abs);
      if (rp !== rd && rp.indexOf(rd + path.sep) !== 0) { missing.push({ path: rel, reason: 'outside destination' }); continue; }
      let isFile = false; try { isFile = fs.existsSync(abs) && fs.statSync(abs).isFile(); } catch (_) { isFile = false; }
      if (!isFile) { missing.push({ path: rel, reason: 'already gone' }); continue; }
      try { await fsp.unlink(abs); } catch (_) { missing.push({ path: rel, reason: 'could not remove' }); continue; }
      let gone = true; try { gone = !fs.existsSync(abs); } catch (_) { gone = true; }
      if (gone) { removed.push(rel); const d = path.resolve(path.dirname(abs)); if (d !== rd) dirsTouched.add(d); }
      else missing.push({ path: rel, reason: 'still present after remove' });
    }
    for (const d of [...dirsTouched].sort((a, b) => b.length - a.length)) {
      let cur = d;
      while (cur !== rd && cur.indexOf(rd + path.sep) === 0) {
        try { await fsp.rmdir(cur); } catch (_) { break; }
        cur = path.dirname(cur);
      }
    }
    try { if (man && path.resolve(destPath) === path.resolve(workshopDefaultDest(man, runId))) await fsp.rmdir(destPath); } catch (e) { failNote('workshop.undo.rmdir', e); }
    let restored = false;
    try {
      const origBuiltAt = workshopBuiltAtOf({ builtRunId: runId }) || Number(keptRow.createdAt) || 0;
      const r = await workshopStore.restorePending(agentId, runId, { backlogId: (man && man.backlogId) || '', title: (man && man.title) || keptRow.title, source: keptRow.source, builtAt: origBuiltAt }, now());
      restored = !!(r && r.restored);
    } catch (e) { failNote('workshop.undo.restore', e); }
    json(200, { ok: true, removed, missing, destPath, restored });
  }

  async function handleWorkshopOpen(req, res) {
    const json = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
    return json(403, { error: 'Open this file manually; StarNet cannot launch desktop applications from a run.' });
  }

  async function handleWorkshopShiftNow(req, res) {
    let body; try { body = JSON.parse(await readBody(req, 4096)) || {}; } catch (e) { res.writeHead(400); return res.end('bad json'); }
    const agentId = String(body.agentId || '');
    if (refuseBadAgentId(res, agentId)) return;
    const sink = pageRunSink(body, res);
    if (sink === false) return;
    openRunAnswer(res, sink);
    const kaOff = sink ? () => {} : attachStreamKeepAlive(res);
    const lines = runLineWriter(res, sink);
    const bus = { emit: (name, payload) => { try { lines.write(name, redact(payload)); } catch (e) { failNote('workshop.shift.emit', e); } } };
    const emit = wrapEmitDiag(makeEmitter(bus, e => { if (e) console.warn('[event]', e.kind, e.event, (e.errors || []).join(';')); }));
    let result;
    try { result = await runWorkshopShift(agentId, { emit, broadcast: true }); }
    catch (e) { result = { fired: false, reason: 'error: ' + ((e && e.message) || e) }; }
    kaOff();
    lines.write('workshop.shift.result', result);
    lines.end();
  }

  async function handleWorkshopImplement(req, res) {
    let body; try { body = JSON.parse(await readBody(req, 4096)) || {}; } catch (e) { res.writeHead(400); return res.end('bad json'); }
    const agentId = String(body.agentId || '');
    const runId = String(body.runId || '');
    if (refuseBadAgentId(res, agentId)) return;
    if (!runId) { res.writeHead(400, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ error: 'no deliverable named' })); }
    const sink = pageRunSink(body, res);
    if (sink === false) return;
    openRunAnswer(res, sink);
    const kaOff = sink ? () => {} : attachStreamKeepAlive(res);
    const lines = runLineWriter(res, sink);
    const bus = { emit: (name, payload) => { try { lines.write(name, redact(payload)); } catch (e) { failNote('workshop.implement.emit', e); } } };
    const emit = wrapEmitDiag(makeEmitter(bus, e => { if (e) console.warn('[event]', e.kind, e.event, (e.errors || []).join(';')); }));
    let result;
    try { result = await runImplementBuild(agentId, runId, { emit, broadcast: true, note: body.note }); }
    catch (e) { result = { fired: false, reason: 'error: ' + ((e && e.message) || e) }; }
    kaOff();
    lines.write('workshop.implement.result', result);
    lines.end();
  }

  return {
    openRoute: { m: 'POST', exact: '/api/workshop/open', h: handleWorkshopOpen },
    mainRoutes: [
      { m: 'POST', exact: '/api/workshop/grant', h: handleWorkshopGrant },
      { m: 'POST', exact: '/api/workshop/queue', h: handleWorkshopQueue },
      { m: 'GET', qsplit: '/api/workshop/backlog', h: handleWorkshopBacklog },
      { m: 'GET', qsplit: '/api/workshop/pending', h: handleWorkshopPending },
      { m: 'POST', exact: '/api/workshop/decide', h: handleWorkshopDecide },
      { m: 'POST', exact: '/api/workshop/undo', h: handleWorkshopUndo },
      { m: 'POST', exact: '/api/workshop/remove', h: handleWorkshopRemove },
      { m: 'POST', exact: '/api/workshop/shift', h: handleWorkshopShiftNow },
      { m: 'POST', exact: '/api/workshop/implement', h: handleWorkshopImplement },
      { m: 'GET', qsplit: '/api/deliverables', h: handleDeliverablesList },
      { m: 'POST', exact: '/api/deliverables/cleanup-preview', h: handleDeliverablesCleanupPreview },
      { m: 'POST', exact: '/api/deliverables/cleanup', h: handleDeliverablesCleanup },
      { m: 'POST', exact: '/api/deliverables/cleanup-undo', h: handleDeliverablesCleanupUndo },
      { m: 'POST', exact: '/api/deliverables/clear', h: handleDeliverablesClear },
      { m: 'POST', exact: '/api/deliverables/clear-undo', h: handleDeliverablesClearUndo }
    ],
    routes: [
      { m: 'POST', exact: '/api/workshop/grant', h: handleWorkshopGrant },
      { m: 'POST', exact: '/api/workshop/queue', h: handleWorkshopQueue },
      { m: 'GET', qsplit: '/api/workshop/backlog', h: handleWorkshopBacklog },
      { m: 'GET', qsplit: '/api/workshop/pending', h: handleWorkshopPending },
      { m: 'POST', exact: '/api/workshop/decide', h: handleWorkshopDecide },
      { m: 'POST', exact: '/api/workshop/undo', h: handleWorkshopUndo },
      { m: 'POST', exact: '/api/workshop/remove', h: handleWorkshopRemove },
      { m: 'POST', exact: '/api/workshop/shift', h: handleWorkshopShiftNow },
      { m: 'POST', exact: '/api/workshop/implement', h: handleWorkshopImplement },
      { m: 'GET', qsplit: '/api/deliverables', h: handleDeliverablesList },
      { m: 'POST', exact: '/api/deliverables/cleanup-preview', h: handleDeliverablesCleanupPreview },
      { m: 'POST', exact: '/api/deliverables/cleanup', h: handleDeliverablesCleanup },
      { m: 'POST', exact: '/api/deliverables/cleanup-undo', h: handleDeliverablesCleanupUndo },
      { m: 'POST', exact: '/api/deliverables/clear', h: handleDeliverablesClear },
      { m: 'POST', exact: '/api/deliverables/clear-undo', h: handleDeliverablesClearUndo },
      { m: 'POST', exact: '/api/workshop/open', h: handleWorkshopOpen }
    ]
  };
}

module.exports = { makeWorkshopDeliverablesRoutes };
