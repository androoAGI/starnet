/* node test/ollama-small-fit.e2e.test.js — SMALL LOCAL MODELS GET A REQUEST THEY CAN HOLD (0.15.5 fix plan 2.9).

   Reported on Windows 0.15.0, Ollama, Qwen 3.5 4B on an 8 GB card: a one-word request was ~31K tokens (the system prompt
   and every advertised tool schema), the window ladder asked Ollama for num_ctx 65536, and the model spilled to the CPU.
   StarNet also sent num_ctx on every request, overriding the window the user had set on the model.

   A hermetic sidecar runs COMMS tasks on the OLLAMA route against a fake Ollama (no model is loaded, nothing leaves the
   machine) that states, per model, what a real /api/show states:
     small:4b        4.0B weights                      -> the LEAN request: files, shell, web and tool_search on the wire,
                                                          every other granted tool named and found by tool_search; the
                                                          first request of a one-word task fits a 16K window
     big:70b         70.6B weights                     -> the request it always got (not lean)
     mystery:latest  no size stated                    -> the request it always got (not lean)
     tight:4b        4.0B weights, Modelfile num_ctx 8192 -> a task that cannot fit 8K is refused BEFORE it is sent, with
                                                          the window, the size and the two fixes; a greeting is sent at a
                                                          window no larger than 8K
   That big:70b and mystery:latest send BYTE-IDENTICAL requests to the public tag is proved by running this same rig against
   the tag's sidecar (captureRun is exported for that); here they are held to "not lean, and the same tool list". */
'use strict';
const A = require('./_assert.js');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const R = require('./helpers/prefix-rig.js');
const { SidecarFixture } = require('./helpers/sidecar-fixture.js');
const { userWords } = require('./helpers/host-notes.js');
const N = require('../sidecar/providers/ollama-native.js');

const HOST = '127.0.0.1';
const MODELS = {
  'small:4b': { details: { parameter_size: '4.0B' }, model_info: { 'general.architecture': 'qwen3', 'general.parameter_count': 4022468096, 'qwen3.context_length': 262144 }, capabilities: ['completion', 'tools'] },
  'big:70b': { details: { parameter_size: '70.6B' }, model_info: { 'general.architecture': 'llama', 'general.parameter_count': 70553706496, 'llama.context_length': 131072 }, capabilities: ['completion', 'tools'] },
  'mystery:latest': { model_info: { 'general.architecture': 'qwen3', 'qwen3.context_length': 131072 }, capabilities: ['completion', 'tools'] },
  'tight:4b': { details: { parameter_size: '4.0B' }, parameters: 'num_ctx                        8192\nstop                           "<|im_end|>"',
    model_info: { 'general.architecture': 'qwen3', 'general.parameter_count': 4022468096, 'qwen3.context_length': 262144 }, capabilities: ['completion', 'tools'] }
};
const SEARCH_MARK = 'LEAN_SEARCH';

function startOllama() {
  const chats = [];
  const server = http.createServer(async (req, res) => {
    let raw = ''; req.setEncoding('utf8'); for await (const c of req) raw += c;
    res.setHeader('Content-Type', 'application/json');
    if (req.url.endsWith('/api/ps')) return res.end('{"models":[]}');
    if (req.url.endsWith('/api/show')) {
      let id = ''; try { id = JSON.parse(raw).model; } catch (_) { id = ''; }
      const show = MODELS[id];
      if (!show) { res.statusCode = 404; return res.end(JSON.stringify({ error: 'model "' + id + '" not found' })); }
      return res.end(JSON.stringify(show));
    }
    if (req.url.indexOf('/models') >= 0 && !raw) return res.end(JSON.stringify({ data: Object.keys(MODELS).map(id => ({ id })) }));
    if (!req.url.endsWith('/api/chat')) { res.statusCode = 404; return res.end('{}'); }
    const body = JSON.parse(raw);
    chats.push({ body, raw });
    const msgs = body.messages || [];
    let li = -1; for (let i = msgs.length - 1; i >= 0; i--) if (msgs[i] && msgs[i].role === 'user') { li = i; break; }
    const words = li >= 0 ? userWords(msgs[li]) : '';
    const called = msgs.slice(li + 1).flatMap(m => (m && m.tool_calls) || []).map(t => t.function && t.function.name);
    const names = (body.tools || []).map(t => t.function && t.function.name);
    let message = { role: 'assistant', content: 'ok' };
    if (words.indexOf(SEARCH_MARK) >= 0 && names.indexOf('tool_search') >= 0 && called.indexOf('tool_search') < 0) {
      message = { role: 'assistant', content: '', tool_calls: [{ id: 'call_search', function: { name: 'tool_search', arguments: { query: 'routine_create' } } }] };
    }
    res.setHeader('Content-Type', 'application/x-ndjson');
    res.end(JSON.stringify({ message, done: true, done_reason: 'stop', prompt_eval_count: 10, eval_count: 2 }) + '\n');
  });
  return new Promise(r => server.listen(0, HOST, () => r({ chats, port: server.address().port,
    base: 'http://' + HOST + ':' + server.address().port + '/v1', close: () => new Promise(done => server.close(done)) })));
}

