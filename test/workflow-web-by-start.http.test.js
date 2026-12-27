/* node test/workflow-web-by-start.http.test.js — WHO MAY SEARCH THE WEB, BY WHAT STARTED THE WORKFLOW (0.17 review D8).

   The same two-step workflow, on a real station, started each way: the Run button, a schedule, a file, a webhook and a chat message.
   A fake model keeps the tools each step is really given. In a room without a DISH a step can search the web when a person presses Run
   or a schedule starts it, and not when something from outside does. With a DISH in the room, or with Full Access, it can every time.
   The step's card (EquipmentHelp.outsideWeb) is asked about the same two floors: it says so on the one and nothing on the other. */
'use strict';
const A = require('./_assert.js');
const fs = require('fs'), path = require('path');
const { SidecarFixture } = require('./helpers/sidecar-fixture.js');
const { model, sleep } = require('./helpers/desk-station.js');
const { floorOf, publishFloor } = require('./helpers/saved-floor.js');
const WorldModel = require('../frontend/app/worldmodel.js');
const EquipmentHelp = require('../frontend/app/equipmenthelp.js');

const FIRST = 'dev_auth1', SECOND = 'writer';   // the dev channel's chat is answered by the agent named after it, so it crews the first step
const belt = (x, y, dir) => ({ x, y, dir });
const floor = equip => floorOf({
  props: [{ id: 'i', t: 'intake', x: 0, y: 0, w: 1, h: 1 },
          { id: 'b1', t: 'bay', x: 4, y: 0, w: 1, h: 1, agentId: FIRST, brief: 'Find the facts.' },
          { id: 'b2', t: 'bay', x: 7, y: 0, w: 1, h: 1, agentId: SECOND, brief: 'Write it up.' },
          { id: 'o', t: 'outbox', x: 10, y: 0, w: 1, h: 1 }],
  belts: [belt(1, 0, 'E'), belt(2, 0, 'E'), belt(3, 0, 'E'), belt(5, 0, 'E'), belt(6, 0, 'E'), belt(8, 0, 'E'), belt(9, 0, 'E')]
}, { equip });
const card = equip => { const st = WorldModel.deserialize(floor(equip)); return ['b1', 'b2'].map(id => EquipmentHelp.outsideWeb(st, st.props().find(p => p.id === id), 'Ada')); };
const toolNames = b => ((b && b.tools) || []).map(t => String((t.function && t.function.name) || t.name || ''));

