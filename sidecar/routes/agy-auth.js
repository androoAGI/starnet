/* sidecar/routes/agy-auth.js — the ANTIGRAVITY card's routes: is the user's own `agy` installed, is it signed in, what is
   left on its plan, and SIGN IN (which runs agy's own `agy acp --login`: Google's page opens in the person's browser and agy
   keeps the sign-in). StarNet never sees, stores or returns an Antigravity credential; every answer here is what agy itself
   said. 200-always JSON.

     GET  /api/auth/antigravity/status   -> { installed, version, signedIn, plan: [{ name, buckets }], signingIn, checkedAt, error? }
     POST /api/auth/antigravity/start    -> { status: 'pending' | 'connected' | 'error', error?, code? }
     POST /api/auth/antigravity/poll     -> { status: 'pending' | 'connected' | 'error', error? }
     POST /api/auth/antigravity/cancel   -> { ok: true }
     GET  /api/auth/antigravity/models   -> { models: [{ id, name }], source: 'agy' | 'none', error? }   agy's own live list

   peek() -> the last status answer, or null before the first (and starts a fresh read when it is stale): the run host's
   provider readiness reads it synchronously, so ANTIGRAVITY reads ready only while agy itself says it is signed in.

   makeAgyAuthRoutes({ host, now, respondJson, failNote, onUsage?, setTimer?, clearTimer?, ttlMs?, cacheMs? })
   (onUsage(groups): every signed-in `agy usage` answer, for SETTINGS › USAGE — sub-usage.js observeAgy)
     -> { routes, status(force?), peek(), models(), shutdown() } */
'use strict';

