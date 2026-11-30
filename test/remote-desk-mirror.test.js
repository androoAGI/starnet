/* node test/remote-desk-mirror.test.js — #205, the units under the desk-to-phone mirror (no sidecar; the live proof is
   test/remote-desk-live.e2e.test.js).
     · makeRunFrames is the ONE coalescer: the frames a desk run makes are the frames a phone run makes for the same events
     · makeDeskMirror: decided when the run confirms its start; nothing without a listening phone or outside a conversation
       the phone lists; one run.started, one run.ended, a worker's lifecycle never ends the lead; a throw is the run's error
     · host.seesStream: the phone thread list's own rule, failing closed on an unreadable save */
'use strict';
const A = require('./_assert.js');
const { makeRunFrames, makeDeskMirror } = require('../sidecar/remote/run-frames.js');
const { makeRemoteHost } = require('../sidecar/remote/host.js');

// a hand-cranked timer: flush() runs only when the test says so
function clock() {
  const q = [];
  return { setTimer: (fn) => { q.push(fn); return q.length; }, clearTimer: (id) => { q[id - 1] = null; }, tick: () => { const fns = q.splice(0); for (const f of fns) if (f) f(); } };
}
const RUN = 'run-1';
const script = [
  ['agent.run.start', { agentId: 'forge', runId: RUN, trigger: 'directive', model: 'm' }],
  ['agent.token', { agentId: 'forge', runId: RUN, delta: 'Hel' }], ['tick'],
  ['agent.token', { agentId: 'forge', runId: RUN, delta: 'lo' }], ['tick'],
  ['agent.tool_call', { agentId: 'forge', runId: RUN, callId: 'c1', name: 'fs_read', argsSummary: 'notes.md' }],
  ['agent.tool_result', { agentId: 'forge', runId: RUN, callId: 'c1', ok: true, isError: false, ms: 12 }],
  ['agent.token', { agentId: 'forge', runId: RUN, delta: 'Done.' }],
  ['agent.run.error', { agentId: 'worker', runId: 'worker-run', message: 'a worker failed' }],   // a delegated worker: never this run's error
  ['agent.run.end', { agentId: 'worker', runId: 'worker-run', reason: 'error', turns: 1, usd: 0 }],
  ['agent.run.end', { agentId: 'forge', runId: RUN, reason: 'done', turns: 2, usd: 0.0012 }]
];

// 1. the same events make the same frames through the shared coalescer (a phone run) and the desk mirror
{
  const c1 = clock(), phone = [];
  const f = makeRunFrames({ runId: RUN, broadcast: (e) => phone.push(e), setTimer: c1.setTimer, clearTimer: c1.clearTimer });
  for (const [n, p] of script) if (n === 'tick') c1.tick(); else f.emit(n, p);
  f.settle();
  phone.push(f.endFrame({ agentId: 'forge', streamId: 'ws_a', aborted: false }));

  const c2 = clock(), desk = [];
  const m = makeDeskMirror({ broadcast: (e) => desk.push(e), listening: () => true, sees: (id) => id === 'ws_a', setTimer: c2.setTimer, clearTimer: c2.clearTimer });
  const w = m.watch({ runId: RUN, agentId: 'forge', streamId: 'ws_a' });
  for (const [n, p] of script) if (n === 'tick') c2.tick(); else w.emit(n, p);
  A.eq(w.end({ aborted: false }), true, 'the mirror ends the run it started');
  A.eq(desk[0], { type: 'run.started', runId: RUN, agentId: 'forge', streamId: 'ws_a', source: 'desk' }, 'the desk run opens with run.started, naming its conversation');
  A.eq(desk.slice(1), phone, 'every later frame is the frame a phone run makes for the same events');
  A.eq(phone.map(e => e.type), ['run.text', 'run.delta', 'run.tool', 'run.step', 'run.text', 'run.ended'], 'text, then only its growth, the step, the new reply after the step, the end');
  A.eq([phone[5].outcome, phone[5].error, phone[5].usd, phone[5].streamId], ['succeeded', null, 0.0012, 'ws_a'], "a delegated worker's error never turns the lead's end red");
  A.eq(w.end({ aborted: false }), false, 'and only once');
}

