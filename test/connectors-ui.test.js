/* node test/connectors-ui.test.js — the generic MCP connector MANAGER UI (P0-1).
   Two layers:
   1) MANAGER behaviour — the new per-connector `headers` + `timeoutMs` config threads all the way
      to makeTransport / makeClient, is carried forward when omitted, and is redacted in the summary
      (header VALUES are never echoed). The pre-existing http/stdio/token behaviour is unchanged.
   2) SOURCE GUARD over the frontend CONNECTORS panel — the panel must surface a GENERIC manager
      (transport toggle, stdio fields, headers, timeout, edit, reload), and the Spotify card must
      stay intact. Mirrors the provider-connections-ui source-guard style. */
'use strict';
const { readSidecarSource } = require('./helpers/source');
const { readAppCss } = require('./helpers/frontend-source.js');
const fs = require('fs');
const path = require('path');
const vm = require('node:vm');
const A = require('./_assert.js');
const { makeConnectorManager } = require('../sidecar/mcp/manager.js');

// ---- a fake transport/client that records exactly what the manager handed it ----
function fakeStack(tools) {
  const seen = { transport: null };
  const makeTransport = (opts) => { seen.transport = opts; return { send() {}, onMessage() {}, close() {} }; };
  const makeClient = ({ transport, timeoutMs }) => {
    seen.clientTimeout = timeoutMs;
    return {
      initialize: () => Promise.resolve({}),
      listTools: () => Promise.resolve(tools || []),
      callTool: () => Promise.resolve({ content: [] }),
      close() {}
    };
  };
  return { seen, makeTransport, makeClient };
}

