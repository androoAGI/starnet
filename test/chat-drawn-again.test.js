/* node test/chat-drawn-again.test.js — A CHAT DRAWN AGAIN LOOKS THE SAME AS WHEN IT WAS FIRST DRAWN (0.17 comparison, C9 and C10, 2026-12-24).

   C9: an answer written in steps came back in pieces, each with its own "Turn into workflow", also under half a sentence and under a job
   that was stopped and then tried again. One finished job has one key, under its last words, and its steps read as one text.
   C10: a chat that waits for your OK came back saying the command was already "Running", and without "No answer by …: it won't run".

   The real COMMS page runs here (test/helpers/chat-rig.js) with the real key (repeatwork.js). */
'use strict';
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const A = require('./_assert.js');
const rig = require('./helpers/chat-rig.js'), { openPage } = require('./helpers/page-cascade.js');
const { functionSourceIn } = require('./helpers/source.js');
const REPEAT = 'var RepeatWork = (() => { const clean = s => String(s || "").trim();\n' + functionSourceIn(fs.readFileSync(path.join(__dirname, '../frontend/app/repeatwork.js'), 'utf8'), 'chatButton') + '\nreturn { chatButton }; })();';

(async () => {
  { // C9
    const p = await rig.open(); vm.runInContext(REPEAT, p.ctx);
    const old = p.chat('Old', 'agent'), w = p.chat('Desk', 'agent'); let at = Date.parse('2026-12-24T03:05:40'), n = 0;
    const row = (role, run, content, step = 45000) => ({ role, content, ts: at += step, sourceRunId: run, kind: role === 'user' ? undefined : 'turn', agentId: 'agent', streamId: w.id, rowId: 'r' + (++n) });
    w.history.length = 0;
    w.history.push(row('user', 'one', 'sort the desk'), row('assistant', 'one', 'I will check the folder first.'), row('tool', 'one', 'ok'), row('assistant', 'one', 'Writing it now.'), row('tool', 'one', 'ok'), row('assistant', 'one', 'The note is saved.'),
      row('user', 'two', 'sweep the desk'), row('assistant', 'two', 'Starting.'), row('tool', 'two', 'ok'), row('assistant', 'two', 'Now the broom.'), row('tool', 'two', 'ERROR: approval withdrawn'), row('assistant', 'three', 'All done now.'));
    p.App.openWorkstream(w.id);   // read at once: what the station would merge in later is not the question here
    const said = [...p.document.querySelectorAll('#chat-log > .cmsg.agent')].map(d => [d.querySelector('.body').textContent.trim(), !!d.querySelector('.cmsg-repeat'), d.classList.contains('ts-repeat')]);
    A.eq(said.filter(x => x[1]).map(x => x[0]), ['The note is saved.', 'All done now.'], 'one key for each finished job, under its last words; none under the job that was stopped');
    A.eq(said.map(x => [x[0], x[2]]), [['I will check the folder first.', false], ['Writing it now.', true], ['The note is saved.', true], ['Starting.', false], ['Now the broom.', true], ['All done now.', false]],
      'the steps of one answer stand under one speaker line, though minutes passed between them; the next run has its own');
    A.eq([...p.document.querySelectorAll('#chat-log .cmsg-repeat')].map(b => b.classList.contains('older')), [true, false], 'the newest finished job has the key that stands there; an older job\'s key is a quiet one');
    // Beside a mouse, at 400px and wider, the quiet one shows with the pointer or the keyboard on its message, and always keeps its room
    const seen = (win, state) => {
      const page = openPage(win), log = page.find('#chat-log'); page.find('#screen-game').className += ' active';
      log.innerHTML = '<div class="cmsg agent"><div class="body">a</div><button class="cmsg-repeat older">k</button></div><div class="cmsg agent"><div class="body">b</div><button class="cmsg-repeat">k</button></div>';
      if (state) log.kids[0].states.add(state);
      return log.kids.map(r => [page.value(r.kids[1], 'opacity') !== '0', page.value(r.kids[1], 'display')]);
    };
    const wide = { w: 1440, h: 900, widths: { 'chat-panel': 460, 'chat-log': 430 } }, slim = { w: 1920, h: 1032, widths: { 'chat-panel': 360, 'chat-log': 322 } };
    A.eq([seen(wide), seen(wide, 'hover'), seen(wide, 'focus-within'), seen(slim), seen({ ...wide, touch: true })].map(x => x.map(k => k[0])), [[false, true], [true, true], [true, true], [true, true], [true, true]],
      'quiet; pointer on it; keyboard on it; a small panel; touch');
    A.eq([...new Set([seen(wide), seen(wide, 'hover')].flat().map(k => k[1]))], ['block'], 'nothing moves when it shows');
    await p.settle(); void old;
    // The station's own rows are not the job's last words: a note about the run, a line you sent into it, an empty row
    const note = (run, more) => ({ role: 'system', content: '1 steering note arrived too late', ts: at += 1000, sourceRunId: run, agentId: 'agent', streamId: w.id, rowId: 'r' + (++n), ...more });
    for (const [name, last] of [['a note of the station', { sys: true }], ['a line you sent in', { kind: 'steer' }], ['an empty row', { role: 'assistant', content: ' ' }]]) {
      w.history.length = 0; w.history.push(row('user', 'one', 'sort the desk'), row('assistant', 'one', 'The note is saved.'), note('one', last));
      p.Chat.load(w); A.eq(p.document.querySelectorAll('#chat-log .cmsg-repeat').length, 1, name + ' after the answer: the finished job keeps its key');
      await p.settle();
    }
    // A result with an earlier time lands above: the job at the bottom is still the newest
    const q = await rig.open(); vm.runInContext(REPEAT + '\nMutationObserver.prototype.takeRecords = () => [];', q.ctx); const d = q.chat('Desk', 'agent');
    d.history.length = 0; d.history.push({ role: 'user', content: 'a', ts: 5000, sourceRunId: 'one' }, { role: 'assistant', content: 'answer one', ts: 9000, sourceRunId: 'one' }); q.App.openWorkstream(d.id);
    q.Chat.deliverTurns(d, [{ role: 'assistant', content: 'a result from earlier', ts: 3000, sourceRunId: 'sched' }]);
    A.eq([...q.document.querySelectorAll('#chat-log .cmsg-repeat')].map(b => [b.parentNode.querySelector('.body').textContent, b.classList.contains('older')]), [['a result from earlier', true], ['answer one', false]], 'the last job in the log has the key that stands there');
    const live = q.document.querySelector('#chat-log > .cmsg.agent'); q.get('RepeatWork').chatButton(live, d, { sourceRunId: 'live', agentId: 'agent' }, 'done above');   // a job that ends above a result that came in below it
    A.eq([...q.document.querySelectorAll('#chat-log .cmsg-repeat')].map(b => [b.dataset.sourceRunId, b.classList.contains('older')]), [['sched', true], ['live', true], ['one', false]], 'also when a job above it ends later');
    await q.settle();
  }
  { // C10
    const station = rig.makeStation(), p = await rig.open({ station }), other = p.chat('Other', 'mira'), w = p.chat('Desk', 'agent');
    p.Harness.api.get = async route => (route === '/api/state/snapshot' ? { ts: 1000, prompts: [{ promptId: 'ask-1', deadlineAt: 601000 }] } : null);
    await p.go(w); await p.send('sort the desk');
    const run = station.runs[0];
    await run.line('agent.tool_call', { callId: 'c1', name: 'shell_exec', argsSummary: '{"cmd":"echo hello"}' });
    await run.line('permission.prompt', { promptId: 'ask-1', tool: 'shell.exec', scope: 'exec', argsSummary: '{"cmd":"echo hello"}', exactCommand: true }); await p.settle(); await p.sleep(5); await p.settle();
    const look = () => { const chips = [...p.document.querySelectorAll('#chat-log .tool-chip')], card = p.document.querySelector('#chat-log [data-consent-prompt]');
      return [chips.map(c => c.classList.contains('asked')), !!card, card ? (/No answer by [^:]+:\d\d[^:]*: it won't run/.exec(card.textContent) || [''])[0].replace(/\d+:\d\d/, 'T') : '', card ? card.querySelectorAll('button').length : 0]; };
    const first = look();
    A.eq([first[0], first[1]], [[true], true], 'first drawn: the card asks, and no line says the command runs');
    A.ok(/No answer by/.test(first[2]), 'and it says until when it waits: ' + first[2]);
    await p.go(other); await p.go(w); await p.sleep(5); await p.settle();
    A.eq(look(), first, 'drawn again: the same');
  }
  { // C12: "‹ BACK TO NOTIFICATIONS" stood above every chat opened after the one it belongs to
    const p = await rig.open(), a = p.chat('From the bell', 'agent'), b = p.chat('Another', 'mira'); await p.go(a);
    const back = p.document.getElementById('comms-workpath'); back.hidden = false;   // stationui.js workConversation, after the chat is open
    p.Chat.load(p.now()); A.eq(back.hidden, false, 'the way back stays while its chat is read again');
    await p.go(b); A.eq(back.hidden, true, 'another chat: it goes');
    await p.go(a); A.eq(back.hidden, true, 'and it does not come back by itself');
  }
  { // C11: the box's hint is index.html's, also after a question borrowed its place
    const p = await rig.open(), own = p.input.placeholder = p.input.getAttribute('placeholder');   // the small DOM keeps the attribute and the property apart
    p.Chat.beginInterview(() => {}, { placeholder: 'answer here' }); p.Chat.beginInterview(() => {}, {}); p.Chat.endInterview();
    A.eq([own, p.input.placeholder], ['Message · / commands', 'Message · / commands'], 'one text, one owner');
    A.ok(!/placeholder/.test(fs.readFileSync(path.join(__dirname, '../frontend/app/glass-comms.js'), 'utf8')), 'no second file writes it');
  }
  { // the hint follows the chat on screen: a setup question asked while a group is open left "Ask NOVA or @name" in every other chat
    const p = await rig.open(), solo = p.chat('Solo', 'mira'), own = 'Message · / commands', hint = () => p.input.placeholder; await p.go(p.chat('Team', 'agent'));
    await p.GroupChat.startWith(['mira', 'finn']); await p.settle(); const team = p.now().id, asks = hint();
    A.ok(p.now().conversationMode === 'group' && /@name/.test(asks), 'a group names who hears it: ' + asks);
    p.Chat.beginInterview(() => {}, { placeholder: 'about you' }); A.eq(hint(), asks, 'also while a setup question is open: what is typed in a group goes to the group');
    await p.go(solo); A.eq(hint(), 'about you', 'elsewhere the question gets the words, and the box says so');
    p.Chat.endInterview(); const after = [hint()]; await p.go(team); after.push(hint()); await p.go(solo); after.push(hint());
    A.eq(after, [own, asks, own], 'the question is over: each chat says its own');
  }
  for (const name of ['the chat is drawn anew', 'newer rows come under it']) { // an interview begun while the chat's history is still being read (from a group, right after StarNet was opened): its lines are in no history
    const station = rig.makeStation(), p = await rig.open({ station }), w = p.chat('Desk', 'agent'), log = () => [...p.document.querySelectorAll('#chat-log > *')].map(r => r.textContent.slice(0, 40));
    if (name !== 'the chat is drawn anew') { w.history.length = 0; await p.go(w); await p.send('sort the desk'); await station.runs[0].end('sorted'); await p.go(p.chat('Other', 'mira')); await p.go(w); await p.go(p.chat('Third', 'mira')); }
    station.write(w.id, 'user', 'from the phone'); station.write(w.id, 'assistant', 'heard you');
    const answer = station.hold('/api/transcript'); p.App.openWorkstream(w.id); await p.settle();
    p.Chat.beginInterview(() => {}, { keepRows: true }); p.Chat.typeLine([{ text: 'one second, Commander', cps: 9999, holdAfter: 0 }], () => {}); for (let i = 0; i < 200 && !log().some(x => /one second/.test(x)); i++) await p.sleep(10);
    A.ok(log().some(x => /one second/.test(x)) && !log().some(x => /heard you/.test(x)), name + ': the first line is said before the history arrives');
    let picked = ''; p.Chat.choices([{ label: 'a tap', value: 'yes' }], item => { picked = item.value; });
    await answer(); await p.sleep(5); await p.settle();
    const at = log(), said = at.findIndex(x => /one second/.test(x)), read = at.findIndex(x => /heard you/.test(x));
    A.ok(read >= 0 && said > read && at.filter(x => /one second/.test(x)).length === 1, name + ': and it still stands, under the history: ' + JSON.stringify(at));
    p.document.querySelector('#chat-log .choice').onclick(); A.eq(picked, 'yes', name + ': the answers under it still work');
    // another chat opened meanwhile: its own rows are drawn once, also when its history arrives after them (Codex OV15)
    const b = p.chat('Beside', 'mira'), later = station.hold('/api/transcript'); station.write(b.id, 'user', 'more from the phone'); station.write(b.id, 'assistant', 'read'); p.App.openWorkstream(b.id); await p.settle();
    await later(); await p.sleep(5); await p.settle();
    const beside = log(); A.eq([beside.filter(x => /hi⧉/.test(x)).length, beside.filter(x => /read⧉/.test(x)).length, beside.filter(x => /one second/.test(x)).length], [1, 1, 0], name + ': another chat draws its own rows once: ' + JSON.stringify(beside));
    p.Chat.endInterview();
  }
  A.report('chat-drawn-again.test');
})().catch(e => { console.error('FAIL: ' + (e && e.stack || e)); process.exit(1); });