/* captureRun(entry) — one hermetic sidecar (entry = its sidecar/index.js; this tree's by default) and the fake Ollama above;
   returns { up, fixture, known, task(model, words, extra), chatsOf(from, model), close }. */
async function captureRun(entry) {
  const up = await startOllama();
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'starnet-small-fit-'));
  const home = path.join(root, 'home'); fs.mkdirSync(home);
  const env = R.hermeticEnv(up.base, { HOME: home, USERPROFILE: home, OLLAMA_BASE_URL: up.base, OLLAMA_CONTEXT_LENGTH: '',
    SKYNET_OLLAMA_NUM_CTX: '', SKYNET_OLLAMA_MAX_CTX: '', SKYNET_DEFAULT_MODEL: 'small:4b' });
  const fixture = SidecarFixture.create(Object.assign({ prefix: 'starnet-small-fit-', timeoutMs: 90000, env }, entry ? { entry } : {}));
  try {
    await fixture.start();
  } catch (e) { await up.close(); throw e; }
  const known = [[fixture.workspace, '<WORKSPACE>'], [fixture.profile, '<PROFILE>'], [root, '<ROOT>'],
    [HOST + ':' + up.port, '<MODEL>'], [HOST + ':' + fixture.port, '<STATION>']];
  const persona = R.commsPersona();
  const starter = R.starterFloor().map(objectType => ({ objectType }));
  const r = await fixture.json('POST', '/api/roster', { updatedAt: Date.now(), agents: [{ agentId: 'agent', system: persona, name: 'NOVA', provider: 'ollama', model: 'small:4b',
    role: 'orchestrator', approvalMode: 'ask', executionProfile: 'station-gear', workshop: false, skills: [], reasoningEffort: null }] });
  if (r.status !== 200) throw new Error('small-fit: roster answered ' + r.status);
  const task = (model, words, extra) => R.run(fixture, Object.assign({ provider: 'ollama', baseUrl: up.base, model, agentId: 'agent', isTask: true,
    streamId: 'small-fit-' + model.replace(/\W/g, '-'), placed: starter, stationPlaced: starter, system: persona, messages: [{ role: 'user', content: words }] }, extra || {}));
  const chatsOf = (from, model) => up.chats.slice(from).filter(c => c.body.model === model);
  const close = async () => { await fixture.dispose(); await up.close(); try { fs.rmSync(root, { recursive: true, force: true }); } catch (_) {} };
  return { up, fixture, known, task, chatsOf, close };
}

module.exports = { captureRun, MODELS };

