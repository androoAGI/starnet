/* node test/line-job-whole-result.test.js — A FINISHED RESULT IS WHOLE, OR SAYS THAT IT IS CUT (12-24). A job record keeps 12,000 characters;
   a workflow's long report ended in the middle of a word on its page, in Copy, in Save to app and in the library, and nothing said so.
   The whole text is not always the last step's reply: a reviewer who only approves hands on the writer's. */
'use strict';
const A = require('./_assert.js');
const vm = require('vm');
const S = require('./helpers/source.js');
const J = require('../sidecar/routing/linejobs.js');
const P = require('../frontend/app/pipeline.js');
const { makeRouter } = require('../sidecar/routing/router.js');
const { makeChainRunner } = require('../sidecar/routing/chain.js');
const report = 'Report\n' + 'word '.repeat(5000) + 'THE END';
const jobOf = (output, runs, streamId = 's1') => {
  const s = J.start({ jobs: [] }, { id: 'job-abcdefgh12', line: 'l1', text: 'write', streamId, at: 1 });
  const done = J.finish(s.state || s, 'job-abcdefgh12', { status: 'delivered', outcome: 'succeeded', at: 2, usd: 0, output, runs });
  return done.state || done;
};
const state = jobOf(report, [{ runId: 'r2', agentId: 'a', reason: 'done' }, { runId: 'r1', agentId: 'b', reason: 'done' }]);
const job = J.get(state, 'job-abcdefgh12');
A.eq([job.status, job.output.length], ['delivered', J.MAX_OUTPUT], 'the record itself stays small');

let rows = [{ role: 'user', content: report }, { role: 'assistant', content: 'I will write it.' }, { role: 'assistant', content: report }], asked = [];
const ctx = vm.createContext({ lineJobs: state, LineJobs: Object.assign({}, J, { withBill: j => j }), lineJobsStorageIssue: null, lineJobsStorageStatus: () => 'ok', lineJobsRefreshForRead() {}, withRerun: j => j, billedRow: r => r, runStore: { latest: () => null },
  lineReplyRows: (s, r) => { asked.push(s + '/' + r); return rows; }, respondJson: (res, code, body) => { res.code = code; res.body = body; },
  readBody: async () => '{"kind":"example"}', lineJobsSet: () => job, failNote() {}, Date, LineResume: { stuck: () => false } });
vm.runInContext(S.sidecarFunctionSource('handleLineJobId'), ctx);
const ask = async (method, tail) => { const res = {}; await ctx.handleLineJobId({ method }, res, ['', job.id, tail]); return res.body.job.output; };

/* THE REAL WALK: writer > reviewer > review gate > OUTBOX, by the router and the chain; what the job's page then gets of the delivered text */
const belt = (x, y, dir) => ({ x, y, dir });
function floor(max) {
  const belts = [belt(1, 4, 'E'), belt(2, 4, 'E'), belt(5, 4, 'E'), belt(6, 4, 'E'), belt(7, 4, 'E'), belt(10, 4, 'E'), belt(11, 4, 'E'), belt(12, 4, 'E'), belt(13, 4, 'E'), belt(14, 4, 'E'), belt(12, 3, 'N'), belt(12, 2, 'N'), belt(12, 1, 'W')];
  for (let x = 11; x >= 6; x--) belts.push(belt(x, 1, 'W'));
  belts.push(belt(5, 1, 'S'), belt(5, 2, 'S'));
  return { props: [{ id: 'p1', t: 'intake', x: 0, y: 4, w: 1, h: 1 }, { id: 'p2', t: 'bay', x: 3, y: 3, w: 2, h: 2, agentId: 'writer' }, { id: 'p3', t: 'bay', x: 8, y: 3, w: 2, h: 2, agentId: 'reviewer' },
    { id: 'p5', t: 'loop', x: 12, y: 4, w: 1, h: 1, done: 'E', maxIter: max, when: 'approved' }, { id: 'p6', t: 'outbox', x: 15, y: 3, w: 2, h: 2 }], belts };
}
async function reviewed(max, review, second) {
  const router = makeRouter(), plan = P.compileRoutingPlan(floor(max));
  A.ok(router.setPlan(plan).ok, 'the floor is a line');
  const log = [{ runId: 'r0', agentId: 'writer', text: report }];
  const c = makeChainRunner({ nextAgent: (a, x) => router.chainNext(a, x), stepAgent: (a, x) => router.chainStep(a, x), fanSiblings: a => router.fanSiblings(a), lineOfAgent: a => router.lineOfAgent(a), loopGateAfter: (a, l) => router.loopGateAfter(a, l),
    getTag: () => 'general', emit() {}, now: () => 1, setTimer: () => 0,
    runAgent: async ({ agentId }) => { const n = log.length, text = agentId === 'writer' ? second : typeof review === 'function' ? review(n) : review; log.push({ runId: 'r' + n, agentId, text }); return { text, usd: 0.01 }; } });
  const res = await c.advance({ agentId: 'writer', text: report, originalText: 'write a report', lineId: P.lineOf(plan, plan.bays[0].agentId), runId: 'r0' });
  const j = J.get(jobOf(res.text, log.slice().reverse().map(r => ({ runId: r.runId, agentId: r.agentId, reason: 'done' }))), 'job-abcdefgh12');
  return { delivered: res.text, got: J.whole(j, (s, run) => log.filter(r => r.runId === run).map(r => ({ role: 'assistant', content: r.text }))).output };
}

