'use strict';
/* A LINE STARTS ONLY WHEN IT CAN FINISH (0.17.0 review R12-68). A step whose agent has no desk in its room never runs, and the steps before
   it were paid for by then: every door onto a line but Build and WORK let that happen. A real station and a pretend model that counts its
   calls: with a step without a desk that every way must pass, no door makes a call and each says why where a person looks; a branch that may
   never reach it keeps running; with the desk back every door does the whole line again, the waiting schedule by itself. */
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { SidecarFixture } = require('./helpers/sidecar-fixture.js');
const { floorOf, publishFloor, canonical } = require('./helpers/saved-floor.js');

const sleep = ms => new Promise(r => setTimeout(r, ms));
const run = (y, from, to) => Array.from({ length: to - from + 1 }, (_, i) => ({ x: from + i, y, dir: 'E' }));
const bay = (id, x, y, agentId, label) => ({ id, t: 'bay', x, y, w: 1, h: 1, agentId, label });
const one = (id, t, x, y, more) => Object.assign({ id, t, x, y, w: 1, h: 1 }, more);
/* A  INBOX > Draft (writer) > Fact check (reader) > OUTBOX           the reader is on every way
   B  INBOX > Sort (writer) > FILTER > code: Code check (reader) > OUTBOX, all else: Layout (editor) > OUTBOX
   C  INBOX > Plan (writer) > COPY split > Layout (editor) and Fact check (reader) > JOINER > Publish (writer) > OUTBOX
   D  INBOX > Collect (writer) > OUTBOX that sends to A */
const FLOOR = { props: [
  one('iA', 'intake', 0, 0, { label: 'REPORT' }), bay('a1', 3, 0, 'writer', 'Draft'), bay('a2', 6, 0, 'reader', 'Fact check'), one('oA', 'outbox', 9, 0),
  one('iB', 'intake', 0, 5, { label: 'SORT' }), bay('b1', 3, 5, 'writer', 'Sort'), one('fB', 'filter', 6, 5, { routes: { code: 'S' }, def: 'E' }),
  bay('b2', 8, 5, 'editor', 'Layout'), one('oB', 'outbox', 10, 5), bay('b3', 6, 8, 'reader', 'Code check'), one('oB2', 'outbox', 8, 8),
  one('iC', 'intake', 0, 13, { label: 'ISSUE' }), bay('c1', 3, 13, 'writer', 'Plan'), one('sC', 'splitter', 6, 13), bay('c2', 8, 13, 'editor', 'Layout'),
  bay('c3', 6, 16, 'reader', 'Fact check'), one('jC', 'joiner', 10, 16), bay('c4', 13, 16, 'writer', 'Publish'), one('oC', 'outbox', 16, 16),
  one('iD', 'intake', 0, 21, { label: 'COLLECT' }), bay('d1', 3, 21, 'writer', 'Collect'), one('oD', 'outbox', 6, 21, { sendTo: 'iA' })
], belts: [].concat(run(0, 1, 2), run(0, 4, 5), run(0, 7, 8),
  run(5, 1, 2), run(5, 4, 7), run(5, 9, 9), [{ x: 6, y: 6, dir: 'S' }, { x: 6, y: 7, dir: 'S' }], run(8, 7, 7),
  run(13, 1, 2), run(13, 4, 7), [{ x: 6, y: 14, dir: 'S' }, { x: 6, y: 15, dir: 'S' }],
  run(13, 9, 9), [{ x: 10, y: 13, dir: 'S' }, { x: 10, y: 14, dir: 'S' }, { x: 10, y: 15, dir: 'S' }], run(16, 7, 12), run(16, 14, 15),
  run(21, 1, 2), run(21, 4, 5)) };

