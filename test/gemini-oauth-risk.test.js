/* node test/gemini-oauth-risk.test.js — THE GEMINI (GOOGLE) SIGN-IN SAYS WHAT IT RISKS, AT BOTH DOORS.

   The sign-in uses the Gemini CLI's public client on Google's Code Assist backend. Google's terms name that use from
   third-party software as grounds for suspending the account, and Google stopped serving free and AI Pro / Ultra personal
   accounts there on 2026-06-18. Until 2026-11-25 the app said neither: the only words were "sign in with Google, no API
   key", and the risk lived in a code comment. Andrew's answer at the 0.15.5 waiver walk: "Add a warning line", wording
   "Both facts". The sentence is his: this test keeps it word for word, and keeps it at both places a person can start
   that sign-in (the Settings card and the first-run screen). */
'use strict';
const A = require('./_assert.js');
const fs = require('fs'), path = require('path');

const SENTENCE = '⚠ Google\'s terms name this sign-in from a third-party app as grounds to suspend the account. Since June 2026 Google also refuses personal accounts here (free, AI Pro, AI Ultra). A key under GEMINI carries neither risk.';
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const literal = src => { const m = /const GEMINI_OAUTH_RISK = '((?:[^'\\]|\\.)*)';/.exec(src); return m ? m[1].replace(/\\'/g, '\'') : null; };

const ui = read('frontend/app/stationui.js'), setup = read('frontend/app/overseer-setup.js');
A.eq(literal(ui), SENTENCE, 'the Settings card holds the sentence he picked, word for word');
A.eq(literal(setup), SENTENCE, 'the first-run screen holds the same sentence');

// the Settings card: drawn on the GEMINI (GOOGLE) card and nowhere else, signed in or not, as a note, escaped
A.ok(/function geminiRiskHtml\(\) \{\s*return '<div class="prov-region prov-risk" role="note" aria-label="Gemini Google sign-in risk"><span class="dim">' \+ esc\(GEMINI_OAUTH_RISK\) \+ '<\/span><\/div>';\s*\}/.test(ui),
  'the strip is a note in the card\'s own strip style, and its text is escaped');
A.ok(/\(p\.id === 'gemini-oauth' && p\.live \? geminiRiskHtml\(\) : ''\) \+/.test(ui), 'it is drawn on the gemini-oauth card whenever that card is live: not only before a sign-in');
A.eq((ui.match(/geminiRiskHtml\(\)/g) || []).length, 2, 'one definition and one call: no other card carries it');
A.ok(ui.indexOf('(p.id === \'kimi\' && p.live ? kimiRegionHtml() : \'\') +') < ui.indexOf('(p.id === \'gemini-oauth\' && p.live ? geminiRiskHtml() : \'\') +')
  && ui.indexOf('(p.id === \'gemini-oauth\' && p.live ? geminiRiskHtml() : \'\') +') < ui.indexOf('(STACKABLE_OAUTH.indexOf(p.id) >= 0 ? oauthAccountsHtml(p.id) : \'\') +'),
  'it sits under the card head, above the card\'s accounts');

// the first-run screen: the help line under the provider's name, above SIGN IN WITH GOOGLE
A.ok(/: provider === 'gemini-oauth' \? 'Sign in, then choose a model from your account\. ' \+ GEMINI_OAUTH_RISK\s*\n\s*: \['grok','kimi','codex'\]\.includes\(provider\) \? 'Sign in, then choose a model from your account\.'/.test(setup),
  'picking Gemini (Google sign-in) on the first-run screen puts the sentence in the help line; the other sign-ins keep theirs');

// reflectProvider, run against a stub page: what a person reads for each provider
(function () {
  const els = {}; const el = id => (els[id] = els[id] || { textContent: '', classList: { toggle() {} }, style: { setProperty() {} }, dataset: {} });
  const sandbox = { window: {}, document: { getElementById: el, baseURI: 'http://127.0.0.1/' }, URL };
  new Function('window', 'document', 'URL', setup)(sandbox.window, sandbox.document, sandbox.URL);
  const S = sandbox.window.OverseerSetup;
  A.ok(S && typeof S.reflectProvider === 'function', 'the setup module loads and exposes reflectProvider');
  S.reflectProvider('gemini-oauth');
  A.eq(els['ov-connection-help'].textContent, 'Sign in, then choose a model from your account. ' + SENTENCE, 'Gemini (Google sign-in): the help line ends with the sentence');
  for (const p of ['grok', 'kimi', 'codex']) { S.reflectProvider(p); A.eq(els['ov-connection-help'].textContent, 'Sign in, then choose a model from your account.', p + ': unchanged'); }
  S.reflectProvider('gemini');
  A.ok(els['ov-connection-help'].textContent.indexOf('Google\'s terms') < 0, 'the API-key GEMINI provider carries no warning: it is the way the sentence points to');
})();

A.report('gemini-oauth-risk.test');
