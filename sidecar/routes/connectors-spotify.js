/* sidecar/routes/connectors-spotify.js — MCP Connectors CRUD/OAuth and Spotify PKCE OAuth routes. */
'use strict';

const mcpAccount = require('../mcp/account.js');

function makeConnectorsSpotifyRoutes(deps) {
  const {
    now, crypto, readBody, readJsonBody, failNote, swallow, ENV,
    startFreshConnectorStorage, connectorStorageSnapshot, connectedConnectorSnapshot,
    getBrowserProfileHolder, browserProfileWaiters,
    connectorCatalog, getConnectorConfigs, getConnectorOauth, connectorStateMod,
    annotateConnectorAvailability, googleConnectorDeferred, googleDeferredMessage, googleClientConfig,
    persistConnectorState, persistConnectorRemoval, adoptConnectorState, configureConnectorCfg,
    connectors, sameEndpoint, agentRoster, executionEnvironment, configExport, gmailImapTransport,
    connectorOauthAttempts, connectorOauthPending, githubDeviceFlow, resolveConnectorOauthTarget,
    getConnectorStorageError, connectorVault, CONNECTOR_OAUTH_FLOW_MS, CONNECTOR_OAUTH_LEG_MS,
    getConnectorResetGeneration, connectorOauthClient, CONNECTOR_OAUTH_REDIRECT, mcpOauth,
    connectorOauthFetch, connectorOauthPublicUrl, forgetOauthClient, signedInConfig,
    spotifyStore, spotifyPending, spotifyPkce, SPOTIFY_REDIRECT
  } = deps;

  async function handleConnectorStorageStartFresh(req, res) {
    const json = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
    let body; try { body = JSON.parse(await readBody(req, 1024)) || {}; } catch (e) { return json(400, { error: 'bad json' }); }
    if (body.confirm !== true) return json(400, { error: 'START FRESH needs { confirm: true }' });
    const r = await startFreshConnectorStorage();
    if (!r.ok) return json(r.status || 500, { ok: false, error: r.error });
    return json(200, { ok: true, movedTo: r.movedTo, moved: r.moved, previous: r.previous || [], credentialStorage: connectorStorageSnapshot() });
  }

  function handleConnectorsList(req, res) {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({
      connectors: connectedConnectorSnapshot(),
      credentialStorage: connectorStorageSnapshot(),
      browserSession: { busy: !!getBrowserProfileHolder(), waitingRunIds: Array.from(browserProfileWaiters) }
    }));
  }

  function handleConnectorCatalog(req, res) {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    const payload = connectorCatalog.browse((getConnectorConfigs() || []).map(c => c && { id: c.id, url: c.url || '' }));
    payload.connectors.forEach(annotateConnectorAvailability);
    payload.groups.forEach(g => g.connectors.forEach(annotateConnectorAvailability));
    res.end(JSON.stringify(payload));
  }

  async function handleConnectorOauthClient(req, res) {
    const json = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
    let body; try { body = JSON.parse(await readBody(req, 8192)) || {}; } catch (e) { return json(400, { error: 'bad json' }); }
    const entry = connectorCatalog.get(String(body.id || '').trim());
    if (!entry || !entry.staticOauth) return json(400, { error: 'not a pre-registered-client connector' });
    if (googleConnectorDeferred(entry)) return json(503, { error: googleDeferredMessage(entry), code: 'google_release_deferred' });
    const as = entry.staticOauth.authorizationServer;
    const clientId = String(body.clientId || '').trim();
    const clientSecret = String(body.clientSecret || '').trim();
    if (!/^[\x21-\x7e]{6,256}$/.test(clientId)) return json(400, { error: 'that does not look like a client ID' });
    if (!clientSecret) return json(400, { error: 'legacy Web application registration requires a client secret' });
    if (clientSecret && !/^[\x21-\x7e]{6,512}$/.test(clientSecret)) return json(400, { error: 'that does not look like a client secret' });
    const client = { clientId, clientSecret, tokenEndpointAuthMethod: clientSecret ? 'client_secret_post' : 'none', at: now() };
    const next = connectorStateMod.withOauthClient(connectorStateMod.envelope(getConnectorConfigs(), getConnectorOauth()), as, client);
    if (!persistConnectorState(next.configs, next.oauth)) return json(500, { error: 'could not save the client to disk — check the sidecar console' });
    adoptConnectorState(next);
    return json(200, { ok: true, saved: true, authorizationServer: as });
  }

  async function handleConnectorUpsert(req, res) {
    const json = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
    let body; try { body = JSON.parse(await readBody(req, 1 << 16)) || {}; } catch (e) { return json(400, { error: 'bad json' }); }
    const id = String(body.id || '').trim();
    if (!/^[A-Za-z0-9_-]{1,40}$/.test(id)) return json(400, { error: 'connector id must be 1-40 chars of [A-Za-z0-9_-]' });
    const connectorConfigs = getConnectorConfigs();
    const connectorOauth = getConnectorOauth();
    const prev = connectorConfigs.find(c => c.id === id) || {};
    const transport = String(body.transport || prev.transport || (body.command ? 'stdio' : 'http')).toLowerCase();
    if (transport !== 'http' && transport !== 'stdio') return json(400, { error: 'connector transport must be "http" or "stdio"' });
    const shownPrev = prev.id ? (connectors.status(id) || {}) : {};
    if (transport === 'http' && prev.url && typeof body.url === 'string' && shownPrev.url && body.url.trim() === shownPrev.url) body.url = prev.url;
    const oauth = transport === 'http' && ('oauth' in body ? body.oauth === true : prev.oauth === true);
    const url = String(body.url || (transport === 'http' ? (prev.url || '') : '')).trim();
    const command = String(body.command || (transport === 'stdio' ? (prev.command || '') : '')).trim();
    if (transport === 'http' && !url) return json(400, { error: 'a server URL is required' });
    const selectedFileToggle = googleClientConfig.isSelectedFiles(prev) && transport === 'http' && url === prev.url && oauth &&
      Object.keys(body).every(k => ['id', 'transport', 'enabled'].includes(k));
    if (!selectedFileToggle && googleConnectorDeferred({ transport, url })) return json(503, { ok: false, saved: false, error: googleDeferredMessage({ url }), code: 'google_release_deferred' });
    if (transport === 'stdio' && !command) return json(400, { error: 'a stdio command is required' });
    const agentId = String(body.agentId || (transport === 'stdio' ? (prev.agentId || '') : '')).trim();
    const cwd = transport === 'stdio' ? String(Object.prototype.hasOwnProperty.call(body, 'cwd') ? body.cwd : (prev.cwd || '')).trim() : '';
    const sameService = !!(prev && prev.id && transport === prev.transport && (
      (transport === 'http' && sameEndpoint(url, prev.url)) ||
      (transport === 'stdio' && command === String(prev.command || '') && agentId === String(prev.agentId || '') && cwd === String(prev.cwd || ''))
    ));
    if (transport === 'stdio') {
      const enabling = body.enabled !== false;
      if (!/^[A-Za-z0-9_-]{1,40}$/.test(agentId) || (enabling && !agentRoster.has(agentId))) {
        return json(400, { ok: false, saved: false, connected: false, code: 'STDIO_AGENT_REQUIRED', error: 'choose an existing Safe Cell agent for this stdio server' });
      }
      const owner = agentRoster.get(agentId) || {};
      if (enabling && (owner.executionProfile !== 'safe-cell' || executionEnvironment.backendIdFor(agentId) !== 'docker')) {
        return json(409, { ok: false, saved: false, connected: false, code: 'SAFE_CELL_REQUIRED', error: 'agent "' + agentId + '" must use the Safe Cell execution profile before it can own a stdio MCP server' });
      }
    }
    let parsedHttpUrl = null;
    if (transport === 'http') {
      try { parsedHttpUrl = new URL(url); } catch (e) { parsedHttpUrl = null; }
      if (!parsedHttpUrl || (parsedHttpUrl.protocol !== 'http:' && parsedHttpUrl.protocol !== 'https:')) {
        return json(400, { ok: false, saved: false, connected: false, code: 'INVALID_URL', error: 'connector URL must start with http:// or https://' });
      }
      if (oauth && (parsedHttpUrl.protocol !== 'https:' || parsedHttpUrl.username || parsedHttpUrl.password)) {
        return json(400, { ok: false, saved: false, connected: false, code: 'OAUTH_HTTPS_REQUIRED', error: 'custom OAuth connectors require an https:// server URL without embedded credentials' });
      }
    }
    if (sameService && Array.isArray(body.args) && Array.isArray(prev.args) && Array.isArray(shownPrev.args) && body.args.length === prev.args.length) {
      body.args = body.args.map((a, i) => (String(a) === String(shownPrev.args[i]) ? prev.args[i] : a));
    }
    if (sameService && body.headers && typeof body.headers === 'object' && !Array.isArray(body.headers) && prev.headers && typeof prev.headers === 'object') {
      const shownH = (shownPrev.headers && typeof shownPrev.headers === 'object') ? shownPrev.headers : {};
      const prevKey = k => Object.keys(prev.headers).find(p => p.toLowerCase() === String(k).toLowerCase());
      const restored = {};
      for (const k of Object.keys(body.headers)) {
        const v = String(body.headers[k] == null ? '' : body.headers[k]), pk = prevKey(k);
        restored[k] = (pk && (v === '' || v === '<redacted>' || v === shownH[pk])) ? prev.headers[pk] : body.headers[k];
      }
      body.headers = restored;
    }
    let args = sameService && Array.isArray(prev.args) ? prev.args.slice() : [];
    if ('args' in body) {
      if (!Array.isArray(body.args)) return json(400, { error: 'stdio args must be an array' });
      if (body.args.length > configExport.MAX_CONNECTOR_ARGS) return json(400, { error: 'stdio args cannot exceed ' + configExport.MAX_CONNECTOR_ARGS + ' entries' });
      if (body.args.some(a => String(a == null ? '' : a).length > configExport.MAX_CONNECTOR_ARG_LENGTH)) return json(400, { error: 'each stdio argument must be at most ' + configExport.MAX_CONNECTOR_ARG_LENGTH + ' characters' });
      args = body.args.map(a => String(a == null ? '' : a));
    }
    const argsMatchPrevious = sameService && Array.isArray(prev.args) && args.length === prev.args.length && args.every((a, i) => String(a) === String(prev.args[i]));
    let env = argsMatchPrevious && prev.env && typeof prev.env === 'object' ? Object.assign({}, prev.env) : {};
    if ('env' in body) {
      if (!body.env || typeof body.env !== 'object' || Array.isArray(body.env)) return json(400, { error: 'stdio env must be an object' });
      if (!configExport.validConnectorMap(body.env)) return json(400, { error: 'stdio env is invalid or exceeds supported limits' });
      env = {};
      for (const k of Object.keys(body.env)) env[k] = String(body.env[k] == null ? '' : body.env[k]);
    }
    let headers = sameService && prev.headers && typeof prev.headers === 'object' ? Object.assign({}, prev.headers) : {};
    if ('headers' in body) {
      if (!body.headers || typeof body.headers !== 'object' || Array.isArray(body.headers)) return json(400, { error: 'http headers must be an object' });
      if (!configExport.validConnectorMap(body.headers)) return json(400, { error: 'http headers are invalid or exceed supported limits' });
      headers = {};
      for (const k of Object.keys(body.headers)) headers[String(k)] = String(body.headers[k] == null ? '' : body.headers[k]);
    }
    let token = transport === 'http' && !oauth ? (('token' in body && body.token !== '') ? String(body.token) : (sameService ? (prev.token || '') : '')) : '';
    if (transport === 'http' && gmailImapTransport.productForUrl(url) && 'token' in body && body.token !== '') {
      try { token = gmailImapTransport.normalizeCredential(token); }
      catch (e) { return json(400, { ok: false, saved: false, connected: false, code: 'GMAIL_APP_PASSWORD_INVALID', error: e.message }); }
    }
    if (oauth) {
      for (const k of Object.keys(headers)) if (String(k).toLowerCase() === 'authorization') delete headers[k];
    }
    const catalogEntry = connectorCatalog.get(id);
    const canonicalCatalogEndpoint = catalogEntry && String(catalogEntry.url || '').replace(/\/+$/, '').toLowerCase()
      === String(url || '').replace(/\/+$/, '').toLowerCase();
    if (transport === 'http' && canonicalCatalogEndpoint && catalogEntry.keyHeader && token) {
      headers[catalogEntry.keyHeader] = token;
      token = '';
    }
    let timeoutMs = (typeof prev.timeoutMs === 'number' && prev.timeoutMs > 0) ? prev.timeoutMs : undefined;
    if ('timeout' in body || 'timeoutMs' in body) {
      const raw = ('timeoutMs' in body) ? body.timeoutMs : body.timeout;
      if (raw === '' || raw == null) { timeoutMs = undefined; }
      else {
        const n = Number(raw);
        if (!isFinite(n) || n <= 0) return json(400, { error: 'timeout must be a positive number of milliseconds' });
        timeoutMs = Math.max(1000, Math.min(600000, Math.round(n)));
      }
    }
    const cfg = {
      id, transport, url: transport === 'http' ? url : '', token,
      command: transport === 'stdio' ? command : '', args: transport === 'stdio' ? args : [], cwd,
      env: transport === 'stdio' ? env : {}, agentId: transport === 'stdio' ? agentId : '',
      headers: transport === 'http' ? headers : {}, label: String(body.label || prev.label || id),
      enabled: body.enabled !== false
    };
    const missing = new Set(sameService && Array.isArray(prev.missingFields) ? prev.missingFields : []);
    for (const field of Array.from(missing)) {
      if (field.indexOf('args:') === 0 && Array.isArray(body.args)) {
        const i = Number(field.slice(5));
        if (Number.isInteger(i) && i >= 0 && i < body.args.length && String(body.args[i]) !== '' && String(body.args[i]) !== '<redacted>') missing.delete(field);
      } else if (field.indexOf('env:') === 0 && body.env && typeof body.env === 'object' && !Array.isArray(body.env)) {
        const key = field.slice(4);
        if (Object.prototype.hasOwnProperty.call(body.env, key) && String(body.env[key]) !== '' && String(body.env[key]) !== '<redacted>') missing.delete(field);
      } else if (field.indexOf('header:') === 0 && body.headers && typeof body.headers === 'object' && !Array.isArray(body.headers)) {
        const key = field.slice(7);
        if (Object.prototype.hasOwnProperty.call(body.headers, key) && String(body.headers[key]) !== '' && String(body.headers[key]) !== '<redacted>') missing.delete(field);
      } else if (field === 'token' && Object.prototype.hasOwnProperty.call(body, 'token') && String(body.token || '') !== '' && String(body.token) !== '<redacted>') {
        missing.delete(field);
      } else if (field === 'url:auth' && Object.prototype.hasOwnProperty.call(body, 'url') && parsedHttpUrl && !parsedHttpUrl.username && !parsedHttpUrl.password) {
        missing.delete(field);
      } else if (field === 'oauth' && oauth && connectorOauth.byId[id]) {
        missing.delete(field);
      }
    }
    cfg.missingFields = Array.from(missing);
    if (cfg.missingFields.length) cfg.enabled = false;
    if (timeoutMs) cfg.timeoutMs = timeoutMs;
    if (oauth) cfg.oauth = true;
    let nextState = connectorStateMod.upsertConfig(connectorStateMod.envelope(connectorConfigs, connectorOauth), cfg);
    if (!oauth || !sameService) nextState = connectorStateMod.withOauthEntry(nextState, id, null);
    if (!persistConnectorState(nextState.configs, nextState.oauth)) {
      return json(500, { ok: false, saved: false, connected: false, error: 'connector configuration could not be saved' });
    }
    adoptConnectorState(nextState);
    let result; try { result = await configureConnectorCfg(cfg); } catch (e) { result = { ok: false, state: 'error', error: (e && e.message) || 'configure failed' }; }
    const status = connectors.status(id);
    if (result.ok) return json(200, Object.assign({ saved: true, connected: status.state === 'up', status, incomplete: cfg.missingFields.length > 0, missingFields: cfg.missingFields }, result));
    const detail = String(result.error || (status && status.detail) || 'connection failed');
    json(200, Object.assign({}, result, { ok: false, saved: true, connected: false, state: 'error', status, error: 'saved, but not connected — ' + detail }));
  }

  async function handleConnectorRemove(req, res) {
    const json = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
    let body; try { body = JSON.parse(await readBody(req, 4096)) || {}; } catch (e) { return json(400, { error: 'bad json' }); }
    const id = String(body.id || '').trim();
    if (!id) return json(400, { error: 'connector id is required' });
    const next = connectorStateMod.removeConnector(connectorStateMod.envelope(getConnectorConfigs(), getConnectorOauth()), id);
    if (!persistConnectorRemoval(next.configs, next.oauth)) {
      return json(500, { ok: false, saved: false, removed: false, error: 'connector removal could not be verified in both protected recovery copies; the active connector was left unchanged' });
    }
    adoptConnectorState(next);
    for (const [attemptId, a] of connectorOauthAttempts) {
      if (a && a.id === id) { try { a.controller.abort(); } catch (e) { failNote('connectors.remove.abort', e); } connectorOauthAttempts.delete(attemptId); }
    }
    for (const [state, p] of connectorOauthPending) if (p && p.id === id) connectorOauthPending.delete(state);
    githubDeviceFlow.cancel('', id);
    let runtimeRemoved = true, detail = '';
    try { await connectors.remove(id); }
    catch (e) { runtimeRemoved = false; detail = (e && e.message) || 'runtime cleanup failed'; }
    return json(200, { ok: true, saved: true, removed: true, runtimeRemoved, detail: detail || undefined });
  }

  async function handleConnectorRefresh(req, res) {
    const json = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
    let body; try { body = JSON.parse(await readBody(req, 4096)) || {}; } catch (e) { return json(400, { error: 'bad json' }); }
    const id = String(body.id || '').trim();
    const cfg = getConnectorConfigs().find(c => c && c.id === id);
    let result;
    try { result = cfg ? await configureConnectorCfg(cfg) : await connectors.refresh(id); }
    catch (e) { result = { ok: false, state: 'error', error: (e && e.message) || 'refresh failed' }; }
    json(200, Object.assign({ status: connectors.status(id) }, result));
  }

  async function handleConnectorOauthStart(req, res) {
    const json = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
    let body; try { body = JSON.parse(await readBody(req, 4096)) || {}; } catch (e) { return json(400, { error: 'bad json' }); }
    const connectorConfigs = getConnectorConfigs();
    const connectorOauth = getConnectorOauth();
    const target = resolveConnectorOauthTarget(String(body.id || '').trim(), connectorCatalog, connectorConfigs);
    if (target.error) return json(target.status || 400, { error: target.error });
    const entry = target.entry;
    const storageErr = getConnectorStorageError();
    if (storageErr) return json(503, { error: storageErr, code: 'connector_storage_locked', signInAvailable: false });
    if (googleClientConfig.isSelectedFiles(entry) && !connectorVault.protected) return json(503, { error: 'Selected Google files requires encrypted credential storage in the StarNet desktop app.', code: 'connector_storage_required' });
    if (googleConnectorDeferred(entry)) return json(503, { error: googleDeferredMessage(entry), code: 'google_release_deferred', signInAvailable: false });
    if (googleClientConfig.signInHeld(entry, { saved: googleClientConfig.connectionSaved(entry, connectorConfigs) })) return json(503, { error: annotateConnectorAvailability(Object.assign({}, entry, { googleApi: true })).signInMessage, code: 'google_signin_held', signInAvailable: false });
    const rawAttempt = String(body.attemptId || '').trim();
    const attemptId = /^[A-Za-z0-9_-]{8,80}$/.test(rawAttempt) ? rawAttempt : crypto.randomBytes(12).toString('hex');
    if (connectorOauthAttempts.has(attemptId)) return json(409, { error: 'this sign-in attempt is already running', attemptId });
    const controller = new AbortController();
    const deadlineAt = now() + CONNECTOR_OAUTH_FLOW_MS;
    const generation = getConnectorResetGeneration();
    const attempt = { id: entry.id, controller };
    connectorOauthAttempts.set(attemptId, attempt);
    const assertCurrent = () => {
      if (generation !== getConnectorResetGeneration() || controller.signal.aborted) throw new Error('Sign-in cancelled.');
    };
    let completed = false;
    const abortOnClose = () => { if (!completed) controller.abort(); };
    req.once('aborted', abortOnClose);
    res.once('close', abortOnClose);
    const net = { signal: controller.signal, timeoutMs: CONNECTOR_OAUTH_LEG_MS, deadlineAt, now };
    try {
      if (entry.deviceFlow) {
        const result = await githubDeviceFlow.start(attemptId, entry.id, controller.signal);
        assertCurrent();
        completed = true;
        return json(200, result);
      }
      if (entry.staticOauth && entry.staticOauth.authorizationEndpoint) {
        const so = entry.staticOauth;
        const as = so.authorizationServer || new URL(so.authorizationEndpoint).origin;
        const cached = connectorOauthClient(as);
        if (!cached.clientId) {
          completed = true;
          return json(503, { error: googleClientConfig.UNAVAILABLE, code: 'google_signin_unavailable', signInAvailable: false });
        }
        const method = cached.tokenEndpointAuthMethod || (cached.clientSecret ? 'client_secret_post' : 'none');
        const verifier = mcpOauth.makeVerifier(crypto.randomBytes(48));
        const state = crypto.randomBytes(16).toString('hex');
        for (const [key, p] of connectorOauthPending) if (p.id === entry.id) connectorOauthPending.delete(key);
        connectorOauthPending.set(state, {
          id: entry.id, attemptId, generation, label: entry.name, verifier,
          clientId: cached.clientId, clientSecret: cached.clientSecret || '', tokenEndpointAuthMethod: method,
          tokenEndpoint: so.tokenEndpoint, authorizationServer: as, resource: '',
          serverUrl: entry.url, redirectUri: CONNECTOR_OAUTH_REDIRECT, at: now(),
          googleApi: !!entry.googleApi, requiredScopes: so.scopes,
          originalConfig: JSON.stringify(getConnectorConfigs().find(c => c && c.id === entry.id) || null),
          originalGrant: JSON.stringify(getConnectorOauth().byId[entry.id] || null)
        });
        for (const [k, v] of connectorOauthPending) { if (now() - (v.at || 0) > 600000) connectorOauthPending.delete(k); }
        const authUrl = mcpOauth.buildAuthorizeUrl({
          authorizationEndpoint: so.authorizationEndpoint, clientId: cached.clientId,
          redirectUri: CONNECTOR_OAUTH_REDIRECT, challenge: mcpOauth.challengeOf(verifier), state,
          scope: so.scopes, extraParams: so.extraAuthParams
        });
        completed = true;
        return json(200, { url: authUrl, attemptId });
      }
      // best-effort: read the 401 WWW-Authenticate pointer (discover() falls back to the default PRM url if absent).
      let www = '';
      try {
        www = await mcpOauth.withDeadline(net, async signal => {
          const pr = await connectorOauthFetch(entry.url, {
            method: 'POST', signal, redirect: 'manual',
            headers: { 'Content-Type': 'application/json', 'Accept': 'application/json, text/event-stream' },
            body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'StarNet', version: '1' } } })
          });
          try { return (pr.headers && pr.headers.get && pr.headers.get('www-authenticate')) || ''; }
          finally { await mcpOauth.discardResponse(pr); }
        }, 'connector authorization probe');
      } catch (e) { www = ''; }
      const disc = await mcpOauth.discover({ fetchImpl: connectorOauthFetch, serverUrl: entry.url, wwwAuthenticate: www, signal: controller.signal, timeoutMs: CONNECTOR_OAUTH_LEG_MS, deadlineAt, now: net.now });
      assertCurrent();
      const requiredAuthMethod = mcpOauth.chooseTokenEndpointAuthMethod(disc.tokenEndpointAuthMethods);
      const cachedClient = getConnectorOauth().clients[disc.authorizationServer] || {};
      let clientId = cachedClient.clientId || '';
      let clientSecret = cachedClient.clientSecret || '';
      let tokenEndpointAuthMethod = cachedClient.tokenEndpointAuthMethod || requiredAuthMethod;
      const redirectMoved = !!clientId && cachedClient.redirectUri !== CONNECTOR_OAUTH_REDIRECT;
      if (!clientId || redirectMoved || tokenEndpointAuthMethod !== requiredAuthMethod || (requiredAuthMethod !== 'none' && !clientSecret)) {
        if (!disc.registrationEndpoint) return json(502, { error: 'this server needs a pre-registered OAuth client (no dynamic registration)' });
        const reg = await mcpOauth.registerClient({
          fetchImpl: connectorOauthFetch, registrationEndpoint: disc.registrationEndpoint,
          redirectUri: CONNECTOR_OAUTH_REDIRECT, clientName: 'StarNet', tokenEndpointAuthMethod: requiredAuthMethod,
          signal: controller.signal, timeoutMs: CONNECTOR_OAUTH_LEG_MS, deadlineAt, now: net.now
        });
        assertCurrent();
        clientId = reg.clientId;
        clientSecret = reg.clientSecret;
        tokenEndpointAuthMethod = reg.tokenEndpointAuthMethod;
        const nextClientState = connectorStateMod.withOauthClient(connectorStateMod.envelope(getConnectorConfigs(), getConnectorOauth()), disc.authorizationServer,
          { clientId: clientId, clientSecret: clientSecret, tokenEndpointAuthMethod: tokenEndpointAuthMethod, redirectUri: CONNECTOR_OAUTH_REDIRECT, at: now() });
        if (persistConnectorState(nextClientState.configs, nextClientState.oauth)) adoptConnectorState(nextClientState);
        else console.warn('[connectors] DCR clientId cache not persisted for ' + disc.authorizationServer + ' — a later sign-in will re-register a fresh client.');
      }
      const verifier = mcpOauth.makeVerifier(crypto.randomBytes(48));
      const state = crypto.randomBytes(16).toString('hex');
      if (target.custom) await connectorOauthPublicUrl(disc.authorizationEndpoint);
      assertCurrent();
      connectorOauthPending.set(state, {
        id: entry.id, attemptId, generation, label: entry.name, custom: target.custom === true, verifier, clientId,
        clientSecret, tokenEndpointAuthMethod, tokenEndpoint: disc.tokenEndpoint,
        authorizationServer: disc.authorizationServer, resource: disc.resource,
        serverUrl: entry.url, redirectUri: CONNECTOR_OAUTH_REDIRECT, at: now()
      });
      for (const [k, v] of connectorOauthPending) { if (now() - (v.at || 0) > 600000) connectorOauthPending.delete(k); }
      const url = mcpOauth.buildAuthorizeUrl({ authorizationEndpoint: disc.authorizationEndpoint, clientId, redirectUri: CONNECTOR_OAUTH_REDIRECT, challenge: mcpOauth.challengeOf(verifier), state, resource: disc.resource, scope: disc.resourceScopes });
      completed = true;
      json(200, { url, attemptId });
    } catch (e) {
      completed = true;
      const msg = (e && e.message) || 'oauth start failed';
      const out = { error: msg, attemptId, cancelled: /cancelled/i.test(msg) };
      if (e && e.code === 'dcr_refused') {
        out.code = 'dcr_refused';
        const live = connectors.status(entry.id) || {};
        if (live.state === 'up' && Number(live.toolCount) > 0) out.error = msg + ' The connector\'s public tools still work.';
      }
      json(/cancelled/i.test(msg) ? 499 : 502, out);
    } finally {
      if (connectorOauthAttempts.get(attemptId) === attempt) connectorOauthAttempts.delete(attemptId);
      req.removeListener('aborted', abortOnClose);
      res.removeListener('close', abortOnClose);
    }
  }

  async function handleConnectorOauthCancel(req, res) {
    const json = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
    let body; try { body = JSON.parse(await readBody(req, 4096)) || {}; } catch (_) { return json(400, { error: 'bad json' }); }
    const attemptId = String(body.attemptId || '').trim();
    const id = String(body.id || '').trim();
    let cancelled = githubDeviceFlow.cancel(attemptId, id);
    const active = connectorOauthAttempts.get(attemptId);
    if (active && (!id || active.id === id)) {
      try { active.controller.abort(); } catch (e) { failNote('connectors.cancel.abort', e); }
      connectorOauthAttempts.delete(attemptId);
      cancelled = true;
    }
    for (const [state, p] of connectorOauthPending) {
      if (p && ((attemptId && p.attemptId === attemptId) || (!attemptId && id && p.id === id))) {
        connectorOauthPending.delete(state);
        cancelled = true;
      }
    }
    return json(200, { ok: true, cancelled, attemptId: attemptId || undefined, id: id || undefined });
  }

  async function handleConnectorDevicePoll(req, res) {
    const json = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
    let body; try { body = JSON.parse(await readBody(req, 4096)) || {}; } catch (_) { return json(400, { error: 'bad json' }); }
    const attemptId = String(body.attemptId || '');
    if (!/^[A-Za-z0-9_-]{8,80}$/.test(attemptId)) return json(400, { error: 'invalid sign-in attempt' });
    return json(200, await githubDeviceFlow.poll(attemptId));
  }

  async function handleConnectorOauthCallback(req, res) {
    const escHtml = (s) => String(s == null ? '' : s).replace(/[<>&"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));
    const page = (title, msg, ok) => {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end('<!doctype html><meta charset="utf-8"><title>' + escHtml(title) + '</title>' +
        '<body style="font-family:system-ui,sans-serif;background:#0b0f0c;color:' + (ok ? '#7CFF9B' : '#ff8f8f') + ';padding:2.5rem;line-height:1.5">' +
        '<h2 style="margin:0 0 .5rem">' + (ok ? '✓ ' : '✕ ') + escHtml(title) + '</h2>' +
        '<p style="color:#b9c7bd">' + escHtml(msg) + '</p><p style="color:#6b786f">You can close this window.</p>' +
        '<script>try{window.close()}catch(e){void e}</script>');
    };
    const q = new URLSearchParams((String(req.url).split('?')[1]) || '');
    const code = q.get('code'), state = q.get('state'), providerErr = q.get('error');
    const pending = state ? connectorOauthPending.get(state) : null;
    if (pending && pending.googleApi) {
      if (now() - pending.at > 600000) {
        connectorOauthPending.delete(state);
        return page('Sign-in expired', 'Please start Google sign-in again in StarNet.', false);
      }
      if (pending.exchanging) return page('Sign-in expired', 'This sign-in is already being completed. Return to StarNet.', false);
      pending.exchanging = true;
    } else if (state) connectorOauthPending.delete(state);
    if (providerErr) {
      if (pending && pending.googleApi) connectorOauthPending.delete(state);
      if (/invalid_client|unauthorized_client/i.test(providerErr) && pending && pending.authorizationServer) forgetOauthClient(pending.authorizationServer);
      return page('Sign-in failed', 'The provider returned: ' + providerErr + (q.get('error_description') ? ' — ' + q.get('error_description') : '') + (/invalid_client/i.test(providerErr) ? ' — cleared the stale app registration; please try Sign in again.' : ''), false);
    }
    if (!pending) return page('Sign-in expired', 'This sign-in link expired or was already used. Please start again from the catalog.', false);
    if (!code) {
      if (pending.googleApi) connectorOauthPending.delete(state);
      return page('Sign-in failed', 'No authorization code was returned by the provider.', false);
    }
    const currentCfg = getConnectorConfigs().find(c => c && c.id === pending.id) || null;
    if (pending.custom && (!currentCfg || currentCfg.oauth !== true || currentCfg.transport !== 'http' || !sameEndpoint(currentCfg.url, pending.serverUrl))) {
      return page('Sign-in expired', 'This custom connector changed or was removed while sign-in was open. Start again from MCP Connectors.', false);
    }
    try {
      const tok = await mcpOauth.exchangeCode({
        fetchImpl: connectorOauthFetch, tokenEndpoint: pending.tokenEndpoint, code,
        redirectUri: pending.redirectUri, clientId: pending.clientId, clientSecret: pending.clientSecret,
        tokenEndpointAuthMethod: pending.tokenEndpointAuthMethod, verifier: pending.verifier, resource: pending.resource,
        now: now(), timeoutMs: 30000
      });
      if (pending.generation !== getConnectorResetGeneration()) return page('Sign-in cancelled', 'Connector storage was reset while sign-in was open. Please start again.', false);
      if (!tok.accessToken) return page('Sign-in failed', 'The provider did not return an access token.', false);
      if (pending.googleApi) {
        const granted = new Set(String(tok.scope || '').split(/\s+/));
        if (!pending.requiredScopes.filter(s => s !== 'openid' && !s.endsWith('/userinfo.email')).every(s => granted.has(s))) {
          return page('Google permissions needed', 'The permissions needed for this service were not all approved. Your existing connection was kept. Please sign in again and approve access.', false);
        }
        if (!tok.refreshToken) return page('Google sign-in incomplete', 'Google did not allow a lasting connection. Please sign in again and approve offline access. Your existing connection was kept.', false);
      }
      const oauthEntry = {
        accessToken: tok.accessToken, refreshToken: tok.refreshToken, expiresAt: tok.expiresAt,
        scope: tok.scope, tokenType: tok.tokenType, clientId: pending.clientId, clientSecret: pending.clientSecret,
        tokenEndpointAuthMethod: pending.tokenEndpointAuthMethod, tokenEndpoint: pending.tokenEndpoint,
        authorizationServer: pending.authorizationServer, resource: pending.resource, at: now()
      };
      if (pending.id === 'google-files' && !googleClientConfig.fileScopeOnly(tok.scope)) return page('Google permissions changed', 'This connection accepts only selected-file access. Your previous connection was kept.', false);
      if (pending.id === 'google-files') {
        const picked = String(q.get('picked_file_ids') || '').split(',');
        if (picked.length > 100 || !picked.every(id => /^[A-Za-z0-9_-]{1,256}$/.test(id))) return page('No Google files selected', 'Choose files in Google’s picker and try again. Your previous connection was kept.', false);
        oauthEntry.pickedFileIds = [...new Set(picked)];
      }
      oauthEntry.account = pending.id === 'google-files' ? null : await mcpAccount.readGoogleAccount({
        authorizationServer: pending.authorizationServer, tokenEndpoint: pending.tokenEndpoint,
        accessToken: tok.accessToken, fetchImpl: connectorOauthFetch, now: now()
      });
      if (pending.generation !== getConnectorResetGeneration() || (pending.googleApi && (connectorOauthPending.get(state) !== pending ||
          JSON.stringify(getConnectorConfigs().find(c => c && c.id === pending.id) || null) !== pending.originalConfig ||
          JSON.stringify(getConnectorOauth().byId[pending.id] || null) !== pending.originalGrant))) {
        return page('Sign-in cancelled', 'This connection changed while sign-in was open. Your current settings were kept.', false);
      }
      const cfg = signedInConfig(currentCfg, pending);
      const remainingMissing = cfg.missingFields;
      let next = connectorStateMod.withOauthEntry(connectorStateMod.envelope(getConnectorConfigs(), getConnectorOauth()), pending.id, oauthEntry);
      next = connectorStateMod.upsertConfig(next, cfg);
      if (!persistConnectorState(next.configs, next.oauth)) {
        return page('Sign-in could not be saved', pending.label + ' authorized, but the sign-in could NOT be saved to disk (it would be lost on restart), so it was not activated. Check the sidecar console for the write error and try Sign in again.', false);
      }
      adoptConnectorState(next);
      const result = await configureConnectorCfg(cfg);
      if (pending.generation !== getConnectorResetGeneration()) return page('Sign-in cancelled', 'Connector storage was reset while sign-in was open. Please start again.', false);
      if (remainingMissing.length) return page('Sign-in saved', pending.label + ' authorized, but the connector still needs: ' + remainingMissing.join(', ') + '.', false);
      if (result && result.ok && result.state === 'up') return page(pending.label + ' connected', pending.label + ' is connected — ' + (result.toolCount || 0) + ' tool(s) now available to your agents.', true);
      return page('Almost there', pending.label + ' authorized, but the connection did not come up: ' + ((result && result.error) || 'unknown error') + '. Try Reload from the connectors panel.', false);
    } catch (e) {
      const msg = (e && e.message) || String(e);
      if (pending.generation !== getConnectorResetGeneration()) return page('Sign-in cancelled', 'Connector storage was reset while sign-in was open. Please start again.', false);
      if (/invalid_client|unauthorized_client/i.test(msg) && pending && pending.authorizationServer) forgetOauthClient(pending.authorizationServer);
      return page('Sign-in failed', 'Token exchange failed: ' + msg, false);
    } finally {
      if (pending && pending.googleApi && connectorOauthPending.get(state) === pending) connectorOauthPending.delete(state);
    }
  }

  function spotifyJson(res, code, obj) { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); }
  function spotifyEsc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
  function spotifyHtml(res, code, title, body) {
    res.writeHead(code, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end('<!doctype html><meta charset=utf-8><title>' + spotifyEsc(title) + '</title>' +
      '<body style="font:16px/1.5 system-ui,sans-serif;background:#0b0f14;color:#bfe8d4;display:grid;place-items:center;height:90vh;text-align:center">' +
      '<div><h2 style="margin:.2em 0">' + spotifyEsc(title) + '</h2><p>' + spotifyEsc(body) + '</p>' +
      '<p style="opacity:.55;font-size:.9em">You can close this window and return to StarNet.</p></div>');
  }

  async function handleSpotifyStart(req, res) {
    const body = await readJsonBody(req, readBody, 4096, res);
    if (body === null) return spotifyJson(res, 400, { error: 'bad json' });
    let clientId = String(body.clientId || '').trim();
    if (clientId) { try { await spotifyStore.setClientId(clientId); } catch (e) { failNote('spotify.setClientId', e); } }
    else { try { clientId = (await spotifyStore.getClientId()) || ''; } catch (e) { failNote('spotify.getClientId', e); } }
    if (!clientId) clientId = String(ENV('SPOTIFY_CLIENT_ID') || '').trim();
    if (!clientId) return spotifyJson(res, 400, { error: 'A Spotify Client ID is required. Create an app at https://developer.spotify.com/dashboard, add the redirect URI ' + SPOTIFY_REDIRECT + ' to it, then send its Client ID.', redirectUri: SPOTIFY_REDIRECT });
    const cutoff = now() - 600000;
    for (const [k, v] of spotifyPending) if (!v || v.at < cutoff) spotifyPending.delete(k);
    const verifier = spotifyPkce.makeVerifier(crypto.randomBytes(48));
    const challenge = spotifyPkce.challengeOf(verifier);
    const state = crypto.randomBytes(16).toString('hex');
    spotifyPending.set(state, { verifier, clientId, redirectUri: SPOTIFY_REDIRECT, at: now() });
    const scope = Array.isArray(body.scope) ? body.scope : (body.scope ? String(body.scope).split(/\s+/) : undefined);
    const url = spotifyPkce.authorizeUrl({ clientId, redirectUri: SPOTIFY_REDIRECT, challenge, state, scope });
    spotifyJson(res, 200, { url, redirectUri: SPOTIFY_REDIRECT });
  }

  async function handleSpotifyCallback(req, res) {
    const u = new URL(req.url, 'http://127.0.0.1');
    const err = u.searchParams.get('error');
    if (err) return spotifyHtml(res, 400, 'Spotify connection cancelled', err);
    const code = u.searchParams.get('code') || '';
    const state = u.searchParams.get('state') || '';
    const pending = spotifyPending.get(state);
    spotifyPending.delete(state);
    if (!code || !pending) return spotifyHtml(res, 400, 'Link expired', 'That sign-in link is no longer valid — start again from StarNet Settings.');
    try {
      const r = await globalThis.fetch(spotifyPkce.TOKEN_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: spotifyPkce.tokenExchangeBody({ code, redirectUri: pending.redirectUri, clientId: pending.clientId, verifier: pending.verifier })
      });
      const json = await r.json().catch(swallow('spotify.token.json', null));
      if (!r.ok || !json || !json.access_token) {
        const m = (json && (json.error_description || json.error)) || ('HTTP ' + r.status);
        return spotifyHtml(res, 502, 'Spotify connection failed', typeof m === 'string' ? m : JSON.stringify(m));
      }
      await spotifyStore.setClientId(pending.clientId);
      await spotifyStore.setTokens(spotifyPkce.tokensFromResponse(json, now(), ''));
      spotifyHtml(res, 200, '✓ Spotify connected', 'Your agents can now search and control your Spotify.');
    } catch (e) {
      spotifyHtml(res, 502, 'Spotify connection failed', (e && e.message) || 'unknown error');
    }
  }

  async function handleSpotifyStatus(req, res) {
    let st; try { st = await spotifyStore.status(); } catch (_) { st = { connected: false, hasClientId: false, scope: '', expiresAt: 0 }; }
    spotifyJson(res, 200, Object.assign({}, st, { redirectUri: SPOTIFY_REDIRECT }));
  }

  async function handleSpotifyDisconnect(req, res) {
    try {
      const st = await spotifyStore.clear();
      spotifyJson(res, 200, Object.assign({ ok: true }, st));
    } catch (_) {
      spotifyJson(res, 500, { ok: false, error: 'Spotify could not be disconnected because the change was not saved. Your connection is unchanged; retry.' });
    }
  }

  return {
    connectorRoutes: [
      { m: 'GET', exact: '/api/connectors/catalog', h: handleConnectorCatalog },
      { m: 'POST', exact: '/api/connectors/oauth/start', h: handleConnectorOauthStart },
      { m: 'POST', exact: '/api/connectors/oauth/device/poll', h: handleConnectorDevicePoll },
      { m: 'POST', exact: '/api/connectors/oauth/client', h: handleConnectorOauthClient },
      { m: 'POST', exact: '/api/connectors/oauth/cancel', h: handleConnectorOauthCancel },
      { m: 'POST', exact: '/api/connectors/storage/start-fresh', h: handleConnectorStorageStartFresh },
      { m: 'GET', prefix: '/api/connectors/oauth/callback', h: handleConnectorOauthCallback },
      { m: 'GET', exact: '/api/connectors', h: handleConnectorsList },
      { m: 'POST', exact: '/api/connectors', h: handleConnectorUpsert },
      { m: 'POST', exact: '/api/connectors/remove', h: handleConnectorRemove },
      { m: 'POST', exact: '/api/connectors/refresh', h: handleConnectorRefresh }
    ],
    spotifyRoutes: [
      { m: 'POST', exact: '/api/spotify/auth/start', h: handleSpotifyStart },
      { m: 'GET', prefix: '/api/spotify/callback', h: handleSpotifyCallback },
      { m: 'GET', exact: '/api/spotify/status', h: handleSpotifyStatus },
      { m: 'POST', exact: '/api/spotify/disconnect', h: handleSpotifyDisconnect }
    ],
    routes: [
      { m: 'GET', exact: '/api/connectors/catalog', h: handleConnectorCatalog },
      { m: 'POST', exact: '/api/connectors/oauth/start', h: handleConnectorOauthStart },
      { m: 'POST', exact: '/api/connectors/oauth/device/poll', h: handleConnectorDevicePoll },
      { m: 'POST', exact: '/api/connectors/oauth/client', h: handleConnectorOauthClient },
      { m: 'POST', exact: '/api/connectors/oauth/cancel', h: handleConnectorOauthCancel },
      { m: 'POST', exact: '/api/connectors/storage/start-fresh', h: handleConnectorStorageStartFresh },
      { m: 'GET', prefix: '/api/connectors/oauth/callback', h: handleConnectorOauthCallback },
      { m: 'GET', exact: '/api/connectors', h: handleConnectorsList },
      { m: 'POST', exact: '/api/connectors', h: handleConnectorUpsert },
      { m: 'POST', exact: '/api/connectors/remove', h: handleConnectorRemove },
      { m: 'POST', exact: '/api/connectors/refresh', h: handleConnectorRefresh },
      { m: 'POST', exact: '/api/spotify/auth/start', h: handleSpotifyStart },
      { m: 'GET', prefix: '/api/spotify/callback', h: handleSpotifyCallback },
      { m: 'GET', exact: '/api/spotify/status', h: handleSpotifyStatus },
      { m: 'POST', exact: '/api/spotify/disconnect', h: handleSpotifyDisconnect }
    ]
  };
}

module.exports = { makeConnectorsSpotifyRoutes };
