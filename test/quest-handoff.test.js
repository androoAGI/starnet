/* node test/quest-handoff.test.js — HAND TO AN AGENT opens the session of THAT quest and THAT agent (release audit 2026-11-28).

   The quest log's hand-off found its session by displayed title alone (`'quest: ' + title`, cut at 80 characters):
     - a kept session with the same title that belonged to ANOTHER AGENT took the hand-off: agent one ran agent two's quest,
       the quest id of agent two's quest was sent with it, and the quest log said the work had started;
     - two quests whose titles agree in their first 80 characters shared one session;
     - with COMMS busy the ask was only prepared, as plain text: sent later, its run was not bound to the quest.

   This runs the REAL hand-off (questOpenSession, lifted from frontend/app/stationui.js) against the REAL session store
   (frontend/app/workstreams.js), and the REAL composer path (prefill, Enter, the queue: lifted from frontend/app/chat.js).
   The whole chain in the running app is proven live (HAND TO in the page, the bound run read back from the station). */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const A = require('./_assert.js');
const W = require('../frontend/app/workstreams.js');

const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const station = read('frontend/app/stationui.js');
const chat = read('frontend/app/chat.js');

/* ---- the hand-off, executed ---- */
function rig() {
  W.reset();
  const h = { sent: [], prepared: [], notes: [], busy: false, moves: true };
  const here = () => { const s = W.get(W.activeId()); return { session: s.id, agent: s.agentId, quest: s.questId || null }; };
  const ctx = vm.createContext({
    WS: () => W, persistWS() {}, present: [{ id: 'agent', name: 'NOVA' }, { id: 'scout', name: 'SCOUT' }],
    App: { openWorkstream: id => { if (h.moves) W.switch(id); } },
    Chat: { isBusy: () => h.busy, send: (text, opts) => h.sent.push(Object.assign(here(), { text, opts })), prefill: (text, opts) => h.prepared.push(Object.assign(here(), { text, opts })) },
    notify: m => h.notes.push(m), QuestLedgerStore: undefined
  });
  vm.runInContext(['function heroAgent', 'function questCompletesWhen', 'function questSessionTitle', 'function questOpenSession'].map(n => A.fnBody(station, n)).join('\n')
    + '\n;this.__open = questOpenSession; this.__title = questSessionTitle;', ctx);
  h.open = q => ctx.__open(q);
  h.title = q => ctx.__title(q);
  h.sessions = () => W.list().filter(s => s.title != null);
  return h;
}
const ledger = (id, title, agentId, mode) => ({ id, kind: 'ledger', title, desc: 'Do it.', agentId, executionMode: mode || 'agent', contract: { type: 'attest' } });

