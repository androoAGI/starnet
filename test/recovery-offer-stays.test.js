'use strict';
/* node test/recovery-offer-stays.test.js — the Continue / Leave it offer stays until the Commander answers it (audit 11-28).

   A run interrupted again while it was being recovered is offered, never retried (test/recovery-ask-again.test.js). The
   offer used to be marked as explained the moment it was drawn, so the first thing that took the two choices off the
   screen took them away for the rest of the page's life: a switch to another conversation (Chat.load empties COMMS), or
   a Continue whose preparation failed. The station still listed the run as waiting; only a page reload asked again. Its
   line also said every retry is billed, on a local Ollama and on a sign-in plan too.

   The real recoverSafeRun (lifted out of chat.js) runs against a COMMS stand-in that behaves like the page: choices()
   returns the row it drew and clears the row before it, a pick removes its row, and a conversation switch empties the
   log. Held here:
     1. nothing marks the run before an answer, and a second pass over the open conversation does not repeat the question;
     2. a switch away and back shows the line and both choices again, every time;
     3. a preparation that fails sends nothing, says so and puts both choices back; Continue then works;
     4. a preparation in flight when the conversation left the screen draws nothing anywhere else, and the offer is back
        when the conversation is;
     5. Leave it is remembered (this page and the browser), also when the browser store cannot be written;
     6. no pass ever prepares or sends without a press on Continue;
     7. the line names a bill only on a route the station's payer table (sidecar/billing-class.js) bills per call;
     8. the offer is drawn AFTER the open's history read, never under it. That read repaints COMMS when it lands
        (chat.js reconcileServerHistory): a conversation whose history took a few seconds to read had its offer drawn and
        then taken away by the repaint, on every open and every reload. The pass waits for the read of the conversation
        (historyLoads); the real read seam (test/helpers/seal-rig.js) proves the read settles only after its repaint.
   Fails on the commit before: the offer is gone after a switch and after a failed preparation, it is drawn under a history
   read still in flight, the run is marked at draw, and the line names a bill on every route. The RED proof runs this file
   over that build's page files: SEAL_CONTROL_ROOT=<its frontend/app> node test/recovery-offer-stays.test.js (the seal
   rig's switch). */
const A = require('./_assert.js');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const Rig = require('./helpers/seal-rig.js');
const { answer } = require('./helpers/harness-api.js');

const ROOTS = process.env.SEAL_CONTROL_ROOT ? ['control'] : ['frontend/app', 'website/app/app'];
const base = Rig.tree(ROOTS[0]).base;   // the page files under test: this tree's, or SEAL_CONTROL_ROOT's
const chat = fs.readFileSync(path.join(base, 'chat.js'), 'utf8');
const registry = require(path.join(base, 'provider-registry.js'));
const BillingClass = require('../sidecar/billing-class.js');
const src = A.fnBody(chat, 'async function recoverSafeRun');

const KEY = 'starnet.recoveryLeft.v1';
const BILLED = 'Each retry is billed by your model provider.';
const RESENDS = 'Each retry sends the whole conversation to your model again.';

