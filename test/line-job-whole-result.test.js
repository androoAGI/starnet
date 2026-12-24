/* node test/line-job-whole-result.test.js — A FINISHED RESULT IS WHOLE, OR SAYS THAT IT IS CUT (12-24). A job record keeps 12,000 characters;
   a workflow's long report ended in the middle of a word on its page, in Copy, in Save to app and in the library, and nothing said so. */
'use strict';
const A = require('./_assert.js');
const vm = require('vm');
const S = require('./helpers/source.js');
const J = require('../sidecar/routing/linejobs.js');
const report = 'Report\n' + 'word '.repeat(5000) + 'THE END';
let state = J.start({ jobs: [] }, { id: 'job-abcdefgh12', line: 'l1', text: 'write', streamId: 's1', at: 1 });
state = J.finish(state.state || state, 'job-abcdefgh12', { status: 'delivered', outcome: 'succeeded', at: 2, usd: 0, output: report, runs: [{ runId: 'r2', agentId: 'a', reason: 'done' }, { runId: 'r1', agentId: 'b', reason: 'done' }] });
state = state.state || state;
const job = J.get(state, 'job-abcdefgh12');
A.eq([job.status, job.output.length], ['delivered', J.MAX_OUTPUT], 'the record itself stays small');

let rows = [{ role: 'user', content: report }, { role: 'assistant', content: 'I will write it.' }, { role: 'assistant', content: report }], asked = [];
const ctx = vm.createContext({ lineJobs: state, LineJobs: Object.assign({}, J, { withBill: j => j }), lineJobsStorageIssue: null, lineJobsStorageStatus: () => 'ok', lineJobsRefreshForRead() {}, withRerun: j => j, billedRow: r => r, runStore: { latest: () => null },
  lineReplyRows: (s, r) => { asked.push(s + '/' + r); return rows; }, respondJson: (res, code, body) => { res.code = code; res.body = body; },
  readBody: async () => '{"kind":"example"}', lineJobsSet: () => job, failNote() {}, Date, LineResume: { stuck: () => false } });
vm.runInContext(S.sidecarFunctionSource('handleLineJobId'), ctx);
const ask = async (method, tail) => { const res = {}; await ctx.handleLineJobId({ method }, res, ['', job.id, tail]); return res.body.job.output; };
(async () => {
  A.eq(await ask('GET'), report, 'the page gets the whole report');
  A.eq(asked, ['s1/r2'], 'read from the reply of the last step');
  A.eq(await ask('POST', '/note'), report, 'and keeps it after a note');
  rows = [{ role: 'assistant', content: 'something else' }];
  const cut = await ask('GET');
  A.ok(cut.startsWith(job.output) && /first 12,000 characters\. The rest is no longer in the logbook\.\]$/.test(cut), 'a reply that is gone: the text says that it is cut');
  A.ok(/Open this workflow result in Work to read all of it\.\]$/.test(J.whole(job).output), 'a list of many jobs reads nothing and says where the rest is');
  A.ok(/Open this workflow result in Work/.test(J.whole(job, () => [{ role: 'assistant', content: report }], 20000).output), 'so does an app that cannot hold it all');
  A.eq(J.whole(job, () => [{ role: 'assistant', content: report }], 100000).output, report, 'one that can gets everything');
  const short = Object.assign({}, job, { output: 'fine' });
  A.ok(J.whole(short, () => { throw new Error('never read'); }) === short && J.whole(null) === null, 'a short result is left alone and nothing is read for it');
  A.report('line-job-whole-result');
})().catch(e => { console.error(e); process.exit(1); });
