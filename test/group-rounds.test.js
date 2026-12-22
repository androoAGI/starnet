'use strict';
// Real coordinator, durable store, worker and group tools. Only the host runner, clock and project grant are local fakes.
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { makeGroupSessions } = require('../sidecar/group-sessions.js');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'group-rounds-'));
const members = ['agent', 'scout', 'builder'];
const folder = path.join(root, 'project');
const finished = content => ({ reason: 'done', messages: [{ role: 'assistant', content }] });
const tool = (o, name, args) => o.tools.find(t => t.name === name).run(args);
const seen = [], reads = [], logs = [];
const lost = { root: '', why: '' };
let api, seq = 0, clock = 1000, run, outsider = '';
const deps = {
  fs, path, root, freezeCommitted: true, now: () => clock, id: () => 'id' + ++seq, log: m => logs.push(m),
  roster: () => members.map(id => ({ id, ...(outsider === id ? { provider: 'antigravity' } : {}) })), goneLine: g => '\nPROJECT FOLDER MISSING: ' + g.root,
  validateProjectRoot: async p => { if (p === 'unknown' || p === lost.root) throw new Error('Project unavailable'); return path.resolve(p); },
  projectGone: async p => (p === lost.root ? lost.why : ''),   // the folder was deleted ('missing') or the project removed ('removed')
  readFile: async (...args) => { reads.push(args); return { name: 'peer.txt', hash: 'peer-hash', content: 'cGVlcg==' }; },
  uploadFile: (name, content) => ({ name, content, hash: name }),
  decodeFile: f => ({ text: f.content }),
  execute: async o => { seen.push(o); o.emit('agent.run.start', { runId: o.runId }); return run(o); }
};
async function boot() { api = makeGroupSessions(deps); await api.ready; }
async function waitFor(id, probe) {
  for (let n = 0; n < 300; n++) {
    const result = probe(await api.get(id));
    if (result) return result;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  throw new Error('No expected group change for ' + id + ': ' + logs.join(', '));
}
async function send(id, key, fields = {}) {
  await api.send(id, { key, text: key, ...fields }); await api.idle(id);
  return api.get(id);
}
const independent = { all: true, independent: true, summarize: true };
(async () => {
  try {
    await boot();
    await assert.rejects(api.create({ members, projectRoot: 'unknown' }), /Project unavailable/);
    const scoped = await api.create({ members, projectRoot: folder, history: [{ role: 'user', content: 'Existing', attachments: [{ path: 'prior.txt' }] }] });
    assert.equal(scoped.projectRoot, folder);
    assert.deepEqual(reads.shift(), ['agent', 'prior.txt'], 'historical attachments are still from the original workspace');
    assert.equal((await api.list()).groups[0].projectRoot, folder);
    const { id } = await api.create({ members });
    run = async () => { throw new Error('Before projects'); };
    const failed = (await send(id, 'old')).turns.at(-1);
    assert.equal(failed.state, 'failed');
    await api.control(id, { action: 'pause' });
    const paused = await send(id, 'queued');
    await assert.rejects(api.send(id, { key: 'early', text: 'early', projectRoot: folder }), /pending/);
    await assert.rejects(api.configure(id, { revision: paused.revision, leadId: 'gone' }), /lead/);
    await api.configure(id, { revision: paused.revision, leadId: 'scout' });
    await assert.rejects(api.configure(id, { revision: paused.revision, leadId: 'builder' }), /changed/);
    run = async o => finished('By ' + o.t.agentId);
    await api.control(id, { action: 'resume' }); await api.idle(id);
    assert.equal(seen.at(-1).t.agentId, 'agent', 'queued work keeps its original author');
    await assert.rejects(api.send(id, { key: 'bad', text: '@unknown', projectRoot: folder }), /Unknown/);
    assert.equal((await api.get(id)).projectRoot, undefined, 'failed send did not permanently scope the chat');
    const migrated = await send(id, 'now', { projectRoot: folder });
    assert.equal(migrated.messages.at(-1).author, 'scout');
    assert.equal(migrated.messages.at(-1).projectRoot, folder);
    assert.equal(migrated.messages.find(m => m.content === 'By agent').projectRoot, undefined);
    await assert.rejects(api.send(id, { key: 'switch', text: 'switch', projectRoot: root }), /different project/);
    await api.control(id, { action: 'retry', turnId: failed.id }); await api.idle(id);
    assert.equal(seen.at(-1).g.projectRoot, undefined, 'old work cannot silently move into a project');
    assert.equal((await api.get(id)).messages.at(-1).projectRoot, undefined);
    const branch = await api.fork(id, {});
    assert.equal(branch.projectRoot, folder);
    // THE FOLDER IS GONE (deleted, or its project removed): the group carries on without it, as a direct chat does, and says so
    lost.root = folder; lost.why = 'missing';
    run = async o => { const shared = await tool(o, 'group.publish', { path: 'note.txt' }); assert.ok(!shared.isError, shared.content); return finished('Without the folder'); };
    const without = await send(branch.id, 'gone', { projectRoot: folder });
    assert.equal(without.turns.at(-1).state, 'completed', 'a message that names the lost folder is still sent and answered');
    assert.deepEqual(without.projectGone, { root: folder, why: 'missing' }, 'the group records that it works without it');
    assert.equal(without.turns.at(-1).folderGone, 'missing', 'and the reply which ran without it');
    assert.equal(without.messages.at(-1).projectRoot, undefined, 'its files are not said to be in the folder');
    assert.deepEqual([seen.at(-1).g.projectRoot, seen.at(-1).g.projectGone], [undefined, { root: folder, why: 'missing' }], 'the run gets no folder and is told');
    assert.deepEqual(reads.pop(), ['scout', 'note.txt', undefined], 'a file it shares comes from its own workspace');
    assert.equal((await api.fork(branch.id, {})).projectGone.why, 'missing', 'a branch of it opens too');
    await assert.rejects(api.create({ members, projectRoot: folder }), /Project unavailable/, 'a new group is still refused a folder it cannot have');
    const joined = await api.create({ members, projectRoot: folder, anchored: true });
    assert.deepEqual([joined.projectRoot, joined.projectGone], [undefined, { root: folder, why: 'missing' }], 'a chat that already had the project still becomes a group');
    const joinedOn = await send(joined.id, 'on', { projectRoot: folder });
    assert.deepEqual([joinedOn.turns.at(-1).state, joinedOn.turns.at(-1).folderGone], ['completed', 'missing']);
    // an outside agent (Antigravity) reads the one message and no system prompt: the lost folder is said there, and only to it
    assert.doesNotMatch(seen.at(-1).ctx.messages[0].content, /PROJECT FOLDER MISSING/, 'an agent with a system prompt is told there');
    outsider = 'agent';
    await send(joined.id, 'outside', { projectRoot: folder });
    assert.equal(seen.at(-1).t.agentId, 'agent');
    assert.ok(seen.at(-1).ctx.messages[0].content.includes('PROJECT FOLDER MISSING: ' + folder + '\nCurrent USER request: outside'), 'the outside one reads it right before the request');
    outsider = ''; lost.root = '';
    // back before anybody sent another message: a group made while it was gone is linked by its next turn (it used to forget the folder)
    const alone = await (async () => { lost.root = folder; const g = await api.create({ members, projectRoot: folder, anchored: true }); await send(g.id, 'x', {}); lost.root = ''; run = async () => finished('Linked'); return send(g.id, 'y', {}); })();
    assert.deepEqual([alone.projectRoot, alone.projectGone, seen.at(-1).g.projectRoot], [folder, undefined, folder], 'its next turn works in the folder, with nobody naming it again');
    run = async () => finished('Back');
    const back = await send(branch.id, 'back', { projectRoot: folder });
    assert.deepEqual([back.projectGone, back.turns.at(-1).folderGone, back.messages.at(-1).projectRoot], [undefined, undefined, folder], 'the folder is back: the group works in it again');
    assert.equal((await send(joined.id, 'linked', { projectRoot: folder })).projectRoot, folder);
    let reasoning, writing;
    run = async o => {
      o.emit('agent.reasoning', { runId: o.runId, on: true });
      reasoning = await waitFor(id, g => g.turns.find(t => t.id === o.t.id && t.reasoning));
      o.emit('agent.reasoning', { runId: o.runId, on: false });
      o.emit('agent.token', { runId: o.runId, delta: 'Hello' });
      writing = (await api.get(id)).turns.find(t => t.id === o.t.id);
      return finished('Hello');
    };
    const completed = await send(id, 'activity');
    assert.ok(reasoning.reasoning && !writing.reasoning && writing.draft === 'Hello');
    assert.ok(!completed.turns.at(-1).reasoning && !completed.turns.at(-1).draft);
    const discussion = seen.length;
    run = async o => finished('Discussion-' + o.t.agentId);
    await send(id, 'discuss', { all: true });
    assert.deepEqual(seen.slice(discussion).map(o => o.t.agentId), members);
    assert.match(seen.at(-1).ctx.messages[0].content, /Discussion-agent/);
    assert.match(seen.at(-1).ctx.messages[0].content, /Discussion-scout/);

    const up = await api.attach(id, { key: 'screen', name: 'screen.png', content: 'aW1hZ2U=' });
    const screen = up.artifacts.at(-1).id;
    let published;
    const probes = [];
    run = async o => {
      if (o.t.summary) return finished('Comparison');
      if (o.t.agentId === 'agent') {
        await o.askCommander({ question: 'PEER-QUESTION', options: ['PEER-ANSWER'] });
        published = JSON.parse((await tool(o, 'group.publish', { path: 'out.txt' })).content);
        return finished('PEER-OPINION');
      }
      probes.push({ o, peer: await tool(o, 'group.read', { artifactId: published.id }),
        image: await tool(o, 'group.read', { artifactId: screen }),
        handoff: await tool(o, 'group.handoff', { agentId: 'agent', request: 'Do it' }) });
      if (o.t.agentId === 'builder' && !o.t.retryOf) throw new Error('Unavailable');
      return finished('Own opinion');
    };
    await api.send(id, { key: 'vote', text: 'Decide', artifactIds: [screen], ...independent });
    const pending = await waitFor(id, g => g.questions.find(q => q.state === 'pending'));
    await api.answerQuestion(id, { questionId: pending.id, text: 'PEER-ANSWER' }); await api.idle(id);
    const round = await api.get(id);
    assert.deepEqual(reads.at(-1), ['agent', 'out.txt', folder]);
    const summary = seen.at(-1);
    assert.equal(summary.t.agentId, 'scout');
    assert.equal(summary.t.summary, true);
    assert.match(summary.ctx.messages[0].content, /PEER-OPINION/);
    const files = JSON.parse(summary.ctx.messages[0].content.match(/\nShared files: (.*)\nCurrent USER/)[1]);
    assert.equal(files[0].id, screen);
    assert.equal(files[0].attachedToRequest, true);
    assert.equal(files[1].id, published.id);
    assert.equal(files[1].messageId, round.messages.find(m => m.content === 'PEER-OPINION').id);
    assert.doesNotMatch(JSON.stringify(files), /sourcePath|peer-hash|out\.txt/);
    assert.match(summary.ctx.messages[0].content, /"agentId":"builder","state":"failed","reply":"missing"/);
    assert.match(summary.ctx.messages[0].content, /"agentId":"agent","state":"completed","reply":"complete"/);
    const failedVote = round.turns.find(t => t.independent && t.agentId === 'builder');
    assert.equal(failedVote.state, 'failed');
    api.close(); await boot();
    assert.equal((await api.get(id)).leadId, 'scout');
    assert.equal((await api.get(id)).projectRoot, folder);
    await api.control(id, { action: 'retry', turnId: failedVote.id }); await api.idle(id);
    assert.equal(probes.length, 3, 'two other participants and a retry');
    assert.equal(probes.at(-1).o.t.retryOf, failedVote.id);
    for (const { o, peer, image, handoff } of probes) {
      assert.equal(o.t.independent, true);
      assert.equal(o.t.cutoff, failedVote.cutoff);
      assert.equal(o.g.projectRoot, folder);
      assert.equal(o.g.artifacts.find(f => f.id === screen).content, 'aW1hZ2U=');
      assert.match(o.ctx.messages[0].content, /screen.png/);
      assert.match(o.ctx.messages[0].content, /Discussion-agent/);
      assert.doesNotMatch(JSON.stringify([o.ctx, o.g]), /PEER-(QUESTION|ANSWER|OPINION)|peer\.txt|peer-hash|Comparison/);
      assert.equal(peer.isError, true);
      assert.equal(handoff.isError, true);
      assert.equal(JSON.parse(image.content).text, 'aW1hZ2U=');
    }

    // An unanswered brief survives a restart. Its replacement turn retains the cutoff and runs before the comparison.
    const resume = (await api.create({ members: members.slice(0, 2) })).id;
    run = async o => {
      if (o.t.agentId === 'agent') return finished('EARLY-ANSWER');
      await o.askCommander({ question: 'Continue?' }); return finished('Waiting');
    };
    await api.send(resume, { key: 'restart', text: 'Ask first', ...independent });
    const q = await waitFor(resume, g => g.questions.find(x => x.state === 'pending'));
    api.close(); await api.idle(resume); await boot();
    run = async o => finished(o.t.summary ? 'Recap' : 'CONTINUED-ANSWER');
    await api.answerQuestion(resume, { questionId: q.id, text: 'Continue' }); await api.idle(resume);
    const continued = seen.at(-2), comparison = seen.at(-1);
    assert.equal(continued.t.independent, true);
    assert.equal(continued.t.questionId, q.id);
    assert.doesNotMatch(continued.ctx.messages[0].content, /EARLY-ANSWER/);
    assert.equal(comparison.t.summary, true);
    assert.match(comparison.ctx.messages[0].content, /CONTINUED-ANSWER/);

    // A stopped tool has an unknown result. Its saved chip and approval must not imply a live process.
    let decision;
    run = async o => {
      o.emit('agent.token', { delta: 'Starting' });
      o.emit('agent.tool_call', { callId: 'one', name: 'fs.write' });
      decision = await o.prompt({ tool: 'fs.write' });
      return finished('Starting');
    };
    await api.send(id, { key: 'stop', text: 'stop test' });
    const asking = await waitFor(id, g => g.turns.find(t => t.approval));
    assert.equal(asking.approval.expiresAt, clock + 300000);
    await api.control(id, { action: 'stop', turnId: asking.id }); await api.idle(id);
    const stopped = await api.get(id);
    assert.equal(decision, 'cancelled');
    assert.equal(stopped.turns.at(-1).approval, undefined);
    assert.equal(stopped.messages.at(-1).partial, true);
    const chip = stopped.messages.at(-1).flow.steps[0];
    assert.ok(chip.done && chip.isError && chip.interrupted);
    assert.equal(chip.summary, 'No result was recorded');
    await api.send(id, { key: 'expire', text: 'expire test' });
    const ask = await waitFor(id, g => g.turns.find(t => t.approval));
    clock = ask.approval.expiresAt;
    await assert.rejects(api.answer(id, { promptId: ask.approval.promptId, decision: 'once' }), /expired/);
    await api.idle(id);
    assert.equal(decision, 'timeout');
    assert.deepEqual(logs, []);
    console.log('group-rounds: project scope, lead changes, discussion, independent files/questions/retries, comparison, stopped tools and approval deadlines PASS');
  } finally {
    if (api) { api.close(); await Promise.all((await api.list()).groups.map(g => api.idle(g.id))); }
    fs.rmSync(root, { recursive: true, force: true });
  }
})().catch(e => { console.error(e); process.exitCode = 1; });
