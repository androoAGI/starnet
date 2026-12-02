'use strict';
/* A remote MCP vendor refuses StarNet's DYNAMIC CLIENT REGISTRATION with 403 + an HTML bot-check page (Fiverr, Mac
   0.15.4, 11-30: SIGN IN "had no visible result"). On a real sidecar, against synthetic hosts:
   - oauth/start answers 502 with the stable code dcr_refused and ONE plain sentence naming the registration host and
     the status, never a word of the page;
   - "the connector's public tools still work" is said only when the live row proves it (up, with tools, unsigned) —
     a row whose every call needs sign-in gets the refusal alone;
   - nothing is saved by the refusal: no cached client, the row keeps its config, state and tools. */
const assert = require('node:assert/strict');
const path = require('node:path');
const { SidecarFixture } = require('./helpers/sidecar-fixture.js');

const PAGE_WORDS = /captcha|human|denied|PXSECRET|DOCTYPE|<|oauth\/register/i;

(async () => {
  const fixture = SidecarFixture.create({ prefix: 'starnet-dcr-refused-', timeoutMs: 30000, env: {
    STARNET_DEFAULT_MODEL: 'replay', STARNET_OPENROUTER_KEY: '',
    STARNET_CONNECTOR_ENCRYPTION_KEY: '3b'.repeat(32),
    NODE_OPTIONS: '--require=' + path.join(__dirname, 'fixtures/dcr-refused.cjs').replace(/\\/g, '/')
  } });
  try {
    await fixture.start();
    const save = async (id, url) => fixture.json('POST', '/api/connectors', { id, label: id, transport: 'http', url, oauth: true, enabled: true });
    const pub = await save('fiverr', 'https://mcp.dcr-fixture.example.com/mcp');
    assert.equal(pub.status, 200, 'the public-tools vendor saves: ' + JSON.stringify(pub.body));
    const locked = await save('locked', 'https://locked.dcr-fixture.example.com/mcp');
    assert.ok(locked.body && locked.body.saved === true, 'the sign-in-only vendor saves too: ' + JSON.stringify(locked.body));
    const list = async () => (await fixture.json('GET', '/api/connectors')).body.connectors || [];
    const before = (await list()).find(c => c.id === 'fiverr');
    assert.ok(before && before.state === 'up' && before.toolCount === 1 && before.oauth === true && !before.oauthAuthorized,
      'precondition: the public tools answer unsigned: ' + JSON.stringify(before));

    const start = await fixture.json('POST', '/api/connectors/oauth/start', { id: 'fiverr', attemptId: 'dcr_refused_proof_1' });
    assert.equal(start.status, 502, 'a refused registration is a 502');
    assert.equal(start.body.code, 'dcr_refused', 'the 502 carries the stable code dcr_refused');
    assert.equal(start.body.error, 'auth.dcr-fixture.example.com refused app registration (HTTP 403; it returned a web page, likely a bot check). The connector\'s public tools still work.',
      'one plain sentence: whose host refused, the status, and the public tools the live row proves');
    assert.ok(!PAGE_WORDS.test(start.body.error), 'no page text or markup reaches the answer');
    assert.ok(!start.body.url, 'no consent URL is minted');

    const lockedStart = await fixture.json('POST', '/api/connectors/oauth/start', { id: 'locked', attemptId: 'dcr_refused_proof_2' });
    assert.equal(lockedStart.status, 502);
    assert.equal(lockedStart.body.code, 'dcr_refused');
    assert.equal(lockedStart.body.error, 'auth.dcr-fixture.example.com refused app registration (HTTP 403; it returned a web page, likely a bot check).',
      'a row with no working public tools is never told they still work');

    const after = (await list()).find(c => c.id === 'fiverr');
    assert.ok(after && after.state === 'up' && after.toolCount === 1 && after.oauth === true && !after.oauthAuthorized && after.url === before.url,
      'the refusal changes nothing on the row: ' + JSON.stringify(after));
    const again = await fixture.json('POST', '/api/connectors/oauth/start', { id: 'fiverr', attemptId: 'dcr_refused_proof_3' });
    assert.ok(again.status === 502 && again.body.code === 'dcr_refused' && !again.body.url, 'a retry registers again: no client was cached for the refusing server');
    const log = String(fixture.output ? fixture.output() : '');
    assert.ok(!/PXSECRET|px-captcha/.test(log), 'the page never reaches the sidecar log');
    console.log('connector-dcr-refused.e2e: PASS (dcr_refused 502 names the host + status, public tools claimed only when the row proves them, nothing saved, no page text)');
  } finally { await fixture.dispose(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
