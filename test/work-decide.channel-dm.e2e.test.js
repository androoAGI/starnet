/* node test/work-decide.channel-dm.e2e.test.js — THE OWNER DECIDES A HELD JOB FROM THEIR PAIRED TELEGRAM DM (GitHub #197; test:http,
   child-process boot, zero spend).

   #197 is "I answer from my phone and the job does not move". work-decide.e2e proves the decision from the watched COMMS run; this proves
   the SAME path through the channel the owner actually answers from: a fake Telegram Bot API, the real connect + desk confirm + /pair,
   the real long-poll adapter and hub, the real runOnce host for the lead, and a work line whose jobs are HELD at the reviewer's gate.
   Run twice, once per way the owner's DM reaches the LEAD:
     agent-bot  the lead has its own bot (hard-locked to its agent, never floor-routed);
     station    the station bot, on a floor whose line has an INBOX: an UNADDRESSED "approve job-X" is new work for that line (by
                design, unchanged: a new job, job 1 still held); after the owner's /talk Lead the chat is addressed to the lead, and
                the floor's INBOX no longer takes it (hub.js AN EXPLICIT /talk IS ADDRESSED WORK; before it, /talk lost to the INBOX).

     1. a stranger DMs the bot "approve <job 1>"      -> refused at the door: no run, no reply to that chat, job 1 still held
     2. the paired owner DMs "approve <job 1>"         -> the lead finds work.decide, job 1 resumes from its cursor, the publisher runs
                                                          ONCE, it is delivered, the owner gets a reply; job 2 is untouched
     3. the owner's same DM again                      -> nothing restarts: no line call, one decision, still two jobs
   Throughout: the line's job list never grows. */
'use strict';
const A = require('./_assert.js');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { SidecarFixture } = require('./helpers/sidecar-fixture.js');
const { geometry, FORMS } = require('./helpers/line-hold-rig.js');
const { floorOf, publishFloor } = require('./helpers/saved-floor.js');

const HOST = '127.0.0.1';
const BLOCKED = FORMS[0][1];
const PUBLISHED = 'The post is live: published once.';
const OWNER_CHAT = 7001, OWNER_USER = 99, STRANGER_CHAT = 7002, STRANGER_USER = 55;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const textOf = m => typeof m.content === 'string' ? m.content : JSON.stringify(m.content);
const call = (id, name, args) => ({ tool_calls: [{ index: 0, id, type: 'function', function: { name, arguments: JSON.stringify(args) } }] });
const toolNames = body => (body.tools || []).map(t => t && t.function && t.function.name).filter(Boolean);

function floor() {   // the line-hold rig's human OUTBOX beside a downstream dock, the dock given an OUTBOX of its own (as work-decide.e2e)
  const g = geometry({ maxIter: 6 }, 'human OUTBOX beside a downstream dock');
  g.belts.push({ x: 17, y: 4, dir: 'E' }, { x: 18, y: 4, dir: 'E' });
  g.props.push({ id: 'p8', t: 'outbox', x: 19, y: 3, w: 2, h: 2 });
  return g;
}
function sse(res, delta, finishReason) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream' });
  res.write('data: ' + JSON.stringify({ choices: [{ delta }] }) + '\n\n');
  res.write('data: ' + JSON.stringify({ choices: [{ delta: {}, finish_reason: finishReason || 'stop' }], usage: { prompt_tokens: 4, completion_tokens: 2, total_tokens: 6 } }) + '\n\n');
  res.end('data: [DONE]\n\n');
}
function readJson(req) {
  return new Promise(resolve => { let b = ''; req.on('data', c => { b += c; }); req.on('end', () => { try { resolve(JSON.parse(b || '{}')); } catch (_) { resolve({}); } }); });
}
async function waitUntil(fn, ms, label) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await fn()) return; await sleep(50); }
  throw new Error('timed out waiting for ' + label);
}

