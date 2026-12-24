'use strict';
/* node test/status-lines.page.test.js - two status lines that said something else was happening (0.17.0 review, C9).
   1. Opening Autonomy only READS the setting, and its LIMITS row said "Saving…".
   2. The setup screen's message is red unless a line says otherwise, so "testing the wire", "checking your StarNet credits"
      and the account link's own steps came up in the error colour while nothing was wrong.
   Runs the real AutonomyStore with the real row painter, the real wake attempt and the real account link, and reads the
   colour each line gets from the stylesheets. */
const fs = require('fs'), path = require('path');
const A = require('./_assert.js');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const tick = () => new Promise(r => setImmediate(r));

// the colour a message class gets, from the page's own rules (the last matching rule of the most classes wins)
const css = ['style', 'app'].map(f => read('frontend/css/' + f + '.css').replace(/\/\*[\s\S]*?\*\//g, '')).join('\n');
function colourOf(className) {
  const have = className.split(' ').filter(Boolean);
  let best = 0, colour = '';
  for (const m of css.matchAll(/(?:^|\})\s*((?:\.[\w-]+)+)\s*\{([^}]*)\}/g)) {
    const need = m[1].slice(1).split('.'), c = /(?:^|;)\s*color:\s*([^;]+)/.exec(m[2]);
    if (c && need[0] === 'msg' && need.every(x => have.includes(x)) && need.length >= best) { best = need.length; colour = c[1].trim(); }
  }
  return colour;
}
const RED = 'var(--bad)';

async function autonomy() {
  global.Autonomy = require('../frontend/app/autonomy.js');
  const { AutonomyStore: S } = require('../frontend/app/autonomystore.js');
  const { autonomySummary } = require('../frontend/app/easypanel.js');
  const mem = {};
  global.localStorage = { getItem: k => mem[k] || null, setItem: (k, v) => { mem[k] = v; }, removeItem: k => { delete mem[k]; } };
  let server = Autonomy.fresh(), hold = null, down = false;
  global.fetch = async (url, opts) => {
    const body = opts.body ? JSON.parse(opts.body) : null;
    if (hold) await hold;
    if (down) throw new Error('offline');
    if (body) server = Autonomy.normalize(body.posture);
    return { ok: true, json: async () => ({ ok: true, summary: Autonomy.summary(server) }) };
  };
  const line = { dataset: {} }, limits = {};
  // stationui.js paintAuto, the two lines of it: the pane paints from the store's own status
  const paint = () => { autonomySummary(line, limits, S.summary() || {}, S.status(), S.describe()); return limits.textContent; };
  const wait = () => { let open; hold = new Promise(r => { open = r; }); return () => { hold = null; open(); }; };

  let go = wait();
  const opened = S.refresh();
  A.eq(paint(), 'Checking…', 'a fresh Autonomy page is only reading: LIMITS says so, never Saving');
  A.eq(line.textContent, 'Confirming autonomy settings…', 'and the line above it says the same');
  go(); await opened;
  A.eq(paint(), 'Local only · 3/day', 'then LIMITS shows the station\'s own setting');

  go = wait();
  const again = S.refresh();
  A.eq(paint(), 'Checking…', 'opening it a second time is a read too');
  go(); await again;

  go = wait();
  const write = S.setLeash(7);
  A.eq(paint(), 'Saving…', 'a change the person makes is a save, and says Saving');
  go(); await write;
  A.eq(paint(), 'Local only · 7/day', 'and then shows what was saved');

  // a read asked for while a save is still on its way: the save is what the person waits for
  go = wait();
  const both = [S.setReach('observe'), S.refresh()];
  A.eq(paint(), 'Saving…', 'a save still on its way keeps saying Saving');
  go(); await Promise.all(both);
  A.eq(paint(), 'Draft only · 7/day', 'and settles on the saved limits');

  down = true;
  await S.setLeash(2);
  A.ok(paint() !== 'Saving…', 'a save that failed stops saying Saving (it says "' + paint() + '")');
  await S.reset();
  A.ok(paint() !== 'Saving…', 'and so does a failed reset');
  down = false;
  await S.refresh();
  A.eq(paint(), 'Draft only · 7/day', 'the next read brings the real limits back');
  A.eq(S.status().pending, false, 'nothing is left waiting');
}

const app = read('frontend/app/app.js');
const names = ['in-name', 'connect-msg', 'in-base-url', 'in-model', 'in-key', 'starnet-status', 'starnet-code', 'btn-starnet-open'];
const page = () => {
  const classes = { add() {}, remove() {} }, out = {};
  for (const id of names) out[id] = { value: id === 'in-model' ? 'some-model' : '', className: id === 'connect-msg' ? 'msg' : '', textContent: '', innerHTML: '', classList: classes };
  return out;
};

