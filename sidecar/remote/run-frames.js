/* sidecar/remote/run-frames.js — the run.* frames a phone reads, made from one run's own event stream.

   ONE coalescer for every run a phone watches: a run the phone started (host.js send) and a run the desk started
   (index.js handleRun, mirrored by makeDeskMirror below). Before #205 only the phone's own runs were turned into frames,
   so a reply streamed live on whichever device started it and nowhere else: the desk never showed a phone reply until
   that run ended, and a phone never saw a desk reply until the thread was opened again.

     const f = makeRunFrames({ runId, broadcast, setTimer, clearTimer })
     f.emit(name, payload)   the run's own events (agent.token, agent.tool_call, agent.tool_result, agent.run.error, agent.run.end)
     f.fail(message)         a throw out of the run (kept only when the run reported no error of its own)
     f.settle()              the run is over: the reply still waiting in the coalescer goes out now
     f.state                 { errMsg, errCode, reason, usd, end } as the run reported them
     f.endFrame({ agentId, streamId, aborted })   the run.ended frame (typed outcome + tone), host.js's words

   The frames (host.js's header lists them for the phone): run.text carries the whole reply so far, run.delta only what
   it grew by from `at`, at most every TEXT_FLUSH_MS; every eighth frame is whole again, so a phone that missed a piece is
   put right at once. A tool call starts a new reply (the text before it is the agent thinking out loud). */
'use strict';

const { note } = require('../failopen.js');
const { TaskIntent } = require('../../frontend/app/fork.js');   // the held-call stamp a phone step reads as "not run yet"
const RunOutcome = require('../../frontend/app/runoutcome.js');

const TEXT_FLUSH_MS = 250;
const clip = (s, n) => String(s == null ? '' : s).slice(0, n);

function makeRunFrames(o) {
  const runId = o.runId;
  const send = (evt) => { try { o.broadcast(evt); } catch (e) { note('remote.frames.broadcast', e); } };
  const setTimer = typeof o.setTimer === 'function' ? o.setTimer : setTimeout;
  const clearTimer = typeof o.clearTimer === 'function' ? o.clearTimer : clearTimeout;
  const state = { errMsg: null, errCode: '', reason: null, usd: 0, end: null };   // end: the lead's own agent.run.end, as stamped
  let buf = '', timer = null, sent = 0, flushes = 0;
  /* The reply only GROWS, so a frame carries only what is new (and where it starts): resending the whole reply four
     times a second made a long answer cost its full size every quarter second on the station's uplink. */
  const flush = () => {
    timer = null;
    const full = clip(buf, 20000);
    flushes += 1;
    if (sent > 0 && full.length >= sent && flushes % 8) { if (full.length > sent) send({ type: 'run.delta', runId, at: sent, add: full.slice(sent) }); }
    else send({ type: 'run.text', runId, text: full });
    sent = full.length;
  };
  function emit(name, payload) {
    const p = payload || {};
    // a delegated worker's lifecycle rides the lead's emit (orchestration forwards it): a worker that errored and
    // was recovered from must not turn THIS run's phone result red — the same runId filter harness.js applies.
    if ((name === 'agent.run.error' || name === 'agent.run.end') && p.runId && p.runId !== runId) return;
    if (name === 'agent.token') { buf += (p.delta || ''); if (!timer) timer = setTimer(flush, TEXT_FLUSH_MS); }
    else if (name === 'agent.tool_call') { buf = ''; sent = 0; send({ type: 'run.tool', runId, callId: String(p.callId || ''), name: clip(p.name, 80), summary: clip(p.argsSummary, 400) }); }
    else if (name === 'agent.tool_result') {
      // a call the Task Brief held did NOT run: never a ✕ failed step on the phone (fork.js TaskIntent.GATE_HELD)
      const held = TaskIntent.isGateHeld(p);
      send(Object.assign({ type: 'run.step', runId, callId: String(p.callId || ''), ok: held ? null : (!!p.ok && !p.isError), ms: Number(p.ms) || 0 }, held ? { held: true } : {}));
    }
    else if (name === 'agent.run.error') { state.errMsg = clip(p.message || 'run error', 400); state.errCode = String(p.failureCode || ''); }
    else if (name === 'agent.run.end') { state.reason = p.reason || null; state.end = p; if (typeof p.usd === 'number' && isFinite(p.usd)) state.usd = Math.max(state.usd, p.usd); }
  }
  function fail(message) { state.errMsg = state.errMsg || clip(message, 400); }
  function settle() { if (timer) { clearTimer(timer); flush(); } }
  // TYPED OUTCOMES (review r7): the run's ONE outcome rides beside its reason (the lead's own end and error, RunOutcome.ofEnd; a
  // run aborted before its end was stopped); a run that never reported its end is an error, never 'done'
  function endFrame(m) {
    const end = state.end, errMsg = state.errMsg, aborted = !!(m && m.aborted);
    const oc = end ? RunOutcome.ofEnd(end, errMsg ? { failureCode: state.errCode } : null)
      : (aborted && !errMsg ? { outcome: 'stopped', failureCode: '' } : RunOutcome.ofEnd(null, errMsg ? { failureCode: state.errCode } : null));
    return Object.assign({ type: 'run.ended', runId, agentId: m && m.agentId, streamId: m && m.streamId, reason: state.reason ? RunOutcome.reasonOf(end) : (aborted ? 'stopped' : 'error'), usd: state.usd, error: errMsg, outcome: oc.outcome, tone: RunOutcome.look(oc).tone },
      oc.failureCode ? { failureCode: oc.failureCode } : null);
  }
  return { emit, fail, settle, endFrame, state };
}

