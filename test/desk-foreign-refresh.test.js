/* node test/desk-foreign-refresh.test.js — #205, the desk half: a reply another device's run wrote into the conversation on
   screen is read in QUIETLY (chat.js refreshFromStation), never by a reload that moves the reader.

   Before this lane the phone run's end reloaded the open conversation through Chat.load: the view was pinned to the newest line
   under someone reading higher up, live chips and cards were dropped, and nothing was debounced. What this proves:
     · RemoteSessions hands the end of a phone run in the open conversation to Chat.refreshFromStation, never Chat.load, even
       while the page's own run is going (the refresh waits that out itself);
     · the refresh is debounced (a burst of ends = one read), waits while the conversation is busy, a load is still pinning,
       something live sits in the transcript, or focus is inside it; gives up after its bound; does nothing for a conversation
       that left the screen or a group chat; and reads with keepView;
     · the reader stays put: one up in history keeps their exact line and is shown the new-messages key, one at the bottom
       follows the new rows; the room is held before the rows are cleared (a model in which a short transcript DOES clamp the
       view proves the hold is what keeps it); the message box and its draft are never touched;
     · chat.js's paint holds before it clears and releases before its pin (both shipped trees). */
'use strict';
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const A = require('./_assert.js');

const ROOT = path.join(__dirname, '..');
const chatSrc = (tree) => fs.readFileSync(path.join(ROOT, tree, 'chat.js'), 'utf8');

