/* AwayWords — the words on the "while you were away" card for an agent's build (Andrew 12-09: the old card was "very
   hideous outdated looking": uppercase section heads, a ▸ list wall, a raw chat quote as its headline reason).

   lead(m)    -> the ONE plain line the card leads with: the manifest's "ready" line (the agent writes it), else the
                 summary's first sentence (a manifest from before that field), else ''.
   goal(m)    -> { k: 'Toward your goal: ', v: '<label>' } for the goal the build serves (the night focus the sidecar
                 stamped as m.goal: recorded data, never prose), or null when the build had none.
   checks(m)  -> the "things to check" the agent left (m.notVerified), whitespace-folded and capped at 200 chars each.
   verLine(m, n) -> { text, cls } the honest test line from the manifest ONLY (n = the number of checks):
                 recorded commands -> "Tested: N of M checks passed"; a plan -> "A plan: nothing is built from it yet";
                 a runnable build with no recorded command -> "No test recorded" (never "tested", never "failed");
                 a document -> just the checks count. text '' = draw nothing. */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.AwayWords = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const fold = (s) => String(s || '').replace(/\s+/g, ' ').trim();
  const GOAL_WORDS = { goal: 'Toward your goal', northstar: 'Toward your goal', quest: 'Toward your quest', project: 'For your project', thread: 'Picks up', workflow: 'For work you keep repeating' };

  function firstSentence(t) {
    const mm = /^(.{12,220}?[.!?])(\s|$)/.exec(t);
    if (mm) return mm[1];
    if (t.length <= 200) return t;
    const cut = t.lastIndexOf(' ', 200);
    return t.slice(0, cut > 80 ? cut : 200).trim() + '…';
  }
  function lead(m) {
    const summaryFull = fold(m && m.summary);
    return fold(m && m.ready) || (summaryFull ? firstSentence(summaryFull) : '');
  }
  function goal(m) {
    const g = (m && m.goal && fold(m.goal.label)) ? m.goal : null;
    return g ? { k: (GOAL_WORDS[g.kind] || 'For') + ': ', v: fold(g.label) } : null;
  }
  function checks(m) {
    return (Array.isArray(m && m.notVerified) ? m.notVerified : []).filter(Boolean)
      .map(s => { const t = fold(s); return t.length > 200 ? t.slice(0, 200) + '…' : t; }).filter(Boolean);
  }
  function verLine(m, n) {
    const vcmds = (m.verified && Array.isArray(m.verified.commands)) ? m.verified.commands.filter(c => c && c.cmd) : null;
    // "no test recorded" exists for an untested TOOL: on a document it reads as a failure report
    const runnable = !(m.planOnly === true || m.kind === 'doc' || m.kind === 'draft');
    const tail = n ? (n + ' thing' + (n > 1 ? 's' : '') + ' to check below') : '';
    const plus = tail ? ' · ' + tail : '';
    if (vcmds && vcmds.length) {
      const passed = vcmds.filter(c => Number(c.exit) === 0).length;
      return { text: 'Tested: ' + passed + ' of ' + vcmds.length + ' check' + (vcmds.length > 1 ? 's' : '') + ' passed' + plus, cls: passed === vcmds.length ? 'ok' : 'dim' };
    }
    if (m.planOnly === true) return { text: 'A plan: nothing is built from it yet' + plus, cls: 'dim' };
    if (runnable) return { text: 'No test recorded' + plus, cls: 'dim' };
    return { text: tail ? tail.charAt(0).toUpperCase() + tail.slice(1) : '', cls: 'dim' };
  }

  return { lead, goal, checks, verLine, firstSentence };
});
