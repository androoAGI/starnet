'use strict';

// The same two participants on a real, isolated station. The model endpoint is local
// and verifies the bytes received in each participant's actual provider request.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const zlib = require('node:zlib');
const { encodePng } = require('./helpers/png-fixture.js');
const { SidecarFixture } = require('./helpers/sidecar-fixture.js');
const { canonical } = require('./helpers/saved-floor.js');
const WM = require('../frontend/app/worldmodel.js');

const title = 'group-proof.md', contents = 'Saved in the approved group project.';
const w = 840, h = 720;
const png = encodePng({ w, h, ctype: 2, pixel: () => [0, 0, 0],
  rawIdat: zlib.deflateSync(Buffer.alloc((1 + w * 3) * h), { level: 0 }) });
const base64 = png.toString('base64');
assert.ok(png.length > (1 << 20) && base64.length > (2 << 20), 'exercises both old caps');

const requests = [];
const server = http.createServer((req, res) => {
  if (req.method !== 'POST') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ data: [{ id: 'test/model', context_length: 128000, supported_parameters: ['tools'],
      architecture: { input_modalities: ['text', 'image'] }, pricing: { prompt: '0', completion: '0' } }] }));
  }
  let raw = '';
  req.setEncoding('utf8');
  req.on('data', chunk => { raw += chunk; });
  req.on('end', () => {
    const request = JSON.parse(raw), messages = request.messages || [];
    const sys = messages.filter(m => m.role === 'system').map(m => m.content).join('\n');
    const identity = sys.includes('PROOF_REVIEWER') ? 'qa' : sys.includes('PROOF_WRITER') ? 'agent' : '';
    const user = messages.filter(m => m.role === 'user').flatMap(m => Array.isArray(m.content) ? m.content : [{ type: 'text', text: m.content }]);
    const images = user.filter(p => p.type === 'image_url');
    const text = user.map(p => p.text || '').join('\n');
    const used = name => messages.some(m => (m.tool_calls || []).some(c => c.function.name === name));
    const tools = (request.tools || []).map(t => t.function.name);
    requests.push({ identity, instructions: sys.includes('ONLY_FOR_THIS_PROJECT'), converted: text.includes('BEFORE_CONVERSION'),
      contexts: text.split('Shared conversation context (JSON records').length - 1,
      images: images.length, exact: images.length === 1 && images[0].image_url.url === 'data:image/png;base64,' + base64 });
    let call = null;
    if (identity === 'agent' && text.includes('WRITE_FIXTURE') && !text.includes('IMAGE_FIXTURE')) {
      if (tools.includes('brief_proceed') && !used('brief_proceed')) call = ['brief_proceed', { objective: 'Save a report', deliverable: title, assumptions: ['Use the project folder'] }];
      else if (!used('fs_write')) call = ['fs_write', { path: title, content: contents }];
      else if (!used('group_publish')) call = ['group_publish', { path: title }];
    }
    const delta = call ? { tool_calls: [{ index: 0, id: 'call_' + requests.length, type: 'function', function: { name: call[0], arguments: JSON.stringify(call[1]) } }] }
      : { content: images.length ? 'The attached image looks black.' : 'Finished the group task.' };
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.write('data: ' + JSON.stringify({ choices: [{ delta }] }) + '\n\n');
    res.write('data: ' + JSON.stringify({ choices: [{ delta: {}, finish_reason: call ? 'tool_calls' : 'stop' }],
      usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } }) + '\n\n');
    res.end('data: [DONE]\n\n');
  });
});