if (require.main === module) (async () => {
  // SMALL_FIT_ENTRY (a red run only): boot another build's sidecar/index.js, e.g. the public tag's, under the same assertions
  const rig = await captureRun(process.env.SMALL_FIT_ENTRY || undefined);
  try {
    const names = b => (b.tools || []).map(t => t.function.name);
    const firstWithTools = list => list.find(c => Array.isArray(c.body.tools) && c.body.tools.length) || null;
    const need = b => N.estimateTokens({ messages: b.messages, tools: b.tools }) + (Number(b.options && b.options.num_predict) || 0);

    // ---- small:4b, a one-word task: the lean request ----
    let from = rig.up.chats.length;
    const small = await rig.task('small:4b', 'Hi');
    const smallCall = firstWithTools(rig.chatsOf(from, 'small:4b'));
    A.ok(smallCall, 'the 4B task reached the model with tools (' + JSON.stringify(small.end) + ')');
    const sb = smallCall.body;
    const sNames = names(sb);
    const sSystem = R.systemOf(sb);
    if (process.env.OLLAMA_FIT_DUMP) fs.writeFileSync(path.join(process.env.OLLAMA_FIT_DUMP, 'small-first.json'), JSON.stringify(sb, null, 1));
    const deferred = R.namedDeferred(sSystem);
    console.log('small:4b first request: ' + sNames.length + ' tools, ' + R.bytes(JSON.stringify(sb.tools)) + ' tool bytes, ' + R.bytes(sSystem)
      + ' system chars, num_ctx ' + (sb.options && sb.options.num_ctx) + ', estimated need ' + need(sb) + ' tokens (prompt '
      + N.estimateTokens({ messages: sb.messages, tools: sb.tools }) + ' at chars/4); on the wire: ' + sNames.join(', '));
    console.log('small:4b deferred and named (' + deferred.length + '): ' + deferred.join(', '));
    A.ok(sb.options && sb.options.num_ctx <= 32768, 'the 4B task asks no more than 32K (asked ' + (sb.options && sb.options.num_ctx) + ')');
    A.ok(sb.options.num_ctx <= 16384, 'the one-word 4B task fits a 16K window (asked ' + sb.options.num_ctx + ')');
    A.ok(need(sb) <= 16384, 'its estimated need (prompt at chars/4 + the output reserve) is under 16K: ' + need(sb));
    for (const n of ['tool_search', 'fs_read', 'fs_write', 'shell_exec', 'web_search']) A.ok(sNames.indexOf(n) >= 0, n + ' rides the lean wire');
    A.ok(sNames.every(n => /^(?:fs_|shell_|web_|tool_search$|manual_read$|brief_|recipe_read$|keys_save$)/.test(n)), 'nothing else rides the lean wire: ' + sNames.join(', '));
    A.ok(deferred.length >= 20, 'the deferred tools stay named in [HARNESS] for tool_search (' + deferred.length + ')');
    for (const n of ['routine_create', 'team_summon', 'notebook_write']) A.ok(deferred.indexOf(n) >= 0, n + ' is named as granted and not loaded yet');

    // ---- small:4b: a deferred tool is still found and handed over by tool_search ----
    from = rig.up.chats.length;
    const searched = await rig.task('small:4b', SEARCH_MARK + ' set up a routine that runs every morning');
    const sCalls = rig.chatsOf(from, 'small:4b').filter(c => Array.isArray(c.body.tools) && c.body.tools.length);
    const afterSearch = sCalls.find(c => (c.body.messages || []).some(m => m.role === 'tool'));
    A.ok(afterSearch, 'the model\'s tool_search call was answered and the model asked again (' + JSON.stringify(searched.end) + ')');
    const firstNames = names(sCalls[0].body);
    const revealed = names(afterSearch.body).filter(n => firstNames.indexOf(n) < 0);
    console.log('tool_search revealed: ' + revealed.join(', '));
    A.ok(revealed.some(n => /^routine_/.test(n)), 'tool_search put a deferred routine tool on the next request: ' + revealed.join(', '));

    // ---- big:70b and mystery:latest: not lean, the request they always got ----
    from = rig.up.chats.length;
    await rig.task('big:70b', 'Hi');
    const bigCall = firstWithTools(rig.chatsOf(from, 'big:70b'));
    from = rig.up.chats.length;
    await rig.task('mystery:latest', 'Hi');
    const mysteryCall = firstWithTools(rig.chatsOf(from, 'mystery:latest'));
    A.ok(bigCall && mysteryCall, 'the 70B and the unstated-size tasks reached the model');
    const bNames = names(bigCall.body), mNames = names(mysteryCall.body);
    console.log('big:70b first request: ' + bNames.length + ' tools, num_ctx ' + bigCall.body.options.num_ctx + ', need ' + need(bigCall.body)
      + ' | mystery:latest: ' + mNames.length + ' tools, num_ctx ' + mysteryCall.body.options.num_ctx);
    A.eq(JSON.stringify(bigCall.body.tools), JSON.stringify(mysteryCall.body.tools), 'a 70B and an unstated-size model get the same tool list');
    A.ok(bNames.length > sNames.length + 20, 'and it is the full one, not the lean one (' + bNames.length + ' vs ' + sNames.length + ')');
    A.ok(bNames.indexOf('recipe_read') < 0, 'no recipe reader is switched on for them');
    A.ok(bNames.indexOf('team_summon') >= 0 || bNames.indexOf('routine_create') >= 0, 'the families the lean request holds still ride for them');

    // ---- tight:4b (Modelfile num_ctx 8192): a task that cannot fit is refused before it is sent ----
    from = rig.up.chats.length;
    const tight = await rig.task('tight:4b', 'Hi');
    const tightTools = rig.chatsOf(from, 'tight:4b').filter(c => Array.isArray(c.body.tools) && c.body.tools.length);
    A.eq(tightTools.length, 0, 'no task request was sent to a model whose window cannot hold it');
    const err = tight.events.filter(e => e.name === 'agent.run.error').map(e => e.payload).pop();
    A.ok(err, 'the run says why: ' + JSON.stringify(tight.end));
    console.log('tight:4b refusal: ' + err.message);
    A.eq(err.failureCode, 'model_unsuitable', 'it is the station\'s own up-front refusal (the model-picker door)');
    for (const w of ['8192 tokens', 'num_ctx', 'was not sent', 'raise the model\'s context', 'bigger GPU']) A.ok(err.message.indexOf(w) >= 0, 'the refusal says "' + w + '"');
    A.ok(/about ~\d+K tokens/.test(err.message), 'and the request size');
    A.eq(tight.end && tight.end.reason, 'error', 'and the run ends there');

    // ---- tight:4b greeting: sent, and never at a window past the user's 8K ----
    from = rig.up.chats.length;
    await rig.task('tight:4b', 'Hi', { isTask: false });
    const greet = rig.chatsOf(from, 'tight:4b')[0];
    A.ok(greet, 'a greeting on the 8K model is sent');
    A.ok(greet.body.options && greet.body.options.num_ctx > 0 && greet.body.options.num_ctx <= 8192, 'at a window inside the user\'s 8K (asked ' + (greet.body.options && greet.body.options.num_ctx) + ')');
  } finally {
    await rig.close();
  }
  A.report('ollama small fit e2e');
})().catch(e => { console.error(e && e.stack || e); process.exit(1); });
