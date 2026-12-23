'use strict';
/* node test/schedule-upgrade.http.test.js: the update changes nothing about what a 0.16.0 schedule sends (0.17 release hold, second review).

   A 0.16.0 schedule starts a line drawn in Build Mode and carries the job somebody typed for it. Step 1's instructions go out beside that job;
   they were never its words. So the update may not tie it to its steps (there is no review in WORK to untie it), and a step changed on the
   floor goes out with the same job as before. A frozen 0.16.0 save on a real station, and the requests its model gets. */
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { SidecarFixture } = require('./helpers/sidecar-fixture'), { model } = require('./helpers/desk-station'), { publishFloor, canonical } = require('./helpers/saved-floor');
const WM = require('../frontend/app/worldmodel'), old = require('./fixtures/workstations-v016.json');
const MODEL = old.save.doc.agent.model, JOB = 'Run the print line.', STEP = 'Find three print ideas.', NEXT = 'Find five print ideas.';

(async () => {
  const fake = await model(MODEL, () => ({ text: 'Done.' })), key = ['sk', 'or', 'v1', 'mock'].join('-');
  const station = SidecarFixture.create({ prefix: 'schedule-upgrade-', env: { STARNET_OPENROUTER_BASE: fake.base, SKYNET_OPENROUTER_BASE: fake.base, STARNET_OPENROUTER_KEY: key, SKYNET_OPENROUTER_KEY: key,
    STARNET_DEFAULT_MODEL: MODEL, SKYNET_DEFAULT_MODEL: MODEL, STARNET_AUX_BUDGET: '0', SKYNET_AUX_BUDGET: '0', STARNET_CLOUD_URL: '', STARNET_LIVE_PRICES: '0', STARNET_REFLECTION: '0', STARNET_STUDY: '0', STARNET_QUEST_REFRESH: '0' } });
  const file = path.join(station.workspace, 'cron.jobs.json');
  try {
    // the second one: somebody typed step 1's very words as the job
    const cron = structuredClone(old.cron), first = cron.jobs.find(j => j.id === 'job_prints'), soon = Date.now() + 864e5;
    assert.deepEqual([first.prompt, first.dockId, first.runsLine], [JOB, 'p10', true], 'fixture');
    cron.jobs.push({ ...structuredClone(first), id: 'job_same', name: STEP, prompt: STEP });
    cron.jobs.forEach((j, i) => { j.nextRunAt = new Date(soon + i * 36e5).toISOString(); });
    fs.writeFileSync(path.join(station.workspace, 'agent.save.json'), JSON.stringify(old.save));
    fs.writeFileSync(file, JSON.stringify(cron));
    await station.start();
    const agents = [old.save.doc.agent, ...old.save.doc.agents].map(a => ({ agentId: a.id, name: a.name, provider: 'openrouter', model: MODEL }));
    assert.equal((await station.json('POST', '/api/roster', { updatedAt: Date.now(), agents })).status, 200);
    const st = WM.deserialize(canonical((await station.json('GET', '/api/save?agent=agent')).body.save.station));
    await publishFloor(station, st.serialize());
    const run = async id => {
      const n = fake.seen.length, r = await station.json('POST', '/api/cron/run', { id }), asked = JSON.stringify((fake.seen[n] || {}).messages || '');
      return [r.status, fake.seen.length - n, ...[JOB, STEP, NEXT].map(t => asked.includes(t))];
    };
    const facts = async () => (await station.json('GET', '/api/cron')).body.jobs.filter(j => /^job_(prints|same)$/.test(j.id)).map(j => [j.id, j.prompt, j.enabled, j.stepsChanged, j.stepWords, j.workflowBinding]);
    const kept = [['job_prints', JOB, true, undefined, undefined, undefined], ['job_same', STEP, true, undefined, undefined, undefined]];
    assert.deepEqual(await facts(), kept, 'after the update: the same jobs, on, and nothing waits');
    assert.deepEqual(await run('job_prints'), [200, 3, true, true, false], 'the whole line runs, with its job and step 1\'s instructions');
    assert.ok(st.setPropBrief('p10', NEXT).ok); await publishFloor(station, st.serialize(), { label: 'step 1 changed in Build Mode' });
    assert.deepEqual(await run('job_prints'), [200, 3, true, false, true], 'step 1 changed on the floor: the same job, with the instructions as they are now');
    assert.deepEqual(await run('job_same'), [200, 3, false, true, true], 'the job somebody typed stays theirs, whatever its words are');
    await station.restart();
    assert.deepEqual(await facts(), kept, 'and the next start keeps them so');
    console.log('schedule-upgrade.http: OK');
  } finally { await station.dispose(); await fake.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
