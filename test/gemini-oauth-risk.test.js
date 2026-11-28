/* node test/gemini-oauth-risk.test.js — THE GEMINI (GOOGLE) SIGN-IN SAYS WHAT IT RISKS, AT BOTH DOORS.

   The sign-in uses the Gemini CLI's public client on Google's Code Assist backend. Google's terms name that use from
   third-party software as grounds for suspending the account, and Google stopped serving free and AI Pro / Ultra personal
   accounts there on 2026-06-18. Until 2026-11-25 the app said neither: the only words were "sign in with Google, no API
   key", and the risk lived in a code comment. Andrew's answer at the 0.15.5 waiver walk: "Add a warning line", wording
   "Both facts". The sentence is his: this test keeps it word for word, and keeps it at both places a person can start
   that sign-in (the Settings card and the first-run screen).

   THE TERMINAL HAS TWO DOORS TOO (0.15.5 audit): the first sign-in (CONNECT A BRAIN, and /connect) and another account
   through /connect. Both went straight to the browser link with no word of the risk. They now say the card's own
   sentence, read from the app (bin/lib/app-modules.js geminiOAuthRisk: no third copy), BEFORE the sign-in is started,
   and a terminal that cannot read it starts no Google sign-in. */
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

// ---- the terminal: the card's own sentence, said before the link, at both of its doors ----
(async () => {
  const appModules = require('../bin/lib/app-modules.js');
  const connect = require('../bin/lib/connect.js');
  const awaken = read('bin/lib/awaken.js');
  A.eq(typeof appModules.geminiOAuthRisk === 'function' ? appModules.geminiOAuthRisk() : null, SENTENCE, 'the terminal reads the Settings card\'s sentence from the app, word for word');
  for (const f of ['bin/lib/awaken.js', 'bin/lib/app-modules.js', 'bin/lib/connect.js', 'bin/lib/dashboard.js']) {
    A.ok(!/grounds to suspend|refuses personal accounts/.test(read(f)), f + ' holds no copy of the sentence: the card is its one source');
  }
  A.ok(/async function signIn\(b, o\) \{\s*\n\s*if \(b\.id === 'gemini-oauth' && !\(await googleRiskSaid\(\)\)\) return false;\s*\n\s*if \(o && o\.add\) return addAccount\(b\);/.test(awaken),
    'signIn asks for the sentence first, before it branches to the first sign-in or to another account');

  const AUTH = 'https://accounts.google.com/o/oauth2/v2/auth?client_id=synthetic-fixture&state=synthetic-state';
  // the production signIn against a station that answers with a synthetic authorization URL; the person goes back
  async function door(id, opts, deps) {
    const screen = [], posts = [];
    const st = {
      get: async () => ({ ok: true, status: 200, json: {} }),
      post: async p => { posts.push(p); screen.push('POST ' + p); return /\/(start|add)$/.test(p)
        ? { ok: true, status: 200, json: { verification_uri: AUTH, user_code: id === 'gemini-oauth' ? '' : 'ABCD-1234', device_auth_id: 'd', login_id: 'l', expires_in: 900, interval: 5 } }
        : { ok: true, status: 200, json: { status: 'pending' } }; },
      open() {}
    };
    const io = {
      say: async segs => { screen.push('SAY ' + segs.map(s => s.text).join('')); },
      ask: async o => { screen.push('ASK ' + (o.options || []).map(x => x.label).join(' | ')); return { value: 'back' }; },
      cancelAsk() {}
    };
    // mods: {} is what /connect hands the awakening (bin/lib/dashboard.js connectSignIn)
    const aw = require('../bin/lib/awaken.js').makeAwakening(Object.assign({ st, io, mods: {}, env: {}, sleep: () => new Promise(() => {}) }, deps));
    const landed = await aw.signIn(connect.brainOf(id), opts);
    return { screen, posts, landed };
  }
  for (const [name, opts, route] of [['the first sign-in', undefined, '/api/auth/gemini-oauth/start'], ['another account through /connect', { add: true }, '/api/auth/gemini-oauth/add']]) {
    const d = await door('gemini-oauth', opts);
    const risk = d.screen.indexOf('SAY ' + SENTENCE), started = d.screen.indexOf('POST ' + route);
    const link = d.screen.findIndex(l => l.includes(AUTH)), offer = d.screen.findIndex(l => /^ASK .*Open the link in my browser/.test(l));
    A.eq(risk, 0, name + ': the first thing the terminal says is the card\'s sentence, word for word: ' + JSON.stringify(d.screen[0]));
    A.ok(started > risk, name + ': the sign-in is started only after it (' + route + ')');
    A.ok(link > risk && offer > risk, name + ': the link and "Open the link in my browser" come after it: ' + JSON.stringify(d.screen));
    A.eq(d.screen.filter(l => l === 'SAY ' + SENTENCE).length, 1, name + ': it is said once');
  }
  for (const id of ['codex', 'grok', 'kimi']) {
    for (const opts of [undefined, { add: true }]) {
      const d = await door(id, opts);
      A.ok(d.posts.length > 0 && !d.screen.some(l => /Google|suspend/.test(l)), id + (opts ? ' (another account)' : '') + ': the other sign-ins carry no Google warning');
    }
  }
  // a terminal that cannot read the sentence starts no Google sign-in: never a link without it
  for (const [name, geminiRisk] of [['the app no longer has it', () => { throw new Error('stationui.js no longer has GEMINI_OAUTH_RISK'); }], ['it reads empty', () => '']]) {
    for (const opts of [undefined, { add: true }]) {
      const d = await door('gemini-oauth', opts, { geminiRisk });
      A.eq([d.landed, d.posts], [false, []], name + (opts ? ' (another account)' : '') + ': nothing is started');
      A.ok(d.screen.length === 1 && /^SAY the Google sign-in was not started: its account notice could not be read/.test(d.screen[0]) && !d.screen.some(l => l.includes(AUTH)),
        name + (opts ? ' (another account)' : '') + ': the terminal says why, and shows no link: ' + JSON.stringify(d.screen));
    }
  }
  A.report('gemini-oauth-risk.test');
})().catch(e => { console.error(e); process.exitCode = 1; });
