'use strict';
const { readSidecarSource } = require('./helpers/source');
const { readAppCss } = require('./helpers/frontend-source.js');
// provider-connections-ui.test.js - source guard for additive provider credentials in Settings.
// ChatGPT/Codex OAuth and OpenRouter BYOK must coexist: signing into Codex must not erase,
// hide, or leak the OpenRouter key path.
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const app = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'app', 'app.js'), 'utf8');
const harness = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'app', 'harness.js'), 'utf8');
const station = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'app', 'stationui.js'), 'utf8');
const index = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'index.html'), 'utf8');
const tauri = ['main.rs', 'credentials.rs']
  .map(file => fs.readFileSync(path.join(__dirname, '..', 'src-tauri', 'src', file), 'utf8'))
  .join('\n');

let n = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); n++; };
const hostedProviders = ['xai', 'groq', 'mistral', 'deepseek', 'together', 'fireworks', 'perplexity', 'cerebras'];

ok(!/Harness\.setKey\(\s*['"]{2}\s*\)/.test(app), 'Codex wake does not clear the OpenRouter BYOK slot');
ok(/provider\s*!==\s*'codex'[\s\S]{0,80}reqBody\.key\s*=\s*key/.test(harness), 'browser BYOK key is sent only for key-backed provider runs');

// §1.6: through AuthStatusRead (codexsignin.js): a failed read keeps the last-known state instead of "disconnected"
ok(/AuthStatusRead\.get\('\/api\/auth\/codex\/status'/.test(station), 'Settings checks real Codex OAuth status');
ok(/let\s+codexStatusKnown\s*=\s*null/.test(station), 'Codex OAuth status is independent from active provider selection');
ok(/if\s*\(active\s*!==\s*'openrouter'\)\s*addProvider\('openrouter'\)/.test(station), 'Settings can list OpenRouter independently from the active provider');
ok(/const\s+addProvider\s*=\s*active\s*===\s*'codex'\s*\?\s*'openrouter'\s*:\s*active/.test(station), 'Codex-active add-key row targets OpenRouter');
ok(/id="key-in-new"/.test(station) && /data-act="add"/.test(station) && /data-provider=/.test(station), 'add-key controls carry their target provider');
ok(/const\s+provider\s*=\s*b\.dataset\.provider\s*\|\|\s*activeProv\(\)/.test(station), 'add-key save writes to the row provider, not necessarily the active provider');

for (const id of hostedProviders) {
  ok(index.includes('data-prov="' + id + '"'), id + ' appears in the connect provider picker');
  ok(station.includes("id: '" + id + "'"), id + ' appears in Settings provider cards');
  ok(tauri.includes('"' + id + '"'), id + ' appears in desktop keychain provider status');
}
ok(/PROVIDERS\.forEach\(p\s*=>\s*addProvider\(p\.id\)\)/.test(station), 'Settings lists any configured provider, not only the active provider');

// Provider cards contain their own ADD KEY / SIGN IN / SAVE controls. The selectable card surface must therefore
// be a separate native button, not a role=button ancestor that creates nested interactive controls in the a11y tree.
ok(!/class="prov-card[^\n]+role="button"/.test(station), 'provider card container is not an interactive ancestor');
ok(/role="group" aria-label="[^\n]+ provider"/.test(station), 'provider card is exposed as a named group');
ok(/<button class="prov-select" data-act="prov-select" aria-label="Select /.test(station), 'provider selection has a dedicated native button');
ok(/providerSelect\.addEventListener\('click', activate\)/.test(station), 'dedicated provider button owns activation');

// settings-truth: the credential list must reflect ACTUALLY-stored keys, never DEVMODE-fabricated ones.
// The honest getter (hasStoredCredential) is exported and used by the Settings list; configured() (which
// reports true in DEVMODE for auto-resume) must NOT be the credential-list gate.
ok(/function\s+hasStoredCredential\s*\(/.test(harness), 'harness exposes an honest hasStoredCredential getter');
ok(/return\s*\{[\s\S]*hasStoredCredential[\s\S]*\}/.test(harness), 'hasStoredCredential is on the harness public API');
ok(/return readiness\(provider\)\.credential\.present === true/.test(harness), 'stored credential comes from the sidecar row even in DEV');
// …and only when the host SAYS it holds one. A seeded station with no key still boots in DEV mode, and
// assuming the key existed rendered "● KEY SAVED" over nothing — the badge an agent reads as proof it can run.
ok(/hasKey:\s*!!credStore\.key\(envWire\.provider, ''\)/.test(readSidecarSource()),
  'the DEV boot payload carries the honest hasKey for the seeded provider, from the store (no secret, just the boolean)');
ok(/const\s+set\s*=\s*h\.hasStoredCredential\s*\?\s*h\.hasStoredCredential\(provider\)/.test(station), 'Settings credential list gates rows on hasStoredCredential, not the DEVMODE-fabricated configured()');
ok(/stored:\s*!!set/.test(station), 'credential rows preserve the stored-key fact when desktop keychain values are intentionally unreadable');
ok(/k\.baseUrl\s*\|\|\s*\(k\.stored\s*\?\s*'stored securely'\s*:\s*'keyless endpoint'\)/.test(station),
  'a stored desktop credential is labeled stored securely, never as a keyless endpoint');
// armed REMOVE must be unmistakable: filled --bad button + row hairline + inline confirm hint.
ok(/b\.classList\.add\('armed'\)/.test(station) && /rowEl\.classList\.add\('rm-armed'\)/.test(station), 'REMOVE arm marks both the button and its row');
ok(/click again to confirm removal/.test(station), 'armed REMOVE shows an inline confirm hint');

// PU-07: keyless endpoints are configuration, not credentials, and ACTIVE requires a live catalog probe.
ok(harness.includes('return readiness(provider).credential.present === true'), 'stored credentials are the sidecar fact, including keyless endpoints');
ok(/async\s+function\s+probeProvider\s*\(/.test(harness), 'Harness exposes a live provider endpoint probe');
ok(/credentialSaved[\s\S]*endpointConfigured[\s\S]*reachable[\s\S]*catalogAvailable[\s\S]*selected/.test(harness), 'provider probe separates credential, endpoint, reachability, catalog, and selection facts');
ok(/h\.probeProvider\(provider\)/.test(station), 'Settings provider cards refresh from the live Harness probe');
ok(/LOCAL ENDPOINT CONFIGURED/.test(station) && /OFFLINE/.test(station), 'keyless provider copy distinguishes configured endpoints from offline endpoints');
ok(/providerActiveProof\(readiness, p\.id\)/.test(station) && /row\.credential\.status === 'verified'/.test(station), 'ACTIVE uses the common current readiness proof');
ok(/providerActiveProof\(readiness, k\.provider\)/.test(station) &&
   !/const\s+runnable\s*=\s*k\.provider\s*===\s*active\s*&&\s*!!k\.model/.test(station),
  'the API-key rows also reserve ACTIVE for probe-proven runnability instead of selection alone');
ok(!/connected\s*\?\s*connLabel[\s\S]{0,160}p\.id\s*===\s*'ollama'\s*\?\s*'[^']*LOCAL'/.test(station), 'Ollama does not fall through the generic credential status copy');

// GitHub #113 (confirmed live 2026-10-13): a CUSTOM endpoint is added with its URL, the key is optional, and the add copy no
// longer claims a ChatGPT sign-in on stations that have none. org P04: ONE key box per provider — the CUSTOM card's ＋ ADD KEY
// is the only CUSTOM add form (the API KEYS twin is gone), and the list-side add row only renders for a provider whose card
// offers no ＋ ADD KEY / ⏼ SIGN IN of its own.
ok(/customEndpointInputHtml\('prov-base-in-custom'\)/.test(station) && !/customEndpointInputHtml\('base-in-new'\)/.test(station), 'the CUSTOM card is the one CUSTOM add form, and it takes the endpoint URL');
ok(/if \(provider === 'custom'\) return saveCustomEndpoint\(/.test(station), 'the CUSTOM save stores the endpoint before any key');
ok(station.includes("if (provider === 'custom') return '';"), 'API KEYS never renders a second CUSTOM add form');
ok(/!hasAddProvider && !cardOffersAdd\(addProvider\)\) rows\.push\(addKeyHtml/.test(station), 'the API KEYS add row is dropped when the provider card offers ＋ ADD KEY / ⏼ SIGN IN');
ok(station.includes("if (!keys.length) return (cardOffersAdd(addProvider) || !providerAcceptsKey(addProvider)) ? '' : addKeyHtml(addProvider, true);"), 'empty accounts leave no generic instructions; a provider without a card still gets a form');
ok(/>✎ ENDPOINT URL<\/button>/.test(station) && !/✎ STATION LINK/.test(station), 'the saved CUSTOM row edits its address under ✎ ENDPOINT URL');
ok(/↻ SPARE KEYS/.test(station) && !/↻ BACKUPS/.test(station), 'the key pool reads ↻ SPARE KEYS, not BACKUPS (STATION BACKUP is a different thing)');
ok(/retry ✎ ENDPOINT URL before running/.test(harness), 'the desktop endpoint error names the ✎ ENDPOINT URL key');
ok(/data-act="baseurl-edit" data-i="' \+ i \+ '" data-tip="[^"]+">✎ ENDPOINT URL</.test(station), 'the ✎ ENDPOINT URL key carries a station data-tip, never a native title= bubble');
ok(/a spare key was rejected/.test(harness) && /your previous spare keys are unchanged/.test(harness) && !/backup key|backup pool is/.test(harness), 'a rejected ↻ SPARE KEYS save names spare keys, never a backup pool');
ok(/set your fallback models to/.test(fs.readFileSync(path.join(__dirname, '..', 'sidecar', 'tools', 'builtin', 'station-control.js'), 'utf8')), 'the fallback.set approval card names FALLBACK MODELS, the heading AI & MODELS shows');
ok(!/while keeping your ChatGPT sign-in connected/.test(station), 'the add-key copy never claims a ChatGPT sign-in');
ok(station.includes("id === 'starnet' || (providerAcceptsKey(id) && cardOffersAdd(id))) && !keysFor(id).length") &&
  station.includes("selectedSetupLineHtml(id, provName(id), creditsProv.state)"), 'a missing credential gives the selection one direct setup action');
// (wiring) the line names what THAT card is missing: STARNET MANAGED takes no key (its card offers ↗ LINK STATION), CUSTOM's
// key is optional and its card reads ○ NO ENDPOINT — "has no key yet" + "ADD IT" sent both to a card with no such field
ok(/return !isOAuthProvider\(provider\) && provider !== 'ollama' && provider !== 'claude-cli' && provider !== 'antigravity' && provider !== 'starnet';/.test(station), 'STARNET MANAGED (and ANTIGRAVITY, agy’s own sign-in) never counts as a key provider (agrees with harness providerNeedsKey)');
{
  const at = station.indexOf('  function selectedSetupLineHtml(');
  const src = station.slice(at, station.indexOf('\n  }\n', at) + 4);
  const line = new Function('esc', src + '\nreturn selectedSetupLineHtml;')(s => String(s));
  const sn = line('starnet', 'STARNET MANAGED', 'linkable');
  ok(sn.includes('data-provider="starnet"') && sn.includes('>STARNET MANAGED · Link station ›') && !/key/i.test(sn), 'unlinked credits offer linking without a key');
  ok(line('starnet', 'STARNET MANAGED', 'linked') === '' && line('starnet', 'STARNET MANAGED', 'saved') === '', 'a linked or saved StarNet link owes no line');
  const cu = line('custom', 'CUSTOM', 'absent');
  ok(cu.includes('data-provider="custom"') && cu.includes('>CUSTOM · Set endpoint ›') && !/key/i.test(cu), 'custom needs an endpoint, not necessarily a key');
  const or = line('openrouter', 'OPENROUTER', 'absent');
  ok(or.includes('data-act="to-prov-card" data-provider="openrouter"') && or.includes('>OPENROUTER · Add key ›'), 'a missing provider key gets a direct action');
}
ok(/body\.querySelectorAll\('\[data-act="to-prov-card"\]\[data-provider\]'\)\.forEach\(b => b\.addEventListener\('click', \(\) => \{ sfx\('click'\); focusProvider\(b\.dataset\.provider\); \}\)\);/.test(station), 'that door lands on the provider\'s card through focusProvider');
// Render the group summaries with controlled provider states, without credentials or network access.
{
  const css = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'css', 'settings.css'), 'utf8');
  const appCss = readAppCss();
  const at = station.indexOf('  const provFoldOpen = new Map();');
  const fn = station.slice(at, station.indexOf('    function providerCardHtml(p, pi) {', at));
  ok(at > 0 && fn.length > 400 && fn.includes("function providersHtml()"), 'sliced providersHtml\'s grouping (' + fn.length + ' chars)');
  ok(/const html = cards\.map\(\(p, pi\) => providerCardHtml\(p, pi\)\);/.test(fn), 'every provider card is drawn, whichever group card is open');
  ok(/return PROVIDER_GROUPS\.map\(g => \{/.test(fn) && /if \(!mine\.length\) return '';/.test(fn), 'one card per way in that has a provider');
  ok(/const have = mine\.filter\(pi => setUp\[cards\[pi\]\.id\]\), rest = mine\.filter\(pi => !setUp\[cards\[pi\]\.id\]\);/.test(fn) && /have\.concat\(rest\)\.map\(pi => html\[pi\]\)\.join\(''\)/.test(fn),
    'inside a group the set-up cards come first, and none is left out');
  const group = { id: 'key', label: 'API keys', note: 'Add key' };
  const cards = [{ id: 'a', name: 'First' }, { id: 'b', name: 'Second' }];
  const { draw, folds } = new Function('groupedProviders', 'PROVIDER_GROUPS', 'providerGroupOf', 'activeProv', 'EasyPanel', 'esc',
    fn + '    function providerCardHtml(p) { setUp[p.id] = p.saved; unsure[p.id] = p.unknown; needsYou[p.id] = p.pending; refused[p.id] = p.rejected; return "<b>" + p.id + "</b>"; }\n  }\nreturn {draw: providersHtml, folds: provFoldOpen};'
  )(() => cards, [group], () => group, () => 'a', { settingIcon: () => '' }, String);
  const expanded = () => draw().includes('data-group="key" open>');
  const summary = () => draw().split('</summary>')[0];
  ok(draw().startsWith('<details class="prov-fold prov-way" data-group="key">') && summary().includes('>API keys<') && summary().includes('>Add key<'), 'an empty group offers one action');
  cards[1].unknown = true;
  ok(!expanded() && summary().includes('>Check status<'), 'a background check does not unfold the card list');
  cards[1].saved = true;
  ok(summary().includes('>Second<') && draw().includes('<b>b</b><b>a</b>'), 'a single saved provider is named and drawn first');
  cards[0].saved = true;
  ok(summary().includes('>2 providers<') && !/First|Second/.test(summary()), 'multiple providers use a count instead of wrapping names');
  cards[1].rejected = true;
  ok(summary().includes('>Check key<'), 'a rejected key stays visible in the collapsed group');
  cards[0].pending = true;
  ok(expanded() && summary().includes('>Sign-in<'), 'a sign-in requiring action is visible immediately');
  folds.set('key', false);
  ok(!expanded(), 'manually closing a sign-in survives repaint');
  cards[0].pending = false;
  folds.set('key', true);
  ok(expanded(), 'manually opening a quiet group survives repaint');
  ok(!/CONNECTED|READY|VERIFIED/.test(fn.replace(/\/\*[\s\S]*?\*\//g, '')), 'the head claims no connection state of its own');
  ok(/'<div class="prov-fold-body">' \+ have\.concat\(rest\)\.map\(pi => html\[pi\]\)\.join\(''\) \+ '<\/div><\/details>'/.test(fn), 'the cards inside are the same cards');
  ok(/isClaude \? configured && !!first\.loggedIn && readiness\.credential\.status !== 'unavailable'/.test(station), 'a Claude Code check that failed is said on its card: the remembered SIGNED IN row does not speak for it');
  ok(/setUp\[p\.id\] = !!\(credentialSaved \|\| configured \|\| codexDead \|\| cardFlow \|\| claudeBox\);/.test(station)
    && /unsure\[p\.id\] = readiness\.credential\.status === 'unknown' \|\| readiness\.credential\.status === 'unavailable';/.test(station)
    && /if \(p\.credits\) \{ setUp\[p\.id\] = creditsProv\.state === 'linked' \|\| creditsProv\.state === 'saved';/.test(station),
    'set up = something saved, ready, expired or under way');
  ok(/needsYou\[p\.id\] = !!\(codexDead \|\| cardFlow\);/.test(station), 'needs you = an expired sign-in or one under way');
  ok(/body\.querySelectorAll\('details\.prov-fold'\)\.forEach\(d => d\.addEventListener\('toggle', \(\) => \{ if \(d\.isConnected && !d\.dataset\.searchOpened\) provFoldOpen\.set\(d\.dataset\.group, d\.open\); \}\)\);/.test(station),
    'a strip the Commander toggles is remembered across repaints; one the search opened is not');
  ok((appCss.match(/details\.prov-fold\)/g) || []).length === 4, 'the strip draws the station\'s one chevron (app.css ONE FOLD), never the browser\'s marker');
  ok(/\.con-searching \.prov-fold > summary \{ display: none !important; \}/.test(css) && /\.con-searching \.prov-fold:not\(:has\(\.con-hit\)\) \{ display: none; \}/.test(css),
    'while a search filters the cards the strips step aside with the headings');
  ok(/\.settings-console \.prov-fold-txt \{[^}]*flex-wrap: wrap;[^}]*\}/.test(css) && /\.settings-console \.prov-fold-names \{ flex: 1 1 16em; min-width: 0;/.test(css) && !/\.prov-fold-(names|stat) \{[^}]*(nowrap|ellipsis|overflow: hidden)/.test(css),
    'the names wrap and the count drops under them in a narrow window: nothing on the strip is cut');
}
// (org P03 wiring) a BACKGROUND repaint (a probe / status check landing) keeps the reader's place: the console rebuild made a
// fresh .con-pane at scrollTop 0, throwing a Commander — or an error door's landed card — back to the top of AI & MODELS
{
  const at = station.indexOf('  function scheduleSettingsRepaint() {');
  const src = station.slice(at, station.indexOf('\n  }\n', at) + 4);
  const mk = top => ({ scrollTop: top });
  let pane = mk(640), section = 'providers';
  const open = {}, consoleSection = { settings: 'providers' };
  let refreshed = 0;
  const win = { querySelector: sel => sel === '.con-pane' ? pane : null,
    _refreshProviderStatus: () => { refreshed++; pane.scrollTop = 0; consoleSection.settings = section; } };
  open.settings = win;
  const originalPane = pane;
  const rerender = () => { throw new Error('provider status must not replace unrelated forms'); };
  const run = new Function('open', 'consoleSection', 'rerender', 'setTimeout', 'SETTINGS_REPAINT_COALESCE_MS',
    'let settingsRepaintQueued = false;\n' + src + '\nreturn scheduleSettingsRepaint;')(open, consoleSection, rerender, fn => fn(), 120);
  run();
  ok(pane.scrollTop === 640, 'a background repaint restores the pane scroll (got ' + pane.scrollTop + ')');
  ok(pane === originalPane && refreshed === 1, 'provider status refresh retains the live pane and its form controllers');
  pane = mk(300); section = 'autonomy'; run();
  ok(pane.scrollTop === 0, 'a repaint that changed the section never carries the old scroll across');
}
ok(/const until = Date\.now\(\) \+ 20000;/.test(station) && !/const until = Date\.now\(\) \+ 4000;/.test(station), 'the landing outlasts a first-open probe (15s credential check), not 4s');
ok(/const TAKE_OVER = \['pointerdown', 'wheel', 'keydown'\];/.test(station) && /if \(touched\) return;/.test(station), 'the landing stops re-landing the moment the Commander takes over the window');
// (wiring) one key box per provider card: the STARNET credits notice sends "your own key" to the cards (add, then select),
// never to API KEYS, which has no add box for another provider and no switch
ok(!/switch to your own key under API KEYS above/.test(station) && (station.match(/You can always switch to your own key: add it on a provider card above, then select that card\./g) || []).length === 2, 'both credits notices point your own key at a provider card');
ok(/& \.set-current \{[^}]*font-size: 17px;[^}]*overflow-wrap: anywhere;/.test(fs.readFileSync(path.join(__dirname, '..', 'frontend', 'css', 'settings.css'), 'utf8')), 'the setup action wraps at reading size');
{
  const src = station.slice(station.indexOf('  function normEndpoint(raw) {'), station.indexOf('  function addKeyHtml('));
  const norm = new Function(src.slice(0, src.indexOf('\n  }\n') + 4) + '\nreturn normEndpoint;')();
  ok(norm('localhost:1234/v1') === 'http://localhost:1234/v1', 'a bare local host gets http:// (LM Studio)');
  ok(norm('192.168.1.20:8000/v1') === 'http://192.168.1.20:8000/v1', 'a bare LAN host gets http://');
  ok(norm('api.freellmapi.com/v1') === 'https://api.freellmapi.com/v1', 'a bare public host gets https://');
  ok(norm('https://x.example/v1') === 'https://x.example/v1' && norm('') === '' && norm('http://') === null, 'a full URL is kept, empty is empty, junk is refused');
}

// LOOKING IS NOT SWITCHING (live walkthrough 2026-10-13): one click on the unconfigured CUSTOM card made it the station's
// brain and every later run failed. A card says whether it is set up; a click on one that is not opens its setup instead.
ok(/data-configured="' \+ \(configured \? '1' : '0'\) \+ '"/.test(station), 'each provider card says whether it is set up');
ok(/if \(card\.dataset\.configured === '0' && \(p !== activeProv\(\) \|\| p === 'antigravity'\)\) \{[\s\S]{0,480}return;\s*\}\s*if \(p === 'antigravity'\) \{\s*AgyCard\.select\([\s\S]{0,225}return;\s*\}\s*h\.setProv\(p\);/.test(station), 'a disconnected card returns before either the Antigravity model pick or a standard provider switch');

// The credits card is drawn by its own function, and that one never said it was not set up: a look at STARNET MANAGED on a
// station with no linked account made it the station's brain, and the next start asked to reconnect (button test 2026-12-22).
{
  const i = station.indexOf('  function creditsProviderCard(p, pi, active) {'), j = station.indexOf('\n  }\n', i);
  ok(i > 0 && j > i, 'sliced the credits card');
  const draw = state => new Function('creditsProv', 'stationBrain', 'fmtUsd', 'esc', 'providerLogoHtml', 'providerNeed', station.slice(i, j + 4) + '\nreturn creditsProviderCard({ id: "starnet", name: "STARNET MANAGED", endpoint: "e" }, 0, "openrouter");')(
    { state, balanceUsd: 5, tier: '' }, () => ({ model: 'm' }), n => '$' + n, String, () => '', () => 'need');
  ok(/data-provider="starnet" data-configured="0"/.test(draw('linkable')), 'an unlinked credits card says it is not set up, so pressing it switches nothing');
  ok(/data-configured="1"/.test(draw('linked')) && /data-configured="1"/.test(draw('saved')), 'a linked or saved credits account can be chosen');
  ok(/p === 'starnet' \? 'link this station on its card first'/.test(station), 'the notice names the step the credits card offers');
}

// ONE LIVE LANDING (org P03 review): focusProvider sliced out of the shipped file and run over a fake Settings window and a
// fake clock. A newer door ends the older landing (whose stay() loop used to re-land the pane on ITS card after the newer
// door's repaint), and a click / wheel / key in Settings ends a landing, even one whose card has not painted yet.
{
  const vm = require('vm');
  const iFp = station.indexOf('  let provLanding = null;'), jFp = station.indexOf('  // Following work should uncover the destination');
  ok(iFp > 0 && jFp > iFp && jFp - iFp < 8000, 'sliced focusProvider with its one-landing slot (' + (jFp - iFp) + ' chars)');
  // folded: the cards that sit behind their group's strip (providersHtml draws the strip open when provFoldOpen says so)
  const mkWorld = (folded = []) => {
    let clock = 1000, timers = [];
    const listeners = {};
    const pane = { scrollTop: 0, offsetTop: 0, clientHeight: 400 };
    const ORDER = { openrouter: 300, codex: 900, anthropic: 1500 };
    const provFoldOpen = new Map();
    let cards = {}, painted = true, fold = null;
    const mkCard = pid => {
      const cls = new Set();
      return { pid, isConnected: true, offsetTop: ORDER[pid], querySelector: () => null,
        closest: sel => sel === 'details.prov-fold' ? (folded.includes(pid) ? fold : null) : pane,
        classList: { add: c => cls.add(c), remove: c => cls.delete(c), contains: c => cls.has(c) } };
    };
    const settings = {
      addEventListener: (t, fn) => { (listeners[t] = listeners[t] || []).push(fn); },
      removeEventListener: (t, fn) => { listeners[t] = (listeners[t] || []).filter(f => f !== fn); },
      querySelector: sel => { const m = /data-provider="([^"]+)"/.exec(sel); return painted && m ? cards[m[1]] || null : null; }
    };
    // a repaint replaces every card (the old nodes disconnect), exactly what openTerm('settings', section) does on an open window
    const repaint = () => { Object.values(cards).forEach(c => { c.isConnected = false; }); cards = {}; fold = { open: !!provFoldOpen.get('subscription'), dataset: { group: 'subscription' } }; Object.keys(ORDER).forEach(p => { cards[p] = mkCard(p); }); };
    repaint();
    const ctx = vm.createContext({
      open: { settings }, Math, String, provFoldOpen,
      Date: { now: () => clock },
      setTimeout: (fn, ms) => { timers.push({ at: clock + ms, fn }); return timers.length; },
      openTerm: () => repaint(),
      isOAuthProvider: () => false, startCardSignin: () => {}
    });
    vm.runInContext(station.slice(iFp, jFp) + '\nthis.focusProvider = focusProvider;', ctx);
    const advance = ms => {
      const end = clock + ms;
      for (;;) {
        timers.sort((a, b) => a.at - b.at);
        const t = timers[0];
        if (!t || t.at > end) break;
        timers.shift(); clock = t.at; t.fn();
      }
      clock = end;
    };
    const fire = t => (listeners[t] || []).slice().forEach(fn => fn({ type: t }));
    const markedNow = () => Object.keys(cards).filter(p => cards[p].classList.contains('prov-landed'));
    return { ctx, pane, advance, fire, repaint, markedNow, setPainted: v => { painted = v; }, landedOn: pid => pane.scrollTop === Math.max(0, ORDER[pid] - 100),
      stripOpen: () => fold.open, cardFold: pid => cards[pid].closest('details.prov-fold') };
  };

  // THE ONES YOU USE STAY OPEN (2026-11-11): a door to a card behind its group's closed strip opens the strip first, and the
  // strip stays open through the repaints that follow the door (a credential check landing redraws every card)
  {
    const W = mkWorld(['codex']);
    ok(W.stripOpen() === false && W.cardFold('openrouter') === null, 'the strip starts closed; a card in use is not behind it');
    W.ctx.focusProvider('codex');
    ok(W.stripOpen() === true && W.landedOn('codex') && W.markedNow().join() === 'codex', 'a door to a card behind a closed strip opens the strip, then lands on the card');
    W.repaint(); W.advance(400);
    ok(W.stripOpen() === true && W.landedOn('codex'), 'the strip the door opened is drawn open again by the next repaint');
    const V = mkWorld(['codex']);
    V.ctx.focusProvider('openrouter');
    ok(V.stripOpen() === false && V.landedOn('openrouter'), 'a door to a card in view leaves the strip shut');
  }

  // the review's repro: door A, then door B within 20s, nothing touched in Settings
  {
    const W = mkWorld();
    W.ctx.focusProvider('openrouter');
    ok(W.landedOn('openrouter') && W.markedNow().join() === 'openrouter', 'door A lands on card A');
    W.advance(1000);
    W.ctx.focusProvider('codex');
    ok(W.landedOn('codex'), 'door B lands on card B');
    W.advance(3000);
    ok(W.landedOn('codex'), 'the older landing never pulls the pane back to card A after door B repainted Settings: scrollTop ' + W.pane.scrollTop);
    ok(W.markedNow().join() === 'codex', 'one marked card, the newest door\'s: ' + JSON.stringify(W.markedNow()));
    // B is the live landing: a background repaint still re-lands on B, never on A
    W.pane.scrollTop = 0; W.repaint(); W.advance(400);
    ok(W.landedOn('codex') && W.markedNow().join() === 'codex', 'a background repaint re-lands on the live (newest) landing only');
  }
  // the Commander takes over: a wheel / click / key in Settings ends the landing, so a later repaint does not yank the pane
  ['wheel', 'pointerdown', 'keydown'].forEach(kind => {
    const W = mkWorld();
    W.ctx.focusProvider('anthropic');
    ok(W.landedOn('anthropic'), kind + ': the door lands on the card');
    W.fire(kind); W.pane.scrollTop = 42;
    W.repaint(); W.advance(2000);
    ok(W.pane.scrollTop === 42, kind + ' in Settings ends the landing: a later repaint leaves the Commander\'s scroll alone (scrollTop ' + W.pane.scrollTop + ')');
  });
  // ...even before the card has painted (a first open whose section paints a beat late)
  {
    const W = mkWorld();
    W.setPainted(false);
    W.ctx.focusProvider('codex');
    W.fire('wheel'); W.pane.scrollTop = 7;
    W.setPainted(true); W.advance(3000);
    ok(W.pane.scrollTop === 7 && W.markedNow().length === 0, 'a scroll before the card paints ends the landing: its pending retry never lands');
  }
}

console.log('provider-connections-ui.test.js OK -', n, 'assertions');
