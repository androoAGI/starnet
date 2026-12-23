/* node test/workflow-web-withheld.http.test.js — THE TWO STARTS THAT LEAVE A STEP WITHOUT THE WEB AND WERE NOT SAID (0.17 release hold).

   The line-hold floor (drafter, reviewer, LOOP gate, publisher) on a real station, in a room without a DISH. A fake model keeps the tools
   each step is really given.
   1. A JOB THAT WAITED. The reviewer blocks, the job waits, a person approves, the publisher runs. It may search the web in a job started
      with Run and not in one a schedule started, although the steps before the gate could, and Full Access does not change that: a waiting
      job goes on under the resume owner's own origin (index.js resumeProfileFor).
   2. SOMEBODY ELSE'S MESSAGE. On Full Access the owner's own direct message brings the web; a member's message in a group does not
      (run-origin.js hostPowerWithheldFor).
   The step's words (EquipmentHelp.stepWeb) are asked about the same floor and say exactly these. */
'use strict';
const A = require('./_assert.js');
const { SidecarFixture } = require('./helpers/sidecar-fixture.js');
const { model, sleep } = require('./helpers/desk-station.js');
const { floorOf, publishFloor } = require('./helpers/saved-floor.js');
const { geometry, AFTER } = require('./helpers/line-hold-rig.js');
const { createMockServer } = require('./helpers/mock-http.js');
const WorldModel = require('../frontend/app/worldmodel.js');
const Pipeline = require('../frontend/app/pipeline.js');
const WorkflowLine = require('../frontend/app/workflowline.js');
const EquipmentHelp = require('../frontend/app/equipmenthelp.js');

const CREW = ['drafter', 'reviewer', 'publisher'], OWNER = 77, MEMBER = 78, GROUP = -900, BOT = 'PostBot';
const FLOOR = floorOf(geometry({ maxIter: 3 }, AFTER), { equip: ['computer'] });
// what the step's card says, from what the page reads: the schedules, the channels and the crew
const says = (id, mode, facts) => {
  const st = WorldModel.deserialize(FLOOR), geo = st.projectGeometry(), plan = Pipeline.compileRoutingPlan(geo), agents = CREW.map(x => ({ id: x, name: x, approvalMode: mode }));
  const flow = WorkflowLine.lineFlow(plan, Pipeline.lineComponents(geo)[0], Pipeline, geo.props), step = st.props().find(p => p.t === 'bay' && p.agentId === id);
  return EquipmentHelp.stepWeb({ station: st, step, agent: agents.find(a => a.id === id), agentName: id, flow, starts: WorkflowLine.lineStarts(flow, { ...facts, agents }), rules: 0, fed: false, prop: x => st.propById(x) });
};
const toolNames = b => ((b && b.tools) || []).map(t => String((t.function && t.function.name) || t.name || ''));

