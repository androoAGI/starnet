'use strict';
/* SETTINGS › USAGE, the stats screen (easy-usage.js, ledger.byDay, GET /api/usage/days; 2026-12-07). Andrew: "spending
   limits should probably be usage, and I think adding a legit usage heatmap would be cool, treat it more like a gamified
   stats screen", and "Remote should show up in channels".

   Pins, without a browser:
     - LEGIT: the calendar's days are the spend ledger's own rows folded per day (dollars by the metered rule every cap reads,
       runs by the runCount rule, tokens from every row); an unknown ledger answers NO days and the page draws NO calendar;
     - the calendar model: Sunday-first columns ending on today's week, future squares never coloured, a day with any use
       never drawn empty, the streak counted back from today without a quiet today breaking it;
     - the tab is USAGE, the limits are the SPENDING LIMITS card inside it with the same four inputs;
     - CONNECT › CHANNELS lists the phone remote as a door to SETTINGS › REMOTE (never a second pairing form). */
const fs = require('fs'), path = require('path');
const A = require('./_assert.js');
const { readSidecarSource } = require('./helpers/source');
const read = p => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
global.U = { esc: s => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;') };
const EasyUsage = require('../frontend/app/easy-usage.js');
const { makeLedger } = require('../sidecar/ledger.js');

/* ---------- the ledger's per-day fold ---------- */
{
  const DAY = 86400000, T0 = Date.UTC(2026, 10, 30, 12);   // a fixed noon, so a UTC day key never straddles midnight
  const key = ts => new Date(ts).toISOString().slice(0, 10);
  const rows = [];
  const L = makeLedger({ io: { readAll: () => rows.slice(), append: r => rows.push(r) }, clock: { now: () => T0 } });
  L.record({ runId: 'r1', agentId: 'a', turns: 1, usd: 0.25, tokens: 1000, ts: T0 });
  L.record({ runId: 'r2', agentId: 'a', turns: 1, usd: 0.5, tokens: 2000, ts: T0 + 1000 });
  L.record({ runId: 'r3', agentId: 'b', turns: 1, usd: 9, tokens: 4000, unmetered: true, ts: T0 + DAY });        // a sign-in run: work, no dollars
  L.record({ runId: 'r3', agentId: 'b', turns: 0, usd: 0.01, tokens: 300, aux: 'reflect', ts: T0 + DAY });       // housekeeping beside a run
  L.record({ runId: 'r0', agentId: 'a', turns: 1, usd: 4, tokens: 50, ts: T0 - 10 * DAY });                      // before the window
  const days = L.byDay(T0 - DAY, key);
  A.eq(days.map(d => d.day), [key(T0), key(T0 + DAY)], 'byDay: one entry per day that has a row, oldest first, nothing before `since`');
  A.ok(Math.abs(days[0].usd - 0.75) < 1e-9 && days[0].runs === 2 && days[0].tokens === 3000, 'byDay: a metered day sums its dollars, runs and tokens: ' + JSON.stringify(days[0]));
  A.ok(Math.abs(days[1].usd - 0.01) < 1e-9 && days[1].runs === 1 && days[1].tokens === 4300, 'byDay: an unmetered run adds a run and tokens but no dollars; an aux row adds spend and tokens but is never a run: ' + JSON.stringify(days[1]));
  A.ok(Math.abs(days.reduce((s, d) => s + d.usd, 0) - L.usdSince(T0 - DAY)) < 1e-9, 'byDay dollars are the same figure usdSince reads (the rule every cap uses)');
  A.eq(L.byDay(0, null), [], 'byDay with no day-key function answers nothing (the caller owns the clock)');
}

/* ---------- the route ---------- */
{
  A.ok(/\nconst usageDays = require\('\.\/usage-days\.js'\)\.makeUsageDays\(\{ ledger, now: \(\) => Date\.now\(\) \}\);\n/.test(readSidecarSource()) && /\{ m: 'GET', qsplit: '\/api\/usage\/days', h: usageDays\.handle \}/.test(readSidecarSource()),
    'GET /api/usage/days is routed (read-only) over the one spend ledger');
  const { makeUsageDays, dayKey, windowStart, spanOf } = require('../sidecar/usage-days.js');
  const NOW = new Date(2026, 11, 2, 15, 30).getTime();   // local wall time: the day key is the Commander's calendar day
  A.eq([dayKey(NOW), dayKey(windowStart(NOW, 7)), new Date(windowStart(NOW, 7)).getHours()], ['2026-12-02', '2026-11-26', 0], 'a span of 7 is today and the six days before it, from midnight');
  A.eq([spanOf(null), spanOf('3'), spanOf('9999'), spanOf('140'), spanOf('x')], [182, 7, 371, 140, 182], 'the span is bounded');
  const seen = [];
  const led = health => ({ health: () => health, byDay: (ts, keyOf) => { seen.push(ts); return [{ day: keyOf(NOW), usd: 1, runs: 2, tokens: 3 }]; } });
  const ok = makeUsageDays({ ledger: led({ complete: true, durable: true }), now: () => NOW }).read('14');
  A.ok(ok.known === true && ok.today === '2026-12-02' && ok.from === '2026-11-19' && ok.span === 14 && ok.days.length === 1 && seen[0] === windowStart(NOW, 14), 'a healthy ledger answers its days from the window start: ' + JSON.stringify(ok));
  for (const bad of [{ complete: false, durable: true }, { complete: true, durable: false }]) {
    const r = makeUsageDays({ ledger: led(bad), now: () => NOW }).read(null);
    A.ok(r.known === false && r.days === null, 'a ledger that cannot vouch for itself answers NO days (the rule SPENT TODAY uses): ' + JSON.stringify(bad));
  }
  A.eq(seen.length, 1, 'an unknown ledger is not even folded');
}

/* ---------- the calendar model ---------- */
{
  // 2026-12-02 is a Wednesday
  const P = { known: true, today: '2026-12-02', days: [
    { day: '2026-11-28', runs: 3, usd: 0.3, tokens: 9000 }, { day: '2026-11-30', runs: 1, usd: 0, tokens: 100 },
    { day: '2026-12-01', runs: 8, usd: 1.2, tokens: 50000 }, { day: '2026-12-05', runs: 99, usd: 99, tokens: 99 } ] };
  const m = EasyUsage.model(P, 4);
  A.eq([m.cols.length, m.cols[0].length], [4, 7], 'the calendar is weeks of seven days');
  A.eq([m.cols[0][0].day, m.cols[3][0].day, m.cols[3][3].day], ['2026-11-08', '2026-11-29', '2026-12-02'], 'columns start on Sunday and the last column holds today');
  A.ok(m.cols[3].slice(4).every(c => c.future) && m.cols[3].slice(0, 4).every(c => !c.future), 'days after today are future squares');
  A.eq(m.cols[3][6].runs, 0, 'a row dated after today is never drawn');
  A.eq([m.totals.runs, m.activeDays, m.best.day, m.best.runs, m.max.runs], [12, 3, '2026-12-01', 8, 8], 'the scores are plain counts of the days on screen');
  A.eq(m.days, 25, 'ACTIVE is out of the days on screen up to today (never the future squares)');
  A.eq(m.streak, 2, 'the streak counts back from today; a quiet today does not break yesterday’s run of days');
  A.eq(EasyUsage.model(Object.assign({}, P, { days: P.days.concat([{ day: '2026-12-02', runs: 1, usd: 0, tokens: 1 }]) }), 4).streak, 3, 'a run today extends the streak');
  A.eq(EasyUsage.model({ known: true, today: '2026-12-02', days: [] }, 4).streak, 0, 'no runs: no streak');
  A.eq([EasyUsage.levelOf(0, 8), EasyUsage.levelOf(1, 80), EasyUsage.levelOf(4, 8), EasyUsage.levelOf(8, 8), EasyUsage.levelOf(5, 0)], [0, 1, 2, 4, 0], 'a day with any use is never drawn empty; the busiest day is the brightest');
  A.eq(EasyUsage.model({ known: false, today: '2026-12-02', days: null }, 4), null, 'an unknown ledger gives no model');
  A.eq(EasyUsage.model({ known: true, today: 'nonsense', days: [] }, 4), null, 'a bad answer gives no model');
  // drawn: unknown history says why and draws no square
  const host = { innerHTML: '', querySelectorAll: () => [] };
  A.eq(EasyUsage.draw(host, { known: false, days: null }), null, 'draw: unknown history returns no model');
  A.ok(/Your usage calendar is hidden/.test(host.innerHTML) && !/uh-cell/.test(host.innerHTML), 'unknown history is never drawn as a quiet calendar');
  // WHY it is hidden is said truthfully for the cause (2026-12-07: it used to blame "the interrupted run on this page" for a
  // damaged or unreadable record too). The page tells the board how many unknown charges it lists (host._open).
  A.ok(/spend history is not fully known right now/.test(host.innerHTML) && !/interrupted|settled/.test(host.innerHTML), 'before the page has said what it lists, no cause is claimed');
  host._open = 1; EasyUsage.draw(host, { known: false, days: null });
  A.ok(/hidden until the unknown charge listed on this page is settled: its real cost is not known yet\./.test(host.innerHTML), 'one listed charge: settle it');
  host._open = 3; EasyUsage.draw(host, { known: false, days: null });
  A.ok(/hidden until the 3 unknown charges listed on this page are settled: their real cost is not known yet\./.test(host.innerHTML), 'several listed charges: settle them');
  host._open = 0; EasyUsage.draw(host, { known: false, days: null });
  A.ok(/could not be read or saved in full/.test(host.innerHTML) && !/settled/.test(host.innerHTML), 'nothing to settle (an unreadable record, a failed save): never told to settle a run that is not there');
  delete host._open;
  // a day of background work only (no run) is lit in SPEND / TOKENS: its tip gives the amount, never a bare "no runs"
  A.eq(EasyUsage.tipOf({ day: '2026-12-01', runs: 0, usd: 0.12, tokens: 3400 }), 'Dec 1 · no runs · background work · $0.12 · 3.4k tokens', 'tip: background work only');
  A.eq(EasyUsage.tipOf({ day: '2026-12-01', runs: 0, usd: 0, tokens: 0 }), 'Dec 1 · no runs', 'tip: a quiet day');
  A.eq(EasyUsage.tipOf({ day: '2026-12-01', runs: 2, usd: 0.5, tokens: 1200 }), 'Dec 1 · 2 runs · $0.50 · 1.2k tokens', 'tip: a day with runs');
  EasyUsage.draw(host, P);
  A.ok((host.innerHTML.match(/class="uh-cell uh-l/g) || []).length === 140 - 3 + 5 && /uh-today/.test(host.innerHTML), 'draw: one square per day up to today (plus the five-square key)');
  A.ok(/data-tip="Dec 1 · 8 runs · \$1\.20 · 50k tokens"/.test(host.innerHTML) && /data-tip="Nov 29 · no runs"/.test(host.innerHTML) && !/ title="/.test(host.innerHTML), 'each square names its day and figures in the station tooltip, never a native title');
  A.ok(/STREAK/.test(host.innerHTML) && /ACTIVE/.test(host.innerHTML) && /BEST DAY/.test(host.innerHTML) && /data-uh="runs"[^>]*aria-pressed="true"/.test(host.innerHTML), 'three score tiles and the RUNS / SPEND / TOKENS picker');
}

/* ---------- wiring ---------- */
{
  const ui = read('frontend/app/stationui.js'), html = read('frontend/index.html'), css = read('frontend/css/easy-usage.css');
  A.ok(html.indexOf('app/easypanel.js') < html.indexOf('app/easy-usage.js') && html.indexOf('app/easy-usage.js') < html.indexOf('app/stationui.js') && html.includes('css/easy-usage.css'), 'the page loads easy-usage after the kit and before the station UI');
  A.ok(/\{ id: 'budget', label: 'USAGE', search: '[^']*', glyph: '\$'/.test(ui), 'the SETTINGS tab is USAGE (its id stays budget, so every saved link still lands)');
  A.ok(/<h4 class="ms-h ez-main">Usage<\/h4>/.test(ui) && /<div id="usage-board"><\/div>/.test(ui) && ui.indexOf('id="usage-board"') < ui.indexOf('<h4 class="ms-h">Spending limits <span class="dim">· USD</span></h4>'), 'the stats are the main menu; the limits are the card under them');
  A.ok(/<h4 class="ms-h">Spending limits <span class="dim">· USD<\/span><\/h4><div class="mc-form" id="budget-form">/.test(ui), 'the SPENDING LIMITS card holds the limits form');
  // the board is read again with EVERY spend read (a settled run un-hides it at once; it used to stay hidden until SETTINGS was reopened)
  A.ok(/const readUsage = \(open, quiet\) => \{\s*if \(!usageBoard \|\| typeof EasyUsage === 'undefined'\) return;\s*if \(open != null\) usageBoard\._open = open;\s*EasyUsage\.mount\(usageBoard, quiet\);\s*\};/.test(ui), 'one reader for the board');
  A.ok(/paintUnsettled\(st\);\s*paintPools\(st\);\s*readUsage\(Array\.isArray\(st\.unsettled\) \? st\.unsettled\.length : 0\);/.test(ui), 'every paint of the spend read reads the board again, and says how many unknown charges the page lists');
  A.ok(/spendEl\.textContent = 'The station did not answer\. StarNet asks again by itself\.'; readUsage\(\); \}\);/.test(ui), 'a failed spend read still asks for the board (and claims no cause)');
  // SETTLE / COUNT AS / RESUME sit in the open top of the pane; their answer line sits there too, never inside the closed SPENDING LIMITS card
  A.ok(ui.indexOf('id="budget-pools"') < ui.indexOf('id="budget-act-msg" class="msg"') && ui.indexOf('id="budget-act-msg" class="msg"') < ui.indexOf('<h4 class="ms-h">Spending limits <span class="dim">· USD</span></h4>'),
    'the answer line of the top buttons is in the open top group');
  {
    const a = ui.indexOf("const unsettledEl = body.querySelector('#budget-unsettled');"), b = ui.indexOf('const refresh = () => { const n = ++spendRead;');
    const region = ui.slice(a, b);
    A.ok(a > 0 && b > a && (region.match(/setActMsg\(/g) || []).length === 9 && !/[^A-Za-z]setMsg\(/.test(region), 'every SETTLE and RESUME message goes to that line (none to the line inside the card)');
  }
  A.ok(/if \(t && actMsgEl\.scrollIntoView\) \{ try \{ actMsgEl\.scrollIntoView\(\{ block: 'nearest' \}\); \}/.test(ui), 'in a short window the answer line is brought into view when it speaks');
  // the FIELD MANUAL's "OPEN SPENDING LIMITS" lands with that card open (it used to open USAGE with the card still closed)
  {
    const play = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'app', 'easy-play.js'), 'utf8');
    A.ok(play.includes("{ go: 'settings-spending', label: 'OPEN SPENDING LIMITS', reveal: 'bg-perRun' }"), 'the manual row names the card it means');
    A.ok(/data-ez-reveal="' \+ esc\(d\.reveal\) \+ '"/.test(play) && /const rv = door\.dataset\.ezReveal;\s*if \(rv && typeof EasyPanel !== 'undefined' && EasyPanel\.reveal\) setTimeout\(\(\) => \{ try \{ EasyPanel\.reveal\(document\.getElementById\(rv\)\); \}/.test(play),
      'a door that names a card opens it once the place is open');
  }
  A.ok(require('../frontend/app/easypanel.js').LINES['SPENDING LIMITS'], 'the limits card has its plain line');
  A.ok(/EasyPanel\.reveal\(document\.getElementById\('bg-perRun'\)\)/.test(read('frontend/app/chat.js')), 'the budget-stop door lands with the limits card open');
  A.ok(!/dashed|dotted/.test(css) && !/#[0-9a-fA-F]{3,8}\b/.test(css.replace(/#usage-board|#budget-spend/g, '')), 'theme tokens only: no dashed borders, no fixed colours');
  const msg = read('frontend/app/windows/messaging.js');
  A.ok(/id="ch-remote-door"/.test(msg) && /StationUI\.openTerm\('settings', 'remote'\)/.test(msg) && /querySelectorAll\('\.ch-sum-row\[data-ch\]'\)/.test(msg), 'CHANNELS lists the phone remote as a door to SETTINGS › REMOTE');
  A.ok(!/RemoteDevices\.mount/.test(msg), 'CHANNELS never mounts a second copy of the pairing controls');
}
// Only the NEWEST read may draw (2026-12-07). The page reads the board with every spend read, so a refresh and a SETTLE can
// overlap: an older answer that lands late used to overwrite the newer calendar (or blank it, when the older read failed).
(async () => {
  const waiting = [];
  const had = Object.prototype.hasOwnProperty.call(globalThis, 'Harness'), old = globalThis.Harness;
  globalThis.Harness = { api: { get: () => new Promise((res, rej) => waiting.push({ res, rej })) } };
  try {
    const mk = () => ({ innerHTML: '', querySelectorAll: () => [] });
    const ans = tag => ({ known: false, days: null, tag });
    const host = mk();
    const p1 = EasyUsage.mount(host), p2 = EasyUsage.mount(host);
    waiting[1].res(ans('newer')); await p2;
    A.eq(host._usage && host._usage.tag, 'newer', 'the newest read draws');
    waiting[0].res(ans('older')); await p1;
    A.eq(host._usage && host._usage.tag, 'newer', 'an older read that lands late never overwrites the newer one');
    const p3 = EasyUsage.mount(host), p4 = EasyUsage.mount(host);
    waiting[3].res(ans('newer2')); await p4;
    waiting[2].rej(new Error('late failure')); await p3;
    A.ok(host._usage && host._usage.tag === 'newer2' && /Your usage calendar is hidden/.test(host.innerHTML), 'nor does an older read that FAILS late blank it');
    const p5 = EasyUsage.mount(host);
    waiting[4].rej(new Error('down')); await p5;
    A.ok(/Usage history is unavailable right now/.test(host.innerHTML), 'the newest read failing still says so');
    // the order is kept per board: another board's read never cancels this one's
    const other = mk();
    const p6 = EasyUsage.mount(host), p7 = EasyUsage.mount(other);
    waiting[5].res(ans('mine')); waiting[6].res(ans('theirs')); await p6; await p7;
    A.ok(host._usage.tag === 'mine' && other._usage.tag === 'theirs', 'each board keeps its own order');
  } finally {
    if (had) globalThis.Harness = old; else delete globalThis.Harness;
  }
  A.report('easy-usage.test');
})();
