'use strict';
/* ONE CHAT, READ THE SAME AT THE DESK AND ON THE PHONE (0.17.0 release hold 8a, 8b; 2026-12-23).
   A phone's conversation gave an October chat's question back after its answer, and its chat list quoted a screen capture the
   conversation itself hid. The desk, the conversation and the list each had a rule of their own; now all three read TurnMerge
   (settled, shownRows).

   Every case is one saved chat plus what the station holds of it. The desk is the REAL COMMS page (helpers/chat-rig.js), the
   conversation is the REAL phone page's renderThread over the real host (sidecar/remote/host.js), the list is that host's. Held under the
   station's own merge mode and the rollback one, for a save that repeats its rows and one that names them (historyref.js):
     · the phone draws the messages the desk draws, in the desk's order, under the same speaker;
     · the list quotes the last thing you wrote there, never what the conversation hides or says is the station's;
     · one damaged row is left out, and the chat and every other chat are still there;
     · what a phone's message hands the model repeats no question either. */
const fs = require('node:fs'), path = require('node:path');
const A = require('./_assert.js');
const rig = require('./helpers/chat-rig.js');
const { functionSourceIn } = require('./helpers/source.js');
const { makeRemoteHost } = require('../sidecar/remote/host.js');
const HistoryRef = require('../frontend/app/historyref.js');
const Kinds = require('../frontend/app/turnkinds.js');
const Steer = require('../frontend/app/steering-message.js');
const GoalLoop = require('../frontend/app/goalloop.js');

const PHONE = fs.readFileSync(path.join(__dirname, '..', 'relay', 'app', 'app.js'), 'utf8');
const flat = s => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
const CAPTURE = '[BEGIN EXTERNAL SCREEN CAPTURE attached data]\nMenu File Edit\n[END EXTERNAL SCREEN CAPTURE]';
const goalStep = goal => GoalLoop.continuationPrompt(GoalLoop.create(goal));
const NAMES = { agent: 'NOVA', mira: 'MIRA' };

// the phone page's own renderThread over plain nodes: what stands on its screen, as "WHO: words"
function phoneScreen(turns) {
  const el = (tag, cls, text) => ({ cls: cls || '', text: text || '', kids: [], appendChild(n) { this.kids.push(n); return n; } });
  const all = n => n.text + n.kids.map(all).join(' ');
  const S = { thread: { turns, earlier: 0, streamId: 's', agentId: 'agent' }, approvals: [], live: new Map(), linkState: 'open' };
  const draw = new Function('S', 'el', 'mdNode', 'fileNode', 'deliverableNode', 'agentName', 'questionOf', 'streamLive', 'askCard', 'renderLive', 'loadEarlier', 'send', '$',
    functionSourceIn(PHONE, 'renderThread') + '\nreturn renderThread;')(S, el, t => el('p', '', t), () => el('i'), () => el('i', '', '(file)'),
    id => NAMES[id] || id, () => null, () => false, () => el('i'), () => {}, () => {}, () => {}, () => null);
  const v = el('main'); draw(v);
  return v.kids[0].kids.filter(n => /^msg\b/.test(n.cls) && !/file-row/.test(n.cls)).map(n => {
    const who = n.kids.find(k => k.cls === 'who');
    return who.text.replace(/^WORKFLOW$/, 'STATION') + ': ' + flat(n.kids.filter(k => k !== who).map(all).join(' '));
  });
}
// the desk's rows as the same lines. Its own status lines (a run's end, a trim) are its record of itself and are not messages
function deskScreen(page) {
  return [...page.document.querySelectorAll('#chat-log .cmsg')].filter(r => r.querySelector('.body') && (!/\bsystem\b/.test(r.className) || /\bgoal-step\b/.test(r.className) || r.dataset.note)).map(r => {
    const who = r.querySelector('.who'), cls = r.className;
    return (/\bbrief\b/.test(cls) ? flat(who.textContent) : /\bsystem\b/.test(cls) ? 'STATION' : /\buser\b/.test(cls) ? 'YOU' : 'NOVA') + ': ' + flat(r.querySelector('.body').textContent);
  });
}
const hostOf = (station, desks, more) => makeRemoteHost(Object.assign({ now: () => 1e13, newId: () => 'phone-run-0001', broadcast() {}, roster: () => [{ agentId: 'agent', name: 'NOVA' }], liveRuns: () => [], deskSessions: desks,
  transcript: { view: station.store.view, cacheRetractions: station.store.cacheRetractions, cacheRetractionsBatch: station.store.cacheRetractionsBatch }, turnDual: station.dual, turnProjection: station.project }, more));

