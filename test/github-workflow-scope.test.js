'use strict';
/* GitHub sign-in asks for 'workflow' (fix plan 0.15.5 §2.10, Andrew's ruling 11-30: FULL POWER = FULL ACCESS, by default,
   no new opt-in button). Fake fetch only, no GitHub call.
   (1) a NEW device sign-in's device-code request carries exactly `repo read:org workflow`;
   (2) a grant GitHub returns WITHOUT 'workflow' (the shape every sign-in saved before this change holds) still completes,
       and its scope is kept as GitHub said it — nothing invalidates or re-prompts it;
   (3) for such a grant, a failed workflow write's note names the EXISTING re-sign-in path, and every name on that path is
       really rendered by the connectors UI (window ABILITIES, tab CONNECTED, section SERVICES, row label GitHub, the row
       action ⏼ RE-SIGN-IN wired to the same OAuth start the device flow answers);
   (4) the device-code dialog's words name every permission asked for. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const gh = require('../sidecar/mcp/github-device.js');
const { readSidecarSource } = require('./helpers/source');

const ROOT = path.join(__dirname, '..');
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');

async function signIn(grantedScope) {
  let clock = 1000;
  const calls = [];
  const fetchImpl = async (url, opts) => {
    calls.push({ url, body: opts && opts.body ? String(opts.body) : '' });
    let value;
    if (url === 'https://github.com/login/device/code') value = { device_code: 'FAKE_DEVICE', user_code: 'ABCD-EFGH', verification_uri: 'https://github.com/login/device', expires_in: 900, interval: 5 };
    else if (url === 'https://api.github.com/user') value = { id: 7, login: 'fake-user' };
    else if (url === gh.TOKEN_ENDPOINT) value = { access_token: 'FAKE_ACCESS', refresh_token: 'FAKE_REFRESH', expires_in: 28800, scope: grantedScope, token_type: 'bearer' };
    else throw new Error('unexpected fetch ' + url);
    return { ok: true, status: 200, json: async () => value };
  };
  let saved = null;
  const flow = gh.createDeviceFlow({ fetchImpl, now: () => clock, snapshot: () => 'same',
    complete: async (id, grant) => { saved = grant; return { state: 'connected', login: grant.account.login }; } });
  await flow.start('attempt_scope_1', 'github');
  clock += 5000;
  const result = await flow.poll('attempt_scope_1');
  return { calls, result, saved };
}

async function main() {
  // (1) the device-code request
  const fresh = await signIn('repo,read:org,workflow');
  const deviceCall = fresh.calls.find(c => c.url === 'https://github.com/login/device/code');
  assert.ok(deviceCall, 'the device-code request was made');
  const params = new URLSearchParams(deviceCall.body);
  assert.equal(params.get('scope'), 'repo read:org workflow', 'a new GitHub sign-in asks for repo, read:org and workflow');
  assert.equal(params.get('client_id'), gh.CLIENT_ID);
  assert.equal(gh.SCOPES, 'repo read:org workflow');
  assert.equal(fresh.result.state, 'connected');
  assert.equal(fresh.saved.scope, 'repo,read:org,workflow');
  assert.equal(gh.workflowScopeNote({ args: { path: '.github/workflows/ci.yml' }, readOnly: false, scope: fresh.saved.scope }), '',
    'a new grant that includes workflow gets no note');

  // (2) an old-shape grant (no workflow) is accepted unchanged
  const old = await signIn('repo,read:org');
  assert.equal(old.result.state, 'connected', 'a grant without workflow still completes (never refused, never re-prompted)');
  assert.equal(old.saved.scope, 'repo,read:org', 'its scope is kept exactly as GitHub granted it');
  assert.equal(old.saved.accessToken, 'FAKE_ACCESS');
  // still refused: a grant missing what the connector itself needs (unchanged rule)
  const thin = await signIn('read:org');
  assert.equal(thin.result.state, 'error');
  assert.match(thin.result.error, /repository and organization access/);

  // (3) the note for an old grant names the real path
  const note = gh.workflowScopeNote({ toolName: 'create_or_update_file', args: { path: '.github/workflows/ci.yml' }, readOnly: false, scope: 'repo,read:org' });
  assert.match(note, /GitHub requires the 'workflow' permission/);
  assert.match(note, /sign-in does not include it \(granted: repo, read:org\)/);
  assert.ok(note.includes(gh.RESIGN_PATH), 'the note names the re-sign-in path: ' + note);
  assert.equal(gh.RESIGN_PATH, 'ABILITIES › CONNECTED › SERVICES, the GitHub row, ⏼ RE-SIGN-IN');
  assert.ok(!/tell the Commander/.test(note), 'the old dead-end wording is gone');
  const ui = read('frontend/app/windows/connectors.js');
  const station = read('frontend/app/stationui.js');
  assert.match(station, /connect: \{ label: 'CONNECT', first: 'abilities'/, 'CONNECT opens on ABILITIES');
  assert.match(station, /\{ id: 'abilities', k: 'connectors', section: 'catalog', label: 'ABILITIES'/, 'the ABILITIES tab opens the connectors catalog');
  assert.match(ui, /mountConsole\(body, 'connectors', \[/, 'connectors.js mounts that console');
  assert.match(ui, /\{ id: 'mcp', label: 'CONNECTED'/, 'its CONNECTED tab exists');
  assert.match(ui, /<span class="sec-l">SERVICES<\/span>/, 'CONNECTED holds the SERVICES section');
  assert.match(ui, /data-act="resign"[^]{0,300}?⏼ RE-SIGN-IN'/, 'a service row renders the ⏼ RE-SIGN-IN action');
  assert.match(ui, /\(c\.oauth \|\| c\.catalogSignIn\) && !c\.releaseDeferred \? '<button class="bb xs" data-act="resign"/, 'every OAuth row (GitHub sign-in included) carries it');
  assert.match(ui, /if \(act === 'resign'\) \{ if \(startRowSignIn\(id\)\)/, 'the action starts a row sign-in');
  assert.match(ui, /Harness\.api\.post\('\/api\/connectors\/oauth\/start'/, 'which posts the same OAuth start');
  assert.match(ui, /if \(device\) \{ await ccDeviceSignIn\(/, 'and follows the device flow when the start answers deviceFlow');
  const catalog = read('sidecar/mcp/catalog.js');
  assert.match(catalog, /\{ id: 'github', name: 'GitHub', category: 'Developer Tools', authType: 'oauth', deviceFlow: true/, 'the row is labelled GitHub (catalog name)');
  const index = readSidecarSource();
  assert.match(index, /label: \(current && current\.label\) \|\| entry\.name, token: '', oauth: true/, 'the device sign-in saves an oauth row labelled by the catalog name');
  assert.match(index, /if \(entry\.deviceFlow\) \{\s*const result = await githubDeviceFlow\.start\(/, 'the OAuth start runs the GitHub device flow');

  // (4) the dialog names every permission it asks for
  assert.match(ui, /approve StarNet’s repository, organization and workflow access\./, 'the GitHub code dialog names the workflow permission');
  assert.ok(!/approve StarNet’s repository and organization access/.test(ui), 'the old two-permission wording is gone');

  console.log('github-workflow-scope: device request asks for workflow, an old grant is kept, the note names the real re-sign-in path, the dialog words are truthful');
}
main().catch(e => { console.error(e); process.exitCode = 1; });