(async () => {
  const fake = await model('test/model', () => ({ text: 'Here are the facts for this step.' }));
  const key = ['sk', 'or', 'v1', 'fixture'].join('-');
  const st = SidecarFixture.create({ prefix: 'web-by-start-', env: {
    SKYNET_DEV: '1', STARNET_DEV: '1', SKYNET_QUEST_REFRESH: '0', SKYNET_FULL_ACCESS: '', STARNET_FULL_ACCESS: '', SKYNET_AUX_BUDGET: '0',
    SKYNET_OPENROUTER_BASE: fake.base, STARNET_OPENROUTER_BASE: fake.base, SKYNET_OPENROUTER_KEY: key, STARNET_OPENROUTER_KEY: key,
    SKYNET_DEFAULT_MODEL: 'test/model', STARNET_DEFAULT_MODEL: 'test/model', STARNET_TRIGGER_POLL_MS: '300', STARNET_TRIGGER_SETTLE_MS: '200'
  } });
  try {
    await st.start();
    const drops = path.join(st.profile, 'drops'); fs.mkdirSync(drops, { recursive: true });
    const roster = more => st.json('POST', '/api/roster', { updatedAt: Date.now(), agents: ['agent', FIRST, SECOND].map(agentId => ({ agentId, name: agentId, provider: 'openrouter', model: 'test/model', ...more })) });
    A.eq((await roster()).status, 200, 'three agents that ask first');
    let line = (await publishFloor(st, floor(['computer']), { label: 'a room with desks and no dish' })).plan.lineOfProp.b1;
    A.ok(line, 'the floor is one line');

    // each start, once per floor: the tools the two steps were given for the words this start carried
    let n = 0;
    const given = async (what, start) => {
      const mark = 'job-' + (++n) + '-' + what, from = fake.seen.length;
      const r = await start('please run a task: collect the facts for ' + mark);
      A.ok(r.status === 200 || r.status === 202, what + ' is accepted (' + r.status + ' ' + String(r.text).slice(0, 200) + ')');
      const asked = who => fake.seen.slice(from).filter(b => JSON.stringify(b.messages).includes(who) && toolNames(b).length);
      for (let i = 0; i < 120 && !asked('Write it up.').length; i++) await sleep(250);
      const web = who => { const b = asked(who)[0]; return b ? toolNames(b).includes('web_search') : 'never ran'; };
      for (let i = 0; i < 40 && (await st.json('GET', '/api/line-jobs?line=' + line)).body.jobs.some(j => j.status === 'running'); i++) await sleep(150);
      return [web('Find the facts.'), web('Write it up.')];
    };
    const cron = (await st.deskJson('POST', '/api/cron', { name: 'the line on a schedule', prompt: 'collect the facts on a schedule', schedule: '0 0 2 1 *', agentId: FIRST, dockId: 'b1', runsLine: true })).body.job;
    const folder = (await st.json('POST', '/api/routing/triggers', { kind: 'folder', lineId: line, name: 'Drops', config: { path: drops, task: 'Read the file.' } })).body;
    const hook = (await st.json('POST', '/api/routing/triggers', { kind: 'webhook', lineId: line, name: 'Orders', config: {} })).body;
    A.ok(cron && folder.ok && hook.ok, 'a schedule, a watched folder and a webhook start this line (' + JSON.stringify([folder.error, hook.error]) + ')');
    const starts = {
      run: text => st.json('POST', '/api/routing/sample', { line, text }),
      schedule: () => st.json('POST', '/api/cron/run', { id: cron.id }),
      file: async text => { fs.writeFileSync(path.join(drops, 'f' + n + '.txt'), text); return { status: 200 }; },
      webhook: text => st.json('POST', '/api/hooks/' + hook.trigger.id, { text }, { headers: { 'X-StarNet-Key': hook.secret, 'X-StarNet-Hook': hook.secret, Authorization: 'Bearer ' + hook.secret } }),
      chat: text => st.json('POST', '/api/dev/inbound', { chatId: 'auth1', text })
    };
    const all = async () => { const out = {}; for (const what of Object.keys(starts)) out[what] = await given(what, starts[what]); return out; };
    A.eq(await all(), { run: [true, true], schedule: [true, true], file: [false, false], webhook: [false, false], chat: [false, false] },
      'no dish: a person’s press and a schedule may search the web, anything from outside may not');
    A.ok(card(['computer']).every(s => /^When a file, webhook, Gmail, chat or another workflow starts this workflow, this step cannot search the web\. To allow it, place a DISH in .+\.$/.test(s)),
      'and both steps say so: ' + JSON.stringify(card(['computer'])));
    const up = await st.deskJson('POST', '/api/roster', { updatedAt: Date.now(), raise: [FIRST, SECOND], agents: ['agent', FIRST, SECOND].map(agentId => ({ agentId, name: agentId, provider: 'openrouter', model: 'test/model', approvalMode: agentId === 'agent' ? 'ask' : 'full' })) });
    A.eq(up.status, 200, 'the two get Full Access at the desk (' + String(up.text).slice(0, 200) + ')');
    A.eq(await given('file', starts.file), [true, true], 'Full Access: a file may, without a dish (the card says nothing for such an agent)');
    A.eq((await roster({ approvalMode: 'ask' })).status, 200, 'and they ask first again');
    A.eq(await given('file', starts.file), [false, false], 'and a file may not');
    await publishFloor(st, floor(['computer', 'dish']), { label: 'the same room with a dish' });
    A.eq(await all(), { run: [true, true], schedule: [true, true], file: [true, true], webhook: [true, true], chat: [true, true] },
      'a dish in the room: every start may');
    A.eq(card(['computer', 'dish']), ['', ''], 'and the steps say nothing');
  } finally { await st.dispose(); await fake.close(); }
  A.report('workflow-web-by-start.http.test');
})().catch(e => { console.error(e && e.stack || e); process.exit(1); });
