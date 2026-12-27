/* node test/vision-run-attribution.test.js — image_analyze / browser.vision on the managed route (support 12-10: three
   gpt-5.5 vision calls inside a routine reached the cloud ledger as spend of NO run, and went out with no spend check, so
   a run at its PER RUN cap could keep paying for pictures).
   1) a StarNet post carries x-starnet-run-id; no other route ever names a run id (never to a third party);
   2) a vision call asks spendStop first: a stop sends nothing and says nothing was charged;
   3) every call that was let start is answered by spendEnd, as text (unknown 0), however it ends. */
'use strict';
const A = require('./_assert.js');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { makeImageTools } = require('../sidecar/tools/builtin/image.js');

(async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vision-attr-'));
  const answer = () => {
    const seen = [];
    const f = async (url, init) => { seen.push({ url, headers: init.headers }); return { status: 200, json: async () => ({ choices: [{ message: { content: 'a red square' } }], usage: { prompt_tokens: 900, completion_tokens: 12, cost: 0.004 } }) }; };
    f.seen = seen; return f;
  };
  const tools = (route, fetchImpl, extra) => makeImageTools(Object.assign({ openrouter: Object.assign({ apiKey: 'k', model: 'openai/gpt-5.5' }, route), fsp, pathMod: path, root, fetchImpl, runId: 'run-7', onUsage: () => ({ usd: 0.004, providerCost: true }) }, extra || {}));
  const img = 'data:image/png;base64,iVBORw0KGgo=';

  // 1) attribution
  {
    const f = answer();
    await tools({ provider: 'starnet', baseUrl: 'https://cloud.example/v1' }, f).analyzeImageUrl(img, 'what is it?');
    A.eq(f.seen.length, 1, 'one post');
    A.eq(f.seen[0].headers['x-starnet-run-id'], 'run-7', 'the managed route names the run that spent it');
    const o = answer();
    await tools({}, o).analyzeImageUrl(img, 'what is it?');
    A.eq(o.seen[0].headers['x-starnet-run-id'], undefined, 'an OpenRouter key never sends a run id to a third party');
    const n = answer();
    await tools({ provider: 'starnet', baseUrl: 'https://cloud.example/v1' }, n, { runId: undefined }).analyzeImageUrl(img, 'q');
    A.eq(n.seen[0].headers['x-starnet-run-id'], undefined, 'no run, no header');
  }

  // 2) a stop sends nothing
  {
    const f = answer(); let ended = 0;
    const t = tools({ provider: 'starnet' }, f, { spendStop: async () => ({ why: 'this run reached its $2 per-run spend cap', todo: 'Raise PER RUN in SETTINGS › USAGE.' }), spendEnd: () => { ended++; } });
    let err = null;
    try { await t.analyzeTool.run({ image: img }, { agentId: 'a' }); } catch (e) { err = e; }
    A.ok(err && /not analyzed: this run reached its \$2 per-run spend cap\. Nothing was sent and nothing was charged\./.test(err.message), 'the refusal names the limit and that nothing was charged: ' + (err && err.message));
    A.eq(f.seen.length, 0, 'nothing went out');
    A.eq(ended, 0, 'a call that never started is not settled');
  }

  // 3) every started call settles, as text
  {
    const ends = [];
    const ok = answer();
    const t = tools({ provider: 'starnet' }, ok, { spendStop: async () => '', spendEnd: r => ends.push(r) });
    const r = await t.analyzeTool.run({ image: img, prompt: 'q' }, { agentId: 'a' });
    A.eq(r.content, 'a red square');
    A.eq(ends, [{ unknown: 0, charged: true }], 'a paid answer settles as charged text, never an image of unknown cost');
    const boom = async () => { throw new Error('network down'); };
    const t2 = tools({ provider: 'starnet' }, boom, { spendStop: async () => '', spendEnd: r2 => ends.push(r2) });
    let err = null;
    try { await t2.browserVision({ imageBase64: 'iVBORw0KGgo=', question: 'q' }); } catch (e) { err = e; }
    A.ok(err, 'a failed post still throws');
    A.eq(ends[1], { unknown: 0, charged: false }, 'a failed post settles uncharged (its pool place ends)');
  }

  fs.rmSync(root, { recursive: true, force: true });
  A.report('vision-run-attribution');
})().catch(e => { console.error(e); process.exit(1); });
