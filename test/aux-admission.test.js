'use strict';
const assert = require('node:assert/strict');
const { makeAuxAdmission } = require('../sidecar/aux-admission.js');
const defer = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { resolve, promise }; };
(async () => {
  let used = 0, entered = 0, skipped = 0;
  const held = defer(), firstStarted = defer();
  const q = makeAuxAdmission({ gate: route => ({ applies: route !== 'local', blocked: route === 'claude' && used >= 100 }) });
  const a = q.schedule('claude', async () => { entered++; firstStarted.resolve(); await held.promise; used = 150; });
  await firstStarted.promise;
  const b = q.schedule('claude', async () => { entered++; }, () => { skipped++; });
  let other = false;
  await q.schedule('codex', async () => { other = true; });
  assert.equal(other, true, 'another subscription route progresses independently');
  assert.equal(entered, 1, 'same-route work waits for complete settlement');
  held.resolve();
  assert.deepEqual(await Promise.all([a, b]), [true, false]);
  assert.deepEqual([entered, skipped, used], [1, 1, 150], 'completed response is never cut; next pass rechecks usage');
  used = 0;
  await assert.rejects(q.schedule('claude', async () => { throw Error('provider failed'); }), /provider failed/);
  assert.equal(await q.schedule('claude', async () => { entered++; }), true, 'a failed pass cannot wedge the route');
  const local = defer();
  const l1 = q.schedule('local', () => local.promise);
  assert.equal(await q.schedule('local', async () => {}), true, 'exempt/off routes do not wait');
  local.resolve(); await l1;
  const changed = defer();
  const c1 = q.schedule('claude', () => changed.promise);
  const c2 = q.schedule('claude', async () => { entered++; });
  await Promise.resolve(); used = 100; changed.resolve();
  assert.deepEqual(await Promise.all([c1, c2]), [true, false], 'a changed limit is read at dispatch, not enqueue');
  // Execute the real quest tick with a held admission: changing the default must not spend on an unadmitted route,
  // and switching autonomy off while waiting must cancel the look before it stamps a cycle or calls a model.
  const { sidecarTopLevelFunction } = require('./helpers/source.js');
  // E-STOP (2026-12-10): the automatic look read no halt, so it kept making a paid call while everything else was stopped.
  // 'estop' = halted before the tick (nothing is even queued); 'estop-queued' = E-STOP pressed while the look waits its turn.
  for (const pause of [false, true, 'estop', 'estop-queued']) {
    let route = 'claude', enabled = true, halted = pause === 'estop', queued, admitted, called, stamps = 0;
    const names = ['processFaultQuiesced', 'process', 'questRefreshingNow', 'commanderPosture', 'stationLife', 'QuestRefresh',
      'questRefreshState', 'questRefreshOpenCount', 'questContextKey', 'governor', 'cronProviderFor', 'questRefreshCeilingNoted',
      'questRefreshNote', 'automaticAux', 'persistQuestRefresh', 'runQuestRefreshCycle', 'swallow', 'nightshift', 'nightshiftState', 'getProviderProfile'];
    const tick = new Function(...names, sidecarTopLevelFunction('questRefreshTick') + '; return questRefreshTick;')(
      false, { env: {} }, false, { summary: () => ({ enabled }) }, { station: () => ({}) },
      { decide: () => ({ fire: true, why: 'due' }), stampCycle: () => { stamps++; return {}; } }, {}, () => 0, () => 'ctx',
      { admit: () => null }, () => route, false, () => {},
      (r, kind, agent, run, work) => { admitted = r; queued = work; return Promise.resolve(); }, () => {},
      (why, r) => { called = r; }, () => () => {}, { isHalted: () => halted }, {}, require('../sidecar/providers/factory.js').getProviderProfile);
    tick();
    if (pause === 'estop') {
      assert.equal(queued, undefined, 'under E-STOP the automatic look is not even queued');
      assert.deepEqual([called, stamps], [undefined, 0], 'under E-STOP no model call and no cadence spent');
      continue;
    }
    route = 'codex'; if (pause === true) enabled = false; if (pause === 'estop-queued') halted = true;
    await queued();
    assert.equal(admitted, 'claude');
    assert.equal(called, pause ? undefined : 'claude', 'queued quest uses its admitted route and honors a later pause or E-STOP');
    assert.equal(stamps, pause ? 0 : 1, 'a paused or E-STOPped queued quest does not consume its cadence');
  }
  // …and a look already in flight is one of the station one-shots an E-STOP aborts.
  { const idx = require('./helpers/source.js').sidecarTopLevelFunction('runQuestRefreshCycle');
    assert.ok(/const ac = new AbortController\(\); stationOneShots\.add\(ac\);/.test(idx) && /clearTimeout\(timer\); stationOneShots\.delete\(ac\);/.test(idx), 'the cycle registers its abort with the E-STOP and takes it back when it ends'); }
  console.log('aux-admission: PASS (settlement, independent routes, failure release, exempt routes, live recheck)');
})().catch(e => { console.error(e); process.exitCode = 1; });