function makeAgyAuthRoutes(deps) {
  const { host, respondJson, failNote } = deps;
  const now = typeof deps.now === 'function' ? deps.now : () => 0;
  const setTimer = deps.setTimer || setTimeout;
  const clearTimer = deps.clearTimer || clearTimeout;
  const ttlMs = deps.ttlMs || 10 * 60 * 1000;      // an abandoned sign-in is ended, never left waiting
  const cacheMs = deps.cacheMs || 30 * 1000;       // `agy usage` starts a process: the card's polls share one answer
  // signedIn is null when usage cannot establish either state. Never forward raw CLI errors.
  const checkFailed = 'Could not check Antigravity sign-in. Try again.';
  let generation = 0;   // cancel, shutdown and a newer start supersede even a preflight with no child yet
  let login = null;     // { child, exit: null | { code }, timer }
  let cached = null, cachedAt = 0, pending = null;
  let modelsCached = null, modelsAt = 0, modelsPending = null, modelEpoch = 0;
  const modelsMs = deps.modelsMs || 5 * 60 * 1000;   // `agy models` asks Google: the pickers share one answer for 5 minutes

  async function status(force) {
    if (!force && cached && now() - cachedAt < cacheMs) return Object.assign({}, cached, { signingIn: !!(login && !login.exit) });
    if (pending) return pending;
    pending = (async () => {
      const installed = host.installed();
      let out = { installed, version: '', signedIn: false, plan: [], checkedAt: now() };
      if (installed) {
        const [version, probe] = await Promise.allSettled([host.version(), host.usage()]);
        const usage = probe.value || {};
        const signedOut = /\b(?:authentication required|not (?:logged|signed) in|log ?in with google|unauthenticated)\b/i.test(usage.error || '');
        const signedIn = usage.signedIn ? true : signedOut ? false : null;
        out = { installed, version: version.value || '', signedIn, plan: signedIn ? usage.groups || [] : [], checkedAt: now() };
        if (signedIn === null) out.error = checkFailed;
        if (usage.signedIn && typeof deps.onUsage === 'function') { try { deps.onUsage(usage.groups || []); } catch (e) { failNote('agy.usage.observe', e); } }
      }
      if (!out.signedIn || !cached || !cached.signedIn) { ++modelEpoch; modelsCached = null; modelsPending = null; }
      cached = out; cachedAt = now();
      return Object.assign({}, out, { signingIn: !!(login && !login.exit) });
    })().finally(() => { pending = null; });
    return pending;
  }

  // What a person asks now is answered from now: a reading already on its way (each run's end takes one) can be older than a sign-out.
  async function fresh() { if (pending) await pending; return status(true); }

  function peek() {
    if (!cached || now() - cachedAt >= cacheMs) status(false).catch(e => failNote('agy.status.peek', e));
    return cached ? Object.assign({}, cached) : null;
  }

  async function models() {
    if (modelsCached && now() - modelsAt < modelsMs) return modelsCached;
    if (modelsPending) return modelsPending;
    const epoch = modelEpoch;
    modelsPending = (async () => {
      if (!host.installed()) return { models: [], source: 'none', error: 'Antigravity (agy) is not installed on this computer.' };
      const r = await host.models();
      const out = r.ok ? { models: r.models, source: 'agy' } : { models: [], source: 'none', error: String(r.error || 'agy gave no model list').slice(0, 200) };
      if (epoch !== modelEpoch) return { models: [], source: 'none', error: 'Antigravity sign-in changed. Check again.' };
      if (r.ok) { modelsCached = out; modelsAt = now(); }
      return out;
    })().finally(() => { if (epoch === modelEpoch) modelsPending = null; });
    return modelsPending;
  }

  function endLogin() {
    generation++;
    if (!login) return;
    if (login.timer) { clearTimer(login.timer); login.timer = null; }
    host.killTree(login.child);
    login = null;
  }

  async function start() {
    if (!host.installed()) return { status: 'error', code: 'agy_not_installed', error: 'Antigravity (agy) is not installed on this computer. Install it from antigravity.google, then press SIGN IN.' };
    const attempt = ++generation;
    const st = await fresh();
    if (attempt !== generation) return { status: 'error', code: 'agy_cancelled', error: 'Antigravity sign-in cancelled.' };
    if (st.signedIn === null) return { status: 'error', code: 'agy_check_failed', error: checkFailed };
    if (st.signedIn) return { status: 'connected' };
    endLogin();
    let child;
    try { child = host.login(); }
    catch (e) { failNote('agy.login.start', e); return { status: 'error', code: 'agy_login_failed', error: 'Antigravity could not start its sign-in: ' + String((e && e.message) || e).slice(0, 200) }; }
    const flow = { child, exit: null, timer: null };
    login = flow;
    child.on('exit', code => { flow.exit = { code }; cachedAt = 0; });
    child.on('error', e => { flow.exit = { code: -1, error: String((e && e.message) || e) }; });
    flow.timer = setTimer(() => { if (login === flow) endLogin(); }, ttlMs);
    if (flow.timer && typeof flow.timer.unref === 'function') flow.timer.unref();
    return { status: 'pending' };
  }

  async function poll() {
    if (!login) { const st = await fresh(); return { status: st.signedIn ? 'connected' : 'error', error: st.signedIn ? undefined : st.error || 'No sign-in is running.' }; }
    if (!login.exit) return { status: 'pending' };
    const ended = login; login = null;
    if (ended.timer) clearTimer(ended.timer);
    const st = await fresh();   // a reading begun before the child exited cannot confirm this login
    if (st.signedIn === null) return { status: 'error', code: 'agy_check_failed', error: checkFailed };
    if (st.signedIn) return { status: 'connected' };
    return { status: 'error', error: ended.exit.error ? ('Antigravity sign-in failed: ' + ended.exit.error) : 'Antigravity is still not signed in. Finish the Google sign-in in your browser, then press SIGN IN again.' };
  }

  const wrap = fn => async (req, res) => {
    let r;
    try { r = await fn(req); } catch (e) { failNote('agy.auth.route', e); r = { status: 'error', error: 'The station could not ask Antigravity.' }; }
    return respondJson(res, 200, r);
  };
  const routes = [
    { m: 'GET', qsplit: '/api/auth/antigravity/status', h: wrap(req => {
      const retry = req && /[?&]refresh=1(?:&|$)/.test(req.url || '');
      if (retry) { ++modelEpoch; modelsCached = null; modelsPending = null; }
      return retry || (cached && cached.signedIn === null) ? fresh() : status(false);
    }) },
    { m: 'POST', exact: '/api/auth/antigravity/start', h: wrap(start) },
    { m: 'POST', exact: '/api/auth/antigravity/poll', h: wrap(poll) },
    { m: 'GET', qsplit: '/api/auth/antigravity/models', h: wrap(models) },
    { m: 'POST', exact: '/api/auth/antigravity/cancel', h: wrap(async () => { endLogin(); return { ok: true }; }) }
  ];
  return { routes, status, peek, models, shutdown: endLogin };
}

module.exports = { makeAgyAuthRoutes };