// a fake Telegram Bot API (as channels.telegram.connect-pairing.e2e)
async function startTelegram() {
  const calls = [], sends = [], queued = [], waiters = [];
  let updateId = 100, messageId = 500;
  const respond = (res, v) => { if (res.writableEnded) return; res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(v)); };
  const flush = () => { while (queued.length && waiters.length) respond(waiters.shift(), { ok: true, result: [queued.shift()] }); };
  const server = http.createServer(async (req, res) => {
    if (req.method !== 'POST') { res.writeHead(404); res.end(); return; }
    const method = String(req.url || '').split('/').pop();
    const body = await readJson(req);
    calls.push({ method, body });
    if (method === 'getMe') return respond(res, { ok: true, result: { id: 42, username: 'decide_test_bot', first_name: 'Decide Test' } });
    if (method === 'getUpdates') {
      if (body.offset === -1) return respond(res, { ok: true, result: [] });
      if (queued.length) return respond(res, { ok: true, result: [queued.shift()] });
      waiters.push(res);
      req.on('close', () => { const i = waiters.indexOf(res); if (i >= 0) waiters.splice(i, 1); });
      setTimeout(() => { const i = waiters.indexOf(res); if (i >= 0) respond(waiters.splice(i, 1)[0], { ok: true, result: [] }); }, 50);
      return;
    }
    if (method === 'sendMessage' || method === 'editMessageText') { const id = ++messageId; sends.push(Object.assign({ method, sentId: id }, body)); return respond(res, { ok: true, result: { message_id: id } }); }
    return respond(res, { ok: true, result: true });
  });
  await new Promise(r => server.listen(0, HOST, r));
  return {
    base: 'http://' + HOST + ':' + server.address().port, calls, sends,
    push(chatId, userId, text) {
      queued.push({ update_id: ++updateId, message: { message_id: ++messageId, date: Math.floor(Date.now() / 1000),
        chat: { id: chatId, type: 'private' }, from: { id: userId, username: userId === OWNER_USER ? 'commander' : 'stranger' }, text } });
      flush();
    },
    tap(chatId, userId, data, msgId) {   // the owner taps an inline button (as channels.telegram.buttons.e2e)
      queued.push({ update_id: ++updateId, callback_query: { id: 'cbq-' + updateId, from: { id: userId, username: 'commander' },
        message: { message_id: msgId, chat: { id: chatId, type: 'private' } }, data } });
      flush();
    },
    close() { while (waiters.length) respond(waiters.shift(), { ok: true, result: [] }); server.closeAllConnections && server.closeAllConnections(); return new Promise(r => server.close(r)); }
  };
}