async function wake() {
  const opened = [];
  const run = Function('OverseerSetup', 'Harness', 'elements', 'seen', 'provider', 'wire', 'credits', `
    const el = id => elements[id], SFX = { boot() {}, open() {} }, none = () => {}, stopCodexPoll = none, stopStarnetLinkPoll = none, stopStarnetBalancePoll = none, stopAllOAuthPolls = none,
      providerNeedsBaseUrl = () => false, isOAuthProviderId = () => false, providerNeedsKey = () => true, wakeBtnBusy = none, saveWakeDraft = none, clearWakeDraft = none, genesisModels = [{ id: 'some-model' }];
    let pickedProvider = provider, codexConnected = false, prefilledKey = '', keyOverwriteConfirmed = false, resumingSaved = null;
    const note = what => seen.push([what, elements['connect-msg'].textContent, elements['connect-msg'].className]);
    const refreshStarnetGenesisStatus = async () => { note('credits'); return credits; };
    const preflightWire = async () => { note('wire'); return wire; };
    ${A.fnBody(app, 'async function onWakeAttempt(')}
    return onWakeAttempt().then(() => note('end'));`);
  const Harness = { refreshProviderReadiness: async () => {}, readiness: () => ({ unattendedReady: true }), hasStoredCredential: () => true, setModel() {}, setProv() {}, getProv: () => 'openrouter' };
  const attempt = async (provider, wire, credits) => { const seen = []; opened.length = 0; await run({ pointAt: id => opened.push(id) }, Harness, page(), seen, provider, wire, credits); return Object.fromEntries(seen.map(([what, text, cls]) => [what, { text, colour: colourOf(cls) }])); };

  let r = await attempt('openrouter', { ok: false, why: 'no reply' });
  A.ok(/^testing the wire/.test(r.wire.text), 'the wire test says what it is doing');
  A.ok(r.wire.colour && r.wire.colour !== RED, '"testing the wire" is not red while it waits (it is ' + r.wire.colour + ')');
  A.ok(/didn’t answer/.test(r.end.text), 'a wire that did not answer says so');
  A.eq(r.end.colour, RED, 'and that line is red');

  r = await attempt('antigravity', { ok: false, why: 'no reply' });
  A.ok(/^Waiting for your Overseer/.test(r.wire.text) && r.wire.colour !== RED, 'waiting for an Antigravity Overseer is not red either');

  r = await attempt('starnet', { ok: false, why: 'no reply' }, { answered: true, linked: true, balanceUsd: 5 });
  A.ok(/^checking your StarNet credits/.test(r.credits.text) && r.credits.colour !== RED, 'reading the balance is not red');
  A.ok(r.wire.colour !== RED, 'nor is the wire test after it');
  r = await attempt('starnet', {}, { answered: true, linked: false });
  A.ok(/^link your StarNet account first/.test(r.end.text), 'an account that is not linked says what to do');
  A.eq(r.end.colour, RED, 'and that stop is red, as before');
  A.eq(opened, ['btn-starnet-link'], 'the page that holds the named key is opened: from the provider list it was not on the screen');
  r = await attempt('starnet', {}, { answered: true, linked: true, balanceUsd: 0 });
  A.eq([/no credits yet/.test(r.end.text), r.end.colour], [true, RED], 'an empty account is still red');
  A.eq(opened, ['btn-starnet-credits'], 'and ADD CREDITS is on the screen when it is named');
  r = await attempt('starnet', {}, { answered: false });
  A.eq([/couldn’t confirm your credit balance/.test(r.end.text), r.end.colour], [true, RED], 'a balance that could not be read is still red');
}

async function link() {
  const start = async reply => {
    const elements = page(), seen = [], timers = [];
    const post = async url => { seen.push([elements['connect-msg'].textContent, colourOf(elements['connect-msg'].className)]); return reply(url); };
    Function('Harness', 'elements', 'setInterval', `
      const el = id => elements[id], SFX = { click() {}, open() {} }, stopStarnetLinkPoll = () => {}, openExternalUrl = () => {}, refreshStarnetGenesisStatus = () => {}, loadModels = () => {}, window = {};
      let _starnetLinkStarting = false, _starnetStatusSeq = 0, _starnetLinkGeneration = 1, _starnetLinkPollBusy = false, _starnetLinkPoll = null, starnetLinked = false, starnetBalanceUsd = null, starnetLinkStatus = '';
      ${A.fnBody(app, 'function startStarnetLink(')}
      startStarnetLink();`)({ api: { post, why: () => '' } }, elements, fn => { timers.push(fn); return 1; });
    for (let i = 0; i < 6; i++) await tick();
    for (const fn of timers) fn();
    for (let i = 0; i < 6; i++) await tick();
    seen.push([elements['connect-msg'].textContent, colourOf(elements['connect-msg'].className)]);
    return seen;
  };
  const linked = await start(url => /start$/.test(url) ? { ok: true, j: { code: 'ABCD', verifyUrl: 'https://example.invalid' } } : { ok: true, j: { linked: true, balanceUsd: 5 } });
  A.eq(linked.map(x => x[0]), ['Opening your StarNet account…', 'Confirm the code in your browser to connect.', 'StarNet connected.'], 'the account link says each step');
  A.eq(linked.filter(x => x[1] === RED).map(x => x[0]), [], 'and none of them is red');
  const refused = await start(() => null);
  A.eq(refused[refused.length - 1][1], RED, 'a link that could not start is red');
}

(async () => {
  A.eq([colourOf('msg'), colourOf('msg bad')], [RED, RED], 'the message line is red unless its class says otherwise');
  await autonomy();
  await wake();
  await link();
  A.report('status-lines.page.test');
})().catch(e => { console.error(e); process.exitCode = 1; });
