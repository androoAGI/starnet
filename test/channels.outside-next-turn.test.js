/* node test/channels.outside-next-turn.test.js — a message sent to an outside agent that is still working is its next turn, once (0.17 B12).

   Seen on 0.17: a second message in a chat whose Antigravity agent was busy was answered "Added to the task that is already running — it
   picks this up at its next step", and the agent never got it. StarNet's own loop reads such a note at its next step; an outside agent
   (sidecar/agy/runner.js) takes one message at a time and reads nothing while it works, so the note was dropped at the end of the run.

   The real hub over the real channel store on one in-memory disk; only the run is scripted, and it behaves as the runner does (one
   message per run, 'outside' on its start, 'cancelled' when it is stopped). Proves:
     A. a follow-up waits: the chat is told so, the job is not stopped, and it goes once, as the next run, after the first answer;
        several keep their order, each with an answer of its own; one behind a job that failed still goes
     B. a stop of any kind (/stop, "stop", E-STOP, the desk's STOP) takes back what waits: it is never sent and the chat is told, in a
        notice a crash cannot lose; what is sent after the stop goes
     C. a crash while it waits: the notice about the job that was cut off names it, and nothing runs by itself; when that job had
        ended, it runs, once
     D. an edit of a message that waits takes its place; an edit of the one being worked on still replaces the run
     E. in a group everyone's lines wait, and each answer goes to the topic and the message it belongs to
     F. a message for another agent is not held; one that waited for the old agent is not handed to the new one
     G. a chat that owes too many replies keeps such a message back like any that starts a run; the ack names a permission that is open
     H. StarNet's own agents read a follow-up at their next step, as before
     I. the line itself (next-turn.js): one at a time, in order, also when a turn starts no run
     J. while an update waits for the agents: what is kept meanwhile goes with the job it was sent behind, whatever stops that job, and is
        named once; when the job ends by itself, it runs after the update
     K. a correction kept by an update wait runs after it, the last one only, also for StarNet's own agents; a stop takes it back
     L. a correction has the place of the words it corrects as long as those wait, also when newer ones wait behind them or an update waits
     M. when the agent is moved to a StarNet model meanwhile, what waits still goes in order
     N. the review of all this: kept messages, albums and what a crash left keep their order, their corrections and their stop, for every
        agent and on 0.16.0 too; each answer goes to its own topic */
'use strict';
const A = require('./_assert.js');
const pathMod = require('path');
const { makeChannelStore } = require('../sidecar/channels/store.js');
const { makeChannelHub } = require('../sidecar/channels/hub.js');
const { makeNextTurn, waiting, notSent, neverSent } = require('../sidecar/channels/next-turn.js');
const { killAll } = require('../sidecar/halt.js');

function memFs() {
  const files = new Map();
  return {
    files,
    readFileSync(p) { if (!files.has(p)) { const e = new Error('ENOENT: ' + p); e.code = 'ENOENT'; throw e; } return files.get(p); },
    writeFileSync(p, data) { files.set(p, String(data)); },
    renameSync(a, b) { if (!files.has(a)) { const e = new Error('ENOENT: ' + a); e.code = 'ENOENT'; throw e; } files.set(b, files.get(a)); files.delete(a); },
    mkdirSync() {}
  };
}
let clk = 1000;
const tick = () => new Promise(r => setTimeout(r, 0));
async function waitFor(pred, what) { for (let i = 0; i < 400; i++) { if (pred()) return true; await tick(); } A.ok(false, 'waited for: ' + what); return false; }
async function quiet() { for (let i = 0; i < 12; i++) await tick(); }

const WAITS = '↪ Antigravity is still working on the message before this one. It gets this one when that is done.';
const agy = (agentId) => ({ provider: 'antigravity', model: 'gemini-3-pro', configured: true, key: '', agentId: agentId || 'nova' });

let boots = 0;
// ONE PROCESS over the disk. Every run waits until the test ends it: run.end('its answer'), run.fail('why'); a stop ends it 'cancelled'
function boot(disk, extra, storeOpts) {
  const tag = 'p' + (++boots), sends = [], routes = [], runs = [], steered = [], opts = extra || {};
  let sec = opts.secrets || agy();
  const store = makeChannelStore(Object.assign({ fs: disk, pathMod, root: '/ws/channels', clock: { now: () => clk++ } }, storeOpts || {}));
  const hub = makeChannelHub(Object.assign({
    channel: 'telegram', store, secrets: () => sec, emit: () => {}, sleep: () => Promise.resolve(), outboxRetryMs: 5, recoverMs: 1e9,
    newId: (() => { let n = 0; return () => tag + '-run-' + (++n); })(),
    isOwner: () => true, ownerTrusted: m => m.chatType === 'dm',
    steerRun: async (runId, text) => { steered.push(text); return { ok: true, status: 200 }; },
    send: async (chatId, text, o) => { sends.push(String(text)); routes.push([(o || {}).threadId, (o || {}).replyTo]); return { ok: true, messageId: tag + '-m' + sends.length }; },
    runOnce: o => new Promise(resolve => {
      const run = { asked: o.messages[o.messages.length - 1].content, runId: o.runId, o, over: false };
      const finish = end => { if (run.over) return; run.over = true; o.emit('agent.run.end', Object.assign({ agentId: o.agentId, runId: o.runId }, end)); resolve({}); };
      run.end = text => { o.emit('agent.token', { runId: o.runId, delta: text }); finish({ reason: 'done' }); };
      run.fail = why => { o.emit('agent.run.error', { runId: o.runId, message: why }); finish({ reason: 'error', failureCode: 'agy_failed' }); };
      run.cancel = () => finish({ reason: 'cancelled' });
      runs.push(run);
      o.emit('agent.run.start', Object.assign({ agentId: o.agentId, runId: o.runId }, o.provider === 'antigravity' ? { outside: true } : {}));
      o.signal.addEventListener('abort', run.cancel, { once: true });
    })
  }, opts.hub || {}));
  return { hub, store, sends, routes, runs, steered, use: s => { sec = s; }, pending: () => store.ledger.pending('telegram').map(r => r.message.text) };
}
let ids = 0;
const dm = (text, over) => Object.assign({ chatId: '42', chatType: 'dm', userId: 'owner', text, messageId: String(++ids), ts: 1 }, over || {});
const asked = p => p.runs.map(r => r.asked);