(async () => {
  const calls = [];
  let answer = '';   // what the Overseer's tool came back with, as its model reads it
  const server = http.createServer(async (req, res) => {
    let raw = ''; for await (const c of req) raw += c;
    if (!req.url.includes('/chat/completions')) {
      res.setHeader('Content-Type', 'application/json');
      return res.end(JSON.stringify({ data: [{ id: 'test/model', supported_parameters: ['tools'], pricing: { prompt: '0', completion: '0' } }] }));
    }
    // the Overseer's own turns ("USE <tool> <arguments>") are answered with that tool call, and are not a step's calls
    const messages = JSON.parse(raw).messages || [], asked = messages.filter(m => m.role === 'user').map(m => /USE (\S+) (\{[^{}]*\})/.exec(typeof m.content === 'string' ? m.content : (m.content || []).map(p => p.text || '').join('\n'))).filter(Boolean).pop();
    const tool = asked && !messages.some(m => m.role === 'tool');
    if (!asked) calls.push(raw); else if (!tool) answer = JSON.stringify(messages.filter(m => m.role === 'tool').map(m => m.content));
    const said = tool ? { delta: { tool_calls: [{ index: 0, id: 'call_1', type: 'function', function: { name: asked[1], arguments: asked[2] } }] }, finish_reason: 'tool_calls' }
      : { delta: { content: 'The workflow result.' }, finish_reason: 'stop' };
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.end('data: ' + JSON.stringify({ choices: [said], usage: { prompt_tokens: 2, completion_tokens: 2 } }) + '\n\ndata: [DONE]\n\n');
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + server.address().port;
  const fixture = SidecarFixture.create({ prefix: 'line-desk-', timeoutMs: 30000, env: {
    STARNET_OPENROUTER_KEY: 'fixture', SKYNET_OPENROUTER_KEY: 'fixture', STARNET_OPENROUTER_BASE: base + '/v1', SKYNET_OPENROUTER_BASE: base + '/v1',
    STARNET_DEFAULT_MODEL: 'test/model', SKYNET_DEFAULT_MODEL: 'test/model', STARNET_DEV: '1', SKYNET_DEV: '1',
    STARNET_CRON_TICK_MS: '100', SKYNET_CRON_TICK_MS: '100', STARNET_FULL_ACCESS: '0', SKYNET_FULL_ACCESS: '0', STARNET_AUX_BUDGET: '0', SKYNET_AUX_BUDGET: '0'
  } });
  const whole = floorOf(FLOOR), bare = canonical(Object.assign({}, whole, { props: whole.props.filter(p => p.t !== 'console' || p.agentId !== 'reader') }));
  const api = async (method, route, body, more) => fixture.json(method, route, body, more);
  const jobsOf = async line => (await api('GET', '/api/line-jobs?line=' + encodeURIComponent(line))).body.jobs || [];
  const routine = async id => ((await api('GET', '/api/cron')).body.jobs || []).find(j => j.id === id);
  const until = async (ask, what, ms) => { for (const end = Date.now() + (ms || 15000); ;) { const got = await ask(); if (got) return got; if (Date.now() > end) assert.fail('waited for ' + what + '\n' + fixture.output().slice(-1500)); await sleep(60); } };
  const quiet = async line => until(async () => !(await jobsOf(line)).some(j => /^(running|paused)$/.test(j.status)), 'the jobs of ' + line + ' to end');
  let LINE = {}, page = null;
  // the open station page, as far as the Overseer's tools ask it anything: which line a name means
  async function openPage() {
    const gone = new AbortController(), feed = await fetch(fixture.baseUrl + '/api/channels/events?' + require('./_httpToken.js').sseQuery(fixture.token), { signal: gone.signal });
    const reading = (async () => {
      let buf = '';
      for await (const part of feed.body) {
        buf += Buffer.from(part).toString('utf8');
        for (let end; (end = buf.indexOf('\n')) >= 0; buf = buf.slice(end + 1)) {
          const line = buf.slice(0, end).trim(), e = line.startsWith('data:') ? JSON.parse(line.slice(5)) : null;
          if (e && e.name === 'station.command') await api('POST', '/api/station/ack', { id: e.payload.id, ok: true, result: { lineId: LINE.A, name: 'REPORT', crewed: true, steps: [] } });
        }
      }
    })().catch(e => { if (!gone.signal.aborted) throw e; });
    page = { close: async () => { gone.abort(); await reading; } };
  }
  const text = 'Write the workflow result.';
  const schedule = async (name, when, dockId) => {
    const r = await api('POST', '/api/cron', { name, prompt: text, schedule: when, agentId: 'writer', dockId, model: 'test/model', provider: 'openrouter', runsLine: true });
    assert.ok(r.body.job && r.body.job.id && !r.body.duplicate, name + ': ' + r.text);
    return r.body.job.id;
  };
  // the Overseer uses one of its own station tools: its card is allowed, and what comes back to it is read
  async function overseer(tool, args) {
    const r = await fixture.request('/api/run', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ agentId: 'agent', isTask: true, provider: 'openrouter', model: 'test/model',
      messages: [{ role: 'user', content: 'USE ' + tool + ' ' + JSON.stringify(args) }] }) });
    let buf = '', runId = '';
    answer = '';
    for await (const part of r.body) {
      buf += Buffer.from(part).toString('utf8');
      for (let end; (end = buf.indexOf('\n')) >= 0; buf = buf.slice(end + 1)) {
        const line = buf.slice(0, end).trim(), e = line ? JSON.parse(line) : {};
        if (e.name === 'agent.run.start') runId = e.payload.runId;
        if (e.name === 'permission.prompt') await api('POST', '/api/consent', { runId, promptId: e.payload.promptId, decision: 'once' });
      }
    }
    return answer;
  }
  // every door, one after the other: what it cost and what it said
  async function doors(hook) {
    const out = {};
    await openPage();
    const door = async (name, go) => { const before = calls.length, said = await go(); await quiet(LINE.A); await sleep(150); out[name] = { calls: calls.length - before, said }; };
    await door('send a job', async () => (await api('POST', '/api/routing/sample', { line: LINE.A, text })).body);
    await door('the INBOX card', async () => (await api('POST', '/api/routing/sample', { text })).body);
    await door('a channel', async () => (await api('POST', '/api/dev/inbound', { text, chatId: 'desk' })).body);
    await door('the step test', async () => (await api('POST', '/api/routing/steptest', { line: LINE.A, text, pause: 'none' })).body);
    await door('RUN NOW', async () => { const r = await api('POST', '/api/cron/run', { id: hook.manual }); return { status: r.status, text: r.text }; });
    await door('a webhook', async () => { const r = await api('POST', '/api/hooks/' + hook.id, { order: calls.length }, { headers: { 'X-StarNet-Hook-Key': hook.key } }); return Object.assign({ status: r.status }, r.body); });
    await door('station.test_line', () => overseer('station_test_line', { line: LINE.A, job: text }));
    await door('station.start_line', () => overseer('station_start_line', { line: LINE.A, job: 'Check the figures of the day.', schedule: 'every 7h' }));
    await door('SEND TO', async () => { const r = await api('POST', '/api/routing/sample', { line: LINE.D, text: text + ' ' + calls.length }); await sleep(400); return r.body; });
    await page.close(); page = null;
    return out;
  }
  try {
    await fixture.start();
    await api('POST', '/api/roster', { agents: ['agent', 'writer', 'reader', 'editor'].map(id => ({ agentId: id, approvalMode: id === 'agent' ? 'full' : 'ask', name: id[0].toUpperCase() + id.slice(1), provider: 'openrouter', model: 'test/model' })), updatedAt: Date.now() });
    const { plan } = await publishFloor(fixture, bare);
    assert.deepEqual(plan.errors.filter(e => !e.warn), [], 'the floor compiles');
    LINE = { A: plan.lineOfProp.iA, B: plan.lineOfProp.iB, C: plan.lineOfProp.iC, D: plan.lineOfProp.iD };
    const made = await api('POST', '/api/routing/triggers', { kind: 'webhook', lineId: LINE.A, name: 'desk', config: {} });
    assert.ok(made.body.ok, made.text);
    const hook = { id: made.body.trigger.id, key: made.body.secret, manual: await schedule('By hand', 'every 9h', 'a1') };

    const without = await doors(hook);
    const BARE = /the Fact check step \(READER\) has no desk in its room/i;
    for (const [name, d] of Object.entries(without)) {
      assert.equal(d.calls, name === 'SEND TO' ? 1 : 0, name + ': nothing is paid on a line that cannot finish (SEND TO: the sending line\'s own step): ' + JSON.stringify(d.said).slice(0, 600));
      if (name !== 'SEND TO') assert.match(JSON.stringify(d.said), BARE, name + ': the step and its agent are named');
    }
    const HAND = 'The Fact check step (READER) has no desk in its room, so this line cannot run. Nothing was sent. Add the desk, then send it again.';
    assert.deepEqual([without['send a job'].said.error, without['the step test'].said.error], [HAND, HAND], 'by hand: Build Mode\'s and WORK\'s own words');
    assert.deepEqual(without['a channel'].said.replies, ['⚠ StarNet did not run this message: ' + HAND.replace('The', 'the')], 'a channel: said in the chat, once');
    assert.equal(without['the INBOX card'].said.ok, false);
    assert.ok(without['RUN NOW'].said.status === 400 && /Add the desk, then run it again/.test(without['RUN NOW'].said.text), 'RUN NOW: ' + without['RUN NOW'].said.text);
    assert.equal(without['a webhook'].said.status, 409, 'whoever calls the webhook is told');
    assert.match(without['station.start_line'].said, /Nothing was set\. Add the desk, then set it again/, 'the Overseer sets no start on it');
    assert.equal(((await api('GET', '/api/cron')).body.jobs || []).length, 1, 'and no schedule was made');
    const sent = (await jobsOf(LINE.D))[0], got = (await jobsOf(LINE.A)).filter(j => j.entry === 'sendto');
    assert.equal(sent.status, 'delivered', 'the sending line did its own work');
    assert.ok(got.length === 1 && BARE.test(got[0].stop ? got[0].stop.why : got[0].error), 'the line it sends to says why it took nothing: ' + JSON.stringify(got));
    assert.equal((await jobsOf(LINE.A)).filter(j => j.entry !== 'sendto').length, 0, 'no job was opened for what was never started');

    // SCHEDULES: one for a single time, and one that comes round
    const daily = await schedule('Every morning', 'every 5h', 'a1');
    await api('POST', '/api/cron/arm', { enabled: true });
    const once = await schedule('One time only', 'in 1s', 'a1');
    let before = calls.length;
    const heldOnce = await until(async () => { const j = await routine(once); return j.lastHold && j; }, 'the refused one-time schedule');
    // it came due while the station was off
    const due = async id => {
      await fixture.stop();
      const file = path.join(fixture.workspace, 'cron.jobs.json'), doc = JSON.parse(fs.readFileSync(file, 'utf8'));
      const at = new Date(Date.now() - 1000).toISOString();
      (Array.isArray(doc.jobs) ? doc.jobs : doc).find(j => j.id === id).nextRunAt = at;
      fs.writeFileSync(file, JSON.stringify(doc));
      fs.rmSync(file + '.bak', { force: true });
      await fixture.start();
      return until(async () => { const j = await routine(id); return j.nextRunAt !== at && j; }, 'the schedule to come due');
    };
    const first = await due(daily), second = await due(daily);
    await sleep(600);
    assert.equal(calls.length, before, 'three missed schedules, nothing paid');
    for (const j of [heldOnce, first, second]) {
      assert.deepEqual([j.enabled, j.lastRunAt, j.lastStatus, j.lastError, j.retryCount], [true, null, null, null, 0], j.name + ': it stays on, and nothing about it counts as a failed run');
      assert.equal(j.lastHold.say, 'The Fact check step (READER) had no desk in its room, so it did not run.');
      assert.deepEqual([j.waits, j.waitsAt, j.nextFireAt], ['READER needs a desk in its room', 'SCHEDULES', null]);
      assert.equal(j.waitsWhy, 'the Fact check step (READER) has no desk in its room, so this schedule does not run: add the desk in Build Mode');
    }
    assert.equal(second.lastHold.at, first.lastHold.at, 'the same missed schedule is noted once, not once per run');
    assert.ok(Date.parse(second.nextRunAt) > Date.now(), 'and it has a next time');

    // a way that never reaches the step without a desk: the line runs as before. A COPY split takes both ways: it cannot finish
    before = calls.length;
    let r = await api('POST', '/api/routing/sample', { line: LINE.B, text });
    assert.deepEqual([r.body.ok, calls.length - before], [true, 2], 'a FILTER line runs on the way that has its desks: ' + r.text.slice(0, 400));
    const sorted = await schedule('Sorting', 'every 11h', 'b1');
    before = calls.length;
    r = await api('POST', '/api/cron/run', { id: sorted });
    assert.deepEqual([r.status, calls.length - before, (await routine(sorted)).waits], [200, 2, undefined], 'and so does its schedule');
    before = calls.length;
    r = await api('POST', '/api/routing/sample', { line: LINE.C, text });
    assert.ok(r.status === 409 && BARE.test(r.body.error) && calls.length === before, 'a COPY line: ' + r.text.slice(0, 400));

    // THE DESK IS BACK: the one-time schedule delivers by itself, the other one at its next time, and every door does the whole line
    before = calls.length;
    await publishFloor(fixture, whole);
    const done = await until(async () => { const j = await routine(once); return j.lastRunAt && !j.fireClaim && j; }, 'the one-time schedule to run');
    assert.deepEqual([done.lastStatus, done.lastOutput, done.waits, done.lastHold, calls.length - before], ['ok', 'The workflow result.', undefined, undefined, 2], 'the one-time schedule');
    assert.equal((await routine(daily)).waits, undefined, 'nothing waits any more');
    before = calls.length;
    await due(daily);
    const ran = await until(async () => { const j = await routine(daily); return j.lastRunAt && !j.fireClaim && j; }, 'the schedule to run');
    assert.deepEqual([ran.lastStatus, ran.lastOutput, ran.lastHold, calls.length - before], ['ok', 'The workflow result.', undefined, 2], 'the schedule that comes round');
    await quiet(LINE.A);
    const again = await doors(hook);
    for (const [name, d] of Object.entries(again)) assert.equal(d.calls, name === 'SEND TO' ? 3 : name === 'station.start_line' ? 0 : 2, name + ' with every desk: ' + JSON.stringify(d.said).slice(0, 600));
    assert.ok((await api('GET', '/api/cron')).body.jobs.some(j => /Check the figures/.test(j.name)), 'the Overseer sets its schedule');
    console.log('routing.line-desk: OK, ' + Object.keys(again).length + ' doors and the schedules: nothing is paid on a line that cannot finish, and each does the whole line once the desk is back');
  } finally {
    if (page) await page.close();
    await fixture.dispose();
    server.closeAllConnections();
    await new Promise(r => server.close(r));
  }
})().catch(e => { console.error(e); process.exitCode = 1; });
