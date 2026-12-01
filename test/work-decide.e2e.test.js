/* node test/work-decide.e2e.test.js — THE OWNER'S DM DECIDES THE SAME HELD WORK JOB, ONCE, THROUGH A REAL STATION (GitHub #197).

   One real sidecar over a temp workspace; a local OpenAI-compatible server stands in for every model. A work line (the line-hold rig's
   human-OUTBOX floor, its dock given an OUTBOX) is deployed the way the page deploys it, and three jobs are HELD at its reviewer's gate
   (the reviewer answers VERDICT: blocked). The owner then talks to the LEAD (POST /api/run, the owner's own message), and the scripted
   lead finds work.decide with tool_search and calls it:

     1. "approve <job 1>"            -> job 1 resumes from its saved cursor, the publisher runs ONCE, it is delivered; no new job
     2. the same message again        -> nothing restarts: no provider call for the line, still one job, delivered once
     3. "yes go ahead" (2 held)       -> refused, naming both waiting jobs; nothing decided
     4. "send <job 2> back: shorter"  -> the SAME job goes round again with the note and stops again at the gate; the lead is told so
     5. "stop <job 3>"                -> job 3 is stopped
   Throughout: the line's job list never grows (no decision starts new work). */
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
const belt = (x, y, dir) => ({ x, y, dir });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const textOf = m => typeof m.content === 'string' ? m.content : JSON.stringify(m.content);
const call = (id, name, args) => ({ tool_calls: [{ index: 0, id, type: 'function', function: { name, arguments: JSON.stringify(args) } }] });

function floor() {   // the line-hold rig's human OUTBOX beside a downstream dock, the dock given an OUTBOX of its own (as line-hold.wiring.http)
  const g = geometry({ maxIter: 6 }, 'human OUTBOX beside a downstream dock');
  g.belts.push(belt(17, 4, 'E'), belt(18, 4, 'E'));
  g.props.push({ id: 'p8', t: 'outbox', x: 19, y: 3, w: 2, h: 2 });
  return g;
}

function sse(res, delta, finishReason) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream' });
  res.write('data: ' + JSON.stringify({ choices: [{ delta }] }) + '\n\n');
  res.write('data: ' + JSON.stringify({ choices: [{ delta: {}, finish_reason: finishReason || 'stop' }], usage: { prompt_tokens: 4, completion_tokens: 2, total_tokens: 6 } }) + '\n\n');
  res.end('data: [DONE]\n\n');
}

