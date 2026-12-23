/* node test/credits-topup-shows.test.js — GitHub #182: "added funds … was met with account doesn't have enough funds …
   I've spammed the in game refresh button but it doesn't update the funds … now I can't sign off the station."

   Runs the production STORE handlers (frontend/app/stationui.js, the same slice test/credits-store-recovery.test.js
   runs) against a controllable clock and station. Reproduced on v0.15.4, where every case in 1-4 fails:
     1. after ＋ ADD CREDITS the STORE never re-read the balance by itself: a payment showed only on a manual refresh;
     2. ↻ REFRESH repainted the STORE alone: the provider card and the model dock kept their older "no credits";
     3. a funded balance with every run refused could not be explained: the card had no word for credit held by
        calls still open (the cloud now reports it: heldUsd / availableUsd);
     4. UNLINK could strand the card: a keychain clear that never answered left "Unlinking this station…" for good,
        and a status that answered "not configured" while a link was still saved offered no UNLINK.
   Locks:
     - the watch: started by ＋ ADD CREDITS and MANAGE PLAN from the balance on screen; reads fresh every 5 s; a
       higher balance is announced, every balance surface is told, and the watch ends; a lower one (a run spent some
       meanwhile) keeps it going; a read that fails or has no
       balance keeps it going; it ends by itself after 15 min, and at once when the station is no longer linked;
     - ↻ REFRESH tells every surface;
     - AVAILABLE NOW is drawn only from a hold the cloud reported, with the cloud's own numbers;
     - the two UNLINK holes. */
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ArmConfirm = require('../frontend/app/armconfirm.js');
const source = fs.readFileSync(require.resolve('../frontend/app/stationui.js'), 'utf8');
const start = source.indexOf('  let _creditsLinkPoll =');
const end = source.indexOf('  // BUDGET panel', start);
const readStart = source.indexOf('  const CREDITS_FRESH_MS');
const readEnd = source.indexOf('  function refreshCreditsProvider()', readStart);
assert.ok(start >= 0 && end > start && readStart >= 0 && readEnd > readStart, 'fixture: the STORE slice is found');

class Host {
  constructor() { this.isConnected = true; this.buttons = new Map(); this.html = ''; }
  set innerHTML(html) {
    this.html = html; this.buttons = new Map();
    for (const match of html.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)) {
      const id = /\bid="([^"]+)"/.exec(match[1]); if (!id) continue;
      const listeners = [];
      this.buttons.set('#' + id[1], { textContent: match[2], dataset: {}, isConnected: true,
        classList: { add() {}, remove() {} }, addEventListener(_, fn) { listeners.push(fn); },
        removeEventListener() {}, click() { for (const fn of listeners) fn({ preventDefault() {} }); } });
    }
  }
  get innerHTML() { return this.html; }
  querySelector(selector) { return this.buttons.get(selector) || null; }
}
const flush = async () => { for (let i = 0; i < 20; i++) await new Promise(setImmediate); };