// 1. a kept session with the same displayed title belongs to ANOTHER agent
{
  const h = rig();
  const novas = W.create('quest: Write the weekly report', { activate: false, agentId: 'agent' });   // NOVA's, from an earlier quest of that name
  A.eq(h.open(ledger('q:9', 'Write the weekly report', 'scout')), true, 'the hand-off to SCOUT opens');
  A.eq(h.sent.length, 1, 'the ask is sent once');
  A.eq(h.sent[0] && [h.sent[0].agent, h.sent[0].opts && h.sent[0].opts.questId, h.sent[0].quest], ['scout', 'q:9', 'q:9'], 'SCOUT\'s quest runs as SCOUT, in a session that belongs to that quest');
  A.ok(h.sent[0] && h.sent[0].session !== novas.id, 'NOVA\'s session of the same title is never the one that takes it');
  A.eq(h.sessions().map(s => s.agentId + ':' + (s.questId || '-')).sort(), ['agent:-', 'scout:q:9'], 'each agent keeps its own session');
}
// 2. two quests whose session titles agree in their first 80 characters are different quests
{
  const h = rig();
  const base = 'Prepare the quarterly investor update for the board and circulate it now to ';   // 76 characters: the titles differ after the session title's cut
  const a = ledger('q:10', (base + 'finance').slice(0, 80), 'agent', 'together'), b = ledger('q:11', (base + 'counsel').slice(0, 80), 'agent');
  A.eq([h.title(a) === h.title(b), a.title === b.title], [true, false], 'fixture: two different quests, one displayed session title');
  h.open(a);
  const first = W.activeId();
  h.open(b);
  A.ok(h.sent.length === 1 && h.sent[0].session !== first, 'the second quest\'s ask is not sent into the first quest\'s session');
  A.eq(h.sent[0] && [h.sent[0].quest, h.sent[0].opts && h.sent[0].opts.questId], ['q:11', 'q:11'], 'it is sent in its own session, with its own quest id');
  A.eq(h.sessions().map(s => s.questId).sort(), ['q:10', 'q:11'], 'one session per quest');

  // a re-hand returns to the quest's OWN session, also after the session was given a better title
  W.retitle(h.sent[0].session, 'Investor Update Draft', true);
  h.open(b);
  A.eq([h.sent.length, h.sent[1] && h.sent[1].session === h.sent[0].session, h.sessions().length], [2, true, 2], 'handing it again reuses that session (no second row in the rail) and carries the quest id again');

  // 3. busy COMMS: the ask is only prepared, and it keeps its quest
  h.busy = true;
  h.open(b);
  A.eq([h.sent.length, h.prepared.length], [2, 2], 'with COMMS busy nothing is sent: the ask is prepared');   // (prepared[0] is the first quest's HELP ME PREPARE above)
  A.eq(h.prepared[1] && [h.prepared[1].session === h.sent[0].session, h.prepared[1].opts && h.prepared[1].opts.questId], [true, 'q:11'], 'the prepared ask sits in the quest\'s session and keeps the quest it belongs to');
  A.ok(/^Help me with this quest: Prepare the quarterly/.test((h.prepared[1] || {}).text || ''), 'and it is the quest\'s ask');
  // a quest the Commander performs is prepared with no binding: only a HANDED quest's run settles the quest
  h.busy = false;
  h.open(a);
  A.eq([h.sent.length, h.prepared.length, h.prepared[2] && h.prepared[2].opts, h.prepared[2] && h.prepared[2].quest, h.prepared[0].opts], [2, 3, undefined, 'q:10', undefined], 'HELP ME PREPARE returns to its own session, sends nothing and binds nothing');
}
// 4. an ask with no quest behind it stays one conversation per title (and per agent)
{
  const h = rig();
  const explore = { title: 'Explore my next possibility', desc: 'Help me find a small experiment.' };
  h.open(explore); h.open(explore);
  A.eq([h.sessions().length, h.sent.length, h.prepared.length], [1, 0, 2], 'a second click returns to the same conversation, prepared, never sent');
  A.eq('questId' in W.get(h.prepared[0].session), false, 'and that session carries no quest');
}
// 5. COMMS did not move to the quest's session: nothing is sent or prepared anywhere else
{
  const h = rig();
  h.moves = false;
  A.eq([h.open(ledger('q:12', 'Draft the partner update', 'scout')), h.sent.length, h.prepared.length], [false, 0, 0], 'a hand-off that could not open its session sends nothing');
}
// 6. the binding is part of the saved session and of no other
{
  W.reset();
  const made = W.create('quest: Draft the partner update', { activate: false, agentId: 'scout', questId: 'q:12' });
  const plain = W.create('notes', { activate: false });
  const saved = JSON.parse(JSON.stringify(W.serialize()));
  W.init(saved);
  A.eq([W.get(made.id).questId, 'questId' in W.get(plain.id), 'questId' in saved.workstreams.find(s => s.id === plain.id)], ['q:12', false, false], 'a quest\'s session keeps its quest across a save and reload; every other session is saved exactly as before');
}

