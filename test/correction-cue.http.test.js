'use strict';
// A TYPED CORRECTION IS FEEDBACK, live (chat-corrections lane, Andrew 2026-11-30): real sidecar + real /api/run against a
// capturing local provider. With NO rating, the Commander's next message in the same session that corrects the work
// ("you forgot the budget section") becomes a durable CORRECTED taste record on the previous run; a new brief in that
// session, a correction in a session with no earlier work, and anything while personalization is paused write nothing;
// a rated run keeps its verdict and gains the words; the next run of ANOTHER agent on an unrelated task carries the
// correction in its prompt, and it survives a sidecar restart.
const A = require('./_assert.js');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const {spawn} = require('node:child_process');
const {once} = require('node:events');
const {bootToken} = require('./_httpToken.js');
const root = path.resolve(__dirname, '..');
const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'starnet-chat-correction-'));
const REPLY = 'Here is the finished piece of work you asked for.';
let child, base, headers, log = '';
const seen = [];
const mock = http.createServer((req, res) => {
  if (req.url.includes('/models')) { res.setHeader('Content-Type', 'application/json'); return res.end(JSON.stringify({data: [{id: 'test/model', context_length: 128000, pricing: {prompt: '0', completion: '0'}, supported_parameters: ['tools']}]})); }
  let raw = ''; req.on('data', d => { raw += d; }); req.on('end', () => {
    try { seen.push(JSON.parse(raw)); } catch (e) { seen.push({ unparsed: String(e && e.message) }); }
    res.writeHead(200, {'Content-Type': 'text/event-stream'});
    res.write('data: ' + JSON.stringify({choices: [{delta: {content: REPLY}}]}) + '\n\n');
    res.write('data: ' + JSON.stringify({choices: [{delta: {}, finish_reason: 'stop'}], usage: {prompt_tokens: 5, completion_tokens: 5, total_tokens: 10}}) + '\n\n');
    res.end('data: [DONE]\n\n');
  });
});
async function boot() {
  const socket = http.createServer(); socket.listen(0, '127.0.0.1'); await once(socket, 'listening'); const port = socket.address().port; await new Promise(r => socket.close(r));
  base = 'http://127.0.0.1:' + port;
  child = spawn(process.execPath, ['sidecar/index.js'], {cwd: root, env: {...process.env, SKYNET_WORKSPACES: workspace, SKYNET_PORT: String(port), SKYNET_OPENROUTER_BASE: 'http://127.0.0.1:' + mock.address().port + '/api/v1', SKYNET_OPENROUTER_KEY: 'sk-or-v1-correction-fixture', SKYNET_EDGE_TTS: '0', SKYNET_REFLECT: '0', SKYNET_SKILL_REVIEW: '0'}, stdio: ['ignore', 'pipe', 'pipe']});
  child.stdout.on('data', d => { log += d; }); child.stderr.on('data', d => { log += d; });
  await new Promise((resolve, reject) => { let out = ''; const timer = setTimeout(() => reject(new Error('boot timeout: ' + out.slice(-1200))), 30000); const read = d => { out += d; if (out.includes('Open in your browser:')) { clearTimeout(timer); resolve(); } }; child.stdout.on('data', read); child.stderr.on('data', read); child.once('exit', c => { clearTimeout(timer); reject(new Error('boot exit ' + c + out.slice(-1200))); }); });
  headers = {'Content-Type': 'application/json', 'X-StarNet-Token': await bootToken(base, base), Origin: base};
}
async function stop() { if (child && child.exitCode === null) { const exit = once(child, 'exit'); child.kill(); await exit; } }
async function api(url, body) { const r = await fetch(base + url, {headers, method: body === undefined ? 'GET' : 'POST', body: body === undefined ? undefined : JSON.stringify(body)}); return {status: r.status, body: await r.json()}; }
const history = {};   // per session: the conversation so far, as the page sends it
async function say(streamId, text, agentId) {
  const before = seen.length;
  const messages = (history[streamId] || []).concat([{role: 'user', content: text}]);
  const r = await fetch(base + '/api/run', {method: 'POST', headers, body: JSON.stringify({agentId: agentId || 'agent', key: 'sk-or-v1-correction-fixture', model: 'test/model', streamId, messages})});
  const events = (await r.text()).split('\n').filter(Boolean).map(s => JSON.parse(s));
  const end = events.find(e => e.name === 'agent.run.end');
  A.eq(end && end.payload.reason, 'done', 'run completed: ' + text);
  history[streamId] = messages.concat([{role: 'assistant', content: REPLY}]);
  const req = seen.slice(before).find(b => Array.isArray(b.messages) && b.messages.some(m => m.role === 'user' && String(m.content).indexOf(text) >= 0));
  return {runId: end.payload.runId, prompt: req ? JSON.stringify(req.messages) : ''};
}
const feedbackRecs = async (agent) => ((await api('/api/memory/records?agent=' + (agent || 'agent'))).body.records || []).filter(r => r.origin === 'feedback');
// the capture runs at the run's end, after its last event: wait for the host's own log line, never a sleep
async function logged(runId) {
  for (let i = 0; i < 100; i++) { const m = new RegExp('\\[memory\\] chat correction run=' + runId + ' [^\\n]*').exec(log); if (m) return m[0]; await new Promise(r => setTimeout(r, 50)); }
  return '';
}
(async () => {
  mock.listen(0, '127.0.0.1'); await once(mock, 'listening');
  try {
    await boot();
    A.ok((await api('/api/roster', {agents: [{agentId: 'agent', name: 'Hero', model: 'test/model', provider: 'openrouter'}, {agentId: 'scribe', name: 'Scribe', model: 'test/model', provider: 'openrouter'}]})).body.ok, 'roster saved');

    // 1. no rating: the next message corrects the work -> a CORRECTED record on the PREVIOUS run
    const w = await say('s1', 'Write the weekly status report for the board.');
    const c = await say('s1', 'you forgot the budget section');
    const line = await logged(c.runId);
    A.ok(new RegExp('of=' + w.runId + ' rated=no stored=true').test(line), 'the host filed it on the previous run, unrated: ' + line);
    let recs = await feedbackRecs();
    A.eq(recs.length, 1, 'one feedback record');
    A.eq(recs[0].body, 'CORRECTED: "you forgot the budget section" (on: Write the weekly status report for the board.)', 'in the Commander\'s words, on the work it corrects');
    A.eq([recs[0].kind, recs[0].scope], ['profile', 'global'], 'a global Preference');
    // the save was silent (no button pressed): a passive receipt on the CORRECTING turn says what was kept, with the undo
    const receipt = ((await api('/api/memory/proposals?agent=agent&run=' + c.runId)).body.proposals || []).find(p => p.origin === 'feedback');
    A.eq(receipt && [receipt.id, receipt.content, receipt.saved, !!receipt.revised], [recs[0].id, recs[0].body, true, false], 'a "remembered" receipt on the correcting turn, undoable (review 12-03)');

    // 1b. a follow-up correction folds into the ORIGINAL work, never "(on: you forgot the budget section)"
    const c2 = await say('s1', 'and the date is wrong');
    A.ok(new RegExp('of=' + w.runId + ' rated=no stored=true').test(await logged(c2.runId)), 'the follow-up is filed on the original work (review 12-03)');
    recs = await feedbackRecs();
    A.eq([recs.length, recs[0].body], [1, 'CORRECTED: "you forgot the budget section · and the date is wrong" (on: Write the weekly status report for the board.)'], 'one record, both corrections in it');
    const update = ((await api('/api/memory/proposals?agent=agent&run=' + c2.runId)).body.proposals || []).find(p => p.origin === 'feedback');
    A.eq(update && !!update.revised, true, 'an update of an existing record says "updated" and offers no ✕ (it would delete the first correction too)');

    // 2. a new brief in that session is not a correction: nothing written; nor is a polite decline
    const nb = await say('s1', 'now summarize my inbox');
    A.ok(!(await logged(nb.runId)), 'a new brief is never read as a correction');
    const decline = await say('s1', 'No, thanks.');
    A.ok(!(await logged(decline.runId)), '"No, thanks." is never read as a correction (review 12-03)');
    A.eq((await feedbackRecs()).length, 1, 'still one record');

    // 2b. the ✕ on the receipt undoes the save
    A.ok((await api('/api/memory/turnin', {agentId: 'agent', verdict: 'veto', id: receipt.id, kind: receipt.kind, content: receipt.content})).body.ok, 'the receipt\'s ✕ (veto) is accepted');
    A.eq((await feedbackRecs()).length, 0, 'the correction is gone');
    await say('s1b', 'Write the weekly status report for the board.');
    const again = await say('s1b', 'you forgot the budget section');
    A.ok(/stored=true/.test(await logged(again.runId)), 'a new correction of new work is saved again');

    // 3. a correction in a session with no earlier work corrects nothing
    const lone = await say('s2', "that's wrong, the totals are off");
    A.ok(/rated=/.test(await logged(lone.runId)) === false, 'no earlier work in this session: nothing to correct');
    A.eq((await feedbackRecs()).length, 1, 'still one record');

    // 4. another agent's next run, unrelated task, carries the correction (taste is about the Commander)
    const other = await say('s3', 'Compose a short poem about autumn leaves.', 'scribe');
    A.ok(other.prompt.indexOf('you forgot the budget section') >= 0, 'another agent\'s unrelated run carries the correction in its prompt');
    A.ok(/• CORRECTED \d{4}-\d{2}-\d{2}: Write the weekly status report for the board\. — corrected: \\"you forgot the budget section\\"/.test(other.prompt), 'shown as CORRECTED, never as a rating it did not get');

    // 5. a RATED run keeps its verdict; the correction becomes its words
    const r = await say('s4', 'Draft an email to the landlord about the heating.');
    A.ok((await api('/api/growth/ratings', {runId: r.runId, verdict: 'miss', epoch: 1})).body.ok, 'rated missed');
    const rc = await say('s4', 'you missed the part about the broken radiator');
    A.ok(/rated=miss stored=true/.test(await logged(rc.runId)), 'the rated run took the words under its own verdict');
    const onRated = (await feedbackRecs()).find(x => x.sourceRunId === r.runId);
    A.eq(onRated && onRated.body, 'DISLIKED: "you missed the part about the broken radiator" (on: Draft an email to the landlord about the heating.)', 'DISLIKED with their words');

    // 5b. a run rated 👍 and then corrected is CORRECTED, never "LIKED: you forgot …" (review 12-03)
    const g = await say('s7', 'Design a logo for the bakery.');
    A.ok((await api('/api/growth/ratings', {runId: g.runId, verdict: 'great', epoch: 1})).body.ok, 'rated nailed it');
    const gc = await say('s7', 'you forgot the dark version');
    A.ok(/rated=great stored=true/.test(await logged(gc.runId)), 'the correction lands on the praised run');
    const onPraised = (await feedbackRecs()).find(x => x.sourceRunId === g.runId);
    A.eq(onPraised && onPraised.body, 'CORRECTED: "you forgot the dark version" (on: Design a logo for the bakery.)', 'filed CORRECTED, never LIKED');

    // 6. survives a restart and reaches the next run
    await stop(); await boot();
    const after = await say('s5', 'Plan the team offsite agenda.');
    A.ok(after.prompt.indexOf('you forgot the budget section') >= 0 && after.prompt.indexOf('broken radiator') >= 0, 'both corrections survive a sidecar restart and reach the next prompt');

    // 7. the personalization pause stops it, reported in the host's line
    A.ok((await api('/api/personalization', {enabled: false})).body.ok, 'personalization paused');
    const pw = await say('s6', 'Write the release notes.');
    const pc = await say('s6', 'you forgot the bug fixes');
    A.ok(/stored=false reason=personalization-paused/.test(await logged(pc.runId)), 'nothing stored while paused, and the log says why');
    A.ok((await feedbackRecs()).every(x => x.sourceRunId !== pw.runId), 'no record for the paused session');
  } finally { await stop(); await new Promise(r => mock.close(r)); fs.rmSync(workspace, {recursive: true, force: true}); }
  A.report('correction-cue.http');
})().catch(e => { console.error(e); process.exit(1); });
