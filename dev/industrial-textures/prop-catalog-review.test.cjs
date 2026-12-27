'use strict';
const assert = require('node:assert/strict');
global.IndustrialTextures = { isRemaster: () => true, enabled: () => true, ready: Promise.resolve() };
const P = require('../../frontend/app/propsprites.js'), M = require('../../frontend/app/worldmodel.js');
const F = require('../../frontend/app/prop-catalog-fixture.js'), data = require('../../frontend/app/prop-catalog-data.js');
const expected = P.CATALOG.flatMap(s => P.facings(s.id).map(r => s.id + ':' + ['s', 'w', 'n', 'e'][r]));
assert.equal(data.catalogTypes, 523);   // + four room app displays, + the 64 space-room pieces painted for him (reactor, life support, airlock, helm, cargo, cryo, 2026-12-02) + the 149 painted work-room, galley and code-lab pieces of the station-beauty rounds (2026-11-30..12-01) + plugin_terminal (2026-09-29, wears the dispatch pylon art) + 36 station additions (2026-11-24) + 7 back-wall cabinets and a wall sconce + 6 reference-room pieces + 18 target-room pieces (2026-11-28) + 65 round-10 target-room pieces (2026-11-28) + 6 arcade and boardroom pieces (2026-11-29) + the brass floor lamp and two side-on garden benches (2026-11-30) + the monitor bank, weld bench and equipment case (2026-11-30)
assert.deepEqual(data.views.map(v => v.key).sort(), expected.sort());
assert.equal(new Set(data.views.map(v => v.key)).size, data.views.length);
assert.equal(data.supportedViews, 723);   // + four single-facing displays, - the desk north view, cut 2026-12-09 (its chair faced the backs of its own screens); + the space-room pieces' 91 views (55 standing, one each; 9 hung on the wall, four each like the viewport, 2026-12-02); + their 206 views (2026-11-30..12-01); + the monitor bank, weld bench and equipment case, one view each (2026-11-30); + the brass floor lamp and two side-on garden benches, one view each (2026-11-30); 28 new upright or tabletop pieces, one view each; 8 new deck pieces, four turns each; + the viewport hung flat (four turns, 2026-11-28) + 7 back-wall cabinets, one view each + a wall sconce, four turns + 4 reference-room pieces, one view each, and a vent and a deck light, four turns each + 15 target-room pieces, one view each, and 3 wall-hung ones, four turns each + 59 round-10 target-room pieces, one view each, and 2 rugs and 4 wall-hung boards, four turns each + 4 arcade machines, one view each, and 2 rugs, four turns each
assert.deepEqual(data.views.filter(v => v.image === null).map(v => v.id).sort(),
  ['app_display', 'app_display_small', 'app_display_stand', 'app_display_wide'], 'only app displays use the live screen renderer');
const starterShape = () => { const doc = M.defaultDoc(); delete doc.meta.createdAt; return JSON.stringify(doc); };
const initial = starterShape(), covered = new Set();
let rooms = 0, mounted = 0;
for (const category of ['', ...data.categories.map(c => c.id)]) {
  const count = F.page(data, { category }).pages;
  for (let page = 0; page < count; page++) {
    const selection = F.page(data, { category, page }), room = F.create(selection.entries, P, M);
    assert.deepEqual(room.violations, [], 'Room placements: ' + category + '/' + page);
    assert.equal(room.anchors.length, 3);
    assert.deepEqual(room.anchors.map(p => p.t), ['desk', 'chair', 'crate']);
    for (const { entry, prop } of room.subjects) {
      covered.add(entry.key);
      assert.deepEqual({ w: prop.w, h: prop.h }, P.footprintAt(prop.t, prop.r));
      if (!prop.r) assert.deepEqual({ w: prop.w, h: prop.h }, { w: P.spec(prop.t).w, h: P.spec(prop.t).h }, 'South footprint changed');
      if (entry.placement === 'wall') assert.equal(prop.y, 0);
      if (entry.placement === 'surface') {
        assert.equal(room.station.mountOf(prop), 'surface', entry.key);
        assert.ok(room.supports.some(h => h.id === room.station.surfaceHostOf(prop))); mounted++;
      }
    }
    // Every room is a disposable model; constructing it cannot mutate the starter document.
    assert.equal(starterShape(), initial); rooms++;
  }
}
assert.equal(covered.size, expected.length);
assert.ok(mounted > 0);
assert.equal(F.page(data, { search: 'no-such-prop' }).entries.length, 0);
assert.equal(F.page(data, { page: -99 }).index, 0);
assert.ok(F.select(data, { mount: 'wall' }).every(v => v.requiredMount === 'wall'));
assert.ok(F.select(data, { facing: 'e' }).every(v => v.r === 3));
assert.equal(F.select(data, { search: 'benchpress_r' }).length, 1);
assert.throws(() => F.create([{ id: 'crate', r: 2, footprint: { w: 2, h: 1 }, placement: 'floor', bounds: { y: 0 } }], P, M), /Unsupported facing/);
console.log(JSON.stringify({ types: data.catalogTypes, supportedDirections: covered.size, roomsChecked: rooms, mountedCases: mounted, savedState: 'untouched' }));