// the page around recoverSafeRun. o.provider: the route the conversation runs on; o.registry === null: a page with no
// registry; o.prepare(): throws to fail a preparation; o.active(): is the conversation still on screen; o.reading: the
// conversation's history read in flight ({ promise }, as chat.js historyLoads holds it); o.busy(): a run is going in it
function page(rows, o) {
  o = o || {};
  const log = [];   // what COMMS shows: { kind: 'line', text } | { kind: 'choices', labels, row, pick }
  const sent = [], prepared = [];
  const claims = new Set(), notices = new Set(), offers = new Map();
  const drop = e => { e.row.isConnected = false; const i = log.indexOf(e); if (i >= 0) log.splice(i, 1); };
  const choices = (items, onPick) => {
    log.filter(e => e.kind === 'choices').forEach(drop);   // clearChoices(): one focused prompt at a time
    const row = { isConnected: true };
    const entry = { kind: 'choices', labels: items.map(i => i.label), row, pick: value => { drop(entry); return onPick(items.find(i => i.value === value)); } };
    log.push(entry);
    return row;
  };
  const names = ['fetch', 'Harness', 'Channels', 'isActiveWs', 'recoveryClaims', 'recoveryNotices', 'recoveryOffers', 'toolLine', 'offerRecoveryReview', 'send', 'choices', 'historyLoads'];
  const values = [
    async () => ({ ok: true, json: async () => ({ briefs: [] }) }),
    { runRecoveries: async () => rows, getProv: () => (o.provider === undefined ? 'openrouter' : o.provider),
      prepareAutomaticRecovery: async (row, opts) => { prepared.push({ row, opts }); if (o.prepare) await o.prepare(); return { continuationToken: 'tok' }; } },
    { isBusy: () => (o.busy ? o.busy() : false) }, () => (o.active ? o.active() : true), claims, notices, offers,
    line => log.push({ kind: 'line', text: line }), () => { throw new Error('unexpected review path'); },
    async (text, options) => { sent.push({ text, options }); },
    choices, { get: w => (o.reading && w === ws ? o.reading : undefined) }
  ];
  if (o.registry !== null) { names.push('SK'); values.push({ providers: { registry } }); }
  const fn = new Function(...names, src + '\nreturn recoverSafeRun;')(...values);
  const lines = () => log.filter(e => e.kind === 'line').map(e => e.text);
  const shown = () => (log.find(e => e.kind === 'choices') || { labels: [] }).labels;
  return {
    fn, sent, prepared, claims, notices, lines, shown,
    asks: () => lines().filter(l => /interrupted again/.test(l)).length,
    switchAway: () => { log.filter(e => e.kind === 'choices').forEach(drop); log.length = 0; },   // Chat.load(): clearChoices + log.innerHTML = ''
    otherPrompt: () => choices([{ label: 'Something else', value: 'x' }], () => {}),                // another producer's chips take the slot
    // a press on a choice; with no row on screen there is nothing to press (a failure of its own, and the test goes on)
    pick: value => { const c = log.find(e => e.kind === 'choices' && e.labels.length === 2); A.ok(!!c, 'the offer is on screen to be answered (' + value + ')'); return c ? c.pick(value) : Promise.resolve(); }
  };
}
const ws = { id: 'stream-one', agentId: 'agent-one' };
const again = { runId: 'again-one', streamId: ws.id, agentId: ws.agentId, startedAt: 2, canAutoContinue: false, canAskToContinue: true, recoveryOf: 'first-one', userTitle: 'Finish the report' };
const BOTH = ['Continue', 'Leave it'];
const store = () => { const m = {}; return { m, getItem: k => (k in m ? m[k] : null), setItem: (k, v) => { m[k] = String(v); } }; };
const useStore = s => Object.defineProperty(globalThis, 'localStorage', { value: s, configurable: true, writable: true });