(async () => {
  A.eq(await ask('GET'), report, 'the page gets the whole report');
  A.eq([...new Set(asked)], ['s1/r2'], 'read from the reply of the last step');
  A.eq(await ask('POST', '/note'), report, 'and keeps it after a note');
  rows = [{ role: 'assistant', content: 'something else' }];
  const cut = await ask('GET');
  A.ok(cut.startsWith(job.output) && /first 12,000 characters\. The rest was not found in the logbook\.\]$/.test(cut), 'a reply that is not there: the text says that it is cut');
  A.ok(/Open this workflow result in Work to read all of it\.\]$/.test(J.whole(job).output), 'a list of many jobs reads nothing and says where the rest is');
  const short = Object.assign({}, job, { output: 'fine' });
  A.ok(J.whole(short, () => { throw new Error('never read'); }) === short && J.whole(null) === null, 'a short result is left alone and nothing is read for it');

  for (const [name, review] of [['Looks good.', 'Looks good.\nVERDICT: approved'], ['only the VERDICT line', 'VERDICT: approved'], ['the report again', report + '\n\nVERDICT: approved']]) {
    const r = await reviewed(3, review);
    A.ok(r.delivered === report && r.got === report, 'a reviewer who approves with ' + name + ': the whole report and nothing else');
  }
  const newer = report.replace('THE END', 'THE SECOND END');
  const again = await reviewed(3, n => n === 1 ? 'Say more.\nVERDICT: revise' : 'VERDICT: approved', newer);
  A.ok(again.delivered === newer && again.got === newer, 'two versions that begin alike: the one that was approved');
  const spent = await reviewed(1, report + '\nVERDICT: revise', report);
  A.ok(/^\[LOOP — exhausted/.test(spent.got) && spent.got === spent.delivered, 'passes used up: the whole reply, under the line the review loop put above it');

  // A MERGE sent straight out: the head of each branch is the station's
  const merged = (parts, texts, streamId) => { const j = J.get(jobOf(P.joinPayload(parts), Object.keys(texts).map(id => ({ runId: id, agentId: 'x', dockId: 'd-' + id, reason: 'done' })), streamId), 'job-abcdefgh12');
    return J.whole(j, (s, run) => texts[run] ? [{ role: 'assistant', content: texts[run] }] : []).output; };
  const a = 'First part. ' + 'aaaa '.repeat(1500), b = 'Second part. ' + 'bbbb '.repeat(3000) + 'THE END', parts = [{ agentId: 'ann', text: a }, { agentId: 'bo', text: b }];
  A.eq(merged(parts, { r2: b, r1: a }), P.joinPayload(parts), 'cut inside the last branch: all of it');
  const early = merged([parts[1], parts[0]], { r2: a, r1: b });
  A.ok(/Open the steps of this job in Work to read the rest\.\]$/.test(early), 'cut inside an earlier branch: it says where the rest is, not that it is gone');
  A.ok(/not found in the logbook/.test(merged([parts[1], parts[0]], { r2: a, r1: '' })), 'and does not send anybody to steps that hold nothing');
  const twin = 'The same beginning. ' + 'cccc '.repeat(3000), cutTwin = merged([{ agentId: 'ann', text: 'x' }, { agentId: 'bo', text: twin + 'ONE' }], { r2: twin + 'ONE', r1: twin + 'TWO' });
  A.ok(/Open the steps/.test(cutTwin), 'two replies that begin alike are never mixed up');
  // WHO WROTE IT: only when it is known, and only named when it was not the last step
  const by = (output, texts) => { const j = J.get(jobOf(output, Object.keys(texts).map(id => ({ runId: id, agentId: id, reason: 'done' }))), 'job-abcdefgh12'), n = J.named(j, (s, run) => [{ role: 'assistant', content: texts[run] }]); return [n.writerRunId, n === j]; };
  A.eq(by('Sunday at ten.', { last: 'Looks good.\nVERDICT: approved', first: 'Sunday at ten.' }), ['first', false], 'a short result is known too');
  A.eq(by('Sunday.', { last: 'Looks good.\nVERDICT: approved', first: 'Sunday. Or Monday?' }), [undefined, true], 'a reply that only begins alike did not write it');
  A.eq(by('Sunday.', { last: 'Sunday.', first: 'Sunday.' }), [undefined, true], 'the last step said it itself');
  A.eq(by(P.joinPayload([{ agentId: 'ann', text: 'one' }, { agentId: 'bo', text: 'two' }]), { last: 'two', first: 'one' }), [undefined, true], 'a merge has no one writer');
  A.report('line-job-whole-result');
})().catch(e => { console.error(e); process.exit(1); });