// 2. nothing is mirrored without a listening phone, outside a listed conversation, or for another run's start
{
  let reads = 0;
  const out = [];
  const m = makeDeskMirror({ broadcast: (e) => out.push(e), listening: () => false, sees: () => { reads++; return true; } });
  const w = m.watch({ runId: RUN, agentId: 'forge', streamId: 'ws_a' });
  for (const [n, p] of script) if (n !== 'tick') w.emit(n, p);
  A.eq([w.end({}), out.length, reads], [false, 0, 0], 'no phone listening: no frame, and the conversation is not even read');

  const m2 = makeDeskMirror({ broadcast: (e) => out.push(e), listening: () => true, sees: () => false });
  const w2 = m2.watch({ runId: RUN, agentId: 'forge', streamId: 'ws_group' });
  for (const [n, p] of script) if (n !== 'tick') w2.emit(n, p);
  A.eq([w2.end({}), out.length], [false, 0], 'a conversation the phone does not list: no frame');

  const m3 = makeDeskMirror({ broadcast: (e) => out.push(e), listening: () => true, sees: () => { throw new Error('save unreadable'); } });
  const w3 = m3.watch({ runId: RUN, agentId: 'forge', streamId: 'ws_a' });
  w3.emit('agent.run.start', { runId: RUN });
  A.eq([w3.end({}), out.length], [false, 0], 'a visibility check that throws mirrors nothing (fail closed)');

  const m4 = makeDeskMirror({ broadcast: (e) => out.push(e), listening: () => true, sees: () => true });
  const w4 = m4.watch({ runId: RUN, agentId: 'forge', streamId: 'ws_a' });
  w4.emit('agent.run.start', { runId: 'someone-else' });
  w4.emit('agent.token', { runId: RUN, delta: 'x' });
  A.eq([w4.end({}), out.length], [false, 0], "another run's start does not open this one");
  const w5 = m4.watch({ runId: RUN, agentId: 'forge', streamId: '' });
  w5.emit('agent.run.start', { runId: RUN });
  A.eq([w5.end({}), out.length], [false, 0], 'a run outside any conversation: no frame');
}

// 3. a run that never ended on its own: stopped when aborted, else an error carrying the throw
{
  const out = [];
  const m = makeDeskMirror({ broadcast: (e) => out.push(e), listening: () => true, sees: () => true });
  const w = m.watch({ runId: RUN, agentId: 'forge', streamId: 'ws_a' });
  w.emit('agent.run.start', { runId: RUN });
  w.end({ aborted: true });
  A.eq([out[1].type, out[1].reason, out[1].outcome], ['run.ended', 'stopped', 'stopped'], 'aborted before its end: stopped');
  const w2 = m.watch({ runId: 'run-2', agentId: 'forge', streamId: 'ws_a' });
  w2.emit('agent.run.start', { runId: 'run-2' });
  w2.end({ error: 'provider exploded' });
  A.eq([out[3].reason, out[3].error, out[3].outcome], ['error', 'provider exploded', 'failed'], 'a throw is the run\'s error');
}

// 4. host.seesStream = the thread list's rule
{
  const sessions = [
    { id: 'ws_direct', conversationMode: 'direct' }, { id: 'ws_group', conversationMode: 'group' },
    { id: 'ws_arch', archived: true }, { id: 'ws_worker', worker: true }
  ];
  let broken = false;
  const host = makeRemoteHost({ now: () => 1, deskSessions: () => { if (broken) throw new Error('locked'); return sessions; }, workerThreadIds: () => ['th_worker'], roster: () => [] });
  const seen = ['ws_direct', 'remote_forge_1', 'ws_group', 'ws_arch', 'ws_worker', 'th_worker', 'global', 'cron-nightly', 'nightshift-x', 'workshop-r', '', 'bad id', null].map(id => host.seesStream(id));
  A.eq(seen, [true, true, false, false, false, false, false, false, false, false, false, false, false], 'listed desk sessions and station streams yes; group, archived, worker, background, malformed no');
  broken = true;
  A.eq(host.seesStream('ws_direct'), false, 'an unreadable save says no');
}

A.report('remote desk mirror');
