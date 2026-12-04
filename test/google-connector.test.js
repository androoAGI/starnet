'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const { desktopClient, loadDesktopClient } = require('../sidecar/mcp/google-client.js');
const { ENDPOINTS, TOOLS, makeGoogleTransport, productForUrl } = require('../sidecar/mcp/transport.google.js');
const { makeMcpClient } = require('../sidecar/mcp/client.js');
const { resolveConnectorOauthTarget } = require('../sidecar/mcp/oauth-target.js');
const catalog = require('../sidecar/mcp/catalog.js');

(async () => {
  const installed = { installed: { client_id: '123456-starnettest.apps.googleusercontent.com' } };
  assert.equal(desktopClient(installed).tokenEndpointAuthMethod, 'none');
  assert.equal(desktopClient({ installed: { ...installed.installed, client_secret: 'native-metadata' } }).tokenEndpointAuthMethod, 'client_secret_post');
  assert.throws(() => desktopClient({ web: installed.installed }), /Desktop/);
  assert.throws(() => desktopClient({ installed: { client_id: 'bogus' } }), /invalid/);
  assert.throws(() => desktopClient({ installed: { ...installed.installed, token_uri: 'https://evil.invalid' } }), /host/);
  assert.equal(loadDesktopClient({ env: {}, readFile() { throw Error('not configured'); } }), null);
  assert.equal(loadDesktopClient({ env: { STARNET_GOOGLE_DESKTOP_CLIENT_JSON: JSON.stringify(installed) }, readFile() { throw Error('must use publisher environment'); } }).clientId, installed.installed.client_id);
  assert.equal(productForUrl(ENDPOINTS.gmail + '.evil'), null);
  const legacy = resolveConnectorOauthTarget('gmail', catalog, [{ id: 'gmail', oauth: true, transport: 'http', url: 'https://gmailmcp.googleapis.com/mcp/v1' }]);
  assert.equal(legacy.custom, false);
  assert.equal(legacy.entry.url, ENDPOINTS.gmail);
  assert.equal(resolveConnectorOauthTarget('gmail', catalog, [{ id: 'gmail', oauth: true, transport: 'http', url: 'https://custom.example/mcp' }]).custom, true);

  const examples = {
    search_messages: { query: 'from:test@example.invalid', pageToken: 'next&evil=1' }, read_message: { messageId: 'message-1' },
    read_thread: { threadId: 'thread-1' }, read_attachment: { messageId: 'message-1', attachmentId: 'attachment-1' },
    send_email: { to: ['Test <test@example.invalid>'], subject: 'Hello', body: 'Hi' },
    create_draft: { raw: Buffer.from('To: test@example.invalid\r\nSubject: Test\r\n\r\nHello').toString('base64url') }, send_draft: { draftId: 'draft-1' },
    list_files: { query: "name contains 'test'" }, get_file: { fileId: 'file-1' }, export_file: { fileId: 'file-1', mimeType: 'text/plain' },
    create_file: { metadata: { name: 'Test' } }, update_file: { fileId: 'file-1', metadata: { name: 'Updated' } },
    list_calendars: {}, list_events: {}, get_event: { eventId: 'event-1' }, free_busy: { timeMin: '2026-09-06T00:00:00Z', timeMax: '2026-09-07T00:00:00Z', calendarIds: ['primary'] },
    get_document: { documentId: 'document-1' }, create_document: { title: 'Test' },
    get_spreadsheet: { spreadsheetId: 'sheet-1' }, read_values: { spreadsheetId: 'sheet-1', range: "'Sheet 1'!A1:B2" },
    create_spreadsheet: { title: 'Test' }, write_values: { spreadsheetId: 'sheet-1', range: 'A1', values: [['=1+1']] }
  };
  let exercised = 0;
  for (const [product, url] of Object.entries(ENDPOINTS)) {
    const calls = [];
    const client = makeMcpClient({ timeoutMs: 1000, transport: makeGoogleTransport({ url, token: 'TEST_TOKEN', fetchImpl: async (target, opts) => {
      calls.push({ target, opts });
      assert.equal(opts.headers.Authorization, 'Bearer TEST_TOKEN');
      assert.equal(opts.redirect, 'error');
      assert.ok(!target.includes('TEST_TOKEN'));
      return new Response(JSON.stringify({ id: 'fixture', messages: [{ id: 'message-1' }] }), { headers: { 'Content-Type': 'application/json' } });
    } }) });
    await client.initialize();
    assert.equal(calls.length, 1, product + ' verifies Google before connected');
    const defs = await client.listTools();
    assert.equal(defs.length, TOOLS[product].length);
    for (const def of defs) {
      const name = def.name.replace(/^(docs_|sheets_)/, '');
      const args = name === 'batch_update' ? product === 'google-docs' || def.name.startsWith('docs_') ? { documentId: 'document-1', requests: [{ insertText: { text: 'hi', endOfSegmentLocation: {} } }] } : { spreadsheetId: 'sheet-1', requests: [{ addSheet: { properties: { title: 'New' } } }] } : examples[name];
      const response = await client.callTool(def.name, args);
      assert.equal(response.isError, false);
      assert.ok(calls.at(-1).target.startsWith(product === 'google-files' ? ENDPOINTS[def.name.startsWith('docs_') ? 'google-docs' : def.name.startsWith('sheets_') ? 'google-sheets' : 'google-drive'] : url.replace(/#.*$/, '')));
      if (def.name === 'write_values') assert.equal(new URL(calls.at(-1).target).searchParams.get('valueInputOption'), 'RAW');
      if (def.name === 'search_messages') assert.equal(new URL(calls.at(-1).target).searchParams.get('pageToken'), 'next&evil=1');
      exercised++;
    }
    const before = calls.length;
    await assert.rejects(client.callTool('nonexistent', {}), /Unknown/);
    await assert.rejects(client.callTool(defs[0].name, { url: 'https://evil.invalid' }), /Unknown argument/);
    assert.equal(calls.length, before, 'invalid tools never reach the network');
    client.close();
  }
  // Per-service release (google-client.js SERVICES/RELEASED): each service opens on its own Google tier.
  {
    const G = require('../sidecar/mcp/google-client.js');
    const shippedEarlyAccess = G.EARLY_ACCESS;
    G.EARLY_ACCESS = false;   // exercise the per-service map (the post-verification shape) explicitly
    assert.deepEqual(Object.keys(G.SERVICES).sort(), Object.keys(ENDPOINTS).filter(id => id !== 'google-files').sort(), 'every local adapter endpoint is a gated service');
    for (const id of Object.keys(G.SERVICES)) assert.equal(G.SERVICES[id].url, ENDPOINTS[id], id + ' gates the exact adapter endpoint');
    assert.equal(G.SERVICES.gmail.tier, 'restricted'); assert.equal(G.SERVICES['google-drive'].tier, 'restricted');
    for (const id of ['gmail-send', 'google-calendar', 'google-docs', 'google-sheets']) assert.equal(G.SERVICES[id].tier, 'sensitive', id + ' needs no security assessment');
    assert.ok(Object.values(G.RELEASED).every(v => v === false), 'source ships every broad service deferred');
    const cfgOf = id => ({ id, url: ENDPOINTS[id], transport: 'http', googleApi: true });
    const saved = Object.assign({}, G.RELEASED);
    try {
      G.RELEASED['google-calendar'] = true;
      assert.equal(G.connectorDeferred(cfgOf('google-calendar')), false, 'a released service opens');
      for (const id of ['gmail', 'gmail-send', 'google-drive', 'google-docs', 'google-sheets']) assert.equal(G.connectorDeferred(cfgOf(id)), true, id + ' stays deferred when only Calendar is released');
      assert.equal(G.connectorDeferred({ id: 'google-calendar', url: 'https://calendarmcp.googleapis.com/mcp/v1', transport: 'http' }), true, 'an old hosted endpoint cannot ride a released id');
      assert.equal(G.connectorDeferred({ id: 'custom', url: ENDPOINTS['google-calendar'] + '/x', transport: 'http' }), true, 'a near-miss URL is not the released service');
      assert.equal(G.connectorDeferred({ id: 'google-files', url: G.FILES_URL, googleApi: true }), false, 'selected files keeps its own switch');
      assert.equal(G.connectorDeferred({ id: 'notion', url: 'https://mcp.notion.com/mcp', transport: 'http' }), false, 'non-Google connectors are untouched');
    } finally { Object.assign(G.RELEASED, saved); }
    assert.match(G.deferredMessage(cfgOf('gmail')), /^Gmail is deferred until .*security assessment/);
    assert.match(G.deferredMessage(cfgOf('google-calendar')), /^Google Calendar is deferred until Google’s app verification is complete\./);
    assert.ok(!/assessment/.test(G.deferredMessage(cfgOf('gmail-send'))), 'send-only never waits on the assessment');
    assert.equal(G.deferredMessage({ url: 'https://gmailmcp.googleapis.com/mcp/v1' }), G.DEFERRED, 'legacy endpoints keep the generic notice');
    // EARLY ACCESS: a build flag, off in source, only ever read from the bundled registration.
    assert.equal(shippedEarlyAccess, true, 'source ships early access until Google verification (Andrew, 2026-09-23)');
    assert.equal(G.loadEarlyAccess({ readFile: () => JSON.stringify({ installed: {}, earlyAccess: true }) }), true);
    assert.equal(G.loadEarlyAccess({ readFile: () => JSON.stringify({ installed: {} }) }), false);
    assert.equal(G.loadEarlyAccess({ readFile: () => { throw Object.assign(new Error('missing'), { code: 'ENOENT' }); } }), false, 'no staged registration is not early access');
    assert.equal(G.loadEarlyAccess({ readFile: () => '{"earlyAccess":"true"}' }), false, 'only a literal true counts');
    try {
      G.EARLY_ACCESS = true;
      for (const id of Object.keys(G.SERVICES)) assert.equal(G.connectorDeferred(cfgOf(id)), false, id + ' opens in an early-access build');
      assert.equal(G.connectorDeferred({ id: 'gmail', url: 'https://gmailmcp.googleapis.com/mcp/v1', transport: 'http' }), true, 'legacy endpoints stay deferred even in early access');
      // SIGN-IN HELD: the restricted tier is one Google blocks outright, so its NEW sign-in is held — by tier, one rule
      // USER CAP REACHED (source default, console reading 2026-11-30): Google blocks every NEW account on the sensitive
      // tier too, so every service's new sign-in is held; only an installation with a saved connection signs in again
      assert.equal(G.USER_CAP_REACHED, true, 'source ships the cap as reached until Google approves the sensitive tier');
      for (const id of Object.keys(G.SERVICES)) {
        assert.equal(G.signInHeld(cfgOf(id)), true, id + ': a new sign-in is held past the user cap');
        assert.equal(G.signInHeld(cfgOf(id), { saved: true }), G.SERVICES[id].tier === 'restricted', id + ': a saved connection signs in again unless Google blocks the tier outright');
        assert.equal(G.connectorDeferred(cfgOf(id)), false, id + ': holding the sign-in never defers a saved connection');
      }
      G.USER_CAP_REACHED = false;
      try { for (const id of Object.keys(G.SERVICES)) assert.equal(G.signInHeld(cfgOf(id)), G.SERVICES[id].tier === 'restricted', id + ': under the cap, held exactly when restricted'); }
      finally { G.USER_CAP_REACHED = true; }
      assert.deepEqual(G.heldUse(cfgOf('gmail')), { id: 'gmail-app-password', name: 'Gmail (app password)' });
      assert.deepEqual(G.heldUse(cfgOf('gmail-send')), { id: 'gmail-app-password', name: 'Gmail (app password)' });
      assert.deepEqual(G.heldUse(cfgOf('google-drive')), { id: 'google-files', name: 'Selected Google files' });
      assert.deepEqual(G.heldUse(cfgOf('google-docs')), { id: 'google-files', name: 'Selected Google files' });
      assert.deepEqual(G.heldUse(cfgOf('google-sheets')), { id: 'google-files', name: 'Selected Google files' });
      assert.equal(G.heldUse(cfgOf('google-calendar')), null, 'Calendar has no other route: its held line names none');
      assert.equal(G.heldMessage(cfgOf('google-docs')), 'Google blocks StarNet’s Google Docs sign-in until StarNet passes Google’s review. Meanwhile you can try Selected Google files instead.');
      assert.equal(G.heldMessage(cfgOf('google-calendar')), 'Google blocks StarNet’s Google Calendar sign-in until StarNet passes Google’s review.');
      // it points to the alternative and never says it works: the card existing proves nothing about the account (GitHub #148)
      assert.equal(G.heldMessage(cfgOf('gmail')), 'Google blocks StarNet’s Gmail sign-in until StarNet passes Google’s review. Meanwhile you can try Gmail (app password) instead.');
      assert.equal(G.heldMessage(cfgOf('google-drive')), 'Google blocks StarNet’s Google Drive sign-in until StarNet passes Google’s review. Meanwhile you can try Selected Google files instead.');
      for (const id of Object.keys(G.SERVICES)) assert.ok(!/works/.test(G.heldMessage(cfgOf(id))), id + ': the held line never says the alternative works');
      assert.equal(G.heldMessage(cfgOf('google-drive'), false), 'Google blocks StarNet’s Google Drive sign-in until StarNet passes Google’s review.', 'never points to an alternative this build cannot connect');
      assert.equal(G.signInHeld({ id: 'notion', url: 'https://mcp.notion.com/mcp', transport: 'http' }), false, 'non-Google connectors are untouched');
      assert.equal(G.signInHeld({ id: 'google-files', url: G.FILES_URL, googleApi: true }), false, 'Selected Google files is never held');
      const savedHeld = Object.assign({}, G.RELEASED);
      try { G.RELEASED.gmail = true; assert.equal(G.signInHeld(cfgOf('gmail')), false, 'a released restricted service is not held'); }
      finally { Object.assign(G.RELEASED, savedHeld); }
      G.RELEASE_DEFERRED = false;
      try { assert.equal(G.signInHeld(cfgOf('gmail')), false, 'review/test builds (open all) are never held'); }
      finally { G.RELEASE_DEFERRED = true; }
    } finally { G.EARLY_ACCESS = false; }
    const wf = dir => fs.readFileSync(path.join(__dirname, '../.github/workflows', dir), 'utf8');
    assert.ok(!/STARNET_GOOGLE_EARLY_ACCESS/.test(wf('release-train.yml')), 'the public release train can never stage early access');
    assert.match(wf('desktop-build.yml'), /google_early_access:[\s\S]*default: "false"/, 'internal builds opt in explicitly, default off');
  }
  // Send-only Gmail: one tool, a well-formed MIME message, and header injection refused before any network call.
  {
    const { mimeMessage } = require('../sidecar/mcp/transport.google.js');
    assert.deepEqual(TOOLS['gmail-send'].map(t => t.name), ['send_email']);
    const raw = Buffer.from(mimeMessage({ to: ['Ann <ann@example.invalid>'], bcc: ['b@example.invalid'], subject: 'Grüße', body: 'hi\r\nBcc: evil@example.invalid' }), 'base64url').toString();
    const [head, body] = raw.split('\r\n\r\n');
    assert.ok(head.startsWith('To: Ann <ann@example.invalid>\r\nBcc: b@example.invalid\r\nSubject: =?UTF-8?B?'), 'recipients + RFC 2047 subject');
    assert.equal(Buffer.from(body.replace(/\r\n/g, ''), 'base64').toString(), 'hi\r\nBcc: evil@example.invalid', 'body text is inert base64, never headers');
    for (const bad of [{ to: ['a@example.invalid\r\nBcc: e@example.invalid'] }, { to: ['a@example.invalid, c@example.invalid'] }, { to: ['not-an-address'] }, { to: ['a@example.invalid'], subject: 'x\r\nBcc: e@example.invalid' }]) {
      assert.throws(() => mimeMessage(Object.assign({ subject: 's', body: 'b' }, bad)), /Invalid|line breaks/);
    }
  }
  for (const status of [401, 403, 429, 500]) {
    const client = makeMcpClient({ transport: makeGoogleTransport({ url: ENDPOINTS.gmail, token: 'TEST_TOKEN', fetchImpl: async () => new Response('sensitive echoed token', { status }) }), timeoutMs: 1000 });
    await assert.rejects(client.initialize(), e => e.message.includes('HTTP ' + status) && !e.message.includes('sensitive'));
    client.close();
  }
  let cleanupSignal;
  const failedCleanup = makeMcpClient({ transport: makeGoogleTransport({ url: ENDPOINTS.gmail, token: 't', fetchImpl: async (_, opts) => {
    cleanupSignal = opts.signal;
    return { ok: false, status: 401, body: { cancel() { throw new Error('private cleanup details'); } } };
  } }) });
  await assert.rejects(failedCleanup.initialize(), e => e.message.includes('HTTP 401') && !e.message.includes('private'));
  assert.equal(cleanupSignal.aborted, true, 'failed error-body cancellation aborts the request while preserving the API status');
  failedCleanup.close();
  const blocked = makeMcpClient({ timeoutMs: 1000, transport: makeGoogleTransport({ url: ENDPOINTS.gmail, token: 't', timeoutMs: 20, fetchImpl: () => new Promise(() => {}) }) });
  await assert.rejects(blocked.initialize(), /timed out/); blocked.close();
  const oversized = makeMcpClient({ timeoutMs: 1000, transport: makeGoogleTransport({ url: ENDPOINTS.gmail, token: 't', fetchImpl: async () => new Response('x'.repeat(8 * 1024 * 1024 + 1)) }) });
  await assert.rejects(oversized.initialize(), /8 MiB/); oversized.close();
  const ui = fs.readFileSync(path.join(__dirname, '../frontend/app/windows/connectors.js'), 'utf8');
  assert.ok(!/data-cc-oclient|enroll in the preview|placeholder="client secret"/.test(ui));
  assert.ok(ui.includes('SIGN IN WITH GOOGLE'));
  {
    // A Google sign-in that times out on an early-access card names the hard block Google sometimes shows instead of
    // Advanced ("This app is blocked", 11-30), and the connection to use, only when that card can sign in here.
    const start = ui.indexOf('function ccTimeoutText(');
    assert.ok(start > 0 && /out\.textContent = ccTimeoutText\(e, ccEntry\('google-files'\)\);/.test(ui), 'the sign-in timeout line comes from ccTimeoutText');
    const open = ui.indexOf('{', start); let depth = 0, end = open;
    for (; end < ui.length; end++) { if (ui[end] === '{') depth++; else if (ui[end] === '}' && --depth === 0) break; }
    const timeoutText = require('node:vm').runInNewContext('(' + ui.slice(start, end + 1) + ')');
    const files = { id: 'google-files', name: 'Selected Google files', signInAvailable: true };
    assert.equal(timeoutText({ id: 'google-docs', earlyAccess: true }, files),
      'Sign-in timed out. Sign in again, then return to your task. If Google said the app is blocked, there is no way through yet — use Selected Google files instead.');
    assert.equal(timeoutText({ id: 'google-sheets', earlyAccess: true }, Object.assign({}, files, { signInAvailable: false })),
      'Sign-in timed out. Sign in again, then return to your task. If Google said the app is blocked, there is no way through yet.', 'never points at a card this build cannot connect');
    assert.equal(timeoutText({ id: 'notion' }, files), 'Sign-in timed out. Sign in again, then return to your task.', 'a non-Google sign-in keeps its line');
  }
  const train = fs.readFileSync(path.join(__dirname, '../.github/workflows/release-train.yml'), 'utf8');
  assert.ok(train.includes('run: node scripts/stage-google-client.mjs\n'));
  assert.ok(!train.includes('stage-google-client.mjs --optional'));
  const stageRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'starnet-google-stage-'));
  try {
    fs.mkdirSync(path.join(stageRoot, 'scripts'));
    fs.mkdirSync(path.join(stageRoot, 'sidecar/mcp'), { recursive: true });
    fs.copyFileSync(path.join(__dirname, '../scripts/stage-google-client.mjs'), path.join(stageRoot, 'scripts/stage-google-client.mjs'));
    fs.copyFileSync(path.join(__dirname, '../sidecar/mcp/google-client.js'), path.join(stageRoot, 'sidecar/mcp/google-client.js'));
    const stage = (raw, optional = false) => spawnSync(process.execPath, [path.join(stageRoot, 'scripts/stage-google-client.mjs'), ...(optional ? ['--optional'] : [])], {
      encoding: 'utf8', env: { ...process.env, STARNET_GOOGLE_DESKTOP_CLIENT_JSON: raw, NODE_OPTIONS: '' }
    });
    const staged = path.join(stageRoot, 'sidecar/mcp/google-client.json');
    fs.writeFileSync(staged, JSON.stringify(installed));
    assert.equal(stage(JSON.stringify(installed)).status, 0, 'selected files stages registration while broad access stays deferred');
    assert.equal(fs.existsSync(staged), true);
    assert.equal(stage('').status, 1, 'selected files release requires publisher registration');
    // Verify the future enabled build still enforces its registration contract.
    const clientModule = path.join(stageRoot, 'sidecar/mcp/google-client.js');
    fs.writeFileSync(clientModule, fs.readFileSync(clientModule, 'utf8').replace('const RELEASE_DEFERRED = true;', 'const RELEASE_DEFERRED = false;'));
    assert.equal(stage('').status, 1, 'public builds refuse absent registration');
    assert.equal(stage(JSON.stringify({ web: installed.installed })).status, 1, 'web secrets never enter a desktop package');
    const malformed = stage('not-json-SENSITIVE-CANARY');
    assert.equal(malformed.status, 1); assert.ok(!malformed.stderr.includes('SENSITIVE-CANARY'));
    assert.equal(stage(JSON.stringify(installed)).status, 0);
    assert.equal(JSON.parse(fs.readFileSync(staged, 'utf8')).installed.client_id, installed.installed.client_id);
    assert.equal(fs.statSync(staged).mode & 0o444, 0o444, 'installed native metadata remains readable across OS accounts');
    assert.equal(stage('', true).status, 0);
    assert.equal(fs.existsSync(staged), false, 'internal builds cannot inherit a stale registration');
    // EARLY ACCESS is stamped into the registration only when the build asks for it.
    const stageEarly = (flag) => spawnSync(process.execPath, [path.join(stageRoot, 'scripts/stage-google-client.mjs')], {
      encoding: 'utf8', env: { ...process.env, STARNET_GOOGLE_DESKTOP_CLIENT_JSON: JSON.stringify(installed), STARNET_GOOGLE_EARLY_ACCESS: flag, NODE_OPTIONS: '' }
    });
    assert.equal(stageEarly('').status, 0);
    assert.equal(JSON.parse(fs.readFileSync(staged, 'utf8')).earlyAccess, undefined, 'a normal build carries no early-access flag');
    assert.equal(stageEarly('1').status, 0);
    assert.equal(JSON.parse(fs.readFileSync(staged, 'utf8')).earlyAccess, true, 'an early-access build stamps the flag into the bundled registration');
    assert.equal(JSON.parse(fs.readFileSync(staged, 'utf8')).installed.client_id, installed.installed.client_id, 'and still ships only the installed client');
  } finally { fs.rmSync(stageRoot, { recursive: true, force: true }); }
  console.log('google-connector: PASS (native registration, legacy routing, ' + exercised + ' real MCP tool paths, validation, API errors, timeout, bounds, customer UI, release gate)');
})().catch(e => { console.error(e); process.exitCode = 1; });