(async () => {
  // ---------- 1. MANAGER: headers + timeout threading ----------
  {
    const { seen, makeTransport, makeClient } = fakeStack([{ name: 'do_thing' }]);
    const m = makeConnectorManager({ makeTransport, makeClient, makeToolDef: () => ({ name: 'x' }), timeoutMs: 30000 });
    const r = await m.configure('gh', { transport: 'http', url: 'https://mcp.example/x', token: 'sk-secret',
      headers: { 'X-Api-Version': '2024', 'X-Auth-Token': 'zzz' }, timeoutMs: 5000 });
    A.eq(r.ok, true, 'http connector with headers+timeout connects');
    A.eq(seen.transport.headers, { 'X-Api-Version': '2024', 'X-Auth-Token': 'zzz' }, 'custom headers reach the transport verbatim');
    A.eq(seen.transport.timeoutMs, 5000, 'per-connector timeout reaches the transport');
    A.eq(seen.clientTimeout, 5000, 'per-connector timeout reaches the client too');

    const s = m.status('gh');
    A.eq(s.hasToken, true, 'summary reports a token is set');
    A.eq(s.hasHeaders, true, 'summary reports headers are set');
    A.eq(s.timeoutMs, 5000, 'summary carries the effective timeout');
    A.eq(s.headers['X-Auth-Token'], '<redacted>', 'secret-looking header value is redacted');
    A.eq(s.headers['X-Api-Version'], '<set>', 'non-secret header value is masked to <set>, never echoed');
    A.ok(JSON.stringify(s).indexOf('zzz') === -1, 'header VALUE never leaves the summary');
    A.ok(JSON.stringify(s).indexOf('sk-secret') === -1, 'token VALUE never leaves the summary');
  }

  // headers + timeout are carried forward when a later configure() omits them
  {
    const { seen, makeTransport, makeClient } = fakeStack([]);
    const m = makeConnectorManager({ makeTransport, makeClient, makeToolDef: () => ({}), timeoutMs: 30000 });
    await m.configure('gh', { transport: 'http', url: 'https://mcp.example/x', headers: { 'X-Keep': 'v' }, timeoutMs: 7000 });
    await m.configure('gh', { transport: 'http', url: 'https://mcp.example/x', enabled: true }); // no headers/timeout in this call
    A.eq(seen.transport.headers, { 'X-Keep': 'v' }, 'omitted headers are carried forward, not wiped');
    A.eq(seen.transport.timeoutMs, 7000, 'omitted timeout is carried forward, not reset to default');
  }

  // default timeout when never set = the manager global; a stdio connector never exposes http headers
  {
    const { seen, makeTransport, makeClient } = fakeStack([]);
    const m = makeConnectorManager({ makeTransport, makeClient, makeToolDef: () => ({}), timeoutMs: 30000 });
    await m.configure('local', { transport: 'stdio', command: 'npx', args: ['-y', 'server'], env: { TOKEN: 'x' } });
    A.eq(seen.transport.timeoutMs, 30000, 'no per-connector timeout falls back to the manager default');
    const s = m.status('local');
    A.eq(s.transport, 'stdio', 'stdio connector reports its transport');
    A.ok(!('headers' in s), 'stdio summary carries no http headers field');
    A.eq(s.hasEnv, true, 'stdio summary reports env is set');
    A.ok(JSON.stringify(s).indexOf('"x"') === -1, 'stdio secret env value never leaves the summary');
    A.eq(s.timeoutMs, 30000, 'stdio summary carries the effective timeout');
  }

  // a bad headers shape is rejected (throws), not silently coerced
  {
    const { makeTransport, makeClient } = fakeStack([]);
    const m = makeConnectorManager({ makeTransport, makeClient, makeToolDef: () => ({}) });
    let threw = false;
    try { await m.configure('bad', { transport: 'http', url: 'https://x/y', headers: ['not', 'an', 'object'] }); }
    catch (e) { threw = true; }
    A.ok(threw, 'array headers are rejected');
  }

  // durable missing-field requirements are a runtime gate even if a caller or hand-edited file sets enabled=true.
  {
    const { seen, makeTransport, makeClient } = fakeStack([]);
    const m = makeConnectorManager({ makeTransport, makeClient, makeToolDef: () => ({}) });
    const r = await m.configure('incomplete', { transport: 'stdio', command: 'node', enabled: true,
      missingFields: ['args:0', 'env:ACCESS'] });
    A.eq(r.ok, false, 'an enabled incomplete connector is refused by the runtime');
    A.ok(/args:0/.test(r.error) && /env:ACCESS/.test(r.error), 'runtime refusal names the durable missing fields');
    A.eq(seen.transport, null, 'runtime does not create a transport for incomplete configuration');
    A.eq(m.status('incomplete').missingFields, ['args:0', 'env:ACCESS'], 'safe status exposes only the missing field names');
  }

  // oauth connectors pass a tokenProvider() (not a frozen token) so EVERY (re)connect/Reload fetches a FRESH bearer
  // — the fix for the token dying ~1h into a session. The resolved token never leaks into the summary.
  {
    const { seen, makeTransport, makeClient } = fakeStack([]);
    let calls = 0;
    const m = makeConnectorManager({ makeTransport, makeClient, makeToolDef: () => ({}), timeoutMs: 30000 });
    await m.configure('oa', { transport: 'http', url: 'https://mcp.example/x', token: '', tokenProvider: async () => { calls++; return 'fresh-' + calls; } });
    A.eq(seen.transport.token, 'fresh-1', 'tokenProvider result is the bearer handed to the transport on connect');
    const s = m.status('oa');
    A.eq(s.hasToken, true, 'summary reports hasToken for a tokenProvider connector');
    A.eq(s.oauth, true, 'summary flags oauth (tokenProvider) connectors so the panel can render them distinctly');
    A.ok(JSON.stringify(s).indexOf('fresh-1') === -1, 'the resolved oauth token never leaves the summary');
    await m.refresh('oa');
    A.eq(seen.transport.token, 'fresh-2', 'Reload/refresh re-invokes the tokenProvider (fresh bearer, not a frozen stale one)');
    await m.configure('oa', { transport: 'http', url: 'https://mcp.example/x', token: 'manual', tokenProvider: null, enabled: false });
    A.eq(m.status('oa').oauth, false, 'an explicit null tokenProvider switches the runtime out of OAuth mode');
    A.eq(m.status('oa').hasToken, true, 'the replacement manual token remains configured after leaving OAuth mode');
  }

  // ---------- 2. SOURCE GUARD: the frontend panel ----------
  const station = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'app', 'windows', 'connectors.js'), 'utf8');   // CONNECTORS window extracted from stationui.js (BUILDERS split)
  A.ok(/cached:\s*\['var\(--gold\)', '◐ idle · starts on use'\]/.test(station),
    'cached stdio schemas render as idle/starts-on-use, never falsely connected or disabled');
  const css = readAppCss();
  const idx = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'index.html'), 'utf8');

  // the panel is still reachable + Spotify (the pre-existing card) is untouched
  const connect = (idx.match(/<button\b[^>]*\bid="bb-connect"[^>]*>/) || [])[0] || '';
  A.ok(/class="bb-grp"/.test(connect) && /data-family="connect"/.test(connect) && !/aria-haspopup|hidden/.test(connect),
    'Connect is its own visible dock button wired to the Connect tabs');
  A.ok(/function buildConnectors/.test(station), 'buildConnectors panel builder present');
  A.ok(/setupSpotify\(body\)/.test(station), 'Spotify card is still wired (not regressed)');
  A.ok(/id="sp-connect"/.test(station), 'Spotify connect control preserved');

  // transport choice: HTTP plus local stdio bound to a real per-agent Safe Cell.
  A.ok(/id="mc-transport"/.test(station) && /data-tp="stdio"/.test(station) && /data-tp="http"/.test(station), 'transport toggle (http/stdio) present');
  A.ok(/id="mc-command"/.test(station) && /id="mc-args"/.test(station), 'stdio command and exact-argv inputs are present');
  A.ok(/id="mc-cwd"/.test(station) && /id="mc-env"/.test(station), 'stdio container cwd and explicit env inputs are present');
  A.ok(/id="mc-agent"/.test(station) && /\/api\/execution-profiles/.test(station), 'stdio must bind to a live Safe Cell agent');
  A.ok(/tp === 'stdio' && stdioAgents\.length === 0/.test(station), 'ADD is disabled when no isolated agent is available');
  A.ok(/payload\.agentId = agentId/.test(station) && /payload\.command = command/.test(station), 'stdio owner and command reach the connector API');
  A.ok(/id="mc-headers"/.test(station), 'http custom-headers input present');
  A.ok(/id="mc-timeout"/.test(station), 'per-connector timeout input present');

  /* ⛔ AN ERRORED READ IS NOT "YOU HAVE NONE", AND A REFUSAL IS NOT "OFFLINE" (fix 1d0c7557).
     `(await fetch(u)).json()` RESOLVES on 4xx/5xx — the error body parses fine, `j.groups` comes back
     undefined, and the KEYS tab printed "No keyed platform connectors" at a Commander who has plenty.
     A non-JSON error body threw instead, and the catch said "sidecar offline — start it" about a station
     that had just answered. Both readings send someone to fix the wrong thing. These pin the three-way
     discrimination, because the defect is invisible in a screenshot: an empty list looks like a fact. */
  A.ok(/function readJSON/.test(station), 'reads go through readJSON, not a bare (await fetch()).json()');
  A.ok(/if \(!r\.ok\) return/.test(station), 'a 4xx/5xx is detected instead of being parsed as data');
  A.ok(/offline: true/.test(station) && /offline: false/.test(station),
    'readJSON separates "never reached the station" from "the station refused" — a two-state boolean cannot');
  A.ok(/res\.offline/.test(station), 'the failure line keys off res.offline, so only a real outage says the station is not answering');
  A.ok(/The station answered, but could not read this list/.test(station),
    'an errored-but-reachable station says so in words, as a FAILED READ: never a station that is down, never a confirmed-empty list');
  A.ok(/\(error ' \+ res\.status/.test(station), 'the status code reaches the user, so the cause is diagnosable');

  // add + edit + reload + status
  A.ok(/id="mc-add"/.test(station), 'ADD/SAVE button present');
  A.ok(/function startEdit/.test(station) && /data-act="edit"/.test(station), 'per-row EDIT wired');
  A.ok(/data-act="reload"/.test(station), 'per-row RELOAD wired');
  A.ok(/\/api\/connectors\/refresh/.test(station), 'RELOAD hits the refresh endpoint');
  A.ok(/function badge/.test(station) && /connected/.test(station) && /error/.test(station), 'status badge (green/amber/red) present');
  A.ok(/mc-tools/.test(station), 'discovered-tools preview present');
  A.ok(/async function removeConnector\([\s\S]{0,500}if \(!r\.ok\)/.test(station),
    'connector delete checks HTTP success before claiming removal');
  A.ok(/function wireRemoveButtons\(\)/.test(station) && /ArmConfirm\.wire\(btn/.test(station) &&
    /armedLabel:\s*'SURE\? REMOVE',/.test(station) && /btn\.dataset\.wired === '1'/.test(station),
    'connector removal requires the shared two-step armed confirmation');
  A.ok(/Harness\.api\.post\('\/api\/connectors', \{ id, transport: c\.transport, enabled: cb\.checked \}(?:, CONNECT_WAIT)?\)[\s\S]{0,250}if \(!r\.ok\)/.test(station),
    'connector enable toggles reject and visibly revert a refused HTTP write');

  // beginner-first: inline help under fields + a discoverable send shape (transport is passed)
  A.ok(/class="mc-hint"/.test(station), 'one-line inline help under fields present');
  A.ok(/data-tp="oauth"/.test(station) && /ADD & SIGN IN/.test(station), 'custom MCP form exposes an OAuth sign-in mode');
  A.ok(/transport:\s*httpMode \? 'http' : 'stdio'/.test(station) && /payload\.oauth = tp === 'oauth'/.test(station),
    'OAuth is persisted as HTTP transport plus an explicit auth marker');
  A.ok(/ccSignIn\(id, msgEl, label \|\| id\)/.test(station), 'saving a custom OAuth connector immediately starts browser sign-in');
  A.ok(/c\.state === 'error' && \(!c\.oauth \|\| c\.oauthAuthorized\)/.test(station),
    'the expected unsigned 401 cannot end polling before OAuth callback, but a post-grant error remains visible');
  A.ok(/OAuth authorized/.test(station) && /OAuth sign-in needed/.test(station),
    'OAuth rows never mislabel a token-provider function as a saved grant');
  A.ok(/parseKV/.test(station), 'key:value parser for headers/env present');

  // never round-trip a secret back into the form on edit
  A.ok(/never round-trip the token/.test(station), 'edit leaves the token blank to keep the saved one');

  // styling hooks exist so the new controls actually render on-theme
  A.ok(/\.mc-seg-btn/.test(css) && /\.mc-hint/.test(css) && /\.mc-tag/.test(css), 'connector form styles present');

  // ---------- 3. CONNECTOR CATALOG tab (one-click browse-and-add) ----------
  // the tab exists and is fed by the catalog route
  A.ok(/id:\s*'catalog', label:\s*'SERVICES'/.test(station), 'SERVICES is the catalog section inside Connect');
  A.ok(/id="cc-list"/.test(station), 'catalog list container present');
  A.ok(/\/api\/connectors\/catalog/.test(station), 'catalog pane fetches GET /api/connectors/catalog');
  A.ok(/function ccCard/.test(station) && /function ccGroupHTML/.test(station), 'catalog card + category-group renderers present');
  // honest auth tiers: no-setup adds, apikey reveals a key field, oauth is listed-but-gated (never a dead click)
  A.ok(/data-cc-act="add"/.test(station), 'no-setup connectors get an ADD action');
  A.ok(/data-cc-act="key"/.test(station) && /data-cc-key=/.test(station), 'apikey connectors reveal an inline key field');
  A.ok(/data-cc-act="signin"/.test(station) && /function ccSignIn/.test(station), 'oauth connectors get a live SIGN IN button + handler');
  A.ok(/action = e\.url/.test(station), 'an oauth entry with no endpoint is NOT shown as sign-in-able (no dead button — truthful telemetry)');
  A.ok(!/data-cc-act="oclient"|data-cc-oclientid|data-cc-oclientsecret/.test(station), 'customers never see Google developer credential fields');
  A.ok(/signInAvailable/.test(station) && /'DEFERRED' : 'UNAVAILABLE'/.test(station), 'unconfigured builds show a truthful operator-owned availability state');
  A.ok(!/\/api\/connectors\/oauth\/client/.test(station), 'customer UI never saves an OAuth application registration');
  // url-less oauth entries with an aggregator route get a LIVE "VIA <name>" jump, never a mute disabled button
  A.ok(/data-cc-act="via"/.test(station) && /data-via=/.test(station), 'url-less oauth entries with `via` get a live VIA jump button');
  A.ok(/scrollIntoView/.test(station) && /cc-jump/.test(station), 'the VIA jump scrolls to + flashes the aggregator card');
  A.ok(/\/api\/connectors\/oauth\/start/.test(station), 'sign-in kicks off the real OAuth flow (oauth/start)');
  // the popup itself lives in the shared openSignIn helper, which stayed in stationui.js core (settings re-sign-in shares it)
  const stationCore = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'app', 'stationui.js'), 'utf8');
  A.ok(/openSignIn\(/.test(station) && /window\.open\(/.test(stationCore), 'sign-in opens the provider consent in a popup (via the shared openSignIn helper)');
  A.ok(/ccPending/.test(station), 'sign-in has a per-connector in-flight guard (no duplicate popups / concurrent pollers)');
  A.ok(/e\.authType === 'oauth'/.test(station), 'the UI gates on the authType tier from the catalog');
  const sidecar = readSidecarSource();
  A.ok(/resolveConnectorOauthTarget\([^\n]+connectorCatalog, connectorConfigs\)/.test(sidecar),
    'OAuth start resolves both catalog and durably saved custom connector ids');
  A.ok(/connectorOauthPublicUrl[\s\S]{0,500}publicDestination/.test(sidecar) && /fetchImpl: connectorOauthFetch/.test(sidecar)
      && /if \(target\.custom\) await connectorOauthPublicUrl\(disc\.authorizationEndpoint\)/.test(sidecar),
    'custom OAuth discovery/token legs use the public-host DNS guard');
  A.ok(/oauthAuthorized/.test(sidecar), 'connector status distinguishes a configured OAuth row from a stored grant');
  // installing reuses the SAME upsert (no parallel install path) and never fabricates the endpoint
  A.ok(/function ccInstall/.test(station) && /Harness\.api\.post\('\/api\/connectors', payload(?:, CONNECT_WAIT)?\)/.test(station), 'install posts through the existing /api/connectors upsert');
  A.ok(/ccCache\.find\(/.test(station), 'install reads the authoritative url/name from the catalog, never a re-typed value');
  A.ok(/transport:\s*'http',\s*url:\s*e\.url/.test(station), 'install pre-fills the catalog entry url');
  A.ok(/if \(token\) payload\.token = token/.test(station), 'an API key is sent only when the user provided one');
  A.ok(/const keyDelivery = e\.keyHeader/.test(station) && /esc\(e\.keyHeader\)/.test(station),
    'custom-header API keys describe their real wire header instead of falsely claiming Bearer auth');
  A.ok(/Authorization: Bearer &hellip;/.test(station), 'ordinary token connectors retain the Bearer-auth explanation');
  A.ok(/Array\.isArray\(e\.presets\)/.test(station) && /PRESETS ·/.test(station),
    'a catalog entry can expose named presets without multiplying duplicate cards');
  // truthful telemetry: ADDED state comes from the backend `installed` flag, and live state is re-read after add
  const renderCatalog = require('node:vm').runInNewContext('(' + station.slice(station.indexOf('function ccCard('), station.indexOf('    function ccGroupHTML')) + ')', {
    CC_CHIP: { none: ['', 'no setup', 'green'] }, esc: x => String(x == null ? '' : x), ccSeal: () => '', location: { port: '8787' }
  });
  const savedCard = renderCatalog({ id: 'fixture', name: 'Fixture', installed: true, blurb: 'test' }, 0);
  A.ok(savedCard.includes('data-cc-act="manage"') && !savedCard.includes('disabled'), 'saved service has an actionable management button');
  A.ok(savedCard.includes('Setup saved.') && !savedCard.includes('✓ connected'), 'saved configuration does not assert live connectivity');
  const newCard = renderCatalog({ id: 'fixture', name: 'Fixture', installed: false, blurb: 'test' }, 0);
  A.ok(newCard.includes('data-cc-act="add"') && !newCard.includes('MANAGE SERVICE'), 'new service still offers its actual setup action');
  const gmail = renderCatalog({ id: 'gmail-app-password', name: 'Gmail', authType: 'apikey', appPassword: true, blurb: 'Read and send mail' });
  const disclosure = gmail.slice(gmail.indexOf('<details class="cc-details">'), gmail.indexOf('</details>'));
  A.ok(disclosure.includes('data-cc-addr=') && disclosure.includes('data-cc-key='), 'Gmail summary owns both setup inputs');
  A.eq((disclosure.match(/data-g-acct=/g) || []).length, 2, 'both Google steps use the chosen account');
  A.ok(disclosure.indexOf('never sent to StarNet credits') > 0 &&
    disclosure.indexOf('never sent to StarNet credits') < disclosure.indexOf('<details class="cc-help">'), 'mail privacy remains visible outside extra help');
  const platform = { id: 'github', name: 'GitHub', catalogId: 'platform:github', platformApi: true, authType: 'apikey', envVar: 'GITHUB_API_KEY' };
  const renderGroup = vm.runInNewContext('(' + A.fnBody(station, 'function ccGroupHTML(') + ')', {
    ccCard: renderCatalog, esc: String, ccDefaultOpen: () => true, ccAlternatives: new Map([['github', platform]])
  });
  const group = renderGroup({ category: 'Popular', connectors: [{ id: 'github', name: 'GitHub', authType: 'oauth', url: 'github', deviceFlow: true }] });
  A.ok(group.includes('data-cc-act="signin" data-id="github"') && group.includes('data-cc-act="key" data-id="github"') &&
    group.includes('data-cc-act="platform" data-id="platform:github"'), 'GitHub code, token and API actions keep distinct handlers');
  A.ok(group.includes('class="cc-api-label"') && !group.includes('<details class="cc-alternatives"'), 'GitHub exposes the API option without a second setup fold');
  A.ok(group.indexOf('data-cc-act="signin"') < group.indexOf('data-cc-act="key"'), 'sign-in cancellation targets the primary button');
  const popularGroups = vm.runInNewContext('(' + A.fnBody(station, 'function ccPopularGroups(') + ')');
  const inputGroups = [{ category: 'Productivity', connectors: [
    { id: 'gmail', url: 'google', releaseDeferred: true },
    { id: 'notion', url: 'notion' }, { id: 'custom', url: 'custom' },
    { id: 'asana', url: 'asana', signInAvailable: false }
  ] }, { category: 'Developer Tools', connectors: [{ id: 'github', url: 'github' }] }];
  const ordered = popularGroups(inputGroups);
  A.eq(ordered[0].category, 'Popular', 'popular services precede categories');
  A.eq(ordered[0].connectors.map(e => e.id).join(','), 'notion,github', 'popular picks exclude unavailable services');
  A.eq(ordered.flatMap(g => g.connectors).length, 5, 'moving popular cards neither duplicates nor drops services');
  A.eq(inputGroups[0].connectors.length, 4, 'popular grouping preserves source groups');
  A.eq(popularGroups([{ category: 'Other', connectors: [{ id: 'custom' }] }])[0].category, 'Other', 'no empty popular heading');
  const keyCard = renderCatalog({ id: 'key', name: 'Key service', authType: 'apikey', homepage: 'https://example.com', blurb: 'test' });
  A.ok(keyCard.includes('SET UP API KEY') && keyCard.includes('Paste it below, then choose CONNECT'), 'key setup states the next action before submission');
  const viaCard = renderCatalog({ id: 'supliful', name: 'Supliful', platformApi: true, apiVia: 'Shopify Admin API', authType: 'apikey', blurb: 'test' });
  A.ok(viaCard.includes('via Shopify Admin API') && !viaCard.includes('✓ official API'), 'a platform with no API of its own never claims a first-party API');
  A.ok(renderCatalog({ id: 'printify', name: 'Printify', platformApi: true, authType: 'apikey', blurb: 'test' }).includes('✓ official API'), 'first-party platform APIs keep their badge');
  A.ok(/state === 'up'/.test(station), 'the connect result badge reflects the real manager state, not an assumption');
  // on-theme styling for the new cards
  A.ok(/\.cc-card/.test(css) && /\.cc-grid/.test(css) && /\.cc-chip/.test(css), 'catalog card styles present');

  /* ---------- 4. THE CONSOLE SEARCH MUST INDEX THE PLATFORMS (regression, 2026-07-28) ----------
     A user could not connect Google Drive: typing "google" / "gmail" / "google drive" into the ABILITIES
     search box returned ZERO hits while a Google Workspace card was rendered on screen. Cause: the search
     looked at a fixed list of row classes and `.cc-card` — the class every catalog AND every KEYS
     platform card uses (48 of them) — was not on it. A search box directly above a catalog that indexes
     none of the catalog is the single worst discoverability bug the connector surface can have.
     test/console-search.test.js runs the search itself (consolesearch.js) on such a card, by its name and by its aliases. */
  A.ok(/ConsoleSearch\.mark\(pane, q,/.test(stationCore), 'the ABILITIES box searches with consolesearch.js');
  A.ok(/data-search="/.test(station), 'catalog cards emit data-search from their aliases');
  A.ok(/e\.aliases/.test(station) && /Object\.assign\(\{\}, p,/.test(station),
    'the unified CATALOG search carries aliases from both connector and platform rows');

  /* ---------- 5. SEARCH + FILTER ACCESSIBILITY ----------
     A zero-hit global search used to hide every pane and clear every tab's selected state, leaving a
     silent blank console. Filter selection was color-only, and dynamic form feedback was not announced. */
  A.ok(/mkEl\('div', 'con-search-empty'\)/.test(stationCore) && /setAttribute\('role', 'status'\)/.test(stationCore),
    'console search owns a polite status surface for zero results');
  A.ok(/setSearchContext\(matches\.find\(id => panes\[id\]\.contains\(hit\)\) \|\| matches\[0\] \|\| activeId\)/.test(stationCore),
    'zero-hit search retains the real selected section instead of clearing the tablist selection');
  A.ok(/searchLabel:\s*'Search abilities'/.test(station) && /searchEmptyText:\s*'No abilities match/.test(station),
    'ABILITIES names its global search accurately and explains a zero-hit result');
  A.ok(/data-cc-filter="all" aria-pressed="true"/.test(station) &&
    /setAttribute\('aria-pressed', active \? 'true' : 'false'\)/.test(station),
    'catalog setup filters expose the same selected state to assistive technology that the active class paints');
  for (const id of ['sp-msg', 'mc-msg', 'cc-msg', 'ky-msg', 'ext-msg']) {
    A.ok(new RegExp('id="' + id + '"[^>]*role="status"[^>]*aria-live="polite"').test(station),
      id + ' announces validation and connection feedback');
  }
  A.ok(/\.con-search-empty\s*\{/.test(css), 'zero-result search feedback has station-native styling');
  A.ok(/\(c\.hasToken \|\| c\.hasHeaders\) && !c\.oauth/.test(station),
    'KEYS recognizes catalog connectors authenticated through a protected custom header');
  A.ok(/c\.hasHeaders && !c\.hasToken \? 'header saved' : 'token saved'/.test(station),
    'KEYS labels custom-header credentials truthfully instead of calling every credential a token');
  A.ok(/k\.unattendedSupported !== false/.test(station) && /k\.enabled && unattendedSupported \? '' : ' disabled'/.test(station),
    'KEYS disables the unattended control for watched-only integrations');
  A.ok(/p\.unattendedSupported === false \? 'manual' : 'apikey'/.test(station),
    'watched-only platform rows are explicitly manual setup, not automatic sign-in or API-key automation');
  A.ok(/Harness\.api\.get\('\/api\/servicekeys\/catalog'\)/.test(station) && /platformApi:\s*true/.test(station),
    'CATALOG consumes the keyed-platform directory while keeping those rows explicitly distinct from MCP connectors');
  A.ok(/data-cc-act="platform"/.test(station) && /function ccPrefillPlatform/.test(station),
    'platform catalog cards route to the existing KEYS setup form instead of calling the MCP installer');
  A.ok(/catalogId:\s*'platform:' \+ p\.id/.test(station) && /const cardId = e\.catalogId \|\| e\.id/.test(station),
    'platform cards are identity-namespaced so GitHub/Notion/Stripe cannot collide with same-id MCP cards');
  A.ok(!/id="ky-catalog"/.test(station) && /CONNECTED API KEYS/.test(station),
    'KEYS shows connected credentials and no longer hides the curated platform catalog inside its add form');
  /* ONE FLAT LIST (UX night 2026-10-26, Andrew: CONNECT should be "more like the setting menu where u can see all the
     different options"): the ROUTES front door and its INSTALLED / DISCOVER / CREATE switch are gone. The rail IS the
     front door, SERVICES first, so every service and platform (print-on-demand included) is found in SERVICES before anyone
     reaches the API KEYS form; a platform card's MANAGE lands on the API KEYS block, a service's on its CONNECTED row. */
  A.ok(!/const ROUTES = \[/.test(station) && !/secRouter|id="ab-routes"/.test(station), 'no router front door above the rail');
  const railSrc = station.slice(station.indexOf("mountConsole(body, 'connectors', ["), station.indexOf("searchLabel: 'Search abilities'"));
  A.eq([...railSrc.matchAll(/\{ id: '([a-z-]+)', label: '([A-Z ]+)'/g)].map(m => m[2]).join(' / '), 'SERVICES / CONNECTED / TOOLS / EXTENSIONS',
    'the rail reads SERVICES first, then CONNECTED, then (after the skills lane) TOOLS and EXTENSIONS');
  A.ok(/lanes\.reduce\(\(acc, l\) => acc\.concat\(l\.sections\), \[\]\)/.test(railSrc) && !/groups:/.test(railSrc), 'the skills lane joins the same flat rail, with no intent groups');
  A.ok(/id="ab-keys"><span class="sec-l">API KEYS/.test(station) && /secMcp \+ secKeys/.test(railSrc), 'API KEYS is a block of CONNECTED, under its services');
  A.ok(/if \(act === 'manage'\) \{[\s\S]{0,200}#con-tab-connectors-mcp[\s\S]{0,120}if \(entry\.platformApi\) \{[^\n]*#ab-keys/.test(station),
    'MANAGE on a platform card lands on CONNECTED, scrolled to API KEYS; a service lands on its CONNECTED row');

  const availabilitySource = A.fnBody(station, 'function tsAvailability(');
  const availability = vm.runInNewContext('(' + availabilitySource + ')');
  A.eq(availability({available:true, enabled:false, switchEffective:false}), 'AVAILABLE', 'Full Access overrides a saved disabled switch');
  A.eq(availability({available:true, enabled:true, placed:false, profileGranted:true, switchEffective:true}), 'AVAILABLE', 'execution profile grants do not require a prop');
  A.eq(availability({available:false, enabled:false, placed:false, switchEffective:true}), 'DISABLED', 'effective disabled switch takes priority over missing equipment');
  A.eq(availability({available:false, enabled:true, placed:false, profileGranted:false, switchEffective:true}), 'NEEDS PROP', 'ASK mode without any grant identifies missing equipment');
  A.eq(availability({available:false, enabled:true, placed:true, switchEffective:false}), 'UNAVAILABLE', 'missing host grant never implies availability');

  // Production row rendering: the glance must preserve status and recovery actions while technical
  // detail stays available behind one disclosure. Escaping still applies inside the folded content.
  const renderService = vm.runInNewContext('(' + A.fnBody(station, 'function row(') + ')', {
    esc: s => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;'),
    badge: s => ['var(--ph)', s], connectWhy: vm.runInNewContext('(' + A.fnBody(station, 'function connectWhy(') + ')')
  });
  const deferredRow = renderService({id:'google-sheets',label:'Google Sheets',releaseDeferred:true,credentialSaved:true,oauth:true,url:'https://example.test',detail:'Shared release explanation'},0);
  const glance = deferredRow.replace(/<details[\s\S]*?<\/details>/g, '');
  A.ok(glance.includes('Google Sheets') && glance.includes('deferred') && glance.includes('Saved connection retained.'), 'deferred glance preserves service, availability and retained setup');
  A.ok(!glance.includes('https://') && !glance.includes('Account identity') && !glance.includes('Shared release explanation'), 'technical caveats and repeated release prose do not compete in the glance');
  A.ok(/<details class="mc-inspect">/.test(deferredRow) && !/<details[^>]*\bopen\b/.test(deferredRow), 'connection details start folded');
  A.ok(!/data-act="(?:reload|edit|resign)"/.test(deferredRow) && /data-act="remove"/.test(deferredRow), 'deferred service keeps removal without offering unavailable connection actions');
  const rejectedRow = renderService({id:'expired',oauth:true,oauthAuthorized:true,authRequired:true,enabled:true,state:'error',url:'https://example.test',detail:'Rejected <grant>'},0);
  A.ok(rejectedRow.includes('Sign in below') && rejectedRow.includes('data-act="resign"'), 'rejected OAuth grant has a visible recovery instruction and sign-in action');
  A.ok(rejectedRow.includes('Error &amp; connection details') && rejectedRow.includes('Rejected &lt;grant>'), 'complete error stays inspectable and escaped');
  A.ok(!rejectedRow.includes('· OAuth authorized'), 'stored rejected OAuth grant does not claim authorization');
  // A saved-token row whose catalog entry now signs in (Intercom 2026-10-07) gets the SAME sign-in engine and says the
  // token survives until approval — EDIT → OAUTH, the only other route, drops the token before the browser opens.
  const switchRow = renderService({id:'intercom',label:'Intercom',catalogSignIn:true,enabled:true,state:'up',hasToken:true,url:'https://mcp.intercom.com/mcp',toolCount:15},0);
  A.ok(switchRow.includes('data-act="resign"') && switchRow.includes('⏼ SIGN IN') && switchRow.includes('only after you approve'),
    'a saved-token row on a now-OAuth catalog service offers a sign-in that keeps the token until approval');
  A.ok(!renderService({id:'docs',enabled:true,state:'up',hasToken:true,url:'https://example.test'},0).includes('data-act="resign"'), 'an ordinary token row offers no sign-in');
  for (const src of [station]) {
    A.ok(/const c = found && found\.oauth \? found : null;/.test(A.fnBody(src, 'async function ccSignIn(')),
      'the sign-in poll counts only an OAuth row as signed in (a saved-token row is already up before consent)');
  }
  const toolsRow = renderService({id:'docs',state:'up',enabled:true,tools:['read_docs','search_docs'],toolCount:2,url:'https://example.test'},0);
  A.ok(toolsRow.includes('2 tools') && /<details[\s\S]*read_docs[\s\S]*search_docs[\s\S]*<\/details>/.test(toolsRow), 'tools remain fully inspectable without an always-expanded tool wall');
  A.ok(/\.mc-row\s*\{[^}]*flex-direction:\s*column/.test(css), 'shared record cards stack instead of inheriting the legacy horizontal header');

  /* ---------- 6. A ROW'S SIGN IN ANSWERS ON THAT ROW (Fiverr 11-30) ----------
     The row's ⏼ SIGN IN wrote its outcome into #mc-msg at the very bottom of the pane, below the fold: a vendor refusing
     app registration "had no visible result". The real ccSignIn now writes through the row's own line, kept across
     repaints until that row's next SIGN IN or RELOAD, and a second click while a flow is pending starts no second one. */
  {
    const REFUSAL = 'auth.fiverr.example refused app registration (HTTP 403; it returned a web page, likely a bot check). The connector\'s public tools still work.';
    const fiverrRow = { id: 'fiverr', label: 'Fiverr', oauth: true, enabled: true, state: 'up', toolCount: 3, url: 'https://mcp.fiverr.example/mcp' };
    const quiet = renderService(fiverrRow, 0);
    A.ok(!/mc-row-msg/.test(quiet), 'a row with nothing to say draws no line');
    const said = renderService(fiverrRow, 0, { text: '✕ <b>' + REFUSAL, ok: false });
    A.ok(said.includes('<div class="msg mc-row-msg" role="status" aria-live="polite">✕ &lt;b>auth.fiverr.example refused app registration (HTTP 403;'),
      'the row draws its line, escaped, in the pane\'s message voice');
    A.ok(said.indexOf('mc-row-msg') < said.indexOf('<details class="mc-inspect">'), 'the line sits in the row\'s glance, not folded into its details');
    A.ok(/class="msg mc-row-msg ok"/.test(renderService(fiverrRow, 0, { text: '✓ Fiverr signed in — 3 tool(s)', ok: true })), 'a success line wears the pane\'s ok colour');
    A.ok(/\.mc-row\[data-service\] > \.mc-row-msg \{[^}]*grid-column: 1 \/ -1/.test(css), 'the row line spans the row');
    A.ok(/listEl\.innerHTML = list\.map\(\(c, i\) => row\(c, i, rowMsgs\.get\(c\.id\)\)\)/.test(station), 'every list repaint redraws each row\'s kept line');
    A.ok(/if \(act === 'resign'\) \{ if \(startRowSignIn\(id\)\) \{ ccSaid\.delete\(id\); ccSayPaint\(id\); sfx\('click'\); \} return; \}/.test(station) && !/ccSignIn\(id, msgEl\); return;/.test(station),
      'the row SIGN IN goes through the guarded row starter, never the bottom line');
    A.ok(/if \(act === 'reload'\) \{\s*if \(!ccPending\.has\(id\)\) \{ rowMsgs\.delete\(id\);/.test(station), 'RELOAD retires the row\'s last sign-in line');

    // the REAL rowSay + startRowSignIn + ccSignIn, with the network and the DOM stubbed
    const rig = (answer) => {
      const posts = [];
      const ctx = {
        window: {}, document: {}, body: {}, H: {}, AbortController, Date, Math, Object, String, Map, Set, setInterval, clearInterval,
        listEl: { querySelector: () => null }, msgEl: { before() {} }, ccListEl: { querySelector: () => null },
        ccPending: new Set(), ccAttempts: new Map(), ccPendingWin: new Map(), ccTimers: new Map(),
        ccEntry: id => ({ id, name: id === 'fiverr' ? 'Fiverr' : 'Other' }),
        ccResetSignBtn() {}, sfx() {}, notify() {}, ccRefresh() {}, refresh() {}, stopCcPoll() {},
        openSignIn: async () => ({ opened: false, where: 'browser' }),
        esc: s => String(s),
        Harness: { api: { post: (p, b) => { posts.push(p + ' ' + b.id); return answer(); }, why: r => String(r.j.error).trim().replace(/\.\s*$/, '') } }
      };
      vm.runInNewContext('const rowMsgs = new Map();\n' + A.fnBody(station, 'function rowSay(') + '\n' + A.fnBody(station, 'function startRowSignIn(') + '\n' +
        A.fnBody(station, 'function connectWhy(') + '\n' + A.fnBody(station, 'async function ccSignIn(') + '\nthis.rig = { rowMsgs, startRowSignIn };', ctx);
      return Object.assign(ctx.rig, { posts, ctx });
    };
    const tick = () => new Promise(r => setImmediate(r));

    const pending = rig(() => new Promise(() => {}));   // the start request never answers: the flow stays pending
    A.eq(pending.startRowSignIn('fiverr'), true, 'the first click starts a sign-in');
    A.eq(pending.startRowSignIn('fiverr'), false, 'a second click while it is pending is refused');
    A.eq(pending.posts, ['/api/connectors/oauth/start fiverr'], 'one click = at most one auth flow: a double-click posts one start');
    A.eq(pending.rowMsgs.get('fiverr').text, 'starting sign-in for Fiverr…', 'the pending flow says so on its row');
    pending.startRowSignIn('other');
    A.eq(pending.posts.length, 2, 'another row is not blocked by this row\'s pending flow');

    const refused = rig(async () => ({ ok: false, status: 502, j: { error: REFUSAL, code: 'dcr_refused' } }));
    refused.startRowSignIn('fiverr');
    await tick(); await tick();
    const kept = refused.rowMsgs.get('fiverr');
    A.eq(kept && kept.text, '✕ ' + REFUSAL.replace(/\.$/, ''), 'the refusal lands on the failing row, in the sidecar\'s own words');
    A.ok(kept && !kept.ok, 'a refusal is not painted as a success');
    A.ok(!refused.rowMsgs.has('other'), 'no other row gains a line');
    A.ok(!refused.ctx.ccPending.has('fiverr'), 'the refused flow is finished, so a retry is possible');
    A.ok(renderService(fiverrRow, 0, kept).includes('refused app registration (HTTP 403;'), 'a repaint draws the kept refusal on that row');
    let nextAnswer = () => new Promise(() => {});
    refused.ctx.Harness.api.post = (p, b) => { refused.posts.push(p + ' ' + b.id); return nextAnswer(); };
    A.eq(refused.startRowSignIn('fiverr'), true, 'SIGN IN again starts a new flow');
    A.eq(refused.rowMsgs.get('fiverr').text, 'starting sign-in for Fiverr…', 'the next sign-in attempt replaces the kept refusal');
  }
  /* ---------- 2026-12-24: the row says what a service is for, the page is read again after a change, and the GitHub code
     stands in its window ---------- */
  const says = renderCatalog({ id: 'webflow', name: 'Webflow', authType: 'oauth', url: 'x', blurb: 'Build and publish sites' });
  A.ok(/<span class="cc-brief" data-tip="Build and publish sites">Build and publish sites<\/span><\/summary>/.test(says) && /aria-label="Connection details for Webflow — Build and publish sites"/.test(says),
    'a service row says what the service is for, whole in its hover tip and its spoken words, never "sign in" beside a key that says SIGN IN');
  A.ok(/>Local service · Runs beside you<\/span>/.test(renderCatalog({ id: 'loc', name: 'Loc', local: true, blurb: 'Runs beside you' })), 'a local service says both');
  A.ok(/>Setup saved<\/span>/.test(savedCard), 'a saved one still says it is saved');
  const long = 'Search your Fireflies meeting transcripts, summaries, and action items.', needs = renderCatalog({ id: 'fireflies', name: 'Fireflies', authType: 'oauth', url: 'x', blurb: long + ' Needs Fireflies sign-in (OAuth).' });
  A.ok(!/Needs Fireflies/.test(needs) && needs.includes('<div class="cc-blurb">' + long + '</div>'), 'how it is set up is on its key, not a second time in the line and the opened card');
  const shot = renderCatalog({ id: 'px', name: 'Px', authType: 'none', url: 'x', blurb: 'Templated image and design rendering at scale — product mockups, social graphics, thumbnails.' });
  A.ok(/ — product mockups, social graphics, thumbnails\.">Templated image and design rendering at scale<\/span>/.test(shot), 'a long line ends at its first pause, all of it in the hover tip');
  const liveCard = live => renderCatalog({ id: 'exa', name: 'Exa', installed: true, blurb: 'Search', live });
  A.ok(/>Connected · 3 tools<\/span>/.test(liveCard({ state: 'up', enabled: true, toolCount: 3 })) && /cc-warning"[^>]*>Not working<\/span>/.test(liveCard({ state: 'error', enabled: true })) && />Switched off<\/span>/.test(liveCard({ state: 'down', enabled: false })) && />Setup saved<\/span>/.test(liveCard({ state: 'connecting', enabled: true })),
    'YOUR SERVICES says which one works and which does not, as CONNECTED does');
  const away = renderService({ id: 'stripe', label: 'Stripe', enabled: true, state: 'error', detail: 'connector request failed: fetch failed [ENETUNREACH]', url: 'x' }, 0), refusal = renderService({ id: 'z', label: 'Zapier', enabled: true, state: 'error', detail: 'The key was refused (401)', url: 'x' }, 0);
  A.ok(away.indexOf('<div class="mc-summary">Stripe could not be reached. Check your internet connection, then press RELOAD.</div>') > 0 && away.indexOf('[ENETUNREACH]') > away.indexOf('<details'), 'a service that could not be reached says so and what to do; the raw line stays in its details');
  A.ok(refusal.includes('<div class="mc-summary">The key was refused (401)</div>') && refusal.split('The key was refused').length === 2, 'the service\'s own answer stands in the open, once');
  const lift = (head, ctx) => vm.runInNewContext('(' + A.fnBody(station, head) + ')', ctx);
  for (const read of [async () => { throw new Error('away'); }, async () => ({ connectors: [] })]) {
    let platforms = 0, again = null; const el = {};
    await lift('async function refresh() {\n      try {\n        const j = await Harness.api.get(\'/api/connectors\');', {
      Harness: { api: { get: read } }, H: { sayUnread: (host, words, f) => { again = f; } }, body: { querySelector: () => el }, listEl: el, lastList: [], renderHandoffs() {}, storageNoticeHtml: () => '', wireRemoveButtons() {}, kyPlatformsRefresh: () => { platforms++; }
    })();
    A.eq(platforms, 1, 'every new reading of the connections reads CONNECTED PLATFORMS on the same page again');
    A.eq(typeof again === 'function', read.toString().includes('away'), 'a reading that failed has the key that reads again');
  }
  {
    const placed = [], cancelled = [], hung = []; let focused = '';
    const node = name => ({ name, on: {}, attrs: {}, addEventListener(t, f) { this.on[t] = f; }, setAttribute(k, v) { this.attrs[k] = v; }, focus() { focused = this.name; }, scrollIntoView() {} });
    const parts = {}, notice = Object.assign(node('notice'), { querySelector: q => parts[q] || (parts[q] = node(q)), contains: () => true, removed: 0, remove() { this.removed++; }, show() {}, showModal() {} , style: {} });
    const controller = new AbortController();
    const run = lift('async function ccDeviceSignIn(', {
      document: { createElement: () => notice, body: { appendChild: n => hung.push(n) }, activeElement: null }, window: {}, body: { querySelectorAll: () => [], isConnected: true }, esc: String,
      ccCancelSignIn: id => { cancelled.push(id); controller.abort(); }, openSignIn: async () => ({ opened: true }), ccPendingWin: new Map(), ccAttempts: new Map(), ccPending: new Set(), ccResetSignBtn() {},
      ccMsgEl: null, listEl: { querySelector: () => node('row key') }, ccListEl: { querySelector: () => null }, Harness: { api: { post: async () => ({ ok: true, j: { state: 'pending' } }) } }, setTimeout, U: {}
    })('github', { before: n => placed.push(n), textContent: '' }, { userCode: 'ABCD-1234', url: 'x', expiresIn: 60, attemptId: 'a' }, controller);
    await Promise.resolve();
    A.ok(placed[0] === notice && !hung.length, 'the GitHub code stands in the window, above the line that reports it, never in a box on the page');
    A.eq(focused, '[data-device-copy]', 'the keyboard starts on COPY CODE');
    let stopped = 0; if (notice.on.keydown) notice.on.keydown({ key: 'Escape', preventDefault() {}, stopPropagation() { stopped++; } });
    A.eq(cancelled.join() + stopped, 'github1', 'Escape there cancels the sign-in and leaves the window open');
    A.ok(notice.removed >= 1 && focused === 'row key', 'and the keyboard goes back to the key that asked');
    controller.abort();
  }
  const line = ok => ({ textContent: 'words', on: ok, classList: { contains() { return ok; }, remove() { ok = false; } } });
  const done = line(true), failed = line(false);
  lift('function clearDone() {', { msgEl: done, ccMsgEl: failed, kyMsgEl: line(false) })();
  A.eq([done.textContent, failed.textContent].join('|'), '|words', 'a removed or switched service takes the earlier "connected" words with it; a refusal stays');
  A.report('connectors-ui');
})().catch(e => { console.log('FAIL: threw ' + (e && e.stack || e)); process.exit(1); });
