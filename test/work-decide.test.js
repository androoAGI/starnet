/* node test/work-decide.test.js — THE OWNER'S WORD ON A HELD WORK JOB, CARRIED BY THE LEAD (sidecar/tools/builtin/work-decide.js; GitHub #197).

   A work line held a job at a reviewer's gate; the owner answered in the paired DM. The lead's work.decide applies that answer to
   the SAME held job through the WORKFLOWS window's one decision core, exactly once. Asserted with fake deps (the core's own
   exactly-once is line-hold.decision.test / line-hold.wiring.http): only the owner's message decides; the owner names the job (or it
   is the only one waiting); send_back carries a note; a job no longer held is never restarted; the same message decides once (the
   same token, a replay answers the saved receipt; a token reused at a later stop is a stale reply); the wait reports how it ended;
   and the source wiring in index.js. */
'use strict';
const A = require('./_assert.js');
const { makeWorkDecideTools } = require('../sidecar/tools/builtin/work-decide.js');
const { sidecarSourceFiles } = require('./helpers/source.js');

const JOB = 'job-1a2b3c4d5e', OTHER = 'job-9z8y7x6w5v';
const heldRow = (id, extra) => Object.assign({ id, line: 'etsy', name: 'Etsy listing line', text: 'list the mug', status: 'held',
  hold: { reason: 'review', why: 'the reviewer wants a person to look at the photos', allowed: ['approve', 'send_back', 'stop'], revision: 7 } }, extra || {});

function world(o) {
  const s = { jobs: (o && o.jobs) || [heldRow(JOB)], calls: [], words: (o && o.words) || 'yes approve ' + JOB, owner: !(o && o.notOwner), turn: (o && o.turn) || 'stream-1' };
  s.receipts = new Map();
  s.after = (o && o.after) || (j => Object.assign({}, j, { status: 'done', outcome: 'delivered', output: 'listed: https://etsy.example/mug', hold: undefined }));
  const deps = {
    listJobs: () => s.jobs.slice(),
    getJob: id => s.jobs.find(j => j.id === id) || null,
    resume: async (id, body) => {
      s.calls.push(Object.assign({ id }, body));
      const fp = [id, body.revision, body.action, body.note].join('|');
      const prior = s.receipts.get(body.token);
      if (prior && prior !== fp) return { ok: false, code: 409, error: 'that token was already used for a different decision — read the job again' };
      if (prior) return { ok: true, code: 200, replayed: true };
      s.receipts.set(body.token, fp);
      const i = s.jobs.findIndex(j => j.id === id);
      s.jobs[i] = Object.assign({}, s.jobs[i], { status: 'running', hold: undefined });
      s.finish = () => { s.jobs[i] = s.after(s.jobs[i]); };
      return { ok: true, code: 200 };
    },
    ownerSpoke: () => s.owner ? { ok: true } : { ok: false, why: 'a worker run' },
    ownerWords: () => s.words,
    turnKey: () => s.turn + '\0' + s.words,
    now: (() => { let t = 0; return () => (t += 1000); })(),
    sleep: async () => { if (s.finish) s.finish(); }
  };
  s.tools = makeWorkDecideTools(deps);
  s.decide = args => s.tools.decideTool.run(args, {});
  return s;
}

