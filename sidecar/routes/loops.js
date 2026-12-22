/* sidecar/routes/loops.js — Standing Loop Objectives CRUD, verdict/undo, control, detect, and host test-check routes. */
'use strict';

const deskProofMod = require('../deskproof.js');
const LOOP_CHECK_MAX = 600;
const LOOP_CHECK_WORDS_MAX = 900;
const LOOP_CHECK_APPROVAL_MS = 10 * 60 * 1000;

function makeLoopsRoutes(deps) {
  const {
    now, newUuid, crypto, fs, path, platform, readBody, failNote, deskGate,
    loopJson, loopStateSnapshot, parseCronAgentIdOr400, parseCronProviderOr400,
    loopjobStore, loopjob, getLoopJobs, commitLoops, armLoops, disarmLoops, anyLiveLoop,
    loopReviewBusy, beginLoopReview, loopReviews, loopOlderPending, loopUndoWork, autonomyLedger,
    getLoopsHalted, setLoopsHalted, saveLoopsHalted, getLoopTimer, loopDriver,
    isBlessedRoot, shellRunCommand, childSpawn, LOOP_CHECK_MAX_BYTES, loopcheck,
    detectCheckCommand, loopProjectFiles
  } = deps;

  const loopCheckApprovals = new Map();
  function loopCheckScope(workdir, cmd) { return String(workdir || '') + '\n' + String(cmd || ''); }

  function loopCheckAtDesk(req, res, workdir, cmd, details, approvalId) {
    if (Array.from(String(workdir || '')).length + Array.from(String(cmd || '')).length > LOOP_CHECK_WORDS_MAX) {
      loopJson(res)(400, { error: 'that folder and check command are too long to show in full when StarNet asks you to confirm them' });
      return false;
    }
    const scope = loopCheckScope(workdir, cmd);
    const ts = now();
    for (const [k, v] of loopCheckApprovals) if (v.until <= ts) loopCheckApprovals.delete(k);
    const held = approvalId ? loopCheckApprovals.get(String(approvalId)) : null;
    { const now = ts; if (held && held.scope === scope && held.until > now) { loopCheckApprovals.delete(String(approvalId)); return true; } }
    return deskGate(req, res, 'loop-check', scope, Object.assign({ workdir: String(workdir || ''), command: String(cmd || '') }, details || {}));
  }

  function loopCheckApproval(workdir, cmd) {
    const id = 'lc_' + crypto.randomBytes(18).toString('base64url');
    loopCheckApprovals.set(id, { scope: loopCheckScope(workdir, cmd), until: now() + LOOP_CHECK_APPROVAL_MS });
    while (loopCheckApprovals.size > 16) loopCheckApprovals.delete(loopCheckApprovals.keys().next().value);
    return id;
  }

  function handleLoopsList(req, res) {
    const json = loopJson(res);
    json(200, loopStateSnapshot());
  }

  function handleLoopsCreate(req, res) {
    const json = loopJson(res);
    readBody(req, 1 << 16).then(raw => {
      let body; try { body = JSON.parse(raw) || {}; } catch (e) { return json(400, { error: 'bad json' }); }
      const objective = String(body.objective || '').trim();
      if (objective.length > 4000) return json(400, { error: 'Shorten the complete goal to 4,000 characters.' });
      if (!objective) return json(400, { error: 'a loop needs an objective — what should it keep doing?' });
      let agentId; try { agentId = parseCronAgentIdOr400(body.agentId); } catch (e) { return json(e.code || 400, { error: e.message }); }
      let provider; try { provider = parseCronProviderOr400(body.provider); } catch (e) { return json(e.code || 400, { error: e.message }); }
      const workdir = body.workdir != null ? path.resolve(String(body.workdir)) : null;
      if (workdir) { try { if (!fs.statSync(workdir).isDirectory()) return json(400, { error: 'not a folder: ' + workdir }); } catch (e) { return json(400, { error: 'that folder does not exist: ' + workdir }); } }
      if (body.checkCmd && !workdir) return json(400, { error: 'a check command needs a project folder — set workdir' });
      if (body.checkCmd != null) body.checkCmd = String(body.checkCmd).trim();
      if (body.checkCmd != null && String(body.checkCmd).length > LOOP_CHECK_MAX) return json(400, { error: 'a check command is at most ' + LOOP_CHECK_MAX + ' characters' });
      if (body.checkCmd != null && String(body.checkCmd).trim()
        && !loopCheckAtDesk(req, res, workdir, String(body.checkCmd), { name: deskProofMod.cutPoints(String(body.name || objective), 60) }, body.checkApproval)) return;
      const id = newUuid();
      try {
        const candidate = loopjobStore.createLoop(getLoopJobs(), {
          id, name: body.name || objective.slice(0, 60), objective,
          agentId, model: body.model, provider,
          gate: body.gate, queueCap: body.queueCap, maxIterations: body.maxIterations,
          dryStopAfter: body.dryStopAfter, workdir,
          checkCmd: body.checkCmd, checkTimeoutMs: body.checkTimeoutMs, checkPaths: body.checkPaths,
          exitOn: body.exitOn, redStopAfter: body.redStopAfter,
          perDayUsd: body.perDayUsd, perIterationUsd: body.perIterationUsd, meta: body.meta
        }, { id, now: now() });
        commitLoops(candidate);
      } catch (e) { return json(500, { error: 'could not save the loop: ' + ((e && e.message) || e) }); }
      armLoops(true);
      json(200, { ok: true, loop: loopjob.summarize(loopjobStore.getLoop(getLoopJobs(), id), { now: now() }) });
    }).catch(e => { try { json(400, { error: 'bad request' }); } catch (e2) { failNote('loops.create.reply', e2 || e); } });
  }

  function handleLoopsUpdate(req, res) {
    const json = loopJson(res);
    readBody(req, 1 << 16).then(raw => {
      let body; try { body = JSON.parse(raw) || {}; } catch (e) { return json(400, { error: 'bad json' }); }
      const id = String(body.id || '');
      if (loopReviewBusy(id)) return json(409, { error: 'Review in progress; retry when it finishes' });
      if (!loopjobStore.getLoop(getLoopJobs(), id)) return json(404, { error: 'no such loop' });
      const patch = Object.assign({}, body.patch || {});
      if (String(patch.objective || '').length > 4000) return json(400, { error: 'Shorten the complete goal to 4,000 characters.' });
      if (Object.prototype.hasOwnProperty.call(patch, 'agentId')) {
        try { patch.agentId = parseCronAgentIdOr400(patch.agentId); } catch (e) { return json(e.code || 400, { error: e.message }); }
      }
      if (Object.prototype.hasOwnProperty.call(patch, 'workdir') && patch.workdir) patch.workdir = path.resolve(String(patch.workdir));
      {
        const cur = loopjobStore.getLoop(getLoopJobs(), id) || {};
        const nextCmd = Object.prototype.hasOwnProperty.call(patch, 'checkCmd') ? (patch.checkCmd == null ? '' : String(patch.checkCmd)) : String(cur.checkCmd || '');
        const nextDir = Object.prototype.hasOwnProperty.call(patch, 'workdir') ? (patch.workdir || '') : (cur.workdir || '');
        if (nextCmd.length > LOOP_CHECK_MAX) return json(400, { error: 'a check command is at most ' + LOOP_CHECK_MAX + ' characters' });
        if (nextCmd.trim() && (nextCmd !== String(cur.checkCmd || '') || nextDir !== String(cur.workdir || ''))
          && !loopCheckAtDesk(req, res, nextDir, nextCmd, { name: deskProofMod.cutPoints(String(cur.name || ''), 60) }, body.checkApproval)) return;
      }
      try { commitLoops(loopjobStore.updateLoop(getLoopJobs(), id, patch, { now: now() })); }
      catch (e) { return json(500, { error: 'could not save: ' + ((e && e.message) || e) }); }
      armLoops(true);
      json(200, { ok: true, loop: loopjob.summarize(loopjobStore.getLoop(getLoopJobs(), id), { now: now() }) });
    }).catch(e => { try { json(400, { error: 'bad request' }); } catch (e2) { failNote('loops.update.reply', e2 || e); } });
  }

  function handleLoopsVerdict(req, res) {
    const json = loopJson(res);
    readBody(req, 1 << 16).then(async raw => {
      let body; try { body = JSON.parse(raw) || {}; } catch (e) { return json(400, { error: 'bad json' }); }
      const id = String(body.id || '');
      try { beginLoopReview(id); } catch (e) { return json(e.status || 409, { error: e.message }); }
      try {
        const loop = loopjobStore.getLoop(getLoopJobs(), id);
        if (!loop) return json(404, { error: 'no such loop' });
        const n = parseInt(body.n, 10);
        const verdict = body.verdict === 'approved' ? 'approved' : (body.verdict === 'rejected' ? 'rejected' : null);
        if (!verdict) return json(400, { error: 'verdict must be "approved" or "rejected"' });
        const target = (loop.iterations || []).find(it => it && it.n === n);
        if (!target) return json(404, { error: 'no iteration #' + body.n + ' on this loop' });
        if (target.outcome !== 'candidate') return json(409, { error: 'iteration #' + n + ' produced nothing to review (' + target.outcome + ')' });
        if (target.verdict) return json(409, { error: 'iteration #' + n + ' was already ' + target.verdict });
        { const below = loopOlderPending(loop, n); if (verdict === 'approved' && below) return json(409, { error: 'review #' + below + ' first — #' + n + ' was built on top of it, so it can only be kept once #' + below + ' is' }); }
        if (String(body.note || '').length > 800) return json(400, { error: 'Shorten feedback to 800 characters. No changes made.' });
        const willCascade = verdict === 'rejected' ? loopjob.stackedAbove(loop, n).map(it => it.n) : [];
        let undone = null;
        if (verdict === 'rejected') {
          try { undone = await loopUndoWork(loop, n); }
          catch (e) { undone = { ok: false, error: 'the undo failed: ' + ((e && e.message) || e) }; }
          if (!undone.ok) {
            return json(409, {
              error: undone.error || 'this iteration could not be undone, so it was not marked rejected',
              undone: false, cascaded: willCascade
            });
          }
        }
        try {
          commitLoops(loopjobStore.recordVerdict(getLoopJobs(), id, n, verdict, { now: now(), note: body.note }));
        } catch (e) { return json(500, { error: 'could not save the verdict: ' + ((e && e.message) || e) }); }
        try {
          autonomyLedger.record({
            source: 'loop', kind: verdict === 'approved' ? 'earn' : 'decline', jobId: id, agentId: loop.agentId,
            reason: 'verdict-' + verdict, binding: 'commander',
            detail: { iteration: n, cascaded: willCascade.length, noted: !!(body.note && String(body.note).trim()) }
          });
        } catch (e) { failNote('loops.verdict.ledger', e); }
        armLoops(true);
        json(200, {
          ok: true, cascaded: willCascade,
          undone: undone ? undone.reverted : [],
          undoCommit: undone ? undone.commit : null,
          undoNote: undone ? undone.note : null,
          branch: loop.branch || null,
          loop: loopjob.summarize(loopjobStore.getLoop(getLoopJobs(), id), { now: now() })
        });
      } finally { loopReviews.delete(id); }
    }).catch(e => { try { json(400, { error: 'bad request' }); } catch (e2) { failNote('loops.verdict.reply', e2 || e); } });
  }

  function handleLoopsControl(req, res) {
    const json = loopJson(res);
    readBody(req, 1 << 16).then(raw => {
      let body; try { body = JSON.parse(raw) || {}; } catch (e) { return json(400, { error: 'bad json' }); }
      const action = String(body.action || '');
      if (action === 'unhalt') {
        if (getLoopsHalted()) {
          try { saveLoopsHalted(false); }
          catch (e) { return json(500, { error: 'could not persist the loop unhalt: ' + ((e && e.message) || e) }); }
          setLoopsHalted(false);
        }
        armLoops(true);
        return json(200, { ok: true, halted: getLoopsHalted(), armed: !!getLoopTimer() });
      }
      const id = String(body.id || '');
      if (loopReviewBusy(id)) return json(409, { error: 'Review in progress; retry when it finishes' });
      if (!loopjobStore.getLoop(getLoopJobs(), id)) return json(404, { error: 'no such loop' });
      if (['pause', 'resume', 'stop'].indexOf(action) < 0) return json(400, { error: 'action must be pause, resume, stop or unhalt' });
      const ts = now();
      if (action !== 'resume') {
        try { loopDriver.abortLease(id, action === 'stop' ? 'stopped by the Commander' : 'paused by the Commander'); } catch (e) { failNote('loops.control.abort', e); }
      }
      try {
        let candidate;
        if (action === 'pause') candidate = loopjobStore.pauseLoop(getLoopJobs(), id, body.reason || 'paused by the Commander', { now: ts });
        else if (action === 'resume') candidate = loopjobStore.resumeLoop(getLoopJobs(), id, { now: ts });
        else if (action === 'stop') candidate = loopjobStore.stopLoop(getLoopJobs(), id, body.reason, { now: ts });
        else return json(400, { error: 'action must be pause, resume, stop or unhalt' });
        commitLoops(candidate);
      } catch (e) { return json(500, { error: 'could not save: ' + ((e && e.message) || e) }); }
      armLoops(true);
      json(200, { ok: true, loop: loopjob.summarize(loopjobStore.getLoop(getLoopJobs(), id), { now: ts }) });
    }).catch(e => { try { json(400, { error: 'bad request' }); } catch (e2) { failNote('loops.control.reply', e2 || e); } });
  }

  function handleLoopsTestCheck(req, res) {
    const json = loopJson(res);
    readBody(req, 4096).then(async raw => {
      let body; try { body = JSON.parse(raw) || {}; } catch (e) { return json(400, { error: 'bad json' }); }
      const root = body.path != null ? path.resolve(String(body.path)) : '';
      const cmd = String(body.cmd || '').trim();
      if (!root || !cmd) return json(400, { error: 'a folder and a command are both required' });
      try { if (!fs.statSync(root).isDirectory()) return json(400, { error: 'not a folder: ' + root }); }
      catch (e) { return json(400, { error: 'that folder does not exist: ' + root }); }
      if (!isBlessedRoot(root)) return json(403, { error: 'that folder is not approved yet — pick it again to approve it' });
      if (cmd.length > LOOP_CHECK_MAX) return json(400, { error: 'a check command is at most ' + LOOP_CHECK_MAX + ' characters' });
      if (!loopCheckAtDesk(req, res, root, cmd, { now: true })) return;
      const checkApproval = loopCheckApproval(root, cmd);
      try {
        const r = await shellRunCommand({
          spawn: childSpawn, cmd, cwd: root, timeoutMs: 120000, maxBytes: LOOP_CHECK_MAX_BYTES,
          clock: { now }, isWin: platform === 'win32'
        });
        const v = loopcheck.verdict({ result: r });
        const out = String(r.out || '');
        const couldNotRun = r.exitCode === 127 ||
          /command not found|is not recognized|no such file or directory|Missing script|ENOENT/i.test(out);
        json(200, {
          ok: true, passed: v.passed, summary: v.summary,
          exitCode: r.exitCode, timedOut: !!r.timedOut,
          couldNotRun: !v.passed && couldNotRun,
          alreadyGreen: v.passed,
          checkApproval
        });
      } catch (e) { json(200, { ok: false, error: 'could not run it — ' + ((e && e.message) || e), checkApproval }); }
    }).catch(e => { try { json(400, { error: 'bad request' }); } catch (e2) { failNote('loops.testcheck.reply', e2 || e); } });
  }

  function handleLoopsDetect(req, res) {
    const json = loopJson(res);
    readBody(req, 4096).then(raw => {
      let body; try { body = JSON.parse(raw) || {}; } catch (e) { return json(400, { error: 'bad json' }); }
      const root = body.path != null ? path.resolve(String(body.path)) : '';
      if (!root) return json(400, { error: 'a folder is required' });
      try { if (!fs.statSync(root).isDirectory()) return json(400, { error: 'not a folder: ' + root }); }
      catch (e) { return json(400, { error: 'that folder does not exist: ' + root }); }
      const d = detectCheckCommand(root);
      json(200, { ok: true, root, cmd: d.cmd, why: d.why, files: loopProjectFiles(root, 12).length });
    }).catch(e => { try { json(400, { error: 'bad request' }); } catch (e2) { failNote('loops.detect.reply', e2 || e); } });
  }

  function handleLoopsRemove(req, res) {
    const json = loopJson(res);
    readBody(req, 4096).then(raw => {
      let body; try { body = JSON.parse(raw) || {}; } catch (e) { return json(400, { error: 'bad json' }); }
      const id = String(body.id || '');
      if (loopReviewBusy(id)) return json(409, { error: 'Review in progress; retry when it finishes' });
      if (!loopjobStore.getLoop(getLoopJobs(), id)) return json(404, { error: 'no such loop' });
      try { loopDriver.abortLease(id, 'removed by the Commander'); } catch (e) { failNote('loops.remove.abort', e); }
      try { commitLoops(loopjobStore.removeLoop(getLoopJobs(), id)); }
      catch (e) { return json(500, { error: 'could not save: ' + ((e && e.message) || e) }); }
      if (!anyLiveLoop()) disarmLoops();
      json(200, { ok: true });
    }).catch(e => { try { json(400, { error: 'bad request' }); } catch (e2) { failNote('loops.remove.reply', e2 || e); } });
  }

  return {
    routes: [
      { m: 'GET', exact: '/api/loops', h: handleLoopsList },
      { m: 'POST', exact: '/api/loops', h: handleLoopsCreate },
      { m: 'POST', exact: '/api/loops/update', h: handleLoopsUpdate },
      { m: 'POST', exact: '/api/loops/verdict', h: handleLoopsVerdict },
      { m: 'POST', exact: '/api/loops/control', h: handleLoopsControl },
      { m: 'POST', exact: '/api/loops/remove', h: handleLoopsRemove },
      { m: 'POST', exact: '/api/loops/detect', h: handleLoopsDetect },
      { m: 'POST', exact: '/api/loops/testcheck', h: handleLoopsTestCheck }
    ]
  };
}

module.exports = { makeLoopsRoutes };
