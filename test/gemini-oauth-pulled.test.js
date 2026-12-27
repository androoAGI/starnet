/* node test/gemini-oauth-pulled.test.js — THE GEMINI (GOOGLE) SIGN-IN IS NOT IN THIS APP.

   Built 2026-11-22 as provider `gemini-oauth`: a Google sign-in through the Gemini CLI's public client, run on Google's
   Code Assist backend. Google's terms name that use from third-party software as grounds for suspending the account, and
   Google has refused free and AI Pro / Ultra personal accounts there since 2026-06-18. It rode the 0.15.5 candidate with
   a warning line until Andrew's rule of 2026-11-29: "i dont want to do anything that endangers my users accounts". His
   answer to "what should 0.15.5 do?": "Pull it first". It never shipped in a public version.

   WHAT "PULLED" MEANS, and what this test holds:
     · it is not a provider: the registry has no such profile and none of its old names resolve to one;
     · the station serves none of its sign-in routes and loads no stored sign-in for it;
     · no door offers it: not SETTINGS › AI & MODELS, not the first-run screen, not the model picker, not the terminal;
     · no error message sends anyone to a card that is gone;
     · the desktop shell's provider table does not know it, so no key is ever filed under it;
     · the release notes and PRIVACY.md do not describe it;
     · a Gemini API key under GEMINI is untouched.
   The sign-in's own modules (sidecar/providers/google-oauth.js, code-assist.js, the adapter's codeAssist mode) are still
   in the tree and are reached by nothing; test/provider.gemini-oauth.test.js keeps them honest until they are removed.
   Putting the sign-in back is a product decision: read Google's own terms first, then ask him. */
'use strict';
const fs = require('fs');
const path = require('path');
const A = require('./_assert.js');
const { readSidecarSource } = require('./helpers/source.js');

const ROOT = path.join(__dirname, '..');
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const NAMES = ['gemini-oauth', 'google-gemini-cli', 'gemini-cli', 'google-oauth'];
const MENTION = /gemini-oauth|GEMINI \(GOOGLE\)|GEMINI_OAUTH|geminiOAuth/;

// ---- not a provider ----
const registry = require('../sidecar/providers/registry.js');
for (const name of NAMES) {
  A.eq(registry.getProviderProfile(name), null, name + ' is not a provider profile');
  A.eq(registry.normalizeProviderId(name), '', name + ' resolves to no provider');
  A.eq(registry.providerUsesDeviceOAuth(name), false, name + ' is not a sign-in the station runs');
}
A.ok(registry.providerIds().indexOf('gemini-oauth') < 0, 'the provider list does not hold it: ' + registry.providerIds().join(','));
A.eq(read('frontend/app/provider-registry.js'), read('sidecar/providers/registry.js'), 'the page reads the same provider list as the station');
{
  const gemini = registry.getProviderProfile('gemini');
  A.ok(gemini && gemini.id === 'gemini' && registry.providerRequiresKey('gemini') === true, 'GEMINI with an API key is still a provider, and still takes a key');
}

// ---- the station: no routes, no stored sign-in loaded, no extra accounts ----
const sidecar = readSidecarSource();
A.ok(/const OAUTH_PROVIDER_IDS = \['grok', 'kimi'\];/.test(sidecar), 'the station keeps a sign-in store for Grok and Kimi only');
A.ok(!/\/api\/auth\/gemini-oauth\//.test(sidecar), 'the station serves no /api/auth/gemini-oauth/ route');
A.ok(!/handleOAuth(Start|Poll|Status|Models|Logout|Accounts)\(req, res, 'gemini-oauth'/.test(sidecar), 'no route hands a request to the sign-in handlers for it');
A.ok(/const PROVIDERS = \['claude-cli', 'codex', 'grok', 'kimi'\];/.test(read('sidecar/provider-accounts.js')), 'extra accounts are kept for Claude Code, ChatGPT, Grok and Kimi only');

// ---- no door in the page ----
for (const file of ['frontend/index.html', 'frontend/app/stationui.js', 'frontend/app/overseer-setup.js', 'frontend/app/modeldock.js',
  'frontend/app/app.js', 'frontend/app/friendlyerror.js']) {
  const hit = MENTION.exec(read(file));
  A.ok(!hit, file + ' does not name the sign-in' + (hit ? ' (found "' + hit[0] + '")' : ''));
}
{
  const ui = read('frontend/app/stationui.js');
  A.ok(/const OAUTH_EXTRA = \['grok', 'kimi'\];/.test(ui), 'SETTINGS polls a sign-in status for Grok and Kimi only');
  A.ok(/ids: \['codex', 'grok', 'kimi', 'claude-cli', 'antigravity'\]/.test(ui), 'the A SUBSCRIPTION YOU HAVE group is ChatGPT, Grok, Kimi, Claude Code and Antigravity (the user’s own agy, a crew brain)');
  const html = read('frontend/index.html');
  A.ok(/data-prov="gemini"/.test(html) && !/data-prov="gemini-oauth"/.test(html), 'the first-run screen offers GEMINI (a key), and no Google sign-in button');
}

// ---- no door in the terminal ----
{
  const C = require('../bin/lib/connect.js');
  A.eq(C.find('gemini-oauth') || null, null, 'the terminal\'s CONNECT list has no such row');
  A.eq(C.brainOf('gemini-oauth'), null, 'and no sign-in flow for it');
  A.ok(C.ordered().map(p => p.id).indexOf('gemini-oauth') < 0, 'it is in none of the terminal\'s groups');
  A.ok(!!C.find('gemini'), 'GEMINI with an API key is still in the terminal\'s list');
  for (const file of ['bin/lib/connect.js', 'bin/lib/awaken.js', 'bin/lib/dashboard.js', 'bin/lib/usage.js', 'bin/lib/app-modules.js']) {
    const hit = MENTION.exec(read(file));
    A.ok(!hit, file + ' does not name the sign-in' + (hit ? ' (found "' + hit[0] + '")' : ''));
  }
}

// ---- the desktop shell: no keychain slot under it ----
{
  // src-tauri/src/credentials.rs known_provider is the shell's own provider table. The first cut of the pull left the
  // sign-in's arm in it, and test/provider-aliases-parity.test.js went red: the shell knew a provider the station did not.
  const shell = read('src-tauri/src/credentials.rs');
  const hit = /gemini-oauth|google-gemini-cli|gemini-cli|google-oauth/.exec(shell);
  A.ok(!hit, 'the desktop shell\'s provider table does not know the sign-in' + (hit ? ' (found "' + hit[0] + '")' : ''));
}

// ---- what users are told ----
{
  const notes = read('RELEASE_NOTES.md');
  A.ok(!/GEMINI \(GOOGLE\)|Gemini with a Google sign-in|Google sign-in/i.test(notes), 'the release notes offer no Google sign-in for Gemini');
  const privacy = read('PRIVACY.md');
  A.ok(!/gemini-oauth|GEMINI OAUTH|cloudcode-pa\.googleapis\.com/i.test(privacy), 'PRIVACY.md lists no Google sign-in for Gemini and no Code Assist endpoint');
}

A.report('gemini-oauth-pulled.test');
