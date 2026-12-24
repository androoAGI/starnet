/* node test/cut-reply.test.js: a reply that did not finish never reads as one that did (0.17.0 release hold, 12-23).
   Close or reload the page while an agent writes: the half reply came back as a finished answer, with "Turn into workflow" under it and
   nothing about how it ended. On the phone a failure read as the agent's own message, and a stop did not show at all.
   The real COMMS page and the real phone page (relay/app/app.js renderThread over sidecar/remote/host.js) over the station's own rows. */
'use strict';
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const A = require('./_assert.js');
const rig = require('./helpers/chat-rig.js');
const { functionSourceIn } = require('./helpers/source.js');
const { makeRemoteHost } = require('../sidecar/remote/host.js');
const M = require('../frontend/app/turnmerge.js');
const { makeRunTranscript } = require('../sidecar/transcript-run.js');
const read = rel => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
const PHONE = read('relay/app/app.js'), REPEAT = 'var RepeatWork = (() => { const clean = s => String(s || "").trim();\n' + functionSourceIn(read('frontend/app/repeatwork.js'), 'chatButton') + '\nreturn { chatButton }; })();';
const flat = s => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
const HALF = 'First half,', AGAIN = '↻ Try again', CLOSED = '■ the run ended when this page closed, reloaded or reconnected before it finished';

// what stands on the phone: [class, words]
function phoneScreen(turns) {
  const el = (tag, cls, text) => ({ cls: cls || '', text: text || '', kids: [], appendChild(n) { this.kids.push(n); return n; } });
  const all = n => n.text + ' ' + n.kids.map(all).join(' ');
  const S = { thread: { turns, earlier: 0, streamId: 's', agentId: 'agent' }, approvals: [], live: new Map(), linkState: 'open' };
  const draw = new Function('S', 'el', 'mdNode', 'fileNode', 'deliverableNode', 'agentName', 'questionOf', 'streamLive', 'askCard', 'renderLive', 'loadEarlier', 'send', '$',
    functionSourceIn(PHONE, 'renderThread') + '\nreturn renderThread;')(S, el, t => el('p', '', t), () => el('i'), () => el('i', '', '(file)'), () => 'NOVA', () => null, () => false, () => el('i'), () => {}, () => {}, () => {}, () => null);
  const v = el('main'); draw(v);
  return v.kids[0].kids.filter(n => n.cls !== 'log').map(n => [n.cls, flat(all(n))]);
}
const hostOf = (station, desks, more) => makeRemoteHost(Object.assign({ now: () => 1e13, newId: () => 'phone-run-0001', broadcast() {}, roster: () => [{ agentId: 'agent', name: 'NOVA' }], liveRuns: () => [], deskSessions: desks,
  transcript: { view: station.store.view, cacheRetractions: station.store.cacheRetractions, cacheRetractionsBatch: station.store.cacheRetractionsBatch }, turnDual: station.dual, turnProjection: station.project }, more));

const say = async (run, words) => { await run.line('agent.token', { delta: words }); run.messages.push({ role: 'assistant', content: words }); };
const fail = async run => { await run.line('agent.run.error', { error: 'provider http 500: upstream broke' }); await run.end('', 'error'); };
// [what happened, how, the line it leaves, were there words]
const ENDS = [
  ['the page closed in the middle of the reply', async (p, run) => { await say(run, HALF); run.writer.drain(run.messages); run.record = { reason: 'cancelled', pageClosed: { at: 5, waitingOn: [] } }; }, CLOSED, true],
  ['it failed after some words', async (p, run) => { await say(run, HALF); await fail(run); }, '✕ it hit an error before it finished — try again', true],
  ['it failed at once', async (p, run) => { await fail(run); }, '✕ it hit an error before it finished — try again', false],
  ['the connection broke', async (p, run) => { await say(run, HALF); await run.drop(); }, /^⚠ The reply stream stopped before it finished/, true],
  ['it was stopped after some words', async (p, run) => { await say(run, HALF); await p.send('/stop'); }, '⏹ stopped by you', true],
  ['it was stopped before a word', async p => { await p.send('/stop'); }, '⏹ stopped by you', false]
];