(async () => {
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'group-project-'));
  fs.writeFileSync(path.join(project, 'AGENTS.md'), 'Use the ONLY_FOR_THIS_PROJECT format.');
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + server.address().port + '/api/v1';
  const fixture = SidecarFixture.create({ prefix: 'group-vision-', timeoutMs: 60000,
    env: { STARNET_OPENROUTER_BASE: base, SKYNET_OPENROUTER_BASE: base,
      STARNET_OPENROUTER_KEY: 'sk-or-v1-group-fixture', SKYNET_OPENROUTER_KEY: 'sk-or-v1-group-fixture',
      STARNET_DEFAULT_MODEL: 'test/model', SKYNET_DEFAULT_MODEL: 'test/model' } });
  try {
    fixture.env.HOME = fixture.profile;
    fixture.env.USERPROFILE = fixture.profile;
    await fixture.start();
    const members = ['agent', 'qa'];
    const crew = await fixture.deskJson('POST', '/api/roster', { updatedAt: Date.now(), raise: members,
      agents: members.map(agentId => ({ agentId, name: agentId, model: 'test/model', provider: 'openrouter',
        system: agentId === 'agent' ? 'PROOF_WRITER' : 'PROOF_REVIEWER', approvalMode: 'full' })) });
    assert.equal(crew.status, 200, crew.text);
    const rev = ((await fixture.json('GET', '/api/save?agent=agent')).body.save || {})._saveRevision || 0;
    const floor = await fixture.json('POST', '/api/save', { schema: 'starnet.save', version: require('../frontend/app/save.js').CURRENT,
      _saveRevision: rev, _saveClient: 'group-project-proof', updatedAt: Date.now(), agent: { id: 'agent' }, station: canonical(WM.starterDoc()) });
    assert.ok(floor.body.ok, floor.text);
    const id = 'ws_group_project_proof';
    const convert = { op: 'create', id, members, leadId: 'agent', originalAgentId: 'agent', conversionKey: id,
      title: 'Work together', history: [{ role: 'user', content: 'Use BEFORE_CONVERSION for this work.' }] };
    const refused = await fixture.json('POST', '/api/groups', { ...convert, projectRoot: project });
    assert.equal(refused.status, 403, 'a project name alone grants no access');
    const grant = await fixture.deskJson('POST', '/api/projects/bless', { path: project });
    assert.equal(grant.status, 200, grant.text);
    const projectRoot = grant.body.root;
    assert.ok(projectRoot);
    const groups = async body => {
      const r = body ? await fixture.json('POST', '/api/groups', { id, ...body }) : await fixture.json('GET', '/api/groups?id=' + id);
      assert.equal(r.status, 200, r.text.slice(0, 1200));
      return r.body.result;
    };
    const complete = async (count, expected = 'completed') => {
      let state;
      for (let n = 0; n < 300; n++) {
        state = await groups();
        if (state.turns.length === count && state.turns.every((t, i) => t.state === (i === count - 1 ? expected : 'completed'))) return state;
        if (state.turns.some(t => ['failed', 'held', 'stopped', 'unfinished', 'waiting for approval'].includes(t.state))) break;
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      assert.fail('Expected turn ' + count + ' to be ' + expected + ', saw ' + JSON.stringify(state.turns).slice(0, 2000));
    };
    const receipt = async turn => {
      const result = await fixture.json('GET', '/api/runs?agent=' + turn.agentId + '&limit=20');
      const row = result.body.runs.find(r => r.runId === turn.runId);
      assert.ok(row, 'the host recorded the participant run');
      return row;
    };
    const created = await groups({ ...convert, projectRoot });
    assert.equal(created.projectRoot, projectRoot);
    assert.ok(created.messages[0].imported);
    await groups({ op: 'send', key: 'write', text: 'Write group-proof.md in the project and publish it here. WRITE_FIXTURE' });
    const written = await complete(1);
    const published = written.artifacts.find(a => a.name === title && a.agentId === 'agent');
    assert.ok(published, 'the agent published its project file');
    assert.ok(requests.some(r => r.identity === 'agent' && r.instructions && r.converted));
    assert.equal(fs.readFileSync(path.join(projectRoot, title), 'utf8'), contents);
    assert.ok(!fs.existsSync(path.join(fixture.workspace, 'agent', title)));
    fs.writeFileSync(path.join(projectRoot, title), 'Changed after publication.');
    await fixture.restart();
    assert.equal((await groups()).projectRoot, projectRoot);
    const download = await fixture.request('/api/groups?id=' + id + '&file=' + published.id);
    assert.equal(await download.text(), contents, 'published version survived edits and restart');

    const upload = await groups({ op: 'attach', key: 'shot', name: 'screen.png', content: base64 });
    const shot = upload.artifacts.find(a => a.attachmentKey === 'shot');
    assert.equal(shot.bytes, png.length);
    assert.equal(shot.content, undefined);
    const before = requests.length;
    await groups({ op: 'send', key: 'inspect', text: '@all Describe this screenshot. IMAGE_FIXTURE',
      artifactIds: [shot.id], independent: true });
    const inspected = await complete(3);
    for (const turn of inspected.turns.slice(1)) {
      assert.equal((await receipt(turn)).taintedBy, require('../sidecar/taint.js').ATTACHMENT_TAINT,
        'the image has the standard attachment protection on both runs');
    }
    const runs = requests.slice(before).filter(r => r.identity);
    assert.deepEqual([...new Set(runs.map(r => r.identity))].sort(), members);
    assert.ok(runs.every(r => r.exact && r.instructions && r.converted), JSON.stringify(runs));
    assert.ok(runs.every(r => r.contexts === 1), 'each agent gets one attributed group history, without another copy in the original request: ' + JSON.stringify(runs));
    const after = requests.length;
    await groups({ op: 'send', key: 'plain', text: 'Thanks for your help.' });
    const plain = await complete(4);
    assert.ok(!(await receipt(plain.turns.at(-1))).taintedBy, 'attachment protection follows the bytes');
    const followup = requests.slice(after).filter(r => r.identity);
    assert.ok(followup.length && followup.every(r => !r.images), 'a later question sends no earlier image bytes');
    const revoked = await fixture.json('POST', '/api/permissions/revoke', { key: 'path:' + projectRoot });
    assert.equal(revoked.status, 200, revoked.text);
    const issued = requests.length;
    await groups({ op: 'send', key: 'revoked', text: 'Write a new report in this project.' });
    const blocked = await complete(5, 'failed');
    assert.match(blocked.turns.at(-1).reason, /approved project folder/);
    assert.equal(requests.slice(issued).filter(r => r.identity).length, 0, 'a revoked folder stops the run before the model');
    // THE PROJECT IS REMOVED (forgotten): nothing is left to approve, so the group carries on without the folder, as a direct chat does
    const forgot = await fixture.json('POST', '/api/projects/forget', { root: projectRoot });
    assert.equal(forgot.status, 200, forgot.text);
    await groups({ op: 'send', key: 'removed', text: 'Thanks, one more word please.', projectRoot });
    const settled = async key => {
      for (let n = 0; n < 300; n++) {
        const g = await groups(), m = g.messages.find(x => x.key === key), t = m && g.turns.find(x => x.origin === m.id);
        if (t && !['queued', 'connecting', 'running'].includes(t.state)) return { g, t };
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      assert.fail('no reply to ' + key);
    };
    const removed = await settled('removed');
    assert.deepEqual([removed.t.state, removed.t.folderGone, removed.g.projectGone && removed.g.projectGone.why], ['completed', 'removed', 'removed'], removed.t.reason);
    // THE FOLDER IS DELETED: approved again, then gone from the disk
    assert.equal((await fixture.deskJson('POST', '/api/projects/bless', { path: project })).status, 200);
    fs.rmSync(project, { recursive: true, force: true });
    await groups({ op: 'send', key: 'deleted', text: 'And one more word.', projectRoot });
    const deleted = await settled('deleted');
    assert.deepEqual([deleted.t.state, deleted.t.folderGone], ['completed', 'missing'], deleted.t.reason);
    assert.ok(!fs.existsSync(project), 'and nothing made the folder again');
    console.log('group-project-images HTTP: approved conversion, project write, published snapshot after restart, exact ' +
      png.length + '-byte PNG for writer and reviewer, attachment protection, no replay, revoked project PASS');
  } finally {
    await fixture.dispose();
    await new Promise(resolve => server.close(resolve));
    fs.rmSync(project, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