const T0 = Date.UTC(2026, 11, 20);
const turnOf = n => Kinds.runTurnId('run-0000-' + n);
// one asked-and-answered turn as the station wrote it: the page's copies of the two rows
function turn(st, n, ask, answer, extra) {
  const base = { turnId: turnOf(n), sourceRunId: 'run-0000-' + n }, at = T0 + n * 60000;
  const q = st.write('s', 'user', ask, Object.assign({ ts: at, kind: 'turn', directive: true }, base, extra));
  const a = answer == null ? null : st.write('s', 'assistant', answer, Object.assign({ ts: at + 1000, kind: 'turn' }, base));
  return [q, a].filter(Boolean).map(r => Object.assign({}, r));
}
// a note a run read, as the page files it: it names the run and nothing else
const echo = (n, words, ts, extra) => Object.assign({ role: 'system', sys: true, steerEcho: true, content: '[steering] ' + words, sourceRunId: 'run-0000-' + n, ts }, extra);
const you = (content, ts, extra) => Object.assign({ role: 'user', content, ts }, extra), nova = (content, ts, extra) => Object.assign({ role: 'assistant', content, ts }, extra);

/* build(station) -> the saved rows. screen: what both screens show; list: the list's line (default: the last YOU line). */
const CASES = [
  { name: 'an October copy of a question, saved without a key after its answer', build: st => {
    const [q, a] = turn(st, 1, 'please look again', 'done');
    return [q, a, you('please look again', T0 + 59999, { sourceRunId: 'run-0000-1' })];
  }, screen: ['YOU: please look again', 'NOVA: done'] },
  { name: 'the same question really asked three times', build: st => [...turn(st, 1, 'go on', 'one'), ...turn(st, 2, 'go on', 'two'), ...turn(st, 3, 'go on', 'three')],
    screen: ['YOU: go on', 'NOVA: one', 'YOU: go on', 'NOVA: two', 'YOU: go on', 'NOVA: three'] },
  { name: 'the same question asked twice, before any row had a key (saved by 0.16.0, never opened since)', build: st => {
    [['user', 'go on'], ['assistant', 'one'], ['user', 'go on'], ['assistant', 'two']].forEach(([role, words], i) => st.write('s', role, words, { ts: T0 + 60000 + i * 1000 + (i > 1 ? 58000 : 0), sourceRunId: 'run-old-' + (i >> 1) }));
    return [you('go on', T0 + 60000), nova('one', T0 + 61000), you('go on', T0 + 120000), nova('two', T0 + 121000)];
  }, screen: ['YOU: go on', 'NOVA: one', 'YOU: go on', 'NOVA: two'] },
  { name: 'a chat saved by 0.16.0 that the station holds nothing of', build: () => [you('hello', T0, { typed: 'hello' }), nova('hi', T0 + 1), you('bye', T0 + 2), nova('see you', T0 + 3)],
    screen: ['YOU: hello', 'NOVA: hi', 'YOU: bye', 'NOVA: see you'] },
  { name: 'an answer still being written', build: st => { const old = turn(st, 1, 'first', 'one'), now = turn(st, 2, 'and now?', null); st.live.add('run-0000-2'); return [...old, ...now]; },
    screen: ['YOU: first', 'NOVA: one', 'YOU: and now?'] },
  { name: 'a turn taken back', build: st => { const kept = turn(st, 1, 'keep this', 'kept'), gone = turn(st, 2, 'take this back', 'gone'); const r = st.store.retract({ streamId: 's', agentId: 'agent', turnId: turnOf(2), reason: 'undo' }); if (r.state !== 'done') throw new Error('no retract: ' + r.why); return [...kept, ...gone]; },
    screen: ['YOU: keep this', 'NOVA: kept'] },
  { name: 'a screen capture saved under your name', build: () => [you('Initial query', T0), nova('ok', T0 + 1), you(CAPTURE, T0 + 2)], screen: ['YOU: Initial query', 'NOVA: ok'] },
  { name: 'a screen capture only the station holds', build: st => { const t = turn(st, 1, 'what is on my screen?', 'a menu'); st.write('s', 'user', CAPTURE, { ts: T0 + 70000, kind: 'capture', turnId: turnOf(1), sourceRunId: 'run-0000-1' }); return t; },
    screen: ['YOU: what is on my screen?', 'NOVA: a menu'] },
  { name: 'a file read into a message: what you typed, not the file', build: st => turn(st, 1, 'sum this up\n\n[Attached file notes.txt]\nline after line of the file', 'summed', { typed: 'sum this up' }), screen: ['YOU: sum this up', 'NOVA: summed'] },
  { name: 'the steps of a session goal', build: st => [...turn(st, 1, 'sort my photos', 'on it'), ...turn(st, 2, goalStep('sort the photos'), 'all sorted', { kind: 'goal-step' })],
    screen: ['YOU: sort my photos', 'NOVA: on it', 'STATION: ↻ Continuing toward your session goal — sort the photos', 'NOVA: all sorted'] },
  { name: 'goal steps an older save kept as plain turns', build: () => [you('sort my photos', T0), nova('on it', T0 + 1), you(goalStep('sort the photos'), T0 + 2), nova('sorted', T0 + 3)],
    screen: ['YOU: sort my photos', 'NOVA: on it', 'STATION: ↻ Continuing toward your session goal — sort the photos', 'NOVA: sorted'] },
  { name: 'a workflow step', build: () => [you('PIPELINE HANDOFF — you are stage 2 of a work line on this station.\n\nThe original request was:\nFind the daily news.\n\nThe upstream stage (MIRA) produced:\nraw list', T0), nova('Here is the page.', T0 + 1)],
    screen: ['STATION: Step 2 of the workflow', 'NOVA: Here is the page.'], list: 'Find the daily news.' },
  { name: 'a note sent while a reply was written, saved inside that reply', build: () => [you('paint the wall', T0), nova('Starting.\n[steering] make it blue\nBlue it is.', T0 + 1)],
    screen: ['YOU: paint the wall', 'NOVA: Starting.', 'YOU: make it blue', 'NOVA: Blue it is.'], list: 'make it blue' },
  { name: 'a note the station keeps as a row of its own', build: st => {
    const [q] = turn(st, 1, 'paint the wall', null), more = { kind: 'steer', turnId: turnOf(1), sourceRunId: 'run-0000-1' };
    st.write('s', 'system', Steer.encode({ text: 'make it blue', id: 'n1' }), Object.assign({ ts: T0 + 60100 }, more)); st.write('s', 'system', 'and shiny', Object.assign({ ts: T0 + 60200, noteId: 'n2' }, more));
    st.write('s', 'assistant', 'Blue and shiny.', { ts: T0 + 61000, kind: 'turn', turnId: turnOf(1), sourceRunId: 'run-0000-1' });
    return [q];
  }, screen: ['YOU: paint the wall', 'YOU: make it blue', 'YOU: and shiny', 'NOVA: Blue and shiny.'], list: 'and shiny', rollback: ['YOU: paint the wall', 'NOVA: Blue and shiny.'] },   // the rollback merge knows no note rows, at the desk either
  // the page files a note at the end of its run (chat.js fileRunSteers); the desk and the phone put it back where the agent read it
  { name: 'a note read between two steps, filed at the end of its run', build: st => {
    const more = { kind: 'turn', turnId: turnOf(1), sourceRunId: 'run-0000-1' }, [q] = turn(st, 1, 'paint the wall', null);
    st.write('s', 'assistant', 'Starting.', Object.assign({ ts: T0 + 61000 }, more));
    const a = Object.assign({}, st.write('s', 'assistant', 'Blue it is.', Object.assign({ ts: T0 + 63000 }, more)));
    return [q, a, echo(1, 'make it blue', T0 + 62000)];
  }, screen: ['YOU: paint the wall', 'NOVA: Starting.', 'YOU: make it blue', 'NOVA: Blue it is.'], list: 'make it blue' },
  { name: 'a note an older undo left behind', build: st => { const kept = turn(st, 1, 'keep this', 'kept'); turn(st, 2, 'take this back', 'gone'); st.store.retract({ streamId: 's', agentId: 'agent', turnId: turnOf(2), reason: 'undo' }); return [...kept, echo(2, 'taken back too', T0 + 120500)]; },
    screen: ['YOU: keep this', 'NOVA: kept'] },
  { name: 'a note read by a run that is still working', build: st => { const old = turn(st, 1, 'first', 'one'), now = turn(st, 2, 'and now?', null); st.live.add('run-0000-2'); return [...old, ...now, echo(2, 'be quick', T0 + 120500)]; },
    screen: ['YOU: first', 'NOVA: one', 'YOU: and now?', 'YOU: be quick'] },
  { name: 'a brief another agent handed over', build: () => [you('ask Mira', T0), nova('asked', T0 + 1), you('please read this', T0 + 2, { from: 'MIRA' }), nova('read', T0 + 3)],
    screen: ['YOU: ask Mira', 'NOVA: asked', 'MIRA · BRIEF: please read this', 'NOVA: read'] },
  { name: 'the desk\'s own status lines and an empty reply', build: () => [you('go', T0), nova('', T0 + 1, { stopped: true }), { role: 'assistant', sys: true, content: 'Stopped by you.', ts: T0 + 2 }], screen: ['YOU: go'] },
];

