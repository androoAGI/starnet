'use strict';
/* node test/feedback-to-writer.e2e.test.js — FEEDBACK GOES TO WHOEVER WROTE THE RESULT (12-24). A writer hands to a reviewer who only
   answers "Looks good. VERDICT: approved": the line delivers the writer's text, and NEEDS CHANGES, KEEP THIS STYLE and the rating taught
   the reviewer. A real sidecar runs the job; the pages' own functions then say whom they would teach. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const vm = require('node:vm');
const S = require('./helpers/source.js');
const { SidecarFixture } = require('./helpers/sidecar-fixture.js');
const { floorOf, publishFloor } = require('./helpers/saved-floor.js');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const DRAFT = 'Grow Together! Join our community garden. Everyone is welcome.';

// the page's own choice of the run to rate and to keep the style of
function pages(job, answer) {
  const win = read('frontend/app/windows/workflows.js'), at = win.indexOf('  const writerOf = job =>'), end = win.indexOf('  const lastDockOf = job =>', at);
  assert.ok(at > 0 && end > at, 'the Work window asks who wrote the result');
  const page = vm.runInNewContext('(() => {' + win.slice(at, end) + '; return writerOf; })()');
  const panel = read('frontend/app/workflowpanel.js').match(/  const writerOf = mine => [^\n]*/);
  assert.ok(panel, 'the Build mode panel asks who wrote the result');
  const mine = { runs: answer.runs, writer: answer.delivered.writer || null };
  return { page, window: page(job).agentId, panel: vm.runInNewContext('(() => {' + panel[0] + '\nreturn writerOf; })()')(mine).agentId };
}

// what TO REVIEW keeps of a delivered run
function folded(delivered) {
  let kept = null;
  const ctx = vm.createContext({ ready: () => true, state: {}, setState() {}, save() {}, Returns: { fold: (s, rows) => { kept = rows[0]; } }, Date });
  vm.runInContext(S.functionSourceIn(read('frontend/app/returnstore.js'), 'foldRow') + '\nthis.foldRow = foldRow;', ctx);
  ctx.foldRow(delivered);
  return { runId: kept.runId, agentId: kept.agentId, jobId: kept.jobId };
}

async function station(review, fn) {
  const provider = http.createServer((req, res) => {
    let raw = ''; req.on('data', d => { raw += d; }); req.on('end', () => {
      if (!req.url.includes('/chat/completions')) { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ data: ['agent', 'writer', 'reviewer'].map(id => ({ id: id + '-fixture', context_length: 32000 })) })); }
      const body = JSON.parse(raw), fix = /You tune AI work lines/.test(JSON.stringify(body.messages[0]));
      const content = fix ? '{"diagnosis":"d","fixes":[{"step":"w","does":"Write less.","why":"w"}]}' : body.model === 'reviewer-fixture' ? review : DRAFT;
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.end('data: ' + JSON.stringify({ choices: [{ delta: { content }, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 30 } }) + '\n\ndata: [DONE]\n\n');
    });
  });
  await new Promise(resolve => provider.listen(0, '127.0.0.1', resolve));
  const f = SidecarFixture.create({ prefix: 'feedback-writer-', timeoutMs: 30000, env: { SKYNET_OPENROUTER_KEY: '', STARNET_OPENROUTER_KEY: '', SKYNET_DEFAULT_MODEL: '', STARNET_DEFAULT_MODEL: '',
    CUSTOM_OPENAI_BASE_URL: 'http://127.0.0.1:' + provider.address().port + '/v1', CUSTOM_OPENAI_KEY: 'local-fixture' } });
  try {
    await f.start();
    const agents = ['agent', 'writer', 'reviewer'].map(id => ({ agentId: id, name: id, system: 'Do the task.', provider: 'custom', model: id + '-fixture' }));
    assert.equal((await f.json('POST', '/api/roster', { agents, updatedAt: Date.now() })).status, 200);
    const belts = [1, 2, 5, 6, 7, 10, 11, 12, 13, 14].map(x => ({ x, y: 4, dir: 'E' })).concat([3, 2, 1].map(y => ({ x: 12, y, dir: y === 1 ? 'W' : 'N' })),
      [11, 10, 9, 8, 7, 6].map(x => ({ x, y: 1, dir: 'W' })), [1, 2].map(y => ({ x: 5, y, dir: 'S' })), [{ x: 5, y: 3, dir: 'W' }]);   // from the review gate back to the writer
    await publishFloor(f, floorOf({ belts, props: [{ id: 'i', t: 'intake', x: 0, y: 4, w: 1, h: 1 },
      { id: 'w', t: 'bay', x: 3, y: 3, w: 2, h: 2, agentId: 'writer', role: 'WRITER', brief: 'Write it.' },
      { id: 'r', t: 'bay', x: 8, y: 3, w: 2, h: 2, agentId: 'reviewer', role: 'REVIEWER', brief: 'Review it. End with VERDICT: approved or VERDICT: revise.' },
      { id: 'g', t: 'loop', x: 12, y: 4, w: 1, h: 1, done: 'E', maxIter: 2, when: 'approved' }, { id: 'o', t: 'outbox', x: 15, y: 3, w: 2, h: 2 }] }));
    const sample = await f.json('POST', '/api/routing/sample', { text: 'Invite people to the garden.' });
    assert.equal(sample.status, 200, JSON.stringify(sample.body));
    assert.deepEqual(sample.body.runs.map(r => r.agentId), ['reviewer', 'writer'], 'one pass, newest first');
    const job = (await f.json('GET', '/api/line-jobs/' + sample.body.jobId)).body.job;
    const taught = async id => JSON.stringify((await f.json('GET', '/api/memory/records?agent=' + id)).body);
    await fn({ f, sample: sample.body, job, taught });
  } finally { await f.dispose(); await new Promise(resolve => provider.close(resolve)); }
}

