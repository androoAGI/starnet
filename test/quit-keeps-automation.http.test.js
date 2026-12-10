'use strict';
/* A QUIT IS NOT AN E-STOP (2026-12-10). Through v0.16.0 the desktop shell's Quit sent POST /api/halt before it asked the
   station to shut down (src-tauri drain_and_kill_sidecar). The halt is saved, so the next launch came up with routines,
   goal loops, the night shift and the coordinator all stopped until someone pressed RESUME AUTOMATION. The shell now sends
   only POST /api/lifecycle/quit. On a real sidecar this proves both halves:
     1. a quit alone saves no halt: after the restart nothing is halted, scheduling is still on and the timer really ticks;
     2. an E-STOP pressed BEFORE the quit still lasts across it (the Commander's stop is never lifted by a restart). */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { SidecarFixture } = require('./helpers/sidecar-fixture');

(async () => {
  const host = SidecarFixture.create({ env: { SKYNET_DEV: '1', SKYNET_CRON_TICK_MS: '300' } });
  const json = (m, p, b) => host.json(m, p, b);
  const readJson = name => { const f = path.join(host.workspace, name); return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : null; };
  const halted = async () => {
    const r = await json('GET', '/api/halt');
    assert.equal(r.status, 200);
    return Object.fromEntries(Object.entries(r.body.subsystems).map(([k, v]) => [k, v.halted]));
  };
  const quit = async () => {
    const exited = new Promise(r => host.child.once('exit', r));
    assert.equal((await host.deskJson('POST', '/api/lifecycle/quit')).status, 202, 'the station accepts the quit');
    await exited;
    await host.stop();
  };
  const NONE = { cron: false, nightshift: false, loops: false, overseer: false };
  const ALL = { cron: true, nightshift: true, loops: true, overseer: true };
  try {
    await host.start();
    await json('POST', '/api/cron/arm', { enabled: true });
    assert.deepEqual(await halted(), NONE);

    // 1. the quit the desktop shell now sends: no halt on disk, nothing halted after the restart
    await quit();
    const cronHalt = readJson('cron.halt.json'), loopsHalt = readJson('loops.halt.json');
    assert.ok(!cronHalt || cronHalt.halted !== true, 'a quit saves no routine halt');
    assert.ok(!loopsHalt || loopsHalt.halted !== true, 'a quit saves no goal-loop halt');
    await host.start();
    assert.deepEqual(await halted(), NONE, 'after a quit and a restart no part of automation is halted');
    assert.equal((await json('GET', '/api/cron')).body.enabled, true, 'scheduling is still on');
    await new Promise(r => setTimeout(r, 650));
    assert.ok((await json('GET', '/api/cron')).body.health.lastTickAt > 0, 'the scheduler really ticks again');

    // 2. an E-STOP pressed before the quit is the Commander's: it lasts across the quit and the restart
    await json('POST', '/api/halt', {});
    assert.deepEqual(await halted(), ALL);
    await quit();
    await host.start();
    assert.deepEqual(await halted(), ALL, 'an E-STOP still lasts across a quit');
    assert.equal((await json('POST', '/api/halt/resume', { confirm: true })).body.ok, true);
    assert.deepEqual(await halted(), NONE);
    console.log('PASS quit keeps automation: a quit saves no halt and scheduling ticks after the restart; an E-STOP lasts across a quit');
  } finally { await host.dispose(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
