/* node test/web-provenance-ledger-166.test.js — GH #166:
   Independently verifiable per-call web_request provenance & SHA-256 response linkage in run ledgers. */
'use strict';
const A = require('./_assert.js');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const responseProvenance = require('../sidecar/tools/response-provenance.js');
const { makeWebTools } = require('../sidecar/tools/builtin/web.js');
const { makeRegistry } = require('../sidecar/tools/registry.js');
const { makeRunJournal } = require('../sidecar/run-journal.js');
const { readSidecarSource } = require('./helpers/source.js');

function stubFetch(routes) {
  return async (url) => {
    const u = new URL(String(url));
    const key = u.origin + u.pathname;
    const hit = routes[key];
    if (!hit) return { status: 404, headers: { get: () => '' }, text: async () => 'not found' };
    return {
      status: hit.status || 200,
      headers: { get: (k) => (hit.headers && hit.headers[String(k).toLowerCase()]) || '' },
      text: async () => hit.body || ''
    };
  };
}

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'web-prov-166-'));
  try {
    // 1. URL sanitization strips query secrets, hash, and userinfo.
    A.eq(responseProvenance.sanitizeUrl('https://user:pass@API.Example.com/v1/items?api_key=sk_live_secret#frag'),
      'https://api.example.com/v1/items', 'sanitizeUrl strips userinfo, query string, and fragment');
    A.eq(responseProvenance.sanitizeUrl('file:///etc/passwd'), '', 'sanitizeUrl rejects non-http(s) URLs');

    // 2. Host-only Symbol cannot be forged by JSON/plain objects.
    const spoofed = { ok: true, content: 'ok', webProvenance: { responseSha256: 'a'.repeat(64) } };
    A.eq(responseProvenance.recordOf(spoofed), null, 'plain object cannot forge provenance record');
    A.eq(responseProvenance.ledgerEntry(spoofed), null, 'plain object yields null ledgerEntry');

    // 3. Real web_request through registry with redirect, query secret, select projection, and parked file.
    const rawBody = JSON.stringify({ orderId: 42, status: 'shipped', secretEcho: 'SUPER_SECRET_VALUE_999' });
    const scrubbedBody = JSON.stringify({ orderId: 42, status: 'shipped', secretEcho: '[REDACTED]' });
    const parkedFiles = new Map();
    const web = makeWebTools({
      lookup: null,
      politeness: { run: (url, signal, f) => f() },
      fetchImpl: stubFetch({
        'https://api.example.com/v1/start': { status: 302, headers: { location: 'https://cdn.example.com/v2/final?token=redirect_secret' }, body: '' },
        'https://cdn.example.com/v2/final': { status: 200, body: rawBody }
      }),
      redact: (s) => String(s).replace(/SUPER_SECRET_VALUE_999/g, '[REDACTED]')
    });
    const reg = makeRegistry();
    reg.register(web.requestTool);
    const reqArgs = {
      method: 'GET',
      url: 'https://api.example.com/v1/start?api_key=query_secret_123',
      select: ['orderId', 'status']
    };
    const call = {
      id: 'call_prov_1',
      name: 'web_request',
      args: reqArgs,
      argsRaw: JSON.stringify(reqArgs)
    };
    const parkedPath = path.join(dir, 'parked-call-1.txt');
    const res = await reg.dispatch(call, {
      agentId: 'agent',
      runId: 'run-prov-166',
      parkOutput: async (text) => {
        fs.writeFileSync(parkedPath, text, 'utf8');
        parkedFiles.set(parkedPath, text);
        return { path: parkedPath };
      }
    });
    A.eq(res.ok, true, 'web_request succeeded through registry');
    A.eq(responseProvenance.originOf(res), 'https://cdn.example.com', 'existing HTTPS originOf preserved after redirect');

    const entry = responseProvenance.ledgerEntry(res);
    A.ok(!!entry, 'registry carries host-minted provenance to ledgerEntry');
    A.eq(entry.method, 'GET', 'records HTTP method');
    A.eq(entry.requestUrl, 'https://api.example.com/v1/start', 'requestUrl strips query secret');
    A.eq(entry.responseUrl, 'https://cdn.example.com/v2/final', 'responseUrl records final redirect target without query secret');
    A.eq(entry.status, 200, 'records HTTP status');
    A.eq(entry.redirects, 1, 'records exact redirect hop count');
    A.eq(entry.selected, true, 'records select projection flag');
    A.eq(entry.truncated, false, 'records truncation flag');
    A.eq(entry.responseBytes, Buffer.byteLength(scrubbedBody, 'utf8'), 'records scrubbed UTF-8 response byte length');
    A.eq(entry.responseSha256, responseProvenance.sha256Hex(scrubbedBody), 'responseSha256 matches scrubbed HTTP body');
    A.eq(entry.parkedPath, parkedPath, 'ledgerEntry links parkedPath');
    A.eq(responseProvenance.ledgerEntry(JSON.parse(JSON.stringify(res))), null, 'JSON projection strips provenance Symbol');

    // 4. Write into real hash-chained run-journal, inspect via analyze(), verify digests & tamper resistance.
    let nowMs = 1000;
    const journal = makeRunJournal({ dir, clock: { now: () => ++nowMs } });
    journal.begin({ runId: 'run-prov-166', agentId: 'agent', streamId: 'general' });
    journal.toolIntent('run-prov-166', { callId: call.id, tool: 'web_request', mutating: true });
    journal.toolDispatch('run-prov-166', { callId: call.id, tool: 'web_request', mutating: true });
    journal.toolResult('run-prov-166', {
      callId: call.id, ok: res.ok, isError: res.isError,
      content: res.content, summary: res.summary, webProvenance: entry
    });
    journal.finish('run-prov-166', { outcome: 'completed', transcriptAck: true });

    const state = journal.inspect('run-prov-166');
    A.eq(state.corrupt, false, 'hash-chained run journal is intact');
    A.eq(state.webProvenance.length, 1, 'analyze() exposes per-call webProvenance entry');
    const row = state.webProvenance[0];
    A.eq(row.callId, call.id, 'journal provenance entry links callId');
    A.ok(/^[a-f0-9]{64}$/.test(row.recordHash), 'journal provenance entry carries hash-chained recordHash');
    A.eq(row.responseSha256, entry.responseSha256, 'SHA-256 digest survives journal persistence untouched by redactor');

    // Independent verification against raw scrubbed body and parked file bytes on disk
    const parkedBytes = fs.readFileSync(row.parkedPath);
    const verified = responseProvenance.verifyProvenance(row, { body: scrubbedBody, parkedBytes });
    A.eq(verified, { ok: true, checks: { body: true, parked: true } }, 'independent SHA-256 verification succeeds for body and parked file');

    // Tampering with parked bytes or body fails verification closed
    const badBody = responseProvenance.verifyProvenance(row, { body: scrubbedBody + ' ', parkedBytes });
    A.eq(badBody, { ok: false, checks: { body: false, parked: true } }, 'altered body fails provenance verification');
    const badParked = responseProvenance.verifyProvenance(row, { parkedBytes: Buffer.from('tampered') });
    A.eq(badParked, { ok: false, checks: { parked: false } }, 'altered parked file fails provenance verification');

    // Tampering with journal file breaks hash chain (forensic corruption)
    const journalFile = state.file || path.join(dir, fs.readdirSync(dir).find(f => f.endsWith('.jsonl')));
    const rawJournal = fs.readFileSync(journalFile, 'utf8');
    fs.writeFileSync(journalFile, rawJournal.replace(entry.responseSha256, '0'.repeat(64)), 'utf8');
    const tampered = journal.inspect('run-prov-166');
    A.eq(tampered.corrupt, true, 'tampering with stored responseSha256 invalidates run journal hash chain');

    // 5. Sidecar wiring check: index.js passes responseProvenance.ledgerEntry(r) into runJournal.toolResult.
    const idx = readSidecarSource();
    A.ok(/responseProvenance\.ledgerEntry\(r\)/.test(idx) && /webProvenance:\s*webProv/.test(idx),
      'sidecar/index.js persists host-minted webProvenance into runJournal.toolResult');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  A.report('web-provenance-ledger-166');
})().catch(e => { console.error(e && e.stack || e); process.exit(1); });