/* THE PHONE WATCHES THE DESK TOO (#205). A conversation run started at the desk (POST /api/run) streams to the desk page
   only; this turns the same run into the frames a phone already reads for its own runs, so a reply shows live on every
   paired device at once. Laws:
     · it goes through the sessions' own broadcast (deps.broadcast = remoteSessions.broadcast), NEVER remoteBroadcast: that
       one also pushes a notification for every run.ended, and a phone must not buzz for a reply the Commander is sitting
       in front of. A phone's own run keeps its push, as before.
     · a phone sees exactly the conversations its thread list shows (deps.sees: the host's own rule) and nothing else: no
       internal self-talk, no run outside a conversation, no group chat, no delegated worker's thread, no background lane.
     · decided once, when the run CONFIRMS it started (agent.run.start for this run): no phone listening then = nothing is
       mirrored (and the conversation is not read); a phone that arrives mid-run catches up from the thread at the end, as
       it does for a phone run it missed the start of.
     · frames are never replayed: a phone that reconnects gets the next frame, never a second copy of one it had.
   deps: { broadcast(evt), listening(), sees(streamId), setTimer?, clearTimer? }  ->  watch({ runId, agentId, streamId }) */
function makeDeskMirror(deps) {
  function watch(run) {
    const r = run || {};
    let on = null, started = false;   // on: null = not decided yet, else the run's frames (or false: not mirrored)
    const decide = () => {
      if (on !== null) return on;
      let ok = false;
      try { ok = !!r.streamId && deps.listening() && deps.sees(String(r.streamId)); } catch (e) { note('remote.mirror.decide', e); ok = false; }
      on = ok ? makeRunFrames({ runId: r.runId, broadcast: deps.broadcast, setTimer: deps.setTimer, clearTimer: deps.clearTimer }) : false;
      return on;
    };
    function emit(name, payload) {
      const p = payload || {};
      if (name === 'agent.run.start' && p.runId === r.runId && !started) {
        if (!decide()) return;
        started = true;
        try { deps.broadcast({ type: 'run.started', runId: r.runId, agentId: r.agentId, streamId: r.streamId, source: 'desk' }); } catch (e) { note('remote.mirror.started', e); }
        return;
      }
      if (started && on) on.emit(name, p);
    }
    function end(m) {
      if (!started || !on) return false;
      on.settle();
      if (m && m.error) on.fail(m.error);
      try { deps.broadcast(on.endFrame({ agentId: r.agentId, streamId: r.streamId, aborted: !!(m && m.aborted) })); } catch (e) { note('remote.mirror.ended', e); }
      started = false;
      return true;
    }
    return { emit, end };
  }
  return { watch };
}

module.exports = { makeRunFrames, makeDeskMirror, TEXT_FLUSH_MS };
