'use strict';
/* node test/workflow-faults.soak.http.test.js — A WORK LINE UNDER FAULTS, ONE AT A TIME, ON A REAL STATION (GitHub #189, #191, #177).

   One real sidecar over a temp workspace (never a real profile), a local OpenAI-compatible model standing in for the provider, and a real
   line started the way a person starts it, through Send a Job (POST /api/routing/sample):

       INBOX -> DRAFTER (the worker) -> REVIEWER -> LOOP gate -> PUBLISHER -> OUTBOX

   The model is scripted per stage: it can be made to WAIT (so the station is caught in the middle of a stage), to refuse, or to answer
   BLOCKED. Each fault is injected alone:

     clean        the job rides every stage and delivers
     kill-entry   the station process is killed while the worker is in its first model call
     kill-hop     ... and while the reviewer is in its model call
     no-start     a stage cannot start: its provider refuses the key / its agent left the crew / its agent has no model
     blocked      the reviewer answers VERDICT: blocked, so the job is held for a person
     restart      the station restarts while the job is held
     decide       a stale decision, the real one, the same one again, a different one afterwards
     kill-resume  the station is killed while the stage a person approved is in its model call
     spent        the reviewer never approves and the gate runs out of passes (both gate policies)

   and at EVERY moment the station is looked at (moment() below) four things must hold:

     1 THE RECORD TELLS THE TRUTH. While a stage is working, the saved job record (the API's and the file on disk) is 'running' and names
       that stage — its run, its agent, its bay — beside every stage that already ran, and the run's own recovery journal names the job,
       the line and the bay it is working at. All of it is there BEFORE the stage's first model call. A job nobody is working on is never
       'running'.
     2 A FAILURE NAMES ITS CAUSE. A job that did not deliver says why in the cause's own words and names the stage: never only a
       generic "did not finish".
     3 THE SAME JOB, ONCE. A restart, a repeated decision and a late decision never make a second job and never buy a stage twice: the
       provider calls are counted at every moment.
     4 NOTHING REACHES THE OUTBOX UNAPPROVED. The deliverables library lists the job only once it is delivered, and a job a reviewer
       blocked is delivered only after a person approved it. Work a spent gate sends on is said as unapproved, in words, on its record. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const A = require('./_assert.js');
const { SidecarFixture } = require('./helpers/sidecar-fixture.js');
const { geometry, AFTER } = require('./helpers/line-hold-rig.js');
const { floorOf, publishFloor } = require('./helpers/saved-floor.js');

const BLOCKED = 'This is not safe to publish.\nVERDICT: blocked', APPROVED = 'Looks good.\nVERDICT: approved', REVISE = 'Not yet.\nVERDICT: revise';
const KEY_REFUSED = 'Incorrect API key provided: sk-soak-revoked';
const MODELS = ['draft-model', 'review-model', 'publish-model'];
const STAGE = { 'draft-model': { agentId: 'drafter', dockId: 'p2' }, 'review-model': { agentId: 'reviewer', dockId: 'p3' }, 'publish-model': { agentId: 'publisher', dockId: 'p6' } };
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  /* ---- the scripted provider ---- */
  const calls = [];              // every chat call, in order: the model asked
  const waiting = [];            // calls the script is holding open
  const script = { reply: { 'draft-model': 'A first draft of the post.', 'review-model': APPROVED, 'publish-model': 'The post is live.' }, hold: {}, refuse: {} };
  const upstream = http.createServer((req, res) => {
    if (!req.url.includes('/chat/completions')) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify(req.url.includes('/models') ? { data: MODELS.map(id => ({ id, context_length: 8000 })) } : { ok: true }));
    }
    let raw = ''; req.on('data', d => { raw += d; });
    req.on('end', async () => {
      const model = JSON.parse(raw).model;
      calls.push(model);
      if (script.refuse[model]) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ error: { message: script.refuse[model], type: 'invalid_request_error', code: 'invalid_api_key' } }));
      }
      if (script.hold[model]) { script.hold[model] = false; await new Promise(release => waiting.push({ model, release, res })); }
      if (res.destroyed) return;
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.end('data: ' + JSON.stringify({ choices: [{ delta: { content: script.reply[model] }, finish_reason: 'stop' }], usage: { prompt_tokens: 40, completion_tokens: 20 } }) + '\n\ndata: [DONE]\n\n');
    });
  });
  await new Promise(resolve => upstream.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + upstream.address().port;
  const fixture = SidecarFixture.create({ prefix: 'workflow-faults-', timeoutMs: 40000, env: {
    STARNET_DEFAULT_MODEL: '', SKYNET_DEFAULT_MODEL: '', STARNET_OPENROUTER_KEY: '', SKYNET_OPENROUTER_KEY: '',
    CUSTOM_OPENAI_KEY: 'direct-fixture', CUSTOM_OPENAI_BASE_URL: base + '/v1',
    STARNET_LIVE_PRICES: '0', STARNET_REFLECTION: '0', STARNET_STUDY: '0', STARNET_FAILURE_REVIEW: '0', STARNET_SKILL_REVIEW: '0',
    STARNET_SKILL_CURATOR: '0', STARNET_THREAD_MINE: '0', STARNET_SCOUT: '0', STARNET_QUEST_REFRESH: '0', STARNET_CREDITS_URL: '', STARNET_CLOUD_URL: ''
  } });
  const api = (method, route, body) => fixture.json(method, route, body);
  const paid = () => calls.length;
  // the script holds the NEXT call of `model` open; resolves when that call has arrived (the stage is now in its first model call)
  const caught = async model => {
    script.hold[model] = true;
    return async () => {
      for (let i = 0; i < 400; i++) { const w = waiting.find(x => x.model === model && !x.seen); if (w) { w.seen = true; return w; } await sleep(50); }
      throw new Error('the ' + model + ' stage never reached its model call; calls so far: ' + calls.join(', '));
    };
  };
  const letGo = () => { for (const w of waiting.splice(0)) w.release(); };

  const AGENTS = [{ agentId: 'drafter', name: 'Drafter', system: 'Draft.', provider: 'custom', model: 'draft-model' },
    { agentId: 'reviewer', name: 'Reviewer', system: 'Review.', provider: 'custom', model: 'review-model' },
    { agentId: 'publisher', name: 'Publisher', system: 'Publish.', provider: 'custom', model: 'publish-model' }];
  const crew = async agents => assert.equal((await api('POST', '/api/roster', { agents: agents || AGENTS, updatedAt: Date.now() })).status, 200);
  const boot = async () => { await api('POST', '/api/memory/config', { reflectEnabled: false, studyEnabled: false, failureReviewEnabled: false }); await crew(); };

  let line = '';
  const jobsOf = async text => ((await api('GET', '/api/line-jobs?limit=100&line=' + encodeURIComponent(line))).body.jobs || []).filter(j => j.text === text);
  const record = async id => (await api('GET', '/api/line-jobs/' + id)).body.job;
  const onDisk = id => { const raw = JSON.parse(fs.readFileSync(path.join(fixture.workspace, 'line-jobs.json'), 'utf8')); return (raw.jobs || []).find(j => j.id === id) || null; };
  const journalOf = runId => {
    const dir = path.join(fixture.workspace, '.run-journal');
    for (const f of (fs.existsSync(dir) ? fs.readdirSync(dir) : [])) {
      if (!f.endsWith('.jsonl')) continue;
      let first; try { first = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8').split('\n')[0]); } catch (_) { continue; }
      if (first && first.type === 'begin' && first.payload && first.payload.runId === runId) return first.payload;
    }
    return null;
  };
  // the job's row in the deliverables library (the OUTBOX's library), or null: { status: 'produced' | 'failed' | 'stopped', output }
  const libraryRow = async id => { const b = (await api('GET', '/api/deliverables')).body; return ((b && (b.deliverables || b.items || b.rows)) || []).find(r => r && r.id === 'line:' + id) || null; };
  const until = async (id, pred, what) => {
    for (let i = 0; i < 240; i++) { const j = await record(id); if (j && pred(j)) return j; await sleep(125); }
    const z = await record(id);
    throw new Error('timed out waiting for ' + what + ': ' + JSON.stringify(z && { status: z.status, stop: z.stop, error: z.error, stages: z.stages }));
  };
  // Send a Job. The route answers when the job settles or parks; a station killed under it never answers, which is the fault.
  const send = text => api('POST', '/api/routing/sample', { line, text, name: 'Post' }).catch(error => ({ status: 0, body: {}, dead: String(error && error.message || error) }));
  const idOf = async text => { for (let i = 0; i < 200; i++) { const js = await jobsOf(text); if (js.length) return js[0].id; await sleep(50); } throw new Error('the job never got a record: ' + text); };

  /* ---- THE FOUR INVARIANTS, AT ONE MOMENT ----
     m: { text (the job as sent), ids (every record that may exist for it, oldest first), live (the model whose stage is in its call
          now, or null), ran (the models whose stages finished, in order), status, cause (a regex its failure sentence must match) +
          stage (the agent it must name), paid (provider calls so far), approvedBy ('reviewer' | 'person' | null: who approved a delivery),
          unapproved (the delivered work is said as unapproved) } */
  async function moment(label, m) {
    const id = m.ids[m.ids.length - 1];
    const j = await record(id), disk = onDisk(id);
    // 3 — the same job, once
    A.eq((await jobsOf(m.text)).map(x => x.id).sort(), m.ids.slice().sort(), label + ' · [3] exactly the job records this fault may leave: ' + m.ids.length);
    A.eq(paid(), m.paid, label + ' · [3] provider calls so far (no stage bought twice, nothing bought by a restart or a repeat)');
    // 1 — the record tells the truth
    A.eq(j.status, m.status, label + ' · [1] the record says ' + m.status);
    A.eq(disk && disk.status, m.status, label + ' · [1] and so does the file on disk');
    const stages = Array.isArray(j.stages) ? j.stages : null;
    if (m.live) {
      const want = (m.ran || []).map(x => [STAGE[x].agentId, STAGE[x].dockId, 'done']).concat([[STAGE[m.live].agentId, STAGE[m.live].dockId, 'running']]);
      A.eq(stages && stages.map(s => [s.agentId, s.dockId, s.state]), want, label + ' · [1] the record names every stage that ran and the one working now, with its bay');
      A.eq(disk && Array.isArray(disk.stages) && disk.stages.map(s => [s.agentId, s.dockId, s.state]), want, label + ' · [1] durably: the same stages are in the saved file before the model answered');
      const now = stages && stages[stages.length - 1];
      A.ok(now && /^[A-Za-z0-9_.:-]{8,120}$/.test(String(now.runId)), label + ' · [1] the working stage names its run: ' + (now && now.runId));
      A.eq([j.id, j.line, j.intakeId, !!j.streamId], [id, line, 'p1', true], label + ' · [1] the record binds the job to its line, its INBOX and its stream');
      const begin = now ? journalOf(now.runId) : null;
      A.eq(begin && [begin.agentId, begin.dockId, begin.lineId, begin.lineJobId], [STAGE[m.live].agentId, STAGE[m.live].dockId, line, id],
        label + ' · [1] the run\'s BEGIN journal names its agent, its bay, its line and its job');
    } else {
      A.ok(j.status !== 'running', label + ' · [1] no stage is working, so the record is not "running"');
      if (m.ran && stages) A.eq(stages.filter(s => s.state === 'done').map(s => s.agentId), m.ran.map(x => STAGE[x].agentId), label + ' · [1] the stages that finished are still named');
    }
    // 2 — a failure names its cause
    if (m.cause) {
      const said = String((j.stop && j.stop.why) || j.error || '');
      A.ok(m.cause.test(said), label + ' · [2] the failure says its real cause (' + m.cause + '): "' + said + '"');
      if (m.stage) A.ok(new RegExp(m.stage, 'i').test(said) || (j.stop && j.stop.agentId === m.stage.toLowerCase()), label + ' · [2] and names the stage (' + m.stage + '): "' + said + '"');
      A.eq(String(j.error || ''), said, label + ' · [2] the record\'s error is the same sentence as its stop');
    }
    // 4 — nothing reaches the OUTBOX unapproved
    const row = await libraryRow(id);
    A.eq(!!row && row.status === 'produced', m.status === 'delivered', label + ' · [4] the deliverables library files the job as produced only when it is delivered');
    if (m.status === 'running' || m.status === 'held' || m.status === 'interrupted') {
      A.eq([row, String(j.output || '')], [null, ''], label + ' · [4] a job that is out, held or interrupted is in no library and shows no output');
    } else if (m.status !== 'delivered') {
      // a job that ended short may show what its stages made, but only as a failed or stopped row whose text carries the stop
      A.ok(!row || row.status === 'failed' || row.status === 'stopped', label + ' · [4] a job that ended short is never filed as produced: ' + (row && row.status));
      A.ok(!String(j.output || '').trim() || /⚠/.test(j.output) || m.status === 'stopped', label + ' · [4] and any text it keeps carries the stop note: "' + String(j.output || '').slice(-160) + '"');
    } else if (m.unapproved) A.ok(/unapproved|without (a|an) approv|nobody approved|ran out of/i.test(String(j.unapproved || '')), label + ' · [4] work a spent gate sent on is said as unapproved: "' + j.unapproved + '"');
    else {
      A.ok(m.approvedBy === 'reviewer' || m.approvedBy === 'person', label + ' · [4] a delivery has an approver');
      A.eq(String(j.unapproved || ''), '', label + ' · [4] and is not marked unapproved');
      if (m.approvedBy === 'person') A.ok(j.continuation.decisions.some(d => d.action === 'approve' && d.state === 'complete'), label + ' · [4] the person\'s APPROVE is on the record');
    }
    return j;
  }

  try {
    await fixture.start();
    await boot();
    const published = await publishFloor({ json: api }, floorOf(geometry({ maxIter: 2 }, AFTER)), { label: 'the review line' });
    line = published.plan.lineOfProp.p1;
    let n = paid();

    /* ---- clean: every stage caught in its call, then delivered ---- */
    {
      const text = 'clean: write a post about the moon';
      const at = { d: await caught('draft-model'), r: await caught('review-model'), p: await caught('publish-model') };
      const sent = send(text);
      const id = await idOf(text), m = { text, ids: [id] };
      let w = await at.d();
      await moment('clean, worker in its first call', Object.assign({}, m, { live: 'draft-model', ran: [], status: 'running', paid: n + 1 }));
      w.release(); w = await at.r();
      await moment('clean, reviewer in its call', Object.assign({}, m, { live: 'review-model', ran: ['draft-model'], status: 'running', paid: n + 2 }));
      w.release(); w = await at.p();
      await moment('clean, publisher in its call', Object.assign({}, m, { live: 'publish-model', ran: ['draft-model', 'review-model'], status: 'running', paid: n + 3 }));
      w.release();
      const answer = await sent;
      A.eq([answer.status, answer.body.ok, answer.body.jobId], [200, true, id], 'clean · the route answers delivered, naming the same job');
      const j = await moment('clean, settled', Object.assign({}, m, { live: null, status: 'delivered', paid: n + 3, approvedBy: 'reviewer' }));
      A.eq(j.runs.map(r => [r.agentId, r.dockId, r.outcome]), [['publisher', 'p6', 'succeeded'], ['reviewer', 'p3', 'succeeded'], ['drafter', 'p2', 'succeeded']], 'clean · the finished record lists its three stages, newest first');
      n = paid();
    }

    /* ---- kill-entry / kill-hop: the station dies in the middle of a stage ---- */
    for (const [name, model, ran] of [['kill-entry', 'draft-model', []], ['kill-hop', 'review-model', ['draft-model']]]) {
      const text = name + ': write a post about the tide';
      const at = await caught(model);
      const sent = send(text);
      const id = await idOf(text), m = { text, ids: [id] };
      await at();
      await moment(name + ', the stage in its call', Object.assign({}, m, { live: model, ran, status: 'running', paid: n + ran.length + 1 }));
      await fixture.crash();
      letGo();
      await sent;
      await fixture.start();
      await boot();
      await sleep(1500);   // boot's own quiet window: nothing may be bought for a job the station stopped under
      const who = STAGE[model].agentId;
      const j = await moment(name + ', after the restart', Object.assign({}, m, { live: null, ran, status: 'interrupted', paid: n + ran.length + 1,
        cause: /station stopped/i, stage: who }));
      A.eq((j.stages || []).map(s => [s.agentId, s.state]), ran.map(x => [STAGE[x].agentId, 'done']).concat([[who, 'interrupted']]), name + ' · the record keeps what ran and says which stage the station stopped in');
      A.eq([j.stop && j.stop.code, j.stop && j.stop.agentId, j.stop && j.stop.dockId], ['restart', who, STAGE[model].dockId], name + ' · its stop is the restart, at that stage and bay');
      A.eq(j.runs.map(r => [r.agentId, r.outcome]), [[who, 'interrupted']].concat(ran.slice().reverse().map(x => [STAGE[x].agentId, 'succeeded'])), name + ' · and lists them as its steps, newest first');
      /* THE CALL THE STATION DIED IN HAS NO KNOWN CHARGE, and the shipped daily limit cannot be checked without it: the station pauses
         every line until a person settles that one call (SETTINGS › SPENDING LIMITS). That is the station's rule, and this is what it must
         say: "send it again" is refused with that cause and its way out, it buys nothing, and the call it names is the interrupted
         stage's own run. Settled, the same resend delivers as a NEW job that points at the interrupted one. */
      const cutRun = ((j.stages || []).find(s => s.state === 'interrupted') || {}).runId;
      const open = (((await api('GET', '/api/budget/status')).body.unsettled) || []).map(r => r.runId);
      A.eq(open, [cutRun], name + ' · the one call with no settled charge is the interrupted stage\'s own run');
      const refused = await api('POST', '/api/routing/sample', { line, text, name: 'Post', retryOf: id });
      const refusedJob = refused.body.jobId ? await record(refused.body.jobId) : {};
      A.eq([refused.status, refused.body.ok, paid()], [502, false, n + ran.length + 1], name + ' · sending it again while that charge is open is refused, and buys nothing');
      A.ok(/no settled charge/i.test(String(refusedJob.error)) && /SPENDING LIMITS/.test(String(refusedJob.error)) && /drafter/i.test(String(refusedJob.error)),
        name + ' · [2] the refused job says the real cause, its way out and the stage: "' + refusedJob.error + '"');
      A.eq([refusedJob.retryOf, refusedJob.status, ((await libraryRow(refused.body.jobId)) || {}).status === 'produced'], [id, 'problem', false], name + ' · [4] the refused resend delivered nothing');
      const settled = await fixture.deskJson('POST', '/api/budget/settle', { runId: cutRun, usd: 0 });
      A.eq(settled.status, 200, name + ' · the person settles the interrupted call\'s charge at the desk');
      const again = await api('POST', '/api/routing/sample', { line, text, name: 'Post', retryOf: id });
      A.eq([again.status, again.body.ok], [200, true], name + ' · sending it again now delivers (the route said: ' + String(again.body.error || '') + ')');
      const retry = await record(again.body.jobId);
      A.eq([retry.retryOf, retry.status, (await record(id)).status], [id, 'delivered', 'interrupted'], name + ' · the new job names the one it re-ran, which stays interrupted');
      A.eq((await jobsOf(text)).map(x => x.id).sort(), [id, refused.body.jobId, again.body.jobId].sort(), name + ' · [3] three records in all: the interrupted job, the refused resend, the delivered one');
      n = paid();
    }

    /* ---- no-start: a stage cannot start ---- */
    {
      // the reviewer's provider refuses its key
      let text = 'no-start key: write a post about the wind';
      script.refuse['review-model'] = KEY_REFUSED;
      let answer = await send(text), id = await idOf(text);
      script.refuse['review-model'] = '';
      A.eq([answer.status, answer.body.ok, answer.body.jobId], [502, false, id], 'no-start key · the route says the job did not deliver');
      const after = paid();
      A.ok(after >= n + 2, 'no-start key · the worker ran and the reviewer\'s provider was asked');
      await moment('no-start key', { text, ids: [id], live: null, ran: ['draft-model'], status: 'problem', paid: after, cause: /Incorrect API key provided|invalid_api_key|401/i, stage: 'Reviewer' });
      n = paid();

      // the reviewer left the crew while the worker was in its call
      text = 'no-start crew: write a post about the rain';
      let at = await caught('draft-model');
      let sent = send(text); id = await idOf(text);
      let w = await at();
      await crew(AGENTS.filter(a => a.agentId !== 'reviewer'));
      w.release();
      answer = await sent;
      await crew();
      A.eq([answer.status, answer.body.ok], [502, false], 'no-start crew · the route says the job did not deliver');
      await moment('no-start crew', { text, ids: [id], live: null, ran: ['draft-model'], status: 'problem', paid: n + 1, cause: /not (in|on) the (live )?(roster|crew)|no longer (in|on) the crew|is not configured/i, stage: 'reviewer' });
      n = paid();

      // the reviewer has no model
      text = 'no-start model: write a post about the snow';
      at = await caught('draft-model');
      sent = send(text); id = await idOf(text);
      w = await at();
      await crew(AGENTS.map(a => a.agentId === 'reviewer' ? Object.assign({}, a, { model: '' }) : a));
      w.release();
      answer = await sent;
      await crew();
      A.eq([answer.status, answer.body.ok], [502, false], 'no-start model · the route says the job did not deliver');
      await moment('no-start model', { text, ids: [id], live: null, ran: ['draft-model'], status: 'problem', paid: n + 1, cause: /no (roster |provider\/)?model|model is (not )?(set|configured)|has no model/i, stage: 'reviewer' });
      n = paid();
    }

    /* ---- blocked -> held -> restart -> stale, real, repeated and late decisions ---- */
    {
      const text = 'blocked: write a post about the sea';
      script.reply['review-model'] = BLOCKED;
      const answer = await send(text), id = await idOf(text), m = { text, ids: [id] };
      A.eq([answer.status, answer.body.outcome, answer.body.jobId], [502, 'blocked', id], 'blocked · the route says the job is blocked, naming the job');
      let j = await moment('blocked, held', Object.assign({}, m, { live: null, ran: ['draft-model', 'review-model'], status: 'held', paid: n + 2, cause: /blocked/i }));
      const b = j.continuation.binding;
      A.eq([b.jobId, b.lineId, b.intakeId, b.streamId, j.continuation.attempts.length], [id, line, 'p1', j.streamId, 2], 'blocked · the hold is bound to this job, line, INBOX and stream, with both stages recorded');
      const heldRevision = j.continuation.revision, saved = JSON.stringify(j);

      await fixture.restart();
      await boot();
      await sleep(1500);
      j = await moment('held, after a restart', Object.assign({}, m, { live: null, ran: ['draft-model', 'review-model'], status: 'held', paid: n + 2, cause: /blocked/i }));
      A.eq(JSON.stringify(j), saved, 'restart · the held job is byte for byte the saved one');

      const decide = body => api('POST', '/api/line-jobs/' + id + '/decision', body);
      const stale = await decide({ action: 'approve', token: 'tok-stale', revision: heldRevision + 7, note: '' });
      A.ok(stale.status === 409 || stale.status === 400, 'decide · a decision for a revision the job is not at is refused: ' + stale.status);
      await moment('held, after a stale decision', Object.assign({}, m, { live: null, ran: ['draft-model', 'review-model'], status: 'held', paid: n + 2, cause: /blocked/i }));

      const at = await caught('publish-model');
      const real = await decide({ action: 'approve', token: 'tok-approve', revision: heldRevision, note: '' });
      A.eq([real.status, real.body.ok], [202, true], 'decide · APPROVE is claimed and carried on');
      const w = await at();
      // the same decision again WHILE its stage is working: the saved receipt, nothing bought
      const during = await decide({ action: 'approve', token: 'tok-approve', revision: heldRevision, note: '' });
      A.ok(during.status === 200 || during.status === 202, 'decide · the same decision again while its stage works is not an error: ' + during.status);
      await moment('approved, publisher in its call', Object.assign({}, m, { live: 'publish-model', ran: ['draft-model', 'review-model'], status: 'running', paid: n + 3 }));
      w.release();
      await until(id, x => x.status === 'delivered', 'the delivery');
      j = await moment('approved, delivered', Object.assign({}, m, { live: null, status: 'delivered', paid: n + 3, approvedBy: 'person' }));
      const dup = await decide({ action: 'approve', token: 'tok-approve', revision: heldRevision, note: '' });
      A.eq([dup.status, dup.body.replayed], [200, true], 'decide · the same decision after the delivery is its saved receipt');
      const late = await decide({ action: 'send_back', token: 'tok-late', revision: heldRevision, note: 'one more pass' });
      A.eq(late.status, 409, 'decide · a different decision on the finished job is refused');
      await sleep(800);
      await moment('after a repeated and a late decision', Object.assign({}, m, { live: null, status: 'delivered', paid: n + 3, approvedBy: 'person' }));
      await fixture.restart();
      await boot();
      await sleep(1200);
      await moment('delivered, after another restart', Object.assign({}, m, { live: null, status: 'delivered', paid: n + 3, approvedBy: 'person' }));
      n = paid();
    }

    /* ---- kill-resume: the station dies while the stage a person approved is in its call ---- */
    {
      const text = 'kill-resume: write a post about the fog';
      await send(text);
      const id = await idOf(text), m = { text, ids: [id] };
      let j = await record(id);
      A.eq(j.status, 'held', 'kill-resume · the job is held');
      const revision = j.continuation.revision;
      const at = await caught('publish-model');
      const real = await api('POST', '/api/line-jobs/' + id + '/decision', { action: 'approve', token: 'tok-kr', revision, note: '' });
      A.eq(real.status, 202, 'kill-resume · APPROVE is claimed');
      await at();
      await moment('kill-resume, publisher in its call', Object.assign({}, m, { live: 'publish-model', ran: ['draft-model', 'review-model'], status: 'running', paid: n + 3 }));
      await fixture.crash();
      letGo();
      await fixture.start();
      await boot();
      await sleep(1500);
      j = await moment('kill-resume, after the restart', Object.assign({}, m, { live: null, ran: ['draft-model', 'review-model'], status: 'interrupted', paid: n + 3,
        cause: /station stopped/i, stage: 'publisher' }));
      A.eq((j.stages || []).map(s => [s.agentId, s.state]), [['drafter', 'done'], ['reviewer', 'done'], ['publisher', 'uncertain']], 'kill-resume · the approved stage is uncertain: it may have been bought, so nothing runs it again');
      const again = await api('POST', '/api/line-jobs/' + id + '/decision', { action: 'approve', token: 'tok-kr', revision, note: '' });
      await sleep(1200);
      A.ok(again.status !== 202, 'kill-resume · the same APPROVE after the restart starts nothing: ' + again.status);
      await moment('kill-resume, the decision repeated after the restart', Object.assign({}, m, { live: null, ran: ['draft-model', 'review-model'], status: 'interrupted', paid: n + 3, cause: /station stopped/i, stage: 'publisher' }));
      const stop = await api('POST', '/api/line-jobs/' + id + '/stop', {});
      A.eq(stop.status, 200, 'kill-resume · STOP closes it');
      await moment('kill-resume, stopped by a person', Object.assign({}, m, { live: null, status: 'stopped', paid: n + 3, cause: /stopped/i }));
      // the call the station died in is settled by the person, as after any crash (the lines stay paused until then)
      const cutRun = (j.stages.find(s => s.state === 'uncertain') || {}).runId;
      A.eq((((await api('GET', '/api/budget/status')).body.unsettled) || []).map(r => r.runId), [cutRun], 'kill-resume · the one call with no settled charge is the uncertain stage\'s own run');
      A.eq((await fixture.deskJson('POST', '/api/budget/settle', { runId: cutRun, usd: 0 })).status, 200, 'kill-resume · the person settles it');
      n = paid();
    }

    /* ---- spent: the reviewer never approves and the gate runs out of passes ---- */
    {
      // the gate's own default (send on): the work reaches the OUTBOX, and its record says nobody approved it
      let text = 'spent send: write a post about the dust';
      script.reply['review-model'] = REVISE;
      let answer = await send(text), id = await idOf(text);
      A.eq([answer.status, answer.body.ok], [200, true], 'spent send · the gate\'s default sends the work on');
      const after = paid();
      const j = await moment('spent send', { text, ids: [id], live: null, status: 'delivered', paid: after, unapproved: true });
      A.eq(answer.body.unapproved, j.unapproved, 'spent send · the route\'s answer carries the same words');
      n = paid();

      // the gate told to HOLD when its passes run out: nothing reaches the OUTBOX until a person decides
      await publishFloor({ json: api }, floorOf(geometry({ maxIter: 2, onSpent: 'hold' }, AFTER)), { label: 'the review line, holding' });
      text = 'spent hold: write a post about the ash';
      answer = await send(text); id = await idOf(text);
      A.eq([answer.status, answer.body.outcome], [502, 'blocked'], 'spent hold · the job is held for a person');
      const held = await moment('spent hold', { text, ids: [id], live: null, status: 'held', paid: paid(), cause: /pass|approv/i });
      A.eq(held.continuation.hold.reason, 'spent', 'spent hold · the hold says its passes ran out');
      const stop = await api('DELETE', '/api/line-jobs/' + id);
      A.eq([stop.status, (await record(id)).status], [200, 'stopped'], 'spent hold · STOP ends it');
    }
    A.report('workflow-faults.soak.http');
  } finally {
    letGo();
    await fixture.dispose();
    await new Promise(resolve => upstream.close(resolve));
  }
})().catch(error => { console.error(error && error.stack || error); process.exitCode = 1; });