(async () => {
  for (const mode of ['id', 'legacy']) for (const [name, over, line, words] of ENDS.filter(e => mode === 'id' || e[3])) {   // the rollback merge drops a row without words, as it always did
    const at = mode + ', ' + name + ': ', is = text => (line instanceof RegExp ? line.test(text) : text === line);
    const station = rig.makeStation({ env: key => (key === 'STARNET_TURNID_MERGE' ? mode : undefined) });
    let page = await rig.open({ station }); const chat = page.chat('Paint', 'agent'), other = page.chat('Other', 'mira');
    await page.go(chat); await page.send('paint it'); await over(page, station.runs.filter(r => r.chat)[0]); await page.settle(); await page.sleep(20); await page.settle();
    const ran = [], host = hostOf(station, () => [JSON.parse(JSON.stringify(page.Workstreams.get(chat.id)))],
      { runOnce: async o => { ran.push(o.messages); return { text: '', outcome: 'succeeded' }; }, credentials: () => ({ ok: true, model: 'm', provider: 'p', system: '' }), classify: () => false });
    for (const again of ['opened again', 'and once more']) {
      page = await page.reopen(); vm.runInContext(REPEAT, page.ctx);
      await page.go(other.id); await page.go(chat.id); await page.settle();
      const rows = [...page.document.querySelectorAll('#chat-log .cmsg')].map(r => flat((r.querySelector('.body') || r).textContent));
      A.eq([rows.filter(is).length, rows.filter(t => t === HALF).length], [1, words ? 1 : 0], at + again + ', the desk says once how it ended, after what was written: ' + JSON.stringify(rows.slice(-3)));
      A.ok(is(rows[rows.length - 1]) || is(rows[rows.length - 2]), at + again + ', that line stands last');
      A.eq([...page.document.querySelectorAll('#chat-log .choice')].map(b => b.textContent).filter(t => t === AGAIN), [AGAIN], at + again + ', with Try again');
      A.eq(page.document.querySelectorAll('#chat-log .cmsg-repeat').length, 0, at + again + ', and half a reply is no example for a workflow');
      const phone = phoneScreen(await host.thread({ streamId: chat.id })), last = phone[phone.length - 1];
      A.eq([last[0], is(last[1]), phone.filter(l => is(l[1])).length], ['note-line', true, 1], at + again + ', the phone ends with the same line, the station\'s and not the agent\'s: ' + JSON.stringify(phone.slice(-2)));
      A.eq(phone.filter(l => l[1] === 'NOVA ' + HALF).length, words ? 1 : 0, at + again + ', under what the agent wrote');
      A.eq(phone.filter(l => /^msg agent/.test(l[0])).length, words ? 2 : 1, at + again + ', and nothing else is in the agent\'s name');
    }
    await host.send({ streamId: chat.id, agentId: 'agent', text: 'and next?' }); await rig.settle();
    A.eq((ran.pop() || []).filter(m => m.role !== 'system' && (is(m.content) || /ran into|did not finish/.test(m.content))), [], at + 'the line is never handed to the model as the agent\'s words');
    await page.close();
  }
  for (const mode of ['id', 'legacy']) { // STOP while the chat still says connecting: the page has no run id yet, and the station's own row can be younger than the Stop
    const station = rig.makeStation({ env: key => (key === 'STARNET_TURNID_MERGE' ? mode : undefined) }), answer = station.answer;
    station.answer = (u, init) => { const p = answer(u, init), signal = init && init.signal; return !signal ? p : Promise.race([p, new Promise((_, no) => { const gone = () => no(signal.reason); if (signal.aborted) gone(); else signal.addEventListener('abort', gone); })]); };
    let page = await rig.open({ station }); const chat = page.chat('Paint', 'agent'), other = page.chat('Other', 'mira');
    await page.go(chat); const open = station.hold('/api/run'); page.send('paint it'); await page.settle(); await page.sleep(30); await page.send('/stop'); await page.settle(); await page.sleep(30); await open(); await page.settle();
    const run = station.runs.filter(r => r.chat)[0]; A.ok(run, mode + ': the station took the run all the same'); station.live.delete(run.id); run.messages.push({ role: 'assistant', content: '' }); run.record = { reason: 'cancelled' }; run.writer.drain(run.messages);
    page = await page.reopen(); await page.go(other.id); await page.go(chat.id); await page.settle();
    const rows = [...page.document.querySelectorAll('#chat-log .cmsg')].map(r => flat((r.querySelector('.body') || r).textContent));
    if (mode === 'id') A.eq([rows.slice(-2), [...page.document.querySelectorAll('#chat-log .choice')].map(b => b.textContent)], [['paint it', '⏹ stopped by you'], [AGAIN]], 'a Stop before the run began reads under the message it stopped, with Try again');
    else A.eq(rows[rows.length - 1], 'paint it', 'the rollback merge keeps the message');
    await page.close();
  }
  // a run from the PHONE: no desk page kept how it ended, so both read half a reply as a whole one (reread 12-23)
  for (const [name, record, line, words] of [['stopped', { reason: 'cancelled', outcome: 'stopped' }, '⏹ stopped before it finished', true], ['stopped before a word', { reason: 'cancelled', outcome: 'stopped' }, '⏹ stopped before it finished', false],
    ['failed', { reason: 'error', outcome: 'failed' }, '✕ it hit an error before it finished', true], ['cut short by a length limit', { reason: 'done', outcome: 'cut_short' }, '⚠ the reply was cut short', true],
    ['StarNet closed under it', { reason: 'interrupted', outcome: 'interrupted' }, '⚠ StarNet stopped before it finished', true],
    ['started again by itself', { reason: 'interrupted', outcome: 'interrupted', continuedRunId: 'run-9' }, '', true], ['finished', { reason: 'done', outcome: 'succeeded' }, '', true], ['asked something', { reason: 'done', outcome: 'asked' }, '', true]]) {
    const station = rig.makeStation(), at = 'from the phone, ' + name + ': '; let page = await rig.open({ station }); const chat = page.chat('Paint', 'agent'), other = page.chat('Other', 'mira');
    await page.go(chat); await page.settle();
    const host = hostOf(station, () => [JSON.parse(JSON.stringify(page.Workstreams.get(chat.id)))], { credentials: () => ({ ok: true, model: 'm', provider: 'p', system: '' }), classify: () => false, runOnce: async o => {
      const writer = makeRunTranscript({ store: station.store, streamId: o.streamId, agentId: o.agentId, runId: o.runId, turnId: () => o.turnId, stamp: true, onFailure: (_a, e) => { throw e; } }), messages = o.messages.slice();
      station.runs.push({ id: o.runId, agent: o.agentId, chat: o.streamId, record: Object.assign({ startedFrom: 'phone' }, record) });
      writer.setDirective({ text: messages[messages.length - 1].content, kind: 'turn' }); station.store.markPersisted(messages); writer.start(messages);
      if (words) messages.push({ role: 'assistant', content: HALF }); writer.drain(messages); o.emit('agent.run.end', { runId: o.runId, reason: record.reason }); return { text: words ? HALF : '', outcome: record.outcome };
    } });
    await host.send({ streamId: chat.id, agentId: 'agent', text: 'paint it' }); await rig.settle();
    for (const again of ['opened again', 'and once more']) {
      page = await page.reopen(); vm.runInContext(REPEAT, page.ctx); await page.go(other.id); await page.go(chat.id); await page.settle();
      const rows = [...page.document.querySelectorAll('#chat-log .cmsg')].map(r => flat((r.querySelector('.body') || r).textContent)), mine = rows.slice(rows.findIndex(t => /paint it/.test(t)) + 1);
      A.eq(mine, [words ? HALF : '', line].filter(Boolean), at + again + ', the desk says how it ended, once');
      A.eq([page.document.querySelectorAll('#chat-log .cmsg-repeat').length, [...page.document.querySelectorAll('#chat-log .choice')].filter(b => b.textContent === AGAIN).length], line ? [0, 1] : [1, 0], at + again + (line ? ', with Try again and no "Turn into workflow"' : ', as a reply like any other'));
      const phone = phoneScreen(await host.thread({ streamId: chat.id })); A.eq(phone.slice(phone.findIndex(l => /paint it/.test(l[1])) + 1), [words ? ['msg agent', 'NOVA ' + HALF] : null, line ? ['note-line', line] : null].filter(Boolean), at + again + ', and so does the phone');
    }
    await page.close();
  }
  { // a finished reply keeps its key, and so does the answer after a second try
    const station = rig.makeStation(); let page = await rig.open({ station }); const chat = page.chat('Paint', 'agent'), other = page.chat('Other', 'mira');
    await page.go(chat); await page.send('paint it'); await station.runs.filter(r => r.chat)[0].end('Painted.'); await page.settle();
    page = await page.reopen(); vm.runInContext(REPEAT, page.ctx); await page.go(other.id); await page.go(chat.id); await page.settle();
    A.eq([...page.document.querySelectorAll('#chat-log .cmsg-repeat')].map(b => b.dataset.sourceRunId), ['run-1'], 'a reply that finished is offered as an example');
    await page.close();
  }
  { // the rows themselves: a page that is one version older reads the same list and is shown no row it would draw as speech
    const rows = M.shownRows([{ role: 'user', content: 'go', rowId: 1 }, { role: 'assistant', content: '', rowId: 2, stopped: true, stopNote: 'stopped by you' }, { role: 'assistant', sys: true, error: true, synthId: 'syn:page-closed:r', content: CLOSED },
      { role: 'assistant', sys: true, content: 'SETTINGS › a line of the desk\'s own' }]);
    A.eq(rows.filter(r => r.station === 'ended').map(r => [r.role, r.sys, r.rowId === undefined, r.content]), [['system', false, true, '⏹ stopped by you'], ['system', false, true, CLOSED]], 'an ending is a line of the station\'s with no row of its own to page from');
  }
  A.report('cut-reply');
})();