// a station with a clock the test moves: every timer the STORE sets runs only when time is advanced past it
function fixture(o = {}) {
  const heard = {}, host = new Host(), calls = [], opened = [], said = [], told = { provider: 0, dock: 0, cta: 0, repaint: 0 };
  let t = 1_000_000, seq = 0;
  const timers = new Map();
  const clock = {
    setTimeout: (fn, ms) => { const id = ++seq; timers.set(id, { at: t + (Number(ms) || 0), fn }); return id; },
    clearTimeout: id => { timers.delete(id); },
    async advance(ms) {
      const until = t + ms;
      for (;;) {
        const due = [...timers.entries()].filter(([, v]) => v.at <= until).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        timers.delete(due[0]); t = due[1].at; due[1].fn(); await flush();
      }
      t = until; await flush();
    }
  };
  class FakeDate extends Date { static now() { return t; } }
  const state = { status: o.status || { configured: true, linkSaved: true, linked: true, accountId: 'acct', balanceUsd: 1, purchaseUrl: 'https://account.test/account', historyIncluded: true, history: [] } };
  const body = { querySelector: selector => selector === '#credits-store' || (selector === '#credits-store .credits-watch' && host.html.includes('credits-watch')) ? host : null };
  const context = vm.createContext({ U: { bus: { on: (name, fn) => { heard[name] = fn; } } }, open: { settings: body }, console, Promise, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout, setInterval, clearInterval, Date: FakeDate, Math, isFinite,
    ArmConfirm, esc: s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;'), fmtUsd: n => '$' + Number(n).toFixed(2),
    sfx() {}, openExternal: url => { opened.push(url); }, scheduleSettingsRepaint: () => { told.repaint++; },
    notify: (text, tone) => { said.push([text, tone]); },
    ModelDock: { reflect: () => { told.dock++; } }, KeyCTA: { refresh: () => { told.cta++; } },
    tauriInvoke: () => o.native || null,
    H: () => ({ refreshCreditsConfigured: async () => {} }),
    refreshCreditsProvider: async () => { told.provider++; },
    Harness: { api: {
      get: async route => { calls.push(route); const r = o.get ? await o.get(route, state) : state.status; if (r instanceof Error) throw r; return r; },
      post: async route => { calls.push(route); return o.post ? o.post(route) : { ok: true, j: { ok: true, unlinked: true } }; }
    } }, document: { body: { contains: () => true } }
  });
  // ArmConfirm's own timers ride the real clock; the STORE's ride the test's
  vm.runInContext(source.slice(readStart, readEnd) + source.slice(start, end) + // (a build without the watch reads as "not watching", so this file fails there on its assertions, not on a missing name)
    '\nthis.store = { wireCredits, forgetCreditsReads, topupWatching: typeof topupWatching === "function" ? topupWatching : () => false };', context);
  return { heard, host, calls, opened, said, told, state, clock, context,
    paint: async () => { await context.store.wireCredits(body); await flush(); },
    fresh: async () => { context.store.forgetCreditsReads(); await context.store.wireCredits(body); await flush(); },
    watching: () => context.store.topupWatching(),
    click: async id => { const b = host.querySelector(id); assert.ok(b, 'the card has ' + id); b.click(); await flush(); },
    reads: () => calls.filter(c => c.startsWith('/api/credits')).length };
}
// the account's own history names the payment; a run that gives back what it held, or a correction, is a `credit` row with no such label
const paid = (s, balanceUsd, usd) => { s.state.status = Object.assign({}, s.state.status, { balanceUsd, history: [{ ts: 1_000_500, kind: 'credit', label: 'topup', usd: usd || 20 }].concat(s.state.status.history || []) }); };
const row = (html, label) => { const m = new RegExp('<span class="dim">' + label + '</span><b[^>]*>([^<]*)</b>').exec(html); return m ? m[1] : null; };

