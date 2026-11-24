/* test/upgrade/judge.js — the UPGRADE GATE's verdicts, as pure functions (test/upgrade-gate.test.js drives them).

   One CHECK is one sentence about the station an owner would say ("its routine reads the outside file unattended"),
   observed twice from the same stored state: on the released version (FROM) and on the candidate (TO).

     HELD      true on the release, true on the candidate.
     BROKE     true on the release, FALSE on the candidate: the update takes it away. RED.
     REPAIRED  false on the release, true on the candidate: the candidate gives back something the release lacked.
     CARRIED   false on both: not this update's doing. Listed, never silently green, never red (the release users run
               already behaves this way; a decision about it belongs to its own change).
     ERROR     the check could not be observed on one side (the scenario threw, a check is missing). RED: a gate that
               ran nothing has proved nothing.

   The gate is GREEN only when no check is BROKE or ERROR and at least one check was observed. */
'use strict';

const VERDICTS = ['HELD', 'BROKE', 'REPAIRED', 'CARRIED', 'ERROR'];

function judgeCheck(from, to) {
  if (!from || !to || typeof from.ok !== 'boolean' || typeof to.ok !== 'boolean') return 'ERROR';
  if (from.ok && to.ok) return 'HELD';
  if (from.ok && !to.ok) return 'BROKE';
  if (!from.ok && to.ok) return 'REPAIRED';
  return 'CARRIED';
}

/* run: { id, title, error?, fromError?, toError?, from?: [check], to?: [check] }   check: { id, says, ok, detail }
   -> { id, title, rows: [{ id, says, verdict, from, to }] } */
function judgeScenario(run) {
  const rows = [];
  const failed = run.error || run.fromError || run.toError;
  const from = Array.isArray(run.from) ? run.from : [], to = Array.isArray(run.to) ? run.to : [];
  const ids = [];
  for (const c of from.concat(to)) if (c && c.id && !ids.includes(c.id)) ids.push(c.id);
  for (const id of ids) {
    const f = from.find(c => c && c.id === id) || null, t = to.find(c => c && c.id === id) || null;
    rows.push({ id, says: (f || t).says || id, verdict: judgeCheck(f, t), from: f ? { ok: f.ok, detail: f.detail || '' } : null, to: t ? { ok: t.ok, detail: t.detail || '' } : null });
  }
  if (failed || !ids.length) {
    const where = run.error ? 'seeding the state on the release' : run.fromError ? 'observing the release' : run.toError ? 'observing the candidate' : 'the scenario';
    rows.push({ id: 'could-not-run', says: where + ' did not complete', verdict: 'ERROR', from: null, to: null,
      error: String(run.error || run.fromError || run.toError || 'the scenario reported no checks') });
  }
  return { id: run.id, title: run.title || run.id, rows };
}

function summarize(scenarios) {
  const counts = { HELD: 0, BROKE: 0, REPAIRED: 0, CARRIED: 0, ERROR: 0 };
  const list = { BROKE: [], ERROR: [], CARRIED: [], REPAIRED: [] };
  for (const s of scenarios) for (const r of s.rows) {
    counts[r.verdict]++;
    if (list[r.verdict]) list[r.verdict].push(s.id + '/' + r.id);
  }
  const total = VERDICTS.reduce((n, v) => n + counts[v], 0);
  const green = total > 0 && counts.BROKE === 0 && counts.ERROR === 0 && (counts.HELD + counts.REPAIRED + counts.CARRIED) > 0;
  return { green, total, counts, broke: list.BROKE, errors: list.ERROR, carried: list.CARRIED, repaired: list.REPAIRED };
}

/* The LAST line of a gate run. release-preflight reads the receipt, people read this; like the test gates' summary it is
   the only line that says green, and it says so only when every scenario ran and nothing broke. */
function summaryLine(label, sum, from, to) {
  const pair = from + ' -> ' + to;
  if (sum.green) {
    return label + ': OK — ' + (sum.counts.HELD + sum.counts.REPAIRED) + ' check(s) hold across ' + pair
      + (sum.counts.REPAIRED ? ' (' + sum.counts.REPAIRED + ' repaired)' : '') + (sum.counts.CARRIED ? ', ' + sum.counts.CARRIED + ' already broken on the release' : '');
  }
  const parts = [];
  // worded without the letters o-k: a careless grep of a last line for "ok" must never match a red one
  if (sum.counts.BROKE) parts.push('the update breaks ' + sum.counts.BROKE + ' thing(s) an existing station does');
  if (sum.counts.ERROR) parts.push(sum.counts.ERROR + ' could not be observed');
  if (!sum.total) parts.push('nothing was observed');
  return label + ': RED — ' + parts.join(', ') + ' across ' + pair;
}

/* PROOF MODE: the gate pointed at a pair of RELEASES whose regressions are known must find every one of them.
   expected: ['scenario/check', ...] -> { ok, missed: [...], found: [...] } */
function proves(sum, expected) {
  const found = expected.filter(id => sum.broke.includes(id));
  const missed = expected.filter(id => !sum.broke.includes(id));
  return { ok: expected.length > 0 && missed.length === 0, found, missed };
}

module.exports = { VERDICTS, judgeCheck, judgeScenario, summarize, summaryLine, proves };