(async () => {
  // ---- the list ----
  {
    const w = world();
    const r = await w.tools.decideTool.run({}, {});
    const rows = JSON.parse(r.content);
    A.eq([rows.length, rows[0].job, rows[0].allowed, rows[0].revision], [1, JOB, ['approve', 'send_back', 'stop'], 7], 'work.decide with no action lists the held job, what may be decided and its checkpoint');
    w.jobs = [Object.assign(heldRow(JOB), { status: 'done', hold: undefined })];
    A.eq((await w.tools.decideTool.run({}, {})).content, 'No WORK job is waiting for a decision.', 'nothing held, nothing listed');
    A.eq([w.tools.decideTool.taintLocked, w.tools.decideTool.requiresConsent, w.tools.decideTool.capability], [true, false, 'orchestrator'], 'work.decide is a lead (orchestrator) tool, taint-locked');
  }

  // ---- 1. the owner's approve resumes THAT job, once, and reports how it ended ----
  {
    const w = world();
    const r = await w.decide({ job: JOB, action: 'approve' });
    A.eq(w.calls.length, 1, 'the core was called once');
    A.eq([w.calls[0].id, w.calls[0].action, w.calls[0].revision, w.calls[0].note], [JOB, 'approve', 7, ''], '...for the SAME job, at the checkpoint it is held on');
    A.ok(/^owner-[a-f0-9]{32}$/.test(w.calls[0].token), 'with a token minted from the owner\'s message: ' + w.calls[0].token);
    A.ok(!r.isError && /APPROVED job-1a2b3c4d5e .*the SAME job resumed\. It ended done \(delivered\)/.test(r.content), 'and reports how the resumed job ended: ' + r.content);
    A.ok(/etsy\.example\/mug/.test(r.content), '...with what came out');
    A.eq(w.jobs.length, 1, 'no new job was started');

    // the same message delivered again (a Discord redelivery, or the lead calling twice): the same decision, nothing restarts
    w.jobs[0] = heldRow(JOB);   // even if a later read still shows it held
    const again = await w.decide({ job: JOB, action: 'approve' });
    A.eq(w.calls[1].token, w.calls[0].token, 'the same message mints the same token');
    A.ok(/Already decided by this same message/.test(again.content) && /Nothing was restarted/.test(again.content), 'a replay answers the saved decision: ' + again.content);
  }

  // ---- 2. a stale reply: the job moved on to a later stop; the old message cannot decide the new hold ----
  {
    const w = world({ after: j => Object.assign({}, j, { status: 'held', hold: { reason: 'review', why: 'the second reviewer wants a look', allowed: ['approve', 'stop'], revision: 11 } }) });
    const first = await w.decide({ job: JOB, action: 'approve' });
    A.ok(/stopped again, at a later gate: the second reviewer wants a look/.test(first.content), 'a resumed job held again says where: ' + first.content);
    const stale = await w.decide({ job: JOB, action: 'approve' });
    A.eq(w.calls[1].revision, 11, 'the lead tried the new checkpoint');
    A.ok(/already decided job-1a2b3c4d5e once/.test(stale.content) && /needs a new answer from the owner/.test(stale.content), 'the old message is refused at the new hold: ' + stale.content);
    A.eq(w.jobs[0].status, 'held', '...and the job still waits');
    const fresh = world({ words: 'ok approve that one too ' + JOB, turn: 'stream-1' });
    fresh.jobs = w.jobs.slice();
    await fresh.decide({ job: JOB, action: 'approve' });
    A.ok(fresh.calls[0].token !== w.calls[0].token, 'a NEW owner message mints a new token, so it can decide the new hold');
  }

  // ---- 3. a job that is not waiting any more is never restarted ----
  {
    const w = world({ jobs: [heldRow(OTHER), Object.assign(heldRow(JOB), { status: 'done', hold: undefined })] });
    const r = await w.decide({ job: JOB, action: 'approve' });
    A.ok(/is not waiting for a decision any more \(it is done\)\. Nothing was restarted/.test(r.content), 'a decided job is said, not restarted: ' + r.content);
    A.eq(w.calls.length, 0, '...and the core is never called');
  }

  // ---- 4. only the owner decides ----
  {
    const w = world({ notOwner: true });
    const r = await w.decide({ job: JOB, action: 'approve' });
    A.ok(r.isError && /only the owner's own message can decide/.test(r.content) && /a worker run/.test(r.content), 'a run the owner did not start cannot decide: ' + r.content);
    A.eq(w.calls.length, 0, '...and nothing is called');
  }

  // ---- 5. the owner names the job; the model never picks which job a "yes" was about ----
  {
    const two = [heldRow(JOB), heldRow(OTHER, { line: 'tiktok', name: 'TikTok line' })];
    const w = world({ jobs: two, words: 'yes go ahead' });
    const r = await w.decide({ job: JOB, action: 'approve' });
    A.ok(r.isError && /does not name job-1a2b3c4d5e, and 2 jobs are waiting/.test(r.content) && /job-9z8y7x6w5v on TikTok line/.test(r.content), 'two held, none named: refused with both ids: ' + r.content);
    A.eq(w.calls.length, 0, '...nothing decided');
    const short = world({ jobs: two, words: 'approve 1a2b3c4d5e please' });
    A.ok(!(await short.decide({ job: JOB, action: 'approve' })).isError, 'the id without its job- prefix names it');
    const only = world({ words: 'yes go ahead' });
    A.ok(!(await only.decide({ job: JOB, action: 'approve' })).isError, 'the only job waiting needs no id');
    const wrong = world({ words: 'yes go ahead' });
    A.ok((await wrong.decide({ job: OTHER, action: 'approve' })).isError, 'an id the owner never said, for a job that is not the one waiting, is refused');
  }

  // ---- 6. arguments ----
  {
    const w = world({ words: 'send ' + JOB + ' back, the photos are too dark' });
    A.ok((await w.decide({ job: JOB, action: 'send_back' })).isError, 'send_back without a note is refused');
    const sb = await w.decide({ job: JOB, action: 'send back', note: 'the photos are too dark', wait: false });
    A.eq([w.calls[0].action, w.calls[0].note], ['send_back', 'the photos are too dark'], 'send back carries the owner\'s note');
    A.ok(/SENT BACK .* It is running/.test(sb.content), 'without wait it says the job is running: ' + sb.content);
    const st = world({ jobs: [heldRow(JOB, { hold: { why: 'x', allowed: ['approve', 'stop'], revision: 3 } })], words: 'stop ' + JOB });
    A.ok(/not allowed at this stop/.test((await st.decide({ job: JOB, action: 'send_back', note: 'n' })).content), 'an action the stop does not allow is refused');
    A.ok(/^STOPPED job-1a2b3c4d5e/.test((await st.decide({ job: JOB, action: 'stop' })).content), 'stop stops it');
    A.ok((await w.decide({ job: 'job-../x', action: 'approve' })).isError, 'a malformed id is refused');
    A.ok((await w.decide({ job: JOB, action: 'delete' })).isError, 'an unknown action is refused');
  }

  // ---- 7. a core refusal is passed on, never dressed up ----
  {
    const w = world();
    w.tools = makeWorkDecideTools({ listJobs: () => w.jobs, getJob: id => w.jobs.find(j => j.id === id), ownerSpoke: () => ({ ok: true }), ownerWords: () => JOB, turnKey: () => 't',
      resume: async () => ({ ok: false, code: 409, error: 'the station\'s authority changed while it waited', refused: true }) });
    const r = await w.tools.decideTool.run({ job: JOB, action: 'approve' }, {});
    A.ok(r.isError && /authority changed while it waited\. job-1a2b3c4d5e is still waiting/.test(r.content), 'the core\'s refusal is said: ' + r.content);
  }

  // ---- source: index.js wires the tools to the WORKFLOWS window's one decision core, owner-gated ----
  {
    const idx = (sidecarSourceFiles().find(f => f.rel === 'sidecar/index.js') || {}).text || '';
    A.ok(/makeWorkDecideTools\(\{[\s\S]{0,400}resume: async \(id, body\) => \{ const r = lineResume\.resume\(id, body\)/.test(idx), 'work.decide calls lineResume.resume, the window\'s decision core');
    A.ok(/ownerSpoke: \(\) => \{[\s\S]{0,700}TrustedLearning\.eligible\(origin\)/.test(idx), 'the owner gate is TrustedLearning\'s "who gave this directive"');
    A.ok(/turnKey: \(\) => String\(streamId \|\| ''\) \+ '\\0' \+ String\(latestUserText\(messages\)/.test(idx), 'the token is keyed to the stream and the owner\'s own message');
  }
  A.report('work-decide.test');
})().catch(e => { console.log('FAIL: work-decide.test threw — ' + (e && e.stack || e)); process.exit(1); });