(async () => {
  const requests = [];   // { model, body }
  let drafts = 0, guessJob = '';
  const server = http.createServer((req, res) => {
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
      // the LEAD: find work.decide, then carry the owner's words to it
      const msgs = body.messages || [];
      let lu = -1; msgs.forEach((m, i) => { if (m && m.role === 'user') lu = i; });
      const n = msgs.slice(lu + 1).filter(m => m && m.role === 'tool').length;
      const said = lu >= 0 ? textOf(msgs[lu]) : '';
      const tag = (said.match(/\[(ok|vague|back|stop)\]/) || [])[1] || 'x';
      const ids = said.match(/job-[a-z0-9]{8,24}/g) || [];
      if (n === 0) return sse(res, call(tag + '_brief', 'brief_proceed', { objective: 'carry the owner\'s decision to the held job', deliverable: 'the decision applied', assumptions: ['the owner named the job'] }), 'tool_calls');
      if (n === 1) return sse(res, call(tag + '_find', 'tool_search', { query: 'decide a held work job' }), 'tool_calls');
      if (n === 2) {
        const args = tag === 'stop' ? { job: ids[0], action: 'stop' }
          : tag === 'back' ? { job: ids[0], action: 'send_back', note: 'make it shorter' }
          : tag === 'vague' ? { job: guessJob, action: 'approve' }   // the model guesses a job the owner never named
          : { job: ids[0], action: 'approve' };
        return sse(res, call(tag + '_dec', 'work_decide', args), 'tool_calls');
      }
      return sse(res, { content: 'Done.' });
    });
  });
  await new Promise(r => server.listen(0, HOST, r));
  const base = 'http://' + HOST + ':' + server.address().port;
  const fixture = SidecarFixture.create({ prefix: 'work-decide-e2e-', timeoutMs: 40000, env: {
    STARNET_DEFAULT_MODEL: '', SKYNET_DEFAULT_MODEL: '', STARNET_OPENROUTER_KEY: '', SKYNET_OPENROUTER_KEY: '', OPENROUTER_KEY: '', OPENROUTER_API_KEY: '',
    STARNET_OPENROUTER_BASE: base + '/api/v1', SKYNET_OPENROUTER_BASE: base + '/api/v1',
    CUSTOM_OPENAI_KEY: 'direct-fixture', CUSTOM_OPENAI_BASE_URL: base + '/v1', SKYNET_FULL_ACCESS: '', SKYNET_AUX_BUDGET: '0', ANTHROPIC_BASE_URL: '',
    STARNET_LIVE_PRICES: '0', STARNET_REFLECTION: '0', STARNET_STUDY: '0', STARNET_FAILURE_REVIEW: '0', STARNET_SKILL_REVIEW: '0',
    STARNET_SKILL_CURATOR: '0', STARNET_THREAD_MINE: '0', STARNET_SCOUT: '0', STARNET_QUEST_REFRESH: '0', STARNET_CREDITS_URL: '', SKYNET_CREDITS_URL: '', STARNET_CLOUD_URL: ''
  } });
  const api = (method, route, body) => fixture.json(method, route, body);
  const job = async id => (await api('GET', '/api/line-jobs/' + id)).body.job;
  const lineModels = from => requests.slice(from).map(r => r.model).filter(m => m !== 'test/model');
  // the NEWEST result for a call id (a stream carries its earlier turns, so an earlier run's same-named call is in the history too)
  const resultOf = (from, callId) => {
    let out = '';
    for (const r of requests.slice(from)) for (const m of (r.body.messages || [])) if (m && m.role === 'tool' && m.tool_call_id === callId) out = textOf(m);
    return out;
  };
  try {
    // the Commander's standing grant for the lead's crew controls (as crew-handoff.e2e); ASK mode, no Full Access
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
    const published = await publishFloor({ json: api }, floorOf(floor()), { label: 'work-decide' });
    A.ok(published.receipt && published.receipt.ok === true, 'the floor deploys: ' + JSON.stringify(published.receipt).slice(0, 200));
    const line = published.plan.lineOfProp.p1;
    const jobsOnLine = async () => (await api('GET', '/api/line-jobs?line=' + encodeURIComponent(line))).body.jobs;

    // ---- three jobs HELD at the reviewer's gate ----
    const held = [];
    for (let i = 1; i <= 3; i++) {
      const sent = await api('POST', '/api/routing/sample', { line, text: 'Write post ' + i + ' about the moon.', name: 'Post ' + i });
      A.eq([sent.status, sent.body.outcome], [502, 'blocked'], 'job ' + i + ' stops at the reviewer\'s gate');
      const j = await job(sent.body.jobId);
      A.eq([j.status, j.continuation && j.continuation.phase], ['held', 'held'], 'job ' + i + ' is HELD for a person');
      held.push(sent.body.jobId);
    }
    const [J1, J2, J3] = held;
    A.eq((await jobsOnLine()).length, 3, 'three jobs on the line');

    const run = async (text) => {
      const r = await fixture.request('/api/run', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
        provider: 'openrouter', model: 'test/model', key: 'fixture-openrouter-key', agentId: 'lead', isTask: true,
        streamId: 'owner-dm', placed: ['workbench', 'studio', 'cabinet'], messages: [{ role: 'user', content: text }] }) });
      const events = (await r.text()).split('\n').filter(Boolean).map(x => { try { return JSON.parse(x); } catch (_) { return null; } }).filter(Boolean);
      const end = events.filter(e => e.name === 'agent.run.end').pop();
      return { status: r.status, reason: end && end.payload && end.payload.reason };
    };

    // ---- 1. the owner approves job 1 by its id: the SAME job resumes, the publisher runs once, it is delivered ----
    let from = requests.length;
    const msg1 = '[ok] yes, approve ' + J1;
    const r1 = await run(msg1);
    A.eq([r1.status, r1.reason], [200, 'done'], 'the owner\'s run finishes');
    const found = resultOf(from, 'ok_find');
    A.ok(/work\.decide|work_decide/.test(found), 'tool_search finds work.decide for the lead: ' + found.slice(0, 200));
    const d1 = resultOf(from, 'ok_dec');
    A.ok(new RegExp('APPROVED ' + J1 + ' .*the SAME job resumed\\. It ended delivered').test(d1), 'work.decide reports the same job resumed and delivered: ' + d1.slice(0, 400));
    A.ok(d1.indexOf(PUBLISHED) >= 0, '...with what came out');
    A.eq(lineModels(from), ['publish-model'], 'the line made exactly one provider call: the publisher, from the saved cursor');
    const j1 = await job(J1);
    A.eq([j1.status, j1.outcome, j1.continuation && j1.continuation.decisions.length], ['delivered', 'delivered', 1], 'job 1 is delivered, with one decision on record');
    A.ok(/^owner-[a-f0-9]{32}$/.test(j1.continuation.decisions[0].token), 'the decision carries the owner-message token: ' + j1.continuation.decisions[0].token);
    A.eq((await jobsOnLine()).length, 3, 'no new job was started');

    // ---- 2. the same message delivered again: nothing restarts ----
    from = requests.length;
    const r2 = await run(msg1);
    A.eq(r2.reason, 'done', 'the duplicate run finishes');
    const d2 = resultOf(from, 'ok_dec');
    A.ok(/Nothing was restarted/.test(d2), 'the duplicate is told nothing restarted: ' + d2.slice(0, 300));
    A.eq(lineModels(from), [], 'and the line made NO provider call');
    A.eq([(await job(J1)).status, (await job(J1)).continuation.decisions.length, (await jobsOnLine()).length], ['delivered', 1, 3], 'job 1 is still delivered once, one decision, three jobs');

    // ---- 3. two jobs waiting and the owner names neither: refused, naming both ----
    from = requests.length;
    guessJob = J2;
    await run('[vague] yes go ahead');
    const d3 = resultOf(from, 'vague_dec');
    A.ok(/NOT DECIDED/.test(d3) && d3.indexOf(J2) >= 0 && d3.indexOf(J3) >= 0, 'the lead is refused and told both waiting jobs: ' + d3.slice(0, 300));
    A.eq([lineModels(from), (await job(J2)).status, (await job(J3)).status], [[], 'held', 'held'], 'nothing was decided: no line call, both still held');

    // ---- 4. send job 2 back with the owner's note: the SAME job goes round and stops again at the gate ----
    from = requests.length;
    const rev2 = (await job(J2)).continuation.revision;
    await run('[back] send ' + J2 + ' back, make it shorter');
    const d4 = resultOf(from, 'back_dec');
    A.ok(new RegExp('SENT BACK ' + J2 + ' .*stopped again, at a later gate').test(d4), 'the lead hears the job went round and stopped again: ' + d4.slice(0, 400));
    A.eq(lineModels(from), ['draft-model', 'review-model'], 'the drafter redid it and the reviewer looked again — nothing else');
    const drafterSaw = requests.slice(from).find(r => r.model === 'draft-model');
    A.ok(drafterSaw && JSON.stringify(drafterSaw.body.messages).indexOf('make it shorter') >= 0, 'the drafter was handed the owner\'s note');
    const j2 = await job(J2);
    A.ok(j2.status === 'held' && j2.continuation.revision > rev2, 'job 2 is the same job, held again at a later checkpoint (' + rev2 + ' -> ' + j2.continuation.revision + ')');

    // ---- 5. stop job 3 ----
    from = requests.length;
    await run('[stop] stop ' + J3);
    const d5 = resultOf(from, 'stop_dec');
    A.ok(new RegExp('^STOPPED ' + J3).test(d5), 'the lead stops job 3: ' + d5.slice(0, 200));
    const j3 = await job(J3);
    A.ok(j3.status !== 'held' && j3.status !== 'running', 'job 3 is no longer waiting (it is ' + j3.status + ')');
    A.eq(lineModels(from), [], 'stopping bought nothing');
    A.eq((await jobsOnLine()).length, 3, 'still three jobs on the line: no decision started new work');
  } finally {
    await fixture.dispose();
    await new Promise(r => server.close(r));
  }
  A.report('work-decide.e2e');
})().catch(e => { console.log('FAIL: work-decide.e2e threw — ' + (e && e.stack || e)); process.exit(1); });
