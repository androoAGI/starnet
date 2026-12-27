/* sidecar/agy/runner.js — one Antigravity crew member's run: hand the Commander's message to the user's own `agy acp`
   and show what agy does with it.

   THE SHAPE (Antigravity terms §6, Andrew 12-09). Each run is ONE ACP prompt with the newest message and, for
   a workflow entry, that step's instructions. agy decides, calls its OWN tools and answers. StarNet never strips agy's
   tools and never sends it a system prompt or a tool result. Its only StarNet tools are the
   crew link's four (o.mcpServers: crew-mcp.js, phase 3), which the station runs under this run's own gates. One warm
   agy process and ACP session per conversation (sessionKey), so agy keeps its own context between messages; the first
   message of a new session carries what was said before it, once (recap.js).

   WHAT THE STATION SEES (truthful telemetry: only what agy reported):
     agent_message_chunk -> agent.token          tool_call -> agent.tool_call (name agy_<kind>, its title as the summary)
     agent_thought_chunk -> agent.reasoning on   tool_call_update completed|failed -> agent.tool_result
   Every run emits exactly one agent.run.start and one agent.run.end; a failure also agent.run.error. usd is always 0: the
   run is on the person's Google plan, and StarNet never invents a token count agy did not report.

   PERMISSIONS (READ THE FENCE). The fence is decided by the run host from StarNet's own posture (index.js agyFenceOf):
     ask      agy runs in its default mode, sandboxed; each session/request_permission becomes the approval card
              (a FRESH card: approve once or deny — agy's own "always" rules are never written from a StarNet click)
     project  FULL ACCESS fenced to a trusted project: sandboxed with the project folders added (host.js fenceFlags)
     host     FULL ACCESS on THIS COMPUTER (untainted, the owner's own run): agy never asks
   No `ask` handler (an unattended surface) denies every ask with agy's own reject option. Fail-closed throughout: a thrown
   handler, a stop or an answer agy did not offer never approves anything.

   makeAgyRunner({ host, acp?, setTimer?, clearTimer?, now?, idleMs? }) -> {
     run(o) -> Promise<{ reason, text, messages, usd: 0, turns, tokens: 0, model }>
       o = { agentId, runId, model, trigger, messages, cwd, fence, signal, emit(name, payload), ask?(fields) -> Promise<word>,
             sessionKey, startExtra?, mcpServers? (set when the conversation's agy starts),
             onStep?(record) each call agy reports, asks about or ends (steps.js): the run host keeps it, so a run cut off can say what ran,
             recap?() -> { older?, runs? }   asked when a session starts: what recap.js needs beside `messages`. Not given (a workflow
                 hand-off, a test) = a new session is told nothing }
     close(sessionKey)   ends that conversation's agy (a cleared or deleted conversation)
     elsewhere(sessionKey)   another model has this turn of the conversation: an idle session no longer knows all of it, so it is ended
     closeAll()          the sidecar is exiting: every run ends, and one that comes after is over before it starts
     sessions() -> number
   } */
'use strict';
const AcpLib = require('./acp-client.js');
const { fenceMode } = require('./host.js');
const { note: failNote } = require('../failopen.js');
const Steps = require('./steps.js');
const { recap } = require('./recap.js');   // what a new session is told of the conversation so far
const UserText = require('../../frontend/app/usertext.js');   // the one flattener of a message's text parts (LEARNING policy)

const STOP_REASON = { end_turn: 'done', cancelled: 'cancelled', refusal: 'refusal', max_tokens: 'max_iters', max_turn_requests: 'max_iters' };
const QUOTA_RE = /quota|rate.?limit|resource.?exhausted|usage limit|weekly limit|5.?hour limit|\b429\b/i;
const SIGNED_OUT_RE = /authentication required|not (?:logged|signed) in|log ?in with google|unauthenticated/i;
const FAULT_RE = /error|fail|fatal|panic|denied|refused|timed? ?out|cannot|unable|exception|required|not (?:logged|signed) in|quota/i;

// what an agy tool kind asks of the Commander, in StarNet's consent scopes: looking is a read, running a program is execute,
// everything else (an edit, a delete, a move, a fetch, an unknown kind) is a write
function scopeOfKind(kind) {
  return (kind === 'read' || kind === 'search' || kind === 'think') ? 'read' : kind === 'execute' ? 'execute' : 'write';
}

// the words agy is asked to work on: the newest user turn, its typed text parts joined by line (the LEARNING policy)
function lastUserText(messages) { return UserText.latest(messages, UserText.LEARNING); }