(async () => {
  // ---- 1. a top-up shows by itself ----
  {
    const s = fixture();
    await s.paint();
    assert.equal(row(s.host.html, 'BALANCE'), '$1.00', 'the STORE shows the balance it read');
    assert.equal(s.watching(), false, 'nothing is watched before anyone leaves to pay');
    assert.doesNotMatch(s.host.html, /watching your balance/);
    await s.click('#credits-buy');
    assert.deepEqual(s.opened, ['https://account.test/account'], 'ADD CREDITS opens the account page in the browser');
    assert.equal(s.watching(), true, 'and the station starts watching its balance');
    assert.match(s.host.html, /watching your balance/, 'the card says it is watching');
    const before = s.reads();
    await s.clock.advance(5000);
    assert.equal(s.reads(), before + 1, 'a fresh read after 5 s');
    assert.ok(s.calls[s.calls.length - 1] === '/api/credits?history=0', 'through the summary read (the sidecar re-reads the cloud on each)');
    assert.equal(s.said.length, 0, 'an unchanged balance announces nothing');
    await s.clock.advance(20000);
    assert.equal(s.reads(), before + 5, 'and every 5 s while nothing changed');
    assert.equal(s.watching(), true);
    paid(s, 21);   // the payment landed on the account
    await s.clock.advance(5000);
    assert.deepEqual(s.said, [['✓ credits added — your balance is now $21.00', 'good']], 'the new balance is announced, once');
    assert.equal(s.watching(), false, 'the watch ends when the balance has changed');
    assert.ok(s.told.provider >= 1 && s.told.dock >= 1 && s.told.cta >= 1 && s.told.repaint >= 1, 'the provider card, the model dock, the key prompt and SETTINGS are all told: ' + JSON.stringify(s.told));
    assert.equal(row(s.host.html, 'BALANCE'), '$21.00', 'the displayed STORE updates without a manual refresh');
    assert.doesNotMatch(s.host.html, /watching your balance/);
    const settled = s.reads();
    await s.clock.advance(60000);
    assert.equal(s.reads(), settled, 'no read after the watch ended');
  }
  // a run that spends while the person is paying used to end the watch, and the payment then never showed (0.17 review, item 17)
  {
    const s = fixture();
    await s.paint(); await s.click('#credits-buy');
    s.state.status = Object.assign({}, s.state.status, { balanceUsd: 0.9 });
    await s.clock.advance(5000);
    assert.equal(s.said.length, 0, 'a lower balance is not announced as a top-up');
    assert.equal(s.watching(), true, 'and the payment is still waited for');
    paid(s, 20.9);
    await s.clock.advance(5000);
    assert.deepEqual(s.said, [['✓ credits added — your balance is now $20.90', 'good']], 'the payment is announced when it lands');
    assert.equal(row(s.host.html, 'BALANCE'), '$20.90', 'and the card shows it');
    assert.equal(s.watching(), false);
  }
  // a higher balance is not a payment: a finished run gives back what it held, a correction is a cent up (independent read, 12-23)
  {
    const s = fixture();
    Object.assign(s.state.status, { balanceUsd: 10, history: [{ ts: 999_990, kind: 'credit', label: 'topup', usd: 5 }] }); await s.paint();   // an earlier payment, on the card already
     await s.click('#credits-buy');
    for (const usd of [5, 9.9, 9.91]) { s.state.status = Object.assign({}, s.state.status, { balanceUsd: usd, history: [{ ts: 1_000_200, kind: 'credit', usd: 4.9 }].concat(s.state.status.history) }); await s.clock.advance(5000); }
    assert.deepEqual(s.said, [], 'what a run gives back is never announced as credits added');
    assert.equal(s.watching(), true, 'and the payment is still waited for');
    assert.equal(row(s.host.html, 'BALANCE'), '$9.91', 'the card follows the balance up');
    // credits that are no payment (a price change, a referral, a correction) were read, and the card and the model dock went on with the old number
    { const g = fixture(); await g.paint(); await g.click('#credits-buy'); const before = Object.assign({}, g.told);
      g.state.status = Object.assign({}, g.state.status, { balanceUsd: 16, history: [{ ts: 1_000_500, kind: 'credit', label: 'price change credit', usd: 15 }] }); await g.clock.advance(5000);
      assert.equal(row(g.host.html, 'BALANCE'), '$16.00', 'money that came another way shows on the card'); assert.deepEqual(g.said, [], 'and is not called a payment');
      assert.ok(g.told.provider > before.provider && g.told.dock > before.dock && g.told.cta > before.cta && g.told.repaint > before.repaint, 'every balance surface is told: ' + JSON.stringify(g.told)); assert.equal(g.watching(), true); }
    paid(s, 29.91); await s.clock.advance(5000);
    assert.deepEqual(s.said, [['✓ credits added — your balance is now $29.91', 'good']], 'the payment is, once');
    // a payment smaller than what runs spent meanwhile: the balance fell, and the payment is announced all the same
    const down = fixture(); down.state.status.balanceUsd = 6; await down.paint(); await down.click('#credits-buy');
    paid(down, 5, 5); await down.clock.advance(5000);
    assert.deepEqual(down.said, [['✓ credits added — your balance is now $5.00', 'good']], 'a payment under a falling balance is announced');
    // no history to read: only the number is known, so only the number is said, and the watch goes on
    const blind = fixture(); Object.assign(blind.state.status, { historyIncluded: false }); await blind.paint(); await blind.click('#credits-buy');
    blind.state.status = Object.assign({}, blind.state.status, { balanceUsd: 21 }); await blind.clock.advance(5000);
    assert.deepEqual(blind.said, [['your credit balance is now $21.00', '']], 'with no history nothing is called a payment');
    assert.equal(blind.watching(), true); assert.equal(row(blind.host.html, 'BALANCE'), '$21.00', 'and the card shows the number that was said'); assert.match(blind.host.html, /watching your balance/);
    blind.state.status = Object.assign({}, blind.state.status, { historyIncluded: true }); paid(blind, 22); await blind.clock.advance(5000);
    assert.equal(blind.said.length, 2); assert.equal(blind.watching(), false, 'a payment that shows later ends it');
    // a payment that came by itself (an auto-reload, a renewal) is told, and the one they left to make is still waited for
    const auto = fixture(); await auto.paint(); await auto.click('#credits-buy');
    auto.state.status = Object.assign({}, auto.state.status, { balanceUsd: 6, history: [{ ts: 1_000_400, kind: 'credit', label: 'autoreload', usd: 5 }].concat(auto.state.status.history || []) }); await auto.clock.advance(5000);
    assert.deepEqual([auto.said.length, auto.watching(), row(auto.host.html, 'BALANCE')], [1, true, '$6.00'], 'an auto-reload is told and shown, and does not end the watch');
    await auto.clock.advance(10000); assert.equal(auto.said.length, 1, 'once');
    paid(auto, 26); await auto.clock.advance(5000);
    assert.deepEqual([auto.said.length, auto.said[1], auto.watching()], [2, ['✓ credits added — your balance is now $26.00', 'good'], false], 'their own payment is told too, and ends it');
    // the card could not read the balance: the first number this watch sees may already hold the payment
    const late = fixture({ status: { configured: true, linkSaved: true, linked: true, balanceUsd: null, purchaseUrl: 'https://account.test/account', historyIncluded: false, history: [] } });
    await late.paint(); await late.click('#credits-buy');
    late.state.status = Object.assign({}, late.state.status, { historyIncluded: true }); paid(late, 20); await late.clock.advance(5000);
    assert.deepEqual(late.said, [['✓ credits added — your balance is now $20.00', 'good']]);
  }
  // "out of credits, $0.00 left" while a card read a minute ago still said $30.90: the alert makes every surface read again
  {
    const s = fixture();
    await s.paint();
    const before = Object.assign({}, s.told);
    assert.equal(typeof s.heard['credits.low'], 'function', 'the low credit alert is heard');
    s.heard['credits.low']({ balanceUsd: 0, exhausted: true }); await flush();
    assert.ok(s.told.provider > before.provider && s.told.dock > before.dock && s.told.cta > before.cta && s.told.repaint > before.repaint, 'every balance surface is told: ' + JSON.stringify(s.told));
    const n = s.reads(); await s.paint();
    assert.equal(s.reads(), n + 1, 'and the card asks the station again instead of keeping its last answer');
  }
  // MANAGE PLAN leaves for the browser the same way
  {
    const s = fixture({ status: { configured: true, linkSaved: true, linked: true, balanceUsd: 3, purchaseUrl: 'https://account.test/account', manageUrl: 'https://account.test/manage', subscription: { tier: 20, status: 'active' }, history: [] } });
    await s.paint(); await s.click('#credits-manage');
    assert.deepEqual(s.opened, ['https://account.test/manage']);
    assert.equal(s.watching(), true, 'a plan change is watched too');
  }
  // trouble is not an answer: a failed read, and a read with no balance, keep the watch going
  {
    let mode = 'ok';
    const s = fixture({ get: (route, state) => mode === 'throw' ? new Error('http 502') : mode === 'nobalance' ? Object.assign({}, state.status, { balanceUsd: null, reachable: false }) : state.status });
    await s.paint(); await s.click('#credits-buy');
    mode = 'throw'; await s.clock.advance(10000);
    mode = 'nobalance'; await s.clock.advance(10000);
    assert.equal(s.watching(), true, 'an outage does not end the watch');
    assert.equal(s.said.length, 0, 'and announces nothing');
    mode = 'ok'; paid(s, 11, 10);
    await s.clock.advance(5000);
    assert.deepEqual(s.said, [['✓ credits added — your balance is now $11.00', 'good']], 'the payment is still seen when the cloud answers again');
  }
  // it ends by itself, and at once when the station is no longer linked
  {
    const s = fixture();
    await s.paint(); await s.click('#credits-buy');
    await s.clock.advance(15 * 60 * 1000 + 6000);
    assert.equal(s.watching(), false, 'the watch runs out after 15 minutes');
    assert.doesNotMatch(s.host.html, /watching your balance/, 'the watch message clears when it expires');
    const done = s.reads();
    await s.clock.advance(60000);
    assert.equal(s.reads(), done, 'and reads nothing afterwards');
    assert.equal(s.said.length, 0);
    const gone = fixture();
    await gone.paint(); await gone.click('#credits-buy');
    gone.state.status = { configured: false };
    await gone.clock.advance(5000);
    assert.equal(gone.watching(), false, 'a station that is no longer linked has no balance to watch');
  }

  // ---- 2. REFRESH tells every surface ----
  {
    const s = fixture();
    await s.paint();
    s.state.status = Object.assign({}, s.state.status, { balanceUsd: 9 });
    await s.click('#credits-refresh');
    assert.equal(row(s.host.html, 'BALANCE'), '$9.00', 'REFRESH re-reads the STORE');
    assert.ok(s.told.provider >= 1 && s.told.dock >= 1 && s.told.cta >= 1, 'and the provider card, the model dock and the key prompt: ' + JSON.stringify(s.told));
  }

  // A failed read cannot prove there has never been a charge.
  {
    const s = fixture();
    Object.assign(s.state.status, { historyIncluded: false, reachable: false });
    await s.paint();
    assert.equal(row(s.host.html, 'BALANCE'), '$1.00');
    assert.match(s.host.html, /could not load credit activity.*REFRESH/i);
    assert.doesNotMatch(s.host.html, /No credit activity yet|balance shown may be stale/i);
    Object.assign(s.state.status, { historyIncluded: true, reachable: true });
    await s.click('#credits-refresh');
    assert.match(s.host.html, /No credit activity yet/);
    assert.doesNotMatch(s.host.html, /could not load credit activity/i);
  }

  // ---- 3. AVAILABLE NOW: only from a hold the cloud reported ----
  {
    const base = { configured: true, linkSaved: true, linked: true, balanceUsd: 5, purchaseUrl: 'https://account.test/account', history: [] };
    const held = fixture({ status: Object.assign({}, base, { heldUsd: 4.2, availableUsd: 0.8 }) });
    await held.paint();
    assert.equal(row(held.host.html, 'BALANCE'), '$5.00');
    assert.equal(row(held.host.html, 'AVAILABLE NOW'), '$0.80', 'what a new run can spend');
    assert.match(held.host.html, /\$4\.20 is held by calls that are still open/, 'and why the rest is not available');
    for (const extra of [{}, { heldUsd: 0, availableUsd: 5 }, { heldUsd: null, availableUsd: null }]) {
      const none = fixture({ status: Object.assign({}, base, extra) });
      await none.paint();
      assert.equal(row(none.host.html, 'AVAILABLE NOW'), null, 'no hold reported, no line: ' + JSON.stringify(extra));
      assert.doesNotMatch(none.host.html, /held by calls/);
    }
  }

  // ---- 4. UNLINK is never out of reach ----
  {
    // the shell's keychain clear never answers
    const s = fixture({ native: () => new Promise(() => {}) });
    await s.paint();
    const u = s.host.querySelector('#credits-unlink'); assert.ok(u, 'the balance card offers UNLINK');
    u.click(); u.click(); await flush();
    assert.match(s.host.html, /Unlinking this station/, 'the card says it is unlinking');
    await s.clock.advance(12500);
    assert.match(s.host.html, /Could not clear the saved account credential/, 'past the limit the clear counts as failed, and the card says so');
    assert.ok(s.host.querySelector('#credits-unlink'), 'and UNLINK is offered again (v0.15.4: "Unlinking this station…" for good)');
    assert.ok(!s.calls.includes('/api/credits/unlink'), 'the station half was not run on an unproven keychain clear');
  }
  {
    // the status answered "not configured" but a link is still saved, and the linking options would not load.
    // The station says not-configured as a 404 WITH a body (sidecar handleCredits), and the page's reader throws on a 404
    // carrying that body as .j (harness.js requestJson): the fixture answers the same way, never as a 200 (11-23: the
    // first version fed a 200 here and passed while the real page dropped the body, so UNLINK never appeared)
    const notConfigured = body => Object.assign(new Error('http 404'), { status: 404, code: 'http_404', j: body });
    const s = fixture({ get: route => route.startsWith('/api/credits/linkable') ? new Error('http 502') : notConfigured({ configured: false, linkSaved: true }) });
    await s.paint();
    assert.match(s.host.html, /Could not check your account connection/);
    assert.ok(s.host.querySelector('#credits-unlink'), 'a station that still holds a link can sign out from this card');
    const cloudSaysNo = fixture({ get: route => route.startsWith('/api/credits/linkable') ? { available: false, cloud: true } : notConfigured({ configured: false, linkSaved: true }) });
    await cloudSaysNo.paint();
    assert.ok(cloudSaysNo.host.querySelector('#credits-unlink'), 'the same when the linking options answered "not available"');
    const noLink = fixture({ get: route => route.startsWith('/api/credits/linkable') ? new Error('http 502') : notConfigured({ configured: false }) });
    await noLink.paint();
    assert.equal(noLink.host.querySelector('#credits-unlink'), null, 'a station with no link is offered no UNLINK');
    const bare404 = fixture({ get: route => route.startsWith('/api/credits/linkable') ? new Error('http 502') : new Error('http 404') });
    await bare404.paint();
    assert.equal(bare404.host.querySelector('#credits-unlink'), null, 'a 404 with no body reads as no link, as before');
  }

  console.log('credits-topup-shows.test: OK');
})().catch(e => { console.error(e); process.exitCode = 1; });
