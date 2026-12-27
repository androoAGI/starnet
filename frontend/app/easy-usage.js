/* STARNET — easy-usage.js : SETTINGS › USAGE, the stats screen (2026-12-07, the easy-StarNet pass; kit: easypanel.js).

   Andrew 12-07: "spending limits should probably be usage, and I think adding a legit usage heatmap would be cool, treat
   it more like a gamified stats screen".

   The tab opens on what happened: a row of score tiles and a calendar of the last 20 weeks, one square per day, brighter
   the more that day was used. The limits are the SPENDING LIMITS card under it (same rows, same ids, same wiring).

   LEGIT means every square is a read of the spend ledger: GET /api/usage/days folds the ledger's own rows per calendar
   day (runs, recorded dollars, tokens), the same rows SPENT TODAY and LIFETIME read. A day with no row is an empty square.
   When the ledger cannot vouch for itself the route says known:false and this draws NO calendar: an unknown history is
   never shown as a quiet one. The scores are plain counts of those same days, and nothing here unlocks anything.

     model(payload, weeks)   pure: the calendar (columns of 7 days, Sunday first, today in the last column) + the scores.
     mount(host)             fetches the route and draws into host; safe to call again (it redraws). */
'use strict';
const EasyUsage = (() => {
  const esc = s => (typeof U !== 'undefined' ? U : require('../js/util.js')).esc(s);
  const WEEKS = 20;
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const METRICS = [
    { id: 'runs', label: 'RUNS', word: 'runs' },
    { id: 'usd', label: 'SPEND', word: 'spent' },
    { id: 'tokens', label: 'TOKENS', word: 'tokens' }
  ];
  let metric = 'runs';   // which figure colours the squares; remembered while the page lives

  const pad = n => (n < 10 ? '0' : '') + n;
  const keyOf = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  const dateOf = key => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(key || '')); return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null; };
  const niceDay = key => { const d = dateOf(key); return d ? MONTHS[d.getMonth()] + ' ' + d.getDate() : ''; };
  const money = v => { v = Number(v) || 0; return v <= 0 ? '$0.00' : v < 0.01 ? 'under $0.01' : '$' + v.toFixed(2); };
  const count = v => { v = Math.round(Number(v) || 0); return v >= 1e6 ? (v / 1e6).toFixed(1) + 'M' : v >= 1e4 ? Math.round(v / 1e3) + 'k' : v >= 1e3 ? (v / 1e3).toFixed(1) + 'k' : String(v); };
  const plural = (n, w) => n + ' ' + w + (n === 1 ? '' : 's');

  /* The calendar and the scores, from the route's answer. Pure: no clock of its own (today is the route's `today`). */
  function model(payload, weeks) {
    const today = dateOf(payload && payload.today);
    if (!payload || payload.known !== true || !Array.isArray(payload.days) || !today) return null;
    weeks = Math.max(4, Math.min(53, weeks | 0 || WEEKS));
    const by = {};
    for (const d of payload.days) if (d && typeof d.day === 'string') by[d.day] = { runs: Math.max(0, Number(d.runs) || 0), usd: Math.max(0, Number(d.usd) || 0), tokens: Math.max(0, Number(d.tokens) || 0) };
    // the last column is the week holding today; the first square is the Sunday `weeks` columns back
    const start = new Date(today.getFullYear(), today.getMonth(), today.getDate() - today.getDay() - (weeks - 1) * 7);
    const cols = [], months = [];
    const max = { runs: 0, usd: 0, tokens: 0 };
    let active = 0, best = null;
    const tot = { runs: 0, usd: 0, tokens: 0 };
    for (let w = 0; w < weeks; w++) {
      const col = [];
      for (let i = 0; i < 7; i++) {
        const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + w * 7 + i);
        const key = keyOf(d), future = d > today;
        const v = (!future && by[key]) || { runs: 0, usd: 0, tokens: 0 };
        if (!future) {
          for (const k of ['runs', 'usd', 'tokens']) { tot[k] += v[k]; if (v[k] > max[k]) max[k] = v[k]; }
          if (v.runs > 0) { active++; if (!best || v.runs > best.runs) best = { day: key, runs: v.runs }; }
        }
        col.push({ day: key, future, runs: v.runs, usd: v.usd, tokens: v.tokens });
        if (i === 0 && (w === 0 || d.getDate() <= 7)) { const name = MONTHS[d.getMonth()]; const last = months[months.length - 1]; if (!last || last.name !== name) { if (last && w - last.col < 3) months.pop(); months.push({ col: w, name }); } }   // a sliver of a month at the left edge gives its label up to the next one
      }
      cols.push(col);
    }
    // DAY STREAK: days in a row with a run, counted back from today; a quiet today does not break yesterday's streak yet
    // (it reads as far back as the route answered, which is the same span the calendar shows)
    let streak = 0;
    for (let i = 0; i < weeks * 7 + 7; i++) {
      const v = by[keyOf(new Date(today.getFullYear(), today.getMonth(), today.getDate() - i))];
      if (v && v.runs > 0) streak++; else if (i > 0) break;
    }
    return { weeks, cols, months, max, totals: tot, activeDays: active, days: weeks * 7 - (6 - today.getDay()), best, streak, today: keyOf(today) };
  }
  // 0 = nothing that day, 1..4 = how it compares with the busiest day on screen (a day with any use is never 0)
  const levelOf = (v, max) => (v > 0 && max > 0 ? Math.max(1, Math.min(4, Math.ceil((v / max) * 4))) : 0);
  // a day can have use and no run: background work (memory upkeep and the like) is booked to the day but is not a run
  const tipOf = c => niceDay(c.day) + ' · ' + (c.runs ? plural(c.runs, 'run') + ' · ' + money(c.usd) + ' · ' + count(c.tokens) + ' tokens'
    : (c.usd > 0 || c.tokens > 0) ? 'no runs · background work · ' + money(c.usd) + ' · ' + count(c.tokens) + ' tokens' : 'no runs');
  /* Why the calendar is hidden, in words that are true for the cause. `open` is how many unknown charges the page lists
     above (interrupted runs, unpriced evaluations, damaged record lines: each has a SETTLE there); with none listed the
     record itself could not be read or saved, and the line at the top of the page says what to do. */
  const unknownWords = open => (open > 0
    ? 'Your usage calendar is hidden until ' + (open === 1 ? 'the unknown charge listed on this page is settled: its real cost is' : 'the ' + open + ' unknown charges listed on this page are settled: their real cost is') + ' not known yet.'
    : open === 0 ? 'Your usage calendar is hidden because your spend record could not be read or saved in full, so its totals are not known. The line at the top of this page says what to do.'
    : 'Your usage calendar is hidden because your spend history is not fully known right now.');

  function html(m) {
    const tile = (k, v, sub) => '<span class="bg-stat"><span class="bg-stat-k">' + esc(k) + '</span><b>' + esc(v) + '</b>' + (sub ? '<span class="dim">' + esc(sub) + '</span>' : '') + '</span>';
    const which = METRICS.find(x => x.id === metric) || METRICS[0];
    let cells = '';
    for (const col of m.cols) for (const c of col) {
      cells += c.future ? '<span class="uh-cell uh-future" aria-hidden="true"></span>'
        : '<span class="uh-cell uh-l' + levelOf(c[which.id], m.max[which.id]) + (c.day === m.today ? ' uh-today' : '') + '" data-tip="' + esc(tipOf(c)) + '"></span>';
    }
    const months = m.months.map(x => '<span style="grid-column:' + (x.col + 1) + '">' + esc(x.name) + '</span>').join('');
    const total = which.id === 'usd' ? money(m.totals.usd) + ' spent' : which.id === 'tokens' ? count(m.totals.tokens) + ' tokens' : plural(m.totals.runs, 'run');
    return '<div class="bg-stats uh-scores">' +
        tile('STREAK', plural(m.streak, 'day'), 'in a row') +
        tile('ACTIVE', plural(m.activeDays, 'day'), 'of ' + m.days) +
        tile('BEST DAY', m.best ? plural(m.best.runs, 'run') : 'none yet', m.best ? niceDay(m.best.day) : 'run a job') +
      '</div>' +
      '<div class="uh-card">' +
        '<div class="uh-top"><span class="uh-title">LAST ' + m.weeks + ' WEEKS · ' + esc(total) + '</span>' +
          '<span class="uh-pick" role="group" aria-label="what the squares show">' + METRICS.map(x => '<button type="button" class="bb xs' + (x.id === which.id ? ' active' : '') + '" data-uh="' + x.id + '" aria-pressed="' + (x.id === which.id) + '">' + x.label + '</button>').join('') + '</span></div>' +
        '<div class="uh-months" style="grid-template-columns:repeat(' + m.weeks + ',1fr)">' + months + '</div>' +
        '<div class="uh-grid" style="grid-template-columns:repeat(' + m.weeks + ',1fr)" role="img" aria-label="' + esc('Usage calendar: ' + m.activeDays + ' active days in the last ' + m.days + ', ' + total) + '">' + cells + '</div>' +
        '<div class="uh-key"><span>less</span><span class="uh-cell uh-l0"></span><span class="uh-cell uh-l1"></span><span class="uh-cell uh-l2"></span><span class="uh-cell uh-l3"></span><span class="uh-cell uh-l4"></span><span>more</span></div>' +
      '</div>';
  }

  function draw(host, payload) {
    const m = model(payload, WEEKS);
    host._usage = payload;
    if (!m) {
      // the ledger cannot vouch for its history (the route says why above this, in the unsettled list): say so, draw nothing
      host.innerHTML = '<p class="mc-hint uh-unknown">' + esc(payload && payload.known === false
        ? unknownWords(typeof host._open === 'number' ? host._open : null)
        : 'Usage history is unavailable right now.') + '</p>';
      return null;
    }
    const held = typeof document !== 'undefined' && document.activeElement, key = held && held.getAttribute && host.contains && host.contains(held) ? held.getAttribute('data-uh') : null;
    host.innerHTML = html(m);
    host.querySelectorAll('[data-uh]').forEach(b => b.addEventListener('click', () => { metric = b.getAttribute('data-uh'); draw(host, host._usage); }));
    if (key) Array.from(host.querySelectorAll('[data-uh]')).find(b => b.getAttribute('data-uh') === key)?.focus({ preventScroll: true });
    return m;
  }
  // `quiet` = a run ended while the page was open: a read that fails then leaves the calendar that is there
  function mount(host, quiet) {
    if (!host || typeof Harness === 'undefined' || !Harness.api) return null;
    if (!host._usage) host.innerHTML = '<p class="mc-hint dim">reading usage…</p>';
    // only the NEWEST read of a board may draw: the page reads again with every spend read, so two reads can overlap (a
    // refresh and a SETTLE), and an older answer that lands late must not replace the newer calendar or blank it
    const seq = host._readSeq = (host._readSeq || 0) + 1;
    const newest = fn => v => (host._readSeq === seq ? fn(v) : null);
    return Harness.api.get('/api/usage/days?days=' + (WEEKS * 7)).then(newest(p => draw(host, p))).catch(newest(() => (quiet && host._usage ? null : draw(host, null))));
  }
  /* SAVED LIMITS THAT COULD NOT BE READ (12-24; /api/budget/status capsLost): the page says it, and NEEDS YOU holds it until limits are saved
     again. Asked when the page starts and at every read of USAGE. -> whether they are lost. */
  const LOST = 'Your saved spending limits could not be read';
  const LOST_PAGE = LOST + '. The limits below are the built-in ones, and a chat goes on with them. Paid workflows, and all paid work that starts by itself (schedules, goals, away work, triggers), wait until you set your limits again, or press RESET TO DEFAULTS to keep these.';
  function limitsLost(st) {
    const lost = !!(st && st.capsLost === true), ui = typeof StationUI !== 'undefined' ? StationUI : null;
    if (lost && ui && ui.notify && !(ui.waitingNotifKeys && ui.waitingNotifKeys('limits-lost').length)) ui.notify(LOST + '. Set them again in SETTINGS › USAGE. Until then, paid workflows and all paid work that starts by itself wait. A chat goes on.', 'warn', undefined, { kind: 'needs', key: 'limits-lost', go: { term: 'settings', section: 'budget' } });
    else if (st && !lost && ui && ui.settleNotifs) ui.settleNotifs('limits-lost');
    return lost;
  }
  return { limitsLost, LOST_PAGE, model, mount, draw, levelOf, tipOf, unknownWords, WEEKS };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = EasyUsage;
