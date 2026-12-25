'use strict';
/* node test/switch-damage.http.test.js: a damaged file never turns a switch round (12-24, found live: r6bad-2 and r6bad-3).

   An E-STOP was forgotten when cron.halt.json and loops.halt.json were cut off by a power cut: the backup held the save before it, "not
   stopped", so all schedules and goals ran again without a word. Scheduling that a person had turned OFF came back ON the same way, and was
   OFF again one start later. Real stations: what is set, damaged and read here is what a person sets, loses and reads. */
const A = require('./_assert.js');
const fs = require('node:fs'), path = require('node:path');
const { SidecarFixture } = require('./helpers/sidecar-fixture.js');

(async () => {
  const f = SidecarFixture.create({ entry: path.resolve(__dirname, '..', 'sidecar', 'index.js'), timeoutMs: 40000, env: { SKYNET_CRON_TICK_MS: '300', STARNET_QUEST_REFRESH_MS: '0', STARNET_REFLECT: '0' } });
  const ARMED = 'cron.armed.json', HALTS = ['cron.halt.json', 'loops.halt.json', 'nightshift.state.json', 'overseer.json'];
  const at = name => path.join(f.workspace, name), have = name => fs.existsSync(at(name));
  const read = async () => {
    const cron = (await f.json('GET', '/api/cron')).body, loops = (await f.json('GET', '/api/loops')).body, halt = (await f.json('GET', '/api/halt')).body, s = halt.subsystems;
    return { on: cron.enabled, onUnread: cron.switchUnread === true, stopped: [s.cron.halted, s.loops.halted, s.nightshift.halted, s.overseer.halted], unread: [s.cron.unread === true, s.loops.unread === true, s.nightshift.unread === true],
      page: [cron.halted, cron.haltUnread === true, loops.halted, loops.haltUnread === true], switchUnread: halt.switchUnread === true };
  };
  const cut = name => fs.writeFileSync(at(name), '{"version":1');   // what a power cut leaves
  const ALL = [true, true, true, true], NONE = [false, false, false, false], GOALS = { objective: 'find bugs', agentId: 'agent', name: 'goal' };
  // two starts: what was found out at the first is still so at the second
  const twice = async (want, label) => { for (const n of ['first', 'second']) { await f.start(); A.eq(await read(), want, label + ', ' + n + ' start'); await f.stop(); } };
  try {
    // ---- never used ----
    const fresh = { on: false, onUnread: false, stopped: NONE, unread: [false, false, false], page: [false, false, false, false], switchUnread: false };
    await twice(fresh, 'never used: off, not stopped, and nothing to say');
    A.eq([ARMED, 'cron.halt.json', 'loops.halt.json'].map(have), [false, false, false], 'and no switch file is made for one that nobody pressed');

    // ---- the last press is OFF, and the first E-STOP ever: each earlier value was the opposite ----
    await f.start();
    await f.json('POST', '/api/loops', GOALS);
    await f.json('POST', '/api/cron/arm', { enabled: true }); await f.json('POST', '/api/cron/arm', { enabled: false }); await f.json('POST', '/api/halt', {});
    const set = { on: false, onUnread: false, stopped: ALL, unread: [false, false, false], page: [true, false, true, false], switchUnread: false };
    A.eq(await read(), set, 'off and stopped');
    await f.stop();
    for (const name of [ARMED, ...HALTS]) cut(name);
    await twice(set, 'all files cut off: still off, still stopped, from the copies');
    A.ok(fs.readdirSync(f.workspace).filter(n => /^cron\.halt\.json\.corrupt-/.test(n)).length === 1, 'the damaged bytes are kept beside it');

    // ---- the copy of an older StarNet holds the value before the last press ----
    const lost = { on: false, onUnread: true, stopped: ALL, unread: [true, true, true], page: [true, true, true, true], switchUnread: true };
    const old = { [ARMED]: { version: 1, armed: true }, 'cron.halt.json': { version: 1, halted: false, at: 1 }, 'loops.halt.json': { halted: false }, 'nightshift.state.json': { v: 1, day: 1, beatsUsedToday: 0, lastBeatAt: 0, haltedAt: 0 } };
    for (const name of Object.keys(old)) { cut(name); fs.writeFileSync(at(name + '.bak'), JSON.stringify(old[name])); }
    await twice(lost, 'an older copy is not believed: off and stopped, and it says that the saved switch could not be read');

    // ---- RESUME puts the stops right, TURN SCHEDULING ON the switch, for good ----
    await f.start();
    const resumed = await f.json('POST', '/api/halt/resume', { confirm: true });
    A.eq([resumed.status, resumed.body.ok], [200, true], 'one press on RESUME');
    A.eq(await read(), { ...fresh, onUnread: true, switchUnread: true }, 'nothing is stopped; scheduling stays off until it is turned on');
    await f.json('POST', '/api/cron/arm', { enabled: true });
    await f.stop();
    await twice({ ...fresh, on: true }, 'scheduling is on again, and nothing is left to say');
    for (const name of [ARMED, ...Object.keys(old).slice(1)]) cut(name);
    await twice({ ...fresh, on: true }, 'the other way round: scheduling that is on stays on, and what was resumed stays resumed');

    // ---- no copy at all ----
    await f.start(); await f.json('POST', '/api/halt', {}); await f.stop();
    for (const name of Object.keys(old)) { cut(name); fs.rmSync(at(name + '.bak')); }
    await twice(lost, 'no copy: off and stopped, and it says so');
    await f.start();
    const add = await f.json('POST', '/api/cron', { name: 'One', prompt: 'Say hello', agentId: 'agent', schedule: 'every 6h', arm: true });
    A.eq([add.status < 300, (await read()).on, (await read()).page[0]], [true, false, true], 'a schedule that is saved now turns nothing on');
    const on = await f.json('POST', '/api/cron/arm', { enabled: true });
    A.eq([on.body.enabled, on.body.halted], [true, false], 'one press on TURN SCHEDULING ON ends both for the schedules');
    await f.json('POST', '/api/loops/control', { action: 'unhalt' });
    const after = await read();
    A.eq([after.on, after.page, after.onUnread, after.stopped[2]], [true, NONE, false, true], 'RESUME GOALS the goals; away work waits for its own');
    // ---- the first start after 0.16.0 (its copies have no mark), while something holds each file for its first two reads: nothing is lost ----
    await f.json('POST', '/api/halt/resume', { confirm: true }); await f.json('POST', '/api/budget/caps', { perRun: 2 });
    await f.stop();
    const files = [ARMED, ...Object.keys(old).slice(1)], hook = path.join(f.workspace, 'hold-files.cjs');
    for (const name of files) fs.writeFileSync(at(name + '.bak'), JSON.stringify(old[name]));
    fs.writeFileSync(hook, 'const fs = require("node:fs"), real = fs.readFileSync, left = ' + JSON.stringify(Object.fromEntries(files.concat('budget.json').map(n => [n, 2]))) + ';\n'
      + 'fs.readFileSync = function (f, ...a) { const n = String(f).split(/[\\\\/]/).pop(); if (left[n] > 0) { left[n]--; throw Object.assign(new Error("EBUSY: resource busy or locked"), { code: "EBUSY" }); } return real.call(this, f, ...a); };\n');
    await f.start({ NODE_OPTIONS: '--require "' + hook.replace(/\\/g, '/') + '"' });
    A.eq(await read(), { ...fresh, on: true }, 'files that are locked for a moment: scheduling stays on, and no E-STOP that nobody pressed');
    const caps = (await f.json('GET', '/api/budget/status')).body;
    A.eq([caps.capsLost, caps.saved], [false, { perRun: 2 }], 'and the saved spending limits are not lost');
    A.report('switch-damage.http.test');
  } finally { await f.dispose(); }
})().catch(e => { console.log('FAIL: switch-damage.http.test threw — ' + (e && e.stack || e)); process.exit(1); });
