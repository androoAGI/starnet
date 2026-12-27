/* node test/agy-crew.test.js — the Antigravity crew member (sidecar/agy/): the ACP client, the host, and the runner driving
   a REAL child process (test/fixtures/fake-agy.js, the shapes the real agy 1.5.27 answered with on 2026-12-09). Zero network,
   zero model calls.

   What it pins, beside the wiring: the §6 boundary (agy is never handed StarNet's tools, transcript or secrets; every run is
   one prompt to agy's own loop), the reach fence as agy flags, fail-closed permissions, and truthful run events. */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const A = require('./_assert.js');
const Acp = require('../sidecar/agy/acp-client.js');
const { makeAgyHost, fenceFlags, parseUsage } = require('../sidecar/agy/host.js');
const { makeAgyRunner, lastUserText, scopeOfKind } = require('../sidecar/agy/runner.js');
const { makeSubUsage, readingSource } = require('../sidecar/sub-usage.js');

const FAKE = path.join(__dirname, 'fixtures', 'fake-agy.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-crew-'));
const argvLog = path.join(tmp, 'argv.log');

(async () => {
  // ---- ACP client: framing, answers, fail-closed permission, close ----
  {
    const out = [];
    const updates = [];
    const c = Acp.makeAcpClient({ write: l => out.push(JSON.parse(l)), onUpdate: p => updates.push(p), onPermission: () => ({ optionId: 'nope' }) });
    const p = c.call('initialize', { a: 1 });
    A.eq(out[0].method, 'initialize', 'a call is written as a JSON-RPC request');
    const line = JSON.stringify({ jsonrpc: '2.0', id: out[0].id, result: { ok: true } }) + '\n';
    c.feed(line.slice(0, 7)); c.feed(line.slice(7));   // split across chunks
    A.eq(await p, { ok: true }, 'a reply split across chunks resolves its call');
    c.feed(JSON.stringify({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's', update: { sessionUpdate: 'plan', entries: [] } } }) + '\n');
    A.eq(updates.length, 1, 'session/update reaches onUpdate');
    c.feed(JSON.stringify({ jsonrpc: '2.0', id: 9, method: 'session/request_permission', params: { options: [{ optionId: 'ok', kind: 'allow_once' }] } }) + '\n');
    await new Promise(r => setImmediate(r));
    A.eq(out[out.length - 1].result, { outcome: { outcome: 'cancelled' } }, 'a choice agy did not offer approves nothing');
    c.feed(JSON.stringify({ jsonrpc: '2.0', id: 10, method: 'fs/read_text_file', params: {} }) + '\n');
    A.eq(out[out.length - 1].error && out[out.length - 1].error.code, -32601, 'StarNet offers agy no file system of its own');
    const q = c.call('session/prompt', {});
    c.close('gone');
    let rejected = false; try { await q; } catch (e) { rejected = e.code === 'agy_closed'; }
    A.ok(rejected, 'closing rejects a pending call');
    A.eq(Acp.permissionAnswer(null, [{ optionId: 'x', kind: 'allow_once' }]), { outcome: { outcome: 'cancelled' } }, 'no choice = cancelled');
    A.eq(Acp.permissionAnswer({ optionId: 'x' }, [{ optionId: 'x', kind: 'allow_once' }]), { outcome: { outcome: 'selected', optionId: 'x' } }, 'an offered choice is selected');
    A.eq(Acp.optionsByKind([{ optionId: 'a', kind: 'allow_once' }, { optionId: 'r', kind: 'reject_once' }]), { once: 'a', always: null, deny: 'r' }, 'options sort by ACP kind');
  }
  // ---- mapUpdate ----
  {
    A.eq(Acp.mapUpdate({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'hi' } }), [{ type: 'text', delta: 'hi' }], 'message chunk -> text');
    A.eq(Acp.mapUpdate({ sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'secret thoughts' } }), [{ type: 'reasoning', on: true }], 'a thought is a flag, never its text');
    const t = Acp.mapUpdate({ sessionUpdate: 'tool_call', toolCallId: 'c1', title: 'Edit a.js', kind: 'edit', locations: [{ path: 'a.js' }], rawInput: { x: 1 } });
    A.eq(t[0].name, 'agy_edit', "agy's tools show as agy_<kind>, never a StarNet tool name");
    A.eq(t[0].locations, ['a.js'], 'locations ride along');
    A.eq(Acp.mapUpdate({ sessionUpdate: 'tool_call_update', toolCallId: 'c1', status: 'failed', content: [{ type: 'content', content: { type: 'text', text: 'boom' } }] })[0], { type: 'tool_update', callId: 'c1', status: 'failed', output: 'boom', isError: true }, 'a failed tool update');
    A.eq(Acp.mapUpdate({ sessionUpdate: 'available_commands_update' }), [], 'unknown updates are ignored');
    A.eq(Acp.mapUpdate({ session_update: 'agent_message_chunk', content: 'x' }), [{ type: 'text', delta: 'x' }], 'snake_case keys agy mirrors are read');
  }
  // ---- host: the fence as flags, usage, env ----
  {
    A.eq(fenceFlags({ mode: 'ask' }), ['--sandbox'], 'ASK: sandboxed default mode');
    A.eq(fenceFlags({ mode: 'project', dirs: ['C:/p'] }), ['--sandbox', '--add-dir', 'C:/p'], 'FULL ACCESS on a trusted project: sandboxed, the project added');
    A.eq(fenceFlags({ mode: 'host' }), ['--dangerously-skip-permissions'], 'FULL ACCESS on THIS COMPUTER: never asks');
    A.eq(fenceFlags({ mode: 'everything' }), ['--sandbox'], 'an unknown mode is ASK (fail-closed)');
    A.eq(fenceFlags(null), ['--sandbox'], 'no fence is ASK');
    const u = parseUsage(fs.readFileSync(FAKE, 'utf8') && JSON.stringify({ status: 'SUCCESS', command: { data: { groups: [{ name: 'Gemini Models', buckets: [{ id: 'g', window: '5h', remaining_fraction: 1.4, reset_time: 'x' }] }] } } }));
    A.eq(u.signedIn, true, 'usage with groups = signed in');
    A.eq(u.groups[0].buckets[0].remaining, 1, 'a fraction is clamped to 0..1');
    A.eq(parseUsage('not json').signedIn, false, 'a non-JSON answer is not signed in');
    A.eq(parseUsage(JSON.stringify({ status: 'ERROR', error: 'authentication required' })).signedIn, false, 'an error answer is signed out');
    const host = makeAgyHost({ env: { PATH: 'x', STARNET_AGY_BIN: FAKE, OPENAI_API_KEY: 'sk-1', ANTHROPIC_API_KEY: 'a', GEMINI_API_KEY: 'g', GITHUB_TOKEN: 't', SKYNET_API_TOKEN: 's', NODE_OPTIONS: '--x', HOME: tmp, LANG: 'C' } });
    const env = host.childEnv();
    A.eq(Object.keys(env).sort(), ['AGY_CLI_DISABLE_AUTO_UPDATE', 'HOME', 'LANG', 'PATH'], 'agy inherits no provider key, station token or Node hook');
    A.eq(env.AGY_CLI_DISABLE_AUTO_UPDATE, 'true', 'a session StarNet started never self-updates mid-run');
    A.eq(host.command().args, [FAKE], 'a JS stand-in runs on the station Node');
    A.eq(makeAgyHost({ env: { PATH: '', STARNET_AGY_BIN: path.join(tmp, 'missing.exe') } }).command(), null, 'a configured bin that is not there = not installed');
    A.eq(makeAgyHost({ env: { PATH: tmp, STARNET_AGY_BIN: '' }, platform: 'linux' }).installed(), false, 'no agy anywhere = not installed');
    A.eq(await host.version(), '1.5.27', 'version from agy itself');
    const usage = await host.usage();
    A.eq([usage.signedIn, usage.groups.length, usage.groups[0].buckets[1].window], [true, 2, '5h'], 'usage --json parsed');
    const out = await makeAgyHost({ env: { PATH: 'x', STARNET_AGY_BIN: FAKE, FAKE_AGY_SIGNED_OUT: '1' } }).usage();
    A.eq(out.signedIn, false, 'a signed-out agy reads signed out');
  }
  A.eq(lastUserText([{ role: 'user', content: 'old' }, { role: 'assistant', content: 'x' }, { role: 'user', content: [{ type: 'text', text: 'new' }, { type: 'image_url' }] }]), 'new', 'only the newest user message goes to agy');

  {
    // A warm process can lose its output pipe without exiting. Buffer boundaries are not character boundaries.
    const { EventEmitter } = require('events');
    const { PassThrough } = require('stream');
    const children = [], prompts = [], events = [], killed = [], outcomes = [];
    const q = makeAgyRunner({ host: {
      killTree(child) { killed.push(child); },
      spawnAcp() {
        const c = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough() });
        const sessionId = 's' + children.push(c);
        c.stdin.on('data', line => {
          const { method, id, params } = JSON.parse(line);
          const reply = result => c.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result }) + '\n');
          if (method === 'initialize') return reply({});
          if (method === 'session/new') return reply({ sessionId, models: { currentModelId: 'gemini-4-neon-high' } });
          if (method !== 'session/prompt') return;
          const text = params.prompt[0].text;
          prompts.push([sessionId, text]);
          if (text === 'lost') return c.stdout.end();
          const update = { sessionUpdate: 'agent_message_chunk', content: text + '🌞' };
          const bytes = Buffer.from(JSON.stringify({ jsonrpc: '2.0', method: 'session/update', params: { sessionId, update } }) + '\n');
          const cut = bytes.indexOf('🌞') + 1;
          c.stdout.write(bytes.subarray(0, cut));
          c.stdout.write(bytes.subarray(cut));
          reply({ stopReason: 'end_turn' });
        });
        return c;
      }
    } });
    const turn = text => q.run({ agentId: 'a', runId: text, model: 'gemini-4-neon-high', messages: [{ role: 'user', content: text }],
      emit(name, payload) { if (payload.runId === 'lost') events.push(name); } });
    try {
      A.eq((await turn('first')).text, 'first🌞', 'ACP preserves split UTF-8');
      turn('lost').then(r => outcomes.push(r.failureCode));
      turn('next').then(r => outcomes.push(r.text));
      await new Promise(resolve => setImmediate(resolve));   // drain the in-memory streams, never wait on a wedged turn
      A.eq(events, ['agent.run.start', 'agent.run.error', 'agent.run.end'], 'lost output fails the warm turn exactly once');
      A.eq(prompts, [['s1', 'first'], ['s1', 'lost'], ['s2', 'next']], 'the queue advances on a fresh child without replay');
      A.eq(outcomes, ['agy_failed', 'next🌞'], 'the queued reply survives');
      children[0].stdout.emit('error', new Error('late pipe error'));
      children[0].emit('exit', 1);
      A.ok(killed.length === 1 && killed[0] === children[0] && q.sessions() === 1, 'late exit cannot evict the replacement');
      children[1].emit('exit', 0);
      A.eq([q.sessions(), killed.length], [0, 1], 'an idle exit retires the session without killing a stale PID');
    } finally { q.closeAll(); }
  }
  // ---- runner against the real child process ----
  const env = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot || '', STARNET_AGY_BIN: FAKE, FAKE_AGY_ARGV_LOG: argvLog, OPENAI_API_KEY: 'sk-should-not-leak' };
  const host = makeAgyHost({ env });
  let t = 0;
  const runner = makeAgyRunner({ host, now: () => (t += 5), idleMs: 60000 });
  const go = async (text, extra) => {
    const events = [];
    const res = await runner.run(Object.assign({ agentId: 'a1', runId: 'r' + (++t), trigger: 'directive', messages: [{ role: 'user', content: text }], cwd: tmp, fence: { mode: 'ask' }, sessionKey: 'a1|s1', emit: (n, p) => events.push({ n, p }) }, extra || {}));
    return { res, events, names: events.map(e => e.n) };
  };
  {
    const r = await go('hello there');
    A.eq(r.names[0], 'agent.run.start', 'run starts first');
    A.eq(r.names[r.names.length - 1], 'agent.run.end', 'run ends last');
    A.eq(r.names.filter(n => n === 'agent.run.start').length + r.names.filter(n => n === 'agent.run.end').length, 2, 'exactly one start and one end');
    A.eq(r.res.reason, 'done', 'a clean turn is done');
    A.eq(r.res.usd, 0, 'a plan run books $0');
    A.ok(/agy heard: hello there/.test(r.res.text), 'the reply streams from agy: ' + r.res.text);
    A.eq(r.events.find(e => e.n === 'agent.run.end').p, { agentId: 'a1', runId: r.events[0].p.runId, reason: 'done', turns: 1, usd: 0 }, 'run.end payload');
    A.eq(runner.sessions(), 1, 'the conversation keeps one warm agy');
  }
  {
    const unknown = await go('unknown outcome');
    A.eq([unknown.res.reason, unknown.names.includes('agent.run.error')], ['error', true], 'unknown terminal state never implies success');
    const empty = await go('end with no answer');
    A.eq([empty.res.reason, empty.res.failureCode, empty.names.includes('agent.run.error')], ['error', 'agy_empty_reply', true], 'an empty turn is an explicit error');
    const assigned = await go('', { entryBrief: 'Sort by urgency.', messages: [
      { role:'system', content:'private persona' }, { role:'user', content:'past request' },
      { role:'user', content:'Two tickets' }] });
    A.ok(assigned.res.text.includes('Sort by urgency.') && assigned.res.text.includes('Two tickets') &&
      !/private persona|past request/.test(assigned.res.text), 'one assignment includes only the saved instruction and current Inbox');
    const same = await go('Sort by urgency.', { entryBrief:'Sort by urgency.' });
    A.eq(same.res.text.split('Sort by urgency.').length, 2, 'an Inbox defaulting to the instruction sends it once');
    const image = await go('', { entryBrief: 'Describe this', messages: [{ role: 'user', content: [{ type: 'text', text: 'describe' }, { type: 'image_url' }] }] });
    A.eq([image.res.reason, image.res.failureCode], ['error', 'agy_attachment'], 'never silently drop an attachment');
    const r = await go('second message', { model: 'gemini-4-carbon-high' });
    A.ok(/model gemini-4-carbon-high/.test(r.res.text), 'the picked model is set on the session: ' + r.res.text);
    const starts = fs.readFileSync(argvLog, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)).filter(x => x.argv);
    A.eq(starts.filter(x => x.argv[0] === 'acp').length, 1, 'the second message reused the same agy process');
    A.eq(starts.find(x => x.argv[0] === 'acp').argv, ['acp', '--sandbox'], 'ASK starts agy sandboxed in its default mode');
    A.eq(starts.find(x => x.argv[0] === 'acp').secretSeen.filter(k => /OPENAI/.test(k)), [], 'the station env key never reaches agy');
  }
  {
    const r = await go('please use a tool', { ask: async f => { A.ok(f.fresh === true && /Write hello\.txt/.test(f.argsSummary), 'the card says what agy wants: ' + f.argsSummary); return 'once'; } });
    const call = r.events.find(e => e.n === 'agent.tool_call');
    A.eq(call && call.p.name, 'agy_edit', 'the tool call shows on the station');
    const res = r.events.find(e => e.n === 'agent.tool_result');
    A.eq(res && [res.p.ok, res.p.isError], [true, false], 'approved: the tool completed');
    A.ok(/Wrote hello/.test(r.res.text), 'agy carried on after the approval');
    A.ok(/"permission":"allow-once"/.test(fs.readFileSync(argvLog, 'utf8')), "the card's once answers agy's allow_once");
  }
  {
    const r = await go('please use a tool', { ask: async () => 'deny' });
    const res = r.events.find(e => e.n === 'agent.tool_result');
    A.eq(res && [res.p.ok, res.p.isError], [false, true], 'denied: the tool failed');
    A.ok(/"permission":"reject"/.test(fs.readFileSync(argvLog, 'utf8')), "a deny answers agy's own reject option");
  }
  {
    fs.writeFileSync(argvLog, '');
    const r = await go('please use a tool');   // no ask handler: an unattended surface
    A.ok(/"permission":"reject"/.test(fs.readFileSync(argvLog, 'utf8')), 'an unattended run denies every ask');
    A.eq(r.res.reason, 'done', 'the run itself still ends cleanly');
  }
  {
    const r = await go('please use a tool', { ask: async () => { throw new Error('card broke'); } });
    A.eq(r.events.find(e => e.n === 'agent.tool_result').p.ok, false, 'a broken card denies (fail-closed)');
  }
  {
    const ac = new AbortController();
    const p = go('wait for it', { signal: ac.signal });
    setTimeout(() => ac.abort(), 300);
    const r = await p;
    A.eq(r.res.reason, 'cancelled', 'Stop cancels the agy turn');
    const res = r.events.find(e => e.n === 'agent.tool_result');
    A.eq(res && [res.p.ok, res.p.summary], [false, 'stopped'], 'an open tool is closed as stopped');
  }
  {
    const r = await go('quota please');
    A.eq([r.res.reason, r.res.failureCode], ['error', 'quota_exhausted'], 'an out-of-quota plan is quota_exhausted');
    A.ok(r.names.includes('agent.run.error'), 'with a run.error naming it');
  }
  {
    const r = await go('hello', { model: 'gpt-9-imaginary' });
    A.eq(r.res.failureCode, 'agy_model_unavailable', 'a model agy does not offer is refused honestly');
  }
  {
    // No internet: agy opens a session with no model list (agy 1.6.1, 2026-12-26). That session is not kept, or the chat would go on failing for
    // 20 minutes after the internet is back; and its reason is never the model or the sign-in, whatever agy printed.
    const state = path.join(tmp, 'agy-state-offline');
    const q = makeAgyRunner({ host: makeAgyHost({ env: Object.assign({}, env, { FAKE_AGY_STATE_FILE: state }) }), now: () => (t += 5), idleMs: 60000 });
    const send = text => q.run({ agentId: 'a1', runId: 'r' + (++t), model: 'gemini-4-carbon-high', messages: [{ role: 'user', content: text }], cwd: tmp, fence: { mode: 'ask' }, sessionKey: 'a1|net', emit: () => {} });
    fs.writeFileSync(state, 'offline');
    const off = await send('hello');
    A.eq([off.reason, off.failureCode, off.error], ['error', 'agy_failed', 'Antigravity stopped: it could not load its models. Check your internet connection, then send this again. It had not started on this, so nothing ran.'], 'no model list is a connection problem');
    A.eq(q.sessions(), 0, 'the session without models is ended');
    fs.writeFileSync(state, 'in');
    const on = await send('hello again');
    A.eq([on.reason, on.model], ['done', 'gemini-4-carbon-high'], 'the same chat works as soon as the internet is back');
    q.closeAll();
  }
  {
    const r = await go('think about it');
    const on = r.events.filter(e => e.n === 'agent.reasoning').map(e => e.p.on);
    A.eq(on, [true, false], 'reasoning flips on then off, with no thought text');
  }
  {
    const r = await go('die now');
    A.eq([r.res.reason, r.res.failureCode], ['error', 'agy_failed'], 'agy exiting mid-turn is an error');
    const again = await go('hello again');
    A.eq(again.res.reason, 'done', 'the next message starts a fresh agy');
  }
  {
    fs.writeFileSync(argvLog, '');
    const r = await go('hi', { fence: { mode: 'host' }, sessionKey: 'a1|host' });
    A.eq(r.res.reason, 'done', 'host fence run');
    const start = fs.readFileSync(argvLog, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)).find(x => x.argv && x.argv[0] === 'acp');
    A.eq(start.argv, ['acp', '--dangerously-skip-permissions'], 'FULL ACCESS on THIS COMPUTER starts agy without asks');
    const r2 = await go('hi', { fence: { mode: 'ask' }, sessionKey: 'a1|host' });
    A.eq(r2.res.reason, 'done', 'a changed fence restarts agy with the new flags');
    const lines = fs.readFileSync(argvLog, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)).filter(x => x.argv && x.argv[0] === 'acp');
    A.eq(lines[lines.length - 1].argv, ['acp', '--sandbox'], 'the fence is never carried across a change');
  }
  {
    // Real ACP turns + the host's cancellation cascade. Hold the second prompt while the first Stop's
    // grace callback is exercised. No timing assumption about how quickly the worker or the child starts.
    const { sidecarTopLevelFunction } = require('./helpers/source.js');
    const { makeSubagentManager } = require('../sidecar/subagents.js');
    const subagents = makeSubagentManager({ fs, pathMod: path, file: path.join(tmp, 'workers.json'),
      clock: { now: () => ++t }, emit() {}, newId: () => 'child-' + (++t) });
    const cascadeCancelToWorkers = require('vm').runInNewContext('(' + sidecarTopLevelFunction('cascadeCancelToWorkers') + ')',
      { subagents, console: { warn() {} }, failNote(tag, err) { throw err; } });
    let current = null, opens = 0;
    const timers = [];
    const link = {
      servers() { opens++; return []; }, forget() {},
      arm(key, fn) { current = fn(); return () => { current = null; }; }
    };
    const q = makeAgyRunner({ host, link, cascadeCancelToWorkers, now: () => ++t,
      setTimer(fn, ms) { const timer = { fn, ms }; timers.push(timer); return timer; }, clearTimer(timer) { timer.cleared = true; } });
    const turn = id => {
      let ready;
      const ac = new AbortController(), started = new Promise(resolve => { ready = resolve; });
      const done = q.run({ agentId: 'a1', runId: id, streamId: 's1', sessionKey: 'a1|s1', cwd: tmp, signal: ac.signal,
        crewTool: () => id, messages: [{ role: 'user', content: 'wait for it' }],
        emit(name) { if (name === 'agent.tool_call' || name === 'agent.run.end') ready(); } });
      return { ac, started, done };
    };
    try {
      const a = turn('first');
      await a.started;
      const child = subagents.start({ leadId: 'a1', agentId: 'worker', prompt: 'stay busy', parentRunId: 'first' }, () => new Promise(() => {}));
      const skipped = turn('skipped'), b = turn('second');
      skipped.ac.abort();
      await new Promise(resolve => setImmediate(resolve));
      A.eq(current, 'first', 'a queued prompt cannot steal the active crew link');
      a.ac.abort();
      A.eq((await a.done).reason, 'cancelled', 'the first turn acknowledged Stop');
      A.eq((await skipped.done).reason, 'cancelled', 'a queued Stop never starts a prompt');
      A.eq(subagents.get(child.id).status, 'interrupted', 'Stop reaches the background worker');
      await b.started;
      A.eq([opens, current], [1, 'second'], 'the next prompt alone owns the warm connection');
      const grace = timers.find(timer => timer.ms === 5000);
      A.ok(grace && grace.cleared, 'the acknowledged Stop disarmed its deadline');
      if (grace) grace.fn();
      A.eq(q.sessions(), 1, 'even a stale deadline cannot kill the next prompt');
      const pending = turn('forgotten');
      q.closeStream('s1');
      A.eq([(await b.done).reason, (await pending.done).reason, q.sessions(), current],
        ['cancelled', 'cancelled', 0, null], 'forget closes warm context, aborts queued work and drops the binding');
    } finally { q.closeAll(); }
  }
  {
    const signedOut = makeAgyRunner({ host: makeAgyHost({ env: Object.assign({}, env, { FAKE_AGY_SIGNED_OUT: '1' }) }) });
    const events = [];
    const res = await signedOut.run({ agentId: 'a2', runId: 'rs', messages: [{ role: 'user', content: 'hi' }], cwd: tmp, sessionKey: 'k', emit: (n, p) => events.push({ n, p }) });
    // the real agy (1.6.1, 2026-12-26) gives this same answer with no internet, so the words name both and never claim a sign-out
    A.eq([res.failureCode, res.error, res.rowError], ['agy_failed'].concat(Array(2).fill('Antigravity stopped: it has no internet or is signed out. Check your connection and send this again, or press SIGN IN on its Settings card. It had not started on this, so nothing ran.')), 'agy without a usable sign-in: the connection or the sign-in, whole in its history row too');
    A.eq(events.find(e => e.n === 'agent.run.error').p.transient, true, 'a schedule may try again: nothing was handed over');
    signedOut.closeAll();
    const missing = makeAgyRunner({ host: makeAgyHost({ env: { PATH: '', STARNET_AGY_BIN: path.join(tmp, 'nope.exe') } }) });
    const r3 = await missing.run({ agentId: 'a3', runId: 'rm', messages: [{ role: 'user', content: 'hi' }], cwd: tmp, sessionKey: 'k', emit: () => {} });
    A.eq(r3.failureCode, 'agy_not_installed', 'not installed is named');
  }
  {
    // two messages at once on one conversation run one after the other
    const [a, b] = await Promise.all([go('first'), go('second')]);
    A.ok(/first/.test(a.res.text) && /second/.test(b.res.text), 'queued messages each get their own reply');
  }
  {
    const r = await go('');
    A.eq(r.res.reason, 'error', 'an empty message is not sent to agy');
  }
  runner.closeAll();
  A.eq(runner.sessions(), 0, 'closeAll ends every agy');
  // ---- consent scopes and USAGE windows ----
  A.eq(['read', 'search', 'think', 'execute', 'edit', 'delete', 'fetch', 'other'].map(scopeOfKind), ['read', 'read', 'read', 'execute', 'write', 'write', 'write', 'write'],
    'agy kinds map to StarNet consent scopes: looking reads, running executes, everything else writes');
  const su = makeSubUsage({ clock: { now: () => 7 } });
  su.observeAgy('', parseUsage(JSON.stringify({ status: 'SUCCESS', command: { data: { groups: [{ name: 'Gemini Models', buckets: [
    { id: 'g-5h', window: '5h', remaining_fraction: 0.25, reset_time: '2026-12-10T05:00:00Z' }, { id: 'g-w', window: 'weekly' }] }] } } })).groups);
  const agyEntry = su.get('antigravity', 'primary');
  A.eq(agyEntry && agyEntry.windows.map(w => [w.label, w.usedPct, w.minutes, w.resetsAt]), [['Gemini Models · 5-hour', 75, 300, Date.parse('2026-12-10T05:00:00Z')], ['Gemini Models · week', null, 10080, null]],
    'USAGE keeps what agy says: used = 1 - left, an unstated fraction stays unknown (never 0)');
  A.eq(readingSource('antigravity'), 'agy usage', 'a hold citing the reading names agy usage as its source');
  su.observeAgy('', []);
  A.eq(su.get('antigravity', 'primary').seenAt, 7, 'an empty answer keeps the last reading');
  A.report('agy crew (ACP client, host, runner)');
})().catch(e => { console.log('FAIL: threw ' + (e && e.stack || e)); process.exit(1); });