(async () => {
  const fake = await model('test/model', body => ({ text: JSON.stringify(body.messages).includes('You are the reviewer.') ? 'Not safe.\nVERDICT: blocked' : 'Here is my part of the post.' }));
  // Telegram, as far as this needs it: one bot, updates handed out until the station confirms them
  const updates = [], sent = []; let next = 1000;
  const tg = await createMockServer(async (_q, _s, { pathname, body }) => {
    const method = pathname.split('/').pop();
    if (method === 'getMe') return { ok: true, result: { id: 333, is_bot: true, first_name: 'Post', username: BOT, can_read_all_group_messages: true } };
    if (method === 'sendMessage') { sent.push(body); return { ok: true, result: { message_id: 5000 + sent.length } }; }
    if (method !== 'getUpdates') return { ok: true, result: true };
    if (body.offset === -1) return { ok: true, result: [] };
    while (updates.length && updates[0].update_id < Number(body.offset || 0)) updates.shift();
    if (!updates.length) await sleep(40);
    return { ok: true, result: updates.slice(0, 1) };
  });
  const write = (chat, from, text) => { const at = text.indexOf('@' + BOT); updates.push({ update_id: ++next, message: { message_id: next, date: Math.floor(Date.now() / 1000), text,
    chat: chat === from ? { id: chat, type: 'private' } : { id: chat, type: 'supergroup', title: 'Ops' }, from: { id: from, is_bot: false, username: 'u' + from, first_name: 'U' + from },
    ...(text[0] === '/' ? { entities: [{ type: 'bot_command', offset: 0, length: text.split(' ')[0].length }] } : at >= 0 ? { entities: [{ type: 'mention', offset: at, length: BOT.length + 1 }] } : {}) } }); };
  const key = ['sk', 'or', 'v1', 'fixture'].join('-');
  const st = SidecarFixture.create({ prefix: 'web-after-hold-', env: {
    SKYNET_QUEST_REFRESH: '0', SKYNET_FULL_ACCESS: '', STARNET_FULL_ACCESS: '', SKYNET_AUX_BUDGET: '0',
    SKYNET_OPENROUTER_BASE: fake.base, STARNET_OPENROUTER_BASE: fake.base, SKYNET_OPENROUTER_KEY: key, STARNET_OPENROUTER_KEY: key,
    SKYNET_DEFAULT_MODEL: 'test/model', STARNET_DEFAULT_MODEL: 'test/model',
    SKYNET_TELEGRAM_API_BASE: tg.url, STARNET_TELEGRAM_API_BASE: tg.url
  } });
  try {
    await st.start();
    const roster = more => st.deskJson('POST', '/api/roster', { updatedAt: Date.now(), raise: more.approvalMode === 'full' ? CREW : undefined,
      agents: ['agent', ...CREW].map(agentId => ({ agentId, name: agentId, provider: 'openrouter', model: 'test/model', system: 'You are the ' + agentId + '.', ...(agentId === 'agent' ? {} : more) })) });
    A.eq((await roster({})).status, 200, 'a crew that asks first');
    const { plan } = await publishFloor(st, FLOOR, { label: 'the review line, no dish' });
    const line = plan.lineOfProp.p1, dock = plan.dockBays[0].propId || 'p2';
    const cron = (await st.deskJson('POST', '/api/cron', { name: 'the post, on a schedule', prompt: 'Write the scheduled post.', schedule: '0 0 2 1 *', agentId: 'drafter', dockId: dock, runsLine: true })).body;
    A.ok(cron.job, 'a schedule starts it (' + JSON.stringify(cron).slice(0, 200) + ')');
    const jobs = async () => (await st.json('GET', '/api/line-jobs?line=' + encodeURIComponent(line))).body.jobs;
    const until = async (get, what) => { for (let i = 0; i < 200; i++) { const v = await get(); if (v) return v; await sleep(150); } throw new Error('timed out: ' + what + ' ' + JSON.stringify(await jobs()).slice(0, 900)); };
    const web = (who, from) => { const b = fake.seen.slice(from).find(x => JSON.stringify(x.messages[0] || '').includes('You are the ' + who + '.') && toolNames(x).length) || null; return b ? toolNames(b).includes('web_search') : 'never ran'; };
    // [the first step, then the step after the person's yes]
    const through = async start => {
      const from = fake.seen.length, before = new Set((await jobs()).map(j => j.id));
      await start();
      const held = await until(async () => (await jobs()).find(j => !before.has(j.id) && j.status === 'held'), 'the job waits');
      const first = web('drafter', from), whole = (await st.json('GET', '/api/line-jobs/' + held.id)).body.job, mark = fake.seen.length;
      const said = await st.json('POST', '/api/line-jobs/' + held.id + '/decision', { action: 'approve', token: 'tok-' + held.id.slice(0, 8), revision: whole.continuation.revision, note: '' });
      A.eq(said.status, 202, 'approved (' + String(said.text).slice(0, 200) + ')');
      await until(async () => (await jobs()).find(j => j.id === held.id && !['held', 'running'].includes(j.status)), 'the job goes on');
      return [first, web('publisher', mark)];
    };
    const run = () => st.json('POST', '/api/routing/sample', { line, text: 'Write a post.', name: 'Post' });
    const clock = () => st.json('POST', '/api/cron/run', { id: cron.job.id });
    const cronNow = async () => ({ cron: (await st.json('GET', '/api/cron')).body });
    A.eq([await through(run), await through(clock)], [[true, true], [true, false]], 'asks first: Run keeps the web past the wait, a schedule’s job loses it');
    const waited = /^In a job that waited for your decision, this step cannot search the web, unless you started that job with Run\. To allow it, place a DISH in .+\.$/;
    A.ok(waited.test(says('publisher', 'ask', await cronNow())), 'and the publisher’s card says that: ' + says('publisher', 'ask', await cronNow()));
    A.eq(says('publisher', 'ask', {}), '', 'without the schedule there is nothing to say');
    const up = await roster({ approvalMode: 'full' });
    A.eq(up.status, 200, 'Full Access, given at the desk (' + String(up.text).slice(0, 200) + ')');
    A.eq([await through(run), await through(clock)], [[true, true], [true, false]], 'Full Access does not bring it back');
    A.ok(waited.test(says('publisher', 'full', await cronNow())), 'so its card says the same');

    const bot = await st.deskJson('POST', '/api/channels/telegram/bots/connect', { token: 'TESTTOKEN', agentId: 'drafter' });
    A.eq(bot.status, 200, 'a chat the first step answers (' + String(bot.text).slice(0, 200) + ')');
    write(OWNER, OWNER, '/pair ' + bot.body.pairingCode);
    await until(() => sent.some(m => /owner paired/i.test(m.text)), 'the owner is paired');
    write(GROUP, OWNER, '/allow@' + BOT);
    await until(() => sent.some(m => String(m.chat_id) === String(GROUP) && /admitted/i.test(m.text)), 'the group is admitted');
    const chat = async (where, who, text) => {
      const from = fake.seen.length, before = new Set((await jobs()).map(j => j.id));
      write(where, who, text);
      await until(async () => (await jobs()).find(j => !before.has(j.id) && j.status === 'held'), 'the message ran the line');
      return web('drafter', from);
    };
    A.eq([await chat(OWNER, OWNER, 'please run a task: write the owner’s post'), await chat(GROUP, MEMBER, '@' + BOT + ' please run a task: write the member’s post')], [true, false],
      'Full Access: the owner’s own message may search the web, a group member’s may not');
    const chans = (await st.json('GET', '/api/channels/status')).body, facts = { chans: chans.channels || chans };
    const said = says('drafter', 'full', facts);
    A.ok(/^When a group chat, or a chat with anyone but you, starts this workflow, this step cannot search the web\. Nor can it in a job that waited for your decision, unless you started that job with Run\. To allow it, place a DISH in .+\.$/.test(said), 'and the first step’s card says that, and the wait (its gate can send the work back to it): ' + said + (said ? '' : JSON.stringify(facts).slice(0, 600)));
  } finally { await st.dispose(); await fake.close(); await tg.close(); }
  A.report('workflow-web-withheld.http.test');
})().catch(e => { console.error(e && e.stack || e); process.exit(1); });
