/* node test/signin-account-states.e2e.test.js — every sign-in has ONE state, on the real sidecar (GitHub #193).

   Reproduced on the v0.15.4 tag with this station (the first three cases fail there):
     - ChatGPT is signed in, and the card reads SIGNED IN · UNVERIFIED for as long as no page probes it: the station
       never asked the provider by itself;
     - the same account stored twice (first sign-in + an extra) is two SIGNED IN rows, the copy told apart by email only;
     - removing the copy leaves the first sign-in signed in, and the page draws NO account row at all.

   Boots the real sidecar on a station holding four ChatGPT sign-ins: ann (the first), ann again (a copy), bob, and cy
   whose token the provider refuses. A local fake of the Codex backend answers /models per bearer. Proves:
     1. nobody asked yet: unverified, and nothing was sent anywhere;
     2. Settings reads the accounts: the station asks by itself (R3). ann verified, the copy is a copy of account 1,
        bob verified, cy unverified WITH the reason, naming the account by number, no email and no token in it;
     3. the card's own verdict is verified with no page probe ever sent;
     4. the station's own check can only add proof: cy is not marked rejected by it; a page probe of that row is;
     5. the page (its own renderers) draws one row per account, each with its state; removing the copy takes that row
        only: every other token file is byte-identical and account 1's row stays (R2, R4);
     6. a restart keeps what was proven, without asking again. */
'use strict';

const A = require('./_assert.js');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { bootToken } = require('./_httpToken.js');
const { allocatePort, BIND_REFUSED } = require('./helpers/ports.js');

const HOST = '127.0.0.1';
const INDEX = path.resolve(__dirname, '..', 'sidecar', 'index.js');
const IPC = 'signin-account-states-ipc-token-0123456789';
const jwt = (who, n) => 'fixture.' + Buffer.from(JSON.stringify({ exp: 4102444800, n, 'https://api.openai.com/profile': { email: who + '@example.test' },
  'https://api.openai.com/auth': { chatgpt_account_id: 'ws-' + who, chatgpt_user_id: 'user-' + who } })).toString('base64url') + '.fixture';
const ANN = jwt('ann', 1), ANN_COPY = jwt('ann', 2), BOB = jwt('bob', 3), CY = jwt('cy', 4);
const WHO = new Map([[ANN, 'ann'], [ANN_COPY, 'ann-copy'], [BOB, 'bob'], [CY, 'cy']]);
const EXTRAS = [['abcdef12', ANN_COPY], ['abcdef34', BOB], ['abcdef56', CY]];

function startMock() {
  const asked = [];
  return new Promise(resolve => {
    const server = http.createServer((req, res) => {
      const who = WHO.get(String(req.headers.authorization || '').replace(/^Bearer\s+/i, '')) || 'unknown';
      req.resume();
      req.on('end', () => {
        if (req.method !== 'GET') { res.writeHead(500, { 'Content-Type': 'application/json' }); res.end('{}'); return; }
        asked.push(who);
        if (who === 'cy') { res.writeHead(401, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: { message: 'Provided authentication token is expired.', code: 'token_expired' } })); return; }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ models: [{ slug: 'gpt-5.5' }] }));
      });
    });
    server.listen(0, HOST, () => resolve({ server, asked, base: `http://${HOST}:${server.address().port}` }));
  });
}

function boot(port, env, attemptsLeft) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [INDEX], { env: Object.assign({}, process.env, env, { SKYNET_PORT: String(port) }), stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '', settled = false;
    const onData = (data) => {
      output += data.toString();
      if (!settled && output.includes(`http://${HOST}:${port}`)) { settled = true; resolve({ child, port, output: () => output }); }
      else if (!settled && BIND_REFUSED.test(output)) {
        settled = true;
        try { child.kill(); } catch (_) {}
        if (attemptsLeft > 0) resolve(allocatePort().then(next => boot(next, env, attemptsLeft - 1))); else reject(new Error('no free port'));
      }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('error', (error) => { if (!settled) { settled = true; reject(error); } });
    child.on('close', code => { if (!settled) { settled = true; reject(new Error('sidecar exited before it was up (' + code + ')' + ':\n' + output)); } });
    setTimeout(() => { if (!settled) { settled = true; try { child.kill(); } catch (_) {} reject(new Error('boot timeout:\n' + output)); } }, 30000).unref();
  });
}
const stop = child => new Promise(resolve => { child.once('close', resolve); try { child.kill(); } catch (_) { resolve(); } setTimeout(resolve, 5000).unref(); });

// the page's own account-row renderers, lifted from frontend/app/stationui.js
const ui = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'app', 'stationui.js'), 'utf8');
function liftPage(name) { const at = ui.indexOf('  function ' + name + '('); A.ok(at >= 0, 'fixture: the page defines ' + name); return ui.slice(at, ui.indexOf('\n  }\n', at) + 5); }
const renderPage = new Function('esc', 'stackClock', 'oauthAcctState', 'OAuthAccounts', 'provName', liftPage('stackRowHtml') + '\n' + liftPage('oauthAccountsHtml') + '\nreturn oauthAccountsHtml;');
const pageRows = list => renderPage(s => String(s), () => '', () => ({ list, box: null }), { for: () => ({ active: () => false }) }, () => 'ChatGPT')('codex').split('class="key-row prov-acct').slice(1);

