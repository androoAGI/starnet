/* node test/service-says-at-card.test.js — A SERVICE ANSWERS ON ITS OWN CARD (0.17.0, walked by hand).
   CONNECT, SERVICES: a sign-in or + ADD that failed said so in one line under the whole list, some 700 pixels below the edge of the window:
   the person pressed and saw nothing happen. The words stand on the card whose key was pressed, over a repaint too, until its next press. */
'use strict';
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm'), A = require('./_assert.js');
const { page } = require('./helpers/page-dom.js');
const src = fs.readFileSync(path.join(__dirname, '../frontend/app/windows/connectors.js'), 'utf8'), css = fs.readFileSync(path.join(__dirname, '../frontend/css/service-rows.css'), 'utf8');

const CARDS = ['exa', 'notion'].map(id => '<div class="cc-card" data-id="' + id + '"><div class="cc-acts"><button data-cc-act="add" data-id="' + id + '">+ ADD</button></div></div>').join('');
(async () => {
  const p = page('<div id="cc-list">' + CARDS + '</div><div id="cc-msg" class="msg"></div>'), document = p.document || p;
  const list = document.querySelector('#cc-list'), foot = document.querySelector('#cc-msg'); let answer = null; const shown = [];
  const said = id => { const line = document.querySelector('.cc-card[data-id="' + id + '"] .cc-said'); return line ? line.textContent : ''; };
  const ctx = vm.createContext({ window: {}, document, ccListEl: list, ccMsgEl: foot, ccEntry: id => ({ id, name: id === 'exa' ? 'Exa' : 'Notion', url: 'https://x.example', authType: 'oauth' }), sfx() {}, notify() {}, CONNECT_WAIT: {}, refresh() {},
    ccRefresh() { list.innerHTML = CARDS; if (ctx.rig.paint) for (const id of ctx.rig.said.keys()) ctx.rig.paint(id); }, ccPending: new Set(), ccAttempts: new Map(), ccPendingWin: new Map(), ccTimers: new Map(), ccResetSignBtn() {}, stopCcPoll() {}, body: {}, H: {}, AbortController, setInterval, clearInterval,
    esc: String, openSignIn: async () => ({ opened: false, where: 'browser' }), Harness: { api: { post: async () => { if (answer instanceof Error) throw answer; return answer; }, why: r => String(r.j.error) } } });
  const between = (a, b) => src.includes(a) ? src.slice(src.indexOf(a), src.indexOf(b)) : 'const ccSaid = null, ccSayPaint = null;\n';
  vm.runInContext(A.fnBody(src, 'function connectWhy(') + '\n' + between('const ccSaid = new Map();', '    let ccCache = [];') + A.fnBody(src, 'async function ccInstall(') + '\n' + A.fnBody(src, 'async function ccSignIn(') + '\n' + A.fnBody(src, 'function ccCancelSignIn(')
    + '\nthis.rig = { said: ccSaid, paint: ccSayPaint, add: ccInstall, sign: ccSignIn, cancel: ccCancelSignIn };', ctx);

  // the station's own answer for a saved service that does not connect (routes/connectors-spotify.js): 200 {ok:false, saved:true}
  const saved = why => ({ ok: false, status: 200, j: { ok: false, saved: true, connected: false, status: { state: 'error', detail: why }, error: 'saved, but not connected — ' + why } });
  answer = saved('the key was refused'); await ctx.rig.add('exa'); A.eq(said('exa'), '✕ saved, but not connected — the key was refused', 'what the service itself answered stays as it is');
  answer = saved('connector request failed: fetch failed [ENETUNREACH]'); await ctx.rig.add('exa');
  A.eq([said('exa'), said('notion'), foot.textContent], ['✕ Exa could not be reached. Check your internet connection, then press RELOAD in CONNECTED.', '', ''], 'a failed + ADD is said on its card, after the list was read again too');
  answer = { ok: false, status: 502, j: { error: 'no internet' } }; await ctx.rig.sign('notion');
  A.eq([said('notion'), foot.textContent], ['✕ no internet', ''], 'a failed sign-in as well'); A.ok(/could not be reached/.test(said('exa')), 'and each card keeps its own words');
  answer = { ok: false, status: 502, j: { error: 'protected-resource metadata failed: fetch failed' } }; await ctx.rig.sign('notion');
  A.eq(said('notion'), '✕ Notion could not be reached. Check your internet connection, then try the sign-in again.', 'and says it plainly when nothing was reached');
  ctx.rig.cancel('notion'); A.ok(/^sign-in for Notion cancelled/.test(said('notion')), 'a cancelled one says so there');
  answer = { ok: true, status: 200, j: { status: { state: 'up', toolCount: 3 } } }; await ctx.rig.add('exa');
  A.ok(/^✓ Exa connected/.test(said('exa')) && document.querySelector('.cc-card[data-id="exa"] .cc-said').classList.contains('ok'), 'the next press replaces them, in the colour of a success');
  answer = { ok: false, status: 502, j: { error: 'gone' } }; await ctx.rig.add('nocard'); A.eq(foot.textContent, '✕ gone', 'a service without a card still answers under the list');
  A.ok(/act === 'reload'\) \{\s+if \(!ccPending\.has\(id\)\) \{ rowMsgs\.delete\(id\); ccSaid\.delete\(id\); ccSayPaint\(id\); \}/.test(src) && /if \(startRowSignIn\(id\)\) \{ ccSaid\.delete\(id\); ccSayPaint\(id\);/.test(src), 'RELOAD and RE-SIGN-IN on its row retire what the card said before');
  ctx.rig.said.delete('notion'); ctx.rig.paint('notion'); A.eq(said('notion'), '', 'and a retired line is gone from the card');
  A.ok(/#cc-list \.cc-card > \.cc-said \{[^}]*grid-column: 1 \/ -1/.test(css), 'the line has the whole width of the card');
  // 12-25: with GitHub's token field open the API KEY filter showed no GitHub at all: the filtered-out first card still hid the second
  A.ok(css.includes('.cc-service > .cc-card:first-child:not([hidden], .con-miss):has(.cc-key-open) + .cc-card { display: none; }'), 'only a first card that is on screen may hide the one under it');
  A.report('service-says-at-card');
})().catch(e => { console.log('FAIL: threw ' + (e && e.stack || e)); process.exit(1); });