/* ---- the prepared ask, from the message box to its run (the composer path, executed) ---- */
const ASK = 'Help me with this quest: Draft the partner update — Do it.\n\nIt counts as done when: you report the result, or confirm your agent’s evidence';
(async () => {
  const code = ['async function submitComposer', 'function enqueue', 'function qText', 'function qAtts', 'function qFiles', 'function flushQueued', 'function takeAttachments', 'function clearAttachments',
    'function prefill'].map(name => A.fnBody(chat, name)).join('\n');
  const rigChat = busy => {
    const h = { queued: new Map(), sent: [], busy, input: { value: '', focus() {}, setSelectionRange() {} }, ws1: { id: 'ws1' }, ws2: { id: 'ws2' } };
    const ctx = vm.createContext({ autoSteerBusy: new Set(), steerQueued: () => {}, input: h.input, activeWs: h.ws1, focusVersion: 0, queued: h.queued, crewJoining: new Set(), stoppedOutside: new Set(), console, pendingAtts: [],
      isBusy: () => h.busy, recordSent() {}, closeSlash() {}, autoGrowInput() {}, renderQueued() {}, renderAttachStrip() {}, stepOfferAside() {}, composerContextIssue: () => null, pendingAskFor: () => false,
      typedTaskCompletesHandoff() {}, SFX: undefined, send: (text, o) => { h.sent.push([text, o]); } });
    vm.runInContext(code + '\n;this.__submit = submitComposer; this.__flush = flushQueued; this.__prefill = prefill;', ctx);
    h.ctx = ctx;
    h.enter = async words => { if (words !== undefined) h.input.value = words; await ctx.__submit(); };
    return h;
  };
  const tick = () => new Promise(resolve => setTimeout(resolve, 0));
  /* send() is the one place a run starts. It binds a prepared hand-off right after its busy gate (a refused send takes
     nothing). send() cannot run headless, so its two binding lines are lifted as they ship and executed here. */
  const send = chat.slice(chat.indexOf('  async function send(text, opts) {'), chat.indexOf('  async function maybeRetitle('));
  const lines = send.match(/if \(Channels\.isBusy\(ws\.id\)\) return;[^\n]*\n[^\n]*\n(\s*if \(!questId && !retry && !goalContinuation && ws\.handedAsk[^\n]*\n\s*if \(questId && ws\.handedAsk\) ws\.handedAsk = null;[^\n]*)\n/);
  A.ok(send.length > 20000 && !!lines, 'send() binds a prepared hand-off right after its busy gate');
  A.ok(/let questId = \(opts && opts\.questId != null/.test(send) && /questId: questId \|\| undefined,/.test(send), 'and the run request carries the quest id');
  const bind = lines ? new Function('ws', 'text', 'questId', 'retry', 'goalContinuation', lines[1] + '\nreturn questId;') : () => undefined;

  // prepared in session ws1 for quest q:12
  let h = rigChat(false);
  h.ctx.__prefill(ASK + '\n\n', { questId: 'q:12' });
  A.eq(h.input.value, ASK + '\n\n', 'the ask is in the message box, unsent');
  A.eq([JSON.stringify(h.ws1), Object.keys(h.ws1)], ['{"id":"ws1"}', ['id']], 'the note is not part of what a session saves');
  A.eq(bind(h.ws2, ASK, null, false, false), null, 'the same words sent from another session carry no quest');
  A.eq(bind(h.ws1, 'Unrelated: what time is it?', null, false, false), null, 'an unrelated message from that session carries no quest');
  A.eq(bind(h.ws1, 'Help me with this quest: Draft the partner update', null, false, false), null, 'nor does a rewritten ask: only the prepared text is the hand-off');
  A.eq([bind(h.ws1, ASK, null, true, false), bind(h.ws1, ASK, null, false, true)], [null, null], 'a retry or a goal step never takes it');
  A.eq(bind(h.ws1, 'One more thing first. ' + ASK, null, false, false), 'q:12', 'sent from that session with the prepared ask in it, the run is the quest\'s (the Commander\'s own words may surround it)');
  A.eq(bind(h.ws1, ASK, null, false, false), null, 'once: the next message of that session, even the same words, inherits nothing');
  h.ctx.__prefill(ASK + '\n\n', { questId: 'q:12' });
  A.eq([bind(h.ws1, 'anything', 'q:99', false, false), bind(h.ws1, ASK, null, false, false)], ['q:99', null], 'a quest handed over directly in that session retires an older prepared note');
  h = rigChat(false);
  h.ctx.__prefill('a starter idea');
  A.eq([bind(h.ws1, 'a starter idea', null, false, false), 'handedAsk' in h.ws1], [null, false], 'an ordinary prefill binds nothing');

  // idle: Enter sends the prepared ask as typed, and that send binds it
  h = rigChat(false);
  h.ctx.__prefill(ASK + '\n\n', { questId: 'q:12' });
  await h.enter();
  A.eq(h.sent.map(s => [s[0], s[1] && s[1].composer]), [[ASK, true]], 'idle: Enter sends the prepared ask as the Commander\'s own turn');
  A.eq(bind(h.ws1, h.sent[0][0], null, false, false), 'q:12', 'and the text that reaches send() is the hand-off');
  // Enter while the session is still busy: the ask waits for its OWN run, it is never handed to the run working now
  h = rigChat(true);
  h.ctx.__prefill(ASK + '\n\n', { questId: 'q:12' });
  await h.enter();
  A.eq(JSON.stringify(h.queued.get('ws1')), JSON.stringify([{ text: ASK, atts: [], afterRun: true }]), 'a prepared hand-off sent while COMMS is busy waits for the next run');
  A.eq(h.sent, [], 'nothing is sent yet');
  h.busy = false; h.ctx.__flush('ws1'); await tick();
  A.eq([h.sent.map(s => s[0]), bind(h.ws1, (h.sent[0] || [])[0], null, false, false)], [[ASK], 'q:12'], 'when the run ends it goes out as its own turn, still the quest\'s');
  // an ordinary message typed while busy is queued exactly as before
  h = rigChat(true);
  await h.enter('look at this');
  A.eq(JSON.stringify(h.queued.get('ws1')), JSON.stringify(['look at this']), 'an ordinary message typed while busy still joins the running task');
  A.report();
})().catch(e => { console.error(e); process.exit(1); });