(async () => {
  // ---- 1. RemoteSessions: the phone run's end goes to the quiet refresh -------------------------------------------------------
  {
    const sessions = new Map([['ws_desk', { id: 'ws_desk', title: 'Launch', agentId: 'forge', lastActiveAt: 1 }]]);
    const busy = new Map();
    const calls = [];
    const G = globalThis;
    const keep = {};
    for (const k of ['Workstreams', 'Channels', 'Chat', 'App', 'U', 'fetch']) keep[k] = G[k];
    G.Workstreams = { get: (id) => sessions.get(id) || null, adopt: () => null, activeId: () => 'ws_desk' };
    G.Channels = { isBusy: (id) => busy.has(id), begin: (id) => busy.set(id, { runId: null }), setStatus() {}, end: (id) => busy.delete(id), runIdOf: (id) => (busy.get(id) || {}).runId || null };
    G.Chat = { load: (ws) => calls.push(['load', ws.id]), refreshFromStation: (ws) => calls.push(['refresh', ws.id]) };
    G.App = { refreshRail() {}, persist() {} };
    G.U = { bus: { on() {} } };
    let recent = null;
    G.fetch = async () => ({ ok: true, json: async () => recent });
    delete require.cache[require.resolve('../frontend/app/remotesessions.js')];
    const { RemoteSessions } = require('../frontend/app/remotesessions.js');
    const I = RemoteSessions._internals;
    recent = { ok: true, runs: [{ runId: 'p1', agentId: 'forge', streamId: 'ws_desk', live: true, startedAt: 10 }] };
    await I.sync(false);
    recent = { ok: true, runs: [{ runId: 'p1', agentId: 'forge', streamId: 'ws_desk', live: false, startedAt: 10, endedAt: 20 }] };
    await I.sync(false);
    A.eq(calls, [['refresh', 'ws_desk']], 'a phone reply in the open conversation is read in quietly, never by Chat.load (which pinned the reader to the bottom)');
    // the page's own run is going in that conversation when the phone run ends: the refresh is still asked for (it waits itself)
    busy.set('ws_desk', { runId: 'desk-run' });
    recent = { ok: true, runs: [{ runId: 'p2', agentId: 'forge', streamId: 'ws_desk', live: false, startedAt: 30, endedAt: 40 }] };
    await I.sync(false);
    A.eq(calls, [['refresh', 'ws_desk'], ['refresh', 'ws_desk']], 'a phone reply that ends during the page\'s own run is not lost (the refresh waits for idle)');
    A.ok(busy.has('ws_desk'), 'and the page\'s own run keeps its busy state');
    for (const k of Object.keys(keep)) G[k] = keep[k];
  }

  // ---- 2. chat.js refreshFromStation, lifted by name and driven on a virtual clock ------------------------------------------------
  for (const tree of ['frontend/app']) {
    if (!fs.existsSync(path.join(ROOT, tree, 'chat.js'))) continue;
    const chat = chatSrc(tree);
    const consts = /\n  const FOREIGN_REFRESH_MS = [^\n]+\n  const foreignRefresh = new Map\(\);[^\n]*\n/.exec(chat);
    A.ok(!!consts, tree + ': the refresh timings and its per-session table are in chat.js');
    if (!consts) continue;
    const src = consts[0] + ['function refreshFromStation(', 'function deskChips(', 'function foreignRefreshBlocked(', 'function foreignRefreshNow(', 'function holdReader('].map(h => A.fnBody(chat, h)).join('\n')
      + '\nthis.api = { refreshFromStation, holdReader, FOREIGN_REFRESH_MS, FOREIGN_RETRY_MS, FOREIGN_WAIT_MS };';

    // a virtual clock
    let now = 1000;
    const timers = [];
    const setT = (fn, ms) => { const t = { at: now + ms, fn, live: true }; timers.push(t); return t; };
    const clearT = (t) => { if (t) t.live = false; };
    const advance = (ms) => { const end = now + ms; for (;;) { const due = timers.filter(t => t.live && t.at <= end).sort((a, b) => a.at - b.at)[0]; if (!due) break; now = due.at; due.live = false; due.fn(); } now = end; };

    /* the transcript: a scroller whose content can be cleared and redrawn. Like a browser, a layout read while it is SHORT clamps
       the offset (clampRead), and nothing later puts it back by itself. */
    const log = { contentH: 2000, clientHeight: 500, _top: 0, style: { paddingBottom: '' }, liveAsk: false,
      get scrollHeight() { return this.contentH + (parseFloat(this.style.paddingBottom) || 0); },
      get scrollTop() { return this._top; }, set scrollTop(v) { this._top = Math.max(0, Math.min(v, this.scrollHeight - this.clientHeight)); },
      clampRead() { this.scrollTop = this._top; },
      contains: (n) => !!(n && n.inLog), querySelector: (sel) => (sel === '[data-live-ask]' && log.liveAsk ? {} : null) };
    const input = { value: 'half-typed reply to the phone', inLog: false };
    const card = { inLog: true };
    const ws = { id: 'ws_desk', agentId: 'forge', conversationMode: 'direct' };
    const loads = [], pills = [];
    let busy = false, active = true, newRowsH = 300;
    const ctx = {
      Date: { now: () => now }, setTimeout: setT, clearTimeout: clearT, Promise,
      log, stick: false, historyPinPending: 0, historyPinSeq: 7, interview: null, activeTurnin: null, activeChoiceRows: new Set(),
      taskQuestionLive: () => false, restoreTaskQuestion: async () => {}, steady: { drop() {} }, document: { activeElement: input },
      Channels: { isBusy: () => busy }, Workstreams: { get: (id) => (id === ws.id ? ws : null) }, isActiveWs: (w) => active && w === ws,
      noteContinuity() {}, hideNewPill: () => pills.push('hide'), showNewPill: (n) => pills.push(n ? 'new' : 'latest'), refollow() {},
      // what reconcileServerHistory's paint does with a quiet read: hold, clear (a layout read while short), redraw taller, release
      loadServerHistory: (w, token, timeoutMs, opts) => {
        loads.push({ id: w.id, token, keepView: !!(opts && opts.keepView) });
        const held = opts && opts.keepView ? ctx.api.holdReader() : null;
        const was = log.contentH;
        log.contentH = 0; log.clampRead();
        log.contentH = was + newRowsH;
        if (held) held.release();
        return Promise.resolve(true);
      }
    };
    vm.createContext(ctx);
    vm.runInContext(src, ctx);
    const R = ctx.api;

    // debounced: a burst of ends is ONE read, FOREIGN_REFRESH_MS after the last, with keepView and the current pin token
    log._top = 600; ctx.stick = false;
    A.eq(R.refreshFromStation(ws), true, tree + ': a refresh is booked');
    advance(100); R.refreshFromStation(ws); advance(100); R.refreshFromStation(ws);
    advance(R.FOREIGN_REFRESH_MS - 1);
    A.eq(loads.length, 0, tree + ': nothing before the debounce settles');
    advance(1);
    A.eq(loads, [{ id: 'ws_desk', token: 7, keepView: true }], tree + ': one read for a burst of three ends, read quietly (keepView) under the current pin');
    // the reader up in history keeps their exact line; the key says new rows landed; the draft and the caret are untouched
    A.eq([log.scrollTop, ctx.stick, log.style.paddingBottom], [600, false, ''], tree + ': a reader up in history stays on their line (and the held room is given back)');
    A.eq(pills.slice(-1), ['new'], tree + ': and is told new messages landed below');
    A.eq([input.value, ctx.document.activeElement === input], ['half-typed reply to the phone', true], tree + ': the draft and the caret are never touched');

    // CONTROL: the same repaint without the hold clamps the reader (the model is real, so the hold is what keeps them)
    log._top = 600; log.contentH = 2000;
    ctx.loadServerHistory(ws, 7, 0, {});
    A.ok(log.scrollTop !== 600, tree + ': control: an unheld repaint moves the reader (' + log.scrollTop + ')');

    // a reader at the newest line follows the new rows
    log.contentH = 2000; log._top = 1500; ctx.stick = true; pills.length = 0;
    R.refreshFromStation(ws); advance(R.FOREIGN_REFRESH_MS);
    A.eq([log.scrollTop, ctx.stick, pills], [2300 - 500, true, ['hide']], tree + ': a reader at the bottom follows the reply onto the newest line');

    // waits while the conversation is busy (its own run streaming or being sent), then reads once idle
    loads.length = 0; busy = true;
    R.refreshFromStation(ws); advance(R.FOREIGN_REFRESH_MS + R.FOREIGN_RETRY_MS * 3);
    A.eq(loads.length, 0, tree + ': not while the page\'s own run streams');
    busy = false; advance(R.FOREIGN_RETRY_MS);
    A.eq(loads.length, 1, tree + ': read once the conversation is idle');

    // waits while a load is still pinning, while something live is in the transcript, while focus is inside it
    for (const [label, set, clear] of [
      ['a load still pinning', () => { ctx.historyPinPending = 7; }, () => { ctx.historyPinPending = 0; }],
      ['an approval card waiting', () => { log.liveAsk = true; }, () => { log.liveAsk = false; }],
      ['chips waiting for a pick', () => { ctx.activeChoiceRows.add({}); }, () => { ctx.activeChoiceRows.clear(); }],
      ['a task question open', () => { ctx.taskQuestionLive = () => true; }, () => { ctx.taskQuestionLive = () => false; }],
      ['focus on a key inside the transcript', () => { ctx.document.activeElement = card; }, () => { ctx.document.activeElement = input; }]
    ]) {
      loads.length = 0; set();
      R.refreshFromStation(ws); advance(R.FOREIGN_REFRESH_MS + R.FOREIGN_RETRY_MS * 2);
      A.eq(loads.length, 0, tree + ': waits while ' + label);
      clear(); advance(R.FOREIGN_RETRY_MS);
      A.eq(loads.length, 1, tree + ': then reads, once');
    }

    // the step a deskless agent owes is no question: it is put back after the read (test/second-window-reply.test.js)
    loads.length = 0; ctx.activeChoiceRows.add({ classList: { contains: c => c === 'comms-desk-prompt' } });
    R.refreshFromStation(ws); advance(R.FOREIGN_REFRESH_MS); ctx.activeChoiceRows.clear();
    A.eq(loads.length, 1, tree + ': PLACE ITS DESK does not hold the reply back');

    // gives up after its bound (the next open merges it)
    loads.length = 0; busy = true;
    R.refreshFromStation(ws); advance(R.FOREIGN_WAIT_MS + R.FOREIGN_RETRY_MS * 2);
    busy = false; advance(R.FOREIGN_RETRY_MS * 5);
    A.eq(loads.length, 0, tree + ': past FOREIGN_WAIT_MS it stops looking');
    const pending = timers.filter(t => t.live).length;
    A.eq(pending, 0, tree + ': and leaves no timer behind');

    // a conversation that left the screen, a group chat: nothing
    active = false; R.refreshFromStation(ws); advance(R.FOREIGN_REFRESH_MS * 2);
    A.eq(loads.length, 0, tree + ': a conversation no longer on screen is not read (its open merges)');
    active = true;
    A.eq(R.refreshFromStation({ id: 'g1', conversationMode: 'group' }), false, tree + ': a group chat is never refreshed this way');

    // ---- 3. the real paint: hold BEFORE the clear, release before the pin; loadServerHistory carries keepView ----
    const paint = /const paint = \(\) => \{[\s\S]*?\n    \};/.exec(chat);
    A.ok(!!paint && /const held = read\.keepView && typeof holdReader === 'function' \? holdReader\(\) : null;\n      if \(log\) log\.innerHTML = '';/.test(paint[0]), tree + ': paint holds the room before it clears the rows');
    A.ok(!!paint && /if \(held\) held\.release\(\);[^\n]*\n      pinLoadedHistoryAfterLayout\(loadToken\);/.test(paint[0]), tree + ': and gives it back before the pin');
    A.ok(/function loadServerHistory\(ws, loadToken, timeoutMs, opts\) \{[\s\S]{0,400}keepView: !!\(opts && opts\.keepView\)/.test(chat), tree + ': a read records whether it is quiet');
    A.ok(/ sealRows, sealSoon, refreshFromStation, contextRef,/.test(chat), tree + ': Chat exposes refreshFromStation');
  }

  A.report('desk foreign refresh');
})().catch((e) => { console.log('FAIL: threw ' + (e && e.stack || e)); process.exit(1); });
