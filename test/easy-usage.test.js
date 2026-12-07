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
  A.ok(/hidden until the interrupted run on this page is settled/.test(host.innerHTML) && !/uh-cell/.test(host.innerHTML), 'unknown history is never drawn as a quiet calendar');
  EasyUsage.draw(host, P);
  A.ok((host.innerHTML.match(/class="uh-cell uh-l/g) || []).length === 140 - 3 + 5 && /uh-today/.test(host.innerHTML), 'draw: one square per day up to today (plus the five-square key)');
  A.ok(/data-tip="Dec 1 · 8 runs · \$1\.20 · 50k tokens"/.test(host.innerHTML) && /data-tip="Nov 29 · no runs"/.test(host.innerHTML) && !/ title="/.test(host.innerHTML), 'each square names its day and figures in the station tooltip, never a native title');
  A.ok(/STREAK/.test(host.innerHTML) && /ACTIVE/.test(host.innerHTML) && /BEST DAY/.test(host.innerHTML) && /data-uh="runs"[^>]*aria-pressed="true"/.test(host.innerHTML), 'three score tiles and the RUNS / SPEND / TOKENS picker');
}

/* ---------- wiring ---------- */
{
  const ui = read('frontend/app/stationui.js'), html = read('frontend/index.html'), css = read('frontend/css/easy-usage.css');
  A.ok(html.indexOf('app/easypanel.js') < html.indexOf('app/easy-usage.js') && html.indexOf('app/easy-usage.js') < html.indexOf('app/stationui.js') && html.includes('css/easy-usage.css'), 'the page loads easy-usage after the kit and before the station UI');
  A.ok(/\{ id: 'budget', label: 'USAGE', glyph: '\$'/.test(ui), 'the SETTINGS tab is USAGE (its id stays budget, so every saved link still lands)');
  A.ok(/<h4 class="ms-h ez-main">Usage<\/h4>/.test(ui) && /<div id="usage-board"><\/div>/.test(ui) && ui.indexOf('id="usage-board"') < ui.indexOf('<h4 class="ms-h">Spending limits <span class="dim">· USD</span></h4>'), 'the stats are the main menu; the limits are the card under them');
  A.ok(/<h4 class="ms-h">Spending limits <span class="dim">· USD<\/span><\/h4><div class="mc-form" id="budget-form">/.test(ui), 'the SPENDING LIMITS card holds the limits form');
  A.ok(/refresh\(\); if \(typeof EasyUsage !== 'undefined'\) EasyUsage\.mount\(body\.querySelector\('#usage-board'\)\);/.test(ui), 'the board is mounted with the spend read');
  A.ok(require('../frontend/app/easypanel.js').LINES['SPENDING LIMITS'], 'the limits card has its plain line');
  A.ok(/EasyPanel\.reveal\(document\.getElementById\('bg-perRun'\)\)/.test(read('frontend/app/chat.js')), 'the budget-stop door lands with the limits card open');
  A.ok(!/dashed|dotted/.test(css) && !/#[0-9a-fA-F]{3,8}\b/.test(css.replace(/#usage-board|#budget-spend/g, '')), 'theme tokens only: no dashed borders, no fixed colours');
  const msg = read('frontend/app/windows/messaging.js');
  A.ok(/id="ch-remote-door"/.test(msg) && /StationUI\.openTerm\('settings', 'remote'\)/.test(msg) && /querySelectorAll\('\.ch-sum-row\[data-ch\]'\)/.test(msg), 'CHANNELS lists the phone remote as a door to SETTINGS › REMOTE');
  A.ok(!/RemoteDevices\.mount/.test(msg), 'CHANNELS never mounts a second copy of the pairing controls');
}
A.report('easy-usage.test');
