/* Regression coverage for unattended-session hydration.

   A durable cron transcript can contain blank assistant envelopes around tool calls before its
   final prose. Those envelopes are transport mechanics, not user-visible output: they must not
   satisfy the backfill dedupe guard, and a just-finished transcript gets a short bounded retry so
   the session cannot settle as a prompt-only conversation during the persistence race. */
'use strict';
const A = require('./_assert.js');

(async () => {
  const sessions = new Map();
  const seed = {
    id: 'cron-run-blank-envelope', title: 'AI news', agentId: 'researcher', lane: 'active',
    history: [
      { role: 'user', content: 'Find the news' },
      { role: 'assistant', content: '' }
    ]
  };
  sessions.set(seed.id, seed);
  global.Workstreams = {
    get: id => sessions.get(id) || null,
    adopt: row => {
      if (!sessions.has(row.id)) sessions.set(row.id, Object.assign({}, row));
      return sessions.get(row.id);
    },
    appendRun: () => {},
    activeId: () => ''
  };
  global.Channels = { end: () => {}, isBusy: () => false, busyIds: () => [] };
  global.App = { persist: () => {}, refreshRail: () => {} };

  let transcriptReads = 0;
  global.fetch = async url => {
    if (url === '/api/cron') return { ok: true, json: async () => ({ jobs: [] }) };
    if (url.indexOf('/api/runs?') === 0) return { ok: true, json: async () => ({ runs: [{
      runId: 'run-blank-envelope', streamId: seed.id, title: 'AI news', agentId: 'researcher',
      reason: 'done', ts: 1700000000000
    }] }) };
    if (url.indexOf('/api/transcript?') === 0) {
      transcriptReads++;
      return { ok: true, json: async () => ({ turns: transcriptReads === 1 ? [
        { role: 'user', content: 'Find the news' },
        { role: 'assistant', content: '' }
      ] : [
        { role: 'user', content: 'Find the news' },
        { role: 'assistant', content: '' },
        { role: 'assistant', content: 'The finished report is attached.' }
      ] }) };
    }
    throw new Error('unexpected request: ' + url);
  };

  const { AutoSessions } = require('../frontend/app/autosessions.js');
  const I = AutoSessions._internals;
  await I.backfill({ sleep: () => Promise.resolve() });

  A.eq(transcriptReads, 2, 'a blank assistant envelope does not block backfill and the incomplete transcript is retried');
  A.eq(seed.history.filter(x => x.role === 'assistant').map(x => x.content), ['The finished report is attached.'], 'only readable assistant output is folded into the session');
  A.ok(I.hasReadableOutput(seed.history), 'the final prose satisfies the output guard');
  A.ok(!I.hasReadableOutput([{ role: 'assistant', content: '' }]), 'an empty assistant envelope is not output');

  let failedReads = 0;
  global.fetch = async () => { failedReads++; throw new Error('offline'); };
  const unavailable = await I.fetchTranscript('researcher', 'cron-run-offline', { waits: [0, 0], sleep: () => Promise.resolve() });
  A.eq(failedReads, 3, 'an unreachable transcript is retried a bounded number of times');
  A.ok(!unavailable.fetchOk, 'exhausted transcript reads remain distinguishable from an honestly empty transcript');

  const pending = { id: 'cron-run-unreachable', history: [] };
  I.foldTurns(pending, [{ role: 'user', content: 'Generate a report' }, { role: 'assistant', content: '' }], 'ok', '', false, 1700000000001);
  const marker = pending.history.find(x => x && x.transcriptPending);
  A.ok(marker && marker.sys && marker.error && /retry/i.test(marker.content), 'an unreachable transcript leaves a visible retryable status instead of a blank session');
  A.ok(!I.hasReadableOutput(pending.history), 'the pending status does not poison the next recovery attempt');

  // Exercise the production Workstreams owner: correct IDs must join the durable artifact's runId.
  const W = require('../frontend/app/workstreams.js');
  W.init(null); global.Workstreams = W;
  const success = W.adopt({ id: 'cron-real-success', history: [] });
  I.foldTurns(success, [{ role: 'assistant', content: 'Real draft' }], 'ok', 'done', true, 1700000000020);
  A.eq(success.runIds, ['real-success'], 'cron stream prefix is not part of the underlying run ID');
  A.eq(success.lastRunOk, true, 'an explicit successful cron result settles the real run');
  const failed = W.adopt({ id: 'cron-real-failed', history: [] });
  I.foldTurns(failed, [{ role: 'assistant', content: 'Partial draft' }], 'failed', 'error', true, 1700000000021);
  A.eq(failed.lastRunOk, false, 'failed cron result remains failed despite readable output');
  const unknown = W.adopt({ id: 'cron-real-unknown', history: [] });
  I.foldTurns(unknown, [{ role: 'assistant', content: 'Looks successful' }], null, '', true, 1700000000022);
  A.eq(unknown.lastRunOk, null, 'transcript prose never establishes a successful outcome');
  A.eq(I.outcomeOfRun({ reason: 'done' }), 'ok', 'durable done is positive completion evidence');
  A.eq(I.outcomeOfRun({ reason: 'cancelled' }), null, 'a different terminal reason is not assumed successful');
  A.eq(I.outcomeOfRun({}), null, 'an absent durable reason remains unknown');
  const legacy = W.adopt({ id: 'cron-legacy', runIds: ['cron-legacy'], history: [{ role: 'assistant', content: 'Already hydrated' }] });
  const followed = W.adopt({ id: 'cron-followed', runIds: ['cron-followed', 'newer-attended'], lastRunOk: false, history: [{ role: 'assistant', content: 'Newer result' }] });
  const lastActivity = followed.lastActiveAt;
  let rereads = 0;
  global.fetch = async url => {
    if (url === '/api/cron') return { ok: true, json: async () => ({ jobs: [] }) };
    if (url.indexOf('/api/runs?') === 0) return { ok: true, json: async () => ({ runs: [
      { runId: 'legacy', streamId: legacy.id, reason: 'done', ts: 1700000000023 },
      { runId: 'followed', streamId: followed.id, reason: 'done', ts: 1700000000024 }
    ] }) };
    rereads++; throw new Error('existing readable transcripts should not be fetched');
  };
  await I.backfill({ sleep: () => Promise.resolve() });
  A.eq(rereads, 0, 'metadata backfill preserves readable transcript deduplication');
  A.eq(legacy.runIds, ['legacy'], 'existing hydrated sessions heal legacy run provenance on boot');
  A.eq(legacy.lastRunOk, true, 'existing hydrated sessions gain proven completed outcome on boot');
  A.eq(followed.runIds, ['followed', 'newer-attended'], 'historical provenance heals without reordering newer work');
  A.eq(followed.lastRunOk, false, 'scheduled completion cannot overwrite a newer attended failure');
  A.eq(followed.lastActiveAt, lastActivity, 'old backfill never rewrites newer activity time');

  /* A SCHEDULE THAT RAN WELL AGAIN (0.17 list): the chat of its earlier failed run stops reading Failed on the crew rail, in the crew card and
     on the big chat tile, from the schedule's own record. A failure nothing came after, an older success and an unanswered list keep it. */
  const src = f => require('./helpers/frontend-source.js').readFrontendFile('frontend/app/' + f);
  global.Channels = require('../frontend/app/channels.js'); global.AutoSessions = AutoSessions; global.RunOutcome = require('../frontend/app/runoutcome.js'); global.railRelTime = () => '1m';
  const lamp = new Function(A.fnBody(src('app.js'), 'function railRowState(w)') + '\nreturn railRowState;')();
  global.App.railRowState = lamp;
  const card = new Function(src('crewactivity.js') + '\nreturn CrewActivity;')();
  const tile = new Function('liveTool', 'filesFor', 'compact', A.fnBody(src('contextstrip.js'), 'function snapshot(w,needs)') + '\nreturn snapshot;')(() => '', () => [], x => x);
  const at = 1700000000100, routine = { id: 'job-mail', name: 'Morning mail', agentId: 'agent' };
  const bad = W.adopt({ id: 'cron-mail-1', title: 'Morning mail', lastRunOk: false, lastRunReason: 'error', lastActiveAt: at, lastReadAt: 1, automation: { kind: 'routine', id: routine.id, name: routine.name }, history: [{ role: 'user', content: 'Write the mail' }] });
  const reads = () => { const s = lamp(bad); return [s.dot, card.resultState(bad, s), tile(bad, []).failed].join(' / '); };
  const list = async job => { global.fetch = async () => ({ ok: true, json: async () => ({ jobs: [Object.assign({}, routine, job)] }) }); await AutoSessions.refresh(); return reads(); };
  const FAILED = 'ws-dot failed / failed / true';
  A.eq(await list({ lastStatus: 'error', lastRunAt: new Date(at).toISOString(), lastOkAt: new Date(at - 5000).toISOString() }), FAILED, 'its last run failed: the chat says so, whatever ran well before it');
  A.eq(await list({ lastStatus: 'ok', lastRunAt: new Date(at + 5000).toISOString(), lastOkAt: new Date(at + 5000).toISOString() }), 'ws-dot unseen / new / false', 'the schedule ran well since: an unread chat, no longer a failure');
  bad.lastReadAt = at + 1;
  A.eq(reads(), 'ws-dot seen /  / false', 'and a read one is quiet');
  bad.automation = null; bad.lastReadAt = 1;
  A.eq(reads(), FAILED, 'a chat that belongs to no schedule keeps its failure');

  /* A REPLY IN A SCHEDULE'S CHAT IS A TURN OF ITS OWN (12-23, seen live). The check that frees a chat whose cron.result was lost asked only
     whether the fire is done. It is, so 15 s into the reply it put the fire's transcript back over the message and dropped the open approval. */
  const Ch = global.Channels, now = 1700000000200;
  global.App = { persist: () => {}, refreshRail: () => {} };
  const fire = async runId => { I.beginSession(runId, { id: 'job-ask', name: 'Ask me', agentId: 'agent', prompt: 'Read the notes' }); return 'cron-' + runId; };
  global.fetch = async url => {
    if (url === '/api/cron') return { ok: true, json: async () => ({ jobs: [] }) };
    if (url.indexOf('/api/runs?') === 0) return { ok: true, json: async () => ({ runs: [{ runId: decodeURIComponent(url.split('runId=')[1]), reason: 'done', ts: now }] }) };
    return { ok: true, json: async () => ({ turns: [{ role: 'user', content: 'Read the notes' }, { role: 'assistant', content: 'Three notes read.' }] }) };
  };
  const said = id => W.get(id).history.map(m => m.content);
  // a lost cron.result: the chat is freed and shows what the fire wrote
  const lost = await fire('lost-result');
  A.eq(Ch.isBusy(lost), true, 'a fire makes its chat busy');
  await I.reconcileBusy();
  A.eq([Ch.isBusy(lost), said(lost)], [false, ['Read the notes', 'Three notes read.']], 'and the check frees it when its result never came');
  // a busy session this page never began, nothing recorded or said in it: the fire's too, and freed
  W.adopt({ id: 'cron-left-busy', agentId: 'agent', history: [{ role: 'user', content: 'Read the notes' }] }); Ch.begin('cron-left-busy', now);
  await I.reconcileBusy();
  A.eq([Ch.isBusy('cron-left-busy'), said('cron-left-busy').slice(-1)[0]], [false, 'Three notes read.'], 'a fire this page did not see begin is freed the same way');
  // the Commander answers there, and the agent asks for an approval
  const reply = id => { W.get(id).history.push({ role: 'user', content: 'Now write the summary' }); Ch.begin(id, now); Ch.setRunId(id, 'own-turn', now); Ch.setPending(id, { id: 'ask-1', runId: 'own-turn' }, now); };
  const intact = (id, what) => A.eq([Ch.isBusy(id), Ch.runIdOf(id), Ch.pendingOf(id) && Ch.pendingOf(id).id, said(id).slice(-1)[0]], [true, 'own-turn', 'ask-1', 'Now write the summary'], what);
  reply(lost); intact(lost, 'a reply is under way, with an approval open');
  await I.reconcileBusy(); intact(lost, 'the check leaves it alone');
  await I.onResult({ jobId: 'job-ask', runId: 'lost-result', outcome: 'ok' }); intact(lost, 'and so does the late cron.result of the fire');
  await I.backfill({ sleep: () => Promise.resolve() }); intact(lost, 'and the read of finished runs');
  Ch.end(lost);
  // both settle at once: the slower one finds the reply and keeps off it
  const both = await fire('both-at-once'), first = I.onResult({ jobId: 'job-ask', runId: 'both-at-once', outcome: 'ok' }), fast = global.fetch;
  let let2 = null; global.fetch = async url => { if (url.indexOf('/api/transcript') === 0) await new Promise(r => { let2 = r; }); return fast(url); };
  const second = I.completeSession('both-at-once', 'ok', 'done', now);
  await first; await new Promise(r => setTimeout(r, 0)); reply(both); let2(); await second;
  intact(both, 'a second settlement of the same fire does not touch the reply');
  Ch.end(both);

  A.report('cron-session-hydration.test');
})().catch(e => { console.error(e && e.stack || e); process.exit(1); });