async function scenario(MODE) {
  const T = s => '[' + MODE + '] ' + s;
  const requests = [];   // { model, body }
  let drafts = 0;
  const provider = http.createServer((req, res) => {
    let raw = '';
    req.on('data', d => { raw += d; });
    req.on('end', () => {
      if (!req.url.includes('/chat/completions')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify(req.url.includes('/models')
          ? { data: ['test/model', 'draft-model', 'review-model', 'publish-model', 'fix-model'].map(id => ({ id, context_length: 100000, supported_parameters: ['tools'], pricing: { prompt: '0', completion: '0' } })) }
          : { data: {} }));
      }
      let body = {}; try { body = JSON.parse(raw); } catch (_) {}
      requests.push({ model: body.model, body });
      if (body.model === 'review-model') return sse(res, { content: BLOCKED });
      if (body.model === 'draft-model') return sse(res, { content: 'Draft ' + (++drafts) + ' of the post.' });
      if (body.model === 'publish-model') return sse(res, { content: PUBLISHED });
      if (body.model !== 'test/model') return sse(res, { content: 'A fix of the post.' });
      // the LEAD answering the DM: settle the brief if one is asked for, find work.decide, carry the owner's words to it
      const msgs = body.messages || [];
      let lu = -1; msgs.forEach((m, i) => { if (m && m.role === 'user') lu = i; });
      const after = msgs.slice(lu + 1);
      const said = lu >= 0 ? textOf(msgs[lu]) : '';
      const ids = said.match(/job-[a-z0-9]{8,24}/g) || [];
      const calledAlready = name => after.some(m => m && m.role === 'assistant' && Array.isArray(m.tool_calls) && m.tool_calls.some(c => c.function && c.function.name === name));
      const offered = toolNames(body);
      if (offered.includes('brief_proceed') && !calledAlready('brief_proceed')) return sse(res, call('dm_brief', 'brief_proceed', { objective: 'carry the owner\'s decision to the held job', deliverable: 'the decision applied', assumptions: ['the owner named the job'] }), 'tool_calls');
      if (!calledAlready('tool_search') && !offered.includes('work_decide')) return sse(res, call('dm_find', 'tool_search', { query: 'decide a held work job' }), 'tool_calls');
      if (!calledAlready('work_decide') && ids.length) return sse(res, call('dm_dec', 'work_decide', { job: ids[0], action: 'approve' }), 'tool_calls');
      return sse(res, { content: 'DECIDE_REPLY: done.' });
    });
  });
  await new Promise(r => provider.listen(0, HOST, r));
  const base = 'http://' + HOST + ':' + provider.address().port;
  const telegram = await startTelegram();
  const fixture = SidecarFixture.create({ prefix: 'work-decide-dm-', timeoutMs: 40000, env: {
    STARNET_DEFAULT_MODEL: '', SKYNET_DEFAULT_MODEL: '', STARNET_OPENROUTER_KEY: '', SKYNET_OPENROUTER_KEY: '', OPENROUTER_KEY: '', OPENROUTER_API_KEY: '',
    STARNET_OPENROUTER_BASE: base + '/api/v1', SKYNET_OPENROUTER_BASE: base + '/api/v1',
    CUSTOM_OPENAI_KEY: 'direct-fixture', CUSTOM_OPENAI_BASE_URL: base + '/v1', SKYNET_FULL_ACCESS: '', SKYNET_AUX_BUDGET: '0', ANTHROPIC_BASE_URL: '',
    SKYNET_TELEGRAM_API_BASE: telegram.base, STARNET_TELEGRAM_API_BASE: telegram.base,
    STARNET_LIVE_PRICES: '0', STARNET_REFLECTION: '0', STARNET_STUDY: '0', STARNET_FAILURE_REVIEW: '0', STARNET_SKILL_REVIEW: '0',
    STARNET_SKILL_CURATOR: '0', STARNET_THREAD_MINE: '0', STARNET_SCOUT: '0', STARNET_QUEST_REFRESH: '0', STARNET_CREDITS_URL: '', SKYNET_CREDITS_URL: '', STARNET_CLOUD_URL: ''
  } });
  const api = (method, route, body) => fixture.json(method, route, body);
  const job = async id => (await api('GET', '/api/line-jobs/' + id)).body.job;
  const lineModels = from => requests.slice(from).map(r => r.model).filter(m => m !== 'test/model');
  const leadCalls = from => requests.slice(from).filter(r => r.model === 'test/model');
  const resultOf = (from, callId) => {
    let out = '';
    for (const r of requests.slice(from)) for (const m of (r.body.messages || [])) if (m && m.role === 'tool' && m.tool_call_id === callId) out = textOf(m);
    return out;
  };
  const sendsTo = chat => telegram.sends.filter(s => String(s.chat_id) === String(chat));
  // the owner taps "Allow once" on every permission card the phone gets (an ASK-mode lead asks before work.decide writes)
  const asked = [];
  const tapper = setInterval(() => {
    for (const s of sendsTo(OWNER_CHAT)) {
      if (asked.some(a => a.sentId === s.sentId)) continue;
      const kb = s.reply_markup && s.reply_markup.inline_keyboard;
      const allow = Array.isArray(kb) ? [].concat(...kb).find(b => b && /Allow once/.test(b.text)) : null;
      if (!allow) continue;
      asked.push({ sentId: s.sentId, text: String(s.text || '') });
      telegram.tap(OWNER_CHAT, OWNER_USER, allow.callback_data, s.sentId);
    }
  }, 100);
  try {
    fs.writeFileSync(path.join(fixture.workspace, 'permissions.allow.json'), JSON.stringify({ version: 1, allow: ['orchestrator:execute'], meta: {} }), 'utf8');
    await fixture.start();
    await api('POST', '/api/memory/config', { reflectEnabled: false, studyEnabled: false, failureReviewEnabled: false });
    const roster = await api('POST', '/api/roster', { updatedAt: Date.now(), agents: [
      { agentId: 'lead', name: 'Lead', system: 'You lead the crew.', provider: 'openrouter', model: 'test/model', approvalMode: 'ask' },
      { agentId: 'drafter', name: 'Drafter', system: 'Draft.', provider: 'custom', model: 'draft-model' },
      { agentId: 'reviewer', name: 'Reviewer', system: 'Review.', provider: 'custom', model: 'review-model' },
      { agentId: 'publisher', name: 'Publisher', system: 'Publish.', provider: 'custom', model: 'publish-model' },
      { agentId: 'fixer', name: 'Fixer', system: 'Fix.', provider: 'custom', model: 'fix-model' }] });
    A.eq(roster.status, 200, 'the roster accepts the lead and the line crew');

    // ---- the owner connects Telegram and pairs from their phone (the real routes and adapter) ----
    //   agent-bot: the LEAD's own bot (hard-locked to the lead, never floor-routed)
    //   station:   the station bot, connected for the lead; the floor's line INBOX takes unaddressed DMs
    const connected = MODE === 'agent-bot'
      ? await fixture.deskJson('POST', '/api/channels/telegram/bots/connect', {
        token: '123456:DECIDETOKEN', key: 'fixture-openrouter-key', model: 'test/model', provider: 'openrouter', agentId: 'lead', agentName: 'Lead' })
      : await fixture.deskJson('POST', '/api/channels/telegram/connect', {
        token: '123456:DECIDETOKEN', key: 'fixture-openrouter-key', model: 'test/model', provider: 'openrouter', agentId: 'lead', agentName: 'Lead', system: 'You lead the crew.' });
    A.eq([connected.status, connected.body.pairingRequired], [200, true], T('the bot connects once the desk confirms: ') + JSON.stringify(connected.body).slice(0, 200));
    await waitUntil(() => telegram.calls.some(c => c.method === 'getUpdates' && c.body && c.body.offset !== -1), 8000, 'the bot\'s first poll');
    telegram.push(OWNER_CHAT, OWNER_USER, '/pair ' + connected.body.pairingCode);
    await waitUntil(() => sendsTo(OWNER_CHAT).some(s => /paired/i.test(String(s.text || ''))), 8000, 'the owner-pair acknowledgement');

    // ---- a work line, two jobs HELD at the reviewer's gate ----
    const published = await publishFloor({ json: api }, floorOf(floor()), { label: 'work-decide-dm' });
    A.ok(published.receipt && published.receipt.ok === true, 'the floor deploys: ' + JSON.stringify(published.receipt).slice(0, 200));
    const line = published.plan.lineOfProp.p1;
    const jobsOnLine = async () => (await api('GET', '/api/line-jobs?line=' + encodeURIComponent(line))).body.jobs;
    const held = [];
    for (let i = 1; i <= 2; i++) {
      const sent = await api('POST', '/api/routing/sample', { line, text: 'Write post ' + i + ' about the moon.', name: 'Post ' + i });
      A.eq([sent.status, sent.body.outcome], [502, 'blocked'], 'job ' + i + ' stops at the reviewer\'s gate');
      held.push(sent.body.jobId);
    }
    const [J1, J2] = held;
    A.eq([(await job(J1)).status, (await job(J2)).status, (await jobsOnLine()).length], ['held', 'held', 2], 'two jobs, both HELD for a person');

    // ---- 1. a stranger DMs the same words: refused at the door ----
    let from = requests.length;
    telegram.push(STRANGER_CHAT, STRANGER_USER, 'yes, approve ' + J1);
    await sleep(1500);
    A.eq(sendsTo(STRANGER_CHAT).length, 0, 'a stranger\'s DM gets no reply');
    A.eq([leadCalls(from).length, lineModels(from).length], [0, 0], 'and starts no run: no lead call, no line call');
    A.eq((await job(J1)).status, 'held', T('job 1 is still held'));

    // ---- station bot only: an UNADDRESSED DM is new work for the line (by design, unchanged); /talk Lead addresses the chat ----
    let jobsBase = 2;
    if (MODE === 'station') {
      from = requests.length;
      const before = sendsTo(OWNER_CHAT).length;
      telegram.push(OWNER_CHAT, OWNER_USER, 'yes, approve ' + J1);
      await waitUntil(async () => (await jobsOnLine()).length === 3 && sendsTo(OWNER_CHAT).length > before, 30000, 'the unaddressed DM handled by the line');
      A.eq([leadCalls(from).length, (await job(J1)).status], [0, 'held'], T('before /talk, the owner\'s DM rides the line\'s INBOX as NEW work (as before): the lead never runs, job 1 stays held'));
      jobsBase = 3;
      telegram.push(OWNER_CHAT, OWNER_USER, '/talk Lead');
      await waitUntil(() => sendsTo(OWNER_CHAT).some(s => /Now talking to Lead/.test(String(s.text || ''))), 8000, 'the /talk Lead acknowledgement');
    }

    // ---- 2. the paired owner approves job 1 from the DM ----
    from = requests.length;
    const sentBefore = sendsTo(OWNER_CHAT).length;
    const msg = 'yes, approve ' + J1;
    telegram.push(OWNER_CHAT, OWNER_USER, msg);
    try {
      await waitUntil(async () => (await job(J1)).status === 'delivered' && sendsTo(OWNER_CHAT).slice(sentBefore).some(s => /DECIDE_REPLY/.test(String(s.text || ''))), 30000, 'job 1 delivered and the owner answered');
    } catch (e) {
      e.message += '\nlead tool results: ' + JSON.stringify({ find: resultOf(from, 'dm_find').slice(0, 300), dec: resultOf(from, 'dm_dec').slice(0, 500) })
        + '\nsends: ' + JSON.stringify(sendsTo(OWNER_CHAT).slice(sentBefore)).slice(0, 800) + '\njob: ' + JSON.stringify(await job(J1)).slice(0, 300);
      throw e;
    }
    A.ok(leadCalls(from).length >= 2, T('the owner\'s DM ran the lead'));
    A.ok(asked.every(a => /work\.decide/.test(a.text)), T('every approval the phone was asked for was the decision itself: ') + JSON.stringify(asked.map(a => a.text.split('\n')[2] || '')));
    if (MODE === 'station') A.ok(asked.length >= 1, T('the ask-first lead asked the owner on the phone before deciding (the normal approval rule holds)'));
    A.ok(/work\.decide|work_decide/.test(resultOf(from, 'dm_find')) || toolNames((leadCalls(from)[0] || {}).body || {}).includes('work_decide'), 'the lead reaches work.decide from the DM run');
    const d1 = resultOf(from, 'dm_dec');
    A.ok(new RegExp('APPROVED ' + J1 + ' .*the SAME job resumed\\. It ended delivered').test(d1), 'work.decide reports the same job resumed and delivered: ' + d1.slice(0, 400));
    A.eq(lineModels(from), ['publish-model'], 'the line made exactly one provider call: the publisher, from the saved cursor');
    const j1 = await job(J1);
    A.eq([j1.outcome, j1.continuation && j1.continuation.decisions.length], ['delivered', 1], 'job 1 is delivered, with one decision on record');
    A.ok(/^owner-[a-f0-9]{32}$/.test(j1.continuation.decisions[0].token), 'the decision carries the owner-message token');
    A.eq([(await job(J2)).status, (await jobsOnLine()).length], ['held', jobsBase], T('job 2 is untouched and no new job was started'));

    // ---- 3. the same DM again: nothing restarts ----
    from = requests.length;
    const sentBefore2 = sendsTo(OWNER_CHAT).length;
    telegram.push(OWNER_CHAT, OWNER_USER, msg);
    await waitUntil(() => sendsTo(OWNER_CHAT).slice(sentBefore2).some(s => /DECIDE_REPLY/.test(String(s.text || ''))), 30000, 'the duplicate DM answered');
    const d2 = resultOf(from, 'dm_dec');
    A.ok(/Nothing was restarted/.test(d2), 'the lead carried the duplicate to work.decide, and was told nothing restarted: ' + d2.slice(0, 300));
    A.eq(lineModels(from), [], 'and the line made NO provider call');
    const j1b = await job(J1);
    A.eq([j1b.status, j1b.continuation.decisions.length, (await jobsOnLine()).length], ['delivered', 1, jobsBase], T('job 1 still delivered once, one decision, no new job'));
  } finally {
    clearInterval(tapper);
    await fixture.dispose();
    await telegram.close();
    provider.closeAllConnections && provider.closeAllConnections(); await new Promise(r => provider.close(r));
  }
}

(async () => {
  await scenario('agent-bot');
  await scenario('station');
  A.report('work-decide.channel-dm.e2e');
})().catch(e => { console.log('FAIL: work-decide.channel-dm.e2e threw — ' + (e && e.stack || e)); process.exit(1); });