(async () => {
  const mock = await startMock();
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'starnet-signin-states-'));
  const workspace = path.join(root, 'ws');
  // a test sidecar never reads this machine's own StarNet data: the OS data dirs are scratch too
  const osEnv = {};
  for (const k of ['HOME', 'USERPROFILE', 'LOCALAPPDATA', 'APPDATA', 'XDG_DATA_HOME']) { osEnv[k] = path.join(root, 'os', k); fs.mkdirSync(osEnv[k], { recursive: true }); }
  fs.mkdirSync(path.join(workspace, 'codex'), { recursive: true });
  fs.writeFileSync(path.join(workspace, 'codex', 'tokens.json'), JSON.stringify({ access_token: ANN, refresh_token: 'fixture-ann', token_type: 'Bearer' }));
  const tokenFile = id => path.join(workspace, '.secrets', 'accounts', 'codex', id, 'tokens.json');
  EXTRAS.forEach(([id, token], i) => {
    fs.mkdirSync(path.dirname(tokenFile(id)), { recursive: true });
    fs.writeFileSync(path.join(path.dirname(tokenFile(id)), 'account.json'), JSON.stringify({ id, seq: i + 1 }));
    fs.writeFileSync(tokenFile(id), JSON.stringify({ access_token: token, refresh_token: 'fixture-' + id, token_type: 'Bearer' }));
  });

  const env = Object.assign({}, osEnv, { SKYNET_WORKSPACES: workspace, SKYNET_QUEST_REFRESH: '0', SKYNET_SKILL_REVIEW: '0', SKYNET_SKILL_CURATOR: '0', STARNET_IPC_TOKEN: IPC });
  let { child, port } = await boot(await allocatePort(), env, 20);
  const B = () => `http://${HOST}:${port}`;
  let token = '';
  const H = () => ({ 'Content-Type': 'application/json', 'X-StarNet-Token': token, Origin: B() });
  const get = async p => (await fetch(B() + p, { headers: H() })).json();
  const post = async (p, body) => { const r = await fetch(B() + p, { method: 'POST', headers: H(), body: JSON.stringify(body || {}) }); return { status: r.status, body: await r.json().catch(() => ({})) }; };
  // the mock reaches the station as the desktop hands it an endpoint (a sign-in's endpoint is not kept across a restart)
  const connect = async () => {
    token = await bootToken(B(), B());
    const r = await fetch(B() + '/api/key', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-StarNet-Token': IPC, Origin: B() }, body: JSON.stringify({ provider: 'codex', baseUrl: mock.base }) });
    A.eq(r.status, 200, 'the codex mock endpoint is pushed to the station');
  };
  const card = async () => { const p = ((await get('/api/providers')).providers || []).find(x => x.id === 'codex') || {}; return { status: p.credential && p.credential.status, lastVerified: !!p.lastVerified, ready: p.unattendedReady }; };
  const states = list => list.accounts.map(a => [a.label, a.state, a.duplicateOf]);

  try {
    await connect();

    // ---- 1. nobody asked yet ----
    A.eq((await card()).status, 'unverified', 'signed in and never asked: the card is unverified');
    A.eq(mock.asked, [], 'reading the providers sends nothing to the provider');

    // ---- 2. Settings reads the accounts: the station asks by itself ----
    let list = await get('/api/auth/codex/accounts');
    A.eq(states(list), [['account 1', 'verified', ''], ['account 2', 'duplicate', 'account 1'], ['account 3', 'verified', ''], ['account 4', 'unverified', '']],
      'each sign-in has its state: verified, a copy of account 1, verified, unverified');
    A.eq(list.accounts.map(a => [a.primary, a.connected, a.email]), [[true, true, 'ann@example.test'], [false, true, 'ann@example.test'], [false, true, 'bob@example.test'], [false, true, 'cy@example.test']], 'who each row is');
    A.eq(mock.asked.slice().sort(), ['ann', 'bob', 'cy'], 'the provider was asked once about each account nobody had asked about, and not about the copy');
    const cy = list.accounts[3];
    A.ok(/HTTP 401/.test(cy.checkError) && /checked CHATGPT[^·]* account 4$/.test(cy.checkError), 'the unverified row says why, and which account was checked: ' + cy.checkError);
    A.ok(!/example\.test|fixture\./.test(cy.checkError), 'the reason carries no email and no token');
    A.ok(!JSON.stringify(list).includes('fixture.'), 'no token material in the accounts payload');
    A.eq(list.accounts.map(a => a.checkError ? 1 : 0), [0, 0, 0, 1], 'only the row the provider did not confirm carries a reason');

    // ---- 3. the card's own verdict, with no page probe ----
    const c3 = await card();
    A.eq([c3.status, c3.lastVerified, c3.ready], ['verified', true, true], 'the card reads SIGNED IN · VERIFIED with no probe from a page');

    // ---- 4. the station's own check only adds proof ----
    const askedBefore = mock.asked.length;
    list = await get('/api/auth/codex/accounts');
    A.eq(list.accounts[3].state, 'unverified', 'the refused check did not mark the sign-in rejected');
    A.eq(mock.asked.length, askedBefore, 'and the same token is not asked about again within the minute');
    const probed = await post('/api/providers/probe', { provider: 'codex', account: 'abcdef56' });
    A.eq([probed.body.credentialVerified, probed.body.verificationStatus], [false, 'rejected'], 'a page probe of that row gets the provider\'s refusal');
    A.ok(/checked CHATGPT[^·]* account 4$/.test(probed.body.error || ''), 'and its error names the account: ' + probed.body.error);
    list = await get('/api/auth/codex/accounts');
    A.eq(list.accounts[3].state, 'rejected', 'a refusal a page asked for is recorded, as before');
    const missing = await post('/api/providers/probe', { provider: 'codex', account: 'ffffffff' });
    A.ok(missing.body.credentialVerified === false && /no such .* account/.test(missing.body.error || ''), 'a probe of an account that does not exist says so: ' + missing.body.error);
    A.eq((await card()).status, 'verified', 'one refused extra does not change the card\'s verdict on the account runs open on');

    // ---- 5. the page: one row per account, and a removal takes one ----
    let drawn = pageRows(list);
    A.eq(drawn.length, 4, 'the page draws four rows');
    A.ok(drawn[0].includes('● SIGNED IN · VERIFIED') && drawn[0].includes('ann@example.test') && drawn[0].includes('ACCOUNT 1 · DEFAULT'), 'account 1: signed in, verified, named');
    A.ok(drawn[1].includes('SAME ACCOUNT AS ACCOUNT 1') && drawn[1].includes('ADDS NO USAGE'), 'the copy says whose copy it is');
    A.ok(drawn[2].includes('● SIGNED IN · VERIFIED') && drawn[2].includes('bob@example.test'), 'account 3: verified');
    A.ok(drawn[3].includes('THE PROVIDER REFUSED IT'), 'account 4: refused');
    const keep = ['abcdef34', 'abcdef56'].map(id => fs.readFileSync(tokenFile(id), 'utf8')), first = fs.readFileSync(path.join(workspace, 'codex', 'tokens.json'), 'utf8');
    const removed = await post('/api/auth/codex/remove', { account: 'abcdef12' });
    A.eq([removed.status, removed.body.ok], [200, true], 'the copy is removed');
    A.ok(!fs.existsSync(tokenFile('abcdef12')), 'its token file is gone');
    A.eq(['abcdef34', 'abcdef56'].map(id => fs.readFileSync(tokenFile(id), 'utf8')), keep, 'every other extra\'s token file is byte-identical');
    A.eq(fs.readFileSync(path.join(workspace, 'codex', 'tokens.json'), 'utf8'), first, 'the first sign-in\'s token file is byte-identical');
    list = await get('/api/auth/codex/accounts');
    A.eq(states(list), [['account 1', 'verified', ''], ['account 2', 'verified', ''], ['account 3', 'rejected', '']], 'the other rows keep their state and close ranks');
    A.eq(list.accounts.map(a => a.email), ['ann@example.test', 'bob@example.test', 'cy@example.test'], 'and their accounts');
    for (const id of ['abcdef34', 'abcdef56']) A.eq((await post('/api/auth/codex/remove', { account: id })).body.ok, true, 'extra ' + id + ' is removed');
    list = await get('/api/auth/codex/accounts');
    A.eq(states(list), [['account 1', 'verified', '']], 'with every extra removed the first sign-in is still signed in and verified');
    A.eq((await get('/api/auth/codex/status')).connected, true, 'its status route agrees');
    drawn = pageRows(list);
    A.ok(drawn.length === 1 && drawn[0].includes('● SIGNED IN · VERIFIED') && drawn[0].includes('ann@example.test'), '#193: its row is still on the page (v0.15.4 drew none)');
    A.eq((await post('/api/auth/codex/remove', { account: '' })).status, 404, 'the first sign-in is not removable through an extra\'s route');

    // ---- 6. a restart keeps what was proven ----
    await stop(child);
    ({ child, port } = await boot(await allocatePort(), env, 20));
    await connect();
    const askedAtRestart = mock.asked.length;
    list = await get('/api/auth/codex/accounts');
    A.eq(states(list), [['account 1', 'verified', '']], 'after a restart the sign-in is still verified');
    A.eq(mock.asked.length, askedAtRestart, 'without asking the provider again: the proof for this exact token was kept');
    A.eq((await card()).status, 'verified', 'and the card says so');
  } finally {
    await stop(child);
    mock.server.close();
    try { fs.rmSync(root, { recursive: true, force: true }); } catch (_) {}
  }
  A.report('signin-account-states.e2e.test');
})().catch(e => { console.error(e); process.exitCode = 1; });