test('a reviewer who only approves: the writer is taught, by every page and by the station', async () => {
  await station('Looks good.\nVERDICT: approved', async ({ f, sample, job, taught }) => {
    assert.equal(job.output, DRAFT, 'the result is the writer\'s text');
    assert.equal(sample.delivered.agentId, 'reviewer', 'who finished the last step is still said');
    assert.equal(sample.delivered.writer && sample.delivered.writer.agentId, 'writer', 'and who wrote it');
    assert.deepEqual(folded(sample.delivered), { runId: sample.runs[1].runId, agentId: 'writer', jobId: job.id }, 'the rating in TO REVIEW is the writer\'s, and finds the files of the job');
    const p = pages(job, sample);
    assert.deepEqual([p.window, p.panel], ['writer', 'writer'], 'both pages mean the writer');
    // a style kept on the reviewer's step before stays there, so that PUT IT BACK finds it; put back, the writer is meant again
    const old = Object.assign({}, job, { notes: [{ kind: 'example', dockId: 'r' }] });
    assert.equal(p.page(old).agentId, 'reviewer');
    assert.equal(p.page(Object.assign({}, old, { notes: old.notes.concat({ kind: 'putback', dockId: 'r' }) })).agentId, 'writer');
    const words = 'Far too cheerful for our newsletter.';
    const r = await f.json('POST', '/api/routing/fix-suggest', { complaint: words, jobId: job.id, job: job.text, result: job.output, steps: [{ dockId: 'w', role: 'WRITER', does: 'Write it.', output: DRAFT }] });
    assert.equal(r.body.feedbackMemory && r.body.feedbackMemory.stored, true, JSON.stringify(r.body));
    assert.ok((await taught('writer')).includes(words), 'NEEDS CHANGES is in the writer\'s notebook');
    assert.ok(!(await taught('reviewer')).includes(words), 'and not in the reviewer\'s');
  });
});

test('a reviewer who writes the result anew is the one who is taught', async () => {
  await station('Come and dig with us on Sunday.\nVERDICT: approved', async ({ sample, job }) => {
    assert.match(job.output, /^Come and dig/);
    assert.equal(sample.delivered.writer, undefined);
    assert.equal(folded(sample.delivered).agentId, 'reviewer');
    const p = pages(job, sample);
    assert.deepEqual([p.window, p.panel], ['reviewer', 'reviewer']);
  });
});

test('the Build mode panel names the job, so NEEDS CHANGES is kept as in Work', () => {
  let body = null;
  const ctx = vm.createContext({ Map, S: { stepOut: {}, draft: {} }, stepOut: {}, prop: () => ({}), nameOf: x => x, blurIn() {}, H: { sfx() {}, flashTip() {} }, $: () => null, paint() {}, schedule() {}, api: (u, m, b) => { body = b; return new Promise(() => {}); } });
  vm.runInContext(S.functionSourceIn(read('frontend/app/workflowpanel.js'), 'askFixes') + '\nthis.askFixes = askFixes;', ctx);
  ctx.askFixes({ stamp: 1, text: 'write', output: DRAFT, jobId: 'job-abcdefgh12', runs: [{ runId: 'r1', agentId: 'writer', dockId: 'w' }] }, 'Too long.', 'Too long.');
  assert.equal(body && body.jobId, 'job-abcdefgh12');
  assert.match(read('frontend/app/build.js'), /finSampleRes = \{ key, stamp: Date\.now\(\), view,[\s\S]{0,400}jobId: response\?\.jobId \|\| null/, 'and gets it from the answer to its own run');
});
