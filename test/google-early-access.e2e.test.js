'use strict';
/* An EARLY ACCESS build on a real sidecar, PAST GOOGLE'S USER CAP (source default since the console read
   "100 users / 100 user cap" on 2026-11-30). Google shows every NEW account "This app is blocked" with no Advanced —
   the restricted tier always did (GitHub #148), the sensitive tier does once the cap is spent (Google Docs report,
   v0.15.0) — so every Google service's new sign-in is HELD: the card says so in one line and points at the connection
   to try instead where one exists, and the route refuses. Nothing is deferred: an installation that already holds a
   connection for a sensitive service is inside the cap, so it signs in again and its sign-in reaches Google. Selected
   Google files (drive.file, not a capped scope) stays open. Old hosted endpoints stay refused. Synthetic Google only. */
const assert = require('node:assert/strict');
const path = require('node:path');
const { SidecarFixture } = require('./helpers/sidecar-fixture.js');

(async () => {
  const fixture = SidecarFixture.create({ prefix: 'starnet-google-early-', timeoutMs: 30000, env: {
    STARNET_GOOGLE_DESKTOP_CLIENT_JSON: JSON.stringify({ installed: { client_id: '123456-starnettest.apps.googleusercontent.com' } }),
    STARNET_DEFAULT_MODEL: 'replay', STARNET_OPENROUTER_KEY: '',
    STARNET_CONNECTOR_ENCRYPTION_KEY: '3a'.repeat(32),
    NODE_OPTIONS: '--require=' + JSON.stringify(path.join(__dirname, 'fixtures/google-early-access.cjs').replace(/\\/g, '/'))
  } });
  try {
    await fixture.start();
    const catalog = async () => (await fixture.json('GET', '/api/connectors/catalog')).body.connectors;
    const all = await catalog();
    const cards = all.filter(c => c.googleApi && c.id !== 'google-files');
    assert.equal(cards.length, 6);
    const FILES = ['google-files', 'Selected Google files'], APP_PW = ['gmail-app-password', 'Gmail (app password)'];
    const HELD = {
      gmail: ['Gmail', APP_PW], 'gmail-send': ['Gmail (send only)', APP_PW],
      'google-drive': ['Google Drive', FILES], 'google-docs': ['Google Docs', FILES], 'google-sheets': ['Google Sheets', FILES],
      'google-calendar': ['Google Calendar', null]
    };
    for (const c of cards) {
      assert.ok(HELD[c.id], c.id + ' is a known Google service');
      const [name, use] = HELD[c.id];
      assert.equal(c.releaseDeferred, false, c.id + ' is not deferred in early access');
      assert.equal(c.signInHeld, true, c.id + ' sign-in is held (Google blocks every new account past the user cap)');
      assert.equal(c.signInAvailable, false, c.id + ' offers no sign-in');
      if (use) {
        assert.equal(c.useInstead, use[0], c.id + ' points at the connection to try instead');
        assert.ok(all.some(x => x.id === use[0]), use[0] + ' is in the catalog');
      } else assert.ok(!c.useInstead, c.id + ' names no alternative: none exists');
      assert.equal(c.signInMessage, 'Google blocks StarNet’s ' + name + ' sign-in until StarNet passes Google’s review.' + (use ? ' Meanwhile you can try ' + use[1] + ' instead.' : ''), c.id + ': one honest line, never that the alternative works');
      assert.ok(!c.earlyAccess && !/Advanced|Sign in with Google/.test(c.blurb), c.id + ' never promises a way through Google: ' + c.blurb);
    }
    const files = all.find(c => c.id === 'google-files');
    assert.ok(files && !files.earlyAccess && !/^Early access/.test(files.blurb), 'Selected Google files is a verified surface, not early access');
    assert.ok(!files.signInHeld && files.signInAvailable === true, 'Selected Google files is not a capped scope: it stays open');
    for (const id of Object.keys(HELD)) {
      const held = await fixture.json('POST', '/api/connectors/oauth/start', { id });
      assert.equal(held.status, 503, id + ': the route refuses a held sign-in too');
      assert.equal(held.body.code, 'google_signin_held');
      assert.ok(!held.body.url, id + ': no Google URL is minted');
    }
    const pick = await fixture.json('POST', '/api/connectors/oauth/start', { id: 'google-files' });
    assert.equal(pick.status, 200, 'Selected Google files still reaches Google');
    assert.equal(new URL(pick.body.url).origin, 'https://accounts.google.com');

    // An installation that already holds a Google Docs connection: its account is inside the cap, so it signs in again.
    const docs = all.find(c => c.id === 'google-docs');
    const saved = await fixture.json('POST', '/api/connectors', { id: 'google-docs', transport: 'http', url: docs.url, oauth: true });
    assert.ok(saved.status >= 200 && saved.status < 300, 'a Google Docs connection is saved: ' + saved.status + ' ' + JSON.stringify(saved.body));
    const after = await catalog();
    const docsAfter = after.find(c => c.id === 'google-docs');
    assert.ok(!docsAfter.signInHeld, 'a saved Google Docs connection is not held');
    assert.equal(docsAfter.signInAvailable, true, 'and may sign in again');
    // its card is the early-access one again: the way through Google's warning, and what to do if Google blocks the
    // app outright (the 11-30 blocked-app line), named once
    assert.equal(docsAfter.earlyAccess, true, 'a saved connection’s card is flagged early access');
    assert.match(docsAfter.blurb, /^Early access — Google has not finished verifying StarNet yet\. When Google says the app isn’t verified, choose Advanced, then Go to StarNet\. If Google says the app is blocked, there is no way through yet — use Selected Google files instead\. \S/, 'and names the blocked-app fallback: ' + docsAfter.blurb);
    assert.equal(docsAfter.blurb.split('Early access —').length, 2, 'the early-access lines appear once');
    assert.equal(after.find(c => c.id === 'google-sheets').signInHeld, true, 'a saved Docs connection opens nothing else');
    const again = await fixture.json('POST', '/api/connectors/oauth/start', { id: 'google-docs' });
    assert.equal(again.status, 200, 'the saved connection’s sign-in reaches Google');
    assert.equal(new URL(again.body.url).origin, 'https://accounts.google.com');
    const sheets = await fixture.json('POST', '/api/connectors/oauth/start', { id: 'google-sheets' });
    assert.equal(sheets.status, 503, 'Sheets has no saved connection: still held');

    const legacy = await fixture.json('POST', '/api/connectors', { id: 'gm-legacy', transport: 'http', url: 'https://gmailmcp.googleapis.com/mcp/v1', oauth: true });
    assert.equal(legacy.status, 503, 'old hosted endpoints stay refused');
    console.log('google-early-access.e2e: PASS (past the user cap every new Google sign-in is held with what to try instead, a saved connection signs in again, Selected Google files stays open, legacy refused)');
  } finally { await fixture.dispose(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
