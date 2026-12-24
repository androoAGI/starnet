/* node test/needs-changes-long-result.test.js — NEEDS CHANGES ON A LONG RESULT ASKS (12-24). The page held the whole result and sent all of it, with the
   whole reply of every step; past 131,072 bytes the station answered "bad json", asked nobody and did not keep what the person had written. */
'use strict';
const A = require('./_assert.js');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { Readable } = require('stream');
const S = require('./helpers/source.js');
const LineFix = require('../sidecar/routing/linefix.js');
const { readBody } = require('../sidecar/http-body.js');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const WORDS = 'слишком длинно';

// what each page really sends, from a job of `n` steps with a result and replies of 45,000 characters
function sent(file, unit, n) {
  const long = unit.repeat(Math.ceil(45000 / unit.length)).slice(0, 45000), out = {}, runs = [];
  for (let i = 0; i < n; i++) { runs.unshift({ runId: 'r' + i, agentId: 'a', dockId: 'p' + i }); out['r' + i] = { output: long }; }
  const prop = id => ({ role: 'WRITER', label: '', agentId: 'a', brief: unit.repeat(2000).slice(0, 2000), hands: 'a report', id });
  const job = { id: 'job-abcdefgh12', jobId: 'job-abcdefgh12', stamp: 5, text: unit.repeat(2000).slice(0, 2000), output: long, runs };
  let body = null;
  const post = b => { body = b; return new Promise(() => {}); };
  const ctx = vm.createContext({ Map, S: { stepOut: out, draft: {} }, stepOut: out, prop, stationOf: () => ({ propById: prop }), nameOf: x => x, sfx() {}, notify(t) { throw new Error(t); }, blurIn() {}, schedule() {}, paint() {}, $: () => null,
    H: { sfx() {}, flashTip(t) { throw new Error(t); } }, postJSON: (url, b) => post(b), api: (url, m, b) => post(b) });
  vm.runInContext(S.functionSourceIn(read(file), 'askFixes') + '\nthis.askFixes = askFixes;', ctx);
  ctx.askFixes(job, file.includes('windows') ? {} : WORDS, WORDS);
  return JSON.stringify(body);
}
// the station's own route, reading that body with its own limit
async function answer(text) {
  const kept = [], prompts = [], res = { writeHead(code) { this.code = code; }, end(t) { this.body = JSON.parse(t); } };
  const ctx = vm.createContext({ LineFix, readBody, String, JSON, Object, lineJobs: {}, lineReplyRows: () => [], LineJobs: { writer: require('../sidecar/routing/linejobs.js').writer, isId: x => /^job-/.test(x), get: () => ({ text: 'write', runs: [{ runId: 'r9', agentId: 'a' }] }) },
    recordFeedbackMemory: async f => { kept.push(f.words); return { stored: true }; }, stationOneShot: async p => { prompts.push(p.user); return { ok: true, out: '{"diagnosis":"d","fixes":[{"step":"p0","does":"Write less.","why":"w"}]}', usd: 0, model: 'm' }; } });
  vm.runInContext(S.sidecarFunctionSource('handleRoutingFixSuggest') + '\nthis.run = handleRoutingFixSuggest;', ctx);
  await ctx.run(Readable.from([Buffer.from(text)]), res);
  return { code: res.code, body: res.body, kept, prompt: prompts[0] || '' };
}
(async () => {
  for (const file of ['frontend/app/windows/workflows.js', 'frontend/app/workflowpanel.js']) for (const [name, unit] of [['English', 'A sentence of it. '], ['Russian', 'Предложение. '], ['Japanese', '報告書の一文です。']]) for (const n of [1, 30]) {
    const r = await answer(sent(file, unit, n)), at = path.basename(file) + ', ' + name + ', ' + n + ' steps: ';
    A.eq([r.code, r.body.ok, r.body.fixes && r.body.fixes.length], [200, true, 1], at + 'the model is asked and its change comes back');
    A.ok(r.prompt.includes(WORDS) && r.prompt.includes(unit.repeat(20).trim()), at + 'with the words and the beginning of the result');
    A.eq(r.prompt.split('…[cut]').length - 1, 1 + Math.min(n, 12), at + 'the result and every step say that they go on');
    A.eq(r.kept, [WORDS], at + 'the complaint is kept');
  }
  const bad = await answer('{"complaint":"x');
  A.ok(bad.code === 400 && !/json/i.test(bad.body.error) && /Try again/.test(bad.body.error), 'a request that cannot be read is answered in plain words');
  A.report('needs-changes-long-result');
})().catch(e => { console.error(e); process.exit(1); });