(async () => {
  for (const merge of ['id', 'legacy']) for (const form of ['repeated', 'named']) for (const one of CASES) {
    const at = [one.name, merge, form].join(' · ');
    const station = rig.makeStation({ env: key => (key === 'STARNET_TURNID_MERGE' ? merge : undefined) });
    station.dual.modes && A.eq(station.dual.modes().merge, merge, at + ': the station runs the mode under test');
    let history = one.build(station);
    if (form === 'named') history = HistoryRef.pack(history, { streamId: 's', seal: new Map(station.store.view('display', 's', { limit: 200 }).map(r => [HistoryRef.keyOf('s', r.rowId), HistoryRef.snapshotOf(r)])) });
    const saved = { id: 's', agentId: 'agent', title: 'Chat', history, lastActiveAt: T0 + 5e6 };
    const host = hostOf(station, () => [JSON.parse(JSON.stringify(saved))]);
    const live = [...station.live];
    const page = await rig.open({ station }); live.forEach(id => station.live.add(id));
    const w = page.Workstreams.create('Chat', { agentId: 'agent', activate: false });
    w.id = 's';
    w.history.push(...JSON.parse(JSON.stringify(history)));
    page.App.openWorkstream('s'); await page.settle();
    const desk = deskScreen(page), phone = phoneScreen(await host.thread({ streamId: 's' })), list = await host.threads({ limit: 10 });
    const screen = merge === 'legacy' && one.rollback || one.screen;
    A.eq(desk, screen, at + ': the desk');
    A.eq(phone, screen, at + ': the phone draws what the desk draws');
    const said = one.screen.filter(l => l.startsWith('YOU: ')).pop();
    A.eq(list.map(r => [r.streamId, r.preview]), [['s', one.list || said.slice(5)]], at + ': the list quotes the last thing you wrote');
    await page.close();
  }
  /* ONE DAMAGED ROW. The save names a row the station does not hold, one that belongs to another chat, and a chat of its own beside them. */
  for (const merge of ['id', 'legacy']) {
    const station = rig.makeStation({ env: key => (key === 'STARNET_TURNID_MERGE' ? merge : undefined) });
    const mine = turn(station, 1, 'what I asked', 'the answer');
    const other = Object.assign({}, station.write('other', 'user', 'said elsewhere', { ts: T0, turnId: turnOf(7), sourceRunId: 'run-0000-7', kind: 'turn', directive: true }));
    const desks = [{ id: 's', agentId: 'agent', title: 'Chat', lastActiveAt: T0 + 5e6, history: [...mine, you('a row nobody can prove', T0 + 3e6, { rowId: 999999 }), you('a row of another chat', T0 + 4e6, { rowId: other.rowId })] },
      { id: 'other', agentId: 'agent', title: 'Other', lastActiveAt: T0, history: [other] }, { id: 'g', agentId: 'agent', title: 'Group', conversationMode: 'group', history: [you('to everyone', T0)], lastActiveAt: T0 }];
    const ran = [], host = hostOf(station, () => desks, { runOnce: async o => { ran.push(o.messages); return { text: '', outcome: 'succeeded' }; }, credentials: () => ({ ok: true, model: 'm', provider: 'p', system: '' }), classify: () => false });
    A.eq((await host.threads({ limit: 10 })).map(r => [r.streamId, r.preview]), [['s', 'what I asked'], ['other', 'said elsewhere']], merge + ': the list stands, each chat with its own words, the damaged rows and the group chat left out');
    A.eq(phoneScreen(await host.thread({ streamId: 's' })), ['YOU: what I asked', 'NOVA: the answer'], merge + ': the chat opens without the damaged rows');
    // a store that can prove nothing right now: every chat keeps its title, no unchecked words are quoted, and the conversation is not shown
    const dark = makeRemoteHost({ now: () => 1e13, roster: () => [], liveRuns: () => [], deskSessions: () => desks, turnDual: station.dual, turnProjection: station.project,
      transcript: { view: (name, id, o) => { if (o && o.op === 'streams') throw new Error('unvouched'); return []; }, cacheRetractions: () => ({ state: 'unknown' }), cacheRetractionsBatch: () => ({ state: 'unknown' }) } });
    A.eq((await dark.threads({ limit: 10 })).map(r => [r.title, r.preview]), [['Chat', ''], ['Other', '']], merge + ': a record that cannot be checked lists the chats by name only');
    let said = ''; try { await dark.thread({ streamId: 's' }); } catch (e) { said = e.message; }
    A.ok(/cannot check the saved messages/.test(said), merge + ': and an unchecked conversation is refused in plain words: ' + said);
    // the model is handed the October chat's question once
    desks[0].history = [...mine, you('what I asked', T0 + 59999, { sourceRunId: 'run-0000-1' })];
    await host.send({ streamId: 's', agentId: 'agent', text: 'and next?' }); await rig.settle();
    A.eq((ran.pop() || []).filter(m => m.role !== 'system').map(m => m.content), ['what I asked', 'the answer', 'and next?'], merge + ': a phone message sends each question once');
  }
  /* UNDO TAKES THE NOTES OF THAT TURN WITH IT (0.17.0 review, 12-23): send a task, send a note while it works, let the run read it, use a
     tool and answer, then /undo. The desk said "Undid the turn." and drew the note on; the phone's chat showed it and the list quoted it. */
  for (const merge of ['id', 'legacy']) for (const older of [false, true]) {
    const at = 'undo · ' + merge + (older ? ' · undone by an older StarNet' : ''), station = rig.makeStation({ env: key => (key === 'STARNET_TURNID_MERGE' ? merge : undefined) });
    const page = await rig.open({ station }), w = page.chat('Paint', 'agent'); await page.go(w);
    const saved = () => [JSON.parse(JSON.stringify(page.Workstreams.get(w.id)))], host = hostOf(station, saved);
    await page.send('paint it'); const run = station.runs[0];
    await run.line('agent.token', { delta: 'Starting.' });
    station.write(w.id, 'system', 'make it blue', { kind: 'steer', turnId: run.body.turnId, sourceRunId: run.id });
    await run.line('agent.token', { delta: '\n[steering] make it blue\n' });
    await run.line('agent.tool_call', { callId: 'c1', name: 'fs.write', argsSummary: 'x' }); await run.line('agent.tool_result', { callId: 'c1', ok: true, ms: 1, summary: 'ok' });
    await run.end('Blue it is.');
    const seen = async () => [deskScreen(page).join(' | '), phoneScreen(await host.thread({ streamId: w.id })).join(' | '), (await host.threads({ limit: 9 })).find(r => r.streamId === w.id).preview];
    const before = await seen();
    A.ok(before.every(s => s.includes('make it blue')), at + ': the note stands on the desk, on the phone and in its list: ' + before);
    const note = page.Workstreams.get(w.id).history.find(r => r.steerEcho);
    A.ok(note && !note.rowId && !note.turnId, at + ': the page kept the note by its run alone');
    await page.send('/undo'); await page.settle();
    if (older) { page.Workstreams.get(w.id).history.push(note); await page.go(page.chat('Other', 'mira')); }
    const hello = ['YOU: hello', 'NOVA: hi'].join(' | ');
    if (older) A.eq((await seen()).slice(1), [hello, 'hello'], at + ': the phone copes with the note that StarNet left in the save');
    if (older) { await page.go(w); await page.settle(); }
    A.ok(/Undid the turn/.test(page.lines().join(' ')) || older, at + ': the desk says so');
    A.eq(await seen(), [hello, hello, 'hello'], at + ': the turn and its note are gone from the desk, the phone and its list');
    A.ok(!page.Workstreams.get(w.id).history.some(r => r.steerEcho), at + ': and from the save');
    await page.close();
  }
  A.report('phone-desk-agree');
  process.exit(process.exitCode || 0);
})().catch(e => { console.error(e); process.exit(1); });