(async () => {
  // 1. nothing marks the run before an answer; a second pass over the same open conversation does not repeat the question
  let ls = store(); useStore(ls);
  let p = page([again]);
  A.eq([await p.fn(ws, true), p.asks(), p.shown()], ['asked', 1, BOTH], 'the offer: one line and both choices');
  A.eq([p.notices.size, p.claims.size, Object.keys(ls.m)], [0, 0, []], 'drawing it marks nothing: not this page\'s notices, not a claim, not the browser store');
  A.eq([await p.fn(ws, true), p.asks(), p.shown()], ['asked', 1, BOTH], 'a second pass while the choices are on screen does not repeat the question');

  // 2. a switch to another conversation and back: the line and both choices again, every time
  for (const round of [1, 2, 3]) {
    p.switchAway();
    A.eq([p.asks(), p.shown()], [0, []], 'round ' + round + ' fixture: the switch empties COMMS');
    A.eq([await p.fn(ws, true), p.asks(), p.shown()], ['asked', 1, BOTH], 'round ' + round + ': back in the conversation, the line and both choices are there again');
  }
  // ...and when another prompt's chips took the slot, the next pass offers the two choices again
  p.otherPrompt();
  A.eq(p.shown(), ['Something else'], 'fixture: another producer\'s chips replaced the offer\'s');
  A.eq([await p.fn(ws, true), p.shown()], ['asked', BOTH], 'choices that left the screen for another prompt are offered again by the next pass');
  A.eq(p.prepared.length + p.sent.length, 0, 'none of those passes prepared or sent anything');

  // 3. Continue, the preparation fails: nothing sent, it says so, both choices are back; Continue then goes through, once
  let fails = true;
  p = page([again], { prepare: () => { if (fails) throw new Error('the station did not answer'); } });
  await p.fn(ws, true);
  await p.pick('continue');
  A.eq([p.prepared.length, p.sent.length, p.claims.has(again.runId), p.notices.size], [1, 0, false, 0], 'a failed preparation sends nothing, releases its claim and marks nothing');
  A.ok(/could not be prepared\. Nothing was sent/.test(p.lines()[p.lines().length - 1]), 'the line says nothing was sent: ' + p.lines()[p.lines().length - 1]);
  A.eq([p.shown(), p.asks()], [BOTH, 1], 'and both choices are back under it (the question itself is not repeated)');
  A.ok(!/Try again/.test(p.lines()[p.lines().length - 1]) && /Continue/.test(p.lines()[p.lines().length - 1]), 'it points at the control that is on screen (Continue), not at one that is not');
  await p.pick('continue');   // still failing: the offer survives any number of failures
  A.eq([p.sent.length, p.shown()], [0, BOTH], 'a second failure leaves the offer usable too');
  fails = false;
  await p.pick('continue');
  A.eq([p.sent.length, p.shown()], [1, []], 'when the station answers, Continue sends exactly one continuation');
  const yes = p.prepared[2] || {}, went = p.sent[0] || { options: {} };
  A.ok(yes.opts && yes.opts.commanderAsked === true && went.options.recoveryResume === true && went.options.recovery && went.options.recovery.continuationToken === 'tok' && went.text === again.userTitle, 'prepared with the Commander\'s yes, through the ordinary recovery send');
  p.switchAway();
  A.eq([await p.fn(ws, true), p.shown(), p.sent.length], ['none', [], 1], 'a run that was continued is not offered again');

  // 4. the conversation left the screen while the preparation was in flight
  let active = true, release;
  const gate = new Promise(r => { release = r; });
  p = page([again], { active: () => active, prepare: async () => { await gate; throw new Error('the station did not answer'); } });
  await p.fn(ws, true);
  const pressed = p.pick('continue');
  active = false; p.switchAway();   // another conversation is on screen now
  release(); await pressed;
  A.eq([p.lines(), p.shown(), p.sent.length], [[], [], 0], 'a preparation that fails after the conversation left draws nothing into the conversation now on screen');
  active = true;
  A.eq([await p.fn(ws, true), p.asks(), p.shown()], ['asked', 1, BOTH], 'and the offer is there again when its conversation is opened');
  // ...and one that SUCCEEDED after the conversation left: prepared and left ready, never sent across conversations
  let leave = true;
  p = page([again], { active: () => active, prepare: async () => { if (leave) { active = false; } } });
  await p.fn(ws, true);
  await p.pick('continue');
  A.eq([p.sent.length, p.claims.has(again.runId)], [0, false], 'a continuation prepared while its conversation left the screen is not sent');
  p.switchAway(); active = true; leave = false;
  A.eq([await p.fn(ws, true), p.shown()], ['asked', BOTH], 'back in the conversation the offer is on screen again');
  await p.pick('continue');
  A.eq(p.sent.length, 1, 'and Continue sends the one continuation');

  // 5. Leave it is remembered: this page, and the browser across reloads
  ls = store(); useStore(ls);
  p = page([again]);
  await p.fn(ws, true);
  await p.pick('leave');
  A.eq([JSON.parse(ls.m[KEY] || '[]'), p.notices.has(again.runId), p.prepared.length + p.sent.length], [[again.runId], true, 0], 'Leave it is remembered by run id and spends nothing');
  p.switchAway();
  A.eq([await p.fn(ws, true), p.asks(), p.shown()], ['none', 0, []], 'a run left once is not offered again after a switch away and back');
  p = page([again]);   // a reload: fresh page memory, the same browser
  A.eq([await p.fn(ws, true), p.asks(), p.shown()], ['none', 0, []], 'nor after a reload');
  // a browser store that cannot be written: this page still remembers the answer
  useStore({ getItem: () => null, setItem: () => { throw new Error('QuotaExceededError'); } });
  p = page([again]);
  await p.fn(ws, true);
  await p.pick('leave');
  p.switchAway();
  await p.fn(ws, true);
  A.eq([p.asks(), p.shown(), p.prepared.length + p.sent.length], [0, [], 0], 'with a store that cannot be written, the page that heard Leave it does not ask again');
  delete globalThis.localStorage;

  // 6. a quiet pass (no announce) never draws, and nothing above ever prepared or sent without a press on Continue
  p = page([again]);
  A.eq([await p.fn(ws, false), p.asks(), p.shown(), p.prepared.length + p.sent.length], ['asked', 0, [], 0], 'a quiet pass neither asks nor sends');

  // 7. the line names a bill only on a route that bills per call
  const sentenceOn = async (provider, o) => { const q = page([again], Object.assign({ provider }, o)); await q.fn(ws, true); return q.lines()[0] || ''; };
  const profiles = registry._profiles.filter(x => x.live !== false);
  A.ok(profiles.length > 15 && ['openrouter', 'anthropic', 'openai', 'ollama', 'codex', 'claude-cli'].every(id => profiles.some(x => x.id === id)), 'fixture: the registry lists the station\'s routes (' + profiles.length + ')');
  const wrong = [];
  let billedRoutes = 0;
  for (const profile of profiles) {
    // the station's own payer table: a route bills per call when its class before any call is metered (managed: StarNet
    // credits, the same class with the account's money) and its payer is not decided per call (Claude Code)
    const perCall = BillingClass.billingClassOf({ profile }) === 'metered' && !BillingClass.perCallRoute(profile);
    const line = await sentenceOn(profile.id);
    if (perCall) billedRoutes++;
    if (line.includes(BILLED) !== perCall || line.includes(RESENDS) === perCall || !/interrupted again/.test(line) || !/Continue it once more\?$/.test(line)) wrong.push(profile.id + ' → ' + line);
  }
  A.eq(wrong, [], 'every route\'s line follows the station\'s payer table (' + billedRoutes + ' of ' + profiles.length + ' bill per call)');
  for (const id of ['openrouter', 'anthropic', 'openai', 'starnet']) A.ok((await sentenceOn(id)).includes(BILLED), id + ': a route that bills per call is told so');
  for (const id of ['ollama', 'codex', 'grok', 'kimi', 'claude-cli']) {
    const line = await sentenceOn(id);
    A.ok(line.includes(RESENDS) && !/billed|charge|\$/.test(line), id + ': a local model, a sign-in plan or Claude Code is told what a retry does, with no claim of a charge: ' + line);
  }
  for (const [what, line] of [['a route the registry does not know', await sentenceOn('no-such-provider')], ['no route at all', await sentenceOn('')], ['a page with no registry', await sentenceOn('openrouter', { registry: null })]]) {
    A.ok(line.includes(RESENDS) && !line.includes(BILLED), what + ': nothing the page cannot tell is claimed');
  }

  // 8. the offer waits for the open's history read: that read repaints COMMS when it lands, and took the offer with it
  const tick = async () => { for (let i = 0; i < 20; i++) await new Promise(r => setImmediate(r)); };
  const pending = () => { let land, fail; const promise = new Promise((yes, no) => { land = yes; fail = no; }); promise.catch(() => {}); return { promise, land, fail }; };
  let read = pending();
  p = page([again], { reading: read });
  let pass = p.fn(ws, true);
  await tick();
  A.eq([p.asks(), p.shown(), p.prepared.length + p.sent.length], [0, [], 0], 'while the history read of the conversation is in flight, nothing is drawn under it');
  p.switchAway();   // the repaint: the read landed and rebuilt COMMS from the history
  read.land(true);
  A.eq([await pass, p.asks(), p.shown()], ['asked', 1, BOTH], 'once the read has landed (and repainted), the line and both choices are drawn, after it');
  read = pending();
  p = page([again], { reading: read });
  pass = p.fn(ws, true); await tick();
  read.fail(new Error('the station did not answer the history read'));
  A.eq([await pass, p.asks(), p.shown()], ['asked', 1, BOTH], 'a history read that fails does not hold the offer back');
  let running = false;
  read = pending();
  p = page([again], { reading: read, busy: () => running });
  pass = p.fn(ws, true); await tick();
  running = true; read.land(true);   // the Commander sent something while the read was in flight
  A.eq([await pass, p.asks(), p.shown()], ['deferred', 0, []], 'a run that started meanwhile defers the offer (it is asked again on the next open)');
  read = pending();
  p = page([again], { reading: read });
  A.eq([await p.fn(ws, false), p.asks()], ['asked', 0], 'a quiet pass draws nothing, so it waits for nothing');
  p = page([again], { reading: { promise: Promise.resolve(true) } });
  A.eq([await p.fn(ws, true), p.asks(), p.shown()], ['asked', 1, BOTH], 'a read that already landed (a reconnect, long after the open) holds nothing back');

  // ...and what the pass relies on, on the REAL read seam: the read kept in historyLoads is the open's own promise, and it
  // settles only after its repaint. The page holds two rows of the conversation, the station four: the read merges and repaints.
  const record = (id, history) => ({ id, title: 'session ' + id, agentId: 'agent', kind: 'chat', lane: 'active', history, runIds: [], createdAt: 1800000000000, lastActiveAt: 1800000000000, lastReadAt: 1800000000001 });
  const slice = rec => ({ workstreams: [rec], activeId: rec.id, generalId: rec.id });
  const held = () => [{ role: 'user', content: 'question one', ts: 1 }, { role: 'assistant', content: 'answer one', ts: 2 }];
  const more = () => held().concat([{ role: 'user', content: 'question two', ts: 3 }, { role: 'assistant', content: 'answer two', ts: 4 }]);
  for (const rootDir of ROOTS) {
    const gate = pending();
    const tp = { fetch: async (url, init) => {
      const u = new URL(url, 'http://station.test');
      if (((init && init.method) || 'GET') !== 'GET' || u.pathname !== '/api/transcript') return answer(404, { error: 'no route' });
      await gate.promise;   // the station answers the history read late
      return answer(200, { turns: more() });
    } };
    const pg = Rig.page({ tree: Rig.tree(rootDir), tp, init: slice(record('talk', held())) });
    const opened = pg.load('talk');   // Chat.load's read of the open conversation
    const kept = vm.runInContext('historyLoads.get(activeWs)', pg.ctx);
    A.ok(!!kept && kept.promise === opened, rootDir + ': historyLoads holds the read of the open conversation, with its promise');
    let settled = false; opened.then(() => { settled = true; }, () => { settled = true; });
    await tick();
    A.eq([settled, pg.renders.n], [false, 0], rootDir + ': while the station has not answered, the read is in flight and nothing is repainted');
    gate.land();
    await opened;
    A.eq([pg.renders.n, pg.W.get('talk').history.length], [1, 4], rootDir + ': by the time the read settles, its repaint has happened');
  }

  A.report('recovery-offer-stays');
})().catch(e => { console.error(e); process.exitCode = 1; });
