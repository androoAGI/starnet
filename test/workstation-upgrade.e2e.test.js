/* Boot a frozen 0.16.0 station, save from a current client, restart and let the real scheduler
   run the old line. Sample reconnect state at the provider boundary, while the work is live.
   All model traffic is loopback. No Git, released binary or clock override needed. */
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const test = require('node:test');
const { setTimeout: sleep } = require('node:timers/promises');
const { SidecarFixture } = require('./helpers/sidecar-fixture.js');
const { publishFloor, canonical } = require('./helpers/saved-floor.js');
const old = require('./fixtures/workstations-v016.json');

test('0.16.0 schedules keep distinct live workstations through a save and restart', async () => {
  const model = old.save.doc.agent.model;
  const live = [], errors = [];
  const provider = http.createServer(async (req, res) => {
    if (!req.url.includes('/chat/completions')) {
      res.setHeader('Content-Type', 'application/json');
      return res.end(JSON.stringify({ data: [{ id: model, context_length: 8000, supported_parameters: ['tools'] }] }));
    }
    try {
      let raw = '';
      for await (const chunk of req) raw += chunk;
      const messages = JSON.stringify(JSON.parse(raw).messages);
      const snapshot = await station.json('GET', '/api/state/snapshot');
      assert.equal(snapshot.status, 200);
      const runs = snapshot.body.runs.filter(r => !r.internal && !live.some(s => s.runId === r.runId));
      assert.equal(runs.length, 1, JSON.stringify(snapshot.body.runs));
      const { runId, agentId, dockId } = runs[0];
      live.push({ runId, agentId, dockId, messages });
    } catch (e) {
      errors.push(e.message);
    }
    const chunk = { choices: [{ delta: { content: 'Offline stage ' + live.length + ' completed.' }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 4, completion_tokens: 2 } };
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.end('data: ' + JSON.stringify(chunk) + '\n\ndata: [DONE]\n\n');
  });
  await new Promise(resolve => provider.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + provider.address().port + '/v1';
  const station = SidecarFixture.create({ prefix: 'workstation-upgrade-', timeoutMs: 30000, env: {
    NODE_OPTIONS: '--require=' + JSON.stringify(require.resolve('./upgrade/net-guard.js')),
    STARNET_OPENROUTER_BASE: base, SKYNET_OPENROUTER_BASE: base,
    STARNET_OPENROUTER_KEY: 'fixture', SKYNET_OPENROUTER_KEY: 'fixture',
    STARNET_DEFAULT_MODEL: model, SKYNET_DEFAULT_MODEL: model,
    STARNET_CRON_TICK_MS: '400', SKYNET_CRON_TICK_MS: '400',
    STARNET_FULL_ACCESS: '0', SKYNET_FULL_ACCESS: '0', STARNET_AUX_BUDGET: '0', SKYNET_AUX_BUDGET: '0'
  } });
  const list = async () => (await station.json('GET', '/api/cron')).body.jobs;
  const config = js => js.map(j => [j.id, j.agentId, j.runsLine, j.dockId, j.enabled, j.nextRunAt]).sort();
  const observed = () => live.map(r => [r.agentId, r.dockId]);
  try {
    const jobs = structuredClone(old.cron);
    // Preserve intervals, agent, dock and delivery settings. Only the first timer is due.
    const now = Date.now();
    jobs.jobs.forEach((j, i) => { j.nextRunAt = new Date(now + i * 86400000).toISOString(); });
    fs.writeFileSync(path.join(station.workspace, 'agent.save.json'), JSON.stringify(old.save));
    fs.writeFileSync(path.join(station.workspace, 'cron.jobs.json'), JSON.stringify(jobs));
    await station.start();
    const agents = [old.save.doc.agent, ...old.save.doc.agents].map(a => ({ agentId: a.id, name: a.name, provider: 'openrouter', model }));
    assert.equal((await station.json('POST', '/api/roster', { updatedAt: Date.now(), agents })).status, 200);
    const { save } = (await station.json('GET', '/api/save?agent=agent')).body;
    const { plan } = await publishFloor(station, canonical(save.station));
    assert.deepEqual(plan.docksOfAgent.orion, ['p10', 'p12', 'p15']);

    // Add a NEW physical workflow to the old player's station. Neither
    // the virtual line nor preview can borrow the old machinery or jobs.
    const WM=require('../frontend/app/worldmodel'), P=require('../frontend/app/pipeline');
    const R=require('../frontend/app/workroutes'), env={WorldModel:WM,Pipeline:P};
    const base=canonical(save.station), st=WM.deserialize(structuredClone(base));
    const id='wf_'+'9'.repeat(24);
    const d={name:'New line',room:'r1',tasks:[{aid:'orion',text:'Collect ideas.'},{aid:'luna',text:'Review ideas.'}]};
    const preview=R.preview(st,env,d,id);
    assert.ok(preview.ok,preview.msg);
    assert.deepEqual(st.props(),base.props);
    const added=R.change(st,env,d,'saved',id,preview);
    assert.ok(added.ok,added.msg);
    await publishFloor(station,st.serialize());
    await station.restart();
    const reload=async()=>WM.deserialize((await station.json('GET','/api/save?agent=agent')).body.save.station);
    const withConveyor=await reload();
    assert.ok(R.routes(withConveyor,P).find(r=>r.row.id===id).physical);
    assert.deepEqual(withConveyor.props(),base.props);
    assert.deepEqual(withConveyor.doc().belts,base.belts);
    assert.equal(withConveyor.homeWorkstation('orion').id,'p5');
    assert.deepEqual(config(await list()), config(jobs.jobs));
    const armed = await station.deskJson('POST', '/api/cron/arm', { enabled: true });
    assert.equal(armed.status, 200, armed.text);
    let entry;
    for (let i = 0; i < 160; i++) {
      await sleep(250);
      entry = (await list()).find(j => j.id === 'job_prints');
      if (entry.lastStatus) break;
    }
    assert.deepEqual(errors, []);
    assert.equal(entry.lastStatus, 'ok', JSON.stringify({ error: entry.lastError, reason: entry.lastReason }));
    assert.ok(Date.parse(entry.nextRunAt) > now);
    assert.deepEqual(observed(), [['orion', 'p10'], ['luna', 'p11'], ['orion', 'p12']]);
    assert.ok(live[0].messages.includes('Find three print ideas.'));
    assert.ok(live[1].messages.includes('Sketch a concept from the ideas.'));
    assert.ok(live[2].messages.includes('Review the concept and write the final brief.'));

    // The other Orion schedule starts at the final dock. The personal one never calls Luna.
    for (const id of ['job_review', 'job_notes', 'job_pack']) {
      const run = await station.json('POST', '/api/cron/run', { id });
      assert.equal(run.status, 200);
      assert.ok(!run.text.includes('agent.run.error'), run.text.slice(-400));
      assert.deepEqual(errors, []);
    }
    assert.equal(live.length, 7);
    assert.deepEqual(observed()[3], ['orion', 'p12']);
    assert.deepEqual(observed()[4], ['orion', 'p10'], 'legacy routine resolves the same entry station without running the line');
    assert.ok(live[4].messages.includes('Find three print ideas.'));
    assert.ok(!live[4].messages.includes('Review the concept and write the final brief.'));
    assert.ok(live[4].messages.includes('Write a private note.'));
    assert.deepEqual(observed().slice(5), [['orion','p15'],['luna','p16']]);
    assert.ok(live[5].messages.includes('Write the packaging copy.'));
    assert.ok(live[6].messages.includes('Check dimensions and tone.'));
    const keepJobs=config(await list());
    const restored=await reload(), row=R.rows(restored,P).find(r=>r.id===id);
    const request={...row,routeVersion:JSON.stringify(row)};
    const animated=R.preview(restored,env,request,id,false);
    assert.ok(R.change(restored,env,request,'saved',id,animated).ok);
    await publishFloor(station,restored.serialize());
    await station.restart();
    const again=await reload();
    assert.ok(!R.rows(again,P).find(r=>r.id===id).layout);
    assert.deepEqual(again.props(),base.props);
    assert.deepEqual(again.doc().belts,base.belts);
    assert.deepEqual(config(await list()),keepJobs);
    assert.deepEqual(P.compileRoutingPlan(again.projectGeometry()).docksOfAgent.orion,['p10','p12','p15']);
    const settled = await station.json('GET', '/api/state/snapshot');
    assert.ok(!settled.body.runs.some(r => live.some(s => s.runId === r.runId)));
  } finally {
    await station.dispose();
    provider.closeAllConnections();
    await new Promise(resolve => provider.close(resolve));
  }
});
