/* RefitWords — the approval card's first line for a station refit (Andrew 12-08: a 36-edit refit's approval read as one
   paragraph-long line of every edit joined by "; ").

   headline(ops, list) -> "36 edits: 14 removals, 10 moves, 12 pieces placed." A short refit (up to 3 edits) names them; a
   longer one counts them by kind, most first, at most 5 kinds and the rest as "other edits". A weighty edit counts as what it
   BECAME (list[i].k, the kind StationBuilder's summary judges it by: "moves", "removals", …); any other edit by its op.
   list[i].t is the summary's own numbered text for edit i. StationBuilder.planRefit adds the heads-ups and the UNDO line. */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.RefitWords = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  // what an edit that changes nothing weighty is called on the card: [one, many]
  const NOUN = {
    room: ['new room', 'new rooms'], hall: ['new hallway', 'new hallways'], place: ['piece placed', 'pieces placed'], rename: ['rename', 'renames'],
    floor: ['repaint', 'repaints'], walls: ['repaint', 'repaints'], hull: ['repaint', 'repaints'], paint: ['repaint', 'repaints'], style: ['repaint', 'repaints'],
    rotate: ['turn', 'turns'], mirror: ['turn', 'turns'], belt: ['belt laid', 'belts laid'], connect: ['belt laid', 'belts laid'], label: ['label', 'labels'],
    stamp: ['line stamped', 'lines stamped']
  };
  // a weighty kind is named in the plural (StationBuilder's REFIT_WEIGHTY); these are the ones a trailing "s" does not make
  const ONE = { 'belts taken up': 'belt taken up', 'line copies': 'line copy', staffing: 'staffing' };

  function headline(ops, list) {
    const n = ops.length, edits = n + (n === 1 ? ' edit' : ' edits');
    if (n <= 3) return edits + ': ' + list.map(x => x.t.replace(/^\d+\. /, '')).join('; ') + '.';
    const counts = new Map();
    list.forEach((x, i) => {
      const op = String((ops[i] && ops[i].op) || '').toLowerCase().trim(), noun = NOUN[op];
      const many = x.k || (noun ? noun[1] : (op || 'other') + ' edits');
      const one = x.k ? (ONE[x.k] || x.k.replace(/s$/, '')) : (noun ? noun[0] : (op || 'other') + ' edit');
      const c = counts.get(many) || { n: 0, one }; c.n++; counts.set(many, c);
    });
    const kinds = [...counts.entries()].sort((a, b) => b[1].n - a[1].n);   // a stable sort: equal counts keep their order
    const rest = kinds.slice(5).reduce((s, [, c]) => s + c.n, 0);
    const named = kinds.slice(0, 5).map(([many, c]) => c.n + ' ' + (c.n === 1 ? c.one : many));
    return edits + ': ' + named.concat(rest ? [rest + (rest === 1 ? ' other edit' : ' other edits')] : []).join(', ') + '.';
  }

  return { headline };
});