// what was said before the newest message, for a session that has not been told: null when there is nothing to tell
function toldOf(o) {
  if (typeof o.recap !== 'function') return null;
  let more = null;
  try { more = o.recap(); } catch (e) { failNote('agy.recap', e); }   // the words themselves still go
  return recap(Object.assign({ messages: o.messages }, more));
}

function makeAgyRunner(opts) {
  opts = opts || {};
  const host = opts.host;
  if (!host) throw new Error('makeAgyRunner: host is required');
  const Acp = opts.acp || AcpLib;
  const setTimer = opts.setTimer || setTimeout;
  const clearTimer = opts.clearTimer || clearTimeout;
  const now = typeof opts.now === 'function' ? opts.now : () => 0;
  const link = opts.link;
  const idleMs = opts.idleMs || 20 * 60 * 1000;   // an idle conversation's agy is ended; the next message starts a new one
  const live = new Map();   // sessionKey -> { child, client, sessionId, facts, sig, cwd, idle, handlers, told }

  function end(key, reason, terminate = true) {
    const s = live.get(key);
    if (!s) return;
    live.delete(key);
    if (link) link.forget(key);
    if (s.idle) { clearTimer(s.idle); s.idle = null; }
    try { s.client.close(reason || 'conversation closed'); } catch (e) { failNote('agy.close.client', e); }
    if (terminate) host.killTree(s.child);
  }
  function arm(key, s) {
    if (s.idle) clearTimer(s.idle);
    s.idle = setTimer(() => { if (live.get(key) === s) end(key); }, idleMs);
    if (s.idle && typeof s.idle.unref === 'function') s.idle.unref();
  }

  async function open(key, fence, cwd, mcpServers, crew, streamId, profile) {
    const sig = fenceMode(fence) + '|' + JSON.stringify((fence && fence.dirs) || []) + '|' + (crew || (Array.isArray(mcpServers) && mcpServers.length) ? 'crew' : '') + '|' + (profile || '');
    const had = live.get(key);
    if (had && had.sig === sig && had.cwd === cwd) return had;
    if (had) end(key);
    const child = host.spawnAcp(fence, cwd);
    const s = { child, sig, cwd, streamId, sessionId: '', facts: null, idle: null, handlers: null, stderr: '' };
    s.client = Acp.makeAcpClient({
      write: line => child.stdin.write(line),
      onUpdate: params => { if (s.handlers && String(params.sessionId || '') === s.sessionId) s.handlers.update(params.update); },
      onPermission: params => (s.handlers ? s.handlers.permission(params) : null)
    });
    // A child can survive losing its ACP reply pipe. Retire only this child so a late
    // close/exit never tears down the next turn's replacement. Decode UTF-8 across chunk boundaries.
    const gone = (why, terminate) => { if (live.get(key) === s) end(key, why, terminate); };
    const failed = e => gone(String(e && e.message || e));
    // its last line on stderr, when that names a fault, is the only reason a program that closes gives
    const lastWords = () => { const line = s.stderr.trim().split(/\r?\n/).pop(); return FAULT_RE.test(line) ? '. Its last message was: ' + line.slice(0, 200) : ''; };
    const lostOutput = () => gone('its program closed the connection to StarNet' + lastWords());
    if (typeof child.stdout.setEncoding === 'function') child.stdout.setEncoding('utf8');
    child.stdout.on('data', d => s.client.feed(d));
    child.stdout.on('end', lostOutput);
    child.stdout.on('close', lostOutput);
    child.stderr.on('data', d => { s.stderr = (s.stderr + String(d)).slice(-2000); });
    child.on('exit', code => gone('its program closed' + (code == null ? '' : ' (exit code ' + code + ')') + lastWords(), false));
    for (const pipe of [child, child.stdin, child.stdout, child.stderr]) {
      if (pipe && typeof pipe.on === 'function') pipe.on('error', failed);
    }
    live.set(key, s);
    try {
      await s.client.call('initialize', {
        protocolVersion: 1,
        // StarNet offers agy no file or terminal of its own: agy works with its OWN tools
        clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
        clientInfo: { name: 'starnet', title: 'StarNet', version: '1' }
      });
      const servers = crew ? link.servers(key, profile) : (Array.isArray(mcpServers) ? mcpServers : []);
      s.facts = Acp.sessionFacts(await s.client.call('session/new', { cwd, mcpServers: servers }));
      s.sessionId = s.facts.sessionId;
      if (!s.sessionId) throw Object.assign(new Error('agy did not open a session'), { code: 'agy_no_session' });
    } catch (e) {
      if (live.get(key) === s) end(key);
      throw e;
    }
    return s;
  }

  async function pickModel(key, s, model) {
    const want = String(model || '').trim();
    if (!want || want === s.facts.currentModelId) return s.facts.currentModelId;
    // No list at all is agy without internet, never a missing model. The session stays that way, so it is not kept: the next message opens a new one.
    if (!s.facts.models.length) {
      end(key);
      throw Object.assign(new Error('it could not load its models. Check your internet connection, then send this again.'), { code: 'agy_failed' });
    }
    if (!s.facts.models.some(m => m.id === want)) {
      throw Object.assign(new Error('Antigravity does not offer the model "' + want + '" on this sign-in. It offers: ' + s.facts.models.map(m => m.id).join(', ')), { code: 'agy_model_unavailable' });
    }
    await s.client.call('session/set_model', { sessionId: s.sessionId, modelId: want });
    s.facts.currentModelId = want;
    return want;
  }

  const queues = new Map();   // sessionKey -> the tail of that conversation's runs (one message at a time)
  const pending = new Set();
  let closed = false;
  function run(o) {
    const key = String(o.sessionKey || (o.agentId + '|default'));
    const previous = queues.get(key) || Promise.resolve();
    const controller = new AbortController();
    const job = { key, streamId: o.streamId };
    pending.add(job);
    // A queued Stop settles that turn immediately without opening a session. Keep the predecessor
    // in the queue so the next turn can never overtake a still-active prompt.
    const p = new Promise(resolve => {
      let started = false;
      const start = () => {
        if (started) return;
        started = true;
        resolve(runNow(key, Object.assign({}, o, { signal: controller.signal })));
      };
      job.stop = () => { controller.abort(); start(); };
      if (closed || (o.signal && o.signal.aborted)) job.stop();
      else if (o.signal) o.signal.addEventListener('abort', job.stop, { once: true });
      previous.then(start);
    });
    const cleanup = () => {
      pending.delete(job);
      if (o.signal) o.signal.removeEventListener('abort', job.stop);
    };
    const settled = p.then(cleanup, cleanup);
    const tail = previous.then(() => settled);
    queues.set(key, tail);
    tail.then(() => { if (queues.get(key) === tail) queues.delete(key); });
    return p;
  }
  function closeMatching(match) {
    for (const job of pending) if (match(job.key, job.streamId)) job.stop();
    for (const [key, s] of live) if (match(key, s.streamId)) end(key);
  }

  async function runNow(key, o) {
    const emit = (name, payload) => { try { o.emit(name, payload); } catch (e) { failNote('agy.emit', e); } };
    const { agentId, runId } = o;
    const signal = o.signal || null;
    let model = String(o.model || '');
    emit('agent.run.start', Object.assign({ agentId, runId, trigger: o.trigger || 'directive', model: model || 'antigravity', outside: true }, o.startExtra || {}));
    let text = '', reasoningOn = false, reason = 'error', failure = null;
    let handed = false;            // agy holds the message: from here on it may act, so this run may never be repeated by itself
    // what agy reported doing (steps.js); each change goes to the run host, which writes it down
    const steps = Steps.makeSteps(rec => { try { if (typeof o.onStep === 'function') o.onStep(rec); } catch (e) { failNote('agy.step', e); } });
    const openTools = new Map();   // callId -> started at (injected clock)
    const closeTool = (callId, ok, summary) => {
      if (!openTools.has(callId)) return;
      const started = openTools.get(callId); openTools.delete(callId);
      emit('agent.tool_result', { agentId, runId, callId, ok, ms: Math.max(0, now() - started), summary: String(summary || '').slice(0, 300), isError: !ok });
    };
    const reasoning = on => { if (reasoningOn !== on) { reasoningOn = on; emit('agent.reasoning', { agentId, runId, on }); } };
    const inbox = lastUserText(o.messages);
    let s = null;
    let onAbort = null, cancelTimer = null, disarm = null, detach = null;
    const crew = !!(link && typeof o.crewTool === 'function');
    try {
      if (signal && signal.aborted) { reason = 'cancelled'; return finish(); }
      const latest = Array.isArray(o.messages) && o.messages.findLast(m => m && m.role === 'user');
      if (latest && Array.isArray(latest.content) && latest.content.some(p => p && p.type !== 'text')) {
        throw Object.assign(new Error('Antigravity accepts text here. Paste the relevant text or choose a model that accepts this attachment.'), { code: 'agy_attachment' });
      }
      if (!inbox.trim()) throw Object.assign(new Error('There is no message for Antigravity to work on'), { code: 'agy_empty_prompt' });
      // One complete assignment. Never a persona or system messages; earlier turns only as toldOf says, once per session.
      const brief = typeof o.entryBrief === 'string' ? o.entryBrief.slice(0, 2000).trim() : '';
      const prompt = brief && brief !== inbox.trim() ? 'Step instructions:\n' + brief + '\n\nInbox data:\n' + inbox : inbox;
      onAbort = () => {
        if (!s || !s.handlers) { end(key); return; }   // Stop while initializing or switching models
        try { s.client.notify('session/cancel', { sessionId: s.sessionId }); } catch (e) { failNote('agy.cancel', e); }
        const turn = s.handlers;
        cancelTimer = setTimer(() => { if (live.get(key) === s && s.handlers === turn) end(key); }, 5000);
        if (cancelTimer && typeof cancelTimer.unref === 'function') cancelTimer.unref();
      };
      signal.addEventListener('abort', onAbort, { once: true });
      s = await open(key, o.fence, o.cwd, o.mcpServers, crew, o.streamId, o.crewProfile);
      if (signal.aborted) { reason = 'cancelled'; return finish(); }
      if (s.idle) { clearTimer(s.idle); s.idle = null; }
      model = await pickModel(key, s, model);
      if (signal.aborted) { reason = 'cancelled'; return finish(); }
      const handlers = {
        update(u) {
          for (const ev of Acp.mapUpdate(u)) {
            if (ev.type === 'text') { reasoning(false); text += ev.delta; emit('agent.token', { agentId, runId, delta: ev.delta }); }
            else if (ev.type === 'reasoning') reasoning(true);
            else if (ev.type === 'tool_start') {
              reasoning(false);
              if (openTools.has(ev.callId)) continue;
              openTools.set(ev.callId, now());
              steps.started(ev);
              const where = ev.locations.length ? ' · ' + ev.locations.join(', ') : '';
              emit('agent.tool_call', { agentId, runId, callId: ev.callId, name: ev.name, argsSummary: (ev.title + where).slice(0, 300) });
            } else if (ev.type === 'tool_update' && (ev.status === 'completed' || ev.status === 'failed')) {
              steps.ended(ev.callId, ev.isError);
              closeTool(ev.callId, !ev.isError, ev.output);
            }
          }
        },
        async permission(params) {
          const options = Array.isArray(params.options) ? params.options : [];
          const by = Acp.optionsByKind(options);
          const deny = by.deny ? { optionId: by.deny } : null;
          const tc = params.toolCall || {}, callId = String(tc.toolCallId || '');
          const locations = (Array.isArray(tc.locations) ? tc.locations : []).map(l => String((l && l.path) || '')).filter(Boolean).slice(0, 20);
          // a call that waits for a yes, or gets a no, has not run: the record says so before and after the answer
          if (callId) steps.asked({ callId, name: tc.kind ? Acp._internals.toolName(tc) : '', title: tc.title, input: tc.rawInput, locations });
          const answer = yes => { if (callId && s.handlers === handlers) steps.answered(callId, yes); return yes ? { optionId: by.once } : deny; };
          if ((signal && signal.aborted) || typeof o.ask !== 'function') return answer(false);   // unattended: agy's own reject
          const title = String(tc.title || tc.kind || 'an action').slice(0, 200);
          const raw = tc.rawInput == null ? '' : (typeof tc.rawInput === 'string' ? tc.rawInput : JSON.stringify(tc.rawInput));
          let word = 'deny';
          try {
            const kind = String(tc.kind || 'other');
            word = await o.ask({ tool: Acp._internals.toolName(tc), scope: scopeOfKind(kind), kind, title, locations, input: tc.rawInput == null ? null : tc.rawInput,
              argsSummary: ('Antigravity wants to: ' + title + (raw ? ' — ' + raw : '')).slice(0, 600), fresh: true });
          } catch (e) { failNote('agy.ask', e); word = 'deny'; }
          const approve = word === 'once' || word === 'session' || word === 'always' || word === 'full';
          return answer(!signal.aborted && s.handlers === handlers && approve && !!by.once);
        }
      };
      s.handlers = handlers;
      s.stderr = '';   // a reason read from here is this turn's, never an older turn's
      if (crew && opts.cascadeCancelToWorkers) detach = opts.cascadeCancelToWorkers(signal, runId);
      if (crew) disarm = link.arm(key, o.crewTool, signal);
      const told = s.told ? null : toldOf(o);
      handed = true;
      const asked = s.client.call('session/prompt', { sessionId: s.sessionId, prompt: [{ type: 'text', text: (told ? told.text : '') + prompt }] });
      if (told && told.note) emit('agent.compact', { agentId, runId, streamId: String(o.streamId || ''), reason: 'new_session', kept: told.kept, note: told.note });
      const res = await asked;
      const stop = res && res.stopReason;
      if (!Object.hasOwn(STOP_REASON, stop)) throw new Error('Antigravity did not confirm how this task ended.');
      s.told = true;   // only now: a message agy answered with an error (its quota) may not be in its session
      reason = STOP_REASON[stop];
      if (stop === 'end_turn' && !text.trim()) throw Object.assign(new Error('Antigravity returned no reply.'), { code: 'agy_empty_reply' });
      if (signal && signal.aborted) reason = 'cancelled';
    } catch (e) {
      if (signal && signal.aborted) reason = 'cancelled';
      else {
        reason = 'error';
        const msg = String((e && e.message) || e);
        const said = (s && s.stderr) ? ' ' + s.stderr.trim().split(/\r?\n/).slice(-1)[0] : '';   // what it said beside an answer of its own (a closed program's is in msg)
        const why = (e && e.code === 'agy_not_installed') ? 'agy_not_installed'
          : (e && ['agy_model_unavailable', 'agy_attachment', 'agy_empty_reply', 'agy_failed'].includes(e.code)) ? e.code
            : SIGNED_OUT_RE.test(msg + said) ? 'agy_no_sign_in'
              : QUOTA_RE.test(msg + said) ? 'quota_exhausted' : 'agy_failed';
        // agy answers "Authentication required" when it is signed out AND when it has no internet to renew its sign-in (1.6.1, 2026-12-26): StarNet
        // cannot tell which, so it names both, and a schedule may try again
        const code = why === 'agy_no_sign_in' ? 'agy_failed' : why;
        const words = code === 'agy_not_installed' ? 'Antigravity (agy) is not installed on this computer. Install it from antigravity.google, then sign in on the ANTIGRAVITY card.'
          : why === 'agy_no_sign_in' ? 'Antigravity stopped: it has no internet or is signed out. Check your connection and send this again, or press SIGN IN on its Settings card.'
            : code === 'quota_exhausted' ? 'Antigravity says this Google plan is out of quota for now: ' + msg
              : (/^Antigravity\b/.test(msg) ? '' : 'Antigravity stopped: ') + msg;
        // The real reason, then what a second go may repeat (steps.js), in one message every reader of a failed run shows whole:
        // COMMS, a chat app, a schedule, a workflow step, the lead of a delegated worker.
        const say = max => (handed ? Steps.failed(words.slice(0, max / 2), steps.list(), max) : code === 'agy_failed' ? Steps.failed(words.slice(0, max - 100), null) : words.slice(0, max));
        // transient = the station may start this again by itself (a schedule's retry). Never once agy held the message: it may have
        // acted, and StarNet cannot tell. The one exception is agy's own refusal for quota with nothing reported done.
        failure = { code, message: say(600), row: say(240), transient: handed ? code === 'quota_exhausted' && !steps.list().length : code === 'quota_exhausted' || code === 'agy_failed' };
      }
    } finally {
      if (disarm) disarm();
      if (detach) detach();
      if (cancelTimer) clearTimer(cancelTimer);
      if (signal && onAbort) signal.removeEventListener('abort', onAbort);
      if (s) { s.handlers = null; if (live.get(key) === s) arm(key, s); }
    }
    return finish();

    function finish() {
      for (const id of Array.from(openTools.keys())) closeTool(id, false, reason === 'cancelled' ? 'stopped' : 'did not finish');
      reasoning(false);
      if (failure) emit('agent.run.error', { agentId, runId, message: failure.message, transient: failure.transient, failureCode: failure.code });
      const endPayload = { agentId, runId, reason, turns: 1, usd: 0 };
      if (failure) { endPayload.failureCode = failure.code; endPayload.failureProvider = 'antigravity'; }
      emit('agent.run.end', endPayload);
      const messages = (Array.isArray(o.messages) ? o.messages : []).concat(text ? [{ role: 'assistant', content: text }] : []);
      const out = { reason, text, messages, usd: 0, turns: 1, tokens: 0, model: model || 'antigravity', subscriptionUsed: true };
      if (failure) { out.failureCode = failure.code; out.error = failure.message; out.rowError = failure.row; }   // rowError: the same, in the room its history row has
      return out;
    }
  }

  return {
    run,
    close: key => closeMatching(k => k === String(key)),
    closeStream: id => { if (id) closeMatching((k, streamId) => streamId === id); },
    elsewhere: key => { if (!queues.has(String(key))) end(String(key)); },
    closeAll: () => { closed = true; closeMatching(() => true); },
    sessions: () => live.size
  };
}

module.exports = { scopeOfKind, makeAgyRunner, lastUserText };