(async () => {
  // ---- A. it waits, in order, and is then a message of its own ----
  {
    const p = boot(memFs());
    p.hub.onInbound(dm('push the site'));
    await waitFor(() => p.runs.length === 1, 'the job to start');
    const more = [p.hub.onInbound(dm('also tweet it')), p.hub.onInbound(dm('and tell the team'))];
    await waitFor(() => p.sends.length === 2, 'both acknowledgements');
    A.eq([p.sends, p.steered, p.runs[0].over, asked(p)], [[WAITS, WAITS], [], false, ['push the site']],
      'A: both are told they wait; nothing is steered, stopped or started');
    A.eq(p.pending(), ['push the site', 'also tweet it', 'and tell the team'], 'A: every message is kept until it is answered');
    p.runs[0].end('The site is live.');
    await waitFor(() => p.runs.length === 2, 'the first follow-up to go');
    A.eq(asked(p), ['push the site', 'also tweet it'], 'A: the oldest goes, alone');
    p.runs[1].end('Tweeted.');
    await waitFor(() => p.runs.length === 3, 'the second follow-up to go');
    p.runs[2].fail('Antigravity stopped: its program closed.');
    await Promise.all(more);
    A.eq(asked(p), ['push the site', 'also tweet it', 'and tell the team'], 'A: each reached the agent once, in the order it was sent');
    A.eq(p.sends.slice(2), ['The site is live.', 'Tweeted.', '⚠ Antigravity stopped: its program closed.'], 'A: each has its own answer, in order');
    A.eq(p.pending(), [], 'A: nothing is left to replay');
    p.hub.onInbound(dm('one more'));
    await waitFor(() => p.runs.length === 4, 'a later message');
    A.eq(p.sends.length, 5, 'A: a message to a free agent starts at once, with nothing said about waiting');
    const after = p.hub.onInbound(dm('and then this'));
    await waitFor(() => p.sends.length === 6, 'its acknowledgement');
    p.runs[3].fail('Antigravity returned no reply.');
    await waitFor(() => p.runs.length === 5, 'the one behind a failed job');
    p.runs[4].end('ok'); await after;
    A.eq(asked(p).slice(3), ['one more', 'and then this'], 'A: a job that failed does not lose what waited behind it');
    p.hub.close();
  }

  // ---- B. a stop takes back what waits, whoever makes it ----
  const TAKEN = '↪ Not sent to Antigravity: "also tweet it"; "and tell the team". Send them again if you still want them.';
  for (const [how, stop, said] of [
    ['/stop', p => p.hub.onInbound(dm('/stop')), ['Stopped the run in progress.']],
    ['"stop"', p => p.hub.onInbound(dm('stop')), ['Stopped the run in progress.']],
    ['E-STOP', p => killAll(null, p.hub._internals.inflight), ['⏹ Stopped — E-STOP was pressed in the station. This message got no reply and nothing further will run for it.']],
    ['the desk’s STOP', p => p.runs[0].cancel(), null]]) {
    const disk = memFs(), p = boot(disk);
    p.hub.onInbound(dm('push the site'));
    await waitFor(() => p.runs.length === 1, how + ': the job');
    p.hub.onInbound(dm('also tweet it')); p.hub.onInbound(dm('and tell the team'));
    await waitFor(() => p.sends.length === 2, how + ': both wait');
    stop(p);
    await waitFor(() => p.runs[0].over, how + ': the job to end'); await tick();
    A.eq(p.pending().filter(t => /tweet|team/.test(t)), [], 'B ' + how + ': what waited is settled as the job ends, so a crash right after never runs it');
    await waitFor(() => p.sends.includes(TAKEN), how + ': the notice');
    await quiet();
    A.eq(asked(p), ['push the site'], 'B ' + how + ': what waited is never sent');
    A.eq(p.sends.filter(t => t === TAKEN).length, 1, 'B ' + how + ': the chat is told once, by name: ' + JSON.stringify(p.sends.slice(2)));
    if (said) A.eq(p.sends.slice(2).filter(t => t !== TAKEN), said, 'B ' + how + ': and what was stopped');
    A.eq(p.pending(), [], 'B ' + how + ': nothing is left to replay');
    p.hub.onInbound(dm('do this instead'));
    await waitFor(() => p.runs.length === 2, how + ': the next message');
    A.eq(asked(p)[1], 'do this instead', 'B ' + how + ': a message sent after the stop goes');
    p.runs[1].end('ok'); await quiet(); p.hub.close();
  }
  {
    // sent while the stopped job is still letting go: it is after the stop, so it goes
    const q = boot(memFs());
    q.hub.onInbound(dm('push the site'));
    await waitFor(() => q.runs.length === 1, 'the job');
    q.hub.onInbound(dm('also tweet it'));
    await waitFor(() => q.sends.length === 1, 'it waits');
    q.runs[0].end('Live.');
    await waitFor(() => q.runs.length === 2, 'the follow-up');
    q.runs[1].cancel = () => {};
    q.hub.onInbound(dm('/stop'));
    const next = q.hub.onInbound(dm('do this instead'));
    await waitFor(() => q.runs.length === 3, 'the message after the stop');
    q.runs[2].end('ok'); await next;
    A.eq(asked(q), ['push the site', 'also tweet it', 'do this instead'], 'B: a message sent right behind a /stop is not taken back with it');
    A.ok(!q.sends.some(t => /Not sent/.test(t)), 'B: and nothing says it was');
    q.hub.close();
  }
  {
    // the notice is written with the settle: a process that dies before it is on the wire leaves it for the next one
    const disk = memFs();
    let up = true;
    const p = boot(disk, { hub: { send: async (c, t) => (up ? (p.sends.push(t), { ok: true, messageId: 'x' }) : { ok: false, retryable: true, error: 'network' }) } });
    p.hub.onInbound(dm('push the site'));
    await waitFor(() => p.runs.length === 1, 'the job');
    p.hub.onInbound(dm('also tweet it'));
    await waitFor(() => p.sends.length === 1, 'it waits');
    up = false;
    killAll(null, p.hub._internals.inflight);
    await quiet(); p.hub.close();
    const p2 = boot(disk);
    p2.hub.onStatus({ state: 'up' });
    await waitFor(() => p2.sends.length >= 1, 'the notice after the restart');
    await quiet();
    A.ok(p2.sends.some(t => t.includes('↪ Not sent to Antigravity: "also tweet it". Send it again if you still want it.')), 'B: the notice outlives the process: ' + JSON.stringify(p2.sends));
    A.eq(p2.runs.length, 0, 'B: and nothing runs');
    p2.hub.close();
  }

  // ---- C. StarNet stops while a message waits ----
  {
    const disk = memFs(), p1 = boot(disk);
    p1.hub.onInbound(dm('push the site'));
    await waitFor(() => p1.runs.length === 1, 'the job');
    p1.hub.onInbound(dm('also tweet it')); p1.hub.onInbound(dm('/queue and tell the team'));
    await waitFor(() => p1.sends.length === 2, 'both wait');
    p1.hub.close();                                                    // the kill
    const p2 = boot(disk, { hub: { closedNote: () => 'Interrupted: StarNet stopped while Antigravity was working on this. It was not started again. Antigravity had already done: git push origin main. Trying again may repeat that.' } });
    p2.hub.onStatus({ state: 'up' });
    await waitFor(() => p2.pending().length === 0 && p2.sends.length >= 1, 'the notice');
    await quiet();
    A.eq(p2.sends, ['⚠ "push the site" was cut off. StarNet stopped while Antigravity was working on this. It was not started again. Antigravity had already done: git push origin main. Trying again may repeat that.'
      + ' Your 2 follow-ups were never sent: "also tweet it"; "/queue and tell the team". Send those again if you still want them.'], 'C: one notice names the job and what waited behind it');
    A.eq(p2.runs.length, 0, 'C: nothing runs by itself');
    p2.hub.close();
  }
  {
    const disk = memFs(), p1 = boot(disk);
    p1.hub.onInbound(dm('push the site'));
    await waitFor(() => p1.runs.length === 1, 'the job');
    p1.hub.onInbound(dm('also tweet it'));
    await waitFor(() => p1.sends.length === 1, 'it waits');
    p1.store.ledger.settle([p1.store.ledger.pending('telegram')[0].id]);   // the job was answered; the kill lands before the next one starts
    p1.hub.close();
    const p2 = boot(disk);
    p2.hub.onStatus({ state: 'up' });
    await waitFor(() => p2.runs.length === 1, 'the replay');
    p2.runs[0].end('Tweeted.');
    await waitFor(() => p2.pending().length === 0, 'its answer');
    await quiet();
    A.eq([asked(p2), p2.sends], [['also tweet it'], ['Tweeted.']], 'C: behind a job that had ended, it runs, once');
    p2.hub.close();
  }

  // ---- D. edits ----
  {
    const p = boot(memFs());
    p.hub.onInbound(dm('push the site'));
    await waitFor(() => p.runs.length === 1, 'the job');
    const note = dm('also tweat it');
    p.hub.onInbound(note);
    await waitFor(() => p.sends.length === 1, 'it waits');
    p.hub.onInbound(Object.assign({}, note, { text: 'also tweet it', edited: true, editDate: 5 }));
    await waitFor(() => p.sends.length === 2, 'the edit waits too');
    A.eq([p.runs[0].over, p.pending()], [false, ['push the site', 'also tweet it']], 'D: the job goes on, and only the corrected words wait');
    p.runs[0].end('Live.');
    await waitFor(() => p.runs.length === 2, 'the corrected message');
    p.runs[1].end('Tweeted.'); await quiet();
    A.eq(asked(p), ['push the site', 'also tweet it'], 'D: the corrected words go once, as if they had been typed that way');
    const last = dm('push it agin');
    p.hub.onInbound(last);
    await waitFor(() => p.runs.length === 3, 'a new job');
    p.hub.onInbound(Object.assign({}, last, { text: 'push it again', edited: true, editDate: 6 }));
    await waitFor(() => p.runs.length === 4, 'the corrected job');
    A.eq([p.runs[2].over, /edited[\s\S]*push it again$/.test(asked(p)[3])], [true, true], 'D: an edit of the message being worked on still replaces that run');
    p.runs[3].end('ok'); await quiet(); p.hub.close();
  }

  // ---- E. a group ----
  {
    const p = boot(memFs());
    const say = (text, userId, threadId, id) => ({ chatId: '-100', chatType: 'group', userId, text, messageId: id, threadId, ts: 1 });
    p.hub.onInbound(say('push the site', 'ana', '7', '700'));
    await waitFor(() => p.runs.length === 1, 'the job');
    p.hub.onInbound(say('also tweet it', 'ben', '8', '800'));
    await waitFor(() => p.sends.length === 1, 'it waits');
    await quiet();
    A.eq([p.runs[0].over, p.sends, p.routes[0]], [false, [WAITS], ['8', '800']], 'E: another member’s line waits, and is told so where it was written');
    p.runs[0].end('Live.');
    await waitFor(() => p.runs.length === 2, 'the follow-up');
    p.runs[1].end('Tweeted.');
    await waitFor(() => p.sends.length === 3, 'both answers');
    A.eq([p.sends.slice(1), p.routes.slice(1)], [['Live.', 'Tweeted.'], [['7', '700'], ['8', '800']]],
      'E: each answer goes to the topic and the message it belongs to');
    p.hub.close();
  }

  {
    // the job ends while the line saying "it waits" is still on its way
    const out = []; let land = null;
    const p = boot(memFs(), { hub: { send: async (chatId, text, o) => { out.push([text, (o || {}).threadId, (o || {}).replyTo]); if (text === WAITS) await new Promise(r => { land = r; }); return { ok: true, messageId: 'm' + out.length }; } } });
    const say = (text, userId, threadId, id) => ({ chatId: '-100', chatType: 'group', userId, text, messageId: id, threadId, ts: 1 });
    p.hub.onInbound(say('push the site', 'ana', '7', '700')); await waitFor(() => p.runs.length === 1, 'the job');
    p.hub.onInbound(say('also tweet it', 'ben', '8', '800')); await waitFor(() => land, 'the line is on its way');
    p.runs[0].end('Live.'); await waitFor(() => p.runs.length === 2, 'the follow-up');
    land(); await quiet(); p.runs[1].end('Tweeted.'); await waitFor(() => out.length === 3, 'both answers');
    A.eq(out, [[WAITS, '8', '800'], ['Live.', '7', '700'], ['Tweeted.', '8', '800']], 'E: also when the job ends while the line about the wait is still being sent');
    p.hub.close();
  }

  // ---- F. another agent ----
  {
    const p = boot(memFs());
    p.hub.onInbound(dm('push the site'));
    await waitFor(() => p.runs.length === 1, 'the job');
    p.hub.onInbound(dm('also tweet it'));
    await waitFor(() => p.sends.length === 1, 'it waits');
    p.use(agy('rex')); p.store.saveChatRecord('42', { agentId: 'rex' });
    p.runs[0].end('Live.');
    await waitFor(() => p.sends.length === 3, 'the notice');
    await quiet();
    A.eq([asked(p), p.sends.slice(1), p.pending()], [['push the site'], ['Live.', '↪ Not sent to Antigravity: "also tweet it". Send it again if you still want it.'], []],
      'F: words that waited for one agent are not handed to another');
    p.hub.onInbound(dm('hello rex'));
    await waitFor(() => p.runs.length === 2, 'the other agent');
    p.use(agy('nova')); p.store.saveChatRecord('42', { agentId: 'nova' });
    p.hub.onInbound(dm('hello nova'));
    await waitFor(() => p.runs.length === 3, 'the first agent again');
    A.eq([p.runs[1].over, p.runs[2].o.agentId], [true, 'nova'], 'F: a message for another agent replaces the run, as before');
    p.runs[2].end('hi'); await quiet(); p.hub.close();
  }

  // ---- G. backpressure, and a permission that is open ----
  {
    const p = boot(memFs(), null, { ledgerLimits: { laneMaxDeliveries: 2 } });
    p.hub.onInbound(dm('push the site'));
    await waitFor(() => p.runs.length === 1, 'the job');
    p.hub._internals.inflight.get('42').awaitingConsent = 1;
    p.hub.onInbound(dm('yes'));
    await waitFor(() => p.sends.length === 1, 'it waits');
    A.eq(p.sends[0], '↪ Antigravity is waiting for your answer to the permission request above. Tap Allow or Deny there (a typed yes or no does not answer it). It gets this message when it is done.',
      'G: a typed answer to a permission is told what does answer it');
    for (let i = 0; i < 2; i++) p.store.ledger.enqueue({ id: 'notice:old' + i, channel: 'telegram', chatId: '42', kind: 'notice', parts: ['an older reply ' + i] });
    A.ok(p.store.ledger.laneFull('telegram|42'), 'fixture: the chat owes as many replies as it may');
    p.hub.onInbound(dm('also tweet it'));
    await quiet();
    A.ok((p.store.ledger.pending('telegram').find(r => r.message.text === 'also tweet it') || {}).deferred === true, 'G: it will start a run, so a chat that owes too many replies keeps it back');
    p.hub.close();
  }

  // ---- H. StarNet's own agents ----
  {
    const p = boot(memFs(), { secrets: { provider: 'openrouter', model: 'm', key: 'k', configured: true, agentId: 'nova' } });
    p.hub.onInbound(dm('write the plan'));
    await waitFor(() => p.runs.length === 1, 'the run');
    await p.hub.onInbound(dm('make it short'));
    A.eq([p.steered, p.sends], [['make it short'], ['↪ Added to the task that is already running — it picks this up at its next step, no restart.']], 'H: a follow-up joins StarNet’s own loop');
    p.runs[0].end('Done.'); await quiet();
    A.eq(p.runs.length, 1, 'H: and starts no run');
    p.hub.close();
  }

  // ---- J. an update waits (WAIT FOR AGENTS keeps what is sent meanwhile) while an outside agent works ----
  const KEPT = '⏳ StarNet is busy with an update or a backup. Your message is kept and will be handled when that is done.';
  const LEFT = '↪ Not sent to Antigravity: "check it works"; "then publish it". Send them again if you still want them.';
  const updating = async (disk, extra) => {
    const wait = { on: false }, p = boot(disk, extra, { updating: () => wait.on });
    p.hub.onInbound(dm('build the page'));
    await waitFor(() => p.runs.length === 1, 'the job');
    p.hub.onInbound(dm('check it works')); await waitFor(() => p.sends.length === 1, 'it waits');
    wait.on = true;
    p.hub.onInbound(dm('then publish it')); await waitFor(() => p.sends.length === 2, 'it is kept');
    A.eq(p.sends, [WAITS, KEPT], 'J: fixture: one waits for the agent, one for the update');
    return { p, wait };
  };
  for (const [how, stop, said] of [
    ['/stop', p => p.hub.onInbound(dm('/stop')), 'Stopped the run in progress.'],
    ['E-STOP', p => killAll(null, p.hub._internals.inflight), '⏹ Stopped — E-STOP was pressed in the station. This message got no reply and nothing further will run for it.'],
    ['INSTALL ANYWAY', p => p.runs[0].cancel(), /stopped from the StarNet app/]
  ]) {
    const disk = memFs(), { p, wait } = await updating(disk);
    stop(p); await waitFor(() => p.sends.length === 4, 'both notices'); await quiet();
    A.eq([p.sends[2], said instanceof RegExp ? said.test(p.sends[3]) : p.sends[3] === said], [LEFT, true], 'J: ' + how + ' names everything that was sent behind the job, once');
    A.eq(p.pending(), [], 'J: ' + how + ': nothing of it is kept');
    wait.on = false; p.hub._internals.recoverInbox(); await quiet();
    const q = boot(disk); q.hub._internals.recoverInbox(); await quiet();
    A.eq([asked(p), asked(q), q.sends], [['build the page'], [], []], 'J: ' + how + ': and none of it runs, when the update is cancelled or after it');
    p.hub.onInbound(dm('hello again')); await waitFor(() => p.runs.length === 2, 'a new message');
    A.eq(asked(p)[1], 'hello again', 'J: ' + how + ': what is sent afterwards is a job like any other');
    p.runs[1].end('hi'); await quiet(); p.hub.close(); q.hub.close();
  }
  {
    // the process dies during the wait; something new is sent before the notice about the job is out
    const disk = memFs(), { p } = await updating(disk);
    const q = boot(disk);
    q.hub.onInbound(dm('good morning')); q.hub._internals.recoverInbox();
    await waitFor(() => q.sends.length === 1, 'the notice'); await quiet(); q.hub._internals.recoverInbox();
    await waitFor(() => q.runs.length === 1, 'the new message');
    A.eq([q.sends.length, / Your 2 follow-ups were never sent: "check it works"; "then publish it"\. /.test(q.sends[0]), asked(q)], [1, true, ['good morning']],
      'J: a job cut off during the wait: one notice names both, neither runs, and a message sent since then is not one of them');
    q.runs[0].end('Morning.'); await quiet(); A.eq(q.pending(), [], 'J: nothing is left'); p.hub.close(); q.hub.close();
  }
  {
    // the job ends by itself: what was kept is not lost with it
    const disk = memFs(), { p } = await updating(disk);
    p.runs[0].end('Built.'); await quiet();
    A.eq(p.pending(), ['check it works', 'then publish it'], 'J: a job that ends by itself leaves both kept, in order');
    const q = boot(disk), done = q.hub._internals.recoverInbox();
    for (const n of [1, 2]) { await waitFor(() => q.runs.length === n, 'kept message ' + n); q.runs[n - 1].end('ok'); }
    await done; A.eq(asked(q), ['check it works', 'then publish it'], 'J: and they run after the update'); p.hub.close(); q.hub.close();
  }

  // ---- K. a correction kept by an update wait ----
  const own = { provider: 'openrouter', model: 'm', key: 'k', configured: true, agentId: 'nova' };
  const fix = (msg, text, at) => Object.assign({}, msg, { text, edited: true, editDate: at });
  const words = p => asked(p).map(x => x.replace(/^\[the previous message was edited[^\]]*\]\n/, 'EDITED: '));
  for (const secrets of [own, agy()]) for (const how of ['installs', 'is cancelled']) {
    const what = 'K: ' + secrets.provider + ', the update ' + how + ': ';
    const disk = memFs(), wait = { on: false }, p = boot(disk, { secrets }, { updating: () => wait.on }), job = dm('send it to Ana');
    p.hub.onInbound(job); await waitFor(() => p.runs.length === 1, 'the job');
    wait.on = true;
    p.hub.onInbound(fix(job, 'send it to Bob', 5)); await waitFor(() => p.sends.length === 1, 'the notice');
    p.hub.onInbound(fix(job, 'send it to Ben', 6)); await quiet();
    p.hub.onInbound(dm('and a photo', { media: [{ kind: 'photo', name: 'p.jpg' }] })); await quiet();
    A.eq([p.sends, p.runs[0].over], [[KEPT], false], what + 'the chat is told its words are kept, and the job goes on');
    p.runs[0].end('Sent to Ana.'); await quiet();
    const q = how === 'installs' ? boot(disk, { secrets }) : p, from = how === 'installs' ? 0 : 1;
    wait.on = false;
    const done = q.hub._internals.recoverInbox();
    for (const n of [0, 1]) { await waitFor(() => q.runs.length === from + n + 1, what + 'kept message ' + n); if (q.runs[from + n]) q.runs[from + n].end('ok'); }
    await done; await quiet();
    A.eq([words(q).slice(from).map(x => x.split('\n')[0]), q.pending()], [['EDITED: send it to Ben', 'and a photo'], []], what + 'the last correction runs, once, before what was sent after it');
    p.hub.close(); q.hub.close();
  }
  {
    // the process dies during the wait before the job did anything: its old words are not run again in front of the correction
    const disk = memFs(), wait = { on: false }, p = boot(disk, { secrets: own }, { updating: () => wait.on }), job = dm('send it to Ana');
    p.hub.onInbound(job); await waitFor(() => p.runs.length === 1, 'the job');
    wait.on = true; p.hub.onInbound(fix(job, 'send it to Ben', 5)); await quiet();
    const q = boot(disk, { secrets: own }), done = q.hub._internals.recoverInbox();
    await waitFor(() => q.runs.length === 1, 'the correction'); q.runs[0].end('Sent to Ben.'); await quiet(); if (q.runs[1]) q.runs[1].end('twice'); await done;
    A.eq([words(q), q.sends, q.pending()], [['EDITED: send it to Ben'], ['Sent to Ben.'], []], 'K: only the corrected words run after a crash');
    p.hub.close(); q.hub.close();
  }
  for (const secrets of [own, agy()]) {
    // a stop ends the job and the correction of it
    const disk = memFs(), wait = { on: false }, p = boot(disk, { secrets }, { updating: () => wait.on }), job = dm('send it to Ana');
    p.hub.onInbound(job); await waitFor(() => p.runs.length === 1, 'the job');
    wait.on = true; p.hub.onInbound(fix(job, 'send it to Ben', 5)); await waitFor(() => p.sends.length === 1, 'kept');
    p.hub.onInbound(dm('/stop')); await waitFor(() => p.sends.length === 3, 'the stop'); await quiet();
    A.eq([p.sends.slice(1), p.pending()], [['↪ Not sent to ' + (secrets === own ? 'the agent' : 'Antigravity') + ': "send it to Ben". Send it again if you still want it.', 'Stopped the run in progress.'], []],
      'K: ' + secrets.provider + ': a stop takes the kept correction back too, and says so');
    p.hub.close();
  }

  // ---- L. a correction takes the place of the words that wait, also of an older message and while an update waits ----
  for (const how of ['no update', 'the wait is cancelled', 'the update installs']) for (const first of how === 'no update' ? ['waits'] : ['waits', 'is kept']) {
    const what = 'L: ' + how + ', the message ' + first + ': ';
    const disk = memFs(), wait = { on: false }, p = boot(disk, {}, { updating: () => wait.on });
    p.hub.onInbound(dm('tidy up')); await waitFor(() => p.runs.length === 1, 'the job');
    const old = dm('delete the folder'), hold = () => { wait.on = how !== 'no update'; };
    if (first === 'is kept') hold();
    p.hub.onInbound(old); await quiet(); hold();
    p.hub.onInbound(dm('tell the team')); await quiet();
    p.hub.onInbound(fix(old, 'keep the foldr', 5)); await quiet();
    p.hub.onInbound(fix(old, 'keep the folder', 6)); await quiet();
    A.eq([p.pending(), p.runs[0].over], [['tidy up', 'keep the folder', 'tell the team'], false], what + 'the corrected words have the old one’s place, and the job goes on');
    let q = p;
    if (how === 'the wait is cancelled') { wait.on = false; }
    p.runs[0].end('Tidy.'); await quiet();
    if (how === 'the update installs') { A.eq(p.runs.length, 1, what + 'nothing starts during the wait'); q = boot(disk); }
    const from = q === p ? 1 : 0, done = how === 'no update' ? null : q.hub._internals.recoverInbox();
    for (const n of [0, 1]) { await waitFor(() => q.runs.length === from + n + 1, what + 'message ' + n); if (q.runs[from + n]) q.runs[from + n].end('ok'); }
    await done; await quiet();
    A.eq([asked(q).slice(from), q.pending()], [['keep the folder', 'tell the team'], []], what + 'they go once, as if typed that way, and the old words never do');
    p.hub.close(); q.hub.close();
  }
  {
    // in a group, after someone else wrote; the last message heard stays the last, so an edit of it still counts once it is worked on
    const p = boot(memFs()), say = (text, userId, id) => ({ chatId: '-100', chatType: 'group', userId, text, messageId: id, ts: 1 });
    p.hub.onInbound(say('push the site', 'ana', '700')); await waitFor(() => p.runs.length === 1, 'the job');
    const ben = say('email the list', 'ben', '701'), carl = say('and post it', 'carl', '702');
    p.hub.onInbound(ben); await quiet(); p.hub.onInbound(carl); await quiet();
    p.hub.onInbound(fix(ben, 'do NOT email the list', 9)); await waitFor(() => p.sends.length === 3, 'the correction is answered');
    A.eq(p.sends, [WAITS, WAITS, WAITS], 'L: the correction of an older line is taken, and answered');
    p.runs[0].end('Live.'); await waitFor(() => p.runs.length === 2, 'the corrected line'); p.runs[1].end('OK.'); await waitFor(() => p.runs.length === 3, 'the next one');
    p.hub.onInbound(fix(carl, 'and post it on Friday', 10)); await waitFor(() => p.runs.length === 4, 'an edit of the one being worked on');
    A.eq([asked(p).slice(0, 3), p.runs[2].over, /and post it on Friday$/.test(asked(p)[3])], [['push the site', 'do NOT email the list', 'and post it'], true, true], 'L: and an edit of the last message still replaces its run');
    p.runs[3].end('ok'); await quiet(); p.hub.close();
  }
  {
    // nothing runs in this chat: the update waits for work elsewhere
    const disk = memFs(), wait = { on: true }, p = boot(disk, {}, { updating: () => wait.on }), old = dm('delete the folder');
    p.hub.onInbound(old); await quiet(); p.hub.onInbound(fix(old, 'keep the folder', 5)); await quiet();
    A.eq([p.sends, p.pending()], [[KEPT], ['keep the folder']], 'L: kept in a chat where nothing runs, the correction has the message’s place');
    const q = boot(disk), done = q.hub._internals.recoverInbox();
    await waitFor(() => q.runs.length === 1, 'the corrected message'); q.runs[0].end('Kept.'); await done; await quiet();
    A.eq([asked(q), q.pending()], [['keep the folder'], []], 'L: and is what runs'); p.hub.close(); q.hub.close();
  }
  for (const text of ['stop', '/stop']) {
    // the same for a message an update wait keeps: a stop is never kept, it stops the job now
    const { p, wait } = await updating(memFs()), old = dm('and delete it');
    p.hub.onInbound(old); await quiet(); const from = p.sends.length;
    p.hub.onInbound(fix(old, text, 5)); await waitFor(() => p.sends.length === from + 2, 'the stop'); await quiet();
    A.eq([p.runs[0].over, p.sends.slice(from), p.pending()], [true, [LEFT, 'Stopped the run in progress.'], []], 'L: a kept message corrected to "' + text + '" stops the job at once');
    wait.on = false; p.hub._internals.recoverInbox(); await quiet(); A.eq(asked(p), ['build the page'], 'L: and nothing runs afterwards'); p.hub.close();
  }
  for (const [text, over] of [['stop', true], ['/status', false]]) {
    // corrected into a command: the old words are not sent either
    const p = boot(memFs()), old = dm('also delete it');
    p.hub.onInbound(dm('push the site')); await waitFor(() => p.runs.length === 1, 'the job');
    p.hub.onInbound(old); await quiet(); p.hub.onInbound(fix(old, text, 5)); await quiet();
    A.eq([p.runs[0].over, p.sends.some(x => /Not sent/.test(x))], [over, false], 'L: corrected to "' + text + '", it does what that says');
    if (!over) p.runs[0].end('Live.'); await quiet();
    A.eq([asked(p), p.pending()], [['push the site'], []], 'L: and the words it replaced never go'); p.hub.close();
  }

  // ---- M. the agent moved to a StarNet model while messages wait ----
  {
    const p = boot(memFs());
    p.hub.onInbound(dm('push the site')); await waitFor(() => p.runs.length === 1, 'the job');
    p.hub.onInbound(dm('one')); await quiet(); p.hub.onInbound(dm('two')); await quiet();
    p.use(own); p.runs[0].end('Live.'); await waitFor(() => p.runs.length === 2, 'the first that waited');
    const from = p.sends.length; p.hub.onInbound(dm('three')); await waitFor(() => p.sends.length > from, 'an answer');
    A.eq([p.steered, p.sends.slice(from)], [[], ['↪ The agent is still working on the message before this one. It gets this one when that is done.']], 'M: a message sent now waits behind the one that still waits');
    p.runs[1].end('1'); await waitFor(() => p.runs.length === 3, 'the second');  p.runs[2].end('2'); await waitFor(() => p.runs.length === 4, 'the third');
    await p.hub.onInbound(dm('and four'));
    A.eq([asked(p), p.steered], [['push the site', 'one', 'two', 'three'], ['and four']], 'M: in order; once nothing waits, a follow-up joins the run as always');
    p.runs[3].end('3'); await quiet(); A.eq(p.pending(), [], 'M: nothing is left'); p.hub.close();
  }

  // ---- N. what the review of these fixes found ----
  // a process that starts after an update kept these
  const kept = async (secrets, texts, during) => {
    const disk = memFs(), wait = { on: true }, p = boot(disk, { secrets }, { updating: () => wait.on }), sent = texts.map(t => (typeof t === 'string' ? dm(t) : t));
    for (const m of sent) { p.hub.onInbound(m); await quiet(); }
    if (during) await during(p, sent);
    p.hub.close(); return { disk, sent, p };
  };
  const endAll = async (q, n) => { for (let i = 0; i < (n || 6); i++) { await quiet(); const r = q.runs.find(x => !x.over); if (r) r.end('ok'); } await quiet(); };
  {
    const { disk, sent } = await kept(agy(), ['one', 'two', 'three']), q = boot(disk), done = q.hub._internals.recoverInbox();
    await waitFor(() => q.runs.length === 1, 'the first kept message');
    q.hub.onInbound(fix(sent[1], 'two, corrected', 5)); await endAll(q); await done;
    A.eq([asked(q), q.pending()], [['one', 'two, corrected', 'three'], []], 'N1: a kept message corrected while the one before it is worked on keeps its place'); q.hub.close();
  }
  {
    // in a group a waiting message corrected into a stop word does what that word does there when it is typed: it replaces the job, now
    const seen = [];
    for (const how of ['typed', 'corrected']) {
      const p = boot(memFs()), say = (text, id) => ({ chatId: '-100', chatType: 'group', userId: 'ana', text, messageId: id, ts: 1 }), old = say('tweet it', '801');
      p.hub.onInbound(say('push the site', '800')); await waitFor(() => p.runs.length === 1, 'the job');
      if (how === 'corrected') { p.hub.onInbound(old); await quiet(); }
      p.hub.onInbound(how === 'typed' ? say('stop', '802') : fix(old, 'stop', 5)); await quiet();
      const over = p.runs[0].over, n = p.runs.length; await endAll(p);
      seen.push([over, n, asked(p).length, p.pending()]); p.hub.close();
    }
    A.eq(seen, [[true, 2, 2, []], [true, 2, 2, []]], 'N2: a waiting line of a group corrected to "stop" ends the job at once, as a typed one does');
  }
  for (const first of ['is kept', 'waits']) {
    // 0.16.0 drops a kept edit of a message it never worked on, so corrected words that never went are kept as typed that way
    const disk = memFs(), wait = { on: first === 'is kept' }, p = boot(disk, {}, { updating: () => wait.on }), old = dm('delete the folder'); let from = 0;
    if (first === 'waits') { p.hub.onInbound(dm('tidy up')); await waitFor(() => p.runs.length === 1, 'the job'); from = 1; }
    p.hub.onInbound(old); await quiet(); p.hub.onInbound(fix(old, 'keep the folder', 5)); await quiet();
    if (from) { wait.on = true; p.runs[0].end('Tidy.'); await quiet(); }
    p.hub.close();
    const doc = [...disk.files].filter(([f]) => /ledger|deliver/i.test(f) && !/tmp|bak/i.test(f)).map(([, s]) => JSON.parse(s)).find(d => Array.isArray(d.receipts));
    A.eq(doc.receipts.map(r => [r.message.text, r.deferred, 'edited' in r.message, 'editDate' in r.message, 'editAdmission' in r]), [['keep the folder', true, false, false, false]], 'N3: the message ' + first + ': what is saved is a message like any other');
    const q = boot(disk, {}, { updating: () => wait.on }); wait.on = true;
    q.hub.onInbound(fix(old, 'keep the folder and the files', 6)); await quiet(); wait.on = false;
    const done = q.hub._internals.recoverInbox(); await endAll(q); await done;
    A.eq([asked(q), q.pending()], [['keep the folder and the files'], []], 'N3: and a later correction of it still takes its place'); q.hub.close();
  }
  for (const secrets of [agy(), own]) for (const [text, how] of [['/stop', 'typed'], ['stop', 'typed'], ['stop', 'corrected'], ['/stop', 'corrected']]) {
    // nothing runs any more, only kept messages are left: the stop is about those
    const what = 'N4: ' + secrets.provider + ', "' + text + '" ' + how + ': ';
    const { disk, p } = await kept(secrets, ['delete the folder', 'then the photo', 'and the list'], async (p, sent) => {
      const from = p.sends.length; p.hub.onInbound(how === 'typed' ? dm(text) : fix(sent[1], text, 5)); await quiet();
      A.eq([p.sends.slice(from), p.pending()], [['↪ Not sent to the agent: "delete the folder"; ' + (how === 'typed' ? '"then the photo"; ' : '') + '"and the list". Send them again if you still want them.'], []], what + 'they are taken back, by name, and it is not kept itself');
    });
    const q = boot(disk, { secrets }), done = q.hub._internals.recoverInbox(); await endAll(q, 3); await done;
    A.eq([asked(p), asked(q)], [[], []], what + 'nothing runs after the update'); q.hub.close();
  }
  await kept(agy(), ['delete the folder'], async (p, sent) => {
    const from = p.sends.length; p.hub.onInbound(fix(sent[0], 'stop', 5)); await quiet();
    A.eq([p.sends.slice(from), p.pending()], [['Nothing is running for this chat right now.'], []], 'N4: the only kept message corrected to "stop" is not a job either');
  });
  for (const group of [false, true]) {
    // StarNet's own agents too: words corrected while they were only kept are never run
    const say = (text, id, user) => (group ? { chatId: '-100', chatType: 'group', userId: user, text, messageId: id, ts: 1 } : dm(text));
    const { disk, p } = await kept(own, [say('delete the folder', '900', 'ana'), say('tell the team', '901', 'ben')], async (p, sent) => {
      p.hub.onInbound(fix(sent[0], 'keep the foldr', 5)); await quiet(); p.hub.onInbound(fix(sent[0], 'keep the folder', 6)); await quiet();
    });
    const q = boot(disk, { secrets: own }), done = q.hub._internals.recoverInbox(); await endAll(q, 5); await done;
    A.eq([asked(p), asked(q).map(x => x.split('\n').pop().replace(/^.*?(keep|tell|delete)/, '$1')), asked(q).some(x => /edited/.test(x)), q.pending()], [[], ['keep the folder', 'tell the team'], false, []],
      'N7: ' + (group ? 'in a group' : 'in a direct chat') + ', a kept message corrected for one of StarNet’s own agents runs once, as corrected, in its place'); q.hub.close();
  }
  for (const secrets of [agy(), own]) {
    // others are kept behind the message being worked on: a correction of it still replaces its run, now
    const { disk, sent } = await kept(secrets, ['delete the folder', 'tell the team']), q = boot(disk, { secrets }), done = q.hub._internals.recoverInbox();
    await waitFor(() => q.runs.length === 1, 'the first kept message');
    q.hub.onInbound(fix(sent[0], 'keep the folder', 5)); await quiet();
    A.eq([q.runs[0].over, words(q).slice(0, 2)], [true, ['delete the folder', 'EDITED: keep the folder']], 'N5: ' + secrets.provider + ': the corrected message is what the agent works on now');
    await endAll(q); await done;
    A.eq([words(q).concat(q.steered), q.pending()], [['delete the folder', 'EDITED: keep the folder', 'tell the team'], []], 'N5: ' + secrets.provider + ': and what was kept behind it still goes, once'); q.hub.close();
  }
  for (const secrets of [agy(), own]) {
    // a command from another topic while the job works: its answer goes there, the job's own answer where the job was asked for
    const p = boot(memFs(), { secrets }), say = (text, id, threadId) => ({ chatId: '-100', chatType: 'group', userId: 'ana', text, messageId: id, threadId, ts: 1 });
    p.hub.onInbound(say('push the site', '950', '7')); await waitFor(() => p.runs.length === 1, 'the job');
    p.hub.onInbound(say('/status', '951', '9')); await waitFor(() => p.sends.length === 1, 'the command'); await quiet();
    p.runs[0].end('Live.'); await waitFor(() => p.sends.includes('Live.'), 'the answer'); await quiet();
    A.eq(p.routes, [['9', '951'], ['7', '950']], 'N6: ' + secrets.provider + ': each answer is where its message was sent'); p.hub.close();
  }
  for (const text of ['/stop', 'stop']) {
    // the process dies after any write of a stop: what waited behind the stopped job never runs
    const disk = memFs(), p = boot(disk), snaps = [], rename = disk.renameSync;
    p.hub.onInbound(dm('push the site')); await waitFor(() => p.runs.length === 1, 'the job');
    p.hub.onInbound(dm('delete the backups')); await quiet();
    disk.renameSync = (a, b) => { rename(a, b); snaps.push(new Map(disk.files)); };
    p.hub.onInbound(dm(text)); await quiet(); p.hub.close();
    const ran = [];
    for (const s of snaps) { const d = memFs(); for (const [k, v] of s) d.files.set(k, v); const q = boot(d); q.hub._internals.recoverInbox(); await quiet(); ran.push(asked(q).join()); q.hub.close(); }
    A.ok(snaps.length > 1, 'N9: fixture: the stop is written');
    A.eq(ran.filter(Boolean), [], 'N9: "' + text + '": a crash after any of its ' + snaps.length + ' writes runs nothing it stopped');
  }
  for (const how of ['/stop', 'an edit']) {
    // the job was answered and StarNet died before the next one began: what is left can still be taken back and corrected
    const disk = memFs(), p = boot(disk), sent = ['push the site', 'one', 'two', 'three'].map(t => dm(t));
    for (const m of sent) { p.hub.onInbound(m); await quiet(); }
    p.store.ledger.settle([p.store.ledger.pending('telegram')[0].id]); p.hub.close();
    const q = boot(disk), done = q.hub._internals.recoverInbox(); await waitFor(() => q.runs.length === 1, 'the first that is left');
    q.hub.onInbound(how === '/stop' ? dm('/stop') : fix(sent[2], 'two, corrected', 5)); await quiet();
    if (how === '/stop') A.eq([q.sends, q.pending()], [['↪ Not sent to Antigravity: "two"; "three". Send them again if you still want them.', 'Stopped the run in progress.'], []], 'N9: a stop takes them back, by name');
    else A.eq([q.sends, q.runs[0].over], [[WAITS], false], 'N9: a correction waits in line');
    await endAll(q); await done;
    A.eq([asked(q), q.pending()], [how === '/stop' ? ['one'] : ['one', 'two, corrected', 'three'], []], 'N9: ' + how + ': what runs in the end'); q.hub.close();
  }
  {
    // an album an update kept is one message again afterwards, with its place among the others
    const part = (n, text) => dm(text, { mediaGroupId: 'g1', media: [{ kind: 'photo', name: n + '.jpg', fileId: 'f' + n }] });
    const { disk } = await kept(agy(), ['before', part(0, 'post these'), part(1, ''), part(2, ''), 'after']);
    const q = boot(disk, { hub: { sleep: () => new Promise(r => setTimeout(r, 5)) } }), done = q.hub._internals.recoverInbox();
    for (let i = 0; i < 6; i++) { await new Promise(r => setTimeout(r, 40)); await endAll(q, 1); }
    await done;
    A.eq([asked(q).map(x => [/before|after|post these/.exec(x), (x.match(/\d\.jpg/g) || []).filter((v, i, a) => a.indexOf(v) === i)].flat()), q.pending()],
      [[['before'], ['post these', '0.jpg', '1.jpg', '2.jpg'], ['after']], []], 'N8: an album kept by an update is one job'); q.hub.close();
  }
  for (const secrets of [agy(), own]) {
    // a "stop" kept while nothing at all was there to stop: what was sent after it is not taken back when it is read again
    const { disk } = await kept(secrets, ['stop', 'do this instead']), q = boot(disk, { secrets }), done = q.hub._internals.recoverInbox();
    await endAll(q); await done;
    A.eq([asked(q).concat(q.steered).includes('do this instead'), q.sends.some(x => /Not sent/.test(x)), q.pending()], [true, false, []], 'N4: ' + secrets.provider + ': a message sent after a stop goes'); q.hub.close();
  }
  // ---- I. the line itself ----
  {
    let live = true;
    const ran = [], line = makeNextTurn({ live: () => live });
    const add = (name, over) => line.join('c', Object.assign({ ids: [name], messageId: name, text: name, run: async inPlace => { ran.push(inPlace ? name + ' in place' : name); return name; } }, over));
    const a = add('a'), b = add('b', { run: async () => { ran.push('b'); throw new Error('held'); } }), c = add('c');
    A.eq([line.busy('c'), line.busy('d'), line.waits('c', 'b'), line.waits('c', 'z'), line.waits('c', '')], [true, false, true, false, false], 'I: what waits is known by chat and by message');
    await quiet();
    A.eq(ran, [], 'I: nothing goes while the run is in flight');
    live = false; line.over('c');
    A.eq(await a, 'a', 'I: a turn answers with what it came to');
    let threw = ''; await b.catch(e => { threw = e.message; });
    A.eq([threw, await c, ran], ['held', 'c', ['a', 'b', 'c']], 'I: a turn that started no run, even one that failed, still lets the next one go');
    await quiet();
    A.eq(line.busy('c'), false, 'I: and the line is empty after the last');
    live = true;
    const joined = line.join('c', { ids: ['1', '2'], messageId: '2', text: 'one\ntwo', run: async () => { ran.push('both'); } });
    const edit = add('2', { edited: true }), again = add('2', { edited: true });
    A.eq(await edit, undefined, 'I: a second edit replaces the first');
    live = false; line.over('c'); await Promise.all([joined, again]);
    A.eq(ran.slice(3), ['both', '2 in place'], 'I: an edit of one of two joined bubbles does not drop the other’s words: it follows them');
    live = true;
    const gone = [add('x'), add('y')];
    A.eq(line.drop('c'), [{ ids: ['x'], text: 'x' }, { ids: ['y'], text: 'y' }], 'I: a stop takes back all that waits, oldest first');
    A.eq(await Promise.all(gone), [undefined, undefined], 'I: and their turns never come');
    A.eq(line.drop('nobody'), [], 'I: nothing waits, nothing is taken');
  }
  A.eq([waiting('Antigravity', false), notSent('Antigravity', ['']), neverSent([])], [WAITS, '↪ Not sent to Antigravity: a file with no words. Send it again if you still want it.', ''], 'the words for a file, and for nothing');
  A.eq(neverSent(['a', 'b', 'c', 'd', 'e', 'f', 'g']), ' Your 7 follow-ups were never sent: "a"; "b"; "c"; "d"; "e"; and 2 more. Send those again if you still want them.', 'a long list is cut, and says so');
  A.report('channels.outside-next-turn.test');
})().catch(e => { console.error(e); process.exit(1); });
