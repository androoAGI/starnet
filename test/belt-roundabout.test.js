/* test/belt-roundabout.test.js — A BELT NEVER TOURS THE STATION (0.17.0 floor hunt).

   The planner takes the shortest FREE way with no limit. With the short way shut by another line, two machines a few tiles
   apart got a belt of some 200 tiles through five rooms, laid without a word. Now a way that is long AND several times the
   straight distance is refused, in the preview and on the click alike, with the reason and what to do. Lanes the station lays
   again by itself (a moved machine) keep their belt whatever the length: refusing those would cut a working line. */
'use strict';
const A = require('./_assert.js');
const WM = require('../frontend/app/worldmodel.js');

// one long room, cut across by a wall of belts that is open only at its far end
function floor(wallTo) {
  const s = WM.create(); s.projectGeometry();
  s.addRoom({ kind: 'hab', rect: { x1: 30, y1: 0, x2: 74, y2: 60 } });
  const add = (t, x, y) => { const r = s.addProp({ t, x, y, w: 2, h: 2, block: true }); if (!r.ok) throw new Error(t + ' ' + r.msg); return r.id; };
  const I = add('intake', 44, 2), B = add('bay', 54, 2);
  for (let y = 0; y <= wallTo; y++) { const r = s.addProp({ t: 'crate', x: 50, y, w: 1, h: 1, block: true }); if (!r.ok) throw new Error('wall ' + y + ' ' + r.msg); }
  return { s, I, B };
}

{ // nothing in the way
  const { s, I, B } = floor(-1), pv = s.previewBelt(I, B);
  A.ok(pv.ok && pv.path.length < 14, 'clear floor: a short belt (' + (pv.path || []).length + ' tiles)');
}
{ // a detour of a sensible length is still laid
  const { s, I, B } = floor(9), pv = s.previewBelt(I, B);
  A.ok(pv.ok && pv.path.length > 14, 'a wall part of the way: it walks round it (' + (pv.path || []).length + ' tiles)');
  A.ok(s.connectBelt(I, B).ok, '…and the click lays it');
}
{ // the short way is shut: refused, said plainly, and nothing is laid
  const { s, I, B } = floor(56), pv = s.previewBelt(I, B);
  A.eq(pv.ok, false, 'the only way is a tour of the room: the preview refuses');
  A.eq(pv.error, 'ROUNDABOUT', '…for its length');
  A.ok(/tiles/.test(pv.msg) && /move a machine/i.test(pv.msg), '…and says what to do: ' + pv.msg);
  const r = s.connectBelt(I, B);
  A.ok(!r.ok && r.error === 'ROUNDABOUT', 'the click refuses the same way');
  A.eq(s.belts().length, 0, '…and lays no belt');
}
A.report('belt-roundabout.test');
