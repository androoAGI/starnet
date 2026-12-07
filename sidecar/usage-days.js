/* sidecar/usage-days.js — GET /api/usage/days: the usage calendar behind SETTINGS > USAGE (2026-12-07).

   Every figure is the spend ledger's own rows folded per calendar day of THIS machine's clock (ledger.byDay): the same rows
   SPENT TODAY and LIFETIME read. ?days= says how far back (7..371, default 182). When the ledger cannot vouch for itself
   (an unreadable log, an unsettled run, a failed write) the answer is known:false and NO days: an unknown history is never
   drawn as a quiet one. Read-only. The clock is injected (now); a day is named in local time because the Commander reads it
   on a wall calendar. */
'use strict';

const pad = n => (n < 10 ? '0' : '') + n;
// a timestamp's calendar day on this machine, 'YYYY-MM-DD'
function dayKey(ts) { const d = new Date(ts); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
// the first instant of the day `span - 1` days before the day holding `now`
function windowStart(now, span) { const d = new Date(now); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - (span - 1)); return d.getTime(); }
function spanOf(v) { return Math.max(7, Math.min(371, Number(v) | 0 || 182)); }

function makeUsageDays(deps) {
  const { ledger, now } = deps;
  function read(spanParam) {
    const span = spanOf(spanParam), at = now(), start = windowStart(at, span);
    const accounting = ledger.health();
    const known = !!(accounting.complete && accounting.durable);
    return { known, now: at, today: dayKey(at), from: dayKey(start), span, days: known ? ledger.byDay(start, dayKey) : null };
  }
  function handle(req, res) {
    const u = new URL(req.url, 'http://127.0.0.1');
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(read(u.searchParams.get('days'))));
  }
  return { handle, read };
}

module.exports = { makeUsageDays, dayKey, windowStart, spanOf };
